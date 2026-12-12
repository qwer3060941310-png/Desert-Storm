/*
 * 席位/踢出按钮的点击处理。
 *
 * 同一个 ActionListener 同时处理两类按钮, 靠 data 区分:
 *   data == 席位号            -> 占席 (联机) / 选中 (单机)
 *   data == 席位号 + 1000     -> 房主踢出该席位
 * 见 NationSelectDialog.KICK_OFFSET。
 */
package com.desertstormfront.screen;

import com.desertstormfront.net.transport.AdminChannelClient;
import com.desertstormfront.session.impl.MultiplayerGameMode;
import com.desertstormfront.ui.ActionListener;
import com.desertstormfront.ui.Widget;
import com.desertstormfront.ui.hud.GuiAssets;
import com.desertstormfront.ui.hud.NationSelectDialog;
import com.noblemaster.lib.log.OsfLog;

class PlayerSlotListener
implements ActionListener {
    final /* synthetic */ GameScreen screen;

    PlayerSlotListener(GameScreen gameScreen) {
        this.screen = gameScreen;
    }

    @Override
    public void onAction(Widget widget) {
        int data = (Integer)widget.getData();
        if (data >= NationSelectDialog.KICK_OFFSET) {
            this.kick(data - NationSelectDialog.KICK_OFFSET);
            return;
        }
        GuiAssets.playClickSound();
        MultiplayerGameMode multiplayerGameMode = (MultiplayerGameMode)GameScreen.getSessionMode(this.screen);
        multiplayerGameMode.getClient().selectSlot(data, System.getProperty("user.name"));
        GameScreen.invokeSetScene(this.screen, GameScene.WaitingForPlayers);
    }

    /**
     * 房主踢人: 走管控通道 (带内 ADMIN 通道), 其余玩家不受影响。
     *
     * 踢出需要 uid 而不是席位号, 而 uid 来自服务端的席位名单; 这里用席位号反查,
     * 拿不到就放弃并记日志 —— 宁可不做, 也不误踢。
     */
    private void kick(int slot) {
        MultiplayerGameMode gameMode = (MultiplayerGameMode)GameScreen.getSessionMode(this.screen);
        if (gameMode.getServerAddress() == null || gameMode.getServerPort() <= 0) {
            OsfLog.info("Server address unknown, cannot open the admin channel");
            return;
        }
        AdminChannelClient admin = gameMode.getAdminChannel();
        if (admin == null) {
            OsfLog.info("Kick requested without room-owner authority, ignored");
            return;
        }
        String uid = uidOfSlot(gameMode, slot);
        if (uid == null) {
            OsfLog.info("Kick requested for an unknown slot, ignored: " + slot);
            return;
        }
        String reply = admin.kick(gameMode.getServerAddress(), gameMode.getServerPort(), uid, "removed by owner");
        OsfLog.info("Kick " + uid + " -> " + reply);
    }

    /** 席位号 -> 该席位的玩家显示名 (服务端名单以显示名登记, 与自建房一致)。 */
    private static String uidOfSlot(MultiplayerGameMode gameMode, int slot) {
        String[] names = gameMode.getClient().getPlayerNames();
        if (names == null || slot < 0 || slot >= names.length) {
            return null;
        }
        return names[slot];
    }
}