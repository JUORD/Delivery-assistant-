import { createStagingCleanupPlan } from "./staging-cleanup-policy.mjs";

/**
 * Executes a bounded cleanup plan using only opaque tokens returned by the
 * native app-private staging directory. The native layer revalidates every
 * token and canonical path at deletion time.
 */
export function createStagingCleanupService({ repository, storageClient } = {}) {
  if (!repository || typeof repository.listProtectedStagingTokens !== "function") {
    throw new TypeError("A staging-protection repository is required.");
  }
  if (!storageClient || typeof storageClient.listStagingFiles !== "function" ||
      typeof storageClient.deleteTempFile !== "function") {
    throw new TypeError("Native staging list and delete methods are required.");
  }

  return Object.freeze({
    async cleanup({ now = Date.now(), maxAgeMs, maxItems = 32 } = {}) {
      const [entries, protectedTokens] = await Promise.all([
        storageClient.listStagingFiles(),
        repository.listProtectedStagingTokens()
      ]);
      const plan = createStagingCleanupPlan({
        entries,
        protectedTokens,
        now,
        ...(maxAgeMs === undefined ? {} : { maxAgeMs }),
        maxItems
      });

      let deleted = 0;
      let failed = 0;
      for (const candidate of plan.candidates) {
        try {
          if (await storageClient.deleteTempFile(candidate.token)) deleted += 1;
          else failed += 1;
        } catch {
          failed += 1;
        }
      }

      return Object.freeze({
        inspected: plan.inspectedCount,
        eligible: plan.candidates.length + plan.skippedEligible,
        deleted,
        failed,
        skippedEligible: plan.skippedEligible,
        protected: protectedTokens.length
      });
    }
  });
}
