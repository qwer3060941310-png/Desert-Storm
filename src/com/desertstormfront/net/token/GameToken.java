/*
 * 对局入场令牌 —— 客户端与权威服务端之间的凭证契约。
 *
 * == 为什么客户端也要签发逻辑 ==
 * 原版 P2P 完全没有鉴权: 知道 IP 和端口就能连进别人的对局, 甚至替别人下命令。
 * 云端权威架构下「谁能进这一局」由中心服务签发的一次性令牌决定, 而**验证**发生在
 * 服务端的 Roster 里 (它只验不签)。客户端要能自建令牌 (自建房没有中心服务),
 * 就必须实现与后端 utils/token.js#generateGameToken 完全相同的格式。
 *
 * == 格式 (与服务端 Roster.authenticate 逐位对齐) ==
 *   base64url(JSON payload) + "." + hex(HMAC-SHA256(secret, payloadStr))
 *   payload = { matchId, playerId, team, slot, exp, nonce }
 *
 * 服务端用正则从 payload 取字段, 因此键顺序无关; 但签名的字节串必须是 base64
 * 之前的 payload 原文, 所以这里先拼 payload 再对它签名, 不做二次解析。
 *
 * 两种令牌都合法 (服务端显式接受): 带 matchId 的对局令牌、不带 matchId 的会话令牌。
 *
 * == 安全 ==
 * 签名比较用 constantTimeEquals 防时序侧信道; 过期由 exp 判定。
 */
package com.desertstormfront.net.token;

