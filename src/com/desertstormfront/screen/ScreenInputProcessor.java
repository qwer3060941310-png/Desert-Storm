/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.badlogic.gdx.InputProcessor;
import com.desertstormfront.screen.BaseScreen;

class ScreenInputProcessor
implements InputProcessor {
    final /* synthetic */ BaseScreen screen;

    ScreenInputProcessor(BaseScreen baseScreen) {
        this.screen = baseScreen;
    }

    @Override
    public boolean touchUp(int i1, int i2, int i3, int i4) {
        if (i4 == 0) {
            BaseScreen.setTouchDownUntilFrame(this.screen, BaseScreen.getFrameCounter(this.screen));
            if (BaseScreen.getTouchDownUntilFrame(this.screen) - BaseScreen.getTouchDownFrame(this.screen) < 2) {
                BaseScreen.setTouchDownUntilFrame(this.screen, 2 + BaseScreen.getTouchDownFrame(this.screen));
            }
        }
        if (i4 != 0) {
            BaseScreen.setTouchUpUntilFrame(this.screen, BaseScreen.getFrameCounter(this.screen));
            if (BaseScreen.getTouchUpUntilFrame(this.screen) - BaseScreen.getTouchUpFrame(this.screen) < 2) {
                BaseScreen.setTouchUpUntilFrame(this.screen, 2 + BaseScreen.getTouchUpFrame(this.screen));
            }
        }
        BaseScreen.setTouchX(this.screen, i1);
        BaseScreen.setTouchY(this.screen, i2);
        return true;
    }

    @Override
    public boolean mouseMoved(int i1, int i2) {
        BaseScreen.setTouchX(this.screen, i1);
        BaseScreen.setTouchY(this.screen, i2);
        return true;
    }

    @Override
    public boolean touchDragged(int i1, int i2, int i3) {
        BaseScreen.setTouchX(this.screen, i1);
        BaseScreen.setTouchY(this.screen, i2);
        return true;
    }

    @Override
    public boolean touchDown(int i1, int i2, int i3, int i4) {
        if (i4 == 0) {
            BaseScreen.setTouchDown(this.screen, true);
            BaseScreen.setTouchDownFrame(this.screen, BaseScreen.getFrameCounter(this.screen));
            BaseScreen.setTouchDownUntilFrame(this.screen, Integer.MAX_VALUE);
        }
        if (i4 != 0) {
            BaseScreen.setTouchUp(this.screen, true);
            BaseScreen.setTouchUpFrame(this.screen, BaseScreen.getFrameCounter(this.screen));
            BaseScreen.setTouchUpUntilFrame(this.screen, Integer.MAX_VALUE);
        }
        BaseScreen.setTouchX(this.screen, i1);
        BaseScreen.setTouchY(this.screen, i2);
        return true;
    }

    /*
     * 双 libGDX 版本兼容: 桌面是旧定制 gdx.jar (scrolled(int)), Android 是现代 libGDX
     * (scrolled(float,float))。两个签名并存可同时满足两边, 详见 GameInputProcessor 的说明。
     * scrolled(int) 上不能加 @Override —— 在新 jar 下它不再覆盖任何超类型方法。
     */
    public boolean scrolled(int i1) {
        return false;
    }

    public boolean scrolled(float f1, float f2) {
        return false;
    }

    /**
     * 现代 libGDX 的手势取消回调 (旧定制 jar 里不存在这个方法)。
     *
     * 语义上按「抬起」处理: 系统手势抢占或窗口失焦会取消当前触摸, 若不清理状态,
     * 界面会一直以为手指还按着 (触摸设备上表现为按钮卡在按下态、拖拽停不下来)。
     * 因此直接复用 touchUp 的状态清理逻辑, 保证两端都不会残留按住态。
     */
    public boolean touchCancelled(int i1, int i2, int i3, int i4) {
        return this.touchUp(i1, i2, i3, i4);
    }

    @Override
    public boolean keyUp(int i1) {
        return false;
    }

    @Override
    public boolean keyTyped(char c) {
        return this.screen.keyTyped(c);
    }

    @Override
    public boolean keyDown(int i1) {
        return this.screen.keyDown(i1);
    }
}

