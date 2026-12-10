package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SecureHttpTransportModule : Module() {
  private val transport = SecureHttpTransport()

  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")

    AsyncFunction("executeOnce") { request: Map<String, Any?> ->
      transport.executeOnce(request)
    }

    Function("cancel") { requestId: String ->
      transport.cancel(requestId)
    }
  }
}
