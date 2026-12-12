/*
 * 多人端到端联调: 用真实的 GameClient 连真实的权威服务端。
 *
 * 跑两种入场模式, 因为它们各自证明一件不同的事:
 *
 *   A. 开放模式 (不传 --token-secret)
 *      两客户端**不带令牌**入场 -> 证明自建房在默认配置下真的能被第二个人加入。
 *      这一条曾经是缺口: 早期实现让自建房默认进入签名模式, 而令牌的签发方只能是
 *      房主本人, 于是同局第二个人拿不到令牌而被拒, 自建房等于只能单人玩。
 *
 *   B. 签名模式 (传 --token-secret)
 *      两客户端凭 GameToken 入场, 并由 A 的连接发出「替 B 下命令」的伪造指令 ->
 *      证明令牌格式与服务端 Roster 逐位兼容, 且指令归属校验真的生效。
 *      判据取自服务端日志(「丢弃越权指令」), 因为客户端侧看不到丢弃。
 *
 * 服务端用生产代码 DesktopLocalGameServer 拉起, 因此联调顺带覆盖自建房真实路径。
 *
 * 不并入 run/test.ps1: 它依赖仓库外的服务端与 D:\desertstormfront 数据, 属于可选
 * 联调 (run/e2e-multiplayer.ps1), 不作为常规门禁。
 */
package com.desertstormfront.test;

import com.desertstormfront.desktop.DesktopLocalGameServer;
import com.desertstormfront.net.token.GameToken;
import com.desertstormfront.net.transport.LocalGameServer;
import com.desertstormfront.net.transport.ServerLocator;
import com.desertstormfront.test.support.HeadlessGdx;
import com.desertstormfront.test.support.HeadlessWorldFixture;
import java.io.File;

public final class MultiplayerE2ETest {
    private MultiplayerE2ETest() {
    }

    public static void main(String[] args) {
        int failures = 0;
        File modMarker = new File("mod" + File.separator + "DISABLED");
        boolean markerExisted = modMarker.exists();
        try {
            // 生成世界前先关掉 mod: mod 追加自定义单位 (22 -> 24) 而服务端是原版核心
            // (22 种), 会让它反序列化时索引越界。自建房同样受这条约束。
            if (!markerExisted) {
                modMarker.getParentFile().mkdirs();
                modMarker.createNewFile();
            }
            HeadlessGdx.install();
            File worldFile = new File(System.getProperty("java.io.tmpdir"), "osf-e2e-world.dat");
            System.out.println("[e2e] serialized world bytes=" + HeadlessWorldFixture.write(worldFile));
            System.out.println("[e2e] --- phase A: open mode, no tokens ---");
            failures += phaseOpen(worldFile);
            System.out.println("[e2e] --- phase B: signed mode, with tokens ---");
            failures += phaseSigned(worldFile);
            System.out.println("[e2e] --- phase C: room-owner admin channel ---");
            failures += phaseAdmin(worldFile);
        }
        catch (Throwable t) {
            System.out.println("[e2e] unexpected failure: " + t);
            t.printStackTrace(System.out);
            ++failures;
        }
        finally {
            if (!markerExisted) {
                modMarker.delete();
            }
        }
        if (failures > 0) {
            System.out.println("E2E FAILED failures=" + failures);
            System.exit(1);
        }
        System.out.println("E2E PASSED");
    }

    /** A. 开放模式: 不传密钥, 两个客户端都不带令牌也能进场并锁定同步。 */
    private static int phaseOpen(File worldFile) throws Exception {
        LocalGameServer server = new DesktopLocalGameServer();
        if (!server.isSupported()) {
            throw new IllegalStateException("dedicated server not found; set -Dosf.server.dir=<path>");
        }
        try {
            ServerLocator.Result target = server.launch(worldFile, HeadlessWorldFixture.HUMAN_SLOTS, 0, null);
            System.out.println("[e2e] open-mode server up on " + target);
            return Clients.run(target.port, null, null);
        }
        finally {
            server.stop();
        }
    }

    /** B. 签名模式: 凭令牌入场, 并验证服务端拒绝伪造指令。 */
    private static int phaseSigned(File worldFile) throws Exception {
        DesktopLocalGameServer server = new DesktopLocalGameServer();
        if (!server.isSupported()) {
            throw new IllegalStateException("dedicated server not found; set -Dosf.server.dir=<path>");
        }
        try {
            String secret = "e2e-secret-" + java.util.UUID.randomUUID();
            String aliceToken = GameToken.issue(secret, null, "Alice", -1, -1, 7200000L);
            String bobToken = GameToken.issue(secret, null, "Bob", -1, -1, 7200000L);
            ServerLocator.Result target = server.launch(worldFile, HeadlessWorldFixture.HUMAN_SLOTS, 0, secret);
            System.out.println("[e2e] signed-mode server up on " + target);
            int failures = Clients.run(target.port, aliceToken, bobToken);
            failures += ownershipEnforced(server.getLogFile());
            return failures;
        }
        finally {
            server.stop();
        }
    }

    /** C. 房主管控: PING 通 + KICK 掉一名玩家, 且不影响另一名。 */
    private static int phaseAdmin(File worldFile) throws Exception {
        DesktopLocalGameServer server = new DesktopLocalGameServer();
        if (!server.isSupported()) {
            throw new IllegalStateException("dedicated server not found; set -Dosf.server.dir=<path>");
        }
        try {
            String secret = "e2e-secret-" + java.util.UUID.randomUUID();
            ServerLocator.Result target = server.launch(worldFile, HeadlessWorldFixture.HUMAN_SLOTS, 0, secret);
            System.out.println("[e2e] admin-mode server up on " + target);
            return Clients.adminKick(target.port, secret);
        }
        finally {
            server.stop();
        }
    }

    /**
     * 验证服务端确实做了指令归属校验。
     *
     * 判据取自服务端日志: 签名模式下它丢弃越权指令时会打印「丢弃越权指令」。
     * 客户端侧无法直接观测「被丢弃」(服务端不回应), 因此读服务端日志才是决定性证据。
     * 服务端进程以 -Dfile.encoding=UTF-8 启动, 日志可按 UTF-8 读取。
     */
    private static int ownershipEnforced(java.io.File logFile) {
        if (logFile == null || !logFile.isFile()) {
            System.out.println("  FAIL: server log not found, cannot verify ownership enforcement");
            return 1;
        }
        String log;
        try {
            log = new String(java.nio.file.Files.readAllBytes(logFile.toPath()), "UTF-8");
        }
        catch (Exception e) {
            System.out.println("  FAIL: cannot read server log: " + e);
            return 1;
        }
        boolean rejected = log.contains("越权指令");
        System.out.println((rejected ? "  ok: " : "  FAIL: ")
                + "server rejected a forged command (ownership enforced)");
        return rejected ? 0 : 1;
    }
}