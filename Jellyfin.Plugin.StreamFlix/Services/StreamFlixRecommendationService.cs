using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Thread-safe, bounded atomic JSON store for in-household "Recommend to Profile" sharing.
/// Stores strictly non-sensitive metadata (profile display labels, Jellyfin item IDs, and short notes).
/// </summary>
public static class StreamFlixRecommendationService
{
    public const int MaxPerRecipient = 30;
    public const int MaxTotalEntries = 200;
    public const int MaxNoteLength = 180;

    private static readonly object StoreLock = new();
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false,
        PropertyNameCaseInsensitive = true,
    };

    private static readonly Regex SafeHexColorRegex = new(@"^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));
    private static readonly Regex ControlCharsRegex = new(@"[\x00-\x1F\x7F]+", RegexOptions.Compiled, TimeSpan.FromMilliseconds(250));

    private static List<RecommendationEntry>? _cache;
    private static string? _loadedPath;

    public sealed class RecommendationEntry
    {
        [JsonPropertyName("id")]
        public string Id { get; set; } = string.Empty;

        [JsonPropertyName("fromProfileId")]
        public string FromProfileId { get; set; } = string.Empty;

        [JsonPropertyName("fromProfileName")]
        public string FromProfileName { get; set; } = string.Empty;

        [JsonPropertyName("fromAvatarEmoji")]
        public string FromAvatarEmoji { get; set; } = "🎬";

        [JsonPropertyName("fromAvatarColorHex")]
        public string FromAvatarColorHex { get; set; } = "#E50914";

        [JsonPropertyName("toProfileId")]
        public string ToProfileId { get; set; } = string.Empty;

        [JsonPropertyName("itemId")]
        public string ItemId { get; set; } = string.Empty;

        [JsonPropertyName("itemName")]
        public string ItemName { get; set; } = string.Empty;

        [JsonPropertyName("itemType")]
        public string ItemType { get; set; } = string.Empty;

        [JsonPropertyName("note")]
        public string Note { get; set; } = string.Empty;

        [JsonPropertyName("createdAtUtc")]
        public string CreatedAtUtc { get; set; } = string.Empty;

        [JsonPropertyName("read")]
        public bool Read { get; set; }
    }

    public static IReadOnlyList<RecommendationEntry> ListForRecipient(string? storePath, string recipientProfileId)
    {
        if (string.IsNullOrWhiteSpace(recipientProfileId))
        {
            return Array.Empty<RecommendationEntry>();
        }

        lock (StoreLock)
        {
            var list = EnsureLoadedNoLock(storePath);
            return list
                .Where(e => string.Equals(e.ToProfileId, recipientProfileId, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(e => e.CreatedAtUtc, StringComparer.Ordinal)
                .Select(Clone)
                .ToList();
        }
    }

    public static RecommendationEntry AddOrUpdate(
        string? storePath,
        string fromProfileId,
        string fromProfileName,
        string fromAvatarEmoji,
        string fromAvatarColorHex,
        string toProfileId,
        string itemId,
        string itemName,
        string itemType,
        string? rawNote)
    {
        var cleanFromId = CleanText(fromProfileId, 64);
        var cleanToId = CleanText(toProfileId, 64);
        var cleanItemId = StreamFlixWatchPartyService.NormalizeGuidId(itemId);
        var cleanNote = CleanText(rawNote, MaxNoteLength);

        lock (StoreLock)
        {
            var list = EnsureLoadedNoLock(storePath);

            // Replace any existing recommendation for the same sender + recipient + item so repeats refresh cleanly.
            list.RemoveAll(e =>
                string.Equals(e.FromProfileId, cleanFromId, StringComparison.OrdinalIgnoreCase)
                && string.Equals(e.ToProfileId, cleanToId, StringComparison.OrdinalIgnoreCase)
                && string.Equals(e.ItemId, cleanItemId, StringComparison.OrdinalIgnoreCase));

            var entry = new RecommendationEntry
            {
                Id = "rec_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant(),
                FromProfileId = cleanFromId,
                FromProfileName = CleanText(fromProfileName, 40) is { Length: > 0 } n ? n : "Household",
                FromAvatarEmoji = CleanText(fromAvatarEmoji, 8) is { Length: > 0 } em ? em : "🎬",
                FromAvatarColorHex = SanitizeColor(fromAvatarColorHex),
                ToProfileId = cleanToId,
                ItemId = cleanItemId,
                ItemName = CleanText(itemName, 140),
                ItemType = CleanText(itemType, 32),
                Note = cleanNote,
                CreatedAtUtc = DateTimeOffset.UtcNow.ToString("O"),
                Read = false,
            };

            list.Insert(0, entry);

            // Enforce per-recipient cap
            var recipientEntries = list
                .Where(e => string.Equals(e.ToProfileId, cleanToId, StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (recipientEntries.Count > MaxPerRecipient)
            {
                var overflow = new HashSet<string>(recipientEntries.Skip(MaxPerRecipient).Select(e => e.Id), StringComparer.Ordinal);
                list.RemoveAll(e => overflow.Contains(e.Id));
            }

            // Enforce global cap
            if (list.Count > MaxTotalEntries)
            {
                list.RemoveRange(MaxTotalEntries, list.Count - MaxTotalEntries);
            }

            PersistNoLock(storePath, list);
            return Clone(entry);
        }
    }

    public static bool MarkRead(string? storePath, string recipientProfileId, string? recommendationId, bool markAll = false)
    {
        if (string.IsNullOrWhiteSpace(recipientProfileId))
        {
            return false;
        }

        lock (StoreLock)
        {
            var list = EnsureLoadedNoLock(storePath);
            var changed = false;
            foreach (var e in list)
            {
                if (!string.Equals(e.ToProfileId, recipientProfileId, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (markAll || string.Equals(e.Id, recommendationId, StringComparison.Ordinal))
                {
                    if (!e.Read)
                    {
                        e.Read = true;
                        changed = true;
                    }
                }
            }

            if (changed)
            {
                PersistNoLock(storePath, list);
            }

            return changed;
        }
    }

    public static bool Delete(string? storePath, string recipientProfileId, string recommendationId, bool allowAnyRecipient = false)
    {
        if (string.IsNullOrWhiteSpace(recommendationId))
        {
            return false;
        }

        lock (StoreLock)
        {
            var list = EnsureLoadedNoLock(storePath);
            var removed = list.RemoveAll(e =>
                string.Equals(e.Id, recommendationId, StringComparison.Ordinal)
                && (allowAnyRecipient || string.Equals(e.ToProfileId, recipientProfileId, StringComparison.OrdinalIgnoreCase)));
            if (removed > 0)
            {
                PersistNoLock(storePath, list);
                return true;
            }

            return false;
        }
    }

    internal static void ResetInMemoryCacheForTests()
    {
        lock (StoreLock)
        {
            _cache = null;
            _loadedPath = null;
        }
    }

    private static List<RecommendationEntry> EnsureLoadedNoLock(string? storePath)
    {
        if (_cache != null && string.Equals(_loadedPath, storePath, StringComparison.Ordinal))
        {
            return _cache;
        }

        _loadedPath = storePath;
        _cache = new List<RecommendationEntry>();
        if (string.IsNullOrWhiteSpace(storePath) || !File.Exists(storePath))
        {
            return _cache;
        }

        try
        {
            var json = File.ReadAllText(storePath);
            var parsed = JsonSerializer.Deserialize<List<RecommendationEntry>>(json, JsonOptions);
            if (parsed != null)
            {
                _cache = parsed.Where(e => e != null && !string.IsNullOrWhiteSpace(e.Id) && !string.IsNullOrWhiteSpace(e.ItemId)).Take(MaxTotalEntries).ToList();
                foreach (var e in _cache)
                {
                    e.FromAvatarColorHex = SanitizeColor(e.FromAvatarColorHex);
                }
            }
        }
        catch
        {
            _cache = new List<RecommendationEntry>();
        }

        return _cache;
    }

    private static void PersistNoLock(string? storePath, List<RecommendationEntry> list)
    {
        if (string.IsNullOrWhiteSpace(storePath))
        {
            return;
        }

        var tmp = storePath + ".tmp." + Guid.NewGuid().ToString("N");
        try
        {
            var dir = Path.GetDirectoryName(storePath);
            if (!string.IsNullOrEmpty(dir))
            {
                Directory.CreateDirectory(dir);
            }

            File.WriteAllText(tmp, JsonSerializer.Serialize(list, JsonOptions));
            File.Move(tmp, storePath, overwrite: true);
        }
        catch
        {
            try
            {
                File.Delete(tmp);
            }
            catch
            {
                // Best-effort cleanup of the orphaned temp file.
            }
        }
    }

    private static string SanitizeColor(string? raw) =>
        raw != null && SafeHexColorRegex.IsMatch(raw) ? raw : "#E50914";

    private static RecommendationEntry Clone(RecommendationEntry e) =>
        new()
        {
            Id = e.Id,
            FromProfileId = e.FromProfileId,
            FromProfileName = e.FromProfileName,
            FromAvatarEmoji = e.FromAvatarEmoji,
            FromAvatarColorHex = e.FromAvatarColorHex,
            ToProfileId = e.ToProfileId,
            ItemId = e.ItemId,
            ItemName = e.ItemName,
            ItemType = e.ItemType,
            Note = e.Note,
            CreatedAtUtc = e.CreatedAtUtc,
            Read = e.Read,
        };

    private static string CleanText(string? raw, int maxLen)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var cleaned = ControlCharsRegex.Replace(raw.Trim(), " ").Trim();
        return cleaned.Length <= maxLen ? cleaned : cleaned.Substring(0, maxLen).Trim();
    }
}
