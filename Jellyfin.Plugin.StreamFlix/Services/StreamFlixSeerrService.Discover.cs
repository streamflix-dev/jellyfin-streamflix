using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Services;

public static partial class StreamFlixSeerrService
{
    private static readonly Regex TwoLetterLangRegex = new(@"^[a-z]{2}$", RegexOptions.Compiled | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
    private static readonly Regex TwoLetterRegionRegex = new(@"^[A-Z]{2}$", RegexOptions.Compiled | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
    private static readonly Regex ExternalIdQueryRegex = new(
        @"^(?:tmdb\s*:\s*(?:(?<subtype>movie|tv)\s*:\s*)?(?<tmdbVal>\d+)|(?<prefix>imdb|tvdb)\s*:\s*(?<val>[a-zA-Z0-9]+)|(?<bareImdb>tt\d{5,12}))$",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(150));

    private static readonly HashSet<string> AllowedMovieSorts = new(StringComparer.Ordinal)
    {
        "popularity.desc",
        "popularity.asc",
        "release_date.desc",
        "release_date.asc",
        "primary_release_date.desc",
        "primary_release_date.asc",
        "revenue.desc",
        "revenue.asc",
        "vote_average.desc",
        "vote_average.asc",
        "vote_count.desc",
        "vote_count.asc",
        "original_title.asc",
        "original_title.desc",
    };

    private static readonly HashSet<string> AllowedTvSorts = new(StringComparer.Ordinal)
    {
        "popularity.desc",
        "popularity.asc",
        "first_air_date.desc",
        "first_air_date.asc",
        "vote_average.desc",
        "vote_average.asc",
        "vote_count.desc",
        "vote_count.asc",
        "original_name.asc",
        "original_name.desc",
    };

    private static readonly SeerrNamedId[] KnownTvNetworks =
    {
        new(49, "HBO"),
        new(213, "Netflix"),
        new(2552, "Apple TV+"),
        new(2739, "Disney+"),
        new(1024, "Prime Video"),
        new(453, "Hulu"),
        new(88, "FX"),
        new(174, "AMC"),
        new(4330, "Paramount+"),
        new(3353, "Peacock"),
        new(6783, "Max"),
        new(67, "Showtime"),
        new(318, "Starz"),
        new(1112, "Crunchyroll"),
        new(4, "BBC One"),
        new(332, "BBC Two"),
        new(9, "ITV1"),
        new(26, "Channel 4"),
        new(2, "ABC"),
        new(6, "NBC"),
        new(16, "CBS"),
        new(19, "FOX"),
        new(71, "The CW"),
        new(30, "USA Network"),
        new(77, "Syfy"),
        new(41, "TNT"),
        new(68, "TBS"),
        new(80, "Adult Swim"),
        new(56, "Cartoon Network"),
        new(13, "Nickelodeon"),
        new(47, "Comedy Central"),
        new(43, "National Geographic"),
    };

    private static readonly HashSet<string> AllowedMovieCertifications = new(StringComparer.OrdinalIgnoreCase)
    {
        "G",
        "PG",
        "PG-13",
        "R",
        "NC-17",
    };

    private static readonly HashSet<string> KidsSafeMovieCertifications = new(StringComparer.OrdinalIgnoreCase)
    {
        "G",
        "PG",
    };

    private static readonly HashSet<string> AllowedTvCertifications = new(StringComparer.OrdinalIgnoreCase)
    {
        "TV-Y",
        "TV-Y7",
        "TV-G",
        "TV-PG",
        "TV-14",
        "TV-MA",
    };

    private static readonly HashSet<string> KidsSafeTvCertifications = new(StringComparer.OrdinalIgnoreCase)
    {
        "TV-Y",
        "TV-Y7",
        "TV-G",
        "TV-PG",
    };

    private static readonly HashSet<int> KidsBlockedTmdbGenres = new()
    {
        27,    // Horror
        53,    // Thriller
        80,    // Crime
        10752, // War
    };

    private static readonly ConcurrentDictionary<string, CachedDiscoverResult> DiscoverCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedDiscoverFilters> DiscoverFiltersCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, CachedSimilarResult> SimilarCache = new(StringComparer.OrdinalIgnoreCase);

    private sealed record CachedDiscoverResult(SeerrDiscoverPage Page, DateTime ExpiresAtUtc);

    private sealed record CachedDiscoverFilters(SeerrDiscoverFilters Filters, DateTime ExpiresAtUtc);

    private sealed record CachedSimilarResult(List<SeerrMediaItem> Items, DateTime ExpiresAtUtc);

    public sealed record SeerrNamedId(int Id, string Name, string? ImageUrl = null);

    public sealed record SeerrDiscoverCriteria(
        string Feed,
        string MediaType,
        string SortBy,
        List<int> Genres,
        int? YearFrom,
        int? YearTo,
        double? MinRating,
        double? MaxRating,
        int? MinVotes,
        string Language,
        string WatchRegion,
        List<int> WatchProviders,
        int? MinRuntime,
        int? MaxRuntime,
        int? StudioId,
        int? NetworkId,
        int? PersonId,
        int? CollectionId,
        List<int> Keywords,
        string Certification,
        string Availability,
        int Page,
        string Query);

    public sealed record SeerrDiscoverShelf(string Key, string Title, string MediaType, List<SeerrMediaItem> Items);

    public sealed record SeerrDiscoverPage(
        string Feed,
        string MediaType,
        int Page,
        int TotalPages,
        int TotalResults,
        bool MappedToSeerrUser,
        List<SeerrMediaItem> Results,
        List<SeerrDiscoverShelf>? Shelves = null,
        string? CollectionName = null,
        string? CollectionOverview = null,
        string? CollectionBackdropUrl = null);

    public sealed record SeerrDiscoverFilters(
        string WatchRegion,
        List<SeerrNamedId> MovieGenres,
        List<SeerrNamedId> TvGenres,
        List<SeerrNamedId> MovieWatchProviders,
        List<SeerrNamedId> TvWatchProviders,
        List<(string Code, string Name)> Languages);

    public sealed record SeerrExternalIdQuery(string Kind, string? SubType, string Value);

    internal static void ResetDiscoverCaches()
    {
        DiscoverCache.Clear();
        DiscoverFiltersCache.Clear();
        SimilarCache.Clear();
    }

    internal static SeerrExternalIdQuery? TryParseExternalIdQuery(string? rawQuery)
    {
        var q = (rawQuery ?? string.Empty).Trim();
        if (q.Length < 4 || q.Length > 64)
        {
            return null;
        }

        var m = ExternalIdQueryRegex.Match(q);
        if (!m.Success)
        {
            return null;
        }

        var bareImdb = m.Groups["bareImdb"].Value;
        if (!string.IsNullOrEmpty(bareImdb))
        {
            return new SeerrExternalIdQuery("imdb", null, bareImdb.ToLowerInvariant());
        }

        var tmdbVal = m.Groups["tmdbVal"].Value.Trim();
        if (!string.IsNullOrEmpty(tmdbVal))
        {
            if (!int.TryParse(tmdbVal, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericTmdb) || numericTmdb <= 0)
            {
                return null;
            }

            var sub = m.Groups["subtype"].Value.ToLowerInvariant();
            return new SeerrExternalIdQuery("tmdb", sub is "movie" or "tv" ? sub : null, numericTmdb.ToString(CultureInfo.InvariantCulture));
        }

        var prefix = m.Groups["prefix"].Value.ToLowerInvariant();
        var val = m.Groups["val"].Value.Trim();

        if (prefix == "imdb")
        {
            if (Regex.IsMatch(val, @"^tt\d{5,12}$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            {
                return new SeerrExternalIdQuery("imdb", null, val.ToLowerInvariant());
            }

            if (Regex.IsMatch(val, @"^\d{5,12}$", RegexOptions.CultureInvariant))
            {
                return new SeerrExternalIdQuery("imdb", null, "tt" + val);
            }

            return null;
        }

        if (prefix == "tvdb")
        {
            if (!int.TryParse(val, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId) || numericId <= 0)
            {
                return null;
            }

            return new SeerrExternalIdQuery("tvdb", null, numericId.ToString(CultureInfo.InvariantCulture));
        }

        return null;
    }

    internal static List<int> ParseBoundedPositiveIntList(string? raw, int maxCount, int maxValue = 99_999_999)
    {
        var result = new List<int>();
        if (string.IsNullOrWhiteSpace(raw) || maxCount <= 0)
        {
            return result;
        }

        var seen = new HashSet<int>();
        var parts = raw.Split(new[] { ',', '|', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries);
        foreach (var p in parts)
        {
            if (result.Count >= maxCount)
            {
                break;
            }

            if (int.TryParse(p.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var n)
                && n > 0
                && n <= maxValue
                && seen.Add(n))
            {
                result.Add(n);
            }
        }

        return result;
    }

    internal static SeerrDiscoverCriteria NormalizeDiscoverCriteria(
        string? feed,
        string? mediaType,
        string? sortBy,
        string? genres,
        int? yearFrom,
        int? yearTo,
        double? minRating,
        double? maxRating,
        int? minVotes,
        string? language,
        string? watchRegion,
        string? watchProviders,
        int? minRuntime,
        int? maxRuntime,
        int? studioId,
        int? networkId,
        int? personId,
        int? collectionId,
        string? keywords,
        string? certification,
        string? availability,
        int? page,
        string? query,
        bool isKidsProfile)
    {
        var cleanFeed = (feed ?? string.Empty).Trim().ToLowerInvariant();
        var cleanType = (mediaType ?? string.Empty).Trim().ToLowerInvariant();
        var cleanQuery = (query ?? string.Empty).Trim();
        if (cleanQuery.Length > 100)
        {
            cleanQuery = cleanQuery.Substring(0, 100).Trim();
        }

        var cleanStudio = studioId is > 0 and <= 99_999_999 ? studioId : null;
        var cleanNetwork = networkId is > 0 and <= 99_999_999 ? networkId : null;
        var cleanPerson = personId is > 0 and <= 99_999_999 ? personId : null;
        var cleanCollection = collectionId is > 0 and <= 99_999_999 ? collectionId : null;

        var parsedGenres = ParseBoundedPositiveIntList(genres, maxCount: 8, maxValue: 999_999);
        if (isKidsProfile && parsedGenres.Count > 0)
        {
            parsedGenres.RemoveAll(KidsBlockedTmdbGenres.Contains);
        }

        var parsedProviders = ParseBoundedPositiveIntList(watchProviders, maxCount: 10, maxValue: 999_999);
        var parsedKeywords = ParseBoundedPositiveIntList(keywords, maxCount: 6, maxValue: 99_999_999);

        var hasFilterCriteria = parsedGenres.Count > 0
            || yearFrom.HasValue
            || yearTo.HasValue
            || minRating.HasValue
            || maxRating.HasValue
            || minVotes.HasValue
            || !string.IsNullOrWhiteSpace(language)
            || parsedProviders.Count > 0
            || minRuntime.HasValue
            || maxRuntime.HasValue
            || cleanStudio.HasValue
            || cleanNetwork.HasValue
            || parsedKeywords.Count > 0
            || !string.IsNullOrWhiteSpace(certification);

        if (cleanFeed is not ("overview" or "trending" or "movies" or "tv" or "upcoming_movies" or "upcoming_tv" or "watchlist"))
        {
            if (cleanCollection.HasValue)
            {
                cleanFeed = "movies";
            }
            else if (cleanNetwork.HasValue)
            {
                cleanFeed = "tv";
            }
            else if (cleanStudio.HasValue)
            {
                cleanFeed = "movies";
            }
            else if (cleanType == "tv")
            {
                cleanFeed = "tv";
            }
            else if (cleanType == "movie" || hasFilterCriteria)
            {
                cleanFeed = "movies";
            }
            else
            {
                cleanFeed = "overview";
            }
        }

        if (cleanFeed is "movies" or "upcoming_movies")
        {
            cleanType = "movie";
        }
        else if (cleanFeed is "tv" or "upcoming_tv")
        {
            cleanType = "tv";
        }
        else if (cleanType is not ("movie" or "tv"))
        {
            cleanType = (cleanPerson.HasValue || cleanFeed is "overview" or "trending" or "watchlist")
                ? "all"
                : "movie";
        }

        var rawSort = (sortBy ?? string.Empty).Trim().ToLowerInvariant();
        if (cleanType == "tv")
        {
            rawSort = rawSort switch
            {
                "release_date.desc" or "primary_release_date.desc" => "first_air_date.desc",
                "release_date.asc" or "primary_release_date.asc" => "first_air_date.asc",
                "title.asc" or "original_title.asc" => "original_name.asc",
                "title.desc" or "original_title.desc" => "original_name.desc",
                _ => rawSort,
            };
        }
        else
        {
            rawSort = rawSort switch
            {
                "first_air_date.desc" => "release_date.desc",
                "first_air_date.asc" => "release_date.asc",
                "title.asc" or "original_name.asc" => "original_title.asc",
                "title.desc" or "original_name.desc" => "original_title.desc",
                _ => rawSort,
            };
        }

        var allowedSorts = cleanType == "tv" ? AllowedTvSorts : AllowedMovieSorts;
        var cleanSort = allowedSorts.Contains(rawSort) ? rawSort : "popularity.desc";

        int? cleanYearFrom = yearFrom.HasValue ? Math.Clamp(yearFrom.Value, 1900, 2035) : null;
        int? cleanYearTo = yearTo.HasValue ? Math.Clamp(yearTo.Value, 1900, 2035) : null;
        if (cleanYearFrom.HasValue && cleanYearTo.HasValue && cleanYearFrom.Value > cleanYearTo.Value)
        {
            (cleanYearFrom, cleanYearTo) = (cleanYearTo, cleanYearFrom);
        }

        double? cleanMinRating = minRating.HasValue && double.IsFinite(minRating.Value)
            ? Math.Round(Math.Clamp(minRating.Value, 0.0, 10.0), 1)
            : null;
        double? cleanMaxRating = maxRating.HasValue && double.IsFinite(maxRating.Value)
            ? Math.Round(Math.Clamp(maxRating.Value, 0.0, 10.0), 1)
            : null;
        if (cleanMinRating.HasValue && cleanMaxRating.HasValue && cleanMinRating.Value > cleanMaxRating.Value)
        {
            (cleanMinRating, cleanMaxRating) = (cleanMaxRating, cleanMinRating);
        }

        int? cleanMinVotes = minVotes.HasValue ? Math.Clamp(minVotes.Value, 0, 100_000) : null;
        if (!cleanMinVotes.HasValue && cleanSort == "vote_average.desc")
        {
            cleanMinVotes = 200;
        }

        var rawLang = (language ?? string.Empty).Trim().ToLowerInvariant();
        var cleanLang = TwoLetterLangRegex.IsMatch(rawLang) ? rawLang : string.Empty;

        var rawRegion = (watchRegion ?? string.Empty).Trim().ToUpperInvariant();
        var cleanRegion = TwoLetterRegionRegex.IsMatch(rawRegion)
            ? rawRegion
            : (parsedProviders.Count > 0 ? "US" : string.Empty);

        int? cleanMinRuntime = minRuntime.HasValue ? Math.Clamp(minRuntime.Value, 0, 600) : null;
        int? cleanMaxRuntime = maxRuntime.HasValue ? Math.Clamp(maxRuntime.Value, 0, 600) : null;
        if (cleanMinRuntime.HasValue && cleanMaxRuntime.HasValue && cleanMinRuntime.Value > cleanMaxRuntime.Value)
        {
            (cleanMinRuntime, cleanMaxRuntime) = (cleanMaxRuntime, cleanMinRuntime);
        }

        var rawCert = (certification ?? string.Empty).Trim().ToUpperInvariant();
        var (allowedCerts, kidsSafeCerts, kidsDefaultCert) = cleanType == "tv"
            ? (AllowedTvCertifications, KidsSafeTvCertifications, "TV-PG")
            : (AllowedMovieCertifications, KidsSafeMovieCertifications, "PG");
        var cleanCert = isKidsProfile
            ? (kidsSafeCerts.Contains(rawCert) ? rawCert : kidsDefaultCert)
            : (allowedCerts.Contains(rawCert) ? rawCert : string.Empty);

        var cleanAvailability = string.Equals((availability ?? string.Empty).Trim(), "requestable", StringComparison.OrdinalIgnoreCase)
            ? "requestable"
            : "all";
        var cleanPage = Math.Clamp(page ?? 1, 1, 50);

        return new SeerrDiscoverCriteria(
            Feed: cleanFeed,
            MediaType: cleanType,
            SortBy: cleanSort,
            Genres: parsedGenres,
            YearFrom: cleanYearFrom,
            YearTo: cleanYearTo,
            MinRating: cleanMinRating,
            MaxRating: cleanMaxRating,
            MinVotes: cleanMinVotes,
            Language: cleanLang,
            WatchRegion: cleanRegion,
            WatchProviders: parsedProviders,
            MinRuntime: cleanMinRuntime,
            MaxRuntime: cleanMaxRuntime,
            StudioId: cleanStudio,
            NetworkId: cleanNetwork,
            PersonId: cleanPerson,
            CollectionId: cleanCollection,
            Keywords: parsedKeywords,
            Certification: cleanCert,
            Availability: cleanAvailability,
            Page: cleanPage,
            Query: cleanQuery);
    }

    internal static string BuildDiscoverQueryUrl(string baseUrl, SeerrDiscoverCriteria c, bool isKidsProfile)
    {
        var isTv = c.MediaType == "tv";
        var qs = new List<string> { "page=" + c.Page.ToString(CultureInfo.InvariantCulture) };

        // Kids profiles must always stay certification-bounded upstream (never hit unclamped /trending or /upcoming endpoints).
        if (isKidsProfile && c.Feed is "trending" or "upcoming_movies" or "upcoming_tv")
        {
            var kidsIsTv = c.Feed == "upcoming_tv" || (c.Feed == "trending" && isTv);
            var kidsPath = kidsIsTv ? "/api/v1/discover/tv" : "/api/v1/discover/movies";
            if (c.Feed is "upcoming_movies" or "upcoming_tv")
            {
                var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                qs.Add((kidsIsTv ? "firstAirDateGte=" : "primaryReleaseDateGte=") + today);
            }

            qs.Add("certificationCountry=US");
            qs.Add("certificationLte=" + (kidsIsTv ? "TV-PG" : "PG"));
            return baseUrl + kidsPath + "?" + string.Join("&", qs);
        }

        var path = c.Feed switch
        {
            "trending" => "/api/v1/discover/trending",
            "upcoming_movies" => "/api/v1/discover/movies/upcoming",
            "upcoming_tv" => "/api/v1/discover/tv/upcoming",
            _ => isTv ? "/api/v1/discover/tv" : "/api/v1/discover/movies",
        };
        if (c.Feed is "movies" or "tv")
        {
            if (!string.IsNullOrEmpty(c.SortBy) && c.SortBy != "popularity.desc")
            {
                qs.Add("sortBy=" + EncodeSeerrQueryParam(c.SortBy));
            }

            if (c.Genres.Count > 0)
            {
                qs.Add("genre=" + string.Join(",", c.Genres.Select(g => g.ToString(CultureInfo.InvariantCulture))));
            }

            if (c.YearFrom.HasValue)
            {
                var dateParam = isTv ? "firstAirDateGte" : "primaryReleaseDateGte";
                qs.Add($"{dateParam}={c.YearFrom.Value.ToString(CultureInfo.InvariantCulture)}-01-01");
            }

            if (c.YearTo.HasValue)
            {
                var dateParam = isTv ? "firstAirDateLte" : "primaryReleaseDateLte";
                qs.Add($"{dateParam}={c.YearTo.Value.ToString(CultureInfo.InvariantCulture)}-12-31");
            }

            if (c.MinRating.HasValue)
            {
                qs.Add("voteAverageGte=" + c.MinRating.Value.ToString("0.#", CultureInfo.InvariantCulture));
            }

            if (c.MaxRating.HasValue)
            {
                qs.Add("voteAverageLte=" + c.MaxRating.Value.ToString("0.#", CultureInfo.InvariantCulture));
            }

            if (c.MinVotes.HasValue && c.MinVotes.Value > 0)
            {
                qs.Add("voteCountGte=" + c.MinVotes.Value.ToString(CultureInfo.InvariantCulture));
            }

            if (!string.IsNullOrEmpty(c.Language))
            {
                qs.Add("language=" + EncodeSeerrQueryParam(c.Language));
            }

            if (!string.IsNullOrEmpty(c.WatchRegion) && c.WatchProviders.Count > 0)
            {
                qs.Add("watchRegion=" + EncodeSeerrQueryParam(c.WatchRegion));
                qs.Add("watchProviders=" + EncodeSeerrQueryParam(string.Join("|", c.WatchProviders.Select(p => p.ToString(CultureInfo.InvariantCulture)))));
            }

            if (c.MinRuntime.HasValue && c.MinRuntime.Value > 0)
            {
                qs.Add("withRuntimeGte=" + c.MinRuntime.Value.ToString(CultureInfo.InvariantCulture));
            }

            if (c.MaxRuntime.HasValue && c.MaxRuntime.Value > 0)
            {
                qs.Add("withRuntimeLte=" + c.MaxRuntime.Value.ToString(CultureInfo.InvariantCulture));
            }

            if (!isTv && c.StudioId.HasValue)
            {
                qs.Add("studio=" + c.StudioId.Value.ToString(CultureInfo.InvariantCulture));
            }
            else if (isTv && c.NetworkId.HasValue)
            {
                qs.Add("network=" + c.NetworkId.Value.ToString(CultureInfo.InvariantCulture));
            }

            if (c.Keywords.Count > 0)
            {
                qs.Add("keywords=" + string.Join(",", c.Keywords.Select(k => k.ToString(CultureInfo.InvariantCulture))));
            }

            if (!string.IsNullOrEmpty(c.Certification))
            {
                qs.Add("certificationCountry=US");
                qs.Add(isKidsProfile
                    ? "certificationLte=" + EncodeSeerrQueryParam(c.Certification)
                    : "certification=" + EncodeSeerrQueryParam(c.Certification));
            }
        }

        return baseUrl + path + "?" + string.Join("&", qs);
    }

    private static string BuildDiscoverCacheKey(string baseUrl, SeerrDiscoverCriteria c, bool isKidsProfile, int? scopedSeerrUserId)
    {
        return string.Join(
            "|",
            baseUrl,
            isKidsProfile ? "k1" : "k0",
            scopedSeerrUserId.HasValue ? ("u" + scopedSeerrUserId.Value.ToString(CultureInfo.InvariantCulture)) : "u0",
            c.Feed,
            c.MediaType,
            c.SortBy,
            string.Join(",", c.Genres),
            c.YearFrom?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.YearTo?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.MinRating?.ToString("0.#", CultureInfo.InvariantCulture) ?? string.Empty,
            c.MaxRating?.ToString("0.#", CultureInfo.InvariantCulture) ?? string.Empty,
            c.MinVotes?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.Language,
            c.WatchRegion,
            string.Join(",", c.WatchProviders),
            c.MinRuntime?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.MaxRuntime?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.StudioId?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.NetworkId?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.PersonId?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            c.CollectionId?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            string.Join(",", c.Keywords),
            c.Certification,
            c.Availability,
            c.Page.ToString(CultureInfo.InvariantCulture),
            c.Query.ToLowerInvariant());
    }

    private static async Task<(string? EffectiveApiUserHeader, int? MatchedSeerrUserId)> ResolveDiscoverUserContextAsync(
        string baseUrl,
        string apiKey,
        CachedSeerrApiUserContext? apiCtx,
        bool callerIsAdmin,
        StreamFlixProfileConfig? callerProfile,
        string? callerEmail,
        CancellationToken cancellationToken)
    {
        var matchedUserId = await ResolveMatchingSeerrUserIdAsync(
            baseUrl,
            apiKey,
            apiCtx?.ApiUserHeader,
            apiCtx?.AdminUserId,
            callerProfile,
            callerEmail,
            callerIsAdmin,
            cancellationToken).ConfigureAwait(false);

        if (matchedUserId.HasValue)
        {
            return (matchedUserId.Value.ToString(CultureInfo.InvariantCulture), matchedUserId.Value);
        }

        return (apiCtx?.ApiUserHeader, null);
    }

    public static async Task<SeerrDiscoverPage> DiscoverAsync(
        PluginConfiguration config,
        SeerrDiscoverCriteria criteria,
        bool isKidsProfile,
        bool callerIsAdmin,
        StreamFlixProfileConfig? callerProfile,
        string? callerEmail,
        CancellationToken cancellationToken = default,
        bool callerIsGuest = false)
    {
        if (!IsConfigured(config))
        {
            return new SeerrDiscoverPage(criteria.Feed, criteria.MediaType, 1, 1, 0, false, new List<SeerrMediaItem>());
        }

        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        if (IsTemporarilyUnreachable(baseUrl))
        {
            throw new InvalidOperationException("Seerr is temporarily unreachable — retrying shortly.");
        }

        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);
        var (effectiveUserHeader, matchedUserId) = callerIsGuest
            ? (apiCtx?.ApiUserHeader, (int?)null)
            : await ResolveDiscoverUserContextAsync(
                baseUrl,
                apiKey,
                apiCtx,
                callerIsAdmin,
                callerProfile,
                callerEmail,
                cancellationToken).ConfigureAwait(false);

        var mapped = matchedUserId.HasValue;
        var cacheKey = BuildDiscoverCacheKey(baseUrl, criteria, isKidsProfile, matchedUserId);
        if (DiscoverCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresAtUtc > DateTime.UtcNow)
        {
            return cached.Page;
        }

        SeerrDiscoverPage result;

        // 1. Direct external ID lookup (tmdb:, imdb:, tvdb:, bare tt1234567) or inline text query
        if (!string.IsNullOrEmpty(criteria.Query))
        {
            if (criteria.Query.Length < 2)
            {
                return new SeerrDiscoverPage("search", criteria.MediaType, 1, 1, 0, mapped, new List<SeerrMediaItem>());
            }

            var ext = TryParseExternalIdQuery(criteria.Query);
            if (ext != null)
            {
                var found = await ResolveExternalIdCoreAsync(baseUrl, apiKey, effectiveUserHeader, ext, isKidsProfile, cancellationToken).ConfigureAwait(false);
                if (criteria.MediaType is "movie" or "tv")
                {
                    found = found.Where(i => i.MediaType == criteria.MediaType).ToList();
                }

                if (criteria.Availability == "requestable")
                {
                    found = found.Where(IsRequestableMediaStatus).ToList();
                }

                result = new SeerrDiscoverPage("search", criteria.MediaType, 1, 1, found.Count, mapped, found);
            }
            else
            {
                var searchUrl = $"{baseUrl}/api/v1/search?page={criteria.Page.ToString(CultureInfo.InvariantCulture)}&query={EncodeSeerrQueryParam(criteria.Query)}";
                result = await FetchDiscoverListPageAsync(baseUrl, apiKey, effectiveUserHeader, searchUrl, "search", criteria.MediaType, null, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
            }
        }
        // 2. Per-Collection ID discovery
        else if (criteria.CollectionId.HasValue)
        {
            result = await GetCollectionCoreAsync(baseUrl, apiKey, effectiveUserHeader, criteria.CollectionId.Value, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
        }
        // 3. Per-Person ID discovery
        else if (criteria.PersonId.HasValue)
        {
            result = await GetPersonCreditsCoreAsync(baseUrl, apiKey, effectiveUserHeader, criteria.PersonId.Value, criteria.MediaType, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
        }
        // 4. Per-User Seerr Watchlist (strictly bound to caller's own matched Seerr User ID; never exposed to Guest Passes)
        else if (criteria.Feed == "watchlist")
        {
            if (callerIsGuest || !matchedUserId.HasValue)
            {
                result = new SeerrDiscoverPage("watchlist", criteria.MediaType, 1, 1, 0, false, new List<SeerrMediaItem>());
            }
            else
            {
                var wlUrl = $"{baseUrl}/api/v1/user/{matchedUserId.Value.ToString(CultureInfo.InvariantCulture)}/watchlist?page={criteria.Page.ToString(CultureInfo.InvariantCulture)}";
                var fallbackWlUrl = $"{baseUrl}/api/v1/discover/watchlist?page={criteria.Page.ToString(CultureInfo.InvariantCulture)}";
                result = await FetchWatchlistPageAsync(baseUrl, apiKey, effectiveUserHeader, wlUrl, fallbackWlUrl, criteria.MediaType, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
                result = await EnrichSparseWatchlistItemsAsync(baseUrl, apiKey, effectiveUserHeader, result, isKidsProfile, criteria.Availability, cancellationToken).ConfigureAwait(false);
            }
        }
        // 5. Calm Overview landing (batched horizontal shelves)
        else if (criteria.Feed == "overview")
        {
            result = await FetchOverviewShelvesAsync(baseUrl, apiKey, effectiveUserHeader, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
            if ((result.Shelves == null || result.Shelves.Count == 0) && IsTemporarilyUnreachable(baseUrl))
            {
                throw new InvalidOperationException("Seerr is temporarily unreachable — retrying shortly.");
            }
        }
        // 6. Standard / filtered Seerr Discover feed
        else
        {
            var url = BuildDiscoverQueryUrl(baseUrl, criteria, isKidsProfile);
            var fallbackType = criteria.Feed == "trending"
                ? (isKidsProfile ? (criteria.MediaType == "tv" ? "tv" : "movie") : null)
                : criteria.MediaType;
            result = await FetchDiscoverListPageAsync(baseUrl, apiKey, effectiveUserHeader, url, criteria.Feed, criteria.MediaType, fallbackType, isKidsProfile, mapped, criteria.Availability, cancellationToken).ConfigureAwait(false);
        }

        if (result.Feed != "overview" || (result.Shelves != null && result.Shelves.Count > 0))
        {
            PruneBoundedSeerrCache(DiscoverCache, 256, v => v.ExpiresAtUtc);
            DiscoverCache[cacheKey] = new CachedDiscoverResult(result, DateTime.UtcNow.AddMinutes(3));
        }

        return result;
    }

    public static async Task<SeerrDiscoverPage> GetCollectionAsync(
        PluginConfiguration config,
        int collectionId,
        bool isKidsProfile,
        bool callerIsAdmin,
        StreamFlixProfileConfig? callerProfile,
        string? callerEmail,
        CancellationToken cancellationToken = default,
        bool callerIsGuest = false)
    {
        if (collectionId <= 0 || !IsConfigured(config))
        {
            return new SeerrDiscoverPage("collection", "movie", 1, 1, 0, false, new List<SeerrMediaItem>());
        }

        var criteria = NormalizeDiscoverCriteria(
            feed: "movies",
            mediaType: "movie",
            sortBy: null,
            genres: null,
            yearFrom: null,
            yearTo: null,
            minRating: null,
            maxRating: null,
            minVotes: null,
            language: null,
            watchRegion: null,
            watchProviders: null,
            minRuntime: null,
            maxRuntime: null,
            studioId: null,
            networkId: null,
            personId: null,
            collectionId: collectionId,
            keywords: null,
            certification: null,
            availability: null,
            page: 1,
            query: null,
            isKidsProfile: isKidsProfile);
        return await DiscoverAsync(config, criteria, isKidsProfile, callerIsAdmin, callerProfile, callerEmail, cancellationToken, callerIsGuest).ConfigureAwait(false);
    }

    public static async Task<List<SeerrMediaItem>> GetSimilarOrRecommendedAsync(
        PluginConfiguration config,
        string mediaType,
        int tmdbId,
        bool isKidsProfile,
        bool callerIsAdmin,
        StreamFlixProfileConfig? callerProfile,
        string? callerEmail,
        string? kind = "recommendations",
        CancellationToken cancellationToken = default,
        bool callerIsGuest = false)
    {
        var items = new List<SeerrMediaItem>();
        if (tmdbId <= 0 || !IsConfigured(config))
        {
            return items;
        }

        var cleanType = string.Equals((mediaType ?? string.Empty).Trim(), "tv", StringComparison.OrdinalIgnoreCase) ? "tv" : "movie";
        var cleanKind = string.Equals((kind ?? string.Empty).Trim(), "similar", StringComparison.OrdinalIgnoreCase) ? "similar" : "recommendations";
        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        if (IsTemporarilyUnreachable(baseUrl))
        {
            throw new InvalidOperationException("Seerr is temporarily unreachable — retrying shortly.");
        }

        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);
        var (effectiveUserHeader, matchedUserId) = callerIsGuest
            ? (apiCtx?.ApiUserHeader, (int?)null)
            : await ResolveDiscoverUserContextAsync(
                baseUrl,
                apiKey,
                apiCtx,
                callerIsAdmin,
                callerProfile,
                callerEmail,
                cancellationToken).ConfigureAwait(false);

        var cacheKey = $"{baseUrl}|{(isKidsProfile ? "1" : "0")}|u{(matchedUserId ?? 0).ToString(CultureInfo.InvariantCulture)}|{cleanType}|{tmdbId.ToString(CultureInfo.InvariantCulture)}|{cleanKind}";
        if (SimilarCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresAtUtc > DateTime.UtcNow)
        {
            return cached.Items;
        }

        var primaryUrl = $"{baseUrl}/api/v1/{cleanType}/{tmdbId.ToString(CultureInfo.InvariantCulture)}/{cleanKind}?page=1";
        var (primary, primaryOk) = await FetchDiscoverItemsSafeAsync(baseUrl, apiKey, effectiveUserHeader, primaryUrl, cleanType, isKidsProfile, 18, cancellationToken).ConfigureAwait(false);
        items.AddRange(primary);
        var anyOk = primaryOk;

        if (items.Count == 0 && cleanKind == "recommendations")
        {
            var fallbackUrl = $"{baseUrl}/api/v1/{cleanType}/{tmdbId.ToString(CultureInfo.InvariantCulture)}/similar?page=1";
            var (fallback, fallbackOk) = await FetchDiscoverItemsSafeAsync(baseUrl, apiKey, effectiveUserHeader, fallbackUrl, cleanType, isKidsProfile, 18, cancellationToken).ConfigureAwait(false);
            items.AddRange(fallback);
            anyOk = anyOk || fallbackOk;
        }

        if (anyOk)
        {
            PruneBoundedSeerrCache(SimilarCache, 256, v => v.ExpiresAtUtc);
            SimilarCache[cacheKey] = new CachedSimilarResult(items, DateTime.UtcNow.AddMinutes(15));
        }

        return items;
    }

    public static async Task<SeerrDiscoverFilters> GetDiscoverFiltersAsync(
        PluginConfiguration config,
        string? watchRegion,
        bool isKidsProfile,
        CancellationToken cancellationToken = default)
    {
        var rawRegion = (watchRegion ?? string.Empty).Trim().ToUpperInvariant();
        var cleanRegion = TwoLetterRegionRegex.IsMatch(rawRegion) ? rawRegion : "US";
        if (!IsConfigured(config))
        {
            return new SeerrDiscoverFilters(
                cleanRegion,
                new List<SeerrNamedId>(),
                new List<SeerrNamedId>(),
                new List<SeerrNamedId>(),
                new List<SeerrNamedId>(),
                new List<(string, string)>());
        }

        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        var cacheKey = $"{baseUrl}|{cleanRegion}|{(isKidsProfile ? "1" : "0")}";
        if (DiscoverFiltersCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresAtUtc > DateTime.UtcNow)
        {
            return cached.Filters;
        }

        if (IsTemporarilyUnreachable(baseUrl))
        {
            throw new InvalidOperationException("Seerr is temporarily unreachable — retrying shortly.");
        }

        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);
        var hdr = apiCtx?.ApiUserHeader;

        var movieGenresTask = FetchNamedListSafeAsync(baseUrl, apiKey, hdr, $"{baseUrl}/api/v1/genres/movie", "id", "name", null, 40, sortByDisplayPriority: false, cancellationToken);
        var tvGenresTask = FetchNamedListSafeAsync(baseUrl, apiKey, hdr, $"{baseUrl}/api/v1/genres/tv", "id", "name", null, 40, sortByDisplayPriority: false, cancellationToken);
        var movieProvTask = FetchNamedListSafeAsync(baseUrl, apiKey, hdr, $"{baseUrl}/api/v1/watchproviders/movies?watchRegion={EncodeSeerrQueryParam(cleanRegion)}", "id", "name", "logoPath", 24, sortByDisplayPriority: true, cancellationToken);
        var tvProvTask = FetchNamedListSafeAsync(baseUrl, apiKey, hdr, $"{baseUrl}/api/v1/watchproviders/tv?watchRegion={EncodeSeerrQueryParam(cleanRegion)}", "id", "name", "logoPath", 24, sortByDisplayPriority: true, cancellationToken);
        var langTask = FetchLanguagesSafeAsync(baseUrl, apiKey, hdr, cancellationToken);

        await Task.WhenAll(movieGenresTask, tvGenresTask, movieProvTask, tvProvTask, langTask).ConfigureAwait(false);

        var mGenres = await movieGenresTask.ConfigureAwait(false);
        var tGenres = await tvGenresTask.ConfigureAwait(false);
        if (isKidsProfile)
        {
            mGenres = mGenres.Where(g => !KidsBlockedTmdbGenres.Contains(g.Id)).ToList();
            tGenres = tGenres.Where(g => !KidsBlockedTmdbGenres.Contains(g.Id)).ToList();
        }

        var mProv = await movieProvTask.ConfigureAwait(false);
        var tProv = await tvProvTask.ConfigureAwait(false);
        var langs = await langTask.ConfigureAwait(false);

        var filters = new SeerrDiscoverFilters(
            WatchRegion: cleanRegion,
            MovieGenres: mGenres,
            TvGenres: tGenres,
            MovieWatchProviders: mProv,
            TvWatchProviders: tProv,
            Languages: langs);

        if (mGenres.Count > 0 || tGenres.Count > 0 || langs.Count > 0)
        {
            PruneBoundedSeerrCache(DiscoverFiltersCache, 32, v => v.ExpiresAtUtc);
            DiscoverFiltersCache[cacheKey] = new CachedDiscoverFilters(filters, DateTime.UtcNow.AddHours(6));
        }

        return filters;
    }

    public static async Task<List<SeerrNamedId>> LookupDiscoverEntityAsync(
        PluginConfiguration config,
        string? kind,
        string? query,
        CancellationToken cancellationToken = default)
    {
        var items = new List<SeerrNamedId>();
        var cleanKind = (kind ?? string.Empty).Trim().ToLowerInvariant();
        var q = (query ?? string.Empty).Trim();
        if (q.Length < 2 || !IsConfigured(config) || cleanKind is not ("keyword" or "studio" or "person" or "network"))
        {
            return items;
        }

        if (q.Length > 80)
        {
            q = q.Substring(0, 80).Trim();
        }

        if (cleanKind == "network")
        {
            foreach (var net in KnownTvNetworks)
            {
                if (net.Name.Contains(q, StringComparison.OrdinalIgnoreCase))
                {
                    items.Add(net);
                    if (items.Count >= 12)
                    {
                        break;
                    }
                }
            }

            return items;
        }

        var baseUrl = NormalizeBaseUrl(config.SeerrUrl);
        if (IsTemporarilyUnreachable(baseUrl))
        {
            return items;
        }

        var apiKey = config.SeerrApiKey.Trim();
        await ValidateSafeSeerrBaseUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false);
        var apiCtx = await ResolveSeerrApiUserContextAsync(baseUrl, apiKey, cancellationToken).ConfigureAwait(false);

        var url = cleanKind switch
        {
            "keyword" => $"{baseUrl}/api/v1/search/keyword?query={EncodeSeerrQueryParam(q)}",
            "studio" => $"{baseUrl}/api/v1/search/company?query={EncodeSeerrQueryParam(q)}",
            _ => $"{baseUrl}/api/v1/search?page=1&query={EncodeSeerrQueryParam(q)}",
        };

        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiCtx?.ApiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            return items;
        }

        var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        using var doc = JsonDocument.Parse(raw);
        if (!doc.RootElement.TryGetProperty("results", out var arr) || arr.ValueKind != JsonValueKind.Array)
        {
            return items;
        }

        var seen = new HashSet<int>();
        foreach (var el in arr.EnumerateArray())
        {
            if (cleanKind == "person" && (!string.Equals(JsonStr(el, "mediaType"), "person", StringComparison.OrdinalIgnoreCase) || JsonBool(el, "adult")))
            {
                continue;
            }

            var id = JsonInt(el, "id", 0);
            var name = JsonStr(el, "name").Trim();
            if (id <= 0 || string.IsNullOrEmpty(name) || !seen.Add(id))
            {
                continue;
            }

            var imgProp = cleanKind == "person" ? "profilePath" : (cleanKind == "studio" ? "logoPath" : null);
            var builtImg = imgProp != null ? BuildSafeTmdbImageUrl(JsonStr(el, imgProp), "w185") : string.Empty;
            var img = string.IsNullOrEmpty(builtImg) ? null : builtImg;

            items.Add(new SeerrNamedId(id, name, img));
            if (items.Count >= 12)
            {
                break;
            }
        }

        return items;
    }

    private static bool IsRequestableMediaStatus(SeerrMediaItem item) => item.MediaStatus is 1 or 4;

    private static async Task<List<SeerrMediaItem>> ResolveExternalIdCoreAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        SeerrExternalIdQuery ext,
        bool isKidsProfile,
        CancellationToken cancellationToken)
    {
        var list = new List<SeerrMediaItem>();
        if (ext.Kind == "tmdb")
        {
            var types = ext.SubType != null ? new[] { ext.SubType } : new[] { "movie", "tv" };
            var tasks = types.Select(async mt =>
            {
                try
                {
                    using var resp = await SendSeerrWithCircuitBreakerAsync(
                        HttpMethod.Get,
                        $"{baseUrl}/api/v1/{mt}/{ext.Value}",
                        baseUrl,
                        apiKey,
                        apiUserHeader,
                        null,
                        cancellationToken).ConfigureAwait(false);
                    if ((int)resp.StatusCode == 404)
                    {
                        return ((SeerrMediaItem?)null, Succeeded: true);
                    }

                    if (!resp.IsSuccessStatusCode)
                    {
                        return ((SeerrMediaItem?)null, Succeeded: false);
                    }

                    var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
                    using var doc = JsonDocument.Parse(raw);
                    return (TryParseSeerrMediaItem(doc.RootElement, isKidsProfile, mt, out var item) ? item : null, Succeeded: true);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch
                {
                    return ((SeerrMediaItem?)null, Succeeded: false);
                }
            }).ToArray();

            var found = await Task.WhenAll(tasks).ConfigureAwait(false);
            var anySucceeded = false;
            foreach (var (it, ok) in found)
            {
                if (ok)
                {
                    anySucceeded = true;
                }

                if (it != null)
                {
                    list.Add(it);
                }
            }

            if (!anySucceeded)
            {
                throw new InvalidOperationException("Seerr external ID lookup failed.");
            }

            return list;
        }

        // imdb:tt... and tvdb:... are natively resolved by Seerr's /api/v1/search
        var qToken = $"{ext.Kind}:{ext.Value}";
        var url = $"{baseUrl}/api/v1/search?page=1&query={EncodeSeerrQueryParam(qToken)}";
        var (resolved, searchOk) = await FetchDiscoverItemsSafeAsync(baseUrl, apiKey, apiUserHeader, url, null, isKidsProfile, 12, cancellationToken).ConfigureAwait(false);
        if (!searchOk)
        {
            throw new InvalidOperationException("Seerr external ID lookup failed.");
        }

        return resolved;
    }

    private static async Task<SeerrDiscoverPage> FetchOverviewShelvesAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        bool isKidsProfile,
        bool mapped,
        string availability,
        CancellationToken cancellationToken)
    {
        (string Key, string Title, string MediaType, string Url, string? FallbackType)[] shelfDefs;
        if (isKidsProfile)
        {
            var today = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            const string kidsMovieQs = "&certificationCountry=US&certificationLte=PG";
            const string kidsTvQs = "&certificationCountry=US&certificationLte=TV-PG";
            shelfDefs = new (string, string, string, string, string?)[]
            {
                ("popular_movies", "Popular Family Movies", "movie", $"{baseUrl}/api/v1/discover/movies?page=1{kidsMovieQs}", "movie"),
                ("popular_tv", "Popular Kids Series", "tv", $"{baseUrl}/api/v1/discover/tv?page=1{kidsTvQs}", "tv"),
                ("top_rated_movies", "Top Rated Movies", "movie", $"{baseUrl}/api/v1/discover/movies?page=1&sortBy=vote_average.desc&voteCountGte=200{kidsMovieQs}", "movie"),
                ("top_rated_tv", "Top Rated Series", "tv", $"{baseUrl}/api/v1/discover/tv?page=1&sortBy=vote_average.desc&voteCountGte=200{kidsTvQs}", "tv"),
                ("upcoming_movies", "Upcoming Movies", "movie", $"{baseUrl}/api/v1/discover/movies?page=1&primaryReleaseDateGte={today}{kidsMovieQs}", "movie"),
                ("upcoming_tv", "Upcoming Series", "tv", $"{baseUrl}/api/v1/discover/tv?page=1&firstAirDateGte={today}{kidsTvQs}", "tv"),
            };
        }
        else
        {
            shelfDefs = new (string, string, string, string, string?)[]
            {
                ("trending", "Trending Now", "all", $"{baseUrl}/api/v1/discover/trending?page=1", null),
                ("popular_movies", "Popular Movies", "movie", $"{baseUrl}/api/v1/discover/movies?page=1", "movie"),
                ("popular_tv", "Popular Series", "tv", $"{baseUrl}/api/v1/discover/tv?page=1", "tv"),
                ("upcoming_movies", "Upcoming Movies", "movie", $"{baseUrl}/api/v1/discover/movies/upcoming?page=1", "movie"),
                ("upcoming_tv", "Upcoming Series", "tv", $"{baseUrl}/api/v1/discover/tv/upcoming?page=1", "tv"),
            };
        }

        var tasks = shelfDefs.Select(async def =>
        {
            var (items, _) = await FetchDiscoverItemsSafeAsync(baseUrl, apiKey, apiUserHeader, def.Url, def.FallbackType, isKidsProfile, 20, cancellationToken).ConfigureAwait(false);
            if (availability == "requestable")
            {
                items = items.Where(IsRequestableMediaStatus).ToList();
            }

            return new SeerrDiscoverShelf(def.Key, def.Title, def.MediaType, items);
        }).ToArray();

        var shelves = (await Task.WhenAll(tasks).ConfigureAwait(false))
            .Where(s => s.Items.Count > 0)
            .ToList();

        var flat = shelves.Count > 0 ? shelves[0].Items : new List<SeerrMediaItem>();
        return new SeerrDiscoverPage(
            Feed: "overview",
            MediaType: "all",
            Page: 1,
            TotalPages: 1,
            TotalResults: shelves.Sum(s => s.Items.Count),
            MappedToSeerrUser: mapped,
            Results: flat,
            Shelves: shelves);
    }

    private static async Task<SeerrDiscoverPage> EnrichSparseWatchlistItemsAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        SeerrDiscoverPage page,
        bool isKidsProfile,
        string availability,
        CancellationToken cancellationToken)
    {
        if (page.Results.Count == 0 || !page.Results.Any(i => string.IsNullOrEmpty(i.PosterUrl)))
        {
            return page;
        }

        using var sem = new SemaphoreSlim(4, 4);
        var toEnrich = page.Results.Take(20).ToList();
        var tasks = toEnrich.Select(async it =>
        {
            if (!string.IsNullOrEmpty(it.PosterUrl))
            {
                return (Keep: true, Item: it);
            }

            await sem.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                using var resp = await SendSeerrWithCircuitBreakerAsync(
                    HttpMethod.Get,
                    $"{baseUrl}/api/v1/{it.MediaType}/{it.TmdbId.ToString(CultureInfo.InvariantCulture)}",
                    baseUrl,
                    apiKey,
                    apiUserHeader,
                    null,
                    cancellationToken).ConfigureAwait(false);
                if (!resp.IsSuccessStatusCode)
                {
                    return (Keep: !isKidsProfile, Item: it);
                }

                var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
                using var doc = JsonDocument.Parse(raw);
                if (!TryParseSeerrMediaItem(doc.RootElement, isKidsProfile, it.MediaType, out var enriched))
                {
                    return (Keep: false, Item: it);
                }

                if (availability == "requestable" && !IsRequestableMediaStatus(enriched))
                {
                    return (Keep: false, Item: enriched);
                }

                return (Keep: true, Item: enriched);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch
            {
                return (Keep: !isKidsProfile, Item: it);
            }
            finally
            {
                sem.Release();
            }
        }).ToArray();

        var resolved = (await Task.WhenAll(tasks).ConfigureAwait(false))
            .Where(x => x.Keep)
            .Select(x => x.Item)
            .ToList();
        if (page.Results.Count > 20)
        {
            resolved.AddRange(page.Results.Skip(20));
        }

        return page with { Results = resolved };
    }

    private static async Task<SeerrDiscoverPage> FetchWatchlistPageAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        string primaryUrl,
        string fallbackUrl,
        string mediaType,
        bool isKidsProfile,
        bool mapped,
        string availability,
        CancellationToken cancellationToken)
    {
        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, primaryUrl, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (resp.IsSuccessStatusCode)
        {
            var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            return ParseDiscoverListJson(raw, "watchlist", mediaType, null, isKidsProfile, mapped, availability);
        }

        // Only fall back to /api/v1/discover/watchlist when the server does not implement /api/v1/user/{id}/watchlist (404/405/501)
        var code = (int)resp.StatusCode;
        if ((code == 404 || code == 405 || code == 501) && !IsTemporarilyUnreachable(baseUrl))
        {
            return await FetchDiscoverListPageAsync(baseUrl, apiKey, apiUserHeader, fallbackUrl, "watchlist", mediaType, null, isKidsProfile, mapped, availability, cancellationToken).ConfigureAwait(false);
        }

        throw new InvalidOperationException($"Seerr watchlist returned HTTP {code}.");
    }

    private static async Task<SeerrDiscoverPage> FetchDiscoverListPageAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        string url,
        string feed,
        string mediaType,
        string? fallbackMediaType,
        bool isKidsProfile,
        bool mapped,
        string availability,
        CancellationToken cancellationToken)
    {
        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Seerr discover returned HTTP {(int)resp.StatusCode}.");
        }

