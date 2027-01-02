using System;
using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Pure-.NET WebAuthn / FIDO2 cryptographic verification, bounded RFC 8949 CBOR decoding,
/// origin/RP-ID validation, and atomic single-use challenge management (zero external NuGet dependencies).
/// Supports <c>ES256</c> (COSE alg -7, P-256 + SHA-256) and <c>RS256</c> (COSE alg -257, RSASSA-PKCS1-v1_5 + SHA-256).
/// </summary>
public static class StreamFlixWebAuthnService
{
    public const int AlgEs256 = -7;
    public const int AlgRs256 = -257;

    public const int MaxPasskeysPerProfile = 10;
    public const int MaxPasskeysGlobal = 200;
    public const int MaxLabelLength = 64;

    internal const int MaxCborBytes = 16_384;
    internal const int MaxCborDepth = 8;
    internal const int MaxCborCollectionItems = 64;
    internal const int MaxCborNodes = 512;
    internal const int MaxClientDataBytes = 4_096;
    internal const int MaxPendingChallenges = 512;
    internal const int MaxPendingLoginRelays = 192;
    internal const int MaxPendingRegisterRelays = 64;
    internal const int MaxPendingRelays = MaxPendingLoginRelays + MaxPendingRegisterRelays;
    internal const int MaxInvalidRelayPollAttempts = 5;
    private const string RelayCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    internal static readonly TimeSpan ChallengeTtl = TimeSpan.FromMinutes(2);
    internal static readonly TimeSpan LoginRelayTtl = TimeSpan.FromMinutes(3);
    internal static readonly TimeSpan RegisterRelayTtl = TimeSpan.FromMinutes(2);
    internal static readonly TimeSpan RelayHandoffClaimTtl = TimeSpan.FromSeconds(90);

    public const string RelayKindLogin = "login";
    public const string RelayKindRegister = "register";

    private const byte FlagUserPresent = 0x01;
    private const byte FlagUserVerified = 0x04;
    private const byte FlagAttestedCredentialData = 0x40;
    private const byte FlagExtensionData = 0x80;

    private static readonly ConcurrentDictionary<string, PendingChallenge> PendingChallenges = new(StringComparer.Ordinal);
    private static readonly ConcurrentDictionary<string, PendingPasskeyRelay> PendingRelays = new(StringComparer.Ordinal);
    private static readonly object ChallengePruneLock = new();
    private static readonly object RelayLock = new();
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
    private static readonly char[] OriginDisallowedSuffixChars = { '/', '?', '#' };

    public sealed record PendingChallenge(
        string ChallengeId,
        string Kind,
        string ChallengeBase64Url,
        string ExpectedOrigin,
        string RpId,
        string? ProfileId,
        string? JellyfinUserId,
        DateTimeOffset ExpiresAtUtc);

    public sealed record VerifiedRegistration(
        string CredentialIdBase64Url,
        int Algorithm,
        string PublicKeySpkiBase64,
        uint SignCount,
        string RpId);

    public sealed record VerifiedAssertion(
        uint NewSignCount);

    public sealed record WebAuthnVerificationResult<T>(
        bool Ok,
        T? Value,
        string ErrorCode,
        string ErrorDetail)
    {
        public static WebAuthnVerificationResult<T> Success(T value) => new(true, value, string.Empty, string.Empty);

        public static WebAuthnVerificationResult<T> Fail(string code, string detail) => new(false, default, code, detail);
    }

    public sealed record PasskeyRelayLaunchView(
        string StateId,
        string Kind,
        string ExpectedOrigin,
        string RpId,
        string? ProfileId,
        string? ProfileName,
        string? Label,
        string? JellyfinUserId,
        string? Username,
        string? VerificationCode,
        string? DeviceName,
        string? AppName,
        string? BoundChallengeId,
        DateTimeOffset ExpiresAtUtc);

    public sealed record PasskeyRelayLoginHandoff(
        string ProfileId,
        string JellyfinUserId,
        string CredentialId,
        string ExpectedOrigin,
        string RpId,
        string? DeviceId,
        string? DeviceName,
        string? AppName,
        string? AppVersion);

    public sealed record PasskeyRelayRegisterHandoff(
        string ProfileId,
        object Passkey,
        List<object> Passkeys);

    public sealed record PasskeyRelayPollResult(
        string Status,
        string Kind,
        PasskeyRelayLoginHandoff? LoginHandoff,
        PasskeyRelayRegisterHandoff? RegisterHandoff,
        string? ErrorMessage);

    private sealed class PendingPasskeyRelay
    {
        public required string StateId { get; init; }

        public required string Kind { get; init; }

        public required byte[] PollSecretHash { get; init; }

        public required string ExpectedOrigin { get; init; }

        public required string RpId { get; init; }

        public string? ProfileId { get; init; }

        public string? ProfileName { get; init; }

        public string? Label { get; init; }

        public string? JellyfinUserId { get; init; }

        public string? Username { get; init; }

        public string? DeviceId { get; init; }

        public string? DeviceName { get; init; }

        public string? AppName { get; init; }

        public string? AppVersion { get; init; }

        public string? VerificationCode { get; init; }

        public DateTimeOffset ExpiresAtUtc { get; init; }

        public DateTimeOffset HandoffExpiresAtUtc { get; set; }

        public string? BoundChallengeId { get; set; }

        public bool Completed { get; set; }

        public bool Claimed { get; set; }

        public int InvalidPollAttempts { get; set; }

        public PasskeyRelayLoginHandoff? LoginHandoff { get; set; }

        public PasskeyRelayRegisterHandoff? RegisterHandoff { get; set; }

        public string? ErrorMessage { get; set; }
    }

    internal static void ResetChallengesForTests() => PendingChallenges.Clear();

    internal static int PendingChallengeCount => PendingChallenges.Count;

    internal static void ResetRelaysForTests()
    {
        lock (RelayLock)
        {
            PendingRelays.Clear();
        }
    }

    internal static int PendingRelayCount => PendingRelays.Count;

    /// <summary>
    /// Creates a short-lived system-browser login relay bound to a canonical origin/RP ID, a visual
    /// verification code, and a one-time cryptographic <c>pollSecret</c> (stored as SHA-256 only).
    /// </summary>
    public static (string StateId, string PollSecret, string VerificationCode) CreateLoginRelay(
        string expectedOrigin,
        string rpId,
        string? deviceId = null,
        string? deviceName = null,
        string? appName = null,
        string? appVersion = null,
        DateTimeOffset? nowUtc = null)
    {
        var now = nowUtc ?? DateTimeOffset.UtcNow;
        var stateId = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var pollSecret = Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var verificationCode = GenerateRelayVerificationCode();
        var entry = new PendingPasskeyRelay
        {
            StateId = stateId,
            Kind = RelayKindLogin,
            PollSecretHash = SHA256.HashData(Encoding.ASCII.GetBytes(pollSecret)),
            ExpectedOrigin = expectedOrigin,
            RpId = rpId,
            DeviceId = deviceId,
            DeviceName = deviceName,
            AppName = appName,
            AppVersion = appVersion,
            VerificationCode = verificationCode,
            ExpiresAtUtc = now.Add(LoginRelayTtl),
            HandoffExpiresAtUtc = now.Add(LoginRelayTtl),
        };
        RegisterPendingRelay(entry, now);
        return (stateId, pollSecret, verificationCode);
    }

