package expo.modules.securehttptransport

import okhttp3.Dns
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.Locale

/**
 * OkHttp DNS implementation that returns only addresses supplied by the
 * already-validated JavaScript SafeUrlGuard. It never calls system DNS.
 */
internal class PinnedDns(
  expectedHostname: String,
  pinnedAddresses: List<String>
) : Dns {
  private val hostname = expectedHostname.lowercase(Locale.ROOT)
  private val addresses: List<InetAddress>

  init {
    require(hostname.isNotBlank()) { "Expected hostname is required." }
    require(pinnedAddresses.isNotEmpty()) { "At least one pinned address is required." }
    addresses = pinnedAddresses.distinct().map(PinnedAddressPolicy::parsePublicIpv4)
  }

  override fun lookup(hostname: String): List<InetAddress> {
    if (!this.hostname.equals(hostname, ignoreCase = true)) {
      throw UnknownHostException("No pinned DNS entry exists for this hostname.")
    }
    return addresses.toList()
  }
}
