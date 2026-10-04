/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

import com.desertstormfront.world.NeighborTable;

public enum Neighbor {
    None(Integer.MAX_VALUE, Integer.MAX_VALUE),
    SouthWest(-1, -1),
    West(-1, 0),
    NorthWest(-1, 1),
    South(0, -1),
    Center(0, 0),
    North(0, 1),
    SouthEast(1, -1),
    East(1, 0),
    NorthEast(1, 1);

    private int dx;
    private int dy;
    private float edgeOffsetX;
    private float edgeOffsetY;
    private boolean valid;
    private int index;

    /*
     * WARNING - void declaration
     */
    private Neighbor(int var3_1, int var4_2) {
        this.dx = var3_1;
        this.dy = var4_2;
        this.edgeOffsetX = var3_1 == -1 ? 0.1f : (var3_1 == 1 ? 0.9f : 0.5f);
        this.edgeOffsetY = var4_2 == -1 ? 0.1f : (var4_2 == 1 ? 0.9f : 0.5f);
        this.valid = var3_1 != Integer.MAX_VALUE && var4_2 != Integer.MAX_VALUE;
        this.index = this.valid ? Neighbor.toIndex((int)var3_1, (int)var4_2) : 0;
        NeighborTable.getTable()[this.index] = this;
    }

    public final int getDx() {
        return this.dx;
    }

    public final int getDy() {
        return this.dy;
    }

    public final float getEdgeOffsetX() {
        return this.edgeOffsetX;
    }

    public final float getEdgeOffsetY() {
        return this.edgeOffsetY;
    }

    public final boolean isValid() {
        return this.valid;
    }

    final int getIndex() {
        return this.index;
    }

    private static final int toIndex(int i0, int i1) {
        return (i1 + 1 << 2) + (i0 + 2);
    }

    static final Neighbor fromIndex(int i0) {
        return NeighborTable.getTable()[i0];
    }

    public static final Neighbor fromDelta(int i0, int i1) {
        return NeighborTable.getTable()[Neighbor.toIndex(i0, i1)];
    }
}

