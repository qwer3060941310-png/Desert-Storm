/*
 * 极小的 JSON 读写工具: 只做「扫描取值」与「字符串转义」, 不解析语法树。
 *
 * == 为什么用扫描而不是 JSON 解析器 ==
 * 本工程要求离线可移植 (门禁 run\test.ps1 不得依赖任何测试/序列化 jar), 而线上后端的
 * 响应形状还会变深度。实测两处同名字段位于不同层级:
 *
 *   POST /api/auth/login    -> {"code":0, "token":"...",
 *                               "player":{"id":..,"name":"..","role":"..",
 *                                          "stats":{"eloRating":..,"totalGames":..}}}
 *   GET  /api/auth/profile  -> {"code":0,
 *                               "player":{"id":..,"name":"..","role":"..",
 *                                          "eloRating":..,"totalGames":..}}
 *
 * 官方客户端 (D:\desertstormfront\client-mod\src\com\osf\auth\LoginGate.java) 能同时吃下
 * 这两种形状, 正是因为它的取值器是扫描式的 —— 按路径解析反而会在层级变化时静默取不到。
 * 这里沿用同一策略: 找到第一个 `"key"` 后按类型读一个值。
 *
 * == 边界 ==
 * 只支持读字符串/整数/长整数/布尔与写字符串。足够覆盖登录、房间与令牌的字段,
 * 不足以做通用 JSON 处理 —— 需要通用能力时应另引入解析器, 而不是把它扩张成半成品。
 */
package com.desertstormfront.net.auth;

public final class Json {
    private Json() {
    }

    /**
     * 取一个字符串字段。
     *
     * @return 字段值; 不存在或值为 null 时返回 null
     */
    public static String stringField(String json, String field) {
        int start = valueStart(json, field);
        if (start < 0) {
            return null;
        }
        if (json.startsWith("null", start)) {
            return null;
        }
        if (json.charAt(start) != '"') {
            // 非字符串值 (对象/数组/数字) 不按字符串返回, 免得把整段嵌套当成值
            return null;
        }
        ++start;
        StringBuilder sb = new StringBuilder();
        for (int i = start; i < json.length(); ++i) {
            char c = json.charAt(i);
            if (c == '\\' && i + 1 < json.length()) {
                char next = json.charAt(++i);
                switch (next) {
                    case 'n': sb.append('\n'); break;
                    case 'r': sb.append('\r'); break;
                    case 't': sb.append('\t'); break;
                    case 'u':
                        // 反斜杠 u + 四位十六进制转义: 令牌与昵称都可能带非 ASCII, 必须正确还原。
                        // (注意本行不能写出真正的转义字面量: Java 会在解析注释前先做 unicode 转义
                        //  预处理, 形似而非法者会让本文件直接编译失败。)
                        if (i + 4 < json.length()) {
                            try {
                                sb.append((char)Integer.parseInt(json.substring(i + 1, i + 5), 16));
                                i += 4;
                            }
                            catch (NumberFormatException e) {
                                sb.append(next);
                            }
                        }
                        break;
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
     * 取一个整数字段 (不带引号, 例如 {@code "port":30001} 或 {@code "code":0})。
     *
     * @return 字段值; 不存在或不是合法数字时返回 -1
     */
    public static int intField(String json, String field) {
        long v = longField(json, field);
        return v == Long.MIN_VALUE ? -1 : (int)v;
    }

    /**
     * 取一个长整数字段 (例如房间编号 lobbyId)。
     *
     * @return 字段值; 不存在或不是合法数字时返回 {@link Long#MIN_VALUE}
     */
    public static long longField(String json, String field) {
        int start = valueStart(json, field);
        if (start < 0) {
            return Long.MIN_VALUE;
        }
        // 容错: 跳过可能的引号 (有些序列化器会把数字也加引号)
        while (start < json.length() && json.charAt(start) == '"') {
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
            return Long.MIN_VALUE;
        }
        try {
            return Long.parseLong(json.substring(start, end));
        }
        catch (NumberFormatException e) {
            return Long.MIN_VALUE;
        }
    }

    /** 取一个布尔字段; 不存在时返回 false。 */
    public static boolean booleanField(String json, String field) {
        int start = valueStart(json, field);
        return start >= 0 && json.startsWith("true", start);
    }

    /**
     * 定位某个键对应的**值**的起始下标。
     *
     * <p>必须容忍冒号两侧的空白: 官方客户端写出的会话文件是 {@code "username": "bob"}
     * (见 client-mod 的 LoginGate.writeSession), 冒号后有一个空格。若把查找写成
     * {@code "key":"} 这种紧邻形式, 读官方会话会**静默**得到空值 —— 表现为"换客户端就要
     * 重新登录", 而不是一个显式的错误。
     *
     * @return 值起始下标; 找不到该键时返回 -1
     */
    private static int valueStart(String json, String field) {
        if (json == null || field == null) {
            return -1;
        }
        String needle = "\"" + field + "\"";
        int at = json.indexOf(needle);
        if (at < 0) {
            return -1;
        }
        int i = at + needle.length();
        while (i < json.length() && isSpace(json.charAt(i))) {
            ++i;
        }
        if (i >= json.length() || json.charAt(i) != ':') {
            // 命中的是「值恰好等于该名字」的字符串, 而不是键
            return -1;
        }
        ++i;
        while (i < json.length() && isSpace(json.charAt(i))) {
            ++i;
        }
        return i < json.length() ? i : -1;
    }

    private static boolean isSpace(char c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\r';
    }

    /** JSON 字符串转义 (含引号)。字段顺序由调用方固定, 便于比对日志。 */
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
            else if (c == '\n') {
                sb.append("\\n");
            }
            else if (c == '\r') {
                sb.append("\\r");
            }
            else if (c == '\t') {
                sb.append("\\t");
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
