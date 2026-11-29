package com.screentime.shared.firestore

import android.util.Log
import com.google.firebase.Timestamp
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.SetOptions
import com.google.firebase.firestore.Source
import com.google.firebase.firestore.ktx.firestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.functions.FirebaseFunctionsException
import com.google.firebase.ktx.Firebase
import com.screentime.shared.model.AppLimit
import com.screentime.shared.model.Family
import com.screentime.shared.model.FamilyRole
import com.screentime.shared.model.InstalledApp
import com.screentime.shared.model.Limits
import com.screentime.shared.model.LockoutMode
import com.screentime.shared.model.LockoutSettings
import com.screentime.shared.model.OneTimeCode
import com.screentime.shared.model.PairedDevice
import com.screentime.shared.model.TimeFrameSchedule
import com.screentime.shared.model.TimeFrameWindow
import com.screentime.shared.model.TimeRequest
import com.screentime.shared.model.UsageSnapshot
import com.screentime.shared.time.TrustedClock
import java.time.DayOfWeek
import java.util.UUID
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.tasks.await
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton
import java.security.SecureRandom

/** State of the `limits/allDay` doc — see [FirestoreRepository.setAllowAllDay]. */
data class AllowAllDayState(val date: String?, val indefinite: Boolean)

/** State of the `limits/instantLock` doc — see [FirestoreRepository.setInstantLock]. */
data class InstantLockState(val locked: Boolean, val date: String?)

/** State of the `limits/bonus` doc — see [FirestoreRepository.addBonus]. */
data class BonusState(val date: String?, val minutes: Int)

/**
 * Single entry point for all Firestore reads/writes under each family doc.
 *
 * Layout:
 *   families/{familyId}/limits/overall          (single doc)
 *   families/{familyId}/limits/perApp/apps/{pkg}
 *   families/{familyId}/usage/{yyyy-MM-dd}      (single doc per day)
 */
