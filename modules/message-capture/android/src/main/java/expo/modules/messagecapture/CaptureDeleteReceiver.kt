package expo.modules.messagecapture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Non-exported receiver for capture notification deletion. Removes the
 * pending candidate if it is still present; the recent dedupe record stays so
 * the dismissed notification is not offered again. No notification is posted.
 */
class CaptureDeleteReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context?, intent: Intent?) {
    if (context == null || intent == null) {
      return
    }
    if (intent.action != NotificationCaptureService.CAPTURE_DISMISSED_ACTION) {
      return
    }
    val captureId = intent.getStringExtra("captureId")
    if (captureId.isNullOrBlank()) {
      return
    }
    val store = NativeCaptureStore(context.applicationContext ?: context)
    try {
      store.dismissCapture(captureId)
    } catch (error: Exception) {
      store.recordFailure(
        CapturePolicy.STEP_STORE_PENDING,
        CapturePolicy.mapErrorReason(error),
      )
    }
  }
}
