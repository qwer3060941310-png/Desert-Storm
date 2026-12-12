/*
 * 线协议唯一真相源 (wire protocol single source of truth)。
 *
 * 逐值对齐权威服务端 D:\desertstormfront\game-server\src\com\osf\server\Wire.java:33-54,
 * 任何改动必须两侧同步, 否则未改动的客户端将无法直连服务端。
 *
 * ── 为什么用显式常量而不是枚举 ordinal ──
 * 原版客户端用 enum.ordinal() 编码 (NetworkOpcode.getCode), 枚举顺序一变线格式就静默改变,
 * 且与服务端没有契约保证。本类改为一组 public static final byte, 顺序无关、可审计。
 *
 * ── 上下行报文 ──
 * 客户端 -> 服务端:
 *   [1] JOIN                            会话开启 (连上来的第一个字节)
 *   [2] LOAD   [String name]            请求加载对局; 服务端回 LOAD
 *   [5] PLAYER [int slot][String name]  选择席位
 *   [6] LOADED                          世界加载完成
 *   [7] READY  [boolean]                准备状态
 *   [3] ACTION[Action]                  上报操作指令
 *   [4] CHAT   [String text]            聊天
 *   [10]TYPING [boolean]                输入中指示 (本实现新增)
 * 服务端 -> 客户端:
 *   [2] LOAD   [World][String x slotCount]      权威世界快照 + 各席位占用者
 *   [5] PLAYER [int slot]                 告知本连接被分到的席位
 *   [8] SYNC   [byte state]               帧同步推进信号 (PLAYING 时仅此一字节)
 *   [8] SYNC   [byte state][int n][String x n] 非 PLAYING 时附带在场人数与名单
 *   [3] ACTION[Action]                    已排序的指令
 *   [4] CHAT   [String text]              聊天 / 系统消息
 *   [10]TYPING [String name]              「name 正在输入」
 *
 * 首字节分流 (服务端 PlayerConnection.handshake):
 *   0 = PING 探活 (服务端回一个 0 后立即断开)
 *   1 = JOIN 玩家
 *   9 = ADMIN 后端管控 (带内踢人/关局, 客户端不发送)
 *
 * ── 令牌预留位 (第二批) ──
 * LOAD 的 name 字段承载 "显示名 + 分隔符 + 令牌": 服务端用 splitNameAndToken 拆开做入场鉴权。
 * 本批客户端只发送显示名 (令牌为空), 协议形状已为下批鉴权留好位置, 无需再改线格式。
 *
 * 纯静态、无平台依赖、无 libGDX 依赖 -- 可被无头门禁测试直接调用。
 */
package com.desertstormfront.net.wire;

public final class Wire {
    private Wire() {}

    // ==================== 消息类型 (与服务端逐值一致, 勿改) ====================

    /** 连通性探测: 客户端发 0, 服务端回 0 后断开。 */
    public static final byte PING = 0;
    /** 会话开启。 */
    public static final byte JOIN = 1;
    /** 请求加载 (上行) / 权威世界快照 (下行)。 */
    public static final byte LOAD = 2;
    /** 操作指令 (上下行同码)。 */
    public static final byte ACTION = 3;
    /** 聊天 (上下行同码)。 */
    public static final byte CHAT = 4;
    /** 选择席位 (上行带 slot+name) / 席位告知 (下行仅 slot)。 */
    public static final byte PLAYER = 5;
    /** 世界加载完成。 */
    public static final byte LOADED = 6;
    /** 准备状态。 */
    public static final byte READY = 7;
    /** 帧同步推进信号。 */
    public static final byte SYNC = 8;
    /** 后端带内管控通道; 客户端永不发送。 */
    public static final byte ADMIN = 9;

    /**
     * 聊天「输入中」指示 (本实现新增)。原版枚举只到 8，ADMIN 占 9，占用 10。
     *
     * <p>上行 {@code [10][boolean]}: 连接后先发一次 {@code false} —— 这既是**能力声明**
     * 也是「当前未输入」，随后文本框内容变化时发 {@code true}，清空/发送/失焦时发
     * {@code false}。
     *
     * <p>下行 {@code [10][String name]}: 「name 正在输入」，服务端**只发给声明过能力的
     * 连接**。刻意没有「停止输入」的下行帧 —— 接收侧按 {@link #TYPING_TIMEOUT_MS} 本地
     * 超时自动熄灭，因此丢包不会让指示永久残留。
     *
     * <p>── 为什么必须先做能力声明 ──
     * 两端的未知 opcode 处理都不可恢复: 客户端 {@code ClientWireCodec.readFrame} 遇到未知
     * opcode 返回 null 且**不消费 payload**，流会立刻错位; 服务端遇到未知 opcode 直接断开。
     * 按连接协商后, 旧客户端从不发 10 → 服务端从不给它发 10, 两边各自的旧行为完整保留。
     * 反过来说: **未打补丁的服务端**收到 10 会把本客户端断开, 所以部署顺序必须是先服务端
     * 后客户端; 若确实要连旧服务端, 用 user.config 的 {@code multiplayer_typing=false} 关掉。
     */
    public static final byte TYPING = 10;

