/*
 * 客户端侧线协议编解码。
 *
 * 上行: JOIN / LOAD(name) / LOADED / PLAYER(slot,name) / READY(bool) / ACTION / CHAT / TYPING / PING
 * 下行: LOAD(World+名单) / ACTION / PLAYER(slot) / SYNC(state[,人数,名单]) / CHAT / TYPING
 *
 * ── 关于 flush 策略 ──
 * 本类只负责写字节, 不负责 flush。刷盘时机由调用方 (GameClient 的写线程) 决定:
 * 玩家连续下达多组指令时逐条 flush 会产生 N 次系统调用, 入队后批量写出、
 * 队列空即冲刷可在保持低延迟的同时把系统调用降到批次级, 对齐服务端
 * PlayerConnection.writeLoop 的做法。因此需要立即送达的握手报文,
 * 由调用方在写完队列后显式调用 flush(DataWriter)。
 *
 * ── 可测试性 ──
 * 全部为静态方法且只依赖 DataReader/DataWriter, 因此无头门禁测试可以用内存流
 * 直接驱动, 不需要 socket 与 Gdx 运行时。
 */
package com.desertstormfront.net.wire;

import com.desertstormfront.command.GameCommand;
import com.desertstormfront.game.World;
import com.desertstormfront.io.WorldSerializer;
import com.desertstormfront.net.wire.frames.ChatMsg;
import com.desertstormfront.net.wire.frames.SlotMsg;
import com.desertstormfront.net.wire.frames.SyncMsg;
import com.desertstormfront.net.wire.frames.TypingMsg;
import com.desertstormfront.net.wire.frames.WorldSnapshot;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import java.io.IOException;

public final class ClientWireCodec {
    private ClientWireCodec() {}

    // ==================== 上行 ====================

    /** 连通性探测: 发一个 0。服务端回 0 后立即断开 (PlayerConnection.handshake 128-134)。 */
    public static void writePing(DataWriter out) {
        out.writeByte(Wire.PING);
    }

    /** 会话开启。必须是连上后写的第一个字节。 */
    public static void writeJoin(DataWriter out) {
        out.writeByte(Wire.JOIN);
    }

    /**
     * 请求加载对局。name 按「显示名 + 分隔符 + 令牌」编码 (本批令牌为空)。
     * 服务端回 LOAD 权威世界快照。
     */
    public static void writeLoad(DataWriter out, String displayName, String token) {
        out.writeByte(Wire.LOAD);
        out.writeString(Wire.encodeName(displayName, token));
    }

    /** 世界加载完成。发完这条客户端才开始收 SYNC 与指令。 */
    public static void writeLoaded(DataWriter out) {
        out.writeByte(Wire.LOADED);
    }

    /** 选择席位。服务端会回一条 PLAYER 确认最终分到的席位。 */
    public static void writeSelectSlot(DataWriter out, int slot, String displayName, String token) {
        out.writeByte(Wire.PLAYER);
        out.writeInt(slot);
        out.writeString(Wire.encodeName(displayName, token));
    }

    /** 准备 / 取消准备。 */
    public static void writeReady(DataWriter out, boolean ready) {
        out.writeByte(Wire.READY);
        out.writeBoolean(ready);
    }

    /** 上报一条操作指令。由服务端排序后广播给所有客户端。 */
    public static void writeAction(DataWriter out, GameCommand command) {
        out.writeByte(Wire.ACTION);
        command.write(out);
    }

    /** 发送聊天。服务端另有 1000ms 频控, 这里只做与服务端一致的清洗。 */
    public static void writeChat(DataWriter out, String text) {
        String t = ChatMsg.sanitize(text);
        if (t.isEmpty()) {
            return;
        }
        out.writeByte(Wire.CHAT);
        out.writeString(t);
    }

