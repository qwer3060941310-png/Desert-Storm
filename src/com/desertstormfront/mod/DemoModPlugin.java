/*
 * Demo custom mod plugin (example shipped with the reconstruction).
 *
 * Proves the end-to-end custom-development path without touching any game source:
 *   - it is enabled purely by being listed in mod/plugins.txt,
 *   - it reacts to mod-lifecycle events (custom units added) and gameplay events
 *     (kills) through the dependency-free ModEvents bus.
 *
 * NOTE: game.tick.completed fires once per frame; logging it would flood stdout
 * and stall the game, so it is ignored here, matching SampleModPlugin.
 */
package com.desertstormfront.mod;

public class DemoModPlugin implements ModEventListener {

    private int kills = 0;

    @Override
    public void onEvent(String topic, Object data) {
        if (ModGameEventListener.TICK_COMPLETED.equals(topic)) {
            return;
        }
        if (ModEvents.UNITS_ADDED.equals(topic)) {
            System.out.println("[DemoMod] custom units loaded, count=" + data);
            return;
        }
        if (ModGameEventListener.UNIT_KILLED.equals(topic)) {
            ++kills;
            String who = data != null ? data.toString() : "?";
            System.out.println("[DemoMod] kill #" + kills + " -> " + who);
            return;
        }
        System.out.println("[DemoMod] event=" + topic + " data=" + data);
    }
}
