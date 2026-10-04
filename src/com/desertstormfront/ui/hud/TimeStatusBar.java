/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ui.hud;

import com.desertstormfront.app.support.TextFormatter;
import com.desertstormfront.ui.Align;
import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.ButtonStyle;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.Image;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.TextureRegion;
import com.desertstormfront.ui.hud.GuiAssets;

public final class TimeStatusBar
extends Container {
    private Label timeLabel;
    private Label captionLabel;

    public TimeStatusBar(boolean bl, boolean bl2) {
        Image image = bl || bl2 ? new Image(new TextureRegion(0, 0, 207, 109)) : new Image(new TextureRegion(0, 0, 207, 51));
        this.addChild(image);
        this.timeLabel = new Label(GuiAssets.getFontDungeon34());
        this.timeLabel.a(-6250336);
        this.timeLabel.setX(0.0f);
        this.timeLabel.setY(-2.0f);
        this.timeLabel.setMaxWidth(185);
        this.timeLabel.setAlign(Align.RIGHT);
        this.addChild(this.timeLabel);
        this.captionLabel = new Label(GuiAssets.getFontDungeon25());
        this.captionLabel.a(-6250336);
        this.captionLabel.setX(46.0f);
        this.captionLabel.setY(56.0f);
        this.captionLabel.setMaxWidth(88);
        this.captionLabel.setAlign(Align.LEFT);
        this.addChild(this.captionLabel);
        int[] nArray = new int[4];
        nArray[1] = 50;
        nArray[2] = 100;
        nArray[3] = 150;
        Button button = new Button(new ButtonStyle(nArray, new int[]{110, 110, 110, 110}, 49, 49));
        button.setX(-2.0f);
        button.setY(-3.0f);
        this.addChild(button);
        this.pack();
    }

    public void setGameTime(long l1) {
        this.timeLabel.setText(TextFormatter.formatAmount(l1));
    }

    public void setResourceAmount(float f1) {
        this.captionLabel.setText(TextFormatter.formatTime(f1));
    }
}

