# Configuration Guide

StreamFlix is designed to stay **calm, fast to navigate, and never overwhelming**. Everyday controls sit up front in clean cards, while power-user options live inside collapsible `<details>` drawers so you only see them when you want them.

---

## 1. First-Run 60-Second Setup Wizard

When you first open **Jellyfin Dashboard → Plugins → StreamFlix**, click **Quick Setup Wizard** (or follow the automatic first-run prompt) to configure in 4 quick steps:
1. **Brand, Visual Theme & UI Size** (custom brand wordmark, accent color, default Visual Preset, and `Standard` or `Large` UI Size).
2. **Household Sign-In Mode** (Jellyfin login, Hybrid SSO + password, Google Sign-In, Custom OIDC, and optional LAN/Tailscale bypass).
3. **Household Profiles & Kids Mode** (auto-provision dedicated Jellyfin users and optional family-safe Kids profile).
4. **Playback Extras, Custom Client API & Launch** (toggle Skip Intro & Credits, Watch Together, Temporary QR Guest Passes, **enable or disable the Custom Client API (`/StreamFlix/Api/v1`)**, and optionally set your Seerr URL).

---

## 2. Admin Console Tabs (`Dashboard → StreamFlix`)

| Tab | What It Controls |
| :--- | :--- |
| **1. Profiles** | Create, reorder, and link Household, External, and Kids profiles to Jellyfin users, with immediate passwordless-user warnings (`SF-HC-11`) and 1-click password randomization. |
| **2. Appearance & Home** | Brand name, accent color, default Visual Preset, **Restyle Jellyfin Admin Dashboard (`EnableDashboardTheme`)** kill-switch, Card Density (`Compact` / `Standard` / `Large`), Default UI Size (`Standard` / `Large`), Default Language (`14` languages), **Poster & Card Media Badges** (style `Micro-Pills` / `Spec Strip` / `Ribbon` / `Off`, authentic monochrome `Logos` vs `Text Only`, tone `Mono` / `Tint` / `Accent`, 6 category toggles, and live preview card), Hero Billboard & Top 10 modes, reorderable Navigation Bar & Books tab visibility, Skip Intro toggle, and the collapsible **Browsing, Discovery & Player Experience Controls** drawer (Hover Video Previews, `Ctrl+K` Command Palette, Franchise Collection Showcase, My List & Continue Watching tools, Player Speed/Sleep/PiP, Auto-Skip Segments, and Chapter Strip). |
| **3. Sign-In & SSO** | Household Sign-In Gate, LAN & Tailscale bypass, Google OAuth 2.0, Custom OpenID Connect (`OIDC` + `PKCE`), Jellyfin password fallback, opt-in TV Quick Connect (`AllowTvQuickConnect`, default off), and quick **Custom Client API (`/StreamFlix/Api/v1`)** master switch. |
| **4. Features & Requests** | Watch Together (with collapsible chat, live reactions, shared Up Next queue, same-screen Co-Watching, single universal combo QR invites, and auto-provisioned external `Guest` movie-scoped passes with 2-hour idle / post-movie teardown), Live TV (7-day EPG & Series Recording Rules), Temporary QR Guest Passes, Keyless Seerr / Jellyseerr integration (with `"N Ready"` header notification badge), and the **Custom Client & Third-Party App API (`/StreamFlix/Api/v1`)** card with collapsible per-scope switches. |
| **5. Active Devices** | Real-time **Live Now Playing** playback cards with remote controls, **Recent Server Activity** feed, 1-click **Scan All Libraries**, **Household Watch Stats & Year-in-Review** insights, active household devices, and 1-click global session revocation. |
| **6. System & Backup** | **Outbound Webhook Notifications** (`Discord`, `Ntfy`, `Gotify`, `Pushover` with event filters and test delivery), **11-Point Release Health & Proxy Doctor** (`SF-HC-01`–`SF-HC-11`, including empty-password linked profile detection & 1-click randomization), 1-click **Profile Link Repair**, **Reverse Proxy & `fail2ban` Config Generator**, and **1-Click JSON Config Export / Import**. |
| **7. Error Codes** | Sanitized diagnostic summary copier and direct link to the **[GitHub Wiki Error Code Reference](Error-Codes)**. |

---

## 3. Per-Profile 3-Tab Configurator (`Manage Profiles`)

