const { withSettingsGradle } = require("@expo/config-plugins");

function withPluginPortal(source) {
  if (typeof source !== "string") {
    throw new TypeError("Android settings.gradle contents must be a string.");
  }

  const pluginManagementIndex = source.indexOf("pluginManagement");
  if (pluginManagementIndex === -1) {
    return [
      "pluginManagement {",
      "    repositories {",
      "        gradlePluginPortal()",
      "        google()",
      "        mavenCentral()",
      "    }",
      "}",
      "",
      source
    ].join("\n");
  }

  const openingBrace = source.indexOf("{", pluginManagementIndex);
  if (openingBrace === -1) {
    throw new Error("Malformed pluginManagement block in Android settings.gradle.");
  }

  const afterOpening = source.slice(openingBrace + 1);
  const repositoriesMatch = /repositories\\s*\\{/.exec(afterOpening);
  if (!repositoriesMatch) {
    const repositoriesBlock = "\\n    repositories {\\n        gradlePluginPortal()\\n        google()\\n        mavenCentral()\\n    }";
    return source.slice(0, openingBrace + 1) + repositoriesBlock + source.slice(openingBrace + 1);
  }

  const repositoriesOpening = openingBrace + 1 + repositoriesMatch.index + repositoriesMatch[0].length;
  const repositoriesTail = source.slice(repositoriesOpening);
  if (/gradlePluginPortal\\s*\\(/.test(repositoriesTail.split("}")[0] ?? "")) {
    return source;
  }

  return source.slice(0, repositoriesOpening) +
    "\\n        gradlePluginPortal()" +
    source.slice(repositoriesOpening);
}

module.exports = function withGradlePluginPortal(config) {
  return withSettingsGradle(config, (modConfig) => {
    modConfig.modResults.contents = withPluginPortal(modConfig.modResults.contents);
    return modConfig;
  });
};

module.exports.withPluginPortal = withPluginPortal;
