# Custom Client REST API (`v1` / `1.1`)

StreamFlix includes a versioned **Custom Client REST API** rooted at **`/StreamFlix/Api/v1`** (current contract **`apiVersion: "1.1"`**, fully backwards-compatible with `1.0` clients). All routes enforce StreamFlix household authentication, per-scope kill switches, rate limits, Kids/Guest isolation, and explicit browser CORS origin allowlisting so native **Swift / Apple TV**, **Kotlin / Android TV**, **Flutter**, **Roku**, **Kodi**, **MPV**, **Electron**, and companion clients can integrate with StreamFlix outside the Web UI.

A self-contained **OpenAPI `3.1.0`** schema for all `/StreamFlix/Api/v1/*` routes is served at **`GET /StreamFlix/Api/v1/openapi.json`** whenever the Custom Client API is enabled.

---

## 1. Quick Start & Admin Controls

Administrators can enable or disable the Custom Client API in **three** places:
1. **First-Run Guided Setup Wizard (`Step 4: Playback Extras & Launch`):** Toggle **Custom Client & Third-Party App API (`/StreamFlix/Api/v1`)** on or off during initial setup.
2. **Sign-In & SSO (`Dashboard -> StreamFlix -> Sign-In & SSO -> Network Rules & Admin Fallback`):** Master toggle to disable or re-enable external `/StreamFlix/Api/v1/*` access alongside authentication rules.
3. **Features & Requests (`Dashboard -> StreamFlix -> Features & Requests -> Custom Client & Third-Party App API`):** Master switch plus granular per-scope controls and CORS allowlist:

- **Master Kill-Switch (`EnableCustomClientApi`):** Unchecking disables all `/StreamFlix/Api/v1/*` routes immediately (`HTTP 403` · `SF-API-901`), including `/StreamFlix/Api/v1/openapi.json`, while StreamFlix Web and Jellyfin Desktop continue operating normally.
- **6 Independent Capability Scopes** (inside the collapsible *API Endpoint Scopes & Browser CORS Allowlist* drawer):
  1. `auth` — Household sign-in, Scan-with-Phone QR Device Pairing, OIDC PKCE Relay, WebAuthn/FIDO2 Passkey login & system-browser relay, Guest Pass redemption, and Profile Activation (`ClientApiAllowAuth`).
  2. `segments` — Unified Skip Intro, Recap, Commercial, Preview, and Credits spans across Jellyfin `IMediaSegmentManager`, Intro Skipper, and named chapters (`ClientApiAllowSegments`).
  3. `discovery` — Single-request Cinema Hub bootstrap (with compact `mediaSpecs`), Top 10 rankings, Hero billboard pool, Franchise Collection timelines, and Trailer resolution (`ClientApiAllowDiscovery`).
  4. `profileSync` — Server-synced per-profile visual/playback/card-badge preferences, household title recommendations, and PBKDF2 PIN verification (`ClientApiAllowProfileSync`).
  5. `watchParty` — Cross-device Watch Together rooms, millisecond drift sync, host-locked playback commands, chat, reactions, and the shared Up Next queue (`ClientApiAllowWatchParty`).
  6. `seerr` — Keyless Seerr / Jellyseerr / Overseerr search, requests, Discover feeds/filters/lookup, per-ID similar/recommended titles, and TMDB collections without exposing the server's Seerr API key (`ClientApiAllowSeerr`).
- **Explicit Browser CORS Allowlist (`CustomClientAllowedOrigins`):** Native mobile, TV, and desktop apps do **not** send cross-site browser `Origin` headers and work out of the box. Browser-based web apps hosted on a separate origin must be explicitly listed (`https://tv.example.com`, one per line; wildcards `*` are never permitted).

---

## 2. Authentication Headers

Authenticated user routes under `/StreamFlix/Api/v1/*` require a Jellyfin user token (`Authorization` or `X-Emby-Token`). `/StreamFlix/Api/v1/Profiles/{profileId}/Activate` requires `X-StreamFlix-Session`, `/StreamFlix/Api/v1/Profiles` accepts either `X-StreamFlix-Session` or a Jellyfin user token, and sending both headers enables account-lock verification on locked profiles:

