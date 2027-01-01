using System.Linq;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;

public class StreamFlixControllerHardeningTests
{
    private const string SeerrA = "https://seerr.example.com";
    private const string SeerrB = "https://attacker.example.net";

    [Fact]
    public void ClientApiRateBucketKey_IsScopedPerAction()
    {
        var poll = StreamFlixController.BuildClientApiRateBucketKey("203.0.113.9", "auth", "ClientApiPollDeviceCode");
        var activate = StreamFlixController.BuildClientApiRateBucketKey("203.0.113.9", "auth", "ClientApiActivateProfile");

        Assert.NotEqual(poll, activate);
        Assert.Equal(poll, StreamFlixController.BuildClientApiRateBucketKey("203.0.113.9", "auth", "ClientApiPollDeviceCode"));
        Assert.Equal("203.0.113.9:base:any", StreamFlixController.BuildClientApiRateBucketKey("203.0.113.9", null, null));
        Assert.Equal("203.0.113.9:auth:any", StreamFlixController.BuildClientApiRateBucketKey("203.0.113.9", "auth", " "));
    }

    [Fact]
    public void ClientApiRateLimiter_PollingNeverStarvesOtherActionsInSameScope()
    {
        // Unique client key; no global reset, so this stays safe alongside other limiter tests running in parallel.
        var client = "198.51.100.231:h8-" + System.Guid.NewGuid().ToString("N");
        var poll = StreamFlixController.BuildClientApiRateBucketKey(client, "auth", "ClientApiPollDeviceCode");
        var activate = StreamFlixController.BuildClientApiRateBucketKey(client, "auth", "ClientApiActivateProfile");

        // 4x the cap: even if a concurrent test resets the shared map up to twice, the poll bucket still trips.
        var pollResults = Enumerable.Range(0, 12).Select(_ => StreamFlixController.AllowClientApiRate(poll, maxPerMinute: 3, out _)).ToList();
        Assert.Contains(false, pollResults);

        Assert.True(StreamFlixController.AllowClientApiRate(activate, maxPerMinute: 3, out var retry));
        Assert.Equal(0, retry);
    }

    [Theory]
    [InlineData("", "")]
    [InlineData(null, null)]
    [InlineData("   ", SeerrA)]
    [InlineData(SeerrA, "")]
    [InlineData("not a url", "not a url")]
    public void HasSameUrlOrigin_RejectsEmptyOrInvalidUrls(string? a, string? b)
    {
        Assert.False(StreamFlixController.HasSameUrlOrigin(a, b));
    }

    [Theory]
    [InlineData("", "", false)]
    [InlineData(null, "  ", false)]
    [InlineData(SeerrA, SeerrA + "/api/v1", false)]
    [InlineData("HTTPS://SEERR.EXAMPLE.COM", SeerrA + ":443/", false)]
    [InlineData("not a url", "not a url", false)]
    [InlineData("", SeerrA, true)]
    [InlineData(SeerrA, "", true)]
    [InlineData(SeerrA, SeerrB, true)]
    [InlineData(SeerrA, "http://seerr.example.com", true)]
    public void IsUrlOriginChange_TreatsEmptyTransitionsAsOriginChanges(string? previous, string? next, bool expected)
    {
        Assert.Equal(expected, StreamFlixController.IsUrlOriginChange(previous, next));
    }

    [Theory]
    // Explicit clear always wins.
    [InlineData("stored", "new-secret", true, SeerrA, SeerrA, "")]
    // An explicitly supplied secret is stored (trimmed) even across an origin change.
    [InlineData("stored", "  new-secret ", false, SeerrA, SeerrB, "new-secret")]
    // Kept (empty / __KEEP__) only while the origin is unchanged.
    [InlineData("stored", "__KEEP__", false, SeerrA, SeerrA + "/", "stored")]
    [InlineData("stored", null, false, SeerrA, SeerrA, "stored")]
    [InlineData("stored", "__KEEP__", false, SeerrA, SeerrB, "")]
    [InlineData("stored", "", false, SeerrA, SeerrB, "")]
    // SEC-04 two-step: clearing the URL drops the secret, so re-pointing it later cannot reuse it.
    [InlineData("stored", "__KEEP__", false, SeerrA, "", "")]
    [InlineData("stored", null, false, "", SeerrB, "")]
    public void ResolveUrlBoundSecret_DropsStoredSecretOnOriginChange(
        string? stored, string? supplied, bool clear, string? previousUrl, string? nextUrl, string expected)
    {
        Assert.Equal(expected, StreamFlixController.ResolveUrlBoundSecret(stored, supplied, clear, previousUrl, nextUrl));
    }

