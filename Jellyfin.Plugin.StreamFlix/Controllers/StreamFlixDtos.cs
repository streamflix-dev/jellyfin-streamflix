using System.Collections.Generic;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.StreamFlix.Configuration;

namespace Jellyfin.Plugin.StreamFlix.Controllers;

public class VerifyGoogleRequest
{
    public string AccessToken { get; set; } = string.Empty;

    public bool ApproveIfUnlisted { get; set; }

    public string? DesktopRelayStateId { get; set; }
}

public class PasswordLoginRequest
{
    public string Username { get; set; } = string.Empty;

    public string? Password { get; set; }

    public string? DeviceId { get; set; }

    public string? DeviceName { get; set; }

    public string? AppName { get; set; }

    public string? AppVersion { get; set; }

    public string? ClientName { get; set; }

    public string? ClientVersion { get; set; }
}

public class ElevateAdminRequest
{
    public string? DeviceId { get; set; }

    public string? DeviceName { get; set; }

    public string? AppName { get; set; }

    public string? AppVersion { get; set; }

    public string? Pin { get; set; }
}

public class TestOAuthConfigRequest
{
    public string? GoogleClientId { get; set; }

    public string? OriginUri { get; set; }

    public List<string>? RedirectUris { get; set; }

    public List<string>? ApprovedEmails { get; set; }
}

public class TestOidcConfigRequest
{
    public string? OidcIssuerUrl { get; set; }

    public string? OidcClientId { get; set; }

    public string? CallbackUri { get; set; }

    public bool OidcRequireAllowlist { get; set; }

    public List<string>? ApprovedOidcUsers { get; set; }
}

public class BeginOidcRequest
{
    public string? ReturnWebBase { get; set; }

    public string? PendingProfileId { get; set; }

    public string? LoginHint { get; set; }

    public bool DesktopRelay { get; set; }
}

public class CompleteOidcRequest
{
    public string? StateId { get; set; }

    public string? PollSecret { get; set; }
}

public class BeginTvPairRequest
{
    public string? ClientOrigin { get; set; }
}

public class PollTvPairRequest
{
    public string? PairId { get; set; }

    public string? PollSecret { get; set; }
}

public class ApproveTvPairRequest
{
    public string? Code { get; set; }
}

public class ActivateProfileRequest
{
    public string ProfileId { get; set; } = string.Empty;

    public string? Pin { get; set; }

    public string? PinCode { get; set; }

    public string? ExitingKidsProfileId { get; set; }

    public string? AdultExitPin { get; set; }

    public string? DeviceId { get; set; }

    public string? DeviceName { get; set; }

    public string? AppName { get; set; }

    public string? AppVersion { get; set; }
}

public class VerifyPinRequest
{
    public string ProfileId { get; set; } = string.Empty;

    public string? Pin { get; set; }
}

public class VerifyAdultPinRequest
{
    public string? Pin { get; set; }
}

public class QuickConnectPollRequest
{
    public string? Secret { get; set; }
}

public class SaveProfileRequest
{
    public string? Id { get; set; }

    public string Name { get; set; } = string.Empty;

    public int AvatarColorIndex { get; set; }

    public int AvatarIconIndex { get; set; }

    public string? AvatarEmoji { get; set; }

    public string? AvatarColorHex { get; set; }

    public bool IsKids { get; set; }

    public bool? KidsExitPinRequired { get; set; }

    public string? MaturityRating { get; set; }

    public string? Pin { get; set; }

    public string? PinCode { get; set; }

    /// <summary>
    /// Gets or sets the profile's current PIN, required to edit a PIN-protected profile unless the caller is an admin.
    /// </summary>
    public string? CurrentPin { get; set; }

    /// <summary>
    /// Gets or sets the profile account lock identifier (email or username). <c>null</c> leaves it unchanged, an empty string clears it.
    /// </summary>
    public string? GoogleAccountEmail { get; set; }

    /// <summary>
    /// Gets or sets the optional authentication provider kind for <see cref="GoogleAccountEmail"/> (<c>google</c>, <c>oidc</c>, <c>jellyfin</c>, or empty).
    /// </summary>
    public string? AccountLockKind { get; set; }

    public bool AutoplayNextEpisode { get; set; } = true;

