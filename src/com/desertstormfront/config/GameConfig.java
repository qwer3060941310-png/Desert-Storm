/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.config;

import com.desertstormfront.config.AbstractGameInfo;
import com.desertstormfront.config.SubConfigDSF;
import com.desertstormfront.config.SubConfigTSF;
import com.desertstormfront.map.MapDefinition;
import com.desertstormfront.net.auth.AuthSession;
import com.desertstormfront.net.match.BackendClient;
import com.desertstormfront.session.impl.CampaignGameMode;
import com.desertstormfront.session.impl.FileSaveStore;
import com.desertstormfront.session.impl.MemorySaveStore;
import com.desertstormfront.session.impl.MultiplayerGameMode;
import com.desertstormfront.session.impl.SkirmishGameMode;
import com.desertstormfront.session.impl.TestScenarioMode;
import com.desertstormfront.session.impl.TutorialGameMode;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Language;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.i18n.Messages;
import com.noblemaster.lib.io.DataFileResolver;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.market.Market;
import com.noblemaster.lib.net.match.MatchMakingClient;

public final class GameConfig {
    public static boolean cleanContent = false;
    private static DataFileResolver dataFileResolver;
    private static AbstractGameInfo gameInfo;
    private static Version version;
    private static DateTime buildDate;
    private static boolean debugEnabled;
    private static boolean liteMode;
    private static int screenWidth;
    private static int screenHeight;
    private static TutorialGameMode tutorialGameMode;
    private static TestScenarioMode testScenarioGameMode;
    private static CampaignGameMode campaignGameMode;
    private static SkirmishGameMode skirmishGameMode;
    private static MultiplayerGameMode multiplayerGameMode;
    private static MatchMakingClient matchMakingClient;
    private static BackendClient backendClient;
    private static boolean macBuild;
    public static boolean legacyDataDir;
    public static Market market;

    static {
        macBuild = false;
        legacyDataDir = true;
    }

    public static void configure(String string, Version version, DateTime dateTime, boolean bl, boolean bl2, int i5, int i6, boolean bl3) {
        if (string.equals("tsf")) {
            gameInfo = new SubConfigTSF();
        } else if (string.equals("dsf")) {
            gameInfo = new SubConfigDSF();
        } else {
            throw new RuntimeException("Configuration not available: " + string);
        }
        GameConfig.version = version;
        buildDate = dateTime;
        debugEnabled = bl;
        liteMode = bl2;
        screenWidth = i5;
        screenHeight = i6;
        if (gameInfo.getGameCode().equals("tsf") && legacyDataDir) {
            dataFileResolver = new DataFileResolver(bl2 ? ".tropical_stormfront_lite_" : ".tropical_stormfront_");
        } else if (bl3) {
            String string2;
            String string3;
            if (string.equals("tsf")) {
                if (bl2) {
                    string3 = "com.tropicalstormfront.mac.lite";
                    string2 = "Tropical Stormfront LITE";
                } else {
                    string3 = "com.tropicalstormfront.mac.full";
                    string2 = "Tropical Stormfront";
                }
            } else if (bl2) {
                string3 = "com.desertstormfront.mac.lite";
                string2 = "Desert Stormfront LITE";
            } else {
                string3 = "com.desertstormfront.mac.full";
                string2 = "Desert Stormfront";
            }
            dataFileResolver = new DataFileResolver("/Library/Containers/" + string3 + "/Data/Library/Application Support/" + string2 + "/");
        } else {
            dataFileResolver = new DataFileResolver(".config/" + (bl2 ? gameInfo.getGameIdLite() : gameInfo.getGameId()) + "/");
        }
    }

    public static AbstractGameInfo getGameInfo() {
        return gameInfo;
    }

    public static DataFileResolver getDataFileResolver() {
        return dataFileResolver;
    }

    public static String getSharedDir() {
        return "shared/";
    }

    public static String getConfigDir() {
        return "config_" + gameInfo.getGameCode() + "/";
    }

    public static MapDefinition getMapDefinition() {
        return gameInfo.getDefaultMap();
    }

    public static String[][] getTutorialTexts() {
        return gameInfo.getTutorials();
    }

    public static boolean isDarkTheme() {
        return Messages.getLanguage() == Language.CHINESE || Messages.getLanguage() == Language.SPANISH && market != null && market.getName().equals("DarkGame");
    }

    public static String getTitle() {
        return Messages.get(liteMode ? gameInfo.getTitleLite() : gameInfo.getTitle());
    }

    public static String getSubtitle() {
        return Messages.getFallback(liteMode ? gameInfo.getTitleLite() : gameInfo.getTitle());
    }

    public static String getWebsiteUrl() {
        return gameInfo.getWebsiteUrl();
    }

