/*
 * 断线策略: 决定「何时重试、重试到何时放弃」。
 *
 * 客户端重连是服务端状态机的延伸, 不是独立逻辑: 是否还在局内、能否回归、谁赢,
 * 裁决权始终在服务端 GameSession。本类只负责在宽限期内把连接建回来并重发握手,
 * 让服务端有机会把权威世界快照 (LOAD) 重新下发。
 *
 *   OBSERVING --读线程结束/静默断线--> WAITING
 *   WAITING --探测可连--> RECONNECTING --成功--> OBSERVING
 *   RECONNECTING --被拒或宽限到点--> ABANDONED
 *
 * 宽限期取服务端 --reconnect-grace 默认值 120s, 保证客户端不比服务端更早放弃,
 * 也不会白等更久; 第二批接入控制面后改由房间元数据下发。
 *
 * 探活与重连都会阻塞 (connectTimeout 5s), 故跑在独立 daemon 线程上, 绝不占用
 * 渲染线程。socket 与线程的替换由 GameClient 内部同步完成。
 *
 * 本类刻意不引用 OsfLog/Gdx: 它是纯状态机, 保持无平台依赖才能被无头门禁直接
 * 驱动 (OsfLog.info 走 Gdx.app, 在无头环境下为 null)。需要日志的细节由
 * GameClient 在调用点输出。
 */
package com.desertstormfront.session.client;

public final class ReconnectController {
    /** 宽限期, 与服务端 --reconnect-grace 默认值一致。 */
    public static final long RECONNECT_GRACE_MS = 120000L;
    /** 探活与重试间隔。 */
    public static final long PROBE_INTERVAL_MS = 2000L;
    /** 宽限到点后的余量, 避免与服务端判弃同一瞬间竞态。 */
    public static final long GRACE_SLACK_MS = 2000L;

    /** 断线策略状态。 */
    public enum State {
        OBSERVING, WAITING, RECONNECTING, ABANDONED
    }

    /** GameClient 提供给本类的重连动作。 */
    public interface Handler {
        /** 当前是否还连着。 */
        boolean isConnected();

        /** 链路是否已静默 (连续多个 tick 无 SYNC)。 */
        boolean isSilentLoss();

        /** 主动断开当前连接 (重连前先清理旧 socket 与线程)。 */
        void closeConnection();

        /**
         * 重建连接并重发握手。
         *
         * @return true 表示已重新拿到权威世界快照
         */
        boolean reopenConnection();
    }

    private final Handler handler;
    private final long graceMs;
    private final long probeIntervalMs;
    private final long graceSlackMs;
    private State state = State.OBSERVING;
    private volatile boolean running;
    private long disconnectedAt;
    private int attempts;
    private long lastProbeAt;

    public ReconnectController(Handler handler) {
        this(handler, RECONNECT_GRACE_MS, PROBE_INTERVAL_MS, GRACE_SLACK_MS);
    }

    /** 可注入宽限期与探活间隔, 便于无头测试。 */
    public ReconnectController(Handler handler, long graceMs, long probeIntervalMs, long graceSlackMs) {
        this.handler = handler;
        this.graceMs = graceMs;
        this.probeIntervalMs = probeIntervalMs;
        this.graceSlackMs = graceSlackMs;
    }

    public State state() {
        return this.state;
    }

    public boolean isAbandoned() {
        return this.state == State.ABANDONED;
    }

    public int attempts() {
        return this.attempts;
    }

    /** 距断线已过的毫秒数; 未断线返回 0。 */
    public long downForMs(long now) {
        return this.state == State.OBSERVING ? 0L : now - this.disconnectedAt;
    }

    /** 启动策略线程。幂等。 */
    public synchronized void start() {
        if (this.running) {
            return;
        }
        this.running = true;
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                loop();
            }
        }, "mp-reconnect");
        t.setDaemon(true);
        t.start();
    }

    /** 停止策略线程。 */
    public synchronized void stop() {
        this.running = false;
    }

    /** 通知策略线程: 当前连接已断, 开始计时。 */
    public synchronized void onDisconnected(long now) {
        if (this.state != State.OBSERVING) {
            return;
        }
        this.state = State.WAITING;
        this.disconnectedAt = now;
        this.attempts = 0;
    }

    private void loop() {
        while (this.running) {
            try {
                Thread.sleep(200L);
                this.step(System.currentTimeMillis());
            }
            catch (InterruptedException interruptedException) {
                return;
            }
            catch (Exception exception) {
                // 策略线程不能因一次异常就退出, 否则会永久失去重连能力。
                // 这里不打印日志 (本类不依赖 Gdx), 失败会由下一次 WAITING 重试反映出来。
            }
        }
    }

    /**
     * 推进一次状态机。
     *
     * 公开是为了让无头门禁测试 (com.desertstormfront.test.ClientSessionTest) 能直接
     * 驱动状态迁移, 不必依赖真实线程与真实时钟 —— 断线策略的时间跨度是分钟级,
     * 用真实时间测会拖慢门禁。生产路径只由内部 loop() 调用。
     *
     * @param now 当前时刻 (毫秒)
     */
    public void step(long now) {
        if (!this.running) {
            return;
        }
        if (this.state == State.OBSERVING) {
            if (!this.handler.isConnected() || this.handler.isSilentLoss()) {
                this.onDisconnected(now);
            }
            return;
        }
        if (this.state != State.WAITING) {
            return;
        }
        if (now - this.lastProbeAt < this.probeIntervalMs) {
            return;
        }
        this.lastProbeAt = now;
        if (now - this.disconnectedAt >= this.graceMs + this.graceSlackMs) {
            this.state = State.ABANDONED;
            return;
        }
        this.state = State.RECONNECTING;
        boolean ok;
        try {
            ok = this.handler.reopenConnection();
        }
        catch (Exception exception) {
            ok = false;
        }
        this.attempts++;
        this.state = ok ? State.OBSERVING : State.WAITING;
    }
}