    public bool AutoplayPreviews { get; set; } = true;

    public string? AutoSkipIntroMode { get; set; }

    public bool? ClearCustomAvatar { get; set; }

    public List<string>? AllowedLibraryIds { get; set; }

    public int? SeerrRequestQuota { get; set; }

    public string? BedtimeStart { get; set; }

    public string? BedtimeEnd { get; set; }

    public string? JellyfinUserId { get; set; }

    public string? JellyfinUsername { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether this profile belongs to the household "Who's watching?" picker
    /// (<c>true</c>) or is an external/standalone user hidden from the household picker (<c>false</c>). Admin-only.
    /// </summary>
    public bool? ShowInHouseholdPicker { get; set; }
}

public class SetProfileHouseholdVisibilityRequest
{
    public string? ProfileId { get; set; }

    public bool ShowInHouseholdPicker { get; set; }
}

public class ReorderProfilesRequest
{
    public List<string> ProfileIds { get; set; } = new();
}

public class SaveProfileUiPreferencesRequest
{
    public bool ResetToDefault { get; set; }

    public string? VisualPreset { get; set; }

    public string? CardDensity { get; set; }

    public string? UiScale { get; set; }

    public string? UiLanguage { get; set; }

    public string? CardBadgeStyle { get; set; }

    public bool? ResetVisualOverrides { get; set; }

    public List<string>? HomeRowOrder { get; set; }

    public List<string>? HomeHiddenRows { get; set; }

    public List<string>? NavHiddenBuiltIns { get; set; }

    public List<string>? NavLibraryIds { get; set; }

    public List<string>? NavOrder { get; set; }

    public bool? NavLibrariesConfigured { get; set; }

    public string? AutoSkipIntroMode { get; set; }

    public bool? AutoplayNextEpisode { get; set; }

    public bool? AutoplayPreviews { get; set; }
}

public class UploadProfileAvatarRequest
{
    public string? DataUrl { get; set; }

    public string? CurrentPin { get; set; }
}

public class ClearProfileAvatarRequest
{
    public string? CurrentPin { get; set; }
}

public class ClientApiVerifyPinRequest
{
    [JsonPropertyName("pin")]
    public string? Pin { get; set; }
}

public class DeleteProfileRequest
{
    public string ProfileId { get; set; } = string.Empty;

    public bool DeleteJellyfinUser { get; set; }

    public string? CurrentPin { get; set; }
}

public class SaveAdminConfigRequest
{
    public bool EnableStreamFlixUi { get; set; } = true;

    public bool? EnableDashboardTheme { get; set; }

    public string? CustomBrandName { get; set; }

    public string? CustomAccentColor { get; set; }

    public bool RequireGoogleAuth { get; set; } = true;

    public bool EnableGoogleSignIn { get; set; } = true;

    public bool AllowStandardJellyfinLogin { get; set; }

    public bool AllowTvQuickConnect { get; set; }

    public bool? EnablePasskeys { get; set; }

    public string? PasskeyPublicOrigin { get; set; }

    public bool AllowAdminFallbackLogin { get; set; }

    public bool AdminFallbackLanOnly { get; set; }

    public bool BypassLoginGateOnLan { get; set; }

    public bool? TreatTailscaleAsLocalLan { get; set; }

    public bool AutoProvisionJellyfinUsers { get; set; } = true;

    public string? GoogleClientId { get; set; }

    public string? GoogleClientSecret { get; set; }

    public bool ClearGoogleClientSecret { get; set; }

    public List<string>? ApprovedGoogleAccounts { get; set; }

    public int SessionLifetimeDays { get; set; } = 30;

    public string? Top10SelectionMode { get; set; }

    public int HeroRotationSeconds { get; set; } = 9;

    public int HeroSlideCount { get; set; } = 8;

    public string? HeroSelectionMode { get; set; }

    public string? HeroContentType { get; set; }

    public List<string>? HeroLibraryIds { get; set; }

    public bool ShowLibrariesInNav { get; set; } = true;

    public List<string>? NavHiddenBuiltIns { get; set; }

    public List<string>? NavLibraryIds { get; set; }

    public List<string>? NavOrder { get; set; }

