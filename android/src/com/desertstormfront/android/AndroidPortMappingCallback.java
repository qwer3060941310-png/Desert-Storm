package com.desertstormfront.android;

import com.noblemaster.lib.net.match.DefaultAddressProvider;
import com.noblemaster.lib.net.match.PortMappingCallback;

/**
 * Mobile has no UPnP router control, so we cannot map a game port. We simply advertise the
 * external address and let MatchMakingClient fall back to it (returning null would also work).
 */
public final class AndroidPortMappingCallback implements PortMappingCallback {
    private final DefaultAddressProvider addressProvider = new DefaultAddressProvider();

    @Override
    public String mapPort(String protocol, int port) {
        String external = addressProvider.getExternalAddress();
        if (external == null) {
            // WAN probe failed (offline / blocked). Fall back to the LAN address so the host is at
            // least discoverable and joinable by peers on the same network, instead of advertising a
            // null external address that would make cross-platform join attempts fail outright.
            external = addressProvider.getLocalAddress();
        }
        return external;
    }
}
