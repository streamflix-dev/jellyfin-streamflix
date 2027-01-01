using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Mime;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
#else
using JUser = Jellyfin.Data.Entities.User;
#endif

namespace Jellyfin.Plugin.StreamFlix.Controllers;


// Jellyseerr / Overseerr Media Requests, Popularity Scoring & Showcase
public partial class StreamFlixController
{
    [HttpGet("PopularScores")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetPopularScores([FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        var scores = GetPopularScoresCached(_libraryManager, _userManager, _userDataManager);
        if (!IsEffectiveActiveAdmin(caller))
        {
            var scopedUser = ResolveScopedNonAdminUserForCaller(config, caller);
            var scopedProfiles = scopedUser == null
                ? Array.Empty<StreamFlixProfileConfig>()
                : ResolveNonAdminProfilesForCaller(config, caller, scopedUser, profileId);
            if (scopedUser == null || (IsGuestSession(caller) && scopedProfiles.Count == 0))
            {
                scores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            }
            else
            {
                var (allowedLibs, enforceKids) = ComputeCombinedProfileShowcaseRestrictions(scopedProfiles);
                scores = JellyfinCompat.FilterPopularScoresForUser(_libraryManager, scopedUser, allowedLibs, scores, enforceKids);
            }
        }

        return Ok(new
        {
            mode = NormalizeTop10Mode(config.Top10SelectionMode),
            scores,
        });
    }

    [HttpPost("Seerr/Test")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> TestSeerrConfig([FromBody] TestSeerrConfigRequest? request)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!IsEffectiveActiveAdmin(caller))
        {
            return StatusCode(403, new { code = "admin_required", message = "Only an active Jellyfin administrator profile can test Seerr settings." });
        }

        var url = !string.IsNullOrWhiteSpace(request?.SeerrUrl) ? request!.SeerrUrl! : config.SeerrUrl;
        var rawKey = (request?.SeerrApiKey ?? string.Empty).Trim();
        var useStoredKey = string.IsNullOrEmpty(rawKey) || string.Equals(rawKey, "__KEEP__", StringComparison.Ordinal);
        // SEC-04: only forward the stored key to the exact origin it was saved for (both URLs must be present and valid)
        if (useStoredKey
            && !string.IsNullOrWhiteSpace(config.SeerrApiKey)
            && !HasSameUrlOrigin(url, config.SeerrUrl))
        {
            return Ok(new
            {
                status = "error",
                summary = "Enter the Seerr API key for the new server URL before testing.",
                checks = new[]
                {
                    new
                    {
                        status = "error",
                        label = "API Key Origin Guard",
                        detail = "For security, StreamFlix never forwards a saved Seerr API key to a different server host. Paste the API key for the new URL to test.",
                    },
                },
            });
        }

        var apiKey = useStoredKey ? config.SeerrApiKey : rawKey;

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
        cts.CancelAfter(TimeSpan.FromSeconds(10));

        var (status, summary, checks) = await StreamFlixSeerrService.TestConnectionAsync(url, apiKey, cts.Token).ConfigureAwait(false);
        return Ok(new
        {
            status,
            summary,
            checks = checks.Select(c => new
            {
                status = c.Status,
                label = c.Label,
                detail = c.Detail,
            }).ToList(),
        });
    }

    [HttpGet("Seerr/Search")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> SearchSeerr(
        [FromQuery] string? query = null,
        [FromQuery] string? profileId = null) =>
        SearchSeerrCoreAsync(query, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> SearchSeerrCoreAsync(
        string? query,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(config, caller, profileId, allowClientApiTokenAuth).ConfigureAwait(false);
        if (!allowed)
        {
            return StatusCode(403, new { code = "seerr_forbidden", message = denyReason });
        }

        var q = (query ?? string.Empty).Trim();
        if (q.Length < 2)
        {
            return Ok(new { results = Array.Empty<object>() });
        }

        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromMilliseconds(6500));
            var items = await StreamFlixSeerrService.SearchAsync(config, q, isKids, cts.Token).ConfigureAwait(false);
            return Ok(new
            {
                results = items.Select(i => SerializeSeerrMediaItem(i, caller, resolvedProfile)).ToList(),
            });
        }
        catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
        {
            return Ok(new { results = Array.Empty<object>() });
        }
        catch (OperationCanceledException)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Seerr search timed out. Verify your Seerr URL is reachable from the Jellyfin server." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr search failed.");
            var msg = IsEffectiveActiveAdmin(caller) ? ex.Message : "Seerr is currently unreachable. Please try again shortly.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Discover")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> DiscoverSeerr(
        [FromQuery] string? feed = null,
        [FromQuery] string? mediaType = null,
        [FromQuery] string? sortBy = null,
        [FromQuery] string? genres = null,
        [FromQuery] int? yearFrom = null,
        [FromQuery] int? yearTo = null,
        [FromQuery] double? minRating = null,
        [FromQuery] double? maxRating = null,
        [FromQuery] int? minVotes = null,
        [FromQuery] string? language = null,
        [FromQuery] string? watchRegion = null,
        [FromQuery] string? watchProviders = null,
        [FromQuery] int? minRuntime = null,
        [FromQuery] int? maxRuntime = null,
        [FromQuery] int? studioId = null,
        [FromQuery] int? networkId = null,
        [FromQuery] int? personId = null,
        [FromQuery] int? collectionId = null,
        [FromQuery] string? keywords = null,
        [FromQuery] string? certification = null,
        [FromQuery] string? availability = null,
        [FromQuery] int? page = null,
        [FromQuery] string? query = null,
        [FromQuery] string? profileId = null) =>
        DiscoverSeerrCoreAsync(
            feed,
            mediaType,
            sortBy,
            genres,
            yearFrom,
            yearTo,
            minRating,
            maxRating,
            minVotes,
            language,
            watchRegion,
            watchProviders,
            minRuntime,
            maxRuntime,
            studioId,
            networkId,
            personId,
            collectionId,
            keywords,
            certification,
            availability,
            page,
            query,
            profileId,
            allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> DiscoverSeerrCoreAsync(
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
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (ok, isKids, resolvedProfile, errResult) = await EvaluateSeerrDiscoverAccessAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth,
            "seerr_discover",
            60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var criteria = StreamFlixSeerrService.NormalizeDiscoverCriteria(
            feed,
            mediaType,
            sortBy,
            genres,
            yearFrom,
            yearTo,
            minRating,
            maxRating,
            minVotes,
            language,
            watchRegion,
            watchProviders,
            minRuntime,
            maxRuntime,
            studioId,
            networkId,
            personId,
            collectionId,
            keywords,
            certification,
            availability,
            page,
            query,
            isKids);

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        var callerIsGuest = IsGuestSession(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(12));
            var result = await StreamFlixSeerrService.DiscoverAsync(
                config,
                criteria,
                isKids,
                effectiveAdmin,
                resolvedProfile,
                caller.Session?.Email,
                cts.Token,
                callerIsGuest).ConfigureAwait(false);
            return Ok(SerializeSeerrDiscoverPage(result, caller, resolvedProfile));
        }
        catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
        {
            return Ok(new
            {
                feed = criteria.Feed,
                mediaType = criteria.MediaType,
                page = criteria.Page,
                totalPages = 1,
                totalResults = 0,
                mappedToSeerrUser = false,
                results = Array.Empty<object>(),
                shelves = Array.Empty<object>(),
            });
        }
        catch (OperationCanceledException)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Seerr Discover timed out. Verify your Seerr URL is reachable from the Jellyfin server." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr discover failed for feed {Feed}.", criteria.Feed);
            var msg = effectiveAdmin ? ex.Message : "Seerr Discover is currently unreachable. Please try again shortly.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Discover/Filters")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetSeerrDiscoverFilters(
        [FromQuery] string? watchRegion = null,
        [FromQuery] string? profileId = null) =>
        GetSeerrDiscoverFiltersCoreAsync(watchRegion, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> GetSeerrDiscoverFiltersCoreAsync(
        string? watchRegion,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (ok, isKids, _, errResult) = await EvaluateSeerrDiscoverAccessAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth,
            "seerr_discover_filters",
            30).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(10));
            var filters = await StreamFlixSeerrService.GetDiscoverFiltersAsync(config, watchRegion, isKids, cts.Token).ConfigureAwait(false);
            return Ok(new
            {
                watchRegion = filters.WatchRegion,
                movieGenres = filters.MovieGenres.Select(g => new { id = g.Id, name = g.Name }).ToList(),
                tvGenres = filters.TvGenres.Select(g => new { id = g.Id, name = g.Name }).ToList(),
                movieWatchProviders = filters.MovieWatchProviders.Select(p => new { id = p.Id, name = p.Name, imageUrl = p.ImageUrl }).ToList(),
                tvWatchProviders = filters.TvWatchProviders.Select(p => new { id = p.Id, name = p.Name, imageUrl = p.ImageUrl }).ToList(),
                languages = filters.Languages.Select(l => new { code = l.Code, name = l.Name }).ToList(),
            });
        }
        catch (OperationCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Loading Seerr Discover filters timed out." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr discover filters lookup failed.");
            var msg = IsEffectiveActiveAdmin(caller) ? ex.Message : "Could not load Seerr Discover filters right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Discover/Lookup")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> LookupSeerrDiscoverEntity(
        [FromQuery] string? kind = null,
        [FromQuery] string? query = null,
        [FromQuery] string? profileId = null) =>
        LookupSeerrDiscoverEntityCoreAsync(kind, query, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> LookupSeerrDiscoverEntityCoreAsync(
        string? kind,
        string? query,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (ok, _, _, errResult) = await EvaluateSeerrDiscoverAccessAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth,
            "seerr_discover_lookup",
            60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var cleanKind = (kind ?? string.Empty).Trim().ToLowerInvariant();
        if (cleanKind is not ("keyword" or "studio" or "person" or "network"))
        {
            return BadRequest(new { code = "invalid_media", message = "Specify kind as 'keyword', 'studio', 'network', or 'person'." });
        }

        var q = (query ?? string.Empty).Trim();
        if (q.Length < 2)
        {
            return Ok(new { results = Array.Empty<object>() });
        }

        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(8));
            var items = await StreamFlixSeerrService.LookupDiscoverEntityAsync(config, cleanKind, q, cts.Token).ConfigureAwait(false);
            return Ok(new
            {
                results = items.Select(i => new { id = i.Id, name = i.Name, imageUrl = i.ImageUrl }).ToList(),
            });
        }
        catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
        {
            return Ok(new { results = Array.Empty<object>() });
        }
        catch (OperationCanceledException)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Seerr entity lookup timed out." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr entity lookup failed for kind {Kind}.", cleanKind);
            var msg = IsEffectiveActiveAdmin(caller) ? ex.Message : "Could not search Seerr entities right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Similar/{mediaType}/{tmdbId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetSeerrSimilar(
        [FromRoute] string mediaType,
        [FromRoute] int tmdbId,
        [FromQuery] string? kind = "recommendations",
        [FromQuery] string? profileId = null) =>
        GetSeerrSimilarCoreAsync(mediaType, tmdbId, kind, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> GetSeerrSimilarCoreAsync(
        string mediaType,
        int tmdbId,
        string? kind,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (ok, isKids, resolvedProfile, errResult) = await EvaluateSeerrDiscoverAccessAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth,
            "seerr_similar",
            60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        var cleanType = (mediaType ?? string.Empty).Trim().ToLowerInvariant();
        if (cleanType is not ("movie" or "tv") || tmdbId <= 0)
        {
            return BadRequest(new { code = "invalid_media", message = "Specify 'movie' or 'tv' and a valid TMDB ID." });
        }

        var cleanKind = string.Equals((kind ?? string.Empty).Trim(), "similar", StringComparison.OrdinalIgnoreCase)
            ? "similar"
            : "recommendations";

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        var callerIsGuest = IsGuestSession(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(10));
            var items = await StreamFlixSeerrService.GetSimilarOrRecommendedAsync(
                config,
                cleanType,
                tmdbId,
                isKids,
                effectiveAdmin,
                resolvedProfile,
                caller.Session?.Email,
                cleanKind,
                cts.Token,
                callerIsGuest).ConfigureAwait(false);
            return Ok(new
            {
                mediaType = cleanType,
                tmdbId,
                kind = cleanKind,
                results = items.Select(i => SerializeSeerrMediaItem(i, caller, resolvedProfile)).ToList(),
            });
        }
        catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
        {
            return Ok(new { mediaType = cleanType, tmdbId, kind = cleanKind, results = Array.Empty<object>() });
        }
        catch (OperationCanceledException)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Loading Seerr recommendations timed out." });
        }
        catch (Exception ex)
        {
            var logType = string.Equals(cleanType, "tv", StringComparison.Ordinal) ? "tv" : "movie";
            _logger.LogWarning(ex, "StreamFlix: Seerr similar lookup failed for {MediaType} TMDB {TmdbId}.", logType, tmdbId);
            var msg = effectiveAdmin ? ex.Message : "Could not load recommendations from Seerr right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Collection/{collectionId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetSeerrCollection(
        [FromRoute] int collectionId,
        [FromQuery] string? profileId = null) =>
        GetSeerrCollectionCoreAsync(collectionId, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> GetSeerrCollectionCoreAsync(
        int collectionId,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (ok, isKids, resolvedProfile, errResult) = await EvaluateSeerrDiscoverAccessAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth,
            "seerr_collection",
            60).ConfigureAwait(false);
        if (!ok)
        {
            return errResult!;
        }

        if (collectionId <= 0)
        {
            return BadRequest(new { code = "invalid_media", message = "Specify a valid TMDB collection ID." });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        var callerIsGuest = IsGuestSession(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(10));
            var page = await StreamFlixSeerrService.GetCollectionAsync(
                config,
                collectionId,
                isKids,
                effectiveAdmin,
                resolvedProfile,
                caller.Session?.Email,
                cts.Token,
                callerIsGuest).ConfigureAwait(false);
            return Ok(SerializeSeerrDiscoverPage(page, caller, resolvedProfile));
        }
        catch (OperationCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Loading Seerr collection timed out." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr collection lookup failed for Collection {CollectionId}.", collectionId);
            var msg = effectiveAdmin ? ex.Message : "Could not load collection details from Seerr right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    private async Task<(bool Ok, bool IsKids, StreamFlixProfileConfig? Profile, ActionResult<object>? ErrorResult)> EvaluateSeerrDiscoverAccessAsync(
        PluginConfiguration config,
        CallerContext caller,
        string? profileId,
        bool allowClientApiTokenAuth,
        string rateBucket,
        int maxPerMinute)
    {
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(
            config,
            caller,
            profileId,
            allowClientApiTokenAuth).ConfigureAwait(false);
        if (!allowed)
        {
            return (false, isKids, resolvedProfile, StatusCode(403, new { code = "seerr_forbidden", message = denyReason }));
        }

        if (!config.EnableSeerrDiscover)
        {
            return (false, isKids, resolvedProfile, StatusCode(403, new { code = "seerr_discover_disabled", message = "Seerr Discover is disabled by your server administrator." }));
        }

        if (!allowClientApiTokenAuth)
        {
            var rateKey = rateBucket + "|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext);
            if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, maxPerMinute, TimeSpan.FromMinutes(1), out var retryAfter))
            {
                Response.Headers["Retry-After"] = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
                return (false, isKids, resolvedProfile, StatusCode(429, new { code = "seerr_rate_limited", message = "Too many Seerr Discover requests. Please wait a moment." }));
            }
        }

        return (true, isKids, resolvedProfile, null);
    }

    private object SerializeSeerrMediaItem(
        StreamFlixSeerrService.SeerrMediaItem i,
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile) =>
        new
        {
            tmdbId = i.TmdbId,
            mediaType = i.MediaType,
            title = i.Title,
            year = i.Year,
            overview = i.Overview,
            rating = i.Rating,
            posterUrl = i.PosterUrl,
            backdropUrl = i.BackdropUrl,
            mediaStatus = i.MediaStatus,
            statusLabel = i.StatusLabel,
            downloadProgress = i.DownloadProgress,
            jellyfinMediaId = VerifyLocalJellyfinMediaId(i.JellyfinMediaId, caller, resolvedProfile),
        };

    private object SerializeSeerrDiscoverPage(
        StreamFlixSeerrService.SeerrDiscoverPage p,
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile) =>
        new
        {
            feed = p.Feed,
            mediaType = p.MediaType,
            page = p.Page,
            totalPages = p.TotalPages,
            totalResults = p.TotalResults,
            mappedToSeerrUser = p.MappedToSeerrUser,
            results = p.Results.Select(i => SerializeSeerrMediaItem(i, caller, resolvedProfile)).ToList(),
            shelves = p.Shelves?.Select(s => new
            {
                key = s.Key,
                title = s.Title,
                mediaType = s.MediaType,
                items = s.Items.Select(i => SerializeSeerrMediaItem(i, caller, resolvedProfile)).ToList(),
            }).ToList(),
            collectionName = p.CollectionName,
            collectionOverview = p.CollectionOverview,
            collectionBackdropUrl = p.CollectionBackdropUrl,
        };

    [HttpGet("Seerr/Details/{mediaType}/{tmdbId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetSeerrMediaDetails(
        [FromRoute] string mediaType,
        [FromRoute] int tmdbId,
        [FromQuery] string? profileId = null) =>
        GetSeerrMediaDetailsCoreAsync(mediaType, tmdbId, profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> GetSeerrMediaDetailsCoreAsync(
        string mediaType,
        int tmdbId,
        string? profileId,
        bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(config, caller, profileId, allowClientApiTokenAuth).ConfigureAwait(false);
        if (!allowed)
        {
            return StatusCode(403, new { code = "seerr_forbidden", message = denyReason });
        }

        var cleanType = (mediaType ?? string.Empty).Trim().ToLowerInvariant();
        if (cleanType is not ("movie" or "tv") || tmdbId <= 0)
        {
            return BadRequest(new { code = "invalid_media", message = "Specify 'movie' or 'tv' and a valid TMDB ID." });
        }

        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(10));
            var detail = await StreamFlixSeerrService.GetMediaDetailsAsync(config, cleanType, tmdbId, cts.Token, isKids).ConfigureAwait(false);
            return Ok(SerializeSeerrDetail(detail, caller, resolvedProfile));
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { code = "seerr_forbidden", message = ex.Message });
        }
        catch (OperationCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Loading details from Seerr timed out. Check your Seerr URL and TMDB connectivity." });
        }
        catch (Exception ex)
        {
            var logMediaType = string.Equals(cleanType, "tv", StringComparison.Ordinal) ? "tv" : "movie";
            _logger.LogWarning(ex, "StreamFlix: Seerr detail lookup failed for {MediaType} TMDB {TmdbId}.", logMediaType, tmdbId);
            var msg = IsEffectiveActiveAdmin(caller) ? ex.Message : "Could not load media details from Seerr right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpGet("Seerr/Tv/{tmdbId:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> GetSeerrTvDetails(
        [FromRoute] int tmdbId,
        [FromQuery] string? profileId = null)
    {
        return GetSeerrMediaDetails("tv", tmdbId, profileId);
    }

    [HttpGet("Seerr/Requests")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> ListSeerrRequests([FromQuery] string? profileId = null) =>
        ListSeerrRequestsCoreAsync(profileId, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> ListSeerrRequestsCoreAsync(string? profileId, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(config, caller, profileId, allowClientApiTokenAuth).ConfigureAwait(false);
        if (!allowed)
        {
            return StatusCode(403, new { code = "seerr_forbidden", message = denyReason });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(30));
            var list = await StreamFlixSeerrService.GetRecentRequestsAsync(
                config,
                isKids,
                effectiveAdmin,
                resolvedProfile,
                caller.Session?.Email,
                cts.Token).ConfigureAwait(false);
            return Ok(new
            {
                requests = list.Select(r => new
                {
                    requestId = r.RequestId,
                    tmdbId = r.TmdbId,
                    mediaType = r.MediaType,
                    title = r.Title,
                    year = r.Year,
                    posterUrl = r.PosterUrl,
                    backdropUrl = r.BackdropUrl,
                    requestStatus = r.RequestStatus,
                    mediaStatus = r.MediaStatus,
                    statusKey = r.StatusKey,
                    statusLabel = r.StatusLabel,
                    downloadProgress = r.DownloadProgress,
                    seasons = r.Seasons,
                    createdAt = r.CreatedAt,
                    canCancel = r.CanCancel,
                    jellyfinMediaId = VerifyLocalJellyfinMediaId(r.JellyfinMediaId, caller, resolvedProfile),
                }).ToList(),
            });
        }
        catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
        {
            return Ok(new { requests = Array.Empty<object>() });
        }
        catch (OperationCanceledException)
        {
            return StatusCode(504, new { code = "seerr_timeout", message = "Seerr took too long to load recent requests (Radarr/Sonarr queue status sync may be slow). Please retry in a moment." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr recent requests lookup failed.");
            var msg = effectiveAdmin ? ex.Message : "Could not load requests from Seerr right now.";
            return StatusCode(502, new { code = "seerr_unreachable", message = msg });
        }
    }

    [HttpPost("Seerr/Request")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public Task<ActionResult<object>> SubmitSeerrRequest([FromBody] SubmitSeerrMediaRequest? request) =>
        SubmitSeerrRequestCoreAsync(request, allowClientApiTokenAuth: false);

    private async Task<ActionResult<object>> SubmitSeerrRequestCoreAsync(SubmitSeerrMediaRequest? request, bool allowClientApiTokenAuth)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || request.TmdbId <= 0 || string.IsNullOrWhiteSpace(request.MediaType))
        {
            return BadRequest(new { ok = false, message = "Missing media details for request." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(config, caller, request.ProfileId, allowClientApiTokenAuth).ConfigureAwait(false);
        if (!allowed)
        {
            return StatusCode(403, new { ok = false, code = "seerr_forbidden", message = denyReason });
        }

        DateTimeOffset? reservedQuotaTs = null;
        if (!IsEffectiveActiveAdmin(caller) && resolvedProfile is { SeerrRequestQuota: > 0 })
        {
            if (!TryReserveProfileSeerrRequest(resolvedProfile.Id, resolvedProfile.SeerrRequestQuota, out var used7d, out var ts))
            {
                return StatusCode(429, new
                {
                    ok = false,
                    code = "seerr_quota_exceeded",
                    message = $"\"{resolvedProfile.Name}\" has reached its 7-day request limit ({used7d}/{resolvedProfile.SeerrRequestQuota} requests).",
                });
            }

            reservedQuotaTs = ts;
        }

        var rateKey = "seerr|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan);
        if (!AllowSeerrSubmitRate(rateKey))
        {
            if (reservedQuotaTs.HasValue && resolvedProfile != null)
            {
                ReleaseProfileSeerrRequest(resolvedProfile.Id, reservedQuotaTs.Value);
            }

            return StatusCode(429, new { ok = false, code = "seerr_rate_limited", message = "Too many media requests submitted recently. Please wait a couple of minutes." });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(25));
            var res = await StreamFlixSeerrService.SubmitRequestAsync(
                config,
                request.TmdbId,
                request.MediaType,
                request.Seasons,
                request.Is4k,
                request.ServerId,
                resolvedProfile,
                caller.Session?.Email,
                effectiveAdmin,
                cts.Token,
                isKids).ConfigureAwait(false);

            if (!res.Ok && reservedQuotaTs.HasValue && resolvedProfile != null)
            {
                ReleaseProfileSeerrRequest(resolvedProfile.Id, reservedQuotaTs.Value);
            }
            else if (res.Ok && !reservedQuotaTs.HasValue && resolvedProfile != null && !string.IsNullOrWhiteSpace(resolvedProfile.Id))
            {
                RecordProfileSeerrRequest(resolvedProfile.Id);
            }

            if (res.Ok)
            {
                var who = StreamFlixWebhookService.SafeActorLabel(resolvedProfile?.Name ?? caller.JellyfinUser?.Username, "Household Member");
                var kindLabel = string.Equals(request.MediaType, "tv", StringComparison.OrdinalIgnoreCase) ? "TV Series" : "Movie";
                StreamFlixWebhookService.DispatchEventBackground(
                    config,
                    StreamFlixWebhookService.EventSeerrRequest,
                    "New Media Request",
                    $"{who} requested a {kindLabel} (TMDB #{request.TmdbId}) — status: {res.StatusLabel ?? "Pending"}.",
                    _logger);
            }

            return Ok(new
            {
                ok = res.Ok,
                requestId = res.RequestId,
                mediaStatus = res.MediaStatus,
                statusLabel = res.StatusLabel,
                message = res.Message,
            });
        }
        catch (UnauthorizedAccessException ex)
        {
            if (reservedQuotaTs.HasValue && resolvedProfile != null)
            {
                ReleaseProfileSeerrRequest(resolvedProfile.Id, reservedQuotaTs.Value);
            }

            return StatusCode(403, new { ok = false, code = "seerr_permission_denied", message = ex.Message });
        }
        catch (OperationCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
        {
            return StatusCode(504, new { ok = false, code = "seerr_timeout", message = "Seerr took too long to respond while contacting Radarr/Sonarr — check Media Requests in a moment to see if it was queued." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr request failed for TMDB {TmdbId}.", request.TmdbId);
            var msg = effectiveAdmin ? ex.Message : "Could not submit your media request right now. Please try again later.";
            return StatusCode(502, new { ok = false, code = "seerr_request_failed", message = msg });
        }
    }

    [HttpPost("Seerr/Cancel")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> CancelSeerrRequest([FromBody] CancelSeerrMediaRequest? request)
    {
        SetNoStoreSecurityHeaders();
        if (request == null || request.RequestId <= 0)
        {
            return BadRequest(new { ok = false, message = "Invalid request ID." });
        }

        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        var (allowed, isKids, resolvedProfile, denyReason) = await EvaluateSeerrPermissionAsync(config, caller, request.ProfileId).ConfigureAwait(false);
        if (!allowed)
        {
            return StatusCode(403, new { ok = false, code = "seerr_forbidden", message = denyReason });
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(HttpContext.RequestAborted);
            cts.CancelAfter(TimeSpan.FromSeconds(12));
            var (ok, message) = await StreamFlixSeerrService.CancelRequestAsync(
                config,
                request.RequestId,
                effectiveAdmin,
                resolvedProfile,
                caller.Session?.Email,
                cts.Token).ConfigureAwait(false);
            return Ok(new { ok, message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(403, new { ok = false, code = "seerr_cancel_forbidden", message = ex.Message });
        }
        catch (OperationCanceledException) when (!HttpContext.RequestAborted.IsCancellationRequested)
        {
            return StatusCode(504, new { ok = false, code = "seerr_timeout", message = "Timed out while cancelling the request in Seerr." });
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "StreamFlix: Seerr cancel failed for Request {RequestId}.", request.RequestId);
            var msg = effectiveAdmin ? ex.Message : "Could not cancel the request right now. Please try again later.";
            return StatusCode(502, new { ok = false, code = "seerr_cancel_failed", message = msg });
        }
    }

    private static string NormalizeTop10Mode(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return s switch
        {
            "community_rating" => "community_rating",
            "recently_added" => "recently_added",
            "daily_random" => "daily_random",
            "session_random" => "session_random",
            _ => "most_played",
        };
    }

    private static string NormalizeHeroSelectionMode(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return s switch
        {
            "random" => "random",
            "top_rated" => "top_rated",
            "top10" => "top10",
            _ => "recent",
        };
    }

    private static string NormalizeHeroContentType(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return s switch
        {
            "movies" => "movies",
            "series" => "series",
            _ => "all",
        };
    }

    internal static void WarmServerCachesInBackground(
        ILibraryManager libraryManager,
        IUserManager userManager,
        IUserDataManager userDataManager)
    {
        _ = RefreshShowcaseCacheAsync(libraryManager);
        _ = RefreshPopularScoresCacheAsync(libraryManager, userManager, userDataManager);
    }

    private static Task RefreshPopularScoresCacheAsync(
        ILibraryManager libraryManager,
        IUserManager userManager,
        IUserDataManager userDataManager)
    {
        if (Interlocked.CompareExchange(ref _popularRefreshInFlight, 1, 0) != 0)
        {
            return Task.CompletedTask;
        }

        return Task.Run(() =>
        {
            try
            {
                var fresh = ComputePopularScoresCompat(libraryManager, userManager, userDataManager);
                lock (PopularCacheLock)
                {
                    _popularScoresCache = fresh;
                    _popularCachedAtUtc = DateTime.UtcNow;
                }
            }
            catch
            {
            }
            finally
            {
                Interlocked.Exchange(ref _popularRefreshInFlight, 0);
            }
        });
    }

    private static Task RefreshShowcaseCacheAsync(ILibraryManager libraryManager)
    {
        if (Interlocked.CompareExchange(ref _showcaseRefreshInFlight, 1, 0) != 0)
        {
            return Task.CompletedTask;
        }

        return Task.Run(() =>
        {
            try
            {
                var fresh = JellyfinCompat.GetShowcaseItems(libraryManager);
                lock (ShowcaseCacheLock)
                {
                    _showcaseCache = fresh;
                    _showcaseCachedAtUtc = DateTime.UtcNow;
                }
            }
            catch
            {
            }
            finally
            {
                Interlocked.Exchange(ref _showcaseRefreshInFlight, 0);
            }
        });
    }

    private static Dictionary<string, double> GetPopularScoresCached(
        ILibraryManager libraryManager,
        IUserManager userManager,
        IUserDataManager userDataManager)
    {
        bool isCold;
        Dictionary<string, double> snapshot;
        lock (PopularCacheLock)
        {
            snapshot = _popularScoresCache;
            isCold = _popularCachedAtUtc == DateTime.MinValue;
            if (!isCold && DateTime.UtcNow - _popularCachedAtUtc < TimeSpan.FromMinutes(4))
            {
                return snapshot;
            }
        }

        var refreshTask = RefreshPopularScoresCacheAsync(libraryManager, userManager, userDataManager);
        if (isCold && !refreshTask.IsCompleted)
        {
            try
            {
                refreshTask.Wait(TimeSpan.FromMilliseconds(250));
            }
            catch
            {
            }

            lock (PopularCacheLock)
            {
                return _popularScoresCache;
            }
        }

        return snapshot;
    }

    private static Dictionary<string, double> ComputePopularScoresCompat(
        ILibraryManager libraryManager,
        IUserManager userManager,
        IUserDataManager userDataManager)
    {
        var totals = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var users = StreamFlixStartupTask.GetAllUsersCompat(userManager);
            if (users.Count == 0)
            {
                return totals;
            }

            var queryType = typeof(ILibraryManager).Assembly.GetType("MediaBrowser.Controller.Entities.InternalItemsQuery");
            var getItemList = queryType != null ? typeof(ILibraryManager).GetMethod("GetItemList", new[] { queryType }) : null;
            if (queryType == null || getItemList == null)
            {
                return totals;
            }

            var getUserDataMethod = typeof(IUserDataManager).GetMethods()
                .FirstOrDefault(m => m.Name == "GetUserData" && m.GetParameters().Length == 2)
                ?? userDataManager.GetType().GetMethods()
                    .FirstOrDefault(m => m.Name == "GetUserData" && m.GetParameters().Length == 2);

            var includeProp = queryType.GetProperty("IncludeItemTypes");
            var elemType = includeProp?.PropertyType.IsArray == true ? includeProp.PropertyType.GetElementType() : null;
            Array? movieSeriesEpisodeArr = null;
            Array? movieSeriesArr = null;
            if (elemType != null
                && elemType.IsEnum
                && Enum.TryParse(elemType, "Movie", ignoreCase: true, out var movieKind)
                && Enum.TryParse(elemType, "Series", ignoreCase: true, out var seriesKind)
                && movieKind != null
                && seriesKind != null)
            {
                movieSeriesArr = Array.CreateInstance(elemType, 2);
                movieSeriesArr.SetValue(movieKind, 0);
                movieSeriesArr.SetValue(seriesKind, 1);

                if (Enum.TryParse(elemType, "Episode", ignoreCase: true, out var epKind) && epKind != null)
                {
                    movieSeriesEpisodeArr = Array.CreateInstance(elemType, 3);
                    movieSeriesEpisodeArr.SetValue(movieKind, 0);
                    movieSeriesEpisodeArr.SetValue(seriesKind, 1);
                    movieSeriesEpisodeArr.SetValue(epKind, 2);
                }
                else
                {
                    movieSeriesEpisodeArr = movieSeriesArr;
                }
            }

            var perTitlePerUser = new Dictionary<string, Dictionary<Guid, UserTitleEngagement>>(StringComparer.OrdinalIgnoreCase);
            var nowUtc = DateTime.UtcNow;

            foreach (var user in users)
            {
                if (user == null)
                {
                    continue;
                }

                var seenItemIds = new HashSet<Guid>();
                var userCtor = queryType.GetConstructor(new[] { user.GetType() });

                object? CreateUserQuery(Array? kinds, string filterPropName, int limit)
                {
                    var q = userCtor != null
                        ? userCtor.Invoke(new object[] { user })
                        : Activator.CreateInstance(queryType);
                    if (q == null)
                    {
                        return null;
                    }

                    if (userCtor == null)
                    {
                        queryType.GetProperty("User")?.SetValue(q, user);
                    }

                    queryType.GetProperty("Recursive")?.SetValue(q, true);
                    queryType.GetProperty("Limit")?.SetValue(q, limit);
                    if (kinds != null)
                    {
                        includeProp?.SetValue(q, kinds);
                    }

                    queryType.GetProperty(filterPropName)?.SetValue(q, true);
                    return q;
                }

                foreach (var q in new[]
                {
                    CreateUserQuery(movieSeriesEpisodeArr, "IsPlayed", 400),
                    CreateUserQuery(movieSeriesEpisodeArr, "IsResumable", 100),
                    CreateUserQuery(movieSeriesArr, "IsFavorite", 100),
                })
                {
                    if (q == null || getItemList.Invoke(libraryManager, new[] { q }) is not System.Collections.IEnumerable list)
                    {
                        continue;
                    }

                    foreach (var item in list)
                    {
                        if (item == null)
                        {
                            continue;
                        }

                        var itemType = item.GetType();
                        if (itemType.GetProperty("Id")?.GetValue(item) is not Guid itemId || itemId == Guid.Empty || !seenItemIds.Add(itemId))
                        {
                            continue;
                        }

                        var isEpisode = string.Equals(itemType.Name, "Episode", StringComparison.OrdinalIgnoreCase);
                        Guid targetGuid = itemId;
                        if (isEpisode)
                        {
                            if (itemType.GetProperty("SeriesId")?.GetValue(item) is Guid sId && sId != Guid.Empty)
                            {
                                targetGuid = sId;
                            }
                            else
                            {
                                continue;
                            }
                        }

                        var playCount = 0;
                        var played = false;
                        long posTicks = 0;
                        var isFav = false;
                        DateTime? lastPlayed = null;

                        if (getUserDataMethod != null)
                        {
                            try
                            {
                                var firstParamType = getUserDataMethod.GetParameters()[0].ParameterType;
                                var arg0 = firstParamType == typeof(Guid) ? (object)user.Id : user;
                                var ud = getUserDataMethod.Invoke(userDataManager, new[] { arg0, item });
                                if (ud != null)
                                {
                                    var udt = ud.GetType();
                                    if (udt.GetProperty("PlayCount")?.GetValue(ud) is int pc)
                                    {
                                        playCount = pc;
                                    }

                                    if (udt.GetProperty("Played")?.GetValue(ud) is bool pl)
                                    {
                                        played = pl;
                                    }

                                    if (udt.GetProperty("PlaybackPositionTicks")?.GetValue(ud) is long pt)
                                    {
                                        posTicks = pt;
                                    }

                                    if (udt.GetProperty("IsFavorite")?.GetValue(ud) is bool fv)
                                    {
                                        isFav = fv;
                                    }

                                    if (udt.GetProperty("LastPlayedDate")?.GetValue(ud) is DateTime lp)
                                    {
                                        lastPlayed = lp;
                                    }
                                }
                            }
                            catch
                            {
                            }
                        }

                        if (!played && playCount <= 0 && posTicks <= 0 && !isFav)
                        {
                            continue;
                        }

                        var targetKey = targetGuid.ToString("N");
                        if (!perTitlePerUser.TryGetValue(targetKey, out var byUser))
                        {
                            byUser = new Dictionary<Guid, UserTitleEngagement>();
                            perTitlePerUser[targetKey] = byUser;
                        }

                        if (!byUser.TryGetValue(user.Id, out var eng))
                        {
                            eng = new UserTitleEngagement();
                            byUser[user.Id] = eng;
                        }

                        if (isEpisode)
                        {
                            var epUnits = Math.Min(3.0, Math.Max(played ? 1 : 0, playCount) * 1.5);
                            eng.PlayUnits = Math.Min(12.0, eng.PlayUnits + epUnits);
                        }
                        else
                        {
                            var movieUnits = Math.Min(16.0, Math.Max(played ? 1 : 0, playCount) * 4.0);
                            eng.PlayUnits = Math.Max(eng.PlayUnits, movieUnits);
                        }

                        if (posTicks > 0)
                        {
                            eng.ResumeBonus = 2.5;
                        }

                        if (isFav)
                        {
                            eng.FavBonus = 3.0;
                        }

                        if (lastPlayed.HasValue)
                        {
                            var ageDays = (nowUtc - lastPlayed.Value.ToUniversalTime()).TotalDays;
                            var rec = ageDays <= 7 ? 3.0 : (ageDays <= 30 ? 1.5 : 0.0);
                            if (rec > eng.RecencyBonus)
                            {
                                eng.RecencyBonus = rec;
                            }
                        }
                    }
                }
            }

            foreach (var kvp in perTitlePerUser)
            {
                var score = 0.0;
                foreach (var uEng in kvp.Value.Values)
                {
                    score += 10.0 + uEng.PlayUnits + uEng.ResumeBonus + uEng.FavBonus + uEng.RecencyBonus;
                }

                if (score > 0)
                {
                    totals[kvp.Key] = Math.Round(score, 2);
                }
            }
        }
        catch
        {
        }

        return totals;
    }

    private sealed class UserTitleEngagement
    {
        public double PlayUnits { get; set; }

        public double ResumeBonus { get; set; }

        public double FavBonus { get; set; }

        public double RecencyBonus { get; set; }
    }

    private static List<JellyfinCompat.ShowcaseItemDto> GetShowcaseItemsCached(ILibraryManager libraryManager)
    {
        bool isCold;
        List<JellyfinCompat.ShowcaseItemDto> snapshot;
        lock (ShowcaseCacheLock)
        {
            snapshot = _showcaseCache;
            isCold = _showcaseCachedAtUtc == DateTime.MinValue;
            if (!isCold && DateTime.UtcNow - _showcaseCachedAtUtc < TimeSpan.FromMinutes(10))
            {
                return snapshot;
            }
        }

        var refreshTask = RefreshShowcaseCacheAsync(libraryManager);
        if (isCold && !refreshTask.IsCompleted)
        {
            try
            {
                refreshTask.Wait(TimeSpan.FromMilliseconds(200));
            }
            catch
            {
            }

            lock (ShowcaseCacheLock)
            {
                return _showcaseCache;
            }
        }

        return snapshot;
    }

    private JUser? ResolveScopedNonAdminUserForCaller(PluginConfiguration config, CallerContext caller)
    {
        var user = caller.JellyfinUser ?? GetUserByIdString(caller.Session?.JellyfinUserId);
        if (user == null && IsGuestSession(caller))
        {
            // Guest Pass sessions may resolve their Jellyfin account only through the locked profile link.
            user = GetUserByIdString(FindProfile(config, caller.Session?.LockedProfileId)?.JellyfinUserId);
        }

        if (user == null
            || StreamFlixStartupTask.IsUserDisabledCompat(user)
            || StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            return null;
        }

        return user;
    }

    private JUser? GetUserByIdString(string? rawUserId) =>
        Guid.TryParse(rawUserId, out var uid) && uid != Guid.Empty ? _userManager.GetUserById(uid) : null;

    internal static bool IsProfileLinkedToUserId(StreamFlixProfileConfig? profile, Guid userId) =>
        profile != null && userId != Guid.Empty && Guid.TryParse(profile.JellyfinUserId, out var pUid) && pUid == userId;

    internal static StreamFlixProfileConfig? FindProfileLinkedToUserId(PluginConfiguration? config, Guid userId)
    {
        if (userId == Guid.Empty)
        {
            return null;
        }

        var profiles = config?.Profiles;
        return profiles?.FirstOrDefault(p => p != null && IsProfileLinkedToUserId(p, userId));
    }

    // Fail-closed non-admin profile resolver shared across HubBootstrap, PopularScores, Trailers, and Seerr.
    // On shared Jellyfin accounts with 2+ profiles, refuses untrusted claims on PIN/account-locked sibling profiles
    // and enforces Kids mode whenever a Kids sibling shares the Jellyfin user and an adult sibling claim is gated.
    private StreamFlixProfileConfig? ResolveSafeNonAdminProfileForCaller(
        PluginConfiguration config,
        CallerContext caller,
        JUser scopedUser,
        string? requestedProfileId,
        out bool siblingClaimDenied)
    {
        siblingClaimDenied = false;
        if (IsGuestSession(caller))
        {
            return FindProfile(config, caller.Session?.LockedProfileId);
        }

        var linked = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Where(p => p != null && IsProfileLinkedToUserId(p, scopedUser.Id))
            .ToList();
        if (linked.Count == 0)
        {
            return null;
        }

        var kidsSibling = linked.FirstOrDefault(p => p.IsKids);
        bool IsClaimable(StreamFlixProfileConfig p)
        {
            if (p.IsKids)
            {
                return true;
            }

            if (CheckGoogleLock(config, p, caller) != null)
            {
                return false;
            }

            if (linked.Count > 1 && IsProfileUnlockGated(p))
            {
                return false;
            }

            return true;
        }

        if (!string.IsNullOrWhiteSpace(requestedProfileId))
        {
            var requested = FindProfile(config, requestedProfileId);
            if (requested == null || !linked.Contains(requested))
            {
                siblingClaimDenied = true;
                return kidsSibling ?? linked.FirstOrDefault(IsClaimable) ?? linked[0];
            }

            if (!IsClaimable(requested))
            {
                siblingClaimDenied = true;
                return kidsSibling ?? linked.FirstOrDefault(IsClaimable) ?? requested;
            }

            return requested;
        }

        if (kidsSibling != null && linked.Count > 1)
        {
            return kidsSibling;
        }

        return linked.FirstOrDefault(IsClaimable) ?? linked[0];
    }

    // Guest Pass: only the locked profile. Otherwise fail-closed via ResolveSafeNonAdminProfileForCaller.
    private IReadOnlyList<StreamFlixProfileConfig> ResolveNonAdminProfilesForCaller(
        PluginConfiguration config,
        CallerContext caller,
        JUser scopedUser,
        string? requestedProfileId)
    {
        if (IsGuestSession(caller))
        {
            var locked = FindProfile(config, caller.Session?.LockedProfileId);
            return locked != null ? new[] { locked } : Array.Empty<StreamFlixProfileConfig>();
        }

        var linked = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Where(p => p != null && IsProfileLinkedToUserId(p, scopedUser.Id))
            .ToList();
        if (linked.Count == 0)
        {
            return Array.Empty<StreamFlixProfileConfig>();
        }

        var safe = ResolveSafeNonAdminProfileForCaller(config, caller, scopedUser, requestedProfileId, out var denied);
        if (safe != null && !denied && !string.IsNullOrWhiteSpace(requestedProfileId))
        {
            return new[] { safe };
        }

        if (safe != null && safe.IsKids)
        {
            return new[] { safe };
        }

        return linked;
    }

    internal static (List<string>? AllowedLibraryIds, bool EnforceKidsSafeRatings) ComputeCombinedProfileShowcaseRestrictions(
        IReadOnlyList<StreamFlixProfileConfig> matchingProfiles)
    {
        if (matchingProfiles == null || matchingProfiles.Count == 0)
        {
            return (null, false);
        }

        var enforceKids = matchingProfiles.All(p => p.IsKids);
        var hasUnrestricted = matchingProfiles.Any(p => p.AllowedLibraryIds == null || p.AllowedLibraryIds.Count == 0);
        if (hasUnrestricted)
        {
            return (null, enforceKids);
        }

        var union = matchingProfiles
            .SelectMany(p => p.AllowedLibraryIds!)
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Select(id => id.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        return (union, enforceKids);
    }

    private static List<JellyfinCompat.ShowcaseItemDto> GetUserShowcaseItemsCached(
        ILibraryManager libraryManager,
        JUser user,
        IReadOnlyList<string>? profileAllowedLibIds,
        bool enforceKidsSafeRatings)
    {
        var (sig, folderIds) = JellyfinCompat.ComputeUserShowcaseScope(
            libraryManager,
            user,
            profileAllowedLibIds,
            enforceKidsSafeRatings);
        if (string.IsNullOrEmpty(sig) || folderIds.Count == 0)
        {
            return new List<JellyfinCompat.ShowcaseItemDto>();
        }

        var now = DateTime.UtcNow;
        if (ScopedShowcaseCache.TryGetValue(sig, out var cached)
            && now - cached.CachedAtUtc < TimeSpan.FromSeconds(30))
        {
            return cached.Items;
        }

        var fresh = JellyfinCompat.GetShowcaseItemsForUser(
            libraryManager,
            user,
            profileAllowedLibIds,
            enforceKidsSafeRatings,
            preResolvedFolderIds: folderIds,
            maxItems: 36);

        if (ScopedShowcaseCache.Count >= 64)
        {
            foreach (var kvp in ScopedShowcaseCache)
            {
                if (now - kvp.Value.CachedAtUtc >= TimeSpan.FromSeconds(30) || ScopedShowcaseCache.Count >= 64)
                {
                    ScopedShowcaseCache.TryRemove(kvp.Key, out _);
                }
            }
        }

        ScopedShowcaseCache[sig] = (now, fresh);
        return fresh;
    }

    // A linked profile the caller could open right now with no PIN, account-lock, or bedtime challenge.
    internal static bool IsUnlockedPickerShowcaseProfile(
        PluginConfiguration config,
        StreamFlixProfileConfig p,
        CallerContext caller,
        DateTime localNow) =>
        Guid.TryParse(p.JellyfinUserId, out var uid)
        && uid != Guid.Empty
        && !StreamFlixSessionService.IsConfiguredPin(p.PinCode)
        && (string.IsNullOrWhiteSpace(p.GoogleAccountEmail)
            || DoesCallerOwnExplicitLock(config, p.GoogleAccountEmail, p.AccountLockKind, caller))
        && !IsProfileInBedtimeWindowLocalNow(p, localNow);

    private List<JellyfinCompat.ShowcaseItemDto> GetShowcaseItemsForCaller(
        PluginConfiguration config,
        CallerContext caller,
        IReadOnlyList<StreamFlixProfileConfig> visibleProfiles,
        bool effectiveAdmin)
    {
        const int cap = 36;
        if (effectiveAdmin)
        {
            return GetShowcaseItemsCached(_libraryManager);
        }

        var scopedUser = ResolveScopedNonAdminUserForCaller(config, caller);
        if (scopedUser != null)
        {
            var matchingProfiles = visibleProfiles
                .Where(p => !IsProfileLinkedToAdmin(p) && IsProfileLinkedToUserId(p, scopedUser.Id))
                .ToList();
            var (allowedLibs, enforceKids) = ComputeCombinedProfileShowcaseRestrictions(matchingProfiles);
            return GetUserShowcaseItemsCached(_libraryManager, scopedUser, allowedLibs, enforceKids);
        }

        // Unactivated shared picker (non-admin SSO, LAN bypass, or PIN-locked Owner before unlock): only sample artwork
        // from profiles this caller could activate right now without a PIN, account-lock, or bedtime challenge.
        // Any Kids card on the picker forces Kids-safe ratings for the whole wall.
        var localNow = DateTime.Now;
        var hasKidsOnPicker = visibleProfiles.Any(p => p.IsKids);
        var pool = new List<JellyfinCompat.ShowcaseItemDto>(cap * 2);
        var seenItemIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var eligibleGroups = visibleProfiles
            .Where(p => IsUnlockedPickerShowcaseProfile(config, p, caller, localNow) && !IsProfileLinkedToAdmin(p))
            .GroupBy(p => Guid.Parse(p.JellyfinUserId!));

        foreach (var group in eligibleGroups)
        {
            var linkedUser = _userManager.GetUserById(group.Key);
            if (linkedUser == null
                || StreamFlixStartupTask.IsUserDisabledCompat(linkedUser)
                || StreamFlixStartupTask.IsUserAdminCompat(linkedUser))
            {
                continue;
            }

            var activatable = group.Where(p => CanCallerActivateProfile(config, p, linkedUser, false, caller, out _)).ToList();
            if (activatable.Count == 0)
            {
                continue;
            }

            var (allowedLibs, enforceKids) = ComputeCombinedProfileShowcaseRestrictions(activatable);
            foreach (var dto in GetUserShowcaseItemsCached(_libraryManager, linkedUser, allowedLibs, enforceKids || hasKidsOnPicker))
            {
                if (!string.IsNullOrEmpty(dto.Id) && seenItemIds.Add(dto.Id))
                {
                    pool.Add(dto);
                }
            }

            if (pool.Count(d => d.HasBackdrop) >= cap)
            {
                break;
            }
        }

        // Backdrop artwork first, then poster-only fallbacks, capped like the global showcase.
        return pool.Where(d => d.HasBackdrop).Concat(pool.Where(d => !d.HasBackdrop)).Take(cap).ToList();
    }

    private object SerializeSeerrDetail(
        StreamFlixSeerrService.SeerrMediaDetail d,
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile)
    {
        return new
        {
            tmdbId = d.TmdbId,
            mediaType = d.MediaType,
            title = d.Title,
            tagline = d.Tagline,
            year = d.Year,
            runtimeMinutes = d.RuntimeMinutes,
            rating = d.Rating,
            genres = d.Genres,
            genreItems = (d.GenreItems ?? new List<StreamFlixSeerrService.SeerrNamedId>()).Select(g => new { id = g.Id, name = g.Name }).ToList(),
            studios = (d.Studios ?? new List<StreamFlixSeerrService.SeerrNamedId>()).Select(st => new { id = st.Id, name = st.Name, imageUrl = st.ImageUrl }).ToList(),
            collection = d.Collection != null ? new { id = d.Collection.Id, name = d.Collection.Name } : null,
            cast = (d.Cast ?? new List<StreamFlixSeerrService.SeerrNamedId>()).Select(c => new { id = c.Id, name = c.Name, imageUrl = c.ImageUrl }).ToList(),
            trailerKey = d.TrailerKey,
            imdbId = d.ImdbId,
            overview = d.Overview,
            posterUrl = d.PosterUrl,
            backdropUrl = d.BackdropUrl,
            mediaStatus = d.MediaStatus,
            mediaStatus4k = d.MediaStatus4k,
            statusLabel = d.StatusLabel,
            downloadProgress = d.DownloadProgress,
            activeRequestId = d.ActiveRequestId,
            jellyfinMediaId = VerifyLocalJellyfinMediaId(d.JellyfinMediaId, caller, resolvedProfile),
            partialRequestsEnabled = d.PartialRequestsEnabled,
            seasons = d.Seasons.Select(s => new
            {
                seasonNumber = s.SeasonNumber,
                name = s.Name,
                episodeCount = s.EpisodeCount,
                year = s.Year,
                status = s.Status,
                statusLabel = s.StatusLabel,
            }).ToList(),
            servers = d.Servers.Select(sv => new
            {
                id = sv.Id,
                name = sv.Name,
                is4k = sv.Is4k,
                isDefault = sv.IsDefault,
            }).ToList(),
        };
    }

    private string? VerifyLocalJellyfinMediaId(
        string? rawId,
        CallerContext caller,
        StreamFlixProfileConfig? resolvedProfile)
    {
        if (string.IsNullOrWhiteSpace(rawId))
        {
            return null;
        }

        if (!Guid.TryParse(rawId.Trim(), out var itemGuid) || itemGuid == Guid.Empty)
        {
            return null;
        }

        try
        {
            var existing = _libraryManager.GetItemById(itemGuid);
            if (existing == null)
            {
                return null;
            }

            if (!IsEffectiveActiveAdmin(caller))
            {
                var scopedUser = ResolveScopedNonAdminUserForCaller(Config, caller);
                if (scopedUser == null
                    || !JellyfinCompat.IsItemVisibleCompat(existing, scopedUser)
                    || !JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, scopedUser, existing, resolvedProfile?.AllowedLibraryIds)
                    || (resolvedProfile?.IsKids == true && !JellyfinCompat.IsKidsSafeItem(existing)))
                {
                    return null;
                }
            }

            return itemGuid.ToString("N");
        }
        catch
        {
            return null;
        }
    }

    private Task<(bool Allowed, bool IsKids, StreamFlixProfileConfig? Profile, string DenyReason)> EvaluateSeerrPermissionAsync(
        PluginConfiguration config,
        CallerContext caller,
        string? requestedProfileId,
        bool allowClientApiTokenAuth = false)
    {
        if (!allowClientApiTokenAuth && !HasHouseholdAccess(config, caller))
        {
            return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Sign in to StreamFlix first."));
        }

        if (!StreamFlixSeerrService.IsConfigured(config))
        {
            return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Seerr / Jellyseerr integration is not enabled on this server."));
        }

        var isGuest = IsGuestSession(caller);
        if (isGuest && (!config.SeerrAllowGuests || IsWatchPartyScopedGuestPass(config, caller.Session?.GuestPassId)))
        {
            return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Media requests are disabled for Guest Pass sessions."));
        }

        StreamFlixProfileConfig? profile = null;
        if (isGuest)
        {
            profile = FindProfile(config, caller.Session?.LockedProfileId);
            if (profile == null || IsProfileLinkedToAdmin(profile))
            {
                return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Guest Pass profile is unavailable."));
            }
        }
        else if (IsEffectiveActiveAdmin(caller))
        {
            profile = FindProfile(config, requestedProfileId)
                ?? (caller.JellyfinUser != null ? FindProfileLinkedToUserId(config, caller.JellyfinUser.Id) : null);
        }
        else
        {
            if (caller.JellyfinUser == null)
            {
                return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Activate a household profile before using Media Requests."));
            }

            profile = ResolveSafeNonAdminProfileForCaller(config, caller, caller.JellyfinUser, requestedProfileId, out var siblingDenied);
            if (profile == null)
            {
                return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "Your Jellyfin account is not linked to an active StreamFlix profile."));
            }

            if (siblingDenied && !profile.IsKids)
            {
                return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, false, null, "You can only access Media Requests for your currently active profile."));
            }

            if (CheckGoogleLock(config, profile, caller) != null)
            {
                return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, profile.IsKids, profile, "This profile is locked to a different account."));
            }
        }

        var isKids = profile?.IsKids == true;
        if (isKids && !config.SeerrAllowKids)
        {
            return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, true, profile, "Media requests are disabled for Kids profiles."));
        }

        if (!IsEffectiveActiveAdmin(caller) && profile is { SeerrRequestQuota: < 0 })
        {
            return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((false, isKids, profile, $"Media requests are disabled for \"{profile.Name}\"."));
        }

        return Task.FromResult<(bool, bool, StreamFlixProfileConfig?, string)>((true, isKids, profile, string.Empty));
    }

    private static readonly ConcurrentDictionary<string, List<DateTimeOffset>> ProfileSeerrQuotaLog = new(StringComparer.OrdinalIgnoreCase);

    private static bool TryReserveProfileSeerrRequest(string profileId, int maxQuota, out int usedCount, out DateTimeOffset reservedAt)
    {
        usedCount = 0;
        reservedAt = DateTimeOffset.UtcNow;
        if (string.IsNullOrWhiteSpace(profileId) || maxQuota <= 0)
        {
            return true;
        }

        var now = reservedAt;
        var cutoff = now.AddDays(-7);
        var list = ProfileSeerrQuotaLog.GetOrAdd(profileId.Trim(), _ => new List<DateTimeOffset>());
        lock (list)
        {
            list.RemoveAll(ts => ts < cutoff);
            usedCount = list.Count;
            if (usedCount >= maxQuota)
            {
                return false;
            }

            list.Add(now);
            return true;
        }
    }

    private static void ReleaseProfileSeerrRequest(string profileId, DateTimeOffset reservedAt)
    {
        if (string.IsNullOrWhiteSpace(profileId) || !ProfileSeerrQuotaLog.TryGetValue(profileId.Trim(), out var list))
        {
            return;
        }

        lock (list)
        {
            list.Remove(reservedAt);
        }
    }

    private static int CountRecentProfileSeerrRequests(string profileId)
    {
        if (string.IsNullOrWhiteSpace(profileId) || !ProfileSeerrQuotaLog.TryGetValue(profileId.Trim(), out var list))
        {
            return 0;
        }

        var cutoff = DateTimeOffset.UtcNow.AddDays(-7);
        lock (list)
        {
            list.RemoveAll(ts => ts < cutoff);
            return list.Count;
        }
    }

    private static void RecordProfileSeerrRequest(string profileId)
    {
        if (string.IsNullOrWhiteSpace(profileId))
        {
            return;
        }

        var now = DateTimeOffset.UtcNow;
        var cutoff = now.AddDays(-7);
        if (ProfileSeerrQuotaLog.Count > 256)
        {
            foreach (var kv in ProfileSeerrQuotaLog)
            {
                lock (kv.Value)
                {
                    kv.Value.RemoveAll(ts => ts < cutoff);
                    if (kv.Value.Count == 0)
                    {
                        ProfileSeerrQuotaLog.TryRemove(kv.Key, out _);
                    }
                }
            }
        }

        var list = ProfileSeerrQuotaLog.GetOrAdd(profileId.Trim(), _ => new List<DateTimeOffset>());
        lock (list)
        {
            list.RemoveAll(ts => ts < cutoff);
            list.Add(now);
        }
    }

    private static bool AllowSeerrSubmitRate(string key)
    {
        var safeKey = key.Length > 160 ? key.Substring(0, 160) : key;
        var now = DateTimeOffset.UtcNow;
        if (SeerrRequestRateMap.Count >= 1024)
        {
            foreach (var kv in SeerrRequestRateMap)
            {
                if (kv.Value.WindowReset <= now)
                {
                    SeerrRequestRateMap.TryRemove(kv.Key, out _);
                }
            }

            if (SeerrRequestRateMap.Count >= 1024)
            {
                foreach (var oldestKey in SeerrRequestRateMap
                    .OrderBy(kv => kv.Value.Count > 1 ? 1 : 0)
                    .ThenBy(kv => kv.Value.WindowReset)
                    .Take(128)
                    .Select(kv => kv.Key)
                    .ToList())
                {
                    SeerrRequestRateMap.TryRemove(oldestKey, out _);
                }
            }
        }

        var window = TimeSpan.FromMinutes(5);
        var updated = SeerrRequestRateMap.AddOrUpdate(
            safeKey,
            _ => (1, now.Add(window)),
            (_, existing) => existing.WindowReset <= now
                ? (1, now.Add(window))
                : (existing.Count + 1, existing.WindowReset));
        return updated.Count <= 20;
    }
}
