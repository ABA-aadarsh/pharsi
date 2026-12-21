package expo.modules.messagecapture

enum class CaptureKind(val wireValue: String) {
  EXPENSE("expense"),
  INCOME("income");

  companion object {
    fun fromWireValue(value: String): CaptureKind? =
      values().firstOrNull { kind -> kind.wireValue == value }
  }
}

/**
 * Pure JVM notification parser (capture spec §5.2).
 *
 * Input title and body stay in memory only. The result contains derived
 * fields (kind and integer paisa) or a fixed static ignore reason; no text
 * ever leaves the parser.
 */
object TransactionMessageParser {
  sealed class Result {
    data class Candidate(val kind: CaptureKind, val amountMinor: Long) : Result()

    data class Ignored(val reason: String) : Result()
  }

  const val REASON_EMPTY = "empty"
  const val REASON_REDACTED = "redacted"
  const val REASON_OTP = "otp"
  const val REASON_FAILURE_OR_REQUEST = "failure_or_request"
  const val REASON_PROMO = "promo"
  const val REASON_NO_AMOUNT = "no_amount"
  const val REASON_AMOUNT_OUT_OF_RANGE = "amount_out_of_range"
  const val REASON_NO_KIND = "no_kind"
  const val REASON_AMBIGUOUS_KIND = "ambiguous_kind"

  private const val MAX_AMOUNT_MINOR = 9_999_999_999L

  private val WHITESPACE_REGEX = Regex("""\s+""")

  private val OTP_PATTERNS = listOf(
    Regex(
      """\b(otp|o\.t\.p\.?|one[- ]time password|verification code|security code|passcode|login code|auth code)\b[^0-9]{0,24}\b\d{4,8}\b""",
    ),
    Regex(
      """\b\d{4,8}\b[^a-z0-9]{0,8}(is (your|the) )?(otp|verification code|security code|passcode|login code|auth code)\b""",
    ),
  )

  private val FAILURE_PATTERNS = phrasePatterns(
    listOf(
      "declined",
      "failed",
      "unsuccessful",
      "not successful",
      "cancelled",
      "canceled",
      "reversed",
      "insufficient balance",
      "insufficient funds",
      "expired",
      "payment request",
      "collect request",
      "funds request",
      "money request",
      "please pay",
    ),
  )

  private val REWARD_POINTS_PHRASE_REGEX = Regex("""\breward\s+points\b""")

  private val PROMO_PATTERNS = phrasePatterns(
    listOf(
      "offer",
      "discount",
      "coupon",
      "promo",
      "promotion",
      "cashback offer",
      "win",
      "winner",
      "lottery",
      "apply now",
      "click",
      "http",
      "https",
      "www",
      "subscribe",
      "limit increased",
      "emi",
      "due",
      "reward",
      "points",
      "refer",
      "referral",
      "invite",
      "sale",
      "deal",
      "voucher",
    ),
  )

  private val EXPENSE_PATTERNS = phrasePatterns(
    listOf(
      "debited",
      "debit",
      "spent",
      "paid",
      "purchase",
      "purchased",
      "withdrawn",
      "withdrawal",
      "transferred to",
      "transfer to",
      "sent to",
      "deducted",
      "charged",
      "payment of",
      "payment to",
    ),
  )

  private val INCOME_PATTERNS = phrasePatterns(
    listOf(
      "credited",
      "received",
      "deposited",
      "deposit of",
      "refund",
      "refunded",
      "cashback credited",
    ),
  )

  private val BLOCKED_CONTEXT_REGEX = Regex(
    """\b(balance|bal|available|avail|limit|reward|points|cashback|due|fee|charge|charges)\b""",
  )

  private val PREFIX_AMOUNT_REGEX = Regex(
    """(?:\brs\.?|\bnpr|\bnrs\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)""",
    RegexOption.IGNORE_CASE,
  )

  private val SUFFIX_AMOUNT_REGEX = Regex(
    """([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:\brs\.?|\bnpr|\bnrs\.?)\b""",
    RegexOption.IGNORE_CASE,
  )

  private val GROUPED_NUMBER_REGEX = Regex("""^[0-9]{1,3}(,[0-9]{2,3})*(?:\.[0-9]{1,2})?$""")

  private val PLAIN_NUMBER_REGEX = Regex("""^[0-9]+(?:\.[0-9]{1,2})?$""")

  private data class RawAmount(val startIndex: Int, val token: String)

  private fun phrasePatterns(terms: List<String>): List<Regex> =
    terms.map { term ->
      val expression = term.replace(" ", """\s+""")
      Regex("""\b$expression\b""")
    }

