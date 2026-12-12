/*
 * 目标对局服务器地址选址 -- PC 与 APP 唯一的平台差异收敛点。
 *
 * -- 为什么需要它 --
 * 去掉房主制后, 客户端不再监听端口, 一律主动去连权威服务端。于是「连哪个地址」
 * 成为唯一的平台相关问题: 同一局域网内应走内网地址 (低延迟), 跨网必须走外网地址,
 * 且手机拿不到路由器端口映射、只能走外网。
 *
 * -- 判定规则 (与 docs/多人联机重构方案.md 8.3 一致) --
 *   1. 本机外网 IP 与房间外网地址相同 -> 同一局域网, 优先用房间的内网地址
 *   2. 否则用房间的外网地址
 *   3. 首选地址缺失时回退到另一组地址; 两组都不可用则返回 null 由调用方报错
 *
 * -- 可测试性 --
 * 判定逻辑放在静态方法 decide 里, 只吃 (MatchRecord, 本机外网 IP) 两个纯参数,
 * 不碰 socket 与平台 API, 因此无头门禁测试可以直接覆盖同网/跨网/地址缺失三条分支。
 * 平台实现只负责提供本机外网 IP。
 */
package com.desertstormfront.net.transport;

import com.noblemaster.lib.net.match.MatchRecord;

public interface ServerLocator {

    /** 选址结果来源, 供 UI 提示与日志使用。 */
    enum Mode {
        /** 同局域网内网地址。 */
        LOCAL,
        /** 已做端口映射 / 局域网可达的外网地址。 */
        LAN,
        /** 云端外网地址。 */
        CLOUD
    }

    /** 一次选址的结果。address 为 null 表示不可用。 */
    final class Result {
        public final String address;
        public final int port;
        public final Mode mode;

        public Result(String address, int port, Mode mode) {
            this.address = address;
            this.port = port;
            this.mode = mode;
        }

        public boolean isUsable() {
            return this.address != null && !this.address.isEmpty() && this.port > 0;
        }

        @Override
        public String toString() {
            return this.address + ":" + this.port + " (" + this.mode + ")";
        }
    }

    /**
     * 依房间信息与本机外网 IP 选出目标地址。
     *
     * @param myExternalIp 本机外网 IP; 取不到时传 null, 此时直接走外网地址
     */
    Result resolve(MatchRecord room, String myExternalIp);

    /**
     * 本机外网 IP; 取不到时返回 null, 此时 {@link #decide} 直接走外网地址分支。
     *
     * 放在接口上是为了让调用方 (大厅界面) 不必判断平台类型: PC 与 APP 的取值
     * 方式与失败回退都封装在各自实现里。
     */
    String externalAddress();

    /**
     * 直连地址解析: 把 "host" 或 "host:port" 变成一个可直接连接的结果。
     *
     * 用途是「房间来源可配置」: 自建房或局域网对局没有中央匹配服务, 玩家之间靠
     * 口头/手抄地址互联, 配置项里填的就是这个字符串。未配置 (空串) 时返回 null,
     * 调用方据此回退到中央匹配列表。
     *
     * @param hostAndPort 地址, 可含端口
     * @param defaultPort 端口缺省值 (通常取 UserConfig.getMultiplayerPort())
     */
    static Result resolveDirect(String hostAndPort, int defaultPort) {
        if (hostAndPort == null) {
            return null;
        }
        String s = hostAndPort.trim();
        if (s.isEmpty()) {
            return null;
        }
        String host = s;
        int port = defaultPort;
        int idx = s.lastIndexOf(':');
        if (idx > 0 && idx < s.length() - 1) {
            try {
                port = Integer.parseInt(s.substring(idx + 1));
                host = s.substring(0, idx);
            }
            catch (NumberFormatException notAPort) {
                // 整个串当作主机名 (例如 IPv6 形式或带冒号的主机名)
            }
        }
        if (host.isEmpty() || port <= 0) {
            return null;
        }
        return new Result(host, port, isLoopback(host) ? Mode.LOCAL : Mode.LAN);
    }

    /** 本机回环地址: 自建房连自己, 走 LOCAL; 其余一律按可达入口处理。 */
    static boolean isLoopback(String host) {
        return "127.0.0.1".equals(host) || "localhost".equalsIgnoreCase(host);
    }

    /**
     * 依房间信息与本机外网 IP 选出目标地址。
     *
     * @param room 房间记录, 可为 null
     */
    static Result decide(MatchRecord room, String myExternalIp) {
        if (room == null) {
            return null;
        }
        return decide(room.getLocalAddress(), room.getLocalPort(),
                room.getExternalAddress(), room.getExternalPort(), room.isPortOpen(), myExternalIp);
    }

    /**
     * 纯判定实现, 平台无关, 只吃原始字段。
     *
     * 单独暴露这个重载是为了可测试性: MatchRecord 的构造器是包级可见且没有公开
     * 工厂, 门禁测试无法在别的包里造出它, 而这里不需要任何对象。
     *
     * 判定顺序刻意与旧客户端拨号逻辑一致 (旧 GameClient.connect: 本机外网 IP 等于
     * 房间外网地址就拨内网), 以保证同一房间在重构前后连的是同一个地址。
     *
     * @return 选址结果; 两组地址都不可用时返回 null
     */
    static Result decide(String localAddress, int localPort,
                         String externalAddress, int externalPort,
                         boolean portOpen, String myExternalIp) {
        String localAddr = trimToNull(localAddress);
        String extAddr = trimToNull(externalAddress);

        boolean sameLan = myExternalIp != null && !myExternalIp.isEmpty()
                && myExternalIp.equals(extAddr);

        // 1) 同局域网: 优先内网地址 (低延迟, 且不依赖端口映射是否成功)
        if (sameLan && localAddr != null && localPort > 0) {
            return new Result(localAddr, localPort, Mode.LOCAL);
        }

        // 2) 跨网 (或同网但房间没给内网地址): 走外网地址
        if (extAddr != null && externalPort > 0) {
            // 房间声明端口已开放 -> 视为局域网/自建房的外网入口
            return new Result(extAddr, externalPort, portOpen ? Mode.LAN : Mode.CLOUD);
        }

        // 3) 外网不可用但内网可用: 仍可尝试 (典型是同网段但未做端口映射)
        if (localAddr != null && localPort > 0) {
            return new Result(localAddr, localPort, Mode.LOCAL);
        }

        // 4) 两组地址都不可用
        return null;
    }

    static String trimToNull(String s) {
        if (s == null) {
            return null;
        }
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }
}
