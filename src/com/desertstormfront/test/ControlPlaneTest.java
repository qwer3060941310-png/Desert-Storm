/*
 * 控制面契约门禁: 令牌 + BackendClient + 管控通道线格式。
 *
 * 这一层没有游戏内状态, 全部是「与别的进程约定的字节与字段」, 因此最容易在重构中
 * 静默走样: 签名算法改一位、JSON 键顺序变了、ADMIN 首字节写错, 客户端都能编译、
 * 都能连上, 却在真正鉴权/管控时才失败。
 *
 * 覆盖:
 *   1. GameToken: 签发/校验/过期/换 matchId/改签名/换密钥
 *   2. BackendClient 对 mock 的路径、JWT 鉴权头、字段名、降级语义、未配置时 no-op
 *   3. AdminChannelClient 的 [9][签名][JSON] 线格式, 用临时回显服务端逐字节校验
 *
 * 契约基准: 线上后端 src/routes/cloud-room.js 与 src/middleware/auth.js。改这里的 mock
 * 或 BackendClient 时必须同步核对那两处, 否则门禁会把错误的契约固化下来。
 *
 * 无头、离线、零外部依赖 (mock 用 JDK 自带的 httpserver)。
 */
package com.desertstormfront.test;

import com.desertstormfront.net.match.BackendClient;
import com.desertstormfront.net.token.GameToken;
import com.desertstormfront.net.transport.AdminChannelClient;
import com.desertstormfront.test.support.MockBackend;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;

public final class ControlPlaneTest {
    private static final String SECRET = "control-plane-secret";

    private ControlPlaneTest() {
    }

    public static void main(String[] args) throws Exception {
        tokens();
        backend();
        adminWireFormat();
        Assert.report("CONTROL", "token / backend / admin contracts pinned");
    }

    // ==================== 1. 令牌契约 ====================

    private static void tokens() {
        // 有效期是按真实时钟写入的 (GameToken.issue 内部用 System.currentTimeMillis),
        // 因此这里必须用真实当前时间, 否则「过期」判定会基于一个过去的时刻而永远不成立。
        long now = System.currentTimeMillis();
        String matchBound = GameToken.issue(SECRET, "match-1", "alice", 1, 0, now + 60000L);
        Assert.check("token issued", matchBound != null && matchBound.indexOf('.') > 0);
        Assert.equal("verify returns uid", GameToken.verify(SECRET, matchBound, "match-1", now), "alice");
        Assert.equal("peekUid without verifying", GameToken.peekUid(matchBound), "alice");
        Assert.check("wrong matchId rejected", GameToken.verify(SECRET, matchBound, "match-2", now) == null);
        Assert.check("wrong secret rejected", GameToken.verify("other-secret", matchBound, "match-1", now) == null);
        String tampered = matchBound.substring(0, matchBound.length() - 1)
                + (matchBound.endsWith("0") ? "1" : "0");
        Assert.check("tampered signature rejected", GameToken.verify(SECRET, tampered, "match-1", now) == null);

        // 第三个数值参数是「有效期」而不是「到期时刻」, 这里要传 ttl=1000ms
        String shortLived = GameToken.issue(SECRET, "match-1", "bob", -1, -1, 1000L);
        Assert.equal("valid before expiry", GameToken.verify(SECRET, shortLived, "match-1", now), "bob");
        Assert.check("expired after ttl", GameToken.verify(SECRET, shortLived, "match-1", now + 5000L) == null);

        // 会话令牌 (无 matchId) 可用于任意对局
        String session = GameToken.issue(SECRET, null, "carol", -1, -1, 0L);
        Assert.equal("session token works for a match", GameToken.verify(SECRET, session, "match-9", now), "carol");
        Assert.equal("no expiry means never expires",
                GameToken.verify(SECRET, session, "match-9", now + 99999999L), "carol");

        Assert.check("empty secret issues nothing", GameToken.issue("", "m", "u", -1, -1, 0L) == null);
        Assert.check("empty uid issues nothing", GameToken.issue(SECRET, "m", "", -1, -1, 0L) == null);
        Assert.check("no dot rejected", GameToken.verify(SECRET, "nodothere", "m", now) == null);
        Assert.check("null token rejected", GameToken.verify(SECRET, null, "m", now) == null);
    }

    // ==================== 2. 控制面客户端 ====================

