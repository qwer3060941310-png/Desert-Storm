/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.desertstormfront.game.model.Unit;
import com.desertstormfront.screen.GameScene;
import com.desertstormfront.screen.GameScreen;
import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.ui.hud.GuiAssets;

class UnitPanelListener
implements ActionListener {
    final /* synthetic */ GameScreen enclosingInstance;

    UnitPanelListener(GameScreen gameScreen) {
        this.enclosingInstance = gameScreen;
    }

    @Override
    public void onAction(Widget widget) {
        Unit unit = (Unit)GameScreen.getSelectedUnits(this.enclosingInstance).get(0);
        int i3 = (Integer)widget.getData();
        if (i3 == -10000) {
            GameScreen.getTutorialHintBox(this.enclosingInstance).notifyStepEvent("ClosePanel");
            GameScreen.getSelectedUnits(this.enclosingInstance).clear();
            GameScreen.getGroupBar(this.enclosingInstance).collapse();
            GameScreen.invokeSetScene(this.enclosingInstance, GameScene.Default);
            GuiAssets.playClickSound();
        } else if (i3 == 11000) {
            GameScreen.invokeCommandUngroup(this.enclosingInstance);
        } else if (i3 == 0) {
            GameScreen.invokeSetScene(this.enclosingInstance, GameScene.Attack);
            GuiAssets.playClickSound();
        } else if (i3 == 1) {
            GameScreen.invokeCommandPatrol(this.enclosingInstance);
        } else if (i3 == 2) {
            GameScreen.invokeCommandRepair(this.enclosingInstance);
        } else if (i3 == 3) {
            GameScreen.getUnitCommander(this.enclosingInstance).setAuto(unit);
            GameScreen.getSelectedUnits(this.enclosingInstance).clear();
            GameScreen.getGroupBar(this.enclosingInstance).collapse();
            GameScreen.invokeSetScene(this.enclosingInstance, GameScene.Default);
            this.enclosingInstance.getAudio().playOk();
        } else {
            GameScreen.invokeCommandStop(this.enclosingInstance);
        }
    }
}

