/*
 * 聊天 / 系统消息帧。
 *
 * 对应服务端 GameSession.broadcastChat (391-395) 与 PlayerConnection.writeOne (355-357) 的 [4][String]。
 * 服务端会把「x is connecting...」「x is ready.」「x has disconnected.」等系统事件
 * 也走 CHAT 通道下发, 客户端不区分来源, 一律按聊天文本呈现。
 *
 * 服务端侧已做 1000ms 发送频控与 200 字长度上限 (PlayerConnection.onChat 254-261),
 * 客户端无需重复限流, 但保留本地长度上限以防异常服务端 payload 撑爆布局。
 */
package com.desertstormfront.net.wire.frames;

import com.desertstormfront.net.wire.Wire;

public final class ChatMsg {
    /** 单条消息长度上限, 与服务端 sanitize 的上限对齐。 */
    public static final int MAX_LENGTH = 200;

    public final String text;

    public ChatMsg(String text) {
        this.text = text;
    }

    /** 截断到上限并去掉换行, 与服务端 sanitize 语义一致。 */
    public static String sanitize(String s) {
        if (s == null) {
            return "";
        }
        String t = s.replace('\n', ' ').replace('\r', ' ').replace(Wire.NAME_TOKEN_SEPARATOR, ' ').trim();
        if (t.length() > MAX_LENGTH) {
            t = t.substring(0, MAX_LENGTH);
        }
        return t;
    }
}
