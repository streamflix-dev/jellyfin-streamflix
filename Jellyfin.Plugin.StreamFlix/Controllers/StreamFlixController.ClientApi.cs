using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Mime;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
#else
using JUser = Jellyfin.Data.Entities.User;
#endif

namespace Jellyfin.Plugin.StreamFlix.Controllers;

/// <summary>
/// Fortress-grade versioned REST API (<c>/StreamFlix/Api/v1/*</c>) for custom and third-party Jellyfin clients
/// (Apple TV, Android TV, mobile apps, desktop shells, Kodi, Roku, and home automation) — combining Intro-Skipper-style
/// ergonomics with two-tier cryptographic tokens, zero-IDOR per-user scoping, server-side Kids Bedtime locks,
/// replay-protected QR device pairing, rate limiting, and fail2ban logging.
/// </summary>
public partial class StreamFlixController
{
    internal const string ClientApiVersion = "1.1";

    private static readonly ConcurrentDictionary<string, (int Count, DateTimeOffset WindowReset)> ClientApiRateMap = new(StringComparer.OrdinalIgnoreCase);

    [HttpGet("Api/v1/openapi.json")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public IActionResult GetClientApiOpenApiSpec()
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope(requiredScope: null, maxPerMinute: 60);
        if (!gateOk)
        {
            return gateErr?.Result ?? StatusCode(StatusCodes.Status403Forbidden);
        }

        return Content(StreamFlixClientApiOpenApi.GetDocumentJson(), "application/json; charset=utf-8");
    }

    [HttpOptions("Api/v1/{**subPath}")]
    [AllowAnonymous]
    public IActionResult PreflightClientApi([FromRoute] string? subPath = null)
    {
        var config = Config;
        if (!config.EnableCustomClientApi)
        {
            return StatusCode(StatusCodes.Status403Forbidden);
        }

        if (!TryApplyClientApiOriginPolicy(config, isPreflight: true))
        {
            return StatusCode(StatusCodes.Status403Forbidden);
        }

        return NoContent();
    }

    // =========================================================================
    // 1. GATE DISCOVERY, AUTHENTICATION, QR DEVICE PAIRING & PROFILE ACTIVATION
    // =========================================================================

    /// <summary>
    /// Pre-login gate discovery endpoint. Returns ONLY branding and enabled sign-in methods —
    /// never exposes library artwork, media titles, profile names, or user IDs before authentication.
    /// </summary>
    [HttpGet("Api/v1/Auth/Config")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> GetClientApiAuthConfig()
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 60);
        if (!gateOk)
        {
            return gateErr!;
        }

