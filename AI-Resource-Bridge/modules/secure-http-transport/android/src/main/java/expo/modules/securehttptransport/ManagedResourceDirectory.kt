package expo.modules.securehttptransport

import java.io.File
import java.io.IOException

/**
 * Resolves the app-owned resource directory without accepting symlinked
 * managed-directory components. filesDir is the trusted Android boundary.
 */
internal object ManagedResourceDirectory {
  fun resolve(filesDirectory: File): File {
    val trustedRoot = filesDirectory.canonicalFile
    if (!trustedRoot.isDirectory) {
      throw IOException("Android private file storage is not a directory.")
    }

    val appDirectory = File(trustedRoot, "delivery-assistant")
    ensureDirectManagedDirectory(appDirectory, trustedRoot, "Application storage")

    val canonicalAppDirectory = appDirectory.canonicalFile
    val resourceDirectory = File(canonicalAppDirectory, "resources")
    ensureDirectManagedDirectory(resourceDirectory, canonicalAppDirectory, "Resource storage")

    val canonicalResourceDirectory = resourceDirectory.canonicalFile
    if (canonicalResourceDirectory.parentFile != canonicalAppDirectory ||
      canonicalResourceDirectory.name != "resources") {
      throw IOException("Permanent resource location is outside managed storage.")
    }
    return canonicalResourceDirectory
  }

  private fun ensureDirectManagedDirectory(directory: File, trustedParent: File, label: String) {
    if (directory.exists()) {
      val canonical = directory.canonicalFile
      if (canonical.parentFile != trustedParent || canonical.name != directory.name ||
        !canonical.isDirectory) {
        throw IOException("$label directory is not a trusted direct child.")
      }
      return
    }
    if (!directory.mkdir() && !directory.isDirectory) {
      throw IOException("Could not create $label directory.")
    }
    val canonical = directory.canonicalFile
    if (canonical.parentFile != trustedParent || canonical.name != directory.name ||
      !canonical.isDirectory) {
      throw IOException("$label directory is not a trusted direct child.")
    }
  }
}
