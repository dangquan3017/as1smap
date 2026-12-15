package vn.anhson.safemap;

import static org.junit.Assert.assertEquals;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Widget và bản web phải tính R giống hệt nhau (lỗi F8 trong báo cáo kiểm thử).
 * risk_vectors.json sinh từ src/lib/risk.ts bằng: npx tsx scripts/risk-vectors.ts
 */
public class RiskCalcTest {
    private static JSONArray vectors() throws Exception {
        try (InputStream in = RiskCalcTest.class.getClassLoader().getResourceAsStream("risk_vectors.json");
             Scanner sc = new Scanner(in, StandardCharsets.UTF_8.name()).useDelimiter("\\A")) {
            return new JSONArray(sc.next());
        }
    }

    @Test public void matchesWebModel2() throws Exception {
        JSONArray all = vectors();
        assertEquals(60, all.length());
        for (int n = 0; n < all.length(); n++) {
            JSONObject c = all.getJSONObject(n);
            JSONArray a = c.getJSONArray("mm");
            double[] mm = new double[a.length()];
            for (int i = 0; i < mm.length; i++) mm[i] = a.getDouble(i);
            RiskCalc.Rain r = RiskCalc.features(mm, c.getInt("nowIdx"));
            JSONObject w = c.getJSONObject("rain");
            String at = "bộ số " + n;
            assertEquals(at + " past24", w.getDouble("past24"), r.past24, 1e-9);
            assertEquals(at + " next24", w.getDouble("next24"), r.next24, 1e-9);
            assertEquals(at + " around72", w.getDouble("around72"), r.around72, 1e-9);
            assertEquals(at + " maxI", w.getDouble("maxI"), r.maxI, 1e-9);
            assertEquals(at + " caine", w.getDouble("caineRatio"), r.caineRatio, 1e-9);
            assertEquals(at + " R ngập", c.getDouble("rFlood"),
                    RiskCalc.floodR(r, c.getDouble("sLow"), c.getDouble("wRiver"), c.getDouble("floodBonus")), 1e-9);
            assertEquals(at + " R sạt", c.getDouble("rSlide"),
                    RiskCalc.slideR(r, c.getDouble("sSlope"), c.getDouble("slideBonus")), 1e-9);
        }
    }

    @Test public void dryWeatherIsZero() {
        RiskCalc.Rain r = RiskCalc.features(new double[120], 72);
        assertEquals(0, RiskCalc.floodR(r, 10, 0, 0), 1e-9);
        assertEquals(0, RiskCalc.slideR(r, 10, 0), 1e-9);
    }

    @Test public void thresholds() {
        assertEquals("safe", RiskCalc.levelKey(3.9));
        assertEquals("watch", RiskCalc.levelKey(4.0));
        assertEquals("watch", RiskCalc.levelKey(6.9));
        assertEquals("danger", RiskCalc.levelKey(7.0));
    }

    @Test public void nowIndexPicksCurrentHour() {
        String[] t = new String[30];
        for (int i = 0; i < 24; i++) t[i] = String.format("2026-12-09T%02d:00", i);
        for (int i = 24; i < 30; i++) t[i] = String.format("2026-12-10T%02d:00", i - 24);
        assertEquals(17, RiskCalc.nowIndex(t, "2026-12-09T17:00"));
        assertEquals(24, RiskCalc.nowIndex(t, "2026-12-10T00:00"));
    }

    @Test public void vietnamHour() {
        // 2026-12-09 10:30 UTC = 17:30 giờ Việt Nam
        assertEquals("2026-12-09T17:00", RiskCalc.vietnamHourKey(1796812200000L));
    }

    @Test public void vnFormat() {
        assertEquals("6,4", RiskCalc.vn(6.4));
    }
}
