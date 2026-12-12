/*
 * 悬浮式聊天 HUD。
 *
 * == 与需求的一处诚实偏差 ==
 * 需求描述的是 1 对 1 IM 的形态 (聊天对象的在线/离线/输入中)。但本作的多人聊天是**房间
 * 广播**: 服务端把 CHAT 广播给全体, 协议里没有 typing 消息, 也没有按玩家维度的在线状态。
 * 因此状态行显示的是协议真实支持的东西 —— 频道阶段与在场人数, 并**不伪造"输入中"**
 * (伪造出来的状态永远不会变化, 比没有更糟)。详见 ChatHudState 的类注释。
 *
 * == 结构 ==
 * 逻辑全在 ChatHudState (纯状态, 可无头测试); 本类只做两件事: 把输入转发过去, 按状态绘制。
 *
 * 视觉一律复用既有素材与配色, 不引入新贴图: 面板底 hintBoxNinePatch (它的九宫格边距最小,
 * 适合小面板), 文字 getFontDokchampa15/getFontXirod17, 颜色沿用 HUD 既有字面量
 * (-6250336 正文 / -16777216 阴影 / -65536 提醒)。
 *
 * == 为什么拖拽不用 contains 判定 ==
 * Container.handleInput 对每个子项无条件调用 (子项自己判定命中), 因此面板**始终**能收到
 * 指针事件。拖拽必须利用这一点: 一旦按下开始拖, 指针移到面板外也要继续跟随, 否则拖一下
 * 就"掉"在原地。所以拖拽判定的第一优先级是"是否正在拖", 而不是"指针是否在面板内"。
 */
package com.desertstormfront.ui.hud;

import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Align;
import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.NinePatchImage;
import com.desertstormfront.ui.TextField;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.session.client.GameClient;
import com.desertstormfront.session.client.LobbyState;
import com.noblemaster.lib.i18n.Messages;

public final class ChatHud extends Container {
    /** 最小化 / 展开按钮的 data。 */
    public static final int ACTION_TOGGLE = 1;
    /** 发送按钮与输入框回车的 data。 */
    public static final int ACTION_SEND = 2;

    /** 折叠态尺寸: 高度与既有 48px 按钮对齐, 一行放得下。 */
    public static final float COLLAPSED_W = 260.0f;
    public static final float COLLAPSED_H = 50.0f;
    /** 展开态尺寸: 标题 + 状态 + 3 行预览 + 输入行 + 发送行。 */
    public static final float EXPANDED_W = 300.0f;
    public static final float EXPANDED_H = 190.0f;

    /** HUD 正文色, 与 TimeStatusBar 等既有 HUD 文字一致。 */
    private static final int COLOR_TEXT = -6250336;
    /** 阴影色, 与 InGameMenu / MessageDialog 的阴影一致。 */
    private static final int COLOR_SHADOW = -16777216;
    /** 未读角标色: 复用 GameScreen 既有的红色提醒值。 */
    private static final int COLOR_ALERT = -65536;
    /** 新消息高亮色 (亮黄), 用于预览区淡出动画。 */
    private static final int COLOR_HIGHLIGHT = -22016;

    private static final int PREVIEW_LINES = 3;

    private final ChatHudState state = new ChatHudState();

    private final NinePatchImage background;
    private final Label titleLabel;
    private final Label statusLabel;
    private final Label unreadLabel;
    private final Label feedbackLabel;
    private final Label[] lineLabels = new Label[PREVIEW_LINES];
    /** 折叠态用的单行预览 (展开态由 lineLabels 承担)。 */
    private final Label previewLabel;
    private final TextField inputField;
    private final Button sendButton;
    private final Button toggleButton;

    private final ActionListener selfListener = new ActionListener() {
        @Override
        public void onAction(Widget widget) {
            Object data = widget.getData();
            if (data instanceof Integer) {
                int action = ((Integer)data).intValue();
                if (action == ACTION_TOGGLE) {
                    ChatHud.this.state.toggleMinimized(System.currentTimeMillis());
                    GuiAssets.playClickSound();
                    ChatHud.this.applyLayout();
                }
                else if (action == ACTION_SEND) {
                    ChatHud.this.send();
                }
            }
        }
    };

