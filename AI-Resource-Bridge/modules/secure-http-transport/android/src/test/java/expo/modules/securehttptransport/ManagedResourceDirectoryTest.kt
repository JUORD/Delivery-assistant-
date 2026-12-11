package expo.modules.securehttptransport

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files

class ManagedResourceDirectoryTest {
  @Test
  fun createsOnlyTheExpectedPrivateDirectoryTree() {
    val root = Files.createTempDirectory("managed-resource-root").toFile()
    val result = ManagedResourceDirectory.resolve(root)
    assertEquals(File(root, "delivery-assistant/resources").canonicalFile, result)
    assertTrue(result.isDirectory)
  }

  @Test
  fun rejectsSymlinkedApplicationDirectory() {
    val root = Files.createTempDirectory("managed-resource-symlink").toFile()
    val outside = Files.createTempDirectory("managed-resource-outside").toFile()
    Files.createSymbolicLink(File(root, "delivery-assistant").toPath(), outside.toPath())

    assertThrows(IOException::class.java) { ManagedResourceDirectory.resolve(root) }
  }

  @Test
  fun rejectsSymlinkedResourceDirectory() {
    val root = Files.createTempDirectory("managed-resource-child-link").toFile()
    val appDirectory = File(root, "delivery-assistant").apply { mkdirs() }
    val outside = Files.createTempDirectory("managed-resource-outside-child").toFile()
    Files.createSymbolicLink(File(appDirectory, "resources").toPath(), outside.toPath())

    assertThrows(IOException::class.java) { ManagedResourceDirectory.resolve(root) }
  }
}
