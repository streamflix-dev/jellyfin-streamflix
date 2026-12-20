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