    public ChatHud() {
        this.background = new NinePatchImage(GuiAssets.getHintBoxNinePatch());
        this.addChild(this.background);

        this.titleLabel = new Label(GuiAssets.getFontXirod17());
        this.titleLabel.setText(Messages.get("Chat[i18n]: Chat"));
        this.addChild(this.titleLabel);

        this.statusLabel = new Label(GuiAssets.getFontDokchampa15());
        this.statusLabel.a(COLOR_TEXT);
        this.addChild(this.statusLabel);

        this.unreadLabel = new Label(GuiAssets.getFontDokchampa15());
        this.unreadLabel.a(COLOR_ALERT);
        this.unreadLabel.setVisible(false);
        this.addChild(this.unreadLabel);

        for (int i = 0; i < PREVIEW_LINES; ++i) {
            this.lineLabels[i] = new Label(GuiAssets.getFontDokchampa15());
            this.lineLabels[i].a(COLOR_TEXT);
            this.addChild(this.lineLabels[i]);
        }

        this.previewLabel = new Label(GuiAssets.getFontDokchampa15());
        this.previewLabel.a(COLOR_TEXT);
        this.addChild(this.previewLabel);

        this.feedbackLabel = new Label(GuiAssets.getFontDokchampa15());
        this.feedbackLabel.a(COLOR_TEXT);
        this.feedbackLabel.setVisible(false);
        this.addChild(this.feedbackLabel);

        this.inputField = new TextField();
        this.inputField.setPlaceholder(Messages.get("TypeAMessage[i18n]: Type a message..."));
        this.inputField.setData(Integer.valueOf(ACTION_SEND));
        this.inputField.setCommitListener(this.selfListener);
        this.addChild(this.inputField);

        // 发送按钮用既有的 192x48 按钮样式, 与对话框按钮同款, 视觉上不引入新元素
        this.sendButton = new Button(GuiAssets.getDialogButtonStyle(), this.buttonLabel(Messages.get("Send[i18n]: Send")));
        this.sendButton.setData(Integer.valueOf(ACTION_SEND));
        this.addChild(this.sendButton);

        // 最小化/展开用 48x48 的小方块, 是所有既有按钮样式里最紧凑的一档
        this.toggleButton = new Button(GuiAssets.getListBoxItemStyle(), this.buttonLabel("^"));
        this.toggleButton.setData(Integer.valueOf(ACTION_TOGGLE));
        this.addChild(this.toggleButton);

        this.setVisible(false);
        this.applyLayout();
    }

    /** 按钮文字: 双层 Label 做阴影, 与 InGameMenu.createButton 的写法一致。 */
    private Container buttonLabel(String text) {
        Container container = new Container();
        Label shadow = new Label(GuiAssets.getDefaultFont());
        shadow.setX(1.0f);
        shadow.setY(17.0f);
        shadow.a(COLOR_SHADOW);
        shadow.setText(text);
        shadow.setAlign(Align.CENTER);
        container.addChild(shadow);
        Label main = new Label(GuiAssets.getDefaultFont());
        main.setX(0.0f);
        main.setY(16.0f);
        main.a(-1);
        main.setText(text);
        main.setAlign(Align.CENTER);
        container.addChild(main);
        return container;
    }

    /**
     * 把输入框的焦点变化接到所在屏上。
     *
     * <p>必须由宿主屏注入: TextField 自己不会登记焦点, 而键盘事件要靠 BaseScreen 的
     * focusedTextField 才能送到这里 (见 OptionsScreen / LoginScreen 的同款接法)。
     */
    public void attachFocus(final com.desertstormfront.screen.BaseScreen screen) {
        this.inputField.setFocusListener(new TextField.FocusListener() {
            @Override
            public void onFocusChanged(boolean focused) {
                screen.setFocusedTextField(focused ? ChatHud.this.inputField : null);
            }
        });
    }

    // ==================== 每帧刷新 ====================

