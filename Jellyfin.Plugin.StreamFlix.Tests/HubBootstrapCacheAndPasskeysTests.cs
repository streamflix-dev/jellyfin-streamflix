using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
using Microsoft.Extensions.Logging.Abstractions;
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

    [Fact]
    public async Task PasskeyLogin_ParallelSameIpBurst_CapsAtMaxFailures_LocksOutIpAndCredential_AndPreservesRejectedChallenges()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string clientIp = "203.0.113.41";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("alex");
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-1", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyTestConfig(origin, adultUser, storedCred);
        var ipLockKey = StreamFlixController.BuildPasskeyIpLockKey(clientIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;

        // Keep total attempts below CompletePasskeyLogin's 20-req/5m rate window so every 429 comes strictly from TryReserveLoginAttempt.
        const int burstSize = 16;
        var challenges = Enumerable.Range(0, burstSize)
            .Select(_ => StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId))
            .ToArray();
        var badRequests = challenges
            .Select(ch => BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch, origin, rpId, signCount: 2, tamperSignature: true))
            .ToArray();

        var evaluations = 0;
        using var startGate = new ManualResetEventSlim(false);
        using var sixInFlight = new CountdownEvent(6);
        using var releaseInFlight = new ManualResetEventSlim(false);
        Task<(int Index, int Status, string? Code, string? ErrorCode, string RetryHeader)>[]? tasks = null;

        try
        {
            tasks = Enumerable.Range(0, burstSize).Select(idx => Task.Factory.StartNew(async () =>
            {
                var ctrl = CreatePasskeyController(
                    cfg,
                    clientIp,
                    origin,
                    getUserById: id =>
                    {
                        if (id != adultUser.Id)
                        {
                            return null;
                        }

                        var n = Interlocked.Increment(ref evaluations);
                        if (n <= 6)
                        {
                            sixInFlight.Signal();
                        }

                        releaseInFlight.Wait(TimeSpan.FromSeconds(5));
                        return adultUser;
                    });
                startGate.Wait(TimeSpan.FromSeconds(5));
                var res = await ctrl.CompletePasskeyLogin(badRequests[idx]).ConfigureAwait(false);
                return (Index: idx, Status: GetActionStatusCode(res), Code: GetBodyProperty(res, "code"), ErrorCode: GetBodyProperty(res, "errorCode"), RetryHeader: ctrl.Response.Headers["Retry-After"].ToString());
            }, TaskCreationOptions.LongRunning).Unwrap()).ToArray();

            startGate.Set();
            Assert.True(sixInFlight.Wait(TimeSpan.FromSeconds(5)), "Expected 6 concurrent passkey attempts to enter verification.");

            // While all 6 allowed slots are still in-flight (zero failures recorded yet), a 7th probe must immediately get 429.
            var probeCtrl = CreatePasskeyController(cfg, clientIp, origin, getUserById: id => id == adultUser.Id ? adultUser : null);
            var probeChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var probeRes = await probeCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, storedCred.Id, probeChallenge, origin, rpId, signCount: 2, tamperSignature: true));
            Assert.Equal(429, GetActionStatusCode(probeRes));
            Assert.Equal("login_locked", GetBodyProperty(probeRes, "code"));
            Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, GetBodyProperty(probeRes, "errorCode"));
            Assert.False(string.IsNullOrWhiteSpace(probeCtrl.Response.Headers["Retry-After"].ToString()));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(probeChallenge.ChallengeId, "login", out _));

            releaseInFlight.Set();
            var outcomes = await Task.WhenAll(tasks);

            Assert.Equal(6, evaluations);
            Assert.Equal(6, outcomes.Count(o => o.Status == 401 && o.Code == "passkey_invalid"));
            var rejected = outcomes.Where(o => o.Status == 429).ToList();
            Assert.Equal(burstSize - 6, rejected.Count);
            Assert.All(rejected, o =>
            {
                Assert.Equal("login_locked", o.Code);
                Assert.Equal(StreamFlixErrorCodes.LoginRateLimited, o.ErrorCode);
                Assert.True(int.TryParse(o.RetryHeader, out var secs) && secs >= 1);
                // Rejected burst requests must never consume their pending WebAuthn challenges.
                Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(challenges[o.Index].ChallengeId, "login", out _));
            });

            Assert.True(StreamFlixSessionService.IsLoginLockedOut(ipLockKey, out var ipRetry));
            Assert.True(ipRetry > TimeSpan.Zero);
            Assert.True(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out var credRetry));
            Assert.True(credRetry > TimeSpan.Zero);

            // BeginPasskeyLogin from the locked IP must also return 429 without minting a challenge.
            var beginCtrl = CreatePasskeyController(cfg, clientIp, origin);
            var beginRes = await beginCtrl.BeginPasskeyLogin(new PasskeyLoginBeginRequest());
            Assert.Equal(429, GetActionStatusCode(beginRes));
            Assert.Equal("login_locked", GetBodyProperty(beginRes, "code"));
            Assert.False(string.IsNullOrWhiteSpace(beginCtrl.Response.Headers["Retry-After"].ToString()));
        }
        finally
        {
            startGate.Set();
            releaseInFlight.Set();
            if (tasks != null)
            {
                try
                {
                    await Task.WhenAll(tasks);
                }
                catch
                {
                }
            }

            StreamFlixSessionService.ResetLoginFailures(ipLockKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task PasskeyLogin_ParallelDistributedMultiIpBurst_LocksOutTargetCredentialAcrossDistinctIps()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("morgan");
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-dist", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyTestConfig(origin, adultUser, storedCred);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;

        const int burstSize = 16;
        var ips = Enumerable.Range(101, burstSize).Select(n => $"198.51.100.{n}").ToArray();
        var challenges = Enumerable.Range(0, burstSize)
            .Select(_ => StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId))
            .ToArray();
        var badRequests = challenges
            .Select(ch => BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch, origin, rpId, signCount: 2, tamperSignature: true))
            .ToArray();

        var evaluations = 0;
        using var startGate = new ManualResetEventSlim(false);
        using var sixInFlight = new CountdownEvent(6);
        using var releaseInFlight = new ManualResetEventSlim(false);
        Task<(int Index, int Status, string? Code)>[]? tasks = null;

        try
        {
            tasks = Enumerable.Range(0, burstSize).Select(idx => Task.Factory.StartNew(async () =>
            {
                var ctrl = CreatePasskeyController(
                    cfg,
                    ips[idx],
                    origin,
                    getUserById: id =>
                    {
                        if (id != adultUser.Id)
                        {
                            return null;
                        }

                        var n = Interlocked.Increment(ref evaluations);
                        if (n <= 6)
                        {
                            sixInFlight.Signal();
                        }

                        releaseInFlight.Wait(TimeSpan.FromSeconds(5));
                        return adultUser;
                    });
                startGate.Wait(TimeSpan.FromSeconds(5));
                var res = await ctrl.CompletePasskeyLogin(badRequests[idx]).ConfigureAwait(false);
                return (Index: idx, Status: GetActionStatusCode(res), Code: GetBodyProperty(res, "code"));
            }, TaskCreationOptions.LongRunning).Unwrap()).ToArray();

            startGate.Set();
            Assert.True(sixInFlight.Wait(TimeSpan.FromSeconds(5)));
            releaseInFlight.Set();

            var outcomes = await Task.WhenAll(tasks);

            Assert.Equal(6, evaluations);
            Assert.Equal(6, outcomes.Count(o => o.Status == 401 && o.Code == "passkey_invalid"));
            Assert.Equal(burstSize - 6, outcomes.Count(o => o.Status == 429 && o.Code == "login_locked"));
            Assert.True(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out var credRetry));
            Assert.True(credRetry > TimeSpan.Zero);

            // Individual IPs only incurred <= 1 failure each, so no single IP is locked,
            // yet a brand-new 17th IP targeting the locked credential must still receive 429.
            Assert.All(ips, ip => Assert.False(StreamFlixSessionService.IsLoginLockedOut(StreamFlixController.BuildPasskeyIpLockKey(ip), out _)));
            var freshIpCtrl = CreatePasskeyController(cfg, "198.51.100.199", origin, getUserById: id => id == adultUser.Id ? adultUser : null);
            var freshChallenge = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var freshRes = await freshIpCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, storedCred.Id, freshChallenge, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(429, GetActionStatusCode(freshRes));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(freshChallenge.ChallengeId, "login", out _));
        }
        finally
        {
            startGate.Set();
            releaseInFlight.Set();
            if (tasks != null)
            {
                try
                {
                    await Task.WhenAll(tasks);
                }
                catch
                {
                }
            }

            foreach (var ip in ips)
            {
                StreamFlixSessionService.ResetLoginFailures(StreamFlixController.BuildPasskeyIpLockKey(ip));
            }

            StreamFlixSessionService.ResetLoginFailures(StreamFlixController.BuildPasskeyIpLockKey("198.51.100.199"));
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task PasskeyLogin_SuccessClearsFailures_ExceptionReleasesSlot_AndEmptyCredentialStillLocksIp()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string successIp = "203.0.113.51";
        const string exceptionIp = "203.0.113.52";
        const string emptyCredIp = "203.0.113.53";

        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("jordan");
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-ok", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyTestConfig(origin, adultUser, storedCred);
        var successIpKey = StreamFlixController.BuildPasskeyIpLockKey(successIp);
        var exceptionIpKey = StreamFlixController.BuildPasskeyIpLockKey(exceptionIp);
        var emptyCredIpKey = StreamFlixController.BuildPasskeyIpLockKey(emptyCredIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;

        try
        {
            // 1. 5 failed attempts followed by 1 valid assertion succeeds, advances signCount, and resets failure counts.
            for (var i = 0; i < 5; i++)
            {
                var ctrl = CreatePasskeyController(cfg, successIp, origin, getUserById: id => id == adultUser.Id ? adultUser : null);
                var ch = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
                var res = await ctrl.CompletePasskeyLogin(BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch, origin, rpId, signCount: 2, tamperSignature: true));
                Assert.Equal(401, GetActionStatusCode(res));
            }

            Assert.False(StreamFlixSessionService.IsLoginLockedOut(successIpKey, out _));
            var okCtrl = CreatePasskeyController(cfg, successIp, origin, getUserById: id => id == adultUser.Id ? adultUser : null);
            var okCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var okRes = await okCtrl.CompletePasskeyLogin(BuildSignedAssertionRequest(ecdsa, storedCred.Id, okCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(200, GetActionStatusCode(okRes));
            Assert.Equal("True", GetBodyProperty(okRes, "verified"));
            Assert.Equal(2u, storedCred.SignCount);
            Assert.False(StreamFlixSessionService.IsLoginLockedOut(successIpKey, out _));
            Assert.False(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out _));

            // 2. An unexpected exception inside CompletePasskeyLogin must dispose the reservation without leaking slots or locking out.
            for (var i = 0; i < 6; i++)
            {
                var boomCtrl = CreatePasskeyController(cfg, exceptionIp, origin, getUserById: _ => throw new InvalidOperationException("simulated transient failure"));
                var ch = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
                await Assert.ThrowsAsync<InvalidOperationException>(() =>
                    boomCtrl.CompletePasskeyLogin(BuildSignedAssertionRequest(ecdsa, storedCred.Id, ch, origin, rpId, signCount: 3, tamperSignature: false)));
            }

            Assert.False(StreamFlixSessionService.IsLoginLockedOut(exceptionIpKey, out _));
            Assert.False(StreamFlixSessionService.IsLoginLockedOut(credLockKey, out _));
            var afterBoomCtrl = CreatePasskeyController(cfg, exceptionIp, origin, getUserById: id => id == adultUser.Id ? adultUser : null);
            var afterBoomCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var afterBoomRes = await afterBoomCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, storedCred.Id, afterBoomCh, origin, rpId, signCount: 3, tamperSignature: false));
            Assert.Equal(200, GetActionStatusCode(afterBoomRes));
            Assert.Equal(3u, storedCred.SignCount);

            // 3. Empty or oversized CredentialId produces null credLockKey yet still locks out ipLockKey after 6 failures.
            Assert.Null(StreamFlixController.BuildPasskeyCredentialLockKey(null));
            Assert.Null(StreamFlixController.BuildPasskeyCredentialLockKey("   "));
            Assert.Null(StreamFlixController.BuildPasskeyCredentialLockKey(new string('a', 1501)));
            for (var i = 0; i < 6; i++)
            {
                var ctrl = CreatePasskeyController(cfg, emptyCredIp, origin);
                var res = await ctrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest { ChallengeId = "missing", CredentialId = i % 2 == 0 ? string.Empty : new string('x', 1600) });
                Assert.Equal(401, GetActionStatusCode(res));
            }

            Assert.True(StreamFlixSessionService.IsLoginLockedOut(emptyCredIpKey, out _));
            var blockedCtrl = CreatePasskeyController(cfg, emptyCredIp, origin);
            var blockedRes = await blockedCtrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest { ChallengeId = "missing", CredentialId = string.Empty });
            Assert.Equal(429, GetActionStatusCode(blockedRes));

            // 4. Late-settling RecordSuccess on an already locked passkey key must preserve the active lockout.
            var lateIpKey = StreamFlixController.BuildPasskeyIpLockKey("203.0.113.59");
            try
            {
                using var heldAttempt = StreamFlixSessionService.TryReserveLoginAttempt(lateIpKey, null, out _);
                Assert.True(heldAttempt.Allowed);
                for (var i = 0; i < 6; i++)
                {
                    StreamFlixSessionService.RegisterLoginFailure(lateIpKey);
                }

                Assert.True(StreamFlixSessionService.IsLoginLockedOut(lateIpKey, out _));
                heldAttempt.RecordSuccess();
                Assert.True(StreamFlixSessionService.IsLoginLockedOut(lateIpKey, out var stillLocked));
                Assert.True(stillLocked > TimeSpan.Zero);
            }
            finally
            {
                StreamFlixSessionService.ResetLoginFailures(lateIpKey);
            }
        }
        finally
        {
            StreamFlixSessionService.ResetLoginFailures(successIpKey);
            StreamFlixSessionService.ResetLoginFailures(exceptionIpKey);
            StreamFlixSessionService.ResetLoginFailures(emptyCredIpKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task PasskeyEndpoints_EnforceKidsAndGuestIsolation_EndToEnd()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        var adultUser = CreateTestUser("owner", isAdmin: true);
        var kidsUser = CreateTestUser("kiddo");
        var guestUser = CreateTestUser("guest");
        var sharedUser = CreateTestUser("shared");

        var adultCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "adult-1", userId: adultUser.Id.ToString("N"));
        var kidsCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "kids-1", userId: kidsUser.Id.ToString("N"));
        var sharedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 1, profileId: "shared-adult", userId: sharedUser.Id.ToString("N"));

        var guestPass = new StreamFlixGuestPass
        {
            Id = "gp-iso-1",
            ProfileId = "guest-1",
            Label = "Weekend Guest",
            SecretNonce = "nonce123456",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(6).ToString("O"),
        };
        var guestProfile = new StreamFlixProfileConfig { Id = "guest-1", Name = "Guest", JellyfinUserId = guestUser.Id.ToString("N"), IsKids = false };
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
            SessionLifetimeDays = 7,
            SessionVersion = 1,
            EnablePasskeys = true,
            EnableGuestPasses = true,
            EnableGoogleSignIn = true,
            AllowStandardJellyfinLogin = true,
            PasskeyPublicOrigin = origin,
            ApprovedGoogleAccounts = new List<string> { "owner@example.com" },
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "adult-1", Name = "Owner", JellyfinUserId = adultUser.Id.ToString("N"), JellyfinUsername = "owner", IsKids = false },
                new() { Id = "kids-1", Name = "Kids", JellyfinUserId = kidsUser.Id.ToString("N"), JellyfinUsername = "kiddo", IsKids = true },
                guestProfile,
                new() { Id = "shared-adult", Name = "Shared Adult", JellyfinUserId = sharedUser.Id.ToString("N"), JellyfinUsername = "shared", IsKids = false },
                new() { Id = "shared-kids", Name = "Shared Kids", JellyfinUserId = sharedUser.Id.ToString("N"), JellyfinUsername = "shared", IsKids = true },
            },
            Passkeys = new List<StreamFlixPasskeyCredential> { adultCred, kidsCred, sharedCred },
            GuestPasses = new List<StreamFlixGuestPass> { guestPass },
        };

        var usersById = new Dictionary<Guid, User>
        {
            [adultUser.Id] = adultUser,
            [kidsUser.Id] = kidsUser,
            [guestUser.Id] = guestUser,
            [sharedUser.Id] = sharedUser,
        };
        User? LookupUser(Guid id) => usersById.TryGetValue(id, out var u) ? u : null;

        StreamFlixSessionService.IssueGuestPassSession(cfg, guestPass, guestProfile, out var guestSessionToken);
        StreamFlixSessionService.Issue(cfg, "owner@example.com", out var ownerGoogleToken);
        StreamFlixSessionService.IssueJellyfinSession(cfg, StreamFlixSessionService.AuthKindJellyfin, kidsUser.Id.ToString("N"), "kiddo", out var kidsSessionToken);

        var adultCredLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(adultCred.Id)!;
        var kidsCredLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(kidsCred.Id)!;
        var sharedCredLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(sharedCred.Id)!;

        try
        {
            // 1. Guest Pass session is blocked from every Passkey login and management endpoint without consuming challenges or adult lock slots.
            const string guestIp = "203.0.113.61";
            var guestLoginCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var guestRegCh = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "adult-1", adultUser.Id.ToString("N"));
            var guestCtrl = CreatePasskeyController(cfg, guestIp, origin, LookupUser, authUser: guestUser, sessionToken: guestSessionToken, deviceId: $"streamflix-guest-{guestPass.Id}-dev1");

            Assert.Equal(403, GetActionStatusCode(await guestCtrl.BeginPasskeyLogin(new PasskeyLoginBeginRequest())));
            var guestCompleteRes = await guestCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, adultCred.Id, guestLoginCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(403, GetActionStatusCode(guestCompleteRes));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(guestCompleteRes, "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(guestLoginCh.ChallengeId, "login", out _));
            Assert.False(StreamFlixSessionService.IsLoginLockedOut(adultCredLockKey, out _));

            Assert.Equal("guest_pass_restricted", GetBodyProperty(await guestCtrl.ListMyPasskeys("adult-1"), "code"));
            Assert.Equal("guest_pass_restricted", GetBodyProperty(await guestCtrl.BeginPasskeyRegistration(new PasskeyRegisterBeginRequest { ProfileId = "adult-1" }), "code"));
            Assert.Equal("guest_pass_restricted", GetBodyProperty(await guestCtrl.CompletePasskeyRegistration(new PasskeyRegisterCompleteRequest { ChallengeId = guestRegCh.ChallengeId }), "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(guestRegCh.ChallengeId, "register", out _));
            Assert.Equal("guest_pass_restricted", GetBodyProperty(await guestCtrl.RevokePasskey(new PasskeyRevokeRequest { CredentialId = adultCred.Id }), "code"));

            // 2. Kids active Jellyfin user (even paired with the Household Owner's Google session!) is blocked across all endpoints.
            const string kidsActiveIp = "203.0.113.62";
            var kidsLoginCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var kidsRegCh = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "adult-1", adultUser.Id.ToString("N"));
            var kidsActiveCtrl = CreatePasskeyController(cfg, kidsActiveIp, origin, LookupUser, authUser: kidsUser, sessionToken: ownerGoogleToken);

            var kidsBeginRes = await kidsActiveCtrl.BeginPasskeyLogin(new PasskeyLoginBeginRequest());
            Assert.Equal(403, GetActionStatusCode(kidsBeginRes));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(kidsBeginRes, "code"));

            var kidsCompleteRes = await kidsActiveCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, adultCred.Id, kidsLoginCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(403, GetActionStatusCode(kidsCompleteRes));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(kidsCompleteRes, "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(kidsLoginCh.ChallengeId, "login", out _));

            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsActiveCtrl.ListMyPasskeys("adult-1"), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsActiveCtrl.BeginPasskeyRegistration(new PasskeyRegisterBeginRequest { ProfileId = "adult-1" }), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsActiveCtrl.CompletePasskeyRegistration(new PasskeyRegisterCompleteRequest { ChallengeId = kidsRegCh.ChallengeId }), "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(kidsRegCh.ChallengeId, "register", out _));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsActiveCtrl.RevokePasskey(new PasskeyRevokeRequest { CredentialId = adultCred.Id }), "code"));

            // 3. Kids X-StreamFlix-Session WITHOUT X-Emby-Token (caller.JellyfinUser == null) is also strictly blocked everywhere.
            const string kidsSessionOnlyIp = "203.0.113.63";
            var kidsSessLoginCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var kidsSessRegCh = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "adult-1", adultUser.Id.ToString("N"));
            var kidsSessCtrl = CreatePasskeyController(cfg, kidsSessionOnlyIp, origin, LookupUser, authUser: null, sessionToken: kidsSessionToken);

            Assert.Equal(403, GetActionStatusCode(await kidsSessCtrl.BeginPasskeyLogin(new PasskeyLoginBeginRequest())));
            var kidsSessCompleteRes = await kidsSessCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, adultCred.Id, kidsSessLoginCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(403, GetActionStatusCode(kidsSessCompleteRes));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(kidsSessCompleteRes, "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(kidsSessLoginCh.ChallengeId, "login", out _));

            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsSessCtrl.ListMyPasskeys("kids-1"), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsSessCtrl.BeginPasskeyRegistration(new PasskeyRegisterBeginRequest { ProfileId = "kids-1" }), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsSessCtrl.CompletePasskeyRegistration(new PasskeyRegisterCompleteRequest { ChallengeId = kidsSessRegCh.ChallengeId }), "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(kidsSessRegCh.ChallengeId, "register", out _));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsSessCtrl.RevokePasskey(new PasskeyRevokeRequest { CredentialId = adultCred.Id }), "code"));

            // 4. Direct anonymous login with a credential belonging to a Kids profile OR a Jellyfin user shared with a Kids profile fails closed (401).
            const string anonIp = "203.0.113.64";
            var anonCtrl = CreatePasskeyController(cfg, anonIp, origin, LookupUser);
            var kidsCredCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var kidsCredRes = await anonCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, kidsCred.Id, kidsCredCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(401, GetActionStatusCode(kidsCredRes));
            Assert.Equal("passkey_invalid", GetBodyProperty(kidsCredRes, "code"));

            var sharedCredCh = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var sharedCredRes = await anonCtrl.CompletePasskeyLogin(
                BuildSignedAssertionRequest(ecdsa, sharedCred.Id, sharedCredCh, origin, rpId, signCount: 2, tamperSignature: false));
            Assert.Equal(401, GetActionStatusCode(sharedCredRes));
            Assert.Equal("passkey_invalid", GetBodyProperty(sharedCredRes, "code"));

            // 5. Session validation and passkey management also fail closed when an adult profile shares its Jellyfin user with a Kids profile.
            StreamFlixSessionService.IssuePasskeySession(cfg, isAdmin: false, sharedUser.Id.ToString("N"), "shared", "shared-adult", sharedCred.Id, out var sharedPkToken);
            Assert.Null(StreamFlixSessionService.Validate(cfg, sharedPkToken));

            var sharedCtrl = CreatePasskeyController(cfg, "203.0.113.65", origin, LookupUser, authUser: sharedUser, sessionToken: ownerGoogleToken);
            var sharedRegCh = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "shared-adult", sharedUser.Id.ToString("N"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await sharedCtrl.ListMyPasskeys("shared-adult"), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await sharedCtrl.BeginPasskeyRegistration(new PasskeyRegisterBeginRequest { ProfileId = "shared-adult" }), "code"));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await sharedCtrl.CompletePasskeyRegistration(new PasskeyRegisterCompleteRequest { ChallengeId = sharedRegCh.ChallengeId }), "code"));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(sharedRegCh.ChallengeId, "register", out _));
            Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await sharedCtrl.RevokePasskey(new PasskeyRevokeRequest { CredentialId = sharedCred.Id }), "code"));
        }
        finally
        {
            foreach (var ip in new[] { "203.0.113.61", "203.0.113.62", "203.0.113.63", "203.0.113.64", "203.0.113.65" })
            {
                StreamFlixSessionService.ResetLoginFailures(StreamFlixController.BuildPasskeyIpLockKey(ip));
            }

            StreamFlixSessionService.ResetLoginFailures(adultCredLockKey);
            StreamFlixSessionService.ResetLoginFailures(kidsCredLockKey);
            StreamFlixSessionService.ResetLoginFailures(sharedCredLockKey);
        }
    }

    [Fact]
    public async Task PasskeyRelay_LoginFlow_EndToEnd_OneTimeClaim_TokenHiddenFromBrowser_AndPollSecretSelfDestruct()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        const string appIp = "203.0.113.71";
        const string browserIp = "203.0.113.72";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var adultUser = CreateTestUser("relay-adult", isAdmin: false);
        var storedCred = CreateStoredEs256Credential(ecdsa, origin, rpId, signCount: 3, profileId: "adult-relay", userId: adultUser.Id.ToString("N"));
        var cfg = CreatePasskeyTestConfig(origin, adultUser, storedCred);
        var browserIpKey = StreamFlixController.BuildPasskeyIpLockKey(browserIp);
        var credLockKey = StreamFlixController.BuildPasskeyCredentialLockKey(storedCred.Id)!;
        var authRequests = new List<AuthenticationRequest>();
        User? Lookup(Guid id) => id == adultUser.Id ? adultUser : null;

        try
        {
            // 1. WebView initiates Passkey Login Relay with app device metadata and receives a verification code.
            var appCtrl = CreatePasskeyController(cfg, appIp, origin, Lookup, capturedAuthRequests: authRequests);
            var beginRes = await appCtrl.BeginPasskeyLoginRelay(new PasskeyRelayLoginBeginRequest
            {
                DeviceId = "jellyfin-android-pixel9",
                DeviceName = "Pixel 9",
                AppName = "Jellyfin Android",
                AppVersion = "2.6.0",
            });
            Assert.Equal(200, GetActionStatusCode(beginRes));
            var stateId = GetBodyProperty(beginRes, "stateId");
            var pollSecret = GetBodyProperty(beginRes, "pollSecret");
            var verificationCode = GetBodyProperty(beginRes, "verificationCode");
            Assert.False(string.IsNullOrWhiteSpace(stateId));
            Assert.False(string.IsNullOrWhiteSpace(pollSecret));
            Assert.Matches("^[A-Z2-9]{3}-[A-Z2-9]{3}$", verificationCode!);

            // 2. System browser opens Launch page with strict anti-framing headers, verification code, device identity, and zero tokens.
            var launchCtrl = CreatePasskeyController(cfg, browserIp, origin, Lookup);
            var launchHtml = launchCtrl.LaunchPasskeyRelayPage(stateId);
            Assert.Equal("DENY", launchCtrl.Response.Headers["X-Frame-Options"].ToString());
            Assert.Contains("frame-ancestors 'none'", launchCtrl.Response.Headers["Content-Security-Policy"].ToString(), StringComparison.Ordinal);
            Assert.Contains("Confirm &amp; Sign In", launchHtml.Content ?? string.Empty, StringComparison.Ordinal);
            Assert.Contains(verificationCode!, launchHtml.Content ?? string.Empty, StringComparison.Ordinal);
            Assert.Contains("Jellyfin Android", launchHtml.Content ?? string.Empty, StringComparison.Ordinal);
            Assert.Contains("Pixel 9", launchHtml.Content ?? string.Empty, StringComparison.Ordinal);
            Assert.DoesNotContain(pollSecret!, launchHtml.Content ?? string.Empty, StringComparison.Ordinal);

            // 3. Pending poll returns "pending"; wrong secret returns "invalid" with empty kind (no oracle) without consuming relay.
            Assert.Equal("pending", GetBodyProperty(await appCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId!, PollSecret = pollSecret! }), "status"));
            var badPoll = await appCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId!, PollSecret = new string('z', 40) });
            Assert.Equal("invalid", GetBodyProperty(badPoll, "status"));
            Assert.Equal(string.Empty, GetBodyProperty(badPoll, "kind"));

            // 4. System browser must explicitly confirm (confirmed: true) on BOTH Login/Challenge and Login/Complete, and bind the challenge.
            var browserCtrl = CreatePasskeyController(cfg, browserIp, origin, Lookup, capturedAuthRequests: authRequests);
            Assert.Equal(400, GetActionStatusCode(await browserCtrl.BeginPasskeyLoginRelayChallenge(new PasskeyRelayConfirmRequest { StateId = stateId!, Confirmed = false })));

            var pkBegin = await browserCtrl.BeginPasskeyLoginRelayChallenge(new PasskeyRelayConfirmRequest { StateId = stateId!, Confirmed = true });
            Assert.Equal(200, GetActionStatusCode(pkBegin));
            var challengeId = GetBodyProperty(pkBegin, "challengeId")!;
            var pkObj = (pkBegin.Result as ObjectResult)!.Value!;
            var pubKey = pkObj.GetType().GetProperty("publicKey")!.GetValue(pkObj)!;
            var challengeB64 = (string)pubKey.GetType().GetProperty("challenge")!.GetValue(pubKey)!;

            var clientData = BuildClientDataJson("webauthn.get", challengeB64, origin);
            var authData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: 4);
            var sig = SignEs256Assertion(ecdsa, authData, clientData);

            // Unconfirmed CompletePasskeyLogin is rejected without consuming the bound challenge.
            var unconfirmedComplete = await browserCtrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest
            {
                ChallengeId = challengeId,
                CredentialId = storedCred.Id,
                ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(clientData),
                AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(authData),
                Signature = StreamFlixWebAuthnService.Base64UrlEncode(sig),
                RelayStateId = stateId,
                Confirmed = false,
            });
            Assert.Equal(400, GetActionStatusCode(unconfirmedComplete));

            // Foreign unbound login challenge is rejected BEFORE being consumed.
            var foreignLoginChal = StreamFlixWebAuthnService.CreateChallenge("login", origin, rpId);
            var foreignLoginRes = await browserCtrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest
            {
                ChallengeId = foreignLoginChal.ChallengeId,
                CredentialId = storedCred.Id,
                ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(BuildClientDataJson("webauthn.get", foreignLoginChal.ChallengeBase64Url, origin)),
                AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(authData),
                Signature = StreamFlixWebAuthnService.Base64UrlEncode(sig),
                RelayStateId = stateId,
                Confirmed = true,
            });
            Assert.Equal(401, GetActionStatusCode(foreignLoginRes));
            Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(foreignLoginChal.ChallengeId, "login", out _));

            // Confirmed completion verifies assertion & updates signCount WITHOUT minting any Jellyfin token yet!
            var completeRes = await browserCtrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest
            {
                ChallengeId = challengeId,
                CredentialId = storedCred.Id,
                ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(clientData),
                AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(authData),
                Signature = StreamFlixWebAuthnService.Base64UrlEncode(sig),
                RelayStateId = stateId,
                Confirmed = true,
            });
            Assert.Equal(200, GetActionStatusCode(completeRes));
            Assert.Equal("True", GetBodyProperty(completeRes, "verified"));
            Assert.Equal("True", GetBodyProperty(completeRes, "relayCompleted"));
            Assert.Null(GetBodyProperty(completeRes, "sessionToken"));
            Assert.Null(GetBodyProperty(completeRes, "jellyfinAccessToken"));
            Assert.Empty(authRequests);
            Assert.Equal(4u, storedCred.SignCount);

            // 5. Initiating WebView claims the completed session exactly once via (stateId, pollSecret),
            // minting Jellyfin auth with the initiating WebView's device metadata and RemoteEndPoint.
            var claimedRes = await appCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId!, PollSecret = pollSecret! });
            Assert.Equal(200, GetActionStatusCode(claimedRes));
            Assert.Equal("complete", GetBodyProperty(claimedRes, "status"));
            Assert.Equal("login", GetBodyProperty(claimedRes, "kind"));
            Assert.Equal("True", GetBodyProperty(claimedRes, "verified"));
            var claimedSessionTok = GetBodyProperty(claimedRes, "sessionToken");
            Assert.False(string.IsNullOrWhiteSpace(claimedSessionTok));
            Assert.NotNull(StreamFlixSessionService.Validate(cfg, claimedSessionTok));
            Assert.Equal("jf-tok-test", GetBodyProperty(claimedRes, "jellyfinAccessToken"));
            var mintedReq = Assert.Single(authRequests);
            Assert.Equal("jellyfin-android-pixel9", mintedReq.DeviceId);
            Assert.Equal("Pixel 9", mintedReq.DeviceName);
            Assert.Equal("Jellyfin Android", mintedReq.App);
            Assert.Equal("2.6.0", mintedReq.AppVersion);
            Assert.Equal(appIp, mintedReq.RemoteEndPoint);

            // Second poll returns "expired" (strictly single-use claim).
            var replayPoll = await appCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId!, PollSecret = pollSecret! });
            Assert.Equal("expired", GetBodyProperty(replayPoll, "status"));

            // 6. 5 invalid pollSecret attempts self-destruct the pending relay with zero kind oracle.
            var (victimState, victimSecret, _) = StreamFlixWebAuthnService.CreateLoginRelay(origin, rpId);
            for (var i = 0; i < StreamFlixWebAuthnService.MaxInvalidRelayPollAttempts; i++)
            {
                var inv = StreamFlixWebAuthnService.PollOrClaimRelay(victimState, new string('w', 40));
                Assert.Equal("invalid", inv.Status);
                Assert.Equal(string.Empty, inv.Kind);
            }

            Assert.Equal("expired", StreamFlixWebAuthnService.PollOrClaimRelay(victimState, victimSecret).Status);

            // 7. Per-kind relay quotas: flooding login relays beyond MaxPendingLoginRelays NEVER evicts an active registration relay.
            var (protectedRegState, protectedRegSecret) = StreamFlixWebAuthnService.CreateRegisterRelay(
                origin, rpId, "adult-relay", "Adult", adultUser.Id.ToString("N"), "relay-adult", "Protected Key");
            for (var i = 0; i < StreamFlixWebAuthnService.MaxPendingLoginRelays + 20; i++)
            {
                _ = StreamFlixWebAuthnService.CreateLoginRelay(origin, rpId);
            }

            Assert.Equal("pending", StreamFlixWebAuthnService.PollOrClaimRelay(protectedRegState, protectedRegSecret).Status);

            // 8. If user is disabled (or Passkeys disabled) before PollPasskeyRelay claims a completed login handoff,
            // Poll fails closed (401) WITHOUT ever minting a Jellyfin token.
            var begin2 = await appCtrl.BeginPasskeyLoginRelay(new PasskeyRelayLoginBeginRequest());
            var state2 = GetBodyProperty(begin2, "stateId")!;
            var secret2 = GetBodyProperty(begin2, "pollSecret")!;
            var ch2Res = await browserCtrl.BeginPasskeyLoginRelayChallenge(new PasskeyRelayConfirmRequest { StateId = state2, Confirmed = true });
            var ch2Id = GetBodyProperty(ch2Res, "challengeId")!;
            var ch2Obj = (ch2Res.Result as ObjectResult)!.Value!;
            var ch2B64 = (string)ch2Obj.GetType().GetProperty("publicKey")!.GetValue(ch2Obj)!.GetType().GetProperty("challenge")!.GetValue(ch2Obj.GetType().GetProperty("publicKey")!.GetValue(ch2Obj)!)!;
            var comp2 = await browserCtrl.CompletePasskeyLogin(new PasskeyLoginCompleteRequest
            {
                ChallengeId = ch2Id,
                CredentialId = storedCred.Id,
                ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(BuildClientDataJson("webauthn.get", ch2B64, origin)),
                AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(BuildAssertionAuthData(rpId, 0x01 | 0x04, 5)),
                Signature = StreamFlixWebAuthnService.Base64UrlEncode(SignEs256Assertion(ecdsa, BuildAssertionAuthData(rpId, 0x01 | 0x04, 5), BuildClientDataJson("webauthn.get", ch2B64, origin))),
                RelayStateId = state2,
                Confirmed = true,
            });
            Assert.Equal(200, GetActionStatusCode(comp2));
            SetUserPermission(adultUser, "IsDisabled", true);
            var disabledPoll = await appCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = state2, PollSecret = secret2 });
            Assert.Equal(401, GetActionStatusCode(disabledPoll));
            Assert.Equal("passkey_invalid", GetBodyProperty(disabledPoll, "code"));
            Assert.Single(authRequests); // Still only the 1 valid claim from step 5 — zero orphaned tokens!
        }
        finally
        {
            StreamFlixSessionService.ResetLoginFailures(browserIpKey);
            StreamFlixSessionService.ResetLoginFailures(credLockKey);
        }
    }

    [Fact]
    public async Task PasskeyRelay_RegistrationFlow_RequiresExplicitConfirmation_ChallengeBinding_AndKidsGuestIsolation()
    {
        const string origin = "https://cinema.example.com";
        const string rpId = "cinema.example.com";
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        var adultUser = CreateTestUser("reg-owner", isAdmin: true);
        var kidsUser = CreateTestUser("reg-kids");
        var guestUser = CreateTestUser("reg-guest");
        var guestPass = new StreamFlixGuestPass
        {
            Id = "gp-reg-1",
            ProfileId = "guest-1",
            Label = "Guest",
            SecretNonce = "nonce-reg-123",
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(4).ToString("O"),
        };
        var guestProfile = new StreamFlixProfileConfig { Id = "guest-1", Name = "Guest", JellyfinUserId = guestUser.Id.ToString("N"), IsKids = false };
        var cfg = new PluginConfiguration
        {
            SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
            SessionLifetimeDays = 7,
            SessionVersion = 1,
            EnablePasskeys = true,
            EnableGuestPasses = true,
            EnableGoogleSignIn = true,
            AllowStandardJellyfinLogin = true,
            PasskeyPublicOrigin = origin,
            ApprovedGoogleAccounts = new List<string> { "owner@example.com" },
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "adult-reg", Name = "Alex", JellyfinUserId = adultUser.Id.ToString("N"), JellyfinUsername = "reg-owner", PinCode = StreamFlixSessionService.HashPin("2468"), IsKids = false },
                new() { Id = "kids-reg", Name = "Kids", JellyfinUserId = kidsUser.Id.ToString("N"), JellyfinUsername = "reg-kids", IsKids = true },
                guestProfile,
            },
            Passkeys = new List<StreamFlixPasskeyCredential>(),
            GuestPasses = new List<StreamFlixGuestPass> { guestPass },
        };

        var users = new Dictionary<Guid, User>
        {
            [adultUser.Id] = adultUser,
            [kidsUser.Id] = kidsUser,
            [guestUser.Id] = guestUser,
        };
        User? Lookup(Guid id) => users.TryGetValue(id, out var u) ? u : null;

        StreamFlixSessionService.Issue(cfg, "owner@example.com", out var ownerToken);
        StreamFlixSessionService.IssueGuestPassSession(cfg, guestPass, guestProfile, out var guestToken);

        // 1. Kids & Guest Pass callers are blocked from login and registration relays.
        var guestCtrl = CreatePasskeyController(cfg, "203.0.113.81", origin, Lookup, authUser: guestUser, sessionToken: guestToken, deviceId: $"streamflix-guest-{guestPass.Id}-1");
        Assert.Equal(403, GetActionStatusCode(await guestCtrl.BeginPasskeyLoginRelay(new PasskeyRelayLoginBeginRequest())));
        Assert.Equal("guest_pass_restricted", GetBodyProperty(await guestCtrl.BeginPasskeyRegistrationRelay(new PasskeyRegisterBeginRequest { ProfileId = "adult-reg" }), "code"));

        var kidsCtrl = CreatePasskeyController(cfg, "203.0.113.82", origin, Lookup, authUser: kidsUser, sessionToken: ownerToken);
        Assert.Equal(403, GetActionStatusCode(await kidsCtrl.BeginPasskeyLoginRelay(new PasskeyRelayLoginBeginRequest())));
        Assert.Equal("passkey_kids_forbidden", GetBodyProperty(await kidsCtrl.BeginPasskeyRegistrationRelay(new PasskeyRegisterBeginRequest { ProfileId = "kids-reg" }), "code"));

        // 2. Adult profile with PIN must supply valid PIN before starting registration relay.
        var adultAppCtrl = CreatePasskeyController(cfg, "203.0.113.83", origin, Lookup, authUser: adultUser, sessionToken: ownerToken);
        Assert.Equal("pin_required", GetBodyProperty(await adultAppCtrl.BeginPasskeyRegistrationRelay(new PasskeyRegisterBeginRequest { ProfileId = "adult-reg", Label = "iPhone 16" }), "code"));

        var regBeginRes = await adultAppCtrl.BeginPasskeyRegistrationRelay(new PasskeyRegisterBeginRequest
        {
            ProfileId = "adult-reg",
            Label = "iPhone 16",
            CurrentPin = "2468",
        });
        Assert.Equal(200, GetActionStatusCode(regBeginRes));
        var stateId = GetBodyProperty(regBeginRes, "stateId")!;
        var pollSecret = GetBodyProperty(regBeginRes, "pollSecret")!;

        // 3. System browser Launch page renders explicit confirmation UI with profile name, label, and RP ID.
        var browserCtrl = CreatePasskeyController(cfg, "203.0.113.84", origin, Lookup);
        var launchPage = browserCtrl.LaunchPasskeyRelayPage(stateId);
        Assert.Contains("Confirm New Passkey", launchPage.Content ?? string.Empty, StringComparison.Ordinal);
        Assert.Contains("Alex", launchPage.Content ?? string.Empty, StringComparison.Ordinal);
        Assert.Contains("iPhone 16", launchPage.Content ?? string.Empty, StringComparison.Ordinal);
        Assert.Contains(rpId, launchPage.Content ?? string.Empty, StringComparison.Ordinal);
        Assert.Contains("Confirm &amp; Save Passkey", launchPage.Content ?? string.Empty, StringComparison.Ordinal);

        // 4. Explicit confirmation (confirmed: true) is strictly required on BOTH Challenge and Complete endpoints.
        var unconfirmedChal = await browserCtrl.BeginPasskeyRegistrationRelayChallenge(new PasskeyRelayConfirmRequest { StateId = stateId, Confirmed = false });
        Assert.Equal(400, GetActionStatusCode(unconfirmedChal));

        var chalRes = await browserCtrl.BeginPasskeyRegistrationRelayChallenge(new PasskeyRelayConfirmRequest { StateId = stateId, Confirmed = true });
        Assert.Equal(200, GetActionStatusCode(chalRes));
        var challengeId = GetBodyProperty(chalRes, "challengeId")!;
        var chalVal = (chalRes.Result as ObjectResult)!.Value!;
        var pubKey = chalVal.GetType().GetProperty("publicKey")!.GetValue(chalVal)!;
        var chalB64 = (string)pubKey.GetType().GetProperty("challenge")!.GetValue(pubKey)!;

        var credId = RandomNumberGenerator.GetBytes(24);
        var cdJson = BuildClientDataJson("webauthn.create", chalB64, origin);
        var attObj = EncodeAttestationObject(BuildRegistrationAuthData(rpId, 0x01 | 0x04 | 0x40, 0, credId, EncodeCoseEs256Key(ecdsa)));

        var unconfirmedComplete = await browserCtrl.CompletePasskeyRegistrationRelay(new PasskeyRelayRegisterCompleteRequest
        {
            StateId = stateId,
            ChallengeId = challengeId,
            ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(cdJson),
            AttestationObject = StreamFlixWebAuthnService.Base64UrlEncode(attObj),
            Confirmed = false,
        });
        Assert.Equal(400, GetActionStatusCode(unconfirmedComplete));
        Assert.Empty(cfg.Passkeys);

        // Cross-relay unbound challenge is rejected with 403 BEFORE consuming that unrelated challenge.
        var foreignChal = StreamFlixWebAuthnService.CreateChallenge("register", origin, rpId, "adult-reg", adultUser.Id.ToString("N"));
        var foreignCd = BuildClientDataJson("webauthn.create", foreignChal.ChallengeBase64Url, origin);
        var foreignComplete = await browserCtrl.CompletePasskeyRegistrationRelay(new PasskeyRelayRegisterCompleteRequest
        {
            StateId = stateId,
            ChallengeId = foreignChal.ChallengeId,
            ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(foreignCd),
            AttestationObject = StreamFlixWebAuthnService.Base64UrlEncode(attObj),
            Confirmed = true,
        });
        Assert.Equal(403, GetActionStatusCode(foreignComplete));
        Assert.True(StreamFlixWebAuthnService.TryConsumeChallenge(foreignChal.ChallengeId, "register", out _));
        Assert.Empty(cfg.Passkeys);

        // 5. Confirmed registration succeeds, stores the credential, and WebView claims completion once via Poll.
        var completeRes = await browserCtrl.CompletePasskeyRegistrationRelay(new PasskeyRelayRegisterCompleteRequest
        {
            StateId = stateId,
            ChallengeId = challengeId,
            ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(cdJson),
            AttestationObject = StreamFlixWebAuthnService.Base64UrlEncode(attObj),
            Confirmed = true,
        });
        Assert.Equal(200, GetActionStatusCode(completeRes));
        Assert.Equal("True", GetBodyProperty(completeRes, "relayCompleted"));
        Assert.Single(cfg.Passkeys);
        Assert.Equal("iPhone 16", cfg.Passkeys[0].Label);

        // Late Cancel must NEVER overwrite an already-completed relay.
        Assert.Equal("False", GetBodyProperty(browserCtrl.CancelPasskeyRelay(new PasskeyRelayCancelRequest { StateId = stateId }), "cancelled"));

        var pollDone = await adultAppCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret });
        Assert.Equal("complete", GetBodyProperty(pollDone, "status"));
        Assert.Equal("register", GetBodyProperty(pollDone, "kind"));
        Assert.Equal("adult-reg", GetBodyProperty(pollDone, "profileId"));
        Assert.Equal("expired", GetBodyProperty(await adultAppCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = stateId, PollSecret = pollSecret }), "status"));

        // 6. Cancel on a pending registration relay surfaces an error to the polling app and invalidates its challenge.
        var cancelBegin = await adultAppCtrl.BeginPasskeyRegistrationRelay(new PasskeyRegisterBeginRequest { ProfileId = "adult-reg", Label = "Temp Key", CurrentPin = "2468" });
        var cancelState = GetBodyProperty(cancelBegin, "stateId")!;
        var cancelSecret = GetBodyProperty(cancelBegin, "pollSecret")!;
        var cancelChalRes = await browserCtrl.BeginPasskeyRegistrationRelayChallenge(new PasskeyRelayConfirmRequest { StateId = cancelState, Confirmed = true });
        var cancelChalId = GetBodyProperty(cancelChalRes, "challengeId")!;
        Assert.Equal("True", GetBodyProperty(browserCtrl.CancelPasskeyRelay(new PasskeyRelayCancelRequest { StateId = cancelState }), "cancelled"));
        Assert.False(StreamFlixWebAuthnService.TryConsumeChallenge(cancelChalId, "register", out _));
        Assert.Equal("error", GetBodyProperty(await adultAppCtrl.PollPasskeyRelay(new PasskeyRelayPollRequest { StateId = cancelState, PollSecret = cancelSecret }), "status"));
    }

    // ------------------------------------------------------------------
    // Test helpers (RFC 8949 CBOR, WebAuthn payload & controller builders)
    // ------------------------------------------------------------------
    private static User CreateTestUser(string username, bool isAdmin = false)
    {
        var user = new User(username, "default", "default");
        if (isAdmin)
        {
            SetUserPermission(user, "IsAdministrator", true);
        }

        return user;
    }

    private static void SetUserPermission(User user, string kindName, bool value)
    {
        var permsProp = typeof(User).GetProperty("Permissions")!;
        var permType = permsProp.PropertyType.GetGenericArguments()[0];
        var kindType = permType.GetConstructors()[0].GetParameters()[0].ParameterType;
        var perms = permsProp.GetValue(user)!;
        perms.GetType().GetMethod("Add")!.Invoke(perms, new[] { Activator.CreateInstance(permType, Enum.Parse(kindType, kindName), value) });
    }

    private static PluginConfiguration CreatePasskeyTestConfig(string origin, User user, StreamFlixPasskeyCredential credential) => new()
    {
        SessionSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),
        SessionLifetimeDays = 7,
        SessionVersion = 1,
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

    private static StreamFlixController CreatePasskeyController(
        PluginConfiguration config,
        string remoteIp,
        string origin,
        Func<Guid, User?>? getUserById = null,
        User? authUser = null,
        string? sessionToken = null,
        string? deviceId = null,
        List<AuthenticationRequest>? capturedAuthRequests = null)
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

                return Task.FromResult(new AuthenticationResult { AccessToken = "jf-tok-test" });
            }

            return null;
        };

        var appHost = DispatchProxy.Create<IServerApplicationHost, StreamFlixCoreTests.FakeLibraryManagerProxy>();
        ((StreamFlixCoreTests.FakeLibraryManagerProxy)(object)appHost).Handler = (m, _) => m.Name switch
        {
            "get_SystemId" => "srv-test",
            "get_FriendlyName" => "Test Server",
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
                    DeviceId = deviceId ?? (authUser != null ? "streamflix-test-dev" : null),
                });
            }

            return null;
        };

        var uri = new Uri(origin);
        var ctx = new DefaultHttpContext();
        ctx.Connection.RemoteIpAddress = IPAddress.Parse(remoteIp);
        ctx.Request.Scheme = uri.Scheme;
        ctx.Request.Host = uri.IsDefaultPort ? new HostString(uri.Host) : new HostString(uri.Host, uri.Port);
        ctx.Request.Headers["Origin"] = origin;
        if (!string.IsNullOrEmpty(sessionToken))
        {
            ctx.Request.Headers[StreamFlixSessionService.HeaderName] = sessionToken;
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
            ControllerContext = new ControllerContext { HttpContext = ctx },
        };
        controller.SetConfigForTests(config);
        return controller;
    }

    private static PasskeyLoginCompleteRequest BuildSignedAssertionRequest(
        ECDsa ecdsa,
        string credentialId,
        StreamFlixWebAuthnService.PendingChallenge challenge,
        string origin,
        string rpId,
        uint signCount,
        bool tamperSignature)
    {
        var clientData = BuildClientDataJson("webauthn.get", challenge.ChallengeBase64Url, origin);
        var authData = BuildAssertionAuthData(rpId, flags: 0x01 | 0x04, signCount: signCount);
        var signature = SignEs256Assertion(ecdsa, authData, clientData);
        if (tamperSignature)
        {
            signature[signature.Length - 1] ^= 0xFF;
        }

        return new PasskeyLoginCompleteRequest
        {
            ChallengeId = challenge.ChallengeId,
            CredentialId = credentialId,
            ClientDataJson = StreamFlixWebAuthnService.Base64UrlEncode(clientData),
            AuthenticatorData = StreamFlixWebAuthnService.Base64UrlEncode(authData),
            Signature = StreamFlixWebAuthnService.Base64UrlEncode(signature),
        };
    }

    private static int GetActionStatusCode(ActionResult<object> actionResult)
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

    private static StreamFlixPasskeyCredential CreateStoredEs256Credential(
        ECDsa ecdsa,
        string origin,
        string rpId,
        uint signCount,
        string profileId = "prof-1",
        string userId = "u1")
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
