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
  fun acceptsGlbWithOptionalBinaryChunk() {
    val file = tempFile(byteArrayOf(
      0x67, 0x6c, 0x54, 0x46,
      0x02, 0, 0, 0,
      0x24, 0, 0, 0, // total length 36
      0x04, 0, 0, 0,
      0x4a, 0x53, 0x4f, 0x4e,
      0x7b, 0x7d, 0x20, 0x20,
      0x04, 0, 0, 0,
      0x42, 0x49, 0x4e, 0x00,
      0x01, 0x02, 0x03, 0x04
    ))
    try {
      assertEquals("glb", DownloadFileValidator.validate(file, "glb", "model/gltf-binary").extension)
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
      0x67, 0x6c, 0x54, 0x46, 0x02, 0, 0, 0, 0x19, 0, 0, 0,
      0x04, 0, 0, 0, 0x4a, 0x53, 0x4f, 0x4e, 0x7b, 0x7d, 0x20, 0x20
    ))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(wrongLength, "glb", "model/gltf-binary")
      }
    } finally { wrongLength.delete() }
  }

  @Test
  fun acceptsPngSignatureAndJpegBoundaryMarkers() {
    val png = ByteArray(24)
    val pngSignature = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    pngSignature.copyInto(png, 0)
    byteArrayOf(0x49, 0x48, 0x44, 0x52).copyInto(png, 12)
    val pngFile = tempFile(png)
    val jpegFile = tempFile(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xd9.toByte()))
    try {
      assertEquals("png", DownloadFileValidator.validate(pngFile, "png", "image/png").extension)
      assertEquals("jpeg", DownloadFileValidator.validate(jpegFile, "jpeg", "image/jpeg").extension)
    } finally {
      pngFile.delete()
      jpegFile.delete()
    }
  }

  @Test
  fun rejectsInvalidPngAndJpegSignatures() {
    val png = tempFile(ByteArray(24))
    val jpeg = tempFile(byteArrayOf(0, 0, 0, 0))
    try {
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(png, "png", "image/png")
      }
      assertThrows(IOException::class.java) {
        DownloadFileValidator.validate(jpeg, "jpg", "image/jpeg")
      }
    } finally {
      png.delete()
      jpeg.delete()
    }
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
