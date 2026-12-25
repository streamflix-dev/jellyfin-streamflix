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


// Temporary Guest Passes, QR Share Links & Scoped Handoff Sessions
public partial class StreamFlixController
{
    [HttpGet("GuestPasses")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ListGuestPasses()
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!CanCallerManageGuestPasses(config, caller))
        {
            return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to manage Guest Passes." });
        }

        List<string> prunedIds;
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (PruneDeadGuestPassesNoLock(config, out prunedIds) > 0)
            {
                Plugin.Instance?.SaveConfiguration();
            }
        }
        finally
        {
            SyncLock.Release();
        }

        foreach (var gpId in prunedIds)
        {
            await RevokeGuestJellyfinSessionsAsync(gpId).ConfigureAwait(false);
        }

        var (eligibleProfiles, defaultGuestProfileId, canUseAutoGuest) = ResolveGuestPassProfileOptions(config, caller);
        var passes = (config.GuestPasses?.ToArray() ?? Array.Empty<StreamFlixGuestPass>())
            .Where(p => p != null && CanCallerManageGuestPassEntry(config, caller, p))
            .OrderByDescending(p => p.CreatedAtUtc, StringComparer.Ordinal)
            .Select(p => MapGuestPassAdmin(config, p))
            .ToList();

        return Ok(new
        {
            passes,
            eligibleProfiles,
            defaultGuestProfileId,
            canUseAutoGuest,
        });
    }

    [HttpPost("GuestPasses/Create")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CreateGuestPass([FromBody] CreateGuestPassRequest? request)
    {
        SetNoStoreSecurityHeaders();
        if (request == null)
        {
            return BadRequest(new { message = "Missing Guest Pass request." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!CanCallerManageGuestPasses(config, caller))
        {
            return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to create Guest Passes." });
        }

        if (!config.EnableGuestPasses)
        {
            return BadRequest(new { code = "guest_passes_disabled", message = "Temporary Guest Passes are turned off in StreamFlix settings." });
        }

        // Validate the Watch Party room before persisting so an ended room never leaves an orphaned pass behind.
        string? cleanWpRoom = null;
        var wpItemId = string.Empty;
        var wpItemName = string.Empty;
        if (!string.IsNullOrWhiteSpace(request.WatchPartyRoomId))
        {
            cleanWpRoom = StreamFlixWatchPartyService.SanitizeRoomCode(request.WatchPartyRoomId);
            var roomError = ResolveGuestPassWatchPartyRoom(cleanWpRoom, out wpItemId, out wpItemName);
            if (roomError != null)
            {
                return roomError;
            }
        }

        await SyncProfilesAsync(config, force: false).ConfigureAwait(false);

        StreamFlixProfileConfig? profile;
        var createdAutoGuestProfile = false;
        if (IsAutoGuestProfileRequest(request.ProfileId))
        {
            // Gate before provisioning: auto-guest may create a Jellyfin user and persist config.
            if (!CanCallerUseAutoGuest(config, caller))
            {
                return StatusCode(403, new
                {
                    code = "guest_pass_permission_required",
                    message = "Only administrators and library-unrestricted Guest Pass managers can use the automatic Guest profile. Select an eligible profile instead.",
                });
            }

            var (resolvedGuest, createdNew, provisionErr) = await EnsureOrResolveAutoGuestProfileAsync(config).ConfigureAwait(false);
            if (resolvedGuest == null)
            {
                return StatusCode(500, new { code = "guest_user_unavailable", message = provisionErr ?? "Could not create or link the external Guest account." });
            }

            profile = resolvedGuest;
            createdAutoGuestProfile = createdNew;
        }
        else
        {
            profile = FindProfile(config, request.ProfileId);
            if (profile == null)
            {
                return NotFound(new { message = "Selected profile was not found." });
            }
        }

        if (IsProfileLinkedToAdmin(profile))
        {
            return BadRequest(new
            {
                code = "admin_profile_forbidden",
                message = "Guest Passes can only be created for non-administrator profiles. Select or create a standard viewer/Guest profile.",
            });
        }

        if (!CanCallerManageGuestPassTarget(config, caller, profile))
        {
            return StatusCode(403, new
            {
                code = "guest_pass_permission_required",
                message = "Only administrators can create Guest Passes for PIN-locked, account-locked, external, or broader-library profiles.",
            });
        }

        var isWatchPartyPass = !string.IsNullOrEmpty(cleanWpRoom);
        var hours = isWatchPartyPass
            ? Math.Clamp(request.DurationHours <= 0 ? 2 : request.DurationHours, 1, 6)
            : Math.Clamp(request.DurationHours <= 0 ? 24 : request.DurationHours, 1, 720);
        var maxRedemptions = Math.Clamp(request.MaxRedemptions, 0, 100);
        var rawLabel = StreamFlixSessionService.SanitizeForLog((request.Label ?? string.Empty).Trim(), 48);

        var now = DateTimeOffset.UtcNow;
        var pass = new StreamFlixGuestPass
        {
            Id = "gp_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(5)).ToLowerInvariant(),
            Label = string.IsNullOrEmpty(rawLabel) ? $"{profile.Name} Pass" : rawLabel,
            ProfileId = profile.Id,
            ProfileNameSnapshot = profile.Name,
            CreatedAtUtc = now.ToString("O"),
            ExpiresAtUtc = now.AddHours(hours).ToString("O"),
            MaxRedemptions = maxRedemptions,
            RedemptionCount = 0,
            Revoked = false,
            SecretNonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(18)),
            WatchPartyRoomId = cleanWpRoom ?? string.Empty,
            WatchPartyItemId = wpItemId,
            WatchPartyItemName = (wpItemName ?? string.Empty).Trim(),
        };

        string code;
        List<string> prunedCreateIds;
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            // Re-bind under SyncLock: the host may have changed or ended the room since the pre-check above,
            // and media-change rebinding (also under SyncLock) would otherwise miss this not-yet-inserted pass.
            if (isWatchPartyPass)
            {
                var roomError = ResolveGuestPassWatchPartyRoom(cleanWpRoom, out wpItemId, out wpItemName);
                if (roomError != null)
                {
                    return roomError;
                }

                pass.WatchPartyItemId = wpItemId;
                pass.WatchPartyItemName = (wpItemName ?? string.Empty).Trim();
            }

            config.GuestPasses ??= new List<StreamFlixGuestPass>();
            PruneDeadGuestPassesNoLock(config, out prunedCreateIds);
            var nextPasses = new List<StreamFlixGuestPass>(config.GuestPasses);
            var activeCount = nextPasses.Count(g => g != null && GetGuestPassStatus(g) == "active");
            if (activeCount >= MaxActiveGuestPasses)
            {
                return BadRequest(new { message = $"You already have {MaxActiveGuestPasses} active Guest Passes. Revoke old passes first." });
            }

            if (nextPasses.Count >= MaxStoredGuestPasses)
            {
                var removable = nextPasses
                    .Where(g => g != null && GetGuestPassStatus(g) != "active")
                    .OrderBy(g => g.CreatedAtUtc, StringComparer.Ordinal)
                    .Take((nextPasses.Count - MaxStoredGuestPasses) + 1)
                    .ToList();
                foreach (var old in removable)
                {
                    if (!string.IsNullOrWhiteSpace(old.Id))
                    {
                        prunedCreateIds.Add(old.Id);
                    }

                    nextPasses.Remove(old);
                }
            }

            nextPasses.Insert(0, pass);
            config.GuestPasses = nextPasses;
            code = StreamFlixSessionService.ComputeGuestPassCode(config, pass);
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        foreach (var gpId in prunedCreateIds)
        {
            await RevokeGuestJellyfinSessionsAsync(gpId).ConfigureAwait(false);
        }

        var shareUrl = BuildAbsoluteGuestPassUri(code);
        var qrSvg = StreamFlixQrCode.GenerateSvg(shareUrl);

        string? comboUrl = null;
        string? comboQrSvg = null;
        if (!string.IsNullOrEmpty(cleanWpRoom))
        {
            comboUrl = BuildGuestPassShareUrl(code, cleanWpRoom);
            comboQrSvg = StreamFlixQrCode.GenerateSvg(comboUrl, borderModules: 3, ariaLabel: "Guest Pass Watch Party QR Code");
        }

        var (nextEligible, nextDefaultGuestId, nextCanUseAutoGuest) = ResolveGuestPassProfileOptions(config, caller);
        return Ok(new
        {
            pass = MapGuestPassAdmin(config, pass),
            code,
            shareUrl,
            qrSvg,
            comboUrl,
            comboQrSvg,
            createdAutoGuestProfile,
            eligibleProfiles = nextEligible,
            defaultGuestProfileId = nextDefaultGuestId,
            canUseAutoGuest = nextCanUseAutoGuest,
        });
    }

    [HttpGet("GuestPasses/{id}/ShareInfo")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetGuestPassShareInfo([FromRoute] string id)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!CanCallerManageGuestPasses(config, caller))
        {
            return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to view Guest Pass QR codes." });
        }

        var pass = (config.GuestPasses?.ToArray() ?? Array.Empty<StreamFlixGuestPass>())
            .FirstOrDefault(g => g != null && string.Equals(g.Id, (id ?? string.Empty).Trim(), StringComparison.Ordinal));
        if (pass == null)
        {
            return NotFound(new { message = "Guest Pass not found." });
        }

        if (!CanCallerManageGuestPassEntry(config, caller, pass))
        {
            return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to view that Guest Pass." });
        }

        var code = StreamFlixSessionService.ComputeGuestPassCode(config, pass);
        var shareUrl = BuildGuestPassShareUrl(code, pass.WatchPartyRoomId);
        var qrSvg = StreamFlixQrCode.GenerateSvg(shareUrl);

        return Ok(new
        {
            pass = MapGuestPassAdmin(config, pass),
            code,
            shareUrl,
            qrSvg,
        });
    }

    [HttpPost("GuestPasses/Revoke")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> RevokeGuestPass([FromBody] RevokeGuestPassRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var passId = (request?.Id ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(passId))
        {
            return BadRequest(new { message = "Missing Guest Pass ID." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!CanCallerManageGuestPasses(config, caller))
        {
            return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to revoke Guest Passes." });
        }

        StreamFlixGuestPass? targetPass = null;
        List<string> prunedRevokeIds;
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var currentPasses = new List<StreamFlixGuestPass>(config.GuestPasses ?? new List<StreamFlixGuestPass>());
            targetPass = currentPasses
                .FirstOrDefault(g => g != null && string.Equals(g.Id, passId, StringComparison.Ordinal));
            if (targetPass == null)
            {
                return NotFound(new { message = "Guest Pass not found." });
            }

            if (!CanCallerManageGuestPassEntry(config, caller, targetPass))
            {
                return StatusCode(403, new { code = "guest_pass_permission_required", message = "This profile does not have permission to revoke that Guest Pass." });
            }

            currentPasses.Remove(targetPass);
            config.GuestPasses = currentPasses;
            PruneDeadGuestPassesNoLock(config, out prunedRevokeIds);
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        var terminatedSessions = await RevokeGuestJellyfinSessionsAsync(targetPass.Id).ConfigureAwait(false);
        foreach (var gpId in prunedRevokeIds)
        {
            terminatedSessions += await RevokeGuestJellyfinSessionsAsync(gpId).ConfigureAwait(false);
        }

        _logger.LogInformation("StreamFlix: deleted/revoked Guest Pass '{PassId}' ({Label}).", StreamFlixSessionService.SanitizeForLog(targetPass.Id), StreamFlixSessionService.SanitizeForLog(targetPass.Label));

        var passes = (config.GuestPasses?.ToArray() ?? Array.Empty<StreamFlixGuestPass>())
            .Where(p => p != null && CanCallerManageGuestPassEntry(config, caller, p))
            .OrderByDescending(p => p.CreatedAtUtc, StringComparer.Ordinal)
            .Select(p => MapGuestPassAdmin(config, p))
            .ToList();
        return Ok(new { revoked = true, deleted = true, terminatedSessions, passes });
    }

    [HttpGet("Guest/{code}")]
    [AllowAnonymous]
    public ActionResult StartGuestPassHandoff([FromRoute] string code, [FromQuery] string? watchparty = null, [FromQuery] string? wpitem = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var safeWebBase = ResolveSafeRelativeWebPath(null);
        var validWpCode = StreamFlixWatchPartyService.SanitizeRoomCode(watchparty);
        Guid? validWpItem = Guid.TryParse((wpitem ?? string.Empty).Trim(), out var parsedItem) ? parsedItem : null;

        if (!config.EnableGuestPasses)
        {
            return LocalRedirect(BuildGuestReturnUrl(safeWebBase, "Temporary Guest Passes are turned off on this server."));
        }

        var lockKey = "guest|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        using var attempt = StreamFlixSessionService.TryReserveGuestAttempt(lockKey, out var retryAfter);
        if (!attempt.Allowed)
        {
            var mins = Math.Max(1, ((int)Math.Ceiling(retryAfter.TotalSeconds) + 59) / 60);
            return LocalRedirect(BuildGuestReturnUrl(safeWebBase, $"Too many Guest Pass attempts. Please wait {mins} min and try again."));
        }

        if (!StreamFlixSessionService.TryVerifyGuestPassForRedemption(config, code, out var pass, out var failureReason)
            || pass == null)
        {
            attempt.RecordFailure();
            LogFail2BanAuthDenied("guest-pass", config);
            return LocalRedirect(BuildGuestReturnUrl(safeWebBase, failureReason));
        }

        attempt.RecordSuccess();

        var profile = FindProfile(config, pass.ProfileId);
        if (profile == null || IsProfileLinkedToAdmin(profile))
        {
            return LocalRedirect(BuildGuestReturnUrl(safeWebBase, "This Guest Pass is no longer linked to an eligible profile."));
        }

        if (!string.IsNullOrWhiteSpace(pass.WatchPartyRoomId))
        {
            validWpCode = pass.WatchPartyRoomId;
        }

        // Issue a 3-minute HttpOnly handoff cookie; RedemptionCount is only incremented when the real browser
        // calls POST /StreamFlix/Guest/Complete so chat preview / link-unfurler bots never burn redemptions.
        var handoffPayload = new StreamFlixSessionService.GuestHandoffPayload(
            PassId: pass.Id,
            Code: StreamFlixSessionService.ExtractGuestPassCode(code),
            CreatedAt: DateTimeOffset.UtcNow.ToString("O"));
        var signedCookie = StreamFlixSessionService.SignShortLivedPayload(
            config,
            StreamFlixSessionService.GuestHandoffTokenPurpose,
            handoffPayload,
            TimeSpan.FromSeconds(180));

        AppendHandoffCookie(
            StreamFlixSessionService.GuestHandoffCookieName,
            signedCookie,
            "/StreamFlix/Guest",
            TimeSpan.FromSeconds(180));

        return LocalRedirect(BuildGuestReturnUrl(safeWebBase, errorMessage: null, validWpCode, validWpItem));
    }

    [HttpPost("Guest/Complete")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CompleteGuestPassHandoff([FromBody] RedeemGuestPassRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var rawCookie = ReadHandoffCookie(StreamFlixSessionService.GuestHandoffCookieName);
        DeleteHandoffCookie(StreamFlixSessionService.GuestHandoffCookieName, "/StreamFlix/Guest");

        var handoff = StreamFlixSessionService.VerifyShortLivedPayload<StreamFlixSessionService.GuestHandoffPayload>(
            config,
            StreamFlixSessionService.GuestHandoffTokenPurpose,
            rawCookie);
        if (handoff == null || string.IsNullOrWhiteSpace(handoff.Code))
        {
            return StatusCode(401, new
            {
                verified = false,
                code = "guest_handoff_expired",
                message = "Guest Pass link session expired or cookies were blocked. Open the Guest Pass link again or enter the pass code.",
            });
        }

        return await RedeemGuestPassAndActivateAsync(config, handoff.Code, request).ConfigureAwait(false);
    }

    [HttpPost("Guest/Redeem")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> RedeemGuestPassByCode([FromBody] RedeemGuestPassRequest? request)
    {
        SetNoStoreSecurityHeaders();
        if (string.IsNullOrWhiteSpace(request?.Code))
        {
            return BadRequest(new { verified = false, message = "Enter your Guest Pass code or invite link." });
        }

        var config = Config;
        return await RedeemGuestPassAndActivateAsync(config, request!.Code, request).ConfigureAwait(false);
    }

    private int PruneDeadGuestPassesNoLock(PluginConfiguration config, out List<string> prunedIds)
    {
        prunedIds = new List<string>();
        var current = config.GuestPasses;
        if (current == null || current.Count == 0)
        {
            return 0;
        }

        var kept = new List<StreamFlixGuestPass>(current.Count);
        var removed = 0;
        foreach (var g in current)
        {
            if (g == null)
            {
                removed++;
                continue;
            }

            var status = GetGuestPassStatus(g);
            var dead = status == "revoked" || status == "expired";
            if (!dead)
            {
                var prof = FindProfile(config, g.ProfileId);
                dead = prof == null || IsProfileLinkedToAdmin(prof);
            }

            if (dead)
            {
                removed++;
                if (!string.IsNullOrWhiteSpace(g.Id))
                {
                    prunedIds.Add(g.Id);
                }
            }
            else
            {
                kept.Add(g);
            }
        }

        if (removed > 0)
        {
            config.GuestPasses = kept;
        }

        return removed;
    }

    private static bool IsGuestSession(CallerContext caller)
    {
        return !caller.IsAdmin
            && caller.Session != null
            && string.Equals(caller.Session.AuthKind, StreamFlixSessionService.AuthKindGuestPass, StringComparison.Ordinal);
    }

    internal static bool IsEffectiveActiveAdminForConfig(
        PluginConfiguration config,
        CallerContext caller,
        Func<StreamFlixProfileConfig, bool>? isAdminProfilePredicate = null)
    {
        if (caller.IsJellyfinAuthenticated && caller.JellyfinUser != null)
        {
            return StreamFlixStartupTask.IsUserAdminCompat(caller.JellyfinUser);
        }

        if (!caller.IsAdmin)
        {
            return false;
        }

        if (caller.IsJellyfinAuthenticated)
        {
            return true;
        }

        if (config.Profiles != null && config.Profiles.Count > 0)
        {
            var checkAdminProf = isAdminProfilePredicate ?? StreamFlixStartupTask.IsOwnerProfile;
            var adminProfiles = config.Profiles.Where(p => p != null && checkAdminProf(p)).ToList();
            if (adminProfiles.Count > 0 && adminProfiles.All(p => StreamFlixSessionService.IsConfiguredPin(p.PinCode)))
            {
                return false;
            }
        }

        return true;
    }

    private bool IsEffectiveActiveAdmin(CallerContext caller) =>
        IsEffectiveActiveAdminForConfig(Config, caller, IsProfileLinkedToAdmin);

    private bool IsProfileAllowedGuestPassManager(PluginConfiguration config, StreamFlixProfileConfig? profile)
    {
        if (profile == null || profile.IsKids || string.IsNullOrWhiteSpace(profile.Id) || IsProfileLinkedToAdmin(profile))
        {
            return false;
        }

        return (config.GuestPassManagerProfileIds ?? new List<string>())
            .Any(id => string.Equals(id?.Trim(), profile.Id, StringComparison.OrdinalIgnoreCase));
    }

    private bool CanCallerManageGuestPasses(PluginConfiguration config, CallerContext caller)
    {
        if (!HasHouseholdAccess(config, caller) || IsGuestSession(caller))
        {
            return false;
        }

        if (caller.IsJellyfinAuthenticated && caller.JellyfinUser != null)
        {
            return StreamFlixStartupTask.IsUserAdminCompat(caller.JellyfinUser) || FindGuestPassManagerProfile(config, caller) != null;
        }

        return IsEffectiveActiveAdmin(caller);
    }

    private StreamFlixProfileConfig? FindGuestPassManagerProfile(PluginConfiguration config, CallerContext caller)
    {
        var uid = caller.JellyfinUser?.Id ?? Guid.Empty;
        return uid == Guid.Empty
            ? null
            : (config.Profiles?.ToArray() ?? Array.Empty<StreamFlixProfileConfig>())
                .FirstOrDefault(p => p != null && IsProfileLinkedToUserId(p, uid) && IsProfileAllowedGuestPassManager(config, p));
    }

    internal static bool IsLibraryScopeSubset(IReadOnlyList<string>? callerAllowedLibs, IReadOnlyList<string>? targetAllowedLibs)
    {
        var callerSet = new HashSet<string>(
            (callerAllowedLibs ?? Array.Empty<string>())
                .Where(id => !string.IsNullOrWhiteSpace(id))
                .Select(id => id.Trim().Replace("-", string.Empty, StringComparison.Ordinal)),
            StringComparer.OrdinalIgnoreCase);
        if (callerSet.Count == 0)
        {
            return true;
        }

        var targetSet = new HashSet<string>(
            (targetAllowedLibs ?? Array.Empty<string>())
                .Where(id => !string.IsNullOrWhiteSpace(id))
                .Select(id => id.Trim().Replace("-", string.Empty, StringComparison.Ordinal)),
            StringComparer.OrdinalIgnoreCase);
        if (targetSet.Count == 0)
        {
            return false;
        }

        return targetSet.IsSubsetOf(callerSet);
    }

    internal static bool IsAutoProvisionedGuestProfile(StreamFlixProfileConfig? profile) =>
        profile != null
        && !profile.IsKids
        && !StreamFlixStartupTask.IsOwnerProfile(profile)
        && ((IsGuestNamedProfile(profile) && IsExternalUserProfile(profile))
            || (profile.IsPluginCreatedJellyfinUser
                && profile.HideFromHouseholdPicker
                && (profile.Name ?? string.Empty).Trim().StartsWith("Guest", StringComparison.OrdinalIgnoreCase)));

    internal static bool CanDelegatedManagerTargetProfile(
        StreamFlixProfileConfig? callerProfile,
        StreamFlixProfileConfig? targetProfile,
        bool targetIsAdmin)
    {
        // PIN/SSO locks are checked before the Guest-profile allowance so a Guest-named profile never bypasses an admin-configured lock.
        if (callerProfile == null
            || targetProfile == null
            || targetIsAdmin
            || StreamFlixStartupTask.IsOwnerProfile(targetProfile)
            || !IsLibraryScopeSubset(callerProfile.AllowedLibraryIds, targetProfile.AllowedLibraryIds)
            || !string.IsNullOrEmpty(targetProfile.PinCode)
            || !string.IsNullOrWhiteSpace(targetProfile.GoogleAccountEmail))
        {
            return false;
        }

        return IsAutoProvisionedGuestProfile(targetProfile) || !IsExternalUserProfile(targetProfile);
    }

    // Auto-guest may provision a Jellyfin user, so delegated managers need an unrestricted library scope
    // and must be able to target any existing reusable Guest profile it would resolve to.
    internal static bool CanDelegatedManagerUseAutoGuest(
        StreamFlixProfileConfig? managerProfile,
        StreamFlixProfileConfig? reusableGuest,
        bool reusableGuestIsAdmin) =>
        managerProfile != null
        && !(managerProfile.AllowedLibraryIds ?? new List<string>()).Any(id => !string.IsNullOrWhiteSpace(id))
        && (reusableGuest == null || CanDelegatedManagerTargetProfile(managerProfile, reusableGuest, reusableGuestIsAdmin));

    private bool CanCallerUseAutoGuest(PluginConfiguration config, CallerContext caller)
    {
        if (IsEffectiveActiveAdmin(caller))
        {
            return true;
        }

        var reusableGuest = FindReusableGuestProfile(config);
        return CanDelegatedManagerUseAutoGuest(
            FindGuestPassManagerProfile(config, caller),
            reusableGuest,
            reusableGuest != null && IsProfileLinkedToAdmin(reusableGuest));
    }

    private bool CanCallerManageGuestPassTarget(PluginConfiguration config, CallerContext caller, StreamFlixProfileConfig? targetProfile)
    {
        if (targetProfile == null || IsProfileLinkedToAdmin(targetProfile))
        {
            return false;
        }

        return IsEffectiveActiveAdmin(caller)
            || CanDelegatedManagerTargetProfile(FindGuestPassManagerProfile(config, caller), targetProfile, targetIsAdmin: false);
    }

    private (List<object> EligibleProfiles, string DefaultGuestProfileId, bool CanUseAutoGuest) ResolveGuestPassProfileOptions(
        PluginConfiguration config,
        CallerContext caller)
    {
        var defaultGuest = FindReusableGuestProfile(config);
        var defaultGuestId = defaultGuest != null && CanCallerManageGuestPassTarget(config, caller, defaultGuest) ? defaultGuest.Id : null;
        return (BuildEligibleGuestProfiles(config, caller), defaultGuestId ?? string.Empty, CanCallerUseAutoGuest(config, caller));
    }

    private bool CanCallerManageGuestPassEntry(PluginConfiguration config, CallerContext caller, StreamFlixGuestPass pass)
    {
        if (IsEffectiveActiveAdmin(caller))
        {
            return true;
        }

        var targetProfile = FindProfile(config, pass.ProfileId);
        return targetProfile != null && CanCallerManageGuestPassTarget(config, caller, targetProfile);
    }

    // Rejects ended rooms and movie-completed rooms so a new Watch Party Guest Pass is never dead on arrival.
    private ActionResult? ResolveGuestPassWatchPartyRoom(string? cleanRoom, out string itemId, out string itemName)
    {
        itemId = string.Empty;
        itemName = string.Empty;
        if (string.IsNullOrEmpty(cleanRoom)
            || !StreamFlixWatchPartyService.TryGetActiveRoomGuestPassState(cleanRoom, DateTimeOffset.UtcNow, out itemId, out itemName, out _, out var movieCompleted))
        {
            return NotFound(new { code = "room_not_found", message = "That Watch Party room is no longer active." });
        }

        return movieCompleted
            ? BadRequest(new { message = "Start the next title before creating a Watch Party Guest Pass." })
            : null;
    }

    internal static bool IsAutoGuestProfileRequest(string? rawProfileId)
    {
        var clean = (rawProfileId ?? string.Empty).Trim();
        return string.IsNullOrEmpty(clean)
            || string.Equals(clean, "auto", StringComparison.OrdinalIgnoreCase)
            || string.Equals(clean, "auto_guest", StringComparison.OrdinalIgnoreCase);
    }

    internal static bool IsGuestNamedProfile(StreamFlixProfileConfig? profile) =>
        profile != null
        && (string.Equals(profile.Name?.Trim(), "Guest", StringComparison.OrdinalIgnoreCase)
            || string.Equals(profile.JellyfinUsername?.Trim(), "Guest", StringComparison.OrdinalIgnoreCase));

    internal static StreamFlixProfileConfig? FindReusableGuestProfileForConfig(
        PluginConfiguration config,
        Func<StreamFlixProfileConfig, bool> isAdminPredicate,
        Func<StreamFlixProfileConfig, bool> hasUsableUserPredicate)
    {
        var nonAdmin = (config.Profiles?.ToArray() ?? Array.Empty<StreamFlixProfileConfig>())
            .Where(p => p != null && !StreamFlixStartupTask.IsOwnerProfile(p) && !isAdminPredicate(p) && hasUsableUserPredicate(p))
            .ToList();

        var exactNamed = nonAdmin.Where(IsGuestNamedProfile).ToList();
        var exactMatch = exactNamed.FirstOrDefault(p => IsExternalUserProfile(p) && !p.IsKids)
            ?? exactNamed.FirstOrDefault(p => !p.IsKids)
            ?? exactNamed.FirstOrDefault();
        if (exactMatch != null)
        {
            return exactMatch;
        }

        // Reuse a previously auto-provisioned external Guest account (e.g. "Guest 2" when an admin already owned "Guest").
        return nonAdmin.FirstOrDefault(p =>
            p.IsPluginCreatedJellyfinUser
            && p.HideFromHouseholdPicker
            && !p.IsKids
            && (p.Name ?? string.Empty).Trim().StartsWith("Guest", StringComparison.OrdinalIgnoreCase));
    }

    private bool HasUsableNonAdminLinkedUser(StreamFlixProfileConfig profile)
    {
        if (string.IsNullOrWhiteSpace(profile.JellyfinUserId) || !Guid.TryParse(profile.JellyfinUserId, out var uid))
        {
            return false;
        }

        var u = _userManager.GetUserById(uid);
        return u != null
            && !StreamFlixStartupTask.IsUserDisabledCompat(u)
            && !StreamFlixStartupTask.IsUserAdminCompat(u);
    }

    private StreamFlixProfileConfig? FindReusableGuestProfile(PluginConfiguration config) =>
        FindReusableGuestProfileForConfig(config, IsProfileLinkedToAdmin, HasUsableNonAdminLinkedUser);

    private List<object> BuildEligibleGuestProfiles(PluginConfiguration config, CallerContext caller)
    {
        return (config.Profiles?.ToArray() ?? Array.Empty<StreamFlixProfileConfig>())
            .Where(p => p != null && CanCallerManageGuestPassTarget(config, caller, p))
            .OrderByDescending(p => IsGuestNamedProfile(p) && IsExternalUserProfile(p) && !p.IsKids)
            .ThenByDescending(p => IsGuestNamedProfile(p) && !p.IsKids)
            .ThenByDescending(IsGuestNamedProfile)
            .Select(p => (object)new
            {
                id = p.Id,
                name = p.Name,
                avatarEmoji = p.AvatarEmoji,
                avatarColorHex = SanitizeHexColor(p.AvatarColorHex),
                isKids = p.IsKids,
                isExternalUser = IsExternalUserProfile(p),
            })
            .ToList();
    }

    private async Task<(StreamFlixProfileConfig? Profile, bool CreatedNew, string? ErrorMessage)> EnsureOrResolveAutoGuestProfileAsync(PluginConfiguration config)
    {
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            config.Profiles ??= new List<StreamFlixProfileConfig>();

            // 1. Reuse an existing non-admin Guest profile linked to an enabled non-admin Jellyfin user.
            var existing = FindReusableGuestProfile(config);
            if (existing != null)
            {
                return (existing, false, null);
            }

            // 2. Reuse an existing enabled non-admin Jellyfin user named "Guest" (case-insensitive).
            var existingGuestUser = StreamFlixStartupTask.GetAllUsersCompat(_userManager)
                .FirstOrDefault(u =>
                    u != null
                    && string.Equals((u.Username ?? string.Empty).Trim(), "Guest", StringComparison.OrdinalIgnoreCase)
                    && !StreamFlixStartupTask.IsUserAdminCompat(u)
                    && !StreamFlixStartupTask.IsUserDisabledCompat(u));

            if (existingGuestUser != null)
            {
                // If that Jellyfin user is already linked to another non-admin profile, reuse that profile directly.
                var linkedProfile = config.Profiles.FirstOrDefault(p =>
                    p != null
                    && !IsProfileLinkedToAdmin(p)
                    && IsProfileLinkedToUserId(p, existingGuestUser.Id));
                if (linkedProfile != null)
                {
                    return (linkedProfile, false, null);
                }

                // If an unlinked non-admin "Guest" profile already exists, bind it to this Jellyfin user.
                var unlinkedGuest = config.Profiles.FirstOrDefault(p =>
                    p != null
                    && !StreamFlixStartupTask.IsOwnerProfile(p)
                    && !IsProfileLinkedToAdmin(p)
                    && IsGuestNamedProfile(p)
                    && !HasUsableNonAdminLinkedUser(p));
                if (unlinkedGuest != null)
                {
                    unlinkedGuest.JellyfinUserId = existingGuestUser.Id.ToString("N");
                    unlinkedGuest.JellyfinUsername = existingGuestUser.Username;
                    unlinkedGuest.IsPluginCreatedJellyfinUser = false;
                    unlinkedGuest.HideFromHouseholdPicker = true;
                    Plugin.Instance?.SaveConfiguration();
                    return (unlinkedGuest, false, null);
                }

                var wrapped = new StreamFlixProfileConfig
                {
                    Id = $"streamflix_{Guid.NewGuid():N}",
                    Name = "Guest",
                    AvatarColorHex = "#0EA5E9",
                    AvatarEmoji = "🎟️",
                    IsKids = false,
                    MaturityRating = "TV-MA / R (All Maturity Levels)",
                    AutoplayNextEpisode = true,
                    AutoplayPreviews = true,
                    JellyfinUserId = existingGuestUser.Id.ToString("N"),
                    JellyfinUsername = existingGuestUser.Username,
                    IsPluginCreatedJellyfinUser = false,
                    PermissionsInitialized = true,
                    HideFromHouseholdPicker = true,
                    AutoProvisionedFromJellyfinLogin = false,
                };
                var nextProfiles = new List<StreamFlixProfileConfig>(config.Profiles) { wrapped };
                config.Profiles = nextProfiles;
                Plugin.Instance?.SaveConfiguration();
                _logger.LogInformation("StreamFlix: linked external Guest profile to existing Jellyfin user '{Username}'.", StreamFlixSessionService.SanitizeForLog(existingGuestUser.Username));
                return (wrapped, true, null);
            }

            // 3. Provision a brand-new dedicated non-admin external Jellyfin user ("Guest", or "Guest 2" if "Guest" is an admin/disabled account).
            var availableUsername = StreamFlixStartupTask.GetAvailableUsername(_userManager, "Guest");
            JUser createdUser;
            try
            {
                createdUser = await StreamFlixStartupTask.CreatePluginManagedUserAsync(_userManager, availableUsername, _logger).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "StreamFlix: failed to auto-provision external Guest Jellyfin user '{Username}'.", StreamFlixSessionService.SanitizeForLog(availableUsername));
                return (null, false, "Could not auto-create the Guest account on Jellyfin. Create a non-administrator 'Guest' user in Jellyfin Dashboard -> Users and try again.");
            }

            if (StreamFlixStartupTask.IsUserAdminCompat(createdUser) || StreamFlixStartupTask.IsUserDisabledCompat(createdUser))
            {
                return (null, false, "The Guest account is disabled or marked as Administrator and cannot be used for Guest Passes.");
            }

            if (StreamFlixStartupTask.EnsureUserSyncPlayAccess(createdUser, allowCreateAndJoin: true))
            {
                try
                {
                    await _userManager.UpdateUserAsync(createdUser).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "StreamFlix: non-fatal SyncPlay permission update skipped for '{Username}'.", StreamFlixSessionService.SanitizeForLog(createdUser.Username));
                }
            }

            var displayName = config.Profiles.Any(p => p != null && string.Equals(p.Name?.Trim(), "Guest", StringComparison.OrdinalIgnoreCase))
                ? createdUser.Username
                : "Guest";
            var createdProfile = new StreamFlixProfileConfig
            {
                Id = $"streamflix_{Guid.NewGuid():N}",
                Name = displayName,
                AvatarColorHex = "#0EA5E9",
                AvatarEmoji = "🎟️",
                IsKids = false,
                MaturityRating = "TV-MA / R (All Maturity Levels)",
                AutoplayNextEpisode = true,
                AutoplayPreviews = true,
                JellyfinUserId = createdUser.Id.ToString("N"),
                JellyfinUsername = createdUser.Username,
                IsPluginCreatedJellyfinUser = true,
                PermissionsInitialized = true,
                HideFromHouseholdPicker = true,
                AutoProvisionedFromJellyfinLogin = false,
            };
            var nextCreatedProfiles = new List<StreamFlixProfileConfig>(config.Profiles) { createdProfile };
            config.Profiles = nextCreatedProfiles;
            Plugin.Instance?.SaveConfiguration();
            _logger.LogInformation("StreamFlix: auto-provisioned external Guest profile '{ProfileName}' (Jellyfin user '{Username}').", StreamFlixSessionService.SanitizeForLog(createdProfile.Name), StreamFlixSessionService.SanitizeForLog(createdUser.Username));
            return (createdProfile, true, null);
        }
        finally
        {
            SyncLock.Release();
        }
    }

    private static string GetGuestPassStatus(StreamFlixGuestPass pass)
    {
        if (pass.Revoked)
        {
            return "revoked";
        }

        var isWatchPartyPass = !string.IsNullOrWhiteSpace(pass.WatchPartyRoomId);
        if (isWatchPartyPass)
        {
            if (!StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(pass, out _))
            {
                return "expired";
            }
        }
        else if (!DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var exp) || exp <= DateTimeOffset.UtcNow)
        {
            return "expired";
        }

        if (pass.MaxRedemptions > 0 && pass.RedemptionCount >= pass.MaxRedemptions)
        {
            return "exhausted";
        }

        return "active";
    }

    private object MapGuestPassAdmin(PluginConfiguration config, StreamFlixGuestPass pass)
    {
        var liveProfile = FindProfile(config, pass.ProfileId);
        var status = GetGuestPassStatus(pass);
        var code = !pass.Revoked ? StreamFlixSessionService.ComputeGuestPassCode(config, pass) : string.Empty;
        var shareUrl = !string.IsNullOrEmpty(code) ? BuildGuestPassShareUrl(code, pass.WatchPartyRoomId) : string.Empty;
        return new
        {
            id = pass.Id,
            label = pass.Label,
            profileId = pass.ProfileId,
            profileName = liveProfile?.Name ?? pass.ProfileNameSnapshot,
            profileEmoji = liveProfile?.AvatarEmoji ?? "🎬",
            profileColorHex = SanitizeHexColor(liveProfile?.AvatarColorHex),
            createdAtUtc = pass.CreatedAtUtc,
            expiresAtUtc = pass.ExpiresAtUtc,
            maxRedemptions = pass.MaxRedemptions,
            redemptionCount = pass.RedemptionCount,
            lastRedeemedAtUtc = pass.LastRedeemedAtUtc,
            revoked = pass.Revoked,
            revokedAtUtc = pass.RevokedAtUtc,
            status,
            code,
            shareUrl,
            watchPartyRoomId = pass.WatchPartyRoomId ?? string.Empty,
            watchPartyItemId = pass.WatchPartyItemId ?? string.Empty,
            watchPartyItemName = pass.WatchPartyItemName ?? string.Empty,
        };
    }

    private string BuildAbsolutePublicBaseUrl()
    {
        var scheme = Request.Scheme;
        var host = Request.Host.Value;
        var pathBase = Request.PathBase.HasValue ? Request.PathBase.Value : string.Empty;

        var remoteIp = HttpContext.Connection.RemoteIpAddress;
        if (remoteIp != null && StreamFlixSessionService.IsPrivateOrLoopbackIp(remoteIp, Config.TreatTailscaleAsLocalLan))
        {
            var fwdProto = Request.Headers["X-Forwarded-Proto"].ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).FirstOrDefault();
            if (fwdProto != null && (string.Equals(fwdProto, "https", StringComparison.OrdinalIgnoreCase)
                || string.Equals(fwdProto, "http", StringComparison.OrdinalIgnoreCase)))
            {
                scheme = fwdProto.ToLowerInvariant();
            }
            else if (string.Equals(Request.Headers["X-Forwarded-Ssl"].ToString().Trim(), "on", StringComparison.OrdinalIgnoreCase)
                || Request.Headers["CF-Visitor"].ToString().Contains("\"https\"", StringComparison.OrdinalIgnoreCase))
            {
                scheme = "https";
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

        if (string.Equals(scheme, "http", StringComparison.OrdinalIgnoreCase))
        {
            var originHeader = Request.Headers.Origin.ToString().Trim();
            if (string.IsNullOrEmpty(originHeader))
            {
                originHeader = Request.Headers.Referer.ToString().Trim();
            }

            if (Uri.TryCreate(originHeader, UriKind.Absolute, out var originUri)
                && string.Equals(originUri.Scheme, "https", StringComparison.OrdinalIgnoreCase)
                && string.Equals(originUri.Authority, host, StringComparison.OrdinalIgnoreCase))
            {
                scheme = "https";
            }
        }

        return $"{scheme}://{host}{pathBase.TrimEnd('/')}";
    }

    private string BuildAbsoluteGuestPassUri(string code)
    {
        return $"{RewriteLoopbackBaseUrlToLanIp(BuildAbsolutePublicBaseUrl())}/StreamFlix/Guest/{Uri.EscapeDataString(code)}";
    }

    /// <summary>Builds the Guest Pass share URL, carrying <c>?watchparty=</c> for Watch-Party-scoped passes.</summary>
    private string BuildGuestPassShareUrl(string code, string? watchPartyRoomId)
    {
        var url = BuildAbsoluteGuestPassUri(code);
        return string.IsNullOrWhiteSpace(watchPartyRoomId)
            ? url
            : $"{url}?watchparty={Uri.EscapeDataString(watchPartyRoomId.Trim())}";
    }

    private static bool IsWatchPartyScopedGuestPass(PluginConfiguration config, string? guestPassId) =>
        !string.IsNullOrWhiteSpace(guestPassId)
        && (config.GuestPasses ?? new List<StreamFlixGuestPass>()).ToArray().Any(g =>
            g != null
            && string.Equals(g.Id, guestPassId, StringComparison.Ordinal)
            && !string.IsNullOrWhiteSpace(g.WatchPartyRoomId));

    internal static string RewriteLoopbackBaseUrlToLanIp(string baseUrl)
    {
        if (string.IsNullOrWhiteSpace(baseUrl) || !Uri.TryCreate(baseUrl.Trim(), UriKind.Absolute, out var uri))
        {
            return baseUrl;
        }

        if (!string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Host, "127.0.0.1", StringComparison.Ordinal)
            && !string.Equals(uri.Host, "::1", StringComparison.Ordinal)
            && !string.Equals(uri.Host, "[::1]", StringComparison.Ordinal))
        {
            return baseUrl;
        }

        var lanIp = TryDetectPrimaryPrivateIpv4();
        if (string.IsNullOrEmpty(lanIp))
        {
            return baseUrl;
        }

        var builder = new UriBuilder(uri)
        {
            Host = lanIp,
        };
        return builder.Uri.ToString().TrimEnd('/');
    }

    private static string? TryDetectPrimaryPrivateIpv4()
    {
        try
        {
            string? fallback = null;
            foreach (var nic in System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up
                    || nic.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Loopback)
                {
                    continue;
                }

                var props = nic.GetIPProperties();
                var hasGateway = props.GatewayAddresses.Any(g => g?.Address is { AddressFamily: System.Net.Sockets.AddressFamily.InterNetwork } ga && !System.Net.IPAddress.IsLoopback(ga));
                foreach (var ua in props.UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork)
                    {
                        continue;
                    }

                    var b = ua.Address.GetAddressBytes();
                    var isPrivate = b[0] == 10
                        || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                        || (b[0] == 192 && b[1] == 168);
                    if (!isPrivate)
                    {
                        continue;
                    }

                    if (hasGateway)
                    {
                        return ua.Address.ToString();
                    }

                    fallback ??= ua.Address.ToString();
                }
            }

            return fallback;
        }
        catch
        {
            return null;
        }
    }

    private static string BuildGuestReturnUrl(string safeRelativeWebPath, string? errorMessage, string? watchPartyCode = null, Guid? watchPartyItemId = null)
    {
        if (string.IsNullOrWhiteSpace(errorMessage))
        {
            var wpParams = (!string.IsNullOrWhiteSpace(watchPartyCode) ? $"&watchparty={Uri.EscapeDataString(watchPartyCode)}" : string.Empty)
                + (watchPartyItemId.HasValue ? $"&wpitem={watchPartyItemId.Value:D}" : string.Empty);
            return $"{safeRelativeWebPath}?sf_guest=1{wpParams}#/home";
        }

        return $"{safeRelativeWebPath}?sf_guest_error={Uri.EscapeDataString(errorMessage.Trim())}#/home";
    }

    private static string BuildGuestDeviceId(string passId, string? clientDeviceId)
    {
        var suffix = string.Empty;
        if (!string.IsNullOrWhiteSpace(clientDeviceId))
        {
            var chars = clientDeviceId.Trim()
                .Where(c => char.IsLetterOrDigit(c) || c == '-')
                .Take(24)
                .ToArray();
            suffix = new string(chars);
        }

        if (string.IsNullOrEmpty(suffix))
        {
            suffix = Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
        }

        return $"streamflix-guest-{passId}-{suffix}";
    }

    private static void TrackGuestAccessToken(string passId, string accessToken)
    {
        if (string.IsNullOrWhiteSpace(passId) || string.IsNullOrWhiteSpace(accessToken))
        {
            return;
        }

        if (ActiveGuestTokens.Count > 256)
        {
            foreach (var staleKey in ActiveGuestTokens.Keys.Take(64).ToList())
            {
                ActiveGuestTokens.TryRemove(staleKey, out _);
            }
        }

        var bag = ActiveGuestTokens.GetOrAdd(passId, _ => new ConcurrentBag<string>());
        if (bag.Count < 64)
        {
            bag.Add(accessToken);
        }
    }

    private async Task<int> RevokeGuestJellyfinSessionsAsync(string passId)
    {
        if (string.IsNullOrWhiteSpace(passId))
        {
            return 0;
        }

        var tokensToRevoke = new HashSet<string>(StringComparer.Ordinal);
        if (ActiveGuestTokens.TryRemove(passId, out var trackedBag))
        {
            foreach (var tok in trackedBag)
            {
                if (!string.IsNullOrWhiteSpace(tok))
                {
                    tokensToRevoke.Add(tok);
                }
            }
        }

        var devicePrefix = $"streamflix-guest-{passId}-";
        var entitiesToDelete = new List<object>();
        try
        {
            var persistedEntities = await GetPersistedJellyfinDevicesAsync().ConfigureAwait(false);
            foreach (var entity in persistedEntities)
            {
                if (entity == null)
                {
                    continue;
                }

                var devId = ReadObjStr(entity, "DeviceId", "Id");
                if (string.IsNullOrEmpty(devId) || !devId.StartsWith(devicePrefix, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var persistedTok = ReadObjStr(entity, "AccessToken");
                if (!string.IsNullOrWhiteSpace(persistedTok))
                {
                    tokensToRevoke.Add(persistedTok);
                }

                entitiesToDelete.Add(entity);
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: non-fatal error scanning persisted devices during Guest Pass revocation.");
        }

        try
        {
            var liveSessions = _sessionManager.Sessions?.ToList();
            if (liveSessions != null)
            {
                foreach (var sess in liveSessions)
                {
                    if (sess?.DeviceId == null || !sess.DeviceId.StartsWith(devicePrefix, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var liveTok = ReadObjStr(sess, "AccessToken");
                    if (!string.IsNullOrWhiteSpace(liveTok))
                    {
                        tokensToRevoke.Add(liveTok);
                    }

                    try
                    {
                        await _sessionManager.ReportSessionEnded(sess.Id).ConfigureAwait(false);
                    }
                    catch
                    {
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: non-fatal error scanning live sessions during Guest Pass revocation.");
        }

        var revokedCount = 0;
        foreach (var tok in tokensToRevoke)
        {
            if (await LogoutSingleJellyfinTokenAsync(tok).ConfigureAwait(false))
            {
                revokedCount++;
            }
        }

        if (await TryDeleteDeviceEntitiesAsync(entitiesToDelete, "Guest Pass revocation").ConfigureAwait(false))
        {
            revokedCount = Math.Max(1, revokedCount);
        }

        return revokedCount;
    }

    private async Task<int> RevokeWatchPartyGuestPassesAsync(PluginConfiguration config, string? roomId, string? keepItemId = null)
    {
        var cleanRoom = StreamFlixWatchPartyService.SanitizeRoomCode(roomId);
        if (string.IsNullOrEmpty(cleanRoom))
        {
            return 0;
        }

        // Fast lock-free skip when no Guest Pass references this Watch Party room.
        var snapshot = config.GuestPasses?.ToArray();
        if (snapshot == null || snapshot.Length == 0
            || !Array.Exists(snapshot, g => g != null && string.Equals(g.WatchPartyRoomId, cleanRoom, StringComparison.OrdinalIgnoreCase)))
        {
            return 0;
        }

        var normKeep = StreamFlixWatchPartyService.NormalizeGuidId(keepItemId);
        var revokedIds = new List<string>();
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (config.GuestPasses == null || config.GuestPasses.Count == 0)
            {
                return 0;
            }

            var changed = false;
            var nowIso = DateTimeOffset.UtcNow.ToString("O");
            foreach (var pass in config.GuestPasses)
            {
                if (pass == null || !string.Equals(pass.WatchPartyRoomId, cleanRoom, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (!string.IsNullOrEmpty(normKeep))
                {
                    var locked = StreamFlixWatchPartyService.NormalizeGuidId(pass.WatchPartyItemId);
                    if (string.IsNullOrEmpty(locked) || string.Equals(locked, normKeep, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                }

                if (!pass.Revoked)
                {
                    pass.Revoked = true;
                    pass.RevokedAtUtc = nowIso;
                    changed = true;
                }

                if (!string.IsNullOrWhiteSpace(pass.Id))
                {
                    revokedIds.Add(pass.Id);
                }
            }

            if (PruneDeadGuestPassesNoLock(config, out var prunedIds) > 0)
            {
                changed = true;
                foreach (var pid in prunedIds)
                {
                    if (!revokedIds.Contains(pid, StringComparer.Ordinal))
                    {
                        revokedIds.Add(pid);
                    }
                }
            }

            if (changed)
            {
                Plugin.Instance?.SaveConfiguration();
            }
        }
        finally
        {
            SyncLock.Release();
        }

        var terminated = 0;
        foreach (var gpId in revokedIds)
        {
            terminated += await RevokeGuestJellyfinSessionsAsync(gpId).ConfigureAwait(false);
        }

        return terminated;
    }

    private async Task BindOrRevokeWatchPartyGuestPassesOnMediaChangeAsync(
        PluginConfiguration config,
        string? roomId,
        string? newItemId,
        string? newItemName)
    {
        var cleanRoom = StreamFlixWatchPartyService.SanitizeRoomCode(roomId);
        var normItem = StreamFlixWatchPartyService.NormalizeGuidId(newItemId);
        if (string.IsNullOrEmpty(cleanRoom) || string.IsNullOrEmpty(normItem))
        {
            return;
        }

        var needsRevokeCheck = false;
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (config.GuestPasses == null || config.GuestPasses.Count == 0)
            {
                return;
            }

            var boundAny = false;
            foreach (var pass in config.GuestPasses)
            {
                if (pass == null || pass.Revoked || !string.Equals(pass.WatchPartyRoomId, cleanRoom, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var locked = StreamFlixWatchPartyService.NormalizeGuidId(pass.WatchPartyItemId);
                if (string.IsNullOrEmpty(locked))
                {
                    pass.WatchPartyItemId = normItem;
                    pass.WatchPartyItemName = (newItemName ?? string.Empty).Trim();
                    boundAny = true;
                }
                else if (!string.Equals(locked, normItem, StringComparison.OrdinalIgnoreCase))
                {
                    needsRevokeCheck = true;
                }
            }

            if (boundAny)
            {
                Plugin.Instance?.SaveConfiguration();
            }
        }
        finally
        {
            SyncLock.Release();
        }

        if (needsRevokeCheck)
        {
            await RevokeWatchPartyGuestPassesAsync(config, cleanRoom, keepItemId: normItem).ConfigureAwait(false);
        }
    }

    private async Task<ActionResult<object>> RedeemGuestPassAndActivateAsync(
        PluginConfiguration config,
        string rawCode,
        RedeemGuestPassRequest? request)
    {
        var lockKey = "guest|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        using var attempt = StreamFlixSessionService.TryReserveGuestAttempt(lockKey, out var retryAfter);
        if (!attempt.Allowed)
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                verified = false,
                code = "guest_locked",
                retryAfterSeconds = secs,
                message = $"Too many failed Guest Pass attempts. Try again in {Math.Max(1, (secs + 59) / 60)} min.",
            });
        }

        await SyncProfilesAsync(config, force: false).ConfigureAwait(false);

        StreamFlixGuestPass? pass = null;
        StreamFlixProfileConfig? profile = null;
        StreamFlixSessionService.SessionInfo? guestSession = null;
        var sessionToken = string.Empty;
        List<string> prunedRedeemIds;

        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (!StreamFlixSessionService.TryVerifyGuestPassForRedemption(config, rawCode, out pass, out var failureReason)
                || pass == null)
            {
                attempt.RecordFailure();
                LogFail2BanAuthDenied("guest-pass", config);
                return StatusCode(403, new
                {
                    verified = false,
                    code = "guest_invalid",
                    message = failureReason,
                });
            }

            profile = FindProfile(config, pass.ProfileId);
            if (profile == null || IsProfileLinkedToAdmin(profile))
            {
                return StatusCode(403, new
                {
                    verified = false,
                    code = "guest_profile_invalid",
                    message = "This Guest Pass is no longer linked to an eligible non-administrator profile.",
                });
            }

            // SEC-03: Guest Passes for a Kids profile honor Kids Bedtime (guests can never supply the adult override PIN)
            if (profile.IsKids && IsProfileInBedtimeWindowLocalNow(profile, DateTime.Now))
            {
                return BedtimeLocked(profile, allowAdultOverride: false);
            }

            pass.RedemptionCount = Math.Max(0, pass.RedemptionCount) + 1;
            pass.LastRedeemedAtUtc = DateTimeOffset.UtcNow.ToString("O");
            guestSession = StreamFlixSessionService.IssueGuestPassSession(config, pass, profile, out sessionToken);
            PruneDeadGuestPassesNoLock(config, out prunedRedeemIds);
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        foreach (var gpId in prunedRedeemIds)
        {
            await RevokeGuestJellyfinSessionsAsync(gpId).ConfigureAwait(false);
        }

        attempt.RecordSuccess();

        // Resolve the assigned non-administrator Jellyfin user and sign the guest directly into it (never create users during guest redemption)
        var primaryAdmin = StreamFlixStartupTask.GetPrimaryAdminUserCompat(_userManager);
        var user = (!string.IsNullOrWhiteSpace(profile.JellyfinUserId) && Guid.TryParse(profile.JellyfinUserId, out var parsedUid))
            ? _userManager.GetUserById(parsedUid)
            : null;
        if (user == null)
        {
            var targetName = !string.IsNullOrWhiteSpace(profile.JellyfinUsername) ? profile.JellyfinUsername.Trim() : profile.Name.Trim();
            user = StreamFlixStartupTask.FindSafeUserByName(_userManager, config, profile, targetName, profile.Name);
            if (user != null)
            {
                profile.IsPluginCreatedJellyfinUser = false;
            }
        }

        if (user == null || StreamFlixStartupTask.IsUserDisabledCompat(user) || StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "guest_user_unavailable",
                message = "The Jellyfin account for this Guest Pass is currently unavailable.",
            });
        }

        var needsUpdate = false;
        if (profile.IsPluginCreatedJellyfinUser)
        {
            needsUpdate = SyncPluginUserPolicy(user, primaryAdmin, profile, out var permissionsInitialized);
            if (permissionsInitialized)
            {
                Plugin.Instance?.SaveConfiguration();
            }
        }

        if (needsUpdate)
        {
            await _userManager.UpdateUserAsync(user).ConfigureAwait(false);
        }

        var deviceId = BuildGuestDeviceId(pass.Id, request?.DeviceId);
        var authRequest = new AuthenticationRequest
        {
            App = !string.IsNullOrWhiteSpace(request?.AppName) ? request!.AppName!.Trim() : "Jellyfin Web",
            AppVersion = !string.IsNullOrWhiteSpace(request?.AppVersion) ? request!.AppVersion!.Trim() : "10.11.0",
            DeviceId = deviceId,
            DeviceName = $"StreamFlix Guest ({(string.IsNullOrWhiteSpace(pass.Label) ? profile.Name : pass.Label)})",
            UserId = user.Id,
            Username = user.Username,
            RemoteEndPoint = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "127.0.0.1",
        };

        AuthenticationResult authResult;
        try
        {
            authResult = await _sessionManager.AuthenticateDirect(authRequest).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Guest Pass AuthenticateDirect failed for '{Username}'.", user.Username);
            return StatusCode(403, new
            {
                verified = false,
                code = "guest_auth_failed",
                message = "Could not start the Guest Pass media session.",
            });
        }

        if (!string.IsNullOrWhiteSpace(authResult.AccessToken))
        {
            TrackGuestAccessToken(pass.Id, authResult.AccessToken);
        }

        var guestCaller = new CallerContext(guestSession, true, false, StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan), user);
        var mappedProfile = MapProfilePublic(config, profile, guestCaller);
        var effectiveWpItemId = pass.WatchPartyItemId ?? string.Empty;
        var effectiveWpItemName = pass.WatchPartyItemName ?? string.Empty;
        if (!string.IsNullOrWhiteSpace(pass.WatchPartyRoomId) && string.IsNullOrWhiteSpace(effectiveWpItemId))
        {
            if (StreamFlixWatchPartyService.TryGetActiveRoomMediaScope(pass.WatchPartyRoomId, out var liveItemId, out var liveItemName)
                && !string.IsNullOrWhiteSpace(liveItemId))
            {
                effectiveWpItemId = liveItemId;
                effectiveWpItemName = liveItemName;
            }
        }

        var wpNote = !string.IsNullOrWhiteSpace(pass.WatchPartyRoomId)
            ? $" (Watch Party {pass.WatchPartyRoomId})"
            : string.Empty;
        var profileLabel = StreamFlixWebhookService.SafeActorLabel(profile.Name, "Guest");
        var passTitle = StreamFlixWebhookService.SafeActorLabel(pass.Label, profileLabel);
        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventGuestPass,
            "Guest Pass Redeemed",
            $"Guest Pass \"{passTitle}\" was redeemed on profile \"{profileLabel}\"{wpNote}.",
            _logger);

        return Ok(new
        {
            verified = true,
            authKind = StreamFlixSessionService.AuthKindGuestPass,
            sessionToken,
            expiresAt = guestSession.ExpiresAt,
            guestPassId = pass.Id,
            guestPassLabel = pass.Label,
            guestPassWatchPartyRoomId = pass.WatchPartyRoomId ?? string.Empty,
            guestPassWatchPartyItemId = effectiveWpItemId,
            guestPassWatchPartyItemName = effectiveWpItemName,
            lockedProfileId = profile.Id,
            activation = new
            {
                userId = user.Id.ToString("N"),
                userName = user.Username,
                jellyfinUsername = user.Username,
                accessToken = authResult.AccessToken,
                serverId = _appHost.SystemId,
                serverName = _appHost.FriendlyName,
                user = authResult.User,
                sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(authResult),
                profile = mappedProfile,
            },
        });
    }
}
