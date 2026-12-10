using System;
using System.Collections.Generic;
using Jellyfin.Data;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;

public class StreamFlixCoreTests
{
    [Theory]
    [InlineData("google_required", 401, "/StreamFlix/PublicConfig", StreamFlixErrorCodes.HouseholdSignInRequired)]
    [InlineData("profile_unlinked", 409, "/StreamFlix/Profiles/Activate", StreamFlixErrorCodes.ProfileUnlinked)]
    [InlineData("pin_invalid", 403, "/StreamFlix/Profiles/VerifyPin", StreamFlixErrorCodes.PinInvalid)]
    [InlineData("admin_profile_required", 403, "/StreamFlix/Profiles/Activate", StreamFlixErrorCodes.ProfileActivationForbidden)]
    [InlineData("profile_account_mismatch", 403, "/StreamFlix/Profiles/Activate", StreamFlixErrorCodes.ProfileActivationForbidden)]
    [InlineData("profile_protection_required", 403, "/StreamFlix/Profiles/Activate", StreamFlixErrorCodes.ProfileActivationForbidden)]
    [InlineData("guest_pass_permission_required", 403, "/StreamFlix/GuestPasses", StreamFlixErrorCodes.GuestPassRestricted)]
    [InlineData("seerr_permission_denied", 403, "/StreamFlix/Seerr/Request", StreamFlixErrorCodes.SeerrForbidden)]
    [InlineData("pin_locked", 429, "/StreamFlix/Profiles/Activate", StreamFlixErrorCodes.PinLockedOut)]
    [InlineData("seerr_timeout", 504, "/StreamFlix/Seerr/Search", StreamFlixErrorCodes.SeerrTimeout)]
    [InlineData("seerr_quota_exceeded", 429, "/StreamFlix/Seerr/Request", StreamFlixErrorCodes.SeerrQuotaExceeded)]
    [InlineData("admin_required", 403, "/StreamFlix/AdminConfig", StreamFlixErrorCodes.AdminRequired)]
    [InlineData(null, 502, "/StreamFlix/Seerr/Details/movie/123", StreamFlixErrorCodes.SeerrUnreachable)]
    [InlineData(null, 500, "/StreamFlix/Hub/Bootstrap", StreamFlixErrorCodes.HubBootstrapFailed)]
    public void ErrorCodes_Resolve_ReturnsExpectedCanonicalCode(string? symbolic, int status, string path, string expected)
    {
        var actual = StreamFlixErrorCodes.Resolve(symbolic, status, path);
        Assert.Equal(expected, actual);
    }

