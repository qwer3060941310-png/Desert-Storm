/*
 * Headless reproduction + regression test for the "units produced/docked in a base
 * building cannot be moved out" bug.
 *
 * What it proves:
 *   - A unit that has finished production and is docked inside a base station
 *     (position.getUnit() == the building) must be orderable to leave: both a
 *     manual move order AND the building's auto rally point must actually make the
 *     unit emerge (position.getUnit() becomes null) and reach the destination.
 *
 * Why headless: the real failure is in the simulation/order layer (pathing from a
 * docked unit's host tile), not the screen, so a World-only test is enough and
 * avoids the display.
 *
 * Usage: java -cp "<classes>;lib\*" com.desertstormfront.mod.ModBaseEgressTest
 * Run from the data root (see run\test.ps1).
 */
package com.desertstormfront.mod;

import com.desertstormfront.app.support.ProgressCallback;
import com.desertstormfront.command.DirectUnitCommander;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.GameEventListener;
import com.desertstormfront.game.ScenarioType;
import com.desertstormfront.game.World;
import com.desertstormfront.game.WorldSimulator;
import com.desertstormfront.game.model.Domain;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.map.MapDefinition;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;

public final class ModBaseEgressTest {

    private static final int MAP = 64;
    private static final float STEP = 0.033f;
    private static final int STEPS = 6000;
    private static final long SEED = 20261006L;

    private ModBaseEgressTest() {
    }

    public static void main(String[] args) {
        GameConfig.configure("tsf", new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);

        MapDefinition ruleset = MapDefinition.getRuleset("tsf");
        // 种子必须传给 create: 地形在 create 内部就已生成, 之后再 setRandom 换不掉地形。
        // 早先这里写的是 create(...) 然后 setRandom(new FastRandom(SEED)) —— 那个 SEED 对
        // 地形毫无作用, 导致每次运行基地落点都不同 (实测 (10,18)/(4,4)/(50,4) 随机漂移),
        // 本门禁因此约每 6 次失败 1 次。这是本测试原先偶发的根因。
        World world = World.create(ruleset, "egress", ScenarioType.Supremacy, MAP, MAP, 2, SEED);
        world.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        world.setSpeedFactor(1.0f);

        Player player = (Player) world.getPlayers().get(0);
        UnitType base = ruleset.getUnitTypeSlots().getBaseStation();
        UnitType tank = ruleset.getUnitTypeSlots().getBattleTank();

        // Find a plain land tile for the base station.
        int[] spot = findLand(world, 4, 4);
        int bx = spot[0];
        int by = spot[1];
        Unit building = world.spawnUnit(base, (float) bx, (float) by, player);
        if (building == null || building.isDestroyed()) {
            fail("base station failed to spawn at (" + bx + "," + by + ")");
        }
        world.updateFogOfWar(player);
        System.out.println("egress: base=(" + bx + "," + by + ") baseTileBlocked=" + world.getTerrainGrid().isCellBlocked(bx, by));

        // A finished, docked unit inside the base.
        Unit tankUnit = world.createHostedUnit(tank, building, player);
        tankUnit.setCount(0);
        tankUnit.setHealth(tank.getHealthScale());
        world.updateFogOfWar(player);

        // How many tiles can this docked unit actually path to? (diagnostic)
        int reachable = 0;
        for (int y = 2; y < MAP - 2; ++y) {
            for (int x = 2; x < MAP - 2; ++x) {
                if (world.getTerrainGrid().hasPathToPosition(tankUnit, (float) x, (float) y)) {
                    ++reachable;
                }
            }
        }
        System.out.println("egress: reachableTilesFromDocked=" + reachable);
        if (reachable == 0) {
            fail("docked unit cannot path to ANY tile (base tile render position missing)");
        }

        // Destination: the nearest REACHABLE tile (verify with the same pathing the
        // simulator uses); we do not require it to be open land, just reachable.
        int[] dest = findReachableNear(world, tankUnit, bx, by, 2, 25);
        int dx = dest[0];
        int dy = dest[1];

        System.out.println("egress: dest=(" + dx + "," + dy + ")");
        System.out.println("egress: baseTileBlocked=" + world.getTerrainGrid().isCellBlocked(bx, by));
        System.out.println("egress: tank health=" + tankUnit.getHealth() + " scale=" + tank.getHealthScale()
                + " progress=" + tankUnit.getProgress() + " altitude=" + tank.getAltitude()
                + " salvoCount=" + tankUnit.getSalvoCount() + " salvo=" + tank.getSalvo());

        boolean dockedBefore = tankUnit.getPosition().getUnit() != null;
        boolean pathFromDocked = world.getTerrainGrid().hasPathToPosition(tankUnit, (float) dx, (float) dy);
        System.out.println("egress: dockedBefore=" + dockedBefore + " hasPathFromDocked=" + pathFromDocked);

        // --- MANUAL move order ---
        DirectUnitCommander commander = new DirectUnitCommander(world, player);
        boolean accepted = commander.moveUnitTo(tankUnit, (float) dx, (float) dy);
        System.out.println("egress: moveUnitToAccepted=" + accepted);

        step(world, STEPS, player);
        boolean emergedManual = tankUnit.getPosition().getUnit() == null;
        float distManual = tankUnit.getPosition().distanceTo((float) dx, (float) dy);
        System.out.println("egress: afterManual emerged=" + emergedManual + " distToDest=" + distManual);

        // --- AUTO rally point on a fresh world ---
        World world2 = World.create(ruleset, "egress2", ScenarioType.Supremacy, MAP, MAP, 2, SEED);
        world2.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        world2.setSpeedFactor(1.0f);
        Player player2 = (Player) world2.getPlayers().get(0);
        int[] spot2 = findLand(world2, 4, 4);
        Unit building2 = world2.spawnUnit(base, (float) spot2[0], (float) spot2[1], player2);
        world2.updateFogOfWar(player2);
        Unit autoUnit = world2.createHostedUnit(tank, building2, player2);
        autoUnit.setCount(0);
        autoUnit.setHealth(tank.getHealthScale());
        world2.updateFogOfWar(player2);
        int[] dest2 = findReachableNear(world2, autoUnit, spot2[0], spot2[1], 2, 25);
        DirectUnitCommander commander2 = new DirectUnitCommander(world2, player2);
        commander2.setRallyPoint(building2, (float) dest2[0], (float) dest2[1]);
        boolean rallySet = building2.hasMoveTarget();
        System.out.println("egress: rallySet=" + rallySet + " rallyDest=(" + dest2[0] + "," + dest2[1] + ")");

        step(world2, STEPS, player2);
        boolean emergedAuto = autoUnit.getPosition().getUnit() == null;
        float distAuto = autoUnit.getPosition().distanceTo((float) dest2[0], (float) dest2[1]);
        System.out.println("egress: afterAuto emerged=" + emergedAuto + " distToDest=" + distAuto);

        // --- assertions ---
        boolean ok = dockedBefore
                && accepted
                && pathFromDocked
                && emergedManual && distManual < 3.0f
                && rallySet
                && emergedAuto && distAuto < 3.0f;
        if (ok) {
            System.out.println("BASE_EGRESS PASSED");
            System.exit(0);
        }
        System.out.println("BASE_EGRESS FAILED dockedBefore=" + dockedBefore
                + " accepted=" + accepted + " pathFromDocked=" + pathFromDocked
                + " emergedManual=" + emergedManual + " distManual=" + distManual
                + " rallySet=" + rallySet + " emergedAuto=" + emergedAuto + " distAuto=" + distAuto);
        System.exit(1);
    }

