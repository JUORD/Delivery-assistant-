package expo.modules.securehttptransport

import java.io.Closeable
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.util.Locale
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger

/**
 * Resolves a hostname once, validates every returned address, and returns only
 * canonical public IPv4 addresses for the pinned one-hop HTTP transport.
 *
 * The bounded executor prevents DNS stalls from creating unbounded worker
 * threads. A timed-out system lookup may ignore interruption, so concurrency
 * and queue limits remain important even after its Future is cancelled.
 */
internal class PublicDnsResolver(
  private val lookup: (String) -> Array<InetAddress> = { hostname ->
    InetAddress.getAllByName(hostname)
  },
  private val timeoutMs: Long = DEFAULT_TIMEOUT_MS,
  maxConcurrentLookups: Int = DEFAULT_MAX_CONCURRENT_LOOKUPS,
  queueCapacity: Int = DEFAULT_QUEUE_CAPACITY
) : Closeable {
  private val threadCounter = AtomicInteger(0)
  private val executor = ThreadPoolExecutor(
    maxConcurrentLookups,
    maxConcurrentLookups,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(queueCapacity),
    ThreadFactory { task ->
      Thread(task, "secure-http-dns-${threadCounter.incrementAndGet()}").apply {
        isDaemon = true
      }
    },
    ThreadPoolExecutor.AbortPolicy()
  )

  init {
    require(timeoutMs in 1L..MAX_TIMEOUT_MS) { "DNS timeout is outside the allowed range." }
    require(maxConcurrentLookups in 1..MAX_CONCURRENT_LOOKUPS_LIMIT) {
      "DNS concurrency limit is invalid."
    }
    require(queueCapacity in 1..MAX_QUEUE_CAPACITY) { "DNS queue capacity is invalid." }
  }

  @Throws(IOException::class)
  fun resolvePublicAddresses(hostname: String): List<String> {
    val normalizedHost = validateHostname(hostname)
    val future: Future<List<String>> = try {
      executor.submit<List<String>> {
        val answers = lookup(normalizedHost)
        if (answers.isEmpty() || answers.size > MAX_ADDRESSES) {
          throw IOException("DNS returned an invalid number of addresses.")
        }

        val validated = answers.map { address ->
          if (address !is Inet4Address) {
            throw IOException("DNS returned an unsupported address family.")
          }
          try {
            PinnedAddressPolicy.parsePublicIpv4(address.hostAddress).hostAddress
          } catch (_: IllegalArgumentException) {
            throw IOException("DNS returned a non-public address.")
          }
        }.distinct()

        if (validated.isEmpty() || validated.size > MAX_ADDRESSES) {
          throw IOException("DNS returned an invalid number of usable addresses.")
        }
        validated
      }
    } catch (_: RejectedExecutionException) {
      throw IOException("DNS resolver is busy.")
    }

    return try {
      future.get(timeoutMs, TimeUnit.MILLISECONDS)
    } catch (_: TimeoutException) {
      future.cancel(true)
      throw IOException("DNS resolution timed out.")
    } catch (error: ExecutionException) {
      val cause = error.cause
      if (cause is IOException) throw cause
      throw IOException("DNS resolution failed.")
    } catch (_: InterruptedException) {
      future.cancel(true)
      Thread.currentThread().interrupt()
      throw IOException("DNS resolution was interrupted.")
    }
  }

  override fun close() {
    executor.shutdownNow()
  }

  private fun validateHostname(value: String): String {
    require(value.isNotBlank() && value.length <= MAX_HOSTNAME_LENGTH) {
      "DNS hostname is invalid."
    }
    val hostname = value.removeSuffix(".").lowercase(Locale.ROOT)
    require(hostname.isNotEmpty() && hostname.length <= MAX_HOSTNAME_LENGTH) {
      "DNS hostname is invalid."
    }
    require(!hostname.startsWith('.') && !hostname.endsWith('.') && !hostname.contains("..")) {
      "DNS hostname is malformed."
    }
    require(
      hostname != "localhost" &&
        !hostname.endsWith(".localhost") &&
        !hostname.endsWith(".local") &&
        !hostname.endsWith(".internal") &&
        !hostname.endsWith(".home.arpa")
    ) { "Local and internal hostnames are forbidden." }

    val labels = hostname.split('.')
    require(labels.all { label ->
      label.length in 1..63 &&
        HOST_LABEL.matches(label) &&
        !label.startsWith('-') &&
        !label.endsWith('-')
    }) { "DNS hostname is malformed." }
    return hostname
  }

  private companion object {
    const val DEFAULT_TIMEOUT_MS = 5_000L
    const val MAX_TIMEOUT_MS = 30_000L
    const val DEFAULT_MAX_CONCURRENT_LOOKUPS = 2
    const val MAX_CONCURRENT_LOOKUPS_LIMIT = 4
    const val DEFAULT_QUEUE_CAPACITY = 8
    const val MAX_QUEUE_CAPACITY = 32
    const val MAX_ADDRESSES = 16
    const val MAX_HOSTNAME_LENGTH = 253
    val HOST_LABEL = Regex("^[a-z0-9-]+$")
  }
}
