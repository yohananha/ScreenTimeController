package com.screentime.mobile.ui.limits

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.screentime.shared.auth.FamilyIdProvider
import com.screentime.shared.firestore.FirestoreRepository
import com.screentime.shared.firestore.toErrorRes
import com.screentime.shared.model.AppLimit
import com.screentime.shared.model.InstalledApp
import com.screentime.shared.model.Limits
import com.screentime.shared.model.LockoutMode
import com.screentime.shared.model.LockoutSettings
import com.screentime.shared.model.TimeFrameSchedule
import com.screentime.shared.model.UsageSnapshot
import com.screentime.shared.room.LimitsRepository
import com.screentime.shared.time.TrustedClock
import com.screentime.shared.time.todayFlow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

data class LimitsUiState(
    val limits: List<AppLimit> = emptyList(),
    val overallDailyMinutes: Int = Limits.DEFAULT_OVERALL_MINUTES,
    /** Extra minutes granted for today only; 0 when none (or left over from an earlier day). */
    val bonusMinutes: Int = 0,
    val availableApps: List<InstalledApp> = emptyList(),
    val lockout: LockoutSettings = LockoutSettings(),
    val timeFrame: TimeFrameSchedule = TimeFrameSchedule.DEFAULT,
    val allowAllDayActive: Boolean = false,
    val allowAllDayIndefinite: Boolean = false,
    val instantLocked: Boolean = false,
    val usagePerApp: Map<String, Long> = emptyMap(),
    val totalUsageMillis: Long = 0L,
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
open class LimitsViewModel @Inject constructor(
    private val repo: LimitsRepository,
    private val firestore: FirestoreRepository,
    private val familyIdProvider: FamilyIdProvider,
    private val clock: TrustedClock,
) : ViewModel() {

    /**
     * Today in the FAMILY's zone (the TV's day, see FamilyZoneClock), as
     * yyyy-MM-dd. Every date written or compared here must be this one, not
     * the phone's own date. Ticks so the screen rolls over at midnight.
     */
    private val today: StateFlow<String> = clock.todayFlow()
        .map { it.toString() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), clock.today().toString())

    /** A @StringRes to render, or null when there's no error to show. */
    private val _writeError = MutableStateFlow<Int?>(null)
    open val writeError: StateFlow<Int?> = _writeError.asStateFlow()

    private val _todayUsage: StateFlow<UsageSnapshot> = combine(familyIdProvider.familyId, today) { id, day -> id to day }
        .flatMapLatest { (familyId, day) ->
            if (familyId == null) return@flatMapLatest flowOf(UsageSnapshot(day, emptyMap()))
            firestore.usageFlow(familyId, LocalDate.parse(day))
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), UsageSnapshot(clock.today().toString(), emptyMap()))

    open val state: StateFlow<LimitsUiState> = combine(
        combine(repo.observe(), repo.observeInstalledApps(), repo.observeLockout()) { limits, apps, lockout ->
            Triple(limits, apps, lockout)
        },
        combine(repo.observeTimeFrame(), repo.observeAllowAllDay(), repo.observeInstantLock()) { tf, allDay, lock ->
            Triple(tf, allDay, lock)
        },
        _todayUsage,
        today,
    ) { (limits, apps, lockout), (timeFrame, allDay, instantLock), usage, day ->
        LimitsUiState(
            limits = limits.perApp.values.sortedBy { it.packageName },
            overallDailyMinutes = limits.overallDailyMinutes,
            bonusMinutes = limits.bonusFor(day),
            availableApps = apps,
            lockout = lockout,
            timeFrame = timeFrame,
            allowAllDayActive = allDay.date == day,
            allowAllDayIndefinite = allDay.indefinite,
            instantLocked = instantLock.locked && instantLock.date == day,
            usagePerApp = usage.perAppMillis,
            totalUsageMillis = usage.totalMillis(),
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), LimitsUiState())

    fun clearWriteError() {
        _writeError.value = null
    }

    fun setLimit(packageName: String, minutes: Int) = write { repo.setLimit(packageName, minutes) }
    fun removeLimit(packageName: String) = write { repo.removeLimit(packageName) }
    fun setOverallLimit(minutes: Int) = write { repo.setOverallLimit(minutes) }
    fun addBonus(minutes: Int) = write { repo.addBonus(minutes) }
    fun setLockoutConfig(durationMinutes: Int, mode: LockoutMode) = write { repo.setLockoutConfig(durationMinutes, mode) }
    fun unlockNow() = write { repo.unlockNow() }
    fun allowAllDay() = write { repo.setAllowAllDay(clock.today().toString()) }
    fun disallowAllDay() = write { repo.setAllowAllDay(null) }
    fun lockInstantly() = write { repo.setInstantLock(true) }
    fun unlockInstantly() = write { repo.setInstantLock(false) }

    fun selectInstantLock() = write {
        repo.setAllowAllDay(null)
        repo.setInstantLock(true)
    }
    fun selectAllowAllDay() = write {
        repo.setInstantLock(false)
        repo.setAllowAllDay(clock.today().toString())
    }
    fun selectDefaultLimits() = write {
        repo.setInstantLock(false)
        repo.setAllowAllDay(null)
    }

    /**
     * Toggles "keep allowing every day" while in Allow mode. Always
     * (re)stamps today's date too, so switching this on/off can't
     * accidentally drop out of Allow mode.
     */
    fun setAllowAllDayIndefinite(indefinite: Boolean) = write {
        repo.setAllowAllDay(clock.today().toString(), indefinite)
    }

    private fun write(block: suspend () -> Unit) {
        viewModelScope.launch {
            runCatching { block() }
                .onFailure { _writeError.value = it.toErrorRes() }
        }
    }
}