import java.io.UnsupportedEncodingException;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public final class GameToken {
    private static final String HMAC = "HmacSHA256";

    private GameToken() {
    }

    /**
     * 签发一枚令牌。
     *
     * @param secret    签名密钥 (与服务端 --token-secret 一致); 空则返回 null
     * @param matchId   绑定的对局 id; null 或空表示会话令牌 (不限对局)
     * @param uid       玩家稳定标识 (登录 uid)
     * @param team      期望队伍, -1 表示不限
     * @param slot      期望席位, -1 表示由玩家自选
     * @param ttlMillis 有效期; 小于等于 0 表示不过期 (不推荐)
     */
    public static String issue(String secret, String matchId, String uid,
            int team, int slot, long ttlMillis) {
        if (secret == null || secret.isEmpty() || uid == null || uid.isEmpty()) {
            return null;
        }
        String payload = "{\"matchId\":" + quote(matchId)
                + ",\"playerId\":" + quote(uid)
                + ",\"team\":" + team
                + ",\"slot\":" + slot
                + ",\"exp\":" + (ttlMillis > 0L ? System.currentTimeMillis() + ttlMillis : 0L)
                + ",\"nonce\":" + quote(UUID.randomUUID().toString())
                + "}";
        String encoded = base64Url(payload);
        return encoded + "." + hmacHex(secret, encoded);
    }

    /**
     * 校验令牌并返回其中的 uid; 无效时返回 null。
     *
     * 这是服务端 Roster.authenticate 的客户端等价物, 供本地 mock 与门禁测试使用,
     * 保证两侧对同一枚令牌的判断一致。
     *
     * @param expectMatchId 非 null 时要求令牌绑定到该对局
     */
    public static String verify(String secret, String token, String expectMatchId, long now) {
        if (secret == null || secret.isEmpty() || token == null || token.isEmpty()) {
            return null;
        }
        int dot = token.lastIndexOf('.');
        if (dot <= 0 || dot == token.length() - 1) {
            return null;
        }
        String encoded = token.substring(0, dot);
        String sig = token.substring(dot + 1);
        if (!constantTimeEquals(sig, hmacHex(secret, encoded))) {
            return null;
        }
        String json = fromBase64Url(encoded);
        if (json == null) {
            return null;
        }
        String tokenMatch = str(json, "matchId");
        if (expectMatchId != null && !expectMatchId.isEmpty()
                && tokenMatch != null && !tokenMatch.isEmpty()
                && !expectMatchId.equals(tokenMatch)) {
            return null;
        }
        long exp = num(json, "exp", 0L);
        if (exp > 0L && now > exp) {
            return null;
        }
        String uid = str(json, "playerId");
        return uid == null || uid.isEmpty() ? null : uid;
    }

    /** 不校验签名地取出 uid, 仅用于日志定位问题。 */
    public static String peekUid(String token) {
        if (token == null) {
            return null;
        }
        int dot = token.lastIndexOf('.');
        if (dot <= 0) {
            return null;
        }
        String json = fromBase64Url(token.substring(0, dot));
        return json == null ? null : str(json, "playerId");
    }

    /** hex(HMAC-SHA256(secret, data))。 */
    public static String hmacHex(String secret, String data) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(new SecretKeySpec(secret.getBytes("UTF-8"), HMAC));
            return hex(mac.doFinal(data.getBytes("UTF-8")));
        }
        catch (Exception e) {
            return "";
        }
    }

    private static String hex(byte[] d) {
        StringBuilder sb = new StringBuilder(d.length * 2);
        for (int i = 0; i < d.length; ++i) {
            String h = Integer.toHexString(d[i] & 0xff);
            if (h.length() == 1) {
                sb.append('0');
            }
            sb.append(h);
        }
        return sb.toString();
    }
    // ==================== base64url (无填充, URL 安全) ====================

    private static String base64Url(String s) {
        try {
            return base64UrlEncode(s.getBytes("UTF-8"));
        }
        catch (UnsupportedEncodingException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * base64url 解码为字符串。
     *
     * 公开是因为 JWT 的载荷段用的是同一套编码 (JWT 与令牌同为 base64url(payload).签名),
     * 登录门解 JWT 取 playerId 时直接复用本实现 —— 一处实现, 一处测试 (ControlPlaneTest)。
     * 不要引入 javax.xml.bind (JDK 17 已移除) 或平台相关实现。
     *
     * @return 解码结果; 编码非法时返回 null
     */
    public static String fromBase64Url(String s) {
        try {
            return new String(base64UrlDecode(s), "UTF-8");
        }
        catch (Exception e) {
            return null;
        }
    }

    private static final String ALPHABET =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    private static String base64UrlEncode(byte[] data) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < data.length; i += 3) {
            int b0 = data[i] & 0xff;
            int b1 = i + 1 < data.length ? data[i + 1] & 0xff : 0;
            int b2 = i + 2 < data.length ? data[i + 2] & 0xff : 0;
            sb.append(ALPHABET.charAt(b0 >> 2));
            sb.append(ALPHABET.charAt(((b0 & 3) << 4) | (b1 >> 4)));
            if (i + 1 < data.length) {
                sb.append(ALPHABET.charAt(((b1 & 15) << 2) | (b2 >> 6)));
            }
            if (i + 2 < data.length) {
                sb.append(ALPHABET.charAt(b2 & 63));
            }
        }
        return sb.toString();
    }

    private static byte[] base64UrlDecode(String s) {
        int[] table = new int[128];
        for (int i = 0; i < table.length; ++i) {
            table[i] = -1;
        }
        for (int i = 0; i < ALPHABET.length(); ++i) {
            table[ALPHABET.charAt(i)] = i;
        }
        int len = s.length();
        if (len == 0 || len % 4 == 1) {
            throw new IllegalArgumentException("bad base64url length: " + len);
        }
        int outLen = len / 4 * 3 + (len % 4 == 0 ? 0 : len % 4 - 1);
        byte[] out = new byte[outLen];
        int o = 0;
        for (int i = 0; i < len; i += 4) {
            int chunk = Math.min(4, len - i);
            int acc = 0;
            for (int k = 0; k < 4; ++k) {
                int v = k < chunk ? table[s.charAt(i + k)] : 0;
                if (v < 0) {
                    throw new IllegalArgumentException("bad base64url char");
                }
                acc = (acc << 6) | v;
            }
            if (o < outLen) {
                out[o++] = (byte)(acc >> 16);
            }
            if (o < outLen) {
                out[o++] = (byte)(acc >> 8);
            }
            if (o < outLen) {
                out[o++] = (byte)acc;
            }
        }
        return out;
    }

    // ==================== 极简 JSON 读写 (只够解析自己签的载荷) ====================

    private static String quote(String s) {
        if (s == null || s.isEmpty()) {
            return "\"\"";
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

    private static String str(String json, String key) {
        int i = json.indexOf('"' + key + '"');
        if (i < 0) {
            return null;
        }
        int colon = json.indexOf(':', i);
        if (colon < 0) {
            return null;
        }
        int q1 = json.indexOf('"', colon);
        if (q1 < 0) {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        for (int k = q1 + 1; k < json.length(); ++k) {
            char c = json.charAt(k);
            if (c == '\\' && k + 1 < json.length()) {
                sb.append(json.charAt(++k));
            }
            else if (c == '"') {
                return sb.toString();
            }
            else {
                sb.append(c);
            }
        }
        return null;
    }

    private static long num(String json, String key, long def) {
        int i = json.indexOf('"' + key + '"');
        if (i < 0) {
            return def;
        }
        int colon = json.indexOf(':', i);
        if (colon < 0) {
            return def;
        }
        int k = colon + 1;
        while (k < json.length() && Character.isWhitespace(json.charAt(k))) {
            ++k;
        }
        int start = k;
        while (k < json.length() && Character.isDigit(json.charAt(k))) {
            ++k;
        }
        if (k == start) {
            return def;
        }
        try {
            return Long.parseLong(json.substring(start, k));
        }
        catch (NumberFormatException e) {
            return def;
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null || a.length() != b.length()) {
            return false;
        }
        int diff = 0;
        for (int i = 0; i < a.length(); ++i) {
            diff |= a.charAt(i) ^ b.charAt(i);
        }
        return diff == 0;
    }
}