    [Fact]
    public void SessionService_IssueAndValidate_RejectsTamperingAndVersionBump()
    {
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(new byte[32] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32 }),
            SessionLifetimeDays = 7,
            SessionVersion = 1,
            ApprovedGoogleAccounts = new List<string> { "viewer@example.com" },
        };

        var issued = StreamFlixSessionService.Issue(cfg, "viewer@example.com", out var token);
        Assert.False(string.IsNullOrWhiteSpace(token));
        Assert.True(issued.ExpiresAt > DateTimeOffset.UtcNow.AddDays(6));

        var valid = StreamFlixSessionService.Validate(cfg, token);
        Assert.NotNull(valid);
        Assert.Equal("viewer@example.com", valid!.Email);

        // Tamper signature byte
        var tampered = token.Substring(0, token.Length - 2) + (token.EndsWith("AA", StringComparison.Ordinal) ? "BB" : "AA");
        Assert.Null(StreamFlixSessionService.Validate(cfg, tampered));

        // Revoke all sessions via SessionVersion increment
        cfg.SessionVersion = 2;
        Assert.Null(StreamFlixSessionService.Validate(cfg, token));
    }

    [Fact]
    public void SessionService_ProfileAvatarToken_ScopedToProfileTagAndVersion()
    {
        var key = Convert.ToBase64String(new byte[32] { 5, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3, 2, 3, 8, 4, 6, 2, 6, 4, 3, 3, 8, 3, 2, 7, 9, 5 });
        var cfg = new PluginConfiguration { SessionSigningKey = key, SessionVersion = 3 };

        var token = StreamFlixSessionService.ComputeProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6");
        Assert.Matches("^[0-9a-f]{32}$", token);
        Assert.Equal(key, cfg.SessionSigningKey);
        Assert.True(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", token));
        Assert.True(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", token.ToUpperInvariant()));

        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-2", "a1b2c3d4e5f6", token));
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "ffffffffffff", token));
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", string.Empty, token));
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", null));
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", token.Substring(0, 31)));
        var tampered = (token[0] == '0' ? "1" : "0") + token.Substring(1);
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", tampered));
        Assert.Equal(string.Empty, StreamFlixSessionService.ComputeProfileAvatarToken(cfg, "prof-1", null));
        Assert.Equal(string.Empty, StreamFlixSessionService.ComputeProfileAvatarToken(cfg, " ", "a1b2c3d4e5f6"));

        cfg.SessionVersion = 4;
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(cfg, "prof-1", "a1b2c3d4e5f6", token));

        // Validation must never create or rotate the signing key.
        var noKey = new PluginConfiguration { SessionSigningKey = string.Empty, SessionVersion = 3 };
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(noKey, "prof-1", "a1b2c3d4e5f6", token));
        Assert.Equal(string.Empty, noKey.SessionSigningKey);
        var badKey = new PluginConfiguration { SessionSigningKey = "not-base64!", SessionVersion = 3 };
        Assert.False(StreamFlixSessionService.ValidateProfileAvatarToken(badKey, "prof-1", "a1b2c3d4e5f6", token));
        Assert.Equal("not-base64!", badKey.SessionSigningKey);
    }

    [Fact]
    public void SessionService_OidcAllowlist_NeverMatchesUnverifiedEmailShapedUsername()
    {
        var cfg = new PluginConfiguration
        {
            OidcRequireAllowlist = true,
            ApprovedOidcUsers = new List<string> { "owner@example.com", "trusted_user" },
        };

        // Unverified username shaped like an email must NOT match email allowlist entry
        Assert.False(StreamFlixSessionService.IsOidcUserApproved(cfg, email: null, username: "owner@example.com", subject: "sub-999"));

        // Verified email matches email allowlist entry
        Assert.True(StreamFlixSessionService.IsOidcUserApproved(cfg, email: "owner@example.com", username: "any", subject: "sub-1"));

        // Plain username matches non-email allowlist entry
        Assert.True(StreamFlixSessionService.IsOidcUserApproved(cfg, email: null, username: "trusted_user", subject: "sub-2"));
    }

    [Theory]
    [InlineData("20:30", "20:30")]
    [InlineData("  06:05 ", "06:05")]
    [InlineData("24:00", "")]
    [InlineData("9:30", "")]
    [InlineData("invalid", "")]
    [InlineData(null, "")]
    public void NormalizeTimeString_ValidatesStrict24HourFormat(string? raw, string expected)
    {
        Assert.Equal(expected, StreamFlixController.NormalizeTimeString(raw));
    }

    [Fact]
    public void OidcService_BuildDiscoveryUrl_NormalizesTrailingSlashAndWellKnownSuffix()
    {
        Assert.Equal(
            "https://sso.example.com/application/o/jellyfin/.well-known/openid-configuration",
            StreamFlixOidcService.BuildDiscoveryUrl("https://sso.example.com/application/o/jellyfin/"));

        Assert.Equal(
            "https://sso.example.com/.well-known/openid-configuration",
            StreamFlixOidcService.BuildDiscoveryUrl("https://sso.example.com/.well-known/openid-configuration"));
    }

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
        newUser.Permissions.Add(new FakePerm { Kind = "EnableContentDownloading", Value = false });
        newUser.Permissions.Add(new FakePerm { Kind = "EnableRemoteAccess", Value = false });

        var changed = StreamFlixStartupTask.InitializeNewPluginUserPermissions(newUser, restrictedAdmin);
        Assert.True(changed);
        Assert.True(newUser.EnableAllFolders);
        Assert.True(newUser.Permissions.Find(p => p.Kind == "EnableMediaPlayback")!.Value);
        Assert.False(newUser.Permissions.Find(p => p.Kind == "EnableContentDownloading")!.Value);
        Assert.False(newUser.Permissions.Find(p => p.Kind == "EnableRemoteAccess")!.Value);
    }

    [Theory]
    [InlineData("100.64.0.1", true, true)]
    [InlineData("100.101.202.42", true, true)]
    [InlineData("100.127.255.254", true, true)]
    [InlineData("100.101.202.42", false, false)]
    [InlineData("100.63.255.255", true, false)]
    [InlineData("100.128.0.1", true, false)]
    [InlineData("192.168.1.50", false, true)]
    [InlineData("8.8.8.8", true, false)]
    public void SessionService_IsPrivateOrLoopbackIp_HandlesTailscaleCgnatCorrectly(string ipStr, bool allowTailscale, bool expected)
    {
        var ip = System.Net.IPAddress.Parse(ipStr);
        Assert.Equal(expected, StreamFlixSessionService.IsPrivateOrLoopbackIp(ip, allowTailscale));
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
    public void LiveTvCompatibility_DefaultsToFalseAndRespectsExplicitUserPermissions()
    {
        var defaultCfg = new PluginConfiguration();
        Assert.False(defaultCfg.EnableLiveTv);

        var defaultReq = new SaveAdminConfigRequest();
        Assert.False(defaultReq.EnableLiveTv);

        var defaultProf = new StreamFlixProfileConfig();
        Assert.False(defaultProf.LiveTvPermissionInitialized);

        var allowedUser = new FakeUserEntity();
        allowedUser.Permissions.Add(new FakePerm { Kind = "EnableLiveTvAccess", Value = true });
        Assert.True(StreamFlixStartupTask.HasLiveTvAccessCompat(allowedUser));

        var deniedUser = new FakeUserEntity();
        deniedUser.Permissions.Add(new FakePerm { Kind = "EnableLiveTvAccess", Value = false });
        Assert.False(StreamFlixStartupTask.HasLiveTvAccessCompat(deniedUser));

        // Pre-existing plugin user with populated Permissions but no EnableLiveTvAccess entry yet:
        // Jellyfin's HasPermission evaluates missing permission rows as false until initialized.
        var preExistingPluginUser = new FakeUserEntity();
        preExistingPluginUser.Permissions.Add(new FakePerm { Kind = "EnableMediaPlayback", Value = true });
        Assert.False(StreamFlixStartupTask.HasLiveTvAccessCompat(preExistingPluginUser));

        // TrySetUserPermissionCompat flips an existing EnableLiveTvAccess row cleanly
        Assert.True(StreamFlixStartupTask.TrySetUserPermissionCompat(deniedUser, "EnableLiveTvAccess", true));
        Assert.True(StreamFlixStartupTask.HasLiveTvAccessCompat(deniedUser));
        Assert.False(StreamFlixStartupTask.TrySetUserPermissionCompat(deniedUser, "EnableLiveTvAccess", true));
        Assert.True(StreamFlixStartupTask.TrySetUserPermissionCompat(deniedUser, "EnableLiveTvAccess", false));
        Assert.False(StreamFlixStartupTask.HasLiveTvAccessCompat(deniedUser));
    }

    [Fact]
    public void NormalizeNavHiddenBuiltIns_PreservesLiveTvAndStripsInvalidEntries()
    {
        var normalized = StreamFlixController.NormalizeNavHiddenBuiltIns(
            new[] { "Series", " livetv ", "MOVIES", "unknown_tab", string.Empty, null, "LIVETV", "hot" });
        Assert.Equal(new[] { "series", "livetv", "movies", "hot" }, normalized);
        Assert.Empty(StreamFlixController.NormalizeNavHiddenBuiltIns(null));
    }

    [Fact]
    public void HeroTrailerPreviewAndHomeRows_DefaultEnabledAndNormalizeCleanly()
    {
        var defaultCfg = new PluginConfiguration();
        Assert.True(defaultCfg.EnableHeroTrailerPreview);
        Assert.False(defaultCfg.MigratedHeroYouTubeTrailers);
        Assert.Empty(defaultCfg.HomeRowOrder);
        Assert.Empty(defaultCfg.HomeHiddenRows);

        var defaultReq = new SaveAdminConfigRequest();
        Assert.True(defaultReq.EnableHeroTrailerPreview);

        var normalizedOrder = StreamFlixController.NormalizeHomeRowIds(
            new[] { " Movies ", "TOP10", "resume", "invalid_row", "movies", "LIVETV", string.Empty, null, "watchagain" });
        Assert.Equal(new[] { "movies", "top10", "resume", "livetv", "watchagain" }, normalizedOrder);
        Assert.Empty(StreamFlixController.NormalizeHomeRowIds(null));
    }

    [Theory]
    [InlineData("https://www.youtube.com/watch?v=zSWdZVtXT7E", "zSWdZVtXT7E")]
    [InlineData("https://m.youtube.com/watch?list=PL123&v=zSWdZVtXT7E&t=12s", "zSWdZVtXT7E")]
    [InlineData("https://youtu.be/zSWdZVtXT7E?si=abc123", "zSWdZVtXT7E")]
    [InlineData("https://www.youtube-nocookie.com/embed/zSWdZVtXT7E?autoplay=1", "zSWdZVtXT7E")]
    [InlineData("https://www.youtube.com/shorts/zSWdZVtXT7E", "zSWdZVtXT7E")]
    [InlineData("zSWdZVtXT7E", "zSWdZVtXT7E")]
    [InlineData("https://vimeo.com/123456789", null)]
    [InlineData("not-a-valid-id", null)]
    [InlineData("", null)]
    public void ExtractYouTubeVideoId_ParsesAllYouTubeFormatsStrictly(string raw, string? expected)
    {
        Assert.Equal(expected, StreamFlixController.ExtractYouTubeVideoId(raw));
    }

    [Fact]
    public void BuildYouTubeEmbedRelayHtml_IncludesError153ReferrerPolicyAndPostMessageBridge()
    {
        var html = StreamFlixController.BuildYouTubeEmbedRelayHtml("zSWdZVtXT7E", autoplay: true, mute: true, controls: false, loop: false, startSeconds: 10);
        Assert.Contains("meta name=\"referrer\" content=\"strict-origin-when-cross-origin\"", html);
        Assert.Contains("referrerpolicy=\"strict-origin-when-cross-origin\"", html);
        Assert.Contains("https://www.youtube-nocookie.com/embed/", html);
        Assert.Contains("autoplay=1&mute=1&controls=0", html);
        Assert.Contains("&start=10", html);
        Assert.Contains("streamflix-yt", html);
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
    public void ErrorEnvelope_PreservesNormalTrailerNoneLookupWithoutInjectingErrorCode()
    {
        var filter = new StreamFlixErrorEnvelopeAttribute();
        var httpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        httpContext.Request.Path = "/StreamFlix/Trailers/Resolve";
        var actionContext = new Microsoft.AspNetCore.Mvc.ActionContext(
            httpContext,
            new Microsoft.AspNetCore.Routing.RouteData(),
            new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor());

        // Normal 200 OK { ok = false, kind = "none" } when a title has no trailer must NOT be rewritten with SF-REQ-740
        var nonePayload = new { ok = false, kind = "none" };
        var okResult = new Microsoft.AspNetCore.Mvc.OkObjectResult(nonePayload);
        var okExecuting = new Microsoft.AspNetCore.Mvc.Filters.ResultExecutingContext(
            actionContext,
            new List<Microsoft.AspNetCore.Mvc.Filters.IFilterMetadata>(),
            okResult,
            controller: new object());
        filter.OnResultExecuting(okExecuting);
        Assert.Same(nonePayload, ((Microsoft.AspNetCore.Mvc.ObjectResult)okExecuting.Result).Value);

        // Real 404 { ok = false, code = "item_not_found" } still receives canonical errorCode enrichment
        var notFoundResult = new Microsoft.AspNetCore.Mvc.NotFoundObjectResult(new { ok = false, code = "item_not_found", message = "Media item was not found." });
        var errExecuting = new Microsoft.AspNetCore.Mvc.Filters.ResultExecutingContext(
            actionContext,
            new List<Microsoft.AspNetCore.Mvc.Filters.IFilterMetadata>(),
            notFoundResult,
            controller: new object());
        filter.OnResultExecuting(errExecuting);
        var enriched = Assert.IsType<Dictionary<string, object?>>(((Microsoft.AspNetCore.Mvc.ObjectResult)errExecuting.Result).Value);
        Assert.Equal(StreamFlixErrorCodes.NotFoundGeneric, enriched["errorCode"]);
        Assert.Equal(404, enriched["httpStatus"]);
    }

    [Fact]
    public void HomePreferences_OrderedViewsAndHomeSectionsRespectUserConfiguration()
    {
        var gMovies = Guid.Parse("10000000-0000-0000-0000-000000000001");
        var gShows = Guid.Parse("20000000-0000-0000-0000-000000000002");
        var gAnimeMovies = Guid.Parse("30000000-0000-0000-0000-000000000003");
        var gAnimeShows = Guid.Parse("40000000-0000-0000-0000-000000000004");
        var gUnrankedDocs = Guid.Parse("50000000-0000-0000-0000-000000000005");

        var folders = new[]
        {
            (Id: gAnimeMovies, Name: "Anime Movies"),
            (Id: gAnimeShows, Name: "Anime Shows"),
            (Id: gUnrankedDocs, Name: "Documentaries"),
            (Id: gMovies, Name: "Movies"),
            (Id: gShows, Name: "TV Shows"),
        };

        // User configured Library Order: Anime Shows -> Movies -> Anime Movies -> TV Shows (with Documentaries newly added & unranked)
        var orderedViews = new[]
        {
            gAnimeShows.ToString("D"),
            gMovies.ToString("N"),
            gAnimeMovies.ToString("N"),
            gShows.ToString("D"),
        };

        var sorted = JellyfinCompat.SortItemsByOrderedViews(
            folders,
            orderedViews,
            f => f.Id,
            f => f.Name);

        Assert.Equal(
            new[] { "Anime Shows", "Movies", "Anime Movies", "TV Shows", "Documentaries" },
            sorted.Select(f => f.Name).ToArray());

        // Empty CustomPrefs -> HasCustomSections is false so default layout applies
        var emptyParsed = JellyfinCompat.ParseHomeSectionsFromCustomPrefs(new Dictionary<string, string?>
        {
            ["chromecastVersion"] = "stable",
        });
        Assert.False(emptyParsed.HasCustomSections);
        Assert.Empty(emptyParsed.Sections);

        // Configured Home Screen Sections 1–9 (Issue #23 user configuration)
        var customParsed = JellyfinCompat.ParseHomeSectionsFromCustomPrefs(new Dictionary<string, string?>
        {
            ["homesection0"] = "librarybuttons",
            ["homesection1"] = "resume",
            ["homesection2"] = "nextup",
            ["homesection3"] = "latestmedia",
            ["homesection4"] = "resumebook",
            ["homesection5"] = "livetv",
            ["homesection6"] = "resumeaudio",
            ["homesection7"] = "none",
            ["homesection8"] = "none",
        });
        Assert.True(customParsed.HasCustomSections);
        Assert.Equal(
            new[]
            {
                "smalllibrarytiles",
                "resume",
                "nextup",
                "latestmedia",
                "resumebook",
                "livetv",
                "resumeaudio",
                "none",
                "none",
                "none",
            },
            customParsed.Sections);
    }

    [Theory]
    [InlineData("oled", "oled")]
    [InlineData("  GLASS ", "glass")]
    [InlineData("Midnight", "midnight")]
    [InlineData("netflix", "netflix")]
    [InlineData("invalid_theme", "netflix")]
    [InlineData("", "netflix")]
    [InlineData(null, "netflix")]
    public void NormalizeVisualPreset_ValidatesAndFallsBackToNetflix(string? input, string expected)
    {
        Assert.Equal(expected, StreamFlixController.NormalizeVisualPreset(input));
    }

    [Theory]
    [InlineData("compact", "compact")]
    [InlineData("  LARGE ", "large")]
    [InlineData("Standard", "standard")]
    [InlineData("huge", "standard")]
    [InlineData("", "standard")]
    [InlineData(null, "standard")]
    public void NormalizeCardDensity_ValidatesAndFallsBackToStandard(string? input, string expected)
    {
        Assert.Equal(expected, StreamFlixController.NormalizeCardDensity(input));
    }

    [Fact]
    public void PluginConfiguration_DefaultsForV099Features_AreEnabledAndStandard()
    {
        var cfg = new PluginConfiguration();
        Assert.True(cfg.EnableRichDetailBadges);
        Assert.True(cfg.EnableSkipIntro);
        Assert.Equal("netflix", cfg.VisualPreset);
        Assert.Equal("standard", cfg.CardDensity);
        Assert.False(Plugin.HasMeaningfulUserConfig(cfg));

        // Customizing any v0.9.9 setting marks configuration as meaningful for shadow backup persistence
        var presetCfg = new PluginConfiguration { VisualPreset = "oled" };
        Assert.True(Plugin.HasMeaningfulUserConfig(presetCfg));

        var densityCfg = new PluginConfiguration { CardDensity = "large" };
        Assert.True(Plugin.HasMeaningfulUserConfig(densityCfg));

        var skipDisabledCfg = new PluginConfiguration { EnableSkipIntro = false };
        Assert.True(Plugin.HasMeaningfulUserConfig(skipDisabledCfg));

        var badgesDisabledCfg = new PluginConfiguration { EnableRichDetailBadges = false };
        Assert.True(Plugin.HasMeaningfulUserConfig(badgesDisabledCfg));
    }

    [Fact]
    public void DesktopRelayFlow_LaunchInfoAndNonConsumingStatusSurvivePollClaim()
    {
        var (stateId, pollSecret) = StreamFlixOidcService.CreateDesktopRelayFlow("prof_1", "smith@example.com");

        var launchInfo = StreamFlixOidcService.TryGetPendingDesktopLaunchInfo(stateId);
        Assert.True(launchInfo.Found);
        Assert.Equal("smith@example.com", launchInfo.LoginHint);

        var initialStatus = StreamFlixOidcService.PeekDesktopRelayStatus(stateId);
        Assert.Equal("pending", initialStatus.Status);

        var handoff = new StreamFlixOidcService.OidcHandoffPayload(
            SessionToken: "secret_session_token_abc",
            ProviderName: "Google",
            Email: "smith@example.com",
            Username: string.Empty,
            Name: "Smith",
            Picture: string.Empty,
            ExpiresAt: DateTimeOffset.UtcNow.AddDays(30).ToString("O"),
            PendingProfileId: "prof_1");
        StreamFlixOidcService.StoreCompletedFlow(stateId, handoff, errorMessage: null);

        // PeekDesktopRelayStatus must report completion without consuming JMP's one-time pollSecret
        var peekBeforeClaim = StreamFlixOidcService.PeekDesktopRelayStatus(stateId);
        Assert.Equal("complete", peekBeforeClaim.Status);
        Assert.Equal("smith@example.com", peekBeforeClaim.Who);

        // JMP desktop app claims the one-time flow with pollSecret
        var claimed = StreamFlixOidcService.PollOrClaimFlow(stateId, pollSecret);
        Assert.Equal("complete", claimed.Status);
        Assert.Equal("secret_session_token_abc", claimed.Handoff?.SessionToken);

        // Even after JMP claims & removes the flow, the browser launcher tab can still observe completion to auto-close
        var peekAfterClaim = StreamFlixOidcService.PeekDesktopRelayStatus(stateId);
        Assert.Equal("complete", peekAfterClaim.Status);
        Assert.Equal("smith@example.com", peekAfterClaim.Who);
    }

    [Fact]
    public void TvPairService_BeginApproveAndOneTimePollClaim_WorksEndToEnd()
    {
        var started = StreamFlixTvPairService.BeginPair("https://cinema.example.com");
        Assert.Equal(7, started.Code.Length);
        Assert.Contains("-", started.Code);
        Assert.Contains("<svg", started.QrSvg);
        Assert.True(StreamFlixTvPairService.IsCodePending(started.Code, out var formatted));
        Assert.Equal(started.Code, formatted);

        var pendingPoll = StreamFlixTvPairService.PollPair(started.PairId, started.PollSecret);
        Assert.Equal("pending", pendingPoll.Status);

        // Wrong secret must be rejected without consuming the pending code
        var badSecretPoll = StreamFlixTvPairService.PollPair(started.PairId, "wrong_secret_value_0123456789abcdef");
        Assert.Equal("invalid", badSecretPoll.Status);
        Assert.True(StreamFlixTvPairService.IsCodePending(started.Code, out _));

        // Approve using unhyphenated lowercase code
        var rawEntered = started.Code.Replace("-", string.Empty).ToLowerInvariant();
        var approvedSession = new StreamFlixTvPairService.TvPairApprovedSession(
            SessionToken: "tv_session_tok_xyz",
            AuthKind: "google",
            ProviderName: string.Empty,
            Email: "smith@example.com",
            Username: string.Empty,
            UserId: string.Empty,
            Name: "smith@example.com",
            Picture: string.Empty,
            IsAdmin: true,
            ExpiresAt: DateTimeOffset.UtcNow.AddDays(30));
        Assert.True(StreamFlixTvPairService.ApprovePair(rawEntered, approvedSession));
        Assert.False(StreamFlixTvPairService.IsCodePending(started.Code, out _));

        // First TV poll claims the session; second poll sees expired (one-time claim)
        var completePoll = StreamFlixTvPairService.PollPair(started.PairId, started.PollSecret);
        Assert.Equal("complete", completePoll.Status);
        Assert.Equal("tv_session_tok_xyz", completePoll.Session?.SessionToken);

        var replayPoll = StreamFlixTvPairService.PollPair(started.PairId, started.PollSecret);
        Assert.Equal("expired", replayPoll.Status);
    }

    [Fact]
    public void TvPairSecurity_RejectsUntrustedOriginAndBlocksLanBypassKidsOrUnallowedDirectUsers()
    {
        // 1. Untrusted phishing clientOrigin must NEVER override server base URL in minted QR codes
        Assert.Equal(
            "https://cinema.example.com",
            StreamFlixController.ResolveTrustedTvPairBaseUrl("https://cinema.example.com", "https://evil-phishing.example"));
        Assert.Equal(
            "http://192.168.1.50:8096",
            StreamFlixController.ResolveTrustedTvPairBaseUrl("http://192.168.1.50:8096", "https://attacker.example:8443"));

        // Same-authority HTTPS upgrade behind TLS-terminating proxy without X-Forwarded-Proto is permitted
        Assert.Equal(
            "https://cinema.example.com/jellyfin",
            StreamFlixController.ResolveTrustedTvPairBaseUrl("http://cinema.example.com/jellyfin/", "https://cinema.example.com"));

        // 2. Direct Jellyfin token approval rules
        var adminUid = Guid.NewGuid();
        var pluginMemberUid = Guid.NewGuid();
        var kidsUid = Guid.NewGuid();
        var realJfUid = Guid.NewGuid();

        var cfg = new PluginConfiguration
        {
            AllowStandardJellyfinLogin = false,
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "streamflix_owner", Name = "Owner", JellyfinUserId = adminUid.ToString("N"), IsPluginCreatedJellyfinUser = false },
                new() { Id = "streamflix_member", Name = "Living Room", JellyfinUserId = pluginMemberUid.ToString("N"), IsPluginCreatedJellyfinUser = true },
                new() { Id = "streamflix_kids", Name = "Kids", IsKids = true, JellyfinUserId = kidsUid.ToString("N"), IsPluginCreatedJellyfinUser = false },
                new() { Id = "streamflix_friend", Name = "Friend", JellyfinUserId = realJfUid.ToString("N"), IsPluginCreatedJellyfinUser = false },
            },
        };

        // Active Jellyfin Administrator is allowed even when Standard Login is off
        Assert.True(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, adminUid, isUserAdmin: true, isUserDisabled: false, hasRemoteAccess: true, isLocalLan: false));

        // Disabled user or Kids profile user is strictly blocked
        Assert.False(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, adminUid, isUserAdmin: true, isUserDisabled: true, hasRemoteAccess: true, isLocalLan: true));
        Assert.False(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, kidsUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: true, isLocalLan: true));

        // Non-admin direct Jellyfin user is blocked when AllowStandardJellyfinLogin == false (prevents burning QR codes with unvalidatable tokens)
        Assert.False(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, realJfUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: true, isLocalLan: true));

        // When Standard Login is enabled, real Jellyfin accounts are allowed (subject to remote access), while LAN-bypass plugin-created profile tokens stay blocked
        cfg.AllowStandardJellyfinLogin = true;
        Assert.False(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, pluginMemberUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: true, isLocalLan: true));
        Assert.True(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, realJfUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: true, isLocalLan: false));
        Assert.False(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, realJfUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: false, isLocalLan: false));
        Assert.True(StreamFlixController.CanDirectJellyfinUserApproveTvPair(cfg, realJfUid, isUserAdmin: false, isUserDisabled: false, hasRemoteAccess: false, isLocalLan: true));

        // 3. Error code mappings for TV Pair endpoints
        Assert.Equal(StreamFlixErrorCodes.HouseholdSignInRequired, StreamFlixErrorCodes.Resolve("auth_required", 401, "/StreamFlix/Auth/TvPair/Approve"));
        Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, StreamFlixErrorCodes.Resolve("login_locked", 429, "/StreamFlix/Auth/TvPair/Begin"));
        Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, StreamFlixErrorCodes.Resolve(null, 429, "/StreamFlix/Auth/TvPair/Approve"));
        Assert.Equal(StreamFlixErrorCodes.BadRequestPayload, StreamFlixErrorCodes.Resolve("invalid_code", 400, "/StreamFlix/Auth/TvPair/Approve"));
        Assert.Equal(StreamFlixErrorCodes.NotFoundGeneric, StreamFlixErrorCodes.Resolve("code_expired", 404, "/StreamFlix/Auth/TvPair/Approve"));
    }

    [Fact]
    public void EffectiveActiveAdmin_BlocksUnactivatedHouseholdSessionWhenOwnerHasPin()
    {
        var cfg = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "streamflix_owner", Name = "Owner", PinCode = "4829" },
                new() { Id = "streamflix_kids", Name = "Kids", IsKids = true },
            },
        };

        var adminHouseholdSession = new StreamFlixSessionService.SessionInfo(
            Email: "owner@example.com",
            ExpiresAt: DateTimeOffset.UtcNow.AddDays(7),
            AuthKind: StreamFlixSessionService.AuthKindGoogle);

        var unactivatedCaller = new StreamFlixController.CallerContext(
            Session: adminHouseholdSession,
            IsJellyfinAuthenticated: false,
            IsAdmin: true);

        // Must NOT grant admin privileges before activating the PIN-protected Owner profile
        Assert.False(StreamFlixController.IsEffectiveActiveAdminForConfig(cfg, unactivatedCaller));

        // Server API key (IsJellyfinAuthenticated == true, JellyfinUser == null, IsAdmin == true) still succeeds
        var apiKeyCaller = new StreamFlixController.CallerContext(
            Session: null,
            IsJellyfinAuthenticated: true,
            IsAdmin: true);
        Assert.True(StreamFlixController.IsEffectiveActiveAdminForConfig(cfg, apiKeyCaller));

        // When the Owner profile has no PIN configured, unactivated admin household session may manage profiles
        cfg.Profiles[0].PinCode = string.Empty;
        Assert.True(StreamFlixController.IsEffectiveActiveAdminForConfig(cfg, unactivatedCaller));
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
    public void RateLimitClientKey_PrefersXffOverSpoofedCfHeaderAndEnforcesRateWindow()
    {
        var ctx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("172.18.0.2");
        ctx.Request.Headers["X-Forwarded-For"] = "198.51.100.77";
        ctx.Request.Headers["CF-Connecting-IP"] = "203.0.113.1";

        // Reverse proxies that append X-Forwarded-For without stripping CF-Connecting-IP must key on XFF's rightmost public IP
        var key1 = StreamFlixSessionService.GetRateLimitClientKey(ctx);
        ctx.Request.Headers["CF-Connecting-IP"] = "203.0.113.2";
        var key2 = StreamFlixSessionService.GetRateLimitClientKey(ctx);
        Assert.Equal("172.18.0.2|198.51.100.77", key1);
        Assert.Equal(key1, key2);

        var windowKey = "test_window|" + Guid.NewGuid().ToString("N");
        Assert.True(StreamFlixSessionService.TryConsumeRateWindow(windowKey, maxRequests: 2, TimeSpan.FromMinutes(1), out _));
        Assert.True(StreamFlixSessionService.TryConsumeRateWindow(windowKey, maxRequests: 2, TimeSpan.FromMinutes(1), out _));
        Assert.False(StreamFlixSessionService.TryConsumeRateWindow(windowKey, maxRequests: 2, TimeSpan.FromMinutes(1), out var retryAfter));
        Assert.True(retryAfter > TimeSpan.Zero);
    }

    [Fact]
    public void OidcDesktopRelay_StoreCompletedFlow_IgnoresUnknownOrAlreadyClaimedStates()
    {
        var unknownState = "deadbeefcafebabe0123456789abcdef";
        StreamFlixOidcService.StoreCompletedFlow(
            unknownState,
            new StreamFlixOidcService.OidcHandoffPayload("tok", "OIDC", "a@b.com", "a", "A", string.Empty, "2030-01-01T00:00:00Z", string.Empty),
            errorMessage: null);
        Assert.Equal("expired", StreamFlixOidcService.PeekDesktopRelayStatus(unknownState).Status);

        var (stateId, pollSecret) = StreamFlixOidcService.CreateDesktopRelayFlow(pendingProfileId: null);
        Assert.Equal("pending", StreamFlixOidcService.PeekDesktopRelayStatus(stateId).Status);

        var handoff = new StreamFlixOidcService.OidcHandoffPayload("valid_tok", "Google", "owner@example.com", "owner", "Owner", string.Empty, "2030-01-01T00:00:00Z", string.Empty);
        StreamFlixOidcService.StoreCompletedFlow(stateId, handoff, errorMessage: null);
        Assert.Equal("complete", StreamFlixOidcService.PeekDesktopRelayStatus(stateId).Status);

        // Overwrite attempt with an error after completion must be ignored
        StreamFlixOidcService.StoreCompletedFlow(stateId, handoff: null, errorMessage: "forged error");
        var claimed = StreamFlixOidcService.PollOrClaimFlow(stateId, pollSecret);
        Assert.Equal("complete", claimed.Status);
        Assert.Equal("valid_tok", claimed.Handoff?.SessionToken);
    }

    [Fact]
    public void SubpathInjection_ZeroFlashCloak_BootGuard_AndBrotliAssets_WorkEndToEnd()
    {
        Assert.Equal("/jellyfin", StreamFlixStartupFilter.ResolveSubpathPrefix("/jellyfin/", "/web/index.html", null));
        Assert.Equal("/media/jf", StreamFlixStartupFilter.ResolveSubpathPrefix(null, "/media/jf/web/index.html", null));
        Assert.Equal("/cinema", StreamFlixStartupFilter.ResolveSubpathPrefix(null, "/web/index.html", "/cinema, /other"));
        Assert.Equal(string.Empty, StreamFlixStartupFilter.ResolveSubpathPrefix(null, "/web/index.html", "../evil"));

        var rawHtml = "<!DOCTYPE html><html><head><title>Jellyfin</title></head><body><div id=\"app\"></div></body></html>";
        var injected = StreamFlixStartupFilter.InjectBundleIfNeeded(rawHtml, "/jellyfin");
        Assert.Contains("id=\"sf-boot-cloak\"", injected);
        Assert.Contains("data-sf-base=\"/jellyfin\"", injected);
        Assert.Contains("href=\"/jellyfin/StreamFlix/ClientStyles?v=", injected);
        Assert.Contains("src=\"/jellyfin/StreamFlix/BootGuard?v=", injected);
        Assert.Contains("src=\"/jellyfin/StreamFlix/ClientScript?v=", injected);

        // Idempotent when re-injected with same subpath, and cleanly replaces when subpath changes
        var reinjectedSame = StreamFlixStartupFilter.InjectBundleIfNeeded(injected, "/jellyfin");
        Assert.Equal(injected, reinjectedSame);
        var reinjectedRoot = StreamFlixStartupFilter.InjectBundleIfNeeded(injected, string.Empty);
        Assert.Contains("href=\"/StreamFlix/ClientStyles?v=", reinjectedRoot);
        Assert.DoesNotContain("/jellyfin/StreamFlix/", reinjectedRoot);

        // Pre-compressed Brotli & Gzip bundles must be smaller than raw UTF-8 bytes
        var jsBundle = Plugin.GetEmbeddedScriptBundle();
        var cssBundle = Plugin.GetEmbeddedStylesheetBundle();
        Assert.True(jsBundle.Bytes.Length > 100_000);
        Assert.True(jsBundle.BrotliBytes.Length > 0 && jsBundle.BrotliBytes.Length < jsBundle.Bytes.Length / 2);
        Assert.True(jsBundle.GzipBytes.Length > 0 && jsBundle.GzipBytes.Length < jsBundle.Bytes.Length / 2);
        Assert.True(cssBundle.BrotliBytes.Length > 0 && cssBundle.BrotliBytes.Length < cssBundle.Bytes.Length);
    }

    [Fact]
    public void ErrorCodeDocs_AndV1ProfilePrefs_HaveExternalGitHubRedirectsAndSafeDefaults()
    {
        Assert.Equal(StreamFlixErrorCodes.GitHubErrorDocsBaseUrl, StreamFlixErrorCodes.GetDocsUrl(null));
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl + "#sf-boot-001",
            StreamFlixErrorCodes.GetDocsUrl(StreamFlixErrorCodes.BootBundleBlocked));
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl + "#sf-oidc-208",
            StreamFlixErrorCodes.GetDocsUrl("sf-oidc-208"));
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl + "#sf-pin-312",
            StreamFlixErrorCodes.GetDocsUrl("pin_invalid"));
        // Reject untrusted / injected strings and fall back strictly to canonical GitHub docs base URL
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl,
            StreamFlixErrorCodes.GetDocsUrl("https://evil.example/#payload"));
        Assert.Equal(StreamFlixErrorCodes.BootBundleBlocked, StreamFlixErrorCodes.Resolve("boot_blocked", 500, "/StreamFlix/BootGuard"));
        Assert.Equal(StreamFlixErrorCodes.UiRenderFault, StreamFlixErrorCodes.Resolve("ui_render_fault", 400, "/StreamFlix/ClientScript"));

        // Regression test: non-loopback public URLs remain untouched, while loopback URLs stay valid HTTP URIs
        Assert.Equal("https://cinema.example.com", StreamFlixController.RewriteLoopbackBaseUrlToLanIp("https://cinema.example.com"));
        var rewrittenLocal = StreamFlixController.RewriteLoopbackBaseUrlToLanIp("http://localhost:8096");
        Assert.StartsWith("http://", rewrittenLocal);
        Assert.EndsWith(":8096", rewrittenLocal);

        var freshCfg = new PluginConfiguration();
        Assert.False(freshCfg.SetupWizardCompleted);
        Assert.False(Plugin.HasMeaningfulUserConfig(freshCfg));

        var wizCfg = new PluginConfiguration { SetupWizardCompleted = true };
        Assert.True(Plugin.HasMeaningfulUserConfig(wizCfg));

        var prof = new StreamFlixProfileConfig
        {
            Id = "p1",
            Name = "Viewer",
            UiPrefsCustomized = true,
            VisualPresetOverride = "oled",
            CardDensityOverride = "large",
            CustomHomeRowOrder = new List<string> { "top10", "resume", "mymedia" },
        };
        Assert.Equal(new[] { "top10", "resume", "mymedia" }, StreamFlixController.NormalizeHomeRowIds(prof.CustomHomeRowOrder));
    }

    [Fact]
    public void AuthSecurityHardening_SameOriginGuard_SessionBounds_AndSelfDestructingPollCounters_Enforced()
    {
        // 1. Same-origin / CSRF guard blocks cross-site POSTs while permitting same-origin, X-Forwarded-Host, and native schemes
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("cinema.example.com", null, null, "cross-site"));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("cinema.example.com", null, "null", null));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("cinema.example.com", null, "https://evil.example", null));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("cinema.example.com", null, "https://cinema.example.com", "same-origin"));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("127.0.0.1:8096", "cinema.example.com", "https://cinema.example.com", "same-origin"));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("192.168.1.50:8096", null, "qrc://jellyfin", null));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest("192.168.1.50:8096", null, null, null));

        // 2. Session signing enforces 256-bit key minimum and 4096-char token bound
        var weakCfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(new byte[16]), // 128-bit weak key must be auto-rotated
            ApprovedGoogleAccounts = new List<string> { "owner@example.com" },
        };
        _ = StreamFlixSessionService.Issue(weakCfg, "owner@example.com", out var validToken);
        Assert.True(Convert.FromBase64String(weakCfg.SessionSigningKey).Length >= 32);
        Assert.NotNull(StreamFlixSessionService.Validate(weakCfg, validToken));
        Assert.Null(StreamFlixSessionService.Validate(weakCfg, new string('A', 4097) + "." + new string('B', 43)));

        // 3. Pending TV QR pairing and OIDC desktop relay flows self-destruct after 5 invalid pollSecret attempts
        var pair = StreamFlixTvPairService.BeginPair("https://cinema.example.com");
        for (var i = 0; i < 5; i++)
        {
            var wrongPoll = StreamFlixTvPairService.PollPair(pair.PairId, new string('x', 36));
            Assert.Equal("invalid", wrongPoll.Status);
        }

        Assert.Equal("expired", StreamFlixTvPairService.PollPair(pair.PairId, pair.PollSecret).Status);

        var (oidcStateId, oidcPollSecret) = StreamFlixOidcService.CreateDesktopRelayFlow(pendingProfileId: null);
        for (var i = 0; i < 5; i++)
        {
            var wrongOidc = StreamFlixOidcService.PollOrClaimFlow(oidcStateId, new string('y', 36));
            Assert.Equal("invalid", wrongOidc.Status);
        }

        Assert.Equal("expired", StreamFlixOidcService.PollOrClaimFlow(oidcStateId, oidcPollSecret).Status);

        // 4. UI Size ("standard" | "large") and Multi-Language normalization
        Assert.Equal("standard", StreamFlixController.NormalizeUiScale(null));
        Assert.Equal("standard", StreamFlixController.NormalizeUiScale("compact"));
        Assert.Equal("large", StreamFlixController.NormalizeUiScale("LARGE"));
        Assert.Equal("auto", StreamFlixController.NormalizeUiLanguage(null));
        Assert.Equal("es", StreamFlixController.NormalizeUiLanguage("es-MX"));
        Assert.Equal("pt", StreamFlixController.NormalizeUiLanguage("pt_BR"));
        Assert.Equal("ja", StreamFlixController.NormalizeUiLanguage("ja-JP"));
        Assert.Equal("zh", StreamFlixController.NormalizeUiLanguage("zh-CN"));
        Assert.Equal("auto", StreamFlixController.NormalizeUiLanguage("xx-UNKNOWN"));
    }

    [Fact]
    public void HeroTrailerAudio_BecauseRow_AndYouTubeRelaySecurity_Enforced()
    {
        var defCfg = new PluginConfiguration();
        Assert.Equal(6, defCfg.HeroTrailerPreviewSeconds);
        Assert.True(defCfg.AllowHeroTrailerAudio);
        Assert.False(Plugin.HasMeaningfulUserConfig(defCfg));

        var silentHeroCfg = new PluginConfiguration { AllowHeroTrailerAudio = false };
        Assert.True(Plugin.HasMeaningfulUserConfig(silentHeroCfg));

        var customPreviewCfg = new PluginConfiguration { HeroTrailerPreviewSeconds = 10 };
        Assert.True(Plugin.HasMeaningfulUserConfig(customPreviewCfg));

        var rows = StreamFlixController.NormalizeHomeRowIds(new[] { "resume", "because", "personal", "top10", "unknown_row" });
        Assert.Equal(new[] { "resume", "because", "personal", "top10" }, rows);

        var silentRelayHtml = StreamFlixController.BuildYouTubeEmbedRelayHtml("dQw4w9WgXcQ", autoplay: true, mute: false, controls: false, loop: false, startSeconds: 10, allowAudio: false, isHero: true);
        Assert.Contains("mute=1", silentRelayHtml);
        Assert.Contains("var allowAudio = false;", silentRelayHtml);
        Assert.Contains("var isHero = true;", silentRelayHtml);
        Assert.Contains("if (isHero && fn === 'pauseVideo') return;", silentRelayHtml);
        Assert.Contains("pointer-events:none;", silentRelayHtml);
        Assert.Contains("if (ev.source !== window.parent) return;", silentRelayHtml);
    }

    [Fact]
    public void Pbkdf2PinHashing_TrustedProxyGate_SsrfGuards_SelfSignedTls_AndAtomicWrites_Enforced()
    {
        // 1. Salted PBKDF2-SHA256 PIN hashing preserves 4-8 digit length, uses unique salts, and verifies in constant time
        var hash4 = StreamFlixSessionService.HashPin("2580");
        var hash4Second = StreamFlixSessionService.HashPin("2580");
        var hash6 = StreamFlixSessionService.HashPin("918273");
        Assert.StartsWith(StreamFlixSessionService.HashedPinPrefix, hash4);
        Assert.NotEqual(hash4, hash4Second); // Unique CSPRNG salt per hash
        Assert.DoesNotContain("2580", hash4);
        Assert.True(StreamFlixSessionService.IsHashedPin(hash4));
        Assert.True(StreamFlixSessionService.IsConfiguredPin(hash4));
        Assert.Equal(4, StreamFlixSessionService.GetConfiguredPinLength(hash4));
        Assert.Equal(6, StreamFlixSessionService.GetConfiguredPinLength(hash6));
        Assert.True(StreamFlixSessionService.VerifyPin(hash4, "2580"));
        Assert.False(StreamFlixSessionService.VerifyPin(hash4, "2581"));
        Assert.False(StreamFlixSessionService.VerifyPin(hash4, "000000"));
        Assert.True(StreamFlixSessionService.ConstantTimePinEquals(hash6, "918273"));
        // Legacy unmigrated plaintext fallback remains compatible until migrated
        Assert.True(StreamFlixSessionService.VerifyPin("1234", "1234"));
        Assert.False(StreamFlixSessionService.VerifyPin("1234", "9999"));

        // 2. Trusted-proxy gate ignores spoofed X-Forwarded-For / X-Real-IP on direct public WAN connections
        var wanCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        wanCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.55");
        wanCtx.Request.Headers["X-Forwarded-For"] = "192.168.1.10";
        wanCtx.Request.Headers["X-Real-IP"] = "127.0.0.1";
        Assert.False(StreamFlixSessionService.IsTrustedReverseProxyConnection(wanCtx.Connection.RemoteIpAddress));
        Assert.False(StreamFlixSessionService.IsLocalLanRequest(wanCtx));
        Assert.Equal("203.0.113.55", StreamFlixSessionService.GetTrustedClientIp(wanCtx));
        Assert.Equal("203.0.113.55", StreamFlixSessionService.GetRateLimitClientKey(wanCtx));

        var proxyCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        proxyCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("172.18.0.2");
        proxyCtx.Request.Headers["X-Forwarded-For"] = "1.2.3.4, 198.51.100.77";
        Assert.True(StreamFlixSessionService.IsTrustedReverseProxyConnection(proxyCtx.Connection.RemoteIpAddress));
        Assert.Equal("198.51.100.77", StreamFlixSessionService.GetTrustedClientIp(proxyCtx));

        // 3. Socket SSRF metadata & link-local IP blocking
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("169.254.169.254")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("100.100.100.200")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("0.0.0.0")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("fe80::1")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("fd00:ec2::254")));
        Assert.False(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("192.168.1.50")));
        Assert.False(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("100.80.10.5")));

        // 4. Explicit AllowSelfSignedSeerrCerts opt-in (rejected by default; permitted only on local/LAN targets when enabled)
        Assert.False(new PluginConfiguration().AllowSelfSignedSeerrCerts);
        Assert.False(StreamFlixSeerrService.IsSelfSignedCertPermittedForTarget(
            "jellyseerr.local",
            allowSelfSignedSetting: false,
            System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors));
        Assert.True(StreamFlixSeerrService.IsSelfSignedCertPermittedForTarget(
            "jellyseerr.local",
            allowSelfSignedSetting: true,
            System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors));
        Assert.True(StreamFlixSeerrService.IsSelfSignedCertPermittedForTarget(
            "192.168.1.25",
            allowSelfSignedSetting: true,
            System.Net.Security.SslPolicyErrors.RemoteCertificateNameMismatch));
        Assert.False(StreamFlixSeerrService.IsSelfSignedCertPermittedForTarget(
            "requests.public-domain.example.com",
            allowSelfSignedSetting: true,
            System.Net.Security.SslPolicyErrors.RemoteCertificateChainErrors));

        // 5. Durable atomic write leaves zero lingering .tmp files and overwrites atomically without BOM
        var tempDir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "sf_atomic_test_" + Guid.NewGuid().ToString("N"));
        try
        {
            var targetPath = System.IO.Path.Combine(tempDir, "index.html");
            Plugin.WriteFileAtomicallyDurable(targetPath, "<html>v1</html>", restrictUnixPermissions: false);
            Plugin.WriteFileAtomicallyDurable(targetPath, "<html>v2-durable</html>", restrictUnixPermissions: true);
            Assert.Equal("<html>v2-durable</html>", System.IO.File.ReadAllText(targetPath));
            Assert.Empty(System.IO.Directory.GetFiles(tempDir, "*.tmp"));
        }
        finally
        {
            if (System.IO.Directory.Exists(tempDir))
            {
                System.IO.Directory.Delete(tempDir, recursive: true);
            }
        }

        // 6. Fail2Ban log template parity & log-injection / victim-IP framing sanitization
        Assert.Equal("Authentication request for {Name} has been denied (IP: {IP}).", StreamFlixSessionService.Fail2BanAuthDeniedLogTemplate);
        var cleanEmail = StreamFlixSessionService.SanitizeFail2BanIdentity("intruder@gmail.com");
        Assert.Equal("intruder@gmail.com", cleanEmail);
        var forgedInput = "attacker\" has been denied (IP: \"8.8.8.8\").\r\n[INF] Fake";
        var sanitizedForged = StreamFlixSessionService.SanitizeFail2BanIdentity(forgedInput);
        Assert.DoesNotContain("\"", sanitizedForged);
        Assert.DoesNotContain("(", sanitizedForged);
        Assert.DoesNotContain(")", sanitizedForged);
        Assert.DoesNotContain("\r", sanitizedForged);
        Assert.DoesNotContain("\n", sanitizedForged);

        // Verify exact match against official Jellyfin fail2ban filter regex when rendered by Serilog
        var renderedSerilogLine = $"[2026-11-30 15:45:00.000 +00:00] [INF] [1] Jellyfin.Plugin.StreamFlix.Controllers.StreamFlixController: Authentication request for \"{cleanEmail}\" has been denied (IP: \"203.0.113.55\").";
        var officialFail2BanRegex = new System.Text.RegularExpressions.Regex(@"^.*Authentication request for .* has been denied \(IP: ""(?<addr>[^""]+)""\)\.$");
        var m = officialFail2BanRegex.Match(renderedSerilogLine);
        Assert.True(m.Success);
        Assert.Equal("203.0.113.55", m.Groups["addr"].Value);

        // 7. Nginx reverse-proxy (127.0.0.1) X-Forwarded-For / X-Real-IP extraction & loopback Fail2Ban lockout prevention
        var nginxXffCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        nginxXffCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback; // Nginx on 127.0.0.1
        nginxXffCtx.Request.Headers["X-Forwarded-For"] = "8.8.8.8, 198.51.100.99"; // Spoofed leftmost + real rightmost $remote_addr
        Assert.True(StreamFlixSessionService.TryResolveFail2BanClientIp(nginxXffCtx, allowTailscaleCgnat: true, out var resolvedFromXff));
        Assert.Equal("198.51.100.99", resolvedFromXff);

        var nginxRealIpCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        nginxRealIpCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback; // Nginx on 127.0.0.1
        nginxRealIpCtx.Request.Headers["X-Real-IP"] = "198.51.100.42";
        Assert.True(StreamFlixSessionService.TryResolveFail2BanClientIp(nginxRealIpCtx, allowTailscaleCgnat: true, out var resolvedFromRealIp));
        Assert.Equal("198.51.100.42", resolvedFromRealIp);

        var directWanSpoofCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        directWanSpoofCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Parse("203.0.113.88"); // Direct WAN attacker
        directWanSpoofCtx.Request.Headers["X-Real-IP"] = "127.0.0.1";
        directWanSpoofCtx.Request.Headers["X-Forwarded-For"] = "127.0.0.1";
        Assert.True(StreamFlixSessionService.TryResolveFail2BanClientIp(directWanSpoofCtx, allowTailscaleCgnat: true, out var resolvedDirectWan));
        Assert.Equal("203.0.113.88", resolvedDirectWan);

        var bareLoopbackCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        bareLoopbackCtx.Connection.RemoteIpAddress = System.Net.IPAddress.Loopback; // 127.0.0.1 with NO forwarded headers
        Assert.False(StreamFlixSessionService.TryResolveFail2BanClientIp(bareLoopbackCtx, allowTailscaleCgnat: true, out var blockedLoopbackIp));
        Assert.Equal(string.Empty, blockedLoopbackIp);

        // 8. Issue #38: External Jellyfin user profiles default to hidden from Household "Who's watching?" picker while Owner/Household stay visible
        var extTestCfg = new PluginConfiguration();
        extTestCfg.Profiles.Add(new StreamFlixProfileConfig { Id = "streamflix_owner", Name = "Owner", HideFromHouseholdPicker = true, AutoProvisionedFromJellyfinLogin = true });
        var (extProf, extCreated) = StreamFlixController.EnsureProfileForJellyfinUserNoLock(extTestCfg, Guid.NewGuid(), "family_friend", isAdminUser: false);
        Assert.True(extCreated);
        Assert.True(extProf.AutoProvisionedFromJellyfinLogin);
        Assert.True(extProf.HideFromHouseholdPicker);
        Assert.True(StreamFlixController.IsExternalUserProfile(extProf));
        Assert.False(StreamFlixController.IsExternalUserProfile(extTestCfg.Profiles[0])); // Owner profile can never be hidden
    }

    [Fact]
    public void ClientApi_OriginAllowlist_EnforcesExactOriginAndRejectsWildcards()
    {
        var allowlist = new[] { "https://tv.example.com", "https://app.example.org:8443/", "*", "http://evil-wildcard.*" };

        Assert.True(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("https://tv.example.com", allowlist));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("HTTPS://TV.EXAMPLE.COM/", allowlist));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("https://app.example.org:8443", allowlist));

        // Wildcard '*' in config must NEVER allow arbitrary external origins
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("https://attacker.example.com", allowlist));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("http://tv.example.com", allowlist));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin(string.Empty, allowlist));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("https://tv.example.com", Array.Empty<string>()));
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
    public void ErrorCodes_WikiUrlAndClientApiCodes_AreCanonical()
    {
        Assert.Equal("https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Error-Codes", StreamFlixErrorCodes.GitHubErrorDocsBaseUrl);
        Assert.Equal("SF-PROF-308", StreamFlixErrorCodes.Resolve("profile_bedtime_locked", 403, "/StreamFlix/Api/v1/Profiles/p1/Activate"));
        Assert.Equal("SF-API-901", StreamFlixErrorCodes.Resolve("client_api_disabled", 403, "/StreamFlix/Api/v1/Capabilities"));
        Assert.Equal("SF-API-902", StreamFlixErrorCodes.Resolve("client_api_auth_required", 401, "/StreamFlix/Api/v1/Profiles"));
        Assert.Equal("SF-API-903", StreamFlixErrorCodes.Resolve("client_api_scope_disabled", 403, "/StreamFlix/Api/v1/Seerr/Search"));
        Assert.Equal("SF-API-904", StreamFlixErrorCodes.Resolve("client_api_rate_limited", 429, "/StreamFlix/Api/v1/Items/x/Segments"));
        Assert.Equal("SF-API-905", StreamFlixErrorCodes.Resolve("client_api_origin_denied", 403, "/StreamFlix/Api/v1/Capabilities"));
    }

    [Fact]
    public void ClientApi_RateLimiter_EvictionNeverFlushesActiveBlockedCallerAndReturnsRetryAfter()
    {
        StreamFlixController.ResetClientApiRateLimiterForTests();
        const string attackerBucket = "203.0.113.77:auth";

        for (var i = 0; i < 5; i++)
        {
            Assert.True(StreamFlixController.AllowClientApiRate(attackerBucket, maxPerMinute: 5, out var okRetry));
            Assert.Equal(0, okRetry);
        }

        Assert.False(StreamFlixController.AllowClientApiRate(attackerBucket, maxPerMinute: 5, out var retrySecs));
        Assert.InRange(retrySecs, 1, 61);

        // Churning 4,200 distinct bucket keys must NEVER wipe the active attacker bucket via .Clear()
        for (var k = 0; k < 4200; k++)
        {
            Assert.True(StreamFlixController.AllowClientApiRate($"198.51.100.{k % 250}:churn-{k}", maxPerMinute: 10, out _));
        }

        // Attacker bucket must STILL remain rate-limited after >4,096 keys!
        Assert.False(StreamFlixController.AllowClientApiRate(attackerBucket, maxPerMinute: 5, out var retryAfterChurn));
        Assert.InRange(retryAfterChurn, 1, 61);
        StreamFlixController.ResetClientApiRateLimiterForTests();
    }

    [Fact]
    public void UrlOriginGuard_HasSameUrlOrigin_EnforcesExactSchemeHostAndPort()
    {
        Assert.True(StreamFlixController.HasSameUrlOrigin("http://192.168.1.50:5055", "http://192.168.1.50:5055/"));
        Assert.True(StreamFlixController.HasSameUrlOrigin("https://SEERR.EXAMPLE.COM/api", "https://seerr.example.com:443/other"));

        // Different host, scheme, or port must NEVER match (prevents forwarding __KEEP__ secrets cross-host)
        Assert.False(StreamFlixController.HasSameUrlOrigin("https://seerr.example.com", "https://attacker.example.com"));
        Assert.False(StreamFlixController.HasSameUrlOrigin("https://seerr.example.com", "http://seerr.example.com"));
        Assert.False(StreamFlixController.HasSameUrlOrigin("http://192.168.1.50:5055", "http://192.168.1.50:5056"));
        Assert.False(StreamFlixController.HasSameUrlOrigin(string.Empty, "https://seerr.example.com"));
    }

    [Fact]
    public void RateLimitIp_NormalizeIpForRateLimitKey_AggregatesGlobalIpv6ToSlash64()
    {
        var ipv6A = System.Net.IPAddress.Parse("2001:db8:abcd:1234:1111:2222:3333:4444");
        var ipv6B = System.Net.IPAddress.Parse("2001:db8:abcd:1234:ffff:eeee:dddd:cccc");
        var keyA = StreamFlixSessionService.NormalizeIpForRateLimitKey(ipv6A);
        var keyB = StreamFlixSessionService.NormalizeIpForRateLimitKey(ipv6B);
        Assert.Equal("2001:db8:abcd:1234::/64", keyA);
        Assert.Equal(keyA, keyB);

        var ipv4 = System.Net.IPAddress.Parse("203.0.113.42");
        Assert.Equal("203.0.113.42", StreamFlixSessionService.NormalizeIpForRateLimitKey(ipv4));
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
    public void BrandingCssCleanup_PreservesUserCustomCssAndStripsOnlyStreamFlixBlocks()
    {
        // 1. User CSS mentioning "streamflix" in comments, selectors, or custom properties must NEVER be touched (#43)
        const string userCss = "/* streamflix tweak */\n#streamflix-cinema-hub { padding-top: 8px; }\n:root { --streamflix-red: #ff0055; }";
        var kept = Plugin.StripStreamFlixBrandingCssBlocks(userCss, out var removedUser);
        Assert.False(removedUser);
        Assert.Equal(userCss, kept);

        var userBrandingXml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<BrandingOptions>\n  <LoginDisclaimer />\n  <CustomCss>/* streamflix tweak */ body { background: #000; }</CustomCss>\n</BrandingOptions>";
        Assert.False(Plugin.TryCleanStreamFlixBrandingXml(userBrandingXml, out var unchangedXml, out _));
        Assert.Equal(userBrandingXml, unchangedXml);

        // 2. Delimited /* STREAMFLIX-BEGIN */ ... /* STREAMFLIX-END */ block is stripped while user CSS around it is preserved
        const string mixedCss = "/* my header */\n.custom-card { border-radius: 12px; }\n/* STREAMFLIX-BEGIN */\nbody.bfx-active { background: #141414; }\n/* STREAMFLIX-END */\n.custom-footer { opacity: 0.9; }";
        var mixedBrandingXml = $"<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<BrandingOptions>\n  <CustomCss>{System.Security.SecurityElement.Escape(mixedCss)}</CustomCss>\n</BrandingOptions>";
        Assert.True(Plugin.TryCleanStreamFlixBrandingXml(mixedBrandingXml, out var cleanedMixedXml, out var backupCss));
        Assert.Equal(mixedCss, backupCss);
        Assert.DoesNotContain("STREAMFLIX-BEGIN", cleanedMixedXml, StringComparison.OrdinalIgnoreCase);
        Assert.Contains(".custom-card { border-radius: 12px; }", cleanedMixedXml, StringComparison.Ordinal);
        Assert.Contains(".custom-footer { opacity: 0.9; }", cleanedMixedXml, StringComparison.Ordinal);

        // 3. Legacy pre-v0.9.2.7 standalone embedded StreamFlix stylesheet (including CRLF vs LF XML normalization)
        //    is removed while trailing user CSS is preserved (#43)
        var legacyCss = Plugin.GetEmbeddedStylesheetContent();
        var legacyWithTrailingUser = legacyCss + "\r\n/* streamflix tweak */\r\n.user-after-legacy { color: #ff0055; }";
        var legacyXml = $"<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<BrandingOptions>\n  <CustomCss>{System.Security.SecurityElement.Escape(legacyWithTrailingUser)}</CustomCss>\n</BrandingOptions>";
        Assert.True(Plugin.TryCleanStreamFlixBrandingXml(legacyXml, out var cleanedLegacyXml, out _));
        Assert.DoesNotContain("#streamflix-overlay-root", cleanedLegacyXml, StringComparison.Ordinal);
        Assert.Contains(".user-after-legacy { color: #ff0055; }", cleanedLegacyXml, StringComparison.Ordinal);

        // 4. Older pre-v0.9.2.7 legacy stylesheet (differs from current bundle) followed by user CSS removes only the legacy block
        const string oldLegacyPlusUser = "/* ===\n   STREAMFLIX v7.1\n   Inspired by Automationxperts/jellyflix\n=== */\n#streamflix-overlay-root { display: block; }\n@media (prefers-reduced-motion: reduce) {\n  #streamflix-osd-upnext { animation: none !important; }\n}\n/* streamflix tweak */\n.my-tail-css { opacity: 0.85; }";
        var oldLegacyCleaned = Plugin.StripStreamFlixBrandingCssBlocks(oldLegacyPlusUser, out var removedOldLegacy);
        Assert.True(removedOldLegacy);
        Assert.DoesNotContain("#streamflix-overlay-root", oldLegacyCleaned, StringComparison.Ordinal);
        Assert.Contains(".my-tail-css { opacity: 0.85; }", oldLegacyCleaned, StringComparison.Ordinal);

        // 5. Malformed or DTD-bearing XML is rejected safely without throwing
        const string dtdXml = "<?xml version=\"1.0\"?><!DOCTYPE foo [<!ENTITY xxe \"boom\">]><BrandingOptions><CustomCss>/* STREAMFLIX-BEGIN */a{}/* STREAMFLIX-END */</CustomCss></BrandingOptions>";
        Assert.False(Plugin.TryCleanStreamFlixBrandingXml(dtdXml, out _, out _));
    }

    private const string LegacyBundleHeader = "/* ==========================================================================\n   STREAMFLIX v7.1\n   Inspired by Automationxperts/jellyflix\n   ========================================================================== */\n";

    private const string UserTailCss = "/* my overrides */\n#streamflix-cinema-hub { padding-top: 8px; }\n.my-tail-css { opacity: 0.85; }";

    [Fact]
    public void BrandingCssCleanup_RepeatedAnchorSelectors_RemovesWholeLegacyBundleOnly()
    {
        // #43: #streamflix-osd-upnext repeats throughout the bundle; anchoring on the first hit used to leave
        // everything after it behind. The LAST occurrence (inside the final rule) must define the end.
        const string oldBundle = LegacyBundleHeader
            + "#streamflix-overlay-root { position: fixed; }\n"
            + "#streamflix-osd-upnext { right: 24px; }\n"
            + ".bfx-osd-drawer-panel { width: 420px; }\n"
            + "#streamflix-osd-upnext .bfx-upnext-title { font-weight: 700; }\n"
            + "body.bfx-tv-mode #streamflix-osd-upnext { right: 48px; }\n"
            + "#streamflix-toast-host { bottom: 24px; }\n"
            + ".bfx-tracks-card { padding: 18px; }\n"
            + "@media (prefers-reduced-motion: reduce) {\n    .bfx-osd-drawer-panel,\n    #streamflix-osd-upnext {\n        animation: none !important;\n    }\n}\n";
        var cleaned = Plugin.StripStreamFlixBrandingCssBlocks(oldBundle + UserTailCss, out var removed);
        Assert.True(removed);
        Assert.Equal(UserTailCss, cleaned);

        // CRLF-stored legacy bundle behaves identically
        var crlf = (oldBundle + UserTailCss).Replace("\n", "\r\n", StringComparison.Ordinal);
        Assert.Equal(UserTailCss, Plugin.StripStreamFlixBrandingCssBlocks(crlf, out var removedCrlf));
        Assert.True(removedCrlf);

        // Full current bundle (CRLF) followed by user CSS that also targets #streamflix-* selectors
        var currentBundle = Plugin.GetEmbeddedStylesheetContent().Replace("\r\n", "\n", StringComparison.Ordinal);
        var userWithOverrides = UserTailCss + "\n#streamflix-osd-upnext { right: 64px; }";
        var currentPlusUser = (currentBundle + "\n" + userWithOverrides).Replace("\n", "\r\n", StringComparison.Ordinal);
        Assert.Equal(userWithOverrides, Plugin.StripStreamFlixBrandingCssBlocks(currentPlusUser, out var removedCurrent));
        Assert.True(removedCurrent);
    }

    [Fact]
    public void BrandingCssCleanup_UnclosedLegacyBlock_LeavesCssUntouched()
    {
        var unclosed = LegacyBundleHeader
            + "#streamflix-overlay-root { position: fixed; }\n"
            + "#streamflix-osd-upnext { right: 24px;\n"
            + UserTailCss;
        Assert.Equal(unclosed, Plugin.StripStreamFlixBrandingCssBlocks(unclosed, out var removed));
        Assert.False(removed);

        // Legacy-looking header without any known end-of-bundle selector is also left alone (no broad #streamflix- fallback)
        var noAnchor = LegacyBundleHeader + "#streamflix-overlay-root { position: fixed; }\n" + UserTailCss;
        Assert.Equal(noAnchor, Plugin.StripStreamFlixBrandingCssBlocks(noAnchor, out var removedNoAnchor));
        Assert.False(removedNoAnchor);
        Assert.Equal(-1, Plugin.FindLegacyStylesheetEndIndex(noAnchor, 0));
    }

    [Fact]
    public void BrandingCssCleanup_IgnoresBracesInsideCommentsAndStrings()
    {
        const string bundle = LegacyBundleHeader
            + "#streamflix-overlay-root { position: fixed; }\n"
            + "/* stray } brace { in a comment */\n"
            + ".bfx-quote::before { content: \"}\"; }\n"
            + ".bfx-quote::after { content: '{'; }\n"
            + "#streamflix-osd-upnext { /* } */ content: \"} \\\" {\"; right: 24px; }\n";
        var cleaned = Plugin.StripStreamFlixBrandingCssBlocks(bundle + UserTailCss, out var removed);
        Assert.True(removed);
        Assert.Equal(UserTailCss, cleaned);
        Assert.Equal(bundle.Length - 1, Plugin.FindLegacyStylesheetEndIndex(bundle + UserTailCss, 0));
    }

    [Fact]
    public void SessionService_GoogleSessionsInvalidWhenGoogleSignInDisabled()
    {
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(new byte[32] { 3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3, 2, 3, 8, 4, 6, 2, 6, 4, 3, 3, 8, 3, 2, 7, 9, 5 }),
            ApprovedGoogleAccounts = new List<string> { "viewer@example.com" },
        };

        StreamFlixSessionService.Issue(cfg, "viewer@example.com", out var token);
        Assert.NotNull(StreamFlixSessionService.Validate(cfg, token));

        cfg.EnableGoogleSignIn = false;
        Assert.Null(StreamFlixSessionService.Validate(cfg, token));

        cfg.EnableGoogleSignIn = true;
        Assert.NotNull(StreamFlixSessionService.Validate(cfg, token));
    }

    private interface IFakeSegmentManagerJf1011
    {
        Task<IEnumerable<object>> GetSegmentsAsync(MediaBrowser.Controller.Entities.BaseItem item, IEnumerable<int>? typeFilter, MediaBrowser.Model.Configuration.LibraryOptions libraryOptions, bool filterByProvider = true);
    }

    private interface IFakeSegmentManagerJf1010
    {
        Task<IEnumerable<object>> GetSegmentsAsync(Guid itemId, IEnumerable<int>? typeFilter, bool filterByProvider = true);
    }

    private interface IFakeSegmentManagerNoDefaults
    {
        Task GetSegmentsAsync(MediaBrowser.Controller.Entities.BaseItem item, bool filterByProvider, int limit, string? name, int? offset);

        Task GetSegmentsAsync(string unsupported);
    }

    private static System.Reflection.ParameterInfo[] SegmentParams(Type t, Type firstParam) =>
        Array.Find(t.GetMethods(), m => m.GetParameters()[0].ParameterType == firstParam)!.GetParameters();

    [Fact]
    public void BuildSegmentQueryArgs_MatchesEachJellyfinAbiSignature()
    {
        var item = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        var baseItem = typeof(MediaBrowser.Controller.Entities.BaseItem);
        var libOpts = new MediaBrowser.Model.Configuration.LibraryOptions();

        // 10.11 / 12.x: BaseItem + resolved LibraryOptions + default filterByProvider
        var a1011 = JellyfinCompat.BuildSegmentQueryArgs(SegmentParams(typeof(IFakeSegmentManagerJf1011), baseItem), item, () => libOpts)!;
        Assert.Same(item, a1011[0]);
        Assert.Null(a1011[1]);
        Assert.Same(libOpts, a1011[2]);
        Assert.True((bool)a1011[3]!);

        // LibraryOptions unavailable: provider filtering (which dereferences it) is disabled instead of throwing
        var a1011NoOpts = JellyfinCompat.BuildSegmentQueryArgs(SegmentParams(typeof(IFakeSegmentManagerJf1011), baseItem), item, () => null)!;
        Assert.Null(a1011NoOpts[2]);
        Assert.False((bool)a1011NoOpts[3]!);

        // 10.10: Guid itemId
        var a1010 = JellyfinCompat.BuildSegmentQueryArgs(SegmentParams(typeof(IFakeSegmentManagerJf1010), typeof(Guid)), item, () => throw new InvalidOperationException())!;
        Assert.Equal(item.Id, a1010[0]);
        Assert.True((bool)a1010[2]!);

        // No defaults: non-nullable value types get default(T), reference/nullable types get null
        var aNoDef = JellyfinCompat.BuildSegmentQueryArgs(SegmentParams(typeof(IFakeSegmentManagerNoDefaults), baseItem), item, () => null)!;
        Assert.Equal(new object?[] { item, false, 0, null, null }, aNoDef);

        // Unsupported first parameter shape is skipped
        Assert.Null(JellyfinCompat.BuildSegmentQueryArgs(SegmentParams(typeof(IFakeSegmentManagerNoDefaults), typeof(string)), item, () => null));
    }

    public class FakeLibraryManagerProxy : System.Reflection.DispatchProxy
    {
        public Func<System.Reflection.MethodInfo, object?[]?, object?>? Handler { get; set; }

        protected override object? Invoke(System.Reflection.MethodInfo? targetMethod, object?[]? args)
        {
            var result = Handler?.Invoke(targetMethod!, args);
            if (result != null)
            {
                return result;
            }

            var rt = targetMethod!.ReturnType;
            return rt.IsValueType && rt != typeof(void) ? Activator.CreateInstance(rt) : null;
        }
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
    public void SanitizeForLog_StripsControlCharsAndCapsLength()
    {
        Assert.Equal("alicebob", StreamFlixSessionService.SanitizeForLog("  alice\r\n\tbob\0  "));
        Assert.Equal(string.Empty, StreamFlixSessionService.SanitizeForLog(" \r\n "));
        Assert.Equal(10, StreamFlixSessionService.SanitizeForLog(new string('x', 50), maxLen: 10).Length);
    }

    [Fact]
    public void EmbeddedConfigPage_PreservesBackslashesSemicolonsAndReplacesPlaceholders()
    {
        var html = Plugin.GetEmbeddedConfigPageBundle().Text;
        Assert.False(string.IsNullOrWhiteSpace(html));
        Assert.StartsWith("<!DOCTYPE html>", html, StringComparison.Ordinal);
        Assert.DoesNotContain("/*__STREAMFLIX_CONFIG_CSS__*/", html, StringComparison.Ordinal);
        Assert.DoesNotContain("/*__STREAMFLIX_CONFIG_JS__*/", html, StringComparison.Ordinal);
        Assert.Contains(@"/\b(SmartTV|", html, StringComparison.Ordinal);
        Assert.Contains(".replace(/&/g, '&amp;')", html, StringComparison.Ordinal);
        Assert.Contains("<script type=\"text/javascript\">", html, StringComparison.Ordinal);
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

    private static MediaBrowser.Controller.Entities.Movies.Movie BackdropMovie(string name, string rating) => new()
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
    public void SameOriginGuard_AllowsSmartTvIframeCrossSiteOnlyWithMatchingOriginAndReferer()
    {
        const string webOsUa = "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.211 Safari/537.36 WebAppManager";
        const string desktopUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

        // LG webOS HTTPS iframe sends Sec-Fetch-Site: cross-site with same-authority Origin and Referer (or empty Referer)
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "https://media.example.com",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: "https://media.example.com/web/index.html"));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "https://media.example.com",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: string.Empty));

        // Desktop browser cross-site POST must remain strictly blocked even with matching Origin
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "https://media.example.com",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: desktopUa,
            refererHeader: "https://media.example.com/web/index.html"));

        // Smart TV UA with mismatched Origin, mismatched Referer, or missing Origin must remain strictly blocked
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "https://evil.example.com",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: "https://media.example.com/web/index.html"));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "https://media.example.com",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: "https://evil.example.com/phish"));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: string.Empty,
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: string.Empty));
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
    public void QuickConnectSessionKind_ValidatesAndScopesNonAdminIdenticallyToJellyfinAuth()
    {
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            SessionLifetimeDays = 7,
        };
        var uid = Guid.NewGuid().ToString("N");
        StreamFlixSessionService.IssueJellyfinSession(cfg, StreamFlixSessionService.AuthKindQuickConnect, uid, "tvuser", out var token);

        var session = StreamFlixSessionService.Validate(cfg, token);
        Assert.NotNull(session);
        Assert.Equal(StreamFlixSessionService.AuthKindQuickConnect, session!.AuthKind);
        Assert.True(StreamFlixSessionService.IsJellyfinAuthKind(session.AuthKind));
        Assert.True(StreamFlixSessionService.IsNonAdminJellyfinAuthKind(session.AuthKind));
        Assert.False(StreamFlixSessionService.IsNonAdminJellyfinAuthKind(StreamFlixSessionService.AuthKindJellyfinAdmin));
    }

    [Fact]
    public void ErrorCodes_RateLimitedIsScopedAndEveryControllerSymbolicCodeMapsCleanly()
    {
        // Generic rate_limited must map to SF-REQ-749; Seerr paths map to SF-SEERR-406
        Assert.Equal(StreamFlixErrorCodes.RateLimitedGeneric, StreamFlixErrorCodes.Resolve("rate_limited", 429, "/StreamFlix/Auth/TvPair/Begin"));
        Assert.Equal(StreamFlixErrorCodes.SeerrRateLimited, StreamFlixErrorCodes.Resolve("rate_limited", 429, "/StreamFlix/Seerr/Request"));
        Assert.Equal(StreamFlixErrorCodes.SeerrRateLimited, StreamFlixErrorCodes.Resolve("seerr_rate_limited", 429, "/StreamFlix/Seerr/Request"));
        Assert.Equal(StreamFlixErrorCodes.ClientApiRateLimited, StreamFlixErrorCodes.Resolve(null, 429, "/StreamFlix/Api/v1/Discovery"));

        // Verify all 11 Health Check constants exist
        Assert.Equal("SF-HC-01", StreamFlixErrorCodes.HealthCheckWebBundle);
        Assert.Equal("SF-HC-11", StreamFlixErrorCodes.HealthCheckEmptyProfilePasswords);

        // Scan every Controllers/*.cs file to guarantee every emitted `code = "..."` is mapped in BySymbolicCode
        var repoRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
        var controllersDir = Path.Combine(repoRoot, "Jellyfin.Plugin.StreamFlix", "Controllers");
        Assert.True(Directory.Exists(controllersDir), $"Controllers dir not found: {controllersDir}");

        var codeRegex = new System.Text.RegularExpressions.Regex(@"\bcode\s*=\s*""([a-z0-9_]+)""", System.Text.RegularExpressions.RegexOptions.Compiled);
        var unmapped = new List<string>();
        foreach (var file in Directory.GetFiles(controllersDir, "*.cs"))
        {
            var src = File.ReadAllText(file);
            foreach (System.Text.RegularExpressions.Match m in codeRegex.Matches(src))
            {
                var sym = m.Groups[1].Value;
                if (!StreamFlixErrorCodes.HasSymbolicCode(sym))
                {
                    unmapped.Add($"{Path.GetFileName(file)}:{sym}");
                }
            }
        }

        Assert.True(unmapped.Count == 0, "Unmapped controller symbolic error codes: " + string.Join(", ", unmapped));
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

    [Theory]
    [InlineData("file://media.example.com", "")]
    [InlineData("ftp://media.example.com", "")]
    [InlineData("https://media.example.com", "file://media.example.com/web/index.html")]
    [InlineData("https://media.example.com", "ftp://media.example.com/web/index.html")]
    public void SameOriginGuard_SmartTvCrossSiteRejectsNonHttpSchemes(string origin, string referer)
    {
        const string webOsUa = "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.211 Safari/537.36 WebAppManager";
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: origin,
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: referer));
    }

    [Fact]
    public void QuickConnect_AdminKindTokenGateAndNativeAuthorizeApproverChecks()
    {
        Assert.Equal(StreamFlixSessionService.AuthKindJellyfinAdmin, StreamFlixController.ResolveQuickConnectAuthKind(isAdmin: true));
        Assert.Equal(StreamFlixSessionService.AuthKindQuickConnect, StreamFlixController.ResolveQuickConnectAuthKind(isAdmin: false));

        Assert.False(StreamFlixController.IsProfileUnlockGated(new StreamFlixProfileConfig { Id = "a", Name = "Owner" }));
        Assert.True(StreamFlixController.IsProfileUnlockGated(new StreamFlixProfileConfig { Id = "a", Name = "Owner", PinCode = "1234" }));
        Assert.True(StreamFlixController.IsProfileUnlockGated(new StreamFlixProfileConfig { Id = "a", Name = "Owner", GoogleAccountEmail = "owner@example.com" }));

        Assert.True(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("POST", "/QuickConnect/Authorize"));
        Assert.True(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("post", "/jellyfin/quickconnect/authorize/"));
        Assert.False(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("GET", "/QuickConnect/Authorize"));
        Assert.False(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("POST", "/QuickConnect/Initiate"));
        Assert.False(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("POST", null));

        Assert.Equal(StreamFlixErrorCodes.GuestPassRestricted, StreamFlixStartupFilter.GetRestrictedQuickConnectApproverErrorCode("streamflix-guest-abc123-tv", isKidsUser: false));
        Assert.Equal(StreamFlixErrorCodes.GuestPassRestricted, StreamFlixStartupFilter.GetRestrictedQuickConnectApproverErrorCode("STREAMFLIX-GUEST-abc123-tv", isKidsUser: true));
        Assert.Equal(StreamFlixErrorCodes.ProfileActivationForbidden, StreamFlixStartupFilter.GetRestrictedQuickConnectApproverErrorCode("streamflix-profile-kids", isKidsUser: true));
        Assert.Null(StreamFlixStartupFilter.GetRestrictedQuickConnectApproverErrorCode("streamflix-profile-adult", isKidsUser: false));
        Assert.Null(StreamFlixStartupFilter.GetRestrictedQuickConnectApproverErrorCode(null, isKidsUser: false));
    }
}
