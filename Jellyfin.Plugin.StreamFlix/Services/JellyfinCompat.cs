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
using MediaBrowser.Controller.Entities.Audio;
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

/// <summary>
/// Compile-time strongly-typed adapter across Jellyfin 10.9/10.10 (<c>JF109</c>), 10.11 (<c>JF1011</c>),
/// and 12.x (<c>JF12</c>) so SDK changes surface at build time rather than silently failing via reflection.
/// </summary>
public static class JellyfinCompat
{
    public sealed class ShowcaseItemDto
    {
        [JsonPropertyName("id")]
        public string Id { get; init; } = string.Empty;

        [JsonPropertyName("name")]
        public string Name { get; init; } = string.Empty;

        [JsonPropertyName("type")]
        public string Type { get; init; } = "Movie";

        [JsonPropertyName("hasBackdrop")]
        public bool HasBackdrop { get; init; }

        [JsonPropertyName("hasPrimary")]
        public bool HasPrimary { get; init; }
    }

    internal static List<ShowcaseItemDto> BuildShowcaseItemDtos(
        IEnumerable<BaseItem?> items,
        int maxItems = 36,
        bool enforceKidsSafeRatings = false)
    {
        var cap = Math.Clamp(maxItems, 1, 72);
        var withBackdrop = new List<ShowcaseItemDto>(cap);
        var withoutBackdrop = new List<ShowcaseItemDto>(cap);
        var seen = new HashSet<Guid>();

        foreach (var item in items)
        {
            if (item == null || item.Id == Guid.Empty || !seen.Add(item.Id))
            {
                continue;
            }

            if (enforceKidsSafeRatings && !IsKidsSafeOfficialRating(item.OfficialRating))
            {
                continue;
            }

            var hasBackdrop = HasBackdropImage(item);
            var hasPrimary = HasPrimaryImage(item);
            if (!hasBackdrop && !hasPrimary)
            {
                continue;
            }

            var dto = new ShowcaseItemDto
            {
                Id = item.Id.ToString("N"),
                Name = item.Name ?? string.Empty,
                Type = item is Series ? "Series" : "Movie",
                HasBackdrop = hasBackdrop,
                HasPrimary = hasPrimary,
            };

            if (hasBackdrop)
            {
                withBackdrop.Add(dto);
                if (withBackdrop.Count >= cap)
                {
                    break;
                }
            }
            else if (withoutBackdrop.Count < cap)
            {
                withoutBackdrop.Add(dto);
            }
        }

        if (withBackdrop.Count < cap && withoutBackdrop.Count > 0)
        {
            foreach (var fallback in withoutBackdrop)
            {
                withBackdrop.Add(fallback);
                if (withBackdrop.Count >= cap)
                {
                    break;
                }
            }
        }

        return withBackdrop;
    }

    public static List<ShowcaseItemDto> GetShowcaseItems(ILibraryManager libraryManager)
    {
        try
        {
            var query = new InternalItemsQuery
            {
                Recursive = true,
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                Limit = 72,
                OrderBy = new[]
                {
                    (JSortBy.DateCreated, JSortOrder.Descending),
                    (JSortBy.SortName, JSortOrder.Ascending),
                },
            };

            var items = libraryManager.GetItemList(query);
            return BuildShowcaseItemDtos(items, maxItems: 36, enforceKidsSafeRatings: false);
        }
        catch
        {
            return new List<ShowcaseItemDto>();
        }
    }

    public static (string ScopeSignature, List<Guid> FolderIds) ComputeUserShowcaseScope(
        ILibraryManager libraryManager,
        JUser? user,
        IReadOnlyList<string>? profileAllowedLibIds,
        bool enforceKidsSafeRatings = false)
    {
        if (user == null || user.Id == Guid.Empty)
        {
            return (string.Empty, new List<Guid>());
        }

        var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
        var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
        var folderIds = accessibleFolders
            .Select(f => f.Id)
            .Where(id => id != Guid.Empty)
            .Distinct()
            .OrderBy(id => id)
            .ToList();

        var folderSig = string.Join(",", folderIds.Select(NormalizeGuid));
        var sig = $"{NormalizeGuid(user.Id)}|{folderSig}|{(enforceKidsSafeRatings ? "1" : "0")}|{BuildParentalControlSignature(user)}";
        return (sig, folderIds);
    }

    // Every parental-control input that can change item visibility, resolved by name so it works across all supported ABIs.
    internal static string BuildParentalControlSignature(JUser user)
    {
        string Safe(Func<object?> read)
        {
            try
            {
                return Convert.ToString(read(), CultureInfo.InvariantCulture) ?? string.Empty;
            }
            catch
            {
                return string.Empty;
            }
        }

        var parts = new List<string>
        {
            Safe(() => StreamFlixStartupTask.TryGetMaxParentalAge(user)),
            Safe(() => user.GetType().GetProperty("MaxParentalRatingSubScore")?.GetValue(user)),
        };

        foreach (var kindName in new[] { "BlockedTags", "AllowedTags", "BlockUnratedItems" })
        {
            parts.Add(Safe(() => Enum.TryParse<JPrefKind>(kindName, out var kind)
                ? string.Join(",", (user.GetPreferenceValues<string>(kind) ?? Array.Empty<string>()).OrderBy(t => t, StringComparer.OrdinalIgnoreCase))
                : null));
        }

        return string.Join("|", parts);
    }

    public static List<ShowcaseItemDto> GetShowcaseItemsForUser(
        ILibraryManager libraryManager,
        JUser? user,
        IReadOnlyList<string>? profileAllowedLibIds,
        bool enforceKidsSafeRatings = false,
        IReadOnlyList<Guid>? preResolvedFolderIds = null,
        int maxItems = 36)
    {
        if (user == null || user.Id == Guid.Empty)
        {
            return new List<ShowcaseItemDto>();
        }

        try
        {
            var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
            Guid[] ancestorScope;
            if (preResolvedFolderIds != null)
            {
                ancestorScope = preResolvedFolderIds.Where(id => id != Guid.Empty).Distinct().ToArray();
            }
            else
            {
                var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
                ancestorScope = accessibleFolders.Select(f => f.Id).Where(id => id != Guid.Empty).Distinct().ToArray();
            }

            // Fail closed: if the user has zero accessible media folders, never fall back to an unscoped server-wide query.
            if (ancestorScope.Length == 0)
            {
                return new List<ShowcaseItemDto>();
            }

            var accessibleFolderSet = new HashSet<string>(ancestorScope.Select(NormalizeGuid), StringComparer.OrdinalIgnoreCase);
            var query = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Series }, ancestorScope);
            query.Limit = enforceKidsSafeRatings ? 144 : 72;
            query.OrderBy = new[]
            {
                (JSortBy.DateCreated, JSortOrder.Descending),
                (JSortBy.SortName, JSortOrder.Ascending),
            };

