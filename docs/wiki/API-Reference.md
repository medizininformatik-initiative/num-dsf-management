# API Reference

This document enumerates every HTTP endpoint exposed by the backend (`backend/src/routes/*.ts`), mounted as configured in `backend/src/app.ts`.

All successful JSON responses use the envelope `{ data, error, meta }` (`error` is `null` on success, `meta` is present only where noted). Error responses are `{ error: { code, message, details? } }`. Validation failures return `400` with `code: "VALIDATION"`; unknown routes return `404` with `code: "NOT_FOUND"`.

## Auth column legend

| Marker | Meaning |
|--------|---------|
| public | No middleware; open endpoint (OTP-rate-limited where noted) |
| requireAuth | Valid JWT Bearer access token |
| requireAdmin | `requireAuth` + `requireImiAdmin` (IMI operator) |
| requireOwner | `requireAuth` + `requireInstanceOwnership` (caller owns `:instanceId`, or is admin) |
| requireTotp | A valid live TOTP code in the body (in addition to the JWT) |
| mTLS | Client-certificate thumbprint match (no JWT) |

---

## Auth

Mounted at `/auth`. All endpoints are `public` and Redis-rate-limited (5 req / 15 min per IP), except where the limiter is skipped in test/dev.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | /auth/request-otp | public | Send a 6-digit OTP by email if the address is whitelisted. Always 200 (no enumeration). |
| POST | /auth/verify-otp | public | Verify OTP, return a short-lived `tempToken`. |
| POST | /auth/setup-totp | public | First login: return TOTP QR code. Refuses (409) if TOTP already enabled. |
| POST | /auth/confirm-totp | public | Confirm TOTP after setup, create session, return access token + backup codes. |
| POST | /auth/verify-totp | public | Verify TOTP on subsequent logins, create session. |
| POST | /auth/refresh | public | Exchange refresh-token cookie for a new access token. |
| POST | /auth/client-cert-login | mTLS | Authenticate by registered client-certificate fingerprint, create session. `401 NO_CLIENT_CERT` without a certificate, `401 PROXY_NOT_TRUSTED` when certificate headers arrive without a valid `X-Proxy-Auth` (proxy misconfigured). |
| POST | /auth/logout | public | Revoke refresh token (Redis) and clear cookie. With `AUTH_MODE=cert` the token is revoked only when the request carries the session's own certificate. |
| POST | /auth/dev-login | public | Dev/CI only — registered solely when `NODE_ENV != production` and `DEV_AUTO_LOGIN=true`; otherwise 404. |
| GET | /auth/me | requireAuth | Return `{ email, isAdmin }` of the current user. |

Notes:
- `request-otp` body `{ email }`; `verify-otp` body `{ email, code }` → `{ tempToken }`.
- `setup-totp` body `{ tempToken }` → `{ qrCodeUrl }` (secret is never returned).
- `confirm-totp` / `verify-totp` body `{ tempToken, code }` → `{ accessToken, backupCodes? }`; refresh token set as httpOnly cookie scoped to `/auth`.
- `refresh` reads the `refreshToken` cookie → `{ accessToken }`.

---

## Instances

Mounted at `/api/v1/instances`. All endpoints `requireAuth`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances | requireAuth | List instances owned by the user (admins see all). |
| POST | /api/v1/instances | requireAuth | Create a new instance (201). |
| GET | /api/v1/instances/:id | requireAuth | Fetch a single instance (404 if not visible). |
| PUT | /api/v1/instances/:id/label | requireAuth | Rename instance. Body `{ label }` (1–255 chars); 403 if not owner. |
| PUT | /api/v1/instances/:id/archive | requireAuth (owner session) | Archive the instance. 403 for a site login or a non-owner. |
| PUT | /api/v1/instances/:id/unarchive | requireAuth (owner session) | Restore an archived instance. |
| DELETE | /api/v1/instances/:id | requireAuth (owner session) + step-up | Delete an instance that was never approved or published → `{ deleted: true }`; otherwise `409 INSTANCE_HAS_HISTORY` (archive it instead). |

---

## Organization

Mounted at `/api/v1/instances/:instanceId/organization`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/organization | requireOwner | Get the organization for the instance. |
| PUT | /api/v1/instances/:instanceId/organization | requireOwner | Upsert the organization. |
| POST | /api/v1/instances/:instanceId/organization/request-removal | requireOwner | Submit a removal approval request. |

PUT body (`upsertOrganizationSchema`): `{ identifier (FQDN), name, email, active?, addressLine?, postalCode?, city?, countryCode?, clientCertThumbprint?, totpCode? }`. Changing `clientCertThumbprint` on your own org requires a 6-digit `totpCode` (else `TOTP_REQUIRED`/`TOTP_INVALID`). An admin editing another user's org cannot modify the thumbprint (`FORBIDDEN_THUMBPRINT_WRITE`).

---

## Contacts

Mounted at `/api/v1/instances/:instanceId/contacts`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/contacts | requireOwner | List contacts. |
| POST | /api/v1/instances/:instanceId/contacts | requireOwner | Create a contact (201). |
| PUT | /api/v1/instances/:instanceId/contacts/:cid | requireOwner | Update a contact. |
| DELETE | /api/v1/instances/:instanceId/contacts/:cid | requireOwner | Delete a contact → `{ deleted: true }`. |
| POST | /api/v1/instances/:instanceId/contacts/:cid/resend-verification | requireOwner | Mail a fresh verification link (the previous one stops working). |
| POST | /api/v1/contact-verification/confirm | public | Confirm a contact's e-mail address with the one-time token from the mail. |

Create/update body (`createContactSchema`): `{ types: ["MEDIC"|"DSF_ADMIN"|"SECURITY"] (≥1), email, name?, phone?, addressLine?, city?, postalCode?, countryCode? }`.

E-mail verification: creating a contact, changing its address (which also resets `email_validated`) and "resend" each mail a link to `${FRONTEND_URL}/verify-contact?token=…`. The token is valid 7 days, works once, and only its SHA-256 hash is kept (Redis `contactverify:`). A failing mail never fails create/update; `resend-verification` answers an error instead. `POST /contact-verification/confirm` takes `{ token }`, is limited to 10 requests per 15 minutes per IP and answers `{ data: { organizationName } }`, or 400 `TOKEN_INVALID_OR_EXPIRED` for an unknown, expired or used token, a deleted contact or an address changed since the mail was sent.

