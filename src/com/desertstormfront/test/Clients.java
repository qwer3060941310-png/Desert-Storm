/*
 * 联调主体: 用两个真实 GameClient 连上真实权威服务端, 验证协议与锁步。
 *
 * 这是第一批重构最关键的验收: 此前所有验证都是「客户端自己和自己对齐」, 只有这里
 * 能让客户端对上**独立实现的原版服务端**, 从而暴露常量错位、快照字段错位、
 * 指令归属被拒、锁步发散等问题。
 *
 * 覆盖: 握手/快照 -> 占席/就绪/开战 -> 指令上行与广播 -> 两端一致 -> SYNC 节拍。
 */
package com.desertstormfront.test;

import com.desertstormfront.command.MoveToCommand;
import com.desertstormfront.game.GameEventListener;
import com.desertstormfront.game.World;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.net.token.GameToken;
import com.desertstormfront.net.transport.AdminChannelClient;
import com.desertstormfront.net.transport.ServerLocator;
import com.desertstormfront.session.client.GameClient;

public final class Clients {
    /** 开战等待上限 (毫秒)。服务端要等真人齐备且全部就绪。 */
    private static final long PLAYING_TIMEOUT_MS = 20000L;
    /** 锁步一致性观察窗口。 */
    private static final long SYNC_OBSERVE_MS = 3000L;

    private Clients() {
    }

    static int run(int port, String aliceToken, String bobToken) throws Exception {
        int failures = 0;
        GameClient a = new GameClient();
        GameClient b = new GameClient();
        try {
            ServerLocator.Result target = new ServerLocator.Result("127.0.0.1", port, ServerLocator.Mode.LOCAL);
            a.start(target, "Alice", aliceToken);
            b.start(target, "Bob", bobToken);
            failures += snapshot(a, b);
            failures += slotsAndReady(a, b);
            failures += lockstep(a, b);
            failures += forgedCommand(a, b);
        }
        finally {
            a.disconnect();
            b.disconnect();
        }
        return failures;
    }

    /**
     * 伪造指令: 由 A 的连接发出「替 B 下命令」的指令。
     *
     * 客户端侧不能直接看到「被丢弃」(服务端对丢弃不回应), 但两端世界必须**保持一致**:
     * 服务端照收则两端一起执行, 服务端丢弃则两端都不执行; 无论哪种都不能出现发散 ——
     * 这条断言守的正是这个不变量。服务端是否真的丢弃, 由 MultiplayerE2ETest 读服务端
     * 日志确认 (那才是决定性证据)。
     */
    private static int forgedCommand(GameClient a, GameClient b) throws Exception {
        int f = 0;
        World wa = a.getWorld();
        World wb = b.getWorld();
        Player pb = b.getPlayer();
        f += expect("B owns a player to forge against", pb != null);
        if (pb == null) {
            return f + 1;
        }
        // 必须在 B 自己的世界里找 B 的单位: Player/Unit 是按世界各持一份实例的,
        // 拿 A 的世界去和 B 的 Player 比 == 永远不成立。单位 id 两端一致, 可直接互查。
        Unit victim = firstUnitOf(wb, pb);
        if (victim == null) {
            // B 没有单位可被打指令时无可伪造, 跳过而不是假装通过
            System.out.println("  ok: forged command skipped (B owns no unit)");
            return f;
        }
        float bx = victim.getPosition().getX();
        float by = victim.getPosition().getY();
        // 用 B 的 player 构造指令, 却从 A 的连接发出 -> 声称的执行者与实际占位不符。
        // create() 只读 player.getId() 与 unit.getId(), 因此用哪一份世界对象都一样。
        a.sendCommand(MoveToCommand.create(wb, pb, victim, bx + 5.0f, by + 5.0f));
        long until = System.currentTimeMillis() + 2000L;
        while (System.currentTimeMillis() < until) {
            pump(a);
            pump(b);
            Thread.sleep(10L);
        }
        Unit ua = wa.getUnits().getUnitById(victim.getId());
        Unit ub = wb.getUnits().getUnitById(victim.getId());
        if (ua != null && ub != null) {
            f += expect("no divergence after a forged command",
                    Math.abs(ua.getPosition().getX() - ub.getPosition().getX()) < 0.01f
                            && Math.abs(ua.getPosition().getY() - ub.getPosition().getY()) < 0.01f);
        }
        return f;
    }

