package expo.modules.securehttptransport

import android.util.Base64
import java.io.File
import java.io.RandomAccessFile
import java.io.IOException
import java.nio.file.LinkOption
import java.nio.file.attribute.BasicFileAttributes
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap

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
    val fileKey: Any?,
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
    if (canonical.parentFile != root || canonical.name != fileName ||
      !canonical.isFile || Files.isSymbolicLink(canonical.toPath())) {
      throw IOException("Local resource path is not a managed regular file.")
    }
    val attributes = Files.readAttributes(
      canonical.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS
    )
    if (!attributes.isRegularFile || attributes.size() != expectedByteCount) {
      throw IOException("Local resource identity changed during grant creation.")
    }

    val current = now()
    require(current >= 0 && current <= Long.MAX_VALUE - requestedTtlMs) {
      "Current time is invalid."
    }
    val token = tokenFactory()
    require(TOKEN.matches(token) && !grants.containsKey(token)) {
      "Could not create a unique resource access token."
    }
    val expiry = current + requestedTtlMs
    grants[token] = Grant(
      localResourceId, normalizedExtension, contentType, expectedByteCount,
      expectedSha256, expiry, canonical, attributes.fileKey(), attributes.lastModifiedTime().toMillis()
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

    val attributes = try {
      Files.readAttributes(
        grant.file.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS
      )
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource is no longer available.")
    }
    val canonical = grant.file.canonicalFile
    if (canonical != grant.file || canonical.parentFile != resourceDirectory.canonicalFile ||
      !attributes.isRegularFile || Files.isSymbolicLink(grant.file.toPath()) ||
      attributes.size() != grant.byteCount ||
      attributes.lastModifiedTime().toMillis() != grant.lastModified ||
      (grant.fileKey != null && attributes.fileKey() != grant.fileKey)) {
      grants.remove(token)
      throw IOException("Granted resource identity changed.")
    }

    val count = minOf(maxBytes.toLong(), grant.byteCount - offset).toInt()
    val bytes = ByteArray(count)
    try {
      RandomAccessFile(grant.file, "r").use { input ->
        input.seek(offset)
        input.readFully(bytes)
      }
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Could not read the verified resource chunk.")
    }
    // Recheck identity after I/O to fail closed if the private file was replaced.
    val after = try {
      Files.readAttributes(
        grant.file.toPath(), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS
      )
    } catch (_: Exception) {
      grants.remove(token)
      throw IOException("Granted resource changed during read.")
    }
    if (!after.isRegularFile || after.size() != grant.byteCount ||
      after.lastModifiedTime().toMillis() != grant.lastModified ||
      (grant.fileKey != null && after.fileKey() != grant.fileKey)) {
      grants.remove(token)
      throw IOException("Granted resource changed during read.")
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

  private companion object {
    const val MIN_TTL_MS = 5_000L
    const val MAX_TTL_MS = 5 * 60 * 1000L
    const val MAX_CHUNK_BYTES = 64 * 1024
    val TOKEN = Regex("^[A-Za-z0-9_-]{43}$")
    val random = SecureRandom()

    fun generateToken(): String {
      val bytes = ByteArray(32)
      random.nextBytes(bytes)
      return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }
  }
}