    public bool EnableHeroTrailerPreview { get; set; } = true;

    public int? HeroTrailerPreviewSeconds { get; set; }

    public bool? AllowHeroTrailerAudio { get; set; }

    public bool EnableRichDetailBadges { get; set; } = true;

    public bool EnableSkipIntro { get; set; } = true;

    public string? VisualPreset { get; set; }

    public string? CardDensity { get; set; }

    public string? UiScale { get; set; }

    public string? UiLanguage { get; set; }

    public string? CardBadgeStyle { get; set; }

    public string? CardBadgeIconMode { get; set; }

    public string? CardBadgeTone { get; set; }

    public bool? CardBadgeShowResolution { get; set; }

    public bool? CardBadgeIncludeHd { get; set; }

    public bool? CardBadgeShowVideoRange { get; set; }

    public bool? CardBadgeShowAudio { get; set; }

    public bool? CardBadgeIncludeSurround { get; set; }

    public bool? CardBadgeShowStatus { get; set; }

    public bool? ResetVisualOverrides { get; set; }

    public List<string>? HomeRowOrder { get; set; }

    public List<string>? HomeHiddenRows { get; set; }

    public bool EnableCustomOidc { get; set; }

    public string? OidcProviderName { get; set; }

    public string? OidcIssuerUrl { get; set; }

    public string? OidcClientId { get; set; }

    public string? OidcClientSecret { get; set; }

    public bool ClearOidcClientSecret { get; set; }

    public bool OidcRequireAllowlist { get; set; }

    public List<string>? ApprovedOidcUsers { get; set; }

    public bool EnableGuestPasses { get; set; } = true;

    public List<string>? GuestPassManagerProfileIds { get; set; }

    public bool EnableWatchTogether { get; set; } = true;

    public bool EnableLiveTv { get; set; }

    public bool EnableSeerr { get; set; }

    public string? SeerrUrl { get; set; }

    public string? SeerrApiKey { get; set; }

    public bool ClearSeerrApiKey { get; set; }

    public bool SeerrAllowKids { get; set; }

    public bool SeerrAllowGuests { get; set; }

    public bool AllowSelfSignedSeerrCerts { get; set; }

    public bool? EnableHoverVideoPreviews { get; set; }

    public bool? EnableCommandPalette { get; set; }

    public bool? EnableCollectionShowcase { get; set; }

    public bool? EnableMyListTools { get; set; }

    public bool? EnablePlayerExtras { get; set; }

    public bool? AllowAutoSkipSegments { get; set; }

    public bool? EnablePlayerChapterStrip { get; set; }

    public bool? EnableSeerrReadyBadge { get; set; }

    public bool? EnableSeerrDiscover { get; set; }

    public bool? DismissedWelcomeV1Banner { get; set; }

    public bool? EnableCustomClientApi { get; set; }

    public bool? ClientApiAllowAuth { get; set; }

    public bool? ClientApiAllowDiscovery { get; set; }

    public bool? ClientApiAllowSegments { get; set; }

    public bool? ClientApiAllowProfileSync { get; set; }

    public bool? ClientApiAllowWatchParty { get; set; }

    public bool? ClientApiAllowSeerr { get; set; }

    public List<string>? CustomClientAllowedOrigins { get; set; }

    public bool? EnableWebhookNotifications { get; set; }

    public string? WebhookProvider { get; set; }

    public string? WebhookUrl { get; set; }

    public string? WebhookSecretToken { get; set; }

    public bool ClearWebhookSecretToken { get; set; }

    public string? WebhookSecondaryKey { get; set; }

    public bool? WebhookAllowSelfSignedCerts { get; set; }

    public bool? WebhookOnSeerrRequest { get; set; }

    public bool? WebhookOnGuestPassRedeemed { get; set; }

    public bool? WebhookOnWatchPartyCreated { get; set; }

    public bool? WebhookOnNewDeviceLogin { get; set; }

    public bool? SetupWizardCompleted { get; set; }
}

public class ImportConfigBackupRequest
{
    public int? BackupSchema { get; set; }

    public string? ImportScope { get; set; }

    public string? CustomBrandName { get; set; }

    public string? CustomAccentColor { get; set; }

    public bool? EnableStreamFlixUi { get; set; }

