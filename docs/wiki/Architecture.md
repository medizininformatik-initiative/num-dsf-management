# Architecture

Runtime topology, request handling, authentication, the approval-to-bundle
lifecycle and scheduled work. The data model is in
[`../database/`](../database/) (schema, ERD, Redis keys); decisions are in
[`../adr/`](../adr/).

## Tech stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18 + TypeScript + Vite |
| State | TanStack Query v5 + Zustand |
| Forms | React Hook Form + Zod |
| Backend | Node.js 20 + Express + TypeScript |
| Database | MySQL 8 (Knex query builder) |
| Cache / sessions | Redis 7 |
| Auth | JWT (RS256) + OTP + TOTP, optional mTLS client cert |
| Email | Nodemailer (Mailhog in dev) |
| Proxy | nginx (TLS termination, rate limiting) |
| Containers | Docker + Docker Compose |

## 1. System overview

Six Docker Compose services. `nginx` is the only ingress; it terminates TLS and
proxies the SPA and the API to the backend. The backend reaches MySQL, Redis,
and Mailhog over the internal compose network. MySQL and Redis are gated by
healthchecks before the backend starts. A separate machine-to-machine path lets
a DSF Business Process Engine (BPE) pull a signed FHIR bundle over mTLS.

```mermaid
flowchart TB
    Browser["Browser (SPA)"]
    BPE["DSF BPE process"]

    subgraph compose["Docker Compose network"]
        nginx["nginx :80/:443"]
        frontend["frontend (Vite, dev)"]
        backend["backend :3000 (Express)"]
        db[("MySQL 8 :3306")]
        redis[("Redis 7 :6379")]
        mail["Mailhog :1025 / :8025"]
    end

    Browser -->|HTTPS| nginx
    nginx --> frontend
    nginx -->|/api, /auth| backend
    BPE -->|mTLS GET /fhir/Bundle| nginx
    backend --> db
    backend --> redis
    backend -->|SMTP| mail
```

Health endpoints: `/health` and `/health/live` are public and always answer 200
(liveness). `/health/ready` probes MySQL (`SELECT 1`) and Redis (`PING`) and
returns 503 if either is down; it answers loopback callers only (the container
healthcheck) and is a 404 from outside, the proxy included.

The production stacks (`docker-compose.prod.yml`, `docker-compose.cert-auth.yml`,
host Apache in front) differ in ingress and port publishing; see
[Deployment](../DEPLOYMENT.md).

## 2. Request lifecycle

A normal authenticated API call traverses a fixed middleware chain in
[`backend/src/app.ts`](../../backend/src/app.ts):

1. **nginx** terminates TLS, applies its own rate limits and security headers,
   forwards to the backend with `X-Request-Id`, the real client IP
   (`trust proxy = 1`) and, in certificate mode, the verified client certificate
   plus the `X-Proxy-Auth` secret.
2. **helmet** sets CSP, HSTS (2 y, preload), `frameguard: deny`, `noSniff`,
   referrer policy, and COOP.
3. **cors** allows only `FRONTEND_URL` with credentials; methods limited to
   GET/POST/PUT/DELETE.
4. **body parsers** (`express.json` / `urlencoded`, 100 kb cap) and
   **cookie-parser**.
5. **request id** middleware assigns `req.id` (from header or a fresh UUID) for
   structured logging.
6. **rate limit** — `apiRateLimit` on `/api` (skipped under `NODE_ENV=test`).
7. **auth middleware** (`requireAuth`) verifies the RS256 Bearer JWT, sets
   `req.user`, and refreshes the `activity:{userId}` idle heartbeat in Redis
   (fire-and-forget).
8. **route → service → DB** — routers are thin; all DB access goes through the
   service layer via Knex prepared statements.
9. **error handler** maps `ZodError → 400 VALIDATION`,
   `PRIVATE_KEY_REJECTED → 400 SECURITY`, a whitelist of `*_NOT_FOUND` codes →
   404, everything else → 500 (message hidden in production).

The `/fhir` router is mounted before the API auth path: it is
machine-to-machine and authenticates by mTLS client-certificate thumbprint, not
JWT.

## 3. Authentication flow

Passwordless. Email allow-list → 6-digit OTP (email) → TOTP (authenticator app
or single-use backup code) → JWT access token (15 min) plus an httpOnly refresh
cookie (7 d). On first login the OTP step yields a `totp_setup` temp token and
the client runs `/auth/setup-totp` + `/auth/confirm-totp` instead of
`/auth/verify-totp`. Source:
[`auth.service.ts`](../../backend/src/services/auth.service.ts),
[`auth.routes.ts`](../../backend/src/routes/auth.routes.ts).

