// Dev harness: emit the Java DirectionFieldPathFinder golden for tools/pathfield-golden.json.
// Compile from d:/源代码 with: javac -cp "dist/*" -d minigame-dsf/tools minigame-dsf/tools/PathFieldGolden.java
// Run with: java -cp "dist/*;minigame-dsf/tools" PathFieldGolden
import com.badlogic.gdx.Application;
import com.badlogic.gdx.Gdx;
import com.desertstormfront.game.model.Domain;
import com.desertstormfront.world.Neighbor;
import com.desertstormfront.world.TerrainGrid;
import java.lang.reflect.Proxy;

public class PathFieldGolden {
    private static int index(Neighbor n) {
        if (!n.isValid()) return 0;
        return ((n.getDy() + 1) << 2) + (n.getDx() + 2);
    }

    public static void main(String[] args) {
        Gdx.app = (Application) Proxy.newProxyInstance(
            Application.class.getClassLoader(), new Class<?>[]{Application.class},
            (proxy, method, methodArgs) -> null);
        int w = 6, h = 6;
        TerrainGrid grid = new TerrainGrid(w, h);
        StringBuilder out = new StringBuilder();
        out.append("{\n\"width\": ").append(w).append(", \"height\": ").append(h).append(",\n");
        out.append("\"corners\": [");
        for (int y = 0; y <= h; y++) {
            if (y > 0) out.append(',');
            out.append('[');
            for (int x = 0; x <= w; x++) {
                boolean land = ((x * 7 + y * 11 + (x * y) % 5) % 7) < 4;
                grid.setCornerLand(x, y, land);
                if (x > 0) out.append(',');
                out.append(land ? 1 : 0);
            }
            out.append(']');
        }
        out.append("],\n\"canDomainEnter\": {");
        grid.buildTerrain(null);
        Domain[] domains = Domain.values();
        for (int d = 0; d < domains.length; d++) {
            if (d > 0) out.append(',');
            out.append('"').append(d).append("\": [");
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    if (x + y * w > 0) out.append(',');
                    out.append(grid.canDomainEnter(domains[d], x, y) ? 1 : 0);
                }
            }
            out.append(']');
        }
        out.append("},\n\"neighbors\": {");
        for (int d = 0; d < domains.length; d++) {
            if (d > 0) out.append(',');
            out.append('"').append(d).append("\": [");
            for (int ty = 0; ty < h; ty++) {
                for (int tx = 0; tx < w; tx++) {
                    int target = tx + ty * w;
                    if (target > 0) out.append(',');
                    out.append('[');
                    for (int fy = 0; fy < h; fy++) {
                        for (int fx = 0; fx < w; fx++) {
                            int from = fx + fy * w;
                            if (from > 0) out.append(',');
                            Neighbor n = grid.findNeighbor(domains[d], fx, fy, tx, ty);
                            out.append(index(n));
                        }
                    }
                    out.append(']');
                }
            }
            out.append(']');
        }
        out.append("},\n\"reachable\": {");
        for (int d = 0; d < domains.length; d++) {
            if (d > 0) out.append(',');
            out.append('"').append(d).append("\": [");
            for (int ty = 0; ty < h; ty++) {
                for (int tx = 0; tx < w; tx++) {
                    int target = tx + ty * w;
                    if (target > 0) out.append(',');
                    out.append('[');
                    for (int fy = 0; fy < h; fy++) {
                        for (int fx = 0; fx < w; fx++) {
                            int from = fx + fy * w;
                            if (from > 0) out.append(',');
                            Neighbor n = grid.findReachableNeighbor(domains[d], fx, fy, tx, ty);
                            out.append(index(n));
                        }
                    }
                    out.append(']');
                }
            }
            out.append(']');
        }
        out.append("}\n}\n");
        System.out.print(out);
    }
}
