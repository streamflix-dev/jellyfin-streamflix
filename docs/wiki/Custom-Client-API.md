# Custom Client REST API (`v1`)

StreamFlix includes an official, zero-trust **Custom Client REST API** rooted at **`/StreamFlix/Api/v1`**. Inspired by the clean, zero-friction plugin endpoint conventions popularized by Jellyfin's **Intro Skipper** plugin — while enforced with cryptographic household authentication, per-scope kill switches, and strict origin protection — `Api/v1` lets native **Swift / Apple TV**, **Kotlin / Android TV**, **Flutter**, **Roku**, **Kodi**, **MPV**, **Electron**, and **Smart Home** apps unlock the full StreamFlix experience outside the Web UI.

---

## 1. Quick Start & Admin Controls

Administrators can enable or disable the Custom Client API in **three** places:
1. **First-Run Guided Setup Wizard (`Step 4: Playback Extras & Launch`):** Toggle **Custom Client & Third-Party App API (`/StreamFlix/Api/v1`)** on or off during initial setup.
2. **Sign-In & SSO (`Dashboard → StreamFlix → Sign-In & SSO → Network Rules & Admin Fallback`):** Quick master toggle to disable or re-enable external `/StreamFlix/Api/v1/*` access alongside your authentication rules.
3. **Features & Requests (`Dashboard → StreamFlix → Features & Requests → Custom Client & Third-Party App API`):** Master switch plus granular per-scope controls and CORS allowlist:

- **Master Kill-Switch (`EnableCustomClientApi`):** Unchecking disables all `/StreamFlix/Api/v1/*` routes immediately (`HTTP 403` · `SF-API-901`) while StreamFlix Web and Jellyfin Desktop continue operating normally.
- **6 Independent Capability Scopes** (inside the collapsible *API Endpoint Scopes & Browser CORS Allowlist* drawer):
  1. `Auth` — Household sign-in, Scan-with-Phone QR Device Pairing, OIDC PKCE Relay, Guest Pass redemption, and Profile Activation (`ClientApiAllowAuth`).
  2. `Segments` — Unified Skip Intro, Recap, Commercial, Preview, Credits, and Chapter markers + Intro Skipper compatibility dictionary (`ClientApiAllowSegments`).
  3. `Discovery` — Single-request Cinema Hub bootstrap, Top 10 rankings, Hero billboard pool, Franchise Collection timelines, and Trailer resolution (`ClientApiAllowDiscovery`).
  4. `ProfileSync` — Server-synced per-profile visual/playback preferences, custom photo avatars, household title recommendations, and PBKDF2 PIN verification (`ClientApiAllowProfileSync`).
  5. `WatchParty` — Cross-device Watch Together rooms, millisecond drift sync, host-locked playback commands, chat, reactions, and the shared Up Next queue (`ClientApiAllowWatchParty`).
  6. `Seerr` — Keyless TMDB/Seerr discovery, request status, multi-season TV requests, and 4K/HD tier routing without exposing the server's Seerr API key (`ClientApiAllowSeerr`).
- **Explicit Browser CORS Allowlist (`CustomClientAllowedOrigins`):** Native mobile, TV, and desktop apps do **not** send cross-site browser `Origin` headers and work out of the box. Browser-based web apps hosted on a separate origin must be explicitly listed (`https://tv.example.com`, one per line; wildcards `*` are never permitted).

---

## 2. Authentication Headers

Every authenticated endpoint under `/StreamFlix/Api/v1/*` accepts **either** or **both** of the following HTTP headers:

| Header | Purpose | Example |
| :--- | :--- | :--- |
| `Authorization` or `X-Emby-Token` | Standard Jellyfin access token minted for the active profile's linked Jellyfin user (compatible with every existing Jellyfin SDK). | `Authorization: MediaBrowser Client="MyTVApp", Device="AppleTV", DeviceId="tv-01", Version="1.0.0", Token="<JELLYFIN_ACCESS_TOKEN>"` |
| `X-StreamFlix-Session` | Signed HMAC-SHA256 `v1` StreamFlix household/SSO/Guest Pass session token (`streamflix_session` cookie or header). Required when switching into Google/OIDC account-locked profiles or listing household profiles before activating a Jellyfin user. | `X-StreamFlix-Session: v1.<payload>.<hmacSignature>` |

