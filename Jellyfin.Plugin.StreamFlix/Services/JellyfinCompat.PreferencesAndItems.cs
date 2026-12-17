using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Serialization;
using System.Threading;
using Jellyfin.Data.Enums;
using MediaBrowser.Common.Extensions;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;

#if JF1011 || JF12
using Jellyfin.Data;
using JUser = Jellyfin.Database.Implementations.Entities.User;
using JPrefKind = Jellyfin.Database.Implementations.Enums.PreferenceKind;
using JSortBy = Jellyfin.Data.Enums.ItemSortBy;
using JSortOrder = Jellyfin.Database.Implementations.Enums.SortOrder;
#else
using JUser = Jellyfin.Data.Entities.User;
using JPrefKind = Jellyfin.Data.Enums.PreferenceKind;
using JSortBy = Jellyfin.Data.Enums.ItemSortBy;
using JSortOrder = Jellyfin.Data.Enums.SortOrder;
#endif

namespace Jellyfin.Plugin.StreamFlix.Services;

public static partial class JellyfinCompat
{
    internal sealed record UserHomePreferencesSnapshot(
        bool HasCustomHomeSections,
        IReadOnlyList<string> HomeSections,
        IReadOnlyList<string> OrderedViews,
        IReadOnlyList<string> LatestItemsExcludes,
        IReadOnlyList<string> MyMediaExcludes,
        bool HidePlayedInLatest);

