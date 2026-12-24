/* StreamFlix Client (07c) — Header Widgets, Mobile Floating Dock & Audio Mini-Player */
    function isNativeHybridVideoHost() {
        try {
            if (typeof isJellyfinMediaPlayerApp === 'function' && isJellyfinMediaPlayerApp()) {
                return true;
            }
            if (window.NativeShell || window.NativeInterface || window.ReactNativeWebView || window.jmpInfo) {
                return true;
            }
            if (window.webkit && window.webkit.messageHandlers) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function syncHtml5VideoSurfaceClass() {
        if (!document.body) {
            return;
        }
        document.body.classList.toggle('bfx-native-shell', isNativeHybridVideoHost());
        document.body.classList.toggle('bfx-html5-video-surface', hasActiveHtml5VideoSurface(isVideoPlayerActive()));
    }

    function hasActiveHtml5VideoSurface(inVideo) {
        if (!inVideo) {
            return false;
        }
        var docEl = document.documentElement;
        if (docEl && (docEl.classList.contains('bfx-native-exo-playing')
            || docEl.classList.contains('layout-tv'))) {
            return false;
        }
        if (document.body && (document.body.classList.contains('bfx-native-exo-playing')
            || document.body.classList.contains('bfx-tv-mode'))) {
            return false;
        }
        if (typeof detectTvEnvironment === 'function' && detectTvEnvironment()) {
            return false;
        }
        if (typeof isJellyfinMediaPlayerApp === 'function' && isJellyfinMediaPlayerApp()) {
            return false;
        }
        var isNativeHost = isNativeHybridVideoHost();
        var nodes = document.querySelectorAll('.videoPlayerContainer:not(.hide):not(.backdropPlayerContainer) video.htmlvideoplayer:not(.hide), video.htmlvideoplayer:not(.hide)');
        for (var i = 0; i < nodes.length; i++) {
            var v = nodes[i];
            if (!v || (v.closest && v.closest('.hide, .backdropPlayerContainer'))) {
                continue;
            }
            if (v.getAttribute && v.getAttribute('data-bfx-surface-bound') !== '1' && typeof v.addEventListener === 'function') {
                v.setAttribute('data-bfx-surface-bound', '1');
                v.addEventListener('loadedmetadata', syncHtml5VideoSurfaceClass);
                v.addEventListener('loadeddata', syncHtml5VideoSurfaceClass);
                v.addEventListener('playing', syncHtml5VideoSurfaceClass);
                v.addEventListener('play', syncHtml5VideoSurfaceClass);
                v.addEventListener('emptied', syncHtml5VideoSurfaceClass);
            }
            var isVisible = (v.offsetWidth > 0 && v.offsetHeight > 0);
            if (!isVisible) {
                continue;
            }
            // In native hybrid WebViews (iOS WKWebView, Android WebView), only paint black behind <video> when real HTML5
            // video frames are decoded so empty/stub <video> nodes never occlude a native AVPlayer/VLCKit/ExoPlayer layer.
            if (isNativeHost) {
                if (v.videoWidth > 0 && v.readyState >= 2) {
                    return true;
                }
                continue;
            }
            var hasSource = Boolean(
                (v.currentSrc && String(v.currentSrc).trim())
                || (v.getAttribute && String(v.getAttribute('src') || '').trim())
                || v.srcObject
                || (v.querySelector && v.querySelector('source[src]:not([src=""])'))
                || (v.readyState && v.readyState > 0)
                || (v.videoWidth && v.videoWidth > 0)
            );
            if (hasSource) {
                return true;
            }
        }
        return false;
    }

    function ensureHeaderWidgets() {
        syncDeviceLayoutClasses();
        applyProfileAccent(state.activeProfile || null);
        var inVideo = isVideoPlayerActive();
        var docEl = document.documentElement;
        var hasHtml5VideoSurface = hasActiveHtml5VideoSurface(inVideo);
        document.body.classList.toggle('bfx-native-shell', isNativeHybridVideoHost());
        document.body.classList.toggle('streamflix-in-video-player', inVideo);
        document.body.classList.toggle('bfx-html5-video-surface', hasHtml5VideoSurface);
        if (docEl) {
            docEl.classList.toggle('bfx-in-video', inVideo);
        }
        try { enhanceVideoOsd(inVideo); } catch (eOsd) {}

        neutralizeConflictingBrandingCss();
        hideRedundantJellyfinAvatarIcon();
        replaceToolbarLogoInPlace();

        var overlayOpen = Boolean(document.getElementById('streamflix-overlay-root'));

        if (inVideo && state.accountDropdownOpen) {
            closeAccountDropdown();
        }

        var staleBell = document.getElementById('streamflix-header-bell-btn');
        if (staleBell && staleBell.parentNode) {
            staleBell.parentNode.removeChild(staleBell);
        }

        // Merged Top-Right Profile & Account Pill
        var active = state.activeProfile;
        // Cast & SyncPlay live in the account menu while a StreamFlix profile is active; during playback
        // Jellyfin's own Cast button comes back in the video player's top bar
        tagNativeHeaderButtons();
        document.body.classList.toggle('bfx-header-tucked', Boolean(active));
        if (!active) {
            var staleBtn = document.getElementById('streamflix-header-profile-btn');
            if (staleBtn) {
                staleBtn.style.setProperty('display', 'none', 'important');
            }
            ensureMobileDock(true, inVideo);
            if (typeof syncKidsModeChrome === 'function') {
                syncKidsModeChrome();
            }
            return;
        }

        var btn = document.getElementById('streamflix-header-profile-btn');
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'streamflix-header-profile-btn';
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                toggleAccountDropdown();
            });
            document.body.appendChild(btn);
        }
        if (btn.hasAttribute('title')) {
            btn.removeAttribute('title');
        }

        var onServerSelect = isServerSelectionRoute();
        ensureMobileDock(overlayOpen || onServerSelect, inVideo);

        if (overlayOpen || inVideo || onServerSelect || isMobileDockViewportActive()) {
            btn.style.setProperty('display', 'none', 'important');
        } else {
            btn.style.removeProperty('display');
        }

        var wantedSig = (active.id || '') + ':' + (active.name || '') + ':' + (active.icon || '') + ':' + (active.color || '') + ':' + (active.useCustomAvatarImage ? (active.avatarImageTag || '1') + ':' + (active.avatarToken || '') : '0');
        if (btn.getAttribute('data-sig') !== wantedSig) {
            btn.setAttribute('data-sig', wantedSig);
            btn.setAttribute('aria-label', active.name + ' — profiles and settings');
            btn.setAttribute('aria-haspopup', 'menu');
            btn.innerHTML = ''
                + '<span class="streamflix-header-avatar" style="background:' + escapeHtml(active.color || '#E50914') + ';">'
                + getProfileAvatarInnerHtml(active)
                + '</span>'
                + '<span class="streamflix-header-name">' + escapeHtml(active.name) + '</span>'
                + '<span class="streamflix-header-caret">' + icon('chevronDown') + '</span>';
        }
        syncHeaderCastIndicator(btn);

        if (typeof syncKidsModeChrome === 'function') {
            syncKidsModeChrome();
        }
        if (typeof syncWatchPartyIndicators === 'function') {
            syncWatchPartyIndicators();
        }
    }

    function isMobileDockViewportActive() {
        if (!document.body) {
            return false;
        }
        if (document.body.classList.contains('bfx-tv-mode')
            || (document.documentElement && document.documentElement.classList.contains('layout-tv'))
            || isAdminConfigRoute()
            || isServerSelectionRoute()) {
            return false;
        }
        var w = window.innerWidth || 1024;
        return w <= 640 && document.body.classList.contains('bfx-phone-mode');
    }

    function formatDockBrandWord(raw) {
        var s = String(raw || '').trim();
        if (!s) {
            return 'StreamFlix';
        }
        if (s === s.toUpperCase() && s !== s.toLowerCase()) {
            return s.replace(/\w\S*/g, function (w) {
                return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
            });
        }
        return s;
    }

    function getMobileDockProfileLabel() {
        var activeName = state.activeProfile && state.activeProfile.name ? String(state.activeProfile.name).trim() : '';
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
            return (activeName && activeName.length <= 10) ? activeName : 'Kids';
        }
        var brand = formatDockBrandWord(getBrandName());
        var candidate = 'My ' + brand;
        if (candidate.length <= 15) {
            return candidate;
        }
        return (activeName && activeName.length <= 12) ? activeName : 'Account';
    }

    function syncMobileDockState() {
        var dock = document.getElementById('streamflix-mobile-dock');
        if (!dock) {
            return;
        }
        var onHome = isOnHomeRoute();
        var searchOpen = typeof isSearchPageActive === 'function'
            ? isSearchPageActive()
            : Boolean(state.mobileSearchOpen || state.searchQuery);
        var hashLower = (window.location.hash || '').toLowerCase();
        var cat = state.activeCategory || 'all';
        var activeTab = 'home';

        if (state.accountDropdownOpen
            || isUserPreferencesRoute()
            || (onHome && !searchOpen && cat === 'mylist')) {
            activeTab = 'profile';
        } else if ((onHome && searchOpen) || hashLower.indexOf('search') !== -1) {
            activeTab = 'search';
        } else if (onHome && (cat === 'hot' || cat === 'top10')) {
            activeTab = 'hot';
        }

        var tabOrder = { home: 0, hot: 1, search: 2, profile: 3 };
        var activeIdx = tabOrder.hasOwnProperty(activeTab) ? tabOrder[activeTab] : 0;
        dock.style.setProperty('--bfx-dock-idx', String(activeIdx));

        Array.prototype.forEach.call(dock.querySelectorAll('[data-dock-tab]'), function (tabBtn) {
            var key = tabBtn.getAttribute('data-dock-tab');
            var isAct = key === activeTab;
            tabBtn.classList.toggle('is-active', isAct);
            if (key === 'profile') {
                tabBtn.setAttribute('aria-expanded', state.accountDropdownOpen ? 'true' : 'false');
            } else if (isAct) {
                tabBtn.setAttribute('aria-current', 'page');
            } else {
                tabBtn.removeAttribute('aria-current');
            }
        });
    }

    function ensureMobileDock(overlayOpen, inVideo) {
        if (!document.body) {
            return;
        }
        var active = state.activeProfile;
        var hideDock = !active
            || Boolean(overlayOpen)
            || Boolean(inVideo)
            || isAdminConfigRoute();

        document.body.classList.toggle('bfx-mobile-dock-ready', !hideDock);

        var dock = document.getElementById('streamflix-mobile-dock');
        if (hideDock) {
            if (dock && dock.parentNode) {
                dock.parentNode.removeChild(dock);
            }
            return;
        }

        if (!dock) {
            dock = document.createElement('nav');
            dock.id = 'streamflix-mobile-dock';
            dock.className = 'bfx-mobile-dock';
            dock.setAttribute('aria-label', 'Primary mobile navigation');
            document.body.appendChild(dock);
        }

        var profLabel = getMobileDockProfileLabel();
        var dockLang = getEffectiveUiLanguage();
        var dockSig = (active.id || '') + ':' + (active.icon || '') + ':' + (active.color || '') + ':' + profLabel + ':' + dockLang + ':' + (active.useCustomAvatarImage ? (active.avatarImageTag || '1') + ':' + (active.avatarToken || '') : '0');
        if (dock.getAttribute('data-sig') !== dockSig) {
            dock.setAttribute('data-sig', dockSig);
            dock.innerHTML = ''
                + '<span class="bfx-dock-glider" aria-hidden="true"></span>'
                + '<button type="button" class="bfx-dock-btn" data-dock-tab="home" aria-label="' + escapeHtml(sfT('nav_home')) + '">'
                + '  <span class="bfx-dock-ico">' + icon('dockHome') + '</span>'
                + '  <span class="bfx-dock-label">' + escapeHtml(sfT('nav_home')) + '</span>'
                + '</button>'
                + '<button type="button" class="bfx-dock-btn" data-dock-tab="hot" aria-label="' + escapeHtml(sfT('nav_new_hot')) + '">'
                + '  <span class="bfx-dock-ico">' + icon('dockHot') + '</span>'
                + '  <span class="bfx-dock-label">' + escapeHtml(sfT('nav_new_hot')) + '</span>'
                + '</button>'
                + '<button type="button" class="bfx-dock-btn" data-dock-tab="search" aria-label="' + escapeHtml(sfT('nav_search')) + '">'
                + '  <span class="bfx-dock-ico">' + icon('dockSearch') + '</span>'
                + '  <span class="bfx-dock-label">' + escapeHtml(sfT('nav_search')) + '</span>'
                + '</button>'
                + '<button type="button" class="bfx-dock-btn" data-dock-tab="profile" id="bfx-dock-profile-btn" aria-haspopup="menu" aria-label="' + escapeHtml(profLabel) + '">'
                + '  <span class="bfx-dock-avatar" style="background:' + escapeHtml(active.color || '#E50914') + ';">' + getProfileAvatarInnerHtml(active) + '</span>'
                + '  <span class="bfx-dock-label">' + escapeHtml(profLabel) + '</span>'
                + '</button>';

            Array.prototype.forEach.call(dock.querySelectorAll('[data-dock-tab]'), function (tabBtn) {
                tabBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var tab = tabBtn.getAttribute('data-dock-tab');
                    if (tab === 'profile') {
                        toggleAccountDropdown();
                        return;
                    }
                    closeAccountDropdown();

                    if (tab === 'home') {
                        if (typeof closeSearchPage === 'function') {
                            closeSearchPage(true);
                        } else {
                            cancelPendingSearch();
                            state.mobileSearchOpen = false;
                            state.searchQuery = '';
                            state.searchResults = null;
                            state.seerrSearchResults = null;
                        }
                        state.browseFilter = null;
                        state.libraryBrowser = null;
                        state.activeCategory = 'all';
                        state.heroIndex = 0;
                        if (!isOnHomeRoute()) {
                            window.location.hash = '#/home';
                            setTimeout(function () {
                                if (state.cinemaHubEnabled !== false) {
                                    ensureCinemaHubMounted();
                                    renderCinemaHubContents();
                                }
                                syncMobileDockState();
                                try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
                            }, 35);
                        } else {
                            if (state.cinemaHubEnabled !== false) {
                                ensureCinemaHubMounted();
                                renderCinemaHubContents();
                            }
                            syncMobileDockState();
                            try {
                                window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
                            } catch (e2) {
                                window.scrollTo(0, 0);
                            }
                        }
                        return;
                    }

                    if (tab === 'hot') {
                        if (typeof closeSearchPage === 'function') {
                            closeSearchPage(true);
                        } else {
                            cancelPendingSearch();
                            state.mobileSearchOpen = false;
                            state.searchQuery = '';
                            state.searchResults = null;
                            state.seerrSearchResults = null;
                        }
                        state.browseFilter = null;
                        state.libraryBrowser = null;
                        if (state.cinemaHubEnabled === false) {
                            window.location.hash = '#/movies.html';
                            syncMobileDockState();
                            return;
                        }
                        state.activeCategory = 'hot';
                        state.heroIndex = 0;
                        if (!isOnHomeRoute()) {
                            window.location.hash = '#/home';
                            setTimeout(function () {
                                ensureCinemaHubMounted();
                                renderCinemaHubContents();
                                syncMobileDockState();
                                try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
                            }, 35);
                        } else {
                            ensureCinemaHubMounted();
                            renderCinemaHubContents();
                            syncMobileDockState();
                            try {
                                window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
                            } catch (e3) {
                                window.scrollTo(0, 0);
                            }
                        }
                        return;
                    }

                    if (tab === 'search') {
                        if (state.cinemaHubEnabled === false) {
                            window.location.hash = '#/search.html';
                            syncMobileDockState();
                            return;
                        }
                        if (typeof openSearchPage === 'function') {
                            openSearchPage(undefined, true);
                        }
                    }
                });
            });
        }

        syncMobileDockState();
    }

    /* ----------------------------------------------------------------------
       Music & Audiobook Persistent Glass Mini-Player (#bfx-audio-miniplayer)
       ---------------------------------------------------------------------- */
    var AUDIO_SPEED_STEPS = [0.75, 1, 1.25, 1.5, 2];
    var audioMiniState = {
        audioEl: null,
        queue: [],
        origQueue: [],
        index: 0,
        lastReportMs: 0,
        ownerUserId: '',
        ownerProfileId: '',
        requestSeq: 0,
        shuffle: false,
        repeat: 'off',
        playbackRate: 1,
        crossfadeSec: 0,
        crossfadeFading: false,
        drawerOpen: false,
        drawerTab: 'queue',
        lyricsCache: Object.create(null),
        chaptersCache: Object.create(null),
        activeLyricIdx: -1
    };

    function getAudioBookmarkStorageKey(itemId) {
        var prof = (state.activeProfile && state.activeProfile.id) || audioMiniState.ownerProfileId || 'default';
        return AUDIO_BOOKMARKS_PREFIX + String(prof) + '_' + normalizeGuid(itemId || '');
    }

    function loadAudioItemBookmarks(itemId) {
        if (!itemId) { return []; }
        var list = loadJson(getAudioBookmarkStorageKey(itemId), []);
        return Array.isArray(list) ? list : [];
    }

    function saveAudioItemBookmarks(itemId, list) {
        if (!itemId) { return; }
        saveJson(getAudioBookmarkStorageKey(itemId), Array.isArray(list) ? list.slice(0, 60) : []);
    }

    function shuffleAudioQueueKeepCurrent() {
        var cur = audioMiniState.queue[audioMiniState.index];
        if (!audioMiniState.shuffle) {
            if (Array.isArray(audioMiniState.origQueue) && audioMiniState.origQueue.length > 0) {
                audioMiniState.queue = audioMiniState.origQueue.slice();
                if (cur && cur.Id) {
                    var normCur = normalizeGuid(cur.Id);
                    for (var i = 0; i < audioMiniState.queue.length; i++) {
                        if (audioMiniState.queue[i] && normalizeGuid(audioMiniState.queue[i].Id) === normCur) {
                            audioMiniState.index = i;
                            break;
                        }
                    }
                }
            }
            return;
        }
        if (!audioMiniState.origQueue || !audioMiniState.origQueue.length) {
            audioMiniState.origQueue = audioMiniState.queue.slice();
        }
        var rest = [];
        for (var j = 0; j < audioMiniState.queue.length; j++) {
            if (j !== audioMiniState.index) {
                rest.push(audioMiniState.queue[j]);
            }
        }
        for (var k = rest.length - 1; k > 0; k--) {
            var r = Math.floor(Math.random() * (k + 1));
            var tmp = rest[k];
            rest[k] = rest[r];
            rest[r] = tmp;
        }
        audioMiniState.queue = cur ? [cur].concat(rest) : rest;
        audioMiniState.index = 0;
    }

    function fetchTrackLyricsCached(item) {
        if (!item || !item.Id) {
            return Promise.resolve({ loaded: true, lines: [] });
        }
        var normId = normalizeGuid(item.Id);
        if (audioMiniState.lyricsCache[normId]) {
            return Promise.resolve(audioMiniState.lyricsCache[normId]);
        }
        return apiFetch('/Audio/' + encodeURIComponent(item.Id) + '/Lyrics')
            .then(function (res) {
                var rawLines = (res && Array.isArray(res.Lyrics)) ? res.Lyrics : [];
                var lines = rawLines.map(function (ln) {
                    var startTicks = Number(ln && ln.Start);
                    return {
                        text: String((ln && ln.Text) || '').trim(),
                        startSec: (isFinite(startTicks) && startTicks >= 0 && ln && ln.Start !== null && ln.Start !== undefined) ? (startTicks / 10000000) : null
                    };
                }).filter(function (ln) { return ln.text.length > 0; });
                var entry = {
                    loaded: true,
                    synced: lines.some(function (l) { return l.startSec !== null; }),
                    lines: lines
                };
                audioMiniState.lyricsCache[normId] = entry;
                return entry;
            })
            .catch(function () {
                var empty = { loaded: true, synced: false, lines: [] };
                audioMiniState.lyricsCache[normId] = empty;
                return empty;
            });
    }

    function fetchTrackChaptersCached(item) {
        if (!item || !item.Id) {
            return Promise.resolve([]);
        }
        var normId = normalizeGuid(item.Id);
        if (Array.isArray(item.Chapters) && item.Chapters.length > 0) {
            audioMiniState.chaptersCache[normId] = item.Chapters;
            return Promise.resolve(item.Chapters);
        }
        if (audioMiniState.chaptersCache[normId]) {
            return Promise.resolve(audioMiniState.chaptersCache[normId]);
        }
        if (typeof fetchFullItemDetails !== 'function') {
            return Promise.resolve([]);
        }
        return fetchFullItemDetails(item.Id)
            .then(function (full) {
                var ch = (full && Array.isArray(full.Chapters)) ? full.Chapters : [];
                audioMiniState.chaptersCache[normId] = ch;
                return ch;
            })
            .catch(function () {
                audioMiniState.chaptersCache[normId] = [];
                return [];
            });
    }

    function updateMiniPlayerLiveLyrics(posSec) {
        if (!audioMiniState.drawerOpen || audioMiniState.drawerTab !== 'lyrics') {
            return;
        }
        var cur = audioMiniState.queue[audioMiniState.index];
        if (!cur || !cur.Id) { return; }
        var entry = audioMiniState.lyricsCache[normalizeGuid(cur.Id)];
        if (!entry || !entry.synced || !entry.lines.length) {
            return;
        }
        var activeIdx = -1;
        for (var i = 0; i < entry.lines.length; i++) {
            var st = entry.lines[i].startSec;
            if (st !== null && st <= posSec + 0.2) {
                activeIdx = i;
            }
        }
        if (activeIdx === audioMiniState.activeLyricIdx) {
            return;
        }
        audioMiniState.activeLyricIdx = activeIdx;
        var drawer = document.getElementById('bfx-audio-drawer');
        if (!drawer) { return; }
        var rows = drawer.querySelectorAll('.bfx-mp-lyric-line');
        for (var j = 0; j < rows.length; j++) {
            var isAct = j === activeIdx;
            rows[j].classList.toggle('is-active', isAct);
            if (isAct && rows[j].scrollIntoView) {
                try { rows[j].scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); } catch (eScr) {}
            }
        }
    }

    function moveAudioQueueItem(idx, delta) {
        var q = audioMiniState.queue;
        var j = idx + delta;
        if (isNaN(idx) || idx < 0 || j < 0 || idx >= q.length || j >= q.length) {
            return;
        }
        var t = q[j];
        q[j] = q[idx];
        q[idx] = t;
        if (audioMiniState.index === idx) { audioMiniState.index = j; }
        else if (audioMiniState.index === j) { audioMiniState.index = idx; }
        // Manual reorder defines the new base order unless a shuffled view is active.
        if (!audioMiniState.shuffle) { audioMiniState.origQueue = q.slice(); }
        renderAudioDrawerContent();
    }

    function renderAudioDrawerContent() {
        var drawer = document.getElementById('bfx-audio-drawer');
        if (!drawer) {
            return;
        }
        if (!audioMiniState.drawerOpen) {
            drawer.hidden = true;
            drawer.classList.remove('is-open');
            return;
        }
        drawer.hidden = false;
        drawer.classList.add('is-open');

        var cur = audioMiniState.queue[audioMiniState.index];
        var tab = audioMiniState.drawerTab || 'queue';
        var canSavePl = typeof canManagePlaylists === 'function' && canManagePlaylists();
        var bodyEl = drawer.querySelector('#bfx-mp-drawer-body');
        if (!bodyEl) { return; }

        Array.prototype.forEach.call(drawer.querySelectorAll('[data-mp-tab]'), function (tb) {
            tb.classList.toggle('active', tb.getAttribute('data-mp-tab') === tab);
        });

        if (tab === 'queue') {
            var qHtml = ''
                + '<div class="bfx-mp-drawer-actions">'
                + '  <span class="bfx-mp-drawer-count">' + audioMiniState.queue.length + (audioMiniState.queue.length === 1 ? ' track' : ' tracks') + ' in queue</span>'
                + '  <div class="bfx-mp-drawer-act-btns">'
                + (canSavePl && audioMiniState.queue.length > 0
                    ? '    <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-mp-save-pl">' + icon('plus') + '<span>Save as Playlist</span></button>'
                    : '')
                + (audioMiniState.queue.length > 1
                    ? '    <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-mp-clear-q">Clear Up Next</button>'
                    : '')
                + '  </div>'
                + '</div>'
                + '<div class="bfx-mp-q-list">'
                + audioMiniState.queue.map(function (it, idx) {
                    var isCur = idx === audioMiniState.index;
                    var sub = (Array.isArray(it.Artists) && it.Artists.length ? it.Artists.join(', ') : (it.AlbumArtist || it.Album || ''));
                    var durTxt = formatRuntimeTicks(it.RunTimeTicks);
                    return ''
                        + '<div class="bfx-mp-q-row' + (isCur ? ' is-current' : '') + '" data-q-idx="' + idx + '">'
                        + '  <button type="button" class="bfx-mp-q-play" data-q-jump="' + idx + '" aria-label="Play ' + escapeHtml(it.Name || 'track') + '">'
                        + '    <span class="bfx-mp-q-num">' + (isCur ? icon('volume') : (idx + 1)) + '</span>'
                        + '    <span class="bfx-mp-q-copy">'
                        + '      <span class="bfx-mp-q-name">' + escapeHtml(it.Name || 'Untitled') + '</span>'
                        + (sub ? '<span class="bfx-mp-q-sub">' + escapeHtml(sub) + '</span>' : '')
                        + '    </span>'
                        + (durTxt ? '<span class="bfx-mp-q-dur">' + escapeHtml(durTxt) + '</span>' : '')
                        + '  </button>'
                        + '  <div class="bfx-mp-q-ops">'
                        + (idx > 0 ? '<button type="button" class="bfx-mp-q-op" data-q-up="' + idx + '" title="Move up" aria-label="Move up">' + icon('arrowUp') + '</button>' : '')
                        + (idx < audioMiniState.queue.length - 1 ? '<button type="button" class="bfx-mp-q-op" data-q-down="' + idx + '" title="Move down" aria-label="Move down">' + icon('arrowDown') + '</button>' : '')
                        + (!isCur ? '<button type="button" class="bfx-mp-q-op" data-q-rm="' + idx + '" title="Remove" aria-label="Remove">' + icon('close') + '</button>' : '')
                        + '  </div>'
                        + '</div>';
                }).join('')
                + '</div>';
            bodyEl.innerHTML = qHtml;

            var savePlBtn = bodyEl.querySelector('#bfx-mp-save-pl');
            if (savePlBtn) {
                savePlBtn.addEventListener('click', function () {
                    if (typeof openAddToPlaylistModal === 'function') {
                        openAddToPlaylistModal(audioMiniState.queue.slice(), { defaultMediaType: 'Audio' });
                    }
                });
            }
            var clearQBtn = bodyEl.querySelector('#bfx-mp-clear-q');
            if (clearQBtn) {
                clearQBtn.addEventListener('click', function () {
                    var activeTrack = audioMiniState.queue[audioMiniState.index];
                    audioMiniState.queue = activeTrack ? [activeTrack] : [];
                    audioMiniState.origQueue = audioMiniState.queue.slice();
                    audioMiniState.index = 0;
                    renderAudioDrawerContent();
                });
            }
            Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-q-jump]'), function (btn) {
                btn.addEventListener('click', function () {
                    var targetIdx = parseInt(btn.getAttribute('data-q-jump'), 10);
                    if (!isNaN(targetIdx)) { startAudioQueueTrack(targetIdx); }
                });
            });
            Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-q-up]'), function (btn) {
                btn.addEventListener('click', function () {
                    moveAudioQueueItem(parseInt(btn.getAttribute('data-q-up'), 10), -1);
                });
            });
            Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-q-down]'), function (btn) {
                btn.addEventListener('click', function () {
                    moveAudioQueueItem(parseInt(btn.getAttribute('data-q-down'), 10), 1);
                });
            });
            Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-q-rm]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-q-rm'), 10);
                    if (!isNaN(idx) && idx !== audioMiniState.index && idx >= 0 && idx < audioMiniState.queue.length) {
                        var removed = audioMiniState.queue.splice(idx, 1)[0];
                        var origIdx = audioMiniState.origQueue.indexOf(removed);
                        if (origIdx !== -1) { audioMiniState.origQueue.splice(origIdx, 1); }
                        if (idx < audioMiniState.index) { audioMiniState.index--; }
                        renderAudioDrawerContent();
                    }
                });
            });
            return;
        }

        if (tab === 'lyrics') {
            bodyEl.innerHTML = '<div class="bfx-mp-drawer-empty">Loading lyrics…</div>';
            var reqCurId = cur && cur.Id ? cur.Id : '';
            fetchTrackLyricsCached(cur).then(function (entry) {
                var liveCur = audioMiniState.queue[audioMiniState.index];
                if (!audioMiniState.drawerOpen || audioMiniState.drawerTab !== 'lyrics' || !liveCur || liveCur.Id !== reqCurId) {
                    return;
                }
                if (!entry || !entry.lines.length) {
                    bodyEl.innerHTML = '<div class="bfx-mp-drawer-empty">No synced or plain lyrics are available for this track on Jellyfin.</div>';
                    return;
                }
                audioMiniState.activeLyricIdx = -1;
                bodyEl.innerHTML = '<div class="bfx-mp-lyrics-list">'
                    + entry.lines.map(function (ln, li) {
                        var canSeek = ln.startSec !== null;
                        return canSeek
                            ? '<button type="button" class="bfx-mp-lyric-line is-synced" data-lyric-sec="' + ln.startSec.toFixed(2) + '" data-lyric-idx="' + li + '">' + escapeHtml(ln.text) + '</button>'
                            : '<div class="bfx-mp-lyric-line">' + escapeHtml(ln.text) + '</div>';
                    }).join('')
                    + '</div>';
                Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-lyric-sec]'), function (lBtn) {
                    lBtn.addEventListener('click', function () {
                        var sec = parseFloat(lBtn.getAttribute('data-lyric-sec'));
                        if (audioMiniState.audioEl && isFinite(sec) && sec >= 0) {
                            audioMiniState.audioEl.currentTime = sec;
                        }
                    });
                });
                if (audioMiniState.audioEl) {
                    updateMiniPlayerLiveLyrics(audioMiniState.audioEl.currentTime || 0);
                }
            });
            return;
        }

        if (tab === 'chapters') {
            bodyEl.innerHTML = '<div class="bfx-mp-drawer-empty">Loading chapters &amp; bookmarks…</div>';
            var reqChId = cur && cur.Id ? cur.Id : '';
            fetchTrackChaptersCached(cur).then(function (chapters) {
                var liveCur = audioMiniState.queue[audioMiniState.index];
                if (!audioMiniState.drawerOpen || audioMiniState.drawerTab !== 'chapters' || !liveCur || liveCur.Id !== reqChId) {
                    return;
                }
                var bookmarks = loadAudioItemBookmarks(reqChId);
                var html = ''
                    + '<div class="bfx-mp-bm-bar">'
                    + '  <input type="text" id="bfx-mp-bm-note" class="streamflix-input bfx-mp-bm-input" maxlength="80" placeholder="Bookmark note (optional)…" />'
                    + '  <button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-mp-bm-add">' + icon('bookmark') + '<span>Add Bookmark</span></button>'
                    + '</div>';

                if (bookmarks.length > 0) {
                    html += '<div class="bfx-mp-sec-hdr">Your Bookmarks (' + bookmarks.length + ')</div>'
                        + '<div class="bfx-mp-ch-list">'
                        + bookmarks.map(function (bm, bIdx) {
                            return '<div class="bfx-mp-ch-row">'
                                + '  <button type="button" class="bfx-mp-ch-jump" data-ch-sec="' + Number(bm.sec || 0).toFixed(1) + '">'
                                + '    <span class="bfx-mp-ch-time">' + escapeHtml(formatShortClockSec(bm.sec || 0)) + '</span>'
                                + '    <span class="bfx-mp-ch-name">' + escapeHtml(bm.note || 'Bookmark') + '</span>'
                                + '  </button>'
                                + '  <button type="button" class="bfx-mp-q-op" data-bm-rm="' + bIdx + '" title="Delete bookmark" aria-label="Delete bookmark">' + icon('trash') + '</button>'
                                + '</div>';
                        }).join('')
                        + '</div>';
                }

                html += '<div class="bfx-mp-sec-hdr">Chapters' + (chapters.length ? (' (' + chapters.length + ')') : '') + '</div>';
                if (chapters.length > 0) {
                    html += '<div class="bfx-mp-ch-list">'
                        + chapters.map(function (ch, cIdx) {
                            var chSec = Math.max(0, (Number(ch.StartPositionTicks) || 0) / 10000000);
                            return '<div class="bfx-mp-ch-row">'
                                + '  <button type="button" class="bfx-mp-ch-jump" data-ch-sec="' + chSec.toFixed(1) + '">'
                                + '    <span class="bfx-mp-ch-time">' + escapeHtml(formatShortClockSec(chSec)) + '</span>'
                                + '    <span class="bfx-mp-ch-name">' + escapeHtml(ch.Name || ('Chapter ' + (cIdx + 1))) + '</span>'
                                + '  </button>'
                                + '</div>';
                        }).join('')
                        + '</div>';
                } else {
                    html += '<div class="bfx-mp-drawer-empty">No embedded chapter markers in this track. Use bookmarks above to save your place.</div>';
                }

                bodyEl.innerHTML = html;
                var addBmBtn = bodyEl.querySelector('#bfx-mp-bm-add');
                if (addBmBtn) {
                    addBmBtn.addEventListener('click', function () {
                        var eng = audioMiniState.audioEl;
                        var nowSec = eng ? Math.max(0, Math.floor(eng.currentTime || 0)) : 0;
                        var noteEl = bodyEl.querySelector('#bfx-mp-bm-note');
                        var noteTxt = noteEl ? String(noteEl.value || '').trim().slice(0, 80) : '';
                        var nextList = loadAudioItemBookmarks(reqChId);
                        nextList.unshift({
                            sec: nowSec,
                            note: noteTxt || ('Saved at ' + formatShortClockSec(nowSec)),
                            createdAt: Date.now()
                        });
                        saveAudioItemBookmarks(reqChId, nextList);
                        showToast('Bookmark saved at ' + formatShortClockSec(nowSec), 'success', 2000);
                        renderAudioDrawerContent();
                    });
                }
                Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-ch-sec]'), function (cBtn) {
                    cBtn.addEventListener('click', function () {
                        var sec = parseFloat(cBtn.getAttribute('data-ch-sec'));
                        if (audioMiniState.audioEl && isFinite(sec) && sec >= 0) {
                            audioMiniState.audioEl.currentTime = sec;
                        }
                    });
                });
                Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-bm-rm]'), function (rBtn) {
                    rBtn.addEventListener('click', function () {
                        var bIdx = parseInt(rBtn.getAttribute('data-bm-rm'), 10);
                        var nextList = loadAudioItemBookmarks(reqChId);
                        if (!isNaN(bIdx) && bIdx >= 0 && bIdx < nextList.length) {
                            nextList.splice(bIdx, 1);
                            saveAudioItemBookmarks(reqChId, nextList);
                            renderAudioDrawerContent();
                        }
                    });
                });
            });
        }
    }

    function reportMiniPlayerProgress(eventName, item, posSec, isPaused) {
        if (!item || !item.Id) {
            return;
        }
        var auth = getJellyfinAuthContext();
        if (!auth || !auth.token || !auth.userId) {
            return;
        }
        if (audioMiniState.ownerUserId && normalizeGuid(auth.userId) !== audioMiniState.ownerUserId) {
            return;
        }
        if (audioMiniState.ownerProfileId && state.activeProfile && state.activeProfile.id && state.activeProfile.id !== audioMiniState.ownerProfileId) {
            return;
        }
        var ticks = Math.max(0, Math.round((Number(posSec) || 0) * 10000000));
        var endpoint = eventName === 'start'
            ? '/Sessions/Playing'
            : (eventName === 'stop' ? '/Sessions/Playing/Stopped' : '/Sessions/Playing/Progress');
        apiFetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ItemId: item.Id,
                PositionTicks: ticks,
                IsPaused: Boolean(isPaused),
                CanSeek: true
            })
        }).catch(function () {});
    }

    function stopStreamFlixAudioMiniPlayer(opts) {
        var skipReport = Boolean(opts && opts.skipReport);
        audioMiniState.requestSeq = (audioMiniState.requestSeq + 1) % 1000000;
        var a = audioMiniState.audioEl;
        var curItem = audioMiniState.queue[audioMiniState.index];
        if (a) {
            if (curItem && !skipReport) {
                reportMiniPlayerProgress('stop', curItem, a.currentTime || 0, true);
            }
            if (a.__bfxOnMeta) {
                try { a.removeEventListener('loadedmetadata', a.__bfxOnMeta); } catch (eRmMeta) {}
                a.__bfxOnMeta = null;
            }
            try {
                a.pause();
                a.removeAttribute('src');
                a.load();
            } catch (eStop) {}
            if (a.parentNode) {
                a.parentNode.removeChild(a);
            }
            audioMiniState.audioEl = null;
        }
        var strayAudio = document.getElementById('bfx-audio-engine');
        if (strayAudio && strayAudio.parentNode) {
            try { strayAudio.pause(); strayAudio.removeAttribute('src'); } catch (eStray) {}
            strayAudio.parentNode.removeChild(strayAudio);
        }
        audioMiniState.queue = [];
        audioMiniState.origQueue = [];
        audioMiniState.index = 0;
        audioMiniState.ownerUserId = '';
        audioMiniState.ownerProfileId = '';
        audioMiniState.drawerOpen = false;
        audioMiniState.crossfadeFading = false;
        audioMiniState.activeLyricIdx = -1;
        audioMiniState.lyricsCache = Object.create(null);
        audioMiniState.chaptersCache = Object.create(null);
        var drawer = document.getElementById('bfx-audio-drawer');
        if (drawer && drawer.parentNode) {
            drawer.parentNode.removeChild(drawer);
        }
        var bar = document.getElementById('bfx-audio-miniplayer');
        if (bar && bar.parentNode) {
            bar.parentNode.removeChild(bar);
        }
        if (document.body) {
            document.body.classList.remove('bfx-has-miniplayer');
        }
    }

    function buildAudioStreamUrl(item) {
        var auth = getJellyfinAuthContext();
        var tok = (auth && auth.token) || '';
        var devId = 'streamflix-web';
        try {
            if (window.ApiClient && typeof window.ApiClient.deviceId === 'function') {
                devId = window.ApiClient.deviceId() || devId;
            }
        } catch (eDev) {}
        return apiBase()
            + '/Audio/' + encodeURIComponent(item.Id) + '/universal'
            + '?UserId=' + encodeURIComponent((auth && auth.userId) || '')
            + '&DeviceId=' + encodeURIComponent(devId)
            + '&MaxStreamingBitrate=320000'
            + '&Container=opus,webm|opus,mp3,aac,m4a|aac,m4b|aac,flac,wav'
            + '&TranscodingContainer=ts&TranscodingProtocol=hls&AudioCodec=aac'
            + (tok ? ('&ApiKey=' + encodeURIComponent(tok)) : '');
    }

    function renderAudioMiniPlayerBar() {
        var cur = audioMiniState.queue[audioMiniState.index];
        var a = audioMiniState.audioEl;
        if (!cur || !a) {
            return;
        }
        if (document.body) {
            document.body.classList.add('bfx-has-miniplayer');
        }
        var bar = document.getElementById('bfx-audio-miniplayer');
        var artUrl = getItemPosterUrl(cur, 240)
            || ((cur.AlbumId && cur.AlbumPrimaryImageTag) ? buildItemImageUrl(cur.AlbumId, 'Primary', 240, cur.AlbumPrimaryImageTag) : '');
        var artistOrAlbum = [
            Array.isArray(cur.Artists) && cur.Artists.length ? cur.Artists.join(', ') : (cur.AlbumArtist || ''),
            cur.Album || (cur.Type === 'AudioBook' ? 'Audiobook' : '')
        ].filter(Boolean).join(' · ') || (cur.Type === 'AudioBook' ? 'Audiobook' : 'Audio');

        if (!bar) {
            bar = document.createElement('aside');
            bar.id = 'bfx-audio-miniplayer';
            bar.className = 'bfx-miniplayer';
            bar.setAttribute('aria-label', 'Audio Mini Player');
            bar.innerHTML = ''
                + '<div id="bfx-audio-drawer" class="bfx-mp-drawer" hidden>'
                + '  <div class="bfx-mp-drawer-tabs" role="tablist">'
                + '    <button type="button" class="bfx-mp-dtab active" data-mp-tab="queue">' + icon('listMusic') + '<span>Queue</span></button>'
                + '    <button type="button" class="bfx-mp-dtab" data-mp-tab="lyrics">' + icon('music') + '<span>Lyrics</span></button>'
                + '    <button type="button" class="bfx-mp-dtab" data-mp-tab="chapters">' + icon('bookmark') + '<span>Chapters</span></button>'
                + '  </div>'
                + '  <div id="bfx-mp-drawer-body" class="bfx-mp-drawer-body"></div>'
                + '</div>'
                + '<div class="bfx-mp-progress-wrap">'
                + '  <input type="range" class="bfx-mp-scrub" id="bfx-mp-scrub" min="0" max="1000" value="0" aria-label="Seek audio" />'
                + '</div>'
                + '<div class="bfx-mp-inner">'
                + '  <div class="bfx-mp-meta">'
                + '    <div class="bfx-mp-art" id="bfx-mp-art"></div>'
                + '    <div class="bfx-mp-copy">'
                + '      <div class="bfx-mp-title" id="bfx-mp-title"></div>'
                + '      <div class="bfx-mp-sub" id="bfx-mp-sub"></div>'
                + '    </div>'
                + '  </div>'
                + '  <div class="bfx-mp-controls">'
                + '    <button type="button" class="bfx-mp-btn bfx-mp-btn-sm" id="bfx-mp-shuffle" title="Shuffle" aria-label="Shuffle queue">' + icon('shuffle') + '</button>'
                + '    <button type="button" class="bfx-mp-btn" id="bfx-mp-prev" title="Back 15s / Previous" aria-label="Previous or back 15 seconds">' + icon('chevronLeft') + '</button>'
                + '    <button type="button" class="bfx-mp-btn is-play" id="bfx-mp-toggle" title="Play / Pause" aria-label="Play or pause"></button>'
                + '    <button type="button" class="bfx-mp-btn" id="bfx-mp-next" title="Forward 30s / Next" aria-label="Next or forward 30 seconds">' + icon('chevronRight') + '</button>'
                + '    <button type="button" class="bfx-mp-btn bfx-mp-btn-sm" id="bfx-mp-repeat" title="Repeat: Off" aria-label="Cycle repeat mode">' + icon('repeat') + '</button>'
                + '  </div>'
                + '  <div class="bfx-mp-right">'
                + '    <span class="bfx-mp-time" id="bfx-mp-time">0:00</span>'
                + '    <button type="button" class="bfx-mp-pill" id="bfx-mp-speed" title="Playback speed" aria-label="Playback speed">1x</button>'
                + '    <button type="button" class="bfx-mp-pill" id="bfx-mp-xfade" title="Crossfade (3s between music tracks)" aria-label="Toggle crossfade">XF</button>'
                + '    <button type="button" class="bfx-mp-btn bfx-mp-btn-sm" id="bfx-mp-drawer-btn" title="Queue, Lyrics &amp; Chapters" aria-label="Open Queue, Lyrics and Chapters">' + icon('listMusic') + '</button>'
                + '    <button type="button" class="bfx-mp-btn is-close" id="bfx-mp-close" title="Close player" aria-label="Close mini player">' + icon('close') + '</button>'
                + '  </div>'
                + '</div>';
            document.body.appendChild(bar);

            Array.prototype.forEach.call(bar.querySelectorAll('[data-mp-tab]'), function (tBtn) {
                tBtn.addEventListener('click', function () {
                    audioMiniState.drawerTab = tBtn.getAttribute('data-mp-tab') || 'queue';
                    audioMiniState.drawerOpen = true;
                    renderAudioDrawerContent();
                });
            });
            bar.querySelector('#bfx-mp-shuffle').addEventListener('click', function () {
                audioMiniState.shuffle = !audioMiniState.shuffle;
                shuffleAudioQueueKeepCurrent();
                renderAudioMiniPlayerBar();
            });
            bar.querySelector('#bfx-mp-repeat').addEventListener('click', function () {
                audioMiniState.repeat = audioMiniState.repeat === 'off' ? 'all' : (audioMiniState.repeat === 'all' ? 'one' : 'off');
                renderAudioMiniPlayerBar();
            });
            bar.querySelector('#bfx-mp-speed').addEventListener('click', function () {
                var idx = AUDIO_SPEED_STEPS.indexOf(audioMiniState.playbackRate);
                audioMiniState.playbackRate = AUDIO_SPEED_STEPS[(idx + 1) % AUDIO_SPEED_STEPS.length];
                if (audioMiniState.audioEl) {
                    try { audioMiniState.audioEl.playbackRate = audioMiniState.playbackRate; } catch (eRate) {}
                }
                renderAudioMiniPlayerBar();
            });
            bar.querySelector('#bfx-mp-xfade').addEventListener('click', function () {
                audioMiniState.crossfadeSec = audioMiniState.crossfadeSec > 0 ? 0 : 3;
                if (audioMiniState.audioEl && !audioMiniState.crossfadeSec) {
                    try { audioMiniState.audioEl.volume = 1; } catch (eVol) {}
                }
                renderAudioMiniPlayerBar();
                showToast(audioMiniState.crossfadeSec ? 'Crossfade enabled (3s for music).' : 'Crossfade turned off.', 'info', 2000);
            });
            bar.querySelector('#bfx-mp-drawer-btn').addEventListener('click', function () {
                var liveCur = audioMiniState.queue[audioMiniState.index];
                audioMiniState.drawerOpen = !audioMiniState.drawerOpen;
                if (audioMiniState.drawerOpen && liveCur && liveCur.Type === 'AudioBook' && audioMiniState.drawerTab === 'lyrics') {
                    audioMiniState.drawerTab = 'chapters';
                }
                renderAudioMiniPlayerBar();
                if (!audioMiniState.drawerOpen) { renderAudioDrawerContent(); }
            });
            bar.querySelector('#bfx-mp-toggle').addEventListener('click', function () {
                var eng = audioMiniState.audioEl;
                if (!eng) { return; }
                if (eng.paused) {
                    try { eng.play(); } catch (eP) {}
                } else {
                    eng.pause();
                }
            });
            bar.querySelector('#bfx-mp-prev').addEventListener('click', function () {
                var eng = audioMiniState.audioEl;
                if (!eng) { return; }
                if ((eng.currentTime || 0) > 12 || audioMiniState.index === 0) {
                    eng.currentTime = Math.max(0, (eng.currentTime || 0) - 15);
                } else {
                    startAudioQueueTrack(audioMiniState.index - 1);
                }
            });
            bar.querySelector('#bfx-mp-next').addEventListener('click', function () {
                var eng = audioMiniState.audioEl;
                if (!eng) { return; }
                if (audioMiniState.index + 1 < audioMiniState.queue.length) {
                    startAudioQueueTrack(audioMiniState.index + 1);
                } else if (audioMiniState.repeat === 'all' && audioMiniState.queue.length > 1) {
                    startAudioQueueTrack(0);
                } else {
                    var activeTrack = audioMiniState.queue[audioMiniState.index];
                    var dur = (isFinite(eng.duration) && eng.duration > 0)
                        ? eng.duration
                        : ((Number(activeTrack && activeTrack.RunTimeTicks) || 0) / 10000000);
                    eng.currentTime = dur > 0 ? Math.min(dur, (eng.currentTime || 0) + 30) : ((eng.currentTime || 0) + 30);
                }
            });
            bar.querySelector('#bfx-mp-close').addEventListener('click', function () {
                stopStreamFlixAudioMiniPlayer();
            });
            bar.querySelector('#bfx-mp-scrub').addEventListener('input', function (ev) {
                var eng = audioMiniState.audioEl;
                var activeTrack = audioMiniState.queue[audioMiniState.index];
                if (!eng || !activeTrack) { return; }
                var dur = (isFinite(eng.duration) && eng.duration > 0)
                    ? eng.duration
                    : ((Number(activeTrack.RunTimeTicks) || 0) / 10000000);
                if (dur > 0) {
                    eng.currentTime = (Number(ev.target.value) / 1000) * dur;
                }
            });
        }

        var artEl = bar.querySelector('#bfx-mp-art');
        if (artEl) {
            var artKey = String(cur.Id || '') + '|' + String(artUrl || '');
            if (artEl.getAttribute('data-art-key') !== artKey) {
                artEl.setAttribute('data-art-key', artKey);
                var fallbackIcon = icon(cur.Type === 'AudioBook' ? 'headphones' : 'music');
                if (artUrl) {
                    artEl.innerHTML = '<img src="' + escapeHtml(artUrl) + '" alt="" />';
                    var artImg = artEl.querySelector('img');
                    if (artImg) {
                        artImg.addEventListener('error', function () {
                            if (artImg.parentNode === artEl) {
                                artEl.innerHTML = fallbackIcon;
                            }
                        }, { once: true });
                    }
                } else {
                    artEl.innerHTML = fallbackIcon;
                }
            }
        }
        var titleEl = bar.querySelector('#bfx-mp-title');
        if (titleEl) { titleEl.textContent = cur.Name || 'Untitled Track'; }
        var subEl = bar.querySelector('#bfx-mp-sub');
        if (subEl) { subEl.textContent = artistOrAlbum; }
        var toggleEl = bar.querySelector('#bfx-mp-toggle');
        if (toggleEl) { toggleEl.innerHTML = icon(a.paused ? 'play' : 'pause'); }
        var shufEl = bar.querySelector('#bfx-mp-shuffle');
        if (shufEl) { shufEl.classList.toggle('is-active', Boolean(audioMiniState.shuffle)); }
        var repEl = bar.querySelector('#bfx-mp-repeat');
        if (repEl) {
            repEl.classList.toggle('is-active', audioMiniState.repeat !== 'off');
            repEl.setAttribute('data-repeat', audioMiniState.repeat);
            repEl.title = audioMiniState.repeat === 'one' ? 'Repeat: One' : (audioMiniState.repeat === 'all' ? 'Repeat: All' : 'Repeat: Off');
        }
        var spdEl = bar.querySelector('#bfx-mp-speed');
        if (spdEl) {
            spdEl.textContent = audioMiniState.playbackRate + 'x';
            spdEl.classList.toggle('is-active', audioMiniState.playbackRate !== 1);
        }
        var xfEl = bar.querySelector('#bfx-mp-xfade');
        if (xfEl) {
            var isAb = cur.Type === 'AudioBook';
            xfEl.style.display = isAb ? 'none' : '';
            xfEl.classList.toggle('is-active', audioMiniState.crossfadeSec > 0 && !isAb);
        }
        var drwBtn = bar.querySelector('#bfx-mp-drawer-btn');
        if (drwBtn) { drwBtn.classList.toggle('is-active', Boolean(audioMiniState.drawerOpen)); }
        if (audioMiniState.drawerOpen) { renderAudioDrawerContent(); }
    }

    // isAutoAdvance: natural track end, the only case where an in-progress crossfade fade-in should continue.
    function startAudioQueueTrack(idx, isAutoAdvance) {
        if (idx < 0 || idx >= audioMiniState.queue.length) {
            stopStreamFlixAudioMiniPlayer();
            return;
        }
        audioMiniState.index = idx;
        var track = audioMiniState.queue[idx];
        var a = audioMiniState.audioEl;
        if (!a) {
            a = document.createElement('audio');
            a.id = 'bfx-audio-engine';
            a.preload = 'auto';
            a.style.display = 'none';
            document.body.appendChild(a);
            audioMiniState.audioEl = a;

            a.addEventListener('play', function () {
                renderAudioMiniPlayerBar();
                var cur = audioMiniState.queue[audioMiniState.index];
                reportMiniPlayerProgress('start', cur, a.currentTime || 0, false);
            });
            a.addEventListener('pause', function () {
                renderAudioMiniPlayerBar();
                var cur = audioMiniState.queue[audioMiniState.index];
                reportMiniPlayerProgress('progress', cur, a.currentTime || 0, true);
            });
            a.addEventListener('timeupdate', function () {
                var cur = audioMiniState.queue[audioMiniState.index];
                if (!cur) { return; }
                var dur = (isFinite(a.duration) && a.duration > 0)
                    ? a.duration
                    : ((Number(cur.RunTimeTicks) || 0) / 10000000);
                var pos = Number(a.currentTime) || 0;
                var scrubEl = document.getElementById('bfx-mp-scrub');
                if (scrubEl && dur > 0) {
                    scrubEl.value = String(Math.min(1000, Math.max(0, Math.round((pos / dur) * 1000))));
                }
                var timeEl = document.getElementById('bfx-mp-time');
                if (timeEl) {
                    timeEl.textContent = formatShortClockSec(pos) + (dur > 0 ? (' / ' + formatShortClockSec(dur)) : '');
                }
                updateMiniPlayerLiveLyrics(pos);
                // Smooth crossfade volume ramp in the final N seconds of music tracks (never audiobooks)
                var xf = audioMiniState.crossfadeSec || 0;
                if (xf > 0 && cur.Type !== 'AudioBook' && dur > xf * 2.5) {
                    var remaining = dur - pos;
                    if (remaining <= xf && remaining >= 0 && (audioMiniState.index + 1 < audioMiniState.queue.length || audioMiniState.repeat !== 'off')) {
                        audioMiniState.crossfadeFading = true;
                        try { a.volume = Math.max(0.08, Math.min(1, remaining / xf)); } catch (eXfOut) {}
                    } else if (pos < xf && audioMiniState.crossfadeFading) {
                        try { a.volume = Math.max(0.15, Math.min(1, pos / xf)); } catch (eXfIn) {}
                    } else if (a.volume < 0.99) {
                        audioMiniState.crossfadeFading = false;
                        try { a.volume = 1; } catch (eXfNorm) {}
                    }
                } else if (audioMiniState.crossfadeFading || a.volume < 0.99) {
                    // Crossfade does not apply (disabled, audiobook, short or unknown duration): never leave volume ducked.
                    audioMiniState.crossfadeFading = false;
                    try { a.volume = 1; } catch (eXfReset) {}
                }
                var now = Date.now();
                if (now - audioMiniState.lastReportMs > 10000) {
                    audioMiniState.lastReportMs = now;
                    reportMiniPlayerProgress('progress', cur, pos, a.paused);
                }
            });
            a.addEventListener('ended', function () {
                if (audioMiniState.repeat === 'one') {
                    a.currentTime = 0;
                    try { a.play(); } catch (eRep1) {}
                    return;
                }
                if (audioMiniState.index + 1 < audioMiniState.queue.length) {
                    startAudioQueueTrack(audioMiniState.index + 1, true);
                } else if (audioMiniState.repeat === 'all' && audioMiniState.queue.length > 0) {
                    startAudioQueueTrack(0, true);
                } else {
                    stopStreamFlixAudioMiniPlayer();
                }
            });
            a.addEventListener('error', function () {
                var cur = audioMiniState.queue[audioMiniState.index];
                if (cur && !a.__bfxFallbackTried) {
                    a.__bfxFallbackTried = true;
                    var auth = getJellyfinAuthContext();
                    // Static stream needs only playback rights (unlike /Download, which requires download permission).
                    a.src = apiBase() + '/Audio/' + encodeURIComponent(cur.Id) + '/stream?static=true' + ((auth && auth.token) ? ('&ApiKey=' + encodeURIComponent(auth.token)) : '');
                    try {
                        var fbPlay = a.play();
                        if (fbPlay && typeof fbPlay.catch === 'function') { fbPlay.catch(function () {}); }
                    } catch (eFb) {}
                }
            });
        }

        if (a.__bfxOnMeta) {
            try { a.removeEventListener('loadedmetadata', a.__bfxOnMeta); } catch (eOldMeta) {}
            a.__bfxOnMeta = null;
        }
        a.__bfxFallbackTried = false;
        audioMiniState.activeLyricIdx = -1;
        a.src = buildAudioStreamUrl(track);
        try {
            a.playbackRate = audioMiniState.playbackRate || 1;
            if (!isAutoAdvance || !audioMiniState.crossfadeFading || track.Type === 'AudioBook') {
                audioMiniState.crossfadeFading = false;
                a.volume = 1;
            }
        } catch (eInitRate) {}
        var resumeSec = (track.UserData && Number(track.UserData.PlaybackPositionTicks) > 0)
            ? (Number(track.UserData.PlaybackPositionTicks) / 10000000)
            : 0;
        if (resumeSec > 5) {
            var onMeta = function () {
                a.removeEventListener('loadedmetadata', onMeta);
                if (a.__bfxOnMeta === onMeta) {
                    a.__bfxOnMeta = null;
                }
                try { a.currentTime = resumeSec; } catch (eSeek) {}
            };
            a.__bfxOnMeta = onMeta;
            a.addEventListener('loadedmetadata', onMeta);
        }
        renderAudioMiniPlayerBar();
        var playPromise = a.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(function () {});
        }
    }

    function playStreamFlixAudioQueue(items, startIdx, opts) {
        var list = Array.isArray(items) ? items.filter(function (it) { return it && it.Id && !isPlaybackBlockedByWatchPartyGuestScope(it.Id); }) : [];
        if (!list.length) {
            return;
        }
        if (typeof stopHeroVideoPreview === 'function') {
            stopHeroVideoPreview(false);
        }
        var auth = getJellyfinAuthContext();
        audioMiniState.ownerUserId = (auth && auth.userId) ? normalizeGuid(auth.userId) : '';
        audioMiniState.ownerProfileId = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
        audioMiniState.requestSeq = (audioMiniState.requestSeq + 1) % 1000000;
        audioMiniState.origQueue = list.slice();
        audioMiniState.queue = list.slice();
        audioMiniState.index = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));
        if (opts && typeof opts.shuffle === 'boolean') {
            audioMiniState.shuffle = opts.shuffle;
        }
        if (audioMiniState.shuffle && audioMiniState.queue.length > 1) {
            shuffleAudioQueueKeepCurrent();
        }
        startAudioQueueTrack(audioMiniState.index);
    }

    function enqueueStreamFlixAudioItem(item) {
        if (!item || !item.Id || isPlaybackBlockedByWatchPartyGuestScope(item.Id)) {
            return;
        }
        if (!audioMiniState.queue.length || !audioMiniState.audioEl) {
            playStreamFlixAudioItem(item);
            return;
        }
        audioMiniState.queue.push(item);
        audioMiniState.origQueue.push(item);
        if (audioMiniState.drawerOpen) {
            renderAudioDrawerContent();
        }
        showToast('Added “' + (item.Name || 'Track') + '” to queue.', 'success', 2000);
    }

    function playStreamFlixAudioItem(item) {
        if (!item || !item.Id || isPlaybackBlockedByWatchPartyGuestScope(item.Id)) {
            return;
        }
        if (typeof stopHeroVideoPreview === 'function') {
            stopHeroVideoPreview(false);
        }
        var auth = getJellyfinAuthContext();
        audioMiniState.ownerUserId = (auth && auth.userId) ? normalizeGuid(auth.userId) : '';
        audioMiniState.ownerProfileId = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
        audioMiniState.requestSeq = (audioMiniState.requestSeq + 1) % 1000000;
        var reqSeq = audioMiniState.requestSeq;
        if (item.Type === 'MusicAlbum') {
            var uid = auth && auth.userId ? encodeURIComponent(auth.userId) : '';
            fetchUserItems(uid, 'ParentId=' + encodeURIComponent(item.Id) + '&Recursive=true&IncludeItemTypes=Audio&SortBy=ParentIndexNumber,IndexNumber,SortName&SortOrder=Ascending&Limit=100')
                .then(function (res) {
                    if (audioMiniState.requestSeq !== reqSeq) {
                        return;
                    }
                    var tracks = (res && Array.isArray(res.Items)) ? res.Items : [];
                    if (tracks.length > 0) {
                        audioMiniState.origQueue = tracks.slice();
                        audioMiniState.queue = tracks.slice();
                        if (audioMiniState.shuffle && audioMiniState.queue.length > 1) {
                            audioMiniState.index = 0;
                            shuffleAudioQueueKeepCurrent();
                        }
                        startAudioQueueTrack(0);
                    }
                })
                .catch(function () {});
            return;
        }
        audioMiniState.origQueue = [item];
        audioMiniState.queue = [item];
        startAudioQueueTrack(0);
    }
