# Security Architecture

StreamFlix is engineered around a **defense-in-depth, zero-trust security model** across both the Web UI and the `/StreamFlix/Api/v1` Custom Client REST API. Every boundary — cryptographic tokens, PIN verification, browser Origin/CORS validation, OIDC/Seerr outbound connections, file storage, and brute-force rate limiting — is enforced **server-side in C#**.

---

## 1. Cryptographic Household Sessions (`HMAC-SHA256 v1`)

- **256-Bit Random Signing Key:** On first startup, StreamFlix generates a 256-bit CSPRNG secret (`RandomNumberGenerator.GetBytes(32)`) stored exclusively in server-side plugin configuration (with atomic shadow-backup protection) and never exposed in `PublicConfig` or config exports unless secret export is explicitly requested by an Administrator.
- **Constant-Time Signature Verification:** Session tokens (`v1.<base64urlPayload>.<base64urlHmac>`) are verified using `CryptographicOperations.FixedTimeEquals`, eliminating timing side-channel attacks.
- **Instant Global Revocation Epoch (`SessionRevocationEpoch`):** Every signed token embeds the server's current `SessionRevocationEpoch` integer. Clicking **Revoke All Household Sessions** (or rotating security locks) increments the epoch and invalidates all active tokens globally in **O(1)** time without database table scans.
- **Dual Cookie + Header Transport:** Browser sessions use `HttpOnly; SameSite=Lax` cookies (`Secure` automatically over HTTPS), while native TV/mobile apps pass `X-StreamFlix-Session` and `X-Emby-Token` headers. Query-string tokens (`?api_key=`) are rejected on `/StreamFlix/Api/v1/*` so tokens never appear in proxy access logs.

---

## 2. Profile Isolation, PIN Hashing & Server-Enforced Parental Locks

- **Real Jellyfin User Mapping:** Every StreamFlix profile maps to an actual Jellyfin Server User (`Guid`). Library folder permissions (`EnabledFolders`), maximum parental ratings (`MaxParentalRating`), and remote WAN permissions (`EnableRemoteAccess`) are enforced by Jellyfin's native `IUserManager` / `ILibraryManager` ACLs on every item lookup — including `/StreamFlix/PublicConfig` profile switcher backdrop artwork (fail-closed when a profile has zero accessible libraries) — never merely hidden in CSS.
- **Empty-Password Linked Profile Auditing (`SF-HC-11`):** The 11-Point Health Doctor flags non-admin linked Jellyfin accounts that have an empty password and provides rate-limited, admin-only 1-click randomization (`POST /StreamFlix/Admin/RandomizeEmptyPasswords`).
- **PBKDF2-SHA256 (`210,000` Iterations) Profile PINs:** Profile PINs use a per-profile random 128-bit salt with 210,000 iterations of `Rfc2898DeriveBytes` (`HashAlgorithmName.SHA256`) and constant-time digest comparison (`CryptographicOperations.FixedTimeEquals`).
- **Account Locks (`Google` / `OIDC` / `Jellyfin`):** Profiles locked to a verified SSO email or OIDC `sub` cannot be activated by another household member even if they possess a valid household session (`SF-PROF-304`).
- **Server-Enforced Kids Bedtime Lock (`SF-PROF-308`):** Both `/StreamFlix/Profiles/Activate` and `/StreamFlix/Api/v1/Profiles/{id}/Activate` evaluate `IsProfileInBedtimeWindowLocalNow` on the server, preventing Kids profiles from minting new tokens on custom apps or API clients during bedtime hours.
- **Admin Privilege Escalation, Media Mutations & Quick Connect Isolation:** Guest Passes (`SF-GUEST-505`), Kids profiles, and non-admin callers (`SF-PROF-305`) can never link, edit, or mint tokens for a Jellyfin `IsAdministrator` user. Quick Connect sessions approved by non-admin users cannot elevate to Admin or bypass Owner-Only Setup. Quick Connect approvals by a Jellyfin Administrator are subject to `AdminFallbackLanOnly`, and the raw Jellyfin token is revoked instead of returned whenever an admin-linked profile is PIN- or Account-Locked. `StreamFlixStartupFilter` blocks native `POST /QuickConnect/Authorize`, subtitle-management routes (`/RemoteSearch/Subtitles`, `POST`/`DELETE /Videos/{id}/Subtitles`), playlist/item mutations (`POST`/`PUT`/`DELETE /Playlists*`, `DELETE /Items*`), and Live TV DVR mutations (`POST`/`PUT`/`DELETE`/`PATCH /LiveTv/Timers*`, `/LiveTv/SeriesTimers*`, `/LiveTv/Recordings*`) for `streamflix-guest-*` devices and Kids users while preserving read-only playback streaming. Built-in Book & Comic reader endpoints (`/StreamFlix/Books/*`) and In-Household Recommendations (`/StreamFlix/Recommendations*` and `/StreamFlix/Api/v1/Recommendations*`) enforce fail-closed multi-profile, Kids, PIN/account-lock, Guest Pass, item-type allowlist, and recipient library/rating ACL checks. Watch Together `queue_play_next` pre-validates caller item ACLs before mutating room media, revokes or re-binds Watch Party Guest Passes on any media change, and filters `UpNextQueue` entries per caller visibility (clearing queues for Guest sessions). Client-side Admin Dashboard styling (`#/dashboard`) runs strictly for non-Kids admin sessions, excludes third-party plugin configuration pages (`#/configurationpage`), and leaves native server authorization untouched.

