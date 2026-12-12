/*
 * APP 端选址实现。
 *
 * 手机没有路由器控制权, 拿不到 UPnP 端口映射, 因此只能连房间的外网地址;
 * 若房间没有可用的外网地址则选址失败并回落到大厅提示。
 *
 * 与 PC 端共用 ServerLocator.decide 的判定逻辑, 两端行为差异只在于
 * 「本机外网 IP 取不到 / 房间只有内网地址」时的结果, 不影响协议与状态机。
 */
package com.desertstormfront.android;

import com.desertstormfront.net.transport.ServerLocator;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.AddressProvider;
import com.noblemaster.lib.net.match.MatchRecord;

public final class ServerLocatorMobile implements ServerLocator {
    private final AddressProvider addressProvider;

    public ServerLocatorMobile(AddressProvider addressProvider) {
        this.addressProvider = addressProvider;
    }

    @Override
    public Result resolve(MatchRecord room, String myExternalIp) {
        Result result = ServerLocator.decide(room, myExternalIp);
        if (result == null || !result.isUsable()) {
            OsfLog.info("MultiplayerMobile: no usable address for room "
                    + (room == null ? "null" : String.valueOf(room.getId())));
            return result;
        }
        // 手机一律走外网: 内网地址对手机没有意义 (不在同一网段)
        if (result.mode == ServerLocator.Mode.LOCAL) {
            OsfLog.info("MultiplayerMobile: room only offers a LAN address, mobile cannot use it");
        }
        OsfLog.info("MultiplayerMobile: target " + result);
        return result;
    }

    /** 供上层取本机外网 IP; 离线时返回 null, 由 decide 走外网地址分支。 */
    public String externalAddress() {
        if (this.addressProvider == null) {
            return null;
        }
        try {
            return this.addressProvider.getExternalAddress();
        }
        catch (Exception exception) {
            OsfLog.info("MultiplayerMobile: external address lookup failed: " + exception);
            return null;
        }
    }
}
