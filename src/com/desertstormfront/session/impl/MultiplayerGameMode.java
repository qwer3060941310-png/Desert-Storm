/*
 * 多人会话模式: 纯客户端形态的 StartableSessionMode。
 *
 * == 架构变更 ==
 * 旧形态: 房主客户端进程既跑战斗模拟又给其他人转发数据 (GameServer 内嵌)。
 * 新形态: 权威模拟在独立服务端 (D:\desertstormfront\game-server), 本进程
 *         只是一名玩家。因此:
 *   - 不再有 hostGame / getServer: 客户端不监听端口, 也不建世界。
 *   - 世界由服务端下发 (权威快照), 客户端无权决定地图与规则。
 *   - 加入路径 = 选址 (ServerLocator) + 连接 + 等快照。
 *
 * == 保留的部分 ==
 *   - 「上次房间」本地缓存: 支撑续局入口, 复用既有 MatchCodec, 不新增存档格式。
 *   - 胜负文案: 裁决仍在服务端, 这里只负责呈现。
 */
package com.desertstormfront.session.impl;

import com.badlogic.gdx.files.FileHandle;
import com.desertstormfront.game.World;
import com.desertstormfront.game.player.Controller;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.config.UserConfig;
import com.desertstormfront.game.player.PlayerStatistics;
import com.desertstormfront.net.transport.AdminChannelClient;
import com.desertstormfront.net.transport.LocalGameServer;
import com.desertstormfront.net.transport.ServerLocator;
import com.desertstormfront.net.auth.AuthSession;
import com.desertstormfront.net.match.BackendClient;
import com.desertstormfront.net.token.GameToken;
import com.desertstormfront.session.SaveGameStore;
import com.desertstormfront.session.StartableSessionMode;
import com.desertstormfront.session.client.GameClient;
import com.noblemaster.lib.i18n.Messages;
import com.noblemaster.lib.io.GameFile;
import com.noblemaster.lib.io.stream.DataReader;
import com.noblemaster.lib.io.stream.DataWriter;
import com.noblemaster.lib.io.stream.impl.StreamDataReader;
import com.noblemaster.lib.io.stream.impl.StreamDataWriter;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.MatchCodec;
import com.noblemaster.lib.net.match.MatchRecord;
import java.io.File;
import java.io.IOException;
import java.util.UUID;