    private static void step(World world, int steps, Player player) {
        GameEventListener listener = new NoopListener();
        for (int i = 0; i < steps; ++i) {
            WorldSimulator.tick(world, listener, STEP);
            world.updateFogOfWar(player);
        }
    }

    private static int[] findLand(World world, int minX, int minY) {
        for (int y = minY; y < MAP - 4; ++y) {
            for (int x = minX; x < MAP - 4; ++x) {
                if (isOpenLand(world, x, y)) {
                    return new int[]{x, y};
                }
            }
        }
        fail("no open land tile");
        return new int[]{-1, -1};
    }

    // Scan outward from (cx,cy) and return the first tile the given (docked) unit can
    // actually path to. We only require reachability (hasPathToPosition), not "open
    // land", so the test directly exercises the pathing that the move order uses.
    private static int[] findReachableNear(World world, Unit unit, int cx, int cy, int minDist, int maxDist) {
        for (int r = minDist; r <= maxDist; ++r) {
            for (int dy = -r; dy <= r; ++dy) {
                for (int dx = -r; dx <= r; ++dx) {
                    if (Math.abs(dx) < minDist && Math.abs(dy) < minDist) {
                        continue;
                    }
                    int x = cx + dx;
                    int y = cy + dy;
                    if (x > 1 && y > 1 && x < MAP - 2 && y < MAP - 2
                            && world.getTerrainGrid().hasPathToPosition(unit, (float) x, (float) y)) {
                        return new int[]{x, y};
                    }
                }
            }
        }
        fail("no reachable destination near base");
        return new int[]{-1, -1};
    }

    private static boolean isOpenLand(World world, int x, int y) {
        return world.getTerrainGrid().canDomainEnter(Domain.Ground, x, y)
                && world.getTerrainGrid().isAllLandTile(x, y)
                && !world.getTerrainGrid().isCellBlocked(x, y);
    }

    private static void fail(String message) {
        System.out.println("BASE_EGRESS FAILED " + message);
        System.exit(1);
    }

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
