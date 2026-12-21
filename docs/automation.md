# Site automation

Sites can renew their login certificate without clicking through the portal, for example from a cron job. This page lists the endpoints that are stable for scripting. Approval stays manual: two IMI admins still approve every change.

## Prerequisites

- A certificate registered for login (`useForLogin`, approved). It is your only credential.
- Its private key, available to the script (used only for the TLS handshake, never sent to the API).
- Network access to the portal. The reverse proxy applies an IP allow list; your script must run from an allowed address.
- `curl`, `jq` and `openssl`, or the ready-made script `scripts/site-cert-renew.sh`.

## No certificate in your browser?

For the web UI the browser needs your DSF client certificate. Build a `.p12` from the certificate and its private key; both stay on your machine and the key is never uploaded to the portal:

```sh
openssl pkcs12 -export -legacy -in client.crt -inkey client.key -certfile ca-chain.pem -name "DSF client" -out dsf-client.p12
```

`-legacy` keeps the file importable on Windows and macOS (OpenSSL 3). Choose an export password. Import it:

- Windows (Edge/Chrome): double-click the file, Current User, store "Personal".
- macOS (Safari/Chrome/Edge): double-click the file, keychain "login".
- Firefox (all systems): Settings, Privacy & Security, Certificates, View Certificates, Your Certificates, Import.
- Linux Chrome: Settings, Privacy and security, Security, Manage certificates, Your certificates, Import.

Then close the browser completely (all windows; Edge may keep running in the background) or open a private window, reload and pick the certificate when asked. The sign-in page shows the same help.

## Authentication

Production runs behind mTLS. Present the client certificate on every request, not only on login.

```sh
BASE=https://dsf-management.example.org
C="--cert site.pem --key site.key"

TOKEN=$(curl -sS $C -X POST "$BASE/auth/client-cert-login" | jq -r .data.accessToken)
curl -sS $C -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/instances"
```

The access token lives 15 minutes and is bound to the certificate: a token used without the same certificate is refused.

## Endpoints

All responses have the form `{ "data": ... }`; errors `{ "error": { "code", "message" } }`.

| Call | Request | Response essentials |
|------|---------|---------------------|
| `POST /auth/client-cert-login` | none | `data.accessToken` |
| `GET /api/v1/instances` | none | `data[]` with `id` (a site login sees only its own instance) |
| `GET /api/v1/instances/:id/certificates` | none | `data[]` with `id`, `subject`, `thumbprint` (SHA-256), `thumbprintSha512`, `valid_until`, `publishInAllowlist`, `useForLogin` (no PEM) |
| `POST /api/v1/instances/:id/certificates` | `{ "pem": "<certificate PEM>" }` | the new certificate row (fields as above) |
| `POST /api/v1/instances/:id/certificates/:cid/renew` | `{ "pem": "<new certificate PEM>" }` | the new certificate row; the old row is replaced and the new one inherits its `publishInAllowlist` and `useForLogin` flags. Renewing a certificate that is published in the allow list with one that is not an OV certificate (no `O` or `C` in the subject) or is personal (S/MIME) is refused with HTTP 400 `CERT_NOT_OV` / `CERT_PERSONAL`; nothing is deleted and the old certificate stays published until it expires. Renewing a login-only certificate with such a certificate is allowed: it is stored with `publishInAllowlist: false` and the response carries `meta.loginOnlyReason` (`NOT_OV` or `PERSONAL`) |
| `PATCH /api/v1/instances/:id/certificates/:cid/purpose` | `{ "publishInAllowlist"?: bool, "useForLogin"?: bool }` | the updated row |
| `POST /api/v1/instances/:id/approval/submit` | none | `data.id`, `data.status` (`PENDING`) |
| `GET /api/v1/instances/:id/approval/status` | none | `data.status` (`PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`; `data` is `null` if there was never a request), `data.fourEyes.approvals` / `required` |

To find the row of your current certificate, compare `thumbprintSha512` with the lower-case hex of `openssl x509 -in site.pem -outform DER | openssl dgst -sha512 -r`.

## Errors that matter

| Code | HTTP | Meaning |
|------|------|---------|
| `NO_CLIENT_CERT` | 401 | No client certificate reached the portal (TLS or proxy setup). |
| `PROXY_NOT_TRUSTED` | 401 | Certificate headers arrived without the proxy secret (`X-Proxy-Auth`): the operator's proxy configuration is incomplete. |
| `CERT_NOT_REGISTERED` | 401 | The certificate is not an approved login certificate. |
| `RATE_LIMITED` | 429 | Too many requests; wait and retry (see below). |
| `PRIVATE_KEY_REJECTED` | 400 | The PEM contains a private key. Send the certificate only. |
| `INVALID_PEM`, `CA_CERTIFICATE_REJECTED` | 400 | Not a single end-entity certificate. |
| `CA_BLACKLISTED`, `CA_NOT_WHITELISTED` | 400 | The issuing CA is refused or not on the CA whitelist. |
| `CERT_REGISTERED_ELSEWHERE`, `CERT_BLOCKED` | 409 | The certificate belongs to another site or was blocked after an incident. |
| `CERTIFICATE_NOT_FOUND` | 400 | `:cid` does not belong to this instance. |
| `NO_PUBLISHED_CERTIFICATE` | 400 | On submit: certificates exist but none is published in the allow list. |
| `NO_CERTIFICATE` | 400 | On submit: an active site has not uploaded any certificate. Upload the public DSF certificate (PEM, no private key) and publish it in the allow list first. |
| `APPROVAL_ALREADY_PENDING` | 400 | On submit: a request is already open; nothing to do. |
| `INSTANCE_REMOVED` | 400 | The site was removed by two admins and can no longer be approved. |

## Rate limits

Defaults, per 15 minutes unless noted (configurable by the operator):

- `/auth/client-cert-login`: 120 per certificate, plus 30 failed attempts per IP.
- `/api/*`: 100 per minute per user.

A daily or weekly renewal check stays far below both. Log in once per run and reuse the token.

## Renewal timing

The new certificate becomes a login certificate only after approval. Until then, and until it expires, the old certificate keeps working. So:

1. Obtain the replacement certificate well before the old one expires, 30 days by default in the script (`--days`).
2. Run the renewal: register the new certificate with `renew` and submit the approval request. The script first reads the approval status and stops with exit code `3` while a request is pending ("an approval request is pending; ask an admin to decide or withdraw it first"), because submitting again would supersede it.
3. Wait for two admins to approve. Plan for several working days.
4. After approval, switch your service over to the new certificate and key.

If the old certificate expires before approval, automation can no longer log in; renew through the portal with an admin's help instead.

## What stays manual

- The approval itself (two IMI admins, four-eyes).
- Obtaining the replacement certificate from your CA and deploying it.
- Anything that is not listed above.

## Script

```sh
scripts/site-cert-renew.sh --base-url "$BASE" --cert site.pem --key site.key \
    --new-cert new.pem [--days 30] [--force] [--instance <id>] [--dry-run] [--no-submit]
```

It exits `0` on success or when nothing is due, `1` on usage errors, `2` on authentication or network errors, `3` when the API rejects a request or an approval request is already pending (nothing is renewed then), and `4` when the instance is ambiguous or the current certificate is not registered. Tokens and PEM contents are never printed.

## Stability

The endpoints, request fields and response fields listed on this page stay backward compatible: fields are only added, not renamed or removed. A breaking change is announced in the changelog and release notes first. The contract is guarded by the test `backend/src/__tests__/api/automation-contract.test.ts`.