        var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
        var isUnconfiguredGate = IsGateUnconfigured(config);
        var oidcConfigured = StreamFlixOidcService.IsConfigured(config);
        var passkeysAvailable = ResolveClientApiPasskeyStatus(
            config,
            out var passkeyOriginSupported,
            out var passkeyRpId,
            out var passkeysConfigured);
        return Ok(new
        {
            ok = true,
            apiVersion = ClientApiVersion,
            brandName = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim(),
            accentColor = SanitizeHexColor(config.CustomAccentColor),
            isLocalLan,
            lanBypassActive = isLocalLan && config.BypassLoginGateOnLan,
            methods = new
            {
                deviceQr = true,
                google = config.EnableGoogleSignIn && !string.IsNullOrWhiteSpace(config.GoogleClientId),
                oidc = oidcConfigured,
                oidcProviderName = oidcConfigured ? StreamFlixOidcService.GetDisplayProviderName(config) : null,
                jellyfinPassword = config.AllowStandardJellyfinLogin,
                adminFallback = isUnconfiguredGate || (config.AllowAdminFallbackLogin && (!config.AdminFallbackLanOnly || isLocalLan)),
                guestPass = config.EnableGuestPasses,
                passkeys = passkeysAvailable,
            },
            passkeys = new
            {
                enabled = config.EnablePasskeys,
                configured = passkeysConfigured,
                originSupported = passkeyOriginSupported,
                rpId = passkeyOriginSupported ? passkeyRpId : null,
                relaySupported = passkeyOriginSupported,
                algorithms = new[] { StreamFlixWebAuthnService.AlgEs256, StreamFlixWebAuthnService.AlgRs256 },
            },
        });
    }

    [HttpPost("Api/v1/Auth/Login")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiLogin([FromBody] PasswordLoginRequest? request)
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 15);
        if (!gateOk)
        {
            return gateErr!;
        }

        if (config.AllowStandardJellyfinLogin)
        {
            return await StandardLogin(request).ConfigureAwait(false);
        }

        return await AdminLogin(request).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/Auth/DeviceCode/Begin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> ClientApiBeginDeviceCode([FromBody] BeginTvPairRequest? request = null)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 12);
        if (!gateOk)
        {
            return gateErr!;
        }

        return BeginTvQrSignIn(request);
    }

    [HttpPost("Api/v1/Auth/DeviceCode/Poll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> ClientApiPollDeviceCode([FromBody] PollTvPairRequest? request)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 90);
        if (!gateOk)
        {
            return gateErr!;
        }

        return PollTvQrSignIn(request);
    }

    [HttpPost("Api/v1/Auth/Oidc/Begin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ClientApiBeginOidc([FromBody] BeginOidcRequest? request = null)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 15);
        if (!gateOk)
        {
            return Task.FromResult<ActionResult<object>>(gateErr!);
        }

        var effectiveReq = request ?? new BeginOidcRequest();
        effectiveReq.DesktopRelay = true;
        return BeginOidcSignIn(effectiveReq);
    }

    [HttpPost("Api/v1/Auth/Oidc/Poll")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> ClientApiPollOidc([FromBody] CompleteOidcRequest? request)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 90);
        if (!gateOk)
        {
            return gateErr!;
        }

        return PollOidcHandoff(request);
    }

    [HttpPost("Api/v1/Auth/Passkey/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ClientApiBeginPasskey([FromBody] PasskeyLoginBeginRequest? request = null)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 15);
        if (!gateOk)
        {
            return Task.FromResult<ActionResult<object>>(gateErr!);
        }

        return BeginPasskeyLogin(request);
    }

    [HttpPost("Api/v1/Auth/Passkey/Finish")]
    [AllowAnonymous]
    [RequestSizeLimit(32_768)]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ClientApiFinishPasskey([FromBody] PasskeyLoginCompleteRequest? request)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 15);
        if (!gateOk)
        {
            return Task.FromResult<ActionResult<object>>(gateErr!);
        }

        if (!string.IsNullOrWhiteSpace(request?.RelayStateId))
        {
            return Task.FromResult<ActionResult<object>>(BadRequest(new
            {
                ok = false,
                verified = false,
                code = "invalid_payload",
                errorCode = StreamFlixErrorCodes.BadRequestPayload,
                message = "Use /StreamFlix/Api/v1/Auth/Passkey/Relay/Begin and /Poll for system-browser passkey relay flows.",
            }));
        }

        return CompletePasskeyLogin(request);
    }

    [HttpPost("Api/v1/Auth/Passkey/Relay/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ClientApiBeginPasskeyRelay([FromBody] PasskeyRelayLoginBeginRequest? request = null)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 12);
        if (!gateOk)
        {
            return Task.FromResult<ActionResult<object>>(gateErr!);
        }

        return BeginPasskeyLoginRelay(request);
    }

    [HttpPost("Api/v1/Auth/Passkey/Relay/Poll")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiPollPasskeyRelay([FromBody] PasskeyRelayPollRequest? request)
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 90);
        if (!gateOk)
        {
            return gateErr!;
        }

        if (!config.EnablePasskeys)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                verified = false,
                code = "passkey_disabled",
                errorCode = StreamFlixErrorCodes.PasskeyDisabled,
                message = "Passkey sign-in is disabled on this server.",
            });
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsKidsOrGuestPasskeyBlocked(config, caller))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                verified = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Passkeys cannot be used from a Kids or Guest Pass session.",
            });
        }

        return await PollPasskeyRelayCoreAsync(request, expectedKind: StreamFlixWebAuthnService.RelayKindLogin).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/Auth/GuestPass/Redeem")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ClientApiRedeemGuestPass([FromBody] RedeemGuestPassRequest? request)
    {
        var (gateOk, _, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 12);
        if (!gateOk)
        {
            return Task.FromResult<ActionResult<object>>(gateErr!);
        }

        return RedeemGuestPassByCode(request);
    }

    /// <summary>
    /// Activates a StreamFlix profile for a custom client, enforcing Household Gate access, Account Locks,
    /// PBKDF2 Salted PINs, Kids Exit Adult PINs, and Server-Side Kids Bedtime Windows before minting a
    /// device-scoped Jellyfin token.
    /// </summary>
    [HttpPost("Api/v1/Profiles/{profileId}/Activate")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiActivateProfile(
        [FromRoute] string profileId,
        [FromBody] ActivateProfileRequest? request = null)
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope("auth", maxPerMinute: 25);
        if (!gateOk)
        {
            return gateErr!;
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            LogFail2BanAuthDenied("ClientApi-Activate", config);
            return StatusCode(StatusCodes.Status401Unauthorized, new
            {
                ok = false,
                code = "auth_required",
                errorCode = StreamFlixErrorCodes.HouseholdSignInRequired,
                message = "Valid X-StreamFlix-Session household token is required before activating a profile.",
            });
        }

        var targetProfile = FindProfile(config, profileId);
        if (targetProfile == null)
        {
            return NotFound(new { ok = false, code = "profile_not_found", message = "Profile not found." });
        }

        // Kids Bedtime / Kids Exit PINs are enforced once inside ActivateProfile (shared with the web flow).
        var actReq = request ?? new ActivateProfileRequest();
        actReq.ProfileId = targetProfile.Id;
        if (string.IsNullOrWhiteSpace(actReq.AppName))
        {
            actReq.AppName = "StreamFlix Custom Client";
        }

        if (string.IsNullOrWhiteSpace(actReq.DeviceId))
        {
            actReq.DeviceId = $"sf-client-{targetProfile.Id}";
        }
        else if (!actReq.DeviceId.StartsWith("sf-client-", StringComparison.OrdinalIgnoreCase)
            && !actReq.DeviceId.StartsWith("streamflix-", StringComparison.OrdinalIgnoreCase))
        {
            actReq.DeviceId = "sf-client-" + actReq.DeviceId.Trim();
        }

        return await ActivateProfile(actReq).ConfigureAwait(false);
    }

    internal static bool IsProfileInBedtimeWindowLocalNow(StreamFlixProfileConfig profile, DateTime localNow)
    {
        if (!profile.IsKids
            || string.IsNullOrWhiteSpace(profile.BedtimeStart)
            || string.IsNullOrWhiteSpace(profile.BedtimeEnd))
        {
            return false;
        }

        if (!TimeSpan.TryParseExact(profile.BedtimeStart.Trim(), @"hh\:mm", CultureInfo.InvariantCulture, out var startTs)
            || !TimeSpan.TryParseExact(profile.BedtimeEnd.Trim(), @"hh\:mm", CultureInfo.InvariantCulture, out var endTs)
            || startTs == endTs)
        {
            return false;
        }

        var cur = localNow.TimeOfDay;
        return startTs < endTs
            ? (cur >= startTs && cur < endTs)
            : (cur >= startTs || cur < endTs);
    }

    // =========================================================================
    // 2. CAPABILITIES, PROFILES & SERVER-SYNCED PREFERENCES
    // =========================================================================

    [HttpGet("Api/v1/Capabilities")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiCapabilities()
    {
        var (ok, config, user, profile, caller, errResult) = await AuthenticateClientApiAsync(requiredScope: null, maxPerMinute: 180, enforceKidsBedtime: false).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var seerrConfigured = StreamFlixSeerrService.IsConfigured(config);
        var effectiveCardBadgeStyle = profile is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(profile.CardBadgeStyleOverride)
            ? NormalizeCardBadgeStyle(profile.CardBadgeStyleOverride)
            : NormalizeCardBadgeStyle(config.CardBadgeStyle);
        _ = ResolveClientApiPasskeyStatus(
            config,
            out var passkeyOriginSupported,
            out var passkeyRpId,
            out var passkeysConfigured);
        var isGuest = caller != null && IsGuestSession(caller);
        var openApiUrl = $"{ResolveSafeForwardedBasePath(config)}/StreamFlix/Api/v1/openapi.json";
        var isKidsUser = profile?.IsKids == true || IsJellyfinUserKidsProfile(config, user!.Id);
        var bedtimeActive = FindActiveBedtimeKidsProfileForUser(config, user!.Id, DateTime.Now) != null;

        return Ok(new
        {
            ok = true,
            apiVersion = ClientApiVersion,
            pluginVersion = Plugin.VersionString,
            serverId = _appHost.SystemId,
            serverName = _appHost.FriendlyName,
            brandName = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim(),
            accentColor = SanitizeHexColor(config.CustomAccentColor),
            openApiUrl,
            scopes = new
            {
                auth = config.ClientApiAllowAuth,
                discovery = config.ClientApiAllowDiscovery,
                segments = config.ClientApiAllowSegments,
                profileSync = config.ClientApiAllowProfileSync,
                watchParty = config.ClientApiAllowWatchParty && config.EnableWatchTogether,
                seerr = config.ClientApiAllowSeerr && seerrConfigured,
            },
            features = new
            {
                skipIntro = config.EnableSkipIntro,
                autoSkipAllowed = config.AllowAutoSkipSegments,
                hoverVideoPreviews = config.EnableHoverVideoPreviews,
                collectionShowcase = config.EnableCollectionShowcase,
                watchTogether = config.EnableWatchTogether,
                liveTv = config.EnableLiveTv,
                seerrRequests = seerrConfigured,
                seerrDiscover = seerrConfigured && config.EnableSeerrDiscover,
                kidsMode = true,
                passkeys = config.EnablePasskeys,
                cardBadges = !string.Equals(effectiveCardBadgeStyle, "off", StringComparison.OrdinalIgnoreCase),
                recommendations = config.ClientApiAllowProfileSync && !isGuest,
                mediaSpecs = config.ClientApiAllowDiscovery,
            },
            cardBadges = new
            {
                style = effectiveCardBadgeStyle,
                iconMode = NormalizeCardBadgeIconMode(config.CardBadgeIconMode),
                tone = NormalizeCardBadgeTone(config.CardBadgeTone),
                showResolution = config.CardBadgeShowResolution,
                includeHd = config.CardBadgeIncludeHd,
                showVideoRange = config.CardBadgeShowVideoRange,
                showAudio = config.CardBadgeShowAudio,
                includeSurround = config.CardBadgeIncludeSurround,
                showStatus = config.CardBadgeShowStatus,
            },
            passkeys = new
            {
                enabled = config.EnablePasskeys,
                configured = passkeysConfigured,
                originSupported = passkeyOriginSupported,
                rpId = passkeyOriginSupported ? passkeyRpId : null,
                relaySupported = passkeyOriginSupported,
                allowedForCaller = config.EnablePasskeys && caller != null && !IsKidsOrGuestPasskeyBlocked(config, caller),
            },
            user = new
            {
                id = user!.Id.ToString("N"),
                username = user.Username,
                isAdmin = StreamFlixStartupTask.IsUserAdminCompat(user),
                profileId = profile?.Id,
                profileName = profile?.Name,
                isKids = isKidsUser,
                bedtimeActive,
            },
        });
    }

    /// <summary>
    /// Lists authorized StreamFlix profiles. Supports BOTH pre-selection household tokens (<c>X-StreamFlix-Session</c>
    /// right after <c>Auth/Login</c> or <c>DeviceCode/Poll</c> so custom clients can render "Who's watching?")
    /// AND active Jellyfin user tokens.
    /// </summary>
    [HttpGet("Api/v1/Profiles")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiProfiles()
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope("profileSync", maxPerMinute: 120);
        if (!gateOk)
        {
            return gateErr!;
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var hasHousehold = HasHouseholdAccess(config, caller);
        var hasJfUser = caller.IsJellyfinAuthenticated && caller.JellyfinUser != null && !StreamFlixStartupTask.IsUserDisabledCompat(caller.JellyfinUser);
        if (!hasHousehold && !hasJfUser)
        {
            LogFail2BanAuthDenied("ClientApi-Profiles", config);
            return StatusCode(StatusCodes.Status401Unauthorized, new
            {
                ok = false,
                code = "client_api_auth_required",
                errorCode = StreamFlixErrorCodes.ClientApiAuthRequired,
                message = "Provide a valid X-StreamFlix-Session household token or Jellyfin user token.",
            });
        }

        await SyncProfilesAsync(config, force: false).ConfigureAwait(false);
        await EnsureCallerJellyfinProfileIfNeededAsync(config, caller).ConfigureAwait(false);

        var allProfiles = config.Profiles ?? new List<StreamFlixProfileConfig>();
        IEnumerable<StreamFlixProfileConfig> visible;
        if (IsGuestSession(caller))
        {
            visible = allProfiles.Where(p => string.Equals(p.Id, caller.Session?.LockedProfileId, StringComparison.Ordinal) && !IsProfileLinkedToAdmin(p));
        }
        else if (caller.IsAdmin || (hasHousehold && caller.Session != null && !StreamFlixSessionService.IsNonAdminJellyfinAuthKind(caller.Session.AuthKind))
            || (caller.Session == null && config.BypassLoginGateOnLan && caller.IsLocalLan))
        {
            var ownUid = caller.JellyfinUser?.Id ?? Guid.Empty;
            visible = allProfiles.Where(p => !IsExternalUserProfile(p)
                || IsProfileLinkedToUserId(p, ownUid)
                || (!string.IsNullOrWhiteSpace(p.GoogleAccountEmail) && DoesCallerOwnExplicitLock(config, p.GoogleAccountEmail, p.AccountLockKind, caller)));
        }
        else
        {
            // Session identity takes precedence over the Authorization header, matching PublicConfig and CanCallerActivateProfile.
            var scopedUid = caller.Session != null && Guid.TryParse(caller.Session.JellyfinUserId, out var parsedSessUid)
                ? parsedSessUid
                : caller.JellyfinUser?.Id ?? Guid.Empty;
            var passkeyLockedProfileId = caller.Session != null && StreamFlixSessionService.IsPasskeyAuthKind(caller.Session.AuthKind)
                ? caller.Session.LockedProfileId
                : null;
            visible = allProfiles.Where(p => !IsProfileLinkedToAdmin(p)
                && IsProfileLinkedToUserId(p, scopedUid)
                && (string.IsNullOrWhiteSpace(passkeyLockedProfileId)
                    || string.Equals(p.Id, passkeyLockedProfileId, StringComparison.Ordinal)));
        }

        var nowLocal = DateTime.Now;
        var list = visible.Select(p => MapClientApiProfileDto(config, p, caller, nowLocal)).ToList();
        return Ok(new
        {
            ok = true,
            count = list.Count,
            profiles = list,
        });
    }

    [HttpGet("Api/v1/Profiles/Me")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiMyProfile()
    {
        var (ok, config, user, profile, caller, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 180, enforceKidsBedtime: false).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return Ok(new
        {
            ok = true,
            jellyfinUserId = user!.Id.ToString("N"),
            jellyfinUsername = user.Username,
            profile = profile == null ? null : MapClientApiProfileDto(config, profile, caller, DateTime.Now),
            preferences = BuildEffectiveClientPreferencesDto(config, profile),
        });
    }

    [HttpGet("Api/v1/Profiles/Me/Preferences")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiMyPreferences()
    {
        var (ok, config, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 180).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return Ok(new
        {
            ok = true,
            preferences = BuildEffectiveClientPreferencesDto(config, profile),
        });
    }

    [HttpPost("Api/v1/Profiles/Me/Preferences")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> UpdateClientApiMyPreferences([FromBody] SaveProfileUiPreferencesRequest? request)
    {
        var (ok, config, _, profile, caller, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 30).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (request == null)
        {
            return BadRequest(new { ok = false, code = "invalid_payload", message = "Missing preferences JSON body." });
        }

        if (caller != null && IsGuestSession(caller))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                code = "guest_pass_restricted",
                message = "Guest Pass sessions cannot modify profile preferences.",
            });
        }

        if (profile == null)
        {
            return NotFound(new
            {
                ok = false,
                code = "profile_not_found",
                message = "No StreamFlix profile is linked to this Jellyfin account yet.",
            });
        }

        if (profile.IsKids)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                code = "kids_forbidden",
                message = "Kids profiles cannot modify profile preferences.",
            });
        }

        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var fresh = FindProfile(config, profile.Id);
            if (fresh == null)
            {
                return NotFound(new { ok = false, code = "profile_not_found", message = "Profile not found." });
            }

            if (fresh.IsKids)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    ok = false,
                    code = "kids_forbidden",
                    message = "Kids profiles cannot modify profile preferences.",
                });
            }

            if (request.ResetToDefault)
            {
                fresh.UiPrefsCustomized = false;
                fresh.VisualPresetOverride = string.Empty;
                fresh.CardDensityOverride = string.Empty;
                fresh.UiScaleOverride = string.Empty;
                fresh.UiLanguageOverride = string.Empty;
                fresh.CardBadgeStyleOverride = string.Empty;
                fresh.CustomHomeRowOrder = new List<string>();
                fresh.CustomHomeHiddenRows = new List<string>();
                fresh.CustomNavHiddenBuiltIns = new List<string>();
                fresh.CustomNavLibraryIds = new List<string>();
                fresh.CustomNavOrder = new List<string>();
                fresh.CustomNavLibrariesConfigured = false;
                fresh.AutoSkipIntroMode = "off";
            }
            else
            {
                fresh.UiPrefsCustomized = true;
                if (request.VisualPreset != null)
                {
                    fresh.VisualPresetOverride = string.IsNullOrWhiteSpace(request.VisualPreset) ? string.Empty : NormalizeVisualPreset(request.VisualPreset);
                }

                if (request.CardDensity != null)
                {
                    fresh.CardDensityOverride = string.IsNullOrWhiteSpace(request.CardDensity) ? string.Empty : NormalizeCardDensity(request.CardDensity);
                }

                if (request.UiScale != null)
                {
                    fresh.UiScaleOverride = string.IsNullOrWhiteSpace(request.UiScale) ? string.Empty : NormalizeUiScale(request.UiScale);
                }

                if (request.UiLanguage != null)
                {
                    fresh.UiLanguageOverride = string.IsNullOrWhiteSpace(request.UiLanguage) ? string.Empty : NormalizeUiLanguage(request.UiLanguage);
                }

                if (request.CardBadgeStyle != null)
                {
                    fresh.CardBadgeStyleOverride = string.IsNullOrWhiteSpace(request.CardBadgeStyle) ? string.Empty : NormalizeCardBadgeStyle(request.CardBadgeStyle);
                }

                if (request.HomeRowOrder != null)
                {
                    fresh.CustomHomeRowOrder = NormalizeHomeRowIds(request.HomeRowOrder);
                }

                if (request.HomeHiddenRows != null)
                {
                    fresh.CustomHomeHiddenRows = NormalizeHomeRowIds(request.HomeHiddenRows);
                }

                if (request.NavOrder != null)
                {
                    fresh.CustomNavOrder = NormalizeNavOrderIds(request.NavOrder);
                }

                if (request.AutoSkipIntroMode != null)
                {
                    fresh.AutoSkipIntroMode = NormalizeAutoSkipIntroMode(request.AutoSkipIntroMode);
                }

                if (request.AutoplayNextEpisode.HasValue)
                {
                    fresh.AutoplayNextEpisode = request.AutoplayNextEpisode.Value;
                }

                if (request.AutoplayPreviews.HasValue)
                {
                    fresh.AutoplayPreviews = request.AutoplayPreviews.Value;
                }
            }

            profile = fresh;
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        return Ok(new
        {
            ok = true,
            preferences = BuildEffectiveClientPreferencesDto(config, profile),
        });
    }

    [HttpPost("Api/v1/Profiles/{profileId}/VerifyPin")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> VerifyClientApiProfilePin(
        [FromRoute] string profileId,
        [FromBody] ClientApiVerifyPinRequest? request)
    {
        var (ok, config, user, _, caller, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 20).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (caller != null && IsGuestSession(caller))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                verified = false,
                code = "guest_pass_restricted",
                message = "Guest Pass sessions cannot verify PINs.",
            });
        }

        var target = FindProfile(config, profileId);
        if (target == null)
        {
            return NotFound(new { ok = false, verified = false, code = "profile_not_found", message = "Profile not found." });
        }

        var isAdminUser = StreamFlixStartupTask.IsUserAdminCompat(user);
        var hasSharedHouseholdSession = caller != null
            && !IsGuestSession(caller)
            && (caller.Session != null
                ? !StreamFlixSessionService.IsNonAdminJellyfinAuthKind(caller.Session.AuthKind)
                : config.BypassLoginGateOnLan && caller.IsLocalLan && !IsGateUnconfigured(config));
        var ownsTarget = IsProfileLinkedToUserId(target, user!.Id);
        var callerIsKids = IsJellyfinUserKidsProfile(config, user.Id);
        if (callerIsKids && !ownsTarget)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                verified = false,
                code = "kids_forbidden",
                message = "Kids profiles cannot verify PINs for other profiles.",
            });
        }

        if (!isAdminUser && !hasSharedHouseholdSession && !ownsTarget)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                verified = false,
                code = "profile_account_mismatch",
                message = "Not authorized to verify PIN for another profile without a household session.",
            });
        }

        if (caller != null && !isAdminUser)
        {
            var primaryAdmin = StreamFlixStartupTask.GetPrimaryAdminUserCompat(_userManager);
            var targetUser = (!string.IsNullOrWhiteSpace(target.JellyfinUserId) && Guid.TryParse(target.JellyfinUserId, out var tUid))
                ? _userManager.GetUserById(tUid)
                : null;
            var targetIsAdmin = (targetUser != null && ((primaryAdmin != null && targetUser.Id == primaryAdmin.Id) || StreamFlixStartupTask.IsUserAdminCompat(targetUser)))
                || StreamFlixStartupTask.IsOwnerProfile(target);
            if (!CanCallerActivateProfile(config, target, targetUser, targetIsAdmin, caller, out var activateErr))
            {
                return activateErr!;
            }

            var lockErr = CheckGoogleLock(config, target, caller);
            if (lockErr != null)
            {
                return lockErr;
            }
        }

        var pinErr = CheckPin(target, request?.Pin ?? string.Empty);
        if (pinErr != null)
        {
            return pinErr;
        }

        return Ok(new { ok = true, verified = true, profileId = target.Id });
    }

    // =========================================================================
    // 3. UNIFIED SKIP INTRO / RECAP / PREVIEW / CREDITS SEGMENTS
    // =========================================================================

    [HttpGet("Api/v1/Items/{itemId}/Segments")]
    [HttpGet("Api/v1/Episodes/{itemId}/Segments")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiItemSegments([FromRoute] string itemId)
    {
        var (ok, config, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "segments", maxPerMinute: 240).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (string.IsNullOrWhiteSpace(itemId) || !Guid.TryParse(itemId.Trim(), out var itemGuid) || itemGuid == Guid.Empty)
        {
            return BadRequest(new
            {
                ok = false,
                code = "invalid_item_id",
                message = "Specify a valid Jellyfin item GUID.",
            });
        }

        var item = _libraryManager.GetItemById(itemGuid);
        if (item == null
            || !JellyfinCompat.IsItemAccessibleToUser(_libraryManager, item, user!, profile?.AllowedLibraryIds)
            || (profile?.IsKids == true && !JellyfinCompat.IsKidsSafeItem(item)))
        {
            return NotFound(new
            {
                ok = false,
                code = "item_not_found",
                message = "Item not found or not accessible to the authenticated Jellyfin user.",
            });
        }

        var segments = config.EnableSkipIntro
            ? await JellyfinCompat.ResolveUnifiedItemSegmentsAsync(HttpContext?.RequestServices, item).ConfigureAwait(false)
            : new Dictionary<string, JellyfinCompat.SegmentSpanDto?>(StringComparer.OrdinalIgnoreCase)
            {
                ["intro"] = null,
                ["recap"] = null,
                ["preview"] = null,
                ["commercial"] = null,
                ["credits"] = null,
            };

        var effectiveAutoSkip = config.AllowAutoSkipSegments && profile != null
            ? NormalizeAutoSkipIntroMode(profile.AutoSkipIntroMode)
            : "off";

        var introSpan = segments.TryGetValue("intro", out var introVal) ? introVal : null;
        return Ok(new
        {
            ok = true,
            itemId = item.Id.ToString("N"),
            runtimeTicks = item.RunTimeTicks ?? 0L,
            skipIntroEnabled = config.EnableSkipIntro,
            autoSkipMode = effectiveAutoSkip,
            valid = introSpan != null,
            introStart = introSpan?.StartSeconds ?? 0.0,
            introEnd = introSpan?.EndSeconds ?? 0.0,
            segments = new
            {
                intro = introSpan == null ? null : MapSegmentDto(introSpan),
                recap = segments.TryGetValue("recap", out var r) && r != null ? MapSegmentDto(r) : null,
                preview = segments.TryGetValue("preview", out var p) && p != null ? MapSegmentDto(p) : null,
                commercial = segments.TryGetValue("commercial", out var c) && c != null ? MapSegmentDto(c) : null,
                credits = segments.TryGetValue("credits", out var o) && o != null ? MapSegmentDto(o) : null,
            },
        });
    }

    // =========================================================================
    // 4. DISCOVERY: HUB BOOTSTRAP, HERO, TOP 10, COLLECTIONS & TRAILERS
    // =========================================================================

    [HttpGet("Api/v1/Discovery/Bootstrap")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiBootstrap()
    {
        var (ok, config, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "discovery", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var scores = GetPopularScoresCached(_libraryManager, _userManager, _userDataManager);
        var displayPrefsManager = HttpContext?.RequestServices?.GetService<MediaBrowser.Controller.IDisplayPreferencesManager>();
        var mediaSourceManager = HttpContext?.RequestServices?.GetService<MediaBrowser.Controller.Library.IMediaSourceManager>();
        var payload = JellyfinCompat.BuildHubBootstrap(
            _libraryManager,
            _userDataManager,
            user!,
            _appHost.SystemId,
            profile?.AllowedLibraryIds,
            config.HeroLibraryIds,
            scores,
            displayPrefsManager,
            enforceKidsSafeRatings: profile?.IsKids == true,
            mediaSourceManager: mediaSourceManager);

        return Ok(new
        {
            ok = true,
            profileId = profile?.Id,
            isKids = profile?.IsKids ?? false,
            preferences = BuildEffectiveClientPreferencesDto(config, profile),
            hub = payload,
        });
    }

    [HttpGet("Api/v1/Discovery/Top10")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiTop10(
        [FromQuery] string? mediaType = "all",
        [FromQuery] int limit = 10)
    {
        var (ok, config, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "discovery", maxPerMinute: 120).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var scores = GetPopularScoresCached(_libraryManager, _userManager, _userDataManager);
        var mode = NormalizeTop10Mode(config.Top10SelectionMode);
        var items = JellyfinCompat.GetTop10ItemsForClientApi(
            _libraryManager,
            _userDataManager,
            user!,
            _appHost.SystemId,
            profile?.AllowedLibraryIds,
            scores,
            mode,
            mediaType,
            limit,
            enforceKidsSafeRatings: profile?.IsKids == true);

        return Ok(new
        {
            ok = true,
            selectionMode = mode,
            count = items.Count,
            items,
        });
    }

    [HttpGet("Api/v1/Discovery/Hero")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiHero(
        [FromQuery] string? contentType = null,
        [FromQuery] int? limit = null)
    {
        var (ok, config, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "discovery", maxPerMinute: 120).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var scores = GetPopularScoresCached(_libraryManager, _userManager, _userDataManager);
        var effectiveContent = !string.IsNullOrWhiteSpace(contentType)
            ? NormalizeHeroContentType(contentType)
            : NormalizeHeroContentType(config.HeroContentType);
        var effectiveLimit = Math.Clamp(limit ?? (config.HeroSlideCount <= 0 ? 8 : config.HeroSlideCount), 1, 15);

        var items = JellyfinCompat.GetHeroItemsForClientApi(
            _libraryManager,
            _userDataManager,
            user!,
            _appHost.SystemId,
            profile?.AllowedLibraryIds,
            config.HeroLibraryIds,
            scores,
            NormalizeHeroSelectionMode(config.HeroSelectionMode),
            effectiveContent,
            effectiveLimit,
            enforceKidsSafeRatings: profile?.IsKids == true);

        return Ok(new
        {
            ok = true,
            selectionMode = NormalizeHeroSelectionMode(config.HeroSelectionMode),
            contentType = effectiveContent,
            rotationSeconds = Math.Clamp(config.HeroRotationSeconds, 0, 120),
            trailerPreviewEnabled = config.EnableHeroTrailerPreview && (profile?.AutoplayPreviews ?? true),
            trailerPreviewSeconds = Math.Clamp(config.HeroTrailerPreviewSeconds <= 0 ? 6 : config.HeroTrailerPreviewSeconds, 3, 30),
            allowTrailerAudio = config.AllowHeroTrailerAudio,
            count = items.Count,
            items,
        });
    }

    [HttpGet("Api/v1/Discovery/Collections/{boxSetId}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiCollectionShowcase([FromRoute] string boxSetId)
    {
        var (ok, _, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "discovery", maxPerMinute: 120).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (string.IsNullOrWhiteSpace(boxSetId) || !Guid.TryParse(boxSetId.Trim(), out var boxSetGuid) || boxSetGuid == Guid.Empty)
        {
            return BadRequest(new { ok = false, code = "invalid_item_id", message = "Specify a valid BoxSet GUID." });
        }

        var showcase = JellyfinCompat.GetCollectionShowcaseForClientApi(
            _libraryManager,
            _userDataManager,
            user!,
            _appHost.SystemId,
            boxSetGuid,
            profile?.AllowedLibraryIds,
            enforceKidsSafeRatings: profile?.IsKids == true);
        if (showcase == null)
        {
            return NotFound(new { ok = false, code = "item_not_found", message = "Collection not found or not accessible." });
        }

        return Ok(new
        {
            ok = true,
            showcase,
        });
    }

    [HttpGet("Api/v1/Items/{itemId}/Trailer")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiItemTrailer(
        [FromRoute] string itemId,
        CancellationToken cancellationToken = default)
    {
        var (ok, _, user, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "discovery", maxPerMinute: 120).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (string.IsNullOrWhiteSpace(itemId) || !Guid.TryParse(itemId.Trim(), out var itemGuid) || itemGuid == Guid.Empty)
        {
            return BadRequest(new { ok = false, code = "invalid_item_id", message = "Specify a valid item GUID." });
        }

        var item = _libraryManager.GetItemById(itemGuid);
        if (item == null
            || !JellyfinCompat.IsItemAccessibleToUser(_libraryManager, item, user!, profile?.AllowedLibraryIds)
            || (profile?.IsKids == true && !JellyfinCompat.IsKidsSafeItem(item)))
        {
            return NotFound(new { ok = false, code = "item_not_found", message = "Item not found or not accessible." });
        }

        return await ResolveItemTrailer(item.Id.ToString("N"), profile?.Id, cancellationToken).ConfigureAwait(false);
    }

    // =========================================================================
    // 5. CROSS-DEVICE WATCH TOGETHER (WEB <-> NATIVE TV / MOBILE / DESKTOP)
    // =========================================================================

    [HttpGet("Api/v1/WatchParty/Rooms")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiListWatchPartyRooms()
    {
        var (ok, config, _, profile, caller, errResult) = await AuthenticateClientApiAsync(requiredScope: "watchParty", maxPerMinute: 120).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (!config.EnableWatchTogether || profile?.IsKids == true)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { ok = false, code = "watchparty_disabled", message = "Watch Together is disabled for this profile or server." });
        }

        return Ok(new
        {
            ok = true,
            serverNowUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            rooms = ListWatchPartyRoomsForCaller(caller!, profile),
        });
    }

    [HttpPost("Api/v1/WatchParty/Create")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiCreateWatchParty([FromBody] CreateWatchPartyRoomRequest? request)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "watchParty", maxPerMinute: 20).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var req = request ?? new CreateWatchPartyRoomRequest();
        req.ProfileId = profile?.Id;
        return await CreateWatchPartyCoreAsync(req, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/WatchParty/Join")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiJoinWatchParty([FromBody] JoinWatchPartyRoomRequest? request)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "watchParty", maxPerMinute: 30).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (request == null)
        {
            return BadRequest(new { ok = false, message = "Missing room join payload." });
        }

        request.ProfileId = profile?.Id;
        return await JoinWatchPartyCoreAsync(request, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/WatchParty/Sync")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiSyncWatchParty([FromBody] WatchPartyCommandRequest? request)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "watchParty", maxPerMinute: 240).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (request == null)
        {
            return BadRequest(new { ok = false, message = "Missing sync command payload." });
        }

        request.ProfileId = profile?.Id;
        return await SendWatchPartyCommandCoreAsync(request, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/WatchParty/Leave")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiLeaveWatchParty([FromBody] LeaveWatchPartyRoomRequest? request)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "watchParty", maxPerMinute: 30).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var req = request ?? new LeaveWatchPartyRoomRequest();
        req.ProfileId = profile?.Id;
        return await LeaveWatchPartyCoreAsync(req, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    // =========================================================================
    // 6. KEYLESS SEERR / JELLYSEERR / OVERSEERR REQUESTS FOR CUSTOM CLIENTS
    // =========================================================================

    [HttpGet("Api/v1/Seerr/Search")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiSearchSeerr([FromQuery] string? query = null)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await SearchSeerrCoreAsync(query, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Requests")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiListSeerrRequests()
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await ListSeerrRequestsCoreAsync(profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Details/{mediaType}/{tmdbId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiGetSeerrDetails([FromRoute] string mediaType, [FromRoute] int tmdbId)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await GetSeerrMediaDetailsCoreAsync(mediaType, tmdbId, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpPost("Api/v1/Seerr/Request")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiSubmitSeerrRequest([FromBody] SubmitSeerrMediaRequest? request)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 15).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (request == null)
        {
            return BadRequest(new { ok = false, message = "Missing media request payload." });
        }

        request.ProfileId = profile?.Id;
        return await SubmitSeerrRequestCoreAsync(request, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Discover")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiDiscoverSeerr(
        [FromQuery] string? feed = null,
        [FromQuery] string? mediaType = null,
        [FromQuery] string? sortBy = null,
        [FromQuery] string? genres = null,
        [FromQuery] int? yearFrom = null,
        [FromQuery] int? yearTo = null,
        [FromQuery] double? minRating = null,
        [FromQuery] double? maxRating = null,
        [FromQuery] int? minVotes = null,
        [FromQuery] string? language = null,
        [FromQuery] string? watchRegion = null,
        [FromQuery] string? watchProviders = null,
        [FromQuery] int? minRuntime = null,
        [FromQuery] int? maxRuntime = null,
        [FromQuery] int? studioId = null,
        [FromQuery] int? networkId = null,
        [FromQuery] int? personId = null,
        [FromQuery] int? collectionId = null,
        [FromQuery] string? keywords = null,
        [FromQuery] string? certification = null,
        [FromQuery] string? availability = null,
        [FromQuery] int? page = null,
        [FromQuery] string? query = null)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await DiscoverSeerrCoreAsync(
            feed,
            mediaType,
            sortBy,
            genres,
            yearFrom,
            yearTo,
            minRating,
            maxRating,
            minVotes,
            language,
            watchRegion,
            watchProviders,
            minRuntime,
            maxRuntime,
            studioId,
            networkId,
            personId,
            collectionId,
            keywords,
            certification,
            availability,
            page,
            query,
            profile?.Id,
            allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Discover/Filters")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiGetSeerrDiscoverFilters([FromQuery] string? watchRegion = null)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await GetSeerrDiscoverFiltersCoreAsync(watchRegion, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Discover/Lookup")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiLookupSeerrDiscoverEntity(
        [FromQuery] string? kind = null,
        [FromQuery] string? query = null)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await LookupSeerrDiscoverEntityCoreAsync(kind, query, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Similar/{mediaType}/{tmdbId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiGetSeerrSimilar(
        [FromRoute] string mediaType,
        [FromRoute] int tmdbId,
        [FromQuery] string? kind = "recommendations")
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await GetSeerrSimilarCoreAsync(mediaType, tmdbId, kind, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    [HttpGet("Api/v1/Seerr/Collection/{collectionId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiGetSeerrCollection([FromRoute] int collectionId)
    {
        var (ok, _, _, profile, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "seerr", maxPerMinute: 60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        return await GetSeerrCollectionCoreAsync(collectionId, profile?.Id, allowClientApiTokenAuth: true).ConfigureAwait(false);
    }

    // =========================================================================
    // INTERNAL SECURITY GATES, ORIGIN POLICY & RATE LIMITING
    // =========================================================================

    private (bool Ok, PluginConfiguration Config, ActionResult<object>? Error) ValidateClientApiGateAndScope(
        string? requiredScope,
        int maxPerMinute)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnableCustomClientApi)
        {
            return (false, config, StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                code = "client_api_disabled",
                errorCode = StreamFlixErrorCodes.ClientApiDisabled,
                message = "The StreamFlix Custom Client API is disabled in server settings.",
            }));
        }

        if (!TryApplyClientApiOriginPolicy(config, isPreflight: false))
        {
            return (false, config, StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                code = "client_api_origin_denied",
                errorCode = StreamFlixErrorCodes.ClientApiOriginDenied,
                message = "Cross-origin browser access is not allowlisted for the StreamFlix Custom Client API.",
            }));
        }

        if (!string.IsNullOrEmpty(requiredScope))
        {
            var scopeAllowed = requiredScope switch
            {
                "auth" => config.ClientApiAllowAuth,
                "discovery" => config.ClientApiAllowDiscovery,
                "segments" => config.ClientApiAllowSegments,
                "profileSync" => config.ClientApiAllowProfileSync,
                "watchParty" => config.ClientApiAllowWatchParty,
                "seerr" => config.ClientApiAllowSeerr,
                _ => true,
            };
            if (!scopeAllowed)
            {
                return (false, config, StatusCode(StatusCodes.Status403Forbidden, new
                {
                    ok = false,
                    code = "client_api_scope_disabled",
                    errorCode = StreamFlixErrorCodes.ClientApiScopeDisabled,
                    message = $"The '{requiredScope}' scope is disabled in StreamFlix Custom Client API settings.",
                }));
            }
        }

        var bucketKey = BuildClientApiRateBucketKey(ResolveClientRateKey(config), requiredScope, ControllerContext?.ActionDescriptor?.ActionName);
        if (!AllowClientApiRate(bucketKey, maxPerMinute, out var retryAfterSeconds))
        {
            Response.Headers["Retry-After"] = retryAfterSeconds.ToString(CultureInfo.InvariantCulture);
            return (false, config, StatusCode(StatusCodes.Status429TooManyRequests, new
            {
                ok = false,
                code = "client_api_rate_limited",
                errorCode = StreamFlixErrorCodes.ClientApiRateLimited,
                retryAfterSeconds,
                message = "Too many Custom Client API requests. Please slow down and retry shortly.",
            }));
        }

        return (true, config, null);
    }

    private async Task<(bool Ok, PluginConfiguration Config, JUser? User, StreamFlixProfileConfig? Profile, CallerContext? Caller, ActionResult<object>? Error)> AuthenticateClientApiAsync(
        string? requiredScope,
        int maxPerMinute,
        bool enforceKidsBedtime = true)
    {
        var (gateOk, config, gateErr) = ValidateClientApiGateAndScope(requiredScope, maxPerMinute);
        if (!gateOk)
        {
            return (false, config, null, null, null, gateErr);
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!caller.IsJellyfinAuthenticated || caller.JellyfinUser == null || StreamFlixStartupTask.IsUserDisabledCompat(caller.JellyfinUser))
        {
            var suppliedAuthHeader = !string.IsNullOrWhiteSpace(Request.Headers["Authorization"])
                || !string.IsNullOrWhiteSpace(Request.Headers["X-Emby-Token"])
                || !string.IsNullOrWhiteSpace(Request.Headers["X-MediaBrowser-Token"]);
            if (suppliedAuthHeader)
            {
                LogFail2BanAuthDenied("ClientApi", config);
            }

            return (false, config, null, null, caller, StatusCode(StatusCodes.Status401Unauthorized, new
            {
                ok = false,
                code = "client_api_auth_required",
                errorCode = StreamFlixErrorCodes.ClientApiAuthRequired,
                message = "Authenticate with a valid Jellyfin user token (Authorization: MediaBrowser Token=\"...\" or X-Emby-Token).",
            }));
        }

        await SyncProfilesAsync(config, force: false).ConfigureAwait(false);
        await EnsureCallerJellyfinProfileIfNeededAsync(config, caller).ConfigureAwait(false);

        var linkedProfile = FindProfileLinkedToUserId(config, caller.JellyfinUser.Id);
        var bedtimeKidsProfile = enforceKidsBedtime && !caller.IsAdmin
            ? FindActiveBedtimeKidsProfileForUser(config, caller.JellyfinUser.Id, DateTime.Now)
            : null;

        // Continuously enforce Kids Bedtime across linked Kids profiles so cached pre-bedtime tokens cannot bypass bedtime.
        if (bedtimeKidsProfile != null)
        {
            return (false, config, caller.JellyfinUser, bedtimeKidsProfile, caller, StatusCode(StatusCodes.Status403Forbidden, new
            {
                ok = false,
                code = "bedtime_locked",
                errorCode = StreamFlixErrorCodes.ProfileBedtimeLocked,
                bedtimeStart = NormalizeTimeString(bedtimeKidsProfile.BedtimeStart),
                bedtimeEnd = NormalizeTimeString(bedtimeKidsProfile.BedtimeEnd),
                message = $"\"{bedtimeKidsProfile.Name}\" is currently in Kids Bedtime ({bedtimeKidsProfile.BedtimeStart}–{bedtimeKidsProfile.BedtimeEnd}).",
            }));
        }

        return (true, config, caller.JellyfinUser, linkedProfile, caller, null);
    }

    private bool ResolveClientApiPasskeyStatus(
        PluginConfiguration config,
        out bool originSupported,
        out string rpId,
        out bool configured)
    {
        rpId = string.Empty;
        if (!config.EnablePasskeys)
        {
            originSupported = false;
            configured = false;
            return false;
        }

        originSupported = TryResolvePasskeyOriginAndRpId(config, out _, out rpId);
        var activeRpId = rpId;
        var matchRpId = originSupported;
        configured = config.Passkeys != null && config.Passkeys.Any(pk =>
            pk != null
            && !string.IsNullOrWhiteSpace(pk.Id)
            && (!matchRpId || string.Equals(pk.RpId, activeRpId, StringComparison.OrdinalIgnoreCase)));
        return originSupported && configured;
    }

    private static StreamFlixProfileConfig? FindActiveBedtimeKidsProfileForUser(
        PluginConfiguration config,
        Guid userId,
        DateTime localNow)
    {
        return (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .FirstOrDefault(p => p != null
                && p.IsKids
                && IsProfileLinkedToUserId(p, userId)
                && IsProfileInBedtimeWindowLocalNow(p, localNow));
    }

    private bool TryApplyClientApiOriginPolicy(PluginConfiguration config, bool isPreflight)
    {
        var origin = Request.Headers["Origin"].ToString().Trim();
        if (string.IsNullOrEmpty(origin))
        {
            return true;
        }

        var remoteIp = HttpContext.Connection?.RemoteIpAddress;
        var trustedForwardedHost = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, config.TreatTailscaleAsLocalLan)
            ? Request.Headers["X-Forwarded-Host"].ToString()
            : string.Empty;

        if (!isPreflight && StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            Request.Host.Value,
            trustedForwardedHost,
            origin,
            Request.Headers["Sec-Fetch-Site"].ToString(),
            Request.Headers["User-Agent"].ToString(),
            Request.Headers["Referer"].ToString(),
            Request.ContentType,
            StreamFlixSameOriginGuardAttribute.HasCustomAuthHeader(Request.Headers)))
        {
            return true;
        }

        if (StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin(origin, config.CustomClientAllowedOrigins))
        {
            var normOrigin = StreamFlixSameOriginGuardAttribute.NormalizeOriginEntry(origin);
            Response.Headers["Access-Control-Allow-Origin"] = normOrigin;
            Response.Headers["Cross-Origin-Resource-Policy"] = "cross-origin";
            Response.Headers["Vary"] = "Origin";
            Response.Headers["Access-Control-Allow-Headers"] = "Authorization, X-Emby-Token, X-MediaBrowser-Token, X-StreamFlix-Session, Content-Type";
            Response.Headers["Access-Control-Expose-Headers"] = "Retry-After";
            Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS";
            Response.Headers["Access-Control-Max-Age"] = "600";
            return true;
        }

        return false;
    }

    private string ResolveClientRateKey(PluginConfiguration config)
    {
        return StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
    }

    internal static void ResetClientApiRateLimiterForTests()
    {
        ClientApiRateMap.Clear();
    }

    /// <summary>
    /// H8: one bucket per client + scope + action, so high-cap polling endpoints (DeviceCode/Poll, WatchParty/Sync)
    /// never starve low-cap actions (Activate, Login, Leave) that share a scope.
    /// </summary>
    internal static string BuildClientApiRateBucketKey(string clientKey, string? scope, string? actionName) =>
        $"{clientKey}:{scope ?? "base"}:{(string.IsNullOrWhiteSpace(actionName) ? "any" : actionName)}";

    internal static bool AllowClientApiRate(string bucketKey, int maxPerMinute, out int retryAfterSeconds)
    {
        var safeKey = bucketKey.Length > 160 ? bucketKey.Substring(0, 160) : bucketKey;
        var now = DateTimeOffset.UtcNow;
        if (ClientApiRateMap.Count >= 4096)
        {
            foreach (var kv in ClientApiRateMap)
            {
                if (kv.Value.WindowReset <= now)
                {
                    ClientApiRateMap.TryRemove(kv.Key, out _);
                }
            }

            if (ClientApiRateMap.Count >= 4096)
            {
                // Evict single-hit churn entries (Count <= 1) before any repeated/blocked bucket so churn attacks can never evict an active lockout!
                foreach (var oldestKey in ClientApiRateMap
                    .OrderBy(kv => kv.Value.Count > 1 ? 1 : 0)
                    .ThenBy(kv => kv.Value.WindowReset)
                    .Take(512)
                    .Select(kv => kv.Key)
                    .ToList())
                {
                    ClientApiRateMap.TryRemove(oldestKey, out _);
                }
            }
        }

        var window = TimeSpan.FromMinutes(1);
        var entry = ClientApiRateMap.AddOrUpdate(
            safeKey,
            _ => (1, now.Add(window)),
            (_, prev) => prev.WindowReset <= now ? (1, now.Add(window)) : (prev.Count + 1, prev.WindowReset));
        if (entry.Count <= maxPerMinute)
        {
            retryAfterSeconds = 0;
            return true;
        }

        retryAfterSeconds = Math.Max(1, (int)Math.Ceiling((entry.WindowReset - now).TotalSeconds));
        return false;
    }

    private static object MapSegmentDto(JellyfinCompat.SegmentSpanDto span)
    {
        return new
        {
            startSeconds = span.StartSeconds,
            endSeconds = span.EndSeconds,
            startTicks = span.StartTicks,
            endTicks = span.EndTicks,
            source = span.Source,
        };
    }

    private object MapClientApiProfileDto(
        PluginConfiguration config,
        StreamFlixProfileConfig p,
        CallerContext? caller,
        DateTime localNow)
    {
        JUser? linkedUser = null;
        var isAdmin = StreamFlixStartupTask.IsOwnerProfile(p);
        if (!string.IsNullOrWhiteSpace(p.JellyfinUserId) && Guid.TryParse(p.JellyfinUserId, out var uid))
        {
            linkedUser = _userManager.GetUserById(uid);
            if (linkedUser != null)
            {
                isAdmin = StreamFlixStartupTask.IsUserAdminCompat(linkedUser);
            }
        }

        var lockEmail = string.IsNullOrWhiteSpace(p.GoogleAccountEmail) ? null : p.GoogleAccountEmail.Trim();
        var callerOwnsLock = caller != null && lockEmail != null && DoesCallerOwnExplicitLock(config, lockEmail, p.AccountLockKind, caller);
        var passkeyOwnsProfile = caller?.Session != null
            && StreamFlixSessionService.IsPasskeyAuthKind(caller.Session.AuthKind)
            && !string.IsNullOrWhiteSpace(caller.Session.LockedProfileId)
            && string.Equals(caller.Session.LockedProfileId, p.Id, StringComparison.Ordinal);
        var accountLockSatisfied = lockEmail == null || callerOwnsLock || passkeyOwnsProfile || caller?.IsAdmin == true;
        var exposeLinkScope = caller != null && ShouldExposeProfileLinkScope(
            CanCallerActivateProfile(config, p, linkedUser, isAdmin, caller, out _),
            accountLockSatisfied,
            IsEffectiveActiveAdmin(caller),
            caller.JellyfinUser != null && IsProfileLinkedToUserId(p, caller.JellyfinUser.Id));
        return new
        {
            id = p.Id,
            name = p.Name,
            avatarEmoji = p.AvatarEmoji,
            avatarColorHex = SanitizeHexColor(p.AvatarColorHex),
            useCustomAvatarImage = p.UseCustomAvatarImage && !string.IsNullOrWhiteSpace(p.AvatarImageTag),
            avatarImageTag = p.UseCustomAvatarImage ? (p.AvatarImageTag ?? string.Empty) : string.Empty,
            avatarToken = ComputeAvatarToken(config, p),
            isKids = p.IsKids,
            kidsExitPinRequired = p.IsKids && p.KidsExitPinRequired,
            bedtimeActive = IsProfileInBedtimeWindowLocalNow(p, localNow),
            maturityRating = p.MaturityRating,
            hasPin = StreamFlixSessionService.IsConfiguredPin(p.PinCode),
            pinLength = StreamFlixSessionService.GetConfiguredPinLength(p.PinCode),
            accountLocked = lockEmail != null,
            accountLockKind = lockEmail != null ? ResolveEffectiveLockKind(config, p) : string.Empty,
            accountLockHint = lockEmail != null ? StreamFlixSessionService.MaskEmail(lockEmail) : null,
            accountLockSatisfied,
            bedtimeStart = NormalizeTimeString(p.BedtimeStart),
            bedtimeEnd = NormalizeTimeString(p.BedtimeEnd),
            showInHouseholdPicker = !IsExternalUserProfile(p),
            jellyfinUserId = exposeLinkScope ? p.JellyfinUserId : null,
            preferences = BuildEffectiveClientPreferencesDto(config, p, allowLibraries: exposeLinkScope),
        };
    }

    [HttpGet("Api/v1/Recommendations")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetClientApiRecommendations([FromQuery] string? profileId = null)
    {
        var (ok, _, _, _, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 120).ConfigureAwait(false);
        return ok ? await GetProfileRecommendationsCoreAsync(profileId, allowClientApiTokenAuth: true).ConfigureAwait(false) : errResult!;
    }

    [HttpPost("Api/v1/Recommendations")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiCreateRecommendation([FromBody] CreateProfileRecommendationRequest? request)
    {
        var (ok, _, _, _, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 20).ConfigureAwait(false);
        return ok ? await CreateProfileRecommendationCoreAsync(request, allowClientApiTokenAuth: true).ConfigureAwait(false) : errResult!;
    }

    [HttpPost("Api/v1/Recommendations/Read")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiMarkRecommendationsRead([FromBody] MarkRecommendationReadRequest? request)
    {
        var (ok, _, _, _, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 60).ConfigureAwait(false);
        return ok ? await MarkProfileRecommendationsReadCoreAsync(request, allowClientApiTokenAuth: true).ConfigureAwait(false) : errResult!;
    }

    [HttpDelete("Api/v1/Recommendations/{recommendationId}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClientApiDeleteRecommendation(string recommendationId, [FromQuery] string? profileId = null)
    {
        var (ok, _, _, _, _, errResult) = await AuthenticateClientApiAsync(requiredScope: "profileSync", maxPerMinute: 60).ConfigureAwait(false);
        return ok ? await DeleteProfileRecommendationCoreAsync(recommendationId, profileId, allowClientApiTokenAuth: true).ConfigureAwait(false) : errResult!;
    }

    internal static List<string> BuildEffectiveClientNavOrder(PluginConfiguration config, StreamFlixProfileConfig? p, bool allowLibraries)
    {
        var navOrder = FilterNavOrderForPublicScope(
            p is { UiPrefsCustomized: true, CustomNavOrder.Count: > 0 } ? p.CustomNavOrder : config.NavOrder,
            allowLibraries);
        if (p?.IsKids == true)
        {
            navOrder.RemoveAll(id => id == "books" || id == "music" || id == "photos" || id == "livetv");
        }

        if (!StreamFlixSeerrService.IsConfigured(config)
            || !config.EnableSeerrDiscover
            || (p?.IsKids == true && !config.SeerrAllowKids)
            || p is { SeerrRequestQuota: < 0 })
        {
            navOrder.RemoveAll(id => id == "discover");
        }

        return navOrder;
    }

    private static object BuildEffectiveClientPreferencesDto(PluginConfiguration config, StreamFlixProfileConfig? p, bool allowLibraries = true)
    {
        var preset = p is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(p.VisualPresetOverride)
            ? NormalizeVisualPreset(p.VisualPresetOverride)
            : NormalizeVisualPreset(config.VisualPreset);
        var density = p is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(p.CardDensityOverride)
            ? NormalizeCardDensity(p.CardDensityOverride)
            : NormalizeCardDensity(config.CardDensity);
        var scale = p is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(p.UiScaleOverride)
            ? NormalizeUiScale(p.UiScaleOverride)
            : NormalizeUiScale(config.UiScale);
        var lang = p is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(p.UiLanguageOverride)
            ? NormalizeUiLanguage(p.UiLanguageOverride)
            : NormalizeUiLanguage(config.UiLanguage);
        var badgeStyle = p is { UiPrefsCustomized: true } && !string.IsNullOrWhiteSpace(p.CardBadgeStyleOverride)
            ? NormalizeCardBadgeStyle(p.CardBadgeStyleOverride)
            : NormalizeCardBadgeStyle(config.CardBadgeStyle);
        var rowOrder = p is { UiPrefsCustomized: true, CustomHomeRowOrder.Count: > 0 }
            ? NormalizeHomeRowIds(p.CustomHomeRowOrder)
            : NormalizeHomeRowIds(config.HomeRowOrder);
        var hiddenRows = p is { UiPrefsCustomized: true }
            ? NormalizeHomeRowIds(p.CustomHomeHiddenRows)
            : NormalizeHomeRowIds(config.HomeHiddenRows);
        var navOrder = BuildEffectiveClientNavOrder(config, p, allowLibraries);
        var autoSkip = config.AllowAutoSkipSegments && p != null
            ? NormalizeAutoSkipIntroMode(p.AutoSkipIntroMode)
            : "off";

        return new
        {
            visualPreset = preset,
            cardDensity = density,
            uiScale = scale,
            uiLanguage = lang,
            cardBadgeStyle = badgeStyle,
            autoplayNextEpisode = p?.AutoplayNextEpisode ?? true,
            autoplayPreviews = p?.AutoplayPreviews ?? true,
            autoSkipIntroMode = autoSkip,
            homeRowOrder = rowOrder,
            homeHiddenRows = hiddenRows,
            navOrder,
        };
    }
}
