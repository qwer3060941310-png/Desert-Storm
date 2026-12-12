/*
 * 登录会话: 持有 JWT 与进场令牌, 并与磁盘上的 osf_session.json 互相读写。
 *
 * == 为什么字段名必须逐字固定 ==
 * 官方客户端 (D:\desertstormfront\client-mod) 的 C# 启动器用正则从
 * gameDir/osf_session.json 里取字段, 逐字为:
 *
 *   username / playerId / token / refreshToken / gameToken / deviceId / rememberLogin / savedAt
 *   (见 launcher\LoginLauncher.cs 的 SessionField 与
 *    src\com\osf\auth\LoginGate.java 的 writeSession)
 *
 * 我们沿用同一文件名与同一组字段名, 于是:
 *   - 官方启动器登录后写下的会话, 本客户端能直接用 (反之亦然);
 *   - 玩家换客户端不必重新登录。
 * 这是「与既有部署互通」的硬约束, 不要为了好看改名。
 *
 * == 文件位置解析顺序 ==
 *   1. -Dosf.session.file=<绝对路径>      显式指定 (也是门禁测试的接缝)
 *   2. -Dosf.gamedir=<目录>               -> <目录>/osf_session.json  (官方启动器的落点)
 *   3. <user.dir>/osf_session.json         已存在时沿用 (启动器未尽 osf.gamedir 的情形)
 *   4. 仓库既有的跨平台外部文件目录        -> 手机端走这条 (Android 上 user.dir 无意义)
 *
 * 写入总是写回「读到的那个位置」; 全新会话则写第 2 或第 4 项。
 *
 * == 与 multiplayer_jwt 配置项的关系 ==
 * user.config 里的 multiplayer_jwt 是给「不方便登录、手工填一张令牌」的场景留的后门。
 * 有会话文件时会话优先 (见 GameConfig.getBackendClient), 二者不冲突。
 */
package com.desertstormfront.net.auth;

import com.badlogic.gdx.Gdx;
import com.desertstormfront.config.GameConfig;
import com.noblemaster.lib.io.GameFile;
import com.noblemaster.lib.log.OsfLog;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.util.UUID;

public final class AuthSession {
    private static final Charset UTF8 = Charset.forName("UTF-8");
    /** 会话文件名, 与官方启动器一致。 */
    public static final String FILE_NAME = "osf_session.json";
    /** 设备标识文件名, 与官方启动器一致。 */
    private static final String DEVICE_FILE_NAME = "osf_device.txt";
    private static final String SESSION_FILE_PROPERTY = "osf.session.file";
    private static final String GAME_DIR_PROPERTY = "osf.gamedir";

    private String username = "";
    private String playerId = "";
    private String token = "";
    private String refreshToken = "";
    private String gameToken = "";
    private String deviceId = "";
    private boolean rememberLogin;
    private long savedAt;
    /** 本次读到/将写入的路径; load() 之后可用。 */
    private File file;

    private AuthSession() {
    }

    // ==================== 读写 ====================

    /** 从磁盘读会话; 文件不存在或损坏时返回一个空会话 (不抛异常, 不阻断启动)。 */
    public static AuthSession load() {
        AuthSession s = new AuthSession();
        s.file = resolveFile();
        if (s.file == null || !s.file.exists()) {
            return s;
        }
        try {
            String json = readAll(s.file);
            s.username = orEmpty(Json.stringField(json, "username"));
            s.playerId = orEmpty(Json.stringField(json, "playerId"));
            s.token = orEmpty(Json.stringField(json, "token"));
            s.refreshToken = orEmpty(Json.stringField(json, "refreshToken"));
            s.gameToken = orEmpty(Json.stringField(json, "gameToken"));
            s.deviceId = orEmpty(Json.stringField(json, "deviceId"));
            s.rememberLogin = Json.booleanField(json, "rememberLogin");
            s.savedAt = Json.longField(json, "savedAt");
            OsfLog.info("Auth: session loaded from " + s.file + " (user=" + s.username
                    + ", hasToken=" + !s.token.isEmpty() + ")");
        }
        catch (Exception e) {
            // 会话损坏不该让游戏起不来: 当成未登录处理即可
            OsfLog.info("Auth: session unreadable, treating as signed out: " + e);
        }
        return s;
    }

