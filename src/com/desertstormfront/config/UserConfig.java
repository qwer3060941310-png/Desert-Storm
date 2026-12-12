/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.config;

import com.badlogic.gdx.Application;
import com.badlogic.gdx.Gdx;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.config.TouchDeviceFlags;
import com.desertstormfront.game.player.PlayerStatistics;
import com.noblemaster.lib.data.Language;
import com.noblemaster.lib.data.OrderedProperties;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.io.GameFile;
import com.noblemaster.lib.log.OsfLog;

/**
 * User-specific, persisted game settings. Backed by the {@code user.config} properties file and
 * exposed through static accessors (e.g. {@link #getLanguage()}, {@link #getMultiplayerPort()}).
 * Holds presentation options (language, full-screen, audio/music volume, detail rendering), the
 * world speed factor, the multiplayer port, and the touch-device / squad-select hot keys. Values
 * are loaded once on start-up and mutated through the matching {@code set*} methods from options
 * screens such as {@code OptionsScreen}.
 */
public final class UserConfig {
    private static final GameFile userConfigFile = GameConfig.getDataFileResolver().getExternal("user.config");
    private static final String[] squadSelectKeyNames = new String[]{"action_key_select_squad_1", "action_key_select_squad_2", "action_key_select_squad_3", "action_key_select_squad_4", "action_key_select_squad_5", "action_key_select_squad_6", "action_key_select_squad_7", "action_key_select_squad_8"};
    private static Language language;
    private static boolean fullScreen;
    private static float audioVolume;
    private static float musicVolume;
    private static float worldSpeedFactor;
    private static boolean renderDetails;
    private static int multiplayerPort;
    private static String multiplayerHost;
    private static boolean multiplayerRequireToken;
    private static String multiplayerBackendUrl;
    private static String multiplayerBackendSecret;
    private static String multiplayerMatchHost;
    private static int multiplayerMatchPort;
    private static String multiplayerJwt;
    private static String multiplayerSessionToken;
    private static boolean multiplayerSkipLogin;
    private static boolean multiplayerTyping;
    private static boolean touchScroll;
    private static boolean mouseControl;
    private static int scrollSpeed;
    private static int scrollKeyLeft;
    private static int scrollKeyRight;
    private static int scrollKeyUp;
    private static int scrollKeyDown;
    private static int[] squadSelectKeys;
    private static int actionKeyStop;
    private static int actionKeyRepair;
    private static int actionKeyPatrol;
    private static int actionKeyGroup;
    private static int actionKeyUngroup;
    private static int actionKeyDeselect;
    private static boolean displayAi;
    private static boolean showTutorialDialog;
    private static Version newsSeenVersion;
    private static long playingTime;
    private static PlayerStatistics statistics;

    static {
        squadSelectKeys = new int[squadSelectKeyNames.length];
    }

    /**
     * Loads all persisted settings from {@code user.config} into the static fields. Delegates to
     * {@link #loadFromProperties()}; safe to call once during start-up.
     */
    public static void load() {
        UserConfig.loadFromProperties();
    }