> **Security Note:** Query-string tokens (`?api_key=...`) are **intentionally rejected** on `/StreamFlix/Api/v1/*` (`SF-API-902`) so credentials never leak into reverse-proxy access logs or `Referer` headers.

---

## 3. Complete Endpoint Reference (`/StreamFlix/Api/v1`)

### A. Pre-Auth, SSO, QR Pairing & Profile Activation (`Scope: Auth`)

| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Auth/Config` | Public (Rate-Limited) | Returns server brand name, accent color, enabled sign-in methods (`password`, `google`, `oidc`, `phoneQrPair`, `guestPass`), OIDC provider label, and LAN status — zero secrets or profile lists exposed. |
| `POST` | `/StreamFlix/Api/v1/Auth/Login` | Public (Brute-Force Guarded) | Authenticates with `{ "username": "...", "password": "...", "deviceName": "...", "clientName": "..." }` and returns both a signed `sessionToken` (`X-StreamFlix-Session`) and eligible `profiles`. |
| `POST` | `/StreamFlix/Api/v1/Auth/DeviceCode/Begin` | Public (Rate-Limited) | Starts a **Scan-with-Phone** QR pairing session for TVs/consoles; returns `{ pairId, code, pollSecret, pairUrl, qrSvg, expiresAt }`. |
| `POST` | `/StreamFlix/Api/v1/Auth/DeviceCode/Poll` | `pollSecret` | Polls `{ "pairId": "...", "pollSecret": "..." }`; once approved on a phone camera, returns the minted `sessionToken` and `profiles` once and destroys the relay secret. |
| `POST` | `/StreamFlix/Api/v1/Auth/Oidc/Begin` | Public (Rate-Limited) | Starts a system-browser **OIDC PKCE Relay** flow for native desktop/mobile apps (`Authentik`, `Authelia`, `Pocket ID`, `Keycloak`); returns `{ authorizeUrl, pollId, pollSecret, expiresInSeconds }`. |
| `POST` | `/StreamFlix/Api/v1/Auth/Oidc/Poll` | `pollSecret` | Polls `{ "pollId": "...", "pollSecret": "..." }` while the user completes Passkey/2FA login in `ASWebAuthenticationSession` / Chrome Custom Tabs; returns one-time `sessionToken` upon completion. |
| `POST` | `/StreamFlix/Api/v1/Auth/GuestPass/Redeem` | Public (Brute-Force Guarded) | Redeems `{ "code": "GP-...", "deviceId": "...", "deviceName": "..." }` and returns a profile-locked `sessionToken` + scoped Jellyfin `accessToken` + `expirationUtc`. |
| `POST` | `/StreamFlix/Api/v1/Profiles/{profileId}/Activate` | `X-StreamFlix-Session` or `X-Emby-Token` | Verifies Account Lock, optional PBKDF2 `{ "pin": "1234" }`, and **server-side Kids Bedtime Window** (`SF-PROF-308`), then mints a real Jellyfin `accessToken` + `jellyfinUserId` for native playback. |

---

### B. Capabilities & Profile Sync (`Scope: ProfileSync`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Capabilities` | Returns plugin `version`, `apiVersion` (`1`), enabled `scopes`, `features`, and server visual defaults (`visualPreset`, `cardDensity`, `uiScale`, `uiLanguage`). |
| `GET` | `/StreamFlix/Api/v1/Profiles` | Lists profiles visible to the caller's session, including `avatarUrl` (`/StreamFlix/Profiles/{id}/Avatar` when `useCustomAvatarImage` is true), `isKids`, `maturityRating`, `bedtimeLockedNow`, and `autoSkipIntroMode`. |
| `GET` | `/StreamFlix/Api/v1/Profiles/Me` | Resolves the StreamFlix profile mapped to the current `X-Emby-Token` Jellyfin user, returning full synced preferences. |
| `GET` / `POST` | `/StreamFlix/Api/v1/Profiles/Me/Preferences` | Reads or updates per-profile preferences (`visualPresetOverride`, `cardDensityOverride`, `uiScaleOverride`, `uiLanguageOverride`, `autoplayNextEpisode`, `autoplayPreviews`, `autoSkipIntroMode`, `homeRowOrder`, `hiddenHomeRows`, `navOrder`). |
| `POST` | `/StreamFlix/Api/v1/Profiles/{profileId}/VerifyPin` | Constant-time server verification of `{ "pin": "..." }` (e.g. before exiting Kids Mode on a TV app), guarded by 5-strike per-IP + per-profile lockouts. |

