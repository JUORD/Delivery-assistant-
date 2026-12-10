package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.net.UnknownHostException

class PinnedDnsTest {
  @Test
  fun returnsOnlyTheSuppliedPinnedAddressesForTheExpectedHost() {
    val dns = PinnedDns("assets.example.org", listOf("8.8.8.8", "1.1.1.1"))
    assertEquals(
      listOf("8.8.8.8", "1.1.1.1"),
      dns.lookup("assets.example.org").map { it.hostAddress }
    )
  }

  @Test
  fun refusesAnyOtherHostnameWithoutSystemDnsFallback() {
    val dns = PinnedDns("assets.example.org", listOf("8.8.8.8"))
    assertThrows(UnknownHostException::class.java) {
      dns.lookup("attacker.example.org")
    }
  }

  @Test
  fun rejectsPrivatePinnedAddressesAtConstruction() {
    assertThrows(IllegalArgumentException::class.java) {
      PinnedDns("assets.example.org", listOf("127.0.0.1"))
    }
  }
}
