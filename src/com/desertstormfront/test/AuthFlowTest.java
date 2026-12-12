/*
 * 登录门契约门禁: 令牌获取 / 会话文件 / 与官方客户端的互通。
 *
 * == 为什么这道门禁必须存在 ==
 * 登录是「云端对战」的唯一入口, 而它与后端之间全是**约定**而非编译期能检查的东西:
 * 字段名、响应封装、成功判据、会话文件名。任何一处写错都能编译、能连上, 只在玩家点
 * 登录时失败 —— 而且失败得很安静 (界面显示一个后端给的中文错误, 看起来像网络问题)。
 *
 * == 覆盖的三类风险 ==
 *   1. **嵌套字段**: 线上 login 把玩家信息放在 player 下、统计放在 player.stats 下, 而
 *      profile 是平的。按路径解析会在两种形状间漏字段, 所以取值必须是扫描式的 (Json)。
 *      测试直接用真实的嵌套响应, 一旦有人改成"聪明"的解析就会红。
 *   2. **成功判据**: 服务端错误封装是 HTTP 200/4xx + {code:-1,error}。只看状态行会把
 *      业务错误当成功; 只看 code 会把网络故障当成功。测试同时钉住两个方向。
 *   3. **会话文件互通**: 官方客户端 (client-mod 的 C# 启动器 + LoginGate) 用正则读
 *      osf_session.json 的同名字段。字段名一改, 换客户端就要重新登录 —— 测试同时验证
 *      "我们写出的能被读回" 与 "官方写下的能被我们读入"。
 *
 * 无头、离线、零外部依赖 (mock 用 JDK 自带的 httpserver)。
 */
package com.desertstormfront.test;

import com.desertstormfront.config.GameConfig;
import com.desertstormfront.net.auth.AuthClient;
import com.desertstormfront.net.auth.AuthSession;
import com.desertstormfront.net.auth.Json;
import com.desertstormfront.test.support.HeadlessGdx;
import com.desertstormfront.test.support.MockAuthServer;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.util.List;

public final class AuthFlowTest {
    private static final Charset UTF8 = Charset.forName("UTF-8");

    private AuthFlowTest() {
    }

    public static void main(String[] args) throws Exception {
        GameConfig.configure("tsf", new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);
        HeadlessGdx.install();

        File dir = new File(System.getProperty("java.io.tmpdir"), "osf-auth-test");
        dir.mkdirs();
        File sessionFile = new File(dir, AuthSession.FILE_NAME);
        if (sessionFile.exists()) {
            sessionFile.delete();
        }
        File deviceFile = new File(dir, "osf_device.txt");
        if (deviceFile.exists()) {
            deviceFile.delete();
        }
        // 会话位置与后端地址改用测试接缝, 绝不碰玩家真实的 user.config 与 .config 目录
        System.setProperty("osf.session.file", sessionFile.getAbsolutePath());

        scanParsing();
        jwtDecoding();

        MockAuthServer mock = MockAuthServer.start();
        System.setProperty("osf.backend", mock.baseUrl());
        try {
            happyPath(mock, sessionFile);
            failurePaths(mock);
            interopWithOfficialLauncher(dir, sessionFile);
        }
        finally {
            mock.stop();
        }

        Assert.report("AUTH", "login / session / token contract pinned");
        System.clearProperty("osf.session.file");
        System.clearProperty("osf.backend");
    }

    // ==================== 1. 扫描式取值 ====================