    private static void backend() throws Exception {
        // 未配置时必须 no-op, 而不是抛异常或卡住
        BackendClient offline = new BackendClient("", SECRET);
        Assert.check("unconfigured -> not configured", !offline.isConfigured());
        Assert.check("unconfigured listRooms is null", offline.listRooms() == null);
        Assert.check("unconfigured session token is null", offline.fetchSessionToken() == null);
        Assert.check("unconfigured createRoom is null",
                offline.createRoom("r", "map", 2, 0, null, null, "small") == null);
        offline.reportResult("r1", "alice", "annihilation");
        // 无密钥才不发令牌。注意**不**要求 baseUrl: 自建房是房主本地签发, 那时通常
        // 根本没配后端地址, 若把 baseUrl 也当前提就等于把自建房令牌功能废掉。
        Assert.check("no secret issues no token", new BackendClient("", "").issueToken("m", "alice", -1, -1, 1000L) == null);
        Assert.check("self-host signing needs no baseUrl",
                new BackendClient("", SECRET).issueToken("m", "alice", -1, -1, 1000L) != null);
        // 未带登录态时 hasLogin 为假, UI 据此提示「未登录」
        Assert.check("no jwt -> no login", !offline.hasLogin());

        final String jwt = "header.payload.signature";
        MockBackend mock = MockBackend.start(jwt, SECRET);
        try {
            BackendClient client = new BackendClient(mock.baseUrl() + "/", SECRET, jwt);
            Assert.check("configured", client.isConfigured());
            Assert.check("has login", client.hasLogin());
            Assert.check("listRooms returns a body", client.listRooms() != null);

            // 进场令牌: 必须能从服务端响应里解析出 gameToken
            String token = client.fetchSessionToken();
            Assert.check("session token parsed", token != null && token.indexOf('.') > 0);
            Assert.check("session token verifies with the server-side secret",
                    "7".equals(GameToken.verify(SECRET, token, null, System.currentTimeMillis())));

            // 建房: 传 world 时不能同时传 mapName (服务端要求二选一)
            String room = client.createRoom("skirmish", "small", 2, 0, null, "BASE64WORLD", null);
            Assert.check("createRoom returns a body", room != null);
            Assert.check("room body carries host", BackendClient.readStringField(room, "host") != null);
            Assert.check("client.joinRoom accepted", client.joinRoom("r1", null) != null);
            client.reportResult("r1", "alice", "annihilation");

            Assert.check("not degraded on success", !client.isDegraded());
            Assert.equal("mock saw no unauthorized request",
                    Integer.valueOf(mock.unauthorizedCount()), Integer.valueOf(0));
            List<String> paths = mock.receivedPaths();
            Assert.check("mock got the room list", paths.contains("/api/cloud-room"));
            Assert.check("mock got the session token", paths.contains("/api/cloud-room/session-token"));
            Assert.check("mock got create", paths.contains("/api/cloud-room"));
            Assert.check("mock got join", paths.contains("/api/cloud-room/join"));
            // 鉴权头必须真的带上 Bearer 登录态
            for (String auth : mock.receivedAuthHeaders()) {
                Assert.check("bearer token sent on every call",
                        ("Bearer " + jwt).equals(auth));
            }
            // world 走 base64 字段; 建房请求里不能出现 mapName
            boolean sawWorld = false;
            for (String body : mock.receivedBodies()) {
                if (body.contains("\"world\"")) {
                    sawWorld = true;
                    Assert.check("world is not sent alongside mapName", !body.contains("\"mapName\""));
                }
            }
            Assert.check("world upload reached the backend", sawWorld);

            // 登录态不对 -> mock 401; 客户端降级但不抛异常, 且不返回半截数据
            BackendClient wrong = new BackendClient(mock.baseUrl(), SECRET, "not-the-jwt");
            Assert.check("bad jwt -> no body", wrong.listRooms() == null);
            Assert.check("bad jwt -> no token", wrong.fetchSessionToken() == null);
            Assert.check("bad jwt -> degraded", wrong.isDegraded());
            Assert.equal("mock counted unauthorized calls",
                    Integer.valueOf(mock.unauthorizedCount()), Integer.valueOf(2));

            String t = client.issueToken("m-1", "alice", -1, -1, 60000L);
            Assert.check("issued token verifies with the same secret",
                    "alice".equals(GameToken.verify(SECRET, t, "m-1", System.currentTimeMillis())));
        }
        finally {
            mock.stop();
        }

        // 端点不存在 -> 降级而不抛异常 (控制面故障不得影响对局)
        BackendClient dead = new BackendClient("http://127.0.0.1:1", SECRET, jwt);
        dead.listRooms();
        Assert.check("unreachable endpoint -> degraded, no throw", dead.isDegraded());

        // JSON 字段提取: 服务端生成的令牌值不含转义, 但解析器仍要正确跳过引号与空值
        Assert.equal("plain field", BackendClient.readStringField("{\"a\":\"b\"}", "a"), "b");
        Assert.equal("first duplicate wins", BackendClient.readStringField("{\"a\":\"x\",\"a\":\"y\"}", "a"), "x");
        Assert.equal("escaped quote", BackendClient.readStringField("{\"a\":\"x\\\"y\"}", "a"), "x\"y");
        Assert.check("missing field", BackendClient.readStringField("{\"a\":\"b\"}", "zzz") == null);
        Assert.check("null json", BackendClient.readStringField(null, "a") == null);
        Assert.check("unterminated value yields null", BackendClient.readStringField("{\"a\":\"b", "a") == null);
        // 路径段转义不能带 JSON 引号: 带引号会打到不存在的路由上 (404 → 误判降级)
        Assert.equal("path segment encoded", BackendClient.encodePathSegment("r-1"), "r-1");
        Assert.check("path segment has no quotes", BackendClient.encodePathSegment("a b").indexOf('"') < 0);
        Assert.equal("path segment escapes slash", BackendClient.encodePathSegment("a/b"), "a%2Fb");
        // readIntField 是云端建房取回 {host, port} 的唯一途径, 解析错会让建房成功但连不上
        Assert.equal("plain int", Integer.valueOf(BackendClient.readIntField("{\"port\":30001}", "port")), Integer.valueOf(30001));
        Assert.equal("int with space", Integer.valueOf(BackendClient.readIntField("{\"port\": 30001}", "port")), Integer.valueOf(30001));
        Assert.equal("int among fields", Integer.valueOf(BackendClient.readIntField("{\"host\":\"h\",\"port\":30001}", "port")), Integer.valueOf(30001));
        Assert.check("quoted int tolerated", BackendClient.readIntField("{\"port\":\"30001\"}", "port") == 30001);
        Assert.check("missing int -> -1", BackendClient.readIntField("{\"host\":\"h\"}", "port") == -1);
        Assert.check("non numeric -> -1", BackendClient.readIntField("{\"port\":null}", "port") == -1);
        Assert.check("port zero parses as 0 (caller rejects)", BackendClient.readIntField("{\"port\":0}", "port") == 0);
        Assert.check("null json int", BackendClient.readIntField(null, "port") == -1);
    }
    // ==================== 3. 管控通道线格式 ====================

