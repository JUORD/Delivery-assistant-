package expo.modules.securehttptransport

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.security.MessageDigest

class SecureDownloadFileWriterTest {
  @Test
  fun streamsSuccessfulResponseAndCalculatesSha256() {
    val server = MockWebServer()
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      val bytes = validGlb()
      server.enqueue(MockResponse().addHeader("Content-Type", "model/gltf-binary").setBody(okio.Buffer().write(bytes)))
      server.start()

      val result = execute(server, writer, maxBytes = bytes.size)
      val token = result["tempFileToken"] as String
      val file = File(root, token)

      assertTrue(file.isFile)
      assertEquals(bytes.size.toLong(), result["byteCount"])
      assertEquals(sha256(bytes), result["sha256"])
      assertEquals(bytes.toList(), file.readBytes().toList())
      assertTrue(writer.deleteTempFile(token))
      assertFalse(file.exists())
    } finally {
      server.shutdown()
      root.deleteRecursively()
    }
  }

  @Test
  fun acceptsUnknownLengthChunkedBodyAtExactLimit() {
    val server = MockWebServer()
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      val bytes = validGlb()
      server.enqueue(MockResponse().addHeader("Content-Type", "model/gltf-binary").setChunkedBody(String(bytes, Charsets.ISO_8859_1), 3))
      server.start()

      val result = execute(server, writer, maxBytes = bytes.size)
      assertEquals(bytes.size.toLong(), result["byteCount"])
      assertNotNull(result["tempFileToken"])
    } finally {
      server.shutdown()
      root.deleteRecursively()
    }
  }

  @Test
  fun rejectsUnknownLengthBodyOverLimitAndDeletesPartialFile() {
    val server = MockWebServer()
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      server.enqueue(MockResponse().setChunkedBody("123456789", 2))
      server.start()

      org.junit.Assert.assertThrows(IOException::class.java) {
        execute(server, writer, maxBytes = 5)
      }
      assertEquals(0, root.listFiles()?.size ?: 0)
    } finally {
      server.shutdown()
      root.deleteRecursively()
    }
  }

  @Test
  fun returnsRedirectWithoutCreatingTempFile() {
    val server = MockWebServer()
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      server.enqueue(MockResponse().setResponseCode(302).addHeader("Location", "/next"))
      server.start()

      val result = execute(server, writer, maxBytes = 1024)
      assertEquals(302, result["status"])
      assertFalse(result.containsKey("tempFileToken"))
      assertEquals(0, root.listFiles()?.size ?: 0)
    } finally {
      server.shutdown()
      root.deleteRecursively()
    }
  }

  @Test
  fun rejectsInvalidSignatureAndDeletesCompletedPartialFile() {
    val server = MockWebServer()
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      server.enqueue(MockResponse().addHeader("Content-Type", "model/gltf-binary").setBody("not a GLB"))
      server.start()

      org.junit.Assert.assertThrows(IOException::class.java) {
        execute(server, writer, maxBytes = 1024)
      }
      assertEquals(0, root.listFiles()?.size ?: 0)
    } finally {
      server.shutdown()
      root.deleteRecursively()
    }
  }

  @Test
  fun rejectsPathTraversalTokens() {
    val root = Files.createTempDirectory("secure-download-test").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      assertFalse(writer.deleteTempFile("../outside.part"))
      assertFalse(writer.deleteTempFile("unrelated-file"))
    } finally {
      root.deleteRecursively()
    }
  }

  @Test
  fun listsOnlyDirectStagingEntriesWithoutExposingPaths() {
    val root = Files.createTempDirectory("secure-download-list").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      val regular = File(root, "resource-abc123.part")
      regular.writeText("stale")
      val directory = File(root, "resource-folder.part")
      assertTrue(directory.mkdir())
      File(root, "unrelated.txt").writeText("ignore")

      val entries = writer.listStagingFiles()
      assertEquals(2, entries.size)
      val fileEntry = entries.first { it["token"] == regular.name }
      val directoryEntry = entries.first { it["token"] == directory.name }
      assertEquals("staging-file", fileEntry["kind"])
      assertEquals(true, fileEntry["isRegularFile"])
      assertEquals(false, directoryEntry["isRegularFile"])
      assertTrue(fileEntry["modifiedAt"] is Long)
      assertFalse(fileEntry.containsKey("path"))
      assertFalse(fileEntry.containsKey("absolutePath"))
    } finally {
      root.deleteRecursively()
    }
  }

  @Test
  fun excludesSymlinkedStagingEntriesAndRefusesToDeleteThem() {
    val root = Files.createTempDirectory("secure-download-symlink").toFile()
    val outside = Files.createTempDirectory("secure-download-outside").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      val target = File(outside, "target.part")
      target.writeText("must survive")
      val link = File(root, "resource-link123.part")
      Files.createSymbolicLink(link.toPath(), target.toPath())

      assertTrue(writer.listStagingFiles().none { it["token"] == link.name })
      assertFalse(writer.deleteTempFile(link.name))
      assertTrue(target.exists())
      assertEquals("must survive", target.readText())
    } finally {
      root.deleteRecursively()
      outside.deleteRecursively()
    }
  }

  @Test
  fun doesNotDeleteDirectoriesThroughTempFileDeletionApi() {
    val root = Files.createTempDirectory("secure-download-directory").toFile()
    val writer = SecureDownloadFileWriter(root)
    try {
      val directory = File(root, "resource-folder.part")
      assertTrue(directory.mkdir())
      assertFalse(writer.deleteTempFile(directory.name))
      assertTrue(directory.isDirectory)
    } finally {
      root.deleteRecursively()
    }
  }

  private fun validGlb(): ByteArray = byteArrayOf(
    0x67, 0x6c, 0x54, 0x46,
    0x02, 0x00, 0x00, 0x00,
    0x18, 0x00, 0x00, 0x00,
    0x04, 0x00, 0x00, 0x00,
    0x4a, 0x53, 0x4f, 0x4e,
    0x7b, 0x7d, 0x20, 0x20
  )

  private fun execute(
    server: MockWebServer,
    writer: SecureDownloadFileWriter,
    maxBytes: Int
  ): Map<String, Any?> {
    val client = OkHttpClient.Builder().followRedirects(false).build()
    val request = Request.Builder().url(server.url("/resource")).get().build()
    client.newCall(request).execute().use { response ->
      return writer.write(response, maxBytes, "glb")
    }
  }

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
      "%02x".format(it.toInt() and 0xff)
    }
}
