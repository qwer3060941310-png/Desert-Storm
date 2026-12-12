/*
 * 下行席位告知帧: 服务端确认本连接被分到的席位下标。
 *
 * 对应服务端 GameSession.selectSlot (275) 的 conn.enqueue(new SlotMsg(assigned))
 * 与 PlayerConnection.writeOne (352-354) 的 [5][int slot]。
 *
 * 客户端收到后更新 playerIndex, 之后 getPlayer()/指令 playerId 才有意义。
 */
package com.desertstormfront.net.wire.frames;

public final class SlotMsg {
    /** 被分配的席位下标 (world.getPlayers() 的下标)。 */
    public final int slot;

    public SlotMsg(int slot) {
        this.slot = slot;
    }
}
