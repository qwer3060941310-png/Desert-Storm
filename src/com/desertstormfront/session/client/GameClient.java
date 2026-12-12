/*
 * 纯客户端对局会话 (PC 与 APP 共用, 零平台分支)。
 *
 * -- 与旧版的区别 --
 * 旧版 GameClient 内嵌在房主进程里, 同一份代码既是客户端又是权威;
 * 本类只做客户端: 不监听端口、不推进权威模拟、不给任何客户端转发指令。
 * 权威一律在独立服务端 (D:\desertstormfront\game-server)。
 *
 * -- 线程模型 --
 * 读线程: 只做「读 opcode + 反序列化 + 入队」。世界快照无法延后反序列化
 *         (DataReader 不提供字节数组捕获), 但它只在加入/重连时发生一次。
 * 写线程: 队列 + 队列空即冲刷 (对齐服务端 PlayerConnection.writeLoop:325),
 *         把连续多条指令的系统调用降到批次级。
 * 渲染线程: update() 执行指令重放与 3x33ms 模拟推进, 按 nextTickTime 节流。
 *
 * -- 同步机制 (确定性锁步) --
 * 服务端每 99ms 广播一帧 SYNC, 帧前携带本 tick 的全部指令。客户端:
 *   1) 收齐一批 (指令..., SYNC)
 *   2) SYNC 为 PLAYING -> 依次执行指令, 再本地跑 3 次 33ms 模拟
 *   3) 用 nextTickTime 固定步长节流; 落后时回追, 长卡顿对齐当前时刻
 * 网络上只中继指令, 不同步单位状态, 带宽极低且各端战场天然一致。
 *
 * -- 不变式 --
 * 1. 协议值与服务端逐值一致 (见 net.wire.Wire)。
 * 2. 状态机单边权威: 只读 SYNC, 永不自行判定开打 (LobbyState)。
 * 3. 世界快照载入期间禁止推进模拟, 否则重连瞬间会空跑并与世界错位。
 * 4. 共享层不引用 com.desertstormfront.desktop.* (Android 编译面排除该包)。
 */
package com.desertstormfront.session.client;

import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.Net;
import com.badlogic.gdx.net.Socket;
import com.badlogic.gdx.net.SocketHints;
import com.desertstormfront.command.GameCommand;
import com.desertstormfront.game.GameEventListener;
import com.desertstormfront.game.World;
import com.desertstormfront.game.WorldSimulator;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.net.transport.ServerLocator;
import com.desertstormfront.net.wire.ClientWireCodec;
import com.desertstormfront.net.wire.Wire;
import com.desertstormfront.net.wire.frames.ChatMsg;
import com.desertstormfront.net.wire.frames.SlotMsg;
import com.desertstormfront.net.wire.frames.SyncMsg;
import com.desertstormfront.net.wire.frames.TypingMsg;
import com.desertstormfront.net.wire.frames.WorldSnapshot;
import com.noblemaster.lib.i18n.Messages;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import com.noblemaster.lib.log.OsfLog;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

public final class GameClient {
    /** 单个模拟步长, 与服务端 --step-ms 一致。 */
    public static final int STEP_MS = 33;
    /** 每网络帧推进的模拟步数, 与服务端 --steps-per-tick 一致。 */
    public static final int STEPS_PER_TICK = 3;
    /** 等待权威世界快照的最长时间。 */
    private static final long WORLD_TIMEOUT_MS = 15000L;

    /** 一次待写出的动作; 全部经写线程发出, 读线程与渲染线程都不直接碰输出流。 */
    private interface WriteAction {
        void write(DataWriter out);
    }

    private final Object lock = new Object();
    /** 下行待处理: 只放 GameCommand 与 SyncMsg, 批次以 SyncMsg 收尾。 */
    private final ArrayDeque<Object> incoming = new ArrayDeque<Object>();
    private final List<GameCommand> commandsToExecute = new ArrayList<GameCommand>(64);
    private final Object outboxLock = new Object();
    private final ArrayDeque<WriteAction> outbox = new ArrayDeque<WriteAction>();
    private final List<WriteAction> sendBatch = new ArrayList<WriteAction>(64);

    private final LobbyState lobbyState = new LobbyState();
    private final LatencyMonitor latencyMonitor = new LatencyMonitor();
    private final ReconnectController reconnect;