    /// <summary>
    /// Creates a short-lived, single-use system-browser registration relay scoped strictly to one authenticated
    /// non-Kids profile; no reusable session token is exposed to the external browser.
    /// </summary>
    public static (string StateId, string PollSecret) CreateRegisterRelay(
        string expectedOrigin,
        string rpId,
        string profileId,
        string profileName,
        string jellyfinUserId,
        string username,
        string label,
        DateTimeOffset? nowUtc = null)
    {
        var now = nowUtc ?? DateTimeOffset.UtcNow;
        var stateId = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var pollSecret = Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var entry = new PendingPasskeyRelay
        {
            StateId = stateId,
            Kind = RelayKindRegister,
            PollSecretHash = SHA256.HashData(Encoding.ASCII.GetBytes(pollSecret)),
            ExpectedOrigin = expectedOrigin,
            RpId = rpId,
            ProfileId = profileId,
            ProfileName = profileName,
            JellyfinUserId = jellyfinUserId,
            Username = username,
            Label = NormalizePasskeyLabel(label, "Passkey"),
            ExpiresAtUtc = now.Add(RegisterRelayTtl),
            HandoffExpiresAtUtc = now.Add(RegisterRelayTtl),
        };
        RegisterPendingRelay(entry, now);
        return (stateId, pollSecret);
    }

