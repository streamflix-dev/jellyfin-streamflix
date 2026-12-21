using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;

public class HubBootstrapCacheAndPasskeysTests
{
    // ------------------------------------------------------------------
    // 1. HubBootstrap Bounded TTL Cache Tests
    // ------------------------------------------------------------------
    [Fact]
    public void BoundedTtlCache_RespectsTtlExpiryAndAutoEvictsOnExpiredRead()
    {
        var cache = new JellyfinCompat.BoundedTtlCache<string, int>(16, TimeSpan.FromSeconds(20));
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);

        cache.Set("k1", 42, t0);
        Assert.Equal(1, cache.Count);
        Assert.True(cache.TryGet("k1", t0.AddSeconds(19), out var val));
        Assert.Equal(42, val);

        // At exact expiry or after, entry must miss and be removed.
        Assert.False(cache.TryGet("k1", t0.AddSeconds(20), out _));
        Assert.Equal(0, cache.Count);
    }

    [Fact]
    public void BoundedTtlCache_EnforcesMaxEntryCapWithEviction()
    {
        const int cap = 64;
        var cache = new JellyfinCompat.BoundedTtlCache<int, int>(cap, TimeSpan.FromMinutes(10));
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);

        for (var i = 0; i < 400; i++)
        {
            cache.Set(i, i * 10, t0.AddMilliseconds(i));
            Assert.True(cache.Count <= cap, $"Cache count {cache.Count} exceeded cap {cap}");
        }

        // Most recent entries survive while oldest were evicted.
        Assert.True(cache.TryGet(399, t0.AddSeconds(1), out var newest));
        Assert.Equal(3990, newest);
        Assert.False(cache.TryGet(0, t0.AddSeconds(1), out _));

        // Expired entries are purged before evicting live entries.
        var cache2 = new JellyfinCompat.BoundedTtlCache<int, int>(8, TimeSpan.FromSeconds(10));
        for (var i = 0; i < 8; i++)
        {
            cache2.Set(i, i, t0);
        }

        // Advance past TTL so all 8 expire; adding 1 more leaves exactly 1 live entry.
        cache2.Set(999, 999, t0.AddSeconds(15));
        Assert.Equal(1, cache2.Count);
        Assert.True(cache2.TryGet(999, t0.AddSeconds(16), out var v999));
        Assert.Equal(999, v999);
    }

    [Fact]
    public void SeriesUnplayedCache_IsolatesPerUserAndInvalidatesSingleUserOnly()
    {
        JellyfinCompat.ResetHubBootstrapCachesForTests();
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();
        var series1 = Guid.NewGuid();
        var series2 = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;

        var keyA1 = new JellyfinCompat.SeriesUnplayedCacheKey(userA, series1);
        var keyA2 = new JellyfinCompat.SeriesUnplayedCacheKey(userA, series2);
        var keyB1 = new JellyfinCompat.SeriesUnplayedCacheKey(userB, series1);

        JellyfinCompat.SeriesUnplayedTtlCache.Set(keyA1, 5, now);
        JellyfinCompat.SeriesUnplayedTtlCache.Set(keyA2, 2, now);
        JellyfinCompat.SeriesUnplayedTtlCache.Set(keyB1, 12, now);

        Assert.True(JellyfinCompat.SeriesUnplayedTtlCache.TryGet(keyA1, now.AddSeconds(5), out var a1));
        Assert.Equal(5, a1);
        Assert.True(JellyfinCompat.SeriesUnplayedTtlCache.TryGet(keyB1, now.AddSeconds(5), out var b1));
        Assert.Equal(12, b1);

        // Invalidating User A must clear all of User A's entries without affecting User B.
        JellyfinCompat.InvalidateSeriesUnplayedCacheForUser(userA);
        Assert.False(JellyfinCompat.SeriesUnplayedTtlCache.TryGet(keyA1, now.AddSeconds(5), out _));
        Assert.False(JellyfinCompat.SeriesUnplayedTtlCache.TryGet(keyA2, now.AddSeconds(5), out _));
        Assert.True(JellyfinCompat.SeriesUnplayedTtlCache.TryGet(keyB1, now.AddSeconds(5), out var b1After));
        Assert.Equal(12, b1After);

        JellyfinCompat.ResetHubBootstrapCachesForTests();
    }

    [Fact]
    public void MediaSpecsCacheKey_DiffersOnMetadataOrDimensionChange()
    {
        var itemId = Guid.NewGuid();
        var k1 = new JellyfinCompat.MediaSpecsCacheKey(itemId, 100, 200, "etag-1", 3840, 2160);
        var kMod = new JellyfinCompat.MediaSpecsCacheKey(itemId, 101, 200, "etag-1", 3840, 2160);
        var kEtag = new JellyfinCompat.MediaSpecsCacheKey(itemId, 100, 200, "etag-2", 3840, 2160);
        var kRes = new JellyfinCompat.MediaSpecsCacheKey(itemId, 100, 200, "etag-1", 1920, 1080);

        Assert.NotEqual(k1, kMod);
        Assert.NotEqual(k1, kEtag);
        Assert.NotEqual(k1, kRes);
    }

    // ------------------------------------------------------------------
    // 2. WebAuthn / FIDO2 Cryptographic & Security Vector Tests
    // ------------------------------------------------------------------
    [Fact]
    public void WebAuthn_Es256_RegisterAndVerifyAssertion_SucceedsEndToEnd()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var credId = RandomNumberGenerator.GetBytes(32);

        var regChallenge = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "prof-1", "u1");
        var regClientData = BuildClientDataJson("webauthn.create", regChallenge.ChallengeBase64Url, origin);
        var coseKey = EncodeCoseEs256Key(ecdsa);
        var regAuthData = BuildRegistrationAuthData(rpId, flags: 0x01 | 0x04 | 0x40, signCount: 1, credId, coseKey);
        var attObj = EncodeAttestationObject(regAuthData);

        var regRes = StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(regClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(attObj),
            regChallenge.ChallengeBase64Url,
            origin,
            rpId);

        Assert.True(regRes.Ok, regRes.ErrorDetail);
        Assert.NotNull(regRes.Value);
        Assert.Equal(StreamFlixWebAuthnService.AlgEs256, regRes.Value!.Algorithm);
        Assert.Equal(StreamFlixWebAuthnService.Base64UrlEncode(credId), regRes.Value.CredentialIdBase64Url);
        Assert.Equal(1u, regRes.Value.SignCount);

        var stored = new StreamFlixPasskeyCredential
        {
            Id = regRes.Value.CredentialIdBase64Url,
            ProfileId = "prof-1",
            JellyfinUserId = "u1",
            PublicKeySpkiBase64 = regRes.Value.PublicKeySpkiBase64,
            Algorithm = regRes.Value.Algorithm,
            SignCount = regRes.Value.SignCount,
            RpId = rpId,
        };

        var loginChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
        var loginClientData = BuildClientDataJson("webauthn.get", loginChallenge.ChallengeBase64Url, origin);
        var loginAuthData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 2);
        var signature = SignEs256Assertion(ecdsa, loginAuthData, loginClientData);

        var verifyRes = StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(loginClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(loginAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(signature),
            loginChallenge.ChallengeBase64Url,
            origin,
            rpId);

        Assert.True(verifyRes.Ok, verifyRes.ErrorDetail);
        Assert.Equal(2u, verifyRes.Value!.NewSignCount);
    }

    [Fact]
    public void WebAuthn_Rs256_RegisterAndVerifyAssertion_SucceedsEndToEnd()
    {
        const string origin = "https://stream.example.org:8443";
        const string rpId = "stream.example.org";
        using var rsa = RSA.Create(2048);
        var credId = RandomNumberGenerator.GetBytes(24);

        var regChallenge = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "prof-2", "u2");
        var regClientData = BuildClientDataJson("webauthn.create", regChallenge.ChallengeBase64Url, origin);
        var coseKey = EncodeCoseRs256Key(rsa);
        var regAuthData = BuildRegistrationAuthData(rpId, flags: 0x01 | 0x04 | 0x40, signCount: 0, credId, coseKey);
        var attObj = EncodeAttestationObject(regAuthData);

        var regRes = StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(regClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(attObj),
            regChallenge.ChallengeBase64Url,
            origin,
            rpId);

        Assert.True(regRes.Ok, regRes.ErrorDetail);
        Assert.Equal(StreamFlixWebAuthnService.AlgRs256, regRes.Value!.Algorithm);

        var stored = new StreamFlixPasskeyCredential
        {
            Id = regRes.Value.CredentialIdBase64Url,
            ProfileId = "prof-2",
            JellyfinUserId = "u2",
            PublicKeySpkiBase64 = regRes.Value.PublicKeySpkiBase64,
            Algorithm = regRes.Value.Algorithm,
            SignCount = 0,
            RpId = rpId,
        };

        var loginChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
        var loginClientData = BuildClientDataJson("webauthn.get", loginChallenge.ChallengeBase64Url, origin);
        var loginAuthData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 0);
        var signature = SignRs256Assertion(rsa, loginAuthData, loginClientData);

        var verifyRes = StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(loginClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(loginAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(signature),
            loginChallenge.ChallengeBase64Url,
            origin,
            rpId);

        Assert.True(verifyRes.Ok, verifyRes.ErrorDetail);
        Assert.Equal(0u, verifyRes.Value!.NewSignCount);
    }

    [Fact]
    public void WebAuthn_VerifyAssertion_RejectsTamperedSignature_WrongRpId_WrongOrigin_WrongType_CrossOrigin_MissingUpUv()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var stored = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 5);

        var challenge = StreamFlixWebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var validClientData = BuildClientDataJson("webauthn.get", challenge, origin);
        var validAuthData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 6);
        var validSig = SignEs256Assertion(ecdsa, validAuthData, validClientData);

        // 1. Tampered signature byte
        var tamperedSig = (byte[])validSig.Clone();
        tamperedSig[tamperedSig.Length - 1] ^= 0xFF;
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(tamperedSig),
            challenge,
            origin,
            rpId).Ok);

        // 2. Wrong rpIdHash inside authenticatorData
        var wrongRpAuthData = BuildAssertionAuthData("evil.example.com", flags: 0x01 | 0x04, signCount: 6);
        var wrongRpSig = SignEs256Assertion(ecdsa, wrongRpAuthData, validClientData);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(wrongRpAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(wrongRpSig),
            challenge,
            origin,
            rpId).Ok);

        // 3. Wrong origin in clientDataJSON
        var wrongOriginCd = BuildClientDataJson("webauthn.get", challenge, "https://phishing.example.com");
        var wrongOriginSig = SignEs256Assertion(ecdsa, validAuthData, wrongOriginCd);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(wrongOriginCd),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(wrongOriginSig),
            challenge,
            origin,
            rpId).Ok);

        // 4. Wrong ceremony type (webauthn.create presented to login)
        var wrongTypeCd = BuildClientDataJson("webauthn.create", challenge, origin);
        var wrongTypeSig = SignEs256Assertion(ecdsa, validAuthData, wrongTypeCd);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(wrongTypeCd),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(wrongTypeSig),
            challenge,
            origin,
            rpId).Ok);

        // 5. crossOrigin: true, non-boolean crossOrigin, mismatched topOrigin, and origin with path rejected
        var crossOriginCd = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            type = "webauthn.get",
            challenge,
            origin,
            crossOrigin = true,
        }));
        var crossSig = SignEs256Assertion(ecdsa, validAuthData, crossOriginCd);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(crossOriginCd),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(crossSig),
            challenge,
            origin,
            rpId).Ok);

        var topOriginMismatchCd = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            type = "webauthn.get",
            challenge,
            origin,
            crossOrigin = false,
            topOrigin = "https://attacker.example.com",
        }));
        var topOriginSig = SignEs256Assertion(ecdsa, validAuthData, topOriginMismatchCd);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(topOriginMismatchCd),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(topOriginSig),
            challenge,
            origin,
            rpId).Ok);

        var pathOriginCd = BuildClientDataJson("webauthn.get", challenge, origin + "/web/");
        var pathOriginSig = SignEs256Assertion(ecdsa, validAuthData, pathOriginCd);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(pathOriginCd),
            StreamFlixWebAuthnService.Base64UrlEncode(validAuthData),
            StreamFlixWebAuthnService.Base64UrlEncode(pathOriginSig),
            challenge,
            origin,
            rpId).Ok);

        // 6. Missing UV flag (UP only = 0x01) rejected
        var noUvAuth = BuildAssertionAuthData(rpId, flags: 0x01, signCount: 6);
        var noUvSig = SignEs256Assertion(ecdsa, noUvAuth, validClientData);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(noUvAuth),
            StreamFlixWebAuthnService.Base64UrlEncode(noUvSig),
            challenge,
            origin,
            rpId).Ok);

        // 7. Missing UP flag (UV only = 0x04) rejected
        var noUpAuth = BuildAssertionAuthData(rpId, flags: 0x04, signCount: 6);
        var noUpSig = SignEs256Assertion(ecdsa, noUpAuth, validClientData);
        Assert.False(StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(noUpAuth),
            StreamFlixWebAuthnService.Base64UrlEncode(noUpSig),
            challenge,
            origin,
            rpId).Ok);

        // 8. SignCount rollback clone detection (equal or lower when stored > 0)
        var equalCountAuth = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 5);
        var equalCountSig = SignEs256Assertion(ecdsa, equalCountAuth, validClientData);
        var equalRes = StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(equalCountAuth),
            StreamFlixWebAuthnService.Base64UrlEncode(equalCountSig),
            challenge,
            origin,
            rpId);
        Assert.False(equalRes.Ok);
        Assert.Equal("passkey_clone_detected", equalRes.ErrorCode);

        var rolledBackAuth = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 3);
        var rolledBackSig = SignEs256Assertion(ecdsa, rolledBackAuth, validClientData);
        var rolledBackRes = StreamFlixWebAuthnService.VerifyAssertion(
            stored,
            StreamFlixWebAuthnService.Base64UrlEncode(validClientData),
            StreamFlixWebAuthnService.Base64UrlEncode(rolledBackAuth),
            StreamFlixWebAuthnService.Base64UrlEncode(rolledBackSig),
            challenge,
            origin,
            rpId);
        Assert.False(rolledBackRes.Ok);
        Assert.Equal("passkey_clone_detected", rolledBackRes.ErrorCode);

        // Direct IsSignCountValid edge matrix
        Assert.True(StreamFlixWebAuthnService.IsSignCountValid(0, 0));
        Assert.True(StreamFlixWebAuthnService.IsSignCountValid(0, 1));
        Assert.True(StreamFlixWebAuthnService.IsSignCountValid(5, 6));
        Assert.False(StreamFlixWebAuthnService.IsSignCountValid(5, 5));
        Assert.False(StreamFlixWebAuthnService.IsSignCountValid(5, 0));
    }

    [Fact]
    public async Task WebAuthn_Challenges_EnforceTtl_SingleUseReplay_AndConcurrentConsumption()
    {
        StreamFlixWebAuthnService.ResetChallengesForTests();
        var t0 = new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero);

        // Expired challenge rejected
        var exp = StreamFlixWebAuthnService.CreateChallenge("login", "https://a.example.com", "a.example.com", nowUtc: t0);
        Assert.False(StreamFlixWebAuthnService.TryConsumeChallenge(exp.ChallengeId, "login", out _, t0.AddMinutes(3)));
        // Replay after failed expired consume also rejected
        Assert.False(StreamFlixWebAuthnService.TryConsumeChallenge(exp.ChallengeId, "login", out _, t0.AddSeconds(5)));

        // Wrong kind rejected and consumed atomically
        var wrongKind = StreamFlixWebAuthnService.CreateChallenge("register", "https://a.example.com", "a.example.com", nowUtc: t0);
        Assert.False(StreamFlixWebAuthnService.TryConsumeChallenge(wrongKind.ChallengeId, "login", out _, t0.AddSeconds(10)));
        Assert.False(StreamFlixWebAuthnService.TryConsumeChallenge(wrongKind.ChallengeId, "register", out _, t0.AddSeconds(10)));

        // Concurrent consumption race: exactly 1 of 24 threads wins.
        var raced = StreamFlixWebAuthnService.CreateChallenge("login", "https://a.example.com", "a.example.com", nowUtc: t0);
        var tasks = Enumerable.Range(0, 24)
            .Select(_ => Task.Run(() => StreamFlixWebAuthnService.TryConsumeChallenge(raced.ChallengeId, "login", out var c, t0.AddSeconds(5)) && c != null))
            .ToArray();
        var results = await Task.WhenAll(tasks);
        Assert.Equal(1, results.Count(r => r));

        // Bounded challenge dictionary cap pruning
        for (var i = 0; i < StreamFlixWebAuthnService.MaxPendingChallenges + 100; i++)
        {
            StreamFlixWebAuthnService.CreateChallenge("login", "https://a.example.com", "a.example.com", nowUtc: t0.AddMilliseconds(i));
        }

        Assert.True(StreamFlixWebAuthnService.PendingChallengeCount <= StreamFlixWebAuthnService.MaxPendingChallenges);
        StreamFlixWebAuthnService.ResetChallengesForTests();
    }

    [Fact]
    public void WebAuthn_CborDecoder_RejectsMalformed_Oversized_DeepNested_Indefinite_DuplicateKeys_Tags_TrailingBytes()
    {
        // 1. Oversized (> 16KB)
        var huge = new byte[StreamFlixWebAuthnService.MaxCborBytes + 1];
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(huge, out _, out _));

        // 2. Deeply nested arrays (depth 12 > MaxCborDepth 8)
        var deep = new byte[12];
        for (var i = 0; i < 11; i++) { deep[i] = 0x81; } // array(1)
        deep[11] = 0x00; // uint 0
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(deep, out _, out _));

        // 3. Indefinite-length map (0xBF ... 0xFF)
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(new byte[] { 0xBF, 0xFF }, out _, out _));

        // 4. Duplicate map keys ({ 1: 2, 1: 3 })
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(new byte[] { 0xA2, 0x01, 0x02, 0x01, 0x03 }, out _, out _));

        // 5. CBOR semantic tag (major type 6 = 0xC0)
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(new byte[] { 0xC0, 0x60 }, out _, out _));

        // 6. Truncated byte string & RFC 8949 section 3.3 non-well-formed 1-byte simple value (< 32)
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(new byte[] { 0x45, 0x01, 0x02 }, out _, out _));
        Assert.False(StreamFlixWebAuthnService.TryDecodeCbor(new byte[] { 0xF8, 0x1F }, out _, out _));

        // 7. Trailing bytes rejected by VerifyRegistration
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var challenge = StreamFlixWebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var cd = BuildClientDataJson("webauthn.create", challenge, origin);
        var authData = BuildRegistrationAuthData(rpId, 0x01 | 0x04 | 0x40, 0, RandomNumberGenerator.GetBytes(16), EncodeCoseEs256Key(ecdsa));
        var att = EncodeAttestationObject(authData);
        var attWithTrailing = att.Concat(new byte[] { 0x00 }).ToArray();
        Assert.False(StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(cd),
            StreamFlixWebAuthnService.Base64UrlEncode(attWithTrailing),
            challenge,
            origin,
            rpId).Ok);
    }

    [Fact]
    public void WebAuthn_Registration_RejectsUnsupportedAlgorithmsAndCurves()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        var challenge = StreamFlixWebAuthnService.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var cd = BuildClientDataJson("webauthn.create", challenge, origin);

        // Unsupported COSE algorithm (-8 EdDSA)
        using var msEd = new MemoryStream();
        WriteCborMapHeader(msEd, 3);
        WriteCborInt(msEd, 1); WriteCborInt(msEd, 1); // kty: OKP
        WriteCborInt(msEd, 3); WriteCborInt(msEd, -8); // alg: EdDSA
        WriteCborInt(msEd, -1); WriteCborInt(msEd, 6); // crv: Ed25519
        var authEd = BuildRegistrationAuthData(rpId, 0x01 | 0x04 | 0x40, 0, RandomNumberGenerator.GetBytes(16), msEd.ToArray());
        Assert.False(StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(cd),
            StreamFlixWebAuthnService.Base64UrlEncode(EncodeAttestationObject(authEd)),
            challenge,
            origin,
            rpId).Ok);

        // Weak 1024-bit RSA key rejected (< 2048 bits)
        using var weakRsa = RSA.Create(1024);
        var authWeak = BuildRegistrationAuthData(rpId, 0x01 | 0x04 | 0x40, 0, RandomNumberGenerator.GetBytes(16), EncodeCoseRs256Key(weakRsa));
        Assert.False(StreamFlixWebAuthnService.VerifyRegistration(
            StreamFlixWebAuthnService.Base64UrlEncode(cd),
            StreamFlixWebAuthnService.Base64UrlEncode(EncodeAttestationObject(authWeak)),
            challenge,
            origin,
            rpId).Ok);
    }

    [Theory]
    [InlineData("https://cinema.example.com", true, "https://cinema.example.com", "cinema.example.com")]
    [InlineData("https://Cinema.Example.COM:8443/web/", true, "https://cinema.example.com:8443", "cinema.example.com")]
    [InlineData("https://cinema.example.com:443", true, "https://cinema.example.com", "cinema.example.com")]
    [InlineData("https://bücher.example.com", true, "https://xn--bcher-kva.example.com", "xn--bcher-kva.example.com")]
    [InlineData("http://localhost:18096", true, "http://localhost:18096", "localhost")]
    [InlineData("http://app.localhost:8096", true, "http://app.localhost:8096", "app.localhost")]
    [InlineData("http://127.0.0.1:8096", false, "", "")]
    [InlineData("http://[::1]:8096", false, "", "")]
    [InlineData("http://192.168.1.50:8096", false, "", "")]
    [InlineData("http://cinema.example.com", false, "", "")]
    [InlineData("https://192.168.1.50", false, "", "")]
    [InlineData("https://[::1]", false, "", "")]
    [InlineData("https://[2001:db8::1]:8443", false, "", "")]
    [InlineData("https://user:pass@cinema.example.com", false, "", "")]
    [InlineData("https://*.example.com", false, "", "")]
    [InlineData("https://.example.com", false, "", "")]
    [InlineData("https://a..example.com", false, "", "")]
    [InlineData("javascript:alert(1)", false, "", "")]
    [InlineData("", false, "", "")]
    public void WebAuthn_OriginNormalization_EnforcesHttpsOrLocalhostOnly(
        string raw,
        bool expectedOk,
        string expectedOrigin,
        string expectedRpId)
    {
        var ok = StreamFlixWebAuthnService.TryNormalizeOriginAndRpId(raw, out var norm, out var rpId);
        Assert.Equal(expectedOk, ok);
        Assert.Equal(expectedOrigin, norm);
        Assert.Equal(expectedRpId, rpId);
    }

    [Fact]
    public void PasskeySession_EnforcesEnableToggle_NonKidsIsolation_CredentialRevocation_AndVersionBump()
    {
        var adultUid = Guid.NewGuid().ToString("N");
        var kidsUid = Guid.NewGuid().ToString("N");
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
            SessionLifetimeDays = 7,
            SessionVersion = 1,
            EnablePasskeys = true,
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "adult-1", Name = "Alex", JellyfinUserId = adultUid, JellyfinUsername = "alex", IsKids = false },
                new() { Id = "kids-1", Name = "Kids", JellyfinUserId = kidsUid, JellyfinUsername = "kids", IsKids = true },
            },
            Passkeys = new List<StreamFlixPasskeyCredential>
            {
                new() { Id = "cred-a", ProfileId = "adult-1", JellyfinUserId = adultUid, PublicKeySpkiBase64 = "AA==", RpId = "cinema.example.com" },
                new() { Id = "cred-b", ProfileId = "adult-1", JellyfinUserId = adultUid, PublicKeySpkiBase64 = "AA==", RpId = "cinema.example.com" },
                new() { Id = "cred-k", ProfileId = "kids-1", JellyfinUserId = kidsUid, PublicKeySpkiBase64 = "AA==", RpId = "cinema.example.com" },
            },
        };

        var sessionA = StreamFlixSessionService.IssuePasskeySession(cfg, isAdmin: false, adultUid, "alex", "adult-1", "cred-a", out var tokenA);
        Assert.Equal(StreamFlixSessionService.AuthKindPasskey, sessionA.AuthKind);
        Assert.Equal("cred-a", sessionA.PasskeyCredentialId);

        StreamFlixSessionService.IssuePasskeySession(cfg, isAdmin: false, adultUid, "alex", "adult-1", "cred-b", out var tokenB);

        // Passkey sessions must be bound to a specific credential (no profile-wide fallback)
        StreamFlixSessionService.IssuePasskeySession(cfg, isAdmin: false, adultUid, "alex", "adult-1", null, out var unboundToken);
        Assert.Null(StreamFlixSessionService.Validate(cfg, unboundToken));

        // Valid while enabled and passkey exists on non-Kids profile
        var validated = StreamFlixSessionService.Validate(cfg, tokenA);
        Assert.NotNull(validated);
        Assert.Equal("adult-1", validated!.LockedProfileId);
        Assert.Equal("cred-a", validated.PasskeyCredentialId);

        // Disabling EnablePasskeys immediately invalidates active passkey sessions
        cfg.EnablePasskeys = false;
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.EnablePasskeys = true;
        Assert.NotNull(StreamFlixSessionService.Validate(cfg, tokenA));

        // Changing PasskeyPublicOrigin to a different RP ID invalidates sessions bound to credentials on the old RP ID
        cfg.PasskeyPublicOrigin = "https://other.example.com";
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.PasskeyPublicOrigin = "https://cinema.example.com";
        Assert.NotNull(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.PasskeyPublicOrigin = string.Empty;

        // Relinking the profile or credential to a different Jellyfin user invalidates the passkey session
        cfg.Profiles[0].JellyfinUserId = Guid.NewGuid().ToString("N");
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.Profiles[0].JellyfinUserId = adultUid;
        cfg.Passkeys[0].JellyfinUserId = Guid.NewGuid().ToString("N");
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.Passkeys[0].JellyfinUserId = adultUid;

        // Converting profile to Kids immediately invalidates its passkey session
        cfg.Profiles[0].IsKids = true;
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        cfg.Profiles[0].IsKids = false;

        // Kids passkey session cannot validate even if forged with a valid HMAC
        StreamFlixSessionService.IssuePasskeySession(cfg, isAdmin: false, kidsUid, "kids", "kids-1", "cred-k", out var kidsToken);
        Assert.Null(StreamFlixSessionService.Validate(cfg, kidsToken));

        // Per-credential revocation: revoking cred-a immediately invalidates tokenA while keeping tokenB valid!
        cfg.Passkeys.RemoveAll(p => p.Id == "cred-a");
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenA));
        Assert.NotNull(StreamFlixSessionService.Validate(cfg, tokenB));

        // Bumping SessionVersion invalidates all remaining sessions including tokenB
        cfg.SessionVersion = 2;
        Assert.Null(StreamFlixSessionService.Validate(cfg, tokenB));
    }

    [Fact]
    public void PasskeyConfig_XmlBackupRecovery_AndErrorCodes_PreserveFullParity()
    {
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { EnablePasskeys = true }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration
        {
            Passkeys = new List<StreamFlixPasskeyCredential>
            {
                new() { Id = "c1", ProfileId = "p1", PublicKeySpkiBase64 = "AA==", RpId = "cinema.example.com" },
            },
        }));

        var xml = @"<?xml version=""1.0"" encoding=""utf-8""?>
