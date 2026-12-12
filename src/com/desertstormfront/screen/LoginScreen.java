/*
 * 登录门 (PC / 手机共用)。
 *
 * == 与官方客户端的分工差异 (有意为之) ==
 * 官方客户端把登录做成一个**独立的 Swing 启动器** (D:\desertstormfront\client-mod\launcher
 * 的 C# 程序 + com.osf.auth.LoginGate), 它在 Windows 上跑, 登录成功后退出, 再由启动器用
 * `-Duser.name=显示名\u0001令牌` 拉起游戏进程。那套做法在手机上完全不可用。
 *
 * 本仓库是源码工程且要求两端行为一致 (方案 §10/§11: 「PC/手机共用 UI 模块」), 因此把登录
 * 做成**游戏内界面**: 两端同一份代码, 不需要独立启动器进程, 也不必依赖 `-Duser.name` 注入
 * (登录结果直接落到会话文件, 游戏内各处置直接读取)。
 *
 * 与官方客户端仍然互通的是**会话文件**: 同一文件名与同一组字段 (见 AuthSession), 因此
 * 官方启动器登录后写下的会话, 本界面会直接认作已登录而跳过。
 *
 * == 为什么异步 ==
 * 登录要发 HTTP (连接 6s + 读 10s)。渲染线程上同步等待会让界面白屏十几秒 —— 这是登录门
 * 唯一一处值得为它开线程的地方, 其余网络调用仍沿用本工程既有的同步风格 (见
 * AndroidLauncher 关于 StrictMode 的注释)。工作线程只碰 AuthClient/AuthSession,
 * 结果经 volatile 字段交回渲染线程。
 *
 * == 不阻断离线 ==
 * 「离线进入」始终可用: 单人战役、遭遇战与自建房都不需要账号。勾选后不再每次启动都提示
 * (multiplayer_skip_login), 需要时可在设置界面重新进入本界面。
 */
package com.desertstormfront.screen;

import com.desertstormfront.config.GameConfig;
import com.desertstormfront.config.UserConfig;
import com.desertstormfront.net.auth.AuthClient;
import com.desertstormfront.net.auth.AuthSession;
import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Checkbox;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.TextField;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.ui.hud.GuiAssets;
import com.noblemaster.lib.i18n.Messages;
import com.noblemaster.lib.log.OsfLog;

