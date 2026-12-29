using System;
using System.Collections.Generic;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Canonical StreamFlix error code catalog (<c>SF-CATEGORY-NNN</c>) for consistent client diagnostics,
/// user support reports, and server health checks across Jellyfin 10.9, 10.10, 10.11, and 12.x.
/// </summary>
public static class StreamFlixErrorCodes
{
    // Boot, Injection & Bundle Watchdog (001-099)
    public const string BootBundleBlocked = "SF-BOOT-001";

    // Authentication & Household Session (100-199)
    public const string HouseholdSignInRequired = "SF-AUTH-101";
    public const string InvalidCredentials = "SF-AUTH-102";
    public const string LoginRateLimited = "SF-AUTH-103";
    public const string GoogleSignInDisabled = "SF-AUTH-104";
    public const string GoogleTokenUnverified = "SF-AUTH-105";
    public const string GoogleAccountNotApproved = "SF-AUTH-106";
    public const string StandardLoginDisabled = "SF-AUTH-107";
    public const string AdminFallbackDisabled = "SF-AUTH-108";
    public const string GateUnconfiguredOrOwnerUnprotected = "SF-AUTH-109";
    public const string JellyfinSessionRequired = "SF-AUTH-110";
    public const string RemoteAccessDisabled = "SF-AUTH-111";
    public const string CrossOriginForbidden = "SF-AUTH-112";
    public const string PasskeyDisabled = "SF-AUTH-113";
    public const string PasskeyVerificationFailed = "SF-AUTH-114";
    public const string PasskeyOriginRequired = "SF-AUTH-115";

    // Custom OpenID Connect / SSO (200-299)
    public const string OidcNotConfigured = "SF-OIDC-201";
    public const string OidcDiscoveryFailed = "SF-OIDC-202";
    public const string OidcStateInvalidOrExpired = "SF-OIDC-203";
    public const string OidcTokenExchangeFailed = "SF-OIDC-204";
    public const string OidcAccountNotApproved = "SF-OIDC-205";
    public const string OidcPollSecretInvalid = "SF-OIDC-206";
    public const string OidcProxyHeaderMismatch = "SF-OIDC-208";

    // Profiles, Locks & PINs (300-399)
    public const string ProfileNotFound = "SF-PROF-300";
    public const string ProfileUnlinked = "SF-PROF-301";
    public const string ProfileJellyfinAuthFailed = "SF-PROF-302";
    public const string ProfileJellyfinUserDisabled = "SF-PROF-303";
    public const string ProfileAccountLocked = "SF-PROF-304";
    public const string ProfileAdminLinkForbidden = "SF-PROF-305";
    public const string ProfileValidationFailed = "SF-PROF-306";
    public const string ProfileActivationForbidden = "SF-PROF-307";
    public const string ProfileBedtimeLocked = "SF-PROF-308";
    public const string PinRequired = "SF-PIN-310";
    public const string AdultPinRequired = "SF-PIN-311";
    public const string PinInvalid = "SF-PIN-312";
    public const string PinLockedOut = "SF-PIN-313";

    // Seerr / Jellyseerr / Overseerr (400-499)
    public const string SeerrForbidden = "SF-SEERR-401";
    public const string SeerrUnreachable = "SF-SEERR-402";
    public const string SeerrTimeout = "SF-SEERR-403";
    public const string SeerrRequestFailed = "SF-SEERR-404";
    public const string SeerrQuotaExceeded = "SF-SEERR-405";
    public const string SeerrRateLimited = "SF-SEERR-406";

    // Temporary Guest Passes (500-599)
    public const string GuestPassDisabled = "SF-GUEST-501";
    public const string GuestPassInvalidOrExpired = "SF-GUEST-502";
    public const string GuestPassRateLimited = "SF-GUEST-503";
    public const string GuestPassRestricted = "SF-GUEST-504";
    public const string GuestPassAdminForbidden = "SF-GUEST-505";

