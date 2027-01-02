using System;
using System.Collections.Generic;
using System.Text.Json;
using Jellyfin.Plugin.StreamFlix.Controllers;

namespace Jellyfin.Plugin.StreamFlix.Services;

/// <summary>
/// Builds a static, self-contained OpenAPI 3.1.0 specification for <c>/StreamFlix/Api/v1/*</c>.
/// Contains strictly static contract metadata — zero server configuration, secrets, user data, or local filesystem paths.
/// </summary>
internal static class StreamFlixClientApiOpenApi
{
    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        WriteIndented = true,
    };

    private static readonly Lazy<string> CachedDocumentJson = new(BuildDocumentJson);

    private static readonly object[] AuthenticatedSecurity =
    {
        new Dictionary<string, string[]> { ["JellyfinToken"] = Array.Empty<string>() },
        new Dictionary<string, string[]> { ["MediaBrowserAuth"] = Array.Empty<string>() },
    };

    private static readonly object[] ProfilesListSecurity =
    {
        new Dictionary<string, string[]> { ["StreamFlixSession"] = Array.Empty<string>() },
        new Dictionary<string, string[]> { ["JellyfinToken"] = Array.Empty<string>() },
        new Dictionary<string, string[]> { ["MediaBrowserAuth"] = Array.Empty<string>() },
    };

    private static readonly object[] SessionOnlySecurity =
    {
        new Dictionary<string, string[]> { ["StreamFlixSession"] = Array.Empty<string>() },
    };

    private static readonly object[] NoSecurity = Array.Empty<object>();

    internal static string GetDocumentJson() => CachedDocumentJson.Value;

    private static string BuildDocumentJson()
    {
        var doc = new Dictionary<string, object?>
        {
            ["openapi"] = "3.1.0",
            ["jsonSchemaDialect"] = "https://spec.openapis.org/oas/3.1/dialect/base",
            ["info"] = new Dictionary<string, object?>
            {
                ["title"] = "StreamFlix Custom Client API",
                ["version"] = StreamFlixController.ClientApiVersion,
                ["summary"] = "Versioned REST API for native TV, mobile, desktop, and companion Jellyfin clients.",
                ["description"] = "Authenticated, scope-gated REST API under /StreamFlix/Api/v1/* supporting household authentication (password, QR device pairing, OIDC PKCE relay, WebAuthn/FIDO2 passkeys, and Guest Passes), profile activation and preferences sync, household recommendations, unified skip segments, cinema discovery, Watch Together rooms, and keyless Seerr requests/discovery. Query-string api_key authentication is rejected on all routes.",
                ["license"] = new Dictionary<string, object?>
                {
                    ["name"] = "GPL-3.0-or-later",
                    ["identifier"] = "GPL-3.0-or-later",
                },
            },
            ["servers"] = new object[]
            {
                new Dictionary<string, object?>
                {
                    ["url"] = "/",
                    ["description"] = "Active Jellyfin server origin (prepend server subpath when hosted behind a reverse-proxy base path).",
                },
            },
            ["tags"] = new object[]
            {
                Tag("Metadata", "OpenAPI schema and authenticated server capability discovery."),
                Tag("Auth", "Pre-auth gate discovery, sign-in methods, WebAuthn passkeys, relays, Guest Passes, and profile activation (Scope: auth)."),
                Tag("Profiles", "Household profile listing, active profile sync, preferences, and PIN verification (Scope: profileSync)."),
                Tag("Recommendations", "In-household title recommendations between profiles (Scope: profileSync)."),
                Tag("Segments", "Unified Intro, Recap, Preview, Commercial, and Credits markers (Scope: segments)."),
                Tag("Discovery", "Single-roundtrip Cinema Hub bootstrap, Top 10, Hero, Collection showcase, and trailer resolution (Scope: discovery)."),
                Tag("WatchParty", "Cross-device Watch Together rooms, drift sync, chat, reactions, and Up Next queue (Scope: watchParty)."),
                Tag("Seerr", "Keyless Seerr / Jellyseerr / Overseerr search, requests, discovery, filters, similar titles, and collections (Scope: seerr)."),
            },
            ["paths"] = BuildPaths(),
            ["components"] = BuildComponents(),
        };

        return JsonSerializer.Serialize(doc, SerializerOptions);
    }

    private static Dictionary<string, object?> BuildPaths()
    {
        return new Dictionary<string, object?>
        {
            ["/StreamFlix/Api/v1/openapi.json"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getOpenApiSpec",
                    "Metadata",
                    "Retrieve OpenAPI 3.1.0 specification",
                    "Returns the self-contained OpenAPI 3.1.0 JSON schema for /StreamFlix/Api/v1/*. Gated by EnableCustomClientApi and browser CORS origin policy.",
                    NoSecurity,
                    responses: StdResponses(
                        JsonResponse("OpenAPI 3.1.0 specification document.", ObjSchema()),
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Capabilities"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getCapabilities",
                    "Metadata",
                    "Get server capabilities and active scopes",
                    "Returns API version (1.1), plugin version, enabled capability scopes, feature flags (including passkeys, cardBadges, recommendations, mediaSpecs, seerrDiscover), card badge defaults, passkey eligibility, and active user/profile summary.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Capabilities payload.", RefSchema("CapabilitiesResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Config"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getAuthConfig",
                    "Auth",
                    "Get pre-login sign-in gate configuration",
                    "Public rate-limited gate discovery endpoint returning branding, LAN status, enabled sign-in methods, and passkey ceremony metadata without exposing secrets, profiles, or user identities.",
                    NoSecurity,
                    responses: StdResponses(
                        JsonResponse("Pre-auth sign-in configuration.", RefSchema("AuthConfigResponse")),
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Login"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "loginWithPassword",
                    "Auth",
                    "Sign in with Jellyfin username and password",
                    "Authenticates with Jellyfin credentials (standard login or admin fallback when enabled) under atomic brute-force lockout protection.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("PasswordLoginRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Verified sign-in session payload.", RefSchema("AuthSessionResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/DeviceCode/Begin"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "beginDeviceCodePairing",
                    "Auth",
                    "Begin Scan-with-Phone QR device pairing",
                    "Creates a short-lived QR pairing session with an inline SVG QR code and one-time poll secret.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("DeviceCodeBeginRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Created QR pairing session.", RefSchema("DeviceCodeBeginResponse")),
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/DeviceCode/Poll"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "pollDeviceCodePairing",
                    "Auth",
                    "Poll Scan-with-Phone QR pairing status",
                    "Polls an active QR pairing session with pairId and pollSecret; once approved, claims the household session token once.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("DeviceCodePollRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Pairing status or claimed household session.", RefSchema("RelayPollStatusResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Oidc/Begin"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "beginOidcRelay",
                    "Auth",
                    "Begin OIDC PKCE system-browser relay",
                    "Initiates a PKCE OpenID Connect authorization flow configured for desktop/mobile system-browser relay.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("OidcBeginRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("OIDC authorization URL and one-time relay poll credentials.", RefSchema("OidcBeginResponse")),
                        include400: true,
                        include403: true,
                        include429: true,
                        include502: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Oidc/Poll"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "pollOidcRelay",
                    "Auth",
                    "Poll OIDC system-browser relay status",
                    "Polls a pending OIDC relay with stateId and pollSecret and claims the household session once completed.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("OidcPollRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("OIDC relay status or claimed household session.", RefSchema("RelayPollStatusResponse")),
                        include400: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Passkey/Begin"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "beginPasskeyLogin",
                    "Auth",
                    "Begin WebAuthn / FIDO2 passkey sign-in",
                    "Issues a single-use 2-minute WebAuthn authentication challenge bound to the resolved HTTPS/localhost origin and RP ID. Blocked for Kids and Guest Pass sessions.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("PasskeyBeginRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("WebAuthn assertion challenge options.", RefSchema("PasskeyBeginResponse")),
                        include400: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Passkey/Finish"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "finishPasskeyLogin",
                    "Auth",
                    "Complete WebAuthn / FIDO2 passkey sign-in",
                    "Verifies an ES256 or RS256 WebAuthn assertion (challenge, origin, rpIdHash, UP+UV flags, monotonic signCount) under atomic IP + credential lockout protection and shared 5-minute burst limits, then mints a passkey-bound StreamFlix session and Jellyfin access token. Direct assertions require same-origin or native non-Origin requests; cross-origin browser apps must use /Auth/Passkey/Relay/Begin and /Poll. Blocked for Kids and Guest Pass sessions.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("PasskeyFinishRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Verified passkey sign-in response with StreamFlix and Jellyfin tokens.", RefSchema("PasskeyFinishResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Passkey/Relay/Begin"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "beginPasskeyLoginRelay",
                    "Auth",
                    "Begin system-browser passkey sign-in relay",
                    "Creates a short-lived system-browser passkey sign-in relay with a visual verification code (XXX-XXX), launchPath, and one-time pollSecret for embedded WebView, cross-origin browser, or native apps that delegate WebAuthn to the OS browser. Blocked for Kids and Guest Pass sessions.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("PasskeyRelayBeginRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Passkey relay handoff details.", RefSchema("PasskeyRelayBeginResponse")),
                        include400: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/Passkey/Relay/Poll"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "pollPasskeyLoginRelay",
                    "Auth",
                    "Poll system-browser passkey login relay status",
                    "Polls a pending passkey login relay using stateId and pollSecret (240 requests per 5-minute window); once confirmed in the system browser, atomically claims the login handoff once and mints the StreamFlix and Jellyfin sessions. Rejects registration relays and blocks Kids and Guest Pass sessions.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("PasskeyRelayPollRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Passkey login relay poll status or completed session payload.", RefSchema("PasskeyRelayPollResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Auth/GuestPass/Redeem"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "redeemGuestPass",
                    "Auth",
                    "Redeem a temporary Guest Pass code",
                    "Validates a Guest Pass code under brute-force lockout protection and returns a profile-locked Guest Pass session and scoped Jellyfin access token.",
                    NoSecurity,
                    requestBody: JsonRequestBody(RefSchema("GuestPassRedeemRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Redeemed Guest Pass session payload.", RefSchema("AuthSessionResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Profiles/{profileId}/Activate"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "activateProfile",
                    "Auth",
                    "Activate a StreamFlix profile",
                    "Enforces household access, account locks, PBKDF2 profile PINs, Kids Exit Adult PINs, and server-side Kids Bedtime windows before minting a device-scoped Jellyfin access token.",
                    SessionOnlySecurity,
                    parameters: new object[] { PathParam("profileId", "StreamFlix profile identifier.") },
                    requestBody: JsonRequestBody(RefSchema("ActivateProfileRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Activated profile and Jellyfin authentication payload.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Profiles"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "listProfiles",
                    "Profiles",
                    "List visible StreamFlix profiles",
                    "Lists StreamFlix profiles authorized for the caller's X-StreamFlix-Session household token or Jellyfin user token.",
                    ProfilesListSecurity,
                    responses: StdResponses(
                        JsonResponse("Authorized profiles list.", RefSchema("ProfilesListResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Profiles/Me"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getMyProfile",
                    "Profiles",
                    "Get active caller profile and preferences",
                    "Resolves the StreamFlix profile linked to the authenticated Jellyfin user along with effective UI and playback preferences.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Active user profile and effective preferences.", RefSchema("MyProfileResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Profiles/Me/Preferences"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getMyPreferences",
                    "Profiles",
                    "Get effective preferences for active profile",
                    "Returns server-synced visual, badge, navigation, and playback preferences for the authenticated profile.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Effective client preferences.", RefSchema("PreferencesResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
                ["post"] = Op(
                    "updateMyPreferences",
                    "Profiles",
                    "Update preferences for active profile",
                    "Saves per-profile visual, badge, navigation, and playback preferences. Rejected for Kids profiles and Guest Pass sessions.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("UpdatePreferencesRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Updated client preferences.", RefSchema("PreferencesResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Profiles/{profileId}/VerifyPin"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "verifyProfilePin",
                    "Profiles",
                    "Verify a profile PIN",
                    "Verifies a profile's salted PBKDF2 PIN under atomic lockout protection and household/Kids/Guest authorization rules.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("profileId", "Target StreamFlix profile identifier.") },
                    requestBody: JsonRequestBody(RefSchema("VerifyPinRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("PIN verification result.", RefSchema("VerifyPinResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Recommendations"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getRecommendations",
                    "Recommendations",
                    "List incoming household recommendations",
                    "Returns incoming title recommendations for the active profile filtered by Jellyfin visibility, allowed libraries, and Kids safety rules.",
                    AuthenticatedSecurity,
                    parameters: new object[] { QueryParam("profileId", "Optional StreamFlix profile identifier.", "string") },
                    responses: StdResponses(
                        JsonResponse("Incoming recommendations list and unread count.", RefSchema("RecommendationsListResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
                ["post"] = Op(
                    "createRecommendation",
                    "Recommendations",
                    "Send a recommendation to another household profile",
                    "Sends a library title recommendation to another household profile after verifying both sender and recipient visibility and Kids rules.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("CreateRecommendationRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Created or updated recommendation entry.", RefSchema("RecommendationMutationResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Recommendations/Read"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "markRecommendationsRead",
                    "Recommendations",
                    "Mark incoming recommendations as read",
                    "Marks one or all incoming household recommendations as read for the active profile.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("MarkRecommendationReadRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Read status updated.", RefSchema("OkResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Recommendations/{recommendationId}"] = new Dictionary<string, object?>
            {
                ["delete"] = Op(
                    "deleteRecommendation",
                    "Recommendations",
                    "Dismiss an incoming recommendation",
                    "Deletes an incoming recommendation for the active profile. Blocked for Guest Pass sessions.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        PathParam("recommendationId", "Recommendation identifier."),
                        QueryParam("profileId", "Optional StreamFlix profile identifier.", "string"),
                    },
                    responses: StdResponses(
                        JsonResponse("Deletion result.", RefSchema("DeleteRecommendationResponse")),
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Items/{itemId}/Segments"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getItemSegments",
                    "Segments",
                    "Get unified skip segments for an item",
                    "Resolves unified Intro, Recap, Preview, Commercial, and Credits spans across Jellyfin MediaSegments, Intro Skipper, and named chapters with per-user visibility and Kids enforcement.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("itemId", "Jellyfin item GUID.") },
                    responses: StdResponses(
                        JsonResponse("Unified segment spans and auto-skip preference.", RefSchema("ItemSegmentsResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Episodes/{itemId}/Segments"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getEpisodeSegments",
                    "Segments",
                    "Get unified skip segments for an episode (route alias)",
                    "Drop-in episode alias for /StreamFlix/Api/v1/Items/{itemId}/Segments returning the identical unified segments payload.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("itemId", "Jellyfin episode GUID.") },
                    responses: StdResponses(
                        JsonResponse("Unified segment spans and auto-skip preference.", RefSchema("ItemSegmentsResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Discovery/Bootstrap"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getDiscoveryBootstrap",
                    "Discovery",
                    "Get Cinema Hub bootstrap payload",
                    "Single-roundtrip hub bootstrap containing accessible libraries, resume/next-up/favorite/movie/series/book/collection items with compact mediaSpecs (res, hdr, audio), hero pool, popularity scores, and effective profile preferences.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Cinema Hub bootstrap payload.", RefSchema("DiscoveryBootstrapResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Discovery/Top10"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getDiscoveryTop10",
                    "Discovery",
                    "Get Top 10 ranked items",
                    "Returns ranked Top 10 items scoped to the caller's allowed libraries and Kids ratings, including compact mediaSpecs.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        QueryParam("mediaType", "Media filter: all, movies, or series.", "string", defaultValue: "all", enumValues: new[] { "all", "movies", "series" }),
                        QueryParam("limit", "Maximum items to return (default 10).", "integer", defaultValue: 10),
                    },
                    responses: StdResponses(
                        JsonResponse("Top 10 ranked items.", RefSchema("Top10Response")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Discovery/Hero"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getDiscoveryHero",
                    "Discovery",
                    "Get Hero Billboard featured items",
                    "Returns curated Hero Billboard items with rotation/trailer preview configuration and compact mediaSpecs.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        QueryParam("contentType", "Optional media filter: all, movies, or series.", "string", enumValues: new[] { "all", "movies", "series" }),
                        QueryParam("limit", "Optional item count (clamped 1-15).", "integer"),
                    },
                    responses: StdResponses(
                        JsonResponse("Hero Billboard items and display settings.", RefSchema("HeroResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Discovery/Collections/{boxSetId}"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getDiscoveryCollection",
                    "Discovery",
                    "Get Franchise Collection showcase",
                    "Returns chronological collection items, watch progress, total runtime, and next-to-watch item filtered by standalone item visibility and Kids rules.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("boxSetId", "Jellyfin BoxSet collection GUID.") },
                    responses: StdResponses(
                        JsonResponse("Collection showcase timeline.", RefSchema("CollectionShowcaseResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Items/{itemId}/Trailer"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getItemTrailer",
                    "Discovery",
                    "Resolve item trailer",
                    "Resolves a local Jellyfin trailer ID or verified embeddable YouTube trailer ID for an accessible item.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("itemId", "Jellyfin item GUID.") },
                    responses: StdResponses(
                        JsonResponse("Resolved trailer reference.", RefSchema("ItemTrailerResponse")),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/WatchParty/Rooms"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "listWatchPartyRooms",
                    "WatchParty",
                    "List active Watch Together rooms",
                    "Lists active Watch Together rooms whose media is accessible to the caller. Disabled for Kids profiles.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Active Watch Together rooms.", RefSchema("WatchPartyRoomsResponse")),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/WatchParty/Create"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "createWatchPartyRoom",
                    "WatchParty",
                    "Create a Watch Together room",
                    "Creates a synchronized Watch Together room for an accessible media item.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("WatchPartyCreateRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Created Watch Together room state.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/WatchParty/Join"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "joinWatchPartyRoom",
                    "WatchParty",
                    "Join an existing Watch Together room",
                    "Joins a Watch Together room by roomId.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("WatchPartyJoinRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Joined Watch Together room state.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/WatchParty/Sync"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "syncWatchPartyRoom",
                    "WatchParty",
                    "Sync Watch Together telemetry and room commands",
                    "Reports playback position/state and dispatches room commands (sync, play, pause, seek, switch_item, toggle_host_only, chat, react, queue_add, queue_remove, queue_play_next).",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("WatchPartySyncRequest"), required: true),
                    responses: StdResponses(
                        JsonResponse("Authoritative Watch Together room snapshot.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include404: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/WatchParty/Leave"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "leaveWatchPartyRoom",
                    "WatchParty",
                    "Leave or close a Watch Together room",
                    "Removes the caller from the active Watch Together room (or closes it if host sets closeRoom=true).",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("WatchPartyLeaveRequest"), required: false),
                    responses: StdResponses(
                        JsonResponse("Updated room state or closure acknowledgment.", ObjSchema()),
                        include401: true,
                        include403: true,
                        include429: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Search"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "searchSeerr",
                    "Seerr",
                    "Search Seerr media catalog",
                    "Searches configured Seerr / Jellyseerr / Overseerr without exposing the server's Seerr API key.",
                    AuthenticatedSecurity,
                    parameters: new object[] { QueryParam("query", "Search query string (minimum 2 characters).", "string") },
                    responses: StdResponses(
                        JsonResponse("Seerr search results.", ObjSchema()),
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Requests"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "listSeerrRequests",
                    "Seerr",
                    "List Seerr media requests",
                    "Lists media requests, status/availability, and verified local jellyfinMediaId mappings.",
                    AuthenticatedSecurity,
                    responses: StdResponses(
                        JsonResponse("Seerr media requests list.", ObjSchema()),
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Details/{mediaType}/{tmdbId}"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getSeerrMediaDetails",
                    "Seerr",
                    "Get Seerr title details",
                    "Returns TMDB metadata, seasons, Radarr/Sonarr 4K/HD server tiers, cast/credits, and local availability status.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        PathParam("mediaType", "Media type: movie or tv.", new[] { "movie", "tv" }),
                        PathParam("tmdbId", "Positive TMDB integer identifier.", type: "integer"),
                    },
                    responses: StdResponses(
                        JsonResponse("Seerr title details.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Request"] = new Dictionary<string, object?>
            {
                ["post"] = Op(
                    "submitSeerrRequest",
                    "Seerr",
                    "Submit a Seerr media request",
                    "Submits a movie or multi-season TV request while enforcing per-profile 7-day quotas, Kids restrictions, and Guest Pass isolation.",
                    AuthenticatedSecurity,
                    requestBody: JsonRequestBody(RefSchema("SeerrRequestSubmit"), required: true),
                    responses: StdResponses(
                        JsonResponse("Submitted request result.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Discover"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "discoverSeerr",
                    "Seerr",
                    "Browse Seerr Discover feeds and filtered catalogs",
                    "Queries Seerr Discover feeds (overview, trending, movies, tv, upcoming, watchlist) with optional genre, era, rating, language, streaming provider, runtime, studio, network, person, collection, keyword, certification, availability, and search filters. Enforces Kids certification clamping and Guest watchlist isolation.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        QueryParam("feed", "Feed mode: overview, trending, movies, tv, upcoming, or watchlist.", "string"),
                        QueryParam("mediaType", "Media filter: all, movie, or tv.", "string"),
                        QueryParam("sortBy", "Sort order (e.g. popularity.desc, vote_average.desc, primary_release_date.desc, title.asc).", "string"),
                        QueryParam("genres", "Comma-separated TMDB genre IDs.", "string"),
                        QueryParam("yearFrom", "Minimum release year.", "integer"),
                        QueryParam("yearTo", "Maximum release year.", "integer"),
                        QueryParam("minRating", "Minimum TMDB average score (0-10).", "number"),
                        QueryParam("maxRating", "Maximum TMDB average score (0-10).", "number"),
                        QueryParam("minVotes", "Minimum TMDB vote count.", "integer"),
                        QueryParam("language", "ISO 639-1 original language code.", "string"),
                        QueryParam("watchRegion", "ISO 3166-1 watch provider region code.", "string"),
                        QueryParam("watchProviders", "Comma-separated TMDB watch provider IDs.", "string"),
                        QueryParam("minRuntime", "Minimum runtime in minutes.", "integer"),
                        QueryParam("maxRuntime", "Maximum runtime in minutes.", "integer"),
                        QueryParam("studioId", "TMDB production company ID.", "integer"),
                        QueryParam("networkId", "TMDB TV network ID.", "integer"),
                        QueryParam("personId", "TMDB person ID.", "integer"),
                        QueryParam("collectionId", "TMDB collection ID.", "integer"),
                        QueryParam("keywords", "Comma-separated TMDB keyword IDs.", "string"),
                        QueryParam("certification", "Maturity certification cap (clamped for Kids profiles).", "string"),
                        QueryParam("availability", "Availability filter: all, available, or not_in_library.", "string"),
                        QueryParam("page", "1-based page number.", "integer"),
                        QueryParam("query", "Optional keyword search query.", "string"),
                    },
                    responses: StdResponses(
                        JsonResponse("Seerr Discover page and shelves.", ObjSchema()),
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Discover/Filters"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getSeerrDiscoverFilters",
                    "Seerr",
                    "Get Seerr Discover genres, providers, and languages",
                    "Returns available movie/TV genres, streaming watch providers for the requested region, and original language facets.",
                    AuthenticatedSecurity,
                    parameters: new object[] { QueryParam("watchRegion", "ISO 3166-1 watch region code (e.g. US).", "string") },
                    responses: StdResponses(
                        JsonResponse("Discover filter facets.", ObjSchema()),
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Discover/Lookup"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "lookupSeerrDiscoverEntity",
                    "Seerr",
                    "Look up a Seerr Discover entity by name",
                    "Typeahead lookup for TMDB keyword, studio, network, or person IDs used with /Seerr/Discover.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        QueryParam("kind", "Entity kind: keyword, studio, network, or person.", "string", required: true, enumValues: new[] { "keyword", "studio", "network", "person" }),
                        QueryParam("query", "Search string (minimum 2 characters).", "string", required: true),
                    },
                    responses: StdResponses(
                        JsonResponse("Matching entities.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Similar/{mediaType}/{tmdbId}"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getSeerrSimilar",
                    "Seerr",
                    "Get Seerr similar or recommended titles for a TMDB ID",
                    "Returns per-title Seerr recommendations or similar titles with local library match resolution and Kids safety enforcement.",
                    AuthenticatedSecurity,
                    parameters: new object[]
                    {
                        PathParam("mediaType", "Media type: movie or tv.", new[] { "movie", "tv" }),
                        PathParam("tmdbId", "Positive TMDB integer identifier.", type: "integer"),
                        QueryParam("kind", "Result list type: recommendations or similar.", "string", defaultValue: "recommendations", enumValues: new[] { "recommendations", "similar" }),
                    },
                    responses: StdResponses(
                        JsonResponse("Similar or recommended titles.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
            ["/StreamFlix/Api/v1/Seerr/Collection/{collectionId}"] = new Dictionary<string, object?>
            {
                ["get"] = Op(
                    "getSeerrCollection",
                    "Seerr",
                    "Get Seerr TMDB collection details",
                    "Returns titles in a TMDB franchise collection with local availability and Kids safety filtering.",
                    AuthenticatedSecurity,
                    parameters: new object[] { PathParam("collectionId", "Positive TMDB collection integer identifier.", type: "integer") },
                    responses: StdResponses(
                        JsonResponse("Seerr collection page.", ObjSchema()),
                        include400: true,
                        include401: true,
                        include403: true,
                        include429: true,
                        include502: true,
                        include504: true)),
            },
        };
    }

    private static Dictionary<string, object?> BuildComponents()
    {
        return new Dictionary<string, object?>
        {
            ["securitySchemes"] = new Dictionary<string, object?>
            {
                ["JellyfinToken"] = new Dictionary<string, object?>
                {
                    ["type"] = "apiKey",
                    ["in"] = "header",
                    ["name"] = "X-Emby-Token",
                    ["description"] = "Jellyfin user access token minted for the active profile's Jellyfin user. Query-string api_key tokens are rejected.",
                },
                ["MediaBrowserAuth"] = new Dictionary<string, object?>
                {
                    ["type"] = "apiKey",
                    ["in"] = "header",
                    ["name"] = "Authorization",
                    ["description"] = "Standard Jellyfin Authorization header: MediaBrowser Client=\"...\", Device=\"...\", DeviceId=\"...\", Version=\"...\", Token=\"...\".",
                },
                ["StreamFlixSession"] = new Dictionary<string, object?>
                {
                    ["type"] = "apiKey",
                    ["in"] = "header",
                    ["name"] = "X-StreamFlix-Session",
                    ["description"] = "Signed HMAC-SHA256 StreamFlix household, OIDC, passkey, or Guest Pass session token.",
                },
            },
            ["responses"] = new Dictionary<string, object?>
            {
                ["BadRequest"] = JsonResponse("Malformed or invalid request payload (SF-REQ-740 / SF-AUTH-115).", RefSchema("ErrorResponse")),
                ["Unauthorized"] = JsonResponse("Authentication required or credentials/assertion rejected (SF-API-902 / SF-AUTH-101 / SF-AUTH-114).", RefSchema("ErrorResponse")),
                ["Forbidden"] = JsonResponse("API disabled, origin denied, scope disabled, Kids/Guest restricted, or bedtime locked (SF-API-901 / SF-API-903 / SF-API-905 / SF-AUTH-113 / SF-PROF-307 / SF-PROF-308).", RefSchema("ErrorResponse")),
                ["NotFound"] = JsonResponse("Requested profile, item, recommendation, or room was not found (SF-REQ-744 / SF-PROF-300 / SF-WP-622).", RefSchema("ErrorResponse")),
                ["TooManyRequests"] = new Dictionary<string, object?>
                {
                    ["description"] = "Rate limit or brute-force lockout triggered (SF-API-904 / SF-AUTH-103 / SF-PIN-313 / SF-REQ-749). Honor Retry-After.",
                    ["headers"] = new Dictionary<string, object?>
                    {
                        ["Retry-After"] = new Dictionary<string, object?>
                        {
                            ["description"] = "Seconds to wait before retrying.",
                            ["schema"] = Scalar("integer"),
                        },
                    },
                    ["content"] = new Dictionary<string, object?>
                    {
                        ["application/json"] = new Dictionary<string, object?> { ["schema"] = RefSchema("ErrorResponse") },
                    },
                },
                ["BadGateway"] = JsonResponse("Upstream OIDC or Seerr service unreachable (SF-OIDC-202 / SF-SEERR-402).", RefSchema("ErrorResponse")),
                ["GatewayTimeout"] = JsonResponse("Upstream Seerr service timed out (SF-SEERR-403).", RefSchema("ErrorResponse")),
            },
            ["schemas"] = BuildSchemas(),
        };
    }

    private static Dictionary<string, object?> BuildSchemas()
    {
        return new Dictionary<string, object?>
        {
            ["ErrorResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["verified"] = Scalar("boolean"),
                ["code"] = Scalar("string"),
                ["errorCode"] = Scalar("string"),
                ["httpStatus"] = Scalar("integer"),
                ["message"] = Scalar("string"),
                ["retryAfterSeconds"] = Scalar("integer"),
            }),
            ["OkResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
            }, required: new[] { "ok" }),
            ["AuthConfigPasskeysDto"] = Obj(new Dictionary<string, object?>
            {
                ["enabled"] = Scalar("boolean"),
                ["configured"] = Scalar("boolean"),
                ["originSupported"] = Scalar("boolean"),
                ["rpId"] = NullableScalar("string"),
                ["relaySupported"] = Scalar("boolean"),
                ["algorithms"] = Arr(Scalar("integer")),
            }, required: new[] { "enabled", "configured", "originSupported", "relaySupported", "algorithms" }),
            ["AuthConfigResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["apiVersion"] = Scalar("string"),
                ["brandName"] = Scalar("string"),
                ["accentColor"] = Scalar("string"),
                ["isLocalLan"] = Scalar("boolean"),
                ["lanBypassActive"] = Scalar("boolean"),
                ["methods"] = Obj(new Dictionary<string, object?>
                {
                    ["deviceQr"] = Scalar("boolean"),
                    ["google"] = Scalar("boolean"),
                    ["oidc"] = Scalar("boolean"),
                    ["oidcProviderName"] = NullableScalar("string"),
                    ["jellyfinPassword"] = Scalar("boolean"),
                    ["adminFallback"] = Scalar("boolean"),
                    ["guestPass"] = Scalar("boolean"),
                    ["passkeys"] = Scalar("boolean"),
                }),
                ["passkeys"] = RefSchema("AuthConfigPasskeysDto"),
            }, required: new[] { "ok", "apiVersion", "brandName", "accentColor", "isLocalLan", "lanBypassActive", "methods", "passkeys" }),
            ["PasswordLoginRequest"] = Obj(new Dictionary<string, object?>
            {
                ["username"] = Scalar("string"),
                ["password"] = NullableScalar("string"),
                ["deviceId"] = NullableScalar("string"),
                ["deviceName"] = NullableScalar("string"),
                ["appName"] = NullableScalar("string"),
                ["appVersion"] = NullableScalar("string"),
                ["clientName"] = NullableScalar("string"),
                ["clientVersion"] = NullableScalar("string"),
            }, required: new[] { "username" }),
            ["AuthSessionResponse"] = Obj(new Dictionary<string, object?>
            {
                ["verified"] = Scalar("boolean"),
                ["authKind"] = Scalar("string"),
                ["isAdmin"] = Scalar("boolean"),
                ["userId"] = NullableScalar("string"),
                ["username"] = NullableScalar("string"),
                ["sessionToken"] = NullableScalar("string"),
                ["expiresAt"] = NullableScalar("string"),
                ["jellyfinAccessToken"] = NullableScalar("string"),
            }),
            ["DeviceCodeBeginRequest"] = Obj(new Dictionary<string, object?>
            {
                ["clientOrigin"] = NullableScalar("string"),
            }),
            ["DeviceCodeBeginResponse"] = Obj(new Dictionary<string, object?>
            {
                ["pairId"] = Scalar("string"),
                ["code"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
                ["pairUrl"] = Scalar("string"),
                ["qrSvg"] = Scalar("string"),
                ["expiresAt"] = Scalar("string"),
            }, required: new[] { "pairId", "code", "pollSecret", "pairUrl", "qrSvg", "expiresAt" }),
            ["DeviceCodePollRequest"] = Obj(new Dictionary<string, object?>
            {
                ["pairId"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
            }, required: new[] { "pairId", "pollSecret" }),
            ["OidcBeginRequest"] = Obj(new Dictionary<string, object?>
            {
                ["returnWebBase"] = NullableScalar("string"),
                ["pendingProfileId"] = NullableScalar("string"),
                ["loginHint"] = NullableScalar("string"),
                ["desktopRelay"] = Scalar("boolean"),
            }),
            ["OidcBeginResponse"] = Obj(new Dictionary<string, object?>
            {
                ["authorizeUrl"] = Scalar("string"),
                ["stateId"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
            }, required: new[] { "authorizeUrl", "stateId", "pollSecret" }),
            ["OidcPollRequest"] = Obj(new Dictionary<string, object?>
            {
                ["stateId"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
            }, required: new[] { "stateId", "pollSecret" }),
            ["RelayPollStatusResponse"] = Obj(new Dictionary<string, object?>
            {
                ["status"] = Scalar("string"),
                ["verified"] = Scalar("boolean"),
                ["sessionToken"] = NullableScalar("string"),
                ["message"] = NullableScalar("string"),
            }, required: new[] { "status", "verified" }),
            ["PasskeyBeginRequest"] = Obj(new Dictionary<string, object?>
            {
                ["deviceName"] = NullableScalar("string"),
            }),
            ["PasskeyBeginResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["challengeId"] = Scalar("string"),
                ["publicKey"] = Obj(new Dictionary<string, object?>
                {
                    ["challenge"] = Scalar("string"),
                    ["rpId"] = Scalar("string"),
                    ["timeout"] = Scalar("integer"),
                    ["userVerification"] = Scalar("string"),
                }, required: new[] { "challenge", "rpId", "timeout", "userVerification" }),
            }, required: new[] { "ok", "challengeId", "publicKey" }),
            ["PasskeyFinishRequest"] = Obj(new Dictionary<string, object?>
            {
                ["challengeId"] = Scalar("string"),
                ["credentialId"] = Scalar("string"),
                ["clientDataJSON"] = Scalar("string"),
                ["authenticatorData"] = Scalar("string"),
                ["signature"] = Scalar("string"),
                ["deviceId"] = NullableScalar("string"),
                ["deviceName"] = NullableScalar("string"),
                ["appName"] = NullableScalar("string"),
                ["appVersion"] = NullableScalar("string"),
            }, required: new[] { "challengeId", "credentialId", "clientDataJSON", "authenticatorData", "signature" }),
            ["PasskeyFinishResponse"] = Obj(new Dictionary<string, object?>
            {
                ["verified"] = Scalar("boolean"),
                ["authKind"] = Scalar("string"),
                ["isAdmin"] = Scalar("boolean"),
                ["userId"] = Scalar("string"),
                ["username"] = Scalar("string"),
                ["name"] = Scalar("string"),
                ["profileId"] = Scalar("string"),
                ["sessionToken"] = Scalar("string"),
                ["expiresAt"] = Scalar("string"),
                ["jellyfinAccessToken"] = NullableScalar("string"),
                ["user"] = NullableObjSchema(),
                ["sessionInfo"] = NullableObjSchema(),
                ["serverId"] = Scalar("string"),
                ["serverName"] = Scalar("string"),
                ["profile"] = ObjSchema(),
            }, required: new[] { "verified", "authKind", "userId", "profileId", "sessionToken" }),
            ["PasskeyRelayBeginRequest"] = Obj(new Dictionary<string, object?>
            {
                ["deviceId"] = NullableScalar("string"),
                ["deviceName"] = NullableScalar("string"),
                ["appName"] = NullableScalar("string"),
                ["appVersion"] = NullableScalar("string"),
            }),
            ["PasskeyRelayBeginResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["stateId"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
                ["verificationCode"] = Scalar("string"),
                ["rpId"] = Scalar("string"),
                ["launchPath"] = Scalar("string"),
                ["expiresInSeconds"] = Scalar("integer"),
            }, required: new[] { "ok", "stateId", "pollSecret", "verificationCode", "rpId", "launchPath", "expiresInSeconds" }),
            ["PasskeyRelayPollRequest"] = Obj(new Dictionary<string, object?>
            {
                ["stateId"] = Scalar("string"),
                ["pollSecret"] = Scalar("string"),
            }, required: new[] { "stateId", "pollSecret" }),
            ["PasskeyRelayPollResponse"] = Obj(new Dictionary<string, object?>
            {
                ["status"] = Scalar("string"),
                ["kind"] = Scalar("string"),
                ["verified"] = Scalar("boolean"),
                ["authKind"] = NullableScalar("string"),
                ["isAdmin"] = NullableScalar("boolean"),
                ["userId"] = NullableScalar("string"),
                ["username"] = NullableScalar("string"),
                ["name"] = NullableScalar("string"),
                ["profileId"] = NullableScalar("string"),
                ["sessionToken"] = NullableScalar("string"),
                ["expiresAt"] = NullableScalar("string"),
                ["jellyfinAccessToken"] = NullableScalar("string"),
                ["user"] = NullableObjSchema(),
                ["sessionInfo"] = NullableObjSchema(),
                ["serverId"] = NullableScalar("string"),
                ["serverName"] = NullableScalar("string"),
                ["profile"] = NullableObjSchema(),
                ["message"] = NullableScalar("string"),
            }, required: new[] { "status", "verified" }),
            ["GuestPassRedeemRequest"] = Obj(new Dictionary<string, object?>
            {
                ["code"] = Scalar("string"),
                ["deviceId"] = NullableScalar("string"),
                ["deviceName"] = NullableScalar("string"),
                ["appName"] = NullableScalar("string"),
                ["appVersion"] = NullableScalar("string"),
            }, required: new[] { "code" }),
            ["ActivateProfileRequest"] = Obj(new Dictionary<string, object?>
            {
                ["pin"] = NullableScalar("string"),
                ["pinCode"] = NullableScalar("string"),
                ["exitingKidsProfileId"] = NullableScalar("string"),
                ["adultExitPin"] = NullableScalar("string"),
                ["deviceId"] = NullableScalar("string"),
                ["deviceName"] = NullableScalar("string"),
                ["appName"] = NullableScalar("string"),
                ["appVersion"] = NullableScalar("string"),
            }),
            ["CardBadgesConfigDto"] = Obj(new Dictionary<string, object?>
            {
                ["style"] = Scalar("string"),
                ["iconMode"] = Scalar("string"),
                ["tone"] = Scalar("string"),
                ["showResolution"] = Scalar("boolean"),
                ["includeHd"] = Scalar("boolean"),
                ["showVideoRange"] = Scalar("boolean"),
                ["showAudio"] = Scalar("boolean"),
                ["includeSurround"] = Scalar("boolean"),
                ["showStatus"] = Scalar("boolean"),
            }),
            ["CapabilitiesResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["apiVersion"] = Scalar("string"),
                ["pluginVersion"] = Scalar("string"),
                ["serverId"] = Scalar("string"),
                ["serverName"] = Scalar("string"),
                ["brandName"] = Scalar("string"),
                ["accentColor"] = Scalar("string"),
                ["openApiUrl"] = Scalar("string"),
                ["scopes"] = Obj(new Dictionary<string, object?>
                {
                    ["auth"] = Scalar("boolean"),
                    ["discovery"] = Scalar("boolean"),
                    ["segments"] = Scalar("boolean"),
                    ["profileSync"] = Scalar("boolean"),
                    ["watchParty"] = Scalar("boolean"),
                    ["seerr"] = Scalar("boolean"),
                }),
                ["features"] = Obj(new Dictionary<string, object?>
                {
                    ["skipIntro"] = Scalar("boolean"),
                    ["autoSkipAllowed"] = Scalar("boolean"),
                    ["hoverVideoPreviews"] = Scalar("boolean"),
                    ["collectionShowcase"] = Scalar("boolean"),
                    ["watchTogether"] = Scalar("boolean"),
                    ["liveTv"] = Scalar("boolean"),
                    ["seerrRequests"] = Scalar("boolean"),
                    ["seerrDiscover"] = Scalar("boolean"),
                    ["kidsMode"] = Scalar("boolean"),
                    ["passkeys"] = Scalar("boolean"),
                    ["cardBadges"] = Scalar("boolean"),
                    ["recommendations"] = Scalar("boolean"),
                    ["mediaSpecs"] = Scalar("boolean"),
                }),
                ["cardBadges"] = RefSchema("CardBadgesConfigDto"),
                ["passkeys"] = Obj(new Dictionary<string, object?>
                {
                    ["enabled"] = Scalar("boolean"),
                    ["configured"] = Scalar("boolean"),
                    ["originSupported"] = Scalar("boolean"),
                    ["rpId"] = NullableScalar("string"),
                    ["relaySupported"] = Scalar("boolean"),
                    ["allowedForCaller"] = Scalar("boolean"),
                }),
                ["user"] = Obj(new Dictionary<string, object?>
                {
                    ["id"] = Scalar("string"),
                    ["username"] = Scalar("string"),
                    ["isAdmin"] = Scalar("boolean"),
                    ["profileId"] = NullableScalar("string"),
                    ["profileName"] = NullableScalar("string"),
                    ["isKids"] = Scalar("boolean"),
                    ["bedtimeActive"] = Scalar("boolean"),
                }),
            }, required: new[] { "ok", "apiVersion", "pluginVersion", "openApiUrl", "scopes", "features", "cardBadges", "passkeys", "user" }),
            ["ClientPreferencesDto"] = Obj(new Dictionary<string, object?>
            {
                ["visualPreset"] = Scalar("string"),
                ["cardDensity"] = Scalar("string"),
                ["uiScale"] = Scalar("string"),
                ["uiLanguage"] = Scalar("string"),
                ["cardBadgeStyle"] = Scalar("string"),
                ["autoplayNextEpisode"] = Scalar("boolean"),
                ["autoplayPreviews"] = Scalar("boolean"),
                ["autoSkipIntroMode"] = Scalar("string"),
                ["homeRowOrder"] = Arr(Scalar("string")),
                ["homeHiddenRows"] = Arr(Scalar("string")),
                ["navOrder"] = Arr(Scalar("string")),
            }),
            ["ProfileDto"] = Obj(new Dictionary<string, object?>
            {
                ["id"] = Scalar("string"),
                ["name"] = Scalar("string"),
                ["avatarEmoji"] = Scalar("string"),
                ["avatarColorHex"] = Scalar("string"),
                ["useCustomAvatarImage"] = Scalar("boolean"),
                ["avatarImageTag"] = Scalar("string"),
                ["avatarToken"] = NullableScalar("string"),
                ["isKids"] = Scalar("boolean"),
                ["kidsExitPinRequired"] = Scalar("boolean"),
                ["bedtimeActive"] = Scalar("boolean"),
                ["maturityRating"] = Scalar("string"),
                ["hasPin"] = Scalar("boolean"),
                ["pinLength"] = Scalar("integer"),
                ["accountLocked"] = Scalar("boolean"),
                ["accountLockKind"] = Scalar("string"),
                ["accountLockHint"] = NullableScalar("string"),
                ["accountLockSatisfied"] = Scalar("boolean"),
                ["bedtimeStart"] = Scalar("string"),
                ["bedtimeEnd"] = Scalar("string"),
                ["showInHouseholdPicker"] = Scalar("boolean"),
                ["jellyfinUserId"] = NullableScalar("string"),
                ["preferences"] = RefSchema("ClientPreferencesDto"),
            }),
            ["ProfilesListResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["count"] = Scalar("integer"),
                ["profiles"] = Arr(RefSchema("ProfileDto")),
            }, required: new[] { "ok", "count", "profiles" }),
            ["MyProfileResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["jellyfinUserId"] = Scalar("string"),
                ["jellyfinUsername"] = Scalar("string"),
                ["profile"] = new Dictionary<string, object?> { ["anyOf"] = new object[] { RefSchema("ProfileDto"), new Dictionary<string, object?> { ["type"] = "null" } } },
                ["preferences"] = RefSchema("ClientPreferencesDto"),
            }, required: new[] { "ok", "jellyfinUserId", "preferences" }),
            ["PreferencesResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["preferences"] = RefSchema("ClientPreferencesDto"),
            }, required: new[] { "ok", "preferences" }),
            ["UpdatePreferencesRequest"] = Obj(new Dictionary<string, object?>
            {
                ["resetToDefault"] = Scalar("boolean"),
                ["visualPreset"] = NullableScalar("string"),
                ["cardDensity"] = NullableScalar("string"),
                ["uiScale"] = NullableScalar("string"),
                ["uiLanguage"] = NullableScalar("string"),
                ["cardBadgeStyle"] = NullableScalar("string"),
                ["homeRowOrder"] = NullableArr(Scalar("string")),
                ["homeHiddenRows"] = NullableArr(Scalar("string")),
                ["navOrder"] = NullableArr(Scalar("string")),
                ["autoSkipIntroMode"] = NullableScalar("string"),
                ["autoplayNextEpisode"] = NullableScalar("boolean"),
                ["autoplayPreviews"] = NullableScalar("boolean"),
            }),
            ["VerifyPinRequest"] = Obj(new Dictionary<string, object?>
            {
                ["pin"] = NullableScalar("string"),
            }),
            ["VerifyPinResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["verified"] = Scalar("boolean"),
                ["profileId"] = Scalar("string"),
            }, required: new[] { "ok", "verified", "profileId" }),
            ["RecommendationEntry"] = Obj(new Dictionary<string, object?>
            {
                ["id"] = Scalar("string"),
                ["fromProfileId"] = Scalar("string"),
                ["fromProfileName"] = Scalar("string"),
                ["fromAvatarEmoji"] = Scalar("string"),
                ["fromAvatarColorHex"] = Scalar("string"),
                ["toProfileId"] = Scalar("string"),
                ["itemId"] = Scalar("string"),
                ["itemName"] = Scalar("string"),
                ["itemType"] = Scalar("string"),
                ["note"] = Scalar("string"),
                ["read"] = Scalar("boolean"),
                ["createdAtUtc"] = Scalar("string"),
            }),
            ["RecommendationsListResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["recommendations"] = Arr(RefSchema("RecommendationEntry")),
                ["unreadCount"] = Scalar("integer"),
            }, required: new[] { "ok", "recommendations", "unreadCount" }),
            ["CreateRecommendationRequest"] = Obj(new Dictionary<string, object?>
            {
                ["fromProfileId"] = NullableScalar("string"),
                ["toProfileId"] = Scalar("string"),
                ["itemId"] = Scalar("string"),
                ["note"] = NullableScalar("string"),
            }, required: new[] { "toProfileId", "itemId" }),
            ["RecommendationMutationResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["recommendation"] = RefSchema("RecommendationEntry"),
            }, required: new[] { "ok", "recommendation" }),
            ["MarkRecommendationReadRequest"] = Obj(new Dictionary<string, object?>
            {
                ["profileId"] = NullableScalar("string"),
                ["recommendationId"] = NullableScalar("string"),
                ["markAll"] = Scalar("boolean"),
            }),
            ["DeleteRecommendationResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["deleted"] = Scalar("boolean"),
            }, required: new[] { "ok", "deleted" }),
            ["SegmentSpanDto"] = Obj(new Dictionary<string, object?>
            {
                ["startSeconds"] = Scalar("number"),
                ["endSeconds"] = Scalar("number"),
                ["startTicks"] = Scalar("integer"),
                ["endTicks"] = Scalar("integer"),
                ["source"] = Scalar("string"),
            }, required: new[] { "startSeconds", "endSeconds", "startTicks", "endTicks", "source" }),
            ["ItemSegmentsResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["itemId"] = Scalar("string"),
                ["runtimeTicks"] = Scalar("integer"),
                ["skipIntroEnabled"] = Scalar("boolean"),
                ["autoSkipMode"] = Scalar("string"),
                ["valid"] = Scalar("boolean"),
                ["introStart"] = Scalar("number"),
                ["introEnd"] = Scalar("number"),
                ["segments"] = Obj(new Dictionary<string, object?>
                {
                    ["intro"] = NullableRef("SegmentSpanDto"),
                    ["recap"] = NullableRef("SegmentSpanDto"),
                    ["preview"] = NullableRef("SegmentSpanDto"),
                    ["commercial"] = NullableRef("SegmentSpanDto"),
                    ["credits"] = NullableRef("SegmentSpanDto"),
                }),
            }, required: new[] { "ok", "itemId", "runtimeTicks", "skipIntroEnabled", "autoSkipMode", "valid", "segments" }),
            ["MediaSpecsDto"] = Obj(new Dictionary<string, object?>
            {
                ["res"] = NullableScalar("string"),
                ["hdr"] = NullableScalar("string"),
                ["audio"] = NullableScalar("string"),
            }),
            ["DiscoveryBootstrapResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["profileId"] = NullableScalar("string"),
                ["isKids"] = Scalar("boolean"),
                ["preferences"] = RefSchema("ClientPreferencesDto"),
                ["hub"] = ObjSchema(),
            }, required: new[] { "ok", "isKids", "preferences", "hub" }),
            ["Top10Response"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["selectionMode"] = Scalar("string"),
                ["count"] = Scalar("integer"),
                ["items"] = Arr(ObjSchema()),
            }, required: new[] { "ok", "selectionMode", "count", "items" }),
            ["HeroResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["selectionMode"] = Scalar("string"),
                ["contentType"] = Scalar("string"),
                ["rotationSeconds"] = Scalar("integer"),
                ["trailerPreviewEnabled"] = Scalar("boolean"),
                ["trailerPreviewSeconds"] = Scalar("integer"),
                ["allowTrailerAudio"] = Scalar("boolean"),
                ["count"] = Scalar("integer"),
                ["items"] = Arr(ObjSchema()),
            }, required: new[] { "ok", "selectionMode", "contentType", "rotationSeconds", "count", "items" }),
            ["CollectionShowcaseResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["showcase"] = ObjSchema(),
            }, required: new[] { "ok", "showcase" }),
            ["ItemTrailerResponse"] = Obj(new Dictionary<string, object?>
            {
                ["found"] = Scalar("boolean"),
                ["kind"] = Scalar("string"),
                ["youtubeId"] = NullableScalar("string"),
                ["localTrailerId"] = NullableScalar("string"),
                ["title"] = NullableScalar("string"),
                ["source"] = NullableScalar("string"),
            }),
            ["WatchPartyRoomsResponse"] = Obj(new Dictionary<string, object?>
            {
                ["ok"] = Scalar("boolean"),
                ["serverNowUtcMs"] = Scalar("integer"),
                ["rooms"] = Arr(ObjSchema()),
            }, required: new[] { "ok", "serverNowUtcMs", "rooms" }),
            ["WatchPartyCreateRequest"] = Obj(new Dictionary<string, object?>
            {
                ["name"] = NullableScalar("string"),
                ["participantId"] = NullableScalar("string"),
                ["displayName"] = NullableScalar("string"),
                ["avatarEmoji"] = NullableScalar("string"),
                ["avatarColorHex"] = NullableScalar("string"),
                ["hostControlOnly"] = Scalar("boolean"),
                ["itemId"] = NullableScalar("string"),
                ["itemName"] = NullableScalar("string"),
                ["seriesName"] = NullableScalar("string"),
                ["seasonNumber"] = NullableScalar("integer"),
                ["episodeNumber"] = NullableScalar("integer"),
                ["itemType"] = NullableScalar("string"),
                ["runTimeTicks"] = NullableScalar("integer"),
                ["startPositionSeconds"] = NullableScalar("number"),
                ["isPlaying"] = NullableScalar("boolean"),
            }),
            ["WatchPartyJoinRequest"] = Obj(new Dictionary<string, object?>
            {
                ["roomId"] = Scalar("string"),
                ["participantId"] = NullableScalar("string"),
                ["displayName"] = NullableScalar("string"),
                ["avatarEmoji"] = NullableScalar("string"),
                ["avatarColorHex"] = NullableScalar("string"),
            }, required: new[] { "roomId" }),
            ["WatchPartySyncRequest"] = Obj(new Dictionary<string, object?>
            {
                ["roomId"] = Scalar("string"),
                ["participantId"] = NullableScalar("string"),
                ["action"] = Scalar("string"),
                ["actionId"] = NullableScalar("string"),
                ["positionSeconds"] = NullableScalar("number"),
                ["isPlaying"] = NullableScalar("boolean"),
                ["hostControlOnly"] = NullableScalar("boolean"),
                ["itemId"] = NullableScalar("string"),
                ["itemName"] = NullableScalar("string"),
                ["itemType"] = NullableScalar("string"),
                ["runTimeTicks"] = NullableScalar("integer"),
                ["isBuffering"] = NullableScalar("boolean"),
                ["message"] = NullableScalar("string"),
                ["reaction"] = NullableScalar("string"),
                ["queueEntryId"] = NullableScalar("string"),
            }, required: new[] { "roomId", "action" }),
            ["WatchPartyLeaveRequest"] = Obj(new Dictionary<string, object?>
            {
                ["roomId"] = NullableScalar("string"),
                ["participantId"] = NullableScalar("string"),
                ["closeRoom"] = Scalar("boolean"),
            }),
            ["SeerrRequestSubmit"] = Obj(new Dictionary<string, object?>
            {
                ["tmdbId"] = Scalar("integer"),
                ["mediaType"] = new Dictionary<string, object?>
                {
                    ["type"] = "string",
                    ["enum"] = new[] { "movie", "tv" },
                },
                ["seasons"] = NullableArr(Scalar("integer")),
                ["is4k"] = NullableScalar("boolean"),
                ["serverId"] = NullableScalar("integer"),
            }, required: new[] { "tmdbId", "mediaType" }),
        };
    }

    private static Dictionary<string, object?> Tag(string name, string description) => new()
    {
        ["name"] = name,
        ["description"] = description,
    };

    private static Dictionary<string, object?> Op(
        string operationId,
        string tag,
        string summary,
        string description,
        object[] security,
        object[]? parameters = null,
        Dictionary<string, object?>? requestBody = null,
        Dictionary<string, object?>? responses = null)
    {
        var op = new Dictionary<string, object?>
        {
            ["operationId"] = operationId,
            ["tags"] = new[] { tag },
            ["summary"] = summary,
            ["description"] = description,
            ["security"] = security,
        };
        if (parameters is { Length: > 0 })
        {
            op["parameters"] = parameters;
        }

        if (requestBody != null)
        {
            op["requestBody"] = requestBody;
        }

        op["responses"] = responses ?? new Dictionary<string, object?>();
        return op;
    }

    private static Dictionary<string, object?> PathParam(string name, string description, string[]? enumValues = null, string type = "string")
    {
        var schema = Scalar(type);
        if (enumValues != null)
        {
            schema["enum"] = enumValues;
        }

        return new Dictionary<string, object?>
        {
            ["name"] = name,
            ["in"] = "path",
            ["required"] = true,
            ["description"] = description,
            ["schema"] = schema,
        };
    }

    private static Dictionary<string, object?> QueryParam(
        string name,
        string description,
        string type,
        bool required = false,
        object? defaultValue = null,
        string[]? enumValues = null)
    {
        var schema = Scalar(type);
        if (defaultValue != null)
        {
            schema["default"] = defaultValue;
        }

        if (enumValues != null)
        {
            schema["enum"] = enumValues;
        }

        return new Dictionary<string, object?>
        {
            ["name"] = name,
            ["in"] = "query",
            ["required"] = required,
            ["description"] = description,
            ["schema"] = schema,
        };
    }

    private static Dictionary<string, object?> JsonRequestBody(Dictionary<string, object?> schema, bool required) => new()
    {
        ["required"] = required,
        ["content"] = new Dictionary<string, object?>
        {
            ["application/json"] = new Dictionary<string, object?> { ["schema"] = schema },
        },
    };

    private static Dictionary<string, object?> JsonResponse(string description, Dictionary<string, object?> schema) => new()
    {
        ["description"] = description,
        ["content"] = new Dictionary<string, object?>
        {
            ["application/json"] = new Dictionary<string, object?> { ["schema"] = schema },
        },
    };

    private static Dictionary<string, object?> StdResponses(
        Dictionary<string, object?> ok200,
        bool include400 = false,
        bool include401 = false,
        bool include403 = false,
        bool include404 = false,
        bool include429 = false,
        bool include502 = false,
        bool include504 = false)
    {
        var map = new Dictionary<string, object?>
        {
            ["200"] = ok200,
        };
        if (include400)
        {
            map["400"] = RefResponse("BadRequest");
        }

        if (include401)
        {
            map["401"] = RefResponse("Unauthorized");
        }

        if (include403)
        {
            map["403"] = RefResponse("Forbidden");
        }

        if (include404)
        {
            map["404"] = RefResponse("NotFound");
        }

        if (include429)
        {
            map["429"] = RefResponse("TooManyRequests");
        }

        if (include502)
        {
            map["502"] = RefResponse("BadGateway");
        }

        if (include504)
        {
            map["504"] = RefResponse("GatewayTimeout");
        }

        return map;
    }

    private static Dictionary<string, object?> Scalar(string type) => new() { ["type"] = type };

    private static Dictionary<string, object?> NullableScalar(string type) => new() { ["type"] = new[] { type, "null" } };

    private static Dictionary<string, object?> Arr(Dictionary<string, object?> items) => new()
    {
        ["type"] = "array",
        ["items"] = items,
    };

    private static Dictionary<string, object?> NullableArr(Dictionary<string, object?> items) => new()
    {
        ["type"] = new[] { "array", "null" },
        ["items"] = items,
    };

    private static Dictionary<string, object?> ObjSchema() => new() { ["type"] = "object" };

    private static Dictionary<string, object?> NullableObjSchema() => new() { ["type"] = new[] { "object", "null" } };

    private static Dictionary<string, object?> Obj(Dictionary<string, object?> properties, string[]? required = null)
    {
        var schema = new Dictionary<string, object?>
        {
            ["type"] = "object",
            ["properties"] = properties,
        };
        if (required is { Length: > 0 })
        {
            schema["required"] = required;
        }

        return schema;
    }

    private static Dictionary<string, object?> RefSchema(string name) => new() { ["$ref"] = "#/components/schemas/" + name };

    private static Dictionary<string, object?> NullableRef(string name) => new()
    {
        ["anyOf"] = new object[]
        {
            RefSchema(name),
            new Dictionary<string, object?> { ["type"] = "null" },
        },
    };

    private static Dictionary<string, object?> RefResponse(string name) => new() { ["$ref"] = "#/components/responses/" + name };
}
