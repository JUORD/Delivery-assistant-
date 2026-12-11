# Trusted Download Confirmation UI

## Purpose

`components/DownloadApprovalCard.tsx` provides a reusable, explicit confirmation surface for a resource that has already been inspected. It displays the source label, exact inspected URL, expected file format, and maximum permitted byte count.

## Trust boundary

- The model cannot invoke this component's button callback or supply a trusted approval token.
- The parent application must render this card only after inspection has produced a frozen binding.
- `onApprove` is called only by the explicit user press handler. The component freezes a copy of the four binding fields before passing it to the parent.
- The parent callback must issue the one-time approval using the native cryptographic token factory and consume it immediately before invoking the native download operation.
- The parent must bind the download to the same candidate ID, exact inspected URL, extension, and byte limit. It must not accept a replacement URL from model arguments after approval.
- Do not persist approval tokens. On cancellation, navigation away, or app teardown, revoke or clear any still-pending approval.
- A UI press is not evidence that the download succeeded. The parent must report success only after the native download and validation complete.

## Current integration status

This component is a UI building block only. The current application has no live provider-backed candidate inspection flow, so this card is intentionally not mounted in `App.tsx` and does not create a fake downloadable candidate. Wiring it into the app is a separate step after the inspection and download orchestration contracts are connected.

## Limitations

This component does not verify URLs, resolve DNS, inspect file signatures, authorize network access, or perform downloads. Those responsibilities remain in the security and native transport layers.
