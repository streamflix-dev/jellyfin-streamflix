using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Linq.Expressions;
using System.Reflection;
using System.Text.Json.Serialization;
using System.Threading;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;

#if JF1011 || JF12
using JUser = Jellyfin.Database.Implementations.Entities.User;
using JSortBy = Jellyfin.Data.Enums.ItemSortBy;
using JSortOrder = Jellyfin.Database.Implementations.Enums.SortOrder;
#else
using JUser = Jellyfin.Data.Entities.User;
using JSortBy = Jellyfin.Data.Enums.ItemSortBy;
using JSortOrder = Jellyfin.Data.Enums.SortOrder;
#endif

namespace Jellyfin.Plugin.StreamFlix.Services;

public static partial class JellyfinCompat
{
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

            // Jellyfin's LibraryManager.AddUserToQuery skips library scoping when ItemIds is set,
            // so enforce standalone item visibility (parental ratings, tags, and per-user library access) explicitly.
            return IsItemVisibleCompat(item, user)
                && SafeGetItems(libraryManager, checkQuery).Any(x => x != null && x.Id == item.Id);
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
        if (boxSet == null
            || !IsItemAccessibleToUser(libraryManager, boxSet, user, profileAllowedLibIds)
            || (enforceKidsSafeRatings && !string.IsNullOrWhiteSpace(boxSet.OfficialRating) && !IsKidsSafeOfficialRating(boxSet.OfficialRating)))
        {
            return null;
        }

        var hasProfileLibFilter = profileAllowedLibIds != null && profileAllowedLibIds.Count > 0;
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

        // Jellyfin skips per-user library scoping for ParentId queries, so check every BoxSet child individually.
        var children = SafeGetItems(libraryManager, query)
            .Where(it => it != null
                && it.Id != Guid.Empty
                && (!enforceKidsSafeRatings || IsKidsSafeOfficialRating(it.OfficialRating))
                && (hasProfileLibFilter
                    ? IsItemAccessibleToUser(libraryManager, it, user, profileAllowedLibIds)
                    : IsItemVisibleCompat(it, user)))
            .ToList();

        // Unrated BoxSets whose children are all filtered out must not leak adult titles/artwork to Kids profiles.
        if (enforceKidsSafeRatings && children.Count == 0)
        {
            return null;
        }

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

    private static readonly HashSet<string> OfficialRatingCountryPrefixes = new(StringComparer.OrdinalIgnoreCase)
    {
        "US", "USA", "GB", "UK", "CA", "CAN", "AU", "AUS", "NZ",
        "DE", "DEU", "FR", "FRA", "ES", "ESP", "IT", "ITA", "NL", "NLD",
        "BE", "BEL", "CH", "CHE", "AT", "AUT", "SE", "SWE", "NO", "NOR",
        "DK", "DNK", "FI", "FIN", "IE", "IRL", "PT", "PRT", "PL", "POL",
        "CZ", "CZE", "HU", "HUN", "RO", "ROU", "RU", "RUS", "JP", "JPN",
        "KR", "KOR", "CN", "CHN", "TW", "TWN", "HK", "HKG", "SG", "SGP",
        "IN", "IND", "BR", "BRA", "MX", "MEX", "AR", "ARG", "ZA", "ZAF",
        "IL", "ISR", "TR", "TUR", "TH", "THA", "PH", "PHL", "MY", "MYS",
        "ID", "IDN", "UA", "UKR", "GR", "GRC",
    };

    private static readonly string[] OfficialRatingBoardPrefixes =
    {
        "CERTIFICATION", "RATING", "RATED", "MPAA", "BBFC", "OFLC", "CBFC", "EIRIN", "KMRB", "CERT", "MPA", "ACB", "CHV",
    };