    /**
     * 用一个临时服务端逐字节校验 ADMIN 报文: [9][String 签名][String JSON]。
     * 签名必须是对 JSON 原文的 HMAC, 与服务端 AdminChannel 的校验方式一致。
     * 这条断言的价值在于: 首字节或签名对象写错时, 客户端仍能连上但管控永远无效。
     */
    private static void adminWireFormat() throws Exception {
        final ServerSocket server = new ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"));
        final String[] seen = new String[3];
        Thread acceptor = new Thread(new Runnable() {
            @Override
            public void run() {
                Socket s = null;
                try {
                    s = server.accept();
                    DataReader in = new StreamDataReader(new BufferedInputStream(s.getInputStream(), 512));
                    seen[0] = String.valueOf((char)in.readByte());
                    seen[1] = in.readString();
                    seen[2] = in.readString();
                    DataWriter out = new StreamDataWriter(new BufferedOutputStream(s.getOutputStream(), 512));
                    out.writeString("{\"ok\":true}");
                    out.flush();
                }
                catch (Exception ignored) {
                    // 测试服务端: 出错即让断言失败
                }
                finally {
                    try {
                        if (s != null) {
                            s.close();
                        }
                    }
                    catch (Exception ignored) {
                        // 忽略关闭异常
                    }
                }
            }
        }, "mock-admin");
        acceptor.setDaemon(true);
        acceptor.start();

        int port = server.getLocalPort();
        Assert.check("admin without secret is inert", !new AdminChannelClient("").isConfigured());
        Assert.check("unconfigured admin does not send",
                new AdminChannelClient("").ping("127.0.0.1", port) == null);

        AdminChannelClient admin = new AdminChannelClient(SECRET);
        String reply = admin.kick("127.0.0.1", port, "bob", "cheating");
        acceptor.join(3000L);
        server.close();

        Assert.equal("reply read back", reply, "{\"ok\":true}");
        Assert.equal("first byte is ADMIN (9)", seen[0], String.valueOf((char)9));
        Assert.equal("signature covers the JSON", seen[1], GameToken.hmacHex(SECRET, seen[2]));
        Assert.check("command names the type", seen[2].contains("\"type\":\"KICK\""));
        Assert.check("command carries the uid", seen[2].contains("\"uid\":\"bob\""));
    }
}