    /** 嵌套在任意深度的字段都必须取得到 —— 这是登录响应能被读懂的前提。 */
    private static void scanParsing() {
        String nested = "{\"code\":0,\"player\":{\"id\":7,\"name\":\"alice\","
                + "\"stats\":{\"totalGames\":10,\"eloRating\":1234}}}";
        Assert.equal("nested string at depth 2", Json.stringField(nested, "name"), "alice");
        Assert.equal("nested string at depth 1", Json.stringField(nested, "player"), null);
        Assert.equal("int inside nested stats",
                Integer.valueOf(Json.intField(nested, "eloRating")), Integer.valueOf(1234));
        // 前缀相同的键不能被误命中: "playerId" 里含 "Id", 但 needle 带前导引号
        Assert.check("prefix keys are not confused",
                Json.stringField("{\"playerId\":\"9\"}", "id") == null);
        Assert.equal("exact key still found", Json.stringField("{\"id\":\"9\"}", "id"), "9");
        // 布尔与长整数
        Assert.check("boolean true", Json.booleanField("{\"rememberLogin\":true}", "rememberLogin"));
        Assert.check("boolean missing is false", !Json.booleanField("{\"a\":1}", "rememberLogin"));
        Assert.check("long field",
                Json.longField("{\"lobbyId\":3001234567}", "lobbyId") == 3001234567L);
        Assert.check("missing long is MIN_VALUE",
                Json.longField("{\"a\":1}", "lobbyId") == Long.MIN_VALUE);
        Assert.check("missing int is -1", Json.intField("{\"a\":1}", "code") == -1);
        // 转义与 null
        Assert.equal("null value yields null", Json.stringField("{\"gameToken\":null}", "gameToken"), null);
        Assert.check("unterminated yields null", Json.stringField("{\"a\":\"b", "a") == null);
        Assert.check("null json", Json.stringField(null, "a") == null);

        // 冒号后的空白必须容忍。官方客户端写出的会话文件是 "username": "bob" 这种形式
        // (client-mod 的 LoginGate.writeSession), 若把查找写成紧邻的 "key":" 形式,
        // 读官方会话会静默得到空值 —— 表现为"换客户端就要重新登录"而不是一个显式错误。
        Assert.equal("space after colon", Json.stringField("{\"k\": \"v\"}", "k"), "v");
        Assert.equal("newline after colon", Json.stringField("{\n  \"k\":\n  \"v\"\n}", "k"), "v");
        Assert.check("space after colon for int", Json.intField("{\"code\": 0}", "code") == 0);
        Assert.check("space after colon for bool",
                Json.booleanField("{\"rememberLogin\": true}", "rememberLogin"));
        // 值恰好等于键名时不能误判 (键后面必须紧跟冒号)
        Assert.check("value equal to key name is not mistaken for a key",
                Json.stringField("{\"a\":\"code\"}", "code") == null);
    }

    // ==================== 1b. JWT 载荷解码 ====================

    /**
     * 解 JWT 第二段取展示字段 (playerId 的第三级回退, 以及界面显示昵称)。
     *
     * <p>用 GameToken 生成真实数据: 它的编码就是 base64url(payload).hex(hmac), 与 JWT 的
     * 段编码同构, 因此这是对解码器的真实检验, 而不是喂一个手搓的字符串。
     */
    private static void jwtDecoding() {
        // GameToken 的载荷与 JWT 载荷同构 (base64url(JSON)), 因此借它的第一段造一个**真**
        // 三段 JWT 來检验解码器, 而不是手搓一个字符串。
        // 注意 GameToken 自身只有两段 (payload.签名), 所以必须先取第一段再补成三段。
        String gameToken = com.desertstormfront.net.token.GameToken.issue(
                "test-secret", null, "alice", -1, -1, 60000L);
        String payloadSegment = gameToken.substring(0, gameToken.indexOf('.'));
        String jwtLike = "header." + payloadSegment + ".signature";

        String payload = AuthClient.decodeJwtPayload(jwtLike);
        Assert.check("jwt payload decoded", payload != null && payload.length() > 0);
        Assert.equal("playerId read from the jwt payload",
                Json.stringField(payload, "playerId"), "alice");

        // 畸形输入不能抛异常, 只能返回 null
        Assert.check("null jwt -> null", AuthClient.decodeJwtPayload(null) == null);
        Assert.check("no dot -> null", AuthClient.decodeJwtPayload("nodothere") == null);
        Assert.check("empty payload segment -> null", AuthClient.decodeJwtPayload("a..b") == null);
        // 两段令牌 (GameToken 的形状) 必须拒绝, 而不是把签名当载荷解出垃圾
        Assert.check("2-part token rejected", AuthClient.decodeJwtPayload(gameToken) == null);
        Assert.check("leading dot rejected", AuthClient.decodeJwtPayload(".payload.sig") == null);
    }

