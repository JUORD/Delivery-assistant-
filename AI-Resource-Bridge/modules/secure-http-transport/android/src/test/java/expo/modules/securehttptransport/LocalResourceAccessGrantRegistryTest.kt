package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

class LocalResourceAccessGrantRegistryTest {
  private val pngBytes = byteArrayOf(
    0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
  )
  private val resourceId = "local-abcdefghijklmnop"
  private val token = "A".repeat(43)

  private fun digest(bytes: ByteArray) =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
      "%02x".format(it.toInt() and 0xff)
    }

  private data class Harness(
    val registry: LocalResourceAccessGrantRegistry,
    val resources: File,
    val setTime: (Long) -> Unit
  )

  private fun harness(): Harness {
    val root = Files.createTempDirectory("resource-access-grants").toFile()
    val resources = File(root, "resources").apply { mkdirs() }
    val staging = File(root, "staging").apply { mkdirs() }
    val temp = File(staging, "resource-abc123.part").apply { writeBytes(pngBytes) }
    SecureResourceStorage(staging, resources, { source, destination ->
      Files.move(source.toPath(), destination.toPath(),
        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    }, {}).promote(
      temp.name, resourceId, "png", "image/png",
      pngBytes.size.toLong(), 1024, digest(pngBytes)
    )
    var time = 100_000L
    val registry = LocalResourceAccessGrantRegistry(
      resources,
      { time },
      { token },
      { file, root ->
        val canonical = file.canonicalFile
        if (canonical.parentFile != root.canonicalFile || !canonical.isFile) {
          throw IOException("Not a managed regular test file.")
        }
        val attributes = Files.readAttributes(
          canonical.toPath(), java.nio.file.attribute.BasicFileAttributes::class.java,
          java.nio.file.LinkOption.NOFOLLOW_LINKS
        )
        ResourceFileIdentity(
          0L,
          attributes.fileKey()?.toString()?.hashCode()?.toLong() ?: canonical.lastModified(),
          attributes.size(),
          attributes.lastModifiedTime().toMillis()
        )
      },
      { file, expected, offset, count ->
        val bytes = ByteArray(count)
        java.io.RandomAccessFile(file, "r").use { input ->
          input.seek(offset)
          input.readFully(bytes)
        }
        bytes
      }
    )
    return Harness(registry, resources) { time = it }
  }

  private fun create(registry: LocalResourceAccessGrantRegistry) =
    registry.create(resourceId, "png", "image/png", pngBytes.size.toLong(), digest(pngBytes), 60_000)

  @Test
  fun createsCryptographicallyShapedShortLivedReadOnlyGrant() {
    val h = harness()
    val result = create(h.registry)
    assertEquals(token, result["accessToken"])
    assertEquals(160_000L, result["expiresAt"])
    assertEquals(1, h.registry.activeGrantCount())
  }

  @Test
  fun readsOnlySequentialBoundedChunksAndRevokesAtEof() {
    val h = harness()
    create(h.registry)
    val first = h.registry.read(token, 0, 10)
    assertEquals(10, first["byteCount"])
    assertEquals(false, first["eof"])
    assertEquals(0L, first["offset"])
    val second = h.registry.read(token, 10, 64 * 1024)
    assertEquals((pngBytes.size - 10), second["byteCount"])
    assertEquals(true, second["eof"])
    assertEquals(0, h.registry.activeGrantCount())
    assertThrows(IOException::class.java) { h.registry.read(token, 0, 1) }
  }

  @Test
  fun rejectsOutOfOrderAndOversizedReadsWithoutAdvancingGrant() {
    val h = harness()
    create(h.registry)
    assertThrows(IOException::class.java) { h.registry.read(token, 1, 1) }
    assertThrows(IllegalArgumentException::class.java) { h.registry.read(token, 0, 64 * 1024 + 1) }
    assertEquals(1, h.registry.activeGrantCount())
    assertEquals(0L, h.registry.read(token, 0, 1)["offset"])
  }

  @Test
  fun expiresAndRevokesGrant() {
    val h = harness()
    create(h.registry)
    h.setTime(160_000)
    assertThrows(IOException::class.java) { h.registry.read(token, 0, 1) }
    assertEquals(0, h.registry.activeGrantCount())
  }

  @Test
  fun explicitRevocationAndRevokeAllAreIdempotent() {
    val h = harness()
    create(h.registry)
    assertTrue(h.registry.revoke(token))
    assertFalse(h.registry.revoke(token))
    assertEquals(0, h.registry.activeGrantCount())
  }

  @Test
  fun rejectsMissingOrMismatchedResourcesBeforeGrantingAccess() {
    val h = harness()
    val file = File(h.resources, "$resourceId.png")
    file.writeText("tampered")
    assertThrows(IOException::class.java) { create(h.registry) }
    assertEquals(0, h.registry.activeGrantCount())
  }

  @Test
  fun invalidatesGrantIfFileIdentityIsReplaced() {
    val h = harness()
    create(h.registry)
    val file = File(h.resources, "$resourceId.png")
    val replacement = File(h.resources, "replacement.tmp").apply { writeBytes(pngBytes) }
    Files.move(replacement.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
    assertThrows(IOException::class.java) { h.registry.read(token, 0, 1) }
    assertEquals(0, h.registry.activeGrantCount())
  }

  @Test
  fun rejectsInvalidLifetimeAndDuplicateToken() {
    val h = harness()
    assertThrows(IllegalArgumentException::class.java) {
      h.registry.create(resourceId, "png", "image/png", pngBytes.size.toLong(), digest(pngBytes), 1_000)
    }
    create(h.registry)
    assertThrows(IllegalArgumentException::class.java) { create(h.registry) }
  }
}