    // Administration, Devices & Watch Together (600-699)
    public const string AdminRequired = "SF-ADMIN-601";
    public const string ConfigValidationFailed = "SF-ADMIN-602";
    public const string WatchPartyError = "SF-WP-620";
    public const string WatchPartyForbidden = "SF-WP-621";
    public const string WatchPartyNotFound = "SF-WP-622";

    // Hub Bootstrap & Generic Request/Server (700-799)
    public const string HubBootstrapFailed = "SF-HUB-701";
    public const string BadRequestPayload = "SF-REQ-740";
    public const string ForbiddenGeneric = "SF-REQ-743";
    public const string NotFoundGeneric = "SF-REQ-744";
    public const string RateLimitedGeneric = "SF-REQ-749";
    public const string InternalServerError = "SF-SRV-750";

    // Client UI Render Fault Boundaries (800-899)
    public const string UiRenderFault = "SF-UI-801";

    // Custom Client API (900-949)
    public const string ClientApiDisabled = "SF-API-901";
    public const string ClientApiAuthRequired = "SF-API-902";
    public const string ClientApiScopeDisabled = "SF-API-903";
    public const string ClientApiRateLimited = "SF-API-904";
    public const string ClientApiOriginDenied = "SF-API-905";

    // Server Health Check Diagnostics (SF-HC-01..11)
    public const string HealthCheckWebBundle = "SF-HC-01";
    public const string HealthCheckConfigPersistence = "SF-HC-02";
    public const string HealthCheckHouseholdSecurity = "SF-HC-03";
    public const string HealthCheckProfileLinks = "SF-HC-04";
    public const string HealthCheckMediaLibraries = "SF-HC-05";
    public const string HealthCheckProxyHeaders = "SF-HC-06";
    public const string HealthCheckOidc = "SF-HC-07";
    public const string HealthCheckSeerr = "SF-HC-08";
    public const string HealthCheckSkipIntro = "SF-HC-09";
    public const string HealthCheckCooperativeMiddleware = "SF-HC-10";
    public const string HealthCheckEmptyProfilePasswords = "SF-HC-11";

    /// <summary>
    /// External GitHub documentation URL where all <c>SF-*</c> error explanations and remediation steps are hosted.
    /// </summary>
    public const string GitHubErrorDocsBaseUrl = "https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Error-Codes";

