using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using Jellyfin.Plugin.StreamFlix.Services;
using Xunit;

namespace Jellyfin.Plugin.StreamFlix.Tests;

public class SeerrDiscoverTests
{
    [Theory]
    [InlineData("tmdb:157336", "tmdb", null, "157336")]
    [InlineData("tmdb:movie:157336", "tmdb", "movie", "157336")]
    [InlineData("TMDB : TV : 1396", "tmdb", "tv", "1396")]
    [InlineData("imdb:tt0816692", "imdb", null, "tt0816692")]
    [InlineData("imdb:0816692", "imdb", null, "tt0816692")]
    [InlineData("tt0816692", "imdb", null, "tt0816692")]
    [InlineData("TT0133093", "imdb", null, "tt0133093")]
    [InlineData("tvdb:81189", "tvdb", null, "81189")]
    public void TryParseExternalIdQuery_ParsesValidTokens(string input, string expectedKind, string? expectedSubType, string expectedValue)
    {
        var parsed = StreamFlixSeerrService.TryParseExternalIdQuery(input);
        Assert.NotNull(parsed);
        Assert.Equal(expectedKind, parsed!.Kind);
        Assert.Equal(expectedSubType, parsed.SubType);
        Assert.Equal(expectedValue, parsed.Value);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("Interstellar")]
    [InlineData("tmdb:0")]
    [InlineData("tmdb:-5")]
    [InlineData("tmdb:abc")]
    [InlineData("tmdb:person:525")]
    [InlineData("imdb:movie:tt0816692")]
    [InlineData("tvdb:tv:81189")]
    [InlineData("imdb:tt123")]
    [InlineData("imdb:tt12345678901234")]
    [InlineData("tvdb:0")]
    [InlineData("foo:12345")]
    public void TryParseExternalIdQuery_RejectsInvalidOrPlainTextQueries(string? input)
    {
        Assert.Null(StreamFlixSeerrService.TryParseExternalIdQuery(input));
    }

    [Fact]
    public void ParseBoundedPositiveIntList_DeduplicatesClampsAndRespectsMaxCount()
    {
        var list = StreamFlixSeerrService.ParseBoundedPositiveIntList("28, 12 | 28; -5, 0, abc, 878 16 14 35", maxCount: 4, maxValue: 1000);
        Assert.Equal(new[] { 28, 12, 878, 16 }, list);
    }

    [Fact]
    public void NormalizeDiscoverCriteria_NormalizesSortRangesCapsAndBuildsMovieUrl()
    {
        var c = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed: "movies",
            mediaType: "tv", // feed=movies must enforce movie mediaType
            sortBy: "vote_average.desc",
            genres: "28,878,28,12",
            yearFrom: 2025,
            yearTo: 2010, // swapped
            minRating: 9.2,
            maxRating: 7.4, // swapped
            minVotes: null, // defaults to 200 on vote_average.desc
            language: "EN",
            watchRegion: "us",
            watchProviders: "8,9,337",
            minRuntime: 180,
            maxRuntime: 90, // swapped
            studioId: 420,
            networkId: 213, // ignored on movie URL
            personId: null,
            collectionId: null,
            keywords: "9715,180547",
            certification: "pg-13",
            availability: "REQUESTABLE",
            page: 999, // clamped to 50
            query: null,
            isKidsProfile: false);

        Assert.Equal("movies", c.Feed);
        Assert.Equal("movie", c.MediaType);
        Assert.Equal("vote_average.desc", c.SortBy);
        Assert.Equal(new[] { 28, 878, 12 }, c.Genres);
        Assert.Equal(2010, c.YearFrom);
        Assert.Equal(2025, c.YearTo);
        Assert.Equal(7.4, c.MinRating);
        Assert.Equal(9.2, c.MaxRating);
        Assert.Equal(200, c.MinVotes);
        Assert.Equal("en", c.Language);
        Assert.Equal("US", c.WatchRegion);
        Assert.Equal(new[] { 8, 9, 337 }, c.WatchProviders);
        Assert.Equal(90, c.MinRuntime);
        Assert.Equal(180, c.MaxRuntime);
        Assert.Equal("PG-13", c.Certification);
        Assert.Equal("requestable", c.Availability);
        Assert.Equal(50, c.Page);

