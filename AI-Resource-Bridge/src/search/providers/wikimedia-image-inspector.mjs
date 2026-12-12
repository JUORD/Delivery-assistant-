const MIME_EXTENSION = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg"
});
const MAX_BYTES = 50 * 1024 * 1024;

function header(headers, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function safeDisplayName(title, extension) {
  const cleaned = String(title ?? "image")
    .replace(/[\/\\\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180) || "image";
  return new RegExp("\\." + extension + "$", "i").test(cleaned)
    ? cleaned
    : cleaned + "." + extension;
}

/**
 * Inspects a Wikimedia image with a bounded HEAD request through the secure
 * native transport. It does not fetch or persist the image body.
 */
export function createWikimediaImageInspector({ transport } = {}) {
  if (!transport || typeof transport.request !== "function") {
    throw new TypeError("A secure HTTP transport is required.");
  }

  return Object.freeze({
    async inspect(candidate, { signal } = {}) {
      if (!candidate || candidate.sourceId !== "wikimedia-commons" ||
          typeof candidate.id !== "string" || !candidate.id.startsWith("wikimedia-") ||
          typeof candidate.downloadUrl !== "string" ||
          !Number.isSafeInteger(candidate.fileSizeBytes) ||
          candidate.fileSizeBytes < 1 || candidate.fileSizeBytes > MAX_BYTES) {
        throw new TypeError("Wikimedia candidate is invalid or exceeds the file-size limit.");
      }

      const response = await transport.request(candidate.downloadUrl, {
        method: "HEAD",
        headers: {
          accept: "image/png,image/jpeg",
          "user-agent": "DeliveryAssistant/0.1 (https://github.com/JUORD/Delivery-assistant-; Android resource inspection)"
        },
        maxBytes: 1,
        timeoutMs: 15000,
        maxRedirects: 2,
        signal
      });
      if (response.status !== 200 || !(response.body instanceof Uint8Array) || response.body.byteLength !== 0) {
        throw new Error("The image source did not return a valid HEAD response.");
      }

      const rawType = header(response.headers, "content-type");
      const mimeType = typeof rawType === "string" ? rawType.split(";")[0].trim().toLowerCase() : "";
      const extension = MIME_EXTENSION[mimeType];
      if (!extension) throw new TypeError("The inspected image MIME type is not supported.");

      const rawLength = header(response.headers, "content-length");
      if (typeof rawLength !== "string" || !/^\d{1,10}$/.test(rawLength)) {
        throw new TypeError("The image source did not provide a valid content length.");
      }
      const contentLength = Number(rawLength);
      if (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > MAX_BYTES ||
          contentLength !== candidate.fileSizeBytes) {
        throw new RangeError("The inspected image size does not match the search metadata or exceeds the limit.");
      }
      if (candidate.format && String(candidate.format).toLowerCase() !== extension) {
        throw new TypeError("The inspected image format does not match the search metadata.");
      }
      const inspectedUrl = response.finalUrl;
      if (typeof inspectedUrl !== "string" || new URL(inspectedUrl).protocol !== "https:") {
        throw new TypeError("The final inspected image URL is invalid.");
      }

      const license = candidate.metadata?.license;
      return Object.freeze({
        binding: Object.freeze({
          candidateId: candidate.id,
          inspectedUrl,
          expectedExtension: extension,
          maxBytes: contentLength
        }),
        metadata: Object.freeze({
          sourceId: candidate.sourceId,
          displayName: safeDisplayName(candidate.title, extension),
          ...(typeof license === "string" ? { license } : {})
        }),
        summary: Object.freeze({
          contentType: mimeType,
          byteSize: contentLength,
          format: extension
        })
      });
    }
  });
}