    /**
     * 同步一帧。
     *
     * @param client    当前对局客户端; null 表示不在对局中 (HUD 隐藏)
     * @param lobby     大厅状态镜像, 用于状态行
     * @param connected 与服务端的连接是否还在
     * @param now       当前时刻 (毫秒), 由宿主传入以便测试与节流
     */
    public void refresh(GameClient client, LobbyState lobby, boolean connected, long now) {
        if (client == null) {
            this.setVisible(false);
            return;
        }
        this.setVisible(true);

        // 未读/高亮: 用修订号对账, 而不是比对文本长度 (文本会因保留期裁剪而变短)
        this.state.syncRevision(client.getChatRevision(), now);

        ChatHudState.Channel channel = ChatHudState.channelOf(
                connected, lobby == null ? (byte)0 : lobby.state());
        int people = lobby == null ? 0 : lobby.connected();
        String status = channelLabel(channel) + "  " + people + " "
                + Messages.get("Players[i18n]: Players");
        // 「谁正在输入」接在状态行末尾。刻意只在展开态可见 —— 折叠态那一行只有 50px,
        // 且已留给消息预览 (见 applyCollapsedLayout 里 statusLabel.setVisible(false)),
        // 挤进第二个状态概念就得重排整个折叠布局。
        // 这里**必须每帧调用** getTypingText: 超时判定发生在读取时, 不读就永远发现不了
        // 某人已经停止输入 —— 协议里没有"停止"帧 (见 GameClient.notifyTyping)。
        String typingText = client.getTypingText(", ");
        if (!typingText.isEmpty()) {
            status = status + "   " + Messages.format("XIsTyping[i18n]: {0} typing...", typingText);
        }
        this.statusLabel.setText(status);

        boolean minimized = this.state.isMinimized();
        this.toggleButton.setLabel(this.buttonLabel(minimized ? "^" : "v"));

        // 预览: 折叠一行, 展开三行
        String[] recent = client.getRecentChat(PREVIEW_LINES);
        int width = Math.round((minimized ? COLLAPSED_W : EXPANDED_W) - 24.0f);
        if (minimized) {
            String preview = recent.length == 0
                    ? Messages.get("NoMessagesYet[i18n]: No messages yet")
                    : ChatHudState.collapse(recent[0], ChatHudState.PREVIEW_MAX);
            this.previewLabel.setText(preview);
            this.previewLabel.setMaxWidth(width);
        }
        for (int i = 0; i < PREVIEW_LINES; ++i) {
            String text = i < recent.length ? ChatHudState.collapse(recent[i], ChatHudState.PREVIEW_MAX) : "";
            this.lineLabels[i].setText(text);
            this.lineLabels[i].setMaxWidth(width);
        }
        if (recent.length == 0) {
            this.lineLabels[0].setText(Messages.get("NoMessagesYet[i18n]: No messages yet"));
        }
        // 新消息高亮: 按 highlightFade 在正文色与高亮色之间插值, 形成淡出动画。
        // 作用在"当前可见的最新一行"上 —— 折叠时是单行预览, 展开时是第一行; 若只给
        // lineLabels[0] 上色, 折叠态就完全看不到提示。
        int highlightColor = ChatHudState.lerpColor(COLOR_TEXT, COLOR_HIGHLIGHT, this.state.highlightFade(now));
        this.lineLabels[0].a(highlightColor);
        this.previewLabel.a(highlightColor);

        int unread = this.state.unread();
        this.unreadLabel.setVisible(unread > 0);
        if (unread > 0) {
            this.unreadLabel.setText("(" + unread + ")");
        }

        this.feedbackLabel.setVisible(this.state.isFeedbackVisible(now));
        if (this.state.isFeedbackVisible(now)) {
            this.feedbackLabel.setText(this.state.feedbackText());
        }

        this.inputField.setVisible(!minimized);
        this.sendButton.setVisible(!minimized);

        // 「输入中」上报。TextField 没有文本变化回调, 而本方法本来就是每帧一次, 在这里与
        // 上一帧比对即可 —— 不必给 TextField 加监听器 (它还服务于服务器地址与密码框,
        // 加一套回调会牵动那些调用点)。
        // 只在**长度增加**时上报: 清空、退格、以及发送后的 setText("") 都不是"正在输入"。
        // 真正"停止输入"由接收侧超时判定, 协议里没有也不需要这个方向的帧。
        String inputNow = this.inputField.getText();
        if (inputNow.length() > this.lastInputText.length() && !inputNow.isEmpty()
                && this.sendChat != null) {
            this.sendChat.typing();
        }
        this.lastInputText = inputNow;

        this.applyLayout();
    }

