/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.world;

import com.desertstormfront.game.model.Unit;
import com.desertstormfront.world.Vec2;

public strictfp final class UnitPosition
extends Vec2 {
    private Unit unit;

    public final void bindTo(Unit unit) {
        this.unit = unit;
    }

    public final Unit getUnit() {
        return this.unit;
    }

    @Override
    public final float getX() {
        return this.unit != null ? this.unit.getPosition().getX() : super.getX();
    }

    @Override
    public final void setX(float f1) {
        if (this.unit != null) {
            this.unit = null;
        }
        super.setX(f1);
    }

    @Override
    public final float getY() {
        return this.unit != null ? this.unit.getPosition().getY() : super.getY();
    }

    @Override
    public final void setY(float f1) {
        if (this.unit != null) {
            this.unit = null;
        }
        super.setY(f1);
    }

    @Override
    public final int hashCode() {
        return Float.valueOf(this.getX()).hashCode() * Float.valueOf(this.getY()).hashCode();
    }

    @Override
    public final boolean equals(Object object) {
        if (object != null && object instanceof UnitPosition) {
            UnitPosition unitPosition = (UnitPosition)object;
            if (this.unit != null) {
                return this.unit == unitPosition.unit;
            }
            return super.equals(unitPosition);
        }
        return false;
    }

    @Override
    public final String toString() {
        if (this.unit != null) {
            return this.unit.getUnitType() + super.toString();
        }
        return super.toString();
    }
}

