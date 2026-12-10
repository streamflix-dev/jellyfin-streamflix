using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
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
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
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
        if (IsQuickConnectAuthorizeRequest(method, reqPath) && await TryRejectRestrictedQuickConnectApproverAsync(context).ConfigureAwait(false))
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
        var trustedPrefixHeader = StreamFlixSessionService.IsTrustedReverseProxyConnection(remoteIp, allowTailscale)
            ? context.Request.Headers["X-Forwarded-Prefix"].ToString()
            : string.Empty;
        var subpathPrefix = ResolveSubpathPrefix(
            context.Request.PathBase.Value,
            reqPath,
            trustedPrefixHeader);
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

    internal static bool IsQuickConnectAuthorizeRequest(string? method, string? path) =>
        HttpMethods.IsPost(method ?? string.Empty)
        && !string.IsNullOrEmpty(path)
        && path.TrimEnd('/').EndsWith("/QuickConnect/Authorize", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Returns the StreamFlix error code that forbids this caller from approving native Quick Connect requests
    /// (Guest Pass devices and Kids-linked users could otherwise mint a full, non-guest household session), or null.
    /// </summary>
    internal static string? GetRestrictedQuickConnectApproverErrorCode(string? deviceId, bool isKidsUser)
    {
        if (!string.IsNullOrEmpty(deviceId) && deviceId.StartsWith("streamflix-guest-", StringComparison.OrdinalIgnoreCase))
        {
            return StreamFlixErrorCodes.GuestPassRestricted;
        }

        return isKidsUser ? StreamFlixErrorCodes.ProfileActivationForbidden : null;
    }

    private async Task<bool> TryRejectRestrictedQuickConnectApproverAsync(HttpContext context)
    {
        var config = Plugin.Instance?.Configuration;
        var authContext = context.RequestServices?.GetService<IAuthorizationContext>();
        if (config == null || authContext == null)
        {
            return false;
        }

        string? errorCode;
        try
        {
            var info = await authContext.GetAuthorizationInfo(context).ConfigureAwait(false);
            if (info == null || !info.IsAuthenticated || info.IsApiKey)
            {
                return false;
            }

            errorCode = GetRestrictedQuickConnectApproverErrorCode(
                info.DeviceId,
                info.UserId != Guid.Empty && StreamFlixController.IsJellyfinUserKidsProfile(config, info.UserId));
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: Quick Connect approver check skipped.");
            return false;
        }

        if (errorCode == null || context.Response.HasStarted)
        {
            return false;
        }

        var isGuest = string.Equals(errorCode, StreamFlixErrorCodes.GuestPassRestricted, StringComparison.Ordinal);
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        await context.Response.WriteAsync(JsonSerializer.Serialize(new
        {
            code = isGuest ? "guest_pass_restricted" : "kids_forbidden",
            errorCode,
            message = isGuest
                ? "Guest Passes cannot approve Quick Connect sign-ins."
                : "Kids profiles cannot approve Quick Connect sign-ins.",
        })).ConfigureAwait(false);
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
            var webIdx = requestPath.IndexOf("/web/", StringComparison.OrdinalIgnoreCase);
            if (webIdx < 0 && requestPath.EndsWith("/web", StringComparison.OrdinalIgnoreCase))
            {
                webIdx = requestPath.Length - 4;
            }

            if (webIdx > 0)
            {
                var extracted = Plugin.NormalizeSubpathPrefix(requestPath.Substring(0, webIdx));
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
