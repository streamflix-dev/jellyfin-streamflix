# Jellyfin StreamFlix Wiki

Welcome to the official **StreamFlix `1.0`** documentation wiki. StreamFlix turns your self-hosted Jellyfin server (`10.9.x`, `10.10.x`, `10.11.x`, and `12.x`) into a zero-flash cinema streaming platform — complete with Household SSO, per-profile isolation, temporary QR Guest Passes, synchronized Watch Together rooms, keyless Seerr media requests, and an authenticated, rate-limited **Custom Client REST API (`/StreamFlix/Api/v1`)** for native TV, mobile, and desktop apps.

> **Current Stable Release:** StreamFlix **`v1.0.4`** (`1.0.4.0`) is available on the `main` stable repository channel for Jellyfin `10.9.x`, `10.10.x`, `10.11.x`, and `12.x` — featuring customizable Poster & Card Media Badges with offline authentic monochrome logos (`4K`, `Dolby Vision`, `Dolby Atmos`, `HDR10+`, `DTS:X`), the toggleable Restyled Jellyfin Admin Dashboard (`EnableDashboardTheme`), Complete Media Hubs (built-in page-by-page EPUB/PDF/CBZ-CBR Book & Comic reader, Music & Audiobooks hub with synced LRC lyrics and crossfade, Photos & Home Videos lightbox, and Custom Playlists), Cinema Player overlays (Trickplay scrubbing, Skip Intro/Credits, Episodes & Chapters drawer, Remote Subtitle Search, smart language defaults, and native Jellyfin OSD controls), Full Cinema Remote cast controls, Admin & Curation Power Tools (live Now Playing & Activity monitor, Manage Media TMDB/Fanart artwork editor, Household Watch Stats, and SSRF-guarded Outbound Webhooks), Discovery & Social tools (Watch Together chat/reactions/queue, Upcoming Releases calendar, Notifications Center, rich filmography pages, Recommend to Profile, 7-day Live TV EPG & Series Rules, Offline Queue, and `/StreamFlix/Api/v1` Companion SDK examples), minified ES5 client assets, and comprehensive security hardening.

---

## Documentation Index

| Guide | What You Will Find |
| :--- | :--- |
| **[Custom Client API (`v1`)](Custom-Client-API)** | Build or integrate native iOS, Android, Apple TV, Android TV, Roku, Kodi, MPV, or Electron clients with `/StreamFlix/Api/v1/*` (Auth, QR Pairing, OIDC PKCE Relay, Guest Passes, Unified Skip Intro Segments, Cinema Hub Discovery, Watch Together, and Keyless Seerr). |
| **[Security Architecture](Security-Architecture)** | Deep dive into StreamFlix's cryptographic session tokens, revocation epochs, PBKDF2-SHA256 PINs, strict Origin/CORS defense, SSRF protection, magic-byte binary avatar validation, and zero-trust secret isolation. |
| **[Authentication & SSO](Authentication-and-SSO)** | Step-by-step setup for Google OAuth 2.0, Custom OpenID Connect (`Authentik`, `Authelia`, `Pocket ID`, `Keycloak`), Scan-with-Phone QR Pairing, Household vs. External Profiles, and Temporary QR Guest Passes. |
| **[Reverse Proxy & fail2ban](Reverse-Proxy-and-Fail2Ban)** | Production configurations for Nginx, Caddy, Traefik, `/jellyfin` subpath deployments, Jellyfin Known Proxies, and `fail2ban` brute-force jails. |
| **[Configuration Guide](Configuration-Guide)** | Calm, plain-English walkthrough of all 7 Admin Console tabs, progressive-disclosure `<details>` controls, per-profile settings, and user visual/accessibility preferences. |
| **[Error Codes (`SF-*`)](Error-Codes)** | Canonical troubleshooting reference for every `SF-*` diagnostic code (`SF-BOOT`, `SF-AUTH`, `SF-OIDC`, `SF-PROF`, `SF-PIN`, `SF-SEERR`, `SF-GUEST`, `SF-ADMIN`, `SF-WP`, `SF-HUB`, `SF-UI`, and `SF-API`). |

---

## High-Level Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│  Web Browser · Jellyfin Media Player 2.0+ · LG webOS & Smart TVs · Mobile │
└───────────────────┬────────────────────────────────────┬───────────────────┘
                    │ Zero-Flash Web UI                  │ /StreamFlix/Api/v1/*
                    ▼                                    ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                     Jellyfin.Plugin.StreamFlix (C#)                        │
│  • IStartupFilter Zero-Flash Boot Curtain + 4.5s Recovery Watchdog         │
│  • HMAC-SHA256 v1 Household Sessions + Revocation Epoch Enforcement        │
│  • PBKDF2-SHA256 (210k) Profile PINs + Server-Enforced Kids Bedtime Lock   │
│  • Same-Origin / Explicit-CORS Guard + Per-IP / Per-Profile Rate Limiters  │
│  • Multi-ABI Reflection Layer (Jellyfin 10.9 / 10.10 / 10.11 / 12.0)       │
└───────────┬──────────────────────────┬─────────────────────────┬───────────┘
            │                          │                         │
            ▼                          ▼                         ▼
   Jellyfin Core Services     OIDC / Google OAuth 2.0     Seerr / Jellyseerr
   (Users, MediaSegments,     (PKCE + JWKS Signature      (Server-Side Keyless
    Chapters, Sessions)        Verification + SSRF Guard)  Search & Requests)
```

---

## Desktop Client Compatibility Note

- **Jellyfin Media Player `2.0+` Required on Desktop:** On Windows, macOS, and Linux desktop clients, use **Jellyfin Media Player `2.0` or newer**. Legacy Jellyfin Media Player `1.x` bundles an older Chromium `QtWebEngine` runtime that is unsupported. Multi-server switching and desktop saved-server reset are accessible directly from the Sign-In Gate, Profile Picker, Account menu, Client Settings, and Settings.
- **Smart TVs (`LG webOS`, `Tizen`, `Android TV`):** StreamFlix includes a dedicated TV Sign-In Gate (Scan with Phone with automatic tab close, opt-in Jellyfin Quick Connect via `AllowTvQuickConnect`, and optional Jellyfin Password), D-pad navigation, video playback transparency, and overscan OSD spacing. If serving LG webOS over HTTPS behind a reverse proxy, see the framing note in **[Reverse Proxy & fail2ban](Reverse-Proxy-and-Fail2Ban)**.
