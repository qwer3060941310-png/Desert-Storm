package com.desertstormfront.android;

import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;

/**
 * Android replacement for {@code com.desertstormfront.desktop.BuildInfo} (which lives in the
 * desktop-only package and is excluded from the Android build). Wire these to Gradle
 * {@code BuildConfig} / a version.properties asset for real releases.
 */
public final class AndroidBuildInfo {
    private AndroidBuildInfo() {
    }

    public static Version getVersion() {
        return new Version("1.0.0");
    }

    public static DateTime getBuildDate() {
        return new DateTime();
    }

    public static String getProductCode() {
        // "dsf" = Desert Stormfront, "tsf" = Tropical Stormfront
        return "dsf";
    }
}
