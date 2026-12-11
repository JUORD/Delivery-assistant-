# Approved image download UI

The Android app now connects inspected Wikimedia image candidates to the existing persistent download pipeline.

## User flow

1. Search Wikimedia Commons for PNG/JPEG image metadata.
2. Inspect a selected candidate with a bounded HTTPS HEAD request.
3. Review the displayed file name, size, MIME type, and license metadata.
4. Press the download action and explicitly confirm in the native Android alert.
5. Only after confirmation, invoke the approval-gated executor.
6. Stream the file to private staging, validate file signature/type/size/hash, promote it atomically into app-private storage, and mark the SQLite row AVAILABLE.
7. Refresh the local library.

The download service uses a native SecureRandom token factory for operation/resource IDs and one-time approval tokens. It uses the existing quota reservation, staging cleanup, SQLite lifecycle, and native promotion paths.

## Limits

- This screen supports Wikimedia Commons PNG/JPEG images only.
- License metadata is informational; the user must review the actual license terms before use.
- No live AI model connection is present yet.
- Real-device network, provider, and download testing is still required.
