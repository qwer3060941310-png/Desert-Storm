/*
 * Decompiled with CFR 0.152.
 */
package com.desertstormfront.audio;

import com.badlogic.gdx.Gdx;
import com.badlogic.gdx.audio.Music;
import com.noblemaster.lib.io.GameFile;
import com.noblemaster.lib.log.OsfLog;
import com.noblemaster.lib.math.MathHelper;
import java.util.Arrays;
import java.util.List;

public final class MusicPlaylist {
    private static float masterVolume = 0.5f;
    private List tracks;
    private boolean paused;
    private int currentTrackIndex;
    private Music currentMusic;
    private float appliedVolume;

    public MusicPlaylist(GameFile gameFile) {
        this(Arrays.asList(gameFile));
    }

    public MusicPlaylist(List list) {
        this.tracks = list;
        this.paused = true;
        this.currentTrackIndex = 0;
    }

    public static final void setMasterVolume(float f0) {
        masterVolume = f0;
    }

    public final void shuffle() {
        if (this.tracks != null) {
            int i1 = 0;
            while (i1 < 3) {
                int i2 = 0;
                while (i2 < this.tracks.size()) {
                    int i3 = (int)(MathHelper.randomFloat() * (float)this.tracks.size());
                    GameFile gameFile = (GameFile)this.tracks.get(i2);
                    this.tracks.set(i2, (GameFile)this.tracks.get(i3));
                    this.tracks.set(i3, gameFile);
                    ++i2;
                }
                ++i1;
            }
        }
    }

    public final void resume() {
        if (this.tracks.size() > 0) {
            this.paused = false;
            if (this.currentMusic != null) {
                try {
                    this.currentMusic.play();
                }
                catch (Exception exception) {
                    OsfLog.info("Cannot play audio: " + exception);
                    OsfLog.logException(exception);
                }
            }
        }
    }

    public final void pause() {
        this.paused = true;
        if (this.currentMusic != null) {
            try {
                this.currentMusic.pause();
            }
            catch (Exception exception) {
                OsfLog.info("Cannot pause audio: " + exception);
                OsfLog.logException(exception);
            }
        }
    }

    public final void update() {
        if (!this.paused) {
            if (this.currentMusic == null) {
                if (masterVolume > 0.0f) {
                    try {
                        this.currentMusic = Gdx.audio.newMusic(((GameFile)this.tracks.get(this.currentTrackIndex)).getFileHandle());
                        this.currentMusic.setVolume(masterVolume);
                        this.appliedVolume = masterVolume;
                        this.currentMusic.play();
                    }
                    catch (Exception exception) {
                        OsfLog.info("Cannot load music: " + this.tracks.get(this.currentTrackIndex));
                        this.currentMusic = null;
                        this.currentTrackIndex = (this.currentTrackIndex + 1) % this.tracks.size();
                    }
                }
            } else if (!this.currentMusic.isPlaying()) {
                try {
                    this.currentMusic.stop();
                    this.currentMusic.dispose();
                }
                catch (Exception exception) {
                    OsfLog.info("Cannot dispose music: " + this.tracks.get(this.currentTrackIndex));
                    this.currentMusic = null;
                }
                this.currentMusic = null;
                this.currentTrackIndex = (this.currentTrackIndex + 1) % this.tracks.size();
            }
        }
        if (this.currentMusic != null && this.appliedVolume != masterVolume) {
            if (masterVolume == 0.0f) {
                try {
                    this.currentMusic.stop();
                    this.currentMusic.dispose();
                }
                catch (Exception exception) {
                    OsfLog.info("Error closing music player: " + exception);
                    OsfLog.logException(exception);
                }
                this.currentMusic = null;
            } else {
                this.currentMusic.setVolume(masterVolume);
                this.appliedVolume = masterVolume;
            }
        }
    }

    public final void dispose() {
        this.pause();
        if (this.currentMusic != null) {
            try {
                this.currentMusic.stop();
                this.currentMusic.dispose();
            }
            catch (Exception exception) {
                OsfLog.info("Error closing music player: " + exception);
                OsfLog.logException(exception);
            }
            this.currentMusic = null;
        }
    }
}

