/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

import com.desertstormfront.world.RoadMask;

public strictfp final class RoadTile {
    private RoadMask roadMask;
    private boolean variant;

    public static RoadTile create(RoadMask roadMask, boolean bl) {
        RoadTile roadTile = new RoadTile();
        roadTile.setRoadMask(roadMask);
        roadTile.a(bl);
        return roadTile;
    }

    public RoadMask getRoadMask() {
        return this.roadMask;
    }

    public void setRoadMask(RoadMask roadMask) {
        this.roadMask = roadMask;
    }

    public boolean b() {
        return this.variant;
    }

    public void a(boolean bl) {
        this.variant = bl;
    }
}