@Singleton
class FirestoreRepository @Inject constructor(
    private val db: FirebaseFirestore,
    private val functions: FirebaseFunctions,
    private val clock: TrustedClock,
) {

    fun limitsFlow(familyId: String): Flow<Limits> = combine(
        overallLimitFlow(familyId),
        perAppLimitsFlow(familyId),
        timeFrameFlow(familyId),
        allowAllDayFlow(familyId),
        // combine() is only typed up to five flows, so pair these two.
        combine(instantLockFlow(familyId), bonusFlow(familyId)) { instantLock, bonus -> instantLock to bonus },
    ) { overallMinutes, perApp, timeFrame, allowAllDay, (instantLock, bonus) ->
        Limits(
            overallDailyMinutes    = overallMinutes,
            perApp                 = perApp,
            timeFrame              = timeFrame,
            allowAllDayDate        = allowAllDay.date,
            allowAllDayIndefinite  = allowAllDay.indefinite,
            instantLockedDate      = if (instantLock.locked) instantLock.date else null,
            bonusDate              = bonus.date,
            bonusMinutes           = bonus.minutes,
        )
    }

    private fun bonusFlow(familyId: String): Flow<BonusState> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("bonus")
        var lastKnown: BonusState? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "bonusFlow($familyId) listener failed", error)
                // Fail-secure: never invent a bonus; keep the last one we saw.
                trySend(lastKnown ?: BonusState(null, 0))
                return@addSnapshotListener
            }
            val value = BonusState(
                date = snap?.stringOrNull(FIELD_BONUS_DATE),
                minutes = snap?.intOrNull(FIELD_BONUS_MINUTES) ?: 0,
            )
            lastKnown = value
            trySend(value)
        }
        awaitClose { registration.remove() }
    }

    /**
     * Grants [minutes] of time left from now. Same-day grants accumulate; a
     * bonus left over from an earlier date is replaced. When today's usage has
     * already passed the overall limit (plus any bonus), the stored bonus also
     * covers that overage — otherwise a small grant would vanish into it and
     * nothing would change. Each grant is also logged so parents can see the
     * history.
     */
    suspend fun addBonus(familyId: String, minutes: Int) {
        val today = clock.today().toString()
        val family = db.collection("families").document(familyId)
        val ref = family.collection("limits").document("bonus")
        val overallRef = family.collection("limits").document("overall")
        val usageRef = family.collection("usage").document(today)
        val logRef = family.collection("bonusLog").document()
        val uid = com.google.firebase.auth.FirebaseAuth.getInstance().currentUser?.uid
            ?: error("Not signed in")
        db.runTransaction { tx ->
            val snap = tx.get(ref)
            val existing = if (snap.stringOrNull(FIELD_BONUS_DATE) == today) snap.intOrNull(FIELD_BONUS_MINUTES) ?: 0 else 0
            val overallMinutes = tx.get(overallRef).intOrNull(FIELD_OVERALL_MINUTES) ?: Limits.DEFAULT_OVERALL_MINUTES
            val usedMillis = (tx.get(usageRef).get(FIELD_PER_APP_MILLIS) as? Map<*, *>).orEmpty()
                .values.sumOf { (it as? Number)?.toLong() ?: 0L }
            val overage = if (overallMinutes == Limits.UNLIMITED) 0 else {
                val usedMinutes = (usedMillis + 59_999L) / 60_000L
                (usedMinutes - overallMinutes).coerceIn(0L, MAX_BONUS_MINUTES.toLong()).toInt()
            }
            val bonus = (maxOf(existing, overage) + minutes).coerceAtMost(MAX_BONUS_MINUTES)
            tx.set(ref, mapOf(FIELD_BONUS_DATE to today, FIELD_BONUS_MINUTES to bonus))
            tx.set(
                logRef,
                mapOf(
                    "minutes" to minutes,
                    "date" to today,
                    "grantedBy" to uid,
                    "createdAt" to FieldValue.serverTimestamp(),
                    FIELD_EXPIRE_AT to retentionExpiry(clock.now()),
                ),
            )
        }.await()
    }

    private fun overallLimitFlow(familyId: String): Flow<Int> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("overall")
        var lastKnown: Int? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "overallLimitFlow($familyId) listener failed", error)
                // Fail-secure: keep enforcing the last limit we saw (see instantLockFlow).
                trySend(lastKnown ?: Limits.DEFAULT_OVERALL_MINUTES)
                return@addSnapshotListener
            }
            val value = snap?.intOrNull(FIELD_OVERALL_MINUTES) ?: Limits.DEFAULT_OVERALL_MINUTES
            lastKnown = value
            trySend(value)
        }
        awaitClose { registration.remove() }
    }

    private fun perAppLimitsFlow(familyId: String): Flow<Map<String, AppLimit>> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("perApp")
            .collection("apps")
        var lastKnown: Map<String, AppLimit>? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "perAppLimitsFlow($familyId) listener failed", error)
                // Fail-secure: an empty map would mean "no per-app limits".
                trySend(lastKnown ?: emptyMap())
                return@addSnapshotListener
            }
            val entries = snap?.documents.orEmpty().mapNotNull { doc ->
                val pkg = doc.id
                val minutes = doc.intOrNull(FIELD_MINUTES) ?: return@mapNotNull null
                pkg to AppLimit(pkg, minutes)
            }.toMap()
            lastKnown = entries
            trySend(entries)
        }
        awaitClose { registration.remove() }
    }

    suspend fun setLimit(familyId: String, packageName: String, dailyLimitMinutes: Int) {
        db.collection("families").document(familyId)
            .collection("limits").document("perApp")
            .collection("apps").document(packageName)
            .set(mapOf(FIELD_MINUTES to dailyLimitMinutes))
            .await()
    }

    /**
     * Sets the cross-app daily cap: once today's total usage across all apps
     * reaches this many minutes, the TV blocks regardless of per-app limits.
     */
    suspend fun setOverallLimit(familyId: String, minutes: Int) {
        db.collection("families").document(familyId)
            .collection("limits").document("overall")
            .set(mapOf(FIELD_OVERALL_MINUTES to minutes))
            .await()
    }

    fun timeFrameFlow(familyId: String): Flow<TimeFrameSchedule> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("timeFrame")
        var lastKnown: TimeFrameSchedule? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "timeFrameFlow($familyId) listener failed", error)
                trySend(lastKnown ?: TimeFrameSchedule.DEFAULT)
                return@addSnapshotListener
            }
            val schedule = if (snap == null || !snap.exists()) {
                TimeFrameSchedule.DEFAULT
            } else {
                TimeFrameSchedule(
                    enabled = snap.boolOrNull(FIELD_TF_ENABLED) ?: false,
                    windowsByDay = parseWindowsByDay(snap.get(FIELD_TF_WINDOWS_BY_DAY)),
                )
            }
            lastKnown = schedule
            trySend(schedule)
        }
        awaitClose { registration.remove() }
    }

    suspend fun setTimeFrame(familyId: String, schedule: TimeFrameSchedule) {
        val windowsByDay = schedule.windowsByDay.entries.associate { (day, windows) ->
            day.name to windows.map { mapOf(FIELD_TF_START to it.startMinute, FIELD_TF_END to it.endMinute) }
        }
        db.collection("families").document(familyId)
            .collection("limits").document("timeFrame")
            .set(mapOf(FIELD_TF_ENABLED to schedule.enabled, FIELD_TF_WINDOWS_BY_DAY to windowsByDay))
            .await()
    }

    fun allowAllDayFlow(familyId: String): Flow<AllowAllDayState> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("allDay")
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "allowAllDayFlow($familyId) listener failed", error)
                trySend(AllowAllDayState(date = null, indefinite = false))
                return@addSnapshotListener
            }
            trySend(
                AllowAllDayState(
                    date = snap?.stringOrNull(FIELD_ALLDAY_DATE),
                    indefinite = snap?.boolOrNull(FIELD_ALLDAY_INDEFINITE) ?: false,
                ),
            )
        }
        awaitClose { registration.remove() }
    }

    /**
     * [indefinite] = true means "Allow" stays active every day instead of
     * resetting at midnight; [date] is still stamped alongside it so a
     * client only reading [AllowAllDayState.date] (or an older client)
     * still sees today's grant.
     */
    suspend fun setAllowAllDay(familyId: String, date: String?, indefinite: Boolean = false) {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("allDay")
        if (date == null && !indefinite) {
            ref.set(
                mapOf(FIELD_ALLDAY_DATE to FieldValue.delete(), FIELD_ALLDAY_INDEFINITE to FieldValue.delete()),
                SetOptions.merge(),
            ).await()
        } else {
            ref.set(mapOf(FIELD_ALLDAY_DATE to date, FIELD_ALLDAY_INDEFINITE to indefinite)).await()
        }
    }

    fun instantLockFlow(familyId: String): Flow<InstantLockState> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("instantLock")
        var lastKnown: InstantLockState? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "instantLockFlow($familyId) listener failed", error)
                // Fail-secure: re-emit the last known value, or default to locked
                // (as of today) if we never received one. Defaulting to unlocked
                // here would allow a child to bypass an active instant-lock by
                // forcing listener errors.
                trySend(lastKnown ?: InstantLockState(locked = true, date = clock.today().toString()))
                return@addSnapshotListener
            }
            val value = InstantLockState(
                locked = snap?.boolOrNull(FIELD_INSTANT_LOCKED) ?: false,
                date = snap?.stringOrNull(FIELD_INSTANT_LOCK_DATE),
            )
            lastKnown = value
            trySend(value)
        }
        awaitClose { registration.remove() }
    }

    /**
     * [locked] = true stamps today's date alongside the flag, so the lock
     * self-clears at midnight — like [setAllowAllDay] — instead of staying
     * locked indefinitely until a parent manually flips it back.
     */
    suspend fun setInstantLock(familyId: String, locked: Boolean) {
        val ref = db.collection("families").document(familyId)
            .collection("limits").document("instantLock")
        if (locked) {
            ref.set(mapOf(FIELD_INSTANT_LOCKED to true, FIELD_INSTANT_LOCK_DATE to clock.today().toString())).await()
        } else {
            ref.set(mapOf(FIELD_INSTANT_LOCKED to false, FIELD_INSTANT_LOCK_DATE to FieldValue.delete()), SetOptions.merge()).await()
        }
    }

    suspend fun removeLimit(familyId: String, packageName: String) {
        db.collection("families").document(familyId)
            .collection("limits").document("perApp")
            .collection("apps").document(packageName)
            .delete()
            .await()
    }

    /**
     * Overwrites /families/{id}/tvApps with the TV's current set of
     * launchable apps (packageName -> display label), so mobile can offer
     * them when setting limits. Removes entries for uninstalled apps.
     */
    suspend fun syncInstalledApps(familyId: String, apps: Map<String, String>) {
        val collection = db.collection("families").document(familyId).collection("tvApps")
        val existing = collection.get().await().documents
        db.runBatch { batch ->
            apps.forEach { (pkg, label) ->
                batch.set(collection.document(pkg), mapOf(FIELD_LABEL to label))
            }
            existing.filter { it.id !in apps.keys }.forEach { doc ->
                batch.delete(collection.document(doc.id))
            }
        }.await()
    }

    fun installedAppsFlow(familyId: String): Flow<List<InstalledApp>> = callbackFlow {
        val ref = db.collection("families").document(familyId).collection("tvApps")
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "installedAppsFlow($familyId) listener failed", error)
                trySend(emptyList())
                return@addSnapshotListener
            }
            val apps = snap?.documents.orEmpty().mapNotNull { doc ->
                val label = doc.stringOrNull(FIELD_LABEL) ?: return@mapNotNull null
                InstalledApp(doc.id, label)
            }.sortedBy { it.label }
            trySend(apps)
        }
        awaitClose { registration.remove() }
    }

    /**
     * Watches /families/{id}/settings/lockout — the configurable response to
     * repeated wrong codes (see [LockoutSettings]) plus the TV's live
     * locked/lockedUntil state.
     */
    fun lockoutFlow(familyId: String): Flow<LockoutSettings> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("settings").document("lockout")
        var lastKnown: LockoutSettings? = null
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "lockoutFlow($familyId) listener failed", error)
                // Fail-secure: a fresh LockoutSettings() would read as "unlocked".
                trySend(lastKnown ?: LockoutSettings())
                return@addSnapshotListener
            }
            val durationMinutes = snap?.intOrNull("durationMinutes")
                ?: LockoutSettings.DEFAULT_DURATION_MINUTES
            val mode = if (snap?.stringOrNull("mode") == "parent") {
                LockoutMode.PARENT_UNLOCK
            } else {
                LockoutMode.TIMER
            }
            val locked = snap?.boolOrNull("locked") ?: false
            val lockedUntil = snap?.instantOrNull("lockedUntil")
            val settings = LockoutSettings(durationMinutes, mode, locked, lockedUntil)
            lastKnown = settings
            trySend(settings)
        }
        awaitClose { registration.remove() }
    }

    /** Parent-configurable lockout duration/mode (does not change live lock state). */
    suspend fun setLockoutConfig(familyId: String, durationMinutes: Int, mode: LockoutMode) {
        db.collection("families").document(familyId)
            .collection("settings").document("lockout")
            .set(
                mapOf(
                    "durationMinutes" to durationMinutes,
                    "mode" to if (mode == LockoutMode.PARENT_UNLOCK) "parent" else "timer",
                ),
                SetOptions.merge(),
            ).await()
    }

    /** Called by the TV after [LockoutSettings.MAX_ATTEMPTS] wrong codes within [LockoutSettings.ATTEMPT_WINDOW_SECONDS]. */
    suspend fun triggerLockout(familyId: String, durationMinutes: Int, mode: LockoutMode) {
        val update = mutableMapOf<String, Any>("locked" to true)
        update["lockedUntil"] = if (mode == LockoutMode.TIMER) {
            Timestamp(Instant.now().plusSeconds(durationMinutes * 60L).epochSecond, 0)
        } else {
            FieldValue.delete()
        }
        db.collection("families").document(familyId)
            .collection("settings").document("lockout")
            .set(update, SetOptions.merge())
            .await()
    }

    /** Called by the TV when a timer-based lockout expires, or by a parent unlocking remotely. */
    suspend fun clearLockout(familyId: String) {
        db.collection("families").document(familyId)
            .collection("settings").document("lockout")
            .set(mapOf("locked" to false, "lockedUntil" to FieldValue.delete()), SetOptions.merge())
            .await()
    }

    /**
     * Watches /families/{id}/settings/language — what the TV shows. Distinct
     * from [userLanguageFlow]: this is the family-wide value a paired TV
     * reads, not any one parent's personal preference. Null = not set (the
     * TV falls back to its own device locale).
     */
    fun languageFlow(familyId: String): Flow<String?> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("settings").document("language")
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "languageFlow($familyId) listener failed", error)
                trySend(null)
                return@addSnapshotListener
            }
            trySend(snap?.stringOrNull(FIELD_LANGUAGE_CODE))
        }
        awaitClose { registration.remove() }
    }

    /** [code] is a BCP-47 language tag (e.g. "en", "he"); null clears it. */
    suspend fun setLanguage(familyId: String, code: String?) {
        val ref = db.collection("families").document(familyId)
            .collection("settings").document("language")
        if (code == null) {
            ref.set(mapOf(FIELD_LANGUAGE_CODE to FieldValue.delete()), SetOptions.merge()).await()
        } else {
            ref.set(mapOf(FIELD_LANGUAGE_CODE to code)).await()
        }
    }

    /**
     * Watches /users/{uid}.language — the signed-in person's own language
     * preference, portable across every device they sign into. Null = follow
     * the device's own locale.
     */
    fun userLanguageFlow(uid: String): Flow<String?> = callbackFlow {
        val ref = db.collection("users").document(uid)
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "userLanguageFlow($uid) listener failed", error)
                trySend(null)
                return@addSnapshotListener
            }
            trySend(snap?.stringOrNull(FIELD_USER_LANGUAGE))
        }
        awaitClose { registration.remove() }
    }

    /**
     * Merge-write only: /users/{uid} also holds familyId and displayName, so
     * this must never overwrite the whole document.
     */
    suspend fun setUserLanguage(uid: String, code: String?) {
        val ref = db.collection("users").document(uid)
        if (code == null) {
            ref.set(mapOf(FIELD_USER_LANGUAGE to FieldValue.delete()), SetOptions.merge()).await()
        } else {
            ref.set(mapOf(FIELD_USER_LANGUAGE to code), SetOptions.merge()).await()
        }
    }

    fun usageFlow(familyId: String, date: LocalDate): Flow<UsageSnapshot> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("usage").document(date.toString())
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "usageFlow($familyId, $date) listener failed", error)
                trySend(UsageSnapshot(date.toString(), emptyMap()))
                return@addSnapshotListener
            }
            val raw = snap?.get(FIELD_PER_APP_MILLIS) as? Map<*, *>
            val parsed = raw.orEmpty()
                .mapNotNull { (k, v) ->
                    val key = k as? String ?: return@mapNotNull null
                    val value = (v as? Number)?.toLong() ?: return@mapNotNull null
                    key to value
                }.toMap()
            trySend(UsageSnapshot(date.toString(), parsed))
        }
        awaitClose { registration.remove() }
    }

    /**
     * Merge-writes per-package millis. The map under [FIELD_PER_APP_MILLIS]
     * is keyed by package name; we set each entry rather than overwriting
     * the whole map so concurrent updates from multiple TV samples coexist.
     * [removedPackages] are deleted from that map — see the note inline.
     */
    suspend fun recordUsage(
        familyId: String,
        date: LocalDate,
        perPackageMillis: Map<String, Long>,
        removedPackages: Set<String> = emptySet(),
    ) {
        if (perPackageMillis.isEmpty() && removedPackages.isEmpty()) return
        // Because the write merges, a key we simply stop sending would linger.
        // Packages that no longer count get an explicit delete sentinel — map
        // keys are taken literally here, so the dots in a package name are not
        // parsed as a field path.
        val entries: Map<String, Any> = perPackageMillis +
            removedPackages.associateWith { FieldValue.delete() }
        val payload = mapOf(
            FIELD_PER_APP_MILLIS to entries,
            "updatedAt" to FieldValue.serverTimestamp(),
            FIELD_EXPIRE_AT to retentionExpiry(date.atStartOfDay(clock.zone()).toInstant()),
        )
        db.collection("families").document(familyId)
            .collection("usage").document(date.toString())
            .set(payload, com.google.firebase.firestore.SetOptions.merge())
            .await()
    }

    /**
     * Generates a random 6-digit code, writes /families/{id}/codes/{code},
     * returns the created [OneTimeCode]. 1 000 000-code space combined with
     * the server-side lockout (5 wrong / 60 s) makes online brute force
     * infeasible. Retries on the (very rare) collision until a free code is
     * found.
     */
    suspend fun createCode(familyId: String, extraMinutes: Int): OneTimeCode {
        val expiresAt = Instant.now().plusSeconds(CODE_TTL_SECONDS)
        val codesCollection = db.collection("families").document(familyId).collection("codes")
        repeat(MAX_CODE_ATTEMPTS) {
            val candidate = "%06d".format(secureRandom.nextInt(1_000_000))
            val docRef = codesCollection.document(candidate)
            val snap = docRef.get().await()
            if (snap.exists()) return@repeat
            docRef.set(
                mapOf(
                    "extraMinutes" to extraMinutes,
                    "createdAt" to FieldValue.serverTimestamp(),
                    "expiresAt" to Timestamp(expiresAt.epochSecond, 0),
                ),
            ).await()
            return OneTimeCode(candidate, extraMinutes, expiresAt)
        }
        error("Could not allocate a unique 6-digit code after $MAX_CODE_ATTEMPTS attempts.")
    }

    /**
     * Redeems a 4-digit code via the [redeemCode] Cloud Function, which
     * enforces the lockout server-side. Returns the granted extra minutes.
     * Throws [FirebaseFunctionsException] with:
     *  - NOT_FOUND → wrong or expired code (server already incremented the
     *    failure counter and may have triggered lockout),
     *  - FAILED_PRECONDITION → the device is currently locked out.
     */
    suspend fun redeemCode(familyId: String, code: String): Int {
        val result = functions.getHttpsCallable("redeemCode")
            .call(mapOf("familyId" to familyId, "code" to code))
            .await()
        @Suppress("UNCHECKED_CAST")
        val data = result.getData() as? Map<String, Any?>
        return (data?.get("extraMinutes") as? Number)?.toInt()
            ?: error("redeemCode: extraMinutes missing in response.")
    }

    suspend fun createRequest(
        familyId: String,
        appPackage: String,
        requestedMinutes: Int,
    ): String {
        val id = UUID.randomUUID().toString()
        db.collection("families").document(familyId)
            .collection("requests").document(id)
            .set(
                mapOf(
                    "appPackage" to appPackage,
                    "requestedMinutes" to requestedMinutes,
                    "status" to "pending",
                    "createdAt" to FieldValue.serverTimestamp(),
                    FIELD_EXPIRE_AT to retentionExpiry(clock.now()),
                ),
            )
            .await()
        return id
    }

    fun requestFlow(familyId: String, requestId: String): Flow<TimeRequest?> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("requests").document(requestId)
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "requestFlow($familyId, $requestId) listener failed", error)
                trySend(null)
                return@addSnapshotListener
            }
            trySend(snap?.let(::snapToRequest))
        }
        awaitClose { registration.remove() }
    }

    fun recentRequestsFlow(familyId: String, limit: Long = 20): Flow<List<TimeRequest>> = callbackFlow {
        val query = db.collection("families").document(familyId)
            .collection("requests")
            .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
        val registration = query.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "recentRequestsFlow($familyId) listener failed", error)
                trySend(emptyList())
                return@addSnapshotListener
            }
            trySend(snap?.documents.orEmpty().mapNotNull(::snapToRequest))
        }
        awaitClose { registration.remove() }
    }

    suspend fun respondToRequest(
        familyId: String,
        requestId: String,
        approvedMinutes: Int?,
    ) {
        val status = if (approvedMinutes == null) "denied" else "approved"
        val update = buildMap<String, Any> {
            put("status", status)
            put("respondedAt", FieldValue.serverTimestamp())
            if (approvedMinutes != null) put("approvedMinutes", approvedMinutes)
        }
        db.collection("families").document(familyId)
            .collection("requests").document(requestId)
            .update(update)
            .await()
    }

    /**
     * Creates /families/{newId} with [uid] as the owner (the single main
     * admin) and sole member, and sets /users/{uid}.familyId. The schema is
     * enforced by security rules: ownerUid + a roles map + an empty devices
     * list. Returns the new familyId.
     */
    suspend fun createFamily(uid: String): String {
        val familyRef = db.collection("families").document()
        val userRef = db.collection("users").document(uid)
        db.runBatch { batch ->
            batch.set(
                familyRef,
                mapOf(
                    "ownerUid" to uid,
                    "roles" to mapOf(uid to ROLE_ADMIN),
                    "devices" to emptyList<String>(),
                ),
            )
            batch.set(userRef, mapOf("familyId" to familyRef.id), SetOptions.merge())
        }.await()
        return familyRef.id
    }

    /**
     * Issues a family invite via the `createFamilyInvite` Cloud Function (only
     * admins may invite; the code is written server-side so /invites stays
     * closed to clients). Returns the 6-digit code.
     */
    suspend fun generateInvite(familyId: String, createdByUid: String): String {
        val result = functions.getHttpsCallable("createFamilyInvite")
            .call(mapOf("familyId" to familyId))
            .await()
        @Suppress("UNCHECKED_CAST")
        val data = result.getData() as? Map<String, Any?>
        return data?.get("code") as? String
            ?: error("Invite creation failed: no code returned.")
    }

    /**
     * Redeems an invite via the `joinFamilyWithInvite` Cloud Function, which
     * adds the caller to the family as a regular "user". Returns the joined
     * familyId, or null if the code is invalid/expired/used.
     */
    suspend fun joinFamilyByInvite(code: String, uid: String): String? {
        return try {
            val result = functions.getHttpsCallable("joinFamilyWithInvite")
                .call(mapOf("code" to code))
                .await()
            @Suppress("UNCHECKED_CAST")
            (result.getData() as? Map<String, Any?>)?.get("familyId") as? String
        } catch (e: FirebaseFunctionsException) {
            if (e.isInvalidCode()) null else throw e
        }
    }

    /** Deletes the caller's account (and any family they own) server-side. Sign out locally afterwards. */
    suspend fun deleteAccount() {
        functions.getHttpsCallable("deleteAccount").call(emptyMap<String, Any>()).await()
    }

    /** Owner-only: deletes the family and all of its data, for every member. */
    suspend fun deleteFamily(familyId: String) {
        functions.getHttpsCallable("deleteFamily").call(mapOf("familyId" to familyId)).await()
    }

    fun familyFlow(familyId: String): Flow<Family?> = callbackFlow {
        val ref = db.collection("families").document(familyId)
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "familyFlow($familyId) listener failed", error)
                trySend(null)
                return@addSnapshotListener
            }
            trySend(snap?.let(::snapToFamily))
        }
        awaitClose { registration.remove() }
    }

    /**
     * Resolves each family member's Google account display name from
     * /users/{uid}, for showing a real name in place of "Co-parent" in the
     * member list. Missing/never-signed-in-since-this-shipped members are
     * simply absent from the map — callers fall back to the generic label.
     */
    fun memberDisplayNamesFlow(uids: List<String>): Flow<Map<String, String>> = callbackFlow {
        if (uids.isEmpty()) {
            trySend(emptyMap())
            awaitClose {}
            return@callbackFlow
        }
        val registration = db.collection("users")
            .whereIn(com.google.firebase.firestore.FieldPath.documentId(), uids)
            .addSnapshotListener { snap, error ->
                if (error != null) {
                    Log.e(TAG, "memberDisplayNamesFlow($uids) listener failed", error)
                    trySend(emptyMap())
                    return@addSnapshotListener
                }
                val names = snap?.documents.orEmpty()
                    .mapNotNull { doc -> doc.stringOrNull("displayName")?.let { doc.id to it } }
                    .toMap()
                trySend(names)
            }
        awaitClose { registration.remove() }
    }

    /** Admin-only: promote/demote a member. Rules forbid touching the owner. */
    suspend fun setMemberRole(familyId: String, uid: String, role: FamilyRole) {
        db.collection("families").document(familyId)
            .update("roles.$uid", if (role == FamilyRole.ADMIN) ROLE_ADMIN else ROLE_USER)
            .await()
    }

    /** Admin-only: remove a member from the family (revokes their access). */
    suspend fun removeMember(familyId: String, uid: String) {
        db.collection("families").document(familyId)
            .update("roles.$uid", FieldValue.delete())
            .await()
    }

    /**
     * The TV requests a pairing code via the `createTvPairing` Cloud Function
     * (the code is written server-side keyed to the caller's anonymous uid =
     * [deviceId]). Returns the 6-digit code.
     */
    suspend fun createPairing(deviceId: String): String {
        val result = functions.getHttpsCallable("createTvPairing").call().await()
        @Suppress("UNCHECKED_CAST")
        return (result.getData() as? Map<String, Any?>)?.get("code") as? String
            ?: error("Pairing code creation failed: no code returned.")
    }

    /**
     * The family OWNER claims a pairing code for [familyId] via the
     * `claimTvPairing` Cloud Function, which binds the TV (enforcing the
     * one-TV-per-family relationship) and deletes the pairing doc. Returns
     * true on success, false if the code is invalid/expired or the one-to-one
     * constraint is violated.
     */
    suspend fun claimPairing(code: String, familyId: String): Boolean {
        return try {
            val result = functions.getHttpsCallable("claimTvPairing")
                .call(mapOf("code" to code, "familyId" to familyId))
                .await()
            @Suppress("UNCHECKED_CAST")
            (result.getData() as? Map<String, Any?>)?.get("success") as? Boolean ?: false
        } catch (e: FirebaseFunctionsException) {
            if (e.isInvalidCode()) false else throw e
        }
    }

    fun deviceFamilyFlow(deviceId: String): Flow<String?> = callbackFlow {
        val ref = db.collection("devices").document(deviceId)
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "deviceFamilyFlow($deviceId) listener failed", error)
                trySend(null)
                return@addSnapshotListener
            }
            trySend(snap?.stringOrNull("familyId"))
        }
        awaitClose { registration.remove() }
    }

    /**
     * Watches /families/{id}.devices (paired TV device ids) and resolves
     * each device's display name from /devices/{deviceId}.
     *
     * Each device doc gets its own listener: a rename only touches
     * /devices/{deviceId}, so watching the family doc alone would never
     * re-emit and the list would keep showing the old name.
     */
    fun pairedDevicesFlow(familyId: String): Flow<List<PairedDevice>> = callbackFlow {
        var ids = emptyList<String>()
        val names = mutableMapOf<String, String>()
        val lastSeen = mutableMapOf<String, Instant?>()
        val deviceRegistrations = mutableMapOf<String, ListenerRegistration>()

        fun emitDevices() {
            trySend(ids.map { PairedDevice(it, names[it] ?: PairedDevice.DEFAULT_NAME, lastSeen[it]) })
        }

        val registration = db.collection("families").document(familyId)
            .addSnapshotListener { snap, error ->
                if (error != null) {
                    Log.e(TAG, "pairedDevicesFlow($familyId) listener failed", error)
                    ids = emptyList()
                    deviceRegistrations.values.forEach { it.remove() }
                    deviceRegistrations.clear()
                    names.clear()
                    trySend(emptyList())
                    return@addSnapshotListener
                }
                ids = (snap?.get(FIELD_DEVICES) as? List<*>).orEmpty().filterIsInstance<String>()

                (deviceRegistrations.keys - ids.toSet()).forEach { id ->
                    deviceRegistrations.remove(id)?.remove()
                    names.remove(id)
                    lastSeen.remove(id)
                }
                ids.filterNot { it in deviceRegistrations }.forEach { id ->
                    deviceRegistrations[id] = db.collection("devices").document(id)
                        .addSnapshotListener { deviceSnap, deviceError ->
                            if (deviceError != null) {
                                Log.e(TAG, "pairedDevicesFlow($familyId) device $id listener failed", deviceError)
                            }
                            names[id] = deviceSnap?.stringOrNull(FIELD_DEVICE_NAME)
                                ?: PairedDevice.DEFAULT_NAME
                            lastSeen[id] = deviceSnap?.instantOrNull(FIELD_LAST_SEEN)
                            emitDevices()
                        }
                }
                // Devices we haven't heard from yet emit as soon as their own
                // listener fires, so we don't flash the default name first.
                if (ids.all { it in names }) emitDevices()
            }

        awaitClose {
            registration.remove()
            deviceRegistrations.values.forEach { it.remove() }
        }
    }

    /**
     * The TV's heartbeat: stamps /devices/{deviceId}.lastSeen with the
     * server's clock and reads it back from the server. Returns that server
     * time — the TV's TrustedClock anchors to it — and the stamp tells
     * parents when enforcement was last running.
     */
    suspend fun stampLastSeen(deviceId: String): Instant {
        val ref = db.collection("devices").document(deviceId)
        ref.set(mapOf(FIELD_LAST_SEEN to FieldValue.serverTimestamp()), SetOptions.merge()).await()
        return ref.get(Source.SERVER).await().instantOrNull(FIELD_LAST_SEEN)
            ?: error("stampLastSeen: server returned no lastSeen")
    }

    /**
     * Watches /families/{id}/settings/timezone — the IANA zone ("Asia/Jerusalem")
     * the TV measures "today" and allowed hours in, so changing the TV's own
     * time zone doesn't move them. Null until a parent's app has set it.
     */
    fun timezoneFlow(familyId: String): Flow<String?> = callbackFlow {
        val ref = db.collection("families").document(familyId)
            .collection("settings").document("timezone")
        val registration = ref.addSnapshotListener { snap, error ->
            if (error != null) {
                Log.e(TAG, "timezoneFlow($familyId) listener failed", error)
                return@addSnapshotListener
            }
            trySend(snap?.stringOrNull(FIELD_ZONE))
        }
        awaitClose { registration.remove() }
    }

    /** Sets the family time zone to [zoneId] if no parent has set one yet. */
    suspend fun ensureFamilyTimezone(familyId: String, zoneId: String) {
        val ref = db.collection("families").document(familyId)
            .collection("settings").document("timezone")
        if (!ref.get().await().exists()) ref.set(mapOf(FIELD_ZONE to zoneId)).await()
    }

    /** Renames a paired TV as shown on the mobile pairing screen. */
    suspend fun renameDevice(deviceId: String, name: String) {
        db.collection("devices").document(deviceId)
            .set(mapOf(FIELD_DEVICE_NAME to name), SetOptions.merge())
            .await()
    }

    /**
     * Removes [deviceId] from the family and deletes its device doc. The TV
     * loses its familyId and falls back to the pairing screen.
     */
    suspend fun unpairDevice(familyId: String, deviceId: String) {
        // One batch: if only the first write landed, the TV would keep its
        // familyId pointer but lose read access - unenforced while still
        // looking paired.
        db.runBatch { batch ->
            batch.update(db.collection("families").document(familyId), FIELD_DEVICES, FieldValue.arrayRemove(deviceId))
            batch.delete(db.collection("devices").document(deviceId))
        }.await()
    }

    /**
     * windowsByDay is `{ "MONDAY": [ {start, end}, ... ], ... }`. Parsed without
     * unchecked casts: a generic cast like `as Map<String, List<Map<String,
     * Long>>>` succeeds on anything map-shaped and then throws
     * ClassCastException at first use (e.g. a Double where a Long was
     * assumed) - inside the listener, crashing the TV.
     */
    private fun parseWindowsByDay(raw: Any?): Map<DayOfWeek, List<TimeFrameWindow>> =
        (raw as? Map<*, *>).orEmpty().mapNotNull { (dayName, windows) ->
            val day = (dayName as? String)?.let { runCatching { DayOfWeek.valueOf(it) }.getOrNull() }
                ?: return@mapNotNull null
            val parsed = (windows as? List<*>).orEmpty().mapNotNull { w ->
                val window = w as? Map<*, *> ?: return@mapNotNull null
                val start = (window[FIELD_TF_START] as? Number)?.toInt() ?: return@mapNotNull null
                val end = (window[FIELD_TF_END] as? Number)?.toInt() ?: return@mapNotNull null
                TimeFrameWindow(start, end)
            }
            day to parsed
        }.toMap()

    /**
     * When a usage/request/bonusLog doc may be deleted: a Firestore TTL policy on
     * `expireAt` (firestore.indexes.json) removes it then, so a child's
     * viewing history isn't kept forever. History shows 7 days.
     */
    private fun retentionExpiry(from: Instant): Timestamp =
        Timestamp(from.plus(RETENTION).epochSecond, 0)

    private fun snapToFamily(doc: com.google.firebase.firestore.DocumentSnapshot): Family? {
        val ownerUid = doc.stringOrNull("ownerUid") ?: return null
        val rawRoles = doc.get("roles") as? Map<*, *> ?: emptyMap<Any, Any>()
        val members = rawRoles.mapNotNull { (k, v) ->
            val uid = k as? String ?: return@mapNotNull null
            val role = if (v == ROLE_ADMIN) FamilyRole.ADMIN else FamilyRole.USER
            uid to role
        }.toMap()
        val devices = (doc.get(FIELD_DEVICES) as? List<*>).orEmpty().filterIsInstance<String>()
        return Family(doc.id, ownerUid, members, devices)
    }

    /** Cloud Function error codes we treat as "code invalid/expired/used". */
    private fun FirebaseFunctionsException.isInvalidCode(): Boolean =
        code == FirebaseFunctionsException.Code.NOT_FOUND ||
            code == FirebaseFunctionsException.Code.FAILED_PRECONDITION

    private fun snapToRequest(doc: com.google.firebase.firestore.DocumentSnapshot): TimeRequest? {
        val appPackage = doc.stringOrNull("appPackage") ?: return null
        val requestedMinutes = doc.intOrNull("requestedMinutes") ?: return null
        val status = when (doc.stringOrNull("status")) {
            "approved" -> TimeRequest.Status.Approved
            "denied" -> TimeRequest.Status.Denied
            else -> TimeRequest.Status.Pending
        }
        val approvedMinutes = doc.intOrNull("approvedMinutes")
        val createdAt = doc.instantOrNull("createdAt") ?: Instant.EPOCH
        val respondedAt = doc.instantOrNull("respondedAt")
        return TimeRequest(doc.id, appPackage, requestedMinutes, status, approvedMinutes, createdAt, respondedAt)
    }

    private companion object {
        /** Unlock codes must not be predictable from earlier ones (kotlin.random is not a CSPRNG). */
        val secureRandom = SecureRandom()
        const val TAG = "FirestoreRepository"
        const val FIELD_MINUTES = "dailyLimitMinutes"
        const val FIELD_OVERALL_MINUTES = "overallDailyMinutes"
        const val FIELD_LABEL = "label"
        const val FIELD_PER_APP_MILLIS = "perAppMillis"
        const val FIELD_DEVICES = "devices"
        const val FIELD_DEVICE_NAME = "name"
        const val FIELD_LAST_SEEN = "lastSeen"
        const val FIELD_EXPIRE_AT = "expireAt"
        val RETENTION: java.time.Duration = java.time.Duration.ofDays(90)
        const val FIELD_ZONE = "zone"
        const val ROLE_ADMIN = "admin"
        const val ROLE_USER = "user"
        const val CODE_TTL_SECONDS = 5 * 60L
        const val MAX_CODE_ATTEMPTS = 10
        const val FIELD_TF_ENABLED = "enabled"
        const val FIELD_TF_WINDOWS_BY_DAY = "windowsByDay"
        const val FIELD_TF_START = "start"
        const val FIELD_TF_END = "end"
        const val FIELD_ALLDAY_DATE = "date"
        const val FIELD_ALLDAY_INDEFINITE = "indefinite"
        const val FIELD_INSTANT_LOCKED = "locked"
        const val FIELD_INSTANT_LOCK_DATE = "date"
        const val FIELD_BONUS_DATE = "date"
        const val FIELD_BONUS_MINUTES = "extraMinutes"
        const val MAX_BONUS_MINUTES = 1440
        const val FIELD_LANGUAGE_CODE = "code"
        const val FIELD_USER_LANGUAGE = "language"
    }
}
