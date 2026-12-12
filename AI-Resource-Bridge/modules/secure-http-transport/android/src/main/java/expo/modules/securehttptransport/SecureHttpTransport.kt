package expo.modules.securehttptransport

import okio.ByteString.Companion.decodeBase64
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Executes one HTTPS request hop only. Redirects are returned to JavaScript,
 * where SafeUrlGuard validates the next destination before another hop.
 *
 * The default OkHttp TLS socket factory and hostname verifier are deliberately
 * retained. DNS is pinned to the validated IPv4 list and never falls back to
 * the operating system resolver.
 *
 * Internal constructor seams support deterministic local tests. The Expo
 * module uses strict defaults and does not expose these overrides to JavaScript.
 */
internal class SecureHttpTransport(
  private val dnsFactory: (String, List<String>) -> okhttp3.Dns = { hostname, addresses ->
    PinnedDns(hostname, addresses)
  },
  private val allowedHttpsPort: Int = 443,
  private val configureClientForTesting: (OkHttpClient.Builder) -> Unit = {},
  private val credentialReader: (String) -> String = { throw IllegalStateException("Provider credentials are unavailable.") },
  private val providerHostValidator: (String, String) -> Boolean = { alias, hostname ->
    alias == "openai" && hostname.equals("api.openai.com", ignoreCase = true)
  }
) {
  init {
    require(allowedHttpsPort in 1..65535) { "Configured HTTPS port is invalid." }
  }

  private val lifecycleLock = Any()
  private val activeCalls = mutableMapOf<String, okhttp3.Call>()
  private val reservedRequestIds = linkedSetOf<String>()
  private val cancelledBeforeStart = linkedSetOf<String>()
  private val completedRequestIds = linkedSetOf<String>()

  fun cancel(requestId: String) {
    if (!REQUEST_ID.matches(requestId)) return
    synchronized(lifecycleLock) {
      val call = activeCalls[requestId]
      if (call != null) {
        call.cancel()
      } else if (!completedRequestIds.contains(requestId)) {
        // Covers bridge scheduling races, while keeping unknown cancellation
        // IDs bounded and ignoring cancellation after a request has completed.
        cancelledBeforeStart.add(requestId)
        while (cancelledBeforeStart.size > MAX_PENDING_CANCELLATIONS) {
          cancelledBeforeStart.remove(cancelledBeforeStart.first())
        }
      }
    }
  }

  fun executeOnce(input: Map<String, Any?>): Map<String, Any> =
    executeRequest(input) { response, maxBytes -> encodeResponse(response, maxBytes) }

  fun downloadToTempFile(input: Map<String, Any?>, tempDirectory: java.io.File): Map<String, Any?> {
    require(input["method"] == "GET") { "File downloads require GET." }
    val expectedExtension = input["expectedExtension"] as? String
      ?: throw IllegalArgumentException("Expected file extension is required.")
    require(expectedExtension.length <= 8 &&
      expectedExtension.matches(Regex("^\\.?[A-Za-z0-9]{2,5}$"))) {
      "Expected file extension is invalid."
    }
    require(expectedExtension.trim().lowercase(Locale.ROOT).removePrefix(".") in
      setOf("glb", "png", "jpg", "jpeg")) {
      "Requested file extension is not supported."
    }
    return executeRequest(input) { response, maxBytes ->
      SecureDownloadFileWriter(tempDirectory).write(response, maxBytes, expectedExtension)
    }
  }

  fun deleteTempFile(token: String, tempDirectory: java.io.File): Boolean =
    SecureDownloadFileWriter(tempDirectory).deleteTempFile(token)

  private fun <T> executeRequest(
    input: Map<String, Any?>,
    handleResponse: (Response, Int) -> T
  ): T {
    val request = validateRequest(input)
    synchronized(lifecycleLock) {
      if (cancelledBeforeStart.remove(request.requestId)) {
        completedRequestIds.add(request.requestId)
        trimCompletedRequestIds()
        throw IOException("Request was cancelled.")
      }
      require(!activeCalls.containsKey(request.requestId) &&
        !reservedRequestIds.contains(request.requestId) &&
        !completedRequestIds.contains(request.requestId)) {
        "Native request ID has already been used."
      }
      reservedRequestIds.add(request.requestId)
    }

    var client: OkHttpClient? = null
    try {
      val clientBuilder = OkHttpClient.Builder()
        .dns(dnsFactory(request.hostname, request.pinnedAddresses))
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(request.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .readTimeout(request.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .writeTimeout(request.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .callTimeout(request.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        .connectionPool(ConnectionPool(0, 1, TimeUnit.NANOSECONDS))
      configureClientForTesting(clientBuilder)
      val builtClient = clientBuilder.build()
      client = builtClient

      val builder = Request.Builder().url(request.url)
      request.headers.forEach { (name, value) -> builder.header(name, value) }
      when (request.method) {
        "HEAD" -> builder.head()
        "GET" -> builder.get()
        "POST" -> {
          val body = request.body ?: throw IllegalArgumentException("POST request body is required.")
          val apiKey = credentialReader(request.credentialAlias
            ?: throw IllegalArgumentException("Provider credential alias is required."))
          require(apiKey.length in 16..512 && !apiKey.contains('\r') && !apiKey.contains('\n')) {
            "Stored provider credentials are invalid."
          }
          builder.header("Authorization", "Bearer $apiKey")
          builder.post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
        }
        else -> throw IllegalArgumentException("HTTP method is not allowed.")
      }

      val call = builtClient.newCall(builder.build())
      synchronized(lifecycleLock) {
        reservedRequestIds.remove(request.requestId)
        activeCalls[request.requestId] = call
        if (cancelledBeforeStart.remove(request.requestId)) call.cancel()
      }

      call.execute().use { response ->
        return handleResponse(response, request.maxBytes)
      }
    } finally {
      synchronized(lifecycleLock) {
        activeCalls.remove(request.requestId)
        reservedRequestIds.remove(request.requestId)
        cancelledBeforeStart.remove(request.requestId)
        completedRequestIds.add(request.requestId)
        trimCompletedRequestIds()
      }
      client?.connectionPool?.evictAll()
      client?.dispatcher?.executorService?.shutdown()
    }
  }

  private fun encodeResponse(response: Response, maxBytes: Int): Map<String, Any> {
    val headers = linkedMapOf<String, String>()
    response.headers.names().forEach { name ->
      headers[name.lowercase(Locale.ROOT)] = response.header(name).orEmpty()
    }

    val body = response.body
    val expectedLength = body?.contentLength() ?: 0L
    if (expectedLength > maxBytes.toLong()) {
      throw IOException("Response exceeded the configured byte limit.")
    }

    val output = ByteArrayOutputStream(minOf(maxBytes, 16 * 1024))
    if (body != null) {
      body.byteStream().use { stream ->
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
          val read = stream.read(buffer)
          if (read < 0) break
          if (read == 0) continue
          if (total > maxBytes - read) {
            throw IOException("Response exceeded the configured byte limit.")
          }
          output.write(buffer, 0, read)
          total += read
        }
      }
    }

    return mapOf(
      "status" to response.code,
      "finalUrl" to response.request.url.toString(),
      "headers" to headers,
      "bodyBase64" to okio.ByteString.of(*output.toByteArray()).base64()
    )
  }

  private data class ValidatedRequest(
    val requestId: String,
    val url: okhttp3.HttpUrl,
    val hostname: String,
    val pinnedAddresses: List<String>,
    val method: String,
    val headers: Map<String, String>,
    val timeoutMs: Int,
    val maxBytes: Int,
    val credentialAlias: String?,
    val body: ByteArray?
  )

  private fun validateRequest(input: Map<String, Any?>): ValidatedRequest {
    val requestId = input["requestId"] as? String
      ?: throw IllegalArgumentException("Native request ID is required.")
    require(REQUEST_ID.matches(requestId)) { "Native request ID is invalid." }

    val rawUrl = input["url"] as? String
      ?: throw IllegalArgumentException("HTTPS URL is required.")
    require(rawUrl.length <= 8192) { "URL is too long." }
    val url = rawUrl.toHttpUrlOrNull()
      ?: throw IllegalArgumentException("URL is invalid.")
    require(url.isHttps) { "Only HTTPS requests are supported." }
    require(url.username.isEmpty() && url.password.isEmpty()) { "URL credentials are not allowed." }
    require(url.port == allowedHttpsPort) { "Only the configured HTTPS port is supported." }
    require(url.encodedFragment == null) { "URL fragments are not allowed." }

    val hostname = input["hostname"] as? String
      ?: throw IllegalArgumentException("Validated hostname is required.")
    require(hostname.isNotBlank() && hostname.length <= 253) { "Hostname is invalid." }
    require(url.host.equals(hostname, ignoreCase = true)) {
      "URL hostname does not match the validated hostname."
    }

    val rawAddresses = input["pinnedAddresses"] as? List<*>
      ?: throw IllegalArgumentException("Pinned addresses are required.")
    require(rawAddresses.isNotEmpty() && rawAddresses.size <= 16) {
      "Pinned address count is invalid."
    }
    val addresses = rawAddresses.map {
      it as? String ?: throw IllegalArgumentException("Pinned address is invalid.")
    }.distinct()
    // Constructor validates every address and fails closed for IPv6 for now.
    PinnedDns(hostname, addresses)

    val method = input["method"] as? String
      ?: throw IllegalArgumentException("HTTP method is required.")
    require(method == "GET" || method == "HEAD" || method == "POST") { "HTTP method is not allowed." }
    val credentialAlias = if (method == "POST") {
      val alias = input["credentialAlias"] as? String
        ?: throw IllegalArgumentException("Provider credential alias is required.")
      require(alias.matches(Regex("^[a-z][a-z0-9_-]{1,31}$"))) { "Provider credential alias is invalid." }
      require(providerHostValidator(alias, hostname)) {
        "Provider credentials cannot be sent to this hostname."
      }
      alias
    } else {
      require(input["credentialAlias"] == null && input["bodyBase64"] == null) {
        "GET and HEAD requests cannot include provider credentials or a request body."
      }
      null
    }
    val body = if (method == "POST") {
      val encoded = input["bodyBase64"] as? String
        ?: throw IllegalArgumentException("POST request body is required.")
      require(encoded.length <= MAX_POST_BODY_BASE64 && encoded.length % 4 == 0 &&
        encoded.matches(Regex("^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$"))) {
        "POST request body exceeds the allowed limit."
      }
      val decoded = encoded.decodeBase64()?.toByteArray()
        ?: throw IllegalArgumentException("POST request body encoding is invalid.")
      require(decoded.isNotEmpty() && decoded.size <= MAX_POST_BODY_BYTES) {
        "POST request body exceeds the allowed limit."
      }
      decoded
    } else null

    require(input["automaticRedirects"] == false) {
      "Automatic redirects must be disabled."
    }

    val timeoutValue = (input["timeoutMs"] as? Number)?.toDouble()
      ?: throw IllegalArgumentException("Timeout is required.")
    require(timeoutValue.isFinite() && timeoutValue % 1.0 == 0.0 && timeoutValue in 1000.0..60000.0) {
      "Timeout is outside the allowed range."
    }
    val timeoutMs = timeoutValue.toInt()

    val maxBytesValue = (input["maxBytes"] as? Number)?.toDouble()
      ?: throw IllegalArgumentException("Maximum response size is required.")
    require(
      maxBytesValue.isFinite() &&
        maxBytesValue % 1.0 == 0.0 &&
        maxBytesValue in 1.0..(50 * 1024 * 1024).toDouble()
    ) { "Maximum response size is outside the allowed range." }
    val maxBytes = maxBytesValue.toInt()

    val rawHeaders = input["headers"] as? Map<*, *>
      ?: throw IllegalArgumentException("Request headers are required.")
    val headers = linkedMapOf<String, String>()
    rawHeaders.forEach { (rawName, rawValue) ->
      val name = rawName as? String ?: throw IllegalArgumentException("Header name is invalid.")
      val value = rawValue as? String ?: throw IllegalArgumentException("Header value is invalid.")
      val normalizedName = name.lowercase(Locale.ROOT)
      require(normalizedName == "accept" || normalizedName == "accept-language" || normalizedName == "user-agent" || (method == "POST" && normalizedName == "content-type")) {
        "Request header is not allowed."
      }
      require(value.length <= 256 && !value.contains('\r') && !value.contains('\n')) {
        "Request header value is invalid."
      }
      if (normalizedName == "content-type") {
        require(value.equals("application/json", ignoreCase = true) ||
          value.equals("application/json; charset=utf-8", ignoreCase = true)) {
          "Only JSON provider requests are allowed."
        }
        headers["Content-Type"] = "application/json; charset=utf-8"
      } else {
        headers[when (normalizedName) {
          "accept" -> "Accept"
          "accept-language" -> "Accept-Language"
          else -> "User-Agent"
        }] = value
      }
    }

    return ValidatedRequest(
      requestId, url, hostname.lowercase(Locale.ROOT), addresses,
      method, headers, timeoutMs, maxBytes, credentialAlias, body
    )
  }

  private fun trimCompletedRequestIds() {
    while (completedRequestIds.size > MAX_COMPLETED_REQUEST_IDS) {
      completedRequestIds.remove(completedRequestIds.first())
    }
  }

  private companion object {
    val REQUEST_ID = Regex("^secure-http-[0-9]{1,12}$")
    const val MAX_PENDING_CANCELLATIONS = 128
    const val MAX_COMPLETED_REQUEST_IDS = 512
    const val MAX_POST_BODY_BYTES = 1024 * 1024
    const val MAX_POST_BODY_BASE64 = ((MAX_POST_BODY_BYTES + 2) / 3) * 4
  }
}