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
    if (file.length() < 24L) throw IOException("GLB file is too short.")
    RandomAccessFile(file, "r").use { input ->
      val magic = ByteArray(4)
      input.readFully(magic)
      if (!magic.contentEquals(byteArrayOf(0x67, 0x6c, 0x54, 0x46))) {
        throw IOException("GLB signature is invalid.")
      }
      val version = readUInt32LE(input)
      val declaredLength = readUInt32LE(input)
      if (version != 2L || declaredLength != file.length()) {
        throw IOException("GLB header is invalid.")
      }

      var offset = 12L
      var chunkIndex = 0
      while (offset < file.length()) {
        if (file.length() - offset < 8L) throw IOException("GLB chunk header is truncated.")
        input.seek(offset)
        val chunkLength = readUInt32LE(input)
        val chunkType = ByteArray(4)
        input.readFully(chunkType)
        val dataStart = offset + 8L
        val chunkEnd = dataStart + chunkLength
        if ((chunkIndex == 0 && chunkLength < 4L) || chunkLength % 4L != 0L || chunkEnd > file.length()) {
          throw IOException("GLB chunk length is invalid.")
        }

        if (chunkIndex == 0) {
          if (!chunkType.contentEquals(byteArrayOf(0x4a, 0x53, 0x4f, 0x4e))) {
            throw IOException("GLB must begin with a JSON chunk.")
          }
          input.seek(dataStart)
          if (input.readUnsignedByte() != 0x7b) {
            throw IOException("GLB JSON chunk is invalid.")
          }
        } else if (chunkIndex == 1) {
          if (!chunkType.contentEquals(byteArrayOf(0x42, 0x49, 0x4e, 0x00))) {
            throw IOException("GLB optional binary chunk is invalid.")
          }
        } else {
          throw IOException("GLB contains an unsupported extra chunk.")
        }

        offset = chunkEnd
        chunkIndex += 1
      }
      if (chunkIndex !in 1..2) throw IOException("GLB chunk layout is invalid.")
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
