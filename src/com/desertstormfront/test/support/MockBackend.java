/*
 * 本地 mock 云端后端: 在没有真实后端的情况下验证控制面契约。
 *
 * 用 JDK 自带的 com.sun.net.httpserver, 不引入任何新依赖 (门禁要求离线可跑)。
 * 它按**线上真实契约** (服务端 src/routes/cloud-room.js + middleware/auth.js) 实现:
 *   1. 鉴权是 `Authorization: Bearer <JWT>`, 缺失或不匹配一律 401 —— 不再用内部 HMAC 签名
 *   2. GET  /api/cloud-room                -> { rooms: [...] }
 *   3. GET  /api/cloud-room/session-token -> { gameToken, playerId, playerName, expiresIn }
 *   4. POST /api/cloud-room                -> { roomId, host, port }
 *   5. POST /api/cloud-room/join           -> { ok: true }
 *
 * 有了它, BackendClient 的路径、鉴权头、字段名、降级语义都能被门禁覆盖, 而不依赖真的
 * 部署一个后端。生产代码里没有任何东西引用本类。
 */
package com.desertstormfront.test.support;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public final class MockBackend {
    private static final Charset UTF8 = Charset.forName("UTF-8");

    private final HttpServer server;
    private final String jwt;
    private final String tokenSecret;
    private final List<String> bodies = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> paths = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> authHeaders = Collections.synchronizedList(new ArrayList<String>());
    private volatile int unauthorized;

    private MockBackend(HttpServer server, String jwt, String tokenSecret) {
        this.server = server;
        this.jwt = jwt;
        this.tokenSecret = tokenSecret;
    }

    /**
     * 启动在随机空闲端口。
     *
     * @param jwt 唯一被接受的登录态; 传 null 表示本 mock 不校验鉴权
     * @param tokenSecret 签发 session-token 用的密钥 (与服务端 utils/token.js 同构)
     */
    public static MockBackend start(String jwt, String tokenSecret) throws Exception {
        HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        final MockBackend mock = new MockBackend(http, jwt, tokenSecret);
        http.createContext("/api/cloud-room/session-token", new HttpHandler() {
            @Override
            public void handle(HttpExchange ex) throws java.io.IOException {
                // 与服务端一致: 令牌不绑定 matchId, 一次登录期间可进任意房间
                mock.handle(ex, "{\"gameToken\":\"" + mock.issue() + "\",\"playerId\":\"7\","
                        + "\"playerName\":\"alice\",\"expiresIn\":1800}");
            }
        });
        http.createContext("/api/cloud-room/join", new HttpHandler() {
            @Override
            public void handle(HttpExchange ex) throws java.io.IOException {
                mock.handle(ex, "{\"ok\":true}");
            }
        });
        http.createContext("/api/cloud-room", new HttpHandler() {
            @Override
            public void handle(HttpExchange ex) throws java.io.IOException {
                mock.handle(ex, "{\"rooms\":[{\"roomId\":\"r1\",\"name\":\"skirmish\",\"host\":\"10.0.0.2\",\"port\":30001}]}");
            }
        });
        http.setExecutor(null);
        http.start();
        return mock;
    }

    /** 与服务端 generateGameToken 同构的令牌 (仅供客户端解析断言, 不参与鉴权)。 */
    private String issue() {
        return com.desertstormfront.net.token.GameToken.issue(this.tokenSecret, null, "7", -1, -1, 0L);
    }

    /** baseUrl 形如 http://127.0.0.1:1234 (不带结尾斜杠)。 */
    public String baseUrl() {
        return "http://127.0.0.1:" + this.server.getAddress().getPort();
    }

    public void stop() {
        this.server.stop(0);
    }

    /** 收到过未通过鉴权的请求次数 (契约被破坏时必须能被发现)。 */
    public int unauthorizedCount() {
        return this.unauthorized;
    }

    public List<String> receivedPaths() {
        return new ArrayList<String>(this.paths);
    }

    public List<String> receivedBodies() {
        return new ArrayList<String>(this.bodies);
    }

    /** 每次请求实际发出的 Authorization 头, 用于断言「带了登录态」。 */
    public List<String> receivedAuthHeaders() {
        return new ArrayList<String>(this.authHeaders);
    }

    private void handle(HttpExchange ex, String response) throws java.io.IOException {
        String path = ex.getRequestURI().getPath();
        String body = readAll(ex.getRequestBody());
        String auth = ex.getRequestHeaders().getFirst("Authorization");
        boolean ok = this.jwt == null || ("Bearer " + this.jwt).equals(auth);
        if (!ok) {
            ++this.unauthorized;
        }
        this.paths.add(path);
        this.bodies.add(body);
        this.authHeaders.add(auth == null ? "" : auth);
        byte[] out = response.getBytes(UTF8);
        ex.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
        ex.sendResponseHeaders(ok ? 200 : 401, out.length);
        OutputStream os = ex.getResponseBody();
        try {
            os.write(out);
        }
        finally {
            os.close();
        }
    }

    private static String readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
        }
        in.close();
        return new String(bos.toByteArray(), UTF8);
    }
}