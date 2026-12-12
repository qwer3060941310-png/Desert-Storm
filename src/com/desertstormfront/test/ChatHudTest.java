/*
 * 悬浮聊天 HUD 的门禁: 聊天记录 (ChatLog)、HUD 状态机 (ChatHudState) 与
 * 「谁正在输入」(TypingTracker)。
 *
 * == 为什么只测这两层 ==
 * 控件层 (ChatHud) 要字体与 GL, Gdx.graphics 为 null 时根本构造不出来, 所以它无法进门禁
 * —— 这也是整个 ui/hud 包此前没有任何无头测试的原因。因此把逻辑剥到 ChatHudState /
 * ChatLog 里, 让**最容易写错又最难肉眼发现**的部分可测:
 *
 *   1. 未读计数用**单调修订号**对账, 不能用消息条数 —— 条数会因保留期裁剪而减少,
 *      前后差值成负数, 于是新消息被误判成"没有变化"。这里用"插入 > 上限条数 + 跨越保留期"
 *      的组合把这条钉死 (条数不变而消息已换)。
 *   2. 首次对账只记基准, 不把历史消息当成未读 —— 否则一进对局就弹"未读 12"。
 *   3. 未读只在**最小化**时累加; 展开时消息就在眼前。
 *   4. 拖拽必须钳制在屏幕内 —— 不钳制就能把面板拖出可视区, 而面板没有复位入口,
 *      玩家只能改配置文件才能拿回来。
 *   5. 预览必须压成单行并截断 —— 一行控件里塞进多行文本会把布局撑破。
 *   6. 「输入中」的活跃集合只在**真的变了**时推进修订号: 同一人每 2s 重复上报
 *      (上行节流间隔) 只是刷新时间戳, 不能算变化, 否则调用方每 2 秒就被通知一次;
 *      而超时消失、以及超时后重新出现, 都必须算变化。这条与未读那条是同源的:
 *      判定"有没有变化"只能看单调量, 人数/条数都会减少。
 *
 * 无头、离线、零外部依赖。
 */
package com.desertstormfront.test;

import com.desertstormfront.session.client.ChatLog;
import com.desertstormfront.session.client.TypingTracker;
import com.desertstormfront.ui.hud.ChatHudState;

public final class ChatHudTest {
    private ChatHudTest() {
    }

    public static void main(String[] args) {
        chatLog();
        revisionAccounting();
        unreadRules();
        timers();
        dragging();
        previewText();
        typingTracker();

        Assert.report("CHATHUD", "chat log + hud state pinned");
    }

    // ==================== 1. 聊天记录 ====================

    private static void chatLog() {
        // 读方法 (recent/latest/text) 一律用真实时钟做保留期裁剪, 只有 append 接受注入时刻
        // —— 因为它记录的是"这条消息何时到达"。所以这里的时刻必须基于真实 now 计算,
        // 否则刚写入的条目会被立刻当成过期而裁掉。
        long now = System.currentTimeMillis();

        ChatLog log = new ChatLog();
        Assert.check("empty log has no latest", log.latest() == null);
        Assert.equal("empty log revision", Long.valueOf(log.revision()), Long.valueOf(0L));
        Assert.equal("empty recent returns empty", Integer.valueOf(log.recent(3).length), Integer.valueOf(0));

        // 先放一条已过期的 (它在索引 0, 即"最旧"), 再放两条新鲜的
        log.append("stale", now - ChatLog.RETENTION_MS - 5000L);
        log.append("first", now - 1000L);
        log.append("second", now);
        Assert.equal("revision counts every append", Long.valueOf(log.revision()), Long.valueOf(3L));

        String[] r = log.recent(5);
        Assert.equal("stale entry trimmed away", Integer.valueOf(r.length), Integer.valueOf(2));
        Assert.equal("recent is newest-first", r[0], "second");
        Assert.equal("recent second entry", r[1], "first");
        Assert.equal("latest is the newest", log.latest(), "second");
        Assert.check("recent(0) is empty", log.recent(0).length == 0);
        Assert.check("recent(-1) is empty", log.recent(-1).length == 0);
        Assert.equal("recent caps at size", Integer.valueOf(log.recent(99).length), Integer.valueOf(2));

        // 拼接文本与旧的 getChatText 行为一致: 最新在最上, 每条以换行收尾
        Assert.equal("joined text newest-first", log.text(), "second\nfirst\n");

        // 空串被忽略 (ChatMsg.sanitize 可能产出空串)
        log.append("", now);
        log.append(null, now);
        Assert.equal("blank messages ignored", Long.valueOf(log.revision()), Long.valueOf(3L));
        Assert.equal("blank messages not stored", Integer.valueOf(log.recent(99).length), Integer.valueOf(2));

        // 全部过期: 记录清空, 但修订号不回退 (HUD 靠它判新消息, 回退会被误读成"没有变化")
        ChatLog old = new ChatLog();
        old.append("gone", now - ChatLog.RETENTION_MS - 5000L);
        Assert.check("all-stale log trims to nothing", old.recent(5).length == 0);
        Assert.equal("revision survives trimming", Long.valueOf(old.revision()), Long.valueOf(1L));
        Assert.equal("trimmed joined text", old.text(), "");
    }

