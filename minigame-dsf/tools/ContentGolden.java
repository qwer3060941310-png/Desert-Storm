// Dev harness: dump the Retail DSF content tables (SubConfigDSF) as JSON.
// Compile from d:/源代码 with:
//   javac -encoding UTF-8 -cp "dist/*" -d minigame-dsf/tools minigame-dsf/tools/ContentGolden.java
// Run from a CWD without mod/ with:
//   java -cp "D:/源代码/dist/*;D:/源代码/minigame-dsf/tools" ContentGolden <out.json>
import com.badlogic.gdx.Application;
import com.badlogic.gdx.Gdx;
import com.desertstormfront.config.GameConfig;
import com.noblemaster.lib.data.DateTime;
import com.noblemaster.lib.data.Version;
import com.noblemaster.lib.i18n.Messages;
import java.lang.reflect.Proxy;

public final class ContentGolden {
    private static String q(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    public static void main(String[] args) throws Exception {
        Gdx.app = (Application) Proxy.newProxyInstance(
            Application.class.getClassLoader(), new Class<?>[]{Application.class},
            (proxy, method, methodArgs) -> null);
        GameConfig.configure("dsf", new Version("1.0.0"), new DateTime(0L),
                false, false, 800, 600, false);

        StringBuilder out = new StringBuilder();
        String[] raw = GameConfig.getMissionDescriptions();
        out.append("{\n\"missionCount\": ").append(raw.length).append(",\n");
        out.append("\"missionDescriptions\": [");
        for (int i = 0; i < raw.length; i++) {
            if (i > 0) out.append(',');
            out.append(q(Messages.get(raw[i])));
        }
        out.append("],\n\"missionDescriptionKeys\": [");
        for (int i = 0; i < raw.length; i++) {
            if (i > 0) out.append(',');
            String k = raw[i].split("\\[i18n\\]", 2)[0];
            out.append(q(k));
        }
        out.append("],\n\"tutorials\": [");
        String[][] tut = GameConfig.getTutorialTexts();
        for (int i = 0; i < tut.length; i++) {
            if (i > 0) out.append(',');
            out.append('[');
            for (int j = 0; j < 4; j++) {
                if (j > 0) out.append(',');
                out.append(q(tut[i][j] == null ? null : Messages.get(tut[i][j])));
            }
            out.append(']');
        }
        out.append("],\n\"tutorialRaw\": [");
        for (int i = 0; i < tut.length; i++) {
            if (i > 0) out.append(',');
            out.append('[');
            for (int j = 0; j < 4; j++) {
                if (j > 0) out.append(',');
                out.append(q(tut[i][j]));
            }
            out.append(']');
        }
        out.append("],\n\"campaignMissionIndices\": [");
        int[] idx = GameConfig.getCampaignMissionIndices();
        for (int i = 0; i < idx.length; i++) {
            if (i > 0) out.append(',');
            out.append(idx[i]);
        }
        out.append("],\n\"campaignStory\": ").append(q(Messages.get(GameConfig.getCampaignStory())));
        out.append(",\n\"campaignCompleteText\": ").append(q(Messages.get(GameConfig.getCampaignCompleteText())));
        out.append("\n}\n");
        java.nio.file.Files.write(java.nio.file.Paths.get(args[0]),
                out.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