    /** 写回磁盘。失败只记日志 —— 会话是便利设施, 不该阻断对局。 */
    public void save() {
        if (this.file == null) {
            this.file = resolveFile();
        }
        if (this.file == null) {
            OsfLog.info("Auth: no writable session location, session not persisted");
            return;
        }
        this.savedAt = System.currentTimeMillis();
        StringBuilder sb = new StringBuilder("{\n");
        // 每字段独占一行: 既是合法 JSON, 也让启动器的正则取值稳定命中
        sb.append("  \"username\":").append(Json.quote(this.username)).append(",\n");
        sb.append("  \"playerId\":").append(Json.quote(this.playerId)).append(",\n");
        sb.append("  \"token\":").append(Json.quote(this.token)).append(",\n");
        sb.append("  \"refreshToken\":").append(Json.quote(this.refreshToken)).append(",\n");
        sb.append("  \"gameToken\":").append(Json.quote(this.gameToken)).append(",\n");
        sb.append("  \"deviceId\":").append(Json.quote(this.deviceId)).append(",\n");
        sb.append("  \"rememberLogin\":").append(this.rememberLogin).append(",\n");
        sb.append("  \"savedAt\":").append(this.savedAt).append("\n}\n");
        try {
            File parent = this.file.getParentFile();
            if (parent != null && !parent.exists()) {
                parent.mkdirs();
            }
            OutputStream os = new FileOutputStream(this.file);
            try {
                os.write(sb.toString().getBytes(UTF8));
                os.flush();
            }
            finally {
                os.close();
            }
            OsfLog.info("Auth: session saved to " + this.file);
        }
        catch (Exception e) {
            OsfLog.info("Auth: could not save session: " + e);
        }
    }

    /** 清空登录态 (登出)。磁盘上的文件保留为空会话, 避免被误读成有效登录。 */
    public void clear() {
        this.username = "";
        this.playerId = "";
        this.token = "";
        this.refreshToken = "";
        this.gameToken = "";
        this.rememberLogin = false;
        this.savedAt = 0L;
        this.save();
    }

    /** 会话文件的实际路径 (测试与诊断用); 未 load 过时为 null。 */
    public File file() {
        return this.file;
    }

    // ==================== 设备标识 ====================

    /**
     * 本机设备标识: 持久化在 osf_device.txt, 首次调用时生成。
     *
     * <p>与服务端 auth 路由的 `x-device-id` 对应; 服务端的单点登录管控
     * (config.auth.singleDeviceLogin) 靠它区分设备, 因此必须稳定, 不能每次进程启动都换。
     */
    public String ensureDeviceId() {
        if (this.deviceId != null && !this.deviceId.isEmpty()) {
            return this.deviceId;
        }
        File deviceFile = resolveSibling(DEVICE_FILE_NAME);
        if (deviceFile != null && deviceFile.exists()) {
            try {
                String existing = readAll(deviceFile).trim();
                if (!existing.isEmpty()) {
                    this.deviceId = existing;
                    return this.deviceId;
                }
            }
            catch (Exception e) {
                OsfLog.info("Auth: could not read device id: " + e);
            }
        }
        this.deviceId = UUID.randomUUID().toString();
        if (deviceFile != null) {
            try {
                File parent = deviceFile.getParentFile();
                if (parent != null && !parent.exists()) {
                    parent.mkdirs();
                }
                OutputStream os = new FileOutputStream(deviceFile);
                try {
                    os.write(this.deviceId.getBytes(UTF8));
                    os.flush();
                }
                finally {
                    os.close();
                }
            }
            catch (Exception e) {
                // 写不下去也要能用: 本次进程内仍然有一个稳定的 id
                OsfLog.info("Auth: could not persist device id: " + e);
            }
        }
        return this.deviceId;
    }

