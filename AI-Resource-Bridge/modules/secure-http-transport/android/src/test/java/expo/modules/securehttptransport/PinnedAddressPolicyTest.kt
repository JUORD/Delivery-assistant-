package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PinnedAddressPolicyTest {
  @Test
  fun acceptsCanonicalPublicIpv4() {
    assertEquals("8.8.8.8", PinnedAddressPolicy.parsePublicIpv4("8.8.8.8").hostAddress)
  }

  @Test
  fun acceptsIanaGloballyReachableSpecialPurposeExamplesOutsideDeniedBlocks() {
    listOf("192.31.196.1", "192.52.193.1", "192.175.48.1").forEach { address ->
      assertEquals(address, PinnedAddressPolicy.parsePublicIpv4(address).hostAddress)
    }
  }

  @Test
  fun rejectsPrivateLoopbackLinkLocalAndDocumentationRanges() {
    listOf(
      "0.1.2.3",
      "10.1.2.3",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.1.1",
      "172.16.0.1",
      "192.168.1.1",
      "192.0.0.1",
      "192.0.2.10",
      "192.88.99.1",
      "198.18.0.1",
      "198.51.100.2",
      "203.0.113.9",
      "224.0.0.1",
      "240.0.0.1"
    ).forEach { address ->
      assertThrows(IllegalArgumentException::class.java) {
        PinnedAddressPolicy.parsePublicIpv4(address)
      }
    }
  }

  @Test
  fun rejectsNonCanonicalOrNonIpv4Input() {
    listOf("127.1", "017.0.0.1", "256.1.1.1", "1.2.3", "example.com", "::1").forEach { address ->
      assertThrows(IllegalArgumentException::class.java) {
        PinnedAddressPolicy.parsePublicIpv4(address)
      }
    }
  }
}
