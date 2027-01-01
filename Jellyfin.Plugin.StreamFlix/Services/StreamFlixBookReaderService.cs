using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Safe, in-memory EPUB, CBZ/CBR, and PDF inspection and XHTML sanitization service.
/// Never extracts archives to disk, enforces strict zip-bomb limits, prohibits XML DTDs,
/// rejects path traversal, and strips all active content from EPUB chapters.
/// </summary>
public static class StreamFlixBookReaderService
{
    public const long MaxArchiveBytes = 250L * 1024 * 1024;
    public const long MaxPdfBytes = 150L * 1024 * 1024;
    public const int MaxArchiveEntries = 2_000;
    public const int MaxChapterUncompressedBytes = 2 * 1024 * 1024;
    public const int MaxAssetUncompressedBytes = 12 * 1024 * 1024;
    private const int MaxSanitizerDepth = 48;

    private static readonly Regex NaturalTokenRegex = new(@"(\d+|\D+)", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly Regex CollapseWhitespaceRegex = new(@"\s+", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly Regex StripDoctypeRegex = new(@"<!DOCTYPE\b[^>]*?(?:\[[^\]]*\])?\s*>", RegexOptions.Compiled | RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(250));
    private static readonly Regex HtmlNamedEntityRegex = new(@"&([A-Za-z][A-Za-z0-9]{1,31});", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly Regex StripScriptStyleFallbackRegex = new(@"<(script|style|iframe|object|embed|svg|head|title)\b[^>]*>[\s\S]*?</\1>", RegexOptions.Compiled | RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(250));
    private static readonly Regex StripAllTagsFallbackRegex = new(@"<[^>]+>", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly HashSet<string> XmlPredefinedEntities = new(StringComparer.Ordinal) { "amp", "lt", "gt", "quot", "apos" };

    private static readonly Dictionary<string, string> SafeImageMimeByExt = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".png"] = "image/png",
        [".gif"] = "image/gif",
        [".webp"] = "image/webp",
        [".avif"] = "image/avif",
        [".bmp"] = "image/bmp",
    };

    private static readonly HashSet<string> SafeHtmlTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "h1", "h2", "h3", "h4", "h5", "h6",
        "p", "blockquote", "pre", "code", "hr", "br",
        "ul", "ol", "li", "dl", "dt", "dd",
        "em", "strong", "b", "i", "u", "s", "sub", "sup", "small", "mark",
        "div", "span", "section", "article", "header", "footer", "aside", "figure", "figcaption",
        "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption",
        "img", "a",
    };

    private static readonly HashSet<string> VoidHtmlTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "br", "hr", "img",
    };