    /** 条数会因裁剪而"不变或减少", 修订号不会 —— 这正是 HUD 必须用修订号的原因。 */
    private static void revisionAccounting() {
        long now = System.currentTimeMillis();
        ChatLog log = new ChatLog();
        // 灌到超过上限 (ChatLog 内 MAX_ENTRIES = 64), 让条数触顶
        for (int i = 0; i < 70; ++i) {
            log.append("m" + i, now);
        }
        int size = log.recent(1000).length;
        long rev = log.revision();
        Assert.check("entry count is capped", size <= 64);
        Assert.equal("revision equals messages appended", Long.valueOf(rev), Long.valueOf(70L));

        // 再追加: 条数不变 (淘汰一条、补进一条), 若用条数判断就会漏掉这条新消息
        log.append("newest", now);
        Assert.equal("count stays capped", Integer.valueOf(log.recent(1000).length), Integer.valueOf(size));
        Assert.check("revision still grew although count did not",
                log.revision() == rev + 1L);
        Assert.equal("newest is visible", log.latest(), "newest");
    }

    // ==================== 2. 未读规则 ====================

    private static void unreadRules() {
        ChatHudState s = new ChatHudState();
        Assert.check("starts expanded", !s.isMinimized());
        Assert.equal("starts with no unread", Integer.valueOf(s.unread()), Integer.valueOf(0));

        // 首次对账只记基准: 否则进对局瞬间就会显示历史消息条数
        Assert.equal("first sync reports nothing", Integer.valueOf(s.syncRevision(7L, 100L)), Integer.valueOf(0));
        Assert.equal("first sync leaves unread at zero", Integer.valueOf(s.unread()), Integer.valueOf(0));

        // 展开状态下新消息不累加未读 (消息就在眼前)
        Assert.equal("expanded new messages detected", Integer.valueOf(s.syncRevision(10L, 200L)), Integer.valueOf(3));
        Assert.equal("expanded does not count unread", Integer.valueOf(s.unread()), Integer.valueOf(0));
        Assert.check("expanded still highlights", s.isHighlightActive(200L));

        // 收起后才累加
        s.setMinimized(true, 300L);
        Assert.equal("minimized new messages", Integer.valueOf(s.syncRevision(12L, 400L)), Integer.valueOf(2));
        Assert.equal("minimized counts unread", Integer.valueOf(s.unread()), Integer.valueOf(2));
        Assert.equal("unread keeps accumulating", Integer.valueOf(s.syncRevision(15L, 500L)), Integer.valueOf(3));
        Assert.equal("unread total", Integer.valueOf(s.unread()), Integer.valueOf(5));

        // 展开即清空
        s.setMinimized(false, 600L);
        Assert.equal("expanding clears unread", Integer.valueOf(s.unread()), Integer.valueOf(0));

        // 修订号回退 (理论上不该发生) 只重新对齐, 不报负数
        Assert.equal("backwards revision reports nothing", Integer.valueOf(s.syncRevision(3L, 700L)), Integer.valueOf(0));
        Assert.check("backwards revision re-baselines", s.syncRevision(5L, 800L) == 2);
    }

    // ==================== 3. 计时窗口 ====================

