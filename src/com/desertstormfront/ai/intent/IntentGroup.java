/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.ai.intent;

import com.desertstormfront.ai.intent.IntentGroupMode;
import com.desertstormfront.ai.intent.UnitRequest;
import com.desertstormfront.ai.intent.UnitRequestList;
import com.desertstormfront.game.model.Domain;
import com.desertstormfront.game.model.Unit;
import com.desertstormfront.game.model.UnitList;
import com.desertstormfront.game.model.UnitType;
import com.desertstormfront.world.UnitPosition;
import com.desertstormfront.world.Vec2;

/**
 * 意图分组，聚合同类意图统一调度
 */
public strictfp final class IntentGroup {
    private static final Domain[] domains = new Domain[]{Domain.Water, Domain.Air, Domain.Ground, Domain.Amphibian};
    private UnitRequestList requests;
    private UnitList units;
    private boolean hasMoveOrder;
    private IntentGroupMode mode;
    private UnitPosition targetPosition;
    private boolean hasTarget;

    public static IntentGroup create() {
        IntentGroup intentGroup = new IntentGroup();
        intentGroup.setRequests(new UnitRequestList());
        intentGroup.setUnits(new UnitList());
        intentGroup.setHasMoveOrder(false);
        intentGroup.setMode(IntentGroupMode.hold);
        intentGroup.targetPosition = new UnitPosition();
        intentGroup.hasTarget = false;
        return intentGroup;
    }

    public Unit getHighestSortWeightUnit() {
        if (this.units.size() >= 1) {
            Unit unit = (Unit)this.units.get(0);
            int i2 = unit.getUnitType().getSortWeight();
            int i3 = 1;
            while (i3 < this.units.size()) {
                Unit unit2 = (Unit)this.units.get(i3);
                int i5 = unit2.getUnitType().getSortWeight();
                if (i5 > i2) {
                    unit = unit2;
                    i2 = i5;
                }
                ++i3;
            }
            return unit;
        }
        return null;
    }

    public Domain getDomain() {
        int i1 = 0;
        while (i1 < domains.length) {
            Domain domain = domains[i1];
            int i3 = 0;
            while (i3 < this.units.size()) {
                if (((Unit)this.units.get(i3)).getUnitType().getDomain() == domain) {
                    return domain;
                }
                ++i3;
            }
            i3 = 0;
            while (i3 < this.requests.size()) {
                if (((UnitRequest)this.requests.get(i3)).getUnitType().getDomain() == domain) {
                    return domain;
                }
                ++i3;
            }
            ++i1;
        }
        return null;
    }

    public Vec2 getAnchorPosition() {
        Domain domain = this.getDomain();
        int i2 = 0;
        while (i2 < this.units.size()) {
            if (((Unit)this.units.get(i2)).getUnitType().getDomain() == domain) {
                return ((Unit)this.units.get(i2)).getPosition();
            }
            ++i2;
        }
        i2 = 0;
        while (i2 < this.requests.size()) {
            if (((UnitRequest)this.requests.get(i2)).getUnitType().getDomain() == domain) {
                return ((UnitRequest)this.requests.get(i2)).getUnit().getPosition();
            }
            ++i2;
        }
        return null;
    }

    public boolean hasRequests() {
        return this.requests.size() > 0;
    }

    public boolean hasRequestFor(UnitType unitType) {
        return this.requests.hasRequestFor(unitType);
    }

    public boolean hasUnits() {
        return this.units.size() > 0;
    }

    public boolean hasUnitOfType(UnitType unitType) {
        return this.units.containsType(unitType);
    }

    public boolean hasCapturingUnit() {
        return this.units.hasCapturingUnit();
    }

    public UnitRequestList getRequests() {
        return this.requests;
    }

    public void setRequests(UnitRequestList unitRequestList) {
        this.requests = unitRequestList;
    }

    public UnitList getUnits() {
        return this.units;
    }

    public void setUnits(UnitList unitList) {
        this.units = unitList;
    }

    public Vec2 getTargetPosition() {
        if (this.hasTarget) {
            return this.targetPosition;
        }
        return null;
    }

    public Unit getTargetUnit() {
        if (this.hasTarget) {
            return this.targetPosition.getUnit();
        }
        return null;
    }

    public void setTargetPosition(float f1, float f2) {
        this.hasTarget = true;
        this.targetPosition.setX(f1);
        this.targetPosition.setY(f2);
    }

    public void setTargetUnit(Unit unit) {
        this.hasTarget = true;
        this.targetPosition.bindTo(unit);
    }

    public IntentGroupMode getMode() {
        return this.mode;
    }

    public void setMode(IntentGroupMode intentGroupMode) {
        this.mode = intentGroupMode;
    }

    public boolean hasMoveOrder() {
        return this.hasMoveOrder;
    }

    public void setHasMoveOrder(boolean bl) {
        this.hasMoveOrder = bl;
    }
}

