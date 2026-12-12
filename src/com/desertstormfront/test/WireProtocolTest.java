/*
 * 线协议契约门禁: 锁死客户端与服务端之间的线格式。
 *
 * 常量一旦与服务端错位, 客户端仍能编译、能连上, 但会在握手或状态推进阶段以
 * 难以定位的方式失败。这里钉死: 操作码/状态常量逐值对齐服务端 Wire.java;
 * actionOwner 能解出正确 playerId; 上下行报文可往返。
 *
 * TYPING (输入中指示) 也在这里钉: 它的 opcode 与两个时间常量必须与服务端
 * (D:\desertstormfront\game-server ...\osf\server\Wire.java) 逐值相同。
 * 时间常量看起来只是本地节流参数, 其实是**跨端契约** —— 服务端按
 * TYPING_MIN_INTERVAL_MS 做按连接频控, 客户端按 TYPING_TIMEOUT_MS 做本地熄灭,
 * 两者错配会直接表现为"指示闪烁"(超时 <= 间隔) 或"狂发上行"(间隔太小)。
 *
 * actionOwner 不用手搓字节: 手搓只证明解析器自洽, 证明不了与编码器一致。这里先
 * 用 GameCommand.read 解出真实指令对象, 再用其 write() 取真实生产字节后断言。
 *
 * 无头: 只用内存流, 不需要 socket 与 Gdx 运行时。
 */
package com.desertstormfront.test;

import com.desertstormfront.command.GameCommand;
import com.desertstormfront.net.wire.ClientWireCodec;
import com.desertstormfront.net.wire.Wire;
import com.desertstormfront.net.wire.frames.SyncMsg;
import com.desertstormfront.net.wire.frames.TypingMsg;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Arrays;

public final class WireProtocolTest {
    private WireProtocolTest() {
    }

    /** AttackGroundCommand 在 GameCommand.commandClasses 中的下标 (0..20)。 */
    private static final int IDX = 6;
    private static final int PLAYER_ID = 4242;

    public static void main(String[] args) throws Exception {
        opcodes();
        states();
        actionOwner();
        names();
        upstream();
        downstream();
        typing();
        Assert.report("WIRE", "protocol contract pinned");
    }

    private static void opcodes() {
        Assert.check("PING=0", Wire.PING == 0);
        Assert.check("JOIN=1", Wire.JOIN == 1);
        Assert.check("LOAD=2", Wire.LOAD == 2);
        Assert.check("ACTION=3", Wire.ACTION == 3);
        Assert.check("CHAT=4", Wire.CHAT == 4);
        Assert.check("PLAYER=5", Wire.PLAYER == 5);
        Assert.check("LOADED=6", Wire.LOADED == 6);
        Assert.check("READY=7", Wire.READY == 7);
        Assert.check("SYNC=8", Wire.SYNC == 8);
        Assert.check("ADMIN=9", Wire.ADMIN == 9);
        // 10 是原版枚举之后的第一个空闲值 (原版到 8, 本实现已用 9 做管控通道)。
        // 若将来有人把它挪走, 服务端的 switch 会把这条上行当成未知 opcode 并断开。
        Assert.check("TYPING=10", Wire.TYPING == 10);
        Assert.check("TYPING_MIN_INTERVAL_MS=2000", Wire.TYPING_MIN_INTERVAL_MS == 2000L);
        Assert.check("TYPING_TIMEOUT_MS=5000", Wire.TYPING_TIMEOUT_MS == 5000L);
        // 超时必须显著大于上报间隔, 否则持续输入的人在两次上报之间就会被判定为已停止,
        // 表现为指示闪烁。这里钉住方向 (严格大于), 不钉具体倍数。
        Assert.check("timeout outlasts the refresh interval",
                Wire.TYPING_TIMEOUT_MS > Wire.TYPING_MIN_INTERVAL_MS);
    }

    private static void states() {
        Assert.check("STATE_WAITING=0", Wire.STATE_WAITING == 0);
        Assert.check("STATE_PAUSED=1", Wire.STATE_PAUSED == 1);
        Assert.check("STATE_PLAYING=2", Wire.STATE_PLAYING == 2);
        Assert.equal("stateName(PLAYING)", Wire.stateName(Wire.STATE_PLAYING), "PLAYING");
        Assert.check("isPlaying(PLAYING)", Wire.isPlaying(Wire.STATE_PLAYING));
        Assert.check("!isPlaying(PAUSED)", !Wire.isPlaying(Wire.STATE_PAUSED));
        Assert.check("unknown rejected", !Wire.isKnownState((byte)7));
    }

