using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Mime;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.QuickConnect;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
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
        Response.Headers["Vary"] = "X-Forwarded-Prefix";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        var config = Config;
        var remoteIp = HttpContext?.Connection?.RemoteIpAddress;
        var forwardedPrefix = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, config.TreatTailscaleAsLocalLan)
            ? Request.Headers["X-Forwarded-Prefix"].ToString()
            : string.Empty;
        var subpathPrefix = StreamFlixStartupFilter.ResolveSubpathPrefix(
            Request.PathBase.Value,
            Request.Path.Value,
            forwardedPrefix);
        var ver = Plugin.VersionString;
        var js = BuildBootGuardJavaScript(ver, subpathPrefix);
        return Content(js, "application/javascript; charset=utf-8");
    }

    private ActionResult<object> BuildLoginLockedResult(TimeSpan retryAfter, Func<int, string> messageFactory)
    {
        var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
        Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
        return StatusCode(429, new
        {
            verified = false,
            code = "login_locked",
            errorCode = StreamFlixErrorCodes.LoginRateLimited,
            retryAfterSeconds = secs,
            message = messageFactory(secs),
        });
    }

    [HttpPost("Auth/AdminRecoveryLogin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> AdminRecoveryLogin([FromBody] PasswordLoginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var isUnconfiguredGate = IsGateUnconfigured(config);
        var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
        if (config.AdminFallbackLanOnly && !isUnconfiguredGate && !isLocalLan)
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "lan_only",
                errorCode = StreamFlixErrorCodes.RemoteAccessDisabled,
                message = "Admin Recovery Sign-In is restricted to local network (LAN) connections.",
            });
        }

        var lockKey = "adm|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (StreamFlixSessionService.IsLoginLockedOut(lockKey, out var retryAfter))
        {
            return BuildLoginLockedResult(retryAfter, secs => $"Too many failed recovery sign-in attempts. Please wait {secs} seconds.");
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

        var targetLockKey = "adm_target|" + username.ToLowerInvariant();
        if (StreamFlixSessionService.IsLoginLockedOut(targetLockKey, out var targetRetryAfter))
        {
            return BuildLoginLockedResult(targetRetryAfter, secs => $"Too many failed recovery sign-in attempts. Please wait {secs} seconds.");
        }

        var remoteIp = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan);
        var user = await StreamFlixStartupTask.AuthenticateUserCompatAsync(
            _userManager,
            username,
            request.Password,
            remoteIp,
            _logger).ConfigureAwait(false);

        if (user == null || StreamFlixStartupTask.IsUserDisabledCompat(user) || !StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            StreamFlixSessionService.RegisterLoginFailure(lockKey);
            StreamFlixSessionService.RegisterLoginFailure(targetLockKey);
            LogFail2BanAuthDenied(user?.Username ?? username, config);
            if (user != null)
            {
                _logger.LogWarning("StreamFlix: denied Emergency Admin Recovery sign-in for non-administrator or disabled user '{Username}'.", StreamFlixSessionService.SanitizeForLog(user.Username));
            }

            return StatusCode(401, new
            {
                verified = false,
                code = "invalid_credentials",
                errorCode = StreamFlixErrorCodes.InvalidCredentials,
                message = "Invalid Administrator username or password.",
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

        _logger.LogInformation("StreamFlix: Administrator '{Username}' authenticated via Emergency Recovery Sign-In.", StreamFlixSessionService.SanitizeForLog(user.Username));
        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            "Administrator Recovery Sign-In",
            $"Administrator \"{StreamFlixWebhookService.SafeActorLabel(user.Username, "Administrator")}\" signed in via Emergency Recovery.",
            _logger);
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

    private static string BuildBootGuardJavaScript(string version, string? subpathPrefix = null)
    {
        var safeVer = (version ?? "1.0.0").Replace("'", string.Empty, StringComparison.Ordinal);
        var safeBaseJson = JsonSerializer.Serialize(Plugin.NormalizeSubpathPrefix(subpathPrefix));
        return $@"(function(){{
  'use strict';
  var VER = '{safeVer}';
  var SERVER_BASE = {safeBaseJson};
  try {{
    window.__SF_BASE_PREFIX__ = SERVER_BASE;
    if (document.documentElement) document.documentElement.setAttribute('data-sf-watchdog', '1');
  }} catch(eB){{}}
  function detectBase(){{
    try {{
      if (SERVER_BASE) return SERVER_BASE;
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
  function isSmartTvBoot(){{
    try {{
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      return /\b(Web0S|WebOS|NetCast|SMART-TV|SmartTV|Tizen|HbbTV|BRAVIA|AFT[A-Z0-9]*|FireTV|Android\s*TV|GoogleTV|AppleTV|Roku|Viera|Xbox|PlayStation|SHIELD)\b/i.test(ua)
        || typeof window.webOS !== 'undefined'
        || typeof window.webOSSystem !== 'undefined'
        || typeof window.PalmSystem !== 'undefined'
        || typeof window.tizen !== 'undefined';
    }} catch(eTv){{ return false; }}
  }}
  function unlockAdminRecoveryDom(disableStyles){{
    try {{
      if (document.documentElement) document.documentElement.setAttribute('data-sf-admin-recovery', '1');
      var c = document.getElementById('sf-boot-curtain');
      if (c && c.parentNode) c.parentNode.removeChild(c);
      if (disableStyles) {{
        var links = document.querySelectorAll('link[href*=""/StreamFlix/ClientStyles""]');
        for (var li = 0; li < links.length; li++) {{ links[li].disabled = true; }}
      }}
    }} catch(e){{}}
  }}
  function readStoredJson(storeName, key){{
    try {{
      var raw = window[storeName].getItem(key);
      return raw ? JSON.parse(raw) : null;
    }} catch(eJ){{ return null; }}
  }}
  function isRestrictedSession(){{
    var active = readStoredJson('localStorage', 'streamflix_active_profile_v64');
    var tab = readStoredJson('sessionStorage', 'streamflix_tab_profile_v1');
    var sess = readStoredJson('localStorage', 'streamflix_session_v7');
    var dev = '';
    try {{ dev = String(window.localStorage.getItem('_deviceId2') || ''); }} catch(eD){{}}
    return Boolean((active && active.isKids) || (tab && tab.isKids) || (sess && sess.authKind === 'guest_pass') || dev.indexOf('streamflix-guest-') === 0);
  }}
  function clearNativeSession(){{
    try {{ sessionStorage.removeItem('sf_native_ui_session'); }} catch(eC){{}}
  }}
  function resolveHttpOrigin(){{
    var loc = window.location;
    if (loc && loc.origin && loc.origin !== 'null') return loc.origin;
    return (loc && loc.host && /^https?:$/i.test(loc.protocol || '')) ? (loc.protocol + '//' + loc.host) : '';
  }}
  var explicitRecovery = false;
  var nativeFallback = false;
  try {{
    var qs = String((window.location && window.location.search) || '') + '&' + String((window.location && window.location.hash) || '');
    explicitRecovery = /[?&#]sf_admin_recovery=1(?:[&#]|$)/i.test(qs);
    nativeFallback = /[?&#]sf_native=1(?:[&#]|$)/i.test(qs);
    if (isRestrictedSession()) {{
      clearNativeSession();
    }} else if (!explicitRecovery && (nativeFallback || sessionStorage.getItem('sf_native_ui_session') === '1')) {{
      if (nativeFallback) {{
        try {{ sessionStorage.setItem('sf_native_ui_session', '1'); }} catch(eNf){{}}
      }}
      unlockAdminRecoveryDom(true);
      return;
    }}
    if (sessionStorage.getItem('sf_admin_recovery_unlocked') === '1' && (isAdminHash() || explicitRecovery)) {{
      unlockAdminRecoveryDom(false);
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
    if (explicitRecovery) {{
      c.setAttribute('data-sf-explicit-recovery', '1');
    }}
    c.style.pointerEvents = 'auto';
    c.style.opacity = '1';
    var base = detectBase();
    var code = reasonCode || 'SF-BOOT-001';
    var allowNative = !isRestrictedSession();
    if (!allowNative) clearNativeSession();
    var btnGap = 'margin:0 8px 8px 0;';
    var docsHref = 'https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Error-Codes#' + String(code).toLowerCase();
    c.innerHTML = ''
      + '<div style=""width:100%;max-width:460px;margin:20px;background:#14151b;border:1px solid rgba(255,255,255,.15);border-radius:16px;padding:24px 26px;box-shadow:0 24px 64px rgba(0,0,0,.78);color:#f5f5f7;box-sizing:border-box;"">'
      + '  <div style=""display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;"">'
      + '    <span style=""background:#E50914;color:#fff;font-weight:900;font-size:12px;letter-spacing:1.8px;padding:4px 9px;border-radius:6px;"">STREAMFLIX</span>'
      + '    <a href=""' + docsHref + '"" target=""_blank"" rel=""noopener noreferrer"" style=""margin-left:8px;font-family:monospace;font-size:12px;background:rgba(229,9,20,.18);color:#fca5a5;border:1px solid rgba(229,9,20,.4);padding:2px 8px;border-radius:999px;text-decoration:none;"" title=""View error code on GitHub"">' + code + ' &#8599;</a>'
      + '  </div>'
      + '  <h2 style=""margin:0 0 8px;font-size:19px;font-weight:800;"">StreamFlix Recovery &amp; Boot Watchdog</h2>'
      + '  <p style=""margin:0 0 14px;font-size:13px;line-height:1.5;color:rgba(245,245,247,.74);"">'
      + (explicitRecovery
          ? 'Authenticate with a Jellyfin <strong>Administrator</strong> account to jump directly into Server Dashboard &amp; StreamFlix System Diagnostics.'
          : 'StreamFlix took too long to finish initializing on this client. Try <strong>Reload StreamFlix</strong>, ' + (allowNative ? 'switch to the <strong>Native Jellyfin UI</strong> for this session, ' : '') + 'or sign in as an Administrator.')
      + '  </p>'
      + '  <div style=""display:flex;flex-wrap:wrap;margin:0 -8px 6px 0;"">'
      + '    <button id=""sf-dm-reload"" type=""button"" style=""' + btnGap + 'flex:1;min-width:130px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.24);color:#fff;font-weight:700;font-size:13px;padding:9px 12px;border-radius:9px;cursor:pointer;"">Reload StreamFlix</button>'
      + (allowNative ? '    <button id=""sf-dm-native"" type=""button"" style=""' + btnGap + 'flex:1;min-width:140px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.22);color:#fff;font-weight:700;font-size:13px;padding:9px 12px;border-radius:9px;cursor:pointer;"">Use Native Jellyfin UI</button>' : '')
      + '    <a href=""' + docsHref + '"" target=""_blank"" rel=""noopener noreferrer"" style=""' + btnGap + 'display:inline-flex;align-items:center;justify-content:center;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.18);color:#fff;font-weight:600;font-size:12.5px;padding:9px 12px;border-radius:9px;text-decoration:none;"">Error Guide &#8599;</a>'
      + '  </div>'
      + '  <form id=""sf-deadman-form"" style=""display:flex;flex-direction:column;border-top:1px solid rgba(255,255,255,.1);padding-top:12px;"">'
      + '    <input id=""sf-dm-user"" type=""text"" autocomplete=""username"" placeholder=""Jellyfin Admin Username"" required style=""margin-bottom:10px;background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.18);color:#fff;border-radius:9px;padding:10px 12px;font-size:14px;"" />'
      + '    <input id=""sf-dm-pass"" type=""password"" autocomplete=""current-password"" placeholder=""Administrator Password"" required style=""margin-bottom:10px;background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.18);color:#fff;border-radius:9px;padding:10px 12px;font-size:14px;"" />'
      + '    <div id=""sf-dm-msg"" role=""alert"" style=""min-height:18px;margin-bottom:10px;font-size:12.5px;color:#fca5a5;""></div>'
      + '    <div style=""display:flex;flex-wrap:wrap;margin:2px -8px 0 0;"">'
      + '      <button id=""sf-dm-submit"" type=""submit"" style=""' + btnGap + 'flex:1;min-width:150px;background:#E50914;border:none;color:#fff;font-weight:700;font-size:13.5px;padding:10px 14px;border-radius:9px;cursor:pointer;"">Admin Sign-In → Dashboard</button>'
      + '      <button id=""sf-dm-copy"" type=""button"" style=""' + btnGap + 'background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);color:#fff;font-weight:600;font-size:12.5px;padding:10px 12px;border-radius:9px;cursor:pointer;"">Copy Report</button>'
      + '    </div>'
      + '  </form>'
      + '</div>';

    var form = document.getElementById('sf-deadman-form');
    var msgEl = document.getElementById('sf-dm-msg');
    var submitBtn = document.getElementById('sf-dm-submit');
    var copyBtn = document.getElementById('sf-dm-copy');
    var reloadBtn = document.getElementById('sf-dm-reload');
    var nativeBtn = document.getElementById('sf-dm-native');
    if (nativeBtn) {{
      nativeBtn.addEventListener('click', function(){{
        if (isRestrictedSession()) {{ clearNativeSession(); return; }}
        try {{ sessionStorage.setItem('sf_native_ui_session', '1'); }} catch(eNs){{}}
        unlockAdminRecoveryDom(true);
      }});
    }}
    if (reloadBtn) {{
      try {{ reloadBtn.focus(); }} catch(eF){{}}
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
            var srvAddr = resolveHttpOrigin() + base;
            var creds = {{ Servers: [{{ Id: d.serverId, Name: d.serverName || 'Jellyfin', ManualAddress: srvAddr, LocalAddress: srvAddr, UserId: d.userId, AccessToken: d.jellyfinAccessToken, DateLastAccessed: Date.now() }}] }};
            localStorage.setItem('jellyfin_credentials', JSON.stringify(creds));
            localStorage.setItem('streamflix_admin_auth_v1', JSON.stringify({{ userId: d.userId, userName: d.username, accessToken: d.jellyfinAccessToken, serverId: d.serverId, user: d.user || {{ Id: d.userId, Name: d.username, Policy: {{ IsAdministrator: true }} }} }}));
            localStorage.setItem('streamflix_session_v7', JSON.stringify({{ token: d.sessionToken, authKind: d.authKind || 'jellyfin_admin', username: d.username, userId: d.userId, name: d.username, isAdmin: true, expiresAt: d.expiresAt }}));
            sessionStorage.setItem('sf_admin_recovery_unlocked', '1');
          }} catch(eSt){{}}
          clearNativeSession();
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
    }}, isSmartTvBoot() ? 12000 : 6500);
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
            return BuildLoginLockedResult(retryAfter, secs => $"Too many Google sign-in attempts. Please wait {secs} seconds.");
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

            StreamFlixWebhookService.DispatchEventBackground(
                config,
                StreamFlixWebhookService.EventDeviceLogin,
                "New Device Sign-In",
                $"Account \"{StreamFlixWebhookService.SafeActorLabel(email, "Google Account")}\" signed in via Google.",
                _logger);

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
            return BuildLoginLockedResult(retryAfter, secs => $"Too many failed sign-in attempts. Try again in {Math.Max(1, (secs + 59) / 60)} min.");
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

        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            "New Device Sign-In",
            $"Account \"{StreamFlixWebhookService.SafeActorLabel(user.Username, "User")}\" signed in via Jellyfin password.",
            _logger);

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
            sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(adminAuth),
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

        var config = Config;
        if (!config.AllowTvQuickConnect)
        {
            return Ok(new { enabled = false, code = "quickconnect_disabled", message = "TV Quick Connect is disabled in StreamFlix settings." });
        }

        var qc = GetQuickConnectService();
        if (qc == null || !qc.IsEnabled)
        {
            return Ok(new { enabled = false, code = "quickconnect_disabled", message = "Quick Connect is disabled on this Jellyfin server." });
        }

        try
        {
            AuthorizationInfo? authInfo = null;
            try
            {
                authInfo = await _authContext.GetAuthorizationInfo(HttpContext).ConfigureAwait(false);
            }
            catch
            {
                authInfo = null;
            }

            authInfo ??= new AuthorizationInfo();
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

        var config = Config;
        if (!config.AllowTvQuickConnect)
        {
            return StatusCode(403, new { status = "disabled", verified = false, code = "quickconnect_disabled", message = "TV Quick Connect is disabled in StreamFlix settings." });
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

            StreamFlixWebhookService.DispatchEventBackground(
                config,
                StreamFlixWebhookService.EventDeviceLogin,
                "New TV Sign-In",
                $"Account \"{StreamFlixWebhookService.SafeActorLabel(user.Username, "User")}\" signed in a TV via Quick Connect.",
                _logger);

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
                sessionInfo = shareToken ? JellyfinCompat.GetAuthenticationSessionInfoCompat(authRes) : null,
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
            return BuildLoginLockedResult(retryAfter, secs => $"Too many failed sign-in attempts. Try again in {Math.Max(1, (secs + 59) / 60)} min.");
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

        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            "Administrator Sign-In",
            $"Administrator \"{StreamFlixWebhookService.SafeActorLabel(user.Username, "Administrator")}\" signed in on a device.",
            _logger);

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
            sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(adminAuth),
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
            sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(authRes),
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
        return (config.Profiles?.ToArray() ?? Array.Empty<StreamFlixProfileConfig>())
            .Any(p => p != null
                && p.IsKids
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
}