    private static String channelLabel(ChatHudState.Channel channel) {
        switch (channel) {
            case PLAYING:
                return Messages.get("ChannelInGame[i18n]: In Game");
            case PAUSED:
                return Messages.get("ChannelPaused[i18n]: Paused");
            case WAITING:
                return Messages.get("ChannelWaiting[i18n]: Waiting");
            default:
                return Messages.get("ChannelOffline[i18n]: Offline");
        }
    }

    /** 发送当前输入框内容。空内容不发送, 也不给"已发送"提示。 */
    private void send() {
        long now = System.currentTimeMillis();
        String text = this.inputField.getText();
        if (text == null || text.trim().isEmpty()) {
            return;
        }
        if (this.sendChat == null || !this.sendChat.send(text)) {
            // 未连接: 明确说"没发出去", 而不是假装成功
            this.state.onSendRejected(Messages.get("ChatNotSent[i18n]: Not sent (offline)"), now);
            return;
        }
        this.state.onSent(text, now);
        this.inputField.setText("");
        GuiAssets.playClickSound();
    }

    /** HUD 的对外出口; 由宿主屏注入。 */
    public interface ChatSender {
        /** 发送一条消息; 返回 false 表示没发出去 (未连接), HUD 据此显示"未发送"。 */
        boolean send(String text);

        /**
         * 输入框内容有**新增**时调用 (帧间比对已在 ChatHud 内完成, 实现方不必再去重)。
         *
         * <p>节流由实现方负责 —— 正常接到 {@code GameClient.notifyTyping()}, 它自带
         * {@code Wire.TYPING_MIN_INTERVAL_MS} 的窗口。这里不复用 {@link #send} 是因为两者
         * 的失败语义完全不同: 发消息可以失败并提示, 上报"正在输入"失败无需惊动玩家。
         */
        void typing();
    }

    private ChatSender sendChat;
    /** 上一帧的输入框文本, 用于帧间比对得出「内容有新增」(见 refresh)。 */
    private String lastInputText = "";

    public void setSender(ChatSender sender) {
        this.sendChat = sender;
    }

    /** 供宿主屏在收起/展开或改尺寸后重排子项。 */
    public void applyLayout() {
        boolean minimized = this.state.isMinimized();
        float w = minimized ? COLLAPSED_W : EXPANDED_W;
        float h = minimized ? COLLAPSED_H : EXPANDED_H;
        this.background.setX(0.0f);
        this.background.setY(0.0f);
        this.background.setWidth(w);
        this.background.setHeight(h);
        if (minimized) {
            this.applyCollapsedLayout(w, h);
        }
        else {
            this.applyExpandedLayout(w, h);
        }
        this.setWidth(w);
        this.setHeight(h);
    }

    private void applyCollapsedLayout(float w, float h) {
        this.setExpandedChildrenVisible(false);
        this.previewLabel.setVisible(true);
        this.previewLabel.setX(10.0f);
        this.previewLabel.setY(16.0f);
        // 未读角标紧贴在右侧方块按钮左边 (不能拿高度当横坐标用)
        this.unreadLabel.setX(w - 58.0f - 34.0f);
        this.unreadLabel.setY(16.0f);
        this.titleLabel.setVisible(false);
        this.statusLabel.setVisible(false);
        this.toggleButton.setX(w - 58.0f);
        this.toggleButton.setY(1.0f);
        this.feedbackLabel.setVisible(false);
    }

