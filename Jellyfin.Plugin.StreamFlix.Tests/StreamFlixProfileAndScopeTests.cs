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
    private sealed class FakePerm
    {
        public string Kind { get; set; } = string.Empty;

        public bool Value { get; set; }
    }

    private sealed class FakeUserEntity
    {
        public bool EnableAllFolders { get; set; }

        public List<FakePerm> Permissions { get; } = new();
    }

    [Fact]
    public void InitializeNewPluginUserPermissions_NeverGrantsContentDownloadingAndInheritsAdminRemoteAccess()
    {
        var restrictedAdmin = new FakeUserEntity();
        restrictedAdmin.Permissions.Add(new FakePerm { Kind = "EnableRemoteAccess", Value = false });

        var newUser = new FakeUserEntity();
        newUser.Permissions.Add(new FakePerm { Kind = "EnableMediaPlayback", Value = false });
        // Jellyfin's User constructor defaults EnableContentDownloading to true; plugin user init must actively revoke it.
        newUser.Permissions.Add(new FakePerm { Kind = "EnableContentDownloading", Value = true });
        newUser.Permissions.Add(new FakePerm { Kind = "EnableRemoteAccess", Value = false });

        var changed = StreamFlixStartupTask.InitializeNewPluginUserPermissions(newUser, restrictedAdmin);
        Assert.True(changed);
        Assert.True(newUser.EnableAllFolders);
        Assert.True(newUser.Permissions.Find(p => p.Kind == "EnableMediaPlayback")!.Value);
        Assert.False(newUser.Permissions.Find(p => p.Kind == "EnableContentDownloading")!.Value);
        Assert.False(newUser.Permissions.Find(p => p.Kind == "EnableRemoteAccess")!.Value);
    }

    [Fact]
    public void IsPrimaryClaimedSsoOwner_DistinguishesPrimaryOwnerFromSecondaryHouseholdViewer()
    {
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(new byte[32] { 9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32 }),
            ApprovedGoogleAccounts = new List<string> { "owner@example.com", "viewer@example.com" },
            OidcRequireAllowlist = true,
            ApprovedOidcUsers = new List<string> { "oidc-owner@example.com", "oidc-member" },
        };

        var ownerGoogle = StreamFlixSessionService.Issue(cfg, "owner@example.com", out _);
        var memberGoogle = StreamFlixSessionService.Issue(cfg, "viewer@example.com", out _);
        Assert.True(StreamFlixController.IsPrimaryClaimedSsoOwner(cfg, ownerGoogle));
        Assert.False(StreamFlixController.IsPrimaryClaimedSsoOwner(cfg, memberGoogle));

        var ownerOidc = new StreamFlixSessionService.SessionInfo("oidc-owner@example.com", DateTimeOffset.UtcNow.AddDays(1), StreamFlixSessionService.AuthKindOidc, JellyfinUserId: "sub-1", Username: "owner_u");
        var memberOidc = new StreamFlixSessionService.SessionInfo(string.Empty, DateTimeOffset.UtcNow.AddDays(1), StreamFlixSessionService.AuthKindOidc, JellyfinUserId: "sub-2", Username: "oidc-member");
        Assert.True(StreamFlixController.IsPrimaryClaimedSsoOwner(cfg, ownerOidc));
        Assert.False(StreamFlixController.IsPrimaryClaimedSsoOwner(cfg, memberOidc));

        // Open OIDC (no allowlist) must never auto-claim primary owner admin status
        cfg.OidcRequireAllowlist = false;
        Assert.False(StreamFlixController.IsPrimaryClaimedSsoOwner(cfg, ownerOidc));
    }

    [Fact]
    public void RemoteStandardJellyfinLogin_AutoProvisionsScopedProfileAndEnforcesRemoteAccessFlag()
    {
        var cfg = new PluginConfiguration
        {
            AllowStandardJellyfinLogin = true,
            Profiles = new List<StreamFlixProfileConfig>
            {
                new()
                {
                    Id = "streamflix_owner",
                    Name = "Owner",
                    JellyfinUserId = Guid.NewGuid().ToString("N"),
                    JellyfinUsername = "admin",
                },
            },
        };

        // 1. Remote user with EnableRemoteAccess = true (default) is allowed and auto-provisions a Jellyfin-locked profile (#22)
        var remoteAllowedUser = new FakeUserEntity();
        remoteAllowedUser.Permissions.Add(new FakePerm { Kind = "EnableRemoteAccess", Value = true });
        Assert.True(StreamFlixStartupTask.HasRemoteAccessCompat(remoteAllowedUser));
        Assert.True(StreamFlixController.IsJellyfinUserAllowedStandardLogin(remoteAllowedUser, isLocalLan: false));

        var remoteUid = Guid.NewGuid();
        var (autoProf, changed1) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(cfg, remoteUid, "RemoteFriend", isAdminUser: false);
        Assert.True(changed1);
        Assert.Equal(remoteUid.ToString("N"), autoProf.JellyfinUserId);
        Assert.Equal("RemoteFriend", autoProf.JellyfinUsername);
        Assert.False(autoProf.IsPluginCreatedJellyfinUser);
        Assert.True(autoProf.AutoProvisionedFromJellyfinLogin);
        Assert.Equal("jellyfin", autoProf.AccountLockKind);
        Assert.Equal("RemoteFriend", autoProf.GoogleAccountEmail);

        // Second login by same user reuses existing profile without creating duplicates
        var (reusedProf, changed2) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(cfg, remoteUid, "RemoteFriend", isAdminUser: false);
        Assert.False(changed2);
        Assert.Same(autoProf, reusedProf);
        Assert.Equal(2, cfg.Profiles.Count);

        // Name collision with Owner appends (Jellyfin) cleanly without stealing streamflix_owner
        var secondUid = Guid.NewGuid();
        var (collisionProf, changed3) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(cfg, secondUid, "Owner", isAdminUser: false);
        Assert.True(changed3);
        Assert.Equal("Owner (Jellyfin)", collisionProf.Name);

        // Unlinked household profile locked to Google/OIDC or another Jellyfin username must NOT be hijacked by a matching Jellyfin username
        var ssoLockedProf = new StreamFlixProfileConfig
        {
            Id = "streamflix_alex_sso",
            Name = "Alex",
            AccountLockKind = "google",
            GoogleAccountEmail = "alex@example.com",
        };
        cfg.Profiles.Add(ssoLockedProf);
        var alexJfUid = Guid.NewGuid();
        var (alexJfProf, changedAlex) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(cfg, alexJfUid, "Alex", isAdminUser: false);
        Assert.True(changedAlex);
        Assert.NotSame(ssoLockedProf, alexJfProf);
        Assert.Null(ssoLockedProf.JellyfinUserId);
        Assert.Equal("Alex (Jellyfin)", alexJfProf.Name);
        Assert.Equal("jellyfin", alexJfProf.AccountLockKind);
        Assert.Equal("Alex", alexJfProf.GoogleAccountEmail);

        // Unlinked profile explicitly pre-locked to the same Jellyfin username links cleanly
        var preLockedJfProf = new StreamFlixProfileConfig
        {
            Id = "streamflix_sam_jf",
            Name = "Sam",
            AccountLockKind = "jellyfin",
            GoogleAccountEmail = "Sam",
        };
        cfg.Profiles.Add(preLockedJfProf);
        var samJfUid = Guid.NewGuid();
        var (linkedSamProf, changedSam) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(cfg, samJfUid, "sam", isAdminUser: false);
        Assert.True(changedSam);
        Assert.Same(preLockedJfProf, linkedSamProf);
        Assert.Equal(samJfUid.ToString("N"), preLockedJfProf.JellyfinUserId);

        // 2. Remote user with EnableRemoteAccess = false is blocked on WAN, allowed on LAN
        var remoteBlockedUser = new FakeUserEntity();
        remoteBlockedUser.Permissions.Add(new FakePerm { Kind = "EnableRemoteAccess", Value = false });
        Assert.False(StreamFlixStartupTask.HasRemoteAccessCompat(remoteBlockedUser));
        Assert.False(StreamFlixController.IsJellyfinUserAllowedStandardLogin(remoteBlockedUser, isLocalLan: false));
        Assert.True(StreamFlixController.IsJellyfinUserAllowedStandardLogin(remoteBlockedUser, isLocalLan: true));

        // 3. Disabled user is blocked everywhere
        var disabledUser = new FakeUserEntity();
        disabledUser.Permissions.Add(new FakePerm { Kind = "IsDisabled", Value = true });
        Assert.False(StreamFlixController.IsJellyfinUserAllowedStandardLogin(disabledUser, isLocalLan: true));
        Assert.False(StreamFlixController.IsJellyfinUserAllowedStandardLogin(disabledUser, isLocalLan: false));
    }

    [Fact]
    public void BedtimeLock_IsProfileInBedtimeWindowLocalNow_HandlesOvernightAndDaytimeSpans()
    {
        var kidsOvernight = new StreamFlixProfileConfig
        {
            Id = "kids_1",
            IsKids = true,
            BedtimeStart = "20:30",
            BedtimeEnd = "06:30",
        };

        Assert.True(StreamFlixController.IsProfileInBedtimeWindowLocalNow(kidsOvernight, new DateTime(2026, 12, 1, 21, 15, 0)));
        Assert.True(StreamFlixController.IsProfileInBedtimeWindowLocalNow(kidsOvernight, new DateTime(2026, 12, 2, 5, 45, 0)));
        Assert.False(StreamFlixController.IsProfileInBedtimeWindowLocalNow(kidsOvernight, new DateTime(2026, 12, 1, 15, 0, 0)));

        // Adult profile with leftover bedtime strings must never lock
        var adultProf = new StreamFlixProfileConfig
        {
            Id = "adult_1",
            IsKids = false,
            BedtimeStart = "20:30",
            BedtimeEnd = "06:30",
        };
        Assert.False(StreamFlixController.IsProfileInBedtimeWindowLocalNow(adultProf, new DateTime(2026, 12, 1, 22, 0, 0)));
    }

    [Fact]
    public void AvatarValidator_AcceptsBinaryImagesAndRejectsSvgAndOversizedPayloads()
    {
        var validPng = new byte[32];
        validPng[0] = 0x89; validPng[1] = 0x50; validPng[2] = 0x4E; validPng[3] = 0x47;
        validPng[4] = 0x0D; validPng[5] = 0x0A; validPng[6] = 0x1A; validPng[7] = 0x0A;
        Assert.True(Plugin.TryValidateAvatarImageBytes(validPng, out var pngMime, out var pngExt));
        Assert.Equal("image/png", pngMime);
        Assert.Equal("png", pngExt);

        var validJpeg = new byte[32];
        validJpeg[0] = 0xFF; validJpeg[1] = 0xD8; validJpeg[2] = 0xFF;
        Assert.True(Plugin.TryValidateAvatarImageBytes(validJpeg, out var jpgMime, out var jpgExt));
        Assert.Equal("image/jpeg", jpgMime);
        Assert.Equal("jpg", jpgExt);

        var validWebp = new byte[32];
        System.Text.Encoding.ASCII.GetBytes("RIFF").CopyTo(validWebp, 0);
        System.Text.Encoding.ASCII.GetBytes("WEBP").CopyTo(validWebp, 8);
        Assert.True(Plugin.TryValidateAvatarImageBytes(validWebp, out var webpMime, out var webpExt));
        Assert.Equal("image/webp", webpMime);
        Assert.Equal("webp", webpExt);

        // SVG XSS payload must be strictly rejected
        var svgXss = System.Text.Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"alert(1)\"></svg>");
        Assert.False(Plugin.TryValidateAvatarImageBytes(svgXss, out _, out _));

        // Oversized (> 256 KB) payload must be rejected
        var oversized = new byte[270_000];
        oversized[0] = 0xFF; oversized[1] = 0xD8; oversized[2] = 0xFF;
        Assert.False(Plugin.TryValidateAvatarImageBytes(oversized, out _, out _));
    }

    [Fact]
    public void ProfileIdValidator_AndEmbeddedConfigPageAssembler_AreValid()
    {
        Assert.True(Plugin.IsSafeProfileId("streamflix_0123456789abcdef"));
        Assert.True(Plugin.IsSafeProfileId("owner-1"));
        Assert.False(Plugin.IsSafeProfileId("../etc/passwd"));
        Assert.False(Plugin.IsSafeProfileId("bad/id"));
        Assert.False(Plugin.IsSafeProfileId("bad id"));
        Assert.False(Plugin.IsSafeProfileId(string.Empty));

        var assembledCfg = Plugin.GetEmbeddedConfigPageBundle().Text;
        Assert.False(string.IsNullOrWhiteSpace(assembledCfg));
        Assert.DoesNotContain("/*__STREAMFLIX_CONFIG_CSS__*/", assembledCfg, StringComparison.Ordinal);
        Assert.DoesNotContain("/*__STREAMFLIX_CONFIG_JS__*/", assembledCfg, StringComparison.Ordinal);
        Assert.Contains("id=\"StreamFlixConfigPage\"", assembledCfg, StringComparison.Ordinal);
        Assert.Contains("buildAdminPayloadFromForm", assembledCfg, StringComparison.Ordinal);
    }

    [Fact]
    public void IsItemInAllowedLibraries_FailsClosedWhenCollectionFoldersUnavailable()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var userType = typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.IsItemInAllowedLibraries))!.GetParameters()[1].ParameterType;
        var user = Activator.CreateInstance(userType, "kid", "provider", "reset")!;
        var item = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        var allowedLib = Guid.NewGuid();
        var allowed = new[] { allowedLib.ToString("N") };

        bool Check(IReadOnlyList<string>? ids) =>
            (bool)typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.IsItemInAllowedLibraries))!
                .Invoke(null, new object?[] { libraryManager, user, item, ids })!;

        // No profile restriction: always allowed
        Assert.True(Check(null));

        // Collection-folder lookup throws: fail closed instead of allowing any item
        proxy.Handler = (m, _) => m.Name == "GetCollectionFolders" ? throw new InvalidOperationException("boom") : null;
        Assert.False(Check(allowed));

        // Item resolves into an allowed / a different library
        proxy.Handler = (m, _) => m.Name == "GetCollectionFolders"
            ? new List<MediaBrowser.Controller.Entities.Folder> { new MediaBrowser.Controller.Entities.CollectionFolder { Id = allowedLib } }
            : null;
        Assert.True(Check(allowed));
        Assert.False(Check(new[] { Guid.NewGuid().ToString("N") }));
    }

    [Fact]
    public void UserHasEmptyPasswordCompat_DetectsNullEmptyWhitespaceAndPopulatedHashes()
    {
        Assert.False(StreamFlixStartupTask.UserHasEmptyPasswordCompat(null));
        Assert.False(StreamFlixStartupTask.UserHasEmptyPasswordCompat(new object()));

        var uNull = new Jellyfin.Database.Implementations.Entities.User("alice", "provider", "reset") { Password = null };
        var uEmpty = new Jellyfin.Database.Implementations.Entities.User("bob", "provider", "reset") { Password = string.Empty };
        var uSpace = new Jellyfin.Database.Implementations.Entities.User("carol", "provider", "reset") { Password = "   " };
        var uHashed = new Jellyfin.Database.Implementations.Entities.User("dave", "provider", "reset") { Password = "$PBKDF2-SHA512$iterations=210000$salt$hash" };

        Assert.True(StreamFlixStartupTask.UserHasEmptyPasswordCompat(uNull));
        Assert.True(StreamFlixStartupTask.UserHasEmptyPasswordCompat(uEmpty));
        Assert.True(StreamFlixStartupTask.UserHasEmptyPasswordCompat(uSpace));
        Assert.False(StreamFlixStartupTask.UserHasEmptyPasswordCompat(uHashed));
    }

    [Fact]
    public void FormatEmptyPasswordProfileLabel_FormatsMatchingAndDistinctNamesCleanly()
    {
        var id = Guid.NewGuid();
        Assert.Equal("Maya (maya_jf)", StreamFlixStartupTask.FormatEmptyPasswordProfileLabel(new StreamFlixStartupTask.EmptyPasswordProfileInfo("p1", "Maya", id, "maya_jf")));
        Assert.Equal("Kids", StreamFlixStartupTask.FormatEmptyPasswordProfileLabel(new StreamFlixStartupTask.EmptyPasswordProfileInfo("p2", "Kids", id, "kids")));
        Assert.Equal("Alex", StreamFlixStartupTask.FormatEmptyPasswordProfileLabel(new StreamFlixStartupTask.EmptyPasswordProfileInfo("p3", "Alex", id, string.Empty)));
    }

    [Fact]
    public async System.Threading.Tasks.Task RandomizeEmptyLinkedUserPasswords_TargetsOnlyPasswordlessLinkedNonAdminUsers()
    {
        var adminUser = new Jellyfin.Database.Implementations.Entities.User("owner_admin", "provider", "reset") { Password = null };
        adminUser.Permissions.Add(new Jellyfin.Database.Implementations.Entities.Permission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, true));

        var existingPwdUser = new Jellyfin.Database.Implementations.Entities.User("has_pwd", "provider", "reset") { Password = "$PBKDF2-SHA512$existing" };
        var unlinkedEmptyUser = new Jellyfin.Database.Implementations.Entities.User("unlinked_empty", "provider", "reset") { Password = null };
        var legacyEmptyA = new Jellyfin.Database.Implementations.Entities.User("partner_jf", "provider", "reset") { Password = null };
        var legacyEmptyB = new Jellyfin.Database.Implementations.Entities.User("kids_jf", "provider", "reset") { Password = string.Empty };
        var secondaryAdmin = new Jellyfin.Database.Implementations.Entities.User("co_admin", "provider", "reset") { Password = null };
        secondaryAdmin.Permissions.Add(new Jellyfin.Database.Implementations.Entities.Permission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, true));
        var noopEmptyUser = new Jellyfin.Database.Implementations.Entities.User("noop_jf", "provider", "reset") { Password = null };
        var throwingEmptyUser = new Jellyfin.Database.Implementations.Entities.User("throws_jf", "provider", "reset") { Password = string.Empty };

        var allUsers = new[] { adminUser, existingPwdUser, unlinkedEmptyUser, legacyEmptyA, legacyEmptyB, secondaryAdmin, noopEmptyUser, throwingEmptyUser };
        var usersById = new Dictionary<Guid, Jellyfin.Database.Implementations.Entities.User>();
        foreach (var u in allUsers)
        {
            usersById[u.Id] = u;
        }

        var passwordWrites = new List<(Guid UserId, string NewPassword)>();
        var userManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.IUserManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)userManager;
        proxy.Handler = (m, args) =>
        {
            if (m.Name == "get_Users" || m.Name == "GetUsers")
            {
                return allUsers;
            }

            if (m.Name == "GetUserById" && args is { Length: 1 } && args[0] is Guid g)
            {
                return usersById.TryGetValue(g, out var found) ? found : null;
            }

            if (m.Name == "ChangePassword" && args is { Length: 2 } && args[1] is string newPwd)
            {
                var target = args[0] as Jellyfin.Database.Implementations.Entities.User
                    ?? (args[0] is Guid targetId && usersById.TryGetValue(targetId, out var byId) ? byId : null);
                if (target == throwingEmptyUser)
                {
                    throw new InvalidOperationException("simulated ChangePassword failure");
                }

                if (target != null && target != noopEmptyUser)
                {
                    passwordWrites.Add((target.Id, newPwd));
                    target.Password = "$PBKDF2-SHA512$randomized$" + newPwd.Length;
                }

                return System.Threading.Tasks.Task.CompletedTask;
            }

            return null;
        };

        var cfg = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "p-owner", Name = "Owner", JellyfinUserId = adminUser.Id.ToString("N") },
                new() { Id = "p-pwd", Name = "Secured", JellyfinUserId = existingPwdUser.Id.ToString("N") },
                new() { Id = "p-partner", Name = "Partner", JellyfinUserId = legacyEmptyA.Id.ToString("N") },
                new() { Id = "p-kids-1", Name = "Kids", JellyfinUserId = legacyEmptyB.Id.ToString("N"), IsKids = true },
                new() { Id = "p-kids-2", Name = "Kids Alt", JellyfinUserId = legacyEmptyB.Id.ToString("N"), IsKids = true },
                new() { Id = "p-missing", Name = "Orphan", JellyfinUserId = Guid.NewGuid().ToString("N") },
                new() { Id = "p-co-admin", Name = "Co-Admin", JellyfinUserId = secondaryAdmin.Id.ToString("N") },
                new() { Id = "p-noop", Name = "Noop", JellyfinUserId = noopEmptyUser.Id.ToString("N") },
                new() { Id = "p-throws", Name = "Throws", JellyfinUserId = throwingEmptyUser.Id.ToString("N") },
            },
        };

        var detected = StreamFlixStartupTask.FindEmptyPasswordLinkedUsers(cfg, userManager);
        Assert.Equal(4, detected.Count);
        Assert.Equal(legacyEmptyA.Id, detected[0].UserId);
        Assert.Equal("Partner", detected[0].ProfileName);
        Assert.Equal(legacyEmptyB.Id, detected[1].UserId);
        Assert.Equal("Kids, Kids Alt", detected[1].ProfileName);
        Assert.Equal(noopEmptyUser.Id, detected[2].UserId);
        Assert.Equal(throwingEmptyUser.Id, detected[3].UserId);
        Assert.DoesNotContain(detected, d => d.UserId == secondaryAdmin.Id);

        var (randomized, failed) = await StreamFlixStartupTask.RandomizeEmptyLinkedUserPasswordsAsync(cfg, userManager);
        Assert.Equal(new[] { legacyEmptyA.Id, legacyEmptyB.Id }, randomized.Select(r => r.UserId));
        Assert.Equal(new[] { noopEmptyUser.Id, throwingEmptyUser.Id }, failed.Select(f => f.UserId));
        Assert.Equal(2, passwordWrites.Count);
        Assert.All(passwordWrites, w => Assert.True(w.NewPassword.Length >= 40));
        Assert.NotEqual(passwordWrites[0].NewPassword, passwordWrites[1].NewPassword);

        // Admins (primary and secondary), existing-password, and unlinked users must NEVER be modified
        Assert.Null(adminUser.Password);
        Assert.Null(secondaryAdmin.Password);
        Assert.Equal("$PBKDF2-SHA512$existing", existingPwdUser.Password);
        Assert.Null(unlinkedEmptyUser.Password);
        Assert.Null(noopEmptyUser.Password);
        Assert.Equal(string.Empty, throwingEmptyUser.Password);

        // Running again only retries the users that previously failed
        Assert.Equal(new[] { noopEmptyUser.Id, throwingEmptyUser.Id }, StreamFlixStartupTask.FindEmptyPasswordLinkedUsers(cfg, userManager).Select(d => d.UserId));
        var (secondRun, secondFailed) = await StreamFlixStartupTask.RandomizeEmptyLinkedUserPasswordsAsync(cfg, userManager);
        Assert.Empty(secondRun);
        Assert.Equal(2, secondFailed.Count);
        Assert.Equal(2, passwordWrites.Count);
    }

    [Fact]
    public void ProfileShowcaseRestrictions_CombinesAllowedLibrariesAndKidsFlagsSafely()
    {
        var (emptyLibs, emptyKids) = StreamFlixController.ComputeCombinedProfileShowcaseRestrictions(Array.Empty<StreamFlixProfileConfig>());
        Assert.Null(emptyLibs);
        Assert.False(emptyKids);

        var (singleLibs, singleKids) = StreamFlixController.ComputeCombinedProfileShowcaseRestrictions(new[]
        {
            new StreamFlixProfileConfig { Id = "p1", IsKids = false, AllowedLibraryIds = new List<string> { "lib-a" } },
        });
        Assert.Equal(new[] { "lib-a" }, singleLibs);
        Assert.False(singleKids);

        var (kidsLibs, kidsOnly) = StreamFlixController.ComputeCombinedProfileShowcaseRestrictions(new[]
        {
            new StreamFlixProfileConfig { Id = "k1", IsKids = true, AllowedLibraryIds = new List<string> { "lib-kids" } },
            new StreamFlixProfileConfig { Id = "k2", IsKids = true, AllowedLibraryIds = new List<string> { "lib-kids", "lib-family" } },
        });
        Assert.Equal(new[] { "lib-kids", "lib-family" }, kidsLibs);
        Assert.True(kidsOnly);

        var (mixedLibs, mixedKids) = StreamFlixController.ComputeCombinedProfileShowcaseRestrictions(new[]
        {
            new StreamFlixProfileConfig { Id = "k1", IsKids = true, AllowedLibraryIds = new List<string> { "lib-kids" } },
            new StreamFlixProfileConfig { Id = "a1", IsKids = false, AllowedLibraryIds = new List<string>() },
        });
        Assert.Null(mixedLibs);
        Assert.False(mixedKids);
    }

    [Fact]
    public void ShowcaseAndPopularScores_EnforceLibraryScopeKidsRatingsAndFailClosed()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var userType = typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.GetShowcaseItemsForUser))!.GetParameters()[1].ParameterType;
        var user = Activator.CreateInstance(userType, "restricted", "provider", "reset")!;
        userType.GetProperty("Id")?.SetValue(user, Guid.NewGuid());

        var allowedLib = Guid.NewGuid();
        var restrictedLib = Guid.NewGuid();
        var allowedMovie = new MediaBrowser.Controller.Entities.Movies.Movie
        {
            Id = Guid.NewGuid(),
            Name = "Family Adventure",
            OfficialRating = "PG",
            ImageInfos = new[] { new MediaBrowser.Controller.Entities.ItemImageInfo { Type = MediaBrowser.Model.Entities.ImageType.Backdrop, Path = "/tmp/a.jpg" } },
        };
        var matureAllowedMovie = new MediaBrowser.Controller.Entities.Movies.Movie
        {
            Id = Guid.NewGuid(),
            Name = "Rated R Thriller",
            OfficialRating = "R",
            ImageInfos = new[] { new MediaBrowser.Controller.Entities.ItemImageInfo { Type = MediaBrowser.Model.Entities.ImageType.Backdrop, Path = "/tmp/m.jpg" } },
        };
        var restrictedMovie = new MediaBrowser.Controller.Entities.Movies.Movie
        {
            Id = Guid.NewGuid(),
            Name = "Restricted Secret",
            OfficialRating = "PG",
            ImageInfos = new[] { new MediaBrowser.Controller.Entities.ItemImageInfo { Type = MediaBrowser.Model.Entities.ImageType.Backdrop, Path = "/tmp/r.jpg" } },
        };

        var folderByItemId = new Dictionary<Guid, MediaBrowser.Controller.Entities.CollectionFolder>
        {
            [allowedMovie.Id] = new() { Id = allowedLib },
            [matureAllowedMovie.Id] = new() { Id = allowedLib },
            [restrictedMovie.Id] = new() { Id = restrictedLib },
        };

        // Fail closed when user has zero accessible folders (GetUserRootFolder returns null)
        proxy.Handler = (m, _) => m.Name == "GetUserRootFolder"
            ? null
            : (m.Name == "GetItemList" ? new List<MediaBrowser.Controller.Entities.BaseItem> { allowedMovie, restrictedMovie } : null);

        var getShowcaseMethod = typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.GetShowcaseItemsForUser))!;
        var filterScoresMethod = typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.FilterPopularScoresForUser))!;

        var emptyShowcase = (List<JellyfinCompat.ShowcaseItemDto>)getShowcaseMethod.Invoke(
            null,
            new object?[] { libraryManager, user, new[] { allowedLib.ToString("N") }, false, null, 36 })!;
        Assert.Empty(emptyShowcase);

        var rawScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase)
        {
            [allowedMovie.Id.ToString("N")] = 9.5,
            [matureAllowedMovie.Id.ToString("N")] = 8.4,
            [restrictedMovie.Id.ToString("N")] = 10.0,
        };
        var emptyScores = (Dictionary<string, double>)filterScoresMethod.Invoke(
            null,
            new object?[] { libraryManager, user, new[] { allowedLib.ToString("N") }, rawScores, false })!;
        Assert.Empty(emptyScores);

        // Pre-resolved allowed folder excludes restrictedMovie even if GetItemList returned it, and Kids mode drops R-rated titles
        proxy.Handler = (m, args) =>
        {
            if (m.Name == "GetItemList")
            {
                return new List<MediaBrowser.Controller.Entities.BaseItem> { allowedMovie, matureAllowedMovie, restrictedMovie };
            }

            if (m.Name == "GetCollectionFolders" && args is { Length: > 0 } && args[0] is MediaBrowser.Controller.Entities.BaseItem bi && folderByItemId.TryGetValue(bi.Id, out var cf))
            {
                return new List<MediaBrowser.Controller.Entities.Folder> { cf };
            }

            return null;
        };

        var kidsDtos = JellyfinCompat.BuildShowcaseItemDtos(
            new MediaBrowser.Controller.Entities.BaseItem[] { allowedMovie, matureAllowedMovie },
            maxItems: 36,
            enforceKidsSafeRatings: true);
        Assert.Single(kidsDtos);
        Assert.Equal(allowedMovie.Id.ToString("N"), kidsDtos[0].Id);

        // Passing preResolvedFolderIds with only allowedLib exercises ancestor scoping + folder verification
        var scopedShowcase = (List<JellyfinCompat.ShowcaseItemDto>)getShowcaseMethod.Invoke(
            null,
            new object?[] { libraryManager, user, new[] { allowedLib.ToString("N") }, true, new[] { allowedLib }, 36 })!;
        Assert.DoesNotContain(scopedShowcase, x => x.Id == restrictedMovie.Id.ToString("N"));
        Assert.DoesNotContain(scopedShowcase, x => x.Id == matureAllowedMovie.Id.ToString("N"));
    }

    private sealed class FakeRootFolder : MediaBrowser.Controller.Entities.Folder
    {
        public List<MediaBrowser.Controller.Entities.BaseItem> Libraries { get; } = new();

        public override IReadOnlyList<MediaBrowser.Controller.Entities.BaseItem> GetChildren(
            Jellyfin.Database.Implementations.Entities.User user,
            bool includeLinkedChildren,
            MediaBrowser.Controller.Entities.InternalItemsQuery? query = null) => Libraries;
    }

    private sealed class StandaloneVisibleMovie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public bool StandaloneVisible { get; set; } = true;

        public bool? VisibleOverride { get; set; }

        public override bool IsVisibleStandalone(Jellyfin.Database.Implementations.Entities.User user) => StandaloneVisible;

        public override bool IsVisible(Jellyfin.Database.Implementations.Entities.User user, bool skipAllowedTagsCheck = false) =>
            VisibleOverride ?? base.IsVisible(user, skipAllowedTagsCheck);
    }

    private sealed class StandaloneVisibleBook : MediaBrowser.Controller.Entities.Book
    {
        public bool StandaloneVisible { get; set; }

        public override bool IsVisibleStandalone(Jellyfin.Database.Implementations.Entities.User user) => StandaloneVisible;
    }

    private sealed class StandaloneVisibleBoxSet : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        public bool StandaloneVisible { get; set; } = true;

        public override bool IsVisibleStandalone(Jellyfin.Database.Implementations.Entities.User user) => StandaloneVisible;

        public override bool IsVisible(Jellyfin.Database.Implementations.Entities.User user, bool skipAllowedTagsCheck = false) => StandaloneVisible;
    }

    private static MediaBrowser.Controller.Entities.Movies.Movie BackdropMovie(string name, string rating) => new StandaloneVisibleMovie
    {
        Id = Guid.NewGuid(),
        Name = name,
        OfficialRating = rating,
        ImageInfos = new[] { new MediaBrowser.Controller.Entities.ItemImageInfo { Type = MediaBrowser.Model.Entities.ImageType.Backdrop, Path = "/tmp/" + name + ".jpg" } },
    };

    [Fact]
    public void IsItemInAnyFolderSet_FailsClosedForNullEmptyThrowingOrForeignCollectionFolders()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var item = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        var allowedLib = Guid.NewGuid();
        var allowedSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { allowedLib.ToString("N") };

        void Folders(Func<object?> result) => proxy.Handler = (m, _) => m.Name == "GetCollectionFolders" ? result() : null;

        Folders(() => null);
        Assert.False(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, allowedSet));

        Folders(() => new List<MediaBrowser.Controller.Entities.Folder>());
        Assert.False(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, allowedSet));

        Folders(() => throw new InvalidOperationException("boom"));
        Assert.False(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, allowedSet));

        Folders(() => new List<MediaBrowser.Controller.Entities.Folder> { new MediaBrowser.Controller.Entities.CollectionFolder { Id = Guid.NewGuid() } });
        Assert.False(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, allowedSet));

        Folders(() => new List<MediaBrowser.Controller.Entities.Folder> { new MediaBrowser.Controller.Entities.CollectionFolder { Id = allowedLib } });
        Assert.True(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, allowedSet));
        Assert.False(JellyfinCompat.IsItemInAnyFolderSet(libraryManager, item, new HashSet<string>(StringComparer.OrdinalIgnoreCase)));
    }

    [Fact]
    public void ShowcaseAndPopularScores_FailClosedWhenCollectionFoldersUnresolvable()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var user = new Jellyfin.Database.Implementations.Entities.User("restricted", "provider", "reset");
        var allowedLib = Guid.NewGuid();
        var root = new FakeRootFolder { Id = Guid.NewGuid() };
        root.Libraries.Add(new MediaBrowser.Controller.Entities.CollectionFolder { Id = allowedLib, Name = "Family" });
        // Unrated with an explicit country code so BaseItem.IsVisible needs no static server services in tests.
        var movie = BackdropMovie("Family Adventure", string.Empty);
        movie.PreferredMetadataCountryCode = "US";
        var rawScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase) { [movie.Id.ToString("N")] = 9.5 };

        void Scenario(Func<object?> folders) => proxy.Handler = (m, _) => m.Name switch
        {
            "GetUserRootFolder" => root,
            "GetItemList" => new List<MediaBrowser.Controller.Entities.BaseItem> { movie },
            "GetCollectionFolders" => folders(),
            _ => null,
        };

        var failClosedScenarios = new Func<object?>[]
        {
            () => null,
            () => new List<MediaBrowser.Controller.Entities.Folder>(),
            () => throw new InvalidOperationException("boom"),
        };
        foreach (var folders in failClosedScenarios)
        {
            Scenario(folders);
            Assert.Empty(JellyfinCompat.GetShowcaseItemsForUser(libraryManager, user, null, false, new[] { allowedLib }, 36));
            Assert.Empty(JellyfinCompat.GetShowcaseItemsForUser(libraryManager, user, null));
            Assert.Empty(JellyfinCompat.FilterPopularScoresForUser(libraryManager, user, null, rawScores));
        }

        // Positive control: the same item resolves once its collection folder is in scope.
        Scenario(() => new List<MediaBrowser.Controller.Entities.Folder> { new MediaBrowser.Controller.Entities.CollectionFolder { Id = allowedLib } });
        Assert.Contains(JellyfinCompat.GetShowcaseItemsForUser(libraryManager, user, null), d => d.Id == movie.Id.ToString("N"));
        Assert.Equal(9.5, JellyfinCompat.FilterPopularScoresForUser(libraryManager, user, null, rawScores)[movie.Id.ToString("N")]);
    }

    [Fact]
    public void ItemVisibilityAndAccess_EnforceIsVisibleStandaloneEvenWhenItemIdsQueryMatches()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var user = new Jellyfin.Database.Implementations.Entities.User("alice", "provider", "reset");
        var allowedLib = Guid.NewGuid();
        var root = new FakeRootFolder { Id = Guid.NewGuid() };
        root.Libraries.Add(new MediaBrowser.Controller.Entities.CollectionFolder { Id = allowedLib, Name = "Movies" });

        // Book passes IsVisible(user) (no blocking rating/tags) but fails IsVisibleStandalone(user) (blocked library).
        var blockedBook = new StandaloneVisibleBook
        {
            Id = Guid.NewGuid(),
            Name = "Restricted Book",
            PreferredMetadataCountryCode = "US",
            StandaloneVisible = false,
        };
        var allowedBook = new StandaloneVisibleBook
        {
            Id = Guid.NewGuid(),
            Name = "Allowed Book",
            PreferredMetadataCountryCode = "US",
            StandaloneVisible = true,
        };

        // Simulate Jellyfin's LibraryManager.AddUserToQuery skipping folder filters when ItemIds is set.
        proxy.Handler = (m, args) => m.Name switch
        {
            "GetUserRootFolder" => root,
            "GetItemList" when args is { Length: > 0 } && args[0] is MediaBrowser.Controller.Entities.InternalItemsQuery q
                && q.ItemIds is { Length: > 0 } => q.ItemIds.Contains(blockedBook.Id)
                    ? new List<MediaBrowser.Controller.Entities.BaseItem> { blockedBook }
                    : new List<MediaBrowser.Controller.Entities.BaseItem> { allowedBook },
            _ => null,
        };

        Assert.True(blockedBook.IsVisible(user));
        Assert.False(JellyfinCompat.IsItemVisibleCompat(blockedBook, user));
        Assert.False(JellyfinCompat.IsItemAccessibleToUser(libraryManager, blockedBook, user, null));

        Assert.True(JellyfinCompat.IsItemVisibleCompat(allowedBook, user));
        Assert.True(JellyfinCompat.IsItemAccessibleToUser(libraryManager, allowedBook, user, null));
    }

    [Fact]
    public void AttemptLockout_InFlightFailureDoesNotClearActiveLockout()
    {
        var suffix = Guid.NewGuid().ToString("N");
        var loginKey = "test_login_race|" + suffix;
        var pinKey = "test_pin_race|" + suffix;
        var guestKey = "test_guest_race|" + suffix;

        for (var i = 0; i < 6; i++)
        {
            StreamFlixSessionService.RegisterLoginFailure(loginKey);
        }

        Assert.True(StreamFlixSessionService.IsLoginLockedOut(loginKey, out var loginRetry));
        Assert.True(loginRetry > TimeSpan.Zero);

        // Late-finishing parallel failures must preserve the active lockout rather than resetting LockedUntil.
        StreamFlixSessionService.RegisterLoginFailure(loginKey);
        StreamFlixSessionService.RegisterLoginFailure(loginKey);
        Assert.True(StreamFlixSessionService.IsLoginLockedOut(loginKey, out var loginRetryAfterRace));
        Assert.True(loginRetryAfterRace > TimeSpan.Zero);

        for (var i = 0; i < 5; i++)
        {
            StreamFlixSessionService.RegisterPinFailure(pinKey);
        }

        Assert.True(StreamFlixSessionService.IsPinLockedOut(pinKey, out _));
        StreamFlixSessionService.RegisterPinFailure(pinKey);
        Assert.True(StreamFlixSessionService.IsPinLockedOut(pinKey, out _));

        for (var i = 0; i < 8; i++)
        {
            StreamFlixSessionService.RegisterGuestFailure(guestKey);
        }

        Assert.True(StreamFlixSessionService.IsGuestLockedOut(guestKey, out _));
        StreamFlixSessionService.RegisterGuestFailure(guestKey);
        Assert.True(StreamFlixSessionService.IsGuestLockedOut(guestKey, out _));

        StreamFlixSessionService.ResetLoginFailures(loginKey);
        StreamFlixSessionService.ResetPinFailures(pinKey);
        StreamFlixSessionService.ResetGuestFailures(guestKey);
    }

    [Fact]
    public async Task AttemptReservation_ParallelBurstCannotExceedMaxFailuresAndCleansUpOnDisposeOrSuccess()
    {
        var suffix = Guid.NewGuid().ToString("N");
        var loginKey = "test_burst_ip|" + suffix;
        var loginTarget = "test_burst_user|" + suffix;

        using var loginGate = new ManualResetEventSlim(false);
        var loginEvaluated = 0;
        var loginTasks = Enumerable.Range(0, 40).Select(i => Task.Run(() =>
        {
            _ = i;
            loginGate.Wait();
            using var attempt = StreamFlixSessionService.TryReserveLoginAttempt(loginKey, loginTarget, out _);
            if (!attempt.Allowed)
            {
                return;
            }

            Interlocked.Increment(ref loginEvaluated);
            Thread.Sleep(15);
            attempt.RecordFailure();
        })).ToArray();

        loginGate.Set();
        await Task.WhenAll(loginTasks);

        Assert.Equal(6, loginEvaluated);
        Assert.True(StreamFlixSessionService.IsLoginLockedOut(loginKey, out _));
        Assert.True(StreamFlixSessionService.IsLoginLockedOut(loginTarget, out _));

        // Same parallel guarantee for PIN verification (limit 5 per IP + profile)
        var pinKey = "test_pin_burst|" + suffix;
        var pinProfile = "prof_" + suffix;
        using var pinGate = new ManualResetEventSlim(false);
        var pinEvaluated = 0;
        var pinTasks = Enumerable.Range(0, 30).Select(i => Task.Run(() =>
        {
            _ = i;
            pinGate.Wait();
            using var attempt = StreamFlixSessionService.TryReservePinAttempt(pinKey, pinProfile, out _);
            if (!attempt.Allowed)
            {
                return;
            }

            Interlocked.Increment(ref pinEvaluated);
            Thread.Sleep(15);
            attempt.RecordFailure();
        })).ToArray();

        pinGate.Set();
        await Task.WhenAll(pinTasks);

        Assert.Equal(5, pinEvaluated);
        Assert.True(StreamFlixSessionService.IsPinLockedOut(pinKey, out _));

        // Disposing without RecordFailure/RecordSuccess releases the in-flight slot cleanly without counting a failure.
        var releaseKey = "test_release|" + suffix;
        var releaseProfile = "prof_rel_" + suffix;
        var held = Enumerable.Range(0, 5)
            .Select(_ => StreamFlixSessionService.TryReservePinAttempt(releaseKey, releaseProfile, out TimeSpan _))
            .ToList();
        Assert.All(held, h => Assert.True(h.Allowed));
        using (var blocked = StreamFlixSessionService.TryReservePinAttempt(releaseKey, releaseProfile, out var retryWhenSaturated))
        {
            Assert.False(blocked.Allowed);
            Assert.True(retryWhenSaturated > TimeSpan.Zero);
        }

        foreach (var h in held)
        {
            h.Dispose();
        }

        Assert.False(StreamFlixSessionService.IsPinLockedOut(releaseKey, out _));
        using (var afterRelease = StreamFlixSessionService.TryReservePinAttempt(releaseKey, releaseProfile, out _))
        {
            Assert.True(afterRelease.Allowed);
            afterRelease.RecordSuccess();
        }

        // Guest Pass parallel burst capped at 8
        var guestKey = "test_guest_burst|" + suffix;
        using var guestGate = new ManualResetEventSlim(false);
        var guestEvaluated = 0;
        var guestTasks = Enumerable.Range(0, 30).Select(i => Task.Run(() =>
        {
            _ = i;
            guestGate.Wait();
            using var attempt = StreamFlixSessionService.TryReserveGuestAttempt(guestKey, out _);
            if (!attempt.Allowed)
            {
                return;
            }

            Interlocked.Increment(ref guestEvaluated);
            Thread.Sleep(10);
            attempt.RecordFailure();
        })).ToArray();

        guestGate.Set();
        await Task.WhenAll(guestTasks);

        Assert.Equal(8, guestEvaluated);
        Assert.True(StreamFlixSessionService.IsGuestLockedOut(guestKey, out _));

        StreamFlixSessionService.ResetLoginFailures(loginKey);
        StreamFlixSessionService.ResetLoginFailures(loginTarget);
        StreamFlixSessionService.ResetPinFailures(pinKey);
        StreamFlixSessionService.ResetPinTargetFailures(pinProfile);
        StreamFlixSessionService.ResetGuestFailures(guestKey);
    }

    [Fact]
    public void NonAdminWithZeroAccessibleFolders_FailsClosedWithoutProfileRestrictions()
    {
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        var userDataManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.IUserDataManager, FakeLibraryManagerProxy>();
        var proxy = (FakeLibraryManagerProxy)(object)libraryManager;
        var user = new Jellyfin.Database.Implementations.Entities.User("nofolders", "provider", "reset");
        var movie = BackdropMovie("Server Wide", "PG");
        var scores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase) { [movie.Id.ToString("N")] = 5 };

        // Unscoped queries would return the movie; zero accessible folders must never fall back to them.
        proxy.Handler = (m, _) => m.Name == "GetItemList" ? new List<MediaBrowser.Controller.Entities.BaseItem> { movie } : null;

        Assert.False(JellyfinCompat.IsItemAccessibleToUser(libraryManager, movie, user, null));
        Assert.Empty(JellyfinCompat.GetTop10ItemsForClientApi(libraryManager, userDataManager, user, "srv", null, scores, "most_played", "all", 10, false));
        Assert.Empty(JellyfinCompat.GetHeroItemsForClientApi(libraryManager, userDataManager, user, "srv", null, null, scores, "recent", "all", 8, false));

        var hub = JellyfinCompat.BuildHubBootstrap(libraryManager, userDataManager, user, "srv", null, null, scores);
        Assert.Empty((System.Collections.IEnumerable)hub.GetType().GetProperty("allMovies")!.GetValue(hub)!);
        Assert.Empty((Dictionary<string, double>)hub.GetType().GetProperty("popularScores")!.GetValue(hub)!);
    }

    [Fact]
    public void ProfileShowcaseRestrictions_UnionsRestrictedProfilesAndLinksByNormalizedGuid()
    {
        var (libs, kids) = StreamFlixController.ComputeCombinedProfileShowcaseRestrictions(new[]
        {
            new StreamFlixProfileConfig { Id = "a", IsKids = false, AllowedLibraryIds = new List<string> { " lib-a ", "LIB-B" } },
            new StreamFlixProfileConfig { Id = "b", IsKids = false, AllowedLibraryIds = new List<string> { "lib-b", " ", "lib-c" } },
        });
        Assert.Equal(new[] { "lib-a", "LIB-B", "lib-c" }, libs);
        Assert.False(kids);

        var uid = Guid.NewGuid();
        Assert.True(StreamFlixController.IsProfileLinkedToUserId(new StreamFlixProfileConfig { JellyfinUserId = uid.ToString("N") }, uid));
        Assert.True(StreamFlixController.IsProfileLinkedToUserId(new StreamFlixProfileConfig { JellyfinUserId = uid.ToString("D").ToUpperInvariant() }, uid));
        Assert.False(StreamFlixController.IsProfileLinkedToUserId(new StreamFlixProfileConfig { JellyfinUserId = Guid.NewGuid().ToString("N") }, uid));
        Assert.False(StreamFlixController.IsProfileLinkedToUserId(new StreamFlixProfileConfig { JellyfinUserId = null }, uid));
        Assert.False(StreamFlixController.IsProfileLinkedToUserId(new StreamFlixProfileConfig { JellyfinUserId = Guid.Empty.ToString("N") }, Guid.Empty));
        Assert.False(StreamFlixController.IsProfileLinkedToUserId(null, uid));
    }

    [Fact]
    public void UnlockedPickerShowcaseProfile_ExcludesPinAccountLockAndBedtimeProfiles()
    {
        var cfg = new PluginConfiguration();
        var uid = Guid.NewGuid().ToString("N");
        var noon = new DateTime(2026, 12, 6, 12, 0, 0, DateTimeKind.Local);
        var late = new DateTime(2026, 12, 6, 22, 0, 0, DateTimeKind.Local);
        StreamFlixController.CallerContext Sso(string email) => new(
            new StreamFlixSessionService.SessionInfo(email, DateTimeOffset.UtcNow.AddHours(1), StreamFlixSessionService.AuthKindGoogle),
            IsJellyfinAuthenticated: false,
            IsAdmin: false);
        var lan = new StreamFlixController.CallerContext(Session: null, IsJellyfinAuthenticated: false, IsAdmin: false, IsLocalLan: true);
        var alice = Sso("alice@example.com");
        var bob = Sso("bob@example.com");
        bool Eligible(StreamFlixProfileConfig p, StreamFlixController.CallerContext c, DateTime now) =>
            StreamFlixController.IsUnlockedPickerShowcaseProfile(cfg, p, c, now);

        var open = new StreamFlixProfileConfig { Id = "open", JellyfinUserId = uid };
        Assert.True(Eligible(open, lan, noon));
        Assert.False(Eligible(new StreamFlixProfileConfig { Id = "unlinked" }, lan, noon));
        Assert.False(Eligible(new StreamFlixProfileConfig { Id = "pin", JellyfinUserId = uid, PinCode = "1234" }, lan, noon));

        // Account lock without a PIN: only the lock owner may sample its libraries.
        var aliceLocked = new StreamFlixProfileConfig { Id = "alice", JellyfinUserId = uid, GoogleAccountEmail = "alice@example.com", AccountLockKind = "google" };
        Assert.False(Eligible(aliceLocked, lan, noon));
        Assert.False(Eligible(aliceLocked, bob, noon));
        Assert.True(Eligible(aliceLocked, alice, noon));

        // Account lock + PIN: owning the lock never skips the PIN.
        var aliceLockedPin = new StreamFlixProfileConfig { Id = "alice-pin", JellyfinUserId = uid, GoogleAccountEmail = "alice@example.com", AccountLockKind = "google", PinCode = "1234" };
        Assert.False(Eligible(aliceLockedPin, alice, noon));

        var kidsBedtime = new StreamFlixProfileConfig { Id = "kids", JellyfinUserId = uid, IsKids = true, BedtimeStart = "20:00", BedtimeEnd = "07:00" };
        Assert.True(Eligible(kidsBedtime, lan, noon));
        Assert.False(Eligible(kidsBedtime, lan, late));
    }

    [Fact]
    public void KidsSafeItemAndParentalSignature_CoverEpisodesAndParentalSettings()
    {
        Assert.True(JellyfinCompat.IsKidsSafeItem(BackdropMovie("Cartoon", "G")));
        Assert.False(JellyfinCompat.IsKidsSafeItem(BackdropMovie("Thriller", "R")));
        Assert.True(JellyfinCompat.IsKidsSafeItem(new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid() }));
        Assert.False(JellyfinCompat.IsKidsSafeItem(new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), OfficialRating = "TV-MA" }));

        var user = new Jellyfin.Database.Implementations.Entities.User("sig", "provider", "reset");
        var baseline = JellyfinCompat.BuildParentalControlSignature(user);
        Assert.Equal(baseline, JellyfinCompat.BuildParentalControlSignature(user));

        Assert.True(StreamFlixStartupTask.TrySetMaxParentalAge(user, 7));
        var withAge = JellyfinCompat.BuildParentalControlSignature(user);
        Assert.NotEqual(baseline, withAge);

        user.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.BlockedTags, new[] { "gore" });
        Assert.NotEqual(withAge, JellyfinCompat.BuildParentalControlSignature(user));
    }

    [Fact]
    public void FindProfileLinkedToUserId_MatchesHyphenatedAndCompactGuids()
    {
        var uidA = Guid.NewGuid();
        var uidB = Guid.NewGuid();
        var cfg = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "hyphenated", Name = "Kids", IsKids = true, JellyfinUserId = uidA.ToString("D").ToUpperInvariant() },
                new() { Id = "compact", Name = "Member", JellyfinUserId = uidB.ToString("N") },
            },
        };

        Assert.Equal("hyphenated", StreamFlixController.FindProfileLinkedToUserId(cfg, uidA)?.Id);
        Assert.Equal("compact", StreamFlixController.FindProfileLinkedToUserId(cfg, uidB)?.Id);
        Assert.Null(StreamFlixController.FindProfileLinkedToUserId(cfg, Guid.NewGuid()));
        Assert.Null(StreamFlixController.FindProfileLinkedToUserId(cfg, Guid.Empty));
        Assert.Null(StreamFlixController.FindProfileLinkedToUserId(null, uidA));
    }

    [Fact]
    public void ProfileLinkScope_OnlyExposedToAuthorizedCallers()
    {
        Assert.False(StreamFlixController.ShouldExposeProfileLinkScope(false, true, false, false));
        Assert.False(StreamFlixController.ShouldExposeProfileLinkScope(true, false, false, false));
        Assert.True(StreamFlixController.ShouldExposeProfileLinkScope(true, true, false, false));
        Assert.True(StreamFlixController.ShouldExposeProfileLinkScope(false, false, true, false));
        Assert.True(StreamFlixController.ShouldExposeProfileLinkScope(false, false, false, true));
    }

    [Fact]
    public void IsUserLinkedToOtherProfile_MatchesHyphenatedGuids()
    {
        var uid = Guid.NewGuid();
        var self = new StreamFlixProfileConfig { Id = "self", Name = "Self", JellyfinUserId = uid.ToString("N") };
        var other = new StreamFlixProfileConfig { Id = "other", Name = "Other", JellyfinUserId = uid.ToString("D") };
        var cfg = new PluginConfiguration { Profiles = new List<StreamFlixProfileConfig> { self, other } };

        Assert.True(StreamFlixStartupTask.IsUserLinkedToOtherProfile(cfg, self, uid));
        cfg.Profiles.Remove(other);
        Assert.False(StreamFlixStartupTask.IsUserLinkedToOtherProfile(cfg, self, uid));
    }

    [Fact]
    public void DelegatedGuestPassManager_BlocksLockedExternalAndBroaderLibraryProfiles()
    {
        var unrestrictedCaller = new StreamFlixProfileConfig { Id = "mgr1", Name = "Adult" };
        var restrictedCaller = new StreamFlixProfileConfig { Id = "mgr2", Name = "Scoped", AllowedLibraryIds = new List<string> { "lib-a" } };

        var autoGuest = new StreamFlixProfileConfig { Id = "g1", Name = "Guest", HideFromHouseholdPicker = true, IsPluginCreatedJellyfinUser = true };
        var pinLocked = new StreamFlixProfileConfig { Id = "p1", Name = "Protected", PinCode = "1234" };
        var ssoLocked = new StreamFlixProfileConfig { Id = "p2", Name = "EmailLocked", GoogleAccountEmail = "alice@example.com" };
        var externalUser = new StreamFlixProfileConfig { Id = "p3", Name = "Bob", HideFromHouseholdPicker = true };
        var ownerProf = new StreamFlixProfileConfig { Id = "streamflix_owner", Name = "Owner" };
        var unlockedSubset = new StreamFlixProfileConfig { Id = "p4", Name = "Shared", AllowedLibraryIds = new List<string> { "lib-a" } };
        var unlockedBroader = new StreamFlixProfileConfig { Id = "p5", Name = "Broad", AllowedLibraryIds = new List<string> { "lib-a", "lib-b" } };

        Assert.True(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, autoGuest, targetIsAdmin: false));
        Assert.True(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, unlockedSubset, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, pinLocked, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, ssoLocked, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, externalUser, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, ownerProf, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(unrestrictedCaller, unlockedSubset, targetIsAdmin: true));

        // Library-restricted manager cannot mint passes for unrestricted or broader-library profiles
        Assert.True(StreamFlixController.CanDelegatedManagerTargetProfile(restrictedCaller, unlockedSubset, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(restrictedCaller, unlockedBroader, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(restrictedCaller, autoGuest, targetIsAdmin: false));
    }

    [Fact]
    public void DelegatedGuestPassManager_LockedGuestProfilesAndMissingManagerFailClosed()
    {
        var manager = new StreamFlixProfileConfig { Id = "mgr1", Name = "Adult" };
        var pinGuest = new StreamFlixProfileConfig { Id = "g1", Name = "Guest", HideFromHouseholdPicker = true, IsPluginCreatedJellyfinUser = true, PinCode = "1234" };
        var ssoGuest = new StreamFlixProfileConfig { Id = "g2", Name = "Guest", JellyfinUsername = "Guest", HideFromHouseholdPicker = true, GoogleAccountEmail = "guest@example.com" };
        var unlocked = new StreamFlixProfileConfig { Id = "p1", Name = "Shared" };

        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(manager, pinGuest, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(manager, ssoGuest, targetIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerTargetProfile(null, unlocked, targetIsAdmin: false));
        Assert.True(StreamFlixController.CanDelegatedManagerTargetProfile(manager, unlocked, targetIsAdmin: false));
    }

    [Fact]
    public void DelegatedGuestPassManager_AutoGuestRequiresUnrestrictedScopeAndTargetableGuest()
    {
        var unrestricted = new StreamFlixProfileConfig { Id = "mgr1", Name = "Adult", AllowedLibraryIds = new List<string> { " " } };
        var restricted = new StreamFlixProfileConfig { Id = "mgr2", Name = "Scoped", AllowedLibraryIds = new List<string> { "lib-a" } };
        var openGuest = new StreamFlixProfileConfig { Id = "g1", Name = "Guest", HideFromHouseholdPicker = true, IsPluginCreatedJellyfinUser = true };
        var pinGuest = new StreamFlixProfileConfig { Id = "g2", Name = "Guest", HideFromHouseholdPicker = true, IsPluginCreatedJellyfinUser = true, PinCode = "1234" };

        Assert.True(StreamFlixController.CanDelegatedManagerUseAutoGuest(unrestricted, null, reusableGuestIsAdmin: false));
        Assert.True(StreamFlixController.CanDelegatedManagerUseAutoGuest(unrestricted, openGuest, reusableGuestIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerUseAutoGuest(unrestricted, pinGuest, reusableGuestIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerUseAutoGuest(unrestricted, openGuest, reusableGuestIsAdmin: true));
        Assert.False(StreamFlixController.CanDelegatedManagerUseAutoGuest(restricted, null, reusableGuestIsAdmin: false));
        Assert.False(StreamFlixController.CanDelegatedManagerUseAutoGuest(null, null, reusableGuestIsAdmin: false));
    }

    [Fact]
    public void ProfileGuestPassCleanup_ReplacesSharedListsCopyOnWrite()
    {
        var keep = new StreamFlixGuestPass { Id = "gp_keep", ProfileId = "other" };
        var drop = new StreamFlixGuestPass { Id = "gp_drop", ProfileId = "P1" };
        var originalPasses = new List<StreamFlixGuestPass> { keep, drop };
        var originalManagers = new List<string> { "p1", "other" };
        var cfg = new PluginConfiguration { GuestPasses = originalPasses, GuestPassManagerProfileIds = originalManagers };

        var revoked = StreamFlixController.RemoveProfileGuestPassesNoLock(cfg, "p1");
        StreamFlixController.RemoveGuestPassManagerGrantNoLock(cfg, "p1");

        Assert.Equal(new[] { "gp_drop" }, revoked);
        Assert.NotSame(originalPasses, cfg.GuestPasses);
        Assert.Equal(2, originalPasses.Count);
        Assert.Equal(new[] { keep }, cfg.GuestPasses);
        Assert.NotSame(originalManagers, cfg.GuestPassManagerProfileIds);
        Assert.Equal(2, originalManagers.Count);
        Assert.Equal(new[] { "other" }, cfg.GuestPassManagerProfileIds);
    }

    [Fact]
    public void OwnProfileScopedJellyfinCaller_CoversRawTokensOutsideLanBypass()
    {
        var userType = typeof(StreamFlixController.CallerContext).GetProperty(nameof(StreamFlixController.CallerContext.JellyfinUser))!.PropertyType;
        var user = Activator.CreateInstance(userType, "bob", "provider", "reset")!;
        var uid = Guid.NewGuid();
        userType.GetProperty("Id")?.SetValue(user, uid);
        StreamFlixController.CallerContext Raw(bool lan) =>
            (StreamFlixController.CallerContext)Activator.CreateInstance(typeof(StreamFlixController.CallerContext), null, true, false, lan, user)!;

        var lanBypassCfg = new PluginConfiguration { BypassLoginGateOnLan = true };
        var noBypassCfg = new PluginConfiguration { BypassLoginGateOnLan = false };
        Assert.True(StreamFlixController.IsOwnProfileScopedJellyfinCaller(lanBypassCfg, Raw(lan: false)));
        Assert.True(StreamFlixController.IsOwnProfileScopedJellyfinCaller(noBypassCfg, Raw(lan: true)));
        Assert.False(StreamFlixController.IsOwnProfileScopedJellyfinCaller(lanBypassCfg, Raw(lan: true)));
        Assert.Equal(uid, StreamFlixController.ResolveScopedJellyfinUserId(Raw(lan: false)));

        var sessUid = Guid.NewGuid();
        var jfSession = new StreamFlixController.CallerContext(
            new StreamFlixSessionService.SessionInfo(string.Empty, DateTimeOffset.UtcNow.AddHours(1), StreamFlixSessionService.AuthKindJellyfin, JellyfinUserId: sessUid.ToString("N")),
            IsJellyfinAuthenticated: false,
            IsAdmin: false);
        var ssoSession = new StreamFlixController.CallerContext(
            new StreamFlixSessionService.SessionInfo("a@example.com", DateTimeOffset.UtcNow.AddHours(1), StreamFlixSessionService.AuthKindGoogle),
            IsJellyfinAuthenticated: false,
            IsAdmin: false);
        Assert.True(StreamFlixController.IsOwnProfileScopedJellyfinCaller(noBypassCfg, jfSession));
        Assert.Equal(sessUid, StreamFlixController.ResolveScopedJellyfinUserId(jfSession));
        Assert.False(StreamFlixController.IsOwnProfileScopedJellyfinCaller(noBypassCfg, ssoSession));
        Assert.False(StreamFlixController.IsOwnProfileScopedJellyfinCaller(noBypassCfg, new StreamFlixController.CallerContext(null, false, false)));
    }

    [Fact]
    public void CollectionShowcase_KidsHidesUnratedBoxSetWithoutSafeChildren()
    {
        var method = typeof(JellyfinCompat).GetMethod(nameof(JellyfinCompat.GetCollectionShowcaseForClientApi))!;
        var userType = method.GetParameters()[2].ParameterType;
        var user = Activator.CreateInstance(userType, "kid", "provider", "reset")!;
        userType.GetProperty("Id")?.SetValue(user, Guid.NewGuid());
        var permsProp = userType.GetProperty("Permissions")!;
        var permType = permsProp.PropertyType.GetGenericArguments()[0];
        var kindType = permType.GetConstructors()[0].GetParameters()[0].ParameterType;
        var perms = permsProp.GetValue(user)!;
        perms.GetType().GetMethod("Add")!.Invoke(perms, new[] { Activator.CreateInstance(permType, Enum.Parse(kindType, "IsAdministrator"), true) });

        var boxSet = new StandaloneVisibleBoxSet { Id = Guid.NewGuid(), Name = "Mixed Collection", OfficialRating = string.Empty, PreferredMetadataCountryCode = "US" };
        var adultMovie = new StandaloneVisibleMovie { Id = Guid.NewGuid(), Name = "Rated R", OfficialRating = "R", PreferredMetadataCountryCode = "US", StandaloneVisible = true, VisibleOverride = true };
        var blockedKidsMovie = new StandaloneVisibleMovie { Id = Guid.NewGuid(), Name = "Blocked Family", OfficialRating = "G", PreferredMetadataCountryCode = "US", StandaloneVisible = false, VisibleOverride = true };
        var allowedKidsMovie = new StandaloneVisibleMovie { Id = Guid.NewGuid(), Name = "Allowed Family", OfficialRating = "G", PreferredMetadataCountryCode = "US", StandaloneVisible = true, VisibleOverride = true };
        var currentChildren = new List<MediaBrowser.Controller.Entities.BaseItem> { adultMovie, blockedKidsMovie };
        var libraryManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.ILibraryManager, FakeLibraryManagerProxy>();
        ((FakeLibraryManagerProxy)(object)libraryManager).Handler = (m, args) =>
        {
            if (m.Name == "GetItemById" && args is { Length: > 0 } && args[0] is Guid id && id == boxSet.Id)
            {
                return boxSet;
            }

            if (m.Name == "GetItemList" && args is { Length: > 0 } && args[0] is MediaBrowser.Controller.Entities.InternalItemsQuery q)
            {
                return q.ItemIds is { Length: > 0 }
                    ? new List<MediaBrowser.Controller.Entities.BaseItem> { boxSet }
                    : currentChildren;
            }

            return null;
        };
        var userDataManager = System.Reflection.DispatchProxy.Create<MediaBrowser.Controller.Library.IUserDataManager, FakeLibraryManagerProxy>();

        Assert.True(StreamFlixStartupTask.IsUserAdminCompat(user));
        Assert.Null(method.Invoke(null, new object?[] { libraryManager, userDataManager, user, "server", boxSet.Id, null, true }));

        // Positive control + BoxSet child library-scoping check: only the visible, Kids-safe child is returned.
        currentChildren = new List<MediaBrowser.Controller.Entities.BaseItem> { adultMovie, blockedKidsMovie, allowedKidsMovie };
        var res = method.Invoke(null, new object?[] { libraryManager, userDataManager, user, "server", boxSet.Id, null, true });
        Assert.NotNull(res);
        Assert.Equal(1, (int)res!.GetType().GetProperty("totalItems")!.GetValue(res)!);
        Assert.Equal(allowedKidsMovie.Id.ToString("N"), (string?)res.GetType().GetProperty("recommendedPlayItemId")!.GetValue(res));
    }

    [Fact]
    public void NormalizeAndFilterNavOrderIds_ValidatesDeduplicatesAndScopesLibraryGuids()
    {
        var libA = Guid.NewGuid();
        var libB = Guid.NewGuid();
        var normalized = StreamFlixController.NormalizeNavOrderIds(new[]
        {
            "all",
            "BOOKS",
            "books",
            "MUSIC",
            "photos",
            "lib:" + libA.ToString("D").ToUpperInvariant(),
            "lib:" + libA.ToString("N"),
            "lib:not-a-guid",
            "lib:" + Guid.Empty.ToString("N"),
            "movies",
            "evil_tab",
            "lib:" + libB.ToString("N"),
            "mylist",
        });

        Assert.Equal(
            new[] { "books", "music", "photos", "lib:" + libA.ToString("N"), "movies", "lib:" + libB.ToString("N"), "mylist" },
            normalized);

        var unauth = StreamFlixController.FilterNavOrderForPublicScope(normalized, allowLibraries: false);
        Assert.Equal(new[] { "books", "music", "photos", "movies", "mylist" }, unauth);

        var auth = StreamFlixController.FilterNavOrderForPublicScope(normalized, allowLibraries: true);
        Assert.Equal(normalized, auth);
    }

    [Fact]
    public void BuildEffectiveClientNavOrder_ScopesLibraryTokensAndStripsKidsOnlyTabs()
    {
        var lib = "lib:" + Guid.NewGuid().ToString("N");
        var config = new PluginConfiguration { NavOrder = new List<string> { "movies", lib, "books", "music", "photos", "livetv", "mylist" } };

        Assert.Equal(new[] { "movies", lib, "books", "music", "photos", "livetv", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(config, null, allowLibraries: true));
        Assert.Equal(new[] { "movies", "books", "music", "photos", "livetv", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(config, null, allowLibraries: false));

        var kids = new StreamFlixProfileConfig { IsKids = true };
        Assert.Equal(new[] { "movies", lib, "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(config, kids, allowLibraries: true));

        var custom = new StreamFlixProfileConfig
        {
            UiPrefsCustomized = true,
            CustomNavOrder = new List<string> { lib, "series", "music", "photos", "livetv" },
        };
        Assert.Equal(new[] { lib, "series", "music", "photos", "livetv" }, StreamFlixController.BuildEffectiveClientNavOrder(config, custom, allowLibraries: true));
        Assert.Equal(new[] { "series", "music", "photos", "livetv" }, StreamFlixController.BuildEffectiveClientNavOrder(config, custom, allowLibraries: false));

        custom.IsKids = true;
        Assert.Equal(new[] { "series" }, StreamFlixController.BuildEffectiveClientNavOrder(config, custom, allowLibraries: false));
    }
}