    public static String getForumUrl() {
        return gameInfo.getForumUrl();
    }

    public static String getAboutText() {
        return GameConfig.getAboutText(false, false);
    }

    public static String getAboutText(boolean bl, boolean bl2) {
        if (bl & bl2) {
            return String.valueOf(gameInfo.getCopyright()) + "\n" + "<a href=\"" + gameInfo.getCompanyUrl() + "\">" + gameInfo.getCompanyUrl() + "</a>";
        }
        return String.valueOf(gameInfo.getCopyright()) + "\n" + gameInfo.getCompanyUrl();
    }

    public static String[] getMissionDescriptions() {
        return gameInfo.getMissionDescriptions();
    }

    public static int[] getCampaignMissionIndices() {
        return gameInfo.getCampaignMissionIndices();
    }

    public static String getCampaignStory() {
        return gameInfo.getCampaignStory();
    }

    public static String getCampaignCompleteText() {
        return gameInfo.getCampaignCompleteMessage();
    }

    public static String getCreditsText() {
        return GameConfig.getCreditsText(false, false);
    }

    public static String getCreditsText(boolean bl, boolean bl2) {
        return GameConfig.formatCredits(gameInfo.getCredits(), bl, bl2);
    }

    public static String getTechText() {
        return GameConfig.getTechText(false, false);
    }

    public static String getTechText(boolean bl, boolean bl2) {
        return GameConfig.formatCredits(gameInfo.getTechInfo(), bl, bl2);
    }

    private static String formatCredits(String[][] stringArray, boolean bl, boolean bl2) {
        StringBuilder stringBuilder = new StringBuilder();
        if (bl) {
            String string = "";
            int i5 = 0;
            while (i5 < stringArray.length) {
                if (!stringArray[i5][0].equals(string)) {
                    string = stringArray[i5][0];
                    stringBuilder.append("<b>").append(string).append("</b>");
                    stringBuilder.append("<br>");
                }
                stringBuilder.append("&nbsp;&nbsp;&nbsp; - ");
                stringBuilder.append(stringArray[i5][1]);
                if (bl2 && stringArray[i5][2] != null) {
                    String string2 = stringArray[i5][2].contains("@") ? "mailto:" + stringArray[i5][2] : stringArray[i5][2];
                    stringBuilder.append(", ");
                    stringBuilder.append("<a href=\"" + string2 + "\">");
                    stringBuilder.append(stringArray[i5][2]);
                    stringBuilder.append("</a>");
                }
                stringBuilder.append("<br>");
                ++i5;
            }
        } else {
            int n = 0;
            while (n < stringArray.length) {
                stringBuilder.append(stringArray[n][0]).append(" - ");
                stringBuilder.append(stringArray[n][1]);
                stringBuilder.append('\n');
                ++n;
            }
        }
        return stringBuilder.toString();
    }

    public static String getLicenseText() {
        return gameInfo.getLicenses();
    }

    public static String getAppOverview() {
        return Messages.get(gameInfo.getAppOverview());
    }

    public static String getUnitsInfo() {
        return Messages.format(gameInfo.getInformationUnits(), 80);
    }

    public static String getStructuresInfo() {
        return Messages.get(gameInfo.getInformationStructures());
    }

    public static String getMoveablesInfo() {
        return Messages.get(gameInfo.getInformationMoveables());
    }

    public static String[] getMusicTracks() {
        return gameInfo.getMusicFiles();
    }

    public static String getBuyFullVersionText() {
        return Messages.getFallback(gameInfo.getBuyFullVersionText());
    }

    public static String getBuyFullVersionDetails() {
        return Messages.get(gameInfo.getBuyFullVersionDetails());
    }

    public static Version getVersion() {
        return version;
    }

    public static DateTime getBuildDate() {
        return buildDate;
    }

    public static boolean isDebugEnabled() {
        return debugEnabled;
    }

    public static boolean isLiteMode() {
        return liteMode;
    }

    public static boolean isMacBuild() {
        return macBuild;
    }

    public static void setMacBuild(boolean bl) {
        macBuild = bl;
    }

    public static int getScreenWidth() {
        return screenWidth;
    }

    public static int getScreenHeight() {
        return screenHeight;
    }

    public static TutorialGameMode getTutorialGameMode() {
        if (tutorialGameMode == null) {
            tutorialGameMode = new TutorialGameMode(GameConfig.getDataFileResolver().getExternal("tutorial.data"), new MemorySaveStore());
        }
        return tutorialGameMode;
    }

    public static TestScenarioMode getTestScenarioGameMode() {
        if (testScenarioGameMode == null) {
            testScenarioGameMode = new TestScenarioMode(GameConfig.getDataFileResolver().getExternal("testing.data"), new MemorySaveStore());
        }
        return testScenarioGameMode;
    }