---

## Endpoints

Mounted at `/api/v1/instances/:instanceId/endpoints`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/endpoints | requireOwner | List endpoints. |
| POST | /api/v1/instances/:instanceId/endpoints | requireOwner | Create an endpoint (201). |
| PUT | /api/v1/instances/:instanceId/endpoints/:eid | requireOwner | Update an endpoint. |
| DELETE | /api/v1/instances/:instanceId/endpoints/:eid | requireOwner | Delete an endpoint → `{ deleted: true }`. |

Create body (`createEndpointSchema`): `{ identifier, address (URL), name?, ipAddresses?: [{ ip (IPv4), isFhir?, isBpe? }] }`. Update body is the same fields, all optional.

---

## Certificates

Mounted at `/api/v1/instances/:instanceId/certificates`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/certificates | requireOwner | List certificates; each row carries, derived from the PEM (never returned), `validFrom`, `subjectDn`, `sanDns` and `possessionVerifiedAt`. |
| GET | /api/v1/instances/:instanceId/certificates/expiring | requireOwner | Certificates expiring within 90 days. |
| POST | /api/v1/instances/:instanceId/certificates/preview | requireOwner | Parse a PEM without storing it (subject, expiry, DSF fingerprint, issuer checks). |
| POST | /api/v1/instances/:instanceId/certificates | requireOwner | Upload a PEM certificate (201). |
| DELETE | /api/v1/instances/:instanceId/certificates/:cid | requireOwner | Delete a certificate → `{ deleted: true }`. |
| POST | /api/v1/instances/:instanceId/certificates/:cid/renew | requireOwner | Replace/renew a certificate's PEM; the new certificate inherits the purpose flags. |
| POST | /api/v1/instances/:instanceId/certificates/:cid/verify-possession | requireOwner | Proof of private-key possession: the browser must present certificate `:cid` as TLS client certificate on this request (read from the trusted proxy headers `X-Client-Cert` / `X-Client-Verify` / `X-Proxy-Auth`). Sets `possessionVerifiedAt` and returns the certificate. `409 NO_CLIENT_CERTIFICATE` when none is presented, `409 CLIENT_CERTIFICATE_MISMATCH` when it is another certificate, `404 CERTIFICATE_NOT_FOUND`. A certificate login sets the same timestamp. Informational: not part of the approval snapshot. |
| PATCH | /api/v1/instances/:instanceId/certificates/:cid/purpose | requireOwner | Body `{ publishInAllowlist?, useForLogin? }` (at least one): per certificate, publish the thumbprint in the allow list and/or use it for login → the certificate (also carries both flags in the list). Applies with the next approved request (the approval snapshot stores both). Switching publishing on for a certificate that is not an OV certificate or is a personal one fails with `CERT_NOT_OV` / `CERT_PERSONAL` (HTTP 400, `error.details` names the certificate), unless the last approved request already publishes it (`publishedInApprovedAllowList: true` in the list); such certificates carry `allowListIneligibleReason` (`NOT_OV` / `PERSONAL`, else `null`) in the list, and an upload or renewal of one answers with `meta.loginOnlyReason` and stores it with `publishInAllowlist: false`. Submitting an approval fails with `NO_PUBLISHED_CERTIFICATE` when certificates exist but none is published, and with `NO_CERTIFICATE` when an active site has not uploaded any certificate (thumbprints of an earlier import are not enough). |

POST body (`createCertificateSchema`): `{ pem }` — must contain `-----BEGIN CERTIFICATE-----`. PEM containing private-key material is rejected with `400 PRIVATE_KEY_REJECTED`; PEM content is never logged.

---

## Memberships

Mounted at `/api/v1/instances/:instanceId/memberships`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/memberships | requireOwner | List memberships. |
| POST | /api/v1/instances/:instanceId/memberships | requireOwner | Create a membership (201). |
| PUT | /api/v1/instances/:instanceId/memberships/:mid | requireOwner | Update a membership. |
| DELETE | /api/v1/instances/:instanceId/memberships/:mid | requireOwner | Soft-delete a membership → `{ deleted: true }`. |

Create body (`createMembershipSchema`): `{ parentOrganization, endpointId, roles: string[] (≥1) }`. Roles are DSF organization-role codes (UAC, COS, CRR, DIC, DMS, DTS, HRP, TTP, AMS, ASP, SPR, TSP, PPH, BIO); some parents allow only a subset (e.g. `eyematics.org`: DIC, AMS; `omi.medizininformatik-initiative.de`: AMS, DIC, DTS, CRR), others all 14. A role not allowed for the (new) parent is rejected with `INVALID_ROLES`, on create and on update when roles or parent change. Update fields all optional.

---

## Approval (tenant side)

Mounted at `/api/v1/instances/:instanceId/approval`. All endpoints `requireOwner`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | /api/v1/instances/:instanceId/approval/submit | requireOwner | Submit the instance for approval. |
| POST | /api/v1/instances/:instanceId/approval/withdraw | requireOwner | Withdraw the PENDING request (status `WITHDRAWN`, audit `WITHDRAW`). `409 NOT_PENDING` when no request is pending or an admin decision won the race. Partial four-eyes approvals on it never count later. |
| GET | /api/v1/instances/:instanceId/approval/status | requireOwner | Current approval status, including `submitted_by`, `submitted_by_admin` and `fourEyes: { approvals, required, silentConsentAt, secondApprovalRequired }` (`silentConsentAt` is null when a second approval is required). |
| GET | /api/v1/instances/:instanceId/approval/history | requireOwner | Approval-request history (last 20) with `decisions: [{ admin_email, decision, signed_at }]` per request, i.e. the deciding admins. |

