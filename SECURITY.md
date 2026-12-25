# Security Policy

## Supported Versions

StreamFlix publishes security updates on the latest `1.0.x` stable release (`main` branch), active release staging branches (`release/*`), and the `dev` development branch.

| Version | Channel | Supported |
| :--- | :--- | :--- |
| **`1.0.x`** | Stable (`main`), Release Staging (`release/*`) & Development (`dev`) | Supported |
| **`0.9.x` (`<= 0.9.10.4`)** | Legacy | Upgrade to `1.0.x` |

## Reporting a Vulnerability Privately

Please **do not** report security vulnerabilities through public GitHub issues, pull requests, or discussions.

Instead, submit a confidential report directly to the maintainers via **GitHub Private Vulnerability Reporting**:

- **[Report a security vulnerability privately](https://github.com/streamflix-dev/jellyfin-streamflix/security/advisories/new)**

### What to Include
- Affected plugin version(s) and Jellyfin Server version (`10.9.x`, `10.10.x`, `10.11.x`, or `12.x`)
- Configuration preconditions (e.g. Google Sign-In, Custom OIDC, Standard Jellyfin Login, LAN Bypass, Guest Passes, Custom Client API `/StreamFlix/Api/v1`, or Seerr)
- Reproduction steps or proof-of-concept HTTP request/code paths
- Impact assessment (e.g. authentication bypass, privilege escalation, cross-profile access, SSRF, or XSS)

### Disclosure & Response Timeline
- **Initial acknowledgment:** Target within **48 hours**
- **Triage & fix plan:** Target within **5 days**
- **Coordinated release:** Security fixes are shipped to the repository manifest and GitHub Releases first so administrators can update before public disclosure, with full credit to the reporter (unless anonymity is requested).

## Recommended Deployment Hardening
1. **Run Jellyfin behind HTTPS** (reverse proxy such as Caddy, Nginx, or Traefik — see the [Reverse Proxy & `fail2ban` Guide](https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Reverse-Proxy-and-Fail2Ban)) when exposing StreamFlix outside a trusted home LAN, and configure trusted proxy networks in **Jellyfin Dashboard → Networking**.
2. **Protect Administrator Profiles:** Link your Administrator/Owner profile to your dedicated Google/OIDC identity and/or set a **4–8 digit PBKDF2 profile PIN**.
3. **Disable Unused External Surfaces:** If you only use StreamFlix Web and Jellyfin Desktop (no custom native mobile/TV client integrations), you can uncheck **Custom Client & Third-Party App API (`/StreamFlix/Api/v1`)** during the First-Run Setup Wizard or anytime in **Dashboard → StreamFlix → Sign-In & SSO** (or **Features & Requests**).
4. **Least-Privilege Guest & Kids Access:** Only grant **Guest Pass Manager** permissions to trusted adult profiles (defaults to Administrators only), configure Kids Bedtime schedules where desired, and keep Seerr/Jellyseerr API keys stored exclusively in server-side plugin settings.
