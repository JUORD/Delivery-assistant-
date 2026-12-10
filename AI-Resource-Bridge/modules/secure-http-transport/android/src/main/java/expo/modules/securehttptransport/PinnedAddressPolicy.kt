package expo.modules.securehttptransport

import java.net.InetAddress

/**
 * Strict IPv4 parser and public-address policy for native DNS pinning.
 *
 * This deliberately accepts canonical dotted-decimal IPv4 only. It never
 * resolves hostnames and rejects every range denied by the JS SafeUrlGuard.
 */
internal object PinnedAddressPolicy {
  private data class Cidr(val network: Long, val prefix: Int)

  private val deniedRanges = listOf(
    Cidr(ipv4("0.0.0.0"), 8),
    Cidr(ipv4("10.0.0.0"), 8),
    Cidr(ipv4("100.64.0.0"), 10),
    Cidr(ipv4("127.0.0.0"), 8),
    Cidr(ipv4("169.254.0.0"), 16),
    Cidr(ipv4("172.16.0.0"), 12),
    Cidr(ipv4("192.0.0.0"), 24),
    Cidr(ipv4("192.0.2.0"), 24),
    Cidr(ipv4("192.88.99.0"), 24),
    Cidr(ipv4("192.168.0.0"), 16),
    Cidr(ipv4("198.18.0.0"), 15),
    Cidr(ipv4("198.51.100.0"), 24),
    Cidr(ipv4("203.0.113.0"), 24),
    Cidr(ipv4("224.0.0.0"), 4),
    Cidr(ipv4("240.0.0.0"), 4)
  )

  fun parsePublicIpv4(value: String): InetAddress {
    val octets = value.split('.')
    require(octets.size == 4) { "Only IPv4 addresses are supported by this transport." }
    require(octets.all { it.isNotEmpty() && it.all { character -> character in '0'..'9' } }) {
      "Pinned IPv4 address is malformed."
    }
    require(octets.all { it == "0" || !it.startsWith('0') }) {
      "Pinned IPv4 address must use canonical decimal notation."
    }

    val numbers = octets.map {
      it.toIntOrNull()?.also { number -> require(number in 0..255) }
        ?: throw IllegalArgumentException("Pinned IPv4 address is malformed.")
    }
    val packed = numbers.fold(0L) { result, octet -> (result shl 8) or octet.toLong() }
    require(deniedRanges.none { range -> inCidr(packed, range) }) {
      "Pinned address is not globally routable."
    }

    val bytes = numbers.map(Int::toByte).toByteArray()
    return InetAddress.getByAddress(bytes)
  }

  private fun inCidr(address: Long, cidr: Cidr): Boolean {
    val mask = if (cidr.prefix == 0) 0L else (0xFFFF_FFFFL shl (32 - cidr.prefix)) and 0xFFFF_FFFFL
    return (address and mask) == (cidr.network and mask)
  }

  private fun ipv4(value: String): Long {
    return value.split('.').fold(0L) { result, part ->
      (result shl 8) or part.toLong()
    }
  }
}
