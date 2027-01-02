using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Issues and validates the signed household sessions that StreamFlix hands out after Google sign-in,
/// Standard Jellyfin sign-in, or Administrator fallback sign-in has been verified server-side.
/// </summary>
public static class StreamFlixSessionService
{
    public const string HeaderName = "X-StreamFlix-Session";
    public const string AuthKindGoogle = "google";
    public const string AuthKindOidc = "oidc";
    public const string AuthKindJellyfin = "jellyfin";
    public const string AuthKindJellyfinAdmin = "jellyfin_admin";
    public const string AuthKindQuickConnect = "quickconnect";
    public const string AuthKindPasskey = "passkey";
    public const string AuthKindPasskeyAdmin = "passkey_admin";

    public static bool IsPasskeyAuthKind(string? kind)
        => string.Equals(kind, AuthKindPasskey, StringComparison.Ordinal)
            || string.Equals(kind, AuthKindPasskeyAdmin, StringComparison.Ordinal);

    public static bool IsJellyfinAuthKind(string? kind)
        => string.Equals(kind, AuthKindJellyfin, StringComparison.Ordinal)
            || string.Equals(kind, AuthKindJellyfinAdmin, StringComparison.Ordinal)
            || string.Equals(kind, AuthKindQuickConnect, StringComparison.Ordinal)
            || IsPasskeyAuthKind(kind);

    public static bool IsNonAdminJellyfinAuthKind(string? kind)
        => string.Equals(kind, AuthKindJellyfin, StringComparison.Ordinal)
            || string.Equals(kind, AuthKindQuickConnect, StringComparison.Ordinal)
            || string.Equals(kind, AuthKindPasskey, StringComparison.Ordinal);
    public const string AuthKindGuestPass = "guest_pass";
    public const string GuestHandoffCookieName = "sf_guest_handoff";
    public const string GuestHandoffTokenPurpose = "guest_handoff";

    private const int MaxPinFailures = 5;
    private const int MaxPinTargetFailures = 14;
    private const int MaxLoginFailures = 6;
    private const int MaxGuestFailures = 8;

    private static readonly TimeSpan PinLockout = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan LoginLockout = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan GuestLockout = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan InFlightLeaseTimeout = TimeSpan.FromMinutes(2);

    private static readonly ConcurrentDictionary<string, PinAttemptState> PinAttempts = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, PinAttemptState> PinTargetAttempts = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, PinAttemptState> LoginAttempts = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, PinAttemptState> GuestAttempts = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, RateWindowState> FlowRateWindows = new(StringComparer.OrdinalIgnoreCase);

    private const int MaxAttemptMapEntries = 2048;
    private const int MaxSignedTokenLength = 4096;
    private const int MinSigningKeyBytes = 32;
    private static readonly TimeSpan MaxAllowedTokenHorizon = TimeSpan.FromDays(366);

    private static readonly object KeyLock = new();
    private static readonly object AttemptLock = new();

    /// <summary>
    /// A validated household or guest session.
    /// </summary>
    public sealed record SessionInfo(
        string Email,
        DateTimeOffset ExpiresAt,
        string AuthKind = AuthKindGoogle,
        string? JellyfinUserId = null,
        string? Username = null,
        string? GuestPassId = null,
        string? LockedProfileId = null,
        string? PasskeyCredentialId = null);

    /// <summary>
    /// Short-lived HttpOnly cookie payload used to complete 1-click Guest Pass link/QR redemption.
    /// </summary>
    public sealed record GuestHandoffPayload(
        string PassId,
        string Code,
        string CreatedAt);

    /// <summary>
    /// Returns true when the email is on the allowlist or is the Google/SSO lock of any profile.
    /// </summary>
    public static bool IsEmailApproved(PluginConfiguration config, string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return false;
        }

        var normalized = email.Trim();
        var approvedAccounts = config.ApprovedGoogleAccounts ?? new List<string>();
        var profiles = config.Profiles ?? new List<StreamFlixProfileConfig>();
        return approvedAccounts
                .Any(a => string.Equals(a?.Trim(), normalized, StringComparison.OrdinalIgnoreCase))
            || profiles
                .Any(p => p != null
                    && !string.IsNullOrWhiteSpace(p.GoogleAccountEmail)
                    && (string.IsNullOrWhiteSpace(p.AccountLockKind)
                        || string.Equals(p.AccountLockKind.Trim(), "google", StringComparison.OrdinalIgnoreCase))
                    && string.Equals(p.GoogleAccountEmail.Trim(), normalized, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// Returns true when the OIDC user is permitted under current OIDC allowlist configuration.
    /// Email-formatted allowlist entries and profile locks only match a verified <paramref name="email"/>,
    /// never an unverified <paramref name="username"/> claim.
    /// </summary>
    public static bool IsOidcUserApproved(PluginConfiguration config, string? email, string? username, string? subject)
    {
        if (!config.OidcRequireAllowlist)
        {
            return !string.IsNullOrWhiteSpace(email)
                || !string.IsNullOrWhiteSpace(username)
                || !string.IsNullOrWhiteSpace(subject);
        }

        var approved = config.ApprovedOidcUsers ?? new();
        bool MatchesAllowlist(string? candidate, bool allowEmailEntries)
        {
            if (string.IsNullOrWhiteSpace(candidate))
            {
                return false;
            }

            var norm = candidate.Trim();
            if (!allowEmailEntries && norm.Contains('@'))
            {
                return false;
            }

            return approved.Any(a =>
            {
                if (string.IsNullOrWhiteSpace(a))
                {
                    return false;
                }

                var cleanEntry = a.Trim();
                if (!allowEmailEntries && cleanEntry.Contains('@'))
                {
                    return false;
                }

                return string.Equals(cleanEntry, norm, StringComparison.OrdinalIgnoreCase);
            });
        }

        if (MatchesAllowlist(email, allowEmailEntries: true)
            || MatchesAllowlist(username, allowEmailEntries: false)
            || MatchesAllowlist(subject, allowEmailEntries: false))
        {
            return true;
        }

        var profiles = config.Profiles ?? new List<StreamFlixProfileConfig>();
        if (!string.IsNullOrWhiteSpace(email))
        {
            var normEmail = email.Trim();
            if (profiles
                .Any(p => p != null
                    && !string.IsNullOrWhiteSpace(p.GoogleAccountEmail)
                    && (string.IsNullOrWhiteSpace(p.AccountLockKind)
                        || string.Equals(p.AccountLockKind.Trim(), "oidc", StringComparison.OrdinalIgnoreCase))
                    && string.Equals(p.GoogleAccountEmail.Trim(), normEmail, StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(username) || !string.IsNullOrWhiteSpace(subject))
        {
            var normUser = (username ?? string.Empty).Trim();
            var normSub = (subject ?? string.Empty).Trim();
            if (profiles
                .Any(p =>
                {
                    if (p == null
                        || string.IsNullOrWhiteSpace(p.GoogleAccountEmail)
                        || !string.Equals(p.AccountLockKind?.Trim(), "oidc", StringComparison.OrdinalIgnoreCase))
                    {
                        return false;
                    }

                    var target = p.GoogleAccountEmail.Trim();
                    if (target.Contains('@'))
                    {
                        return false;
                    }

                    return (!string.IsNullOrEmpty(normUser) && !normUser.Contains('@') && string.Equals(target, normUser, StringComparison.OrdinalIgnoreCase))
                        || (!string.IsNullOrEmpty(normSub) && string.Equals(target, normSub, StringComparison.OrdinalIgnoreCase));
                }))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Issues a new signed session for a verified Google email.
    /// </summary>
    public static SessionInfo Issue(PluginConfiguration config, string email, out string token)
    {
        var key = GetOrCreateKey(config);
        var lifetimeDays = Math.Clamp(config.SessionLifetimeDays <= 0 ? 30 : config.SessionLifetimeDays, 1, 365);
        var expires = DateTimeOffset.UtcNow.AddDays(lifetimeDays);
        var normalizedEmail = email.Trim().ToLowerInvariant();

        var payload = JsonSerializer.SerializeToUtf8Bytes(new SessionPayload
        {
            K = AuthKindGoogle,
            E = normalizedEmail,
            X = expires.ToUnixTimeSeconds(),
            V = config.SessionVersion,
            N = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)),
        });

        var body = Base64UrlEncode(payload);
        var sig = Base64UrlEncode(Sign(key, body));
        token = body + "." + sig;
        return new SessionInfo(normalizedEmail, expires, AuthKindGoogle, null, null);
    }

    /// <summary>
    /// Issues a new signed household session backed by a server-verified Jellyfin user login
    /// (<see cref="AuthKindJellyfin"/> or <see cref="AuthKindJellyfinAdmin"/>).
    /// </summary>
    public static SessionInfo IssueJellyfinSession(
        PluginConfiguration config,
        string authKind,
        string jellyfinUserId,
        string username,
        out string token)
    {
        var key = GetOrCreateKey(config);
        var lifetimeDays = Math.Clamp(config.SessionLifetimeDays <= 0 ? 30 : config.SessionLifetimeDays, 1, 365);
        var expires = DateTimeOffset.UtcNow.AddDays(lifetimeDays);
        var cleanKind = string.Equals(authKind, AuthKindJellyfinAdmin, StringComparison.Ordinal)
            ? AuthKindJellyfinAdmin
            : (string.Equals(authKind, AuthKindQuickConnect, StringComparison.Ordinal)
                ? AuthKindQuickConnect
                : AuthKindJellyfin);

        var payload = JsonSerializer.SerializeToUtf8Bytes(new SessionPayload
        {
            K = cleanKind,
            E = string.Empty,
            U = jellyfinUserId.Trim(),
            Un = username.Trim(),
            X = expires.ToUnixTimeSeconds(),
            V = config.SessionVersion,
            N = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)),
        });

        var body = Base64UrlEncode(payload);
        var sig = Base64UrlEncode(Sign(key, body));
        token = body + "." + sig;
        return new SessionInfo(string.Empty, expires, cleanKind, jellyfinUserId.Trim(), username.Trim());
    }

    /// <summary>
    /// Issues a signed household session backed by a server-verified WebAuthn / FIDO2 passkey assertion,
    /// bound to the credential's StreamFlix profile and linked Jellyfin user.
    /// </summary>
    public static SessionInfo IssuePasskeySession(
        PluginConfiguration config,
        bool isAdmin,
        string jellyfinUserId,
        string username,
        string profileId,
        string? credentialId,
        out string token)
    {
        var key = GetOrCreateKey(config);
        var lifetimeDays = Math.Clamp(config.SessionLifetimeDays <= 0 ? 30 : config.SessionLifetimeDays, 1, 365);
        var expires = DateTimeOffset.UtcNow.AddDays(lifetimeDays);
        var cleanKind = isAdmin ? AuthKindPasskeyAdmin : AuthKindPasskey;
        var cleanUid = (jellyfinUserId ?? string.Empty).Trim();
        var cleanUser = (username ?? string.Empty).Trim();
        var cleanProfileId = (profileId ?? string.Empty).Trim();
        var cleanCredId = string.IsNullOrWhiteSpace(credentialId) ? null : credentialId.Trim();

        var payload = JsonSerializer.SerializeToUtf8Bytes(new SessionPayload
        {
            K = cleanKind,
            E = string.Empty,
            U = cleanUid,
            Un = cleanUser,
            Lp = cleanProfileId,
            Pk = cleanCredId,
            X = expires.ToUnixTimeSeconds(),
            V = config.SessionVersion,
            N = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)),
        });

        var body = Base64UrlEncode(payload);
        var sig = Base64UrlEncode(Sign(key, body));
        token = body + "." + sig;
        return new SessionInfo(string.Empty, expires, cleanKind, cleanUid, cleanUser, null, cleanProfileId, cleanCredId);
    }

    /// <summary>
    /// Issues a new signed household session backed by a server-verified OpenID Connect (OIDC) login.
    /// </summary>
    public static SessionInfo IssueOidcSession(
        PluginConfiguration config,
        string? verifiedEmail,
        string? username,
        string subject,
        out string token)
    {
        var key = GetOrCreateKey(config);
        var lifetimeDays = Math.Clamp(config.SessionLifetimeDays <= 0 ? 30 : config.SessionLifetimeDays, 1, 365);
        var expires = DateTimeOffset.UtcNow.AddDays(lifetimeDays);
        var cleanEmail = string.IsNullOrWhiteSpace(verifiedEmail) ? string.Empty : verifiedEmail.Trim().ToLowerInvariant();
        var cleanUser = string.IsNullOrWhiteSpace(username) ? cleanEmail : username.Trim();
        var cleanSub = (subject ?? string.Empty).Trim();

        var payload = JsonSerializer.SerializeToUtf8Bytes(new SessionPayload
        {
            K = AuthKindOidc,
            E = cleanEmail,
            U = cleanSub,
            Un = cleanUser,
            X = expires.ToUnixTimeSeconds(),
            V = config.SessionVersion,
            N = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)),
        });

