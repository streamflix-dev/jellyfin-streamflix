# StreamFlix Repository Guide for Coding Agents

Repository instructions for **`jellyfin-streamflix`** — a single-DLL Jellyfin plugin (`10.9.x`, `10.10.x`, `10.11.x`, and `12.x`) delivering a zero-flash cinema web interface, household SSO, real Jellyfin user profiles, Kids Mode, Watch Together, Guest Passes, Seerr integration, and the `/StreamFlix/Api/v1` Custom Client API.

---

## 1. Branch & Release Discipline

- **Default development branch:** Work, commit, and push on **`dev`** unless explicitly instructed to promote to `main`.
- **Separate development release repository (`streamflix-dev/streamflix-dev-builds`):** Never publish dev or pre-release GitHub Releases on `streamflix-dev/jellyfin-streamflix`. Publish all development/pre-release `.zip` packages, tags, and dev `manifest.json` updates exclusively to **`streamflix-dev/streamflix-dev-builds`** so watchers of the main repository only receive stable release notifications.
- **Never touch `main`**, bump plugin versions (`Jellyfin.Plugin.StreamFlix.csproj`, `build.yaml`, `manifest.json`, `Web/js/01a-core-state-and-storage.js`), create git tags, or publish GitHub releases unless explicitly requested.
- **Public prose & commits:** Keep commit messages, changelogs, release notes, and issue comments strictly neutral, concise, and factual. Never use emojis or internal tracking labels (`Phase 1`, `SEC-01`, `P0`, `auditor`, `swarm`, `Option A`).
- **Windows Git Push:** Use `git -c http.sslBackend=openssl push origin dev` when Windows SChannel rejects the TLS chain.

---

## 2. Repository Architecture & Asset Pipeline

- **Backend (`Jellyfin.Plugin.StreamFlix/`):**
  - `Plugin.cs`: Lifecycle, atomic XML/JSON persistence, manual XML fallback parser (`TryRecoverFromXmlBackup`), `HasMeaningfulUserConfig`, and embedded asset bundling (`StringComparer.Ordinal`).
  - `Configuration/PluginConfiguration.cs`: Server-persisted configuration (`StreamFlixProfileConfig`, `StreamFlixGuestPass`, `PluginConfiguration`). Always initialize collection properties empty in the parameterless constructor so `.NET XmlSerializer` does not duplicate default entries.
  - `Controllers/`: Partial `StreamFlixController` classes (`StreamFlixController.cs`, `.Auth.cs`, `.AvatarsAndPrefs.cs`, `.Books.cs`, `.ClientApi.cs`, `.DevicesAndSessions.cs`, `.GuestPasses.cs`, `.HubBootstrap.cs`, `.OidcAndRelay.cs`, `.Pairing.cs`, `.Profiles.cs`, `.Recommendations.cs`, `.SeerrAndShowcase.cs`, `.Trailers.cs`, `.WatchParty.cs`) + `StreamFlixDtos.cs`.
  - `Services/`: `JellyfinCompat.cs` + `JellyfinCompat.ClientApiAndPlayback.cs` + `JellyfinCompat.PreferencesAndItems.cs` (reflection/ABI bridge across `10.9`–`12.x`), `StreamFlixBookReaderService.cs`, `StreamFlixSessionService.cs`, `StreamFlixStartupFilter.cs`, `StreamFlixStartupTask.cs`, `StreamFlixErrorCodes.cs`, `StreamFlixRecommendationService.cs`, `StreamFlixSeerrService.cs` (+ `.Requests.cs`, `.Transport.cs`), `StreamFlixWatchPartyService.cs`, `StreamFlixWebhookService.cs`, `StreamFlixOidcService.cs`, `StreamFlixTvPairService.cs`, `StreamFlixQrCode.cs`.
- **Admin Console (`Jellyfin.Plugin.StreamFlix/Configuration/`):**
  - `configPage.html`, `configPage.css`, and `Configuration/js/01..04*.js`.
  - Assembled into `configPage.assembled.html` at build time by `AssembleStreamFlixConfigPageTask` in `Jellyfin.Plugin.StreamFlix.csproj`. Never edit generated files under `obj/` or `bin/`.
