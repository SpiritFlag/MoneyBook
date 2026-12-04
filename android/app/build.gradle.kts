plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val moneyBookBaseUrl = providers.gradleProperty("moneyBookBaseUrl")
    .orElse(providers.environmentVariable("MONEYBOOK_BASE_URL")).orElse("")
val moneyBookClerkKey = providers.gradleProperty("moneyBookClerkPublishableKey")
    .orElse(providers.environmentVariable("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY")).orElse("")

fun quotedConfig(value: String): String = "\"" + value.trim()
    .replace("\\", "\\\\")
    .replace("\"", "\\\"") + "\""

android {
    namespace = "work.spiritflag.moneybook"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "work.spiritflag.moneybook"
        minSdk = 26
        targetSdk = 36
        versionCode = 2
        versionName = "0.2.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "MONEYBOOK_BASE_URL", quotedConfig(moneyBookBaseUrl.get()))
        buildConfigField("String", "CLERK_PUBLISHABLE_KEY", quotedConfig(moneyBookClerkKey.get()))
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.11.01"))
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.clerk:clerk-android-api:1.2.1")
    implementation("androidx.webkit:webkit:1.15.0")
    implementation("com.squareup.okhttp3:okhttp:5.4.0")

    androidTestImplementation(platform("androidx.compose:compose-bom:2026.11.01"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test:core:1.7.0")
}