    /**
     * Reads the {@code user.config} properties and maps each key onto its static field, applying a
     * sensible default when the key is absent (e.g. {@code volume_music=0.50},
     * {@code multiplayer_port=2300}). Missing or corrupt files fall back to an empty
     * {@link OrderedProperties} so the game still boots with defaults.
     */
    private static void loadFromProperties() {
        OrderedProperties orderedProperties;
        try {
            orderedProperties = userConfigFile.getFileHandle().exists() ? OrderedProperties.parse(userConfigFile.getFileHandle().readString()) : new OrderedProperties();
        }
        catch (Exception exception) {
            OsfLog.info("Cannot load (" + userConfigFile + "): " + exception);
            OsfLog.logException(exception);
            orderedProperties = new OrderedProperties();
        }
        String string = orderedProperties.get("locale_language", "");
        language = string != null && !string.equals("") ? Language.fromCode(string) : null;
        fullScreen = Boolean.valueOf(orderedProperties.get("full_screen", "false"));
        audioVolume = Float.valueOf(orderedProperties.get("volume_audio", "1.00")).floatValue();
        musicVolume = Float.valueOf(orderedProperties.get("volume_music", "0.50")).floatValue();
        worldSpeedFactor = Float.valueOf(orderedProperties.get("world_speed_factor", "1.00")).floatValue();
        renderDetails = Boolean.valueOf(orderedProperties.get("render_details", String.valueOf(Gdx.app.getType() == Application.ApplicationType.Desktop)));
        multiplayerPort = Integer.valueOf(orderedProperties.get("multiplayer_port", "2300"));
        // 空串 = 不用直连地址, 仍走中央匹配列表; 非空 = 直连该地址 (自建房/局域网对局)
        multiplayerHost = orderedProperties.get("multiplayer_host", "");
        // 自建房是否要求入场令牌。默认 false: 目前还没有登录门, 令牌的签发方只能
        // 是房主自己, 强制要求令牌会让同局第二个人无法进场。开启后房主需自行分发令牌。
        multiplayerRequireToken = Boolean.valueOf(
                orderedProperties.get("multiplayer_require_token", "false"));
        multiplayerBackendUrl = orderedProperties.get("multiplayer_backend_url", "");
        multiplayerBackendSecret = orderedProperties.get("multiplayer_backend_secret", "");
        // 大厅目录 (原版 2399 协议) 的地址。原版把 "match.operationstormfront.com" 硬编码在
        // GameConfig 里, 该域名已停运, 因此改为可配置: 服务端用 lobby-server.js 在 2399 上
        // 提供同一套协议 (opcode 2/3), 把这里指向它即可恢复房间浏览。
        // 默认值刻意仍是原域名: 未配置时行为与重构前完全一致, 不把任何环境地址写死进仓库。
        multiplayerMatchHost = orderedProperties.get("multiplayer_match_host", "");
        multiplayerMatchPort = Integer.valueOf(orderedProperties.get("multiplayer_match_port", "2399"));
        // 控制面登录态 (JWT)。为空时控制面调用会被服务端 401 拒掉, 客户端据此提示「未登录」。
        multiplayerJwt = orderedProperties.get("multiplayer_jwt", "");
        // 进场令牌 (gameToken)。优先由 GET /api/cloud-room/session-token 取得并缓存到此处;
        // 启动器也可以直接写好。缺省为空 = 无令牌 (服务端需处于开放模式, 即自建房默认态)。
        multiplayerSessionToken = orderedProperties.get("multiplayer_session_token", "");
        // 玩家是否选择「不再提示登录」。默认 false: 配了控制面地址就该提示一次, 让玩家知道
        // 可以登录; 选择了离线进入后置 true, 冷启动不再被拦 (设置界面仍可重新进入登录门)。
        multiplayerSkipLogin = Boolean.valueOf(
                orderedProperties.get("multiplayer_skip_login", "false"));
        // 聊天「输入中」指示 (opcode 10, 见 net/wire/Wire.TYPING)。
        // 默认 true: 线上战局服务端已支持, 且该扩展做了按连接的能力协商 —— 旧客户端
        // 不会因为新服务端而收到未知帧。
        // 唯一的例外是**未打补丁的服务端**: 它收到未知 opcode 会直接断开连接, 所以
        // 「新客户端 + 旧服务端」这个组合必须在这里关掉, 否则玩家一进对局就会被踢。
        multiplayerTyping = Boolean.valueOf(orderedProperties.get("multiplayer_typing", "true"));
        touchScroll = Boolean.valueOf(orderedProperties.get("touch_scroll", String.valueOf(!TouchDeviceFlags.isTouchDevice())));
        mouseControl = Boolean.valueOf(orderedProperties.get("mouse_control", String.valueOf(TouchDeviceFlags.isTouchDevice())));
        scrollSpeed = Integer.valueOf(orderedProperties.get("scroll_speed", "600"));
        scrollKeyLeft = Integer.valueOf(orderedProperties.get("scroll_key_left", String.valueOf(29)));
        scrollKeyRight = Integer.valueOf(orderedProperties.get("scroll_key_right", String.valueOf(32)));
        scrollKeyUp = Integer.valueOf(orderedProperties.get("scroll_key_up", String.valueOf(51)));
        scrollKeyDown = Integer.valueOf(orderedProperties.get("scroll_key_down", String.valueOf(47)));
        UserConfig.squadSelectKeys[0] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[0], String.valueOf(8)));
        UserConfig.squadSelectKeys[1] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[1], String.valueOf(9)));
        UserConfig.squadSelectKeys[2] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[2], String.valueOf(10)));
        UserConfig.squadSelectKeys[3] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[3], String.valueOf(11)));
        UserConfig.squadSelectKeys[4] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[4], String.valueOf(12)));
        UserConfig.squadSelectKeys[5] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[5], String.valueOf(13)));
        UserConfig.squadSelectKeys[6] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[6], String.valueOf(14)));
        UserConfig.squadSelectKeys[7] = Integer.valueOf(orderedProperties.get(squadSelectKeyNames[7], String.valueOf(15)));
        actionKeyStop = Integer.valueOf(orderedProperties.get("action_key_stop", String.valueOf(54)));
        actionKeyRepair = Integer.valueOf(orderedProperties.get("action_key_repair", String.valueOf(52)));
        actionKeyPatrol = Integer.valueOf(orderedProperties.get("action_key_patrol", String.valueOf(31)));
        actionKeyGroup = Integer.valueOf(orderedProperties.get("action_key_group", String.valueOf(45)));
        actionKeyUngroup = Integer.valueOf(orderedProperties.get("action_key_ungroup", String.valueOf(33)));
        actionKeyDeselect = Integer.valueOf(orderedProperties.get("action_key_deselect", String.valueOf(62)));
        displayAi = Boolean.valueOf(orderedProperties.get("display_ai", "false"));
        showTutorialDialog = Boolean.valueOf(orderedProperties.get("show_tutorial_dialog", "true"));
        newsSeenVersion = new Version(orderedProperties.get("news_seen", Version.getUnknown().getValue()));
        playingTime = Long.valueOf(orderedProperties.get("playing_time", "0"));
        statistics = new PlayerStatistics();
        statistics.setDestroyedUnits(Integer.valueOf(orderedProperties.get("playing_stat_units_destroyed", "0")));
        statistics.setLostUnits(Integer.valueOf(orderedProperties.get("playing_stat_units_lost", "0")));
        statistics.setDamageInflicted(Integer.valueOf(orderedProperties.get("playing_stat_damage_inflicted", "0")));
        statistics.setDamageReceived(Integer.valueOf(orderedProperties.get("playing_stat_damage_received", "0")));
        statistics.setBasesCaptured(Integer.valueOf(orderedProperties.get("playing_bases_captured", "0")));
        statistics.setBasesLost(Integer.valueOf(orderedProperties.get("playing_bases_lost", "0")));
        fullScreen = false;
    }

    /**
     * Serializes the current static fields back into an {@link OrderedProperties} and writes it to
     * {@code user.config}, preserving key order. Called by every {@code set*} once a value actually
     * changes, so the file always reflects the live configuration.
     */
    private static void saveToProperties() {
        OrderedProperties orderedProperties = new OrderedProperties();
        orderedProperties.put("locale_language", language != null ? language.getCode() : "");
        orderedProperties.put("full_screen", String.valueOf(fullScreen));
        orderedProperties.put("volume_audio", String.valueOf(audioVolume));
        orderedProperties.put("volume_music", String.valueOf(musicVolume));
        orderedProperties.put("world_speed_factor", String.valueOf(worldSpeedFactor));
        orderedProperties.put("render_details", String.valueOf(renderDetails));
        orderedProperties.put("multiplayer_port", String.valueOf(multiplayerPort));
        orderedProperties.put("multiplayer_host", multiplayerHost == null ? "" : multiplayerHost);
        orderedProperties.put("multiplayer_require_token", String.valueOf(multiplayerRequireToken));
        orderedProperties.put("multiplayer_backend_url", multiplayerBackendUrl == null ? "" : multiplayerBackendUrl);
        orderedProperties.put("multiplayer_backend_secret", multiplayerBackendSecret == null ? "" : multiplayerBackendSecret);
        orderedProperties.put("multiplayer_match_host", multiplayerMatchHost == null ? "" : multiplayerMatchHost);
        orderedProperties.put("multiplayer_match_port", String.valueOf(multiplayerMatchPort));
        // 登录态与进场令牌同样回写。理由: saveToProperties 会把**全部**键写回文件, 若这两项
        // 不参与回写, 玩家在设置界面改任何一项都会把启动器写好的凭证从文件里抹掉。
        // 二者只落在这个仓库之外的 user.config 里, 不进版本库。
        orderedProperties.put("multiplayer_jwt", multiplayerJwt == null ? "" : multiplayerJwt);
        orderedProperties.put("multiplayer_session_token", multiplayerSessionToken == null ? "" : multiplayerSessionToken);
        orderedProperties.put("multiplayer_skip_login", String.valueOf(multiplayerSkipLogin));
        orderedProperties.put("multiplayer_typing", String.valueOf(multiplayerTyping));
        orderedProperties.put("touch_scroll", String.valueOf(touchScroll));
        orderedProperties.put("mouse_control", String.valueOf(mouseControl));
        orderedProperties.put("scroll_speed", String.valueOf(scrollSpeed));
        orderedProperties.put("scroll_key_left", String.valueOf(scrollKeyLeft));
        orderedProperties.put("scroll_key_right", String.valueOf(scrollKeyRight));
        orderedProperties.put("scroll_key_up", String.valueOf(scrollKeyUp));
        orderedProperties.put("scroll_key_down", String.valueOf(scrollKeyDown));
        int n = 0;
        while (n < squadSelectKeyNames.length) {
            orderedProperties.put(squadSelectKeyNames[n], String.valueOf(squadSelectKeys[n]));
            ++n;
        }
        orderedProperties.put("action_key_stop", String.valueOf(actionKeyStop));
        orderedProperties.put("action_key_repair", String.valueOf(actionKeyRepair));
        orderedProperties.put("action_key_patrol", String.valueOf(actionKeyPatrol));
        orderedProperties.put("action_key_group", String.valueOf(actionKeyGroup));
        orderedProperties.put("action_key_ungroup", String.valueOf(actionKeyUngroup));
        orderedProperties.put("action_key_deselect", String.valueOf(actionKeyDeselect));
        orderedProperties.put("display_ai", String.valueOf(displayAi));
        orderedProperties.put("show_tutorial_dialog", String.valueOf(showTutorialDialog));
        orderedProperties.put("news_seen", newsSeenVersion.getValue());
        orderedProperties.put("playing_time", String.valueOf(playingTime));
        orderedProperties.put("playing_stat_units_destroyed", String.valueOf(statistics.getDestroyedUnits()));
        orderedProperties.put("playing_stat_units_lost", String.valueOf(statistics.getLostUnits()));
        orderedProperties.put("playing_stat_damage_inflicted", String.valueOf(statistics.getDamageInflicted()));
        orderedProperties.put("playing_stat_damage_received", String.valueOf(statistics.getDamageReceived()));
        orderedProperties.put("playing_bases_captured", String.valueOf(statistics.getBasesCaptured()));
        orderedProperties.put("playing_bases_lost", String.valueOf(statistics.getBasesLost()));
        try {
            userConfigFile.getFileHandle().writeString(OrderedProperties.serialize(orderedProperties), false);
        }
        catch (Exception exception) {
            OsfLog.info("Cannot save (" + userConfigFile + "): " + exception);
            OsfLog.logException(exception);
        }
    }

    public static Language getLanguage() {
        return language;
    }

    public static void setLanguage(Language language) {
        UserConfig.language = language;
        UserConfig.saveToProperties();
    }

    public static boolean isFullScreen() {
        return fullScreen;
    }

    public static void setFullScreen(boolean bl) {
        fullScreen = bl;
        UserConfig.saveToProperties();
    }

    public static float getAudioVolume() {
        return audioVolume;
    }

    public static void setAudioVolume(float f0) {
        audioVolume = f0;
        UserConfig.saveToProperties();
    }

    public static float getMusicVolume() {
        return musicVolume;
    }

    public static void setMusicVolume(float f0) {
        musicVolume = f0;
        UserConfig.saveToProperties();
    }

    public static float getWorldSpeedFactor() {
        return worldSpeedFactor;
    }

    public static void setWorldSpeedFactor(float f0) {
        worldSpeedFactor = f0;
        UserConfig.saveToProperties();
    }

    public static boolean isRenderDetails() {
        return renderDetails;
    }

    public static void setRenderDetails(boolean bl) {
        renderDetails = bl;
        UserConfig.saveToProperties();
    }

    public static int getMultiplayerPort() {
        return multiplayerPort;
    }

    public static void setMultiplayerPort(int i0) {
        multiplayerPort = i0;
    }

    /**
     * 直连的对局服务器地址 (形如 "192.168.1.10" 或 "10.0.0.5:30000")。
     *
     * 空串表示不使用直连, 加入流程仍走中央匹配列表。设置后大厅会优先连这个地址,
     * 端口缺省时用 {@link #getMultiplayerPort()}。这是自建房/局域网对局在没有中央
     * 匹配服务时也能开局的唯一入口。
     */
    public static String getMultiplayerHost() {
        return multiplayerHost == null ? "" : multiplayerHost;
    }

    public static void setMultiplayerHost(String host) {
        multiplayerHost = host == null ? "" : host.trim();
        UserConfig.saveToProperties();
    }

    /**
     * 自建房是否要求入场令牌。
     *
     * 默认 **false**, 也就是开放模式: 局域网/直连地址来的玩家不需要令牌就能进。
     * 原因是目前没有登录门 —— 令牌的签发方只能是房主本人, 若强制要求令牌, 同局
     * 第二个人就拿不到令牌而无法进场, 自建房等于只能单人玩。
     *
     * 置 true 后服务端进入签名模式: 既校验入场令牌, 也校验指令归属, 房主需用
     * {@code MultiplayerGameMode.issueGuestToken} 把令牌分发给每位玩家。
     */
    public static boolean isMultiplayerRequireToken() {
        return multiplayerRequireToken;
    }

    public static void setMultiplayerRequireToken(boolean require) {
        multiplayerRequireToken = require;
        UserConfig.saveToProperties();
    }

    /** 控制面中心服务地址; 空串表示未配置 (此时所有记账调用都是 no-op)。 */
    public static String getMultiplayerBackendUrl() {
        return multiplayerBackendUrl == null ? "" : multiplayerBackendUrl;
    }

    public static void setMultiplayerBackendUrl(String url) {
        multiplayerBackendUrl = url == null ? "" : url.trim();
        UserConfig.saveToProperties();
    }

    /** 控制面内部签名密钥; 与中心服务约定一致, 空串表示不签名。 */
    public static String getMultiplayerBackendSecret() {
        return multiplayerBackendSecret == null ? "" : multiplayerBackendSecret;
    }

    public static void setMultiplayerBackendSecret(String secret) {
        multiplayerBackendSecret = secret == null ? "" : secret.trim();
        UserConfig.saveToProperties();
    }

    /**
     * 大厅目录 (原版 2399 协议) 的主机名。
     *
     * 空串 = 使用原版硬编码域名 {@code match.operationstormfront.com}。该域名已停运,
     * 所以想连自建/私有后端时在此填其主机名 (或 IP)。设成 {@code "149.88.81.209"} 这类
     * 字面量即可, 端口见 {@link #getMultiplayerMatchPort()}。
     */
    public static String getMultiplayerMatchHost() {
        return multiplayerMatchHost == null ? "" : multiplayerMatchHost;
    }

    public static void setMultiplayerMatchHost(String host) {
        multiplayerMatchHost = host == null ? "" : host.trim();
        UserConfig.saveToProperties();
    }

    /** 大厅目录端口; 默认 2399 (原版协议端口, 服务端 lobby-server.js 在此监听)。 */
    public static int getMultiplayerMatchPort() {
        return multiplayerMatchPort;
    }

    public static void setMultiplayerMatchPort(int port) {
        multiplayerMatchPort = port;
        UserConfig.saveToProperties();
    }

    /** 控制面 JWT 登录态; 空串表示未登录, 控制面调用会被 401 拒绝。 */
    public static String getMultiplayerJwt() {
        return multiplayerJwt == null ? "" : multiplayerJwt;
    }

    public static void setMultiplayerJwt(String jwt) {
        multiplayerJwt = jwt == null ? "" : jwt.trim();
    }

    /**
     * 进场令牌 (gameToken)。
     *
     * 服务端用它确认进场者身份, 通过玩家名字段的 {@code "显示名\\u0001令牌"} 后缀传递。
     * 正常流程是启动器登录后调 {@code GET /api/cloud-room/session-token} 取得并写进此处;
     * 自建房/离线对局可以留空。
     */
    public static String getMultiplayerSessionToken() {
        return multiplayerSessionToken == null ? "" : multiplayerSessionToken;
    }

    public static void setMultiplayerSessionToken(String token) {
        multiplayerSessionToken = token == null ? "" : token.trim();
    }

    /**
     * 是否跳过启动时的登录门提示。
     *
     * 配了控制面地址时, 冷启动会先显示登录门 (可登录, 也可「离线进入」)。玩家勾选「不再提示」
     * 后本项为 true, 之后冷启动直接进主菜单 —— 单人/自建房玩家不该被账号挡住。
     * 需要登录时仍可从设置界面进入登录门。
     */
    public static boolean isMultiplayerSkipLogin() {
        return multiplayerSkipLogin;
    }

    public static void setMultiplayerSkipLogin(boolean skip) {
        multiplayerSkipLogin = skip;
        UserConfig.saveToProperties();
    }

    /**
     * 是否启用聊天「输入中」指示 (opcode 10)。
     *
     * 默认 true。只有连接**未打补丁**的战局服务端时才需要关掉: 那种服务端的读循环
     * 遇到未知 opcode 会立即断开连接, 而本扩展会在 LOADED 之后立刻发一条能力声明,
     * 于是表现为「一进对局就被踢」。关掉后一条相关帧都不会发出, 行为与补丁前完全一致。
     *
     * 反向的兼容 (旧客户端连新服务端) 由服务端的按连接能力协商自动处理, 无需配置。
     */
    public static boolean isMultiplayerTypingEnabled() {
        return multiplayerTyping;
    }

    public static void setMultiplayerTypingEnabled(boolean enabled) {
        multiplayerTyping = enabled;
        UserConfig.saveToProperties();
    }

    public static boolean isTouchScroll() {
        return touchScroll;
    }

    public static void setTouchScroll(boolean bl) {
        touchScroll = bl;
        UserConfig.saveToProperties();
    }

    public static boolean isMouseControl() {
        return mouseControl;
    }

    public static void setMouseControl(boolean bl) {
        mouseControl = bl;
    }

    public static int getScrollSpeed() {
        return scrollSpeed;
    }

    public static void setScrollSpeed(int i0) {
        scrollSpeed = i0;
        UserConfig.saveToProperties();
    }

    public static int getScrollKeyLeft() {
        return scrollKeyLeft;
    }

    public static void setScrollKeyLeft(int i0) {
        scrollKeyLeft = i0;
        UserConfig.saveToProperties();
    }

    public static int getScrollKeyRight() {
        return scrollKeyRight;
    }

    public static void setScrollKeyRight(int i0) {
        scrollKeyRight = i0;
        UserConfig.saveToProperties();
    }

    public static int getScrollKeyUp() {
        return scrollKeyUp;
    }

    public static void setScrollKeyUp(int i0) {
        scrollKeyUp = i0;
        UserConfig.saveToProperties();
    }

    public static int getScrollKeyDown() {
        return scrollKeyDown;
    }

    public static void setScrollKeyDown(int i0) {
        scrollKeyDown = i0;
        UserConfig.saveToProperties();
    }

    public static int[] getSquadSelectKeys() {
        return squadSelectKeys;
    }

    public static int getActionKeyStop() {
        return actionKeyStop;
    }

    public static void setActionKeyStop(int i0) {
        actionKeyStop = i0;
    }

    public static int getActionKeyRepair() {
        return actionKeyRepair;
    }

    public static void setActionKeyRepair(int i0) {
        actionKeyRepair = i0;
    }

    public static int getActionKeyPatrol() {
        return actionKeyPatrol;
    }

    public static void setActionKeyPatrol(int i0) {
        actionKeyPatrol = i0;
    }

    public static int getActionKeyGroup() {
        return actionKeyGroup;
    }

    public static void setActionKeyGroup(int i0) {
        actionKeyGroup = i0;
    }

    public static int getActionKeyUngroup() {
        return actionKeyUngroup;
    }

    public static void setActionKeyUngroup(int i0) {
        actionKeyUngroup = i0;
    }

    public static int getActionKeyDeselect() {
        return actionKeyDeselect;
    }

    public static boolean isDisplayAi() {
        return displayAi;
    }

    public static void setDisplayAi(boolean bl) {
        displayAi = bl;
        UserConfig.saveToProperties();
    }

    public static boolean isShowTutorialDialog() {
        return showTutorialDialog;
    }

    public static void setShowTutorialDialog(boolean bl) {
        showTutorialDialog = bl;
        UserConfig.saveToProperties();
    }

    public static Version getNewsSeenVersion() {
        return newsSeenVersion;
    }

    public static void setNewsSeenVersion(Version version) {
        newsSeenVersion = version;
        UserConfig.saveToProperties();
    }

    public static long getPlayingTime() {
        return playingTime;
    }

    public static void setPlayingTime(long l0) {
        playingTime = l0;
        UserConfig.saveToProperties();
    }

    public static PlayerStatistics getStatistics() {
        return statistics;
    }

    public static void setStatistics(PlayerStatistics playerStatistics) {
        statistics = playerStatistics;
        UserConfig.saveToProperties();
    }
}

