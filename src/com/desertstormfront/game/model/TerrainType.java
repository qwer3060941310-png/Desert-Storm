/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.model;

public strictfp class TerrainType {
    private int id;
    private String name;
    private String key;
    private char code;
    private int spriteCount;

    public TerrainType(int i1, String string, String string2, char c, int i5) {
        this.id = i1;
        this.name = string;
        this.key = string2;
        this.code = c;
        this.spriteCount = i5;
    }

    public final int getId() {
        return this.id;
    }

    public final String getName() {
        return this.name;
    }

    public final String getKey() {
        return this.key;
    }

    public final char getCode() {
        return this.code;
    }

    public final int getSpriteCount() {
        return this.spriteCount;
    }

    public String toString() {
        return this.name;
    }
}

