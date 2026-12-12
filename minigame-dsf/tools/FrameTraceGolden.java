// Dev harness: emit a per-tick Java WorldSimulator golden trace.
// Compile from d:/源代码 with:
//   javac -encoding UTF-8 -cp "dist/*" -d minigame-dsf/tools minigame-dsf/tools/FrameTraceGolden.java
// Run with:
//   java -cp "dist/*;minigame-dsf/tools" FrameTraceGolden > minigame-dsf/tools/frametrace-golden.json
import com.badlogic.gdx.Application;
import com.badlogic.gdx.Gdx;
import com.desertstormfront.app.support.ProgressCallback;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.World;
import com.desertstormfront.game.WorldSimulator;
import com.desertstormfront.game.mode.SupremacyMode;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitList;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.game.model.UnitTypeList;
import com.desertstormfront.game.model.UnitTypeSlots;
import com.desertstormfront.game.player.FogOfWar;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.game.player.PlayerList;
import com.desertstormfront.game.player.PlayerStatistics;
import com.desertstormfront.map.MapDefinition;
import com.desertstormfront.world.TerrainGrid;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.util.FastRandom;
import java.lang.reflect.Proxy;

public final class FrameTraceGolden {
    private static final int W = 12;
    private static final int H = 12;
    private static final int TICKS = 120;
    private static final float DT = 1.0f / 30.0f;
    private static final long SEED = 20261212L;

    private static String num(float f) {
        if (Float.isNaN(f) || Float.isInfinite(f)) return "0";
        return Float.toString(f);
    }

    private static void corners(StringBuilder out, TerrainGrid grid) {
        out.append("\"corners\": [");
        for (int y = 0; y <= H; y++) {
            if (y > 0) out.append(',');
            out.append('[');
            for (int x = 0; x <= W; x++) {
                if (x > 0) out.append(',');
                // blockedGrid true == land == our land array.
                out.append(land(x, y) ? 1 : 0);
            }
            out.append(']');
        }
        out.append("],");
    }

    // Deterministic mixed land/water corner pattern (same idea as PathFieldGolden).
    private static boolean land(int x, int y) {
        return ((x * 7 + y * 11 + (x * y) % 5) % 7) < 4;
    }

    private static String unitJson(Unit u) {
        StringBuilder s = new StringBuilder();
        s.append('[').append(u.getId());
        s.append(',').append(u.getUnitType().getId());
        s.append(',').append(u.getOwner() == null ? -1 : u.getOwner().getId());
        s.append(',').append(num(u.getPosition().getX()));
        s.append(',').append(num(u.getPosition().getY()));
        s.append(',').append(num(u.getAngle()));
        s.append(',').append(u.getHealth());
        s.append(',').append(num(u.getProgress()));
        s.append(']');
        return s.toString();
    }

    private static String frameUnitJson(Unit u) {
        StringBuilder s = new StringBuilder();
        s.append('[').append(u.getId());
        s.append(',').append(num(u.getPosition().getX()));
        s.append(',').append(num(u.getPosition().getY()));
        s.append(',').append(num(u.getAngle()));
        s.append(',').append(u.getDirection().getIndex());
        s.append(',').append(u.getHealth());
        s.append(',').append(u.getRank());
        s.append(',').append(u.isVolleyActive() ? 1 : 0);
        s.append(',').append(u.getOrderMode().ordinal());
        if (u.getGuardPositionOrNull() != null) {
            s.append(',').append(num(u.getGuardPositionOrNull().getX()));
            s.append(',').append(num(u.getGuardPositionOrNull().getY()));
        } else {
            s.append(",-1,-1");
        }
        s.append(',').append(num(u.getProgress()));
        s.append(']');
        return s.toString();
    }

