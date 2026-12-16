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

    [Fact]
    public void WatchPartyGuestPass_ScopedToActiveRoomAndMovieAndEnforcedInMediaFilter()
    {
        var movieA = Guid.NewGuid().ToString("N");
        var movieB = Guid.NewGuid().ToString("N");
        var hostPid = "wp-host-" + Guid.NewGuid().ToString("N")[..8];
        var hostProf = "prof-host-" + Guid.NewGuid().ToString("N")[..8];

        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput
            {
                Name = "Movie Night",
                ItemId = movieA,
                ItemName = "Movie A",
                ItemType = "Movie",
                IsPlaying = true,
            },
            new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = hostPid,
                ProfileId = hostProf,
                DisplayName = "Host",
                OwnerScope = "household:test",
            });
        Assert.Null(err);
        Assert.NotNull(room);

        var cfg = new PluginConfiguration
        {
            SessionSigningKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            EnableGuestPasses = true,
            Profiles = new()
            {
                new StreamFlixProfileConfig { Id = "guest-prof", Name = "Guest", JellyfinUserId = Guid.NewGuid().ToString("N") },
            },
        };
        var wpPass = new StreamFlixGuestPass
        {
            Id = "gp_wp01",
            Label = "Watch Party · Movie A",
            ProfileId = "guest-prof",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(6).ToString("O"),
            SecretNonce = "nonce-wp-1234567890",
            WatchPartyRoomId = room!.RoomId,
            WatchPartyItemId = movieA,
            WatchPartyItemName = "Movie A",
        };
        var generalPass = new StreamFlixGuestPass
        {
            Id = "gp_gen01",
            Label = "General Guest",
            ProfileId = "guest-prof",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(24).ToString("O"),
            SecretNonce = "nonce-gen-1234567890",
        };
        cfg.GuestPasses.Add(wpPass);
        cfg.GuestPasses.Add(generalPass);

        try
        {
            // Media path extraction across direct stream, PlaybackInfo, and Download routes
            Assert.True(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId($"/Videos/{movieA}/stream.mkv", out var extractedA));
            Assert.Equal(movieA, extractedA);
            Assert.True(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId($"/jellyfin/Items/{movieB}/PlaybackInfo", out var extractedB));
            Assert.Equal(movieB, extractedB);
            Assert.True(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId($"/Items/{movieB}/Download", out _));
            Assert.False(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId("/web/index.html", out _));
            Assert.Equal("gp_wp01", StreamFlixStartupFilter.TryExtractGuestDevicePassId("streamflix-guest-gp_wp01-dev99"));

            // Active room + matching movie: redemption, session validation, and media filter allow Movie A, block Movie B
            var wpCode = StreamFlixSessionService.ComputeGuestPassCode(cfg, wpPass);
            Assert.True(StreamFlixSessionService.TryVerifyGuestPassForRedemption(cfg, wpCode, out _, out _));
            StreamFlixSessionService.IssueGuestPassSession(cfg, wpPass, cfg.Profiles[0], out var wpToken);
            Assert.NotNull(StreamFlixSessionService.Validate(cfg, wpToken));
            Assert.Null(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_wp01-dev1", movieA));
            Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_wp01-dev1", movieB));
            // General (non-Watch-Party) Guest Pass remains unrestricted across items
            Assert.Null(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_gen01-dev1", movieB));

            // Switching the room to Movie B invalidates Movie A's Watch Party Guest Pass immediately
            var (_, cmdStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                new StreamFlixWatchPartyService.ParticipantUpdateInput { ParticipantId = hostPid, ProfileId = hostProf, OwnerScope = "household:test" },
                new StreamFlixWatchPartyService.CommandInput { Action = "set_media", ItemId = movieB, ItemName = "Movie B", ItemType = "Movie" },
                isHouseholdAdmin: true);
            Assert.Equal(200, cmdStatus);
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, out _));
            Assert.False(StreamFlixSessionService.TryVerifyGuestPassForRedemption(cfg, wpCode, out _, out _));
            Assert.Null(StreamFlixSessionService.Validate(cfg, wpToken));
            Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_wp01-dev1", movieA));
            Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_wp01-dev1", movieB));

            // Closing the room also invalidates a lobby/movie pass bound to that room
            wpPass.WatchPartyItemId = string.Empty;
            Assert.True(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, out _));
            StreamFlixWatchPartyService.LeaveRoom(room.RoomId, hostPid, closeRoomIfHost: true, profileId: hostProf, isHouseholdAdmin: true, ownerScope: "household:test");
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, out _));
            Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_wp01-dev1", movieB));
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, hostPid, closeRoomIfHost: true, profileId: hostProf, isHouseholdAdmin: true, ownerScope: "household:test");
        }
    }

    [Fact]
    public void TryExtractMediaPlaybackItemId_HandlesCollapsedSeparatorsGuidFormatsAndExtraActions()
    {
        var id = Guid.NewGuid();
        var n = id.ToString("N");
        var paths = new[]
        {
            $"/Videos//{id:D}/stream.mkv",
            $"/Videos/{id:B}/stream",
            $"/Videos/%7B{id:D}%7D/master.m3u8",
            $"/Audio/{id:P}/universal",
            $"/Items/{n}//Download",
            $"/Items/{id:D}/Stream.mp4",
            $"/Items/{n}/LocalTrailers",
            $"/Items/{n}/SpecialFeatures",
            $"/Items/{n}/Intros",
            $"/Items/{n}/ThemeSongs",
            $"/Users/{Guid.NewGuid():N}/Items/{n}/PlaybackInfo",
            $"/items/ {n} /playbackinfo",
        };
        foreach (var path in paths)
        {
            Assert.True(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId(path, out var extracted), path);
            Assert.Equal(n, extracted);
        }

        Assert.False(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId($"/Items/{n}/Images/Primary", out _));
        Assert.False(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId("/Videos/ActiveEncodings", out _));
        Assert.False(StreamFlixStartupFilter.TryExtractMediaPlaybackItemId($"/Items/{Guid.Empty:N}/Download", out _));
    }

    [Fact]
    public void GuestRequestFilter_BlocksSessionControlLiveTvAndInactivePasses()
    {
        var cfg = new PluginConfiguration { EnableGuestPasses = true };
        var generalPass = new StreamFlixGuestPass
        {
            Id = "gp_gen02",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(1).ToString("O"),
        };
        var wpPass = new StreamFlixGuestPass
        {
            Id = "gp_wp02",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(1).ToString("O"),
            WatchPartyRoomId = "ZZZZZZ",
        };
        var expiredPass = new StreamFlixGuestPass
        {
            Id = "gp_exp02",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1).ToString("O"),
        };
        cfg.GuestPasses.Add(generalPass);
        cfg.GuestPasses.Add(wpPass);
        cfg.GuestPasses.Add(expiredPass);
        const string GenDevice = "streamflix-guest-gp_gen02-dev1";
        const string WpDevice = "streamflix-guest-gp_wp02-dev1";

        // Classification
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/s1/Playing", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/s1/Playing/PlayPause", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions//s1/Command", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/s1/Message", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.LiveMedia, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("GET", "/LiveTv/Channels", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.LiveMedia, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/LiveStreams/Open", out _));
        // Own playback reporting and session housekeeping stay allowed
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.None, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/Playing", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.None, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/Playing/Progress", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.None, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("POST", "/Sessions/Capabilities/Full", out _));
        Assert.Equal(StreamFlixStartupFilter.GuestRestrictedRequestKind.None, StreamFlixStartupFilter.ClassifyGuestRestrictedRequest("GET", "/Sessions/s1/Playing", out _));

        // Remote control is denied for every Guest Pass; Live TV only for Watch-Party-scoped passes
        Assert.NotNull(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, GenDevice, StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, null));
        Assert.NotNull(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, WpDevice, StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, null));
        Assert.Null(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, GenDevice, StreamFlixStartupFilter.GuestRestrictedRequestKind.LiveMedia, null));
        Assert.NotNull(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, WpDevice, StreamFlixStartupFilter.GuestRestrictedRequestKind.LiveMedia, null));
        Assert.Null(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, "household-device", StreamFlixStartupFilter.GuestRestrictedRequestKind.SessionControl, null));
        // Malformed Guest Pass device IDs are denied rather than treated as household devices
        Assert.NotNull(StreamFlixStartupFilter.GetGuestRequestErrorMessage(cfg, "streamflix-guest-nodash", StreamFlixStartupFilter.GuestRestrictedRequestKind.MediaItem, Guid.NewGuid().ToString("N")));

        // Expired passes and disabled Guest Passes are denied media access
        var anyItem = Guid.NewGuid().ToString("N");
        Assert.Null(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, GenDevice, anyItem));
        Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, "streamflix-guest-gp_exp02-dev1", anyItem));
        cfg.EnableGuestPasses = false;
        Assert.NotNull(StreamFlixStartupFilter.GetWatchPartyGuestMediaErrorMessage(cfg, GenDevice, anyItem));
    }

    [Fact]
    public void WatchPartyHostPromotion_PrefersHouseholdMemberOverEarlierGuest()
    {
        var hostPid = "wp-host-" + Guid.NewGuid().ToString("N")[..8];
        var guestPid = "wp-guest-" + Guid.NewGuid().ToString("N")[..8];
        var memberPid = "wp-member-" + Guid.NewGuid().ToString("N")[..8];
        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Promotion", ItemId = Guid.NewGuid().ToString("N"), ItemName = "Movie", ItemType = "Movie" },
            new StreamFlixWatchPartyService.ParticipantUpdateInput { ParticipantId = hostPid, ProfileId = "prof-host", DisplayName = "Host", OwnerScope = "household:host" });
        Assert.Null(err);
        try
        {
            Assert.Null(StreamFlixWatchPartyService.JoinRoom(room!.RoomId, new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = guestPid,
                ProfileId = "prof-guest",
                DisplayName = "Guest",
                OwnerScope = "guest:gp_promo",
                IsGuestSession = true,
            }).ErrorMessage);
            Assert.Null(StreamFlixWatchPartyService.JoinRoom(room.RoomId, new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = memberPid,
                ProfileId = "prof-member",
                DisplayName = "Member",
                OwnerScope = "household:member",
            }).ErrorMessage);

            Assert.True(StreamFlixWatchPartyService.LeaveRoom(room.RoomId, hostPid, profileId: "prof-host", ownerScope: "household:host"));
            var snapshot = StreamFlixWatchPartyService.ListActiveRooms().Find(r => r.RoomId == room.RoomId);
            Assert.NotNull(snapshot);
            Assert.Equal(memberPid, snapshot!.HostParticipantId);
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, memberPid, closeRoomIfHost: true, isHouseholdAdmin: true, ownerScope: "household:member");
        }
    }

    [Fact]
    public void WatchPartyGuestPass_TwoHourCutoffPlayingExtensionImmediateMovieEndAndLobbyPick()
    {
        var movieA = Guid.NewGuid().ToString("N");
        var movieB = Guid.NewGuid().ToString("N");
        var hostPid = "wp-host-" + Guid.NewGuid().ToString("N")[..8];
        var guestPid = "wp-guest-" + Guid.NewGuid().ToString("N")[..8];
        var hostActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = hostPid,
            ProfileId = "prof-host",
            DisplayName = "Host",
            OwnerScope = "household:host",
        };
        var guestActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = guestPid,
            ProfileId = "prof-guest",
            DisplayName = "Guest",
            OwnerScope = "guest:gp_life",
            IsGuestSession = true,
        };

        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput
            {
                Name = "Movie Lifecycle",
                HostControlOnly = false,
            },
            hostActor);
        Assert.Null(err);
        Assert.NotNull(room);

        var createdAt = DateTimeOffset.UtcNow;
        var wpPass = new StreamFlixGuestPass
        {
            Id = "gp_life01",
            Label = "Watch Party",
            ProfileId = "prof-guest",
            CreatedAtUtc = createdAt.ToString("O"),
            ExpiresAtUtc = createdAt.AddHours(2).ToString("O"),
            SecretNonce = "nonce-life-1234567890",
            WatchPartyRoomId = room!.RoomId,
        };

        try
        {
            // 1. Lobby with no movie: valid under 2h, cut immediately past 2h
            Assert.True(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddMinutes(90), out _));
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddHours(2).AddSeconds(5), out _));

            // 2. Guest can pick the first movie in an unlocked Lobby, but cannot switch it afterward
            var (pickedRoom, pickStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                guestActor,
                new StreamFlixWatchPartyService.CommandInput
                {
                    Action = "set_media",
                    ItemId = movieA,
                    ItemName = "Long Epic",
                    ItemType = "Movie",
                    RunTimeTicks = TimeSpan.FromHours(3).Ticks,
                    PositionSeconds = 0,
                    IsPlaying = true,
                },
                isHouseholdAdmin: false);
            Assert.Equal(200, pickStatus);
            Assert.Equal(movieA, pickedRoom!.ItemId);
            wpPass.WatchPartyItemId = movieA;

            var (_, secondPickStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                guestActor,
                new StreamFlixWatchPartyService.CommandInput
                {
                    Action = "set_media",
                    ItemId = movieB,
                    ItemName = "Other Movie",
                    ItemType = "Movie",
                },
                isHouseholdAdmin: false);
            Assert.Equal(403, secondPickStatus);

            // 3. Past 2h while a 3h movie is actively playing: stays alive, capped at 6h hard ceiling
            Assert.True(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddHours(2).AddMinutes(15), out _));
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddHours(6).AddSeconds(1), out _));

            // 4. Guest cannot prematurely end the movie via "ended" mid-playback
            var (_, prematureEndStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                guestActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "ended", PositionSeconds = 120 },
                isHouseholdAdmin: false);
            Assert.Equal(200, prematureEndStatus);
            Assert.False(StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId));
            Assert.True(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddMinutes(5), out _));

            // 5. Pausing past 2h cuts the pass immediately
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                hostActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "pause", PositionSeconds = 600 },
                isHouseholdAdmin: true).StatusCode);
            Assert.True(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddHours(1), out _));
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddHours(2).AddMinutes(1), out _));

            // 6. Resuming and finishing the movie cuts the pass immediately (even well under 2h)
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                hostActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "play", PositionSeconds = 600 },
                isHouseholdAdmin: true).StatusCode);
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                hostActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "ended", PositionSeconds = TimeSpan.FromHours(3).TotalSeconds },
                isHouseholdAdmin: true).StatusCode);
            Assert.True(StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId));
            Assert.False(StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(wpPass, createdAt.AddMinutes(30), out _));
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, hostPid, closeRoomIfHost: true, isHouseholdAdmin: true, ownerScope: "household:host");
        }
    }

    [Fact]
    public void AutoGuestProfileSelection_PrefersExternalGuestAndSkipsAdmins()
    {
        Assert.True(StreamFlixController.IsAutoGuestProfileRequest(null));
        Assert.True(StreamFlixController.IsAutoGuestProfileRequest(""));
        Assert.True(StreamFlixController.IsAutoGuestProfileRequest("auto"));
        Assert.True(StreamFlixController.IsAutoGuestProfileRequest("auto_guest"));
        Assert.False(StreamFlixController.IsAutoGuestProfileRequest("streamflix_custom"));

        var adminGuest = new StreamFlixProfileConfig { Id = "p_admin", Name = "Guest", HideFromHouseholdPicker = true };
        var householdGuest = new StreamFlixProfileConfig { Id = "p_house", Name = "Guest", HideFromHouseholdPicker = false };
        var externalGuest = new StreamFlixProfileConfig { Id = "p_ext", Name = "Guest", HideFromHouseholdPicker = true };
        var autoGuest2 = new StreamFlixProfileConfig { Id = "p_ext2", Name = "Guest 2", HideFromHouseholdPicker = true, IsPluginCreatedJellyfinUser = true };

        var cfg = new PluginConfiguration
        {
            Profiles = new() { adminGuest, householdGuest, externalGuest },
        };
        var picked = StreamFlixController.FindReusableGuestProfileForConfig(
            cfg,
            p => ReferenceEquals(p, adminGuest),
            _ => true);
        Assert.Same(externalGuest, picked);

        // Falls back to previously auto-provisioned "Guest 2" external profile when "Guest" is occupied by an admin
        var cfgAdminConflict = new PluginConfiguration
        {
            Profiles = new() { adminGuest, autoGuest2 },
        };
        var pickedConflict = StreamFlixController.FindReusableGuestProfileForConfig(
            cfgAdminConflict,
            p => ReferenceEquals(p, adminGuest),
            _ => true);
        Assert.Same(autoGuest2, pickedConflict);

        // Never returns an admin profile even when it is the only profile named Guest
        var cfgOnlyAdmin = new PluginConfiguration
        {
            Profiles = new() { adminGuest },
        };
        Assert.Null(StreamFlixController.FindReusableGuestProfileForConfig(
            cfgOnlyAdmin,
            p => ReferenceEquals(p, adminGuest),
            _ => true));

        // Null profile list is snapshotted safely
        Assert.Null(StreamFlixController.FindReusableGuestProfileForConfig(
            new PluginConfiguration { Profiles = null! },
            _ => false,
            _ => true));
    }

    [Fact]
    public void WatchPartyGuestPass_RevocationAndCreationGatedOnServerMovieCompletion()
    {
        var hostPid = "wp-host-" + Guid.NewGuid().ToString("N")[..8];
        var hostActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = hostPid,
            ProfileId = "prof-host",
            DisplayName = "Host",
            OwnerScope = "household:host",
        };
        var guestActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "wp-guest-" + Guid.NewGuid().ToString("N")[..8],
            ProfileId = "prof-guest",
            DisplayName = "Guest",
            OwnerScope = "guest:gp_gate",
            IsGuestSession = true,
        };
        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Completion Gate", HostControlOnly = false },
            hostActor);
        Assert.Null(err);

        try
        {
            // Empty Lobby: a guest "ended" is accepted (200) but never marks completion, so passes are not revoked.
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room!.RoomId,
                guestActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "ended" },
                isHouseholdAdmin: false).StatusCode);
            Assert.False(StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId));

            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                hostActor,
                new StreamFlixWatchPartyService.CommandInput
                {
                    Action = "set_media",
                    ItemId = Guid.NewGuid().ToString("N"),
                    ItemName = "Feature",
                    ItemType = "Movie",
                    RunTimeTicks = TimeSpan.FromMinutes(90).Ticks,
                    IsPlaying = true,
                },
                isHouseholdAdmin: true).StatusCode);

            // Mid-movie guest "ended" is ignored: room is still eligible for new Watch Party Guest Passes.
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                guestActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "ended", PositionSeconds = 10 },
                isHouseholdAdmin: false).StatusCode);
            Assert.False(StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId));
            Assert.True(StreamFlixWatchPartyService.TryGetActiveRoomGuestPassState(room.RoomId, DateTimeOffset.UtcNow, out _, out _, out _, out var completedEarly));
            Assert.False(completedEarly);

            // Genuine end: completion is reported, which gates both revocation and CreateGuestPass rejection.
            Assert.Equal(200, StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                hostActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "ended", PositionSeconds = TimeSpan.FromMinutes(90).TotalSeconds },
                isHouseholdAdmin: true).StatusCode);
            Assert.True(StreamFlixWatchPartyService.IsRoomMovieCompleted(room.RoomId));
            Assert.True(StreamFlixWatchPartyService.TryGetActiveRoomGuestPassState(room.RoomId, DateTimeOffset.UtcNow, out _, out _, out var stillPlaying, out var completed));
            Assert.True(completed);
            Assert.False(stillPlaying);
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, hostPid, closeRoomIfHost: true, isHouseholdAdmin: true, ownerScope: "household:host");
        }
    }

    [Fact]
    public void WatchParty_GetRoomSnapshot_IsReadOnlyAndApplyCommandEnforcesMaxParticipants()
    {
        var hostPid = "wp_cap_host_" + Guid.NewGuid().ToString("N").Substring(0, 8);
        var host = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = hostPid,
            DisplayName = "Host",
            ProfileId = "prof_host",
            OwnerScope = "household:host",
        };
        var (room, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Test Room", HostControlOnly = false },
            host);
        Assert.Null(err);
        Assert.NotNull(room);

        try
        {
            var snap = StreamFlixWatchPartyService.GetRoomSnapshot(room!.RoomId);
            Assert.NotNull(snap);
            Assert.Single(snap!.Participants);

            // Fill remaining 23 participant slots (MaxParticipantsPerRoom == 24)
            for (var i = 1; i < 24; i++)
            {
                var actor = new StreamFlixWatchPartyService.ParticipantUpdateInput
                {
                    ParticipantId = $"wp_cap_u{i}_{Guid.NewGuid():N}".Substring(0, 20),
                    DisplayName = $"Viewer {i}",
                    ProfileId = $"prof_{i}",
                    OwnerScope = $"household:u{i}",
                };
                var res = StreamFlixWatchPartyService.ApplyCommand(
                    room.RoomId,
                    actor,
                    new StreamFlixWatchPartyService.CommandInput { Action = "heartbeat" },
                    isHouseholdAdmin: false);
                Assert.Equal(200, res.StatusCode);
            }

            // 25th distinct participant must be rejected rather than overflowing the room
            var overflowActor = new StreamFlixWatchPartyService.ParticipantUpdateInput
            {
                ParticipantId = $"wp_cap_over_{Guid.NewGuid():N}".Substring(0, 20),
                DisplayName = "Overflow",
                ProfileId = "prof_over",
                OwnerScope = "household:over",
            };
            var denied = StreamFlixWatchPartyService.ApplyCommand(
                room.RoomId,
                overflowActor,
                new StreamFlixWatchPartyService.CommandInput { Action = "heartbeat" },
                isHouseholdAdmin: false);
            Assert.Equal(403, denied.StatusCode);
            Assert.Null(denied.Room);
        }
        finally
        {
            StreamFlixWatchPartyService.LeaveRoom(room!.RoomId, hostPid, closeRoomIfHost: true, isHouseholdAdmin: true, ownerScope: "household:host");
        }
    }
}
