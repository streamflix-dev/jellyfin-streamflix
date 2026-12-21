# StreamFlix Error Code Reference

Canonical diagnostic reference for `SF-*` error codes emitted by Jellyfin StreamFlix across Web, Desktop (`Jellyfin Media Player 2.0+`), Custom Clients (`/StreamFlix/Api/v1`), and Server APIs.

---

## Boot & Bundle Watchdog (`001`–`099`)

## SF-BOOT-001
- **Title:** UI Bundle Blocked or Timed Out
- **Meaning:** `/StreamFlix/ClientScript` did not finish booting within the startup watchdog window (often caused by a browser script blocker, strict reverse-proxy Content-Security-Policy, truncated disk cache, or mismatched subpath rule).
- **How to Fix:** Check browser content blockers for your Jellyfin domain, ensure your reverse proxy forwards `/StreamFlix/*` unchanged, click **Reload StreamFlix**, or sign in via `?sf_admin_recovery=1` to run the **System Health Check**.

---

## Authentication & Household Session (`100`–`199`)

## SF-AUTH-101
- **Title:** Household Sign-In Required
- **Meaning:** This device does not have an active signed StreamFlix household session yet, or the session expired or was revoked.
- **How to Fix:** Sign in on the StreamFlix gate using Google Sign-In, Custom OpenID Connect (OIDC), Jellyfin Username & Password, or **Scan with Phone**.

## SF-AUTH-102
- **Title:** Invalid Username or Password
- **Meaning:** Jellyfin rejected the supplied username or password.
- **How to Fix:** Double-check your Jellyfin username and password, or reset the password in **Jellyfin Dashboard -> Users**.

## SF-AUTH-103
- **Title:** Sign-In Temporarily Rate-Limited
- **Meaning:** Too many failed login or pairing attempts came from this IP address within 5 minutes.
- **How to Fix:** Wait for the 5-minute lockout window to expire, and ensure your trusted reverse proxy passes `X-Forwarded-For` accurately so household clients do not share a single proxy IP.

## SF-AUTH-104
- **Title:** Google Sign-In Disabled
- **Meaning:** Google Sign-In is turned off or missing a Google OAuth Client ID.
- **How to Fix:** Enable Google Sign-In and paste your `.apps.googleusercontent.com` Client ID in **Dashboard -> StreamFlix -> Sign-In & SSO**.

## SF-AUTH-105
- **Title:** Google Token Verification Failed
- **Meaning:** Google rejected the OAuth token or the token was issued for a different Client ID audience.
- **How to Fix:** Ensure your exact HTTPS browser origin and redirect URIs are listed in Google Cloud Console.

## SF-AUTH-106
- **Title:** Google Account Not on Allowlist
- **Meaning:** Your Google email was verified, but it is not listed in **Approved Google Accounts** or locked to a profile.
- **How to Fix:** Ask the server administrator to add your Google email under **Sign-In & SSO -> Approved Google Accounts**.

## SF-AUTH-107
- **Title:** Standard Jellyfin Login Disabled
- **Meaning:** Username/password household login is currently disabled in StreamFlix settings.
- **How to Fix:** Sign in with SSO or a Guest Pass, or enable **Jellyfin Username & Password Login** in **Sign-In & SSO**.

## SF-AUTH-108
- **Title:** Admin Fallback Restricted
- **Meaning:** Admin-only fallback login is disabled or restricted to local LAN / private VPN IPs.
- **How to Fix:** Connect from your home LAN / Tailscale network or adjust **Admin-Only Password Fallback** in **Sign-In & SSO**.

## SF-AUTH-109
- **Title:** Sign-In Gate or Admin Lock Warning
- **Meaning:** Either no household sign-in method is enabled yet, or an Administrator-linked profile has no PIN or account lock.
- **How to Fix:** Run the Quick Setup Wizard or add a PIN / Account Lock to the Owner profile in **Manage Profiles**.

## SF-AUTH-110
- **Title:** Active Profile Session Required
- **Meaning:** The underlying Jellyfin user token expired or was revoked (for example, after a PIN, lock, or parental policy change).
- **How to Fix:** Re-select your profile on **Who's watching?** to mint a fresh Jellyfin session token.

## SF-AUTH-111
- **Title:** Remote WAN Access Disabled for User
- **Meaning:** This Jellyfin user does not have **Allow remote connections to this server** enabled.
- **How to Fix:** Connect from the local network or enable remote access for that user in **Jellyfin Dashboard -> Users**.

