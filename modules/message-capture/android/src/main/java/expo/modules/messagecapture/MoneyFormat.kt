package expo.modules.messagecapture

/**
 * Pure JVM money formatting for capture candidates (D-09).
 *
 * Mirrors src/domain/money.ts: `Rs` + NBSP + South Asian grouped rupees and
 * `.dd` only when the paisa fraction is non-zero. Integer arithmetic only.
 */
object MoneyFormat {
  const val MIN_AMOUNT_MINOR = 1L
  const val MAX_AMOUNT_MINOR = 9_999_999_999L

  private const val NBSP = '\u00A0'

  fun groupSouthAsian(value: Long): String {
    require(value >= 0L) { "groupSouthAsian expects a non-negative value" }

    val digits = value.toString()
    if (digits.length <= 3) {
      return digits
    }

    val lastThree = digits.substring(digits.length - 3)
    var remaining = digits.substring(0, digits.length - 3)
    val groups = mutableListOf<String>()
    while (remaining.length > 2) {
      groups.add(0, remaining.substring(remaining.length - 2))
      remaining = remaining.substring(0, remaining.length - 2)
    }
    groups.add(0, remaining)
    return groups.joinToString(separator = ",") + "," + lastThree
  }

  fun format(amountMinor: Long): String {
    require(amountMinor >= 0L) { "MoneyFormat.format expects a non-negative amount" }

    val rupees = amountMinor / 100L
    val paisa = amountMinor % 100L
    val base = "Rs$NBSP${groupSouthAsian(rupees)}"
    if (paisa == 0L) {
      return base
    }
    return base + "." + paisa.toString().padStart(2, '0')
  }
}
