package expo.modules.securehttptransport

import okhttp3.Dns
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.IOException
import android.util.Base64
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class SecureHttpTransportIntegrationTest {
  @Test
  fun returnsRedirectWithoutFollowingIt() {
    HttpsHarness().use { harness ->
      harness.server.enqueue(
        MockResponse().setResponseCode(302).addHeader("Location", "/next").setBody("redirect")
      )
      harness.server.enqueue(MockResponse().setBody("next"))

      val response = harness.transport.executeOnce(harness.request())
      assertEquals(302, response["status"])
      assertEquals("redirect", harness.bodyText(response))
      assertEquals(1, harness.server.requestCount)
    }
  }

  @Test
  fun rejectsTlsHostnameMismatch() {
    HttpsHarness(certificateHost = "wrong.test").use { harness ->
      harness.server.enqueue(MockResponse().setBody("must not be trusted"))
      assertThrows(IOException::class.java) {
        harness.transport.executeOnce(harness.request())
      }
    }
  }

  @Test
  fun enforcesByteLimitForUnknownLengthChunkedBody() {
    HttpsHarness().use { harness ->
      harness.server.enqueue(MockResponse().setChunkedBody("123456789", 3))
      assertThrows(IOException::class.java) {
        harness.transport.executeOnce(harness.request(maxBytes = 5))
      }
    }
  }

  @Test
  fun rejectsConcurrentDuplicateRequestIdBeforeCreatingSecondCall() {
    HttpsHarness().use { harness ->
      val requestId = "secure-http-986"
      harness.server.enqueue(
        MockResponse().setBody("delayed response").setBodyDelay(5, TimeUnit.SECONDS)
      )
      val executor = Executors.newSingleThreadExecutor()
      try {
        val first = executor.submit<Map<String, Any>> {
          harness.transport.executeOnce(harness.request(requestId = requestId))
        }
        assertNotNull(harness.server.takeRequest(3, TimeUnit.SECONDS))
        assertThrows(IllegalArgumentException::class.java) {
          harness.transport.executeOnce(harness.request(requestId = requestId))
        }
        harness.transport.cancel(requestId)
        assertThrows(ExecutionException::class.java) {
          first.get(3, TimeUnit.SECONDS)
        }
        assertEquals(1, harness.server.requestCount)
      } finally {
        executor.shutdownNow()
      }
    }
  }

  @Test
  fun cancellationStopsAnInFlightRequest() {
    HttpsHarness().use { harness ->
      val requestId = "secure-http-987"
      harness.server.enqueue(
        MockResponse().setBody("delayed response").setHeadersDelay(10, TimeUnit.SECONDS)
      )
      val executor = Executors.newSingleThreadExecutor()
      try {
        val future = executor.submit<Map<String, Any>> {
          harness.transport.executeOnce(harness.request(requestId = requestId))
        }
        assertNotNull(harness.server.takeRequest(3, TimeUnit.SECONDS))
        harness.transport.cancel(requestId)
        val failure = assertThrows(ExecutionException::class.java) {
          future.get(3, TimeUnit.SECONDS)
        }
        assertTrue(failure.cause is IOException)
      } finally {
        executor.shutdownNow()
      }
    }
  }


  @Test
  fun authenticatedJsonPostInjectsCredentialNativelyAndSendsBoundedBody() {
    HttpsHarness().use { harness ->
      harness.server.enqueue(MockResponse().setBody("""{"choices":[{"message":{"content":"hello"}}]}"""))
      val payload = """{"model":"test-model","messages":[{"role":"user","content":"hello"}]}"""
      val encoded = Base64.encodeToString(payload.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
      val request = harness.request().toMutableMap().apply {
        this["method"] = "POST"
        this["credentialAlias"] = "openai"
        this["bodyBase64"] = encoded
        this["headers"] = mapOf(
          "Accept" to "application/json",
          "Content-Type" to "application/json; charset=utf-8"
        )
      }

      val response = harness.transport.executeOnce(request)
      assertEquals(200, response["status"])
      val received = harness.server.takeRequest(3, TimeUnit.SECONDS)
      assertNotNull(received)
      assertEquals("Bearer sk-test-credential-value", received!!.getHeader("Authorization"))
      assertEquals(payload, received.body.readUtf8())
      assertEquals(1, harness.server.requestCount)
    }
  }

  private class HttpsHarness(certificateHost: String = HOST) : AutoCloseable {
    val server = MockWebServer()
    private val heldCertificate = HeldCertificate.Builder()
      .addSubjectAlternativeName(certificateHost)
      .build()
    private val serverCertificates = HandshakeCertificates.Builder()
      .heldCertificate(heldCertificate)
      .build()
    private val clientCertificates = HandshakeCertificates.Builder()
      .addTrustedCertificate(heldCertificate.certificate)
      .build()

    init {
      server.useHttps(serverCertificates.sslSocketFactory(), false)
      server.start()
    }

    val transport = SecureHttpTransport(
      dnsFactory = { expectedHost, _ ->
        object : Dns {
          override fun lookup(requestedHost: String): List<InetAddress> {
            if (!requestedHost.equals(expectedHost, ignoreCase = true)) {
              throw UnknownHostException("Unexpected test hostname.")
            }
            return listOf(InetAddress.getByName("127.0.0.1"))
          }
        }
      },
      allowedHttpsPort = server.port,
      configureClientForTesting = { builder ->
        builder.sslSocketFactory(
          clientCertificates.sslSocketFactory(),
          clientCertificates.trustManager
        )
      },
      credentialReader = { alias ->
        if (alias == "openai") "sk-test-credential-value"
        else throw IllegalArgumentException("Unknown credential alias.")
      },
      providerHostValidator = { alias, hostname ->
        alias == "openai" && hostname.equals(HOST, ignoreCase = true)
      }
    )

    fun request(
      requestId: String = "secure-http-123",
      maxBytes: Int = 1024
    ): Map<String, Any?> = mapOf(
      "requestId" to requestId,
      "url" to "https://$HOST:${server.port}/resource",
      "hostname" to HOST,
      "pinnedAddresses" to listOf("8.8.8.8"),
      "method" to "GET",
      "headers" to mapOf("Accept" to "application/octet-stream"),
      "timeoutMs" to 15000,
      "maxBytes" to maxBytes,
      "automaticRedirects" to false
    )

    fun bodyText(response: Map<String, Any>): String {
      val encoded = response["bodyBase64"] as String
      return String(java.util.Base64.getDecoder().decode(encoded), Charsets.UTF_8)
    }

    override fun close() {
      try {
        server.shutdown()
      } catch (_: IOException) {
        // A deliberately cancelled in-flight TLS exchange may close the peer
        // socket while MockWebServer is shutting down. The test assertions
        // already verify the client-side cancellation result.
      }
    }
  }

  private companion object {
    const val HOST = "api.openai.com"
  }
}
