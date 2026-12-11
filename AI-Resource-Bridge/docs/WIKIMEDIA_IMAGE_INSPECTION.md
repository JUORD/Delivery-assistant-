# Wikimedia image inspection

The Wikimedia image inspector performs a secure native `HEAD` request after the user/model selects a search candidate.

It accepts only PNG/JPEG, requires a valid positive Content-Length that exactly matches the search result, and enforces the 50 MiB resource cap. The secure transport validates DNS, pins public IPv4 addresses, and checks every redirect hop. The resulting binding contains the final inspected HTTPS URL and is intended for the existing one-time approval-gated download executor.

The inspector does not download the image body and does not treat license metadata as a usage permission. License terms remain visible for a human decision.
