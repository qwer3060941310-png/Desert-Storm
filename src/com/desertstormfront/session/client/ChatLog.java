/*
 * 对局内聊天的本地记录: 保留最近若干条, 并按保留期裁剪。
 *
 * == 为什么单独一个类 ==
 * 聊天记录原先内嵌在 GameClient 里 (chatMessages/chatTimes + 懒裁剪), 只有"拼成一整段
 * 大字符串"这一个出口, 且字段私有。悬浮聊天 HUD 需要两样它给不了的东西:
 *   1. 单调递增的修订号 —— 用于判断"这一帧有没有新消息", 从而累加未读、触发高亮。
 *      不能用消息条数代替: 条数会因裁剪而减少, 前后差值可能是负数。
 *   2. 逐条快照 —— 用于显示"最近一条消息预览"。
 *
 * 抽出来还有一个更实际的理由: 这个类是**纯逻辑**, 不碰 Widget / 字体 / Gdx, 因此可以在
 * 无头门禁里被完整覆盖。整个 ui/hud 包没有无头测试先例 (字体与 GL 都需要图形环境),
 * 把可测的部分从控件里剥出来是唯一能真正钉住行为的办法。
 *
 * == 线程模型 ==
 * 读线程 append, 渲染线程读。所有方法都自持锁, 调用方不需要额外同步。
 */
package com.desertstormfront.session.client;

import java.util.ArrayList;
import java.util.List;

public final class ChatLog {
    /** 本地保留时长: 与原先 GameClient 内的常量一致。 */
    public static final long RETENTION_MS = 20000L;
    /** 上限条数, 防止长时间对局里无界增长 (保留期通常先到, 这只是兜底)。 */
    private static final int MAX_ENTRIES = 64;

    private final Object lock = new Object();
    private final List<Long> times = new ArrayList<Long>(32);
    private final List<String> messages = new ArrayList<String>(32);
    /** 每追加一条 +1, 单调递增, 裁剪不会让它回退。 */
    private long revision;
    private String joined = "";

    /**
     * 追加一条消息。
     *
     * @param text 已由 {@code ChatMsg.sanitize} 清洗过的文本; 空串被忽略
     * @param now  当前时刻 (毫秒), 由调用方传入以便测试注入
     */
    public void append(String text, long now) {
        if (text == null || text.isEmpty()) {
            return;
        }
        synchronized (this.lock) {
            this.times.add(Long.valueOf(now));
            this.messages.add(text);
            this.joined = text + "\n" + this.joined;
            ++this.revision;
            this.trimLocked(now);
        }
    }

    /** 修订号: 每收到一条消息 +1。调用方据此判断有无新消息。 */
    public long revision() {
        synchronized (this.lock) {
            return this.revision;
        }
    }

    /** 当前条数 (裁剪后)。 */
    public int size() {
        synchronized (this.lock) {
            this.trimLocked(System.currentTimeMillis());
            return this.messages.size();
        }
    }

    /**
     * 最近若干条, **最新在前**。
     *
     * @param max 最多返回条数; <=0 时返回空数组
     */
    public String[] recent(int max) {
        if (max <= 0) {
            return new String[0];
        }
        synchronized (this.lock) {
            this.trimLocked(System.currentTimeMillis());
            int n = Math.min(max, this.messages.size());
            String[] out = new String[n];
            for (int i = 0; i < n; ++i) {
                // messages 是最旧在前, 所以从尾部往回取
                out[i] = this.messages.get(this.messages.size() - 1 - i);
            }
            return out;
        }
    }

    /** 最新一条; 空记录返回 null。 */
    public String latest() {
        String[] arr = this.recent(1);
        return arr.length == 0 ? null : arr[0];
    }

    /**
     * 拼接文本 (最新在最上, 每条以换行收尾)。
     *
     * <p>界面已改用 {@link #recent(int)} 逐条渲染, 因此这里在生产代码里暂无调用方;
     * 保留它是因为它固化了原先 {@code GameClient.getChatText()} 的输出格式 —— 那个格式被
     * 换行与控制字符的分隔规则依赖, 由门禁断言钉住, 免得日后要做"完整记录"视图时又要
     * 反推一遍。
     */
    public String text() {
        synchronized (this.lock) {
            this.trimLocked(System.currentTimeMillis());
            return this.joined;
        }
    }

    /** 保留期裁剪 + 上限裁剪; 只在真的裁掉东西时才重建拼接串。 */
    private void trimLocked(long now) {
        long threshold = now - RETENTION_MS;
        boolean changed = false;
        while (!this.times.isEmpty() && this.times.get(0).longValue() < threshold) {
            this.times.remove(0);
            this.messages.remove(0);
            changed = true;
        }
        while (this.messages.size() > MAX_ENTRIES) {
            this.times.remove(0);
            this.messages.remove(0);
            changed = true;
        }
        if (changed) {
            StringBuilder sb = new StringBuilder();
            // 最新的在最上: 从尾部往头部拼
            for (int i = this.messages.size() - 1; i >= 0; --i) {
                sb.append(this.messages.get(i)).append('\n');
            }
            this.joined = sb.toString();
        }
    }
}