  fun parse(title: String?, body: String?): Result {
    val combined = (title ?: "") + "\n" + (body ?: "")

    if (combined.trim().isEmpty()) {
      return Result.Ignored(REASON_EMPTY)
    }

    val lowerCombined = combined.lowercase()
    if (
      lowerCombined.contains("sensitive notification content hidden") ||
      lowerCombined.contains("notification content hidden")
    ) {
      return Result.Ignored(REASON_REDACTED)
    }

    val lowerCollapsed = combined.trim().replace(WHITESPACE_REGEX, " ").lowercase()
    if (OTP_PATTERNS.any { pattern -> pattern.containsMatchIn(lowerCollapsed) }) {
      return Result.Ignored(REASON_OTP)
    }

    if (FAILURE_PATTERNS.any { pattern -> pattern.containsMatchIn(lowerCollapsed) }) {
      return Result.Ignored(REASON_FAILURE_OR_REQUEST)
    }

    // "reward points" is a balance/reward context phrase that can appear in a
    // real transaction alert (parser vector 7); its amounts are excluded in
    // the amount step. Other promo terms still reject the message.
    val promoText = REWARD_POINTS_PHRASE_REGEX.replace(lowerCollapsed, " ")
    if (PROMO_PATTERNS.any { pattern -> pattern.containsMatchIn(promoText) }) {
      return Result.Ignored(REASON_PROMO)
    }

    val firstAmount = findFirstRemainingAmount(combined)
      ?: return Result.Ignored(REASON_NO_AMOUNT)
    val amountMinor = parseAmountMinor(firstAmount)
      ?: return Result.Ignored(REASON_AMOUNT_OUT_OF_RANGE)

    val hasExpense = EXPENSE_PATTERNS.any { pattern -> pattern.containsMatchIn(lowerCollapsed) }
    val hasIncome = INCOME_PATTERNS.any { pattern -> pattern.containsMatchIn(lowerCollapsed) }

    return when {
      hasExpense && hasIncome -> Result.Ignored(REASON_AMBIGUOUS_KIND)
      hasExpense -> Result.Candidate(CaptureKind.EXPENSE, amountMinor)
      hasIncome -> Result.Candidate(CaptureKind.INCOME, amountMinor)
      else -> Result.Ignored(REASON_NO_KIND)
    }
  }

  private fun findFirstRemainingAmount(text: String): String? {
    val rawMatches = mutableListOf<RawAmount>()
    PREFIX_AMOUNT_REGEX.findAll(text).forEach { match ->
      val token = match.groupValues.getOrNull(1) ?: return@forEach
      rawMatches.add(RawAmount(match.range.first, token))
    }
    SUFFIX_AMOUNT_REGEX.findAll(text).forEach { match ->
      val token = match.groupValues.getOrNull(1) ?: return@forEach
      rawMatches.add(RawAmount(match.range.first, token))
    }
    rawMatches.sortBy { raw -> raw.startIndex }

    for (raw in rawMatches) {
      if (!isValidNumberToken(raw.token)) {
        continue
      }
      val context = blockedContext(text, raw.startIndex)
      if (BLOCKED_CONTEXT_REGEX.containsMatchIn(context)) {
        continue
      }
      return raw.token
    }
    return null
  }

  private fun isValidNumberToken(token: String): Boolean =
    GROUPED_NUMBER_REGEX.matches(token) || PLAIN_NUMBER_REGEX.matches(token)

  /**
   * Up to 24 characters immediately before the matched token, lowercased.
   * The context stops at a sentence boundary so a previous balance sentence
   * does not block a later transaction amount. The income phrase
   * "cashback credited" is a transaction verb, not a balance/reward context.
   */
  private fun blockedContext(original: String, startIndex: Int): String {
    val fromIndex = maxOf(0, startIndex - 24)
    var context = original.substring(fromIndex, startIndex).lowercase()
    val lastBoundary = listOf('.', '!', '?', ';', '\n')
      .map { boundary -> context.lastIndexOf(boundary) }
      .maxOrNull() ?: -1
    if (lastBoundary >= 0) {
      context = context.substring(lastBoundary + 1)
    }
    return context.replace("cashback credited", " ")
  }

  private fun parseAmountMinor(token: String): Long? {
    val dotIndex = token.indexOf('.')
    val wholePart = if (dotIndex >= 0) token.substring(0, dotIndex) else token
    val fractionPart = if (dotIndex >= 0) token.substring(dotIndex + 1) else ""

    val whole = wholePart.replace(",", "").toLongOrNull() ?: return null
    if (whole > MAX_AMOUNT_MINOR / 100L) {
      return null
    }
    val fraction = if (fractionPart.isEmpty()) {
      0L
    } else {
      (fractionPart + "00").substring(0, 2).toLongOrNull() ?: return null
    }
    val amountMinor = whole * 100L + fraction
    if (amountMinor < 1L || amountMinor > MAX_AMOUNT_MINOR) {
      return null
    }
    return amountMinor
  }
}
