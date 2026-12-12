# Authentication, Single Sign-On & Guest Passes

StreamFlix separates **Household Authentication** (proving a device belongs to your household or trusted circle) from **Profile Activation** (selecting an individual viewer's Jellyfin account, Continue Watching history, and parental controls).

---

## 1. Supported Sign-In Methods

You can enable any combination of sign-in methods in **Dashboard → StreamFlix → Sign-In & SSO**:

1. **Custom OpenID Connect (`OIDC` + `PKCE`):** Works with **Pocket ID**, **Authentik**, **Authelia**, **Keycloak**, **Kanidm**, **Zitadel**, and **Okta**. Supports Passkeys/WebAuthn, hardware security keys, and 2FA.
2. **Google Sign-In (`OAuth 2.0`):** One-tap household login verified server-side against your Google OAuth Client ID and **Approved Google Accounts** allowlist.
3. **Scan with Phone (`QR Device Pairing`):** Displays an instant QR code + short pairing code (`M9X-24P`) on TVs, desktop apps, or living-room browsers. Scanning with an already-signed-in phone unlocks the TV in one tap — zero password typing on remotes.
4. **Jellyfin Quick Connect (Smart TV Gate):** Displays a 6-digit Jellyfin Quick Connect code directly on Smart TVs (`POST /StreamFlix/Auth/QuickConnect/Begin` and `Poll`) so household members can authorize TVs from any signed-in Jellyfin app.
5. **Standard Jellyfin Username & Password:** Uses existing Jellyfin credentials with optional **Admin-Only LAN Fallback**.
6. **Temporary QR Guest Passes:** Time-limited, device-capped invite links and QR codes locked to a single non-admin viewer profile.
7. **LAN / Tailscale Auto-Bypass (Optional):** Optionally skip the outer household sign-in gate on RFC1918 home LANs (and optionally Tailscale CGNAT `100.64.0.0/10`) while **still enforcing Profile PINs, Account Locks, and Kids Bedtime Locks**.

---

## 2. Setting Up Custom OpenID Connect (`OIDC`)

1. In your Identity Provider (`Pocket ID`, `Authentik`, `Authelia`, `Keycloak`), create an **OIDC Confidential (or Public PKCE) Client**.
2. Copy the exact **Redirect URI** shown in **Dashboard → StreamFlix → Sign-In & SSO**:
   ```text
   https://cinema.example.com/StreamFlix/Oidc/Callback
   ```
   *(If Jellyfin runs under a subpath such as `/jellyfin`, copy `https://cinema.example.com/jellyfin/StreamFlix/Oidc/Callback`.)*
3. Paste your **OIDC Issuer / Discovery URL** (the base URL serving `/.well-known/openid-configuration`), **Client ID**, and optional **Client Secret** into StreamFlix.
4. Click **Test OIDC Discovery** to verify server-to-IdP HTTPS connectivity and JWKS signing keys (`SF-HC-07`).
5. Optionally enable **Restrict to Approved OIDC Users** and list allowed emails, usernames, or `sub` identifiers.

---

## 3. Setting Up Google Sign-In (`OAuth 2.0`)

1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) and create an **OAuth 2.0 Web Application** client.
2. Add your exact HTTPS server origin (e.g. `https://cinema.example.com`) under **Authorized JavaScript origins**.
3. Add both redirect URIs shown in StreamFlix Admin Settings under **Authorized redirect URIs**:
   ```text
   https://cinema.example.com/web/
   https://cinema.example.com/web/index.html
   ```
   *(Under a subpath such as `/jellyfin`, copy `https://cinema.example.com/jellyfin/web/` and `https://cinema.example.com/jellyfin/web/index.html` exactly as displayed.)*
4. Paste the **Client ID** (and optional **Client Secret** for TV/Desktop redirect flows) into **Sign-In & SSO**, add your family's Gmail addresses to **Approved Google Accounts**, and save.

---

## 4. Household vs. External Profiles & Account Locks

Each StreamFlix profile can be configured in **Manage Profiles** (`Access & Parental` and `Account & Playback` tabs):

- **Household Profile (Default):** Appears on the shared living-room **Who's Watching?** picker. Can optionally be protected with a **4–8 digit PIN** and/or **Account Lock** (`Google`, `OIDC`, or `Jellyfin`).
- **External-Only Profile:** Hidden from shared household pickers; appears **only** when that exact external friend/family member signs in with their locked SSO/Jellyfin identity.
- **Kids Profile:** Enforces age-rating caps, folder whitelist, simplified Kids World hub, optional **Adult PIN Exit Lock**, and server-enforced **Bedtime Schedule** (`HH:mm`–`HH:mm`).

---

## 5. Temporary QR Guest Passes

Generate Guest Passes from the **Account Menu → Guest Passes** (or **Features & Requests**):

- Choose a **non-admin** target profile (e.g. `Guest`), an expiration window (`4 hours` up to `30 days`), and a maximum device redemption count (`1`–`10` devices).
- Share the generated **QR code** or `?sf_guest=...` link. When added inside a **Watch Together** room, the Guest Pass is automatically scoped to **that active movie and Watch Party only** (revoked immediately when the room ends or switches titles), and replaces the household QR with a **single universal combo QR** (signed-in household members join with their own profile without consuming a guest slot; friends without an account sign in as Guest).
- Guest Pass viewers are cryptographically locked to that single profile (`SF-GUEST-504`), cannot edit profiles or server settings, and can be revoked in one click at any time.

---

## 6. Smart TV Sign-In Gate (LG webOS, Tizen & D-Pad TVs)

On TV clients, StreamFlix switches the Household Sign-In Gate to a focused remote-friendly layout that shows only TV-appropriate sign-in options:
- **Scan with Phone** (StreamFlix QR Device Pairing) — shown by default.
- **Jellyfin Username & Password** — shown alongside Scan with Phone only when **Jellyfin Username & Password Login** is enabled in **Sign-In & SSO**.
- **Jellyfin Quick Connect** (opt-in button) — disabled by default; shown as an optional button only when **Jellyfin Quick Connect on Smart TVs** (`AllowTvQuickConnect`) is enabled in **Sign-In & SSO** AND Quick Connect is enabled in Jellyfin Dashboard → General.

Browser-redirect OAuth/OIDC popups and Guest Pass forms are omitted from the main TV gate so remote users never hit dead-end embedded WebView redirects. For security, Quick Connect sessions approved by non-admin Jellyfin users cannot elevate to Admin or bypass Owner-Only Setup, PIN locks, or Kids Bedtime. Approvals by a Jellyfin Administrator issue an admin session subject to `AdminFallbackLanOnly`, and the raw Jellyfin token is revoked instead of returned whenever an admin-linked profile is PIN- or Account-Locked. Kids profiles cannot sign in a TV with Quick Connect, and native `POST /QuickConnect/Authorize` requests from Guest Pass devices or Kids profiles are blocked server-side.
