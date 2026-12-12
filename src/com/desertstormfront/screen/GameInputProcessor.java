/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.badlogic.gdx.InputProcessor;
import com.desertstormfront.screen.GameScene;
import com.desertstormfront.screen.GameScreen;
import com.desertstormfront.ui.hud.GuiAssets;

class GameInputProcessor
implements InputProcessor {
    final /* synthetic */ GameScreen screen;

    GameInputProcessor(GameScreen gameScreen) {
        this.screen = gameScreen;
    }

    @Override
    public boolean touchUp(int i1, int i2, int i3, int i4) {
        return false;
    }

    @Override
    public boolean mouseMoved(int i1, int i2) {
        return false;
    }

    @Override
    public boolean touchDragged(int i1, int i2, int i3) {
        return false;
    }

    @Override
    public boolean touchDown(int i1, int i2, int i3, int i4) {
        return false;
    }

    /*
     * 双 libGDX 版本兼容。
     *
     * 本工程同时存在两个 libGDX:
     *   - 桌面 (run\build.ps1 的 classpath): 旧定制 gdx.jar, Version.VERSION="1.0.0",
     *     其 InputProcessor 声明的是 scrolled(int)
     *   - Android (android/build.gradle 经 gradle 引入): 现代 libGDX, 声明的是
     *     scrolled(float, float), 接口里还有 touchCancelled
     *
     * 两个签名并存即可同时满足两边: 对任一版本, 该版本要求的方法都被覆盖, 另一个只是
     * 多出来的重载。因此在 scrolled(int) 上**不能**加 @Override —— 在新 jar 下它不再
     * 覆盖任何超类型方法, 加了会直接编译失败("方法不会覆盖或实现超类型的方法")。
     */
    public boolean scrolled(int i1) {
        return this.applyZoom(i1);
    }

    /** 现代 libGDX 的滚动回调: 取纵向分量驱动缩放, 与原 scrolled(int) 语义一致。 */
    public boolean scrolled(float f1, float f2) {
        return this.applyZoom(f2);
    }

    /**
     * 现代 libGDX 的手势取消回调 (旧定制 jar 里不存在这个方法)。
     *
     * 本处理器不持有触摸状态 (touchUp/touchDown 都是无状态返回), 因此无需清理,
     * 返回 false 与原 touchUp 保持一致。
     */
    public boolean touchCancelled(int i1, int i2, int i3, int i4) {
        return false;
    }

    /** 缩放的实际实现, 两个签名共用, 保证两端滚轮行为一致。 */
    private boolean applyZoom(float f1) {
        float f2 = GameScreen.getZoom(this.screen) * (1.0f - f1 * 0.04f);
        if (f2 < 0.5f) {
            f2 = 0.5f;
        } else if (f2 > 1.0f) {
            f2 = 1.0f;
        }
        GameScreen.setTargetZoom(this.screen, f2);
        GameScreen.getMinimapPanel(this.screen).setZoomOutEnabled(f2 > 0.5f);
        GameScreen.getMinimapPanel(this.screen).setZoomInEnabled(f2 < 1.0f);
        return true;
    }

    @Override
    public boolean keyUp(int i1) {
        return false;
    }

    @Override
    public boolean keyTyped(char c) {
        return false;
    }

    @Override
    public boolean keyDown(int i1) {
        if (i1 == 4 || i1 == 131) {
            GuiAssets.playClickSound();
            GameScreen.getSelectedUnits(this.screen).clear();
            GameScreen.getGroupBar(this.screen).collapse();
            GameScreen.invokeSetScene(this.screen, GameScene.PauseMenu);
            return true;
        }
        return false;
    }
}