---

### C. Unified Skip Intro, Recap, Credits & Chapters (`Scope: Segments`)

Modeled directly on **Intro Skipper's** ergonomic segment response while unifying **all three** Jellyfin marker sources (`Jellyfin 10.10+/12 IMediaSegmentManager`, the **Intro Skipper** plugin, and named **Chapter** markers) behind a single authenticated call with library ACL enforcement:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Items/{itemId}/Segments` | Returns normalized `segments[]`, `chapters[]`, `autoSkipMode` for the caller's profile, **and** an `introSkipperCompatible` dictionary (`Introduction`, `Recap`, `Credits`, `Preview`, `Commercial`) for drop-in Intro Skipper client adapters. |
| `GET` | `/StreamFlix/Api/v1/Episodes/{itemId}/Segments` | Drop-in episode route alias returning the exact same unified payload. |

#### Example Response (`GET /StreamFlix/Api/v1/Items/{itemId}/Segments`)
```json
{
  "apiVersion": 1,
  "itemId": "a2222222222222222222222222222222",
  "runTimeSeconds": 734.0,
  "enableSkipIntro": true,
  "allowAutoSkipSegments": true,
  "autoSkipMode": "intro_recap",
  "segments": [
    {
      "kind": "intro",
      "label": "Skip Intro",
      "source": "MediaSegments",
      "startSeconds": 10.0,
      "endSeconds": 76.0,
      "startTicks": 100000000,
      "endTicks": 760000000
    },
    {
      "kind": "outro",
      "label": "Next Episode",
      "source": "Chapters",
      "startSeconds": 688.0,
      "endSeconds": 734.0,
      "startTicks": 6880000000,
      "endTicks": 7340000000
    }
  ],
  "introSkipperCompatible": {
    "Introduction": {
      "EpisodeId": "a2222222222222222222222222222222",
      "Start": 10.0,
      "End": 76.0,
      "ShowSkipPromptAt": 10.0,
      "HideSkipPromptAt": 75.0
    },
    "Credits": {
      "EpisodeId": "a2222222222222222222222222222222",
      "Start": 688.0,
      "End": 734.0,
      "ShowSkipPromptAt": 688.0,
      "HideSkipPromptAt": 733.0
    }
  },
  "chapters": [
    { "index": 0, "name": "Cold Open", "startSeconds": 0.0, "startTicks": 0 },
    { "index": 1, "name": "Title Sequence", "startSeconds": 10.0, "startTicks": 100000000 }
  ]
}
```

---

### D. Cinema Hub Discovery, Top 10, Collections & Trailers (`Scope: Discovery`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Discovery/Bootstrap` | Single-roundtrip Cinema Hub payload (`views`, `resumeItems`, `nextUpItems`, `favoriteItems`, `filteredHeroPool`, `popularScores`, `collectionsItems`) filtered by the Jellyfin user's parental rating & folder ACLs. |
| `GET` | `/StreamFlix/Api/v1/Discovery/Top10?type=all\|movies\|series` | Server-computed Top 10 Today ranked list with engagement scores, artwork tags, and runtime metadata. |
| `GET` | `/StreamFlix/Api/v1/Discovery/Hero` | Curated Billboard Hero items + server rotation/trailer configuration (`rotationSeconds`, `trailerPreviewSeconds`). |
| `GET` | `/StreamFlix/Api/v1/Discovery/Collections/{boxSetId}` | Franchise Collection timeline with chronological items, `watchedCount`, `totalCount`, `progressPercent`, `totalRunTimeTicks`, and `continueItemId`. |
| `GET` | `/StreamFlix/Api/v1/Items/{itemId}/Trailer` | Resolves local Jellyfin trailer streams (`localTrailerId`) or verified YouTube trailer IDs (`youtubeId`) with 24h server-side caching. |

---