        var body = Base64UrlEncode(payload);
        var sig = Base64UrlEncode(Sign(key, body));
        token = body + "." + sig;
        return new SessionInfo(cleanEmail, expires, AuthKindOidc, cleanSub, cleanUser);
    }

    /// <summary>
    /// Computes the unforgeable shareable code (<c>{passId}-{24HexMac}</c>) for a Guest Pass.
    /// </summary>
    public static string ComputeGuestPassCode(PluginConfiguration config, StreamFlixGuestPass pass)
    {
        var key = GetOrCreateKey(config);
        var material = $"guest_pass_code:v1:{pass.Id}:{pass.ProfileId}:{pass.SecretNonce}:{pass.ExpiresAtUtc}";
        var mac = Sign(key, material);
        var shortMac = Convert.ToHexString(mac, 0, 12).ToLowerInvariant();
        return $"{pass.Id}-{shortMac}";
    }

    /// <summary>
    /// Normalizes a raw Guest Pass input (accepts either the bare pass code or a full <c>/StreamFlix/Guest/{code}</c> URL).
    /// </summary>
    public static string ExtractGuestPassCode(string? rawInput)
    {
        if (string.IsNullOrWhiteSpace(rawInput))
        {
            return string.Empty;
        }

        var trimmed = rawInput.Trim();
        var guestIdx = trimmed.LastIndexOf("/StreamFlix/Guest/", StringComparison.OrdinalIgnoreCase);
        if (guestIdx >= 0)
        {
            trimmed = trimmed.Substring(guestIdx + "/StreamFlix/Guest/".Length);
        }

        var qIdx = trimmed.IndexOfAny(new[] { '?', '#', '/' });
        if (qIdx >= 0)
        {
            trimmed = trimmed.Substring(0, qIdx);
        }

        try
        {
            return Uri.UnescapeDataString(trimmed).Trim();
        }
        catch (UriFormatException)
        {
            return string.Empty;
        }
    }

    /// <summary>
    /// Verifies a Guest Pass code for redemption (checking HMAC signature, revocation, expiry, and redemption cap).
    /// </summary>
    public static bool TryVerifyGuestPassForRedemption(
        PluginConfiguration config,
        string? rawInput,
        out StreamFlixGuestPass? matchedPass,
        out string failureReason)
    {
        matchedPass = null;
        failureReason = "Invalid or expired Guest Pass.";

        if (!config.EnableGuestPasses)
        {
            failureReason = "Temporary Guest Passes are turned off on this server.";
            return false;
        }

        var code = ExtractGuestPassCode(rawInput);
        var dashIdx = code.LastIndexOf('-');
        if (dashIdx <= 0 || dashIdx >= code.Length - 8)
        {
            return false;
        }

        var passId = code.Substring(0, dashIdx);
        var guestPasses = config.GuestPasses ?? new List<StreamFlixGuestPass>();
        var pass = guestPasses
            .FirstOrDefault(g => g != null && string.Equals(g.Id, passId, StringComparison.Ordinal));
        if (pass == null || string.IsNullOrWhiteSpace(pass.SecretNonce) || string.IsNullOrWhiteSpace(pass.ProfileId))
        {
            return false;
        }

        var expectedCode = ComputeGuestPassCode(config, pass);
        var normalizedExpectedBytes = Encoding.UTF8.GetBytes(expectedCode.ToLowerInvariant());
        var suppliedBytes = Encoding.UTF8.GetBytes(code.ToLowerInvariant());
        if (!CryptographicOperations.FixedTimeEquals(normalizedExpectedBytes, suppliedBytes))
        {
            return false;
        }

        if (pass.Revoked)
        {
            failureReason = "This Guest Pass has been revoked.";
            return false;
        }

        var isWatchPartyPass = !string.IsNullOrWhiteSpace(pass.WatchPartyRoomId);
        if (!DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var expiresAt))
        {
            failureReason = "This Guest Pass has expired.";
            return false;
        }

        if (isWatchPartyPass)
        {
            if (!StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(pass, out var wpFailure))
            {
                failureReason = wpFailure ?? "This Watch Party has ended.";
                return false;
            }
        }
        else if (expiresAt <= DateTimeOffset.UtcNow)
        {
            failureReason = "This Guest Pass has expired.";
            return false;
        }

        if (pass.MaxRedemptions > 0 && pass.RedemptionCount >= pass.MaxRedemptions)
        {
            failureReason = "This Guest Pass has already reached its maximum number of redemptions.";
            return false;
        }

        matchedPass = pass;
        failureReason = string.Empty;
        return true;
    }

    /// <summary>
    /// Issues a signed Guest Pass session locked strictly to <paramref name="profile"/> until <paramref name="pass"/> expires or is revoked.
    /// </summary>
    public static SessionInfo IssueGuestPassSession(
        PluginConfiguration config,
        StreamFlixGuestPass pass,
        StreamFlixProfileConfig profile,
        out string token)
    {
        var key = GetOrCreateKey(config);
        var maxAllowed = DateTimeOffset.UtcNow.AddDays(30);
        var passExpires = DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var parsedExp)
            ? parsedExp
            : DateTimeOffset.UtcNow.AddHours(string.IsNullOrWhiteSpace(pass.WatchPartyRoomId) ? 24 : 2);
        // Watch-Party-scoped Guest Passes validate live room/movie state on every request, so set the signed token
        // ceiling to the 6h safety cap to allow movies longer than 2 hours to finish without cutting off mid-playback.
        var tokenHorizon = string.IsNullOrWhiteSpace(pass.WatchPartyRoomId)
            ? passExpires
            : StreamFlixWatchPartyService.ComputeWatchPartyGuestPassHardCeiling(pass, passExpires);
        var expires = tokenHorizon < maxAllowed ? tokenHorizon : maxAllowed;
        var label = string.IsNullOrWhiteSpace(pass.Label) ? profile.Name : pass.Label.Trim();

        var payload = JsonSerializer.SerializeToUtf8Bytes(new SessionPayload
        {
            K = AuthKindGuestPass,
            E = string.Empty,
            U = (profile.JellyfinUserId ?? string.Empty).Trim(),
            Un = label,
            Gp = pass.Id,
            Lp = profile.Id,
            X = expires.ToUnixTimeSeconds(),
            V = config.SessionVersion,
            N = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)),
        });

        var body = Base64UrlEncode(payload);
        var sig = Base64UrlEncode(Sign(key, body));
        token = body + "." + sig;
        return new SessionInfo(
            string.Empty,
            expires,
            AuthKindGuestPass,
            (profile.JellyfinUserId ?? string.Empty).Trim(),
            label,
            pass.Id,
            profile.Id);
    }

    /// <summary>
    /// Signs a short-lived, domain-separated token (e.g. OIDC PKCE state or single-use callback handoff cookie).
    /// </summary>
    public static string SignShortLivedPayload<T>(PluginConfiguration config, string purpose, T data, TimeSpan ttl)
    {
        var key = GetOrCreateKey(config);
        var exp = DateTimeOffset.UtcNow.Add(ttl).ToUnixTimeSeconds();
        var envBytes = JsonSerializer.SerializeToUtf8Bytes(new ShortLivedEnvelope<T>
        {
            P = purpose,
            X = exp,
            V = config.SessionVersion,
            D = data,
        });
        var body = Base64UrlEncode(envBytes);
        var sig = Base64UrlEncode(Sign(key, purpose + ":" + body));
        return body + "." + sig;
    }

    /// <summary>
    /// Verifies and unpacks a short-lived, domain-separated token created by <see cref="SignShortLivedPayload{T}"/>.
    /// </summary>
    public static T? VerifyShortLivedPayload<T>(PluginConfiguration config, string purpose, string? token)
        where T : class
    {
        if (string.IsNullOrWhiteSpace(token)
            || token.Length > MaxSignedTokenLength
            || string.IsNullOrWhiteSpace(config.SessionSigningKey))
        {
            return null;
        }

        var parts = token.Trim().Split('.');
        if (parts.Length != 2 || parts[0].Length == 0 || parts[1].Length == 0)
        {
            return null;
        }

        try
        {
            var key = Convert.FromBase64String(config.SessionSigningKey);
            if (key.Length < MinSigningKeyBytes)
            {
                return null;
            }

            var expected = Sign(key, purpose + ":" + parts[0]);
            var provided = Base64UrlDecode(parts[1]);
            if (!CryptographicOperations.FixedTimeEquals(expected, provided))
            {
                return null;
            }

            var env = JsonSerializer.Deserialize<ShortLivedEnvelope<T>>(Base64UrlDecode(parts[0]));
            if (env == null
                || !string.Equals(env.P, purpose, StringComparison.Ordinal)
                || env.V != config.SessionVersion
                || DateTimeOffset.FromUnixTimeSeconds(env.X) <= DateTimeOffset.UtcNow)
            {
                return null;
            }

            return env.D;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Computes a scoped capability token (32 lowercase hex chars) authorizing native &lt;img&gt; loads of a profile's custom avatar.
    /// Revoked when the avatar changes or is cleared, or when the session version increments.
    /// </summary>
    public static string ComputeProfileAvatarToken(PluginConfiguration config, string? profileId, string? avatarImageTag)
    {
        var body = BuildProfileAvatarTokenBody(config, profileId, avatarImageTag);
        return body == null ? string.Empty : FormatProfileAvatarToken(GetOrCreateKey(config), body);
    }

    /// <summary>
    /// Validates a profile avatar capability token in constant time without creating or mutating the signing key.
    /// </summary>
    public static bool ValidateProfileAvatarToken(PluginConfiguration config, string? profileId, string? avatarImageTag, string? candidateToken)
    {
        var body = BuildProfileAvatarTokenBody(config, profileId, avatarImageTag);
        var candidate = (candidateToken ?? string.Empty).Trim().ToLowerInvariant();
        if (body == null || candidate.Length != 32 || string.IsNullOrWhiteSpace(config.SessionSigningKey))
        {
            return false;
        }

        try
        {
            var key = Convert.FromBase64String(config.SessionSigningKey);
            return key.Length >= MinSigningKeyBytes
                && CryptographicOperations.FixedTimeEquals(
                    Encoding.ASCII.GetBytes(FormatProfileAvatarToken(key, body)),
                    Encoding.ASCII.GetBytes(candidate));
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static string? BuildProfileAvatarTokenBody(PluginConfiguration config, string? profileId, string? avatarImageTag)
    {
        var id = (profileId ?? string.Empty).Trim();
        var tag = (avatarImageTag ?? string.Empty).Trim();
        return id.Length == 0 || tag.Length == 0 ? null : $"profile_avatar:v1:{config.SessionVersion}:{id}:{tag}";
    }

    private static string FormatProfileAvatarToken(byte[] key, string body) =>
        Convert.ToHexString(Sign(key, body), 0, 16).ToLowerInvariant();

    /// <summary>
    /// Validates a session token. Returns null when it is missing, forged, expired, revoked, or no longer permitted.
    /// </summary>
    public static SessionInfo? Validate(PluginConfiguration config, string? token)
    {
        if (string.IsNullOrWhiteSpace(token)
            || token.Length > MaxSignedTokenLength
            || string.IsNullOrWhiteSpace(config.SessionSigningKey))
        {
            return null;
        }

        var parts = token.Trim().Split('.');
        if (parts.Length != 2 || parts[0].Length == 0 || parts[1].Length == 0)
        {
            return null;
        }

        try
        {
            var key = Convert.FromBase64String(config.SessionSigningKey);
            if (key.Length < MinSigningKeyBytes)
            {
                return null;
            }

            var expected = Sign(key, parts[0]);
            var provided = Base64UrlDecode(parts[1]);
            if (!CryptographicOperations.FixedTimeEquals(expected, provided))
            {
                return null;
            }

            var payload = JsonSerializer.Deserialize<SessionPayload>(Base64UrlDecode(parts[0]));
            if (payload == null || payload.V != config.SessionVersion)
            {
                return null;
            }

            var nowUtc = DateTimeOffset.UtcNow;
            var expires = DateTimeOffset.FromUnixTimeSeconds(payload.X);
            if (expires <= nowUtc || expires > nowUtc.Add(MaxAllowedTokenHorizon))
            {
                return null;
            }

            var kind = string.IsNullOrWhiteSpace(payload.K) ? AuthKindGoogle : payload.K;
            if (string.Equals(kind, AuthKindGoogle, StringComparison.Ordinal))
            {
                if (!config.EnableGoogleSignIn || string.IsNullOrWhiteSpace(payload.E) || !IsEmailApproved(config, payload.E))
                {
                    return null;
                }

                return new SessionInfo(payload.E, expires, AuthKindGoogle, null, null);
            }

            if (string.Equals(kind, AuthKindOidc, StringComparison.Ordinal))
            {
                if (!config.EnableCustomOidc
                    || string.IsNullOrWhiteSpace(config.OidcIssuerUrl)
                    || string.IsNullOrWhiteSpace(config.OidcClientId)
                    || !IsOidcUserApproved(config, payload.E, payload.Un, payload.U))
                {
                    return null;
                }

                return new SessionInfo(payload.E ?? string.Empty, expires, AuthKindOidc, payload.U, payload.Un);
            }

            if (string.Equals(kind, AuthKindJellyfin, StringComparison.Ordinal))
            {
                if (!config.AllowStandardJellyfinLogin || string.IsNullOrWhiteSpace(payload.U))
                {
                    return null;
                }

                return new SessionInfo(string.Empty, expires, AuthKindJellyfin, payload.U, payload.Un);
            }

            if (string.Equals(kind, AuthKindQuickConnect, StringComparison.Ordinal))
            {
                if (string.IsNullOrWhiteSpace(payload.U))
                {
                    return null;
                }

                return new SessionInfo(string.Empty, expires, AuthKindQuickConnect, payload.U, payload.Un);
            }

            if (string.Equals(kind, AuthKindJellyfinAdmin, StringComparison.Ordinal))
            {
                if (string.IsNullOrWhiteSpace(payload.U))
                {
                    return null;
                }

                return new SessionInfo(string.Empty, expires, AuthKindJellyfinAdmin, payload.U, payload.Un);
            }

            if (IsPasskeyAuthKind(kind))
            {
                // Passkey sessions are always bound to a single credential; reject tokens without one (fail closed).
                if (!config.EnablePasskeys
                    || string.IsNullOrWhiteSpace(payload.U)
                    || string.IsNullOrWhiteSpace(payload.Lp)
                    || string.IsNullOrWhiteSpace(payload.Pk))
                {
                    return null;
                }

                var profiles = config.Profiles ?? new List<StreamFlixProfileConfig>();
                var boundProfile = profiles.FirstOrDefault(p =>
                    p != null && string.Equals(p.Id, payload.Lp, StringComparison.Ordinal));
                if (boundProfile == null || boundProfile.IsKids)
                {
                    return null;
                }

                if (!Guid.TryParse(payload.U, out var tokenUid)
                    || tokenUid == Guid.Empty
                    || !Guid.TryParse(boundProfile.JellyfinUserId, out var profileUid)
                    || profileUid != tokenUid)
                {
                    return null;
                }

                var isSharedWithKids = profiles.Any(p =>
                    p != null
                    && p.IsKids
                    && Guid.TryParse(p.JellyfinUserId, out var pUid)
                    && pUid == tokenUid);
                if (isSharedWithKids)
                {
                    return null;
                }

                var passkeys = config.Passkeys ?? new List<StreamFlixPasskeyCredential>();
                var configuredRpId = string.Empty;
                var hasConfiguredRpId = !string.IsNullOrWhiteSpace(config.PasskeyPublicOrigin)
                    && StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(config.PasskeyPublicOrigin, out _, out configuredRpId);
                var matchedPk = passkeys.FirstOrDefault(pk =>
                    pk != null
                    && string.Equals(pk.Id, payload.Pk, StringComparison.Ordinal)
                    && string.Equals(pk.ProfileId, boundProfile.Id, StringComparison.Ordinal)
                    && Guid.TryParse(pk.JellyfinUserId, out var pkUid)
                    && pkUid == tokenUid
                    && (!hasConfiguredRpId || string.Equals(pk.RpId, configuredRpId, StringComparison.OrdinalIgnoreCase)));
                if (matchedPk == null)
                {
                    return null;
                }

                return new SessionInfo(string.Empty, expires, kind, payload.U, payload.Un, null, boundProfile.Id, matchedPk.Id);
            }

            if (string.Equals(kind, AuthKindGuestPass, StringComparison.Ordinal))
            {
                if (!config.EnableGuestPasses || string.IsNullOrWhiteSpace(payload.Gp) || string.IsNullOrWhiteSpace(payload.Lp))
                {
                    return null;
                }

                var guestPasses = config.GuestPasses ?? new List<StreamFlixGuestPass>();
                var pass = guestPasses
                    .FirstOrDefault(g => g != null && string.Equals(g.Id, payload.Gp, StringComparison.Ordinal));
                var isWatchPartyPass = pass != null && !string.IsNullOrWhiteSpace(pass.WatchPartyRoomId);
                if (pass == null
                    || pass.Revoked
                    || !string.Equals(pass.ProfileId, payload.Lp, StringComparison.Ordinal)
                    || !DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var passExpires)
                    || (!isWatchPartyPass && passExpires <= DateTimeOffset.UtcNow)
                    || (isWatchPartyPass && !StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(pass, out _)))
                {
                    return null;
                }

                var profiles = config.Profiles ?? new List<StreamFlixProfileConfig>();
                var lockedProfile = profiles
                    .FirstOrDefault(p => p != null && string.Equals(p.Id, payload.Lp, StringComparison.Ordinal));
                if (lockedProfile == null)
                {
                    return null;
                }

                var effectiveExpires = isWatchPartyPass
                    ? expires
                    : (passExpires < expires ? passExpires : expires);
                return new SessionInfo(
                    string.Empty,
                    effectiveExpires,
                    AuthKindGuestPass,
                    payload.U,
                    payload.Un,
                    pass.Id,
                    lockedProfile.Id);
            }

            return null;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Determines whether an incoming HTTP request originates from a private/loopback local LAN IP address.
    /// Rejects external WAN clients even if they spoof forwarded headers, and detects reverse-proxied WAN clients
    /// when a local proxy forwards an external <c>Forwarded</c> (RFC 7239), <c>X-Forwarded-For</c>, <c>X-Real-IP</c>,
    /// <c>CF-Connecting-IP</c>, <c>True-Client-IP</c>, or <c>X-Client-IP</c> header.
    /// </summary>
    public static bool IsLocalLanRequest(HttpContext? httpContext, bool allowTailscaleCgnat = true)
    {
        var remoteIp = httpContext?.Connection?.RemoteIpAddress;
        if (remoteIp == null || !IsPrivateOrLoopbackIp(remoteIp, allowTailscaleCgnat))
        {
            return false;
        }

        var headers = httpContext!.Request.Headers;
        foreach (var headerName in new[] { "CF-Connecting-IP", "True-Client-IP", "X-Client-IP", "X-Real-IP", "X-Forwarded-For" })
        {
            var raw = headers[headerName].ToString();
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            foreach (var part in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var candidate = StripOptionalPort(part);
                if (!IPAddress.TryParse(candidate, out var forwardedIp) || !IsPrivateOrLoopbackIp(forwardedIp, allowTailscaleCgnat))
                {
                    return false;
                }
            }
        }

        var rfcForwarded = headers["Forwarded"].ToString();
        if (!string.IsNullOrWhiteSpace(rfcForwarded))
        {
            var sawForToken = false;
            foreach (var entry in rfcForwarded.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                foreach (var param in entry.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    if (!param.StartsWith("for=", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    sawForToken = true;
                    var rawVal = param.Substring(4).Trim().Trim('"');
                    var candidate = StripOptionalPort(rawVal);
                    if (!IPAddress.TryParse(candidate, out var forwardedIp) || !IsPrivateOrLoopbackIp(forwardedIp, allowTailscaleCgnat))
                    {
                        return false;
                    }
                }
            }

            if (!sawForToken)
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Builds a spoof-resistant rate-limit key for PIN, password login, and Guest Pass attempts: keys directly on the socket IP
    /// for public/external connections (preventing header spoofing), and sub-keys on the rightmost external forwarded IP
    /// when Jellyfin sits behind a localhost, Docker bridge, or LAN reverse proxy.
    /// </summary>
    /// <summary>
    /// Normalizes a rate-limit IP key: maps IPv4-mapped IPv6 to IPv4, and aggregates global IPv6 addresses to their /64 prefix
    /// so residential /64 address rotation cannot bypass brute-force or API rate limits.
    /// </summary>
    public static string NormalizeIpForRateLimitKey(IPAddress rawIp)
    {
        var ip = rawIp.IsIPv4MappedToIPv6 ? rawIp.MapToIPv4() : rawIp;
        if (ip.AddressFamily == AddressFamily.InterNetworkV6 && !IPAddress.IsLoopback(ip))
        {
            var b = ip.GetAddressBytes();
            if (b.Length == 16 && (b[0] & 0xe0) == 0x20) // Global unicast 2000::/3 -> mask to /64
            {
                for (var i = 8; i < 16; i++)
                {
                    b[i] = 0;
                }

                return new IPAddress(b) + "/64";
            }
        }

        return ip.ToString();
    }

    public static string GetRateLimitClientKey(HttpContext? httpContext)
    {
        var allowTailscale = Plugin.Instance?.Configuration?.TreatTailscaleAsLocalLan ?? true;
        return GetRateLimitClientKey(httpContext, allowTailscale);
    }

    public static string GetRateLimitClientKey(HttpContext? httpContext, bool allowTailscaleCgnat)
    {
        var remoteIp = httpContext?.Connection?.RemoteIpAddress;
        if (remoteIp == null)
        {
            return "unknown";
        }

        var normalizedRemote = remoteIp.IsIPv4MappedToIPv6 ? remoteIp.MapToIPv4() : remoteIp;
        if (!IsTrustedReverseProxyConnection(normalizedRemote, allowTailscaleCgnat))
        {
            return NormalizeIpForRateLimitKey(normalizedRemote);
        }

        var headers = httpContext!.Request.Headers;
        IPAddress? fallbackPrivate = null;
        var xff = headers["X-Forwarded-For"].ToString();
        if (!string.IsNullOrWhiteSpace(xff))
        {
            var parts = xff.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            for (var i = parts.Length - 1; i >= 0; i--)
            {
                if (!IPAddress.TryParse(StripOptionalPort(parts[i]), out var hopIp))
                {
                    continue;
                }

                var normHop = hopIp.IsIPv4MappedToIPv6 ? hopIp.MapToIPv4() : hopIp;
                if (!IsPrivateOrLoopbackIp(normHop, allowTailscaleCgnat))
                {
                    return normalizedRemote + "|" + NormalizeIpForRateLimitKey(normHop);
                }

                fallbackPrivate ??= normHop;
            }
        }

        foreach (var singleHeader in new[] { "X-Real-IP", "CF-Connecting-IP", "True-Client-IP" })
        {
            var raw = headers[singleHeader].ToString();
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            var parts = raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (parts.Length > 0 && IPAddress.TryParse(StripOptionalPort(parts[^1]), out var fwdIp))
            {
                var normFwd = fwdIp.IsIPv4MappedToIPv6 ? fwdIp.MapToIPv4() : fwdIp;
                return normalizedRemote + "|" + NormalizeIpForRateLimitKey(normFwd);
            }
        }

        if (fallbackPrivate != null)
        {
            return normalizedRemote + "|" + NormalizeIpForRateLimitKey(fallbackPrivate);
        }

        return NormalizeIpForRateLimitKey(normalizedRemote);
    }

    /// <summary>
    /// Returns true ONLY when the direct TCP peer is loopback, RFC 1918 LAN, or RFC 4193 ULA — never CGNAT/Tailscale
    /// client peers (100.64.0.0/10) or public WAN hosts — ensuring untrusted peers cannot spoof
    /// <c>X-Forwarded-For</c>, <c>X-Real-IP</c>, <c>X-Forwarded-Host</c>, or <c>X-Forwarded-Prefix</c>.
    /// Null <paramref name="remoteIp"/> (in-process synthetic contexts without a TCP socket) is permitted for local test harnesses.
    /// </summary>
    public static bool IsTrustedReverseProxyConnection(IPAddress? remoteIp, bool allowTailscaleCgnat = true)
    {
        _ = allowTailscaleCgnat;
        if (remoteIp == null)
        {
            return true;
        }

        return IsPrivateOrLoopbackIp(remoteIp, allowTailscaleCgnat: false);
    }

    /// <summary>
    /// Resolves the effective client IP string safely: returns the direct TCP socket IP when connecting from the public internet
    /// (ignoring any spoofed forwarded headers), and extracts the rightmost untrusted forwarded IP when behind a local/Docker/LAN reverse proxy
    /// (such as Nginx on <c>127.0.0.1</c> passing <c>X-Forwarded-For</c> or <c>X-Real-IP</c>).
    /// </summary>
    public static string GetTrustedClientIp(HttpContext? httpContext, bool allowTailscaleCgnat = true)
    {
        var remoteIp = httpContext?.Connection?.RemoteIpAddress;
        if (remoteIp == null)
        {
            return "unknown";
        }

        var normalizedRemote = remoteIp.IsIPv4MappedToIPv6 ? remoteIp.MapToIPv4() : remoteIp;
        if (!IsTrustedReverseProxyConnection(normalizedRemote, allowTailscaleCgnat))
        {
            return normalizedRemote.ToString();
        }

        var headers = httpContext!.Request.Headers;
        IPAddress? fallbackNonLoopbackForwarded = null;

        var xff = headers["X-Forwarded-For"].ToString();
        if (!string.IsNullOrWhiteSpace(xff))
        {
            var parts = xff.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            for (var i = parts.Length - 1; i >= 0; i--)
            {
                if (!IPAddress.TryParse(StripOptionalPort(parts[i]), out var hopIp))
                {
                    continue;
                }

                var normHop = hopIp.IsIPv4MappedToIPv6 ? hopIp.MapToIPv4() : hopIp;
                if (!IsPrivateOrLoopbackIp(normHop, allowTailscaleCgnat))
                {
                    return normHop.ToString();
                }

                if (!IPAddress.IsLoopback(normHop))
                {
                    fallbackNonLoopbackForwarded ??= normHop;
                }
            }
        }

        foreach (var singleHeader in new[] { "X-Real-IP", "CF-Connecting-IP", "True-Client-IP", "X-Client-IP" })
        {
            var raw = headers[singleHeader].ToString();
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            var parts = raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (parts.Length > 0 && IPAddress.TryParse(StripOptionalPort(parts[^1]), out var fwdIp))
            {
                var normFwd = fwdIp.IsIPv4MappedToIPv6 ? fwdIp.MapToIPv4() : fwdIp;
                if (!IsPrivateOrLoopbackIp(normFwd, allowTailscaleCgnat))
                {
                    return normFwd.ToString();
                }

                if (!IPAddress.IsLoopback(normFwd))
                {
                    fallbackNonLoopbackForwarded ??= normFwd;
                }
            }
        }

        var rfcForwarded = headers["Forwarded"].ToString();
        if (!string.IsNullOrWhiteSpace(rfcForwarded))
        {
            var entries = rfcForwarded.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            for (var i = entries.Length - 1; i >= 0; i--)
            {
                foreach (var param in entries[i].Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    if (!param.StartsWith("for=", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var candidate = StripOptionalPort(param.Substring(4).Trim().Trim('"'));
                    if (IPAddress.TryParse(candidate, out var rfcIp))
                    {
                        var normRfc = rfcIp.IsIPv4MappedToIPv6 ? rfcIp.MapToIPv4() : rfcIp;
                        if (!IsPrivateOrLoopbackIp(normRfc, allowTailscaleCgnat))
                        {
                            return normRfc.ToString();
                        }

                        if (!IPAddress.IsLoopback(normRfc))
                        {
                            fallbackNonLoopbackForwarded ??= normRfc;
                        }
                    }
                }
            }
        }

        if (fallbackNonLoopbackForwarded != null)
        {
            return fallbackNonLoopbackForwarded.ToString();
        }

        return normalizedRemote.ToString();
    }

    /// <summary>
    /// Resolves a client IP that is safe to emit into Jellyfin's <c>fail2ban</c> log line:
    /// honors <c>X-Forwarded-For</c> / <c>X-Real-IP</c> ONLY when the direct TCP socket comes from a trusted local/Docker/LAN proxy
    /// (such as Nginx on <c>127.0.0.1</c>), ignores spoofed headers on direct public WAN connections, and strictly refuses to emit
    /// loopback (<c>127.0.0.1</c> / <c>::1</c>) so <c>fail2ban</c> can never ban localhost/Nginx and take down web access.
    /// </summary>
    public static bool TryResolveFail2BanClientIp(HttpContext? httpContext, bool allowTailscaleCgnat, out string clientIp)
    {
        clientIp = string.Empty;
        var resolved = GetTrustedClientIp(httpContext, allowTailscaleCgnat);
        if (string.IsNullOrWhiteSpace(resolved)
            || string.Equals(resolved, "unknown", StringComparison.OrdinalIgnoreCase)
            || !IPAddress.TryParse(resolved, out var parsed))
        {
            return false;
        }

        var normalized = parsed.IsIPv4MappedToIPv6 ? parsed.MapToIPv4() : parsed;
        if (IPAddress.IsLoopback(normalized)
            || normalized.Equals(IPAddress.Any)
            || normalized.Equals(IPAddress.IPv6Any))
        {
            return false;
        }

        clientIp = normalized.ToString();
        return true;
    }

    /// <summary>
    /// Blocks cloud-instance metadata services, link-local ranges, unspecified addresses, broadcast, and multicast targets
    /// (<c>0.0.0.0/8</c>, <c>169.254.0.0/16</c>, <c>100.100.100.200</c>, <c>224.0.0.0/4</c>, <c>fe80::/10</c>, <c>fd00:ec2::254</c>, <c>ff00::/8</c>)
    /// at the socket connection layer to prevent SSRF and DNS rebinding attacks.
    /// </summary>
    public static bool IsBlockedLinkLocalOrMetadataIp(IPAddress rawIp)
    {
        var ip = rawIp.IsIPv4MappedToIPv6 ? rawIp.MapToIPv4() : rawIp;
        if (ip.Equals(IPAddress.Any) || ip.Equals(IPAddress.IPv6Any) || ip.Equals(IPAddress.Broadcast))
        {
            return true;
        }

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            if (b[0] == 0
                || (b[0] == 169 && b[1] == 254)
                || (b[0] == 100 && b[1] == 100 && b[2] == 100 && b[3] == 200)
                || (b[0] >= 224))
            {
                return true;
            }
        }
        else if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.IsIPv6LinkLocal || ip.IsIPv6Multicast)
            {
                return true;
            }

            var b = ip.GetAddressBytes();
            if (b[0] == 0xfd && b[1] == 0x00 && b[2] == 0x0e && b[3] == 0xc2)
            {
                return true;
            }

            // RFC 6052 well-known NAT64 prefix (64:ff9b::/96) embedding a blocked IPv4 address in the final 32 bits
            if (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b
                && b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0
                && b[8] == 0 && b[9] == 0 && b[10] == 0 && b[11] == 0
                && IsBlockedLinkLocalOrMetadataIp(new IPAddress(new[] { b[12], b[13], b[14], b[15] })))
            {
                return true;
            }

            // 6to4 prefix (2002::/16) embedding a blocked IPv4 address in bytes 2..5
            if (b[0] == 0x20 && b[1] == 0x02
                && IsBlockedLinkLocalOrMetadataIp(new IPAddress(new[] { b[2], b[3], b[4], b[5] })))
            {
                return true;
            }

            // Teredo prefix (2001:0000::/32) embedding an obfuscated IPv4 address in bytes 12..15 (XOR 0xFF)
            if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00
                && IsBlockedLinkLocalOrMetadataIp(new IPAddress(new[] { (byte)(b[12] ^ 0xff), (byte)(b[13] ^ 0xff), (byte)(b[14] ^ 0xff), (byte)(b[15] ^ 0xff) })))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// DNS-rebinding-safe <see cref="SocketsHttpHandler.ConnectCallback"/> that validates every resolved IP against
    /// <see cref="IsBlockedLinkLocalOrMetadataIp"/> immediately before opening the TCP socket.
    /// </summary>
    public static async ValueTask<Stream> ConnectSafeExternalSocketAsync(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        var host = context.DnsEndPoint.Host;
        var port = context.DnsEndPoint.Port;
        IPAddress[] addresses;
        if (IPAddress.TryParse(host, out var literal))
        {
            addresses = new[] { literal };
        }
        else
        {
            addresses = await Dns.GetHostAddressesAsync(host, cancellationToken).ConfigureAwait(false);
        }

        if (addresses.Length == 0)
        {
            throw new SocketException((int)SocketError.HostNotFound);
        }

        foreach (var raw in addresses)
        {
            if (IsBlockedLinkLocalOrMetadataIp(raw))
            {
                throw new InvalidOperationException("Outbound connection to link-local, multicast, or cloud metadata IP is blocked by StreamFlix SSRF policy.");
            }
        }

        Exception? lastEx = null;
        foreach (var raw in addresses.OrderBy(a => a.AddressFamily == AddressFamily.InterNetwork ? 0 : 1))
        {
            var ip = raw.IsIPv4MappedToIPv6 ? raw.MapToIPv4() : raw;
            var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                cts.CancelAfter(TimeSpan.FromSeconds(5));
                await socket.ConnectAsync(new IPEndPoint(ip, port), cts.Token).ConfigureAwait(false);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (Exception ex)
            {
                socket.Dispose();
                if (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }

                lastEx = ex;
            }
        }

        throw lastEx ?? new SocketException((int)SocketError.HostUnreachable);
    }

    /// <summary>
    /// Exact structured log template emitted by Jellyfin's <c>SessionManager</c> on failed authentication
    /// so standard Jellyfin <c>fail2ban</c> filters (<c>^.*Authentication request for .* has been denied \(IP: "&lt;ADDR&gt;"\)\.</c>)
    /// match unapproved Google/OIDC accounts, failed logins, invalid Guest Passes, and failed PINs out of the box.
    /// </summary>
    public const string Fail2BanAuthDeniedLogTemplate = "Authentication request for {Name} has been denied (IP: {IP}).";

    /// <summary>
    /// Sanitizes an untrusted username/email before logging to prevent log-forging or <c>fail2ban</c> victim-IP framing attacks.
    /// </summary>
    public static string SanitizeFail2BanIdentity(string? rawIdentity, string fallback = "unknown")
    {
        if (string.IsNullOrWhiteSpace(rawIdentity))
        {
            return fallback;
        }

        var sb = new StringBuilder(Math.Min(96, rawIdentity.Length));
        foreach (var ch in rawIdentity.Trim())
        {
            if (char.IsControl(ch) || ch is '"' or '\'' or '(' or ')' or '[' or ']' or '\\')
            {
                continue;
            }

            sb.Append(ch);
            if (sb.Length >= 96)
            {
                break;
            }
        }

        return sb.Length > 0 ? sb.ToString() : fallback;
    }

    /// <summary>
    /// Strips CR, LF, and other control characters from user-supplied text before structured logging to prevent log forging.
    /// </summary>
    public static string SanitizeForLog(string? raw, int maxLen = 128)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var limit = Math.Clamp(maxLen, 1, 512);
        var sb = new StringBuilder(Math.Min(limit, raw.Length));
        foreach (var ch in raw.Trim())
        {
            if (char.IsControl(ch))
            {
                continue;
            }

            sb.Append(ch);
            if (sb.Length >= limit)
            {
                break;
            }
        }

        return sb.ToString();
    }

    public static bool IsPrivateOrLoopbackIp(IPAddress ip, bool allowTailscaleCgnat = true)
    {
        if (IPAddress.IsLoopback(ip))
        {
            return true;
        }

        if (ip.IsIPv4MappedToIPv6)
        {
            ip = ip.MapToIPv4();
        }

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            return b[0] == 10
                || b[0] == 127
                || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                || (b[0] == 192 && b[1] == 168)
                || (allowTailscaleCgnat && b[0] == 100 && b[1] >= 64 && b[1] <= 127);
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = ip.GetAddressBytes();
            // RFC 4193 Unique Local Addresses: fc00::/7 (never link-local fe80::/10 or deprecated site-local fec0::/10)
            return (b[0] & 0xFE) == 0xFC;
        }

        return false;
    }

    /// <summary>
    /// Masks an email for display to users who are not signed in as it, e.g. <c>u•••r@example.com</c>.
    /// </summary>
    public static string MaskEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return string.Empty;
        }

        var trimmed = email.Trim();
        var at = trimmed.IndexOf('@');
        if (at <= 0)
        {
            return trimmed.Length <= 2
                ? (trimmed.Length == 2 ? trimmed[0] + "•••" : "•••")
                : trimmed[0] + "•••" + trimmed[^1];
        }

        var local = trimmed.Substring(0, at);
        var domain = trimmed.Substring(at);
        return local.Length <= 2
            ? local[0] + "•••" + domain
            : local[0] + "•••" + local[^1] + domain;
    }

    public const string HashedPinPrefix = "sfpin$v1$";
    private const int PinPbkdf2Iterations = 100_000;
    private const int PinSaltBytes = 16;
    private const int PinHashBytes = 32;

    /// <summary>
    /// Returns true when <paramref name="raw"/> is a valid salted PBKDF2-SHA256 PIN hash (<c>sfpin$v1$&lt;saltB64&gt;$&lt;hashB64&gt;$&lt;len&gt;</c>).
    /// </summary>
    public static bool IsHashedPin(string? raw) =>
        TryParseHashedPin(raw, out _, out _, out _);

    /// <summary>
    /// Returns true when <paramref name="raw"/> is a legacy 4-to-8 ASCII digit plaintext PIN.
    /// </summary>
    public static bool IsPlaintextPin(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var s = raw.Trim();
        if (s.Length < 4 || s.Length > 8)
        {
            return false;
        }

        for (var i = 0; i < s.Length; i++)
        {
            if (s[i] < '0' || s[i] > '9')
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Returns true when a profile has either a valid PBKDF2 PIN hash or a legacy 4-to-8 digit PIN configured.
    /// </summary>
    public static bool IsConfiguredPin(string? raw) =>
        IsHashedPin(raw) || IsPlaintextPin(raw);

    /// <summary>
    /// Returns the configured PIN digit length (<c>4</c>–<c>8</c>) for UI auto-submit without exposing any PIN digits.
    /// </summary>
    public static int GetConfiguredPinLength(string? raw)
    {
        if (TryParseHashedPin(raw, out _, out _, out var digitLen))
        {
            return digitLen;
        }

        return IsPlaintextPin(raw) ? raw!.Trim().Length : 0;
    }

    /// <summary>
    /// Hashes a 4-to-8 digit profile PIN with a unique 128-bit CSPRNG salt and 100,000 PBKDF2-SHA256 iterations.
    /// </summary>
    public static string HashPin(string plainPin)
    {
        if (string.IsNullOrWhiteSpace(plainPin))
        {
            throw new ArgumentException("PIN cannot be empty.", nameof(plainPin));
        }

        var trimmed = plainPin.Trim();
        if (IsHashedPin(trimmed))
        {
            return trimmed;
        }

        if (!IsPlaintextPin(trimmed))
        {
            throw new ArgumentException("PIN must be 4 to 8 ASCII digits.", nameof(plainPin));
        }

        var salt = RandomNumberGenerator.GetBytes(PinSaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(trimmed),
            salt,
            PinPbkdf2Iterations,
            HashAlgorithmName.SHA256,
            PinHashBytes);
        return $"{HashedPinPrefix}{Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}${trimmed.Length}";
    }

    /// <summary>
    /// Verifies a candidate PIN against a stored PBKDF2 hash (or legacy plaintext PIN) in constant time.
    /// </summary>
    public static bool VerifyPin(string? storedPinOrHash, string? suppliedPin)
    {
        if (string.IsNullOrWhiteSpace(storedPinOrHash) || string.IsNullOrWhiteSpace(suppliedPin))
        {
            return false;
        }

        var cleanSupplied = suppliedPin.Trim();
        if (cleanSupplied.Length > 16 || !IsPlaintextPin(cleanSupplied))
        {
            return false;
        }

        if (TryParseHashedPin(storedPinOrHash, out var salt, out var expectedHash, out _))
        {
            var derived = Rfc2898DeriveBytes.Pbkdf2(
                Encoding.UTF8.GetBytes(cleanSupplied),
                salt,
                PinPbkdf2Iterations,
                HashAlgorithmName.SHA256,
                expectedHash.Length);
            return CryptographicOperations.FixedTimeEquals(expectedHash, derived);
        }

        if (!IsPlaintextPin(storedPinOrHash))
        {
            return false;
        }

        var expectedPlainHash = SHA256.HashData(Encoding.UTF8.GetBytes(storedPinOrHash.Trim()));
        var suppliedPlainHash = SHA256.HashData(Encoding.UTF8.GetBytes(cleanSupplied));
        return CryptographicOperations.FixedTimeEquals(expectedPlainHash, suppliedPlainHash);
    }

    /// <summary>
    /// Compares a stored PIN/hash and supplied PIN in constant time without leaking PIN digits.
    /// </summary>
    public static bool ConstantTimePinEquals(string expectedPin, string suppliedPin)
    {
        if (IsHashedPin(expectedPin))
        {
            return VerifyPin(expectedPin, suppliedPin);
        }

        var expectedHash = SHA256.HashData(Encoding.UTF8.GetBytes((expectedPin ?? string.Empty).Trim()));
        var suppliedHash = SHA256.HashData(Encoding.UTF8.GetBytes((suppliedPin ?? string.Empty).Trim()));
        return CryptographicOperations.FixedTimeEquals(expectedHash, suppliedHash);
    }

    private static bool TryParseHashedPin(string? raw, out byte[] salt, out byte[] hash, out int digitLen)
    {
        salt = Array.Empty<byte>();
        hash = Array.Empty<byte>();
        digitLen = 0;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var trimmed = raw.Trim();
        if (!trimmed.StartsWith(HashedPinPrefix, StringComparison.Ordinal))
        {
            return false;
        }

        var parts = trimmed.Split('$');
        // Format: sfpin $ v1 $ <saltB64> $ <hashB64> $ <digitLen>
        if (parts.Length != 5
            || !string.Equals(parts[0], "sfpin", StringComparison.Ordinal)
            || !string.Equals(parts[1], "v1", StringComparison.Ordinal)
            || !int.TryParse(parts[4], out var parsedLen)
            || parsedLen < 4
            || parsedLen > 8)
        {
            return false;
        }

        try
        {
            var sBytes = Convert.FromBase64String(parts[2]);
            var hBytes = Convert.FromBase64String(parts[3]);
            if (sBytes.Length < 12 || sBytes.Length > 64 || hBytes.Length != PinHashBytes)
            {
                return false;
            }

            salt = sBytes;
            hash = hBytes;
            digitLen = parsedLen;
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public sealed class AttemptReservation : IDisposable
    {
        internal static readonly AttemptReservation Denied = new(allowed: false);

        private readonly ConcurrentDictionary<string, PinAttemptState>? _primaryMap;
        private readonly string? _primaryKey;
        private readonly int _primaryMaxFailures;
        private readonly TimeSpan _primaryLockout;
        private readonly ConcurrentDictionary<string, PinAttemptState>? _secondaryMap;
        private readonly string? _secondaryKey;
        private readonly int _secondaryMaxFailures;
        private readonly TimeSpan _secondaryLockout;
        private int _settled;

        public bool Allowed { get; }

        internal AttemptReservation(
            bool allowed,
            ConcurrentDictionary<string, PinAttemptState>? primaryMap = null,
            string? primaryKey = null,
            int primaryMaxFailures = 0,
            TimeSpan primaryLockout = default,
            ConcurrentDictionary<string, PinAttemptState>? secondaryMap = null,
            string? secondaryKey = null,
            int secondaryMaxFailures = 0,
            TimeSpan secondaryLockout = default)
        {
            Allowed = allowed;
            _primaryMap = primaryMap;
            _primaryKey = primaryKey;
            _primaryMaxFailures = primaryMaxFailures;
            _primaryLockout = primaryLockout;
            _secondaryMap = secondaryMap;
            _secondaryKey = secondaryKey;
            _secondaryMaxFailures = secondaryMaxFailures;
            _secondaryLockout = secondaryLockout;
            _settled = allowed ? 0 : 1;
        }

        public void RecordFailure()
        {
            if (Interlocked.Exchange(ref _settled, 1) != 0)
            {
                return;
            }

            SettleAttemptFailure(
                _primaryMap,
                _primaryKey,
                _primaryMaxFailures,
                _primaryLockout,
                _secondaryMap,
                _secondaryKey,
                _secondaryMaxFailures,
                _secondaryLockout);
        }

        public void RecordSuccess()
        {
            if (Interlocked.Exchange(ref _settled, 1) != 0)
            {
                return;
            }

            SettleAttemptSuccess(_primaryMap, _primaryKey, _secondaryMap, _secondaryKey);
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _settled, 1) != 0)
            {
                return;
            }

            ReleaseAttemptSlot(_primaryMap, _primaryKey, _secondaryMap, _secondaryKey);
        }
    }

    public static AttemptReservation TryReservePinAttempt(string key, string? profileId, out TimeSpan retryAfter) =>
        TryReserveAttemptSlots(
            PinAttempts,
            key,
            MaxPinFailures,
            PinLockout,
            string.IsNullOrEmpty(profileId) ? null : PinTargetAttempts,
            string.IsNullOrEmpty(profileId) ? null : "profile:" + profileId,
            MaxPinTargetFailures,
            PinLockout,
            out retryAfter);

    public static AttemptReservation TryReserveLoginAttempt(string key, string? targetKey, out TimeSpan retryAfter) =>
        TryReserveAttemptSlots(
            LoginAttempts,
            key,
            MaxLoginFailures,
            LoginLockout,
            string.IsNullOrEmpty(targetKey) ? null : LoginAttempts,
            string.IsNullOrEmpty(targetKey) ? null : targetKey,
            MaxLoginFailures,
            LoginLockout,
            out retryAfter);

    public static AttemptReservation TryReserveGuestAttempt(string key, out TimeSpan retryAfter) =>
        TryReserveAttemptSlots(
            GuestAttempts,
            key,
            MaxGuestFailures,
            GuestLockout,
            null,
            null,
            0,
            TimeSpan.Zero,
            out retryAfter);

    public static bool IsPinLockedOut(string key, out TimeSpan retryAfter) =>
        IsAttemptLockedOut(PinAttempts, key, out retryAfter);

    public static void RegisterPinFailure(string key) =>
        RegisterAttemptFailure(PinAttempts, key, MaxPinFailures, PinLockout);

    public static void ResetPinFailures(string key) =>
        ResetAttemptState(PinAttempts, key);

    public static bool IsPinTargetLockedOut(string profileId, out TimeSpan retryAfter) =>
        IsAttemptLockedOut(PinTargetAttempts, "profile:" + profileId, out retryAfter);

    public static void RegisterPinTargetFailure(string profileId) =>
        RegisterAttemptFailure(PinTargetAttempts, "profile:" + profileId, MaxPinTargetFailures, PinLockout);

    public static void ResetPinTargetFailures(string profileId) =>
        ResetAttemptState(PinTargetAttempts, "profile:" + profileId);

    public static bool IsLoginLockedOut(string key, out TimeSpan retryAfter) =>
        IsAttemptLockedOut(LoginAttempts, key, out retryAfter);

    public static void RegisterLoginFailure(string key) =>
        RegisterAttemptFailure(LoginAttempts, key, MaxLoginFailures, LoginLockout);

    public static void ResetLoginFailures(string key) =>
        ResetAttemptState(LoginAttempts, key);

    public static bool IsGuestLockedOut(string key, out TimeSpan retryAfter) =>
        IsAttemptLockedOut(GuestAttempts, key, out retryAfter);

    public static void RegisterGuestFailure(string key) =>
        RegisterAttemptFailure(GuestAttempts, key, MaxGuestFailures, GuestLockout);

    public static void ResetGuestFailures(string key) =>
        ResetAttemptState(GuestAttempts, key);

    public static bool TryConsumeRateWindow(string key, int maxRequests, TimeSpan window, out TimeSpan retryAfter)
    {
        retryAfter = TimeSpan.Zero;
        var now = DateTimeOffset.UtcNow;
        if (FlowRateWindows.Count >= 256)
        {
            foreach (var kvp in FlowRateWindows)
            {
                if (kvp.Value.WindowReset <= now)
                {
                    FlowRateWindows.TryRemove(kvp.Key, out _);
                }
            }

            if (FlowRateWindows.Count >= MaxAttemptMapEntries)
            {
                foreach (var oldKey in FlowRateWindows
                    .OrderBy(k => k.Value.Count > 1 ? 1 : 0)
                    .ThenBy(k => k.Value.WindowReset)
                    .Take(512)
                    .Select(k => k.Key)
                    .ToList())
                {
                    FlowRateWindows.TryRemove(oldKey, out _);
                }
            }
        }

        var updated = FlowRateWindows.AddOrUpdate(
            key,
            _ => new RateWindowState(1, now.Add(window)),
            (_, existing) => existing.WindowReset <= now
                ? new RateWindowState(1, now.Add(window))
                : new RateWindowState(existing.Count + 1, existing.WindowReset));

        if (updated.Count > maxRequests)
        {
            retryAfter = updated.WindowReset > now ? (updated.WindowReset - now) : TimeSpan.FromSeconds(5);
            return false;
        }

        return true;
    }

    private static (bool IsLocked, int Failures, int InFlight, DateTimeOffset LockedUntil) NormalizeAttemptStateNoLock(
        PinAttemptState st,
        DateTimeOffset now)
    {
        if (st.LockedUntil > now)
        {
            return (true, 0, 0, st.LockedUntil);
        }

        if (st.LockedUntil > DateTimeOffset.MinValue && st.LockedUntil <= now)
        {
            return (false, 0, 0, DateTimeOffset.MinValue);
        }

        var inFlight = (st.InFlight > 0 && st.UpdatedAt <= now - InFlightLeaseTimeout)
            ? 0
            : Math.Max(0, st.InFlight);
        return (false, Math.Max(0, st.Failures), inFlight, DateTimeOffset.MinValue);
    }

    private static AttemptReservation TryReserveAttemptSlots(
        ConcurrentDictionary<string, PinAttemptState> primaryMap,
        string primaryKey,
        int primaryMaxFailures,
        TimeSpan primaryLockout,
        ConcurrentDictionary<string, PinAttemptState>? secondaryMap,
        string? secondaryKey,
        int secondaryMaxFailures,
        TimeSpan secondaryLockout,
        out TimeSpan retryAfter)
    {
        retryAfter = TimeSpan.Zero;
        var hasSecondary = secondaryMap != null
            && !string.IsNullOrEmpty(secondaryKey)
            && !(ReferenceEquals(primaryMap, secondaryMap) && string.Equals(primaryKey, secondaryKey, StringComparison.OrdinalIgnoreCase));

        lock (AttemptLock)
        {
            var now = DateTimeOffset.UtcNow;
            PruneExpiredAttemptsNoLock(primaryMap, now);
            if (hasSecondary && !ReferenceEquals(primaryMap, secondaryMap))
            {
                PruneExpiredAttemptsNoLock(secondaryMap!, now);
            }

            if (!CheckSlotAvailableNoLock(primaryMap, primaryKey, primaryMaxFailures, now, out var f1, out var if1, out retryAfter))
            {
                return AttemptReservation.Denied;
            }

            var f2 = 0;
            var if2 = 0;
            if (hasSecondary
                && !CheckSlotAvailableNoLock(secondaryMap!, secondaryKey!, secondaryMaxFailures, now, out f2, out if2, out retryAfter))
            {
                return AttemptReservation.Denied;
            }

            primaryMap[primaryKey] = new PinAttemptState(f1, if1 + 1, DateTimeOffset.MinValue, now);
            if (hasSecondary)
            {
                secondaryMap![secondaryKey!] = new PinAttemptState(f2, if2 + 1, DateTimeOffset.MinValue, now);
            }

            return new AttemptReservation(
                allowed: true,
                primaryMap: primaryMap,
                primaryKey: primaryKey,
                primaryMaxFailures: primaryMaxFailures,
                primaryLockout: primaryLockout,
                secondaryMap: hasSecondary ? secondaryMap : null,
                secondaryKey: hasSecondary ? secondaryKey : null,
                secondaryMaxFailures: hasSecondary ? secondaryMaxFailures : 0,
                secondaryLockout: hasSecondary ? secondaryLockout : TimeSpan.Zero);
        }
    }

    private static bool CheckSlotAvailableNoLock(
        ConcurrentDictionary<string, PinAttemptState> map,
        string key,
        int maxFailures,
        DateTimeOffset now,
        out int activeFailures,
        out int activeInFlight,
        out TimeSpan retryAfter)
    {
        activeFailures = 0;
        activeInFlight = 0;
        retryAfter = TimeSpan.Zero;

        if (!map.TryGetValue(key, out var st))
        {
            return true;
        }

        var norm = NormalizeAttemptStateNoLock(st, now);
        if (norm.IsLocked)
        {
            retryAfter = norm.LockedUntil - now;
            return false;
        }

        if (st.LockedUntil > DateTimeOffset.MinValue && st.LockedUntil <= now)
        {
            map.TryRemove(key, out _);
            return true;
        }

        activeFailures = norm.Failures;
        activeInFlight = norm.InFlight;
        if (activeFailures + activeInFlight >= maxFailures)
        {
            retryAfter = TimeSpan.FromSeconds(5);
            return false;
        }

        return true;
    }

    private static void SettleAttemptFailure(
        ConcurrentDictionary<string, PinAttemptState>? primaryMap,
        string? primaryKey,
        int primaryMaxFailures,
        TimeSpan primaryLockout,
        ConcurrentDictionary<string, PinAttemptState>? secondaryMap,
        string? secondaryKey,
        int secondaryMaxFailures,
        TimeSpan secondaryLockout)
    {
        lock (AttemptLock)
        {
            var now = DateTimeOffset.UtcNow;
            if (primaryMap != null && !string.IsNullOrEmpty(primaryKey))
            {
                RegisterAttemptFailureNoLock(primaryMap, primaryKey, primaryMaxFailures, primaryLockout, decrementInFlight: true, now);
            }

            if (secondaryMap != null && !string.IsNullOrEmpty(secondaryKey))
            {
                RegisterAttemptFailureNoLock(secondaryMap, secondaryKey, secondaryMaxFailures, secondaryLockout, decrementInFlight: true, now);
            }
        }
    }

    private static void SettleAttemptSuccess(
        ConcurrentDictionary<string, PinAttemptState>? primaryMap,
        string? primaryKey,
        ConcurrentDictionary<string, PinAttemptState>? secondaryMap,
        string? secondaryKey)
    {
        lock (AttemptLock)
        {
            var now = DateTimeOffset.UtcNow;
            ClearFailuresOnSuccessNoLock(primaryMap, primaryKey, now);
            ClearFailuresOnSuccessNoLock(secondaryMap, secondaryKey, now);
        }
    }

    private static void ClearFailuresOnSuccessNoLock(
        ConcurrentDictionary<string, PinAttemptState>? map,
        string? key,
        DateTimeOffset now)
    {
        if (map == null || string.IsNullOrEmpty(key))
        {
            return;
        }

        if (!map.TryGetValue(key, out var st))
        {
            return;
        }

        // A success settled after another attempt tripped the lockout (lease expiry or eviction) must not clear it.
        if (st.LockedUntil > now)
        {
            if (st.InFlight > 0)
            {
                map[key] = new PinAttemptState(0, st.InFlight - 1, st.LockedUntil, st.UpdatedAt);
            }

            return;
        }

        var remainingInFlight = Math.Max(0, st.InFlight - 1);
        if (remainingInFlight == 0)
        {
            map.TryRemove(key, out _);
        }
        else
        {
            map[key] = new PinAttemptState(0, remainingInFlight, DateTimeOffset.MinValue, now);
        }
    }

    private static void ReleaseAttemptSlot(
        ConcurrentDictionary<string, PinAttemptState>? primaryMap,
        string? primaryKey,
        ConcurrentDictionary<string, PinAttemptState>? secondaryMap,
        string? secondaryKey)
    {
        lock (AttemptLock)
        {
            var now = DateTimeOffset.UtcNow;
            ReleaseSingleSlotNoLock(primaryMap, primaryKey, now);
            ReleaseSingleSlotNoLock(secondaryMap, secondaryKey, now);
        }
    }

    private static void ReleaseSingleSlotNoLock(
        ConcurrentDictionary<string, PinAttemptState>? map,
        string? key,
        DateTimeOffset now)
    {
        if (map == null || string.IsNullOrEmpty(key) || !map.TryGetValue(key, out var st))
        {
            return;
        }

        if (st.LockedUntil > now)
        {
            return;
        }

        var remainingInFlight = Math.Max(0, st.InFlight - 1);
        if (st.Failures == 0 && remainingInFlight == 0)
        {
            map.TryRemove(key, out _);
        }
        else
        {
            map[key] = new PinAttemptState(st.Failures, remainingInFlight, DateTimeOffset.MinValue, st.UpdatedAt);
        }
    }

    private static void ResetAttemptState(ConcurrentDictionary<string, PinAttemptState> map, string key)
    {
        lock (AttemptLock)
        {
            map.TryRemove(key, out _);
        }
    }

    private static bool IsAttemptLockedOut(ConcurrentDictionary<string, PinAttemptState> map, string key, out TimeSpan retryAfter)
    {
        retryAfter = TimeSpan.Zero;
        lock (AttemptLock)
        {
            if (map.TryGetValue(key, out var st))
            {
                var now = DateTimeOffset.UtcNow;
                if (st.LockedUntil > now)
                {
                    retryAfter = st.LockedUntil - now;
                    return true;
                }

                if (st.LockedUntil > DateTimeOffset.MinValue && st.LockedUntil <= now)
                {
                    map.TryRemove(key, out _);
                }
            }
        }

        return false;
    }

    private static void RegisterAttemptFailure(ConcurrentDictionary<string, PinAttemptState> map, string key, int maxFailures, TimeSpan lockout)
    {
        lock (AttemptLock)
        {
            var now = DateTimeOffset.UtcNow;
            PruneExpiredAttemptsNoLock(map, now);
            RegisterAttemptFailureNoLock(map, key, maxFailures, lockout, decrementInFlight: false, now);
        }
    }

    private static void RegisterAttemptFailureNoLock(
        ConcurrentDictionary<string, PinAttemptState> map,
        string key,
        int maxFailures,
        TimeSpan lockout,
        bool decrementInFlight,
        DateTimeOffset now)
    {
        if (map.TryGetValue(key, out var st))
        {
            // Never allow an in-flight or late-finishing failure to clear an active lockout.
            if (st.LockedUntil > now)
            {
                if (decrementInFlight && st.InFlight > 0)
                {
                    map[key] = new PinAttemptState(0, Math.Max(0, st.InFlight - 1), st.LockedUntil, st.UpdatedAt);
                }

                return;
            }

            var norm = NormalizeAttemptStateNoLock(st, now);
            var failures = norm.Failures + 1;
            var inFlight = decrementInFlight ? Math.Max(0, norm.InFlight - 1) : norm.InFlight;
            map[key] = failures >= maxFailures
                ? new PinAttemptState(0, 0, now.Add(lockout), now)
                : new PinAttemptState(failures, inFlight, DateTimeOffset.MinValue, now);
            return;
        }

        map[key] = 1 >= maxFailures
            ? new PinAttemptState(0, 0, now.Add(lockout), now)
            : new PinAttemptState(1, 0, DateTimeOffset.MinValue, now);
    }

    private static void PruneExpiredAttemptsNoLock(ConcurrentDictionary<string, PinAttemptState> map, DateTimeOffset now)
    {
        if (map.Count < 256)
        {
            return;
        }

        var staleCutoff = now - TimeSpan.FromHours(1);
        foreach (var kvp in map)
        {
            var st = kvp.Value;
            if ((st.LockedUntil > DateTimeOffset.MinValue && st.LockedUntil <= now)
                || (st.LockedUntil == DateTimeOffset.MinValue && st.InFlight <= 0 && st.UpdatedAt <= staleCutoff))
            {
                map.TryRemove(kvp.Key, out _);
            }
        }

        if (map.Count >= MaxAttemptMapEntries)
        {
            var excess = (map.Count - MaxAttemptMapEntries) + 256;
            foreach (var oldKey in map
                .OrderBy(k => k.Value.LockedUntil > now ? 1 : 0)
                .ThenBy(k => k.Value.InFlight > 0 ? 1 : 0)
                .ThenBy(k => k.Value.UpdatedAt)
                .Take(excess)
                .Select(k => k.Key)
                .ToList())
            {
                map.TryRemove(oldKey, out _);
            }
        }
    }

    private static string StripOptionalPort(string raw)
    {
        var s = raw.Trim().Trim('"');
        if (s.StartsWith('[') && s.Contains(']'))
        {
            var close = s.IndexOf(']');
            s = s.Substring(1, close - 1);
        }
        else
        {
            var firstColon = s.IndexOf(':');
            var lastColon = s.LastIndexOf(':');
            if (firstColon > 0 && firstColon == lastColon)
            {
                s = s.Substring(0, firstColon);
            }
        }

        var zoneIdx = s.IndexOf('%');
        if (zoneIdx > 0)
        {
            s = s.Substring(0, zoneIdx);
        }

        return s;
    }

    private static byte[] GetOrCreateKey(PluginConfiguration config)
    {
        lock (KeyLock)
        {
            byte[]? decoded = null;
            if (!string.IsNullOrWhiteSpace(config.SessionSigningKey))
            {
                try
                {
                    var candidate = Convert.FromBase64String(config.SessionSigningKey);
                    if (candidate.Length >= MinSigningKeyBytes)
                    {
                        decoded = candidate;
                    }
                }
                catch (FormatException)
                {
                    decoded = null;
                }
            }

            if (decoded == null)
            {
                decoded = RandomNumberGenerator.GetBytes(32);
                config.SessionSigningKey = Convert.ToBase64String(decoded);
                if (config.SessionVersion <= 0)
                {
                    config.SessionVersion = 1;
                }

                Plugin.Instance?.SaveConfiguration();
            }

            return decoded;
        }
    }

    private static byte[] Sign(byte[] key, string body)
    {
        using var hmac = new HMACSHA256(key);
        return hmac.ComputeHash(Encoding.ASCII.GetBytes(body));
    }

    internal static string Base64UrlEncode(byte[] data)
    {
        return Convert.ToBase64String(data).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    internal static byte[] Base64UrlDecode(string data)
    {
        var s = data.Replace('-', '+').Replace('_', '/');
        switch (s.Length % 4)
        {
            case 2: s += "=="; break;
            case 3: s += "="; break;
        }

        return Convert.FromBase64String(s);
    }

    internal sealed record PinAttemptState(int Failures, int InFlight, DateTimeOffset LockedUntil, DateTimeOffset UpdatedAt);

    private sealed record RateWindowState(int Count, DateTimeOffset WindowReset);

    private sealed class SessionPayload
    {
        public string K { get; set; } = AuthKindGoogle;

        public string E { get; set; } = string.Empty;

        public string? U { get; set; }

        public string? Un { get; set; }

        public string? Gp { get; set; }

        public string? Lp { get; set; }

        public string? Pk { get; set; }

        public long X { get; set; }

        public int V { get; set; }

        public string N { get; set; } = string.Empty;
    }

    private sealed class ShortLivedEnvelope<T>
    {
        public string P { get; set; } = string.Empty;

        public long X { get; set; }

        public int V { get; set; }

        public T? D { get; set; }
    }
}
