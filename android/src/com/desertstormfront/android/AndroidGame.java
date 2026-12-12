package com.desertstormfront.android;

import com.badlogic.gdx.Gdx;
import com.desertstormfront.app.GameApplication;
import com.desertstormfront.net.transport.LocalGameServer;
import com.desertstormfront.net.transport.ServerLocator;
import com.noblemaster.lib.license.License;
import com.noblemaster.lib.market.Market;
import com.noblemaster.lib.net.match.AddressProvider;
import com.noblemaster.lib.net.match.DefaultAddressProvider;
import com.noblemaster.lib.net.match.PortMappingCallback;
import java.util.Locale;

/**
 * Android implementation of the {@link GameApplication} platform contract.
 *
 * <p>Mirrors {@code DesktopApplication} but replaces the Windows/AWT/LWJGL hooks with libGDX
 * cross-platform calls (URL opening via {@code Gdx.net}, no cursor on touch devices) and drops
 * UPnP port mapping (unavailable on mobile).
 */
public class AndroidGame extends GameApplication {
    public AndroidGame(Market market, License license) {
        super(market, license);
    }

    @Override
    public String getLanguage() {
        return Locale.getDefault().getLanguage();
    }

    @Override
    public boolean isDesktopMode() {
        // Touch-first; treat as non-desktop. Refine with a tablet-size check if needed.
        return false;
    }

    @Override
    public AddressProvider getAddressProvider() {
        return new DefaultAddressProvider();
    }

    @Override
    public PortMappingCallback getPortMappingCallback() {
        return new AndroidPortMappingCallback();
    }

    @Override
    public ServerLocator getServerLocator() {
        return new ServerLocatorMobile(this.getAddressProvider());
    }

    /**
     * 手机端不支持自建房: 移动系统不允许应用在后台常驻一个对战服务端进程。
     * 因此返回 null, 大厅会禁用「Host a Game」并说明只能加入房间。
     */
    @Override
    public LocalGameServer getLocalGameServer() {
        return null;
    }

    @Override
    public void openUrl(String url) {
        try {
            Gdx.net.openURI(url);
        } catch (Exception e) {
            // No browser capable of handling the URI on this device.
        }
    }

    @Override
    public void resetCursor() {
        // No cursor on touch devices.
    }

    @Override
    public void setCustomCursor() {
        // No custom cursor on touch devices.
    }
}
