# Reverse Proxy & `fail2ban` Hardening Guide

Running Jellyfin behind an HTTPS reverse proxy (`Nginx`, `Caddy`, `Traefik`, or `Cloudflare`) is strongly recommended for WAN access, Google OAuth, Custom OIDC, and Custom Client API (`v1`) deployments.

> **Interactive Generator Built In:** Open **Jellyfin Dashboard → StreamFlix → System & Backup** and click **Generate Proxy & `fail2ban` Config** to generate ready-to-copy snippets pre-filled with your server's detected domain and base path!

---

## 1. Essential Jellyfin Networking Requirement

In **Jellyfin Dashboard → Networking → Known Proxies**, add your reverse proxy's LAN or Docker IP (for example `127.0.0.1`, `172.18.0.0/16`, or your proxy host IP) so Jellyfin and StreamFlix trust `X-Forwarded-For` and `X-Forwarded-Proto: https`.

Verify your setup anytime by clicking **Run 11-Point Health Check** in **StreamFlix → System & Backup** (`SF-HC-06`).

---

## 2. Caddy (`Caddyfile`)

Caddy automatically sets `X-Forwarded-For`, `X-Forwarded-Proto`, and WebSocket upgrades:

```caddyfile
cinema.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8096
}
```

---

## 3. Nginx

Ensure `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Forwarded-For`, and `/socket` WebSockets are forwarded cleanly without stripping `/StreamFlix/*` routes:

```nginx
server {
    listen 443 ssl http2;
    server_name cinema.example.com;

    client_max_body_size 20M;

    location / {
        proxy_pass http://127.0.0.1:8096;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_buffering off;
    }

    location /socket {
        proxy_pass http://127.0.0.1:8096;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Traefik (`docker-compose.yml` Labels)

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.jellyfin.rule=Host(`cinema.example.com`)"
  - "traefik.http.routers.jellyfin.entrypoints=websecure"
  - "traefik.http.routers.jellyfin.tls.certresolver=letsencrypt"
  - "traefik.http.services.jellyfin.loadbalancer.server.port=8096"
```

---

## 5. Subpath Deployments (`/jellyfin`)

If Jellyfin is hosted at `https://example.com/jellyfin`:
1. Set **Base URL** to `/jellyfin` in **Jellyfin Dashboard → Networking** and restart Jellyfin.
2. Forward the full `/jellyfin` path unchanged in your reverse proxy.
3. Register `/jellyfin/StreamFlix/Oidc/Callback` in your OIDC identity provider (Google Sign-In uses the `/jellyfin/web/` and `/jellyfin/web/index.html` redirect URIs shown in Admin Settings).

---

## 5b. Smart TV & LG webOS (`jellyfin-webos`) HTTPS Iframe Note

Official LG webOS and Samsung Tizen Jellyfin TV apps load your server inside an embedded `<iframe>` hosted from a local TV package origin (`file://` or `http://localhost`).
- **Avoid global `X-Frame-Options: DENY` or `SAMEORIGIN`** (and overly restrictive `Content-Security-Policy: frame-ancestors 'self'`) on your Jellyfin reverse-proxy virtual host if you connect from LG webOS or Tizen over HTTPS; otherwise the TV shell blocks rendering and shows a blank black screen.
- StreamFlix's `StreamFlixSameOriginGuardAttribute` still protects browser sessions against CSRF while permitting embedded Smart TV shells only when accompanied by a Smart TV User-Agent, a strict `http`/`https` same-host `Origin`, and an empty or same-host `Referer`.

---

## 6. `fail2ban` Filter & Jail Configuration

StreamFlix logs failed household sign-ins, incorrect PIN attempts, and invalid Guest Pass redemptions with the real client IP using Jellyfin's native denial format (`Authentication request for "<name>" has been denied (IP: "<IP>").`). Loopback socket addresses are never emitted, so a local reverse proxy is never banned. The **Reverse Proxy & fail2ban Config Generator** in Admin Settings produces the same filter.

### `/etc/fail2ban/filter.d/jellyfin-streamflix.conf`
```ini
[Definition]
failregex = ^.*Authentication request for .* has been denied \(IP: "<HOST>"\)\..*$
ignoreregex =
```

### `/etc/fail2ban/jail.d/jellyfin-streamflix.local`
```ini
[jellyfin-streamflix]
enabled  = true
port     = http,https
filter   = jellyfin-streamflix
logpath  = /var/log/jellyfin/log_*.log
maxretry = 6
findtime = 300
bantime  = 3600
```
