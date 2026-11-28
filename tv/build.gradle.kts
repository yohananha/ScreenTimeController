plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    alias(libs.plugins.google.services)
    alias(libs.plugins.crashlytics)
    alias(libs.plugins.kover)
}

android {
    namespace = "com.screentime.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.screentime.tv"
        minSdk = 26
        targetSdk = 35
        versionCode = 30
        versionName = "0.1.31"
    }

    buildTypes {
        debug {
            // Lets en-XA / ar-XB show up as selectable "languages" on a debug
            // build with no translations written yet — used to audit string
            // extraction and RTL layout on the block-overlay states.
            isPseudoLocalesEnabled = true
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            // Use the debug signing config until a release key is provisioned —
            // unsigned releases can't be installed by `adb install`, which
            // makes the minified APK impossible to runtime-verify on a device.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            isReturnDefaultValues = true
        }
    }

    lint {
        // MissingTranslation/ExtraTranslation are ERROR by default already —
        // this pins that intent explicitly against a future change, and adds
        // the checks that catch the most common real translation bug: a
        // values-iw entry with the wrong number or type of %n$s placeholder.
        error += setOf(
            "MissingTranslation",
            "ExtraTranslation",
            "StringFormatInvalid",
            "StringFormatMatches",
            "StringFormatCount",
            "ImpliedQuantity",
            "PluralsCandidate",
        )
        abortOnError = true
    }

    packaging {
        // JUnit 5 jars pulled in transitively for androidTest each ship their
        // own META-INF/*.md (LICENSE.md, LICENSE-notice.md, ...), which
        // collide when AGP merges resources into the test APK.
        resources {
            excludes += "META-INF/*.md"
        }
    }
}

// Coverage for CI: the debug variant only. The root build merges this "ci"
// variant from every module (see :koverVerifyCi in the root build file).
kover {
    currentProject {
        createVariant("ci") {
            add("debug")
        }
    }
}

dependencies {
    implementation(project(":shared"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.activity.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.tv.foundation)
    implementation(libs.androidx.tv.material)
    implementation(libs.androidx.compose.material.icons.extended)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.hilt.android)
    implementation(libs.hilt.navigation.compose)
    ksp(libs.hilt.compiler)
    implementation(libs.hilt.work)
    ksp(libs.hilt.work.compiler)

    implementation(libs.room.runtime)

    implementation(libs.workmanager.runtime)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.firebase.crashlytics)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.junit)
    testImplementation(libs.truth)
    testImplementation(libs.turbine)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.androidx.arch.core.testing)
    testImplementation(libs.androidx.work.testing)
    testImplementation(libs.mockk)
    testImplementation(libs.mockito.core)
    testImplementation(libs.mockito.kotlin)
    testImplementation(libs.hilt.android.testing)
    kspTest(libs.hilt.compiler)

    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.room.testing)
    androidTestImplementation(libs.truth)
    androidTestImplementation(libs.mockk.android)
    debugImplementation(libs.compose.ui.test.manifest)
}