## SF-AUTH-112
- **Title:** Cross-Origin Request Blocked
- **Meaning:** A state-changing StreamFlix request arrived from an untrusted external browser `Origin` or cross-site context.
- **How to Fix:** Open Jellyfin directly from its configured domain/LAN address and ensure your reverse proxy passes `X-Forwarded-Host` accurately from a private proxy IP.

## SF-AUTH-113
- **Title:** Passkeys Disabled
- **Meaning:** WebAuthn passkey sign-in or registration was requested while **Passkeys** is turned off in StreamFlix settings.
- **How to Fix:** Enable **Passkeys** under **Dashboard -> Plugins -> StreamFlix -> Sign-In & SSO**, or sign in using another enabled household method.

## SF-AUTH-114
- **Title:** Passkey Verification Failed
- **Meaning:** The browser passkey assertion or registration response could not be verified (expired 2-minute challenge, invalid signature, mismatched domain/origin, missing user verification, or a cloned authenticator counter rollback).
- **How to Fix:** Retry the passkey prompt on the same HTTPS domain. If the passkey was revoked or registered on a different domain, sign in with your primary method and register a new passkey in **Settings -> Passkeys**.

## SF-AUTH-115
- **Title:** HTTPS Required for Passkeys
- **Meaning:** Passkeys (`WebAuthn`) cannot be registered or used over plain LAN HTTP or raw IP addresses, or the configured **Passkey Public Origin** is not a valid HTTPS domain.
- **How to Fix:** Access Jellyfin over `https://` with a valid hostname (or `http://localhost` for local testing) and configure your reverse proxy to forward `X-Forwarded-Proto: https` and `X-Forwarded-Host`, or set **Passkey Public Origin** in **Sign-In & SSO -> Passkeys**.

---

## Custom OpenID Connect / SSO (`200`–`299`)

## SF-OIDC-201
- **Title:** OpenID Connect Not Configured
- **Meaning:** Custom OIDC is disabled or missing its Issuer URL or Client ID.
- **How to Fix:** Configure **OIDC Issuer / Discovery URL** and **OIDC Client ID** in **Sign-In & SSO** and click **Test OIDC Discovery**.

## SF-OIDC-202
- **Title:** OIDC Discovery Unreachable
- **Meaning:** The Jellyfin server could not reach your identity provider's `/.well-known/openid-configuration` or JWKS keys (or blocked a disallowed link-local/metadata target).
- **How to Fix:** Verify container DNS and outbound HTTPS from the Jellyfin host to your OIDC provider (Authentik, Authelia, Pocket ID, Keycloak, Kanidm, Zitadel, Okta).

## SF-OIDC-203
- **Title:** OIDC Sign-In State Expired
- **Meaning:** The 10-minute PKCE sign-in state expired or was opened in a different browser session.
- **How to Fix:** Start the SSO sign-in flow again from the StreamFlix Sign-In screen.

## SF-OIDC-204
- **Title:** OIDC Token Exchange Failed
- **Meaning:** The identity provider rejected the authorization code, PKCE verifier, or client secret during token exchange.
- **How to Fix:** Check your OIDC Client Secret and ensure the exact `/StreamFlix/Oidc/Callback` URI is registered in your identity provider.

## SF-OIDC-205
- **Title:** OIDC User Not on Allowlist
- **Meaning:** OIDC allowlist enforcement is enabled and your verified email, username, or subject (`sub`) is not listed.
- **How to Fix:** Add the user's email, username, or subject to **Approved OIDC Users** (or disable the OIDC allowlist if your IdP already restricts group access).

## SF-OIDC-206
- **Title:** Desktop / TV Relay Secret Invalid
- **Meaning:** The one-time desktop or QR sign-in relay token expired or was already claimed.
- **How to Fix:** Start sign-in again from the app or refresh the pairing QR code.

## SF-OIDC-208
- **Title:** Reverse Proxy HTTPS Header Missing
- **Meaning:** Traffic reached Jellyfin over plain HTTP without `X-Forwarded-Proto: https`, producing `http://` callback URLs.
- **How to Fix:** Configure your reverse proxy (Nginx, Caddy, Traefik, Cloudflare) to pass `X-Forwarded-Proto: https` and `X-Forwarded-Host`, and configure Known Proxies in Jellyfin Networking.

