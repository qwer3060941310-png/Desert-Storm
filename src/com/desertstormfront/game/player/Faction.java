/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.player;

public strictfp final class Faction {
    private int factionId;
    private String displayName;
    private String key;

    public Faction(int i1, String string, String string2) {
        this.factionId = i1;
        this.displayName = string;
        this.key = string2;
    }

    public final int getId() {
        return this.factionId;
    }

    public final String getName() {
        return this.displayName;
    }

    public final String getKey() {
        return this.key;
    }

    public final String toString() {
        return this.displayName;
    }
}

