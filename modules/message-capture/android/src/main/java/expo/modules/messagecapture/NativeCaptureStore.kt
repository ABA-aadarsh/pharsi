package expo.modules.messagecapture

import android.content.Context
import android.content.SharedPreferences

/**
 * Android SharedPreferences wrapper for the capture native store.
 *
 * File: pharsi_capture_native (MODE_PRIVATE). Keys: config,
 * nextNotificationId, pending, recent, serviceHealth. Only derived fields are
 * stored; raw notification title/text/body are never written. Every write uses
 * commit() and treats false as a storage failure.
 */
class NativeCaptureStore(context: Context) {
  private val appContext: Context = context.applicationContext ?: context
  private val prefs: SharedPreferences =
    appContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)

  fun getSourcePackages(): List<String> =
    synchronized(LOCK) {
      CaptureJson.decodeConfig(prefs.getString(KEY_CONFIG, null))
    }

  fun syncConfig(sourcePackages: List<String>) {
    synchronized(LOCK) {
      val committed = prefs
        .edit()
        .putString(KEY_CONFIG, CaptureJson.encodeConfig(sourcePackages))
        .commit()
      if (!committed) {
        throw IllegalStateException("Failed to persist capture config")
      }
    }
  }

  fun takeCapture(
    id: String,
    now: Long,
    onCancelNotification: (Int) -> Unit,
  ): PendingCandidate? =
    synchronized(LOCK) {
      val state = readStateLocked()
      val result = CapturePolicy.takePending(state, id, now)
      if (result.state != state) {
        writeStateLocked(result.state)
      }
      result.cancelledNotificationIds.forEach { notificationId ->
        cancelBestEffort(notificationId, onCancelNotification)
      }
      val candidate = result.candidate
      if (candidate != null) {
        cancelBestEffort(candidate.notificationId, onCancelNotification)
      }
      candidate
    }

  fun dismissCapture(id: String) {
    synchronized(LOCK) {
      val state = readStateLocked()
      val nextState = CapturePolicy.dismissPending(state, id)
      if (nextState != state) {
        writeStateLocked(nextState)
      }
    }
  }

  fun processParsedCandidate(
    sourcePackage: String,
    sourceAppLabel: String,
    kind: CaptureKind,
    amountMinor: Long,
    occurredOn: String,
    notificationKey: String,
    now: Long,
    postNotification: (PendingCandidate) -> Unit,
    cancelNotification: (Int) -> Unit,
  ) {
    synchronized(LOCK) {
      val state = readStateLocked()
      val decision = CapturePolicy.decide(
        state = state,
        sourcePackage = sourcePackage,
        sourceAppLabel = sourceAppLabel,
        kind = kind,
        amountMinor = amountMinor,
        occurredOn = occurredOn,
        notificationKey = notificationKey,
        now = now,
      )

      when (decision) {
        is CaptureDecision.NoOp -> {
          persistStateIfChangedLocked(
            previous = state,
            next = decision.state,
            cancelledNotificationIds = decision.cancelledNotificationIds,
            cancelNotification = cancelNotification,
          )
        }

        is CaptureDecision.Dropped -> {
          persistStateIfChangedLocked(
            previous = state,
            next = decision.state,
            cancelledNotificationIds = decision.cancelledNotificationIds,
            cancelNotification = cancelNotification,
          )
        }

        is CaptureDecision.Updated -> {
          persistStateIfChangedLocked(
            previous = state,
            next = decision.state,
            cancelledNotificationIds = decision.cancelledNotificationIds,
            cancelNotification = cancelNotification,
          )
          try {
            postNotification(decision.candidate)
          } catch (error: Exception) {
            val failed = CapturePolicy.recordFailure(
              decision.state,
              CapturePolicy.STEP_POST_NOTIFICATION,
              CapturePolicy.mapErrorReason(error),
            )
            writeStateLocked(failed)
          }
        }

        is CaptureDecision.Created -> {
          persistStateIfChangedLocked(
            previous = state,
            next = decision.state,
            cancelledNotificationIds = decision.cancelledNotificationIds,
            cancelNotification = cancelNotification,
          )
          try {
            postNotification(decision.candidate)
          } catch (error: Exception) {
            val rolledBack = CapturePolicy.rollbackPostFailure(
              decision.state,
              decision.candidate,
              CapturePolicy.STEP_POST_NOTIFICATION,
              CapturePolicy.mapErrorReason(error),
            )
            writeStateLocked(rolledBack)
          }
        }
      }
    }
  }

  fun consumeServiceFailures(): ServiceHealth =
    synchronized(LOCK) {
      val state = readStateLocked()
      val consumed = CapturePolicy.consumeHealth(state)
      if (consumed.state != state) {
        writeStateLocked(consumed.state)
      }
      consumed.health
    }

  /**
   * Records one aggregate failure without letting a storage error escape the
   * listener service or receiver. The failure is persisted when storage works.
   */
  fun recordFailure(step: String, reason: String) {
    try {
      synchronized(LOCK) {
        val state = readStateLocked()
        val updated = CapturePolicy.recordFailure(state, step, reason)
        writeStateLocked(updated)
      }
    } catch (_: Exception) {
      // The listener/receiver drops the single event instead of crashing.
    }
  }

  private fun persistStateIfChangedLocked(
    previous: CaptureState,
    next: CaptureState,
    cancelledNotificationIds: List<Int>,
    cancelNotification: (Int) -> Unit,
  ) {
    if (next != previous) {
      writeStateLocked(next)
    }
    cancelledNotificationIds.forEach { notificationId ->
      cancelBestEffort(notificationId, cancelNotification)
    }
  }

  private fun cancelBestEffort(notificationId: Int, cancelNotification: (Int) -> Unit) {
    runCatching { cancelNotification(notificationId) }
  }

  private fun readStateLocked(): CaptureState {
    val pending = CaptureJson.decodePending(prefs.getString(KEY_PENDING, null))
    val recent = CaptureJson.decodeRecent(prefs.getString(KEY_RECENT, null))
    val health = CaptureJson.decodeServiceHealth(prefs.getString(KEY_SERVICE_HEALTH, null))
    val nextNotificationId = CapturePolicy.normalizeNextNotificationId(
      prefs.getInt(KEY_NEXT_NOTIFICATION_ID, CapturePolicy.DEFAULT_NEXT_NOTIFICATION_ID),
    )
    return CaptureState(
      pending = pending,
      recent = recent,
      nextNotificationId = nextNotificationId,
      serviceHealth = health,
    )
  }

  private fun writeStateLocked(state: CaptureState) {
    val committed = prefs
      .edit()
      .putString(KEY_PENDING, CaptureJson.encodePending(state.pending))
      .putString(KEY_RECENT, CaptureJson.encodeRecent(state.recent))
      .putString(KEY_SERVICE_HEALTH, CaptureJson.encodeServiceHealth(state.serviceHealth))
      .putInt(KEY_NEXT_NOTIFICATION_ID, state.nextNotificationId)
      .commit()
    if (!committed) {
      throw IllegalStateException("Failed to persist capture state")
    }
  }

  companion object {
    const val PREFERENCES_NAME = "pharsi_capture_native"
    const val KEY_CONFIG = "config"
    const val KEY_NEXT_NOTIFICATION_ID = "nextNotificationId"
    const val KEY_PENDING = "pending"
    const val KEY_RECENT = "recent"
    const val KEY_SERVICE_HEALTH = "serviceHealth"

    private val LOCK = Any()
  }
}