    public static CampaignGameMode getCampaignGameMode() {
        if (campaignGameMode == null) {
            campaignGameMode = new CampaignGameMode(GameConfig.getDataFileResolver().getExternal("campaign.data"), new FileSaveStore(GameConfig.getDataFileResolver().getExternal("campaign_world.data")));
        }
        return campaignGameMode;
    }

    public static SkirmishGameMode getSkirmishGameMode() {
        if (skirmishGameMode == null) {
            skirmishGameMode = new SkirmishGameMode(GameConfig.getDataFileResolver().getExternal("skirmish.data"), new FileSaveStore(GameConfig.getDataFileResolver().getExternal("skirmish_world.data")), new FileSaveStore(GameConfig.getDataFileResolver().getExternal("skirmish_world_start.data")));
        }
        return skirmishGameMode;
    }

    public static MultiplayerGameMode getMultiplayerGameMode() {
        if (multiplayerGameMode == null) {
            multiplayerGameMode = new MultiplayerGameMode(GameConfig.getDataFileResolver().getExternal("multiplayer.data"), new FileSaveStore(GameConfig.getDataFileResolver().getExternal("multiplayer_world.data")));
        }
        return multiplayerGameMode;
    }

    /**
     * 原版硬编码的大厅目录域名。
     *
     * 该域名已停运 (线上后端改由自己的 2399 端口提供同一套协议), 因此保留它只作为
     * 未配置 {@code multiplayer_match_host} 时的回退默认, 以保证未配置环境的行为不变。
     */
private static final String DEFAULT_MATCH_HOST = "match.operationstormfront.com";
    private static final int DEFAULT_MATCH_PORT = 2399;

    /**
     * 大厅目录客户端 (原版 2399 协议: opcode 2 查询 / 3 列表)。
     *
     * 地址取自 user.config 的 {@code multiplayer_match_host} / {@code multiplayer_match_port},
     * 未配置时回退到原版硬编码域名。集中在此处构造, 是为了让「连哪个大厅」只有一个决策点。
     */
public static MatchMakingClient getMatchMakingClient() {
        if (matchMakingClient == null) {
            String host = UserConfig.getMultiplayerMatchHost();
            if (host.isEmpty()) {
                host = DEFAULT_MATCH_HOST;
            }
            matchMakingClient = new MatchMakingClient(host, UserConfig.getMultiplayerMatchPort());
        }
        return matchMakingClient;
    }

    /**
         * 控制面客户端 (云端房间目录 / 进场令牌 / 建房 / 结算)。
         *
         * 地址来自 user.config 的 multiplayer_backend_url, 登录态来自 multiplayer_jwt,
         * 本地签发密钥来自 multiplayer_backend_secret (自建房用)。
         * 未配置地址时返回一个「空」实例: 它仍然可以本地签发令牌 (自建房用), 而所有网络
         * 记账都是 no-op, 不会影响对局。返回 null 会让调用方到处判空, 因此这里给非 null。
         */
    public static BackendClient getBackendClient() {
        if (backendClient == null) {
            backendClient = new BackendClient(UserConfig.getMultiplayerBackendUrl(),
                    UserConfig.getMultiplayerBackendSecret(), currentJwt());
        }
        return backendClient;
    }

    /**
     * 当前可用的控制面登录态: 优先取登录会话文件, 其次取 user.config 的 multiplayer_jwt。
     *
     * <p>会话文件是登录门写下的、会随令牌刷新而变化的那一份, 因此它优先; 配置项是给
     * 「不方便登录、手工贴一张令牌」的部署留的后门。
     *
     * <p>注意 BackendClient 一旦创建就缓存了 jwt, 登录成功后需调用
     * {@link #resetBackendClient()} 让它重建, 否则仍带着旧令牌 (或空令牌) 发请求。
     */
    private static String currentJwt() {
        try {
            AuthSession session = AuthSession.load();
            if (session.isLoggedIn()) {
                return session.getToken();
            }
        }
        catch (Throwable e) {
            // 会话不可读不该影响控制面构造: 退回配置项
            OsfLog.info("GameConfig: auth session unavailable, falling back to configured jwt: " + e);
        }
        return UserConfig.getMultiplayerJwt();
    }

    /**
     * 丢弃缓存的控制面客户端, 使下次 {@link #getBackendClient()} 重新读取当前登录态。
     *
     * <p>登录 / 登出 / 令牌刷新后必须调用, 否则会继续用旧 jwt。
     */
    public static void resetBackendClient() {
        backendClient = null;
    }

    public static String getProductId() {
        return "operationstormfront_" + gameInfo.getGameCode();
    }
}