### Allow-list freshness

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/allow-list/freshness | requireOwner (an org-scoped session: its own instance only) | Has the site obtained the current allow-list version? → `{ data: { currentVersion, currentPublishedAt, lastObtainedVersion, lastObtainedAt, via, outdated } }`. `via` is `DSF` (the site's DSF fetched `/fhir/Bundle/...` over mTLS, 200 or 304 with a matching ETag) or `PORTAL` (downloaded in the GUI); the version never decreases. `outdated` is true when a version is published, the instance has an approved request and at least one endpoint, and the site never obtained a version or only an older one. Drives the shimmer and red dot on the download button. |

---

## Incidents

Mounted at `/api/v1/incidents`. All `requireAuth`. Admins see every incident;
other users see the ones that were confirmed and their own reports. The
description and the reporter are returned only to admins and the reporter.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/incidents/organizations | requireAuth | Sites (identifier, name) for the report form: all for admins, otherwise the approved active sites plus the caller's own. |
| GET | /api/v1/incidents | requireAuth | Visible incidents, open ones first. |
| GET | /api/v1/incidents/:id | requireAuth | Incident, timeline events and hash-chain check `{ valid, brokenAt, tamperedFields }`. |
| POST | /api/v1/incidents | requireAuth, rate-limited | Report. Body `{ organizationId?, title, description, escalationLevel (1-3), detectedAt?, dpoInformed?, zulipUrl? }` (201); title without control characters, `detectedAt` (the time the site became aware, "Kenntnis erlangt am") not in the future and at most one year back. Mails all admins. |
| PUT | /api/v1/incidents/:id/nis2/:stage/fields | requireAuth | Save the report fields of `EARLY_WARNING` (`suspectedMalicious`, `crossBorder` as `yes`/`no`/`unknown`, `affectedServices`), `NOTIFICATION` (`severity` low/medium/high/critical, `impact`, optional `iocs`) or `FINAL_REPORT` / `PROGRESS_REPORT` (`rootCause`, `mitigation`, `crossBorderFinal`; one set shared by both). A draft: any subset, an empty text clears a field, unknown keys give 400. Only for admins, the reporter and users of the affected site; refused (409) once the stage is ticked and on a false alarm. The event and audit entry carry field names only. `INTERIM_REPORT` has no fields (400 `NIS2_STAGE_WITHOUT_FIELDS`). |
| POST | /api/v1/incidents/:id/nis2/interim-request | requireAuth | `{ requestedAt }` (ISO date-time, not in the future): the BSI asked for an interim report (Zwischenmeldung); admins, the reporter, users of the affected site. A new request before the tick replaces the date. |
| POST | /api/v1/incidents/:id/nis2/:stage | requireAuth | Tick "reported to BSI" for `EARLY_WARNING`, `NOTIFICATION`, `INTERIM_REPORT`, `PROGRESS_REPORT` or `FINAL_REPORT` (same callers). 422 `NIS2_FIELDS_INCOMPLETE` (`error.details.missing`) while required fields of the stage are empty; 409 `INTERIM_NOT_REQUESTED` before the BSI request is recorded; 409 `STAGE_NOT_DUE` for a progress report that is not due; 409 on a false alarm. The responses list the stages in the order of BSIG 32 with `dueAt` (null for the interim report and for a final report waiting for the closure), `provisional` (final report counted from the 72 h deadline) and, for callers who may see them, `fields`. A closed incident still takes its final report. |
| POST | /api/v1/incidents/:id/dpo-informed | requireAuth | Tick "data protection officer informed" (same callers). |

## Admin

### Approval

Mounted at `/api/v1/admin/approval`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/approval/pending | requireAdmin | List pending requests, enriched with collected signatures and a `risk` assessment: `{ level: "LOW"\|"MEDIUM"\|"HIGH", score, firstRequest, findings: [{ code, severity: "info"\|"low"\|"medium"\|"high", weight, params }] }` (findings sorted by severity, highest first; rules in the Admin Guide). `risk` is `null` if the assessment could not be computed; an unreadable snapshot yields the single finding `SNAPSHOT_UNREADABLE`. Each entry carries `submitted_by` and `submitted_by_admin`; only approvals of current, unlocked admins are listed. |
| POST | /api/v1/admin/approval/:rid/approve | requireAdmin + requireTotp | Approve a request (4-eyes; same-site/double-decision guarded). A request submitted from an admin session needs two approvals from different sites and has no silent consent; the submitting admin may give one. Body `{ totpCode }`. `409 APPROVAL_WITHOUT_THUMBPRINT` when the request is for an active site but publishes no thumbprint (reject it and ask the site to upload its certificate and resubmit). |
| POST | /api/v1/admin/approval/:rid/reject | requireAdmin + requireTotp | Reject a request. Body `{ totpCode, comment? }`. |

### Users (whitelist)

Mounted at `/api/v1/admin/users`. All `requireAdmin`; writes also `requireTotp`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/users | requireAdmin | List whitelist entries + admin grants. Each entry carries `organizations: [{ identifier, name }]`, the organizations of the instances the user owns (archived included, removed excluded), ordered by identifier; `[]` when there are none. |
| POST | /api/v1/admin/users | requireAdmin + requireTotp | Add an email to the whitelist. Body `{ email, totpCode }` (201). |
| POST | /api/v1/admin/users/:email/lock | requireAdmin + requireTotp | Lock an account. Body `{ reason?, totpCode }`. An admin's approvals on open requests are withdrawn. |
| POST | /api/v1/admin/users/:email/unlock | requireAdmin + requireTotp | Unlock an account. Body `{ totpCode }`. Withdrawn approvals are not restored. |
| POST | /api/v1/admin/users/:email/demote | requireAdmin + requireTotp | Remove admin grant. Body `{ totpCode }`. |
| DELETE | /api/v1/admin/users/:email | requireAdmin + requireTotp | Remove from whitelist. Body `{ totpCode }`. |

### Promotions (4-eyes admin grants)

Mounted at `/api/v1/admin/promotions`. All `requireAdmin`; writes also `requireTotp`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/promotions | requireAdmin | List pending promotion requests. |
| POST | /api/v1/admin/promotions | requireAdmin + requireTotp | Create a promotion request. Body `{ targetEmail, totpCode }` (201). |
| POST | /api/v1/admin/promotions/:id/approve | requireAdmin + requireTotp | Approve (must be a different admin from a different site). Body `{ totpCode }`. `409 REQUESTER_NOT_ADMIN` when the requester is locked or no longer admin. |
| POST | /api/v1/admin/promotions/:id/reject | requireAdmin + requireTotp | Reject. Body `{ reason?, totpCode }`. |
| POST | /api/v1/admin/promotions/:id/cancel | requireAdmin + requireTotp | Cancel a pending request. Body `{ totpCode }`. |

### CA Blacklist

Mounted at `/api/v1/admin/ca-blacklist`. All `requireAdmin`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/ca-blacklist | requireAdmin | Return `{ blacklist, knownCas }` (known CAs = Mozilla cache picker). |
| POST | /api/v1/admin/ca-blacklist | requireAdmin | Add an entry. Body `{ subjectDn, fingerprint? (64-hex), reason? }` → `{ id }` (201). |
| DELETE | /api/v1/admin/ca-blacklist/:id | requireAdmin | Remove an entry → `{ deleted: true }`. |

### CA Whitelist

Mounted at `/api/v1/admin/ca-whitelist`. All `requireAdmin`; writes need the step-up (TOTP code, or the re-presented client certificate in certificate sessions).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/ca-whitelist | requireAdmin | Return `{ whitelist, enforced }`; `enforced` mirrors `CA_WHITELIST_ENFORCE`. |
| POST | /api/v1/admin/ca-whitelist | requireAdmin + step-up | Add an entry. Body `{ subjectDn, kind? (CLIENT, SERVER), fingerprint? (64-hex), reason?, totpCode? }` → `{ id }` (201, 409 if listed). |
| DELETE | /api/v1/admin/ca-whitelist/:id | requireAdmin + step-up | Remove an entry → `{ deleted: true }` (404 if unknown). |

Adding a whitelisted CA to the blacklist returns `409 CA_WHITELISTED`. Certificates returned by `/api/v1/instances/:id/certificates` carry `issuerDn` and `issuerTrusted`.

### Login Certificates

Mounted at `/api/v1/admin/organizations`. All `requireAdmin`; writes need the step-up (TOTP code, or the re-presented client certificate in certificate sessions). Every change is audited as `ORGANIZATION`/`UPDATE` with `diff_json.action = 'login_certificate'`. A login through an enabled certificate yields a session scoped to that organization's instance (never admin).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/organizations/:identifier/login-certificates | requireAdmin | Login certificates of the organization: `[{ fingerprint, certificateId, source, createdBy, createdAt, uploadedByClinic }]`. |
| POST | /api/v1/admin/organizations/:identifier/login-certificates | requireAdmin + step-up | Enable an uploaded certificate of the organization as login certificate. Body `{ certificateId, totpCode? }` (SHA-512 computed server-side) → 201. `409 NOT_CLINIC_UPLOADED` unless the clinic itself uploaded the certificate (an admin upload or unknown origin never qualifies), `409 ADMIN_CERTIFICATE` for an admin certificate, `409 FINGERPRINT_IN_USE` if another organization uses it, `404` for an unknown organization or certificate. |
| DELETE | /api/v1/admin/organizations/:identifier/login-certificates/:fingerprint | requireAdmin + step-up | Remove a login entry (also fingerprint-only entries from onboarding) → `{ deleted: true }`. Also switches off the site's "for login" mark: the certificate signs in again only after the site switches it on and a new request is approved, or an admin enables it afterwards. |
| POST | /api/v1/admin/users/:email/certificates | requireAdmin + step-up | Four-eyes: REQUEST an admin certificate for a colleague. Body `{ pem, label?, totpCode? }` → 201 `{ id, status: "PENDING" }`; nothing becomes active. Same validation as an upload plus `409 REQUEST_ALREADY_PENDING`. |
| GET | /api/v1/admin/me/certificates | requireAdmin | The caller's admin certificates; `current` marks the one presented on this request. |
| POST | /api/v1/admin/me/certificates/preview | requireAdmin | Parse a PEM without storing it. Body `{ pem }`. |
| POST | /api/v1/admin/me/certificates | requireAdmin + fresh TOTP | Add an own admin certificate. Body `{ pem, label?, totpCode }` (201). |
| PATCH | /api/v1/admin/me/certificates/:id | requireAdmin | Set or clear the label. Body `{ label }`. |
| DELETE | /api/v1/admin/me/certificates/:id | requireAdmin + fresh TOTP | Remove an own admin certificate → `{ deleted: true }`. |
| GET | /api/v1/admin/admin-certificates | requireAdmin | All admin certificates. |
| DELETE | /api/v1/admin/users/:email/certificates/:id | requireAdmin + fresh TOTP | Remove another admin's certificate at once (not your own: `USE_SELF_SERVICE`); the affected and all other admins are mailed. |
| GET | /api/v1/admin/admin-cert-requests | requireAdmin | Pending and recently decided certificate requests (never the PEM). |
| POST | /api/v1/admin/admin-cert-requests/:id/approve | requireAdmin + step-up | Third admin from a different site than the requester activates the certificate. `403 SELF_APPROVE` / `TARGET_APPROVE` / `SAME_SITE`, `409 NOT_PENDING` (first decision wins), validation errors if the certificate went stale, `409 REQUESTER_NOT_ADMIN`. |
| POST | /api/v1/admin/admin-cert-requests/:id/reject | requireAdmin + step-up | Body `{ comment, totpCode? }`. |
| POST | /api/v1/admin/admin-cert-requests/:id/cancel | requireAdmin + step-up | Requester withdraws the request. Pending requests expire after 7 days. |
| GET | /api/v1/admin/totp-reset-requests | requireAdmin | Pending and recently decided TOTP reset requests. |
| POST | /api/v1/admin/totp-reset-requests | requireAdmin + step-up | Body `{ targetEmail, totpCode? }` → `201 { data }`. Target must be another verified admin with TOTP enabled. `400 USE_SELF_SERVICE` / `NOT_AN_ADMIN`, `409 TARGET_HAS_NO_TOTP` / `REQUEST_ALREADY_PENDING`. The target and all other admins are mailed. |
| POST | /api/v1/admin/totp-reset-requests/:id/approve | requireAdmin + step-up | Third admin from a different site than the requester resets the target's TOTP and ends their sessions. `403 SELF_APPROVE` / `TARGET_APPROVE` / `SAME_SITE`, `400 NOT_AN_ADMIN` (target no longer an admin, request stays pending), `409 TARGET_HAS_NO_TOTP`, `409 NOT_PENDING` (first decision wins), `409 REQUESTER_NOT_ADMIN`. |
| POST | /api/v1/admin/totp-reset-requests/:id/reject | requireAdmin + step-up | Body `{ comment, totpCode? }`; `400 USE_CANCEL` for the requester. |
| POST | /api/v1/admin/totp-reset-requests/:id/cancel | requireAdmin + step-up | Requester withdraws the request (`403 NOT_REQUESTER`). Pending requests expire after 7 days. |
| GET | /api/v1/admin/pending-counts | requireAdmin | Open four-eyes work of the signed-in admin: `{ data: { approvals, promotions, certRequests, totpResets, siteRemovals, bundleRestores, total } }`. Excludes what the admin requested, what concerns them and requests from their own site; approvals also drop what they signed or their site already approved. `Cache-Control: no-store`. |
| GET | /api/v1/instances/:id/certificates/login-certificates | requireAuth + instance | Read-only view of the same list for the instance's users (badges in the certificates card). |

### Site removal (4-eyes)

Mounted at `/api/v1/admin/instance-removals`. All `requireAdmin`; writes need the step-up (TOTP code, or the re-presented client certificate in certificate sessions).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/instance-removals | requireAdmin | Pending requests plus those decided in the last 30 days: `[{ id, instanceId, organizationId, reason, requestedBy, requestedAt, status, decidedBy, decidedAt, versionNumber, requesterActive }]` (`requesterActive` is false when the requester is locked or no longer admin). |
| POST | /api/v1/admin/instance-removals | requireAdmin + step-up | Request the removal. Body `{ instanceId, reason, totpCode? }` → 201. `404 INSTANCE_NOT_FOUND`, `409 ALREADY_REMOVED` / `REQUEST_ALREADY_PENDING`. |
| POST | /api/v1/admin/instance-removals/:id/confirm | requireAdmin + step-up | A second admin of another e-mail domain executes it → `{ removal, versionNumber, published }` (`published` false when the new allow-list version could not be created; create one by hand). `403 SELF_CONFIRM` / `SAME_SITE`, `409 NOT_PENDING` (first decision wins), `409 REQUESTER_NOT_ADMIN`. |
| POST | /api/v1/admin/instance-removals/:id/cancel | requireAdmin + step-up | The requester withdraws the pending request (`403 NOT_REQUESTER`). When `requesterActive` is false, any admin may cancel it. |

`GET /api/v1/admin/instances` now carries `removed_at`. A removed instance answers `403` on every `/api/v1/instances/:id/...` route for non-admins and is left out of their instance list.

### Incident certificate blocks (4-eyes lift)

Mounted under `/api/v1/admin/incidents`. All `requireAdmin`; writes need the step-up (TOTP code, or the re-presented client certificate in certificate sessions). Only for a `FALSE_ALARM` incident that does not suspend its site.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/incidents/:id/block-lifts | requireAdmin | `{ blocks: [{ fingerprint, blockedAt, blockedBy, lifted, liftedAt, liftedBy }], request }` (`request` is the pending lift request or null; it carries `requesterActive`, false when the requester is locked or no longer admin). |
| POST | /api/v1/admin/incidents/:id/block-lifts | requireAdmin + step-up | Request lifting all blocks of the incident. Body `{ reason, totpCode? }` → 201. `409 NOT_FALSE_ALARM` / `STILL_SUSPENDED` / `NOTHING_TO_LIFT` / `LIFT_ALREADY_PENDING`. |
| POST | /api/v1/admin/incidents/:id/block-lifts/:rid/confirm | requireAdmin + step-up | An admin of another e-mail domain than the requester confirms → `{ request, lifted, versionNumber, published }` (`published` false when the new allow-list version could not be created). `403 SELF_CONFIRM` / `SAME_SITE`, `409 LIFT_NOT_PENDING` (first decision wins), `409 REQUESTER_NOT_ADMIN`. |
| POST | /api/v1/admin/incidents/:id/block-lifts/:rid/cancel | requireAdmin + step-up | The requester withdraws the pending request (`403 NOT_REQUESTER`). When `requesterActive` is false, any admin may cancel it. |

A lift appends the events `BLOCK_LIFT_REQUESTED` and `BLOCKS_LIFTED` to the incident timeline and is audited (`INCIDENT`, `diff_json.action` `incident_block_lift_*`).

### Bundle Versions

Mounted at `/api/v1/admin/bundle-versions`. All `requireAdmin`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/bundle-versions | requireAdmin | Paginated bundle history (`?page=&limit=`); includes `meta` pagination. Rows carry `isCurrent` (the version the allow list is published from) and `restorable` (has a stored input). |
| GET | /api/v1/admin/bundle-versions/:id | requireAdmin | Single version + parsed bundle (+ `restorable`). |
| POST | /api/v1/admin/bundle-versions/:id/restore | requireAdmin + step-up | Request that an old version is published again (four-eyes, nothing is published yet). Body `{ reason (3-500), totpCode? }` → `{ id, sourceVersionNumber }` (201), a `PENDING` restore request. 404 unknown id, 409 `VERSION_NOT_RESTORABLE` (version without stored input), 409 `ALREADY_PENDING` (only one pending request at a time), 400 invalid reason. |
| GET | /api/v1/admin/bundle-versions/:id/download | requireAdmin | Raw bundle JSON as attachment (signature + content-hash headers). |
| GET | /api/v1/admin/bundle-versions/:idA/diff/:idB | requireAdmin | Diff between two versions. |

### Bundle Restores (four-eyes)

Mounted at `/api/v1/admin/bundle-restores`. All `requireAdmin`; the writes need the step-up (TOTP code, or the re-presented client certificate in certificate mode). Same rules as admin promotions: no self-approval, the approver is from a different site (email domain) than the requester, the first decision is final.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/bundle-restores | requireAdmin | Restore requests, newest first (`id`, `sourceVersionId`, `sourceVersionNumber`, `reason`, `requestedBy`, `requestedAt`, `status` PENDING/APPROVED/REJECTED/CANCELLED, `decidedBy`, `decidedAt`, `decisionComment`, `resultingVersionId`, `resultingVersionNumber`). |
| POST | /api/v1/admin/bundle-restores/:rid/approve | requireAdmin + step-up | Second admin of another site approves: the old version is published again as a new version (`triggered_by` RESTORE, `triggered_by_email` the approver) → `{ id, versionNumber, restoredFromVersion }`. 403 `SELF_APPROVE` / `SAME_SITE`, 404 unknown request, 409 `NOT_PENDING` (already decided) or `VERSION_NOT_RESTORABLE` (checked again; the request stays pending), `REQUESTER_NOT_ADMIN`. |
| POST | /api/v1/admin/bundle-restores/:rid/reject | requireAdmin + step-up | Body `{ comment (3-500) }`. Closes the request, nothing is published. 409 `NOT_PENDING`. |
| POST | /api/v1/admin/bundle-restores/:rid/cancel | requireAdmin + step-up | The requester withdraws a pending request. 403 `NOT_REQUESTER`, 409 `NOT_PENDING`. |

Every step (request, approve, reject, cancel) is written to the audit log (`resource_type` APPROVAL, `diff_json.action` `bundle_restore`).

### Backups (admin)

Mounted at `/api/v1/admin/backups`. All `requireAdmin`; writes and the download need the step-up (TOTP code, or the re-presented client certificate in certificate sessions). Restoring is not an API: it is done by hand on the server (`scripts/restore-backup.sh`, see DEPLOYMENT.md, "Backup und Wiederherstellung").

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/backups/settings | requireAdmin | `{ settings: { enabled, mode (EVERY_6H, EVERY_12H, DAILY), dailyTime (HH:MM, Europe/Berlin), retentionCount, updatedBy, updatedAt }, encryptionEnabled, directory }`. |
| PUT | /api/v1/admin/backups/settings | requireAdmin + step-up | Body `{ enabled, mode, dailyTime, retentionCount (7-365), totpCode? }` → `{ settings }`. 400 `VALIDATION`. Audited (`BACKUP` / `UPDATE`). |
| GET | /api/v1/admin/backups/runs | requireAdmin | `{ runs }`, newest first: `id`, `startedAt`, `finishedAt`, `trigger` SCHEDULED/MANUAL, `triggeredBy`, `status` SUCCESS/FAILED, `fileName`, `sizeBytes`, `sha256` (of the file), `encrypted`, `durationMs`, `error`, `fileDeleted`. |
| POST | /api/v1/admin/backups/run | requireAdmin + step-up | Create a backup now → `{ run }` (201). 409 `BACKUP_BUSY` (another run holds the lock), 500 `BACKUP_FAILED` (the failed run is recorded). |
| POST | /api/v1/admin/backups/runs/:id/download | requireAdmin + step-up + rate limit (10 / 15 min) | Streams the stored file (`application/octet-stream`, attachment). POST rather than GET so the OTP step-up code can travel in the body. 404 if unknown, pruned or not a managed file name. Audited (`BACKUP` / `DOWNLOAD`). |

### Approval / Audit / Instances (admin.routes)

Mounted at `/api/v1/admin`. All `requireAdmin`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/instances | requireAdmin | List all instances (cross-tenant). |
| GET | /api/v1/admin/audit | requireAdmin | Paginated cross-instance audit log (`?page=&limit=`); includes `meta` pagination. |
| GET | /api/v1/admin/stats | requireAdmin | Summary numbers for the admin overview: `sites` (total, active, withLoginCertificate, everLoggedIn, loggedInLast24h, published), `requests` (counts per status, approvedLast24h), `allowList` (currentVersion, currentPublishedAt, sitesUpToDate, sitesNeverFetched), `incidents.open` (REPORTED + CONFIRMED). |

### Marketplace (admin writes)

Mounted at `/api/v1/admin/marketplace`. All `requireAdmin`; writes also `requireTotp`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | /api/v1/admin/marketplace | requireAdmin + requireTotp | Add an entry. Body `{ gitUrl, status?, totpCode }` (201, 409 on duplicate). |
| PATCH | /api/v1/admin/marketplace/:id | requireAdmin + requireTotp | Update status. Body `{ status, totpCode }`. |
| PATCH | /api/v1/admin/marketplace/:id/meta | requireAdmin + step-up | Update verification, advisory (`advisoryText`, `advisorySeverity`), `supersededBy`, status and the DSF manifest fields; each optional. |
| DELETE | /api/v1/admin/marketplace/:id | requireAdmin + requireTotp | Remove an entry. Body `{ totpCode }` → `{ deleted: true }`. |

`gitUrl` must be `https://github.com/owner/repo`; `status` ∈ `APPROVED|EXPERIMENTAL|DEPRECATED`.

---

### Incidents (admin)

Mounted at `/api/v1/admin/incidents`. All `requireAdmin`. One admin acts alone;
the marked writes also need `requireTotp` (or the re-presented client
certificate in a certificate session).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | /api/v1/admin/incidents/:id/confirm | requireAdmin + requireTotp | REPORTED → CONFIRMED; mails all sites and admins. |
| POST | /api/v1/admin/incidents/:id/suspend | requireAdmin + requireTotp | Body `{ measures: [BLOCK_CERTIFICATES, REMOVE_LOGINS, WITHDRAW, MAIL_SITES], confirm?, totpCode }`. BLOCK_CERTIFICATES and/or WITHDRAW publish one new allow-list version; WITHDRAW on a suspended site publishes again (retry). |
| POST | /api/v1/admin/incidents/:id/lift-suspension | requireAdmin + requireTotp | Restart checklist `{ causeFixed: true, fixTested: true, releasedByTechBoard: true, note, totpCode }`; publishes a new version, blocked thumbprints stay blocked. |
| POST | /api/v1/admin/incidents/:id/close | requireAdmin + requireTotp | `{ outcome: CLOSED or FALSE_ALARM, note, totpCode }`; refused while suspended. |
| POST | /api/v1/admin/incidents/:id/archive | requireAdmin + step-up | Archive (soft delete) a CLOSED or FALSE_ALARM incident that no longer suspends a site; `409 NOT_ARCHIVABLE` / `ALREADY_ARCHIVED`. Archived incidents are listed only for admins with `GET /api/v1/incidents?includeArchived=true`. |
| POST | /api/v1/admin/incidents/:id/comment | requireAdmin | `{ text }` (201), e.g. a measure taken outside the portal. |
| PATCH | /api/v1/admin/incidents/:id | requireAdmin (+ requireTotp when `detectedAt` or `zulipUrl` is sent) | `{ escalationLevel?, detectedAt?, zulipUrl?, totpCode? }`; each change is a timeline event. |
| GET | /api/v1/admin/incidents/:id/export?format=json\|csv | requireAdmin | Download one incident with its full timeline and hash chain, plus the NIS2 stages in the order of BSIG 32 with due date, `provisional` marker and report fields as a filling aid for the BSI form (JSON `bsiFormAid`; CSV `nis2_<stage>_*` lines; the awareness time is `became_aware_at`). |

### Onboarding (admin bulk import)

Mounted at `/api/v1/admin/onboarding`, `requireAdmin`. Uploads are read as raw bytes (CSV, JSON or XLSX) with file-level size, row and PEM checks.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/admin/onboarding/template.csv | requireAdmin | CSV template. |
| GET | /api/v1/admin/onboarding/template.xlsx | requireAdmin | XLSX template. |
| POST | /api/v1/admin/onboarding/parse | requireAdmin | Parse and validate a file without touching the database → `{ rows, parseErrors }`. |
| POST | /api/v1/admin/onboarding/import | requireAdmin + step-up, rate-limited | Import the rows site by site. `?dryRun=true` only reports what would happen and skips step-up and rate limit. For an OTP session the TOTP code goes in the `X-Totp-Code` header. |

## Own TOTP (`/api/v1/me/totp`)

For the signed-in user, mainly an admin signed in by client certificate who has to enrol TOTP. Not available to organization-scoped site sessions (403).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/me/totp/status | requireAuth | `{ enabled, remainingTans, enrolmentRequired }`. |
| POST | /api/v1/me/totp/setup | requireAuth | Start enrolment → `{ qrCodeUrl, secret }`. Once enrolled it needs a valid TOTP code or backup code in `code`. `restart: true` discards a pending secret. |
| POST | /api/v1/me/totp/confirm | requireAuth | Body `{ code }` → `{ backupCodes }`, shown once. |
| POST | /api/v1/me/totp/backup-codes | requireAuth + step-up | Body `{ totpCode }` → new `{ backupCodes }`; the old list stops working. |

## Own mail preferences (`/api/v1/me/mail-preferences`)

Which approval mails the signed-in admin receives. Administrators only; organization-scoped site sessions get 403. Events: `NEW_REQUEST`, `REMINDER`, `FIRST_APPROVAL`, `RESULT`; a missing setting means enabled.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/me/mail-preferences | requireAdmin | `{ NEW_REQUEST, REMINDER, FIRST_APPROVAL, RESULT }`, each `true` (receives it) or `false`. |
| PUT | /api/v1/me/mail-preferences | requireAdmin | Body `{ event, enabled }` → the updated map. `400 VALIDATION` for an unknown event or a non-boolean `enabled`; `409 LAST_RECIPIENT` when switching `NEW_REQUEST`, `REMINDER` or `FIRST_APPROVAL` off would leave no verified admin receiving it. Audited (`AUTH`, `UPDATE`, `action: mail_preference`). |

## Own second e-mail address (`/api/v1/me/secondary-email`)

Optional receive-only second address of the signed-in admin; mails to the primary address also go to it once verified. Administrators only; organization-scoped site sessions get 403.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/me/secondary-email | requireAdmin | Current second address and its verification state. |
| PUT | /api/v1/me/secondary-email | requireAdmin + fresh TOTP | Body `{ secondaryEmail }` → 204; a 6-digit code is mailed to the new address. `400` for an address equal to the primary or malformed, `409 SECONDARY_EMAIL_TAKEN` if another admin uses it. |
| POST | /api/v1/me/secondary-email/verify | requireAdmin | Body `{ code }` → `{ verified: true }`; `400 CODE_INVALID` for a wrong code. |
| DELETE | /api/v1/me/secondary-email | requireAdmin + fresh TOTP | Remove the second address. |

## Marketplace (read)

Mounted at `/api/v1/marketplace`. `requireAuth`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/marketplace | requireAuth | List marketplace entries. |
| GET | /api/v1/marketplace/:slug | requireAuth | Fetch a single marketplace entry by slug (404 if not found). |

---

## Network

Mounted at `/api/v1/network`. `requireAuth`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/network/map | requireAuth | Cross-instance allow-list map; `meta.isAdmin` flags admin scope. |

---

## Parent organizations

Mounted at `/api/v1/parent-organizations`. `requireAuth` (any logged-in user).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/parent-organizations | requireAuth | Parent organizations selectable in the membership form: the known Verbünde plus every parent used by a live membership. Returns `{ data: [{ identifier, name, known, usedBy }] }`, known first, then by name. `name` comes from the known list, else the stored organization name, else the identifier; `usedBy` counts live memberships (deleted ones are ignored). |

Membership create/update accept `parentOrganization` as a lower-case identifier (`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`, max 255); the value is trimmed and lower-cased before validation.

---

## Audit (cross-instance)

Mounted at `/api/v1/audit` (per-instance audit lives under each instance — see below).

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/audit | requireAuth | Cross-instance audit log; admins see all rows, non-admins only their own instances. Paging `?page=&limit=` (limit ≤ 200) plus the filters below; `meta` has pagination, `isAdmin` and `summary`. |
| GET | /api/v1/audit/export | requireAdmin | CSV / JSON export of the current filter over all sites (`?format=csv\|json` plus the filters below). Non-admins get 403. |
| GET | /api/v1/instances/:instanceId/audit | requireOwner | Per-instance audit log, same filters and `meta` as above. |
| GET | /api/v1/instances/:instanceId/audit/export | requireOwner | CSV / JSON export of the current filter for one site. |

**Filters** (all optional, shared by list and export): `resource`, `operation`, `from` / `to` (ISO date-time, inclusive), `actor` (e-mail contains), `instanceId` (one site; ignored on the per-instance routes, and a non-admin never sees more than their own sites), `q` (free text over user, resource id, IP, site name / identifier / label and the recorded details; `%` and `_` are literal), `flaggedOnly=true`.

**Rows** carry the audit columns plus `instance_label`, `organization_identifier`, `organization_name` and `flags: [{ code, severity }]` (`info` | `warning` | `critical`). `meta.summary` is `{ info, warning, critical, flagged, scanned }`. Flags are computed server-side (`services/auditAnomalies.ts`) over the newest 5 000 rows of the filter, so the summary and `flaggedOnly` cover that window. Rules: bursts of failed sign-in / step-up / rate-limit events per e-mail or IP (5 in 15 min = warning, 10 = critical), rejected private-key uploads, issuers off the CA whitelist or on the blacklist, admin or approval actions between 22:00 and 06:00 Europe/Berlin, 10 or more deletes by one actor in 10 min, admin promotions / sign-in permissions / admin removal, CA list changes, and four-eyes violations on approvals.

**Export.** The response is an attachment `audit-<scope>-<yyyy-mm-dd>.<csv|json>` (`scope` is `all` or `site-<instance id prefix>`), at most 50 000 rows (`X-Audit-Export-Rows`, `X-Audit-Export-Truncated`). CSV is UTF-8 with BOM, CRLF lines and a neutralised formula start (cells beginning with `=`, `+`, `-`, `@`, TAB or CR get a leading `'`); `flags` and `details` are columns. Every export is itself written to the audit log (`resource_type` AUDIT, `operation` EXPORT, with format, row count and filters).

**Events recorded beyond the entity CRUD** (`operation`): `DENIED` (refused certificate upload with `diff_json.reason` `PRIVATE_KEY_REJECTED` / `CA_NOT_WHITELISTED` / `CA_BLACKLISTED`; four-eyes refusals `ALREADY_DECIDED` / `ALREADY_APPROVED_SAME_SITE` on approvals), `STEP_UP_FAILED` (admin step-up failed, reason code only, never the code), `RATE_LIMITED` (sign-in or step-up limit hit, with the bucket), `FAILED_LOGIN` (also for a client certificate that is unknown or belongs to a locked account), `EXPORT`. The IP address list download is recorded as a `CREATE` with `diff_json.action` `ip_address_list_download`. PEM content, codes and secrets are never part of an entry.

---

## Download

Mounted at `/api/v1/instances/:instanceId/download` and `/api/v1/download`.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /api/v1/instances/:instanceId/download/full-bundle | requireAuth | Network-wide FHIR bundle (audited). Returns `application/fhir+json` attachment. |
| GET | /api/v1/instances/:instanceId/download/bundle | requireOwner | Per-endpoint signed bundle of the current version. Query `?endpointId=` (required), `&version=<n>` (optional, an older version; 404 if unknown). Signature, content-hash and `X-Bundle-Version` headers. |
| GET | /api/v1/instances/:id/bundle-history | requireOwner | Versions a site can download for one endpoint. Query `?endpointId=` (required, must belong to the instance), `&limit=`. → `{ data: [{ versionNumber, createdAt, triggeredBy, notes, isCurrent }] }`, newest first. |
| GET | /api/v1/instances/:instanceId/download/ip-address-list | requireAuth | Excel (`.xlsx`) export of all allow-listed IPs; `?format=csv` returns the same rows as UTF-8 CSV (BOM, CRLF); `?format=apache` returns `Require ip` lines per organization as `text/plain` (`dsf-allowed-networks-<date>.conf`) for an Apache reverse proxy. |
| GET | /api/v1/download/ip-address-list | requireAuth | Same export without instance scope. |
| GET | /api/v1/download/full-bundle | requireAuth | Network-wide bundle without instance scope. |
| GET | /api/v1/download/bundle | requireOwner | Bundle route also reachable without instance scope (requires `endpointId`). |

Note: the `downloadRouter` is mounted twice — under `/api/v1/instances/:instanceId/download` and `/api/v1/download` — so all three handlers (`full-bundle`, `bundle`, `ip-address-list`) exist under both prefixes. `bundle`/`ip-address-list` paths under `/api/v1/download` lack an `:instanceId`, so `requireInstanceOwnership`/scoped lookups behave accordingly.

---

## FHIR

Mounted at `/fhir`. Machine-to-machine; authenticated by client-certificate thumbprint (mTLS), no JWT. Errors are FHIR `OperationOutcome` resources, not the `{ error }` envelope.

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /fhir/Bundle/mine | mTLS | The same as `/fhir/Bundle/:endpointId` for the endpoint derived from the calling cert's organization: its only endpoint, else the single one whose identifier starts with `fhir.`; otherwise `409` OperationOutcome `AMBIGUOUS_ENDPOINT` listing the endpoint identifiers (use the per-endpoint URL), `404` without endpoints. Same body, headers, `ETag`/`304` and audit entry. |
| GET | /fhir/Bundle/:endpointId | mTLS | The current allow list for one endpoint owned by the calling cert's org: receiver view of the latest bundle version. `Bundle.meta.versionId` / `lastUpdated`, `ETag: W/"<version>"`, `Last-Modified`; 304 on a matching `If-None-Match`. Falls back to the approved state (computed on the fly) while no version has a stored input. |
| GET | /fhir/Bundle/:endpointId/_history | mTLS | FHIR `Bundle` of type `history`, newest first, one entry per version (`fullUrl`, `request`, `response.etag`, `response.lastModified`, no resource). `?_count=` (default 50, max 200). |
| GET | /fhir/Bundle/:endpointId/_history/:vid | mTLS | Receiver view of one version. 404 for an unknown version or one without stored input. |
| GET | /fhir/Bundle/:endpointId/purge | mTLS | Purge bundle: a transaction of ONLY conditional DELETEs (same URL format as the withdrawn-organization DELETEs) for every Organization, Endpoint and OrganizationAffiliation any stored version ever mentioned, except the caller's own Organization and own Endpoints (its own affiliations are deleted). Same auth and endpoint scoping as the allow list (another organization's endpoint: 404). Rate limited per client certificate (default 10 per 15 minutes, `RATE_LIMIT_PURGE_MAX`; answers a 429 OperationOutcome). No version headers, `Cache-Control: no-store`, not recorded as an obtained version; every fetch is audited (`DOWNLOAD`, `diff_json.action = allow_list_purge`, entry count). Not available for `/Bundle/mine`. |
| GET | /fhir/Bundle | mTLS | Network-wide bundle of the current version. |

Missing cert → 401; cert not registered → 403; unknown endpoint/org/version → 404 (an endpoint of another organization counts as unknown).

---

## Health

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | /health | public | Liveness — always `{ status: "ok" }`. |
| GET | /health/live | public | Liveness alias. |
| GET | /health/ready | loopback only | Readiness — checks DB + Redis; 503 if degraded. 404 for any non-loopback caller. |