    private static readonly HashSet<string> KidsBlockedNormalizedRatings = new(StringComparer.OrdinalIgnoreCase)
    {
        "TV-MA", "NC-17", "PG-13", "TV-14", "R", "X", "XXX", "ADULT", "CAT III",
        "13", "13+", "U/A 13+",
        "14", "14+", "14A", "15", "15+", "15A", "B15", "K-15", "R15", "R15A", "R15+", "MA15+",
        "16", "16+", "A16", "K-16", "R16", "RP16", "NC16", "FSK 16", "U/A 16+",
        "R17", "18", "18+", "18A", "18S", "18L", "18PL", "18SX", "A18", "K-18", "M18", "R18", "R18+", "X18", "X18+", "FSK 18", "A (18+)",
        "19", "R21", "VM14", "VM18",
    };

    private static bool IsProtectedSlashToken(string str, int slashIdx)
    {
        var before1 = slashIdx >= 1 ? char.ToUpperInvariant(str[slashIdx - 1]) : '\0';
        var before2 = slashIdx >= 2 ? str[slashIdx - 2] : '\0';
        var after1 = slashIdx + 1 < str.Length ? char.ToUpperInvariant(str[slashIdx + 1]) : '\0';
        var after2 = slashIdx + 2 < str.Length ? char.ToUpperInvariant(str[slashIdx + 2]) : '\0';
        var after3 = slashIdx + 3 < str.Length ? str[slashIdx + 3] : '\0';
        var wordBefore = before2 == '\0' || !char.IsLetterOrDigit(before2);
        var wordAfter1 = after2 == '\0' || !char.IsLetterOrDigit(after2);
        var wordAfter2 = after3 == '\0' || !char.IsLetterOrDigit(after3);
        if (!wordBefore)
        {
            return false;
        }

        if ((before1 == 'U' && after1 == 'A' && wordAfter1)
            || (before1 == 'N' && (after1 == 'R' || after1 == 'A') && wordAfter1))
        {
            return true;
        }

        return before1 == 'M' && after1 == 'P' && after2 == 'G' && wordAfter2;
    }

    private static List<string> SplitOfficialRatingParts(string str)
    {
        var parts = new List<string>();
        var start = 0;
        var parenDepth = 0;
        for (var i = 0; i < str.Length; i++)
        {
            var ch = str[i];
            if (ch == '(')
            {
                parenDepth++;
            }
            else if (ch == ')')
            {
                if (parenDepth > 0)
                {
                    parenDepth--;
                }
            }
            else if (parenDepth == 0 && (ch is '/' or '|' or ';' or ','))
            {
                if (ch == '/' && IsProtectedSlashToken(str, i))
                {
                    continue;
                }

                parts.Add(str[start..i]);
                start = i + 1;
            }
        }

        parts.Add(str[start..]);
        return parts;
    }

