#!/usr/bin/env python3
"""Validate a Firebase service-account secret pasted raw or Base64.

Reads FIREBASE_SA_JSON_B64 (same GitHub secret name; raw JSON is accepted
for easy mobile setup) and writes the validated JSON to
/tmp/otlobha-firebase-sa.json for the deploy workflow to sync into
Secret Manager. Never prints the secret value.
"""
import base64
import binascii
import json
import os
import sys

raw = os.environ.get("FIREBASE_SA_JSON_B64", "").strip()
if not raw:
    print("::error::FIREBASE_SERVICE_ACCOUNT_JSON_B64 is empty.", file=sys.stderr)
    sys.exit(1)

if raw.startswith("{"):
    decoded = raw.encode("utf-8")
else:
    try:
        decoded = base64.b64decode("".join(raw.split()), validate=True)
    except (binascii.Error, ValueError):
        print(
            "::error::Secret is neither raw service-account JSON nor valid Base64.",
            file=sys.stderr,
        )
        sys.exit(1)

try:
    data = json.loads(decoded.decode("utf-8"))
except Exception:
    print("::error::Secret is not valid JSON.", file=sys.stderr)
    sys.exit(1)

assert all(data.get(k) for k in ("project_id", "client_email", "private_key")), (
    "Invalid Firebase SA JSON"
)
with open("/tmp/otlobha-firebase-sa.json", "wb") as fh:
    fh.write(decoded)
print("Validated Firebase Admin SA for project_id=" + str(data["project_id"]))
