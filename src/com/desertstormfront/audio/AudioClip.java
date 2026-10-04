/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.audio;

import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.audio.Music;
import com.badlogic.gdx.audio.Sound;
import com.noblemaster.lib.io.GameFile;
import com.noblemaster.lib.log.OsfLog;

public final class AudioClip {
    private static float masterVolume = 1.0f;
    private Sound sound;
    private Music music;

    public AudioClip(GameFile gameFile) {
        this(gameFile, true);
    }

    public AudioClip(GameFile gameFile, boolean bl) {
        if (bl) {
            try {
                this.sound = Gdx.audio.newSound(gameFile.getFileHandle());
            }
            catch (Exception exception) {
                OsfLog.info("Cannot create sound: " + exception);
                OsfLog.logException(exception);
                this.sound = null;
            }
            this.music = null;
        } else {
            this.sound = null;
            try {
                this.music = Gdx.audio.newMusic(gameFile.getFileHandle());
                this.music.setLooping(false);
            }
            catch (Exception exception) {
                OsfLog.info("Cannot create music: " + exception);
                OsfLog.logException(exception);
                this.music = null;
            }
        }
    }

    public static final void setMasterVolume(float f0) {
        masterVolume = f0;
    }

    public final void play() {
        this.play(masterVolume);
    }

    public final void play(float f1) {
        if (f1 > 0.0f) {
            if (this.sound != null) {
                try {
                    this.sound.play(f1);
                }
                catch (Exception exception) {
                    OsfLog.info("Cannot play sound: " + exception);
                    OsfLog.logException(exception);
                }
            } else if (this.music != null) {
                try {
                    this.music.setVolume(f1);
                    this.music.play();
                }
                catch (Exception exception) {
                    OsfLog.info("Cannot play music: " + exception);
                    OsfLog.logException(exception);
                }
            }
        }
    }

    public final void dispose() {
        if (this.sound != null) {
            try {
                this.sound.stop();
                this.sound.dispose();
            }
            catch (Exception exception) {
                OsfLog.info("Cannot dispose sound: " + exception);
                OsfLog.logException(exception);
            }
            this.sound = null;
        } else if (this.music != null) {
            try {
                this.music.stop();
                this.music.dispose();
            }
            catch (Exception exception) {
                OsfLog.info("Cannot dispose music: " + exception);
                OsfLog.logException(exception);
            }
            this.music = null;
        }
    }
}

