using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Mime;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// YouTube Trailer Resolution (Jellyfin RemoteTrailers + Embeddable YouTube Search Fallback) & Error-153-Safe Embed Relay
public partial class StreamFlixController
{
    private static readonly Regex YouTubeIdRegex = new(
        @"^[A-Za-z0-9_-]{11}$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));

    private static readonly Regex YouTubeSearchVideoIdRegex = new(
        @"""videoId""\s*:\s*""([A-Za-z0-9_-]{11})""",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(250));

    private static readonly HttpClient TrailerHttpClient = CreateTrailerHttpClient();

    private static readonly ConcurrentDictionary<string, CachedTrailerEntry> TrailerResolveCache = new(StringComparer.OrdinalIgnoreCase);

    internal enum YouTubeEmbedStatus
    {
        Allowed,
        Blocked,
        UnknownNetwork,
    }

    private sealed record CachedTrailerEntry(
        bool Found,
        string Kind,
        string? YouTubeId,
        string? LocalTrailerId,
        string? Title,
        string Source,
        DateTimeOffset ExpiresAtUtc);

    private static HttpClient CreateTrailerHttpClient()
    {
        var handler = new SocketsHttpHandler
        {
            AutomaticDecompression = DecompressionMethods.All,
            AllowAutoRedirect = false,
            UseCookies = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(10),
            ConnectCallback = StreamFlixSessionService.ConnectSafeExternalSocketAsync,
        };
        var client = new HttpClient(handler)
        {
            Timeout = TimeSpan.FromSeconds(5),
            MaxResponseContentBufferSize = 2L * 1024 * 1024,
        };
        client.DefaultRequestHeaders.TryAddWithoutValidation(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
        client.DefaultRequestHeaders.TryAddWithoutValidation("Accept-Language", "en-US,en;q=0.9");
        return client;
    }

    internal static string? ExtractYouTubeVideoId(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return null;
        }

        var trimmed = rawUrl.Trim();
        if (YouTubeIdRegex.IsMatch(trimmed))
        {
            return trimmed;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            return null;
        }

        var host = (uri.Host ?? string.Empty).ToLowerInvariant();
        if (host.StartsWith("www.", StringComparison.Ordinal))
        {
            host = host.Substring(4);
        }
        else if (host.StartsWith("m.", StringComparison.Ordinal))
        {
            host = host.Substring(2);
        }

        string? candidate = null;
        if (string.Equals(host, "youtu.be", StringComparison.Ordinal))
        {
            var seg = uri.AbsolutePath.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
            candidate = seg;
        }
        else if (string.Equals(host, "youtube.com", StringComparison.Ordinal)
            || string.Equals(host, "youtube-nocookie.com", StringComparison.Ordinal))
        {
            var path = uri.AbsolutePath.Trim('/');
            if (string.Equals(path, "watch", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(uri.Query))
            {
                var query = uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries);
                foreach (var kv in query)
                {
                    var eq = kv.IndexOf('=', StringComparison.Ordinal);
                    if (eq > 0)
                    {
                        var k = Uri.UnescapeDataString(kv.Substring(0, eq));
                        if (string.Equals(k, "v", StringComparison.OrdinalIgnoreCase))
                        {
                            candidate = Uri.UnescapeDataString(kv.Substring(eq + 1));
                            break;
                        }
                    }
                }
            }
            else
            {
                var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length >= 2 && (
                    string.Equals(parts[0], "embed", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(parts[0], "v", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(parts[0], "shorts", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(parts[0], "live", StringComparison.OrdinalIgnoreCase)))
                {
                    candidate = parts[1];
                }
            }
        }

        return !string.IsNullOrEmpty(candidate) && YouTubeIdRegex.IsMatch(candidate) ? candidate : null;
    }

    [HttpGet("Trailers/Resolve")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> ResolveItemTrailer(
        [FromQuery] string? itemId = null,
        [FromQuery] string? profileId = null,
        CancellationToken cancellationToken = default)
    {
        SetNoStoreSecurityHeaders();
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return GoogleRequired(config);
        }

        var effectiveAdmin = IsEffectiveActiveAdmin(caller);
        if (!effectiveAdmin && caller.JellyfinUser == null)
        {
            return StatusCode(401, new { ok = false, code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." });
        }

        var trRateKey = "trailers_resolve|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan) + "|" + (caller.JellyfinUser?.Id.ToString("N") ?? "anon");
        if (!StreamFlixSessionService.TryConsumeRateWindow(trRateKey, 40, TimeSpan.FromMinutes(1), out var trRetry))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(trRetry.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return StatusCode(429, new { ok = false, code = "rate_limited", errorCode = StreamFlixErrorCodes.RateLimitedGeneric, retryAfterSeconds = secs, message = "Too many trailer lookups. Please wait a moment." });
        }

        if (string.IsNullOrWhiteSpace(itemId) || !Guid.TryParse(itemId.Trim(), out var parsedGuid) || parsedGuid == Guid.Empty)
        {
            return BadRequest(new { ok = false, code = "invalid_item_id", message = "A valid Jellyfin itemId is required." });
        }

        var item = _libraryManager.GetItemById(parsedGuid);
        if (item == null
            || (!effectiveAdmin && caller.JellyfinUser != null && !JellyfinCompat.IsItemVisibleCompat(item, caller.JellyfinUser))
            || !IsItemAllowedForCallerProfileLibraries(config, caller, effectiveAdmin, item, profileId))
        {
            return NotFound(new { ok = false, code = "item_not_found", message = "Media item was not found." });
        }

        var targetItem = item;
        if (item is Episode ep && ep.SeriesId != Guid.Empty && (item.RemoteTrailers == null || item.RemoteTrailers.Count == 0))
        {
            var parentSeries = _libraryManager.GetItemById(ep.SeriesId);
            if (parentSeries != null
                && (effectiveAdmin || caller.JellyfinUser == null || JellyfinCompat.IsItemVisibleCompat(parentSeries, caller.JellyfinUser))
                && IsItemAllowedForCallerProfileLibraries(config, caller, effectiveAdmin, parentSeries, profileId))
            {
                targetItem = parentSeries;
            }
        }

        var cacheKey = targetItem.Id.ToString("N");
        var now = DateTimeOffset.UtcNow;
        if (TrailerResolveCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresAtUtc > now)
        {
            return Ok(BuildTrailerResolveResponse(cached));
        }

        // Sweep expired entries first and cap TrailerResolveCache at 2,000 entries
        if (TrailerResolveCache.Count >= 2000)
        {
            foreach (var kv in TrailerResolveCache)
            {
                if (kv.Value.ExpiresAtUtc <= now)
                {
                    TrailerResolveCache.TryRemove(kv.Key, out _);
                }
            }

            if (TrailerResolveCache.Count >= 2000)
            {
                foreach (var staleKey in TrailerResolveCache.OrderBy(k => k.Value.ExpiresAtUtc).Take(400).Select(k => k.Key).ToList())
                {
                    TrailerResolveCache.TryRemove(staleKey, out _);
                }
            }
        }

        CachedTrailerEntry? resolved = null;

        // 1. Check Jellyfin RemoteTrailers metadata first (YouTube URLs scraped by TMDB / OMDb)
        var remoteCandidates = new List<string>();
        foreach (var rt in targetItem.RemoteTrailers ?? Array.Empty<MediaUrl>())
        {
            var ytId = ExtractYouTubeVideoId(rt?.Url);
            if (!string.IsNullOrEmpty(ytId) && !remoteCandidates.Contains(ytId, StringComparer.Ordinal))
            {
                remoteCandidates.Add(ytId);
            }
        }

        foreach (var ytId in remoteCandidates)
        {
            var (status, ytTitle) = await VerifyYouTubeEmbeddableAsync(ytId, cancellationToken).ConfigureAwait(false);
            if (status == YouTubeEmbedStatus.Allowed || status == YouTubeEmbedStatus.UnknownNetwork)
            {
                resolved = new CachedTrailerEntry(
                    Found: true,
                    Kind: "youtube",
                    YouTubeId: ytId,
                    LocalTrailerId: null,
                    Title: ytTitle ?? targetItem.Name,
                    Source: "jellyfin_remote_trailer",
                    ExpiresAtUtc: status == YouTubeEmbedStatus.Allowed ? now.AddHours(12) : now.AddMinutes(3));
                break;
            }
        }

        // 2. Universal YouTube Official Trailer Search Fallback (handles libraries without scraped RemoteTrailers or blocked studio uploads)
        if (resolved == null && !string.IsNullOrWhiteSpace(targetItem.Name))
        {
            var searched = await SearchYouTubeOfficialTrailerAsync(
                targetItem.Name,
                targetItem.ProductionYear,
                targetItem is Series,
                remoteCandidates,
                cancellationToken).ConfigureAwait(false);
            if (searched.HasValue)
            {
                resolved = new CachedTrailerEntry(
                    Found: true,
                    Kind: "youtube",
                    YouTubeId: searched.Value.YouTubeId,
                    LocalTrailerId: null,
                    Title: searched.Value.Title ?? targetItem.Name,
                    Source: "youtube_search",
                    ExpiresAtUtc: now.AddHours(12));
            }
        }

        resolved ??= new CachedTrailerEntry(
            Found: false,
            Kind: "none",
            YouTubeId: null,
            LocalTrailerId: null,
            Title: null,
            Source: "none",
            ExpiresAtUtc: now.AddMinutes(15));

        TrailerResolveCache[cacheKey] = resolved;
        return Ok(BuildTrailerResolveResponse(resolved));
    }

    private bool IsItemAllowedForCallerProfileLibraries(
        PluginConfiguration config,
        CallerContext caller,
        bool effectiveAdmin,
        BaseItem item,
        string? requestedProfileId)
    {
        if (effectiveAdmin || caller.JellyfinUser == null)
        {
            return true;
        }

        var user = caller.JellyfinUser;
        bool ProfileAllows(StreamFlixProfileConfig p) =>
            JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, user, item, p.AllowedLibraryIds)
            && (!p.IsKids || JellyfinCompat.IsKidsSafeItem(item));

        if (IsGuestSession(caller))
        {
            var guestProfile = FindProfile(config, caller.Session?.LockedProfileId);
            return guestProfile != null && ProfileAllows(guestProfile);
        }

        var linkedProfiles = (config.Profiles ?? new List<StreamFlixProfileConfig>())
            .Where(p => IsProfileLinkedToUserId(p, user.Id))
            .ToList();
        if (linkedProfiles.Count == 0)
        {
            return true;
        }

        if (string.IsNullOrWhiteSpace(requestedProfileId))
        {
            // Without an explicit linked profile, require every profile on this account to allow the item (never widen via Any).
            return linkedProfiles.All(ProfileAllows);
        }

        var safeProfile = ResolveSafeNonAdminProfileForCaller(config, caller, user, requestedProfileId, out var siblingDenied);
        if (safeProfile == null || (siblingDenied && !safeProfile.IsKids))
        {
            return false;
        }

        return ProfileAllows(safeProfile);
    }

    [HttpGet("Trailers/Embed/{youtubeId}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Text.Html)]
    public IActionResult ServeYouTubeTrailerEmbedRelay(
        [FromRoute] string youtubeId,
        [FromQuery] int autoplay = 1,
        [FromQuery] int mute = 1,
        [FromQuery] int controls = 0,
        [FromQuery] int loop = 0,
        [FromQuery] int start = 0,
        [FromQuery] int hero = 0)
    {
        if (string.IsNullOrWhiteSpace(youtubeId) || !YouTubeIdRegex.IsMatch(youtubeId.Trim()))
        {
            return BadRequest(new { code = "invalid_payload", message = "Invalid YouTube video ID." });
        }

        var cleanId = youtubeId.Trim();
        var isHeroEmbed = hero != 0;
        var allowAudio = !isHeroEmbed || Config.AllowHeroTrailerAudio;
        Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
        Response.Headers["Cache-Control"] = isHeroEmbed ? "no-store, max-age=0" : "public, max-age=3600";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["X-Frame-Options"] = "SAMEORIGIN";
        Response.Headers["Content-Security-Policy"] = "frame-ancestors 'self'; frame-src https://www.youtube-nocookie.com https://www.youtube.com; object-src 'none'; base-uri 'none'";

        var html = BuildYouTubeEmbedRelayHtml(
            cleanId,
            autoplay != 0,
            !allowAudio || mute != 0,
            controls != 0,
            loop != 0,
            start,
            allowAudio,
            isHeroEmbed);
        return Content(html, "text/html; charset=utf-8", Encoding.UTF8);
    }

    internal static string BuildYouTubeEmbedRelayHtml(
        string youtubeId,
        bool autoplay,
        bool mute,
        bool controls,
        bool loop,
        int startSeconds = 0,
        bool allowAudio = true,
        bool isHero = false)
    {
        var ap = autoplay ? "1" : "0";
        var mu = (!allowAudio || mute) ? "1" : "0";
        var ct = (controls && !isHero) ? "1" : "0";
        var allowAudioJs = allowAudio ? "true" : "false";
        var isHeroJs = isHero ? "true" : "false";
        var iframePointerCss = isHero ? "pointer-events:none;" : string.Empty;
        var lp = loop ? $"&loop=1&playlist={youtubeId}" : string.Empty;
        var st = startSeconds > 0 ? $"&start={Math.Clamp(startSeconds, 1, 600).ToString(CultureInfo.InvariantCulture)}" : string.Empty;

        return $@"<!DOCTYPE html>
<html lang=""en"">
<head>
<meta charset=""utf-8"" />
<meta name=""viewport"" content=""width=device-width,initial-scale=1"" />
<meta name=""referrer"" content=""strict-origin-when-cross-origin"" />
<title>Trailer</title>
<style>
html,body{{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000;}}
iframe{{position:absolute;top:0;right:0;bottom:0;left:0;width:100%;height:100%;border:0;display:block;{iframePointerCss}}}
</style>
</head>
<body>
<iframe id=""yt"" referrerpolicy=""strict-origin-when-cross-origin"" allow=""accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"" allowfullscreen></iframe>
<script>
(function(){{
  var vid = '{youtubeId}';
  var f = document.getElementById('yt');
  var acked = false;
  var hsTimer = null;
  var hsCount = 0;
  var nudgeCount = 0;
  var shouldAutoplay = {ap} === 1;
  var isHero = {isHeroJs};
  var originParam = '';
  try {{
    if (window.location && /^https?:/i.test(window.location.protocol)) {{
      originParam = '&origin=' + encodeURIComponent(window.location.origin);
    }}
  }} catch (e) {{}}

  var YT_ORIGIN = 'https://www.youtube-nocookie.com';
  var PARENT_ORIGIN = (function() {{
    try {{
      if (document.referrer) {{
        var r = new URL(document.referrer);
        if (r && (r.protocol === 'https:' || r.protocol === 'http:') && r.origin && r.origin !== 'null') return r.origin;
      }}
      if (window.location && window.location.origin && window.location.origin !== 'null') return window.location.origin;
    }} catch (e) {{}}
    return '*';
  }})();

  function postYt(obj) {{
    try {{
      if (f && f.contentWindow) {{
        f.contentWindow.postMessage(JSON.stringify(obj), YT_ORIGIN);
      }}
    }} catch (e) {{}}
  }}

  function postParent(obj) {{
    try {{
      if (window.parent && window.parent !== window) {{
        obj.source = 'streamflix-yt';
        obj.videoId = vid;
        window.parent.postMessage(obj, PARENT_ORIGIN);
      }}
    }} catch (e) {{}}
  }}

  function nudgeAutoplayIfNeeded() {{
    if (!shouldAutoplay || nudgeCount >= 3) return;
    nudgeCount++;
    postYt({{ event: 'command', func: 'playVideo', args: [] }});
  }}

  function sendHandshake() {{
    if (acked || hsCount >= 12) {{
      if (hsTimer) {{ clearInterval(hsTimer); hsTimer = null; }}
      return;
    }}
    hsCount++;
    postYt({{ event: 'listening', id: 1, channel: 'widget' }});
    postYt({{ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }});
    postYt({{ event: 'command', func: 'addEventListener', args: ['onError'], id: 1, channel: 'widget' }});
  }}

  window.addEventListener('message', function(ev) {{
    if (ev.source === f.contentWindow) {{
      if (ev.origin !== YT_ORIGIN && ev.origin !== 'https://www.youtube.com') return;
      var d = ev.data;
      if (typeof d === 'string') {{
        try {{ d = JSON.parse(d); }} catch (e) {{ return; }}
      }}
      if (!d || typeof d !== 'object') return;
      acked = true;
      if (hsTimer) {{ clearInterval(hsTimer); hsTimer = null; }}
      if (d.event === 'onReady' || d.event === 'initialDelivery') {{
        postParent({{ event: 'ready' }});
        nudgeAutoplayIfNeeded();
      }}
      var pState = null;
      if (d.event === 'infoDelivery' && d.info && typeof d.info.playerState === 'number') {{
        pState = d.info.playerState;
      }} else if (d.event === 'onStateChange' && typeof d.info === 'number') {{
        pState = d.info;
      }}
      if (pState !== null) {{
        if ((pState === 5 || (isHero && pState === 2)) && shouldAutoplay) {{
          nudgeAutoplayIfNeeded();
        }}
        postParent({{ event: 'state', state: pState }});
      }} else if (d.event === 'onError') {{
        postParent({{ event: 'error', code: d.info }});
      }}
      return;
    }}
    if (ev.source !== window.parent) return;
    if (PARENT_ORIGIN !== '*' && ev.origin !== PARENT_ORIGIN && ev.origin !== window.location.origin) return;
    var cmdMsg = ev.data;
    if (typeof cmdMsg === 'string') {{
      try {{ cmdMsg = JSON.parse(cmdMsg); }} catch (e) {{ return; }}
    }}
    if (cmdMsg && cmdMsg.target === 'streamflix-yt' && cmdMsg.cmd) {{
      var fn = String(cmdMsg.cmd);
      var allowAudio = {allowAudioJs};
      var allowed = {{ mute: 1, unMute: 1, setVolume: 1, pauseVideo: 1, playVideo: 1, stopVideo: 1 }};
      if (!allowed[fn]) return;
      if (isHero && fn === 'pauseVideo') return;
      if (!allowAudio && (fn === 'unMute' || (fn === 'setVolume' && cmdMsg.args && Number(cmdMsg.args[0]) > 0))) return;
      postYt({{ event: 'command', func: fn, args: Array.isArray(cmdMsg.args) ? cmdMsg.args.slice(0, 2) : [] }});
    }}
  }});

  f.addEventListener('load', function() {{
    sendHandshake();
    if (!hsTimer) {{
      hsTimer = setInterval(sendHandshake, 350);
    }}
  }});

  f.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(vid)
    + '?enablejsapi=1&autoplay={ap}&mute={mu}&controls={ct}&rel=0&playsinline=1&iv_load_policy=3&modestbranding=1{lp}{st}'
    + originParam;
}})();
</script>
</body>
</html>";
    }

    private static object BuildTrailerResolveResponse(CachedTrailerEntry entry)
    {
        if (!entry.Found)
        {
            return new { ok = false, kind = "none" };
        }

        if (string.Equals(entry.Kind, "youtube", StringComparison.Ordinal) && !string.IsNullOrEmpty(entry.YouTubeId))
        {
            return new
            {
                ok = true,
                kind = "youtube",
                youtubeId = entry.YouTubeId,
                title = entry.Title ?? string.Empty,
                source = entry.Source,
                embedPath = $"/StreamFlix/Trailers/Embed/{entry.YouTubeId}",
            };
        }

        return new
        {
            ok = true,
            kind = "local",
            localTrailerId = entry.LocalTrailerId ?? string.Empty,
            title = entry.Title ?? string.Empty,
            source = entry.Source,
        };
    }

    private static async Task<(YouTubeEmbedStatus Status, string? Title)> VerifyYouTubeEmbeddableAsync(
        string youtubeId,
        CancellationToken cancellationToken)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(TimeSpan.FromMilliseconds(3200));
        try
        {
            var watchUrl = $"https://www.youtube.com/watch?v={youtubeId}";
            var oembedUrl = $"https://www.youtube.com/oembed?url={Uri.EscapeDataString(watchUrl)}&format=json";
            using var req = new HttpRequestMessage(HttpMethod.Get, oembedUrl);
            using var resp = await TrailerHttpClient.SendAsync(req, HttpCompletionOption.ResponseContentRead, cts.Token).ConfigureAwait(false);
            if (resp.StatusCode == HttpStatusCode.OK)
            {
                var json = await resp.Content.ReadAsStringAsync(cts.Token).ConfigureAwait(false);
                string? title = null;
                try
                {
                    using var doc = JsonDocument.Parse(json);
                    if (doc.RootElement.TryGetProperty("title", out var tProp) && tProp.ValueKind == JsonValueKind.String)
                    {
                        title = tProp.GetString();
                    }
                }
                catch
                {
                }

                return (YouTubeEmbedStatus.Allowed, title);
            }

            if (resp.StatusCode == HttpStatusCode.Unauthorized
                || resp.StatusCode == HttpStatusCode.Forbidden
                || resp.StatusCode == HttpStatusCode.NotFound
                || resp.StatusCode == HttpStatusCode.BadRequest)
            {
                return (YouTubeEmbedStatus.Blocked, null);
            }

            return (YouTubeEmbedStatus.UnknownNetwork, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return (YouTubeEmbedStatus.UnknownNetwork, null);
        }
    }

    private static async Task<(string YouTubeId, string? Title)?> SearchYouTubeOfficialTrailerAsync(
        string itemName,
        int? productionYear,
        bool isSeries,
        IReadOnlyCollection<string> alreadyCheckedIds,
        CancellationToken cancellationToken)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        cts.CancelAfter(TimeSpan.FromMilliseconds(4500));
        try
        {
            var yearPart = productionYear is > 1900 and < 2100
                ? $" {productionYear.Value.ToString(CultureInfo.InvariantCulture)}"
                : string.Empty;
            var kindSuffix = isSeries ? "Official Series Trailer" : "Official Trailer";
            var searchQuery = $"{itemName.Trim()}{yearPart} {kindSuffix}";
            var searchUrl = $"https://www.youtube.com/results?search_query={Uri.EscapeDataString(searchQuery)}&sp=EgIQAQ%253D%253D";

            using var req = new HttpRequestMessage(HttpMethod.Get, searchUrl);
            req.Headers.TryAddWithoutValidation("Cookie", "SOCS=CAI; CONSENT=YES+cb");
            using var resp = await TrailerHttpClient.SendAsync(req, HttpCompletionOption.ResponseContentRead, cts.Token).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                return null;
            }

            var html = await resp.Content.ReadAsStringAsync(cts.Token).ConfigureAwait(false);
            if (string.IsNullOrEmpty(html))
            {
                return null;
            }

            var candidates = new List<string>(5);
            var seen = new HashSet<string>(alreadyCheckedIds, StringComparer.Ordinal);
            foreach (Match m in YouTubeSearchVideoIdRegex.Matches(html))
            {
                if (m.Success && m.Groups.Count > 1)
                {
                    var id = m.Groups[1].Value;
                    if (YouTubeIdRegex.IsMatch(id) && seen.Add(id))
                    {
                        candidates.Add(id);
                        if (candidates.Count >= 5)
                        {
                            break;
                        }
                    }
                }
            }

            foreach (var candidateId in candidates)
            {
                var (status, title) = await VerifyYouTubeEmbeddableAsync(candidateId, cts.Token).ConfigureAwait(false);
                if (status == YouTubeEmbedStatus.Allowed)
                {
                    return (candidateId, title);
                }
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
        }

        return null;
    }
}
