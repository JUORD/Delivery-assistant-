package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.Inet4Address
import java.net.InetAddress

class SecureHttpTransportModule : Module() {
  private val credentialVault by lazy {
    val context = appContext.reactContext
      ?: throw IllegalStateException("Android application context is unavailable.")
    AiProviderCredentialVault(context)
  }
  private val transport by lazy {
    SecureHttpTransport(credentialReader = { providerId -> credentialVault.read(providerId) })
  }
  private val accessGrants by lazy { LocalResourceAccessGrantRegistry(permanentResourceDirectory()) }

  private fun exactLong(value: Any?, label: String): Long {
    val number = (value as? Number)?.toDouble()
      ?: throw IllegalArgumentException("$label is required.")
    require(number.isFinite() && number % 1.0 == 0.0 &&
      number >= 0.0 && number <= Long.MAX_VALUE.toDouble()) {
      "$label is invalid."
    }
    return number.toLong()
  }

  private fun tempDownloadDirectory(): File {
    val cacheDirectory = appContext.reactContext?.cacheDir
      ?: throw IllegalStateException("Android cache storage is unavailable.")
    return File(cacheDirectory, "delivery-assistant/resource-downloads")
  }

  private fun permanentResourceDirectory(): File {
    val filesDirectory = appContext.reactContext?.filesDir
      ?: throw IllegalStateException("Android private file storage is unavailable.")
    return ManagedResourceDirectory.resolve(filesDirectory)
  }

  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")

    AsyncFunction("storeAiProviderCredential") { request: Map<String, Any?> ->
      val providerId = request["providerId"] as? String
        ?: throw IllegalArgumentException("Provider identifier is required.")
      val apiKey = request["apiKey"] as? String
        ?: throw IllegalArgumentException("Provider API key is required.")
      mapOf("stored" to credentialVault.store(providerId, apiKey))
    }

    Function("hasAiProviderCredential") { providerId: String ->
      mapOf("configured" to credentialVault.contains(providerId))
    }

    Function("deleteAiProviderCredential") { providerId: String ->
      mapOf("deleted" to credentialVault.delete(providerId))
    }

    AsyncFunction("resolveHost") { hostname: String ->
      PublicIpv4Resolver.resolve(hostname) { InetAddress.getAllByName(it).toList() }
    }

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

    AsyncFunction("createResourceAccessGrant") { request: Map<String, Any?> ->
      val localResourceId = request["localResourceId"] as? String
        ?: throw IllegalArgumentException("Local resource ID is required.")
      val extension = request["extension"] as? String
        ?: throw IllegalArgumentException("Resource extension is required.")
      val contentType = request["contentType"] as? String
        ?: throw IllegalArgumentException("Resource content type is required.")
      val expectedSha256 = request["expectedSha256"] as? String
        ?: throw IllegalArgumentException("Expected SHA-256 digest is required.")
      val byteCount = exactLong(request["expectedByteCount"], "Expected byte count")
      val ttl = exactLong(request["requestedTtlMs"], "Requested access lifetime")
      accessGrants.create(
        localResourceId, extension, contentType, byteCount, expectedSha256, ttl
      )
    }

    AsyncFunction("readResourceChunk") { request: Map<String, Any?> ->
      val accessToken = request["accessToken"] as? String
        ?: throw IllegalArgumentException("Resource access token is required.")
      val offset = exactLong(request["offset"], "Resource read offset")
      val maxBytes = exactLong(request["maxBytes"], "Maximum chunk size")
      require(maxBytes <= Int.MAX_VALUE) { "Maximum chunk size is invalid." }
      accessGrants.read(accessToken, offset, maxBytes.toInt())
    }

    Function("revokeResourceAccessGrant") { request: Map<String, Any?> ->
      val accessToken = request["accessToken"] as? String
        ?: throw IllegalArgumentException("Resource access token is required.")
      mapOf("revoked" to accessGrants.revoke(accessToken))
    }

    Function("revokeAllResourceAccessGrants") {
      mapOf("revokedCount" to accessGrants.revokeAll())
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