        var url = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", c, isKidsProfile: false);
        Assert.StartsWith("https://seerr.example.com/api/v1/discover/movies?", url, StringComparison.Ordinal);
        Assert.Contains("page=50", url, StringComparison.Ordinal);
        Assert.Contains("sortBy=vote_average.desc", url, StringComparison.Ordinal);
        Assert.Contains("genre=28,878,12", url, StringComparison.Ordinal);
        Assert.Contains("primaryReleaseDateGte=2010-01-01", url, StringComparison.Ordinal);
        Assert.Contains("primaryReleaseDateLte=2025-12-31", url, StringComparison.Ordinal);
        Assert.Contains("voteAverageGte=7.4", url, StringComparison.Ordinal);
        Assert.Contains("voteAverageLte=9.2", url, StringComparison.Ordinal);
        Assert.Contains("voteCountGte=200", url, StringComparison.Ordinal);
        Assert.Contains("language=en", url, StringComparison.Ordinal);
        Assert.Contains("watchRegion=US", url, StringComparison.Ordinal);
        Assert.Contains("watchProviders=8%7C9%7C337", url, StringComparison.Ordinal);
        Assert.Contains("withRuntimeGte=90", url, StringComparison.Ordinal);
        Assert.Contains("withRuntimeLte=180", url, StringComparison.Ordinal);
        Assert.Contains("studio=420", url, StringComparison.Ordinal);
        Assert.DoesNotContain("network=", url, StringComparison.Ordinal);
        Assert.Contains("keywords=9715,180547", url, StringComparison.Ordinal);
        Assert.Contains("certificationCountry=US", url, StringComparison.Ordinal);
        Assert.Contains("certification=PG-13", url, StringComparison.Ordinal);
        Assert.DoesNotContain("certificationLte=", url, StringComparison.Ordinal);
    }

    [Fact]
    public void NormalizeDiscoverCriteria_MapsTvSortAndNetworkAndDefaultWatchRegion()
    {
        var c = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed: null,
            mediaType: null,
            sortBy: "release_date.desc",
            genres: null,
            yearFrom: 2020,
            yearTo: null,
            minRating: null,
            maxRating: null,
            minVotes: null,
            language: "invalid_lang",
            watchRegion: "bad",
            watchProviders: "8",
            minRuntime: null,
            maxRuntime: null,
            studioId: 420,
            networkId: 213, // infers tv feed
            personId: null,
            collectionId: null,
            keywords: null,
            certification: "TV-14",
            availability: "other",
            page: -2,
            query: null,
            isKidsProfile: false);

        Assert.Equal("tv", c.Feed);
        Assert.Equal("tv", c.MediaType);
        Assert.Equal("first_air_date.desc", c.SortBy);
        Assert.Equal(string.Empty, c.Language);
        Assert.Equal("US", c.WatchRegion);
        Assert.Equal("all", c.Availability);
        Assert.Equal(1, c.Page);

        var url = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", c, isKidsProfile: false);
        Assert.StartsWith("https://seerr.example.com/api/v1/discover/tv?", url, StringComparison.Ordinal);
        Assert.Contains("sortBy=first_air_date.desc", url, StringComparison.Ordinal);
        Assert.Contains("firstAirDateGte=2020-01-01", url, StringComparison.Ordinal);
        Assert.Contains("network=213", url, StringComparison.Ordinal);
        Assert.DoesNotContain("studio=", url, StringComparison.Ordinal);
        Assert.Contains("certification=TV-14", url, StringComparison.Ordinal);
    }

    [Fact]
    public void NormalizeDiscoverCriteria_EnforcesKidsGenreAndCertificationClamping()
    {
        var movieKids = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed: "movies",
            mediaType: "movie",
            sortBy: "bad_sort",
            genres: "16,27,53,80,10752,10751",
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
            collectionId: null,
            keywords: null,
            certification: "R",
            availability: null,
            page: 1,
            query: null,
            isKidsProfile: true);

        Assert.Equal("popularity.desc", movieKids.SortBy);
        Assert.Equal(new[] { 16, 10751 }, movieKids.Genres);
        Assert.Equal("PG", movieKids.Certification);

        var movieUrl = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", movieKids, isKidsProfile: true);
        Assert.Contains("certificationCountry=US&certificationLte=PG", movieUrl, StringComparison.Ordinal);

        var tvKids = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed: "tv",
            mediaType: "tv",
            sortBy: null,
            genres: "10762,27",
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
            collectionId: null,
            keywords: null,
            certification: "TV-MA",
            availability: null,
            page: 1,
            query: null,
            isKidsProfile: true);

        Assert.Equal(new[] { 10762 }, tvKids.Genres);
        Assert.Equal("TV-PG", tvKids.Certification);

        var tvUrl = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", tvKids, isKidsProfile: true);
        Assert.Contains("certificationCountry=US&certificationLte=TV-PG", tvUrl, StringComparison.Ordinal);

        // Kids trending and upcoming feeds must route to certification-bounded discover endpoints
        var kidsTrending = StreamFlixSeerrService.NormalizeDiscoverCriteria("trending", "all", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, isKidsProfile: true);
        var kidsTrendingUrl = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", kidsTrending, isKidsProfile: true);
        Assert.StartsWith("https://seerr.example.com/api/v1/discover/movies?", kidsTrendingUrl, StringComparison.Ordinal);
        Assert.Contains("certificationCountry=US&certificationLte=PG", kidsTrendingUrl, StringComparison.Ordinal);

        var kidsUpcomingTv = StreamFlixSeerrService.NormalizeDiscoverCriteria("upcoming_tv", "tv", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, isKidsProfile: true);
        var kidsUpcomingTvUrl = StreamFlixSeerrService.BuildDiscoverQueryUrl("https://seerr.example.com", kidsUpcomingTv, isKidsProfile: true);
        Assert.StartsWith("https://seerr.example.com/api/v1/discover/tv?", kidsUpcomingTvUrl, StringComparison.Ordinal);
        Assert.Contains("firstAirDateGte=", kidsUpcomingTvUrl, StringComparison.Ordinal);
        Assert.Contains("certificationCountry=US&certificationLte=TV-PG", kidsUpcomingTvUrl, StringComparison.Ordinal);
    }

    [Fact]
    public void MediaMetaCache_StickyMatureAndAdultFlagsCannotBeDowngradedBySparsePayloads()
    {
        const int testTmdbId = 98765432;
        StreamFlixSeerrService.StoreCachedMediaMeta("movie", testTmdbId, "Mature Film", "2024", string.Empty, string.Empty, null, isAdult: true, isMatureForKids: true);
        StreamFlixSeerrService.StoreCachedMediaMeta("movie", testTmdbId, "Mature Film", "2024", string.Empty, string.Empty, null, isAdult: false, isMatureForKids: false);

        Assert.True(StreamFlixSeerrService.TryGetCachedMediaMetaFlags("movie", testTmdbId, out var isAdult, out var isMature));
        Assert.True(isAdult);
        Assert.True(isMature);

        using var sparseDoc = JsonDocument.Parse("{\"id\": 98765432, \"mediaType\": \"movie\", \"title\": \"Mature Film\"}");
        Assert.False(StreamFlixSeerrService.TryParseSeerrMediaItem(sparseDoc.RootElement, isKidsProfile: true, null, out _));
        Assert.False(StreamFlixSeerrService.TryParseSeerrMediaItem(sparseDoc.RootElement, isKidsProfile: false, null, out _));
    }

    [Fact]
    public void TryParseSeerrMediaItem_HandlesWatchlistRowSchemaAndBlocksKidsMatureGenres()
    {
        using var wlDoc = JsonDocument.Parse("{\"id\": 99, \"tmdbId\": 1396, \"type\": \"show\", \"title\": \"Breaking Bad\", \"genreIds\": [18, 80]}");
        Assert.True(StreamFlixSeerrService.TryParseSeerrMediaItem(wlDoc.RootElement, isKidsProfile: false, null, out var adultItem));
        Assert.Equal(1396, adultItem.TmdbId);
        Assert.Equal("tv", adultItem.MediaType);

        // Crime (80) must be blocked for Kids profiles
        Assert.False(StreamFlixSeerrService.TryParseSeerrMediaItem(wlDoc.RootElement, isKidsProfile: true, null, out _));
    }

    [Fact]
    public void FilterNavOrderForPublicScope_StripsDiscoverWhenDisabledOrUnauthenticated()
    {
        var nav = new[] { "movies", "discover", "lib:" + Guid.NewGuid().ToString("N"), "mylist" };
        Assert.Equal(new[] { "movies", "mylist" }, StreamFlixController.FilterNavOrderForPublicScope(nav, allowLibraries: false, allowDiscover: false));
        Assert.Equal(new[] { "movies", "discover", "mylist" }, StreamFlixController.FilterNavOrderForPublicScope(nav, allowLibraries: false, allowDiscover: true));
    }

    [Fact]
    public void NormalizeDiscoverCriteria_PersonIdDefaultsToAllMediaTypesWhenUnfiltered()
    {
        var c = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed: null,
            mediaType: null,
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
            personId: 525,
            collectionId: null,
            keywords: null,
            certification: null,
            availability: null,
            page: null,
            query: null,
            isKidsProfile: false);

        Assert.Equal(525, c.PersonId);
        Assert.Equal("all", c.MediaType);
    }

    [Fact]
    public void DiscoverNavTab_AllowlistedAndStrippedWhenDisabledOrDisallowedForProfile()
    {
        Assert.Equal(new[] { "movies", "discover", "mylist" }, StreamFlixController.NormalizeNavOrderIds(new[] { "movies", "DISCOVER", "discover", "mylist" }));
        Assert.Equal(new[] { "discover" }, StreamFlixController.NormalizeNavHiddenBuiltIns(new[] { "DISCOVER", "all", "unknown" }));

        var cfg = new PluginConfiguration
        {
            EnableSeerr = true,
            SeerrUrl = "https://seerr.example.com",
            SeerrApiKey = "test-api-key",
            EnableSeerrDiscover = true,
            SeerrAllowKids = false,
            NavOrder = new List<string> { "movies", "discover", "mylist" },
        };

        var adult = new StreamFlixProfileConfig { IsKids = false, SeerrRequestQuota = 0 };
        Assert.Equal(new[] { "movies", "discover", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, adult, allowLibraries: true));

        // Disabled via EnableSeerrDiscover=false
        cfg.EnableSeerrDiscover = false;
        Assert.Equal(new[] { "movies", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, adult, allowLibraries: true));

        // Disabled via profile SeerrRequestQuota < 0
        cfg.EnableSeerrDiscover = true;
        var blockedAdult = new StreamFlixProfileConfig { IsKids = false, SeerrRequestQuota = -1 };
        Assert.Equal(new[] { "movies", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, blockedAdult, allowLibraries: true));

        // Kids profile respects SeerrAllowKids
        var kids = new StreamFlixProfileConfig { IsKids = true, SeerrRequestQuota = 0 };
        Assert.Equal(new[] { "movies", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, kids, allowLibraries: true));

        cfg.SeerrAllowKids = true;
        Assert.Equal(new[] { "movies", "discover", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, kids, allowLibraries: true));

        // Unconfigured Seerr always strips discover
        cfg.EnableSeerr = false;
        Assert.Equal(new[] { "movies", "mylist" }, StreamFlixController.BuildEffectiveClientNavOrder(cfg, adult, allowLibraries: true));
    }

    [Fact]
    public void SeerrDiscoverDisabledErrorCode_ResolvesToSeerrForbidden()
    {
        Assert.Equal(
            StreamFlixErrorCodes.SeerrForbidden,
            StreamFlixErrorCodes.Resolve("seerr_discover_disabled", 403, "/StreamFlix/Seerr/Discover"));
        Assert.Equal(
            StreamFlixErrorCodes.SeerrRateLimited,
            StreamFlixErrorCodes.Resolve("seerr_rate_limited", 429, "/StreamFlix/Seerr/Discover"));
        Assert.Equal(
            StreamFlixErrorCodes.SeerrTimeout,
            StreamFlixErrorCodes.Resolve(null, 504, "/StreamFlix/Seerr/Discover"));
    }

    [Fact]
    public void PluginXmlFallback_PreservesEnableSeerrDiscoverDefaultAndExplicitFalse()
    {
        var tmpDir = Path.Combine(Path.GetTempPath(), "sf-discover-xml-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tmpDir);
        try
        {
            var defaultPath = Path.Combine(tmpDir, "default.xml");
            File.WriteAllText(defaultPath, "<PluginConfiguration><BrandName>Test</BrandName></PluginConfiguration>");
            var parsedDefault = Plugin.TryParseConfigurationXmlFallback(defaultPath);
            Assert.NotNull(parsedDefault);
            Assert.True(parsedDefault!.EnableSeerrDiscover);

            var falsePath = Path.Combine(tmpDir, "disabled.xml");
            File.WriteAllText(falsePath, "<PluginConfiguration><BrandName>Test</BrandName><EnableSeerrDiscover>false</EnableSeerrDiscover></PluginConfiguration>");
            var parsedFalse = Plugin.TryParseConfigurationXmlFallback(falsePath);
            Assert.NotNull(parsedFalse);
            Assert.False(parsedFalse!.EnableSeerrDiscover);
        }
        finally
        {
            try
            {
                Directory.Delete(tmpDir, recursive: true);
            }
            catch
            {
            }
        }
    }

    [Fact]
    public void NormalizeDiscoverCriteria_MapsTitleSortToOfficialSeerrSortOptions()
    {
        var movieTitleAsc = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            "movies", "movie", "title.asc", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, false);
        Assert.Equal("original_title.asc", movieTitleAsc.SortBy);

        var tvTitleAsc = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            "tv", "tv", "title.asc", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, false);
        Assert.Equal("original_name.asc", tvTitleAsc.SortBy);

        var movieRevenue = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            "movies", "movie", "revenue.desc", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, false);
        Assert.Equal("revenue.desc", movieRevenue.SortBy);
    }

    [Fact]
    public async Task SeerrDiscover_EndToEndHttpIntegration_FiltersWatchProvidersDetailsWatchlistAndLookup()
    {
        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();

        var prefix = $"http://127.0.0.1:{port}/";
        var recordedPaths = new ConcurrentQueue<string>();
        using var listener = new HttpListener();
        listener.Prefixes.Add(prefix);
        listener.Start();

        using var serverCts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var serverTask = Task.Run(async () =>
        {
            while (!serverCts.IsCancellationRequested)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = await listener.GetContextAsync().ConfigureAwait(false);
                }
                catch
                {
                    break;
                }

                var rawUrl = ctx.Request.RawUrl ?? "/";
                var pathOnly = ctx.Request.Url?.AbsolutePath ?? "/";
                recordedPaths.Enqueue(rawUrl);

                var statusCode = 200;
                string json;
                if (pathOnly == "/api/v1/auth/me")
                {
                    json = "{\"id\":1,\"permissions\":2}";
                }
                else if (pathOnly == "/api/v1/user")
                {
                    json = "{\"results\":[{\"id\":1,\"username\":\"admin\",\"email\":\"admin@local\",\"jellyfinUserId\":\"11111111111111111111111111111111\",\"permissions\":2}]}";
                }
                else if (pathOnly == "/api/v1/settings/public")
                {
                    json = "{\"partialRequestsEnabled\":true}";
                }
                else if (pathOnly is "/api/v1/service/radarr" or "/api/v1/service/sonarr")
                {
                    json = "[]";
                }
                else if (pathOnly == "/api/v1/genres/movie")
                {
                    json = "[{\"id\":878,\"name\":\"Science Fiction\"},{\"id\":27,\"name\":\"Horror\"}]";
                }
                else if (pathOnly == "/api/v1/genres/tv")
                {
                    json = "[{\"id\":10765,\"name\":\"Sci-Fi & Fantasy\"},{\"id\":80,\"name\":\"Crime\"}]";
                }
                else if (pathOnly == "/api/v1/watchproviders/movies")
                {
                    // Intentionally unsorted displayPriority so we verify sorting puts Netflix (0) before Disney+ (2) before Hulu (15)
                    json = "[{\"id\":15,\"name\":\"Hulu\",\"logoPath\":\"/hulu.jpg\",\"displayPriority\":15},{\"id\":337,\"name\":\"Disney+\",\"logoPath\":\"/disney.jpg\",\"displayPriority\":2},{\"id\":8,\"name\":\"Netflix\",\"logoPath\":\"/nf.jpg\",\"displayPriority\":0}]";
                }
                else if (pathOnly == "/api/v1/watchproviders/tv")
                {
                    json = "[{\"id\":350,\"name\":\"Apple TV+\",\"logoPath\":\"/atv.jpg\",\"displayPriority\":1}]";
                }
                else if (pathOnly == "/api/v1/languages")
                {
                    json = "[{\"iso_639_1\":\"en\",\"english_name\":\"English\"},{\"iso_639_1\":\"ja\",\"english_name\":\"Japanese\"}]";
                }
                else if (pathOnly == "/api/v1/user/1/watchlist")
                {
                    // Force fallback to /api/v1/discover/watchlist
                    statusCode = 404;
                    json = "{\"message\":\"Not Found\"}";
                }
                else if (pathOnly == "/api/v1/discover/watchlist")
                {
                    json = "{\"page\":1,\"totalPages\":1,\"totalResults\":1,\"results\":[{\"id\":438631,\"tmdbId\":438631,\"mediaType\":\"movie\",\"title\":\"Dune\"}]}";
                }
                else if (pathOnly == "/api/v1/movie/438631")
                {
                    json = "{\"id\":438631,\"title\":\"Dune\",\"tagline\":\"Beyond fear.\",\"releaseDate\":\"2021-10-22\",\"runtime\":155,\"voteAverage\":7.8,\"overview\":\"Desert planet.\",\"posterPath\":\"/dune.jpg\",\"backdropPath\":\"/dunebg.jpg\",\"genres\":[{\"id\":878,\"name\":\"Science Fiction\"}],\"productionCompanies\":[{\"id\":923,\"name\":\"Legendary Pictures\"}],\"collection\":{\"id\":726871,\"name\":\"Dune Collection\"},\"externalIds\":{\"imdbId\":\"tt1160419\"},\"credits\":{\"cast\":[{\"id\":1190668,\"name\":\"Timothee Chalamet\",\"profilePath\":\"/tc.jpg\"},{\"id\":999,\"name\":\"Adult Actor\",\"adult\":true}]},\"relatedVideos\":[{\"site\":\"YouTube\",\"type\":\"Teaser\",\"key\":\"1234567890A\"},{\"site\":\"YouTube\",\"type\":\"Trailer\",\"key\":\"n9xhJrPXop4\"},{\"site\":\"YouTube\",\"type\":\"Trailer\",\"key\":\"invalid-key-too-long\"}],\"mediaInfo\":{\"status\":1}}";
                }
                else if (pathOnly == "/api/v1/discover/movies")
                {
                    json = "{\"page\":1,\"totalPages\":2,\"totalResults\":40,\"results\":[{\"id\":438631,\"mediaType\":\"movie\",\"title\":\"Dune\",\"releaseDate\":\"2021-10-22\",\"voteAverage\":7.8,\"posterPath\":\"/dune.jpg\",\"backdropPath\":\"/dunebg.jpg\",\"mediaInfo\":{\"status\":1}}]}";
                }
                else if (pathOnly == "/api/v1/search/company")
                {
                    json = "{\"results\":[{\"id\":41077,\"name\":\"A24\",\"logoPath\":\"/a24.png\"}]}";
                }
                else
                {
                    json = "{\"page\":1,\"totalPages\":1,\"totalResults\":0,\"results\":[]}";
                }

                var bytes = Encoding.UTF8.GetBytes(json);
                ctx.Response.StatusCode = statusCode;
                ctx.Response.ContentType = "application/json";
                ctx.Response.ContentLength64 = bytes.Length;
                await ctx.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length, serverCts.Token).ConfigureAwait(false);
                ctx.Response.Close();
            }
        });

        try
        {
            StreamFlixSeerrService.ResetTransientCaches();
            var cfg = new PluginConfiguration
            {
                EnableSeerr = true,
                EnableSeerrDiscover = true,
                SeerrUrl = $"http://127.0.0.1:{port}",
                SeerrApiKey = "integration-test-key-1234567890",
            };

            // 1. Filters hit official /api/v1/watchproviders/movies|tv and sort by displayPriority
            var filters = await StreamFlixSeerrService.GetDiscoverFiltersAsync(cfg, "US", isKidsProfile: false, serverCts.Token);
            Assert.Equal(new[] { "Netflix", "Disney+", "Hulu" }, filters.MovieWatchProviders.ConvertAll(p => p.Name));
            Assert.Single(filters.TvWatchProviders);
            Assert.Equal("Apple TV+", filters.TvWatchProviders[0].Name);
            Assert.Contains(recordedPaths, p => p.StartsWith("/api/v1/watchproviders/movies?watchRegion=US", StringComparison.Ordinal));
            Assert.DoesNotContain(recordedPaths, p => p.Contains("/discover/watchproviders/", StringComparison.Ordinal));

            // 2. Kids filter strips Horror (27) and Crime (80)
            var kidsFilters = await StreamFlixSeerrService.GetDiscoverFiltersAsync(cfg, "US", isKidsProfile: true, serverCts.Token);
            Assert.DoesNotContain(kidsFilters.MovieGenres, g => g.Id == 27);
            Assert.DoesNotContain(kidsFilters.TvGenres, g => g.Id == 80);

            // 3. GetMediaDetailsAsync extracts Cast (filtering adult), TrailerKey (preferring Trailer over Teaser), ImdbId, Collection, Studios
            var detail = await StreamFlixSeerrService.GetMediaDetailsAsync(cfg, "movie", 438631, serverCts.Token, isKidsProfile: false);
            Assert.Equal("n9xhJrPXop4", detail.TrailerKey);
            Assert.Equal("tt1160419", detail.ImdbId);
            Assert.NotNull(detail.Cast);
            Assert.Single(detail.Cast!);
            Assert.Equal("Timothee Chalamet", detail.Cast![0].Name);
            Assert.Equal(1190668, detail.Cast![0].Id);
            Assert.Equal("Dune Collection", detail.Collection?.Name);

            // 4. Watchlist falls back from /api/v1/user/{id}/watchlist (404) to /api/v1/discover/watchlist and enriches sparse poster
            var profile = new StreamFlixProfileConfig { Id = "p1", JellyfinUserId = "11111111111111111111111111111111" };
            var wlCriteria = StreamFlixSeerrService.NormalizeDiscoverCriteria("watchlist", "all", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, false);
            var wlPage = await StreamFlixSeerrService.DiscoverAsync(cfg, wlCriteria, false, true, profile, "admin@local", serverCts.Token, callerIsGuest: false);
            Assert.True(wlPage.MappedToSeerrUser);
            Assert.Single(wlPage.Results);
            Assert.Equal("https://image.tmdb.org/t/p/w342/dune.jpg", wlPage.Results[0].PosterUrl);

            // 5. Guest Pass is strictly blocked from Watchlist
            var guestWl = await StreamFlixSeerrService.DiscoverAsync(cfg, wlCriteria, false, false, profile, null, serverCts.Token, callerIsGuest: true);
            Assert.False(guestWl.MappedToSeerrUser);
            Assert.Empty(guestWl.Results);

            // 6. TV Network and Studio lookup
            var nets = await StreamFlixSeerrService.LookupDiscoverEntityAsync(cfg, "network", "hbo", serverCts.Token);
            Assert.Contains(nets, n => n.Id == 49 && n.Name == "HBO");
            var studios = await StreamFlixSeerrService.LookupDiscoverEntityAsync(cfg, "studio", "A24", serverCts.Token);
            Assert.Single(studios);
            Assert.Equal(41077, studios[0].Id);
        }
        finally
        {
            serverCts.Cancel();
            try { listener.Stop(); } catch { }
            try { await serverTask; } catch { }
            StreamFlixSeerrService.ResetTransientCaches();
        }
    }

    [Fact]
    public async Task SeerrDiscover_WatchlistForbiddenDoesNotFallback_AndKidsSparseEnrichmentFailsClosed()
    {
        StreamFlixSeerrService.ResetTransientCaches();
        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();

        var prefix = $"http://127.0.0.1:{port}/";
        using var listener = new HttpListener();
        listener.Prefixes.Add(prefix);
        listener.Start();

        var discoverWatchlistHit = false;
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var serverTask = Task.Run(async () =>
        {
            while (!cts.IsCancellationRequested)
            {
                HttpListenerContext ctx;
                try { ctx = await listener.GetContextAsync().ConfigureAwait(false); }
                catch { break; }

                var path = ctx.Request.Url?.AbsolutePath ?? "/";
                var status = 200;
                string body;
                if (path == "/api/v1/user")
                {
                    body = "{\"results\":[{\"id\":9,\"jellyfinUserId\":\"22222222222222222222222222222222\",\"email\":\"kid@local\"},{\"id\":10,\"jellyfinUserId\":\"33333333333333333333333333333333\",\"email\":\"forbidden@local\"}]}";
                }
                else if (path == "/api/v1/user/10/watchlist")
                {
                    status = 403;
                    body = "{\"message\":\"Forbidden\"}";
                }
                else if (path == "/api/v1/discover/watchlist")
                {
                    discoverWatchlistHit = true;
                    body = "{\"page\":1,\"totalPages\":1,\"totalResults\":1,\"results\":[{\"tmdbId\":438631,\"mediaType\":\"movie\",\"title\":\"Leaked\"}]}";
                }
                else if (path == "/api/v1/user/9/watchlist")
                {
                    // Sparse row without poster/adult/genre info; detail lookup below fails with 500
                    body = "{\"page\":1,\"totalPages\":1,\"totalResults\":1,\"results\":[{\"tmdbId\":999001,\"mediaType\":\"movie\",\"title\":\"Unverified Sparse\"}]}";
                }
                else if (path == "/api/v1/movie/999001")
                {
                    status = 500;
                    body = "{\"message\":\"Upstream error\"}";
                }
                else if (path == "/api/v1/movie/777")
                {
                    // Clip appears before Teaser — Teaser must win over Clip
                    body = "{\"id\":777,\"title\":\"Priority Film\",\"releaseDate\":\"2025-01-01\",\"relatedVideos\":[{\"site\":\"YouTube\",\"key\":\"ClipKey1234\",\"type\":\"Clip\"},{\"site\":\"YouTube\",\"key\":\"TeaserKey99\",\"type\":\"Teaser\"}]}";
                }
                else
                {
                    status = 404;
                    body = "{}";
                }

                var bytes = Encoding.UTF8.GetBytes(body);
                ctx.Response.StatusCode = status;
                ctx.Response.ContentType = "application/json";
                ctx.Response.ContentLength64 = bytes.Length;
                await ctx.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length, cts.Token).ConfigureAwait(false);
                ctx.Response.Close();
            }
        });

        try
        {
            var cfg = new PluginConfiguration
            {
                EnableSeerr = true,
                EnableSeerrDiscover = true,
                SeerrUrl = $"http://127.0.0.1:{port}",
                SeerrApiKey = "test-key"
            };
            var wlCriteria = StreamFlixSeerrService.NormalizeDiscoverCriteria("watchlist", "all", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1, null, false);

            // 403 on /api/v1/user/10/watchlist must NOT fall back to /api/v1/discover/watchlist
            var forbiddenProf = new StreamFlixProfileConfig { Id = "p10", JellyfinUserId = "33333333333333333333333333333333" };
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                StreamFlixSeerrService.DiscoverAsync(cfg, wlCriteria, false, false, forbiddenProf, "forbidden@local", cts.Token, callerIsGuest: false));
            Assert.False(discoverWatchlistHit);

            // Kids profile sparse watchlist item whose detail enrichment fails must fail closed (omitted)
            var kidsProf = new StreamFlixProfileConfig { Id = "p9", JellyfinUserId = "22222222222222222222222222222222", IsKids = true };
            var kidsWl = await StreamFlixSeerrService.DiscoverAsync(cfg, wlCriteria, true, false, kidsProf, "kid@local", cts.Token, callerIsGuest: false);
            Assert.Empty(kidsWl.Results);

            // Teaser must take precedence over earlier Clip when no Trailer exists
            var detail = await StreamFlixSeerrService.GetMediaDetailsAsync(cfg, "movie", 777, cts.Token, isKidsProfile: false);
            Assert.Equal("TeaserKey99", detail.TrailerKey);
        }
        finally
        {
            cts.Cancel();
            try { listener.Stop(); } catch { }
            try { await serverTask; } catch { }
            StreamFlixSeerrService.ResetTransientCaches();
        }
    }
}
