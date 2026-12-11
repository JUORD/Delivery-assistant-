const EXTENSIONS = new Set(["glb", "png", "jpg", "jpeg"]);
let nextRequestId = 0;

function validateBinding(binding) {
  if (!binding || typeof binding !== "object" ||
      typeof binding.candidateId !== "string" || !binding.candidateId ||
      typeof binding.inspectedUrl !== "string" || !binding.inspectedUrl ||
      !EXTENSIONS.has(binding.expectedExtension) ||
      !Number.isSafeInteger(binding.maxBytes) || binding.maxBytes < 1 ||
      binding.maxBytes > 50 * 1024 * 1024) {
    throw new TypeError("Inspected download binding is invalid.");
  }
}

function validateDestination(destination, inspectedUrl) {
  if (!destination || typeof destination !== "object" ||
      typeof destination.url !== "string" || destination.url !== inspectedUrl ||
      typeof destination.hostname !== "string" ||
      !Array.isArray(destination.addresses) || destination.addresses.length < 1 ||
      destination.addresses.length > 16 ||
      destination.addresses.some(address => typeof address !== "string" || !address)) {
    throw new TypeError("The inspected URL could not be safely revalidated.");
  }
  const parsed = new URL(destination.url);
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== destination.hostname.toLowerCase() ||
      parsed.username || parsed.password || parsed.port && parsed.port !== "443" || parsed.hash) {
    throw new TypeError("The revalidated destination does not match the HTTPS policy.");
  }
  return Object.freeze({
    url: destination.url,
    hostname: destination.hostname.toLowerCase(),
    addresses: Object.freeze([...new Set(destination.addresses)])
  });
}

/**
 * One-hop, approval-gated download executor.
 *
 * Invoke only from a trusted UI confirmation callback. The executor
 * revalidates DNS after the press, creates and consumes a one-time approval
 * for the exact inspected binding, and only then starts one native GET hop.
 * Redirects are deliberately rejected; they require a new inspection and
 * explicit user approval for the new URL.
 */
export function createApprovedDownloadExecutor({ gate, guard, nativeClient } = {}) {
  if (!gate || typeof gate.issue !== "function" || typeof gate.consume !== "function") {
    throw new TypeError("A one-time download approval gate is required.");
  }
  if (!guard || typeof guard.validate !== "function") {
    throw new TypeError("A SafeUrlGuard instance is required.");
  }
  if (!nativeClient || typeof nativeClient.downloadToTempFile !== "function" ||
      typeof nativeClient.deleteTempFile !== "function") {
    throw new TypeError("A native streaming download client is required.");
  }

  return Object.freeze({
    async approveAndDownload(binding, { onApprovalConsumed } = {}) {
      validateBinding(binding);
      const frozenBinding = Object.freeze({
        candidateId: binding.candidateId,
        inspectedUrl: binding.inspectedUrl,
        expectedExtension: binding.expectedExtension,
        maxBytes: binding.maxBytes
      });

      // DNS is checked again after the user press, immediately before consent.
      const destination = validateDestination(
        await guard.validate(frozenBinding.inspectedUrl),
        frozenBinding.inspectedUrl
      );

      const approval = gate.issue(frozenBinding);
      const authorized = gate.consume({ token: approval.token, ...frozenBinding });
      if (!authorized) throw new Error("The download approval could not be verified.");
      if (onApprovalConsumed !== undefined && typeof onApprovalConsumed !== "function") {
        throw new TypeError("Approval-consumed callback is invalid.");
      }
      if (onApprovalConsumed) await onApprovalConsumed(Date.now());

      const requestId = "secure-http-" + (++nextRequestId);
      const response = await nativeClient.downloadToTempFile(Object.freeze({
        requestId,
        url: destination.url,
        hostname: destination.hostname,
        pinnedAddresses: destination.addresses,
        method: "GET",
        headers: Object.freeze({ accept: "*/*" }),
        timeoutMs: 30000,
        maxBytes: frozenBinding.maxBytes,
        automaticRedirects: false,
        expectedExtension: frozenBinding.expectedExtension
      }));

      if (!response || response.status !== 200 ||
          typeof response.tempFileToken !== "string" ||
          response.validatedExtension !== frozenBinding.expectedExtension ||
          !Number.isSafeInteger(response.byteCount) ||
          response.byteCount < 0 || response.byteCount > frozenBinding.maxBytes ||
          typeof response.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(response.sha256)) {
        if (typeof response?.tempFileToken === "string") {
          try { await nativeClient.deleteTempFile(response.tempFileToken); } catch { /* best-effort cleanup */ }
        }
        throw new Error("The native download did not return a validated temporary file.");
      }

      return Object.freeze({
        candidateId: frozenBinding.candidateId,
        inspectedUrl: frozenBinding.inspectedUrl,
        tempFileToken: response.tempFileToken,
        byteCount: response.byteCount,
        sha256: response.sha256,
        contentType: response.contentType ?? null,
        validatedExtension: response.validatedExtension
      });
    }
  });
}