    private volatile Socket socket;
    private volatile DataReader in;
    private volatile DataWriter out;
    private volatile Thread readerThread;
    private volatile Thread writerThread;
    private volatile boolean worldLoading;
    /**
     * 本地世界的派生结构 (TerrainGrid 的 renderPositions / 占用网格 / 寻路场)
     * 是否已重建。
     *
     * 快照只带权威状态, 不带派生结构 —— 服务端加载后同样要重建
     * (game-server 的 Rt.rebuildSpatialIndex)。游戏侧由 GameScreen 的
     * BackgroundTask 重建 (与单机读档同一路径), 因此必须由上层在重建完成后
     * 调 markWorldReady()。
     *
     * 在此之前禁止推进模拟: 否则模拟会与后台重建线程并发修改同一个 world,
     * 且会读到尚未建立的 renderPositions 而 NPE。
     */
    private volatile boolean worldReady;


    private String targetAddress;
    private int targetPort;
    private String playerName;
    private String token;

    private volatile World world;
    private int slotCount;
    private volatile int playerIndex = -1;
    private int claimedSlot = -1;
    private boolean readySent;
    private int pendingStateCount;
    private int ticksRemaining;
    private long nextTickTime;
    /** 聊天记录 (保留期裁剪、修订号、逐条快照都在里面, 见 ChatLog 的说明)。 */
    private final ChatLog chatLog = new ChatLog();
    /** 「谁正在输入」(本地超时判定, 见 TypingTracker 的说明)。 */
    private final TypingTracker typing = new TypingTracker();
    /** 上次上报「正在输入」的时刻, 用于按 Wire.TYPING_MIN_INTERVAL_MS 节流。 */
    private volatile long lastTypingAt;
    /**
     * 是否启用「输入中」扩展。
     *
     * <p>关掉时**一条 TYPING 都不发**, 连能力声明也不发。这是连接未打补丁服务端的唯一
     * 出路: 那种服务端的读循环遇到未知 opcode 会直接断开, 而能力声明会在连上后立刻发。
     * 默认开 (线上服务端已支持), 由 MultiplayerGameMode 按 user.config 覆盖。
     */
    private volatile boolean typingEnabled = true;
    private boolean abandonedLogged;

    public GameClient() {
        this.reconnect = new ReconnectController(new Handler());
    }

    // ==================== 连接建立 ====================

    /**
     * 连接权威服务端并等待世界快照。
     *
     * @throws IOException 连不上、或连上但拿不到世界快照 (超时/被拒)
     */
    public void start(ServerLocator.Result target, String playerName, String token) throws IOException {
        if (target == null || !target.isUsable()) {
            throw new IOException("No usable server address");
        }
        this.targetAddress = target.address;
        this.targetPort = target.port;
        this.playerName = playerName == null ? "" : playerName;
        this.token = token;
        this.openConnection();
        if (!this.awaitWorld()) {
            this.closeConnection();
            throw new IOException(Messages.get("CountNotConnectETC[i18n]: Could not connect to game. Possible causes include:\n\n(1) Game Full\n(2) Host Closed\n(3) Bad Connection"));
        }
        this.reconnect.start();
    }

