using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Services;

public static partial class StreamFlixSeerrService
{
    private static string NormalizeHexGuid(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        return raw.Trim().Replace("-", string.Empty, StringComparison.Ordinal).ToLowerInvariant();
    }

    private static string EncodeSeerrQueryParam(string value)
    {
        return Uri.EscapeDataString(value)
            .Replace("(", "%28", StringComparison.Ordinal)
            .Replace(")", "%29", StringComparison.Ordinal)
            .Replace("!", "%21", StringComparison.Ordinal)
            .Replace("*", "%2A", StringComparison.Ordinal);
    }

    internal static bool IsSelfSignedCertPermittedForTarget(string? targetHost, bool allowSelfSignedSetting, SslPolicyErrors sslPolicyErrors)
    {
        if (sslPolicyErrors == SslPolicyErrors.None)
        {
            return true;
        }

        if (!allowSelfSignedSetting || string.IsNullOrWhiteSpace(targetHost))
        {
            return false;
        }

        // Even when opt-in AllowSelfSignedSeerrCerts is enabled, restrict self-signed TLS acceptance strictly to private/loopback/local hosts
        var host = targetHost.Trim();
        if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
            || string.Equals(host, "host.docker.internal", StringComparison.OrdinalIgnoreCase)
            || !host.Contains('.', StringComparison.Ordinal)
            || host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".lan", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return IPAddress.TryParse(host, out var ip) && IsPrivateOrLoopbackIp(ip);
    }

    private static bool ValidateSeerrCertificate(object sender, X509Certificate? certificate, X509Chain? chain, SslPolicyErrors sslPolicyErrors)
    {
        if (sslPolicyErrors == SslPolicyErrors.None)
        {
            return true;
        }

        var allowSelfSigned = Plugin.Instance?.Configuration?.AllowSelfSignedSeerrCerts ?? false;
        var targetHost = (sender as SslStream)?.TargetHostName;
        return IsSelfSignedCertPermittedForTarget(targetHost, allowSelfSigned, sslPolicyErrors);
    }

