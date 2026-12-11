package expo.modules.securehttptransport

import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.Locale

/**
 * Promotes a verified staging file into app-private permanent storage.
 *
 * The default rename uses android.system.Os.rename, which is atomic on the
 * same filesystem and fails (for example with EXDEV) rather than silently
 * copying across volumes. The caller must keep the database row COMMITTING
 * until this method returns and then mark it AVAILABLE in a separate
 * recoverable SQLite transaction.
 */
internal class SecureResourceStorage(
  private val stagingDirectory: File,
  private val resourceDirectory: File,
  private val renameFile: (File, File) -> Unit = { source, destination ->
    Os.rename(source.absolutePath, destination.absolutePath)
  },
  private val syncDirectory: (File) -> Unit = { directory ->
    val descriptor = Os.open(directory.absolutePath, OsConstants.O_RDONLY, 0)
    try {
      Os.fsync(descriptor)
    } finally {
      Os.close(descriptor)
    }
  }
) {
  fun promote(
    tempFileToken: String,
    localResourceId: String,
    extension: String,
    declaredMimeType: String,
    expectedByteCount: Long,
    maxBytes: Long,
    expectedSha256: String
  ): Map<String, Any> {
    require(TEMP_TOKEN.matches(tempFileToken)) { "Temporary file token is invalid." }
    require(RESOURCE_ID.matches(localResourceId)) { "Local resource ID is invalid." }
    val normalizedExtension = extension.trim().lowercase(Locale.ROOT).removePrefix(".")
    require(normalizedExtension in EXTENSIONS) { "Resource extension is not supported." }
    require(expectedByteCount in 1..MAX_DOWNLOAD_BYTES && maxBytes in 1..MAX_DOWNLOAD_BYTES &&
      expectedByteCount <= maxBytes) { "Expected resource size is invalid." }
    require(SHA256.matches(expectedSha256)) { "Expected SHA-256 digest is invalid." }
    require(declaredMimeType.length <= 128 && declaredMimeType.isNotBlank()) {
      "Declared media type is invalid."
    }

    val stagingRoot = stagingDirectory.canonicalFile
    if (stagingRoot.exists() && !stagingRoot.isDirectory) {
      throw IOException("Managed staging location is not a directory.")
    }
    val source = File(stagingRoot, tempFileToken)
    val canonicalSource = source.canonicalFile
    if (canonicalSource.parentFile != stagingRoot || canonicalSource.name != tempFileToken) {
      throw IOException("Temporary file is outside the managed staging directory.")
    }

    if (!resourceDirectory.exists() && !resourceDirectory.mkdirs()) {
      throw IOException("Could not create the permanent resource directory.")
    }
    val resourceRoot = resourceDirectory.canonicalFile
    if (!resourceRoot.isDirectory) throw IOException("Permanent resource location is invalid.")

    val fileName = "$localResourceId.$normalizedExtension"
    val destination = File(resourceRoot, fileName)
    if (destination.canonicalFile.parentFile != resourceRoot) {
      throw IOException("Permanent resource destination is unsafe.")
    }

    // Recovery is idempotent after a process death between rename and the
    // SQLite AVAILABLE transaction. Reuse only the exact expected file,
    // after rechecking signature, byte count, and digest.
    if (destination.exists()) {
      if (canonicalSource.exists()) {
        throw IOException("Both staging and final resource files exist; refusing ambiguous recovery.")
      }
      if (!destination.isFile || destination.length() != expectedByteCount ||
        destination.length() > maxBytes) {
        throw IOException("Existing committed resource does not match the expected size.")
      }
      val validatedFormat = DownloadFileValidator.validate(
        destination, normalizedExtension, declaredMimeType
      )
      val actualSha256 = sha256(destination)
      if (actualSha256 != expectedSha256) {
        throw IOException("Existing committed resource digest does not match.")
      }
      syncDirectory(resourceRoot)
      return promotionResult(localResourceId, fileName, expectedByteCount, actualSha256, validatedFormat)
    }

    if (!stagingRoot.isDirectory || !canonicalSource.isFile) {
      throw IOException("Temporary file is missing and no committed resource exists.")
    }
    if (canonicalSource.length() != expectedByteCount || canonicalSource.length() > maxBytes) {
      throw IOException("Temporary file size does not match the verified download.");
    }

    val validatedFormat = try {
      DownloadFileValidator.validate(canonicalSource, normalizedExtension, declaredMimeType)
    } catch (error: Exception) {
      canonicalSource.delete()
      throw error
    }

    val actualSha256 = sha256(canonicalSource)
    if (actualSha256 != expectedSha256) {
      canonicalSource.delete()
      throw IOException("Temporary file digest does not match the verified download.")
    }

    // Reserve the final name first to prevent accidental overwrite by a
    // concurrent promotion. The subsequent rename replaces only this empty
    // app-created placeholder.
    if (!destination.createNewFile()) {
      throw IOException("Could not reserve the permanent resource destination.")
    }

    var moved = false
    try {
      renameFile(canonicalSource, destination)
      moved = true
      if (canonicalSource.exists() || !destination.isFile ||
        destination.length() != expectedByteCount) {
        throw IOException("Atomic resource promotion did not complete as expected.")
      }
      syncDirectory(stagingRoot)
      syncDirectory(resourceRoot)
    } catch (error: Exception) {
      if (!moved && destination.exists()) destination.delete()
      throw error
    }

    return promotionResult(localResourceId, fileName, expectedByteCount, actualSha256, validatedFormat)
  }




  /**
   * Deletes only the exact committed resource whose metadata still matches
   * SQLite. Missing files are idempotent success; mismatches are never deleted.
   */
  fun deleteCommittedResource(
    localResourceId: String,
    extension: String,
    declaredMimeType: String,
    expectedByteCount: Long,
    expectedSha256: String
  ): Map<String, Any> {
    require(RESOURCE_ID.matches(localResourceId)) { "Resource ID is invalid." }
    val normalizedExtension = extension.trim().lowercase(Locale.ROOT).removePrefix(".")
    require(normalizedExtension in EXTENSIONS) { "Resource extension is not supported." }
    require(expectedByteCount in 1..MAX_DOWNLOAD_BYTES) { "Expected resource size is invalid." }
    require(SHA256.matches(expectedSha256)) { "Expected SHA-256 digest is invalid." }
    require(declaredMimeType.isNotBlank() && declaredMimeType.length <= 128) {
      "Declared media type is invalid."
    }

    if (!resourceDirectory.exists()) {
      return mapOf("state" to "DELETED", "localResourceId" to localResourceId)
    }
    val root = resourceDirectory.canonicalFile
    if (!root.isDirectory) throw IOException("Permanent resource location is invalid.")
    val fileName = "$localResourceId.$normalizedExtension"
    val file = File(root, fileName)
    val canonical = file.canonicalFile
    if (canonical.parentFile != root || canonical.name != fileName) {
      return mapOf("state" to "IDENTITY_MISMATCH", "localResourceId" to localResourceId)
    }
    if (!canonical.exists()) {
      return mapOf("state" to "DELETED", "localResourceId" to localResourceId)
    }
    if (!canonical.isFile || canonical.length() != expectedByteCount ||
      canonical.length() > MAX_DOWNLOAD_BYTES) {
      return mapOf("state" to "IDENTITY_MISMATCH", "localResourceId" to localResourceId)
    }
    val validated = try {
      DownloadFileValidator.validate(canonical, normalizedExtension, declaredMimeType)
    } catch (_: Exception) {
      return mapOf("state" to "IDENTITY_MISMATCH", "localResourceId" to localResourceId)
    }
    if (validated.extension != normalizedExtension || sha256(canonical) != expectedSha256) {
      return mapOf("state" to "IDENTITY_MISMATCH", "localResourceId" to localResourceId)
    }
    if (!canonical.delete()) throw IOException("Could not delete the verified local resource.")
    syncDirectory(root)
    return mapOf("state" to "DELETED", "localResourceId" to localResourceId)
  }

  fun verifyCommittedResource(
    localResourceId: String,
    extension: String,
    declaredMimeType: String,
    expectedByteCount: Long,
    expectedSha256: String
  ): Map<String, Any> {
    require(RESOURCE_ID.matches(localResourceId)) { "Local resource ID is invalid." }
    val normalizedExtension = extension.trim().lowercase(Locale.ROOT).removePrefix(".")
    require(normalizedExtension in EXTENSIONS) { "Resource extension is not supported." }
    require(expectedByteCount in 1..MAX_DOWNLOAD_BYTES) { "Expected resource size is invalid." }
    require(SHA256.matches(expectedSha256)) { "Expected SHA-256 digest is invalid." }
    require(declaredMimeType.isNotBlank() && declaredMimeType.length <= 128) {
      "Declared media type is invalid."
    }

    val resourceRoot = resourceDirectory.canonicalFile
    if (!resourceRoot.exists() || !resourceRoot.isDirectory) {
      return mapOf("state" to "MISSING", "localResourceId" to localResourceId)
    }
    val fileName = "$localResourceId.$normalizedExtension"
    val file = File(resourceRoot, fileName)
    val canonicalFile = file.canonicalFile
    if (canonicalFile.parentFile != resourceRoot || canonicalFile.name != fileName) {
      return mapOf("state" to "QUARANTINED", "localResourceId" to localResourceId)
    }
    if (!canonicalFile.exists()) {
      return mapOf("state" to "MISSING", "localResourceId" to localResourceId)
    }
    if (!canonicalFile.isFile || canonicalFile.length() != expectedByteCount ||
      canonicalFile.length() > MAX_DOWNLOAD_BYTES) {
      return mapOf("state" to "QUARANTINED", "localResourceId" to localResourceId)
    }

    val validated = try {
      DownloadFileValidator.validate(canonicalFile, normalizedExtension, declaredMimeType)
    } catch (_: Exception) {
      return mapOf("state" to "QUARANTINED", "localResourceId" to localResourceId)
    }
    val actualSha256 = try {
      sha256(canonicalFile)
    } catch (_: Exception) {
      return mapOf("state" to "QUARANTINED", "localResourceId" to localResourceId)
    }
    if (actualSha256 != expectedSha256) {
      return mapOf("state" to "QUARANTINED", "localResourceId" to localResourceId)
    }

    return mapOf(
      "state" to "AVAILABLE",
      "localResourceId" to localResourceId,
      "relativePath" to "resources/$fileName",
      "byteCount" to expectedByteCount,
      "sha256" to actualSha256,
      "validatedExtension" to validated.extension,
      "contentType" to validated.mimeType
    )
  }

  private fun promotionResult(
    localResourceId: String,
    fileName: String,
    byteCount: Long,
    digest: String,
    validatedFormat: DownloadFileValidator.ValidatedFormat
  ): Map<String, Any> = mapOf(
    "localResourceId" to localResourceId,
    "relativePath" to "resources/$fileName",
    "byteCount" to byteCount,
    "sha256" to digest,
    "validatedExtension" to validatedFormat.extension,
    "contentType" to validatedFormat.mimeType
  )

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val buffer = ByteArray(BUFFER_SIZE)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        if (read > 0) digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { byte ->
      "%02x".format(Locale.ROOT, byte.toInt() and 0xff)
    }
  }

  private companion object {
    const val BUFFER_SIZE = 16 * 1024
    const val MAX_DOWNLOAD_BYTES = 50L * 1024 * 1024
    val EXTENSIONS = setOf("glb", "png", "jpg", "jpeg")
    val TEMP_TOKEN = Regex("^resource-[A-Za-z0-9_-]{3,80}\\.part$")
    val RESOURCE_ID = Regex("^local-[A-Za-z0-9_-]{16,64}$")
    val SHA256 = Regex("^[a-f0-9]{64}$")
  }
}
