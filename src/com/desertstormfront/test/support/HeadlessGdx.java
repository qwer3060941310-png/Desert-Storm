/*
 * 无头 Gdx 支撑: 为端到端联调测试提供最小可用的 Gdx.app 与 Gdx.net。
 *
 * 真实 GameClient 走 Gdx.net.newClientSocket 建连、用 OsfLog 打日志, 而门禁环境里
 * Gdx.app / Gdx.net 都是 null。装上这两个存根后, 就能在无图形环境里驱动真实的
 * GameClient 连真实的权威服务端, 而不是退回到编解码层自测。
 */
package com.desertstormfront.test.support;

import com.badlogic.gdx.Application;
import com.badlogic.gdx.ApplicationListener;
import com.badlogic.gdx.Audio;
import com.badlogic.gdx.Files;
import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.Graphics;
import com.badlogic.gdx.Input;
import com.badlogic.gdx.LifecycleListener;
import com.badlogic.gdx.Net;
import com.badlogic.gdx.Preferences;
import com.badlogic.gdx.utils.Clipboard;

public final class HeadlessGdx {
    private HeadlessGdx() {
    }

    /** 安装 Gdx.app 与 Gdx.net; 幂等。 */
    public static void install() {
        if (Gdx.app == null) {
            Gdx.app = new StubApp();
        }
        if (Gdx.net == null) {
            Gdx.net = new HeadlessNet();
        }
    }

    /** 只实现联调必需的成员, 其余返回 null。 */
    private static final class StubApp implements Application {
        @Override
        public ApplicationListener getApplicationListener() {
            return null;
        }

        @Override
        public Graphics getGraphics() {
            return null;
        }

        @Override
        public Audio getAudio() {
            return null;
        }

        @Override
        public Input getInput() {
            return null;
        }

        @Override
        public Files getFiles() {
            return Gdx.files;
        }

        @Override
        public Net getNet() {
            return Gdx.net;
        }
        @Override
        public void log(String tag, String message) {
            System.out.println("[INFO] " + tag + ": " + message);
        }

        @Override
        public void log(String tag, String message, Throwable exception) {
            System.out.println("[INFO] " + tag + ": " + message + " :: " + exception);
        }

        @Override
        public void error(String tag, String message) {
            System.out.println("[ERROR] " + tag + ": " + message);
        }

        @Override
        public void error(String tag, String message, Throwable exception) {
            System.out.println("[ERROR] " + tag + ": " + message + " :: " + exception);
        }

        @Override
        public void debug(String tag, String message) {
        }

        @Override
        public void debug(String tag, String message, Throwable exception) {
        }

        @Override
        public void setLogLevel(int logLevel) {
        }

        @Override
        public int getLogLevel() {
            return LOG_INFO;
        }

        @Override
        public ApplicationType getType() {
            return ApplicationType.Desktop;
        }

        @Override
        public int getVersion() {
            return 0;
        }

        @Override
        public long getJavaHeap() {
            return Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
        }

        @Override
        public long getNativeHeap() {
            return this.getJavaHeap();
        }

        @Override
        public Preferences getPreferences(String name) {
            return null;
        }

        @Override
        public Clipboard getClipboard() {
            return null;
        }

        @Override
        public void postRunnable(Runnable runnable) {
            runnable.run();
        }

        @Override
        public void exit() {
        }

        @Override
        public void addLifecycleListener(LifecycleListener listener) {
        }

        @Override
        public void removeLifecycleListener(LifecycleListener listener) {
        }
    }
}
