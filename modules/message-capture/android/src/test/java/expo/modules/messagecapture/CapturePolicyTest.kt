package expo.modules.messagecapture

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class CapturePolicyTest {
  private val now = 1_700_000_000_000L

  private fun candidate(
    id: String = "c1",
    sourcePackage: String = "com.test.bank",
    sourceAppLabel: String = "Test Bank",
    kind: CaptureKind = CaptureKind.EXPENSE,
    amountMinor: Long = 50_000L,
    occurredOn: String = "2026-12-21",
    capturedAt: Long = now,
    notificationId: Int = 1000,
    notificationKey: String = "key-1",
  ): PendingCandidate = PendingCandidate(
    id = id,
    sourcePackage = sourcePackage,
    sourceAppLabel = sourceAppLabel,
    kind = kind,
    amountMinor = amountMinor,
    occurredOn = occurredOn,
    capturedAt = capturedAt,
    notificationId = notificationId,
    notificationKey = notificationKey,
  )

  private fun recent(
    sourcePackage: String = "com.test.bank",
    notificationKey: String = "key-1",
    kind: CaptureKind = CaptureKind.EXPENSE,
    amountMinor: Long = 50_000L,
    capturedAt: Long = now - 1_000L,
  ): RecentRecord = RecentRecord(
    sourcePackage = sourcePackage,
    notificationKey = notificationKey,
    kind = kind,
    amountMinor = amountMinor,
    capturedAt = capturedAt,
  )

  private fun decide(
    state: CaptureState,
    at: Long = now,
    sourcePackage: String = "com.test.bank",
    sourceAppLabel: String = "Test Bank",
    kind: CaptureKind = CaptureKind.EXPENSE,
    amountMinor: Long = 50_000L,
    occurredOn: String = "2026-12-21",
    notificationKey: String = "key-1",
    generateId: () -> String = { "new-capture-id" },
  ): CaptureDecision = CapturePolicy.decide(
    state = state,
    sourcePackage = sourcePackage,
    sourceAppLabel = sourceAppLabel,
    kind = kind,
    amountMinor = amountMinor,
    occurredOn = occurredOn,
    notificationKey = notificationKey,
    now = at,
    generateId = generateId,
  )

  @Test
  fun sameSourceAndKeyWithEqualParityIsNoOp() {
    val existing = candidate()
    val state = CaptureState(
      pending = listOf(existing),
      recent = listOf(recent()),
      nextNotificationId = 1001,
    )
    val decision = decide(state, generateId = { error("id must not be generated") })

    assertTrue(decision is CaptureDecision.NoOp)
    assertEquals(1, decision.state.pending.size)
    assertEquals(existing, decision.state.pending[0])
    assertEquals(state.recent, decision.state.recent)
    assertTrue(decision.cancelledNotificationIds.isEmpty())
    assertEquals(1001, decision.state.nextNotificationId)
  }

  @Test
  fun sameSourceAndKeyChangedUpdatesInPlaceKeepingIdAndNotificationId() {
    val existing = candidate(
      id = "capture-1",
      notificationId = 1500,
      kind = CaptureKind.EXPENSE,
      amountMinor = 50_000L,
      occurredOn = "2026-12-21",
    )
    val state = CaptureState(
      pending = listOf(existing),
      recent = listOf(recent(capturedAt = now - 1_000L)),
      nextNotificationId = 2000,
    )
    val decision = decide(
      state,
      kind = CaptureKind.INCOME,
      amountMinor = 75_000L,
      occurredOn = "2026-12-22",
      generateId = { error("id must not be generated") },
    )

    assertTrue(decision is CaptureDecision.Updated)
    val updated = decision as CaptureDecision.Updated
    assertEquals(1, updated.state.pending.size)
    assertEquals("capture-1", updated.candidate.id)
    assertEquals(1500, updated.candidate.notificationId)
    assertEquals(CaptureKind.INCOME, updated.candidate.kind)
    assertEquals(75_000L, updated.candidate.amountMinor)
    assertEquals("2026-12-22", updated.candidate.occurredOn)
    assertEquals(updated.candidate, updated.state.pending[0])
    assertEquals(2000, updated.state.nextNotificationId)
    assertEquals(1, updated.state.recent.size)
    assertEquals(CaptureKind.INCOME, updated.state.recent[0].kind)
    assertEquals(75_000L, updated.state.recent[0].amountMinor)
    assertEquals(now, updated.state.recent[0].capturedAt)
    assertTrue(updated.cancelledNotificationIds.isEmpty())
  }

  @Test
  fun sameKeyAfterPendingGoneIsSuppressedWithinFiveMinutes() {
    val state = CaptureState(recent = listOf(recent(capturedAt = now - 300_000L)))
    val decision = decide(state)

    assertTrue(decision is CaptureDecision.Dropped)
    assertTrue(decision.state.pending.isEmpty())
  }

  @Test
  fun sameKeyFiveMinutesPlusOneMillisecondIsAcceptedAgain() {
    val state = CaptureState(recent = listOf(recent(capturedAt = now - 300_001L)))
    val decision = decide(state)

    assertTrue(decision is CaptureDecision.Created)
    assertTrue(decision.state.pending.isNotEmpty())
  }

  @Test
  fun crossSourceSameKindAndAmountIsSuppressedWithinFiveMinutes() {
    val state = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "other-key",
          kind = CaptureKind.EXPENSE,
          amountMinor = 50_000L,
          capturedAt = now - 1_000L,
        ),
      ),
    )
    val decision = decide(state)

    assertTrue(decision is CaptureDecision.Dropped)
    assertTrue(decision.state.pending.isEmpty())
  }

  @Test
  fun crossSourceDedupeBoundaryIsInclusiveAtFiveMinutes() {
    val exactlyFiveMinutes = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "other-key",
          capturedAt = now - 300_000L,
        ),
      ),
    )
    assertTrue(decide(exactlyFiveMinutes) is CaptureDecision.Dropped)

    val justExpired = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "other-key",
          capturedAt = now - 300_001L,
        ),
      ),
    )
    assertTrue(decide(justExpired) is CaptureDecision.Created)
  }

  @Test
  fun crossSourceDifferentAmountOrKindIsAccepted() {
    val differentAmount = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "other-key",
          amountMinor = 50_001L,
          capturedAt = now - 1_000L,
        ),
      ),
    )
    assertTrue(decide(differentAmount) is CaptureDecision.Created)

    val differentKind = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "other-key",
          kind = CaptureKind.EXPENSE,
          amountMinor = 50_000L,
          capturedAt = now - 1_000L,
        ),
      ),
    )
    assertTrue(decide(differentKind, kind = CaptureKind.INCOME) is CaptureDecision.Created)
  }

  @Test
  fun sameSourceDifferentKeySameAmountIsNotDeduped() {
    val state = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.test.bank",
          notificationKey = "old-key",
          capturedAt = now - 1_000L,
        ),
      ),
    )
    val decision = decide(state, notificationKey = "new-key")

    assertTrue(decision is CaptureDecision.Created)
    assertEquals(1, decision.state.pending.size)
  }

  @Test
  fun sameKeyDifferentSourceButDifferentAmountIsAccepted() {
    val state = CaptureState(
      recent = listOf(
        recent(
          sourcePackage = "com.other.bank",
          notificationKey = "key-1",
          amountMinor = 50_001L,
          capturedAt = now - 1_000L,
        ),
      ),
    )
    val decision = decide(state, notificationKey = "key-1")

    assertTrue(decision is CaptureDecision.Created)
  }

  @Test
  fun pendingExpiryIsStrictlyGreaterThanTwentyFourHours() {
    val exactlyTwentyFourHours = candidate(capturedAt = now - 86_400_000L)
    val boundaryState = CaptureState(pending = listOf(exactlyTwentyFourHours))
    val boundaryPrune = CapturePolicy.prune(boundaryState, now)
    assertEquals(1, boundaryPrune.state.pending.size)
    assertTrue(boundaryPrune.cancelledNotificationIds.isEmpty())

    val expired = candidate(capturedAt = now - 86_400_001L)
    val expiredState = CaptureState(pending = listOf(expired))
    val expiredPrune = CapturePolicy.prune(expiredState, now)
    assertTrue(expiredPrune.state.pending.isEmpty())
    assertEquals(listOf(expired.notificationId), expiredPrune.cancelledNotificationIds)
  }

  @Test
  fun expiredPendingIsReportedForCancellationWhenNewCaptureIsCreated() {
    val expired = candidate(
      id = "expired",
      capturedAt = now - 86_400_001L,
      notificationId = 1000,
    )
    val state = CaptureState(pending = listOf(expired), nextNotificationId = 1001)
    val decision = decide(state, notificationKey = "new-key")

    assertTrue(decision is CaptureDecision.Created)
    val created = decision as CaptureDecision.Created
    assertEquals(1001, created.candidate.notificationId)
    assertEquals(1002, created.state.nextNotificationId)
    assertEquals(listOf(1000), decision.cancelledNotificationIds)
    assertTrue(created.state.pending.none { it.id == "expired" })
  }

  @Test
  fun recentPruneBoundaryIsInclusiveAtFiveMinutes() {
    val exactlyFiveMinutes = CaptureState(recent = listOf(recent(capturedAt = now - 300_000L)))
    assertEquals(1, CapturePolicy.prune(exactlyFiveMinutes, now).state.recent.size)

    val justExpired = CaptureState(recent = listOf(recent(capturedAt = now - 300_001L)))
    assertTrue(CapturePolicy.prune(justExpired, now).state.recent.isEmpty())
  }

  @Test
  fun maxPendingTenEvictsOldestAndReportsItsNotification() {
    val pending = (1..10).map { index ->
      candidate(
        id = "c$index",
        capturedAt = now - 20_000L + index * 1_000L,
        notificationId = 2000 + index,
        notificationKey = "key-$index",
        amountMinor = 1_000L + index,
      )
    }
    val oldest = pending.first()
    val state = CaptureState(pending = pending, nextNotificationId = 3000)
    val decision = decide(
      state,
      notificationKey = "new-key",
      amountMinor = 99_000L,
      generateId = { "new-id" },
    )

    assertTrue(decision is CaptureDecision.Created)
    val created = decision as CaptureDecision.Created
    assertEquals(10, created.state.pending.size)
    assertTrue(created.state.pending.none { it.id == oldest.id })
    assertTrue(created.state.pending.any { it.id == "new-id" })
    assertEquals(listOf(oldest.notificationId), decision.cancelledNotificationIds)
  }

  @Test
  fun pendingBelowMaxTenDoesNotEvict() {
    val pending = (1..9).map { index ->
      candidate(
        id = "c$index",
        capturedAt = now - index * 1_000L,
        notificationId = 2000 + index,
        notificationKey = "key-$index",
        amountMinor = 1_000L + index,
      )
    }
    val state = CaptureState(pending = pending, nextNotificationId = 3000)
    val decision = decide(
      state,
      notificationKey = "new-key",
      amountMinor = 99_000L,
      generateId = { "new-id" },
    )

    assertTrue(decision is CaptureDecision.Created)
    assertEquals(10, decision.state.pending.size)
    assertTrue(decision.cancelledNotificationIds.isEmpty())
  }

  @Test
  fun oldestTieBreaksById() {
    val pending = listOf(
      candidate(id = "b", capturedAt = now, notificationId = 2001, notificationKey = "k-b"),
      candidate(id = "a", capturedAt = now, notificationId = 2002, notificationKey = "k-a"),
      candidate(id = "c", capturedAt = now, notificationId = 2003, notificationKey = "k-c"),
      candidate(id = "d", capturedAt = now, notificationId = 2004, notificationKey = "k-d"),
      candidate(id = "e", capturedAt = now, notificationId = 2005, notificationKey = "k-e"),
      candidate(id = "f", capturedAt = now, notificationId = 2006, notificationKey = "k-f"),
      candidate(id = "g", capturedAt = now, notificationId = 2007, notificationKey = "k-g"),
      candidate(id = "h", capturedAt = now, notificationId = 2008, notificationKey = "k-h"),
      candidate(id = "i", capturedAt = now, notificationId = 2009, notificationKey = "k-i"),
      candidate(id = "j", capturedAt = now, notificationId = 2010, notificationKey = "k-j"),
    )
    val state = CaptureState(pending = pending, nextNotificationId = 3000)
    val decision = decide(
      state,
      notificationKey = "new-key",
      amountMinor = 99_000L,
      generateId = { "new-id" },
    )

    assertTrue(decision is CaptureDecision.Created)
    assertEquals(listOf(2002), decision.cancelledNotificationIds)
    assertTrue(decision.state.pending.none { it.id == "a" })
  }

  @Test
  fun notificationIdsAreAllocatedMonotonicallyAndWrapAtRangeEnd() {
    assertEquals(Pair(1000, 1001), CapturePolicy.allocateNotificationId(1000))
    assertEquals(Pair(1, 2), CapturePolicy.allocateNotificationId(1))
    assertEquals(Pair(2_000_000_000, 1), CapturePolicy.allocateNotificationId(2_000_000_000))
    assertEquals(1000, CapturePolicy.normalizeNextNotificationId(0))
    assertEquals(1000, CapturePolicy.normalizeNextNotificationId(-5))

    val state = CaptureState(nextNotificationId = 2_000_000_000)
    val decision = decide(state, notificationKey = "new-key")
    assertTrue(decision is CaptureDecision.Created)
    val created = decision as CaptureDecision.Created
    assertEquals(2_000_000_000, created.candidate.notificationId)
    assertEquals(1, created.state.nextNotificationId)
  }

  @Test
  fun serviceHealthAggregatesAndResetsOnConsume() {
    val first = CapturePolicy.recordFailure(
      CaptureState(),
      CapturePolicy.STEP_PARSE_NOTIFICATION,
      CapturePolicy.REASON_OS_ERROR,
    )
    assertEquals(1, first.serviceHealth.failures)
    assertEquals(CapturePolicy.STEP_PARSE_NOTIFICATION, first.serviceHealth.lastStep)
    assertEquals(CapturePolicy.REASON_OS_ERROR, first.serviceHealth.lastReason)

    val second = CapturePolicy.recordFailure(
      first,
      CapturePolicy.STEP_STORE_PENDING,
      CapturePolicy.REASON_CONSTRAINT,
    )
    assertEquals(2, second.serviceHealth.failures)
    assertEquals(CapturePolicy.STEP_STORE_PENDING, second.serviceHealth.lastStep)
    assertEquals(CapturePolicy.REASON_CONSTRAINT, second.serviceHealth.lastReason)

    val consumed = CapturePolicy.consumeHealth(second)
    assertEquals(
      ServiceHealth(2, CapturePolicy.STEP_STORE_PENDING, CapturePolicy.REASON_CONSTRAINT),
      consumed.health,
    )
    assertEquals(ServiceHealth(), consumed.state.serviceHealth)

    val secondConsume = CapturePolicy.consumeHealth(consumed.state)
    assertEquals(ServiceHealth(), secondConsume.health)
    assertEquals(consumed.state, secondConsume.state)
  }

  @Test
  fun decisionPreservesExistingServiceHealth() {
    val state = CaptureState(
      serviceHealth = ServiceHealth(3, CapturePolicy.STEP_POST_NOTIFICATION, CapturePolicy.REASON_UNKNOWN),
    )
    val decision = decide(state, notificationKey = "new-key")
    assertTrue(decision is CaptureDecision.Created)
    assertEquals(3, decision.state.serviceHealth.failures)
    assertEquals(CapturePolicy.STEP_POST_NOTIFICATION, decision.state.serviceHealth.lastStep)
  }

  @Test
  fun mapErrorReasonUsesSafeVocabulary() {
    assertEquals(CapturePolicy.REASON_CONSTRAINT, CapturePolicy.mapErrorReason(SecurityException()))
    assertEquals(CapturePolicy.REASON_CONSTRAINT, CapturePolicy.mapErrorReason(IllegalStateException()))
    assertEquals(CapturePolicy.REASON_OS_ERROR, CapturePolicy.mapErrorReason(IOException()))
    assertEquals(
      CapturePolicy.REASON_UNAVAILABLE,
      CapturePolicy.mapErrorReason(UnsupportedOperationException()),
    )
    assertEquals(CapturePolicy.REASON_UNKNOWN, CapturePolicy.mapErrorReason(RuntimeException()))
  }

  @Test
  fun rollbackPostFailureRemovesNewCandidateAndRecentAndRecordsFailure() {
    val existing = candidate(id = "keep", notificationKey = "keep-key", notificationId = 900)
    val state = CaptureState(
      pending = listOf(existing),
      recent = listOf(recent(notificationKey = "keep-key")),
      nextNotificationId = 500,
      serviceHealth = ServiceHealth(1, CapturePolicy.STEP_PARSE_NOTIFICATION, CapturePolicy.REASON_OS_ERROR),
    )
    val created = decide(state, notificationKey = "new-key") as CaptureDecision.Created
    assertEquals(2, created.state.pending.size)
    assertEquals(2, created.state.recent.size)

    val rolledBack = CapturePolicy.rollbackPostFailure(
      created.state,
      created.candidate,
      CapturePolicy.STEP_POST_NOTIFICATION,
      CapturePolicy.REASON_CONSTRAINT,
    )

    assertEquals(listOf("keep"), rolledBack.pending.map { it.id })
    assertEquals(listOf("keep-key"), rolledBack.recent.map { it.notificationKey })
    assertEquals(2, rolledBack.serviceHealth.failures)
    assertEquals(CapturePolicy.STEP_POST_NOTIFICATION, rolledBack.serviceHealth.lastStep)
    assertEquals(CapturePolicy.REASON_CONSTRAINT, rolledBack.serviceHealth.lastReason)
  }

  @Test
  fun takePendingPrunesExpiredRemovesTargetAndKeepsRecent() {
    val target = candidate(id = "target", notificationId = 1100, capturedAt = now - 1_000L)
    val expired = candidate(
      id = "expired",
      notificationId = 1200,
      notificationKey = "expired-key",
      capturedAt = now - 86_400_001L,
    )
    val recentTarget = recent(notificationKey = "key-1", capturedAt = now - 1_000L)
    val state = CaptureState(
      pending = listOf(target, expired),
      recent = listOf(recentTarget),
    )

    val result = CapturePolicy.takePending(state, "target", now)

    assertEquals(target, result.candidate)
    assertTrue(result.state.pending.isEmpty())
    assertEquals(listOf(1200), result.cancelledNotificationIds)
    assertEquals(listOf(recentTarget), result.state.recent)

    val missingResult = CapturePolicy.takePending(state, "missing", now)
    assertNull(missingResult.candidate)
    assertEquals(listOf("target"), missingResult.state.pending.map { it.id })
    assertEquals(listOf(1200), missingResult.cancelledNotificationIds)

    val unchanged = CapturePolicy.takePending(CaptureState(pending = listOf(target)), "missing", now)
    assertNull(unchanged.candidate)
    assertEquals(listOf(target), unchanged.state.pending)
    assertTrue(unchanged.cancelledNotificationIds.isEmpty())
  }

  @Test
  fun dismissPendingRemovesOnlyMatchingCandidateAndKeepsRecent() {
    val first = candidate(id = "first", notificationKey = "key-1")
    val second = candidate(id = "second", notificationKey = "key-2")
    val recentRecord = recent(capturedAt = now - 1_000L)
    val state = CaptureState(pending = listOf(first, second), recent = listOf(recentRecord))

    val dismissed = CapturePolicy.dismissPending(state, "first")
    assertEquals(listOf("second"), dismissed.pending.map { it.id })
    assertEquals(listOf(recentRecord), dismissed.recent)

    val unchanged = CapturePolicy.dismissPending(dismissed, "missing")
    assertEquals(dismissed, unchanged)
  }

  @Test
  fun recentIsCappedAtFiftyOldestDropped() {
    val existingRecent = (0 until 50).map { index ->
      RecentRecord(
        sourcePackage = "com.app.$index",
        notificationKey = "key-$index",
        kind = CaptureKind.EXPENSE,
        amountMinor = 1_000L + index,
        capturedAt = now - 1_000L + index,
      )
    }
    val state = CaptureState(recent = existingRecent, nextNotificationId = 1000)
    val decision = decide(
      state,
      sourcePackage = "com.new.app",
      notificationKey = "new-key",
      amountMinor = 999_999L,
      generateId = { "new-id" },
    )

    assertTrue(decision is CaptureDecision.Created)
    assertEquals(50, decision.state.recent.size)
    assertTrue(decision.state.recent.none { it.sourcePackage == "com.app.0" })
    assertTrue(decision.state.recent.any { it.sourcePackage == "com.new.app" })
  }

  @Test
  fun defaultIdGeneratorProducesUuidV4() {
    val decision = CapturePolicy.decide(
      state = CaptureState(),
      sourcePackage = "com.test.bank",
      sourceAppLabel = "Test Bank",
      kind = CaptureKind.EXPENSE,
      amountMinor = 50_000L,
      occurredOn = "2026-12-21",
      notificationKey = "key-1",
      now = now,
    )
    assertTrue(decision is CaptureDecision.Created)
    val id = (decision as CaptureDecision.Created).candidate.id
    assertTrue(
      Regex("""^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$""").matches(id),
    )
  }

  @Test
  fun configJsonRoundTripAndVersion() {
    val packages = listOf("com.alpha.bank", "com.zeta.wallet")
    val encoded = CaptureJson.encodeConfig(packages)
    val root = JSONObject(encoded)
    assertEquals(1, root.getInt("version"))
    val expectedArray = JSONArray()
    packages.forEach { packageName -> expectedArray.put(packageName) }
    assertEquals(expectedArray.toString(), root.getJSONArray("sourcePackages").toString())
    assertEquals(packages, CaptureJson.decodeConfig(encoded))
    assertEquals(emptyList<String>(), CaptureJson.decodeConfig(null))
    assertEquals(emptyList<String>(), CaptureJson.decodeConfig(""))
  }

  @Test
  fun pendingJsonRoundTripContainsOnlyDerivedFields() {
    val pending = listOf(
      candidate(
        id = "capture-1",
        sourcePackage = "com.test.bank",
        sourceAppLabel = "Test Bank",
        kind = CaptureKind.INCOME,
        amountMinor = 125_000L,
        occurredOn = "2026-12-20",
        capturedAt = now - 5_000L,
        notificationId = 4321,
        notificationKey = "notification-key",
      ),
    )
    val encoded = CaptureJson.encodePending(pending)
    assertEquals(pending, CaptureJson.decodePending(encoded))
    assertEquals(emptyList<PendingCandidate>(), CaptureJson.decodePending(null))

    val item = JSONArray(encoded).getJSONObject(0)
    val keys = mutableSetOf<String>()
    val iterator = item.keys()
    while (iterator.hasNext()) {
      keys.add(iterator.next())
    }
    assertEquals(
      setOf(
        "id",
        "sourcePackage",
        "sourceAppLabel",
        "kind",
        "amountMinor",
        "occurredOn",
        "capturedAt",
        "notificationId",
        "notificationKey",
      ),
      keys,
    )
    listOf("title", "text", "body", "rawText", "content").forEach { forbidden ->
      assertFalse(keys.contains(forbidden))
    }
    assertEquals("income", item.getString("kind"))
  }

  @Test
  fun recentAndServiceHealthJsonRoundTrip() {
    val recentList = listOf(
      recent(
        sourcePackage = "com.test.bank",
        notificationKey = "key-1",
        kind = CaptureKind.INCOME,
        amountMinor = 75_000L,
        capturedAt = now - 2_000L,
      ),
    )
    val encodedRecent = CaptureJson.encodeRecent(recentList)
    assertEquals(recentList, CaptureJson.decodeRecent(encodedRecent))
    assertEquals(emptyList<RecentRecord>(), CaptureJson.decodeRecent(null))
    val recentItem = JSONArray(encodedRecent).getJSONObject(0)
    val recentKeys = mutableSetOf<String>()
    val recentIterator = recentItem.keys()
    while (recentIterator.hasNext()) {
      recentKeys.add(recentIterator.next())
    }
    assertEquals(
      setOf("sourcePackage", "notificationKey", "kind", "amountMinor", "capturedAt"),
      recentKeys,
    )

    val defaultHealth = ServiceHealth()
    val encodedDefault = CaptureJson.encodeServiceHealth(defaultHealth)
    assertTrue(JSONObject(encodedDefault).isNull("lastStep"))
    assertTrue(JSONObject(encodedDefault).isNull("lastReason"))
    assertEquals(defaultHealth, CaptureJson.decodeServiceHealth(encodedDefault))
    assertEquals(defaultHealth, CaptureJson.decodeServiceHealth(null))

    val health = ServiceHealth(
      failures = 4,
      lastStep = CapturePolicy.STEP_POST_NOTIFICATION,
      lastReason = CapturePolicy.REASON_CONSTRAINT,
    )
    assertEquals(health, CaptureJson.decodeServiceHealth(CaptureJson.encodeServiceHealth(health)))
  }

  @Test
  fun malformedOrUnsupportedJsonFailsAsStorageError() {
    val malformedInputs = listOf(
      { CaptureJson.decodeConfig("{") },
      { CaptureJson.decodePending("[") },
      { CaptureJson.decodeRecent("{]") },
      { CaptureJson.decodeServiceHealth("not-json") },
      { CaptureJson.decodeConfig("""{"version":2,"sourcePackages":[]}""") },
      { CaptureJson.decodePending("""[{"kind":"other"}]""") },
    )
    for (action in malformedInputs) {
      var failed = false
      try {
        action()
      } catch (_: IllegalStateException) {
        failed = true
      }
      assertTrue("Expected IllegalStateException for malformed JSON", failed)
    }
  }
}