- **Client Web Bundle (`Jellyfin.Plugin.StreamFlix/Web/`):**
  - `Web/js/*.js`: Concatenated in `StringComparer.Ordinal` order into a single IIFE (`01a-core-state-and-storage.js` opens `(function () { 'use strict';`, `14b-dpad-and-command-palette.js` closes `})();`).
  - `Web/css/*.css`: Concatenated in `StringComparer.Ordinal` order and served pre-compressed (Brotli/Gzip) at `/StreamFlix/ClientStyles`.
  - **Critical CSS Ordering Invariant:** `09b-livetv-fallbacks-and-safeguards.css` **MUST remain the final stylesheet alphabetically** because it holds the Authoritative End-of-Bundle Video Player Transparency Safeguard. Place any new stylesheets before `09b` (e.g., `08c-*`).
- **Automated Tests:**
  - `Jellyfin.Plugin.StreamFlix.Tests/`: xUnit tests targeting `jf12`.
  - `tests/smoke-ui-state.mjs` + `tests/smoke/*.mjs`: Headless Node.js syntax, CSS, VM runtime, transparency, and contract verification suite.

---

## 3. Hard Compatibility Invariants

### Multi-ABI Jellyfin Support (`10.9`, `10.10`, `10.11`, `12.x`)
- Three build targets exist via `-p:JellyfinTarget=<target>`:
  - `jf109` (`net8.0`, Jellyfin `10.9.0`–`10.10.x`)
  - `jf1011` (`net9.0`, Jellyfin `10.11.x`)
  - `jf12` (`net10.0`, Jellyfin `12.x`)
- `jf109` produces a single DLL that runs on **both** `10.9.x` and `10.10.x`. Never directly reference Jellyfin members whose signatures changed between `10.9` and `10.10` (for example `AuthenticationResult.SessionInfo`, `BaseItemKind`, `InternalItemsQuery` properties, or `ISessionManager` overloads) without routing through `JellyfinCompat` reflection helpers.
- Always compile all three targets cleanly with **0 warnings and 0 errors**.

### Strict ES5 in Frontend JS (`Web/js/*.js` & `Configuration/js/*.js`)
- Support older WebViews, LG webOS, Tizen, and QtWebEngine 5.15 (Jellyfin Media Player / Chromium 83):
  - **Allowed:** `var`, `function () {}`, string concatenation, `Array.prototype.*`, `try`/`catch (e)`.
  - **Forbidden:** `let`, `const`, arrow functions (`=>`), template literals (`` `...` ``), destructuring, default parameters, optional chaining (`?.`), nullish coalescing (`??`), `for..of`, `class`, `async`/`await`, spread/rest (`...`).
- Preserve single-IIFE scope across `Web/js/*.js` and `Configuration/js/*.js`; never leak globals unless intentionally exposed on `window.__STREAMFLIX_*`.

### Legacy CSS3, QtWebEngine/JMP & Video Transparency (`Web/css/*.css`)
- **Zero external network dependencies:** Never reference external CDNs, Google Fonts, or third-party HTTP(S) `url(...)` assets in CSS or JS.
- **Older engine safety (Chromium 83 / QtWebEngine 5.15 / Safari < 15.4):**
  - Never combine `:hover` and `:focus-visible` in a comma-separated selector list (split them into separate rules so `:hover` is not dropped when `:focus-visible` is unsupported).
  - Never use `:hover:not(:focus-visible)` or CSS4 `:not(a, b)` selector lists (chain CSS3 `:not(a):not(b)` instead).
  - Never mix `:has(...)` with standard selectors in the same rule; isolate `:has(...)` or wrap modern selectors in `@supports`.
  - Keep `color-mix()` inside `@supports (color: color-mix(in srgb, red, blue))` with a plain CSS fallback.
  - Provide `html.bfx-no-flex-gap` margin fallbacks for newly introduced flexbox `gap` layouts.
