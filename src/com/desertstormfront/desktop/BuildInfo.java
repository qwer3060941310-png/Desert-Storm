/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.desktop;

import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;

public final class BuildInfo {
    private static String version = "1.0.544";
    private static String buildDate = "20161123.1659";
    private static String productCode = "dsf";

    static {
        if (version.startsWith("@")) {
            version = "0.0.0";
        }
        if (buildDate.startsWith("@")) {
            buildDate = new DateTime().formatUtc("{yyyy}{MM}{dd}.{hh}{mm}");
        }
        if (productCode.startsWith("@")) {
            productCode = null;
        }
    }

    public static Version getVersion() {
        return new Version(version);
    }

    public static DateTime getBuildDate() {
        return DateTime.parse("{yyyy}{MM}{dd}.{hh}{mm}", buildDate);
    }

    public static String getProductCode() {
        return productCode;
    }
}

