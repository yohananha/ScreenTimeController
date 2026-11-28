plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.hilt) apply false
    alias(libs.plugins.google.services) apply false
    alias(libs.plugins.crashlytics) apply false
    alias(libs.plugins.kover) apply true
}

// Aggregate coverage across all Android modules and enforce a line-coverage
// floor on every PR (`./gradlew :koverVerifyCi`, run by CI).
dependencies {
    kover(project(":mobile"))
    kover(project(":tv"))
    kover(project(":shared"))
}

kover {
    // "ci" = each module's debug variant, merged (every module declares a
    // matching "ci" variant). CI runs :koverXmlReportCi / :koverVerifyCi.
    // The default (total) reports also compile the release variant, which
    // needs a real OAuth client id from google-services.json and fails
    // against the CI stub — that's why the gate used to be off in CI.
    currentProject {
        createVariant("ci") {}
    }
    reports {
        verify {
            rule {
                // Ratchet, not a target: merged line coverage was 22.8% on
                // 2026-11-28 (mobile/, being removed, is ~2%). The floor stops
                // it silently dropping; raise it as coverage grows, keeping a
                // couple of points of headroom. See TESTING.md.
                minBound(20)
            }
        }
        filters {
            excludes {
                // Generated / non-logic code is excluded from the coverage gate.
                classes(
                    "*_HiltModules*",
                    "*_Factory",
                    "*_Factory\$*",
                    "*_Provide*Factory*",
                    "*Hilt_*",
                    "hilt_aggregated_deps.*",
                    "dagger.hilt.*",
                    "*ComposableSingletons*",
                    "*\$\$serializer",
                    "*Test*",
                    "*.databinding.*",
                    "*.BuildConfig",
                )
                annotatedBy("dagger.Module", "androidx.compose.runtime.Composable")
            }
        }
    }
}