    private static readonly Regex CanonicalErrorCodeRegex = new(
        @"^SF-[A-Z]+-\d{2,3}$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));

    private static readonly Dictionary<string, string> BySymbolicCode = new(StringComparer.OrdinalIgnoreCase)
    {
        ["google_required"] = HouseholdSignInRequired,
        ["auth_required"] = HouseholdSignInRequired,
        ["jellyfin_auth_required"] = JellyfinSessionRequired,
        ["invalid_credentials"] = InvalidCredentials,
        ["login_locked"] = LoginRateLimited,
        ["google_disabled"] = GoogleSignInDisabled,
        ["google_not_configured"] = GoogleSignInDisabled,
        ["google_unverified"] = GoogleTokenUnverified,
        ["not_approved"] = GoogleAccountNotApproved,
        ["standard_login_disabled"] = StandardLoginDisabled,
        ["admin_fallback_disabled"] = AdminFallbackDisabled,
        ["lan_only"] = AdminFallbackDisabled,
        ["remote_access_disabled"] = RemoteAccessDisabled,
        ["cross_origin_forbidden"] = CrossOriginForbidden,
        ["quickconnect_disabled"] = StandardLoginDisabled,
        ["quickconnect_invalid"] = InvalidCredentials,
        ["quickconnect_expired"] = InvalidCredentials,
        ["passkey_disabled"] = PasskeyDisabled,
        ["passkey_invalid"] = PasskeyVerificationFailed,
        ["passkey_challenge_expired"] = PasskeyVerificationFailed,
        ["passkey_clone_detected"] = PasskeyVerificationFailed,
        ["passkey_https_required"] = PasskeyOriginRequired,
        ["passkey_limit_reached"] = BadRequestPayload,
        ["passkey_kids_forbidden"] = ProfileActivationForbidden,

        ["oidc_disabled"] = OidcNotConfigured,
        ["oidc_unconfigured"] = OidcNotConfigured,
        ["oidc_discovery_failed"] = OidcDiscoveryFailed,
        ["oidc_state_invalid"] = OidcStateInvalidOrExpired,
        ["oidc_handoff_expired"] = OidcStateInvalidOrExpired,
        ["oidc_begin_failed"] = OidcTokenExchangeFailed,
        ["oidc_exchange_failed"] = OidcTokenExchangeFailed,
        ["oidc_callback_error"] = OidcAccountNotApproved,
        ["oidc_session_invalid"] = OidcAccountNotApproved,
        ["oidc_not_approved"] = OidcAccountNotApproved,
        ["oidc_poll_invalid"] = OidcPollSecretInvalid,

        ["profile_not_found"] = ProfileNotFound,
        ["profile_unlinked"] = ProfileUnlinked,
        ["auth_failed"] = ProfileJellyfinAuthFailed,
        ["user_disabled"] = ProfileJellyfinUserDisabled,
        ["google_lock"] = ProfileAccountLocked,
        ["google_locked"] = ProfileAccountLocked,
        ["google_lock_forbidden"] = ProfileAccountLocked,
        ["admin_link_forbidden"] = ProfileAdminLinkForbidden,
        ["link_change_forbidden"] = ProfileAdminLinkForbidden,
        ["admin_profile_required"] = ProfileActivationForbidden,
        ["profile_account_mismatch"] = ProfileActivationForbidden,
        ["profile_protection_required"] = ProfileActivationForbidden,
        ["bedtime_locked"] = ProfileBedtimeLocked,
        ["profile_bedtime_locked"] = ProfileBedtimeLocked,
        ["invalid_link"] = ProfileValidationFailed,

        ["pin_required"] = PinRequired,
        ["adult_pin_required"] = AdultPinRequired,
        ["pin_invalid"] = PinInvalid,
        ["pin_locked"] = PinLockedOut,

        ["seerr_forbidden"] = SeerrForbidden,
        ["seerr_discover_disabled"] = SeerrForbidden,
        ["seerr_permission_denied"] = SeerrForbidden,
        ["seerr_cancel_forbidden"] = SeerrForbidden,
        ["seerr_unreachable"] = SeerrUnreachable,
        ["seerr_timeout"] = SeerrTimeout,
        ["seerr_request_failed"] = SeerrRequestFailed,
        ["seerr_cancel_failed"] = SeerrRequestFailed,
        ["invalid_media"] = SeerrRequestFailed,
        ["seerr_quota_exceeded"] = SeerrQuotaExceeded,
        ["seerr_rate_limited"] = SeerrRateLimited,
        ["rate_limited"] = RateLimitedGeneric,

        ["guest_passes_disabled"] = GuestPassDisabled,
        ["guest_invalid"] = GuestPassInvalidOrExpired,
        ["guest_expired"] = GuestPassInvalidOrExpired,
        ["guest_handoff_missing"] = GuestPassInvalidOrExpired,
        ["guest_handoff_expired"] = GuestPassInvalidOrExpired,
        ["guest_locked"] = GuestPassRateLimited,
        ["guest_pass_restricted"] = GuestPassRestricted,
        ["guest_pass_permission_required"] = GuestPassRestricted,
        ["guest_profile_locked"] = GuestPassRestricted,
        ["guest_profile_invalid"] = GuestPassRestricted,
        ["guest_user_unavailable"] = GuestPassRestricted,
        ["guest_auth_failed"] = GuestPassRestricted,
        ["guest_admin_forbidden"] = GuestPassAdminForbidden,
        ["admin_profile_forbidden"] = GuestPassAdminForbidden,

        ["admin_required"] = AdminRequired,
        ["admin_only"] = AdminRequired,
        ["admin_not_found"] = ForbiddenGeneric,
        ["admin_token_failed"] = InternalServerError,
        ["boot_blocked"] = BootBundleBlocked,
        ["room_not_found"] = WatchPartyNotFound,
        ["host_only"] = WatchPartyForbidden,
        ["watch_party_disabled"] = WatchPartyForbidden,
        ["watchparty_disabled"] = WatchPartyForbidden,
        ["watchparty_media_forbidden"] = WatchPartyForbidden,
        ["guest_forbidden"] = WatchPartyForbidden,
        ["external_profile_forbidden"] = WatchPartyForbidden,
        ["kids_forbidden"] = WatchPartyForbidden,
        ["invalid_position"] = WatchPartyError,
        ["invalid_targets"] = WatchPartyError,
        ["invalid_payload"] = BadRequestPayload,
        ["invalid_item_id"] = BadRequestPayload,
        ["invalid_code"] = BadRequestPayload,
        ["code_expired"] = NotFoundGeneric,
        ["item_not_found"] = NotFoundGeneric,
        ["ui_render_fault"] = UiRenderFault,
        ["client_api_disabled"] = ClientApiDisabled,
        ["client_api_auth_required"] = ClientApiAuthRequired,
        ["client_api_scope_disabled"] = ClientApiScopeDisabled,
        ["client_api_rate_limited"] = ClientApiRateLimited,
        ["client_api_origin_denied"] = ClientApiOriginDenied,
    };

    private static readonly IReadOnlyDictionary<string, string> DocsUrlByCanonicalCode = BuildDocsUrlMap();

    private static Dictionary<string, string> BuildDocsUrlMap()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var field in typeof(StreamFlixErrorCodes).GetFields(BindingFlags.Public | BindingFlags.Static))
        {
            if (field.IsLiteral && !field.IsInitOnly && field.GetRawConstantValue() is string val && CanonicalErrorCodeRegex.IsMatch(val))
            {
                map[val] = $"{GitHubErrorDocsBaseUrl}#{val.ToLowerInvariant()}";
            }
        }

