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
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
#else
using JUser = Jellyfin.Data.Entities.User;
#endif

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// Per-Profile UI Preferences & Binary Custom Photo Avatars
public partial class StreamFlixController
{
    [HttpPost("Profiles/{profileId}/UiPreferences")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> SaveProfileUiPreferences([FromRoute] string profileId, [FromBody] SaveProfileUiPreferencesRequest? request)
    {
        SetNoStoreSecurityHeaders();
        if (request == null)
        {
            return BadRequest(new { ok = false, message = "Missing preferences payload." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "guest_pass_restricted",
                message = "Temporary Guest Pass sessions cannot overwrite household profile layout preferences.",
            });
        }

        await SyncLock.WaitAsync().ConfigureAwait(false);
        StreamFlixProfileConfig? profile;
        try
        {
            profile = FindProfile(config, profileId);
            if (profile == null)
            {
                return NotFound(new { ok = false, code = "profile_not_found", message = "Profile not found." });
            }

            JUser? linkedUser = null;
            var isAdminUser = StreamFlixStartupTask.IsOwnerProfile(profile);
            if (!string.IsNullOrWhiteSpace(profile.JellyfinUserId) && Guid.TryParse(profile.JellyfinUserId, out var uid))
            {
                linkedUser = _userManager.GetUserById(uid);
                if (linkedUser != null)
                {
                    isAdminUser = StreamFlixStartupTask.IsUserAdminCompat(linkedUser);
                }
            }

            var effectiveAdmin = IsEffectiveActiveAdmin(caller);
            if (!effectiveAdmin)
            {
                // SEC-02: Enforce the same ownership, Kids, Admin & Account Lock protections as SaveProfile
                if (isAdminUser || IsProfileLinkedToAdmin(profile))
                {
                    return StatusCode(403, new { ok = false, code = "admin_required", message = "Switch to an administrator profile first to edit an administrator profile's preferences." });
                }

                if (profile.IsKids)
                {
                    return StatusCode(403, new { ok = false, code = "admin_required", message = "Only an administrator can edit a Kids profile's preferences." });
                }

                if (!CanCallerActivateProfile(config, profile, linkedUser, isAdminUser: false, caller, out var denyErr))
                {
                    return denyErr!;
                }

                if (caller.JellyfinUser == null || linkedUser == null || caller.JellyfinUser.Id != linkedUser.Id)
                {
                    return StatusCode(403, new { ok = false, code = "profile_account_mismatch", message = "Switch into this profile first before editing its preferences." });
                }

                var lockErr = CheckGoogleLock(config, profile, caller);
                if (lockErr != null)
                {
                    return lockErr;
                }
            }

            if (request.ResetToDefault)
            {
                profile.UiPrefsCustomized = false;
                profile.VisualPresetOverride = string.Empty;
                profile.CardDensityOverride = string.Empty;
                profile.UiScaleOverride = string.Empty;
                profile.UiLanguageOverride = string.Empty;
                profile.CardBadgeStyleOverride = string.Empty;
                profile.CustomHomeRowOrder = new List<string>();
                profile.CustomHomeHiddenRows = new List<string>();
                profile.CustomNavHiddenBuiltIns = new List<string>();
                profile.CustomNavLibraryIds = new List<string>();
                profile.CustomNavOrder = new List<string>();
                profile.CustomNavLibrariesConfigured = false;
            }
            else
            {
                profile.UiPrefsCustomized = true;
                if (request.VisualPreset != null)
                {
                    profile.VisualPresetOverride = string.IsNullOrWhiteSpace(request.VisualPreset)
                        ? string.Empty
                        : NormalizeVisualPreset(request.VisualPreset);
                }

                if (request.CardDensity != null)
                {
                    profile.CardDensityOverride = string.IsNullOrWhiteSpace(request.CardDensity)
                        ? string.Empty
                        : NormalizeCardDensity(request.CardDensity);
                }

                if (request.UiScale != null)
                {
                    profile.UiScaleOverride = string.IsNullOrWhiteSpace(request.UiScale)
                        ? string.Empty
                        : NormalizeUiScale(request.UiScale);
                }

                if (request.UiLanguage != null)
                {
                    profile.UiLanguageOverride = string.IsNullOrWhiteSpace(request.UiLanguage)
                        ? string.Empty
                        : NormalizeUiLanguage(request.UiLanguage);
                }

                if (request.CardBadgeStyle != null)
                {
                    profile.CardBadgeStyleOverride = string.IsNullOrWhiteSpace(request.CardBadgeStyle)
                        ? string.Empty
                        : NormalizeCardBadgeStyle(request.CardBadgeStyle);
                }

                if (request.HomeRowOrder != null)
                {
                    profile.CustomHomeRowOrder = NormalizeHomeRowIds(request.HomeRowOrder);
                }

                if (request.HomeHiddenRows != null)
                {
                    profile.CustomHomeHiddenRows = NormalizeHomeRowIds(request.HomeHiddenRows);
                }

                if (request.NavHiddenBuiltIns != null)
                {
                    profile.CustomNavHiddenBuiltIns = NormalizeNavHiddenBuiltIns(request.NavHiddenBuiltIns);
                }

                if (request.NavLibraryIds != null)
                {
                    profile.CustomNavLibraryIds = request.NavLibraryIds
                        .Where(x => !string.IsNullOrWhiteSpace(x))
                        .Select(x => x.Trim())
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .Take(64)
                        .ToList();
                    profile.CustomNavLibrariesConfigured = request.NavLibrariesConfigured ?? true;
                }

                if (request.NavOrder != null)
                {
                    profile.CustomNavOrder = NormalizeNavOrderIds(request.NavOrder);
                }

                if (request.AutoSkipIntroMode != null)
                {
                    profile.AutoSkipIntroMode = NormalizeAutoSkipIntroMode(request.AutoSkipIntroMode);
                }

                if (request.AutoplayNextEpisode.HasValue)
                {
                    profile.AutoplayNextEpisode = request.AutoplayNextEpisode.Value;
                }

                if (request.AutoplayPreviews.HasValue)
                {
                    profile.AutoplayPreviews = request.AutoplayPreviews.Value;
                }
            }

            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        return Ok(new
        {
            ok = true,
            profile = MapProfilePublic(config, profile, caller),
        });
    }

    [HttpGet("Profiles/{profileId}/Avatar")]
    [AllowAnonymous]
    public async Task<IActionResult> GetProfileAvatar([FromRoute] string profileId, [FromQuery] string? t = null)
    {
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var profile = FindProfile(config, profileId);
        // Native <img> loads carry no session headers; a scoped HMAC capability token (?t=) authorizes them instead.
        var hasValidCapabilityToken = !string.IsNullOrWhiteSpace(t)
            && profile != null
            && profile.UseCustomAvatarImage
            && StreamFlixSessionService.ValidateProfileAvatarToken(config, profile.Id, profile.AvatarImageTag, t);
        if (!HasHouseholdAccess(config, caller) && !hasValidCapabilityToken)
        {
            SetNoStoreSecurityHeaders();
            return GoogleRequired(config);
        }

        if (profile == null || !profile.UseCustomAvatarImage || Plugin.Instance == null)
        {
            SetNoStoreSecurityHeaders();
            return NotFound();
        }

        if (IsGuestSession(caller) && !string.Equals(profile.Id, caller.Session?.LockedProfileId, StringComparison.Ordinal))
        {
            SetNoStoreSecurityHeaders();
            return StatusCode(403);
        }

        // Non-admin direct Jellyfin callers (session or raw token) without a scoped capability token can only read their own profile's avatar.
        if (!hasValidCapabilityToken
            && !IsEffectiveActiveAdmin(caller)
            && IsOwnProfileScopedJellyfinCaller(config, caller)
            && !IsProfileLinkedToUserId(profile, ResolveScopedJellyfinUserId(caller)))
        {
            SetNoStoreSecurityHeaders();
            return StatusCode(403);
        }

        if (!Plugin.Instance.TryReadProfileAvatarBytes(profile.Id, out var bytes, out var contentType, out var etag))
        {
            SetNoStoreSecurityHeaders();
            return NotFound();
        }

        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["X-Frame-Options"] = "DENY";
        Response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        Response.Headers["Cache-Control"] = "private, no-cache";
        Response.Headers["ETag"] = etag;
        var inm = Request.Headers["If-None-Match"].ToString();
        if (!string.IsNullOrEmpty(inm) && inm.Contains(etag, StringComparison.Ordinal))
        {
            return StatusCode(StatusCodes.Status304NotModified);
        }

        return File(bytes, contentType);
    }

    [HttpPost("Profiles/{profileId}/Avatar")]
    [AllowAnonymous]
    [RequestSizeLimit(1_048_576)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> UploadProfileAvatar([FromRoute] string profileId, [FromBody] UploadProfileAvatarRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Guest Pass sessions cannot change profile avatars." });
        }

        var rawData = (request?.DataUrl ?? string.Empty).Trim();
        var commaIdx = rawData.IndexOf(',', StringComparison.Ordinal);
        var b64 = commaIdx >= 0 ? rawData.Substring(commaIdx + 1).Trim() : rawData;
        if (string.IsNullOrEmpty(b64) || b64.Length > 360000)
        {
            return BadRequest(new { ok = false, message = "Avatar image must be a valid PNG, JPEG, or WebP under 256 KB." });
        }

        byte[] decoded;
        try
        {
            decoded = Convert.FromBase64String(b64);
        }
        catch
        {
            return BadRequest(new { ok = false, message = "Invalid base64 image payload." });
        }

        if (!Plugin.TryValidateAvatarImageBytes(decoded, out _, out _))
        {
            return BadRequest(new { ok = false, message = "Unsupported image format. Only PNG, JPEG, and WebP images are allowed." });
        }

        await SyncLock.WaitAsync().ConfigureAwait(false);
        StreamFlixProfileConfig? profile;
        try
        {
            profile = FindProfile(config, profileId);
            if (profile == null)
            {
                return NotFound(new { ok = false, code = "profile_not_found", message = "Profile not found." });
            }

            var denyErr = AuthorizeProfileAvatarMutation(config, caller, profile, request?.CurrentPin, "uploading a photo");
            if (denyErr != null)
            {
                return denyErr;
            }

            var tag = Plugin.Instance?.SaveProfileAvatarBytes(profile.Id, decoded);
            if (string.IsNullOrEmpty(tag))
            {
                return BadRequest(new { ok = false, message = "Could not store profile avatar image." });
            }

            profile.UseCustomAvatarImage = true;
            profile.AvatarImageTag = tag;
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        return Ok(new
        {
            ok = true,
            avatarImageTag = profile.AvatarImageTag,
            profile = MapProfilePublic(config, profile, caller),
        });
    }

    [HttpPost("Profiles/{profileId}/Avatar/Clear")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ClearProfileAvatar([FromRoute] string profileId, [FromBody] ClearProfileAvatarRequest? request = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Guest Pass sessions cannot change profile avatars." });
        }

        await SyncLock.WaitAsync().ConfigureAwait(false);
        StreamFlixProfileConfig? profile;
        try
        {
            profile = FindProfile(config, profileId);
            if (profile == null)
            {
                return NotFound(new { ok = false, code = "profile_not_found", message = "Profile not found." });
            }

            var denyErr = AuthorizeProfileAvatarMutation(config, caller, profile, request?.CurrentPin, "removing its photo");
            if (denyErr != null)
            {
                return denyErr;
            }

            profile.UseCustomAvatarImage = false;
            profile.AvatarImageTag = string.Empty;
            Plugin.Instance?.DeleteProfileAvatarBytes(profile.Id);
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        return Ok(new
        {
            ok = true,
            avatarImageTag = string.Empty,
            profile = MapProfilePublic(config, profile, caller),
        });
    }

    private static string ComputeAvatarToken(PluginConfiguration config, StreamFlixProfileConfig p) =>
        p.UseCustomAvatarImage && !string.IsNullOrWhiteSpace(p.AvatarImageTag)
            ? StreamFlixSessionService.ComputeProfileAvatarToken(config, p.Id, p.AvatarImageTag)
            : string.Empty;

    /// <summary>
    /// Shared authorization for avatar upload/clear. Returns null when allowed, otherwise the deny result.
    /// </summary>
    private ObjectResult? AuthorizeProfileAvatarMutation(PluginConfiguration config, CallerContext caller, StreamFlixProfileConfig profile, string? currentPin, string action)
    {
        if (IsEffectiveActiveAdmin(caller))
        {
            return null;
        }

        var adminRequired = StatusCode(403, new { ok = false, code = "admin_required", message = "Only an administrator can modify this profile's avatar." });
        if (IsProfileLinkedToAdmin(profile))
        {
            return caller.IsAdmin
                ? CheckGoogleLock(config, profile, caller) ?? CheckPin(profile, currentPin ?? string.Empty)
                : adminRequired;
        }

        if (profile.IsKids)
        {
            return adminRequired;
        }

        var linkedUser = (!string.IsNullOrWhiteSpace(profile.JellyfinUserId) && Guid.TryParse(profile.JellyfinUserId, out var uid))
            ? _userManager.GetUserById(uid)
            : null;
        if (!CanCallerActivateProfile(config, profile, linkedUser, isAdminUser: false, caller, out var activateErr))
        {
            return activateErr ?? adminRequired;
        }

        if (caller.JellyfinUser == null || linkedUser == null || caller.JellyfinUser.Id != linkedUser.Id)
        {
            return StatusCode(403, new { ok = false, code = "profile_account_mismatch", message = $"Switch into this profile before {action}." });
        }

        return CheckGoogleLock(config, profile, caller) ?? CheckPin(profile, currentPin ?? string.Empty);
    }
}
