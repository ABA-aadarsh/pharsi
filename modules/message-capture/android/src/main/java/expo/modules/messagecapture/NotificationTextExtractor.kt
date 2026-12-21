package expo.modules.messagecapture

/**
 * Pure JVM extraction of notification body text.
 *
 * Priority is the first non-blank of bigText, text, then the joined
 * textLines. The result is only used in memory by the parser; callers never
 * log or persist it.
 */
object NotificationTextExtractor {
  fun extractBody(
    bigText: String?,
    text: String?,
    textLines: List<CharSequence>?,
  ): String {
    if (!bigText.isNullOrBlank()) {
      return bigText
    }
    if (!text.isNullOrBlank()) {
      return text
    }
    if (textLines == null || textLines.isEmpty()) {
      return ""
    }
    val joined = textLines.joinToString(separator = "\n") { line -> line.toString() }
    return if (joined.isBlank()) "" else joined
  }
}
