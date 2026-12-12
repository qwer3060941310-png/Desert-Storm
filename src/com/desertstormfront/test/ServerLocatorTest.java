/*
 * 地址选址门禁: 锁死 ServerLocator.decide 的三条分支。
 *
 * 选址是 PC 与 APP 唯一的网络差异点, 判错会导致「明明在同一局域网却连不上」。
 * 规则 (docs 多人联机重构方案 8.3):
 *   1. 本机外网 IP == 房间外网 IP -> 同一局域网, 优先内网地址
 *   2. 否则 -> 房间外网地址
 *   3. 首选缺失时回退另一组; 两组都不可用 -> null
 *
 * 直接调用吃原始字段的重载: MatchRecord 构造器包级可见且无公开工厂, 门禁测试
 * 在别的包里造不出它, 而选址判定本身只需要这几个值。
 *
 * 无头: 不发任何网络请求, 全部走纯判定函数。
 */
package com.desertstormfront.test;

import com.desertstormfront.net.transport.ServerLocator;

public final class ServerLocatorTest {
    private ServerLocatorTest() {
    }

    public static void main(String[] args) {
        sameLan();
        crossNet();
        fallbacks();
        direct();
        Assert.report("LOCATOR", "address selection pinned");
    }

    /**
     * 直连地址 (自建房/局域网对局在没有中央匹配服务时的唯一入口)。
     *
     * 规则: "host" 用默认端口, "host:port" 用指定端口, 空串表示未配置。
     * 回环地址算 LOCAL (自建房连自己), 其余算 LAN。
     */
    private static void direct() {
        Assert.check("null -> null", ServerLocator.resolveDirect(null, 2300) == null);
        Assert.check("empty -> null", ServerLocator.resolveDirect("", 2300) == null);
        Assert.check("blank -> null", ServerLocator.resolveDirect("   ", 2300) == null);

        ServerLocator.Result hostOnly = ServerLocator.resolveDirect("10.0.0.7", 2300);
        Assert.equal("host only -> address", hostOnly.address, "10.0.0.7");
        Assert.equal("host only -> default port", Integer.valueOf(hostOnly.port), Integer.valueOf(2300));
        Assert.check("host only -> LAN mode", hostOnly.mode == ServerLocator.Mode.LAN);

        ServerLocator.Result withPort = ServerLocator.resolveDirect("10.0.0.7:34100", 2300);
        Assert.equal("host:port -> address", withPort.address, "10.0.0.7");
        Assert.equal("host:port -> port", Integer.valueOf(withPort.port), Integer.valueOf(34100));

        ServerLocator.Result loop = ServerLocator.resolveDirect("127.0.0.1:34100", 2300);
        Assert.check("loopback -> LOCAL mode", loop.mode == ServerLocator.Mode.LOCAL);
        Assert.equal("localhost is loopback too",
                ServerLocator.resolveDirect("localhost:1", 2300).mode, ServerLocator.Mode.LOCAL);

        // 端口不是数字时不应抛异常, 整个串当作主机名并回落到默认端口
        ServerLocator.Result odd = ServerLocator.resolveDirect("weird:host", 2300);
        Assert.equal("non-numeric port falls back", odd.port, Integer.valueOf(2300));
        Assert.equal("non-numeric port keeps host", odd.address, "weird:host");

        Assert.check("bad port -> null", ServerLocator.resolveDirect("10.0.0.7:0", 2300) == null);
    }
    private static ServerLocator.Result decide(String localAddr, int localPort,
                                               String extAddr, int extPort,
                                               boolean portOpen, String myIp) {
        return ServerLocator.decide(localAddr, localPort, extAddr, extPort, portOpen, myIp);
    }

    /** 同局域网: 本机外网 IP 与房间一致 -> 走内网地址, 不依赖端口映射。 */
    private static void sameLan() {
        ServerLocator.Result res = decide("192.168.1.10", 30000, "203.0.113.5", 30000, false, "203.0.113.5");
        Assert.check("resolved", res != null && res.isUsable());
        Assert.equal("same LAN -> internal address", res.address, "192.168.1.10");
        Assert.equal("same LAN -> internal port", Integer.valueOf(res.port), Integer.valueOf(30000));
        Assert.check("same LAN -> LOCAL mode", res.mode == ServerLocator.Mode.LOCAL);
        ServerLocator.Result noLocal = decide(null, 0, "203.0.113.5", 30000, true, "203.0.113.5");
        Assert.equal("same LAN without local addr -> external", noLocal.address, "203.0.113.5");
    }

    /** 跨网: 外网 IP 不同 -> 必须走外网地址。 */
    private static void crossNet() {
        ServerLocator.Result open = decide("192.168.1.10", 30000, "203.0.113.5", 30000, true, "198.51.100.9");
        Assert.equal("cross net -> external address", open.address, "203.0.113.5");
        Assert.equal("external port", Integer.valueOf(open.port), Integer.valueOf(30000));
        Assert.check("port open -> LAN mode", open.mode == ServerLocator.Mode.LAN);
        ServerLocator.Result closed = decide("192.168.1.10", 30000, "203.0.113.5", 30000, false, "198.51.100.9");
        Assert.check("port closed -> CLOUD mode", closed.mode == ServerLocator.Mode.CLOUD);
        ServerLocator.Result unknownIp = decide("192.168.1.10", 30000, "203.0.113.5", 30000, true, null);
        Assert.equal("null external ip -> external", unknownIp.address, "203.0.113.5");
        ServerLocator.Result emptyIp = decide("192.168.1.10", 30000, "203.0.113.5", 30000, true, "");
        Assert.equal("empty external ip -> external", emptyIp.address, "203.0.113.5");
    }

    /** 地址缺失时的回退: 外网缺失仍可用内网; 两组都缺才判不可用。 */
    private static void fallbacks() {
        ServerLocator.Result a = decide("10.0.0.7", 30000, null, 0, false, "203.0.113.5");
        Assert.check("missing external -> internal fallback", a != null && a.isUsable());
        Assert.equal("fallback address", a.address, "10.0.0.7");
        Assert.check("fallback mode", a.mode == ServerLocator.Mode.LOCAL);
        Assert.check("blank addresses -> null", decide("  ", 30000, "", 0, false, "203.0.113.5") == null);
        Assert.check("all null -> null", decide(null, 0, null, 0, false, "203.0.113.5") == null);
        Assert.check("zero ports -> null", decide("10.0.0.7", 0, "203.0.113.5", 0, false, "198.51.100.9") == null);
        Assert.check("null room -> null", ServerLocator.decide((com.noblemaster.lib.net.match.MatchRecord)null, "1.2.3.4") == null);
    }
}
