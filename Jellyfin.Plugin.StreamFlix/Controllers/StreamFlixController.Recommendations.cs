using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Mime;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
#else
using JUser = Jellyfin.Data.Entities.User;
#endif

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// In-Household "Recommend to Profile" Sharing Endpoints (server-enforced sender & recipient ACL/Kids isolation)
public partial class StreamFlixController
{
    private static readonly HashSet<string> RecommendableItemTypes = new(StringComparer.Ordinal) { "Movie", "Series", "Season", "Episode", "Video", "Book" };
    private static readonly HashSet<string> KidsRecommendableItemTypes = new(StringComparer.Ordinal) { "Movie", "Series", "Season", "Episode" };

    [HttpGet("Recommendations")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetProfileRecommendations([FromQuery] string? profileId = null) =>
        GetProfileRecommendationsCoreAsync(profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> GetProfileRecommendationsCoreAsync(string? profileId, bool allowClientApiTokenAuth)
    {
        var (config, caller, error) = await BeginRecommendationRequestAsync(allowClientApiTokenAuth).ConfigureAwait(false);
        if (error != null)
        {
            return error;
        }

        var profile = IsGuestSession(caller) ? null : ResolveRecommendationProfile(config, caller, profileId);
        var visible = profile == null
            ? new List<StreamFlixRecommendationService.RecommendationEntry>()
            : FilterRecommendationsForProfile(StreamFlixRecommendationService.ListForRecipient(Plugin.Instance?.RecommendationsJsonPath, profile.Id), caller.JellyfinUser!, profile);
        return Ok(new
        {
            ok = true,
            recommendations = visible,
            unreadCount = visible.Count(r => !r.Read),
        });
    }

    [HttpPost("Recommendations")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> CreateProfileRecommendation([FromBody] CreateProfileRecommendationRequest? request) =>
        CreateProfileRecommendationCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> CreateProfileRecommendationCoreAsync(CreateProfileRecommendationRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || string.IsNullOrWhiteSpace(request.ToProfileId) || string.IsNullOrWhiteSpace(request.ItemId))
        {
            return BadRequest(new { code = "invalid_payload", message = "Select a recipient profile and title to recommend." });
        }

        var (config, caller, error) = await BeginRecommendationRequestAsync(allowClientApiTokenAuth).ConfigureAwait(false);
        if (error != null)
        {
            return error;
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { code = "guest_pass_restricted", message = "Guest Passes cannot send profile recommendations." });
        }

        var senderProfile = ResolveRecommendationProfile(config, caller, request.FromProfileId);
        if (senderProfile == null || senderProfile.IsKids || IsExternalUserProfile(senderProfile))
        {
            return RecommendationForbidden("This profile cannot send household recommendations.");
        }

        var rateKey = "rec_send|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { code = "rate_limited", retryAfterSeconds = secs, message = "Too many recommendations sent. Please wait a moment." });
        }

        var recipientProfile = FindProfile(config, request.ToProfileId);
        if (recipientProfile == null || IsExternalUserProfile(recipientProfile) || recipientProfile.HideFromHouseholdPicker)
        {
            return NotFound(new { code = "profile_not_found", message = "Recipient profile was not found." });
        }

        if (string.Equals(recipientProfile.Id, senderProfile.Id, StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new { code = "invalid_payload", message = "Choose another household profile to recommend this title to." });
        }

        if (!Guid.TryParse(request.ItemId.Trim(), out var parsedItemId) || parsedItemId == Guid.Empty)
        {
            return BadRequest(new { code = "invalid_item_id", message = "Invalid title identifier." });
        }

        var libItem = _libraryManager.GetItemById(parsedItemId);
        if (libItem == null
            || !IsRecommendableItemType(libItem.GetType().Name, kids: false)
            || !JellyfinCompat.IsItemVisibleCompat(libItem, caller.JellyfinUser!)
            || !JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, caller.JellyfinUser!, libItem, senderProfile.AllowedLibraryIds))
        {
            return NotFound(new { code = "item_not_found", message = "Title was not found." });
        }

        // Fail closed unless the recipient is linked to an active Jellyfin user that can see this title within its profile scope.
        var recipientUser = GetUserByIdString(recipientProfile.JellyfinUserId);
        if (recipientUser == null
            || StreamFlixStartupTask.IsUserDisabledCompat(recipientUser)
            || !IsRecommendationVisibleToProfile(libItem, recipientUser, recipientProfile))
        {
            return RecommendationForbidden("This title is outside the recipient profile's permitted libraries or ratings.");
        }

        var created = StreamFlixRecommendationService.AddOrUpdate(
            Plugin.Instance?.RecommendationsJsonPath,
            senderProfile.Id,
            senderProfile.Name,
            senderProfile.AvatarEmoji,
            SanitizeHexColor(senderProfile.AvatarColorHex),
            recipientProfile.Id,
            libItem.Id.ToString("N"),
            libItem.Name ?? "Title",
            libItem.GetType().Name,
            request.Note);

