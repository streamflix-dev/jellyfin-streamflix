using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Jellyfin.Data;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;


public partial class StreamFlixCoreTests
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
        // Reject untrusted / injected / unknown synthetic strings and fall back strictly to canonical GitHub docs base URL
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl,
            StreamFlixErrorCodes.GetDocsUrl("https://evil.example/#payload"));
        Assert.Equal(
            StreamFlixErrorCodes.GitHubErrorDocsBaseUrl,
            StreamFlixErrorCodes.GetDocsUrl("SF-FAKE-999"));
        Assert.Equal("/jellyfin", StreamFlixStartupFilter.ResolveSubpathPrefix(null, "/jellyfin/StreamFlix/BootGuard", null));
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

    private sealed class FakeSessionInfo109
    {
        public string Id { get; init; } = "s109";
    }

    private sealed class FakeSessionInfoDto1010
    {
        public string Id { get; init; } = "s1010";
    }

    private sealed class FakeAuthResult109
    {
        public FakeSessionInfo109? SessionInfo { get; init; }
    }

    private sealed class FakeAuthResult1010
    {
        public FakeSessionInfoDto1010? SessionInfo { get; init; }
    }

    private sealed class FakeAuthResultPrivateGetter
    {
        public FakeSessionInfo109? SessionInfo { private get; set; }
    }

    private sealed class FakeUser
    {
        public bool Allow { get; init; }
    }

    private class FakeBaseItem109
    {
        public virtual bool IsVisible(FakeUser user) => false;
    }

    private sealed class FakeDerivedItem109 : FakeBaseItem109
    {
        public override bool IsVisible(FakeUser user) => user.Allow;
    }

    private class FakeBaseItem1010
    {
        public bool? LastSkipAllowedTagsCheck { get; protected set; }

        public virtual bool IsVisible(FakeUser user, bool skipAllowedTagsCheck = false)
        {
            LastSkipAllowedTagsCheck = skipAllowedTagsCheck;
            return false;
        }
    }

    private sealed class FakeDerivedItem1010 : FakeBaseItem1010
    {
        public override bool IsVisible(FakeUser user, bool skipAllowedTagsCheck = false)
        {
            LastSkipAllowedTagsCheck = skipAllowedTagsCheck;
            return user.Allow && !skipAllowedTagsCheck;
        }
    }

    [Fact]
    public void GetAuthenticationSessionInfoCompat_AndReflectionGetter_HandleCrossVersionTypes()
    {
        Assert.Null(JellyfinCompat.GetAuthenticationSessionInfoCompat(null));

        var liveSession = new MediaBrowser.Model.Dto.SessionInfoDto { Id = "live-sess-1" };
        var liveAuth = new MediaBrowser.Controller.Authentication.AuthenticationResult { SessionInfo = liveSession };
        Assert.Same(liveSession, JellyfinCompat.GetAuthenticationSessionInfoCompat(liveAuth));

        var liveGetter = JellyfinCompat.BuildAuthenticationSessionInfoGetter(typeof(MediaBrowser.Controller.Authentication.AuthenticationResult));
        Assert.NotNull(liveGetter);
        Assert.Same(liveSession, liveGetter!(liveAuth));

        var getter109 = JellyfinCompat.BuildAuthenticationSessionInfoGetter(typeof(FakeAuthResult109));
        var session109 = new FakeSessionInfo109();
        Assert.NotNull(getter109);
        Assert.Same(session109, getter109!(new FakeAuthResult109 { SessionInfo = session109 }));
        Assert.Null(getter109(new FakeAuthResult109 { SessionInfo = null }));

        var getter1010 = JellyfinCompat.BuildAuthenticationSessionInfoGetter(typeof(FakeAuthResult1010));
        var session1010 = new FakeSessionInfoDto1010();
        Assert.NotNull(getter1010);
        Assert.Same(session1010, getter1010!(new FakeAuthResult1010 { SessionInfo = session1010 }));

        Assert.Null(JellyfinCompat.BuildAuthenticationSessionInfoGetter(typeof(object)));
        Assert.Null(JellyfinCompat.BuildAuthenticationSessionInfoGetter(typeof(FakeAuthResultPrivateGetter)));
    }

    [Fact]
    public void IsItemVisibleCompat_AndReflectionInvoker_DispatchVirtuallyAcross109And1010()
    {
        Assert.False(JellyfinCompat.IsItemVisibleCompat(null, null));
        Assert.False(JellyfinCompat.IsItemVisibleCompat(new MediaBrowser.Controller.Entities.Movies.Movie(), null));

        // 10.9 1-argument virtual dispatch
        var invoker109 = JellyfinCompat.BuildIsVisibleInvoker(typeof(FakeBaseItem109), typeof(FakeUser));
        var derived109 = new FakeDerivedItem109();
        Assert.True(invoker109(derived109, new FakeUser { Allow = true }));
        Assert.False(invoker109(derived109, new FakeUser { Allow = false }));

        // 10.10+ 2-argument virtual dispatch must pass skipAllowedTagsCheck: false
        var invoker1010 = JellyfinCompat.BuildIsVisibleInvoker(typeof(FakeBaseItem1010), typeof(FakeUser));
        var derived1010 = new FakeDerivedItem1010();
        Assert.True(invoker1010(derived1010, new FakeUser { Allow = true }));
        Assert.Equal(false, derived1010.LastSkipAllowedTagsCheck);
        Assert.False(invoker1010(derived1010, new FakeUser { Allow = false }));
        Assert.Equal(false, derived1010.LastSkipAllowedTagsCheck);

        // Missing signature fails closed
        var missingInvoker = JellyfinCompat.BuildIsVisibleInvoker(typeof(object), typeof(FakeUser));
        Assert.False(missingInvoker(new object(), new FakeUser { Allow = true }));
    }

    [Fact]
    public void Jf109CrossVersionAbi_SourceGuardPreventsDirect1010BreakingMemberCalls()
    {
        var repoRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
        var pluginRoot = Path.Combine(repoRoot, "Jellyfin.Plugin.StreamFlix");
        Assert.True(Directory.Exists(pluginRoot), $"Plugin dir not found: {pluginRoot}");

        // Blank string/char literals and comments (string-aware, so "/* ===" or URLs never open a comment),
        // then drop jf1011/jf12-only branches, which never compile into jf109 IL.
        var literalsAndComments = new Regex(@"@""(?:""""|[^""])*""|""(?:\\.|[^""\\\n])*""|'(?:\\.|[^'\\\n])+'|//[^\n]*|/\*[\s\S]*?\*/");
        var modernOnlyBranch = new Regex(@"^[ \t]*#if JF1011 \|\| JF12\b[\s\S]*?^[ \t]*#(?:else|endif)\b", RegexOptions.Multiline);
        var saveUserDataCompatBody = new Regex(@"\bSaveUserDataCompat\s*\([^)]*\)\s*\{[^{}]*\}");
        var guards = new (Regex Pattern, string Message)[]
        {
            (new Regex(@"\.IsVisible\s*\("), "direct .IsVisible(...) call (use JellyfinCompat.IsItemVisibleCompat)"),
            (new Regex(@"(?<!StreamFlixSessionService)\??\.SessionInfo\b"), "direct .SessionInfo property access (use JellyfinCompat.GetAuthenticationSessionInfoCompat)"),
            (new Regex(@"\.(?:SaveUserData|GetUserData)\s*\([^,)]*\.Id\b"), "legacy Guid-based SaveUserData/GetUserData overload (pass the User entity)"),
            (new Regex(@"(?<!SpecInput)\b(?:stream|ms|vs)\.(?:VideoRange|VideoRangeType|AudioSpatialFormat)\b"), "direct MediaStream enum/string property access across 10.9/10.10 (use JellyfinCompat cached reflection)"),
        };
        var directSaveUserData = new Regex(@"\.SaveUserData\s*\(");

        var compatBodiesFound = 0;
        var violations = new List<string>();
        foreach (var file in Directory.GetFiles(pluginRoot, "*.cs", SearchOption.AllDirectories))
        {
            var rel = Path.GetRelativePath(pluginRoot, file).Replace('\\', '/');
            if (rel.StartsWith("obj/", StringComparison.OrdinalIgnoreCase)
                || rel.StartsWith("bin/", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var src = literalsAndComments.Replace(File.ReadAllText(file), m => m.Value[0] is '"' or '@' or '\'' ? "\"\"" : " ");
            src = modernOnlyBranch.Replace(src, string.Empty);
            violations.AddRange(guards.Where(g => g.Pattern.IsMatch(src)).Select(g => $"{rel}: {g.Message}"));

            // Only SaveUserDataCompat itself may call IUserDataManager.SaveUserData directly.
            src = saveUserDataCompatBody.Replace(src, _ => { compatBodiesFound++; return string.Empty; });
            if (directSaveUserData.IsMatch(src))
            {
                violations.Add($"{rel}: direct .SaveUserData(...) call (use JellyfinCompat.SaveUserDataCompat)");
            }
        }

        Assert.Equal(1, compatBodiesFound);
        Assert.True(violations.Count == 0, "Jellyfin 10.9/10.10 ABI source-guard violations:\n" + string.Join("\n", violations));
    }

    [Fact]
    public void ParseCompactMediaSpecs_DetectsResolutionHdrAudioTiersAndIgnoresAttachedPictures()
    {
        var uhdDvAtmos = JellyfinCompat.ParseCompactMediaSpecs(new[]
        {
            new JellyfinCompat.MediaStreamSpecInput("Video", 600, 900, null, null, null, null, "mjpeg", null, "cover", "MJPEG", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Video", 3840, 2160, "HDR", "DOVIWithHDR10", "DV Profile 8.1", 8, "hevc", "Main 10", null, "4K HEVC HDR", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "ac3", null, null, "English Dolby Digital 5.1", null, 6),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "truehd", "Dolby TrueHD + Dolby Atmos", null, "English TrueHD 7.1 Atmos", "DolbyAtmos", 8),
        });
        Assert.NotNull(uhdDvAtmos);
        Assert.Equal("4K", uhdDvAtmos!.Res);
        Assert.Equal("DV", uhdDvAtmos.Hdr);
        Assert.Equal("ATMOS", uhdDvAtmos.Audio);

        var eightKDtsX = JellyfinCompat.ParseCompactMediaSpecs(new[]
        {
            new JellyfinCompat.MediaStreamSpecInput("Video", 7680, 4320, "HDR", "HDR10Plus", null, null, "av1", null, null, "8K HDR10+", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "dts", "DTS-HD MA + DTS:X", null, "English DTS:X 7.1", "DTSX", 8),
        });
        Assert.NotNull(eightKDtsX);
        Assert.Equal("8K", eightKDtsX!.Res);
        Assert.Equal("HDR10+", eightKDtsX.Hdr);
        Assert.Equal("DTS:X", eightKDtsX.Audio);

        var hdHlgTrueHd = JellyfinCompat.ParseCompactMediaSpecs(new[]
        {
            new JellyfinCompat.MediaStreamSpecInput("Video", 1920, 1080, "HDR", "HLG", null, null, "hevc", null, null, "1080p HLG", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "truehd", "TrueHD", null, "TrueHD 7.1", null, 8),
        });
        Assert.NotNull(hdHlgTrueHd);
        Assert.Equal("HD", hdHlgTrueHd!.Res);
        Assert.Equal("HLG", hdHlgTrueHd.Hdr);
        Assert.Equal("TRUEHD", hdHlgTrueHd.Audio);

        var dtsHdMa = JellyfinCompat.ParseCompactMediaSpecs(new[]
        {
            new JellyfinCompat.MediaStreamSpecInput("Video", 1920, 1080, "SDR", "SDR", null, null, "h264", null, null, "1080p SDR", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "dts", "DTS-HD MA", null, "DTS-HD MA 5.1", null, 6),
        });
        Assert.NotNull(dtsHdMa);
        Assert.Equal("HD", dtsHdMa!.Res);
        Assert.Null(dtsHdMa.Hdr);
        Assert.Equal("DTS-HD", dtsHdMa.Audio);

        var surround51 = JellyfinCompat.ParseCompactMediaSpecs(new[]
        {
            new JellyfinCompat.MediaStreamSpecInput("Video", 1280, 720, "SDR", "SDR", null, null, "h264", null, null, "720p", null, null),
            new JellyfinCompat.MediaStreamSpecInput("Audio", null, null, null, null, null, null, "aac", null, null, "English AAC 5.1", null, 6),
        });
        Assert.NotNull(surround51);
        Assert.Null(surround51!.Res);
        Assert.Null(surround51.Hdr);
        Assert.Equal("5.1", surround51.Audio);

        Assert.Null(JellyfinCompat.ParseCompactMediaSpecs(Array.Empty<JellyfinCompat.MediaStreamSpecInput>()));
    }

    [Fact]
    public void CardBadgeConfiguration_NormalizersAndMeaningfulConfigDetectionWork()
    {
        Assert.Equal("pills", StreamFlixController.NormalizeCardBadgeStyle(null));
        Assert.Equal("pills", StreamFlixController.NormalizeCardBadgeStyle("invalid"));
        Assert.Equal("strip", StreamFlixController.NormalizeCardBadgeStyle(" STRIP "));
        Assert.Equal("ribbon", StreamFlixController.NormalizeCardBadgeStyle("Ribbon"));
        Assert.Equal("off", StreamFlixController.NormalizeCardBadgeStyle("OFF"));

        Assert.Equal("icons", StreamFlixController.NormalizeCardBadgeIconMode(null));
        Assert.Equal("text", StreamFlixController.NormalizeCardBadgeIconMode("TEXT"));
        Assert.Equal("icons", StreamFlixController.NormalizeCardBadgeIconMode("other"));

        Assert.Equal("monochrome", StreamFlixController.NormalizeCardBadgeTone(null));
        Assert.Equal("subtle_tint", StreamFlixController.NormalizeCardBadgeTone("SUBTLE_TINT"));
        Assert.Equal("accent", StreamFlixController.NormalizeCardBadgeTone("accent"));
        Assert.Equal("monochrome", StreamFlixController.NormalizeCardBadgeTone("neon"));

        var defaults = new PluginConfiguration();
        Assert.False(Plugin.HasMeaningfulUserConfig(defaults));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeStyle = "strip" }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeIconMode = "text" }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeTone = "subtle_tint" }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeIncludeHd = true }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeIncludeSurround = true }));
        Assert.True(Plugin.HasMeaningfulUserConfig(new PluginConfiguration { CardBadgeShowStatus = false }));
    }

    [Fact]
    public void IsKidsSafeOfficialRating_HandlesPrefixedCompoundAndInternationalRatings()
    {
        // Safe ratings (including prefixed/duplicated metadata formats)
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating(null));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating(string.Empty));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("G"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("US:G / US:Rated G"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("US:PG / US:Rated PG"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("TV-Y7-FV"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("US:TV-PG"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("GB:U / UK:U"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("DE:FSK 6"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("GB:12A"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("MX:A"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("US:Approved"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("NR"));

        // Blocked ratings (including country-prefixed, board-prefixed, parenthesized, international, and compound mixed strings)
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("Rated R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("Rated:R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("MPAA-R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:MPAA-R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US: (R)"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US: (Rated R)"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("GB: (18)"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R (strong, violence)"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R: strong violence"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("TV-MA (L,V)"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("TV-MA-L"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("TV-14-DLSV"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:R / US:Rated R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("MPAA: R - Restricted"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("IN:U/A 13+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:PG-13 / US:Rated PG-13"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("Rated PG-13 for intense sci-fi action"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:TV-MA"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:TV-14"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:NC-17"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("GB:15"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("GB:18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("BBFC:18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("OFLC:R18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("DE-16"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("DE:FSK 16+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("DE:FSK 18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("DE:FSK 18+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("AU:MA 15+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("AU:R18+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R-18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R-17"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("X-18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("NC-16"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("M-18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("FR:-16"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("FR:-18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("BR:A16"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("BR:A18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("FI:K-16"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("FI:K-18"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("IE:15A"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("IN:U/A 16+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("IN:A"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("CA:18A"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:GB:DE:FR:R"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("US:PG / GB:15"));
    }
}
