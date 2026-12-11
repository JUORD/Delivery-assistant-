package expo.modules.securehttptransport

import okio.ByteString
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
    return ByteString.of(*bytes).base64().replace('+', '-').replace('/', '_').trimEnd('=')
  }
}
