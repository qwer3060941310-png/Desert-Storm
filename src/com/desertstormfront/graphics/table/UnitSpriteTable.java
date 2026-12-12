/*
 * Sprite-table row selector: tables[unit type id] holds one UnitSpriteAnimation per facing;
 * getAnimation(unit) returns the entry for the queried unit.
 *
 * Deobfuscation: the array field a became tables and a(Unit) became getAnimation; rows are indexed
 * by the unit type id and columns by the unit's facing. Evidence: run\map-graphics-table.tsv.
 */
package com.desertstormfront.graphics.table;

import com.desertstormfront.game.model.Unit;
import com.desertstormfront.graphics.table.UnitSpriteAnimation;
import java.util.List;

public final class UnitSpriteTable {
    private List[] tables;

    public UnitSpriteTable(List[] listArray) {
        this.tables = listArray;
    }

    public UnitSpriteAnimation getAnimation(Unit unit) {
        return (UnitSpriteAnimation)this.tables[unit.getUnitType().getId()].get(unit.getDirection().getIndex());
    }

    /*
     * Sheet names declared by the unit blocks that use their own texture instead of the shared
     * unit atlas (see UnitSpriteAnimation.getSheet). GameScreen loads one GlTexture per name.
     */
    public java.util.Set getSheetNames() {
        java.util.Set set = new java.util.HashSet();
        if (this.tables == null) {
            return set;
        }
        int i1 = 0;
        while (i1 < this.tables.length) {
            List list = this.tables[i1];
            if (list != null) {
                int i2 = 0;
                while (i2 < list.size()) {
                    UnitSpriteAnimation unitSpriteAnimation = (UnitSpriteAnimation)list.get(i2);
                    if (unitSpriteAnimation != null && unitSpriteAnimation.getSheet() != null) {
                        set.add(unitSpriteAnimation.getSheet());
                    }
                    ++i2;
                }
            }
            ++i1;
        }
        return set;
    }
}