- **Accent & Preset Tokens:** Use `--bfx-accent`, `--bfx-accent-rgb`, `--bfx-accent-ink`, and `--streamflix-red` (never `--streamflix-accent`). Support all 4 Visual Presets (`netflix`, `oled`, `glass`, `midnight`).
- **Video Player Transparency:** Never paint an opaque background over `html.bfx-in-video`, `html.transparentDocument`, `html.backgroundContainer-transparent`, `html.bfx-native-exo-playing`, `body.streamflix-in-video-player`, or `body.bfx-native-exo-playing`. Every document/canvas background selector must include the full exclusion guard.
- **Admin Dashboard & Third-Party Plugin Isolation:**
  - Keep outer shell styles under `body.bfx-active.bfx-dashboard-theme` and inner native Jellyfin admin page styles under `body.bfx-active.bfx-dashboard-theme:not(.bfx-dashboard-plugin-page)` so `#StreamFlixConfigPage` and third-party `#/configurationpage` plugin UIs are never broken.
  - Never hide or disable native Jellyfin server controls, drawers, forms, tables, modals, or toggles on admin routes.

### Adding a New Server Configuration Property
Whenever adding a setting to `PluginConfiguration.cs`, wire **all** persistence and transport layers:
1. `Configuration/PluginConfiguration.cs` (property + default in constructor)
2. `Plugin.cs` (`TryRecoverFromXmlBackup` + `HasMeaningfulUserConfig` when non-default counts as configured)
3. `Controllers/StreamFlixDtos.cs` (`SaveAdminConfigRequest` + `ImportConfigBackupRequest`)
4. `Controllers/StreamFlixController.cs` (`SaveAdminConfig`, `BuildPublicState` if client-visible, `BuildAdminConfigResponse`)
5. `Controllers/StreamFlixController.HubBootstrap.cs` (Backup Export + Backup Import)
6. `Configuration/configPage.html` + `Configuration/js/03-diagnostics-and-config.js` + `04-wizard-proxy-and-save.js`
7. `Web/js/01a-core-state-and-storage.js` (`DEFAULT_CONFIG`) + `Web/js/02-jf12-interceptors-and-sync.js` (config hydration)
8. Unit test in `Jellyfin.Plugin.StreamFlix.Tests/` + smoke check in `tests/smoke/`

---

## 4. Security Invariants

Check every change against these mandatory security boundaries:
1. **Authentication & Authorization:** Admin endpoints must require `IsEffectiveActiveAdmin(caller)` and `SetNoStoreSecurityHeaders()`. Never trust client-supplied profile/user admin flags or downgrade fail-closed checks.
2. **Profile, Kids, Guest & Library Scoping:** Kids profiles and Guest Pass sessions (especially Watch Party Guest Passes) must remain strictly scoped to their permitted libraries, parental ratings, and item boundaries. Never leak unauthenticated library IDs, user lists, or artwork via `/StreamFlix/PublicConfig`.
3. **CSRF, Same-Origin & CORS:** Never emit `Access-Control-Allow-Origin: *`. Preserve `StreamFlixSameOriginGuardAttribute` and Smart TV origin/header restrictions.
4. **XSS & Output Encoding:** Escape all untrusted text via `escapeHtml(...)` before inserting into HTML strings; validate URLs (`http:`/`https:` or same-origin relative paths) and hex colors (`SanitizeHexColor`).
5. **SSRF, Path Traversal & ID Validation:** Route all external HTTP requests through `StreamFlixSessionService.ConnectSafeExternalSocketAsync` (or `ConnectSeerrSocketAsync`); validate file/profile IDs with strict allowlist regexes (`SafeProfileIdFileRegex`); disable XML DTDs (`DtdProcessing.Prohibit`, `XmlResolver = null`).
6. **Secret & PII Hygiene:** Never log, echo in error payloads, or leak tokens, API keys, client secrets, PIN hashes, local filesystem paths, or private user data. Use `CryptographicOperations.FixedTimeEquals` for secret/HMAC/PIN comparisons.
7. **Error Code Parity:** Every symbolic `code = "..."` returned from controllers must map in `Services/StreamFlixErrorCodes.cs`, `Web/js/01a-core-state-and-storage.js` / `01b-api-and-auth-transport.js`, and `docs/wiki/Error-Codes.md`.