    /**
     * 上行最小间隔(ms)。服务端按同一数值做按连接频控，客户端据此节流上报。
     * 必须与服务端 game-server 的 Wire.TYPING_MIN_INTERVAL_MS 相同。
     */
    public static final long TYPING_MIN_INTERVAL_MS = 2000L;

    /**
     * 接收侧超时(ms)。必须显著大于 {@link #TYPING_MIN_INTERVAL_MS}，否则正在持续输入的
     * 人在两次上报之间就会看到指示闪烁。服务端把该超时判定完全交给客户端，不下发停止帧。
     */
    public static final long TYPING_TIMEOUT_MS = 5000L;

    // ==================== 帧同步状态 ====================

    /** 等待玩家: 还没凑齐 / 还没全部就绪。 */
    public static final byte STATE_WAITING = 0;
    /** 暂停: 开局后有人掉线或未就绪, 模拟停住等待。 */
    public static final byte STATE_PAUSED = 1;
    /** 对战中: 每 tick 推进 3 x 33ms。 */
    public static final byte STATE_PLAYING = 2;

    // ==================== 状态查询 ====================

    public static String stateName(byte state) {
        switch (state) {
            case STATE_WAITING: return "WAITING";
            case STATE_PAUSED:  return "PAUSED";
            case STATE_PLAYING: return "PLAYING";
            default:            return "UNKNOWN(" + state + ")";
        }
    }

    /** 是否为已知状态; 未知值一律不推进对局, 避免脏数据把客户端带进错误分支。 */
    public static boolean isKnownState(byte state) {
        return state == STATE_WAITING || state == STATE_PAUSED || state == STATE_PLAYING;
    }

    /** 是否处于对战中。状态机的唯一权威是服务端, 客户端只读本值、不自行裁决。 */
    public static boolean isPlaying(byte state) {
        return state == STATE_PLAYING;
    }

    // ==================== 指令字节解析 ====================

    /**
     * 从已序列化指令字节里取出「声称的执行者 playerId」。
     *
     * 依据 GameCommand 的写布局 (GameCommand.writeOrNull):
     *   raw[0]      = writeBoolean(true) 非空标志
     *   raw[1]      = writeByte(commandClasses.indexOf(getClass())) 指令类型下标
     *   raw[2..5]   = 21 个指令类 writeFields 的首字段 writeInt(playerId), 大端
     *
     * 服务端在转发前用它校验「这条指令声称的执行者确实是这条连接占用的席位」。
     * 客户端只用它做本地自检与日志; 权威判定始终在服务端。
     *
     * @return 玩家 playerId; 格式不符时返回 Integer.MIN_VALUE
     */
    public static int actionOwner(byte[] raw) {
        if (raw == null || raw.length < 6) {
            return Integer.MIN_VALUE;
        }
        if (raw[0] == 0) {
            return Integer.MIN_VALUE; // null 指令
        }
        return ((raw[2] & 0xff) << 24) | ((raw[3] & 0xff) << 16) | ((raw[4] & 0xff) << 8) | (raw[5] & 0xff);
    }

    /** 指令类型下标 (0..20), 用于审计统计; 无指令返回 -1。 */
    public static int actionType(byte[] raw) {
        if (raw == null || raw.length < 2 || raw[0] == 0) {
            return -1;
        }
        return raw[1] & 0xff;
    }

    // ==================== 名字字段 (显示名 + 令牌) ====================

    /**
     * 名字字段内分隔显示名与入场令牌的分隔符 (U+0001), 与服务端
     * PlayerConnection.splitNameAndToken 同源。写成数值常量而非字符字面量,
     * 避免源码中出现裸控制字符。
     */
    public static final char NAME_TOKEN_SEPARATOR = (char) 0x01;

    /**
     * 组装 LOAD / PLAYER 用的 name 字段: 显示名 + 分隔符 + 令牌。
     * 令牌为 null/空时只发显示名 (本批行为); 服务端拆出空 token, 在开放模式下正常放行。
     */
    public static String encodeName(String displayName, String token) {
        String name = displayName == null ? "" : displayName;
        if (token == null || token.isEmpty()) {
            return name;
        }
        return name + NAME_TOKEN_SEPARATOR + token;
    }
}
