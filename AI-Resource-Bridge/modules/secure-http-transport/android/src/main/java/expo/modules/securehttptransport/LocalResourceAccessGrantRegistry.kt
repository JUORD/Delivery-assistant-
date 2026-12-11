package expo.modules.securehttptransport

import android.util.Base64
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.IOException
import java.security.SecureRandom

/**
 * Process-local, short-lived, read-only capabilities for one verified resource.
 * The opaque token is never persisted and every read is bound to the original
 * file identity, metadata, and exact sequential offset.
 */
internal class LocalResourceAccessGrantRegistry(
  private val resourceDirectory: File,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val tokenFactory: () -> String = { generateToken() }
) {
  private data class Grant(
    val localResourceId: String,
    val extension: String,
    val contentType: String,
    val byteCount: Long,
    val sha256: String,
    val expiresAt: Long,
    val file: File,
    val device: Long,
    val inode: Long,
    val lastModified: Long,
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
    val stat = statRegularFile(canonical, root)
    if (stat.st_size != expectedByteCount) {
      throw IOException("Local resource identity changed during grant creation.")
    }

    val token = tokenFactory()
    require(TOKEN.matches(token) && !grants.containsKey(token)) {
      "Could not create a unique resource access token."
    }
    val expiry = current + requestedTtlMs
    grants[token] = Grant(
      localResourceId, normalizedExtension, contentType, expectedByteCount,
      expectedSha256, expiry, canonical, stat.st_dev, stat.st_ino, stat.st_mtime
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

    val stat = try {
      statRegularFile(grant.file, resourceDirectory.canonicalFile)
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource is no longer available.")
    }
    if (stat.st_size != grant.byteCount || stat.st_mtime != grant.lastModified ||
      stat.st_dev != grant.device || stat.st_ino != grant.inode) {
      grants.remove(token)
      throw IOException("Granted resource identity changed.")
    }

    val count = minOf(maxBytes.toLong(), grant.byteCount - offset).toInt()
    val bytes = ByteArray(count)
    val descriptor = try {
      Os.open(grant.file.absolutePath, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Could not safely open the verified resource.")
    }
    try {
      val opened = Os.fstat(descriptor)
      if ((opened.st_mode and OsConstants.S_IFMT) != OsConstants.S_IFREG ||
        opened.st_size != grant.byteCount || opened.st_dev != grant.device ||
        opened.st_ino != grant.inode || opened.st_mtime != grant.lastModified) {
        grants.remove(token)
        throw IOException("Opened resource identity does not match its grant.")
      }
      var copied = 0
      while (copied < count) {
        val read = Os.pread(descriptor, bytes, copied, count - copied, offset + copied)
        if (read <= 0) {
          grants.remove(token)
          throw IOException("Verified resource ended before the requested chunk was read.")
        }
        copied += read
      }
      val afterRead = Os.fstat(descriptor)
      if (afterRead.st_size != grant.byteCount || afterRead.st_dev != grant.device ||
        afterRead.st_ino != grant.inode || afterRead.st_mtime != grant.lastModified) {
        grants.remove(token)
        throw IOException("Opened resource changed during read.")
      }
    } catch (error: Exception) {
      grants.remove(token)
      if (error is IOException) throw error
      throw IOException("Could not read the verified resource chunk.", error)
    } finally {
      Os.close(descriptor)
    }
    // Recheck the managed path too: a replaced path cannot redirect later reads.
    val after = try {
      statRegularFile(grant.file, resourceDirectory.canonicalFile)
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource changed during read.")
    }
    if (after.st_size != grant.byteCount || after.st_mtime != grant.lastModified ||
      after.st_dev != grant.device || after.st_ino != grant.inode) {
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

  private fun statRegularFile(file: File, trustedRoot: File) = try {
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
    stat
  } catch (error: Exception) {
    throw IOException("Resource file identity could not be verified.", error)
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
