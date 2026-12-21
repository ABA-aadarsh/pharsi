package expo.modules.messagecapture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TransactionMessageParserTest {
  private data class CandidateVector(
    val text: String,
    val kind: CaptureKind,
    val amountMinor: Long,
  )

  private fun parseCandidate(text: String): TransactionMessageParser.Result.Candidate {
    val result = TransactionMessageParser.parse(text, "")
    assertTrue("Expected Candidate for <$text> but was $result", result is TransactionMessageParser.Result.Candidate)
    return result as TransactionMessageParser.Result.Candidate
  }

  private fun ignoredReason(text: String): String {
    val result = TransactionMessageParser.parse(text, "")
    assertTrue("Expected Ignored for <$text> but was $result", result is TransactionMessageParser.Result.Ignored)
    return (result as TransactionMessageParser.Result.Ignored).reason
  }

  private fun assertCandidate(text: String, kind: CaptureKind, amountMinor: Long) {
    val candidate = parseCandidate(text)
    assertEquals("kind for <$text>", kind, candidate.kind)
    assertEquals("amountMinor for <$text>", amountMinor, candidate.amountMinor)
  }

  @Test
  fun parsesRequiredCandidateVectors() {
    val vectors = listOf(
      CandidateVector(
        "Your account XXXX1234 has been debited Rs. 5,000 via ATM on 2026-12-21.",
        CaptureKind.EXPENSE,
        500_000L,
      ),
      CandidateVector(
        "Payment of Rs 450 successful at Bhatbhateni",
        CaptureKind.EXPENSE,
        45_000L,
      ),
      CandidateVector(
        "You have received Rs 12,500 from RAM BAHADUR",
        CaptureKind.INCOME,
        1_250_000L,
      ),
      CandidateVector(
        "Your A/C XX123 credited with NPR 1,25,000.50 on 21-12-2026",
        CaptureKind.INCOME,
        12_500_050L,
      ),
      CandidateVector(
        "Rs 500 debited. Avl Bal Rs 87,340.",
        CaptureKind.EXPENSE,
        50_000L,
      ),
      CandidateVector(
        "Avl Bal: Rs 900. Debited Rs 50",
        CaptureKind.EXPENSE,
        5_000L,
      ),
      CandidateVector(
        "Rs 500 debited from your account. Earned reward points Rs 50.",
        CaptureKind.EXPENSE,
        50_000L,
      ),
      CandidateVector(
        "INR? no: NPR 250 paid to Nepal Telecom",
        CaptureKind.EXPENSE,
        25_000L,
      ),
      CandidateVector(
        "250.00 Rs debited from wallet",
        CaptureKind.EXPENSE,
        25_000L,
      ),
      CandidateVector(
        "Rs 1,000 debited from A/C. Never share your OTP with anyone.",
        CaptureKind.EXPENSE,
        100_000L,
      ),
      CandidateVector(
        "Deposit of Rs 1000 in your account",
        CaptureKind.INCOME,
        100_000L,
      ),
      CandidateVector(
        "Refund of Rs 0.50 credited",
        CaptureKind.INCOME,
        50L,
      ),
      CandidateVector(
        "Cashback credited Rs 25",
        CaptureKind.INCOME,
        2_500L,
      ),
      CandidateVector(
        "Your card charged Rs 999 at Store",
        CaptureKind.EXPENSE,
        99_900L,
      ),
    )
    for (vector in vectors) {
      assertCandidate(vector.text, vector.kind, vector.amountMinor)
    }
  }

  @Test
  fun parsesAdditionalIndianGroupingAndShopVectors() {
    assertCandidate("Rs 1,23,456 debited", CaptureKind.EXPENSE, 12_345_600L)
    assertCandidate("Rs 500 debited at Shop", CaptureKind.EXPENSE, 50_000L)
  }

  @Test
  fun parsesTitleAndBodyTogether() {
    val result = TransactionMessageParser.parse(
      "Alert",
      "You have received Rs 12,500 from RAM BAHADUR",
    )
    assertTrue(result is TransactionMessageParser.Result.Candidate)
    val candidate = result as TransactionMessageParser.Result.Candidate
    assertEquals(CaptureKind.INCOME, candidate.kind)
    assertEquals(1_250_000L, candidate.amountMinor)
  }

  @Test
  fun acceptsMaximumAmountBoundary() {
    assertCandidate("Rs 9,99,99,999.99 debited", CaptureKind.EXPENSE, 9_999_999_999L)
  }

  @Test
  fun rejectsTenBillionPaisaBoundary() {
    assertEquals(
      TransactionMessageParser.REASON_AMOUNT_OUT_OF_RANGE,
      ignoredReason("Rs 10,00,00,000 debited"),
    )
  }

  @Test
  fun ignoresEmptyText() {
    assertEquals(
      TransactionMessageParser.REASON_EMPTY,
      ignoredReason(""),
    )
    val whitespace = TransactionMessageParser.parse("  ", "\n\t ")
    assertTrue(whitespace is TransactionMessageParser.Result.Ignored)
    assertEquals(
      TransactionMessageParser.REASON_EMPTY,
      (whitespace as TransactionMessageParser.Result.Ignored).reason,
    )
    val nulls = TransactionMessageParser.parse(null, null)
    assertTrue(nulls is TransactionMessageParser.Result.Ignored)
    assertEquals(
      TransactionMessageParser.REASON_EMPTY,
      (nulls as TransactionMessageParser.Result.Ignored).reason,
    )
  }

  @Test
  fun ignoresRedactedContent() {
    assertEquals(
      TransactionMessageParser.REASON_REDACTED,
      ignoredReason("Sensitive notification content hidden"),
    )
    assertEquals(
      TransactionMessageParser.REASON_REDACTED,
      ignoredReason("Notification content hidden"),
    )
  }

  @Test
  fun ignoresOtpPatternsBeforeAmountAndKind() {
    assertEquals(
      TransactionMessageParser.REASON_OTP,
      ignoredReason("123456 is your OTP for transaction of Rs 500"),
    )
    assertEquals(
      TransactionMessageParser.REASON_OTP,
      ignoredReason("Use OTP 4821 to verify your login"),
    )
  }

  @Test
  fun ignoresFailedAndRequestNotifications() {
    assertEquals(
      TransactionMessageParser.REASON_FAILURE_OR_REQUEST,
      ignoredReason("Transaction of Rs 500 failed"),
    )
    assertEquals(
      TransactionMessageParser.REASON_FAILURE_OR_REQUEST,
      ignoredReason("Payment declined for Rs 500"),
    )
    assertEquals(
      TransactionMessageParser.REASON_FAILURE_OR_REQUEST,
      ignoredReason("Payment request of Rs 500 from Ram"),
    )
  }

  @Test
  fun failureTermsRespectWordBoundariesAndPunctuation() {
    assertEquals(
      TransactionMessageParser.REASON_FAILURE_OR_REQUEST,
      ignoredReason("Rs 500 failed."),
    )
    assertCandidate("Rs 500 debited unfailed", CaptureKind.EXPENSE, 50_000L)
  }

  @Test
  fun ignoresEveryFailureOrRequestTerm() {
    val terms = listOf(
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
    )
    for (term in terms) {
      assertEquals(
        "failure term <$term>",
        TransactionMessageParser.REASON_FAILURE_OR_REQUEST,
        ignoredReason("$term Rs 500 debited"),
      )
    }
  }

  @Test
  fun ignoresPromotionalNotifications() {
    assertEquals(
      TransactionMessageParser.REASON_PROMO,
      ignoredReason("Spend Rs 500 and get cashback offer"),
    )
    assertEquals(
      TransactionMessageParser.REASON_PROMO,
      ignoredReason("Exclusive offer: Rs 500 off"),
    )
  }

  @Test
  fun ignoresEveryPromoTerm() {
    val terms = listOf(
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
    )
    for (term in terms) {
      assertEquals(
        "promo term <$term>",
        TransactionMessageParser.REASON_PROMO,
        ignoredReason("$term Rs 500 debited"),
      )
    }
  }

  @Test
  fun promoTermsRespectWholeWordBoundaries() {
    assertCandidate("Rs 500 debited at Window Shop", CaptureKind.EXPENSE, 50_000L)
  }

  @Test
  fun ignoresAmbiguousKind() {
    assertEquals(
      TransactionMessageParser.REASON_AMBIGUOUS_KIND,
      ignoredReason("Rs 500 debited from account and Rs 500 credited to wallet"),
    )
    assertEquals(
      TransactionMessageParser.REASON_AMBIGUOUS_KIND,
      ignoredReason("Rs 500 debited and Rs 500 credited"),
    )
  }

  @Test
  fun ignoresNoKindAndNoAmount() {
    assertEquals(TransactionMessageParser.REASON_NO_KIND, ignoredReason("Rs 500.00"))
    assertEquals(
      TransactionMessageParser.REASON_NO_AMOUNT,
      ignoredReason("Your account 1234567890 was updated"),
    )
  }

  @Test
  fun ignoresOutOfRangeAmounts() {
    assertEquals(
      TransactionMessageParser.REASON_AMOUNT_OUT_OF_RANGE,
      ignoredReason("Rs 0 debited"),
    )
    assertEquals(
      TransactionMessageParser.REASON_AMOUNT_OUT_OF_RANGE,
      ignoredReason("Rs 99999999999 debited"),
    )
  }

  @Test
  fun skipsMalformedNumberTokens() {
    assertEquals(
      TransactionMessageParser.REASON_NO_AMOUNT,
      ignoredReason("Rs 1,2,34,567 debited"),
    )
  }

  @Test
  fun skipsBalanceAndRewardContextAmountsBeforeChoosingFirstRemaining() {
    assertEquals(
      TransactionMessageParser.REASON_NO_AMOUNT,
      ignoredReason("Available balance is Rs 500"),
    )
    assertEquals(
      TransactionMessageParser.REASON_NO_AMOUNT,
      ignoredReason("Reward points Rs 50"),
    )
    assertCandidate(
      "Rs 500 debited. Available balance is Rs 9,000 and fee Rs 25.",
      CaptureKind.EXPENSE,
      50_000L,
    )
  }

  @Test
  fun amountRawMatchOrderHandlesSuffixForm() {
    assertCandidate("250.00 Rs debited", CaptureKind.EXPENSE, 25_000L)
    assertCandidate("NPR 1,000 debited", CaptureKind.EXPENSE, 100_000L)
  }
}