    private static bool IsIndiaAdultRating(string s)
    {
        var sepIdx = s.IndexOfAny(new[] { ':', '-' });
        if (sepIdx is < 2 or > 3)
        {
            return false;
        }

        var prefix = s[..sepIdx].Trim();
        var rest = s[(sepIdx + 1)..].Trim();
        return (prefix.Equals("IN", StringComparison.OrdinalIgnoreCase)
                || prefix.Equals("IND", StringComparison.OrdinalIgnoreCase))
            && rest.Equals("A", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsTvDescriptorSuffix(string suffix)
    {
        if (suffix.Length == 0 || suffix.Length > 5)
        {
            return false;
        }

        foreach (var ch in suffix)
        {
            if (ch is not ('D' or 'L' or 'S' or 'V'))
            {
                return false;
            }
        }

        return true;
    }

    private static string NormalizeSingleOfficialRatingTokenForCheck(string rawPart)
    {
        var s = rawPart.Trim();
        if (s.Length == 0)
        {
            return string.Empty;
        }

        for (var pass = 0; pass < 6 && s.Length > 0; pass++)
        {
            var prev = s;

            if (s.Length >= 2 && s[0] == '(' && s[^1] == ')')
            {
                var unwrapped = s[1..^1].Trim();
                if (unwrapped.Length > 0)
                {
                    s = unwrapped;
                }
            }

            // Preserve India's Adults-only CBFC "IN:A" distinct from Mexico's all-ages "MX:A"
            if (IsIndiaAdultRating(s))
            {
                return "A (18+)";
            }

            // Strip known country code prefix followed by ':' or '-' (never touches TV-*, PG-*, NC-*, MA-*)
            var sepIdx = s.IndexOfAny(new[] { ':', '-' });
            if (sepIdx is >= 2 and <= 3)
            {
                var maybeCountry = s[..sepIdx].Trim();
                var remainder = s[(sepIdx + 1)..].Trim();
                if (remainder.Length > 0 && OfficialRatingCountryPrefixes.Contains(maybeCountry))
                {
                    s = remainder;
                }
            }

            // Strip known board/label prefix ("Rated ", "MPAA: ", "MPAA-", "BBFC:18", etc.)
            foreach (var board in OfficialRatingBoardPrefixes)
            {
                if (s.Length > board.Length
                    && s.StartsWith(board, StringComparison.OrdinalIgnoreCase))
                {
                    var after = s[board.Length..];
                    var trimmedAfter = after.TrimStart();
                    if (trimmedAfter.Length < after.Length && trimmedAfter.Length > 0)
                    {
                        if (trimmedAfter[0] is ':' or '-')
                        {
                            trimmedAfter = trimmedAfter[1..].TrimStart();
                        }

                        if (trimmedAfter.Length > 0)
                        {
                            s = trimmedAfter;
                            break;
                        }
                    }
                    else if (after.Length > 1 && (after[0] is ':' or '-'))
                    {
                        var afterSep = after[1..].TrimStart();
                        if (afterSep.Length > 0)
                        {
                            s = afterSep;
                            break;
                        }
                    }
                }
            }

            if (string.Equals(s, prev, StringComparison.Ordinal))
            {
                break;
            }
        }

        // Only strip trailing parenthetical notes when preceded by real non-separator text
        var openParen = s.LastIndexOf('(');
        if (openParen > 0 && s.EndsWith(')'))
        {
            var beforeParen = s[..openParen].Trim();
            if (beforeParen.Length > 0 && beforeParen[^1] is not (':' or '-'))
            {
                s = beforeParen;
            }
        }

        // Collapse whitespace and trim trailing MPAA reason prose ("PG-13 for ...", "R - Restricted", "R: strong violence")
        var upper = string.Join(" ", s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToUpperInvariant();
        if (upper.Length == 0)
        {
            return string.Empty;
        }

        var forIdx = upper.IndexOf(" FOR ", StringComparison.Ordinal);
        if (forIdx > 0)
        {
            upper = upper[..forIdx].Trim();
        }

        var dashReasonIdx = upper.IndexOf(" - ", StringComparison.Ordinal);
        if (dashReasonIdx > 0)
        {
            upper = upper[..dashReasonIdx].Trim();
        }

        var colonReasonIdx = upper.IndexOf(": ", StringComparison.Ordinal);
        if (colonReasonIdx > 0)
        {
            upper = upper[..colonReasonIdx].Trim();
        }

        // Strip French negative-age prefix ("-16", "-18", "-12")
        if (upper.Length >= 2 && upper[0] == '-' && char.IsDigit(upper[1]))
        {
            upper = upper[1..];
        }

        var compact = upper.Replace(" ", string.Empty, StringComparison.Ordinal).Replace("-", string.Empty, StringComparison.Ordinal);
        if (compact.StartsWith("TVMA", StringComparison.Ordinal) && (compact.Length == 4 || IsTvDescriptorSuffix(compact[4..])))
        {
            return "TV-MA";
        }

        if (compact.StartsWith("TV14", StringComparison.Ordinal) && (compact.Length == 4 || IsTvDescriptorSuffix(compact[4..])))
        {
            return "TV-14";
        }

        if (compact.StartsWith("TVPG", StringComparison.Ordinal) && (compact.Length == 4 || IsTvDescriptorSuffix(compact[4..])))
        {
            return "TV-PG";
        }

        return compact switch
        {
            "PG13" => "PG-13",
            "NC17" => "NC-17",
            "TVG" => "TV-G",
            "TVY" => "TV-Y",
            "TVY7" => "TV-Y7",
            "TVY7FV" => "TV-Y7-FV",
            "MA15+" or "MA15" => "MA15+",
            "R18+" => "R18+",
            "R18" => "R18",
            "R17" => "R17",
            "R15+" => "R15+",
            "X18+" => "X18+",
            "X18" => "X18",
            "NC16" => "NC16",
            "M18" => "M18",
            "K16" => "K-16",
            "K18" => "K-18",
            "FSK16" or "FSK16+" or "FSKAB16" or "FSKAB16+" => "FSK 16",
            "FSK18" or "FSK18+" or "FSKAB18" or "FSKAB18+" => "FSK 18",
            "FSK12" or "FSK12+" or "FSKAB12" or "FSKAB12+" => "FSK 12",
            "FSK6" or "FSK6+" or "FSKAB6" or "FSKAB6+" => "FSK 6",
            "FSK0" or "FSK0+" or "FSKAB0" or "FSKAB0+" => "FSK 0",
            "U/A16+" => "U/A 16+",
            "U/A13+" => "U/A 13+",
            _ => upper,
        };
    }

    internal static bool IsKidsSafeOfficialRating(string? rawRating)
    {
        if (string.IsNullOrWhiteSpace(rawRating))
        {
            return true;
        }

        var normalizedInput = string.Join(" ", rawRating.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        var upper = normalizedInput.ToUpperInvariant();
        if (upper.Contains("TV-MA", StringComparison.Ordinal)
            || upper.Contains("NC-17", StringComparison.Ordinal)
            || upper.Contains("ADULT", StringComparison.Ordinal)
            || upper.Contains("PG-13", StringComparison.Ordinal)
            || upper.Contains("TV-14", StringComparison.Ordinal))
        {
            return false;
        }

        foreach (var rawPart in SplitOfficialRatingParts(normalizedInput))
        {
            var token = NormalizeSingleOfficialRatingTokenForCheck(rawPart);
            if (token.Length == 0)
            {
                continue;
            }

            if (KidsBlockedNormalizedRatings.Contains(token)
                || token.Contains("TV-MA", StringComparison.Ordinal)
                || token.Contains("NC-17", StringComparison.Ordinal)
                || token.Contains("PG-13", StringComparison.Ordinal)
                || token.Contains("TV-14", StringComparison.Ordinal)
                || token.Contains("ADULT", StringComparison.Ordinal))
            {
                return false;
            }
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

#if !JF1011 && !JF12
    private static readonly Lazy<Func<object, object?>?> AuthSessionInfoGetter =
        new(() => BuildAuthenticationSessionInfoGetter(typeof(AuthenticationResult)));

    private static readonly Lazy<Func<object, object, bool>> BaseItemIsVisibleInvoker =
        new(() => BuildIsVisibleInvoker(typeof(BaseItem), typeof(JUser)));
#endif

    /// <summary>Compiles a public <c>SessionInfo</c> getter for <paramref name="authResultType"/>; <see langword="null"/> when unavailable.</summary>
    internal static Func<object, object?>? BuildAuthenticationSessionInfoGetter(Type authResultType)
    {
        try
        {
            var prop = authResultType.GetProperty("SessionInfo", BindingFlags.Public | BindingFlags.Instance);
            if (prop?.GetGetMethod(nonPublic: false) == null || prop.GetIndexParameters().Length != 0)
            {
                return null;
            }

            var param = Expression.Parameter(typeof(object), "authResult");
            var body = Expression.Convert(Expression.Property(Expression.Convert(param, authResultType), prop), typeof(object));
            return Expression.Lambda<Func<object, object?>>(body, param).Compile();
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Compiles a virtual <c>IsVisible</c> invoker: the Jellyfin 10.10+ <c>IsVisible(User, bool skipAllowedTagsCheck)</c>
    /// overload (always passing <see langword="false"/>) or the 10.9 <c>IsVisible(User)</c> overload. Fails closed otherwise.
    /// </summary>
    internal static Func<object, object, bool> BuildIsVisibleInvoker(Type itemType, Type userType)
    {
        try
        {
            var itemParam = Expression.Parameter(typeof(object), "item");
            var userParam = Expression.Parameter(typeof(object), "user");
            var typedItem = Expression.Convert(itemParam, itemType);
            var typedUser = Expression.Convert(userParam, userType);

            var call = FindIsVisible(userType, typeof(bool)) is { } twoArg
                ? Expression.Call(typedItem, twoArg, typedUser, Expression.Constant(false))
                : FindIsVisible(userType) is { } oneArg
                    ? Expression.Call(typedItem, oneArg, typedUser)
                    : null;
            if (call != null)
            {
                return Expression.Lambda<Func<object, object, bool>>(call, itemParam, userParam).Compile();
            }
        }
        catch
        {
            // Fail closed below.
        }

        return static (_, _) => false;

        MethodInfo? FindIsVisible(params Type[] parameterTypes)
        {
            var method = itemType.GetMethod("IsVisible", BindingFlags.Public | BindingFlags.Instance, binder: null, types: parameterTypes, modifiers: null);
            return method?.ReturnType == typeof(bool) ? method : null;
        }
    }

    /// <summary>
    /// Reads <see cref="AuthenticationResult.SessionInfo"/> safely across Jellyfin 10.9
    /// (<c>SessionInfo</c>) and 10.10+ (<c>SessionInfoDto</c>) without baking the 10.9 return type
    /// into <c>jf109</c> IL.
    /// </summary>
    public static object? GetAuthenticationSessionInfoCompat(AuthenticationResult? authResult)
    {
        if (authResult == null)
        {
            return null;
        }

#if JF1011 || JF12
        return authResult.SessionInfo;
#else
        try
        {
            return AuthSessionInfoGetter.Value?.Invoke(authResult);
        }
        catch
        {
            return null;
        }
#endif
    }

    /// <summary>
    /// Invokes <see cref="BaseItem.IsVisibleStandalone"/> and <see cref="BaseItem.IsVisible"/> safely across Jellyfin
    /// 10.9 (1-arg) and 10.10+ (2-arg with optional <c>skipAllowedTagsCheck</c>) without emitting a 10.9-only
    /// <c>MemberRef</c> in <c>jf109</c>. Enforces both per-user library folder access and parental ratings/tags,
    /// failing closed (<see langword="false"/>) when inputs are null, no matching signature is found, or the check throws.
    /// </summary>
    public static bool IsItemVisibleCompat(BaseItem? item, JUser? user)
    {
        if (item == null || user == null)
        {
            return false;
        }

        try
        {
            // BaseItem.IsVisible(user) only checks parental ratings and tags;
            // BaseItem.IsVisibleStandalone(user) also enforces Jellyfin per-user library folder access.
            if (!item.IsVisibleStandalone(user))
            {
                return false;
            }

#if JF1011 || JF12
            return item.IsVisible(user);
#else
            return BaseItemIsVisibleInvoker.Value(item, user);
#endif
        }
        catch
        {
            return false;
        }
    }

    public static void SaveUserDataCompat(
        IUserDataManager userDataManager,
        JUser user,
        BaseItem item,
        UserItemData userData,
        UserDataSaveReason reason,
        CancellationToken cancellationToken = default)
    {
        // SaveUserData(User, ...) exists across Jellyfin 10.9, 10.10, 10.11, and 12.x
        // (the legacy SaveUserData(Guid, ...) overload was removed in Jellyfin 10.10).
        userDataManager.SaveUserData(user, item, userData, reason, cancellationToken);
        InvalidateSeriesUnplayedCacheForUser(user?.Id ?? Guid.Empty);
    }

    private static int StableDailySeed(Guid id)
    {
        var dayBucket = (int)(DateTime.UtcNow.Ticks / TimeSpan.TicksPerDay);
        return unchecked(id.GetHashCode() ^ (dayBucket * 7919));
    }
}
