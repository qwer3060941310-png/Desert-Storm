/*
 * 联调用世界 fixture: 无头构建一个可对局的世界并序列化成文件。
 *
 * 权威服务端 (game-server) 的无头运行时无法解析文本 .world (实测报
 * "Unit character not defined"), 只接受序列化世界文件 (--world-file)。这与文档
 * 一致: 服务端「接收房主上传的序列化世界文件」。
 *
 * 本类只负责「关掉 mod + 选好参数」, 世界怎么构建交给主代码的
 * LocalServerWorld —— 自建房与联调必须用**同一份**世界构建实现, 否则两边
 * 生成的世界一旦分叉, 联调就验不到真实建房路径。
 *
 * 为什么必须关掉 mod: mod 会往单位类型表追加自定义单位 (实测 22 -> 24), 而
 * 服务端跑的是原版核心 (只有 22 种), 于是它反序列化世界时按索引取单位类型会越界
 * (Index 22 out of bounds for length 22)。
 */
package com.desertstormfront.test.support;

import com.desertstormfront.session.impl.LocalServerWorld;
import java.io.File;

public final class HeadlessWorldFixture {
    public static final int MAP_SIZE = 48;
    public static final int HUMAN_SLOTS = 2;

    private HeadlessWorldFixture() {
    }

    /** 用主代码的世界构建器生成一个联调世界。 */
    public static int write(File target) throws Exception {
        return LocalServerWorld.buildAndSerialize(target, MAP_SIZE, HUMAN_SLOTS);
    }
}