<PluginConfiguration>
  <EnablePasskeys>true</EnablePasskeys>
  <PasskeyPublicOrigin>https://cinema.example.com</PasskeyPublicOrigin>
  <Passkeys>
    <StreamFlixPasskeyCredential>
      <Id>YWJjZGVm</Id>
      <ProfileId>prof-owner</ProfileId>
      <JellyfinUserId>u-owner</JellyfinUserId>
      <Label>MacBook Touch ID</Label>
      <PublicKeySpkiBase64>AQIDBA==</PublicKeySpkiBase64>
      <Algorithm>-7</Algorithm>
      <SignCount>4</SignCount>
      <RpId>cinema.example.com</RpId>
      <CreatedAtUtc>2026-06-01T00:00:00Z</CreatedAtUtc>
      <LastUsedAtUtc>2026-06-02T00:00:00Z</LastUsedAtUtc>
    </StreamFlixPasskeyCredential>
  </Passkeys>
</PluginConfiguration>";

        var tmpPath = Path.Combine(Path.GetTempPath(), "sf-passkeys-xml-" + Guid.NewGuid().ToString("N") + ".xml");
        try
        {
            File.WriteAllText(tmpPath, xml, Encoding.UTF8);
            var recovered = Plugin.TryParseConfigurationXmlFallback(tmpPath);
            Assert.NotNull(recovered);
            Assert.True(recovered!.EnablePasskeys);
            Assert.Equal("https://cinema.example.com", recovered.PasskeyPublicOrigin);
            Assert.Single(recovered.Passkeys);
            Assert.Equal("YWJjZGVm", recovered.Passkeys[0].Id);
            Assert.Equal("u-owner", recovered.Passkeys[0].JellyfinUserId);
            Assert.Equal("MacBook Touch ID", recovered.Passkeys[0].Label);
            Assert.Equal(4u, recovered.Passkeys[0].SignCount);
            Assert.Equal(-7, recovered.Passkeys[0].Algorithm);
        }
        finally
        {
            if (File.Exists(tmpPath))
            {
                File.Delete(tmpPath);
            }
        }

        Assert.Equal(StreamFlixErrorCodes.PasskeyDisabled, StreamFlixErrorCodes.Resolve("passkey_disabled", 403, "/StreamFlix/Passkeys/Login/Begin"));
        Assert.Equal(StreamFlixErrorCodes.PasskeyVerificationFailed, StreamFlixErrorCodes.Resolve("passkey_invalid", 401, "/StreamFlix/Passkeys/Login/Complete"));
        Assert.Equal(StreamFlixErrorCodes.PasskeyVerificationFailed, StreamFlixErrorCodes.Resolve("passkey_clone_detected", 401, "/StreamFlix/Passkeys/Login/Complete"));
        Assert.Equal(StreamFlixErrorCodes.PasskeyOriginRequired, StreamFlixErrorCodes.Resolve("passkey_https_required", 400, "/StreamFlix/Passkeys/Register/Begin"));
        Assert.Equal(StreamFlixErrorCodes.ProfileActivationForbidden, StreamFlixErrorCodes.Resolve("passkey_kids_forbidden", 403, "/StreamFlix/Passkeys/Register/Begin"));
        Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, StreamFlixErrorCodes.Resolve(null, 429, "/StreamFlix/Passkeys/Login/Complete"));
    }

    [Fact]
    public void PasskeyRateLimiter_EnforcesWindowAndRetryAfter()
    {
        var key = "pk_test_" + Guid.NewGuid().ToString("N");
        for (var i = 0; i < 3; i++)
        {
            Assert.True(StreamFlixSessionService.TryConsumeRateWindow(key, 3, TimeSpan.FromMinutes(1), out _));
        }

        Assert.False(StreamFlixSessionService.TryConsumeRateWindow(key, 3, TimeSpan.FromMinutes(1), out var retryAfter));
        Assert.True(retryAfter > TimeSpan.Zero);
    }

    // ------------------------------------------------------------------
    // Test helpers (RFC 8949 CBOR & WebAuthn payload builders)
    // ------------------------------------------------------------------
    private static StreamFlixPasskeyCredential CreateStoredEs256Credential(ECDsa ecdsa, string origin, string rpId, uint signCount)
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
            ProfileId = "prof-1",
            JellyfinUserId = "u1",
            PublicKeySpkiBase64 = reg.Value.PublicKeySpkiBase64,
            Algorithm = reg.Value.Algorithm,
            SignCount = signCount,
            RpId = rpId,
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
        ms.Write(new byte[16]); // AAGUID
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

    private static byte[] SignEs256Assertion(ECDsa ecdsa, byte[] authData, byte[] clientDataJson)
    {
        var payload = authData.Concat(SHA256.HashData(clientDataJson)).ToArray();
        return ecdsa.SignData(payload, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
    }

    private static byte[] SignRs256Assertion(RSA rsa, byte[] authData, byte[] clientDataJson)
    {
        var payload = authData.Concat(SHA256.HashData(clientDataJson)).ToArray();
        return rsa.SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    }

    private static byte[] EncodeAttestationObject(byte[] authData)
    {
        using var ms = new MemoryStream();
        WriteCborMapHeader(ms, 3);
        WriteCborText(ms, "fmt");
        WriteCborText(ms, "none");
        WriteCborText(ms, "attStmt");
        WriteCborMapHeader(ms, 0);
        WriteCborText(ms, "authData");
        WriteCborBytes(ms, authData);
        return ms.ToArray();
    }

    private static byte[] EncodeCoseEs256Key(ECDsa ecdsa)
    {
        var p = ecdsa.ExportParameters(includePrivateParameters: false);
        using var ms = new MemoryStream();
        WriteCborMapHeader(ms, 5);
        WriteCborInt(ms, 1); WriteCborInt(ms, 2); // kty: EC2
        WriteCborInt(ms, 3); WriteCborInt(ms, StreamFlixWebAuthnService.AlgEs256); // alg: ES256
        WriteCborInt(ms, -1); WriteCborInt(ms, 1); // crv: P-256
        WriteCborInt(ms, -2); WriteCborBytes(ms, p.Q.X!);
        WriteCborInt(ms, -3); WriteCborBytes(ms, p.Q.Y!);
        return ms.ToArray();
    }

    private static byte[] EncodeCoseRs256Key(RSA rsa)
    {
        var p = rsa.ExportParameters(includePrivateParameters: false);
        using var ms = new MemoryStream();
        WriteCborMapHeader(ms, 4);
        WriteCborInt(ms, 1); WriteCborInt(ms, 3); // kty: RSA
        WriteCborInt(ms, 3); WriteCborInt(ms, StreamFlixWebAuthnService.AlgRs256); // alg: RS256
        WriteCborInt(ms, -1); WriteCborBytes(ms, p.Modulus!);
        WriteCborInt(ms, -2); WriteCborBytes(ms, p.Exponent!);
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

    private static void WriteCborMapHeader(Stream s, int count) => WriteCborHead(s, 5, (ulong)count);
}
