/*
 * 单行文本输入控件。
 *
 * == 为什么需要自建 ==
 * 本项目的 UI 框架是「立即模式 + 手工布局」, 只有 Label / Button / Checkbox / ListBox,
 * **没有输入控件, 也没有键盘通路**: ScreenInputProcessor 的 keyDown/keyTyped 原本
 * 一律 return false, 键盘只被游戏内热键轮询使用。因此要能输入服务器地址, 必须:
 *   1) 自建控件管理缓冲、光标与回车提交
 *   2) 由 ScreenInputProcessor 把 keyDown/keyTyped 转发给当前聚焦的输入框
 *      (见 BaseScreen.setFocusedTextField)
 *
 * == 能力边界 (刻意保持最小) ==
 * 只支持「追加 / 退格 / 回车提交」, 光标恒在末尾。不支持左右移动、Home/End、
 * 选区、剪贴板与输入法组合输入。对「填一个 host:port」这个用途已经够用, 且不给
 * 框架引入焦点栈、历史记录等复杂度。
 *
 * 聚焦态用文本末尾追加 "_" 表示, 不依赖额外美术资源。
 *
 * 注意 Widget 的 width/height/visible 都是私有字段, 只能通过 setter 写; 且没有
 * invalidate 机制, 改文本后必须自己 pack()。
 */
package com.desertstormfront.ui;

import com.desertstormfront.ui.hud.GuiAssets;

public final class TextField extends Widget {
    /** 内边距, 让文字不贴边。 */
    private static final int PADDING_X = 4;
    private static final int PADDING_Y = 2;
    /** 回车键码 (libGDX Input.Keys.ENTER)。框架的 KeyCode 里没有回车项, 只能自己判断。 */
    private static final int KEY_ENTER = 66;
    private static final int KEY_BACKSPACE = 4;

    /** 焦点变化回调: 输入框被点中/失焦时通知屏幕登记或注销自己。 */
    public interface FocusListener {
        void onFocusChanged(boolean focused);
    }

    private final StringBuilder buffer = new StringBuilder();
    private final Label label;
    private boolean focused;
    private boolean masked;
    private String placeholder = "";
    private String committedText;
    private ActionListener commitListener;
    private FocusListener focusListener;

    public TextField() {
        this(GuiAssets.getDefaultFont());
    }

    public TextField(BitmapFont font) {
        this.label = new Label(font);
        this.label.setMaxWidth(0);
        this.pack();
    }

    public String getText() {
        return this.buffer.toString();
    }

    /** 设置文本; 会立即 pack 以更新尺寸。 */
    public void setText(String text) {
        this.buffer.setLength(0);
        if (text != null) {
            this.buffer.append(text);
        }
        this.pack();
    }

    /** 未输入时显示的提示文字, 一旦用户输入就被忽略。 */
    public TextField setPlaceholder(String text) {
        this.placeholder = text == null ? "" : text;
        this.pack();
        return this;
    }

    /** 回车提交时回调; data 为本控件。 */
    public TextField setCommitListener(ActionListener listener) {
        this.commitListener = listener;
        return this;
    }

    public TextField setFocusListener(FocusListener listener) {
        this.focusListener = listener;
        return this;
    }

    public boolean isFocused() {
        return this.focused;
    }

    public void setFocused(boolean focused) {
        if (this.focused == focused) {
            return;
        }
        this.focused = focused;
        this.pack();
        if (this.focusListener != null) {
            this.focusListener.onFocusChanged(focused);
        }
    }

    /** 最近一次回车提交的内容。 */
    public String getCommittedText() {
        return this.committedText;
    }

    /** 提交: 记录文本、失焦并通知监听器。 */
    public boolean onEnter() {
        this.committedText = this.buffer.toString();
        this.setFocused(false);
        if (this.commitListener != null) {
            this.commitListener.onAction(this);
        }
        return true;
    }

    /**
     * 处理一个字符输入。过滤不可打印字符 (控制字符、回车交给 onEnter)。
     *
     * @return true 表示字符被接受
     */
    public boolean typeChar(char c) {
        if (!this.focused || !isAccepted(c)) {
            return false;
        }
        this.buffer.append(c);
        this.pack();
        return true;
    }

