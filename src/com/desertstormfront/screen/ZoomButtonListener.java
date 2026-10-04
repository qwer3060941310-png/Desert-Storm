/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.desertstormfront.screen.GameScreen;
import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Widget;

class ZoomButtonListener
implements ActionListener {
    final /* synthetic */ GameScreen enclosingInstance;

    ZoomButtonListener(GameScreen gameScreen) {
        this.enclosingInstance = gameScreen;
    }

    @Override
    public void onAction(Widget widget) {
        int i2 = (Integer)widget.getData();
        if (i2 == 100) {
            GameScreen.getMinimapRenderer(this.enclosingInstance).setVisible(false);
            GameScreen.getMinimapPanel(this.enclosingInstance).setExpanded(false);
        } else if (i2 == 101) {
            GameScreen gameScreen = this.enclosingInstance;
            GameScreen.setTargetZoom(gameScreen, GameScreen.getTargetZoom(gameScreen) + 0.5f);
            if (GameScreen.getTargetZoom(this.enclosingInstance) > 1.0f) {
                GameScreen.setTargetZoom(this.enclosingInstance, 1.0f);
            }
            GameScreen.getMinimapPanel(this.enclosingInstance).setZoomOutEnabled(true);
            GameScreen.getMinimapPanel(this.enclosingInstance).setZoomInEnabled(GameScreen.getTargetZoom(this.enclosingInstance) < 1.0f);
        } else if (i2 == 102) {
            GameScreen gameScreen = this.enclosingInstance;
            GameScreen.setTargetZoom(gameScreen, GameScreen.getTargetZoom(gameScreen) - 0.5f);
            if (GameScreen.getTargetZoom(this.enclosingInstance) < 0.5f) {
                GameScreen.setTargetZoom(this.enclosingInstance, 0.5f);
            }
            GameScreen.getMinimapPanel(this.enclosingInstance).setZoomOutEnabled(GameScreen.getTargetZoom(this.enclosingInstance) > 0.5f);
            GameScreen.getMinimapPanel(this.enclosingInstance).setZoomInEnabled(true);
        } else if (i2 == 200) {
            GameScreen.getMinimapRenderer(this.enclosingInstance).setVisible(true);
            GameScreen.getMinimapPanel(this.enclosingInstance).setExpanded(true);
        }
    }
}

