using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Mime;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Entities.TV;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// Real-Time Server-Authoritative Watch Together (Watch Party) Engine
public partial class StreamFlixController
{
    [HttpGet("WatchParty/Rooms")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ListWatchPartyRooms([FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, profileId, out var resolvedProfile);
        if (authError != null)
        {
            return authError;
        }

        var rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile);
        return Ok(new
        {
            serverNowUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            rooms,
        });
    }

    [HttpPost("WatchParty/Create")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> CreateWatchParty([FromBody] CreateWatchPartyRoomRequest? request) =>
        CreateWatchPartyCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> CreateWatchPartyCoreAsync(CreateWatchPartyRoomRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request?.ProfileId, out var resolvedProfile, allowClientApiTokenAuth);
        if (authError != null)
        {
            return authError;
        }

        if (GetActiveWatchPartyGuestPass(config, caller) != null)
        {
            return StatusCode(403, new { code = "guest_pass_restricted", message = "Watch Party Guest Passes cannot create new Watch Parties." });
        }

        var participant = BuildParticipantIdentity(
            caller,
            resolvedProfile,
            request?.ParticipantId,
            request?.DisplayName,
            request?.AvatarEmoji,
            request?.AvatarColorHex,
            request?.StartPositionSeconds,
            isBuffering: false);

        var (mediaError, itemId, itemName, seriesName, seasonNum, episodeNum, itemType, runTimeTicks) = TryResolveScopedWatchPartyMedia(
            caller,
            resolvedProfile,
            allowEmptyItemId: true,
            request?.ItemId,
            request?.ItemName,
            request?.SeriesName,
            request?.SeasonNumber,
            request?.EpisodeNumber,
            request?.ItemType,
            request?.RunTimeTicks);
        if (mediaError != null)
        {
            return mediaError;
        }

        var (room, errorMessage) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput
            {
                Name = request?.Name ?? string.Empty,
                HostControlOnly = request?.HostControlOnly == true,
                ItemId = itemId,
                ItemName = itemName,
                SeriesName = seriesName,
                SeasonNumber = seasonNum,
                EpisodeNumber = episodeNum,
                ItemType = itemType,
                RunTimeTicks = runTimeTicks,
                StartPositionSeconds = request?.StartPositionSeconds,
                IsPlaying = request?.IsPlaying,
            },
            participant);

        if (room == null)
        {
            return BadRequest(new { message = errorMessage ?? "Could not create Watch Party room." });
        }