        var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        return ParseDiscoverListJson(raw, feed, mediaType, fallbackMediaType, isKidsProfile, mapped, availability);
    }

    private static SeerrDiscoverPage ParseDiscoverListJson(
        string raw,
        string feed,
        string mediaType,
        string? fallbackMediaType,
        bool isKidsProfile,
        bool mapped,
        string availability)
    {
        using var doc = JsonDocument.Parse(raw);
        var root = doc.RootElement;
        var pageNum = Math.Max(1, JsonInt(root, "page", 1));
        var totalPages = Math.Clamp(JsonInt(root, "totalPages", 1), 1, 50);
        var totalResults = Math.Max(0, JsonInt(root, "totalResults", 0));
        var items = new List<SeerrMediaItem>();

        if (root.TryGetProperty("results", out var results) && results.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in results.EnumerateArray())
            {
                if (TryParseSeerrMediaItem(el, isKidsProfile, fallbackMediaType, out var item))
                {
                    if (mediaType is "movie" or "tv" && feed is "trending" or "watchlist" or "search" && item.MediaType != mediaType)
                    {
                        continue;
                    }

                    if (availability == "requestable" && !IsRequestableMediaStatus(item))
                    {
                        continue;
                    }

                    items.Add(item);
                }
            }
        }

        return new SeerrDiscoverPage(feed, mediaType, pageNum, totalPages, totalResults, mapped, items);
    }

    private static async Task<SeerrDiscoverPage> GetCollectionCoreAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        int collectionId,
        bool isKidsProfile,
        bool mapped,
        string availability,
        CancellationToken cancellationToken)
    {
        var url = $"{baseUrl}/api/v1/collection/{collectionId.ToString(CultureInfo.InvariantCulture)}";
        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Seerr collection returned HTTP {(int)resp.StatusCode}.");
        }

        var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        using var doc = JsonDocument.Parse(raw);
        var root = doc.RootElement;
        var colName = JsonStr(root, "name").Trim();
        var colOverview = JsonStr(root, "overview").Trim();
        var colBackdrop = BuildSafeTmdbImageUrl(JsonStr(root, "backdropPath"), "w1280");
        var items = new List<SeerrMediaItem>();

        if (root.TryGetProperty("parts", out var parts) && parts.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in parts.EnumerateArray())
            {
                if (TryParseSeerrMediaItem(el, isKidsProfile, "movie", out var item))
                {
                    if (availability == "requestable" && !IsRequestableMediaStatus(item))
                    {
                        continue;
                    }

                    items.Add(item);
                }
            }
        }

        return new SeerrDiscoverPage(
            Feed: "collection",
            MediaType: "movie",
            Page: 1,
            TotalPages: 1,
            TotalResults: items.Count,
            MappedToSeerrUser: mapped,
            Results: items,
            CollectionName: colName,
            CollectionOverview: colOverview,
            CollectionBackdropUrl: colBackdrop);
    }

    private static async Task<SeerrDiscoverPage> GetPersonCreditsCoreAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        int personId,
        string mediaTypeFilter,
        bool isKidsProfile,
        bool mapped,
        string availability,
        CancellationToken cancellationToken)
    {
        var url = $"{baseUrl}/api/v1/person/{personId.ToString(CultureInfo.InvariantCulture)}/combined_credits";
        using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            throw new InvalidOperationException($"Seerr person credits returned HTTP {(int)resp.StatusCode}.");
        }

        var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        using var doc = JsonDocument.Parse(raw);
        var root = doc.RootElement;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var weighted = new List<(double Score, SeerrMediaItem Item)>();

        void ReadCreditArray(string propName)
        {
            if (!root.TryGetProperty(propName, out var arr) || arr.ValueKind != JsonValueKind.Array)
            {
                return;
            }

            foreach (var el in arr.EnumerateArray())
            {
                if (!TryParseSeerrMediaItem(el, isKidsProfile, null, out var item))
                {
                    continue;
                }

                if (mediaTypeFilter is "movie" or "tv" && item.MediaType != mediaTypeFilter)
                {
                    continue;
                }

                if (availability == "requestable" && !IsRequestableMediaStatus(item))
                {
                    continue;
                }

                var key = $"{item.MediaType}:{item.TmdbId.ToString(CultureInfo.InvariantCulture)}";
                if (!seen.Add(key))
                {
                    continue;
                }

                var pop = JsonDouble(el, "popularity");
                weighted.Add((pop, item));
            }
        }

        ReadCreditArray("cast");
        ReadCreditArray("crew");

        var ordered = weighted
            .OrderByDescending(x => x.Score)
            .ThenByDescending(x => x.Item.Year, StringComparer.Ordinal)
            .Take(40)
            .Select(x => x.Item)
            .ToList();

        return new SeerrDiscoverPage("person", mediaTypeFilter, 1, 1, ordered.Count, mapped, ordered);
    }

    private static async Task<(List<SeerrMediaItem> Items, bool Succeeded)> FetchDiscoverItemsSafeAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        string url,
        string? fallbackMediaType,
        bool isKidsProfile,
        int maxItems,
        CancellationToken cancellationToken)
    {
        var items = new List<SeerrMediaItem>();
        try
        {
            using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return (items, false);
            }

            var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(raw);
            if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
            {
                return (items, true);
            }

            foreach (var el in results.EnumerateArray())
            {
                if (TryParseSeerrMediaItem(el, isKidsProfile, fallbackMediaType, out var item))
                {
                    items.Add(item);
                    if (items.Count >= maxItems)
                    {
                        break;
                    }
                }
            }

            return (items, true);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return (items, false);
        }
    }

    private static async Task<List<SeerrNamedId>> FetchNamedListSafeAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        string url,
        string idProp,
        string nameProp,
        string? logoProp,
        int maxItems,
        bool sortByDisplayPriority,
        CancellationToken cancellationToken)
    {
        var list = new List<SeerrNamedId>();
        try
        {
            using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, url, baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return list;
            }

            var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
            {
                return list;
            }

            var seen = new HashSet<int>();
            var ranked = new List<(int Priority, int Order, SeerrNamedId Item)>();
            var order = 0;
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                var id = JsonInt(el, idProp, 0);
                if (id <= 0)
                {
                    id = JsonInt(el, "provider_id", 0);
                }

                var name = FirstNonEmpty(JsonStr(el, nameProp), JsonStr(el, "provider_name")).Trim();
                if (id <= 0 || string.IsNullOrEmpty(name) || !seen.Add(id))
                {
                    continue;
                }

                string? img = null;
                if (!string.IsNullOrEmpty(logoProp))
                {
                    var rawLogo = FirstNonEmpty(JsonStr(el, logoProp), JsonStr(el, "logo_path"));
                    var built = BuildSafeTmdbImageUrl(rawLogo, "w92");
                    if (!string.IsNullOrEmpty(built))
                    {
                        img = built;
                    }
                }

                var prio = sortByDisplayPriority
                    ? JsonInt(el, "displayPriority", JsonInt(el, "display_priority", 999))
                    : 0;
                ranked.Add((prio, order++, new SeerrNamedId(id, name, img)));
            }

            if (sortByDisplayPriority)
            {
                ranked.Sort((a, b) =>
                {
                    var cmp = a.Priority.CompareTo(b.Priority);
                    return cmp != 0 ? cmp : a.Order.CompareTo(b.Order);
                });
            }

            foreach (var entry in ranked.Take(maxItems))
            {
                list.Add(entry.Item);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
        }

        return list;
    }

    private static async Task<List<(string Code, string Name)>> FetchLanguagesSafeAsync(
        string baseUrl,
        string apiKey,
        string? apiUserHeader,
        CancellationToken cancellationToken)
    {
        var list = new List<(string Code, string Name)>();
        try
        {
            using var resp = await SendSeerrWithCircuitBreakerAsync(HttpMethod.Get, baseUrl + "/api/v1/languages", baseUrl, apiKey, apiUserHeader, null, cancellationToken).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return list;
            }

            var raw = await resp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
            {
                return list;
            }

            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                var code = JsonStr(el, "iso_639_1").Trim().ToLowerInvariant();
                var name = FirstNonEmpty(JsonStr(el, "english_name"), JsonStr(el, "name"));
                if (!TwoLetterLangRegex.IsMatch(code) || string.IsNullOrEmpty(name) || !seen.Add(code))
                {
                    continue;
                }

                list.Add((code, name));
            }

            list.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
        }

        return list;
    }

    internal static bool TryParseSeerrMediaItem(
        JsonElement el,
        bool isKidsProfile,
        string? fallbackMediaType,
        out SeerrMediaItem item)
    {
        item = default!;
        if (el.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var mediaType = FirstNonEmpty(JsonStr(el, "mediaType"), JsonStr(el, "type")).Trim().ToLowerInvariant();
        if (mediaType == "show")
        {
            mediaType = "tv";
        }

        if (string.IsNullOrEmpty(mediaType) && !string.IsNullOrEmpty(fallbackMediaType))
        {
            mediaType = fallbackMediaType;
        }

        if (mediaType is not ("movie" or "tv"))
        {
            return false;
        }

        var isAdult = JsonBool(el, "adult");
        var isMature = HasMatureDetailGenres(el);
        var tmdbId = JsonInt(el, "tmdbId", 0);
        if (tmdbId <= 0)
        {
            tmdbId = JsonInt(el, "id", 0);
        }

        if (tmdbId <= 0)
        {
            return false;
        }

        var title = FirstNonEmpty(JsonStr(el, "title"), JsonStr(el, "name"), JsonStr(el, "originalTitle"), JsonStr(el, "originalName"));
        if (string.IsNullOrEmpty(title))
        {
            return false;
        }

        var dateRaw = FirstNonEmpty(JsonStr(el, "releaseDate"), JsonStr(el, "firstAirDate"));
        var year = dateRaw.Length >= 4 && int.TryParse(dateRaw.AsSpan(0, 4), out var yr) && yr >= 1888 && yr <= 2100
            ? yr.ToString(CultureInfo.InvariantCulture)
            : string.Empty;

        var overview = JsonStr(el, "overview").Trim();
        var rating = Math.Round(Math.Clamp(JsonDouble(el, "voteAverage"), 0, 10), 1);
        var posterUrl = BuildSafeTmdbImageUrl(JsonStr(el, "posterPath"), "w342");
        var backdropUrl = BuildSafeTmdbImageUrl(JsonStr(el, "backdropPath"), "w1280");

        var metaKey = $"{mediaType}:{tmdbId.ToString(CultureInfo.InvariantCulture)}";
        if (MediaMetaCache.TryGetValue(metaKey, out var cachedMeta) && cachedMeta.ExpiresAtUtc > DateTime.UtcNow)
        {
            isAdult = isAdult || cachedMeta.IsAdult;
            isMature = isMature || cachedMeta.IsMatureForKids;
            if (string.IsNullOrEmpty(year))
            {
                year = cachedMeta.Year;
            }

            if (string.IsNullOrEmpty(posterUrl))
            {
                posterUrl = cachedMeta.PosterUrl;
            }

            if (string.IsNullOrEmpty(backdropUrl))
            {
                backdropUrl = cachedMeta.BackdropUrl;
            }
        }

        var mediaStatus = 1;
        int? downloadProgress = null;
        var isDownloading = false;
        string? jfMediaId = null;
        int? tvdbId = null;
        if (el.TryGetProperty("mediaInfo", out var mi) && mi.ValueKind == JsonValueKind.Object)
        {
            var stStandard = NormalizeMediaStatus(JsonInt(mi, "status", 1));
            var st4k = NormalizeMediaStatus(JsonInt(mi, "status4k", 1));
            mediaStatus = stStandard != 1 ? stStandard : st4k;
            (isDownloading, downloadProgress) = ExtractDownloadProgress(mi);
            var jfId = FirstNonEmpty(JsonStr(mi, "jellyfinMediaId"), JsonStr(mi, "jellyfinMediaId4k"));
            if (!string.IsNullOrEmpty(jfId))
            {
                jfMediaId = jfId;
            }

            var rawTvdb = JsonInt(mi, "tvdbId", 0);
            if (rawTvdb > 0)
            {
                tvdbId = rawTvdb;
            }
        }

        StoreCachedMediaMeta(mediaType, tmdbId, title, year, posterUrl, backdropUrl, tvdbId, isAdult, isMature);

        if (isAdult || (isKidsProfile && isMature))
        {
            return false;
        }

        var statusLabel = isDownloading && mediaStatus is 2 or 3
            ? (downloadProgress.HasValue && downloadProgress.Value > 0 ? $"Downloading · {downloadProgress.Value}%" : "Downloading")
            : MapStatusLabel(mediaStatus);

        item = new SeerrMediaItem(
            TmdbId: tmdbId,
            MediaType: mediaType,
            Title: title,
            Year: year,
            Overview: overview,
            Rating: rating,
            PosterUrl: posterUrl,
            BackdropUrl: backdropUrl,
            MediaStatus: mediaStatus,
            StatusLabel: statusLabel,
            DownloadProgress: isDownloading ? downloadProgress : null,
            JellyfinMediaId: jfMediaId);
        return true;
    }
}