    /**
     * 是否接受这个字符。
     *
     * <p>原先只收 ASCII 可见字符 (0x20..0x7E), 理由是"输入框只用来填 host:port"。聊天 HUD
     * 复用本控件后这条限制变成了硬伤: 中文一个字都打不进去。现在放开到**任意非控制字符**,
     * 于是输入法提交的字符可以直接进来 —— libGDX 的 keyTyped 交付的就是已提交的字符,
     * 不依赖本控件做组合输入 (本控件仍然不支持组合过程中的候选窗)。
     *
     * <p>仍然拒绝的东西, 以及各自的理由:
     * <ul>
     *   <li>{@code \n} / {@code \r} —— 单行控件, 回车是提交语义, 由 {@link #onKey} 处理;</li>
     *   <li>其余 C0/C1 控制字符 —— 会破坏文本度量与渲染;</li>
     *   <li>{@code Wire.NAME_TOKEN_SEPARATOR} (U+0001) —— 它在协议里是"显示名与令牌"的分隔符,
     *       放进聊天正文会被服务端切成两半。</li>
     * </ul>
     */
    private static boolean isAccepted(char c) {
        if (c == '\r' || c == '\n') {
            return false;
        }
        if (c == 0x01) {
            return false;
        }
        if (c < 0x20) {
            return false;
        }
        // 0x7F (DEL) 与 C1 控制区不可打印
        return c != 0x7F && (c < 0x80 || c > 0x9F);
    }

    /** 处理一个按键; 返回 true 表示事件已被消费, 不再往下传。 */
    public boolean onKey(int key) {
        if (!this.focused) {
            return false;
        }
        if (key == KEY_ENTER) {
            return this.onEnter();
        }
        if (key == KEY_BACKSPACE) {
            if (this.buffer.length() > 0) {
                this.buffer.setLength(this.buffer.length() - 1);
                this.pack();
            }
            return true;
        }
        return false;
    }

    /**
     * 是否以掩码显示 (密码框)。
     *
     * 只影响显示: {@link #getText()} 与 {@link #getCommittedText()} 仍返回真实内容。
     * 掩码用等长的 {@code *}, 因此光标位置与长度对外仍然可见。
     */
    public TextField setMasked(boolean masked) {
        this.masked = masked;
        this.pack();
        return this;
    }

    public boolean isMasked() {
        return this.masked;
    }

    /** 显示用文本; 掩码模式下把每个字符替换成 '*'。 */
    private String visible() {
        if (!this.masked) {
            return this.buffer.toString();
        }
        StringBuilder sb = new StringBuilder(this.buffer.length());
        for (int i = 0; i < this.buffer.length(); ++i) {
            sb.append('*');
        }
        return sb.toString();
    }

    /** 聚焦时末尾追加下划线当光标; 空内容时用提示文字。 */
    private String display() {
        if (this.buffer.length() == 0) {
            return this.focused ? "_" : this.placeholder;
        }
        return this.focused ? this.visible() + "_" : this.visible();
    }

    @Override
    public void pack() {
        this.label.setText(this.display());
        this.label.setMaxWidth(0);
        this.label.pack();
        this.setWidth(this.label.getWidth() + PADDING_X * 2);
        this.setHeight(this.label.getHeight() + PADDING_Y * 2);
    }

    @Override
    public boolean handleInput(ActionListener actionListener, float x, float y, boolean pressed) {
        if (!this.isVisible()) {
            return false;
        }
        if (!pressed) {
            // 松开时点到框外则失焦, 但不消费事件 (让下层控件也能响应)
            this.setFocused(false);
            return false;
        }
        boolean hit = this.contains(x, y);
        this.setFocused(hit);
        return hit;
    }

    @Override
    protected void draw(SpriteBatch spriteBatch, float offsetX, float offsetY) {
        if (!this.isVisible()) {
            return;
        }
        this.label.setX(PADDING_X);
        this.label.setY(PADDING_Y);
        this.label.draw(spriteBatch, this.getX() + offsetX, this.getY() + offsetY);
    }
}