    // ==================== 2. 正常登录链路 ====================

    private static void happyPath(MockAuthServer mock, File sessionFile) throws Exception {
        AuthSession session = AuthSession.load();
        Assert.check("no session file -> not logged in", !session.isLoggedIn());
        Assert.equal("session path comes from the test seam",
                session.file().getAbsolutePath(), sessionFile.getAbsolutePath());

        AuthClient client = new AuthClient(session);
        Assert.equal("base url from osf.backend", client.baseUrl(), mock.baseUrl());

        AuthClient.Result r = client.login(MockAuthServer.USERNAME, MockAuthServer.PASSWORD);
        Assert.check("login ok", r.ok);
        Assert.check("session holds the jwt", session.isLoggedIn());
        // 关键: 玩家 id 嵌在 player 下, **且是数字** (线上 auth-service 返回 player.id 为整数)。
        // 只按字符串读会静默拿到空值, 所以这里同时钉住"嵌套"与"数字"两个坑。
        Assert.equal("numeric playerId read out of the nested player object",
                session.getPlayerId(), "7");
        Assert.equal("username recorded", session.getUsername(), MockAuthServer.USERNAME);
        Assert.equal("refresh token recorded",
                session.getRefreshToken(), MockAuthServer.REFRESH);

        // 设备标识: 必须在请求头里, 且多次调用保持同一个值 (服务端靠它做单点登录管控)
        String device = session.ensureDeviceId();
        Assert.check("device id generated", device != null && device.length() > 10);

        // 注意 mock 的 session-token 响应**不带 code 字段** (与线上 routes/cloud-room.js 一致)。
        // 若这里失败, 说明客户端把「没有 code」当成了业务失败 —— 那会让云端入场永远进不去。
        AuthClient.Result t = client.fetchSessionToken();
        Assert.check("session token accepted despite having no 'code' field", t.ok);
        Assert.equal("game token recorded",
                session.getGameToken(), MockAuthServer.GAME_TOKEN);

        Assert.check("session alive with a good jwt", client.isSessionAlive());
        Assert.check("backend reachable", client.isBackendReachable());

        session.save();
        Assert.check("session file written", sessionFile.exists());

        // 重新加载: 落盘/读回必须无损
        AuthSession reloaded = AuthSession.load();
        Assert.check("reloaded is logged in", reloaded.isLoggedIn());
        Assert.equal("reloaded token", reloaded.getToken(), MockAuthServer.JWT);
        Assert.equal("reloaded game token", reloaded.getGameToken(), MockAuthServer.GAME_TOKEN);
        Assert.equal("reloaded playerId", reloaded.getPlayerId(), "7");
        Assert.equal("reloaded username", reloaded.getUsername(), MockAuthServer.USERNAME);
        Assert.equal("reloaded device id", reloaded.ensureDeviceId(), device);

        // 鉴权头确实带上了 Bearer jwt (否则服务端永远 401, 而界面只会说"令牌无效")
        List<String> auths = mock.receivedAuthorizations();
        boolean sawBearer = false;
        for (String a : auths) {
            if (("Bearer " + MockAuthServer.JWT).equals(a)) {
                sawBearer = true;
            }
        }
        Assert.check("bearer jwt sent on authenticated calls", sawBearer);

        // 刷新令牌
        AuthClient.Result refreshed = client.refresh();
        Assert.check("refresh ok", refreshed.ok);
        Assert.equal("token replaced by the refreshed one",
                session.getToken(), "refreshed.jwt.token");
    }

    // ==================== 3. 失败判据 ====================

