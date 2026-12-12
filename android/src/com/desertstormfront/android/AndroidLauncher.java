package com.desertstormfront.android;

import android.os.Build;
import android.os.Bundle;
import android.os.StrictMode;
import android.util.DisplayMetrics;
import com.badlogic.gdx.backends.android.AndroidApplication;
import com.badlogic.gdx.backends.android.AndroidApplicationConfiguration;
import com.desertstormfront.app.GameApplication;
import com.desertstormfront.config.GameConfig;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.license.AcceptedLicense;
import com.noblemaster.lib.license.ExpiringLicense;
import com.noblemaster.lib.license.License;
import com.noblemaster.lib.market.Market;
import com.noblemaster.lib.market.ReviewMarket;

/**
 * libGDX Android entry point. Boots the shared game code (the {@code src/} tree, minus the
 * {@code desktop} package) through {@link AndroidGame}.
 */
public class AndroidLauncher extends AndroidApplication {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 共享层在 libGDX 渲染线程上做同步网络 IO, 而 Android 默认的主线程网络策略会抛
        // NetworkOnMainThreadException, 导致手机上大厅浏览/进场被静默打断。这里放宽策略,
        // 让手机复用与桌面完全相同的大厅/会话流程, 不必为平台改动共享核心。
        //
        // 当前真正依赖本放宽的路径 (原注释引用的 GameServer.start -> createMatch 已随房主制
        // 一并删除, 不再适用):
        //   1. MatchMakingClient.listMatches / getMatch —— 大厅界面在渲染线程上同步开 socket;
        //   2. BackendClient 的 HTTP 调用 (HttpURLConnection), 经以下同步入口到达渲染线程:
        //        MultiplayerGameMode.ensureEntryToken -> fetchSessionToken()   (点房间加入时)
        //        MultiplayerGameMode.hostCloudGame   -> createRoom()           (云端建房确认时)
        //
        // 已知代价 (沿用既有架构, 非本次引入): 这些都是阻塞调用, 最坏情况 (5s 连接 + 10s 读)
        // 会冻住 UI。桌面侧同样如此 (joinGame 本来就是同步建连)。后续若要把它们挪到工作线程,
        // 需要同时给两端加大厅/建房的加载态与进度反馈, 属于独立改动。
        StrictMode.setThreadPolicy(new StrictMode.ThreadPolicy.Builder().permitAll().build());

        AndroidApplicationConfiguration config = new AndroidApplicationConfiguration();
        config.useGL30 = false;            // match DesktopLauncher
        config.useImmersiveMode = true;
        config.useWakelock = true;         // keep screen awake during play

        String productCode = getIntent() != null ? getIntent().getStringExtra("productCode") : null;
        if (productCode == null) {
            productCode = AndroidBuildInfo.getProductCode();
        }

        Version version = AndroidBuildInfo.getVersion();
        DateTime buildDate = AndroidBuildInfo.getBuildDate();

        DisplayMetrics dm = getResources().getDisplayMetrics();
        int width = dm.widthPixels;
        int height = dm.heightPixels;

        GameConfig.legacyDataDir = false;
        GameConfig.configure(productCode, version, buildDate, false, false, width, height, false);

        Market market = new ReviewMarket();
        License license = market.getName().equals("Review")
                ? new ExpiringLicense(buildDate, 90)
                : new AcceptedLicense();

        GameApplication game = new AndroidGame(market, license);
        initialize(game, config);
    }
}
