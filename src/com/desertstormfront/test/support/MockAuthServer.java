/*
 * 本地 mock 认证服务: 在无真实后端的情况下钉住登录接口契约。
 *
 * 用 JDK 自带的 com.sun.net.httpserver, 不引入任何新依赖 (门禁要求离线可跑)。
 * 响应体刻意照抄线上后端 src/routes/auth.js 的封装与**嵌套形状**, 因为嵌套正是最容易
 * 实现错的地方:
 *
 *   成功: {"code":0, ...data}
 *   失败: {"code":-1, "error":"<原因>"}
 *
 *   POST /api/auth/login     -> {"code":0,"success":true,"message":"登录成功",
 *                                "token":"...","refreshToken":"...","expiresIn":...,
 *                                "player":{"id":7,"name":"alice","username":"alice","role":"player",
 *                                          "stats":{"totalGames":10,"wins":6,"losses":4,"eloRating":1234}}}
 *   POST /api/auth/register  -> {"code":0,...}   注意: 不含 token
 *   POST /api/auth/refresh   -> {"code":0,"token":"..."}
 *   GET  /api/auth/verify    -> {"code":0,"playerId":7}
 *   GET  /api/cloud-room/session-token -> {"code":0,"gameToken":"...","playerId":"7",...}
 *   GET  /api/server/status  -> {"code":0,"status":"ok"}
 *
 * 另有两个**故意畸形**的端点, 用来验证客户端的失败判据:
 *   /api/auth/business-error : HTTP 200 但 body 里 code=-1   (必须被当成失败)
 *   /api/auth/no-token       : HTTP 200 且 code=0 但没有 token (必须被当成失败)
 *
 * 生产代码里没有任何东西引用本类。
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

public final class MockAuthServer {
    private static final Charset UTF8 = Charset.forName("UTF-8");

    /** 唯一能被接受的账号 / 令牌 (测试固定值, 不用真实凭证)。 */
    public static final String USERNAME = "alice";
    public static final String PASSWORD = "secret123";
    public static final String JWT = "mock.jwt.token";
    public static final String REFRESH = "mock.refresh.token";
    public static final String GAME_TOKEN = "mockgametoken.payload";
    public static final String REGISTER_NEW_USER = "newuser";

    private final HttpServer server;
    private final List<String> paths = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> bodies = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> deviceIds = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> authorizations = Collections.synchronizedList(new ArrayList<String>());

    private MockAuthServer(HttpServer server) {
        this.server = server;
    }

    public static MockAuthServer start() throws Exception {
        HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        final MockAuthServer mock = new MockAuthServer(http);
        http.createContext("/api/auth/login", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                return credentialsOK(body)
                        ? "{\"code\":0,\"success\":true,\"message\":\"登录成功\","
                          + "\"token\":\"" + JWT + "\",\"refreshToken\":\"" + REFRESH + "\",\"expiresIn\":7200,"
                          + "\"player\":{\"id\":7,\"name\":\"alice\",\"username\":\"alice\",\"role\":\"player\","
                          + "\"stats\":{\"totalGames\":10,\"wins\":6,\"losses\":4,\"eloRating\":1234}}}"
                        : "{\"code\":-1,\"error\":\"用户名或密码错误，还剩4次尝试机会\"}";
            }

            @Override
            int statusFor(String body) {
                // 与 respond 用同一个判据, 避免出现「body 说失败但状态行说成功」的自相矛盾
                return credentialsOK(body) ? 200 : 400;
            }

            /** 与真实服务端一致: 只看账号与密码是否同时出现, 不依赖字段顺序。 */
            private boolean credentialsOK(String body) {
                return body.contains("\"" + USERNAME + "\"") && body.contains("\"" + PASSWORD + "\"");
            }
        });
        http.createContext("/api/auth/register", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                if (body.contains("\"" + REGISTER_NEW_USER + "\"")) {
                    return "{\"code\":0,\"success\":true,\"message\":\"注册成功\",\"playerId\":8}";
                }
                return "{\"code\":-1,\"error\":\"用户名已存在\"}";
            }

            @Override
            int statusFor(String body) {
                return body.contains("\"" + REGISTER_NEW_USER + "\"") ? 201 : 400;
            }
        });
        http.createContext("/api/auth/refresh", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                if (body.contains(REFRESH)) {
                    return "{\"code\":0,\"token\":\"refreshed.jwt.token\",\"expiresIn\":7200}";
                }
                return "{\"code\":-1,\"error\":\"刷新令牌无效或已过期，请重新登录\"}";
            }
        });
        http.createContext("/api/auth/verify", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                return "{\"code\":0,\"playerId\":7,\"playerName\":\"alice\"}";
            }
        });
        http.createContext("/api/cloud-room/session-token", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                // 刻意**不带** code 字段: 线上 routes/cloud-room.js 用的是裸 res.json({...}),
                // 与 routes/auth.js 的 {code:0,...} 封装不同。若客户端沿用统一判据, 这里会
                // 把一张成功的令牌判为失败 —— 这正是本 mock 要钉住的陷阱。
                return "{\"gameToken\":\"" + GAME_TOKEN + "\",\"playerId\":\"7\","
                        + "\"playerName\":\"alice\",\"expiresIn\":1800}";
            }
        });
        http.createContext("/api/server/status", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                return "{\"code\":0,\"status\":\"ok\"}";
            }
        });
        http.createContext("/api/auth/business-error", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                // HTTP 200 却带着业务错误码: 客户端必须看 code 而不是只看状态行
                return "{\"code\":-1,\"error\":\"业务层错误\"}";
            }
        });
        http.createContext("/api/auth/no-token", new JsonHandler(mock, 200) {
            @Override
            String respond(String body) {
                // 契约破损: 200 且 code=0, 但缺 token
                return "{\"code\":0,\"player\":{\"id\":7,\"name\":\"alice\"}}";
            }
        });
        http.setExecutor(null);
        http.start();
        return mock;
    }

    /** baseUrl 形如 http://127.0.0.1:1234 (不带结尾斜杠)。 */
    public String baseUrl() {
        return "http://127.0.0.1:" + this.server.getAddress().getPort();
    }

    public void stop() {
        this.server.stop(0);
    }

    public List<String> receivedPaths() {
        return new ArrayList<String>(this.paths);
    }

    public List<String> receivedBodies() {
        return new ArrayList<String>(this.bodies);
    }

    /** 每次请求带来的 x-device-id (用于断言设备标识稳定)。 */
    public List<String> receivedDeviceIds() {
        return new ArrayList<String>(this.deviceIds);
    }

    public List<String> receivedAuthorizations() {
        return new ArrayList<String>(this.authorizations);
    }

    /** 需要鉴权的端点: Bearer 不等于 JWT 一律 401 + code:-1。 */
    private abstract static class JsonHandler implements HttpHandler {
        private final MockAuthServer mock;
        private final int okStatus;

        JsonHandler(MockAuthServer mock, int okStatus) {
            this.mock = mock;
            this.okStatus = okStatus;
        }

        abstract String respond(String body);

        int statusFor(String body) {
            return this.okStatus;
        }

        @Override
        public void handle(HttpExchange ex) throws java.io.IOException {
            String path = ex.getRequestURI().getPath();
            String body = readAll(ex.getRequestBody());
            String device = ex.getRequestHeaders().getFirst("x-device-id");
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            this.mock.paths.add(path);
            this.mock.bodies.add(body);
            this.mock.deviceIds.add(device == null ? "" : device);
            this.mock.authorizations.add(auth == null ? "" : auth);

            boolean needsAuth = path.startsWith("/api/auth/verify")
                    || path.startsWith("/api/cloud-room/session-token");
            if (needsAuth && !("Bearer " + MockAuthServer.JWT).equals(auth)) {
                write(ex, 401, "{\"code\":-1,\"error\":\"令牌无效或已过期\"}");
                return;
            }
            write(ex, statusFor(body), respond(body));
        }

        private static void write(HttpExchange ex, int status, String response) throws java.io.IOException {
            byte[] out = response.getBytes(UTF8);
            ex.getResponseHeaders().add("Content-Type", "application/json; charset=UTF-8");
            ex.sendResponseHeaders(status, out.length);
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
}