---

## 3. Strict CSRF, Origin & Explicit CORS Defense (`StreamFlixSameOriginGuardAttribute`)

- **Browser CSRF Elimination:** Every state-changing controller action (`POST`, `PUT`, `DELETE`) is guarded by `[StreamFlixSameOriginGuard]`. Requests carrying browser `Origin`, `Referer`, or `Sec-Fetch-Site: cross-site` headers that do not match the Jellyfin server's canonical host are immediately rejected (`HTTP 403` · `SF-AUTH-112` / `SF-API-905`). Embedded Smart TV iframe shells (such as LG webOS over HTTPS, where Chromium reports `Sec-Fetch-Site: cross-site` for a local wrapper iframe) are permitted **only** when the request carries a Smart TV User-Agent, a strict `http`/`https` same-host `Origin`, and an empty or same-host `Referer`.
- **No Wildcard CORS — Ever:** `/StreamFlix/Api/v1/*` **never** emits `Access-Control-Allow-Origin: *`. Cross-origin browser preflights (`OPTIONS`) and requests succeed **only** if an Administrator has explicitly added that exact normalized `https://host[:port]` origin to `CustomClientAllowedOrigins` — and even then, `Vary: Origin` is emitted for cache safety.
- **Trusted Proxy Spoofing Protection:** `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Host` are honored **only** when the TCP peer (`RemoteIpAddress`) is loopback or private/LAN proxy space, preventing external attackers from spoofing client IPs to bypass rate limiters or LAN rules.

---

## 4. Multi-Layer Brute-Force Lockouts & `fail2ban` Integration

- **Dual-Key Rate Limiters:** Login, PIN verification, Guest Pass redemption, OIDC/QR polling, and Custom Client API routes enforce independent sliding-window counters per **client IP** and per **target profile ID** (preventing both single-IP credential stuffing and distributed botnet PIN guessing against one profile).
- **One-Time Cryptographic Relay Secrets:** Scan-with-Phone QR pairing (`/Auth/DeviceCode/*`) and Native OIDC PKCE relays (`/Auth/Oidc/*`) require a 256-bit `pollSecret` known only to the initiating device, expire automatically in minutes, and wipe the secret from memory on first claim.
- **Nginx-Safe `fail2ban` Audit Logging:** Failed logins, invalid PINs, and rejected Guest Passes emit Jellyfin-native denial lines (`Authentication request for "<name>" has been denied (IP: "<realClientIp>").`) so `fail2ban` jails can ban offending WAN IPs cleanly behind Nginx, Caddy, or Traefik.

---

## 5. Outbound SSRF Guard, Keyless Seerr Isolation & Binary Avatar Validation

- **OIDC, JWKS & Outbound Webhook SSRF Protection:** Outbound OIDC discovery, JWKS fetches, and admin-configured webhook deliveries (`Discord`, `Ntfy`, `Gotify`, `Pushover`) route through `ConnectSafeExternalSocketAsync`, validate URL schemes, block cloud metadata/link-local/private SSRF targets (`169.254.169.254`, loopback/unspecified misuse), and verify RSA/ECDSA ID token signatures, `iss`, `aud`, `exp`, and PKCE `code_verifier`. Webhook URLs and tokens are never logged or echoed in error payloads.
- **Zero-Exposure Seerr Proxy:** The server's Seerr / Jellyseerr API key stays strictly inside C# memory. Web and Custom Client API callers submit requests through StreamFlix's server-side proxy, which enforces per-profile 7-day quotas and strips upstream credentials.
- **Hardened Inline Book Reader & Magic-Byte Avatar Sanitization (Zero SVG/XSS):** Built-in EPUB/CBZ/PDF endpoints disable XML DTDs (`DtdProcessing.Prohibit`, `XmlResolver = null`), enforce strict archive entry/decompression size caps, sanitize EPUB HTML, and serve binary pages/assets with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'self'`. Custom profile photo uploads (`POST /StreamFlix/Profiles/{id}/Avatar`) enforce a strict 256 KB cap, PIN/Account Lock authorization, and raw binary magic headers to permit **only** binary `PNG`, `JPEG`, or `RIFF/WEBP` images (rejecting `SVG`, `HTML`, and `XML` payloads). Files are stored outside `PluginConfiguration.xml` under `DataPath/StreamFlix/Avatars/`, served via scoped `profile_avatar:v1` HMAC tokens for native `<img>` tags, and emitted with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`.