        return map;
    }

    /// <summary>
    /// Returns the static external GitHub reference URL for a known <c>SF-*</c> error code (or symbolic code),
    /// resolving strictly from the pre-built constant catalog so untrusted query strings never enter the redirect URL.
    /// </summary>
    public static string GetDocsUrl(string? code = null)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            return GitHubErrorDocsBaseUrl;
        }

        var trimmed = code.Trim();
        if (BySymbolicCode.TryGetValue(trimmed, out var mapped) && DocsUrlByCanonicalCode.TryGetValue(mapped, out var mappedUrl))
        {
            return mappedUrl;
        }

        return DocsUrlByCanonicalCode.TryGetValue(trimmed, out var canonicalUrl)
            ? canonicalUrl
            : GitHubErrorDocsBaseUrl;
    }

    internal static bool HasSymbolicCode(string? symbolicCode)
        => !string.IsNullOrWhiteSpace(symbolicCode) && BySymbolicCode.ContainsKey(symbolicCode.Trim());

    public static string Resolve(string? symbolicCode, int statusCode, string? routePath = null)
    {
        var path = (routePath ?? string.Empty).ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(symbolicCode))
        {
            var trimmedCode = symbolicCode.Trim();
            if (string.Equals(trimmedCode, "rate_limited", StringComparison.OrdinalIgnoreCase)
                && path.Contains("/seerr/", StringComparison.Ordinal))
            {
                return SeerrRateLimited;
            }

            if (BySymbolicCode.TryGetValue(trimmedCode, out var mapped))
            {
                return mapped;
            }
        }

        if (path.Contains("/api/v1/", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                400 => BadRequestPayload,
                401 => ClientApiAuthRequired,
                403 => ClientApiScopeDisabled,
                404 => NotFoundGeneric,
                429 => ClientApiRateLimited,
                _ => InternalServerError,
            };
        }
        if (path.Contains("/auth/tvpair/", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                400 => BadRequestPayload,
                401 => HouseholdSignInRequired,
                403 => ForbiddenGeneric,
                404 => NotFoundGeneric,
                429 => LoginRateLimited,
                _ => InternalServerError,
            };
        }

        if (path.Contains("/passkeys", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                400 => BadRequestPayload,
                401 => PasskeyVerificationFailed,
                403 => PasskeyDisabled,
                404 => NotFoundGeneric,
                429 => LoginRateLimited,
                _ => InternalServerError,
            };
        }

        if (path.Contains("/seerr/", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                401 => HouseholdSignInRequired,
                403 => SeerrForbidden,
                429 => SeerrQuotaExceeded,
                504 => SeerrTimeout,
                >= 500 => SeerrUnreachable,
                _ => SeerrRequestFailed,
            };
        }

        if (path.Contains("/oidc/", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                401 or 403 => OidcAccountNotApproved,
                400 => OidcStateInvalidOrExpired,
                _ => OidcTokenExchangeFailed,
            };
        }

        if (path.Contains("/guest", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                429 => GuestPassRateLimited,
                403 => GuestPassRestricted,
                _ => GuestPassInvalidOrExpired,
            };
        }

        if (path.Contains("/watchparty", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                404 => WatchPartyNotFound,
                403 => WatchPartyForbidden,
                _ => WatchPartyError,
            };
        }

        if (path.Contains("/profiles", StringComparison.Ordinal))
        {
            return statusCode switch
            {
                404 => ProfileNotFound,
                409 => ProfileUnlinked,
                429 => PinLockedOut,
                403 => PinInvalid,
                _ => ProfileValidationFailed,
            };
        }

        if (path.Contains("/adminconfig", StringComparison.Ordinal))
        {
            return statusCode == 403 ? AdminRequired : ConfigValidationFailed;
        }

        if (path.Contains("/hub/bootstrap", StringComparison.Ordinal))
        {
            return statusCode == 401 ? HouseholdSignInRequired : HubBootstrapFailed;
        }

        return statusCode switch
        {
            400 => BadRequestPayload,
            401 => HouseholdSignInRequired,
            403 => ForbiddenGeneric,
            404 => NotFoundGeneric,
            429 => RateLimitedGeneric,
            _ => InternalServerError,
        };
    }
}

