/*
 * 下行权威世界快照帧。
 *
 * 对应服务端 GameSession.buildWorldSnapshot (224-237): 一个序列化世界 + 每个席位占用者名字。
 * 客户端收到后整体替换本地 world, 从而与在场玩家处于同一权威起点 (加入与重连都走这条路径)。
 *
 * ── 为什么直接持有反序列化后的 World 而不是原始字节 ──
 * DataReader 只暴露 readString/readBoolean/readByte/readInt/readLong/readFloat,
 * 没有 readBytes/读入字节数组的能力, 因此无法把快照的原始字节截留下来延后解析。
 * 代价是世界反序列化发生在读线程上; 它只在加入/重连时执行一次, 之后全程只走指令,
 * 量级上远小于每 tick 的模拟推进, 可以接受。若将来流接口支持字节数组捕获,
 * 应把这一步挪到渲染线程以彻底隔离读线程。
 */
package com.desertstormfront.net.wire.frames;

import com.desertstormfront.game.World;

public final class WorldSnapshot {
    /** 权威世界。 */
    public final World world;
    /** 各席位占用者名字, 下标即席位; 未占用为 null。 */
    public final String[] names;

    public WorldSnapshot(World world, String[] names) {
        this.world = world;
        this.names = names;
    }

    /** 快照里是否已有玩家占用该席位。 */
    public boolean isSlotTaken(int slot) {
        return slot >= 0 && slot < this.names.length && this.names[slot] != null;
    }

    /** 已被占用的席位数, 用于「是否还有空位」判断。 */
    public int takenCount() {
        int n = 0;
        for (int i = 0; i < this.names.length; i++) {
            if (this.names[i] != null) {
                ++n;
            }
        }
        return n;
    }
}
