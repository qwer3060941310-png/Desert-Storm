/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.game.player;

public strictfp enum Team {
    TeamA("TeamA[i18n]: Team A", "TEAM_A"),
    TeamB("TeamB[i18n]: Team B", "TEAM_B"),
    TeamC("TeamC[i18n]: Team C", "TEAM_C"),
    TeamD("TeamD[i18n]: Team D", "TEAM_D");

    private String teamName;
    private String teamKey;

    /*
     * WARNING - void declaration
     */
    private Team(String var3_1, String var4_2) {
        this.teamName = var3_1;
        this.teamKey = var4_2;
    }

    public String getName() {
        return this.teamName;
    }

    public String getKey() {
        return this.teamKey;
    }

    public static Team fromKey(String string) {
        if (string.equals("N/A")) {
            return null;
        }
        int i1 = 0;
        while (i1 < Team.values().length) {
            Team team = Team.values()[i1];
            if (team.getKey().equals(string)) {
                return team;
            }
            ++i1;
        }
        return null;
    }

    public String toString() {
        return this.teamName;
    }
}