    internal static List<T> SortItemsByOrderedViews<T>(
        IEnumerable<T> items,
        IReadOnlyList<string>? orderedViewIds,
        Func<T, Guid> getId,
        Func<T, string?> getSortName)
    {
        var list = items?.ToList() ?? new List<T>();
        if (list.Count <= 1)
        {
            return list;
        }

        var rankByGuid = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (orderedViewIds != null)
        {
            var rank = 0;
            foreach (var raw in orderedViewIds)
            {
                if (string.IsNullOrWhiteSpace(raw))
                {
                    continue;
                }

                var norm = raw.Replace("-", string.Empty, StringComparison.Ordinal).Trim().ToLowerInvariant();
                if (norm.Length > 0 && !rankByGuid.ContainsKey(norm))
                {
                    rankByGuid[norm] = rank++;
                }
            }
        }

        if (rankByGuid.Count == 0)
        {
            return list
                .OrderBy(item => getSortName(item) ?? string.Empty, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        return list
            .OrderBy(item =>
            {
                var id = getId(item);
                return id != Guid.Empty && rankByGuid.TryGetValue(NormalizeGuid(id), out var idx)
                    ? idx
                    : int.MaxValue;
            })
            .ThenBy(item => getSortName(item) ?? string.Empty, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    internal static (bool HasCustomSections, List<string> Sections) ParseHomeSectionsFromCustomPrefs(
        IReadOnlyDictionary<string, string?>? customPrefs)
    {
        if (customPrefs == null || customPrefs.Count == 0)
        {
            return (false, new List<string>());
        }

        var ciPrefs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in customPrefs)
        {
            if (!string.IsNullOrWhiteSpace(kv.Key) && kv.Value != null)
            {
                ciPrefs[kv.Key.Trim()] = kv.Value.Trim();
            }
        }

        var hasAnyHomeSectionKey = false;
        for (var i = 0; i < DefaultJellyfinHomeSlots.Length; i++)
        {
            if (ciPrefs.TryGetValue("homesection" + i.ToString(CultureInfo.InvariantCulture), out var v) && v.Length > 0)
            {
                hasAnyHomeSectionKey = true;
                break;
            }
        }

        if (!hasAnyHomeSectionKey)
        {
            return (false, new List<string>());
        }

        var sections = new List<string>(DefaultJellyfinHomeSlots.Length);
        for (var i = 0; i < DefaultJellyfinHomeSlots.Length; i++)
        {
            var key = "homesection" + i.ToString(CultureInfo.InvariantCulture);
            var rawVal = ciPrefs.TryGetValue(key, out var found) && found.Length > 0
                ? found.ToLowerInvariant()
                : DefaultJellyfinHomeSlots[i];
            var normalized = rawVal switch
            {
                "librarybuttons" or "smalllibrarytiles" => "smalllibrarytiles",
                "resume" => "resume",
                "nextup" => "nextup",
                "latestmedia" => "latestmedia",
                "livetv" => "livetv",
                "resumeaudio" => "resumeaudio",
                "resumebook" => "resumebook",
                "activerecordings" => "activerecordings",
                "none" => "none",
                _ => "none",
            };
            sections.Add(normalized);
        }

        return (true, sections);
    }

    internal static UserHomePreferencesSnapshot ExtractUserHomePreferences(
        JUser? user,
        IDisplayPreferencesManager? displayPreferencesManager = null)
    {
        if (user == null)
        {
            return new UserHomePreferencesSnapshot(
                false,
                Array.Empty<string>(),
                Array.Empty<string>(),
                Array.Empty<string>(),
                Array.Empty<string>(),
                false);
        }

        var orderedViews = GetUserPreferenceGuidStrings(user, JPrefKind.OrderedViews, "OrderedViews");
        var latestExcludes = GetUserPreferenceGuidStrings(user, JPrefKind.LatestItemExcludes, "LatestItemExcludes");
        var myMediaExcludes = GetUserPreferenceGuidStrings(user, JPrefKind.MyMediaExcludes, "MyMediaExcludes");
        var hidePlayedInLatest = false;
        try
        {
            hidePlayedInLatest = user.HidePlayedInLatest;
        }
        catch
        {
        }

        var hasCustomSections = false;
        var homeSections = new List<string>();
        if (displayPreferencesManager != null && user.Id != Guid.Empty)
        {
            try
            {
                var rawPrefs = displayPreferencesManager.ListCustomItemDisplayPreferences(
                    user.Id,
                    "usersettings".GetMD5(),
                    "emby");
                if (rawPrefs != null && rawPrefs.Count > 0)
                {
                    var copy = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
                    foreach (var kv in rawPrefs)
                    {
                        copy[kv.Key] = kv.Value;
                    }

                    (hasCustomSections, homeSections) = ParseHomeSectionsFromCustomPrefs(copy);
                }
            }
            catch
            {
            }
        }

        return new UserHomePreferencesSnapshot(
            hasCustomSections,
            homeSections,
            orderedViews,
            latestExcludes,
            myMediaExcludes,
            hidePlayedInLatest);
    }

    private static List<string> GetUserPreferenceGuidStrings(JUser user, JPrefKind kind, string kindNameFallback)
    {
        var list = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var guids = user.GetPreferenceValues<Guid>(kind);
            if (guids != null)
            {
                foreach (var g in guids)
                {
                    if (g != Guid.Empty)
                    {
                        var norm = NormalizeGuid(g);
                        if (seen.Add(norm))
                        {
                            list.Add(norm);
                        }
                    }
                }

                if (list.Count > 0)
                {
                    return list;
                }
            }
        }
        catch
        {
        }

        try
        {
            var prefsProp = user.GetType().GetProperty("Preferences");
            if (prefsProp?.GetValue(user) is IEnumerable prefs)
            {
                foreach (var pref in prefs)
                {
                    if (pref == null)
                    {
                        continue;
                    }

                    var pKind = pref.GetType().GetProperty("Kind")?.GetValue(pref)?.ToString();
                    if (!string.Equals(pKind, kindNameFallback, StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var rawVal = pref.GetType().GetProperty("Value")?.GetValue(pref) as string;
                    if (string.IsNullOrWhiteSpace(rawVal))
                    {
                        continue;
                    }

                    foreach (var token in rawVal.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                    {
                        if (Guid.TryParse(token, out var parsed) && parsed != Guid.Empty)
                        {
                            var norm = NormalizeGuid(parsed);
                            if (seen.Add(norm))
                            {
                                list.Add(norm);
                            }
                        }
                    }
                }
            }
        }
        catch
        {
        }

        return list;
    }

    private static List<CollectionFolder> ResolveAccessibleLibraryFolders(
        ILibraryManager libraryManager,
        JUser user,
        HashSet<string> profileAllowedSet,
        IReadOnlyList<string>? orderedViewIds = null)
    {
        var candidates = new List<CollectionFolder>();
        try
        {
            var root = libraryManager.GetUserRootFolder();
            IEnumerable<BaseItem> children = root != null
                ? root.GetChildren(user, true)
                : Array.Empty<BaseItem>();

            foreach (var child in children)
            {
                if (child is not CollectionFolder cf || cf.Id == Guid.Empty)
                {
                    continue;
                }

                if (profileAllowedSet.Count > 0 && !profileAllowedSet.Contains(NormalizeGuid(cf.Id)))
                {
                    continue;
                }

                candidates.Add(cf);
            }
        }
        catch
        {
        }

        var effectiveOrder = orderedViewIds ?? GetUserPreferenceGuidStrings(user, JPrefKind.OrderedViews, "OrderedViews");
        return SortItemsByOrderedViews(
            candidates,
            effectiveOrder,
            cf => cf.Id,
            cf => cf.SortName ?? cf.Name);
    }

    private static List<BaseItem> ComputeNextUpEpisodes(
        ILibraryManager libraryManager,
        IUserDataManager userDataManager,
        JUser user,
        Guid[]? ancestorScope)
    {
        var results = new List<BaseItem>(12);
        try
        {
            var playedQuery = CreateScopedQuery(user, new[] { BaseItemKind.Episode }, ancestorScope);
            playedQuery.IsPlayed = true;
            playedQuery.Limit = 36;
            playedQuery.OrderBy = new[] { (JSortBy.DatePlayed, JSortOrder.Descending) };
            var recentPlayed = SafeGetItems(libraryManager, playedQuery);

            var seenSeries = new HashSet<Guid>();
            foreach (var epItem in recentPlayed)
            {
                if (epItem is not Episode playedEp || playedEp.SeriesId == Guid.Empty || !seenSeries.Add(playedEp.SeriesId))
                {
                    continue;
                }

                var nextQuery = new InternalItemsQuery(user)
                {
                    Recursive = true,
                    AncestorIds = new[] { playedEp.SeriesId },
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    IsPlayed = false,
                    Limit = 1,
                    OrderBy = new[]
                    {
                        (JSortBy.ParentIndexNumber, JSortOrder.Ascending),
                        (JSortBy.IndexNumber, JSortOrder.Ascending),
                    },
                };
                var nextCand = SafeGetItems(libraryManager, nextQuery).FirstOrDefault();
                if (nextCand != null)
                {
                    var ud = userDataManager.GetUserData(user, nextCand);
                    if (ud == null || ud.PlaybackPositionTicks <= 0)
                    {
                        results.Add(nextCand);
                        if (results.Count >= 12)
                        {
                            break;
                        }
                    }
                }
            }
        }
        catch
        {
        }

        return results;
    }

    private static object MapItemSummaryDto(
        BaseItem item,
        JUser user,
        IUserDataManager userDataManager,
        ILibraryManager libraryManager,
        string serverId)
    {
        var typeName = item switch
        {
            Movie => "Movie",
            Series => "Series",
            Episode => "Episode",
            BoxSet => "BoxSet",
            _ => item.GetType().Name,
        };

        var imageTags = new Dictionary<string, string>(StringComparer.Ordinal);
        if (HasPrimaryImage(item))
        {
            imageTags["Primary"] = ComputeImageTag(item, "Primary");
        }

        if (item.HasImage(ImageType.Logo, 0))
        {
            imageTags["Logo"] = ComputeImageTag(item, "Logo");
        }

        if (item.HasImage(ImageType.Thumb, 0))
        {
            imageTags["Thumb"] = ComputeImageTag(item, "Thumb");
        }

        var backdropTags = GetBackdropTags(item);

        string? parentBackdropItemId = null;
        var parentBackdropTags = Array.Empty<string>();
        string? seriesId = null;
        string? seriesName = null;
        string? seriesPrimaryTag = null;
        int? childCount = null;
        string? seriesStatus = null;

        if (item is Episode ep)
        {
            if (ep.SeriesId != Guid.Empty)
            {
                seriesId = ep.SeriesId.ToString("N");
                seriesName = ep.SeriesName;
                var parentSeries = libraryManager.GetItemById(ep.SeriesId);
                if (parentSeries != null)
                {
                    if (HasPrimaryImage(parentSeries))
                    {
                        seriesPrimaryTag = ComputeImageTag(parentSeries, "Primary");
                    }

                    if (backdropTags.Count == 0 && HasBackdropImage(parentSeries))
                    {
                        parentBackdropItemId = parentSeries.Id.ToString("N");
                        parentBackdropTags = GetBackdropTags(parentSeries).ToArray();
                    }
                }
            }
        }
        else if (item is Series ser)
        {
            seriesStatus = ser.Status?.ToString();
        }
        else if (string.Equals(typeName, "Book", StringComparison.Ordinal))
        {
            seriesName = GetBookSeriesNameCompat(item);
        }

        var ud = userDataManager.GetUserData(user, item);
        var posTicks = ud?.PlaybackPositionTicks ?? 0L;
        var runTicks = item.RunTimeTicks ?? 0L;
        double? playedPct = posTicks > 0 && runTicks > 0
            ? Math.Clamp((double)posTicks / runTicks * 100.0, 1.0, 100.0)
            : null;

        var remoteTrailers = (item.RemoteTrailers ?? Array.Empty<MediaUrl>())
            .Where(rt => !string.IsNullOrWhiteSpace(rt?.Url))
            .Select(rt => new { Url = rt.Url!, Name = rt.Name ?? string.Empty })
            .ToArray();

        string? containerFormat = string.Equals(typeName, "Book", StringComparison.Ordinal)
            ? ResolveSafeBookContainer(item.Container, item.Path)
            : null;
        var bookStudios = string.Equals(typeName, "Book", StringComparison.Ordinal) && item.Studios is { Length: > 0 }
            ? item.Studios
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Take(4)
                .Select(s => new { Name = s.Trim() })
                .ToArray()
            : null;

        return new
        {
            Id = item.Id.ToString("N"),
            ServerId = serverId,
            Name = item.Name ?? string.Empty,
            Type = typeName,
            Container = containerFormat,
            Studios = bookStudios,
            Overview = item.Overview,
            ProductionYear = item.ProductionYear,
            PremiereDate = item.PremiereDate?.ToString("O"),
            DateCreated = item.DateCreated.ToString("O"),
            OfficialRating = item.OfficialRating,
            CommunityRating = item.CommunityRating,
            CriticRating = item.CriticRating,
            RunTimeTicks = item.RunTimeTicks,
            Genres = item.Genres ?? Array.Empty<string>(),
            Taglines = item.Tagline is { Length: > 0 } tl ? new[] { tl } : Array.Empty<string>(),
            RemoteTrailers = remoteTrailers,
            Status = seriesStatus,
            ChildCount = childCount,
            SeriesId = seriesId,
            SeriesName = seriesName,
            SeriesPrimaryImageTag = seriesPrimaryTag,
            ParentIndexNumber = item.ParentIndexNumber,
            IndexNumber = item.IndexNumber,
            ImageTags = imageTags,
            BackdropImageTags = backdropTags,
            ParentBackdropItemId = parentBackdropItemId,
            ParentBackdropImageTags = parentBackdropTags,
            UserData = new
            {
                PlaybackPositionTicks = posTicks,
                PlayCount = ud?.PlayCount ?? 0,
                IsFavorite = ud?.IsFavorite ?? false,
                Played = ud?.Played ?? false,
                PlayedPercentage = playedPct,
            },
        };
    }

    internal static string? ResolveSafeBookContainer(string? container, string? path)
    {
        var rawExt = !string.IsNullOrWhiteSpace(container)
            ? container
            : (string.IsNullOrWhiteSpace(path) ? null : System.IO.Path.GetExtension(path));
        if (string.IsNullOrWhiteSpace(rawExt))
        {
            return null;
        }

        var cleanExt = rawExt.Split(',')[0].Trim().TrimStart('.').ToLowerInvariant();
        if (cleanExt.Length is <= 0 or > 10)
        {
            return null;
        }

        foreach (var ch in cleanExt)
        {
            if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')))
            {
                return null;
            }
        }

        return cleanExt;
    }

    private static string? GetBookSeriesNameCompat(BaseItem item)
    {
        try
        {
            var prop = item.GetType().GetProperty("SeriesName", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
            var val = prop?.GetValue(item) as string;
            return string.IsNullOrWhiteSpace(val) ? null : val.Trim();
        }
        catch
        {
            return null;
        }
    }

    private static List<string> GetBackdropTags(BaseItem item)
    {
        var tags = new List<string>();
        try
        {
            var idx = 0;
            foreach (var img in item.GetImages(ImageType.Backdrop))
            {
                if (img != null && !string.IsNullOrWhiteSpace(img.Path))
                {
                    tags.Add(ComputePathTag(img.Path, idx));
                    idx++;
                }
            }
        }
        catch
        {
            if (item.HasImage(ImageType.Backdrop, 0))
            {
                tags.Add(ComputeImageTag(item, "Backdrop"));
            }
        }

        return tags;
    }

    private static bool HasBackdropImage(BaseItem item)
    {
        return item.HasImage(ImageType.Backdrop, 0);
    }

    private static bool HasPrimaryImage(BaseItem item)
    {
        return !string.IsNullOrWhiteSpace(item.PrimaryImagePath) || item.HasImage(ImageType.Primary, 0);
    }

    private static string ComputeImageTag(BaseItem item, string kind)
    {
        var ticks = item.DateModified.Ticks;
        var hash = unchecked((uint)(ticks ^ (ticks >> 32) ^ kind.GetHashCode(StringComparison.Ordinal)));
        return hash.ToString("x8", CultureInfo.InvariantCulture);
    }

    private static string ComputePathTag(string path, int idx)
    {
        var hash = unchecked((uint)(path.GetHashCode(StringComparison.OrdinalIgnoreCase) ^ (idx * 397)));
        return hash.ToString("x8", CultureInfo.InvariantCulture);
    }

    private static HashSet<string> BuildNormalizedIdSet(IReadOnlyList<string>? ids)
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (ids == null)
        {
            return set;
        }

        foreach (var id in ids)
        {
            if (!string.IsNullOrWhiteSpace(id) && !string.Equals(id.Trim(), "__NONE__", StringComparison.OrdinalIgnoreCase))
            {
                var norm = id.Replace("-", string.Empty, StringComparison.Ordinal).Trim().ToLowerInvariant();
                if (norm.Length > 0)
                {
                    set.Add(norm);
                }
            }
        }

        return set;
    }

    private static string NormalizeGuid(Guid g) => g.ToString("N").ToLowerInvariant();

    // Zero accessible folders never falls back to an unscoped query unless the user is an unrestricted administrator.
    private static bool FailsClosedForZeroFolders(JUser user, HashSet<string> profileAllowedSet, int accessibleFolderCount) =>
        accessibleFolderCount == 0 && (profileAllowedSet.Count > 0 || !StreamFlixStartupTask.IsUserAdminCompat(user));

    // Episodes also inherit the parent series rating (episode metadata often omits OfficialRating).
    internal static bool IsKidsSafeItem(BaseItem item)
    {
        if (!IsKidsSafeOfficialRating(item.OfficialRating))
        {
            return false;
        }

        try
        {
            return item is not Episode ep || IsKidsSafeOfficialRating(ep.Series?.OfficialRating);
        }
        catch
        {
            return false;
        }
    }
}
