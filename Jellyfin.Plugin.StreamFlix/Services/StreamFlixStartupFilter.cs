using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Controllers;
using MediaBrowser.Controller.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Request-time ASP.NET Core middleware (<see cref="IStartupFilter"/>) that injects the StreamFlix
/// Netflix UI stylesheet and script into Jellyfin's <c>/web/index.html</c> response while composing
/// cooperatively with other web-rewriting plugins (such as WebGPU Player and File Transformation).
/// </summary>
public class StreamFlixStartupFilter : IStartupFilter
{
    private const string GuestDevicePrefix = "streamflix-guest-";
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
    private static readonly string[] ItemMediaActions =
    {
        "PlaybackInfo", "Download", "File", "Stream", "ThemeMedia", "ThemeVideos", "ThemeSongs", "LocalTrailers", "SpecialFeatures", "Intros",
    };

    private static readonly string[] SessionControlActions = { "Playing", "Command", "System", "Message" };
    private readonly ILogger<StreamFlixStartupFilter> _logger;
    private int _loggedOnce;

    public StreamFlixStartupFilter(ILogger<StreamFlixStartupFilter> logger)
    {
        _logger = logger;
    }

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
    {
        return app =>
        {
            app.Use(InvokeAsync);
            next(app);
        };
    }

    private async Task InvokeAsync(HttpContext context, Func<Task> nextMw)
    {
        var reqPath = context.Request.Path.Value;
        var method = reqPath != null ? context.Request.Method : string.Empty;
        if (IsQuickConnectAuthorizeRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "approve Quick Connect sign-ins").ConfigureAwait(false))
        {
            return;
        }

