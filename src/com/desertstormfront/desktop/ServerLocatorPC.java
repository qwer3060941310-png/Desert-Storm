/*
 * PC 端选址实现。
 *
 * 与手机端的唯一差别: 桌面能拿到路由器端口映射 (UPnP), 因此自建/局域网房间
 * 可以对外可达。映射能力由既有的 PortMappingCallback (DesktopPortMapper -> UPnPMapper)
 * 提供, 本类不重复实现 UPnP。
 *
 * 放在 desktop 包的原因: android/build.gradle 的 java.excludes 排除了
 * com.desertstormfront.desktop.**, 把它挡在 APP 编译面之外, 与既有
 * DesktopApplication / DesktopPortMapper 的隔离方式一致。
 *
 * 本批只提供「同网优先内网、否则外网」的选址; 端口映射的实际调用时机属于
 * 自建房间 (第二批), 此处仅在诊断日志里标明该能力可用。
 */
package com.desertstormfront.desktop;

import com.desertstormfront.net.transport.ServerLocator;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.AddressProvider;
import com.noblemaster.lib.net.match.MatchRecord;
import com.noblemaster.lib.net.match.PortMappingCallback;

public final class ServerLocatorPC implements ServerLocator {
    private final AddressProvider addressProvider;
    private final PortMappingCallback portMappingCallback;

    public ServerLocatorPC(AddressProvider addressProvider, PortMappingCallback portMappingCallback) {
        this.addressProvider = addressProvider;
        this.portMappingCallback = portMappingCallback;
    }

    @Override
    public Result resolve(MatchRecord room, String myExternalIp) {
        Result result = ServerLocator.decide(room, myExternalIp);
        if (result == null || !result.isUsable()) {
            OsfLog.info("MultiplayerPC: no usable address for room "
                    + (room == null ? "null" : String.valueOf(room.getId())));
            return result;
        }
        OsfLog.info("MultiplayerPC: target " + result
                + (this.portMappingCallback == null ? "" : " (UPnP mapping available)"));
        return result;
    }

    /** 供上层取本机外网 IP; 取不到时选址会直接走外网地址分支。 */
    public String externalAddress() {
        if (this.addressProvider == null) {
            return null;
        }
        try {
            return this.addressProvider.getExternalAddress();
        }
        catch (Exception exception) {
            // 取外网 IP 要发 HTTP 请求, 离线环境必然失败; 不该中断选址
            OsfLog.info("MultiplayerPC: external address lookup failed: " + exception);
            return null;
        }
    }
}
