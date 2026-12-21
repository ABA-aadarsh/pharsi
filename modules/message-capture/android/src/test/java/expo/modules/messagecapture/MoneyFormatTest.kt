package expo.modules.messagecapture

import org.junit.Assert.assertEquals
import org.junit.Test

class MoneyFormatTest {
  @Test
  fun formatsWholeRupeesWithoutPaisa() {
    assertEquals("Rs\u00A0250", MoneyFormat.format(25_000L))
    assertEquals("Rs\u00A01", MoneyFormat.format(100L))
    assertEquals("Rs\u00A01,000", MoneyFormat.format(100_000L))
    assertEquals("Rs\u00A01,25,000", MoneyFormat.format(12_500_000L))
  }

  @Test
  fun formatsPaisaOnlyWhenNonZero() {
    assertEquals("Rs\u00A00.50", MoneyFormat.format(50L))
    assertEquals("Rs\u00A01,25,000.50", MoneyFormat.format(12_500_050L))
    assertEquals("Rs\u00A012.05", MoneyFormat.format(1_205L))
  }

  @Test
  fun formatsMaximumSingleAmountBoundary() {
    assertEquals("Rs\u00A09,99,99,999.99", MoneyFormat.format(9_999_999_999L))
  }

  @Test
  fun usesSouthAsianGroupingForLargeValues() {
    assertEquals("1,23,456", MoneyFormat.groupSouthAsian(123_456L))
    assertEquals("9,99,99,999", MoneyFormat.groupSouthAsian(99_999_999L))
    assertEquals("12,34,56,789", MoneyFormat.groupSouthAsian(123_456_789L))
  }

  @Test
  fun usesNonBreakingSpaceBetweenCurrencyAndAmount() {
    val formatted = MoneyFormat.format(12_500_050L)
    assertEquals("Rs\u00A01,25,000.50", formatted)
    assertEquals(-1, formatted.indexOf(' '))
  }
}