        return Ok(new { ok = true, recommendation = created });
    }

    [HttpPost("Recommendations/Read")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> MarkProfileRecommendationsRead([FromBody] MarkRecommendationReadRequest? request) =>
        MarkProfileRecommendationsReadCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> MarkProfileRecommendationsReadCoreAsync(MarkRecommendationReadRequest? request, bool allowClientApiTokenAuth)
    {
        var (config, caller, error) = await BeginRecommendationRequestAsync(allowClientApiTokenAuth).ConfigureAwait(false);
        if (error != null)
        {
            return error;
        }

        var profile = IsGuestSession(caller) ? null : ResolveRecommendationProfile(config, caller, request?.ProfileId);
        if (profile != null)
        {
            StreamFlixRecommendationService.MarkRead(
                Plugin.Instance?.RecommendationsJsonPath,
                profile.Id,
                request?.RecommendationId,
                markAll: request?.MarkAll == true || string.IsNullOrWhiteSpace(request?.RecommendationId));
        }

        return Ok(new { ok = true });
    }

    [HttpDelete("Recommendations/{recommendationId}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> DeleteProfileRecommendation(string recommendationId, [FromQuery] string? profileId = null) =>
        DeleteProfileRecommendationCoreAsync(recommendationId, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> DeleteProfileRecommendationCoreAsync(string recommendationId, string? profileId, bool allowClientApiTokenAuth)
    {
        var (config, caller, error) = await BeginRecommendationRequestAsync(allowClientApiTokenAuth).ConfigureAwait(false);
        if (error != null)
        {
            return error;
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { code = "guest_pass_restricted", message = "Guest Passes cannot modify profile recommendations." });
        }

        var isAdmin = IsEffectiveActiveAdmin(caller);
        var profile = ResolveRecommendationProfile(config, caller, profileId);
        if (profile == null && !isAdmin)
        {
            return NotFound(new { code = "profile_not_found", message = "Profile not found." });
        }

        var deleted = StreamFlixRecommendationService.Delete(
            Plugin.Instance?.RecommendationsJsonPath,
            profile?.Id ?? string.Empty,
            recommendationId,
            allowAnyRecipient: isAdmin && string.IsNullOrWhiteSpace(profileId));

        return Ok(new { ok = true, deleted });
    }

    /// <summary>
    /// Shared prologue: no-store headers, household access, and an active Jellyfin user session.
    /// </summary>
    private async Task<(PluginConfiguration Config, CallerContext Caller, ActionResult<object>? Error)> BeginRecommendationRequestAsync(bool allowClientApiTokenAuth = false)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!allowClientApiTokenAuth && !HasHouseholdAccess(config, caller))
        {
            return (config, caller, GoogleRequired(config));
        }

        if (caller.JellyfinUser == null)
        {
            return (config, caller, StatusCode(401, new { code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." }));
        }

        return (config, caller, null);
    }

    private ObjectResult RecommendationForbidden(string message) =>
        StatusCode(403, new { code = "profile_account_mismatch", errorCode = StreamFlixErrorCodes.ProfileActivationForbidden, message });

    private StreamFlixProfileConfig? ResolveRecommendationProfile(PluginConfiguration config, CallerContext caller, string? requestedProfileId)
    {
        if (caller.JellyfinUser == null)
        {
            return null;
        }

        if (IsEffectiveActiveAdmin(caller))
        {
            return FindProfile(config, requestedProfileId) ?? FindProfileLinkedToUserId(config, caller.JellyfinUser.Id);
        }

        return ResolveRecommendationProfileForUser(config, caller.JellyfinUser.Id, FindProfile(config, requestedProfileId), requestedProfileId, p => CheckGoogleLock(config, p, caller) == null);
    }

    /// <summary>
    /// Fail-closed non-admin profile resolution for recommendations. When the Jellyfin user is shared with a Kids profile
    /// only that Kids profile is eligible. Otherwise a linked profile is eligible when its account lock is satisfied and it
    /// is not PIN-protected on a shared Jellyfin user (the server cannot verify the PIN, so siblings could impersonate it).
    /// A supplied profile ID that is not eligible returns null instead of falling back to another profile.
    /// </summary>
    internal static StreamFlixProfileConfig? ResolveRecommendationProfileForUser(
        PluginConfiguration config,
        Guid userId,
        StreamFlixProfileConfig? requested,
        string? requestedProfileId,
        Func<StreamFlixProfileConfig, bool> accountLockSatisfied)
    {
        var linked = (config.Profiles ?? new List<StreamFlixProfileConfig>()).Where(p => IsProfileLinkedToUserId(p, userId)).ToList();
        var hasKids = linked.Any(p => p.IsKids);
        var eligible = linked
            .Where(p => hasKids
                ? p.IsKids
                : accountLockSatisfied(p) && (linked.Count == 1 || !StreamFlixSessionService.IsConfiguredPin(p.PinCode)))
            .ToList();

        if (string.IsNullOrWhiteSpace(requestedProfileId))
        {
            return eligible.FirstOrDefault();
        }

        return requested != null && eligible.Contains(requested) ? requested : null;
    }

    internal static bool IsRecommendableItemType(string? typeName, bool kids) =>
        typeName != null && (kids ? KidsRecommendableItemTypes : RecommendableItemTypes).Contains(typeName);

    private bool IsRecommendationVisibleToProfile(MediaBrowser.Controller.Entities.BaseItem item, JUser user, StreamFlixProfileConfig profile) =>
        IsRecommendableItemType(item.GetType().Name, profile.IsKids)
        && (!profile.IsKids || JellyfinCompat.IsKidsSafeItem(item))
        && JellyfinCompat.IsItemVisibleCompat(item, user)
        && JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, user, item, profile.AllowedLibraryIds);

    private List<StreamFlixRecommendationService.RecommendationEntry> FilterRecommendationsForProfile(
        IReadOnlyList<StreamFlixRecommendationService.RecommendationEntry> raw,
        JUser user,
        StreamFlixProfileConfig profile)
    {
        return raw
            .Where(entry => Guid.TryParse(entry.ItemId, out var gid)
                && gid != Guid.Empty
                && _libraryManager.GetItemById(gid) is { } item
                && IsRecommendationVisibleToProfile(item, user, profile))
            .ToList();
    }
}
