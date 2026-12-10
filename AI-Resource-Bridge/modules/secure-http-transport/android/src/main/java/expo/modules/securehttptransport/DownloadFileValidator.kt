package expo.modules.securehttptransport

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.Locale

/**
 * Small allowlist validator for the first supported binary resource formats.
 * It checks extension, declared HTTP media type and file signature together.
 */
internal object DownloadFileValidator {
  data class ValidatedFormat(val extension: String, val mimeType: String)

  fun validate(file: File, expectedExtension: String, declaredMimeType: String?): ValidatedFormat {
    val extension = expectedExtension.trim().lowercase(Locale.ROOT).removePrefix(".")
    val mime = declaredMimeType?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT)
      ?: throw IOException("A declared content type is required.")

    val format = when (extension) {
      "glb" -> {
        if (mime != "model/gltf-binary") throw IOException("Content type does not match the requested format.")
        validateGlb(file)
        ValidatedFormat("glb", "model/gltf-binary")
      }
      "png" -> {
        if (mime != "image/png") throw IOException("Content type does not match the requested format.")
        validatePng(file)
        ValidatedFormat("png", "image/png")
      }
      "jpg", "jpeg" -> {
        if (mime != "image/jpeg") throw IOException("Content type does not match the requested format.")
        validateJpeg(file)
        ValidatedFormat(extension, "image/jpeg")
      }
      else -> throw IOException("Requested file extension is not supported.")
    }
    return format
  }

  private fun validateGlb(file: File) {
    if (file.length() < 20L) throw IOException("GLB file is too short.")
    RandomAccessFile(file, "r").use { input ->
      val magic = ByteArray(4)
      input.readFully(magic)
      if (!magic.contentEquals(byteArrayOf(0x67, 0x6c, 0x54, 0x46))) {
        throw IOException("GLB signature is invalid.")
      }
      val version = readUInt32LE(input)
      val declaredLength = readUInt32LE(input)
      val jsonChunkLength = readUInt32LE(input)
      val jsonChunkType = ByteArray(4)
      input.readFully(jsonChunkType)
      if (version != 2L || declaredLength != file.length() ||
        jsonChunkLength < 4L || jsonChunkLength % 4L != 0L ||
        20L + jsonChunkLength != file.length() ||
        !jsonChunkType.contentEquals(byteArrayOf(0x4a, 0x53, 0x4f, 0x4e))) {
        throw IOException("GLB header is invalid.")
      }
      val firstJsonByte = input.readUnsignedByte()
      if (firstJsonByte != 0x7b) throw IOException("GLB JSON chunk is invalid.")
    }
  }

  private fun validatePng(file: File) {
    if (file.length() < 24L) throw IOException("PNG file is too short.")
    RandomAccessFile(file, "r").use { input ->
      val signature = ByteArray(8)
      input.readFully(signature)
      val expected = byteArrayOf(
        0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
      )
      if (!signature.contentEquals(expected)) throw IOException("PNG signature is invalid.")
      input.seek(12L)
      val chunk = ByteArray(4)
      input.readFully(chunk)
      if (!chunk.contentEquals(byteArrayOf(0x49, 0x48, 0x44, 0x52))) {
        throw IOException("PNG header chunk is invalid.")
      }
    }
  }

  private fun validateJpeg(file: File) {
    if (file.length() < 4L) throw IOException("JPEG file is too short.")
    RandomAccessFile(file, "r").use { input ->
      val first = input.readUnsignedByte()
      val second = input.readUnsignedByte()
      input.seek(file.length() - 2L)
      val penultimate = input.readUnsignedByte()
      val last = input.readUnsignedByte()
      if (first != 0xff || second != 0xd8 || penultimate != 0xff || last != 0xd9) {
        throw IOException("JPEG boundary markers are invalid.")
      }
    }
  }

  private fun readUInt32LE(input: RandomAccessFile): Long {
    val a = input.readUnsignedByte().toLong()
    val b = input.readUnsignedByte().toLong()
    val c = input.readUnsignedByte().toLong()
    val d = input.readUnsignedByte().toLong()
    return a or (b shl 8) or (c shl 16) or (d shl 24)
  }
}