---

## Profiles, Locks & PINs (`300`–`399`)

## SF-PROF-300
- **Title:** Profile Not Found
- **Meaning:** The selected StreamFlix profile was deleted or no longer exists.
- **How to Fix:** Refresh the page and choose an active profile.

## SF-PROF-301
- **Title:** Profile Missing Linked Jellyfin User
- **Meaning:** This profile is not linked to an existing Jellyfin Server User.
- **How to Fix:** Open **Dashboard -> StreamFlix -> System & Backup** and click **Repair Profile Links** (or re-link it in **Manage Profiles**).

## SF-PROF-302
- **Title:** Jellyfin Direct Session Failed
- **Meaning:** Jellyfin could not create a session for the profile's linked server user.
- **How to Fix:** Verify the linked user is active in **Jellyfin Dashboard -> Users** and inspect Jellyfin server logs.

## SF-PROF-303
- **Title:** Linked Jellyfin User Disabled
- **Meaning:** The Jellyfin Server User mapped to this profile is currently disabled.
- **How to Fix:** Re-enable the user in **Jellyfin Dashboard -> Users -> Profile**.

## SF-PROF-304
- **Title:** Profile Locked to Another Account
- **Meaning:** This profile is locked to a specific Google, OIDC, or Jellyfin account that does not match your signed-in identity.
- **How to Fix:** Sign out and sign back in with the account linked to that profile.

## SF-PROF-305
- **Title:** Administrator Account Required
- **Meaning:** Only an active Jellyfin Administrator can create, delete, or re-link Administrator profiles.
- **How to Fix:** Switch to your Owner / Administrator profile first.

## SF-PROF-306
- **Title:** Profile Validation Error
- **Meaning:** A profile setting (name, 4–8 digit PIN format, custom avatar image bytes, bedtime `HH:mm`, or library list) failed validation.
- **How to Fix:** Ensure PINs are 4–8 digits, uploaded avatars are PNG/JPEG/WebP under 256 KB, and profile names are 1–40 characters, then save again.

## SF-PROF-307
- **Title:** Profile Switch Not Permitted
- **Meaning:** Your current sign-in session is not permitted to activate this profile. Kids-linked Jellyfin users also cannot approve or complete Quick Connect sign-ins.
- **How to Fix:** Sign in with the matching account or set a PIN / Account Lock on the profile.

## SF-PROF-308
- **Title:** Kids Profile Locked for Bedtime
- **Meaning:** This Kids profile is currently inside its configured server-enforced Bedtime Window (`bedtimeStart`–`bedtimeEnd`).
- **How to Fix:** Wait until the bedtime window ends, unlock with an adult profile PIN where supported, or adjust the Kids profile bedtime schedule in **Manage Profiles**.

## SF-PIN-310
- **Title:** Profile PIN Required
- **Meaning:** This profile is protected by a salted PBKDF2 4–8 digit PIN.
- **How to Fix:** Enter the profile's PIN to continue.

## SF-PIN-311
- **Title:** Adult PIN Required to Exit Kids Mode
- **Meaning:** Kids Exit Lock is active on the current Kids profile.
- **How to Fix:** Enter any adult profile's PIN to exit Kids Mode.

## SF-PIN-312
- **Title:** Incorrect PIN
- **Meaning:** The entered PIN did not match the stored profile PIN hash.
- **How to Fix:** Try again carefully or have a Jellyfin Administrator reset the profile PIN in **Manage Profiles**.

## SF-PIN-313
- **Title:** PIN Pad Temporarily Locked
- **Meaning:** Too many incorrect PIN attempts triggered brute-force protection.
- **How to Fix:** Wait 5 minutes before trying again.

---

## Seerr / Jellyseerr / Overseerr (`400`–`499`)

## SF-SEERR-401
- **Title:** Media Requests Not Permitted
- **Meaning:** Media requests via Seerr are disabled for this profile, Kids profile, or Guest Pass, or the Seerr API key was rejected.
- **How to Fix:** Check Seerr permissions in **Features & Requests** and click **Test Seerr Connection**.

## SF-SEERR-402
- **Title:** Seerr Server Unreachable or TLS Rejected
- **Meaning:** The Jellyfin server could not connect to the configured Seerr URL, or rejected an untrusted self-signed HTTPS certificate.
- **How to Fix:** Verify the Seerr URL (e.g. `http://jellyseerr:5055`) is reachable from the Jellyfin container/host. If your private LAN Seerr uses a self-signed certificate, explicitly enable **Allow self-signed HTTPS certificates for Seerr** in **Features & Requests**.