    /** 打开 socket、启动收发线程并发出握手 (JOIN + LOAD)。 */
    private void openConnection() throws IOException {
        SocketHints hints = new SocketHints();
        hints.connectTimeout = 5000;
        hints.performancePrefConnectionTime = 0;
        hints.performancePrefLatency = 1;
        hints.performancePrefBandwidth = 0;
        hints.trafficClass = 20;
        hints.keepAlive = true;
        hints.tcpNoDelay = true;
        hints.sendBufferSize = 4096;
        hints.receiveBufferSize = 4096;
        hints.linger = false;
        hints.lingerDuration = 0;

        Socket s = Gdx.net.newClientSocket(Net.Protocol.TCP, this.targetAddress, this.targetPort, hints);
        this.socket = s;
        this.out = new StreamDataWriter(s.getOutputStream());
        this.in = new StreamDataReader(s.getInputStream());

        synchronized (this.lock) {
            this.incoming.clear();
            this.pendingStateCount = 0;
        }
        this.ticksRemaining = 0;
        this.nextTickTime = 0L;
        this.worldLoading = true;
        this.worldReady = false;
        this.lobbyState.reset();
        this.latencyMonitor.reset();

        Thread r = new Thread(new Runnable() {
            @Override
            public void run() {
                readLoop();
            }
        }, "mp-client-r");
        r.setDaemon(true);
        this.readerThread = r;
        r.start();

        Thread w = new Thread(new Runnable() {
            @Override
            public void run() {
                writeLoop();
            }
        }, "mp-client-w");
        w.setDaemon(true);
        this.writerThread = w;
        w.start();

        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeJoin(w);
                ClientWireCodec.writeLoad(w, GameClient.this.playerName, GameClient.this.token);
            }
        });
        OsfLog.info("Multiplayer: connecting to " + this.targetAddress + ":" + this.targetPort);
    }

    /** 轮询等待世界快照; 读线程结束视为失败。 */
    private boolean awaitWorld() {
        long deadline = System.currentTimeMillis() + WORLD_TIMEOUT_MS;
        while (System.currentTimeMillis() < deadline) {
            if (this.world != null) {
                return true;
            }
            if (this.readerThread == null) {
                return false;
            }
            try {
                Thread.sleep(100L);
            }
            catch (InterruptedException interruptedException) {
                return false;
            }
        }
        return this.world != null;
    }

    // ==================== 读线程 ====================

    private void readLoop() {
        Thread self = Thread.currentThread();
        try {
            while (self == this.readerThread) {
                Object frame = ClientWireCodec.readFrame(this.in, this.slotCount);
                if (frame == null) {
                    OsfLog.info("Multiplayer: unknown opcode, ignoring");
                    continue;
                }
                if (frame instanceof WorldSnapshot) {
                    this.onWorldSnapshot((WorldSnapshot)frame);
                }
                else if (frame instanceof GameCommand) {
                    synchronized (this.lock) {
                        this.incoming.addLast(frame);
                    }
                }
                else if (frame instanceof SyncMsg) {
                    synchronized (this.lock) {
                        this.incoming.addLast(frame);
                        ++this.pendingStateCount;
                    }
                }
                else if (frame instanceof SlotMsg) {
                    this.onSlotAssigned((SlotMsg)frame);
                }
                else if (frame instanceof ChatMsg) {
                    this.onChat((ChatMsg)frame);
                }
                else if (frame instanceof TypingMsg) {
                    this.onTyping((TypingMsg)frame);
                }
            }
        }
        catch (Exception exception) {
            if (self == this.readerThread) {
                OsfLog.info("Multiplayer: connection lost: " + exception);
            }
        }
        finally {
            this.readerThread = null;
            this.reconnect.onDisconnected(System.currentTimeMillis());
        }
    }

    /**
     * 收到权威世界快照: 整体替换本地世界, 回 LOADED, 并重放席位与准备状态。
     *
     * 替换而非合并是刻意的: 快照是服务端在会话锁内构造的自洽状态, 合并会把它
     * 与本地已跑过的模拟混在一起, 造成两个 world 错位。
     */
    private void onWorldSnapshot(WorldSnapshot snapshot) {
        this.world = snapshot.world;
        this.slotCount = snapshot.names.length;
        this.playerIndex = -1;
        this.lobbyState.reset();
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeLoaded(w);
                // 紧接着声明「支持输入中指示」: 服务端收到任意一条 [10] 才认本连接具备该
                // 扩展, 之后才会把别人的输入状态发给它。这里发 false 是**真实状态**
                // (此刻确实还没开始输入), 所以这条声明不撒谎, 也就不必在"真的开始输入"
                // 时额外补一次。重连会重新走这里, 能力声明因此会自动重发。
                if (GameClient.this.typingEnabled) {
                    ClientWireCodec.writeTyping(w, false);
                }
            }
        });
        // 重连回归: 服务端按 uid 保留了席位, 这里再显式声明一次保证名单一致
        // (首次加入时 claimedSlot 为 -1, 不会多发)。
        if (this.claimedSlot >= 0) {
            this.selectSlot(this.claimedSlot, this.playerName);
        }
        if (this.readySent) {
            this.setReady(true);
        }
        this.worldLoading = false;
        OsfLog.info("Multiplayer: world snapshot received, slots=" + this.slotCount);
    }

    private void onSlotAssigned(SlotMsg msg) {
        this.playerIndex = msg.slot;
        OsfLog.info("Multiplayer: assigned to slot " + msg.slot);
    }

    private void onChat(ChatMsg msg) {
        this.chatLog.append(msg.text, System.currentTimeMillis());
    }

    /**
     * 收到「某人正在输入」。
     *
     * <p>这里只记录, 不做任何超时判断 —— 超时是 {@link TypingTracker} 在**读取**时判定的,
     * 因为「停止输入」没有对应的下行帧, 只能靠读取侧发现条目过期。
     */
    private void onTyping(TypingMsg msg) {
        if (msg.isUsable()) {
            this.typing.note(msg.name, System.currentTimeMillis());
        }
    }

    // ==================== 写线程 ====================

    private void enqueue(WriteAction action) {
        synchronized (this.outboxLock) {
            this.outbox.addLast(action);
            this.outboxLock.notifyAll();
        }
    }

    private void writeLoop() {
        Thread self = Thread.currentThread();
        try {
            while (self == this.writerThread) {
                synchronized (this.outboxLock) {
                    while (this.outbox.isEmpty()) {
                        if (this.writerThread != self) {
                            return;
                        }
                        this.outboxLock.wait(200L);
                        if (this.writerThread != self) {
                            return;
                        }
                    }
                    // 队列已空则立即冲刷保低延迟; 有积压则攒一批再冲, 省系统调用
                    this.sendBatch.clear();
                    while (!this.outbox.isEmpty()) {
                        this.sendBatch.add(this.outbox.pollFirst());
                    }
                }
                for (int i = 0; i < this.sendBatch.size(); i++) {
                    this.sendBatch.get(i).write(this.out);
                }
                this.out.flush();
            }
        }
        catch (Exception exception) {
            if (self == this.writerThread) {
                OsfLog.info("Multiplayer: send loop ended: " + exception);
            }
        }
        finally {
            this.writerThread = null;
        }
    }

    // ==================== 上行指令 ====================

    /** 选择席位。 */
    public void selectSlot(final int slot, final String displayName) {
        this.claimedSlot = slot;
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeSelectSlot(w, slot, displayName, GameClient.this.token);
            }
        });
    }

    /** 准备 / 取消准备。 */
    public void setReady(final boolean ready) {
        this.readySent = ready;
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeReady(w, ready);
            }
        });
    }

    /** 上报一条操作指令; 服务端校验归属后排序广播给全体。 */
    public void sendCommand(final GameCommand command) {
        if (command == null) {
            return;
        }
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeAction(w, command);
            }
        });
    }

    /** 发送聊天; 服务端另有 1000ms 频控。 */
    public void sendChat(final String text) {
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeChat(w, text);
            }
        });
    }

    /**
     * 上报「我正在输入」。输入框内容变化时调用, 由本方法自己节流。
     *
     * <p>── 为什么只有这一个方向的上行 ──
     * 线格式是 {@code [10][boolean]}, 但服务端只转发 {@code true}
     * (PlayerConnection.onTyping 在 false 时直接 return), 而**接收侧靠本地超时熄灭**
     * (Wire.TYPING_TIMEOUT_MS)。因此「我停止输入了」在协议里没有也不需要有下行帧,
     * 自然也就不提供 sendTyping(false) 这样的方法 —— 发了也没人读, 只会让后来的
     * 读者以为存在一条"停止"通路。
     *
     * <p>节流放在这里而不是 UI: 「距上次上报多久」是会话级状态, 而 UI 的输入事件一秒
     * 可能来几十次, 且同一秒内重复上报没有信息量 —— 服务端也只按同样粒度转发。
     * 节流窗口内如果持续输入, 下一次编辑会自然落在窗口之外, 指示因此不会断。
     */
    public void notifyTyping() {
        if (!this.typingEnabled) {
            return;
        }
        long now = System.currentTimeMillis();
        if (now - this.lastTypingAt < Wire.TYPING_MIN_INTERVAL_MS) {
            return;
        }
        this.lastTypingAt = now;
        this.enqueue(new WriteAction() {
            @Override
            public void write(DataWriter w) {
                ClientWireCodec.writeTyping(w, true);
            }
        });
    }

    /**
     * 开关「输入中」扩展。见 {@link #typingEnabled} 字段的说明 ——
     * 关闭时连能力声明都不发, 用于连接未打补丁的服务端。
     */
    public void setTypingEnabled(boolean enabled) {
        this.typingEnabled = enabled;
    }

    /** 是否启用了「输入中」扩展。 */
    public boolean isTypingEnabled() {
        return this.typingEnabled;
    }

    // ==================== 每帧推进 (渲染线程) ====================

    /**
     * 处理一批指令并按固定步长推进模拟。
     *
     * @return 当前是否处于对战中 (上层据此决定是否渲染战场)
     */
    public boolean update(GameEventListener listener) {
        // 快照载入/重连期间不推进: 否则会在世界被整体替换的同时空跑模拟
        if (this.worldLoading || this.world == null) {
            return false;
        }
        // 派生结构未重建前同样不推进: 否则会与 BackgroundTask 的后台重建并发,
        // 且会读到尚未建立的 renderPositions 而 NPE。
        if (!this.worldReady) {
            return false;
        }
        if (this.reconnect.isAbandoned()) {
            if (!this.abandonedLogged) {
                this.abandonedLogged = true;
                OsfLog.info("Multiplayer: reconnect grace expired after "
                        + this.reconnect.attempts() + " attempt(s), abandoned");
            }
            return false;
        }
        this.drainBatches();
        long remaining = this.nextTickTime - System.currentTimeMillis();
        if (this.ticksRemaining > 0 && remaining < 12L) {
            WorldSimulator.tick(this.world, listener, STEP_MS);
            --this.ticksRemaining;
            if (remaining > 0L) {
                try {
                    Thread.sleep(remaining);
                }
                catch (InterruptedException interruptedException) {}
            }
            this.nextTickTime += STEP_MS;
        }
        return this.lobbyState.isPlaying();
    }

    /**
     * 取出一批 (指令..., SYNC) 并执行。
     *
     * 批次以 SYNC 收尾: 读线程只在收到 SYNC 时才增加 pendingStateCount, 因此
     * pendingStateCount>0 必然意味着队列里至少有一个 SYNC, 不会出现取空越界。
     */
    private void drainBatches() {
        while (this.ticksRemaining == 0 && this.pendingStateCount > 0) {
            this.commandsToExecute.clear();
            Object tail;
            synchronized (this.lock) {
                tail = this.incoming.pollFirst();
                while (tail instanceof GameCommand) {
                    this.commandsToExecute.add((GameCommand)tail);
                    tail = this.incoming.pollFirst();
                }
                --this.pendingStateCount;
            }
            if (tail instanceof SyncMsg) {
                SyncMsg sync = (SyncMsg)tail;
                this.lobbyState.apply(sync);
                this.latencyMonitor.onSync();
            }
            if (!this.lobbyState.isPlaying()) {
                continue; // 等待中/暂停: 只更新名单, 不推进模拟
            }
            for (int i = 0; i < this.commandsToExecute.size(); i++) {
                this.commandsToExecute.get(i).execute(this.world);
            }
            this.ticksRemaining = STEPS_PER_TICK;
            long now = System.currentTimeMillis();
            if (this.nextTickTime < now) {
                this.nextTickTime = now;
                continue;
            }
            // 落后两帧以上时回追, 把积压的 tick 压缩掉
            if (this.pendingStateCount >= 2) {
                this.nextTickTime -= 2L * (this.pendingStateCount - 1);
            }
        }
    }

    // ==================== 查询 ====================

    public World getWorld() {
        return this.world;
    }

    /** 本连接对应的玩家; 未占位时返回 null。 */
    public Player getPlayer() {
        if (this.playerIndex < 0 || this.world == null) {
            return null;
        }
        return (Player)this.world.getPlayers().get(this.playerIndex);
    }

    public int getPlayerIndex() {
        return this.playerIndex;
    }

    public LobbyState getLobbyState() {
        return this.lobbyState;
    }

    public LatencyMonitor getLatencyMonitor() {
        return this.latencyMonitor;
    }

    public ReconnectController getReconnectController() {
        return this.reconnect;
    }

    /** 各席位占用者名字 (供 UI 显示); 未收到过名单时返回 null。 */
    public String[] getPlayerNames() {
        return this.lobbyState.names();
    }

    /** 在场人数 (服务端口径)。 */
    public int getPlayerCount() {
        return this.lobbyState.connected();
    }

    /**
     * 聊天修订号: 每收到一条消息 +1。
     *
     * <p>用它判断"这一帧有没有新消息"。**不要用条数代替** —— 条数会因保留期裁剪而减少,
     * 前后差值可能是负数, 于是新消息会被误判成没有变化。
     */
    public long getChatRevision() {
        return this.chatLog.revision();
    }

    /**
     * 最近若干条聊天, 最新在前。
     *
     * @param max 最多返回条数
     */
    public String[] getRecentChat(int max) {
        return this.chatLog.recent(max);
    }

    /**
     * 「谁正在输入」的名单文本, 名字之间用 {@code separator} 连接。
     *
     * <p>返回空串表示当前没人输入。**必须由显示侧周期性调用** —— 超时判定发生在读取时
     * (见 TypingTracker), 不读就永远不会发现某人已经停止输入。
     */
    public String getTypingText(String separator) {
        return this.typing.joined(System.currentTimeMillis(), separator);
    }

    /** 正在输入的人数; 同样会顺手剔除已超时的条目。 */
    public int getTypingCount() {
        return this.typing.count(System.currentTimeMillis());
    }

    /**
     * 「输入中」活跃集合的修订号, 仅在集合变化时推进。
     *
     * <p>与 {@link #getChatRevision} 同理是单调量, 不能用人数据替: 人数会在有人超时时
     * 减少, 前后差值是负数, 新出现的输入者会被误判成"没有变化"。
     */
    public long getTypingRevision() {
        return this.typing.revision();
    }

    public boolean isConnected() {
        return this.readerThread != null;
    }

    /** 是否已被判定放弃 (宽限期到点)。 */
    /**
     * 通知客户端「本地世界的派生结构已重建完毕」。
     *
     * 由 GameScreen 在 BackgroundTask 完成 (与单机读档同一路径) 后调用; 早于此调用
     * 时 update() 一律不推进模拟。
     */
    public void markWorldReady() {
        this.worldReady = true;
    }

    /** 本地世界是否已可安全参与模拟。 */
    public boolean isWorldReady() {
        return this.worldReady;
    }

    public boolean isAbandoned() {
        return this.reconnect.isAbandoned();
    }

    // ==================== 断开 ====================

    /** 主动断开并停止重连策略。 */
    public void disconnect() {
        this.reconnect.stop();
        this.closeConnection();
    }

    private void closeConnection() {
        // 断线后别人的"正在输入"状态立刻失效: 它只对当前的连接有意义 (能力声明是按连接
        // 协商的), 留着会以最长 5s 的残影显示在已经结束的对局界面上。
        this.typing.clear();
        this.readerThread = null;
        this.writerThread = null;
        DataWriter w = this.out;
        DataReader r = this.in;
        Socket s = this.socket;
        this.out = null;
        this.in = null;
        this.socket = null;
        if (w != null) {
            try {
                w.close();
            }
            catch (Exception exception) {}
        }
        if (r != null) {
            try {
                r.close();
            }
            catch (Exception exception) {}
        }
        if (s != null) {
            try {
                s.dispose();
            }
            catch (Exception exception) {}
        }
    }

    // ==================== 重连回调 ====================

    /** 把断线策略接到本客户端的 socket 与线程生命周期上。 */
    private final class Handler implements ReconnectController.Handler {
        @Override
        public boolean isConnected() {
            return GameClient.this.isConnected();
        }

        @Override
        public boolean isSilentLoss() {
            return GameClient.this.latencyMonitor.isSilentLoss(System.currentTimeMillis());
        }

        @Override
        public void closeConnection() {
            GameClient.this.closeConnection();
        }

        @Override
        public boolean reopenConnection() {
            try {
                GameClient.this.closeConnection();
                GameClient.this.openConnection();
                return GameClient.this.awaitWorld();
            }
            catch (Exception exception) {
                OsfLog.info("Multiplayer: reconnect failed: " + exception);
                return false;
            }
        }
    }
}
