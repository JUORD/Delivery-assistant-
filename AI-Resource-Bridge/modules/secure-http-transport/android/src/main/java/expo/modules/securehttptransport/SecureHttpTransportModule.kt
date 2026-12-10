package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SecureHttpTransportModule : Module() {
  private val transport = SecureHttpTransport()
  private val dnsResolver = PublicDnsResolver()

  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")

    AsyncFunction("resolvePublicAddresses") { hostname: String ->
      dnsResolver.resolvePublicAddresses(hostname)
    }

    AsyncFunction("executeOnce") { request: Map<String, Any?> ->
      transport.executeOnce(request)
    }

    Function("cancel") { requestId: String ->
      transport.cancel(requestId)
    }

    OnDestroy {
      dnsResolver.close()
    }
  }
}
