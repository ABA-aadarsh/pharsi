package expo.modules.messagecapture

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.util.UUID

/**
 * Pure JVM capture policy: pending/recent transitions, pending expiry,
 * notification-id allocation, aggregate service health, and JSON codecs for
 * native SharedPreferences. No Android imports.
 */
data class PendingCandidate(
  val id: String,
  val sourcePackage: String,
  val sourceAppLabel: String,
  val kind: CaptureKind,
  val amountMinor: Long,
  val occurredOn: String,
  val capturedAt: Long,
  val notificationId: Int,
  val notificationKey: String,
)

data class RecentRecord(
  val sourcePackage: String,
  val notificationKey: String,
  val kind: CaptureKind,
  val amountMinor: Long,
  val capturedAt: Long,
)

data class ServiceHealth(
  val failures: Int = 0,
  val lastStep: String? = null,
  val lastReason: String? = null,
)

data class CaptureState(
  val pending: List<PendingCandidate> = emptyList(),
  val recent: List<RecentRecord> = emptyList(),
  val nextNotificationId: Int = CapturePolicy.DEFAULT_NEXT_NOTIFICATION_ID,
  val serviceHealth: ServiceHealth = ServiceHealth(),
)

data class PruneResult(
  val state: CaptureState,
  val cancelledNotificationIds: List<Int>,
)

data class TakePendingResult(
  val state: CaptureState,
  val candidate: PendingCandidate?,
  val cancelledNotificationIds: List<Int>,
)

data class ConsumedHealth(
  val health: ServiceHealth,
  val state: CaptureState,
)

sealed class CaptureDecision {
  abstract val state: CaptureState
  abstract val cancelledNotificationIds: List<Int>

  data class NoOp(
    override val state: CaptureState,
    override val cancelledNotificationIds: List<Int>,
  ) : CaptureDecision()

  data class Dropped(
    override val state: CaptureState,
    override val cancelledNotificationIds: List<Int>,
    val reason: String,
  ) : CaptureDecision()

  data class Updated(
    override val state: CaptureState,
    override val cancelledNotificationIds: List<Int>,
    val candidate: PendingCandidate,
  ) : CaptureDecision()

  data class Created(
    override val state: CaptureState,
    override val cancelledNotificationIds: List<Int>,
    val candidate: PendingCandidate,
  ) : CaptureDecision()
}

object CapturePolicy {
  const val PENDING_TTL_MS = 86_400_000L
  const val RECENT_WINDOW_MS = 300_000L
  const val MAX_PENDING = 10
  const val MAX_RECENT = 50
  const val MIN_NOTIFICATION_ID = 1
  const val MAX_NOTIFICATION_ID = 2_000_000_000
  const val DEFAULT_NEXT_NOTIFICATION_ID = 1000

  const val STEP_CONFIG_READ = "config_read"
  const val STEP_PARSE_NOTIFICATION = "parse_notification"
  const val STEP_STORE_PENDING = "store_pending"
  const val STEP_POST_NOTIFICATION = "post_notification"

  const val REASON_OS_ERROR = "os_error"
  const val REASON_UNAVAILABLE = "unavailable"
  const val REASON_CONSTRAINT = "constraint"
  const val REASON_UNKNOWN = "unknown"

  private const val DROP_SAME_KEY_RECENT = "recent_same_key"
  private const val DROP_CROSS_SOURCE_RECENT = "recent_cross_source"

  fun normalizeNextNotificationId(value: Int): Int =
    if (value in MIN_NOTIFICATION_ID..MAX_NOTIFICATION_ID) {
      value
    } else {
      DEFAULT_NEXT_NOTIFICATION_ID
    }

  fun allocateNotificationId(nextValue: Int): Pair<Int, Int> {
    val allocated = normalizeNextNotificationId(nextValue)
    val next = if (allocated >= MAX_NOTIFICATION_ID) MIN_NOTIFICATION_ID else allocated + 1
    return Pair(allocated, next)
  }

