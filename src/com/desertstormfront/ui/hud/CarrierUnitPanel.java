/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ui.hud;

import com.desertstormfront.command.UnitCommander;
import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitList;
import com.desertstormfront.game.model.UnitOrderMode;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.ui.Align;
import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.ButtonStyle;
import com.desertstormfront.ui.Container;
import com.desertstormfront.ui.Image;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.TextureRegion;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.ui.hud.GuiAssets;
import com.desertstormfront.ui.hud.UnitPanelBase;
import com.noblemaster.lib.i18n.Messages;
import java.util.ArrayList;
import java.util.List;

public final class CarrierUnitPanel
extends UnitPanelBase {
    private List buttons;
    private List slotIcons;
    private List slotHealthBars;
    private List emptySlotIndicators;
    private List lockedSlotIndicators;
    private long lastVisibleTime;

    public CarrierUnitPanel(UnitCommander unitCommander) {
        super(unitCommander, new TextureRegion[]{new TextureRegion(511, 0, 224, 388)});
        int i9;
        int i8;
        Button button;
        Widget widget;
        Image image;
        Widget widget2;
        boolean i2 = GameConfig.isDarkTheme();
        this.buttons = new ArrayList();
        this.slotIcons = new ArrayList();
        this.slotHealthBars = new ArrayList();
        this.emptySlotIndicators = new ArrayList();
        this.lockedSlotIndicators = new ArrayList();
        int i3 = 0;
        while (i3 < commandLabels.length) {
            widget2 = new Container();
            image = new Image(commandIcons[i3]);
            image.setX(11.0f);
            image.setY(4.0f);
            ((Container)widget2).addChild(image);
            widget = i2 ? new Label(GuiAssets.getDefaultFont(), true) : new Label(GuiAssets.getFontDokchampa15());
            widget.setX(0.0f);
            widget.setY((float)(29 + (i2 ? 4 : 0)));
            ((Label)widget).a(-268435456);
            ((Label)widget).setText(i2 ? Messages.get(commandLabels[i3]) : Messages.getFallback(commandLabels[i3]));
            ((Label)widget).setMaxWidth(GuiAssets.getUnitSlotButtonStyle().width);
            ((Label)widget).setAlign(Align.CENTER);
            ((Container)widget2).addChild(widget);
            button = new Button(GuiAssets.getUnitSlotButtonStyle().copy(), widget2);
            button.setData(i3);
            i8 = i3 < 3 ? i3 : i3 - 1;
            i9 = 4 + i8 % 2 * (GuiAssets.getUnitSlotButtonStyle().width + 7);
            int n = 88 + i8 / 2 * (GuiAssets.getUnitSlotButtonStyle().height + 8);
            button.setX(i9);
            button.setY((float)n);
            this.addChild(button);
            this.buttons.add(button);
            ++i3;
        }
        i3 = 0;
        while (i3 < 6) {
            widget2 = new Image(new TextureRegion());
            widget2.setX(1.0f);
            widget2.setY(0.0f);
            this.slotIcons.add(widget2);
            image = new Image(new TextureRegion(0, 0, 80, 48));
            image.setX(0.0f);
            image.setY(0.0f);
            this.slotHealthBars.add(image);
            widget = new Container();
            ((Container)widget).addChild(image);
            ((Container)widget).addChild(widget2);
            button = new Button(GuiAssets.getUnitSlotButtonStyle().copy(), widget);
            button.setData(-i3 - 1);
            i8 = 4 + i3 % 2 * (GuiAssets.getUnitSlotButtonStyle().width + 7);
            i9 = 204 + i3 / 2 * (GuiAssets.getUnitSlotButtonStyle().height + 8);
            button.setX(i8);
            button.setY((float)i9);
            this.addChild(button);
            this.buttons.add(button);
            Image image2 = new Image(new TextureRegion(0, 531, GuiAssets.getProductionButtonStyle().width, GuiAssets.getProductionButtonStyle().height));
            image2.setX(i8);
            image2.setY((float)i9);
            this.addChild(image2);
            this.emptySlotIndicators.add(image2);
            Image image3 = new Image(new TextureRegion(81, 531, GuiAssets.getProductionButtonStyle().width, GuiAssets.getProductionButtonStyle().height));
            image3.setX(i8);
            image3.setY((float)i9);
            this.addChild(image3);
            this.lockedSlotIndicators.add(image3);
            ++i3;
        }
        this.pack();
    }

    @Override
    public void setVisible(boolean bl) {
        if (this.isVisible() != bl) {
            this.lastVisibleTime = System.currentTimeMillis();
        }
        super.setVisible(bl);
    }

    @Override
    public void setUnit(Unit unit) {
        super.setUnit(unit);
        UnitType unitType = unit.getUnitType();
        ((Button)this.buttons.get(0)).setEnabled(this.unitCommander.isCommandable(unit));
        ((Button)this.buttons.get(1)).setEnabled(this.unitCommander.b(unit));
        ((Button)this.buttons.get((int)1)).getStyle().frameY[3] = unit.getOrderMode() == UnitOrderMode.rally ? 531 : 433;
        ((Button)this.buttons.get(2)).setVisible(!unitType.isFlying());
        ((Button)this.buttons.get(2)).setEnabled(this.unitCommander.canRepair(unit));
        ((Button)this.buttons.get((int)2)).getStyle().frameY[3] = unit.getOrderMode() == UnitOrderMode.repair ? 531 : 433;
        ((Button)this.buttons.get(3)).setVisible(unitType.isFlying());
        ((Button)this.buttons.get(3)).setEnabled(this.unitCommander.canSetAuto(unit));
        ((Button)this.buttons.get((int)3)).getStyle().frameY[3] = unit.getOrderMode() == UnitOrderMode.auto ? 531 : 433;
        ((Button)this.buttons.get(4)).setEnabled(this.unitCommander.canStop(unit));
        ButtonStyle buttonStyle = ((Button)this.buttons.get(0)).getStyle();
        buttonStyle.frameX[0] = (System.currentTimeMillis() - this.lastVisibleTime) / 400L % 2L == 0L ? 162 : 0;
        UnitList unitList = unit.getSubUnits();
        int i5 = 0;
        while (i5 < 6) {
            Button button = (Button)this.buttons.get(commandCount + i5);
            if (i5 < unitList.size()) {
                Unit unit2 = (Unit)unitList.get(i5);
                UnitType unitType2 = unit2.getUnitType();
                ((Image)this.emptySlotIndicators.get(i5)).setVisible(false);
                ((Image)this.lockedSlotIndicators.get(i5)).setVisible(false);
                if (!unit2.isDeployed()) {
                    int i9 = 12 * unit2.getHealth() / 1000 + (!unitType2.isFlying() ? 12 : (int)(12.0f * unit2.getProgress() / unitType2.getAltitude()));
                    if (i9 == 0) {
                        i9 = 1;
                    }
                    TextureRegion textureRegion = ((Image)this.slotHealthBars.get(i5)).getRegion();
                    textureRegion.x = 0 + i9 * 81;
                    textureRegion.y = 1248;
                    ((Image)this.slotHealthBars.get(i5)).setVisible(true);
                } else {
                    ((Image)this.slotHealthBars.get(i5)).setVisible(false);
                }
                ((Image)this.slotIcons.get(i5)).setRegion(button.isEnabled() ? this.enabledUnitTypeIcons[unitType2.getId()] : this.disabledUnitTypeIcons[unitType2.getId()]);
                ((Image)this.slotIcons.get(i5)).pack();
                button.setVisible(true);
            } else {
                button.setVisible(false);
                if (i5 < unitType.getCapacity()) {
                    ((Image)this.emptySlotIndicators.get(i5)).setVisible(true);
                    ((Image)this.lockedSlotIndicators.get(i5)).setVisible(false);
                } else {
                    ((Image)this.emptySlotIndicators.get(i5)).setVisible(false);
                    ((Image)this.lockedSlotIndicators.get(i5)).setVisible(true);
                }
            }
            ++i5;
        }
    }
}