    // ==================== 查询 ====================

    /** 是否持有可作为控制面凭证的 JWT。 */
    public boolean isLoggedIn() {
        return this.token != null && !this.token.isEmpty();
    }

    public String getUsername() {
        return orEmpty(this.username);
    }

    public void setUsername(String v) {
        this.username = orEmpty(v);
    }

    public String getPlayerId() {
        return orEmpty(this.playerId);
    }

    public void setPlayerId(String v) {
        this.playerId = orEmpty(v);
    }

    public String getToken() {
        return orEmpty(this.token);
    }

    public void setToken(String v) {
        this.token = orEmpty(v);
    }

    public String getRefreshToken() {
        return orEmpty(this.refreshToken);
    }

    public void setRefreshToken(String v) {
        this.refreshToken = orEmpty(v);
    }

    public String getGameToken() {
        return orEmpty(this.gameToken);
    }

    public void setGameToken(String v) {
        this.gameToken = orEmpty(v);
    }

    public boolean isRememberLogin() {
        return this.rememberLogin;
    }

    public void setRememberLogin(boolean v) {
        this.rememberLogin = v;
    }

    public long getSavedAt() {
        return this.savedAt;
    }

    // ==================== 路径解析 ====================

    /**
     * 解析会话文件路径, 顺序见类注释。
     *
     * <p>刻意「已存在的旧位置优先」: 官方启动器与我们的默认落点可能不同, 若强行改写我们会
     * 在两个地方各留一份, 玩家看到的登录态就会随启动顺序漂移。
     */
    private static File resolveFile() {
        String explicit = System.getProperty(SESSION_FILE_PROPERTY);
        if (explicit != null && !explicit.trim().isEmpty()) {
            return new File(explicit.trim());
        }
        String gameDir = System.getProperty(GAME_DIR_PROPERTY);
        if (gameDir != null && !gameDir.trim().isEmpty()) {
            return new File(new File(gameDir.trim()), FILE_NAME);
        }
        File cwd = new File(System.getProperty("user.dir", "."), FILE_NAME);
        if (cwd.exists()) {
            return cwd;
        }
        return externalFile(FILE_NAME);
    }

    /** 与设备文件同目录: 会话写在哪里, 设备标识就写在哪里。 */
    private static File resolveSibling(String name) {
        File session = resolveFile();
        File parent = session == null ? null : session.getParentFile();
        return parent == null ? new File(name) : new File(parent, name);
    }

    /**
     * 仓库既有的跨平台外部文件目录 (手机端用)。
     *
     * <p>先试 {@code DataFileResolver} —— 它已在 all 平台上验证过 (user.config 就走它);
     * 无头环境下 {@code GameConfig} 未初始化, 退到 Gdx 的 external, 再退到用户主目录。
     */
    private static File externalFile(String name) {
        try {
            GameFile f = GameConfig.getDataFileResolver().getExternal(name);
            if (f != null && f.getFileHandle() != null && f.getFileHandle().file() != null) {
                return f.getFileHandle().file();
            }
        }
        catch (Throwable ignored) {
            // 无头 / 未初始化: 继续往后退
        }
        try {
            if (Gdx.files != null) {
                return Gdx.files.external(".config" + File.separator + "desertstormfront" + File.separator + name).file();
            }
        }
        catch (Throwable ignored) {
            // Gdx 未起来 (门禁无头): 继续往后退
        }
        return new File(new File(System.getProperty("user.home", "."),
                ".config" + File.separator + "desertstormfront"), name);
    }

    private static String readAll(File f) throws Exception {
        InputStream in = new FileInputStream(f);
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), UTF8);
        }
        finally {
            in.close();
        }
    }

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }
}
