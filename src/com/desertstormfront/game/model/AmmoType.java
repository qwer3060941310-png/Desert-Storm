/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.model;

public enum AmmoType {
    Bullets("Bullets[i18n]: Bullets", "BULLETS", 5.0f, 6283.1855f, 0, 0.0f),
    Shell("Shell[i18n]: Shell", "SHELL", 4.0f, 7.853982f, 0, 0.0f),
    Missile("Missile[i18n]: Missile", "MISSILE", 1.3f, (float)Math.PI, 10, 0.13f),
    Cannonball("Cannonball[i18n]: Cannonball", "CANNONBALL", 3.6f, 6.5973444f, 0, 0.0f),
    Torpedo("Torpedo[i18n]: Torpedo", "TORPEDO", 0.4f, 1.5707964f, 5, 0.34f);

    private String displayName;
    private String key;
    private float speed;
    private float turnRate;
    private int subProjectileCount;
    private float animationDuration;
    public static final int maxSubProjectileCount;

    static {
        int i0 = 0;
        int i1 = 0;
        while (i1 < AmmoType.values().length) {
            int i2 = AmmoType.values()[i1].getSubProjectileCount();
            if (i2 > i0) {
                i0 = i2;
            }
            ++i1;
        }
        maxSubProjectileCount = i0;
    }

    /*
     * WARNING - Possible parameter corruption
     * WARNING - void declaration
     */
    private AmmoType(String var7_5, String var8_6, float f, float f2, int n, float f3) {
        this.displayName = var7_5;
        this.key = var8_6;
        this.speed = f;
        this.turnRate = f2;
        this.subProjectileCount = n;
        this.animationDuration = f3;
    }

    public final String getKey() {
        return this.key;
    }

    public final float getSpeed() {
        return this.speed;
    }

    public final float getTurnRate() {
        return this.turnRate;
    }

    public final boolean hasSubProjectiles() {
        return this.subProjectileCount > 0;
    }

    public final int getSubProjectileCount() {
        return this.subProjectileCount;
    }

    public final float getAnimationDuration() {
        return this.animationDuration;
    }

    public final String toString() {
        return this.displayName;
    }
}