```mermaid
sequenceDiagram
    actor User
    participant FE as Browser
    participant BE as Backend
    participant R as Redis
    participant Mail
    participant App as Authenticator

    User->>FE: enter email
    FE->>BE: POST /auth/request-otp
    BE->>BE: check email_whitelist (generic error on miss)
    BE->>R: store SHA-256(otp), TTL 10 min
    BE->>Mail: send 6-digit OTP
    Mail-->>User: code
    User->>FE: enter code
    FE->>BE: POST /auth/verify-otp
    BE->>R: verify + delete OTP
    BE-->>FE: tempToken (10 min; purpose totp_required|totp_setup)
    App-->>User: 6-digit TOTP
    User->>FE: enter TOTP
    FE->>BE: POST /auth/verify-totp
    BE->>BE: verify TOTP or backup code
    BE->>R: store refresh:{sha256(token)} → userId, TTL 7 d
    BE-->>FE: JWT (15 min) + httpOnly refresh cookie (7 d)
```

Notes:

- The refresh cookie is `httpOnly`, `secure` (prod), `sameSite=strict`, scoped
  to `/auth`. Redis stores only the SHA-256 hash of the token; the plaintext
  lives solely in the cookie.
- `/auth/refresh` rotates the token (old hash deleted, new issued) and rejects
  if the `activity:{userId}` idle heartbeat has expired (`SESSION_EXPIRED`).
- `revokeAllSessions` SCANs `refresh:*` to invalidate every session for a user
  when an admin locks / demotes / removes them.
- Two alternate entry points: `/auth/client-cert-login` (registered client-cert
  fingerprint) and `/auth/dev-login` (only mounted when
  `NODE_ENV!=production && DEV_AUTO_LOGIN=true`).
- Client-certificate headers (`X-Client-Verify`, `X-Client-Cert`) are trusted
  only from the front proxy: it proves itself with the shared secret
  `CLIENT_CERT_PROXY_SECRET` sent as `X-Proxy-Auth`, optionally also restricted
  to the peers in `CLIENT_CERT_TRUSTED_PROXIES`
  ([`certProxyTrust.ts`](../../backend/src/lib/certProxyTrust.ts)). Certificate
  headers without a valid `X-Proxy-Auth` answer `401 PROXY_NOT_TRUSTED` (proxy
  misconfigured); no certificate at all answers `401 NO_CLIENT_CERT`. With
  `AUTH_MODE=cert` in production the backend refuses to start without a secret
  of 32+ characters; in other non-development setups without it, certificate
  login and FHIR access are off. See [Security](Security.md) and
  [Deployment](../DEPLOYMENT.md).
- With `AUTH_MODE=cert`, `/auth/logout` revokes the refresh token only when the
  request carries the certificate the session belongs to; the cookie is cleared
  either way.

## 4. Approval & bundle lifecycle

A site submits its instance for review; two IMI admins from different sites must
sign (4-eyes), or, for a request the site submitted itself, silent consent auto-approves one
signature after 7 days. A request submitted from an admin session always needs both signatures. The
`PENDING → APPROVED` transition triggers a post-commit snapshot of the
federation-wide bundle into `bundle_versions`, RS256-signed and content-hashed.
Each site contributes the data of its **latest APPROVED request**: at submit
`buildSnapshot` stores an `allowList` section in `snapshot_json` (the exact
member the builder would emit, SHA-512 thumbprints, no PEM). Unsubmitted live
edits and newer pending, rejected or withdrawn requests never reach a version.
Site notification mails are queued in `pending_notifications` and flushed by
cron. The signed bundle is then served to DSF BPE processes over mTLS. Source:
[`approval.service.ts`](../../backend/src/services/approval.service.ts),
[`bundle-versions.service.ts`](../../backend/src/services/bundle-versions.service.ts),
[`bundle-signing.service.ts`](../../backend/src/services/bundle-signing.service.ts),
[`fhir.service.ts`](../../backend/src/services/fhir.service.ts).

```mermaid
sequenceDiagram
    actor Site
    actor A1 as IMI admin (site A)
    actor A2 as IMI admin (site B)
    participant BE as Backend
    participant DB as MySQL
    participant PN as pending_notifications
    participant BPE as DSF BPE

    Site->>BE: POST .../approval/submit
    BE->>DB: snapshot_json → approval_requests (PENDING)
    A1->>BE: approve (1st signature)
    BE->>DB: approval_signatures (status stays PENDING)
    A2->>BE: approve (2nd signature, different site)
    BE->>DB: status = APPROVED
    BE->>BE: generateFullBundle()
    BE->>BE: signBundle() RS256 + SHA-256 content hash
    BE->>DB: insert bundle_versions (versioned, signed)
    BE->>PN: queue site notification
    Note over PN: cron flush every 5 min → site mail
    BPE->>BE: mTLS GET /fhir/Bundle/:endpointId
    BE-->>BPE: signed bundle (X-Bundle-Signature, X-Content-Hash)
```

