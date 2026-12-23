# FAQ

## Setup Issues

### "Port already in use"
Another service is using port 80, 443 or 8025 (the ports the dev compose file publishes).
```bash
# Check what's using port 80
netstat -tlnp | grep :80
# Or change ports in docker-compose.yml
```

### "Database connection failed"
MySQL needs ~30 seconds to start. The backend auto-retries.
```bash
docker compose ps  # Check if db is "healthy"
docker compose logs backend  # Check backend logs
```

### "generate-keys.sh: Permission denied"
```bash
chmod +x scripts/generate-keys.sh
bash scripts/generate-keys.sh
```

## Authentication

### "I lost my TOTP device"
Use one of your 10 backup codes. Each code works once. If all are used and you are an admin, ask another admin to request a reset under User Management ([Admin guide](Admin-Guide.md#resetting-a-colleagues-totp)); a third admin from a different site than the requester has to approve it. Only if that is not possible, an operator can reset your TOTP on the server with `scripts/admin-cert.sh totp-reset` (see the [Deployment guide](../DEPLOYMENT.md)).

### "My browser has no client certificate" (certificate sign-in)
Build a `.p12` from your DSF client certificate and its private key and import it into the browser. The sign-in page shows the commands and the steps per browser; the same text is in [Site automation](../automation.md#no-certificate-in-your-browser). Never upload the private key to the portal.

### "PROXY_NOT_TRUSTED" or "NO_CLIENT_CERT" on certificate sign-in
`NO_CLIENT_CERT`: no certificate reached the portal; install it in the browser, restart the browser and pick it. `PROXY_NOT_TRUSTED`: the proxy forwarded certificate headers without the `X-Proxy-Auth` secret; an operator has to fix the proxy configuration (`CLIENT_CERT_PROXY_SECRET`, see [Deployment](../DEPLOYMENT.md)).

### "How do I switch certificates / sign out?" (certificate sign-in)
Sign out in the sidebar ends the portal session and shows the "Signed out" page. The browser, however, keeps presenting the certificate you picked until every browser window is closed; no web page can clear that. To sign in with a different certificate, close the browser completely (all windows), open the portal again and pick the other certificate. "Sign in again" on the Signed-out page signs you in with the same certificate straight away. The same page appears after 30 minutes of inactivity.

### "OTP code expired"
Codes expire after 10 minutes. Request a new one.

### "Rate limited"
Wait 15 minutes. Auth endpoints allow max 5 attempts per 15 minutes.

## Data Management

### "How do I reset the database?"
```bash
docker compose down -v  # Removes all data volumes
docker compose up -d    # Fresh start
# Re-run seeds after reset
```

### "How do I add test data?"
```bash
docker compose exec backend npx ts-node src/db/seed-testdata.ts
```

### "How do I export the IP address list?"
Click "Download allow list" in the top bar and choose "Download IP address list (Excel)".

## Administration

### "How do I add another admin?"
After the first admin exists, `IMI_ADMIN_EMAILS` is ignored. An existing admin
requests a promotion for the target user at `/app/admin/promotions`, and a
**second** admin from a different site approves it (4-eyes, no silent consent).

### "What is the CA blacklist?"
A list of distrusted certificate authorities (subject DN, optionally pinned by
SHA-256 fingerprint), managed at `/app/admin/ca-blacklist`. A certificate upload
whose issuer matches the list is rejected with `CA_BLACKLISTED`.

### "What is the CA whitelist?"
The certificate authorities the DSF accepts in production, seeded at init with
the DSF 2.1.1 defaults (DFN, D-TRUST, GEANT and HARICA, Sectigo/USERTrust,
T-TeleSec and others). Certificates issued by one of them get a DSF CA badge;
others, self-signed test certificates included, are still accepted unless
`CA_WHITELIST_ENFORCE=true`, which rejects them with `CA_NOT_WHITELISTED`.
A whitelisted CA cannot be blacklisted. Both lists apply to uploads and renewals.

### "A site was removed by mistake"
Removal by two admins is permanent in the portal. An operator reverses it in the database, then the site submits a new request; see [Removing a Site](Admin-Guide.md#removing-a-site).

### "Can a site's certificate block be lifted?"
After a false alarm, two admins of different sites can lift the blocks of an incident; see [Security Incidents](Admin-Guide.md#security-incidents).

### "What does 'Key possession confirmed' on a certificate mean?"
The portal only stores the public certificate, so by itself it cannot know that
the site really holds the matching private key. A certificate counts as
confirmed once the site's browser has presented it as a TLS client certificate:
either automatically at a certificate login, or on request with **Confirm now**
in the certificates card. If the browser offers no certificate, import it with
its private key (`.p12` / `.pfx`) into the browser or operating system store,
restart the browser (or open a new private window), choose the certificate in
the browser's prompt and click **Confirm now** again. The status is
informational: it never blocks a request, is not part of the approval snapshot,
and a renewed certificate starts unconfirmed. Admins see an info note
(`CERT_POSSESSION_UNVERIFIED`) on a request for each unconfirmed certificate.
The certificates card also shows each certificate's validity start, full
subject DN and DNS alternative names.

### "Can I get fewer e-mails?"
Yes. Under **My account > Notifications** every admin switches four events on or
off for themselves: a new request, the reminder about pending requests, the
first approval (a second vote is needed) and the result (approved or rejected).
Incidents, admin rights, admin certificates and the expiry of your own
certificate are always sent. The last admin still receiving an event cannot
switch it off (`LAST_RECIPIENT`), because without that e-mail a request could
wait unnoticed or, if the site submitted it, be approved after 7 days without a
second review.