## SF-SEERR-403
- **Title:** Seerr Request Timed Out
- **Meaning:** Seerr took too long while communicating with TMDB, Radarr, or Sonarr.
- **How to Fix:** Retry in a moment and verify Radarr/Sonarr connectivity inside Seerr.

## SF-SEERR-404
- **Title:** Seerr Request Rejected
- **Meaning:** Seerr returned an error for this title or season request (for example, already requested or missing root folder).
- **How to Fix:** Open Seerr directly to check quality profiles and root folders.

## SF-SEERR-405
- **Title:** 7-Day Request Quota Reached
- **Meaning:** This profile has used all of its allowed media requests for the rolling 7-day window.
- **How to Fix:** Wait for older requests to age past 7 days or raise the profile's quota in **Manage Profiles**.

## SF-SEERR-406
- **Title:** Too Many Requests Submitted
- **Meaning:** Burst rate limit triggered due to rapid request submissions.
- **How to Fix:** Wait a minute before submitting more media requests.

---

## Temporary Guest Passes (`500`–`599`)

## SF-GUEST-501
- **Title:** Guest Passes Disabled
- **Meaning:** Temporary Guest Passes are turned off on this server.
- **How to Fix:** Enable **Temporary Guest Passes** in **Dashboard -> StreamFlix -> Features & Requests**.

## SF-GUEST-502
- **Title:** Guest Pass Invalid, Revoked, or Expired
- **Meaning:** The Guest Pass link/code has expired, reached its device cap, or was revoked by the host.
- **How to Fix:** Ask the server host to generate a fresh Guest Pass QR or invite link.

## SF-GUEST-503
- **Title:** Guest Pass Attempts Rate-Limited
- **Meaning:** Too many invalid Guest Pass codes were tried from this IP.
- **How to Fix:** Wait 5 minutes and paste the exact invite link or code.

## SF-GUEST-504
- **Title:** Action Restricted on Guest Pass
- **Meaning:** Temporary Guest Passes are locked to one viewer profile and cannot modify household profiles, settings, or layout, or approve Quick Connect sign-ins.
- **How to Fix:** Sign in with a full household account to manage profiles or preferences.

## SF-GUEST-505
- **Title:** Guest Pass Cannot Target Admin
- **Meaning:** For security, Guest Passes can never be linked to a Jellyfin Administrator profile.
- **How to Fix:** Assign the Guest Pass to a standard non-admin viewer profile.

---

## Administration & Watch Together (`600`–`699`)

## SF-ADMIN-601
- **Title:** Administrator Privileges Required
- **Meaning:** This action or page is restricted to an active Jellyfin Administrator.
- **How to Fix:** Switch to your Owner / Administrator profile first.

## SF-ADMIN-602
- **Title:** Configuration Save Validation Failed
- **Meaning:** One or more settings sent to `AdminConfig` were invalid or malformed.
- **How to Fix:** Review highlighted fields in StreamFlix Settings and save again.

## SF-WP-620
- **Title:** Watch Together Error
- **Meaning:** Could not create or update the Watch Together room.
- **How to Fix:** Verify Watch Together is enabled and try starting the room again.

## SF-WP-621
- **Title:** Watch Together Action Locked
- **Meaning:** Playback controls in this room are locked to the room host (or Watch Together is disabled for Kids).
- **How to Fix:** Ask the room host to unlock guest controls or control playback.

## SF-WP-622
- **Title:** Watch Together Room Closed
- **Meaning:** That Watch Together room code was not found or has ended.
- **How to Fix:** Ask the host for the active room link or start a new Watch Together room.

---

## Hub, Network & Server (`700`–`799`)

## SF-HUB-701
- **Title:** Home Hub Bootstrap Failed
- **Meaning:** StreamFlix could not load initial library data from Jellyfin (or the request timed out during a heavy library scan).
- **How to Fix:** Retry in a moment, run the **11-Point Health Check** in **System & Backup**, and verify your profile's Jellyfin user has library access.

## SF-REQ-740
- **Title:** Malformed Request Payload
- **Meaning:** The server rejected a request because a required parameter or JSON field was missing or invalid.
- **How to Fix:** Hard-refresh the browser tab or update your custom client request body.

