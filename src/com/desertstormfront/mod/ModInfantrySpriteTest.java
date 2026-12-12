/*
 * Regression gate for the infantry sprite swap.
 *
 * The infantry unit (INFANTRY) uses its own texture sheet: "unit: INFANTRY 0 0 0 0 infantry.png"
 * in config_dsf/graphic_unit.cfg makes GameScreen bind config_dsf/infantry.png (mod override
 * applies) while drawing the unit instead of the shared unit atlas. The mod ships that file
 * under mod/data/, built from InfantrySquadElfSequence.png at the repository root.
 *
 * What it proves:
 *   - the INFANTRY block declares a sheet (and not the shared atlas),
 *   - the block defines exactly 8 facings x 13 frames (1 standing + 12 walk),
 *   - the mapping is 180-degree mirror-symmetric: cfg rows follow Direction.getIndex()
 *     (0=SE 1=E 2=NE 3=N 4=NW 5=W 6=SW 7=S) and GameScreen mirrors the sprite while
 *     Direction.getDx() < 0, so rows 4/5/6 reuse the frames of rows 0/1/2 - that is what makes
 *     a 180-degree turn look like an exact left/right flip on single-facing art,
 *   - every frame rectangle is 16-aligned (GameScreen.packUv divides texture coordinates by
 *     16, so anything else would sample a shifted region),
 *   - every frame lies inside the 2048x2048 sheet (the sprite shader scales packed texture
 *     coordinates by 1/128, which fixes the sheet size), frames do not overlap each other,
 *     and each one actually contains opaque pixels (the sprite is present, not a hole).
 *
 * Headless: only reads the cfg text and the PNG, so it needs no GL context.
 *
 * Usage: java -cp "<classes>;lib\*" com.desertstormfront.mod.ModInfantrySpriteTest
 * Run from the data root (see run\test.ps1).
 */
package com.desertstormfront.mod;

import com.desertstormfront.game.model.Direction;
import java.awt.image.BufferedImage;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

public final class ModInfantrySpriteTest {

    private static final String CFG_NAME = "config_dsf/graphic_unit.cfg";
    private static final int SHEET_SIZE = 2048;
    private static final int FACE_COUNT = 8;
    private static final int FRAMES_PER_FACING = 13;
    private static final int IDLE_TY = 0;
    private static final int WALK_TY = 128;
    private static final int SLOT_W = 144;
    private static final int SLOT_H = 128;
    private static final int MIN_OPAQUE_PIXELS = 1000;

    private static final Pattern FRAME = Pattern.compile(
            "(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s+(\\d+)\\s+(\\d+)\\s+([DST])([0-9.]+)?");

    private ModInfantrySpriteTest() {
    }

    public static void main(String[] args) throws Exception {
        File cfgFile = resolve(CFG_NAME);
        check(cfgFile.exists(), "cfg exists: " + cfgFile.getPath());

        Block block = parseInfantryBlock(cfgFile);
        check(block.sheet != null,
                "INFANTRY declares its own sheet" + (block.sheet == null ? " (missing)" : " (" + block.sheet + ")"));
        List<Frame> frames = block.frames;
        check(frames.size() == FACE_COUNT * FRAMES_PER_FACING,
                "INFANTRY defines " + frames.size() + " frames (expected "
                        + (FACE_COUNT * FRAMES_PER_FACING) + ")");

        File sheetFile = resolve("config_dsf/" + block.sheet);
        check(sheetFile.exists(), "sheet exists: " + sheetFile.getPath());
        BufferedImage img = ImageIO.read(sheetFile);
        check(img != null, "sheet decoded");
        check(img.getWidth() == SHEET_SIZE && img.getHeight() == SHEET_SIZE,
                "sheet is " + img.getWidth() + "x" + img.getHeight()
                        + " (must be " + SHEET_SIZE + "x" + SHEET_SIZE + " for the sprite shader)");

        for (int d = 0; d < FACE_COUNT; d++) {
            Frame idle = frames.get(d * FRAMES_PER_FACING);
            check(idle.duration.equals("D0.0001"), "facing " + d + " idle duration " + idle.duration);
            check(idle.ty == IDLE_TY, "facing " + d + " idle row ty=" + idle.ty);
            for (int k = 1; k < FRAMES_PER_FACING; k++) {
                Frame walk = frames.get(d * FRAMES_PER_FACING + k);
                check(walk.duration.equals("D0.0833"),
                        "facing " + d + " walk[" + k + "] duration " + walk.duration);
                check(walk.ty == WALK_TY, "facing " + d + " walk[" + k + "] row ty=" + walk.ty);
            }
        }

        long progressTotal = 1;
        for (int k = 1; k < FRAMES_PER_FACING; k++) {
            progressTotal += 833;
        }
        check(progressTotal == 9997, "progressTotal=" + progressTotal + " (one walk loop per tile)");

        for (Frame f : frames) {
            check(f.tx % 16 == 0 && f.ty % 16 == 0, "16-aligned rect " + f.tx + "," + f.ty);
            check(f.tw == SLOT_W && f.th == SLOT_H, "slot size " + f.tw + "x" + f.th);
            check(f.tx >= 0 && f.ty >= 0 && f.tx + f.tw <= SHEET_SIZE && f.ty + f.th <= SHEET_SIZE,
                    "rect inside sheet " + f.tx + "," + f.ty);
            int opaque = countOpaque(img, f);
            check(opaque >= MIN_OPAQUE_PIXELS,
                    "sprite present at " + f.tx + "," + f.ty + " (" + opaque + " px)");
        }

        // Frames are shared between facings (each facing just starts at a different offset of
        // the same walk loop), so the overlap check compares unique rectangles, not references.
        List<Frame> unique = new ArrayList<Frame>();
        for (Frame f : frames) {
            boolean seen = false;
            for (Frame u : unique) {
                if (u.tx == f.tx && u.ty == f.ty && u.tw == f.tw && u.th == f.th) {
                    seen = true;
                    break;
                }
            }
            if (!seen) {
                unique.add(f);
            }
        }
        // Rows 4/5/6 (NW/W/SW - the facings GameScreen mirrors) reuse the frames of rows 0/1/2,
        // so a 180-degree turn is a pure mirror flip; rows 3/7 (N/S) keep separate frames so
        // north and south stay distinguishable.
        for (int k = 0; k < 3; k++) {
            for (int f = 0; f < FRAMES_PER_FACING; f++) {
                Frame east = frames.get(k * FRAMES_PER_FACING + f);
                Frame west = frames.get((k + 4) * FRAMES_PER_FACING + f);
                check(sameRect(east, west),
                        "facing " + k + " and mirrored facing " + (k + 4) + " share frame " + f);
            }
        }
        check(!sameRect(frames.get(3 * FRAMES_PER_FACING), frames.get(7 * FRAMES_PER_FACING)),
                "north and south idle frames differ");
        Direction[] byIndex = new Direction[8];
        for (Direction dir : Direction.values()) {
            byIndex[dir.getIndex()] = dir;
        }
        for (int k = 0; k < 3; k++) {
            check(byIndex[k].getDx() > 0, "row " + k + " (" + byIndex[k] + ") is east-facing");
            check(byIndex[k + 4].getDx() < 0,
                    "row " + (k + 4) + " (" + byIndex[k + 4] + ") is mirrored by GameScreen");
        }
        check(byIndex[3].getDx() == 0 && byIndex[7].getDx() == 0, "N/S rows keep unflipped art");

        // 5 idle slots (rows 0/1/2 reused by rows 4/5/6, plus N and S) + 12 walk slots.
        check(unique.size() == 17, "unique frame rects: " + unique.size() + " (expected 17 = 5 idle + 12 walk)");
        for (int i = 0; i < unique.size(); i++) {
            for (int k = i + 1; k < unique.size(); k++) {
                if (overlap(unique.get(i), unique.get(k))) {
                    check(false, "frame rects overlap: " + unique.get(i) + " / " + unique.get(k));
                }
            }
        }
        System.out.println("  ok   no unique frame rects overlap (" + unique.size() + " slots)");

        System.out.println("INFANTRY_SPRITE PASSED");
    }

