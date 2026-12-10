package expo.modules.securehttptransport

import java.io.IOException
import java.net.InetAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PublicDnsResolverTest {
  @Test
  fun returnsCanonicalDistinctPublicIpv4Answers() {
    val resolver = PublicDnsResolver(
      lookup = {
        arrayOf(ipv4("8.8.8.8"), ipv4("1.1.1.1"), ipv4("8.8.8.8"))
      }
    )
    try {
      assertEquals(
        listOf("8.8.8.8", "1.1.1.1"),
        resolver.resolvePublicAddresses("Assets.Example.COM.")
      )
    } finally {
      resolver.close()
    }
  }

  @Test
  fun rejectsAnyPrivateOrReservedAnswerEvenWhenAnotherAnswerIsPublic() {
    val resolver = PublicDnsResolver(
      lookup = { arrayOf(ipv4("8.8.8.8"), ipv4("192.168.1.10")) }
    )
    try {
      assertThrows(IOException::class.java) {
        resolver.resolvePublicAddresses("mixed.example.com")
      }
    } finally {
      resolver.close()
    }
  }

  @Test
  fun rejectsIpv6AndMixedAddressFamilyAnswers() {
    val resolver = PublicDnsResolver(
      lookup = { arrayOf(ipv4("8.8.8.8"), ipv6("2001:4860:4860::8888")) }
    )
    try {
      assertThrows(IOException::class.java) {
        resolver.resolvePublicAddresses("dual-stack.example.com")
      }
    } finally {
      resolver.close()
    }
  }

  @Test
  fun rejectsEmptyAndExcessiveDnsAnswerSets() {
    val emptyResolver = PublicDnsResolver(lookup = { emptyArray() })
    val excessiveResolver = PublicDnsResolver(
      lookup = { (1..17).map { ipv4("8.8.8.${it}") }.toTypedArray() }
    )
    try {
      assertThrows(IOException::class.java) {
        emptyResolver.resolvePublicAddresses("empty.example.com")
      }
      assertThrows(IOException::class.java) {
        excessiveResolver.resolvePublicAddresses("many.example.com")
      }
    } finally {
      emptyResolver.close()
      excessiveResolver.close()
    }
  }

  @Test
  fun rejectsLocalAndMalformedHostnamesBeforeCallingDns() {
    var called = false
    val resolver = PublicDnsResolver(
      lookup = {
        called = true
        arrayOf(ipv4("8.8.8.8"))
      }
    )
    try {
      assertThrows(IllegalArgumentException::class.java) {
        resolver.resolvePublicAddresses("printer.local")
      }
      assertThrows(IllegalArgumentException::class.java) {
        resolver.resolvePublicAddresses("bad label.example.com")
      }
      assertThrows(IllegalArgumentException::class.java) {
        resolver.resolvePublicAddresses("example.com..")
      }
      assertTrue(!called)
    } finally {
      resolver.close()
    }
  }

  @Test
  fun enforcesDnsTimeoutAndCancelsTheLookupTask() {
    val resolver = PublicDnsResolver(
      lookup = {
        Thread.sleep(500)
        arrayOf(ipv4("8.8.8.8"))
      },
      timeoutMs = 25
    )
    try {
      assertThrows(IOException::class.java) {
        resolver.resolvePublicAddresses("slow.example.com")
      }
    } finally {
      resolver.close()
    }
  }

  @Test
  fun rejectsWorkAfterResolverIsClosed() {
    val resolver = PublicDnsResolver(lookup = { arrayOf(ipv4("8.8.8.8")) })
    resolver.close()
    assertThrows(IOException::class.java) {
      resolver.resolvePublicAddresses("example.com")
    }
  }

  private fun ipv4(value: String): InetAddress =
    InetAddress.getByAddress(value.split('.').map { it.toInt().toByte() }.toByteArray())

  private fun ipv6(value: String): InetAddress {
    val bytes = ByteArray(16)
    // 2001:4860:4860::8888 is a documentation-safe fixture; the resolver
    // rejects the address family before any routability decision.
    bytes[0] = 0x20
    bytes[1] = 0x01
    bytes[2] = 0x48
    bytes[3] = 0x60.toByte()
    bytes[4] = 0x48
    bytes[5] = 0x60.toByte()
    bytes[14] = 0x88.toByte()
    bytes[15] = 0x88.toByte()
    return InetAddress.getByAddress(value, bytes)
  }
}
