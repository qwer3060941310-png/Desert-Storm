/*
 * 客户端会话状态机门禁: 锁死 LobbyState / LatencyMonitor / ReconnectController。
 *
 * 三者都不碰 socket, 可在无头下直接驱动, 因此把最容易回归的不变量钉住:
 *   1. LobbyState 只镜像服务端 SYNC, 绝不自行把 WAITING 抬成 PLAYING
 *   2. LatencyMonitor 连续 3 个 tick 无 SYNC 才判静默断线 (避免 GC 停顿误判)
 *   3. ReconnectController 宽限期内重连成功回到 OBSERVING, 到点判弃且不可逆
 */
package com.desertstormfront.test;

import com.desertstormfront.net.wire.Wire;
import com.desertstormfront.net.wire.frames.SyncMsg;
import com.desertstormfront.session.client.LatencyMonitor;
import com.desertstormfront.session.client.LobbyState;
import com.desertstormfront.session.client.ReconnectController;

public final class ClientSessionTest {
    private ClientSessionTest() {
    }

    public static void main(String[] args) {
        lobbyState();
        latency();
        reconnect();
        Assert.report("SESSION", "client state machines pinned");
    }

    private static String[] names(String a, String b) {
        return new String[]{a, b};
    }

    /** LobbyState 必须是纯镜像: 只有 apply(SyncMsg) 能改状态。 */
    private static void lobbyState() {
        LobbyState s = new LobbyState();
        Assert.check("initial is WAITING", s.state() == Wire.STATE_WAITING);
        Assert.check("initial not playing", !s.isPlaying());
        s.apply(new SyncMsg(Wire.STATE_PLAYING, 0, null));
        Assert.check("PLAYING applied", s.isPlaying());
        Assert.equal("stateName", s.stateName(), "PLAYING");

        // 关键不变量: 不存在「时间到了就自己开打」的路径
        s.reset();
        Assert.check("after reset is WAITING", s.state() == Wire.STATE_WAITING);
        s.apply(new SyncMsg(Wire.STATE_WAITING, 2, names("Alice", null)));
        Assert.check("WAITING applied", !s.isPlaying());
        Assert.equal("connected", Integer.valueOf(s.connected()), Integer.valueOf(2));
        Assert.equal("nameAt(0)", s.nameAt(0), "Alice");
        Assert.equal("nameAt(1) empty", s.nameAt(1), null);
        Assert.equal("takenCount", Integer.valueOf(s.takenCount()), Integer.valueOf(1));
        Assert.equal("nameAt oob", s.nameAt(5), null);

        // 对战帧不带名单, 应保留上一份名单而不是清空
        s.apply(new SyncMsg(Wire.STATE_PLAYING, 0, null));
        Assert.equal("roster kept across PLAYING", s.nameAt(0), "Alice");
        // 未知状态按 WAITING 处理, 不得把 UI 带进错误分支
        s.apply(new SyncMsg((byte)9, 0, null));
        Assert.check("unknown -> WAITING", s.state() == Wire.STATE_WAITING);
    }

    /** 静默断线判定必须留够 3 个 tick 的余量。 */
    private static void latency() {
        LatencyMonitor m = new LatencyMonitor();
        long t = 1000L;
        Assert.check("no sync yet -> not loss", !m.isSilentLoss(t + 10000L));
        m.onSync(t);
        Assert.check("seen after first sync", m.seenSync());
        Assert.check("fresh sync -> not silent", !m.isSilentLoss(t + 50L));
        m.onSync(t + 99L);
        Assert.check("steady 99ms -> GOOD", m.quality(t + 99L) == LatencyMonitor.Quality.GOOD);
        Assert.equal("last interval", Long.valueOf(m.lastIntervalMs()), Long.valueOf(99L));
        Assert.check("under threshold -> ok",
                !m.isSilentLoss(t + 99L + LatencyMonitor.SILENT_LOSS_MS - 1L));
        Assert.check("over threshold -> loss",
                m.isSilentLoss(t + 99L + LatencyMonitor.SILENT_LOSS_MS + 1L));
        Assert.check("quality LOST", m.quality(t + 99L) == LatencyMonitor.Quality.LOST);
        long t2 = t + 99L + LatencyMonitor.SILENT_LOSS_MS + 1L;
        m.onSync(t2);
        m.onSync(t2 + 99L);
        Assert.check("recovered -> not LOST", m.quality(t2 + 99L) != LatencyMonitor.Quality.LOST);
        m.reset();
        Assert.check("reset clears seen", !m.seenSync());
    }

    /** 桩 handler: 让状态机测试不需要真实 socket。 */
    private static final class Stub implements ReconnectController.Handler {
        boolean connected = true;
        boolean silent;
        boolean reopenSucceeds = true;
        int reopens;

        @Override
        public boolean isConnected() {
            return this.connected;
        }

        @Override
        public boolean isSilentLoss() {
            return this.silent;
        }

        @Override
        public void closeConnection() {
            this.connected = false;
        }

        @Override
        public boolean reopenConnection() {
            ++this.reopens;
            if (this.reopenSucceeds) {
                this.connected = true;
            }
            return this.reopenSucceeds;
        }
    }

    private static void reconnect() {
        Stub h = new Stub();
        ReconnectController c = new ReconnectController(h, 1000L, 100L, 0L);
        c.start();
        Assert.check("starts OBSERVING", c.state() == ReconnectController.State.OBSERVING);

        h.connected = false;
        c.step(0L);
        Assert.check("disconnect -> WAITING", c.state() == ReconnectController.State.WAITING);

        c.step(200L);
        Assert.check("reconnect ok -> OBSERVING", c.state() == ReconnectController.State.OBSERVING);
        Assert.equal("one attempt", Integer.valueOf(c.attempts()), Integer.valueOf(1));
        Assert.equal("handler reopened once", Integer.valueOf(h.reopens), Integer.valueOf(1));

        h.silent = true;
        c.step(400L);
        Assert.check("silent loss -> WAITING", c.state() == ReconnectController.State.WAITING);

        h.reopenSucceeds = false;
        c.step(600L);
        Assert.check("failed reopen -> WAITING", c.state() == ReconnectController.State.WAITING);
        // disconnectedAt=400, grace=1000 -> 最早 now=1400 才到期
        c.step(1300L);
        Assert.check("still inside grace", c.state() == ReconnectController.State.WAITING);
        c.step(1400L);
        Assert.check("grace expired -> ABANDONED", c.state() == ReconnectController.State.ABANDONED);
        Assert.check("isAbandoned", c.isAbandoned());
        c.step(5000L);
        Assert.check("ABANDONED is terminal", c.state() == ReconnectController.State.ABANDONED);
        Assert.check("no reopen after abandon", h.reopens <= 4);
        c.stop();
    }
}
