package expo.modules.securehttptransport

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores provider API credentials as AES-256-GCM ciphertext in app-private
 * preferences. The AES key is non-exportable and protected by Android Keystore.
 * Plaintext is returned only to the native HTTP transport, never to JS/model.
 */
internal class AiProviderCredentialVault(context: Context) {
  private val preferences = context.applicationContext.getSharedPreferences(
    PREFERENCES_NAME, Context.MODE_PRIVATE
  )
  private val lock = Any()

  fun store(providerId: String, apiKey: String): Boolean = synchronized(lock) {
    validateProviderId(providerId)
    validateApiKey(apiKey)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    cipher.updateAAD(providerId.toByteArray(Charsets.UTF_8))
    val encrypted = cipher.doFinal(apiKey.toByteArray(Charsets.UTF_8))
    val iv = cipher.iv
    require(iv.size == GCM_IV_BYTES) { "Credential encryption IV is invalid." }
    val packed = ByteArray(iv.size + encrypted.size)
    System.arraycopy(iv, 0, packed, 0, iv.size)
    System.arraycopy(encrypted, 0, packed, iv.size, encrypted.size)
    val saved = preferences.edit()
      .putString(storageKey(providerId), Base64.encodeToString(packed, Base64.NO_WRAP))
      .commit()
    require(saved) { "Could not persist provider credentials." }
    true
  }

  fun read(providerId: String): String = synchronized(lock) {
    validateProviderId(providerId)
    val encoded = preferences.getString(storageKey(providerId), null)
      ?: throw IllegalStateException("Provider credentials are not configured.")
    val packed = try { Base64.decode(encoded, Base64.NO_WRAP) }
    catch (_: IllegalArgumentException) { throw IllegalStateException("Stored provider credentials are invalid.") }
    require(packed.size > GCM_IV_BYTES + GCM_TAG_BYTES) { "Stored provider credentials are invalid." }
    val iv = packed.copyOfRange(0, GCM_IV_BYTES)
    val ciphertext = packed.copyOfRange(GCM_IV_BYTES, packed.size)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
    cipher.updateAAD(providerId.toByteArray(Charsets.UTF_8))
    val plaintext = cipher.doFinal(ciphertext)
    val value = plaintext.toString(Charsets.UTF_8)
    validateApiKey(value)
    value
  }

  fun contains(providerId: String): Boolean = synchronized(lock) {
    validateProviderId(providerId)
    preferences.contains(storageKey(providerId))
  }

  fun delete(providerId: String): Boolean = synchronized(lock) {
    validateProviderId(providerId)
    preferences.edit().remove(storageKey(providerId)).commit()
  }

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
    if (existing != null) return existing
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build()
    )
    return generator.generateKey()
  }

  private fun storageKey(providerId: String) = "credential.$providerId"

  private fun validateProviderId(value: String) {
    require(PROVIDER_ID.matches(value)) { "Provider identifier is invalid." }
  }

  private fun validateApiKey(value: String) {
    require(value.length in 16..512 && value.none { it == '\r' || it == '\n' || it == '\u0000' }) {
      "Provider API key is invalid."
    }
  }

  private companion object {
    const val PREFERENCES_NAME = "ai_provider_credentials"
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "delivery-assistant-ai-provider-aes-v1"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val GCM_IV_BYTES = 12
    const val GCM_TAG_BITS = 128
    const val GCM_TAG_BYTES = 16
    val PROVIDER_ID = Regex("^[a-z][a-z0-9_-]{1,31}$")
  }
}