    public bool? EnableDashboardTheme { get; set; }

    public bool? EnableGoogleSignIn { get; set; }

    public bool? AllowStandardJellyfinLogin { get; set; }

    public bool? AllowTvQuickConnect { get; set; }

    public bool? EnablePasskeys { get; set; }

    public string? PasskeyPublicOrigin { get; set; }

    public bool? AllowAdminFallbackLogin { get; set; }

    public bool? AdminFallbackLanOnly { get; set; }

    public bool? BypassLoginGateOnLan { get; set; }

    public bool? TreatTailscaleAsLocalLan { get; set; }

    public bool? AutoProvisionJellyfinUsers { get; set; }

    public List<string>? ApprovedGoogleAccounts { get; set; }

    public int? SessionLifetimeDays { get; set; }

    public string? Top10SelectionMode { get; set; }

    public int? HeroRotationSeconds { get; set; }

    public int? HeroSlideCount { get; set; }

    public string? HeroSelectionMode { get; set; }

    public string? HeroContentType { get; set; }

    public List<string>? HeroLibraryIds { get; set; }

    public bool? ShowLibrariesInNav { get; set; }

    public List<string>? NavHiddenBuiltIns { get; set; }

    public List<string>? NavLibraryIds { get; set; }

    public List<string>? NavOrder { get; set; }

    public bool? EnableHeroTrailerPreview { get; set; }

    public int? HeroTrailerPreviewSeconds { get; set; }

    public bool? AllowHeroTrailerAudio { get; set; }

    public bool? EnableRichDetailBadges { get; set; }

    public bool? EnableSkipIntro { get; set; }

    public string? VisualPreset { get; set; }

    public string? CardDensity { get; set; }

    public string? UiScale { get; set; }

    public string? UiLanguage { get; set; }

    public string? CardBadgeStyle { get; set; }

    public string? CardBadgeIconMode { get; set; }

    public string? CardBadgeTone { get; set; }

    public bool? CardBadgeShowResolution { get; set; }

    public bool? CardBadgeIncludeHd { get; set; }

    public bool? CardBadgeShowVideoRange { get; set; }

    public bool? CardBadgeShowAudio { get; set; }

    public bool? CardBadgeIncludeSurround { get; set; }

    public bool? CardBadgeShowStatus { get; set; }

    public bool? ResetVisualOverrides { get; set; }

    public List<string>? HomeRowOrder { get; set; }

    public List<string>? HomeHiddenRows { get; set; }

    public bool? EnableCustomOidc { get; set; }

    public string? OidcProviderName { get; set; }

    public string? OidcIssuerUrl { get; set; }

    public string? OidcClientId { get; set; }

    public bool? OidcRequireAllowlist { get; set; }

    public List<string>? ApprovedOidcUsers { get; set; }

    public bool? EnableGuestPasses { get; set; }

    public List<string>? GuestPassManagerProfileIds { get; set; }

    public bool? EnableWatchTogether { get; set; }

    public bool? EnableLiveTv { get; set; }

    public bool? EnableSeerr { get; set; }

    public string? SeerrUrl { get; set; }

    public bool? SeerrAllowKids { get; set; }

    public bool? SeerrAllowGuests { get; set; }

    public bool? AllowSelfSignedSeerrCerts { get; set; }

    public bool? EnableHoverVideoPreviews { get; set; }

    public bool? EnableCommandPalette { get; set; }

    public bool? EnableCollectionShowcase { get; set; }

    public bool? EnableMyListTools { get; set; }

    public bool? EnablePlayerExtras { get; set; }

    public bool? AllowAutoSkipSegments { get; set; }

    public bool? EnablePlayerChapterStrip { get; set; }

    public bool? EnableSeerrReadyBadge { get; set; }

    public bool? EnableSeerrDiscover { get; set; }

    public bool? DismissedWelcomeV1Banner { get; set; }

    public bool? EnableCustomClientApi { get; set; }

    public bool? ClientApiAllowAuth { get; set; }

    public bool? ClientApiAllowDiscovery { get; set; }

    public bool? ClientApiAllowSegments { get; set; }

    public bool? ClientApiAllowProfileSync { get; set; }

    public bool? ClientApiAllowWatchParty { get; set; }