public final class LoginScreen
extends BaseMenuScreen {
    /** 按钮 data 编码。 */
    private static final int ACTION_LOGIN = 1;
    private static final int ACTION_REGISTER = 2;
    private static final int ACTION_OFFLINE = 3;
    private static final int ACTION_PROBE = 4;
    private static final int ACTION_SKIP_CHECKBOX = 5;

    private TextField usernameField;
    private TextField passwordField;
    private Label statusLabel;
    private Checkbox skipCheckbox;
    /** 内容只构建一次, 避免窗口尺寸变化时把已输入的账号密码清掉。 */
    private boolean built;

    /**
     * 工作线程与渲染线程之间的交接。写入方是工作线程, 读取方是渲染线程;
     * 用 volatile 建立可见性, 读线程看到 outcome 非 null 时, session/login 的内容必然已写完。
     */
    private volatile AuthClient.Result outcome;
    private volatile AuthSession pendingSession;
    private volatile String busyText;

    /**
     * 是否需要显示登录门。
     *
     * <p>三个条件同时成立才提示: 配置了控制面地址、磁盘上没有有效会话、玩家没有选择跳过。
     * 任何一条不成立都直接走正常启动链 —— 离线玩家不该被登录界面拦住。
     */
    public static boolean needsLogin() {
        // BootScreen 每帧都会问一次, 直到切屏; 因此决策只报告一次。
        // 报告是必要的: 「登录门为什么没出现」在线上是个真实的排查问题, 而它只取决于
        // 配置与磁盘上的会话文件 —— 不打印出来就只能靠猜。
        if (UserConfig.isMultiplayerSkipLogin()) {
            reportOnce(false, "multiplayer_skip_login is set");
            return false;
        }
        if (UserConfig.getMultiplayerBackendUrl().isEmpty()) {
            reportOnce(false, "multiplayer_backend_url is empty");
            return false;
        }
        AuthSession session = AuthSession.load();
        if (session.isLoggedIn()) {
            reportOnce(false, "session file already holds a token (" + session.file() + ")");
            return false;
        }
        // 手工填了令牌也视为已登录 (给不方便走登录流程的部署留的后门)
        if (!UserConfig.getMultiplayerJwt().isEmpty()) {
            reportOnce(false, "multiplayer_jwt is configured");
            return false;
        }
        reportOnce(true, "no session at " + session.file());
        return true;
    }

    private static boolean gateReported;
    private static boolean gateDecision;

    private static void reportOnce(boolean decision, String reason) {
        if (gateReported && gateDecision == decision) {
            return;
        }
        gateReported = true;
        gateDecision = decision;
        OsfLog.info("Auth: login gate " + (decision ? "shown" : "skipped") + " - " + reason);
    }

    @Override
    protected boolean isBackEnabled(Container container) {
        return true;
    }

    @Override
    protected void createContent(Container content) {
        if (this.built) {
            return;
        }
        this.built = true;
        AuthSession session = AuthSession.load();
        AuthClient client = new AuthClient(session);

        int y = 0;
        content.addChild(this.createLabel(5, y,
                Messages.get("LoginTitle[i18n]: Sign in to play online")));
        y += 34;
        content.addChild(this.createLabel(5, y,
                Messages.format("LoginServerETC[i18n]: Server: {0}", client.baseUrl())));
        y += 24;
        this.statusLabel = this.createLabel(5, y, "");
        content.addChild(this.statusLabel);
        y += 30;

        content.addChild(this.createLabel(5, y + 15,
                Messages.get("LoginUsername[i18n]: Username:")));
        this.usernameField = new TextField();
        this.usernameField.setPlaceholder(Messages.get("LoginUsernameHint[i18n]: 6-20 letters/digits/_"));
        this.usernameField.setText(session.getUsername());
        this.usernameField.setX(5);
        this.usernameField.setY(y + 38);
        content.addChild(this.usernameField);
        this.usernameField.setFocusListener(new TextField.FocusListener() {
            @Override
            public void onFocusChanged(boolean focused) {
                LoginScreen.this.setFocusedTextField(focused ? LoginScreen.this.usernameField : null);
            }
        });
        this.usernameField.setCommitListener(new ActionListener() {
            @Override
            public void onAction(Widget widget) {
                // 回车从账号跳到密码, 而不是直接提交: 密码还没填时提交必然失败
                LoginScreen.this.focusPassword();
            }
        });
        y += 62;

        content.addChild(this.createLabel(5, y + 15,
                Messages.get("LoginPassword[i18n]: Password:")));
        this.passwordField = new TextField();
        this.passwordField.setMasked(true);
        this.passwordField.setPlaceholder(Messages.get("LoginPasswordHint[i18n]: 8-20 chars, letters and digits"));
        this.passwordField.setX(5);
        this.passwordField.setY(y + 38);
        content.addChild(this.passwordField);
        this.passwordField.setFocusListener(new TextField.FocusListener() {
            @Override
            public void onFocusChanged(boolean focused) {
                LoginScreen.this.setFocusedTextField(focused ? LoginScreen.this.passwordField : null);
            }
        });
        this.passwordField.setCommitListener(new ActionListener() {
            @Override
            public void onAction(Widget widget) {
                LoginScreen.this.startLogin();
            }
        });
        y += 66;

        content.addChild(this.createButton(ACTION_LOGIN, 5, y,
                Messages.get("Login[i18n]: Sign in")));
        content.addChild(this.createButton(ACTION_REGISTER, 120, y,
                Messages.get("Register[i18n]: Register")));
        y += 50;
        content.addChild(this.createButton(ACTION_OFFLINE, 5, y,
                Messages.get("PlayOffline[i18n]: Play offline")));
        content.addChild(this.createButton(ACTION_PROBE, 120, y,
                Messages.get("RetryConnection[i18n]: Retry")));
        y += 50;

        this.skipCheckbox = this.createCheckbox(ACTION_SKIP_CHECKBOX, 5, y);
        this.skipCheckbox.setChecked(false);
        content.addChild(this.skipCheckbox);
        content.addChild(this.createLabel(65, y + 15,
                Messages.get("LoginSkipNextTime[i18n]: Do not ask again (you can sign in from Options)")));
        y += 40;

        content.addChild(this.createLabel(5, y,
                Messages.get("LoginHintETC[i18n]: An account is only needed for cloud games. Single-player and self-hosted LAN games work without one.")));

        this.busyText = null;
        if (session.isLoggedIn()) {
            this.setStatus(Messages.format("LoginResumeETC[i18n]: Signed in as {0}. Press Sign in to refresh, or continue offline.", session.getUsername()));
        }
    }

    private void focusPassword() {
        if (this.passwordField != null) {
            this.passwordField.setFocused(true);
        }
    }

    @Override
    protected BaseScreen handleWidgetAction(Widget widget) {
        if (widget.getData() == null) {
            return null;
        }
        int action = (Integer)widget.getData();
        switch (action) {
            case ACTION_LOGIN:
                this.startLogin();
                return null;
            case ACTION_REGISTER:
                this.startRegister();
                return null;
            case ACTION_OFFLINE:
                this.leaveForOffline();
                return new PublisherSplashScreen();
            case ACTION_PROBE:
                this.probeBackend();
                return null;
            case ACTION_SKIP_CHECKBOX:
                UserConfig.setMultiplayerSkipLogin(((Checkbox)widget).isChecked());
                return null;
            default:
                OsfLog.error("Login action not implemented: " + action);
                return null;
        }
    }

    @Override
    protected BaseScreen handleAction(int i1, int i2) {
        return null;
    }

    @Override
    public BaseScreen update() {
        BaseScreen next = super.update();
        if (next != null) {
            return next;
        }
        return this.consumeOutcome();
    }

    // ==================== 异步动作 ====================

    private void startLogin() {
        if (this.busyText != null) {
            return;
        }
        final String username = this.usernameField == null ? "" : this.usernameField.getText().trim();
        final String password = this.passwordField == null ? "" : this.passwordField.getText();
        if (username.isEmpty() || password.isEmpty()) {
            this.setStatus(Messages.get("LoginNeedCredentials[i18n]: Enter your username and password first."));
            return;
        }
        this.setBusy(Messages.get("LoginBusy[i18n]: Signing in..."));
        this.runAsync(new Runnable() {
            @Override
            public void run() {
                AuthSession session = AuthSession.load();
                AuthClient client = new AuthClient(session);
                AuthClient.Result r = client.login(username, password);
                if (r.ok) {
                    // 登录成功后立刻取一张进场令牌: 它才是战局进程认的东西, 少取一次就会
                    // 在进房时才失败, 那时玩家已经在等读图了。
                    AuthClient.Result t = client.fetchSessionToken();
                    if (!t.ok) {
                        LoginScreen.this.pendingSession = session;
                        LoginScreen.this.outcome = new AuthClient.Result(false,
                                Messages.format("LoginTokenFailedETC[i18n]: Signed in, but could not get an entry token: {0}", t.error), t.body);
                        return;
                    }
                    session.save();
                    LoginScreen.this.pendingSession = session;
                }
                LoginScreen.this.outcome = r;
            }
        });
    }

    private void startRegister() {
        if (this.busyText != null) {
            return;
        }
        final String username = this.usernameField == null ? "" : this.usernameField.getText().trim();
        final String password = this.passwordField == null ? "" : this.passwordField.getText();
        if (username.isEmpty() || password.isEmpty()) {
            this.setStatus(Messages.get("LoginNeedCredentials[i18n]: Enter your username and password first."));
            return;
        }
        this.setBusy(Messages.get("RegisterBusy[i18n]: Registering..."));
        this.runAsync(new Runnable() {
            @Override
            public void run() {
                AuthSession session = AuthSession.load();
                AuthClient client = new AuthClient(session);
                AuthClient.Result r = client.register(username, password, "", "");
                if (!r.ok) {
                    LoginScreen.this.outcome = r;
                    return;
                }
                // 服务端注册接口不返回令牌, 必须再登录一次
                AuthClient.Result login = client.login(username, password);
                if (login.ok) {
                    AuthClient.Result t = client.fetchSessionToken();
                    if (!t.ok) {
                        LoginScreen.this.pendingSession = session;
                        LoginScreen.this.outcome = new AuthClient.Result(false,
                                Messages.format("LoginTokenFailedETC[i18n]: Signed in, but could not get an entry token: {0}", t.error), t.body);
                        return;
                    }
                    session.save();
                    LoginScreen.this.pendingSession = session;
                    LoginScreen.this.outcome = new AuthClient.Result(true,
                            Messages.get("RegisterThenLoginOK[i18n]: Account created and signed in."), login.body);
                    return;
                }
                LoginScreen.this.outcome = login;
            }
        });
    }

    private void probeBackend() {
        if (this.busyText != null) {
            return;
        }
        this.setBusy(Messages.get("CheckingServer[i18n]: Checking server..."));
        this.runAsync(new Runnable() {
            @Override
            public void run() {
                AuthClient client = new AuthClient(AuthSession.load());
                boolean ok = client.isBackendReachable();
                LoginScreen.this.outcome = new AuthClient.Result(ok,
                        ok ? Messages.format("ServerReachableETC[i18n]: Server reachable: {0}", client.baseUrl())
                            : Messages.format("ServerUnreachableETC[i18n]: Cannot reach {0} - check your network or the server address.", client.baseUrl()),
                        "");
            }
        });
    }

    /** 离线进入时记住玩家的选择, 免得每次冷启动都被拦一次。 */
    private void leaveForOffline() {
        if (this.skipCheckbox != null && this.skipCheckbox.isChecked()) {
            UserConfig.setMultiplayerSkipLogin(true);
        }
    }

    private void runAsync(final Runnable work) {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    work.run();
                }
                catch (Throwable e) {
                    // 工作线程绝不能把异常吞掉后留一个永远转圈的界面
                    LoginScreen.this.outcome = new AuthClient.Result(false, String.valueOf(e), "");
                }
            }
        }, "osf-auth");
        t.setDaemon(true);
        t.start();
    }

    /**
     * 渲染线程侧收取工作线程结果。
     *
     * @return 登录成功时切到后续启动链, 否则 null 留在本界面
     */
    private BaseScreen consumeOutcome() {
        AuthClient.Result r = this.outcome;
        if (r == null) {
            return null;
        }
        this.outcome = null;
        this.setBusy(null);
        if (!r.ok) {
            this.setStatus(r.error);
            return null;
        }
        AuthSession session = this.pendingSession;
        if (session != null) {
            // 把会话里的登录态交给控制面: GameConfig 据此创建带 JWT 的 BackendClient,
            // 对战入口据此拿进场令牌。
            UserConfig.setMultiplayerJwt(session.getToken());
            UserConfig.setMultiplayerSessionToken(session.getGameToken());
            UserConfig.setMultiplayerSkipLogin(false);
            // BackendClient 在构造时就缓存了 jwt, 必须丢弃重建, 否则控制面调用仍带旧(空)令牌。
            GameConfig.resetBackendClient();
            this.setStatus(Messages.format("LoginOKETC[i18n]: Signed in as {0}.", session.getUsername()));
            OsfLog.info("Auth: login complete, user=" + session.getUsername()
                    + " playerId=" + session.getPlayerId()
                    + " sessionFile=" + session.file());
            return new PublisherSplashScreen();
        }
        // 探活等无会话结果: 只更新提示文字
        if (!r.error.isEmpty()) {
            this.setStatus(r.error);
        }
        return null;
    }

    private void setBusy(String text) {
        this.busyText = text;
        if (text != null) {
            this.setStatus(text);
        }
    }

    private void setStatus(String text) {
        if (this.statusLabel != null) {
            this.statusLabel.setText(text == null ? "" : text);
        }
    }

    /** 仅供门禁/诊断: 当前是否有一个异步动作在跑。 */
    public boolean isBusy() {
        return this.busyText != null;
    }

    @Override
    public void show() {
        super.show();
        GuiAssets.playClickSound();
    }
}
