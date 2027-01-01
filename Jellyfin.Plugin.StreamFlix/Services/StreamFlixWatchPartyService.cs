using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Server-authoritative real-time Watch Party room &amp; timeline synchronization engine for StreamFlix.
/// Uses monotonic server-side elapsed timeline math and <see cref="TaskCompletionSource{TResult}"/> instant-wake
/// HTTP long-polling so playback stays locked across browsers, mobile apps, and reverse proxies without WebSocket breakage.
/// </summary>
public static class StreamFlixWatchPartyService
{
    private const int MaxActiveRooms = 32;
    private const int MaxParticipantsPerRoom = 24;
    private const int MaxChatMessagesPerRoom = 60;
    private const int MaxReactionsPerRoom = 24;
    private const int MaxQueueItemsPerRoom = 20;
    private static readonly TimeSpan ReactionRetentionWindow = TimeSpan.FromSeconds(12);
    private static readonly HashSet<string> AllowedReactionKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "heart", "laugh", "fire", "clap", "wow", "popcorn", "cry", "thumbsup",
    };
    private static readonly Regex ControlCharsRegex = new(@"[\x00-\x1F\x7F]+", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly TimeSpan ParticipantStaleTimeout = TimeSpan.FromSeconds(45);
    private static readonly TimeSpan EmptyRoomGraceTimeout = TimeSpan.FromMinutes(20);
    private static readonly TimeSpan MaxRoomIdleLifetime = TimeSpan.FromHours(8);
    internal static readonly TimeSpan WatchPartyGuestPassHardCeiling = TimeSpan.FromHours(6);
    private const double MovieCompletionEdgeToleranceSeconds = 1.5;
    private const double MinTrackableMovieDurationSeconds = 10.0;
    private const string RoomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private static readonly Regex SafeCodeRegex = new(
        @"^[A-Za-z0-9-]{4,36}$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));
    private static readonly Regex SafeHexColorRegex = new(
        @"^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));

    private static readonly ConcurrentDictionary<string, WatchPartyRoom> Rooms = new(StringComparer.OrdinalIgnoreCase);
    private static readonly object CreateRoomLock = new();

    public sealed class ParticipantUpdateInput
    {
        public string ParticipantId { get; set; } = string.Empty;

        public string OwnerScope { get; init; } = string.Empty;

        public bool IsGuestSession { get; init; }

        public string JellyfinUserId { get; init; } = string.Empty;

        public string ProfileId { get; init; } = string.Empty;

        public string DisplayName { get; init; } = "Viewer";

        public string AvatarEmoji { get; init; } = "🎬";

        public string AvatarColorHex { get; init; } = "#E50914";

        public double? PositionSeconds { get; init; }

        public bool? IsBuffering { get; init; }

        public string? Message { get; init; }

        public string? Reaction { get; init; }

        public string? QueueEntryId { get; init; }
    }

    public sealed class CreateRoomInput
    {
        public string Name { get; init; } = string.Empty;

        public bool HostControlOnly { get; init; }

        public string? ItemId { get; init; }

        public string? ItemName { get; init; }

        public string? SeriesName { get; init; }

        public int? SeasonNumber { get; init; }

        public int? EpisodeNumber { get; init; }

        public string? ItemType { get; init; }

        public long? RunTimeTicks { get; init; }

        public double? StartPositionSeconds { get; init; }

        public bool? IsPlaying { get; init; }
    }

    public sealed class CommandInput
    {
        public string Action { get; init; } = string.Empty;

        public string? ActionId { get; init; }

        public double? PositionSeconds { get; init; }

        public bool? IsPlaying { get; init; }

        public bool? HostControlOnly { get; init; }

        public string? ItemId { get; init; }

        public string? ItemName { get; init; }

        public string? SeriesName { get; init; }

        public int? SeasonNumber { get; init; }

        public int? EpisodeNumber { get; init; }

        public string? ItemType { get; init; }

        public long? RunTimeTicks { get; init; }

        public bool? IsBuffering { get; init; }

        public string? Message { get; init; }

        public string? Reaction { get; init; }

        public string? QueueEntryId { get; init; }
    }

    public sealed class RoomSnapshot
    {
        [JsonPropertyName("roomId")]
        public string RoomId { get; init; } = string.Empty;

        [JsonPropertyName("groupId")]
        public string GroupId { get; init; } = string.Empty;

        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("groupName")]
        public string GroupName { get; init; } = string.Empty;

        [JsonPropertyName("version")]
        public long Version { get; init; }

        [JsonPropertyName("serverNowUtcMs")]
        public long ServerNowUtcMs { get; init; }

        [JsonPropertyName("hostParticipantId")]
        public string HostParticipantId { get; init; } = string.Empty;

        [JsonPropertyName("hostProfileId")]
        public string HostProfileId { get; init; } = string.Empty;

        [JsonPropertyName("creatorProfileId")]
        public string CreatorProfileId { get; init; } = string.Empty;

        [JsonPropertyName("hostName")]
        public string HostName { get; init; } = string.Empty;

        [JsonPropertyName("hostControlOnly")]
        public bool HostControlOnly { get; init; }

        [JsonPropertyName("itemId")]
        public string ItemId { get; init; } = string.Empty;

        [JsonPropertyName("itemName")]
        public string ItemName { get; init; } = string.Empty;

        [JsonPropertyName("seriesName")]
        public string SeriesName { get; init; } = string.Empty;

        [JsonPropertyName("seasonNumber")]
        public int? SeasonNumber { get; init; }

        [JsonPropertyName("episodeNumber")]
        public int? EpisodeNumber { get; init; }

        [JsonPropertyName("itemType")]
        public string ItemType { get; init; } = string.Empty;

        [JsonPropertyName("runTimeTicks")]
        public long? RunTimeTicks { get; init; }

        [JsonPropertyName("isPlaying")]
        public bool IsPlaying { get; init; }

        [JsonPropertyName("state")]
        public string State { get; init; } = "Ready";

        [JsonPropertyName("basePositionSeconds")]
        public double BasePositionSeconds { get; init; }

        [JsonPropertyName("expectedPositionSeconds")]
        public double ExpectedPositionSeconds { get; init; }

        [JsonPropertyName("stateUpdatedAtUtcMs")]
        public long StateUpdatedAtUtcMs { get; init; }

        [JsonPropertyName("lastActionId")]
        public string LastActionId { get; init; } = string.Empty;

        [JsonPropertyName("lastActionKind")]
        public string LastActionKind { get; init; } = string.Empty;

        [JsonPropertyName("lastActorParticipantId")]
        public string LastActorParticipantId { get; init; } = string.Empty;

        [JsonPropertyName("lastActionBy")]
        public string LastActionBy { get; init; } = string.Empty;

        [JsonPropertyName("lastActionText")]
        public string LastActionText { get; init; } = string.Empty;

        [JsonPropertyName("lastActionAtUtcMs")]
        public long LastActionAtUtcMs { get; init; }

        [JsonPropertyName("participantCount")]
        public int ParticipantCount { get; init; }

        [JsonPropertyName("participants")]
        public List<ParticipantSnapshot> Participants { get; init; } = new();

        [JsonPropertyName("chatMessages")]
        public List<ChatMessageSnapshot> ChatMessages { get; init; } = new();

        [JsonPropertyName("reactions")]
        public List<ReactionSnapshot> Reactions { get; init; } = new();

        [JsonPropertyName("upNextQueue")]
        public List<QueueItemSnapshot> UpNextQueue { get; init; } = new();
    }

    public sealed class ChatMessageSnapshot
    {
        [JsonPropertyName("id")]
        public string Id { get; init; } = string.Empty;

        [JsonPropertyName("participantId")]
        public string ParticipantId { get; init; } = string.Empty;

        [JsonPropertyName("displayName")]
        public string DisplayName { get; init; } = string.Empty;

        [JsonPropertyName("avatarEmoji")]
        public string AvatarEmoji { get; init; } = string.Empty;

        [JsonPropertyName("avatarColorHex")]
        public string AvatarColorHex { get; init; } = string.Empty;

        [JsonPropertyName("text")]
        public string Text { get; init; } = string.Empty;

        [JsonPropertyName("sentAtUtcMs")]
        public long SentAtUtcMs { get; init; }
    }

    public sealed class ReactionSnapshot
    {
        [JsonPropertyName("id")]
        public string Id { get; init; } = string.Empty;

        [JsonPropertyName("participantId")]
        public string ParticipantId { get; init; } = string.Empty;

        [JsonPropertyName("displayName")]
        public string DisplayName { get; init; } = string.Empty;

        [JsonPropertyName("reaction")]
        public string Reaction { get; init; } = string.Empty;

        [JsonPropertyName("sentAtUtcMs")]
        public long SentAtUtcMs { get; init; }
    }

    public sealed class QueueItemSnapshot
    {
        [JsonPropertyName("entryId")]
        public string EntryId { get; init; } = string.Empty;

        [JsonPropertyName("itemId")]
        public string ItemId { get; init; } = string.Empty;

        [JsonPropertyName("itemName")]
        public string ItemName { get; init; } = string.Empty;

        [JsonPropertyName("seriesName")]
        public string SeriesName { get; init; } = string.Empty;

        [JsonPropertyName("seasonNumber")]
        public int? SeasonNumber { get; init; }

        [JsonPropertyName("episodeNumber")]
        public int? EpisodeNumber { get; init; }

        [JsonPropertyName("itemType")]
        public string ItemType { get; init; } = string.Empty;

        [JsonPropertyName("runTimeTicks")]
        public long? RunTimeTicks { get; init; }

        [JsonPropertyName("addedBy")]
        public string AddedBy { get; init; } = string.Empty;
    }

    public sealed class ParticipantSnapshot
    {
        [JsonPropertyName("participantId")]
        public string ParticipantId { get; init; } = string.Empty;

        [JsonPropertyName("profileId")]
        public string ProfileId { get; init; } = string.Empty;

        [JsonPropertyName("displayName")]
        public string DisplayName { get; init; } = string.Empty;

        [JsonPropertyName("avatarEmoji")]
        public string AvatarEmoji { get; init; } = string.Empty;

        [JsonPropertyName("avatarColorHex")]
        public string AvatarColorHex { get; init; } = string.Empty;

        [JsonPropertyName("isHost")]
        public bool IsHost { get; init; }

        [JsonPropertyName("positionSeconds")]
        public double PositionSeconds { get; init; }

        [JsonPropertyName("isBuffering")]
        public bool IsBuffering { get; init; }
    }

    private sealed class WatchPartyParticipant
    {
        public string ParticipantId { get; set; } = string.Empty;

        public string OwnerScope { get; set; } = string.Empty;

        public bool IsGuestSession { get; set; }

        public string JellyfinUserId { get; set; } = string.Empty;

        public string ProfileId { get; set; } = string.Empty;

        public string DisplayName { get; set; } = "Viewer";

        public string AvatarEmoji { get; set; } = "🎬";

        public string AvatarColorHex { get; set; } = "#E50914";

        public double PositionSeconds { get; set; }

        public bool IsBuffering { get; set; }

        public DateTimeOffset JoinedAtUtc { get; set; }

        public DateTimeOffset LastSeenUtc { get; set; }
    }

    private sealed class WatchPartyRoom
    {
        public object SyncRoot { get; } = new();

        public string RoomId { get; set; } = string.Empty;

        public string Name { get; set; } = string.Empty;

        public DateTimeOffset CreatedAtUtc { get; set; }

        public DateTimeOffset LastActivityUtc { get; set; }

        public DateTimeOffset? EmptySinceUtc { get; set; }

        public string HostParticipantId { get; set; } = string.Empty;

        public string HostOwnerScope { get; set; } = string.Empty;

        public string HostProfileId { get; set; } = string.Empty;

        public string CreatorParticipantId { get; set; } = string.Empty;

        public string CreatorOwnerScope { get; set; } = string.Empty;

        public string CreatorProfileId { get; set; } = string.Empty;

        public string HostName { get; set; } = string.Empty;

        public bool HostControlOnly { get; set; }

        public long Version { get; set; } = 1;

        public string ItemId { get; set; } = string.Empty;

        public string ItemName { get; set; } = string.Empty;

        public string SeriesName { get; set; } = string.Empty;

        public int? SeasonNumber { get; set; }

        public int? EpisodeNumber { get; set; }

        public string ItemType { get; set; } = string.Empty;

        public long? RunTimeTicks { get; set; }

        public bool IsPlaying { get; set; }

        public string MovieCompletedItemId { get; set; } = string.Empty;

        public List<ChatMessageSnapshot> ChatMessages { get; } = new();

        public List<ReactionSnapshot> Reactions { get; } = new();

        public List<QueueItemSnapshot> UpNextQueue { get; } = new();

        public double BasePositionSeconds { get; set; }

        public DateTimeOffset StateUpdatedAtUtc { get; set; }

        public string LastActionId { get; set; } = string.Empty;

        public string LastActionKind { get; set; } = string.Empty;

        public string LastActorParticipantId { get; set; } = string.Empty;

        public string LastActionBy { get; set; } = string.Empty;

        public string LastActionText { get; set; } = string.Empty;

        public DateTimeOffset LastActionAtUtc { get; set; }

        public Dictionary<string, WatchPartyParticipant> Participants { get; } = new(StringComparer.Ordinal);

        public TaskCompletionSource<bool> ChangeSignal { get; set; } = CreateSignal();
    }

    public static string? SanitizeRoomCode(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (!SafeCodeRegex.IsMatch(trimmed))
        {
            return null;
        }

        return trimmed.ToUpperInvariant();
    }

    public static string SanitizeParticipantId(string? raw, string fallbackSeed)
    {
        var candidate = (raw ?? string.Empty).Trim();
        if (candidate.Length >= 6 && candidate.Length <= 64 && SafeCodeRegex.IsMatch(candidate.Replace('_', '-')))
        {
            return candidate;
        }

        var fallback = Regex.Replace(fallbackSeed ?? string.Empty, @"[^A-Za-z0-9-]", string.Empty);
        if (fallback.Length >= 6)
        {
            return "wp-" + fallback.Substring(0, Math.Min(24, fallback.Length));
        }

        return "wp-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
    }

    public static List<RoomSnapshot> ListActiveRooms()
    {
        var now = DateTimeOffset.UtcNow;
        PruneRooms(now);

        var snapshots = new List<RoomSnapshot>();
        foreach (var kvp in Rooms)
        {
            var room = kvp.Value;
            lock (room.SyncRoot)
            {
                PruneStaleParticipantsNoLock(room, now);
                if (IsRoomExpiredNoLock(room, now))
                {
                    if (Rooms.TryRemove(kvp.Key, out var removed))
                    {
                        SignalRoomWaitersNoLock(removed);
                    }

                    continue;
                }

                snapshots.Add(BuildSnapshotNoLock(room, now));
            }
        }

        return snapshots
            .OrderByDescending(r => r.ParticipantCount)
            .ThenByDescending(r => r.StateUpdatedAtUtcMs)
            .ToList();
    }

    public static string NormalizeGuidId(string? rawId)
    {
        return Guid.TryParse((rawId ?? string.Empty).Trim(), out var parsed) && parsed != Guid.Empty
            ? parsed.ToString("N")
            : string.Empty;
    }

    public static bool TryGetActiveRoomMediaScope(string? rawRoomId, out string itemId, out string itemName)
    {
        return TryGetActiveRoomGuestPassState(rawRoomId, DateTimeOffset.UtcNow, out itemId, out itemName, out _, out _, mutateRoom: true);
    }

    internal static bool TryGetActiveRoomGuestPassState(
        string? rawRoomId,
        DateTimeOffset nowUtc,
        out string itemId,
        out string itemName,
        out bool isPlaying,
        out bool isMovieCompleted,
        bool mutateRoom = true)
    {
        itemId = string.Empty;
        itemName = string.Empty;
        isPlaying = false;
        isMovieCompleted = false;
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code) || !Rooms.TryGetValue(code, out var room))
        {
            return false;
        }

        lock (room.SyncRoot)
        {
            if (mutateRoom)
            {
                PruneStaleParticipantsNoLock(room, nowUtc);
                if (IsRoomExpiredNoLock(room, nowUtc))
                {
                    if (Rooms.TryRemove(code, out var removed))
                    {
                        SignalRoomWaitersNoLock(removed);
                    }

                    return false;
                }

                if (CheckAndMarkMovieCompletedNoLock(room, nowUtc))
                {
                    BumpVersionAndSignalNoLock(room);
                }
            }

            itemId = NormalizeGuidId(room.ItemId);
            itemName = room.ItemName ?? string.Empty;
            var movieCompleted = !string.IsNullOrEmpty(itemId)
                && string.Equals(room.MovieCompletedItemId, itemId, StringComparison.OrdinalIgnoreCase);
            if (!mutateRoom && !movieCompleted && !string.IsNullOrEmpty(itemId) && room.IsPlaying && room.RunTimeTicks is > 0)
            {
                var durationSec = room.RunTimeTicks.Value / 10_000_000.0;
                if (durationSec >= MinTrackableMovieDurationSeconds
                    && ComputeExpectedPositionNoLock(room, nowUtc) >= durationSec - MovieCompletionEdgeToleranceSeconds)
                {
                    movieCompleted = true;
                }
            }

            isPlaying = room.IsPlaying && !movieCompleted && !string.IsNullOrEmpty(itemId);
            isMovieCompleted = movieCompleted;
            return true;
        }
    }

    internal static bool IsRoomMovieCompleted(string? rawRoomId, DateTimeOffset? nowUtc = null)
    {
        return TryGetActiveRoomGuestPassState(rawRoomId, nowUtc ?? DateTimeOffset.UtcNow, out _, out _, out _, out var completed, mutateRoom: !nowUtc.HasValue)
            && completed;
    }

    internal static DateTimeOffset ComputeWatchPartyGuestPassHardCeiling(StreamFlixGuestPass pass, DateTimeOffset baseExpires)
    {
        if (DateTimeOffset.TryParse(pass.CreatedAtUtc, out var createdAt))
        {
            var cap = createdAt.Add(WatchPartyGuestPassHardCeiling);
            return baseExpires > cap ? baseExpires : cap;
        }

        return baseExpires.AddHours(4);
    }

    /// <summary>
    /// Validates whether a Watch-Party-scoped Guest Pass is still active: bound to a live room and original title,
    /// cut immediately once the movie finishes, and expired after its base window (2h default) unless a movie is
    /// currently playing (up to the 6h hard safety ceiling). Non-Watch-Party Guest Passes always return <see langword="true"/>.
    /// </summary>
    public static bool IsWatchPartyGuestPassActive(StreamFlixGuestPass? pass, out string? failureReason) =>
        IsWatchPartyGuestPassActiveInternal(pass, DateTimeOffset.UtcNow, mutateRoom: true, out failureReason);

    internal static bool IsWatchPartyGuestPassActive(StreamFlixGuestPass? pass, DateTimeOffset nowUtc, out string? failureReason) =>
        IsWatchPartyGuestPassActiveInternal(pass, nowUtc, mutateRoom: false, out failureReason);

    private static bool IsWatchPartyGuestPassActiveInternal(StreamFlixGuestPass? pass, DateTimeOffset nowUtc, bool mutateRoom, out string? failureReason)
    {
        failureReason = null;
        if (pass == null || string.IsNullOrWhiteSpace(pass.WatchPartyRoomId))
        {
            return true;
        }

        if (pass.Revoked)
        {
            failureReason = "This Guest Pass has been revoked.";
            return false;
        }

        if (!DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var baseExpires))
        {
            failureReason = "This Watch Party Guest Pass has expired.";
            return false;
        }

        var hardCeiling = ComputeWatchPartyGuestPassHardCeiling(pass, baseExpires);
        if (nowUtc >= hardCeiling)
        {
            failureReason = "This Watch Party Guest Pass has expired.";
            return false;
        }

        if (!TryGetActiveRoomGuestPassState(pass.WatchPartyRoomId, nowUtc, out var liveItemId, out _, out var isPlaying, out var isMovieCompleted, mutateRoom: mutateRoom))
        {
            failureReason = "This Watch Party has ended.";
            return false;
        }

        var lockedItem = NormalizeGuidId(pass.WatchPartyItemId);
        if (!string.IsNullOrEmpty(lockedItem)
            && !string.IsNullOrEmpty(liveItemId)
            && !string.Equals(lockedItem, liveItemId, StringComparison.OrdinalIgnoreCase))
        {
            failureReason = "This Watch Party movie has ended.";
            return false;
        }

        if (isMovieCompleted)
        {
            failureReason = "This Watch Party movie has ended.";
            return false;
        }

        if (nowUtc >= baseExpires)
        {
            var movieActivelyPlaying = !string.IsNullOrEmpty(liveItemId) && isPlaying;
            if (!movieActivelyPlaying)
            {
                failureReason = "This Watch Party Guest Pass has expired.";
                return false;
            }
        }

        return true;
    }

    public static bool IsRoomActive(string? rawRoomId)
    {
        return TryGetActiveRoomMediaScope(rawRoomId, out _, out _);
    }

    public static (RoomSnapshot? Room, string? ErrorMessage) CreateRoom(CreateRoomInput input, ParticipantUpdateInput creator)
    {
        var now = DateTimeOffset.UtcNow;
        PruneRooms(now);

        lock (CreateRoomLock)
        {
            if (Rooms.Count >= MaxActiveRooms)
            {
                PruneRooms(now);
                if (Rooms.Count >= MaxActiveRooms)
                {
                    return (null, "Too many active Watch Parties right now. Join an existing room or close an unused one.");
                }
            }

            RemoveParticipantFromOtherRooms(creator.ParticipantId, creator.OwnerScope, exceptRoomId: null, now, creator);

            var roomId = GenerateUniqueRoomCode();
            var cleanName = CleanShortText(input.Name, 64);
            if (string.IsNullOrEmpty(cleanName))
            {
                cleanName = $"{CleanShortText(creator.DisplayName, 28)}'s Watch Party";
            }

            var cleanItemId = CleanItemId(input.ItemId);
            var startPos = ClampSeconds(input.StartPositionSeconds ?? 0, input.RunTimeTicks);
            var startPlaying = !string.IsNullOrEmpty(cleanItemId) && (input.IsPlaying ?? false);

            var cleanCreatorProfileId = CleanShortText(creator.ProfileId, 48);
            var room = new WatchPartyRoom
            {
                RoomId = roomId,
                Name = cleanName,
                CreatedAtUtc = now,
                LastActivityUtc = now,
                EmptySinceUtc = null,
                HostParticipantId = creator.ParticipantId,
                HostOwnerScope = creator.OwnerScope ?? string.Empty,
                HostProfileId = cleanCreatorProfileId,
                CreatorParticipantId = creator.ParticipantId,
                CreatorOwnerScope = creator.OwnerScope ?? string.Empty,
                CreatorProfileId = cleanCreatorProfileId,
                HostName = CleanShortText(creator.DisplayName, 32),
                HostControlOnly = input.HostControlOnly,
                Version = 1,
                ItemId = cleanItemId,
                ItemName = CleanShortText(input.ItemName, 120),
                SeriesName = CleanShortText(input.SeriesName, 120),
                SeasonNumber = input.SeasonNumber,
                EpisodeNumber = input.EpisodeNumber,
                ItemType = CleanShortText(input.ItemType, 32),
                RunTimeTicks = input.RunTimeTicks is > 0 ? input.RunTimeTicks : null,
                IsPlaying = startPlaying,
                BasePositionSeconds = startPos,
                StateUpdatedAtUtc = now,
                LastActionKind = "created",
                LastActorParticipantId = creator.ParticipantId,
                LastActionBy = CleanShortText(creator.DisplayName, 32),
                LastActionText = $"{CleanShortText(creator.DisplayName, 32)} started the party",
                LastActionAtUtc = now,
            };

            UpsertParticipantNoLock(room, creator, now, migrateDuplicate: true);
            Rooms[roomId] = room;

            lock (room.SyncRoot)
            {
                return (BuildSnapshotNoLock(room, now), null);
            }
        }
    }

    public static (RoomSnapshot? Room, string? ErrorMessage) JoinRoom(string rawRoomId, ParticipantUpdateInput participant)
    {
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code))
        {
            return (null, "Enter a valid Watch Party code.");
        }

        var now = DateTimeOffset.UtcNow;
        PruneRooms(now);

        if (!Rooms.TryGetValue(code, out var room))
        {
            return (null, "That Watch Party room is no longer active.");
        }

        lock (room.SyncRoot)
        {
            ResolveScopedParticipantIdNoLock(room, participant);
        }

        RemoveParticipantFromOtherRooms(participant.ParticipantId, participant.OwnerScope, exceptRoomId: room.RoomId, now, participant);

        lock (room.SyncRoot)
        {
            ResolveScopedParticipantIdNoLock(room, participant);
            PruneStaleParticipantsNoLock(room, now);
            var existingDupId = FindDuplicateParticipantIdNoLock(room, participant);
            var alreadyPresent = room.Participants.ContainsKey(participant.ParticipantId) || !string.IsNullOrEmpty(existingDupId);
            if (!alreadyPresent && room.Participants.Count >= MaxParticipantsPerRoom)
            {
                return (null, "This Watch Party room is full.");
            }

            var isNewMember = !alreadyPresent;
            UpsertParticipantNoLock(room, participant, now, migrateDuplicate: true);
            room.EmptySinceUtc = null;
            room.LastActivityUtc = now;

            if (string.IsNullOrEmpty(room.HostParticipantId) || !room.Participants.ContainsKey(room.HostParticipantId))
            {
                room.HostParticipantId = participant.ParticipantId;
                room.HostOwnerScope = participant.OwnerScope ?? string.Empty;
                room.HostProfileId = CleanShortText(participant.ProfileId, 48);
                room.HostName = CleanShortText(participant.DisplayName, 32);
            }

            if (isNewMember)
            {
                room.LastActionKind = "join";
                room.LastActorParticipantId = participant.ParticipantId;
                room.LastActionBy = CleanShortText(participant.DisplayName, 32);
                room.LastActionText = $"{room.LastActionBy} joined the party";
                room.LastActionAtUtc = now;
                BumpVersionAndSignalNoLock(room);
            }

            return (BuildSnapshotNoLock(room, now), null);
        }
    }

    public static bool LeaveRoom(
        string? rawRoomId,
        string participantId,
        bool closeRoomIfHost = false,
        string? profileId = null,
        bool isHouseholdAdmin = false,
        string? ownerScope = null,
        bool isGuestSession = false)
    {
        var now = DateTimeOffset.UtcNow;
        if (string.IsNullOrWhiteSpace(rawRoomId))
        {
            RemoveParticipantFromOtherRooms(participantId, ownerScope, exceptRoomId: null, now);
            return true;
        }

        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code) || !Rooms.TryGetValue(code, out var room))
        {
            return false;
        }

        var cleanProfile = CleanShortText(profileId, 48);

        lock (room.SyncRoot)
        {
            var effectiveParticipantId = ResolveEffectiveExistingParticipantIdNoLock(room, participantId, ownerScope);
            var isCallerHostOrAdmin = isHouseholdAdmin
                || (string.Equals(room.HostParticipantId, effectiveParticipantId, StringComparison.Ordinal) && MatchesOwnerScope(room.HostOwnerScope, ownerScope))
                || (string.Equals(room.CreatorParticipantId, effectiveParticipantId, StringComparison.Ordinal) && MatchesOwnerScope(room.CreatorOwnerScope, ownerScope))
                || (!isGuestSession && !string.IsNullOrEmpty(cleanProfile) && (
                    string.Equals(room.HostProfileId, cleanProfile, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(room.CreatorProfileId, cleanProfile, StringComparison.OrdinalIgnoreCase)));

            var removed = false;
            WatchPartyParticipant? leavingMember = null;
            if (room.Participants.TryGetValue(effectiveParticipantId, out var existingMember)
                && (isHouseholdAdmin || MatchesOwnerScope(existingMember.OwnerScope, ownerScope)))
            {
                removed = room.Participants.Remove(effectiveParticipantId, out leavingMember);
            }

            PruneStaleParticipantsNoLock(room, now);

            var shouldCloseRoom = (closeRoomIfHost && isCallerHostOrAdmin)
                || room.Participants.Count == 0;

            if (shouldCloseRoom)
            {
                Rooms.TryRemove(room.RoomId, out _);
                room.LastActionKind = "deleted";
                room.Participants.Clear();
                BumpVersionAndSignalNoLock(room);
                return true;
            }

            if (removed)
            {
                EnsureValidHostNoLock(room);
                var displayName = leavingMember?.DisplayName ?? "A viewer";
                room.LastActivityUtc = now;
                room.LastActionKind = "leave";
                room.LastActorParticipantId = effectiveParticipantId;
                room.LastActionBy = displayName;
                room.LastActionText = $"{displayName} left the party";
                room.LastActionAtUtc = now;
                BumpVersionAndSignalNoLock(room);
            }
        }

        return true;
    }

    public static RoomSnapshot? GetRoomSnapshot(string? rawRoomId)
    {
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code) || !Rooms.TryGetValue(code, out var room))
        {
            return null;
        }

        var now = DateTimeOffset.UtcNow;
        lock (room.SyncRoot)
        {
            return BuildSnapshotNoLock(room, now);
        }
    }

    public static bool AreUsersInSameActiveRoom(Guid userA, Guid userB)
    {
        if (userA == Guid.Empty || userB == Guid.Empty || userA == userB)
        {
            return false;
        }

        var idA = userA.ToString("N");
        var idB = userB.ToString("N");
        var now = DateTimeOffset.UtcNow;
        foreach (var room in Rooms.Values)
        {
            lock (room.SyncRoot)
            {
                PruneStaleParticipantsNoLock(room, now);
                var hasA = false;
                var hasB = false;
                foreach (var p in room.Participants.Values)
                {
                    if (!hasA && string.Equals(p.JellyfinUserId, idA, StringComparison.OrdinalIgnoreCase))
                    {
                        hasA = true;
                    }
                    else if (!hasB && string.Equals(p.JellyfinUserId, idB, StringComparison.OrdinalIgnoreCase))
                    {
                        hasB = true;
                    }

                    if (hasA && hasB)
                    {
                        return true;
                    }
                }
            }
        }

        return false;
    }

    public static (bool Deleted, int StatusCode, string? ErrorMessage) DeleteRoom(
        string? rawRoomId,
        ParticipantUpdateInput caller,
        bool isHouseholdAdmin,
        bool isGuestSession)
    {
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code))
        {
            return (false, 400, "Invalid Watch Party room code.");
        }

        var now = DateTimeOffset.UtcNow;
        PruneRooms(now);

        if (!Rooms.TryGetValue(code, out var room))
        {
            return (true, 200, null);
        }

        var cleanProfile = CleanShortText(caller.ProfileId, 48);

        lock (room.SyncRoot)
        {
            ResolveScopedParticipantIdNoLock(room, caller);
            PruneStaleParticipantsNoLock(room, now);

            var allowed = isHouseholdAdmin
                || (string.Equals(room.HostParticipantId, caller.ParticipantId, StringComparison.Ordinal) && MatchesOwnerScope(room.HostOwnerScope, caller.OwnerScope))
                || (string.Equals(room.CreatorParticipantId, caller.ParticipantId, StringComparison.Ordinal) && MatchesOwnerScope(room.CreatorOwnerScope, caller.OwnerScope))
                || room.Participants.Count == 0;

            if (!allowed && !isGuestSession)
            {
                if (!string.IsNullOrEmpty(cleanProfile) && (
                    string.Equals(room.HostProfileId, cleanProfile, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(room.CreatorProfileId, cleanProfile, StringComparison.OrdinalIgnoreCase)))
                {
                    allowed = true;
                }
            }

            if (!allowed)
            {
                return (false, 403, "Only the room host or a household admin can delete this Watch Party.");
            }

            Rooms.TryRemove(room.RoomId, out _);
            room.LastActionKind = "deleted";
            room.LastActorParticipantId = caller.ParticipantId;
            room.LastActionBy = CleanShortText(caller.DisplayName, 32);
            room.LastActionText = $"{room.LastActionBy} ended the Watch Party";
            room.LastActionAtUtc = now;
            room.Participants.Clear();
            BumpVersionAndSignalNoLock(room);
            return (true, 200, null);
        }
    }

    public static (RoomSnapshot? Room, int StatusCode, string? ErrorMessage) ApplyCommand(
        string rawRoomId,
        ParticipantUpdateInput actor,
        CommandInput command,
        bool isHouseholdAdmin)
    {
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code) || !Rooms.TryGetValue(code, out var room))
        {
            return (null, 404, "This Watch Party room has ended.");
        }

        var now = DateTimeOffset.UtcNow;
        var action = (command.Action ?? string.Empty).Trim().ToLowerInvariant();
        var actionId = CleanShortText(command.ActionId, 48);
        var cleanActorProfile = CleanShortText(actor.ProfileId, 48);

        lock (room.SyncRoot)
        {
            ResolveScopedParticipantIdNoLock(room, actor);
            PruneStaleParticipantsNoLock(room, now);
            var existingDupId = FindDuplicateParticipantIdNoLock(room, actor);
            var alreadyPresent = room.Participants.ContainsKey(actor.ParticipantId) || !string.IsNullOrEmpty(existingDupId);
            if (!alreadyPresent && room.Participants.Count >= MaxParticipantsPerRoom)
            {
                return (null, 403, "This Watch Party room is full.");
            }

            UpsertParticipantNoLock(room, actor, now);
            room.EmptySinceUtc = null;
            room.LastActivityUtc = now;

            if (string.IsNullOrEmpty(room.HostParticipantId) || !room.Participants.ContainsKey(room.HostParticipantId))
            {
                room.HostParticipantId = actor.ParticipantId;
                room.HostOwnerScope = actor.OwnerScope ?? string.Empty;
                room.HostProfileId = cleanActorProfile;
                room.HostName = CleanShortText(actor.DisplayName, 32);
            }

            var isHost = (string.Equals(room.HostParticipantId, actor.ParticipantId, StringComparison.Ordinal) && MatchesOwnerScope(room.HostOwnerScope, actor.OwnerScope))
                || (!actor.IsGuestSession && !string.IsNullOrEmpty(cleanActorProfile) && string.Equals(room.HostProfileId, cleanActorProfile, StringComparison.OrdinalIgnoreCase));

            if (action == "heartbeat")
            {
                return (BuildSnapshotNoLock(room, now), 200, null);
            }

            if (action == "chat")
            {
                var rawMsg = ControlCharsRegex.Replace((command.Message ?? string.Empty).Trim(), " ").Trim();
                if (rawMsg.Length == 0)
                {
                    return (BuildSnapshotNoLock(room, now), 400, "Enter a message to send.");
                }

                var cleanMsg = rawMsg.Length <= 280 ? rawMsg : rawMsg.Substring(0, 280).Trim();
                var senderPart = room.Participants.TryGetValue(actor.ParticipantId, out var sp) ? sp : null;
                room.ChatMessages.Add(new ChatMessageSnapshot
                {
                    Id = "msg_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant(),
                    ParticipantId = actor.ParticipantId,
                    DisplayName = senderPart?.DisplayName ?? CleanShortText(actor.DisplayName, 32),
                    AvatarEmoji = senderPart?.AvatarEmoji ?? CleanShortText(actor.AvatarEmoji, 8),
                    AvatarColorHex = senderPart?.AvatarColorHex ?? "#E50914",
                    Text = cleanMsg,
                    SentAtUtcMs = now.ToUnixTimeMilliseconds(),
                });
                if (room.ChatMessages.Count > MaxChatMessagesPerRoom)
                {
                    room.ChatMessages.RemoveRange(0, room.ChatMessages.Count - MaxChatMessagesPerRoom);
                }

                BumpVersionAndSignalNoLock(room);
                return (BuildSnapshotNoLock(room, now), 200, null);
            }

            if (action == "react")
            {
                var key = (command.Reaction ?? string.Empty).Trim().ToLowerInvariant();
                if (!AllowedReactionKeys.Contains(key))
                {
                    return (BuildSnapshotNoLock(room, now), 400, "Unsupported reaction.");
                }

                var cutoffMs = (now - ReactionRetentionWindow).ToUnixTimeMilliseconds();
                room.Reactions.RemoveAll(r => r.SentAtUtcMs < cutoffMs);
                var senderPart = room.Participants.TryGetValue(actor.ParticipantId, out var sp) ? sp : null;
                room.Reactions.Add(new ReactionSnapshot
                {
                    Id = "rxn_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant(),
                    ParticipantId = actor.ParticipantId,
                    DisplayName = senderPart?.DisplayName ?? CleanShortText(actor.DisplayName, 32),
                    Reaction = key,
                    SentAtUtcMs = now.ToUnixTimeMilliseconds(),
                });
                if (room.Reactions.Count > MaxReactionsPerRoom)
                {
                    room.Reactions.RemoveRange(0, room.Reactions.Count - MaxReactionsPerRoom);
                }

                BumpVersionAndSignalNoLock(room);
                return (BuildSnapshotNoLock(room, now), 200, null);
            }

            if (action == "toggle_host_only")
            {
                if (!isHost && !isHouseholdAdmin)
                {
                    return (BuildSnapshotNoLock(room, now), 403, "Only the room host can lock or unlock playback controls.");
                }

                var nextLock = command.HostControlOnly ?? !room.HostControlOnly;
                if (room.HostControlOnly != nextLock)
                {
                    room.HostControlOnly = nextLock;
                    RecordActionMetadataNoLock(
                        room,
                        actor,
                        actionId,
                        "settings",
                        nextLock ? $"{actor.DisplayName} locked controls to host" : $"{actor.DisplayName} unlocked controls for everyone",
                        now);
                    BumpVersionAndSignalNoLock(room);
                }

                return (BuildSnapshotNoLock(room, now), 200, null);
            }

            if (action == "ended")
            {
                if (string.IsNullOrEmpty(room.ItemId))
                {
                    return (BuildSnapshotNoLock(room, now), 200, null);
                }

                // Guests cannot end another viewer's movie prematurely; require host/household caller or genuine end-of-runtime position.
                var durationSec = room.RunTimeTicks is > 0 ? room.RunTimeTicks.Value / 10_000_000.0 : 0;
                var currentExpected = ComputeExpectedPositionNoLock(room, now);
                if (actor.IsGuestSession && !isHouseholdAdmin)
                {
                    if (durationSec < MinTrackableMovieDurationSeconds || currentExpected < durationSec - 30.0)
                    {
                        return (BuildSnapshotNoLock(room, now), 200, null);
                    }
                }
                else if (room.HostControlOnly && !isHost && !isHouseholdAdmin)
                {
                    return (BuildSnapshotNoLock(room, now), 403, $"Playback controls are locked to {room.HostName}.");
                }

                if (!string.Equals(room.MovieCompletedItemId, room.ItemId, StringComparison.OrdinalIgnoreCase) || room.IsPlaying)
                {
                    room.IsPlaying = false;
                    room.BasePositionSeconds = durationSec >= MinTrackableMovieDurationSeconds
                        ? durationSec
                        : ClampSeconds(command.PositionSeconds ?? currentExpected, room.RunTimeTicks);
                    room.MovieCompletedItemId = room.ItemId;
                    room.StateUpdatedAtUtc = now;
                    RecordActionMetadataNoLock(
                        room,
                        actor,
                        actionId,
                        "ended",
                        $"{FormatItemDisplayLabel(room)} finished",
                        now);
                    BumpVersionAndSignalNoLock(room);
                }

                return (BuildSnapshotNoLock(room, now), 200, null);
            }

            if (room.HostControlOnly && !isHost && !isHouseholdAdmin)
            {
                return (BuildSnapshotNoLock(room, now), 403, $"Playback controls are locked to {room.HostName}.");
            }

            switch (action)
            {
                case "set_media":
                {
                    if (actor.IsGuestSession && !isHouseholdAdmin && !string.IsNullOrEmpty(room.ItemId))
                    {
                        return (BuildSnapshotNoLock(room, now), 403, "Watch Party Guest Passes cannot change the Watch Party movie.");
                    }

                    var itemId = CleanItemId(command.ItemId);
                    if (string.IsNullOrEmpty(itemId))
                    {
                        return (BuildSnapshotNoLock(room, now), 400, "Choose a valid movie or episode to watch together.");
                    }

                    room.ItemId = itemId;
                    room.ItemName = CleanShortText(command.ItemName, 120);
                    room.SeriesName = CleanShortText(command.SeriesName, 120);
                    room.SeasonNumber = command.SeasonNumber;
                    room.EpisodeNumber = command.EpisodeNumber;
                    room.ItemType = CleanShortText(command.ItemType, 32);
                    room.RunTimeTicks = command.RunTimeTicks is > 0 ? command.RunTimeTicks : null;
                    room.BasePositionSeconds = ClampSeconds(command.PositionSeconds ?? 0, room.RunTimeTicks);
                    room.IsPlaying = command.IsPlaying ?? true;
                    room.MovieCompletedItemId = string.Empty;
                    room.StateUpdatedAtUtc = now;

                    var label = FormatItemDisplayLabel(room);
                    RecordActionMetadataNoLock(
                        room,
                        actor,
                        actionId,
                        "set_media",
                        $"{actor.DisplayName} started {label}",
                        now);
                    BumpVersionAndSignalNoLock(room);
                    break;
                }

                case "play":
                {
                    var currentExpected = ComputeExpectedPositionNoLock(room, now);
                    var targetPos = ClampSeconds(command.PositionSeconds ?? currentExpected, room.RunTimeTicks);

                    // Prevent lagging/recovering phones from overwriting an already-playing room timeline
                    if (room.IsPlaying)
                    {
                        var isLargeIntentionalJump = Math.Abs(currentExpected - targetPos) > 8.0
                            && (now - room.StateUpdatedAtUtc).TotalMilliseconds > 2500;
                        if (!isLargeIntentionalJump)
                        {
                            break;
                        }
                    }

                    room.BasePositionSeconds = targetPos;
                    room.IsPlaying = true;
                    ClearMovieCompletionIfRewoundNoLock(room, targetPos);
                    room.StateUpdatedAtUtc = now;
                    RecordActionMetadataNoLock(
                        room,
                        actor,
                        actionId,
                        "play",
                        $"{actor.DisplayName} resumed at {FormatClock(targetPos)}",
                        now);
                    BumpVersionAndSignalNoLock(room);
                    break;
                }

                case "pause":
                {
                    var currentExpected = ComputeExpectedPositionNoLock(room, now);
                    var targetPos = ClampSeconds(command.PositionSeconds ?? currentExpected, room.RunTimeTicks);
                    var changed = room.IsPlaying || Math.Abs(room.BasePositionSeconds - targetPos) > 1.25;
                    if (changed)
                    {
                        room.BasePositionSeconds = targetPos;
                        room.IsPlaying = false;
                        room.StateUpdatedAtUtc = now;
                        RecordActionMetadataNoLock(
                            room,
                            actor,
                            actionId,
                            "pause",
                            $"{actor.DisplayName} paused at {FormatClock(targetPos)}",
                            now);
                        BumpVersionAndSignalNoLock(room);
                    }

                    break;
                }

                case "seek":
                {
                    var currentExpected = ComputeExpectedPositionNoLock(room, now);
                    var targetPos = ClampSeconds(command.PositionSeconds ?? currentExpected, room.RunTimeTicks);

                    // Coalesce keyframe-snap echoes from secondary participants right after a room state update
                    var isSecondaryEcho = !string.IsNullOrEmpty(room.LastActorParticipantId)
                        && !string.Equals(room.LastActorParticipantId, actor.ParticipantId, StringComparison.Ordinal)
                        && (now - room.StateUpdatedAtUtc).TotalMilliseconds < 1500
                        && Math.Abs(currentExpected - targetPos) < 6.0;

                    if (isSecondaryEcho)
                    {
                        break;
                    }

                    room.BasePositionSeconds = targetPos;
                    if (command.IsPlaying.HasValue)
                    {
                        room.IsPlaying = command.IsPlaying.Value;
                    }

                    ClearMovieCompletionIfRewoundNoLock(room, targetPos);

                    room.StateUpdatedAtUtc = now;
                    RecordActionMetadataNoLock(
                        room,
                        actor,
                        actionId,
                        "seek",
                        $"{actor.DisplayName} jumped to {FormatClock(targetPos)}",
                        now);
                    BumpVersionAndSignalNoLock(room);
                    break;
                }

                case "queue_add":
                {
                    if (actor.IsGuestSession && !isHouseholdAdmin)
                    {
                        return (BuildSnapshotNoLock(room, now), 403, "Guest Passes cannot modify the Watch Party queue.");
                    }

                    var qItemId = CleanItemId(command.ItemId);
                    if (string.IsNullOrEmpty(qItemId))
                    {
                        return (BuildSnapshotNoLock(room, now), 400, "Choose a valid movie or episode to queue.");
                    }

                    if (room.UpNextQueue.Count >= MaxQueueItemsPerRoom)
                    {
                        return (BuildSnapshotNoLock(room, now), 400, "The Up Next queue is full.");
                    }

                    if (!room.UpNextQueue.Any(q => string.Equals(q.ItemId, qItemId, StringComparison.OrdinalIgnoreCase)))
                    {
                        var added = new QueueItemSnapshot
                        {
                            EntryId = "q_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant(),
                            ItemId = qItemId,
                            ItemName = CleanShortText(command.ItemName, 120),
                            SeriesName = CleanShortText(command.SeriesName, 120),
                            SeasonNumber = command.SeasonNumber,
                            EpisodeNumber = command.EpisodeNumber,
                            ItemType = CleanShortText(command.ItemType, 32),
                            RunTimeTicks = command.RunTimeTicks is > 0 ? command.RunTimeTicks : null,
                            AddedBy = CleanShortText(actor.DisplayName, 32),
                        };
                        room.UpNextQueue.Add(added);
                        RecordActionMetadataNoLock(room, actor, actionId, "queue_add", $"{actor.DisplayName} queued {added.ItemName}", now);
                        BumpVersionAndSignalNoLock(room);
                    }

                    break;
                }

                case "queue_remove":
                {
                    if (actor.IsGuestSession && !isHouseholdAdmin)
                    {
                        return (BuildSnapshotNoLock(room, now), 403, "Guest Passes cannot modify the Watch Party queue.");
                    }

                    var targetEntry = CleanShortText(command.QueueEntryId, 48);
                    var targetItem = CleanItemId(command.ItemId);
                    var removedCount = room.UpNextQueue.RemoveAll(q =>
                        (!string.IsNullOrEmpty(targetEntry) && string.Equals(q.EntryId, targetEntry, StringComparison.Ordinal))
                        || (!string.IsNullOrEmpty(targetItem) && string.Equals(q.ItemId, targetItem, StringComparison.OrdinalIgnoreCase)));
                    if (removedCount > 0)
                    {
                        BumpVersionAndSignalNoLock(room);
                    }

                    break;
                }

                case "queue_play_next":
                {
                    if (actor.IsGuestSession && !isHouseholdAdmin)
                    {
                        return (BuildSnapshotNoLock(room, now), 403, "Guest Passes cannot change the Watch Party movie.");
                    }

                    var targetEntry = CleanShortText(command.QueueEntryId, 48);
                    var nextIdx = !string.IsNullOrEmpty(targetEntry)
                        ? room.UpNextQueue.FindIndex(q => string.Equals(q.EntryId, targetEntry, StringComparison.Ordinal))
                        : 0;
                    if (nextIdx < 0 || nextIdx >= room.UpNextQueue.Count)
                    {
                        return (BuildSnapshotNoLock(room, now), 404, "No queued title available.");
                    }

                    var nextItem = room.UpNextQueue[nextIdx];
                    room.UpNextQueue.RemoveAt(nextIdx);
                    room.ItemId = nextItem.ItemId;
                    room.ItemName = nextItem.ItemName;
                    room.SeriesName = nextItem.SeriesName;
                    room.SeasonNumber = nextItem.SeasonNumber;
                    room.EpisodeNumber = nextItem.EpisodeNumber;
                    room.ItemType = nextItem.ItemType;
                    room.RunTimeTicks = nextItem.RunTimeTicks;
                    room.BasePositionSeconds = 0;
                    room.IsPlaying = true;
                    room.MovieCompletedItemId = string.Empty;
                    room.StateUpdatedAtUtc = now;
                    var nextLabel = FormatItemDisplayLabel(room);
                    RecordActionMetadataNoLock(room, actor, actionId, "set_media", $"{actor.DisplayName} started {nextLabel}", now);
                    BumpVersionAndSignalNoLock(room);
                    break;
                }

                default:
                    return (BuildSnapshotNoLock(room, now), 400, "Unsupported Watch Party command.");
            }

            return (BuildSnapshotNoLock(room, now), 200, null);
        }
    }

    public static async Task<RoomSnapshot?> WaitForRoomStateAsync(
        string rawRoomId,
        ParticipantUpdateInput? callerParticipant,
        long sinceVersion,
        int waitMs,
        CancellationToken cancellationToken)
    {
        var code = SanitizeRoomCode(rawRoomId);
        if (string.IsNullOrEmpty(code) || !Rooms.TryGetValue(code, out var room))
        {
            return null;
        }

        var now = DateTimeOffset.UtcNow;
        Task? waitSignalTask = null;

        lock (room.SyncRoot)
        {
            var membershipChanged = PruneStaleParticipantsNoLock(room, now);
            if (callerParticipant != null && !string.IsNullOrEmpty(callerParticipant.ParticipantId))
            {
                ResolveScopedParticipantIdNoLock(room, callerParticipant);
                if (room.Participants.TryGetValue(callerParticipant.ParticipantId, out var existing))
                {
                    existing.LastSeenUtc = now;
                    if (callerParticipant.PositionSeconds.HasValue)
                    {
                        existing.PositionSeconds = Math.Max(0, callerParticipant.PositionSeconds.Value);
                    }

                    if (callerParticipant.IsBuffering.HasValue)
                    {
                        // Update telemetry quietly without bumping room.Version or waking all long-pollers
                        existing.IsBuffering = callerParticipant.IsBuffering.Value;
                    }
                }
                else if (room.Participants.Count < MaxParticipantsPerRoom)
                {
                    // Cap passive poll auto-registration per OwnerScope to prevent one caller flooding all 24 slots
                    // with random participantIds while allowing up to 3 companion devices on the same profile.
                    var sameOwnerCount = string.IsNullOrEmpty(callerParticipant.OwnerScope)
                        ? 0
                        : room.Participants.Values.Count(p => MatchesOwnerScope(p.OwnerScope, callerParticipant.OwnerScope));
                    if (sameOwnerCount < 3)
                    {
                        UpsertParticipantNoLock(room, callerParticipant, now);
                        membershipChanged = true;
                    }
                }

                room.EmptySinceUtc = null;
                room.LastActivityUtc = now;
            }

            if (CheckAndMarkMovieCompletedNoLock(room, now))
            {
                membershipChanged = true;
            }

            if (membershipChanged)
            {
                BumpVersionAndSignalNoLock(room);
            }

            if (sinceVersion <= 0 || room.Version > sinceVersion || waitMs <= 0)
            {
                return BuildSnapshotNoLock(room, now);
            }

            waitSignalTask = room.ChangeSignal.Task;
        }

        var clampedWait = Math.Clamp(waitMs, 500, 15000);
        try
        {
            using var delayCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            var delayTask = Task.Delay(clampedWait, delayCts.Token);
            var completed = await Task.WhenAny(waitSignalTask, delayTask).ConfigureAwait(false);
            if (completed == waitSignalTask)
            {
                delayCts.Cancel();
            }
        }
        catch (OperationCanceledException)
        {
            if (cancellationToken.IsCancellationRequested)
            {
                return null;
            }
        }

        if (!Rooms.TryGetValue(code, out var afterRoom))
        {
            return null;
        }

        var afterNow = DateTimeOffset.UtcNow;
        lock (afterRoom.SyncRoot)
        {
            var afterChanged = PruneStaleParticipantsNoLock(afterRoom, afterNow);
            if (CheckAndMarkMovieCompletedNoLock(afterRoom, afterNow))
            {
                afterChanged = true;
            }

            if (afterChanged)
            {
                BumpVersionAndSignalNoLock(afterRoom);
            }

            if (IsRoomExpiredNoLock(afterRoom, afterNow))
            {
                Rooms.TryRemove(afterRoom.RoomId, out _);
                return null;
            }

            return BuildSnapshotNoLock(afterRoom, afterNow);
        }
    }

    private static void PruneRooms(DateTimeOffset now)
    {
        foreach (var kvp in Rooms)
        {
            var room = kvp.Value;
            lock (room.SyncRoot)
            {
                var pruned = PruneStaleParticipantsNoLock(room, now);
                if (IsRoomExpiredNoLock(room, now))
                {
                    if (Rooms.TryRemove(kvp.Key, out var removed))
                    {
                        SignalRoomWaitersNoLock(removed);
                    }

                    continue;
                }

                if (pruned)
                {
                    BumpVersionAndSignalNoLock(room);
                }
            }
        }
    }

    /// <summary>
    /// Removes the participant from every other room. When <paramref name="dedupInput"/> is supplied (explicit Create/Join only),
    /// stale same-profile duplicates of a signed-in household caller are removed as well; Guest Pass callers are never deduplicated.
    /// </summary>
    private static void RemoveParticipantFromOtherRooms(string participantId, string? ownerScope, string? exceptRoomId, DateTimeOffset now, ParticipantUpdateInput? dedupInput = null)
    {
        if (string.IsNullOrEmpty(participantId))
        {
            return;
        }

        foreach (var kvp in Rooms)
        {
            if (exceptRoomId != null && string.Equals(kvp.Key, exceptRoomId, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var other = kvp.Value;
            lock (other.SyncRoot)
            {
                var effId = ResolveEffectiveExistingParticipantIdNoLock(other, participantId, ownerScope);
                var removedAny = other.Participants.TryGetValue(effId, out var existing)
                    && MatchesOwnerScope(existing.OwnerScope, ownerScope)
                    && other.Participants.Remove(effId);

                if (dedupInput != null)
                {
                    var dupIds = other.Participants
                        .Where(pkv => IsSameProfileDuplicate(pkv.Value, dedupInput))
                        .Select(pkv => pkv.Key)
                        .ToList();
                    foreach (var did in dupIds)
                    {
                        removedAny |= other.Participants.Remove(did);
                    }
                }

                if (!removedAny)
                {
                    continue;
                }

                if (other.Participants.Count == 0)
                {
                    Rooms.TryRemove(other.RoomId, out _);
                    BumpVersionAndSignalNoLock(other);
                }
                else
                {
                    EnsureValidHostNoLock(other);
                    other.LastActivityUtc = now;
                    BumpVersionAndSignalNoLock(other);
                }
            }
        }
    }

    private static bool PruneStaleParticipantsNoLock(WatchPartyRoom room, DateTimeOffset now)
    {
        List<string>? staleIds = null;
        foreach (var kvp in room.Participants)
        {
            if (now - kvp.Value.LastSeenUtc > ParticipantStaleTimeout)
            {
                staleIds ??= new List<string>();
                staleIds.Add(kvp.Key);
            }
        }

        if (staleIds == null || staleIds.Count == 0)
        {
            if (room.Participants.Count == 0 && !room.EmptySinceUtc.HasValue)
            {
                room.EmptySinceUtc = now;
            }

            return false;
        }

        foreach (var id in staleIds)
        {
            room.Participants.Remove(id);
        }

        if (room.Participants.Count == 0)
        {
            room.EmptySinceUtc ??= now;
        }
        else
        {
            EnsureValidHostNoLock(room);
        }

        return true;
    }

    private static void EnsureValidHostNoLock(WatchPartyRoom room)
    {
        if (!string.IsNullOrEmpty(room.HostParticipantId) && room.Participants.TryGetValue(room.HostParticipantId, out var currentHost))
        {
            room.HostName = currentHost.DisplayName;
            room.HostOwnerScope = currentHost.OwnerScope;
            if (!string.IsNullOrEmpty(currentHost.ProfileId))
            {
                room.HostProfileId = currentHost.ProfileId;
            }

            return;
        }

        // Household members always inherit host before Guest Pass participants.
        var nextHost = room.Participants.Values
            .OrderBy(p => p.IsGuestSession || (p.OwnerScope ?? string.Empty).StartsWith("guest:", StringComparison.OrdinalIgnoreCase) ? 1 : 0)
            .ThenBy(p => p.JoinedAtUtc)
            .FirstOrDefault();

        if (nextHost != null)
        {
            room.HostParticipantId = nextHost.ParticipantId;
            room.HostOwnerScope = nextHost.OwnerScope;
            room.HostProfileId = nextHost.ProfileId ?? string.Empty;
            room.HostName = nextHost.DisplayName;
        }
    }

    private static bool MatchesOwnerScope(string? expectedScope, string? candidateScope)
    {
        if (string.IsNullOrEmpty(expectedScope))
        {
            return true;
        }

        return !string.IsNullOrEmpty(candidateScope)
            && string.Equals(expectedScope, candidateScope, StringComparison.Ordinal);
    }

    private static string DeriveScopedParticipantId(string rawParticipantId, string ownerScope)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(rawParticipantId + "|" + ownerScope));
        return "wp-" + Convert.ToHexString(hash, 0, 6).ToLowerInvariant();
    }

    private static string ResolveEffectiveExistingParticipantIdNoLock(WatchPartyRoom room, string participantId, string? ownerScope)
    {
        if (string.IsNullOrEmpty(participantId) || string.IsNullOrEmpty(ownerScope))
        {
            return participantId;
        }

        var collides = (room.Participants.TryGetValue(participantId, out var existing) && !MatchesOwnerScope(existing.OwnerScope, ownerScope))
            || (string.Equals(room.HostParticipantId, participantId, StringComparison.Ordinal) && !MatchesOwnerScope(room.HostOwnerScope, ownerScope))
            || (string.Equals(room.CreatorParticipantId, participantId, StringComparison.Ordinal) && !MatchesOwnerScope(room.CreatorOwnerScope, ownerScope));

        return collides ? DeriveScopedParticipantId(participantId, ownerScope) : participantId;
    }

    private static void ResolveScopedParticipantIdNoLock(WatchPartyRoom room, ParticipantUpdateInput input)
    {
        if (string.IsNullOrEmpty(input.ParticipantId) || string.IsNullOrEmpty(input.OwnerScope))
        {
            return;
        }

        input.ParticipantId = ResolveEffectiveExistingParticipantIdNoLock(room, input.ParticipantId, input.OwnerScope);
    }

    private static bool IsRoomExpiredNoLock(WatchPartyRoom room, DateTimeOffset now)
    {
        if (now - room.LastActivityUtc > MaxRoomIdleLifetime)
        {
            return true;
        }

        if (room.Participants.Count == 0 && room.EmptySinceUtc.HasValue && (now - room.EmptySinceUtc.Value) > EmptyRoomGraceTimeout)
        {
            return true;
        }

        return false;
    }

    /// <summary>
    /// True when <paramref name="existing"/> is the same signed-in household profile as <paramref name="input"/> (same browser
    /// re-joining under a new participant id). Guest Pass sessions share one owner scope and profile across distinct guests,
    /// so they are never treated as duplicates.
    /// </summary>
    internal static bool IsSameProfileDuplicate(string? existingOwnerScope, string? existingProfileId, bool existingIsGuest, string? ownerScope, string? profileId, bool isGuest)
    {
        var cleanProfileId = CleanShortText(profileId, 48);
        if (isGuest || existingIsGuest
            || string.IsNullOrEmpty(ownerScope) || string.IsNullOrEmpty(existingOwnerScope) || string.IsNullOrEmpty(cleanProfileId)
            || ownerScope.StartsWith("guest:", StringComparison.OrdinalIgnoreCase)
            || existingOwnerScope.StartsWith("guest:", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return string.Equals(existingOwnerScope, ownerScope, StringComparison.Ordinal)
            && string.Equals(existingProfileId, cleanProfileId, StringComparison.Ordinal);
    }

    private static bool IsSameProfileDuplicate(WatchPartyParticipant existing, ParticipantUpdateInput input) =>
        IsSameProfileDuplicate(existing.OwnerScope, existing.ProfileId, existing.IsGuestSession, input.OwnerScope, input.ProfileId, input.IsGuestSession);

    private static string? FindDuplicateParticipantIdNoLock(WatchPartyRoom room, ParticipantUpdateInput input)
    {
        foreach (var kv in room.Participants)
        {
            if (!string.Equals(kv.Key, input.ParticipantId, StringComparison.Ordinal) && IsSameProfileDuplicate(kv.Value, input))
            {
                return kv.Key;
            }
        }

        return null;
    }

    private static void UpsertParticipantNoLock(WatchPartyRoom room, ParticipantUpdateInput input, DateTimeOffset now, bool migrateDuplicate = false)
    {
        var dupId = migrateDuplicate ? FindDuplicateParticipantIdNoLock(room, input) : null;
        if (!string.IsNullOrEmpty(dupId) && room.Participants.TryGetValue(dupId, out var existingDup))
        {
            room.Participants.Remove(dupId);
            existingDup.ParticipantId = input.ParticipantId;
            room.Participants[input.ParticipantId] = existingDup;
            if (string.Equals(room.HostParticipantId, dupId, StringComparison.Ordinal))
            {
                room.HostParticipantId = input.ParticipantId;
            }

            if (string.Equals(room.CreatorParticipantId, dupId, StringComparison.Ordinal))
            {
                room.CreatorParticipantId = input.ParticipantId;
            }
        }

        if (!room.Participants.TryGetValue(input.ParticipantId, out var part))
        {
            part = new WatchPartyParticipant
            {
                ParticipantId = input.ParticipantId,
                JoinedAtUtc = now,
            };
            room.Participants[input.ParticipantId] = part;
        }

        if (!string.IsNullOrEmpty(input.OwnerScope))
        {
            part.OwnerScope = input.OwnerScope;
        }

        part.IsGuestSession = input.IsGuestSession;
        part.JellyfinUserId = input.JellyfinUserId ?? string.Empty;
        part.ProfileId = CleanShortText(input.ProfileId, 48);
        var name = CleanShortText(input.DisplayName, 32);
        part.DisplayName = string.IsNullOrEmpty(name) ? "Viewer" : name;
        var emoji = CleanShortText(input.AvatarEmoji, 8);
        part.AvatarEmoji = string.IsNullOrEmpty(emoji) ? "🎬" : emoji;
        part.AvatarColorHex = SafeHexColorRegex.IsMatch(input.AvatarColorHex ?? string.Empty) ? input.AvatarColorHex! : "#E50914";

        if (input.PositionSeconds.HasValue)
        {
            part.PositionSeconds = Math.Max(0, input.PositionSeconds.Value);
        }

        if (input.IsBuffering.HasValue)
        {
            part.IsBuffering = input.IsBuffering.Value;
        }

        part.LastSeenUtc = now;
    }

    // Play/seek back from the credits (more than 5s before the end) re-opens a completed movie.
    private static void ClearMovieCompletionIfRewoundNoLock(WatchPartyRoom room, double targetPos)
    {
        var durationSec = room.RunTimeTicks is > 0 ? room.RunTimeTicks.Value / 10_000_000.0 : 0;
        if (durationSec < MinTrackableMovieDurationSeconds || targetPos < durationSec - 5.0)
        {
            room.MovieCompletedItemId = string.Empty;
        }
    }

    private static bool CheckAndMarkMovieCompletedNoLock(WatchPartyRoom room, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(room.ItemId)
            || !room.IsPlaying
            || room.RunTimeTicks is not > 0)
        {
            return false;
        }

        var durationSec = room.RunTimeTicks.Value / 10_000_000.0;
        if (durationSec < MinTrackableMovieDurationSeconds)
        {
            return false;
        }

        var expected = ComputeExpectedPositionNoLock(room, now);
        if (expected < durationSec - MovieCompletionEdgeToleranceSeconds)
        {
            return false;
        }

        room.BasePositionSeconds = durationSec;
        room.IsPlaying = false;
        room.MovieCompletedItemId = room.ItemId;
        room.StateUpdatedAtUtc = now;
        room.LastActionKind = "ended";
        room.LastActionText = $"{FormatItemDisplayLabel(room)} finished";
        room.LastActionAtUtc = now;
        return true;
    }

    private static double ComputeExpectedPositionNoLock(WatchPartyRoom room, DateTimeOffset now)
    {
        var pos = room.BasePositionSeconds;
        if (room.IsPlaying && !string.IsNullOrEmpty(room.ItemId))
        {
            var elapsed = (now - room.StateUpdatedAtUtc).TotalSeconds;
            if (elapsed > 0)
            {
                pos += elapsed;
            }
        }

        return ClampSeconds(pos, room.RunTimeTicks);
    }

    private static RoomSnapshot BuildSnapshotNoLock(WatchPartyRoom room, DateTimeOffset now)
    {
        var expected = ComputeExpectedPositionNoLock(room, now);
        var anyBuffering = room.Participants.Values.Any(p => p.IsBuffering);
        var stateLabel = string.IsNullOrEmpty(room.ItemId)
            ? "Lobby"
            : (room.IsPlaying ? (anyBuffering ? "Syncing" : "Playing") : "Paused");

        var participants = room.Participants.Values
            .OrderByDescending(p => string.Equals(p.ParticipantId, room.HostParticipantId, StringComparison.Ordinal))
            .ThenBy(p => p.JoinedAtUtc)
            .Select(p => new ParticipantSnapshot
            {
                ParticipantId = p.ParticipantId,
                ProfileId = p.ProfileId,
                DisplayName = p.DisplayName,
                AvatarEmoji = p.AvatarEmoji,
                AvatarColorHex = p.AvatarColorHex,
                IsHost = string.Equals(p.ParticipantId, room.HostParticipantId, StringComparison.Ordinal),
                PositionSeconds = Math.Round(p.PositionSeconds, 2),
                IsBuffering = p.IsBuffering,
            })
            .ToList();

        var reactionCutoffMs = (now - ReactionRetentionWindow).ToUnixTimeMilliseconds();
        room.Reactions.RemoveAll(r => r.SentAtUtcMs < reactionCutoffMs);

        return new RoomSnapshot
        {
            RoomId = room.RoomId,
            GroupId = room.RoomId,
            Name = room.Name,
            GroupName = room.Name,
            Version = room.Version,
            ServerNowUtcMs = now.ToUnixTimeMilliseconds(),
            HostParticipantId = room.HostParticipantId,
            HostProfileId = room.HostProfileId,
            CreatorProfileId = room.CreatorProfileId,
            HostName = room.HostName,
            HostControlOnly = room.HostControlOnly,
            ItemId = room.ItemId,
            ItemName = room.ItemName,
            SeriesName = room.SeriesName,
            SeasonNumber = room.SeasonNumber,
            EpisodeNumber = room.EpisodeNumber,
            ItemType = room.ItemType,
            RunTimeTicks = room.RunTimeTicks,
            IsPlaying = room.IsPlaying,
            State = stateLabel,
            BasePositionSeconds = Math.Round(room.BasePositionSeconds, 3),
            ExpectedPositionSeconds = Math.Round(expected, 3),
            StateUpdatedAtUtcMs = room.StateUpdatedAtUtc.ToUnixTimeMilliseconds(),
            LastActionId = room.LastActionId,
            LastActionKind = room.LastActionKind,
            LastActorParticipantId = room.LastActorParticipantId,
            LastActionBy = room.LastActionBy,
            LastActionText = room.LastActionText,
            LastActionAtUtcMs = room.LastActionAtUtc.ToUnixTimeMilliseconds(),
            ParticipantCount = participants.Count,
            Participants = participants,
            ChatMessages = room.ChatMessages.ToList(),
            Reactions = room.Reactions.ToList(),
            UpNextQueue = room.UpNextQueue.ToList(),
        };
    }

    private static void RecordActionMetadataNoLock(
        WatchPartyRoom room,
        ParticipantUpdateInput actor,
        string actionId,
        string kind,
        string text,
        DateTimeOffset now)
    {
        room.LastActionId = actionId;
        room.LastActionKind = kind;
        room.LastActorParticipantId = actor.ParticipantId;
        room.LastActionBy = CleanShortText(actor.DisplayName, 32);
        room.LastActionText = CleanShortText(text, 140);
        room.LastActionAtUtc = now;
    }

    private static void BumpVersionAndSignalNoLock(WatchPartyRoom room)
    {
        room.Version++;
        SignalRoomWaitersNoLock(room);
    }

    private static void SignalRoomWaitersNoLock(WatchPartyRoom room)
    {
        var prev = room.ChangeSignal;
        room.ChangeSignal = CreateSignal();
        prev.TrySetResult(true);
    }

    private static TaskCompletionSource<bool> CreateSignal() =>
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    private static string GenerateUniqueRoomCode()
    {
        Span<byte> randomBytes = stackalloc byte[6];
        Span<char> chars = stackalloc char[6];
        for (var attempt = 0; attempt < 32; attempt++)
        {
            RandomNumberGenerator.Fill(randomBytes);
            for (var i = 0; i < 6; i++)
            {
                chars[i] = RoomCodeAlphabet[randomBytes[i] % RoomCodeAlphabet.Length];
            }

            var code = new string(chars);
            if (!Rooms.ContainsKey(code))
            {
                return code;
            }
        }

        return Convert.ToHexString(RandomNumberGenerator.GetBytes(4));
    }

    private static double ClampSeconds(double seconds, long? runTimeTicks)
    {
        if (double.IsNaN(seconds) || double.IsInfinity(seconds) || seconds < 0)
        {
            return 0;
        }

        if (runTimeTicks is > 0)
        {
            var maxSec = runTimeTicks.Value / 10_000_000.0;
            if (maxSec > 1 && seconds > maxSec)
            {
                return maxSec;
            }
        }

        return seconds;
    }

    private static string CleanItemId(string? rawId)
    {
        if (string.IsNullOrWhiteSpace(rawId))
        {
            return string.Empty;
        }

        return Guid.TryParse(rawId.Trim(), out var parsed) ? parsed.ToString("N") : string.Empty;
    }

    private static string CleanShortText(string? raw, int maxLen)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var trimmed = raw.Trim();
        return trimmed.Length <= maxLen ? trimmed : trimmed.Substring(0, maxLen).Trim();
    }

    private static string FormatItemDisplayLabel(WatchPartyRoom room)
    {
        if (!string.IsNullOrEmpty(room.SeriesName))
        {
            var epPrefix = (room.SeasonNumber.HasValue && room.EpisodeNumber.HasValue)
                ? $"S{room.SeasonNumber.Value}:E{room.EpisodeNumber.Value} "
                : string.Empty;
            var epTitle = !string.IsNullOrEmpty(room.ItemName) ? $"· {room.ItemName}" : string.Empty;
            return $"{room.SeriesName} {epPrefix}{epTitle}".Trim();
        }

        return !string.IsNullOrEmpty(room.ItemName) ? room.ItemName : "a title";
    }

    private static string FormatClock(double seconds)
    {
        var total = Math.Max(0, (int)Math.Round(seconds));
        var h = total / 3600;
        var m = (total % 3600) / 60;
        var s = total % 60;
        return h > 0
            ? string.Format(CultureInfo.InvariantCulture, "{0}:{1:D2}:{2:D2}", h, m, s)
            : string.Format(CultureInfo.InvariantCulture, "{0}:{1:D2}", m, s);
    }
}
