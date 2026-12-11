# Gradle Plugin Repository Configuration

## Problem

The Android build failed while evaluating React Native's Gradle plugin settings because Gradle could not resolve `org.gradle.toolchains.foojay-resolver-convention:1.0.0`. The build log showed only Maven Central and Google in the plugin repository search list; the Gradle Plugin Portal was absent.

JavaScript, TypeScript, Expo Doctor, and Expo prebuild passed. This failure occurred during Gradle plugin resolution, before the native module compilation phase.

## Fix

The local Expo config plugin `plugins/with-gradle-plugin-portal.js` uses `withSettingsGradle` to add `gradlePluginPortal()` to the generated Android `pluginManagement.repositories` block. It is idempotent and fails loudly if the expected block is absent, rather than silently generating an Android project with an uncorrected repository configuration.

Because it runs during Expo prebuild, the correction applies to locally generated Android projects as well as CI.

## Validation

A smoke test checks that the config plugin is registered in `app.json` and that the plugin explicitly targets `pluginManagement.repositories`. The full CI Android build must still pass before this fix is considered verified.
