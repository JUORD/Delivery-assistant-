# Wikimedia Commons image search provider

The provider performs real metadata search against the fixed Wikimedia Commons API endpoint. It is deliberately limited to PNG and JPEG image resources supported by the current verified download pipeline.

## Security boundary

- All HTTP requests are delegated to the injected secure native transport. The provider does not call `fetch`, resolve DNS, or follow redirects itself.
- API responses are capped at 2 MiB and candidate file metadata is capped at 50 MiB.
- Only PNG and JPEG results are emitted; SVG and other formats are skipped.
- The provider returns metadata and a candidate download URL only to the app-side source adapter. The model-facing handler removes the direct download URL.
- No candidate file is downloaded by this provider.
- Wikimedia license and artist metadata are surfaced when available. A missing license is explicitly marked unknown; it must not be treated as permission to use the file.

## Current limitation

This is a real image search source, not a universal provider for 3D models, audio, video, documents, or software. A separate provider is needed for those types.