    public static void main(String[] args) throws Exception {
        Gdx.app = (Application) Proxy.newProxyInstance(
            Application.class.getClassLoader(), new Class<?>[]{Application.class},
            (proxy, method, methodArgs) -> null);
        final com.desertstormfront.game.GameEventListener listener =
            (com.desertstormfront.game.GameEventListener) Proxy.newProxyInstance(
                com.desertstormfront.game.GameEventListener.class.getClassLoader(),
                new Class<?>[]{com.desertstormfront.game.GameEventListener.class},
                (proxy, method, methodArgs) -> null);
        GameConfig.configure("tsf", new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);
        MapDefinition ruleset = MapDefinition.getRuleset("dsf");
        if (ruleset == null) throw new RuntimeException("ruleset 'dsf' is missing");
        UnitTypeSlots slots = ruleset.getUnitTypeSlots();

        World world = new World();
        world.setMapDefinition(ruleset);
        world.setName("frametrace");
        world.setRandom(new FastRandom(SEED));
        world.setUnits(new UnitList());
        world.setBirds(new com.desertstormfront.game.model.BirdList());
        world.setSpeedFactor(1.0f);
        world.setGameMode(SupremacyMode.create());
        world.setGameTime(0.0f);
        world.setTurn(0);
        TerrainGrid grid = new TerrainGrid(W, H);
        for (int y = 0; y <= H; y++) {
            for (int x = 0; x <= W; x++) grid.setCornerLand(x, y, land(x, y));
        }
        world.setTerrainGrid(grid);
        PlayerList players = new PlayerList();
        for (int i = 0; i < 2; i++) {
            players.add(Player.create(i, (com.desertstormfront.game.player.Faction) ruleset.getFactions().get(i),
                    null, 5000L, 100L, true, false,
                    new UnitTypeList((java.util.Collection) ruleset.getUnitTypes()), new FogOfWar(W, H)));
        }
        world.setPlayers(players);
        world.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) { return true; }
        });
        // Controlled initial force: two ground units on the same land region.
        // Spawn before the initial fog reveal so both ports reveal from the same units.
        Unit u0 = world.spawnUnit(slots.getHumvee(), 3.5f, 2.5f, (Player) players.get(0));
        Unit u1 = world.spawnUnit(slots.getBattleTank(), 8.5f, 8.5f, (Player) players.get(1));
        // Air unit with a short remaining flight allowance: exercises the
        // getProgress() - f11 fuel truncation and the crash at zero.
        Unit u2 = world.spawnUnit(slots.getFighterPlane(), 1.5f, 1.5f, (Player) players.get(0));
        u2.setProgress(0.25f);
        // Keep it guarding so the RNG-driven idle patrol is not part of this trace.
        u2.guardPosition(11.5f, 11.5f);
        u0.guardPosition(9.5f, 9.5f);
        for (int i = 0; i < players.size(); i++) {
            ((Player) players.get(i)).getFogOfWar().setAllExplored(false);
            ((Player) players.get(i)).getFogOfWar().setAllVisible(true);
            world.updateFogOfWar((Player) players.get(i));
        }

        StringBuilder out = new StringBuilder();
        out.append("{\n\"width\": ").append(W).append(", \"height\": ").append(H);
        out.append(", \"dt\": ").append(num(DT)).append(",\n");
        corners(out, grid);
        out.append("\n\"players\": [");
        for (int i = 0; i < players.size(); i++) {
            Player p = (Player) players.get(i);
            if (i > 0) out.append(',');
            out.append('[').append(p.getId()).append(',').append(p.getResources())
               .append(',').append(p.getIncomePerBuilding()).append(']');
        }
        out.append("],\n\"units\": [");
        for (int i = 0; i < world.getUnits().size(); i++) {
            if (i > 0) out.append(',');
            out.append(unitJson((Unit) world.getUnits().get(i)));
        }
        out.append("],\n\"orders\": [[").append(u0.getId()).append(",9.5,9.5],[")
           .append(u2.getId()).append(",11.5,11.5]],\n");
        out.append("\"frames\": [\n");

        for (int t = 0; t < TICKS; t++) {
            WorldSimulator.tick(world, listener, DT);
            if (t > 0) out.append(",\n");
            out.append("{\"t\":").append(t + 1).append(",\"time\":").append(num(world.getGameTime()));
            out.append(",\"units\":[");
            for (int i = 0; i < world.getUnits().size(); i++) {
                if (i > 0) out.append(',');
                out.append(frameUnitJson((Unit) world.getUnits().get(i)));
            }
            out.append("],\"players\":[");
            int volleys = 0, projectiles = 0;
            for (int i = 0; i < world.getUnits().size(); i++) {
                Unit u = (Unit) world.getUnits().get(i);
                if (u.isVolleyActive()) volleys++;
                if (u.getVolley() != null) {
                    for (int j = 0; j < u.getVolley().getProjectiles().size(); j++) {
                        if (((com.desertstormfront.game.model.Projectile) u.getVolley().getProjectiles().get(j)).isActive()) {
                            projectiles++;
                        }
                    }
                }
            }
            for (int i = 0; i < players.size(); i++) {
                Player p = (Player) players.get(i);
                PlayerStatistics st = p.getStatistics();
                if (i > 0) out.append(',');
                out.append('[').append(p.getResources()).append(',')
                   .append(st.getDestroyedUnits()).append(',')
                   .append(st.getLostUnits()).append(',')
                   .append(st.getDamageInflicted()).append(',')
                   .append(st.getDamageReceived()).append(',')
                   .append(st.getBasesCaptured()).append(',')
                   .append(st.getBasesLost()).append(']');
            }
            out.append("],\"volleys\":").append(volleys).append(",\"projectiles\":").append(projectiles);
            out.append(",\"fog\":[");
            for (int i = 0; i < players.size(); i++) {
                FogOfWar fog = ((Player) players.get(i)).getFogOfWar();
                int visible = 0, explored = 0;
                for (int y = 0; y < fog.getHeight(); y++) {
                    for (int x = 0; x < fog.getWidth(); x++) {
                        if (fog.isVisible(x, y)) visible++;
                        if (fog.isExplored(x, y)) explored++;
                    }
                }
                if (i > 0) out.append(',');
                out.append('[').append(visible).append(',').append(explored).append(']');
            }
            out.append("]}");
        }
        out.append("\n]\n}\n");
        // Write to a file rather than stdout: mod/other bootstrap logs must not
        // contaminate the JSON. Run from a CWD without a mod/ directory so the
        // Retail ruleset is used (the 二开 Mod system is out of baseline).
        if (args.length > 0) {
            java.nio.file.Files.write(java.nio.file.Paths.get(args[0]),
                    out.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } else {
            System.out.print(out);
        }
    }
}