    private static readonly HashSet<string> DropSubtreeTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet",
        "svg", "math", "form", "input", "button", "textarea", "select", "option",
        "link", "meta", "base", "noscript", "template", "audio", "video", "source", "canvas", "title", "head",
    };

    public sealed record BookChapterEntry(int Index, string Title, string ArchivePath, long SizeBytes = 0);

    public sealed record BookManifestResult(
        string Format,
        bool SupportedInline,
        string? UnsupportedReason,
        int PageCount,
        IReadOnlyList<BookChapterEntry> Chapters);

    public sealed record BookChapterContentResult(
        int Index,
        string Title,
        string Html);

    public sealed record BookBinaryAssetResult(
        byte[] Bytes,
        string ContentType);

    internal static string DetectBookFormat(string filePath, string? containerHint)
    {
        var ext = Path.GetExtension(filePath)?.Trim().TrimStart('.').ToLowerInvariant();
        if (string.IsNullOrEmpty(ext))
        {
            ext = JellyfinCompat.ResolveSafeBookContainer(containerHint, filePath) ?? string.Empty;
        }

        if (ext == "pdf")
        {
            return "pdf";
        }

        if (ext == "epub")
        {
            return "epub";
        }

        if (ext == "cbz" || ext == "zip")
        {
            return "cbz";
        }

        if (ext == "cbr" || ext == "rar")
        {
            // Many ".cbr" comic files are actually ZIP archives with a .cbr extension.
            return HasZipSignature(filePath) ? "cbz" : "cbr";
        }

        if (HasZipSignature(filePath))
        {
            return "cbz";
        }

        if (HasPdfSignature(filePath))
        {
            return "pdf";
        }

        return string.IsNullOrEmpty(ext) ? "unknown" : ext;
    }

    internal static BookManifestResult ReadManifest(string filePath, string? containerHint)
    {
        var format = DetectBookFormat(filePath, containerHint);
        if (format == "pdf")
        {
            var fi = new FileInfo(filePath);
            if (!fi.Exists || fi.Length <= 0 || fi.Length > MaxPdfBytes)
            {
                return new BookManifestResult("pdf", false, "PDF exceeds the inline reader size limit.", 0, Array.Empty<BookChapterEntry>());
            }

            return new BookManifestResult("pdf", true, null, 0, Array.Empty<BookChapterEntry>());
        }

        if (format == "cbr")
        {
            return new BookManifestResult(
                "cbr",
                false,
                "RAR-compressed .cbr archives are not supported inline. Open in Jellyfin or convert to .cbz for instant comic reading.",
                0,
                Array.Empty<BookChapterEntry>());
        }

        if (format != "epub" && format != "cbz")
        {
            return new BookManifestResult(
                format,
                false,
                "This book format is not supported by the built-in reader.",
                0,
                Array.Empty<BookChapterEntry>());
        }

        using var archive = OpenBoundedZip(filePath);
        if (format == "cbz")
        {
            var pages = EnumerateCbzImageEntries(archive);
            return new BookManifestResult("cbz", pages.Count > 0, pages.Count > 0 ? null : "No readable comic pages were found in this archive.", pages.Count, Array.Empty<BookChapterEntry>());
        }

        var epubChapters = ExtractEpubSpine(IndexEntries(archive));
        return new BookManifestResult(
            "epub",
            epubChapters.Count > 0,
            epubChapters.Count > 0 ? null : "No readable chapters were found in this EPUB.",
            epubChapters.Count,
            epubChapters);
    }

    internal static BookChapterContentResult? ReadEpubChapter(string filePath, int chapterIndex)
    {
        if (chapterIndex < 0)
        {
            return null;
        }

        using var archive = OpenBoundedZip(filePath);
        var entries = IndexEntries(archive);
        var chapters = ExtractEpubSpine(entries);
        if (chapterIndex >= chapters.Count || !entries.TryGetValue(chapters[chapterIndex].ArchivePath, out var entry))
        {
            return null;
        }

        var chapter = chapters[chapterIndex];

        var rawBytes = ReadEntryBoundedBytes(entry, MaxChapterUncompressedBytes);
        var rawText = Encoding.UTF8.GetString(rawBytes);

        var chapterIndexByPath = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < chapters.Count; i++)
        {
            chapterIndexByPath[chapters[i].ArchivePath] = i;
        }

        var availableImages = new HashSet<string>(entries.Keys.Where(k => TryGetSafeImageMime(k, out _)), StringComparer.OrdinalIgnoreCase);

        var chapterDir = GetArchiveDirectory(chapter.ArchivePath);
        var safeHtml = SanitizeEpubXhtml(rawText, chapterDir, availableImages, chapterIndexByPath);
        return new BookChapterContentResult(chapter.Index, chapter.Title, safeHtml);
    }

    internal static BookBinaryAssetResult? ReadCbzPage(string filePath, int pageIndex)
    {
        if (pageIndex < 0)
        {
            return null;
        }

        using var archive = OpenBoundedZip(filePath);
        var pages = EnumerateCbzImageEntries(archive);
        if (pageIndex >= pages.Count)
        {
            return null;
        }

        var entry = pages[pageIndex];
        if (!TryGetSafeImageMime(entry.FullName, out var mime))
        {
            return null;
        }

        var bytes = ReadEntryBoundedBytes(entry, MaxAssetUncompressedBytes);
        return new BookBinaryAssetResult(bytes, mime);
    }

    internal static BookBinaryAssetResult? ReadEpubImageAsset(string filePath, string? rawAssetName)
    {
        var norm = NormalizeArchivePath(rawAssetName);
        if (string.IsNullOrEmpty(norm) || !TryGetSafeImageMime(norm, out var mime))
        {
            return null;
        }

        using var archive = OpenBoundedZip(filePath);
        if (!IndexEntries(archive).TryGetValue(norm, out var entry))
        {
            return null;
        }

        var bytes = ReadEntryBoundedBytes(entry, MaxAssetUncompressedBytes);
        return new BookBinaryAssetResult(bytes, mime);
    }

    /// <summary>
    /// Sanitizes EPUB XHTML/HTML chapter content into strict allowlisted HTML with zero scripts, styles,
    /// inline event handlers, external URLs, or unsafe tags. Internal images become <c>data-bfx-asset-name</c>.
    /// </summary>
    internal static string SanitizeEpubXhtml(
        string rawXhtml,
        string chapterDir,
        IReadOnlySet<string> availableImagePaths,
        IReadOnlyDictionary<string, int> chapterIndexByPath)
    {
        if (string.IsNullOrWhiteSpace(rawXhtml))
        {
            return string.Empty;
        }

        try
        {
            var prepared = PrepareXhtmlForStrictXml(rawXhtml);
            var settings = CreateSafeXmlReaderSettings();
            using var sr = new StringReader(prepared);
            using var xr = XmlReader.Create(sr, settings);
            var doc = XDocument.Load(xr, LoadOptions.None);
            var root = doc.Root;
            if (root == null)
            {
                return string.Empty;
            }

            var body = root.Descendants().FirstOrDefault(e => string.Equals(e.Name.LocalName, "body", StringComparison.OrdinalIgnoreCase)) ?? root;
            var sb = new StringBuilder(Math.Min(rawXhtml.Length, 16_384));
            foreach (var child in body.Nodes())
            {
                AppendSanitizedNode(child, sb, chapterDir, availableImagePaths, chapterIndexByPath, 0);
            }

            var rendered = sb.ToString().Trim();
            if (rendered.Length > 0)
            {
                return rendered;
            }
        }
        catch
        {
            // Fall back to safe plain-text paragraph extraction for malformed non-XML HTML chapters.
        }

        return ExtractSafePlainParagraphs(rawXhtml);
    }

    private static void AppendSanitizedNode(
        XNode node,
        StringBuilder sb,
        string chapterDir,
        IReadOnlySet<string> availableImagePaths,
        IReadOnlyDictionary<string, int> chapterIndexByPath,
        int depth)
    {
        if (depth > MaxSanitizerDepth)
        {
            return;
        }

        if (node is XText txt)
        {
            if (!string.IsNullOrEmpty(txt.Value))
            {
                sb.Append(WebUtility.HtmlEncode(txt.Value));
            }

            return;
        }

        if (node is not XElement el)
        {
            return;
        }

        var tag = el.Name.LocalName.ToLowerInvariant();
        if (tag == "svg")
        {
            // Safely salvage cover/illustration <image href/xlink:href="..."> wrappers without emitting any <svg> markup.
            foreach (var imgNode in el.Descendants().Where(d => string.Equals(d.Name.LocalName, "image", StringComparison.OrdinalIgnoreCase)))
            {
                var hrefAttr = imgNode.Attributes().FirstOrDefault(a =>
                    string.Equals(a.Name.LocalName, "href", StringComparison.OrdinalIgnoreCase));
                var resolved = ResolveRelativeArchivePath(chapterDir, hrefAttr?.Value);
                if (!string.IsNullOrEmpty(resolved) && availableImagePaths.Contains(resolved))
                {
                    sb.Append("<img class=\"bfx-br-img bfx-br-cover-img\" data-bfx-asset-name=\"")
                        .Append(WebUtility.HtmlEncode(resolved))
                        .Append("\" alt=\"Illustration\" loading=\"eager\" />");
                }
            }

            return;
        }

        if (DropSubtreeTags.Contains(tag))
        {
            return;
        }

        if (tag == "img")
        {
            var src = el.Attribute("src")?.Value;
            var resolved = ResolveRelativeArchivePath(chapterDir, src);
            if (!string.IsNullOrEmpty(resolved) && availableImagePaths.Contains(resolved))
            {
                var alt = CollapseWhitespace(el.Attribute("alt")?.Value ?? string.Empty);
                if (alt.Length > 240)
                {
                    alt = alt.Substring(0, 240);
                }

                sb.Append("<img class=\"bfx-br-img\" data-bfx-asset-name=\"")
                    .Append(WebUtility.HtmlEncode(resolved))
                    .Append("\" alt=\"")
                    .Append(WebUtility.HtmlEncode(alt))
                    .Append("\" loading=\"eager\" />");
            }

            return;
        }

        if (tag == "a")
        {
            var href = el.Attribute("href")?.Value;
            var targetIdx = ResolveInternalChapterLink(chapterDir, href, chapterIndexByPath);
            if (targetIdx.HasValue)
            {
                sb.Append("<a href=\"#\" class=\"bfx-br-int-link\" data-bfx-chapter-idx=\"")
                    .Append(targetIdx.Value.ToString(CultureInfo.InvariantCulture))
                    .Append("\">");
                foreach (var child in el.Nodes())
                {
                    AppendSanitizedNode(child, sb, chapterDir, availableImagePaths, chapterIndexByPath, depth + 1);
                }

                sb.Append("</a>");
            }
            else
            {
                // Strip external/unsupported links down to safe inline text.
                foreach (var child in el.Nodes())
                {
                    AppendSanitizedNode(child, sb, chapterDir, availableImagePaths, chapterIndexByPath, depth + 1);
                }
            }

            return;
        }

        if (!SafeHtmlTags.Contains(tag))
        {
            foreach (var child in el.Nodes())
            {
                AppendSanitizedNode(child, sb, chapterDir, availableImagePaths, chapterIndexByPath, depth + 1);
            }

            return;
        }

        if (VoidHtmlTags.Contains(tag))
        {
            sb.Append('<').Append(tag).Append(" />");
            return;
        }

        sb.Append('<').Append(tag);
        if (tag == "td" || tag == "th")
        {
            AppendSafeIntAttr(el, "colspan", sb);
            AppendSafeIntAttr(el, "rowspan", sb);
        }

        sb.Append('>');
        foreach (var child in el.Nodes())
        {
            AppendSanitizedNode(child, sb, chapterDir, availableImagePaths, chapterIndexByPath, depth + 1);
        }

        sb.Append("</").Append(tag).Append('>');
    }

    private static void AppendSafeIntAttr(XElement el, string attrName, StringBuilder sb)
    {
        var raw = el.Attribute(attrName)?.Value;
        if (!string.IsNullOrWhiteSpace(raw) && int.TryParse(raw.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var val))
        {
            var clamped = Math.Clamp(val, 1, 20);
            sb.Append(' ').Append(attrName).Append("=\"").Append(clamped.ToString(CultureInfo.InvariantCulture)).Append('"');
        }
    }

    private static int? ResolveInternalChapterLink(
        string chapterDir,
        string? rawHref,
        IReadOnlyDictionary<string, int> chapterIndexByPath)
    {
        if (string.IsNullOrWhiteSpace(rawHref))
        {
            return null;
        }

        var trimmed = rawHref.Trim();
        if (trimmed.StartsWith("#", StringComparison.Ordinal)
            || trimmed.Contains("://", StringComparison.Ordinal)
            || trimmed.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("javascript:", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var hashIdx = trimmed.IndexOf('#', StringComparison.Ordinal);
        var pathPart = hashIdx >= 0 ? trimmed.Substring(0, hashIdx) : trimmed;
        var resolved = ResolveRelativeArchivePath(chapterDir, pathPart);
        if (!string.IsNullOrEmpty(resolved) && chapterIndexByPath.TryGetValue(resolved, out var idx))
        {
            return idx;
        }

        return null;
    }

    private static string ExtractSafePlainParagraphs(string rawHtml)
    {
        try
        {
            return ExtractSafePlainParagraphsCore(rawHtml);
        }
        catch (RegexMatchTimeoutException)
        {
            // Pathological markup: render nothing rather than risk leaking unstripped script/style text.
            return string.Empty;
        }
    }

    private static string ExtractSafePlainParagraphsCore(string rawHtml)
    {
        var stripped = StripScriptStyleFallbackRegex.Replace(rawHtml, " ");
        stripped = stripped.Replace("</p>", "\n\n", StringComparison.OrdinalIgnoreCase)
            .Replace("<br>", "\n", StringComparison.OrdinalIgnoreCase)
            .Replace("<br/>", "\n", StringComparison.OrdinalIgnoreCase)
            .Replace("<br />", "\n", StringComparison.OrdinalIgnoreCase)
            .Replace("</div>", "\n\n", StringComparison.OrdinalIgnoreCase);
        stripped = StripAllTagsFallbackRegex.Replace(stripped, " ");
        stripped = WebUtility.HtmlDecode(stripped);
        var paragraphs = stripped.Split(new[] { "\r\n\r\n", "\n\n" }, StringSplitOptions.RemoveEmptyEntries);
        var sb = new StringBuilder();
        foreach (var para in paragraphs)
        {
            var clean = CollapseWhitespace(para);
            if (clean.Length > 0)
            {
                sb.Append("<p>").Append(WebUtility.HtmlEncode(clean)).Append("</p>");
            }
        }

        return sb.ToString();
    }

    private static List<BookChapterEntry> ExtractEpubSpine(IReadOnlyDictionary<string, ZipArchiveEntry> entries)
    {
        var chapters = new List<BookChapterEntry>();
        if (!entries.TryGetValue("META-INF/container.xml", out var containerEntry))
        {
            return chapters;
        }

        string? opfPath = null;
        try
        {
            var containerDoc = LoadXmlFromEntry(containerEntry);
            opfPath = containerDoc.Descendants()
                .FirstOrDefault(e => string.Equals(e.Name.LocalName, "rootfile", StringComparison.OrdinalIgnoreCase))
                ?.Attribute("full-path")?.Value;
        }
        catch
        {
            return chapters;
        }

        var normOpfPath = NormalizeArchivePath(opfPath);
        if (string.IsNullOrEmpty(normOpfPath))
        {
            return chapters;
        }

        if (!entries.TryGetValue(normOpfPath, out var opfEntry))
        {
            return chapters;
        }

        var opfDir = GetArchiveDirectory(normOpfPath);
        XDocument opfDoc;
        try
        {
            opfDoc = LoadXmlFromEntry(opfEntry);
        }
        catch
        {
            return chapters;
        }

        var manifestById = new Dictionary<string, (string Path, string MediaType, string Properties)>(StringComparer.OrdinalIgnoreCase);
        string? navPath = null;
        string? ncxPath = null;

        foreach (var itemEl in opfDoc.Descendants().Where(e => string.Equals(e.Name.LocalName, "item", StringComparison.OrdinalIgnoreCase)))
        {
            var id = itemEl.Attribute("id")?.Value?.Trim();
            var href = itemEl.Attribute("href")?.Value;
            var mediaType = itemEl.Attribute("media-type")?.Value?.Trim() ?? string.Empty;
            var props = itemEl.Attribute("properties")?.Value?.Trim() ?? string.Empty;
            var resolved = ResolveRelativeArchivePath(opfDir, href);
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(resolved))
            {
                continue;
            }

            manifestById[id] = (resolved, mediaType, props);
            if (navPath == null && props.Split(' ', StringSplitOptions.RemoveEmptyEntries).Any(p => string.Equals(p, "nav", StringComparison.OrdinalIgnoreCase)))
            {
                navPath = resolved;
            }

            if (ncxPath == null && string.Equals(mediaType, "application/x-dtbncx+xml", StringComparison.OrdinalIgnoreCase))
            {
                ncxPath = resolved;
            }
        }

        var tocTitles = ParseEpubTocTitles(entries, navPath, ncxPath);

        var spineEl = opfDoc.Descendants().FirstOrDefault(e => string.Equals(e.Name.LocalName, "spine", StringComparison.OrdinalIgnoreCase));
        if (spineEl == null)
        {
            return chapters;
        }

        var seenPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var itemref in spineEl.Elements().Where(e => string.Equals(e.Name.LocalName, "itemref", StringComparison.OrdinalIgnoreCase)))
        {
            var idref = itemref.Attribute("idref")?.Value?.Trim();
            if (string.IsNullOrEmpty(idref) || !manifestById.TryGetValue(idref, out var item))
            {
                continue;
            }

            if (!entries.TryGetValue(item.Path, out var zipEntry) || !seenPaths.Add(item.Path))
            {
                continue;
            }

            var idx = chapters.Count;
            var title = tocTitles.TryGetValue(item.Path, out var t) && !string.IsNullOrWhiteSpace(t)
                ? t
                : $"Chapter {idx + 1}";
            var sizeBytes = Math.Clamp(zipEntry.Length, 0L, MaxChapterUncompressedBytes);
            chapters.Add(new BookChapterEntry(idx, title, item.Path, sizeBytes));
        }

        return chapters;
    }

    private static Dictionary<string, string> ParseEpubTocTitles(IReadOnlyDictionary<string, ZipArchiveEntry> entries, string? navPath, string? ncxPath)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!string.IsNullOrEmpty(navPath))
        {
            if (entries.TryGetValue(navPath, out var navEntry))
            {
                try
                {
                    var navDir = GetArchiveDirectory(navPath);
                    var doc = LoadXmlFromEntry(navEntry, stripDoctype: true);
                    foreach (var a in doc.Descendants().Where(e => string.Equals(e.Name.LocalName, "a", StringComparison.OrdinalIgnoreCase)))
                    {
                        var href = a.Attribute("href")?.Value;
                        var label = CollapseWhitespace(a.Value);
                        if (string.IsNullOrEmpty(href) || string.IsNullOrEmpty(label))
                        {
                            continue;
                        }

                        var hashIdx = href.IndexOf('#', StringComparison.Ordinal);
                        var pathOnly = hashIdx >= 0 ? href.Substring(0, hashIdx) : href;
                        var resolved = ResolveRelativeArchivePath(navDir, pathOnly);
                        if (!string.IsNullOrEmpty(resolved) && !map.ContainsKey(resolved))
                        {
                            map[resolved] = label.Length > 120 ? label.Substring(0, 120) : label;
                        }
                    }
                }
                catch
                {
                }
            }
        }

        if (map.Count == 0 && !string.IsNullOrEmpty(ncxPath))
        {
            if (entries.TryGetValue(ncxPath, out var ncxEntry))
            {
                try
                {
                    var ncxDir = GetArchiveDirectory(ncxPath);
                    var doc = LoadXmlFromEntry(ncxEntry, stripDoctype: true);
                    foreach (var np in doc.Descendants().Where(e => string.Equals(e.Name.LocalName, "navPoint", StringComparison.OrdinalIgnoreCase)))
                    {
                        var label = CollapseWhitespace(np.Descendants().FirstOrDefault(e => string.Equals(e.Name.LocalName, "text", StringComparison.OrdinalIgnoreCase))?.Value ?? string.Empty);
                        var src = np.Elements().FirstOrDefault(e => string.Equals(e.Name.LocalName, "content", StringComparison.OrdinalIgnoreCase))?.Attribute("src")?.Value;
                        if (string.IsNullOrEmpty(label) || string.IsNullOrEmpty(src))
                        {
                            continue;
                        }

                        var hashIdx = src.IndexOf('#', StringComparison.Ordinal);
                        var pathOnly = hashIdx >= 0 ? src.Substring(0, hashIdx) : src;
                        var resolved = ResolveRelativeArchivePath(ncxDir, pathOnly);
                        if (!string.IsNullOrEmpty(resolved) && !map.ContainsKey(resolved))
                        {
                            map[resolved] = label.Length > 120 ? label.Substring(0, 120) : label;
                        }
                    }
                }
                catch
                {
                }
            }
        }

        return map;
    }

    private static List<ZipArchiveEntry> EnumerateCbzImageEntries(ZipArchive archive)
    {
        var images = new List<ZipArchiveEntry>();
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name))
            {
                continue;
            }

            var norm = NormalizeArchivePath(entry.FullName);
            if (string.IsNullOrEmpty(norm)
                || norm.StartsWith("__MACOSX/", StringComparison.OrdinalIgnoreCase)
                || entry.Name.StartsWith("._", StringComparison.Ordinal)
                || !TryGetSafeImageMime(norm, out _))
            {
                continue;
            }

            images.Add(entry);
        }

        images.Sort((a, b) => CompareNatural(a.FullName, b.FullName));
        return images;
    }

    internal static int CompareNatural(string? left, string? right)
    {
        var a = left ?? string.Empty;
        var b = right ?? string.Empty;
        var aParts = NaturalTokenRegex.Matches(a);
        var bParts = NaturalTokenRegex.Matches(b);
        var minLen = Math.Min(aParts.Count, bParts.Count);
        for (var i = 0; i < minLen; i++)
        {
            var ap = aParts[i].Value;
            var bp = bParts[i].Value;
            if (char.IsDigit(ap[0]) && char.IsDigit(bp[0])
                && long.TryParse(ap, NumberStyles.Integer, CultureInfo.InvariantCulture, out var an)
                && long.TryParse(bp, NumberStyles.Integer, CultureInfo.InvariantCulture, out var bn))
            {
                var cmpNum = an.CompareTo(bn);
                if (cmpNum != 0)
                {
                    return cmpNum;
                }
            }

            var cmpStr = StringComparer.OrdinalIgnoreCase.Compare(ap, bp);
            if (cmpStr != 0)
            {
                return cmpStr;
            }
        }

        return aParts.Count.CompareTo(bParts.Count);
    }

    internal static string NormalizeArchivePath(string? rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath) || rawPath.IndexOf('\0') >= 0)
        {
            return string.Empty;
        }

        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(rawPath.Trim());
        }
        catch
        {
            decoded = rawPath.Trim();
        }

        if (decoded.IndexOf('\0') >= 0)
        {
            return string.Empty;
        }

        var parts = decoded.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        var stack = new List<string>(parts.Length);
        foreach (var part in parts)
        {
            if (part == ".")
            {
                continue;
            }

            if (part == "..")
            {
                if (stack.Count == 0)
                {
                    return string.Empty;
                }

                stack.RemoveAt(stack.Count - 1);
                continue;
            }

            stack.Add(part);
        }

        return string.Join("/", stack);
    }

    internal static string ResolveRelativeArchivePath(string baseDir, string? relativeHref)
    {
        if (string.IsNullOrWhiteSpace(relativeHref))
        {
            return string.Empty;
        }

        // Reject protocol-relative (//host) references and any URI scheme (a ':' before the first '/', per RFC 3986).
        var trimmed = relativeHref.Trim().Replace('\\', '/');
        var colon = trimmed.IndexOf(':', StringComparison.Ordinal);
        var slash = trimmed.IndexOf('/', StringComparison.Ordinal);
        if (trimmed.StartsWith("//", StringComparison.Ordinal) || (colon >= 0 && (slash < 0 || colon < slash)))
        {
            return string.Empty;
        }

        var combined = trimmed.StartsWith("/", StringComparison.Ordinal) || string.IsNullOrEmpty(baseDir)
            ? trimmed.TrimStart('/')
            : $"{baseDir}/{trimmed}";
        return NormalizeArchivePath(combined);
    }

    private static string GetArchiveDirectory(string normArchivePath)
    {
        var slash = normArchivePath.LastIndexOf('/');
        return slash > 0 ? normArchivePath.Substring(0, slash) : string.Empty;
    }

    private static bool TryGetSafeImageMime(string path, out string mime)
    {
        var ext = Path.GetExtension(path);
        if (!string.IsNullOrEmpty(ext) && SafeImageMimeByExt.TryGetValue(ext, out var found))
        {
            mime = found;
            return true;
        }

        mime = string.Empty;
        return false;
    }

    private static void PrecheckZipEntryCount(FileStream fs)
    {
        if (fs.Length < 22)
        {
            throw new InvalidOperationException("Archive is truncated or invalid.");
        }

        var tailLen = (int)Math.Min(fs.Length, 65_557L);
        var buf = new byte[tailLen];
        fs.Seek(fs.Length - tailLen, SeekOrigin.Begin);
        var readTotal = 0;
        while (readTotal < tailLen)
        {
            var n = fs.Read(buf, readTotal, tailLen - readTotal);
            if (n <= 0)
            {
                break;
            }

            readTotal += n;
        }

        var eocdPos = -1;
        for (var i = readTotal - 22; i >= 0; i--)
        {
            if (buf[i] == 0x50 && buf[i + 1] == 0x4B && buf[i + 2] == 0x05 && buf[i + 3] == 0x06)
            {
                var commentLen = buf[i + 20] | (buf[i + 21] << 8);
                if (i + 22 + commentLen == readTotal)
                {
                    eocdPos = i;
                    break;
                }
            }
        }

        if (eocdPos >= 0)
        {
            var totalEntries = buf[eocdPos + 10] | (buf[eocdPos + 11] << 8);
            if (totalEntries != 0xFFFF && totalEntries > MaxArchiveEntries)
            {
                throw new InvalidOperationException("Archive contains too many entries.");
            }

            if (totalEntries == 0xFFFF && eocdPos >= 20
                && buf[eocdPos - 20] == 0x50 && buf[eocdPos - 19] == 0x4B
                && buf[eocdPos - 18] == 0x06 && buf[eocdPos - 17] == 0x07)
            {
                var zip64Offset = BitConverter.ToInt64(buf, eocdPos - 12);
                if (zip64Offset >= 0 && zip64Offset + 56 <= fs.Length)
                {
                    var z64 = new byte[56];
                    fs.Seek(zip64Offset, SeekOrigin.Begin);
                    if (fs.Read(z64, 0, 56) == 56
                        && z64[0] == 0x50 && z64[1] == 0x4B && z64[2] == 0x06 && z64[3] == 0x06)
                    {
                        var z64Entries = BitConverter.ToUInt64(z64, 32);
                        if (z64Entries > (ulong)MaxArchiveEntries)
                        {
                            throw new InvalidOperationException("Archive contains too many entries.");
                        }
                    }
                }
            }
        }

        fs.Seek(0, SeekOrigin.Begin);
    }

    private static ZipArchive OpenBoundedZip(string filePath)
    {
        var fi = new FileInfo(filePath);
        if (!fi.Exists || fi.Length <= 0 || fi.Length > MaxArchiveBytes)
        {
            throw new InvalidOperationException("Archive exceeds safe reader limits.");
        }

        var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, bufferSize: 16_384, FileOptions.SequentialScan);
        ZipArchive archive;
        try
        {
            PrecheckZipEntryCount(fs);
            archive = new ZipArchive(fs, ZipArchiveMode.Read, leaveOpen: false);
        }
        catch
        {
            fs.Dispose();
            throw;
        }

        if (archive.Entries.Count > MaxArchiveEntries)
        {
            archive.Dispose();
            throw new InvalidOperationException("Archive contains too many entries.");
        }

        return archive;
    }

    // Indexes entries once by normalized path (case-insensitive, first entry wins) so lookups are O(1) per request.
    private static Dictionary<string, ZipArchiveEntry> IndexEntries(ZipArchive archive)
    {
        var map = new Dictionary<string, ZipArchiveEntry>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in archive.Entries)
        {
            var norm = NormalizeArchivePath(e.FullName);
            if (norm.Length > 0)
            {
                map.TryAdd(norm, e);
            }
        }

        return map;
    }

    private static byte[] ReadEntryBoundedBytes(ZipArchiveEntry entry, int maxBytes)
    {
        if (entry.Length > maxBytes)
        {
            throw new InvalidOperationException("Archive entry exceeds safe size limit.");
        }

        using var stream = entry.Open();
        using var ms = new MemoryStream(entry.Length > 0 && entry.Length < maxBytes ? (int)entry.Length : 4_096);
        var buf = new byte[16_384];
        var total = 0;
        int read;
        while ((read = stream.Read(buf, 0, buf.Length)) > 0)
        {
            total += read;
            if (total > maxBytes)
            {
                throw new InvalidOperationException("Archive entry exceeded safe uncompressed size limit.");
            }

            ms.Write(buf, 0, read);
        }

        return ms.ToArray();
    }

    private static string PrepareXhtmlForStrictXml(string raw)
    {
        var trimmed = raw.TrimStart('\uFEFF');
        var withoutDoctype = StripDoctypeRegex.Replace(trimmed, string.Empty).TrimStart();
        return HtmlNamedEntityRegex.Replace(withoutDoctype, m => ToXmlSafeEntity(m.Groups[1].Value));
    }

    // XML parsers only know amp/lt/gt/quot/apos: rewrite other HTML named entities as numeric references and escape unknown ones.
    internal static string ToXmlSafeEntity(string name)
    {
        var entity = "&" + name + ";";
        if (XmlPredefinedEntities.Contains(name))
        {
            return entity;
        }

        var decoded = WebUtility.HtmlDecode(entity);
        if (string.Equals(decoded, entity, StringComparison.Ordinal))
        {
            return "&amp;" + name + ";";
        }

        var sb = new StringBuilder(decoded.Length * 8);
        for (var i = 0; i < decoded.Length; i++)
        {
            var cp = char.ConvertToUtf32(decoded, i);
            if (cp > 0xFFFF)
            {
                i++;
            }

            sb.Append("&#x").Append(cp.ToString("X", CultureInfo.InvariantCulture)).Append(';');
        }

        return sb.ToString();
    }

    private static XDocument LoadXmlFromEntry(ZipArchiveEntry entry, bool stripDoctype = false)
    {
        var bytes = ReadEntryBoundedBytes(entry, MaxChapterUncompressedBytes);
        if (stripDoctype)
        {
            var prepared = PrepareXhtmlForStrictXml(Encoding.UTF8.GetString(bytes));
            using var sr = new StringReader(prepared);
            using var xrText = XmlReader.Create(sr, CreateSafeXmlReaderSettings());
            return XDocument.Load(xrText, LoadOptions.None);
        }

        using var ms = new MemoryStream(bytes, writable: false);
        using var xr = XmlReader.Create(ms, CreateSafeXmlReaderSettings());
        return XDocument.Load(xr, LoadOptions.None);
    }

    private static XmlReaderSettings CreateSafeXmlReaderSettings() =>
        new()
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersFromEntities = 1024,
            MaxCharactersInDocument = 4_000_000,
        };

    private static bool HasZipSignature(string filePath)
    {
        try
        {
            Span<byte> header = stackalloc byte[4];
            using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read);
            return fs.Read(header) == 4 && header[0] == 0x50 && header[1] == 0x4B && (header[2] == 0x03 || header[2] == 0x05) && (header[3] == 0x04 || header[3] == 0x06);
        }
        catch
        {
            return false;
        }
    }

    internal static bool HasPdfSignature(string filePath)
    {
        try
        {
            Span<byte> header = stackalloc byte[5];
            using var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read);
            return fs.Read(header) == 5
                && header[0] == 0x25
                && header[1] == 0x50
                && header[2] == 0x44
                && header[3] == 0x46
                && header[4] == 0x2D;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Verifies that a Jellyfin book item path exists, resolves cleanly (no broken or escaping symlinks/reparse points),
    /// and resides inside one of Jellyfin's registered library roots when roots are available.
    /// </summary>
    internal static bool IsBookPathSafeAndWithinLibraryRoots(string? filePath, IReadOnlyList<string>? allowedLibraryRoots)
    {
        if (string.IsNullOrWhiteSpace(filePath))
        {
            return false;
        }

        try
        {
            var fullPath = Path.GetFullPath(filePath);
            var fi = new FileInfo(fullPath);
            if (!fi.Exists)
            {
                return false;
            }

            var hasReparse = HasReparsePointInPath(fi);
            var resolvedPath = ResolveCanonicalFilePath(fi);
            if (string.IsNullOrEmpty(resolvedPath) || !File.Exists(resolvedPath))
            {
                return false;
            }

            if (allowedLibraryRoots == null || allowedLibraryRoots.Count == 0)
            {
                // Fail closed on symlinks/reparse points when library roots cannot be enumerated.
                return !hasReparse;
            }

            var pathComp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
            foreach (var rawRoot in allowedLibraryRoots)
            {
                if (string.IsNullOrWhiteSpace(rawRoot))
                {
                    continue;
                }

                string rootFull;
                string canonicalRoot;
                try
                {
                    rootFull = Path.GetFullPath(rawRoot);
                    var dirInfo = new DirectoryInfo(rootFull);
                    canonicalRoot = dirInfo.Exists
                        ? (ResolveCanonicalDirectoryPath(dirInfo) ?? rootFull)
                        : rootFull;
                }
                catch
                {
                    continue;
                }

                // Require BOTH the declared path and its canonical symlink target to remain inside the SAME library root
                // (prevents a symlink inside Allowed Library A from escaping into Restricted Library B).
                var declaredInThisRoot = IsPathInsideDirectory(fullPath, rootFull, pathComp)
                    || IsPathInsideDirectory(fullPath, canonicalRoot, pathComp);
                var resolvedInThisRoot = IsPathInsideDirectory(resolvedPath, canonicalRoot, pathComp)
                    || IsPathInsideDirectory(resolvedPath, rootFull, pathComp);
                if (declaredInThisRoot && resolvedInThisRoot)
                {
                    return true;
                }
            }

            return false;
        }
        catch
        {
            return false;
        }
    }

    private static bool HasReparsePointInPath(FileInfo fi)
    {
        if ((fi.Attributes & FileAttributes.ReparsePoint) != 0)
        {
            return true;
        }

        var dir = fi.Directory;
        var depth = 0;
        while (dir != null && depth++ < 64)
        {
            if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint) != 0)
            {
                return true;
            }

            dir = dir.Parent;
        }

        return false;
    }

    private static string? ResolveCanonicalFilePath(FileInfo fi)
    {
        try
        {
            var fileTarget = fi.ResolveLinkTarget(returnFinalTarget: true);
            var currentPath = fileTarget != null ? Path.GetFullPath(fileTarget.FullName) : fi.FullName;
            var currentFile = new FileInfo(currentPath);
            var canonicalDir = currentFile.Directory != null ? ResolveCanonicalDirectoryPath(currentFile.Directory) : null;
            if (string.IsNullOrEmpty(canonicalDir))
            {
                return null;
            }

            return Path.GetFullPath(Path.Combine(canonicalDir, currentFile.Name));
        }
        catch
        {
            return null;
        }
    }

    private static string? ResolveCanonicalDirectoryPath(DirectoryInfo dir)
    {
        try
        {
            var current = Path.GetFullPath(dir.FullName);
            for (var pass = 0; pass < 8; pass++)
            {
                var info = new DirectoryInfo(current);
                var tailSegments = new Stack<string>();
                var cursor = info;
                var resolvedAny = false;
                var depth = 0;
                while (cursor != null && depth++ < 64)
                {
                    if (cursor.Exists && (cursor.Attributes & FileAttributes.ReparsePoint) != 0)
                    {
                        var dirTarget = cursor.ResolveLinkTarget(returnFinalTarget: true);
                        if (dirTarget == null)
                        {
                            return null;
                        }

                        var rebuilt = Path.GetFullPath(dirTarget.FullName);
                        while (tailSegments.Count > 0)
                        {
                            rebuilt = Path.Combine(rebuilt, tailSegments.Pop());
                        }

                        var next = Path.GetFullPath(rebuilt);
                        if (string.Equals(next, current, StringComparison.Ordinal))
                        {
                            return current;
                        }

                        current = next;
                        resolvedAny = true;
                        break;
                    }

                    if (cursor.Parent == null)
                    {
                        break;
                    }

                    tailSegments.Push(cursor.Name);
                    cursor = cursor.Parent;
                }

                if (!resolvedAny)
                {
                    return current;
                }
            }

            // Fail closed if chained symlinks do not settle within 8 resolution passes.
            return null;
        }
        catch
        {
            return null;
        }
    }

    private static bool IsPathInsideDirectory(string candidatePath, string rootPath, StringComparison comparison)
    {
        var cleanRoot = rootPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (cleanRoot.Length == 0)
        {
            return false;
        }

        var prefix = cleanRoot + Path.DirectorySeparatorChar;
        return candidatePath.StartsWith(prefix, comparison);
    }

    private static string CollapseWhitespace(string value) =>
        string.IsNullOrWhiteSpace(value) ? string.Empty : CollapseWhitespaceRegex.Replace(value.Trim(), " ");
}
