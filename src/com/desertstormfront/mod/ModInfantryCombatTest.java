/*
 * Regression test for the infantry combat rework.
 *
 * What it proves:
 *   1. the infantry can attack ANY enemy unit, not just base stations: the damage matrix
 *      used to fill in only [base station][infantry], and Unit.canAttackUnit requires
 *      getDamageAgainst(target) > 0, so every other target was rejected,
 *   2. the infantry can capture an ENEMY-owned base, not only neutral ones: the capture
 *      branch accepts any capturable structure that is not owned by the capturer, and a
 *      capturer keeps closing in instead of halting at weapon range,
 *   3. a moving unit faces its move direction (the old "step length vs full budget" gate
 *      skipped the whole turn block once the remaining distance fell below one step).
 *
 * Why headless: World + WorldSimulator only, exactly like ModGameplayProbeTest.
 *
 * Usage: java -cp "<classes>;lib\*" com.desertstormfront.mod.ModInfantryCombatTest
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
import com.desertstormfront.game.model.Direction;
import com.desertstormfront.game.model.Domain;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.map.MapDefinition;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.math.MathHelper;

public final class ModInfantryCombatTest {

    private static final int MAP = 64;
    private static final float STEP = 0.033f;
    private static final long SEED = 20261009L;

    private static int passed = 0;
    private static int failed = 0;

    private ModInfantryCombatTest() {
    }

    public static void main(String[] args) {
        GameConfig.configure("tsf", new Version("1.0.0"), new DateTime(0L), false, false, 800, 600, false);

        // The infantry is registered by the "dsf" ruleset.
        MapDefinition ruleset = MapDefinition.getRuleset("dsf");
        if (ruleset == null) {
            fail("dsf ruleset missing");
        }
        UnitType infantry = ruleset.getUnitTypes().getByKey("INFANTRY");
        UnitType humvee = ruleset.getUnitTypeSlots().getHumvee();
        UnitType tank = ruleset.getUnitTypeSlots().getBattleTank();
        UnitType base = ruleset.getUnitTypeSlots().getBaseStation();
        if (infantry == null) {
            fail("INFANTRY is not registered in the dsf ruleset");
        }
        expect(infantry.canCapture(), "INFANTRY canCapture");

        // --- 1. the damage matrix lets the infantry fight anything and be fought ---
        expect(infantry.getDamageAgainst(humvee) > 0, "infantry -> humvee");
        expect(infantry.getDamageAgainst(tank) > 0, "infantry -> battle tank");
        expect(infantry.getDamageAgainst(base) > 0, "infantry -> base station");
        expect(humvee.getDamageAgainst(infantry) > 0, "humvee -> infantry");
        expect(tank.getDamageAgainst(infantry) > 0, "battle tank -> infantry");

        // --- 2. attack an enemy unit in a real (headless) match -------------------
        World world = build();
        Player blue = (Player) world.getPlayers().get(0);
        Player red = (Player) world.getPlayers().get(1);
        int[] spot = findLand(world, 6, 6);
        Unit foot = world.spawnUnit(infantry, (float) spot[0], (float) spot[1], blue);
        Unit prey = world.spawnUnit(humvee, (float) (spot[0] + 1), (float) spot[1], red);
        world.updateFogOfWar(blue);
        expect(foot.canAttackUnit(prey), "canAttackUnit(enemy humvee)");
        DirectUnitCommander commander = new DirectUnitCommander(world, blue);
        expect(commander.attackUnit(foot, prey), "attack order accepted");
        long healthBefore = prey.getHealth();
        step(world, 400, blue, red);
        expect(prey.isDestroyed() || prey.getHealth() < healthBefore,
                "enemy humvee took damage (health=" + prey.getHealth() + " of " + healthBefore + ")");

        // --- 3. capture an enemy-owned base ---------------------------------------
        int[] baseSpot = findLand(world, spot[0] + 5, spot[1] + 5);
        Unit enemyBase = world.spawnUnit(base, (float) baseSpot[0], (float) baseSpot[1], red);
        Unit capturer = world.spawnUnit(infantry, (float) baseSpot[0], (float) baseSpot[1], blue);
        world.updateFogOfWar(blue);
        expect(capturer.canCaptureUnit(enemyBase), "infantry can capture the enemy base");
        expect(commander.attackUnit(capturer, enemyBase), "capture order accepted");
        step(world, 60, blue, red);
        expect(enemyBase.getOwner() == blue, "enemy base changed owner to the attacker");
        expect(capturer.isDestroyed(), "capturing infantry was consumed");

        // --- 4. a moving unit faces its move direction ----------------------------
        World world2 = build();
        Player owner = (Player) world2.getPlayers().get(0);
        int[] spot2 = findLand(world2, 6, 6);
        Unit walker = world2.spawnUnit(humvee, (float) spot2[0], (float) spot2[1], owner);
        walker.setAngle(0.0f);   // facing east while the destination is west
        DirectUnitCommander commander2 = new DirectUnitCommander(world2, owner);
        int[] west = findReachableAway(world2, walker, spot2[0], spot2[1]);
        if (west == null) {
            fail("no reachable westward target");
        }
        expect(commander2.moveUnitTo(walker, (float) west[0], (float) west[1]), "move order accepted");
        step(world2, 400, owner);
        float want = (float) Math.PI;    // west
        expect(MathHelper.abs(MathHelper.angleDifference(walker.getAngle(), want)) < 0.4f,
                "unit faces its move direction (angle=" + walker.getAngle() + ")");

        // --- 5. dock into a friendly base and regenerate health --------------------
        // The base's producedBy list drives the build panel, but canProduce is what
        // canEmbark/canProduceOrCarry consult: without the infantry in it, a wounded
        // infantry could never walk back in and use the docked-unit repair pass.
        World world3 = build();
        Player blue3 = (Player) world3.getPlayers().get(0);
        int[] spot3 = findLand(world3, 6, 6);
        Unit homeBase = world3.spawnUnit(base, (float) spot3[0], (float) spot3[1], blue3);
        Unit wounded = world3.spawnUnit(infantry, (float) spot3[0], (float) spot3[1], blue3);
        wounded.setHealth(300);
        world3.updateFogOfWar(blue3);
        expect(homeBase.canEmbark(wounded), "friendly base can embark the infantry");
        DirectUnitCommander commander3 = new DirectUnitCommander(world3, blue3);
        expect(commander3.targetUnit(wounded, homeBase), "enter-base order accepted");
        step(world3, 20, blue3);
        expect(wounded.getPosition().getUnit() == homeBase, "infantry docked into the base");
        long woundedBefore = wounded.getHealth();
        step(world3, 200, blue3);
        expect(wounded.getHealth() > woundedBefore,
                "docked infantry regenerates health (" + woundedBefore + " -> " + wounded.getHealth() + ")");
        step(world3, 1600, blue3);
        expect(wounded.getHealth() >= wounded.getUnitType().getHealthScale(),
                "docked infantry heals to full (" + wounded.getHealth() + ")");

        // --- 6. facing-based mirroring (single-facing art workaround) --------------
        // The mod infantry sheet is an action sequence without directional frames, so GameScreen
        // mirrors the sprite while the unit faces west; Direction.getDx() is what decides it.
        expect(Direction.West.getDx() < 0 && Direction.NorthWest.getDx() < 0 && Direction.SouthWest.getDx() < 0,
                "west-facing directions are mirrored");
        expect(Direction.East.getDx() > 0 && Direction.NorthEast.getDx() > 0 && Direction.SouthEast.getDx() > 0,
                "east-facing directions keep the unflipped art");
        expect(Direction.North.getDx() == 0 && Direction.South.getDx() == 0,
                "north/south keep the unflipped art");

        if (failed > 0) {
            System.out.println("INFANTRY_COMBAT FAILED passed=" + passed + " failed=" + failed);
            System.exit(1);
        }
        System.out.println("INFANTRY_COMBAT PASSED (" + passed + " checks)");
    }

    private static World build() {
        World world = World.create(MapDefinition.getRuleset("dsf"), "infantry", ScenarioType.Supremacy,
                MAP, MAP, 2, SEED);
        world.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        world.setSpeedFactor(1.0f);
        return world;
    }

    private static void step(World world, int steps, Player... players) {
        GameEventListener listener = new NoopListener();
        for (int i = 0; i < steps; ++i) {
            WorldSimulator.tick(world, listener, STEP);
            for (Player player : players) {
                world.updateFogOfWar(player);
            }
        }
    }

    /** First reachable tile heading west from (cx, cy), preferring the farthest. */
    private static int[] findReachableAway(World world, Unit unit, int cx, int cy) {
        for (int d = 4; d >= 1; --d) {
            int x = cx - d;
            if (x > 1 && world.getTerrainGrid().hasPathToPosition(unit, (float) x, (float) cy)) {
                return new int[]{x, cy};
            }
        }
        return null;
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

    private static boolean isOpenLand(World world, int x, int y) {
        return world.getTerrainGrid().canDomainEnter(Domain.Ground, x, y)
                && world.getTerrainGrid().isAllLandTile(x, y)
                && !world.getTerrainGrid().isCellBlocked(x, y);
    }

    private static void expect(boolean ok, String what) {
        if (ok) {
            ++passed;
            System.out.println("  ok   " + what);
            return;
        }
        ++failed;
        System.out.println("  FAIL " + what);
    }

    private static void fail(String message) {
        System.out.println("INFANTRY_COMBAT FAILED " + message);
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