        if (IsSubtitleManagementRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "search or modify subtitles").ConfigureAwait(false))
        {
            return;
        }

        if (IsPlaylistMutationRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "create or modify playlists").ConfigureAwait(false))
        {
            return;
        }

        if (IsLiveTvRecordingMutationRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "schedule or modify Live TV recordings").ConfigureAwait(false))
        {
            return;
        }

        if (IsItemFileDownloadRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "download raw media files").ConfigureAwait(false))
        {
            return;
        }

        if (IsMediaManagementRequest(method, reqPath)
            && await TryRejectRestrictedUserEndpointAsync(context, "modify library metadata, artwork, or collections").ConfigureAwait(false))
        {
            return;
        }

        if (IsUserAccountMutationRequest(method, reqPath)
            && await TryRejectGuestDeviceOnlyEndpointAsync(context, "modify user account credentials or settings").ConfigureAwait(false))
        {
            return;
        }

        var guestRequestKind = ClassifyGuestRestrictedRequest(method, reqPath, out var mediaItemId);
        if (guestRequestKind != GuestRestrictedRequestKind.None
            && await TryRejectOutOfScopeGuestRequestAsync(context, guestRequestKind, mediaItemId).ConfigureAwait(false))
        {
            return;
        }

        var isGet = HttpMethods.IsGet(method);
        var isHead = !isGet && HttpMethods.IsHead(method);
        if (!isGet && !isHead)
        {
            await nextMw().ConfigureAwait(false);
            return;
        }

        var config = Plugin.Instance?.Configuration;
        if (config != null && !config.EnableStreamFlixUi)
        {
            await nextMw().ConfigureAwait(false);
            return;
        }

        // Note: /Branding/Css is intentionally left untouched so bundled-CSS-only clients never receive CSS without ClientScript,
        // while Jellyfin Web and Jellyfin Media Player (Server web mode) receive the full StreamFlix UI via index.html below.
        if (!IsIndexRequest(reqPath))
        {
            await nextMw().ConfigureAwait(false);
            return;
        }

        // Capture client ETag validator before stripping conditional/compression headers for downstream middleware
        // (so WebGPU Player, File Transformation, and StaticFileMiddleware all emit uncompressed 200 HTML into our buffer).
        var clientIfNoneMatch = context.Request.Headers["If-None-Match"].ToString();
        context.Request.Headers.Remove("Accept-Encoding");
        context.Request.Headers.Remove("Range");
        context.Request.Headers.Remove("If-Range");
        context.Request.Headers.Remove("If-None-Match");
        context.Request.Headers.Remove("If-Modified-Since");
        context.Request.Headers.Remove("If-Match");
        context.Request.Headers.Remove("If-Unmodified-Since");

        var originalMethod = context.Request.Method;
        if (isHead)
        {
            context.Request.Method = HttpMethods.Get;
        }

        var originalBody = context.Response.Body;
        var originalBodyFeature = context.Features.Get<IHttpResponseBodyFeature>();
        using var buffer = new MemoryStream();
        context.Features.Set<IHttpResponseBodyFeature>(new StreamResponseBodyFeature(buffer));
        context.Response.Body = buffer;
        try
        {
            await nextMw().ConfigureAwait(false);
        }
        finally
        {
            if (isHead)
            {
                context.Request.Method = originalMethod;
            }

            context.Response.Body = originalBody;
            if (originalBodyFeature != null)
            {
                context.Features.Set<IHttpResponseBodyFeature>(originalBodyFeature);
            }
        }

        // Preserve redirects (e.g. /web -> /web/ so WebGPU Player's /web/ base path resolution stays intact) and non-200 responses
        if (context.Response.StatusCode != StatusCodes.Status200OK)
        {
            if (!isHead && buffer.Length > 0)
            {
                buffer.Seek(0, SeekOrigin.Begin);
                await buffer.CopyToAsync(originalBody).ConfigureAwait(false);
            }

            return;
        }

        // Reject anomalous multi-megabyte non-index responses before string materialization
        if (buffer.Length > 4L * 1024 * 1024)
        {
            if (!isHead)
            {
                buffer.Seek(0, SeekOrigin.Begin);
                await buffer.CopyToAsync(originalBody).ConfigureAwait(false);
            }

            return;
        }

        // If downstream left body empty despite 200 OK, fall back to reading index.html from WebPath on disk
        string? html = null;
        if (buffer.Length == 0)
        {
            var diskIndex = Plugin.Instance?.IndexHtmlPath;
            if (!string.IsNullOrEmpty(diskIndex) && File.Exists(diskIndex))
            {
                try
                {
                    html = await File.ReadAllTextAsync(diskIndex, Encoding.UTF8).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "StreamFlix: fallback disk read for index.html failed.");
                }
            }
        }
        else
        {
            var isHtml = (context.Response.ContentType?.Contains("text/html", StringComparison.OrdinalIgnoreCase) ?? false)
                || string.IsNullOrEmpty(context.Response.ContentType);
            var isUncompressed = string.IsNullOrEmpty(context.Response.Headers["Content-Encoding"].ToString());

            if (!isHtml || !isUncompressed)
            {
                buffer.Seek(0, SeekOrigin.Begin);
                await buffer.CopyToAsync(originalBody).ConfigureAwait(false);
                return;
            }

            buffer.Seek(0, SeekOrigin.Begin);
            using var reader = new StreamReader(buffer, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, bufferSize: 1024, leaveOpen: true);
            html = await reader.ReadToEndAsync().ConfigureAwait(false);
            if (string.IsNullOrEmpty(context.Response.ContentType)
                && !html.Contains("</body>", StringComparison.OrdinalIgnoreCase)
                && !html.Contains("<html", StringComparison.OrdinalIgnoreCase))
            {
                buffer.Seek(0, SeekOrigin.Begin);
                await buffer.CopyToAsync(originalBody).ConfigureAwait(false);
                return;
            }
        }

        if (string.IsNullOrEmpty(html))
        {
            return;
        }

        var remoteIp = context.Connection?.RemoteIpAddress;
        var allowTailscale = Plugin.Instance?.Configuration?.TreatTailscaleAsLocalLan ?? true;
        var forwardedPrefix = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, allowTailscale)
            ? context.Request.Headers["X-Forwarded-Prefix"].ToString()
            : string.Empty;
        var subpathPrefix = ResolveSubpathPrefix(
            context.Request.PathBase.Value,
            reqPath,
            forwardedPrefix);
        var injectedHtml = InjectBundleIfNeeded(html, subpathPrefix);
        if (!ReferenceEquals(html, injectedHtml) && Interlocked.Exchange(ref _loggedOnce, 1) == 0)
        {
            _logger.LogInformation("StreamFlix: injected zero-flash cloak & UI bundle into index.html (subpath='{Subpath}').", subpathPrefix);
        }

        var bytes = Utf8NoBom.GetBytes(injectedHtml);
        var computedEtag = ComputeStrongEtag(bytes);

        if (!context.Response.HasStarted)
        {
            context.Response.Headers.Remove("Last-Modified");
            context.Response.Headers.Remove("Accept-Ranges");
            context.Response.Headers["Cache-Control"] = "no-cache";
            context.Response.Headers["ETag"] = computedEtag;
            context.Response.Headers["X-Content-Type-Options"] = "nosniff";
            context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";

            if (!string.IsNullOrEmpty(clientIfNoneMatch) && clientIfNoneMatch.Contains(computedEtag, StringComparison.Ordinal))
            {
                context.Response.StatusCode = StatusCodes.Status304NotModified;
                context.Response.ContentLength = null;
                return;
            }

            context.Response.ContentType = "text/html;charset=utf-8";
            context.Response.ContentLength = bytes.Length;
        }

        if (!isHead)
        {
            await originalBody.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
        }
    }

    internal static bool IsQuickConnectAuthorizeRequest(string? method, string? path)
    {
        if (!HttpMethods.IsPost(method ?? string.Empty) || string.IsNullOrEmpty(path))
        {
            return false;
        }

        var segments = SplitPathSegments(path);
        return segments.Length >= 2
            && SegmentEquals(segments[^2], "QuickConnect")
            && SegmentEquals(segments[^1], "Authorize");
    }

    /// <summary>
    /// Returns true when the request mutates a Jellyfin user's password, account configuration, or avatar images
    /// (<c>POST /Users/{id}/Password</c>, <c>POST /Users/{id}/Configuration</c>, <c>POST/PUT/DELETE /Users/{id}/Images*</c>,
    /// <c>POST/DELETE /UserImage</c>, <c>POST /Users/{id}</c>, <c>POST /Users</c>),
    /// blocking Guest Pass devices from altering the underlying Jellyfin user account.
    /// </summary>
    internal static bool IsUserAccountMutationRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method)
            || string.IsNullOrEmpty(requestPath)
            || (!HttpMethods.IsPost(method) && !HttpMethods.IsPut(method) && !HttpMethods.IsDelete(method)))
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        for (var i = 0; i + 2 < segments.Length; i++)
        {
            if (SegmentEquals(segments[i], "Users")
                && (SegmentEquals(segments[i + 2], "Password")
                    || SegmentEquals(segments[i + 2], "Configuration")
                    || SegmentEquals(segments[i + 2], "Images")
                    || SegmentEquals(segments[i + 2], "Policy")))
            {
                return true;
            }
        }

        // Jellyfin also accepts /Users/Password and /Users/Configuration with userId in query/body
        for (var i = 0; i + 1 < segments.Length; i++)
        {
            if (SegmentEquals(segments[i], "Users")
                && (SegmentEquals(segments[i + 1], "Password")
                    || SegmentEquals(segments[i + 1], "Configuration")))
            {
                return true;
            }
        }

        // Query-based user image endpoints (POST/DELETE /UserImage?userId=) introduced in Jellyfin 10.9
        if (Array.Exists(segments, s => SegmentEquals(s, "UserImage")))
        {
            return true;
        }

        // User profile update (POST /Users?userId= and POST /Users/{userId}) can rename the underlying account
        if (HttpMethods.IsPost(method) && segments.Length >= 1)
        {
            if (SegmentEquals(segments[^1], "Users"))
            {
                return true;
            }

            if (segments.Length >= 2
                && SegmentEquals(segments[^2], "Users")
                && Guid.TryParse(segments[^1], out _))
            {
                return true;
            }
        }

        return false;
    }

    private async Task<bool> TryRejectGuestDeviceOnlyEndpointAsync(HttpContext context, string actionDescription)
    {
        var authContext = context.RequestServices?.GetService<IAuthorizationContext>();
        if (authContext == null)
        {
            return false;
        }

        AuthorizationInfo? info = null;
        try
        {
            info = await authContext.GetAuthorizationInfo(context).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: Guest device mutation check skipped.");
            return false;
        }

        if (info == null || !info.IsAuthenticated || info.IsApiKey || !IsGuestPassDevice(info.DeviceId))
        {
            return false;
        }

        if (context.Response.HasStarted)
        {
            return true;
        }

        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        var payload = System.Text.Json.JsonSerializer.Serialize(new
        {
            code = "guest_forbidden",
            message = $"Guest Pass sessions are not permitted to {actionDescription}.",
        });
        await context.Response.WriteAsync(payload, Encoding.UTF8).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// Returns true when the request targets Jellyfin's remote subtitle search/download/preview or external subtitle
    /// upload/deletion routes (<c>/Items/{id}/RemoteSearch/Subtitles*</c>, <c>POST/DELETE /Videos/{id}/Subtitles*</c>,
    /// or <c>GET/HEAD /Providers/Subtitles/*</c>), including subpath deployments.
    /// </summary>
    internal static bool IsSubtitleManagementRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method) || string.IsNullOrEmpty(requestPath))
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        var isRead = HttpMethods.IsGet(method) || HttpMethods.IsHead(method);
        if (isRead || HttpMethods.IsPost(method) || HttpMethods.IsDelete(method))
        {
            for (var i = 0; i + 3 < segments.Length; i++)
            {
                if (SegmentEquals(segments[i], "Items")
                    && SegmentEquals(segments[i + 2], "RemoteSearch")
                    && SegmentEquals(segments[i + 3], "Subtitles"))
                {
                    return true;
                }
            }

            if (isRead)
            {
                for (var i = 0; i + 1 < segments.Length; i++)
                {
                    if (SegmentEquals(segments[i], "Providers") && SegmentEquals(segments[i + 1], "Subtitles"))
                    {
                        return true;
                    }
                }
            }
        }

        if (HttpMethods.IsDelete(method) || HttpMethods.IsPost(method))
        {
            for (var i = 0; i + 2 < segments.Length; i++)
            {
                if (SegmentEquals(segments[i], "Videos") && SegmentEquals(segments[i + 2], "Subtitles"))
                {
                    return true;
                }
            }
        }

        return false;
    }

    /// <summary>
    /// Returns true when the request mutates Jellyfin playlists (<c>POST/PUT/DELETE /Playlists*</c>) or deletes library items
    /// (<c>DELETE /Items?ids=</c>, <c>DELETE /Items/{guid}</c>, which also deletes playlists), blocking Guest Pass devices
    /// and Kids profiles from creating, reordering, or deleting playlists and items.
    /// </summary>
    internal static bool IsPlaylistMutationRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method)
            || string.IsNullOrEmpty(requestPath)
            || (!HttpMethods.IsPost(method) && !HttpMethods.IsPut(method) && !HttpMethods.IsDelete(method)))
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        if (Array.Exists(segments, s => SegmentEquals(s, "Playlists")))
        {
            return true;
        }

        var n = segments.Length;
        return HttpMethods.IsDelete(method)
            && n > 0
            && (SegmentEquals(segments[n - 1], "Items")
                || (n > 1 && SegmentEquals(segments[n - 2], "Items") && !string.IsNullOrEmpty(StreamFlixWatchPartyService.NormalizeGuidId(segments[n - 1]))));
    }

    /// <summary>
    /// Returns true when the request mutates Live TV recording timers, series recording rules, or recordings
    /// (<c>POST/PUT/PATCH/DELETE /LiveTv/Timers*</c>, <c>/LiveTv/SeriesTimers*</c>, or <c>/LiveTv/Recordings*</c>),
    /// blocking Guest Pass devices and Kids profiles from scheduling or deleting DVR recordings.
    /// </summary>
    internal static bool IsLiveTvRecordingMutationRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method)
            || string.IsNullOrEmpty(requestPath)
            || (!HttpMethods.IsPost(method) && !HttpMethods.IsPut(method) && !HttpMethods.IsPatch(method) && !HttpMethods.IsDelete(method)))
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        for (var i = 0; i + 1 < segments.Length; i++)
        {
            if (SegmentEquals(segments[i], "LiveTv")
                && (SegmentEquals(segments[i + 1], "Timers")
                    || SegmentEquals(segments[i + 1], "SeriesTimers")
                    || SegmentEquals(segments[i + 1], "Recordings")))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Returns true when the request downloads raw item files (<c>GET/HEAD /Items/{id}/Download</c> or
    /// <c>GET/HEAD /Items/{id}/File</c>), blocking Guest Pass devices and Kids profiles from exfiltrating raw video or book files.
    /// </summary>
    internal static bool IsItemFileDownloadRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method)
            || string.IsNullOrEmpty(requestPath)
            || (!HttpMethods.IsGet(method) && !HttpMethods.IsHead(method)))
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        for (var i = 0; i + 2 < segments.Length; i++)
        {
            if (SegmentEquals(segments[i], "Items")
                && !string.IsNullOrEmpty(StreamFlixWatchPartyService.NormalizeGuidId(segments[i + 1])))
            {
                var action = StripExtension(segments[i + 2]);
                if (SegmentEquals(action, "Download") || SegmentEquals(action, "File"))
                {
                    return true;
                }
            }
        }

        return false;
    }

    /// <summary>
    /// Returns true when the request targets Jellyfin metadata-refresh, remote-artwork, image-mutation, or collection-mutation
    /// endpoints (<c>POST /Items/{id}/Refresh</c>, <c>/Items/{id}/RemoteImages*</c>, <c>POST/PUT/DELETE /Items/{id}/Images*</c>,
    /// <c>POST/PUT/DELETE /Collections*</c>, or <c>POST /Library/Refresh</c>).
    /// </summary>
    internal static bool IsMediaManagementRequest(string? method, string? requestPath)
    {
        if (string.IsNullOrEmpty(method) || string.IsNullOrEmpty(requestPath))
        {
            return false;
        }

        var isWrite = HttpMethods.IsPost(method) || HttpMethods.IsPut(method) || HttpMethods.IsDelete(method);
        var isRead = HttpMethods.IsGet(method) || HttpMethods.IsHead(method);
        if (!isWrite && !isRead)
        {
            return false;
        }

        var segments = SplitPathSegments(requestPath);
        if (isWrite && Array.Exists(segments, s => SegmentEquals(s, "Collections")))
        {
            return true;
        }

        for (var i = 0; i + 1 < segments.Length; i++)
        {
            if (HttpMethods.IsPost(method) && SegmentEquals(segments[i], "Library") && SegmentEquals(segments[i + 1], "Refresh"))
            {
                return true;
            }

            if (i + 2 < segments.Length
                && SegmentEquals(segments[i], "Items")
                && !string.IsNullOrEmpty(StreamFlixWatchPartyService.NormalizeGuidId(segments[i + 1])))
            {
                var action = segments[i + 2];
                if (SegmentEquals(action, "RemoteImages"))
                {
                    return true;
                }

                if (HttpMethods.IsPost(method) && SegmentEquals(action, "Refresh"))
                {
                    return true;
                }

                if (isWrite && SegmentEquals(action, "Images"))
                {
                    return true;
                }
            }
        }

        return false;
    }

    /// <summary>
    /// Returns the StreamFlix error code that forbids this caller from approving native Quick Connect requests
    /// (Guest Pass devices and Kids-linked users could otherwise mint a full, non-guest household session), or null.
    /// </summary>
    internal static string? GetRestrictedQuickConnectApproverErrorCode(string? deviceId, bool isKidsUser)
    {
        if (IsGuestPassDevice(deviceId))
        {
            return StreamFlixErrorCodes.GuestPassRestricted;
        }

        return isKidsUser ? StreamFlixErrorCodes.ProfileActivationForbidden : null;
    }

    internal enum GuestRestrictedRequestKind
    {
        None,
        MediaItem,
        SessionControl,
        LiveMedia,
    }

    /// <summary>
    /// Classifies requests that Guest Pass devices may be denied: item media playback (scoped to the Watch Party movie),
    /// remote control of other sessions (all Guest Passes), and Live TV / live streams (Watch-Party-scoped Guest Passes).
    /// </summary>
    internal static GuestRestrictedRequestKind ClassifyGuestRestrictedRequest(string? method, string? requestPath, out string mediaItemId)
    {
        mediaItemId = string.Empty;
        if (string.IsNullOrEmpty(method) || string.IsNullOrEmpty(requestPath))
        {
            return GuestRestrictedRequestKind.None;
        }

        var isRead = HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsPost(method);
        if (isRead && TryExtractMediaPlaybackItemId(requestPath, out mediaItemId))
        {
            return GuestRestrictedRequestKind.MediaItem;
        }

        var segments = SplitPathSegments(requestPath);
        if (HttpMethods.IsPost(method) || HttpMethods.IsDelete(method) || HttpMethods.IsPut(method))
        {
            for (var i = 0; i + 2 < segments.Length; i++)
            {
                if (SegmentEquals(segments[i], "Sessions") && MatchesAny(segments[i + 2], SessionControlActions))
                {
                    return GuestRestrictedRequestKind.SessionControl;
                }
            }
        }

        if (isRead && Array.Exists(segments, s => SegmentEquals(s, "LiveTv") || SegmentEquals(s, "LiveStreams")))
        {
            return GuestRestrictedRequestKind.LiveMedia;
        }

        return GuestRestrictedRequestKind.None;
    }

    internal static bool TryExtractMediaPlaybackItemId(string? requestPath, out string normalizedItemId)
    {
        normalizedItemId = string.Empty;
        if (string.IsNullOrEmpty(requestPath))
        {
            return false;
        }

        // Segment parsing (not a regex) so collapsed '//' separators and every Guid.TryParse format
        // accepted by Jellyfin route binding ({braced}, (parenthesized), padded) resolve to the same item.
        var segments = SplitPathSegments(requestPath);
        for (var i = 0; i + 1 < segments.Length; i++)
        {
            var isStreamRoot = SegmentEquals(segments[i], "Videos") || SegmentEquals(segments[i], "Audio");
            var isItemAction = !isStreamRoot
                && SegmentEquals(segments[i], "Items")
                && i + 2 < segments.Length
                && MatchesAny(StripExtension(segments[i + 2]), ItemMediaActions);
            if (!isStreamRoot && !isItemAction)
            {
                continue;
            }

            var id = StreamFlixWatchPartyService.NormalizeGuidId(segments[i + 1]);
            if (!string.IsNullOrEmpty(id))
            {
                normalizedItemId = id;
                return true;
            }
        }

        return false;
    }

    private static string[] SplitPathSegments(string requestPath)
    {
        var segments = requestPath.Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        for (var i = 0; i < segments.Length; i++)
        {
            if (segments[i].Contains('%', StringComparison.Ordinal))
            {
                try
                {
                    segments[i] = Uri.UnescapeDataString(segments[i]).Trim();
                }
                catch (UriFormatException)
                {
                    // Keep the raw segment
                }
            }
        }

        return segments;
    }

    private static bool SegmentEquals(string segment, string expected) =>
        string.Equals(segment, expected, StringComparison.OrdinalIgnoreCase);

    private static bool MatchesAny(string segment, string[] candidates) =>
        Array.Exists(candidates, c => SegmentEquals(segment, c));

    private static string StripExtension(string segment)
    {
        var dot = segment.IndexOf('.', StringComparison.Ordinal);
        return dot > 0 ? segment.Substring(0, dot) : segment;
    }

    internal static bool IsGuestPassDevice(string? deviceId) =>
        !string.IsNullOrEmpty(deviceId) && deviceId.StartsWith(GuestDevicePrefix, StringComparison.OrdinalIgnoreCase);

    internal static string? TryExtractGuestDevicePassId(string? deviceId)
    {
        if (!IsGuestPassDevice(deviceId))
        {
            return null;
        }

        var rest = deviceId!.Substring(GuestDevicePrefix.Length);
        var dash = rest.IndexOf('-');
        if (dash <= 0)
        {
            return null;
        }

        return rest.Substring(0, dash);
    }

    /// <summary>
    /// Returns the live (enabled, unrevoked, unexpired) Guest Pass for a Guest Pass device, or null.
    /// Reads from an array snapshot so concurrent controller writes to the list cannot throw mid-enumeration.
    /// </summary>
    internal static StreamFlixGuestPass? FindLiveGuestPass(PluginConfiguration config, string passId)
    {
        if (!config.EnableGuestPasses || config.GuestPasses == null)
        {
            return null;
        }

        // List<T>.ToArray copies the backing array without a version check (unlike Find/enumeration), so a concurrent
        // writer under the controller SyncLock cannot throw here; torn slots are skipped by the null check.
        var pass = Array.Find(config.GuestPasses.ToArray(), g => g != null && string.Equals(g.Id, passId, StringComparison.Ordinal));
        if (pass == null || pass.Revoked)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(pass.WatchPartyRoomId))
        {
            return StreamFlixWatchPartyService.IsWatchPartyGuestPassActive(pass, out _) ? pass : null;
        }

        return DateTimeOffset.TryParse(pass.ExpiresAtUtc, out var expires) && expires > DateTimeOffset.UtcNow
            ? pass
            : null;
    }

    /// <summary>
    /// Enforces Guest Pass device restrictions for a classified request. Watch-Party-scoped Guest Pass devices can only
    /// stream/play the single active Watch Party movie while that room remains live, and no Guest Pass device may remote-control
    /// sessions. Returns null when allowed, or a denial message when blocked.
    /// </summary>
    internal static string? GetGuestRequestErrorMessage(
        PluginConfiguration config,
        string? deviceId,
        GuestRestrictedRequestKind kind,
        string? requestedItemId)
    {
        if (kind == GuestRestrictedRequestKind.None || !IsGuestPassDevice(deviceId))
        {
            return null;
        }

        // Malformed Guest Pass device IDs resolve to no pass and are denied.
        var passId = TryExtractGuestDevicePassId(deviceId);
        var pass = string.IsNullOrEmpty(passId) ? null : FindLiveGuestPass(config, passId);
        if (pass == null)
        {
            return "This Guest Pass is no longer active.";
        }

        if (kind == GuestRestrictedRequestKind.SessionControl)
        {
            return "Guest Passes cannot control other playback sessions.";
        }

        if (string.IsNullOrWhiteSpace(pass.WatchPartyRoomId))
        {
            return null;
        }

        if (kind == GuestRestrictedRequestKind.LiveMedia)
        {
            return "This Guest Pass is restricted to the active Watch Party movie.";
        }

        if (!StreamFlixWatchPartyService.TryGetActiveRoomGuestPassState(pass.WatchPartyRoomId, DateTimeOffset.UtcNow, out var liveItemId, out _, out _, out var isMovieCompleted))
        {
            return "This Watch Party has ended.";
        }

        if (isMovieCompleted)
        {
            return "This Watch Party movie has ended.";
        }

        var lockedItemId = StreamFlixWatchPartyService.NormalizeGuidId(pass.WatchPartyItemId);
        if (!string.IsNullOrEmpty(lockedItemId)
            && !string.IsNullOrEmpty(liveItemId)
            && !string.Equals(lockedItemId, liveItemId, StringComparison.OrdinalIgnoreCase))
        {
            return "This Watch Party movie has ended.";
        }

        var allowedItemId = !string.IsNullOrEmpty(lockedItemId) ? lockedItemId : liveItemId;
        var normRequested = StreamFlixWatchPartyService.NormalizeGuidId(requestedItemId);
        if (string.IsNullOrEmpty(allowedItemId)
            || string.IsNullOrEmpty(normRequested)
            || !string.Equals(allowedItemId, normRequested, StringComparison.OrdinalIgnoreCase))
        {
            return "This Guest Pass is restricted to the active Watch Party movie.";
        }

        return null;
    }

    /// <summary>Backwards-compatible media-only wrapper over <see cref="GetGuestRequestErrorMessage"/>.</summary>
    internal static string? GetWatchPartyGuestMediaErrorMessage(PluginConfiguration config, string? deviceId, string? requestedItemId) =>
        GetGuestRequestErrorMessage(config, deviceId, GuestRestrictedRequestKind.MediaItem, requestedItemId);

    private async Task<bool> TryRejectOutOfScopeGuestRequestAsync(HttpContext context, GuestRestrictedRequestKind kind, string requestedItemId)
    {
        var config = Plugin.Instance?.Configuration;
        var authContext = context.RequestServices?.GetService<IAuthorizationContext>();
        if (config == null || authContext == null)
        {
            return false;
        }

        string? denialMessage;
        var isKidsDenial = false;
        AuthorizationInfo? info = null;
        try
        {
            info = await authContext.GetAuthorizationInfo(context).ConfigureAwait(false);
            if (info == null || !info.IsAuthenticated || info.IsApiKey)
            {
                return false;
            }

            denialMessage = GetGuestRequestErrorMessage(config, info.DeviceId, kind, requestedItemId);
            if (denialMessage == null
                && kind == GuestRestrictedRequestKind.LiveMedia
                && !IsGuestPassDevice(info.DeviceId)
                && info.UserId != Guid.Empty
                && StreamFlixController.IsJellyfinUserKidsProfile(config, info.UserId))
            {
                isKidsDenial = true;
                denialMessage = "Kids profiles cannot access Live TV streams.";
            }
        }
        catch (Exception ex)
        {
            // Fail closed for Guest Pass devices (and Kids LiveMedia checks): an unexpected scope evaluation error must never grant access.
            if (info == null || !info.IsAuthenticated || info.IsApiKey)
            {
                _logger.LogDebug(ex, "StreamFlix: Guest Pass request scope check skipped.");
                return false;
            }

            if (IsGuestPassDevice(info.DeviceId))
            {
                _logger.LogWarning(ex, "StreamFlix: Guest Pass request scope check failed; denying request.");
                denialMessage = "This Guest Pass could not be verified. Please try again.";
            }
            else if (kind == GuestRestrictedRequestKind.LiveMedia)
            {
                _logger.LogWarning(ex, "StreamFlix: Live TV scope check failed; denying request.");
                isKidsDenial = true;
                denialMessage = "Live TV access could not be verified. Please try again.";
            }
            else
            {
                _logger.LogDebug(ex, "StreamFlix: Guest Pass request scope check skipped.");
                return false;
            }
        }

        if (denialMessage == null || context.Response.HasStarted)
        {
            return false;
        }

        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        if (!HttpMethods.IsHead(context.Request.Method))
        {
            await context.Response.WriteAsync(JsonSerializer.Serialize(new
            {
                code = isKidsDenial ? "kids_forbidden" : "guest_pass_restricted",
                errorCode = isKidsDenial ? StreamFlixErrorCodes.ProfileActivationForbidden : StreamFlixErrorCodes.GuestPassRestricted,
                message = denialMessage,
            })).ConfigureAwait(false);
        }

        return true;
    }

    private async Task<bool> TryRejectRestrictedUserEndpointAsync(HttpContext context, string actionDescription)
    {
        var config = Plugin.Instance?.Configuration;
        var authContext = context.RequestServices?.GetService<IAuthorizationContext>();
        if (config == null || authContext == null)
        {
            return false;
        }

        string? errorCode;
        AuthorizationInfo? info = null;
        try
        {
            info = await authContext.GetAuthorizationInfo(context).ConfigureAwait(false);
            if (info == null || !info.IsAuthenticated || info.IsApiKey)
            {
                return false;
            }

            // Guest Pass devices are rejected before the (config-enumerating) Kids profile lookup runs.
            errorCode = IsGuestPassDevice(info.DeviceId)
                ? StreamFlixErrorCodes.GuestPassRestricted
                : GetRestrictedQuickConnectApproverErrorCode(
                    info.DeviceId,
                    info.UserId != Guid.Empty && StreamFlixController.IsJellyfinUserKidsProfile(config, info.UserId));
        }
        catch (Exception ex)
        {
            // Fail closed for authenticated non-API-key callers on restricted endpoints so neither Guest Passes nor Kids profiles bypass on runtime faults.
            if (info == null || !info.IsAuthenticated || info.IsApiKey)
            {
                _logger.LogDebug(ex, "StreamFlix: Restricted endpoint check skipped.");
                return false;
            }

            var isGuestDev = IsGuestPassDevice(info.DeviceId);
            _logger.LogWarning(ex, "StreamFlix: Restricted endpoint check failed; denying request.");
            errorCode = isGuestDev ? StreamFlixErrorCodes.GuestPassRestricted : StreamFlixErrorCodes.ProfileActivationForbidden;
        }

        if (errorCode == null || context.Response.HasStarted)
        {
            return false;
        }

        var isGuest = string.Equals(errorCode, StreamFlixErrorCodes.GuestPassRestricted, StringComparison.Ordinal);
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        if (!HttpMethods.IsHead(context.Request.Method))
        {
            await context.Response.WriteAsync(JsonSerializer.Serialize(new
            {
                code = isGuest ? "guest_pass_restricted" : "kids_forbidden",
                errorCode,
                message = (isGuest ? "Guest Passes cannot " : "Kids profiles cannot ") + actionDescription + ".",
            })).ConfigureAwait(false);
        }

        return true;
    }

    internal static string ResolveSubpathPrefix(string? pathBase, string? requestPath, string? forwardedPrefix = null)
    {
        var cleanBase = Plugin.NormalizeSubpathPrefix(pathBase);
        if (!string.IsNullOrEmpty(cleanBase))
        {
            return cleanBase;
        }

        if (!string.IsNullOrEmpty(requestPath))
        {
            var markerIdx = requestPath.IndexOf("/web/", StringComparison.OrdinalIgnoreCase);
            if (markerIdx < 0 && requestPath.EndsWith("/web", StringComparison.OrdinalIgnoreCase))
            {
                markerIdx = requestPath.Length - 4;
            }

            if (markerIdx < 0)
            {
                markerIdx = requestPath.IndexOf("/StreamFlix/", StringComparison.OrdinalIgnoreCase);
            }

            if (markerIdx > 0)
            {
                var extracted = Plugin.NormalizeSubpathPrefix(requestPath.Substring(0, markerIdx));
                if (!string.IsNullOrEmpty(extracted))
                {
                    return extracted;
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(forwardedPrefix))
        {
            var firstPrefix = forwardedPrefix.Split(',')[0].Trim();
            var cleanFwd = Plugin.NormalizeSubpathPrefix(firstPrefix);
            if (!string.IsNullOrEmpty(cleanFwd))
            {
                return cleanFwd;
            }
        }

        return string.Empty;
    }

    private static string ComputeStrongEtag(ReadOnlySpan<byte> content)
    {
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(content, hash);
        return "\"sf-" + Convert.ToHexString(hash.Slice(0, 8)).ToLowerInvariant() + "\"";
    }

    internal static string InjectBundleIfNeeded(string html, string? subpathPrefix = null)
    {
        try
        {
            var headCloakBlock = Plugin.BuildHeadBootCloakBlock();
            var injectionBlock = Plugin.BuildInjectionBlock(subpathPrefix);
            if (html.Contains(injectionBlock, StringComparison.Ordinal)
                && html.Contains(headCloakBlock, StringComparison.Ordinal))
            {
                return html;
            }

            if (html.Contains(Plugin.HeadStartComment, StringComparison.Ordinal))
            {
                var hs = html.IndexOf(Plugin.HeadStartComment, StringComparison.Ordinal);
                var he = html.IndexOf(Plugin.HeadEndComment, hs, StringComparison.Ordinal);
                if (hs >= 0 && he > hs)
                {
                    html = html.Remove(hs, (he + Plugin.HeadEndComment.Length) - hs);
                }
            }

            if (html.Contains(Plugin.StartComment, StringComparison.Ordinal))
            {
                var startIdx = html.IndexOf(Plugin.StartComment, StringComparison.Ordinal);
                var endIdx = html.IndexOf(Plugin.EndComment, startIdx, StringComparison.Ordinal);
                if (startIdx >= 0 && endIdx > startIdx)
                {
                    html = html.Remove(startIdx, (endIdx + Plugin.EndComment.Length) - startIdx);
                }
            }

            var headClose = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
            if (headClose >= 0)
            {
                html = html.Substring(0, headClose) + headCloakBlock + "\n" + html.Substring(headClose);
            }

            var bodyClose = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (bodyClose >= 0)
            {
                html = html.Substring(0, bodyClose) + injectionBlock + "\n" + html.Substring(bodyClose);
            }
        }
        catch
        {
            // Serve original index.html on unexpected markup error
        }

        return html;
    }

    private static bool IsIndexRequest(string? path)
    {
        if (string.IsNullOrEmpty(path))
        {
            return false;
        }

        return path.EndsWith("/web/index.html", StringComparison.OrdinalIgnoreCase)
            || path.EndsWith("/web/", StringComparison.OrdinalIgnoreCase)
            || path.EndsWith("/web", StringComparison.OrdinalIgnoreCase)
            || string.Equals(path, "/index.html", StringComparison.OrdinalIgnoreCase);
    }
}
