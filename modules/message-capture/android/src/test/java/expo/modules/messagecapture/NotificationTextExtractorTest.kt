package expo.modules.messagecapture

import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationTextExtractorTest {
  @Test
  fun bigTextWinsOverTextAndTextLines() {
    val body = NotificationTextExtractor.extractBody(
      bigText = "Rs 500 debited at Shop",
      text = "Stale summary",
      textLines = listOf("line one", "line two"),
    )
    assertEquals("Rs 500 debited at Shop", body)
  }

  @Test
  fun textWinsOverTextLinesWhenBigTextIsBlank() {
    assertEquals(
      "Rs 500 debited",
      NotificationTextExtractor.extractBody(
        bigText = "   ",
        text = "Rs 500 debited",
        textLines = listOf("summary line"),
      ),
    )
    assertEquals(
      "Rs 500 debited",
      NotificationTextExtractor.extractBody(
        bigText = null,
        text = "Rs 500 debited",
        textLines = listOf("summary line"),
      ),
    )
  }

  @Test
  fun textLinesJoinWithNewlineWhenEarlierFieldsAreBlank() {
    assertEquals(
      "Line one\nLine two",
      NotificationTextExtractor.extractBody(
        bigText = "",
        text = "\n",
        textLines = listOf("Line one", "Line two"),
      ),
    )
  }

  @Test
  fun returnsEmptyStringWhenAllSourcesAreMissingOrBlank() {
    assertEquals("", NotificationTextExtractor.extractBody(null, null, null))
    assertEquals("", NotificationTextExtractor.extractBody(" ", "\t", emptyList()))
    assertEquals("", NotificationTextExtractor.extractBody("", "", listOf(" ", "\n")))
  }
}
