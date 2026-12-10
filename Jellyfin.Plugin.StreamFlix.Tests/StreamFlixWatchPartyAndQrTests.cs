using System;
using System.Collections.Generic;
using Jellyfin.Data;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;


public partial class StreamFlixCoreTests
{
    [Fact]
    public void ResolveWatchPartyProfile_BlocksUnactivatedCallerFromSpoofingHostProfile()
    {
        var ownerProfile = new StreamFlixProfileConfig
        {
            Id = "streamflix_owner",
            Name = "Owner",
            JellyfinUserId = Guid.NewGuid().ToString("N"),
        };
        var guestLockedProfile = new StreamFlixProfileConfig
        {
            Id = "streamflix_guest_prof",
            Name = "Guest Viewer",
            JellyfinUserId = Guid.NewGuid().ToString("N"),
        };
        var cfg = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig> { ownerProfile, guestLockedProfile },
        };

        // Non-admin caller without an active Jellyfin user session must NEVER resolve an arbitrary requested profile
        var unactivatedLanCaller = new StreamFlixController.CallerContext(
            Session: null,
            IsJellyfinAuthenticated: false,
            IsAdmin: false,
            IsLocalLan: true,
            JellyfinUser: null);
        Assert.Null(StreamFlixController.ResolveWatchPartyProfile(cfg, unactivatedLanCaller, "streamflix_owner"));

        // Guest Pass session always resolves strictly to its own LockedProfileId even if another profileId is requested
        var guestSession = new StreamFlixSessionService.SessionInfo(
            string.Empty,
            DateTimeOffset.UtcNow.AddHours(4),
            StreamFlixSessionService.AuthKindGuestPass,
            GuestPassId: "gp_1",
            LockedProfileId: "streamflix_guest_prof");
        var guestCaller = new StreamFlixController.CallerContext(
            Session: guestSession,
            IsJellyfinAuthenticated: false,
            IsAdmin: false,
            IsLocalLan: false,
            JellyfinUser: null);
        Assert.Same(guestLockedProfile, StreamFlixController.ResolveWatchPartyProfile(cfg, guestCaller, "streamflix_owner"));

        // Active administrator can resolve the requested profile cleanly
        var adminCaller = new StreamFlixController.CallerContext(
            Session: null,
            IsJellyfinAuthenticated: true,
            IsAdmin: true,
            IsLocalLan: true,
            JellyfinUser: null);
        Assert.Same(ownerProfile, StreamFlixController.ResolveWatchPartyProfile(cfg, adminCaller, "streamflix_owner"));

