package vn.anhson.safemap;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Chọn bố cục widget theo kích thước ô (dp). */
public class WidgetSizeTest {
    @Test
    public void picksLayoutBySize() {
        assertEquals(RiskWidgetProvider.Size.MEDIUM, RiskWidgetProvider.sizeFor(0, 0));     // chưa biết kích thước
        assertEquals(RiskWidgetProvider.Size.SMALL, RiskWidgetProvider.sizeFor(150, 60));   // 2×1
        assertEquals(RiskWidgetProvider.Size.SQUARE, RiskWidgetProvider.sizeFor(170, 180)); // 2×2
        assertEquals(RiskWidgetProvider.Size.SMALL, RiskWidgetProvider.sizeFor(320, 80));   // 4×1
        assertEquals(RiskWidgetProvider.Size.MEDIUM, RiskWidgetProvider.sizeFor(320, 170)); // 4×2
        assertEquals(RiskWidgetProvider.Size.LARGE, RiskWidgetProvider.sizeFor(320, 260));  // 4×3
    }
}
