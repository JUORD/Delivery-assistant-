package expo.modules.securehttptransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class SecureHttpTransportModule : Module() {
  private val transport = SecureHttpTransport()

  private fun tempDownloadDirectory(): File {
    val cacheDirectory = appContext.reactContext?.cacheDir
      ?: throw IllegalStateException("Android cache storage is unavailable.")
    return File(cacheDirectory, "delivery-assistant/resource-downloads")
  }

  override fun definition() = ModuleDefinition {
    Name("SecureHttpTransport")

    AsyncFunction("executeOnce") { request: Map<String, Any?> ->
      transport.executeOnce(request)
    }

    AsyncFunction("downloadToTempFile") { request: Map<String, Any?> ->
      transport.downloadToTempFile(request, tempDownloadDirectory())
    }

    Function("deleteTempFile") { token: String ->
      transport.deleteTempFile(token, tempDownloadDirectory())
    }

    Function("cancel") { requestId: String ->
      transport.cancel(requestId)
    }

    Function("createApprovalToken") {
      SecureApprovalToken.generate()
    }
  }
}
