/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.player;

import com.desertstormfront.game.model.Unit;
import com.desertstormfront.world.UnitPosition;

public strictfp final class FogOfWar {
    private boolean[] explored;
    private boolean[] visible;
    private int width;
    private int height;

    public FogOfWar(int i1, int i2) {
        this.width = i1 + 1;
        this.height = i2 + 1;
        this.explored = new boolean[this.height * this.width];
        this.visible = new boolean[this.height * this.width];
    }

    public final boolean isUnitVisible(Unit unit) {
        return this.isUnitPositionExplored(unit) && (unit.isImmobile() || this.isUnitPositionVisible(unit));
    }

    public final boolean isUnitCurrentlyVisible(Unit unit) {
        return this.isUnitPositionVisible(unit);
    }

    private final boolean isUnitPositionExplored(Unit unit) {
        return this.isPositionExplored(unit.getPosition());
    }

    public final boolean isPositionExplored(UnitPosition unitPosition) {
        return this.isExplored((int)unitPosition.getX(), (int)unitPosition.getY());
    }

    public final boolean isExplored(int i1, int i2) {
        return this.explored[i2 * this.width + i1] || this.explored[i2 * this.width + (i1 + 1)] || this.explored[(i2 + 1) * this.width + i1] || this.explored[(i2 + 1) * this.width + (i1 + 1)];
    }

    public final void setExplored(int i1, int i2, boolean bl) {
        this.explored[i2 * this.width + i1] = bl;
        this.explored[i2 * this.width + (i1 + 1)] = bl;
        this.explored[(i2 + 1) * this.width + i1] = bl;
        this.explored[(i2 + 1) * this.width + i1 + 1] = bl;
    }

    private final boolean isUnitPositionVisible(Unit unit) {
        return this.isPositionVisible(unit.getPosition());
    }

    public final boolean isPositionVisible(UnitPosition unitPosition) {
        return this.isVisible((int)unitPosition.getX(), (int)unitPosition.getY());
    }

    public final boolean isVisible(int i1, int i2) {
        return this.visible[i2 * this.width + i1] || this.visible[i2 * this.width + (i1 + 1)] || this.visible[(i2 + 1) * this.width + i1] || this.visible[(i2 + 1) * this.width + i1 + 1];
    }

    public final void setVisible(int i1, int i2, boolean bl) {
        this.visible[i2 * this.width + i1] = bl;
        this.visible[i2 * this.width + (i1 + 1)] = bl;
        this.visible[(i2 + 1) * this.width + i1] = bl;
        this.visible[(i2 + 1) * this.width + i1 + 1] = bl;
    }

    public final void setAllExplored(boolean bl) {
        int i2 = 0;
        while (i2 < this.height) {
            int i3 = 0;
            while (i3 < this.width) {
                this.explored[i2 * this.width + i3] = bl;
                ++i3;
            }
            ++i2;
        }
    }

    public final void setAllVisible(boolean bl) {
        int i2 = 0;
        while (i2 < this.height) {
            int i3 = 0;
            while (i3 < this.width) {
                this.visible[i2 * this.width + i3] = bl;
                ++i3;
            }
            ++i2;
        }
    }

    public final boolean isCornerExplored(int i1, int i2) {
        return this.explored[i2 * this.width + i1];
    }

    public final void setCornerExplored(int i1, int i2, boolean bl) {
        this.explored[i2 * this.width + i1] = bl;
    }

    public final boolean isCornerVisible(int i1, int i2) {
        return this.visible[i2 * this.width + i1];
    }

    public final void setCornerVisible(int i1, int i2, boolean bl) {
        this.visible[i2 * this.width + i1] = bl;
    }

    public int getWidth() {
        return this.width - 1;
    }

    public int getHeight() {
        return this.height - 1;
    }
}