            var rawItems = SafeGetItems(libraryManager, query);
            var verified = new List<BaseItem>(rawItems.Count);
            foreach (var item in rawItems)
            {
                if (item == null || item.Id == Guid.Empty)
                {
                    continue;
                }

                if (!item.IsVisible(user))
                {
                    continue;
                }

                if (!IsItemInAnyFolderSet(libraryManager, item, accessibleFolderSet))
                {
                    continue;
                }

                verified.Add(item);
            }

            return BuildShowcaseItemDtos(verified, maxItems, enforceKidsSafeRatings);
        }
        catch
        {
            return new List<ShowcaseItemDto>();
        }
    }

    public static Dictionary<string, double> FilterPopularScoresForUser(
        ILibraryManager libraryManager,
        JUser? user,
        IReadOnlyList<string>? profileAllowedLibIds,
        IReadOnlyDictionary<string, double>? popularScores,
        bool enforceKidsSafeRatings = false)
    {
        var filtered = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        if (user == null || user.Id == Guid.Empty || popularScores == null || popularScores.Count == 0)
        {
            return filtered;
        }

        try
        {
            var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
            var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
            if (accessibleFolders.Count == 0)
            {
                return filtered;
            }

            var ancestorScope = accessibleFolders.Select(f => f.Id).Where(id => id != Guid.Empty).Distinct().ToArray();
            if (ancestorScope.Length == 0)
            {
                return filtered;
            }

            var accessibleFolderSet = new HashSet<string>(ancestorScope.Select(NormalizeGuid), StringComparer.OrdinalIgnoreCase);
            var scoreByGuid = new Dictionary<Guid, (string Key, double Score)>();
            foreach (var kvp in popularScores)
            {
                if (Guid.TryParse(kvp.Key, out var gid) && gid != Guid.Empty && !scoreByGuid.ContainsKey(gid))
                {
                    scoreByGuid[gid] = (kvp.Key, kvp.Value);
                }
            }

            if (scoreByGuid.Count == 0)
            {
                return filtered;
            }

            var query = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Series }, ancestorScope);
            query.ItemIds = scoreByGuid.Keys.ToArray();
            var visibleItems = SafeGetItems(libraryManager, query);
            foreach (var item in visibleItems)
            {
                if (item == null || item.Id == Guid.Empty || !scoreByGuid.TryGetValue(item.Id, out var entry))
                {
                    continue;
                }

                if (!item.IsVisible(user))
                {
                    continue;
                }

                if (enforceKidsSafeRatings && !IsKidsSafeOfficialRating(item.OfficialRating))
                {
                    continue;
                }

                if (!IsItemInAnyFolderSet(libraryManager, item, accessibleFolderSet))
                {
                    continue;
                }

                filtered[entry.Key] = entry.Score;
            }
        }
        catch
        {
        }

        return filtered;
    }

    // Fail closed: items with no resolvable collection folder (null, empty, or lookup failure) are never treated as in scope.
    internal static bool IsItemInAnyFolderSet(
        ILibraryManager libraryManager,
        BaseItem item,
        HashSet<string> allowedFolderSet)
    {
        if (allowedFolderSet.Count == 0)
        {
            return false;
        }

        try
        {
            var folders = libraryManager.GetCollectionFolders(item);
            return folders != null
                && folders.Any(f => f != null && f.Id != Guid.Empty && allowedFolderSet.Contains(NormalizeGuid(f.Id)));
        }
        catch
        {
            return false;
        }
    }

    public static List<object> GetServerMediaLibraries(ILibraryManager libraryManager)
    {
        var list = new List<object>();
        try
        {
            var root = libraryManager.GetUserRootFolder();
            if (root?.Children != null)
            {
                foreach (var child in root.Children.OrderBy(c => c.SortName ?? c.Name, StringComparer.OrdinalIgnoreCase))
                {
                    if (child is not CollectionFolder cf || cf.Id == Guid.Empty)
                    {
                        continue;
                    }

                    var rawType = (cf.CollectionType?.ToString() ?? string.Empty).ToLowerInvariant();
                    if (rawType is "music" or "books" or "audiobooks" or "photos" or "playlists" or "livetv")
                    {
                        continue;
                    }

                    list.Add(new
                    {
                        id = cf.Id.ToString("N"),
                        name = cf.Name ?? "Library",
                        collectionType = rawType,
                    });
                }
            }
        }
        catch
        {
        }

        return list;
    }

    private static readonly string[] DefaultJellyfinHomeSlots =
    {
        "smalllibrarytiles",
        "resume",
        "resumeaudio",
        "resumebook",
        "livetv",
        "nextup",
        "latestmedia",
        "none",
        "none",
        "none",
    };

    public static object BuildHubBootstrap(
        ILibraryManager libraryManager,
        IUserDataManager userDataManager,
        JUser user,
        string serverId,
        IReadOnlyList<string>? profileAllowedLibIds,
        IReadOnlyList<string>? heroLibraryIds,
        IReadOnlyDictionary<string, double> popularScores,
        IDisplayPreferencesManager? displayPreferencesManager = null,
        bool enforceKidsSafeRatings = false)
    {
        IReadOnlyList<BaseItem> KidsFilter(IReadOnlyList<BaseItem> list) =>
            enforceKidsSafeRatings ? list.Where(IsKidsSafeItem).ToList() : list;

        var userPrefs = ExtractUserHomePreferences(user, displayPreferencesManager);
        var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
        var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet, userPrefs.OrderedViews);
        var latestExcludesSet = BuildNormalizedIdSet(userPrefs.LatestItemsExcludes);

        var viewsPayload = accessibleFolders.Select(cf =>
        {
            var ct = (cf.CollectionType?.ToString() ?? string.Empty).ToLowerInvariant();
            var viewImageTags = new Dictionary<string, string>(StringComparer.Ordinal);
            if (HasPrimaryImage(cf))
            {
                viewImageTags["Primary"] = ComputeImageTag(cf, "Primary");
            }

            if (cf.HasImage(ImageType.Thumb, 0))
            {
                viewImageTags["Thumb"] = ComputeImageTag(cf, "Thumb");
            }

            return (object)new
            {
                Id = cf.Id.ToString("N"),
                ServerId = serverId,
                Name = cf.Name ?? "Library",
                Type = "CollectionFolder",
                CollectionType = string.IsNullOrEmpty(ct) ? null : ct,
                ImageTags = viewImageTags,
                BackdropImageTags = GetBackdropTags(cf),
            };
        }).ToList();

        var userHomePreferencesPayload = new
        {
            hasCustomHomeSections = userPrefs.HasCustomHomeSections,
            homeSections = userPrefs.HomeSections,
            orderedViews = userPrefs.OrderedViews,
            latestItemsExcludes = userPrefs.LatestItemsExcludes,
            myMediaExcludes = userPrefs.MyMediaExcludes,
            hidePlayedInLatest = userPrefs.HidePlayedInLatest,
        };

        // Scope queries strictly to allowed folders when a profile has explicit library restrictions
        Guid[]? ancestorScope = allowedSet.Count > 0
            ? accessibleFolders.Select(f => f.Id).ToArray()
            : null;

        if (FailsClosedForZeroFolders(user, allowedSet, accessibleFolders.Count))
        {
            return new
            {
                userId = user.Id.ToString("N"),
                serverId,
                views = viewsPayload,
                userHomePreferences = userHomePreferencesPayload,
                libraryLatest = Array.Empty<object>(),
                resumeItems = Array.Empty<object>(),
                resumeAudioItems = Array.Empty<object>(),
                resumeBookItems = Array.Empty<object>(),
                nextUpItems = Array.Empty<object>(),
                favoriteItems = Array.Empty<object>(),
                allMovies = Array.Empty<object>(),
                allSeries = Array.Empty<object>(),
                collectionsItems = Array.Empty<object>(),
                filteredHeroPool = Array.Empty<object>(),
                totalMoviesCount = 0,
                totalSeriesCount = 0,
                totalCollectionsCount = 0,
                popularScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase),
            };
        }

        var moviesCountQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie }, ancestorScope);
        var totalMoviesCount = SafeGetCount(libraryManager, moviesCountQuery);

        var moviesQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie }, ancestorScope);
        moviesQuery.Limit = 120;
        moviesQuery.OrderBy = new[]
        {
            (JSortBy.DateCreated, JSortOrder.Descending),
            (JSortBy.SortName, JSortOrder.Ascending),
        };
        var movieItems = KidsFilter(SafeGetItems(libraryManager, moviesQuery));

        var seriesCountQuery = CreateScopedQuery(user, new[] { BaseItemKind.Series }, ancestorScope);
        var totalSeriesCount = SafeGetCount(libraryManager, seriesCountQuery);

        var seriesQuery = CreateScopedQuery(user, new[] { BaseItemKind.Series }, ancestorScope);
        seriesQuery.Limit = 120;
        seriesQuery.OrderBy = new[]
        {
            (JSortBy.DateCreated, JSortOrder.Descending),
            (JSortBy.SortName, JSortOrder.Ascending),
        };
        var seriesItems = KidsFilter(SafeGetItems(libraryManager, seriesQuery));

        var collectionsCountQuery = CreateScopedQuery(user, new[] { BaseItemKind.BoxSet }, ancestorScope);
        var totalCollectionsCount = SafeGetCount(libraryManager, collectionsCountQuery);

        var collectionsQuery = CreateScopedQuery(user, new[] { BaseItemKind.BoxSet }, ancestorScope);
        collectionsQuery.Limit = 100;
        collectionsQuery.OrderBy = new[]
        {
            (JSortBy.SortName, JSortOrder.Ascending),
        };
        var collectionItems = SafeGetItems(libraryManager, collectionsQuery);

        var resumeQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Episode, BaseItemKind.Video }, ancestorScope);
        resumeQuery.IsResumable = true;
        resumeQuery.Limit = 12;
        resumeQuery.OrderBy = new[]
        {
            (JSortBy.DatePlayed, JSortOrder.Descending),
        };
        var resumeItems = KidsFilter(SafeGetItems(libraryManager, resumeQuery));

        var resumeAudioItems = Array.Empty<BaseItem>();
        if (userPrefs.HomeSections.Any(s => string.Equals(s, "resumeaudio", StringComparison.OrdinalIgnoreCase)))
        {
            var audioQuery = CreateScopedQuery(user, new[] { BaseItemKind.Audio, BaseItemKind.AudioBook }, ancestorScope);
            audioQuery.IsResumable = true;
            audioQuery.Limit = 12;
            audioQuery.OrderBy = new[] { (JSortBy.DatePlayed, JSortOrder.Descending) };
            resumeAudioItems = SafeGetItems(libraryManager, audioQuery).ToArray();
        }

        var resumeBookItems = Array.Empty<BaseItem>();
        if (userPrefs.HomeSections.Any(s => string.Equals(s, "resumebook", StringComparison.OrdinalIgnoreCase)))
        {
            var bookQuery = CreateScopedQuery(user, new[] { BaseItemKind.Book }, ancestorScope);
            bookQuery.IsResumable = true;
            bookQuery.Limit = 12;
            bookQuery.OrderBy = new[] { (JSortBy.DatePlayed, JSortOrder.Descending) };
            resumeBookItems = SafeGetItems(libraryManager, bookQuery).ToArray();
        }

        var favQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Series, BaseItemKind.Episode, BaseItemKind.BoxSet }, ancestorScope);
        favQuery.IsFavorite = true;
        favQuery.Limit = 48;
        favQuery.OrderBy = new[]
        {
            (JSortBy.SortName, JSortOrder.Ascending),
        };
        var favItems = KidsFilter(SafeGetItems(libraryManager, favQuery));

        var nextUpItems = KidsFilter(ComputeNextUpEpisodes(libraryManager, userDataManager, user, ancestorScope));

        // Popular scores are only returned for items (and parent series) the payload already exposes to this user.
        var visiblePopularIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void AddVisibleId(BaseItem? it)
        {
            if (it == null || it.Id == Guid.Empty)
            {
                return;
            }

            visiblePopularIds.Add(NormalizeGuid(it.Id));
            if (it is Episode ep && ep.SeriesId != Guid.Empty)
            {
                visiblePopularIds.Add(NormalizeGuid(ep.SeriesId));
            }
        }

        void CollectVisibleIds(IEnumerable<BaseItem> list)
        {
            foreach (var it in list)
            {
                AddVisibleId(it);
            }
        }

        // Per-library "Recently Added in {Library}" slices in exact Configured Library Order (OrderedViews),
        // respecting LatestItemsExcludes and HidePlayedInLatest.
        var libraryLatestPayload = new List<object>(accessibleFolders.Count);
        foreach (var cf in accessibleFolders)
        {
            var normFolderId = NormalizeGuid(cf.Id);
            if (latestExcludesSet.Contains(normFolderId))
            {
                continue;
            }

            var ct = (cf.CollectionType?.ToString() ?? string.Empty).ToLowerInvariant();
            if (ct is "music" or "books" or "audiobooks" or "photos" or "playlists" or "livetv")
            {
                continue;
            }

            var folderKinds = ct switch
            {
                "movies" => new[] { BaseItemKind.Movie },
                "tvshows" => new[] { BaseItemKind.Series },
                "boxsets" => new[] { BaseItemKind.BoxSet },
                _ => new[] { BaseItemKind.Movie, BaseItemKind.Series, BaseItemKind.Video },
            };

            var latestQuery = CreateScopedQuery(user, folderKinds, new[] { cf.Id });
            if (userPrefs.HidePlayedInLatest)
            {
                latestQuery.IsPlayed = false;
            }

            latestQuery.Limit = 20;
            latestQuery.OrderBy = new[]
            {
                (JSortBy.DateCreated, JSortOrder.Descending),
                (JSortBy.SortName, JSortOrder.Ascending),
            };

            var rawLatest = KidsFilter(SafeGetItems(libraryManager, latestQuery));
            var mappedLatest = new List<object>(rawLatest.Count);
            foreach (var latestItem in rawLatest)
            {
                if (userPrefs.HidePlayedInLatest)
                {
                    var latestUd = userDataManager.GetUserData(user, latestItem);
                    if (latestUd?.Played == true)
                    {
                        continue;
                    }
                }

                mappedLatest.Add(MapItemSummaryDto(latestItem, user, userDataManager, libraryManager, serverId));
                AddVisibleId(latestItem);
            }

            if (mappedLatest.Count > 0)
            {
                libraryLatestPayload.Add(new
                {
                    id = cf.Id.ToString("N"),
                    name = cf.Name ?? "Library",
                    collectionType = string.IsNullOrEmpty(ct) ? null : ct,
                    items = mappedLatest,
                });
            }
        }

        var filteredHeroPool = new List<BaseItem>();
        var heroSet = BuildNormalizedIdSet(heroLibraryIds);
        if (heroSet.Count > 0)
        {
            var matchingHeroFolders = accessibleFolders
                .Where(f => heroSet.Contains(NormalizeGuid(f.Id)))
                .Select(f => f.Id)
                .ToArray();
            if (matchingHeroFolders.Length > 0)
            {
                var heroQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Series }, matchingHeroFolders);
                heroQuery.Limit = 60;
                heroQuery.OrderBy = new[]
                {
                    (JSortBy.DateCreated, JSortOrder.Descending),
                    (JSortBy.SortName, JSortOrder.Ascending),
                };
                filteredHeroPool = KidsFilter(SafeGetItems(libraryManager, heroQuery)).ToList();
            }
        }

        CollectVisibleIds(movieItems);
        CollectVisibleIds(seriesItems);
        CollectVisibleIds(resumeItems);
        CollectVisibleIds(nextUpItems);
        CollectVisibleIds(favItems);
        CollectVisibleIds(filteredHeroPool);
        CollectVisibleIds(collectionItems);

        var scopedPopularScores = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        if (popularScores != null && visiblePopularIds.Count > 0)
        {
            foreach (var kvp in popularScores)
            {
                if (Guid.TryParse(kvp.Key, out var gid) && gid != Guid.Empty && visiblePopularIds.Contains(NormalizeGuid(gid)))
                {
                    scopedPopularScores[kvp.Key] = kvp.Value;
                }
            }
        }

        return new
        {
            userId = user.Id.ToString("N"),
            serverId,
            views = viewsPayload,
            userHomePreferences = userHomePreferencesPayload,
            libraryLatest = libraryLatestPayload,
            resumeItems = resumeItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            resumeAudioItems = resumeAudioItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            resumeBookItems = resumeBookItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            nextUpItems = nextUpItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            favoriteItems = favItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            allMovies = movieItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            allSeries = seriesItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            collectionsItems = collectionItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            filteredHeroPool = filteredHeroPool.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId)).ToList(),
            totalMoviesCount = enforceKidsSafeRatings ? movieItems.Count : Math.Max(totalMoviesCount, movieItems.Count),
            totalSeriesCount = enforceKidsSafeRatings ? seriesItems.Count : Math.Max(totalSeriesCount, seriesItems.Count),
            totalCollectionsCount = Math.Max(totalCollectionsCount, collectionItems.Count),
            popularScores = scopedPopularScores,
        };
    }

    public static bool SyncUserLibraryRestriction(JUser user, IReadOnlyList<string>? allowedLibraryIds)
    {
        if (user == null || StreamFlixStartupTask.IsUserAdminCompat(user))
        {
            return false;
        }

        var validGuids = new List<Guid>();
        if (allowedLibraryIds != null)
        {
            foreach (var raw in allowedLibraryIds)
            {
                if (!string.IsNullOrWhiteSpace(raw) && Guid.TryParse(raw.Trim(), out var g) && g != Guid.Empty && !validGuids.Contains(g))
                {
                    validGuids.Add(g);
                }
            }
        }

        var wantEnableAll = validGuids.Count == 0;
        var changed = false;

        try
        {
            // JUser has no EnableAllFolders/EnabledFolders properties on any ABI (those live on the UserPolicy DTO):
            // the entity stores them as PermissionKind.EnableAllFolders + PreferenceKind.EnabledFolders.
            StreamFlixStartupTask.SetSingleUserPermissionCompat(user, "EnableAllFolders", wantEnableAll, ref changed);

            var wantFolders = wantEnableAll ? Array.Empty<Guid>() : validGuids.ToArray();
            var curFolders = user.GetPreferenceValues<Guid>(JPrefKind.EnabledFolders) ?? Array.Empty<Guid>();
            if (!curFolders.Where(g => g != Guid.Empty).Distinct().OrderBy(g => g).SequenceEqual(wantFolders.OrderBy(g => g)))
            {
                user.SetPreference(JPrefKind.EnabledFolders, wantFolders);
                changed = true;
            }
        }
        catch
        {
        }

        return changed;
    }

    public static bool IsItemInAllowedLibraries(
        ILibraryManager libraryManager,
        JUser user,
        BaseItem item,
        IReadOnlyList<string>? profileAllowedLibIds)
    {
        var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
        if (allowedSet.Count == 0)
        {
            return true;
        }

        try
        {
            var folders = libraryManager.GetCollectionFolders(item);
            if (folders != null)
            {
                return folders.Any(f => f != null && f.Id != Guid.Empty && allowedSet.Contains(NormalizeGuid(f.Id)));
            }
        }
        catch
        {
        }

        // Fail closed: when collection folders can't be resolved, fall back to an item-scoped,
        // library-restricted lookup instead of granting access whenever any allowed library exists.
        return user != null && IsItemAccessibleToUser(libraryManager, item, user, profileAllowedLibIds);
    }

    private static InternalItemsQuery CreateScopedQuery(JUser user, BaseItemKind[] itemTypes, Guid[]? ancestorIds)
    {
        var q = new InternalItemsQuery(user)
        {
            Recursive = true,
            IncludeItemTypes = itemTypes,
        };
        if (ancestorIds is { Length: > 0 })
        {
            q.AncestorIds = ancestorIds;
        }

        return q;
    }

    private static IReadOnlyList<BaseItem> SafeGetItems(ILibraryManager libraryManager, InternalItemsQuery query)
    {
        try
        {
            var list = libraryManager.GetItemList(query);
            if (list.Count <= 1)
            {
                return list;
            }

            var seen = new HashSet<Guid>();
            var deduped = new List<BaseItem>(list.Count);
            foreach (var item in list)
            {
                if (item != null && item.Id != Guid.Empty && seen.Add(item.Id))
                {
                    deduped.Add(item);
                }
            }

            return deduped;
        }
        catch
        {
            return Array.Empty<BaseItem>();
        }
    }

    private static int SafeGetCount(ILibraryManager libraryManager, InternalItemsQuery query)
    {
        try
        {
            return libraryManager.GetCount(query);
        }
        catch
        {
            return 0;
        }
    }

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

        return new
        {
            Id = item.Id.ToString("N"),
            ServerId = serverId,
            Name = item.Name ?? string.Empty,
            Type = typeName,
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

    public sealed record SegmentSpanDto(
        double StartSeconds,
        double EndSeconds,
        long StartTicks,
        long EndTicks,
        string Source);

    public static bool IsItemAccessibleToUser(
        ILibraryManager libraryManager,
        BaseItem? item,
        JUser user,
        IReadOnlyList<string>? profileAllowedLibIds)
    {
        if (item == null || item.Id == Guid.Empty)
        {
            return false;
        }

        try
        {
            var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
            Guid[]? ancestorScope = null;
            if (allowedSet.Count > 0 || !StreamFlixStartupTask.IsUserAdminCompat(user))
            {
                var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
                if (FailsClosedForZeroFolders(user, allowedSet, accessibleFolders.Count))
                {
                    return false;
                }

                if (allowedSet.Count > 0)
                {
                    ancestorScope = accessibleFolders.Select(f => f.Id).ToArray();
                }
            }

            var checkQuery = new InternalItemsQuery(user)
            {
                ItemIds = new[] { item.Id },
                Recursive = true,
                Limit = 1,
            };
            if (ancestorScope is { Length: > 0 })
            {
                checkQuery.AncestorIds = ancestorScope;
            }

            return SafeGetItems(libraryManager, checkQuery).Any(x => x != null && x.Id == item.Id);
        }
        catch
        {
            return false;
        }
    }

    public static List<object> GetTop10ItemsForClientApi(
        ILibraryManager libraryManager,
        IUserDataManager userDataManager,
        JUser user,
        string serverId,
        IReadOnlyList<string>? profileAllowedLibIds,
        IReadOnlyDictionary<string, double> popularScores,
        string selectionMode,
        string? mediaTypeFilter,
        int limit,
        bool enforceKidsSafeRatings)
    {
        var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
        var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
        if (FailsClosedForZeroFolders(user, allowedSet, accessibleFolders.Count))
        {
            return new List<object>();
        }

        Guid[]? ancestorScope = allowedSet.Count > 0
            ? accessibleFolders.Select(f => f.Id).ToArray()
            : null;

        var cleanMedia = (mediaTypeFilter ?? "all").Trim().ToLowerInvariant();
        var kinds = cleanMedia switch
        {
            "movie" or "movies" => new[] { BaseItemKind.Movie },
            "series" or "shows" or "tv" => new[] { BaseItemKind.Series },
            _ => new[] { BaseItemKind.Movie, BaseItemKind.Series },
        };

        var query = CreateScopedQuery(user, kinds, ancestorScope);
        query.Limit = 240;
        query.OrderBy = new[]
        {
            (JSortBy.DateCreated, JSortOrder.Descending),
            (JSortBy.SortName, JSortOrder.Ascending),
        };

        var candidates = SafeGetItems(libraryManager, query)
            .Where(it => it != null && it.Id != Guid.Empty && (!enforceKidsSafeRatings || IsKidsSafeOfficialRating(it.OfficialRating)))
            .ToList();

        var cap = Math.Clamp(limit <= 0 ? 10 : limit, 1, 25);
        var mode = (selectionMode ?? "most_played").Trim().ToLowerInvariant();

        IEnumerable<BaseItem> ordered = mode switch
        {
            "community_rating" => candidates
                .OrderByDescending(i => i.CommunityRating ?? 0f)
                .ThenByDescending(i => i.DateCreated),
            "recently_added" => candidates
                .OrderByDescending(i => i.DateCreated),
            "daily_random" => candidates
                .OrderBy(i => StableDailySeed(i.Id)),
            "session_random" => candidates
                .OrderBy(_ => Guid.NewGuid()),
            _ => candidates
                .OrderByDescending(i => popularScores.TryGetValue(NormalizeGuid(i.Id), out var sc) ? sc : 0.0)
                .ThenByDescending(i => i.CommunityRating ?? 0f)
                .ThenByDescending(i => i.DateCreated),
        };

        var result = new List<object>(cap);
        var rank = 1;
        foreach (var item in ordered.Take(cap))
        {
            popularScores.TryGetValue(NormalizeGuid(item.Id), out var itemScore);
            result.Add(new
            {
                rank = rank++,
                score = Math.Round(itemScore, 2),
                item = MapItemSummaryDto(item, user, userDataManager, libraryManager, serverId),
            });
        }

        return result;
    }

    public static List<object> GetHeroItemsForClientApi(
        ILibraryManager libraryManager,
        IUserDataManager userDataManager,
        JUser user,
        string serverId,
        IReadOnlyList<string>? profileAllowedLibIds,
        IReadOnlyList<string>? heroLibraryIds,
        IReadOnlyDictionary<string, double> popularScores,
        string selectionMode,
        string contentType,
        int limit,
        bool enforceKidsSafeRatings)
    {
        var allowedSet = BuildNormalizedIdSet(profileAllowedLibIds);
        var heroLibSet = BuildNormalizedIdSet(heroLibraryIds);
        var accessibleFolders = ResolveAccessibleLibraryFolders(libraryManager, user, allowedSet);
        if (heroLibSet.Count > 0)
        {
            accessibleFolders = accessibleFolders
                .Where(f => heroLibSet.Contains(NormalizeGuid(f.Id)))
                .ToList();
        }

        if ((heroLibSet.Count > 0 && accessibleFolders.Count == 0) || FailsClosedForZeroFolders(user, allowedSet, accessibleFolders.Count))
        {
            return new List<object>();
        }

        Guid[]? ancestorScope = (allowedSet.Count > 0 || heroLibSet.Count > 0)
            ? accessibleFolders.Select(f => f.Id).ToArray()
            : null;

        var cleanContent = (contentType ?? "all").Trim().ToLowerInvariant();
        var kinds = cleanContent switch
        {
            "movies" or "movie" => new[] { BaseItemKind.Movie },
            "series" or "shows" or "tv" => new[] { BaseItemKind.Series },
            _ => new[] { BaseItemKind.Movie, BaseItemKind.Series },
        };

        var query = CreateScopedQuery(user, kinds, ancestorScope);
        query.Limit = 120;
        query.OrderBy = new[]
        {
            (JSortBy.DateCreated, JSortOrder.Descending),
            (JSortBy.SortName, JSortOrder.Ascending),
        };

        var candidates = SafeGetItems(libraryManager, query)
            .Where(it => it != null && it.Id != Guid.Empty && HasBackdropImage(it) && (!enforceKidsSafeRatings || IsKidsSafeOfficialRating(it.OfficialRating)))
            .ToList();

        var cap = Math.Clamp(limit <= 0 ? 8 : limit, 1, 15);
        var mode = (selectionMode ?? "recent").Trim().ToLowerInvariant();
        IEnumerable<BaseItem> ordered = mode switch
        {
            "random" => candidates.OrderBy(i => StableDailySeed(i.Id)),
            "top_rated" => candidates.OrderByDescending(i => i.CommunityRating ?? 0f).ThenByDescending(i => i.DateCreated),
            "top10" => candidates
                .OrderByDescending(i => popularScores.TryGetValue(NormalizeGuid(i.Id), out var sc) ? sc : 0.0)
                .ThenByDescending(i => i.CommunityRating ?? 0f),
            _ => candidates.OrderByDescending(i => i.DateCreated),
        };

        return ordered
            .Take(cap)
            .Select(it => MapItemSummaryDto(it, user, userDataManager, libraryManager, serverId))
            .ToList();
    }

    public static object? GetCollectionShowcaseForClientApi(
        ILibraryManager libraryManager,
        IUserDataManager userDataManager,
        JUser user,
        string serverId,
        Guid boxSetGuid,
        IReadOnlyList<string>? profileAllowedLibIds,
        bool enforceKidsSafeRatings)
    {
        var boxSet = libraryManager.GetItemById(boxSetGuid);
        if (boxSet == null || !IsItemAccessibleToUser(libraryManager, boxSet, user, profileAllowedLibIds))
        {
            return null;
        }

        var query = new InternalItemsQuery(user)
        {
            ParentId = boxSetGuid,
            Recursive = true,
            IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series, BaseItemKind.Video },
            Limit = 100,
            OrderBy = new[]
            {
                (JSortBy.PremiereDate, JSortOrder.Ascending),
                (JSortBy.ProductionYear, JSortOrder.Ascending),
                (JSortBy.SortName, JSortOrder.Ascending),
            },
        };

        var children = SafeGetItems(libraryManager, query)
            .Where(it => it != null && it.Id != Guid.Empty && (!enforceKidsSafeRatings || IsKidsSafeOfficialRating(it.OfficialRating)))
            .ToList();

        var watchedCount = 0;
        var totalRuntimeTicks = 0L;
        string? nextUnwatchedId = null;
        string? resumableId = null;
        foreach (var child in children)
        {
            totalRuntimeTicks += child.RunTimeTicks ?? 0L;
            var ud = userDataManager.GetUserData(user, child);
            if (ud?.Played == true)
            {
                watchedCount++;
            }
            else if (nextUnwatchedId == null)
            {
                nextUnwatchedId = child.Id.ToString("N");
            }

            if (resumableId == null && (ud?.PlaybackPositionTicks ?? 0L) > 0)
            {
                resumableId = child.Id.ToString("N");
            }
        }

        var progressPercent = children.Count > 0
            ? (int)Math.Round((double)watchedCount / children.Count * 100.0)
            : 0;

        return new
        {
            collection = MapItemSummaryDto(boxSet, user, userDataManager, libraryManager, serverId),
            totalItems = children.Count,
            watchedCount,
            progressPercent,
            totalRuntimeTicks,
            recommendedPlayItemId = resumableId ?? nextUnwatchedId ?? (children.Count > 0 ? children[0].Id.ToString("N") : null),
            items = children.Select(c => MapItemSummaryDto(c, user, userDataManager, libraryManager, serverId)).ToList(),
        };
    }

    /// <summary>
    /// Builds reflection arguments for <c>IMediaSegmentManager.GetSegmentsAsync</c> across ABIs:
    /// 10.10 takes <c>Guid itemId</c>, 10.11/12.x take <c>BaseItem item</c> plus <c>LibraryOptions</c>.
    /// Returns <c>null</c> when the first parameter accepts neither shape.
    /// </summary>
    internal static object?[]? BuildSegmentQueryArgs(System.Reflection.ParameterInfo[] parms, BaseItem item, Func<object?> libraryOptionsFactory)
    {
        if (parms.Length == 0)
        {
            return null;
        }

        var args = new object?[parms.Length];
        if (parms[0].ParameterType.IsInstanceOfType(item))
        {
            args[0] = item;
        }
        else if (parms[0].ParameterType == typeof(Guid))
        {
            args[0] = item.Id;
        }
        else
        {
            return null;
        }

        var libraryOptionsMissing = false;
        for (var i = 1; i < parms.Length; i++)
        {
            var p = parms[i];
            var pt = p.ParameterType;
            if (string.Equals(pt.Name, "LibraryOptions", StringComparison.Ordinal))
            {
                args[i] = libraryOptionsFactory();
                libraryOptionsMissing = args[i] == null;
            }
            else if (pt == typeof(bool) && libraryOptionsMissing && string.Equals(p.Name, "filterByProvider", StringComparison.Ordinal))
            {
                // Provider filtering dereferences LibraryOptions; skip it rather than throw when options are unavailable.
                args[i] = false;
            }
            else if (p.HasDefaultValue && p.DefaultValue is not DBNull && p.DefaultValue is not System.Reflection.Missing)
            {
                args[i] = p.DefaultValue;
            }
            else
            {
                args[i] = pt.IsValueType && Nullable.GetUnderlyingType(pt) == null ? Activator.CreateInstance(pt) : null;
            }
        }

        return args;
    }

    public static async System.Threading.Tasks.Task<Dictionary<string, SegmentSpanDto?>> ResolveUnifiedItemSegmentsAsync(
        IServiceProvider? services,
        BaseItem item)
    {
        var map = new Dictionary<string, SegmentSpanDto?>(StringComparer.OrdinalIgnoreCase)
        {
            ["intro"] = null,
            ["recap"] = null,
            ["preview"] = null,
            ["commercial"] = null,
            ["credits"] = null,
        };

        void TryRecord(string kind, long startTicks, long endTicks, string source)
        {
            if (endTicks <= startTicks + 25_000_000L || startTicks < 0)
            {
                return;
            }

            if (!map.ContainsKey(kind) || map[kind] != null)
            {
                return;
            }

            var startSec = Math.Round(startTicks / 10_000_000.0, 2);
            var endSec = Math.Round(endTicks / 10_000_000.0, 2);
            map[kind] = new SegmentSpanDto(startSec, endSec, startTicks, endTicks, source);
        }

        // 1. Native Jellyfin 10.10+ / 12.x IMediaSegmentManager (resolved via reflection so JF109 builds cleanly)
        if (services != null)
        {
            try
            {
                foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                {
                    var mgrType = asm.GetType("MediaBrowser.Controller.MediaSegments.IMediaSegmentManager", throwOnError: false)
                        ?? asm.GetType("Jellyfin.Controller.MediaSegments.IMediaSegmentManager", throwOnError: false);
                    if (mgrType == null)
                    {
                        continue;
                    }

                    var mgr = services.GetService(mgrType);
                    if (mgr == null)
                    {
                        continue;
                    }

                    Func<object?> libraryOptionsFactory = () =>
                    {
                        try
                        {
                            return (services.GetService(typeof(ILibraryManager)) as ILibraryManager)?.GetLibraryOptions(item);
                        }
                        catch
                        {
                            return null;
                        }
                    };

                    var call = mgrType.GetMethods()
                        .Where(m => string.Equals(m.Name, "GetSegmentsAsync", StringComparison.Ordinal))
                        .Select(m => (Method: m, Args: BuildSegmentQueryArgs(m.GetParameters(), item, libraryOptionsFactory)))
                        .FirstOrDefault(x => x.Args != null);
                    if (call.Method != null)
                    {
                        if (call.Method.Invoke(mgr, call.Args) is System.Threading.Tasks.Task taskObj)
                        {
                            await taskObj.ConfigureAwait(false);
                            var resProp = taskObj.GetType().GetProperty("Result");
                            if (resProp?.GetValue(taskObj) is IEnumerable segItems)
                            {
                                foreach (var seg in segItems)
                                {
                                    if (seg == null)
                                    {
                                        continue;
                                    }

                                    var t = seg.GetType();
                                    var rawType = t.GetProperty("Type")?.GetValue(seg)?.ToString() ?? string.Empty;
                                    var sTicksObj = t.GetProperty("StartTicks")?.GetValue(seg);
                                    var eTicksObj = t.GetProperty("EndTicks")?.GetValue(seg);
                                    if (sTicksObj is long st && eTicksObj is long et)
                                    {
                                        var normKind = NormalizeSegmentTypeName(rawType);
                                        if (!string.IsNullOrEmpty(normKind))
                                        {
                                            TryRecord(normKind, st, et, "MediaSegments");
                                        }
                                    }
                                }
                            }
                        }
                    }

                    break;
                }
            }
            catch
            {
            }
        }

        // 2. Embedded chapter markers fallback via IChapterRepository / IChapterManager / IItemRepository (reflection-safe across JF109, JF1011 & JF12)
        if (services != null)
        {
            try
            {
                IList<MediaBrowser.Model.Entities.ChapterInfo>? chapters = null;
                foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                {
                    foreach (var repoTypeName in new[]
                    {
                        "MediaBrowser.Controller.Persistence.IChapterRepository",
                        "MediaBrowser.Controller.Chapters.IChapterManager",
                        "MediaBrowser.Controller.Persistence.IItemRepository",
                    })
                    {
                        var repoType = asm.GetType(repoTypeName, throwOnError: false);
                        if (repoType == null)
                        {
                            continue;
                        }

                        var repo = services.GetService(repoType);
                        if (repo == null)
                        {
                            continue;
                        }

                        var getChByItem = repoType.GetMethod("GetChapters", new[] { typeof(BaseItem) });
                        if (getChByItem != null)
                        {
                            chapters = getChByItem.Invoke(repo, new object[] { item }) as IList<MediaBrowser.Model.Entities.ChapterInfo>;
                        }
                        else
                        {
                            var getChByGuid = repoType.GetMethod("GetChapters", new[] { typeof(Guid) });
                            if (getChByGuid != null)
                            {
                                chapters = getChByGuid.Invoke(repo, new object[] { item.Id }) as IList<MediaBrowser.Model.Entities.ChapterInfo>;
                            }
                        }

                        if (chapters != null)
                        {
                            break;
                        }
                    }

                    if (chapters != null)
                    {
                        break;
                    }
                }

                if (chapters != null && chapters.Count > 0)
                {
                    var runTicks = item.RunTimeTicks ?? 0L;
                    for (var i = 0; i < chapters.Count; i++)
                    {
                        var ch = chapters[i];
                        var chName = (ch?.Name ?? string.Empty).Trim();
                        if (string.IsNullOrEmpty(chName))
                        {
                            continue;
                        }

                        var st = ch!.StartPositionTicks;
                        var et = (i + 1 < chapters.Count)
                            ? chapters[i + 1].StartPositionTicks
                            : (runTicks > st ? runTicks : 0L);
                        var spanSec = (et - st) / 10_000_000.0;
                        if (spanSec <= 3)
                        {
                            continue;
                        }

                        var lower = chName.ToLowerInvariant();
                        if ((lower is "intro" or "introduction" or "opening" or "op" or "opening credits" or "theme" or "main titles") && spanSec <= 240)
                        {
                            TryRecord("intro", st, et, "Chapters");
                        }
                        else if ((lower is "recap" or "previously" or "previously on") && spanSec <= 240)
                        {
                            TryRecord("recap", st, et, "Chapters");
                        }
                        else if (lower is "end credits" or "credits" or "outro" or "ending" or "ed")
                        {
                            TryRecord("credits", st, et, "Chapters");
                        }
                    }
                }
            }
            catch
            {
            }
        }

        return map;
    }

    private static string NormalizeSegmentTypeName(string? raw)
    {
        var clean = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return clean switch
        {
            "intro" or "introduction" or "opening" => "intro",
            "recap" => "recap",
            "preview" => "preview",
            "commercial" or "ad" => "commercial",
            "outro" or "credits" or "ending" => "credits",
            _ => string.Empty,
        };
    }

    internal static bool IsKidsSafeOfficialRating(string? rawRating)
    {
        if (string.IsNullOrWhiteSpace(rawRating))
        {
            return true;
        }

        var upper = rawRating.Trim().ToUpperInvariant();
        if (upper.Contains("TV-MA", StringComparison.Ordinal)
            || upper.Contains("NC-17", StringComparison.Ordinal)
            || upper == "R"
            || upper == "18"
            || upper == "18+"
            || upper == "X"
            || upper.Contains("ADULT", StringComparison.Ordinal)
            || upper.Contains("PG-13", StringComparison.Ordinal)
            || upper.Contains("TV-14", StringComparison.Ordinal)
            || upper == "15"
            || upper == "16")
        {
            return false;
        }

        return true;
    }

    public static bool IsCoWatchPlayableItem(BaseItem? item)
    {
        if (item == null || item.Id == Guid.Empty)
        {
            return false;
        }

        return item.GetBaseItemKind() is BaseItemKind.Movie
            or BaseItemKind.Episode
            or BaseItemKind.Video
            or BaseItemKind.MusicVideo;
    }

    public static (bool Changed, UserDataSaveReason Reason) ApplyCoWatchProgressToUserData(
        UserItemData userData,
        long positionTicks,
        long? itemRunTimeTicks,
        bool completed,
        DateTime utcNow)
    {
        const long MinProgressTicks = 5 * TimeSpan.TicksPerSecond;

        var safePos = Math.Max(0L, positionTicks);
        var safeDur = itemRunTimeTicks is > 0 ? itemRunTimeTicks.Value : 0L;
        if (safeDur > 0 && safePos > safeDur)
        {
            safePos = safeDur;
        }

        var effectiveCompleted = completed || (safeDur > 0 && safePos >= (long)(safeDur * 0.90));
        if (effectiveCompleted)
        {
            var wasPlayed = userData.Played;
            if (wasPlayed && userData.PlaybackPositionTicks == 0)
            {
                return (false, UserDataSaveReason.PlaybackFinished);
            }

            userData.Played = true;
            userData.PlaybackPositionTicks = 0;
            userData.LastPlayedDate = utcNow;
            if (!wasPlayed)
            {
                userData.PlayCount = Math.Max(0, userData.PlayCount) + 1;
            }

            return (true, UserDataSaveReason.PlaybackFinished);
        }

        if (safePos < MinProgressTicks)
        {
            return (false, UserDataSaveReason.PlaybackProgress);
        }

        if (Math.Abs(userData.PlaybackPositionTicks - safePos) < TimeSpan.TicksPerSecond)
        {
            return (false, UserDataSaveReason.PlaybackProgress);
        }

        userData.PlaybackPositionTicks = safePos;
        userData.LastPlayedDate = utcNow;
        return (true, UserDataSaveReason.PlaybackProgress);
    }

    public static void SaveUserDataCompat(
        IUserDataManager userDataManager,
        JUser user,
        BaseItem item,
        UserItemData userData,
        UserDataSaveReason reason,
        CancellationToken cancellationToken = default)
    {
#if JF1011 || JF12
        userDataManager.SaveUserData(user, item, userData, reason, cancellationToken);
#else
        userDataManager.SaveUserData(user.Id, item, userData, reason, cancellationToken);
#endif
    }

    private static int StableDailySeed(Guid id)
    {
        var dayBucket = (int)(DateTime.UtcNow.Ticks / TimeSpan.TicksPerDay);
        return unchecked(id.GetHashCode() ^ (dayBucket * 7919));
    }
}