  fun mapErrorReason(error: Throwable): String =
    when (error) {
      is SecurityException -> REASON_CONSTRAINT
      is IllegalStateException -> REASON_CONSTRAINT
      is java.io.IOException -> REASON_OS_ERROR
      is UnsupportedOperationException -> REASON_UNAVAILABLE
      is java.util.concurrent.RejectedExecutionException -> REASON_UNAVAILABLE
      else -> REASON_UNKNOWN
    }

  fun prune(state: CaptureState, now: Long): PruneResult {
    val cancelled = mutableListOf<Int>()
    val pending = state.pending.filter { candidate ->
      val expired = now - candidate.capturedAt > PENDING_TTL_MS
      if (expired) {
        cancelled.add(candidate.notificationId)
      }
      !expired
    }
    val recent = state.recent.filter { record ->
      now - record.capturedAt <= RECENT_WINDOW_MS
    }
    return PruneResult(
      state = state.copy(pending = pending, recent = recent),
      cancelledNotificationIds = cancelled,
    )
  }

  fun decide(
    state: CaptureState,
    sourcePackage: String,
    sourceAppLabel: String,
    kind: CaptureKind,
    amountMinor: Long,
    occurredOn: String,
    notificationKey: String,
    now: Long,
    generateId: () -> String = { UUID.randomUUID().toString() },
  ): CaptureDecision {
    val pruned = prune(state, now)
    val prunedState = pruned.state
    val cancelled = pruned.cancelledNotificationIds.toMutableList()

    val existing = prunedState.pending.firstOrNull { candidate ->
      candidate.sourcePackage == sourcePackage && candidate.notificationKey == notificationKey
    }
    if (existing != null) {
      val parityUnchanged =
        existing.kind == kind &&
          existing.amountMinor == amountMinor &&
          existing.occurredOn == occurredOn
      if (parityUnchanged) {
        return CaptureDecision.NoOp(prunedState, cancelled)
      }

      val updatedCandidate = existing.copy(
        kind = kind,
        amountMinor = amountMinor,
        occurredOn = occurredOn,
      )
      val updatedPending = prunedState.pending.map { candidate ->
        if (candidate.id == existing.id) updatedCandidate else candidate
      }
      val updatedRecent = prunedState.recent.map { record ->
        if (
          record.sourcePackage == sourcePackage && record.notificationKey == notificationKey
        ) {
          record.copy(kind = kind, amountMinor = amountMinor, capturedAt = now)
        } else {
          record
        }
      }
      val nextState = prunedState.copy(pending = updatedPending, recent = updatedRecent)
      return CaptureDecision.Updated(nextState, cancelled, updatedCandidate)
    }

    val sameKeyRecent = prunedState.recent.any { record ->
      record.sourcePackage == sourcePackage &&
        record.notificationKey == notificationKey &&
        kotlin.math.abs(now - record.capturedAt) <= RECENT_WINDOW_MS
    }
    if (sameKeyRecent) {
      return CaptureDecision.Dropped(prunedState, cancelled, DROP_SAME_KEY_RECENT)
    }

    val crossSourceRecent = prunedState.recent.any { record ->
      record.sourcePackage != sourcePackage &&
        record.kind == kind &&
        record.amountMinor == amountMinor &&
        kotlin.math.abs(now - record.capturedAt) <= RECENT_WINDOW_MS
    }
    if (crossSourceRecent) {
      return CaptureDecision.Dropped(prunedState, cancelled, DROP_CROSS_SOURCE_RECENT)
    }

    val pending = prunedState.pending.toMutableList()
    while (pending.size >= MAX_PENDING) {
      val oldest = pending.minWithOrNull(
        compareBy<PendingCandidate> { candidate -> candidate.capturedAt }
          .thenBy { candidate -> candidate.id },
      ) ?: break
      pending.remove(oldest)
      cancelled.add(oldest.notificationId)
    }

    val (notificationId, nextNotificationId) = allocateNotificationId(prunedState.nextNotificationId)
    val candidate = PendingCandidate(
      id = generateId(),
      sourcePackage = sourcePackage,
      sourceAppLabel = sourceAppLabel,
      kind = kind,
      amountMinor = amountMinor,
      occurredOn = occurredOn,
      capturedAt = now,
      notificationId = notificationId,
      notificationKey = notificationKey,
    )
    pending.add(candidate)

    val recentWithNew = prunedState.recent + RecentRecord(
      sourcePackage = sourcePackage,
      notificationKey = notificationKey,
      kind = kind,
      amountMinor = amountMinor,
      capturedAt = now,
    )
    val nextState = prunedState.copy(
      pending = pending,
      recent = trimRecent(recentWithNew),
      nextNotificationId = nextNotificationId,
    )
    return CaptureDecision.Created(nextState, cancelled, candidate)
  }

