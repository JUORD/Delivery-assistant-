package expo.modules.securehttptransport

import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SecureHttpTransportValidationTest {
  private val transport = SecureHttpTransport()

  private fun validRequest(): MutableMap<String, Any?> = mutableMapOf(
    "requestId" to "secure-http-123",
    "url" to "https://api.openai.com/resource",
    "hostname" to "api.openai.com",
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
  fun postRequiresNativeCredentialAliasAndBody() {
    val missingAlias = validRequest().apply {
      this["method"] = "POST"
      this["bodyBase64"] = "e30="
      this["headers"] = mapOf("Content-Type" to "application/json")
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(missingAlias)
    }

    val missingBody = validRequest().apply {
      this["method"] = "POST"
      this["credentialAlias"] = "openai"
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(missingBody)
    }
  }

  @Test
  fun postRejectsMalformedOrOversizedBody() {
    val malformed = validRequest().apply {
      this["method"] = "POST"
      this["credentialAlias"] = "openai"
      this["bodyBase64"] = "not base64"
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(malformed)
    }

    val oversized = validRequest().apply {
      this["method"] = "POST"
      this["credentialAlias"] = "openai"
      this["bodyBase64"] = "A".repeat(1_398_108)
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(oversized)
    }
  }

  @Test
  fun postRejectsProviderCredentialForwardingToUnapprovedHost() {
    val request = validRequest().apply {
      this["url"] = "https://attacker.example/collect"
      this["hostname"] = "attacker.example"
      this["method"] = "POST"
      this["credentialAlias"] = "openai"
      this["bodyBase64"] = "e30="
      this["headers"] = mapOf("Content-Type" to "application/json")
    }
    assertThrows(IllegalArgumentException::class.java) {
      transport.executeOnce(request)
    }
  }

  @Test
  fun postRejectsCallerSuppliedAuthorizationHeader() {
    val request = validRequest().apply {
      this["method"] = "POST"
      this["credentialAlias"] = "openai"
      this["bodyBase64"] = "e30="
      this["headers"] = mapOf(
        "Accept" to "application/json",
        "Content-Type" to "application/json",
        "Authorization" to "Bearer caller-secret"
      )
    }
    try {
      transport.executeOnce(request)
      throw AssertionError("Caller-supplied Authorization must be rejected.")
    } catch (error: IllegalArgumentException) {
      assertTrue(error.message?.contains("Request header is not allowed.") == true)
    }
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