    public bool? ClientApiAllowSeerr { get; set; }

    public List<string>? CustomClientAllowedOrigins { get; set; }

    public bool? SetupWizardCompleted { get; set; }

    public string? GoogleClientId { get; set; }

    public string? GoogleClientSecret { get; set; }

    public string? OidcClientSecret { get; set; }

    public string? SeerrApiKey { get; set; }

    public bool? EnableWebhookNotifications { get; set; }

    public string? WebhookProvider { get; set; }

    public string? WebhookUrl { get; set; }

    public string? WebhookSecretToken { get; set; }

    public string? WebhookSecondaryKey { get; set; }

    public bool? WebhookAllowSelfSignedCerts { get; set; }

    public bool? WebhookOnSeerrRequest { get; set; }

    public bool? WebhookOnGuestPassRedeemed { get; set; }

    public bool? WebhookOnWatchPartyCreated { get; set; }

    public bool? WebhookOnNewDeviceLogin { get; set; }

    public List<StreamFlixProfileConfig>? Profiles { get; set; }
}

public class CreateGuestPassRequest
{
    public string? Label { get; set; }

    public string ProfileId { get; set; } = string.Empty;

    public int DurationHours { get; set; } = 24;

    public int MaxRedemptions { get; set; } = 2;

    [JsonPropertyName("watchPartyRoomId")]
    public string? WatchPartyRoomId { get; set; }
}

public class RevokeGuestPassRequest
{
    public string Id { get; set; } = string.Empty;
}

public class RedeemGuestPassRequest
{
    public string Code { get; set; } = string.Empty;

    public string? DeviceId { get; set; }

    public string? DeviceName { get; set; }

    public string? AppName { get; set; }

    public string? AppVersion { get; set; }
}

public class TestSeerrConfigRequest
{
    [JsonPropertyName("seerrUrl")]
    public string? SeerrUrl { get; set; }

    [JsonPropertyName("seerrApiKey")]
    public string? SeerrApiKey { get; set; }
}

public class TestWebhookRequest
{
    [JsonPropertyName("webhookProvider")]
    public string? WebhookProvider { get; set; }

    [JsonPropertyName("webhookUrl")]
    public string? WebhookUrl { get; set; }

    [JsonPropertyName("webhookSecretToken")]
    public string? WebhookSecretToken { get; set; }

    [JsonPropertyName("webhookSecondaryKey")]
    public string? WebhookSecondaryKey { get; set; }

    [JsonPropertyName("webhookAllowSelfSignedCerts")]
    public bool? WebhookAllowSelfSignedCerts { get; set; }
}

public class SubmitSeerrMediaRequest
{
    [JsonPropertyName("tmdbId")]
    public int TmdbId { get; set; }

    [JsonPropertyName("mediaType")]
    public string MediaType { get; set; } = string.Empty;

    [JsonPropertyName("seasons")]
    public List<int>? Seasons { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("is4k")]
    public bool? Is4k { get; set; }

    [JsonPropertyName("serverId")]
    public int? ServerId { get; set; }
}

public class CancelSeerrMediaRequest
{
    [JsonPropertyName("requestId")]
    public int RequestId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }
}

public class RevokeDeviceRequest
{
    public string DeviceId { get; set; } = string.Empty;

    public string? UserId { get; set; }
}

public class CreateWatchPartyRoomRequest
{
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("participantId")]
    public string? ParticipantId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    [JsonPropertyName("avatarEmoji")]
    public string? AvatarEmoji { get; set; }

    [JsonPropertyName("avatarColorHex")]
    public string? AvatarColorHex { get; set; }

    [JsonPropertyName("hostControlOnly")]
    public bool HostControlOnly { get; set; }

    [JsonPropertyName("itemId")]
    public string? ItemId { get; set; }

    [JsonPropertyName("itemName")]
    public string? ItemName { get; set; }

    [JsonPropertyName("seriesName")]
    public string? SeriesName { get; set; }

    [JsonPropertyName("seasonNumber")]
    public int? SeasonNumber { get; set; }

    [JsonPropertyName("episodeNumber")]
    public int? EpisodeNumber { get; set; }

    [JsonPropertyName("itemType")]
    public string? ItemType { get; set; }

    [JsonPropertyName("runTimeTicks")]
    public long? RunTimeTicks { get; set; }

    [JsonPropertyName("startPositionSeconds")]
    public double? StartPositionSeconds { get; set; }

    [JsonPropertyName("isPlaying")]
    public bool? IsPlaying { get; set; }
}

