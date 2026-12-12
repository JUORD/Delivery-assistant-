import { createResourceSourceAdapter } from "../source-adapter.mjs";

const API_URL = "https://commons.wikimedia.org/w/api.php";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ALLOWED_MIME = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"]
]);

function cleanText(value, max = 1000) {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

function parseJsonBody(body) {
  if (!(body instanceof Uint8Array) || body.byteLength > MAX_RESPONSE_BYTES) {
    throw new TypeError("Wikimedia response body is invalid or exceeds its limit.");
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new TypeError("Wikimedia returned invalid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Wikimedia returned an invalid response envelope.");
  }
  if (parsed.error) throw new Error("Wikimedia search service reported an error.");
  return parsed;
}

function makeSearchUrl(request) {
  const url = new URL(API_URL);
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  url.searchParams.set("formatversion", "2");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrnamespace", "6");
  url.searchParams.set("gsrlimit", String(Math.min(request.maxResults, 30)));
  url.searchParams.set("gsrsearch", request.description.trim().slice(0, 2000));
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|size|mime|extmetadata");
  url.searchParams.set("iiurlwidth", "640");
  return url.toString();
}

/**
 * Real Wikimedia Commons image search using the app's validated, DNS-pinned
 * native HTTP transport. This provider returns metadata only; it never
 * downloads the candidate file itself.
 */
export function createWikimediaCommonsImageSource({ transport } = {}) {
  if (!transport || typeof transport.request !== "function") {
    throw new TypeError("A secure native HTTP transport is required.");
  }

  return createResourceSourceAdapter({
    id: "wikimedia-commons",
    displayName: "Wikimedia Commons",
    async search(request, { signal } = {}) {
      if (request.resourceType !== "image") return [];
      if (typeof request.description !== "string" || !request.description.trim()) return [];

      const response = await transport.request(makeSearchUrl(request), {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": "DeliveryAssistant/0.1 (https://github.com/JUORD/Delivery-assistant-; Android resource search)"
        },
        maxBytes: MAX_RESPONSE_BYTES,
        timeoutMs: 15000,
        maxRedirects: 2,
        signal
      });
      if (response.status !== 200) throw new Error("Wikimedia search request failed.");
      const payload = parseJsonBody(response.body);
      const pages = payload.query?.pages;
      if (!Array.isArray(pages)) return [];

      const results = [];
      for (const page of pages) {
        if (!page || !Number.isSafeInteger(page.pageid) || typeof page.title !== "string") continue;
        const info = Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
        if (!info || typeof info.url !== "string" || typeof info.mime !== "string") continue;
        const extension = ALLOWED_MIME.get(info.mime.toLowerCase());
        if (!extension || !Number.isSafeInteger(info.size) || info.size < 1 || info.size > MAX_FILE_BYTES) continue;
        const title = cleanText(page.title.replace(/^File:/i, ""), 300);
        if (!title) continue;
        const metadata = info.extmetadata ?? {};
        const license = cleanText(metadata.LicenseShortName?.value, 120);
        const artist = cleanText(metadata.Artist?.value, 300);
        const description = cleanText(metadata.ImageDescription?.value, 1000);
        const pageTitle = page.title.replace(/ /g, "_");
        results.push({
          id: "wikimedia-" + page.pageid,
          sourceId: "wikimedia-commons",
          title,
          pageUrl: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(pageTitle).replace(/%3A/gi, ":"),
          downloadUrl: info.url,
          ...(description ? { description } : {}),
          format: extension,
          fileSizeBytes: info.size,
          metadata: {
            resourceType: "image",
            mimeType: info.mime.toLowerCase(),
            ...(license ? { license } : {}),
            ...(artist ? { artist } : {}),
            source: "Wikimedia Commons"
          },
          evidence: [
            { requirementKey: "resourceType", status: "confirmed", detail: "Wikimedia Commons image file." },
            { requirementKey: "format", status: "confirmed", detail: extension.toUpperCase() + " image." },
            { requirementKey: "license", status: license ? "confirmed" : "unknown", ...(license ? { detail: "License metadata: " + license } : {}) }
          ],
          discoveredAt: new Date().toISOString()
        });
        if (results.length >= request.maxResults) break;
      }
      return results;
    }
  });
}
