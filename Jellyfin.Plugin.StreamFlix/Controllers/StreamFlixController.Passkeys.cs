using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Mime;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Authentication;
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

// Native WebAuthn / FIDO2 Passkeys (Registration, Passwordless Login, Self/Admin Revocation)
public partial class StreamFlixController
{
    private const string PasskeyFlowRegister = "register";
    private const string PasskeyFlowLogin = "login";

    [HttpGet("Passkeys")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ListMyPasskeys([FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var resolveErr = TryResolveCallerOwnPasskeyProfile(config, caller, profileId, out var profile, out _);
        if (resolveErr != null)
        {
            return resolveErr;
        }

        var originOk = TryResolvePasskeyOriginAndRpId(config, out var resolvedOrigin, out var resolvedRpId);
        var mine = (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
            .Where(pk => pk != null && string.Equals(pk.ProfileId, profile!.Id, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(pk => pk.LastUsedAtUtc ?? pk.CreatedAtUtc ?? string.Empty, StringComparer.Ordinal)
            .Select(ProjectPasskeyPublic)
            .ToList();

        return Ok(new
        {
            enablePasskeys = config.EnablePasskeys,
            originSupported = originOk,
            resolvedOrigin = originOk ? resolvedOrigin : string.Empty,
            rpId = originOk ? resolvedRpId : string.Empty,
            profileId = profile!.Id,
            profileName = profile.Name,
            requiresPin = StreamFlixSessionService.IsConfiguredPin(profile.PinCode),
            maxPerProfile = StreamFlixWebAuthnService.MaxPasskeysPerProfile,
            passkeys = mine,
        });
    }

    [HttpGet("Admin/Passkeys")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ListAllPasskeysAdmin()
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!IsEffectiveActiveAdmin(caller))
        {
            return StatusCode(403, new { code = "admin_required", message = "Only a Jellyfin administrator can view server passkeys." });
        }

        var originOk = TryResolvePasskeyOriginAndRpId(config, out var resolvedOrigin, out var resolvedRpId);
        var profileNameById = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Where(p => p != null && !string.IsNullOrWhiteSpace(p.Id))
            .GroupBy(p => p.Id, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First().Name, StringComparer.OrdinalIgnoreCase);

        var all = (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
            .Where(pk => pk != null)
            .OrderByDescending(pk => pk.LastUsedAtUtc ?? pk.CreatedAtUtc ?? string.Empty, StringComparer.Ordinal)
            .Select(pk => new
            {
                id = pk.Id,
                profileId = pk.ProfileId,
                profileName = profileNameById.TryGetValue(pk.ProfileId ?? string.Empty, out var pn) ? pn : "Profile",
                label = StreamFlixWebAuthnService.NormalizePasskeyLabel(pk.Label),
                rpId = pk.RpId,
                algorithm = pk.Algorithm,
                createdAtUtc = pk.CreatedAtUtc,
                lastUsedAtUtc = pk.LastUsedAtUtc,
            })
            .ToList();

        return Ok(new
        {
            enablePasskeys = config.EnablePasskeys,
            passkeyPublicOrigin = config.PasskeyPublicOrigin ?? string.Empty,
            originSupported = originOk,
            resolvedOrigin = originOk ? resolvedOrigin : string.Empty,
            rpId = originOk ? resolvedRpId : string.Empty,
            passkeys = all,
        });
    }

    [HttpPost("Passkeys/Register/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(8_192)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyRegistration([FromBody] PasskeyRegisterBeginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnablePasskeys)
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_disabled",
                errorCode = StreamFlixErrorCodes.PasskeyDisabled,
                message = "Passkeys are currently disabled in StreamFlix settings.",
            });
        }

        var rateKey = "pk_reg_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 15, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var resolveErr = TryResolveCallerOwnPasskeyProfile(config, caller, request?.ProfileId, out var profile, out var linkedUser);
        if (resolveErr != null)
        {
            return resolveErr;
        }

        var pinErr = CheckPin(profile!, request?.CurrentPin ?? string.Empty);
        if (pinErr != null)
        {
            return pinErr;
        }

        if (!TryResolvePasskeyOriginAndRpId(config, out var expectedOrigin, out var rpId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_https_required",
                errorCode = StreamFlixErrorCodes.PasskeyOriginRequired,
                message = "Passkeys require HTTPS (or localhost for local testing). Configure HTTPS or set a Passkey Public Origin in StreamFlix Admin settings.",
            });
        }

        var existingList = config.Passkeys ?? new List<StreamFlixPasskeyCredential>();
        var profileCount = existingList.Count(pk => pk != null && string.Equals(pk.ProfileId, profile!.Id, StringComparison.OrdinalIgnoreCase));
        if (profileCount >= StreamFlixWebAuthnService.MaxPasskeysPerProfile
            || existingList.Count >= StreamFlixWebAuthnService.MaxPasskeysGlobal)
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_limit_reached",
                message = $"Passkey limit reached ({StreamFlixWebAuthnService.MaxPasskeysPerProfile} per profile). Remove an old passkey first.",
            });
        }