## SF-REQ-743
- **Title:** Access Denied (`HTTP 403`)
- **Meaning:** Your current profile or session does not have permission for this resource.
- **How to Fix:** Check profile parental/library restrictions or switch to an authorized profile.

## SF-REQ-744
- **Title:** Item or Endpoint Not Found (`HTTP 404`)
- **Meaning:** The requested media item was removed from Jellyfin, or a reverse proxy blocked a `/StreamFlix/*` route.
- **How to Fix:** Rescan libraries if media moved, and confirm `/StreamFlix/*` routes reach Jellyfin.

## SF-REQ-749
- **Title:** Rate Limit Reached (`HTTP 429`)
- **Meaning:** Too many requests were sent in a short window.
- **How to Fix:** Wait a moment and retry.

## SF-SRV-750
- **Title:** Server Error (`HTTP 500`)
- **Meaning:** An unexpected exception occurred on the Jellyfin server or upstream proxy.
- **How to Fix:** Copy the sanitized diagnostic report and inspect **Jellyfin Dashboard -> Logs** for lines starting with `StreamFlix:`.

---

## Client UI Render Fault Boundaries (`800`–`899`)

## SF-UI-801
- **Title:** Isolated UI Widget or Card Render Fault
- **Meaning:** One individual card, carousel row, modal section, or player sub-widget encountered unexpected metadata and was safely skipped by StreamFlix's fault boundary so the rest of the UI continued rendering normally.
- **How to Fix:** Check browser DevTools Console for `[StreamFlix SF-UI-801]` to identify the malformed library item or metadata field, refresh metadata on that item in Jellyfin if needed, or share the sanitized diagnostic summary on GitHub Issues.

---

## Custom Client REST API `v1` (`900`–`999`)

## SF-API-901
- **Title:** Custom Client API Disabled
- **Meaning:** The administrator has turned off `/StreamFlix/Api/v1` in **Dashboard -> StreamFlix -> Features & Requests**.
- **How to Fix:** Enable **Enable StreamFlix Custom Client API for native TV, mobile & desktop apps** in StreamFlix Admin Settings.

## SF-API-902
- **Title:** Client API Authentication Required
- **Meaning:** The request to `/StreamFlix/Api/v1/*` did not include a valid Jellyfin access token (`Authorization: MediaBrowser Token="..."` or `X-Emby-Token`) or signed StreamFlix household session (`X-StreamFlix-Session`).
- **How to Fix:** Authenticate via `/StreamFlix/Api/v1/Auth/*` (or standard Jellyfin `/Users/AuthenticateByName`) and pass `X-Emby-Token` or `X-StreamFlix-Session` on every API call. Query-string tokens (`?api_key=`) are intentionally rejected on Custom Client API routes to prevent proxy log leakage.

## SF-API-903
- **Title:** Client API Scope Disabled
- **Meaning:** The requested capability scope (`Auth`, `Segments`, `Discovery`, `ProfileSync`, `WatchParty`, or `Seerr`) is currently disabled by the server administrator.
- **How to Fix:** Check `GET /StreamFlix/Api/v1/Capabilities` for active scopes or enable the scope under **Features & Requests -> Custom Client & Third-Party App API -> API Endpoint Scopes**.

## SF-API-904
- **Title:** Client API Rate-Limited (`HTTP 429`)
- **Meaning:** This client IP exceeded the per-minute Custom Client API rate limit (`Retry-After` header indicates seconds until reset).
- **How to Fix:** Respect the `Retry-After` response header, cache `/Capabilities` and `/Segments` per item, and ensure your reverse proxy forwards `X-Forwarded-For` from a trusted private proxy IP.

## SF-API-905
- **Title:** Browser Origin Not Allowlisted (`CORS`)
- **Meaning:** A browser-based web app sent a cross-origin request with an `Origin` header that is not listed in **Explicit Browser CORS Origins** (`CustomClientAllowedOrigins`).
- **How to Fix:** Add the exact `https://origin` (without path or wildcard `*`) to **Explicit Browser CORS Origins** in **Features & Requests**, or use a native non-browser HTTP client which does not send cross-site browser `Origin` headers.

---

## System Health Check Diagnostics (`SF-HC-01`–`SF-HC-11`)

These diagnostic check IDs are emitted by the **11-Point System Health Check** (`GET /StreamFlix/Admin/HealthCheck` in **Dashboard -> StreamFlix -> System & Backup**).

