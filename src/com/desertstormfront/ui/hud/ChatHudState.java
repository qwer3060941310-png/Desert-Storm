/*
 * 悬浮聊天 HUD 的**纯状态**: 未读计数、最小化、拖拽位置、反馈与高亮计时。
 *
 * == 为什么与控件分开 ==
 * 整个 ui/hud 包没有无头测试先例 —— 控件要字体与 GL (Gdx.graphics 为 null 时无法构造),
 * 所以只要逻辑写在 Widget 里就等于没有门禁。把状态机剥出来之后, 未读累加、拖拽钳制、
 * 计时窗口这些**最容易写错又最难肉眼发现**的部分可以被完整覆盖 (见 ChatHudTest)。
 * 控件层只做两件事: 把输入转发给它, 按它的结果绘制。
 *
 * == 关于"聊天对象状态"的取舍 ==
 * 需求描述的是 1 对 1 IM 的形态 (对方在线/离线/输入中), 但本作的多人聊天是**房间广播**:
 * 服务端把 CHAT 广播给全体, 协议里没有 typing 消息, 也没有按玩家维度的在线状态。
 * 因此这里只表达协议真实支持的东西 —— 频道阶段 (WAITING/PAUSED/PLAYING) 与在场人数,
 * **不伪造"输入中"**。伪造出来的状态永远不会变化, 比没有更糟。
 *
 * 时间一律由调用方以毫秒传入, 便于测试注入。
 */
package com.desertstormfront.ui.hud;

public final class ChatHudState {
    /** 发送成功提示的显示时长。 */
    public static final long FEEDBACK_MS = 1800L;
    /** 新消息到达时预览区的高亮时长。 */
    public static final long HIGHLIGHT_MS = 1200L;
    /** 预览文本的最大字符数 (超出截断并加省略号)。 */
    public static final int PREVIEW_MAX = 42;

    /** 频道阶段 —— 与服务端 SYNC 的状态一一对应, 外加"未连接"。 */
    public enum Channel {
        OFFLINE,
        WAITING,
        PAUSED,
        PLAYING
    }

    private boolean minimized;
    private int unread;
    private long seenRevision = -1L;
    private long feedbackUntil;
    private long highlightUntil;
    private String feedbackText = "";

    private boolean dragging;
    private float grabDx;
    private float grabDy;
    private float x;
    private float y;

    public boolean isMinimized() {
        return this.minimized;
    }

    /** 未读条数 (只在最小化期间累加, 见 {@link #onNewMessages})。 */
    public int unread() {
        return this.unread;
    }

    public float x() {
        return this.x;
    }

    public float y() {
        return this.y;
    }

    public boolean isDragging() {
        return this.dragging;
    }

    // ==================== 新消息 ====================

    /**
     * 报告"又收到了 count 条新消息"。
     *
     * <p>未读只在**最小化**时累加: 展开状态下消息就摆在眼前, 再显示未读角标等于自相矛盾;
     * 此时改为播放高亮动画提示有新内容。
     *
     * @param count 新增条数, <=0 时什么都不做
     */
    public void onNewMessages(int count, long now) {
        if (count <= 0) {
            return;
        }
        this.highlightUntil = now + HIGHLIGHT_MS;
        if (this.minimized) {
            this.unread += count;
        }
    }

