/*
 * 本地权威服务端进程的抽象 —— 自建房能力的平台适配点。
 *
 * == 为什么需要它 ==
 * 去掉房主制后, 权威模拟只在独立服务端进程里。玩家要自己开一局, 就必须有人负责
 * 把服务端进程拉起来: 客户端把本地选好的世界序列化落盘, 再以 --world-file 指向它
 * 启动服务端, 最后自己连上去。启动进程是**平台相关**操作 (Windows 用 CreateProcess,
 * 移动端根本不能后台常驻), 因此共享层只留这个接口, 由各平台注入实现。
 *
 * == 平台差异 ==
 * PC     : 真正拉起进程 (desktop/DesktopLocalGameServer)。
 * 手机端 : 不支持, GameApplication.getLocalGameServer() 返回 null; 手机只加入房间。
 *
 * == 与选址的关系 ==
 * 拉起后返回的 Result 就是本机自建房的地址 (Mode.LOCAL), 交给 GameClient 连接。
 * 其他同局域网玩家则用「可配置房间地址」连过来 (见 ServerLocator 的直连分支)。
 */
package com.desertstormfront.net.transport;

import java.io.File;

public interface LocalGameServer {

    /**
     * 拉起权威服务端并等待其端口就绪。
     *
     * @param worldFile   已序列化好的权威世界 (服务端只接受这种格式)
     * @param humanSlots  真人席位数, 决定服务端何时允许开战
     * @param port        监听端口, 传 0 表示由系统分配
     * @param tokenSecret 入场令牌签名密钥; 非空时服务端进入签名模式并校验入场令牌,
     *                    为空则处于开放模式 (不校验令牌与指令归属)
     * @return 可直接连接的地址
     * @throws Exception 服务端不可用或启动失败
     */
    ServerLocator.Result launch(File worldFile, int humanSlots, int port, String tokenSecret)
            throws Exception;

    /** 当前是否有一个自己拉起的服务端在运行。 */
    boolean isRunning();

    /**
     * 停止自己拉起的服务端。
     *
     * 必须在离开对局时调用: 否则进程会一直占着端口, 下一局无法再开。
     */
    void stop();

    /** 该平台是否支持自建房; 手机端返回 false。 */
    boolean isSupported();
}