/*
 * 认证客户端: 登录 / 注册 / 刷新令牌 / 会话探活 / 取进场令牌。
 *
 * == 契约基准 ==
 * 线上后端 (149.88.81.209:7801) 的 src/routes/auth.js 与 src/services/auth-service.js,
 * 逐条核对过:
 *
 *   POST /api/auth/login     {username, password, deviceId?}
 *                            -> {code:0, success, message, token, refreshToken, expiresIn,
 *                                player:{id, name, username, role,
 *                                        stats:{totalGames, wins, losses, eloRating}}}
 *   POST /api/auth/register  {username, password, confirmPassword, email?, phone?, deviceId?, verifyCode?}
 *                            -> 201; 不含 token, 注册成功需再登录一次
 *   POST /api/auth/refresh   {refreshToken}          -> {code:0, ...token...}
 *   POST /api/auth/logout    (Bearer)                -> 使当前会话失效
 *   POST /api/auth/presence  (Bearer) {sourceId}     -> 心跳续租
 *   GET  /api/auth/verify    (Bearer)                -> 会话存活探测
 *   GET  /api/auth/profile   (Bearer)                -> {code:0, player:{...}}
 *   GET  /api/cloud-room/session-token (Bearer)      -> {code:0, gameToken, playerId, playerName, expiresIn}
 *   GET  /api/server/status                          -> 后端可达性 (无需鉴权)
 *
 * == 成功判据 ==
 * HTTP 2xx **且** 响应体里 code 字段不为 -1。服务端的错误封装是 {code:-1, error}, 而
 * 官方客户端 (client-mod 的 LoginGate) 就是用这条双重判据的, 沿用可避免把 HTTP 200 包着的
 * 业务错误当成登录成功。注意 code 缺失时按失败处理 —— 别把陌生响应当成功。
 *
 * == 取值方式 ==
 * 扫描式 (见 Json 的注释): 登录响应的玩家字段嵌在 player 下、统计嵌在 player.stats 下,
 * 而 profile 是平的, 按路径解析会在两种形状间漏字段。
 *
 * == 地址来源 ==
 *   -Dosf.backend > 环境变量 OSF_BACKEND > user.config 的 multiplayer_backend_url > 127.0.0.1:7801
 * 前两项与官方客户端一致 (LoginGate 用 OSF_BACKEND, 游戏进程用 -Dosf.backend),
 * 第三项是本仓库既有的部署配置位置。
 */
package com.desertstormfront.net.auth;

import com.desertstormfront.config.UserConfig;
import com.desertstormfront.net.token.GameToken;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;

public final class AuthClient {
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String DEFAULT_BASE_URL = "http://127.0.0.1:7801";
    /** 认证类请求超时 (与官方 LoginGate 一致)。 */
    private static final int AUTH_CONNECT_TIMEOUT_MS = 6000;
    private static final int AUTH_READ_TIMEOUT_MS = 10000;
    /** 可达性探测要快, 否则大厅会为了一个探针卡住 (与官方启动器一致)。 */
    private static final int PROBE_TIMEOUT_MS = 2000;

    /** 一次调用的结果。 */
    public static final class Result {
        public final boolean ok;
        /** 失败原因 (服务端 error 字段优先); 成功时为空串。 */
        public final String error;
        /** 原始响应体; 供调用方按需再取字段。 */
        public final String body;

        public Result(boolean ok, String error, String body) {
            this.ok = ok;
            this.error = error == null ? "" : error;
            this.body = body == null ? "" : body;
        }
    }

    private final AuthSession session;
    private final String baseUrl;

    public AuthClient(AuthSession session) {
        this.session = session;
        String url = System.getProperty("osf.backend");
        if (url == null || url.trim().isEmpty()) {
            url = System.getenv("OSF_BACKEND");
        }
        if (url == null || url.trim().isEmpty()) {
            url = UserConfig.getMultiplayerBackendUrl();
        }
        if (url == null || url.trim().isEmpty()) {
            url = DEFAULT_BASE_URL;
        }
        url = url.trim();
        while (url.endsWith("/")) {
            url = url.substring(0, url.length() - 1);
        }
        this.baseUrl = url;
    }