    /** 造一条真实指令对象: 先按线格式喂给解码器, 再让它自己编码出生产字节。 */
    private static GameCommand sampleCommand() throws Exception {
        ByteArrayOutputStream seed = new ByteArrayOutputStream();
        DataWriter sw = new StreamDataWriter(seed);
        sw.writeBoolean(true);
        sw.writeByte((byte)IDX);
        sw.writeInt(PLAYER_ID);
        sw.writeInt(77);
        sw.writeFloat(12.5f);
        sw.writeFloat(-3.25f);
        sw.flush();
        return GameCommand.read(new StreamDataReader(new ByteArrayInputStream(seed.toByteArray())));
    }

    private static void actionOwner() throws Exception {
        GameCommand decoded = sampleCommand();
        Assert.check("decoded a real command", decoded != null);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataWriter w = new StreamDataWriter(bos);
        decoded.write(w);
        w.flush();
        byte[] raw = bos.toByteArray();
        Assert.check("length >= 6 (got=" + raw.length + ")", raw.length >= 6);
        Assert.check("non-null flag is 1", raw[0] == 1);
        Assert.check("type index preserved", (raw[1] & 0xff) == IDX);
        Assert.equal("actionOwner", Integer.valueOf(Wire.actionOwner(raw)), Integer.valueOf(PLAYER_ID));
        Assert.equal("actionType", Integer.valueOf(Wire.actionType(raw)), Integer.valueOf(IDX));
        Assert.equal("actionOwner(null)", Integer.valueOf(Wire.actionOwner(null)), Integer.valueOf(Integer.MIN_VALUE));
        Assert.check("actionType(null)==-1", Wire.actionType(null) == -1);
        Assert.check("short buffer rejected", Wire.actionOwner(new byte[]{1, 6, 0}) == Integer.MIN_VALUE);
        GameCommand again = GameCommand.read(new StreamDataReader(new ByteArrayInputStream(raw)));
        ByteArrayOutputStream bos2 = new ByteArrayOutputStream();
        DataWriter w2 = new StreamDataWriter(bos2);
        again.write(w2);
        w2.flush();
        Assert.check("encode/decode/encode stable", Arrays.equals(raw, bos2.toByteArray()));
    }

    private static void names() {
        Assert.equal("no token", Wire.encodeName("Alice", null), "Alice");
        Assert.equal("empty token", Wire.encodeName("Alice", ""), "Alice");
        String t = Wire.encodeName("Alice", "TKN");
        Assert.check("token follows separator",
                t.length() == 9 && t.charAt(5) == Wire.NAME_TOKEN_SEPARATOR && t.endsWith("TKN"));
    }