public strictfp final class MultiplayerGameMode
implements StartableSessionMode {
    private GameFile gameFile;
    private SaveGameStore saveStore;
    private MatchRecord matchRecord;
    private GameClient client;
    private String token;
    /** 自建房时持有的服务端启动器; 离开对局时必须 stop, 否则进程会一直占端口。 */
    private LocalGameServer localServer;
    /** 自建房时本局的令牌密钥; 同时用于签发宾客令牌与管控通道签名。 */
    private String localSecret;
    /** 最近一次加入的目标地址; 管控通道(踢人/关局)要连回同一个地址。 */
    private ServerLocator.Result lastTarget;
    /** 入场令牌有效期: 与服务端 --max-duration 同量级, 覆盖一整局。 */
    private static final long TOKEN_TTL_MS = 7200000L;

    public MultiplayerGameMode(GameFile gameFile, SaveGameStore saveStore) {
        this.gameFile = gameFile;
        this.saveStore = saveStore;
        this.loadMatchRecord();
    }

    public GameClient getClient() {
        return this.client;
    }

    /** 上次加入的房间 (续局用); 从未加入过则为 null。 */
    public MatchRecord getMatchRecord() {
        return this.matchRecord;
    }

    // ==================== 加入 ====================

    /**
     * 加入一个已选定的目标地址 (外部入口: 先结束上一局, 再连接)。
     *
     * @throws IOException 连不上, 或连上但拿不到权威世界快照
     */
    public void joinGame(ServerLocator.Result target, String playerName) throws IOException {
        this.disconnect();
        this.joinGameInternal(target, playerName);
    }

    /**
     * 真正建连的那一段。
     *
     * 与 {@link #joinGame} 分开是因为自建房必须「先起服务端、备好本局令牌, 再连」:
     * 若走 joinGame, 它开头的 disconnect() 会把刚备好的本局令牌清掉。
     */
    private void joinGameInternal(ServerLocator.Result target, String playerName) throws IOException {
        this.ensureEntryToken();
        GameClient c = new GameClient();
        // 「输入中」扩展是唯一的决策点: GameClient 只管照做, 不读配置 (它跑在收发线程上,
        // 也不该依赖 UserConfig 的静态初始化)。默认开, 只有连未打补丁的服务端时才关。
        c.setTypingEnabled(UserConfig.isMultiplayerTypingEnabled());
        c.start(target, playerName, this.token);
        this.client = c;
        this.lastTarget = target;
        OsfLog.info("Multiplayer: joined " + target);
    }

    /**
     * 解析本局的进场令牌, 优先级自高到低:
     *
     * <ol>
     *   <li>{@code this.token} 已非空: 自建房为本局本地签发的那张。它绑定本局 secret,
     *       换掉它会导致服务端验签失败, 因此最高优先。</li>
     *   <li>{@code multiplayer_session_token}: 启动器登录后写好, 或本会话已从
     *       {@code GET /api/cloud-room/session-token} 取过一次并缓存到配置。</li>
     *   <li>控制面已配置且有 JWT: 现取一张会话令牌。</li>
     *   <li>都没有 → 空串, 服务端须处于开放模式 (自建房/离线对局的默认态)。</li>
     * </ol>
     *
     * <p>令牌最终由 {@code GameClient} 拼进玩家名字段 ({@code 显示名\u0001令牌}) 发给
     * 战局进程, 服务端在那里拆开并验签。
     */
    public void ensureEntryToken() {
        if (this.token != null && !this.token.isEmpty()) {
            return;
        }
        // 登录门写下的会话是权威来源: 它带着刚取的进场令牌, 且会随刷新而变。
        try {
            AuthSession session = AuthSession.load();
            if (session.getGameToken() != null && !session.getGameToken().isEmpty()) {
                this.token = session.getGameToken();
                return;
            }
        }
        catch (Throwable e) {
            OsfLog.info("Multiplayer: auth session unavailable, falling back to config token: " + e);
        }
        String configured = UserConfig.getMultiplayerSessionToken();
        if (configured != null && !configured.isEmpty()) {
            this.token = configured;
            return;
        }
        // 云端模式: 控制面已配置且有登录态时, 现取一张会话令牌。取不到就留空继续 ——
        // 大厅浏览与直连自建房都不依赖它, 不该因为令牌失败就拦住玩家进对局。
        BackendClient backend = GameConfig.getBackendClient();
        if (backend.isConfigured() && backend.hasLogin()) {
            String fetched = backend.fetchSessionToken();
            if (fetched != null) {
                this.token = fetched;
                UserConfig.setMultiplayerSessionToken(fetched);
                OsfLog.info("Multiplayer: fetched cloud session token");
            }
            else {
                OsfLog.info("Multiplayer: session token unavailable (degraded=" + backend.isDegraded() + ")");
            }
        }
    }

    /**
     * 加入房间列表中的某个房间: 先选址再连接。
     *
     * @param locator 平台选址器 (PC 多源 / APP 仅外网)
     */
    public void joinGame(MatchRecord room, ServerLocator locator, String playerName) throws IOException {
        if (locator == null) {
            throw new IOException("No server locator available for this platform");
        }
        ServerLocator.Result target = locator.resolve(room, locator.externalAddress());
        if (target == null || !target.isUsable()) {
            throw new IOException("No usable address for this room");
        }
        this.matchRecord = room;
        this.joinGame(target, playerName);
        this.saveMatchRecord();
    }

    /** 供大厅在加入前预判地址是否可用 (不改状态)。 */
    public static ServerLocator.Result preview(MatchRecord room, ServerLocator locator) {
        if (locator == null || room == null) {
            return null;
        }
        return locator.resolve(room, locator.externalAddress());
    }

    /**
     * 本地开一局: 构建权威世界 -> 拉起本地服务端 -> 连上去。
     *
     * 纯客户端架构下客户端无权决定世界, 但**自建房**时世界由房主选好再交给服务端,
     * 因此顺序是: 序列化世界落盘 (服务端只接受序列化世界), 拉起进程指向该文件,
     * 再以普通客户端身份连入。房主在这个模式下仍然不跑权威模拟, 只是进程的主人。
     *
     * @param server     平台提供的服务端启动器 (手机端为 null)
     * @param mapSize    地图边长
     * @param humanSlots 真人席位数; 服务端要等全部真人就绪才开战
     * @param port       监听端口, 0 表示由系统分配
     */
    public void hostLocalGame(LocalGameServer server, int mapSize, int humanSlots, int port) throws Exception {
        if (server == null || !server.isSupported()) {
            throw new IOException("Hosting a local server is not supported on this platform");
        }
        this.stopLocalServer();
        File worldFile = new File(System.getProperty("java.io.tmpdir"),
                "osf-host-world-" + System.currentTimeMillis() + ".dat");
        int bytes = LocalServerWorld.buildAndSerialize(worldFile, mapSize, humanSlots);
        OsfLog.info("Multiplayer: host world serialized, bytes=" + bytes);
        // 自建房的入场策略由配置决定 (默认开放模式):
        //
        // 开放模式 (multiplayer_require_token=false, 默认): 服务端不校验令牌, 局域网内
        //   任何拿到直连地址的人都能进。这是目前唯一能让「朋友用地址直接加入」的形态 ——
        //   因为还没有登录门, 令牌的签发方只能是房主本人, 强制要求令牌会让第二个人拿不
        //   到令牌而无法进场, 自建房等于只能单人玩。
        // 签名模式 (multiplayer_require_token=true): 服务端加 --token-secret, 既校验入场
        //   令牌也校验指令归属, 房主需用 issueGuestToken 把令牌分发给每位玩家。适合
        //   「不想让同网段陌生人进来」的对局。
        String hostUid = System.getProperty("user.name");
        String secret = null;
        String hostToken = null;
        if (UserConfig.isMultiplayerRequireToken()) {
            secret = newSecret();
            hostToken = GameToken.issue(secret, null, hostUid, -1, -1, TOKEN_TTL_MS);
        }
        ServerLocator.Result target = server.launch(worldFile, humanSlots, port, secret);
        this.localSecret = secret;
        // 令牌与本局密钥都必须在建连之前写好: 建连时要用它拼玩家名进场。走
        // joinGameInternal 而不是 joinGame, 因为 joinGame 开头的 disconnect() 会清掉它们。
        this.token = hostToken;
        this.joinGameInternal(target, hostUid);
        // localServer 必须在建连之后记录: disconnect() 会把它停掉。
        this.localServer = server;
    }

    /**
     * 云端开一局 (纯云端架构下的「Host a Game」): 上传世界 -> 后端拉起战局 -> 直连进去。
     *
     * <p>这是服务端 {@code POST /api/cloud-room} 期望的形态。客户端**不监听端口、不承担
     * 计算**, 只把在遭遇战设置里配好的整个世界按原版格式序列化后交上去; 由后端进程池
     * 拉起 {@code game-server.jar} 并回填直连地址 (服务端 src/services/cloud-room-service.js)。
     *
     * <p>上传整份世界而不是只报地图名, 是为了让自定义地图与全部规则改动 (资源、时限、
     * 视野、可造单位等) 都能原样在云端生效。
     *
     * @param world    房主配置好的世界 (由遭遇战设置界面构建)
     * @param roomName 房间名; 为空时用地图名兜底
     * @param mapLabel 地图标签, 仅用于房间列表显示
     * @throws IOException 后端不可达、未登录或拒绝了建房请求
     */
    public void hostCloudGame(World world, String roomName, String mapLabel) throws IOException {
        BackendClient backend = GameConfig.getBackendClient();
        if (!backend.isConfigured()) {
            throw new IOException("Cloud backend is not configured (multiplayer_backend_url is empty)");
        }
        if (!backend.hasLogin()) {
            throw new IOException("Not signed in to the cloud backend (multiplayer_jwt is empty)");
        }
        String base64 = CloudRoomWorld.serializeToBase64(world);
        OsfLog.info("Multiplayer: cloud world serialized, base64 chars=" + base64.length());
        String response = backend.createRoom(
                roomName == null || roomName.isEmpty() ? (mapLabel == null ? "skirmish" : mapLabel) : roomName,
                mapLabel, countHumanSlots(world), 0, null, base64, null);
        if (response == null) {
            throw new IOException(backend.isDegraded()
                    ? "Cloud backend unreachable"
                    : "Cloud backend rejected the room request");
        }
        ServerLocator.Result target = readCloudTarget(response);
        if (target == null) {
            throw new IOException("Cloud backend did not return a usable game address");
        }
        this.matchRecord = null;
        this.saveMatchRecord();
        // 云端战局的入场令牌由后端签发 (会话令牌), 不绑定本局。
        this.joinGame(target, System.getProperty("user.name"));
    }

    /**
     * 从建房响应里取出云端战局的直连地址。
     *
     * <p>房间地址是后端进程池分配出来的 {host, port}, 不是客户端能推导出来的, 因此只能
     * 从响应读。两个字段缺一不可 —— 只有 host 没有 port 时连过去必然失败。
     */
    private static ServerLocator.Result readCloudTarget(String response) {
        String host = BackendClient.readStringField(response, "host");
        int port = BackendClient.readIntField(response, "port");
        if (host == null || host.isEmpty() || port <= 0) {
            return null;
        }
        // 云端战局是跨网可达的公共入口, 一律按外网地址对待。
        return new ServerLocator.Result(host, port, ServerLocator.Mode.CLOUD);
    }

    /** 统计世界里被标记为真人控制的席位; 服务端等全部真人就绪才开战。 */
    private static int countHumanSlots(World world) {
        int n = 0;
        for (int i = 0; i < world.getPlayers().size(); ++i) {
            if (((Player)world.getPlayers().get(i)).getController() == Controller.Human) {
                ++n;
            }
        }
        return Math.max(2, n);
    }

    /** 生成本局令牌密钥。自建房一次性使用, 换局即失效。 */
    private static String newSecret() {
        return UUID.randomUUID().toString() + UUID.randomUUID().toString();
    }

    /**
     * 为本局某位玩家签发入场令牌 (自建房房主分发给宾客时用)。
     *
     * @return 令牌; 未自建房 (没有本局密钥) 时返回 null, 调用方应改为让对方用
     *         直连地址加入开放模式的对局
     */
    public String issueGuestToken(String uid, int team, int slot) {
        if (this.localSecret == null || this.localSecret.isEmpty() || uid == null) {
            return null;
        }
        return GameToken.issue(this.localSecret, null, uid, team, slot, TOKEN_TTL_MS);
    }

    /** 本次对局连接的服务器地址; 未连接时返回 null。 */
    public String getServerAddress() {
        return this.lastTarget == null ? null : this.lastTarget.address;
    }

    /** 本次对局连接的服务器端口; 未连接时返回 0。 */
    public int getServerPort() {
        return this.lastTarget == null ? 0 : this.lastTarget.port;
    }

    /** 本局的管理通道客户端 (房主用); 未自建房时返回 null。 */
    public AdminChannelClient getAdminChannel() {
        return this.localSecret == null || this.localSecret.isEmpty()
                ? null : new AdminChannelClient(this.localSecret);
    }


    /** 停止自己拉起的服务端; 未自建房时为空操作。避免留下占端口的孤儿进程。 */
    public void stopLocalServer() {
        if (this.localServer != null) {
            this.localServer.stop();
            this.localServer = null;
        }
    }

    // ==================== StartableSessionMode ====================

    /**
     * 多人局的世界由服务端决定, 客户端无权在此新建对局。
     *
     * 保留抛出而非静默忽略: 若仍有人从「创建房间」入口走到这里, 应当立刻得到
     * 明确失败并被送回大厅, 而不是进入一个没有权威来源的假对局。
     */
    @Override
    public void startSession(World world) {
        throw new RuntimeException("Multiplayer now runs on a dedicated server; join a room instead of starting one.");
    }

    /**
     * 续局需要选址器才能连回上次房间, 因此由大厅显式调用 joinGame。
     * 不是 SessionMode 的契约方法, 故不加 @Override。
     */
    public void startFromSave() {
        throw new RuntimeException("Resume requires a server locator; call joinGame(room, locator, name).");
    }

    @Override
    public void clearSaves() {
        this.saveStore.deleteSavedWorld();
        this.matchRecord = null;
        this.saveMatchRecord();
    }

    @Override
    public boolean hasSavedGame() {
        return this.matchRecord != null;
    }

    @Override
    public World loadWorld() {
        return this.client == null ? null : this.client.getWorld();
    }

    /** 世界由服务端持有, 客户端不落盘世界存档。 */
    @Override
    public void saveWorld(World world) {
        // 刻意为空: 权威世界在服务端, 客户端落盘会产生与权威分叉的副本
    }

    @Override
    public void restoreStartWorld() {
        throw new RuntimeException("Internal error. User needs to be redirected to lobby.");
    }

    @Override
    public String getVictoryMessage(PlayerStatistics playerStatistics) {
        this.clearSaves();
        return Messages.get("MultiplayerSuccessETC[i18n]: You have successfully defeated your opponents. Good luck with your future endeavors!");
    }

    @Override
    public String getDefeatMessage(PlayerStatistics playerStatistics) {
        this.clearSaves();
        return Messages.get("MultiplayerFailureETC[i18n]: You have been defeated by a better skilled opponent!");
    }

    /** 断开并释放连接。 */
    public void disconnect() {
        if (this.client != null) {
            this.client.disconnect();
            this.client = null;
        }
        this.stopLocalServer();
        // 自建房的令牌绑定本局 secret, 换局后必然失效; 不清掉的话, 下一局进云端房间
        // 会带着这张过期令牌, 被战局进程验签拒掉。云端会话令牌不受影响 —— 它存在
        // UserConfig 里, 由 ensureEntryToken 重新取用。
        if (this.localSecret != null) {
            this.token = null;
            this.localSecret = null;
        }
    }

    /**
     * 设置入场令牌。
     *
     * 正常流程不需要外部调用: {@link #ensureEntryToken} 会自己从配置或后端取。
     * 这里保留给登录门在启动前显式注入的用法。
     */
    public void setToken(String token) {
        this.token = token;
    }

    // ==================== 上次房间缓存 ====================

    /**
     * 读回上次加入的房间。沿用原有存档格式 (int 版本号 + MatchCodec), 不新增格式。
     * 读失败按「没有上次房间」处理, 不阻断启动。
     */
    private void loadMatchRecord() {
        DataReader dataReader = null;
        try {
            FileHandle fileHandle = this.gameFile.getFileHandle();
            if (!fileHandle.exists()) {
                this.matchRecord = null;
                return;
            }
            dataReader = new StreamDataReader(fileHandle.read());
            dataReader.readInt();
            this.matchRecord = MatchCodec.read(dataReader);
        }
        catch (Exception exception) {
            OsfLog.error("Error loading from file: " + exception);
            OsfLog.logException(exception);
            this.matchRecord = null;
        }
        finally {
            if (dataReader != null) {
                dataReader.close();
            }
        }
    }

    /** 保存上次加入的房间; 失败只记日志, 不影响当前对局。 */
    private void saveMatchRecord() {
        DataWriter dataWriter = null;
        try {
            FileHandle fileHandle = this.gameFile.getFileHandle();
            dataWriter = new StreamDataWriter(fileHandle.write(false));
            dataWriter.writeInt(1);
            MatchCodec.write(dataWriter, this.matchRecord);
        }
        catch (Exception exception) {
            OsfLog.error("Error saving to file: " + exception);
            OsfLog.logException(exception);
        }
        finally {
            if (dataWriter != null) {
                dataWriter.close();
            }
        }
    }
}
