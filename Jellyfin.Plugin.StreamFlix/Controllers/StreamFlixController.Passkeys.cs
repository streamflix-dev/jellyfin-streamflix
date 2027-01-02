using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Mime;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
        var rawRelayStateId = (payload.RelayStateId ?? string.Empty).Trim();
        var isRelayFlow = rawRelayStateId.Length > 0;
        string? relayDeviceId = null;
        string? relayDeviceName = null;
        string? relayAppName = null;
        string? relayAppVersion = null;
        if (isRelayFlow)
        {
            if (!payload.Confirmed)
            {
                return BadRequest(new
                {
                    verified = false,
                    code = "passkey_invalid",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "Explicit confirmation is required before completing passkey sign-in.",
                });
            }

            if (!StreamFlixWebAuthnService.TryPeekPendingRelay(
                rawRelayStateId,
                StreamFlixWebAuthnService.RelayKindLogin,
                out var relayView,
                out relayDeviceId,
                out relayDeviceName,
                out relayAppName,
                out relayAppVersion)
                || relayView == null)
            {
                return BadRequest(new
                {
                    verified = false,
                    code = "passkey_challenge_expired",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "Passkey sign-in request expired. Please start again from your app.",
                });
            }

            if (!DoesRequestOriginMatchExpected(relayView.ExpectedOrigin))
            {
                return FailGeneric("passkey-origin");
            }

            if (string.IsNullOrWhiteSpace(relayView.BoundChallengeId)
                || !string.Equals(relayView.BoundChallengeId, (payload.ChallengeId ?? string.Empty).Trim(), StringComparison.Ordinal))
            {
                return FailGeneric("passkey-relay-challenge");
            }
        }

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

        if (isRelayFlow)
        {
            // Store ONLY verified identity metadata; mint the StreamFlix + Jellyfin sessions solely when
            // the initiating WebView claims the relay via /Passkeys/Relay/Poll so no token can be orphaned.
            var relayHandoff = new StreamFlixWebAuthnService.PasskeyRelayLoginHandoff(
                ProfileId: profile.Id,
                JellyfinUserId: user.Id.ToString("N"),
                CredentialId: matchedCred.Id,
                ExpectedOrigin: challenge.ExpectedOrigin,
                RpId: challenge.RpId,
                DeviceId: relayDeviceId,
                DeviceName: relayDeviceName,
                AppName: relayAppName,
                AppVersion: relayAppVersion);

            if (!StreamFlixWebAuthnService.TryCompleteLoginRelay(
                rawRelayStateId,
                challenge.ChallengeId,
                challenge.ExpectedOrigin,
                challenge.RpId,
                relayHandoff))
            {
                return BadRequest(new
                {
                    verified = false,
                    code = "passkey_challenge_expired",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "Passkey sign-in request expired. Please start again from your app.",
                });
            }

            // Never expose any session or Jellyfin access token to the external browser tab;
            // only the initiating app holding pollSecret may claim and mint it once via /Passkeys/Relay/Poll.
            return Ok(new
            {
                verified = true,
                relayCompleted = true,
                name = profile.Name,
            });
        }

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

        var postCaller = new CallerContext(session, jfAuth != null, userIsAdmin, isLocalLan, user);
        var mappedProfile = MapProfilePublic(config, profile, postCaller);
        var sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(jfAuth);

        StreamFlixWebhookService.DispatchEventBackground(
            config,
            StreamFlixWebhookService.EventDeviceLogin,
            userIsAdmin ? "Administrator Passkey Sign-In" : "New Passkey Sign-In",
            $"Profile \"{StreamFlixWebhookService.SafeActorLabel(profile.Name, "User")}\" signed in with a passkey.",
            _logger);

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
            sessionInfo,
            serverId = _appHost.SystemId,
            serverName = _appHost.FriendlyName,
            profile = mappedProfile,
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

    [HttpPost("Passkeys/Relay/Login/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyLoginRelay([FromBody] PasskeyRelayLoginBeginRequest? request = null)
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
        var rateKey = "pk_relay_login_begin|" + clientKey;
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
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

        var safeDeviceId = NormalizeAuthDeviceField(request?.DeviceId, string.Empty, 128);
        if (safeDeviceId.StartsWith("streamflix-guest-", StringComparison.OrdinalIgnoreCase))
        {
            safeDeviceId = string.Empty;
        }

        var (stateId, pollSecret, verificationCode) = StreamFlixWebAuthnService.CreateLoginRelay(
            expectedOrigin,
            rpId,
            string.IsNullOrEmpty(safeDeviceId) ? null : safeDeviceId,
            NormalizeAuthDeviceField(request?.DeviceName, string.Empty, 128),
            NormalizeAuthDeviceField(request?.AppName, string.Empty, 64),
            NormalizeAuthDeviceField(request?.AppVersion, string.Empty, 32));

        var basePath = ResolveSafeForwardedBasePath(config);
        return Ok(new
        {
            ok = true,
            stateId,
            pollSecret,
            verificationCode,
            rpId,
            launchPath = $"{basePath}/StreamFlix/Passkeys/Relay/Launch?stateId={Uri.EscapeDataString(stateId)}",
            expiresInSeconds = (int)StreamFlixWebAuthnService.LoginRelayTtl.TotalSeconds,
        });
    }

    [HttpPost("Passkeys/Relay/Login/Challenge")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyLoginRelayChallenge([FromBody] PasskeyRelayConfirmRequest? request)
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
        var rateKey = "pk_relay_login_chal|" + clientKey;
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 20, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        if (request == null || !request.Confirmed || string.IsNullOrWhiteSpace(request.StateId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Explicit confirmation is required before signing in with a passkey.",
            });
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

        if (!StreamFlixWebAuthnService.TryPeekPendingRelay(
            request.StateId,
            StreamFlixWebAuthnService.RelayKindLogin,
            out var relayView,
            out _,
            out _,
            out _,
            out _) || relayView == null)
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey sign-in request expired. Please start again from your app.",
            });
        }

        if (!DoesRequestOriginMatchExpected(relayView.ExpectedOrigin))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Request origin did not match the passkey ceremony origin.",
            });
        }

        var challenge = StreamFlixWebAuthnService.CreateChallenge(
            PasskeyFlowLogin,
            relayView.ExpectedOrigin,
            relayView.RpId);
        if (!StreamFlixWebAuthnService.TryBindChallengeToRelay(
            relayView.StateId,
            StreamFlixWebAuthnService.RelayKindLogin,
            challenge.ChallengeId,
            relayView.ExpectedOrigin,
            relayView.RpId))
        {
            _ = StreamFlixWebAuthnService.TryConsumeChallenge(challenge.ChallengeId, PasskeyFlowLogin, out _);
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey sign-in request expired. Please start again from your app.",
            });
        }

        return Ok(new
        {
            ok = true,
            challengeId = challenge.ChallengeId,
            publicKey = new
            {
                challenge = challenge.ChallengeBase64Url,
                rpId = relayView.RpId,
                timeout = 120000,
                userVerification = "required",
            },
        });
    }

    [HttpPost("Passkeys/Relay/Register/Begin")]
    [AllowAnonymous]
    [RequestSizeLimit(8_192)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyRegistrationRelay([FromBody] PasskeyRegisterBeginRequest? request)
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

        var rateKey = "pk_relay_reg_begin|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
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

        var cleanLabel = StreamFlixWebAuthnService.NormalizePasskeyLabel(request?.Label, "Passkey");
        var (stateId, pollSecret) = StreamFlixWebAuthnService.CreateRegisterRelay(
            expectedOrigin,
            rpId,
            profile!.Id,
            profile.Name,
            linkedUser!.Id.ToString("N"),
            string.IsNullOrWhiteSpace(linkedUser.Username) ? profile.Name : linkedUser.Username,
            cleanLabel);

        return Ok(new
        {
            ok = true,
            stateId,
            pollSecret,
            profileId = profile.Id,
            profileName = profile.Name,
            label = cleanLabel,
            rpId,
            expiresInSeconds = (int)StreamFlixWebAuthnService.RegisterRelayTtl.TotalSeconds,
        });
    }

    [HttpGet("Passkeys/Relay/Launch")]
    [AllowAnonymous]
    public ContentResult LaunchPasskeyRelayPage([FromQuery] string? stateId = null)
    {
        SetStrictAuthHtmlHeaders();
        var config = Config;
        var cleanState = (stateId ?? string.Empty).Trim().ToLowerInvariant();
        if (!config.EnablePasskeys)
        {
            return Content(
                BuildPasskeyRelayLaunchHtml(config, null, "Passkeys are currently disabled on this server."),
                "text/html; charset=utf-8");
        }

        if (!StreamFlixWebAuthnService.TryPeekPendingRelay(cleanState, null, out var relayView, out _, out _, out _, out _) || relayView == null)
        {
            return Content(
                BuildPasskeyRelayLaunchHtml(config, null, "This passkey request has expired or was already used. Start again from your app."),
                "text/html; charset=utf-8");
        }

        return Content(BuildPasskeyRelayLaunchHtml(config, relayView, null), "text/html; charset=utf-8");
    }

    [HttpPost("Passkeys/Relay/Register/Challenge")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> BeginPasskeyRegistrationRelayChallenge([FromBody] PasskeyRelayConfirmRequest? request)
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

        var rateKey = "pk_relay_reg_chal|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 15, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        if (request == null || !request.Confirmed || string.IsNullOrWhiteSpace(request.StateId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Explicit confirmation is required before creating a passkey.",
            });
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsKidsOrGuestPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Passkeys cannot be registered from a Kids or Guest Pass session.",
            });
        }

        if (!StreamFlixWebAuthnService.TryPeekPendingRelay(
            request.StateId,
            StreamFlixWebAuthnService.RelayKindRegister,
            out var relayView,
            out _,
            out _,
            out _,
            out _) || relayView == null)
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey registration request expired. Please start again from your app.",
            });
        }

        if (!DoesRequestOriginMatchExpected(relayView.ExpectedOrigin))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Request origin did not match the passkey ceremony origin.",
            });
        }

        var profile = FindProfile(config, relayView.ProfileId);
        if (profile == null
            || profile.IsKids
            || !Guid.TryParse(relayView.JellyfinUserId, out var linkedUid)
            || linkedUid == Guid.Empty
            || !IsProfileLinkedToUserId(profile, linkedUid)
            || IsJellyfinUserKidsProfile(config, linkedUid))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Profile is no longer eligible for passkey registration.",
            });
        }

        var linkedUser = _userManager.GetUserById(linkedUid);
        if (linkedUser == null || StreamFlixStartupTask.IsUserDisabledCompat(linkedUser))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "user_disabled",
                message = "This Jellyfin user account is disabled.",
            });
        }

        var existingList = config.Passkeys ?? new List<StreamFlixPasskeyCredential>();
        var profileCount = existingList.Count(pk => pk != null && string.Equals(pk.ProfileId, profile.Id, StringComparison.OrdinalIgnoreCase));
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
            relayView.ExpectedOrigin,
            relayView.RpId,
            profile.Id,
            linkedUid.ToString("N"));
        if (!StreamFlixWebAuthnService.TryBindRegisterChallengeToRelay(
            relayView.StateId,
            challenge.ChallengeId,
            relayView.ExpectedOrigin,
            relayView.RpId))
        {
            _ = StreamFlixWebAuthnService.TryConsumeChallenge(challenge.ChallengeId, PasskeyFlowRegister, out _);
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey registration request expired. Please start again from your app.",
            });
        }

        var brandName = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var userHandle = StreamFlixWebAuthnService.Base64UrlEncode(Encoding.UTF8.GetBytes("sf:" + profile.Id));
        var excludeIds = existingList
            .Where(pk => pk != null
                && string.Equals(pk.ProfileId, profile.Id, StringComparison.OrdinalIgnoreCase)
                && string.Equals(pk.RpId, relayView.RpId, StringComparison.OrdinalIgnoreCase))
            .Select(pk => new { type = "public-key", id = pk.Id })
            .ToList();

        return Ok(new
        {
            ok = true,
            challengeId = challenge.ChallengeId,
            publicKey = new
            {
                challenge = challenge.ChallengeBase64Url,
                rp = new { id = relayView.RpId, name = brandName },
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

    [HttpPost("Passkeys/Relay/Register/Complete")]
    [AllowAnonymous]
    [RequestSizeLimit(32_768)]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CompletePasskeyRegistrationRelay([FromBody] PasskeyRelayRegisterCompleteRequest? request)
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

        var rateKey = "pk_relay_reg_complete|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 15, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        if (request == null || !request.Confirmed || string.IsNullOrWhiteSpace(request.StateId) || string.IsNullOrWhiteSpace(request.ChallengeId))
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Explicit confirmation and passkey registration payload are required.",
            });
        }

        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (IsKidsOrGuestPasskeyBlocked(config, caller))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_kids_forbidden",
                errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
                message = "Passkeys cannot be registered from a Kids or Guest Pass session.",
            });
        }

        if (!StreamFlixWebAuthnService.TryPeekPendingRelay(
            request.StateId,
            StreamFlixWebAuthnService.RelayKindRegister,
            out var relayView,
            out _,
            out _,
            out _,
            out _) || relayView == null)
        {
            return BadRequest(new
            {
                ok = false,
                code = "passkey_challenge_expired",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey registration request expired. Please start again from your app.",
            });
        }

        if (!DoesRequestOriginMatchExpected(relayView.ExpectedOrigin))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Request origin did not match the passkey ceremony origin.",
            });
        }

        // Verify BoundChallengeId BEFORE consuming the challenge so an unassociated challenge cannot be burned.
        if (string.IsNullOrWhiteSpace(relayView.BoundChallengeId)
            || !string.Equals(relayView.BoundChallengeId, request.ChallengeId.Trim(), StringComparison.Ordinal))
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey challenge does not match the confirmed registration request.",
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

        if (!string.Equals(challenge.ProfileId, relayView.ProfileId, StringComparison.Ordinal)
            || !string.Equals(challenge.JellyfinUserId, relayView.JellyfinUserId, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(challenge.ExpectedOrigin, relayView.ExpectedOrigin, StringComparison.Ordinal)
            || !string.Equals(challenge.RpId, relayView.RpId, StringComparison.OrdinalIgnoreCase)
            || !Guid.TryParse(relayView.JellyfinUserId, out var linkedUid)
            || linkedUid == Guid.Empty)
        {
            return StatusCode(403, new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Passkey challenge does not match the confirmed registration request.",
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
            _logger.LogWarning("StreamFlix: relayed passkey registration verification failed for profile '{ProfileId}': {Reason}", relayView.ProfileId, verified.ErrorDetail);
            return BadRequest(new
            {
                ok = false,
                code = "passkey_invalid",
                errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                message = "Could not verify the passkey from this authenticator. Ensure biometric or PIN verification is enabled on your device.",
            });
        }

        var label = StreamFlixWebAuthnService.NormalizePasskeyLabel(relayView.Label, "Passkey");
        var newCred = new StreamFlixPasskeyCredential
        {
            Id = verified.Value.CredentialIdBase64Url,
            ProfileId = relayView.ProfileId!,
            JellyfinUserId = linkedUid.ToString("N"),
            Label = label,
            RpId = verified.Value.RpId,
            Algorithm = verified.Value.Algorithm,
            PublicKeySpkiBase64 = verified.Value.PublicKeySpkiBase64,
            SignCount = verified.Value.SignCount,
            CreatedAtUtc = DateTime.UtcNow.ToString("O"),
            LastUsedAtUtc = null,
        };

        await SyncLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var currentProfile = FindProfile(config, relayView.ProfileId);
            var linkedUser = _userManager.GetUserById(linkedUid);
            var configuredOriginConflict = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
                && (!StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out var liveCfgRpId)
                    || !string.Equals(liveCfgRpId, newCred.RpId, StringComparison.OrdinalIgnoreCase));
            if (!config.EnablePasskeys
                || configuredOriginConflict
                || currentProfile == null
                || currentProfile.IsKids
                || linkedUser == null
                || StreamFlixStartupTask.IsUserDisabledCompat(linkedUser)
                || IsJellyfinUserKidsProfile(config, linkedUid)
                || !IsProfileLinkedToUserId(currentProfile, linkedUid))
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
            var updatedProfilePasskeys = list
                .Where(pk => pk != null && string.Equals(pk.ProfileId, currentProfile.Id, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(pk => pk.LastUsedAtUtc ?? pk.CreatedAtUtc ?? string.Empty, StringComparer.Ordinal)
                .Select(ProjectPasskeyPublic)
                .ToList();
            var regHandoff = new StreamFlixWebAuthnService.PasskeyRelayRegisterHandoff(
                ProfileId: currentProfile.Id,
                Passkey: ProjectPasskeyPublic(newCred),
                Passkeys: updatedProfilePasskeys);
            if (!StreamFlixWebAuthnService.TryCompleteRegisterRelay(
                relayView.StateId,
                challenge.ChallengeId,
                challenge.ExpectedOrigin,
                challenge.RpId,
                regHandoff))
            {
                return BadRequest(new
                {
                    ok = false,
                    code = "passkey_challenge_expired",
                    errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                    message = "Passkey registration request expired or was already completed.",
                });
            }

            var prevPasskeys = config.Passkeys;
            try
            {
                config.Passkeys = list;
                Plugin.Instance?.SaveConfiguration();
            }
            catch
            {
                config.Passkeys = prevPasskeys ?? new List<StreamFlixPasskeyCredential>();
                StreamFlixWebAuthnService.TryRollbackRegisterRelay(relayView.StateId, "Could not save passkey configuration.");
                throw;
            }
        }
        finally
        {
            SyncLock.Release();
        }

        _logger.LogInformation("StreamFlix: registered passkey '{Label}' (alg {Alg}) via system-browser relay for profile '{ProfileId}'.", StreamFlixSessionService.SanitizeForLog(label), newCred.Algorithm, relayView.ProfileId);
        return Ok(new
        {
            ok = true,
            relayCompleted = true,
            label,
            profileName = relayView.ProfileName ?? string.Empty,
        });
    }

    [HttpPost("Passkeys/Relay/Cancel")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public ActionResult<object> CancelPasskeyRelay([FromBody] PasskeyRelayCancelRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var rateKey = "pk_relay_cancel|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 30, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            return BuildPasskeyRateLimited(retryAfter);
        }

        var cancelled = StreamFlixWebAuthnService.TryFailOrCancelRelay(request?.StateId, "Passkey request was cancelled.");
        return Ok(new { ok = true, cancelled });
    }

    [HttpPost("Passkeys/Relay/Poll")]
    [AllowAnonymous]
    [RequestSizeLimit(4_096)]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> PollPasskeyRelay([FromBody] PasskeyRelayPollRequest? request) =>
        PollPasskeyRelayCoreAsync(request, expectedKind: null);

    private async Task<ActionResult<object>> PollPasskeyRelayCoreAsync(PasskeyRelayPollRequest? request, string? expectedKind)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var rateKey = "pk_relay_poll|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 240, TimeSpan.FromMinutes(5), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { status = "rate_limited", verified = false, errorCode = StreamFlixErrorCodes.RateLimitedGeneric, retryAfterSeconds = secs });
        }

        if (request == null || string.IsNullOrWhiteSpace(request.StateId) || string.IsNullOrWhiteSpace(request.PollSecret))
        {
            return BadRequest(new { status = "invalid", verified = false, message = "Missing stateId or pollSecret." });
        }

        var pollRes = StreamFlixWebAuthnService.PollOrClaimRelay(request.StateId, request.PollSecret, expectedKind: expectedKind);
        if (string.Equals(pollRes.Status, "pending", StringComparison.Ordinal))
        {
            return Ok(new { status = "pending", kind = pollRes.Kind, verified = false });
        }

        if (string.Equals(pollRes.Status, "error", StringComparison.Ordinal))
        {
            return Ok(new
            {
                status = "error",
                kind = pollRes.Kind,
                verified = false,
                message = pollRes.ErrorMessage ?? "Passkey request could not be completed.",
            });
        }

        if (string.Equals(pollRes.Status, "complete", StringComparison.Ordinal))
        {
            if (string.Equals(pollRes.Kind, StreamFlixWebAuthnService.RelayKindLogin, StringComparison.Ordinal)
                && pollRes.LoginHandoff != null)
            {
                var h = pollRes.LoginHandoff;
                var liveCred = (config.Passkeys ?? new List<StreamFlixPasskeyCredential>())
                    .FirstOrDefault(pk => pk != null && string.Equals(pk.Id, h.CredentialId, StringComparison.Ordinal));
                var liveProfile = FindProfile(config, h.ProfileId);
                var originChanged = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
                    && (!StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out var liveCfgRpId)
                        || !string.Equals(liveCfgRpId, h.RpId, StringComparison.OrdinalIgnoreCase));
                var linkedUidOk = Guid.TryParse(h.JellyfinUserId, out var linkedUid) && linkedUid != Guid.Empty;
                var liveUser = linkedUidOk ? _userManager.GetUserById(linkedUid) : null;
                var userIsAdmin = liveUser != null && StreamFlixStartupTask.IsUserAdminCompat(liveUser);
                var isLocalLan = StreamFlixSessionService.IsLocalLanRequest(HttpContext, config.TreatTailscaleAsLocalLan);

                if (!config.EnablePasskeys
                    || originChanged
                    || liveCred == null
                    || !string.Equals(liveCred.RpId, h.RpId, StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(liveCred.ProfileId, h.ProfileId, StringComparison.OrdinalIgnoreCase)
                    || liveProfile == null
                    || liveProfile.IsKids
                    || liveUser == null
                    || !IsProfileLinkedToUserId(liveProfile, linkedUid)
                    || StreamFlixStartupTask.IsUserDisabledCompat(liveUser)
                    || IsJellyfinUserKidsProfile(config, linkedUid)
                    || (!userIsAdmin && !IsJellyfinUserAllowedStandardLogin(liveUser, isLocalLan)))
                {
                    return StatusCode(401, new
                    {
                        status = "error",
                        kind = pollRes.Kind,
                        verified = false,
                        code = "passkey_invalid",
                        errorCode = StreamFlixErrorCodes.PasskeyVerificationFailed,
                        message = "Passkey session is no longer valid.",
                    });
                }

                var session = StreamFlixSessionService.IssuePasskeySession(
                    config,
                    userIsAdmin,
                    liveUser.Id.ToString("N"),
                    liveUser.Username ?? liveProfile.Name,
                    liveProfile.Id,
                    liveCred.Id,
                    out var sessionToken);

                var safeApp = NormalizeAuthDeviceField(h.AppName, "Jellyfin Web", 64);
                var safeAppVer = NormalizeAuthDeviceField(h.AppVersion, "10.11.0", 32);
                var safeDeviceId = NormalizeAuthDeviceField(h.DeviceId, $"streamflix-passkey-{liveProfile.Id}", 128);
                if (safeDeviceId.StartsWith("streamflix-guest-", StringComparison.OrdinalIgnoreCase))
                {
                    safeDeviceId = $"streamflix-passkey-{liveProfile.Id}";
                }

                var safeDeviceName = NormalizeAuthDeviceField(h.DeviceName, $"StreamFlix ({liveProfile.Name})", 128);
                var authRequest = new AuthenticationRequest
                {
                    App = safeApp,
                    AppVersion = safeAppVer,
                    DeviceId = safeDeviceId,
                    DeviceName = safeDeviceName,
                    UserId = liveUser.Id,
                    Username = liveUser.Username,
                    RemoteEndPoint = StreamFlixSessionService.GetTrustedClientIp(HttpContext, config.TreatTailscaleAsLocalLan),
                };

                AuthenticationResult? jfAuth = null;
                try
                {
                    jfAuth = await _sessionManager.AuthenticateDirect(authRequest).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "StreamFlix: direct Jellyfin authentication failed during passkey relay claim for profile '{ProfileId}'.", liveProfile.Id);
                }

                var postCaller = new CallerContext(session, jfAuth != null, userIsAdmin, isLocalLan, liveUser);
                var mappedProfile = MapProfilePublic(config, liveProfile, postCaller);
                var sessionInfo = JellyfinCompat.GetAuthenticationSessionInfoCompat(jfAuth);

                StreamFlixWebhookService.DispatchEventBackground(
                    config,
                    StreamFlixWebhookService.EventDeviceLogin,
                    userIsAdmin ? "Administrator Passkey Sign-In" : "New Passkey Sign-In",
                    $"Profile \"{StreamFlixWebhookService.SafeActorLabel(liveProfile.Name, "User")}\" signed in with a passkey.",
                    _logger);

                return Ok(new
                {
                    status = "complete",
                    kind = pollRes.Kind,
                    verified = true,
                    authKind = session.AuthKind,
                    isAdmin = userIsAdmin,
                    userId = liveUser.Id.ToString("N"),
                    username = liveUser.Username ?? liveProfile.Name,
                    name = liveProfile.Name,
                    profileId = liveProfile.Id,
                    sessionToken,
                    expiresAt = session.ExpiresAt,
                    jellyfinAccessToken = jfAuth?.AccessToken,
                    user = jfAuth?.User,
                    sessionInfo,
                    serverId = _appHost.SystemId,
                    serverName = _appHost.FriendlyName,
                    profile = mappedProfile,
                });
            }

            if (string.Equals(pollRes.Kind, StreamFlixWebAuthnService.RelayKindRegister, StringComparison.Ordinal)
                && pollRes.RegisterHandoff != null)
            {
                return Ok(new
                {
                    status = "complete",
                    kind = pollRes.Kind,
                    ok = true,
                    profileId = pollRes.RegisterHandoff.ProfileId,
                    passkey = pollRes.RegisterHandoff.Passkey,
                    passkeys = pollRes.RegisterHandoff.Passkeys,
                });
            }
        }

        return Ok(new { status = string.Equals(pollRes.Status, "invalid", StringComparison.Ordinal) ? "invalid" : "expired", kind = pollRes.Kind, verified = false });
    }

    private string ResolveSafeForwardedBasePath(PluginConfiguration config)
    {
        var basePath = Request.PathBase.HasValue ? Request.PathBase.Value.TrimEnd('/') : string.Empty;
        if (string.IsNullOrEmpty(basePath)
            && StreamFlixSessionService.IsTrustedReverseProxyConnection(HttpContext?.Connection?.RemoteIpAddress, config.TreatTailscaleAsLocalLan))
        {
            var fwdPrefix = Request.Headers["X-Forwarded-Prefix"].ToString()
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(fwdPrefix)
                && fwdPrefix.Length <= 128
                && fwdPrefix.StartsWith('/')
                && !fwdPrefix.StartsWith("//", StringComparison.Ordinal)
                && !fwdPrefix.Contains("..", StringComparison.Ordinal)
                && fwdPrefix.IndexOfAny(new[] { '\\', '?', '#' }) < 0
                && !fwdPrefix.Any(ch => char.IsWhiteSpace(ch) || char.IsControl(ch)))
            {
                basePath = fwdPrefix.TrimEnd('/');
            }
        }

        return basePath;
    }

    private string BuildPasskeyRelayLaunchHtml(
        PluginConfiguration config,
        StreamFlixWebAuthnService.PasskeyRelayLaunchView? relayView,
        string? initialError)
    {
        var brand = string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim();
        var accent = SanitizeHexColor(config.CustomAccentColor);
        var encBrand = System.Net.WebUtility.HtmlEncode(brand);
        var encBrandUpper = System.Net.WebUtility.HtmlEncode(brand.ToUpperInvariant());
        var isRegister = relayView != null && string.Equals(relayView.Kind, StreamFlixWebAuthnService.RelayKindRegister, StringComparison.Ordinal);
        var encProfileName = System.Net.WebUtility.HtmlEncode(relayView?.ProfileName ?? "Profile");
        var encLabel = System.Net.WebUtility.HtmlEncode(relayView?.Label ?? "Passkey");
        var encRpId = System.Net.WebUtility.HtmlEncode(relayView?.RpId ?? string.Empty);
        var encCode = System.Net.WebUtility.HtmlEncode(relayView?.VerificationCode ?? string.Empty);
        var rawApp = string.IsNullOrWhiteSpace(relayView?.AppName) ? $"{brand} App" : relayView!.AppName!.Trim();
        var rawDev = string.IsNullOrWhiteSpace(relayView?.DeviceName) ? string.Empty : relayView!.DeviceName!.Trim();
        var encAppName = System.Net.WebUtility.HtmlEncode(rawApp);
        var encDeviceName = System.Net.WebUtility.HtmlEncode(rawDev);

        var basePath = ResolveSafeForwardedBasePath(config);

        var pageTitle = isRegister ? $"Confirm Passkey for {encBrand}" : $"Confirm Sign-In to {encBrand}";
        var heading = !string.IsNullOrWhiteSpace(initialError)
            ? "Passkey request expired"
            : (isRegister ? "Confirm New Passkey" : "Confirm App Sign-In");
        var leadHtml = !string.IsNullOrWhiteSpace(initialError)
            ? System.Net.WebUtility.HtmlEncode(initialError)
            : (isRegister
                ? $"Review the details below and confirm before saving a new passkey for <strong>{encProfileName}</strong>. Only continue if you started this from your app."
                : $"Verify the code below matches <strong>{encBrand}</strong> in your app before signing in with a passkey. Only continue if you started this sign-in yourself.");
        var primaryBtnText = isRegister ? "Confirm &amp; Save Passkey" : "Confirm &amp; Sign In";

        string detailBoxHtml;
        if (!string.IsNullOrWhiteSpace(initialError) || relayView == null)
        {
            detailBoxHtml = string.Empty;
        }
        else if (isRegister)
        {
            detailBoxHtml = $@"    <div class=""sf-confirm-box"">
      <div class=""sf-confirm-row""><span>Profile</span><strong>{encProfileName}</strong></div>
      <div class=""sf-confirm-row""><span>Passkey Name</span><strong>{encLabel}</strong></div>
      <div class=""sf-confirm-row""><span>Domain</span><strong>{encRpId}</strong></div>
    </div>";
        }
        else
        {
            var devRow = !string.IsNullOrEmpty(encDeviceName)
                ? $@"
      <div class=""sf-confirm-row""><span>Device</span><strong>{encDeviceName}</strong></div>"
                : string.Empty;
            detailBoxHtml = $@"    <div class=""sf-confirm-box"">
      <div class=""sf-confirm-row""><span>Verification Code</span><strong class=""sf-code-pill"">{encCode}</strong></div>
      <div class=""sf-confirm-row""><span>App</span><strong>{encAppName}</strong></div>{devRow}
      <div class=""sf-confirm-row""><span>Domain</span><strong>{encRpId}</strong></div>
    </div>";
        }

        var jsCfg = JsonSerializer.Serialize(new
        {
            stateId = relayView?.StateId ?? string.Empty,
            kind = relayView?.Kind ?? string.Empty,
            basePath,
            brandUpper = brand.ToUpperInvariant(),
            profileName = relayView?.ProfileName ?? string.Empty,
            label = relayView?.Label ?? string.Empty,
            initialError = initialError ?? string.Empty,
        });

        return $@"<!DOCTYPE html>
<html lang=""en"">
<head>
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width, initial-scale=1"" />
<title>{pageTitle}</title>
<style>
  * {{ box-sizing: border-box; }}
  html, body {{
    margin: 0; padding: 0; min-height: 100vh;
    background: radial-gradient(circle at 50% 0%, rgba(229,9,20,0.16), transparent 52%), #0d0d10;
    color: #f3f4f6;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }}
  .sf-card {{
    width: 100%; max-width: 440px; background: rgba(20,20,25,0.96);
    border: 1px solid rgba(255,255,255,0.10); border-radius: 18px;
    padding: 32px 28px 26px; text-align: center;
    box-shadow: 0 28px 80px rgba(0,0,0,0.68);
  }}
  .sf-brand {{
    display: inline-block; font-weight: 900; font-size: 13px; letter-spacing: 0.2em;
    color: {accent}; margin-bottom: 16px;
  }}
  .sf-badge {{
    width: 56px; height: 56px; border-radius: 16px; margin: 0 auto 16px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); color: #fff;
  }}
  .sf-badge.ok {{ background: rgba(34,197,94,0.18); border-color: rgba(34,197,94,0.42); color: #4ade80; }}
  .sf-badge.err {{ background: rgba(239,68,68,0.16); border-color: rgba(239,68,68,0.42); color: #f87171; }}
  h1 {{ margin: 0 0 10px; font-size: 23px; font-weight: 800; letter-spacing: -0.02em; color: #fff; }}
  p {{ margin: 0 0 20px; font-size: 14.5px; line-height: 1.55; color: rgba(255,255,255,0.74); }}
  p strong {{ color: #fff; }}
  .sf-confirm-box {{
    text-align: left; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.10);
    border-radius: 12px; padding: 12px 14px; margin: 0 0 20px;
  }}
  .sf-confirm-row {{
    display: flex; justify-content: space-between; align-items: baseline; padding: 5px 0;
    font-size: 13.5px; border-bottom: 1px solid rgba(255,255,255,0.06);
  }}
  .sf-confirm-row:last-child {{ border-bottom: 0; }}
  .sf-confirm-row span {{ color: rgba(255,255,255,0.56); padding-right: 12px; }}
  .sf-confirm-row strong {{ color: #fff; text-align: right; word-break: break-word; }}
  .sf-code-pill {{ font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 16px; letter-spacing: 0.14em; color: #fff; background: rgba(255,255,255,0.10); border: 1px solid rgba(255,255,255,0.16); border-radius: 7px; padding: 2px 8px; }}
  .sf-btn {{
    width: 100%; min-height: 46px; padding: 10px 16px; border-radius: 11px; border: 0; cursor: pointer;
    font: inherit; font-size: 15px; font-weight: 700; line-height: 1.25;
    display: inline-flex; align-items: center; justify-content: center;
    transition: opacity 0.15s ease, background 0.15s ease;
  }}
  .sf-btn:disabled {{ opacity: 0.55; cursor: default; }}
  .sf-btn-primary {{ background: {accent}; color: #fff; margin-bottom: 10px; }}
  .sf-btn-ghost {{
    background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.84);
    border: 1px solid rgba(255,255,255,0.12);
  }}
  .sf-err {{ color: #fca5a5; font-size: 13px; margin: 0 0 14px; min-height: 18px; }}
  .sf-hint {{ margin-top: 12px; font-size: 12.5px; color: rgba(255,255,255,0.54); min-height: 18px; }}
  .hide {{ display: none !important; }}
</style>
</head>
<body>
  <div class=""sf-card"">
    <div class=""sf-brand"">{encBrandUpper}</div>
    <div class=""sf-badge{(!string.IsNullOrWhiteSpace(initialError) ? " err" : string.Empty)}"" id=""sf-badge"">
      <svg width=""26"" height=""26"" viewBox=""0 0 24 24"" fill=""none"" stroke=""currentColor"" stroke-width=""2.1"" stroke-linecap=""round"" stroke-linejoin=""round""><circle cx=""8.5"" cy=""10.5"" r=""4.5""/><path d=""M12.2 13.5 21 13.5v3h-3v2.5h-3v-2.5h-2.8""/></svg>
    </div>
    <h1 id=""sf-title"">{heading}</h1>
    <p id=""sf-desc"">{leadHtml}</p>
{detailBoxHtml}
    <div class=""sf-err hide"" id=""sf-err"" role=""alert""></div>
    <button type=""button"" class=""sf-btn sf-btn-primary{(!string.IsNullOrWhiteSpace(initialError) ? " hide" : string.Empty)}"" id=""sf-action-btn"">{primaryBtnText}</button>
    <button type=""button"" class=""sf-btn sf-btn-ghost"" id=""sf-cancel-btn"">{(!string.IsNullOrWhiteSpace(initialError) ? "Close Tab" : "Cancel")}</button>
    <div class=""sf-hint"" id=""sf-hint""></div>
  </div>
<script>
(function () {{
  'use strict';
  var cfg = {jsCfg};
  var badgeEl = document.getElementById('sf-badge');
  var titleEl = document.getElementById('sf-title');
  var descEl = document.getElementById('sf-desc');
  var errEl = document.getElementById('sf-err');
  var actionBtn = document.getElementById('sf-action-btn');
  var cancelBtn = document.getElementById('sf-cancel-btn');
  var hintEl = document.getElementById('sf-hint');
  var busy = false;
  var finished = Boolean(cfg.initialError);

  function esc(s) {{
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/""/g, '&quot;');
  }}

  function b64uToBytes(s) {{
    var clean = String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    var pad = clean.length % 4;
    if (pad === 2) clean += '==';
    else if (pad === 3) clean += '=';
    var bin = atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }}

  function bytesToB64u(buf) {{
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }}

  function tryCloseSelf(fromClick) {{
    try {{ window.close(); }} catch (e1) {{}}
    try {{ var s = window.open('', '_self'); if (s) s.close(); }} catch (e2) {{}}
    if (fromClick && hintEl) {{
      setTimeout(function () {{
        if (!window.closed) {{
          hintEl.textContent = 'You can now switch back to your app and close this browser tab.';
        }}
      }}, 160);
    }}
  }}

  function postJson(path, bodyObj) {{
    return fetch((cfg.basePath || '') + path, {{
      method: 'POST',
      credentials: 'same-origin',
      headers: {{ 'Content-Type': 'application/json', 'Accept': 'application/json' }},
      body: JSON.stringify(bodyObj || {{}})
    }}).then(function (r) {{
      return r.json().catch(function () {{ return {{}}; }}).then(function (d) {{
        if (!r.ok) {{
          var e = new Error((d && d.message) || ('Request failed (HTTP ' + r.status + ')'));
          e.status = r.status;
          throw e;
        }}
        return d || {{}};
      }});
    }});
  }}

  function setError(msg) {{
    if (!errEl) return;
    errEl.textContent = msg || 'Could not complete passkey request.';
    errEl.classList.remove('hide');
  }}

  function clearError() {{
    if (!errEl) return;
    errEl.textContent = '';
    errEl.classList.add('hide');
  }}

  function showSuccess(title, htmlCopy) {{
    finished = true;
    busy = false;
    clearError();
    if (badgeEl) {{
      badgeEl.className = 'sf-badge ok';
      badgeEl.innerHTML = '<svg width=""28"" height=""28"" viewBox=""0 0 24 24"" fill=""none"" stroke=""currentColor"" stroke-width=""2.6"" stroke-linecap=""round"" stroke-linejoin=""round""><path d=""M5 12.5l4.5 4.5L19 7.5""/></svg>';
    }}
    if (titleEl) titleEl.textContent = title;
    if (descEl) descEl.innerHTML = htmlCopy;
    if (actionBtn) actionBtn.classList.add('hide');
    if (cancelBtn) {{
      cancelBtn.textContent = 'Close Tab';
      cancelBtn.className = 'sf-btn sf-btn-primary';
    }}
    tryCloseSelf(false);
    setTimeout(function () {{ tryCloseSelf(false); }}, 80);
  }}

  function mapErr(err) {{
    if (err && err.status) return err.message || 'Passkey request failed.';
    var n = err && String(err.name || '');
    if (n === 'NotAllowedError' || n === 'AbortError') return 'Passkey prompt was cancelled or timed out. Tap the button above to try again.';
    if (n === 'InvalidStateError') return 'This authenticator already has a passkey saved for this profile.';
    if (n === 'SecurityError') return 'Passkeys require HTTPS (or localhost) with a valid domain name.';
    if (n === 'NotSupportedError') return 'This browser or device does not support passkeys.';
    return (err && err.message) || 'Could not complete passkey request.';
  }}

  function runLogin() {{
    var challengeId = '';
    return postJson('/StreamFlix/Passkeys/Relay/Login/Challenge', {{
      stateId: cfg.stateId,
      confirmed: true
    }}).then(function (beginRes) {{
      if (!beginRes || !beginRes.challengeId || !beginRes.publicKey || !beginRes.publicKey.challenge) {{
        throw new Error((beginRes && beginRes.message) || 'Could not start passkey sign-in.');
      }}
      challengeId = String(beginRes.challengeId);
      var pk = beginRes.publicKey;
      return navigator.credentials.get({{
        publicKey: {{
          challenge: b64uToBytes(pk.challenge),
          rpId: String(pk.rpId || ''),
          timeout: typeof pk.timeout === 'number' ? pk.timeout : 120000,
          userVerification: pk.userVerification || 'required'
        }}
      }});
    }}).then(function (cred) {{
      if (!cred || !cred.response) throw new Error('No passkey credential was returned by this device.');
      var rawIdB64 = cred.rawId ? bytesToB64u(cred.rawId) : String(cred.id || '');
      return postJson('/StreamFlix/Passkeys/Login/Complete', {{
        challengeId: challengeId,
        credentialId: rawIdB64,
        clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
        authenticatorData: bytesToB64u(cred.response.authenticatorData),
        signature: bytesToB64u(cred.response.signature),
        relayStateId: cfg.stateId,
        confirmed: true
      }});
    }}).then(function (res) {{
      var who = (res && res.name) ? ('Signed in as <strong>' + esc(res.name) + '</strong>. ') : '';
      showSuccess('Signed in to ' + cfg.brandUpper, who + 'Return to your app — it will unlock automatically.');
    }});
  }}

  function runRegister() {{
    var challengeId = '';
    return postJson('/StreamFlix/Passkeys/Relay/Register/Challenge', {{
      stateId: cfg.stateId,
      confirmed: true
    }}).then(function (beginRes) {{
      if (!beginRes || !beginRes.challengeId || !beginRes.publicKey || !beginRes.publicKey.challenge) {{
        throw new Error((beginRes && beginRes.message) || 'Could not start passkey registration.');
      }}
      challengeId = String(beginRes.challengeId);
      var pk = beginRes.publicKey;
      var excludeList = Array.isArray(pk.excludeCredentials) ? pk.excludeCredentials.map(function (c) {{
        return {{ type: c.type || 'public-key', id: b64uToBytes(c.id) }};
      }}) : [];
      return navigator.credentials.create({{
        publicKey: {{
          challenge: b64uToBytes(pk.challenge),
          rp: pk.rp,
          user: {{
            id: b64uToBytes(pk.user && pk.user.id),
            name: String((pk.user && pk.user.name) || 'member'),
            displayName: String((pk.user && pk.user.displayName) || 'Member')
          }},
          pubKeyCredParams: Array.isArray(pk.pubKeyCredParams) ? pk.pubKeyCredParams : [{{ type: 'public-key', alg: -7 }}, {{ type: 'public-key', alg: -257 }}],
          timeout: typeof pk.timeout === 'number' ? pk.timeout : 120000,
          attestation: pk.attestation || 'none',
          authenticatorSelection: pk.authenticatorSelection || {{ residentKey: 'required', requireResidentKey: true, userVerification: 'required' }},
          excludeCredentials: excludeList
        }}
      }});
    }}).then(function (cred) {{
      if (!cred || !cred.response || !cred.response.attestationObject || !cred.response.clientDataJSON) {{
        throw new Error('No passkey attestation was returned by this device.');
      }}
      return postJson('/StreamFlix/Passkeys/Relay/Register/Complete', {{
        stateId: cfg.stateId,
        challengeId: challengeId,
        clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
        attestationObject: bytesToB64u(cred.response.attestationObject),
        confirmed: true
      }});
    }}).then(function () {{
      showSuccess('Passkey Saved', 'Saved <strong>' + esc(cfg.label || 'Passkey') + '</strong> for <strong>' + esc(cfg.profileName || 'your profile') + '</strong>. Return to your app — you can close this browser tab.');
    }});
  }}

  if (actionBtn) {{
    actionBtn.addEventListener('click', function () {{
      if (busy || finished) return;
      if (typeof window.PublicKeyCredential !== 'function' || !navigator.credentials) {{
        setError('This browser does not support WebAuthn passkeys. Open this link in Chrome, Safari, Firefox, or Edge.');
        return;
      }}
      busy = true;
      clearError();
      var origLabel = actionBtn.textContent;
      actionBtn.disabled = true;
      actionBtn.textContent = 'Waiting for device…';
      var runner = cfg.kind === 'register' ? runRegister() : runLogin();
      runner.catch(function (err) {{
        busy = false;
        actionBtn.disabled = false;
        actionBtn.textContent = origLabel;
        setError(mapErr(err));
      }});
    }});
  }}

  if (cancelBtn) {{
    cancelBtn.addEventListener('click', function () {{
      if (finished || !cfg.stateId) {{
        tryCloseSelf(true);
        return;
      }}
      finished = true;
      if (actionBtn) actionBtn.classList.add('hide');
      postJson('/StreamFlix/Passkeys/Relay/Cancel', {{ stateId: cfg.stateId }}).catch(function () {{}}).then(function () {{
        if (titleEl) titleEl.textContent = 'Passkey request cancelled';
        if (descEl) descEl.textContent = 'You can return to your app and close this browser tab.';
        cancelBtn.textContent = 'Close Tab';
        tryCloseSelf(true);
      }});
    }});
  }}
}})();
</script>
</body>
</html>";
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