### E. Cross-Device Watch Together (`Scope: WatchParty`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/WatchParty/Rooms` | Lists active Watch Together rooms visible to the household. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Create` | Creates a synchronized room (`name`, `itemId`, `startPositionSeconds`, `hostControlOnly`) and returns `{ room, inviteCode }`. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Join` | Joins a room by `roomId` or `joinCode`. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Sync` | Reports participant playback telemetry (`positionSeconds`, `isPlaying`, `isBuffering`) and dispatches room commands: `play` / `pause` / `seek`, `chat` (`message`, max 280 chars), `react` (`reaction`: `heart`, `laugh`, `fire`, `clap`, `wow`, `popcorn`, `cry`, `thumbsup`), and shared Up Next queue commands (`queue_add`, `queue_remove`, `queue_play_next` with optional `queueEntryId`; disabled for Guest Passes). Returns authoritative drift-corrected room state; queued titles outside the caller's library scope are omitted. |
| `POST` | `/StreamFlix/Api/v1/WatchParty/Leave` | Leaves (or closes if host) the active Watch Together room. |

---

### E2. Household Profile Recommendations (`Scope: Profile Sync`)

All endpoints accept an optional `profileId` (query string or JSON body). A non-admin caller may only act as a profile linked to its Jellyfin user whose account lock is satisfied; PIN-protected profiles on a shared Jellyfin user and adult profiles on a Jellyfin user shared with a Kids profile are rejected instead of falling back to another profile. Guest Pass sessions receive an empty list and cannot send or dismiss recommendations.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Recommendations` | Returns unread and recent in-household title recommendations for the active profile, filtered server-side against Jellyfin visibility, allowed libraries, Kids ratings, and recommendable item types. |
| `POST` | `/StreamFlix/Api/v1/Recommendations` | Sends a recommendation (`{ "fromProfileId", "toProfileId", "itemId", "note" }`) to another household profile. The recipient must be linked to an active Jellyfin user that can see the title; only movies, series, seasons, episodes, videos, and books can be recommended (video only for Kids recipients). |
| `POST` | `/StreamFlix/Api/v1/Recommendations/Read` | Marks one (`recommendationId`) or all (`markAll: true`) incoming recommendations for the active profile as read. |
| `DELETE` | `/StreamFlix/Api/v1/Recommendations/{recommendationId}` | Dismisses an incoming recommendation for the active profile. |

---

### F. Keyless Seerr Media Requests (`Scope: Seerr`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/StreamFlix/Api/v1/Seerr/Search?query=...` | Searches Seerr / Jellyseerr / Overseerr without exposing the server's Seerr API key to client devices. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Requests` | Lists recent media requests, download progress percentages, and `"Available in Library"` (`mediaStatus == 5`) items with mapped `jellyfinMediaId`. |
| `GET` | `/StreamFlix/Api/v1/Seerr/Details/{movie\|tv}/{tmdbId}` | Returns seasons, episode counts, 4K/HD Radarr/Sonarr server tiers, and current availability status. |
| `POST` | `/StreamFlix/Api/v1/Seerr/Request` | Submits a movie or multi-season TV request (`{ "tmdbId": 44801, "mediaType": "tv", "seasons": [1, 2], "is4k": false }`), enforcing per-profile 7-day request quotas and Kids restrictions server-side. |

---

## 4. Client Code Examples

### `curl` — Fetch Unified Skip Intro & Credits Segments
```bash
curl -sS "https://cinema.example.com/StreamFlix/Api/v1/Items/a2222222222222222222222222222222/Segments" \
  -H "X-Emby-Token: YOUR_JELLYFIN_ACCESS_TOKEN"
```

### Swift (`URLSession` — tvOS / iOS Skip Segment Loader)
```swift
struct StreamFlixSegment: Decodable {
    let kind: String
    let label: String
    let startSeconds: Double
    let endSeconds: Double
}

struct SegmentsResponse: Decodable {
    let autoSkipMode: String
    let segments: [StreamFlixSegment]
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
    val body = """{"deviceName":"Living Room Shield TV","clientName":"StreamFlixTV"}"""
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

### TypeScript — Keyless Seerr Request from Desktop / Electron Client
```ts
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

  getCapabilities() { return this.request('/StreamFlix/Api/v1/Capabilities'); }
  getBootstrap() { return this.request('/StreamFlix/Api/v1/Discovery/Bootstrap'); }
  getSegments(itemId: string) { return this.request(`/StreamFlix/Api/v1/Items/${encodeURIComponent(itemId)}/Segments`); }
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
- Every error payload carries both a symbolic `code` and canonical `errorCode` (`SF-API-901` through `SF-API-905`, `SF-AUTH-*`, `SF-WP-*`, `SF-REQ-749`).
- When HTTP `429` is returned, honor the `Retry-After` response header before retrying.
- Always present safe user messages and link diagnostic details to the [Error Codes](Error-Codes.md) catalog.
