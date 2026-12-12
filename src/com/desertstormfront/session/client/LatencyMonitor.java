/*
 * 链路质量估算: 由 SYNC 到达节奏算出 RTT 与抖动, 分级并检测「静默断线」。
 *
 * -- 定位 --
 * 只做两件事: 给 UI 一个可显示的链路质量, 以及在 TCP 尚未报错但服务端已不再推进时
 * 尽早发现「静默断线」。它不参与任何权威判定, 也不改变模拟推进的节拍。
 *
 * -- 为什么不插值 --
 * 本作是确定性锁步: 客户端本地已经跑着与服务端同指令、同步数的模拟, 单位位置
 * 天然一致。高延迟只表现为「等推进信号」。若在此之上做状态插值, 反而会与服务端
 * 权威结果产生视觉分叉, 并破坏原版手感, 故一律不插值
 * (docs 多人联机重构方案 13)。
 *
 * -- 复杂度 --
 * 每次 onSync 为 O(1) (指数滑动平均), 可安全每 tick 调用。
 */
package com.desertstormfront.session.client;

public final class LatencyMonitor {
    /** 链路质量分级。 */
    public enum Quality {
        /** 抖动小, 正常推进。 */
        GOOD,
        /** 偶发抖动或延迟偏高, 可正常对战。 */
        FAIR,
        /** 延迟明显偏高。 */
        POOR,
        /** 连续多个 tick 未收到 SYNC, 判定为静默断线。 */
        LOST
    }

    /** 期望节拍, 与服务端 --tick-ms 默认值一致。 */
    public static final long EXPECTED_TICK_MS = 99L;
    /** 连续多久没收到 SYNC 就判定静默断线: 约 3 个 tick。 */
    public static final long SILENT_LOSS_MS = 3L * EXPECTED_TICK_MS;
    /** RTT 滑动平均系数 (新样本权重)。 */
    private static final double ALPHA = 0.2d;

    private long lastSyncAt;
    private boolean seen;
    private double rttMs = EXPECTED_TICK_MS;
    private long lastIntervalMs = -1L;
    private boolean lost;

    /** 收到一帧 SYNC 时调用, 更新统计。 */
    public void onSync() {
        this.onSync(System.currentTimeMillis());
    }

    /** 可注入时间的版本, 便于无头测试。 */
    public void onSync(long now) {
        if (this.seen) {
            long interval = now - this.lastSyncAt;
            if (interval > 0L) {
                this.lastIntervalMs = interval;
                this.rttMs = (1.0d - ALPHA) * this.rttMs + ALPHA * interval;
            }
        }
        this.lastSyncAt = now;
        this.seen = true;
        this.lost = false;
    }

    /** 距离上一次 SYNC 的毫秒数; 从未收到过返回 -1。 */
    public long sinceLastSyncMs(long now) {
        return this.seen ? now - this.lastSyncAt : -1L;
    }

    /**
     * 是否应判定为静默断线: 距上次 SYNC 超过 {@link #SILENT_LOSS_MS}。
     * 从未收到过 SYNC 时返回 false —— 刚连上还在加载世界, 不算断线。
     * 阈值取 3 个 tick 是为了避免单次 GC 停顿被误判断线。
     */
    public boolean isSilentLoss(long now) {
        if (!this.seen) {
            return false;
        }
        this.lost = now - this.lastSyncAt > SILENT_LOSS_MS;
        return this.lost;
    }

    /** 当前链路质量分级。 */
    public Quality quality(long now) {
        if (this.lost) {
            return Quality.LOST;
        }
        if (!this.seen) {
            return Quality.FAIR;
        }
        double r = this.rttMs;
        if (r <= EXPECTED_TICK_MS * 1.5d) {
            return Quality.GOOD;
        }
        if (r <= EXPECTED_TICK_MS * 3.0d) {
            return Quality.FAIR;
        }
        return Quality.POOR;
    }

    /** 平滑后的往返延迟 (毫秒)。 */
    public double rttMs() {
        return this.rttMs;
    }

    /** 最近一次实际到达间隔 (毫秒), 未收到过返回 -1。 */
    public long lastIntervalMs() {
        return this.lastIntervalMs;
    }

    /** 已收到过至少一帧 SYNC。 */
    public boolean seenSync() {
        return this.seen;
    }

    /** 复位 (新一局或重连成功后调用)。 */
    public void reset() {
        this.seen = false;
        this.lost = false;
        this.rttMs = EXPECTED_TICK_MS;
        this.lastIntervalMs = -1L;
        this.lastSyncAt = 0L;
    }

    @Override
    public String toString() {
        return "rtt=" + Math.round(this.rttMs) + "ms quality=" + quality(System.currentTimeMillis());
    }
}
