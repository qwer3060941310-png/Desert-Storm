/*
 * 房间状态镜像: 只读服务端下发的帧同步信号, 永不自行裁决状态跃迁。
 *
 * -- 单一权威原则 (docs 多人联机重构方案 7.4) --
 * WAITING / PAUSED / PLAYING 的裁决权只在服务端 (GameSession.onReadyChanged)。
 * 本类只是把最近一次 SYNC 的内容记下来供 UI 呈现, 不做任何推断:
 * 客户端绝不会因为「本地看起来人齐了」就自行开打。
 *
 * -- 性能 --
 * 只在收到 SYNC 时重建名单 (每 tick 至多一次, 规模为席位数, 量级 10^1),
 * 避免每渲染帧重算。PLAYING 帧不带名单, 此时保留上一份名单不动。
 */
package com.desertstormfront.session.client;

import com.desertstormfront.net.wire.Wire;
import com.desertstormfront.net.wire.frames.SyncMsg;

public final class LobbyState {
    private byte state = Wire.STATE_WAITING;
    private int connected;
    private String[] names;

    /**
     * 应用一帧同步信号。
     * 未知状态按 WAITING 处理, 避免脏数据把 UI 带进错误分支。
     */
    public void apply(SyncMsg sync) {
        if (sync == null) {
            return;
        }
        byte s = sync.state;
        this.state = Wire.isKnownState(s) ? s : Wire.STATE_WAITING;
        if (sync.names != null) {
            this.connected = sync.connected;
            this.names = sync.names;
        }
        else {
            // 对战帧不携带名单, 保留最后一次已知名单供 UI 显示
            this.connected = sync.connected;
        }
    }

    public byte state() {
        return this.state;
    }

    public boolean isPlaying() {
        return Wire.isPlaying(this.state);
    }

    public String stateName() {
        return Wire.stateName(this.state);
    }

    /** 服务端报告的在场人数。 */
    public int connected() {
        return this.connected;
    }

    /** 各席位占用者名字, 可能为 null (尚未收到过非 PLAYING 帧)。 */
    public String[] names() {
        return this.names;
    }

    /** 取某席位占用者名字, 越界或未占用返回 null。 */
    public String nameAt(int slot) {
        if (this.names == null || slot < 0 || slot >= this.names.length) {
            return null;
        }
        return this.names[slot];
    }

    /** 已占用席位数。 */
    public int takenCount() {
        if (this.names == null) {
            return 0;
        }
        int n = 0;
        for (int i = 0; i < this.names.length; i++) {
            if (this.names[i] != null) {
                ++n;
            }
        }
        return n;
    }

    /** 复位到初始状态 (新一局开始时清空)。 */
    public void reset() {
        this.state = Wire.STATE_WAITING;
        this.connected = 0;
        this.names = null;
    }
}
