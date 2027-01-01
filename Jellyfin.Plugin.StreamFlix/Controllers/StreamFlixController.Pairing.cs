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
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.QuickConnect;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// Desktop SSO Relay & TV QR Pairing Endpoints
public partial class StreamFlixController
{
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

        var scopedUid = ResolveScopedJellyfinUserId(caller);
        if (scopedUid != Guid.Empty && IsJellyfinUserKidsProfile(config, scopedUid))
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
        using var attempt = StreamFlixSessionService.TryReserveLoginAttempt(lockKey, null, out var retryAfter);
        if (!attempt.Allowed)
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
            else if (StreamFlixSessionService.IsPasskeyAuthKind(authKind))
            {
                var isPasskeyAdmin = string.Equals(authKind, StreamFlixSessionService.AuthKindPasskeyAdmin, StringComparison.Ordinal);
                minted = StreamFlixSessionService.IssuePasskeySession(
                    config,
                    isPasskeyAdmin,
                    src.JellyfinUserId ?? string.Empty,
                    src.Username ?? "User",
                    src.LockedProfileId ?? string.Empty,
                    src.PasskeyCredentialId,
                    out tvSessionToken);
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
            || string.Equals(minted.AuthKind, StreamFlixSessionService.AuthKindPasskeyAdmin, StringComparison.Ordinal)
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
            attempt.RecordFailure();
            return StatusCode(404, new { ok = false, code = "code_expired", message = "That TV QR code has expired or was already used. Scan the new code shown on your TV." });
        }

        attempt.RecordSuccess();
        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            "New TV Paired",
            $"A Smart TV session was paired via QR code ({minted.AuthKind}).",
            _logger);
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

  function tryCloseQrTab() {{
    try {{ window.close(); }} catch (e1) {{}}
    try {{
      var selfWin = window.open('', '_self');
      if (selfWin) selfWin.close();
    }} catch (e2) {{}}
    try {{ window.close(); }} catch (e3) {{}}
  }}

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
      window.location.replace(webUrl + '?tvpair=' + encodeURIComponent(code) + '#/home');
    }});
    return;
  }}

  if (activeProf && activeProf.jellyfinUsername) jfUserLabel = String(activeProf.jellyfinUsername);
  var who = (hasSessionToken && (sess.email || sess.username || sess.name)) || jfUserLabel || (activeProf && activeProf.name) || 'your account';
  var safeWho = String(who).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/""/g, '&quot;');
  descEl.innerHTML = 'Approve signing in this device as <strong>' + safeWho + '</strong>.';
  var approved = false;
  btnEl.textContent = 'Unlock Device Now';
  btnEl.addEventListener('click', function() {{
    if (approved) {{
      tryCloseQrTab();
      return;
    }}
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
        approved = true;
        okIco.classList.remove('hide');
        codePill.classList.add('hide');
        titleEl.textContent = 'Device Unlocked!';
        descEl.textContent = 'Your screen is now signed in — closing this tab…';
        btnEl.classList.add('hide');
        tryCloseQrTab();
        setTimeout(tryCloseQrTab, 180);
        setTimeout(tryCloseQrTab, 650);
        setTimeout(function() {{
          if (!window.closed) {{
            descEl.textContent = 'Your screen is now signed in — pick who is watching. You can close this tab.';
            btnEl.disabled = false;
            btnEl.textContent = 'Close Tab';
            btnEl.classList.remove('hide');
          }}
        }}, 900);
        return;
      }}
      if (res.data && res.data.code === 'auth_required') {{
        var pendingPayload2 = JSON.stringify({{ code: code, savedAt: Date.now() }});
        try {{ localStorage.removeItem('streamflix_session_v7'); }} catch (eR) {{}}
        try {{ sessionStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload2); }} catch (eS1) {{}}
        try {{ localStorage.setItem('streamflix_pending_tv_pair_v1', pendingPayload2); }} catch (eS2) {{}}
        window.location.replace(webUrl + '?tvpair=' + encodeURIComponent(code) + '#/home');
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

        string hostPart;
        string? portPart = null;
        if (raw.StartsWith('['))
        {
            var closeIdx = raw.IndexOf(']');
            if (closeIdx <= 1)
            {
                return false;
            }

            hostPart = raw.Substring(1, closeIdx - 1);
            if (closeIdx + 1 < raw.Length)
            {
                if (raw[closeIdx + 1] != ':')
                {
                    return false;
                }

                portPart = raw.Substring(closeIdx + 2);
            }
        }
        else
        {
            var firstColon = raw.IndexOf(':');
            if (firstColon >= 0)
            {
                if (raw.IndexOf(':', firstColon + 1) >= 0)
                {
                    return false;
                }

                hostPart = raw.Substring(0, firstColon);
                portPart = raw.Substring(firstColon + 1);
            }
            else
            {
                hostPart = raw;
            }
        }

        if (string.IsNullOrEmpty(hostPart) || Uri.CheckHostName(hostPart) == UriHostNameType.Unknown)
        {
            return false;
        }

        if (portPart != null && (!int.TryParse(portPart, NumberStyles.None, CultureInfo.InvariantCulture, out var port) || port < 1 || port > 65535))
        {
            return false;
        }

        return true;
    }
}