Click **Edit Profile** (in the Account Menu or on **Who's Watching?**) to customize any profile across 3 focused tabs:

- **Profile & Avatar:** Profile Name, Avatar Colour, Emoji Avatar Icon, or **Upload Photo** (`192×192` client-cropped WebP/JPEG stored securely as validated binary media), plus Household picker visibility.
- **Access & Parental:** Kids Profile toggle, Kids Exit PIN Lock, Bedtime Window (`HH:mm`–`HH:mm`), Maximum Maturity Rating, and 7-day Seerr Request Quota.
- **Account & Playback:** Linked Jellyfin Account, 4–8 digit PBKDF2 PIN, SSO Account Lock (`Google` / `OIDC` / `Jellyfin`), Autoplay Next Episode, Autoplay Trailer Previews, and **Intro & Recap Skipping** (`Show Skip Button`, `Auto-Skip Intros`, or `Auto-Skip Intros & Recaps` with a 4.5s `Undo` toast).

---

## 4. Viewer Settings & Instant UI Size Switcher (`Settings`)

Open **Account Menu → Settings** (`#/mypreferencesmenu`) from any profile to adjust personal preferences without opening the Admin Dashboard:
- **Inline `UI Size` (`Standard` | `Large`) Pills:** Switch UI text and control scale in 1 click right from the *Appearance, Navigation & Home Layout* card.
- **Appearance, Navigation & Home Layout Modal:** Customize per-profile Theme Preset (`Netflix Classic`, `OLED Pure Black`, `Cinema Frosted Glass`, `Prime Midnight Slate`), Card Density, **Poster Media Badges** override (`Use Server Default`, `Micro-Pills`, `Spec Strip`, `Ribbon`, or `Off`), UI Language (`14` languages), visible top-bar navigation tabs (including Books) and tab order, and Home row order.
- **Smart Audio, Subtitles & Style (`Playback & Subtitles`):** Configure per-profile and per-library automatic audio and subtitle language defaults (applied in order: per-series → per-library → profile default) and live caption appearance (size, color, backdrop style, and vertical position). Inside the video player, the Audio & Subtitles popover also exposes live subtitle sync (`+/- 250 ms`), caption styling, and Remote Subtitle Search, while the Playback Settings popover provides Speed, Quality/Bitrate, Sleep Timer, Night Mode (Dialogue Boost), Stats for Nerds (`Shift+D`), and Picture-in-Picture.
- **Restyled Jellyfin Admin Dashboard (`#/dashboard`):** When `EnableDashboardTheme` is enabled, native Jellyfin server admin pages inherit StreamFlix's dark theme, active Visual Preset, and accent color (with a quick link bar back to StreamFlix Admin and Home) while automatically isolating third-party `#/configurationpage` plugin pages and preserving every native Jellyfin server control. Disable **Restyle Jellyfin Admin Dashboard** in **Appearance & Home** at any time to revert to the unstyled native Dashboard.
- **Remote Casting (`Cast` / `Play on Device`), Multi-Server Switching, Media Hubs & Curation:** Non-Kids/non-Guest profiles can cast to Google Cast or Jellyfin remote players (including Jellyfin MPV Shim) directly from the header Cast menu with a live bottom remote control bar, browse Books (with the built-in page-by-page EPUB/PDF/CBZ-CBR reader), Music & Audiobooks (with Queue, Shuffle/Repeat/Crossfade, synced LRC lyrics, and chapter bookmarks), Photos & Home Videos (with fullscreen lightbox), and Custom Playlists, open the **Notifications Center**, **Watch Stats & Year in Review**, or **Offline Downloads Queue** from **Settings → Activity & Library** (or `Ctrl+K`), share titles via **Recommend to Profile**, and browse **Upcoming Releases Calendar**, **Rich Person Filmography** (with Seerr missing-title requests), and **7-day Live TV EPG & Series Recording Rules**. Multi-server and Jellyfin Media Player server switching (with `serverId`-isolated credentials and Kids exit checks) is built into Settings, Client Settings, Account Menu, Profile Picker, and the Sign-In Gate. Administrators can also manage BoxSets, edit **TMDB/Fanart Artwork** (posters, backdrops, logos), Refresh Metadata, and Scan Libraries directly from any title's **Manage Media** menu.
