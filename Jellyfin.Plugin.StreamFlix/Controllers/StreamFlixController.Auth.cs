using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Mime;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.QuickConnect;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
#else
using JUser = Jellyfin.Data.Entities.User;
#endif

namespace Jellyfin.Plugin.StreamFlix.Controllers;


// Google OAuth 2.0, Standard/Admin Jellyfin Login & Custom OpenID Connect (OIDC)
public partial class StreamFlixController
{
    [HttpGet("BootGuard")]
    [AllowAnonymous]
    public ContentResult GetBootGuardScript()
    {
        Response.Headers["Cache-Control"] = "no-cache";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        var ver = Plugin.VersionString;
        var js = BuildBootGuardJavaScript(ver);
        return Content(js, "application/javascript; charset=utf-8");
    }

    [HttpPost("Auth/AdminRecoveryLogin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> AdminRecoveryLogin([FromBody] PasswordLoginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var lockKey = "admin_recovery|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (StreamFlixSessionService.IsLoginLockedOut(lockKey, out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "login_locked",
                errorCode = StreamFlixErrorCodes.LoginRateLimited,
                retryAfterSeconds = secs,
                message = $"Too many failed recovery sign-in attempts. Please wait {secs} seconds.",
            });
        }

        var username = (request?.Username ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(username) || string.IsNullOrEmpty(request?.Password))
        {
            return BadRequest(new
            {
                verified = false,
                code = "invalid_credentials",
                errorCode = StreamFlixErrorCodes.InvalidCredentials,
                message = "Enter a Jellyfin Administrator username and password.",
            });
        }

        if (username.Length > 128 || request.Password.Length > 512)
        {
            return BadRequest(new
            {
                verified = false,
                code = "invalid_credentials",
                errorCode = StreamFlixErrorCodes.InvalidCredentials,
                message = "Username or password exceeds maximum allowed length.",
            });
        }

        var targetLockKey = "adm_recovery_target|" + username.ToLowerInvariant();
        if (StreamFlixSessionService.IsLoginLockedOut(targetLockKey, out var targetRetryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(targetRetryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "login_locked",
                errorCode = StreamFlixErrorCodes.LoginRateLimited,
                retryAfterSeconds = secs,
                message = $"Too many failed recovery sign-in attempts. Please wait {secs} seconds.",
            });
        }

        var remoteIp = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan);
        var user = await StreamFlixStartupTask.AuthenticateUserCompatAsync(
            _userManager,
            username,
            request.Password,
            remoteIp,
            _logger).ConfigureAwait(false);

