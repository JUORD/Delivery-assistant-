package expo.modules.securehttptransport

import okhttp3.Response
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.Locale

/**
 * Streams a successful HTTP response into an app-private temporary directory.
 *
 * The returned token is only a filename, never an arbitrary filesystem path.
 * The format validator checks an explicit extension, declared media type,
 * and a small signature/structure allowlist before a token is returned.
 * Atomic promotion and full decoder validation remain separate stages.
 */
internal class SecureDownloadFileWriter(private val tempDirectory: File) {
  fun write(response: Response, maxBytes: Int, expectedExtension: String): Map<String, Any?> {
    require(maxBytes in 1..MAX_DOWNLOAD_BYTES) { "Download size limit is invalid." }

    val headers = linkedMapOf<String, String>()
    response.headers.names().forEach { name ->
      headers[name.lowercase(Locale.ROOT)] = response.header(name).orEmpty()
    }

    val result = linkedMapOf<String, Any?>(
      "status" to response.code,
      "headers" to headers
    )

    // Redirects are returned to the JS coordinator for independent URL/DNS
    // validation. Error bodies are not persisted as downloadable resources.
    if (response.code != 200) return result

    val body = response.body ?: throw IOException("Successful response has no body.")
    val expectedLength = body.contentLength()
    if (expectedLength > maxBytes.toLong()) {
      throw IOException("Response exceeded the configured byte limit.")
    }

    if (!tempDirectory.exists() && !tempDirectory.mkdirs()) {
      throw IOException("Could not create the temporary download directory.")
    }
    if (!tempDirectory.isDirectory) {
      throw IOException("Temporary download location is not a directory.")
    }

    val root = tempDirectory.canonicalFile
    val tempFile = File.createTempFile(TEMP_PREFIX, TEMP_SUFFIX, root)
    if (tempFile.canonicalFile.parentFile != root) {
      tempFile.delete()
      throw IOException("Temporary file escaped the managed directory.")
    }

    var completed = false
    try {
      val digest = MessageDigest.getInstance("SHA-256")
      var totalBytes = 0L
      FileOutputStream(tempFile, false).use { output ->
        body.byteStream().use { input ->
          val buffer = ByteArray(BUFFER_SIZE)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (read == 0) continue
            if (totalBytes > maxBytes.toLong() - read.toLong()) {
              throw IOException("Response exceeded the configured byte limit.")
            }
            output.write(buffer, 0, read)
            digest.update(buffer, 0, read)
            totalBytes += read.toLong()
          }
        }
        if (expectedLength >= 0L && totalBytes != expectedLength) {
          throw IOException("Response length did not match its declared length.")
        }
        output.fd.sync()
      }

      val validatedFormat = DownloadFileValidator.validate(tempFile, expectedExtension, body.contentType()?.toString())
      val sha256 = digest.digest().joinToString("") { byte ->
        "%02x".format(Locale.ROOT, byte.toInt() and 0xff)
      }
      result["tempFileToken"] = tempFile.name
      result["byteCount"] = totalBytes
      result["sha256"] = sha256
      result["contentType"] = validatedFormat.mimeType
      result["validatedExtension"] = validatedFormat.extension
      completed = true
      return result
    } finally {
      if (!completed && tempFile.exists()) tempFile.delete()
    }
  }

  fun deleteTempFile(token: String): Boolean {
    if (!TEMP_TOKEN.matches(token)) return false
    val root = tempDirectory.canonicalFile
    val candidate = File(root, token).canonicalFile
    if (candidate.parentFile != root || !candidate.name.startsWith(TEMP_PREFIX) ||
      !candidate.name.endsWith(TEMP_SUFFIX)) return false
    return !candidate.exists() || candidate.delete()
  }

  private companion object {
    const val BUFFER_SIZE = 16 * 1024
    const val MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024
    const val TEMP_PREFIX = "resource-"
    const val TEMP_SUFFIX = ".part"
    val TEMP_TOKEN = Regex("^resource-[A-Za-z0-9_-]{3,80}\\.part$")
  }
}
