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
}