        if (user == null)
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(username, config);
            return StatusCode(401, new
            {
                verified = false,
                code = "invalid_credentials",
                errorCode = StreamFlixErrorCodes.InvalidCredentials,
                message = "Invalid Jellyfin username or password.",
            });
        }

        // Dead-man's recovery strictly permits Jellyfin Administrator accounts ONLY — never regular household/viewer accounts
        if (StreamFlixStartupTask.IsUserDisabledCompat(user) || !StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(user.Username ?? username, config);
            _logger.LogWarning("StreamFlix: denied Emergency Admin Recovery sign-in for non-administrator user '{Username}'.", user.Username);
            return StatusCode(403, new
            {
                verified = false,
                code = "admin_only",
                errorCode = StreamFlixErrorCodes.AdminRequired,
                message = "Emergency Recovery Sign-In is restricted strictly to Jellyfin Administrator accounts.",
            });
        }

        StreamFlixSessionService.ResetLoginFailures(lockKey);
        StreamFlixSessionService.ResetLoginFailures(targetLockKey);
        var session = StreamFlixSessionService.IssueJellyfinSession(
            config,
            StreamFlixSessionService.AuthKindJellyfinAdmin,
            user.Id.ToString("N"),
            user.Username ?? "Administrator",
            out var sessionToken);

        var adminAuth = await TryMintAdminJellyfinAuthAsync(user, request, remoteIp).ConfigureAwait(false);
        if (adminAuth == null || string.IsNullOrWhiteSpace(adminAuth.AccessToken))
        {
            return StatusCode(500, new
            {
                verified = false,
                code = "admin_token_failed",
                errorCode = StreamFlixErrorCodes.InternalServerError,
                message = "Verified Administrator password, but could not mint a Jellyfin session token.",
            });
        }

        _logger.LogInformation("StreamFlix: Administrator '{Username}' authenticated via Emergency Recovery Sign-In.", user.Username);
        return Ok(new
        {
            verified = true,
            isAdmin = true,
            authKind = session.AuthKind,
            userId = user.Id.ToString("N"),
            username = user.Username,
            sessionToken,
            expiresAt = session.ExpiresAt,
            jellyfinAccessToken = adminAuth.AccessToken,
            serverId = _appHost.SystemId,
            serverName = _appHost.FriendlyName,
            user = adminAuth.User,
        });
    }

    private static string BuildBootGuardJavaScript(string version)
    {
        var safeVer = (version ?? "1.0.0").Replace("'", string.Empty, StringComparison.Ordinal);
        return $@"(function(){{
  'use strict';
  var VER = '{safeVer}';
  function detectBase(){{
    try {{
      var c = document.getElementById('sf-boot-curtain');
      var attr = c && c.getAttribute('data-sf-base');
      if (attr) return attr.replace(/\/+$/, '');
      var p = String((window.location && window.location.pathname) || '');
      var idx = p.toLowerCase().indexOf('/web/');
      if (idx === -1 && /\/web$/i.test(p)) idx = p.length - 4;
      if (idx > 0) return p.slice(0, idx).replace(/\/+$/, '');
    }} catch(e){{}}
    return '';
  }}
  function isAdminHash(){{
    var h = String((window.location && window.location.hash) || '').toLowerCase();
    return h.indexOf('dashboard') !== -1 || h.indexOf('configurationpage') !== -1;
  }}
  function unlockAdminRecoveryDom(){{
    try {{
      if (document.documentElement) document.documentElement.setAttribute('data-sf-admin-recovery', '1');
      var c = document.getElementById('sf-boot-curtain');
      if (c && c.parentNode) c.parentNode.removeChild(c);
    }} catch(e){{}}
  }}
  var explicitRecovery = false;
  try {{
    var qs = String((window.location && window.location.search) || '') + '&' + String((window.location && window.location.hash) || '');
    explicitRecovery = /[?&#]sf_admin_recovery=1(?:[&#]|$)/i.test(qs);
    if (sessionStorage.getItem('sf_admin_recovery_unlocked') === '1' && (isAdminHash() || explicitRecovery)) {{
      unlockAdminRecoveryDom();
      return;
    }}
  }} catch(e){{}}

  function mountAdminDeadmanDialog(reasonCode){{
    var bootReady = document.documentElement && document.documentElement.getAttribute('data-sf-ready') === '1';
    if (!explicitRecovery && window.__STREAMFLIX_BOOTSTRAPPED__ && bootReady) return;
    var c = document.getElementById('sf-boot-curtain');
    if (!c && document.body) {{
      c = document.createElement('div');
      c.id = 'sf-boot-curtain';
      document.body.appendChild(c);
    }}
    if (!c || c.getAttribute('data-sf-deadman-mounted') === '1') return;
    c.setAttribute('data-sf-deadman-mounted', '1');
    c.style.pointerEvents = 'auto';
    c.style.opacity = '1';
    var base = detectBase();
    var code = reasonCode || 'SF-BOOT-001';
    var docsHref = 'https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Error-Codes#' + String(code).toLowerCase();
    c.innerHTML = ''
      + '<div style=""width:100%;max-width:440px;margin:20px;background:#14151b;border:1px solid rgba(255,255,255,.15);border-radius:16px;padding:24px 26px;box-shadow:0 24px 64px rgba(0,0,0,.78);color:#f5f5f7;box-sizing:border-box;"">'
      + '  <div style=""display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;"">'
      + '    <span style=""background:#E50914;color:#fff;font-weight:900;font-size:12px;letter-spacing:1.8px;padding:4px 9px;border-radius:6px;"">STREAMFLIX</span>'
      + '    <a href=""' + docsHref + '"" target=""_blank"" rel=""noopener noreferrer"" style=""font-family:monospace;font-size:12px;background:rgba(229,9,20,.18);color:#fca5a5;border:1px solid rgba(229,9,20,.4);padding:2px 8px;border-radius:999px;text-decoration:none;"" title=""View error code on GitHub"">' + code + ' &#8599;</a>'
      + '  </div>'
      + '  <h2 style=""margin:0 0 8px;font-size:19px;font-weight:800;"">StreamFlix Recovery &amp; Boot Watchdog</h2>'
      + '  <p style=""margin:0 0 14px;font-size:13px;line-height:1.5;color:rgba(245,245,247,.74);"">'
      + (explicitRecovery
          ? 'Authenticate with a Jellyfin <strong>Administrator</strong> account to jump directly into Server Dashboard &amp; StreamFlix System Diagnostics.'
          : 'StreamFlix ClientScript did not finish initializing within 3.5s. Try <strong>Reload StreamFlix</strong> first, check the GitHub guide, or sign in as a Jellyfin <strong>Administrator</strong>.')
      + '  </p>'
      + '  <div style=""display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;"">'
      + '    <button id=""sf-dm-reload"" type=""button"" style=""flex:1;min-width:140px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.24);color:#fff;font-weight:700;font-size:13px;padding:9px 12px;border-radius:9px;cursor:pointer;"">↻ Reload StreamFlix</button>'
      + '    <a href=""' + docsHref + '"" target=""_blank"" rel=""noopener noreferrer"" style=""display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.18);color:#fff;font-weight:600;font-size:12.5px;padding:9px 12px;border-radius:9px;text-decoration:none;"">Error Guide &#8599;</a>'
      + '  </div>'
      + '  <form id=""sf-deadman-form"" style=""display:flex;flex-direction:column;gap:10px;border-top:1px solid rgba(255,255,255,.1);padding-top:12px;"">'
      + '    <input id=""sf-dm-user"" type=""text"" autocomplete=""username"" placeholder=""Jellyfin Admin Username"" required style=""background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.18);color:#fff;border-radius:9px;padding:10px 12px;font-size:14px;"" />'
      + '    <input id=""sf-dm-pass"" type=""password"" autocomplete=""current-password"" placeholder=""Administrator Password"" required style=""background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.18);color:#fff;border-radius:9px;padding:10px 12px;font-size:14px;"" />'
      + '    <div id=""sf-dm-msg"" role=""alert"" style=""min-height:18px;font-size:12.5px;color:#fca5a5;""></div>'
      + '    <div style=""display:flex;gap:8px;flex-wrap:wrap;margin-top:2px;"">'
      + '      <button id=""sf-dm-submit"" type=""submit"" style=""flex:1;min-width:150px;background:#E50914;border:none;color:#fff;font-weight:700;font-size:13.5px;padding:10px 14px;border-radius:9px;cursor:pointer;"">Admin Sign-In → Dashboard</button>'
      + '      <button id=""sf-dm-copy"" type=""button"" style=""background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);color:#fff;font-weight:600;font-size:12.5px;padding:10px 12px;border-radius:9px;cursor:pointer;"">Copy Report</button>'
      + '    </div>'
      + '  </form>'
      + '</div>';

    var form = document.getElementById('sf-deadman-form');
    var msgEl = document.getElementById('sf-dm-msg');
    var submitBtn = document.getElementById('sf-dm-submit');
    var copyBtn = document.getElementById('sf-dm-copy');
    var reloadBtn = document.getElementById('sf-dm-reload');
    if (reloadBtn) {{
      reloadBtn.addEventListener('click', function(){{
        reloadBtn.disabled = true;
        reloadBtn.textContent = 'Reloading…';
        var finishReload = function(){{
          var sep = window.location.search ? '&' : '?';
          window.location.replace(window.location.pathname + window.location.search + sep + 'sf_retry=' + Date.now() + (window.location.hash || ''));
        }};
        try {{
          if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {{
            navigator.serviceWorker.getRegistrations().then(function(regs){{
              return Promise.all((regs || []).map(function(r){{ return r.update().catch(function(){{}}); }}));
            }}).then(finishReload, finishReload);
            return;
          }}
        }} catch(eSw){{}}
        finishReload();
      }});
    }}
    if (copyBtn) {{
      copyBtn.addEventListener('click', function(){{
        var report = [
          'StreamFlix Diagnostic Report',
          'Error Code: ' + code,
          'Reference Guide: ' + docsHref,
          'Version: ' + VER,
          'Subpath Prefix: ' + (base || '(root)'),
          'Route: ' + String((window.location && window.location.pathname) || '') + String((window.location && window.location.hash) || ''),
          'Bootstrapped: ' + String(Boolean(window.__STREAMFLIX_BOOTSTRAPPED__)),
          'Timestamp: ' + new Date().toISOString()
        ].join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {{
          navigator.clipboard.writeText(report).then(function(){{ copyBtn.textContent = 'Copied!'; setTimeout(function(){{ copyBtn.textContent = 'Copy Report'; }}, 1600); }});
        }}
      }});
    }}
    if (form) {{
      form.addEventListener('submit', function(ev){{
        ev.preventDefault();
        var u = (document.getElementById('sf-dm-user').value || '').trim();
        var pw = document.getElementById('sf-dm-pass').value || '';
        if (!u || !pw) return;
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying Admin…';
        msgEl.textContent = '';
        fetch(base + '/StreamFlix/Auth/AdminRecoveryLogin', {{
          method: 'POST',
          headers: {{ 'Content-Type': 'application/json', 'Accept': 'application/json' }},
          body: JSON.stringify({{ username: u, password: pw, appName: 'StreamFlix Recovery', appVersion: VER, deviceName: 'Admin Browser' }})
        }}).then(function(r){{ return r.json().then(function(d){{ return {{ ok: r.ok, status: r.status, data: d }}; }}); }})
        .then(function(res){{
          submitBtn.disabled = false;
          submitBtn.textContent = 'Admin Sign-In → Dashboard';
          var d = res.data || {{}};
          if (!res.ok || !d.verified || !d.jellyfinAccessToken) {{
            var ec = d.errorCode ? (' (' + d.errorCode + ')') : '';
            msgEl.textContent = (d.message || 'Administrator verification failed.') + ec;
            return;
          }}
          try {{
            var srvAddr = window.location.origin + base;
            var creds = {{ Servers: [{{ Id: d.serverId, Name: d.serverName || 'Jellyfin', ManualAddress: srvAddr, LocalAddress: srvAddr, UserId: d.userId, AccessToken: d.jellyfinAccessToken, DateLastAccessed: Date.now() }}] }};
            localStorage.setItem('jellyfin_credentials', JSON.stringify(creds));
            localStorage.setItem('streamflix_admin_auth_v1', JSON.stringify({{ userId: d.userId, userName: d.username, accessToken: d.jellyfinAccessToken, serverId: d.serverId, user: d.user || {{ Id: d.userId, Name: d.username, Policy: {{ IsAdministrator: true }} }} }}));
            localStorage.setItem('streamflix_session_v7', JSON.stringify({{ token: d.sessionToken, authKind: d.authKind || 'jellyfin_admin', username: d.username, userId: d.userId, name: d.username, isAdmin: true, expiresAt: d.expiresAt }}));
            sessionStorage.setItem('sf_admin_recovery_unlocked', '1');
          }} catch(eSt){{}}
          unlockAdminRecoveryDom();
          var cleanUrl = window.location.pathname + '#/configurationpage?name=StreamFlix&tab=system';
          window.location.replace(cleanUrl);
        }}).catch(function(){{
          submitBtn.disabled = false;
          submitBtn.textContent = 'Admin Sign-In → Dashboard';
          msgEl.textContent = 'Could not reach /StreamFlix/Auth/AdminRecoveryLogin (SF-SRV-750). Check reverse-proxy subpath rules.';
        }});
      }});
    }}
  }}

  if (explicitRecovery) {{
    if (document.readyState === 'loading') {{
      document.addEventListener('DOMContentLoaded', function(){{ mountAdminDeadmanDialog('SF-BOOT-001'); }});
    }} else {{
      mountAdminDeadmanDialog('SF-BOOT-001');
    }}
  }} else {{
    setTimeout(function(){{
      var ready = document.documentElement && document.documentElement.getAttribute('data-sf-ready') === '1';
      if (!window.__STREAMFLIX_BOOTSTRAPPED__ || !ready) {{
        mountAdminDeadmanDialog('SF-BOOT-001');
      }}
    }}, 3500);
  }}
}})();";
    }

    [HttpPost("VerifyGoogle")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> VerifyGoogle([FromBody] VerifyGoogleRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var rateKey = "verify_google|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "login_locked",
                errorCode = StreamFlixErrorCodes.LoginRateLimited,
                retryAfterSeconds = secs,
                message = $"Too many Google sign-in attempts. Please wait {secs} seconds.",
            });
        }

        if (string.IsNullOrWhiteSpace(request?.AccessToken))
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = "Missing Google OAuth access token." });
        }

        var config = Config;
        if (!config.EnableGoogleSignIn)
        {
            return StatusCode(403, new { verified = false, code = "google_disabled", errorCode = StreamFlixErrorCodes.GoogleSignInDisabled, message = "Google Sign-In is currently disabled in StreamFlix settings." });
        }

        var configuredClientId = (config.GoogleClientId ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(configuredClientId))
        {
            return StatusCode(403, new { verified = false, code = "google_not_configured", errorCode = StreamFlixErrorCodes.GoogleSignInDisabled, message = "Google OAuth Client ID is not configured on this server yet." });
        }

        var accessToken = request!.AccessToken!.Trim();
        if (accessToken.Length > 4096 || accessToken.Any(char.IsControl))
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = "Invalid Google OAuth token format." });
        }

        try
        {
            using var googleCts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            googleCts.CancelAfter(TimeSpan.FromSeconds(8));

            // 1. Make sure the token was minted for *this* server's OAuth client (prevents token substitution
            //    from other Google apps the user has signed into).
            using (var infoResp = await HttpClient.GetAsync(
                "https://oauth2.googleapis.com/tokeninfo?access_token=" + Uri.EscapeDataString(accessToken),
                googleCts.Token).ConfigureAwait(false))
            {
                if (!infoResp.IsSuccessStatusCode)
                {
                    LogFail2BanAuthDenied("google-oauth", config);
                    return StatusCode(401, new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = "Google rejected this sign-in. Please try again." });
                }

                using var infoDoc = JsonDocument.Parse(await infoResp.Content.ReadAsStringAsync(googleCts.Token).ConfigureAwait(false));
                var infoRoot = infoDoc.RootElement;
                var aud = infoRoot.TryGetProperty("aud", out var audProp) ? audProp.GetString() : null;
                var azp = infoRoot.TryGetProperty("azp", out var azpProp) ? azpProp.GetString() : null;
                var issuedTo = infoRoot.TryGetProperty("issued_to", out var itProp) ? itProp.GetString() : null;
                var audience = infoRoot.TryGetProperty("audience", out var auProp) ? auProp.GetString() : null;
                if (!string.Equals(aud, configuredClientId, StringComparison.Ordinal)
                    && !string.Equals(azp, configuredClientId, StringComparison.Ordinal)
                    && !string.Equals(issuedTo, configuredClientId, StringComparison.Ordinal)
                    && !string.Equals(audience, configuredClientId, StringComparison.Ordinal))
                {
                    LogFail2BanAuthDenied("google-oauth-audience", config);
                    return StatusCode(401, new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = "This Google token was issued for a different app." });
                }
            }

            // 2. Fetch the verified identity.
            using var req = new HttpRequestMessage(HttpMethod.Get, "https://www.googleapis.com/oauth2/v3/userinfo");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var resp = await HttpClient.SendAsync(req, googleCts.Token).ConfigureAwait(false);

            if (!resp.IsSuccessStatusCode)
            {
                LogFail2BanAuthDenied("google-oauth", config);
                return StatusCode(401, new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = $"Google UserInfo endpoint returned HTTP {(int)resp.StatusCode}." });
            }

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(googleCts.Token).ConfigureAwait(false));
            var root = doc.RootElement;
            var email = root.TryGetProperty("email", out var emailProp) ? (emailProp.GetString() ?? string.Empty).Trim().ToLowerInvariant() : string.Empty;
            var name = root.TryGetProperty("name", out var nameProp) ? (nameProp.GetString() ?? string.Empty) : email;
            var picture = root.TryGetProperty("picture", out var picProp) ? (picProp.GetString() ?? string.Empty) : string.Empty;
            var emailVerified = root.TryGetProperty("email_verified", out var evProp)
                && (evProp.ValueKind == JsonValueKind.True
                    || (evProp.ValueKind == JsonValueKind.String && string.Equals(evProp.GetString(), "true", StringComparison.OrdinalIgnoreCase)));

            if (string.IsNullOrEmpty(email) || !emailVerified)
            {
                LogFail2BanAuthDenied(string.IsNullOrEmpty(email) ? "google-unverified" : email, config);
                return StatusCode(401, new { verified = false, errorCode = StreamFlixErrorCodes.GoogleTokenUnverified, message = "Your Google account needs a verified email address." });
            }

            // 3. Synchronized first-run claim: on a brand-new install (no approved accounts and never claimed),
            //    only a local LAN / initial setup caller can claim the first Google account cleanly without race conditions.
            var callerIsLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
            await SyncLock.WaitAsync(HttpContext.RequestAborted).ConfigureAwait(false);
            try
            {
                var nobodyApproved = (config.ApprovedGoogleAccounts == null || config.ApprovedGoogleAccounts.Count == 0)
                    && !(config.Profiles ?? new()).Any(p => !string.IsNullOrWhiteSpace(p.GoogleAccountEmail))
                    && !config.FirstGoogleAccountClaimed
                    && (callerIsLocalLan || !config.SetupWizardCompleted);
                if (nobodyApproved)
                {
                    config.ApprovedGoogleAccounts = new List<string> { email };
                    config.FirstGoogleAccountClaimed = true;
                    Plugin.Instance?.SaveConfiguration();
                    _logger.LogInformation("StreamFlix: first Google sign-in claimed; initial account added to Approved Google Accounts.");
                }
                else if (!config.FirstGoogleAccountClaimed && StreamFlixSessionService.IsEmailApproved(config, email))
                {
                    config.FirstGoogleAccountClaimed = true;
                    Plugin.Instance?.SaveConfiguration();
                }
            }
            finally
            {
                SyncLock.Release();
            }

            if (!StreamFlixSessionService.IsEmailApproved(config, email))
            {
                LogFail2BanAuthDenied(email, config);
                var unapprovedMsg = $"{email} isn't approved for this StreamFlix server. Ask the owner to add it in Dashboard → Plugins → StreamFlix.";
                if (!string.IsNullOrWhiteSpace(request.DesktopRelayStateId))
                {
                    StreamFlixOidcService.StoreCompletedFlow(request.DesktopRelayStateId, null, unapprovedMsg);
                }

                return StatusCode(403, new
                {
                    verified = false,
                    unapproved = true,
                    errorCode = StreamFlixErrorCodes.GoogleAccountNotApproved,
                    email,
                    message = unapprovedMsg,
                });
            }

            var session = StreamFlixSessionService.Issue(config, email, out var sessionToken);
            var relayedPendingProfileId = string.Empty;
            if (!string.IsNullOrWhiteSpace(request.DesktopRelayStateId))
            {
                relayedPendingProfileId = StreamFlixOidcService.PeekPendingProfileId(request.DesktopRelayStateId) ?? string.Empty;
                var relayHandoff = new StreamFlixOidcService.OidcHandoffPayload(
                    SessionToken: sessionToken,
                    ProviderName: "Google",
                    Email: email,
                    Username: string.Empty,
                    Name: name,
                    Picture: picture,
                    ExpiresAt: session.ExpiresAt.ToString("O"),
                    PendingProfileId: relayedPendingProfileId);
                StreamFlixOidcService.StoreCompletedFlow(request.DesktopRelayStateId, relayHandoff, errorMessage: null);
            }

            return Ok(new
            {
                verified = true,
                email,
                name,
                picture,
                sessionToken,
                expiresAt = session.ExpiresAt,
                desktopRelayCompleted = !string.IsNullOrWhiteSpace(request.DesktopRelayStateId),
            });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: error verifying Google OAuth token.");
            if (!string.IsNullOrWhiteSpace(request.DesktopRelayStateId))
            {
                StreamFlixOidcService.StoreCompletedFlow(request.DesktopRelayStateId, null, "Could not reach Google to verify your sign-in. Please try again.");
            }

            return StatusCode(500, new { verified = false, message = "Could not reach Google to verify your sign-in. Please try again." });
        }
    }

    [HttpPost("Auth/GoogleDesktopBegin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> BeginGoogleDesktopRelay([FromBody] BeginOidcRequest? request = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnableGoogleSignIn || string.IsNullOrWhiteSpace(config.GoogleClientId))
        {
            return StatusCode(403, new { code = "google_disabled", message = "Google Sign-In is not enabled on this server." });
        }

        var rateKey = "desktop_google|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { code = "login_locked", retryAfterSeconds = secs, message = "Too many sign-in attempts. Please wait a moment." });
        }

        var (stateId, pollSecret) = StreamFlixOidcService.CreateDesktopRelayFlow(request?.PendingProfileId, request?.LoginHint);
        return Ok(new
        {
            stateId,
            pollSecret,
        });
    }

    [HttpGet("Auth/DesktopRelayStatus")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> GetDesktopRelayStatus([FromQuery] string? stateId = null)
    {
        SetNoStoreSecurityHeaders();
        var rateKey = "desktop_status|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 240, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { status = "rate_limited", errorCode = StreamFlixErrorCodes.RateLimitedGeneric, retryAfterSeconds = secs });
        }

        var statusEntry = StreamFlixOidcService.PeekDesktopRelayStatus(stateId);
        return Ok(new
        {
            status = statusEntry.Status,
            who = StreamFlixSessionService.MaskEmail(statusEntry.Who),
            message = statusEntry.ErrorMessage,
        });
    }

    [HttpGet("Auth/DesktopLaunch")]
    [AllowAnonymous]
    public ContentResult LaunchDesktopSsoTab(
        [FromQuery] string? kind = null,
        [FromQuery] string? stateId = null,
        [FromQuery] string? returnWebBase = null)
    {
        SetStrictAuthHtmlHeaders();
        var config = Config;
        var cleanKind = (kind ?? "google").Trim().ToLowerInvariant();
        var cleanState = (stateId ?? string.Empty).Trim().ToLowerInvariant();
        var safeWebBase = ResolveSafeRelativeWebPath(returnWebBase);
        var info = StreamFlixOidcService.TryGetPendingDesktopLaunchInfo(cleanState);

        if (!info.Found)
        {
            return Content(
                BuildDesktopLauncherHtml(config, cleanState, string.Empty, string.Empty, string.Empty, "Sign-in session expired. Start sign-in again from Jellyfin Media Player."),
                "text/html; charset=utf-8");
        }

        if (string.Equals(cleanKind, "oidc", StringComparison.Ordinal))
        {
            if (!StreamFlixOidcService.IsConfigured(config) || string.IsNullOrWhiteSpace(info.AuthRedirectUrl))
            {
                return Content(
                    BuildDesktopLauncherHtml(config, cleanState, string.Empty, string.Empty, string.Empty, "OpenID Connect sign-in is not available on this server."),
                    "text/html; charset=utf-8");
            }

            var providerLabel = StreamFlixOidcService.GetDisplayProviderName(config);
            return Content(
                BuildDesktopLauncherHtml(config, cleanState, providerLabel, info.AuthRedirectUrl, safeWebBase, null),
                "text/html; charset=utf-8");
        }

        var googleClientId = (config.GoogleClientId ?? string.Empty).Trim();
        if (!config.EnableGoogleSignIn || string.IsNullOrEmpty(googleClientId))
        {
            return Content(
                BuildDesktopLauncherHtml(config, cleanState, string.Empty, string.Empty, string.Empty, "Google Sign-In is not enabled on this server."),
                "text/html; charset=utf-8");
        }

        return Content(
            BuildDesktopLauncherHtml(config, cleanState, "Google", string.Empty, safeWebBase, null, googleClientId, info.LoginHint),
            "text/html; charset=utf-8");
    }

    [HttpPost("Auth/TvPair/Begin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> BeginTvQrSignIn([FromBody] BeginTvPairRequest? request = null)
    {
        SetNoStoreSecurityHeaders();
        var lockKey = "tvpair_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(lockKey, 15, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { code = "login_locked", retryAfterSeconds = secs, message = "Too many QR pairing requests. Please wait a moment." });
        }

        var baseOriginAndPath = BuildExternalServerBaseUrl(request?.ClientOrigin);
        var started = StreamFlixTvPairService.BeginPair(baseOriginAndPath);
        return Ok(new
        {
            pairId = started.PairId,
            code = started.Code,
            pollSecret = started.PollSecret,
            pairUrl = started.PairUrl,
            qrSvg = started.QrSvg,
            expiresAt = started.ExpiresAt,
        });
    }

    [HttpPost("Auth/TvPair/Poll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> PollTvQrSignIn([FromBody] PollTvPairRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var rateKey = "tvpair_poll|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 240, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { status = "rate_limited", verified = false, errorCode = StreamFlixErrorCodes.RateLimitedGeneric, retryAfterSeconds = secs });
        }

        if (request == null || string.IsNullOrWhiteSpace(request.PairId) || string.IsNullOrWhiteSpace(request.PollSecret))
        {
            return BadRequest(new { status = "invalid", verified = false, message = "Missing pairId or pollSecret." });
        }

        var poll = StreamFlixTvPairService.PollPair(request.PairId, request.PollSecret);
        if (!string.Equals(poll.Status, "complete", StringComparison.Ordinal) || poll.Session == null)
        {
            return Ok(new { status = poll.Status, verified = false });
        }

        var validated = StreamFlixSessionService.Validate(Config, poll.Session.SessionToken);
        if (validated == null)
        {
            return StatusCode(401, new { status = "expired", verified = false, message = "Approved session expired." });
        }

        return Ok(new
        {
            status = "complete",
            verified = true,
            authKind = poll.Session.AuthKind,
            providerName = poll.Session.ProviderName,
            email = poll.Session.Email,
            username = poll.Session.Username,
            userId = poll.Session.UserId,
            name = poll.Session.Name,
            picture = poll.Session.Picture,
            isAdmin = poll.Session.IsAdmin,
            sessionToken = poll.Session.SessionToken,
            expiresAt = poll.Session.ExpiresAt,
        });
    }

    [HttpPost("Auth/TvPair/Approve")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ApproveTvQrSignIn([FromBody] ApproveTvPairRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Temporary Guest Passes cannot authorize new TV devices. Sign in with a household account instead." });
        }

        if (caller.JellyfinUser != null && IsJellyfinUserKidsProfile(config, caller.JellyfinUser.Id))
        {
            return StatusCode(403, new { ok = false, code = "kids_forbidden", message = "Exit Kids mode on this phone first before signing in a TV." });
        }

        var hasDirectJellyfinUser = caller.IsJellyfinAuthenticated
            && caller.JellyfinUser != null
            && CanDirectJellyfinUserApproveTvPair(
                config,
                caller.JellyfinUser.Id,
                StreamFlixStartupTask.IsUserAdminCompat(caller.JellyfinUser),
                StreamFlixStartupTask.IsUserDisabledCompat(caller.JellyfinUser),
                StreamFlixStartupTask.HasRemoteAccessCompat(caller.JellyfinUser),
                caller.IsLocalLan);
        if (!HasHouseholdAccess(config, caller) || (caller.Session == null && !hasDirectJellyfinUser))
        {
            return StatusCode(401, new { ok = false, code = "auth_required", message = "Sign in with your household account on this phone first to unlock the TV." });
        }

        var cleanCode = StreamFlixTvPairService.NormalizePairCode(request?.Code);
        if (cleanCode.Length != 6)
        {
            return BadRequest(new { ok = false, code = "invalid_code", message = "Enter a valid 6-character TV pairing code." });
        }

        var lockKey = "tvpair_approve|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (StreamFlixSessionService.IsLoginLockedOut(lockKey, out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { ok = false, code = "login_locked", retryAfterSeconds = secs, message = "Too many attempts. Please wait and scan a fresh QR code." });
        }

        // Mint an independent household session token for the TV matching the approving phone's verified identity
        StreamFlixSessionService.SessionInfo minted;
        string tvSessionToken;
        string resolvedEmail;
        string resolvedUsername;
        string resolvedUserId;
        if (caller.Session != null)
        {
            var src = caller.Session;
            var authKind = src.AuthKind ?? StreamFlixSessionService.AuthKindGoogle;
            if (string.Equals(authKind, StreamFlixSessionService.AuthKindOidc, StringComparison.Ordinal))
            {
                minted = StreamFlixSessionService.IssueOidcSession(config, src.Email, src.Username ?? string.Empty, src.JellyfinUserId ?? src.Email ?? "oidc_tv", out tvSessionToken);
            }
            else if (StreamFlixSessionService.IsJellyfinAuthKind(authKind))
            {
                minted = StreamFlixSessionService.IssueJellyfinSession(config, authKind, src.JellyfinUserId ?? string.Empty, src.Username ?? "User", out tvSessionToken);
            }
            else
            {
                minted = StreamFlixSessionService.Issue(config, src.Email ?? string.Empty, out tvSessionToken);
            }

            resolvedEmail = src.Email ?? string.Empty;
            resolvedUsername = src.Username ?? string.Empty;
            resolvedUserId = src.JellyfinUserId ?? string.Empty;
        }
        else
        {
            var isDirectAdmin = StreamFlixStartupTask.IsUserAdminCompat(caller.JellyfinUser);
            var jfKind = isDirectAdmin ? StreamFlixSessionService.AuthKindJellyfinAdmin : StreamFlixSessionService.AuthKindJellyfin;
            resolvedEmail = string.Empty;
            resolvedUsername = caller.JellyfinUser!.Username ?? "User";
            resolvedUserId = caller.JellyfinUser.Id.ToString("N");
            minted = StreamFlixSessionService.IssueJellyfinSession(config, jfKind, resolvedUserId, resolvedUsername, out tvSessionToken);
        }

        if (StreamFlixSessionService.Validate(config, tvSessionToken) == null)
        {
            return StatusCode(401, new { ok = false, code = "auth_required", message = "Sign in with your household account on this phone first to unlock the TV." });
        }

        var mintedIsAdmin = string.Equals(minted.AuthKind, StreamFlixSessionService.AuthKindJellyfinAdmin, StringComparison.Ordinal)
            || ((string.Equals(minted.AuthKind, StreamFlixSessionService.AuthKindGoogle, StringComparison.Ordinal)
                    || string.Equals(minted.AuthKind, StreamFlixSessionService.AuthKindOidc, StringComparison.Ordinal))
                && IsVerifiedSsoAdminOwner(config, minted));

        var displayWho = !string.IsNullOrWhiteSpace(resolvedEmail)
            ? resolvedEmail
            : (!string.IsNullOrWhiteSpace(resolvedUsername) ? resolvedUsername : "Household Member");
        var approvedPayload = new StreamFlixTvPairService.TvPairApprovedSession(
            SessionToken: tvSessionToken,
            AuthKind: minted.AuthKind,
            ProviderName: string.Equals(minted.AuthKind, StreamFlixSessionService.AuthKindOidc, StringComparison.Ordinal) ? StreamFlixOidcService.GetDisplayProviderName(config) : string.Empty,
            Email: resolvedEmail,
            Username: resolvedUsername,
            UserId: resolvedUserId,
            Name: displayWho,
            Picture: string.Empty,
            IsAdmin: mintedIsAdmin,
            ExpiresAt: minted.ExpiresAt);

        if (!StreamFlixTvPairService.ApprovePair(cleanCode, approvedPayload))
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            return StatusCode(404, new { ok = false, code = "code_expired", message = "That TV QR code has expired or was already used. Scan the new code shown on your TV." });
        }

        StreamFlixSessionService.ResetLoginFailures(lockKey);
        return Ok(new
        {
            ok = true,
            code = StreamFlixTvPairService.FormatDisplayCode(cleanCode),
            who = displayWho,
        });
    }

    [HttpGet("Auth/TvPair/{code}")]
    [AllowAnonymous]
    public ContentResult OpenTvPairMobilePage([FromRoute] string code)
    {
        SetStrictAuthHtmlHeaders();
        var config = Config;
        var valid = StreamFlixTvPairService.IsCodePending(code, out var displayCode);
        if (string.IsNullOrEmpty(displayCode))
        {
            displayCode = StreamFlixTvPairService.FormatDisplayCode(code);
        }

        return Content(BuildTvPairPhoneApprovalHtml(config, displayCode, valid), "text/html; charset=utf-8");
    }

    [HttpPost("Auth/GoogleDesktopPoll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> PollGoogleDesktopRelay([FromBody] CompleteOidcRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var rateKey = "google_desktop_poll|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 240, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { status = "rate_limited", verified = false, errorCode = StreamFlixErrorCodes.RateLimitedGeneric, retryAfterSeconds = secs });
        }

        if (request == null || string.IsNullOrWhiteSpace(request.StateId) || string.IsNullOrWhiteSpace(request.PollSecret))
        {
            return BadRequest(new { status = "invalid", verified = false, message = "Missing stateId or pollSecret." });
        }

        var config = Config;
        var pollRes = StreamFlixOidcService.PollOrClaimFlow(request.StateId, request.PollSecret);
        if (string.Equals(pollRes.Status, "pending", StringComparison.Ordinal))
        {
            return Ok(new { status = "pending", verified = false });
        }

        if (string.Equals(pollRes.Status, "error", StringComparison.Ordinal))
        {
            return Ok(new
            {
                status = "error",
                verified = false,
                message = pollRes.ErrorMessage ?? "Google sign-in failed.",
            });
        }

        if (string.Equals(pollRes.Status, "complete", StringComparison.Ordinal) && pollRes.Handoff != null)
        {
            var validated = StreamFlixSessionService.Validate(config, pollRes.Handoff.SessionToken);
            if (validated == null)
            {
                return StatusCode(401, new { status = "error", verified = false, message = "Google session is no longer valid." });
            }

            return Ok(new
            {
                status = "complete",
                verified = true,
                email = pollRes.Handoff.Email,
                name = pollRes.Handoff.Name,
                picture = pollRes.Handoff.Picture,
                sessionToken = pollRes.Handoff.SessionToken,
                expiresAt = pollRes.Handoff.ExpiresAt,
                pendingProfileId = pollRes.Handoff.PendingProfileId,
            });
        }

        return Ok(new { status = "expired", verified = false });
    }

    [HttpPost("Auth/StandardLogin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> StandardLogin([FromBody] PasswordLoginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.AllowStandardJellyfinLogin)
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "standard_login_disabled",
                message = "Standard Jellyfin account sign-in is disabled on this server.",
            });
        }

        var username = (request?.Username ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(username))
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.InvalidCredentials, message = "Enter your Jellyfin username." });
        }

        if (username.Length > 128 || (request?.Password?.Length ?? 0) > 512)
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.InvalidCredentials, message = "Username or password exceeds maximum allowed length." });
        }

        var remoteIp = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan);
        var lockKey = "std|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        var targetLockKey = "std_target|" + username.ToLowerInvariant();
        if (StreamFlixSessionService.IsLoginLockedOut(lockKey, out var retryAfter)
            || StreamFlixSessionService.IsLoginLockedOut(targetLockKey, out retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(System.Globalization.CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "login_locked",
                retryAfterSeconds = secs,
                message = $"Too many failed sign-in attempts. Try again in {Math.Max(1, (secs + 59) / 60)} min.",
            });
        }

        var user = await StreamFlixStartupTask.AuthenticateUserCompatAsync(
            _userManager,
            username,
            request?.Password ?? string.Empty,
            remoteIp,
            _logger).ConfigureAwait(false);

        if (user == null)
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(username, config);
            return StatusCode(401, new
            {
                verified = false,
                code = "invalid_credentials",
                message = "Invalid Jellyfin username or password.",
            });
        }

        StreamFlixSessionService.ResetLoginFailures(lockKey);
        StreamFlixSessionService.ResetLoginFailures(targetLockKey);
        await SyncProfilesAsync(config, force: false).ConfigureAwait(false);
        var isAdmin = StreamFlixStartupTask.IsUserAdminCompat(user);
        var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!isAdmin && !isLocalLan && !StreamFlixStartupTask.HasRemoteAccessCompat(user))
        {
            LogFail2BanAuthDenied(user.Username ?? username, config);
            return StatusCode(403, new
            {
                verified = false,
                code = "remote_access_disabled",
                message = $"Remote connections are disabled for \"{user.Username}\" in Jellyfin User Settings.",
            });
        }

        await EnsureProfileForJellyfinUserAsync(config, user).ConfigureAwait(false);

        var kind = isAdmin
            ? StreamFlixSessionService.AuthKindJellyfinAdmin
            : StreamFlixSessionService.AuthKindJellyfin;
        var session = StreamFlixSessionService.IssueJellyfinSession(
            config,
            kind,
            user.Id.ToString("N"),
            user.Username,
            out var sessionToken);

        AuthenticationResult? adminAuth = null;
        if (isAdmin)
        {
            adminAuth = await TryMintAdminJellyfinAuthAsync(user, request, remoteIp).ConfigureAwait(false);
        }

        return Ok(new
        {
            verified = true,
            authKind = session.AuthKind,
            userId = user.Id.ToString("N"),
            username = user.Username,
            name = user.Username,
            isAdmin,
            sessionToken,
            expiresAt = session.ExpiresAt,
            jellyfinAccessToken = adminAuth?.AccessToken,
            user = adminAuth?.User,
            sessionInfo = adminAuth?.SessionInfo,
            serverId = _appHost.SystemId,
        });
    }

    [HttpPost("Auth/QuickConnect/Begin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginQuickConnectSignIn()
    {
        SetNoStoreSecurityHeaders();
        var lockKey = "qc_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(lockKey, 20, TimeSpan.FromMinutes(2), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                enabled = true,
                code = "rate_limited",
                retryAfterSeconds = secs,
                message = "Too many Quick Connect requests. Please wait a moment.",
            });
        }

        var qc = GetQuickConnectService();
        if (qc == null || !qc.IsEnabled)
        {
            return Ok(new { enabled = false, code = "quickconnect_disabled", message = "Quick Connect is disabled on this Jellyfin server." });
        }

        try
        {
            var authInfo = await _authContext.GetAuthorizationInfo(Request).ConfigureAwait(false);
            if (string.IsNullOrWhiteSpace(authInfo.Client))
            {
                authInfo.Client = "StreamFlix TV";
            }

            if (string.IsNullOrWhiteSpace(authInfo.Device))
            {
                authInfo.Device = "Smart TV";
            }

            if (string.IsNullOrWhiteSpace(authInfo.DeviceId))
            {
                authInfo.DeviceId = "streamflix-tv-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            }

            if (string.IsNullOrWhiteSpace(authInfo.Version))
            {
                authInfo.Version = Plugin.VersionString;
            }

            var initiated = qc.TryConnect(authInfo);
            if (initiated == null || string.IsNullOrWhiteSpace(initiated.Secret) || string.IsNullOrWhiteSpace(initiated.Code))
            {
                return StatusCode(500, new { enabled = true, code = "quickconnect_invalid", message = "Could not start Quick Connect right now." });
            }

            return Ok(new
            {
                enabled = true,
                code = initiated.Code,
                secret = initiated.Secret,
            });
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: Quick Connect initiation failed.");
            return StatusCode(400, new { enabled = false, code = "quickconnect_disabled", message = "Quick Connect is unavailable on this server." });
        }
    }

    [HttpPost("Auth/QuickConnect/Poll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> PollQuickConnectSignIn([FromBody] QuickConnectPollRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var secret = (request?.Secret ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(secret) || secret.Length > 128)
        {
            return StatusCode(400, new { status = "invalid", verified = false, code = "quickconnect_invalid", message = "Missing Quick Connect secret." });
        }

        var rateKey = "qc_poll|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 120, TimeSpan.FromMinutes(2), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                status = "rate_limited",
                verified = false,
                code = "rate_limited",
                errorCode = StreamFlixErrorCodes.RateLimitedGeneric,
                retryAfterSeconds = secs,
                message = "Polling too fast. Please wait a moment.",
            });
        }

        var qc = GetQuickConnectService();
        if (qc == null || !qc.IsEnabled)
        {
            return StatusCode(403, new { status = "disabled", verified = false, code = "quickconnect_disabled", message = "Quick Connect is disabled on this Jellyfin server." });
        }

        string? mintedToken = null;
        try
        {
            var status = qc.CheckRequestStatus(secret);
            if (status == null)
            {
                return Ok(new { status = "expired", verified = false, code = "quickconnect_expired" });
            }

            if (!status.Authenticated)
            {
                return Ok(new { status = "pending", verified = false, code = status.Code });
            }

            // GetAuthorizedRequest mints a live Jellyfin token; every non-sharing exit below must revoke it.
            var authRes = qc.GetAuthorizedRequest(secret);
            mintedToken = authRes?.AccessToken;
            var jfUserId = authRes?.User?.Id ?? Guid.Empty;
            var user = jfUserId != Guid.Empty ? _userManager.GetUserById(jfUserId) : null;
            if (authRes == null || user == null || StreamFlixStartupTask.IsUserDisabledCompat(user))
            {
                await LogoutSingleJellyfinTokenAsync(mintedToken).ConfigureAwait(false);
                return StatusCode(403, new { status = "denied", verified = false, code = "user_disabled", message = "This Jellyfin user account is disabled or unavailable." });
            }

            var config = Config;
            await SyncProfilesAsync(config, force: false).ConfigureAwait(false);
            var isAdmin = StreamFlixStartupTask.IsUserAdminCompat(user);
            var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
            object? denial = null;
            if (!isAdmin && !isLocalLan && !StreamFlixStartupTask.HasRemoteAccessCompat(user))
            {
                LogFail2BanAuthDenied(user.Username ?? "quickconnect", config);
                denial = new { status = "denied", verified = false, code = "remote_access_disabled", message = $"Remote connections are disabled for \"{user.Username}\" in Jellyfin User Settings." };
            }
            else if (IsJellyfinUserKidsProfile(config, user.Id))
            {
                denial = new { status = "denied", verified = false, code = "kids_forbidden", errorCode = StreamFlixErrorCodes.ProfileActivationForbidden, message = "Kids profiles cannot sign in a TV with Quick Connect." };
            }
            else if (!isAdmin && IsGateUnconfigured(config))
            {
                denial = new { status = "denied", verified = false, code = "admin_required", errorCode = StreamFlixErrorCodes.GateUnconfiguredOrOwnerUnprotected, message = "StreamFlix is in Owner-Only Setup Mode. Only an administrator can sign in until a sign-in method is configured." };
            }
            else if (isAdmin && !isLocalLan && config.AdminFallbackLanOnly && !config.AllowStandardJellyfinLogin && !IsGateUnconfigured(config))
            {
                // Same rule GetCallerAsync applies to admin sessions; denying here avoids minting a session that is dropped on the next request.
                denial = new { status = "denied", verified = false, code = "lan_only", message = "Admin Sign-In is restricted to local network (LAN) connections." };
            }

            if (denial != null)
            {
                await LogoutSingleJellyfinTokenAsync(mintedToken).ConfigureAwait(false);
                return StatusCode(403, denial);
            }

            await EnsureProfileForJellyfinUserAsync(config, user).ConfigureAwait(false);

            var session = StreamFlixSessionService.IssueJellyfinSession(
                config,
                ResolveQuickConnectAuthKind(isAdmin),
                user.Id.ToString("N"),
                user.Username ?? "User",
                out var sessionToken);

            // Mirror StandardLogin: non-admins activate a profile via /Profiles/Activate; admins only receive the raw
            // Jellyfin token when no admin-linked profile is PIN- or account-locked (holding it would bypass that gate).
            var shareToken = isAdmin && !(config.Profiles ?? new List<StreamFlixProfileConfig>())
                .Any(p => p != null && IsProfileLinkedToAdmin(p) && IsProfileUnlockGated(p));
            if (!shareToken)
            {
                await LogoutSingleJellyfinTokenAsync(mintedToken).ConfigureAwait(false);
            }

            mintedToken = null;

            return Ok(new
            {
                status = "approved",
                verified = true,
                authKind = session.AuthKind,
                userId = user.Id.ToString("N"),
                username = user.Username,
                name = user.Username,
                isAdmin,
                sessionToken,
                expiresAt = session.ExpiresAt,
                jellyfinAccessToken = shareToken ? authRes.AccessToken : null,
                user = shareToken ? authRes.User : null,
                sessionInfo = shareToken ? authRes.SessionInfo : null,
                serverId = _appHost.SystemId,
            });
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: Quick Connect poll/exchange failed.");
            await LogoutSingleJellyfinTokenAsync(mintedToken).ConfigureAwait(false);
            return Ok(new { status = "expired", verified = false, code = "quickconnect_expired" });
        }
    }

    [HttpPost("Auth/AdminLogin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> AdminLogin([FromBody] PasswordLoginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var isUnconfiguredGate = IsGateUnconfigured(config);
        if (!config.AllowAdminFallbackLogin && !isUnconfiguredGate)
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "admin_fallback_disabled",
                message = "Admin Sign-In is disabled in StreamFlix settings.",
            });
        }

        var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
        if (config.AdminFallbackLanOnly && !isUnconfiguredGate && !isLocalLan)
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "lan_only",
                message = "Admin Sign-In is restricted to local network (LAN) connections.",
            });
        }

        var username = (request?.Username ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(username))
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.InvalidCredentials, message = "Enter an Administrator username." });
        }

        if (username.Length > 128 || (request?.Password?.Length ?? 0) > 512)
        {
            return BadRequest(new { verified = false, errorCode = StreamFlixErrorCodes.InvalidCredentials, message = "Username or password exceeds maximum allowed length." });
        }

        var remoteIp = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan);
        var lockKey = "adm|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        var targetLockKey = "adm_target|" + username.ToLowerInvariant();
        if (StreamFlixSessionService.IsLoginLockedOut(lockKey, out var retryAfter)
            || StreamFlixSessionService.IsLoginLockedOut(targetLockKey, out retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(System.Globalization.CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "login_locked",
                retryAfterSeconds = secs,
                message = $"Too many failed sign-in attempts. Try again in {Math.Max(1, (secs + 59) / 60)} min.",
            });
        }

        var user = await StreamFlixStartupTask.AuthenticateUserCompatAsync(
            _userManager,
            username,
            request?.Password ?? string.Empty,
            remoteIp,
            _logger).ConfigureAwait(false);

        if (user == null)
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(username, config);
            return StatusCode(401, new
            {
                verified = false,
                code = "invalid_credentials",
                message = "Invalid Jellyfin username or password.",
            });
        }

        // Strict backend Administrator privilege enforcement — non-admin Jellyfin accounts are never allowed here
        if (!StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(user.Username ?? username, config);
            _logger.LogWarning("StreamFlix: denied Admin Sign-In attempt for non-administrator Jellyfin user '{Username}'.", user.Username);
            return StatusCode(403, new
            {
                verified = false,
                code = "admin_only",
                message = "Access denied: Only Jellyfin accounts with Administrator privileges can sign in through Admin Sign-In.",
            });
        }

        StreamFlixSessionService.ResetLoginFailures(lockKey);
        StreamFlixSessionService.ResetLoginFailures(targetLockKey);
        await SyncProfilesAsync(config, force: true).ConfigureAwait(false);
        var session = StreamFlixSessionService.IssueJellyfinSession(
            config,
            StreamFlixSessionService.AuthKindJellyfinAdmin,
            user.Id.ToString("N"),
            user.Username,
            out var sessionToken);

        var adminAuth = await TryMintAdminJellyfinAuthAsync(user, request, remoteIp).ConfigureAwait(false);

        return Ok(new
        {
            verified = true,
            authKind = session.AuthKind,
            userId = user.Id.ToString("N"),
            username = user.Username,
            name = user.Username,
            isAdmin = true,
            sessionToken,
            expiresAt = session.ExpiresAt,
            jellyfinAccessToken = adminAuth?.AccessToken,
            user = adminAuth?.User,
            sessionInfo = adminAuth?.SessionInfo,
            serverId = _appHost.SystemId,
        });
    }

    [HttpPost("Auth/ElevateAdmin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ElevateAdminForDashboard([FromBody] ElevateAdminRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var canElevateUnactivatedAdminSession = caller.IsAdmin && !caller.IsJellyfinAuthenticated;
        if (!HasHouseholdAccess(config, caller)
            || IsGuestSession(caller)
            || (!IsEffectiveActiveAdmin(caller) && !canElevateUnactivatedAdminSession))
        {
            return StatusCode(403, new { code = "admin_required", message = "Switch to an Administrator profile first to open Server Settings." });
        }

        await SyncProfilesAsync(config, force: true).ConfigureAwait(false);

        var ownerProfile = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .FirstOrDefault(p => StreamFlixStartupTask.IsOwnerProfile(p) || IsProfileLinkedToAdmin(p));

        if (!caller.IsJellyfinAuthenticated && ownerProfile != null)
        {
            var lockErr = CheckGoogleLock(config, ownerProfile, caller);
            if (lockErr != null)
            {
                return lockErr;
            }

            var pinErr = CheckPin(ownerProfile, request?.Pin ?? string.Empty);
            if (pinErr != null)
            {
                return pinErr;
            }
        }

        JUser? adminUser = caller.JellyfinUser;
        if (adminUser == null
            || StreamFlixStartupTask.IsUserDisabledCompat(adminUser)
            || !StreamFlixStartupTask.IsUserAdminCompat(adminUser))
        {
            adminUser = caller.Session != null && Guid.TryParse(caller.Session.JellyfinUserId, out var sessUid)
                ? _userManager.GetUserById(sessUid)
                : null;
        }

        if ((adminUser == null || StreamFlixStartupTask.IsUserDisabledCompat(adminUser) || !StreamFlixStartupTask.IsUserAdminCompat(adminUser))
            && ownerProfile != null
            && Guid.TryParse(ownerProfile.JellyfinUserId, out var ownerUid))
        {
            adminUser = _userManager.GetUserById(ownerUid);
        }

        if (adminUser == null || StreamFlixStartupTask.IsUserDisabledCompat(adminUser) || !StreamFlixStartupTask.IsUserAdminCompat(adminUser))
        {
            adminUser = StreamFlixStartupTask.GetPrimaryAdminUserCompat(_userManager);
        }

        if (adminUser == null || StreamFlixStartupTask.IsUserDisabledCompat(adminUser) || !StreamFlixStartupTask.IsUserAdminCompat(adminUser))
        {
            return StatusCode(403, new { code = "admin_not_found", message = "No active Jellyfin Administrator account was found." });
        }

        var remoteIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1";
        var pwdReq = new PasswordLoginRequest
        {
            AppName = request?.AppName,
            AppVersion = request?.AppVersion,
            DeviceId = request?.DeviceId,
            DeviceName = request?.DeviceName,
        };
        var authRes = await TryMintAdminJellyfinAuthAsync(adminUser, pwdReq, remoteIp).ConfigureAwait(false);
        if (authRes == null || string.IsNullOrWhiteSpace(authRes.AccessToken))
        {
            return StatusCode(500, new { code = "admin_token_failed", message = "Could not mint Jellyfin Administrator session." });
        }

        return Ok(new
        {
            ok = true,
            userId = adminUser.Id.ToString("N"),
            userName = adminUser.Username,
            jellyfinUsername = adminUser.Username,
            accessToken = authRes.AccessToken,
            serverId = _appHost.SystemId,
            serverName = _appHost.FriendlyName,
            user = authRes.User,
            sessionInfo = authRes.SessionInfo,
            profile = ownerProfile != null ? MapProfilePublic(config, ownerProfile, caller) : null,
        });
    }

    [HttpPost("TestOAuthConfig")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> TestOAuthConfig([FromBody] TestOAuthConfigRequest request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!IsEffectiveActiveAdmin(caller))
        {
            return StatusCode(403, new { code = "admin_required", message = "Only a Jellyfin administrator can validate OAuth settings." });
        }

        var checks = new List<object>();
        var hasError = false;
        var hasWarn = false;

        void AddCheck(string label, string status, string detail)
        {
            if (status == "error")
            {
                hasError = true;
            }
            else if (status == "warn")
            {
                hasWarn = true;
            }

            checks.Add(new { label, status, detail });
        }

        // 1. Validate Google Client ID format
        var rawClientId = request?.GoogleClientId ?? string.Empty;
        var clientId = rawClientId.Trim();
        if (string.IsNullOrEmpty(clientId))
        {
            AddCheck("OAuth Client ID", "error", "Client ID is empty. Paste your Web application Client ID ending in .apps.googleusercontent.com.");
        }
        else if (clientId.StartsWith("{", StringComparison.Ordinal) || clientId.Contains("\"client_id\"", StringComparison.OrdinalIgnoreCase))
        {
            AddCheck("OAuth Client ID", "error", "It looks like full JSON was pasted. Paste only the client_id value (123456-abc.apps.googleusercontent.com).");
        }
        else if (clientId.StartsWith("GOCSPX-", StringComparison.OrdinalIgnoreCase))
        {
            AddCheck("OAuth Client ID", "error", "That value is a Client Secret (GOCSPX-...), not a Client ID. Move it to Client Secret and paste your .apps.googleusercontent.com Client ID above.");
        }
        else if (!GoogleClientIdRegex.IsMatch(clientId))
        {
            AddCheck("OAuth Client ID", "error", $"\"{clientId}\" does not match Google's Web OAuth Client ID format (<project-number>-<id>.apps.googleusercontent.com).");
        }
        else if (!string.Equals(rawClientId, clientId, StringComparison.Ordinal))
        {
            AddCheck("OAuth Client ID", "ok", "Valid Google Web Client ID format (extra leading/trailing spaces will be trimmed automatically on Save).");
        }
        else
        {
            AddCheck("OAuth Client ID", "ok", "Valid Google Web Client ID format.");
        }

        // 2. Validate Authorized JavaScript Origin
        var originRaw = (request?.OriginUri ?? string.Empty).Trim();
        Uri? originParsed = null;
        if (string.IsNullOrEmpty(originRaw) || !Uri.TryCreate(originRaw, UriKind.Absolute, out originParsed))
        {
            AddCheck("JavaScript Origin", "error", "Browser origin URL could not be parsed as a valid http(s) origin.");
        }
        else
        {
            var authority = originParsed.GetLeftPart(UriPartial.Authority);
            var isHttps = string.Equals(originParsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
            var isHttp = string.Equals(originParsed.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase);
            var isLocalhost = string.Equals(originParsed.Host, "localhost", StringComparison.OrdinalIgnoreCase)
                || string.Equals(originParsed.Host, "127.0.0.1", StringComparison.Ordinal);
            var isRawIp = System.Net.IPAddress.TryParse(originParsed.Host, out _);

            if (!string.Equals(originRaw, authority, StringComparison.Ordinal) || !string.IsNullOrEmpty(originParsed.Query) || !string.IsNullOrEmpty(originParsed.Fragment))
            {
                AddCheck("JavaScript Origin", "error", $"Origin must be scheme + host (+ optional port) with no path or trailing slash: {authority}");
            }
            else if (isHttps && !isRawIp)
            {
                AddCheck("JavaScript Origin", "ok", $"Valid HTTPS domain origin ({authority}). Ensure this exact URL is listed under Authorized JavaScript origins in Google Cloud Console.");
            }
            else if (isHttp && isLocalhost)
            {
                AddCheck("JavaScript Origin", "ok", $"Localhost HTTP origin ({authority}) is accepted by Google OAuth for local browser testing.");
            }
            else if (isRawIp)
            {
                AddCheck("JavaScript Origin", "warn", $"You are currently browsing via a raw IP address ({authority}). Google Cloud Console rejects raw IP addresses (except localhost) in Web OAuth origins — open Jellyfin via an HTTPS domain for Google Sign-In, or enable Standard Jellyfin Login / LAN Bypass for local IP access.");
            }
            else if (isHttp)
            {
                AddCheck("JavaScript Origin", "warn", $"Current origin uses plain HTTP ({authority}). Google Cloud Console requires HTTPS for non-localhost Web OAuth origins.");
            }
            else
            {
                AddCheck("JavaScript Origin", "error", $"Unsupported URI scheme '{originParsed.Scheme}'.");
            }
        }

        // 3. Validate Authorized Redirect URIs
        var redirects = (request?.RedirectUris ?? new List<string>())
            .Select(u => (u ?? string.Empty).Trim())
            .Where(u => !string.IsNullOrEmpty(u))
            .ToList();
        if (redirects.Count == 0)
        {
            AddCheck("Redirect URIs", "error", "No redirect URIs provided.");
        }
        else
        {
            var badRedirect = redirects.FirstOrDefault(r =>
                !Uri.TryCreate(r, UriKind.Absolute, out var ru)
                || !string.IsNullOrEmpty(ru.Fragment)
                || (originParsed != null && !string.Equals(ru.GetLeftPart(UriPartial.Authority), originParsed.GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase)));

            if (badRedirect != null)
            {
                AddCheck("Redirect URIs", "error", $"Redirect URI \"{badRedirect}\" is malformed, contains a #fragment, or does not match the JavaScript origin.");
            }
            else
            {
                AddCheck("Redirect URIs", "ok", $"{redirects.Count} redirect URI(s) properly formatted and matched to origin.");
            }
        }

        // 4. Validate Approved Google Accounts list
        var rawEmails = request?.ApprovedEmails ?? new List<string>();
        var validEmails = new List<string>();
        var invalidEmails = new List<string>();
        foreach (var entry in rawEmails)
        {
            var e = (entry ?? string.Empty).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(e))
            {
                continue;
            }

            if (EmailRegex.IsMatch(e))
            {
                if (!validEmails.Contains(e, StringComparer.OrdinalIgnoreCase))
                {
                    validEmails.Add(e);
                }
            }
            else
            {
                invalidEmails.Add(entry?.Trim() ?? string.Empty);
            }
        }

        var lockedProfileCount = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Count(p => !string.IsNullOrWhiteSpace(p.GoogleAccountEmail));
        if (invalidEmails.Count > 0)
        {
            AddCheck("Approved Google Accounts", "error", $"Invalid email syntax: {string.Join(", ", invalidEmails.Take(4))}");
        }
        else if (validEmails.Count == 0 && lockedProfileCount == 0)
        {
            AddCheck("Approved Google Accounts", "warn", "Allowlist is empty. Add at least one Gmail / Google Workspace address before enabling Google Sign-In.");
        }
        else
        {
            AddCheck("Approved Google Accounts", "ok", $"{validEmails.Count} approved email(s) valid" + (lockedProfileCount > 0 ? $" (+ {lockedProfileCount} profile-locked email(s))." : "."));
        }

        // 5. Probe outbound HTTPS reachability from Jellyfin Server to Google OAuth
        var sw = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            using var probeResp = await HttpClient.GetAsync("https://accounts.google.com/.well-known/openid-configuration", cts.Token).ConfigureAwait(false);
            sw.Stop();
            if (probeResp.IsSuccessStatusCode)
            {
                AddCheck("Server → Google HTTPS", "ok", $"Jellyfin server reached Google OAuth endpoints in {sw.ElapsedMilliseconds} ms.");
            }
            else
            {
                AddCheck("Server → Google HTTPS", "warn", $"Google discovery endpoint returned HTTP {(int)probeResp.StatusCode} ({sw.ElapsedMilliseconds} ms).");
            }
        }
        catch (Exception ex)
        {
            sw.Stop();
            AddCheck("Server → Google HTTPS", "error", $"Jellyfin server cannot reach accounts.google.com over HTTPS ({ex.GetType().Name}). Check container DNS / outbound firewall rules.");
        }

        var overall = hasError ? "error" : (hasWarn ? "warn" : "ok");
        var summary = overall == "ok"
            ? "All OAuth format & server connectivity checks passed."
            : (overall == "warn"
                ? "Configuration is syntactically valid, with warnings to review below."
                : "One or more OAuth configuration issues must be fixed before Google Sign-In will work.");

        return Ok(new
        {
            status = overall,
            summary,
            checks,
        });
    }

    internal static bool IsJellyfinUserKidsProfile(PluginConfiguration config, Guid userId)
    {
        return (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Any(p => p.IsKids
                && !string.IsNullOrWhiteSpace(p.JellyfinUserId)
                && Guid.TryParse(p.JellyfinUserId, out var linkedUid)
                && linkedUid == userId);
    }

    internal static string ResolveQuickConnectAuthKind(bool isAdmin) =>
        isAdmin ? StreamFlixSessionService.AuthKindJellyfinAdmin : StreamFlixSessionService.AuthKindQuickConnect;

    internal static bool IsProfileUnlockGated(StreamFlixProfileConfig profile) =>
        StreamFlixSessionService.IsConfiguredPin(profile.PinCode) || !string.IsNullOrWhiteSpace(profile.GoogleAccountEmail);

    internal static bool IsPluginCreatedProfileUser(PluginConfiguration config, Guid userId)
    {
        return (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Any(p => p.IsPluginCreatedJellyfinUser
                && !string.IsNullOrWhiteSpace(p.JellyfinUserId)
                && Guid.TryParse(p.JellyfinUserId, out var linkedUid)
                && linkedUid == userId);
    }

    internal static bool CanDirectJellyfinUserApproveTvPair(
        PluginConfiguration config,
        Guid userId,
        bool isUserAdmin,
        bool isUserDisabled,
        bool hasRemoteAccess,
        bool isLocalLan)
    {
        if (isUserDisabled || IsJellyfinUserKidsProfile(config, userId))
        {
            return false;
        }

        if (isUserAdmin)
        {
            return true;
        }

        return config.AllowStandardJellyfinLogin
            && (isLocalLan || hasRemoteAccess)
            && !IsPluginCreatedProfileUser(config, userId);
    }

    internal static string ResolveTrustedTvPairBaseUrl(string serverPublicBaseUrl, string? clientOriginHint)
    {
        var cleanServerBase = (serverPublicBaseUrl ?? string.Empty).Trim().TrimEnd('/');
        if (!string.IsNullOrWhiteSpace(clientOriginHint)
            && Uri.TryCreate(cleanServerBase, UriKind.Absolute, out var serverUri)
            && Uri.TryCreate(clientOriginHint.Trim(), UriKind.Absolute, out var hinted)
            && string.Equals(hinted.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
            && string.Equals(serverUri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && string.Equals(hinted.Authority, serverUri.Authority, StringComparison.OrdinalIgnoreCase)
            && IsSafeHostHeader(hinted.Authority))
        {
            var pathPart = serverUri.AbsolutePath == "/" ? string.Empty : serverUri.AbsolutePath.TrimEnd('/');
            return hinted.GetLeftPart(UriPartial.Authority) + pathPart;
        }

        return cleanServerBase;
    }

    private string BuildExternalServerBaseUrl(string? clientOriginHint)
    {
        return RewriteLoopbackBaseUrlToLanIp(ResolveTrustedTvPairBaseUrl(BuildAbsolutePublicBaseUrl(), clientOriginHint));
    }

    private string BuildTvPairPhoneApprovalHtml(PluginConfiguration config, string displayCode, bool isPending)
    {
        var brand = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var accent = SanitizeHexColor(config.CustomAccentColor);
        var encBrand = System.Net.WebUtility.HtmlEncode(brand);
        var encBrandUpper = System.Net.WebUtility.HtmlEncode(brand.ToUpperInvariant());
        var encCode = System.Net.WebUtility.HtmlEncode(displayCode);
        var remoteIp = HttpContext?.Connection?.RemoteIpAddress;
        var trustedPrefix = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, config.TreatTailscaleAsLocalLan)
            ? Request.Headers["X-Forwarded-Prefix"].FirstOrDefault()
            : null;
        var basePath = StreamFlixStartupFilter.ResolveSubpathPrefix(
            Request.PathBase.Value,
            Request.Path.Value,
            trustedPrefix);
        var approveApi = $"{basePath}/StreamFlix/Auth/TvPair/Approve";
        var webEntry = $"{basePath}/web/index.html";

        var jsCode = JsonSerializer.Serialize(displayCode);
        var jsApproveUrl = JsonSerializer.Serialize(approveApi);
        var jsWebUrl = JsonSerializer.Serialize(webEntry);
        var jsIsPending = isPending ? "true" : "false";

        return $@"<!DOCTYPE html>
<html lang=""en"">
<head>
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width, initial-scale=1"" />
<title>Scan with Phone · {encBrand}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; min-height: 100vh; background: radial-gradient(circle at 50% 0%, rgba(229,9,20,0.18), transparent 55%), #0c0c10;
    color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 20px;
  }}
  .sf-card {{
    width: 100%; max-width: 420px; background: rgba(20,20,26,0.96); border: 1px solid rgba(255,255,255,0.11);
    border-radius: 20px; padding: 30px 26px; text-align: center; box-shadow: 0 28px 80px rgba(0,0,0,0.72);
  }}
  .sf-brand {{ font-weight: 900; font-size: 13px; letter-spacing: 0.2em; color: {accent}; margin-bottom: 14px; }}
  .sf-code {{
    display: inline-block; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 22px; font-weight: 900; letter-spacing: 0.16em; padding: 8px 16px; border-radius: 10px;
    background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.16); color: #fff; margin-bottom: 16px;
  }}
  h1 {{ margin: 0 0 10px; font-size: 23px; font-weight: 800; color: #fff; }}
  p {{ margin: 0 0 22px; font-size: 14.5px; line-height: 1.5; color: rgba(255,255,255,0.74); }}
  p strong {{ color: #fff; }}
  .sf-btn {{
    width: 100%; height: 48px; border-radius: 12px; border: 0; cursor: pointer;
    font: inherit; font-size: 15.5px; font-weight: 800; color: #fff; background: {accent};
    display: inline-flex; align-items: center; justify-content: center; text-decoration: none;
  }}
  .sf-btn:disabled {{ opacity: 0.55; cursor: default; }}
  .sf-ok {{
    width: 56px; height: 56px; border-radius: 16px; margin: 0 auto 16px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(34,197,94,0.18); border: 1px solid rgba(34,197,94,0.45); color: #4ade80;
  }}
  .sf-err {{ margin-top: 12px; font-size: 13px; color: #fca5a5; min-height: 18px; }}
  .hide {{ display: none !important; }}
</style>
</head>
<body>
  <div class=""sf-card"">
    <div class=""sf-brand"">{encBrandUpper}</div>
    <div class=""sf-ok hide"" id=""sf-ok-ico"">
      <svg width=""28"" height=""28"" viewBox=""0 0 24 24"" fill=""none"" stroke=""currentColor"" stroke-width=""2.6"" stroke-linecap=""round"" stroke-linejoin=""round""><path d=""M5 12.5l4.5 4.5L19 7.5""/></svg>
    </div>
    <div class=""sf-code"" id=""sf-code-pill"">{encCode}</div>
    <h1 id=""sf-title"">Sign in this device?</h1>
    <p id=""sf-desc"">Checking your {encBrand} session on this phone…</p>
    <button type=""button"" class=""sf-btn"" id=""sf-act-btn"">Unlock Device Now</button>
    <div class=""sf-err"" id=""sf-err""></div>
  </div>
<script>
(function() {{
  var code = {jsCode};
  var approveUrl = {jsApproveUrl};
  var webUrl = {jsWebUrl};
  var isPending = {jsIsPending};
  var titleEl = document.getElementById('sf-title');
  var descEl = document.getElementById('sf-desc');
  var btnEl = document.getElementById('sf-act-btn');
  var errEl = document.getElementById('sf-err');
  var okIco = document.getElementById('sf-ok-ico');
  var codePill = document.getElementById('sf-code-pill');

  if (!isPending) {{
    titleEl.textContent = 'QR code expired';
    descEl.textContent = 'This pairing code has expired or was already used. Scan the fresh QR code shown on screen.';
    btnEl.classList.add('hide');
    return;
  }}

  var sess = null;
  var activeProf = null;
  var jfToken = '';
  var jfUserLabel = '';
  try {{
    var raw = localStorage.getItem('streamflix_session_v7');
    if (raw) sess = JSON.parse(raw);
  }} catch (e) {{}}
  try {{
    var rawTabProf = sessionStorage.getItem('streamflix_tab_profile_v1') || localStorage.getItem('streamflix_active_profile_v64');
    if (rawTabProf) activeProf = JSON.parse(rawTabProf);
    if (activeProf && activeProf.accessToken) jfToken = String(activeProf.accessToken);
  }} catch (eProf) {{}}
  try {{
    var rawCreds = localStorage.getItem('jellyfin_credentials');
    if (rawCreds) {{
      var parsedCreds = JSON.parse(rawCreds);
      var srv = parsedCreds && parsedCreds.Servers && parsedCreds.Servers[0];
      if (srv && srv.AccessToken && !jfToken) jfToken = String(srv.AccessToken);
    }}
  }} catch (eJf) {{}}

  var isGuestToken = Boolean(sess && sess.authKind === 'guest_pass');
  if (isGuestToken) {{
    titleEl.textContent = 'Household Account Required';
    descEl.textContent = 'Temporary Guest Passes cannot sign in new devices. Open StreamFlix and sign in with a household account instead.';
    btnEl.classList.add('hide');
    return;
  }}
  if (activeProf && activeProf.isKids) {{
    titleEl.textContent = 'Kids Mode Active';
    descEl.textContent = 'Exit Kids mode on this phone first before signing in another device.';
    btnEl.classList.add('hide');
    return;
  }}
  var hasSessionToken = Boolean(sess && sess.token && (!sess.expiresAt || Date.parse(sess.expiresAt) > Date.now()));
  var hasToken = Boolean(hasSessionToken || jfToken);
  if (!hasToken) {{
    descEl.textContent = 'Sign in on your phone first — your screen (' + code + ') will unlock automatically right after.';
    btnEl.textContent = 'Continue to Sign In';
    btnEl.addEventListener('click', function() {{
      var pendingPayload = JSON.stringify({{ code: code, savedAt: Date.now() }});
      try {{ sessionStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload); }} catch (e1) {{}}
      try {{ localStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload); }} catch (e2) {{}}
      window.location.assign(webUrl + '?tvpair=' + encodeURIComponent(code) + '#/home');
    }});
    return;
  }}

  if (activeProf && activeProf.jellyfinUsername) jfUserLabel = String(activeProf.jellyfinUsername);
  var who = (hasSessionToken && (sess.email || sess.username || sess.name)) || jfUserLabel || (activeProf && activeProf.name) || 'your account';
  var safeWho = String(who).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/""/g, '&quot;');
  descEl.innerHTML = 'Approve signing in this device as <strong>' + safeWho + '</strong>.';
  btnEl.textContent = 'Unlock Device Now';
  btnEl.addEventListener('click', function() {{
    btnEl.disabled = true;
    btnEl.textContent = 'Unlocking…';
    errEl.textContent = '';
    var reqHeaders = {{ 'Content-Type': 'application/json' }};
    if (hasSessionToken && sess.token) reqHeaders['X-StreamFlix-Session'] = sess.token;
    if (jfToken) reqHeaders['X-Emby-Token'] = jfToken;
    fetch(approveUrl, {{
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({{ code: code }})
    }})
    .then(function(r) {{
      return r.text().then(function(txt) {{
        var d = null;
        try {{ d = txt ? JSON.parse(txt) : null; }} catch (eJson) {{}}
        return {{ ok: r.ok, data: d }};
      }});
    }})
    .then(function(res) {{
      if (res.ok && res.data && res.data.ok) {{
        okIco.classList.remove('hide');
        codePill.classList.add('hide');
        titleEl.textContent = 'Device Unlocked!';
        descEl.textContent = 'Your screen is now signed in — pick who is watching.';
        btnEl.classList.add('hide');
        return;
      }}
      if (res.data && res.data.code === 'auth_required') {{
        var pendingPayload2 = JSON.stringify({{ code: code, savedAt: Date.now() }});
        try {{ localStorage.removeItem('streamflix_session_v7'); }} catch (eR) {{}}
        try {{ sessionStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload2); }} catch (eS1) {{}}
        try {{ localStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload2); }} catch (eS2) {{}}
        window.location.assign(webUrl + '?tvpair=' + encodeURIComponent(code) + '#/home');
        return;
      }}
      btnEl.disabled = false;
      btnEl.textContent = 'Unlock Device Now';
      errEl.textContent = (res.data && res.data.message) || 'Could not approve device sign-in.';
    }})
    .catch(function() {{
      btnEl.disabled = false;
      btnEl.textContent = 'Unlock Device Now';
      errEl.textContent = 'Network error — check your connection and try again.';
    }});
  }});
}})();
</script>
</body>
</html>";
    }

    private static bool IsSafeHostHeader(string raw)
    {
        if (raw.Length == 0 || raw.Length > 255)
        {
            return false;
        }

        foreach (var ch in raw)
        {
            if (!(char.IsLetterOrDigit(ch) || ch is '.' or '-' or ':' or '[' or ']'))
            {
                return false;
            }
        }

        return true;
    }
}