    private static bool IsPrivateOrLoopbackIp(IPAddress rawIp)
    {
        var ip = rawIp.IsIPv4MappedToIPv6 ? rawIp.MapToIPv4() : rawIp;
        if (IPAddress.IsLoopback(ip))
        {
            return true;
        }

        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            return b[0] == 10
                || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 100 && b[1] >= 64 && b[1] <= 127); // Tailscale / CGNAT
        }

        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = ip.GetAddressBytes();
            return (b[0] & 0xfe) == 0xfc; // ULA fc00::/7
        }

        return false;
    }

    public static async Task ValidateSafeSeerrBaseUrlAsync(string rawBaseUrl, CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(rawBaseUrl, UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException("Seerr URL must be a valid http:// or https:// address.");
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Only http:// or https:// Seerr URLs are supported.");
        }

        if (!string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new InvalidOperationException("Seerr URL must not embed credentials, query parameters, or URL fragments.");
        }

        await ResolveAndValidateHostAddressesAsync(uri.DnsSafeHost, cancellationToken).ConfigureAwait(false);
    }

    private static async Task<IPAddress[]> ResolveAndValidateHostAddressesAsync(string host, CancellationToken cancellationToken)
    {
        if (IPAddress.TryParse(host, out var literalIp))
        {
            var norm = literalIp.IsIPv4MappedToIPv6 ? literalIp.MapToIPv4() : literalIp;
            if (StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(norm))
            {
                throw new InvalidOperationException("Seerr target IP is blocked by SSRF security policy.");
            }

            return new[] { norm };
        }

        if (DnsCache.TryGetValue(host, out var cached) && cached.ExpiresAtUtc > DateTime.UtcNow && cached.Addresses.Length > 0)
        {
            return cached.Addresses;
        }

        var rawAddrs = await Dns.GetHostAddressesAsync(host, cancellationToken).ConfigureAwait(false);
        if (rawAddrs.Length == 0)
        {
            throw new InvalidOperationException($"Could not resolve Seerr host '{host}'.");
        }

        var ordered = new List<IPAddress>(rawAddrs.Length);
        foreach (var rawIp in rawAddrs)
        {
            var ip = rawIp.IsIPv4MappedToIPv6 ? rawIp.MapToIPv4() : rawIp;
            if (StreamFlixSessionService.IsBlockedLinkLocalOrMetadataIp(ip))
            {
                throw new InvalidOperationException("Seerr target IP is blocked by SSRF security policy.");
            }

            ordered.Add(ip);
        }

        var sorted = ordered
            .OrderBy(a => a.AddressFamily == AddressFamily.InterNetwork ? 0 : 1)
            .ToArray();

        PruneBoundedSeerrCache(DnsCache, 128, v => v.ExpiresAtUtc);
        DnsCache[host] = new CachedHostAddresses(sorted, DateTime.UtcNow.AddMinutes(2));
        return sorted;
    }

    private static async ValueTask<Stream> ConnectSeerrSocketAsync(SocketsHttpConnectionContext context, CancellationToken cancellationToken)
    {
        var host = context.DnsEndPoint.Host;
        var port = context.DnsEndPoint.Port;
        var addresses = await ResolveAndValidateHostAddressesAsync(host, cancellationToken).ConfigureAwait(false);

        Exception? lastEx = null;
        var sawConnectionRefused = false;

        foreach (var ip in addresses)
        {
            var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp)
            {
                NoDelay = true,
            };

            try
            {
                using var perIpCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                perIpCts.CancelAfter(TimeSpan.FromMilliseconds(2500));
                await socket.ConnectAsync(new IPEndPoint(ip, port), perIpCts.Token).ConfigureAwait(false);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (Exception ex)
            {
                socket.Dispose();
                if (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }

                if (ex is SocketException se && se.SocketErrorCode == SocketError.ConnectionRefused)
                {
                    sawConnectionRefused = true;
                }

                lastEx = ex;
            }
        }

        if (sawConnectionRefused
            && (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) || string.Equals(host, "127.0.0.1", StringComparison.Ordinal)))
        {
            try
            {
                var dockerHostIps = await ResolveAndValidateHostAddressesAsync("host.docker.internal", cancellationToken).ConfigureAwait(false);
                foreach (var dip in dockerHostIps)
                {
                    var dSocket = new Socket(dip.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                    try
                    {
                        using var dCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                        dCts.CancelAfter(TimeSpan.FromMilliseconds(2000));
                        await dSocket.ConnectAsync(new IPEndPoint(dip, port), dCts.Token).ConfigureAwait(false);
                        return new NetworkStream(dSocket, ownsSocket: true);
                    }
                    catch
                    {
                        dSocket.Dispose();
                    }
                }
            }
            catch
            {
            }
        }

        throw lastEx ?? new SocketException((int)SocketError.HostUnreachable);
    }

    private static async Task<HttpResponseMessage> SendSeerrWithCircuitBreakerAsync(
        HttpMethod method,
        string url,
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        string? jsonBody,
        CancellationToken cancellationToken)
    {
        try
        {
            var resp = await SendSeerrAsync(method, url, apiKey, apiUserHeader, jsonBody, cancellationToken).ConfigureAwait(false);
            if (string.Equals(_unreachableBaseUrl, baseUrl, StringComparison.OrdinalIgnoreCase))
            {
                Interlocked.Exchange(ref _unreachableUntilTicks, 0);
            }

            return resp;
        }
        catch (HttpRequestException)
        {
            MarkTemporarilyUnreachable(baseUrl);
            throw;
        }
        catch (SocketException)
        {
            MarkTemporarilyUnreachable(baseUrl);
            throw;
        }
    }

    private static async Task<HttpResponseMessage> SendSeerrAsync(
        HttpMethod method,
        string url,
        string apiKey,
        string? apiUserHeader,
        string? jsonBody,
        CancellationToken cancellationToken)
    {
        var currentUri = new Uri(url, UriKind.Absolute);
        var initialHost = currentUri.DnsSafeHost;
        var initialWasHttps = string.Equals(currentUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);

        for (var hop = 0; hop <= 3; hop++)
        {
            using var req = new HttpRequestMessage(method, currentUri);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

            var isTrustedSameHost = string.Equals(currentUri.DnsSafeHost, initialHost, StringComparison.OrdinalIgnoreCase)
                || string.Equals(currentUri.DnsSafeHost, "www." + initialHost, StringComparison.OrdinalIgnoreCase)
                || string.Equals("www." + currentUri.DnsSafeHost, initialHost, StringComparison.OrdinalIgnoreCase);
            var schemeSafeForCredentials = !initialWasHttps
                || string.Equals(currentUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);

            if (isTrustedSameHost && schemeSafeForCredentials && !string.IsNullOrEmpty(apiKey))
            {
                req.Headers.TryAddWithoutValidation("X-Api-Key", apiKey);
                if (!string.IsNullOrEmpty(apiUserHeader))
                {
                    req.Headers.TryAddWithoutValidation("X-Api-User", apiUserHeader);
                }
            }

            if (jsonBody != null && (method == HttpMethod.Post || method == HttpMethod.Put))
            {
                req.Content = new StringContent(jsonBody, Encoding.UTF8, "application/json");
            }

            var resp = await SeerrHttp.SendAsync(req, HttpCompletionOption.ResponseContentRead, cancellationToken).ConfigureAwait(false);
            var code = (int)resp.StatusCode;
            if (code is not (301 or 302 or 303 or 307 or 308) || resp.Headers.Location == null || hop == 3)
            {
                return resp;
            }

            var loc = resp.Headers.Location;
            resp.Dispose();

            var nextUri = loc.IsAbsoluteUri ? loc : new Uri(currentUri, loc);
            if (!string.Equals(nextUri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                && !string.Equals(nextUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Seerr redirect pointed to an unsupported URL scheme.");
            }

            if (initialWasHttps && !string.Equals(nextUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Seerr redirected from HTTPS to HTTP; refusing to downgrade TLS connection.");
            }

            await ResolveAndValidateHostAddressesAsync(nextUri.DnsSafeHost, cancellationToken).ConfigureAwait(false);

            // Never silently turn a POST/DELETE API mutation into a GET on redirect; if redirected off-host, reject explicitly
            var nextTrusted = string.Equals(nextUri.DnsSafeHost, initialHost, StringComparison.OrdinalIgnoreCase)
                || string.Equals(nextUri.DnsSafeHost, "www." + initialHost, StringComparison.OrdinalIgnoreCase)
                || string.Equals("www." + nextUri.DnsSafeHost, initialHost, StringComparison.OrdinalIgnoreCase);
            if (!nextTrusted && method != HttpMethod.Get)
            {
                throw new InvalidOperationException($"Seerr redirected API request to a different host ('{nextUri.DnsSafeHost}'). Update your Seerr URL in StreamFlix settings.");
            }

            currentUri = nextUri;
        }

        throw new InvalidOperationException("Too many redirects from Seerr.");
    }

    private static bool IsTemporarilyUnreachable(string baseUrl)
    {
        var until = Interlocked.Read(ref _unreachableUntilTicks);
        return until > DateTime.UtcNow.Ticks && string.Equals(_unreachableBaseUrl, baseUrl, StringComparison.OrdinalIgnoreCase);
    }

    private static void MarkTemporarilyUnreachable(string baseUrl)
    {
        _unreachableBaseUrl = baseUrl;
        Interlocked.Exchange(ref _unreachableUntilTicks, DateTime.UtcNow.AddSeconds(12).Ticks);
    }

    private static void PruneBoundedSeerrCache<TValue>(
        ConcurrentDictionary<string, TValue> map,
        int maxEntries,
        Func<TValue, DateTime> getExpiresUtc)
    {
        if (map.Count < maxEntries)
        {
            return;
        }

        var now = DateTime.UtcNow;
        foreach (var kv in map)
        {
            if (getExpiresUtc(kv.Value) <= now)
            {
                map.TryRemove(kv.Key, out _);
            }
        }

        if (map.Count >= maxEntries)
        {
            var excess = Math.Max(16, (map.Count - maxEntries) + (maxEntries / 4));
            foreach (var oldestKey in map.OrderBy(kv => getExpiresUtc(kv.Value)).Take(excess).Select(kv => kv.Key).ToList())
            {
                map.TryRemove(oldestKey, out _);
            }
        }
    }

    private static void PruneSearchCacheIfNeeded() =>
        PruneBoundedSeerrCache(SearchCache, 256, v => v.ExpiresAtUtc);

    internal static void StoreCachedMediaMeta(
        string mediaType,
        int tmdbId,
        string title,
        string year,
        string posterUrl,
        string backdropUrl,
        int? tvdbId,
        bool isAdult,
        bool isMatureForKids)
    {
        if (tmdbId <= 0 || string.IsNullOrEmpty(title))
        {
            return;
        }

        PruneBoundedSeerrCache(MediaMetaCache, 1024, v => v.ExpiresAtUtc);

        var key = $"{mediaType}:{tmdbId.ToString(CultureInfo.InvariantCulture)}";
        MediaMetaCache.TryGetValue(key, out var existing);
        MediaMetaCache[key] = new CachedMediaMeta(
            Title: title,
            Year: !string.IsNullOrEmpty(year) ? year : (existing?.Year ?? string.Empty),
            PosterUrl: !string.IsNullOrEmpty(posterUrl) ? posterUrl : (existing?.PosterUrl ?? string.Empty),
            BackdropUrl: !string.IsNullOrEmpty(backdropUrl) ? backdropUrl : (existing?.BackdropUrl ?? string.Empty),
            TvdbId: tvdbId ?? existing?.TvdbId,
            IsAdult: isAdult || existing?.IsAdult == true,
            IsMatureForKids: isMatureForKids || existing?.IsMatureForKids == true,
            ExpiresAtUtc: DateTime.UtcNow.AddMinutes(60));
    }

    internal static bool TryGetCachedMediaMetaFlags(string mediaType, int tmdbId, out bool isAdult, out bool isMatureForKids)
    {
        isAdult = false;
        isMatureForKids = false;
        if (tmdbId <= 0 || string.IsNullOrWhiteSpace(mediaType))
        {
            return false;
        }

        var key = $"{mediaType.Trim().ToLowerInvariant()}:{tmdbId.ToString(CultureInfo.InvariantCulture)}";
        if (MediaMetaCache.TryGetValue(key, out var cached) && cached.ExpiresAtUtc > DateTime.UtcNow)
        {
            isAdult = cached.IsAdult;
            isMatureForKids = cached.IsMatureForKids;
            return true;
        }

        return false;
    }

    private static (bool IsDownloading, int? ProgressPercent) ExtractDownloadProgress(JsonElement mediaObj)
    {
        if (mediaObj.ValueKind != JsonValueKind.Object)
        {
            return (false, null);
        }

        long totalSize = 0;
        long totalLeft = 0;
        var hasAnyItem = false;

        foreach (var propName in new[] { "downloadStatus", "downloadStatus4k" })
        {
            if (!mediaObj.TryGetProperty(propName, out var arr) || arr.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (var item in arr.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object)
                {
                    continue;
                }

                hasAnyItem = true;
                var size = JsonLong(item, "size");
                var left = JsonLong(item, "sizeLeft");
                if (size > 0)
                {
                    totalSize += size;
                    totalLeft += Math.Clamp(left, 0, size);
                }
            }
        }

        if (!hasAnyItem)
        {
            return (false, null);
        }

        if (totalSize > 0)
        {
            var pct = (int)Math.Clamp(Math.Round((1.0 - ((double)totalLeft / totalSize)) * 100.0), 0, 100);
            return (true, pct);
        }

        return (true, null);
    }

    private static readonly HashSet<string> KidsBlockedGenreNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Horror",
        "Thriller",
        "Crime",
        "War",
    };

    private static bool HasMatureDetailGenres(JsonElement root)
    {
        if (HasMatureTmdbGenre(root))
        {
            return true;
        }

        if (root.TryGetProperty("genres", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var g in gArr.EnumerateArray())
            {
                var gid = JsonInt(g, "id", 0);
                var gName = JsonStr(g, "name").Trim();
                if (KidsBlockedTmdbGenres.Contains(gid) || KidsBlockedGenreNames.Contains(gName))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static string BuildSafeTmdbImageUrl(string rawPath, string sizeBucket)
    {
        var trimmed = (rawPath ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(trimmed) || !SafeTmdbImagePathRegex.IsMatch(trimmed))
        {
            return string.Empty;
        }

        return $"https://image.tmdb.org/t/p/{sizeBucket}{trimmed}";
    }

    private static bool HasMatureTmdbGenre(JsonElement el)
    {
        if (!el.TryGetProperty("genreIds", out var arr) || arr.ValueKind != JsonValueKind.Array)
        {
            return false;
        }

        foreach (var item in arr.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.Number && item.TryGetInt32(out var gid) && KidsBlockedTmdbGenres.Contains(gid))
            {
                return true;
            }
        }

        return false;
    }

    private static string? ExtractSeerrError(string? body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var msg = FirstNonEmpty(JsonStr(root, "message"), JsonStr(root, "error"));
            if (root.TryGetProperty("errors", out var errs) && errs.ValueKind == JsonValueKind.Array)
            {
                foreach (var eEl in errs.EnumerateArray())
                {
                    var sub = eEl.ValueKind == JsonValueKind.String ? eEl.GetString() : JsonStr(eEl, "message");
                    if (!string.IsNullOrWhiteSpace(sub))
                    {
                        msg = string.IsNullOrWhiteSpace(msg) ? sub! : $"{msg} ({sub})";
                        break;
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(msg))
            {
                return msg.Length > 220 ? msg.Substring(0, 220) : msg;
            }
        }
        catch
        {
        }

        return null;
    }

    private static string JsonStr(JsonElement obj, string propName)
    {
        if (obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(propName, out var prop))
        {
            return prop.ValueKind switch
            {
                JsonValueKind.String => prop.GetString() ?? string.Empty,
                JsonValueKind.Number => prop.GetRawText(),
                _ => string.Empty,
            };
        }

        return string.Empty;
    }

    private static int JsonInt(JsonElement obj, string propName, int fallback = 0)
    {
        if (obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(propName, out var prop))
        {
            if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt32(out var v))
            {
                return v;
            }

            if (prop.ValueKind == JsonValueKind.String && int.TryParse(prop.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var sv))
            {
                return sv;
            }
        }

        return fallback;
    }

    private static long JsonLong(JsonElement obj, string propName, long fallback = 0)
    {
        if (obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(propName, out var prop))
        {
            if (prop.ValueKind == JsonValueKind.Number && prop.TryGetInt64(out var v))
            {
                return v;
            }

            if (prop.ValueKind == JsonValueKind.String && long.TryParse(prop.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var sv))
            {
                return sv;
            }
        }

        return fallback;
    }

    private static double JsonDouble(JsonElement obj, string propName)
    {
        if (obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(propName, out var prop) && prop.ValueKind == JsonValueKind.Number && prop.TryGetDouble(out var d))
        {
            return d;
        }

        return 0;
    }

    private static bool JsonBool(JsonElement obj, string propName)
    {
        if (obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(propName, out var prop))
        {
            return prop.ValueKind == JsonValueKind.True;
        }

        return false;
    }

    private static string FirstNonEmpty(params string?[] vals)
    {
        foreach (var v in vals)
        {
            if (!string.IsNullOrWhiteSpace(v))
            {
                return v.Trim();
            }
        }

        return string.Empty;
    }
}
