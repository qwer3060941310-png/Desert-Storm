/*
 * 管控通道客户端: 房主/中心服务对**运行中**对局下带的内控制。
 *
 * == 为什么需要它 ==
 * 纯云端架构下, 「踢人」不能只把玩家从后端名单里划掉: 那个玩家的连接还挂在战局
 * 进程上, 仍在权威世界里操作单位。必须有一条路把指令带进战局进程。
 * 服务端为此在**自己的监听端口**上开了第二条通道: 首字节 9 (ADMIN, 原版协议只用
 * 0..8, 不冲突), 报文是 [9][签名][JSON 命令]。
 *
 * 走带内端口而不是另开管理端口, 是为了不给部署增加一个需要放行的端口。
 *
 * == 命令 ==
 *   {"type":"KICK","uid":"...","reason":"..."}  断开该玩家并拉黑, 不影响其他人
 *   {"type":"CLOSE","reason":"..."}            结算并关闭本局
 *   {"type":"PING"}                            连通性检查, 回 {"ok":true,...}
 *
 * 签名 = hex(HMAC-SHA256(内部密钥, JSON命令)), 与服务端 AdminChannel 同源。
 * 未配置密钥时服务端会拒绝一切管控命令, 因此这里在无密钥时直接不发。
 *
 * 本类只做「发一条命令并读回结果」, 一次性连接, 不复用。
 */
package com.desertstormfront.net.transport;

import com.desertstormfront.net.match.BackendClient;
import com.desertstormfront.net.token.GameToken;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import com.desertstormfront.net.match.BackendClient;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;

public final class AdminChannelClient {
    /** 管控首字节, 与 Wire.ADMIN 一致。 */
    public static final byte ADMIN = 9;
    private static final int TIMEOUT_MS = 5000;

    private final String secret;

    /** @param secret 内部签名密钥; 空表示未配置, 此时所有命令都不会发出。 */
    public AdminChannelClient(String secret) {
        this.secret = secret == null ? "" : secret;
    }

    public boolean isConfigured() {
        return !this.secret.isEmpty();
    }

    /** 踢出指定玩家; 房主管理权限的落地入口。 */
    public String kick(String host, int port, String uid, String reason) {
        return this.send(host, port, "{\"type\":\"KICK\",\"uid\":" + BackendClient.quote(uid)
                + ",\"reason\":" + BackendClient.quote(reason) + "}");
    }

    /** 结算并关闭本局。 */
    public String close(String host, int port, String reason) {
        return this.send(host, port, "{\"type\":\"CLOSE\",\"reason\":"
                + BackendClient.quote(reason) + "}");
    }

    /** 连通性检查; 返回 {"ok":true,"players":N,"gameTime":T} 之类的 JSON。 */
    public String ping(String host, int port) {
        return this.send(host, port, "{\"type\":\"PING\"}");
    }

    /**
     * 发一条管控命令并读回应答。
     *
     * @return 服务端的 JSON 应答; 未配置密钥或任何失败都返回 null
     */
    private String send(String host, int port, String json) {
        if (!this.isConfigured() || host == null || port <= 0) {
            return null;
        }
        Socket socket = null;
        try {
            socket = new Socket();
            socket.connect(new InetSocketAddress(host, port), TIMEOUT_MS);
            socket.setSoTimeout(TIMEOUT_MS);
            socket.setTcpNoDelay(true);
            DataWriter out = new StreamDataWriter(new BufferedOutputStream(socket.getOutputStream(), 512));
            out.writeByte(ADMIN);
            out.writeString(GameToken.hmacHex(this.secret, json));
            out.writeString(json);
            out.flush();
            DataReader in = new StreamDataReader(new BufferedInputStream(socket.getInputStream(), 512));
            return in.readString();
        }
        catch (Exception e) {
            return null;
        }
        finally {
            if (socket != null) {
                try {
                    socket.close();
                }
                catch (Exception ignored) {
                    // 关闭失败无需处理
                }
            }
        }
    }
}