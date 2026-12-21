using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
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

    internal sealed record CompactMediaSpecs(
        string? Res,
        string? Hdr,
        string? Audio);

    internal sealed record MediaStreamSpecInput(
        string Type,
        int? Width,
        int? Height,
        string? VideoRange,
        string? VideoRangeType,
        string? VideoDoViTitle,
        int? DvProfile,
        string? Codec,
        string? Profile,
        string? Title,
        string? DisplayTitle,
        string? AudioSpatialFormat,
        int? Channels);

    private static readonly Regex HdrWordRegex = new(@"\bHDR\b", RegexOptions.Compiled, TimeSpan.FromMilliseconds(150));
    private static readonly Regex DtsMaWordRegex = new(@"\b(MA|HRA)\b", RegexOptions.Compiled, TimeSpan.FromMilliseconds(150));

    private static readonly PropertyInfo? MsPropType = typeof(MediaStream).GetProperty("Type", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropWidth = typeof(MediaStream).GetProperty("Width", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropHeight = typeof(MediaStream).GetProperty("Height", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropVideoRange = typeof(MediaStream).GetProperty("VideoRange", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropVideoRangeType = typeof(MediaStream).GetProperty("VideoRangeType", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropVideoDoViTitle = typeof(MediaStream).GetProperty("VideoDoViTitle", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropDvProfile = typeof(MediaStream).GetProperty("DvProfile", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropCodec = typeof(MediaStream).GetProperty("Codec", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropProfile = typeof(MediaStream).GetProperty("Profile", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropTitle = typeof(MediaStream).GetProperty("Title", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropDisplayTitle = typeof(MediaStream).GetProperty("DisplayTitle", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropAudioSpatialFormat = typeof(MediaStream).GetProperty("AudioSpatialFormat", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? MsPropChannels = typeof(MediaStream).GetProperty("Channels", BindingFlags.Public | BindingFlags.Instance);
    private static readonly MethodInfo? BaseItemGetMediaStreamsMethod = typeof(BaseItem).GetMethod("GetMediaStreams", BindingFlags.Public | BindingFlags.Instance, null, Type.EmptyTypes, null);
    private static readonly MethodInfo? UserDataGetDtoMethod = typeof(IUserDataManager).GetMethod("GetUserDataDto", BindingFlags.Public | BindingFlags.Instance, null, new[] { typeof(BaseItem), typeof(JUser) }, null);
    private static readonly PropertyInfo? UserDataDtoUnplayedCountProp = UserDataGetDtoMethod?.ReturnType.GetProperty("UnplayedItemCount", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? BaseItemDateModifiedProp = typeof(BaseItem).GetProperty("DateModified", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? BaseItemDateLastRefreshedProp = typeof(BaseItem).GetProperty("DateLastRefreshed", BindingFlags.Public | BindingFlags.Instance);
    private static readonly PropertyInfo? BaseItemEtagProp = typeof(BaseItem).GetProperty("ETag", BindingFlags.Public | BindingFlags.Instance);

    internal readonly record struct MediaSpecsCacheKey(Guid ItemId, long ModifiedTicks, long RefreshedTicks, string ETag, int Width, int Height);

    internal readonly record struct SeriesUnplayedCacheKey(Guid UserId, Guid SeriesId);

    internal sealed class BoundedTtlCache<TKey, TValue>
        where TKey : notnull
    {
        private readonly record struct CacheEntry(TValue Value, long ExpiresAtUtcTicks);

        private readonly ConcurrentDictionary<TKey, CacheEntry> _entries = new();
        private readonly object _pruneLock = new();
        private readonly int _maxEntries;
        private readonly TimeSpan _ttl;

        public BoundedTtlCache(int maxEntries, TimeSpan ttl)
        {
            _maxEntries = Math.Max(1, maxEntries);
            _ttl = ttl > TimeSpan.Zero ? ttl : TimeSpan.FromSeconds(1);
        }

        public int Count => _entries.Count;

        public bool TryGet(TKey key, DateTimeOffset nowUtc, out TValue value)
        {
            if (_entries.TryGetValue(key, out var entry))
            {
                if (entry.ExpiresAtUtcTicks > nowUtc.UtcTicks)
                {
                    value = entry.Value;
                    return true;
                }

                _entries.TryRemove(new KeyValuePair<TKey, CacheEntry>(key, entry));
            }

            value = default!;
            return false;
        }

        public void Set(TKey key, TValue value, DateTimeOffset nowUtc)
        {
            var nowTicks = nowUtc.UtcTicks;
            if (_entries.Count >= _maxEntries && !_entries.ContainsKey(key))
            {
                PruneIfNeeded(nowTicks);
            }

            var expiresAt = nowTicks <= long.MaxValue - _ttl.Ticks ? nowTicks + _ttl.Ticks : long.MaxValue;
            _entries[key] = new CacheEntry(value, expiresAt);
        }

        public void RemoveWhere(Func<TKey, bool> predicate)
        {
            foreach (var kv in _entries)
            {
                if (predicate(kv.Key))
                {
                    _entries.TryRemove(kv.Key, out _);
                }
            }
        }

        public void Clear() => _entries.Clear();

        private void PruneIfNeeded(long nowTicks)
        {
            lock (_pruneLock)
            {
                if (_entries.Count < _maxEntries)
                {
                    return;
                }

                foreach (var kv in _entries)
                {
                    if (kv.Value.ExpiresAtUtcTicks <= nowTicks)
                    {
                        _entries.TryRemove(kv);
                    }
                }

                if (_entries.Count < _maxEntries)
                {
                    return;
                }

                var toEvict = Math.Max(1, _maxEntries / 4);
                var oldest = _entries
                    .OrderBy(kv => kv.Value.ExpiresAtUtcTicks)
                    .Take(toEvict)
                    .ToList();
                foreach (var oldEntry in oldest)
                {
                    _entries.TryRemove(oldEntry);
                }
            }
        }
    }

    internal const int MaxHubMediaSpecsCacheEntries = 2048;
    internal const int MaxHubSeriesUnplayedCacheEntries = 2048;
    internal static readonly TimeSpan HubMediaSpecsCacheTtl = TimeSpan.FromMinutes(10);
    internal static readonly TimeSpan HubSeriesUnplayedCacheTtl = TimeSpan.FromSeconds(20);

    internal static readonly BoundedTtlCache<MediaSpecsCacheKey, CompactMediaSpecs?> MediaSpecsTtlCache =
        new(MaxHubMediaSpecsCacheEntries, HubMediaSpecsCacheTtl);

    internal static readonly BoundedTtlCache<SeriesUnplayedCacheKey, int?> SeriesUnplayedTtlCache =
        new(MaxHubSeriesUnplayedCacheEntries, HubSeriesUnplayedCacheTtl);

    private static readonly ConditionalWeakTable<IUserDataManager, object> UserDataSavedHookedInstances = new();
    private static readonly object UserDataHookLock = new();
    private static readonly MethodInfo? GenericUserDataSavedHandlerMethod =
        typeof(JellyfinCompat).GetMethod(nameof(OnUserDataSavedCompat), BindingFlags.NonPublic | BindingFlags.Static);

    internal static void EnsureUserDataSavedHookRegistered(IUserDataManager? userDataManager)
    {
        if (userDataManager == null || GenericUserDataSavedHandlerMethod == null)
        {
            return;
        }

        lock (UserDataHookLock)
        {
            if (UserDataSavedHookedInstances.TryGetValue(userDataManager, out _))
            {
                return;
            }

            try
            {
                var ev = typeof(IUserDataManager).GetEvent("UserDataSaved", BindingFlags.Public | BindingFlags.Instance)
                    ?? userDataManager.GetType().GetEvent("UserDataSaved", BindingFlags.Public | BindingFlags.Instance);
                var handlerType = ev?.EventHandlerType;
                if (ev == null || handlerType == null || !handlerType.IsGenericType)
                {
                    return;
                }

                var args = handlerType.GetGenericArguments();
                if (args.Length != 1)
                {
                    return;
                }

                var closedMethod = GenericUserDataSavedHandlerMethod.MakeGenericMethod(args[0]);
                var del = Delegate.CreateDelegate(handlerType, closedMethod, throwOnBindFailure: false);
                if (del != null)
                {
                    ev.AddEventHandler(userDataManager, del);
                    UserDataSavedHookedInstances.Add(userDataManager, del);
                }
            }
            catch
            {
                // Ignore if runtime Jellyfin build alters event signature; short 20s TTL still bounds staleness.
            }
        }
    }

    private static class UserDataSavedArgsAccessor<TArgs>
    {
        public static readonly PropertyInfo? UserIdProp =
            typeof(TArgs).GetProperty("UserId", BindingFlags.Public | BindingFlags.Instance);
    }

    private static void OnUserDataSavedCompat<TArgs>(object? sender, TArgs e)
    {
        if (e == null)
        {
            return;
        }

        try
        {
            var raw = UserDataSavedArgsAccessor<TArgs>.UserIdProp?.GetValue(e);
            if (raw is Guid uid && uid != Guid.Empty)
            {
                InvalidateSeriesUnplayedCacheForUser(uid);
            }
        }
        catch
        {
            // Never let a cache invalidation hook disrupt Jellyfin's UserDataSaved pipeline.
        }
    }

    internal static void InvalidateSeriesUnplayedCacheForUser(Guid userId)
    {
        if (userId == Guid.Empty)
        {
            return;
        }

        SeriesUnplayedTtlCache.RemoveWhere(k => k.UserId == userId);
    }

    internal static void ResetHubBootstrapCachesForTests()
    {
        MediaSpecsTtlCache.Clear();
        SeriesUnplayedTtlCache.Clear();
    }

    private static long ReadDateUtcTicksCompat(object target, PropertyInfo? prop)
    {
        if (prop == null)
        {
            return 0L;
        }

        try
        {
            var raw = prop.GetValue(target);
            if (raw is DateTime dt)
            {
                return dt == default ? 0L : dt.ToUniversalTime().Ticks;
            }

            if (raw is DateTimeOffset dto)
            {
                return dto.UtcTicks;
            }
        }
        catch
        {
            // Ignore reflection mismatch
        }

        return 0L;
    }

    private static MediaSpecsCacheKey BuildMediaSpecsCacheKey(BaseItem item)
    {
        var modTicks = ReadDateUtcTicksCompat(item, BaseItemDateModifiedProp);
        var refTicks = ReadDateUtcTicksCompat(item, BaseItemDateLastRefreshedProp);
        var etag = ReadStringCompat(item, BaseItemEtagProp) ?? string.Empty;
        if (etag.Length > 64)
        {
            etag = etag.Substring(0, 64);
        }

        return new MediaSpecsCacheKey(item.Id, modTicks, refTicks, etag, item.Width, item.Height);
    }

    private static int? ReadNullableInt(object target, PropertyInfo? prop)
    {
        if (prop == null)
        {
            return null;
        }

        try
        {
            var raw = prop.GetValue(target);
            return raw is int i ? i : (raw != null ? Convert.ToInt32(raw, CultureInfo.InvariantCulture) : null);
        }
        catch
        {
            return null;
        }
    }

    private static string? ReadStringCompat(object target, PropertyInfo? prop)
    {
        if (prop == null)
        {
            return null;
        }

        try
        {
            var raw = prop.GetValue(target);
            return raw?.ToString();
        }
        catch
        {
            return null;
        }
    }

    internal static CompactMediaSpecs? ParseCompactMediaSpecs(IEnumerable<MediaStreamSpecInput>? streams, int? fallbackWidth = null, int? fallbackHeight = null)
    {
        MediaStreamSpecInput? primaryVideo = null;
        var audioTier = 0;
        string? audioLabel = null;
        var maxChannels = 0;

        if (streams != null)
        {
            foreach (var s in streams)
            {
                if (s == null)
                {
                    continue;
                }

                if (string.Equals(s.Type, "Video", StringComparison.OrdinalIgnoreCase))
                {
                    var codecLow = (s.Codec ?? string.Empty).Trim().ToLowerInvariant();
                    var isAttachedPic = codecLow is "mjpeg" or "png" or "webp" or "bmp" or "gif";
                    if (primaryVideo == null)
                    {
                        primaryVideo = s;
                    }
                    else
                    {
                        var curCodecLow = (primaryVideo.Codec ?? string.Empty).Trim().ToLowerInvariant();
                        var curAttachedPic = curCodecLow is "mjpeg" or "png" or "webp" or "bmp" or "gif";
                        if (curAttachedPic && !isAttachedPic)
                        {
                            primaryVideo = s;
                        }
                        else if (!isAttachedPic && ((s.Width ?? 0) > (primaryVideo.Width ?? 0) || (s.Height ?? 0) > (primaryVideo.Height ?? 0)))
                        {
                            primaryVideo = s;
                        }
                    }
                }
                else if (string.Equals(s.Type, "Audio", StringComparison.OrdinalIgnoreCase))
                {
                    var ch = s.Channels ?? 0;
                    if (ch > maxChannels)
                    {
                        maxChannels = ch;
                    }

                    var spatialUp = (s.AudioSpatialFormat ?? string.Empty).ToUpperInvariant();
                    var codecUp = (s.Codec ?? string.Empty).ToUpperInvariant();
                    var profileUp = (s.Profile ?? string.Empty).ToUpperInvariant();
                    var textUp = string.Concat(s.DisplayTitle ?? string.Empty, " ", s.Title ?? string.Empty, " ", profileUp, " ", codecUp).ToUpperInvariant();

                    if (spatialUp.Contains("ATMOS", StringComparison.Ordinal) || textUp.Contains("ATMOS", StringComparison.Ordinal))
                    {
                        if (audioTier < 6)
                        {
                            audioTier = 6;
                            audioLabel = "ATMOS";
                        }
                    }
                    else if (spatialUp.Contains("DTSX", StringComparison.Ordinal)
                        || textUp.Contains("DTS:X", StringComparison.Ordinal)
                        || textUp.Contains("DTS-X", StringComparison.Ordinal)
                        || textUp.Contains("DTSX", StringComparison.Ordinal))
                    {
                        if (audioTier < 5)
                        {
                            audioTier = 5;
                            audioLabel = "DTS:X";
                        }
                    }
                    else if (textUp.Contains("TRUEHD", StringComparison.Ordinal))
                    {
                        if (audioTier < 4)
                        {
                            audioTier = 4;
                            audioLabel = "TRUEHD";
                        }
                    }
                    else if (textUp.Contains("DTS-HD", StringComparison.Ordinal)
                        || textUp.Contains("DTSHD", StringComparison.Ordinal)
                        || textUp.Contains("DTS-MA", StringComparison.Ordinal)
                        || textUp.Contains("DTS:HD", StringComparison.Ordinal)
                        || (codecUp.Contains("DTS", StringComparison.Ordinal) && DtsMaWordRegex.IsMatch(profileUp)))
                    {
                        if (audioTier < 3)
                        {
                            audioTier = 3;
                            audioLabel = "DTS-HD";
                        }
                    }
                }
            }
        }

        if (audioTier == 0)
        {
            if (maxChannels >= 8)
            {
                audioLabel = "7.1";
            }
            else if (maxChannels >= 6)
            {
                audioLabel = "5.1";
            }
        }

        string? resLabel = null;
        string? hdrLabel = null;

        var vw = primaryVideo?.Width ?? fallbackWidth ?? 0;
        var vh = primaryVideo?.Height ?? fallbackHeight ?? 0;
        var vTitleUp = string.Concat(primaryVideo?.DisplayTitle ?? string.Empty, " ", primaryVideo?.Title ?? string.Empty).ToUpperInvariant();

        if (vw >= 7200 || vh >= 4200 || vTitleUp.Contains("8K", StringComparison.Ordinal) || vTitleUp.Contains("4320P", StringComparison.Ordinal))
        {
            resLabel = "8K";
        }
        else if (vw >= 3800 || vh >= 2100 || vTitleUp.Contains("4K", StringComparison.Ordinal) || vTitleUp.Contains("2160P", StringComparison.Ordinal))
        {
            resLabel = "4K";
        }
        else if (vw >= 2500 || vh >= 1400 || vTitleUp.Contains("1440P", StringComparison.Ordinal))
        {
            resLabel = "1440p";
        }
        else if (vw >= 1900 || vh >= 1040 || vTitleUp.Contains("1080P", StringComparison.Ordinal))
        {
            resLabel = "HD";
        }

        if (primaryVideo != null)
        {
            var rangeText = string.Concat(
                primaryVideo.VideoRangeType ?? string.Empty,
                " ",
                primaryVideo.VideoRange ?? string.Empty,
                " ",
                primaryVideo.VideoDoViTitle ?? string.Empty,
                " ",
                vTitleUp).ToUpperInvariant();

            if ((primaryVideo.DvProfile ?? 0) > 0
                || !string.IsNullOrWhiteSpace(primaryVideo.VideoDoViTitle)
                || rangeText.Contains("DOVI", StringComparison.Ordinal)
                || rangeText.Contains("DOLBY VISION", StringComparison.Ordinal))
            {
                hdrLabel = "DV";
            }
            else if (rangeText.Contains("HDR10+", StringComparison.Ordinal) || rangeText.Contains("HDR10PLUS", StringComparison.Ordinal))
            {
                hdrLabel = "HDR10+";
            }
            else if (rangeText.Contains("HDR10", StringComparison.Ordinal))
            {
                hdrLabel = "HDR10";
            }
            else if (rangeText.Contains("HLG", StringComparison.Ordinal))
            {
                hdrLabel = "HLG";
            }
            else if (HdrWordRegex.IsMatch(rangeText) && !rangeText.Contains("SDR", StringComparison.Ordinal))
            {
                hdrLabel = "HDR";
            }
        }

        if (resLabel == null && hdrLabel == null && audioLabel == null)
        {
            return null;
        }

        return new CompactMediaSpecs(resLabel, hdrLabel, audioLabel);
    }

    private static CompactMediaSpecs? ExtractCompactMediaSpecs(
        BaseItem item,
        string typeName,
        IMediaSourceManager? mediaSourceManager,
        Dictionary<Guid, CompactMediaSpecs?>? cache)
    {
        if (item == null || item.Id == Guid.Empty || (typeName != "Movie" && typeName != "Episode" && typeName != "Video"))
        {
            return null;
        }

        if (cache != null && cache.TryGetValue(item.Id, out var cached))
        {
            return cached;
        }

        var nowUtc = DateTimeOffset.UtcNow;
        var ttlKey = BuildMediaSpecsCacheKey(item);
        if (MediaSpecsTtlCache.TryGet(ttlKey, nowUtc, out var ttlCached))
        {
            if (cache != null)
            {
                cache[item.Id] = ttlCached;
            }

            return ttlCached;
        }

        CompactMediaSpecs? result = null;
        try
        {
            IEnumerable? rawStreams = null;
            if (mediaSourceManager != null)
            {
                rawStreams = mediaSourceManager.GetMediaStreams(item.Id);
            }
            else if (BaseItemGetMediaStreamsMethod != null)
            {
                rawStreams = BaseItemGetMediaStreamsMethod.Invoke(item, null) as IEnumerable;
            }

            List<MediaStreamSpecInput>? inputs = null;
            if (rawStreams != null)
            {
                inputs = new List<MediaStreamSpecInput>();
                foreach (var st in rawStreams)
                {
                    if (st == null)
                    {
                        continue;
                    }

                    inputs.Add(new MediaStreamSpecInput(
                        Type: ReadStringCompat(st, MsPropType) ?? string.Empty,
                        Width: ReadNullableInt(st, MsPropWidth),
                        Height: ReadNullableInt(st, MsPropHeight),
                        VideoRange: ReadStringCompat(st, MsPropVideoRange),
                        VideoRangeType: ReadStringCompat(st, MsPropVideoRangeType),
                        VideoDoViTitle: ReadStringCompat(st, MsPropVideoDoViTitle),
                        DvProfile: ReadNullableInt(st, MsPropDvProfile),
                        Codec: ReadStringCompat(st, MsPropCodec),
                        Profile: ReadStringCompat(st, MsPropProfile),
                        Title: ReadStringCompat(st, MsPropTitle),
                        DisplayTitle: ReadStringCompat(st, MsPropDisplayTitle),
                        AudioSpatialFormat: ReadStringCompat(st, MsPropAudioSpatialFormat),
                        Channels: ReadNullableInt(st, MsPropChannels)));
                }
            }

            result = ParseCompactMediaSpecs(inputs, item.Width > 0 ? item.Width : null, item.Height > 0 ? item.Height : null);
            MediaSpecsTtlCache.Set(ttlKey, result, nowUtc);
        }
        catch
        {
            result = null;
        }

        if (cache != null)
        {
            cache[item.Id] = result;
        }

        return result;
    }

    private static int? GetSeriesUnplayedCountCompat(
        Series series,
        JUser user,
        IUserDataManager userDataManager,
        ILibraryManager libraryManager,
        Dictionary<Guid, int?>? cache)
    {
        if (series.Id == Guid.Empty || user == null || user.Id == Guid.Empty)
        {
            return null;
        }

        if (cache != null && cache.TryGetValue(series.Id, out var cached))
        {
            return cached;
        }

        var nowUtc = DateTimeOffset.UtcNow;
        var ttlKey = new SeriesUnplayedCacheKey(user.Id, series.Id);
        if (SeriesUnplayedTtlCache.TryGet(ttlKey, nowUtc, out var ttlCached))
        {
            if (cache != null)
            {
                cache[series.Id] = ttlCached;
            }

            return ttlCached;
        }

        int? count = null;
        var resolvedCleanly = false;
        try
        {
            if (UserDataGetDtoMethod != null)
            {
                var dto = UserDataGetDtoMethod.Invoke(userDataManager, new object[] { series, user });
                if (dto != null)
                {
                    var prop = UserDataDtoUnplayedCountProp ?? dto.GetType().GetProperty("UnplayedItemCount", BindingFlags.Public | BindingFlags.Instance);
                    var val = prop?.GetValue(dto);
                    if (val is int i && i >= 0)
                    {
                        count = i;
                        resolvedCleanly = true;
                    }
                }
            }

            if (count == null && (cache == null || cache.Count < 48))
            {
                var unplayedQuery = new InternalItemsQuery(user)
                {
                    Recursive = true,
                    AncestorIds = new[] { series.Id },
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    IsPlayed = false,
                };
                var computed = SafeGetCount(libraryManager, unplayedQuery);
                if (computed >= 0)
                {
                    count = computed;
                    resolvedCleanly = true;
                }
            }
        }
        catch
        {
            count = null;
            resolvedCleanly = false;
        }

        if (resolvedCleanly)
        {
            SeriesUnplayedTtlCache.Set(ttlKey, count, nowUtc);
        }

        if (cache != null)
        {
            cache[series.Id] = count;
        }

        return count;
    }

    private static object MapItemSummaryDto(
        BaseItem item,
        JUser user,
        IUserDataManager userDataManager,
        ILibraryManager libraryManager,
        string serverId,
        IMediaSourceManager? mediaSourceManager = null,
        Dictionary<Guid, CompactMediaSpecs?>? mediaSpecsCache = null,
        Dictionary<Guid, int?>? seriesUnplayedCache = null)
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
        var compactSpecs = ExtractCompactMediaSpecs(item, typeName, mediaSourceManager, mediaSpecsCache);
        int? unplayedItemCount = item is Series serForCount
            ? GetSeriesUnplayedCountCompat(serForCount, user, userDataManager, libraryManager, seriesUnplayedCache)
            : null;

        return new
        {
            Id = item.Id.ToString("N"),
            ServerId = serverId,
            Name = item.Name ?? string.Empty,
            Type = typeName,
            Container = containerFormat,
            MediaSpecs = compactSpecs != null
                ? new
                {
                    res = compactSpecs.Res,
                    hdr = compactSpecs.Hdr,
                    audio = compactSpecs.Audio,
                }
                : null,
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
                UnplayedItemCount = unplayedItemCount,
            },
        };
    }

    internal static IReadOnlyList<string> GetConfiguredLibraryRootPaths(ILibraryManager? libraryManager)
    {
        var roots = new List<string>();
        if (libraryManager == null)
        {
            return roots;
        }

        try
        {
            var method = libraryManager.GetType().GetMethod("GetVirtualFolders", Type.EmptyTypes)
                ?? libraryManager.GetType().GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance)
                    .FirstOrDefault(m => string.Equals(m.Name, "GetVirtualFolders", StringComparison.Ordinal)
                        && m.GetParameters().All(p => p.IsOptional));
            if (method == null)
            {
                return roots;
            }

            var parameters = method.GetParameters();
            var args = parameters.Length == 0
                ? null
                : parameters.Select(p => p.HasDefaultValue ? p.DefaultValue : null).ToArray();
            if (method.Invoke(libraryManager, args) is not System.Collections.IEnumerable folders)
            {
                return roots;
            }

            var seen = new HashSet<string>(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);
            foreach (var folder in folders)
            {
                if (folder == null)
                {
                    continue;
                }

                var locProp = folder.GetType().GetProperty("Locations", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
                if (locProp?.GetValue(folder) is not System.Collections.IEnumerable locations)
                {
                    continue;
                }

                foreach (var locObj in locations)
                {
                    var loc = (locObj as string)?.Trim();
                    if (!string.IsNullOrEmpty(loc) && seen.Add(loc))
                    {
                        roots.Add(loc);
                    }
                }
            }
        }
        catch
        {
            // Return whatever roots were resolved safely.
        }

        return roots;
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
