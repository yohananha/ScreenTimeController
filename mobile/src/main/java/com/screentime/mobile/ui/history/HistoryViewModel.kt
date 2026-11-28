package com.screentime.mobile.ui.history

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.screentime.shared.auth.FamilyIdProvider
import com.screentime.shared.firestore.FirestoreRepository
import com.screentime.shared.model.UsageSnapshot
import com.screentime.shared.time.TrustedClock
import com.screentime.shared.time.todayFlow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class HistoryViewModel @Inject constructor(
    private val firestore: FirestoreRepository,
    private val familyIdProvider: FamilyIdProvider,
    private val clock: TrustedClock,
) : ViewModel() {

    private val _snapshots = MutableStateFlow<List<UsageSnapshot>>(emptyList())
    val snapshots: StateFlow<List<UsageSnapshot>> = _snapshots.asStateFlow()

    /** Today in the family's zone (the TV's day) — what "Today"/"Yesterday" labels compare against. */
    private val _today = MutableStateFlow(clock.today())
    val today: StateFlow<LocalDate> = _today.asStateFlow()

    init {
        viewModelScope.launch { clock.todayFlow().collect { _today.value = it } }
        viewModelScope.launch {
            combine(familyIdProvider.familyId, _today) { id, day -> id to day }
                .flatMapLatest { (familyId, today) ->
                    if (familyId == null) return@flatMapLatest flowOf(emptyList())
                    val flows = (0..6).map { daysAgo ->
                        firestore.usageFlow(familyId, today.minusDays(daysAgo.toLong()))
                    }
                    combine(flows) { array -> array.sortedByDescending { it.date } }
                }
                .collect { _snapshots.value = it }
        }
    }
}