| Header | Purpose | Example |
| :--- | :--- | :--- |
| `Authorization` or `X-Emby-Token` | Standard Jellyfin access token minted for the active profile's linked Jellyfin user (compatible with existing Jellyfin SDKs). | `Authorization: MediaBrowser Client="MyTVApp", Device="AppleTV", DeviceId="tv-01", Version="1.0.0", Token="<JELLYFIN_ACCESS_TOKEN>"` |
| `X-StreamFlix-Session` | Signed HMAC-SHA256 `v1` StreamFlix household, OIDC, passkey, or Guest Pass session token (`streamflix_session` cookie or header). Required when activating profiles, switching into Google/OIDC account-locked profiles, or listing household profiles before activating a Jellyfin user. | `X-StreamFlix-Session: v1.<payload>.<hmacSignature>` |

> **Security Note:** Query-string tokens (`?api_key=...`) are **intentionally rejected** on `/StreamFlix/Api/v1/*` (`SF-API-902`) so credentials never leak into reverse-proxy access logs or `Referer` headers.

---

## 3. Complete Endpoint Reference (`/StreamFlix/Api/v1`)

### A. OpenAPI Specification & Capabilities (`Scope: Base`)

| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/openapi.json` | Public (Rate-Limited) | Returns the self-contained **OpenAPI `3.1.0`** JSON specification for `/StreamFlix/Api/v1/*`. Gated by `EnableCustomClientApi`, browser CORS origin allowlist (`SF-API-905`), `Cache-Control: no-store`, and rate limiting (`SF-API-904`). Exposes zero secrets, user data, or local filesystem paths. |
| `GET` | `/StreamFlix/Api/v1/Capabilities` | `X-Emby-Token` / `Authorization` | Returns `apiVersion` (`"1.1"`), `pluginVersion`, `openApiUrl`, enabled `scopes`, `features` (`skipIntro`, `autoSkipAllowed`, `hoverVideoPreviews`, `collectionShowcase`, `watchTogether`, `liveTv`, `seerrRequests`, `seerrDiscover`, `kidsMode`, `passkeys`, `cardBadges`, `recommendations`, `mediaSpecs`), effective `cardBadges` styling config, `passkeys` eligibility metadata, and active `user` summary. |

#### Example Response (`GET /StreamFlix/Api/v1/Capabilities`)
```json
{
  "ok": true,
  "apiVersion": "1.1",
  "pluginVersion": "1.1.0.0",
  "serverId": "0123456789abcdef0123456789abcdef",
  "serverName": "Home Cinema",
  "brandName": "StreamFlix",
  "accentColor": "#E50914",
  "openApiUrl": "/StreamFlix/Api/v1/openapi.json",
  "scopes": {
    "auth": true,
    "discovery": true,
    "segments": true,
    "profileSync": true,
    "watchParty": true,
    "seerr": true
  },
  "features": {
    "skipIntro": true,
    "autoSkipAllowed": true,
    "hoverVideoPreviews": true,
    "collectionShowcase": true,
    "watchTogether": true,
    "liveTv": false,
    "seerrRequests": true,
    "seerrDiscover": true,
    "kidsMode": true,
    "passkeys": true,
    "cardBadges": true,
    "recommendations": true,
    "mediaSpecs": true
  },
  "cardBadges": {
    "style": "pills",
    "iconMode": "icons",
    "tone": "monochrome",
    "showResolution": true,
    "includeHd": false,
    "showVideoRange": true,
    "showAudio": true,
    "includeSurround": false,
    "showStatus": true
  },
  "passkeys": {
    "enabled": true,
    "configured": true,
    "originSupported": true,
    "rpId": "cinema.example.com",
    "relaySupported": true,
    "allowedForCaller": true
  },
  "user": {
    "id": "a1111111111111111111111111111111",
    "username": "alex",
    "isAdmin": true,
    "profileId": "profile-alex",
    "profileName": "Alex",
    "isKids": false,
    "bedtimeActive": false
  }
}
```

---

### B. Pre-Auth, SSO, Passkeys, QR Pairing & Profile Activation (`Scope: auth`)

| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Auth/Config` | Public (Rate-Limited) | Returns `apiVersion` (`"1.1"`), `brandName`, `accentColor`, `isLocalLan`, `lanBypassActive`, enabled sign-in `methods` (`deviceQr`, `google`, `oidc`, `oidcProviderName`, `jellyfinPassword`, `adminFallback`, `guestPass`, `passkeys`), and `passkeys` ceremony metadata (`enabled`, `configured`, `originSupported`, `rpId`, `relaySupported`, `algorithms`) without exposing secrets, credential IDs, profiles, or user identities. |
| `POST` | `/StreamFlix/Api/v1/Auth/Login` | Public (Brute-Force Guarded) | Authenticates with `{ "username": "...", "password": "...", "deviceId": "...", "deviceName": "...", "appName": "...", "appVersion": "..." }` and returns a signed `sessionToken` (`X-StreamFlix-Session`) and session metadata. |
| `POST` | `/StreamFlix/Api/v1/Auth/DeviceCode/Begin` | Public (Rate-Limited) | Starts a **Scan-with-Phone** QR pairing session for TVs/consoles; returns `{ pairId, code, pollSecret, pairUrl, qrSvg, expiresAt }`. |
| `POST` | `/StreamFlix/Api/v1/Auth/DeviceCode/Poll` | `pollSecret` | Polls `{ "pairId": "...", "pollSecret": "..." }`; once approved on a phone, claims and returns the household `sessionToken` once and destroys the relay secret. |
| `POST` | `/StreamFlix/Api/v1/Auth/Oidc/Begin` | Public (Rate-Limited) | Starts a system-browser **OIDC PKCE Relay** flow (`Authentik`, `Authelia`, `Pocket ID`, `Keycloak`); returns `{ authorizeUrl, stateId, pollSecret }`. |
| `POST` | `/StreamFlix/Api/v1/Auth/Oidc/Poll` | `pollSecret` | Polls `{ "stateId": "...", "pollSecret": "..." }` while the user completes IdP login in `ASWebAuthenticationSession` / Chrome Custom Tabs; returns one-time `sessionToken` upon completion. |
| `POST` | `/StreamFlix/Api/v1/Auth/Passkey/Begin` | Public (Rate-Limited) | Starts a **WebAuthn / FIDO2** passkey assertion ceremony (shared 30 req / 5 min window); returns `{ ok, challengeId, publicKey: { challenge, rpId, timeout, userVerification } }`. Requires HTTPS (or `localhost`) (`SF-AUTH-115`) and is blocked for Kids/Guest sessions (`SF-PROF-307`) and disabled servers (`SF-AUTH-113`). |
| `POST` | `/StreamFlix/Api/v1/Auth/Passkey/Finish` | Public (Lockout-Guarded) | Verifies direct WebAuthn assertions (`{ "challengeId", "credentialId", "clientDataJSON", "authenticatorData", "signature", "deviceId", "deviceName", "appName", "appVersion" }`; `ES256`/`RS256`, `UP`+`UV`, origin/RP-ID binding, monotonic `signCount`) under atomic per-IP + per-credential lockout protection (`SF-AUTH-103`) and shared 20 req / 5 min burst window, then mints a passkey-bound `sessionToken` and `jellyfinAccessToken`. Direct assertions require same-origin or native non-`Origin` requests; cross-origin browser apps must use the Relay endpoints below. Blocked for Kids/Guest sessions (`SF-PROF-307`). |
| `POST` | `/StreamFlix/Api/v1/Auth/Passkey/Relay/Begin` | Public (Rate-Limited) | Starts a system-browser passkey sign-in relay (shared 20 req / 5 min window) for WebView, cross-origin browser, or native apps that delegate WebAuthn to the OS browser; returns `{ ok, stateId, pollSecret, verificationCode, rpId, launchPath, expiresInSeconds }`. Open `launchPath` in the system browser for explicit user confirmation (`XXX-XXX` code). |
| `POST` | `/StreamFlix/Api/v1/Auth/Passkey/Relay/Poll` | `pollSecret` | Polls `{ "stateId": "...", "pollSecret": "..." }` for a login relay (shared 240 req / 5 min window); once the passkey assertion completes in the system browser, atomically claims the login handoff once and mints `{ status: "complete", kind: "login", verified: true, sessionToken, jellyfinAccessToken, ... }`. Rejects registration relays and blocks disabled servers (`SF-AUTH-113`) and Kids/Guest sessions (`SF-PROF-307`). |
| `POST` | `/StreamFlix/Api/v1/Auth/GuestPass/Redeem` | Public (Brute-Force Guarded) | Redeems `{ "code": "GP-...", "deviceId": "...", "deviceName": "..." }` and returns a profile-locked `sessionToken` + scoped Jellyfin `accessToken` + `expiresAt`. |
| `POST` | `/StreamFlix/Api/v1/Profiles/{profileId}/Activate` | `X-StreamFlix-Session` | Verifies Account Lock, optional PBKDF2 `{ "pin": "1234" }`, Kids Exit Adult PIN, and **server-side Kids Bedtime Window** (`SF-PROF-308`), then mints a device-scoped Jellyfin `accessToken` + `jellyfinUserId` for native playback. |

#### Example Response (`GET /StreamFlix/Api/v1/Auth/Config`)
```json
{
  "ok": true,
  "apiVersion": "1.1",
  "brandName": "StreamFlix",
  "accentColor": "#E50914",
  "isLocalLan": false,
  "lanBypassActive": false,
  "methods": {
    "deviceQr": true,
    "google": true,
    "oidc": true,
    "oidcProviderName": "Authentik",
    "jellyfinPassword": false,
    "adminFallback": false,
    "guestPass": true,
    "passkeys": true
  },
  "passkeys": {
    "enabled": true,
    "configured": true,
    "originSupported": true,
    "rpId": "cinema.example.com",
    "relaySupported": true,
    "algorithms": [-7, -257]
  }
}
```

---

### C. Profile Sync & Household Recommendations (`Scope: profileSync`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Profiles` | Lists profiles visible to the caller's `X-StreamFlix-Session` or Jellyfin user token, including avatar metadata (`useCustomAvatarImage`, `avatarImageTag`, `avatarToken`), `isKids`, `maturityRating`, `bedtimeActive`, `hasPin`, `accountLocked`, and scoped `preferences`. |
| `GET` | `/StreamFlix/Api/v1/Profiles/Me` | Resolves the StreamFlix profile mapped to the current Jellyfin user token, returning profile metadata and effective synced preferences. |
| `GET` / `POST` | `/StreamFlix/Api/v1/Profiles/Me/Preferences` | Reads or updates per-profile preferences (`resetToDefault`, `visualPreset`, `cardDensity`, `uiScale`, `uiLanguage`, `cardBadgeStyle`, `autoplayNextEpisode`, `autoplayPreviews`, `autoSkipIntroMode`, `homeRowOrder`, `homeHiddenRows`, `navOrder`). Blocked for Kids profiles and Guest Pass sessions. |
| `POST` | `/StreamFlix/Api/v1/Profiles/{profileId}/VerifyPin` | Constant-time server verification of `{ "pin": "..." }` guarded by atomic per-IP + per-profile lockouts (`SF-PIN-313`). |
| `GET` | `/StreamFlix/Api/v1/Recommendations` | Returns incoming in-household title recommendations (`recommendations`, `unreadCount`) for the active profile (optional `?profileId=`), filtered server-side against Jellyfin visibility, allowed libraries, Kids ratings, and recommendable item types. Guest Pass sessions receive an empty list. |
| `POST` | `/StreamFlix/Api/v1/Recommendations` | Sends a recommendation (`{ "fromProfileId", "toProfileId", "itemId", "note" }`) to another household profile. Recipient must be linked to an active Jellyfin user that can see the title; only movies, series, seasons, episodes, videos, and books can be recommended (video types only for Kids recipients). |
| `POST` | `/StreamFlix/Api/v1/Recommendations/Read` | Marks one (`recommendationId`) or all (`markAll: true`) incoming recommendations for the active profile as read. |
| `DELETE` | `/StreamFlix/Api/v1/Recommendations/{recommendationId}` | Dismisses an incoming recommendation for the active profile (optional `?profileId=`). Blocked for Guest Pass sessions. |

> **Profile Isolation:** On recommendation routes, a non-admin caller may only act as a profile linked to its Jellyfin user whose account lock is satisfied; PIN-protected profiles on a shared Jellyfin user and adult profiles on a Jellyfin user shared with a Kids profile are rejected instead of falling back to another profile.

---

### D. Unified Skip Intro, Recap, Preview, Commercial & Credits (`Scope: segments`)

Unifies all three Jellyfin marker sources (`Jellyfin 10.10+/12 IMediaSegmentManager`, the **Intro Skipper** plugin, and named **Chapter** markers) behind a single authenticated call with per-user visibility and Kids enforcement:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Items/{itemId}/Segments` | Returns top-level intro convenience fields (`valid`, `introStart`, `introEnd`), `runtimeTicks`, `skipIntroEnabled`, `autoSkipMode`, and normalized `segments` spans (`intro`, `recap`, `preview`, `commercial`, `credits`). |
| `GET` | `/StreamFlix/Api/v1/Episodes/{itemId}/Segments` | Drop-in episode route alias returning the exact same unified payload. |

#### Example Response (`GET /StreamFlix/Api/v1/Items/{itemId}/Segments`)
```json
{
  "ok": true,
  "itemId": "a2222222222222222222222222222222",
  "runtimeTicks": 7340000000,
  "skipIntroEnabled": true,
  "autoSkipMode": "intro_recap",
  "valid": true,
  "introStart": 10.0,
  "introEnd": 76.0,
  "segments": {
    "intro": {
      "startSeconds": 10.0,
      "endSeconds": 76.0,
      "startTicks": 100000000,
      "endTicks": 760000000,
      "source": "MediaSegments"
    },
    "recap": null,
    "preview": null,
    "commercial": null,
    "credits": {
      "startSeconds": 688.0,
      "endSeconds": 734.0,
      "startTicks": 6880000000,
      "endTicks": 7340000000,
      "source": "Chapters"
    }
  }
}
```

---

### E. Cinema Hub Discovery, Top 10, Collections & Trailers (`Scope: discovery`)

Item summaries returned by Discovery endpoints include compact **`MediaSpecs`** (`{ "res": "4K", "hdr": "DV", "audio": "Atmos" }`) populated from Jellyfin media streams with server-side bounded TTL caching.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Discovery/Bootstrap` | Single-roundtrip Cinema Hub payload (`profileId`, `isKids`, `preferences`, and `hub` with views, resume, next-up, favorites, movies, series, books, collections, hero pool, and popularity scores) filtered by standalone item visibility, allowed libraries, and Kids ratings. |
| `GET` | `/StreamFlix/Api/v1/Discovery/Top10?mediaType=all\|movies\|series&limit=10` | Server-computed Top 10 ranked list (`selectionMode`, `count`, `items`) with engagement scores, artwork tags, and compact `MediaSpecs`. |
| `GET` | `/StreamFlix/Api/v1/Discovery/Hero?contentType=all\|movies\|series&limit=8` | Curated Hero Billboard items plus rotation and trailer preview settings (`selectionMode`, `contentType`, `rotationSeconds`, `trailerPreviewEnabled`, `trailerPreviewSeconds`, `allowTrailerAudio`, `items`). |
| `GET` | `/StreamFlix/Api/v1/Discovery/Collections/{boxSetId}` | Franchise Collection timeline with chronological items, watch counts, progress, total runtime, and next-to-watch item. |
| `GET` | `/StreamFlix/Api/v1/Items/{itemId}/Trailer` | Resolves local Jellyfin trailer streams (`localTrailerId`) or verified embeddable YouTube trailer IDs (`youtubeId`) with 24-hour server-side caching. |

---

### F. Cross-Device Watch Together (`Scope: watchParty`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/WatchParty/Rooms` | Lists active Watch Together rooms whose media is accessible to the caller (`serverNowUtcMs`, `rooms`). Disabled for Kids profiles. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Create` | Creates a synchronized room (`name`, `itemId`, `startPositionSeconds`, `hostControlOnly`) and returns the room snapshot. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Join` | Joins a room by `roomId`. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Sync` | Reports participant playback telemetry (`positionSeconds`, `isPlaying`, `isBuffering`) and dispatches room commands (`sync`, `play`, `pause`, `seek`, `switch_item`, `toggle_host_only`, `chat`, `react` with `heart`/`laugh`/`fire`/`clap`/`wow`/`popcorn`/`cry`/`thumbsup`, and Up Next queue actions `queue_add`/`queue_remove`/`queue_play_next` with optional `queueEntryId`; queue writes are disabled for Guest Passes). Queued titles outside the caller's library scope are omitted. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Leave` | Leaves (or closes if host sets `closeRoom: true`) the active Watch Together room. |

---

### G. Keyless Seerr Requests & Discover (`Scope: seerr`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Seerr/Search?query=...` | Searches Seerr / Jellyseerr / Overseerr without exposing the server's Seerr API key to client devices. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Requests` | Lists recent media requests, download progress, and available items with verified local `jellyfinMediaId` mappings. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Details/{movie\|tv}/{tmdbId}` | Returns TMDB details, seasons, episode counts, 4K/HD Radarr/Sonarr server tiers, cast, and current availability status. |
| `POST` | `/StreamFlix/Api/v1/Seerr/Request` | Submits a movie or multi-season TV request (`{ "tmdbId": 44801, "mediaType": "tv", "seasons": [1, 2], "is4k": false }`), enforcing per-profile 7-day request quotas and Kids/Guest restrictions server-side. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Discover` | Browses Seerr Discover feeds (`feed=overview\|trending\|movies\|tv\|upcoming\|watchlist`) with optional filter params (`mediaType`, `sortBy`, `genres`, `yearFrom`, `yearTo`, `minRating`, `maxRating`, `minVotes`, `language`, `watchRegion`, `watchProviders`, `minRuntime`, `maxRuntime`, `studioId`, `networkId`, `personId`, `collectionId`, `keywords`, `certification`, `availability`, `page`, `query`). Enforces Kids certification clamping (`PG`/`TV-PG`) and Guest Pass watchlist isolation. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Discover/Filters?watchRegion=US` | Returns movie/TV genre catalogs, regional streaming watch providers, and original language facets for Discover filters. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Discover/Lookup?kind=keyword\|studio\|network\|person&query=...` | Typeahead lookup resolving TMDB IDs for keywords, studios, TV networks, or people to pass to `/Seerr/Discover`. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Similar/{movie\|tv}/{tmdbId}?kind=recommendations\|similar` | Returns per-TMDB-ID Seerr recommendations or similar titles with local library match resolution and Kids safety filtering. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Collection/{collectionId}` | Returns titles in a TMDB franchise collection with local availability status and Kids safety filtering. |

---

## 4. Client Code Examples

### `curl` — Fetch OpenAPI 3.1.0 Spec & Unified Skip Segments
```bash
# Inspect OpenAPI 3.1.0 specification
curl -sS "https://cinema.example.com/StreamFlix/Api/v1/openapi.json" | jq '.openapi, .info.version, (.paths | keys | length)'

# Fetch unified Intro / Recap / Credits segments
curl -sS "https://cinema.example.com/StreamFlix/Api/v1/Items/a2222222222222222222222222222222/Segments" \
  -H "X-Emby-Token: YOUR_JELLYFIN_ACCESS_TOKEN"
```

### Swift (`URLSession` — iOS / tvOS Skip Segment Loader)
```swift
struct SegmentSpan: Decodable {
    let startSeconds: Double
    let endSeconds: Double
    let source: String
}

struct SegmentMap: Decodable {
    let intro: SegmentSpan?
    let recap: SegmentSpan?
    let preview: SegmentSpan?
    let commercial: SegmentSpan?
    let credits: SegmentSpan?
}

struct SegmentsResponse: Decodable {
    let ok: Bool
    let autoSkipMode: String
    let valid: Bool
    let introStart: Double
    let introEnd: Double
    let segments: SegmentMap
}

func fetchSegments(serverBase: URL, itemId: String, jellyfinToken: String) async throws -> SegmentsResponse {
    var req = URLRequest(url: serverBase.appendingPathComponent("StreamFlix/Api/v1/Items/\(itemId)/Segments"))
    req.setValue(jellyfinToken, forHTTPHeaderField: "X-Emby-Token")
    let (data, response) = try await URLSession.shared.data(for: req)
    guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
        throw URLError(.userAuthenticationRequired)
    }
    return try JSONDecoder().decode(SegmentsResponse.self, from: data)
}
```

### Kotlin (`OkHttp` — Android TV QR Device Pairing)
```kotlin
fun beginTvQrPairing(client: OkHttpClient, baseUrl: String): JSONObject {
    val body = """{"clientOrigin":"$baseUrl"}"""
        .toRequestBody("application/json".toMediaType())
    val req = Request.Builder()
        .url("$baseUrl/StreamFlix/Api/v1/Auth/DeviceCode/Begin")
        .post(body)
        .build()
    client.newCall(req).execute().use { res ->
        check(res.isSuccessful) { "QR begin failed: HTTP ${res.code}" }
        return JSONObject(res.body!!.string())
    }
}
```

### TypeScript — Direct Passkey Login (`v1.1`) & Keyless Seerr Request
```ts
export async function signInWithPasskey(
  serverUrl: string,
  signAssertion: (publicKey: { challenge: string; rpId: string; timeout: number; userVerification: string }) => Promise<{
    credentialId: string;
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
  }>
) {
  const beginRes = await fetch(`${serverUrl}/StreamFlix/Api/v1/Auth/Passkey/Begin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceName: 'Desktop Client' })
  });
  if (!beginRes.ok) throw await beginRes.json();
  const begin = await beginRes.json();

  const assertion = await signAssertion(begin.publicKey);
  const finishRes = await fetch(`${serverUrl}/StreamFlix/Api/v1/Auth/Passkey/Finish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challengeId: begin.challengeId,
      credentialId: assertion.credentialId,
      clientDataJSON: assertion.clientDataJSON,
      authenticatorData: assertion.authenticatorData,
      signature: assertion.signature,
      appName: 'My Desktop Client',
      deviceName: 'Desktop Client'
    })
  });
  if (!finishRes.ok) throw await finishRes.json();
  return finishRes.json();
}

export async function requestSeriesSeasons(
  serverUrl: string,
  jellyfinToken: string,
  sessionToken: string,
  tmdbId: number,
  seasons: number[]
) {
  const res = await fetch(`${serverUrl}/StreamFlix/Api/v1/Seerr/Request`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Emby-Token': jellyfinToken,
      'X-StreamFlix-Session': sessionToken
    },
    body: JSON.stringify({ tmdbId, mediaType: 'tv', seasons, is4k: false })
  });
  if (!res.ok) throw await res.json();
  return res.json();
}
```

---

## 5. Companion SDK Starter Clients

### TypeScript / JavaScript (`StreamFlixClient`)
```ts
export interface StreamFlixClientOptions {
  baseUrl: string;
  jellyfinToken?: string;
  sessionToken?: string;
}

export class StreamFlixClient {
  private readonly baseUrl: string;
  private jellyfinToken?: string;
  private sessionToken?: string;

  constructor(opts: StreamFlixClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.jellyfinToken = opts.jellyfinToken;
    this.sessionToken = opts.sessionToken;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json', ...extra };
    if (this.jellyfinToken) h['X-Emby-Token'] = this.jellyfinToken;
    if (this.sessionToken) h['X-StreamFlix-Session'] = this.sessionToken;
    return h;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) || {})
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = body.errorCode || body.code || `HTTP_${res.status}`;
      throw new Error(`${code}: ${body.message || res.statusText}`);
    }
    return body as T;
  }

  getOpenApiSpec() { return this.request('/StreamFlix/Api/v1/openapi.json'); }
  getAuthConfig() { return this.request('/StreamFlix/Api/v1/Auth/Config'); }
  getCapabilities() { return this.request('/StreamFlix/Api/v1/Capabilities'); }
  getBootstrap() { return this.request('/StreamFlix/Api/v1/Discovery/Bootstrap'); }
  getSegments(itemId: string) { return this.request(`/StreamFlix/Api/v1/Items/${encodeURIComponent(itemId)}/Segments`); }
  discoverSeerr(params: Record<string, string | number>) {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    return this.request(`/StreamFlix/Api/v1/Seerr/Discover${q ? `?${q}` : ''}`);
  }
  getRecommendations(profileId?: string) {
    const q = profileId ? `?profileId=${encodeURIComponent(profileId)}` : '';
    return this.request(`/StreamFlix/Api/v1/Recommendations${q}`);
  }

  recommend(toProfileId: string, itemId: string, note?: string, fromProfileId?: string) {
    return this.request('/StreamFlix/Api/v1/Recommendations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromProfileId, toProfileId, itemId, note })
    });
  }

  sendWatchPartyChat(roomId: string, participantId: string, message: string) {
    return this.request('/StreamFlix/Api/v1/WatchParty/Sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, participantId, action: 'chat', message })
    });
  }

  sendWatchPartyReaction(roomId: string, participantId: string, reaction: 'heart' | 'laugh' | 'fire' | 'clap' | 'wow' | 'popcorn' | 'cry' | 'thumbsup') {
    return this.request('/StreamFlix/Api/v1/WatchParty/Sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, participantId, action: 'react', reaction })
    });
  }
}
```

### Swift (iOS / tvOS Companion Helper)
```swift
final class StreamFlixCompanionClient {
    let baseURL: URL
    var jellyfinToken: String
    var sessionToken: String?

    init(baseURL: URL, jellyfinToken: String, sessionToken: String? = nil) {
        self.baseURL = baseURL
        self.jellyfinToken = jellyfinToken
        self.sessionToken = sessionToken
    }

    func fetchRecommendations() async throws -> Data {
        var req = URLRequest(url: baseURL.appendingPathComponent("StreamFlix/Api/v1/Recommendations"))
        req.setValue(jellyfinToken, forHTTPHeaderField: "X-Emby-Token")
        if let s = sessionToken { req.setValue(s, forHTTPHeaderField: "X-StreamFlix-Session") }
        let (data, res) = try await URLSession.shared.data(for: req)
        guard let http = res as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return data
    }
}
```

### Kotlin (Android / Android TV Companion Helper)
```kotlin
class StreamFlixCompanionClient(
    private val client: OkHttpClient,
    private val baseUrl: String,
    private val jellyfinToken: String,
    private val sessionToken: String? = null
) {
    private fun builder(path: String): Request.Builder = Request.Builder()
        .url("${baseUrl.trimEnd('/')}$path")
        .header("Accept", "application/json")
        .header("X-Emby-Token", jellyfinToken)
        .apply { if (!sessionToken.isNullOrBlank()) header("X-StreamFlix-Session", sessionToken) }

    fun getRecommendations(): JSONObject =
        client.newCall(builder("/StreamFlix/Api/v1/Recommendations").get().build()).execute().use { res ->
            check(res.isSuccessful) { "Recommendations failed: HTTP ${res.code}" }
            JSONObject(res.body!!.string())
        }
}
```

### Error Handling & Rate Limits
- Every error payload carries both a symbolic `code` and canonical `errorCode` (`SF-API-901` through `SF-API-905`, `SF-AUTH-101` through `SF-AUTH-115`, `SF-OIDC-201` through `SF-OIDC-208`, `SF-PROF-300` through `SF-PROF-308`, `SF-PIN-310` through `SF-PIN-313`, `SF-SEERR-401` through `SF-SEERR-406`, `SF-GUEST-501` through `SF-GUEST-505`, `SF-WP-620` through `SF-WP-622`, and `SF-REQ-740` / `SF-REQ-743` / `SF-REQ-744` / `SF-REQ-749`).
- When HTTP `429` is returned, honor the `Retry-After` response header before retrying. Auth and relay endpoints enforce both per-minute Custom Client API limits and shared 5-minute burst windows across Web and Client API aliases.
- Always present safe user messages and link diagnostic details to the [Error Codes](Error-Codes.md) catalog.
