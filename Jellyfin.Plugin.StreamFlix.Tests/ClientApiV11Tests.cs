using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;

public class ClientApiV11Tests
{
    [Fact]
    public void ClientApi_AuthConfig_ReturnsV11PasskeysMetadata_WithoutSecretOrUserLeaks()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string secretSessionKey = "TOP_SECRET_SIGNING_KEY_998877";
        const string secretGoogle = "SECRET_GOOGLE_CLIENT_998877";
        const string secretOidc = "SECRET_OIDC_CLIENT_998877";
        const string secretSeerr = "SECRET_SEERR_API_KEY_998877";
        const string secretWebhook = "SECRET_WEBHOOK_TOKEN_998877";
        const string privateCredId = "cred-id-private-1122334455";
        const string privateLabel = "Alice Secret YubiKey";
        const string privateUsername = "alice-private-user";

        var cfg = new PluginConfiguration
        {
            EnableCustomClientApi = true,
            ClientApiAllowAuth = true,
            SessionSigningKey = secretSessionKey,
            GoogleClientSecret = secretGoogle,
            OidcClientSecret = secretOidc,
            SeerrApiKey = secretSeerr,
            WebhookSecretToken = secretWebhook,
            EnablePasskeys = false,
            PasskeyPublicOrigin = origin,
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "prof-alice", Name = "Alice Private Profile", JellyfinUserId = Guid.NewGuid().ToString("N"), JellyfinUsername = privateUsername, GoogleAccountEmail = "alice@private.example" },
            },
            Passkeys = new List<StreamFlixPasskeyCredential>
            {
                new() { Id = privateCredId, ProfileId = "prof-alice", JellyfinUserId = Guid.NewGuid().ToString("N"), Label = privateLabel, PublicKeySpkiBase64 = "AQIDBA==", RpId = rpId },
            },
        };

        // 1. Passkeys disabled: origin/rpId/configured all stay false/null (zero config leakage).
        var disabledCtrl = CreateController(cfg, "198.51.100.11", origin, actionName: nameof(StreamFlixController.GetClientApiAuthConfig));
        var disabledRes = disabledCtrl.GetClientApiAuthConfig();
        Assert.Equal(200, GetStatusCode(disabledRes));
        using (var doc = SerializeBody(disabledRes))
        {
            var root = doc.RootElement;
            Assert.Equal("1.1", root.GetProperty("apiVersion").GetString());
            Assert.False(root.GetProperty("methods").GetProperty("passkeys").GetBoolean());
            var pk = root.GetProperty("passkeys");
            Assert.False(pk.GetProperty("enabled").GetBoolean());
            Assert.False(pk.GetProperty("configured").GetBoolean());
            Assert.False(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(JsonValueKind.Null, pk.GetProperty("rpId").ValueKind);
            Assert.False(pk.GetProperty("relaySupported").GetBoolean());
            Assert.Equal(new[] { -7, -257 }, pk.GetProperty("algorithms").EnumerateArray().Select(e => e.GetInt32()).ToArray());

            var raw = root.GetRawText();
            foreach (var sensitive in new[] { secretSessionKey, secretGoogle, secretOidc, secretSeerr, secretWebhook, privateCredId, privateLabel, privateUsername, "Alice Private Profile", "alice@private.example", rpId })
            {
                Assert.DoesNotContain(sensitive, raw, StringComparison.OrdinalIgnoreCase);
            }
        }

        // 2. Passkeys enabled on plain HTTP LAN without PasskeyPublicOrigin -> originSupported false, rpId null, methods.passkeys false.
        cfg.EnablePasskeys = true;
        cfg.PasskeyPublicOrigin = string.Empty;
        var lanCtrl = CreateController(cfg, "198.51.100.12", "http://192.168.1.50:8096", actionName: nameof(StreamFlixController.GetClientApiAuthConfig));
        var lanRes = lanCtrl.GetClientApiAuthConfig();
        Assert.Equal(200, GetStatusCode(lanRes));
        using (var doc = SerializeBody(lanRes))
        {
            var root = doc.RootElement;
            Assert.Equal("1.1", root.GetProperty("apiVersion").GetString());
            Assert.False(root.GetProperty("methods").GetProperty("passkeys").GetBoolean());
            var pk = root.GetProperty("passkeys");
            Assert.True(pk.GetProperty("enabled").GetBoolean());
            Assert.True(pk.GetProperty("configured").GetBoolean());
            Assert.False(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(JsonValueKind.Null, pk.GetProperty("rpId").ValueKind);
            Assert.False(pk.GetProperty("relaySupported").GetBoolean());
        }

        // 3. Passkeys enabled over HTTPS with registered credential -> methods.passkeys true + rpId present, still zero secrets/user leaks.
        cfg.PasskeyPublicOrigin = origin;
        var httpsCtrl = CreateController(cfg, "198.51.100.13", origin, actionName: nameof(StreamFlixController.GetClientApiAuthConfig));
        var httpsRes = httpsCtrl.GetClientApiAuthConfig();
        Assert.Equal(200, GetStatusCode(httpsRes));
        using (var doc = SerializeBody(httpsRes))
        {
            var root = doc.RootElement;
            Assert.Equal("1.1", root.GetProperty("apiVersion").GetString());
            Assert.True(root.GetProperty("methods").GetProperty("passkeys").GetBoolean());
            var pk = root.GetProperty("passkeys");
            Assert.True(pk.GetProperty("enabled").GetBoolean());
            Assert.True(pk.GetProperty("configured").GetBoolean());
            Assert.True(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(rpId, pk.GetProperty("rpId").GetString());
            Assert.True(pk.GetProperty("relaySupported").GetBoolean());

            var raw = root.GetRawText();
            foreach (var sensitive in new[] { secretSessionKey, secretGoogle, secretOidc, secretSeerr, secretWebhook, privateCredId, privateLabel, privateUsername, "Alice Private Profile", "alice@private.example", "AQIDBA==" })
            {
                Assert.DoesNotContain(sensitive, raw, StringComparison.OrdinalIgnoreCase);
            }
        }

        // 4. Credentials bound to a different RpId do not mark passkeys configured for the active origin.
        cfg.Passkeys[0].RpId = "old-domain.example.com";
        var mismatchRpCtrl = CreateController(cfg, "198.51.100.15", origin, actionName: nameof(StreamFlixController.GetClientApiAuthConfig));
        using (var doc = SerializeBody(mismatchRpCtrl.GetClientApiAuthConfig()))
        {
            var root = doc.RootElement;
            Assert.False(root.GetProperty("methods").GetProperty("passkeys").GetBoolean());
            var pk = root.GetProperty("passkeys");
            Assert.True(pk.GetProperty("enabled").GetBoolean());
            Assert.False(pk.GetProperty("configured").GetBoolean());
            Assert.True(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(rpId, pk.GetProperty("rpId").GetString());
        }

        // 5. Enabled over HTTPS with zero registered passkeys -> configured false, methods.passkeys false.
        cfg.Passkeys.Clear();
        var emptyPkCtrl = CreateController(cfg, "198.51.100.14", origin, actionName: nameof(StreamFlixController.GetClientApiAuthConfig));
        using (var doc = SerializeBody(emptyPkCtrl.GetClientApiAuthConfig()))
        {
            var root = doc.RootElement;
            Assert.False(root.GetProperty("methods").GetProperty("passkeys").GetBoolean());
            var pk = root.GetProperty("passkeys");
            Assert.True(pk.GetProperty("enabled").GetBoolean());
            Assert.False(pk.GetProperty("configured").GetBoolean());
            Assert.True(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(rpId, pk.GetProperty("rpId").GetString());
        }
    }

    [Fact]
    public async Task ClientApi_Capabilities_AdvertisesV11Features_CardBadges_Passkeys_AndCallerIsolation()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        var adultUser = CreateTestUser("alex", isAdmin: true);
        var kidsUser = CreateTestUser("kiddo");
        var guestUser = CreateTestUser("guest");
        var sharedUser = CreateTestUser("shared");

        var guestPass = new StreamFlixGuestPass
        {
            Id = "gp-cap-1",
            ProfileId = "guest-1",
            Label = "Guest",
            SecretNonce = "cap-nonce-123",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(4).ToString("O"),
        };
        var guestProfile = new StreamFlixProfileConfig { Id = "guest-1", Name = "Guest", JellyfinUserId = guestUser.Id.ToString("N"), IsKids = false };
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
            SessionLifetimeDays = 7,
            SessionVersion = 1,
            EnableCustomClientApi = true,
            EnablePasskeys = true,
            PasskeyPublicOrigin = origin,
            EnableSeerr = true,
            SeerrUrl = "https://seerr.example.com",
            SeerrApiKey = "seerr-secret-key",
            EnableSeerrDiscover = true,
            EnableGuestPasses = true,
            CardBadgeStyle = "strip",
            CardBadgeIconMode = "icons",
            CardBadgeTone = "subtle_tint",
            CardBadgeShowResolution = true,
            CardBadgeIncludeHd = true,
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "adult-1", Name = "Alex", JellyfinUserId = adultUser.Id.ToString("N"), IsKids = false },
                new() { Id = "kids-1", Name = "Kids", JellyfinUserId = kidsUser.Id.ToString("N"), IsKids = true },
                guestProfile,
                new() { Id = "shared-adult", Name = "Shared Adult", JellyfinUserId = sharedUser.Id.ToString("N"), IsKids = false },
                new() { Id = "shared-kids", Name = "Shared Kids", JellyfinUserId = sharedUser.Id.ToString("N"), IsKids = true },
            },
            Passkeys = new List<StreamFlixPasskeyCredential>
            {
                new() { Id = "cred-cap", ProfileId = "adult-1", JellyfinUserId = adultUser.Id.ToString("N"), PublicKeySpkiBase64 = "AA==", RpId = rpId },
            },
            GuestPasses = new List<StreamFlixGuestPass> { guestPass },
        };

        var users = new Dictionary<Guid, User>
        {
            [adultUser.Id] = adultUser,
            [kidsUser.Id] = kidsUser,
            [guestUser.Id] = guestUser,
            [sharedUser.Id] = sharedUser,
        };
        User? Lookup(Guid id) => users.TryGetValue(id, out var u) ? u : null;

        // 1. Unauthenticated caller receives 401 SF-API-902.
        var anonCtrl = CreateController(cfg, "198.51.100.21", origin, Lookup, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        var anonRes = await anonCtrl.GetClientApiCapabilities();
        Assert.Equal(401, GetStatusCode(anonRes));
        Assert.Equal(StreamFlixErrorCodes.ClientApiAuthRequired, GetBodyProperty(anonRes, "errorCode"));

        // 2. Authenticated adult caller sees apiVersion 1.1, all v1.1 capabilities, cardBadges details, and subpath-aware openApiUrl.
        // Uses a unique RFC1918 proxy IP (trusted for X-Forwarded-Prefix without sharing 127.0.0.1 rate buckets with other tests).
        var adultCtrl = CreateController(cfg, "10.254.11.21", origin, Lookup, authUser: adultUser, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        adultCtrl.HttpContext.Request.Headers["X-Forwarded-Prefix"] = "/jellyfin";
        var adultRes = await adultCtrl.GetClientApiCapabilities();
        Assert.Equal(200, GetStatusCode(adultRes));
        using (var doc = SerializeBody(adultRes))
        {
            var root = doc.RootElement;
            Assert.Equal("1.1", root.GetProperty("apiVersion").GetString());
            Assert.Equal("/jellyfin/StreamFlix/Api/v1/openapi.json", root.GetProperty("openApiUrl").GetString());

            var features = root.GetProperty("features");
            Assert.True(features.GetProperty("passkeys").GetBoolean());
            Assert.True(features.GetProperty("cardBadges").GetBoolean());
            Assert.True(features.GetProperty("recommendations").GetBoolean());
            Assert.True(features.GetProperty("mediaSpecs").GetBoolean());
            Assert.True(features.GetProperty("seerrDiscover").GetBoolean());
            Assert.True(features.GetProperty("seerrRequests").GetBoolean());
            Assert.True(features.GetProperty("skipIntro").GetBoolean());

            var badges = root.GetProperty("cardBadges");
            Assert.Equal("strip", badges.GetProperty("style").GetString());
            Assert.Equal("icons", badges.GetProperty("iconMode").GetString());
            Assert.Equal("subtle_tint", badges.GetProperty("tone").GetString());
            Assert.True(badges.GetProperty("includeHd").GetBoolean());

            var pk = root.GetProperty("passkeys");
            Assert.True(pk.GetProperty("enabled").GetBoolean());
            Assert.True(pk.GetProperty("configured").GetBoolean());
            Assert.True(pk.GetProperty("originSupported").GetBoolean());
            Assert.Equal(rpId, pk.GetProperty("rpId").GetString());
            Assert.True(pk.GetProperty("allowedForCaller").GetBoolean());
        }

        // 3. Kids, Guest Pass, and shared-Kids Jellyfin user callers must see allowedForCaller=false (and Guest sees recommendations=false).
        var kidsCtrl = CreateController(cfg, "198.51.100.22", origin, Lookup, authUser: kidsUser, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        using (var doc = SerializeBody(await kidsCtrl.GetClientApiCapabilities()))
        {
            Assert.False(doc.RootElement.GetProperty("passkeys").GetProperty("allowedForCaller").GetBoolean());
        }

        StreamFlixSessionService.IssueGuestPassSession(cfg, guestPass, guestProfile, out var guestToken);
        var guestCtrl = CreateController(cfg, "198.51.100.23", origin, Lookup, authUser: guestUser, sessionToken: guestToken, deviceId: $"streamflix-guest-{guestPass.Id}-1", actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        using (var doc = SerializeBody(await guestCtrl.GetClientApiCapabilities()))
        {
            Assert.False(doc.RootElement.GetProperty("features").GetProperty("recommendations").GetBoolean());
            Assert.False(doc.RootElement.GetProperty("passkeys").GetProperty("allowedForCaller").GetBoolean());
        }

        // Shared Jellyfin user where an adult profile precedes a Kids sibling in bedtime window:
        // Capabilities must report isKids=true, bedtimeActive=true, allowedForCaller=false, and bedtime-gated routes must reject with 403 SF-PROF-308.
        var nowLocal = DateTime.Now;
        var bedStart = nowLocal.AddHours(-1).ToString("HH:mm", CultureInfo.InvariantCulture);
        var bedEnd = nowLocal.AddHours(1).ToString("HH:mm", CultureInfo.InvariantCulture);
        cfg.Profiles.Single(p => p.Id == "shared-kids").BedtimeStart = bedStart;
        cfg.Profiles.Single(p => p.Id == "shared-kids").BedtimeEnd = bedEnd;
        var sharedCtrl = CreateController(cfg, "198.51.100.24", origin, Lookup, authUser: sharedUser, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        using (var doc = SerializeBody(await sharedCtrl.GetClientApiCapabilities()))
        {
            Assert.False(doc.RootElement.GetProperty("passkeys").GetProperty("allowedForCaller").GetBoolean());
            Assert.True(doc.RootElement.GetProperty("user").GetProperty("isKids").GetBoolean());
            Assert.True(doc.RootElement.GetProperty("user").GetProperty("bedtimeActive").GetBoolean());
        }

        var sharedPrefsCtrl = CreateController(cfg, "198.51.100.26", origin, Lookup, authUser: sharedUser, actionName: nameof(StreamFlixController.GetClientApiMyPreferences));
        var sharedBedtimeRes = await sharedPrefsCtrl.GetClientApiMyPreferences();
        Assert.Equal(403, GetStatusCode(sharedBedtimeRes));
        Assert.Equal(StreamFlixErrorCodes.ProfileBedtimeLocked, GetBodyProperty(sharedBedtimeRes, "errorCode"));

        // Mixed headers: non-Kids Jellyfin user paired with a Kids-locked X-StreamFlix-Session must see allowedForCaller=false.
        cfg.AllowStandardJellyfinLogin = true;
        StreamFlixSessionService.IssueJellyfinSession(cfg, StreamFlixSessionService.AuthKindJellyfin, kidsUser.Id.ToString("N"), "kiddo", out var kidsSessionToken);
        var mixedCtrl = CreateController(cfg, "198.51.100.27", origin, Lookup, authUser: adultUser, sessionToken: kidsSessionToken, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        using (var doc = SerializeBody(await mixedCtrl.GetClientApiCapabilities()))
        {
            Assert.False(doc.RootElement.GetProperty("passkeys").GetProperty("allowedForCaller").GetBoolean());
        }

        // 4. Turning off features/scopes reflects cleanly in Capabilities.
        cfg.EnablePasskeys = false;
        cfg.CardBadgeStyle = "off";
        cfg.ClientApiAllowDiscovery = false;
        cfg.ClientApiAllowProfileSync = false;
        cfg.EnableSeerrDiscover = false;
        var offCtrl = CreateController(cfg, "198.51.100.25", origin, Lookup, authUser: adultUser, actionName: nameof(StreamFlixController.GetClientApiCapabilities));
        using (var doc = SerializeBody(await offCtrl.GetClientApiCapabilities()))
        {
            var features = doc.RootElement.GetProperty("features");
            Assert.False(features.GetProperty("passkeys").GetBoolean());
            Assert.False(features.GetProperty("cardBadges").GetBoolean());
            Assert.False(features.GetProperty("recommendations").GetBoolean());
            Assert.False(features.GetProperty("mediaSpecs").GetBoolean());
            Assert.False(features.GetProperty("seerrDiscover").GetBoolean());
            Assert.Equal("off", doc.RootElement.GetProperty("cardBadges").GetProperty("style").GetString());
            Assert.Equal(JsonValueKind.Null, doc.RootElement.GetProperty("passkeys").GetProperty("rpId").ValueKind);
        }
    }

    [Fact]
    public async Task ClientApi_Passkey_BeginAndFinish_EndToEnd_VerifiesAssertion_AdvancesSignCount_AndBlocksReplay()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string clientIp = "198.51.100.31";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("morgan", isAdmin: false);
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 4, profileId: "adult-pk", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyClientApiConfig(origin, adultUser, storedCred);
        var ipLockKey = StreamFlixController.BuildPasskeyIpLockKey(clientIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;
        var capturedAuths = new List<AuthenticationRequest>();
        User? Lookup(Guid id) => id == adultUser.Id ? adultUser : null;

        try
        {
            // 1. Native client (no browser Origin header) calls /Api/v1/Auth/Passkey/Begin.
            var beginCtrl = CreateController(cfg, clientIp, origin, Lookup, includeOriginHeader: false, actionName: nameof(StreamFlixController.ClientApiBeginPasskey));
            var beginRes = await beginCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest { DeviceName = "Apple TV" });
            Assert.Equal(200, GetStatusCode(beginRes));
            string challengeId;
            string challengeB64;
            using (var doc = SerializeBody(beginRes))
            {
                var root = doc.RootElement;
                Assert.True(root.GetProperty("ok").GetBoolean());
                challengeId = root.GetProperty("challengeId").GetString()!;
                var pk = root.GetProperty("publicKey");
                challengeB64 = pk.GetProperty("challenge").GetString()!;
                Assert.Equal(rpId, pk.GetProperty("rpId").GetString());
                Assert.Equal("required", pk.GetProperty("userVerification").GetString());
            }

            // 2. Native client signs WebAuthn assertion and completes via /Api/v1/Auth/Passkey/Finish.
            var finishReq = BuildSignedAssertionRequest(ecdsa, storedCred.Id, challengeId, challengeB64, origin, rpId, signCount: 5, tamperSignature: false);
            finishReq.AppName = "SwiftTV";
            finishReq.DeviceName = "Living Room Apple TV";
            finishReq.DeviceId = "tv-apple-01";
            var finishCtrl = CreateController(cfg, clientIp, origin, Lookup, includeOriginHeader: false, capturedAuthRequests: capturedAuths, actionName: nameof(StreamFlixController.ClientApiFinishPasskey));
            var finishRes = await finishCtrl.ClientApiFinishPasskey(finishReq);
            Assert.Equal(200, GetStatusCode(finishRes));

            using (var doc = SerializeBody(finishRes))
            {
                var root = doc.RootElement;
                Assert.True(root.GetProperty("verified").GetBoolean());
                Assert.Equal(StreamFlixSessionService.AuthKindPasskey, root.GetProperty("authKind").GetString());
                Assert.Equal("adult-pk", root.GetProperty("profileId").GetString());
                Assert.Equal("jf-tok-clientapi", root.GetProperty("jellyfinAccessToken").GetString());
                var sessionToken = root.GetProperty("sessionToken").GetString();
                var validated = StreamFlixSessionService.Validate(cfg, sessionToken);
                Assert.NotNull(validated);
                Assert.Equal(storedCred.Id, validated!.PasskeyCredentialId);
                Assert.Equal("adult-pk", validated.LockedProfileId);
            }

            Assert.Equal(5u, storedCred.SignCount);
            var minted = Assert.Single(capturedAuths);
            Assert.Equal("SwiftTV", minted.App);
            Assert.Equal("tv-apple-01", minted.DeviceId);

            // 3. Replaying the same challengeId fails with 401 SF-AUTH-114.
            var replayCtrl = CreateController(cfg, clientIp, origin, Lookup, includeOriginHeader: false, actionName: nameof(StreamFlixController.ClientApiFinishPasskey));
            var replayRes = await replayCtrl.ClientApiFinishPasskey(finishReq);
            Assert.Equal(401, GetStatusCode(replayRes));
            Assert.Equal(StreamFlixErrorCodes.PasskeyVerificationFailed, GetBodyProperty(replayRes, "errorCode"));

            // 4. SignCount rollback (<= 5) fails with 401 SF-AUTH-114.
            var begin2 = await beginCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest());
            string ch2Id;
            string ch2B64;
            using (var doc = SerializeBody(begin2))
            {
                ch2Id = doc.RootElement.GetProperty("challengeId").GetString()!;
                ch2B64 = doc.RootElement.GetProperty("publicKey").GetProperty("challenge").GetString()!;
            }

            var rollbackReq = BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch2Id, ch2B64, origin, rpId, signCount: 5, tamperSignature: false);
            var rollbackRes = await replayCtrl.ClientApiFinishPasskey(rollbackReq);
            Assert.Equal(401, GetStatusCode(rollbackRes));
            Assert.Equal(StreamFlixErrorCodes.PasskeyVerificationFailed, GetBodyProperty(rollbackRes, "errorCode"));
            Assert.Equal(5u, storedCred.SignCount);

            // 5. ClientApiFinishPasskey rejects relayStateId with 400 SF-REQ-740 (relay flows must use Relay/Begin + Relay/Poll).
            var relayRejectReq = BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch2Id, ch2B64, origin, rpId, signCount: 6, tamperSignature: false);
            relayRejectReq.RelayStateId = "deadbeef12345678";
            relayRejectReq.Confirmed = true;
            var relayRejectRes = await replayCtrl.ClientApiFinishPasskey(relayRejectReq);
            Assert.Equal(400, GetStatusCode(relayRejectRes));
            Assert.Equal(StreamFlixErrorCodes.BadRequestPayload, GetBodyProperty(relayRejectRes, "errorCode"));
        }
        finally
        {
            StreamFlixSessionService.ResetLoginFailures(ipLockKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task ClientApi_Passkey_RelayBeginAndPoll_CompletesOneTimeHandoff()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string appIp = "198.51.100.35";
        const string browserIp = "198.51.100.36";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("relay-client", isAdmin: false);
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-relay-api", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyClientApiConfig(origin, adultUser, storedCred);
        var browserIpKey = StreamFlixController.BuildPasskeyIpLockKey(browserIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;
        User? Lookup(Guid id) => id == adultUser.Id ? adultUser : null;

        try
        {
            var appBeginCtrl = CreateController(cfg, appIp, origin, Lookup, includeOriginHeader: false, actionName: nameof(StreamFlixController.ClientApiBeginPasskeyRelay));
            var beginRes = await appBeginCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest
            {
                DeviceId = "ios-client-1",
                DeviceName = "iPhone",
                AppName = "StreamFlix iOS",
                AppVersion = "1.1.0",
            });
            Assert.Equal(200, GetStatusCode(beginRes));
            string stateId;
            string pollSecret;
            using (var doc = SerializeBody(beginRes))
            {
                var root = doc.RootElement;
                stateId = root.GetProperty("stateId").GetString()!;
                pollSecret = root.GetProperty("pollSecret").GetString()!;
                Assert.Matches("^[A-Z2-9]{3}-[A-Z2-9]{3}$", root.GetProperty("verificationCode").GetString()!);
                Assert.Equal($"/StreamFlix/Passkeys/Relay/Launch?stateId={Uri.EscapeDataString(stateId)}", root.GetProperty("launchPath").GetString());
            }

            // Poll before completion -> pending.
            var appPollCtrl = CreateController(cfg, appIp, origin, Lookup, includeOriginHeader: false, actionName: nameof(StreamFlixController.ClientApiPollPasskeyRelay));
            var pendingRes = await appPollCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret });
            Assert.Equal("pending", GetBodyProperty(pendingRes, "status"));

            // Browser confirms and completes WebAuthn assertion.
            var browserCtrl = CreateController(cfg, browserIp, origin, Lookup, includeOriginHeader: true);
            var chalRes = await browserCtrl.BeginPasskeyLoginRelayChallenge(new PasskeyRelayConfirmRequest { StateId = stateId, Confirmed = true });
            Assert.Equal(200, GetStatusCode(chalRes));
            string challengeId;
            string challengeB64;
            using (var doc = SerializeBody(chalRes))
            {
                challengeId = doc.RootElement.GetProperty("challengeId").GetString()!;
                challengeB64 = doc.RootElement.GetProperty("publicKey").GetProperty("challenge").GetString()!;
            }

            var compReq = BuildSignedAssertionRequest(ecdsa, storedCred.Id, challengeId, challengeB64, origin, rpId, signCount: 2, tamperSignature: false);
            compReq.RelayStateId = stateId;
            compReq.Confirmed = true;
            var compRes = await browserCtrl.CompletePasskeyLogin(compReq);
            Assert.Equal(200, GetStatusCode(compRes));
            Assert.Equal("True", GetBodyProperty(compRes, "relayCompleted"));

            // App claims once via /Api/v1/Auth/Passkey/Relay/Poll.
            var claimedRes = await appPollCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret });
            Assert.Equal(200, GetStatusCode(claimedRes));
            Assert.Equal("complete", GetBodyProperty(claimedRes, "status"));
            Assert.Equal("True", GetBodyProperty(claimedRes, "verified"));
            Assert.NotNull(StreamFlixSessionService.Validate(cfg, GetBodyProperty(claimedRes, "sessionToken")));
            Assert.Equal("jf-tok-clientapi", GetBodyProperty(claimedRes, "jellyfinAccessToken"));

            // Second poll returns expired (single-use).
            var secondRes = await appPollCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret });
            Assert.Equal("expired", GetBodyProperty(secondRes, "status"));

            // Registration relays must NEVER be claimed or exposed through Client API login-only Relay/Poll.
            var (regStateId, regPollSecret) = StreamFlixWebAuthnService.CreateRegisterRelay(
                origin, rpId, "adult-relay-api", "Relay Adult", adultUser.Id.ToString("N"), "relay-client", "iPad Key");
            var wrongKindPoll = await appPollCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = regStateId, PollSecret = regPollSecret });
            Assert.Equal(200, GetStatusCode(wrongKindPoll));
            Assert.Equal("expired", GetBodyProperty(wrongKindPoll, "status"));
            Assert.Equal(string.Empty, GetBodyProperty(wrongKindPoll, "kind"));
            // The registration relay must remain intact for the native Passkeys/Relay/Poll route.
            var nativeRegPoll = await browserCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = regStateId, PollSecret = regPollSecret });
            Assert.Equal("pending", GetBodyProperty(nativeRegPoll, "status"));
            Assert.Equal(StreamFlixWebAuthnService.RelayKindRegister, GetBodyProperty(nativeRegPoll, "kind"));

            // Disabling EnablePasskeys blocks ClientApiPollPasskeyRelay with 403 SF-AUTH-113.
            cfg.EnablePasskeys = false;
            var disabledPollRes = await appPollCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret });
            Assert.Equal(403, GetStatusCode(disabledPollRes));
            Assert.Equal("passkey_disabled", GetBodyProperty(disabledPollRes, "code"));
            Assert.Equal(StreamFlixErrorCodes.PasskeyDisabled, GetBodyProperty(disabledPollRes, "errorCode"));
        }
        finally
        {
            StreamFlixSessionService.ResetLoginFailures(browserIpKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task ClientApi_Passkey_EnforcesAtomicLockout_AndKidsGuestIsolation()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string burstIp = "198.51.100.41";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        var adultUser = CreateTestUser("owner-api", isAdmin: true);
        var kidsUser = CreateTestUser("kids-api");
        var guestUser = CreateTestUser("guest-api");
        var adultCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-api", userId: adultUser.Id.ToString("N"));
        var guestPass = new StreamFlixGuestPass
        {
            Id = "gp-pk-api",
            ProfileId = "guest-api",
            Label = "Guest",
            SecretNonce = "nonce-pk-api",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(4).ToString("O"),
        };
        var guestProfile = new StreamFlixProfileConfig { Id = "guest-api", Name = "Guest", JellyfinUserId = guestUser.Id.ToString("N"), IsKids = false };
        var cfg = CreatePasskeyClientApiConfig(origin, adultUser, adultCred);
        cfg.EnableGuestPasses = true;
        cfg.Profiles.Add(new StreamFlixProfileConfig { Id = "kids-api", Name = "Kids", JellyfinUserId = kidsUser.Id.ToString("N"), IsKids = true });
        cfg.Profiles.Add(guestProfile);
        cfg.GuestPasses.Add(guestPass);

        var users = new Dictionary<Guid, User>
        {
            [adultUser.Id] = adultUser,
            [kidsUser.Id] = kidsUser,
            [guestUser.Id] = guestUser,
        };
        User? Lookup(Guid id) => users.TryGetValue(id, out var u) ? u : null;

        var burstIpLockKey = StreamFlixController.BuildPasskeyIpLockKey(burstIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(adultCred.Id)!;
        StreamFlixSessionService.IssueGuestPassSession(cfg, guestPass, guestProfile, out var guestToken);

        try
        {
            // 1. Kids and Guest callers are blocked on all 4 Client API Passkey routes without burning challenges or lock slots.
            var kidsChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var kidsCtrl = CreateController(cfg, "198.51.100.42", origin, Lookup, authUser: kidsUser, includeOriginHeader: false);
            Assert.Equal(403, GetStatusCode(await kidsCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest())));
            var kidsFinish = await kidsCtrl.ClientApiFinishPasskey(
                BuildSignedAssertionRequest(ecdsa, adultCred.Id, kidsChallenge.ChallengeId, kidsChallenge.ChallengeBase64Url, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(403, GetStatusCode(kidsFinish));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(kidsFinish, "code"));
            Assert.Equal(StreamFlixErrorCodes.ProfileActivationForbidden, GetBodyProperty(kidsFinish, "errorCode"));
            Assert.Equal(403, GetStatusCode(await kidsCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest())));
            Assert.Equal(403, GetStatusCode(await kidsCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = "s", PollSecret = "p" })));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(kidsChallenge.ChallengeId, "login", out _));

            var guestChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var guestCtrl = CreateController(cfg, "198.51.100.43", origin, Lookup, authUser: guestUser, sessionToken: guestToken, deviceId: $"streamflix-guest-{guestPass.Id}-1", includeOriginHeader: false);
            Assert.Equal(403, GetStatusCode(await guestCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest())));
            var guestFinish = await guestCtrl.ClientApiFinishPasskey(
                BuildSignedAssertionRequest(ecdsa, adultCred.Id, guestChallenge.ChallengeId, guestChallenge.ChallengeBase64Url, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(403, GetStatusCode(guestFinish));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(guestFinish, "code"));
            Assert.Equal(403, GetStatusCode(await guestCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest())));
            Assert.Equal(403, GetStatusCode(await guestCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest { StateId = "s", PollSecret = "p" })));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(guestChallenge.ChallengeId, "login", out _));
            Assert.False(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out _));

            // 2. Parallel burst against ClientApiFinishPasskey caps at 6 evaluations and locks IP + credential atomically.
            const int burstSize = 12;
            var challenges = Enumerable.Range(0, burstSize)
                .Select(_ => StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId))
                .ToArray();
            var badReqs = challenges
                .Select(ch => BuildSignedAssertionRequest(ecdsa, adultCred.Id, ch.ChallengeId, ch.ChallengeBase64Url, origin, rpId, signCount: 2, tamperSignature: true))
                .ToArray();

            var evaluations = 0;
            using var startGate = new ManualResetEventSlim(false);
            using var sixInFlight = new CountdownEvent(6);
            using var release = new ManualResetEventSlim(false);
            var tasks = Enumerable.Range(0, burstSize).Select(idx => Task.Factory.StartNew(async () =>
            {
                var ctrl = CreateController(
                    cfg,
                    burstIp,
                    origin,
                    getUserById: id =>
                    {
                        if (id != adultUser.Id)
                        {
                            return null;
                        }

                        if (Interlocked.Increment(ref evaluations) <= 6)
                        {
                            sixInFlight.Signal();
                        }

                        release.Wait(TimeSpan.FromSeconds(5));
                        return adultUser;
                    },
                    includeOriginHeader: false,
                    actionName: nameof(StreamFlixController.ClientApiFinishPasskey));
                startGate.Wait(TimeSpan.FromSeconds(5));
                var res = await ctrl.ClientApiFinishPasskey(badReqs[idx]).ConfigureAwait(false);
                return (Index: idx, Status: GetStatusCode(res), Code: GetBodyProperty(res, "code"), ErrorCode: GetBodyProperty(res, "errorCode"));
            }, TaskCreationOptions.LongRunning).Unwrap()).ToArray();

            startGate.Set();
            Assert.True(sixInFlight.Wait(TimeSpan.FromSeconds(5)));
            release.Set();
            var outcomes = await Task.WhenAll(tasks);

            Assert.Equal(6, evaluations);
            Assert.Equal(6, outcomes.Count(o => o.Status == 401 && o.Code == "passkey_invalid"));
            Assert.Equal(burstSize - 6, outcomes.Count(o => o.Status == 429 && o.Code == "login_locked" && o.ErrorCode == StreamFlixErrorCodes.LoginRateLimited));
            Assert.True(StreamFlixSessionService.IsLoginLockedOut(burstIpLockKey, out _));
            Assert.True(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out _));
            foreach (var rejected in outcomes.Where(o => o.Status == 429))
            {
                Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(challenges[rejected.Index].ChallengeId, "login", out _));
            }

            // Locked IP is also blocked at ClientApiBeginPasskey.
            var lockedBeginCtrl = CreateController(cfg, burstIp, origin, Lookup, includeOriginHeader: false, actionName: nameof(StreamFlixController.ClientApiBeginPasskey));
            var lockedBeginRes = await lockedBeginCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest());
            Assert.Equal(429, GetStatusCode(lockedBeginRes));
            Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, GetBodyProperty(lockedBeginRes, "errorCode"));
        }
        finally
        {
            StreamFlixSessionService.ResetLoginFailures(burstIpLockKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task ClientApi_V11Endpoints_EnforceMasterKillSwitch_ScopeGate_AndCorsOriginPolicy()
    {
        const string serverOrigin = "https://cinema.example.com";
        const string allowedOrigin = "https://tv.example.com";
        const string evilOrigin = "https://evil.example.net";
        var user = CreateTestUser("cors-user", isAdmin: true);
        User? Lookup(Guid id) => id == user.Id ? user : null;

        var cfg = new PluginConfiguration
        {
            EnableCustomClientApi = false,
            ClientApiAllowAuth = true,
            EnablePasskeys = true,
            PasskeyPublicOrigin = serverOrigin,
            CustomClientAllowedOrigins = new List<string> { allowedOrigin },
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "p1", Name = "Cors", JellyfinUserId = user.Id.ToString("N") },
            },
        };

        // 1. EnableCustomClientApi = false blocks every v1.1 route with 403 SF-API-901.
        var disabledCtrl = CreateController(cfg, "198.51.100.51", serverOrigin, Lookup, authUser: user, includeOriginHeader: false);
        AssertForbiddenCode(disabledCtrl.GetClientApiOpenApiSpec(), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(disabledCtrl.GetClientApiAuthConfig(), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(await disabledCtrl.GetClientApiCapabilities(), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(await disabledCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest()), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(await disabledCtrl.ClientApiFinishPasskey(new PasskeyLoginCompleteRequest()), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(await disabledCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest()), StreamFlixErrorCodes.ClientApiDisabled);
        AssertForbiddenCode(await disabledCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest()), StreamFlixErrorCodes.ClientApiDisabled);

        // 2. Unlisted cross-origin browser Origin is rejected with 403 SF-API-905 and zero ACAO header.
        cfg.EnableCustomClientApi = true;
        var evilCtrl = CreateController(cfg, "198.51.100.52", serverOrigin, Lookup, authUser: user, explicitOriginHeader: evilOrigin);
        AssertForbiddenCode(evilCtrl.GetClientApiOpenApiSpec(), StreamFlixErrorCodes.ClientApiOriginDenied);
        Assert.True(string.IsNullOrEmpty(evilCtrl.Response.Headers["Access-Control-Allow-Origin"].ToString()));
        AssertForbiddenCode(evilCtrl.GetClientApiAuthConfig(), StreamFlixErrorCodes.ClientApiOriginDenied);
        AssertForbiddenCode(await evilCtrl.GetClientApiCapabilities(), StreamFlixErrorCodes.ClientApiOriginDenied);
        AssertForbiddenCode(await evilCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest()), StreamFlixErrorCodes.ClientApiOriginDenied);
        AssertForbiddenCode(await evilCtrl.ClientApiFinishPasskey(new PasskeyLoginCompleteRequest()), StreamFlixErrorCodes.ClientApiOriginDenied);
        AssertForbiddenCode(await evilCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest()), StreamFlixErrorCodes.ClientApiOriginDenied);
        AssertForbiddenCode(await evilCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest()), StreamFlixErrorCodes.ClientApiOriginDenied);

        // 3. Explicitly allowlisted Origin succeeds on /openapi.json and sets exact ACAO + Vary: Origin + no-store headers.
        var okCorsCtrl = CreateController(cfg, "198.51.100.53", serverOrigin, Lookup, authUser: user, explicitOriginHeader: allowedOrigin, actionName: nameof(StreamFlixController.GetClientApiOpenApiSpec));
        var specRes = okCorsCtrl.GetClientApiOpenApiSpec();
        var content = Assert.IsType<ContentResult>(specRes);
        Assert.Equal("application/json; charset=utf-8", content.ContentType);
        Assert.Equal(allowedOrigin, okCorsCtrl.Response.Headers["Access-Control-Allow-Origin"].ToString());
        Assert.Equal("Origin", okCorsCtrl.Response.Headers["Vary"].ToString());
        Assert.Equal("cross-origin", okCorsCtrl.Response.Headers["Cross-Origin-Resource-Policy"].ToString());
        Assert.Contains("no-store", okCorsCtrl.Response.Headers["Cache-Control"].ToString(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal("nosniff", okCorsCtrl.Response.Headers["X-Content-Type-Options"].ToString());
        Assert.Equal("no-referrer", okCorsCtrl.Response.Headers["Referrer-Policy"].ToString());

        // 4. Disabling auth scope blocks /Auth/Passkey/* with 403 SF-API-903 while /openapi.json remains available.
        cfg.ClientApiAllowAuth = false;
        var scopeOffCtrl = CreateController(cfg, "198.51.100.54", serverOrigin, Lookup, includeOriginHeader: false);
        Assert.IsType<ContentResult>(scopeOffCtrl.GetClientApiOpenApiSpec());
        AssertForbiddenCode(await scopeOffCtrl.ClientApiBeginPasskey(new PasskeyLoginBeginRequest()), StreamFlixErrorCodes.ClientApiScopeDisabled);
        AssertForbiddenCode(await scopeOffCtrl.ClientApiFinishPasskey(new PasskeyLoginCompleteRequest()), StreamFlixErrorCodes.ClientApiScopeDisabled);
        AssertForbiddenCode(await scopeOffCtrl.ClientApiBeginPasskeyRelay(new PasskeyRelayLoginBeginRequest()), StreamFlixErrorCodes.ClientApiScopeDisabled);
        AssertForbiddenCode(await scopeOffCtrl.ClientApiPollPasskeyRelay(new PasskeyRelayPollRequest()), StreamFlixErrorCodes.ClientApiScopeDisabled);

        // 5. SameOriginGuard filter allows pre-auth POST from allowlisted origin to /Api/v1/Auth/Passkey/Begin and blocks evil origin with 403 SF-AUTH-112.
        var guard = new StreamFlixSameOriginGuardAttribute();
        var evilCtx = new DefaultHttpContext();
        evilCtx.Request.Method = HttpMethods.Post;
        evilCtx.Request.Path = "/StreamFlix/Api/v1/Auth/Passkey/Begin";
        evilCtx.Request.Host = new HostString("cinema.example.com");
        evilCtx.Request.Headers["Origin"] = evilOrigin;
        var evilExecuting = new ActionExecutingContext(
            new ActionContext(evilCtx, new RouteData(), new ActionDescriptor()),
            new List<IFilterMetadata>(),
            new Dictionary<string, object?>(),
            controller: null!);
        guard.OnActionExecuting(evilExecuting);
        var evilGuardObj = Assert.IsType<ObjectResult>(evilExecuting.Result);
        Assert.Equal(403, evilGuardObj.StatusCode);
        Assert.Equal(StreamFlixErrorCodes.CrossOriginForbidden, evilGuardObj.Value?.GetType().GetProperty("errorCode")?.GetValue(evilGuardObj.Value)?.ToString());

        Assert.True(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin(allowedOrigin, cfg.CustomClientAllowedOrigins));
        Assert.False(StreamFlixSameOriginGuardAttribute.IsExplicitlyAllowedClientOrigin(evilOrigin, cfg.CustomClientAllowedOrigins));
    }

    [Fact]
    public void ClientApi_OpenApiSpec_IsValidOpenApi31_MatchesEveryControllerRoute_AndLeaksZeroSecretsOrPaths()
    {
        const string secretSentinel = "OPENAPI_SENTINEL_SECRET_XYZ987";
        const string userSentinel = "openapi-sentinel-user";
        var cfg = new PluginConfiguration
        {
            EnableCustomClientApi = true,
            SessionSigningKey = secretSentinel,
            GoogleClientSecret = secretSentinel + "_g",
            OidcClientSecret = secretSentinel + "_o",
            SeerrApiKey = secretSentinel + "_s",
            WebhookSecretToken = secretSentinel + "_w",
            PasskeyPublicOrigin = "https://private-host.internal.example",
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "p-sentinel", Name = userSentinel, JellyfinUsername = userSentinel, GoogleAccountEmail = "secret@internal.example" },
            },
        };

        var ctrl = CreateController(cfg, "198.51.100.61", "https://cinema.example.com", includeOriginHeader: false, actionName: nameof(StreamFlixController.GetClientApiOpenApiSpec));
        var res = ctrl.GetClientApiOpenApiSpec();
        var content = Assert.IsType<ContentResult>(res);
        var json = content.Content;
        Assert.False(string.IsNullOrWhiteSpace(json));
        Assert.Contains("no-store", ctrl.Response.Headers["Cache-Control"].ToString(), StringComparison.OrdinalIgnoreCase);

        // 1. Zero secret, user data, host, or local filesystem path leaks.
        foreach (var forbidden in new[]
        {
            secretSentinel, userSentinel, "secret@internal.example", "private-host.internal.example",
            "/home/", "/Users/", "C:\\", "/var/lib/", "/etc/", Environment.UserName,
        })
        {
            if (!string.IsNullOrWhiteSpace(forbidden))
            {
                Assert.DoesNotContain(forbidden, json!, StringComparison.OrdinalIgnoreCase);
            }
        }

        using var doc = JsonDocument.Parse(json!);
        var root = doc.RootElement;

        // 2. Valid OpenAPI 3.1.0 top-level metadata and JSON Schema 2020-12 dialect.
        Assert.Equal("3.1.0", root.GetProperty("openapi").GetString());
        Assert.Equal("https://spec.openapis.org/oas/3.1/dialect/base", root.GetProperty("jsonSchemaDialect").GetString());
        Assert.Equal("1.1", root.GetProperty("info").GetProperty("version").GetString());
        Assert.Equal("GPL-3.0-or-later", root.GetProperty("info").GetProperty("license").GetProperty("identifier").GetString());
        Assert.Equal("/", root.GetProperty("servers")[0].GetProperty("url").GetString());

        // Zero legacy OpenAPI 3.0 "nullable" keywords anywhere in the 3.1 document.
        Assert.DoesNotContain("\"nullable\"", json!, StringComparison.Ordinal);

        // 3. Collect all internal $refs and assert every single one resolves locally inside #/components/*.
        var components = root.GetProperty("components");
        var schemas = components.GetProperty("schemas");
        var responses = components.GetProperty("responses");
        var securitySchemes = components.GetProperty("securitySchemes");
        Assert.True(securitySchemes.TryGetProperty("JellyfinToken", out _));
        Assert.True(securitySchemes.TryGetProperty("MediaBrowserAuth", out _));
        Assert.True(securitySchemes.TryGetProperty("StreamFlixSession", out _));

        var refs = new List<string>();
        CollectRefs(root, refs);
        Assert.NotEmpty(refs);
        foreach (var r in refs)
        {
            if (r.StartsWith("#/components/schemas/", StringComparison.Ordinal))
            {
                var name = r.Substring("#/components/schemas/".Length);
                Assert.True(schemas.TryGetProperty(name, out _), $"Broken schema $ref: {r}");
            }
            else if (r.StartsWith("#/components/responses/", StringComparison.Ordinal))
            {
                var name = r.Substring("#/components/responses/".Length);
                Assert.True(responses.TryGetProperty(name, out _), $"Broken response $ref: {r}");
            }
            else
            {
                Assert.Fail($"Unexpected external or unsupported $ref in self-contained OpenAPI spec: {r}");
            }
        }

        // 4. 1:1 reflection route parity between StreamFlixController [Http*] Api/v1/* routes and OpenAPI paths!
        var controllerRoutes = new HashSet<string>(StringComparer.Ordinal);
        foreach (var method in typeof(StreamFlixController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            foreach (var attr in method.GetCustomAttributes<HttpMethodAttribute>(inherit: false))
            {
                if (attr is HttpOptionsAttribute || string.IsNullOrWhiteSpace(attr.Template))
                {
                    continue;
                }

                if (!attr.Template.StartsWith("Api/v1/", StringComparison.Ordinal))
                {
                    continue;
                }

                var normalizedPath = "/StreamFlix/" + Regex.Replace(attr.Template, @"\{([^}:]+):[^}]+\}", "{$1}");
                foreach (var verb in attr.HttpMethods)
                {
                    controllerRoutes.Add($"{verb.ToLowerInvariant()} {normalizedPath}");
                }
            }
        }

        var specRoutes = new HashSet<string>(StringComparer.Ordinal);
        var operationIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var pathProp in root.GetProperty("paths").EnumerateObject())
        {
            var pathKey = pathProp.Name;
            Assert.StartsWith("/StreamFlix/Api/v1/", pathKey, StringComparison.Ordinal);
            var expectedPathParams = Regex.Matches(pathKey, @"\{([^}]+)\}").Select(m => m.Groups[1].Value).ToHashSet(StringComparer.Ordinal);

            foreach (var opProp in pathProp.Value.EnumerateObject())
            {
                specRoutes.Add($"{opProp.Name.ToLowerInvariant()} {pathKey}");
                var opObj = opProp.Value;
                var opId = opObj.GetProperty("operationId").GetString();
                Assert.False(string.IsNullOrWhiteSpace(opId));
                Assert.True(operationIds.Add(opId!), $"Duplicate operationId in OpenAPI spec: {opId}");
                Assert.True(opObj.GetProperty("responses").TryGetProperty("200", out _), $"Operation {opId} missing 200 response.");

                // Every {param} in path template must be declared in parameters with in=path, required=true.
                var declaredPathParams = opObj.TryGetProperty("parameters", out var parms)
                    ? parms.EnumerateArray()
                        .Where(p => string.Equals(p.GetProperty("in").GetString(), "path", StringComparison.Ordinal) && p.GetProperty("required").GetBoolean())
                        .Select(p => p.GetProperty("name").GetString()!)
                        .ToHashSet(StringComparer.Ordinal)
                    : new HashSet<string>(StringComparer.Ordinal);
                Assert.Equal(expectedPathParams, declaredPathParams);
            }
        }

        var missingFromSpec = controllerRoutes.Except(specRoutes).OrderBy(x => x).ToList();
        var extraInSpec = specRoutes.Except(controllerRoutes).OrderBy(x => x).ToList();
        Assert.Empty(missingFromSpec);
        Assert.Empty(extraInSpec);

        // Spot-check key v1.1 routes exist in spec.
        Assert.Contains("get /StreamFlix/Api/v1/openapi.json", specRoutes);
        Assert.Contains("post /StreamFlix/Api/v1/Auth/Passkey/Begin", specRoutes);
        Assert.Contains("post /StreamFlix/Api/v1/Auth/Passkey/Finish", specRoutes);
        Assert.Contains("post /StreamFlix/Api/v1/Auth/Passkey/Relay/Begin", specRoutes);
        Assert.Contains("post /StreamFlix/Api/v1/Auth/Passkey/Relay/Poll", specRoutes);
        Assert.Contains("get /StreamFlix/Api/v1/Seerr/Discover", specRoutes);
        Assert.Contains("get /StreamFlix/Api/v1/Seerr/Similar/{mediaType}/{tmdbId}", specRoutes);
        Assert.Contains("get /StreamFlix/Api/v1/Seerr/Collection/{collectionId}", specRoutes);
        Assert.True(root.GetProperty("paths").GetProperty("/StreamFlix/Api/v1/Seerr/Discover").GetProperty("get").GetProperty("responses").TryGetProperty("504", out _));
        Assert.False(schemas.GetProperty("PasskeyFinishRequest").GetProperty("properties").TryGetProperty("relayStateId", out _));
    }

    // ------------------------------------------------------------------
    // Test helpers
    // ------------------------------------------------------------------

    private static void CollectRefs(JsonElement element, List<string> refs)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var prop in element.EnumerateObject())
                {
                    if (string.Equals(prop.Name, "$ref", StringComparison.Ordinal) && prop.Value.ValueKind == JsonValueKind.String)
                    {
                        refs.Add(prop.Value.GetString()!);
                    }
                    else
                    {
                        CollectRefs(prop.Value, refs);
                    }
                }

                break;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    CollectRefs(item, refs);
                }

                break;
        }
    }

    private static void AssertForbiddenCode(ActionResult<object> res, string expectedErrorCode)
    {
        Assert.Equal(403, GetStatusCode(res));
        Assert.Equal(expectedErrorCode, GetBodyProperty(res, "errorCode"));
    }

    private static void AssertForbiddenCode(IActionResult res, string expectedErrorCode)
    {
        var obj = Assert.IsType<ObjectResult>(res);
        Assert.Equal(403, obj.StatusCode);
        var actual = obj.Value?.GetType().GetProperty("errorCode")?.GetValue(obj.Value)?.ToString();
        Assert.Equal(expectedErrorCode, actual);
    }

    private static int GetStatusCode(ActionResult<object> actionResult)
    {
        if (actionResult.Result is ObjectResult obj)
        {
            return obj.StatusCode ?? 200;
        }

        if (actionResult.Result is StatusCodeResult sc)
        {
            return sc.StatusCode;
        }

        return 200;
    }

    private static string? GetBodyProperty(ActionResult<object> actionResult, string propertyName)
    {
        var value = (actionResult.Result as ObjectResult)?.Value ?? actionResult.Value;
        return value?.GetType().GetProperty(propertyName)?.GetValue(value)?.ToString();
    }

    private static JsonDocument SerializeBody(ActionResult<object> actionResult)
    {
        var value = (actionResult.Result as ObjectResult)?.Value ?? actionResult.Value;
        Assert.NotNull(value);
        return JsonDocument.Parse(JsonSerializer.Serialize(value));
    }

    private static User CreateTestUser(string username, bool isAdmin = false)
    {
        var user = new User(username, "default", "default");
        if (isAdmin)
        {
            var permsProp = typeof(User).GetProperty("Permissions")!;
            var permType = permsProp.PropertyType.GetGenericArguments()[0];
            var kindType = permType.GetConstructors()[0].GetParameters()[0].ParameterType;
            var perms = permsProp.GetValue(user)!;
            perms.GetType().GetMethod("Add")!.Invoke(perms, new[] { Activator.CreateInstance(permType, Enum.Parse(kindType, "IsAdministrator"), true) });
        }

        return user;
    }

    private static PluginConfiguration CreatePasskeyClientApiConfig(string origin, User user, StreamFlixPasskeyCredential credential) => new()
    {
        SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
        SessionLifetimeDays = 7,
        SessionVersion = 1,
        EnableCustomClientApi = true,
        ClientApiAllowAuth = true,
        EnablePasskeys = true,
        PasskeyPublicOrigin = origin,
        Profiles = new List<StreamFlixProfileConfig>
        {
            new()
            {
                Id = credential.ProfileId,
                Name = user.Username,
                JellyfinUserId = user.Id.ToString("N"),
                JellyfinUsername = user.Username,
                IsKids = false,
            },
        },
        Passkeys = new List<StreamFlixPasskeyCredential> { credential },
    };

    private static StreamFlixController CreateController(
        PluginConfiguration config,
        string remoteIp,
        string serverOrigin,
        Func<Guid, User?>? getUserById = null,
        User? authUser = null,
        string? sessionToken = null,
        string? deviceId = null,
        bool includeOriginHeader = true,
        string? explicitOriginHeader = null,
        List<AuthenticationRequest>? capturedAuthRequests = null,
        string? actionName = null)
    {
        var userManager = DispatchProxy.Create<IUserManager, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        ((StreamFlixCoreTests.FakeLibraryManagerProxy)(object)userManager).Handler = (m, args) =>
        {
            if (m.Name == nameof(IUserManager.GetUserById) && args is { Length: 1 } && args[0] is Guid id)
            {
                return getUserById?.Invoke(id);
            }

            return null;
        };

        var userDataManager = DispatchProxy.Create<IUserDataManager, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        var sessionManager = DispatchProxy.Create<ISessionManager, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        ((StreamFlixCoreTests.FakeLibraryManagerProxy)(object)sessionManager).Handler = (m, args) =>
        {
            if (m.Name == nameof(ISessionManager.AuthenticateDirect))
            {
                if (capturedAuthRequests != null && args is { Length: 1 } && args[0] is AuthenticationRequest req)
                {
                    capturedAuthRequests.Add(req);
                }

                return Task.FromResult(new AuthenticationResult { AccessToken = "jf-tok-clientapi" });
            }

            return null;
        };

        var appHost = DispatchProxy.Create<IServerApplicationHost, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        ((StreamFlixCoreTests.FakeLibraryManagerProxy)(object)appHost).Handler = (m, _) => m.Name switch
        {
            "get_SystemId" => "srv-clientapi",
            "get_FriendlyName" => "StreamFlix Test Server",
            _ => null,
        };

        var libraryManager = DispatchProxy.Create<ILibraryManager, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        var authContext = DispatchProxy.Create<IAuthorizationContext, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        ((StreamFlixCoreTests.FakeLibraryManagerProxy)(object)authContext).Handler = (m, _) =>
        {
            if (m.Name == nameof(IAuthorizationContext.GetAuthorizationInfo))
            {
                return Task.FromResult(new AuthorizationInfo
                {
                    IsAuthenticated = authUser != null,
                    User = authUser,
                    Token = authUser != null ? "jf-auth-tok" : null,
                    DeviceId = deviceId ?? (authUser != null ? "sf-client-test-dev" : null),
                });
            }

            return null;
        };

        var uri = new Uri(serverOrigin);
        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = IPAddress.Parse(remoteIp);
        ctx.Request.Scheme = uri.Scheme;
        ctx.Request.Host = uri.IsDefaultPort ? new HostString(uri.Host) : new HostString(uri.Host, uri.Port);
        if (!string.IsNullOrEmpty(explicitOriginHeader))
        {
            ctx.Request.Headers["Origin"] = explicitOriginHeader;
        }
        else if (includeOriginHeader)
        {
            ctx.Request.Headers["Origin"] = serverOrigin;
        }

        if (!string.IsNullOrEmpty(sessionToken))
        {
            ctx.Request.Headers[StreamFlixSessionService.HeaderName] = sessionToken;
        }

        var controllerContext = new ControllerContext { HttpContext = ctx };
        if (!string.IsNullOrEmpty(actionName))
        {
            controllerContext.ActionDescriptor = new ControllerActionDescriptor { ActionName = actionName };
        }

        var controller = new StreamFlixController(
            userManager,
            userDataManager,
            sessionManager,
            appHost,
            libraryManager,
            authContext,
            NullLogger<StreamFlixController>.Instance)
        {
            ControllerContext = controllerContext,
        };
        controller.SetConfigForTests(config);
        return controller;
    }

    private static StreamFlixPasskeyCredential CreateStoredEs256Credential(
        ECDsa ecdsa,
        string origin,
        string rpId,
        uint signCount,
        string profileId,
        string userId)
    {
        var credId = RandomNumberGenerator.GetBytes(24);
        var chal = StreamFlixWebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var cd = BuildClientDataJson("webauthn.create", chal, origin);
        var auth = BuildRegistrationAuthData(rpId, 0x01 | 0x04 | 0x40, signCount, credId, EncodeCoseEs256Key(ecdsa));
        var reg = StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(cd),
            StreamFlixWebAuthnService.Base64UrlEncode(EncodeAttestationObject(auth)),
            chal,
            origin,
            rpId);
        Assert.True(reg.Ok, reg.ErrorDetail);
        return new StreamFlixPasskeyCredential
        {
            Id = reg.Value!.CredentialIdBase64Url,
            ProfileId = profileId,
            JellyfinUserId = userId,
            PublicKeySpkiBase64 = reg.Value.PublicKeySpkiBase64,
            Algorithm = reg.Value.Algorithm,
            SignCount = signCount,
            RpId = rpId,
        };
    }

    private static PasskeyLoginCompleteRequest BuildSignedAssertionRequest(
        ECDsa ecdsa,
        string credentialId,
        string challengeId,
        string challengeB64,
        string origin,
        string rpId,
        uint signCount,
        bool tamperSignature)
    {
        var clientData = BuildClientDataJson("webauthn.get", challengeB64, origin);
        var authData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: signCount);
        var payload = authData.Concat(SHA256.HashData(clientData)).ToArray();
        var signature = ecdsa.SignData(payload, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        if (tamperSignature)
        {
            signature[signature.Length - 1] ^= 0xFF;
        }

        return new PasskeyLoginCompleteRequest
        {
            ChallengeId = challengeId,
            CredentialId = credentialId,
            ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(clientData),
            AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(authData),
            Signature = StreamFlixWebAuthnService.Base64UrlEncode(signature),
        };
    }

    private static byte[] BuildClientDataJson(string type, string challengeBase64Url, string origin) =>
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            type,
            challenge = challengeBase64Url,
            origin,
            crossOrigin = false,
        }));

    private static byte[] BuildRegistrationAuthData(string rpId, byte flags, uint signCount, byte[] credId, byte[] cosePublicKey)
    {
        using var ms = new MemoryStream();
        ms.Write(SHA256.HashData(Encoding.UTF8.GetBytes(rpId)));
        ms.WriteByte(flags);
        var sc = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(sc, signCount);
        ms.Write(sc);
        ms.Write(new byte[16]);
        var len = new byte[2];
        BinaryPrimitives.WriteUInt16BigEndian(len, (ushort)credId.Length);
        ms.Write(len);
        ms.Write(credId);
        ms.Write(cosePublicKey);
        return ms.ToArray();
    }

    private static byte[] BuildAssertionAuthData(string rpId, byte flags, uint signCount)
    {
        using var ms = new MemoryStream();
        ms.Write(SHA256.HashData(Encoding.UTF8.GetBytes(rpId)));
        ms.WriteByte(flags);
        var sc = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(sc, signCount);
        ms.Write(sc);
        return ms.ToArray();
    }

    private static byte[] EncodeAttestationObject(byte[] authData)
    {
        using var ms = new MemoryStream();
        WriteCborHead(ms, 5, 3);
        WriteCborText(ms, "fmt");
        WriteCborText(ms, "none");
        WriteCborText(ms, "attStmt");
        WriteCborHead(ms, 5, 0);
        WriteCborText(ms, "authData");
        WriteCborBytes(ms, authData);
        return ms.ToArray();
    }

    private static byte[] EncodeCoseEs256Key(ECDsa ecdsa)
    {
        var p = ecdsa.ExportParameters(includePrivateParameters: false);
        using var ms = new MemoryStream();
        WriteCborHead(ms, 5, 5);
        WriteCborInt(ms, 1); WriteCborInt(ms, 2);
        WriteCborInt(ms, 3); WriteCborInt(ms, StreamFlixWebAuthnService.AlgEs256);
        WriteCborInt(ms, -1); WriteCborInt(ms, 1);
        WriteCborInt(ms, -2); WriteCborBytes(ms, p.Q.X!);
        WriteCborInt(ms, -3); WriteCborBytes(ms, p.Q.Y!);
        return ms.ToArray();
    }

    private static void WriteCborHead(Stream s, int majorType, ulong arg)
    {
        var prefix = (byte)(majorType << 5);
        if (arg < 24)
        {
            s.WriteByte((byte)(prefix | arg));
        }
        else if (arg <= byte.MaxValue)
        {
            s.WriteByte((byte)(prefix | 24));
            s.WriteByte((byte)arg);
        }
        else if (arg <= ushort.MaxValue)
        {
            s.WriteByte((byte)(prefix | 25));
            var b = new byte[2];
            BinaryPrimitives.WriteUInt16BigEndian(b, (ushort)arg);
            s.Write(b);
        }
        else
        {
            s.WriteByte((byte)(prefix | 26));
            var b = new byte[4];
            BinaryPrimitives.WriteUInt32BigEndian(b, (uint)arg);
            s.Write(b);
        }
    }

    private static void WriteCborInt(Stream s, long value)
    {
        if (value >= 0)
        {
            WriteCborHead(s, 0, (ulong)value);
        }
        else
        {
            WriteCborHead(s, 1, (ulong)(-1L - value));
        }
    }

    private static void WriteCborBytes(Stream s, byte[] bytes)
    {
        WriteCborHead(s, 2, (ulong)bytes.Length);
        s.Write(bytes);
    }

    private static void WriteCborText(Stream s, string text)
    {
        var bytes = Encoding.UTF8.GetBytes(text);
        WriteCborHead(s, 3, (ulong)bytes.Length);
        s.Write(bytes);
    }
}
