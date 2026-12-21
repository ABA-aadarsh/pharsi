package expo.modules.messagecapture

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.provider.Settings
import android.util.Base64
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.util.Locale

class MessageCaptureModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context is unavailable")

  private val store: NativeCaptureStore by lazy { NativeCaptureStore(context) }

  private val iconCache = LinkedHashMap<String, String>(16, 0.75f, true)

  override fun definition() = ModuleDefinition {
    Name("PharsiMessageCapture")

    Function("getStatus") { getStatus() }

    Function("openNotificationAccessSettings") {
      openNotificationAccessSettings()
    }

    Function("openAppNotificationSettings") { packageName: String ->
      openAppNotificationSettings(packageName)
    }

    AsyncFunction("listInstalledApps") {
      listInstalledApps()
    }

    AsyncFunction("getAppIcon") { packageName: String ->
      getAppIcon(packageName)
    }

    Function("syncConfig") { config: Map<String, Any?> ->
      syncConfig(config)
    }

    Function("takeCapture") { id: String ->
      takeCapture(id)
    }

    Function("consumeServiceFailures") {
      consumeServiceFailures()
    }
  }

  private fun getStatus(): Map<String, Any> {
    val resolvedContext = context
    val accessGranted = try {
      NotificationManagerCompat.getEnabledListenerPackages(resolvedContext)
        .contains(resolvedContext.packageName)
    } catch (error: Exception) {
      throw IllegalStateException("Unable to read notification access", error)
    }
    val notificationsEnabled = try {
      NotificationManagerCompat.from(resolvedContext).areNotificationsEnabled()
    } catch (error: Exception) {
      throw IllegalStateException("Unable to read notification settings", error)
    }
    return mapOf(
      "notificationAccessGranted" to accessGranted,
      "notificationsEnabled" to notificationsEnabled,
    )
  }

  private fun openNotificationAccessSettings() {
    try {
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    } catch (error: Exception) {
      throw IllegalStateException("Unable to open notification access settings", error)
    }
  }

  private fun openAppNotificationSettings(packageName: String) {
    if (!isValidPackageName(packageName)) {
      throw IllegalArgumentException("Invalid package name")
    }
    try {
      val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    } catch (error: Exception) {
      throw IllegalStateException("Unable to open app notification settings", error)
    }
  }

  private fun listInstalledApps(): List<Map<String, String>> {
    val resolvedContext = context
    val packageManager = resolvedContext.packageManager
    val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
      addCategory(Intent.CATEGORY_LAUNCHER)
    }
    val activities = packageManager.queryIntentActivities(launcherIntent, 0)
    val labelsByPackage = LinkedHashMap<String, String>()
    for (resolveInfo in activities) {
      val activityInfo = resolveInfo.activityInfo ?: continue
      val packageName = activityInfo.packageName ?: continue
      if (packageName == OWN_PACKAGE_NAME || packageName == resolvedContext.packageName) {
        continue
      }
      if (labelsByPackage.containsKey(packageName)) {
        continue
      }
      val applicationInfo = activityInfo.applicationInfo
      val loadedLabel = try {
        applicationInfo?.loadLabel(packageManager)?.toString()?.trim()
      } catch (_: Exception) {
        null
      }
      val label = if (loadedLabel.isNullOrEmpty()) packageName else loadedLabel
      labelsByPackage[packageName] = label
    }
    return labelsByPackage
      .map { entry -> mapOf("packageName" to entry.key, "label" to entry.value) }
      .sortedWith(
        compareBy<Map<String, String>> { entry ->
          entry.getValue("label").orEmpty().lowercase(Locale.ROOT)
        }.thenBy { entry -> entry.getValue("packageName").orEmpty() },
      )
  }

  private fun getAppIcon(packageName: String): String? {
    if (!isWellFormedPackageName(packageName)) {
      return null
    }
    val cached = synchronized(iconCache) { iconCache[packageName] }
    if (cached != null) {
      return cached
    }
    val encoded = try {
      loadAppIconBase64(packageName)
    } catch (_: Exception) {
      null
    }
    if (encoded != null) {
      synchronized(iconCache) {
        iconCache[packageName] = encoded
        while (iconCache.size > ICON_CACHE_LIMIT) {
          val oldestKey = iconCache.keys.firstOrNull() ?: break
          iconCache.remove(oldestKey)
        }
      }
    }
    return encoded
  }

  private fun loadAppIconBase64(packageName: String): String? {
    val resolvedContext = context
    val packageManager = resolvedContext.packageManager
    val appInfo = getApplicationInfoCompat(packageManager, packageName)
    val drawable = appInfo.loadIcon(packageManager)
    val bitmap = Bitmap.createBitmap(ICON_SIZE, ICON_SIZE, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(bitmap)
      val intrinsicWidth = drawable.intrinsicWidth
      val intrinsicHeight = drawable.intrinsicHeight
      if (intrinsicWidth > 0 && intrinsicHeight > 0) {
        val scale = minOf(
          ICON_SIZE.toFloat() / intrinsicWidth.toFloat(),
          ICON_SIZE.toFloat() / intrinsicHeight.toFloat(),
        )
        val drawWidth = maxOf(1, (intrinsicWidth * scale).toInt())
        val drawHeight = maxOf(1, (intrinsicHeight * scale).toInt())
        val left = (ICON_SIZE - drawWidth) / 2
        val top = (ICON_SIZE - drawHeight) / 2
        drawable.setBounds(left, top, left + drawWidth, top + drawHeight)
      } else {
        drawable.setBounds(0, 0, ICON_SIZE, ICON_SIZE)
      }
      drawable.draw(canvas)
      val output = ByteArrayOutputStream()
      val compressed = bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
      if (!compressed) {
        return null
      }
      return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
    } finally {
      bitmap.recycle()
    }
  }

  @Suppress("DEPRECATION")
  private fun getApplicationInfoCompat(
    packageManager: PackageManager,
    packageName: String,
  ): android.content.pm.ApplicationInfo =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.getApplicationInfo(
        packageName,
        PackageManager.ApplicationInfoFlags.of(0),
      )
    } else {
      packageManager.getApplicationInfo(packageName, 0)
    }

  private fun syncConfig(config: Map<String, Any?>) {
    val rawPackages = when (val value = config["sourcePackages"]) {
      is List<*> -> value
      is Array<*> -> value.toList()
      else -> emptyList<Any?>()
    }
    val cleaned = LinkedHashSet<String>()
    for (item in rawPackages) {
      if (cleaned.size >= MAX_SOURCE_PACKAGES) {
        break
      }
      if (item is String && isValidPackageName(item)) {
        cleaned.add(item)
      }
    }
    store.syncConfig(cleaned.toList())
  }

  private fun takeCapture(id: String): Map<String, Any>? {
    if (id.isBlank()) {
      throw IllegalArgumentException("Capture id is required")
    }
    val resolvedContext = context
    val candidate = store.takeCapture(
      id = id,
      now = System.currentTimeMillis(),
      onCancelNotification = { notificationId ->
        NotificationCaptureService.cancelCaptureNotification(resolvedContext, notificationId)
      },
    ) ?: return null
    return mapOf(
      "id" to candidate.id,
      "sourcePackage" to candidate.sourcePackage,
      "sourceAppLabel" to candidate.sourceAppLabel,
      "kind" to candidate.kind.wireValue,
      "amountMinor" to candidate.amountMinor,
      "occurredOn" to candidate.occurredOn,
      "capturedAt" to candidate.capturedAt,
    )
  }

  private fun consumeServiceFailures(): Map<String, Any?> {
    val health = store.consumeServiceFailures()
    return mapOf(
      "failures" to health.failures,
      "lastStep" to health.lastStep,
      "lastReason" to health.lastReason,
    )
  }

  companion object {
    private const val OWN_PACKAGE_NAME = "com.pharsi.app"
    private const val MAX_SOURCE_PACKAGES = 100
    private const val ICON_SIZE = 72
    private const val ICON_CACHE_LIMIT = 128
    private val PACKAGE_NAME_REGEX =
      Regex("""^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$""")

    private fun isWellFormedPackageName(value: String): Boolean =
      value.length in 1..255 && PACKAGE_NAME_REGEX.matches(value)

    private fun isValidPackageName(value: String): Boolean =
      isWellFormedPackageName(value) && value != OWN_PACKAGE_NAME
  }
}