public class JoinWatchPartyRoomRequest
{
    [JsonPropertyName("roomId")]
    public string RoomId { get; set; } = string.Empty;

    [JsonPropertyName("participantId")]
    public string? ParticipantId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    [JsonPropertyName("avatarEmoji")]
    public string? AvatarEmoji { get; set; }

    [JsonPropertyName("avatarColorHex")]
    public string? AvatarColorHex { get; set; }
}

public class LeaveWatchPartyRoomRequest
{
    [JsonPropertyName("roomId")]
    public string? RoomId { get; set; }

    [JsonPropertyName("participantId")]
    public string? ParticipantId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("closeRoom")]
    public bool CloseRoom { get; set; }
}

public class WatchPartyInviteQrRequest
{
    [JsonPropertyName("roomId")]
    public string? RoomId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("clientOrigin")]
    public string? ClientOrigin { get; set; }
}

public class WatchPartyCommandRequest
{
    [JsonPropertyName("roomId")]
    public string RoomId { get; set; } = string.Empty;

    [JsonPropertyName("participantId")]
    public string? ParticipantId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("displayName")]
    public string? DisplayName { get; set; }

    [JsonPropertyName("avatarEmoji")]
    public string? AvatarEmoji { get; set; }

    [JsonPropertyName("avatarColorHex")]
    public string? AvatarColorHex { get; set; }

    [JsonPropertyName("action")]
    public string Action { get; set; } = string.Empty;

    [JsonPropertyName("actionId")]
    public string? ActionId { get; set; }

    [JsonPropertyName("positionSeconds")]
    public double? PositionSeconds { get; set; }

    [JsonPropertyName("isPlaying")]
    public bool? IsPlaying { get; set; }

    [JsonPropertyName("hostControlOnly")]
    public bool? HostControlOnly { get; set; }

    [JsonPropertyName("itemId")]
    public string? ItemId { get; set; }

    [JsonPropertyName("itemName")]
    public string? ItemName { get; set; }

    [JsonPropertyName("seriesName")]
    public string? SeriesName { get; set; }

    [JsonPropertyName("seasonNumber")]
    public int? SeasonNumber { get; set; }

    [JsonPropertyName("episodeNumber")]
    public int? EpisodeNumber { get; set; }

    [JsonPropertyName("itemType")]
    public string? ItemType { get; set; }

    [JsonPropertyName("runTimeTicks")]
    public long? RunTimeTicks { get; set; }

    [JsonPropertyName("isBuffering")]
    public bool? IsBuffering { get; set; }

    [JsonPropertyName("message")]
    public string? Message { get; set; }

    [JsonPropertyName("reaction")]
    public string? Reaction { get; set; }

    [JsonPropertyName("queueEntryId")]
    public string? QueueEntryId { get; set; }
}

public class DeleteWatchPartyRoomRequest
{
    [JsonPropertyName("roomId")]
    public string RoomId { get; set; } = string.Empty;

    [JsonPropertyName("participantId")]
    public string? ParticipantId { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }
}

public class SyncCoWatchProgressRequest
{
    [JsonPropertyName("itemId")]
    public string ItemId { get; set; } = string.Empty;

    [JsonPropertyName("sourceProfileId")]
    public string? SourceProfileId { get; set; }

    [JsonPropertyName("targetProfileIds")]
    public List<string>? TargetProfileIds { get; set; }

    [JsonPropertyName("positionTicks")]
    public long PositionTicks { get; set; }

    [JsonPropertyName("runTimeTicks")]
    public long? RunTimeTicks { get; set; }

    [JsonPropertyName("completed")]
    public bool Completed { get; set; }
}

public class CreateProfileRecommendationRequest
{
    [JsonPropertyName("fromProfileId")]
    public string? FromProfileId { get; set; }

    [JsonPropertyName("toProfileId")]
    public string ToProfileId { get; set; } = string.Empty;