    private void applyExpandedLayout(float w, float h) {
        this.previewLabel.setVisible(false);
        this.titleLabel.setVisible(true);
        this.statusLabel.setVisible(true);
        this.titleLabel.setX(10.0f);
        this.titleLabel.setY(h - 30.0f);
        this.statusLabel.setX(10.0f);
        this.statusLabel.setY(h - 47.0f);
        this.unreadLabel.setX(52.0f);
        this.unreadLabel.setY(h - 28.0f);
        this.toggleButton.setX(w - 58.0f);
        this.toggleButton.setY(h - 58.0f);
        for (int i = 0; i < PREVIEW_LINES; ++i) {
            this.lineLabels[i].setVisible(true);
            this.lineLabels[i].setX(10.0f);
            this.lineLabels[i].setY(h - 68.0f - i * 15.0f);
        }
        this.inputField.setX(10.0f);
        this.inputField.setY(62.0f);
        this.sendButton.setX(10.0f);
        this.sendButton.setY(12.0f);
        this.feedbackLabel.setX(10.0f + GuiAssets.getDialogButtonStyle().width + 8.0f);
        this.feedbackLabel.setY(28.0f);
    }

    private void setExpandedChildrenVisible(boolean visible) {
        for (int i = 0; i < PREVIEW_LINES; ++i) {
            this.lineLabels[i].setVisible(visible);
        }
        this.inputField.setVisible(visible);
        this.sendButton.setVisible(visible);
    }

    // ==================== 输入 ====================

    @Override
    public boolean handleInput(ActionListener actionListener, float x, float y, boolean pressed) {
        if (!this.isVisible()) {
            return false;
        }
        // 绝对坐标: 父容器已把自身偏移减掉, 这里加回来才能与自身位置比较
        float absX = x + this.getX();
        float absY = y + this.getY();

        if (this.state.isDragging()) {
            if (pressed) {
                this.state.drag(absX, absY, this.getWidth(), this.getHeight(),
                        this.screenW, this.screenH);
                this.syncPosition();
            }
            else {
                this.state.endDrag();
            }
            // 拖拽期间吞掉所有事件。抬起也要吞: 起动拖拽的那次按下没有传给子控件, 若把抬起
            // 放行过去, 按钮会收到"只有抬起没有按下"的一次事件而误触发一次点击。
            return true;
        }
        if (pressed && this.isDragHandle(x, y)) {
            this.state.beginDrag(absX, absY);
            return true;
        }
        return super.handleInput(this.selfListener, x, y, pressed);
    }

    /**
     * 是否落在"可拖拽区"。
     *
     * <p>刻意排除按钮与输入框所在的位置: 否则点按钮会同时开始拖拽, 表现为"按钮偶尔点不动"。
     * 折叠态整条都是标题栏, 只挖掉右侧的方块按钮。
     */
    private boolean isDragHandle(float x, float y) {
        if (this.toggleButton.isVisible() && this.toggleButton.contains(x, y)) {
            return false;
        }
        if (this.state.isMinimized()) {
            // 折叠态整条都是标题栏, 只挖掉右侧的方块按钮
            return x < this.getWidth() - 58.0f;
        }
        // 展开态只有顶部标题条可拖: 预览区与输入区留给选择/输入, 否则想选中文字都会变成拖动
        return y >= this.getHeight() - 48.0f;
    }

    // ==================== 位置 ====================

    private float screenW = 800.0f;
    private float screenH = 600.0f;

    /** 宿主屏在布局时告知可用区域, 用于拖拽钳制与默认落位。 */
    public void setScreenSize(float width, float height) {
        this.screenW = width;
        this.screenH = height;
    }

    /** 设置面板位置 (绝对坐标), 会钳制在屏幕内。 */
    public void setPanelPosition(float newX, float newY) {
        this.state.placeAt(newX, newY, this.getWidth(), this.getHeight(), this.screenW, this.screenH);
        this.syncPosition();
    }

    /** 屏幕尺寸变化后重新钳制 (窗口缩小后原本在右下角的面板要能拉回来)。 */
    public void reclamp() {
        this.state.reclamp(this.getWidth(), this.getHeight(), this.screenW, this.screenH);
        this.syncPosition();
    }

    private void syncPosition() {
        this.setX(this.state.x());
        this.setY(this.state.y());
    }

    // ==================== 供门禁/宿主查询 ====================

    public ChatHudState getState() {
        return this.state;
    }

    /** 主动显示一条系统提示 (例如"已连接到对局")。 */
    public void notifyInfo(String text) {
        this.state.onSendRejected(text, System.currentTimeMillis());
    }

    /** 最近一条消息的预览文本, 供宿主屏的自检使用。 */
    public String previewText() {
        return this.previewLabel.getText();
    }
}
