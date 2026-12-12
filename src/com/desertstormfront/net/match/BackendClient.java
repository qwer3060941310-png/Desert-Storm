/*
 * 控制面客户端: 客户端侧与云端后端 (osf-game-server) 之间的记账通道。
 *
 * == 真实契约 (以服务端 src/routes/cloud-room.js 为准) ==
 *   GET  /api/cloud-room                -> { rooms: [...] }                房间列表
 *   GET  /api/cloud-room/session-token -> { gameToken, playerId, ... }     签发进场令牌
 *   POST /api/cloud-room                <- { roomName, mapLabel, slotCount,
 *                                          teamCount, password, world|mapName }
 *                                       -> { roomId, host, port, ... }     建房并拉起云端战局
 *   POST /api/cloud-room/join           <- { roomId|lobbyId, password }
 *
 *   鉴权一律是 `Authorization: Bearer <JWT>` (middleware/auth.js 的 playerAuth),
 *   且该 JWT 的 sha256 必须存在于服务端的在线会话表 —— 也就是必须先真的登录过。
 *   这里的 jwt 由启动器写进 user.config 的 multiplayer_jwt。
 *
 * == 控制面与数据面必须分开 ==
 * 对局内的全部交互走 TCP/Wire (数据面, 见 net/wire); 房间目录、进场令牌、结算这些走
 * HTTP (控制面)。两者互不依赖: 控制面短暂不可用**绝不能**影响正在进行的对局,
 * 否则后端一抖动全场玩家就掉线。因此本类所有方法都「尽力而为」:
 *   - 任何 IO 异常都吞掉并置 degraded 标志, 不向调用方抛
 *   - baseUrl 为空时直接 no-op (离线 / 自建房场景)
 *
 * == 令牌签发方的区别 ==
 * 云端模式: 进场令牌由后端签发 (fetchSessionToken), 客户端只负责转交。
 * 自建房:   后端不可达, 由房主本地签发 (issueToken), 服务端需处于开放模式。
 * 两者格式完全一致 (见 net/token/GameToken 与服务端 utils/token.js), 因此同一条
 * 对局链路既能吃后端签发的令牌, 也能吃本地签发的。
 *
 * == 为什么不用内部签名 ==
 * 服务端的 X-Internal-Signature / HMAC 是**战局进程 -> 后端**方向 (utils/token.js 的
 * signInternalRequest), 由 game-server.jar 自己发起。客户端不是那条链路的一环, 因此
 * 本类不再发送该签名头, 改用 JWT。
 */
package com.desertstormfront.net.match;

import com.desertstormfront.net.token.GameToken;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.Charset;

public final class BackendClient {
    private static final Charset UTF8 = Charset.forName("UTF-8");

    private final String baseUrl;
    private final String secret;
    private final String jwt;
    private volatile boolean degraded;

    public BackendClient(String baseUrl, String secret) {
        this(baseUrl, secret, "");
    }

    public BackendClient(String baseUrl, String secret, String jwt) {
        String b = baseUrl == null ? "" : baseUrl;
        while (b.endsWith("/")) {
            b = b.substring(0, b.length() - 1);
        }
        this.baseUrl = b;
        this.secret = secret == null ? "" : secret;
        this.jwt = jwt == null ? "" : jwt;
    }

    /** 控制面是否已配置; 未配置时所有调用都是 no-op。 */
    public boolean isConfigured() {
        return !this.baseUrl.isEmpty();
    }

    /** 是否带登录态; 无 JWT 时后端会 401, UI 据此提示「未登录」。 */
    public boolean hasLogin() {
        return !this.jwt.isEmpty();
    }

    /** 上一次调用是否失败过 (用于 UI 提示「后端不可达」)。 */
    public boolean isDegraded() {
        return this.degraded;
    }

    /**
     * 自建房用的本地令牌签发 (云端模式不走这里)。
     *
     * 无密钥时返回 null: 令牌是**授权凭证**, 没有可信的签发方就不该产出, 否则等于
     * 任何人都能给自己发一张「合法」令牌。此时服务端应处于开放模式 (Roster.isOpen())。
     */
    public String issueToken(String matchId, String uid, int team, int slot, long ttlMillis) {
        if (this.secret.isEmpty()) {
            return null;
        }
        return GameToken.issue(this.secret, matchId, uid, team, slot, ttlMillis);
    }