/// <summary>
/// Automatically enriches all non-2xx JSON responses on <c>StreamFlixController</c> with a canonical
/// <c>errorCode</c> (<c>SF-xxx-NNN</c>) while preserving every existing response property intact.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class StreamFlixErrorEnvelopeAttribute : ResultFilterAttribute
{
    public override void OnResultExecuting(ResultExecutingContext context)
    {
        if (context.Result is not ObjectResult objResult || objResult.Value == null)
        {
            base.OnResultExecuting(context);
            return;
        }

        var statusCode = objResult.StatusCode ?? context.HttpContext.Response.StatusCode;
        var val = objResult.Value;
        if (val is string || val is byte[] || val is IDictionary<string, object?>)
        {
            base.OnResultExecuting(context);
            return;
        }

        var props = val.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance);
        if (props.Length == 0)
        {
            base.OnResultExecuting(context);
            return;
        }

        bool? okField = null;
        string? symbolicCode = null;
        string? kindField = null;
        var hasErrorCodeAlready = false;
        var hasHttpStatusAlready = false;

        foreach (var p in props)
        {
            if (string.Equals(p.Name, "errorCode", StringComparison.OrdinalIgnoreCase))
            {
                hasErrorCodeAlready = true;
            }
            else if (string.Equals(p.Name, "httpStatus", StringComparison.OrdinalIgnoreCase))
            {
                hasHttpStatusAlready = true;
            }
            else if (string.Equals(p.Name, "code", StringComparison.OrdinalIgnoreCase))
            {
                symbolicCode = p.GetValue(val) as string;
            }
            else if (string.Equals(p.Name, "kind", StringComparison.OrdinalIgnoreCase))
            {
                kindField = p.GetValue(val) as string;
            }
            else if (string.Equals(p.Name, "ok", StringComparison.OrdinalIgnoreCase) && p.GetValue(val) is bool b1)
            {
                okField = b1;
            }
            else if (string.Equals(p.Name, "verified", StringComparison.OrdinalIgnoreCase) && p.GetValue(val) is bool b2 && okField == null)
            {
                okField = b2;
            }
        }

        var isNormalNegativeLookup = statusCode < 400
            && string.IsNullOrEmpty(symbolicCode)
            && string.Equals(kindField, "none", StringComparison.OrdinalIgnoreCase);
        var isErrorPayload = statusCode >= 400 || (okField == false && !isNormalNegativeLookup);
        if (!isErrorPayload || (hasErrorCodeAlready && hasHttpStatusAlready))
        {
            base.OnResultExecuting(context);
            return;
        }

        var dict = new Dictionary<string, object?>(props.Length + 3, StringComparer.Ordinal);
        foreach (var p in props)
        {
            if (!p.CanRead || p.GetIndexParameters().Length > 0)
            {
                continue;
            }

            var explicitJsonName = p.GetCustomAttribute<JsonPropertyNameAttribute>()?.Name;
            var camelName = !string.IsNullOrWhiteSpace(explicitJsonName)
                ? explicitJsonName!
                : JsonNamingPolicy.CamelCase.ConvertName(p.Name);
            dict[camelName] = p.GetValue(val);
        }

        if (!dict.ContainsKey("code") && !string.IsNullOrEmpty(symbolicCode))
        {
            dict["code"] = symbolicCode;
        }

        if (!hasErrorCodeAlready)
        {
            dict["errorCode"] = StreamFlixErrorCodes.Resolve(
                symbolicCode,
                statusCode >= 400 ? statusCode : 400,
                context.HttpContext.Request.Path.Value);
        }

        if (!hasHttpStatusAlready)
        {
            dict["httpStatus"] = statusCode >= 400 ? statusCode : 200;
        }

        objResult.Value = dict;

        base.OnResultExecuting(context);
    }
}

