package expo.modules.messagecapture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Event-driven NotificationListenerService pipeline (capture spec §5.1).
 *
 * Reads extras only after the package is confirmed watched and Pharsi
 * notifications are enabled. Notification text is never logged or stored.
 */
class NotificationCaptureService : NotificationListenerService() {
  private val store: NativeCaptureStore
    get() = NativeCaptureStore(applicationContext)

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) {
      return
    }
    val context: Context = applicationContext ?: return
    var step = CapturePolicy.STEP_CONFIG_READ
    try {
      val packageName = sbn.packageName ?: return
      if (packageName == context.packageName) {
        return
      }
      val notification = sbn.notification ?: return
      if (sbn.isOngoing || (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) {
        return
      }

      val sourcePackages = store.getSourcePackages()
      if (!sourcePackages.contains(packageName)) {
        return
      }
      if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
        return
      }

      step = CapturePolicy.STEP_PARSE_NOTIFICATION
      val extras = notification.extras
      val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
      val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: ""
      val bigText = extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString() ?: ""
      val textLines = readTextLines(extras)
      val body = NotificationTextExtractor.extractBody(bigText, text, textLines)
      val parsed = TransactionMessageParser.parse(title, body)
      if (parsed !is TransactionMessageParser.Result.Candidate) {
        return
      }

      val sourceAppLabel = resolveAppLabel(context, packageName)
      val now = System.currentTimeMillis()
      val occurredOn = localDateString(now)
      val notificationKey = sbn.key ?: "$packageName:${sbn.id}"

      step = CapturePolicy.STEP_STORE_PENDING
      store.processParsedCandidate(
        sourcePackage = packageName,
        sourceAppLabel = sourceAppLabel,
        kind = parsed.kind,
        amountMinor = parsed.amountMinor,
        occurredOn = occurredOn,
        notificationKey = notificationKey,
        now = now,
        postNotification = { candidate -> postCaptureNotification(context, candidate) },
        cancelNotification = { notificationId -> cancelCaptureNotification(context, notificationId) },
      )
    } catch (error: Exception) {
      store.recordFailure(step, CapturePolicy.mapErrorReason(error))
    }
  }

  private fun readTextLines(extras: Bundle?): List<CharSequence> {
    if (extras == null) {
      return emptyList()
    }
    val array = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
    if (array != null) {
      return array.map { value -> value?.toString() ?: "" }
    }
    val list = extras.getCharSequenceArrayList(Notification.EXTRA_TEXT_LINES)
    if (list != null) {
      return list.map { value -> value?.toString() ?: "" }
    }
    return emptyList()
  }

  private fun resolveAppLabel(context: Context, packageName: String): String {
    return try {
      val packageManager = context.packageManager
      val appInfo = packageManager.getApplicationInfo(packageName, 0)
      val label = packageManager.getApplicationLabel(appInfo).toString().trim()
      label.ifEmpty { FALLBACK_APP_LABEL }
    } catch (_: Exception) {
      FALLBACK_APP_LABEL
    }
  }

  private fun localDateString(now: Long): String {
    val formatter = SimpleDateFormat("yyyy-MM-dd", Locale.US)
    formatter.timeZone = TimeZone.getDefault()
    return formatter.format(Date(now))
  }

  companion object {
    const val CAPTURE_NOTIFICATION_TAG = "capture"
    const val CAPTURE_CHANNEL_ID = "pharsi_capture"
    const val FALLBACK_APP_LABEL = "an app"
    const val CAPTURE_DISMISSED_ACTION = "com.pharsi.app.action.CAPTURE_DISMISSED"
    const val CAPTURE_URI_PREFIX = "pharsi://capture/"
    const val OWN_PACKAGE_NAME = "com.pharsi.app"
    const val ACCENT_COLOR = "#2B63F0"

    private const val CHANNEL_NAME = "Payment suggestions"
    private const val CHANNEL_DESCRIPTION =
      "Prompts to review payments detected in notifications from apps you chose."

    fun ensureCaptureChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        return
      }
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (manager.getNotificationChannel(CAPTURE_CHANNEL_ID) != null) {
        return
      }
      val channel = NotificationChannel(
        CAPTURE_CHANNEL_ID,
        CHANNEL_NAME,
        NotificationManager.IMPORTANCE_DEFAULT,
      ).apply {
        setDescription(CHANNEL_DESCRIPTION)
        setShowBadge(false)
      }
      manager.createNotificationChannel(channel)
    }

    fun postCaptureNotification(context: Context, candidate: PendingCandidate) {
      ensureCaptureChannel(context)
      val amountText = MoneyFormat.format(candidate.amountMinor)
      val title = when (candidate.kind) {
        CaptureKind.EXPENSE -> "Possible expense: $amountText"
        CaptureKind.INCOME -> "Possible income: $amountText"
      }
      val text = "From ${candidate.sourceAppLabel} \u00B7 Tap to review"

      val contentIntent = Intent(Intent.ACTION_VIEW, Uri.parse(CAPTURE_URI_PREFIX + candidate.id)).apply {
        setPackage(OWN_PACKAGE_NAME)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      }
      val contentPendingIntent = PendingIntent.getActivity(
        context,
        candidate.notificationId,
        contentIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

      val deleteIntent = Intent(CAPTURE_DISMISSED_ACTION).apply {
        setPackage(OWN_PACKAGE_NAME)
        putExtra("captureId", candidate.id)
      }
      val deletePendingIntent = PendingIntent.getBroadcast(
        context,
        candidate.notificationId,
        deleteIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

      val notification = NotificationCompat.Builder(context, CAPTURE_CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_stat_pharsi_capture)
        .setColor(Color.parseColor(ACCENT_COLOR))
        .setContentTitle(title)
        .setContentText(text)
        .setAutoCancel(true)
        .setOnlyAlertOnce(false)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setContentIntent(contentPendingIntent)
        .setDeleteIntent(deletePendingIntent)
        .build()

      NotificationManagerCompat.from(context).notify(
        CAPTURE_NOTIFICATION_TAG,
        candidate.notificationId,
        notification,
      )
    }

    fun cancelCaptureNotification(context: Context, notificationId: Int) {
      NotificationManagerCompat.from(context).cancel(CAPTURE_NOTIFICATION_TAG, notificationId)
    }
  }
}
