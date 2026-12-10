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

    var VERSION = '1.0.1.2';
    var memoryStorageFallback = {};
    var sessionMemoryFallback = {};
    var TV_PAIR_PENDING_KEY = 'streamflix_pending_tv_pair_v1';
    // Household session issued by the server ({ token, authKind, providerName, email, username, userId, name, picture, isAdmin, guestPassId, lockedProfileId, expiresAt })
    var GOOGLE_KEY = 'streamflix_session_v7';
    var ADMIN_AUTH_KEY = 'streamflix_admin_auth_v1';
    var OAUTH_STATE_KEY = 'streamflix_oauth_state';
    var OIDC_PENDING_KEY = 'streamflix_oidc_pending_v1';
    var GOOGLE_DESKTOP_PENDING_KEY = 'streamflix_google_desktop_pending_v1';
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
    var RECENT_SEARCHES_PREFIX = 'streamflix_recent_searches_v1_';
    var HUB_SWR_CACHE_PREFIX = 'streamflix_hub_swr_v2_';
    var NOTIF_SEEN_PREFIX = 'streamflix_notif_seen_v1_';
    var BEDTIME_UNLOCK_PREFIX = 'streamflix_bedtime_unlock_v1_';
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
        requireGoogleAuth: true,
        enableGoogleSignIn: true,
        enableCustomOidc: false,
        oidcConfigured: false,
        oidcProviderName: 'Single Sign-On',
        oidcRequireAllowlist: false,
        hasOidcClientSecret: false,
        allowStandardJellyfinLogin: false,
        allowAdminFallbackLogin: false,
        adminFallbackLanOnly: false,
        bypassLoginGateOnLan: false,
        treatTailscaleAsLocalLan: true,
        isLocalLan: false,
        canShowAdminFallback: false,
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
        enableCustomClientApi: true,
        visualPreset: 'netflix',
        cardDensity: 'standard',
        uiScale: 'standard',
        uiLanguage: 'auto',
        homeRowOrder: [],
        homeHiddenRows: [],
        showLibrariesInNav: true,
        navHiddenBuiltIns: [],
        navLibraryIds: [],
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
        heroPaused: false,
        heroPreviewMuted: true,
        heroVideoActive: false,
        heroVideoItemId: '',
        heroTrailerCache: {},
        heroTrailerInFlight: {},
        heroTrailerAttemptedSlide: '',
        notificationsOpen: false,
        notificationsLoadedForUser: '',
        notificationsLoading: false,
        notifications: [],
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
        browseFilter: null,
        libraryBrowser: null,
        libraryBrowserSeq: 0,
        libraryViewData: {},
        liveTvData: null,
        liveTvEpg: null,
        liveTvUi: { tab: 'all', filter: '', epgOffsetMins: 0 },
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
            allMovies: [],
            allSeries: [],
            collectionsItems: [],
            totalMoviesCount: 0,
            totalSeriesCount: 0,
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

    // CACHED_CONFIG_KEY is shared across users/profiles: never persist or hydrate scoped artwork/library lists through it.
    function stripScopedConfigFields(cfg) {
        if (!cfg || typeof cfg !== 'object') {
            return cfg;
        }
        var copy = {};
        Object.keys(cfg).forEach(function (k) {
            if (k !== 'showcaseItems' && k !== 'serverLibraries') {
                copy[k] = cfg[k];
            }
        });
        return copy;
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
        if (cleanCode && window.location && window.location.origin) {
            try {
                if (window.ApiClient && typeof window.ApiClient.getUrl === 'function') {
                    return new URL(window.ApiClient.getUrl('StreamFlix/Guest/' + encodeURIComponent(cleanCode)), window.location.origin).href;
                }
            } catch (eUrl) {}
            var basePath = String((window.location && window.location.pathname) || '').replace(/\/web\/?(index\.html)?$/i, '');
            return window.location.origin + basePath.replace(/\/$/, '') + '/StreamFlix/Guest/' + encodeURIComponent(cleanCode);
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
        refresh: '<path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/>',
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
        seerrIcon: '<path d="M7.2 18.2h9.6a3.7 3.7 0 0 0 .55-7.36A5.2 5.2 0 0 0 7.1 9.4a3.5 3.5 0 0 0 .1 8.8z"/><path d="M12 10.6v5.2M9.4 13.2h5.2"/>'
    };

    function isLiveTvEnabledForCurrentProfile() {
        if (!state.config || state.config.enableLiveTv !== true) {
            return false;
        }
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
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

    function getItemLogoUrl(item, maxWidth) {
        if (!item || !item.ImageTags || !item.ImageTags.Logo) {
            return '';
        }
        return apiBase() + '/Items/' + encodeURIComponent(item.Id) + '/Images/Logo?maxWidth=' + (maxWidth || 800) + '&quality=90&tag=' + encodeURIComponent(item.ImageTags.Logo);
    }

    function normalizeGuid(id) {
        return String(id || '').replace(/-/g, '').toLowerCase();
    }

    function isJellyfinMediaPlayerApp() {
        try {
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            if (/JellyfinMediaPlayer|\bJMP\/|JellyfinDesktop/i.test(ua)) {
                return true;
            }
            if (window.NativeShell && window.jmpInfo) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function isBundledLocalProtocolOnly() {
        try {
            if (window.location && /^(file|qrc):/i.test(window.location.protocol || '')) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function isStreamFlixRuntimeEnabled() {
        if (state.pluginDisabled || isBundledLocalProtocolOnly()) {
            return false;
        }
        if (state.config && state.config.enableStreamFlixUi === false) {
            return false;
        }
        return true;
    }

    function resolveActiveApiClient() {
        try {
            if (window.ApiClient) {
                return window.ApiClient;
            }
            var mgrs = [
                window.ServerConnections,
                window.ConnectionManager,
                window.Emby && window.Emby.ConnectionManager
            ];
            for (var i = 0; i < mgrs.length; i++) {
                var cm = mgrs[i];
                if (cm && typeof cm.currentApiClient === 'function') {
                    var cur = cm.currentApiClient();
                    if (cur) {
                        return cur;
                    }
                }
            }
        } catch (e) {}
        return null;
    }

    function resolveDetectedSubpathPrefix() {
        try {
            if (typeof document !== 'undefined') {
                var curtain = document.getElementById('sf-boot-curtain');
                var attr = curtain && curtain.getAttribute('data-sf-base');
                if (attr) {
                    var cleanAttr = String(attr).trim().replace(/\/+$/, '');
                    if (cleanAttr && cleanAttr !== '/') {
                        return cleanAttr.charAt(0) === '/' ? cleanAttr : ('/' + cleanAttr);
                    }
                }
            }
            if (typeof window !== 'undefined' && window.location && window.location.pathname) {
                var p = String(window.location.pathname);
                var low = p.toLowerCase();
                var webIdx = low.indexOf('/web/');
                if (webIdx === -1 && /\/web$/i.test(p)) {
                    webIdx = p.length - 4;
                }
                if (webIdx > 0) {
                    var sub = p.slice(0, webIdx).replace(/\/+$/, '');
                    if (sub && sub !== '/') {
                        return sub.charAt(0) === '/' ? sub : ('/' + sub);
                    }
                }
            }
        } catch (e) {}
        return '';
    }

    function apiBase() {
        var ac = resolveActiveApiClient();
        if (ac && typeof ac.serverAddress === 'function') {
            var addr = ac.serverAddress();
            if (addr) {
                return addr.replace(/\/+$/, '');
            }
        }
        return window.location.origin + resolveDetectedSubpathPrefix();
    }

    function isSafeSameOriginUrl(urlStr) {
        if (!urlStr || typeof urlStr !== 'string') {
            return false;
        }
        var trimmed = urlStr.trim();
        if (!trimmed || trimmed.indexOf('//') === 0) {
            return false;
        }
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:/i.test(trimmed)) {
            return false;
        }
        try {
            var resolved = new URL(trimmed, window.location.origin);
            if (resolved.origin === window.location.origin) {
                return true;
            }
            var base = apiBase();
            if (base) {
                var baseOrigin = new URL(base, window.location.origin).origin;
                if (resolved.origin === baseOrigin) {
                    return true;
                }
            }
        } catch (e) {}
        return false;
    }

    function getJellyfinDeviceInfo() {
        var deviceId = 'streamflix-web-client';
        var deviceName = 'StreamFlix Web';
        var appName = 'Jellyfin Web';
        var appVersion = '10.11.0';
        try {
            var storedDeviceId = localStorage.getItem('_deviceId2');
            if (storedDeviceId) {
                deviceId = storedDeviceId;
            }
            var ac = resolveActiveApiClient();
            if (ac) {
                if (typeof ac.deviceId === 'function' && ac.deviceId()) {
                    deviceId = ac.deviceId();
                } else if (ac._deviceId) {
                    deviceId = ac._deviceId;
                }
                if (typeof ac.deviceName === 'function' && ac.deviceName()) {
                    deviceName = ac.deviceName();
                } else if (ac._deviceName) {
                    deviceName = ac._deviceName;
                }
                if (typeof ac.appName === 'function' && ac.appName()) {
                    appName = ac.appName();
                } else if (ac._appName) {
                    appName = ac._appName;
                }
                if (typeof ac.appVersion === 'function' && ac.appVersion()) {
                    appVersion = ac.appVersion();
                } else if (ac._appVersion) {
                    appVersion = ac._appVersion;
                }
            }
        } catch (e) {}
        return {
            deviceId: deviceId,
            deviceName: deviceName,
            appName: appName,
            appVersion: appVersion
        };
    }

    function getEmbyAuthHeader(token) {
        var dev = getJellyfinDeviceInfo();
        var cleanTok = sanitizeHeaderField(token);
        var header = 'MediaBrowser Client="' + sanitizeHeaderField(dev.appName)
            + '", Device="' + sanitizeHeaderField(dev.deviceName)
            + '", DeviceId="' + sanitizeHeaderField(dev.deviceId)
            + '", Version="' + sanitizeHeaderField(dev.appVersion) + '"';
        if (cleanTok) {
            header += ', Token="' + cleanTok + '"';
        }
        return header;
    }

    function isAdminRouteHash() {
        if (state.embeddedAdminModalOpen) {
            return true;
        }
        var h = (window.location.hash || '').toLowerCase();
        return h.indexOf('configurationpage') !== -1
            || h.indexOf('dashboard') !== -1
            || h.indexOf('#/metadata') === 0
            || h.indexOf('#!/metadata') === 0;
    }

    function saveAdminAuth(authObj) {
        if (!authObj || !authObj.accessToken || !authObj.userId) {
            return;
        }
        var clean = {
            userId: String(authObj.userId),
            userName: String(authObj.userName || (authObj.user && (authObj.user.Name || authObj.user.name)) || 'Administrator'),
            accessToken: String(authObj.accessToken),
            serverId: String(authObj.serverId || (state.config && state.config.serverId) || ''),
            user: authObj.user || {
                Id: String(authObj.userId),
                Name: String(authObj.userName || 'Administrator'),
                Policy: { IsAdministrator: true }
            }
        };
        if (!clean.user.Policy && clean.user.policy) {
            clean.user.Policy = clean.user.policy;
        }
        if (!clean.user.Policy) {
            clean.user.Policy = { IsAdministrator: true };
        } else {
            clean.user.Policy.IsAdministrator = true;
        }
        state.adminAuth = clean;
        saveJson(ADMIN_AUTH_KEY, clean);
    }

    function clearAdminAuth() {
        state.adminAuth = null;
        state.adminWarmAttempted = false;
        saveJson(ADMIN_AUTH_KEY, null);
    }

    function getActiveAdminAuthForRoute() {
        if (!isAdminRouteHash()) {
            return null;
        }
        if ((state.config && state.config.isGuestPass) || (state.googleUser && state.googleUser.authKind === 'guest_pass')) {
            return null;
        }
        if (state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId) {
            return state.adminAuth;
        }
        return null;
    }

    function getActiveToken() {
        var ac = resolveActiveApiClient();
        if (!isStreamFlixRuntimeEnabled()) {
            return ac && typeof ac.accessToken === 'function' ? ac.accessToken() : null;
        }
        var adm = getActiveAdminAuthForRoute();
        if (adm) {
            return adm.accessToken;
        }
        if (isAdminRouteHash()) {
            if (state.activeProfile && state.activeProfile.isAdmin && state.activeProfile.accessToken) {
                return state.activeProfile.accessToken;
            }
            if (!state.activeProfile && ac && typeof ac.accessToken === 'function') {
                return ac.accessToken();
            }
            if (ac && ac._currentUser && ac._currentUser.Policy && ac._currentUser.Policy.IsAdministrator && typeof ac.accessToken === 'function') {
                return ac.accessToken();
            }
            return null;
        }
        return (state.activeProfile && state.activeProfile.accessToken)
            || (ac && typeof ac.accessToken === 'function' ? ac.accessToken() : null);
    }

    function getActiveUserId() {
        var ac = resolveActiveApiClient();
        if (!isStreamFlixRuntimeEnabled()) {
            return ac && typeof ac.getCurrentUserId === 'function' ? ac.getCurrentUserId() : null;
        }
        var adm = getActiveAdminAuthForRoute();
        if (adm) {
            return adm.userId;
        }
        if (isAdminRouteHash()) {
            if (state.activeProfile && state.activeProfile.isAdmin && state.activeProfile.jellyfinUserId) {
                return state.activeProfile.jellyfinUserId;
            }
            if (!state.activeProfile && ac && typeof ac.getCurrentUserId === 'function') {
                return ac.getCurrentUserId();
            }
            if (ac && ac._currentUser && ac._currentUser.Policy && ac._currentUser.Policy.IsAdministrator && typeof ac.getCurrentUserId === 'function') {
                return ac.getCurrentUserId();
            }
            return null;
        }
        return (state.activeProfile && state.activeProfile.jellyfinUserId)
            || (ac && typeof ac.getCurrentUserId === 'function' ? ac.getCurrentUserId() : null);
    }

    function buildJellyfinAuthHeaders(extraHeaders) {
        var h = {};
        if (extraHeaders) {
            Object.keys(extraHeaders).forEach(function (k) {
                h[k] = extraHeaders[k];
            });
        }
        if (!h['Accept']) {
            h['Accept'] = 'application/json';
        }
        var token = sanitizeHeaderField(getActiveToken());
        if (token) {
            var authVal = getEmbyAuthHeader(token);
            h['Authorization'] = authVal;
            h['X-Emby-Authorization'] = authVal;
            h['X-Emby-Token'] = token;
        }
        return h;
    }

    function stampServerIdOnItems(payload) {
        try {
            var sid = resolveKnownServerId();
            if (!sid || !payload) {
                return payload;
            }
            var list = Array.isArray(payload) ? payload : (Array.isArray(payload.Items) ? payload.Items : null);
            if (list) {
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && typeof list[i] === 'object') {
                        if (!list[i].ServerId) {
                            list[i].ServerId = sid;
                        }
                        if (list[i].Id) {
                            putCachedItem(list[i].Id, list[i]);
                        }
                    }
                }
            } else if (payload.Id && !payload.ServerId) {
                payload.ServerId = sid;
                putCachedItem(payload.Id, payload);
            }
        } catch (e) {}
        return payload;
    }

    var CLIENT_ERROR_CODE_MAP = {
        google_required: 'SF-AUTH-101',
        auth_required: 'SF-AUTH-101',
        jellyfin_auth_required: 'SF-AUTH-110',
        invalid_credentials: 'SF-AUTH-102',
        login_locked: 'SF-AUTH-103',
        google_disabled: 'SF-AUTH-104',
        google_not_configured: 'SF-AUTH-104',
        google_unverified: 'SF-AUTH-105',
        not_approved: 'SF-AUTH-106',
        standard_login_disabled: 'SF-AUTH-107',
        admin_fallback_disabled: 'SF-AUTH-108',
        lan_only: 'SF-AUTH-108',
        remote_access_disabled: 'SF-AUTH-111',
        cross_origin_forbidden: 'SF-AUTH-112',
        quickconnect_disabled: 'SF-AUTH-107',
        quickconnect_invalid: 'SF-AUTH-102',
        quickconnect_expired: 'SF-AUTH-102',
        oidc_disabled: 'SF-OIDC-201',
        oidc_unconfigured: 'SF-OIDC-201',
        oidc_discovery_failed: 'SF-OIDC-202',
        oidc_state_invalid: 'SF-OIDC-203',
        oidc_handoff_expired: 'SF-OIDC-203',
        oidc_begin_failed: 'SF-OIDC-204',
        oidc_exchange_failed: 'SF-OIDC-204',
        oidc_callback_error: 'SF-OIDC-205',
        oidc_session_invalid: 'SF-OIDC-205',
        oidc_not_approved: 'SF-OIDC-205',
        oidc_poll_invalid: 'SF-OIDC-206',
        profile_not_found: 'SF-PROF-300',
        profile_unlinked: 'SF-PROF-301',
        auth_failed: 'SF-PROF-302',
        user_disabled: 'SF-PROF-303',
        google_lock: 'SF-PROF-304',
        google_locked: 'SF-PROF-304',
        google_lock_forbidden: 'SF-PROF-304',
        admin_link_forbidden: 'SF-PROF-305',
        link_change_forbidden: 'SF-PROF-305',
        invalid_link: 'SF-PROF-306',
        admin_profile_required: 'SF-PROF-307',
        profile_account_mismatch: 'SF-PROF-307',
        profile_protection_required: 'SF-PROF-307',
        bedtime_locked: 'SF-PROF-308',
        profile_bedtime_locked: 'SF-PROF-308',
        pin_required: 'SF-PIN-310',
        adult_pin_required: 'SF-PIN-311',
        pin_invalid: 'SF-PIN-312',
        pin_locked: 'SF-PIN-313',
        seerr_forbidden: 'SF-SEERR-401',
        seerr_permission_denied: 'SF-SEERR-401',
        seerr_cancel_forbidden: 'SF-SEERR-401',
        seerr_unreachable: 'SF-SEERR-402',
        seerr_timeout: 'SF-SEERR-403',
        seerr_request_failed: 'SF-SEERR-404',
        seerr_cancel_failed: 'SF-SEERR-404',
        invalid_media: 'SF-SEERR-404',
        seerr_quota_exceeded: 'SF-SEERR-405',
        seerr_rate_limited: 'SF-SEERR-406',
        rate_limited: 'SF-REQ-749',
        guest_passes_disabled: 'SF-GUEST-501',
        guest_invalid: 'SF-GUEST-502',
        guest_expired: 'SF-GUEST-502',
        guest_handoff_missing: 'SF-GUEST-502',
        guest_handoff_expired: 'SF-GUEST-502',
        guest_locked: 'SF-GUEST-503',
        guest_pass_restricted: 'SF-GUEST-504',
        guest_pass_permission_required: 'SF-GUEST-504',
        guest_profile_locked: 'SF-GUEST-504',
        guest_profile_invalid: 'SF-GUEST-504',
        guest_user_unavailable: 'SF-GUEST-504',
        guest_auth_failed: 'SF-GUEST-504',
        guest_admin_forbidden: 'SF-GUEST-505',
        admin_profile_forbidden: 'SF-GUEST-505',
        admin_required: 'SF-ADMIN-601',
        admin_only: 'SF-ADMIN-601',
        admin_not_found: 'SF-REQ-743',
        admin_token_failed: 'SF-SRV-750',
        boot_blocked: 'SF-BOOT-001',
        room_not_found: 'SF-WP-622',
        host_only: 'SF-WP-621',
        watch_party_disabled: 'SF-WP-621',
        watchparty_disabled: 'SF-WP-621',
        watchparty_media_forbidden: 'SF-WP-621',
        guest_forbidden: 'SF-WP-621',
        external_profile_forbidden: 'SF-WP-621',
        kids_forbidden: 'SF-WP-621',
        invalid_position: 'SF-WP-620',
        invalid_targets: 'SF-WP-620',
        invalid_payload: 'SF-REQ-740',
        invalid_item_id: 'SF-REQ-740',
        invalid_code: 'SF-REQ-740',
        code_expired: 'SF-REQ-744',
        item_not_found: 'SF-REQ-744',
        ui_render_fault: 'SF-UI-801',
        client_api_disabled: 'SF-API-901',
        client_api_auth_required: 'SF-API-902',
        client_api_scope_disabled: 'SF-API-903',
        client_api_rate_limited: 'SF-API-904',
        client_api_origin_denied: 'SF-API-905'
    };

    function resolveStreamFlixErrorCode(status, symbolicCode, path) {
        var sym = String(symbolicCode || '').trim().toLowerCase();
        var p = String(path || '').toLowerCase();
        if (sym === 'rate_limited' && p.indexOf('/seerr/') !== -1) {
            return 'SF-SEERR-406';
        }
        if (sym && CLIENT_ERROR_CODE_MAP[sym]) {
            return CLIENT_ERROR_CODE_MAP[sym];
        }
        if (p.indexOf('/api/v1/') !== -1) {
            if (status === 400) { return 'SF-REQ-740'; }
            if (status === 401) { return 'SF-API-902'; }
            if (status === 403) { return 'SF-API-903'; }
            if (status === 404) { return 'SF-REQ-744'; }
            if (status === 429) { return 'SF-API-904'; }
            return 'SF-SRV-750';
        }
        if (p.indexOf('/adminconfig') !== -1) {
            return status === 403 ? 'SF-ADMIN-601' : 'SF-ADMIN-602';
        }
        if (p.indexOf('/auth/tvpair/') !== -1) {
            if (status === 429) { return 'SF-AUTH-103'; }
            if (status === 401) { return 'SF-AUTH-101'; }
            if (status === 403) { return 'SF-REQ-743'; }
            if (status === 404) { return 'SF-REQ-744'; }
            return status === 400 ? 'SF-REQ-740' : 'SF-SRV-750';
        }
        if (p.indexOf('/seerr/') !== -1) {
            if (status === 504) { return 'SF-SEERR-403'; }
            if (status === 429) { return 'SF-SEERR-405'; }
            if (status === 403) { return 'SF-SEERR-401'; }
            return status >= 500 ? 'SF-SEERR-402' : 'SF-SEERR-404';
        }
        if (p.indexOf('/oidc/') !== -1) {
            return (status === 401 || status === 403) ? 'SF-OIDC-205' : 'SF-OIDC-204';
        }
        if (p.indexOf('/guest') !== -1) {
            return status === 429 ? 'SF-GUEST-503' : (status === 403 ? 'SF-GUEST-504' : 'SF-GUEST-502');
        }
        if (p.indexOf('/watchparty') !== -1) {
            return status === 404 ? 'SF-WP-622' : (status === 403 ? 'SF-WP-621' : 'SF-WP-620');
        }
        if (p.indexOf('/profiles') !== -1) {
            if (status === 409) { return 'SF-PROF-301'; }
            if (status === 429) { return 'SF-PIN-313'; }
            if (status === 404) { return 'SF-PROF-300'; }
            return 'SF-PROF-306';
        }
        if (p.indexOf('/hub/bootstrap') !== -1) {
            return status === 401 ? 'SF-AUTH-101' : 'SF-HUB-701';
        }
        if (status === 400) { return 'SF-REQ-740'; }
        if (status === 401) { return 'SF-AUTH-101'; }
        if (status === 403) { return 'SF-REQ-743'; }
        if (status === 404) { return 'SF-REQ-744'; }
        if (status === 429) { return 'SF-REQ-749'; }
        return status >= 500 ? 'SF-SRV-750' : '';
    }

    var STREAMFLIX_GITHUB_ERROR_DOCS_URL = 'https://github.com/streamflix-dev/jellyfin-streamflix/wiki/Error-Codes';

    function extractStreamFlixErrorCode(text) {
        var m = /\b(SF-[A-Z]+-\d{2,3})\b/.exec(String(text || '').toUpperCase());
        return m ? m[1] : '';
    }

    function getStreamFlixErrorDocsUrl(code) {
        var extracted = extractStreamFlixErrorCode(code);
        if (extracted) {
            return STREAMFLIX_GITHUB_ERROR_DOCS_URL + '#' + extracted.toLowerCase();
        }
        return STREAMFLIX_GITHUB_ERROR_DOCS_URL;
    }

    function sanitizeDiagnosticText(raw) {
        return String(raw || '')
            .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted-email]')
            .replace(/(token|api_key|secret|stateId|pollSecret)=[^&\s]+/gi, '$1=[redacted]')
            .slice(0, 280);
    }

    function buildDiagnosticReportMarkdown(opts) {
        opts = opts || {};
        var last = state.lastDiagnosticError || {};
        var rawCode = opts.code || extractStreamFlixErrorCode(opts.message) || extractStreamFlixErrorCode(last.code) || '';
        var code = rawCode || 'Manual snapshot';
        var cleanRoute = String(opts.route || last.route || ((window.location && window.location.hash) || '#/home')).split('?')[0];
        var sub = resolveDetectedSubpathPrefix() || '/ (root)';
        var lines = [
            '### StreamFlix Diagnostic Report',
            '- **Error Code:** `' + code + '`',
            '- **Reference Guide:** ' + getStreamFlixErrorDocsUrl(rawCode),
            '- **StreamFlix Version:** `' + ((state.config && state.config.version) || VERSION) + '`',
            '- **HTTP Status / Endpoint:** `' + (opts.status || last.status || 'n/a') + '` · `' + sanitizeDiagnosticText(cleanRoute) + '`',
            '- **Subpath / Layout:** `' + sub + '` · `' + (isJellyfinMediaPlayerApp() ? 'Desktop (JMP)' : 'Web Browser') + '`',
            '- **Phase:** `' + (state.appPhase || 'UNKNOWN') + '`',
            '- **Message:** ' + sanitizeDiagnosticText(opts.message || last.message || 'Manual diagnostic snapshot'),
            '- **Timestamp (UTC):** `' + new Date().toISOString() + '`'
        ];
        return lines.join('\n');
    }

    function isPromptOnlyErrorCode(symbolicCode) {
        var c = String(symbolicCode || '').toLowerCase();
        return c === 'google_required' || c === 'pin_required' || c === 'adult_pin_required';
    }

    var DEFAULT_API_TIMEOUT_MS = 12000;
    var activeEpochControllers = {
        profile: [],
        category: [],
        modal: []
    };
    var renderedFaultLogCount = 0;

    function abortNavigationEpoch(scope) {
        var targets = scope === 'profile'
            ? ['profile', 'category', 'modal']
            : (scope && activeEpochControllers[scope] ? [scope] : []);
        for (var t = 0; t < targets.length; t++) {
            var bucket = activeEpochControllers[targets[t]];
            if (!Array.isArray(bucket) || !bucket.length) {
                continue;
            }
            activeEpochControllers[targets[t]] = [];
            for (var i = 0; i < bucket.length; i++) {
                try {
                    bucket[i].__sfNavigationAborted = true;
                    bucket[i].abort();
                } catch (eAb) {}
            }
        }
    }

    function safeRenderBoundary(scope, renderFn, fallbackValue) {
        try {
            return renderFn();
        } catch (err) {
            var fallback = fallbackValue !== undefined ? fallbackValue : '';
            if (renderedFaultLogCount < 25) {
                renderedFaultLogCount++;
                var msg = sanitizeDiagnosticText((err && err.message) || String(err || 'Render fault'));
                state.lastDiagnosticError = {
                    code: 'SF-UI-801',
                    status: 'client-ui',
                    route: String(scope || 'ui'),
                    message: msg,
                    at: Date.now()
                };
                if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                    console.warn('[StreamFlix SF-UI-801] Isolated UI render fault in ' + scope + ': ' + msg + ' — ' + getStreamFlixErrorDocsUrl('SF-UI-801'));
                }
            }
            return fallback;
        }
    }

    function apiFetch(path, options) {
        var rawOpts = options || {};
        var fetchOpts = {};
        Object.keys(rawOpts).forEach(function (k) {
            if (k !== 'timeoutMs' && k !== 'epochScope') {
                fetchOpts[k] = rawOpts[k];
            }
        });
        fetchOpts.headers = buildJellyfinAuthHeaders(rawOpts.headers);
        var isStreamFlixApi = path.indexOf('/StreamFlix/') === 0;
        if (isStreamFlixApi && state.googleUser && state.googleUser.token) {
            fetchOpts.headers['X-StreamFlix-Session'] = state.googleUser.token;
        }

        var timeoutMs = typeof rawOpts.timeoutMs === 'number' ? rawOpts.timeoutMs : DEFAULT_API_TIMEOUT_MS;
        var epochScope = rawOpts.epochScope || '';
        var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
        var timeoutId = null;
        var timedOut = false;

        if (ctrl) {
            if (rawOpts.signal) {
                if (rawOpts.signal.aborted) {
                    try { ctrl.abort(); } catch (ePreAb) {}
                } else if (typeof rawOpts.signal.addEventListener === 'function') {
                    rawOpts.signal.addEventListener('abort', function () {
                        try { ctrl.abort(); } catch (eExtAb) {}
                    }, { once: true });
                }
            }
            fetchOpts.signal = ctrl.signal;
            if (timeoutMs > 0) {
                timeoutId = setTimeout(function () {
                    timedOut = true;
                    try { ctrl.abort(); } catch (eTo) {}
                }, timeoutMs);
            }
            if (epochScope && activeEpochControllers[epochScope]) {
                activeEpochControllers[epochScope].push(ctrl);
            }
        }

        var cleanupRequestTracking = function () {
            if (timeoutId) {
                clearTimeout(timeoutId);
                timeoutId = null;
            }
            if (ctrl && epochScope && activeEpochControllers[epochScope]) {
                var idx = activeEpochControllers[epochScope].indexOf(ctrl);
                if (idx !== -1) {
                    activeEpochControllers[epochScope].splice(idx, 1);
                }
            }
        };

        var fetchFn = nativeFetch || window.fetch;
        return fetchFn(apiBase() + path, fetchOpts).then(function (res) {
            cleanupRequestTracking();
            if (!res.ok) {
                return res.text().then(function (txt) {
                    var msg = 'HTTP ' + res.status;
                    var parsed = null;
                    try {
                        parsed = JSON.parse(txt);
                        if (parsed && parsed.message) {
                            msg = parsed.message;
                        }
                    } catch (e) {
                        if (txt && txt.length < 300) {
                            msg = txt;
                        }
                    }
                    var symCode = (parsed && parsed.code) || '';
                    var sfCode = (parsed && parsed.errorCode) || resolveStreamFlixErrorCode(res.status, symCode, path);
                    var displayMsg = msg;
                    if (sfCode && !isPromptOnlyErrorCode(symCode) && displayMsg.indexOf(sfCode) === -1) {
                        displayMsg = displayMsg + ' (' + sfCode + ')';
                    }
                    var err = new Error(displayMsg);
                    err.rawMessage = msg;
                    err.status = res.status;
                    err.code = symCode;
                    err.errorCode = sfCode;
                    err.data = parsed;
                    if (!isPromptOnlyErrorCode(symCode)) {
                        state.lastDiagnosticError = {
                            code: sfCode || ('HTTP-' + res.status),
                            status: res.status,
                            route: String(path || '').split('?')[0],
                            message: sanitizeDiagnosticText(displayMsg),
                            at: Date.now()
                        };
                    }
                    if (isStreamFlixApi && err.code === 'google_required') {
                        handleHouseholdSessionLost();
                    }
                    throw err;
                });
            }
            var ct = res.headers.get('content-type') || '';
            if (ct.indexOf('application/json') !== -1) {
                return res.json().then(stampServerIdOnItems);
            }
            return res.text();
        }, function (fetchErr) {
            cleanupRequestTracking();
            if (timedOut) {
                var toErr = new Error('Server request timed out after ' + Math.round(timeoutMs / 1000) + 's (SF-HUB-701)');
                toErr.code = 'request_timeout';
                toErr.errorCode = 'SF-HUB-701';
                toErr.isTimeout = true;
                state.lastDiagnosticError = {
                    code: 'SF-HUB-701',
                    status: 'timeout',
                    route: String(path || '').split('?')[0],
                    message: toErr.message,
                    at: Date.now()
                };
                throw toErr;
            }
            if (ctrl && ctrl.__sfNavigationAborted) {
                var navErr = new Error('Superseded navigation request cancelled');
                navErr.code = 'navigation_aborted';
                navErr.isNavigationAbort = true;
                throw navErr;
            }
            throw fetchErr;
        });
    }

    function isKnownTopLevelViewId(parentId) {
        if (!parentId) {
            return false;
        }
        var normPid = normalizeGuid(parentId);
        var views = (state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : [];
        for (var i = 0; i < views.length; i++) {
            if (views[i] && normalizeGuid(views[i].Id) === normPid) {
                return true;
            }
        }
        var h = (window.location.hash || '');
        if (h.indexOf(parentId) !== -1 && (h.indexOf('topParentId=') !== -1 || h.indexOf('#/list') === 0 || h.indexOf('#/movies') === 0 || h.indexOf('#/tv') === 0)) {
            return true;
        }
        return false;
    }

    function inferItemTypesForParentOrRoute(parentId, existingTypes) {
        if (existingTypes) {
            return existingTypes;
        }
        if (parentId && parentId !== 'undefined' && parentId !== 'null') {
            var normPid = normalizeGuid(parentId);
            var views = (state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : [];
            for (var i = 0; i < views.length; i++) {
                var v = views[i];
                if (v && normalizeGuid(v.Id) === normPid) {
                    var ct = (v.CollectionType || '').toLowerCase();
                    var vName = (v.Name || '').toLowerCase();
                    if (ct === 'movies' || vName.indexOf('movie') !== -1) {
                        return 'Movie';
                    }
                    if (ct === 'tvshows' || vName.indexOf('show') !== -1 || vName.indexOf('tv') !== -1) {
                        return 'Series';
                    }
                    if (ct === 'boxsets' || vName.indexOf('collection') !== -1) {
                        return 'BoxSet';
                    }
                }
            }
            try {
                var safePidSel = cssEscape(parentId);
                var links = document.querySelectorAll('a[href*="' + safePidSel + '"], [data-id="' + safePidSel + '"]');
                for (var j = 0; j < links.length; j++) {
                    var href = (links[j].getAttribute('href') || '').toLowerCase();
                    var dType = (links[j].getAttribute('data-collectiontype') || '').toLowerCase();
                    var lText = (links[j].textContent || '').trim().toLowerCase();
                    if (href.indexOf('collectiontype=movies') !== -1 || href.indexOf('#/movies') !== -1 || dType === 'movies' || lText === 'movies') {
                        return 'Movie';
                    }
                    if (href.indexOf('collectiontype=tvshows') !== -1 || href.indexOf('#/tv') !== -1 || dType === 'tvshows' || lText === 'shows' || lText === 'tv shows') {
                        return 'Series';
                    }
                    if (href.indexOf('collectiontype=boxsets') !== -1 || dType === 'boxsets' || lText === 'collections') {
                        return 'BoxSet';
                    }
                }
            } catch (e) {}
        }
        var h = (window.location.hash || '').toLowerCase();
        if (h.indexOf('#/movies') === 0 || h.indexOf('collectiontype=movies') !== -1) {
            return 'Movie';
        }
        if (h.indexOf('#/tv') === 0 || h.indexOf('collectiontype=tvshows') !== -1) {
            return 'Series';
        }
        if (h.indexOf('collectiontype=boxsets') !== -1 || h.indexOf('#/list') === 0) {
            return 'BoxSet,Movie,Series';
        }
        return '';
    }

    function getProfileAvatarUrl(prof) {
        if (!prof || !prof.id || !prof.useCustomAvatarImage || !prof.avatarImageTag) {
            return '';
        }
        var safeId = String(prof.id || '').trim();
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(safeId)) {
            return '';
        }
        // Native <img> loads cannot send session headers; the scoped capability token (t) authorizes them server-side.
        var token = String(prof.avatarToken || '');
        return apiBase() + '/StreamFlix/Profiles/' + encodeURIComponent(safeId) + '/Avatar?v=' + encodeURIComponent(String(prof.avatarImageTag))
            + (/^[0-9a-f]{32}$/i.test(token) ? '&t=' + encodeURIComponent(token) : '');
    }

    function getProfileAvatarInnerHtml(prof, extraImgClass) {
        var emoji = escapeHtml((prof && (prof.icon || prof.avatarEmoji)) || '🎬');
        var url = getProfileAvatarUrl(prof);
        if (!url) {
            return emoji;
        }
        var cls = 'bfx-prof-custom-img' + (extraImgClass ? (' ' + extraImgClass) : '');
        return '<span class="bfx-prof-emoji-fb" aria-hidden="true">' + emoji + '</span>'
            + '<img class="' + escapeHtml(cls) + '" src="' + escapeHtml(url) + '" alt="" data-bfx-avatar-img="1" />';
    }

    if (typeof document !== 'undefined' && document.addEventListener && !window.__bfxAvatarErrBound) {
        window.__bfxAvatarErrBound = true;
        document.addEventListener('error', function (ev) {
            var t = ev && ev.target;
            if (t && t.tagName === 'IMG' && t.getAttribute && t.getAttribute('data-bfx-avatar-img') === '1') {
                t.style.display = 'none';
            }
        }, true);
    }

    /* ----------------------------------------------------------------------
       Multi-Language UI Localization Engine (Auto + 14 Languages)
       ---------------------------------------------------------------------- */
    var SF_SUPPORTED_LANGUAGES = [
        { code: 'auto', label: 'Auto (Match Browser / Jellyfin)' },
        { code: 'en', label: 'English' },
        { code: 'es', label: 'Español' },
        { code: 'fr', label: 'Français' },
        { code: 'de', label: 'Deutsch' },
        { code: 'pt', label: 'Português' },
        { code: 'it', label: 'Italiano' },
        { code: 'nl', label: 'Nederlands' },
        { code: 'pl', label: 'Polski' },
        { code: 'ru', label: 'Русский' },
        { code: 'tr', label: 'Türkçe' },
        { code: 'ja', label: '日本語' },
        { code: 'ko', label: '한국어' },
        { code: 'zh', label: '简体中文' },
        { code: 'ar', label: 'العربية' }
    ];

    var SF_LANG_SET = {
        en: 1, es: 1, fr: 1, de: 1, pt: 1, it: 1, nl: 1,
        pl: 1, ru: 1, tr: 1, ja: 1, ko: 1, zh: 1, ar: 1
    };

    var SF_I18N = {
        en: {
            nav_home: 'Home', nav_shows: 'Shows', nav_movies: 'Movies', nav_hot: 'New & Popular',
            nav_livetv: 'Live TV', nav_collections: 'Collections', nav_top10: 'Top 10', nav_mylist: 'My List',
            nav_search: 'Search', nav_new_hot: 'New & Hot',
            surprise_me: 'Surprise Me', play: 'Play', resume: 'Resume', more_info: 'More Info',
            trailer: 'Trailer', episodes: 'Episodes', more_like_this: 'More Like This', shuffle: 'Shuffle',
            explore_all: 'Explore all', new_badge: 'New',
            search_placeholder: 'Titles, genres…', search_placeholder_req: 'Titles, genres, or request…',
            row_mymedia: 'My Media', row_continue: 'Continue Watching for {name}', row_nextup: 'Next Up',
            row_recent_in: 'Recently Added in {name}', row_new_movies: 'New Movies', row_new_shows: 'New Shows',
            row_livetv_now: 'Live TV · On Now', row_top_picks: 'Top Picks for {name}',
            row_watch_again: 'Watch It Again', row_acclaimed: 'Critically Acclaimed', row_gems: 'Hidden Gems',
            row_because_watched: 'Because you watched',
            row_top10_today: 'Top 10 in {brand} Today', row_top10_kids: 'Top 10 Kids Favorites Today',
            row_top10_rated: 'Top 10 Highest Rated', row_top10_recent: 'Top 10 Recently Added',
            whos_watching: 'Who\'s watching?', manage_profiles: 'Manage Profiles', done: 'Done',
            add_profile: 'Add Profile', pick_profile_sub: 'Pick your profile to jump back into your shows.',
            sign_in: 'Sign in', sign_out: 'Sign out', exit_guest: 'Exit Guest Pass',
            continue_google: 'Continue with Google', scan_phone: 'Scan with Phone', hide_phone_qr: 'Hide Phone QR',
            have_guest_pass: 'Have a Guest Pass?', guest_pass: 'Guest Pass', guest_passes: 'Guest Passes',
            watch_together: 'Watch Together', media_requests: 'Media Requests', settings: 'Settings',
            client_settings: 'Client Settings', cast: 'Cast', casting: 'Casting', quick_connect: 'Quick Connect',
            exit_kids: 'Exit Kids Mode', manage: 'Manage', dashboard: 'Dashboard',
            skip_intro: 'Skip Intro', skip_recap: 'Skip Recap', skip_credits: 'Skip Credits',
            skip_preview: 'Skip Preview', skip_ad: 'Skip Ad',
            next_episode: 'Next Episode', up_next: 'Up Next', play_next: 'Play Next', watch_credits: 'Watch Credits',
            ui_size: 'UI Size', ui_size_standard: 'Standard', ui_size_large: 'Large', app_language: 'App Language',
            chapters: 'Chapters', playback_speed: 'Playback Speed', sleep_timer: 'Sleep Timer', undo: 'Undo',
            skipped_intro: 'Skipped Intro', skipped_recap: 'Skipped Recap', quick_jump: 'Quick Jump',
            ready_badge: '{n} Ready', upload_photo: 'Upload Photo', remove_photo: 'Remove Photo', unwatched: 'Unwatched', all: 'All'
        },
        es: {
            nav_home: 'Inicio', nav_shows: 'Series', nav_movies: 'Películas', nav_hot: 'Novedades populares',
            nav_livetv: 'TV en vivo', nav_collections: 'Colecciones', nav_top10: 'Top 10', nav_mylist: 'Mi lista',
            nav_search: 'Buscar', nav_new_hot: 'Novedades',
            surprise_me: 'Sorpréndeme', play: 'Reproducir', resume: 'Reanudar', more_info: 'Más información',
            trailer: 'Tráiler', episodes: 'Episodios', more_like_this: 'Más títulos similares', shuffle: 'Aleatorio',
            explore_all: 'Ver todo', new_badge: 'Nuevo',
            search_placeholder: 'Títulos, géneros…', search_placeholder_req: 'Títulos, géneros o solicitar…',
            row_mymedia: 'Mis medios', row_continue: 'Seguir viendo para {name}', row_nextup: 'A continuación',
            row_recent_in: 'Recién añadidos en {name}', row_new_movies: 'Películas nuevas', row_new_shows: 'Series nuevas',
            row_livetv_now: 'TV en vivo · Ahora', row_top_picks: 'Selección para {name}',
            row_watch_again: 'Volver a ver', row_acclaimed: 'Aclamadas por la crítica', row_gems: 'Joyas ocultas',
            row_because_watched: 'Porque viste',
            row_top10_today: 'Top 10 en {brand} hoy', row_top10_kids: 'Top 10 infantil de hoy',
            row_top10_rated: 'Top 10 mejor valorados', row_top10_recent: 'Top 10 recién añadidos',
            whos_watching: '¿Quién está viendo?', manage_profiles: 'Administrar perfiles', done: 'Listo',
            add_profile: 'Añadir perfil', pick_profile_sub: 'Elige tu perfil para seguir disfrutando.',
            sign_in: 'Iniciar sesión', sign_out: 'Cerrar sesión', exit_guest: 'Salir del pase de invitado',
            continue_google: 'Continuar con Google', scan_phone: 'Escanear con el móvil', hide_phone_qr: 'Ocultar QR',
            have_guest_pass: '¿Tienes un pase de invitado?', guest_pass: 'Pase de invitado', guest_passes: 'Pases de invitado',
            watch_together: 'Ver juntos', media_requests: 'Peticiones', settings: 'Ajustes',
            client_settings: 'Ajustes del cliente', cast: 'Transmitir', casting: 'Transmitiendo', quick_connect: 'Conexión rápida',
            exit_kids: 'Salir del modo Infantil', manage: 'Editar', dashboard: 'Panel',
            skip_intro: 'Omitir intro', skip_recap: 'Omitir resumen', skip_credits: 'Omitir créditos',
            skip_preview: 'Omitir avance', skip_ad: 'Omitir anuncio',
            next_episode: 'Siguiente episodio', up_next: 'A continuación', play_next: 'Siguiente', watch_credits: 'Ver créditos',
            ui_size: 'Tamaño de interfaz', ui_size_standard: 'Estándar', ui_size_large: 'Grande', app_language: 'Idioma',
            chapters: 'Capítulos', playback_speed: 'Velocidad', sleep_timer: 'Temporizador', undo: 'Deshacer',
            skipped_intro: 'Intro omitida', skipped_recap: 'Resumen omitido', quick_jump: 'Salto rápido',
            ready_badge: '{n} listos', upload_photo: 'Subir foto', remove_photo: 'Quitar foto', unwatched: 'No vistos', all: 'Todo'
        },
        fr: {
            nav_home: 'Accueil', nav_shows: 'Séries', nav_movies: 'Films', nav_hot: 'Nouveautés',
            nav_livetv: 'TV en direct', nav_collections: 'Collections', nav_top10: 'Top 10', nav_mylist: 'Ma liste',
            nav_search: 'Rechercher', nav_new_hot: 'Nouveautés',
            surprise_me: 'Surprenez-moi', play: 'Lecture', resume: 'Reprendre', more_info: 'Plus d\'infos',
            trailer: 'Bande-annonce', episodes: 'Épisodes', more_like_this: 'Titres similaires', shuffle: 'Aléatoire',
            explore_all: 'Tout explorer', new_badge: 'Nouveau',
            search_placeholder: 'Titres, genres…', search_placeholder_req: 'Titres, genres ou demander…',
            row_mymedia: 'Mes médias', row_continue: 'Reprendre avec {name}', row_nextup: 'À suivre',
            row_recent_in: 'Ajoutés récemment dans {name}', row_new_movies: 'Nouveaux films', row_new_shows: 'Nouvelles séries',
            row_livetv_now: 'TV en direct · En cours', row_top_picks: 'Sélection pour {name}',
            row_watch_again: 'À revoir', row_acclaimed: 'Acclamés par la critique', row_gems: 'Pépites cachées',
            row_because_watched: 'Parce que vous avez regardé',
            row_top10_today: 'Top 10 sur {brand} aujourd\'hui', row_top10_kids: 'Top 10 Jeunesse aujourd\'hui',
            row_top10_rated: 'Top 10 les mieux notés', row_top10_recent: 'Top 10 récents',
            whos_watching: 'Qui regarde ?', manage_profiles: 'Gérer les profils', done: 'Terminé',
            add_profile: 'Ajouter un profil', pick_profile_sub: 'Choisissez votre profil pour reprendre la lecture.',
            sign_in: 'Se connecter', sign_out: 'Se déconnecter', exit_guest: 'Quitter le pass invité',
            continue_google: 'Continuer avec Google', scan_phone: 'Scanner avec mobile', hide_phone_qr: 'Masquer le QR',
            have_guest_pass: 'Vous avez un pass invité ?', guest_pass: 'Pass invité', guest_passes: 'Pass invités',
            watch_together: 'Regarder ensemble', media_requests: 'Demandes', settings: 'Paramètres',
            client_settings: 'Paramètres client', cast: 'Caster', casting: 'Cast actif', quick_connect: 'Connexion rapide',
            exit_kids: 'Quitter l\'espace Jeunesse', manage: 'Gérer', dashboard: 'Tableau de bord',
            skip_intro: 'Ignorer l\'intro', skip_recap: 'Ignorer le résumé', skip_credits: 'Ignorer le générique',
            skip_preview: 'Ignorer l\'aperçu', skip_ad: 'Ignorer la pub',
            next_episode: 'Épisode suivant', up_next: 'À suivre', play_next: 'Suivant', watch_credits: 'Voir le générique',
            ui_size: 'Taille de l\'interface', ui_size_standard: 'Standard', ui_size_large: 'Grande', app_language: 'Langue',
            chapters: 'Chapitres', playback_speed: 'Vitesse', sleep_timer: 'Minuterie', undo: 'Annuler',
            skipped_intro: 'Intro ignorée', skipped_recap: 'Résumé ignoré', quick_jump: 'Accès rapide',
            ready_badge: '{n} prêts', upload_photo: 'Importer une photo', remove_photo: 'Retirer la photo', unwatched: 'Non vus', all: 'Tout'
        },
        de: {
            nav_home: 'Startseite', nav_shows: 'Serien', nav_movies: 'Filme', nav_hot: 'Neu & beliebt',
            nav_livetv: 'Live-TV', nav_collections: 'Sammlungen', nav_top10: 'Top 10', nav_mylist: 'Meine Liste',
            nav_search: 'Suche', nav_new_hot: 'Neu & beliebt',
            surprise_me: 'Überrasch mich', play: 'Abspielen', resume: 'Fortsetzen', more_info: 'Weitere Infos',
            trailer: 'Trailer', episodes: 'Folgen', more_like_this: 'Ähnliche Titel', shuffle: 'Zufall',
            explore_all: 'Alle ansehen', new_badge: 'Neu',
            search_placeholder: 'Titel, Genres…', search_placeholder_req: 'Titel, Genres oder anfragen…',
            row_mymedia: 'Meine Medien', row_continue: 'Weiterschauen für {name}', row_nextup: 'Als Nächstes',
            row_recent_in: 'Kürzlich hinzugefügt in {name}', row_new_movies: 'Neue Filme', row_new_shows: 'Neue Serien',
            row_livetv_now: 'Live-TV · Jetzt', row_top_picks: 'Top-Auswahl für {name}',
            row_watch_again: 'Nochmal ansehen', row_acclaimed: 'Von Kritikern gefeiert', row_gems: 'Geheimtipps',
            row_because_watched: 'Weil du Folgendes angesehen hast:',
            row_top10_today: 'Top 10 in {brand} heute', row_top10_kids: 'Top 10 Kinder heute',
            row_top10_rated: 'Top 10 am besten bewertet', row_top10_recent: 'Top 10 neu hinzugefügt',
            whos_watching: 'Wer schaut gerade?', manage_profiles: 'Profile verwalten', done: 'Fertig',
            add_profile: 'Profil hinzufügen', pick_profile_sub: 'Wähle dein Profil, um weiterzuschauen.',
            sign_in: 'Anmelden', sign_out: 'Abmelden', exit_guest: 'Gastpass beenden',
            continue_google: 'Weiter mit Google', scan_phone: 'Mit Handy scannen', hide_phone_qr: 'QR ausblenden',
            have_guest_pass: 'Hast du einen Gastpass?', guest_pass: 'Gastpass', guest_passes: 'Gastpässe',
            watch_together: 'Gemeinsam schauen', media_requests: 'Anfragen', settings: 'Einstellungen',
            client_settings: 'Client-Einstellungen', cast: 'Streamen', casting: 'Verbunden', quick_connect: 'Schnellverbindung',
            exit_kids: 'Kinderbereich verlassen', manage: 'Verwalten', dashboard: 'Dashboard',
            skip_intro: 'Intro überspringen', skip_recap: 'Rückblick überspringen', skip_credits: 'Abspann überspringen',
            skip_preview: 'Vorschau überspringen', skip_ad: 'Werbung überspringen',
            next_episode: 'Nächste Folge', up_next: 'Als Nächstes', play_next: 'Nächste starten', watch_credits: 'Abspann ansehen',
            ui_size: 'Oberflächengröße', ui_size_standard: 'Standard', ui_size_large: 'Groß', app_language: 'Sprache',
            chapters: 'Kapitel', playback_speed: 'Geschwindigkeit', sleep_timer: 'Schlummerfunktion', undo: 'Rückgängig',
            skipped_intro: 'Intro übersprungen', skipped_recap: 'Rückblick übersprungen', quick_jump: 'Schnellzugriff',
            ready_badge: '{n} bereit', upload_photo: 'Foto hochladen', remove_photo: 'Foto entfernen', unwatched: 'Ungesehen', all: 'Alle'
        },
        pt: {
            nav_home: 'Início', nav_shows: 'Séries', nav_movies: 'Filmes', nav_hot: 'Bombando',
            nav_livetv: 'TV ao vivo', nav_collections: 'Coleções', nav_top10: 'Top 10', nav_mylist: 'Minha lista',
            nav_search: 'Buscar', nav_new_hot: 'Novidades',
            surprise_me: 'Surpreenda-me', play: 'Assistir', resume: 'Continuar', more_info: 'Mais informações',
            trailer: 'Trailer', episodes: 'Episódios', more_like_this: 'Títulos semelhantes', shuffle: 'Aleatório',
            explore_all: 'Ver tudo', new_badge: 'Novo',
            search_placeholder: 'Títulos, gêneros…', search_placeholder_req: 'Títulos, gêneros ou pedir…',
            row_mymedia: 'Minha mídia', row_continue: 'Continuar assistindo como {name}', row_nextup: 'A seguir',
            row_recent_in: 'Adicionados recentemente em {name}', row_new_movies: 'Filmes novos', row_new_shows: 'Séries novas',
            row_livetv_now: 'TV ao vivo · Agora', row_top_picks: 'Escolhas para {name}',
            row_watch_again: 'Assistir novamente', row_acclaimed: 'Aclamados pela crítica', row_gems: 'Pérolas escondidas',
            row_because_watched: 'Porque você assistiu a',
            row_top10_today: 'Top 10 no {brand} hoje', row_top10_kids: 'Top 10 Infantil hoje',
            row_top10_rated: 'Top 10 mais bem avaliados', row_top10_recent: 'Top 10 recém-adicionados',
            whos_watching: 'Quem está assistindo?', manage_profiles: 'Gerenciar perfis', done: 'Concluído',
            add_profile: 'Adicionar perfil', pick_profile_sub: 'Escolha seu perfil para continuar assistindo.',
            sign_in: 'Entrar', sign_out: 'Sair', exit_guest: 'Sair do passe de convidado',
            continue_google: 'Continuar com o Google', scan_phone: 'Ler QR com o celular', hide_phone_qr: 'Ocultar QR',
            have_guest_pass: 'Tem um passe de convidado?', guest_pass: 'Passe de convidado', guest_passes: 'Passes de convidado',
            watch_together: 'Assistir juntos', media_requests: 'Pedidos', settings: 'Configurações',
            client_settings: 'Opções do cliente', cast: 'Transmitir', casting: 'Transmitindo', quick_connect: 'Conexão rápida',
            exit_kids: 'Sair do modo Infantil', manage: 'Editar', dashboard: 'Painel',
            skip_intro: 'Pular abertura', skip_recap: 'Pular resumo', skip_credits: 'Pular créditos',
            skip_preview: 'Pular prévia', skip_ad: 'Pular anúncio',
            next_episode: 'Próximo episódio', up_next: 'A seguir', play_next: 'Próximo', watch_credits: 'Ver créditos',
            ui_size: 'Tamanho da interface', ui_size_standard: 'Padrão', ui_size_large: 'Grande', app_language: 'Idioma',
            chapters: 'Capítulos', playback_speed: 'Velocidade', sleep_timer: 'Temporizador', undo: 'Desfazer',
            skipped_intro: 'Abertura pulada', skipped_recap: 'Resumo pulado', quick_jump: 'Acesso rápido',
            ready_badge: '{n} prontos', upload_photo: 'Enviar foto', remove_photo: 'Remover foto', unwatched: 'Não assistidos', all: 'Tudo'
        },
        it: {
            nav_home: 'Home', nav_shows: 'Serie TV', nav_movies: 'Film', nav_hot: 'Nuovi e popolari',
            nav_livetv: 'TV dal vivo', nav_collections: 'Collezioni', nav_top10: 'Top 10', nav_mylist: 'La mia lista',
            nav_search: 'Cerca', nav_new_hot: 'Novità',
            surprise_me: 'Sorprendimi', play: 'Riproduci', resume: 'Riprendi', more_info: 'Altre info',
            trailer: 'Trailer', episodes: 'Episodi', more_like_this: 'Altri simili', shuffle: 'Casuale',
            explore_all: 'Sfoglia tutto', new_badge: 'Nuovo',
            search_placeholder: 'Titoli, generi…', search_placeholder_req: 'Titoli, generi o richiedi…',
            row_mymedia: 'I miei media', row_continue: 'Continua a guardare per {name}', row_nextup: 'Prossimo episodio',
            row_recent_in: 'Aggiunti di recente in {name}', row_new_movies: 'Nuovi film', row_new_shows: 'Nuove serie',
            row_livetv_now: 'TV dal vivo · Ora', row_top_picks: 'Scelti per {name}',
            row_watch_again: 'Guarda di nuovo', row_acclaimed: 'Acclamati dalla critica', row_gems: 'Perle nascoste',
            row_because_watched: 'Perché hai guardato',
            row_top10_today: 'Top 10 su {brand} oggi', row_top10_kids: 'Top 10 Bambini oggi',
            row_top10_rated: 'Top 10 più votati', row_top10_recent: 'Top 10 recenti',
            whos_watching: 'Chi sta guardando?', manage_profiles: 'Gestisci profili', done: 'Fatto',
            add_profile: 'Aggiungi profilo', pick_profile_sub: 'Scegli il tuo profilo per riprendere la visione.',
            sign_in: 'Accedi', sign_out: 'Esci', exit_guest: 'Esci dal pass ospite',
            continue_google: 'Continua con Google', scan_phone: 'Inquadra con il telefono', hide_phone_qr: 'Nascondi QR',
            have_guest_pass: 'Hai un pass ospite?', guest_pass: 'Pass ospite', guest_passes: 'Pass ospiti',
            watch_together: 'Guarda insieme', media_requests: 'Richieste', settings: 'Impostazioni',
            client_settings: 'Impostazioni client', cast: 'Trasmetti', casting: 'In trasmissione', quick_connect: 'Accesso rapido',
            exit_kids: 'Esci da Bambini', manage: 'Gestisci', dashboard: 'Bacheca',
            skip_intro: 'Salta intro', skip_recap: 'Salta riassunto', skip_credits: 'Salta titoli',
            skip_preview: 'Salta anteprima', skip_ad: 'Salta spot',
            next_episode: 'Prossimo episodio', up_next: 'In coda', play_next: 'Riproduci successivo', watch_credits: 'Guarda titoli',
            ui_size: 'Dimensione interfaccia', ui_size_standard: 'Standard', ui_size_large: 'Grande', app_language: 'Lingua',
            chapters: 'Capitoli', playback_speed: 'Velocità', sleep_timer: 'Timer sonno', undo: 'Annulla',
            skipped_intro: 'Intro saltata', skipped_recap: 'Riassunto saltato', quick_jump: 'Salto rapido',
            ready_badge: '{n} pronti', upload_photo: 'Carica foto', remove_photo: 'Rimuovi foto', unwatched: 'Non visti', all: 'Tutti'
        },
        nl: {
            nav_home: 'Home', nav_shows: 'Series', nav_movies: 'Films', nav_hot: 'Nieuw & populair',
            nav_livetv: 'Live-tv', nav_collections: 'Collecties', nav_top10: 'Top 10', nav_mylist: 'Mijn lijst',
            nav_search: 'Zoeken', nav_new_hot: 'Nieuw',
            surprise_me: 'Verras mij', play: 'Afspelen', resume: 'Hervatten', more_info: 'Meer info',
            trailer: 'Trailer', episodes: 'Afleveringen', more_like_this: 'Vergelijkbare titels', shuffle: 'Willekeurig',
            explore_all: 'Alles bekijken', new_badge: 'Nieuw',
            search_placeholder: 'Titels, genres…', search_placeholder_req: 'Titels, genres of aanvragen…',
            row_mymedia: 'Mijn media', row_continue: 'Verderkijken voor {name}', row_nextup: 'Volgende',
            row_recent_in: 'Onlangs toegevoegd in {name}', row_new_movies: 'Nieuwe films', row_new_shows: 'Nieuwe series',
            row_livetv_now: 'Live-tv · Nu op tv', row_top_picks: 'Aanraders voor {name}',
            row_watch_again: 'Opnieuw kijken', row_acclaimed: 'Veelgeprezen', row_gems: 'Verborgen parels',
            row_because_watched: 'Omdat je keek naar',
            row_top10_today: 'Top 10 op {brand} vandaag', row_top10_kids: 'Top 10 Kids vandaag',
            row_top10_rated: 'Top 10 hoogst gewaardeerd', row_top10_recent: 'Top 10 nieuw toegevoegd',
            whos_watching: 'Wie kijkt er?', manage_profiles: 'Profielen beheren', done: 'Klaar',
            add_profile: 'Profiel toevoegen', pick_profile_sub: 'Kies je profiel om verder te kijken.',
            sign_in: 'Inloggen', sign_out: 'Uitloggen', exit_guest: 'Gastpas sluiten',
            continue_google: 'Doorgaan met Google', scan_phone: 'Scan met telefoon', hide_phone_qr: 'QR verbergen',
            have_guest_pass: 'Heb je een gastpas?', guest_pass: 'Gastpas', guest_passes: 'Gastpassen',
            watch_together: 'Samen kijken', media_requests: 'Aanvragen', settings: 'Instellingen',
            client_settings: 'Clientinstellingen', cast: 'Casten', casting: 'Verbonden', quick_connect: 'Snel koppelen',
            exit_kids: 'Kids-modus verlaten', manage: 'Beheren', dashboard: 'Dashboard',
            skip_intro: 'Intro overslaan', skip_recap: 'Samenvatting overslaan', skip_credits: 'Aftiteling overslaan',
            skip_preview: 'Voorstukje overslaan', skip_ad: 'Reclame overslaan',
            next_episode: 'Volgende aflevering', up_next: 'Hierna', play_next: 'Volgende starten', watch_credits: 'Aftiteling kijken',
            ui_size: 'Interfacegrootte', ui_size_standard: 'Standaard', ui_size_large: 'Groot', app_language: 'Taal',
            chapters: 'Hoofdstukken', playback_speed: 'Snelheid', sleep_timer: 'Slaaptimer', undo: 'Ongedaan maken',
            skipped_intro: 'Intro overgeslagen', skipped_recap: 'Samenvatting overgeslagen', quick_jump: 'Snel springen',
            ready_badge: '{n} klaar', upload_photo: 'Foto uploaden', remove_photo: 'Foto verwijderen', unwatched: 'Onbekeken', all: 'Alles'
        },
        pl: {
            nav_home: 'Strona główna', nav_shows: 'Seriale', nav_movies: 'Filmy', nav_hot: 'Nowe i popularne',
            nav_livetv: 'TV na żywo', nav_collections: 'Kolekcje', nav_top10: 'Top 10', nav_mylist: 'Moja lista',
            nav_search: 'Szukaj', nav_new_hot: 'Nowości',
            surprise_me: 'Zaskocz mnie', play: 'Odtwórz', resume: 'Wznów', more_info: 'Więcej informacji',
            trailer: 'Zwiastun', episodes: 'Odcinki', more_like_this: 'Podobne tytuły', shuffle: 'Losowo',
            explore_all: 'Zobacz wszystko', new_badge: 'Nowość',
            search_placeholder: 'Tytuły, gatunki…', search_placeholder_req: 'Tytuły, gatunki lub poproś…',
            row_mymedia: 'Moje multimedia', row_continue: 'Oglądaj dalej: {name}', row_nextup: 'Następne',
            row_recent_in: 'Ostatnio dodane w {name}', row_new_movies: 'Nowe filmy', row_new_shows: 'Nowe seriale',
            row_livetv_now: 'TV na żywo · Teraz', row_top_picks: 'Wybrane dla {name}',
            row_watch_again: 'Obejrzyj ponownie', row_acclaimed: 'Docenione przez krytyków', row_gems: 'Ukryte perełki',
            row_because_watched: 'Ponieważ obejrzałeś',
            row_top10_today: 'Top 10 w {brand} dzisiaj', row_top10_kids: 'Top 10 dla dzieci dzisiaj',
            row_top10_rated: 'Top 10 najwyżej oceniane', row_top10_recent: 'Top 10 ostatnio dodane',
            whos_watching: 'Kto ogląda?', manage_profiles: 'Zarządzaj profilami', done: 'Gotowe',
            add_profile: 'Dodaj profil', pick_profile_sub: 'Wybierz swój profil, aby kontynuować oglądanie.',
            sign_in: 'Zaloguj się', sign_out: 'Wyloguj się', exit_guest: 'Zakończ przepustkę gościa',
            continue_google: 'Kontynuuj przez Google', scan_phone: 'Zeskanuj telefonem', hide_phone_qr: 'Ukryj kod QR',
            have_guest_pass: 'Masz przepustkę gościa?', guest_pass: 'Przepustka gościa', guest_passes: 'Przepustki gości',
            watch_together: 'Oglądaj razem', media_requests: 'Prośby o tytuły', settings: 'Ustawienia',
            client_settings: 'Ustawienia klienta', cast: 'Przesyłaj', casting: 'Przesyłanie', quick_connect: 'Szybkie łączenie',
            exit_kids: 'Wyjdź z trybu Dzieci', manage: 'Edytuj', dashboard: 'Panel',
            skip_intro: 'Pomiń czołówkę', skip_recap: 'Pomiń skrót', skip_credits: 'Pomiń napisy',
            skip_preview: 'Pomiń zapowiedź', skip_ad: 'Pomiń reklamę',
            next_episode: 'Następny odcinek', up_next: 'Za chwilę', play_next: 'Odtwórz następny', watch_credits: 'Oglądaj napisy',
            ui_size: 'Rozmiar interfejsu', ui_size_standard: 'Standardowy', ui_size_large: 'Duży', app_language: 'Język',
            chapters: 'Rozdziały', playback_speed: 'Prędkość', sleep_timer: 'Wyłącznik czasowy', undo: 'Cofnij',
            skipped_intro: 'Pominięto czołówkę', skipped_recap: 'Pominięto skrót', quick_jump: 'Szybki skok',
            ready_badge: '{n} gotowe', upload_photo: 'Prześlij zdjęcie', remove_photo: 'Usuń zdjęcie', unwatched: 'Nieobejrzane', all: 'Wszystko'
        },
        ru: {
            nav_home: 'Главная', nav_shows: 'Сериалы', nav_movies: 'Фильмы', nav_hot: 'Новинки и популярное',
            nav_livetv: 'ТВ-эфир', nav_collections: 'Коллекции', nav_top10: 'Топ-10', nav_mylist: 'Мой список',
            nav_search: 'Поиск', nav_new_hot: 'Новинки',
            surprise_me: 'Удиви меня', play: 'Смотреть', resume: 'Продолжить', more_info: 'Подробнее',
            trailer: 'Трейлер', episodes: 'Серии', more_like_this: 'Похожие', shuffle: 'Случайно',
            explore_all: 'Смотреть все', new_badge: 'Новое',
            search_placeholder: 'Названия, жанры…', search_placeholder_req: 'Названия, жанры или запрос…',
            row_mymedia: 'Моя медиатека', row_continue: 'Продолжить просмотр ({name})', row_nextup: 'Далее',
            row_recent_in: 'Недавно добавлено в {name}', row_new_movies: 'Новые фильмы', row_new_shows: 'Новые сериалы',
            row_livetv_now: 'ТВ-эфир · Сейчас', row_top_picks: 'Подборка для {name}',
            row_watch_again: 'Посмотреть снова', row_acclaimed: 'Признанные критиками', row_gems: 'Скрытые шедевры',
            row_because_watched: 'Потому что вы смотрели',
            row_top10_today: 'Топ-10 в {brand} сегодня', row_top10_kids: 'Топ-10 для детей сегодня',
            row_top10_rated: 'Топ-10 по рейтингу', row_top10_recent: 'Топ-10 новинок',
            whos_watching: 'Кто смотрит?', manage_profiles: 'Управление профилями', done: 'Готово',
            add_profile: 'Добавить профиль', pick_profile_sub: 'Выберите профиль, чтобы продолжить просмотр.',
            sign_in: 'Войти', sign_out: 'Выйти', exit_guest: 'Выйти из гостевого доступа',
            continue_google: 'Войти через Google', scan_phone: 'Вход по QR с телефона', hide_phone_qr: 'Скрыть QR-код',
            have_guest_pass: 'Есть гостевой код?', guest_pass: 'Гостевой пропуск', guest_passes: 'Гостевые пропуска',
            watch_together: 'Смотреть вместе', media_requests: 'Запросы', settings: 'Настройки',
            client_settings: 'Настройки клиента', cast: 'Трансляция', casting: 'Транслируется', quick_connect: 'Быстрый вход',
            exit_kids: 'Выйти из детского режима', manage: 'Профили', dashboard: 'Панель',
            skip_intro: 'Пропустить заставку', skip_recap: 'Пропустить повтор', skip_credits: 'Пропустить титры',
            skip_preview: 'Пропустить анонс', skip_ad: 'Пропустить рекламу',
            next_episode: 'Следующая серия', up_next: 'Далее', play_next: 'Включить следующую', watch_credits: 'Смотреть титры',
            ui_size: 'Размер интерфейса', ui_size_standard: 'Стандартный', ui_size_large: 'Крупный', app_language: 'Язык',
            chapters: 'Главы', playback_speed: 'Скорость', sleep_timer: 'Таймер сна', undo: 'Отменить',
            skipped_intro: 'Заставка пропущена', skipped_recap: 'Повтор пропущен', quick_jump: 'Быстрый переход',
            ready_badge: '{n} готово', upload_photo: 'Загрузить фото', remove_photo: 'Удалить фото', unwatched: 'Непросмотренные', all: 'Все'
        },
        tr: {
            nav_home: 'Ana Sayfa', nav_shows: 'Diziler', nav_movies: 'Filmler', nav_hot: 'Yeni ve Popüler',
            nav_livetv: 'Canlı TV', nav_collections: 'Koleksiyonlar', nav_top10: 'Top 10', nav_mylist: 'Listem',
            nav_search: 'Ara', nav_new_hot: 'Yeni',
            surprise_me: 'Şaşırt Beni', play: 'Oynat', resume: 'Devam Et', more_info: 'Daha Fazla Bilgi',
            trailer: 'Fragman', episodes: 'Bölümler', more_like_this: 'Benzer İçerikler', shuffle: 'Karıştır',
            explore_all: 'Tümünü Gör', new_badge: 'Yeni',
            search_placeholder: 'Yapımlar, türler…', search_placeholder_req: 'Yapımlar, türler veya istek…',
            row_mymedia: 'Medyam', row_continue: '{name} için İzlemeye Devam Et', row_nextup: 'Sıradaki',
            row_recent_in: '{name} içinde Yeni Eklenenler', row_new_movies: 'Yeni Filmler', row_new_shows: 'Yeni Diziler',
            row_livetv_now: 'Canlı TV · Şimdi Yayında', row_top_picks: '{name} için Seçtiklerimiz',
            row_watch_again: 'Yeniden İzle', row_acclaimed: 'Beğeni Toplayanlar', row_gems: 'Gizli Hazineler',
            row_because_watched: 'Şunu izlediğiniz için:',
            row_top10_today: 'Bugün {brand} Top 10', row_top10_kids: 'Bugün Çocuk Top 10',
            row_top10_rated: 'En Yüksek Puanlı Top 10', row_top10_recent: 'Yeni Eklenen Top 10',
            whos_watching: 'Kim izliyor?', manage_profiles: 'Profilleri Yönet', done: 'Bitti',
            add_profile: 'Profil Ekle', pick_profile_sub: 'İzlemeye devam etmek için profilini seç.',
            sign_in: 'Oturum Aç', sign_out: 'Oturumu Kapat', exit_guest: 'Misafir Geçişinden Çık',
            continue_google: 'Google ile Devam Et', scan_phone: 'Telefonla Tara', hide_phone_qr: 'QR Kodu Gizle',
            have_guest_pass: 'Misafir geçiş kodun var mı?', guest_pass: 'Misafir Geçişi', guest_passes: 'Misafir Geçişleri',
            watch_together: 'Birlikte İzle', media_requests: 'İstekler', settings: 'Ayarlar',
            client_settings: 'İstemci Ayarları', cast: 'Yansıt', casting: 'Yansıtılıyor', quick_connect: 'Hızlı Bağlan',
            exit_kids: 'Çocuk Modundan Çık', manage: 'Yönet', dashboard: 'Kontrol Paneli',
            skip_intro: 'İntroyu Atla', skip_recap: 'Özeti Atla', skip_credits: 'Jeneriği Atla',
            skip_preview: 'Fragmanı Atla', skip_ad: 'Reklamı Atla',
            next_episode: 'Sonraki Bölüm', up_next: 'Sıradaki', play_next: 'Sonrakini Oynat', watch_credits: 'Jeneriği İzle',
            ui_size: 'Arayüz Boyutu', ui_size_standard: 'Standart', ui_size_large: 'Büyük', app_language: 'Dil',
            chapters: 'Bölümler', playback_speed: 'Oynatma Hızı', sleep_timer: 'Uyku Zamanlayıcısı', undo: 'Geri Al',
            skipped_intro: 'İntro Atlandı', skipped_recap: 'Özet Atlandı', quick_jump: 'Hızlı Geçiş',
            ready_badge: '{n} Hazır', upload_photo: 'Fotoğraf Yükle', remove_photo: 'Fotoğrafı Kaldır', unwatched: 'İzlenmeyenler', all: 'Tümü'
        },
        ja: {
            nav_home: 'ホーム', nav_shows: 'シリーズ', nav_movies: '映画', nav_hot: '新着＆人気',
            nav_livetv: 'ライブTV', nav_collections: 'コレクション', nav_top10: 'トップ10', nav_mylist: 'マイリスト',
            nav_search: '検索', nav_new_hot: '新着',
            surprise_me: 'おまかせ再生', play: '再生', resume: '続きから再生', more_info: '詳細情報',
            trailer: '予告編', episodes: 'エピソード', more_like_this: '似ている作品', shuffle: 'シャッフル',
            explore_all: 'すべて見る', new_badge: '新着',
            search_placeholder: 'タイトル、ジャンル…', search_placeholder_req: 'タイトル、ジャンル、リクエスト…',
            row_mymedia: 'マイメディア', row_continue: '{name}の視聴中コンテンツ', row_nextup: '次に観る',
            row_recent_in: '{name}の新着', row_new_movies: '新着映画', row_new_shows: '新着シリーズ',
            row_livetv_now: 'ライブTV · 放送中', row_top_picks: '{name}へのおすすめ',
            row_watch_again: 'もう一度観る', row_acclaimed: '高評価の名作', row_gems: '隠れた名作',
            row_because_watched: '視聴履歴に基づくおすすめ:',
            row_top10_today: '今日の{brand}トップ10', row_top10_kids: '今日のキッズトップ10',
            row_top10_rated: '高評価トップ10', row_top10_recent: '新着トップ10',
            whos_watching: 'どなたが観ますか？', manage_profiles: 'プロフィールの管理', done: '完了',
            add_profile: 'プロフィールを追加', pick_profile_sub: 'プロフィールを選んで視聴を再開しましょう。',
            sign_in: 'ログイン', sign_out: 'ログアウト', exit_guest: 'ゲストパスを終了',
            continue_google: 'Googleで続行', scan_phone: 'スマホでQRスキャン', hide_phone_qr: 'QRを隠す',
            have_guest_pass: 'ゲストパスをお持ちですか？', guest_pass: 'ゲストパス', guest_passes: 'ゲストパス管理',
            watch_together: '一緒に観る', media_requests: 'リクエスト', settings: '設定',
            client_settings: 'クライアント設定', cast: 'キャスト', casting: 'キャスト中', quick_connect: 'クイック接続',
            exit_kids: 'キッズモードを終了', manage: '管理', dashboard: 'ダッシュボード',
            skip_intro: 'イントロをスキップ', skip_recap: 'あらすじをスキップ', skip_credits: 'エンディングをスキップ',
            skip_preview: '予告をスキップ', skip_ad: '広告をスキップ',
            next_episode: '次のエピソード', up_next: '次に再生', play_next: '次を再生', watch_credits: 'クレジットを観る',
            ui_size: '表示サイズ', ui_size_standard: '標準', ui_size_large: '大', app_language: '表示言語',
            chapters: 'チャプター', playback_speed: '再生速度', sleep_timer: 'スリープタイマー', undo: '元に戻す',
            skipped_intro: 'イントロをスキップしました', skipped_recap: 'あらすじをスキップしました', quick_jump: 'クイックジャンプ',
            ready_badge: '{n}件 準備完了', upload_photo: '写真をアップロード', remove_photo: '写真を削除', unwatched: '未視聴', all: 'すべて'
        },
        ko: {
            nav_home: '홈', nav_shows: '시리즈', nav_movies: '영화', nav_hot: 'NEW! 요즘 대세',
            nav_livetv: '실시간 TV', nav_collections: '컬렉션', nav_top10: 'TOP 10', nav_mylist: '내가 찜한 리스트',
            nav_search: '검색', nav_new_hot: '대세 콘텐츠',
            surprise_me: '랜덤 추천', play: '재생', resume: '이어보기', more_info: '상세 정보',
            trailer: '예고편', episodes: '회차 정보', more_like_this: '비슷한 콘텐츠', shuffle: '셔플',
            explore_all: '모두 보기', new_badge: '신규',
            search_placeholder: '제목, 장르…', search_placeholder_req: '제목, 장르 또는 요청…',
            row_mymedia: '내 미디어', row_continue: '{name} 님이 시청 중인 콘텐츠', row_nextup: '다음 회차',
            row_recent_in: '{name} 최신 등록', row_new_movies: '새로 올라온 영화', row_new_shows: '새로 올라온 시리즈',
            row_livetv_now: '실시간 TV · 현재 방송 중', row_top_picks: '{name} 님을 위한 추천',
            row_watch_again: '다시 보기', row_acclaimed: '평단의 찬사를 받은 작품', row_gems: '숨은 명작',
            row_because_watched: '시청하신 콘텐츠 기반 추천:',
            row_top10_today: '오늘 {brand}의 TOP 10', row_top10_kids: '오늘 키즈 TOP 10',
            row_top10_rated: '최고 평점 TOP 10', row_top10_recent: '최신 등록 TOP 10',
            whos_watching: '시청할 프로필을 선택하세요', manage_profiles: '프로필 관리', done: '완료',
            add_profile: '프로필 추가', pick_profile_sub: '프로필을 선택해 시청을 계속하세요.',
            sign_in: '로그인', sign_out: '로그아웃', exit_guest: '게스트 패스 종료',
            continue_google: 'Google로 계속하기', scan_phone: '휴대폰으로 QR 스캔', hide_phone_qr: 'QR 숨기기',
            have_guest_pass: '게스트 패스가 있으신가요?', guest_pass: '게스트 패스', guest_passes: '게스트 패스 관리',
            watch_together: '같이 보기', media_requests: '콘텐츠 요청', settings: '설정',
            client_settings: '클라이언트 설정', cast: '전송', casting: '전송 중', quick_connect: '빠른 연결',
            exit_kids: '키즈 모드 나가기', manage: '관리', dashboard: '대시보드',
            skip_intro: '오프닝 건너뛰기', skip_recap: '줄거리 건너뛰기', skip_credits: '엔딩 건너뛰기',
            skip_preview: '예고 건너뛰기', skip_ad: '광고 건너뛰기',
            next_episode: '다음 화', up_next: '다음 재생', play_next: '다음 화 재생', watch_credits: '크레딧 보기',
            ui_size: '인터페이스 크기', ui_size_standard: '표준', ui_size_large: '크게', app_language: '언어',
            chapters: '챕터', playback_speed: '재생 속도', sleep_timer: '취침 타이머', undo: '실행 취소',
            skipped_intro: '오프닝 건너뜀', skipped_recap: '줄거리 건너뜀', quick_jump: '빠른 이동',
            ready_badge: '{n}개 준비됨', upload_photo: '사진 업로드', remove_photo: '사진 제거', unwatched: '미시청', all: '전체'
        },
        zh: {
            nav_home: '首页', nav_shows: '剧集', nav_movies: '电影', nav_hot: '最新热播',
            nav_livetv: '直播电视', nav_collections: '合集', nav_top10: '热门前10', nav_mylist: '我的片单',
            nav_search: '搜索', nav_new_hot: '热播',
            surprise_me: '随机推荐', play: '播放', resume: '继续播放', more_info: '更多信息',
            trailer: '预告片', episodes: '剧集列表', more_like_this: '相似推荐', shuffle: '随机播放',
            explore_all: '查看全部', new_badge: '新上',
            search_placeholder: '片名、类型…', search_placeholder_req: '片名、类型或求片…',
            row_mymedia: '我的媒体库', row_continue: '{name} 的继续观看', row_nextup: '接下来播放',
            row_recent_in: '{name} 最近添加', row_new_movies: '最新电影', row_new_shows: '最新剧集',
            row_livetv_now: '直播电视 · 正在播出', row_top_picks: '为 {name} 精选',
            row_watch_again: '再次观看', row_acclaimed: '高分佳作', row_gems: '冷门佳片',
            row_because_watched: '因为您观看过',
            row_top10_today: '今日 {brand} 热门前 10', row_top10_kids: '今日少儿热门前 10',
            row_top10_rated: '最高评分前 10', row_top10_recent: '最新添加前 10',
            whos_watching: '谁在观看？', manage_profiles: '管理资料', done: '完成',
            add_profile: '添加资料', pick_profile_sub: '选择您的个人资料以继续观看。',
            sign_in: '登录', sign_out: '退出登录', exit_guest: '退出访客通行证',
            continue_google: '通过 Google 继续', scan_phone: '手机扫码登录', hide_phone_qr: '隐藏二维码',
            have_guest_pass: '有访客通行证？', guest_pass: '访客通行证', guest_passes: '管理访客通行证',
            watch_together: '一起看', media_requests: '求片中心', settings: '设置',
            client_settings: '客户端设置', cast: '投屏', casting: '投屏中', quick_connect: '快速连接',
            exit_kids: '退出少儿模式', manage: '管理', dashboard: '控制台',
            skip_intro: '跳过片头', skip_recap: '跳过前情提要', skip_credits: '跳过片尾',
            skip_preview: '跳过预告', skip_ad: '跳过广告',
            next_episode: '下一集', up_next: '即将播放', play_next: '播放下一集', watch_credits: '观看片尾',
            ui_size: '界面大小', ui_size_standard: '标准', ui_size_large: '大号', app_language: '界面语言',
            chapters: '章节', playback_speed: '播放速度', sleep_timer: '睡眠定时', undo: '撤销',
            skipped_intro: '已跳过片头', skipped_recap: '已跳过提要', quick_jump: '快速跳转',
            ready_badge: '{n} 部已就绪', upload_photo: '上传照片', remove_photo: '移除照片', unwatched: '未观看', all: '全部'
        },
        ar: {
            nav_home: 'الرئيسية', nav_shows: 'مسلسلات', nav_movies: 'أفلام', nav_hot: 'جديد ورائج',
            nav_livetv: 'بث مباشر', nav_collections: 'مجموعات', nav_top10: 'أفضل 10', nav_mylist: 'قائمتي',
            nav_search: 'بحث', nav_new_hot: 'رائج',
            surprise_me: 'فاجئني', play: 'تشغيل', resume: 'استئناف', more_info: 'مزيد من المعلومات',
            trailer: 'إعلان', episodes: 'الحلقات', more_like_this: 'عناوين مشابهة', shuffle: 'عشوائي',
            explore_all: 'استكشاف الكل', new_badge: 'جديد',
            search_placeholder: 'عناوين، تصنيفات…', search_placeholder_req: 'عناوين، تصنيفات أو طلب…',
            row_mymedia: 'مكتبتي', row_continue: 'متابعة المشاهدة لـ {name}', row_nextup: 'التالي',
            row_recent_in: 'أضيف مؤخراً في {name}', row_new_movies: 'أفلام جديدة', row_new_shows: 'مسلسلات جديدة',
            row_livetv_now: 'بث مباشر · يعرض الآن', row_top_picks: 'مختارات لـ {name}',
            row_watch_again: 'شاهد مجدداً', row_acclaimed: 'نالت إعجاب النقاد', row_gems: 'جواهر مخفية',
            row_because_watched: 'لأنك شاهدت',
            row_top10_today: 'أفضل 10 في {brand} اليوم', row_top10_kids: 'أفضل 10 للأطفال اليوم',
            row_top10_rated: 'أفضل 10 الأعلى تقييماً', row_top10_recent: 'أفضل 10 المضافة حديثاً',
            whos_watching: 'من يشاهد؟', manage_profiles: 'إدارة الملفات', done: 'تم',
            add_profile: 'إضافة ملف', pick_profile_sub: 'اختر ملفك الشخصي لمتابعة المشاهدة.',
            sign_in: 'تسجيل الدخول', sign_out: 'تسجيل الخروج', exit_guest: 'إنهاء تصريح الضيف',
            continue_google: 'المتابعة باستخدام Google', scan_phone: 'مسح بالهاتف', hide_phone_qr: 'إخفاء الرمز',
            have_guest_pass: 'هل لديك تصريح ضيف؟', guest_pass: 'تصريح ضيف', guest_passes: 'تصاريح الضيوف',
            watch_together: 'المشاهدة معاً', media_requests: 'الطلبات', settings: 'الإعدادات',
            client_settings: 'إعدادات التطبيق', cast: 'بث للشاشة', casting: 'جارٍ البث', quick_connect: 'اتصال سريع',
            exit_kids: 'الخروج من وضع الأطفال', manage: 'إدارة', dashboard: 'لوحة التحكم',
            skip_intro: 'تخطي المقدمة', skip_recap: 'تخطي الملخص', skip_credits: 'تخطي النهاية',
            skip_preview: 'تخطي العرض', skip_ad: 'تخطي الإعلان',
            next_episode: 'الحلقة التالية', up_next: 'التالي', play_next: 'تشغيل التالي', watch_credits: 'مشاهدة الشارة',
            ui_size: 'حجم الواجهة', ui_size_standard: 'قياسي', ui_size_large: 'كبير', app_language: 'اللغة',
            chapters: 'الفصول', playback_speed: 'السرعة', sleep_timer: 'مؤقت النوم', undo: 'تراجع',
            skipped_intro: 'تم تخطي المقدمة', skipped_recap: 'تم تخطي الملخص', quick_jump: 'انتقال سريع',
            ready_badge: '{n} جاهز', upload_photo: 'رفع صورة', remove_photo: 'إزالة الصورة', unwatched: 'غير مشاهد', all: 'الكل'
        }
    };

    function normalizeUiLanguageCode(raw) {
        var s = String(raw || '').trim().toLowerCase();
        if (!s || s === 'auto') {
            return 'auto';
        }
        var primary = s.split(/[-_]/)[0];
        return SF_LANG_SET[primary] ? primary : 'auto';
    }

    function detectImplicitDisplayLanguage() {
        try {
            var uid = (state.activeProfile && state.activeProfile.jellyfinUserId) || '';
            if (uid) {
                var jfUserLang = localStorage.getItem(uid + '-language');
                var parsedJf = normalizeUiLanguageCode(jfUserLang);
                if (parsedJf !== 'auto') {
                    return parsedJf;
                }
            }
            var htmlLang = document.documentElement && document.documentElement.getAttribute('lang');
            var parsedHtml = normalizeUiLanguageCode(htmlLang);
            if (parsedHtml !== 'auto') {
                return parsedHtml;
            }
            var navLang = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : '';
            var parsedNav = normalizeUiLanguageCode(navLang);
            if (parsedNav !== 'auto') {
                return parsedNav;
            }
        } catch (eLang) {}
        return 'en';
    }

    function getConfiguredUiLanguageChoice() {
        var pid = state.activeProfile && state.activeProfile.id;
        if (pid && state.config && Array.isArray(state.config.profiles)) {
            for (var i = 0; i < state.config.profiles.length; i++) {
                var rec = state.config.profiles[i];
                if (rec && rec.id === pid && rec.uiPrefsCustomized && rec.uiLanguageOverride) {
                    var normRec = normalizeUiLanguageCode(rec.uiLanguageOverride);
                    if (normRec !== 'auto') {
                        return normRec;
                    }
                }
            }
            var stored = loadJson('streamflix_visual_prefs_v1_' + pid, null);
            if (stored && stored.customized && stored.uiLanguage) {
                var normLoc = normalizeUiLanguageCode(stored.uiLanguage);
                if (normLoc !== 'auto') {
                    return normLoc;
                }
            }
        }
        return normalizeUiLanguageCode(state.config && state.config.uiLanguage);
    }

    function getEffectiveUiLanguage(overrideChoice) {
        var choice = overrideChoice ? normalizeUiLanguageCode(overrideChoice) : getConfiguredUiLanguageChoice();
        if (choice && choice !== 'auto' && SF_LANG_SET[choice]) {
            return choice;
        }
        return detectImplicitDisplayLanguage();
    }

    function sfT(key, vars) {
        var lang = getEffectiveUiLanguage();
        var dict = SF_I18N[lang] || SF_I18N.en;
        var template = (dict && dict[key]) || SF_I18N.en[key] || key;
        if (!vars) {
            return template;
        }
        return String(template).replace(/\{(\w+)\}/g, function (_, k) {
            return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '';
        });
    }
