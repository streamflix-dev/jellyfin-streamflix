using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Outbound webhook notification dispatcher supporting Discord, Ntfy, Gotify, and Pushover.
/// Every outbound TCP connection validates all resolved IPs against <see cref="StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp"/>
/// at socket-connect time (preventing SSRF and DNS rebinding), disables redirects and cookies, and never logs secrets or PII.
/// </summary>
public static class StreamFlixWebhookService
{
    public const string ProviderDiscord = "discord";
    public const string ProviderNtfy = "ntfy";
    public const string ProviderGotify = "gotify";
    public const string ProviderPushover = "pushover";

    public const string EventSeerrRequest = "seerr_request";
    public const string EventGuestPass = "guest_pass";
    public const string EventWatchParty = "watch_party";
    public const string EventDeviceLogin = "device_login";

    private const string PushoverApiEndpoint = "https://api.pushover.net/1/messages.json";

    private static readonly HashSet<string> AllowedDiscordHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "discord.com",
        "discordapp.com",
        "ptb.discord.com",
        "canary.discord.com",
    };

    /// <summary>Placeholder replacing the Discord webhook token path segment in admin-facing responses.</summary>
    public const string MaskedSecretSegment = "***";

    private const string DiscordWebhookPathMarker = "/api/webhooks/";

    private static readonly SemaphoreSlim DispatchGate = new(4, 4);

    // Separate pools so toggling the self-signed opt-in never reuses a connection validated under the other policy.
    private static readonly HttpClient StrictTlsHttpClient = CreateWebhookHttpClient(allowSelfSignedCerts: false);

    private static readonly HttpClient LanSelfSignedHttpClient = CreateWebhookHttpClient(allowSelfSignedCerts: true);

    public sealed record WebhookDispatchResult(bool Ok, int StatusCode, string Message);

    /// <summary>
    /// Masks the bearer token path segment of Discord webhook URLs (<c>/api/webhooks/{id}/{token}</c>) so admin-facing
    /// responses never echo it. Non-Discord URLs are returned unchanged.
    /// </summary>
    public static string MaskWebhookUrlForDisplay(string? url)
    {
        var clean = url ?? string.Empty;
        if (!Uri.TryCreate(clean, UriKind.Absolute, out var uri) || !AllowedDiscordHosts.Contains(uri.DnsSafeHost))
        {
            return clean;
        }

        var marker = clean.IndexOf(DiscordWebhookPathMarker, StringComparison.OrdinalIgnoreCase);
        var tokenSlash = marker < 0 ? -1 : clean.IndexOf('/', marker + DiscordWebhookPathMarker.Length);
        return tokenSlash < 0 || tokenSlash == clean.Length - 1
            ? clean
            : clean.Substring(0, tokenSlash + 1) + MaskedSecretSegment;
    }

    /// <summary>
    /// Resolves a submitted webhook URL: an unchanged masked URL keeps the stored URL; anything else is normalized.
    /// </summary>
    public static string ResolveSubmittedWebhookUrl(string? submitted, string? stored)
    {
        var trimmed = (submitted ?? string.Empty).Trim();
        var storedUrl = stored ?? string.Empty;
        var masked = MaskWebhookUrlForDisplay(storedUrl);
        return trimmed.Length > 0
            && !string.Equals(masked, storedUrl, StringComparison.Ordinal)
            && string.Equals(trimmed, masked, StringComparison.Ordinal)
            ? storedUrl
            : NormalizeWebhookUrl(trimmed);
    }

    /// <summary>Masks actor labels that look like email addresses (common with SSO auto-provisioned usernames).</summary>
    public static string SafeActorLabel(string? label, string fallback)
    {
        var clean = (label ?? string.Empty).Trim();
        if (clean.Length == 0)
        {
            return fallback;
        }

        return clean.Contains('@', StringComparison.Ordinal) ? StreamFlixSessionService.MaskEmail(clean) : clean;
    }

    public static string NormalizeProvider(string? raw)
    {
        var clean = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return clean switch
        {
            ProviderNtfy => ProviderNtfy,
            ProviderGotify => ProviderGotify,
            ProviderPushover => ProviderPushover,
            _ => ProviderDiscord,
        };
    }

    public static string NormalizeWebhookUrl(string? raw)
    {
        var trimmed = (raw ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Length > 512)
        {
            return string.Empty;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            return string.Empty;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return string.Empty;
        }

        if (!string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Fragment))
        {
            return string.Empty;
        }

        return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
    }

    public static bool IsConfigured(PluginConfiguration? config)
    {
        if (config == null || !config.EnableWebhookNotifications)
        {
            return false;
        }

        var provider = NormalizeProvider(config.WebhookProvider);
        if (provider == ProviderPushover)
        {
            return !string.IsNullOrWhiteSpace(config.WebhookSecretToken) && !string.IsNullOrWhiteSpace(config.WebhookSecondaryKey);
        }

        if (provider == ProviderGotify && string.IsNullOrWhiteSpace(config.WebhookSecretToken))
        {
            return false;
        }

        try
        {
            ResolveAndValidateTargetUri(provider, config.WebhookUrl, config.WebhookSecondaryKey);
            return true;
        }
        catch (Exception ex) when (ex is InvalidOperationException or UriFormatException)
        {
            return false;
        }
    }

    public static bool IsEventEnabled(PluginConfiguration config, string eventKind)
    {
        return eventKind switch
        {
            EventSeerrRequest => config.WebhookOnSeerrRequest,
            EventGuestPass => config.WebhookOnGuestPassRedeemed,
            EventWatchParty => config.WebhookOnWatchPartyCreated,
            EventDeviceLogin => config.WebhookOnNewDeviceLogin,
            _ => false,
        };
    }

    /// <summary>
    /// Validates and builds the target URI for the given webhook provider without exposing secrets in query strings.
    /// </summary>
    public static Uri ResolveAndValidateTargetUri(string provider, string? rawUrl, string? secondaryKey)
    {
        var normProvider = NormalizeProvider(provider);
        if (normProvider == ProviderPushover)
        {
            return new Uri(PushoverApiEndpoint, UriKind.Absolute);
        }

        var cleanUrl = NormalizeWebhookUrl(rawUrl);
        if (string.IsNullOrEmpty(cleanUrl) || !Uri.TryCreate(cleanUrl, UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException("Enter a valid http:// or https:// webhook URL (without embedded credentials or fragments).");
        }

        if (normProvider == ProviderDiscord)
        {
            if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || !AllowedDiscordHosts.Contains(uri.DnsSafeHost)
                || !uri.AbsolutePath.StartsWith("/api/webhooks/", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Discord webhooks must use an official https://discord.com/api/webhooks/... URL.");
            }

            return uri;
        }

        if (normProvider == ProviderGotify)
        {
            var path = uri.AbsolutePath.TrimEnd('/');
            var target = path.EndsWith("/message", StringComparison.OrdinalIgnoreCase)
                ? uri.ToString()
                : $"{uri.ToString().TrimEnd('/')}/message";
            return new Uri(target, UriKind.Absolute);
        }

        // Ntfy: if the admin supplied a base server URL plus a separate topic in SecondaryKey, append the sanitized topic segment.
        var cleanTopic = SanitizePathSegment(secondaryKey);
        if (!string.IsNullOrEmpty(cleanTopic)
            && (string.IsNullOrEmpty(uri.AbsolutePath) || uri.AbsolutePath == "/"))
        {
            return new Uri($"{uri.ToString().TrimEnd('/')}/{Uri.EscapeDataString(cleanTopic)}", UriKind.Absolute);
        }

        if (string.IsNullOrEmpty(uri.AbsolutePath) || uri.AbsolutePath == "/")
        {
            throw new InvalidOperationException("Ntfy URL must include a topic path (for example https://ntfy.sh/my-topic) or specify a Topic Name.");
        }

        return uri;
    }

    /// <summary>
    /// Fires a bounded, fire-and-forget webhook notification when enabled for <paramref name="eventKind"/>.
    /// Never blocks the caller and never throws.
    /// </summary>
    public static void DispatchEventBackground(
        PluginConfiguration? config,
        string eventKind,
        string title,
        string message,
        ILogger? logger = null)
    {
        if (config == null || !IsConfigured(config) || !IsEventEnabled(config, eventKind))
        {
            return;
        }

        var snapshot = new WebhookConfigSnapshot(
            Provider: NormalizeProvider(config.WebhookProvider),
            Url: config.WebhookUrl ?? string.Empty,
            SecretToken: config.WebhookSecretToken ?? string.Empty,
            SecondaryKey: config.WebhookSecondaryKey ?? string.Empty,
            BrandName: string.IsNullOrWhiteSpace(config.CustomBrandName) ? "StreamFlix" : config.CustomBrandName.Trim(),
            AccentHex: config.CustomAccentColor ?? "#E50914",
            AllowSelfSignedCerts: config.WebhookAllowSelfSignedCerts);

        _ = Task.Run(async () =>
        {
            if (!await DispatchGate.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false))
            {
                return;
            }

            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                var res = await SendNotificationInternalAsync(snapshot, title, message, eventKind, cts.Token).ConfigureAwait(false);
                if (!res.Ok)
                {
                    logger?.LogDebug(
                        "StreamFlix: outbound webhook ({Provider}, {Event}) returned HTTP {Status}: {Message}.",
                        snapshot.Provider,
                        eventKind,
                        res.StatusCode,
                        StreamFlixSessionService.SanitizeForLog(res.Message, 160));
                }
            }
            catch (Exception ex)
            {
                logger?.LogDebug(
                    ex,
                    "StreamFlix: outbound webhook ({Provider}, {Event}) failed.",
                    snapshot.Provider,
                    eventKind);
            }
            finally
            {
                DispatchGate.Release();
            }
        });
    }

    public static async Task<WebhookDispatchResult> SendTestNotificationAsync(
        string? provider,
        string? url,
        string? secretToken,
        string? secondaryKey,
        string? brandName,
        string? accentHex,
        bool allowSelfSignedCerts,
        CancellationToken cancellationToken)
    {
        var snapshot = new WebhookConfigSnapshot(
            Provider: NormalizeProvider(provider),
            Url: url ?? string.Empty,
            SecretToken: secretToken ?? string.Empty,
            SecondaryKey: secondaryKey ?? string.Empty,
            BrandName: string.IsNullOrWhiteSpace(brandName) ? "StreamFlix" : brandName.Trim(),
            AccentHex: string.IsNullOrWhiteSpace(accentHex) ? "#E50914" : accentHex.Trim(),
            AllowSelfSignedCerts: allowSelfSignedCerts);

        return await SendNotificationInternalAsync(
            snapshot,
            $"{snapshot.BrandName} Test Notification",
            "Outbound webhook delivery is configured and reachable from your Jellyfin server.",
            "test",
            cancellationToken).ConfigureAwait(false);
    }

    private static async Task<WebhookDispatchResult> SendNotificationInternalAsync(
        WebhookConfigSnapshot cfg,
        string rawTitle,
        string rawMessage,
        string eventKind,
        CancellationToken cancellationToken)
    {
        Uri targetUri;
        try
        {
            targetUri = ResolveAndValidateTargetUri(cfg.Provider, cfg.Url, cfg.SecondaryKey);
        }
        catch (InvalidOperationException ex)
        {
            return new WebhookDispatchResult(false, 400, ex.Message);
        }

        var safeTitle = SanitizeText(rawTitle, 140, cfg.BrandName);
        var safeMessage = SanitizeText(rawMessage, 1000, "StreamFlix server notification");

        using var req = BuildProviderRequest(cfg, targetUri, safeTitle, safeMessage, eventKind, out var validationError);
        if (req == null)
        {
            return new WebhookDispatchResult(false, 400, validationError ?? "Webhook configuration is incomplete.");
        }

        var client = cfg.AllowSelfSignedCerts ? LanSelfSignedHttpClient : StrictTlsHttpClient;
        try
        {
            using var resp = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false);
            var code = (int)resp.StatusCode;
            if (resp.IsSuccessStatusCode)
            {
                return new WebhookDispatchResult(true, code, $"Notification delivered (HTTP {code}).");
            }

            return new WebhookDispatchResult(false, code, $"Webhook endpoint responded with HTTP {code}.");
        }
        catch (InvalidOperationException ex)
        {
            return new WebhookDispatchResult(false, 400, ex.Message);
        }
        catch (HttpRequestException ex) when (ex.InnerException is InvalidOperationException blocked)
        {
            // SocketsHttpHandler wraps ConnectCallback (SSRF guard) rejections in HttpRequestException.
            return new WebhookDispatchResult(false, 400, blocked.Message);
        }
        catch (TaskCanceledException)
        {
            return new WebhookDispatchResult(false, 504, "Webhook request timed out.");
        }
        catch (Exception)
        {
            return new WebhookDispatchResult(false, 502, "Could not connect to the webhook endpoint.");
        }
    }

    private static HttpRequestMessage? BuildProviderRequest(
        WebhookConfigSnapshot cfg,
        Uri targetUri,
        string title,
        string message,
        string eventKind,
        out string? validationError)
    {
        var token = StripControlChars(cfg.SecretToken);
        if ((cfg.Provider is ProviderGotify or ProviderNtfy) && !IsPrintableAscii(token))
        {
            validationError = "Webhook access tokens may only contain printable ASCII characters.";
            return null;
        }

        validationError = null;
        var req = new HttpRequestMessage(HttpMethod.Post, targetUri);
        req.Headers.UserAgent.ParseAdd("Jellyfin-StreamFlix/1.0");

        if (cfg.Provider == ProviderDiscord)
        {
            var payload = new
            {
                username = SanitizeText(cfg.SecondaryKey, 64, cfg.BrandName),
                allowed_mentions = new { parse = Array.Empty<string>() },
                embeds = new[]
                {
                    new
                    {
                        title,
                        description = message,
                        color = ParseDiscordEmbedColor(cfg.AccentHex),
                        timestamp = DateTimeOffset.UtcNow.ToString("O"),
                        footer = new { text = $"{cfg.BrandName} · {eventKind}" },
                    },
                },
            };
            req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            return req;
        }

        if (cfg.Provider == ProviderGotify)
        {
            if (string.IsNullOrEmpty(token))
            {
                req.Dispose();
                validationError = "Gotify requires an Application Token.";
                return null;
            }

            req.Headers.TryAddWithoutValidation("X-Gotify-Key", token);
            var payload = new
            {
                title,
                message,
                priority = 5,
            };
            req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            return req;
        }

        if (cfg.Provider == ProviderPushover)
        {
            var userKey = StripControlChars(cfg.SecondaryKey);
            if (string.IsNullOrEmpty(token) || string.IsNullOrEmpty(userKey))
            {
                req.Dispose();
                validationError = "Pushover requires both an Application API Token and a User/Group Key.";
                return null;
            }

            req.Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["token"] = token,
                ["user"] = userKey,
                ["title"] = title,
                ["message"] = message,
            });
            return req;
        }

        // Ntfy: HTTP headers must be ASCII, so non-ASCII titles use RFC 2047 encoded-words (decoded natively by Ntfy).
        req.Headers.TryAddWithoutValidation("Title", EncodeHeaderValue(title));
        req.Headers.TryAddWithoutValidation("Priority", "default");
        req.Headers.TryAddWithoutValidation("Tags", "clapper");
        if (!string.IsNullOrEmpty(token))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        req.Content = new StringContent(message, Encoding.UTF8, "text/plain");
        return req;
    }

    private static HttpClient CreateWebhookHttpClient(bool allowSelfSignedCerts)
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            ConnectTimeout = TimeSpan.FromSeconds(5),

            // Reuses the DNS-rebinding-safe SSRF socket guard (blocks link-local, multicast, and cloud metadata IPs).
            ConnectCallback = StreamFlixSessionService.ConnectSafeExternalSocketAsync,
        };
        if (allowSelfSignedCerts)
        {
            // Self-signed acceptance stays scoped to private/LAN hosts.
            handler.SslOptions = new SslClientAuthenticationOptions
            {
                RemoteCertificateValidationCallback = (sender, _, _, errors) =>
                    StreamFlixSeerrService.IsSelfSignedCertPermittedForTarget((sender as SslStream)?.TargetHostName, true, errors),
            };
        }

        return new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(8),
            MaxResponseContentBufferSize = 256 * 1024,
        };
    }

    private static bool IsPrintableAscii(string value)
    {
        foreach (var ch in value)
        {
            if (ch < 0x20 || ch > 0x7E)
            {
                return false;
            }
        }

        return true;
    }

    internal static string EncodeHeaderValue(string value) =>
        IsPrintableAscii(value) ? value : $"=?UTF-8?B?{Convert.ToBase64String(Encoding.UTF8.GetBytes(value))}?=";

    private static int ParseDiscordEmbedColor(string? hex)
    {
        var clean = (hex ?? string.Empty).Trim().TrimStart('#');
        if (clean.Length == 3)
        {
            clean = $"{clean[0]}{clean[0]}{clean[1]}{clean[1]}{clean[2]}{clean[2]}";
        }

        return clean.Length == 6 && int.TryParse(clean, System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : 0xE50914;
    }

    private static string SanitizePathSegment(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var sb = new StringBuilder(Math.Min(64, raw.Length));
        foreach (var ch in raw.Trim())
        {
            if (char.IsLetterOrDigit(ch) || ch is '-' or '_' or '.')
            {
                sb.Append(ch);
                if (sb.Length >= 64)
                {
                    break;
                }
            }
        }

        var res = sb.ToString().Trim('.');
        return res.Contains("..", StringComparison.Ordinal) ? string.Empty : res;
    }

    private static string StripControlChars(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var sb = new StringBuilder(raw.Length);
        foreach (var ch in raw.Trim())
        {
            if (!char.IsControl(ch))
            {
                sb.Append(ch);
            }
        }

        return sb.ToString();
    }

    private static string SanitizeText(string? raw, int maxLen, string fallback)
    {
        var clean = StripControlChars(raw);
        if (string.IsNullOrWhiteSpace(clean))
        {
            return fallback;
        }

        return clean.Length > maxLen ? clean.Substring(0, maxLen).Trim() : clean;
    }

    private sealed record WebhookConfigSnapshot(
        string Provider,
        string Url,
        string SecretToken,
        string SecondaryKey,
        string BrandName,
        string AccentHex,
        bool AllowSelfSignedCerts);
}