    public String baseUrl() {
        return this.baseUrl;
    }

    public AuthSession session() {
        return this.session;
    }

    // ==================== 接口 ====================

    /**
     * 登录。
     *
     * <p>成功后把 token / refreshToken / playerId / username 写进会话并落盘 (由调用方决定
     * 何时 save —— UI 需要先显示结果再持久化)。
     */
    public Result login(String username, String password) {
        if (username == null || username.isEmpty() || password == null || password.isEmpty()) {
            return new Result(false, "请输入用户名和密码", "");
        }
        String body = "{\"username\":" + Json.quote(username)
                + ",\"password\":" + Json.quote(password)
                + ",\"deviceId\":" + Json.quote(this.session.ensureDeviceId()) + "}";
        Result r = this.request("POST", "/api/auth/login", body, true);
        if (!r.ok) {
            return r;
        }
        String token = Json.stringField(r.body, "token");
        if (token == null || token.isEmpty()) {
            // 2xx 且 code 正常, 却没有令牌: 说明契约变了, 明确报错而不是留一个假登录态
            return new Result(false, "登录响应缺少 token 字段", r.body);
        }
        this.session.setToken(token);
        this.session.setRefreshToken(Json.stringField(r.body, "refreshToken"));
        this.session.setUsername(username);
        String playerId = resolvePlayerId(r.body, token);
        if (!playerId.isEmpty()) {
            this.session.setPlayerId(playerId);
        }
        return r;
    }

    /**
     * 取玩家编号, 三级回退。
     *
     * <p>必须有回退, 因为后端返回的 `id` 是**数字**而不是字符串:
     * {@code auth-service.js} 的 {@code player:{id: player.id, ...}} 里 {@code player.id} 是
     * 数据库整数, 于是响应长这样: {@code "player":{"id":7,"name":"alice"}}。用取字符串的
     * 方式读它会得到空值 (而且不会报错)。
     *
     * <ol>
     *   <li>按字符串读 ({@code "id":"7"} —— 某些部署或网关会把数字转成字符串);</li>
     *   <li>按整数读 ({@code "id":7} —— 线上实际形状);</li>
     *   <li>解 JWT 载荷里的 {@code playerId} (签发时写入, 见 auth-service 的 tokenPayload)。</li>
     * </ol>
     */
    private static String resolvePlayerId(String body, String token) {
        String asString = Json.stringField(body, "id");
        if (asString != null && !asString.isEmpty()) {
            return asString;
        }
        long asLong = Json.longField(body, "id");
        if (asLong != Long.MIN_VALUE) {
            return String.valueOf(asLong);
        }
        String fromJwt = Json.stringField(decodeJwtPayload(token), "playerId");
        return fromJwt == null ? "" : fromJwt;
    }

    /**
     * 解出 JWT 的载荷 JSON (第二段), 失败返回 null。
     *
     * <p>只为读取展示用字段 (playerId / playerName / role), **不做任何验签** —— 令牌的可信度
     * 由服务端在每次请求时判定, 客户端解载荷只用于本地显示, 不能作为授权依据。
     */
    public static String decodeJwtPayload(String jwt) {
        if (jwt == null) {
            return null;
        }
        int first = jwt.indexOf('.');
        if (first <= 0) {
            return null;
        }
        int second = jwt.indexOf('.', first + 1);
        if (second < 0) {
            // 严格要求三段 (header.payload.signature)。
            // 不能退化成"取第一个点之后的全部": 本工程的 GameToken 是**两段**
            // (base64url(payload).hex(hmac)), 那样会拿签名当载荷解出一串垃圾 —— 静默错值
            // 比 null 更难查。要读 GameToken 的 playerId 请用 GameToken.peekUid。
            return null;
        }
        String segment = jwt.substring(first + 1, second);
        if (segment.isEmpty()) {
            return null;
        }
        // 复用 GameToken 的 base64url 实现: 自包含、无平台依赖, 且已被 unit.controlPlane 覆盖。
        // 不要改用 javax.xml.bind.DatatypeConverter —— JDK 17 已移除该类, Android 也没有。
        return GameToken.fromBase64Url(segment);
    }

