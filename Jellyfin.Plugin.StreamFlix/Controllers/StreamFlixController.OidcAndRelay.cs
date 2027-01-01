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
    [HttpPost("Oidc/Begin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginOidcSignIn([FromBody] BeginOidcRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var safeWebBase = ResolveSafeRelativeWebPath(request?.ReturnWebBase);

        if (!StreamFlixOidcService.IsConfigured(config))
        {
            return BadRequest(new
            {
                code = "oidc_disabled",
                message = "OpenID Connect sign-in is not enabled on this server.",
            });
        }

        var oidcRateKey = "oidc_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(oidcRateKey, 20, TimeSpan.FromMinutes(5), out var oidcRetry))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(oidcRetry.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { code = "login_locked", retryAfterSeconds = secs, message = "Too many sign-in attempts. Please wait a moment." });
        }

        try
        {
            var (authUrl, stateId, pollSecret) = await PrepareOidcAuthorizationSessionAsync(
                config,
                safeWebBase,
                request?.LoginHint,
                request?.PendingProfileId,
                request?.DesktopRelay == true).ConfigureAwait(false);
            return Ok(new
            {
                authorizeUrl = authUrl,
                stateId,
                pollSecret,
            });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: failed to prepare OIDC authorization redirect.");
            return StatusCode(502, new
            {
                code = "oidc_begin_failed",
                message = "Could not reach the OpenID Connect provider. Check your OIDC Issuer URL in StreamFlix settings.",
            });
        }
    }

    [HttpGet("Oidc/Start")]
    [AllowAnonymous]
    public async Task<ActionResult> StartOidcSignIn(
        [FromQuery] string? returnWebBase = null,
        [FromQuery] string? pendingProfileId = null,
        [FromQuery] string? loginHint = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var safeWebBase = ResolveSafeRelativeWebPath(returnWebBase);

        if (!StreamFlixOidcService.IsConfigured(config))
        {
            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: "OpenID Connect sign-in is not enabled on this server."));
        }

        var rateKey = "oidc_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out _))
        {
            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: "Too many sign-in attempts. Please wait a few minutes and try again."));
        }

        try
        {
            var (authUrl, _, _) = await PrepareOidcAuthorizationSessionAsync(
                config,
                safeWebBase,
                loginHint,
                pendingProfileId).ConfigureAwait(false);
            return Redirect(authUrl);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: failed to initiate OIDC authorization redirect.");
            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: "Could not start OpenID Connect sign-in. Please try again later."));
        }
    }

    private async Task<(string AuthUrl, string StateId, string PollSecret)> PrepareOidcAuthorizationSessionAsync(
        PluginConfiguration config,
        string safeWebBase,
        string? loginHint,
        string? pendingProfileId,
        bool desktopRelay = false)
    {
        var callbackUri = BuildAbsoluteOidcCallbackUri();
        var (authUrl, stateId, signedStateCookie, pollSecret) = await StreamFlixOidcService.CreateAuthorizationRedirectAsync(
            config,
            callbackUri,
            safeWebBase,
            loginHint,
            pendingProfileId,
            HttpContext.RequestAborted,
            desktopRelay).ConfigureAwait(false);

        var stateCookieName = StreamFlixOidcService.GetStateCookieName(stateId);

        // Retire the legacy single-slot state cookie and keep at most 2 concurrent per-tab state cookies
        if (!string.Equals(stateCookieName, StreamFlixOidcService.StateCookieName, StringComparison.Ordinal)
            && HasAnyHandoffCookie(StreamFlixOidcService.StateCookieName))
        {
            DeleteHandoffCookie(StreamFlixOidcService.StateCookieName, "/StreamFlix/Oidc");
        }

        var existingScopedStateCookies = Request.Cookies.Keys
            .Select(StripHostCookiePrefix)
            .Where(k => k.StartsWith(StreamFlixOidcService.StateCookiePrefix, StringComparison.Ordinal)
                && !string.Equals(k, stateCookieName, StringComparison.Ordinal))
            .Distinct(StringComparer.Ordinal)
            .ToList();
        if (existingScopedStateCookies.Count >= 2)
        {
            foreach (var oldKey in existingScopedStateCookies.Take(existingScopedStateCookies.Count - 1))
            {
                DeleteHandoffCookie(oldKey, "/StreamFlix/Oidc");
            }
        }

        AppendHandoffCookie(stateCookieName, signedStateCookie, "/StreamFlix/Oidc", TimeSpan.FromMinutes(10));

        return (authUrl, stateId, pollSecret);
    }

    [HttpGet("Oidc/Callback")]
    [AllowAnonymous]
    public async Task<ActionResult> CompleteOidcCallback(
        [FromQuery] string? code = null,
        [FromQuery] string? state = null,
        [FromQuery] string? error = null,
        [FromQuery(Name = "error_description")] string? errorDescription = null)
    {
        SetStrictAuthHtmlHeaders();
        var config = Config;
        var scopedCookieName = StreamFlixOidcService.GetStateCookieName(state);
        var isLegacyStateName = string.Equals(scopedCookieName, StreamFlixOidcService.StateCookieName, StringComparison.Ordinal);
        var rawStateCookie = ReadHandoffCookie(scopedCookieName);
        if (string.IsNullOrEmpty(rawStateCookie) && !isLegacyStateName)
        {
            rawStateCookie = ReadHandoffCookie(StreamFlixOidcService.StateCookieName);
        }

        DeleteHandoffCookie(scopedCookieName, "/StreamFlix/Oidc");
        if (!isLegacyStateName && HasAnyHandoffCookie(StreamFlixOidcService.StateCookieName))
        {
            DeleteHandoffCookie(StreamFlixOidcService.StateCookieName, "/StreamFlix/Oidc");
        }

        var statePayload = StreamFlixSessionService.VerifyShortLivedPayload<StreamFlixOidcService.OidcStatePayload>(
            config,
            StreamFlixOidcService.StateTokenPurpose,
            rawStateCookie);
        var verifiedStateCookie = statePayload != null;
        if (verifiedStateCookie)
        {
            StreamFlixOidcService.MarkPendingStateConsumed(statePayload!.StateId);
        }
        else
        {
            // Mobile WebView / external browser fallback: recover pending PKCE state keyed by cryptographic stateId,
            // while requiring cryptographic pollSecret proof at /Oidc/Complete (never minting a browser handoff cookie without state cookie proof).
            statePayload = StreamFlixOidcService.TryConsumePendingState(state);
        }

        var safeWebBase = ResolveSafeRelativeWebPath(statePayload?.ReturnWebBase);

        if (!StreamFlixOidcService.IsConfigured(config))
        {
            StreamFlixOidcService.StoreCompletedFlow(state, null, "OpenID Connect sign-in is disabled on this server.");
            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: "OpenID Connect sign-in is disabled on this server."));
        }

        if (statePayload == null)
        {
            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: "Sign-in session expired or cookies were blocked. Please try signing in again."));
        }

        if (!string.IsNullOrWhiteSpace(error))
        {
            var rawDesc = !string.IsNullOrWhiteSpace(errorDescription)
                ? new string(errorDescription.Trim().Where(c => !char.IsControl(c)).ToArray())
                : string.Empty;
            var rawErr = new string(error.Trim().Where(c => !char.IsControl(c)).ToArray());
            var friendly = string.Equals(rawErr, "access_denied", StringComparison.OrdinalIgnoreCase)
                ? "Sign-in was canceled."
                : (!string.IsNullOrWhiteSpace(rawDesc) ? rawDesc : $"Identity provider returned error: {rawErr}");
            if (friendly.Length > 220)
            {
                friendly = friendly.Substring(0, 220);
            }

            StreamFlixOidcService.StoreCompletedFlow(statePayload.StateId, null, friendly);
            if (statePayload.DesktopRelay)
            {
                return Content(BuildDesktopRelayPopupCompleteHtml(config, string.Empty, statePayload.StateId, friendly), "text/html; charset=utf-8");
            }

            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: friendly, stateId: statePayload.StateId));
        }

        try
        {
            var identity = await StreamFlixOidcService.CompleteCallbackAsync(
                config,
                code ?? string.Empty,
                state ?? string.Empty,
                statePayload,
                HttpContext.RequestAborted).ConfigureAwait(false);

            var verifiedEmail = identity.EmailVerified && !string.IsNullOrWhiteSpace(identity.Email)
                ? identity.Email.Trim().ToLowerInvariant()
                : null;

            if (!StreamFlixSessionService.IsOidcUserApproved(config, verifiedEmail, identity.Username, identity.Subject))
            {
                var who = !string.IsNullOrWhiteSpace(identity.Email)
                    ? identity.Email
                    : (!string.IsNullOrWhiteSpace(identity.Username) ? identity.Username : identity.Subject);
                LogFail2BanAuthDenied(who, config);
                var denyMsg = $"{who} isn't on the approved OIDC allowlist for this StreamFlix server. Ask the owner to add it in Dashboard → Plugins → StreamFlix.";
                StreamFlixOidcService.StoreCompletedFlow(statePayload.StateId, null, denyMsg);
                if (statePayload.DesktopRelay)
                {
                    return Content(BuildDesktopRelayPopupCompleteHtml(config, string.Empty, statePayload.StateId, denyMsg), "text/html; charset=utf-8");
                }

                return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: denyMsg, stateId: statePayload.StateId));
            }

            // Optional auto-provisioning on first OIDC sign-in: create a dedicated Jellyfin user
            // (and optionally a locked StreamFlix profile) for identities with no existing match.
            // When the allowlist is required, unknown identities were already rejected above.
            var autoProfileId = string.Empty;
            if (config.OidcAutoCreateUser)
            {
                try
                {
                    autoProfileId = await EnsureOidcProvisionedUserAndProfileAsync(config, identity, verifiedEmail).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    // Provisioning is best-effort: never block a verified sign-in because of it.
                    _logger.LogWarning(ex, "StreamFlix: OIDC auto-provisioning skipped for a verified identity.");
                }
            }

            var session = StreamFlixSessionService.IssueOidcSession(
                config,
                verifiedEmail,
                identity.Username,
                identity.Subject,
                out var sessionToken);

            var providerName = StreamFlixOidcService.GetDisplayProviderName(config);
            var handoffPayload = new StreamFlixOidcService.OidcHandoffPayload(
                SessionToken: sessionToken,
                ProviderName: providerName,
                Email: verifiedEmail ?? string.Empty,
                Username: identity.Username,
                Name: identity.Name,
                Picture: identity.Picture,
                ExpiresAt: session.ExpiresAt.ToString("O"),
                PendingProfileId: statePayload.PendingProfileId ?? string.Empty,
                AutoProfileId: autoProfileId);

            StreamFlixOidcService.StoreCompletedFlow(statePayload.StateId, handoffPayload, errorMessage: null);
            StreamFlixWebhookService.DispatchEventBackground(
                config,
                StreamFlixWebhookService.EventDeviceLogin,
                "New Device Sign-In",
                $"Account \"{StreamFlixWebhookService.SafeActorLabel(verifiedEmail ?? identity.Username, "OIDC User")}\" signed in via {providerName}.",
                _logger);

            if (statePayload.DesktopRelay)
            {
                var whoSuccess = verifiedEmail ?? (!string.IsNullOrWhiteSpace(identity.Username) ? identity.Username : identity.Name);
                return Content(BuildDesktopRelayPopupCompleteHtml(config, whoSuccess ?? string.Empty, statePayload.StateId, null), "text/html; charset=utf-8");
            }

            if (verifiedStateCookie)
            {
                var signedHandoff = StreamFlixSessionService.SignShortLivedPayload(
                    config,
                    StreamFlixOidcService.HandoffTokenPurpose,
                    handoffPayload,
                    TimeSpan.FromSeconds(75));

                AppendHandoffCookie(
                    StreamFlixOidcService.HandoffCookieName,
                    signedHandoff,
                    "/StreamFlix/Oidc",
                    TimeSpan.FromSeconds(75));
            }

            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: null, stateId: statePayload.StateId, desktopRelay: statePayload.DesktopRelay));
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: OIDC callback verification failed.");
            const string safeErr = "OpenID Connect sign-in could not be verified. Please try signing in again.";
            StreamFlixOidcService.StoreCompletedFlow(statePayload.StateId, null, safeErr);
            if (statePayload.DesktopRelay)
            {
                return Content(BuildDesktopRelayPopupCompleteHtml(config, string.Empty, statePayload.StateId, safeErr), "text/html; charset=utf-8");
            }

            return LocalRedirect(BuildOidcReturnUrl(safeWebBase, errorMessage: safeErr, stateId: statePayload.StateId, desktopRelay: statePayload.DesktopRelay));
        }
    }

    /// <summary>
    /// Best-effort auto-provisioning for a verified OIDC identity: resolves the StreamFlix profile locked to
    /// this identity (if any), otherwise links or creates a dedicated non-administrator Jellyfin user and,
    /// when <see cref="PluginConfiguration.OidcAutoCreateProfile"/> is enabled, a matching locked profile.
    /// Returns the resolved/created profile ID (empty when none applies).
    /// </summary>
    private async Task<string> EnsureOidcProvisionedUserAndProfileAsync(
        PluginConfiguration config,
        StreamFlixOidcService.VerifiedOidcIdentity identity,
        string? verifiedEmail)
    {
        var candidates = new List<string>();
        void AddCandidate(string? value)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                var clean = value.Trim();
                if (!candidates.Any(c => string.Equals(c, clean, StringComparison.OrdinalIgnoreCase)))
                {
                    candidates.Add(clean);
                }
            }
        }

        AddCandidate(verifiedEmail);
        AddCandidate(identity.Username);
        AddCandidate(identity.Subject);
        if (candidates.Count == 0)
        {
            return string.Empty;
        }

        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            config.Profiles ??= new List<StreamFlixProfileConfig>();

            // 1. An existing profile explicitly locked to this OIDC identity wins.
            var lockedProfile = config.Profiles.FirstOrDefault(p =>
                !string.IsNullOrWhiteSpace(p.GoogleAccountEmail)
                && candidates.Any(c => string.Equals(p.GoogleAccountEmail!.Trim(), c, StringComparison.OrdinalIgnoreCase)));
            if (lockedProfile != null)
            {
                return lockedProfile.Id ?? string.Empty;
            }

            // 2. Reuse an existing non-administrator Jellyfin user matching the identity, otherwise create one.
            var users = StreamFlixStartupTask.GetAllUsersCompat(_userManager);
            var matchUser = users.FirstOrDefault(u =>
                !StreamFlixStartupTask.IsUserAdminCompat(u)
                && !StreamFlixStartupTask.IsUserDisabledCompat(u)
                && candidates.Any(c => string.Equals(u.Username, c, StringComparison.OrdinalIgnoreCase)));
            var isNewUser = false;
            if (matchUser == null)
            {
                var baseName = !string.IsNullOrWhiteSpace(identity.Username)
                    ? identity.Username
                    : (!string.IsNullOrWhiteSpace(verifiedEmail) ? verifiedEmail!.Split('@')[0] : "user");
                var username = StreamFlixStartupTask.GetAvailableUsername(_userManager, baseName);
                matchUser = await StreamFlixStartupTask.CreatePluginManagedUserAsync(_userManager, username, _logger).ConfigureAwait(false);
                isNewUser = true;
            }

            // 3. An existing profile already linked to that Jellyfin user.
            var linkedProfile = config.Profiles.FirstOrDefault(p =>
                !string.IsNullOrWhiteSpace(p.JellyfinUserId)
                && Guid.TryParse(p.JellyfinUserId, out var linkedUid)
                && linkedUid == matchUser.Id);
            if (linkedProfile != null)
            {
                return linkedProfile.Id ?? string.Empty;
            }

            if (!config.OidcAutoCreateProfile)
            {
                return string.Empty;
            }

            // 4. Create a new StreamFlix profile locked to the OIDC identity.
            var lockTarget = verifiedEmail
                ?? (!string.IsNullOrWhiteSpace(identity.Username) ? identity.Username : identity.Subject);
            var baseDisplay = !string.IsNullOrWhiteSpace(identity.Name) ? identity.Name.Trim() : matchUser.Username;
            if (baseDisplay.Length > 40)
            {
                baseDisplay = baseDisplay.Substring(0, 40).TrimEnd();
            }

            var displayName = baseDisplay;
            if (config.Profiles.Any(p => string.Equals(p.Name?.Trim(), displayName, StringComparison.OrdinalIgnoreCase)))
            {
                var suffix = " (SSO)";
                var trimmedBase = baseDisplay.Length > (40 - suffix.Length)
                    ? baseDisplay.Substring(0, 40 - suffix.Length).TrimEnd()
                    : baseDisplay;
                displayName = trimmedBase + suffix;
            }

            var idx = config.Profiles.Count;
            var created = new StreamFlixProfileConfig
            {
                Id = $"streamflix_{Guid.NewGuid():N}",
                Name = displayName,
                AvatarColorIndex = idx % AutoProfileColors.Length,
                AvatarIconIndex = idx % AutoProfileEmojis.Length,
                AvatarColorHex = AutoProfileColors[idx % AutoProfileColors.Length],
                AvatarEmoji = AutoProfileEmojis[idx % AutoProfileEmojis.Length],
                IsKids = false,
                MaturityRating = "TV-MA / R (All Maturity Levels)",
                AccountLockKind = "oidc",
                GoogleAccountEmail = lockTarget,
                AutoplayNextEpisode = true,
                AutoplayPreviews = true,
                JellyfinUserId = matchUser.Id.ToString("N"),
                JellyfinUsername = matchUser.Username,
                IsPluginCreatedJellyfinUser = isNewUser,
                PermissionsInitialized = true,
                AutoProvisionedFromJellyfinLogin = false,
                HideFromHouseholdPicker = false,
            };
            config.Profiles = new List<StreamFlixProfileConfig>(config.Profiles) { created };
            Plugin.Instance?.SaveConfiguration();
            _logger.LogInformation(
                "StreamFlix: auto-provisioned OIDC identity onto Jellyfin user '{Username}' ({UserId}) with profile '{ProfileName}' ({ProfileId}).",
                matchUser.Username,
                matchUser.Id.ToString("N"),
                created.Name,
                created.Id);
            return created.Id;
        }
        finally
        {
            SyncLock.Release();
        }
    }

    [HttpPost("Oidc/Complete")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> CompleteOidcHandoff([FromBody] CompleteOidcRequest? request = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var rawHandoff = ReadHandoffCookie(StreamFlixOidcService.HandoffCookieName);
        DeleteHandoffCookie(StreamFlixOidcService.HandoffCookieName, "/StreamFlix/Oidc");

        var handoff = StreamFlixSessionService.VerifyShortLivedPayload<StreamFlixOidcService.OidcHandoffPayload>(
            config,
            StreamFlixOidcService.HandoffTokenPurpose,
            rawHandoff);

        // If cookies worked in this same WebView/browser AND the caller also supplied its pollSecret, retire the server-side entry too
        if (handoff != null && !string.IsNullOrWhiteSpace(request?.StateId) && !string.IsNullOrWhiteSpace(request?.PollSecret))
        {
            _ = StreamFlixOidcService.PollOrClaimFlow(request.StateId, request.PollSecret);
        }
        else if (handoff == null && !string.IsNullOrWhiteSpace(request?.StateId) && !string.IsNullOrWhiteSpace(request?.PollSecret))
        {
            // Cookie-blocked mobile WebView fallback: verify one-time cryptographic pollSecret
            var pollRes = StreamFlixOidcService.PollOrClaimFlow(request.StateId, request.PollSecret);
            if (string.Equals(pollRes.Status, "complete", StringComparison.Ordinal))
            {
                handoff = pollRes.Handoff;
            }
            else if (string.Equals(pollRes.Status, "error", StringComparison.Ordinal) && !string.IsNullOrWhiteSpace(pollRes.ErrorMessage))
            {
                return StatusCode(401, new
                {
                    verified = false,
                    code = "oidc_callback_error",
                    message = pollRes.ErrorMessage,
                });
            }
        }

        if (handoff == null || string.IsNullOrWhiteSpace(handoff.SessionToken))
        {
            return StatusCode(401, new
            {
                verified = false,
                code = "oidc_handoff_expired",
                message = "OpenID Connect sign-in handoff expired. Please sign in again.",
            });
        }

        return BuildVerifiedOidcHandoffResult(config, handoff);
    }

    [HttpPost("Oidc/Poll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> PollOidcHandoff([FromBody] CompleteOidcRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var rateKey = "oidc_poll|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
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
                message = pollRes.ErrorMessage ?? "OpenID Connect sign-in failed.",
            });
        }

        if (string.Equals(pollRes.Status, "complete", StringComparison.Ordinal) && pollRes.Handoff != null)
        {
            return BuildVerifiedOidcHandoffResult(config, pollRes.Handoff, includeCompleteStatus: true);
        }

        return Ok(new { status = "expired", verified = false });
    }

    private ActionResult<object> BuildVerifiedOidcHandoffResult(
        PluginConfiguration config,
        StreamFlixOidcService.OidcHandoffPayload handoff,
        bool includeCompleteStatus = false)
    {
        // Re-validate the minted session against current config before handing it to the client
        var validated = StreamFlixSessionService.Validate(config, handoff.SessionToken);
        if (validated == null)
        {
            return StatusCode(401, new
            {
                status = "error",
                verified = false,
                code = "oidc_session_invalid",
                message = "OpenID Connect session is no longer valid.",
            });
        }

        return Ok(new
        {
            status = includeCompleteStatus ? "complete" : null,
            verified = true,
            authKind = StreamFlixSessionService.AuthKindOidc,
            providerName = handoff.ProviderName,
            email = handoff.Email,
            username = !string.IsNullOrWhiteSpace(handoff.Username) ? handoff.Username : (validated.Username ?? string.Empty),
            name = handoff.Name,
            picture = handoff.Picture,
            sessionToken = handoff.SessionToken,
            expiresAt = handoff.ExpiresAt,
            pendingProfileId = handoff.PendingProfileId,
            autoProfileId = handoff.AutoProfileId ?? string.Empty,
        });
    }

    [HttpPost("TestOidcConfig")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> TestOidcConfig([FromBody] TestOidcConfigRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!IsEffectiveActiveAdmin(caller))
        {
            return StatusCode(403, new { code = "admin_required", message = "Only a Jellyfin administrator can validate OIDC settings." });
        }

        var cleanAllowlist = (request?.ApprovedOidcUsers ?? new List<string>())
            .Select(u => (u ?? string.Empty).Trim())
            .Where(u => !string.IsNullOrEmpty(u))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var callbackUri = !string.IsNullOrWhiteSpace(request?.CallbackUri)
            ? request!.CallbackUri!.Trim()
            : BuildAbsoluteOidcCallbackUri();

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
        cts.CancelAfter(TimeSpan.FromSeconds(10));

        var (status, summary, checks) = await StreamFlixOidcService.TestDiscoveryAsync(
            request?.OidcIssuerUrl,
            request?.OidcClientId,
            callbackUri,
            request?.OidcRequireAllowlist == true,
            cleanAllowlist.Count,
            cts.Token).ConfigureAwait(false);

        return Ok(new
        {
            status,
            summary,
            checks = checks.Select(c => new
            {
                status = c.Status,
                label = c.Label,
                detail = c.Detail,
            }).ToList(),
        });
    }

    private async Task<AuthenticationResult?> TryMintAdminJellyfinAuthAsync(JUser user, PasswordLoginRequest? request, string remoteIp)
    {
        try
        {
            var appName = !string.IsNullOrWhiteSpace(request?.AppName)
                ? request!.AppName!.Trim()
                : (!string.IsNullOrWhiteSpace(request?.ClientName) ? request!.ClientName!.Trim() : "Jellyfin Web");
            var appVer = !string.IsNullOrWhiteSpace(request?.AppVersion)
                ? request!.AppVersion!.Trim()
                : (!string.IsNullOrWhiteSpace(request?.ClientVersion) ? request!.ClientVersion!.Trim() : "10.11.0");
            var authReq = new AuthenticationRequest
            {
                App = appName,
                AppVersion = appVer,
                DeviceId = !string.IsNullOrWhiteSpace(request?.DeviceId) ? request!.DeviceId!.Trim() : $"streamflix-admin-{user.Id:N}",
                DeviceName = !string.IsNullOrWhiteSpace(request?.DeviceName) ? request!.DeviceName!.Trim() : $"StreamFlix Admin ({user.Username})",
                UserId = user.Id,
                Username = user.Username,
                RemoteEndPoint = remoteIp,
            };
            return await _sessionManager.AuthenticateDirect(authReq).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: optional AuthenticateDirect token mint skipped for '{Username}'.", user.Username);
            return null;
        }
    }

    private string BuildAbsoluteOidcCallbackUri()
    {
        var scheme = Request.Scheme;
        var host = Request.Host.Value;
        var pathBase = Request.PathBase.HasValue ? Request.PathBase.Value : string.Empty;

        // When behind a local/Docker/Tailscale reverse proxy (e.g. Caddy, Nginx, Traefik), honor forwarded scheme/host/prefix safely
        var remoteIp = HttpContext.Connection.RemoteIpAddress;
        if (remoteIp != null && StreamFlixSessionService.IsPrivateOrLoopbackIp(remoteIp, Config.TreatTailscaleAsLocalLan))
        {
            var fwdProto = Request.Headers["X-Forwarded-Proto"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
            if (fwdProto != null && (string.Equals(fwdProto, "https", StringComparison.OrdinalIgnoreCase)
                || string.Equals(fwdProto, "http", StringComparison.OrdinalIgnoreCase)))
            {
                scheme = fwdProto.ToLowerInvariant();
            }

            var fwdHost = Request.Headers["X-Forwarded-Host"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(fwdHost) && IsSafeHostHeader(fwdHost))
            {
                host = fwdHost;
            }

            if (string.IsNullOrEmpty(pathBase))
            {
                var fwdPrefix = Request.Headers["X-Forwarded-Prefix"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
                if (!string.IsNullOrWhiteSpace(fwdPrefix) && fwdPrefix.StartsWith('/') && !fwdPrefix.StartsWith("//", StringComparison.Ordinal) && !fwdPrefix.Contains('\\'))
                {
                    pathBase = fwdPrefix.TrimEnd('/');
                }
            }
        }

        return $"{scheme}://{host}{pathBase.TrimEnd('/')}/StreamFlix/Oidc/Callback";
    }

    private string ResolveSafeRelativeWebPath(string? requested)
    {
        var pathBase = Request.PathBase.HasValue ? Request.PathBase.Value.TrimEnd('/') : string.Empty;
        if (string.IsNullOrEmpty(pathBase)
            && StreamFlixSessionService.IsTrustedReverseProxyConnection(HttpContext?.Connection?.RemoteIpAddress, Config.TreatTailscaleAsLocalLan))
        {
            var fwdPrefix = Request.Headers["X-Forwarded-Prefix"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(fwdPrefix) && fwdPrefix.StartsWith('/'))
            {
                pathBase = fwdPrefix.TrimEnd('/');
            }
        }

        if (pathBase.StartsWith("//", StringComparison.Ordinal) || pathBase.Contains('\\') || pathBase.Contains(':') || pathBase.Any(char.IsControl))
        {
            pathBase = string.Empty;
        }

        var defaultWebPath = pathBase + "/web/index.html";
        if (string.IsNullOrWhiteSpace(requested))
        {
            return defaultWebPath;
        }

        var trimmed = requested.Trim();
        var qIdx = trimmed.IndexOfAny(new[] { '?', '#' });
        if (qIdx >= 0)
        {
            trimmed = trimmed.Substring(0, qIdx);
        }

        if (trimmed.Length == 0
            || trimmed.Length > 200
            || !trimmed.StartsWith('/')
            || trimmed.StartsWith("//", StringComparison.Ordinal)
            || trimmed.Contains('\\')
            || trimmed.Contains(':')
            || trimmed.Any(c => char.IsControl(c)))
        {
            return defaultWebPath;
        }

        return trimmed;
    }

    private static string BuildOidcReturnUrl(string safeRelativeWebPath, string? errorMessage, string? stateId = null, bool desktopRelay = false)
    {
        var stateSuffix = !string.IsNullOrWhiteSpace(stateId)
            ? $"&sf_state={Uri.EscapeDataString(stateId.Trim())}"
            : string.Empty;
        var desktopSuffix = desktopRelay ? "&sf_desktop=1" : string.Empty;
        if (string.IsNullOrWhiteSpace(errorMessage))
        {
            return $"{safeRelativeWebPath}?sf_oidc=1{stateSuffix}{desktopSuffix}#/home";
        }

        return $"{safeRelativeWebPath}?sf_oidc_error={Uri.EscapeDataString(errorMessage.Trim())}{stateSuffix}{desktopSuffix}#/home";
    }

    private bool IsEffectiveHttps()
    {
        if (Request.IsHttps)
        {
            return true;
        }

        var remoteIp = HttpContext.Connection.RemoteIpAddress;
        if (remoteIp != null && StreamFlixSessionService.IsPrivateOrLoopbackIp(remoteIp, Config.TreatTailscaleAsLocalLan))
        {
            var fwdProto = Request.Headers["X-Forwarded-Proto"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
            if (string.Equals(fwdProto, "https", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private string GetCookieBasePath()
    {
        var pb = Request.PathBase.HasValue ? Request.PathBase.Value.TrimEnd('/') : string.Empty;
        return string.IsNullOrEmpty(pb) ? "/" : pb;
    }

    private string GetScopedCookiePath(string subPath)
    {
        var pb = Request.PathBase.HasValue ? Request.PathBase.Value.TrimEnd('/') : string.Empty;
        return pb + subPath;
    }

    private string BuildDesktopLauncherHtml(
        PluginConfiguration config,
        string stateId,
        string providerLabel,
        string directAuthUrl,
        string safeWebBase,
        string? initialError,
        string? googleClientId = null,
        string? loginHint = null)
    {
        var brand = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var accent = SanitizeHexColor(config.CustomAccentColor);
        var encBrand = System.Net.WebUtility.HtmlEncode(brand);
        var encBrandUpper = System.Net.WebUtility.HtmlEncode(brand.ToUpperInvariant());
        var encProvider = System.Net.WebUtility.HtmlEncode(string.IsNullOrWhiteSpace(providerLabel) ? "Single Sign-On" : providerLabel);
        var basePath = Request.PathBase.HasValue ? Request.PathBase.Value.TrimEnd('/') : string.Empty;
        var statusEndpoint = $"{basePath}/StreamFlix/Auth/DesktopRelayStatus?stateId={Uri.EscapeDataString(stateId)}";

        var jsState = JsonSerializer.Serialize(stateId);
        var jsDirectUrl = JsonSerializer.Serialize(directAuthUrl ?? string.Empty);
        var jsSafeWebBase = JsonSerializer.Serialize(safeWebBase ?? "/web/index.html");
        var jsGoogleClientId = JsonSerializer.Serialize(googleClientId ?? string.Empty);
        var jsLoginHint = JsonSerializer.Serialize(loginHint ?? string.Empty);
        var jsStatusUrl = JsonSerializer.Serialize(statusEndpoint);
        var jsInitialErr = JsonSerializer.Serialize(initialError ?? string.Empty);
        var jsProvider = JsonSerializer.Serialize(string.IsNullOrWhiteSpace(providerLabel) ? "Single Sign-On" : providerLabel);
        var jsBrandUpper = JsonSerializer.Serialize(brand.ToUpperInvariant());

        return $@"<!DOCTYPE html>
<html lang=""en"">
<head>
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width, initial-scale=1"" />
<title>Sign in to {encBrand}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; min-height: 100vh;
    background: radial-gradient(circle at 50% 0%, rgba(229,9,20,0.16), transparent 52%), #0d0d10;
    color: #f3f4f6;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }}
  .sf-card {{
    width: 100%; max-width: 440px; background: rgba(20,20,25,0.96);
    border: 1px solid rgba(255,255,255,0.10); border-radius: 18px;
    padding: 34px 32px 28px; text-align: center;
    box-shadow: 0 28px 80px rgba(0,0,0,0.68);
  }}
  .sf-brand {{
    display: inline-block; font-weight: 900; font-size: 13px; letter-spacing: 0.2em;
    color: {accent}; margin-bottom: 18px;
  }}
  .sf-badge {{
    width: 56px; height: 56px; border-radius: 16px; margin: 0 auto 18px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(34,197,94,0.18); border: 1px solid rgba(34,197,94,0.42); color: #4ade80;
    box-shadow: 0 0 28px rgba(34,197,94,0.25);
  }}
  .sf-badge.err {{ background: rgba(239,68,68,0.16); border-color: rgba(239,68,68,0.42); color: #f87171; box-shadow: none; }}
  h1 {{ margin: 0 0 10px; font-size: 24px; font-weight: 800; letter-spacing: -0.02em; color: #fff; }}
  p {{ margin: 0 0 24px; font-size: 14.5px; line-height: 1.55; color: rgba(255,255,255,0.72); }}
  p strong {{ color: #fff; }}
  .sf-btn {{
    width: 100%; height: 46px; border-radius: 11px; border: 0; cursor: pointer;
    font: inherit; font-size: 15px; font-weight: 700;
    display: inline-flex; align-items: center; justify-content: center; gap: 10px;
    transition: transform 0.12s ease, opacity 0.15s ease, background 0.15s ease;
  }}
  .sf-btn:active {{ transform: scale(0.985); }}
  .sf-btn-primary {{ background: #fff; color: #111827; margin-bottom: 10px; }}
  .sf-btn-primary:hover {{ background: #f3f4f6; }}
  .sf-btn-accent {{ background: {accent}; color: #fff; margin-bottom: 10px; }}
  .sf-btn-accent:hover {{ opacity: 0.92; }}
  .sf-btn-ghost {{
    background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.82);
    border: 1px solid rgba(255,255,255,0.12);
  }}
  .sf-btn-ghost:hover {{ background: rgba(255,255,255,0.11); color: #fff; }}
  .sf-hint {{ margin-top: 12px; font-size: 12.5px; color: rgba(255,255,255,0.52); min-height: 18px; }}
  .hide {{ display: none !important; }}
</style>
</head>
<body>
  <div class=""sf-card"" id=""sf-card"">
    <div class=""sf-brand"">{encBrandUpper}</div>
    <div class=""sf-badge hide"" id=""sf-done-badge"">
      <svg width=""28"" height=""28"" viewBox=""0 0 24 24"" fill=""none"" stroke=""currentColor"" stroke-width=""2.6"" stroke-linecap=""round"" stroke-linejoin=""round""><path d=""M5 12.5l4.5 4.5L19 7.5""/></svg>
    </div>
    <h1 id=""sf-title"">Continue to {encProvider}</h1>
    <p id=""sf-desc"">Complete your sign-in to unlock <strong>{encBrand}</strong> in the desktop app. This browser tab will close automatically when finished.</p>
    <button type=""button"" class=""sf-btn sf-btn-primary"" id=""sf-launch-btn"">Continue with {encProvider}</button>
    <button type=""button"" class=""sf-btn sf-btn-ghost"" id=""sf-close-btn"">Close Tab</button>
    <div class=""sf-hint"" id=""sf-hint""></div>
  </div>
<script>
(function() {{
  var stateId = {jsState};
  var directAuthUrl = {jsDirectUrl};
  var safeWebBase = {jsSafeWebBase};
  var googleClientId = {jsGoogleClientId};
  var loginHint = {jsLoginHint};
  var statusUrl = {jsStatusUrl};
  var initialErr = {jsInitialErr};
  var providerName = {jsProvider};
  var brandUpper = {jsBrandUpper};
  var popupWin = null;
  var finished = false;
  var pollTimer = null;

  var titleEl = document.getElementById('sf-title');
  var descEl = document.getElementById('sf-desc');
  var badgeEl = document.getElementById('sf-done-badge');
  var launchBtn = document.getElementById('sf-launch-btn');
  var closeBtn = document.getElementById('sf-close-btn');
  var hintEl = document.getElementById('sf-hint');

  function esc(s) {{
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/""/g, '&quot;');
  }}

  function buildAuthUrl() {{
    if (directAuthUrl) return directAuthUrl;
    if (!googleClientId) return '';
    var redirectUri = window.location.origin + safeWebBase;
    return 'https://accounts.google.com/o/oauth2/v2/auth'
      + '?client_id=' + encodeURIComponent(googleClientId)
      + '&redirect_uri=' + encodeURIComponent(redirectUri)
      + '&response_type=token'
      + '&scope=' + encodeURIComponent('openid email profile')
      + '&state=' + encodeURIComponent('sf_jmp_' + stateId)
      + '&include_granted_scopes=true'
      + '&prompt=select_account'
      + (loginHint ? '&login_hint=' + encodeURIComponent(loginHint) : '');
  }}

  function tryCloseSelf(fromUserClick) {{
    try {{ if (popupWin && !popupWin.closed) popupWin.close(); }} catch (e0) {{}}
    try {{ window.close(); }} catch (e1) {{}}
    try {{ var s = window.open('', '_self'); if (s) s.close(); }} catch (e2) {{}}
    if (fromUserClick) {{
      setTimeout(function() {{
        if (!window.closed && hintEl) {{
          var shortcut = /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘W' : 'Ctrl+W';
          hintEl.textContent = 'Your browser kept this tab open — press ' + shortcut + ' to close it.';
        }}
      }}, 160);
    }}
  }}

  function showCompletedAndAutoClose(who) {{
    if (finished) return;
    finished = true;
    if (pollTimer) {{ clearInterval(pollTimer); pollTimer = null; }}
    tryCloseSelf(false);
    setTimeout(function() {{ tryCloseSelf(false); }}, 60);
    setTimeout(function() {{ tryCloseSelf(false); }}, 180);

    badgeEl.classList.remove('hide', 'err');
    titleEl.textContent = 'Signed in to ' + brandUpper;
    descEl.innerHTML = (who ? ('Signed in as <strong>' + esc(who) + '</strong>. ') : '')
      + 'Jellyfin Media Player has been unlocked automatically — you can close this browser tab.';
    launchBtn.classList.add('hide');
    closeBtn.className = 'sf-btn sf-btn-accent';
    closeBtn.focus();
  }}

  function showErrorState(msg) {{
    if (finished) return;
    finished = true;
    if (pollTimer) {{ clearInterval(pollTimer); pollTimer = null; }}
    try {{ if (popupWin && !popupWin.closed) popupWin.close(); }} catch (e0) {{}}
    badgeEl.innerHTML = '!';
    badgeEl.style.fontSize = '24px';
    badgeEl.style.fontWeight = '900';
    badgeEl.classList.remove('hide');
    badgeEl.classList.add('err');
    titleEl.textContent = 'Sign-in could not finish';
    descEl.textContent = msg || 'Please return to Jellyfin Media Player and try again.';
    launchBtn.classList.add('hide');
    closeBtn.className = 'sf-btn sf-btn-accent';
  }}

  function openPopupFlow() {{
    var targetUrl = buildAuthUrl();
    if (!targetUrl) {{
      showErrorState('Sign-in URL is not available.');
      return false;
    }}
    var w = 520, h = 660;
    var left = Math.max(0, Math.round((window.screen.width - w) / 2));
    var top = Math.max(0, Math.round((window.screen.height - h) / 2));
    try {{
      popupWin = window.open(targetUrl, 'sf_desktop_sso_' + stateId.slice(0, 8), 'popup=1,width=' + w + ',height=' + h + ',left=' + left + ',top=' + top);
    }} catch (e) {{
      popupWin = null;
    }}
    if (popupWin) {{
      try {{ popupWin.focus(); }} catch (ef) {{}}
      titleEl.textContent = 'Completing sign-in…';
      descEl.innerHTML = 'Finish signing in with <strong>' + esc(providerName) + '</strong> in the popup window. Both windows will close automatically as soon as you finish.';
      launchBtn.textContent = 'Reopen ' + providerName + ' Window';
      hintEl.textContent = '';
      return true;
    }}
    return false;
  }}

  closeBtn.addEventListener('click', function() {{ tryCloseSelf(true); }});
  launchBtn.addEventListener('click', function() {{ openPopupFlow(); }});

  if (initialErr) {{
    showErrorState(initialErr);
    return;
  }}

  try {{
    if (typeof BroadcastChannel === 'function') {{
      var bc = new BroadcastChannel('streamflix_desktop_sso_v1');
      bc.onmessage = function(ev) {{
        var d = ev && ev.data;
        if (d && (!d.stateId || d.stateId === stateId)) {{
          if (d.type === 'desktop_sso_complete') showCompletedAndAutoClose(d.who || '');
          else if (d.type === 'desktop_sso_error') showErrorState(d.message || '');
        }}
      }};
    }}
  }} catch (eBc) {{}}

  window.addEventListener('storage', function(ev) {{
    if (!ev || ev.key !== 'streamflix_desktop_sso_done_v1' || !ev.newValue) return;
    try {{
      var d = JSON.parse(ev.newValue);
      if (d && (!d.stateId || d.stateId === stateId)) {{
        if (d.type === 'desktop_sso_complete') showCompletedAndAutoClose(d.who || '');
        else if (d.type === 'desktop_sso_error') showErrorState(d.message || '');
      }}
    }} catch (eSt) {{}}
  }});

  pollTimer = setInterval(function() {{
    if (finished || !stateId) return;
    fetch(statusUrl, {{ cache: 'no-store', credentials: 'same-origin' }})
      .then(function(r) {{ return r.ok ? r.json() : null; }})
      .then(function(res) {{
        if (!res || !res.status || res.status === 'pending') return;
        if (res.status === 'complete') showCompletedAndAutoClose(res.who || '');
        else if (res.status === 'error') showErrorState(res.message || '');
      }})
      .catch(function() {{}});
  }}, 650);

  if (!openPopupFlow()) {{
    try {{ launchBtn.focus(); }} catch (eF) {{}}
  }}
}})();
</script>
</body>
</html>";
    }

    private static string BuildDesktopRelayPopupCompleteHtml(PluginConfiguration config, string whoLabel, string stateId, string? errorMessage)
    {
        var brand = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var accent = SanitizeHexColor(config.CustomAccentColor);
        var encBrandUpper = System.Net.WebUtility.HtmlEncode(brand.ToUpperInvariant());
        var encWho = System.Net.WebUtility.HtmlEncode(whoLabel ?? string.Empty);
        var encErr = System.Net.WebUtility.HtmlEncode(errorMessage ?? string.Empty);
        var isErr = !string.IsNullOrWhiteSpace(errorMessage);
        var jsPayload = JsonSerializer.Serialize(new
        {
            type = isErr ? "desktop_sso_error" : "desktop_sso_complete",
            stateId = stateId ?? string.Empty,
            who = whoLabel ?? string.Empty,
            message = errorMessage ?? string.Empty,
            ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
        });

        var heading = isErr ? "Sign-in could not finish" : $"Signed in to {encBrandUpper}";
        var bodyCopy = isErr
            ? encErr
            : ((string.IsNullOrEmpty(encWho) ? string.Empty : $"Signed in as <strong>{encWho}</strong>. ")
                + "Jellyfin Media Player has been unlocked automatically — closing this window…");

        return $@"<!DOCTYPE html>
<html lang=""en"">
<head>
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width, initial-scale=1"" />
<title>{heading}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; min-height: 100vh; background: #0d0d10; color: #f3f4f6;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }}
  .sf-card {{
    width: 100%; max-width: 420px; background: #16161b; border: 1px solid rgba(255,255,255,0.10);
    border-radius: 18px; padding: 32px 28px; text-align: center; box-shadow: 0 24px 64px rgba(0,0,0,0.65);
  }}
  h1 {{ margin: 0 0 10px; font-size: 22px; font-weight: 800; color: #fff; }}
  p {{ margin: 0 0 22px; font-size: 14px; line-height: 1.5; color: rgba(255,255,255,0.74); }}
  p strong {{ color: #fff; }}
  button {{
    width: 100%; height: 44px; border-radius: 10px; border: 0; cursor: pointer;
    background: {accent}; color: #fff; font: inherit; font-size: 14.5px; font-weight: 700;
  }}
  .sf-hint {{ margin-top: 10px; font-size: 12px; color: rgba(255,255,255,0.5); min-height: 16px; }}
</style>
</head>
<body>
  <div class=""sf-card"">
    <h1>{heading}</h1>
    <p>{bodyCopy}</p>
    <button type=""button"" id=""sf-close"">Close Window</button>
    <div class=""sf-hint"" id=""sf-hint""></div>
  </div>
<script>
(function() {{
  var msg = {jsPayload};
  try {{ if (typeof BroadcastChannel === 'function') new BroadcastChannel('streamflix_desktop_sso_v1').postMessage(msg); }} catch (e1) {{}}
  try {{ localStorage.setItem('streamflix_desktop_sso_done_v1', JSON.stringify(msg)); }} catch (e2) {{}}
  function closeNow(manual) {{
    try {{ window.close(); }} catch (e3) {{}}
    try {{ var s = window.open('', '_self'); if (s) s.close(); }} catch (e4) {{}}
    if (manual) {{
      setTimeout(function() {{
        var h = document.getElementById('sf-hint');
        if (!window.closed && h) {{
          h.textContent = 'Press ' + (/Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘W' : 'Ctrl+W') + ' to close this tab.';
        }}
      }}, 150);
    }}
  }}
  document.getElementById('sf-close').addEventListener('click', function() {{ closeNow(true); }});
  closeNow(false);
  setTimeout(function() {{ closeNow(false); }}, 50);
  setTimeout(function() {{ closeNow(false); }}, 180);
}})();
</script>
</body>
</html>";
    }

}
