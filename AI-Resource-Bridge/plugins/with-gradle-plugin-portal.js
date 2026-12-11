const { withSettingsGradle } = require("@expo/config-plugins");

/**
 * React Native's Gradle settings plugin resolves Foojay through the Gradle
 * Plugin Portal. Keep that repository explicitly available in generated
 * Android settings rather than relying on Maven Central or Google.
 */
module.exports = function withGradlePluginPortal(config) {
  return withSettingsGradle(config, (modConfig) => {
    const source = modConfig.modResults.contents;
    const pluginManagement = /pluginManagement\s*\{[\s\S]*?repositories\s*\{/m;

    if (!pluginManagement.test(source)) {
      throw new Error("Unable to locate pluginManagement.repositories in Android settings.gradle.");
    }

    if (/pluginManagement\s*\{[\s\S]*?repositories\s*\{[\s\S]*?gradlePluginPortal\s*\(/m.test(source)) {
      return modConfig;
    }

    modConfig.modResults.contents = source.replace(
      pluginManagement,
      (block) => `${block}\n        gradlePluginPortal()`
    );
    return modConfig;
  });
};
