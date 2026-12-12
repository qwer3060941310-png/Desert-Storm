/*
 * 自建房用的权威世界构建: 把「本地选好的地图/规则」变成服务端能加载的序列化世界。
 *
 * 纯客户端架构下服务端才有权决定世界, 但自建房时世界由房主选好再交给服务端:
 * 服务端无头运行时解析文本 .world 会失败 (实测 "Unit character not defined"),
 * 只接受 --world-file 序列化世界。建房流程因此是:
 *   本地构建世界 -> 序列化落盘 -> 拉起服务端进程指向该文件 -> 客户端连上去。
 *
 * 席位: 服务端要求全部活跃席位都是真人, 少一个就永不进入开战判定, 因此这里
 * 按传入席位数逐个标成 Human, 不留 AI 席位。
 *
 * mod: mod 会往单位类型表追加自定义单位 (22 -> 24), 而服务端跑的是原版核心
 * (22 种), 反序列化时按索引取单位类型会越界。上传给服务端的世界必须与原版
 * 单位类型空间一致 (ModLoader 的全局开关是 mod/DISABLED)。
 */
package com.desertstormfront.session.impl;

import com.desertstormfront.app.support.ProgressCallback;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.ScenarioType;
import com.desertstormfront.game.World;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.game.player.Controller;
import com.desertstormfront.game.player.FogOfWar;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.game.player.PlayerStatistics;
import com.desertstormfront.io.WorldSerializer;
import com.desertstormfront.map.MapDefinition;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public final class LocalServerWorld {
    /** 配置变体, 必须与 game-server 的 --variant 一致 (默认 dsf)。 */
    public static final String VARIANT = "dsf";
    private static final long SEED = 20260926L;
    private static boolean configured;

    private LocalServerWorld() {
    }

    /**
     * 构建一个全真人席位的世界并序列化到 target 文件。
     *
     * @param mapSize    地图边长 (格)
     * @param humanSlots 真人席位数, 至少 1; 每个席位放一辆起始坦克
     * @return 实际写入的字节数
     */
    public static int buildAndSerialize(File target, int mapSize, int humanSlots) throws Exception {
        if (humanSlots < 1) {
            throw new IllegalArgumentException("need at least one human slot, got " + humanSlots);
        }
        configureOnce();
        MapDefinition ruleset = MapDefinition.getRuleset(VARIANT);
        if (ruleset == null) {
            throw new IllegalStateException("ruleset is missing: " + VARIANT);
        }
        // 种子必须传给 create: 地形/地图模板/角落分配都在 create 内部生成, 之后再 setRandom
        // 已经太晚 (地形早已用时间播种的随机烘好)。早先这里是 create(...) + setRandom(SEED),
        // 结果即使声明了固定 SEED, 每次自建房拉起的仍是不同的世界 —— 对「同一份世界交给服务端」
        // 这个前提是个空承诺。现在 SEED 真正生效。
        World world = World.create(ruleset, "hosted", ScenarioType.Supremacy,
                mapSize, mapSize, humanSlots, SEED);
        world.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        world.setSpeedFactor(1.0f);
        for (int i = 0; i < world.getPlayers().size(); ++i) {
            Player p = (Player)world.getPlayers().get(i);
            // 全真人: 服务端靠「活跃玩家数 == 真人席位数」判定开战
            p.setController(Controller.Human);
            if (p.getAvailableUnitTypes() == null) {
                p.setAvailableUnitTypes(ruleset.getUnitTypes());
            }
            if (p.getFogOfWar() == null) {
                p.setFogOfWar(new FogOfWar(mapSize / 4, mapSize / 4));
            }
            if (p.getStatistics() == null) {
                p.setStatistics(new PlayerStatistics());
            }
        }
        spawnStartingUnits(world, ruleset, humanSlots);
        OutputStream os = new FileOutputStream(target);
        try {
            StreamDataWriter writer = new StreamDataWriter(os);
            WorldSerializer.write(writer, world);
            writer.flush();
        }
        finally {
            os.close();
        }
        return (int)target.length();
    }

    /** 给每个真人放一辆坦克, 让指令有可操作对象。 */
    private static void spawnStartingUnits(World world, MapDefinition ruleset, int humanSlots) {
        UnitType tank = ruleset.getUnitTypeSlots().getBattleTank();
        for (int i = 0; i < humanSlots; ++i) {
            Player p = (Player)world.getPlayers().get(i);
            world.spawnUnit(tank, 10.0f + i * 4.0f, 10.0f, p);
        }
    }

    /** GameConfig.configure 只能安全调用一次, 重复调用会重置全局状态。 */
    private static void configureOnce() {
        if (configured) {
            return;
        }
        GameConfig.configure(VARIANT, new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);
        configured = true;
    }
}