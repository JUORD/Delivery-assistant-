# Resource tool workflow integration

This module binds the four validated model-facing tool names to the existing application services. It does not create a network provider, bypass download approval, or expose filesystem paths.

## Flow

1. `search_resources` calls the registered search coordinator and stores candidate records in a bounded, expiring in-memory cache.
2. Search results returned to the model omit direct `downloadUrl` values. The app retains the original candidate.
3. `inspect_resource` accepts only a candidate from the active cache and delegates inspection to the trusted inspector. Its returned download binding is kept privately in memory.
4. `download_resource` requires a fresh successful inspection. The existing dispatcher must also receive a trusted `authorizeDownload` callback; model arguments cannot authorize themselves. The trusted download callback is responsible for invoking the already approval-gated download pipeline.
5. `get_local_resource` calls the verified local-resource access service and returns only an opaque, short-lived, read-only handle plus metadata. The app/AI transport must stream chunks through the service; the native token and file path are never returned.

## Limits and lifecycle

- Candidate cache defaults to 10 minutes and 500 entries; both are bounded.
- Inspected bindings are one-use and are discarded after a download attempt.
- A candidate that is missing or expired must be searched again.
- Local access handles are process-local and expire natively; app restart requires a new verified handle.
- This module does not implement a third-party search provider or the AI provider transport. Those remain separate integration tasks.