## SF-HC-01
- **Title:** Web UI Bundle & Pre-Compression
- **Meaning:** Verifies that the embedded StreamFlix JS and CSS bundles are non-empty, pre-compressed, and active via disk `index.html` injection and/or the Zero-Flash `IStartupFilter`.
- **How to Fix:** If flagged as an error, reinstall or rebuild the StreamFlix plugin DLL and restart Jellyfin so embedded assets load cleanly.

## SF-HC-02
- **Title:** Config & Signing Persistence
- **Meaning:** Verifies that `Jellyfin.Plugin.StreamFlix.xml`, its shadow JSON backup, and the HMAC-SHA256 `SessionSigningKey` are initialized on disk.
- **How to Fix:** Click **Save** once in **Dashboard -> StreamFlix** to initialize the XML config and shadow backup, and ensure Jellyfin's config directory is writable.

## SF-HC-03
- **Title:** Household Sign-In & Admin Security
- **Meaning:** Verifies that at least one household sign-in method (Google, Custom OIDC, Jellyfin Username & Password, or LAN bypass) is configured and that all Administrator-linked profiles are protected by a PIN or Account Lock.
- **How to Fix:** Configure a sign-in method in **Sign-In & SSO** and set a PIN or Account Lock on every Admin-linked profile in **Manage Profiles**.

## SF-HC-04
- **Title:** Profile to Jellyfin User Links
- **Meaning:** Checks that every configured StreamFlix profile points to an existing, active (non-disabled) Jellyfin Server User.
- **How to Fix:** Click **Repair Profile Links** in **System & Backup** or re-link/re-enable the user in **Jellyfin Dashboard -> Users**.

## SF-HC-05
- **Title:** Media Libraries & Hub Adapter
- **Meaning:** Verifies that StreamFlix can enumerate Jellyfin media libraries and populate the Home Hub showcase cache on the current Jellyfin ABI.
- **How to Fix:** Add at least one Movie or Show library in **Jellyfin Dashboard -> Libraries** and run a library scan.

## SF-HC-06
- **Title:** Origin, Subpath & Proxy Headers
- **Meaning:** Inspects the incoming host, URL subpath prefix, and HTTPS / `X-Forwarded-Proto` headers for reverse-proxy and OAuth/OIDC callback correctness.
- **How to Fix:** Configure your reverse proxy to forward `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-For`, and add the proxy IP to **Jellyfin Dashboard -> Networking -> Known Proxies**.

## SF-HC-07
- **Title:** Custom OIDC SSO Connectivity
- **Meaning:** Runs a live discovery check against the configured OIDC provider's `/.well-known/openid-configuration` endpoint when Custom OIDC is enabled.
- **How to Fix:** Verify the Issuer URL, Client ID, container DNS, and outbound HTTPS connectivity to your identity provider.

## SF-HC-08
- **Title:** Seerr Integration Connectivity
- **Meaning:** Runs a live connection check against the configured Seerr / Jellyseerr / Overseerr server when Seerr integration is enabled.
- **How to Fix:** Confirm the Seerr URL and API key in **Features & Requests**, and verify network reachability from the Jellyfin host.

## SF-HC-09
- **Title:** Skip Intro & Exact-Credits Engine
- **Meaning:** Reports whether Skip Intro / Next Episode credits detection is enabled and which segment sources (native Jellyfin `MediaSegments`, Intro Skipper plugin, Chapter markers) are available.
- **How to Fix:** Informational check; toggle Skip Intro under **Appearance & Home** if desired.

## SF-HC-10
- **Title:** Cooperative Web Middleware
- **Meaning:** Detects companion web-rewriting plugins (such as File Transformation or WebGPU Player) and confirms StreamFlix's startup filter cooperates cleanly alongside them.
- **How to Fix:** Informational check; no action needed unless a third-party plugin strips StreamFlix's `<script>` injection marker.

## SF-HC-11
- **Title:** Linked Profile Password Security
- **Meaning:** Audits non-admin Jellyfin server users linked to StreamFlix profiles to detect empty passwords that would allow passwordless sign-in on Jellyfin's native login form.
- **How to Fix:** Click **Randomize Empty Passwords** in **Dashboard -> StreamFlix -> System & Backup** (or assign passwords manually in **Jellyfin Dashboard -> Users**).
