/*
 * PC 自建房: 真正把权威服务端进程拉起来。
 *
 * == 进程是怎么找到的 ==
 * 刻意不硬编码绝对路径, 全部走系统属性并给出与本仓库布局相符的默认值:
 *   osf.server.dir      权威服务端目录   (默认 D:/desertstormfront/game-server)
 *   osf.game.dir        游戏资源根目录   (默认 D:/desertstormfront, 服务端要读 data/)
 *   osf.server.classpath  覆盖服务端 classpath
 * java 可执行文件直接取**当前运行游戏的那个 JDK** (java.home), 避免要求用户另装一个。
 *
 * == 令牌 ==
 * 传入非空 tokenSecret 时服务端进入签名模式 (--token-secret): 校验入场令牌, 并校验
 * 指令归属 (「令牌声称的 playerId」必须等于「该连接占用的席位」)。不传则开放模式。
 *
 * == 为什么必须 --world-file ==
 * 服务端无头运行时解析文本 .world 会失败 (实测 "Unit character not defined"),
 * 它只接受序列化世界。这与文档「接收房主上传的序列化世界文件」一致。
 *
 * == 参数选择的理由 ==
 *   --token-secret 不传 => Roster 开放模式, 自建房不校验令牌 (本批不引入登录门)
 *   --callback      不传 => BackendClient.baseUrl 为空, post() 是 no-op, 战斗自治
 *   --reconnect-grace 取 120s, 与客户端 ReconnectController 的宽限期同源
 */
package com.desertstormfront.desktop;

import com.desertstormfront.net.transport.LocalGameServer;
import com.desertstormfront.net.transport.ServerLocator;
import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.ArrayList;

public final class DesktopLocalGameServer implements LocalGameServer {
    private static final String DEFAULT_SERVER_DIR = "D:/desertstormfront/game-server";
    private static final String DEFAULT_GAME_DIR = "D:/desertstormfront";
    private static final long READY_TIMEOUT_MS = 30000L;

    private Process process;
    private File logFile;

    /** 本次拉起的服务端日志路径; 未启动时返回 null。联调据此断言服务端行为。 */
    public File getLogFile() {
        return this.logFile;
    }


    /** 服务端可执行 classpath: 服务端 classes + 游戏 lib 下的全部 jar。 */
    private String buildClasspath() {
        String override = System.getProperty("osf.server.classpath");
        if (override != null && !override.isEmpty()) {
            return override;
        }
        String serverDir = property("osf.server.dir", DEFAULT_SERVER_DIR);
        String gameDir = property("osf.game.dir", DEFAULT_GAME_DIR);
        return serverDir + "/build;" + gameDir + "/lib/*";
    }

    private String gameDir() {
        return property("osf.game.dir", DEFAULT_GAME_DIR);
    }

    private String javaExe() {
        String home = System.getProperty("java.home");
        File exe = new File(new File(home, "bin"), "java.exe");
        if (!exe.exists()) {
            exe = new File(new File(home, "bin"), "java");
        }
        return exe.getAbsolutePath();
    }

    private static String property(String key, String fallback) {
        String v = System.getProperty(key);
        return v != null && !v.isEmpty() ? v : fallback;
    }

    @Override
    public boolean isSupported() {
        File serverDir = new File(property("osf.server.dir", DEFAULT_SERVER_DIR));
        return new File(serverDir, "build").isDirectory();
    }

    @Override
    public boolean isRunning() {
        return this.process != null && this.process.isAlive();
    }

    @Override
    public ServerLocator.Result launch(File worldFile, int humanSlots, int port, String tokenSecret)
            throws Exception {
        if (!this.isSupported()) {
            throw new IOException("Authoritative server not found (set -Dosf.server.dir=...)");
        }
        this.stop();
        int listenPort = port > 0 ? port : freePort();
        List<String> cmd = new ArrayList<String>();
        cmd.add(this.javaExe());
        // 固定 UTF-8: 服务端日志会被联调脚本读取并断言 (例如越权指令被丢弃的记录),
        // 若跟随系统默认编码, 日志在中文 Windows 上是 GBK, 断言会失效。
        cmd.add("-Dfile.encoding=UTF-8");
        cmd.add("-cp");
        cmd.add(this.buildClasspath());
        cmd.add("com.osf.server.DedicatedServer");
        cmd.add("--server-id=local_" + listenPort);
        cmd.add("--match-id=local_match");
        cmd.add("--port=" + listenPort);
        cmd.add("--world-file=" + worldFile.getAbsolutePath());
        cmd.add("--game-dir=" + this.gameDir());
        cmd.add("--variant=dsf");
        cmd.add("--human-slots=" + humanSlots);
        cmd.add("--max-duration=3600");
        cmd.add("--empty-grace=60");
        cmd.add("--reconnect-grace=120");
        cmd.add("--post-game-linger=30");
        // 非空密钥 -> 服务端进入签名模式: 校验入场令牌, 并按「令牌里的 uid == 连接占位的
        // 席位」校验指令归属, 客户端从此不能替别人下命令。
        //
        // 同一个密钥也用作**管控通道**的内部签名密钥(--secret)。服务端这两个参数是
        // 分开的: --token-secret 给 Roster 校验入场令牌, --secret 给 AdminChannel 校验
        // 踢人/关局命令。自建房只有房主一方, 没有中心服务来分发两把不同的密钥, 因此
        // 复用同一把: 房主手里的 AdminChannelClient 与服务端两侧就自然对得上。
        if (tokenSecret != null && !tokenSecret.isEmpty()) {
            cmd.add("--token-secret=" + tokenSecret);
            cmd.add("--secret=" + tokenSecret);
        }
        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.redirectErrorStream(true);
        this.logFile = new File(System.getProperty("java.io.tmpdir"), "osf-local-server-" + listenPort + ".log");
        pb.redirectOutput(this.logFile);
        this.process = pb.start();
        this.awaitReady(listenPort);
        return new ServerLocator.Result("127.0.0.1", listenPort, ServerLocator.Mode.LOCAL);
    }

    /** 轮询直到端口可连; 进程提前退出时抛出, 日志见 osf-local-server-<port>.log。 */
    private void awaitReady(int listenPort) throws Exception {
        long deadline = System.currentTimeMillis() + READY_TIMEOUT_MS;
        while (System.currentTimeMillis() < deadline) {
            if (this.process == null || !this.process.isAlive()) {
                throw new IOException("Local server exited early; see osf-local-server-"
                        + listenPort + ".log");
            }
            Socket probe = new Socket();
            try {
                probe.connect(new InetSocketAddress("127.0.0.1", listenPort), 500);
                probe.close();
                return;
            }
            catch (IOException notYet) {
                probe.close();
                Thread.sleep(300L);
            }
        }
        throw new IOException("Local server did not open port " + listenPort + " in time");
    }

    @Override
    public void stop() {
        if (this.process != null) {
            this.process.destroy();
            this.process = null;
        }
    }

    private static int freePort() throws IOException {
        ServerSocket s = new ServerSocket(0);
        try {
            return s.getLocalPort();
        }
        finally {
            s.close();
        }
    }
}