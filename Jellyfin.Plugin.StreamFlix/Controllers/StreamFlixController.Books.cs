using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Mime;
using System.Threading.Tasks;
using Jellyfin.Plugin.StreamFlix.Configuration;
using Jellyfin.Plugin.StreamFlix.Services;
using MediaBrowser.Controller.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.StreamFlix.Controllers;

// Built-In EPUB, CBZ/CBR, and PDF Book & Comic Reader Endpoints (strictly ACL-scoped per user & profile)
public partial class StreamFlixController
{
    private const string BinaryAssetCsp = "default-src 'none'; frame-ancestors 'self'";

    internal static readonly object BookReaderKidsForbiddenBody = new
    {
        code = "kids_forbidden",
        errorCode = StreamFlixErrorCodes.ProfileActivationForbidden,
        message = "Book reading is disabled in Kids Mode.",
    };

    [HttpGet("Books/{itemId}/Manifest")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetBookReaderManifest(string itemId, [FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        var (errorResult, bookItem) = await TryResolveAuthorizedBookAsync(itemId, profileId).ConfigureAwait(false);
        if (errorResult != null || bookItem == null)
        {
            return errorResult ?? NotFound(new { code = "item_not_found", message = "Book was not found." });
        }

        try
        {
            var manifest = StreamFlixBookReaderService.ReadManifest(bookItem.Path, bookItem.Container);
            return Ok(new
            {
                itemId = bookItem.Id.ToString("N"),
                title = bookItem.Name ?? "Book",
                format = manifest.Format,
                supportedInline = manifest.SupportedInline,
                unsupportedReason = manifest.UnsupportedReason,
                pageCount = manifest.PageCount,
                chapters = manifest.Chapters.Select(c => new
                {
                    index = c.Index,
                    title = c.Title,
                    sizeBytes = c.SizeBytes,
                }).ToArray(),
            });
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: failed to read book manifest for item {ItemId}.", bookItem.Id.ToString("N"));
            return Ok(new
            {
                itemId = bookItem.Id.ToString("N"),
                title = bookItem.Name ?? "Book",
                format = JellyfinCompat.ResolveSafeBookContainer(bookItem.Container, bookItem.Path) ?? "unknown",
                supportedInline = false,
                unsupportedReason = "Could not open this book inline. Try opening it in Jellyfin's native reader.",
                pageCount = 0,
                chapters = Array.Empty<object>(),
            });
        }
    }

    [HttpGet("Books/{itemId}/Chapter/{index:int}")]
    [AllowAnonymous]
    [Produces(MediaTypeNames.Application.Json)]
    public async Task<ActionResult<object>> GetBookReaderChapter(string itemId, int index, [FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        if (index < 0 || index > 5000)
        {
            return BadRequest(new { code = "invalid_payload", message = "Invalid chapter index." });
        }

        var (errorResult, bookItem) = await TryResolveAuthorizedBookAsync(itemId, profileId).ConfigureAwait(false);
        if (errorResult != null || bookItem == null)
        {
            return errorResult ?? NotFound(new { code = "item_not_found", message = "Book was not found." });
        }

        try
        {
            var chapter = StreamFlixBookReaderService.ReadEpubChapter(bookItem.Path, index);
            if (chapter == null)
            {
                return NotFound(new { code = "item_not_found", message = "Chapter was not found." });
            }

            return Ok(new
            {
                index = chapter.Index,
                title = chapter.Title,
                html = chapter.Html,
            });
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: failed to read EPUB chapter {Index} for item {ItemId}.", index, bookItem.Id.ToString("N"));
            return StatusCode(422, new { code = "invalid_payload", message = "This chapter could not be rendered." });
        }
    }

    [HttpGet("Books/{itemId}/Page/{index:int}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetBookReaderPage(string itemId, int index, [FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        Response.Headers["Content-Security-Policy"] = BinaryAssetCsp;
        if (index < 0 || index > 5000)
        {
            return BadRequest(new { code = "invalid_payload", message = "Invalid page index." });
        }

        var (errorResult, bookItem) = await TryResolveAuthorizedBookAsync(itemId, profileId).ConfigureAwait(false);
        if (errorResult != null || bookItem == null)
        {
            return errorResult ?? NotFound(new { code = "item_not_found", message = "Book was not found." });
        }

        try
        {
            var page = StreamFlixBookReaderService.ReadCbzPage(bookItem.Path, index);
            if (page == null)
            {
                return NotFound(new { code = "item_not_found", message = "Page was not found." });
            }

            return File(page.Bytes, page.ContentType);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: failed to read comic page {Index} for item {ItemId}.", index, bookItem.Id.ToString("N"));
            return NotFound(new { code = "item_not_found", message = "Page could not be loaded." });
        }
    }

    [HttpGet("Books/{itemId}/Asset")]
    [AllowAnonymous]
    public async Task<IActionResult> GetBookReaderAsset(string itemId, [FromQuery] string? name = null, [FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        Response.Headers["Content-Security-Policy"] = BinaryAssetCsp;
        if (string.IsNullOrWhiteSpace(name) || name.Length > 512)
        {
            return BadRequest(new { code = "invalid_payload", message = "Missing or invalid asset path." });
        }

        var (errorResult, bookItem) = await TryResolveAuthorizedBookAsync(itemId, profileId).ConfigureAwait(false);
        if (errorResult != null || bookItem == null)
        {
            return errorResult ?? NotFound(new { code = "item_not_found", message = "Book was not found." });
        }

        try
        {
            var asset = StreamFlixBookReaderService.ReadEpubImageAsset(bookItem.Path, name);
            if (asset == null)
            {
                return NotFound(new { code = "item_not_found", message = "Asset was not found." });
            }

            return File(asset.Bytes, asset.ContentType);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "StreamFlix: failed to read EPUB asset for item {ItemId}.", bookItem.Id.ToString("N"));
            return NotFound(new { code = "item_not_found", message = "Asset could not be loaded." });
        }
    }

    [HttpGet("Books/{itemId}/Pdf")]
    [AllowAnonymous]
    public async Task<IActionResult> GetBookReaderPdf(string itemId, [FromQuery] string? profileId = null)
    {
        SetNoStoreSecurityHeaders();
        Response.Headers["Content-Security-Policy"] = "frame-ancestors 'self'; object-src 'self'; script-src 'none'";
        var (errorResult, bookItem) = await TryResolveAuthorizedBookAsync(itemId, profileId).ConfigureAwait(false);
        if (errorResult != null || bookItem == null)
        {
            return errorResult ?? NotFound(new { code = "item_not_found", message = "Book was not found." });
        }

        var format = StreamFlixBookReaderService.DetectBookFormat(bookItem.Path, bookItem.Container);
        if (!string.Equals(format, "pdf", StringComparison.Ordinal))
        {
            return NotFound(new { code = "item_not_found", message = "PDF stream is not available for this book." });
        }

        var fi = new FileInfo(bookItem.Path);
        if (!fi.Exists || fi.Length <= 0 || fi.Length > StreamFlixBookReaderService.MaxPdfBytes || !StreamFlixBookReaderService.HasPdfSignature(fi.FullName))
        {
            return NotFound(new { code = "item_not_found", message = "PDF file is unavailable or exceeds inline reader limits." });
        }

        Response.Headers["Content-Disposition"] = "inline; filename=\"book.pdf\"";
        return PhysicalFile(fi.FullName, "application/pdf", enableRangeProcessing: true);
    }

    private async Task<(ActionResult? Error, BaseItem? Book)> TryResolveAuthorizedBookAsync(string? rawItemId, string? requestedProfileId)
    {
        var config = Config;
        var caller = await GetCallerAsync(config).ConfigureAwait(false);
        if (!HasHouseholdAccess(config, caller))
        {
            return (GoogleRequired(config), null);
        }

        if (caller.JellyfinUser == null)
        {
            return (StatusCode(401, new { code = "jellyfin_auth_required", message = "Active Jellyfin user session is required." }), null);
        }

        if (IsGuestSession(caller))
        {
            return (StatusCode(403, new { code = "guest_pass_restricted", message = "Guest Passes cannot open books in the inline reader." }), null);
        }

        var rateKey = "books_read|" + StreamFlixSessionService.GetRateLimitClientKey(HttpContext, config.TreatTailscaleAsLocalLan) + "|" + caller.JellyfinUser.Id.ToString("N");
        if (!StreamFlixSessionService.TryConsumeRateWindow(rateKey, 240, TimeSpan.FromMinutes(1), out var retryAfter))
        {
            var secs = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            Response.Headers["Retry-After"] = secs.ToString(CultureInfo.InvariantCulture);
            return (StatusCode(429, new { code = "rate_limited", retryAfterSeconds = secs, message = "Too many book reader requests. Please wait a moment." }), null);
        }

        var user = caller.JellyfinUser;
        var requested = FindProfile(config, requestedProfileId);
        IReadOnlyList<StreamFlixProfileConfig> scope;
        if (IsEffectiveActiveAdmin(caller))
        {
            var adminProfile = requested ?? FindProfileLinkedToUserId(config, user.Id);
            scope = adminProfile == null ? Array.Empty<StreamFlixProfileConfig>() : new[] { adminProfile };
        }
        else
        {
            scope = ResolveBookReaderProfileScope(config, user.Id, requested, requested != null && CheckGoogleLock(config, requested, caller) == null);
        }

        if (scope.Any(p => p.IsKids))
        {
            return (StatusCode(403, BookReaderKidsForbiddenBody), null);
        }

        if (string.IsNullOrWhiteSpace(rawItemId) || !Guid.TryParse(rawItemId.Trim(), out var parsedId) || parsedId == Guid.Empty)
        {
            return (BadRequest(new { code = "invalid_item_id", message = "Invalid book identifier." }), null);
        }

        var item = _libraryManager.GetItemById(parsedId);
        if (item == null
            || !string.Equals(item.GetType().Name, "Book", StringComparison.Ordinal)
            || !JellyfinCompat.IsItemVisibleCompat(item, user)
            || !scope.All(p => JellyfinCompat.IsItemInAllowedLibraries(_libraryManager, user, item, p.AllowedLibraryIds)))
        {
            return (NotFound(new { code = "item_not_found", message = "Book was not found." }), null);
        }

        var libraryRoots = JellyfinCompat.GetConfiguredLibraryRootPaths(_libraryManager);
        if (string.IsNullOrWhiteSpace(item.Path) || !StreamFlixBookReaderService.IsBookPathSafeAndWithinLibraryRoots(item.Path, libraryRoots))
        {
            return (NotFound(new { code = "item_not_found", message = "Book file is not available on the server." }), null);
        }

        return (null, item);
    }

    /// <summary>
    /// Profiles whose Kids and library restrictions bind a non-admin book request: the requested linked profile when its
    /// account lock is satisfied (and it is not PIN/account-gated on an account shared with a Kids profile), otherwise every
    /// profile linked to the Jellyfin user so omitted or unverifiable claims fail closed.
    /// </summary>
    internal static IReadOnlyList<StreamFlixProfileConfig> ResolveBookReaderProfileScope(
        PluginConfiguration config,
        Guid userId,
        StreamFlixProfileConfig? requested,
        bool requestedLockSatisfied)
    {
        var linked = (config.Profiles ?? new List<StreamFlixProfileConfig>()).Where(p => IsProfileLinkedToUserId(p, userId)).ToList();
        var trusted = requested != null
            && requestedLockSatisfied
            && linked.Contains(requested)
            && !(IsProfileUnlockGated(requested) && IsJellyfinUserKidsProfile(config, userId));
        return trusted ? new[] { requested! } : linked;
    }
}
