/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ui.hud;

import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.ButtonStyle;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.GlTexture;
import com.desertstormfront.ui.Image;
import com.desertstormfront.ui.TextureRegion;

public final class MinimapPanel
extends Container {
    private Container expandedContainer = new Container();
    private Container collapsedContainer;
    private Button zoomInButton;
    private Button zoomOutButton;

    public MinimapPanel(GlTexture glTexture) {
        this.addChild(this.expandedContainer);
        Image image = new Image(new TextureRegion(0, 825, 255, 138));
        this.expandedContainer.addChild(image);
        Button button = new Button(new ButtonStyle(new int[]{388, 437, 486, 486}, new int[]{933, 933, 933, 933}, 48, 24));
        button.setData(100);
        button.setX(187.0f);
        button.setY(10.0f);
        this.expandedContainer.addChild(button);
        this.zoomInButton = new Button(new ButtonStyle(new int[]{256, 289, 322, 355}, new int[]{950, 950, 950, 950}, 32, 16));
        this.zoomInButton.setData(101);
        this.zoomInButton.setX(46.0f);
        this.zoomInButton.setY(26.0f);
        this.expandedContainer.addChild(this.zoomInButton);
        this.zoomOutButton = new Button(new ButtonStyle(new int[]{256, 289, 322, 355}, new int[]{933, 933, 933, 933}, 32, 16));
        this.zoomOutButton.setData(102);
        this.zoomOutButton.setX(183.0f);
        this.zoomOutButton.setY(86.0f);
        this.expandedContainer.addChild(this.zoomOutButton);
        this.collapsedContainer = new Container();
        this.addChild(this.collapsedContainer);
        Image image2 = new Image(new TextureRegion(256, 825, 109, 61));
        image2.setX(146.0f);
        this.collapsedContainer.addChild(image2);
        Button button2 = new Button(new ButtonStyle(new int[]{486, 535, 388, 388}, new int[]{933, 933, 933, 933}, 48, 24));
        button2.setData(200);
        button2.setX(187.0f);
        button2.setY(10.0f);
        this.collapsedContainer.addChild(button2);
        this.pack();
    }

    public boolean isExpanded() {
        return this.expandedContainer.isVisible();
    }

    public void setExpanded(boolean bl) {
        this.expandedContainer.setVisible(bl);
        this.collapsedContainer.setVisible(!bl);
    }

    public void setZoomInEnabled(boolean bl) {
        this.zoomInButton.setEnabled(bl);
    }

    public void setZoomOutEnabled(boolean bl) {
        this.zoomOutButton.setEnabled(bl);
    }

    @Override
    public boolean contains(float f1, float f2) {
        if (this.isExpanded()) {
            return f1 >= this.getX() + 20.0f && f2 >= this.getY() && f1 < this.getX() + this.getWidth() && f2 < this.getY() + this.getHeight() - 20.0f;
        }
        return f1 >= this.getX() + 184.0f && f2 >= this.getY() && f1 < this.getX() + this.getWidth() && f2 < this.getY() + this.getHeight() - 102.0f;
    }
}

