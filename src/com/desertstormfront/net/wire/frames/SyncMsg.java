/*
 * 下行帧同步信号帧。
 *
 * 对应服务端 GameSession.currentSyncMsg (482-493) 与 PlayerConnection.writeOne (337-344):
 *   PLAYING  -> 只发一个 state 字节 (带宽最省, 每个 tick 都发)
 *   非 PLAYING -> state + int 在场人数 + String 名单
 *
 * 客户端只读本帧来更新 LobbyState, 永不据此自行裁决状态跃迁。
 */
package com.desertstormfront.net.wire.frames;

import com.desertstormfront.net.wire.Wire;

public final class SyncMsg {
    /** 帧同步状态, 取值见 Wire.STATE_*。 */
    public final byte state;
    /** 在场人数; PLAYING 时为 0 (服务端不下发)。 */
    public final int connected;
    /** 各席位占用者名字; PLAYING 时为 null。 */
    public final String[] names;

    public SyncMsg(byte state, int connected, String[] names) {
        this.state = state;
        this.connected = connected;
        this.names = names;
    }

    /** 对战中帧: 不带名单。 */
    public static SyncMsg playing() {
        return new SyncMsg(Wire.STATE_PLAYING, 0, null);
    }

    public boolean isPlaying() {
        return Wire.isPlaying(this.state);
    }

    public String stateName() {
        return Wire.stateName(this.state);
    }
}
