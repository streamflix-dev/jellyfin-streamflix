using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Serialization;
using System.Threading;
using Jellyfin.Data.Enums;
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

/// <summary>
/// Compile-time strongly-typed adapter across Jellyfin 10.9/10.10 (<c>JF109</c>), 10.11 (<c>JF1011</c>),
/// and 12.x (<c>JF12</c>) so SDK changes surface at build time rather than silently failing via reflection.
/// </summary>
public static partial class JellyfinCompat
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

                if (!IsItemVisibleCompat(item, user))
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

                if (!IsItemVisibleCompat(item, user))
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
                    if (rawType is "music" or "audiobooks" or "photos" or "playlists" or "livetv")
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
        bool enforceKidsSafeRatings = false,
        IMediaSourceManager? mediaSourceManager = null)
    {
        IReadOnlyList<BaseItem> KidsFilter(IReadOnlyList<BaseItem> list) =>
            enforceKidsSafeRatings ? list.Where(IsKidsSafeItem).ToList() : list;

        var mediaSpecsCache = new Dictionary<Guid, CompactMediaSpecs?>();
        var seriesUnplayedCache = new Dictionary<Guid, int?>();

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
                allBooks = Array.Empty<object>(),
                collectionsItems = Array.Empty<object>(),
                filteredHeroPool = Array.Empty<object>(),
                totalMoviesCount = 0,
                totalSeriesCount = 0,
                totalBooksCount = 0,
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
        var rawCollections = KidsFilter(SafeGetItems(libraryManager, collectionsQuery));
        var collectionItems = !enforceKidsSafeRatings
            ? rawCollections
            : rawCollections.Where(box =>
            {
                var childrenQuery = CreateScopedQuery(user, new[] { BaseItemKind.Movie, BaseItemKind.Series }, ancestorScope);
                childrenQuery.ParentId = box.Id;
                childrenQuery.Limit = 10;
                return SafeGetItems(libraryManager, childrenQuery)
                    .Any(child => IsItemVisibleCompat(child, user) && IsKidsSafeItem(child));
            }).ToList();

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
            resumeAudioItems = KidsFilter(SafeGetItems(libraryManager, audioQuery)).ToArray();
        }

        var booksCountQuery = CreateScopedQuery(user, new[] { BaseItemKind.Book }, ancestorScope);
        var totalBooksCount = enforceKidsSafeRatings ? 0 : SafeGetCount(libraryManager, booksCountQuery);

        var bookItems = (IReadOnlyList<BaseItem>)Array.Empty<BaseItem>();
        if (!enforceKidsSafeRatings && totalBooksCount > 0)
        {
            var booksQuery = CreateScopedQuery(user, new[] { BaseItemKind.Book }, ancestorScope);
            booksQuery.Limit = 120;
            booksQuery.OrderBy = new[]
            {
                (JSortBy.DateCreated, JSortOrder.Descending),
                (JSortBy.SortName, JSortOrder.Ascending),
            };
            bookItems = SafeGetItems(libraryManager, booksQuery);
        }

        var resumeBookItems = Array.Empty<BaseItem>();
        if (!enforceKidsSafeRatings
            && (totalBooksCount > 0 || userPrefs.HomeSections.Any(s => string.Equals(s, "resumebook", StringComparison.OrdinalIgnoreCase))))
        {
            var bookQuery = CreateScopedQuery(user, new[] { BaseItemKind.Book }, ancestorScope);
            bookQuery.IsResumable = true;
            bookQuery.Limit = 12;
            bookQuery.OrderBy = new[] { (JSortBy.DatePlayed, JSortOrder.Descending) };
            resumeBookItems = SafeGetItems(libraryManager, bookQuery).ToArray();
        }

        var favKinds = enforceKidsSafeRatings
            ? new[] { BaseItemKind.Movie, BaseItemKind.Series, BaseItemKind.Episode, BaseItemKind.BoxSet }
            : new[] { BaseItemKind.Movie, BaseItemKind.Series, BaseItemKind.Episode, BaseItemKind.BoxSet, BaseItemKind.Book };
        var favQuery = CreateScopedQuery(user, favKinds, ancestorScope);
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
            if (ct is "music" or "audiobooks" or "photos" or "playlists" or "livetv"
                || (enforceKidsSafeRatings && ct == "books"))
            {
                continue;
            }

            var folderKinds = ct switch
            {
                "movies" => new[] { BaseItemKind.Movie },
                "tvshows" => new[] { BaseItemKind.Series },
                "books" => new[] { BaseItemKind.Book },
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

                mappedLatest.Add(MapItemSummaryDto(latestItem, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache));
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
            resumeItems = resumeItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            resumeAudioItems = resumeAudioItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            resumeBookItems = resumeBookItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            nextUpItems = nextUpItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            favoriteItems = favItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            allMovies = movieItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            allSeries = seriesItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            allBooks = bookItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            collectionsItems = collectionItems.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            filteredHeroPool = filteredHeroPool.Select(i => MapItemSummaryDto(i, user, userDataManager, libraryManager, serverId, mediaSourceManager, mediaSpecsCache, seriesUnplayedCache)).ToList(),
            totalMoviesCount = enforceKidsSafeRatings ? movieItems.Count : Math.Max(totalMoviesCount, movieItems.Count),
            totalSeriesCount = enforceKidsSafeRatings ? seriesItems.Count : Math.Max(totalSeriesCount, seriesItems.Count),
            totalBooksCount = enforceKidsSafeRatings ? 0 : Math.Max(totalBooksCount, bookItems.Count),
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

    /// <summary>
    /// Returns false only while Jellyfin's first-run Startup Wizard is still incomplete
    /// (<c>IServerConfigurationManager.Configuration.IsStartupWizardCompleted == false</c>).
    /// Fails closed (returns true) if the configuration manager cannot be resolved.
    /// </summary>
    public static bool IsStartupWizardCompleted(IServiceProvider? services)
    {
        if (services == null)
        {
            return true;
        }

        try
        {
            var cfgMgr = services.GetService(typeof(MediaBrowser.Controller.Configuration.IServerConfigurationManager));
            if (cfgMgr == null)
            {
                return true;
            }

            var cfgProp = cfgMgr.GetType().GetProperty("Configuration", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public);
            var serverCfg = cfgProp?.GetValue(cfgMgr);
            var wizProp = serverCfg?.GetType().GetProperty("IsStartupWizardCompleted", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public);
            if (wizProp?.GetValue(serverCfg) is bool completed)
            {
                return completed;
            }
        }
        catch
        {
        }

        return true;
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
}
