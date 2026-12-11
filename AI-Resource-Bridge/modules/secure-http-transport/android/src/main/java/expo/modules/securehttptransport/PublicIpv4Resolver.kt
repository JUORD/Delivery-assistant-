package expo.modules.securehttptransport

import java.net.Inet4Address
import java.net.InetAddress

/**
 * Resolves only A records for the JS SafeUrlGuard. The guard rejects private,
 * reserved, and otherwise non-public IPv4 answers before they can be pinned.
 * IPv6 is intentionally excluded because the current pinned transport is IPv4-only.
 */
internal object PublicIpv4Resolver {
  private val hostnamePattern = Regex("^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$")

  fun resolve(hostname: String, lookup: (String) -> List<InetAddress>): List<String> {
    require(hostnamePattern.matches(hostname) && !hostname.contains("..")) {
      "DNS hostname is invalid."
    }
    val normalized = hostname.trimEnd('.')
    require(normalized.isNotEmpty()) { "DNS hostname is invalid." }
    val addresses = lookup(normalized)
      .filterIsInstance<Inet4Address>()
      .map { it.hostAddress }
      .distinct()
    require(addresses.isNotEmpty()) { "DNS returned no supported IPv4 addresses." }
    require(addresses.size <= 32) { "DNS returned too many addresses." }
    return addresses
  }
}
