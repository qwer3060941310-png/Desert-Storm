/*
 * 匹配层冒烟测试 (独立 main, 手工运行, 不在 run\test.ps1 门禁内)。
 *
 * 去房主制后客户端不再「发布房间」, 因此 createMatch / updateMatch 已从
 * MatchMakingClient 移除 (它们只服务于房主制: 把自己的房间登记到中央列表)。
 * 这里改为验证仍然保留的读取侧: getMatch 与 listMatches。
 */
package com.noblemaster.lib.net.match;

import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.DefaultAddressProvider;
import com.noblemaster.lib.net.match.MatchList;
import com.noblemaster.lib.net.match.MatchMakingClient;
import com.noblemaster.lib.net.match.MatchMakingServer;
import com.noblemaster.lib.net.match.MatchRecord;

public final class MatchMakingClientTest {
    private MatchMakingClientTest() {
    }

    public static void main(String[] stringArray) throws Exception {
        DefaultAddressProvider defaultAddressProvider = new DefaultAddressProvider();
        String string = defaultAddressProvider.getLocalAddress();
        int i3 = 2018;
        String productId = "AppName";
        OsfLog.info("Starting server on " + string + ":" + i3 + "...");
        MatchMakingServer matchMakingServer = MatchMakingServer.start(i3, 3, 30);
        OsfLog.info("Server up & running.");
        try {
            Thread.sleep(2000L);
        }
        catch (InterruptedException interruptedException) {}
        MatchMakingClient matchMakingClient = new MatchMakingClient(string, i3);
        // 列表为空是预期结果: 现在没有客户端会发布房间, 房间来源改为本地自建
        // 或 user.config 里配置的直连地址。
        MatchList matchList = matchMakingClient.listMatches(productId);
        OsfLog.info("Matches=" + matchList.size());
        // 查询一个不存在的房间应返回 null, 而不是抛异常或造出坏记录
        MatchRecord missing = matchMakingClient.getMatch(productId, 234324L);
        OsfLog.info("Match1=" + missing);
        try {
            Thread.sleep(2000L);
        }
        catch (InterruptedException interruptedException) {}
        OsfLog.info("Closing server...");
        matchMakingServer.stop();
        OsfLog.info("Server terminated.");
    }
}