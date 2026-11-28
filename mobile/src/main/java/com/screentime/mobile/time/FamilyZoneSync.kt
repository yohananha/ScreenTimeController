package com.screentime.mobile.time

import com.screentime.shared.auth.FamilyIdProvider
import com.screentime.shared.firestore.FirestoreRepository
import com.screentime.shared.time.FamilyZoneClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Mirrors the signed-in family's time zone (settings/timezone) into
 * [FamilyZoneClock], so "today" on this phone is the TV's "today". The
 * mobile counterpart of what TvHeartbeat does for the TV clock.
 *
 * Construct at process start (MobileApp injects it) so the zone is applied
 * before any screen asks for "today".
 */
@OptIn(ExperimentalCoroutinesApi::class)
@Singleton
class FamilyZoneSync @Inject constructor(
    clock: FamilyZoneClock,
    firestore: FirestoreRepository,
    familyIdProvider: FamilyIdProvider,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    init {
        scope.launch {
            familyIdProvider.familyId
                .flatMapLatest { id -> if (id == null) flowOf(null) else firestore.timezoneFlow(id) }
                .collect { clock.setZone(it) }
        }
    }
}
