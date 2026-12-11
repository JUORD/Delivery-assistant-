package expo.modules.securehttptransport

import java.net.InetAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PublicIpv4ResolverTest {
  @Test
  fun returnsDistinctIpv4AnswersAndExcludesIpv6() {
    val ipv4 = InetAddress.getByAddress(byteArrayOf(8, 8, 8, 8))
    val ipv6 = InetAddress.getByAddress(ByteArray(16).also { it[15] = 1 })
    val result = PublicIpv4Resolver.resolve("commons.wikimedia.org") {
      listOf(ipv4, ipv6, ipv4)
    }
    assertEquals(listOf("8.8.8.8"), result)
  }

  @Test
  fun rejectsEmptySupportedAnswerSet() {
    val ipv6 = InetAddress.getByAddress(ByteArray(16).also { it[15] = 1 })
    assertThrows(IllegalArgumentException::class.java) {
      PublicIpv4Resolver.resolve("example.org") { listOf(ipv6) }
    }
  }

  @Test
  fun rejectsMalformedHostnameBeforeLookup() {
    var called = false
    assertThrows(IllegalArgumentException::class.java) {
      PublicIpv4Resolver.resolve("bad..example") {
        called = true
        emptyList()
      }
    }
    assertEquals(false, called)
  }

  @Test
  fun rejectsMoreThanThirtyTwoIpv4Answers() {
    val addresses = (1..33).map { value ->
      InetAddress.getByAddress(byteArrayOf(8, 8, 4, value.toByte()))
    }
    assertThrows(IllegalArgumentException::class.java) {
      PublicIpv4Resolver.resolve("example.org") { addresses }
    }
  }
}