    private static void timers() {
        ChatHudState s = new ChatHudState();
        long now = 10000L;
        s.onNewMessages(1, now);
        Assert.check("highlight active right away", s.isHighlightActive(now));
        Assert.check("highlight still active inside the window",
                s.isHighlightActive(now + ChatHudState.HIGHLIGHT_MS - 1L));
        Assert.check("highlight expires at the boundary",
                !s.isHighlightActive(now + ChatHudState.HIGHLIGHT_MS));
        Assert.check("fade is full at start", s.highlightFade(now) > 0.99f);
        Assert.check("fade is zero after the window",
                s.highlightFade(now + ChatHudState.HIGHLIGHT_MS) == 0.0f);
        float mid = s.highlightFade(now + ChatHudState.HIGHLIGHT_MS / 2L);
        Assert.check("fade decreases monotonically", mid > 0.0f && mid < 1.0f);

        s.onSent("hello there", now);
        Assert.check("send feedback visible", s.isFeedbackVisible(now));
        Assert.check("send feedback says sent", s.feedbackText().startsWith("Sent:"));
        Assert.check("send feedback expires",
                !s.isFeedbackVisible(now + ChatHudState.FEEDBACK_MS));

        // 未连接时必须是"未发送", 不能复用成功措辞
        s.onSendRejected("Not sent (offline)", now);
        Assert.check("rejected feedback does not claim success",
                !s.feedbackText().startsWith("Sent:"));

        // 计数 <=0 不产生任何状态变化 (避免空闲帧反复刷新计时)
        ChatHudState t = new ChatHudState();
        t.onNewMessages(0, now);
        Assert.check("zero messages do not highlight", !t.isHighlightActive(now));
        t.onNewMessages(-3, now);
        Assert.check("negative messages do not highlight", !t.isHighlightActive(now));
    }

    // ==================== 4. 拖拽与钳制 ====================