    /**
     * 与修订号对账, 返回本次检测到的**新增条数**。
     *
     * <p>首次调用只记录基准, 不把历史消息算成新消息 —— 否则一进对局就会弹出"未读 12"。
     *
     * @return 上次对账以来的新增条数; 尚无基准时返回 0
     */
    public int syncRevision(long revision, long now) {
        if (this.seenRevision < 0L) {
            this.seenRevision = revision;
            return 0;
        }
        if (revision <= this.seenRevision) {
            // 修订号单调递增, 理论上不会回退; 真出现回退就重新对齐基准, 而不是报负数
            this.seenRevision = revision;
            return 0;
        }
        long delta = revision - this.seenRevision;
        this.seenRevision = revision;
        int count = delta > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int)delta;
        this.onNewMessages(count, now);
        return count;
    }

    // ==================== 最小化 / 未读 ====================

    /** 切换最小化。展开时清空未读 —— 玩家已经看到内容了。 */
    public void setMinimized(boolean value, long now) {
        this.minimized = value;
        if (!value) {
            this.unread = 0;
        }
        else {
            // 收起时若预览区正在高亮, 让它结束: 收起后看不到预览, 高亮没有意义
            this.highlightUntil = now;
        }
    }

    public void toggleMinimized(long now) {
        this.setMinimized(!this.minimized, now);
    }

    /** 手动清空未读 (展开时调用)。 */
    public void clearUnread() {
        this.unread = 0;
    }

    // ==================== 发送反馈 ====================

    /**
     * 报告一条消息已交给发送队列。
     *
     * <p>措辞刻意是"已发送"而不是"已送达": 聊天是单向广播, 服务端**不回执**,
     * 客户端无从知道别人有没有收到。声称"已送达"是编造。
     */
    public void onSent(String text, long now) {
        this.feedbackText = "Sent: " + collapse(text, PREVIEW_MAX);
        this.feedbackUntil = now + FEEDBACK_MS;
    }

    public boolean isFeedbackVisible(long now) {
        return now < this.feedbackUntil;
    }

    public String feedbackText() {
        return this.feedbackText;
    }

    /** 发送失败 (未连接等) 时的提示, 与成功提示共用同一条显示位。 */
    public void onSendRejected(String reason, long now) {
        this.feedbackText = reason == null || reason.isEmpty() ? "Not sent" : reason;
        this.feedbackUntil = now + FEEDBACK_MS;
    }

    public boolean isHighlightActive(long now) {
        return now < this.highlightUntil;
    }

    /** 高亮强度 1.0 → 0.0, 用于淡出动画; 未激活时返回 0。 */
    public float highlightFade(long now) {
        long left = this.highlightUntil - now;
        if (left <= 0L) {
            return 0.0f;
        }
        if (left >= HIGHLIGHT_MS) {
            return 1.0f;
        }
        return (float)left / (float)HIGHLIGHT_MS;
    }

    // ==================== 拖拽 ====================

    /**
     * 开始拖拽: 记录抓手与面板原点的偏移。
     *
     * <p>记录偏移而不是"把面板左上角对到指针", 否则一按下面板就会跳一下。
     */
    public void beginDrag(float pointerX, float pointerY) {
        this.dragging = true;
        this.grabDx = pointerX - this.x;
        this.grabDy = pointerY - this.y;
    }

    /**
     * 拖拽中: 更新面板位置并**钳制在屏幕内**。
     *
     * <p>钳制是必须的: 不钳制就能把面板拖出可视区, 而面板没有吸附或复位入口,
     * 玩家只能改配置文件才能拿回来。
     *
     * @param screenW 屏幕宽 (含面板自身宽度的边界)
     * @param screenH 屏幕高
     */
    public void drag(float pointerX, float pointerY, float panelW, float panelH, float screenW, float screenH) {
        if (!this.dragging) {
            return;
        }
        this.x = clamp(pointerX - this.grabDx, 0.0f, Math.max(0.0f, screenW - panelW));
        this.y = clamp(pointerY - this.grabDy, 0.0f, Math.max(0.0f, screenH - panelH));
    }

    public void endDrag() {
        this.dragging = false;
    }

    /** 直接设位置并钳制 (初始化与布局变化时用)。 */
    public void placeAt(float newX, float newY, float panelW, float panelH, float screenW, float screenH) {
        this.x = clamp(newX, 0.0f, Math.max(0.0f, screenW - panelW));
        this.y = clamp(newY, 0.0f, Math.max(0.0f, screenH - panelH));
    }

    /** 布局变化后重新钳制当前位置 (例如窗口缩小, 面板原本在右下角)。 */
    public void reclamp(float panelW, float panelH, float screenW, float screenH) {
        this.placeAt(this.x, this.y, panelW, panelH, screenW, screenH);
    }

    private static float clamp(float v, float lo, float hi) {
        if (v < lo) {
            return lo;
        }
        return v > hi ? hi : v;
    }

    // ==================== 文本处理 ====================

    /**
     * 把一条聊天压成单行预览: 换行/制表/连续空格折成一个空格, 超长截断加省略号。
     *
     * <p>聊天正文本身已被 {@code ChatMsg.sanitize} 去掉换行, 但预览是一行控件,
     * 任何残留的空白与超长文本都会撑破布局, 所以这里再收一次。
     */
    public static String collapse(String text, int max) {
        if (text == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(text.length());
        boolean lastSpace = false;
        for (int i = 0; i < text.length(); ++i) {
            char c = text.charAt(i);
            boolean space = c == ' ' || c == '\n' || c == '\r' || c == '\t';
            if (space) {
                if (!lastSpace && sb.length() > 0) {
                    sb.append(' ');
                }
                lastSpace = true;
                continue;
            }
            lastSpace = false;
            sb.append(c);
        }
        String s = sb.length() > 0 && sb.charAt(sb.length() - 1) == ' '
                ? sb.substring(0, sb.length() - 1) : sb.toString();
        if (max > 0 && s.length() > max) {
            // 末尾留一个省略号, 总长不超过 max
            return s.substring(0, Math.max(0, max - 1)) + "\u2026";
        }
        return s;
    }

    /**
     * 在两种 ARGB 颜色之间线性插值; t&lt;=0 取 from, t&gt;=1 取 to。
     *
     * <p>逐通道插值而不是"过了阈值就换色": 换色是突变, 一秒内闪一下容易被当成渲染瑕疵,
     * 淡出才读得出"有新消息"。放在这里 (而不是控件里) 是为了能被门禁覆盖 —— 控件层要
     * 字体与 GL, 在无头环境构造不出来。
     */
    public static int lerpColor(int from, int to, float t) {
        if (t <= 0.0f) {
            return from;
        }
        if (t >= 1.0f) {
            return to;
        }
        int a = lerpChannel((from >>> 24) & 0xFF, (to >>> 24) & 0xFF, t);
        int r = lerpChannel((from >>> 16) & 0xFF, (to >>> 16) & 0xFF, t);
        int g = lerpChannel((from >>> 8) & 0xFF, (to >>> 8) & 0xFF, t);
        int b = lerpChannel(from & 0xFF, to & 0xFF, t);
        return (a << 24) | (r << 16) | (g << 8) | b;
    }

    private static int lerpChannel(int from, int to, float t) {
        int v = Math.round(from + (to - from) * t);
        return v < 0 ? 0 : (v > 255 ? 255 : v);
    }

    /**
     * 频道标题文本。
     *
     * <p>刻意不在这里做本地化 (Messages 依赖 Gdx.files, 会让本类无法无头测试);
     * 控件层拿到这个枚举后自己翻译。
     */
    public static Channel channelOf(boolean connected, byte wireState) {
        if (!connected) {
            return Channel.OFFLINE;
        }
        if (wireState == 2) {
            return Channel.PLAYING;
        }
        return wireState == 1 ? Channel.PAUSED : Channel.WAITING;
    }
}
