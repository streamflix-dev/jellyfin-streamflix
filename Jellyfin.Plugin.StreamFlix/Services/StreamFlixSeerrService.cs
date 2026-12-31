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
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Full-compatibility server-side client for Seerr, Jellyseerr, and Overseerr (<c>/api/v1</c>).
/// Handles IPv4-preferred socket transport, Docker localhost bridging, safe same-host POST/DELETE redirects,
/// deleted-user-#1 X-Api-User recovery, per-profile Seerr user attribution &amp; permission enforcement,
/// Radarr/Sonarr un-defaulted &amp; 4K server auto-selection, and instant search/metadata caching.
/// </summary>
public static partial class StreamFlixSeerrService
{
    private const long MaxSeerrHttpResponseBytes = 2L * 1024 * 1024;

    private static readonly HttpClient SeerrHttp = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate | DecompressionMethods.Brotli,
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(4), // Safely under Node.js 5s keepAliveTimeout
        ConnectTimeout = TimeSpan.FromSeconds(4),
        ConnectCallback = ConnectSeerrSocketAsync,
        SslOptions = new SslClientAuthenticationOptions
        {
            RemoteCertificateValidationCallback = ValidateSeerrCertificate,
        },
    })
    {
        // Finite per-request ceiling so a hung Seerr can never stall callers that pass no deadline of their own;
        // shorter per-call linked CTS budgets (e.g. the 22s request list) still apply first.
        Timeout = TimeSpan.FromSeconds(25),
        MaxResponseContentBufferSize = MaxSeerrHttpResponseBytes,
        DefaultRequestVersion = HttpVersion.Version11,
        DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower,
    };

    private static readonly Regex SafeImdbIdRegex = new(
        @"^tt\d{5,12}$",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex SafeYouTubeKeyRegex = new(
        @"^[A-Za-z0-9_-]{11}$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex SafeTmdbImagePathRegex = new(
        @"^/[a-zA-Z0-9._-]+$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));

    private static readonly ConcurrentDictionary<string, CachedHostAddresses> DnsCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedSeerrApiUserContext> ApiUserContextCache = new(StringComparer.Ordinal);
    private static readonly ConcurrentDictionary<string, CachedSeerrUsers> UsersCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedServiceServers> ServersCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedPublicSettings> PublicSettingsCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedMediaMeta> MediaMetaCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedSearchResult> SearchCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedRequestsResult> RecentRequestsCache = new(StringComparer.OrdinalIgnoreCase);

    private static string _unreachableBaseUrl = string.Empty;
    private static long _unreachableUntilTicks;

    private sealed record CachedHostAddresses(IPAddress[] Addresses, DateTime ExpiresAtUtc);

    private sealed record CachedSeerrApiUserContext(string? ApiUserHeader, int AdminUserId, DateTime ExpiresAtUtc, bool Verified = true);

    private sealed record SeerrUserSummary(int Id, string JellyfinUserIdNorm, string Username, string Email, int Permissions);

    private sealed record CachedSeerrUsers(List<SeerrUserSummary> Users, DateTime ExpiresAtUtc);

    private sealed record CachedServiceServers(List<SeerrServiceServer> Servers, DateTime ExpiresAtUtc);

    private sealed record CachedPublicSettings(bool PartialRequestsEnabled, DateTime ExpiresAtUtc);

    private sealed record CachedMediaMeta(
        string Title,
        string Year,
        string PosterUrl,
        string BackdropUrl,
        int? TvdbId,
        bool IsAdult,
        bool IsMatureForKids,
        DateTime ExpiresAtUtc);

    private sealed record CachedSearchResult(List<SeerrMediaItem> Items, DateTime ExpiresAtUtc);

    private sealed record CachedRequestsResult(List<SeerrRequestEntry> Entries, DateTime ExpiresAtUtc);

    public sealed record SeerrDiagnosticCheck(string Status, string Label, string Detail);

    public sealed record SeerrServiceServer(
        int Id,
        string Name,
        bool Is4k,
        bool IsDefault,
        int ActiveProfileId,
        string ActiveDirectory);

    public sealed record SeerrMediaItem(
        int TmdbId,
        string MediaType,
        string Title,
        string Year,
        string Overview,
        double Rating,
        string PosterUrl,
        string BackdropUrl,
        int MediaStatus,
        string StatusLabel,
        int? DownloadProgress,
        string? JellyfinMediaId);

    public sealed record SeerrSeasonItem(
        int SeasonNumber,
        string Name,
        int EpisodeCount,
        string Year,
        int Status,
        string StatusLabel);

    public sealed record SeerrMediaDetail(
        int TmdbId,
        string MediaType,
        string Title,
        string Tagline,
        string Year,
        int RuntimeMinutes,
        double Rating,
        List<string> Genres,
        string Overview,
        string PosterUrl,
        string BackdropUrl,
        int MediaStatus,
        int MediaStatus4k,
        string StatusLabel,
        int? DownloadProgress,
        int? ActiveRequestId,
        string? JellyfinMediaId,
        bool PartialRequestsEnabled,
        List<SeerrSeasonItem> Seasons,
        List<SeerrServiceServer> Servers,
        int? TvdbId = null,
        List<SeerrNamedId>? GenreItems = null,
        List<SeerrNamedId>? Studios = null,
        SeerrNamedId? Collection = null,
        List<SeerrNamedId>? Cast = null,
        string? TrailerKey = null,
        string? ImdbId = null);

    public sealed record SeerrRequestEntry(
        int RequestId,
        int TmdbId,
        string MediaType,
        string Title,
        string Year,
        string PosterUrl,
        string BackdropUrl,
        int RequestStatus,
        int MediaStatus,
        string StatusKey,
        string StatusLabel,
        int? DownloadProgress,
        List<int> Seasons,
        string CreatedAt,
        string? JellyfinMediaId,
        int? RequestedByUserId = null,
        bool CanCancel = true);

    public sealed record SeerrSubmitResult(
        bool Ok,
        int? RequestId,
        int MediaStatus,
        string StatusLabel,
        string Message);

    public static bool IsConfigured(PluginConfiguration config)
    {
        return config.EnableSeerr
            && !string.IsNullOrWhiteSpace(config.SeerrUrl)
            && !string.IsNullOrWhiteSpace(config.SeerrApiKey);
    }

    public static void ResetTransientCaches()
    {
        Interlocked.Exchange(ref _unreachableUntilTicks, 0);
        _unreachableBaseUrl = string.Empty;
        DnsCache.Clear();
        ApiUserContextCache.Clear();
        UsersCache.Clear();
        ServersCache.Clear();
        PublicSettingsCache.Clear();
        SearchCache.Clear();
        RecentRequestsCache.Clear();
        ResetDiscoverCaches();
    }

    public static string NormalizeBaseUrl(string? rawUrl)
    {
        var s = (rawUrl ?? string.Empty).Trim().TrimEnd('/');
        if (s.EndsWith("/api/v1", StringComparison.OrdinalIgnoreCase))
        {
            s = s.Substring(0, s.Length - 7).TrimEnd('/');
        }

        return s;
    }

    public static int NormalizeMediaStatus(int rawStatus)
    {
        // Seerr / Jellyseerr MediaStatus: 1=Unknown, 2=Pending, 3=Processing, 4=PartiallyAvailable, 5=Available, 6=Blocklisted, 7=Deleted
        if (rawStatus <= 0 || rawStatus == 7)
        {
            return 1;
        }

        return Math.Clamp(rawStatus, 1, 6);
    }

    public static string MapStatusLabel(int status) => NormalizeMediaStatus(status) switch
    {
        2 => "Pending",
        3 => "Processing",
        4 => "Partially Available",
        5 => "Available",
        6 => "Unavailable",
        _ => "Not Requested",
    };

    public static async Task<(string Status, string Summary, List<SeerrDiagnosticCheck> Checks)> TestConnectionAsync(
        string? rawUrl,
        string? rawApiKey,
        CancellationToken cancellationToken = default)
    {
        ResetTransientCaches();

        var checks = new List<SeerrDiagnosticCheck>();
        var baseUrl = NormalizeBaseUrl(rawUrl);
        var apiKey = (rawApiKey ?? string.Empty).Trim();

        if (string.IsNullOrEmpty(baseUrl))
        {
            checks.Add(new("error", "Seerr URL", "Enter your Seerr / Jellyseerr URL (e.g. http://127.0.0.1:5055 or https://requests.example.com)."));
        }
        else
        {
            try
            {
                await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
                checks.Add(new("ok", "Seerr URL", $"Base URL validated ({baseUrl})."));
            }
            catch (Exception ex)
            {
                checks.Add(new("error", "Seerr URL", ex.Message));
            }
        }

        if (string.IsNullOrEmpty(apiKey))
        {
            checks.Add(new("error", "API Key", "Paste your Seerr / Jellyseerr API Key (found in Seerr → Settings → General → API Key)."));
        }
        else if (apiKey.Length < 16)
        {
            checks.Add(new("warn", "API Key", "API key looks unusually short — verify you copied the full key from Seerr → Settings → General."));
        }
        else
        {
            checks.Add(new("ok", "API Key format", "API key provided (stored server-side only)."));
        }

        if (checks.All(c => c.Status != "error"))
        {
            try
            {
                using var statusResp = await SendSeerrAsync(HttpMethod.Get, baseUrl + "/api/v1/status", apiKey, null, null, cancellationToken).ConfigureAwait(false);
                if (!statusResp.IsSuccessStatusCode)
                {
                    checks.Add(new("error", "Server Reachability", $"Seerr /api/v1/status returned HTTP {(int)statusResp.StatusCode}. Check the URL and port."));
                }
                else
                {
                    var body = await statusResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
                    using var doc = JsonDocument.Parse(body);
                    var ver = JsonStr(doc.RootElement, "version");
                    checks.Add(new("ok", "Server Reachability", string.IsNullOrEmpty(ver)
                        ? "Connected to Seerr /api/v1/status."
                        : $"Connected to Seerr v{ver}."));

                    var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);
                    if (apiCtx != null)
                    {
                        var extra = apiCtx.ApiUserHeader != null ? $" (auto-bound to Seerr admin user #{apiCtx.AdminUserId})" : string.Empty;
                        checks.Add(new("ok", "API Key Authentication", $"API key verified against Seerr{extra}."));

                        var radarr = await GetServiceServersAsync(baseUrl, apiKey, apiCtx.ApiUserHeader, "movie", cancellationToken).ConfigureAwait(false);
                        var sonarr = await GetServiceServersAsync(baseUrl, apiKey, apiCtx.ApiUserHeader, "tv", cancellationToken).ConfigureAwait(false);
                        checks.Add(new(
                            radarr.Count + sonarr.Count > 0 ? "ok" : "warn",
                            "Radarr / Sonarr Services",
                            radarr.Count + sonarr.Count > 0
                                ? $"Detected {radarr.Count} Radarr and {sonarr.Count} Sonarr server(s) in Seerr."
                                : "Connected, but no Radarr or Sonarr server is configured in Seerr yet (requests will stay Pending until configured)."));
                    }
                    else
                    {
                        checks.Add(new("error", "API Key Authentication", "Seerr rejected the API key (HTTP 401/403). Copy the Main API Key from Seerr → Settings → General → API Key."));
                    }
                }
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                checks.Add(new("error", "Server Reachability", "Connection to Seerr timed out. Verify the host/IP and port are reachable from the Jellyfin server."));
            }
            catch (Exception ex)
            {
                checks.Add(new("error", "Server Reachability", $"Could not connect to Seerr: {ex.Message}"));
            }
        }

        var hasErr = checks.Any(c => c.Status == "error");
        var hasWarn = checks.Any(c => c.Status == "warn");
        var overall = hasErr ? "error" : (hasWarn ? "warn" : "ok");
        var summary = hasErr
            ? "Seerr connection test failed — review the checks below."
            : (hasWarn
                ? "Connected to Seerr with warnings."
                : "Seerr connection & API key verified! Save settings to enable search requests.");

        return (overall, summary, checks);
    }

    public static async Task<List<SeerrMediaItem>> SearchAsync(
        PluginConfiguration config,
        string query,
        bool isKidsProfile,
        CancellationToken cancellationToken = default)
    {
        var items = new List<SeerrMediaItem>();
        var q = (query ?? string.Empty).Trim();
        if (q.Length < 2 || !IsConfigured(config))
        {
            return items;
        }

        if (q.Length > 100)
        {
            q = q.Substring(0, 100).Trim();
        }

        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        var cacheKey = $"{baseUrl}|{(isKidsProfile ? "1" : "0")}|{q.ToLowerInvariant()}";
        if (SearchCache.TryGetValue(cacheKey, out var cachedSearch) && cachedSearch.ExpiresAtUtc > DateTime.UtcNow)
        {
            return cachedSearch.Items;
        }

        if (IsTemporarilyUnreachable(baseUrl))
        {
            throw new InvalidOperationException("Seerr is temporarily unreachable — retrying shortly.");
        }

        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);

        // Support direct external ID searches (tmdb:157336, imdb:tt0816692, tvdb:81189, bare tt0816692)
        var extQuery = TryParseExternalIdQuery(q);
        if (extQuery != null)
        {
            var resolved = await ResolveExternalIdCoreAsync(baseUrl, apiKey, apiCtx?.ApiUserHeader, extQuery, isKidsProfile, cancellationToken).ConfigureAwait(false);
            PruneSearchCacheIfNeeded();
            SearchCache[cacheKey] = new CachedSearchResult(resolved, DateTime.UtcNow.AddSeconds(75));
            return resolved;
        }

        // Match Seerr's own encodeURIExtraParams (encoding parentheses, !, * cleanly and letting Seerr apply its configured locale)
        var url = $"{baseUrl}/api/v1/search?page=1&query={EncodeSeerrQueryParam(q)}";
        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiCtx?.ApiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Seerr search returned HTTP {(int)resp.StatusCode}.");
        }

        var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        using var doc = JsonDocument.Parse(raw);
        if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
        {
            return items;
        }

        foreach (var el in results.EnumerateArray())
        {
            if (TryParseSeerrMediaItem(el, isKidsProfile, null, out var parsed))
            {
                items.Add(parsed);
                if (items.Count >= 24)
                {
                    break;
                }
            }
        }

        PruneSearchCacheIfNeeded();
        SearchCache[cacheKey] = new CachedSearchResult(items, DateTime.UtcNow.AddSeconds(75));
        return items;
    }

    public static async Task<SeerrMediaDetail> GetMediaDetailsAsync(
        PluginConfiguration config,
        string mediaType,
        int tmdbId,
        CancellationToken cancellationToken = default,
        bool isKidsProfile = false)
    {
        if (tmdbId <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(tmdbId));
        }

        var cleanType = (mediaType ?? string.Empty).Trim().ToLowerInvariant() == "tv" ? "tv" : "movie";
        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);

        var detailUrl = $"{baseUrl}/api/v1/{cleanType}/{tmdbId.ToString(CultureInfo.InvariantCulture)}";
        var detailTask = SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, detailUrl, baseUrl, apiKey, apiCtx?.ApiUserHeader, null, cancellationToken);
        var serversTask = GetServiceServersAsync(baseUrl, apiKey, apiCtx?.ApiUserHeader, cleanType, cancellationToken);
        var publicSettingsTask = GetPublicSettingsAsync(baseUrl, apiKey, apiCtx?.ApiUserHeader, cancellationToken);

        try
        {
            await Task.WhenAll(detailTask, serversTask, publicSettingsTask).ConfigureAwait(false);
        }
        catch
        {
            if (detailTask.IsCompletedSuccessfully)
            {
                detailTask.Result.Dispose();
            }

            throw;
        }

        using var resp = await detailTask.ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Could not load {cleanType} details from Seerr (HTTP {(int)resp.StatusCode}).");
        }

        var servers = await serversTask.ConfigureAwait(false);
        var partialRequestsEnabled = await publicSettingsTask.ConfigureAwait(false);

        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
        var root = doc.RootElement;
        if (isKidsProfile && (JsonBool(root, "adult") || HasMatureDetailGenres(root)))
        {
            throw new UnauthorizedAccessException("This title is restricted for Kids profiles.");
        }

        var title = FirstNonEmpty(JsonStr(root, "title"), JsonStr(root, "name"), JsonStr(root, "originalTitle"), JsonStr(root, "originalName"), "Untitled");
        var tagline = JsonStr(root, "tagline").Trim();
        var dateRaw = FirstNonEmpty(JsonStr(root, "releaseDate"), JsonStr(root, "firstAirDate"));
        var year = dateRaw.Length >= 4 ? dateRaw.Substring(0, 4) : string.Empty;
        var runtimeMinutes = Math.Max(0, JsonInt(root, "runtime", 0));
        if (runtimeMinutes == 0 && root.TryGetProperty("episodeRunTime", out var epRt) && epRt.ValueKind == JsonValueKind.Array)
        {
            foreach (var rtEl in epRt.EnumerateArray())
            {
                if (rtEl.ValueKind == JsonValueKind.Number && rtEl.TryGetInt32(out var rtVal) && rtVal > 0)
                {
                    runtimeMinutes = rtVal;
                    break;
                }
            }
        }

        var rating = Math.Round(Math.Clamp(JsonDouble(root, "voteAverage"), 0, 10), 1);
        var genres = new List<string>();
        var genreItems = new List<SeerrNamedId>();
        if (root.TryGetProperty("genres", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var gEl in gArr.EnumerateArray())
            {
                var gId = JsonInt(gEl, "id", 0);
                var gName = JsonStr(gEl, "name").Trim();
                if (!string.IsNullOrEmpty(gName) && genres.Count < 4)
                {
                    genres.Add(gName);
                    if (gId > 0)
                    {
                        genreItems.Add(new SeerrNamedId(gId, gName));
                    }
                }
            }
        }

        var studios = new List<SeerrNamedId>();
        var studioProp = cleanType == "tv" ? "networks" : "productionCompanies";
        if (root.TryGetProperty(studioProp, out var stArr) && stArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var stEl in stArr.EnumerateArray())
            {
                var sId = JsonInt(stEl, "id", 0);
                var sName = JsonStr(stEl, "name").Trim();
                if (sId > 0 && !string.IsNullOrEmpty(sName) && studios.Count < 4)
                {
                    studios.Add(new SeerrNamedId(sId, sName));
                }
            }
        }

        SeerrNamedId? collection = null;
        if (cleanType == "movie")
        {
            JsonElement colEl;
            if ((root.TryGetProperty("collection", out colEl) && colEl.ValueKind == JsonValueKind.Object)
                || (root.TryGetProperty("belongsToCollection", out colEl) && colEl.ValueKind == JsonValueKind.Object))
            {
                var cId = JsonInt(colEl, "id", 0);
                var cName = JsonStr(colEl, "name").Trim();
                if (cId > 0 && !string.IsNullOrEmpty(cName))
                {
                    collection = new SeerrNamedId(cId, cName);
                }
            }
        }

        var overview = JsonStr(root, "overview").Trim();
        var posterUrl = BuildSafeTmdbImageUrl(JsonStr(root, "posterPath"), "w342");
        var backdropUrl = BuildSafeTmdbImageUrl(JsonStr(root, "backdropPath"), "w1280");

        int? tvdbId = null;
        string? imdbId = null;
        if (root.TryGetProperty("externalIds", out var extIds) && extIds.ValueKind == JsonValueKind.Object)
        {
            var extTvdb = JsonInt(extIds, "tvdbId", 0);
            if (extTvdb > 0)
            {
                tvdbId = extTvdb;
            }

            var rawImdb = JsonStr(extIds, "imdbId").Trim();
            if (SafeImdbIdRegex.IsMatch(rawImdb))
            {
                imdbId = rawImdb.ToLowerInvariant();
            }
        }

        var cast = new List<SeerrNamedId>();
        if (root.TryGetProperty("credits", out var creditsEl)
            && creditsEl.ValueKind == JsonValueKind.Object
            && creditsEl.TryGetProperty("cast", out var castArr)
            && castArr.ValueKind == JsonValueKind.Array)
        {
            var seenCast = new HashSet<int>();
            foreach (var cEl in castArr.EnumerateArray())
            {
                if (JsonBool(cEl, "adult"))
                {
                    continue;
                }

                var cId = JsonInt(cEl, "id", 0);
                var cName = JsonStr(cEl, "name").Trim();
                if (cId <= 0 || string.IsNullOrEmpty(cName) || !seenCast.Add(cId))
                {
                    continue;
                }

                var cImg = BuildSafeTmdbImageUrl(JsonStr(cEl, "profilePath"), "w185");
                cast.Add(new SeerrNamedId(cId, cName, string.IsNullOrEmpty(cImg) ? null : cImg));
                if (cast.Count >= 8)
                {
                    break;
                }
            }
        }

        string? trailerKey = null;
        string? teaserKey = null;
        string? fallbackVideoKey = null;
        if (root.TryGetProperty("relatedVideos", out var rvArr) && rvArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var vEl in rvArr.EnumerateArray())
            {
                var site = JsonStr(vEl, "site").Trim();
                if (!string.Equals(site, "YouTube", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var key = JsonStr(vEl, "key").Trim();
                if (!SafeYouTubeKeyRegex.IsMatch(key))
                {
                    continue;
                }

                var vType = JsonStr(vEl, "type").Trim();
                if (string.Equals(vType, "Trailer", StringComparison.OrdinalIgnoreCase))
                {
                    trailerKey = key;
                    break;
                }

                if (teaserKey == null && string.Equals(vType, "Teaser", StringComparison.OrdinalIgnoreCase))
                {
                    teaserKey = key;
                }
                else if (fallbackVideoKey == null)
                {
                    fallbackVideoKey = key;
                }
            }
        }

        trailerKey ??= teaserKey ?? fallbackVideoKey;

        var mediaStatus = 1;
        var mediaStatus4k = 1;
        int? downloadProgress = null;
        var isDownloading = false;
        int? activeRequestId = null;
        string? jfMediaId = null;
        var seasonStatuses = new Dictionary<int, int>();

        if (root.TryGetProperty("mediaInfo", out var mi) && mi.ValueKind == JsonValueKind.Object)
        {
            mediaStatus = NormalizeMediaStatus(JsonInt(mi, "status", 1));
            mediaStatus4k = NormalizeMediaStatus(JsonInt(mi, "status4k", 1));
            (isDownloading, downloadProgress) = ExtractDownloadProgress(mi);
            var rawJfId = FirstNonEmpty(JsonStr(mi, "jellyfinMediaId"), JsonStr(mi, "jellyfinMediaId4k"));
            if (!string.IsNullOrEmpty(rawJfId))
            {
                jfMediaId = rawJfId;
            }

            if (!tvdbId.HasValue)
            {
                var miTvdb = JsonInt(mi, "tvdbId", 0);
                if (miTvdb > 0)
                {
                    tvdbId = miTvdb;
                }
            }

            if (mi.TryGetProperty("seasons", out var miSeasons) && miSeasons.ValueKind == JsonValueKind.Array)
            {
                foreach (var ms in miSeasons.EnumerateArray())
                {
                    var sNum = JsonInt(ms, "seasonNumber", -1);
                    var sSt = NormalizeMediaStatus(JsonInt(ms, "status", 1));
                    if (sNum > 0)
                    {
                        seasonStatuses[sNum] = sSt;
                    }
                }
            }

            if (mi.TryGetProperty("requests", out var reqsArr) && reqsArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var rEl in reqsArr.EnumerateArray())
                {
                    var rId = JsonInt(rEl, "id", 0);
                    var rStatus = JsonInt(rEl, "status", 0); // 1=PENDING, 2=APPROVED, 3=DECLINED, 4=FAILED, 5=COMPLETED
                    if (rId > 0 && rStatus == 1 && !activeRequestId.HasValue)
                    {
                        activeRequestId = rId;
                    }

                    // Also mark seasons that have an active PENDING or APPROVED SeasonRequest so UI shows them as already requested!
                    if (rStatus is 1 or 2 && rEl.TryGetProperty("seasons", out var rSeasons) && rSeasons.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var rs in rSeasons.EnumerateArray())
                        {
                            var rSn = JsonInt(rs, "seasonNumber", -1);
                            var rsStatus = JsonInt(rs, "status", rStatus);
                            if (rSn > 0 && rsStatus is 1 or 2)
                            {
                                if (!seasonStatuses.TryGetValue(rSn, out var curSt) || curSt == 1)
                                {
                                    seasonStatuses[rSn] = rsStatus == 2 ? 3 : 2;
                                }
                            }
                        }
                    }
                }
            }
        }

        StoreCachedMediaMeta(cleanType, tmdbId, title, year, posterUrl, backdropUrl, tvdbId, JsonBool(root, "adult"), HasMatureDetailGenres(root));

        var seasons = new List<SeerrSeasonItem>();
        if (cleanType == "tv" && root.TryGetProperty("seasons", out var seasonsArr) && seasonsArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var sEl in seasonsArr.EnumerateArray())
            {
                var sNum = JsonInt(sEl, "seasonNumber", -1);
                if (sNum <= 0)
                {
                    continue; // Skip Season 0 (Specials)
                }

                var epCount = Math.Max(0, JsonInt(sEl, "episodeCount", 0));
                var sName = FirstNonEmpty(JsonStr(sEl, "name"), $"Season {sNum}");
                var airRaw = JsonStr(sEl, "airDate");
                var sYear = airRaw.Length >= 4 ? airRaw.Substring(0, 4) : string.Empty;
                var st = seasonStatuses.TryGetValue(sNum, out var foundSt) ? foundSt : 1;

                seasons.Add(new SeerrSeasonItem(
                    SeasonNumber: sNum,
                    Name: sName,
                    EpisodeCount: epCount,
                    Year: sYear,
                    Status: st,
                    StatusLabel: epCount == 0 && st == 1 ? "TBA" : MapStatusLabel(st)));
            }

            seasons.Sort((a, b) => a.SeasonNumber.CompareTo(b.SeasonNumber));
        }

        var effectiveStatus = mediaStatus != 1 ? mediaStatus : mediaStatus4k;
        var statusLabel = isDownloading && effectiveStatus is 2 or 3
            ? (downloadProgress.HasValue && downloadProgress.Value > 0 ? $"Downloading · {downloadProgress.Value}%" : "Downloading")
            : MapStatusLabel(effectiveStatus);

        return new SeerrMediaDetail(
            TmdbId: tmdbId,
            MediaType: cleanType,
            Title: title,
            Tagline: tagline,
            Year: year,
            RuntimeMinutes: runtimeMinutes,
            Rating: rating,
            Genres: genres,
            Overview: overview,
            PosterUrl: posterUrl,
            BackdropUrl: backdropUrl,
            MediaStatus: mediaStatus,
            MediaStatus4k: mediaStatus4k,
            StatusLabel: statusLabel,
            DownloadProgress: isDownloading ? downloadProgress : null,
            ActiveRequestId: activeRequestId,
            JellyfinMediaId: jfMediaId,
            PartialRequestsEnabled: partialRequestsEnabled,
            Seasons: seasons,
            Servers: servers,
            TvdbId: tvdbId,
            GenreItems: genreItems,
            Studios: studios,
            Collection: collection,
            Cast: cast,
            TrailerKey: trailerKey,
            ImdbId: imdbId);
    }
}