    /**
     * 注册。
     *
     * <p>服务端注册接口**不返回 token**, 因此成功后必须再调一次 {@link #login}。
     * confirmPassword 按服务端要求与 password 同值 (它只做一致性校验)。
     */
    public Result register(String username, String password, String email, String phone) {
        if (username == null || username.isEmpty() || password == null || password.isEmpty()) {
            return new Result(false, "请输入用户名和密码", "");
        }
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"username\":").append(Json.quote(username));
        sb.append(",\"password\":").append(Json.quote(password));
        sb.append(",\"confirmPassword\":").append(Json.quote(password));
        sb.append(",\"deviceId\":").append(Json.quote(this.session.ensureDeviceId()));
        if (email != null && !email.isEmpty()) {
            sb.append(",\"email\":").append(Json.quote(email));
        }
        if (phone != null && !phone.isEmpty()) {
            sb.append(",\"phone\":").append(Json.quote(phone));
        }
        sb.append("}");
        return this.request("POST", "/api/auth/register", sb.toString(), true);
    }

    /**
     * 用 refreshToken 换一张新的 access token。
     *
     * <p>服务端在会话被登出/踢下线后会让刷新失败, 此时调用方应回到登录界面 —— 不要
     * 无限重试。
     */
    public Result refresh() {
        String refreshToken = this.session.getRefreshToken();
        if (refreshToken.isEmpty()) {
            return new Result(false, "没有可用的刷新令牌", "");
        }
        Result r = this.request("POST", "/api/auth/refresh",
                "{\"refreshToken\":" + Json.quote(refreshToken) + "}", false);
        if (!r.ok) {
            return r;
        }
        String token = Json.stringField(r.body, "token");
        if (token == null || token.isEmpty()) {
            return new Result(false, "刷新响应缺少 token 字段", r.body);
        }
        this.session.setToken(token);
        return r;
    }

    /**
     * 会话存活探测 (GET /api/auth/verify)。
     *
     * <p>服务端每次都会查库确认会话未被登出, 因此这是「令牌是否还能用」的权威答案。
     * 用于进对局前确认登录态, 免得靠一次失败的对局才发现。
     */
    public boolean isSessionAlive() {
        Result r = this.request("GET", "/api/auth/verify", null, true);
        return r.ok;
    }

    /**
     * 取进场令牌 (gameToken)。
     *
     * <p>服务端签发的令牌不绑定 matchId, 一次登录期间可进任意房间; 战局进程用它确认身份。
     * 成功后写进会话, 由 GameClient 拼进玩家名字段发给战局。
     */
    public Result fetchSessionToken() {
        // 用按状态行的判据: 该路由的响应不带 code 字段 (见 requestByStatus)
        Result r = this.requestByStatus("GET", "/api/cloud-room/session-token", null, true);
        if (!r.ok) {
            return r;
        }
        String gameToken = Json.stringField(r.body, "gameToken");
        if (gameToken == null || gameToken.isEmpty()) {
            return new Result(false, "中心服务未返回进场令牌 (gameToken 为空)", r.body);
        }
        this.session.setGameToken(gameToken);
        String playerId = Json.stringField(r.body, "playerId");
        if (playerId != null && !playerId.isEmpty()) {
            this.session.setPlayerId(playerId);
        }
        String playerName = Json.stringField(r.body, "playerName");
        if (playerName != null && !playerName.isEmpty()) {
            this.session.setUsername(playerName);
        }
        return r;
    }

    /** 后端可达性 (GET /api/server/status, 无需鉴权)。超时很短, 供 UI 快速反馈。 */
    public boolean isBackendReachable() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection)new URL(this.baseUrl + "/api/server/status").openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(PROBE_TIMEOUT_MS);
            conn.setReadTimeout(PROBE_TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/json");
            return conn.getResponseCode() >= 200 && conn.getResponseCode() < 300;
        }
        catch (Exception e) {
            return false;
        }
        finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    // ==================== HTTP ====================

    /**
     * 成功判据:**只看 HTTP 状态行**, 不看 code 字段。
     *
     * <p>必须如此, 因为线上后端两条路由的封装不同:
     * <ul>
     *   <li>{@code routes/auth.js} 用 {@code success(res,data)} 封装, 每个成功响应都带
     *       {@code code:0} —— 所以认证类调用要用 {@link #request} (双重判据);</li>
     *   <li>{@code routes/cloud-room.js} 用**裸** {@code res.json({...})}, 响应里**没有**
     *       {@code code} 字段 —— 若沿用双重判据, 一张成功的进场令牌会被判为失败。</li>
     * </ul>
     * 官方客户端正是这么区分的 (client-mod 的 CloudMatchClient 只看状态码, 而 LoginGate
     * 还额外看 code), 这里沿用同一口径并把这个坑写在注释里。
     */
    private Result requestByStatus(String method, String path, String body, boolean withDeviceId) {
        return this.request(method, path, body, withDeviceId, false);
    }

    private Result request(String method, String path, String body, boolean withDeviceId) {
        return this.request(method, path, body, withDeviceId, true);
    }

    /**
     * 发一次请求。
     *
     * @param requireBusinessCode true 时还要求响应体里的 code 为 0 (auth 路由);
     *                            false 时只看 HTTP 状态行 (cloud-room 路由)
     */
    private Result request(String method, String path, String body, boolean withDeviceId, boolean requireBusinessCode) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection)new URL(this.baseUrl + path).openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(AUTH_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(AUTH_READ_TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/json");
            if (withDeviceId) {
                // 服务端优先读请求头 x-device-id, 其次读 body.deviceId; 两边都发以贴合官方客户端
                conn.setRequestProperty("x-device-id", this.session.ensureDeviceId());
            }
            if (this.session.isLoggedIn()) {
                conn.setRequestProperty("Authorization", "Bearer " + this.session.getToken());
            }
            if (body != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                OutputStream out = conn.getOutputStream();
                try {
                    out.write(body.getBytes(UTF8));
                    out.flush();
                }
                finally {
                    out.close();
                }
            }
            int httpCode = conn.getResponseCode();
            boolean httpOk = httpCode >= 200 && httpCode < 300;
            String resp = readAll(httpOk ? conn.getInputStream() : conn.getErrorStream());
            // auth 路由是双重判据: HTTP 成功还不够, 业务码必须是 0 (缺失/为 -1 都算失败)。
            // cloud-room 路由没有 code 字段, 只看状态行 —— 见 requestByStatus 的注释。
            boolean ok = requireBusinessCode ? (httpOk && Json.intField(resp, "code") == 0) : httpOk;
            if (ok) {
                return new Result(true, "", resp);
            }
            String error = Json.stringField(resp, "error");
            if (error == null || error.isEmpty()) {
                error = Json.stringField(resp, "message");
            }
            if (error == null || error.isEmpty()) {
                error = "请求失败 (HTTP " + httpCode + ")";
            }
            return new Result(false, error, resp);
        }
        catch (Exception e) {
            return new Result(false, "无法连接服务器: " + e, "");
        }
        finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static String readAll(InputStream in) {
        if (in == null) {
            return "";
        }
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), UTF8);
        }
        catch (Exception e) {
            return "";
        }
        finally {
            try {
                in.close();
            }
            catch (Exception ignored) {
                // 关闭失败无需处理
            }
        }
    }
}