/// <summary>
/// Blocks cross-site / cross-origin state-changing requests (<c>POST</c>, <c>PUT</c>, <c>DELETE</c>, <c>PATCH</c>)
/// against <c>/StreamFlix/*</c> endpoints — protecting LAN-bypassed households, OIDC handoff cookies, and Guest Pass cookies against CSRF.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class StreamFlixSameOriginGuardAttribute : ActionFilterAttribute
{
    public override void OnActionExecuting(ActionExecutingContext context)
    {
        var req = context.HttpContext.Request;
        if (HttpMethods.IsGet(req.Method) || HttpMethods.IsHead(req.Method) || HttpMethods.IsOptions(req.Method))
        {
            base.OnActionExecuting(context);
            return;
        }

        var remoteIp = context.HttpContext.Connection?.RemoteIpAddress;
        var cfg = Plugin.Instance?.Configuration;
        var allowTailscale = cfg?.TreatTailscaleAsLocalLan ?? true;
        var trustedForwardedHost = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, allowTailscale)
            ? req.Headers["X-Forwarded-Host"].ToString()
            : string.Empty;
        var originHdr = req.Headers["Origin"].ToString();

        var hasCustomAuthHeader = HasCustomAuthHeader(req.Headers);

        var isAllowlistedCustomClientPost = cfg is { EnableCustomClientApi: true }
            && req.Path.Value != null
            && req.Path.Value.Contains("/StreamFlix/Api/v1/", StringComparison.OrdinalIgnoreCase)
            && IsExplicitlyAllowedClientOrigin(originHdr, cfg.CustomClientAllowedOrigins)
            && (hasCustomAuthHeader
                || req.Path.Value.Contains("/StreamFlix/Api/v1/Auth/", StringComparison.OrdinalIgnoreCase));

        if (!isAllowlistedCustomClientPost && !IsSameOriginOrNativeRequest(
            req.Host.Value,
            trustedForwardedHost,
            originHdr,
            req.Headers["Sec-Fetch-Site"].ToString(),
            req.Headers["User-Agent"].ToString(),
            req.Headers["Referer"].ToString(),
            req.ContentType,
            hasCustomAuthHeader))
        {
            context.Result = new ObjectResult(new
            {
                ok = false,
                verified = false,
                code = "cross_origin_forbidden",
                errorCode = StreamFlixErrorCodes.CrossOriginForbidden,
                message = "Cross-origin state-changing request rejected for security.",
            })
            {
                StatusCode = StatusCodes.Status403Forbidden,
            };
            return;
        }

        base.OnActionExecuting(context);
    }

    private static readonly Regex SmartTvEmbeddedShellUaRegex = new(
        @"\b(Web0S|WebOS|NetCast|SMART-TV|SmartTV|Tizen|HbbTV)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(100));

    // Origin: null is only trusted from packaged TV app runtimes (LG WebAppManager, Tizen .wgt shells),
    // never from standalone TV web browsers where any visited site can frame a sandboxed iframe.
    private static readonly Regex SmartTvPackagedAppUaRegex = new(
        @"\b(WebAppManager|Tizen)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex SmartTvStandaloneBrowserUaRegex = new(
        @"\b(LG\s*Browser|SamsungBrowser|Odin|Vewd|OMI|Opera|OPR|Silk|Firefox|Whale)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(100));

    public static bool HasCustomAuthHeader(IHeaderDictionary headers) =>
        !string.IsNullOrWhiteSpace(headers["Authorization"])
        || !string.IsNullOrWhiteSpace(headers["X-Emby-Authorization"])
        || !string.IsNullOrWhiteSpace(headers["X-Emby-Token"])
        || !string.IsNullOrWhiteSpace(headers["X-MediaBrowser-Token"])
        || !string.IsNullOrWhiteSpace(headers["X-StreamFlix-Session"]);

    public static bool IsSameOriginOrNativeRequest(
        string? requestHost,
        string? forwardedHost,
        string? originHeader,
        string? secFetchSiteHeader,
        string? userAgentHeader = null,
        string? refererHeader = null,
        string? contentTypeHeader = null,
        bool hasCustomAuthHeader = false)
    {
        var secSite = (secFetchSiteHeader ?? string.Empty).Trim();
        var origin = (originHeader ?? string.Empty).Trim();
        var reqHostClean = (requestHost ?? string.Empty).Trim();

        // Sandboxed cross-site iframes send literal "Origin: null". Only permit packaged Smart TV app runtimes
        // on non-simple JSON / token-header requests with an empty or same-host http(s) Referer.
        if (string.Equals(origin, "null", StringComparison.OrdinalIgnoreCase))
        {
            return IsAllowedSmartTvNullOrigin(
                userAgentHeader,
                refererHeader,
                reqHostClean,
                forwardedHost,
                contentTypeHeader,
                hasCustomAuthHeader);
        }

        if (string.Equals(secSite, "cross-site", StringComparison.OrdinalIgnoreCase))
        {
            // Hosted Smart TV WebView shells (e.g. jellyfin-webos running on file://) embed the same-origin
            // Jellyfin web app inside an iframe. Over HTTPS, Chromium reports Sec-Fetch-Site: cross-site
            // due to the file:// ancestor even though Origin and Referer strictly match this Jellyfin host.
            if (string.IsNullOrWhiteSpace(userAgentHeader)
                || !SmartTvEmbeddedShellUaRegex.IsMatch(userAgentHeader)
                || string.IsNullOrEmpty(origin)
                || !Uri.TryCreate(origin, UriKind.Absolute, out var tvOriginUri)
                || !IsHttpScheme(tvOriginUri)
                || !MatchesRequestOrForwardedHost(tvOriginUri, reqHostClean, forwardedHost))
            {
                return false;
            }

            return IsEmptyOrSameHostHttpReferer(refererHeader, reqHostClean, forwardedHost);
        }

        if (string.IsNullOrEmpty(origin))
        {
            return true;
        }

        // Native desktop/mobile WebView shells (e.g. JMP file://, qrc://, capacitor://, tauri://)
        if (origin.StartsWith("file:", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("qrc:", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("app:", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("capacitor:", StringComparison.OrdinalIgnoreCase)
            || origin.StartsWith("tauri:", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (!Uri.TryCreate(origin, UriKind.Absolute, out var originUri))
        {
            return false;
        }

        var originAuth = originUri.Authority;
        if (MatchesRequestOrForwardedHost(originUri, reqHostClean, forwardedHost))
        {
            return true;
        }

        return string.IsNullOrEmpty(reqHostClean) && !string.IsNullOrEmpty(originAuth);
    }

    private static bool IsAllowedSmartTvNullOrigin(
        string? userAgentHeader,
        string? refererHeader,
        string reqHostClean,
        string? forwardedHost,
        string? contentTypeHeader,
        bool hasCustomAuthHeader)
    {
        if (string.IsNullOrWhiteSpace(userAgentHeader)
            || !SmartTvEmbeddedShellUaRegex.IsMatch(userAgentHeader)
            || !SmartTvPackagedAppUaRegex.IsMatch(userAgentHeader)
            || SmartTvStandaloneBrowserUaRegex.IsMatch(userAgentHeader))
        {
            return false;
        }

        if (!hasCustomAuthHeader && !IsJsonContentType(contentTypeHeader))
        {
            return false;
        }

        return IsEmptyOrSameHostHttpReferer(refererHeader, reqHostClean, forwardedHost);
    }

    private static bool IsJsonContentType(string? contentTypeHeader)
    {
        if (string.IsNullOrWhiteSpace(contentTypeHeader))
        {
            return false;
        }

        var mediaType = contentTypeHeader.Split(';')[0].Trim();
        return string.Equals(mediaType, "application/json", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsEmptyOrSameHostHttpReferer(string? refererHeader, string reqHostClean, string? forwardedHost)
    {
        var refClean = (refererHeader ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(refClean))
        {
            return true;
        }

        return Uri.TryCreate(refClean, UriKind.Absolute, out var refUri)
            && IsHttpScheme(refUri)
            && MatchesRequestOrForwardedHost(refUri, reqHostClean, forwardedHost);
    }

    private static bool IsHttpScheme(Uri uri) =>
        string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
        || string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);

    private static bool MatchesRequestOrForwardedHost(Uri candidateUri, string reqHostClean, string? forwardedHost)
    {
        if (!string.IsNullOrEmpty(reqHostClean) && AuthoritiesMatch(candidateUri, reqHostClean))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(forwardedHost))
        {
            foreach (var fh in forwardedHost.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (AuthoritiesMatch(candidateUri, fh))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static bool AuthoritiesMatch(Uri originUri, string candidateHostPort)
    {
        if (string.Equals(originUri.Authority, candidateHostPort, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        // Handle default port normalization when proxy strips :443 or :80 from Host header
        if (originUri.IsDefaultPort && string.Equals(originUri.Host, candidateHostPort, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (Uri.TryCreate($"{originUri.Scheme}://{candidateHostPort}", UriKind.Absolute, out var candUri))
        {
            return string.Equals(originUri.Host, candUri.Host, StringComparison.OrdinalIgnoreCase)
                && originUri.Port == candUri.Port;
        }

        return false;
    }

    public static bool IsExplicitlyAllowedClientOrigin(string? originHeader, IReadOnlyList<string>? allowedOrigins)
    {
        var rawOrigin = NormalizeOriginEntry(originHeader);
        if (string.IsNullOrEmpty(rawOrigin) || allowedOrigins == null || allowedOrigins.Count == 0)
        {
            return false;
        }

        foreach (var entry in allowedOrigins)
        {
            var norm = NormalizeOriginEntry(entry);
            if (!string.IsNullOrEmpty(norm) && string.Equals(rawOrigin, norm, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    public static string NormalizeOriginEntry(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var trimmed = raw.Trim().TrimEnd('/');
        if (trimmed == "*" || string.Equals(trimmed, "null", StringComparison.OrdinalIgnoreCase))
        {
            return string.Empty;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var u))
        {
            return string.Empty;
        }

        var scheme = u.Scheme.ToLowerInvariant();
        if (scheme is not ("https" or "http" or "tauri" or "capacitor" or "app"))
        {
            return string.Empty;
        }

        if (!string.IsNullOrEmpty(u.UserInfo) || !string.IsNullOrEmpty(u.Query) || !string.IsNullOrEmpty(u.Fragment))
        {
            return string.Empty;
        }

        return u.IsDefaultPort
            ? $"{scheme}://{u.Host.ToLowerInvariant()}"
            : $"{scheme}://{u.Host.ToLowerInvariant()}:{u.Port}";
    }
}
