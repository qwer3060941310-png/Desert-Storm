/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

import com.desertstormfront.game.model.Site;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitList;
import com.desertstormfront.world.RoadTile;

strictfp final class GridCell {
    private RoadTile roadTile;
    private Site site;
    private Unit unit;
    private UnitList units = new UnitList(8);

    GridCell() {
    }

    public RoadTile getRoadTile() {
        return this.roadTile;
    }

    public void setRoadTile(RoadTile roadTile) {
        this.roadTile = roadTile;
    }

    final Site getSite() {
        return this.site;
    }

    final void setSite(Site site) {
        this.site = site;
    }

    final Unit getUnit() {
        return this.unit;
    }

    final void setUnit(Unit unit) {
        this.unit = unit;
    }

    final UnitList getUnits() {
        return this.units;
    }

    final void addUnit(Unit unit) {
        this.units.add(unit);
    }

    final void removeUnit(Unit unit) {
        this.units.remove(unit);
    }

    final boolean isBlocked() {
        return this.site != null || this.unit != null;
    }
}