    /**
     * 上报「我是否正在输入」。见 {@link Wire#TYPING}。
     *
     * 连接后必须无条件先发一次 {@code false}: 它同时是能力声明与真实状态。服务端据此
     * 才会向本连接下发别人的输入状态, 也据此保证不会给未声明能力的旧客户端发新帧。
     *
     * 与 {@link #writeChat} 不同, 这里**不做**空值早退 —— 承载信息的是那个布尔值本身,
     * {@code false} 是一条必须送达的帧。
     *
     * 节流由调用方负责 (GameClient), 因为「距上次上报多久」是会话级状态, 编解码器
     * 保持纯函数才可被门禁直接驱动。
     */
    public static void writeTyping(DataWriter out, boolean typing) {
        out.writeByte(Wire.TYPING);
        out.writeBoolean(typing);
    }

    // ==================== 下行 ====================

    /**
     * 读取一个下行报文。
     *
     * @param slotCount 席位总数, 决定 SYNC 名单的长度; 必须来自已收到的世界快照
     *                  (world.getPlayers().size()), 因为线格式只写了「在场人数」而
     *                  没有写「席位总数」。
     * @return WorldSnapshot / GameCommand / SyncMsg / SlotMsg / ChatMsg / TypingMsg 之一;
     *         未知 opcode 返回 null (调用方应记录并继续读)
     */
    public static Object readFrame(DataReader in, int slotCount) throws IOException {
        byte opcode = in.readByte();
        switch (opcode) {
            case Wire.LOAD:   return readWorldSnapshot(in);
            case Wire.ACTION: return readAction(in);
            case Wire.SYNC:   return readSync(in, slotCount);
            case Wire.PLAYER: return new SlotMsg(in.readInt());
            case Wire.CHAT:   return new ChatMsg(ChatMsg.sanitize(in.readString()));
            case Wire.TYPING: return new TypingMsg(in.readString());
            default:          return null;
        }
    }

    /**
     * 读取权威世界快照: 一个序列化世界 + 每席位占用者名字。
     * 对应服务端 GameSession.buildWorldSnapshot (224-237) 的写出顺序。
     */
    public static WorldSnapshot readWorldSnapshot(DataReader in) throws IOException {
        World world = WorldSerializer.read(in);
        int slotCount = world == null ? 0 : world.getPlayers().size();
        String[] names = new String[slotCount];
        for (int i = 0; i < slotCount; i++) {
            names[i] = in.readString();
        }
        return new WorldSnapshot(world, names);
    }

    /** 读取一条已排序的指令。 */
    public static GameCommand readAction(DataReader in) throws IOException {
        return GameCommand.read(in);
    }

    /**
     * 读取帧同步信号。PLAYING 时只有一个 state 字节; 非 PLAYING 时附带在场人数与名单。
     * 对应服务端 PlayerConnection.writeOne (337-344)。
     */
    public static SyncMsg readSync(DataReader in, int slotCount) {
        byte state = in.readByte();
        if (Wire.isPlaying(state)) {
            return SyncMsg.playing();
        }
        int connected = in.readInt();
        String[] names = new String[Math.max(0, slotCount)];
        for (int i = 0; i < names.length; i++) {
            names[i] = in.readString();
        }
        return new SyncMsg(state, connected, names);
    }

    // ==================== 状态镜像辅助 ====================

    /** 从 SYNC 名单里数出已占用的席位数 (未占用为 null)。 */
    public static int countTaken(String[] names) {
        if (names == null) {
            return 0;
        }
        int n = 0;
        for (int i = 0; i < names.length; i++) {
            if (names[i] != null) {
                ++n;
            }
        }
        return n;
    }

    /** 从 SYNC 名单里取某席位的占用者名字, 越界或未占用返回 null。 */
    public static String nameAt(String[] names, int slot) {
        if (names == null || slot < 0 || slot >= names.length) {
            return null;
        }
        return names[slot];
    }

    /** 本局需要几个真人到场 (服务端推进模拟的门槛, 取自世界自身的存活玩家数)。 */
    public static int expectedPlayers(World world) {
        if (world == null || world.getPlayers() == null) {
            return 0;
        }
        return world.getPlayers().countAlive();
    }

    /** 冲刷写缓冲。握手等需要立即送达的时机由调用方显式调用。 */
    public static void flush(DataWriter out) {
        out.flush();
    }
}