    // ==================== 云端房间 (REST + JWT) ====================

    /**
     * 取进场令牌 (gameToken)。
     *
     * 服务端签发的令牌不绑定 matchId (一次登录期间可进任意房间), 有效期由服务端
     * sessionTokenTtlMs 决定。返回 null 表示未配置/未登录/网络失败。
     *
     * <p>令牌最终要拼进玩家名字段传给战局进程 (见 {@code GameToken.encodeName}),
     * 所以这里只取字符串, 不做结构化处理。
     */
    public String fetchSessionToken() {
        String body = this.get("/api/cloud-room/session-token");
        if (body == null) {
            return null;
        }
        String token = BackendClient.readStringField(body, "gameToken");
        return token == null || token.isEmpty() ? null : token;
    }

    /** 房间列表 (原始 JSON); 返回 null 表示不可用, 调用方回退到 2399 大厅或空列表。 */
    public String listRooms() {
        return this.get("/api/cloud-room");
    }

    /**
     * 申请一间云端战局。
     *
     * <p>这是纯云端架构下「Host a Game」的正确落点: 客户端不监听端口、不承担计算,
     * 只把配置好的世界交上去, 由后端进程池拉起 game-server.jar 并回填直连地址。
     *
     * @param worldBase64 用原版格式序列化的整个世界的 base64; 与 mapName 二选一
     * @return 新房间的 JSON (含 roomId / host / port); 失败返回 null
     */
    public String createRoom(String roomName, String mapLabel, int slotCount, int teamCount,
                             String password, String worldBase64, String mapName) {
        StringBuilder body = new StringBuilder("{");
        body.append("\"roomName\":").append(BackendClient.quote(roomName));
        body.append(",\"mapLabel\":").append(BackendClient.quote(mapLabel));
        body.append(",\"slotCount\":").append(Math.max(2, slotCount));
        body.append(",\"teamCount\":").append(Math.max(0, teamCount));
        body.append(",\"password\":").append(password == null || password.isEmpty() ? "null" : BackendClient.quote(password));
        // world 与 mapName 二选一: 传 world 才能让自定义地图与全部规则改动原样生效。
        if (worldBase64 != null && !worldBase64.isEmpty()) {
            body.append(",\"world\":").append(BackendClient.quote(worldBase64));
        }
        else if (mapName != null && !mapName.isEmpty()) {
            body.append(",\"mapName\":").append(BackendClient.quote(mapName));
        }
        else {
            // 服务端对「两者都缺」直接 400; 与其让它拒绝, 不如不发这次请求。
            return null;
        }
        body.append("}");
        return this.post("/api/cloud-room", body.toString());
    }

    /**
     * 加入一间已存在的云端房间。
     *
     * <p>客户端从大厅列表点进去时**不需要**调它 —— 战局进程会用握手令牌确认身份并
     * 自行回报成员; 这条接口是给启动器/网页端用的。
     */
    public String joinRoom(String roomId, String password) {
        return this.post("/api/cloud-room/join",
                "{\"roomId\":" + BackendClient.quote(roomId)
                + ",\"password\":" + (password == null || password.isEmpty() ? "null" : BackendClient.quote(password))
                + "}");
    }

    /** 结算上报; 幂等, 失败不影响客户端展示。 */
    public void reportResult(String roomId, String winnerUid, String endReason) {
        if (roomId == null || roomId.isEmpty()) {
            return;
        }
        this.post("/api/cloud-room/" + BackendClient.encodePathSegment(roomId) + "/result",
                "{\"winnerUid\":" + BackendClient.quote(winnerUid)
                + ",\"endReason\":" + BackendClient.quote(endReason) + "}");
    }

    // ==================== HTTP ====================

    private String get(String path) {
        return this.request("GET", path, null);
    }

    private String post(String path, String body) {
        return this.request("POST", path, body);
    }

