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

        // Issue #59: LG webOS 5 (file:// packaged WebAppManager) sends literal Origin: null on JSON/header POSTs
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: string.Empty,
            userAgentHeader: webOsUa,
            refererHeader: string.Empty,
            contentTypeHeader: "application/json; charset=utf-8",
            hasCustomAuthHeader: false));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: "https://media.example.com/web/index.html",
            contentTypeHeader: "application/json",
            hasCustomAuthHeader: false));
        Assert.True(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: string.Empty,
            userAgentHeader: webOsUa,
            refererHeader: string.Empty,
            contentTypeHeader: string.Empty,
            hasCustomAuthHeader: true));

        // Origin: null must stay blocked for desktop browsers, simple form/text POSTs (CSRF), and third-party/file Referers
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: string.Empty,
            userAgentHeader: desktopUa,
            refererHeader: string.Empty,
            contentTypeHeader: "application/json",
            hasCustomAuthHeader: true));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: string.Empty,
            userAgentHeader: webOsUa,
            refererHeader: string.Empty,
            contentTypeHeader: "application/x-www-form-urlencoded",
            hasCustomAuthHeader: false));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: string.Empty,
            userAgentHeader: webOsUa,
            refererHeader: "https://evil.example.com/phish",
            contentTypeHeader: "application/json",
            hasCustomAuthHeader: true));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: "cross-site",
            userAgentHeader: webOsUa,
            refererHeader: "file://media.example.com/web/index.html",
            contentTypeHeader: "application/json",
            hasCustomAuthHeader: true));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin("null", new[] { "null", "https://media.example.com" }));

        // Origin: null is trusted only from packaged TV app runtimes, never standalone TV web browsers
        // (any visited site can frame a sandboxed iframe there).
        static bool NullOriginJsonPost(string ua, string secSite = "") => StreamFlixSameOriginGuardAttribute.IsSameOriginOrNativeRequest(
            requestHost: "media.example.com",
            forwardedHost: null,
            originHeader: "null",
            secFetchSiteHeader: secSite,
            userAgentHeader: ua,
            refererHeader: string.Empty,
            contentTypeHeader: "application/json",
            hasCustomAuthHeader: true);
        const string tizenAppUa = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146/6.0 TV Safari/537.36";
        Assert.True(NullOriginJsonPost(webOsUa));
        Assert.True(NullOriginJsonPost(webOsUa, "cross-site"));
        Assert.True(NullOriginJsonPost(tizenAppUa));
        Assert.False(NullOriginJsonPost("Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36"));
        Assert.False(NullOriginJsonPost("Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36 LG Browser/8.00.00 WebAppManager"));
        Assert.False(NullOriginJsonPost("Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.36 LGBrowser/8.00.00", "cross-site"));
        Assert.False(NullOriginJsonPost("Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36"));
        Assert.False(NullOriginJsonPost("Mozilla/5.0 (Linux; Tizen 5.5; SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.106 Safari/537.36 OPR/46.0.2207.0 OMI/4.13.0.180.Gemini.45"));

        // Boot cloak includes pure-CSS fail-open & noscript safety so stripped/blocked scripts never hide native Jellyfin forever
        var bootCloak = Plugin.BuildHeadBootCloakBlock();
        Assert.Contains("sfCloakFailOpen", bootCloak, StringComparison.Ordinal);
        Assert.Contains("sfCurtainFailOpen", bootCloak, StringComparison.Ordinal);
        Assert.Contains("data-sf-watchdog=\"1\"", bootCloak, StringComparison.Ordinal);
        Assert.Contains("<noscript>", bootCloak, StringComparison.Ordinal);
        Assert.Contains(":not(.bfx-in-video):not(.transparentDocument):not(.backgroundContainer-transparent):not(.bfx-native-exo-playing)", bootCloak, StringComparison.Ordinal);
        Assert.Contains("body:not(.streamflix-in-video-player):not(.bfx-native-exo-playing){background:#0a0a0d!important;}", bootCloak, StringComparison.Ordinal);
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
        Assert.False(new PluginConfiguration().AllowTvQuickConnect);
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

    [Fact]
    public void IsSubtitleManagementRequest_BlocksManagementRoutesButAllowsPlaybackSubtitles()
    {
        var itemId = Guid.NewGuid().ToString("N");
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", $"/Items/{itemId}/RemoteSearch/Subtitles/eng"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("POST", $"/Items/{itemId}/RemoteSearch/Subtitles/abc123"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", $"/jellyfin/items/{itemId}/remotesearch/subtitles/spa"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("DELETE", $"/Videos/{itemId}/Subtitles/3"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("POST", $"/jellyfin/Videos/{itemId}/Subtitles"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", "/Providers/Subtitles/Subtitles/sub-1"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("HEAD", $"/Items/{itemId}/RemoteSearch/Subtitles/eng"));
        Assert.True(StreamFlixStartupFilter.IsSubtitleManagementRequest("HEAD", "/Providers/Subtitles/Subtitles/sub-1"));

        // Normal subtitle stream delivery during Watch Party playback must remain allowed
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", $"/Videos/{itemId}/{itemId}/Subtitles/3/0/Stream.vtt"));
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", $"/Videos/{itemId}/Subtitles/3/Stream.srt"));
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest("HEAD", $"/Videos/{itemId}/{itemId}/Subtitles/3/0/Stream.vtt"));
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", "/Items/1234/PlaybackInfo"));
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest("GET", null));
        Assert.False(StreamFlixStartupFilter.IsSubtitleManagementRequest(null, $"/Items/{itemId}/RemoteSearch/Subtitles/eng"));
    }
}