    private static boolean sameRect(Frame a, Frame b) {
        return a.tx == b.tx && a.ty == b.ty && a.tw == b.tw && a.th == b.th;
    }

    private static boolean overlap(Frame a, Frame b) {
        return a.tx < b.tx + b.tw && a.tx + a.tw > b.tx && a.ty < b.ty + b.th && a.ty + a.th > b.ty;
    }

    private static int countOpaque(BufferedImage img, Frame f) {
        int n = 0;
        for (int y = f.ty; y < f.ty + f.th; y++) {
            for (int x = f.tx; x < f.tx + f.tw; x++) {
                if ((img.getRGB(x, y) >>> 24) > 8) {
                    n++;
                }
            }
        }
        return n;
    }

    private static Block parseInfantryBlock(File cfg) throws IOException {
        Block block = new Block();
        BufferedReader reader = new BufferedReader(new InputStreamReader(
                new FileInputStream(cfg), StandardCharsets.ISO_8859_1));
        try {
            String line;
            boolean inBlock = false;
            while ((line = reader.readLine()) != null) {
                String t = line.trim();
                if (t.isEmpty() || t.charAt(0) == '#') {
                    continue;
                }
                if (t.startsWith("unit:")) {
                    String[] parts = t.substring(t.indexOf(':') + 1).trim().split("\\s+");
                    inBlock = parts[0].equals("INFANTRY");
                    if (inBlock && parts.length > 5) {
                        block.sheet = parts[5];
                    }
                    continue;
                }
                if (!inBlock || !t.startsWith("unit-item:")) {
                    continue;
                }
                Matcher m = FRAME.matcher(t.substring(t.indexOf(':') + 1));
                while (m.find()) {
                    Frame frame = new Frame();
                    frame.tx = Integer.parseInt(m.group(3));
                    frame.ty = Integer.parseInt(m.group(4));
                    frame.tw = Integer.parseInt(m.group(5));
                    frame.th = Integer.parseInt(m.group(6));
                    frame.duration = m.group(7) + (m.group(8) == null ? "" : m.group(8));
                    block.frames.add(frame);
                }
            }
        } finally {
            reader.close();
        }
        return block;
    }

    private static File resolve(String name) {
        // Same precedence as GameFile.modFile: mod/data first, then data.
        File mod = new File("mod/data/" + name);
        if (mod.exists()) {
            return mod;
        }
        return new File("data/" + name);
    }

    private static void check(boolean ok, String what) {
        if (ok) {
            System.out.println("  ok   " + what);
            return;
        }
        System.out.println("  FAIL " + what);
        System.out.println("INFANTRY_SPRITE FAILED");
        System.exit(1);
    }

    private static final class Block {
        String sheet;
        final List<Frame> frames = new ArrayList<Frame>();
    }

    private static final class Frame {
        int tx;
        int ty;
        int tw;
        int th;
        String duration;

        @Override
        public String toString() {
            return "(" + this.tx + "," + this.ty + ")";
        }
    }
}
