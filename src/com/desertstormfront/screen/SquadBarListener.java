/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.screen;

import com.desertstormfront.screen.GameScreen;
import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Widget;

class SquadBarListener
implements ActionListener {
    final /* synthetic */ GameScreen enclosingInstance;

    SquadBarListener(GameScreen gameScreen) {
        this.enclosingInstance = gameScreen;
    }

    @Override
    public void onAction(Widget widget) {
        int i2 = (Integer)widget.getData();
        GameScreen.invokeSelectUnitGroup(this.enclosingInstance, i2);
    }
}