---

## 5. Verification Checklist

Run all checks below before committing substantive changes (PowerShell 5.1 syntax uses `;`, never `&&`):

```powershell
# 1. Build all three Jellyfin ABI targets (0 warnings, 0 errors each; build jf109 last if running binary ABI audit)
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf1011 -p:NuGetAudit=false
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf12 -p:NuGetAudit=false
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf109 -p:NuGetAudit=false

# 2. Backend xUnit tests
dotnet test Jellyfin.Plugin.StreamFlix.Tests/Jellyfin.Plugin.StreamFlix.Tests.csproj -c Release -p:JellyfinTarget=jf12 -p:NuGetAudit=false

# 3. Frontend JS/CSS/VM/contract smoke suite
node tests/smoke-ui-state.mjs

# 4. Whitespace & diff sanity
git diff --check
```

- When backend C# code changes in `jf109`-compiled paths, also run the CLR binary ABI audit against Jellyfin `10.9.0`, `10.9.11`, `10.10.0`, and `10.10.7` assemblies (building `jf109` immediately beforehand so `obj/project.assets.json` matches `jf109`).
- Always complete a post-edit correctness, security, and conciseness review before committing.
- **Account Menu Minimalism Invariant:** Never append secondary utilities (such as Watch Stats, Notifications, Offline Downloads, or one-off tools) to `#streamflix-account-dropdown`; keep the Account Menu minimal (Profile Strip, Cast/Quick Connect, Watch Together, Media Requests, Guest Passes, Settings, Admin Duo, Sign Out) and place secondary utilities cleanly inside Settings (`#myPreferencesMenuPage`).
- **Focused Post-Edit Review Discipline:** Fix all compiler, test, ABI, smoke-suite, and browser QA issues before running a final security and polish pass; keep diffs tight and focused, and avoid re-running full build/test matrices inside review-only passes.
- **Mandatory Live Browser Visual QA Gate (Run FIRST, Before Commit or Release):**
  - Never ship, commit, or release UI/CSS changes based solely on headless JS/Node smoke tests.
  - **Dedicated Docker QA Container (Never Use Host Port `8096`, On-Demand Only):** Run all live browser visual QA against a dedicated persistent Docker Jellyfin test container (`streamflix-qa-jellyfin`, mapped `127.0.0.1:18096->8096/tcp`, `--restart=no`, persisted under `~/.streamflix-qa-jellyfin/` outside the repository). Keep `streamflix-qa-jellyfin` **stopped** when idle: before visual QA, copy the freshly built matching ABI DLL (`bin/Release/net10.0/Jellyfin.Plugin.StreamFlix.dll`) into `<qa-jellyfin-dir>/config/plugins/StreamFlix/` and start it (`docker start streamflix-qa-jellyfin`), then stop it (`docker stop streamflix-qa-jellyfin`) immediately once QA completes. Never test directly against a personal Jellyfin instance on port `8096`.
  - For any UI, CSS, theme, player, menu, or reader change, load `http://localhost:18096/web/` in a real browser and inspect rendered screenshots at **desktop (`1440x900`)** and **mobile (`390x844`)** plus browser console errors / failed requests before committing or releasing:
    1. **All 4 Visual Presets & Video Playback:** Verify `Netflix Classic`, `OLED`, `Cinema Glass`, and `Midnight` on Home, Settings, and active widescreen video playback (`#/video`) — confirm pure black letterbox bars (zero white bars), no stuck top header strip, and working OSD overlays.
    2. **Menus, Settings & Modified Views:** Open the Account Menu, Settings menu, and every new or modified view (including flipping pages in the Book Reader across Dark, Sepia, and Paper themes) — confirm zero clipping, zero text truncation, no menu clutter, refined typography, and clean spacing.
    3. **Fix & Re-Verify Loop:** Fix anything visually broken, redeploy the updated DLL to `streamflix-qa-jellyfin`, and re-verify in the browser until every screenshot is clean.
