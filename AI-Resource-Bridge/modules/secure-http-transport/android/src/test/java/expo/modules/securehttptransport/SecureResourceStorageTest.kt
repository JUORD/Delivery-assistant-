package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

class SecureResourceStorageTest {
  private val pngBytes = byteArrayOf(
    0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
  )

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
      "%02x".format(it.toInt() and 0xff)
    }

  private fun harness(rename: (File, File) -> Unit = { source, destination ->
    Files.move(source.toPath(), destination.toPath(),
      StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
  }): Triple<SecureResourceStorage, File, File> {
    val root = Files.createTempDirectory("secure-resource-storage").toFile()
    val staging = File(root, "staging").apply { mkdirs() }
    val resources = File(root, "files/resources").apply { mkdirs() }
    val storage = SecureResourceStorage(staging, resources, rename, {})
    return Triple(storage, staging, resources)
  }

  private fun writeTemp(staging: File): File =
    File(staging, "resource-abc123.part").apply { writeBytes(pngBytes) }

  @Test
  fun promotesVerifiedFileWithAtomicRenameAndReturnsOnlyOpaqueRelativeMetadata() {
    val (storage, staging, resources) = harness()
    val temp = writeTemp(staging)

    val result = storage.promote(
      temp.name, "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), 1024, sha256(pngBytes)
    )

    val finalFile = File(resources, "local-abcdefghijklmnop.png")
    assertTrue(finalFile.isFile)
    assertFalse(temp.exists())
    assertEquals(pngBytes.size.toLong(), finalFile.length())
    assertEquals("resources/local-abcdefghijklmnop.png", result["relativePath"])
    assertEquals(sha256(pngBytes), result["sha256"])
    assertFalse(result.values.any { it.toString().contains(resources.absolutePath) })
  }

  @Test
  fun rejectsTraversalAndUnsupportedIdentifiersBeforeTouchingFiles() {
    val (storage, staging, _) = harness()
    writeTemp(staging)
    assertThrows(IllegalArgumentException::class.java) {
      storage.promote("../resource-abc123.part", "local-abcdefghijklmnop", "png",
        "image/png", pngBytes.size.toLong(), 1024, sha256(pngBytes))
    }
    assertThrows(IllegalArgumentException::class.java) {
      storage.promote("resource-abc123.part", "../outside", "png",
        "image/png", pngBytes.size.toLong(), 1024, sha256(pngBytes))
    }
  }

  @Test
  fun removesTempFileWhenSignatureOrDigestValidationFails() {
    val (storage, staging, _) = harness()
    val temp = writeTemp(staging)
    assertThrows(IOException::class.java) {
      storage.promote(temp.name, "local-abcdefghijklmnop", "jpg", "image/jpeg",
        pngBytes.size.toLong(), 1024, sha256(pngBytes))
    }
    assertFalse(temp.exists())

    val digestTemp = writeTemp(staging)
    assertThrows(IOException::class.java) {
      storage.promote(digestTemp.name, "local-abcdefghijklmnop", "png", "image/png",
        pngBytes.size.toLong(), 1024, "0".repeat(64))
    }
    assertFalse(digestTemp.exists())
  }

  @Test
  fun doesNotOverwriteAnExistingCommittedFile() {
    val (storage, staging, resources) = harness()
    writeTemp(staging)
    File(resources, "local-abcdefghijklmnop.png").writeText("existing")
    assertThrows(IOException::class.java) {
      storage.promote("resource-abc123.part", "local-abcdefghijklmnop", "png",
        "image/png", pngBytes.size.toLong(), 1024, sha256(pngBytes))
    }
    assertTrue(File(staging, "resource-abc123.part").exists())
    assertEquals("existing", File(resources, "local-abcdefghijklmnop.png").readText())
  }

  @Test
  fun atomicRenameFailureDoesNotFallBackToCopyAndCleansDestinationReservation() {
    val (storage, staging, resources) = harness { _, _ ->
      throw IOException("cross-device atomic rename is unavailable")
    }
    writeTemp(staging)
    assertThrows(IOException::class.java) {
      storage.promote("resource-abc123.part", "local-abcdefghijklmnop", "png",
        "image/png", pngBytes.size.toLong(), 1024, sha256(pngBytes))
    }
    assertTrue(File(staging, "resource-abc123.part").exists())
    assertFalse(File(resources, "local-abcdefghijklmnop.png").exists())
  }

  @Test
  fun retriesPromotionIdempotentlyAfterRenameBeforeDatabaseCompletion() {
    val (storage, staging, resources) = harness()
    val temp = writeTemp(staging)
    val args = arrayOf(
      temp.name, "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), 1024L, sha256(pngBytes)
    )

    val first = storage.promote(
      args[0] as String, args[1] as String, args[2] as String, args[3] as String,
      args[4] as Long, args[5] as Long, args[6] as String
    )
    val retry = storage.promote(
      args[0] as String, args[1] as String, args[2] as String, args[3] as String,
      args[4] as Long, args[5] as Long, args[6] as String
    )

    assertEquals(first, retry)
    assertFalse(temp.exists())
    assertTrue(File(resources, "local-abcdefghijklmnop.png").isFile)
  }

  @Test
  fun refusesToTreatCorruptedExistingFinalFileAsRecovered() {
    val (storage, staging, resources) = harness()
    val temp = writeTemp(staging)
    storage.promote(
      temp.name, "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), 1024, sha256(pngBytes)
    )
    val finalFile = File(resources, "local-abcdefghijklmnop.png")
    finalFile.writeText("corrupted")

    assertThrows(IOException::class.java) {
      storage.promote(
        temp.name, "local-abcdefghijklmnop", "png", "image/png",
        pngBytes.size.toLong(), 1024, sha256(pngBytes)
      )
    }
    assertEquals("corrupted", finalFile.readText())
  }


  @Test
  fun verifiesCommittedFileAndReturnsOnlyOpaqueRelativeMetadata() {
    val (storage, staging, resources) = harness()
    val temp = writeTemp(staging)
    storage.promote(
      temp.name, "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), 1024, sha256(pngBytes)
    )

    val result = storage.verifyCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), sha256(pngBytes)
    )

    assertEquals("AVAILABLE", result["state"])
    assertEquals("resources/local-abcdefghijklmnop.png", result["relativePath"])
    assertEquals(sha256(pngBytes), result["sha256"])
    assertFalse(result.values.any { it.toString().contains(resources.absolutePath) })
  }

  @Test
  fun reportsMissingAndQuarantinesCorruptCommittedFiles() {
    val (storage, _, resources) = harness()
    val missing = storage.verifyCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), sha256(pngBytes)
    )
    assertEquals("MISSING", missing["state"])

    File(resources, "local-abcdefghijklmnop.png").writeText("corrupted")
    val corrupt = storage.verifyCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), sha256(pngBytes)
    )
    assertEquals("QUARANTINED", corrupt["state"])
  }

}

  @Test
  fun deletesOnlyACommittedFileMatchingItsSizeFormatAndDigest() {
    val (storage, staging, resources) = harness()
    val temp = writeTemp(staging)
    storage.promote(
      temp.name, "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), 1024, sha256(pngBytes)
    )
    val result = storage.deleteCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), sha256(pngBytes)
    )
    assertEquals("DELETED", result["state"])
    assertFalse(File(resources, "local-abcdefghijklmnop.png").exists())
  }

  @Test
  fun refusesToDeleteAFileWhoseDigestDoesNotMatchMetadata() {
    val (storage, _, resources) = harness()
    val file = File(resources, "local-abcdefghijklmnop.png")
    file.writeBytes(pngBytes)
    val result = storage.deleteCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), "0".repeat(64)
    )
    assertEquals("IDENTITY_MISMATCH", result["state"])
    assertTrue(file.exists())
  }

  @Test
  fun treatsAnAlreadyMissingCommittedFileAsIdempotentDeletionSuccess() {
    val (storage, _, _) = harness()
    val result = storage.deleteCommittedResource(
      "local-abcdefghijklmnop", "png", "image/png",
      pngBytes.size.toLong(), sha256(pngBytes)
    )
    assertEquals("DELETED", result["state"])
  }