    [Fact]
    public void RequiresKidsExitAdultPin_ClosesTwoHopKidsExitBypass()
    {
        var kidsLocked = new StreamFlixProfileConfig { Id = "kids-a", IsKids = true, KidsExitPinRequired = true };
        var kidsOpen = new StreamFlixProfileConfig { Id = "kids-b", IsKids = true, KidsExitPinRequired = false };
        var kidsLocked2 = new StreamFlixProfileConfig { Id = "kids-c", IsKids = true, KidsExitPinRequired = true };
        var adultOpen = new StreamFlixProfileConfig { Id = "adult", IsKids = false, PinCode = string.Empty };
        var adultPinned = new StreamFlixProfileConfig { Id = "adult-pin", IsKids = false, PinCode = "hashed-pin" };

        // First hop A -> exit-unpinned Kids B now needs the adult PIN (previously free).
        Assert.True(StreamFlixController.RequiresKidsExitAdultPin(kidsLocked, kidsOpen));
        Assert.True(StreamFlixController.RequiresKidsExitAdultPin(kidsLocked, adultOpen));

        // Profile's own PIN suffices for adults; another exit-locked Kids profile keeps the child contained.
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(kidsLocked, adultPinned));
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(kidsLocked, kidsLocked2));

        // Re-activating the same profile, or leaving a Kids profile without the exit lock, needs nothing.
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(kidsLocked, kidsLocked));
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(kidsOpen, adultOpen));
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(null, adultOpen));
        Assert.False(StreamFlixController.RequiresKidsExitAdultPin(adultPinned, adultOpen));
    }

    [Fact]
    public void HandoffCookies_UseHostPrefixWithRfc6265bisAttributesOnHttpsOnly()
    {
        Assert.Equal("__Host-sf_oidc_handoff", StreamFlixController.ResolveHandoffCookieName("sf_oidc_handoff", isHttps: true));
        Assert.Equal("__Host-sf_oidc_handoff", StreamFlixController.ResolveHandoffCookieName("__Host-sf_oidc_handoff", isHttps: true));
        Assert.Equal("sf_oidc_handoff", StreamFlixController.ResolveHandoffCookieName("sf_oidc_handoff", isHttps: false));
        Assert.Equal("sf_oidc_handoff", StreamFlixController.ResolveHandoffCookieName("__Host-sf_oidc_handoff", isHttps: false));
        Assert.Equal(string.Empty, StreamFlixController.ResolveHandoffCookieName(string.Empty, isHttps: true));
        Assert.Equal(string.Empty, StreamFlixController.ResolveHandoffCookieName("__Host-", isHttps: true));

        var httpsOpts = StreamFlixController.BuildHandoffCookieOptions("/StreamFlix/Oidc", isHttps: true, TimeSpan.FromSeconds(75));
        Assert.True(httpsOpts.Secure);
        Assert.True(httpsOpts.HttpOnly);
        Assert.Equal("/", httpsOpts.Path);
        Assert.Null(httpsOpts.Domain);
        Assert.Equal(Microsoft.AspNetCore.Http.SameSiteMode.Lax, httpsOpts.SameSite);
        Assert.Equal(TimeSpan.FromSeconds(75), httpsOpts.MaxAge);

        var httpOpts = StreamFlixController.BuildHandoffCookieOptions("/jellyfin/StreamFlix/Guest", isHttps: false, TimeSpan.FromSeconds(90));
        Assert.False(httpOpts.Secure);
        Assert.True(httpOpts.HttpOnly);
        Assert.Equal("/jellyfin/StreamFlix/Guest", httpOpts.Path);
        Assert.Null(httpOpts.Domain);
        Assert.Equal(TimeSpan.FromSeconds(90), httpOpts.MaxAge);
    }

    [Fact]
    public void ReadHandoffCookie_RejectsUnprefixedCookieOverHttps()
    {
        Assert.Null(CreateController("https", "", "sf_oidc_handoff=tossed").ReadHandoffCookie("sf_oidc_handoff"));
        Assert.Equal("good", CreateController("https", "", "sf_oidc_handoff=tossed; __Host-sf_oidc_handoff=good").ReadHandoffCookie("sf_oidc_handoff"));
        Assert.Equal("plain", CreateController("http", "", "sf_oidc_handoff=plain").ReadHandoffCookie("sf_oidc_handoff"));
    }

    [Fact]
    public void DeleteHandoffCookie_KeepsBaseAndScopedPathDeletions()
    {
        var http = CreateController("http", "/jellyfin");
        http.DeleteHandoffCookie("sf_guest_handoff", "/StreamFlix/Guest");
        var httpCookies = SetCookies(http);
        Assert.Equal(2, httpCookies.Length);
        Assert.Contains(httpCookies, c => c.StartsWith("sf_guest_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/jellyfin"));
        Assert.Contains(httpCookies, c => c.StartsWith("sf_guest_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/jellyfin/StreamFlix/Guest"));

        var https = CreateController("https", "");
        https.DeleteHandoffCookie("__Host-sf_guest_handoff", "/StreamFlix/Guest");
        var httpsCookies = SetCookies(https);
        Assert.Equal(3, httpsCookies.Length);
        Assert.Contains(httpsCookies, c => c.StartsWith("__Host-sf_guest_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/") && HasAttribute(c, "secure"));
        Assert.Contains(httpsCookies, c => c.StartsWith("sf_guest_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/"));
        Assert.Contains(httpsCookies, c => c.StartsWith("sf_guest_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/StreamFlix/Guest"));
    }

    [Fact]
    public void AppendHandoffCookie_RetiresLegacyVariantsWithoutConflictingTargetDeletion()
    {
        var https = CreateController("https", "", "sf_oidc_handoff=legacy");
        https.AppendHandoffCookie("sf_oidc_handoff", "v", "/StreamFlix/Oidc", TimeSpan.FromSeconds(75));
        var httpsCookies = SetCookies(https);
        Assert.Equal(3, httpsCookies.Length);
        var hostCookie = Assert.Single(httpsCookies, c => c.StartsWith("__Host-sf_oidc_handoff=", StringComparison.Ordinal));
        Assert.StartsWith("__Host-sf_oidc_handoff=v;", hostCookie, StringComparison.Ordinal);
        Assert.True(HasAttribute(hostCookie, "path=/") && HasAttribute(hostCookie, "secure") && HasAttribute(hostCookie, "max-age=75"));
        Assert.Contains(httpsCookies, c => c.StartsWith("sf_oidc_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/"));
        Assert.Contains(httpsCookies, c => c.StartsWith("sf_oidc_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/StreamFlix/Oidc"));

        var http = CreateController("http", "/jellyfin", "sf_oidc_handoff=legacy");
        http.AppendHandoffCookie("sf_oidc_handoff", "v", "/StreamFlix/Oidc", TimeSpan.FromSeconds(75));
        var httpCookies = SetCookies(http);
        Assert.Equal(2, httpCookies.Length);
        Assert.Contains(httpCookies, c => c.StartsWith("sf_oidc_handoff=;", StringComparison.Ordinal) && HasAttribute(c, "path=/jellyfin"));
        var scoped = Assert.Single(httpCookies, c => HasAttribute(c, "path=/jellyfin/StreamFlix/Oidc"));
        Assert.StartsWith("sf_oidc_handoff=v;", scoped, StringComparison.Ordinal);
        Assert.False(HasAttribute(scoped, "secure"));
    }

    [Fact]
    public void WebhookService_ValidatesProviderUrlsAndRejectsUnsafeSchemes()
    {
        Assert.Equal("discord", StreamFlixWebhookService.NormalizeProvider("UNKNOWN"));
        Assert.Equal("ntfy", StreamFlixWebhookService.NormalizeProvider("NTFY"));
        Assert.Equal("gotify", StreamFlixWebhookService.NormalizeProvider("Gotify"));
        Assert.Equal("pushover", StreamFlixWebhookService.NormalizeProvider("pushover"));

        // Discord enforces official https://discord.com/api/webhooks/... hosts only
        var discordUri = StreamFlixWebhookService.ResolveAndValidateTargetUri(
            "discord", "https://discord.com/api/webhooks/12345/abcdef", null);
        Assert.Equal("https://discord.com/api/webhooks/12345/abcdef", discordUri.ToString());
        Assert.Throws<InvalidOperationException>(() =>
            StreamFlixWebhookService.ResolveAndValidateTargetUri("discord", "http://discord.com/api/webhooks/1/a", null));
        Assert.Throws<InvalidOperationException>(() =>
            StreamFlixWebhookService.ResolveAndValidateTargetUri("discord", "https://evil.example.com/api/webhooks/1/a", null));

        // Gotify appends /message without leaking token in query string
        var gotifyUri = StreamFlixWebhookService.ResolveAndValidateTargetUri("gotify", "http://gotify.lan:8080/", null);
        Assert.Equal("http://gotify.lan:8080/message", gotifyUri.ToString());
        Assert.Empty(gotifyUri.Query);

        // Ntfy appends sanitized secondary topic when base URL has root path and rejects empty topic
        var ntfyUri = StreamFlixWebhookService.ResolveAndValidateTargetUri("ntfy", "https://ntfy.sh", "my-alerts");
        Assert.Equal("https://ntfy.sh/my-alerts", ntfyUri.ToString());
        Assert.Throws<InvalidOperationException>(() =>
            StreamFlixWebhookService.ResolveAndValidateTargetUri("ntfy", "https://ntfy.sh", ""));

        // Pushover always resolves to official API endpoint regardless of supplied URL
        var poUri = StreamFlixWebhookService.ResolveAndValidateTargetUri("pushover", "http://169.254.169.254/latest", "userkey");
        Assert.Equal("https://api.pushover.net/1/messages.json", poUri.ToString());

        // Rejects embedded credentials and non-http schemes
        Assert.Equal(string.Empty, StreamFlixWebhookService.NormalizeWebhookUrl("https://user:pass@ntfy.sh/topic"));
        Assert.Equal(string.Empty, StreamFlixWebhookService.NormalizeWebhookUrl("file:///etc/passwd"));
    }

    [Fact]
    public void WebhookService_IsConfiguredAndEventRoutingEnforcesToggle()
    {
        var cfg = new PluginConfiguration
        {
            EnableWebhookNotifications = false,
            WebhookProvider = "discord",
            WebhookUrl = "https://discord.com/api/webhooks/1/tok",
        };
        Assert.False(StreamFlixWebhookService.IsConfigured(cfg));

        cfg.EnableWebhookNotifications = true;
        Assert.True(StreamFlixWebhookService.IsConfigured(cfg));
        Assert.True(StreamFlixWebhookService.IsEventEnabled(cfg, StreamFlixWebhookService.EventSeerrRequest));
        Assert.True(StreamFlixWebhookService.IsEventEnabled(cfg, StreamFlixWebhookService.EventGuestPass));
        Assert.True(StreamFlixWebhookService.IsEventEnabled(cfg, StreamFlixWebhookService.EventWatchParty));
        Assert.False(StreamFlixWebhookService.IsEventEnabled(cfg, StreamFlixWebhookService.EventDeviceLogin));
        Assert.True(Plugin.HasMeaningfulUserConfig(cfg));

        cfg.WebhookProvider = "pushover";
        cfg.WebhookSecretToken = "";
        cfg.WebhookSecondaryKey = "u";
        Assert.False(StreamFlixWebhookService.IsConfigured(cfg));
        cfg.WebhookSecretToken = "app-tok";
        Assert.True(StreamFlixWebhookService.IsConfigured(cfg));

        // IsConfigured mirrors ResolveAndValidateTargetUri: Ntfy needs a topic, Discord needs an official URL
        cfg.WebhookProvider = "ntfy";
        cfg.WebhookUrl = "https://ntfy.sh";
        cfg.WebhookSecondaryKey = string.Empty;
        Assert.False(StreamFlixWebhookService.IsConfigured(cfg));
        cfg.WebhookProvider = "discord";
        cfg.WebhookUrl = "http://hooks.example.com/notify";
        Assert.False(StreamFlixWebhookService.IsConfigured(cfg));
    }

    [Theory]
    [InlineData("discord", "https://discord.com/x", "", false, "discord", "https://discord.com/y", "stored")]
    [InlineData("ntfy", "https://notify.lan", "", false, "gotify", "https://notify.lan", "")]
    [InlineData("ntfy", "https://notify.lan", "__KEEP__", false, "gotify", "https://notify.lan", "")]
    [InlineData("ntfy", "https://notify.lan", null, false, "gotify", "https://notify.lan", "")]
    [InlineData("ntfy", "https://notify.lan", "new-tok", false, "gotify", "https://notify.lan", "new-tok")]
    [InlineData("gotify", "https://notify.lan", "__KEEP__", false, "gotify", "https://notify.lan/sub", "stored")]
    [InlineData("gotify", "https://notify.lan", "__KEEP__", false, "gotify", "https://other.lan", "")]
    [InlineData("gotify", "https://notify.lan", "__KEEP__", true, "gotify", "https://notify.lan", "")]
    [InlineData("pushover", "", "__KEEP__", false, "pushover", "https://ignored.example", "stored")]
    public void ResolveWebhookSecret_BindsTokenToProviderAndOrigin(
        string prevProvider, string prevUrl, string? supplied, bool clear, string nextProvider, string nextUrl, string expected)
    {
        Assert.Equal(expected, StreamFlixController.ResolveWebhookSecret("stored", supplied, clear, prevProvider, prevUrl, nextProvider, nextUrl));
    }

    [Fact]
    public void WebhookService_MasksDiscordTokensAndKeepsStoredUrlOnUnchangedSubmit()
    {
        const string stored = "https://discord.com/api/webhooks/12345/secret-token";
        var masked = StreamFlixWebhookService.MaskWebhookUrlForDisplay(stored);
        Assert.Equal("https://discord.com/api/webhooks/12345/***", masked);
        Assert.DoesNotContain("secret-token", masked, StringComparison.Ordinal);

        Assert.Equal(stored, StreamFlixWebhookService.ResolveSubmittedWebhookUrl(masked, stored));
        Assert.Equal(stored, StreamFlixWebhookService.ResolveSubmittedWebhookUrl("  " + masked + " ", stored));
        Assert.Equal("https://discord.com/api/webhooks/9/new", StreamFlixWebhookService.ResolveSubmittedWebhookUrl("https://discord.com/api/webhooks/9/new/", stored));
        Assert.Equal(string.Empty, StreamFlixWebhookService.ResolveSubmittedWebhookUrl(string.Empty, stored));

        // Non-Discord URLs are never masked
        Assert.Equal("https://ntfy.sh/topic", StreamFlixWebhookService.MaskWebhookUrlForDisplay("https://ntfy.sh/topic"));
        Assert.Equal("https://ntfy.sh/api/webhooks/1/x", StreamFlixWebhookService.MaskWebhookUrlForDisplay("https://ntfy.sh/api/webhooks/1/x"));
        Assert.Equal(string.Empty, StreamFlixWebhookService.MaskWebhookUrlForDisplay(null));
    }

    [Fact]
    public void WebhookService_MasksEmailActorsAndEncodesNonAsciiHeaders()
    {
        Assert.Equal("j•••e@example.com", StreamFlixWebhookService.SafeActorLabel("jane@example.com", "x"));
        Assert.Equal("Living Room", StreamFlixWebhookService.SafeActorLabel(" Living Room ", "x"));
        Assert.Equal("fallback", StreamFlixWebhookService.SafeActorLabel("  ", "fallback"));

        Assert.Equal("StreamFlix Test", StreamFlixWebhookService.EncodeHeaderValue("StreamFlix Test"));
        var encoded = StreamFlixWebhookService.EncodeHeaderValue("Cinéma");
        Assert.StartsWith("=?UTF-8?B?", encoded, StringComparison.Ordinal);
        Assert.Equal("Cinéma", System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(encoded.Substring(10, encoded.Length - 12))));
    }

    [Fact]
    public async System.Threading.Tasks.Task WebhookService_RejectsNonAsciiTokensBeforeSending()
    {
        var res = await StreamFlixWebhookService.SendTestNotificationAsync(
            "gotify", "http://gotify.lan:8080", "tök", null, null, null, false, System.Threading.CancellationToken.None);
        Assert.False(res.Ok);
        Assert.Equal(400, res.StatusCode);
    }

    [Fact]
    public void BookReader_SanitizesXhtmlStripsScriptsAndRewritesInternalAssets()
    {
        var raw = @"<!DOCTYPE html PUBLIC ""-//W3C//DTD XHTML 1.1//EN"" ""http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"">
<html xmlns=""http://www.w3.org/1999/xhtml"">
<head><title>Bad</title><style>body{display:none}</style></head>
<body>
  <h1 onclick=""alert(1)"">Chapter&nbsp;1&mdash;Start</h1>
  <script>alert('xss')</script>
  <iframe src=""https://evil.example""></iframe>
  <p style=""color:red"">Hello <a href=""ch2.xhtml"">Next</a> and <a href=""javascript:alert(2)"">BadLink</a> and <a href=""https://evil.example"">Ext</a></p>
  <img src=""../Images/cover.jpg"" alt=""Cover"" onerror=""alert(3)"" />
  <img src=""https://evil.example/track.png"" alt=""Tracker"" />
</body></html>";

        var images = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase) { "OEBPS/Images/cover.jpg" };
        var chapters = new System.Collections.Generic.Dictionary<string, int>(StringComparer.OrdinalIgnoreCase) { ["OEBPS/Text/ch2.xhtml"] = 1 };

        var sanitized = StreamFlixBookReaderService.SanitizeEpubXhtml(raw, "OEBPS/Text", images, chapters);

        Assert.Contains("<h1>Chapter", sanitized, StringComparison.Ordinal);
        Assert.DoesNotContain("<script", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<iframe", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<style", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("onclick", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("onerror", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("javascript:", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("evil.example", sanitized, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("data-bfx-chapter-idx=\"1\"", sanitized, StringComparison.Ordinal);
        Assert.Contains("data-bfx-asset-name=\"OEBPS/Images/cover.jpg\"", sanitized, StringComparison.Ordinal);
        Assert.Contains("BadLink", sanitized, StringComparison.Ordinal);

        // SVG cover wrappers salvage internal raster images without emitting <svg>
        var svgCover = @"<html xmlns=""http://www.w3.org/1999/xhtml"" xmlns:xlink=""http://www.w3.org/1999/xlink""><body><svg viewBox=""0 0 600 900""><script>evil()</script><image width=""600"" height=""900"" xlink:href=""../Images/cover.jpg""/><image href=""https://evil.example/x.jpg""/></svg></body></html>";
        var safeCover = StreamFlixBookReaderService.SanitizeEpubXhtml(svgCover, "OEBPS/Text", images, chapters);
        Assert.DoesNotContain("<svg", safeCover, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<script", safeCover, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("evil.example", safeCover, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("data-bfx-asset-name=\"OEBPS/Images/cover.jpg\"", safeCover, StringComparison.Ordinal);
    }

    [Fact]
    public void BookReader_NormalizesArchivePathsAndRejectsTraversal()
    {
        Assert.Equal("OEBPS/Images/pic.png", StreamFlixBookReaderService.NormalizeArchivePath(@"OEBPS\Text\..\Images\pic.png"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.NormalizeArchivePath("../../etc/passwd"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.NormalizeArchivePath("a\0b.png"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "https://evil.example/a.png"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "javascript:alert(1)"));
        Assert.True(StreamFlixBookReaderService.CompareNatural("page2.jpg", "page10.jpg") < 0);
    }

    [Fact]
    public void BookReader_ReadsEpubAndCbzArchivesInMemory()
    {
        var tempDir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "sf_book_test_" + Guid.NewGuid().ToString("N"));
        System.IO.Directory.CreateDirectory(tempDir);
        try
        {
            // 1. Minimal EPUB archive
            var epubPath = System.IO.Path.Combine(tempDir, "sample.epub");
            using (var zip = System.IO.Compression.ZipFile.Open(epubPath, System.IO.Compression.ZipArchiveMode.Create))
            {
                WriteZipText(zip, "META-INF/container.xml", @"<?xml version=""1.0""?><container version=""1.0"" xmlns=""urn:oasis:names:tc:opendocument:xmlns:container""><rootfiles><rootfile full-path=""OEBPS/content.opf"" media-type=""application/oebps-package+xml""/></rootfiles></container>");
                WriteZipText(zip, "OEBPS/content.opf", @"<?xml version=""1.0""?><package xmlns=""http://www.idpf.org/2007/opf""><manifest><item id=""ch1"" href=""Text/c1.xhtml"" media-type=""application/xhtml+xml""/><item id=""nav"" href=""nav.xhtml"" properties=""nav"" media-type=""application/xhtml+xml""/></manifest><spine><itemref idref=""ch1""/></spine></package>");
                WriteZipText(zip, "OEBPS/nav.xhtml", @"<html xmlns=""http://www.w3.org/1999/xhtml""><body><nav><ol><li><a href=""Text/c1.xhtml"">Prologue</a></li></ol></nav></body></html>");
                WriteZipText(zip, "OEBPS/Text/c1.xhtml", @"<html xmlns=""http://www.w3.org/1999/xhtml""><body><p>Hello world</p></body></html>");
            }

            var epubManifest = StreamFlixBookReaderService.ReadManifest(epubPath, "epub");
            Assert.Equal("epub", epubManifest.Format);
            Assert.True(epubManifest.SupportedInline);
            Assert.Single(epubManifest.Chapters);
            Assert.Equal("Prologue", epubManifest.Chapters[0].Title);
            var ch = StreamFlixBookReaderService.ReadEpubChapter(epubPath, 0);
            Assert.NotNull(ch);
            Assert.Contains("<p>Hello world</p>", ch!.Html, StringComparison.Ordinal);

            // 2. Minimal CBZ archive with natural numeric sorting and macOS junk skipped
            var cbzPath = System.IO.Path.Combine(tempDir, "comic.cbz");
            using (var zip = System.IO.Compression.ZipFile.Open(cbzPath, System.IO.Compression.ZipArchiveMode.Create))
            {
                WriteZipBytes(zip, "__MACOSX/._page1.jpg", new byte[] { 1, 2 });
                WriteZipBytes(zip, "page10.png", new byte[] { 10, 10 });
                WriteZipBytes(zip, "page2.jpg", new byte[] { 2, 2 });
            }

            var cbzManifest = StreamFlixBookReaderService.ReadManifest(cbzPath, "cbz");
            Assert.Equal("cbz", cbzManifest.Format);
            Assert.True(cbzManifest.SupportedInline);
            Assert.Equal(2, cbzManifest.PageCount);
            var p0 = StreamFlixBookReaderService.ReadCbzPage(cbzPath, 0);
            Assert.NotNull(p0);
            Assert.Equal("image/jpeg", p0!.ContentType);
            Assert.Equal(new byte[] { 2, 2 }, p0.Bytes);
        }
        finally
        {
            try { System.IO.Directory.Delete(tempDir, recursive: true); } catch { }
        }
    }

    [Theory]
    [InlineData("POST", "/Playlists", true)]
    [InlineData("POST", "/jellyfin/Playlists/abc/Items", true)]
    [InlineData("DELETE", "/Playlists/abc/Items", true)]
    [InlineData("PUT", "/Playlists/abc", true)]
    [InlineData("DELETE", "/Items", true)]
    [InlineData("DELETE", "/jellyfin/Items/", true)]
    [InlineData("DELETE", "/Items/0f8fad5bd9cb469fa16570867728950e", true)]
    [InlineData("DELETE", "/Items/%7B0f8fad5b-d9cb-469f-a165-70867728950e%7D", true)]
    [InlineData("GET", "/Playlists/abc/Items", false)]
    [InlineData("GET", "/Items/0f8fad5bd9cb469fa16570867728950e", false)]
    [InlineData("POST", "/Items/123", false)]
    [InlineData("DELETE", "/Items/not-a-guid", false)]
    [InlineData("DELETE", "/UserItems/0f8fad5bd9cb469fa16570867728950e/Rating", false)]
    public void StartupFilter_ClassifiesPlaylistAndItemMutationRequests(string method, string path, bool expected)
    {
        Assert.Equal(expected, StreamFlixStartupFilter.IsPlaylistMutationRequest(method, path));
    }

    [Fact]
    public void BookReader_DecodesHtmlNamedEntitiesAndEscapesUnknownOnes()
    {
        Assert.Equal("&amp;", StreamFlixBookReaderService.ToXmlSafeEntity("amp"));
        Assert.Equal("&lt;", StreamFlixBookReaderService.ToXmlSafeEntity("lt"));
        Assert.Equal("&#xE9;", StreamFlixBookReaderService.ToXmlSafeEntity("eacute"));
        Assert.Equal("&amp;bogus;", StreamFlixBookReaderService.ToXmlSafeEntity("bogus"));

        var sanitized = StreamFlixBookReaderService.SanitizeEpubXhtml(
            "<html><body><p>Caf&eacute; &hearts; &euro;5 &bogus; &amp; &lt;b&gt;</p></body></html>",
            string.Empty,
            new System.Collections.Generic.HashSet<string>(),
            new System.Collections.Generic.Dictionary<string, int>());
        Assert.StartsWith("<p>", sanitized, StringComparison.Ordinal);
        Assert.Equal("Caf\u00e9 \u2665 \u20ac5 &bogus; & <b>", System.Net.WebUtility.HtmlDecode(sanitized.Substring(3, sanitized.Length - 7)));
        Assert.DoesNotContain("<b>", sanitized, StringComparison.Ordinal);
    }

    [Fact]
    public void BookReader_RejectsProtocolRelativeAndSchemeReferences()
    {
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "//evil.example/a.png"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", @"\\evil.example\a.png"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "mailto:a@b.c"));
        Assert.Equal(string.Empty, StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "vbscript:x"));
        Assert.Equal("OEBPS/Images/a.png", StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "../Images/a.png"));
        Assert.Equal("Images/a.png", StreamFlixBookReaderService.ResolveRelativeArchivePath("OEBPS/Text", "/Images/a.png"));
    }

    [Fact]
    public void BookReader_KidsDenialUsesProfileActivationErrorCode()
    {
        var errorCode = StreamFlixController.BookReaderKidsForbiddenBody.GetType().GetProperty("errorCode")?.GetValue(StreamFlixController.BookReaderKidsForbiddenBody);
        Assert.Equal(StreamFlixErrorCodes.ProfileActivationForbidden, errorCode);
        Assert.NotEqual(StreamFlixErrorCodes.WatchPartyForbidden, errorCode);
    }

    [Fact]
    public void BookReader_ProfileScopeFailsClosedAcrossSharedLinkedProfiles()
    {
        var uid = Guid.NewGuid();
        var kids = new StreamFlixProfileConfig { Id = "kids", IsKids = true, JellyfinUserId = uid.ToString("N") };
        var adultOpen = new StreamFlixProfileConfig { Id = "adult", JellyfinUserId = uid.ToString("N"), AllowedLibraryIds = new() { "lib-a" } };
        var adultPinned = new StreamFlixProfileConfig { Id = "adult-pin", PinCode = "1234", JellyfinUserId = uid.ToString("N") };
        var other = new StreamFlixProfileConfig { Id = "other", JellyfinUserId = Guid.NewGuid().ToString("N") };
        var cfg = new PluginConfiguration { Profiles = new() { kids, adultOpen, adultPinned, other } };

        // Omitted, foreign, or account-lock-failing claims fall back to every linked profile (includes Kids -> denied).
        Assert.Equal(new[] { kids, adultOpen, adultPinned }, StreamFlixController.ResolveBookReaderProfileScope(cfg, uid, null, false));
        Assert.Contains(kids, StreamFlixController.ResolveBookReaderProfileScope(cfg, uid, other, true));
        Assert.Contains(kids, StreamFlixController.ResolveBookReaderProfileScope(cfg, uid, adultOpen, false));

        // PIN-gated adult claims on an account shared with a Kids profile are rejected; unlocked linked claims are honored.
        Assert.Contains(kids, StreamFlixController.ResolveBookReaderProfileScope(cfg, uid, adultPinned, true));
        Assert.Equal(new[] { adultOpen }, StreamFlixController.ResolveBookReaderProfileScope(cfg, uid, adultOpen, true));

        // Without a linked Kids profile, a verified PIN-gated claim is honored.
        var cfgNoKids = new PluginConfiguration { Profiles = new() { adultOpen, adultPinned } };
        Assert.Equal(new[] { adultPinned }, StreamFlixController.ResolveBookReaderProfileScope(cfgNoKids, uid, adultPinned, true));
        Assert.Empty(StreamFlixController.ResolveBookReaderProfileScope(cfgNoKids, Guid.NewGuid(), null, false));
    }

    [Fact]
    public void Recommendations_ProfileResolutionFailsClosedAcrossSharedKidsPinAndLockedProfiles()
    {
        var uid = Guid.NewGuid();
        var kids = new StreamFlixProfileConfig { Id = "kids", IsKids = true, JellyfinUserId = uid.ToString("N") };
        var adultOpen = new StreamFlixProfileConfig { Id = "adult", JellyfinUserId = uid.ToString("N") };
        var adultPinned = new StreamFlixProfileConfig { Id = "adult-pin", PinCode = "1234", JellyfinUserId = uid.ToString("N") };
        var adultLocked = new StreamFlixProfileConfig { Id = "adult-lock", GoogleAccountEmail = "owner@example.com", JellyfinUserId = uid.ToString("N") };
        var other = new StreamFlixProfileConfig { Id = "other", JellyfinUserId = Guid.NewGuid().ToString("N") };
        Func<StreamFlixProfileConfig, bool> lockOk = p => string.IsNullOrWhiteSpace(p.GoogleAccountEmail);
        StreamFlixProfileConfig? Resolve(PluginConfiguration cfg, StreamFlixProfileConfig? requested, string? requestedId = null) =>
            StreamFlixController.ResolveRecommendationProfileForUser(cfg, uid, requested, requestedId ?? requested?.Id, lockOk);

        // A Jellyfin user shared with a Kids profile can only ever act as that Kids profile.
        var withKids = new PluginConfiguration { Profiles = new() { adultOpen, kids, adultPinned, other } };
        Assert.Same(kids, Resolve(withKids, null));
        Assert.Same(kids, Resolve(withKids, kids));
        Assert.Null(Resolve(withKids, adultOpen));
        Assert.Null(Resolve(withKids, adultPinned));

        // Without Kids: unowned, unknown, PIN-protected shared, and unsatisfied account-locked claims never fall back.
        var shared = new PluginConfiguration { Profiles = new() { adultPinned, adultLocked, adultOpen, other } };
        Assert.Same(adultOpen, Resolve(shared, adultOpen));
        Assert.Same(adultOpen, Resolve(shared, null));
        Assert.Null(Resolve(shared, adultPinned));
        Assert.Null(Resolve(shared, adultLocked));
        Assert.Null(Resolve(shared, other));
        Assert.Null(Resolve(shared, null, "missing-profile"));
        Assert.Same(adultLocked, StreamFlixController.ResolveRecommendationProfileForUser(shared, uid, adultLocked, adultLocked.Id, _ => true));

        // A sole PIN-protected profile is not impersonable by a sibling and stays usable; no linked profile yields null.
        Assert.Same(adultPinned, Resolve(new PluginConfiguration { Profiles = new() { adultPinned } }, adultPinned));
        Assert.Null(Resolve(new PluginConfiguration { Profiles = new() { other } }, null));
    }

    [Theory]
    [InlineData("Movie", false, true)]
    [InlineData("Episode", true, true)]
    [InlineData("Video", false, true)]
    [InlineData("Video", true, false)]
    [InlineData("Book", false, true)]
    [InlineData("Book", true, false)]
    [InlineData("CollectionFolder", false, false)]
    [InlineData("Person", false, false)]
    [InlineData("Audio", false, false)]
    [InlineData("LiveTvChannel", false, false)]
    [InlineData(null, false, false)]
    public void Recommendations_AllowlistRecommendableItemTypes(string? typeName, bool kids, bool expected)
    {
        Assert.Equal(expected, StreamFlixController.IsRecommendableItemType(typeName, kids));
    }

    [Theory]
    [InlineData("DELETE", "/LiveTv/Recordings/0f8fad5bd9cb469fa16570867728950e", true)]
    [InlineData("DELETE", "/jellyfin/LiveTv/Recordings/abc", true)]
    [InlineData("POST", "/LiveTv/Timers", true)]
    [InlineData("PATCH", "/LiveTv/SeriesTimers/abc", true)]
    [InlineData("PUT", "/LiveTv/Recordings/abc", true)]
    [InlineData("GET", "/LiveTv/Recordings", false)]
    [InlineData("GET", "/LiveTv/Timers", false)]
    [InlineData("DELETE", "/LiveTv/Channels/abc", false)]
    public void StartupFilter_ClassifiesLiveTvRecordingMutations(string method, string path, bool expected)
    {
        Assert.Equal(expected, StreamFlixStartupFilter.IsLiveTvRecordingMutationRequest(method, path));
    }

    [Fact]
    public void WatchParty_PlayNextTargetAndUpNextQueueFilteringRespectCallerScope()
    {
        StreamFlixWatchPartyService.RoomSnapshot NewRoom() => new()
        {
            UpNextQueue = new()
            {
                new StreamFlixWatchPartyService.QueueItemSnapshot { EntryId = "q_a", ItemId = "allowed" },
                new StreamFlixWatchPartyService.QueueItemSnapshot { EntryId = "q_r", ItemId = "restricted" },
            },
        };
        bool CanSee(string id) => id == "allowed";

        var room = NewRoom();
        Assert.Equal("q_a", StreamFlixController.FindPlayNextTarget(room, null)!.EntryId);
        Assert.Equal("q_r", StreamFlixController.FindPlayNextTarget(room, " q_r ")!.EntryId);
        Assert.Null(StreamFlixController.FindPlayNextTarget(room, "q_missing"));

        StreamFlixController.FilterUpNextQueueForCaller(room, isGuest: false, isAdmin: false, CanSee);
        Assert.Equal(new[] { "allowed" }, room.UpNextQueue.Select(q => q.ItemId));

        var guestRoom = NewRoom();
        StreamFlixController.FilterUpNextQueueForCaller(guestRoom, isGuest: true, isAdmin: true, _ => true);
        Assert.Empty(guestRoom.UpNextQueue);

        var adminRoom = NewRoom();
        StreamFlixController.FilterUpNextQueueForCaller(adminRoom, isGuest: false, isAdmin: true, _ => throw new InvalidOperationException("admins skip item checks"));
        Assert.Equal(2, adminRoom.UpNextQueue.Count);
    }

    [Fact]
    public void WatchParty_ChatReactionsAndSharedQueueEnforceBoundsAndGuestScope()
    {
        var host = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "wp-host-" + Guid.NewGuid().ToString("N")[..8],
            OwnerScope = "user:host",
            ProfileId = "prof-host",
            DisplayName = "Host",
        };
        var guest = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "wp-guest-" + Guid.NewGuid().ToString("N")[..8],
            OwnerScope = "guest:gp1",
            IsGuestSession = true,
            ProfileId = "prof-guest",
            DisplayName = "Guest",
        };

        var (created, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Movie Night", HostControlOnly = true },
            host);
        Assert.NotNull(created);
        Assert.Null(err);
        var roomId = created!.RoomId;

        try
        {
            // Guest can chat and send allowlisted reactions even when HostControlOnly == true
            var (chatRoom, chatStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, guest, new StreamFlixWatchPartyService.CommandInput { Action = "chat", Message = "Hello\r\nRoom!" }, isHouseholdAdmin: false);
            Assert.Equal(200, chatStatus);
            Assert.Single(chatRoom!.ChatMessages);
            Assert.Equal("Hello Room!", chatRoom.ChatMessages[0].Text);

            var (_, badRxnStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, guest, new StreamFlixWatchPartyService.CommandInput { Action = "react", Reaction = "<script>" }, isHouseholdAdmin: false);
            Assert.Equal(400, badRxnStatus);

            var (rxnRoom, rxnStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, guest, new StreamFlixWatchPartyService.CommandInput { Action = "react", Reaction = "popcorn" }, isHouseholdAdmin: false);
            Assert.Equal(200, rxnStatus);
            Assert.Single(rxnRoom!.Reactions);
            Assert.Equal("popcorn", rxnRoom.Reactions[0].Reaction);

            // Guest is blocked from mutating Up Next queue
            var qItemId = Guid.NewGuid().ToString("N");
            var (_, guestQueueStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, guest, new StreamFlixWatchPartyService.CommandInput { Action = "queue_add", ItemId = qItemId, ItemName = "Next Film" }, isHouseholdAdmin: false);
            Assert.Equal(403, guestQueueStatus);

            // Host can queue and advance via queue_play_next
            var (qRoom, qAddStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, host, new StreamFlixWatchPartyService.CommandInput { Action = "queue_add", ItemId = qItemId, ItemName = "Next Film", ItemType = "Movie" }, isHouseholdAdmin: false);
            Assert.Equal(200, qAddStatus);
            Assert.Single(qRoom!.UpNextQueue);
            var entryId = qRoom.UpNextQueue[0].EntryId;

            var (playNextRoom, playNextStatus, _) = StreamFlixWatchPartyService.ApplyCommand(
                roomId, host, new StreamFlixWatchPartyService.CommandInput { Action = "queue_play_next", QueueEntryId = entryId }, isHouseholdAdmin: false);
            Assert.Equal(200, playNextStatus);
            Assert.Empty(playNextRoom!.UpNextQueue);
            Assert.Equal(qItemId, playNextRoom.ItemId);
        }
        finally
        {
            StreamFlixWatchPartyService.DeleteRoom(roomId, host, isHouseholdAdmin: true, isGuestSession: false);
        }
    }

    [Fact]
    public void RecommendationService_PersistsDedupesCapsMarksReadAndDeletes()
    {
        var tempPath = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "sf_rec_test_" + Guid.NewGuid().ToString("N"), "recommendations.json");
        try
        {
            StreamFlixRecommendationService.ResetInMemoryCacheForTests();
            var item1 = Guid.NewGuid().ToString("N");
            var first = StreamFlixRecommendationService.AddOrUpdate(tempPath, "p1", "Alice", "🎬", "#1E88E5", "p2", item1, "Dune", "Movie", "Watch\r\nthis!");
            Assert.Equal("Watch this!", first.Note);

            // Re-recommending same item from same sender replaces cleanly without duplicates
            var updated = StreamFlixRecommendationService.AddOrUpdate(tempPath, "p1", "Alice", "🎬", "#1E88E5", "p2", item1, "Dune", "Movie", "Updated note");
            var list = StreamFlixRecommendationService.ListForRecipient(tempPath, "p2");
            Assert.Single(list);
            Assert.Equal("Updated note", list[0].Note);
            Assert.False(list[0].Read);

            Assert.True(StreamFlixRecommendationService.MarkRead(tempPath, "p2", updated.Id));
            Assert.True(StreamFlixRecommendationService.ListForRecipient(tempPath, "p2")[0].Read);

            // Reload from disk verifies atomic persistence
            StreamFlixRecommendationService.ResetInMemoryCacheForTests();
            Assert.Single(StreamFlixRecommendationService.ListForRecipient(tempPath, "p2"));

            Assert.True(StreamFlixRecommendationService.Delete(tempPath, "p2", updated.Id));
            Assert.Empty(StreamFlixRecommendationService.ListForRecipient(tempPath, "p2"));
        }
        finally
        {
            StreamFlixRecommendationService.ResetInMemoryCacheForTests();
            try { System.IO.Directory.Delete(System.IO.Path.GetDirectoryName(tempPath)!, recursive: true); } catch { }
        }
    }

    [Fact]
    public void StartupFilter_ClassifiesFileDownloadsAndMediaManagementMutations()
    {
        var id = Guid.NewGuid().ToString("N");
        Assert.True(StreamFlixStartupFilter.IsItemFileDownloadRequest("GET", $"/Items/{id}/Download"));
        Assert.True(StreamFlixStartupFilter.IsItemFileDownloadRequest("HEAD", $"/jellyfin/Items/{id}/File"));
        Assert.True(StreamFlixStartupFilter.IsItemFileDownloadRequest("GET", $"/Items/{id}/File.pdf"));
        Assert.False(StreamFlixStartupFilter.IsItemFileDownloadRequest("GET", $"/Videos/{id}/stream.mkv"));
        Assert.False(StreamFlixStartupFilter.IsItemFileDownloadRequest("POST", $"/Items/{id}/Download"));

        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("POST", $"/Items/{id}/Refresh"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("GET", $"/Items/{id}/RemoteImages"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("POST", $"/Items/{id}/RemoteImages/Download"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("DELETE", $"/Items/{id}/Images/Primary/0"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("POST", "/Collections"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("DELETE", $"/Collections/{id}/Items"));
        Assert.True(StreamFlixStartupFilter.IsMediaManagementRequest("POST", "/Library/Refresh"));
        Assert.False(StreamFlixStartupFilter.IsMediaManagementRequest("GET", $"/Items/{id}/Images/Primary"));
        Assert.False(StreamFlixStartupFilter.IsMediaManagementRequest("GET", "/Collections"));
    }

    [Fact]
    public void ResolveWatchPartyProfile_HardensSharedJellyfinUserKidsPinAndLibraryScope()
    {
        var sharedUser = new Jellyfin.Database.Implementations.Entities.User("shared", "default", "default");
        var sharedUid = sharedUser.Id.ToString("N");
        var caller = new StreamFlixController.CallerContext(
            Session: null,
            IsJellyfinAuthenticated: true,
            IsAdmin: false,
            IsLocalLan: true,
            JellyfinUser: sharedUser);

        // Shared Jellyfin user containing a Kids profile must resolve the Kids profile even when adult profileId is requested
        var cfgKids = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "adult1", Name = "Adult", JellyfinUserId = sharedUid, IsKids = false },
                new() { Id = "kids1", Name = "Kids", JellyfinUserId = sharedUid, IsKids = true },
            },
        };
        var resolvedKids = StreamFlixController.ResolveWatchPartyProfile(cfgKids, caller, "adult1");
        Assert.NotNull(resolvedKids);
        Assert.True(resolvedKids!.IsKids);

        // Shared Jellyfin user with a PIN-gated profile must block impersonation of the PIN-gated sibling
        var cfgPin = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "open1", Name = "Open", JellyfinUserId = sharedUid },
                new() { Id = "pin1", Name = "Locked", JellyfinUserId = sharedUid, PinCode = StreamFlixSessionService.HashPin("1234") },
            },
        };
        Assert.Null(StreamFlixController.ResolveWatchPartyProfile(cfgPin, caller, "pin1"));
        Assert.Equal("open1", StreamFlixController.ResolveWatchPartyProfile(cfgPin, caller, "open1")?.Id);

        // Shared Jellyfin user with differing AllowedLibraryIds fails closed when profileId is omitted
        var libA = Guid.NewGuid().ToString("N");
        var libB = Guid.NewGuid().ToString("N");
        var cfgDiffLibs = new PluginConfiguration
        {
            Profiles = new List<StreamFlixProfileConfig>
            {
                new() { Id = "pA", Name = "LibA", JellyfinUserId = sharedUid, AllowedLibraryIds = new List<string> { libA } },
                new() { Id = "pB", Name = "LibB", JellyfinUserId = sharedUid, AllowedLibraryIds = new List<string> { libB } },
            },
        };
        Assert.Null(StreamFlixController.ResolveWatchPartyProfile(cfgDiffLibs, caller, null));
        Assert.Equal("pB", StreamFlixController.ResolveWatchPartyProfile(cfgDiffLibs, caller, "pB")?.Id);
    }

    [Fact]
    public void BookReader_ValidatesPdfHeaderAndLibraryRootContainment()
    {
        var tempRoot = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "sf-book-root-" + Guid.NewGuid().ToString("N"));
        var outsideRoot = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "sf-book-root-" + Guid.NewGuid().ToString("N") + "-outside");
        System.IO.Directory.CreateDirectory(tempRoot);
        System.IO.Directory.CreateDirectory(outsideRoot);
        try
        {
            var validPdf = System.IO.Path.Combine(tempRoot, "story.pdf");
            System.IO.File.WriteAllBytes(validPdf, System.Text.Encoding.ASCII.GetBytes("%PDF-1.7\n%test\n"));

            var fakePdf = System.IO.Path.Combine(tempRoot, "not-a-pdf.pdf");
            System.IO.File.WriteAllText(fakePdf, "<PluginConfiguration><SessionSigningKey>secret</SessionSigningKey></PluginConfiguration>");

            var outsidePdf = System.IO.Path.Combine(outsideRoot, "secret.pdf");
            System.IO.File.WriteAllBytes(outsidePdf, System.Text.Encoding.ASCII.GetBytes("%PDF-1.7\n"));

            Assert.True(StreamFlixBookReaderService.HasPdfSignature(validPdf));
            Assert.False(StreamFlixBookReaderService.HasPdfSignature(fakePdf));

            Assert.True(StreamFlixBookReaderService.IsBookPathSafeAndWithinLibraryRoots(validPdf, new[] { tempRoot }));
            Assert.False(StreamFlixBookReaderService.IsBookPathSafeAndWithinLibraryRoots(outsidePdf, new[] { tempRoot }));
            // Prefix-sibling directory with matching stem must not bypass root containment
            var siblingRoot = tempRoot + "_secret";
            System.IO.Directory.CreateDirectory(siblingRoot);
            try
            {
                var siblingPdf = System.IO.Path.Combine(siblingRoot, "leak.pdf");
                System.IO.File.WriteAllBytes(siblingPdf, System.Text.Encoding.ASCII.GetBytes("%PDF-1.7\n"));
                Assert.False(StreamFlixBookReaderService.IsBookPathSafeAndWithinLibraryRoots(siblingPdf, new[] { tempRoot }));
            }
            finally
            {
                try { System.IO.Directory.Delete(siblingRoot, recursive: true); } catch { }
            }
        }
        finally
        {
            try { System.IO.Directory.Delete(tempRoot, recursive: true); } catch { }
            try { System.IO.Directory.Delete(outsideRoot, recursive: true); } catch { }
        }
    }

    [Fact]
    public void SessionService_BlocksNat64SixToFourAndTeredoMetadataWrappers()
    {
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("64:ff9b::169.254.169.254")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("64:ff9b::100.100.100.200")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("2002:a9fe:a9fe::1")));
        Assert.True(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("2001:0000:4136:e378:8000:63bf:5601:5601")));
        Assert.False(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("64:ff9b::1.1.1.1")));
        Assert.False(StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(System.Net.IPAddress.Parse("2002:0101:0101::1")));
    }

    [Fact]
    public void SecurityHardening_OidcProviderBindingProxyTrustAndGuestCodeSafety()
    {
        // 1. Google desktop relay flow rejects OIDC provider overwrite and honors Google completion
        var (gState, gSecret) = StreamFlixOidcService.CreateDesktopRelayFlow("prof_1", "owner@example.com");
        var handoff = new StreamFlixOidcService.OidcHandoffPayload(
            SessionToken: "tok_google",
            ProviderName: "Google",
            Email: "owner@example.com",
            Username: string.Empty,
            Name: "Owner",
            Picture: string.Empty,
            ExpiresAt: DateTimeOffset.UtcNow.AddDays(1).ToString("O"),
            PendingProfileId: "prof_1");
        // Wrong provider must be ignored
        StreamFlixOidcService.StoreCompletedFlow(gState, handoff, null, expectedProvider: StreamFlixOidcService.ProviderOidc, requireDesktopRelay: true);
        Assert.Equal("pending", StreamFlixOidcService.PollOrClaimFlow(gState, gSecret).Status);
        // Matching provider completes cleanly
        StreamFlixOidcService.StoreCompletedFlow(gState, handoff, null, expectedProvider: StreamFlixOidcService.ProviderGoogle, requireDesktopRelay: true);
        var claimed = StreamFlixOidcService.PollOrClaimFlow(gState, gSecret);
        Assert.Equal("complete", claimed.Status);
        Assert.Equal("tok_google", claimed.Handoff?.SessionToken);

        // 2. Trusted reverse proxy excludes CGNAT (100.64/10) and link-local (169.254/16, fe80::) while keeping LAN/Docker proxies
        Assert.False(StreamFlixSessionService.IsTrustedReverseProxyConnection(System.Net.IPAddress.Parse("100.64.0.10"), allowTailscaleCgnat: true));
        Assert.False(StreamFlixSessionService.IsTrustedReverseProxyConnection(System.Net.IPAddress.Parse("169.254.169.254"), allowTailscaleCgnat: true));
        Assert.False(StreamFlixSessionService.IsTrustedReverseProxyConnection(System.Net.IPAddress.Parse("fe80::1"), allowTailscaleCgnat: true));
        Assert.False(StreamFlixSessionService.IsPrivateOrLoopbackIp(System.Net.IPAddress.Parse("169.254.169.254"), allowTailscaleCgnat: true));
        Assert.False(StreamFlixSessionService.IsPrivateOrLoopbackIp(System.Net.IPAddress.Parse("fe80::1"), allowTailscaleCgnat: true));
        Assert.True(StreamFlixSessionService.IsTrustedReverseProxyConnection(System.Net.IPAddress.Parse("127.0.0.1")));
        Assert.True(StreamFlixSessionService.IsTrustedReverseProxyConnection(System.Net.IPAddress.Parse("172.18.0.2")));

        // 3. ExtractGuestPassCode / TryVerifyGuestPassForRedemption handles malformed percent-encoding cleanly without throwing
        var cfgGuest = new PluginConfiguration { EnableGuestPasses = true };
        Assert.False(StreamFlixSessionService.TryVerifyGuestPassForRedemption(cfgGuest, "/StreamFlix/Guest/%ZZinvalid", out _, out _));
    }

    [Fact]
    public void SecurityHardening_SiblingProfileRestrictionsWebhookPathAndMiddlewareGuards()
    {
        // 1. Webhook secret drops when topic/path changes on Ntfy shared host while preserving trailing slash normalization
        Assert.Equal(
            string.Empty,
            StreamFlixController.ResolveWebhookSecret(
                storedSecret: "tok_secret",
                suppliedSecret: "__KEEP__",
                clear: false,
                previousProvider: StreamFlixWebhookService.ProviderNtfy,
                previousUrl: "https://ntfy.sh/my-private-topic",
                nextProvider: StreamFlixWebhookService.ProviderNtfy,
                nextUrl: "https://ntfy.sh/attacker-topic"));
        Assert.Equal(
            "tok_secret",
            StreamFlixController.ResolveWebhookSecret(
                storedSecret: "tok_secret",
                suppliedSecret: "__KEEP__",
                clear: false,
                previousProvider: StreamFlixWebhookService.ProviderNtfy,
                previousUrl: "https://ntfy.sh/my-private-topic",
                nextProvider: StreamFlixWebhookService.ProviderNtfy,
                nextUrl: "https://ntfy.sh/my-private-topic/"));

        // 3. Middleware blocks Guest Pass user-account mutations and uses strict QuickConnect segment matching
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users/abc/Password"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/jellyfin/Users/abc/Configuration"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("DELETE", "/Users/abc/Images/Primary"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users/Password"));
        Assert.False(StreamFlixStartupFilter.IsUserAccountMutationRequest("GET", "/Users/abc/Images/Primary"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/UserImage"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("DELETE", "/jellyfin/UserImage"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users"));
        Assert.True(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users/" + Guid.NewGuid().ToString("N")));
        Assert.False(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users/AuthenticateByName"));
        Assert.False(StreamFlixStartupFilter.IsUserAccountMutationRequest("POST", "/Users/" + Guid.NewGuid().ToString("N") + "/FavoriteItems/" + Guid.NewGuid().ToString("N")));
        Assert.True(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("POST", "/jellyfin/QuickConnect/Authorize"));
        Assert.False(StreamFlixStartupFilter.IsQuickConnectAuthorizeRequest("POST", "/FakeQuickConnect/Authorize"));

        // 4. International teen/adult ratings blocked in Kids mode
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("IN:U/A 13+"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("R15"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("B15"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("18SX"));
        Assert.False(JellyfinCompat.IsKidsSafeOfficialRating("CAT III"));
        Assert.True(JellyfinCompat.IsKidsSafeOfficialRating("US:G / US:Rated G"));
    }

    [Fact]
    public void SecurityHardening_WatchPartyDeleteRoomRequiresHostEvenWhenOpenControl()
    {
        var hostUid = Guid.NewGuid();
        var otherUid = Guid.NewGuid();
        var host = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "p_host_" + Guid.NewGuid().ToString("N")[..8],
            OwnerScope = "user:" + hostUid.ToString("N"),
            JellyfinUserId = hostUid.ToString("N"),
            ProfileId = "prof_host",
            DisplayName = "Host",
        };
        var other = new StreamFlixWatchPartyService.ParticipantUpdateInput
        {
            ParticipantId = "p_other_" + Guid.NewGuid().ToString("N")[..8],
            OwnerScope = "user:" + otherUid.ToString("N"),
            JellyfinUserId = otherUid.ToString("N"),
            ProfileId = "prof_other",
            DisplayName = "Other Member",
        };

        var (created, err) = StreamFlixWatchPartyService.CreateRoom(
            new StreamFlixWatchPartyService.CreateRoomInput { Name = "Open Room", HostControlOnly = false },
            host);
        Assert.Null(err);
        Assert.NotNull(created);
        try
        {
            // Non-host, non-admin household member must NOT be allowed to delete even when HostControlOnly == false
            var (deleted, status, _) = StreamFlixWatchPartyService.DeleteRoom(created!.RoomId, other, isHouseholdAdmin: false, isGuestSession: false);
            Assert.False(deleted);
            Assert.Equal(403, status);

            // AreUsersInSameActiveRoom is false before joining and true once both are in the room
            Assert.False(StreamFlixWatchPartyService.AreUsersInSameActiveRoom(hostUid, otherUid));
            var (joined, joinErr) = StreamFlixWatchPartyService.JoinRoom(created.RoomId, other);
            Assert.Null(joinErr);
            Assert.NotNull(joined);
            Assert.True(StreamFlixWatchPartyService.AreUsersInSameActiveRoom(hostUid, otherUid));
        }
        finally
        {
            StreamFlixWatchPartyService.DeleteRoom(created!.RoomId, host, isHouseholdAdmin: true, isGuestSession: false);
        }
    }

    private static void WriteZipText(System.IO.Compression.ZipArchive zip, string entryName, string content)
    {
        var e = zip.CreateEntry(entryName);
        using var sw = new System.IO.StreamWriter(e.Open(), System.Text.Encoding.UTF8);
        sw.Write(content);
    }

    private static void WriteZipBytes(System.IO.Compression.ZipArchive zip, string entryName, byte[] data)
    {
        var e = zip.CreateEntry(entryName);
        using var s = e.Open();
        s.Write(data, 0, data.Length);
    }

    private static StreamFlixController CreateController(string scheme, string pathBase, string? cookieHeader = null)
    {
        var ctx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        ctx.Request.Scheme = scheme;
        ctx.Request.PathBase = pathBase;
        if (cookieHeader != null)
        {
            ctx.Request.Headers["Cookie"] = cookieHeader;
        }

        return new StreamFlixController(null!, null!, null!, null!, null!, null!, null!)
        {
            ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = ctx },
        };
    }

    private static string[] SetCookies(StreamFlixController controller)
        => controller.Response.Headers["Set-Cookie"].Select(v => v ?? string.Empty).ToArray();

    private static bool HasAttribute(string setCookie, string attribute)
        => setCookie.Split("; ").Skip(1).Contains(attribute, StringComparer.OrdinalIgnoreCase);
}
