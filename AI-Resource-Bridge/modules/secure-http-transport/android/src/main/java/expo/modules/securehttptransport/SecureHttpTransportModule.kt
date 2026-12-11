package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class SecureHttpTransportModule : Module() {
  private val transport = SecureHttpTransport()

  private fun tempDownloadDirectory(): File {
    val cacheDirectory = appContext.reactContext?.cacheDir
      ?: throw IllegalStateException("Android cache storage is unavailable.")
    return File(cacheDirectory, "delivery-assistant/resource-downloads")
  }

  private fun permanentResourceDirectory(): File {
    val filesDirectory = appContext.reactContext?.filesDir
      ?: throw IllegalStateException("Android private file storage is unavailable.")
    return File(filesDirectory, "delivery-assistant/resources")
  }

  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")

    AsyncFunction("executeOnce") { request: Map<String, Any?> ->
      transport.executeOnce(request)
    }

    AsyncFunction("downloadToTempFile") { request: Map<String, Any?> ->
      transport.downloadToTempFile(request, tempDownloadDirectory())
    }

    Function("deleteTempFile") { token: String ->
      transport.deleteTempFile(token, tempDownloadDirectory())
    }

    AsyncFunction("listStagingFiles") {
      SecureDownloadFileWriter(tempDownloadDirectory()).listStagingFiles()
    }

    AsyncFunction("promoteTempFile") { request: Map<String, Any?> ->
      val token = request["tempFileToken"] as? String
        ?: throw IllegalArgumentException("Temporary file token is required.")
      val localResourceId = request["localResourceId"] as? String
        ?: throw IllegalArgumentException("Local resource ID is required.")
      val extension = request["extension"] as? String
        ?: throw IllegalArgumentException("Resource extension is required.")
      val contentType = request["contentType"] as? String
        ?: throw IllegalArgumentException("Resource content type is required.")
      val expectedSha256 = request["expectedSha256"] as? String
        ?: throw IllegalArgumentException("Expected SHA-256 digest is required.")
      val byteCountValue = (request["expectedByteCount"] as? Number)?.toDouble()
        ?: throw IllegalArgumentException("Expected byte count is required.")
      val maxBytesValue = (request["maxBytes"] as? Number)?.toDouble()
        ?: throw IllegalArgumentException("Maximum byte count is required.")
      require(byteCountValue.isFinite() && byteCountValue % 1.0 == 0.0 &&
        byteCountValue in 1.0..(50 * 1024 * 1024).toDouble()) {
        "Expected byte count is invalid."
      }
      require(maxBytesValue.isFinite() && maxBytesValue % 1.0 == 0.0 &&
        maxBytesValue in 1.0..(50 * 1024 * 1024).toDouble()) {
        "Maximum byte count is invalid."
      }
      SecureResourceStorage(
        tempDownloadDirectory(),
        permanentResourceDirectory()
      ).promote(
        token, localResourceId, extension, contentType,
        byteCountValue.toLong(), maxBytesValue.toLong(), expectedSha256
      )
    }


    AsyncFunction("deleteCommittedResource") { request: Map<String, Any?> ->
      val localResourceId = request["localResourceId"] as? String
        ?: throw IllegalArgumentException("Local resource ID is required.")
      val extension = request["extension"] as? String
        ?: throw IllegalArgumentException("Resource extension is required.")
      val contentType = request["contentType"] as? String
        ?: throw IllegalArgumentException("Resource content type is required.")
      val expectedSha256 = request["expectedSha256"] as? String
        ?: throw IllegalArgumentException("Expected SHA-256 digest is required.")
      val byteCountValue = (request["expectedByteCount"] as? Number)?.toDouble()
        ?: throw IllegalArgumentException("Expected byte count is required.")
      require(byteCountValue.isFinite() && byteCountValue % 1.0 == 0.0 &&
        byteCountValue in 1.0..(50 * 1024 * 1024).toDouble()) {
        "Expected byte count is invalid."
      }
      SecureResourceStorage(
        tempDownloadDirectory(),
        permanentResourceDirectory()
      ).deleteCommittedResource(
        localResourceId, extension, contentType, byteCountValue.toLong(), expectedSha256
      )
    }

    AsyncFunction("verifyCommittedResource") { request: Map<String, Any?> ->
      val localResourceId = request["localResourceId"] as? String
        ?: throw IllegalArgumentException("Local resource ID is required.")
      val extension = request["extension"] as? String
        ?: throw IllegalArgumentException("Resource extension is required.")
      val contentType = request["contentType"] as? String
        ?: throw IllegalArgumentException("Resource content type is required.")
      val expectedSha256 = request["expectedSha256"] as? String
        ?: throw IllegalArgumentException("Expected SHA-256 digest is required.")
      val byteCountValue = (request["expectedByteCount"] as? Number)?.toDouble()
        ?: throw IllegalArgumentException("Expected byte count is required.")
      require(byteCountValue.isFinite() && byteCountValue % 1.0 == 0.0 &&
        byteCountValue in 1.0..(50 * 1024 * 1024).toDouble()) {
        "Expected byte count is invalid."
      }
      SecureResourceStorage(
        tempDownloadDirectory(),
        permanentResourceDirectory()
      ).verifyCommittedResource(
        localResourceId, extension, contentType, byteCountValue.toLong(), expectedSha256
      )
    }

    Function("cancel") { requestId: String ->
      transport.cancel(requestId)
    }

    Function("createApprovalToken") {
      SecureApprovalToken.generate()
    }
  }
}
