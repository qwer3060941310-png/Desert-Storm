/*
 * 世界生成的确定性门禁: 种子交给 create 才能复现出同一个世界。
 *
 * == 为什么需要这道门禁 ==
 * 地形、地图模板、角落分配、单位归属全部在 World.create(...) **内部**由随机数生成。
 * 因此在 create 返回之后才 setRandom(new FastRandom(SEED)) 是无效的 —— 地形早已用时间
 * 播种的随机烘好, 换种子只影响后续 tick, 换不掉地形。
 *
 * 这个错误在本仓库出现过四次 (ModBaseEgressTest / ModGameplayProbeTest /
 * WorldSerializerRoundTripTest / LocalServerWorld), 后果各不相同但都很隐蔽:
 *   - 门禁偶发失败: ModBaseEgressTest 实测 12 次失败 2 次 (约 17%), 基地落点在
 *     (10,18)/(4,4)/(50,4) 之间随机漂移, 断言随之随机成立或不成立;
 *   - 空承诺: LocalServerWorld 声明了固定 SEED, 但每次自建房拉起的仍是不同的世界。
 *
 * 修复方式是给 create 增加种子重载 (create(..., long seed))。本测试把该契约钉住:
 * 同种子必须逐字节同地形, 不同种子必须不同地形 (后者证明种子真的参与了生成, 而不是
 * 被内部某个常量顶着)。
 *
 * 无头、离线、零外部依赖。
 */
package com.desertstormfront.test;

import com.desertstormfront.app.support.ProgressCallback;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.ScenarioType;
import com.desertstormfront.game.World;
import com.desertstormfront.map.MapDefinition;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;

public final class WorldDeterminismTest {
    private static final int MAP = 64;
    private static final int PLAYERS = 2;
    private static final long SEED_A = 20261006L;
    private static final long SEED_B = 987654321L;

    private WorldDeterminismTest() {
    }

    public static void main(String[] args) {
        GameConfig.configure("tsf", new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);
        MapDefinition ruleset = MapDefinition.getRuleset("tsf");
        if (ruleset == null) {
            System.out.println("WORLDSEED FAILED ruleset 'tsf' is missing");
            System.exit(1);
        }

        sameSeed();
        differentSeed();

        Assert.report("WORLDSEED", "world generation is seed-deterministic");
    }

    /** 同一种子两次建世界: 地形与随机序列状态都必须一致。 */
    private static void sameSeed() {
        World a = build(SEED_A);
        World b = build(SEED_A);
        long ha = checksum(a);
        long hb = checksum(b);
        Assert.equal("same seed -> identical terrain", Long.valueOf(ha), Long.valueOf(hb));
        // 地形之外的生成结果 (地图模板/角落/单位归属) 也吃同一个随机序列, 用序列位置佐证
        Assert.equal("same seed -> RNG advanced identically",
                Long.valueOf(a.getRandom().getSeed()), Long.valueOf(b.getRandom().getSeed()));
    }

    /**
     * 不同种子必须给出不同地形。
     *
     * 这条断言的意义在于防「假确定」: 如果某人把 create 内部的种子硬编码成常量, 那么
     * 上面的同种子断言照样通过, 全世界却永远只有一张地图。这条能把它抓出来。
     */
    private static void differentSeed() {
        long ha = checksum(build(SEED_A));
        long hb = checksum(build(SEED_B));
        Assert.check("different seed -> different terrain", ha != hb);
    }

    private static World build(long seed) {
        World world = World.create(MapDefinition.getRuleset("tsf"), "seed", ScenarioType.Supremacy,
                MAP, MAP, PLAYERS, seed);
        world.buildTerrain(new ProgressCallback() {
            @Override
            public boolean onProgress(float progress) {
                return true;
            }
        });
        return world;
    }

    /**
     * 地形校验和 (FNV-1a)。
     *
     * 同时纳入「是否全陆地」与「是否阻挡」两个维度, 因为只比其中一个可能漏掉仅在地形
     * 高度/阻挡关系上出现的差异。
     */
    private static long checksum(World world) {
        long h = 1469598103934665603L;
        for (int y = 2; y < MAP - 2; ++y) {
            for (int x = 2; x < MAP - 2; ++x) {
                int v = (world.getTerrainGrid().isAllLandTile(x, y) ? 1 : 0)
                        | (world.getTerrainGrid().isCellBlocked(x, y) ? 2 : 0);
                h = (h ^ v) * 1099511628211L;
            }
        }
        return h;
    }
}