    private static void dragging() {
        ChatHudState s = new ChatHudState();
        s.placeAt(100.0f, 100.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("placed x", Float.valueOf(s.x()), Float.valueOf(100.0f));
        Assert.equal("placed y", Float.valueOf(s.y()), Float.valueOf(100.0f));

        // 未开始拖拽时 drag 不应移动面板 (否则一按下就跳)
        s.drag(500.0f, 500.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("drag without begin does nothing", Float.valueOf(s.x()), Float.valueOf(100.0f));

        // 从面板内某点开始拖, 抓手偏移要被记住
        s.beginDrag(120.0f, 130.0f);
        Assert.check("dragging flag set", s.isDragging());
        s.drag(300.0f, 200.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("x follows pointer minus grab offset", Float.valueOf(s.x()), Float.valueOf(280.0f));
        Assert.equal("y follows pointer minus grab offset", Float.valueOf(s.y()), Float.valueOf(170.0f));

        // 拖到屏幕外必须被钳制回可视区
        s.drag(-500.0f, -500.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("clamped to left", Float.valueOf(s.x()), Float.valueOf(0.0f));
        Assert.equal("clamped to bottom", Float.valueOf(s.y()), Float.valueOf(0.0f));
        s.drag(5000.0f, 5000.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("clamped to right edge", Float.valueOf(s.x()), Float.valueOf(540.0f));
        Assert.equal("clamped to top edge", Float.valueOf(s.y()), Float.valueOf(550.0f));

        s.endDrag();
        Assert.check("dragging flag cleared", !s.isDragging());
        s.drag(10.0f, 10.0f, 260.0f, 50.0f, 800.0f, 600.0f);
        Assert.equal("no movement after endDrag", Float.valueOf(s.x()), Float.valueOf(540.0f));

        // 屏幕比面板还小: 不能算出负的上界, 也不能抛异常
        ChatHudState tiny = new ChatHudState();
        tiny.placeAt(50.0f, 50.0f, 300.0f, 190.0f, 120.0f, 100.0f);
        Assert.equal("degenerate screen pins to origin x", Float.valueOf(tiny.x()), Float.valueOf(0.0f));
        Assert.equal("degenerate screen pins to origin y", Float.valueOf(tiny.y()), Float.valueOf(0.0f));

        // 窗口缩小后重钳制: 原本在右下角的面板必须被拉回可见区
        ChatHudState re = new ChatHudState();
        re.placeAt(600.0f, 500.0f, 300.0f, 190.0f, 1000.0f, 800.0f);
        re.reclamp(300.0f, 190.0f, 400.0f, 300.0f);
        Assert.equal("reclamped x", Float.valueOf(re.x()), Float.valueOf(100.0f));
        Assert.equal("reclamped y", Float.valueOf(re.y()), Float.valueOf(110.0f));
    }

    // ==================== 5. 预览文本 ====================

    private static void previewText() {
        Assert.equal("newlines collapse", ChatHudState.collapse("a\nb", 42), "a b");
        Assert.equal("tabs collapse", ChatHudState.collapse("a\tb", 42), "a b");
        Assert.equal("runs of spaces collapse", ChatHudState.collapse("a     b", 42), "a b");
        Assert.equal("trimmed", ChatHudState.collapse("   a   ", 42), "a");
        Assert.equal("null is empty", ChatHudState.collapse(null, 42), "");
        Assert.equal("empty stays empty", ChatHudState.collapse("", 42), "");
        Assert.equal("whitespace-only is empty", ChatHudState.collapse("  \n\t ", 42), "");

        String longText = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ";
        String cut = ChatHudState.collapse(longText, 10);
        Assert.equal("truncated to max", Integer.valueOf(cut.length()), Integer.valueOf(10));
        Assert.check("truncation marked with an ellipsis", cut.charAt(9) == '\u2026');
        Assert.equal("short text untouched", ChatHudState.collapse("hi", 10), "hi");
        Assert.equal("exact length untouched", ChatHudState.collapse("0123456789", 10), "0123456789");

        // 高亮淡出的颜色插值: 端点必须精确, 中间必须落在两者之间 (否则不是"动画"而是突变)
        int from = 0xFF102030;
        int to = 0xFFFFE000;
        Assert.equal("lerp t=0 is the base colour", Integer.valueOf(ChatHudState.lerpColor(from, to, 0.0f)), Integer.valueOf(from));
        Assert.equal("lerp t=1 is the highlight colour", Integer.valueOf(ChatHudState.lerpColor(from, to, 1.0f)), Integer.valueOf(to));
        Assert.check("lerp clamps below 0", ChatHudState.lerpColor(from, to, -2.0f) == from);
        Assert.check("lerp clamps above 1", ChatHudState.lerpColor(from, to, 2.0f) == to);
        int mid = ChatHudState.lerpColor(from, to, 0.5f);
        Assert.check("lerp mid is between the endpoints", mid != from && mid != to);
        Assert.check("lerp mid keeps alpha", ((mid >>> 24) & 0xFF) == 0xFF);
        // 通道不得溢出到相邻通道: 低字节插值结果必须落在两个低字节之间
        int midByte = mid & 0xFF;
        Assert.check("green channel interpolates inside the range",
                midByte >= Math.min(from & 0xFF, to & 0xFF) && midByte <= Math.max(from & 0xFF, to & 0xFF));

        // 频道映射: 只表达协议真实支持的状态。注意频道与"输入中"是两件独立的事 ——
        // 前者来自 LobbyState 的 SYNC 状态 (In Game / Paused / Waiting / Offline),
        // 后者来自 TYPING 帧, 由 TypingTracker 单独维护, 不混进这个枚举。
        Assert.check("disconnected is offline",
                ChatHudState.channelOf(false, (byte)2) == ChatHudState.Channel.OFFLINE);
        Assert.check("state 2 is playing",
                ChatHudState.channelOf(true, (byte)2) == ChatHudState.Channel.PLAYING);
        Assert.check("state 1 is paused",
                ChatHudState.channelOf(true, (byte)1) == ChatHudState.Channel.PAUSED);
        Assert.check("state 0 is waiting",
                ChatHudState.channelOf(true, (byte)0) == ChatHudState.Channel.WAITING);
        // 未知状态值按等待处理, 不抛异常
        Assert.check("unknown state falls back to waiting",
                ChatHudState.channelOf(true, (byte)9) == ChatHudState.Channel.WAITING);
    }

    // ==================== 7. 「谁正在输入」 ====================

    private static void typingTracker() {
        final long t0 = 1000000L;
        final long ttl = TypingTracker.TIMEOUT_MS;
        final TypingTracker tr = new TypingTracker();

        Assert.equal("empty at start", tr.joined(t0, ", "), "");
        Assert.equal("a fresh table has revision 0", Long.valueOf(tr.revision()), Long.valueOf(0L));

        tr.note("Alice", t0);
        Assert.equal("one typer", Integer.valueOf(tr.count(t0)), Integer.valueOf(1));
        long afterFirst = tr.revision();
        Assert.check("the first typer bumps the revision", afterFirst > 0L);

        // 关键: 活跃期内重复上报只刷新时间戳, **不能**推进修订号。上行每
        // TYPING_MIN_INTERVAL_MS 就上报一次, 若这里也 +1, 调用方每 2 秒就会收到一次
        // "状态变了", 任何基于修订号的提示 (闪烁/音效/强制重绘) 都会被反复误触发。
        tr.note("Alice", t0 + 2000L);
        tr.note("Alice", t0 + 4000L);
        Assert.equal("still one typer", Integer.valueOf(tr.count(t0 + 4000L)), Integer.valueOf(1));
        Assert.equal("repeat reports do not bump the revision",
                Long.valueOf(tr.revision()), Long.valueOf(afterFirst));

        // 超时边界: 活跃区间是 [last, last + TIMEOUT_MS), 恰好到点即视为已停止。
        // 若写成"严格大于", 每一秒不差地重发就会出现一帧空档, 表现为指示闪一下。
        long last = t0 + 4000L;
        Assert.equal("still typing one ms before the timeout",
                Integer.valueOf(tr.count(last + ttl - 1L)), Integer.valueOf(1));
        Assert.equal("gone exactly at the timeout",
                Integer.valueOf(tr.count(last + ttl)), Integer.valueOf(0));
        long afterExpiry = tr.revision();
        Assert.check("expiry bumps the revision (that is the stop signal)", afterExpiry > afterFirst);

        // 超时之后又出现 = 一次真实的状态变化, 必须再推进一次
        long back = last + ttl + 1L;
        tr.note("Alice", back);
        Assert.equal("reappearance shows again", Integer.valueOf(tr.count(back)), Integer.valueOf(1));
        Assert.check("reappearance bumps the revision", tr.revision() > afterExpiry);

        // 顺序稳定: 状态行里的名单不能逐帧跳动, 所以按首次出现顺序而不是名字排序
        tr.clear();
        tr.note("Bob", t0);
        tr.note("Alice", t0 + 1L);
        Assert.equal("insertion order kept", tr.joined(t0 + 2L, ", "), "Bob, Alice");
        tr.note("Bob", t0 + 3L);
        Assert.equal("re-reporting does not reorder", tr.joined(t0 + 4L, ", "), "Bob, Alice");
        Assert.equal("custom separator", tr.joined(t0 + 5L, " / "), "Bob / Alice");

        // 人数相同不等于没有变化: 一个超时消失、另一个同时开始输入, 人数据然是 1。
        // 所以"有没有变化"只能看修订号 —— 与未读那条教训同源。
        tr.clear();
        tr.note("Alice", t0);
        long beforeSwap = tr.revision();
        tr.note("Bob", t0 + ttl);
        Assert.equal("count stays 1 across a swap",
                Integer.valueOf(tr.count(t0 + ttl)), Integer.valueOf(1));
        Assert.check("but the revision moved", tr.revision() > beforeSwap);

        // clear: 空表再清是 no-op, 不能无谓推进修订号 (换局时会调用一次)
        tr.clear();
        long afterClear = tr.revision();
        Assert.equal("cleared", Integer.valueOf(tr.count(t0)), Integer.valueOf(0));
        tr.clear();
        Assert.equal("clearing an empty table is a no-op",
                Long.valueOf(tr.revision()), Long.valueOf(afterClear));

        // 空名/null 一律忽略 (线上服务端若名字为空, 状态行不应出现空占位)
        tr.note(null, t0);
        tr.note("", t0);
        Assert.equal("empty names ignored", Integer.valueOf(tr.count(t0)), Integer.valueOf(0));
        Assert.equal("junk does not bump the revision",
                Long.valueOf(tr.revision()), Long.valueOf(afterClear));

        // 有界: 异常/被替换过的服务端灌大量名字不能把表撑到无界
        for (int i = 0; i < 64; ++i) {
            tr.note("p" + i, t0);
        }
        int capped = tr.count(t0);
        Assert.check("tracked names are bounded", capped < 64);
        tr.note("p999", t0);
        Assert.equal("the cap holds", Integer.valueOf(tr.count(t0)), Integer.valueOf(capped));
    }
}