    /**
     * 发一次带 JWT 的请求。
     *
     * @param body 为 null 表示无请求体 (GET)
     * @return 响应体; 任何失败 (含 401/4xx/5xx) 都返回 null 并置 degraded, 不抛异常
     */
    private String request(String method, String path, String body) {
        if (!this.isConfigured()) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection)new URL(this.baseUrl + path).openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Accept", "application/json");
            if (this.hasLogin()) {
                conn.setRequestProperty("Authorization", "Bearer " + this.jwt);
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
            int code = conn.getResponseCode();
            InputStream in = code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream();
            String resp = readAll(in);
            this.degraded = code < 200 || code >= 300;
            return this.degraded ? null : resp;
        }
        catch (Exception e) {
            this.degraded = true;
            return null;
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

    /**
     * 从 JSON 里取一个字符串字段。
     *
     * <p>刻意不引 JSON 库: 这个后端与门禁测试都要求离线可移植, 而这里只需要读回
     * 少数几个**服务端自己生成、不含转义**的字段 (base64url 与 hex)。扫描式提取因此
     * 足够, 且不会因为多引一个 jar 破坏构建。
     *
     * @return 字段值; 不存在或值为 null 时返回 null
     */
    public static String readStringField(String json, String field) {
        if (json == null || field == null) {
            return null;
        }
        String needle = "\"" + field + "\":\"";
        int at = json.indexOf(needle);
        if (at < 0) {
            return null;
        }
        int start = at + needle.length();
        StringBuilder sb = new StringBuilder();
        for (int i = start; i < json.length(); ++i) {
            char c = json.charAt(i);
            if (c == '\\' && i + 1 < json.length()) {
                // 服务端生成的令牌值不含转义; 真遇到反斜杠就按 JSON 规则还原
                char next = json.charAt(++i);
                switch (next) {
                    case 'n': sb.append('\n'); break;
                    case 'r': sb.append('\r'); break;
                    case 't': sb.append('\t'); break;
                    default: sb.append(next); break;
                }
                continue;
            }
            if (c == '"') {
                return sb.toString();
            }
            sb.append(c);
        }
        return null;
    }

    /**
     * 从 JSON 里取一个整数字段 (不带引号的那种, 例如 {@code "port":30001})。
     *
     * <p>与 {@link #readStringField} 同样刻意不引 JSON 库: 只需要读服务端自己生成的
     * 简单数字, 扫描式提取足够。
     *
     * @return 字段值; 不存在或不是合法数字时返回 -1
     */
    public static int readIntField(String json, String field) {
        if (json == null || field == null) {
            return -1;
        }
        String needle = "\"" + field + "\":";
        int at = json.indexOf(needle);
        if (at < 0) {
            return -1;
        }
        int start = at + needle.length();
        // 容错: 跳过空格与可能的引号 (有些 JSON 序列化器会把数字也加引号)
        while (start < json.length() && (json.charAt(start) == ' ' || json.charAt(start) == '"')) {
            ++start;
        }
        int end = start;
        if (end < json.length() && (json.charAt(end) == '-' || json.charAt(end) == '+')) {
            ++end;
        }
        while (end < json.length() && json.charAt(end) >= '0' && json.charAt(end) <= '9') {
            ++end;
        }
        if (end == start) {
            return -1;
        }
        try {
            return Integer.parseInt(json.substring(start, end));
        }
        catch (NumberFormatException e) {
            return -1;
        }
    }

    /**
     * URL 路径段转义。
     *
     * 与 {@link #quote} 的区别必须分清: quote 是给 **JSON 字符串字面量**用的, 会带上
     * 双引号; 路径段不能带引号, 否则请求会打到一条不存在的路由上 (表现为 404 → 控制面
     * 一直被判降级)。这里用 URL 百分号编码。
     */
    public static String encodePathSegment(String s) {
        try {
            return URLEncoder.encode(s == null ? "" : s, "UTF-8");
        }
        catch (Exception e) {
            return "";
        }
    }

    /** JSON 字符串转义。字段顺序由调用方固定, 便于日志比对。 */
    public static String quote(String s) {
        if (s == null) {
            return "null";
        }
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); ++i) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') {
                sb.append('\\').append(c);
            }
            else if (c < 0x20) {
                sb.append(String.format("\\u%04x", Integer.valueOf(c)));
            }
            else {
                sb.append(c);
            }
        }
        return sb.append('"').toString();
    }
}