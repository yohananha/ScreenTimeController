package com.screentime.shared.time

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The parent phone's clock: the device's own instant (nothing is enforced
 * here, so it needn't be tamper-proof), but measured in the FAMILY's time
 * zone — the one the TV computes "today" in (settings/timezone).
 *
 * Every date a parent app writes or compares (today's usage doc, instant
 * lock, allow-all-day, bonus) has to be the TV's date. With the device zone,
 * a parent abroad (or just travelling) stamped a date the TV saw as
 * yesterday or tomorrow, and it was silently ignored.
 *
 * The zone is pushed in by whoever watches the family settings (mobile:
 * FamilyZoneSync); until then it falls back to the device zone.
 */
@Singleton
class FamilyZoneClock internal constructor(
    private val instant: () -> Instant,
    private val deviceZone: () -> ZoneId,
) : TrustedClock {

    @Inject constructor() : this(Instant::now, ZoneId::systemDefault)

    @Volatile private var familyZone: ZoneId? = null

    override fun now(): Instant = instant()

    override fun zone(): ZoneId = familyZone ?: deviceZone()

    /** IANA id from the family settings, or null (or an unknown id) to fall back to the device zone. */
    fun setZone(zoneId: String?) {
        familyZone = zoneId?.let { runCatching { ZoneId.of(it) }.getOrNull() }
    }
}

/**
 * [TrustedClock.today], re-read every [tickMillis] and emitted when it
 * changes — so screens keyed on "today" (today's usage doc, history range)
 * roll over at the family's midnight, or follow a zone change, without being
 * reopened.
 */
fun TrustedClock.todayFlow(tickMillis: Long = 60_000L): Flow<LocalDate> = flow {
    while (true) {
        emit(today())
        delay(tickMillis)
    }
}.distinctUntilChanged()
