package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files

class DownloadFileValidatorTest {
  @Test
  fun acceptsGlbWithMatchingSignatureVersionLengthAndMime() {
    val file = tempFile(byteArrayOf(
      0x67, 0x6c, 0x54, 0x46, // glTF
      0x02, 0x00, 0x00, 0x00, // version 2
      0x18, 0x00, 0x00, 0x00, // total length 24
      0x04, 0x00, 0x00, 0x00, // JSON chunk length
      0x4a, 0x53, 0x4f, 0x4e, // JSON chunk type
      0x7b, 0x7d, 0x20, 0x20  // padded empty JSON object
    ))
    try {
      assertEquals("glb", DownloadFileValidator.validate(file, ".GLB", "model/gltf-binary").extension)
    } finally { file.delete() }
  }

  @Test
  fun rejectsExtensionMimeMismatch() {
    val file = tempFile(ByteArray(32))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(file, "glb", "image/png")
      }
    } finally { file.delete() }
  }

  @Test
  fun rejectsInvalidGlbMagicAndLength() {
    val badMagic = tempFile(ByteArray(24))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(badMagic, "glb", "model/gltf-binary")
      }
    } finally { badMagic.delete() }

    val wrongLength = tempFile(byteArrayOf(
      0x67, 0x6c, 0x54, 0x46, 0x02, 0, 0, 0, 0x18, 0, 0, 0,
      0x04, 0, 0, 0, 0x4a, 0x53, 0x4f, 0x4e, 0x7b, 0x7d, 0x20, 0x20
    ))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(wrongLength, "glb", "model/gltf-binary")
      }
    } finally { wrongLength.delete() }
  }

  @Test
  fun rejectsUnsupportedExtensionsAndMissingMime() {
    val file = tempFile(ByteArray(32))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(file, "zip", "application/zip")
      }
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(file, "png", null)
      }
    } finally { file.delete() }
  }

  private fun tempFile(bytes: ByteArray): File {
    val file = Files.createTempFile("download-validator", ".bin").toFile()
    file.writeBytes(bytes)
    return file
  }
}
