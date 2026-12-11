package expo.modules.securehttptransport

import java.util.Base64
import java.security.SecureRandom

/**
 * Generates opaque, process-independent approval tokens from 256 bits of
 * platform-backed cryptographic randomness. Tokens are not stored here.
 */
internal object SecureApprovalToken {
  private val secureRandom = SecureRandom()

  @Synchronized
  fun generate(): String {
    val bytes = ByteArray(32)
    secureRandom.nextBytes(bytes)
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
  }
}