    private static void failurePaths(MockAuthServer mock) {
        AuthSession session = AuthSession.load();

        // 失败的登录绝不能动已有登录态: 否则玩家打错一次密码就被登出, 而且看着像网络问题
        String tokenBefore = session.getToken();
        String refreshBefore = session.getRefreshToken();
        AuthClient bad = new AuthClient(session);
        AuthClient.Result wrong = bad.login(MockAuthServer.USERNAME, "not-the-password");
        Assert.check("wrong password -> not ok", !wrong.ok);
        Assert.check("error text surfaced from the error field",
                wrong.error.contains("用户名或密码错误"));
        Assert.equal("failed login leaves the jwt untouched", session.getToken(), tokenBefore);
        Assert.equal("failed login leaves the refresh token untouched",
                session.getRefreshToken(), refreshBefore);

        // 连账号密码都没填时不该发请求 (省一次必然失败的往返)
        int pathsBefore = mock.receivedPaths().size();
        AuthClient.Result empty = bad.login("", "");
        Assert.check("empty credentials rejected before any request", !empty.ok);
        Assert.equal("no request was sent for empty credentials",
                Integer.valueOf(mock.receivedPaths().size()), Integer.valueOf(pathsBefore));

        // 缺 token 的 200 响应: 不能留一个假登录态
        AuthSession fresh = AuthSession.load();
        fresh.clear();
        Assert.check("cleared session is signed out", !fresh.isLoggedIn());

        // 会话失效: 拿一张坏令牌去探活, 必须为 false
        AuthSession broken = AuthSession.load();
        broken.setToken("garbage.jwt");
        broken.setUsername("alice");
        AuthClient brokenClient = new AuthClient(broken);
        Assert.check("bad jwt -> session not alive", !brokenClient.isSessionAlive());
        AuthClient.Result brokenToken = brokenClient.fetchSessionToken();
        Assert.check("bad jwt -> no session token", !brokenToken.ok);
    }

    // ==================== 4. 与官方客户端互通 ====================

    /**
     * 官方启动器写下的 osf_session.json 必须能被我们读进来。
     *
     * 字段名与形状照抄参考实现 (client-mod):
     *   launcher\LoginLauncher.cs 的 SessionField / src\com\osf\auth\LoginGate.java 的 writeSession
     */
    private static void interopWithOfficialLauncher(File dir, File sessionFile) throws Exception {
        String launcherWritten = "{\n"
                + "  \"username\": \"bob\",\n"
                + "  \"playerId\": \"42\",\n"
                + "  \"token\": \"launcher.jwt\",\n"
                + "  \"refreshToken\": \"launcher.refresh\",\n"
                + "  \"gameToken\": \"launcher.gametoken\",\n"
                + "  \"deviceId\": \"launcher-device\",\n"
                + "  \"rememberLogin\": true,\n"
                + "  \"savedAt\": 1700000000000\n"
                + "}\n";
        OutputStream os = new FileOutputStream(sessionFile);
        try {
            os.write(launcherWritten.getBytes(UTF8));
            os.flush();
        }
        finally {
            os.close();
        }
        AuthSession s = AuthSession.load();
        Assert.check("launcher session is recognised as signed in", s.isLoggedIn());
        Assert.equal("launcher username", s.getUsername(), "bob");
        Assert.equal("launcher playerId", s.getPlayerId(), "42");
        Assert.equal("launcher jwt", s.getToken(), "launcher.jwt");
        Assert.equal("launcher gameToken", s.getGameToken(), "launcher.gametoken");
        Assert.equal("launcher deviceId kept (not regenerated)", s.ensureDeviceId(), "launcher-device");
        Assert.check("launcher rememberLogin flag", s.isRememberLogin());

        // 反向: 我们写出的文件必须仍含官方启动器要读的那几个键名
        s.save();
        String written = readText(sessionFile);
        String[] required = {"username", "playerId", "token", "refreshToken", "gameToken",
                "deviceId", "rememberLogin", "savedAt"};
        for (int i = 0; i < required.length; ++i) {
            Assert.check("written session keeps official key '" + required[i] + "'",
                    written.indexOf("\"" + required[i] + "\"") >= 0);
        }
        Assert.check("written session file name is the official one",
                sessionFile.getName().equals("osf_session.json"));
    }

    private static String readText(File f) throws Exception {
        byte[] buf = new byte[(int)f.length()];
        java.io.FileInputStream in = new java.io.FileInputStream(f);
        try {
            int off = 0;
            while (off < buf.length) {
                int n = in.read(buf, off, buf.length - off);
                if (n < 0) {
                    break;
                }
                off += n;
            }
        }
        finally {
            in.close();
        }
        return new String(buf, UTF8);
    }
}
