package com.screentime.shared.limits

import com.screentime.shared.model.Limits
import kotlinx.coroutines.flow.Flow

/**
 * Source of truth for [Limits]. The TV binds [FirestoreLimitsProvider] (live
 * Firestore snapshot).
 */
interface LimitsProvider {
    fun limits(): Flow<Limits>
}