    private static void upstream() throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataWriter w = new StreamDataWriter(bos);
        ClientWireCodec.writeJoin(w);
        ClientWireCodec.writeLoad(w, "Alice", null);
        ClientWireCodec.writeLoaded(w);
        ClientWireCodec.writeSelectSlot(w, 2, "Alice", null);
        ClientWireCodec.writeReady(w, true);
        w.writeByte(Wire.ACTION);
        sampleCommand().write(w);
        ClientWireCodec.writeChat(w, "hello");
        // 上行 TYPING: 服务端 first 读 boolean。false 是能力声明, true 是"正在输入",
        // 两者都必须逐字节可往返 —— 写错成 byte 或 int 会让服务端读到错位的数据。
        ClientWireCodec.writeTyping(w, false);
        ClientWireCodec.writeTyping(w, true);
        w.flush();
        DataReader r = new StreamDataReader(new ByteArrayInputStream(bos.toByteArray()));
        Assert.equal("JOIN", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.JOIN));
        Assert.equal("LOAD", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.LOAD));
        Assert.equal("LOAD name", r.readString(), "Alice");
        Assert.equal("LOADED", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.LOADED));
        Assert.equal("PLAYER", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.PLAYER));
        Assert.equal("PLAYER slot", Integer.valueOf(r.readInt()), Integer.valueOf(2));
        Assert.equal("PLAYER name", r.readString(), "Alice");
        Assert.equal("READY", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.READY));
        Assert.check("READY value", r.readBoolean());
        Assert.equal("ACTION", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.ACTION));
        Assert.check("ACTION decodes", GameCommand.read(r) != null);
        Assert.equal("CHAT", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.CHAT));
        Assert.equal("CHAT text", r.readString(), "hello");
        Assert.equal("TYPING", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.TYPING));
        Assert.check("TYPING false (capability declaration)", !r.readBoolean());
        Assert.equal("TYPING again", Byte.valueOf(r.readByte()), Byte.valueOf(Wire.TYPING));
        Assert.check("TYPING true", r.readBoolean());
    }

    private static void downstream() throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataWriter w = new StreamDataWriter(bos);
        w.writeByte(Wire.SYNC);
        w.writeByte(Wire.STATE_PLAYING);
        w.flush();
        SyncMsg playing = (SyncMsg)ClientWireCodec.readFrame(
                new StreamDataReader(new ByteArrayInputStream(bos.toByteArray())), 4);
        Assert.check("PLAYING frame parsed", playing != null && playing.isPlaying());
        Assert.equal("PLAYING has no names", playing.names, null);

        bos = new ByteArrayOutputStream();
        w = new StreamDataWriter(bos);
        w.writeByte(Wire.SYNC);
        w.writeByte(Wire.STATE_WAITING);
        w.writeInt(2);
        w.writeString("Alice");
        w.writeString(null);
        w.writeString("Bob");
        w.writeString(null);
        w.flush();
        SyncMsg waiting = (SyncMsg)ClientWireCodec.readFrame(
                new StreamDataReader(new ByteArrayInputStream(bos.toByteArray())), 4);
        Assert.equal("connected", Integer.valueOf(waiting.connected), Integer.valueOf(2));
        Assert.equal("names[0]", waiting.names[0], "Alice");
        Assert.equal("names[1] empty", waiting.names[1], null);
        Assert.equal("names[2]", waiting.names[2], "Bob");
        Assert.equal("countTaken", Integer.valueOf(ClientWireCodec.countTaken(waiting.names)), Integer.valueOf(2));
        Assert.equal("nameAt(0)", ClientWireCodec.nameAt(waiting.names, 0), "Alice");
        Assert.equal("nameAt oob", ClientWireCodec.nameAt(waiting.names, 9), null);
    }

    /**
     * 下行 TYPING 帧 + 名字清洗。
     *
     * 名字在这里比在聊天里更危险: 聊天文本还要过 ChatHudState.collapse 那一层, 而这个
     * 名字会直接画进状态行。所以清洗放在 TypingMsg 的构造函数里 (不是调用点), 保证
     * 任何构造路径都不会漏 —— 本方法就是在钉这条不变量。
     */
    private static void typing() throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        DataWriter w = new StreamDataWriter(bos);
        w.writeByte(Wire.TYPING);
        w.writeString("Bob");
        w.flush();
        TypingMsg typed = (TypingMsg)ClientWireCodec.readFrame(
                new StreamDataReader(new ByteArrayInputStream(bos.toByteArray())), 4);
        Assert.equal("TYPING name", typed.name, "Bob");
        Assert.check("TYPING frame usable", typed.isUsable());

        Assert.equal("newline collapsed", new TypingMsg("a\nb").name, "a b");
        Assert.equal("carriage return collapsed", new TypingMsg("a\rb").name, "a b");
        Assert.equal("separator stripped", new TypingMsg("a\u0001b").name, "a b");
        Assert.equal("trimmed", new TypingMsg("  Bob  ").name, "Bob");
        Assert.equal("null name becomes empty", new TypingMsg(null).name, "");
        Assert.check("empty name not usable", !new TypingMsg("").isUsable());
        Assert.check("blank name not usable", !new TypingMsg("   ").isUsable());

        StringBuilder longName = new StringBuilder();
        for (int i = 0; i < TypingMsg.MAX_LENGTH + 25; ++i) {
            longName.append('x');
        }
        Assert.equal("long name truncated to the cap",
                Integer.valueOf(new TypingMsg(longName.toString()).name.length()),
                Integer.valueOf(TypingMsg.MAX_LENGTH));
    }
}