  fun takePending(state: CaptureState, id: String, now: Long): TakePendingResult {
    val pruned = prune(state, now)
    val target = pruned.state.pending.firstOrNull { candidate -> candidate.id == id }
    val nextState = if (target == null) {
      pruned.state
    } else {
      pruned.state.copy(
        pending = pruned.state.pending.filterNot { candidate -> candidate.id == id },
      )
    }
    return TakePendingResult(
      state = nextState,
      candidate = target,
      cancelledNotificationIds = pruned.cancelledNotificationIds,
    )
  }

  fun dismissPending(state: CaptureState, id: String): CaptureState {
    if (state.pending.none { candidate -> candidate.id == id }) {
      return state
    }
    return state.copy(
      pending = state.pending.filterNot { candidate -> candidate.id == id },
    )
  }

  fun recordFailure(state: CaptureState, step: String, reason: String): CaptureState {
    val failures = if (state.serviceHealth.failures == Int.MAX_VALUE) {
      Int.MAX_VALUE
    } else {
      state.serviceHealth.failures + 1
    }
    return state.copy(serviceHealth = ServiceHealth(failures, step, reason))
  }

  fun consumeHealth(state: CaptureState): ConsumedHealth {
    val current = state.serviceHealth
    val reset = if (current == ServiceHealth()) {
      state
    } else {
      state.copy(serviceHealth = ServiceHealth())
    }
    return ConsumedHealth(current, reset)
  }

  fun rollbackPostFailure(
    state: CaptureState,
    candidate: PendingCandidate,
    step: String,
    reason: String,
  ): CaptureState {
    val withoutNewRecord = state.copy(
      pending = state.pending.filterNot { pending -> pending.id == candidate.id },
      recent = state.recent.filterNot { record ->
        record.sourcePackage == candidate.sourcePackage &&
          record.notificationKey == candidate.notificationKey &&
          record.capturedAt == candidate.capturedAt
      },
    )
    return recordFailure(withoutNewRecord, step, reason)
  }

  private fun trimRecent(recent: List<RecentRecord>): List<RecentRecord> {
    if (recent.size <= MAX_RECENT) {
      return recent
    }
    val kept = recent.toMutableList()
    while (kept.size > MAX_RECENT) {
      var oldestIndex = 0
      for (index in 1 until kept.size) {
        if (kept[index].capturedAt < kept[oldestIndex].capturedAt) {
          oldestIndex = index
        }
      }
      kept.removeAt(oldestIndex)
    }
    return kept
  }
}

object CaptureJson {
  private const val CONFIG_VERSION = 1

  private fun <T> parseJson(block: () -> T): T =
    try {
      block()
    } catch (error: JSONException) {
      throw IllegalStateException("Invalid capture storage JSON", error)
    }

  fun encodeConfig(sourcePackages: List<String>): String {
    val packages = JSONArray()
    sourcePackages.forEach { packageName -> packages.put(packageName) }
    return JSONObject()
      .put("version", CONFIG_VERSION)
      .put("sourcePackages", packages)
      .toString()
  }

