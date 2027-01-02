/* ==========================================================================
   STREAMFLIX — Netflix-style UI for Jellyfin: server-verified Google & OIDC SSO,
   "Who's watching?" profiles, Guest Passes & Seerr (v1.0.0)
   ========================================================================== */
(function () {
    'use strict';

    if (window.__STREAMFLIX_BOOTSTRAPPED__) {
        return;
    }
    window.__STREAMFLIX_BOOTSTRAPPED__ = true;

    var VERSION = '1.0.4.3';
    var memoryStorageFallback = {};
    var sessionMemoryFallback = {};
    var TV_PAIR_PENDING_KEY = 'streamflix_pending_tv_pair_v1';
    // Household session issued by the server ({ token, authKind, providerName, email, username, userId, name, picture, isAdmin, guestPassId, lockedProfileId, expiresAt })
    var GOOGLE_KEY = 'streamflix_session_v7';
    var ADMIN_AUTH_KEY = 'streamflix_admin_auth_v1';
    var OAUTH_STATE_KEY = 'streamflix_oauth_state';
    var OIDC_PENDING_KEY = 'streamflix_oidc_pending_v1';
    var GOOGLE_DESKTOP_PENDING_KEY = 'streamflix_google_desktop_pending_v1';
    var PASSKEY_LOGIN_RELAY_PENDING_KEY = 'streamflix_passkey_login_relay_v1';
    var PASSKEY_REGISTER_RELAY_PENDING_KEY = 'streamflix_passkey_register_relay_v1';
    var PENDING_PROFILE_KEY = 'streamflix_pending_profile';
    var PROFILE_KEY = 'streamflix_active_profile_v64';
    var TAB_PROFILE_KEY = 'streamflix_tab_profile_v1';
    var LEGACY_PROFILE_KEY = 'streamflix_active_profile_v63';
    var CACHED_CONFIG_KEY = 'streamflix_cached_config_v7';
    var CINEMA_HUB_PREF_KEY = 'streamflix_cinema_hub_enabled_v1';
    var NAV_PROFILE_PREF_PREFIX = 'streamflix_nav_prefs_v1_';
    var HOME_ROW_PREF_PREFIX = 'streamflix_home_rows_v1_';
    var VISUAL_PREF_PREFIX = 'streamflix_visual_prefs_v1_';
    var HERO_AUDIO_PREF_PREFIX = 'streamflix_hero_audio_v1_';
    var SERIES_TRACK_PREF_PREFIX = 'streamflix_series_tracks_v1_';
    var SUBTITLE_STYLE_PREF_PREFIX = 'streamflix_sub_style_v1_';
    var RECENT_SEARCHES_PREFIX = 'streamflix_recent_searches_v1_';
    var HUB_SWR_CACHE_PREFIX = 'streamflix_hub_swr_v2_';
    var NOTIF_SEEN_PREFIX = 'streamflix_notif_seen_v1_';
    var BEDTIME_UNLOCK_PREFIX = 'streamflix_bedtime_unlock_v1_';
    var BOOK_READER_PREF_PREFIX = 'streamflix_book_reader_v1_';
    var AUDIO_BOOKMARKS_PREFIX = 'streamflix_audio_bookmarks_v1_';
    var DOWNLOAD_QUEUE_PREFIX = 'streamflix_download_queue_v1_';
    var AUTH_BUS_CHANNEL = 'streamflix_auth_bus_v1';
    var SHOWCASE_ITEMS_KEY = 'streamflix_showcase_items_v1';

    var APP_PHASES = {
        BOOTING: 'BOOTING',
        AUTH_REQUIRED: 'AUTH_REQUIRED',
        OIDC_PENDING: 'OIDC_PENDING',
        PICKER_REQUIRED: 'PICKER_REQUIRED',
        PICKER_OVERLAY: 'PICKER_OVERLAY',
        BEDTIME_LOCKED: 'BEDTIME_LOCKED',
        HUB_BROWSE: 'HUB_BROWSE',
        ADMIN_ROUTE: 'ADMIN_ROUTE',
        EMBEDDED_ADMIN: 'EMBEDDED_ADMIN',
        SERVER_SELECT: 'SERVER_SELECT',
        VIDEO_PLAYER: 'VIDEO_PLAYER'
    };

    // Pre-v7 storage: unsigned client-side Google flag and caches with hard-coded defaults
    try {
        ['streamflix_google_auth_v1', 'streamflix_cached_config_v64', 'streamflix_cached_config_v6', 'streamflix_autoskip_intro_v1'].forEach(function (k) {
            localStorage.removeItem(k);
        });
    } catch (e) {}

    var AVATAR_COLORS = [
        '#E50914', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA',
        '#00ACC1', '#D81B60', '#3949AB', '#00897B', '#F4511E',
        '#5E35B1', '#EC407A', '#26A69A', '#546E7A'
    ];

    var AVATAR_ICONS = [
        '👑', '🎬', '🍿', '🦊', '🐼', '🚀', '🎮', '🎧',
        '⚡', '🔥', '🦁', '🦄', '🐉', '🌟', '🕶️', '🛸'
    ];

    var AVATAR_ICON_GROUPS = [
        { id: 'classic', label: 'Classic', icons: AVATAR_ICONS },
        { id: 'animals', label: 'Animals', icons: ['🐺', '🐯', '🐻', '🐨', '🦉', '🦅', '🦈', '🐙', '🦋', '🐧', '🦖', '🐈', '🐕', '🦦', '🦩', '🐝'] },
        { id: 'fantasy', label: 'Sci-Fi & Fantasy', icons: ['🧙', '🧛', '🧜', '🧝', '🤖', '👾', '👻', '🎭', '🔮', '⚔️', '🛡️', '🪐', '☄️', '🌙', '❄️', '🌈'] },
        { id: 'fun', label: 'Fun & Food', icons: ['🍕', '🍔', '🌮', '🍣', '🍩', '🍦', '☕', '🧋', '🎸', '🎹', '🎨', '🏀', '⚽', '🏎️', '🛹', '🏆'] }
    ];

    var MATURITY_LEVELS = [
        { label: 'All Maturity Levels (TV-MA / R / NC-17)', value: 'TV-MA / R (All Maturity Levels)', maxAge: null },
        { label: 'Teens & Older (TV-14 / PG-13)', value: 'Teens (TV-14 / PG-13)', maxAge: 13 },
        { label: 'Older Kids (TV-Y7 / PG)', value: 'Older Kids (TV-Y7 / PG)', maxAge: 7 },
        { label: 'Little Kids (TV-Y / G)', value: 'Little Kids (TV-Y / G)', maxAge: 5 }
    ];

    var DEFAULT_CONFIG = {
        version: '',
        assetVersion: '',
        serverId: '',
        serverName: 'StreamFlix',
        customBrandName: '',
        customAccentColor: '#E50914',
        enableStreamFlixUi: true,
        enableDashboardTheme: true,
        requireGoogleAuth: true,
        enableGoogleSignIn: true,
        enableCustomOidc: false,
        oidcConfigured: false,
        oidcProviderName: 'Single Sign-On',
        oidcRequireAllowlist: false,
        hasOidcClientSecret: false,
        allowStandardJellyfinLogin: false,
        enablePasskeys: false,
        passkeysConfigured: false,
        allowTvQuickConnect: false,
        quickConnectEnabled: false,
        allowAdminFallbackLogin: false,
        adminFallbackLanOnly: false,
        bypassLoginGateOnLan: false,
        treatTailscaleAsLocalLan: true,
        isLocalLan: false,
        canShowAdminFallback: false,
        startupWizardPending: false,
        googleClientId: '',
        googleConfigured: false,
        hasGoogleClientSecret: false,
        hasAccess: false,
        isAdmin: false,
        enableGuestPasses: true,
        enableWatchTogether: true,
        enableLiveTv: false,
        hasAnyAdultPin: false,
        isGuestPass: false,
        guestPassLabel: '',
        guestPassExpiresAt: '',
        guestPassWatchPartyRoomId: '',
        guestPassWatchPartyItemId: '',
        guestPassWatchPartyItemName: '',
        lockedProfileId: '',
        seerrEnabled: false,
        seerrAllowKids: false,
        seerrAllowGuests: false,
        session: null,
        top10SelectionMode: 'most_played',
        heroRotationSeconds: 9,
        heroSlideCount: 8,
        heroSelectionMode: 'recent',
        heroContentType: 'all',
        heroLibraryIds: [],
        enableHeroTrailerPreview: true,
        heroTrailerPreviewSeconds: 6,
        allowHeroTrailerAudio: true,
        enableRichDetailBadges: true,
        enableSkipIntro: true,
        enableHoverVideoPreviews: true,
        enableCommandPalette: true,
        enableCollectionShowcase: true,
        enableMyListTools: true,
        enablePlayerExtras: true,
        allowAutoSkipSegments: true,
        enablePlayerChapterStrip: true,
        enableSeerrReadyBadge: true,
        enableSeerrDiscover: true,
        enableCustomClientApi: true,
        visualPreset: 'netflix',
        cardDensity: 'standard',
        uiScale: 'standard',
        uiLanguage: 'auto',
        cardBadgeStyle: 'pills',
        cardBadgeIconMode: 'icons',
        cardBadgeTone: 'monochrome',
        cardBadgeShowResolution: true,
        cardBadgeIncludeHd: false,
        cardBadgeShowVideoRange: true,
        cardBadgeShowAudio: true,
        cardBadgeIncludeSurround: false,
        cardBadgeShowStatus: true,
        homeRowOrder: [],
        homeHiddenRows: [],
        showLibrariesInNav: true,
        navHiddenBuiltIns: [],
        navLibraryIds: [],
        navOrder: [],
        approvedGoogleAccounts: [],
        approvedOidcUsers: [],
        serverUsers: [],
        serverLibraries: [],
        showcaseItems: [],
        profiles: []
    };

    var initialTabProfile = loadSessionJson(TAB_PROFILE_KEY, null);
    var initialActiveProfile = initialTabProfile || loadJson(PROFILE_KEY, null);
    if (initialActiveProfile && !initialTabProfile) {
        saveSessionJson(TAB_PROFILE_KEY, initialActiveProfile);
    }
    var legacyProfileToMigrate = !initialActiveProfile
        ? (loadJson(LEGACY_PROFILE_KEY, null) || loadJson('streamflix_active_profile_v5', null))
        : null;

    var state = {
        appPhase: APP_PHASES.BOOTING,
        config: stripScopedConfigFields(loadJson(CACHED_CONFIG_KEY, null)) || DEFAULT_CONFIG,
        googleUser: loadHouseholdSession(),
        configFresh: false,
        configAttempted: false,
        pluginDisabled: false,
        adminLoginExpanded: false,
        guestPassExpanded: false,
        tvQrExpanded: false,
        tvPairData: null,
        tvPairStarting: false,
        tvPairInFlight: false,
        heroPreviewMuted: true,
        heroVideoActive: false,
        heroVideoItemId: '',
        heroTrailerCache: {},
        heroTrailerInFlight: {},
        heroTrailerAttemptedSlide: '',
        notificationsOpen: false,
        hotTabExtra: {
            loading: false,
            loadedForUser: '',
            upcomingEpisodes: [],
            seerrComingSoon: []
        },
        activeProfile: initialActiveProfile,
        adminAuth: loadJson(ADMIN_AUTH_KEY, null),
        remoteCastTarget: null,
        remoteCastState: null,
        remoteCastPollTimer: null,
        tvQuickConnectData: null,
        tvQuickConnectExpanded: false,
        tvQuickConnectStarting: false,
        tvQuickConnectInFlight: false,
        adminWarmAttempted: false,
        legacyProfileToMigrate: legacyProfileToMigrate,
        manageMode: false,
        explicitPickerOpen: false,
        explicitAuthPrompt: false,
        openedDirectlyToManage: false,
        embeddedAdminModalOpen: false,
        noBackdropItemIds: {},
        verifyingGoogle: false,
        passkeyInFlight: false,
        startingPasskeyRelay: false,
        passkeyRelayPollInFlight: false,
        passkeyRegisterRelayPollInFlight: false,
        passkeyRegisterRelayCallback: null,
        startingOidcRedirect: false,
        oidcPollInFlight: false,
        startingGoogleDesktopRelay: false,
        googleDesktopPollInFlight: false,
        activatingProfileId: null,
        sessionVerifiedOnce: false,
        accountDropdownOpen: false,
        cinemaHubEnabled: loadJson(CINEMA_HUB_PREF_KEY, true) !== false,
        activeCategory: 'all',
        kidsWorld: 'all',
        mobileSearchOpen: false,
        searchQuery: '',
        searchTypeFilter: 'all',
        searchGenreFilter: '',
        searchDebounce: null,
        searchSeq: 0,
        searchLocalLoading: false,
        searchResults: null,
        searchPeopleResults: null,
        searchPeopleAbort: null,
        seerrSearchLoading: false,
        seerrSearchResults: null,
        seerrSearchAbort: null,
        seerrLocalAbort: null,
        seerrSubmittingMap: {},
        seerrDiscover: null,
        browseFilter: null,
        libraryBrowser: null,
        libraryBrowserSeq: 0,
        libraryViewData: {},
        liveTvData: null,
        liveTvEpg: null,
        liveTvSeriesTimers: null,
        liveTvUi: { tab: 'all', filter: '', epgOffsetMins: 0 },
        recommendations: { loading: false, loadedFor: '', items: [], unreadCount: 0, seq: 0 },
        comingSoonView: 'calendar',
        mediaHub: {
            musicTab: 'albums',
            musicFilter: '',
            musicParentId: '',
            musicLoadedFor: '',
            musicLoading: false,
            albums: [],
            artists: [],
            songs: [],
            audiobooks: [],
            photosParentId: '',
            photosTrail: [],
            photosFilter: 'all',
            photosLoadedFor: '',
            photosLoading: false,
            photosItems: [],
            playlistsLoadedFor: '',
            playlistsLoading: false,
            playlists: []
        },
        hotSubTab: 'all',
        lastSurpriseId: '',
        activeDetailModal: null,
        lastDiagnosticError: null,
        itemCache: {},
        hubData: {
            userId: null,
            loading: false,
            loaded: false,
            heroItems: [],
            filteredHeroPool: [],
            popularScores: {},
            resumeItems: [],
            nextUpItems: [],
            top10Items: [],
            favoriteItems: [],
            recentMovies: [],
            recentSeries: [],
            recentBooks: [],
            allMovies: [],
            allSeries: [],
            allBooks: [],
            collectionsItems: [],
            totalMoviesCount: 0,
            totalSeriesCount: 0,
            totalBooksCount: 0,
            totalCollectionsCount: 0,
            views: [],
            userHomePreferences: null,
            libraryLatest: [],
            resumeAudioItems: [],
            resumeBookItems: []
        },
        heroIndex: 0,
        heroTimer: null,
        heroCatKey: null,
        ambientCache: {},
        personalRowsByUser: {},
        dragSourceProfileId: null
    };

    var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
    var localStoragePersistentCache = null;

    function isLocalStoragePersistent() {
        if (localStoragePersistentCache !== null) {
            return localStoragePersistentCache;
        }
        // Opaque origins mint a fresh storage partition on every reload, so same-turn probes are misleading.
        if (window.location && window.location.origin === 'null') {
            localStoragePersistentCache = false;
            return false;
        }
        try {
            var probeKey = '__sf_ls_probe__';
            localStorage.setItem(probeKey, '1');
            var ok = localStorage.getItem(probeKey) === '1';
            localStorage.removeItem(probeKey);
            localStoragePersistentCache = ok;
        } catch (eLs) {
            localStoragePersistentCache = false;
        }
        return localStoragePersistentCache;
    }

    function loadJson(key, fallback) {
        if (key && memoryStorageFallback && Object.prototype.hasOwnProperty.call(memoryStorageFallback, key)) {
            try {
                return JSON.parse(memoryStorageFallback[key]);
            } catch (eMem) {}
        }
        try {
            var raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    // 3-tier QuotaExceededError eviction: Tier 1 drops SWR/showcase/recent-search caches; Tier 2 trims per-series/notification history
    function pruneTransientStorageCaches(tier) {
        var level = tier || 1;
        try {
            var toRemove = [];
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (!k) {
                    continue;
                }
                if (k.indexOf(HUB_SWR_CACHE_PREFIX) === 0
                    || k === SHOWCASE_ITEMS_KEY
                    || k.indexOf(RECENT_SEARCHES_PREFIX) === 0) {
                    toRemove.push(k);
                } else if (level >= 2 && (k.indexOf(SERIES_TRACK_PREF_PREFIX) === 0 || k.indexOf(NOTIF_SEEN_PREFIX) === 0)) {
                    toRemove.push(k);
                }
            }
            for (var j = 0; j < toRemove.length; j++) {
                localStorage.removeItem(toRemove[j]);
            }
        } catch (ePrune) {}
    }

    function saveJson(key, value) {
        if (!key) {
            return;
        }
        if (value === null || value === undefined) {
            delete memoryStorageFallback[key];
            try {
                localStorage.removeItem(key);
            } catch (eRm) {}
            return;
        }
        var encoded = '';
        try {
            encoded = JSON.stringify(value);
        } catch (eSer) {
            return;
        }
        try {
            localStorage.setItem(key, encoded);
            delete memoryStorageFallback[key];
            return;
        } catch (eQuota1) {
            pruneTransientStorageCaches(1);
            try {
                localStorage.setItem(key, encoded);
                delete memoryStorageFallback[key];
                return;
            } catch (eQuota2) {
                pruneTransientStorageCaches(2);
                try {
                    localStorage.setItem(key, encoded);
                    delete memoryStorageFallback[key];
                    return;
                } catch (eQuota3) {
                    memoryStorageFallback[key] = encoded;
                }
            }
        }
    }

    // CACHED_CONFIG_KEY is shared across users/profiles: never persist or hydrate scoped artwork/library lists
    // or Guest Pass Watch Party scope through it.
    function stripScopedConfigFields(cfg) {
        if (!cfg || typeof cfg !== 'object') {
            return cfg;
        }
        var scopedKeys = ['showcaseItems', 'serverLibraries', 'guestPassWatchPartyRoomId', 'guestPassWatchPartyItemId', 'guestPassWatchPartyItemName', 'startupWizardPending'];
        var copy = {};
        Object.keys(cfg).forEach(function (k) {
            if (scopedKeys.indexOf(k) === -1) {
                copy[k] = cfg[k];
            }
        });
        return copy;
    }

    // Resets every Guest Pass field on a config snapshot (sign-out / session loss).
    function clearGuestPassConfigFields(cfg) {
        if (!cfg) {
            return;
        }
        cfg.isGuestPass = false;
        cfg.guestPassLabel = '';
        cfg.guestPassExpiresAt = null;
        cfg.guestPassWatchPartyRoomId = '';
        cfg.guestPassWatchPartyItemId = '';
        cfg.guestPassWatchPartyItemName = '';
        cfg.lockedProfileId = null;
    }

    function persistCachedConfigSnapshot(cfg) {
        if (cfg) {
            saveJson(CACHED_CONFIG_KEY, stripScopedConfigFields(cfg));
        }
    }

    function loadSessionJson(key, fallback) {
        if (key && sessionMemoryFallback && Object.prototype.hasOwnProperty.call(sessionMemoryFallback, key)) {
            try {
                return JSON.parse(sessionMemoryFallback[key]);
            } catch (eSMem) {}
        }
        try {
            var raw = sessionStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function saveSessionJson(key, value) {
        if (!key) {
            return;
        }
        if (value === null || value === undefined) {
            delete sessionMemoryFallback[key];
            try {
                sessionStorage.removeItem(key);
            } catch (eSRm) {}
            return;
        }
        try {
            var encoded = JSON.stringify(value);
            try {
                sessionStorage.setItem(key, encoded);
                delete sessionMemoryFallback[key];
            } catch (eSQuota) {
                sessionMemoryFallback[key] = encoded;
            }
        } catch (e) {}
    }

    function saveActiveProfileState(profile, updateHouseholdDefault) {
        state.activeProfile = profile || null;
        saveSessionJson(TAB_PROFILE_KEY, state.activeProfile);
        if (updateHouseholdDefault !== false) {
            saveJson(PROFILE_KEY, state.activeProfile);
            if (state.activeProfile) {
                saveJson(LEGACY_PROFILE_KEY, state.activeProfile);
            } else {
                try { localStorage.removeItem(LEGACY_PROFILE_KEY); } catch (eL) {}
            }
        }
    }

    function clearActiveProfileState(clearHouseholdDefault) {
        if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
            try { stopStreamFlixAudioMiniPlayer({ skipReport: true }); } catch (eMp) {}
        }
        if (typeof clearRemoteCastTarget === 'function') {
            try { clearRemoteCastTarget(true); } catch (eRc) {}
        }
        if (state && state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
            try { state.activeDetailModal.close(true); } catch (eDm) {}
            state.activeDetailModal = null;
        }
        if (typeof document !== 'undefined' && document.body && !document.querySelector('.streamflix-detail-modal')) {
            document.body.classList.remove('streamflix-modal-open');
        }
        state.activeProfile = null;
        saveSessionJson(TAB_PROFILE_KEY, null);
        try {
            sessionStorage.removeItem('streamflix_reload_uid');
        } catch (eR) {}
        if (clearHouseholdDefault !== false) {
            try {
                localStorage.removeItem(PROFILE_KEY);
                localStorage.removeItem(LEGACY_PROFILE_KEY);
            } catch (eC) {}
        }
    }

    var authBroadcastBus = null;
    var tabInstanceId = Math.random().toString(36).slice(2) + '_' + Date.now();
    try {
        if (typeof BroadcastChannel === 'function') {
            authBroadcastBus = new BroadcastChannel(AUTH_BUS_CHANNEL);
            authBroadcastBus.onmessage = function (ev) {
                var msg = ev && ev.data;
                if (!msg || typeof msg !== 'object' || msg.sender === tabInstanceId) {
                    return;
                }
                if (msg.type === 'auth_signout') {
                    if (typeof signOutHousehold === 'function') {
                        signOutHousehold({ skipServerLogout: true, silent: true, fromBroadcast: true });
                    }
                } else if (msg.type === 'config_updated') {
                    if (typeof fetchPublicConfig === 'function') {
                        fetchPublicConfig().catch(function () {});
                    }
                }
            };
        }
    } catch (eBus) {
        authBroadcastBus = null;
    }

    function broadcastAuthBusMessage(type, extra) {
        if (!authBroadcastBus) {
            return;
        }
        try {
            var payload = Object.assign({ type: type, sender: tabInstanceId, ts: Date.now() }, extra || {});
            authBroadcastBus.postMessage(payload);
        } catch (ePost) {}
    }

    function transitionAppPhase(nextPhase) {
        if (!nextPhase || state.appPhase === nextPhase) {
            return state.appPhase;
        }
        state.prevAppPhase = state.appPhase;
        state.appPhase = nextPhase;
        if (document.body) {
            document.body.setAttribute('data-bfx-phase', nextPhase);
        }
        return nextPhase;
    }

    function isUserProtectedOverlayPhase() {
        return state.appPhase === APP_PHASES.PICKER_OVERLAY
            || state.appPhase === APP_PHASES.EMBEDDED_ADMIN
            || Boolean(state.explicitPickerOpen)
            || Boolean(state.explicitAuthPrompt)
            || Boolean(state.manageMode)
            || Boolean(state.embeddedAdminModalOpen);
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeHttpOrRelativeUrl(raw) {
        var s = String(raw == null ? '' : raw).trim();
        if (!s) {
            return '';
        }
        if (/[\u0000-\u001F\u007F]/.test(s)) {
            return '';
        }
        if (/^https?:\/\//i.test(s)) {
            return s;
        }
        if (s.charAt(0) === '/' && s.charAt(1) !== '/' && s.indexOf('\\') === -1) {
            return s;
        }
        if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) && s.indexOf('//') !== 0 && s.indexOf('\\') === -1) {
            return s;
        }
        return '';
    }

    function safeCssUrl(raw) {
        var safe = safeHttpOrRelativeUrl(raw);
        if (!safe) {
            return '';
        }
        return safe.replace(/[\r\n"'()\\]/g, function (ch) {
            return '%' + ('0' + ch.charCodeAt(0).toString(16)).slice(-2).toUpperCase();
        });
    }

    function cssEscape(val) {
        var s = String(val == null ? '' : val);
        if (typeof window !== 'undefined' && window.CSS && typeof window.CSS.escape === 'function') {
            return window.CSS.escape(s);
        }
        return s.replace(/["\\#.:[\]()>+~*^$|/\s]/g, '\\$&');
    }

    function sanitizeClassNames(cls) {
        return String(cls == null ? '' : cls).replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
    }

    function sanitizeHeaderField(val) {
        return String(val == null ? '' : val).replace(/["\\\r\n]/g, '');
    }

    function putCachedItem(id, item) {
        if (!id || !item) {
            return;
        }
        var normId = typeof normalizeGuid === 'function' ? normalizeGuid(id) : '';
        var existing = state.itemCache[id] || (normId ? state.itemCache[normId] : null);
        if (existing && existing !== item) {
            var hasRawStreams = (Array.isArray(item.MediaStreams) && item.MediaStreams.length > 0)
                || (Array.isArray(item.MediaSources) && item.MediaSources[0] && Array.isArray(item.MediaSources[0].MediaStreams) && item.MediaSources[0].MediaStreams.length > 0);
            if (!item.MediaSpecs && !item.mediaSpecs && !hasRawStreams && (existing.MediaSpecs || existing.mediaSpecs)) {
                item.MediaSpecs = existing.MediaSpecs || existing.mediaSpecs;
            }
        }
        if (!state.itemCache[id]) {
            var keys = Object.keys(state.itemCache);
            if (keys.length >= 500) {
                for (var i = 0; i < 100; i++) {
                    delete state.itemCache[keys[i]];
                }
            }
        }
        state.itemCache[id] = item;
    }

    function putAmbientCache(url, cssVal) {
        if (!url || !cssVal) {
            return;
        }
        if (!state.ambientCache[url]) {
            var keys = Object.keys(state.ambientCache);
            if (keys.length >= 100) {
                for (var i = 0; i < 25; i++) {
                    delete state.ambientCache[keys[i]];
                }
            }
        }
        state.ambientCache[url] = cssVal;
    }

    function applyLogoImgFallback(img, kind) {
        if (!img) {
            return;
        }
        if (kind === 'hero') {
            var h = img.parentNode;
            if (h) {
                h.classList.remove('streamflix-hero-title-has-logo');
                if (img.parentNode) {
                    img.parentNode.removeChild(img);
                }
            }
        } else if (kind === 'detail') {
            var w = img.parentNode;
            if (w) {
                w.classList.remove('has-logo');
                if (img.parentNode) {
                    img.parentNode.removeChild(img);
                }
            }
        } else if (kind === 'osd-pause') {
            var p = img.parentNode;
            if (p) {
                p.classList.remove('has-logo');
                p.textContent = img.getAttribute('alt') || '';
            }
        } else if (kind === 'preview' || kind === 'pv') {
            var d = document.createElement('div');
            d.className = 'bfx-pv-title';
            d.textContent = img.getAttribute('alt') || '';
            if (img.parentNode) {
                img.parentNode.replaceChild(d, img);
            }
        }
    }

    function applyFadeImgError(img, errKind) {
        if (!img) {
            return;
        }
        if (errKind === 'broken') {
            img.classList.add('is-broken');
        } else if (errKind === 'dim') {
            img.classList.add('is-loaded');
            img.style.opacity = '0.18';
        } else if (errKind === 'hide') {
            img.style.visibility = 'hidden';
        } else {
            img.classList.add('is-broken');
        }
    }

    function isManagedFadeImg(imgEl) {
        if (!imgEl || !imgEl.getAttribute) {
            return false;
        }
        var mode = imgEl.getAttribute('data-bfx-img');
        return mode === 'fade' || mode === 'pv';
    }

    function hydrateCompleteImages(rootEl) {
        if (!rootEl || !rootEl.querySelectorAll) {
            return;
        }
        var imgs = rootEl.querySelectorAll('img[data-bfx-img="fade"], img[data-bfx-img="pv"], img[data-bfx-logo-fallback]');
        for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            if (!img.complete) {
                continue;
            }
            var imgMode = img.getAttribute('data-bfx-img');
            if (img.naturalWidth > 0) {
                if (isManagedFadeImg(img)) {
                    img.classList.add('is-loaded');
                }
            } else {
                var logoKind = img.getAttribute('data-bfx-logo-fallback');
                if (logoKind) {
                    applyLogoImgFallback(img, logoKind);
                } else if (imgMode === 'pv') {
                    applyFadeImgError(img, 'hide');
                } else if (isManagedFadeImg(img)) {
                    applyFadeImgError(img, img.getAttribute('data-bfx-err') || 'broken');
                }
            }
        }
    }

    function installStrictCspImageHandlers() {
        if (window.__STREAMFLIX_CSP_IMG_HANDLERS__) {
            return;
        }
        window.__STREAMFLIX_CSP_IMG_HANDLERS__ = true;
        document.addEventListener('load', function (ev) {
            var t = ev && ev.target;
            if (t && t.tagName === 'IMG' && isManagedFadeImg(t)) {
                t.classList.add('is-loaded');
            }
        }, true);
        document.addEventListener('error', function (ev) {
            var t = ev && ev.target;
            if (!t || t.tagName !== 'IMG') {
                return;
            }
            var logoKind = t.getAttribute('data-bfx-logo-fallback');
            if (logoKind) {
                applyLogoImgFallback(t, logoKind);
                return;
            }
            var imgMode = t.getAttribute('data-bfx-img');
            if (imgMode === 'pv') {
                applyFadeImgError(t, 'hide');
            } else if (isManagedFadeImg(t)) {
                applyFadeImgError(t, t.getAttribute('data-bfx-err') || 'broken');
            }
        }, true);
    }

    function mountSanitizedQrSvg(containerEl, svgMarkup) {
        if (!containerEl) {
            return;
        }
        while (containerEl.firstChild) {
            containerEl.removeChild(containerEl.firstChild);
        }
        if (!svgMarkup || typeof DOMParser === 'undefined') {
            return;
        }
        try {
            var doc = new DOMParser().parseFromString(String(svgMarkup), 'image/svg+xml');
            var svg = doc && doc.documentElement;
            if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
                return;
            }
            var allowedTags = { svg: 1, rect: 1, path: 1, g: 1 };
            var allowedAttrs = {
                xmlns: 1, viewbox: 1, 'shape-rendering': 1, role: 1, 'aria-label': 1,
                width: 1, height: 1, fill: 1, d: 1, x: 1, y: 1, rx: 1, ry: 1
            };
            var cleanNode = function (el) {
                var children = Array.prototype.slice.call(el.childNodes);
                for (var i = 0; i < children.length; i++) {
                    var c = children[i];
                    if (c.nodeType === 1) {
                        var tag = c.nodeName.toLowerCase();
                        if (!allowedTags[tag]) {
                            el.removeChild(c);
                            continue;
                        }
                        var attrs = Array.prototype.slice.call(c.attributes);
                        for (var a = 0; a < attrs.length; a++) {
                            if (!allowedAttrs[attrs[a].name.toLowerCase()]) {
                                c.removeAttribute(attrs[a].name);
                            }
                        }
                        cleanNode(c);
                    } else if (c.nodeType !== 3) {
                        el.removeChild(c);
                    }
                }
            };
            var rootAttrs = Array.prototype.slice.call(svg.attributes);
            for (var r = 0; r < rootAttrs.length; r++) {
                if (!allowedAttrs[rootAttrs[r].name.toLowerCase()]) {
                    svg.removeAttribute(rootAttrs[r].name);
                }
            }
            cleanNode(svg);
            containerEl.appendChild(document.importNode(svg, true));
        } catch (e) {}
    }

    function copyTextToClipboard(text, okMessage) {
        var str = String(text || '');
        if (!str) {
            return Promise.resolve(false);
        }
        var notify = function (ok) {
            if (ok && okMessage) {
                showToast(okMessage, 'success', 2200);
            }
            return ok;
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(str).then(function () {
                return notify(true);
            }).catch(function () {
                return notify(fallbackCopyText(str));
            });
        }
        return Promise.resolve(notify(fallbackCopyText(str)));
    }

    function fallbackCopyText(str) {
        try {
            var ta = document.createElement('textarea');
            ta.value = str;
            ta.setAttribute('readonly', 'readonly');
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
            document.body.appendChild(ta);
            ta.select();
            var ok = Boolean(document.execCommand('copy'));
            document.body.removeChild(ta);
            return ok;
        } catch (e) {
            return false;
        }
    }

    function formatRelativeExpiry(isoStr) {
        if (!isoStr) {
            return '';
        }
        var ms = Date.parse(isoStr);
        if (isNaN(ms)) {
            return '';
        }
        var diff = ms - Date.now();
        if (diff <= 0) {
            return 'Expired';
        }
        var mins = Math.ceil(diff / 60000);
        if (mins < 60) {
            return mins + 'm left';
        }
        var hrs = Math.round(diff / 3600000);
        if (hrs < 48) {
            return hrs + 'h left';
        }
        var days = Math.round(diff / 86400000);
        return days + 'd left';
    }

    function formatRelativePast(isoStr) {
        if (!isoStr) {
            return '';
        }
        var ms = Date.parse(isoStr);
        if (isNaN(ms)) {
            return '';
        }
        var diff = Date.now() - ms;
        if (diff < 45000) {
            return 'Just now';
        }
        var mins = Math.floor(diff / 60000);
        if (mins < 60) {
            return mins + 'm ago';
        }
        var hrs = Math.floor(diff / 3600000);
        if (hrs < 24) {
            return hrs + 'h ago';
        }
        var days = Math.floor(diff / 86400000);
        if (days < 30) {
            return days + 'd ago';
        }
        try {
            return new Date(ms).toLocaleDateString();
        } catch (e) {
            return days + 'd ago';
        }
    }

    function canUsePhoneNativeShare() {
        try {
            if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
                return false;
            }
            if (isTvOrDpadActive() || detectTvEnvironment()) {
                return false;
            }
            var docEl = document.documentElement;
            if (docEl && (docEl.classList.contains('layout-tv') || docEl.classList.contains('layout-desktop'))) {
                return false;
            }
            var ua = navigator.userAgent || '';
            if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
                return navigator.userAgentData.mobile === true;
            }
            if (/iPad|Tablet|PlayBook|Silk|Macintosh|Windows NT|CrOS/i.test(ua)) {
                return false;
            }
            return /iPhone|iPod|Android.*Mobile|Windows Phone|Mobile.*Firefox|IEMobile/i.test(ua);
        } catch (e) {
            return false;
        }
    }

    function resolveClientGuestShareUrl(code, fallbackUrl) {
        var cleanCode = String(code || '').trim();
        var winOrigin = cleanCode ? resolveWindowHttpOrigin() : '';
        if (winOrigin) {
            try {
                if (window.ApiClient && typeof window.ApiClient.getUrl === 'function') {
                    return new URL(window.ApiClient.getUrl('StreamFlix/Guest/' + encodeURIComponent(cleanCode)), winOrigin).href;
                }
            } catch (eUrl) {}
            var basePath = String((window.location && window.location.pathname) || '').replace(/\/web\/?(index\.html)?$/i, '');
            return winOrigin + basePath.replace(/\/$/, '') + '/StreamFlix/Guest/' + encodeURIComponent(cleanCode);
        }
        return String(fallbackUrl || '').trim();
    }

    function triggerPhoneGuestPassShare(opts) {
        opts = opts || {};
        var url = resolveClientGuestShareUrl(opts.code, opts.shareUrl);
        if (!url) {
            showToast('Invite link is not ready yet.', 'error');
            return;
        }
        var shareBrand = getBrandName();
        var shareTitle = (opts.label || 'Guest Pass') + ' — ' + shareBrand;
        var shareText = 'Join ' + shareBrand + ' on the "' + (opts.profileName || 'Guest') + '" profile'
            + (opts.code ? ' (TV Pass Code: ' + opts.code + ')' : '') + ':';

        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
            copyTextToClipboard(url).then(function (ok) {
                showToast(ok ? 'Invite link copied to clipboard.' : 'Could not open phone share sheet.', ok ? 'success' : 'error');
            });
            return;
        }

        var payload = { title: shareTitle, text: shareText, url: url };
        if (typeof navigator.canShare === 'function') {
            try {
                if (!navigator.canShare(payload)) {
                    if (navigator.canShare({ title: shareTitle, url: url })) {
                        payload = { title: shareTitle, url: url };
                    } else if (navigator.canShare({ url: url })) {
                        payload = { url: url };
                    } else {
                        payload = { title: shareTitle, text: shareText + ' ' + url };
                    }
                }
            } catch (eCan) {}
        }

        try {
            navigator.share(payload).catch(function (err) {
                if (err && err.name === 'AbortError') {
                    return;
                }
                copyTextToClipboard(url).then(function (ok) {
                    showToast(ok ? 'Invite link copied to clipboard.' : 'Could not share invite link.', ok ? 'success' : 'error');
                });
            });
        } catch (eShare) {
            copyTextToClipboard(url).then(function (ok) {
                showToast(ok ? 'Invite link copied to clipboard.' : 'Could not share invite link.', ok ? 'success' : 'error');
            });
        }
    }

    /* Inline stroke icons (inherit currentColor) used across the modern UI */
    var ICON_PATHS = {
        play: '<path d="M7 4.6v14.8a1 1 0 0 0 1.53.85l11.6-7.4a1 1 0 0 0 0-1.7L8.53 3.75A1 1 0 0 0 7 4.6z" fill="currentColor" stroke="none"/>',
        pause: '<rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.01"/>',
        eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
        eyeOff: '<path d="M3 3l18 18M10.6 10.6a2.8 2.8 0 0 0 3.9 3.9M9.9 5.6A9.8 9.8 0 0 1 12 5.4c6 0 9.5 6.6 9.5 6.6a16.8 16.8 0 0 1-3.1 4.1M6.3 6.3A16.5 16.5 0 0 0 2.5 12S6 18.6 12 18.6c1.8 0 3.4-.5 4.8-1.3"/>',
        user: '<circle cx="12" cy="8.2" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
        wifi: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1.2" fill="currentColor" stroke="none"/>',
        search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        chevronLeft: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
        chevronRight: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
        chevronDown: '<path d="M6.5 9.5L12 15l5.5-5.5"/>',
        users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0"/><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M17.6 14.2a6.2 6.2 0 0 1 3.6 5.3"/>',
        edit: '<path d="M4 20h4.2L19.1 9.1a2.1 2.1 0 0 0 0-3L17.9 4.9a2.1 2.1 0 0 0-3 0L4 15.8V20z"/><path d="M13.5 6.5l4 4"/>',
        tv: '<rect x="2.8" y="4.5" width="18.4" height="12.5" rx="2.2"/><path d="M8.5 20.5h7M12 17v3.5"/>',
        sliders: '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
        grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2"/><circle cx="12" cy="12" r="7"/>',
        home: '<path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5H9v5.5H5.5A1.5 1.5 0 0 1 4 19z"/>',
        logout: '<path d="M14.5 4.5h3A1.5 1.5 0 0 1 19 6v12a1.5 1.5 0 0 1-1.5 1.5h-3"/><path d="M10 16.5L5.5 12 10 7.5M5.5 12H15"/>',
        star: '<path d="M12 3.6l2.55 5.2 5.75.83-4.16 4.05.98 5.72L12 16.7l-5.12 2.7.98-5.72L3.7 9.63l5.75-.83z" fill="currentColor" stroke="none"/>',
        film: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M7.5 4v16M16.5 4v16M3.5 9h4M3.5 15h4M16.5 9h4M16.5 15h4"/>',
        lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.4"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/>',
        trash: '<path d="M4.5 7h15M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7M6.5 7l.8 11.4A1.8 1.8 0 0 0 9.1 20h5.8a1.8 1.8 0 0 0 1.8-1.6L17.5 7M10.2 11v5M13.8 11v5"/>',
        link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.2-1.2"/>',
        volume: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11"/>',
        volumeOff: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
        sparkle: '<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z" fill="currentColor" stroke="none"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="currentColor" stroke="none"/>',
        shuffle: '<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
        shield: '<path d="M12 2.8l7.5 3.2v5.6c0 4.9-3.2 8.7-7.5 10.1-4.3-1.4-7.5-5.2-7.5-10.1V6L12 2.8z"/>',
        cast: '<path d="M3 7V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/><path d="M3 11a9 9 0 0 1 9 9M3 15a5 5 0 0 1 5 5"/><path d="M3.5 19.5h.01"/>',
        party: '<rect x="3" y="3.5" width="18" height="12" rx="2.2"/><path d="M10.4 7.2v4.6l4-2.3z" fill="currentColor"/><circle cx="7.5" cy="19" r="1.6"/><circle cx="12" cy="19" r="1.6"/><circle cx="16.5" cy="19" r="1.6"/>',
        episodes: '<rect x="3" y="6.5" width="14" height="11" rx="2"/><path d="M7 3.5h12a2 2 0 0 1 2 2v9.5"/><path d="M8.5 9.8v4.4l3.8-2.2z" fill="currentColor" stroke="none"/>',
        subtitles: '<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="M6.5 11h4.5M13.5 11h4M6.5 15h6.5M15.5 15h2"/>',
        skipForward: '<path d="M5 5.5v13l9.5-6.5L5 5.5z" fill="currentColor" stroke="none"/><path d="M18.5 5.5v13"/>',
        skipBack: '<path d="M19 5.5v13L9.5 12 19 5.5z" fill="currentColor" stroke="none"/><path d="M5.5 5.5v13"/>',
        stop: '<rect x="6" y="6" width="12" height="12" rx="1.6" fill="currentColor" stroke="none"/>',
        undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
        ticket: '<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2.2a2 2 0 0 0 0 3.6V16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.2a2 2 0 0 0 0-3.6V8z"/><path d="M9.5 6v12" stroke-dasharray="2.5 2.5"/>',
        qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h3v3h-3zM18 18h2.5v2.5H18zM18 14h2.5M14 18.5v2"/>',
        copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
        share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4M12 2v13"/>',
        smartphone: '<rect x="6" y="2.5" width="12" height="19" rx="2.4"/><path d="M11 18.2h2"/>',
        laptop: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M2 19h20"/>',
        server: '<rect x="3" y="3.5" width="18" height="6.5" rx="1.8"/><rect x="3" y="14" width="18" height="6.5" rx="1.8"/><circle cx="7" cy="6.75" r="1" fill="currentColor" stroke="none"/><circle cx="7" cy="17.25" r="1" fill="currentColor" stroke="none"/>',
        refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.7"/><path d="M20 4v4.7h-4.7"/>',
        download: '<path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5"/><path d="M4 19.5h16"/>',
        dockHome: '<path d="M4.5 10.6L11.1 4.8a1.4 1.4 0 0 1 1.8 0l6.6 5.8c.32.28.5.68.5 1.1V18a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 18v-6.3c0-.42.18-.82.5-1.1z"/><path d="M9.4 16.8h5.2"/>',
        dockHot: '<rect x="3.4" y="6.2" width="14.2" height="11.6" rx="2.4"/><path d="M7.2 3.4h11.2a2.2 2.2 0 0 1 2.2 2.2v9.4"/><path d="M9.1 9.6v4.8l4.1-2.4z" fill="currentColor" stroke="none"/>',
        dockSearch: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M19.8 19.8l-4.1-4.1"/>',
        bookmark: '<path d="M6.2 4.2h11.6a1.3 1.3 0 0 1 1.3 1.3v14.8L12 16l-7.1 4.3V5.5a1.3 1.3 0 0 1 1.3-1.3z"/>',
        moon: '<path d="M20.4 14.6A8.5 8.5 0 0 1 9.4 3.6a8.5 8.5 0 1 0 11 11z"/>',
        calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.2"/><path d="M8 3.2v3.2M16 3.2v3.2M3.5 9.8h17M8 14h3M13 14h3"/>',
        recordDot: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none"/>',
        arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
        arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
        moreHorizontal: '<circle cx="5.5" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.75" fill="currentColor" stroke="none"/>',
        externalLink: '<path d="M14 4h6v6M20 4l-8.5 8.5M18 13.5v4.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5"/>',
        collection: '<rect x="3.5" y="6.5" width="14" height="12" rx="2"/><path d="M7.5 3.5h11a2 2 0 0 1 2 2v10"/>',
        maximize: '<path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6"/>',
        flame: '<path d="M12 2.8c1.4 2.8 4.8 4.7 5.8 8.3a6.2 6.2 0 1 1-11.6 0c.5-1.8 1.6-3.2 2.6-4.1.2 1.5 1 2.5 2.1 2.9-.3-2.5.3-5 1.1-7.1z"/>',
        seerrIcon: '<path d="M7.2 18.2h9.6a3.7 3.7 0 0 0 .55-7.36A5.2 5.2 0 0 0 7.1 9.4a3.5 3.5 0 0 0 .1 8.8z"/><path d="M12 10.6v5.2M9.4 13.2h5.2"/>',
        book: '<path d="M2.5 5.5A2.5 2.5 0 0 1 5 3h5a3 3 0 0 1 2 1 3 3 0 0 1 2-1h5a2.5 2.5 0 0 1 2.5 2.5V19a1.5 1.5 0 0 1-1.5 1.5h-6a2.5 2.5 0 0 0-2 1 2.5 2.5 0 0 0-2-1H4A1.5 1.5 0 0 1 2.5 19z"/><path d="M12 4v16.5"/>',
        image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><circle cx="9" cy="10" r="1.5"/><path d="M20.5 15.5l-4.5-4.5-6 6-2.5-2.5-4 4"/>',
        barChart: '<path d="M4 20h16"/><rect x="6" y="11" width="3" height="7" rx="0.8"/><rect x="10.5" y="6" width="3" height="12" rx="0.8"/><rect x="15" y="9" width="3" height="9" rx="0.8"/>',
        music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
        headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
        repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
        listMusic: '<path d="M4 6h12M4 11h12M4 16h8"/><path d="M16 19V11l5-1v7"/><circle cx="14.5" cy="19" r="1.5"/><circle cx="19.5" cy="17" r="1.5"/>',
        folder: '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.5h7.5A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>',
        menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
        zoomIn: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M11 8v6M8 11h6"/>',
        messageSquare: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9l-5 4z"/>',
        bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
        send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
        passkey: '<circle cx="9.5" cy="7.5" r="3.5"/><path d="M3.5 19a6 6 0 0 1 9.8-4.6"/><circle cx="17.5" cy="14" r="2.6"/><path d="M17.5 16.6V21M17.5 19.2h2.2"/>',
        layers: '<path d="M12 3.5L3 8.2l9 4.7 9-4.7-9-4.7z"/><path d="M3 12.2l9 4.7 9-4.7"/><path d="M3 16.2l9 4.7 9-4.7"/>'
    };

    function formatClockSeconds(sec, useRound) {
        var n = Number(sec);
        if (!isFinite(n) || n <= 0) {
            return '0:00';
        }
        var total = useRound ? Math.round(n) : Math.floor(n);
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        var ss = (s < 10 ? '0' : '') + s;
        return h > 0 ? (h + ':' + (m < 10 ? '0' : '') + m + ':' + ss) : (m + ':' + ss);
    }

    function formatDurationMinutes(totalMins) {
        var minsNum = Math.round(Number(totalMins) || 0);
        if (minsNum <= 0) {
            return '';
        }
        var hrs = Math.floor(minsNum / 60);
        var mins = minsNum % 60;
        if (hrs > 0) {
            return mins > 0 ? (hrs + 'h ' + mins + 'm') : (hrs + 'h');
        }
        return mins + 'm';
    }

    function isLiveTvEnabledForCurrentProfile() {
        if (!state.config || state.config.enableLiveTv !== true) {
            return false;
        }
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
            return false;
        }
        // Watch-Party-scoped Guest Passes are denied Live TV server-side.
        if (typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope()) {
            return false;
        }
        var active = state.activeProfile;
        if (active && active.isKids) {
            return false;
        }
        if (active && active.id && typeof findProfileById === 'function') {
            var serverProf = findProfileById(active.id);
            if (serverProf && serverProf.allowLiveTv === false) {
                return false;
            }
        }
        if (active && active.allowLiveTv === false) {
            return false;
        }
        try {
            var ac = typeof resolveActiveApiClient === 'function' ? resolveActiveApiClient() : window.ApiClient;
            if (ac && ac._currentUser && ac._currentUser.Policy && ac._currentUser.Policy.EnableLiveTvAccess === false) {
                return false;
            }
        } catch (ePol) {}
        return true;
    }

    function icon(name, extraClass) {
        var safeExtra = extraClass ? sanitizeClassNames(extraClass) : '';
        return '<svg class="bfx-icon' + (safeExtra ? ' ' + safeExtra : '') + '" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"'
            + ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICON_PATHS[name] || '') + '</svg>';
    }

    function iconLabel(name, text) {
        return icon(name) + '<span>' + escapeHtml(text) + '</span>';
    }

    function getBrandName() {
        var custom = state.config && typeof state.config.customBrandName === 'string'
            ? state.config.customBrandName.trim()
            : '';
        return custom || 'StreamFlix';
    }

    function getBrandLogoText() {
        return getBrandName().toUpperCase();
    }

    function isRecentlyAdded(item) {
        if (!item || !item.DateCreated) {
            return false;
        }
        var created = Date.parse(item.DateCreated);
        return !isNaN(created) && (Date.now() - created) < 14 * 24 * 3600 * 1000;
    }

    function formatTimeLeft(item) {
        var ud = item && item.UserData;
        if (!ud || !ud.PlaybackPositionTicks || !item.RunTimeTicks) {
            return '';
        }
        var left = formatRuntimeTicks(Math.max(0, item.RunTimeTicks - ud.PlaybackPositionTicks));
        return left ? left.trim() + ' left' : '';
    }

    var OFFICIAL_RATING_COUNTRY_RE = /^(?:US|USA|GB|UK|CA|CAN|AU|AUS|NZ|DE|DEU|FR|FRA|ES|ESP|IT|ITA|NL|NLD|BE|BEL|CH|CHE|AT|AUT|SE|SWE|NO|NOR|DK|DNK|FI|FIN|IE|IRL|PT|PRT|PL|POL|CZ|CZE|HU|HUN|RO|ROU|RU|RUS|JP|JPN|KR|KOR|CN|CHN|TW|TWN|HK|HKG|SG|SGP|IN|IND|BR|BRA|MX|MEX|AR|ARG|ZA|ZAF|IL|ISR|TR|TUR|TH|THA|PH|PHL|MY|MYS|ID|IDN|UA|UKR|GR|GRC)\s*[:\-]\s*(?=\S)/i;
    var OFFICIAL_RATING_BOARD_RE = /^(?:MPAA|MPA|BBFC|OFLC|CBFC|EIRIN|ACB|KMRB|CHV|RATED|RATING|CERTIFICATION|CERT)(?:\s*[:\-]\s*|\s+)(?=\S)/i;
    var OFFICIAL_RATING_REASON_RE = /^(G|PG|PG[\s-]*13|R|NC[\s-]*17|TV[\s-]*Y7[\s-]*FV|TV[\s-]*Y7|TV[\s-]*Y|TV[\s-]*G|TV[\s-]*PG|TV[\s-]*14|TV[\s-]*MA)(?:\s+for\b.*|\s+[\-\u2013\u2014]\s+.*|\s*:\s+\S.*)$/i;
    var OFFICIAL_RATING_NOISE = { 'NONE': 1, 'N/A': 1, 'NA': 1, 'UNKNOWN': 1, '-': 1, '\u2014': 1, '?': 1, 'NULL': 1, 'UNSPECIFIED': 1 };
    var OFFICIAL_RATING_WEAK = { 'NR': 1, 'UNRATED': 1, 'APPROVED': 1, 'PASSED': 1 };
    var OFFICIAL_RATING_SEVERITY = {
        'TV-Y': 10, 'TV-Y7': 15, 'TV-Y7-FV': 18, 'G': 20, 'TV-G': 22, 'U': 24, 'ALL': 25, 'AL': 25, 'TP': 25, 'APTA': 25, 'L': 25, 'FSK 0': 26, '0': 26,
        'FSK 6': 30, '6': 30, 'PG': 35, 'TV-PG': 37, 'M/PG': 38, 'GP': 38, 'PG-8': 38, 'U/A': 39,
        '10': 40, '11': 41, '12': 44, '12+': 44, '12A': 45, 'PG12': 45, 'FSK 12': 46, 'U/A 13+': 48, 'M': 49,
        'PG-13': 55, 'TV-14': 57, '14': 58, '14+': 58, '14A': 59, 'VM14': 59,
        '15': 64, '15+': 64, '15A': 65, 'MA15+': 66, 'R15+': 67,
        '16': 70, '16+': 70, 'A16': 71, 'K-16': 71, 'R16': 72, 'RP16': 72, 'NC16': 72, 'FSK 16': 73, 'U/A 16+': 73,
        'R': 80, 'R17': 82, '18': 85, '18+': 85, '18A': 86, 'A18': 86, 'K-18': 86, 'M18': 86, 'VM18': 86, 'FSK 18': 87, 'R18': 88, 'R18+': 89, 'A (18+)': 89,
        '19': 90, 'NC-17': 92, 'TV-MA': 93, 'R21': 95, 'X18': 96, 'X18+': 96, 'X': 97, 'XXX': 98, 'ADULT': 99,
        'APPROVED': 500, 'PASSED': 501, 'NR': 502, 'UNRATED': 503
    };

    function getOfficialRatingSortRank(label) {
        var key = String(label || '').trim().toUpperCase();
        return OFFICIAL_RATING_SEVERITY[key] || 400;
    }

    function isProtectedSlashToken(str, slashIdx) {
        var before1 = slashIdx >= 1 ? str.charAt(slashIdx - 1).toUpperCase() : '';
        var before2 = slashIdx >= 2 ? str.charAt(slashIdx - 2) : '';
        var after1 = slashIdx + 1 < str.length ? str.charAt(slashIdx + 1).toUpperCase() : '';
        var after2 = slashIdx + 2 < str.length ? str.charAt(slashIdx + 2).toUpperCase() : '';
        var after3 = slashIdx + 3 < str.length ? str.charAt(slashIdx + 3) : '';
        var wordBefore = !before2 || !/[A-Z0-9]/i.test(before2);
        var wordAfter1 = !after2 || !/[A-Z0-9]/i.test(after2);
        var wordAfter2 = !after3 || !/[A-Z0-9]/i.test(after3);
        if (!wordBefore) {
            return false;
        }
        if ((before1 === 'U' && after1 === 'A' && wordAfter1)
            || (before1 === 'N' && (after1 === 'R' || after1 === 'A') && wordAfter1)) {
            return true;
        }
        if (before1 === 'M' && after1 === 'P' && after2 === 'G' && wordAfter2) {
            return true;
        }
        return false;
    }

    function splitOfficialRatingParts(str) {
        var parts = [];
        var start = 0;
        var parenDepth = 0;
        for (var i = 0; i < str.length; i++) {
            var ch = str.charAt(i);
            if (ch === '(') {
                parenDepth++;
            } else if (ch === ')') {
                if (parenDepth > 0) { parenDepth--; }
            } else if (parenDepth === 0 && (ch === '/' || ch === '|' || ch === ';' || ch === ',')) {
                if (ch === '/' && isProtectedSlashToken(str, i)) {
                    continue;
                }
                parts.push(str.slice(start, i));
                start = i + 1;
            }
        }
        parts.push(str.slice(start));
        return parts;
    }

    function normalizeSingleOfficialRatingToken(part) {
        var s = String(part || '').replace(/\s+/g, ' ').trim();
        if (!s) {
            return '';
        }
        // Preserve India's Adults-only CBFC "IN:A" distinct from Mexico's all-ages "MX:A"
        if (/^(?:IN|IND)\s*[:\-]\s*A$/i.test(s)) {
            return 'A (18+)';
        }
        for (var pass = 0; pass < 6 && s; pass++) {
            var prev = s;
            if (s.charAt(0) === '(' && s.charAt(s.length - 1) === ')') {
                var unwrapped = s.slice(1, -1).trim();
                if (unwrapped) { s = unwrapped; }
            }
            if (/^(?:IN|IND)\s*[:\-]\s*A$/i.test(s)) {
                return 'A (18+)';
            }
            s = s.replace(OFFICIAL_RATING_COUNTRY_RE, '').trim();
            s = s.replace(OFFICIAL_RATING_BOARD_RE, '').trim();
            if (s === prev) {
                break;
            }
        }
        // Only strip trailing parenthetical notes when preceded by real non-separator text
        var openIdx = s.lastIndexOf('(');
        if (openIdx > 0 && s.charAt(s.length - 1) === ')') {
            var beforeParen = s.slice(0, openIdx).trim();
            if (beforeParen && !/[:\-]$/.test(beforeParen)) {
                s = beforeParen;
            }
        }
        var reasonMatch = s.match(OFFICIAL_RATING_REASON_RE);
        if (reasonMatch && reasonMatch[1]) {
            s = reasonMatch[1].trim();
        }
        s = s.replace(/\s+/g, ' ').trim();
        if (!s) {
            return '';
        }
        // Strip leading French negative-age prefix like "-16", "-18", "-12"
        var frNegMatch = s.match(/^-(\d{1,2}\+?)$/);
        if (frNegMatch) {
            s = frNegMatch[1];
        }
        var upper = s.toUpperCase();
        if (OFFICIAL_RATING_NOISE[upper]) {
            return '';
        }
        if (/^PG[\s-]*13$/.test(upper)) { return 'PG-13'; }
        if (/^NC[\s-]*17$/.test(upper)) { return 'NC-17'; }
        if (/^TV[\s-]*Y7[\s-]*FV$/.test(upper)) { return 'TV-Y7-FV'; }
        if (/^TV[\s-]*Y7(?:[\s-]+[DLSV]+)?$/.test(upper)) { return 'TV-Y7'; }
        if (/^TV[\s-]*Y$/.test(upper)) { return 'TV-Y'; }
        if (/^TV[\s-]*G$/.test(upper)) { return 'TV-G'; }
        if (/^TV[\s-]*PG(?:[\s-]+[DLSV]+)?$/.test(upper)) { return 'TV-PG'; }
        if (/^TV[\s-]*14(?:[\s-]+[DLSV]+)?$/.test(upper)) { return 'TV-14'; }
        if (/^TV[\s-]*MA(?:[\s-]+[DLSV]+)?$/.test(upper)) { return 'TV-MA'; }
        if (/^MA[\s-]*15\+?$/.test(upper)) { return 'MA15+'; }
        if (/^R[\s-]*18\+$/.test(upper)) { return 'R18+'; }
        if (/^R[\s-]*18$/.test(upper)) { return 'R18'; }
        if (/^R[\s-]*17$/.test(upper)) { return 'R17'; }
        if (/^R[\s-]*15\+$/.test(upper)) { return 'R15+'; }
        if (/^X[\s-]*18\+$/.test(upper)) { return 'X18+'; }
        if (/^X[\s-]*18$/.test(upper)) { return 'X18'; }
        if (/^NC[\s-]*16$/.test(upper)) { return 'NC16'; }
        if (/^M[\s-]*18$/.test(upper)) { return 'M18'; }
        var kMatch = upper.match(/^K[\s-]*(16|18)$/);
        if (kMatch) { return 'K-' + kMatch[1]; }
        var fskMatch = upper.match(/^FSK[\s-]*(?:AB\s*)?(\d{1,2})\+?$/);
        if (fskMatch) { return 'FSK ' + fskMatch[1]; }
        var abMatch = upper.match(/^AB\s*(\d{1,2})$/);
        if (abMatch) { return abMatch[1] + '+'; }
        if (/^(?:NOT[\s-]*RATED|N\/R|NR)$/.test(upper)) { return 'NR'; }
        if (/^(?:UNRATED|UR)$/.test(upper)) { return 'Unrated'; }
        if (upper === 'APPROVED') { return 'Approved'; }
        if (upper === 'PASSED') { return 'Passed'; }
        var uaMatch = upper.match(/^U\/A(?:\s*(\d{1,2}\+?))?$/);
        if (uaMatch) { return uaMatch[1] ? ('U/A ' + uaMatch[1]) : 'U/A'; }
        if (upper === 'M/PG') { return 'M/PG'; }
        if (s.length <= 7 && /^[A-Z0-9][A-Z0-9.+\-\s/]*$/.test(upper)) {
            return upper;
        }
        return s;
    }

    function parseOfficialRatingTokens(raw) {
        if (raw == null) {
            return [];
        }
        var str = String(raw).replace(/\s+/g, ' ').trim();
        if (!str) {
            return [];
        }
        var parts = splitOfficialRatingParts(str);
        var out = [];
        var seen = {};
        for (var i = 0; i < parts.length; i++) {
            var clean = normalizeSingleOfficialRatingToken(parts[i]);
            if (!clean) {
                continue;
            }
            var key = clean.toUpperCase();
            if (!seen[key]) {
                seen[key] = true;
                out.push(clean);
            }
        }
        return out;
    }

    function formatOfficialRating(raw) {
        var tokens = parseOfficialRatingTokens(raw);
        if (!tokens.length) {
            return '';
        }
        if (tokens.length === 1) {
            return tokens[0];
        }
        // Prefer concrete ratings over weak fallbacks (NR/Unrated/Approved/Passed),
        // and when multiple distinct ratings exist, display the strictest one.
        var best = '';
        var bestSev = -1;
        for (var i = 0; i < tokens.length; i++) {
            var key = tokens[i].toUpperCase();
            if (OFFICIAL_RATING_WEAK[key]) {
                continue;
            }
            var sev = OFFICIAL_RATING_SEVERITY[key] || 0;
            if (!best || sev > bestSev) {
                best = tokens[i];
                bestSev = sev;
            }
        }
        return best || tokens[0];
    }

    function buildMaturityPillHtml(rawRating) {
        var clean = formatOfficialRating(rawRating);
        if (!clean) {
            return '';
        }
        var rawStr = String(rawRating || '').replace(/\s+/g, ' ').trim();
        var titleAttr = (rawStr && rawStr.toUpperCase() !== clean.toUpperCase())
            ? (' title="' + escapeHtml('Official rating: ' + rawStr) + '"')
            : '';
        return '<span class="streamflix-maturity-pill"' + titleAttr + ' aria-label="' + escapeHtml('Rated ' + clean) + '">' + escapeHtml(clean) + '</span>';
    }

    function getItemLogoUrl(item, maxWidth) {
        if (!item || !item.ImageTags || !item.ImageTags.Logo) {
            return '';
        }
        return apiBase() + '/Items/' + encodeURIComponent(item.Id) + '/Images/Logo?maxWidth=' + (maxWidth || 800) + '&quality=90&tag=' + encodeURIComponent(item.ImageTags.Logo);
    }
