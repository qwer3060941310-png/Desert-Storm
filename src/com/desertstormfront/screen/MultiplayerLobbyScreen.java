/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.desertstormfront.config.GameConfig;
import com.desertstormfront.config.UserConfig;
import com.desertstormfront.net.match.BackendClient;
import com.desertstormfront.net.transport.LocalGameServer;
import com.desertstormfront.net.transport.ServerLocator;
import com.desertstormfront.screen.BaseMenuScreen;
import com.desertstormfront.screen.BaseScreen;
import com.desertstormfront.screen.LoadGameScreen;
import com.desertstormfront.screen.MainMenuScreen;
import com.desertstormfront.session.impl.MultiplayerGameMode;
import com.desertstormfront.ui.Align;
import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.ButtonStyle;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.NinePatchImage;
import com.desertstormfront.ui.ScrollPane;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.ui.hud.GuiAssets;
import com.noblemaster.lib.data.Language;
import com.noblemaster.lib.i18n.Messages;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.net.match.MatchList;
import com.noblemaster.lib.net.match.MatchRecord;
import java.util.ArrayList;
import java.util.List;

public final class MultiplayerLobbyScreen
extends BaseMenuScreen
implements Runnable {
    /** 本地自建房的默认地图边长与真人席位数。 */
    private static final int LOCAL_HOST_MAP_SIZE = 48;
    private static final int LOCAL_HOST_SLOTS = 2;
    private String initialMessage;
    private NinePatchImage backgroundImage;
    private ScrollPane scrollPane;
    private Container contentContainer;
    private List lobbyButtons;
    private List lobbyLabels;
    private List lobbyDetailLabels;
    private Label statusLabel;
    private String externalAddress;
    private Object lock;
    private boolean hasScanned;
    private MatchList matchList;
    private Thread scanThread;

    public MultiplayerLobbyScreen() {
        this((String)null);
    }

    public MultiplayerLobbyScreen(Exception exception) {
        this(exception.getMessage());
    }

    public MultiplayerLobbyScreen(String string) {
        this.initialMessage = string;
    }

    public MultiplayerLobbyScreen(BaseMenuScreen baseMenuScreen) {
        super(baseMenuScreen);
    }

    @Override
    protected boolean isBackEnabled(Container container) {
        String[] stringArray;
        Object object;
        this.backgroundImage = new NinePatchImage(GuiAssets.getBackgroundNinePatch());
        container.addChild(this.backgroundImage);
        this.scrollPane = new ScrollPane(GuiAssets.getScrollBarStyle());
        container.addChild(this.scrollPane);
        this.contentContainer = new Container();
        this.scrollPane.setContent(this.contentContainer);
        this.lobbyButtons = new ArrayList();
        this.lobbyLabels = new ArrayList();
        this.lobbyDetailLabels = new ArrayList();
        int[] nArray = new int[4];
        nArray[1] = 65;
        nArray[2] = 130;
        nArray[3] = 195;
        ButtonStyle buttonStyle = new ButtonStyle(nArray, new int[]{1036, 1036, 1036, 1036}, 64, 64);
        int[] nArray2 = new int[4];
        nArray2[0] = 772;
        nArray2[1] = 837;
        nArray2[2] = 902;
        int[] nArray3 = new int[4];
        nArray3[0] = 604;
        nArray3[1] = 604;
        nArray3[2] = 604;
        ButtonStyle buttonStyle2 = new ButtonStyle(nArray2, nArray3, 64, 64);
        int n = 0;
        while (n < 64) {
            Button lobbyButton = new Button(n == 0 ? buttonStyle : buttonStyle2);
            lobbyButton.setData(n == 0 ? Integer.valueOf(1) : null);
            lobbyButton.setX(5.0f);
            this.lobbyButtons.add(lobbyButton);
            Label lobbyLabel = this.createLabel(Math.round(lobbyButton.getX() + (float)lobbyButton.getStyle().width + 5.0f), 0);
            this.lobbyLabels.add(lobbyLabel);
            Label label = this.createLabel(Math.round(lobbyButton.getX() + (float)lobbyButton.getStyle().width + 5.0f), 0);
            label.a(-7303024);
            label.setFont(GuiAssets.getFontDokchampa15());
            this.lobbyDetailLabels.add(label);
            this.contentContainer.addChild(lobbyButton);
            this.contentContainer.addChild(lobbyLabel);
            this.contentContainer.addChild(label);
            lobbyButton.setVisible(n == 0);
            lobbyLabel.setVisible(n == 0);
            label.setVisible(n == 0);
            if (n == 0) {
                ((Label)this.lobbyLabels.get(0)).setText(Messages.get("HostAGame[i18n]: Host a Game"));
                // 文案随架构更新: 已配置且已登录云端后端时走「上传世界 → 后端拉起战局」;
                // 否则回退本机自建 (离线/局域网)。两条路径都不再向中央登记房间。
                BackendClient backend = GameConfig.getBackendClient();
                ((Label)this.lobbyDetailLabels.get(0)).setText(backend.isConfigured() && backend.hasLogin()
                        ? Messages.format("GameWillBeHostedAsXGame[i18n]: Game will be hosted as \"Game: {0}\".", System.getProperty("user.name"))
                        : Messages.get("HostingNeedsLocalServer[i18n]: Cloud backend not configured or signed in - hosting will run a server on this computer instead."));
            }
            ++n;
        }
        this.statusLabel = this.createLabel(0, 0, Messages.get("ScanningGames[i18n]: Scanning for Games..."));
        this.statusLabel.setAlign(Align.CENTER);
        this.statusLabel.a(-7303024);
        this.contentContainer.addChild(this.statusLabel);
        this.lock = new Object();
        this.hasScanned = false;
        this.matchList = new MatchList();
        this.scanThread = new Thread(this);
        this.scanThread.start();
        if (this.initialMessage != null) {
            String string = Messages.getFallback("ConnectionMessage[i18n]: Connection Message");
            if (GameConfig.getMultiplayerGameMode().hasSavedGame()) {
                object = String.valueOf(Messages.get(this.initialMessage)) + "\n\n" + Messages.get("ReconnectMultiplayerGameETC[i18n]: Do you want to try to re-connect or re-setup the game?");
                stringArray = new String[]{Messages.get("Resume[i18n]: Resume"), Messages.get("Delete[i18n]: Delete")};
                this.showDialog(1, string, (String)object, stringArray);
            } else {
                object = Messages.get(this.initialMessage);
                stringArray = new String[]{Messages.get("OK[i18n]: OK")};
                this.showDialog(0, string, (String)object, stringArray);
            }
            this.initialMessage = null;
        } else if (GameConfig.getMultiplayerGameMode().hasSavedGame()) {
            String string = Messages.getFallback("ExistingGame[i18n]: Existing Game");
            object = Messages.get("ExistingMultiplayerGameETC[i18n]: You have an existing multiplayer game. Do you want to resume the game?");
            stringArray = new String[]{Messages.get("Resume[i18n]: Resume"), Messages.get("Delete[i18n]: Delete")};
            this.showDialog(1, string, (String)object, stringArray);
        }
        return true;
    }

    /*
     * WARNING - Removed try catching itself - possible behaviour change.
     */
    @Override
    public BaseScreen update() {
        MatchList matchList;
        Object object = this.lock;
        synchronized (object) {
            matchList = this.matchList;
        }
        int n = 0;
        int i3 = 0;
        int i4 = 1;
        while (i4 < this.lobbyButtons.size()) {
            boolean i5 = false;
            while (!i5 && n < matchList.size()) {
                MatchRecord matchRecord = (MatchRecord)matchList.get(n);
                String string = Integer.parseInt(matchRecord.getLabel().substring(0, matchRecord.getLabel().indexOf("|"))) != 4 ? null : (this.externalAddress.equals(matchRecord.getExternalAddress()) ? String.valueOf(Messages.get("LANGameETC[i18n]: LAN Game")) + ": " + matchRecord.getLabel().substring(matchRecord.getLabel().indexOf("|") + 1) : (matchRecord.isPortOpen() ? String.valueOf(Messages.get("InternetGame[i18n]: Internet Game")) + ": " + matchRecord.getLabel().substring(matchRecord.getLabel().indexOf("|") + 1) : null));
                if (string != null) {
                    ((Button)this.lobbyButtons.get(i4)).setVisible(true);
                    ((Button)this.lobbyButtons.get(i4)).setData(matchRecord);
                    ((Label)this.lobbyLabels.get(i4)).setText(matchRecord.getTitle());
                    ((Label)this.lobbyLabels.get(i4)).setVisible(true);
                    ((Label)this.lobbyDetailLabels.get(i4)).setText(string);
                    ((Label)this.lobbyDetailLabels.get(i4)).setVisible(true);
                    ++i3;
                    i5 = true;
                }
                ++n;
            }
            if (!i5) {
                ((Button)this.lobbyButtons.get(i4)).setVisible(false);
                ((Label)this.lobbyLabels.get(i4)).setVisible(false);
                ((Label)this.lobbyDetailLabels.get(i4)).setVisible(false);
            }
            ++i4;
        }
        this.statusLabel.setVisible(i3 == 0);
        if (this.hasScanned) {
            this.statusLabel.setText(Messages.get("NoGamesFoundETC[i18n]: No Games Found - Scanning..."));
        }
        this.layout();
        return super.update();
    }

    /*
     * WARNING - Removed try catching itself - possible behaviour change.
     */
    @Override
    public void run() {
        this.externalAddress = this.getAddressProvider().getExternalAddress();
        Thread thread = Thread.currentThread();
        while (this.scanThread == thread) {
            try {
                MatchList matchList = GameConfig.getMatchMakingClient().listMatches(GameConfig.getProductId());
                Object object = this.lock;
                synchronized (object) {
                    this.matchList = matchList;
                }
                this.hasScanned = true;
            }
            catch (Exception exception) {
                OsfLog.info("Error retrieving matches list: " + exception);
                OsfLog.logException(exception);
            }
            try {
                Thread.sleep(5000L);
            }
            catch (InterruptedException interruptedException) {}
        }
    }

    @Override
    protected void createContent(Container container) {
        this.setupScrollPane(container, this.backgroundImage, this.scrollPane, 0, false);
        int i2 = 5;
        int i3 = (int)(this.scrollPane.getWidth() - (float)this.scrollPane.getScrollBarWidth());
        int i4 = 0;
        while (i4 < this.lobbyButtons.size()) {
            if (((Button)this.lobbyButtons.get(i4)).isVisible()) {
                ((Button)this.lobbyButtons.get(i4)).setY((float)i2);
                ((Label)this.lobbyLabels.get(i4)).setY((float)(i2 + 2));
                ((Label)this.lobbyDetailLabels.get(i4)).setY((float)(i2 + 25));
                i2 = (int)((float)i2 + (((Button)this.lobbyButtons.get(i4)).getHeight() + 5.0f));
            } else {
                ((Button)this.lobbyButtons.get(i4)).setY(0.0f);
                ((Label)this.lobbyLabels.get(i4)).setY(0.0f);
                ((Label)this.lobbyDetailLabels.get(i4)).setY(0.0f);
            }
            ((Label)this.lobbyDetailLabels.get(i4)).setMaxWidth(i3 - (int)((Button)this.lobbyButtons.get(0)).getWidth() - 5);
            ++i4;
        }
        if (this.statusLabel.isVisible()) {
            this.statusLabel.setX(0.0f);
            this.statusLabel.setWidth(this.scrollPane.getWidth());
            this.statusLabel.setMaxWidth((int)this.scrollPane.getWidth());
            this.statusLabel.setY(this.scrollPane.getHeight() / 2.0f);
        }
        container.pack();
        if (this.scrollPane.getContent().getY() < this.scrollPane.getHeight() - this.scrollPane.getContent().getHeight()) {
            if (this.scrollPane.getHeight() >= this.scrollPane.getContent().getHeight()) {
                this.scrollPane.getContent().setY(0.0f);
            } else {
                this.scrollPane.getContent().setY(this.scrollPane.getHeight() - this.scrollPane.getContent().getHeight());
            }
        }
    }

    @Override
    protected BaseScreen handleWidgetAction(Widget widget) {
        if (widget.getData() instanceof MatchRecord) {
            return this.joinRoom((MatchRecord)widget.getData());
        }
        int n = (Integer)widget.getData();
        switch (n) {
            case 1: {
                return this.hostGame();
            }
            case 0: {
                return new MainMenuScreen(this);
            }
        }
        OsfLog.error("Action not implemented: " + n);
        return null;
    }

    /**
     * 加入一个房间。房间来源有两条, 直连优先:
     *   1. user.config 里配了 multiplayer_host -> 直接连该地址。这条路径让自建房
     *      和局域网对局在没有中央匹配服务时也能开局。
     *   2. 否则用平台选址器 (PC 多源 / APP 仅外网) 从匹配列表里的记录选址。
     */
    private BaseScreen joinRoom(MatchRecord room) {
        MultiplayerGameMode gameMode = GameConfig.getMultiplayerGameMode();
        ServerLocator.Result direct = ServerLocator.resolveDirect(
                UserConfig.getMultiplayerHost(), UserConfig.getMultiplayerPort());
        try {
            if (direct != null) {
                OsfLog.info("Multiplayer: joining configured address " + direct);
                gameMode.joinGame(direct, System.getProperty("user.name"));
            }
            else {
                gameMode.joinGame(room, this.getServerLocator(), System.getProperty("user.name"));
            }
        }
        catch (Exception exception) {
            OsfLog.info("Could not join room: " + exception);
            return new MultiplayerLobbyScreen(exception);
        }
        return new LoadGameScreen(gameMode);
    }

    /**
     * 「Host a Game」的统一入口: 按控制面是否可用在两条建房路径之间选择。
     *
     * <p>云端 (首选): 进遭遇战设置配置房间, 确认后把世界整体上传给后端, 由后端进程池
     * 拉起 game-server.jar 并回填直连地址。客户端不监听端口、不跑权威模拟, 房主掉线
     * 不会毁掉整局, 也不需要向中央匹配服务登记房间。
     *
     * <p>本地自建 (回退): 控制面未配置或未登录时, 退回到由本机拉起一个权威服务端进程,
     * 适合离线/局域网场景。
     *
     * <p>两条路径都不再使用原版的「向中央登记房间」(opcode 0/1): 服务端会主动拒绝 P2P
     * 托管并回空房间, 详见 docs/真实后端对接差距清单.md 第五节。
     */
    private BaseScreen hostGame() {
        BackendClient backend = GameConfig.getBackendClient();
        if (backend.isConfigured() && backend.hasLogin()) {
            return new SkirmishSetupScreen(this, GameConfig.getMultiplayerGameMode());
        }
        return this.hostLocalGame();
    }

    /**
     * 本地开一局: 由本机拉起一个权威服务端进程, 房主自己先连进去。
     *
     * 房主在这个模式下**不**跑权威模拟 (那在服务端进程里), 因此房主掉线不会毁掉
     * 整局; 也不需要把房间发布到中央匹配服务, 同局玩家用 user.config 的
     * multiplayer_host 直连即可。
     */
    private BaseScreen hostLocalGame() {
        LocalGameServer server = this.getLocalGameServer();
        if (server == null || !server.isSupported()) {
            this.showDialog(3, Messages.get("MultiplayerTitle[i18n]: Multiplayer"),
                    Messages.get("LocalServerMissingETC[i18n]: The dedicated game server was not found. Set -Dosf.server.dir=<path> to point at it. You can still join a room by address."),
                    new String[]{Messages.get("OK[i18n]: OK")});
            return null;
        }
        MultiplayerGameMode gameMode = GameConfig.getMultiplayerGameMode();
        try {
            // 默认两个真人席位: 服务端要等全部真人就绪才开战, 席位多于实际玩家会永远等不到
            gameMode.hostLocalGame(server, LOCAL_HOST_MAP_SIZE, LOCAL_HOST_SLOTS,
                    UserConfig.getMultiplayerPort());
        }
        catch (Exception exception) {
            OsfLog.info("Could not start a local server: " + exception);
            return new MultiplayerLobbyScreen(exception);
        }
        return new LoadGameScreen(gameMode);
    }

    @Override
    protected BaseScreen handleAction(int i1, int i2) {
        if (i1 == 0) {
            return null;
        }
        if (i1 == 1) {
            switch (i2) {
                case 0: {
                    String string = Messages.getFallback("JoinOrHost[i18n]: Join or Host");
                    String string2 = Messages.get("ExistingMultiplayerJoinOrHostETC[i18n]: Do you want to try to re-join the game or host the game?");
                    String[] stringArray = new String[]{Messages.get("Join[i18n]: Join"), Messages.get("Host[i18n]: Host")};
                    this.showDialog(2, string, string2, stringArray);
                    return null;
                }
                case 1: {
                    GameConfig.getMultiplayerGameMode().clearSaves();
                    return null;
                }
            }
            OsfLog.error("Action not implemented: " + i2);
            return null;
        }
        if (i1 == 2) {
            // 「继续/重连」与「Host」: 前者回到上次房间 (直连优先), 后者本地开一局
            switch (i2) {
                case 0: {
                    return this.joinRoom(GameConfig.getMultiplayerGameMode().getMatchRecord());
                }
                case 1: {
                    return this.hostGame();
                }
            }
            OsfLog.error("Action not implemented: " + i2);
            return null;
        }
        if (i1 == 3) {
            // 「服务端未找到」提示框的确认, 无后续动作
            return null;
        }
        OsfLog.error("Reference not implemented: " + i1);
        return null;
    }

    @Override
    public void dispose() {
        this.scanThread = null;
        // 自建房: 离开大厅时收掉自己拉起的服务端, 否则进程会一直占着端口
        GameConfig.getMultiplayerGameMode().stopLocalServer();
        super.dispose();
    }
}

