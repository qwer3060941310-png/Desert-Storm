/*
 * 「谁正在输入」的本地跟踪表。
 *
 * == 为什么是本地超时, 而不是等服务端下发「停止输入」 ==
 * 服务端只推「某人正在输入」这一个方向 (见 net/wire/Wire.TYPING), 停下来的事交给本地
 * 按超时熄灭。这样做有三个实际好处:
 *   1. 丢包不会让指示永久残留 —— 少一条「停止」帧最多多显示几秒, 而不是卡住不动;
 *   2. 服务端不必在 tick 循环里为每条连接做超时扫描;
 *   3. 上行「还在输入」本身就是周期性的, 中断即自然停止, 不需要额外的结束信号。
 *
 * 代价是必须让超时显著大于上行间隔, 否则持续输入的人会看到指示闪烁。
 * 两个常量都取自线协议 (Wire.TYPING_TIMEOUT_MS / TYPING_MIN_INTERVAL_MS), 只此一处真相。
 *
 * == 与 ChatLog 同样的理由: 纯逻辑 ==
 * 不碰 Widget / 字体 / Gdx, 因此能在无头门禁里被完整覆盖。ui/hud 包没有图形环境就跑
 * 不起来, 把可判定部分从控件里剥出来是唯一能钉住行为的办法。
 *
 * == 线程模型 ==
 * 读线程 note, 渲染线程 snapshot。所有方法自持锁, 调用方不需要额外同步。
 *
 * == 已知局限 (协议所限, 不是本类能解决的) ==
 * 线格式传的是**显示名**而不是 uid, 因为落席之前玩家还没有席位可标识。因此两个重名
 * 玩家会被当成同一个人。要区分开必须改协议带上 uid, 那需要服务端同时改。
 */
package com.desertstormfront.session.client;

import com.desertstormfront.net.wire.Wire;
import java.util.ArrayList;
import java.util.List;

public final class TypingTracker {

    /**
     * 指示超时: 距最近一次上报超过这个时长即视为已停止输入。
     * 直接取线协议常量, 避免两侧各写一个数字后悄悄漂移。
     */
    public static final long TIMEOUT_MS = Wire.TYPING_TIMEOUT_MS;

    /**
     * 同时跟踪的名字上限。
     *
     * 战局席位本来就只有几个, 正常远达不到; 设这个上限是为了防异常/被替换过的服务端
     * 用大量不同的名字把表撑爆 (每条只是一小段字符串, 但无上限就是内存增长面)。
     * 到达上限后新的名字直接丢弃 —— 宁可少显示一个, 也不要无界增长。
     */
    private static final int MAX_TRACKED = 16;

    private final Object lock = new Object();
    /** 首次(或重新)出现的顺序, 保证状态行里的名单不会逐帧跳动。 */
    private final List<String> names = new ArrayList<String>(8);
    private final List<Long> times = new ArrayList<Long>(8);
    /** 活跃集合每次变化 +1; 仅刷新时间戳不算变化。 */
    private long revision;

    /**
     * 记下「某人在输入」。
     *
     * <p>同一人仍在活跃期内重复上报只刷新时间戳，**不动修订号** —— 否则上行每
     * {@code TYPING_MIN_INTERVAL_MS} 上报一次，调用方就会每 2 秒收到一次「状态变了」，
     * 任何基于修订号的提示 (闪烁、音效、强制重绘) 都会被反复误触发。
     * 反之，若此人已经超时消失又重新出现，那是一次真实的状态变化，修订号 +1。
     *
     * @param name 显示名; null 或空串被忽略
     * @param now  当前时刻 (毫秒), 由调用方传入以便测试注入
     */
    public void note(String name, long now) {
        if (name == null || name.isEmpty()) {
            return;
        }
        synchronized (this.lock) {
            int at = this.names.indexOf(name);
            if (at >= 0) {
                long last = this.times.get(at).longValue();
                if (now - last >= TIMEOUT_MS) {
                    ++this.revision;
                }
                this.times.set(at, Long.valueOf(now));
                return;
            }
            this.pruneLocked(now);
            if (this.names.size() >= MAX_TRACKED) {
                return;
            }
            this.names.add(name);
            this.times.add(Long.valueOf(now));
            ++this.revision;
        }
    }

    /**
     * 当前正在输入的人, 按首次出现顺序。
     *
     * <p>读取时会顺手剔除已超时的条目 —— 这正是「停止输入」的信号来源, 因此**必须**
     * 由显示侧周期性调用 (HUD 每帧调一次), 否则指示会永远停留在最后一条上报上。
     *
     * @return 名字数组; 没人输入时是空数组 (不是 null)
     */
    public String[] snapshot(long now) {
        synchronized (this.lock) {
            this.pruneLocked(now);
            return this.names.toArray(new String[this.names.size()]);
        }
    }

    /** 当前正在输入的人数。 */
    public int count(long now) {
        synchronized (this.lock) {
            this.pruneLocked(now);
            return this.names.size();
        }
    }

    /**
     * 活跃集合的修订号, 单调递增。
     *
     * <p>变化时机严格限定为「集合变了」: 有人新出现、有人超时消失、被 {@link #clear} 清空。
     * 单纯的时间戳刷新不算。调用方据此判断是否需要重绘状态行。
     */
    public long revision() {
        synchronized (this.lock) {
            return this.revision;
        }
    }

    /** 清空 (换局/断线时调用)。空表再清是 no-op, 不会无谓地推进修订号。 */
    public void clear() {
        synchronized (this.lock) {
            if (this.names.isEmpty()) {
                return;
            }
            this.names.clear();
            this.times.clear();
            ++this.revision;
        }
    }

    /**
     * 把当前名单拼成一行。
     *
     * @param separator 分隔符, 例如 ", "
     * @return 拼接结果; 没人输入时返回空串
     */
    public String joined(long now, String separator) {
        String[] active = this.snapshot(now);
        if (active.length == 0) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < active.length; ++i) {
            if (i > 0) {
                sb.append(separator);
            }
            sb.append(active[i]);
        }
        return sb.toString();
    }

    /**
     * 剔除已超时的条目。
     *
     * <p>超时判定是 {@code now - last >= TIMEOUT_MS}, 即活跃区间为
     * {@code [last, last + TIMEOUT_MS)} —— 恰好等于超时时长的那一刻算已停止。
     * 边界刻意定成这个方向并写进门禁: 若写成 {@code >}, 「恰好一秒不差地重发」就会
     * 出现一帧空档, 表现为指示闪一下。
     */
    private void pruneLocked(long now) {
        boolean removed = false;
        for (int i = this.names.size() - 1; i >= 0; --i) {
            if (now - this.times.get(i).longValue() >= TIMEOUT_MS) {
                this.names.remove(i);
                this.times.remove(i);
                removed = true;
            }
        }
        if (removed) {
            ++this.revision;
        }
    }
}
