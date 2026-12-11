package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecureApprovalTokenTest {
  @Test
  fun generatesUrlSafeTokensWith256BitsOfRandomness() {
    val tokens = (1..100).map { SecureApprovalToken.generate() }.toSet()
    assertEquals(100, tokens.size)
    for (token in tokens) {
      assertEquals(43, token.length)
      assertTrue(token.matches(Regex("^[A-Za-z0-9_-]{43}$")))
      assertFalse(token.contains("="))
    }
  }
}
