package expo.modules.securehttptransport

import android.util.Base64
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.IOException
import java.security.SecureRandom

internal data class ResourceFileIdentity(
  val device: Long,
  val inode: Long,
  val size: Long,
  val modifiedSeconds: Long
)

/**
 * Process-local, short-lived, read-only capabilities for one verified resource.
 * Tokens are never persisted. Reads are sequential, bounded, and pinned to the
 * original managed file identity through an O_NOFOLLOW file descriptor.
 */
internal class LocalResourceAccessGrantRegistry(
  private val resourceDirectory: File,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val tokenFactory: () -> String = { generateToken() },
  private val inspectFile: (File, File) -> ResourceFileIdentity = ::inspectManagedResourceFile,
  private val readFileChunk: (File, ResourceFileIdentity, Long, Int) -> ByteArray = ::readManagedResourceChunk
) {
  private data class Grant(
    val localResourceId: String,
    val extension: String,
    val contentType: String,
    val byteCount: Long,
    val sha256: String,
    val expiresAt: Long,
    val file: File,
    val identity: ResourceFileIdentity,
    var nextOffset: Long = 0
  )

  private val lock = Any()
  private val grants = mutableMapOf<String, Grant>()

  fun create(
    localResourceId: String,
    extension: String,
    contentType: String,
    expectedByteCount: Long,
    expectedSha256: String,
    requestedTtlMs: Long
  ): Map<String, Any> = synchronized(lock) {
    require(requestedTtlMs in MIN_TTL_MS..MAX_TTL_MS) { "Requested access lifetime is invalid." }
    val current = now()
    require(current >= 0 && current <= Long.MAX_VALUE - requestedTtlMs) {
      "Current time is invalid."
    }
    grants.entries.removeAll { it.value.expiresAt <= current }
    require(grants.size < MAX_ACTIVE_GRANTS) { "Too many active resource access grants." }

    val verified = SecureResourceStorage(
      File(resourceDirectory, ".staging-unused"),
      resourceDirectory
    ).verifyCommittedResource(
      localResourceId, extension, contentType, expectedByteCount, expectedSha256
    )
    if (verified["state"] != "AVAILABLE") {
      throw IOException("Verified local resource is unavailable.")
    }

    val normalizedExtension = extension.trim().lowercase().removePrefix(".")
    val fileName = "$localResourceId.$normalizedExtension"
    val root = resourceDirectory.canonicalFile
    val file = File(root, fileName)
    val canonical = file.canonicalFile
    val identity = inspectManagedFile(canonical, root)
    if (identity.size != expectedByteCount) {
      throw IOException("Local resource identity changed during grant creation.")
    }

    val token = tokenFactory()
    require(TOKEN.matches(token) && !grants.containsKey(token)) {
      "Could not create a unique resource access token."
    }
    val expiry = current + requestedTtlMs
    grants[token] = Grant(
      localResourceId, normalizedExtension, contentType, expectedByteCount,
      expectedSha256, expiry, canonical, identity
    )
    mapOf("accessToken" to token, "expiresAt" to expiry)
  }

  fun read(token: String, offset: Long, maxBytes: Int): Map<String, Any> = synchronized(lock) {
    require(TOKEN.matches(token)) { "Resource access token is invalid." }
    require(offset >= 0) { "Resource read offset is invalid." }
    require(maxBytes in 1..MAX_CHUNK_BYTES) { "Resource chunk size is invalid." }
    val grant = grants[token] ?: throw IOException("Resource access grant is unknown or revoked.")
    val current = now()
    if (current < 0 || current >= grant.expiresAt) {
      grants.remove(token)
      throw IOException("Resource access grant has expired.")
    }
    if (offset != grant.nextOffset || offset > grant.byteCount) {
      throw IOException("Resource chunks must be read sequentially.")
    }
    if (offset == grant.byteCount) {
      grants.remove(token)
      return@synchronized mapOf(
        "offset" to offset, "byteCount" to 0, "dataBase64" to "", "eof" to true
      )
    }

    val before = try {
      inspectManagedFile(grant.file, resourceDirectory.canonicalFile)
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource is no longer available.")
    }
    if (before != grant.identity || before.size != grant.byteCount) {
      grants.remove(token)
      throw IOException("Granted resource identity changed.")
    }

    val count = minOf(maxBytes.toLong(), grant.byteCount - offset).toInt()
    val bytes = try {
      readFileChunk(grant.file, grant.identity, offset, count)
    } catch (error: Exception) {
      grants.remove(token)
      if (error is IOException) throw error
      throw IOException("Could not read the verified resource chunk.", error)
    }
    if (bytes.size != count) {
      grants.remove(token)
      throw IOException("Verified resource chunk length is invalid.")
    }

    val after = try {
      inspectManagedFile(grant.file, resourceDirectory.canonicalFile)
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource changed during read.")
    }
    if (after != grant.identity || after.size != grant.byteCount) {
      grants.remove(token)
      throw IOException("Granted resource changed during read.")
    }
    if (now() < 0 || now() >= grant.expiresAt) {
      grants.remove(token)
      throw IOException("Resource access grant expired during read.")
    }

    grant.nextOffset += count
    val eof = grant.nextOffset == grant.byteCount
    if (eof) grants.remove(token)
    mapOf(
      "offset" to offset,
      "byteCount" to count,
      "dataBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP),
      "eof" to eof
    )
  }

  fun revoke(token: String): Boolean = synchronized(lock) {
    if (!TOKEN.matches(token)) return@synchronized false
    grants.remove(token) != null
  }

  fun revokeAll(): Int = synchronized(lock) {
    val count = grants.size
    grants.clear()
    count
  }

  internal fun activeGrantCount(): Int = synchronized(lock) { grants.size }

  private fun inspectManagedFile(file: File, trustedRoot: File): ResourceFileIdentity {
    val canonical = file.canonicalFile
    if (canonical.parentFile != trustedRoot || canonical.name != file.name) {
      throw IOException("Resource path is outside managed storage.")
    }
    return inspectFile(canonical, trustedRoot)
  }

  private companion object {
    const val MIN_TTL_MS = 5_000L
    const val MAX_TTL_MS = 5 * 60 * 1000L
    const val MAX_CHUNK_BYTES = 64 * 1024
    const val MAX_ACTIVE_GRANTS = 128
    val TOKEN = Regex("^[A-Za-z0-9_-]{43}$")
    val random = SecureRandom()

    fun generateToken(): String {
      val bytes = ByteArray(32)
      random.nextBytes(bytes)
      return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }
  }
}