  fun decodeConfig(raw: String?): List<String> {
    if (raw.isNullOrBlank()) {
      return emptyList()
    }
    return parseJson {
      val root = JSONObject(raw)
      if (root.optInt("version", 0) != CONFIG_VERSION) {
        throw IllegalStateException("Unsupported capture config version")
      }
      val packages = root.getJSONArray("sourcePackages")
      val result = ArrayList<String>(packages.length())
      for (index in 0 until packages.length()) {
        result.add(packages.getString(index))
      }
      result
    }
  }

  fun encodePending(pending: List<PendingCandidate>): String {
    val array = JSONArray()
    pending.forEach { candidate ->
      array.put(
        JSONObject()
          .put("id", candidate.id)
          .put("sourcePackage", candidate.sourcePackage)
          .put("sourceAppLabel", candidate.sourceAppLabel)
          .put("kind", candidate.kind.wireValue)
          .put("amountMinor", candidate.amountMinor)
          .put("occurredOn", candidate.occurredOn)
          .put("capturedAt", candidate.capturedAt)
          .put("notificationId", candidate.notificationId)
          .put("notificationKey", candidate.notificationKey),
      )
    }
    return array.toString()
  }

  fun decodePending(raw: String?): List<PendingCandidate> {
    if (raw.isNullOrBlank()) {
      return emptyList()
    }
    return parseJson {
      val array = JSONArray(raw)
      val result = ArrayList<PendingCandidate>(array.length())
      for (index in 0 until array.length()) {
        val item = array.getJSONObject(index)
        val kind = CaptureKind.fromWireValue(item.getString("kind"))
          ?: throw IllegalStateException("Unknown capture kind")
        result.add(
          PendingCandidate(
            id = item.getString("id"),
            sourcePackage = item.getString("sourcePackage"),
            sourceAppLabel = item.getString("sourceAppLabel"),
            kind = kind,
            amountMinor = item.getLong("amountMinor"),
            occurredOn = item.getString("occurredOn"),
            capturedAt = item.getLong("capturedAt"),
            notificationId = item.getInt("notificationId"),
            notificationKey = item.getString("notificationKey"),
          ),
        )
      }
      result
    }
  }

  fun encodeRecent(recent: List<RecentRecord>): String {
    val array = JSONArray()
    recent.forEach { record ->
      array.put(
        JSONObject()
          .put("sourcePackage", record.sourcePackage)
          .put("notificationKey", record.notificationKey)
          .put("kind", record.kind.wireValue)
          .put("amountMinor", record.amountMinor)
          .put("capturedAt", record.capturedAt),
      )
    }
    return array.toString()
  }

  fun decodeRecent(raw: String?): List<RecentRecord> {
    if (raw.isNullOrBlank()) {
      return emptyList()
    }
    return parseJson {
      val array = JSONArray(raw)
      val result = ArrayList<RecentRecord>(array.length())
      for (index in 0 until array.length()) {
        val item = array.getJSONObject(index)
        val kind = CaptureKind.fromWireValue(item.getString("kind"))
          ?: throw IllegalStateException("Unknown capture kind")
        result.add(
          RecentRecord(
            sourcePackage = item.getString("sourcePackage"),
            notificationKey = item.getString("notificationKey"),
            kind = kind,
            amountMinor = item.getLong("amountMinor"),
            capturedAt = item.getLong("capturedAt"),
          ),
        )
      }
      result
    }
  }

  fun encodeServiceHealth(health: ServiceHealth): String =
    JSONObject()
      .put("failures", health.failures)
      .put("lastStep", health.lastStep ?: JSONObject.NULL)
      .put("lastReason", health.lastReason ?: JSONObject.NULL)
      .toString()

  fun decodeServiceHealth(raw: String?): ServiceHealth {
    if (raw.isNullOrBlank()) {
      return ServiceHealth()
    }
    return parseJson {
      val item = JSONObject(raw)
      ServiceHealth(
        failures = item.getInt("failures"),
        lastStep = if (item.isNull("lastStep")) null else item.getString("lastStep"),
        lastReason = if (item.isNull("lastReason")) null else item.getString("lastReason"),
      )
    }
  }
}
