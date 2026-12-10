/**
 * Fail-closed URL safety checks for public web resource discovery.
 *
 * This module validates URLs and DNS answers but does not perform network
 * requests. The eventual transport must connect to a validated address (or
 * use an equivalent DNS-pinning mechanism) to prevent DNS-rebinding races.
 */
const IPV4_BLOCKED = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]
];

function parseIPv4(value) {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some(part =>
    !/^\d{1,3}$/.test(part) || (part.length > 1 && part.startsWith("0"))
  )) return null;
  const octets = parts.map(Number);
  if (octets.some(n => n < 0 || n > 255)) return null;
  return octets;
}

function ipv4ToNumber(octets) {
  return (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]) >>> 0;
}

function isInCidr(address, network, prefix) {
  const ip = parseIPv4(address);
  const base = parseIPv4(network);
  if (!ip || !base) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToNumber(ip) & mask) === (ipv4ToNumber(base) & mask);
}

export function isPublicIPv4(address) {
  if (!parseIPv4(address)) return false;
  return !IPV4_BLOCKED.some(([network, prefix]) => isInCidr(address, network, prefix));
}

function normalizeHost(hostname) {
  return hostname.toLowerCase().replace(/\.$/, "");
}

function isBlockedHostname(hostname) {
  return hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".home.arpa");
}

function parsePublicUrl(input, { allowHttp }) {
  if (typeof input !== "string" || input.length > 2048) {
    throw new TypeError("URL must be a string no longer than 2048 characters.");
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new TypeError("URL is malformed.");
  }
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) {
    throw new TypeError("Only HTTPS URLs are allowed by this policy.");
  }
  if (url.username || url.password) throw new TypeError("URLs containing credentials are forbidden.");
  if (url.port && url.port !== "443" && !(allowHttp && url.port === "80")) {
    throw new TypeError("Non-standard URL ports are forbidden.");
  }
  if (!url.hostname) throw new TypeError("URL hostname is required.");
  const hostname = normalizeHost(url.hostname);
  if (hostname.includes(":")) throw new TypeError("IPv6 destinations are not supported by this guard yet.");
  if (isBlockedHostname(hostname)) throw new TypeError("Local and internal hostnames are forbidden.");
  // Keep the URL host identical to the normalized host used for DNS pinning.
  url.hostname = hostname;
  url.hash = "";
  return { url, hostname };
}

/**
 * resolveHost must return every A/AAAA address for the hostname.
 * This initial guard intentionally accepts only public IPv4 answers.
 */
export function createSafeUrlGuard({ resolveHost, allowHttp = false, maxRedirects = 5 } = {}) {
  if (typeof resolveHost !== "function") throw new TypeError("A trusted DNS resolver is required.");
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > 10) {
    throw new TypeError("maxRedirects must be an integer from 0 to 10.");
  }

  async function validate(input) {
    const { url, hostname } = parsePublicUrl(input, { allowHttp });
    const literal = parseIPv4(hostname);
    const addresses = literal ? [hostname] : await resolveHost(hostname);
    if (!Array.isArray(addresses) || addresses.length === 0 || addresses.length > 32) {
      throw new TypeError("DNS resolution returned no usable addresses.");
    }
    for (const address of addresses) {
      if (!isPublicIPv4(address)) {
        throw new TypeError("Destination resolves to a non-public or unsupported IP address.");
      }
    }
    return Object.freeze({
      url: url.toString(),
      hostname,
      addresses: Object.freeze([...new Set(addresses)])
    });
  }

  async function validateRedirectChain(initialUrl, redirects = []) {
    if (!Array.isArray(redirects) || redirects.length > maxRedirects) {
      throw new RangeError("Redirect limit exceeded.");
    }
    const visited = new Set();
    const chain = [];
    for (const candidateUrl of [initialUrl, ...redirects]) {
      const checked = await validate(candidateUrl);
      if (visited.has(checked.url)) throw new TypeError("Redirect loop detected.");
      visited.add(checked.url);
      chain.push(checked);
    }
    return Object.freeze(chain);
  }

  return Object.freeze({ validate, validateRedirectChain });
}