private fun inspectManagedResourceFile(file: File, trustedRoot: File): ResourceFileIdentity {
  val canonical = file.canonicalFile
  if (canonical.parentFile != trustedRoot || canonical.name != file.name) {
    throw IOException("Resource path is outside managed storage.")
  }
  val linkStat = Os.lstat(file.absolutePath)
  if ((linkStat.st_mode and OsConstants.S_IFMT) == OsConstants.S_IFLNK) {
    throw IOException("Symbolic links are not valid resource files.")
  }
  val stat = Os.stat(file.absolutePath)
  if ((stat.st_mode and OsConstants.S_IFMT) != OsConstants.S_IFREG) {
    throw IOException("Resource is not a regular file.")
  }
  return ResourceFileIdentity(stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime)
}

private fun readManagedResourceChunk(
  file: File,
  expected: ResourceFileIdentity,
  offset: Long,
  count: Int
): ByteArray {
  val descriptor = try {
    Os.open(file.absolutePath, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
  } catch (error: Exception) {
    throw IOException("Could not safely open the verified resource.", error)
  }
  try {
    val opened = Os.fstat(descriptor)
    val openedIdentity = ResourceFileIdentity(
      opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime
    )
    if ((opened.st_mode and OsConstants.S_IFMT) != OsConstants.S_IFREG ||
      openedIdentity != expected) {
      throw IOException("Opened resource identity does not match its grant.")
    }

    val bytes = ByteArray(count)
    var copied = 0
    while (copied < count) {
      val read = Os.pread(descriptor, bytes, copied, count - copied, offset + copied)
      if (read <= 0) {
        throw IOException("Verified resource ended before the requested chunk was read.")
      }
      copied += read
    }
    val after = Os.fstat(descriptor)
    val afterIdentity = ResourceFileIdentity(
      after.st_dev, after.st_ino, after.st_size, after.st_mtime
    )
    if (afterIdentity != expected) {
      throw IOException("Opened resource changed during read.")
    }
    return bytes
  } finally {
    Os.close(descriptor)
  }
}
