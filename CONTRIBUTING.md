# Contributing to StreamFlix for Jellyfin

Thank you for your interest in contributing to **StreamFlix**!

> [!NOTE]
> **`1.0.x` Stable Maintenance & `dev` Channel:** StreamFlix `v1.0.2` (`1.0.2.0`) is the current stable release on `main`, and active feature development lands on `dev`. See [AGENTS.md](AGENTS.md) for full multi-ABI, ES5, CSS3, video transparency, and security invariants.

---

## Architecture Principles

1. **Single Self-Contained Jellyfin Plugin:** StreamFlix runs entirely inside the existing Jellyfin Server process — zero sidecar containers, external databases, or manual `/web/index.html` edits on disk required.
2. **Zero External Frontend Dependencies:** All CSS (`Web/css/01..09b`, 15 files) and JavaScript (`Web/js/01a..14b`, 26 ES5 modules) are embedded directly inside `Jellyfin.Plugin.StreamFlix.dll`, served pre-compressed (`Brotli` / `Gzip`) with strong `ETag` revalidation, and make **zero** runtime calls to external CDNs (`unpkg`, `jsdelivr`, Google Fonts, QR APIs, etc.).
3. **Multi-ABI Server Support:** Every backend change must compile cleanly against all three Jellyfin server targets:
   - **`jf12`** — Jellyfin `12.x` (`.NET 10.0`)
   - **`jf1011`** — Jellyfin `10.11.x` (`.NET 9.0`)
   - **`jf109`** — Jellyfin `10.9.x` & `10.10.x` (`.NET 8.0`)
4. **Security by Default:**
   - Never introduce wildcard CORS (`Access-Control-Allow-Origin: *`).
   - Enforce constant-time cryptographic comparisons (`CryptographicOperations.FixedTimeEquals`) on secrets, HMAC tags, and PIN hashes.
   - Validate outbound HTTP sockets through `StreamFlixSessionService.ConnectSafeExternalSocketAsync` (or `ConnectSeerrSocketAsync`) to prevent SSRF and DNS rebinding.
   - Escape all untrusted strings in HTML templates (`escapeHtml`).

---

## Local Build & Test Commands

### Prerequisites
- **.NET SDKs:** `.NET 8.0`, `.NET 9.0`, and `.NET 10.0`
- **Node.js:** `20+` (for running the headless frontend/contract smoke test suite)

### Build All Three Jellyfin ABIs

```bash
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf12
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf1011
dotnet build Jellyfin.Plugin.StreamFlix/Jellyfin.Plugin.StreamFlix.csproj -c Release -p:JellyfinTarget=jf109
```

### Run Automated Test Suites

```bash
# Backend xUnit security, session, OIDC, SSRF, Watch Party & Client API tests
dotnet test Jellyfin.Plugin.StreamFlix.Tests/Jellyfin.Plugin.StreamFlix.Tests.csproj -c Release -p:JellyfinTarget=jf12

# Frontend JS/CSS module, state sync & admin UI smoke tests
node tests/smoke-ui-state.mjs
```

---

## Reporting Security Issues

**Never** report security vulnerabilities in public issues or pull requests. Please use **[GitHub Private Vulnerability Reporting](https://github.com/streamflix-dev/jellyfin-streamflix/security/advisories/new)** as documented in [SECURITY.md](SECURITY.md).