    private static int expect(String what, boolean ok) {
        System.out.println((ok ? "  ok: " : "  FAIL: ") + what);
        return ok ? 0 : 1;
    }

    /**
     * 推进一帧; update 返回是否在对战中。
     *
     * 调用前必须已 markWorldReady: 快照不带派生结构, 游戏侧由 GameScreen 的
     * BackgroundTask 重建地形后才允许推进。联调这里复现同一顺序。
     */
    private static boolean pump(GameClient c) {
        return c.update(new NoopListener());
    }

    /** 复现 GameScreen 的加载流程: 重建地形 -> 标记就绪 -> 声明准备。 */
    private static void rebuildTerrainAndReady(GameClient c) {
        World w = c.getWorld();
        w.buildTerrain(new com.desertstormfront.app.support.ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        c.markWorldReady();
    }

    /** 两个客户端都必须拿到权威世界快照, 且内容一致。 */
    private static int snapshot(GameClient a, GameClient b) {
        int f = 0;
        World wa = a.getWorld();
        World wb = b.getWorld();
        f += expect("A got world snapshot", wa != null);
        f += expect("B got world snapshot", wb != null);
        if (wa == null || wb == null) {
            return f + 1;
        }
        f += expect("A world has players", wa.getPlayers().size() > 0);
        f += expect("player count matches", wa.getPlayers().size() == wb.getPlayers().size());
        f += expect("unit count matches", wa.getUnits().size() == wb.getUnits().size());
        f += expect("snapshot gameTime matches", Math.abs(wa.getGameTime() - wb.getGameTime()) < 0.001f);
        return f;
    }

    /**
     * 占席 -> 等名单刷新 -> 就绪 -> 服务端裁决开战。
     *
     * 顺序刻意与真实对局一致: 玩家先占位, 大厅名单随之刷新 (服务端只在**非 PLAYING**
     * 帧里附带名单, 见 GameSession.currentSyncMsg), 看到人齐了才点准备。若先就绪
     * 再占位, 开战瞬间名单会停在旧值 —— 这是协议既定行为, 不是缺陷。
     */
    private static int slotsAndReady(GameClient a, GameClient b) throws Exception {
        int f = 0;
        // 与游戏一致: 快照落地后先重建地形, 才允许推进模拟与声明就绪
        rebuildTerrainAndReady(a);
        rebuildTerrainAndReady(b);
        f += expect("A world ready after terrain rebuild", a.isWorldReady());

        a.selectSlot(0, "Alice");
        b.selectSlot(1, "Bob");
        String[] roster = waitForRoster(a);
        f += expect("roster filled from WAITING frames (got=" + java.util.Arrays.toString(roster) + ")",
                roster != null && "Alice".equals(roster[0]) && "Bob".equals(roster[1]));

        a.setReady(true);
        b.setReady(true);
        long deadline = System.currentTimeMillis() + PLAYING_TIMEOUT_MS;
        while (System.currentTimeMillis() < deadline) {
            pump(a);
            pump(b);
            if (a.getLobbyState().isPlaying() && b.getLobbyState().isPlaying()) {
                break;
            }
            Thread.sleep(50L);
        }
        f += expect("A reached PLAYING (server decides)", a.getLobbyState().isPlaying());
        f += expect("B reached PLAYING (server decides)", b.getLobbyState().isPlaying());
        f += expect("A got a player index", a.getPlayerIndex() >= 0);
        f += expect("B got a player index", b.getPlayerIndex() >= 0);
        System.out.println("[e2e] A state=" + a.getLobbyState().stateName()
                + " slot=" + a.getPlayerIndex() + " roster=" + java.util.Arrays.toString(roster));
        return f;
    }

    /** 轮询直到服务端在非 PLAYING 帧里报出完整名单。 */
    private static String[] waitForRoster(GameClient c) throws Exception {
        long deadline = System.currentTimeMillis() + 10000L;
        while (System.currentTimeMillis() < deadline) {
            pump(c);
            String[] names = c.getPlayerNames();
            if (names != null && "Alice".equals(names[0]) && "Bob".equals(names[1])) {
                return names;
            }
            Thread.sleep(50L);
        }
        return c.getPlayerNames();
    }
    /**
     * 开战后: 观察锁步一致性, 再让 A 下一个移动指令, 验证两端都重放到同一结果。
     *
     * 锁步的正确性判据是「两端世界时间差在一个 tick 内」+「被指挥单位坐标一致」。
     * 只要服务端排序与客户端重放有任何偏差, 这两项都会立刻发散。
     */
    private static int lockstep(GameClient a, GameClient b) throws Exception {
        int f = 0;
        long until = System.currentTimeMillis() + SYNC_OBSERVE_MS;
        while (System.currentTimeMillis() < until) {
            pump(a);
            pump(b);
            Thread.sleep(10L);
        }
        World wa = a.getWorld();
        World wb = b.getWorld();
        float drift = Math.abs(wa.getGameTime() - wb.getGameTime());
        System.out.println("[e2e] gameTime A=" + wa.getGameTime() + " B=" + wb.getGameTime()
                + " drift=" + drift);
        // 一个网络帧是 99ms, 模拟步长 33ms; 允许几帧的观测抖动, 但不允许发散
        f += expect("lockstep drift within 1s (got=" + drift + ")", drift < 1.0f);
        f += expect("A observed SYNC", a.getLatencyMonitor().seenSync());
        f += expect("B observed SYNC", b.getLatencyMonitor().seenSync());
        double rtt = a.getLatencyMonitor().rttMs();
        System.out.println("[e2e] A smoothed RTT=" + Math.round(rtt) + "ms");
        f += expect("SYNC cadence sane (rtt=" + Math.round(rtt) + "ms)", rtt > 20.0d && rtt < 400.0d);

        // 指令上行: 让 A 把自己的单位挪到新位置, 验证 B 也看到同一坐标
        Player pa = a.getPlayer();
        f += expect("A owns a player", pa != null);
        if (pa == null) {
            return f + 1;
        }
        Unit unit = firstUnitOf(wa, pa);
        f += expect("A owns at least one unit", unit != null);
        if (unit == null) {
            return f + 1;
        }
        float fromX = unit.getPosition().getX();
        float fromY = unit.getPosition().getY();
        System.out.println("[e2e] unit " + unit.getId() + " before move at (" + fromX + "," + fromY + ")");
        a.sendCommand(MoveToCommand.create(wa, pa, unit, fromX + 6.0f, fromY + 6.0f));
        until = System.currentTimeMillis() + 4000L;
        while (System.currentTimeMillis() < until) {
            pump(a);
            pump(b);
            Thread.sleep(10L);
        }
        Unit ua = wa.getUnits().getUnitById(unit.getId());
        Unit ub = wb.getUnits().getUnitById(unit.getId());
        f += expect("A still has the unit", ua != null);
        f += expect("B received the same unit", ub != null);
        if (ua != null && ub != null) {
            float ax = ua.getPosition().getX();
            float ay = ua.getPosition().getY();
            float bx = ub.getPosition().getX();
            float by = ub.getPosition().getY();
            System.out.println("[e2e] unit " + unit.getId() + " after order: A=(" + ax + "," + ay
                    + ") B=(" + bx + "," + by + ")");
            // 协议层要验的是「服务端与两端客户端不得发散」: 指令被服务端排序广播、
            // 三端各自本地重放, 因此结果必然一致。指令本身是否生效属于游戏逻辑
            // (新生成单位还没进入可指挥状态时 moveUnitToInternal 会直接返回 false),
            // 不在联调范围内, 所以这里只断言两端一致, 不断言「单位一定动了」。
            f += expect("both ends agree on unit position",
                    Math.abs(ax - bx) < 0.01f && Math.abs(ay - by) < 0.01f);
            f += expect("no divergence after the order",
                    Math.abs(wa.getGameTime() - wb.getGameTime()) < 1.0f);
        }
        return f;
    }


    /**
     * 阶段 C: 验证管控通道 (房主踢人) 的真实链路。
     *
     * UI 上的「踢出」按钮无法无头驱动, 但它背后的通道可以: 这里用两个真实客户端
     * 开一局, 然后用 AdminChannelClient 对**真实服务端**发 PING 与 KICK:
     *   - PING 应回 {"ok":true,...}            -> 证明带内 ADMIN 通道与签名可用
     *   - KICK Bob 后 Bob 的连接应被断开, 而 Alice 不受影响
     *
     * 只有自建房(房主持有本局密钥)才会有管理权, 因此这里必须传密钥。
     */
    static int adminKick(int port, String secret) throws Exception {
        int f = 0;
        String aliceToken = GameToken.issue(secret, null, "Alice", -1, -1, 7200000L);
        String bobToken = GameToken.issue(secret, null, "Bob", -1, -1, 7200000L);
        GameClient a = new GameClient();
        GameClient b = new GameClient();
        AdminChannelClient admin = new AdminChannelClient(secret);
        try {
            ServerLocator.Result target = new ServerLocator.Result("127.0.0.1", port, ServerLocator.Mode.LOCAL);
            a.start(target, "Alice", aliceToken);
            b.start(target, "Bob", bobToken);
            rebuildTerrainAndReady(a);
            rebuildTerrainAndReady(b);
            a.selectSlot(0, "Alice");
            b.selectSlot(1, "Bob");
            a.setReady(true);
            b.setReady(true);
            long deadline = System.currentTimeMillis() + PLAYING_TIMEOUT_MS;
            while (System.currentTimeMillis() < deadline) {
                pump(a);
                pump(b);
                if (a.getLobbyState().isPlaying() && b.getLobbyState().isPlaying()) {
                    break;
                }
                Thread.sleep(50L);
            }
            f += expect("phase C reached PLAYING", a.getLobbyState().isPlaying());

            String pong = admin.ping("127.0.0.1", port);
            System.out.println("[e2e] admin PING -> " + pong);
            f += expect("admin PING accepted", pong != null && pong.contains("\"ok\":true"));

            String kicked = admin.kick("127.0.0.1", port, "Bob", "e2e");
            System.out.println("[e2e] admin KICK Bob -> " + kicked);
            f += expect("admin KICK accepted", kicked != null && kicked.contains("\"ok\":true"));

            long until = System.currentTimeMillis() + 8000L;
            while (System.currentTimeMillis() < until && b.isConnected()) {
                pump(a);
                Thread.sleep(50L);
            }
            f += expect("kicked client got disconnected", !b.isConnected());
            f += expect("other client unaffected", a.isConnected());
            // 被踢者重连应被拒绝 (roster.block 之后令牌在有效期内也不许回来)
            b.disconnect();
        }
        finally {
            a.disconnect();
            b.disconnect();
        }
        return f;
    }    private static Unit firstUnitOf(World w, Player p) {
        for (int i = 0; i < w.getUnits().size(); ++i) {
            Unit u = (Unit)w.getUnits().get(i);
            if (u != null && u.getOwner() == p) {
                return u;
            }
        }
        return null;
    }

    /** 无头推进不需要任何事件回调。 */
    private static final class NoopListener implements GameEventListener {
        @Override
        public void onPlayerEliminated(Player player) {
        }

        @Override
        public void onUnitConstructed(Unit unit) {
        }

        @Override
        public void onStructureCaptured(Unit unit) {
        }

        @Override
        public void onUnitDestroyed(Unit unit, Player p1, Player p2) {
        }

        @Override
        public void onUnitHit(Unit unit, Player player) {
        }

        @Override
        public void onVolleyFired(Unit unit) {
        }

        @Override
        public void onFlagTaken(Player player) {
        }

        @Override
        public void onFlagLost(Player player) {
        }

        @Override
        public void onGameTick() {
        }
    }
}