        var wpTitle = !string.IsNullOrWhiteSpace(room.ItemName) ? $" watching \"{room.ItemName}\"" : string.Empty;
        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventWatchParty,
            "Watch Together Started",
            $"{StreamFlixWebhookService.SafeActorLabel(participant.DisplayName, "A household member")} opened room \"{room.Name}\" ({room.RoomId}){wpTitle}.",
            _logger);

        return Ok(new
        {
            active = true,
            participantId = participant.ParticipantId,
            room,
            rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile),
        });
    }

    [HttpPost("WatchParty/Join")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> JoinWatchParty([FromBody] JoinWatchPartyRoomRequest? request) =>
        JoinWatchPartyCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> JoinWatchPartyCoreAsync(JoinWatchPartyRoomRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || string.IsNullOrWhiteSpace(request.RoomId))
        {
            return BadRequest(new { message = "Enter a Watch Party room code to join." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request.ProfileId, out var resolvedProfile, allowClientApiTokenAuth);
        if (authError != null)
        {
            return authError;
        }

        var participant = BuildParticipantIdentity(
            caller,
            resolvedProfile,
            request.ParticipantId,
            request.DisplayName,
            request.AvatarEmoji,
            request.AvatarColorHex,
            positionSeconds: null,
            isBuffering: false);

        var roomCode = StreamFlixWatchPartyService.SanitizeRoomCode(request.RoomId);
        var existing = StreamFlixWatchPartyService.ListActiveRooms()
            .FirstOrDefault(r => string.Equals(r.RoomId, roomCode, StringComparison.OrdinalIgnoreCase));
        if (existing != null && !IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, existing))
        {
            return NotFound(new { code = "room_not_found", message = "That Watch Party room is no longer active." });
        }

        var (room, errorMessage) = StreamFlixWatchPartyService.JoinRoom(request.RoomId, participant);
        if (room == null)
        {
            return NotFound(new { code = "room_not_found", message = errorMessage ?? "That Watch Party room is no longer active." });
        }

        SanitizeRoomSnapshotForCaller(caller, resolvedProfile, room);

        return Ok(new
        {
            active = true,
            participantId = participant.ParticipantId,
            room,
            rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile),
        });
    }

    [HttpPost("WatchParty/Leave")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> LeaveWatchParty([FromBody] LeaveWatchPartyRoomRequest? request) =>
        LeaveWatchPartyCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> LeaveWatchPartyCoreAsync(LeaveWatchPartyRoomRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!allowClientApiTokenAuth && !HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        var isLeaveAdmin = IsEffectiveActiveAdmin(caller);
        if (!isLeaveAdmin && caller.JellyfinUser == null)
        {
            return StatusCode(401, new { code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." });
        }

        var resolvedProfile = ResolveWatchPartyProfile(config, caller, request?.ProfileId, p => CheckGoogleLock(config, p, caller) == null);
        var participant = BuildParticipantIdentity(
            caller,
            resolvedProfile,
            request?.ParticipantId,
            displayNameOverride: null,
            emojiOverride: null,
            colorOverride: null,
            positionSeconds: null,
            isBuffering: null);

        var cleanLeaveRoom = StreamFlixWatchPartyService.SanitizeRoomCode(request?.RoomId);
        StreamFlixWatchPartyService.LeaveRoom(
            request?.RoomId,
            participant.ParticipantId,
            request?.CloseRoom == true,
            participant.ProfileId,
            isLeaveAdmin,
            participant.OwnerScope,
            participant.IsGuestSession);
        if (!string.IsNullOrEmpty(cleanLeaveRoom) && !StreamFlixWatchPartyService.IsRoomActive(cleanLeaveRoom))
        {
            await RevokeWatchPartyGuestPassesAsync(config, cleanLeaveRoom).ConfigureAwait(false);
        }

        return Ok(new
        {
            active = false,
            rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile),
        });
    }

    [HttpPost("WatchParty/Delete")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> DeleteWatchParty([FromBody] DeleteWatchPartyRoomRequest? request)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || string.IsNullOrWhiteSpace(request.RoomId))
        {
            return BadRequest(new { message = "Missing Watch Party room code." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request.ProfileId, out var resolvedProfile);
        if (authError != null)
        {
            return authError;
        }

        var isGuest = IsGuestSession(caller);
        if (isGuest)
        {
            return StatusCode(403, new { deleted = false, code = "guest_pass_restricted", message = "Guest Passes cannot delete Watch Party rooms." });
        }

        var isAdmin = IsEffectiveActiveAdmin(caller);
        var existingRoom = StreamFlixWatchPartyService.GetRoomSnapshot(request.RoomId);
        if (existingRoom != null && !IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, existingRoom))
        {
            return WatchPartyMediaForbidden();
        }

        var participant = BuildParticipantIdentity(
            caller,
            resolvedProfile,
            request.ParticipantId,
            displayNameOverride: null,
            emojiOverride: null,
            colorOverride: null,
            positionSeconds: null,
            isBuffering: null);

        var (deleted, statusCode, errorMessage) = StreamFlixWatchPartyService.DeleteRoom(
            request.RoomId,
            participant,
            isAdmin,
            isGuest);

        if (!deleted || statusCode != 200)
        {
            return StatusCode(statusCode == 200 ? 403 : statusCode, new
            {
                deleted = false,
                message = errorMessage ?? "Could not delete Watch Party room.",
                rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile),
            });
        }

        await RevokeWatchPartyGuestPassesAsync(config, request.RoomId).ConfigureAwait(false);

        return Ok(new
        {
            deleted = true,
            active = false,
            rooms = ListWatchPartyRoomsForCaller(caller, resolvedProfile),
        });
    }

    [HttpPost("WatchParty/InviteQr")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GenerateWatchPartyInviteQr([FromBody] WatchPartyInviteQrRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var cleanRoomId = StreamFlixWatchPartyService.SanitizeRoomCode(request?.RoomId);
        if (string.IsNullOrEmpty(cleanRoomId))
        {
            return BadRequest(new { message = "Missing or invalid Watch Party room code." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request?.ProfileId, out var resolvedProfile);
        if (authError != null)
        {
            return authError;
        }

        var rateKey = "wp_qr|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 120, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { code = "rate_limited", retryAfterSeconds = secs, message = "Too many Watch Party QR requests. Please wait a moment." });
        }

        var scopedWpPass = GetActiveWatchPartyGuestPass(config, caller);
        if (scopedWpPass != null
            && !string.Equals(cleanRoomId, scopedWpPass.WatchPartyRoomId, StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(403, new { code = "guest_pass_restricted", message = "This Guest Pass is restricted to its assigned Watch Party." });
        }

        var roomSnap = StreamFlixWatchPartyService.GetRoomSnapshot(cleanRoomId);
        if (roomSnap == null || !IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, roomSnap))
        {
            return NotFound(new { code = "room_not_found", message = "That Watch Party room is no longer active." });
        }

        var inviteUrl = $"{BuildExternalServerBaseUrl(request?.ClientOrigin).TrimEnd('/')}/web/index.html?watchparty={Uri.EscapeDataString(cleanRoomId)}#/home";
        var qrSvg = StreamFlixQrCode.GenerateSvg(inviteUrl, borderModules: 3, ariaLabel: "Watch Party Invite QR Code");

        return Ok(new
        {
            roomId = cleanRoomId,
            inviteUrl,
            qrSvg,
        });
    }

    [HttpPost("WatchParty/Command")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> SendWatchPartyCommand([FromBody] WatchPartyCommandRequest? request) =>
        SendWatchPartyCommandCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> SendWatchPartyCommandCoreAsync(WatchPartyCommandRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || string.IsNullOrWhiteSpace(request.RoomId) || string.IsNullOrWhiteSpace(request.Action))
        {
            return BadRequest(new { message = "Missing Watch Party room or command." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request.ProfileId, out var resolvedProfile, allowClientApiTokenAuth);
        if (authError != null)
        {
            return authError;
        }

        var clientRateKey = StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        var cmdRateError = TryConsumeWatchPartyRate("wp_cmd|" + clientRateKey, 120, TimeSpan.FromMinutes(1), "Too many Watch Party commands. Please wait a moment.");
        if (cmdRateError != null)
        {
            return cmdRateError;
        }

        var preRoom = StreamFlixWatchPartyService.GetRoomSnapshot(request.RoomId);
        if (preRoom != null && !IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, preRoom))
        {
            return WatchPartyMediaForbidden();
        }

        var participant = BuildParticipantIdentity(
            caller,
            resolvedProfile,
            request.ParticipantId,
            request.DisplayName,
            request.AvatarEmoji,
            request.AvatarColorHex,
            request.PositionSeconds,
            request.IsBuffering);

        var actionNorm = request.Action.Trim().ToLowerInvariant();
        var isSetMedia = actionNorm == "set_media";
        var isQueueAdd = actionNorm == "queue_add";
        var isPlayNext = actionNorm == "queue_play_next";
        var isQueueMutation = isQueueAdd || isPlayNext || actionNorm == "queue_remove";
        if (actionNorm == "chat" || actionNorm == "react" || isQueueMutation)
        {
            var socialRateError = TryConsumeWatchPartyRate(
                "wp_social|" + clientRateKey + "|" + participant.OwnerScope,
                24,
                TimeSpan.FromSeconds(30),
                "Slow down. Too many chat, reaction, or queue updates.");
            if (socialRateError != null)
            {
                return socialRateError;
            }
        }

        var scopedWpPass = GetActiveWatchPartyGuestPass(config, caller);
        if (scopedWpPass != null)
        {
            var reqRoom = StreamFlixWatchPartyService.SanitizeRoomCode(request.RoomId);
            if (!string.Equals(reqRoom, scopedWpPass.WatchPartyRoomId, StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(403, new { active = false, code = "guest_pass_restricted", message = "This Guest Pass is restricted to its assigned Watch Party." });
            }

            if (isQueueMutation)
            {
                return StatusCode(403, new { active = true, code = "guest_pass_restricted", message = "Watch Party Guest Passes cannot edit or advance the shared queue." });
            }

            if (isSetMedia)
            {
                var hasLockedItem = !string.IsNullOrEmpty(StreamFlixWatchPartyService.NormalizeGuidId(scopedWpPass.WatchPartyItemId));
                var roomHasItem = StreamFlixWatchPartyService.TryGetActiveRoomMediaScope(scopedWpPass.WatchPartyRoomId, out var currentRoomItem, out _)
                    && !string.IsNullOrEmpty(currentRoomItem);
                if (hasLockedItem || roomHasItem)
                {
                    return StatusCode(403, new { active = true, code = "guest_pass_restricted", message = "Watch Party Guest Passes cannot change the Watch Party movie." });
                }
            }
        }
        else if (isQueueMutation && IsGuestSession(caller))
        {
            return StatusCode(403, new { active = true, code = "guest_pass_restricted", message = "Guest Passes cannot modify the Watch Party queue." });
        }

        string? itemId = request.ItemId;
        string? itemName = request.ItemName;
        string? seriesName = request.SeriesName;
        int? seasonNum = request.SeasonNumber;
        int? episodeNum = request.EpisodeNumber;
        string? itemType = request.ItemType;
        long? runTimeTicks = request.RunTimeTicks;
        if (isSetMedia || isQueueAdd)
        {
            var resolvedMedia = TryResolveScopedWatchPartyMedia(
                caller,
                resolvedProfile,
                allowEmptyItemId: false,
                request.ItemId,
                request.ItemName,
                request.SeriesName,
                request.SeasonNumber,
                request.EpisodeNumber,
                request.ItemType,
                request.RunTimeTicks);
            if (resolvedMedia.Error != null)
            {
                return resolvedMedia.Error;
            }

            itemId = resolvedMedia.ItemId;
            itemName = resolvedMedia.ItemName;
            seriesName = resolvedMedia.SeriesName;
            seasonNum = resolvedMedia.SeasonNumber;
            episodeNum = resolvedMedia.EpisodeNumber;
            itemType = resolvedMedia.ItemType;
            runTimeTicks = resolvedMedia.RunTimeTicks;
        }

        // Validate the exact queue entry before it can replace room media, and pin its entry ID so a concurrent queue
        // edit cannot swap in an entry the caller was never authorized to start.
        var queueEntryId = request.QueueEntryId;
        if (isPlayNext && preRoom != null)
        {
            var target = FindPlayNextTarget(preRoom, queueEntryId);
            if (target != null)
            {
                if (!CanCallerSeeWatchPartyItem(caller, resolvedProfile, target.ItemId))
                {
                    return WatchPartyMediaForbidden();
                }

                queueEntryId = target.EntryId;
            }
        }

        var (room, statusCode, errorMessage) = StreamFlixWatchPartyService.ApplyCommand(
            request.RoomId,
            participant,
            new StreamFlixWatchPartyService.CommandInput
            {
                Action = request.Action,
                ActionId = request.ActionId,
                PositionSeconds = request.PositionSeconds,
                IsPlaying = request.IsPlaying,
                HostControlOnly = request.HostControlOnly,
                ItemId = itemId,
                ItemName = itemName,
                SeriesName = seriesName,
                SeasonNumber = seasonNum,
                EpisodeNumber = episodeNum,
                ItemType = itemType,
                RunTimeTicks = runTimeTicks,
                IsBuffering = request.IsBuffering,
                Message = request.Message,
                Reaction = request.Reaction,
                QueueEntryId = queueEntryId,
            },
            IsEffectiveActiveAdmin(caller));

        if (statusCode != 200 || room == null)
        {
            var roomVisible = IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, room);
            if (roomVisible)
            {
                SanitizeRoomSnapshotForCaller(caller, resolvedProfile, room!);
            }

            return StatusCode(statusCode == 200 ? 404 : statusCode, new
            {
                active = room != null,
                room = roomVisible ? room : null,
                message = errorMessage ?? "Watch Party command could not be applied.",
            });
        }

        // Rebind or revoke Watch Party Guest Passes on every media change before any caller-visibility response.
        var mediaChanged = isSetMedia || isPlayNext || !string.Equals(preRoom?.ItemId, room.ItemId, StringComparison.OrdinalIgnoreCase);
        if (mediaChanged && !string.IsNullOrWhiteSpace(room.ItemId))
        {
            await BindOrRevokeWatchPartyGuestPassesOnMediaChangeAsync(config, room.RoomId, room.ItemId, room.ItemName).ConfigureAwait(false);
        }
        else if (StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId))
        {
            await RevokeWatchPartyGuestPassesAsync(config, room.RoomId).ConfigureAwait(false);
        }

        if (!IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, room))
        {
            return WatchPartyMediaForbidden();
        }

        SanitizeRoomSnapshotForCaller(caller, resolvedProfile, room);

        return Ok(new
        {
            active = true,
            participantId = participant.ParticipantId,
            room,
        });
    }

    [HttpGet("WatchParty/State")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetWatchPartyState(
        [FromQuery] string roomId,
        [FromQuery] string? participantId = null,
        [FromQuery] string? profileId = null,
        [FromQuery] long sinceVersion = 0,
        [FromQuery] int waitMs = 0,
        [FromQuery] double? pos = null,
        [FromQuery] bool? buffering = null)
    {
        SetNoStoreSecurityHeaders();
        if (string.IsNullOrWhiteSpace(roomId))
        {
            return BadRequest(new { active = false, message = "Missing roomId." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, profileId, out var resolvedProfile);
        if (authError != null)
        {
            return authError;
        }

        var scopedStatePass = GetActiveWatchPartyGuestPass(config, caller);
        if (scopedStatePass != null
            && !string.Equals(StreamFlixWatchPartyService.SanitizeRoomCode(roomId), scopedStatePass.WatchPartyRoomId, StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(403, new { active = false, code = "guest_pass_restricted", message = "This Guest Pass is restricted to its assigned Watch Party." });
        }

        var preStateRoom = StreamFlixWatchPartyService.GetRoomSnapshot(roomId);
        if (preStateRoom != null && !IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, preStateRoom))
        {
            return WatchPartyMediaForbidden();
        }

        var participant = !string.IsNullOrWhiteSpace(participantId)
            ? BuildParticipantIdentity(
                caller,
                resolvedProfile,
                participantId,
                displayNameOverride: null,
                emojiOverride: null,
                colorOverride: null,
                positionSeconds: pos,
                isBuffering: buffering)
            : null;

        var room = await StreamFlixWatchPartyService.WaitForRoomStateAsync(
            roomId,
            participant,
            sinceVersion,
            waitMs,
            HttpContext.RequestAborted).ConfigureAwait(false);

        if (room == null)
        {
            await RevokeWatchPartyGuestPassesAsync(config, roomId).ConfigureAwait(false);
            return Ok(new
            {
                active = false,
                reason = "room_ended",
                serverNowUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                room = (object?)null,
            });
        }

        if (StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId))
        {
            await RevokeWatchPartyGuestPassesAsync(config, room.RoomId).ConfigureAwait(false);
            if (scopedStatePass != null)
            {
                return Ok(new
                {
                    active = false,
                    reason = "movie_ended",
                    serverNowUtcMs = room.ServerNowUtcMs,
                    room = (object?)null,
                });
            }
        }
        else if (scopedStatePass != null && !StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(scopedStatePass, out _))
        {
            await RevokeWatchPartyGuestPassesAsync(config, scopedStatePass.WatchPartyRoomId).ConfigureAwait(false);
            return Ok(new
            {
                active = false,
                reason = "pass_expired",
                serverNowUtcMs = room.ServerNowUtcMs,
                room = (object?)null,
            });
        }

        if (!IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, room))
        {
            return WatchPartyMediaForbidden();
        }

        SanitizeRoomSnapshotForCaller(caller, resolvedProfile, room);

        return Ok(new
        {
            active = true,
            serverNowUtcMs = room.ServerNowUtcMs,
            room,
        });
    }

    [HttpPost("WatchParty/CoWatchProgress")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> SyncCoWatchProgress([FromBody] SyncCoWatchProgressRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var authError = ValidateWatchPartyAccess(config, caller, request?.SourceProfileId, out var sourceProfile);
        if (authError != null)
        {
            return authError;
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { code = "guest_forbidden", message = "Co-watching progress sync is not available for Guest Pass sessions." });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        if (sourceProfile == null ? !effectiveAdmin : IsExternalUserProfile(sourceProfile))
        {
            return StatusCode(403, new { code = "external_profile_forbidden", message = "Co-watching progress sync is only available for household profiles." });
        }

        if (caller.JellyfinUser == null)
        {
            return StatusCode(401, new { code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." });
        }

        var rateKey = "cowatch_sync|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan) + "|" + caller.JellyfinUser.Id.ToString("N");
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 60, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new
            {
                code = "rate_limited",
                errorCode = StreamFlixErrorCodes.RateLimitedGeneric,
                retryAfterSeconds = secs,
                message = "Too many co-watch progress updates. Please wait a moment.",
            });
        }

        if (request == null
            || string.IsNullOrWhiteSpace(request.ItemId)
            || !Guid.TryParse(request.ItemId.Trim(), out var parsedItemId)
            || parsedItemId == Guid.Empty)
        {
            return BadRequest(new { code = "invalid_item_id", message = "A valid media item identifier is required." });
        }

        if (request.PositionTicks < 0)
        {
            return BadRequest(new { code = "invalid_position", message = "Playback position must be non-negative." });
        }

        var targetIds = (request.TargetProfileIds ?? new List<string>())
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Select(id => id.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(8)
            .ToList();
        if (targetIds.Count == 0)
        {
            return BadRequest(new { code = "invalid_targets", message = "Select at least one household profile to mirror progress to." });
        }

        var libItem = _libraryManager.GetItemById(parsedItemId);
        if (libItem == null || !JellyfinCompat.IsCoWatchPlayableItem(libItem))
        {
            return NotFound(new { code = "item_not_found", message = "Playable media item was not found." });
        }

        if (!effectiveAdmin
            && (!JellyfinCompat.IsItemVisibleCompat(libItem, caller.JellyfinUser)
                || !JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, caller.JellyfinUser, libItem, sourceProfile?.AllowedLibraryIds)))
        {
            return NotFound(new { code = "item_not_found", message = "Playable media item was not found." });
        }

        // Only trust server-side runtime metadata for 90% completion detection so a client cannot spoof tiny runTimeTicks
        var authoritativeRunTimeTicks = libItem.RunTimeTicks is > 0 ? libItem.RunTimeTicks : null;
        var parentSeriesRating = libItem is Episode epItem && epItem.SeriesId != Guid.Empty
            ? _libraryManager.GetItemById(epItem.SeriesId)?.OfficialRating
            : null;
        var itemKidsSafe = JellyfinCompat.IsKidsSafeOfficialRating(libItem.OfficialRating)
            && JellyfinCompat.IsKidsSafeOfficialRating(parentSeriesRating);

        var nowUtc = DateTime.UtcNow;
        var processedUserIds = new HashSet<Guid> { caller.JellyfinUser.Id };
        var syncedCount = 0;
        var updatedCount = 0;

        foreach (var targetProfileId in targetIds)
        {
            var targetProfile = FindProfile(config, targetProfileId);
            if (targetProfile == null
                || IsExternalUserProfile(targetProfile)
                || string.IsNullOrWhiteSpace(targetProfile.JellyfinUserId)
                || !Guid.TryParse(targetProfile.JellyfinUserId.Trim(), out var targetUserId)
                || targetUserId == Guid.Empty
                || !processedUserIds.Add(targetUserId))
            {
                continue;
            }

            var targetUser = _userManager.GetUserById(targetUserId);
            if (targetUser == null || StreamFlixStartupTask.IsUserDisabledCompat(targetUser))
            {
                continue;
            }

            // Prevent non-admin callers from overwriting watch history of Admin/Owner or PIN/account-locked profiles
            // unless both users are currently joined in the same active Watch Party room.
            if (!effectiveAdmin)
            {
                var targetIsProtected = StreamFlixStartupTask.IsOwnerProfile(targetProfile)
                    || IsProfileLinkedToAdmin(targetProfile)
                    || IsProfileUnlockGated(targetProfile)
                    || CheckGoogleLock(config, targetProfile, caller) != null;
                if (targetIsProtected && !StreamFlixWatchPartyService.AreUsersInSameActiveRoom(caller.JellyfinUser.Id, targetUserId))
                {
                    continue;
                }
            }

            if (!JellyfinCompat.IsItemVisibleCompat(libItem, targetUser)
                || !JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, targetUser, libItem, targetProfile.AllowedLibraryIds))
            {
                continue;
            }

            if (targetProfile.IsKids && !itemKidsSafe)
            {
                continue;
            }

            try
            {
                var userData = _userDataManager.GetUserData(targetUser, libItem);
                if (userData == null)
                {
                    continue;
                }

                var (changed, saveReason) = JellyfinCompat.ApplyCoWatchProgressToUserData(
                    userData,
                    request.PositionTicks,
                    authoritativeRunTimeTicks,
                    request.Completed,
                    nowUtc);
                syncedCount++;
                if (changed)
                {
                    JellyfinCompat.SaveUserDataCompat(_userDataManager, targetUser, libItem, userData, saveReason, HttpContext.RequestAborted);
                    JellyfinCompat.InvalidateSeriesUnplayedCacheForUser(targetUser.Id);
                    updatedCount++;
                }
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "StreamFlix: skipped co-watch progress mirror for item {ItemId}.", parsedItemId.ToString("N"));
            }
        }

        var clampedPos = authoritativeRunTimeTicks is > 0
            ? Math.Min(request.PositionTicks, authoritativeRunTimeTicks.Value)
            : request.PositionTicks;
        var effectiveCompleted = request.Completed
            || (authoritativeRunTimeTicks is > 0 && clampedPos >= (long)(authoritativeRunTimeTicks.Value * 0.90));

        return Ok(new
        {
            syncedCount,
            updatedCount,
            completed = effectiveCompleted,
        });
    }

    private ActionResult? ValidateWatchPartyAccess(
        PluginConfiguration config,
        CallerContext caller,
        string? requestedProfileId,
        out StreamFlixProfileConfig? resolvedProfile,
        bool allowClientApiTokenAuth = false)
    {
        resolvedProfile = null;
        if (!allowClientApiTokenAuth && !HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (!IsEffectiveActiveAdmin(caller) && caller.JellyfinUser == null)
        {
            return StatusCode(401, new { code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." });
        }

        if (!config.EnableWatchTogether)
        {
            return StatusCode(403, new { code = "watchparty_disabled", message = "Watch Together is turned off in StreamFlix settings." });
        }

        if (!IsEffectiveActiveAdmin(caller) && !IsGuestSession(caller) && caller.JellyfinUser != null
            && IsJellyfinUserKidsProfile(config, caller.JellyfinUser.Id))
        {
            return StatusCode(403, new { code = "kids_forbidden", message = "Watch Together is disabled for Kids profiles." });
        }

        resolvedProfile = ResolveWatchPartyProfile(config, caller, requestedProfileId, p => CheckGoogleLock(config, p, caller) == null);
        if (resolvedProfile?.IsKids == true)
        {
            return StatusCode(403, new { code = "kids_forbidden", message = "Watch Together is disabled for Kids profiles." });
        }

        if (!IsEffectiveActiveAdmin(caller) && !IsGuestSession(caller) && caller.JellyfinUser != null && resolvedProfile == null)
        {
            var hasLinkedProfile = (config.Profiles ?? new List<StreamFlixProfileConfig>())
                .Any(p => IsProfileLinkedToUserId(p, caller.JellyfinUser.Id));
            if (hasLinkedProfile)
            {
                return StatusCode(403, new
                {
                    code = "profile_account_mismatch",
                    errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                    message = "Select an authorized profile before using Watch Together.",
                });
            }
        }

        return null;
    }

    internal static StreamFlixProfileConfig? ResolveWatchPartyProfile(
        PluginConfiguration config,
        CallerContext caller,
        string? requestedProfileId,
        Func<StreamFlixProfileConfig, bool>? accountLockSatisfied = null)
    {
        if (IsGuestSession(caller))
        {
            return FindProfile(config, caller.Session?.LockedProfileId);
        }

        if (!IsEffectiveActiveAdminForConfig(config, caller))
        {
            if (caller.JellyfinUser == null)
            {
                return null;
            }

            var callerId = caller.JellyfinUser.Id;
            var linked = (config.Profiles ?? new List<StreamFlixProfileConfig>())
                .Where(p => IsProfileLinkedToUserId(p, callerId))
                .ToList();
            if (linked.Count == 0)
            {
                return null;
            }

            var kidsProfile = linked.FirstOrDefault(p => p.IsKids);
            if (kidsProfile != null)
            {
                return kidsProfile;
            }

            var lockCheck = accountLockSatisfied ?? (p => string.IsNullOrWhiteSpace(p.GoogleAccountEmail));
            var eligible = linked
                .Where(p => lockCheck(p)
                    && !(linked.Count > 1 && IsProfileUnlockGated(p)))
                .ToList();
            if (eligible.Count == 0)
            {
                return null;
            }

            if (!string.IsNullOrWhiteSpace(requestedProfileId))
            {
                return eligible.FirstOrDefault(p =>
                    string.Equals(p.Id, requestedProfileId, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(p.Name, requestedProfileId, StringComparison.OrdinalIgnoreCase));
            }

            if (eligible.Count == 1)
            {
                return eligible[0];
            }

            // Fail closed if multiple profiles share one Jellyfin user with different AllowedLibraryIds and profileId was omitted.
            var firstLibSig = BuildNormalizedLibraryScopeKey(eligible[0].AllowedLibraryIds);
            return eligible.All(p => string.Equals(BuildNormalizedLibraryScopeKey(p.AllowedLibraryIds), firstLibSig, StringComparison.Ordinal))
                ? eligible[0]
                : null;
        }

        return FindProfile(config, requestedProfileId)
            ?? (caller.JellyfinUser != null ? FindProfileLinkedToUserId(config, caller.JellyfinUser.Id) : null);
    }

    private static string BuildNormalizedLibraryScopeKey(List<string>? libraryIds)
    {
        if (libraryIds == null || libraryIds.Count == 0)
        {
            return string.Empty;
        }

        return string.Join(
            ",",
            libraryIds
                .Select(id => StreamFlixWatchPartyService.NormalizeGuidId(id))
                .Where(id => !string.IsNullOrEmpty(id))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderBy(id => id, StringComparer.OrdinalIgnoreCase));
    }

    private StreamFlixWatchPartyService.ParticipantUpdateInput BuildParticipantIdentity(
        CallerContext caller,
        StreamFlixProfileConfig? profile,
        string? rawParticipantId,
        string? displayNameOverride,
        string? emojiOverride,
        string? colorOverride,
        double? positionSeconds,
        bool? isBuffering)
    {
        var isGuest = IsGuestSession(caller);
        var jfUid = caller.JellyfinUser != null
            ? caller.JellyfinUser.Id.ToString("N")
            : (profile?.JellyfinUserId ?? caller.Session?.JellyfinUserId ?? string.Empty);

        // Normalize GUIDs so hyphenated and compact IDs share one owner scope; non-GUID OIDC subjects stay intact.
        if (Guid.TryParse(jfUid, out var parsedJfUid) && parsedJfUid != Guid.Empty)
        {
            jfUid = parsedJfUid.ToString("N");
        }

        var guestTokenSeed = string.Empty;
        if (isGuest && Request != null)
        {
            guestTokenSeed = Request.Headers[StreamFlixSessionService.HeaderName].ToString();
            if (string.IsNullOrWhiteSpace(guestTokenSeed))
            {
                guestTokenSeed = Request.Headers["X-Emby-Token"].ToString();
            }
        }

        var guestSessionSuffix = isGuest && !string.IsNullOrWhiteSpace(guestTokenSeed)
            ? (":" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(guestTokenSeed)), 0, 6).ToLowerInvariant())
            : string.Empty;
        var ownerScope = isGuest
            ? ("guest:" + (caller.Session?.GuestPassId ?? "guest") + guestSessionSuffix)
            : (!string.IsNullOrEmpty(jfUid)
                ? ("user:" + jfUid.ToLowerInvariant())
                : ("admin:" + (caller.Session?.Email ?? caller.Session?.Username ?? "admin").ToLowerInvariant()));

        var seed = !string.IsNullOrEmpty(profile?.Id)
            ? profile!.Id
            : (!string.IsNullOrEmpty(jfUid) ? jfUid : (caller.Session?.GuestPassId ?? "viewer"));

        var participantId = StreamFlixWatchPartyService.SanitizeParticipantId(rawParticipantId, seed);
        var displayName = !string.IsNullOrWhiteSpace(profile?.Name)
            ? profile!.Name
            : (!string.IsNullOrWhiteSpace(displayNameOverride)
                ? displayNameOverride!.Trim()
                : (caller.JellyfinUser?.Username ?? caller.Session?.Username ?? "Viewer"));

        var emoji = !string.IsNullOrWhiteSpace(profile?.AvatarEmoji)
            ? profile!.AvatarEmoji
            : (!string.IsNullOrWhiteSpace(emojiOverride) ? emojiOverride!.Trim() : "🎬");

        var color = SanitizeHexColor(!string.IsNullOrWhiteSpace(profile?.AvatarColorHex) ? profile!.AvatarColorHex : colorOverride);

        return new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = participantId,
            OwnerScope = ownerScope,
            IsGuestSession = isGuest,
            JellyfinUserId = jfUid,
            ProfileId = profile?.Id ?? string.Empty,
            DisplayName = displayName,
            AvatarEmoji = emoji,
            AvatarColorHex = color,
            PositionSeconds = positionSeconds,
            IsBuffering = isBuffering,
        };
    }

    // Lobby rooms (no media yet) stay visible; rooms playing an item outside the caller's library/profile scope are hidden.
    internal static bool IsWatchPartyRoomMediaVisible(StreamFlixWatchPartyService.RoomSnapshot? room, Func<string, bool> canSeeItem) =>
        room != null && (string.IsNullOrEmpty(room.ItemId) || canSeeItem(room.ItemId));

    private StreamFlixGuestPass? GetActiveWatchPartyGuestPass(PluginConfiguration config, CallerContext caller)
    {
        if (!IsGuestSession(caller) || string.IsNullOrWhiteSpace(caller.Session?.GuestPassId))
        {
            return null;
        }

        var pass = (config.GuestPasses ?? new List<StreamFlixGuestPass>())
            .FirstOrDefault(g => string.Equals(g.Id, caller.Session.GuestPassId, StringComparison.Ordinal));
        return pass != null && !string.IsNullOrWhiteSpace(pass.WatchPartyRoomId) ? pass : null;
    }

    private bool IsWatchPartyRoomVisibleToCaller(
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile,
        StreamFlixWatchPartyService.RoomSnapshot? room)
    {
        if (room == null)
        {
            return false;
        }

        var wpPass = GetActiveWatchPartyGuestPass(Config, caller);
        if (wpPass != null && !string.Equals(room.RoomId, wpPass.WatchPartyRoomId, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return IsWatchPartyRoomMediaVisible(room, itemId => CanCallerSeeWatchPartyItem(caller, resolvedProfile, itemId));
    }

    private bool CanCallerSeeWatchPartyItem(CallerContext caller, StreamFlixProfileConfig? resolvedProfile, string? itemId) =>
        TryResolveScopedWatchPartyMedia(caller, resolvedProfile, false, itemId, null, null, null, null, null, null).Error == null;

    /// <summary>
    /// Strips the shared Up Next queue for Guest Pass sessions and drops queued titles outside the caller's
    /// library, parental-rating, and profile scope so restricted item IDs and names never leak to other members.
    /// </summary>
    private void SanitizeRoomSnapshotForCaller(CallerContext caller, StreamFlixProfileConfig? resolvedProfile, StreamFlixWatchPartyService.RoomSnapshot room) =>
        FilterUpNextQueueForCaller(room, IsGuestSession(caller), IsEffectiveActiveAdmin(caller), itemId => CanCallerSeeWatchPartyItem(caller, resolvedProfile, itemId));

    internal static void FilterUpNextQueueForCaller(StreamFlixWatchPartyService.RoomSnapshot room, bool isGuest, bool isAdmin, Func<string, bool> canSeeItem)
    {
        if (isGuest)
        {
            room.UpNextQueue.Clear();
        }
        else if (!isAdmin)
        {
            room.UpNextQueue.RemoveAll(q => !canSeeItem(q.ItemId));
        }
    }

    /// <summary>The queue entry <c>queue_play_next</c> would start: the requested entry, or the head of the queue when none is given.</summary>
    internal static StreamFlixWatchPartyService.QueueItemSnapshot? FindPlayNextTarget(StreamFlixWatchPartyService.RoomSnapshot room, string? queueEntryId) =>
        string.IsNullOrWhiteSpace(queueEntryId)
            ? room.UpNextQueue.FirstOrDefault()
            : room.UpNextQueue.FirstOrDefault(q => string.Equals(q.EntryId, queueEntryId.Trim(), StringComparison.Ordinal));

    private ObjectResult? TryConsumeWatchPartyRate(string bucketKey, int max, TimeSpan window, string message)
    {
        if (StreamFlixSessionService.TryConsumeRateWindow(bucketKey, max, window, out var retryAfter))
        {
            return null;
        }

        var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
        Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
        return StatusCode(429, new { active = true, code = "rate_limited", retryAfterSeconds = secs, message });
    }

    private List<StreamFlixWatchPartyService.RoomSnapshot> ListWatchPartyRoomsForCaller(
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile)
    {
        var list = StreamFlixWatchPartyService.ListActiveRooms()
            .Where(r => IsWatchPartyRoomVisibleToCaller(caller, resolvedProfile, r))
            .ToList();
        foreach (var r in list)
        {
            r.ChatMessages.Clear();
            r.Reactions.Clear();
            r.UpNextQueue.Clear();
        }

        return list;
    }

    private ObjectResult WatchPartyMediaForbidden() =>
        StatusCode(403, new { active = false, code = "watchparty_media_forbidden", message = "This Watch Party is playing a title that is not available to your profile." });

    private (ActionResult? Error, string? ItemId, string? ItemName, string? SeriesName, int? SeasonNumber, int? EpisodeNumber, string? ItemType, long? RunTimeTicks) TryResolveScopedWatchPartyMedia(
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile,
        bool allowEmptyItemId,
        string? itemId,
        string? itemName,
        string? seriesName,
        int? seasonNumber,
        int? episodeNumber,
        string? itemType,
        long? runTimeTicks)
    {
        if (string.IsNullOrWhiteSpace(itemId))
        {
            if (allowEmptyItemId)
            {
                return (null, null, null, null, null, null, null, null);
            }

            return (BadRequest(new { code = "invalid_item_id", message = "Choose a valid movie or episode to watch together." }), null, null, null, null, null, null, null);
        }

        if (!Guid.TryParse(itemId.Trim(), out var parsedId) || parsedId == Guid.Empty)
        {
            return (BadRequest(new { code = "invalid_item_id", message = "Choose a valid movie or episode to watch together." }), null, null, null, null, null, null, null);
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        try
        {
            var libItem = _libraryManager.GetItemById(parsedId);
            if (libItem == null
                || (!effectiveAdmin && (caller.JellyfinUser == null
                    || !JellyfinCompat.IsItemVisibleCompat(libItem, caller.JellyfinUser)
                    || !JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, caller.JellyfinUser, libItem, resolvedProfile?.AllowedLibraryIds)
                    || (resolvedProfile?.IsKids == true && !JellyfinCompat.IsKidsSafeItem(libItem)))))
            {
                return (NotFound(new { code = "item_not_found", message = "Media item was not found." }), null, null, null, null, null, null, null);
            }

            // Always derive media metadata and authoritative runtime from Jellyfin's library item server-side
            // so clients cannot spoof item names or tiny runTimeTicks to prematurely expire Watch Party Guest Passes.
            var resolvedName = !string.IsNullOrWhiteSpace(libItem.Name) ? libItem.Name : itemName;
            var resolvedType = libItem.GetType().Name;
            var resolvedTicks = libItem.RunTimeTicks is > 0 ? libItem.RunTimeTicks : null;
            var resolvedSeason = libItem.ParentIndexNumber ?? seasonNumber;
            var resolvedEp = libItem.IndexNumber ?? episodeNumber;
            var resolvedSeries = libItem is Episode ep && !string.IsNullOrWhiteSpace(ep.SeriesName)
                ? ep.SeriesName
                : seriesName;

            return (null, parsedId.ToString("N"), resolvedName, resolvedSeries, resolvedSeason, resolvedEp, resolvedType, resolvedTicks);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: non-fatal lookup skipped for Watch Party item {ItemId}.", parsedId.ToString("N"));
            if (!effectiveAdmin)
            {
                return (NotFound(new { code = "item_not_found", message = "Media item was not found." }), null, null, null, null, null, null, null);
            }
        }

        return (null, parsedId.ToString("N"), itemName, seriesName, seasonNumber, episodeNumber, itemType, runTimeTicks);
    }
}
