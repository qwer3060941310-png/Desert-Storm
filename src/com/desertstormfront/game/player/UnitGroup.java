/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.player;

import com.desertstormfront.game.model.UnitList;

public strictfp final class UnitGroup {
    private int groupId;
    private UnitList units;

    UnitGroup(int i1) {
        this.groupId = i1;
        this.units = new UnitList(64);
    }

    public int getId() {
        return this.groupId;
    }

    public UnitList getUnits() {
        return this.units;
    }
}