    [JsonPropertyName("itemId")]
    public string ItemId { get; set; } = string.Empty;

    [JsonPropertyName("note")]
    public string? Note { get; set; }
}

public class MarkRecommendationReadRequest
{
    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("recommendationId")]
    public string? RecommendationId { get; set; }

    [JsonPropertyName("markAll")]
    public bool MarkAll { get; set; }
}

public class PasskeyRegisterBeginRequest
{
    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("label")]
    public string? Label { get; set; }

    [JsonPropertyName("currentPin")]
    public string? CurrentPin { get; set; }
}

public class PasskeyRegisterCompleteRequest
{
    [JsonPropertyName("challengeId")]
    public string ChallengeId { get; set; } = string.Empty;

    [JsonPropertyName("label")]
    public string? Label { get; set; }

    [JsonPropertyName("clientDataJSON")]
    public string ClientDataJson { get; set; } = string.Empty;

    [JsonPropertyName("attestationObject")]
    public string AttestationObject { get; set; } = string.Empty;
}

public class PasskeyLoginBeginRequest
{
    [JsonPropertyName("deviceName")]
    public string? DeviceName { get; set; }
}

public class PasskeyLoginCompleteRequest
{
    [JsonPropertyName("challengeId")]
    public string ChallengeId { get; set; } = string.Empty;

    [JsonPropertyName("credentialId")]
    public string CredentialId { get; set; } = string.Empty;

    [JsonPropertyName("clientDataJSON")]
    public string ClientDataJson { get; set; } = string.Empty;

    [JsonPropertyName("authenticatorData")]
    public string AuthenticatorData { get; set; } = string.Empty;

    [JsonPropertyName("signature")]
    public string Signature { get; set; } = string.Empty;

    [JsonPropertyName("deviceId")]
    public string? DeviceId { get; set; }

    [JsonPropertyName("deviceName")]
    public string? DeviceName { get; set; }

    [JsonPropertyName("appName")]
    public string? AppName { get; set; }

    [JsonPropertyName("appVersion")]
    public string? AppVersion { get; set; }

    [JsonPropertyName("relayStateId")]
    public string? RelayStateId { get; set; }

    [JsonPropertyName("confirmed")]
    public bool Confirmed { get; set; }
}

public class PasskeyRelayLoginBeginRequest
{
    [JsonPropertyName("deviceId")]
    public string? DeviceId { get; set; }

    [JsonPropertyName("deviceName")]
    public string? DeviceName { get; set; }

    [JsonPropertyName("appName")]
    public string? AppName { get; set; }

    [JsonPropertyName("appVersion")]
    public string? AppVersion { get; set; }
}

public class PasskeyRelayPollRequest
{
    [JsonPropertyName("stateId")]
    public string StateId { get; set; } = string.Empty;

    [JsonPropertyName("pollSecret")]
    public string PollSecret { get; set; } = string.Empty;
}

public class PasskeyRelayConfirmRequest
{
    [JsonPropertyName("stateId")]
    public string StateId { get; set; } = string.Empty;

    [JsonPropertyName("confirmed")]
    public bool Confirmed { get; set; }
}

public class PasskeyRelayRegisterCompleteRequest
{
    [JsonPropertyName("stateId")]
    public string StateId { get; set; } = string.Empty;

    [JsonPropertyName("challengeId")]
    public string ChallengeId { get; set; } = string.Empty;

    [JsonPropertyName("clientDataJSON")]
    public string ClientDataJson { get; set; } = string.Empty;

    [JsonPropertyName("attestationObject")]
    public string AttestationObject { get; set; } = string.Empty;

    [JsonPropertyName("confirmed")]
    public bool Confirmed { get; set; }
}

public class PasskeyRelayCancelRequest
{
    [JsonPropertyName("stateId")]
    public string StateId { get; set; } = string.Empty;
}

public class PasskeyRevokeRequest
{
    [JsonPropertyName("credentialId")]
    public string? CredentialId { get; set; }

    [JsonPropertyName("id")]
    public string? Id { get; set; }

    [JsonPropertyName("profileId")]
    public string? ProfileId { get; set; }

    [JsonPropertyName("revokeAllForProfile")]
    public bool RevokeAllForProfile { get; set; }
}
