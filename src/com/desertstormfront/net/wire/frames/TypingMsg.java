/*
 * 「某人正在输入」帧。
 *
 * 对应服务端 GameSession.onTyping 与 PlayerConnection.writeOne 的 [10][String name];
 * 协议说明见 net/wire/Wire.TYPING。
 *
 * ── 为什么在构造时就清洗, 而不是像 ChatMsg 那样由调用方清洗 ──
 * ChatMsg 的调用方只有一个 (ClientWireCodec.readFrame), 所以把清洗放在调用点没问题。
 * 但这个名字会直接进入 HUD 状态行 —— 它不像聊天文本那样在后面还有一层显示处理,
 * 一旦漏掉就会把带换行/控制符的名字原样画到界面上。放在构造函数里, 就不存在
 * 「新增一处构造点却忘了清洗」的可能。
 *
 * 服务端侧已经清洗过一次 (PlayerConnection.typingName), 这里是第二道: 前者防的是
 * 恶意客户端撑破别人的布局, 后者防的是异常/被替换过的服务端 payload 撑破本机布局。
 * 清洗是幂等的, 重复一次没有代价。
 *
 * 纯数据 + 静态方法, 不依赖 libGDX, 可被无头门禁直接驱动。
 */
package com.desertstormfront.net.wire.frames;

public final class TypingMsg {

    /** 名字长度上限, 与聊天文本对齐。 */
    public static final int MAX_LENGTH = ChatMsg.MAX_LENGTH;

    /** 已清洗的显示名; 非 null, 但可能为空串 (空名无意义, 调用方应丢弃)。 */
    public final String name;

    public TypingMsg(String name) {
        this.name = TypingMsg.sanitize(name);
    }

    /** 截断到上限并去掉换行、回车与协议分隔符 U+0001。 */
    public static String sanitize(String s) {
        return ChatMsg.sanitize(s);
    }

    /** 是否为一条可用的指示 (有名字才有意义)。 */
    public boolean isUsable() {
        return !this.name.isEmpty();
    }

    @Override
    public String toString() {
        return "TypingMsg[" + this.name + "]";
    }
}
