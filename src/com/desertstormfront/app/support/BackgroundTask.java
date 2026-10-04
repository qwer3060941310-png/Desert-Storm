/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.app.support;

import com.desertstormfront.app.support.ProgressCallback;
import com.desertstormfront.game.World;

public final class BackgroundTask
implements ProgressCallback,
Runnable {
    private World world;
    private Thread thread;
    private float progress;

    public BackgroundTask(World world) {
        this.world = world;
        this.progress = 0.0f;
        this.thread = new Thread(this);
        this.thread.start();
    }

    /*
     * WARNING - Removed try catching itself - possible behaviour change.
     */
    public final float getProgress() {
        World world = this.world;
        synchronized (world) {
            return this.progress;
        }
    }

    public final boolean isDone() {
        return this.thread == null;
    }

    @Override
    public final void run() {
        this.world.buildTerrain(this);
        this.thread = null;
    }

    /*
     * WARNING - Removed try catching itself - possible behaviour change.
     */
    @Override
    public final boolean onProgress(float f1) {
        World world = this.world;
        synchronized (world) {
            this.progress = f1;
        }
        return true;
    }
}