        // Symbolic Watch Party error codes resolve cleanly
        Assert.Equal(StreamFlixErrorCodes.WatchPartyForbidden, StreamFlixErrorCodes.Resolve("watchparty_disabled", 403, "/StreamFlix/WatchParty/Create"));
        Assert.Equal(StreamFlixErrorCodes.WatchPartyForbidden, StreamFlixErrorCodes.Resolve("kids_forbidden", 403, "/StreamFlix/WatchParty/Join"));
        Assert.Equal(StreamFlixErrorCodes.NotFoundGeneric, StreamFlixErrorCodes.Resolve("item_not_found", 404, "/StreamFlix/Trailers/Resolve"));
    }

    [Fact]
    public void WatchParty_OwnerScope_PreventsHostParticipantIdImpersonationAcrossCallers()
    {
        var hostActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "wp-host-tab-0001",
            OwnerScope = "jf:11111111111111111111111111111111",
            IsGuestSession = false,
            JellyfinUserId = "11111111111111111111111111111111",
            ProfileId = "streamflix_owner",
            DisplayName = "Owner",
        };

        var (created, createErr) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput
            {
                Name = "Movie Night",
                HostControlOnly = true,
                ItemId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
                ItemName = "Sintel",
                IsPlaying = true,
            },
            hostActor);

        Assert.Null(createErr);
        Assert.NotNull(created);
        var roomId = created!.RoomId;

        // Spoofing viewer / Guest Pass sends the exact HostParticipantId under a different OwnerScope
        var spoofingGuest = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = created.HostParticipantId,
            OwnerScope = "gp:pass_999",
            IsGuestSession = true,
            JellyfinUserId = "22222222222222222222222222222222",
            ProfileId = "streamflix_owner",
            DisplayName = "GuestViewer",
        };

        var (joined, joinErr) = StreamFlixWatchPartyService.JoinRoom(roomId, spoofingGuest);
        Assert.Null(joinErr);
        Assert.NotNull(joined);
        Assert.Equal(2, joined!.ParticipantCount);
        Assert.NotEqual(created.HostParticipantId, spoofingGuest.ParticipantId);

        // Spoofing guest cannot pause or unlock HostControlOnly even when resending HostParticipantId
        var spoofCmdActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = created.HostParticipantId,
            OwnerScope = "gp:pass_999",
            IsGuestSession = true,
            ProfileId = "streamflix_owner",
            DisplayName = "GuestViewer",
        };
        var (_, cmdStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
            roomId,
            spoofCmdActor,
            new StreamFlixWatchPartyService.CommandInput { Action = "pause", PositionSeconds = 42 },
            isHouseholdAdmin: false);
        Assert.Equal(403, cmdStatus);

        // Spoofing guest cannot delete the room or kick the real host via LeaveRoom
        var spoofDeleteActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = created.HostParticipantId,
            OwnerScope = "gp:pass_999",
            IsGuestSession = true,
            ProfileId = "streamflix_owner",
            DisplayName = "GuestViewer",
        };
        var (deletedBySpoof, delStatus, _) = StreamFlixWatchPartyService.DeleteRoom(
            roomId,
            spoofDeleteActor,
            isHouseholdAdmin: false,
            isGuestSession: true);
        Assert.False(deletedBySpoof);
        Assert.Equal(403, delStatus);

        StreamFlixWatchPartyService.LeaveRoom(
            roomId,
            created.HostParticipantId,
            closeRoomIfHost: true,
            profileId: "streamflix_owner",
            isHouseholdAdmin: false,
            ownerScope: "gp:pass_999",
            isGuestSession: true);

        // Real host is still in the room and can cleanly delete it
        var realHostDelete = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = created.HostParticipantId,
            OwnerScope = "jf:11111111111111111111111111111111",
            IsGuestSession = false,
            ProfileId = "streamflix_owner",
            DisplayName = "Owner",
        };
        var (deletedByHost, hostDelStatus, _) = StreamFlixWatchPartyService.DeleteRoom(
            roomId,
            realHostDelete,
            isHouseholdAdmin: false,
            isGuestSession: false);
        Assert.True(deletedByHost);
        Assert.Equal(200, hostDelStatus);
    }

    [Fact]
    public void ApplyCoWatchProgressToUserData_MirrorsProgressClampsAndCompletesIdempotently()
    {
        var now = new DateTime(2026, 12, 4, 18, 30, 0, DateTimeKind.Utc);
        var oneHourTicks = TimeSpan.FromHours(1).Ticks;
        var ud = new MediaBrowser.Controller.Entities.UserItemData { Key = "movie-1", Played = false, PlayCount = 0, PlaybackPositionTicks = 0 };

        // Under 5 seconds is ignored so accidental open/close does not pollute Continue Watching
        var (tinyChanged, _) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, TimeSpan.FromSeconds(4).Ticks, oneHourTicks, completed: false, now);
        Assert.False(tinyChanged);
        Assert.Equal(0, ud.PlaybackPositionTicks);

        // Partial progress updates position ticks and LastPlayedDate without marking Played
        var twentyMin = TimeSpan.FromMinutes(20).Ticks;
        var (partialChanged, partialReason) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, twentyMin, oneHourTicks, completed: false, now);
        Assert.True(partialChanged);
        Assert.Equal(MediaBrowser.Model.Entities.UserDataSaveReason.PlaybackProgress, partialReason);
        Assert.Equal(twentyMin, ud.PlaybackPositionTicks);
        Assert.False(ud.Played);
        Assert.Equal(0, ud.PlayCount);
        Assert.Equal(now, ud.LastPlayedDate);

        // Sub-second delta is skipped to avoid redundant writes
        var (subSecChanged, _) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, twentyMin + TimeSpan.FromMilliseconds(400).Ticks, oneHourTicks, completed: false, now.AddSeconds(1));
        Assert.False(subSecChanged);

        // Reaching >= 90% marks Played, clears resume ticks, and increments PlayCount once
        var ninetyTwoPct = (long)(oneHourTicks * 0.92);
        var (doneChanged, doneReason) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, ninetyTwoPct, oneHourTicks, completed: false, now.AddMinutes(35));
        Assert.True(doneChanged);
        Assert.Equal(MediaBrowser.Model.Entities.UserDataSaveReason.PlaybackFinished, doneReason);
        Assert.True(ud.Played);
        Assert.Equal(0, ud.PlaybackPositionTicks);
        Assert.Equal(1, ud.PlayCount);

        // Repeated completion (e.g. 95% then ended) is strictly idempotent and never inflates PlayCount
        var (repeatChanged, _) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, oneHourTicks + TimeSpan.FromMinutes(5).Ticks, oneHourTicks, completed: true, now.AddMinutes(40));
        Assert.False(repeatChanged);
        Assert.Equal(1, ud.PlayCount);
        Assert.Equal(0, ud.PlaybackPositionTicks);

        // Partial re-watch of an already-played movie preserves Played=true while saving resume position
        var tenMin = TimeSpan.FromMinutes(10).Ticks;
        var (rewatchChanged, rewatchReason) = JellyfinCompat.ApplyCoWatchProgressToUserData(ud, tenMin, oneHourTicks, completed: false, now.AddDays(1));
        Assert.True(rewatchChanged);
        Assert.Equal(MediaBrowser.Model.Entities.UserDataSaveReason.PlaybackProgress, rewatchReason);
        Assert.True(ud.Played);
        Assert.Equal(1, ud.PlayCount);
        Assert.Equal(tenMin, ud.PlaybackPositionTicks);
    }

    [Fact]
    public void IsCoWatchPlayableItem_AllowsMoviesAndEpisodesAndRejectsContainers()
    {
        Assert.True(JellyfinCompat.IsCoWatchPlayableItem(new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() }));
        Assert.True(JellyfinCompat.IsCoWatchPlayableItem(new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid() }));
        Assert.False(JellyfinCompat.IsCoWatchPlayableItem(new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid() }));
        Assert.False(JellyfinCompat.IsCoWatchPlayableItem(new MediaBrowser.Controller.Entities.CollectionFolder { Id = Guid.NewGuid() }));
        Assert.False(JellyfinCompat.IsCoWatchPlayableItem(new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.Empty }));
        Assert.False(JellyfinCompat.IsCoWatchPlayableItem(null));
    }

    [Fact]
    public void WatchPartyQr_IsRoomActiveAndSvgAriaLabelEncoding_WorkSafely()
    {
        var host = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "wp-qr-host-01",
            OwnerScope = "jf:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            JellyfinUserId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            ProfileId = "streamflix_owner",
            DisplayName = "Owner",
        };

        Assert.False(StreamFlixWatchPartyService.IsRoomActive(null));
        Assert.False(StreamFlixWatchPartyService.IsRoomActive("NONEXIST"));

        var (created, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "QR Night" },
            host);
        Assert.Null(err);
        Assert.NotNull(created);
        var roomId = created!.RoomId;

        Assert.True(StreamFlixWatchPartyService.IsRoomActive(roomId));
        Assert.True(StreamFlixWatchPartyService.IsRoomActive(roomId.ToLowerInvariant()));

        var defaultSvg = StreamFlixQrCode.GenerateSvg("https://cinema.example.com/web/?watchparty=" + roomId + "#/home");
        Assert.Contains("aria-label=\"Guest Pass QR Code\"", defaultSvg);

        var customSvg = StreamFlixQrCode.GenerateSvg(
            "https://cinema.example.com/StreamFlix/Guest/CODE1234?watchparty=" + roomId,
            ariaLabel: "Watch Party <\"QR\">");
        Assert.StartsWith("<svg ", customSvg);
        Assert.Contains("aria-label=\"Watch Party &lt;&quot;QR&quot;&gt;\"", customSvg);
        Assert.DoesNotContain("<script", customSvg, StringComparison.OrdinalIgnoreCase);

        StreamFlixWatchPartyService.DeleteRoom(roomId, host, isHouseholdAdmin: true, isGuestSession: false);
        Assert.False(StreamFlixWatchPartyService.IsRoomActive(roomId));
    }

    [Theory]
    [InlineData(362, true)]
    [InlineData(363, false)]
    public void QrCode_ByteModeCapacity_StopsAtVersion14LevelM(int byteCount, bool fits)
    {
        var svg = StreamFlixQrCode.GenerateSvg(new string('a', byteCount));
        if (fits)
        {
            // Version 14 = 73 modules + 2 x 3-module quiet zone
            Assert.StartsWith("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 79 79\"", svg);
        }
        else
        {
            Assert.Equal(string.Empty, svg);
        }
    }

    [Fact]
    public void WatchPartyRoomMediaVisibility_HidesUnauthorizedMediaButKeepsLobbies()
    {
        var lobby = new StreamFlixWatchPartyService.RoomSnapshot { RoomId = "wp-lobby", ItemId = string.Empty };
        var allowed = new StreamFlixWatchPartyService.RoomSnapshot { RoomId = "wp-allowed", ItemId = "aaa" };
        var restricted = new StreamFlixWatchPartyService.RoomSnapshot { RoomId = "wp-restricted", ItemId = "bbb" };
        bool CanSee(string id) => id == "aaa";

        Assert.True(StreamFlixController.IsWatchPartyRoomMediaVisible(lobby, CanSee));
        Assert.True(StreamFlixController.IsWatchPartyRoomMediaVisible(allowed, CanSee));
        Assert.False(StreamFlixController.IsWatchPartyRoomMediaVisible(restricted, CanSee));
        Assert.False(StreamFlixController.IsWatchPartyRoomMediaVisible(null, CanSee));
        Assert.True(StreamFlixController.IsWatchPartyRoomMediaVisible(lobby, _ => throw new InvalidOperationException("lobby rooms skip media checks")));
    }

    [Fact]
    public void WatchParty_DeduplicatesSameProfileParticipantAcrossBrowserTabs()
    {
        var profileId = "prof-dedup-" + Guid.NewGuid().ToString("N")[..8];
        var hostPid = "wp-tab1-" + Guid.NewGuid().ToString("N")[..8];
        var tab2Pid = "wp-tab2-" + Guid.NewGuid().ToString("N")[..8];
        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput
            {
                Name = "Dedup Test Party",
                HostControlOnly = false,
                ItemId = Guid.NewGuid().ToString("N"),
                ItemName = "Cosmos Laundromat",
                ItemType = "Movie",
                IsPlaying = false,
                StartPositionSeconds = 0,
            },
            new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = hostPid,
                ProfileId = profileId,
                DisplayName = "Alice",
                AvatarEmoji = "A",
                AvatarColorHex = "#E50914",
                OwnerScope = "household:test",
            });

        Assert.Null(err);
        Assert.NotNull(room);
        Assert.Single(room!.Participants);

        try
        {
            // Same household + same profile joining from a second tab with a brand-new participantId must migrate in place
            var (joined, joinErr) = StreamFlixWatchPartyService.JoinRoom(
                room.RoomId,
                new StreamFlixWatchPartyService.ParticipantUpdateInput
                {
                    ParticipantId = tab2Pid,
                    ProfileId = profileId,
                    DisplayName = "Alice Tab 2",
                    AvatarEmoji = "A",
                    AvatarColorHex = "#E50914",
                    OwnerScope = "household:test",
                });

            Assert.Null(joinErr);
            Assert.NotNull(joined);
            Assert.Single(joined!.Participants);
            Assert.Equal(tab2Pid, joined.HostParticipantId);
            Assert.Equal("Alice Tab 2", joined.Participants[0].DisplayName);
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room.RoomId, tab2Pid, closeRoomIfHost: true, profileId: profileId, isHouseholdAdmin: true, ownerScope: "household:test");
        }
    }

    [Fact]
    public async System.Threading.Tasks.Task WatchParty_GuestPartyLinkKeepsDistinctGuestsAndPollsNeverEvict()
    {
        var hostProfile = "prof-host-" + Guid.NewGuid().ToString("N")[..8];
        var guestProfile = "prof-guest-" + Guid.NewGuid().ToString("N")[..8];
        var guestScope = "guest:" + Guid.NewGuid().ToString("N")[..12];
        var hostPid = "wp-host-" + Guid.NewGuid().ToString("N")[..8];
        StreamFlixWatchPartyService.ParticipantUpdateInput Guest(string pid) => new()
        {
            ParticipantId = pid,
            ProfileId = guestProfile,
            DisplayName = "Guest",
            AvatarEmoji = "G",
            AvatarColorHex = "#E50914",
            OwnerScope = guestScope,
            IsGuestSession = true,
        };

        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Guest Party", ItemId = Guid.NewGuid().ToString("N"), ItemType = "Movie" },
            new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = hostPid,
                ProfileId = hostProfile,
                DisplayName = "Host",
                AvatarEmoji = "H",
                AvatarColorHex = "#E50914",
                OwnerScope = "household:test",
            });
        Assert.Null(err);
        Assert.NotNull(room);

        try
        {
            // Two distinct guests redeeming one shared Guest Party link share (OwnerScope, ProfileId) but must both stay in the room
            Assert.Null(StreamFlixWatchPartyService.JoinRoom(room!.RoomId, Guest("wp-g1-" + Guid.NewGuid().ToString("N")[..8])).ErrorMessage);
            var guest2 = Guest("wp-g2-" + Guid.NewGuid().ToString("N")[..8]);
            var (joined, joinErr) = StreamFlixWatchPartyService.JoinRoom(room.RoomId, guest2);
            Assert.Null(joinErr);
            Assert.Equal(3, joined!.Participants.Count);

            // A passive heartbeat from a second same-profile household device must not evict the host's slot
            var polled = await StreamFlixWatchPartyService.WaitForRoomStateAsync(
                room.RoomId,
                new StreamFlixWatchPartyService.ParticipantUpdateInput
                {
                    ParticipantId = "wp-host2-" + Guid.NewGuid().ToString("N")[..8],
                    ProfileId = hostProfile,
                    DisplayName = "Host Device 2",
                    OwnerScope = "household:test",
                },
                sinceVersion: 0,
                waitMs: 0,
                System.Threading.CancellationToken.None);
            Assert.NotNull(polled);
            Assert.Equal(4, polled!.Participants.Count);
            Assert.Contains(polled.Participants, p => p.ParticipantId == hostPid);
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, hostPid, closeRoomIfHost: true, profileId: hostProfile, isHouseholdAdmin: true, ownerScope: "household:test");
        }
    }

    [Fact]
    public void WatchParty_SameProfileDuplicateRequiresSignedInHouseholdScopeAndProfile()
    {
        Assert.True(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", false, "household:a", "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", false, "household:b", "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", false, "household:a", "p2", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", true, "household:a", "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", false, "household:a", "p1", true));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("guest:x", "p1", false, "guest:x", "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate(string.Empty, "p1", false, "household:a", "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", "p1", false, null, "p1", false));
        Assert.False(StreamFlixWatchPartyService.IsSameProfileDuplicate("household:a", string.Empty, false, "household:a", null, false));
    }
}
