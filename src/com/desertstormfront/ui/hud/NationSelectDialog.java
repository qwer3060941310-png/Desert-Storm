/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ui.hud;

import com.desertstormfront.config.GameConfig;
import com.desertstormfront.game.player.Player;
import com.desertstormfront.game.player.PlayerList;
import com.desertstormfront.ui.Align;
import com.desertstormfront.ui.Button;
import com.desertstormfront.ui.ButtonStyle;
import com.desertstormfront.ui.Image;
import com.desertstormfront.ui.Label;
import com.desertstormfront.ui.TextureRegion;
import com.desertstormfront.ui.hud.GuiAssets;
import com.desertstormfront.ui.hud.MessageDialog;
import com.noblemaster.lib.i18n.Messages;
import java.util.ArrayList;
import java.util.List;

public final class NationSelectDialog
extends MessageDialog {
    private List nationList;
    private List teamList;
    /** 房主「踢出」按钮, 与 teamList 一一对应; 单机局/无管理权时为 null。 */
    private List kickList;

    /**
     * 踢出按钮的 data 编码: 席位号 + KICK_OFFSET。
     * 与占席按钮的 data(就是席位号)区分开, 这样同一个 ActionListener 里就能
     * 用数值区分「点席位」和「点踢出」。
     */
    public static final int KICK_OFFSET = 1000;

    public NationSelectDialog(PlayerList playerList) {
        this(playerList, null);
    }

    public NationSelectDialog(PlayerList playerList, String[] stringArray) {
        super(Messages.getFallback("SelectNation[i18n]: Select Nation"), true);
        boolean i3 = GameConfig.isDarkTheme();
        this.nationList = new ArrayList();
        this.teamList = new ArrayList();
        ButtonStyle buttonStyle = new ButtonStyle(new int[]{1358, 1261, 1164, 1067}, new int[]{51, 51, 51, 51}, 96, 96);
        int i5 = 0;
        while (i5 < playerList.size()) {
            float f6 = 98 + i5 % 4 * 102 + (playerList.size() < 4 ? (4 - playerList.size()) * 51 : 0);
            float f7 = 91 + i5 / 4 * 126 + (playerList.size() <= 4 ? 51 : 0);
            Player player = (Player)playerList.get(i5);
            TextureRegion textureRegion = GuiAssets.getFlagRegion(player.getFaction());
            Image image = new Image(textureRegion);
            image.setX(f6 - (float)(textureRegion.width / 2));
            image.setY(f7 - (float)(textureRegion.height / 2));
            this.addChild(image);
            Label label = i3 ? new Label(GuiAssets.getDefaultFont(), true) : new Label(GuiAssets.getFontDokchampa15());
            label.setX(f6 - (float)(textureRegion.width / 2) - 16.0f);
            label.setY(f7 + (float)(textureRegion.height / 2) + 11.0f);
            label.setMaxWidth(textureRegion.width + 32);
            label.setAlign(Align.CENTER);
            this.addChild(label);
            this.nationList.add(label);
            Button button = new Button(buttonStyle);
            button.setData(i5);
            button.setX(f6 - (float)(buttonStyle.width / 2) + 1.0f);
            button.setY(f7 - (float)(buttonStyle.height / 2) + 1.0f);
            this.addChild(button);
            this.teamList.add(button);
            ++i5;
        }
        // 只有传了玩家名(多人局)才需要踢出按钮; 单机局 stringArray 为 null
        if (stringArray != null) {
            this.kickList = new ArrayList();
            i5 = 0;
            while (i5 < playerList.size()) {
                float f6 = 98 + i5 % 4 * 102 + (playerList.size() < 4 ? (4 - playerList.size()) * 51 : 0);
                float f7 = 91 + i5 / 4 * 126 + (playerList.size() <= 4 ? 51 : 0);
                Button kick = new Button(GuiAssets.getMenuButtonStyle());
                kick.setData(Integer.valueOf(NationSelectDialog.KICK_OFFSET + i5));
                kick.setX(f6 - (float)(kick.getStyle().width / 2) + 1.0f);
                kick.setY(f7 + 34.0f);
                kick.setVisible(false);
                this.addChild(kick);
                this.kickList.add(kick);
                ++i5;
            }
        }
        this.setPlayers(playerList, stringArray);
        this.pack();
    }

    /** 兼容旧调用: 不显示踢出按钮。 */
    public void setPlayers(PlayerList playerList, String[] stringArray) {
        this.setPlayers(playerList, stringArray, false, -1);
    }

    /**
     * 刷新席位显示。
     *
     * @param canKick   本机是否有房主管理权 (即持有 AdminChannelClient)
     * @param ownSlot   本机占用的席位, 该席位不显示「踢出」; -1 表示还没占位
     */
    public void setPlayers(PlayerList playerList, String[] stringArray, boolean canKick, int ownSlot) {
        boolean i3 = GameConfig.isDarkTheme();
        int i4 = 0;
        while (i4 < playerList.size()) {
            Player player = (Player)playerList.get(i4);
            String string = null;
            if (stringArray != null) {
                string = stringArray[i4];
            }
            if (string != null) {
                ((Label)this.nationList.get(i4)).setText(String.valueOf(string) + "\n" + (player.getTeam() != null ? (i3 ? Messages.get(player.getTeam().getName()) : Messages.getFallback(player.getTeam().getName())) : ""));
                ((Button)this.teamList.get(i4)).setEnabled(false);
            } else {
                ((Label)this.nationList.get(i4)).setText("<open>\n" + (player.getTeam() != null ? (i3 ? Messages.get(player.getTeam().getName()) : Messages.getFallback(player.getTeam().getName())) : ""));
                ((Button)this.teamList.get(i4)).setEnabled(true);
            }
            if (this.kickList != null) {
                // 只在「有管理权 且 席位已有人 且 不是自己」时允许踢
                Button kick = (Button)this.kickList.get(i4);
                boolean allowed = canKick && string != null && i4 != ownSlot;
                kick.setVisible(allowed);
            }
            ++i4;
        }
    }
}