    public static bool TryPeekPendingRelay(
        string? rawStateId,
        string? expectedKind,
        out PasskeyRelayLaunchView? view,
        out string? deviceId,
        out string? deviceName,
        out string? appName,
        out string? appVersion,
        DateTimeOffset? nowUtc = null)
    {
        view = null;
        deviceId = null;
        deviceName = null;
        appName = null;
        appVersion = null;
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState))
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay)
                || relay.Completed
                || relay.Claimed
                || !string.IsNullOrEmpty(relay.ErrorMessage)
                || now >= relay.ExpiresAtUtc)
            {
                return false;
            }

            if (!string.IsNullOrEmpty(expectedKind)
                && !string.Equals(relay.Kind, expectedKind, StringComparison.Ordinal))
            {
                return false;
            }

            view = new PasskeyRelayLaunchView(
                StateId: relay.StateId,
                Kind: relay.Kind,
                ExpectedOrigin: relay.ExpectedOrigin,
                RpId: relay.RpId,
                ProfileId: relay.ProfileId,
                ProfileName: relay.ProfileName,
                Label: relay.Label,
                JellyfinUserId: relay.JellyfinUserId,
                Username: relay.Username,
                VerificationCode: relay.VerificationCode,
                DeviceName: relay.DeviceName,
                AppName: relay.AppName,
                BoundChallengeId: relay.BoundChallengeId,
                ExpiresAtUtc: relay.ExpiresAtUtc);
            deviceId = relay.DeviceId;
            deviceName = relay.DeviceName;
            appName = relay.AppName;
            appVersion = relay.AppVersion;
            return true;
        }
    }

    /// <summary>
    /// Atomically binds a freshly generated login or registration challenge to an active relay,
    /// invalidating any prior unconsumed challenge created for the same relay.
    /// </summary>
    public static bool TryBindChallengeToRelay(
        string? rawStateId,
        string expectedKind,
        string challengeId,
        string expectedOrigin,
        string expectedRpId,
        DateTimeOffset? nowUtc = null)
    {
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState)
            || string.IsNullOrWhiteSpace(expectedKind)
            || string.IsNullOrWhiteSpace(challengeId))
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        string? previousChallengeId = null;
        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay)
                || !string.Equals(relay.Kind, expectedKind, StringComparison.Ordinal)
                || relay.Completed
                || relay.Claimed
                || !string.IsNullOrEmpty(relay.ErrorMessage)
                || now >= relay.ExpiresAtUtc
                || !string.Equals(relay.ExpectedOrigin, expectedOrigin, StringComparison.Ordinal)
                || !string.Equals(relay.RpId, expectedRpId, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            previousChallengeId = relay.BoundChallengeId;
            relay.BoundChallengeId = challengeId.Trim();
        }

        if (!string.IsNullOrWhiteSpace(previousChallengeId)
            && !string.Equals(previousChallengeId, challengeId.Trim(), StringComparison.Ordinal))
        {
            PendingChallenges.TryRemove(previousChallengeId, out _);
        }

        return true;
    }

    public static bool TryBindRegisterChallengeToRelay(
        string? rawStateId,
        string challengeId,
        string expectedOrigin,
        string expectedRpId,
        DateTimeOffset? nowUtc = null)
        => TryBindChallengeToRelay(rawStateId, RelayKindRegister, challengeId, expectedOrigin, expectedRpId, nowUtc);

    public static bool TryCompleteLoginRelay(
        string? rawStateId,
        string boundChallengeId,
        string expectedOrigin,
        string expectedRpId,
        PasskeyRelayLoginHandoff handoff,
        DateTimeOffset? nowUtc = null)
    {
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState)
            || string.IsNullOrWhiteSpace(boundChallengeId)
            || handoff == null)
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay)
                || !string.Equals(relay.Kind, RelayKindLogin, StringComparison.Ordinal)
                || relay.Completed
                || relay.Claimed
                || !string.IsNullOrEmpty(relay.ErrorMessage)
                || now >= relay.ExpiresAtUtc
                || !string.Equals(relay.BoundChallengeId, boundChallengeId.Trim(), StringComparison.Ordinal)
                || !string.Equals(relay.ExpectedOrigin, expectedOrigin, StringComparison.Ordinal)
                || !string.Equals(relay.RpId, expectedRpId, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            relay.Completed = true;
            relay.LoginHandoff = handoff;
            relay.HandoffExpiresAtUtc = now.Add(RelayHandoffClaimTtl);
            return true;
        }
    }

    public static bool TryCompleteRegisterRelay(
        string? rawStateId,
        string boundChallengeId,
        string expectedOrigin,
        string expectedRpId,
        PasskeyRelayRegisterHandoff handoff,
        DateTimeOffset? nowUtc = null)
    {
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState)
            || string.IsNullOrWhiteSpace(boundChallengeId)
            || handoff == null)
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay)
                || !string.Equals(relay.Kind, RelayKindRegister, StringComparison.Ordinal)
                || relay.Completed
                || relay.Claimed
                || !string.IsNullOrEmpty(relay.ErrorMessage)
                || now >= relay.ExpiresAtUtc
                || !string.Equals(relay.BoundChallengeId, boundChallengeId.Trim(), StringComparison.Ordinal)
                || !string.Equals(relay.ExpectedOrigin, expectedOrigin, StringComparison.Ordinal)
                || !string.Equals(relay.RpId, expectedRpId, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            relay.Completed = true;
            relay.RegisterHandoff = handoff;
            relay.HandoffExpiresAtUtc = now.Add(RelayHandoffClaimTtl);
            return true;
        }
    }

    public static bool TryFailOrCancelRelay(string? rawStateId, string errorMessage, DateTimeOffset? nowUtc = null)
    {
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState))
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        var cleanMsg = NormalizePasskeyLabel(errorMessage, "Passkey request was cancelled.");
        string? boundChallengeToDrop = null;
        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay)
                || relay.Completed
                || relay.Claimed
                || !string.IsNullOrEmpty(relay.ErrorMessage)
                || now >= relay.ExpiresAtUtc)
            {
                return false;
            }

            boundChallengeToDrop = relay.BoundChallengeId;
            relay.BoundChallengeId = null;
            relay.ErrorMessage = cleanMsg;
            relay.HandoffExpiresAtUtc = now.Add(RelayHandoffClaimTtl);
        }

        if (!string.IsNullOrWhiteSpace(boundChallengeToDrop))
        {
            PendingChallenges.TryRemove(boundChallengeToDrop, out _);
        }

        return true;
    }

    public static void TryRollbackRegisterRelay(string? rawStateId, string errorMessage, DateTimeOffset? nowUtc = null)
    {
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState))
        {
            return;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        var cleanMsg = NormalizePasskeyLabel(errorMessage, "Could not persist passkey configuration.");
        lock (RelayLock)
        {
            if (PendingRelays.TryGetValue(cleanState, out var relay)
                && string.Equals(relay.Kind, RelayKindRegister, StringComparison.Ordinal)
                && !relay.Claimed)
            {
                relay.Completed = false;
                relay.RegisterHandoff = null;
                relay.ErrorMessage = cleanMsg;
                relay.HandoffExpiresAtUtc = now.Add(RelayHandoffClaimTtl);
            }
        }
    }

    public static PasskeyRelayPollResult PollOrClaimRelay(
        string? rawStateId,
        string? rawPollSecret,
        DateTimeOffset? nowUtc = null,
        string? expectedKind = null)
    {
        var cleanSecret = (rawPollSecret ?? string.Empty).Trim();
        if (!TryNormalizeRelayStateId(rawStateId, out var cleanState)
            || cleanSecret.Length < 24
            || cleanSecret.Length > 128)
        {
            return new PasskeyRelayPollResult("invalid", string.Empty, null, null, "Invalid passkey relay parameters.");
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        var candidateHash = SHA256.HashData(Encoding.ASCII.GetBytes(cleanSecret));

        lock (RelayLock)
        {
            PruneRelaysNoLock(now);
            if (!PendingRelays.TryGetValue(cleanState, out var relay))
            {
                return new PasskeyRelayPollResult("expired", string.Empty, null, null, null);
            }

            if (!string.IsNullOrEmpty(expectedKind)
                && !string.Equals(relay.Kind, expectedKind, StringComparison.Ordinal))
            {
                return new PasskeyRelayPollResult("expired", string.Empty, null, null, null);
            }

            if (!CryptographicOperations.FixedTimeEquals(candidateHash, relay.PollSecretHash))
            {
                relay.InvalidPollAttempts++;
                if (relay.InvalidPollAttempts >= MaxInvalidRelayPollAttempts)
                {
                    PendingRelays.TryRemove(cleanState, out _);
                }

                return new PasskeyRelayPollResult("invalid", string.Empty, null, null, "Invalid passkey relay poll secret.");
            }

            if (relay.Claimed)
            {
                PendingRelays.TryRemove(cleanState, out _);
                return new PasskeyRelayPollResult("expired", relay.Kind, null, null, null);
            }

            if (!string.IsNullOrWhiteSpace(relay.ErrorMessage))
            {
                var err = relay.ErrorMessage;
                relay.Claimed = true;
                PendingRelays.TryRemove(cleanState, out _);
                return new PasskeyRelayPollResult("error", relay.Kind, null, null, err);
            }

            if (relay.Completed)
            {
                if (now >= relay.HandoffExpiresAtUtc)
                {
                    PendingRelays.TryRemove(cleanState, out _);
                    return new PasskeyRelayPollResult("expired", relay.Kind, null, null, null);
                }

                var loginHandoff = relay.LoginHandoff;
                var regHandoff = relay.RegisterHandoff;
                relay.Claimed = true;
                PendingRelays.TryRemove(cleanState, out _);
                return new PasskeyRelayPollResult("complete", relay.Kind, loginHandoff, regHandoff, null);
            }

            if (now >= relay.ExpiresAtUtc)
            {
                PendingRelays.TryRemove(cleanState, out _);
                return new PasskeyRelayPollResult("expired", relay.Kind, null, null, null);
            }

            return new PasskeyRelayPollResult("pending", relay.Kind, null, null, null);
        }
    }

    private static bool TryNormalizeRelayStateId(string? rawStateId, out string cleanState)
    {
        cleanState = (rawStateId ?? string.Empty).Trim().ToLowerInvariant();
        if (cleanState.Length < 16 || cleanState.Length > 64)
        {
            cleanState = string.Empty;
            return false;
        }

        foreach (var ch in cleanState)
        {
            if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')))
            {
                cleanState = string.Empty;
                return false;
            }
        }

        return true;
    }

    private static string GenerateRelayVerificationCode()
    {
        Span<byte> bytes = stackalloc byte[6];
        RandomNumberGenerator.Fill(bytes);
        Span<char> chars = stackalloc char[7];
        for (var i = 0; i < 6; i++)
        {
            var dest = i < 3 ? i : i + 1;
            chars[dest] = RelayCodeAlphabet[bytes[i] % RelayCodeAlphabet.Length];
        }

        chars[3] = '-';
        return new string(chars);
    }

    private static void RegisterPendingRelay(PendingPasskeyRelay entry, DateTimeOffset nowUtc)
    {
        var kindLimit = string.Equals(entry.Kind, RelayKindRegister, StringComparison.Ordinal)
            ? MaxPendingRegisterRelays
            : MaxPendingLoginRelays;

        lock (RelayLock)
        {
            PruneRelaysNoLock(nowUtc);
            // Enforce strict per-kind quotas so unauthenticated login-relay floods can never evict
            // authenticated registration relays, and prefer evicting uncompleted relays first.
            var sameKind = PendingRelays
                .Where(kv => string.Equals(kv.Value.Kind, entry.Kind, StringComparison.Ordinal))
                .ToList();
            if (sameKind.Count >= kindLimit)
            {
                var toDrop = Math.Max(1, kindLimit / 4);
                var candidates = sameKind
                    .OrderBy(kv => kv.Value.Completed ? 1 : 0)
                    .ThenBy(kv => kv.Value.ExpiresAtUtc)
                    .Take(toDrop)
                    .Select(kv => kv.Key)
                    .ToList();
                foreach (var oldKey in candidates)
                {
                    PendingRelays.TryRemove(oldKey, out _);
                }
            }

            PendingRelays[entry.StateId] = entry;
        }
    }

    private static void PruneRelaysNoLock(DateTimeOffset nowUtc)
    {
        if (PendingRelays.IsEmpty)
        {
            return;
        }

        foreach (var kv in PendingRelays)
        {
            var r = kv.Value;
            var expired = r.Claimed
                || ((r.Completed || !string.IsNullOrEmpty(r.ErrorMessage)) && nowUtc >= r.HandoffExpiresAtUtc)
                || (!r.Completed && string.IsNullOrEmpty(r.ErrorMessage) && nowUtc >= r.ExpiresAtUtc);
            if (expired)
            {
                PendingRelays.TryRemove(kv.Key, out _);
            }
        }
    }

    /// <summary>
    /// Creates and stores a cryptographically random 32-byte WebAuthn challenge bound to a canonical
    /// origin, RP ID, flow kind (<c>register</c> or <c>login</c>), and optional profile/user scope.
    /// </summary>
    public static PendingChallenge CreateChallenge(
        string kind,
        string expectedOrigin,
        string rpId,
        string? profileId = null,
        string? jellyfinUserId = null,
        DateTimeOffset? nowUtc = null)
    {
        var now = nowUtc ?? DateTimeOffset.UtcNow;
        if (PendingChallenges.Count >= MaxPendingChallenges)
        {
            PruneChallenges(now);
        }

        var challengeId = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var challengeBytes = RandomNumberGenerator.GetBytes(32);
        var entry = new PendingChallenge(
            ChallengeId: challengeId,
            Kind: kind,
            ChallengeBase64Url: Base64UrlEncode(challengeBytes),
            ExpectedOrigin: expectedOrigin,
            RpId: rpId,
            ProfileId: profileId,
            JellyfinUserId: jellyfinUserId,
            ExpiresAtUtc: now.Add(ChallengeTtl));

        PendingChallenges[challengeId] = entry;
        return entry;
    }

    /// <summary>
    /// Atomically removes and validates a pending challenge so replays and concurrent requests cannot reuse it.
    /// </summary>
    public static bool TryConsumeChallenge(
        string? challengeId,
        string expectedKind,
        out PendingChallenge? challenge,
        DateTimeOffset? nowUtc = null)
    {
        challenge = null;
        if (string.IsNullOrWhiteSpace(challengeId) || challengeId.Length > 64)
        {
            return false;
        }

        var key = challengeId.Trim();
        if (!PendingChallenges.TryRemove(key, out var found))
        {
            return false;
        }

        var now = nowUtc ?? DateTimeOffset.UtcNow;
        if (found.ExpiresAtUtc <= now
            || !string.Equals(found.Kind, expectedKind, StringComparison.Ordinal))
        {
            return false;
        }

        challenge = found;
        return true;
    }

    private static void PruneChallenges(DateTimeOffset nowUtc)
    {
        lock (ChallengePruneLock)
        {
            if (PendingChallenges.Count < MaxPendingChallenges)
            {
                return;
            }

            foreach (var kv in PendingChallenges)
            {
                if (kv.Value.ExpiresAtUtc <= nowUtc)
                {
                    PendingChallenges.TryRemove(kv.Key, out _);
                }
            }

            if (PendingChallenges.Count < MaxPendingChallenges)
            {
                return;
            }

            var toRemove = Math.Max(1, MaxPendingChallenges / 4);
            var oldest = PendingChallenges
                .OrderBy(kv => kv.Value.ExpiresAtUtc)
                .Take(toRemove)
                .Select(kv => kv.Key)
                .ToList();
            foreach (var oldKey in oldest)
            {
                PendingChallenges.TryRemove(oldKey, out _);
            }
        }
    }

    /// <summary>
    /// Validates and normalizes an allowed WebAuthn origin and derives its canonical RP ID.
    /// Permits <c>https://</c> DNS origins and local-development <c>http://localhost</c> (or <c>*.localhost</c>) only.
    /// Raw IPv4/IPv6 literals are always rejected per W3C WebAuthn RP ID rules.
    /// </summary>
    public static bool TryNormalizeOriginAndRpId(string? rawOriginOrUrl, out string normalizedOrigin, out string rpId)
    {
        normalizedOrigin = string.Empty;
        rpId = string.Empty;
        if (string.IsNullOrWhiteSpace(rawOriginOrUrl))
        {
            return false;
        }

        var trimmed = rawOriginOrUrl.Trim();
        if (trimmed.Length > 512 || trimmed.Any(char.IsControl))
        {
            return false;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
            || !string.IsNullOrEmpty(uri.UserInfo)
            || string.IsNullOrWhiteSpace(uri.IdnHost))
        {
            return false;
        }

        var scheme = uri.Scheme.ToLowerInvariant();
        var host = uri.IdnHost.Trim().TrimEnd('.').ToLowerInvariant();
        if (host.Length == 0
            || host.Length > 253
            || host.Contains('*')
            || host.Any(char.IsWhiteSpace)
            || host.StartsWith('.')
            || host.Contains("..", StringComparison.Ordinal))
        {
            return false;
        }

        // W3C WebAuthn forbids all IPv4/IPv6 literals (including 127.0.0.1 and ::1) as RP IDs.
        if (uri.HostNameType != UriHostNameType.Dns
            || IPAddress.TryParse(host.Trim('[', ']'), out _))
        {
            return false;
        }

        var isHttps = string.Equals(scheme, "https", StringComparison.Ordinal);
        var isLocalhost = string.Equals(host, "localhost", StringComparison.Ordinal)
            || host.EndsWith(".localhost", StringComparison.Ordinal);
        var isHttpLocal = string.Equals(scheme, "http", StringComparison.Ordinal) && isLocalhost;
        if (!isHttps && !isHttpLocal)
        {
            return false;
        }

        if (uri.Port <= 0 || uri.Port > 65535)
        {
            return false;
        }

        var defaultPort = isHttps ? 443 : 80;
        normalizedOrigin = uri.Port == defaultPort
            ? $"{scheme}://{host}"
            : $"{scheme}://{host}:{uri.Port}";
        rpId = host;
        return true;
    }

    /// <summary>
    /// Validates a serialized browser origin (such as <c>clientDataJSON.origin</c>, <c>topOrigin</c>, or the HTTP
    /// <c>Origin</c> header), rejecting paths, query strings, fragments, and surrounding whitespace.
    /// </summary>
    internal static bool TryNormalizeStrictOrigin(string? rawOrigin, out string normalizedOrigin)
    {
        normalizedOrigin = string.Empty;
        if (string.IsNullOrEmpty(rawOrigin) || rawOrigin.Length != rawOrigin.Trim().Length)
        {
            return false;
        }

        var sep = rawOrigin.IndexOf("://", StringComparison.Ordinal);
        if (sep < 0 || sep + 3 >= rawOrigin.Length || rawOrigin.IndexOfAny(OriginDisallowedSuffixChars, sep + 3) >= 0)
        {
            return false;
        }

        return TryNormalizeOriginAndRpId(rawOrigin, out normalizedOrigin, out _);
    }

    public static string NormalizePasskeyOriginSetting(string? rawOrigin)
    {
        if (string.IsNullOrWhiteSpace(rawOrigin))
        {
            return string.Empty;
        }

        return TryNormalizeOriginAndRpId(rawOrigin, out var norm, out _) ? norm : string.Empty;
    }

    public static string NormalizePasskeyLabel(string? rawLabel, string fallback = "Passkey")
    {
        if (string.IsNullOrWhiteSpace(rawLabel))
        {
            return fallback;
        }

        var sb = new StringBuilder(Math.Min(rawLabel.Length, MaxLabelLength));
        foreach (var ch in rawLabel.Trim())
        {
            if (char.IsControl(ch))
            {
                continue;
            }

            sb.Append(ch);
            if (sb.Length >= MaxLabelLength)
            {
                break;
            }
        }

        var clean = sb.ToString().Trim();
        return string.IsNullOrEmpty(clean) ? fallback : clean;
    }

    /// <summary>
    /// Enforces monotonic signature counters: synced authenticators that keep <c>signCount == 0</c> are permitted,
    /// while any non-zero stored counter that fails to advance (<c>newSignCount &lt;= storedSignCount</c>) is rejected as a clone.
    /// </summary>
    public static bool IsSignCountValid(uint storedSignCount, uint newSignCount) =>
        storedSignCount == 0 || newSignCount > storedSignCount;

    /// <summary>
    /// Verifies a WebAuthn registration response (<c>attestationObject</c> + <c>clientDataJSON</c>)
    /// and extracts the validated credential ID, algorithm, SPKI public key, and initial sign count.
    /// </summary>
    public static WebAuthnVerificationResult<VerifiedRegistration> VerifyRegistration(
        string? clientDataJsonBase64Url,
        string? attestationObjectBase64Url,
        string expectedChallengeBase64Url,
        string expectedOrigin,
        string expectedRpId)
    {
        if (!TryBase64UrlDecode(clientDataJsonBase64Url, MaxClientDataBytes, out var clientDataBytes))
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", "Malformed clientDataJSON.");
        }

        var cdErr = ValidateClientDataJson(clientDataBytes, "webauthn.create", expectedChallengeBase64Url, expectedOrigin);
        if (cdErr != null)
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", cdErr);
        }

        if (!TryBase64UrlDecode(attestationObjectBase64Url, MaxCborBytes, out var attBytes) || attBytes.Length < 4)
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", "Malformed attestationObject.");
        }

        if (!TryDecodeCbor(attBytes, out var attRoot, out var consumed) || consumed != attBytes.Length)
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", "Invalid or oversized CBOR attestationObject.");
        }

        if (attRoot.Kind != CborKind.Map || !attRoot.TryGetMapBytes("authData", out var authDataBytes))
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", "Missing authData in attestationObject.");
        }

        var parsedAuth = ParseAuthenticatorData(authDataBytes, expectedRpId, expectAttestedCredentialData: true);
        if (!parsedAuth.Ok || parsedAuth.Value == null)
        {
            return WebAuthnVerificationResult<VerifiedRegistration>.Fail("passkey_invalid", parsedAuth.ErrorDetail);
        }

        return WebAuthnVerificationResult<VerifiedRegistration>.Success(new VerifiedRegistration(
            CredentialIdBase64Url: parsedAuth.Value.CredentialIdBase64Url!,
            Algorithm: parsedAuth.Value.Algorithm,
            PublicKeySpkiBase64: parsedAuth.Value.PublicKeySpkiBase64!,
            SignCount: parsedAuth.Value.SignCount,
            RpId: expectedRpId));
    }

    /// <summary>
    /// Verifies a WebAuthn authentication assertion (<c>clientDataJSON</c>, <c>authenticatorData</c>, and <c>signature</c>)
    /// against a stored passkey credential, checking RP ID hash, UP/UV flags, cryptographic signature, and monotonic signCount.
    /// </summary>
    public static WebAuthnVerificationResult<VerifiedAssertion> VerifyAssertion(
        StreamFlixPasskeyCredential credential,
        string? clientDataJsonBase64Url,
        string? authenticatorDataBase64Url,
        string? signatureBase64Url,
        string expectedChallengeBase64Url,
        string expectedOrigin,
        string expectedRpId)
    {
        if (credential == null
            || string.IsNullOrWhiteSpace(credential.PublicKeySpkiBase64)
            || !string.Equals(credential.RpId, expectedRpId, StringComparison.OrdinalIgnoreCase))
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Credential RP ID mismatch.");
        }

        if (credential.Algorithm != AlgEs256 && credential.Algorithm != AlgRs256)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Unsupported passkey algorithm.");
        }

        if (!TryBase64UrlDecode(clientDataJsonBase64Url, MaxClientDataBytes, out var clientDataBytes))
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Malformed clientDataJSON.");
        }

        var cdErr = ValidateClientDataJson(clientDataBytes, "webauthn.get", expectedChallengeBase64Url, expectedOrigin);
        if (cdErr != null)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", cdErr);
        }

        if (!TryBase64UrlDecode(authenticatorDataBase64Url, MaxCborBytes, out var authDataBytes))
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Malformed authenticatorData.");
        }

        var parsedAuth = ParseAuthenticatorData(authDataBytes, expectedRpId, expectAttestedCredentialData: false);
        if (!parsedAuth.Ok || parsedAuth.Value == null)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", parsedAuth.ErrorDetail);
        }

        if (!TryBase64UrlDecode(signatureBase64Url, 1024, out var signatureBytes) || signatureBytes.Length < 8)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Malformed assertion signature.");
        }

        byte[] spkiBytes;
        try
        {
            spkiBytes = Convert.FromBase64String(credential.PublicKeySpkiBase64);
        }
        catch (FormatException)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Stored passkey public key is invalid.");
        }

        var clientDataHash = SHA256.HashData(clientDataBytes);
        var signedPayload = new byte[authDataBytes.Length + clientDataHash.Length];
        Buffer.BlockCopy(authDataBytes, 0, signedPayload, 0, authDataBytes.Length);
        Buffer.BlockCopy(clientDataHash, 0, signedPayload, authDataBytes.Length, clientDataHash.Length);

        var sigValid = VerifySignature(credential.Algorithm, spkiBytes, signedPayload, signatureBytes);
        if (!sigValid)
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_invalid", "Cryptographic assertion signature verification failed.");
        }

        if (!IsSignCountValid(credential.SignCount, parsedAuth.Value.SignCount))
        {
            return WebAuthnVerificationResult<VerifiedAssertion>.Fail("passkey_clone_detected", "Authenticator signCount rollback detected.");
        }

        return WebAuthnVerificationResult<VerifiedAssertion>.Success(new VerifiedAssertion(parsedAuth.Value.SignCount));
    }

    private static bool VerifySignature(int algorithm, byte[] spkiBytes, byte[] signedPayload, byte[] signatureBytes)
    {
        try
        {
            if (algorithm == AlgEs256)
            {
                // WebAuthn ES256 signatures are ASN.1 DER encoded (SEQUENCE { r, s }); for P-256 this is <= 72 bytes.
                if (signatureBytes.Length < 8 || signatureBytes.Length > 72 || signatureBytes[0] != 0x30)
                {
                    return false;
                }

                using var ecdsa = ECDsa.Create();
                ecdsa.ImportSubjectPublicKeyInfo(spkiBytes, out var readBytes);
                if (readBytes != spkiBytes.Length || ecdsa.KeySize != 256)
                {
                    return false;
                }

                return ecdsa.VerifyData(signedPayload, signatureBytes, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
            }

            if (algorithm == AlgRs256)
            {
                if (signatureBytes.Length < 256 || signatureBytes.Length > 512)
                {
                    return false;
                }

                using var rsa = RSA.Create();
                rsa.ImportSubjectPublicKeyInfo(spkiBytes, out var readBytes);
                if (readBytes != spkiBytes.Length || rsa.KeySize < 2048 || rsa.KeySize > 4096 || signatureBytes.Length != (rsa.KeySize + 7) / 8)
                {
                    return false;
                }

                return rsa.VerifyData(signedPayload, signatureBytes, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            }

            return false;
        }
        catch (CryptographicException)
        {
            return false;
        }
    }

    private static string? ValidateClientDataJson(
        byte[] clientDataBytes,
        string expectedType,
        string expectedChallengeBase64Url,
        string expectedOrigin)
    {
        try
        {
            using var doc = JsonDocument.Parse(clientDataBytes, new JsonDocumentOptions { MaxDepth = 8 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return "clientDataJSON must be a JSON object.";
            }

            if (!root.TryGetProperty("type", out var typeProp) || typeProp.ValueKind != JsonValueKind.String
                || !string.Equals(typeProp.GetString(), expectedType, StringComparison.Ordinal))
            {
                return "clientDataJSON type mismatch.";
            }

            if (!root.TryGetProperty("challenge", out var chalProp) || chalProp.ValueKind != JsonValueKind.String)
            {
                return "Missing challenge in clientDataJSON.";
            }

            var actualChal = Encoding.UTF8.GetBytes(chalProp.GetString() ?? string.Empty);
            var expectedChal = Encoding.UTF8.GetBytes(expectedChallengeBase64Url);
            if (actualChal.Length != expectedChal.Length
                || !CryptographicOperations.FixedTimeEquals(actualChal, expectedChal))
            {
                return "clientDataJSON challenge mismatch.";
            }

            if (!root.TryGetProperty("origin", out var originProp) || originProp.ValueKind != JsonValueKind.String)
            {
                return "Missing origin in clientDataJSON.";
            }

            if (!TryNormalizeStrictOrigin(originProp.GetString(), out var actualOrigin)
                || !string.Equals(actualOrigin, expectedOrigin, StringComparison.Ordinal))
            {
                return "clientDataJSON origin mismatch.";
            }

            if (root.TryGetProperty("crossOrigin", out var crossProp) && crossProp.ValueKind != JsonValueKind.False)
            {
                return "Cross-origin WebAuthn ceremonies are not permitted.";
            }

            if (root.TryGetProperty("topOrigin", out var topOriginProp) && topOriginProp.ValueKind != JsonValueKind.Null)
            {
                if (topOriginProp.ValueKind != JsonValueKind.String
                    || !TryNormalizeStrictOrigin(topOriginProp.GetString(), out var actualTopOrigin)
                    || !string.Equals(actualTopOrigin, expectedOrigin, StringComparison.Ordinal))
                {
                    return "Cross-origin topOrigin WebAuthn ceremonies are not permitted.";
                }
            }

            return null;
        }
        catch (JsonException)
        {
            return "Malformed clientDataJSON.";
        }
    }

    private sealed record ParsedAuthData(
        uint SignCount,
        string? CredentialIdBase64Url,
        int Algorithm,
        string? PublicKeySpkiBase64);

    private static WebAuthnVerificationResult<ParsedAuthData> ParseAuthenticatorData(
        byte[] authData,
        string expectedRpId,
        bool expectAttestedCredentialData)
    {
        if (authData == null || authData.Length < 37 || authData.Length > MaxCborBytes)
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Authenticator data length is out of bounds.");
        }

        var expectedRpHash = SHA256.HashData(Encoding.UTF8.GetBytes(expectedRpId));
        if (!CryptographicOperations.FixedTimeEquals(authData.AsSpan(0, 32), expectedRpHash))
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "RP ID hash mismatch.");
        }

        var flags = authData[32];
        if ((flags & FlagUserPresent) == 0)
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "User Present (UP) flag is not set.");
        }

        if ((flags & FlagUserVerified) == 0)
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "User Verified (UV) flag is required.");
        }

        var signCount = BinaryPrimitives.ReadUInt32BigEndian(authData.AsSpan(33, 4));
        var hasAttested = (flags & FlagAttestedCredentialData) != 0;
        var hasExtensions = (flags & FlagExtensionData) != 0;
        var offset = 37;

        string? credentialIdB64 = null;
        var algorithm = 0;
        string? publicKeySpkiB64 = null;

        if (expectAttestedCredentialData)
        {
            if (!hasAttested || authData.Length < 55)
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Missing attested credential data.");
            }

            // Skip 16-byte AAGUID (offset 37..53)
            var credIdLen = BinaryPrimitives.ReadUInt16BigEndian(authData.AsSpan(53, 2));
            if (credIdLen < 16 || credIdLen > 1023 || 55 + credIdLen >= authData.Length)
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Credential ID length is invalid.");
            }

            var credIdSpan = authData.AsSpan(55, credIdLen);
            credentialIdB64 = Base64UrlEncode(credIdSpan);
            offset = 55 + credIdLen;

            var remaining = authData.AsSpan(offset);
            if (!TryDecodeCbor(remaining, out var coseKey, out var coseConsumed))
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Invalid COSE public key CBOR.");
            }

            var keyResult = ExtractValidatedCosePublicKey(coseKey);
            if (!keyResult.Ok || keyResult.Value == null)
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", keyResult.ErrorDetail);
            }

            algorithm = keyResult.Value.Value.Algorithm;
            publicKeySpkiB64 = keyResult.Value.Value.SpkiBase64;
            offset += coseConsumed;
        }
        else if (hasAttested)
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Unexpected attested credential data in assertion.");
        }

        if (hasExtensions)
        {
            if (offset >= authData.Length)
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Missing CBOR extensions data.");
            }

            if (!TryDecodeCbor(authData.AsSpan(offset), out var extVal, out var extConsumed)
                || extVal.Kind != CborKind.Map
                || offset + extConsumed != authData.Length)
            {
                return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Malformed authenticator extension data.");
            }
        }
        else if (offset != authData.Length)
        {
            return WebAuthnVerificationResult<ParsedAuthData>.Fail("passkey_invalid", "Unexpected trailing bytes in authenticator data.");
        }

        return WebAuthnVerificationResult<ParsedAuthData>.Success(new ParsedAuthData(signCount, credentialIdB64, algorithm, publicKeySpkiB64));
    }

    private static WebAuthnVerificationResult<(int Algorithm, string SpkiBase64)?> ExtractValidatedCosePublicKey(CborValue coseKey)
    {
        if (coseKey.Kind != CborKind.Map)
        {
            return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "COSE public key must be a CBOR map.");
        }

        if (!coseKey.TryGetMapInt(1, out var kty) || !coseKey.TryGetMapInt(3, out var alg))
        {
            return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "COSE public key missing kty or alg.");
        }

        if (kty == 2 && alg == AlgEs256)
        {
            if (!coseKey.TryGetMapInt(-1, out var crv) || crv != 1)
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Unsupported EC curve; only P-256 is permitted.");
            }

            if (!coseKey.TryGetMapBytes(-2, out var x) || !coseKey.TryGetMapBytes(-3, out var y)
                || x.Length != 32 || y.Length != 32)
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Invalid P-256 coordinate lengths.");
            }

            try
            {
                using var ecdsa = ECDsa.Create(new ECParameters
                {
                    Curve = ECCurve.NamedCurves.nistP256,
                    Q = new ECPoint { X = x, Y = y },
                });
                var spki = ecdsa.ExportSubjectPublicKeyInfo();
                return WebAuthnVerificationResult<(int, string)?>.Success((AlgEs256, Convert.ToBase64String(spki)));
            }
            catch (CryptographicException)
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Invalid P-256 public key point.");
            }
        }

        if (kty == 3 && alg == AlgRs256)
        {
            if (!coseKey.TryGetMapBytes(-1, out var rawN) || !coseKey.TryGetMapBytes(-2, out var rawE))
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "RSA COSE key missing modulus or exponent.");
            }

            var n = TrimSingleLeadingZero(rawN);
            var e = TrimLeadingZeros(rawE);
            if (n.Length < 256 || n.Length > 512 || (n[0] & 0x80) == 0 || (n[n.Length - 1] & 1) == 0)
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "RSA modulus must be between 2048 and 4096 bits.");
            }

            if (e.Length == 0 || e.Length > 8 || (e[e.Length - 1] & 1) == 0 || (e.Length == 1 && e[0] < 3))
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Invalid RSA public exponent.");
            }

            try
            {
                using var rsa = RSA.Create(new RSAParameters { Modulus = n, Exponent = e });
                if (rsa.KeySize < 2048 || rsa.KeySize > 4096)
                {
                    return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "RSA key size out of permitted bounds.");
                }

                var spki = rsa.ExportSubjectPublicKeyInfo();
                return WebAuthnVerificationResult<(int, string)?>.Success((AlgRs256, Convert.ToBase64String(spki)));
            }
            catch (CryptographicException)
            {
                return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Invalid RSA public key parameters.");
            }
        }

        return WebAuthnVerificationResult<(int, string)?>.Fail("passkey_invalid", "Unsupported COSE key algorithm; only ES256 (-7) and RS256 (-257) are permitted.");
    }

    private static byte[] TrimSingleLeadingZero(byte[] bytes)
    {
        if (bytes.Length > 1 && bytes[0] == 0x00)
        {
            var trimmed = new byte[bytes.Length - 1];
            Buffer.BlockCopy(bytes, 1, trimmed, 0, trimmed.Length);
            return trimmed;
        }

        return bytes;
    }

    private static byte[] TrimLeadingZeros(byte[] bytes)
    {
        var idx = 0;
        while (idx < bytes.Length && bytes[idx] == 0x00)
        {
            idx++;
        }

        if (idx == 0)
        {
            return bytes;
        }

        var trimmed = new byte[bytes.Length - idx];
        if (trimmed.Length > 0)
        {
            Buffer.BlockCopy(bytes, idx, trimmed, 0, trimmed.Length);
        }

        return trimmed;
    }

    public static string Base64UrlEncode(ReadOnlySpan<byte> bytes)
    {
        var b64 = Convert.ToBase64String(bytes);
        return b64.TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    public static bool TryBase64UrlDecode(string? input, int maxBytes, out byte[] bytes)
    {
        bytes = Array.Empty<byte>();
        if (string.IsNullOrWhiteSpace(input))
        {
            return false;
        }

        var s = input.Trim();
        var maxChars = ((maxBytes + 2) / 3) * 4 + 4;
        if (s.Length == 0 || s.Length > maxChars)
        {
            return false;
        }

        foreach (var ch in s)
        {
            var ok = (ch >= 'A' && ch <= 'Z')
                || (ch >= 'a' && ch <= 'z')
                || (ch >= '0' && ch <= '9')
                || ch == '-'
                || ch == '_'
                || ch == '=';
            if (!ok)
            {
                return false;
            }
        }

        var padded = s.Replace('-', '+').Replace('_', '/');
        var mod = padded.Length % 4;
        if (mod == 1)
        {
            return false;
        }

        if (mod == 2)
        {
            padded += "==";
        }
        else if (mod == 3)
        {
            padded += "=";
        }

        try
        {
            var decoded = Convert.FromBase64String(padded);
            if (decoded.Length > maxBytes)
            {
                return false;
            }

            bytes = decoded;
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    // =========================================================================
    // MINIMAL BOUNDED RFC 8949 CBOR DECODER (ZERO EXTERNAL DEPENDENCIES)
    // =========================================================================

    internal enum CborKind
    {
        Int,
        Bytes,
        Text,
        Array,
        Map,
        Simple,
    }

    internal sealed class CborValue
    {
        public CborKind Kind { get; init; }

        public long IntValue { get; init; }

        public byte[]? BytesValue { get; init; }

        public string? TextValue { get; init; }

        public List<CborValue>? ArrayValue { get; init; }

        public List<(CborValue Key, CborValue Value)>? MapEntries { get; init; }

        public bool TryGetMapBytes(string key, out byte[] value)
        {
            value = Array.Empty<byte>();
            if (MapEntries == null)
            {
                return false;
            }

            foreach (var (k, v) in MapEntries)
            {
                if (k.Kind == CborKind.Text && string.Equals(k.TextValue, key, StringComparison.Ordinal)
                    && v.Kind == CborKind.Bytes && v.BytesValue != null)
                {
                    value = v.BytesValue;
                    return true;
                }
            }

            return false;
        }

        public bool TryGetMapBytes(long intKey, out byte[] value)
        {
            value = Array.Empty<byte>();
            if (MapEntries == null)
            {
                return false;
            }

            foreach (var (k, v) in MapEntries)
            {
                if (k.Kind == CborKind.Int && k.IntValue == intKey
                    && v.Kind == CborKind.Bytes && v.BytesValue != null)
                {
                    value = v.BytesValue;
                    return true;
                }
            }

            return false;
        }

        public bool TryGetMapInt(long intKey, out long value)
        {
            value = 0;
            if (MapEntries == null)
            {
                return false;
            }

            foreach (var (k, v) in MapEntries)
            {
                if (k.Kind == CborKind.Int && k.IntValue == intKey && v.Kind == CborKind.Int)
                {
                    value = v.IntValue;
                    return true;
                }
            }

            return false;
        }
    }

    internal static bool TryDecodeCbor(ReadOnlySpan<byte> data, out CborValue value, out int bytesConsumed)
    {
        value = new CborValue { Kind = CborKind.Simple };
        bytesConsumed = 0;
        if (data.IsEmpty || data.Length > MaxCborBytes)
        {
            return false;
        }

        var offset = 0;
        var nodesVisited = 0;
        if (!TryReadCborItem(data, ref offset, depth: 0, ref nodesVisited, out value))
        {
            return false;
        }

        bytesConsumed = offset;
        return true;
    }

    private static bool TryReadCborItem(ReadOnlySpan<byte> data, ref int offset, int depth, ref int nodesVisited, out CborValue value)
    {
        value = new CborValue { Kind = CborKind.Simple };
        if (depth > MaxCborDepth || offset >= data.Length || ++nodesVisited > MaxCborNodes)
        {
            return false;
        }

        var head = data[offset++];
        var major = head >> 5;
        var addInfo = head & 0x1F;

        // Indefinite-length (31) and reserved (28..30) encodings are strictly rejected.
        if (addInfo >= 28)
        {
            return false;
        }

        if (major == 7)
        {
            // Simple values (20=false, 21=true, 22=null, 23=undefined) or bounded simple/float skip
            if (addInfo == 24)
            {
                // RFC 8949 section 3.3: simple values 0..31 are not well-formed in the 1-byte form.
                if (offset + 1 > data.Length || data[offset] < 32)
                {
                    return false;
                }

                offset += 1;
            }
            else if (addInfo == 25)
            {
                if (offset + 2 > data.Length)
                {
                    return false;
                }

                offset += 2;
            }
            else if (addInfo == 26)
            {
                if (offset + 4 > data.Length)
                {
                    return false;
                }

                offset += 4;
            }
            else if (addInfo == 27)
            {
                if (offset + 8 > data.Length)
                {
                    return false;
                }

                offset += 8;
            }

            value = new CborValue { Kind = CborKind.Simple };
            return true;
        }

        if (!TryReadCborUint(data, ref offset, addInfo, out var arg))
        {
            return false;
        }

        switch (major)
        {
            case 0: // Unsigned integer
                if (arg > long.MaxValue)
                {
                    return false;
                }

                value = new CborValue { Kind = CborKind.Int, IntValue = (long)arg };
                return true;

            case 1: // Negative integer (-1 - arg)
                if (arg > long.MaxValue)
                {
                    return false;
                }

                value = new CborValue { Kind = CborKind.Int, IntValue = -1L - (long)arg };
                return true;

            case 2: // Byte string
                if (arg > (ulong)(data.Length - offset) || arg > MaxCborBytes)
                {
                    return false;
                }

                var bLen = (int)arg;
                var bytes = data.Slice(offset, bLen).ToArray();
                offset += bLen;
                value = new CborValue { Kind = CborKind.Bytes, BytesValue = bytes };
                return true;

            case 3: // UTF-8 text string
                if (arg > (ulong)(data.Length - offset) || arg > MaxCborBytes)
                {
                    return false;
                }

                var tLen = (int)arg;
                var textSlice = data.Slice(offset, tLen);
                offset += tLen;
                try
                {
                    value = new CborValue { Kind = CborKind.Text, TextValue = StrictUtf8.GetString(textSlice) };
                    return true;
                }
                catch (DecoderFallbackException)
                {
                    return false;
                }

            case 4: // Array
                if (arg > MaxCborCollectionItems)
                {
                    return false;
                }

                var aCount = (int)arg;
                var arr = new List<CborValue>(aCount);
                for (var i = 0; i < aCount; i++)
                {
                    if (!TryReadCborItem(data, ref offset, depth + 1, ref nodesVisited, out var elem))
                    {
                        return false;
                    }

                    arr.Add(elem);
                }

                value = new CborValue { Kind = CborKind.Array, ArrayValue = arr };
                return true;

            case 5: // Map
                if (arg > MaxCborCollectionItems)
                {
                    return false;
                }

                var mCount = (int)arg;
                var entries = new List<(CborValue Key, CborValue Value)>(mCount);
                var seenKeys = new HashSet<string>(StringComparer.Ordinal);
                for (var i = 0; i < mCount; i++)
                {
                    if (!TryReadCborItem(data, ref offset, depth + 1, ref nodesVisited, out var k)
                        || !TryReadCborItem(data, ref offset, depth + 1, ref nodesVisited, out var v))
                    {
                        return false;
                    }

                    // Enforce unique map keys to prevent ambiguity / parser differential attacks.
                    var keySig = k.Kind switch
                    {
                        CborKind.Int => "i:" + k.IntValue.ToString(CultureInfo.InvariantCulture),
                        CborKind.Text => "t:" + k.TextValue,
                        CborKind.Bytes => "b:" + Convert.ToHexString(k.BytesValue ?? Array.Empty<byte>()),
                        _ => string.Empty,
                    };
                    if (string.IsNullOrEmpty(keySig) || !seenKeys.Add(keySig))
                    {
                        return false;
                    }

                    entries.Add((k, v));
                }

                value = new CborValue { Kind = CborKind.Map, MapEntries = entries };
                return true;

            default:
                // Major type 6 (tags) is not used in WebAuthn attestationObject or COSE keys; fail closed.
                return false;
        }
    }

    private static bool TryReadCborUint(ReadOnlySpan<byte> data, ref int offset, int addInfo, out ulong value)
    {
        value = 0;
        if (addInfo < 24)
        {
            value = (ulong)addInfo;
            return true;
        }

        if (addInfo == 24)
        {
            if (offset + 1 > data.Length)
            {
                return false;
            }

            value = data[offset++];
            return true;
        }

        if (addInfo == 25)
        {
            if (offset + 2 > data.Length)
            {
                return false;
            }

            value = BinaryPrimitives.ReadUInt16BigEndian(data.Slice(offset, 2));
            offset += 2;
            return true;
        }

        if (addInfo == 26)
        {
            if (offset + 4 > data.Length)
            {
                return false;
            }

            value = BinaryPrimitives.ReadUInt32BigEndian(data.Slice(offset, 4));
            offset += 4;
            return true;
        }

        if (addInfo == 27)
        {
            if (offset + 8 > data.Length)
            {
                return false;
            }

            value = BinaryPrimitives.ReadUInt64BigEndian(data.Slice(offset, 8));
            offset += 8;
            return true;
        }

        return false;
    }
}
