package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Local Expo module entry point.
 *
 * Network methods are intentionally not exposed until the native transport
 * implementation and its Android tests are complete.
 */
class SecureHttpTransportModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")
  }
}