Notes:

- `buildSnapshot` strips the organization `email` and includes no contact PII in
  what is later published; `generateFullBundle` emits the approved snapshot of every
  site whose latest APPROVED request is active (`approved-snapshot.service.ts`)
  and never publishes contact data (GDPR).
- Each `bundle_versions` row stores the full bundle JSON (~50 KB), an RS256 JWT
  signature with a `kid` derived from the public-key fingerprint, and a SHA-256
  `content_hash`. `diffVersions` produces added/removed/changed entry buckets.
- Bundles emit `DELETE` for removed memberships (`OrganizationAffiliation`), for
  endpoints removed from a site that stays listed, and for withdrawn sites
  (their Organization, Endpoints and affiliations; a site removed by two admins
  or suspended by an incident counts as withdrawn). Never for the receiving site
  itself and never for anything the same bundle still publishes.
- A site's bundle is scoped to the networks (parent organizations) of the
  endpoint it asks for: it carries only the organizations, endpoints and roles
  it shares a parent with. Everything outside that scope (members of other
  networks, their endpoints and affiliations, other parent organizations) is
  deleted by `DELETE` entries in every bundle, so sites holding entries from
  older, wider bundles are cleaned up. An endpoint without a membership gets no
  members and no scope deletions, so the site's entries stay untouched. Parent
  organizations outside the scope are deleted last. The network-wide full bundle is not scoped.
- `GET /fhir/Bundle/:endpointId/purge` returns the opposite: a transaction of only
  conditional DELETEs that removes the whole allow list from a DSF server again
  (rate limited per client certificate, audited).
- `rejectRequest` records a REJECT signature, sets `REJECTED`, and queues a
  rejection mail; no snapshot is taken.

## 5. Scheduled jobs

Seven cron jobs registered in
[`scheduler.service.ts`](../../backend/src/services/scheduler.service.ts), all in
UTC except the change notice (Europe/Berlin), plus the backup scheduler (a per-minute tick that checks the configured
backup schedule). Each job is wrapped in try/catch so a failure is logged and
does not abort the scheduler.

| Cron | Job | Action |
|------|-----|--------|
| `*/5 * * * *` | `flushPendingNotifications` | Deliver due `pending_notifications` rows (site emails after approve/reject). |
| `0 6 * * *` | `runApprovalReminders` | Email reminders for still-pending approval requests. |
| `0 7 * * *` | `runSilentConsentSweep` | Auto-approve site-submitted requests whose single approval is past the silent-consent window (default 7 d). |
| `0 8 * * *` | `runCertExpiryCheck` and related | Notify about certificates nearing expiry, clean up expired certificates, warn about expiring admin certificates, expire stale admin certificate requests. |
| `0 9 * * *` | `runMembershipCleanup` | Hard-delete soft-deleted memberships older than the retention window (default 90 d). |
| `0 10 * * *` | `syncMarketplaceAll` | Sync marketplace GitHub repository metadata. |
| `30 6 * * *` (Europe/Berlin) | `runAllowListChangeNotices` | Mail sites whose allow list changed since the version they last have (`ALLOWLIST_CHANGE_NOTICE_ENABLED`); URGENT (HRP) notices get up to 3 reminders. A new allow-list version also triggers an immediate run for URGENT/IMPORTANT sites only, sharing the overlap guard. |

## 6. Redis keys

Key prefixes, forms and TTLs are listed in [`../database/redis-keys.md`](../database/redis-keys.md).

## 7. Security posture

Threat model and reporting process: [`SECURITY.md`](../../SECURITY.md). Key
controls visible in the codebase:

- Helmet-managed CSP, HSTS (preload), `X-Frame-Options: DENY`, `noSniff`, COOP.
- JWT RS256 only (asymmetric; HS256 not accepted on verify); refresh cookies are
  httpOnly + secure + `sameSite=strict`; Redis holds only token hashes.
- Redis-backed rate limiting on `/auth/*` and `/api/*`.
- All DB access via Knex prepared statements — no string concatenation.
- Append-only `audit_logs` (no UPDATE/DELETE at the DB role; enforced by
  triggers in migration 013); audit writes are non-blocking.
- PEM upload rejects `PRIVATE KEY` material at the route layer
  (`PRIVATE_KEY_REJECTED → 400`); PEM contents are never logged.
- FHIR bundles are RS256-signed with a content hash; DSF BPE access is
  mTLS-authenticated by registered client-certificate thumbprint.
- GDPR: contact data is never published in the allow-list bundle.