        var challenge = StreamFlixWebAuthnService.CreateChallenge(
            PasskeyFlowRegister,
            expectedOrigin,
            rpId,
            profile!.Id,
            linkedUser!.Id.ToString("N"));

        var brandName = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var userHandle = StreamFlixWebAuthnService.Base64UrlEncode(Encoding.UTF8.GetBytes("sf:" + profile.Id));
        var excludeIds = existingList
            .Where(pk => pk != null
                && string.Equals(pk.ProfileId, profile.Id, StringComparison.OrdinalIgnoreCase)
                && string.Equals(pk.RpId, rpId, StringComparison.OrdinalIgnoreCase))
            .Select(pk => new { type = "public-key", id = pk.Id })
            .ToList();

        return Ok(new
        {
            ok = true,
            challengeId = challenge.ChallengeId,
            publicKey = new
            {
                challenge = challenge.ChallengeBase64Url,
                rp = new { id = rpId, name = brandName },
                user = new
                {
                    id = userHandle,
                    name = string.IsNullOrWhiteSpace(linkedUser.Username) ? profile.Name : linkedUser.Username,
                    displayName = profile.Name,
                },
                pubKeyCredParams = new[]
                {
                    new { type = "public-key", alg = StreamFlixWebAuthnService.AlgEs256 },
                    new { type = "public-key", alg = StreamFlixWebAuthnService.AlgRs256 },
                },
                timeout = 120000,
                attestation = "none",
                authenticatorSelection = new
                {
                    residentKey = "required",
                    requireResidentKey = true,
                    userVerification = "required",
                },
                excludeCredentials = excludeIds,
            },
        });
    }

    [HttpPost("Passkeys/Register/Complete")]
    [AllowAnonymous]
    [RequestSizeLimit(32_768)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CompletePasskeyRegistration([FromBody] PasskeyRegisterCompleteRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnablePasskeys)
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_disabled",
                errorCode = StreamFlixErrorCodes.PasskeyDisabled,
                message = "Passkeys are currently disabled in StreamFlix settings.",
            });
        }

        var rateKey = "pk_reg_complete|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 15, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Guest Pass sessions cannot use passkeys." });
        }

        if (IsCallerKidsPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Kids profiles cannot register or use passkeys.",
            });
        }

        if (request == null || string.IsNullOrWhiteSpace(request.ChallengeId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Missing passkey registration payload.",
            });
        }

        if (!StreamFlixWebAuthnService.TryConsumeChallenge(request.ChallengeId, PasskeyFlowRegister, out var challenge) || challenge == null)
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey setup expired. Please start again.",
            });
        }

        var resolveErr = TryResolveCallerOwnPasskeyProfile(config, caller, challenge.ProfileId, out var profile, out var linkedUser);
        if (resolveErr != null)
        {
            return resolveErr;
        }

        if (!string.Equals(profile!.Id, challenge.ProfileId, StringComparison.Ordinal)
            || !string.Equals(linkedUser!.Id.ToString("N"), challenge.JellyfinUserId, StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey challenge does not match the active profile.",
            });
        }

        if (!DoesRequestOriginMatchExpected(challenge.ExpectedOrigin))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Request origin did not match the passkey ceremony origin.",
            });
        }

        var verified = StreamFlixWebAuthnService.VerifyRegistration(
            request.ClientDataJson,
            request.AttestationObject,
            challenge.ChallengeBase64Url,
            challenge.ExpectedOrigin,
            challenge.RpId);
        if (!verified.Ok || verified.Value == null)
        {
            _logger.LogWarning("StreamFlix: passkey registration verification failed for profile '{ProfileId}': {Reason}", profile.Id, verified.ErrorDetail);
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Could not verify the passkey from this authenticator. Ensure biometric or PIN verification is enabled on your device.",
            });
        }

        var label = StreamFlixWebAuthnService.NormalizePasskeyLabel(request.Label, "Passkey");
        var nowIso = DateTime.UtcNow.ToString("O");
        var newCred = new StreamFlixPasskeyCredential
        {
            Id = verified.Value.CredentialIdBase64Url,
            ProfileId = profile.Id,
            JellyfinUserId = linkedUser.Id.ToString("N"),
            Label = label,
            RpId = verified.Value.RpId,
            Algorithm = verified.Value.Algorithm,
            PublicKeySpkiBase64 = verified.Value.PublicKeySpkiBase64,
            SignCount = verified.Value.SignCount,
            CreatedAtUtc = nowIso,
            LastUsedAtUtc = null,
        };

        List<object> updatedProfilePasskeys;
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var currentProfile = FindProfile(config, profile.Id);
            var configuredOriginConflict = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
                && (!StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out var liveCfgRpId)
                    || !string.Equals(liveCfgRpId, newCred.RpId, StringComparison.OrdinalIgnoreCase));
            if (!config.EnablePasskeys
                || configuredOriginConflict
                || currentProfile == null
                || currentProfile.IsKids
                || IsJellyfinUserKidsProfile(config, linkedUser.Id)
                || !IsProfileLinkedToUserId(currentProfile, linkedUser.Id))
            {
                return StatusCode(403, new
                {
                    ok = false,
                    code = "passkey_invalid",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "Profile is no longer eligible for passkey registration.",
                });
            }

            var list = new List<StreamFlixPasskeyCredential>(config.Passkeys ?? new List<StreamFlixPasskeyCredential>());
            if (list.Any(pk => pk != null && string.Equals(pk.Id, newCred.Id, StringComparison.Ordinal)))
            {
                return Conflict(new
                {
                    ok = false,
                    code = "passkey_invalid",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "This passkey is already registered.",
                });
            }

            var profCount = list.Count(pk => pk != null && string.Equals(pk.ProfileId, currentProfile.Id, StringComparison.OrdinalIgnoreCase));
            if (profCount >= StreamFlixWebAuthnService.MaxPasskeysPerProfile
                || list.Count >= StreamFlixWebAuthnService.MaxPasskeysGlobal)
            {
                return BadRequest(new
                {
                    ok = false,
                    code = "passkey_limit_reached",
                    message = $"Passkey limit reached ({StreamFlixWebAuthnService.MaxPasskeysPerProfile} per profile).",
                });
            }

            list.Add(newCred);
            config.Passkeys = list;
            updatedProfilePasskeys = list
                .Where(pk => pk != null && string.Equals(pk.ProfileId, currentProfile.Id, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(pk => pk.LastUsedAtUtc ?? pk.CreatedAtUtc ?? string.Empty, StringComparer.Ordinal)
                .Select(ProjectPasskeyPublic)
                .ToList();
            Plugin.Instance?.SaveConfiguration();
        }
        finally
        {
            SyncLock.Release();
        }

        _logger.LogInformation("StreamFlix: registered passkey '{Label}' (alg {Alg}) for profile '{ProfileId}'.", StreamFlixSessionService.SanitizeForLog(label), newCred.Algorithm, profile.Id);
        return Ok(new
        {
            ok = true,
            passkey = ProjectPasskeyPublic(newCred),
            passkeys = updatedProfilePasskeys,
        });
    }

    [HttpPost("Passkeys/Login/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyLogin([FromBody] PasskeyLoginBeginRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnablePasskeys)
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_disabled",
                errorCode = StreamFlixErrorCodes.PasskeyDisabled,
                message = "Passkey sign-in is disabled on this server.",
            });
        }

        var clientKey = StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        var rateKey = "pk_login_begin|" + clientKey;
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 30, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsKidsOrGuestPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Passkeys cannot be used from a Kids or Guest Pass session.",
            });
        }

        if (StreamFlixSessionService.IsLoginLockedOut(BuildPasskeyIpLockKey(clientKey), out var lockRetry))
        {
            return BuildPasskeyRateLimited(lockRetry);
        }

        if (!TryResolvePasskeyOriginAndRpId(config, out var expectedOrigin, out var rpId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_https_required",
                errorCode = StreamFlixErrorCodes.PasskeyOriginRequired,
                message = "Passkeys require HTTPS (or localhost for local testing).",
            });
        }

        var challenge = StreamFlixWebAuthnService.CreateChallenge(PasskeyFlowLogin, expectedOrigin, rpId);
        return Ok(new
        {
            ok = true,
            challengeId = challenge.ChallengeId,
            publicKey = new
            {
                challenge = challenge.ChallengeBase64Url,
                rpId,
                timeout = 120000,
                userVerification = "required",
            },
        });
    }

    [HttpPost("Passkeys/Login/Complete")]
    [AllowAnonymous]
    [RequestSizeLimit(32_768)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CompletePasskeyLogin([FromBody] PasskeyLoginCompleteRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        if (!config.EnablePasskeys)
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "passkey_disabled",
                errorCode = StreamFlixErrorCodes.PasskeyDisabled,
                message = "Passkey sign-in is disabled on this server.",
            });
        }

        var clientKey = StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        var rateKey = "pk_login_complete|" + clientKey;
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsKidsOrGuestPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                verified = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Passkeys cannot be used from a Kids or Guest Pass session.",
            });
        }

        var ipLockKey = BuildPasskeyIpLockKey(clientKey);
        var rawCredId = (request?.CredentialId ?? string.Empty).Trim();
        var credLockKey = BuildPasskeyCredentialLockKey(rawCredId);
        using var attempt = StreamFlixSessionService.TryReserveLoginAttempt(ipLockKey, credLockKey, out var lockRetry);
        if (!attempt.Allowed)
        {
            return BuildPasskeyRateLimited(lockRetry);
        }

        ActionResult<object> FailGeneric(string logIdentity)
        {
            attempt.RecordFailure();
            LogFail2BanAuthDenied(logIdentity, config);
            return StatusCode(401, new
            {
                verified = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey sign-in could not be verified. Please try again.",
            });
        }

        var payload = request ?? new PasskeyLoginCompleteRequest();
        if (!StreamFlixWebAuthnService.TryConsumeChallenge(payload.ChallengeId, PasskeyFlowLogin, out var challenge) || challenge == null)
        {
            return FailGeneric("passkey-challenge");
        }

        if (!DoesRequestOriginMatchExpected(challenge.ExpectedOrigin))
        {
            return FailGeneric("passkey-origin");
        }

        var matchedCred = rawCredId.Length > 0 && rawCredId.Length <= 1500
            ? (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
                .FirstOrDefault(pk => pk != null && string.Equals(pk.Id, rawCredId, StringComparison.Ordinal))
            : null;
        if (matchedCred == null)
        {
            return FailGeneric("passkey-unknown");
        }

        var profile = FindProfile(config, matchedCred.ProfileId);
        if (profile == null
            || profile.IsKids
            || string.IsNullOrWhiteSpace(profile.JellyfinUserId)
            || !Guid.TryParse(profile.JellyfinUserId, out var linkedUid)
            || linkedUid == Guid.Empty
            || !Guid.TryParse(matchedCred.JellyfinUserId, out var credUid)
            || linkedUid != credUid)
        {
            return FailGeneric("passkey-profile");
        }

        var user = _userManager.GetUserById(linkedUid);
        if (user == null
            || StreamFlixStartupTask.IsUserDisabledCompat(user)
            || IsJellyfinUserKidsProfile(config, user.Id))
        {
            return FailGeneric("passkey-user-disabled");
        }

        var userIsAdmin = StreamFlixStartupTask.IsUserAdminCompat(user);
        var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!userIsAdmin && !IsJellyfinUserAllowedStandardLogin(user, isLocalLan))
        {
            return FailGeneric("passkey-remote-denied");
        }

        var verified = StreamFlixWebAuthnService.VerifyAssertion(
            matchedCred,
            payload.ClientDataJson,
            payload.AuthenticatorData,
            payload.Signature,
            challenge.ChallengeBase64Url,
            challenge.ExpectedOrigin,
            challenge.RpId);
        if (!verified.Ok || verified.Value == null)
        {
            if (string.Equals(verified.ErrorCode, "passkey_clone_detected", StringComparison.Ordinal))
            {
                _logger.LogWarning(
                    "StreamFlix: rejected passkey login for profile '{ProfileId}' due to signCount rollback (possible cloned authenticator).",
                    profile.Id);
            }

            return FailGeneric("passkey-verify");
        }

        // Re-check signCount and persist monotonically under SyncLock so concurrent assertions cannot race.
        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var liveCred = (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
                .FirstOrDefault(pk => pk != null && string.Equals(pk.Id, matchedCred.Id, StringComparison.Ordinal));
            var liveProfile = FindProfile(config, profile.Id);
            var originChangedUnderLock = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
                && (!StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out var liveCfgRpId)
                    || !string.Equals(liveCfgRpId, liveCred?.RpId, StringComparison.OrdinalIgnoreCase));
            if (!config.EnablePasskeys
                || originChangedUnderLock
                || liveCred == null
                || !string.Equals(liveCred.RpId, challenge.RpId, StringComparison.OrdinalIgnoreCase)
                || liveProfile == null
                || liveProfile.IsKids
                || IsJellyfinUserKidsProfile(config, linkedUid)
                || !IsProfileLinkedToUserId(liveProfile, linkedUid))
            {
                return FailGeneric("passkey-revoked");
            }

            if (!StreamFlixWebAuthnService.IsSignCountValid(liveCred.SignCount, verified.Value.NewSignCount))
            {
                _logger.LogWarning(
                    "StreamFlix: rejected concurrent passkey login for profile '{ProfileId}' due to signCount rollback.",
                    liveProfile.Id);
                return FailGeneric("passkey-clone");
            }

            liveCred.SignCount = verified.Value.NewSignCount;
            liveCred.LastUsedAtUtc = DateTime.UtcNow.ToString("O");
            Plugin.Instance?.SaveConfiguration();
            profile = liveProfile;
        }
        finally
        {
            SyncLock.Release();
        }

        attempt.RecordSuccess();

        var session = StreamFlixSessionService.IssuePasskeySession(
            config,
            userIsAdmin,
            user.Id.ToString("N"),
            user.Username ?? profile.Name,
            profile.Id,
            matchedCred.Id,
            out var sessionToken);

        var safeApp = NormalizeAuthDeviceField(payload.AppName, "Jellyfin Web", 64);
        var safeAppVer = NormalizeAuthDeviceField(payload.AppVersion, "10.11.0", 32);
        var safeDeviceId = NormalizeAuthDeviceField(payload.DeviceId, $"streamflix-passkey-{profile.Id}", 128);
        if (safeDeviceId.StartsWith("streamflix-guest-", StringComparison.OrdinalIgnoreCase))
        {
            safeDeviceId = $"streamflix-passkey-{profile.Id}";
        }

        var safeDeviceName = NormalizeAuthDeviceField(payload.DeviceName, $"StreamFlix ({profile.Name})", 128);
        var authRequest = new AuthenticationRequest
        {
            App = safeApp,
            AppVersion = safeAppVer,
            DeviceId = safeDeviceId,
            DeviceName = safeDeviceName,
            UserId = user.Id,
            Username = user.Username,
            RemoteEndPoint = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan),
        };

        AuthenticationResult? jfAuth = null;
        try
        {
            jfAuth = await _sessionManager.AuthenticateDirect(authRequest).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: direct Jellyfin authentication failed after passkey verification for profile '{ProfileId}'.", profile.Id);
        }

        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            userIsAdmin ? "Administrator Passkey Sign-In" : "New Passkey Sign-In",
            $"Profile \"{StreamFlixWebhookService.SafeActorLabel(profile.Name, "User")}\" signed in with a passkey.",
            _logger);

        var postCaller = new CallerContext(session, jfAuth != null, userIsAdmin, isLocalLan, user);
        return Ok(new
        {
            verified = true,
            authKind = session.AuthKind,
            isAdmin = userIsAdmin,
            userId = user.Id.ToString("N"),
            username = user.Username,
            name = profile.Name,
            profileId = profile.Id,
            sessionToken,
            expiresAt = session.ExpiresAt,
            jellyfinAccessToken = jfAuth?.AccessToken,
            user = jfAuth?.User,
            sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(jfAuth),
            serverId = _appHost.SystemId,
            serverName = _appHost.FriendlyName,
            profile = MapProfilePublic(config, profile, postCaller),
        });
    }

    [HttpPost("Passkeys/Revoke")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> RevokePasskey([FromBody] PasskeyRevokeRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Guest Pass sessions cannot manage passkeys." });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        if (!effectiveAdmin && IsCallerKidsPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Kids profiles cannot manage passkeys.",
            });
        }

        var credId = (!string.IsNullOrWhiteSpace(request?.CredentialId) ? request!.CredentialId : request?.Id ?? string.Empty).Trim();
        var targetProfileId = (request?.ProfileId ?? string.Empty).Trim();
        var revokeAll = request?.RevokeAllForProfile == true;

        StreamFlixProfileConfig? callerOwnProfile = null;
        if (!effectiveAdmin)
        {
            var resolveErr = TryResolveCallerOwnPasskeyProfile(config, caller, targetProfileId, out callerOwnProfile, out _);
            if (resolveErr != null)
            {
                return resolveErr;
            }
        }

        var removedCount = 0;
        var revokeUserIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var revokedCallerActivePasskey = false;
        List<object>? remainingForProfile = null;
        var activePasskeyCredId = caller.Session != null && StreamFlixSessionService.IsPasskeyAuthKind(caller.Session.AuthKind)
            ? caller.Session.PasskeyCredentialId
            : null;

        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var existing = config.Passkeys ?? new List<StreamFlixPasskeyCredential>();
            var removedCreds = new List<StreamFlixPasskeyCredential>();
            string? responseProfileId = null;

            if (revokeAll)
            {
                var scopedProfileId = effectiveAdmin ? targetProfileId : callerOwnProfile!.Id;
                if (string.IsNullOrWhiteSpace(scopedProfileId))
                {
                    return BadRequest(new { ok = false, code = "invalid_payload", message = "Specify a profileId to revoke passkeys for." });
                }

                responseProfileId = scopedProfileId;
                removedCreds.AddRange(existing.Where(pk => pk != null && string.Equals(pk.ProfileId, scopedProfileId, StringComparison.OrdinalIgnoreCase)));
                removedCount = RemoveProfilePasskeysNoLock(config, scopedProfileId);
            }
            else
            {
                if (string.IsNullOrWhiteSpace(credId))
                {
                    return BadRequest(new { ok = false, code = "invalid_payload", message = "Specify a credentialId to revoke." });
                }

                var target = existing.FirstOrDefault(pk => pk != null && string.Equals(pk.Id, credId, StringComparison.Ordinal));
                if (target == null)
                {
                    return NotFound(new { ok = false, code = "item_not_found", message = "Passkey not found." });
                }

                if (!effectiveAdmin && !string.Equals(target.ProfileId, callerOwnProfile!.Id, StringComparison.OrdinalIgnoreCase))
                {
                    return StatusCode(403, new { ok = false, code = "admin_required", message = "You can only remove passkeys belonging to your own profile." });
                }

                responseProfileId = target.ProfileId;
                removedCreds.Add(target);
                config.Passkeys = existing
                    .Where(pk => pk != null && !string.Equals(pk.Id, credId, StringComparison.Ordinal))
                    .ToList();
                removedCount = existing.Count - config.Passkeys.Count;
            }

            foreach (var removed in removedCreds)
            {
                if (!string.IsNullOrWhiteSpace(removed.JellyfinUserId))
                {
                    revokeUserIds.Add(removed.JellyfinUserId.Trim());
                }

                var linkedProf = FindProfile(config, removed.ProfileId);
                if (!string.IsNullOrWhiteSpace(linkedProf?.JellyfinUserId))
                {
                    revokeUserIds.Add(linkedProf.JellyfinUserId.Trim());
                }

                if (!string.IsNullOrWhiteSpace(activePasskeyCredId)
                    && string.Equals(removed.Id, activePasskeyCredId, StringComparison.Ordinal))
                {
                    revokedCallerActivePasskey = true;
                }
            }

            if (!string.IsNullOrWhiteSpace(responseProfileId))
            {
                remainingForProfile = (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
                    .Where(pk => pk != null && string.Equals(pk.ProfileId, responseProfileId, StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(pk => pk.LastUsedAtUtc ?? pk.CreatedAtUtc ?? string.Empty, StringComparer.Ordinal)
                    .Select(ProjectPasskeyPublic)
                    .ToList();
            }

            if (removedCount > 0)
            {
                Plugin.Instance?.SaveConfiguration();
            }
        }
        finally
        {
            SyncLock.Release();
        }

        if (revokeUserIds.Count > 0)
        {
            await RevokePasskeyUsersJellyfinSessionsAsync(caller, revokeUserIds, preserveCallerToken: !revokedCallerActivePasskey).ConfigureAwait(false);
        }

        return Ok(new
        {
            ok = true,
            removedCount,
            passkeys = remainingForProfile,
        });
    }

    private ActionResult<object>? TryResolveCallerOwnPasskeyProfile(
        PluginConfiguration config,
        CallerContext caller,
        string? requestedProfileId,
        out StreamFlixProfileConfig? resolvedProfile,
        out JUser? resolvedUser)
    {
        resolvedProfile = null;
        resolvedUser = null;

        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        if (IsGuestSession(caller))
        {
            return StatusCode(403, new { ok = false, code = "guest_pass_restricted", message = "Guest Pass sessions cannot use passkeys." });
        }

        if (IsCallerKidsPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Kids profiles cannot register or use passkeys.",
            });
        }

        if (caller.JellyfinUser == null)
        {
            return StatusCode(401, new { ok = false, code = "jellyfin_auth_required", message = "Select your profile before managing passkeys." });
        }

        if (StreamFlixStartupTask.IsUserDisabledCompat(caller.JellyfinUser))
        {
            return StatusCode(403, new { ok = false, code = "user_disabled", message = "This Jellyfin user account is disabled." });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        var linkedProfiles = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Where(p => p != null && IsProfileLinkedToUserId(p, caller.JellyfinUser.Id))
            .ToList();

        var trimmedRequestedId = (requestedProfileId ?? string.Empty).Trim();
        StreamFlixProfileConfig? candidate = null;

        if (!effectiveAdmin && caller.Session != null && StreamFlixSessionService.IsPasskeyAuthKind(caller.Session.AuthKind))
        {
            if (string.IsNullOrWhiteSpace(caller.Session.LockedProfileId)
                || !Guid.TryParse(caller.Session.JellyfinUserId, out var sessUid)
                || sessUid != caller.JellyfinUser.Id)
            {
                return StatusCode(403, new { ok = false, code = "profile_account_mismatch", message = "Your passkey session is locked to its own profile." });
            }

            if (!string.IsNullOrEmpty(trimmedRequestedId)
                && !string.Equals(trimmedRequestedId, caller.Session.LockedProfileId, StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(403, new { ok = false, code = "profile_account_mismatch", message = "Your passkey session can only manage passkeys for its own profile." });
            }

            candidate = linkedProfiles.FirstOrDefault(p => string.Equals(p.Id, caller.Session.LockedProfileId, StringComparison.OrdinalIgnoreCase));
        }
        else if (!string.IsNullOrEmpty(trimmedRequestedId))
        {
            // Explicit profileId must match a profile linked to the caller; never fall back to another profile.
            candidate = linkedProfiles.FirstOrDefault(p => string.Equals(p.Id, trimmedRequestedId, StringComparison.OrdinalIgnoreCase));
            if (candidate == null)
            {
                return StatusCode(404, new { ok = false, code = "profile_not_found", message = "The requested profile was not found for your account." });
            }
        }
        else if (caller.Session != null && !string.IsNullOrWhiteSpace(caller.Session.LockedProfileId))
        {
            candidate = linkedProfiles.FirstOrDefault(p => string.Equals(p.Id, caller.Session.LockedProfileId, StringComparison.OrdinalIgnoreCase));
        }
        else
        {
            candidate = linkedProfiles.FirstOrDefault(p =>
                    !p.IsKids
                    && (effectiveAdmin
                        || (CanCallerActivateProfile(config, p, caller.JellyfinUser, IsProfileLinkedToAdmin(p), caller, out _)
                            && CheckGoogleLock(config, p, caller) == null)))
                ?? linkedProfiles.FirstOrDefault(p => !p.IsKids);
        }

        if (candidate == null)
        {
            return StatusCode(404, new { ok = false, code = "profile_not_found", message = "No eligible StreamFlix profile is linked to your account." });
        }

        if (candidate.IsKids)
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Kids profiles cannot register or use passkeys.",
            });
        }

        if (!effectiveAdmin)
        {
            var targetIsAdmin = IsProfileLinkedToAdmin(candidate);
            if (!CanCallerActivateProfile(config, candidate, caller.JellyfinUser, targetIsAdmin, caller, out var activateErr))
            {
                return activateErr!;
            }

            var lockErr = CheckGoogleLock(config, candidate, caller);
            if (lockErr != null)
            {
                return lockErr;
            }
        }

        resolvedProfile = candidate;
        resolvedUser = caller.JellyfinUser;
        return null;
    }

    internal static string BuildPasskeyIpLockKey(string clientKey) => "pk|" + clientKey;

    internal static string? BuildPasskeyCredentialLockKey(string? rawCredentialId)
    {
        var trimmed = (rawCredentialId ?? string.Empty).Trim();
        if (trimmed.Length == 0 || trimmed.Length > 1500)
        {
            return null;
        }

        return "pk_cred|" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(trimmed)), 0, 12).ToLowerInvariant();
    }

    internal static bool IsCallerKidsPasskeyBlocked(PluginConfiguration config, CallerContext caller)
    {
        if (caller.JellyfinUser != null && IsJellyfinUserKidsProfile(config, caller.JellyfinUser.Id))
        {
            return true;
        }

        if (caller.Session != null)
        {
            if (Guid.TryParse(caller.Session.JellyfinUserId, out var sessUid)
                && sessUid != Guid.Empty
                && IsJellyfinUserKidsProfile(config, sessUid))
            {
                return true;
            }

            if (!string.IsNullOrWhiteSpace(caller.Session.LockedProfileId))
            {
                var lockedProfile = FindProfile(config, caller.Session.LockedProfileId);
                if (lockedProfile != null && lockedProfile.IsKids)
                {
                    return true;
                }
            }
        }

        return false;
    }

    internal static bool IsKidsOrGuestPasskeyBlocked(PluginConfiguration config, CallerContext caller) =>
        IsGuestSession(caller) || IsCallerKidsPasskeyBlocked(config, caller);

    internal bool TryResolvePasskeyOriginAndRpId(PluginConfiguration config, out string expectedOrigin, out string rpId)
    {
        if (!string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin))
        {
            return StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out expectedOrigin, out rpId);
        }

        var scheme = Request.Scheme;
        var host = Request.Host.Value;
        var remoteIp = HttpContext?.Connection?.RemoteIpAddress;
        if (StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, config.TreatTailscaleAsLocalLan))
        {
            var fwdProto = Request.Headers["X-Forwarded-Proto"].ToString()
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .FirstOrDefault();
            if (fwdProto != null
                && (string.Equals(fwdProto, "https", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(fwdProto, "http", StringComparison.OrdinalIgnoreCase)))
            {
                scheme = fwdProto.ToLowerInvariant();
            }

            var fwdHost = Request.Headers["X-Forwarded-Host"].ToString()
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(fwdHost) && IsSafeHostHeader(fwdHost))
            {
                host = fwdHost;
            }
        }

        if (string.IsNullOrWhiteSpace(host) || !IsSafeHostHeader(host))
        {
            expectedOrigin = string.Empty;
            rpId = string.Empty;
            return false;
        }

        return StreamFlixWebAuthnService.TryNormalizeOriginAndRpId($"{scheme}://{host}", out expectedOrigin, out rpId);
    }

    private bool DoesRequestOriginMatchExpected(string expectedOrigin)
    {
        var rawOrigin = Request.Headers["Origin"].ToString().Trim();
        if (string.IsNullOrEmpty(rawOrigin))
        {
            // Non-browser test harnesses or same-origin tools without an Origin header still validate clientDataJSON.origin.
            return true;
        }

        return StreamFlixWebAuthnService.TryNormalizeStrictOrigin(rawOrigin, out var normalizedReqOrigin)
            && string.Equals(normalizedReqOrigin, expectedOrigin, StringComparison.Ordinal);
    }

    private static string NormalizeAuthDeviceField(string? raw, string fallback, int maxLen)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        var sb = new StringBuilder(Math.Min(raw.Length, maxLen));
        foreach (var ch in raw.Trim())
        {
            if (char.IsControl(ch))
            {
                continue;
            }

            sb.Append(ch);
            if (sb.Length >= maxLen)
            {
                break;
            }
        }

        var clean = sb.ToString().Trim();
        return string.IsNullOrEmpty(clean) ? fallback : clean;
    }

    private ActionResult<object> BuildPasskeyRateLimited(TimeSpan retryAfter)
    {
        var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
        Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
        return StatusCode(429, new
        {
            ok = false,
            verified = false,
            code = "login_locked",
            errorCode = StreamFlixErrorCodes.LoginRateLimited,
            retryAfterSeconds = secs,
            message = $"Too many passkey attempts. Please wait {secs} seconds.",
        });
    }

    private static void CollectPasskeyUsersAffectedBySettingChangeNoLock(
        PluginConfiguration config,
        bool wasPasskeysEnabled,
        string prevPasskeyOrigin,
        ref HashSet<string>? userIdsToRevoke)
    {
        if (config.Passkeys == null || config.Passkeys.Count == 0)
        {
            return;
        }

        var disabledPasskeys = wasPasskeysEnabled && !config.EnablePasskeys;
        var nextRpId = string.Empty;
        var hasNextOrigin = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
            && StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out nextRpId);
        var originChanged = !string.Equals(prevPasskeyOrigin, config.PasskeyPublicOrigin ?? string.Empty, StringComparison.OrdinalIgnoreCase);
        if (!disabledPasskeys && !(originChanged && hasNextOrigin))
        {
            return;
        }

        userIdsToRevoke ??= new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var pk in config.Passkeys)
        {
            if (pk == null)
            {
                continue;
            }

            if (!disabledPasskeys && string.Equals(pk.RpId, nextRpId, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!string.IsNullOrWhiteSpace(pk.JellyfinUserId))
            {
                userIdsToRevoke.Add(pk.JellyfinUserId.Trim());
            }

            var linkedProf = FindProfile(config, pk.ProfileId);
            if (!string.IsNullOrWhiteSpace(linkedProf?.JellyfinUserId))
            {
                userIdsToRevoke.Add(linkedProf.JellyfinUserId.Trim());
            }
        }
    }

    private async Task RevokePasskeyUsersJellyfinSessionsAsync(
        CallerContext caller,
        IEnumerable<string> userIds,
        bool preserveCallerToken)
    {
        string? callerActiveToken = null;
        if (preserveCallerToken)
        {
            try
            {
                var callerAuth = await _authContext.GetAuthorizationInfo(HttpContext).ConfigureAwait(false);
                if (callerAuth != null && !callerAuth.IsApiKey && !string.IsNullOrWhiteSpace(callerAuth.Token))
                {
                    callerActiveToken = callerAuth.Token;
                }
            }
            catch
            {
            }
        }

        foreach (var uid in userIds)
        {
            var preserve = preserveCallerToken
                && caller.JellyfinUser != null
                && Guid.TryParse(uid, out var rGuid)
                && caller.JellyfinUser.Id == rGuid
                ? callerActiveToken
                : null;
            await RevokeProfileUserJellyfinSessionsAsync(uid, preserve).ConfigureAwait(false);
        }
    }

    private static object ProjectPasskeyPublic(StreamFlixPasskeyCredential pk) => new
    {
        id = pk.Id,
        label = StreamFlixWebAuthnService.NormalizePasskeyLabel(pk.Label),
        rpId = pk.RpId,
        algorithm = pk.Algorithm,
        createdAtUtc = pk.CreatedAtUtc,
        lastUsedAtUtc = pk.LastUsedAtUtc,
    };
}
