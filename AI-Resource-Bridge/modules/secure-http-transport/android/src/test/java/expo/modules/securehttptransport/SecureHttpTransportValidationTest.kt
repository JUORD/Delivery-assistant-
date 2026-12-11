package expo.modules.securehttptransport

import org.junit.Assert.assertThrows
import org.junit.Test

class SecureHttpTransportValidationTest {
  private val transport = SecureHttpTransport()

  private fun validRequest(): MutableMap<String, Any?> = mutableMapOf(
    "requestId" to "secure-http-123",
    "url" to "https://example.com/resource",
    "hostname" to "example.com",
    "pinnedAddresses" to listOf("8.8.8.8"),
    "method" to "GET",
    "headers" to mapOf("Accept" to "application/octet-stream"),
    "timeoutMs" to 15000,
    "maxBytes" to 1024,
    "automaticRedirects" to false
  )

  private fun rejects(change: (MutableMap<String, Any?>) -> Unit) {
    val request = validRequest()
    change(request)
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(request)
    }
  }

  @Test
  fun fileDownloadRequiresGetAndAnAllowlistedExtension() {
    val headRequest = validRequest().apply {
      this["method"] = "HEAD"
      this["expectedExtension"] = "glb"
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.downloadToTempFile(headRequest, java.io.File("unused"))
    }

    val unsupported = validRequest().apply {
      this["expectedExtension"] = "zip"
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.downloadToTempFile(unsupported, java.io.File("unused"))
    }
  }

  @Test
  fun fileDownloadRequiresExplicitExpectedExtension() {
    val request = validRequest()
    assertThrows(IllegalArgumentException::class.java) {
      transport.downloadToTempFile(request, java.io.File("unused"))
    }
  }

  @Test
  fun rejectsInvalidRequestId() = rejects { it["requestId"] = "request-123" }

  @Test
  fun rejectsPlainHttp() = rejects { it["url"] = "http://example.com/resource" }

  @Test
  fun rejectsUrlCredentials() = rejects {
    it["url"] = "https://user:secret@example.com/resource"
  }

  @Test
  fun rejectsNonStandardHttpsPort() = rejects {
    it["url"] = "https://example.com:8443/resource"
  }

  @Test
  fun rejectsUrlFragment() = rejects {
    it["url"] = "https://example.com/resource#fragment"
  }

  @Test
  fun rejectsHostnameMismatch() = rejects {
    it["hostname"] = "other.example"
  }

  @Test
  fun rejectsPrivatePinnedAddress() = rejects {
    it["pinnedAddresses"] = listOf("127.0.0.1")
  }

  @Test
  fun rejectsMalformedPinnedAddress() = rejects {
    it["pinnedAddresses"] = listOf("008.008.008.008")
  }

  @Test
  fun rejectsUnsupportedHttpMethod() = rejects {
    it["method"] = "PATCH"
  }

  @Test
  fun requiresAutomaticRedirectsToBeDisabled() = rejects {
    it["automaticRedirects"] = true
  }

  @Test
  fun rejectsAuthorizationHeader() = rejects {
    it["headers"] = mapOf("Authorization" to "Bearer secret")
  }

  @Test
  fun rejectsHeaderLineBreaks() = rejects {
    it["headers"] = mapOf("Accept" to "application/json\r\nAuthorization: secret")
  }

  @Test
  fun rejectsTimeoutOutsidePolicy() = rejects {
    it["timeoutMs"] = 999
  }

  @Test
  fun rejectsResponseLimitOutsidePolicy() = rejects {
    it["maxBytes"] = 0
  }

  @Test
  fun rejectsFractionalTimeout() = rejects {
    it["timeoutMs"] = 1500.5
  }

  @Test
  fun rejectsFractionalResponseLimit() = rejects {
    it["maxBytes"] = 1024.5
  }
}
