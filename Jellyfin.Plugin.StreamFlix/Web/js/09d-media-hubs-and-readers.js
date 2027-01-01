/* StreamFlix Client (09d) — Built-in Book/Comic Reader, Music & Audiobooks Hub, Photos Gallery & Custom Playlists */

    // Per-loader request sequence: bumped on every new fetch and on profile reset so stale responses are dropped.
    var mediaHubReqSeq = { music: 0, photos: 0, playlists: 0 };
    var mediaHubPlaylistsPromise = null;

    function isMediaHubUserCurrent(userId) {
        var auth = getJellyfinAuthContext();
        return Boolean(auth.userId) && normalizeGuid(auth.userId) === normalizeGuid(userId) && !isMediaHubRestrictedSession();
    }

    function resetMediaHubState() {
        mediaHubReqSeq.music++;
        mediaHubReqSeq.photos++;
        mediaHubReqSeq.playlists++;
        mediaHubPlaylistsPromise = null;
        if (typeof state.activeBookReaderClose === 'function') {
            try { state.activeBookReaderClose(); } catch (eBr) {}
            state.activeBookReaderClose = null;
        }
        if (typeof state.activeLightboxClose === 'function') {
            try { state.activeLightboxClose(); } catch (eLb) {}
            state.activeLightboxClose = null;
        }
        if (state.mediaHub) {
            state.mediaHub.musicFilter = '';
            state.mediaHub.musicParentId = '';
            state.mediaHub.musicLoadedFor = '';
            state.mediaHub.musicLoadingFor = '';
            state.mediaHub.musicLoading = false;
            state.mediaHub.albums = [];
            state.mediaHub.artists = [];
            state.mediaHub.songs = [];
            state.mediaHub.audiobooks = [];
            state.mediaHub.photosParentId = '';
            state.mediaHub.photosTrail = [];
            state.mediaHub.photosFilter = 'all';
            state.mediaHub.photosLoadedFor = '';
            state.mediaHub.photosLoadingFor = '';
            state.mediaHub.photosLoading = false;
            state.mediaHub.photosItems = [];
            state.mediaHub.playlistsLoadedFor = '';
            state.mediaHub.playlistsLoadingFor = '';
            state.mediaHub.playlistsLoading = false;
            state.mediaHub.playlists = [];
        }
    }

    function isMediaHubRestrictedSession() {
        return Boolean(
            (typeof isKidsProfileActive === 'function' && isKidsProfileActive())
            || (typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope())
            || (state.config && state.config.isGuestPass && state.config.guestPassWatchPartyRoomId)
        );
    }

    function canManagePlaylists() {
        if (!state.activeProfile || isMediaHubRestrictedSession()) {
            return false;
        }
        if ((typeof isGuestPassSession === 'function' && isGuestPassSession()) || (state.config && state.config.isGuestPass)) {
            return false;
        }
        var auth = getJellyfinAuthContext();
        return Boolean(auth && auth.userId && auth.token);
    }

    function getHubViewsByCollectionTypes(types) {
        var views = (state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : [];
        return views.filter(function (v) {
            if (!v || !v.Id) { return false; }
            var ct = String(v.CollectionType || '').toLowerCase();
            return types.indexOf(ct) !== -1;
        });
    }

    function buildNativeLibraryHash(view) {
        if (!view || !view.Id) { return ''; }
        var srv = view.ServerId || (state.config && state.config.serverId) || '';
        return '#/list.html?topParentId=' + encodeURIComponent(view.Id) + (srv ? ('&serverId=' + encodeURIComponent(srv)) : '');
    }

    function createAbortController() {
        if (typeof AbortController !== 'function') { return null; }
        try { return new AbortController(); } catch (eAc) { return null; }
    }

    function abortController(ctrl) {
        if (ctrl) {
            try { ctrl.abort(); } catch (eAb) {}
        }
    }

    // Binary fetch for same-origin relative paths. Resolves '' (and revokes the Blob URL) when opts.isStale() reports the consumer is gone.
    function fetchAuthenticatedBlobUrl(relativePath, blobTracker, opts) {
        var o = opts || {};
        var fetchFn = nativeFetch || window.fetch;
        if (!fetchFn) {
            return Promise.reject(new Error('Fetch unavailable'));
        }
        var headers = buildJellyfinAuthHeaders({ 'Accept': '*/*' });
        if (relativePath.indexOf('/StreamFlix/') === 0 && state.googleUser && state.googleUser.token) {
            headers['X-StreamFlix-Session'] = state.googleUser.token;
        }
        var init = { method: 'GET', headers: headers, credentials: 'same-origin' };
        if (o.signal) { init.signal = o.signal; }
        return fetchFn(apiBase() + relativePath, init).then(function (resp) {
            if (!resp || !resp.ok) {
                throw new Error('HTTP ' + (resp ? resp.status : 0));
            }
            var rawCt = String((resp.headers && resp.headers.get && resp.headers.get('content-type')) || '').split(';')[0].trim().toLowerCase();
            var isSafeMedia = rawCt === 'application/pdf'
                || (rawCt.indexOf('image/') === 0 && rawCt !== 'image/svg+xml');
            if (!isSafeMedia) {
                throw new Error('Unexpected media content type');
            }
            return resp.blob().then(function (rawBlob) {
                return new Blob([rawBlob], { type: rawCt });
            });
        }).then(function (blob) {
            var objUrl = URL.createObjectURL(blob);
            if (typeof o.isStale === 'function' && o.isStale()) {
                try { URL.revokeObjectURL(objUrl); } catch (eStale) {}
                return '';
            }
            if (Array.isArray(blobTracker)) {
                blobTracker.push(objUrl);
            }
            return objUrl;
        });
    }

    function revokeTrackedBlobUrls(blobTracker) {
        if (!Array.isArray(blobTracker)) { return; }
        while (blobTracker.length > 0) {
            var u = blobTracker.pop();
            if (u) {
                try { URL.revokeObjectURL(u); } catch (eRev) {}
            }
        }
    }

    /* ======================================================================
       1. BUILT-IN EPUB, PDF & CBZ/CBR BOOK & COMIC READER (#bfx-book-reader)
       ====================================================================== */
    function getBookReaderPrefsKey() {
        if (typeof getServerProfileStorageKey === 'function') {
            return getServerProfileStorageKey(BOOK_READER_PREF_PREFIX);
        }
        var pid = (state.activeProfile && state.activeProfile.id) || 'default';
        return BOOK_READER_PREF_PREFIX + String(pid);
    }

    function loadBookReaderPrefs() {
        var saved = loadJson(getBookReaderPrefsKey(), null);
        var p = (saved && typeof saved === 'object') ? saved : {};
        var legacySizeMap = { sm: 15, md: 18, lg: 21, xl: 25 };
        var parsedSize = parseInt(p.fontSizePx, 10);
        if (isNaN(parsedSize)) {
            parsedSize = legacySizeMap[p.fontSize] || 18;
        }
        parsedSize = Math.max(14, Math.min(28, parsedSize));
        return {
            theme: (p.theme === 'sepia' || p.theme === 'paper' || p.theme === 'midnight') ? p.theme : 'dark',
            readMode: p.readMode === 'scroll' ? 'scroll' : 'paged',
            pageSpread: p.pageSpread === 'single' ? 'single' : 'spread',
            fontFamily: (p.fontFamily === 'sans' || p.fontFamily === 'mono') ? p.fontFamily : 'serif',
            fontSizePx: parsedSize,
            lineHeight: (p.lineHeight === 'compact' || p.lineHeight === 'airy') ? p.lineHeight : 'balanced',
            textAlign: p.textAlign === 'justify' ? 'justify' : 'left',
            comicMode: (p.comicMode === 'spread' || p.comicMode === 'vertical') ? p.comicMode : 'single',
            comicFit: p.comicFit === 'width' ? 'width' : 'height',
            positions: (p.positions && typeof p.positions === 'object') ? p.positions : {},
            bookmarks: (p.bookmarks && typeof p.bookmarks === 'object') ? p.bookmarks : {}
        };
    }

    function saveBookReaderPrefs(prefs) {
        if (!prefs) { return; }
        var posKeys = Object.keys(prefs.positions || {});
        if (posKeys.length > 80) {
            posKeys.sort(function (a, b) {
                return ((prefs.positions[b] && prefs.positions[b].ts) || 0) - ((prefs.positions[a] && prefs.positions[a].ts) || 0);
            });
            var trimmed = {};
            for (var i = 0; i < 60; i++) {
                trimmed[posKeys[i]] = prefs.positions[posKeys[i]];
            }
            prefs.positions = trimmed;
        }
        saveJson(getBookReaderPrefsKey(), prefs);
    }

    function openStreamFlixBookReader(bookItem, fallbackId, nativeFallbackFn) {
        var itemId = (bookItem && bookItem.Id) || fallbackId;
        if (!itemId) { return; }
        if (isMediaHubRestrictedSession() || (typeof isGuestPassSession === 'function' && isGuestPassSession()) || (state.config && state.config.isGuestPass)) {
            showToast('Book reading is restricted for this profile.', 'error');
            return;
        }

        if (typeof state.activeBookReaderClose === 'function') {
            try { state.activeBookReaderClose(); } catch (ePrevBr) {}
        }
        var existing = document.getElementById('bfx-book-reader');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }

        var prefs = loadBookReaderPrefs();
        var normId = normalizeGuid(itemId);
        var savedPos = (prefs.positions && prefs.positions[normId]) || {};
        var profId = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
        var profQs = profId ? ('?profileId=' + encodeURIComponent(profId)) : '';
        var bookTitle = (bookItem && bookItem.Name) || 'Book';
        var closed = false;
        var sessionBlobs = [];
        var chapterBlobs = [];
        var pageBlobCache = Object.create(null);
        var pageInFlight = Object.create(null);
        var chapterCache = Object.create(null);
        var chapterCacheOrder = [];
        var readerAbort = createAbortController();
        var chapterAbort = null;
        var chapterReqSeq = 0;
        var isReaderClosed = function () { return closed; };
        var manifest = null;
        var curIndex = Math.max(0, Number(savedPos.index) || 0);
        var curPage = 0;
        var totalPages = 1;
        var activeCols = 1;
        var activeStride = 0;
        var isCoverChapter = false;
        var activeChapterTitle = '';
        var tocOpen = false;
        var tocTab = 'chapters';
        var appearanceOpen = false;
        var focusMode = false;
        var touchStartX = null;
        var touchStartY = null;
        var wheelCooldownAt = 0;
        var resizeTimer = null;
        var relayoutRaf = null;
        var lastServerSyncAt = 0;
        var lastServerSyncPct = -1;

        document.body.classList.add('streamflix-modal-open');
        var overlay = document.createElement('div');
        overlay.id = 'bfx-book-reader';
        overlay.className = 'bfx-br-overlay bfx-br-theme-' + prefs.theme;
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', bookTitle);
        overlay.innerHTML = ''
            + '<header class="bfx-br-topbar">'
            + '  <div class="bfx-br-top-left">'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-br-close" title="Close reader" aria-label="Close reader">' + icon('chevronLeft') + '<span>Back</span></button>'
            + '    <button type="button" class="bfx-br-icon-btn is-square" id="bfx-br-toc-btn" title="Contents &amp; Bookmarks (T)" aria-label="Contents and Bookmarks" style="display:none;">' + icon('menu') + '</button>'
            + '    <div class="bfx-br-head-copy">'
            + '      <div class="bfx-br-title" id="bfx-br-title">' + escapeHtml(bookTitle) + '</div>'
            + '      <div class="bfx-br-progress-lbl" id="bfx-br-progress-lbl">Opening book…</div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-br-top-right">'
            + '    <button type="button" class="bfx-br-icon-btn is-square" id="bfx-br-bm-btn" title="Bookmark page (B)" aria-label="Bookmark page" style="display:none;">' + icon('bookmark') + '</button>'
            + '    <button type="button" class="bfx-br-icon-btn is-square" id="bfx-br-focus-btn" title="Distraction-free mode (F)" aria-label="Toggle focus mode" style="display:none;">' + icon('maximize') + '</button>'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-br-style-btn" title="Appearance &amp; layout" aria-label="Appearance and layout" style="display:none;">' + icon('sliders') + '<span>Aa</span></button>'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-br-native-btn" title="Open in Jellyfin Reader" aria-label="Open in Jellyfin Reader">' + icon('externalLink') + '<span>Native</span></button>'
            + '  </div>'
            + '</header>'
            + '<div class="bfx-br-appearance-pop" id="bfx-br-appearance-pop" hidden></div>'
            + '<button type="button" class="bfx-br-focus-exit" id="bfx-br-focus-exit" aria-label="Exit focus mode">' + icon('close') + '<span>Exit Focus</span></button>'
            + '<div class="bfx-br-workspace">'
            + '  <div class="bfx-br-toc-backdrop" id="bfx-br-toc-backdrop" hidden></div>'
            + '  <aside class="bfx-br-toc" id="bfx-br-toc" hidden></aside>'
            + '  <main class="bfx-br-stage" id="bfx-br-stage">'
            + '    <div class="bfx-br-loading"><div class="streamflix-spinner-ring"></div><span>Opening book…</span></div>'
            + '  </main>'
            + '</div>'
            + '<footer class="bfx-br-footer" id="bfx-br-footer" hidden></footer>';
        document.body.appendChild(overlay);

        var stageEl = overlay.querySelector('#bfx-br-stage');
        var footerEl = overlay.querySelector('#bfx-br-footer');
        var tocEl = overlay.querySelector('#bfx-br-toc');
        var tocBackdropEl = overlay.querySelector('#bfx-br-toc-backdrop');
        var popEl = overlay.querySelector('#bfx-br-appearance-pop');
        var progLbl = overlay.querySelector('#bfx-br-progress-lbl');
        var titleEl = overlay.querySelector('#bfx-br-title');
        var tocBtn = overlay.querySelector('#bfx-br-toc-btn');
        var bmBtn = overlay.querySelector('#bfx-br-bm-btn');
        var focusBtn = overlay.querySelector('#bfx-br-focus-btn');
        var focusExitBtn = overlay.querySelector('#bfx-br-focus-exit');
        var styleBtn = overlay.querySelector('#bfx-br-style-btn');

        function applyOverlayClasses() {
            overlay.className = 'bfx-br-overlay bfx-br-theme-' + prefs.theme + (focusMode ? ' is-focus-mode' : '');
        }

        function setTocOpen(open) {
            tocOpen = Boolean(open);
            tocEl.hidden = !tocOpen;
            if (tocBackdropEl) { tocBackdropEl.hidden = !tocOpen; }
            tocBtn.classList.toggle('is-active', tocOpen);
            if (tocOpen) {
                setAppearanceOpen(false);
                renderTocPanel();
            }
        }

        function setAppearanceOpen(open) {
            appearanceOpen = Boolean(open);
            popEl.hidden = !appearanceOpen;
            styleBtn.classList.toggle('is-active', appearanceOpen);
            if (appearanceOpen) {
                if (tocOpen) { setTocOpen(false); }
                renderAppearancePopover();
            }
        }

        function toggleFocusMode(next) {
            focusMode = typeof next === 'boolean' ? next : !focusMode;
            if (focusMode) {
                setAppearanceOpen(false);
                setTocOpen(false);
            }
            applyOverlayClasses();
            focusBtn.classList.toggle('is-active', focusMode);
            if (manifest && manifest.format === 'epub' && prefs.readMode === 'paged') {
                scheduleRelayout({ ratio: getCurrentPageRatio() });
            }
        }

        function getCurrentPageRatio() {
            if (prefs.readMode === 'scroll') {
                var sc = stageEl.querySelector('.bfx-br-scroll-sheet');
                if (!sc) { return 0; }
                var maxScroll = Math.max(1, sc.scrollHeight - sc.clientHeight);
                return Math.max(0, Math.min(1, sc.scrollTop / maxScroll));
            }
            if (totalPages <= 1) { return 0; }
            return Math.max(0, Math.min(1, curPage / (totalPages - 1)));
        }

        function computeWeightedBookPct(chIdx, pageFrac) {
            if (!manifest || !Array.isArray(manifest.chapters) || !manifest.chapters.length) {
                return 0;
            }
            var chapters = manifest.chapters;
            var totalBytes = 0;
            var beforeBytes = 0;
            var curBytes = 0;
            for (var i = 0; i < chapters.length; i++) {
                var w = Math.max(512, Number(chapters[i].sizeBytes) || 4096);
                totalBytes += w;
                if (i < chIdx) {
                    beforeBytes += w;
                } else if (i === chIdx) {
                    curBytes = w;
                }
            }
            if (totalBytes <= 0) {
                return Math.round(((chIdx + 1) / chapters.length) * 100);
            }
            var frac = Math.max(0, Math.min(1, pageFrac));
            return Math.max(1, Math.min(100, Math.round(((beforeBytes + curBytes * frac) / totalBytes) * 100)));
        }

        function getBookBookmarks() {
            if (!prefs.bookmarks || !Array.isArray(prefs.bookmarks[normId])) {
                return [];
            }
            return prefs.bookmarks[normId];
        }

        function findCurrentPageBookmark() {
            var list = getBookBookmarks();
            var ratio = getCurrentPageRatio();
            var tol = totalPages > 1 ? (0.55 / Math.max(1, totalPages - 1)) : 0.25;
            for (var i = 0; i < list.length; i++) {
                var b = list[i];
                if (b && b.chapterIndex === curIndex && Math.abs((Number(b.pageRatio) || 0) - ratio) <= tol) {
                    return b;
                }
            }
            return null;
        }

        function syncBookmarkButtonState() {
            if (!bmBtn || !manifest || manifest.format !== 'epub') { return; }
            var activeBm = findCurrentPageBookmark();
            bmBtn.classList.toggle('is-bookmarked', Boolean(activeBm));
            bmBtn.setAttribute('aria-pressed', activeBm ? 'true' : 'false');
        }

        function extractCurrentPageSnippet() {
            var bodyEl = stageEl.querySelector('.bfx-br-epub-body');
            if (!bodyEl) { return activeChapterTitle || bookTitle; }
            var txt = String(bodyEl.textContent || '').replace(/\s+/g, ' ').trim();
            if (!txt) { return activeChapterTitle || bookTitle; }
            var ratio = getCurrentPageRatio();
            var start = Math.floor(ratio * Math.max(0, txt.length - 120));
            if (start > 0) {
                var sp = txt.indexOf(' ', start);
                if (sp > start && sp - start < 24) { start = sp + 1; }
            }
            var snip = txt.slice(start, start + 96).trim();
            return snip.length >= 90 ? (snip + '…') : (snip || activeChapterTitle || bookTitle);
        }

        function toggleCurrentPageBookmark() {
            if (!manifest || manifest.format !== 'epub') { return; }
            if (!prefs.bookmarks || typeof prefs.bookmarks !== 'object') {
                prefs.bookmarks = {};
            }
            var list = getBookBookmarks().slice();
            var existingBm = findCurrentPageBookmark();
            if (existingBm) {
                list = list.filter(function (b) { return b && b.id !== existingBm.id; });
                prefs.bookmarks[normId] = list;
                saveBookReaderPrefs(prefs);
                syncBookmarkButtonState();
                if (tocOpen && tocTab === 'bookmarks') { renderTocPanel(); }
                showToast('Bookmark removed.', 'info');
                return;
            }
            var ratio = getCurrentPageRatio();
            list.unshift({
                id: 'bm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
                chapterIndex: curIndex,
                chapterTitle: activeChapterTitle || ('Chapter ' + (curIndex + 1)),
                pageRatio: ratio,
                pageLabel: prefs.readMode === 'paged' ? ('Page ' + (curPage + 1) + ' of ' + totalPages) : (Math.round(ratio * 100) + '%'),
                snippet: extractCurrentPageSnippet(),
                ts: Date.now()
            });
            if (list.length > 40) { list = list.slice(0, 40); }
            prefs.bookmarks[normId] = list;
            saveBookReaderPrefs(prefs);
            syncBookmarkButtonState();
            if (tocOpen && tocTab === 'bookmarks') { renderTocPanel(); }
            showToast('Page bookmarked.', 'success');
        }

        function persistProgress(idx, total, pageIdx, pageTotal, forceServerSync) {
            if (!total || total <= 0) { return; }
            var safeIdx = Math.max(0, Math.min(total - 1, idx));
            var safePageTotal = Math.max(1, pageTotal || 1);
            var safePage = Math.max(0, Math.min(safePageTotal - 1, pageIdx || 0));
            var isScrollEpub = Boolean(manifest && manifest.format === 'epub' && prefs.readMode === 'scroll');
            var pageRatio = isScrollEpub
                ? getCurrentPageRatio()
                : (safePageTotal > 1 ? (safePage / (safePageTotal - 1)) : 0);
            var chapterFrac = isScrollEpub ? pageRatio : ((safePage + 1) / safePageTotal);
            var bookPct = (manifest && manifest.format === 'epub')
                ? computeWeightedBookPct(safeIdx, chapterFrac)
                : Math.round(((safeIdx + 1) / total) * 100);
            prefs.positions[normId] = {
                index: safeIdx,
                page: safePage,
                pageRatio: pageRatio,
                total: total,
                bookPct: bookPct,
                ts: Date.now()
            };
            saveBookReaderPrefs(prefs);
            var now = Date.now();
            if (typeof syncServerPlaybackPosition === 'function'
                && (forceServerSync || bookPct !== lastServerSyncPct && (now - lastServerSyncAt) >= 4000)) {
                lastServerSyncAt = now;
                lastServerSyncPct = bookPct;
                var ticks = Math.max(10000000, bookPct * 10000000);
                syncServerPlaybackPosition(itemId, ticks, false);
            }
        }

        function closeReader() {
            if (closed) { return; }
            closed = true;
            if (state.activeBookReaderClose === closeReader) {
                state.activeBookReaderClose = null;
            }
            if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = null; }
            if (relayoutRaf && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(relayoutRaf);
                relayoutRaf = null;
            }
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('resize', onWindowResize);
            abortController(chapterAbort);
            abortController(readerAbort);
            revokeTrackedBlobUrls(chapterBlobs);
            revokeTrackedBlobUrls(sessionBlobs);
            Object.keys(pageBlobCache).forEach(function (k) {
                try { URL.revokeObjectURL(pageBlobCache[k]); } catch (eRevP) {}
            });
            pageBlobCache = Object.create(null);
            pageInFlight = Object.create(null);
            chapterCache = Object.create(null);
            if (overlay.parentNode) {
                overlay.parentNode.removeChild(overlay);
            }
            if (!document.querySelector('.streamflix-modal-backdrop, .streamflix-detail-modal, #bfx-photo-lightbox')) {
                document.body.classList.remove('streamflix-modal-open');
            }
            var winY = window.pageYOffset || (document.documentElement && document.documentElement.scrollTop) || 0;
            state.headerScrolled = winY > 24;
            document.body.classList.toggle('streamflix-scrolled', state.headerScrolled);
        }

        function turnEpubPage(delta) {
            if (!manifest || manifest.format !== 'epub') { return; }
            if (prefs.readMode === 'scroll') {
                var sc = stageEl.querySelector('.bfx-br-scroll-sheet');
                if (sc) {
                    var stepPx = Math.max(240, Math.round(sc.clientHeight * 0.85));
                    if (delta > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 16) {
                        if (curIndex + 1 < manifest.chapters.length) { loadEpubChapter(curIndex + 1, 'start'); }
                    } else if (delta < 0 && sc.scrollTop <= 16) {
                        if (curIndex > 0) { loadEpubChapter(curIndex - 1, 'end'); }
                    } else {
                        var deltaY = delta > 0 ? stepPx : -stepPx;
                        try {
                            sc.scrollBy({ top: deltaY, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
                        } catch (eSc) {
                            sc.scrollTop += deltaY;
                        }
                    }
                }
                return;
            }
            var target = curPage + (delta > 0 ? 1 : -1);
            if (target >= 0 && target < totalPages) {
                goToEpubPage(target, true);
            } else if (target >= totalPages && curIndex + 1 < manifest.chapters.length) {
                loadEpubChapter(curIndex + 1, 'start');
            } else if (target < 0 && curIndex > 0) {
                loadEpubChapter(curIndex - 1, 'end');
            }
        }

        function onKeyDown(ev) {
            if (closed) { return; }
            // Yield keyboard handling whenever a higher-z-index StreamFlix modal (Command Palette, Shortcuts, etc.) is stacked above the reader.
            if (document.querySelector('.streamflix-modal-backdrop:not(.streamflix-modal-leave), .streamflix-detail-modal')) {
                return;
            }
            var tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toLowerCase() : '';
            var inputType = tag === 'input' && ev.target ? String(ev.target.type || '').toLowerCase() : '';
            if (isRemoteBackEvent(ev)) {
                ev.preventDefault();
                ev.stopPropagation();
                if (appearanceOpen) {
                    setAppearanceOpen(false);
                } else if (tocOpen) {
                    setTocOpen(false);
                } else if (focusMode) {
                    toggleFocusMode(false);
                } else {
                    closeReader();
                }
                return;
            }
            if (tag === 'textarea' || tag === 'select' || (tag === 'input' && inputType !== 'range')) {
                return;
            }
            if (!manifest || !manifest.supportedInline) { return; }
            if (manifest.format === 'epub') {
                if (ev.key === 't' || ev.key === 'T') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    setTocOpen(!tocOpen);
                } else if (ev.key === 'b' || ev.key === 'B') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    toggleCurrentPageBookmark();
                } else if (ev.key === 'f' || ev.key === 'F') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    toggleFocusMode();
                } else if ((ev.key === 'ArrowRight' && ev.shiftKey) || ev.key === ']') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (curIndex + 1 < manifest.chapters.length) { loadEpubChapter(curIndex + 1, 'start'); }
                } else if ((ev.key === 'ArrowLeft' && ev.shiftKey) || ev.key === '[') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (curIndex > 0) { loadEpubChapter(curIndex - 1, 'start'); }
                } else if (tag !== 'input' && (ev.key === 'ArrowRight' || ev.key === 'PageDown' || (ev.key === ' ' && !ev.shiftKey))) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    turnEpubPage(1);
                } else if (tag !== 'input' && (ev.key === 'ArrowLeft' || ev.key === 'PageUp' || (ev.key === ' ' && ev.shiftKey))) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    turnEpubPage(-1);
                }
            } else if (manifest.format === 'cbz' && prefs.comicMode !== 'vertical' && tag !== 'input') {
                var step = prefs.comicMode === 'spread' ? 2 : 1;
                if (ev.key === 'ArrowRight' || ev.key === 'PageDown' || (ev.key === ' ' && !ev.shiftKey)) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (curIndex + step < manifest.pageCount) { renderCbzPage(curIndex + step); }
                } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp' || (ev.key === ' ' && ev.shiftKey)) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (curIndex > 0) { renderCbzPage(Math.max(0, curIndex - step)); }
                }
            }
        }

        function onWindowResize() {
            if (closed || !manifest || manifest.format !== 'epub' || prefs.readMode !== 'paged') { return; }
            if (resizeTimer) { clearTimeout(resizeTimer); }
            var savedRatio = getCurrentPageRatio();
            resizeTimer = setTimeout(function () {
                resizeTimer = null;
                if (!closed) { relayoutEpubPages({ ratio: savedRatio }); }
            }, 110);
        }

        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onWindowResize);
        state.activeBookReaderClose = closeReader;

        overlay.querySelector('#bfx-br-close').addEventListener('click', closeReader);
        overlay.querySelector('#bfx-br-native-btn').addEventListener('click', function () {
            closeReader();
            if (typeof nativeFallbackFn === 'function') {
                nativeFallbackFn();
            }
        });
        styleBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            setAppearanceOpen(!appearanceOpen);
        });
        tocBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            setTocOpen(!tocOpen);
        });
        bmBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            toggleCurrentPageBookmark();
        });
        focusBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            toggleFocusMode();
        });
        if (focusExitBtn) {
            focusExitBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                toggleFocusMode(false);
            });
        }
        if (tocBackdropEl) {
            tocBackdropEl.addEventListener('click', function () { setTocOpen(false); });
        }
        popEl.addEventListener('click', function (ev) {
            ev.stopPropagation();
        });
        overlay.addEventListener('click', function (ev) {
            if (appearanceOpen && !popEl.contains(ev.target) && !styleBtn.contains(ev.target)) {
                setAppearanceOpen(false);
            }
        });

        function renderAppearancePopover() {
            if (!manifest) { return; }
            if (manifest.format === 'epub') {
                var sizePct = Math.round((prefs.fontSizePx / 18) * 100);
                var showSpreadRow = prefs.readMode === 'paged';
                popEl.innerHTML = ''
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Theme</div>'
                    + '  <div class="bfx-br-theme-swatches">'
                    + [
                        { k: 'dark', l: 'Dark' },
                        { k: 'midnight', l: 'OLED' },
                        { k: 'sepia', l: 'Sepia' },
                        { k: 'paper', l: 'Paper' }
                    ].map(function (t) {
                        return '<button type="button" class="bfx-br-swatch is-' + t.k + (prefs.theme === t.k ? ' active' : '') + '" data-br-theme="' + t.k + '">'
                            + '<span class="bfx-br-swatch-dot" aria-hidden="true"></span><span>' + t.l + '</span></button>';
                    }).join('')
                    + '  </div>'
                    + '</div>'
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Reading Mode</div>'
                    + '  <div class="bfx-br-pop-row">'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.readMode === 'paged' ? ' active' : '') + '" data-br-mode="paged">Pages</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.readMode === 'scroll' ? ' active' : '') + '" data-br-mode="scroll">Scroll</button>'
                    + '  </div>'
                    + '</div>'
                    + (showSpreadRow ? (''
                        + '<div class="bfx-br-pop-group bfx-br-desktop-only">'
                        + '  <div class="bfx-br-pop-lbl">Page Layout</div>'
                        + '  <div class="bfx-br-pop-row">'
                        + '    <button type="button" class="bfx-br-chip' + (prefs.pageSpread === 'single' ? ' active' : '') + '" data-br-spread="single">1 Page</button>'
                        + '    <button type="button" class="bfx-br-chip' + (prefs.pageSpread === 'spread' ? ' active' : '') + '" data-br-spread="spread">2-Page Spread</button>'
                        + '  </div>'
                        + '</div>') : '')
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Typeface</div>'
                    + '  <div class="bfx-br-pop-row">'
                    + '    <button type="button" class="bfx-br-chip is-serif-lbl' + (prefs.fontFamily === 'serif' ? ' active' : '') + '" data-br-font="serif">Serif</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.fontFamily === 'sans' ? ' active' : '') + '" data-br-font="sans">Sans</button>'
                    + '    <button type="button" class="bfx-br-chip is-mono-lbl' + (prefs.fontFamily === 'mono' ? ' active' : '') + '" data-br-font="mono">Mono</button>'
                    + '  </div>'
                    + '</div>'
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Text Size</div>'
                    + '  <div class="bfx-br-size-stepper">'
                    + '    <button type="button" class="bfx-br-chip" id="bfx-br-size-dec"' + (prefs.fontSizePx <= 14 ? ' disabled' : '') + ' aria-label="Decrease text size">A&minus;</button>'
                    + '    <span class="bfx-br-size-val">' + sizePct + '%</span>'
                    + '    <button type="button" class="bfx-br-chip" id="bfx-br-size-inc"' + (prefs.fontSizePx >= 28 ? ' disabled' : '') + ' aria-label="Increase text size">A+</button>'
                    + '  </div>'
                    + '</div>'
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Spacing &amp; Alignment</div>'
                    + '  <div class="bfx-br-pop-row">'
                    + [
                        { k: 'compact', l: 'Tight' },
                        { k: 'balanced', l: 'Normal' },
                        { k: 'airy', l: 'Relaxed' }
                    ].map(function (lh) {
                        return '<button type="button" class="bfx-br-chip' + (prefs.lineHeight === lh.k ? ' active' : '') + '" data-br-lh="' + lh.k + '">' + lh.l + '</button>';
                    }).join('')
                    + '  </div>'
                    + '  <div class="bfx-br-pop-row" style="margin-top:6px;">'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.textAlign === 'left' ? ' active' : '') + '" data-br-align="left">Left</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.textAlign === 'justify' ? ' active' : '') + '" data-br-align="justify">Justified</button>'
                    + '  </div>'
                    + '</div>';

                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-theme]'), function (b) {
                    b.addEventListener('click', function () {
                        prefs.theme = b.getAttribute('data-br-theme') || 'dark';
                        saveBookReaderPrefs(prefs);
                        applyOverlayClasses();
                        renderAppearancePopover();
                    });
                });
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-mode]'), function (b) {
                    b.addEventListener('click', function () {
                        var nextMode = b.getAttribute('data-br-mode') === 'scroll' ? 'scroll' : 'paged';
                        if (nextMode === prefs.readMode) { return; }
                        var ratio = getCurrentPageRatio();
                        prefs.readMode = nextMode;
                        saveBookReaderPrefs(prefs);
                        renderAppearancePopover();
                        loadEpubChapter(curIndex, { ratio: ratio });
                    });
                });
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-spread]'), function (b) {
                    b.addEventListener('click', function () {
                        var nextSp = b.getAttribute('data-br-spread') === 'single' ? 'single' : 'spread';
                        if (nextSp === prefs.pageSpread) { return; }
                        var ratio = getCurrentPageRatio();
                        prefs.pageSpread = nextSp;
                        saveBookReaderPrefs(prefs);
                        renderAppearancePopover();
                        relayoutEpubPages({ ratio: ratio });
                    });
                });
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-font]'), function (b) {
                    b.addEventListener('click', function () {
                        var ratio = getCurrentPageRatio();
                        prefs.fontFamily = b.getAttribute('data-br-font') || 'serif';
                        saveBookReaderPrefs(prefs);
                        applyEpubTypography(ratio);
                        renderAppearancePopover();
                    });
                });
                var decBtn = popEl.querySelector('#bfx-br-size-dec');
                var incBtn = popEl.querySelector('#bfx-br-size-inc');
                if (decBtn) {
                    decBtn.addEventListener('click', function () {
                        if (prefs.fontSizePx <= 14) { return; }
                        var ratio = getCurrentPageRatio();
                        prefs.fontSizePx = Math.max(14, prefs.fontSizePx - 2);
                        saveBookReaderPrefs(prefs);
                        applyEpubTypography(ratio);
                        renderAppearancePopover();
                    });
                }
                if (incBtn) {
                    incBtn.addEventListener('click', function () {
                        if (prefs.fontSizePx >= 28) { return; }
                        var ratio = getCurrentPageRatio();
                        prefs.fontSizePx = Math.min(28, prefs.fontSizePx + 2);
                        saveBookReaderPrefs(prefs);
                        applyEpubTypography(ratio);
                        renderAppearancePopover();
                    });
                }
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-lh]'), function (b) {
                    b.addEventListener('click', function () {
                        var ratio = getCurrentPageRatio();
                        prefs.lineHeight = b.getAttribute('data-br-lh') || 'balanced';
                        saveBookReaderPrefs(prefs);
                        applyEpubTypography(ratio);
                        renderAppearancePopover();
                    });
                });
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-align]'), function (b) {
                    b.addEventListener('click', function () {
                        var ratio = getCurrentPageRatio();
                        prefs.textAlign = b.getAttribute('data-br-align') === 'justify' ? 'justify' : 'left';
                        saveBookReaderPrefs(prefs);
                        applyEpubTypography(ratio);
                        renderAppearancePopover();
                    });
                });
            } else if (manifest.format === 'cbz') {
                popEl.innerHTML = ''
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Layout</div>'
                    + '  <div class="bfx-br-pop-row">'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.comicMode === 'single' ? ' active' : '') + '" data-br-cmode="single">Single</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.comicMode === 'spread' ? ' active' : '') + '" data-br-cmode="spread">2-Page</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.comicMode === 'vertical' ? ' active' : '') + '" data-br-cmode="vertical">Strip</button>'
                    + '  </div>'
                    + '</div>'
                    + '<div class="bfx-br-pop-group">'
                    + '  <div class="bfx-br-pop-lbl">Scaling</div>'
                    + '  <div class="bfx-br-pop-row">'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.comicFit === 'height' ? ' active' : '') + '" data-br-cfit="height">Fit Height</button>'
                    + '    <button type="button" class="bfx-br-chip' + (prefs.comicFit === 'width' ? ' active' : '') + '" data-br-cfit="width">Fit Width</button>'
                    + '  </div>'
                    + '</div>';
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-cmode]'), function (b) {
                    b.addEventListener('click', function () {
                        prefs.comicMode = b.getAttribute('data-br-cmode') || 'single';
                        saveBookReaderPrefs(prefs);
                        renderAppearancePopover();
                        renderCbzPage(curIndex);
                    });
                });
                Array.prototype.forEach.call(popEl.querySelectorAll('[data-br-cfit]'), function (b) {
                    b.addEventListener('click', function () {
                        prefs.comicFit = b.getAttribute('data-br-cfit') || 'height';
                        saveBookReaderPrefs(prefs);
                        renderAppearancePopover();
                        renderCbzPage(curIndex);
                    });
                });
            }
        }

        function applyEpubTypography(preserveRatio) {
            var contentEl = stageEl.querySelector('.bfx-br-epub-article');
            if (!contentEl) { return; }
            contentEl.className = 'bfx-br-epub-article is-font-' + prefs.fontFamily
                + ' is-lh-' + prefs.lineHeight
                + ' is-align-' + prefs.textAlign
                + (isCoverChapter ? ' is-cover-page' : '')
                + (prefs.readMode === 'paged' ? ' is-paged-cols' : ' is-scroll-flow');
            contentEl.style.fontSize = prefs.fontSizePx + 'px';
            if (prefs.readMode === 'paged') {
                relayoutEpubPages({ ratio: typeof preserveRatio === 'number' ? preserveRatio : getCurrentPageRatio() });
            }
        }

        function formatChapterEstMinutes(sizeBytes) {
            var b = Number(sizeBytes) || 0;
            if (b < 1400) { return ''; }
            // XHTML markup is ~40% overhead; ~1,250 visible chars/min (~220 wpm)
            var mins = Math.max(1, Math.round((b * 0.6) / 1250));
            return '~' + mins + 'm';
        }

        function renderTocPanel() {
            if (!manifest || manifest.format !== 'epub') { return; }
            var bms = getBookBookmarks();
            var listHtml = '';
            if (tocTab === 'bookmarks') {
                if (!bms.length) {
                    listHtml = '<div class="bfx-br-toc-empty">No bookmarks yet. Click the ribbon icon in the toolbar (or press <kbd>B</kbd>) to save a page.</div>';
                } else {
                    listHtml = bms.map(function (bm) {
                        return '<div class="bfx-br-bm-card">'
                            + '  <button type="button" class="bfx-br-bm-jump" data-bm-id="' + escapeHtml(bm.id) + '">'
                            + '    <div class="bfx-br-bm-ch">' + escapeHtml(bm.chapterTitle || ('Chapter ' + ((bm.chapterIndex || 0) + 1))) + '<span>' + escapeHtml(bm.pageLabel || '') + '</span></div>'
                            + '    <div class="bfx-br-bm-snip">' + escapeHtml(bm.snippet || '') + '</div>'
                            + '  </button>'
                            + '  <button type="button" class="bfx-br-bm-del" data-bm-del="' + escapeHtml(bm.id) + '" aria-label="Remove bookmark">' + icon('trash') + '</button>'
                            + '</div>';
                    }).join('');
                }
            } else {
                listHtml = manifest.chapters.map(function (ch) {
                    var est = formatChapterEstMinutes(ch.sizeBytes);
                    return '<button type="button" class="bfx-br-toc-item' + (ch.index === curIndex ? ' active' : '') + '" data-toc-idx="' + ch.index + '">'
                        + '<span class="bfx-br-toc-num">' + (ch.index + 1) + '</span>'
                        + '<span class="bfx-br-toc-name">' + escapeHtml(ch.title || ('Chapter ' + (ch.index + 1))) + '</span>'
                        + (est ? ('<span class="bfx-br-toc-est">' + est + '</span>') : '')
                        + '</button>';
                }).join('');
            }

            tocEl.innerHTML = ''
                + '<div class="bfx-br-toc-hdr">'
                + '  <div class="bfx-br-toc-tabs" role="tablist">'
                + '    <button type="button" class="bfx-br-toc-tab' + (tocTab === 'chapters' ? ' active' : '') + '" data-toc-tab="chapters">Chapters (' + manifest.chapters.length + ')</button>'
                + '    <button type="button" class="bfx-br-toc-tab' + (tocTab === 'bookmarks' ? ' active' : '') + '" data-toc-tab="bookmarks">Bookmarks' + (bms.length ? (' (' + bms.length + ')') : '') + '</button>'
                + '  </div>'
                + '  <button type="button" class="bfx-br-toc-close" id="bfx-br-toc-x" aria-label="Close contents">' + icon('close') + '</button>'
                + '</div>'
                + '<div class="bfx-br-toc-list">' + listHtml + '</div>';

            var xBtn = tocEl.querySelector('#bfx-br-toc-x');
            if (xBtn) { xBtn.addEventListener('click', function () { setTocOpen(false); }); }
            Array.prototype.forEach.call(tocEl.querySelectorAll('[data-toc-tab]'), function (tBtn) {
                tBtn.addEventListener('click', function () {
                    tocTab = tBtn.getAttribute('data-toc-tab') === 'bookmarks' ? 'bookmarks' : 'chapters';
                    renderTocPanel();
                });
            });
            Array.prototype.forEach.call(tocEl.querySelectorAll('[data-toc-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-toc-idx'), 10);
                    if (!isNaN(idx)) {
                        setTocOpen(false);
                        loadEpubChapter(idx, 'start');
                    }
                });
            });
            Array.prototype.forEach.call(tocEl.querySelectorAll('[data-bm-id]'), function (btn) {
                btn.addEventListener('click', function () {
                    var id = btn.getAttribute('data-bm-id');
                    var hit = getBookBookmarks().filter(function (b) { return b && b.id === id; })[0];
                    if (hit) {
                        setTocOpen(false);
                        loadEpubChapter(Number(hit.chapterIndex) || 0, { ratio: Number(hit.pageRatio) || 0 });
                    }
                });
            });
            Array.prototype.forEach.call(tocEl.querySelectorAll('[data-bm-del]'), function (btn) {
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var id = btn.getAttribute('data-bm-del');
                    if (!prefs.bookmarks || !Array.isArray(prefs.bookmarks[normId])) { return; }
                    prefs.bookmarks[normId] = prefs.bookmarks[normId].filter(function (b) { return b && b.id !== id; });
                    saveBookReaderPrefs(prefs);
                    syncBookmarkButtonState();
                    renderTocPanel();
                });
            });
        }

        function cacheChapter(idx, data) {
            var key = String(idx);
            if (!chapterCache[key]) {
                chapterCacheOrder.push(key);
                while (chapterCacheOrder.length > 8) {
                    var oldest = chapterCacheOrder.shift();
                    if (oldest === String(curIndex)) {
                        chapterCacheOrder.push(oldest);
                    } else {
                        delete chapterCache[oldest];
                    }
                }
            }
            chapterCache[key] = data;
        }

        function prefetchAdjacentChapter(nextIdx) {
            if (!manifest || manifest.format !== 'epub') { return; }
            if (nextIdx < 0 || nextIdx >= manifest.chapters.length) { return; }
            var key = String(nextIdx);
            if (chapterCache[key] || chapterCache[key + ':pending']) { return; }
            chapterCache[key + ':pending'] = true;
            var sig = readerAbort ? readerAbort.signal : null;
            apiFetch('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Chapter/' + nextIdx + profQs, sig ? { signal: sig } : undefined)
                .then(function (ch) {
                    delete chapterCache[key + ':pending'];
                    if (!closed && ch) { cacheChapter(nextIdx, ch); }
                })
                .catch(function () {
                    delete chapterCache[key + ':pending'];
                });
        }

        function detectChapterHasOwnHeadingOrCover(html) {
            var doc = null;
            try {
                if (typeof DOMParser === 'function') {
                    doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
                }
            } catch (eDp) { doc = null; }
            var rootEl = doc && doc.body ? doc.body : null;
            if (!rootEl) {
                return { coverOnly: false, hasLeadHeading: false };
            }
            var textLen = String(rootEl.textContent || '').replace(/\s+/g, ' ').trim().length;
            var imgCount = rootEl.querySelectorAll('img').length;
            var coverOnly = imgCount > 0 && textLen < 45;
            var firstHeading = rootEl.querySelector('h1, h2');
            var hasLeadHeading = false;
            if (firstHeading) {
                var headTxt = String(firstHeading.textContent || '').trim();
                var fullTxt = String(rootEl.textContent || '').trim();
                if (headTxt && fullTxt.indexOf(headTxt) < 40) {
                    hasLeadHeading = true;
                }
            }
            return { coverOnly: coverOnly, hasLeadHeading: hasLeadHeading };
        }

        function updateEpubReadouts() {
            if (!manifest || manifest.format !== 'epub') { return; }
            var totalCh = manifest.chapters.length;
            var pageFrac = prefs.readMode === 'paged'
                ? ((curPage + 1) / Math.max(1, totalPages))
                : getCurrentPageRatio();
            var bookPct = computeWeightedBookPct(curIndex, pageFrac);

            var pageSummary = '';
            if (prefs.readMode === 'paged') {
                if (activeCols === 2 && totalPages > 1) {
                    var totalColsEst = totalPages * 2;
                    var leftP = curPage * 2 + 1;
                    var rightP = Math.min(totalColsEst, leftP + 1);
                    pageSummary = 'Pages ' + leftP + '–' + rightP + ' of ' + totalColsEst;
                } else {
                    pageSummary = 'Page ' + (curPage + 1) + ' of ' + totalPages;
                }
            } else {
                pageSummary = Math.round(getCurrentPageRatio() * 100) + '% of chapter';
            }

            progLbl.textContent = (activeChapterTitle || ('Chapter ' + (curIndex + 1))) + ' · ' + pageSummary + ' · ' + bookPct + '%';

            var folioLeft = stageEl.querySelector('#bfx-br-folio-left');
            var folioRight = stageEl.querySelector('#bfx-br-folio-right');
            if (folioLeft) { folioLeft.textContent = pageSummary; }
            if (folioRight) { folioRight.textContent = bookPct + '%'; }

            var scrollSheetEl = prefs.readMode === 'scroll' ? stageEl.querySelector('#bfx-br-scroll-sheet') : null;
            var scrollAtTop = !scrollSheetEl || scrollSheetEl.scrollTop <= 16;
            var scrollAtBottom = !scrollSheetEl || (scrollSheetEl.scrollTop + scrollSheetEl.clientHeight >= scrollSheetEl.scrollHeight - 16);
            var atBookStart = curIndex <= 0 && (prefs.readMode === 'scroll' ? scrollAtTop : curPage <= 0);
            var atBookEnd = curIndex >= totalCh - 1 && (prefs.readMode === 'scroll' ? scrollAtBottom : curPage >= totalPages - 1);
            var atChStart = curIndex > 0 && (prefs.readMode === 'scroll' ? scrollAtTop : curPage <= 0);
            var atChEnd = curIndex < totalCh - 1 && (prefs.readMode === 'scroll' ? scrollAtBottom : curPage >= totalPages - 1);
            if (prefs.readMode === 'scroll') {
                var sbarEl = footerEl.querySelector('#bfx-br-sbar');
                if (sbarEl) { sbarEl.style.width = Math.round(getCurrentPageRatio() * 100) + '%'; }
            }

            var edgePrev = stageEl.querySelector('#bfx-br-edge-prev');
            var edgeNext = stageEl.querySelector('#bfx-br-edge-next');
            if (edgePrev) {
                edgePrev.disabled = atBookStart;
                edgePrev.setAttribute('aria-label', atChStart ? 'Previous chapter' : 'Previous page');
            }
            if (edgeNext) {
                edgeNext.disabled = atBookEnd;
                edgeNext.setAttribute('aria-label', atChEnd ? 'Next chapter' : 'Next page');
            }

            var prevBtn = footerEl.querySelector('#bfx-br-prev');
            var nextBtn = footerEl.querySelector('#bfx-br-next');
            var prevChBtn = footerEl.querySelector('#bfx-br-prev-ch');
            var nextChBtn = footerEl.querySelector('#bfx-br-next-ch');
            var scrubEl = footerEl.querySelector('#bfx-br-pscrub');
            var ftxtEl = footerEl.querySelector('#bfx-br-ftxt');

            if (prevBtn) {
                prevBtn.disabled = atBookStart;
                var prevLabel = atChStart ? 'Prev Chapter' : 'Prev Page';
                prevBtn.setAttribute('aria-label', atChStart ? 'Previous chapter' : 'Previous page');
                var pSpan = prevBtn.querySelector('span');
                if (pSpan) { pSpan.textContent = prevLabel; }
            }
            if (nextBtn) {
                nextBtn.disabled = atBookEnd;
                var nextLabel = atChEnd ? 'Next Chapter' : 'Next Page';
                nextBtn.setAttribute('aria-label', atChEnd ? 'Next chapter' : 'Next page');
                var nSpan = nextBtn.querySelector('span');
                if (nSpan) { nSpan.textContent = nextLabel; }
            }
            if (prevChBtn) { prevChBtn.disabled = curIndex <= 0; }
            if (nextChBtn) { nextChBtn.disabled = curIndex >= totalCh - 1; }
            if (scrubEl && prefs.readMode === 'paged') {
                scrubEl.max = String(Math.max(0, totalPages - 1));
                scrubEl.value = String(curPage);
                scrubEl.disabled = totalPages <= 1;
            }
            if (ftxtEl) {
                ftxtEl.textContent = prefs.readMode === 'paged'
                    ? ((curPage + 1) + ' / ' + totalPages)
                    : ('Ch ' + (curIndex + 1) + ' / ' + totalCh);
            }

            syncBookmarkButtonState();
            persistProgress(curIndex, totalCh, curPage, totalPages, false);

            if (prefs.readMode === 'paged' && curPage >= totalPages - 2 && curIndex + 1 < totalCh) {
                prefetchAdjacentChapter(curIndex + 1);
            }
        }

        function goToEpubPage(pageIdx, animate) {
            var articleEl = stageEl.querySelector('#bfx-br-article');
            if (!articleEl || prefs.readMode !== 'paged') { return; }
            curPage = Math.max(0, Math.min(totalPages - 1, pageIdx));
            var shouldAnim = Boolean(animate) && !prefersReducedMotion();
            articleEl.style.transition = shouldAnim ? 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
            articleEl.style.transform = 'translate3d(' + (-curPage * activeStride) + 'px, 0, 0)';
            if (!shouldAnim) {
                void articleEl.offsetWidth;
            }
            updateEpubReadouts();
        }

        function relayoutEpubPages(targetPos) {
            if (closed || prefs.readMode !== 'paged') { return; }
            var shellEl = stageEl.querySelector('.bfx-br-book-shell');
            var viewportEl = stageEl.querySelector('#bfx-br-viewport');
            var clipEl = stageEl.querySelector('#bfx-br-clip');
            var articleEl = stageEl.querySelector('#bfx-br-article');
            if (!shellEl || !viewportEl || !clipEl || !articleEl) { return; }

            var stageW = Math.floor(stageEl.clientWidth || window.innerWidth || 0);
            var useSpread = prefs.pageSpread === 'spread' && !isCoverChapter && stageW >= 960;
            shellEl.classList.toggle('is-spread', useSpread);
            shellEl.classList.toggle('is-single', !useSpread);

            var vw = Math.floor(viewportEl.clientWidth);
            var vh = Math.floor(viewportEl.clientHeight);
            if (vw < 160 || vh < 140) { return; }

            activeCols = useSpread ? 2 : 1;
            var colGap = useSpread ? 64 : (vw <= 540 ? 28 : 48);
            var colWidth = useSpread ? Math.floor((vw - colGap) / 2) : vw;
            var pageBoxWidth = useSpread ? (colWidth * 2 + colGap) : vw;
            activeStride = pageBoxWidth + colGap;

            clipEl.style.width = pageBoxWidth + 'px';
            clipEl.style.height = vh + 'px';

            articleEl.style.transition = 'none';
            articleEl.style.transform = 'translate3d(0, 0, 0)';
            articleEl.style.height = vh + 'px';
            articleEl.style.width = pageBoxWidth + 'px';
            articleEl.style.columnWidth = colWidth + 'px';
            articleEl.style.webkitColumnWidth = colWidth + 'px';
            articleEl.style.columnGap = colGap + 'px';
            articleEl.style.webkitColumnGap = colGap + 'px';
            articleEl.style.columnFill = 'auto';
            articleEl.style.setProperty('--bfx-br-page-h', vh + 'px');

            var scrollW = articleEl.scrollWidth;
            totalPages = Math.max(1, Math.ceil((scrollW + colGap - 4) / Math.max(1, activeStride)));

            var nextPage = curPage;
            if (targetPos === 'start') {
                nextPage = 0;
            } else if (targetPos === 'end') {
                nextPage = totalPages - 1;
            } else if (targetPos && typeof targetPos === 'object' && typeof targetPos.ratio === 'number') {
                nextPage = Math.round(Math.max(0, Math.min(1, targetPos.ratio)) * Math.max(0, totalPages - 1));
            } else if (typeof targetPos === 'number' && !isNaN(targetPos)) {
                nextPage = targetPos;
            }
            goToEpubPage(nextPage, false);
        }

        function scheduleRelayout(targetPos) {
            if (relayoutRaf && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(relayoutRaf);
            }
            var run = function () {
                relayoutRaf = null;
                relayoutEpubPages(targetPos);
            };
            if (typeof requestAnimationFrame === 'function') {
                relayoutRaf = requestAnimationFrame(function () {
                    relayoutRaf = requestAnimationFrame(run);
                });
            } else {
                setTimeout(run, 30);
            }
        }

        function renderEpubFooter() {
            var totalCh = manifest ? manifest.chapters.length : 1;
            var isPaged = prefs.readMode === 'paged';
            footerEl.hidden = false;
            footerEl.innerHTML = ''
                + '<button type="button" class="bfx-br-nav-btn" id="bfx-br-prev" aria-label="Previous page">' + icon('chevronLeft') + '<span>Prev Page</span></button>'
                + '<div class="bfx-br-fprog">'
                + '  <button type="button" class="bfx-br-ch-step" id="bfx-br-prev-ch" title="Previous chapter ([)" aria-label="Previous chapter">' + icon('skipBack') + '</button>'
                + (isPaged
                    ? '  <input type="range" class="bfx-br-scrubber" id="bfx-br-pscrub" min="0" max="0" value="0" aria-label="Jump to page in chapter" />'
                    : '  <div class="bfx-br-fbar"><span id="bfx-br-sbar" style="width:0%;"></span></div>')
                + '  <span class="bfx-br-ftxt" id="bfx-br-ftxt">1 / 1</span>'
                + '  <button type="button" class="bfx-br-ch-step" id="bfx-br-next-ch" title="Next chapter (])" aria-label="Next chapter">' + icon('skipForward') + '</button>'
                + '</div>'
                + '<button type="button" class="bfx-br-nav-btn is-primary" id="bfx-br-next" aria-label="Next page"><span>Next Page</span>' + icon('chevronRight') + '</button>';

            var prevB = footerEl.querySelector('#bfx-br-prev');
            var nextB = footerEl.querySelector('#bfx-br-next');
            var prevCh = footerEl.querySelector('#bfx-br-prev-ch');
            var nextCh = footerEl.querySelector('#bfx-br-next-ch');
            var scrub = footerEl.querySelector('#bfx-br-pscrub');

            if (prevB) { prevB.addEventListener('click', function () { turnEpubPage(-1); }); }
            if (nextB) { nextB.addEventListener('click', function () { turnEpubPage(1); }); }
            if (prevCh) { prevCh.addEventListener('click', function () { if (curIndex > 0) { loadEpubChapter(curIndex - 1, 'start'); } }); }
            if (nextCh) { nextCh.addEventListener('click', function () { if (curIndex + 1 < totalCh) { loadEpubChapter(curIndex + 1, 'start'); } }); }
            if (scrub) {
                scrub.addEventListener('input', function () {
                    goToEpubPage(parseInt(scrub.value, 10) || 0, false);
                });
            }
        }

        function mountEpubChapterDom(ch, targetPos, chSignal, isStaleFn) {
            var chTitle = (ch && ch.title) || ('Chapter ' + (curIndex + 1));
            var chHtml = (ch && ch.html) || '<p>This section contains no displayable text.</p>';
            activeChapterTitle = chTitle;
            var meta = detectChapterHasOwnHeadingOrCover(chHtml);
            isCoverChapter = meta.coverOnly;
            var showFallbackHeader = !meta.coverOnly && !meta.hasLeadHeading;
            var artClasses = 'bfx-br-epub-article is-font-' + prefs.fontFamily
                + ' is-lh-' + prefs.lineHeight
                + ' is-align-' + prefs.textAlign
                + (prefs.readMode === 'paged' ? ' is-paged-cols' : ' is-scroll-flow')
                + (isCoverChapter ? ' is-cover-page' : '');

            var headingHtml = showFallbackHeader
                ? '<header class="bfx-br-ch-header"><div class="bfx-br-ch-kicker">Chapter ' + (curIndex + 1) + '</div><h1 class="bfx-br-ch-heading">' + escapeHtml(chTitle) + '</h1></header>'
                : '';

            if (prefs.readMode === 'scroll') {
                stageEl.innerHTML = ''
                    + '<div class="bfx-br-book-shell is-scroll">'
                    + '  <div class="bfx-br-scroll-sheet" id="bfx-br-scroll-sheet">'
                    + '    <article class="' + artClasses + '" id="bfx-br-article" style="font-size:' + prefs.fontSizePx + 'px;">'
                    + headingHtml
                    + '      <div class="bfx-br-epub-body">' + chHtml + '</div>'
                    + '    </article>'
                    + '  </div>'
                    + '</div>';
                var scSheet = stageEl.querySelector('#bfx-br-scroll-sheet');
                if (scSheet) {
                    if (targetPos === 'end') {
                        scSheet.scrollTop = scSheet.scrollHeight;
                    } else if (targetPos && typeof targetPos === 'object' && typeof targetPos.ratio === 'number') {
                        scSheet.scrollTop = Math.round(targetPos.ratio * Math.max(0, scSheet.scrollHeight - scSheet.clientHeight));
                    } else {
                        scSheet.scrollTop = 0;
                    }
                    scSheet.addEventListener('scroll', function () {
                        var sbar = footerEl.querySelector('#bfx-br-sbar');
                        if (sbar) { sbar.style.width = Math.round(getCurrentPageRatio() * 100) + '%'; }
                        updateEpubReadouts();
                    }, { passive: true });
                    scSheet.addEventListener('click', function (ev) {
                        if (ev.target && ev.target.closest && ev.target.closest('a[data-bfx-chapter-idx], button')) { return; }
                        var sel = window.getSelection ? String(window.getSelection() || '') : '';
                        if (sel && sel.trim().length > 0) { return; }
                        if (focusMode) {
                            toggleFocusMode(false);
                        } else if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
                            toggleFocusMode(true);
                        }
                    });
                }
            } else {
                stageEl.innerHTML = ''
                    + '<div class="bfx-br-book-shell is-paged' + (isCoverChapter ? ' is-cover' : '') + '">'
                    + '  <button type="button" class="bfx-br-edge-nav is-prev" id="bfx-br-edge-prev" aria-label="Previous page">' + icon('chevronLeft') + '</button>'
                    + '  <div class="bfx-br-book-sheet">'
                    + '    <div class="bfx-br-running-top">'
                    + '      <span class="bfx-br-run-book">' + escapeHtml(manifest.title || bookTitle) + '</span>'
                    + '      <span class="bfx-br-run-ch">' + escapeHtml(chTitle) + '</span>'
                    + '    </div>'
                    + '    <div class="bfx-br-page-viewport" id="bfx-br-viewport">'
                    + '      <div class="bfx-br-page-clip" id="bfx-br-clip">'
                    + '        <article class="' + artClasses + '" id="bfx-br-article" style="font-size:' + prefs.fontSizePx + 'px;">'
                    + headingHtml
                    + '          <div class="bfx-br-epub-body">' + chHtml + '</div>'
                    + '        </article>'
                    + '      </div>'
                    + '      <div class="bfx-br-spine-crease" aria-hidden="true"></div>'
                    + '    </div>'
                    + '    <div class="bfx-br-running-bot">'
                    + '      <span class="bfx-br-folio-left" id="bfx-br-folio-left"></span>'
                    + '      <span class="bfx-br-folio-right" id="bfx-br-folio-right"></span>'
                    + '    </div>'
                    + '  </div>'
                    + '  <button type="button" class="bfx-br-edge-nav is-next" id="bfx-br-edge-next" aria-label="Next page">' + icon('chevronRight') + '</button>'
                    + '</div>';

                var edgePrev = stageEl.querySelector('#bfx-br-edge-prev');
                var edgeNext = stageEl.querySelector('#bfx-br-edge-next');
                var viewportEl = stageEl.querySelector('#bfx-br-viewport');
                if (edgePrev) { edgePrev.addEventListener('click', function () { turnEpubPage(-1); }); }
                if (edgeNext) { edgeNext.addEventListener('click', function () { turnEpubPage(1); }); }
                if (viewportEl) {
                    viewportEl.addEventListener('click', function (ev) {
                        if (ev.target && ev.target.closest && ev.target.closest('a[data-bfx-chapter-idx]')) { return; }
                        var sel = window.getSelection ? String(window.getSelection() || '') : '';
                        if (sel && sel.trim().length > 0) { return; }
                        var rect = viewportEl.getBoundingClientRect();
                        if (!rect || rect.width <= 0) { return; }
                        var relX = (ev.clientX - rect.left) / rect.width;
                        if (relX < 0.22) {
                            turnEpubPage(-1);
                        } else if (relX > 0.78) {
                            turnEpubPage(1);
                        } else if (focusMode) {
                            toggleFocusMode(false);
                        } else if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
                            toggleFocusMode(true);
                        }
                    });
                    viewportEl.addEventListener('wheel', function (ev) {
                        if (prefs.readMode !== 'paged') { return; }
                        var mag = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
                        if (Math.abs(mag) < 18) { return; }
                        ev.preventDefault();
                        var now = Date.now();
                        if (now - wheelCooldownAt < 340) { return; }
                        wheelCooldownAt = now;
                        turnEpubPage(mag > 0 ? 1 : -1);
                    }, { passive: false });
                }
            }

            // Hydrate archive-internal images through authenticated Blob URLs and re-paginate once images settle
            var imgs = stageEl.querySelectorAll('img[data-bfx-asset-name]');
            Array.prototype.forEach.call(imgs, function (imgEl) {
                var assetName = imgEl.getAttribute('data-bfx-asset-name') || '';
                if (!assetName) { return; }
                var qs = '?name=' + encodeURIComponent(assetName) + (profId ? ('&profileId=' + encodeURIComponent(profId)) : '');
                fetchAuthenticatedBlobUrl('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Asset' + qs, chapterBlobs, {
                    signal: chSignal || (readerAbort ? readerAbort.signal : null),
                    isStale: isStaleFn || isReaderClosed
                }).then(function (blobUrl) {
                    if (!blobUrl) { return; }
                    var onImgSettled = function () {
                        if (!closed && prefs.readMode === 'paged') {
                            scheduleRelayout({ ratio: getCurrentPageRatio() });
                        }
                    };
                    imgEl.addEventListener('load', onImgSettled, { once: true });
                    imgEl.addEventListener('error', function () {
                        imgEl.style.display = 'none';
                        onImgSettled();
                    }, { once: true });
                    imgEl.src = blobUrl;
                }).catch(function () {
                    imgEl.style.display = 'none';
                });
            });

            // Wire internal EPUB chapter links
            Array.prototype.forEach.call(stageEl.querySelectorAll('a[data-bfx-chapter-idx]'), function (aEl) {
                aEl.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    var nextIdx = parseInt(aEl.getAttribute('data-bfx-chapter-idx'), 10);
                    if (!isNaN(nextIdx)) { loadEpubChapter(nextIdx, 'start'); }
                });
            });

            renderEpubFooter();
            if (prefs.readMode === 'paged') {
                relayoutEpubPages(targetPos || 'start');
                scheduleRelayout(targetPos || 'start');
            } else {
                updateEpubReadouts();
            }
            persistProgress(curIndex, manifest.chapters.length, curPage, totalPages, true);
        }

        function loadEpubChapter(idx, targetPos) {
            if (!manifest || !Array.isArray(manifest.chapters) || !manifest.chapters.length) { return; }
            var total = manifest.chapters.length;
            curIndex = Math.max(0, Math.min(total - 1, idx));
            var seq = ++chapterReqSeq;
            var isStale = function () { return closed || seq !== chapterReqSeq; };
            abortController(chapterAbort);
            chapterAbort = createAbortController();
            var chSignal = chapterAbort ? chapterAbort.signal : null;
            revokeTrackedBlobUrls(chapterBlobs);

            if (tocOpen) { renderTocPanel(); }

            var cached = chapterCache[String(curIndex)];
            if (cached) {
                mountEpubChapterDom(cached, targetPos || 'start', chSignal, isStale);
                return;
            }

            stageEl.innerHTML = '<div class="bfx-br-loading"><div class="streamflix-spinner-ring"></div><span>Loading chapter…</span></div>';
            progLbl.textContent = 'Chapter ' + (curIndex + 1) + ' of ' + total;

            apiFetch('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Chapter/' + curIndex + profQs, chSignal ? { signal: chSignal } : undefined)
                .then(function (ch) {
                    if (isStale()) { return; }
                    if (ch) { cacheChapter(curIndex, ch); }
                    mountEpubChapterDom(ch, targetPos || 'start', chSignal, isStale);
                })
                .catch(function () {
                    if (isStale()) { return; }
                    stageEl.innerHTML = '<div class="bfx-br-unsupported"><p>Could not load this chapter.</p></div>';
                });
        }

        function getCbzPageBlobUrl(pageIdx) {
            var key = String(pageIdx);
            if (pageBlobCache[key]) {
                return Promise.resolve(pageBlobCache[key]);
            }
            if (pageInFlight[key]) {
                return pageInFlight[key];
            }
            var inFlightMap = pageInFlight;
            var p = fetchAuthenticatedBlobUrl('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Page/' + pageIdx + profQs, null, { signal: readerAbort ? readerAbort.signal : null, isStale: isReaderClosed })
                .then(function (url) {
                    delete inFlightMap[key];
                    if (!url) { return ''; }
                    pageBlobCache[key] = url;
                    var isStrip = prefs.comicMode === 'vertical';
                    var keys = Object.keys(pageBlobCache);
                    if (keys.length > (isStrip ? 16 : 14)) {
                        keys.forEach(function (k) {
                            if (Math.abs(parseInt(k, 10) - curIndex) > (isStrip ? 13 : 6)) {
                                try { URL.revokeObjectURL(pageBlobCache[k]); } catch (eEv) {}
                                delete pageBlobCache[k];
                            }
                        });
                    }
                    return url;
                }, function (err) {
                    delete inFlightMap[key];
                    throw err;
                });
            pageInFlight[key] = p;
            return p;
        }

        function renderCbzPage(idx) {
            if (!manifest || !manifest.pageCount) { return; }
            var total = manifest.pageCount;
            curIndex = Math.max(0, Math.min(total - 1, idx));
            var pct = Math.round(((curIndex + 1) / total) * 100);
            progLbl.textContent = 'Page ' + (curIndex + 1) + ' of ' + total + ' · ' + pct + '%';
            persistProgress(curIndex, total, 0, 1, true);

            if (prefs.comicMode === 'vertical') {
                var endIdx = Math.min(total, curIndex + 12);
                var stripHtml = '<div class="bfx-br-comic-strip is-fit-' + prefs.comicFit + '">';
                for (var vi = curIndex; vi < endIdx; vi++) {
                    stripHtml += '<div class="bfx-br-comic-slot" data-cbz-slot="' + vi + '"><div class="streamflix-spinner-ring"></div></div>';
                }
                if (endIdx < total) {
                    stripHtml += '<div class="bfx-br-strip-more"><button type="button" class="streamflix-primary-btn" id="bfx-br-strip-next">Load Next Pages (' + (endIdx + 1) + '–' + Math.min(total, endIdx + 12) + ')</button></div>';
                }
                stripHtml += '</div>';
                stageEl.innerHTML = stripHtml;
                stageEl.scrollTop = 0;
                for (var vj = curIndex; vj < endIdx; vj++) {
                    (function (pIndex) {
                        getCbzPageBlobUrl(pIndex).then(function (url) {
                            if (closed || !url) { return; }
                            var slot = stageEl.querySelector('[data-cbz-slot="' + pIndex + '"]');
                            if (slot) {
                                slot.innerHTML = '<img class="bfx-br-comic-img" src="' + escapeHtml(url) + '" alt="Page ' + (pIndex + 1) + '" />';
                            }
                        }).catch(function () {});
                    })(vj);
                }
                var moreStripBtn = stageEl.querySelector('#bfx-br-strip-next');
                if (moreStripBtn) {
                    moreStripBtn.addEventListener('click', function () { renderCbzPage(endIdx); });
                }
            } else {
                var showIndices = prefs.comicMode === 'spread' && curIndex + 1 < total
                    ? [curIndex, curIndex + 1]
                    : [curIndex];
                stageEl.innerHTML = ''
                    + '<div class="bfx-br-comic-view is-mode-' + prefs.comicMode + ' is-fit-' + prefs.comicFit + '">'
                    + showIndices.map(function (pi) {
                        return '<div class="bfx-br-comic-frame" data-cbz-slot="' + pi + '"><div class="streamflix-spinner-ring"></div></div>';
                    }).join('')
                    + '  <button type="button" class="bfx-br-tap-zone is-prev" id="bfx-br-tap-prev" aria-label="Previous page"></button>'
                    + '  <button type="button" class="bfx-br-tap-zone is-next" id="bfx-br-tap-next" aria-label="Next page"></button>'
                    + '</div>';
                showIndices.forEach(function (pi) {
                    getCbzPageBlobUrl(pi).then(function (url) {
                        if (closed || !url) { return; }
                        var slot = stageEl.querySelector('[data-cbz-slot="' + pi + '"]');
                        if (slot) {
                            slot.innerHTML = '<img class="bfx-br-comic-img" src="' + escapeHtml(url) + '" alt="Page ' + (pi + 1) + '" />';
                        }
                    }).catch(function () {});
                });
                if (curIndex + showIndices.length < total) {
                    getCbzPageBlobUrl(curIndex + showIndices.length).catch(function () {});
                }
                var step = prefs.comicMode === 'spread' ? 2 : 1;
                var tapPrev = stageEl.querySelector('#bfx-br-tap-prev');
                var tapNext = stageEl.querySelector('#bfx-br-tap-next');
                if (tapPrev) { tapPrev.addEventListener('click', function () { if (curIndex > 0) { renderCbzPage(Math.max(0, curIndex - step)); } }); }
                if (tapNext) { tapNext.addEventListener('click', function () { if (curIndex + step < total) { renderCbzPage(curIndex + step); } }); }
            }

            footerEl.hidden = false;
            var stepVal = prefs.comicMode === 'spread' ? 2 : 1;
            footerEl.innerHTML = ''
                + '<button type="button" class="bfx-br-nav-btn" id="bfx-br-cprev" aria-label="Previous page"' + (curIndex <= 0 ? ' disabled' : '') + '>' + icon('chevronLeft') + '<span>Prev</span></button>'
                + '<div class="bfx-br-fprog">'
                + '  <input type="range" class="bfx-br-scrubber" id="bfx-br-cscrub" min="0" max="' + Math.max(0, total - 1) + '" value="' + curIndex + '" aria-label="Jump to page" />'
                + '  <span class="bfx-br-ftxt">' + (curIndex + 1) + ' / ' + total + '</span>'
                + '</div>'
                + '<button type="button" class="bfx-br-nav-btn is-primary" id="bfx-br-cnext" aria-label="Next page"' + (curIndex + stepVal >= total ? ' disabled' : '') + '><span>Next</span>' + icon('chevronRight') + '</button>';
            var cp = footerEl.querySelector('#bfx-br-cprev');
            var cn = footerEl.querySelector('#bfx-br-cnext');
            var cs = footerEl.querySelector('#bfx-br-cscrub');
            if (cp) { cp.addEventListener('click', function () { if (curIndex > 0) { renderCbzPage(Math.max(0, curIndex - stepVal)); } }); }
            if (cn) { cn.addEventListener('click', function () { if (curIndex + stepVal < total) { renderCbzPage(curIndex + stepVal); } }); }
            if (cs) { cs.addEventListener('change', function () { renderCbzPage(parseInt(cs.value, 10) || 0); }); }
        }

        stageEl.addEventListener('touchstart', function (ev) {
            if (ev.touches && ev.touches.length === 1) {
                touchStartX = ev.touches[0].clientX;
                touchStartY = ev.touches[0].clientY;
            }
        }, { passive: true });
        stageEl.addEventListener('touchend', function (ev) {
            if (touchStartX === null || !manifest || !manifest.supportedInline || !ev.changedTouches || !ev.changedTouches.length) {
                touchStartX = null;
                touchStartY = null;
                return;
            }
            var dx = ev.changedTouches[0].clientX - touchStartX;
            var dy = ev.changedTouches[0].clientY - (touchStartY !== null ? touchStartY : ev.changedTouches[0].clientY);
            touchStartX = null;
            touchStartY = null;
            if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.85) { return; }
            if (manifest.format === 'epub') {
                turnEpubPage(dx < 0 ? 1 : -1);
            } else if (manifest.format === 'cbz' && prefs.comicMode !== 'vertical') {
                var step = prefs.comicMode === 'spread' ? 2 : 1;
                if (dx < 0 && curIndex + step < manifest.pageCount) { renderCbzPage(curIndex + step); }
                else if (dx > 0 && curIndex > 0) { renderCbzPage(Math.max(0, curIndex - step)); }
            }
        }, { passive: true });

        apiFetch('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Manifest' + profQs)
            .then(function (res) {
                if (closed) { return; }
                manifest = res || {};
                if (manifest.title) {
                    titleEl.textContent = manifest.title;
                }
                if (!manifest.supportedInline) {
                    progLbl.textContent = String(manifest.format || 'book').toUpperCase();
                    var canDl = typeof canUserDownloadItem === 'function' && canUserDownloadItem(bookItem);
                    stageEl.innerHTML = ''
                        + '<div class="bfx-br-unsupported">'
                        + '  <div class="bfx-br-unsup-ico">' + icon('book') + '</div>'
                        + '  <h3>Inline Reader Unavailable for ' + escapeHtml(String(manifest.format || 'this format').toUpperCase()) + '</h3>'
                        + '  <p>' + escapeHtml(manifest.unsupportedReason || 'Open this title in Jellyfin\'s native reader or download it.') + '</p>'
                        + '  <div class="bfx-br-unsup-btns">'
                        + '    <button type="button" class="streamflix-primary-btn" id="bfx-br-open-native-alt">' + iconLabel('externalLink', 'Open in Jellyfin') + '</button>'
                        + (canDl ? '    <button type="button" class="streamflix-ghost-btn" id="bfx-br-dl-alt">' + iconLabel('download', 'Download File') + '</button>' : '')
                        + '  </div>'
                        + '</div>';
                    var nAlt = stageEl.querySelector('#bfx-br-open-native-alt');
                    if (nAlt) { nAlt.addEventListener('click', function () { closeReader(); if (typeof nativeFallbackFn === 'function') { nativeFallbackFn(); } }); }
                    var dAlt = stageEl.querySelector('#bfx-br-dl-alt');
                    if (dAlt) { dAlt.addEventListener('click', function () { if (typeof triggerDirectMediaDownload === 'function') { triggerDirectMediaDownload(bookItem || { Id: itemId }); } }); }
                    return;
                }

                if (manifest.format === 'epub') {
                    tocBtn.style.display = '';
                    bmBtn.style.display = '';
                    focusBtn.style.display = '';
                    styleBtn.style.display = '';
                    var resumeTarget = (typeof savedPos.pageRatio === 'number' && !isNaN(savedPos.pageRatio))
                        ? { ratio: savedPos.pageRatio }
                        : 'start';
                    loadEpubChapter(curIndex, resumeTarget);
                    return;
                }

                if (manifest.format === 'cbz') {
                    styleBtn.style.display = '';
                    styleBtn.innerHTML = icon('sliders') + '<span>Layout</span>';
                    renderCbzPage(curIndex);
                    return;
                }

                if (manifest.format === 'pdf') {
                    progLbl.textContent = 'PDF Document';
                    fetchAuthenticatedBlobUrl('/StreamFlix/Books/' + encodeURIComponent(itemId) + '/Pdf' + profQs, sessionBlobs, { signal: readerAbort ? readerAbort.signal : null, isStale: isReaderClosed })
                        .then(function (pdfUrl) {
                            if (!pdfUrl) { return; }
                            stageEl.innerHTML = '<iframe class="bfx-br-pdf-frame" src="' + escapeHtml(pdfUrl) + '" title="' + escapeHtml(manifest.title || bookTitle) + '"></iframe>';
                            if (typeof syncServerPlaybackPosition === 'function') {
                                syncServerPlaybackPosition(itemId, 10000000, false);
                            }
                        })
                        .catch(function () {
                            if (closed) { return; }
                            stageEl.innerHTML = '<div class="bfx-br-unsupported"><p>Could not load PDF inline. Use the Native button above to open it in Jellyfin.</p></div>';
                        });
                }
            })
            .catch(function () {
                if (closed) { return; }
                progLbl.textContent = 'Unavailable';
                stageEl.innerHTML = ''
                    + '<div class="bfx-br-unsupported">'
                    + '  <h3>Could not open book inline</h3>'
                    + '  <p>You can still open this book in Jellyfin\'s native reader.</p>'
                    + '  <button type="button" class="streamflix-primary-btn" id="bfx-br-err-native">' + iconLabel('externalLink', 'Open in Jellyfin') + '</button>'
                    + '</div>';
                var errN = stageEl.querySelector('#bfx-br-err-native');
                if (errN) { errN.addEventListener('click', function () { closeReader(); if (typeof nativeFallbackFn === 'function') { nativeFallbackFn(); } }); }
            });
    }

    /* ======================================================================
       2. FULL MUSIC & AUDIOBOOKS HUB + ALBUM & ARTIST DETAIL MODALS
       ====================================================================== */
    function ensureMusicHubDataLoaded(forceRefresh) {
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token || isMediaHubRestrictedSession()) {
            return;
        }
        var mh = state.mediaHub;
        var scopeKey = normalizeGuid(auth.userId) + ':' + normalizeGuid(mh.musicParentId || '');
        if (!forceRefresh && (mh.musicLoadedFor === scopeKey || (mh.musicLoading && mh.musicLoadingFor === scopeKey))) {
            return;
        }
        var seq = ++mediaHubReqSeq.music;
        mh.musicLoading = true;
        mh.musicLoadingFor = scopeKey;
        var uid = encodeURIComponent(auth.userId);
        var pQs = mh.musicParentId ? ('ParentId=' + encodeURIComponent(mh.musicParentId) + '&') : '';

        var pAlbums = fetchUserItems(uid, pQs + 'Recursive=true&IncludeItemTypes=MusicAlbum&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=100&Fields=Overview,Genres,PrimaryImageAspectRatio,DateCreated');
        var pArtists = apiFetch('/Artists/AlbumArtists?userId=' + uid + (mh.musicParentId ? ('&ParentId=' + encodeURIComponent(mh.musicParentId)) : '') + '&Limit=100&SortBy=SortName&SortOrder=Ascending&Fields=Overview,Genres,PrimaryImageAspectRatio')
            .catch(function () {
                return fetchUserItems(uid, pQs + 'Recursive=true&IncludeItemTypes=MusicArtist&SortBy=SortName&SortOrder=Ascending&Limit=100&Fields=Overview,Genres,PrimaryImageAspectRatio');
            });
        var pSongs = fetchUserItems(uid, pQs + 'Recursive=true&IncludeItemTypes=Audio&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=120&Fields=Genres,PrimaryImageAspectRatio,DateCreated');
        var pAudiobooks = fetchUserItems(uid, pQs + 'Recursive=true&IncludeItemTypes=AudioBook&SortBy=SortName&SortOrder=Ascending&Limit=100&Fields=Overview,Genres,PrimaryImageAspectRatio,Chapters');

        var settleMusic = function (arr) {
            if (seq !== mediaHubReqSeq.music) { return; }
            mh.musicLoading = false;
            if (!isMediaHubUserCurrent(auth.userId)) { return; }
            mh.musicLoadedFor = scopeKey;
            if (arr) {
                mh.albums = (arr[0] && Array.isArray(arr[0].Items)) ? arr[0].Items : [];
                mh.artists = (arr[1] && Array.isArray(arr[1].Items)) ? arr[1].Items : [];
                mh.songs = (arr[2] && Array.isArray(arr[2].Items)) ? arr[2].Items : [];
                mh.audiobooks = (arr[3] && Array.isArray(arr[3].Items)) ? arr[3].Items : [];
                if (mh.albums.length === 0 && mh.audiobooks.length > 0 && mh.musicTab === 'albums') {
                    mh.musicTab = 'audiobooks';
                }
            }
            if (state.activeCategory === 'music') {
                renderCinemaHubContents();
            }
        };
        Promise.all([pAlbums, pArtists, pSongs, pAudiobooks])
            .then(settleMusic, function () { settleMusic(null); });
        ensureUserPlaylistsLoaded(false);
    }

    function buildMusicSquareCardHtml(item, kind) {
        var isArtist = kind === 'artist';
        var artUrl = getItemPosterUrl(item, 360)
            || ((item.AlbumId && item.AlbumPrimaryImageTag) ? buildItemImageUrl(item.AlbumId, 'Primary', 360, item.AlbumPrimaryImageTag) : '');
        var sub = isArtist
            ? ((Array.isArray(item.Genres) && item.Genres.length) ? item.Genres.slice(0, 2).join(' · ') : 'Artist')
            : (item.Type === 'AudioBook'
                ? ([Array.isArray(item.Artists) && item.Artists.length ? item.Artists.join(', ') : (item.AlbumArtist || ''), formatRuntimeTicks(item.RunTimeTicks)].filter(Boolean).join(' · ') || 'Audiobook')
                : ([item.AlbumArtist || (Array.isArray(item.Artists) && item.Artists[0]) || '', item.ProductionYear ? String(item.ProductionYear) : ''].filter(Boolean).join(' · ') || 'Album'));
        var resumePct = (item.UserData && !item.UserData.Played && item.UserData.PlayedPercentage)
            ? Math.min(100, Math.max(2, Math.round(item.UserData.PlayedPercentage)))
            : 0;
        return ''
            + '<div class="bfx-mh-card' + (isArtist ? ' is-artist' : '') + '" tabindex="0" role="' + (isArtist ? 'button' : 'group') + '" aria-label="' + escapeHtml(item.Name || 'Untitled') + '" data-mh-kind="' + escapeHtml(kind) + '" data-mh-id="' + escapeHtml(item.Id) + '">'
            + '  <div class="bfx-mh-art-wrap' + (isArtist ? ' is-round' : '') + '">'
            + (artUrl
                ? '    <img loading="lazy" src="' + escapeHtml(artUrl) + '" alt="' + escapeHtml(item.Name || '') + '" data-bfx-img="fade" />'
                : '    <div class="bfx-mh-art-fallback">' + icon(item.Type === 'AudioBook' ? 'headphones' : (isArtist ? 'user' : 'music')) + '</div>')
            + (!isArtist ? '    <button type="button" class="bfx-mh-play-fab" data-mh-play="' + escapeHtml(item.Id) + '" title="Play" aria-label="Play ' + escapeHtml(item.Name || '') + '">' + icon('play') + '</button>' : '')
            + (resumePct > 0 ? '<div class="bfx-mh-prog"><span style="width:' + resumePct + '%;"></span></div>' : '')
            + '  </div>'
            + '  <div class="bfx-mh-name">' + escapeHtml(item.Name || 'Untitled') + '</div>'
            + '  <div class="bfx-mh-sub">' + escapeHtml(sub) + '</div>'
            + '</div>';
    }

    function buildAudioTrackRowHtml(track, idx, opts) {
        opts = opts || {};
        var artistStr = (Array.isArray(track.Artists) && track.Artists.length ? track.Artists.join(', ') : (track.AlbumArtist || ''));
        var durStr = formatRuntimeTicks(track.RunTimeTicks);
        var artUrl = opts.showArt ? (getItemPosterUrl(track, 120) || ((track.AlbumId && track.AlbumPrimaryImageTag) ? buildItemImageUrl(track.AlbumId, 'Primary', 120, track.AlbumPrimaryImageTag) : '')) : '';
        var trackNum = (opts.useTrackNumber && track.IndexNumber) ? track.IndexNumber : (idx + 1);
        var canPl = canManagePlaylists();
        return ''
            + '<div class="bfx-trk-row" data-trk-id="' + escapeHtml(track.Id) + '" data-trk-idx="' + idx + '">'
            + '  <button type="button" class="bfx-trk-main" data-trk-play="' + idx + '">'
            + '    <span class="bfx-trk-num">' + trackNum + '</span>'
            + (opts.showArt
                ? ('    <span class="bfx-trk-thumb">' + (artUrl ? ('<img loading="lazy" src="' + escapeHtml(artUrl) + '" alt="" />') : icon('music')) + '</span>')
                : '')
            + '    <span class="bfx-trk-copy">'
            + '      <span class="bfx-trk-title">' + escapeHtml(track.Name || 'Untitled Track') + '</span>'
            + '      <span class="bfx-trk-sub">' + escapeHtml([artistStr, opts.showAlbum ? (track.Album || '') : ''].filter(Boolean).join(' · ')) + '</span>'
            + '    </span>'
            + '  </button>'
            + '  <div class="bfx-trk-actions">'
            + (durStr ? '<span class="bfx-trk-dur">' + escapeHtml(durStr) + '</span>' : '')
            + '    <button type="button" class="bfx-trk-act" data-trk-queue="' + idx + '" title="Add to queue" aria-label="Add to queue">' + icon('listMusic') + '</button>'
            + (canPl ? '<button type="button" class="bfx-trk-act" data-trk-pl="' + idx + '" title="Add to playlist" aria-label="Add to playlist">' + icon('plus') + '</button>' : '')
            + '  </div>'
            + '</div>';
    }

    function buildMusicHubHtml() {
        ensureMusicHubDataLoaded(false);
        var mh = state.mediaHub;
        var q = String(mh.musicFilter || '').trim().toLowerCase();
        var matchQ = function (it) {
            if (!q) { return true; }
            var hay = [it.Name, it.Album, it.AlbumArtist, Array.isArray(it.Artists) ? it.Artists.join(' ') : ''].filter(Boolean).join(' ').toLowerCase();
            return hay.indexOf(q) !== -1;
        };
        var musicViews = getHubViewsByCollectionTypes(['music', 'audiobooks']);
        var nativeView = musicViews.filter(function (v) { return normalizeGuid(v.Id) === normalizeGuid(mh.musicParentId || ''); })[0] || musicViews[0] || null;
        var nativeHref = nativeView ? buildNativeLibraryHash(nativeView) : '';
        var audioPlaylists = (mh.playlists || []).filter(function (pl) {
            return pl && (!pl.MediaType || String(pl.MediaType).toLowerCase() === 'audio');
        });
        var tabs = [
            { id: 'albums', label: 'Albums', count: mh.albums.length },
            { id: 'artists', label: 'Artists', count: mh.artists.length },
            { id: 'songs', label: 'Songs', count: mh.songs.length }
        ];
        if (mh.audiobooks.length > 0 || musicViews.some(function (v) { return String(v.CollectionType || '').toLowerCase() === 'audiobooks'; })) {
            tabs.push({ id: 'audiobooks', label: 'Audiobooks', count: mh.audiobooks.length });
        }
        tabs.push({ id: 'playlists', label: 'Playlists', count: audioPlaylists.length });

        var activeTab = mh.musicTab || 'albums';
        var headerHtml = ''
            + '<section class="streamflix-row bfx-mh-header-sec" data-row-id="music-hub-header">'
            + '  <div class="bfx-ltv-header">'
            + '    <div class="bfx-ltv-head-left">'
            + '      <div class="bfx-ltv-title-row">'
            + '        <span class="bfx-ltv-live-pill is-lg bfx-mh-badge">' + icon('music') + '<span>MUSIC &amp; AUDIO</span></span>'
            + '        <h2 class="streamflix-row-title">Music &amp; Audiobooks</h2>'
            + '      </div>'
            + '      <div class="streamflix-FilterPills bfx-ltv-subpills" role="tablist">'
            + tabs.map(function (t) {
                return '<button type="button" class="streamflix-pill' + (activeTab === t.id ? ' active' : '') + '" data-music-tab="' + t.id + '">'
                    + escapeHtml(t.label) + (t.count > 0 ? (' <span class="bfx-sp-pill-cnt">' + t.count + '</span>') : '')
                    + '</button>';
            }).join('')
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-mh-head-tools">'
            + '      <input type="search" id="bfx-mh-filter-input" class="streamflix-input bfx-mh-filter" placeholder="Filter music…" value="' + escapeHtml(mh.musicFilter || '') + '" aria-label="Filter music" />'
            + (canManagePlaylists() ? '<button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-mh-new-pl">' + icon('plus') + '<span>New Playlist</span></button>' : '')
            + (nativeHref ? '<button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-native-lib-href="' + escapeHtml(nativeHref) + '">' + icon('externalLink') + '<span>Jellyfin View</span></button>' : '')
            + '    </div>'
            + '  </div>'
            + '</section>';

        if (mh.musicLoading && !mh.albums.length && !mh.artists.length && !mh.songs.length && !mh.audiobooks.length) {
            return headerHtml + '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading Music &amp; Audiobooks…</span></div>';
        }

        var bodyHtml = '';
        if (activeTab === 'albums') {
            var albums = mh.albums.filter(matchQ);
            bodyHtml = albums.length > 0
                ? '<section class="streamflix-row streamflix-row-grid"><div class="bfx-mh-grid">' + albums.map(function (al) { return buildMusicSquareCardHtml(al, 'album'); }).join('') + '</div></section>'
                : buildEmptyStateHtml('music', 'No albums found', q ? 'Try a different filter above.' : 'Add a Music library in Jellyfin to browse albums and tracks here.');
        } else if (activeTab === 'artists') {
            var artists = mh.artists.filter(matchQ);
            bodyHtml = artists.length > 0
                ? '<section class="streamflix-row streamflix-row-grid"><div class="bfx-mh-grid is-artists">' + artists.map(function (ar) { return buildMusicSquareCardHtml(ar, 'artist'); }).join('') + '</div></section>'
                : buildEmptyStateHtml('user', 'No artists found', 'Artists from your Jellyfin music library appear here.');
        } else if (activeTab === 'songs') {
            var songs = mh.songs.filter(matchQ);
            bodyHtml = songs.length > 0
                ? '<section class="streamflix-row">'
                    + '<div class="bfx-mh-trk-bar">'
                    + '  <button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-mh-songs-play">' + iconLabel('play', 'Play All') + '</button>'
                    + '  <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-mh-songs-shuffle">' + iconLabel('shuffle', 'Shuffle') + '</button>'
                    + '</div>'
                    + '<div class="bfx-trk-list">' + songs.map(function (s, i) { return buildAudioTrackRowHtml(s, i, { showArt: true, showAlbum: true }); }).join('') + '</div>'
                    + '</section>'
                : buildEmptyStateHtml('music', 'No songs found', 'Songs in your Music library appear here.');
        } else if (activeTab === 'audiobooks') {
            var books = mh.audiobooks.filter(matchQ);
            bodyHtml = books.length > 0
                ? '<section class="streamflix-row streamflix-row-grid"><div class="bfx-mh-grid">' + books.map(function (ab) { return buildMusicSquareCardHtml(ab, 'audiobook'); }).join('') + '</div></section>'
                : buildEmptyStateHtml('headphones', 'No audiobooks found', 'Add an Audiobooks library in Jellyfin to listen with chapters & bookmarks.');
        } else if (activeTab === 'playlists') {
            var pls = audioPlaylists.filter(matchQ);
            bodyHtml = pls.length > 0
                ? '<section class="streamflix-row streamflix-row-grid"><div class="bfx-mh-grid">' + pls.map(buildPlaylistCardHtml).join('') + '</div></section>'
                : buildEmptyStateHtml('listMusic', 'No audio playlists yet', 'Create a playlist or save your current queue from the mini-player.');
        }

        return headerHtml + bodyHtml;
    }

    function bindMusicHubInteractive(scope) {
        if (!scope || state.activeCategory !== 'music') { return; }
        var mh = state.mediaHub;
        Array.prototype.forEach.call(scope.querySelectorAll('[data-music-tab]'), function (btn) {
            btn.addEventListener('click', function () {
                mh.musicTab = btn.getAttribute('data-music-tab') || 'albums';
                renderCinemaHubContents();
            });
        });
        var fInput = scope.querySelector('#bfx-mh-filter-input');
        if (fInput) {
            fInput.addEventListener('input', function () {
                mh.musicFilter = fInput.value || '';
                renderCinemaHubContents();
                var reFocus = document.getElementById('bfx-mh-filter-input');
                if (reFocus) {
                    try {
                        reFocus.focus();
                        reFocus.setSelectionRange(reFocus.value.length, reFocus.value.length);
                    } catch (eF) {}
                }
            });
        }
        var newPlBtn = scope.querySelector('#bfx-mh-new-pl');
        if (newPlBtn) {
            newPlBtn.addEventListener('click', function () {
                openAddToPlaylistModal([], { defaultMediaType: 'Audio' });
            });
        }

        var q = String(mh.musicFilter || '').trim().toLowerCase();
        var matchQ = function (it) {
            if (!q) { return true; }
            var hay = [it.Name, it.Album, it.AlbumArtist, Array.isArray(it.Artists) ? it.Artists.join(' ') : ''].filter(Boolean).join(' ').toLowerCase();
            return hay.indexOf(q) !== -1;
        };
        var itemById = Object.create(null);
        mh.albums.concat(mh.artists, mh.audiobooks, mh.playlists).forEach(function (it) {
            if (it && it.Id) { itemById[it.Id] = it; }
        });

        Array.prototype.forEach.call(scope.querySelectorAll('[data-mh-play]'), function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var it = itemById[btn.getAttribute('data-mh-play')];
                if (it) { playStreamFlixAudioItem(it); }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-mh-kind]'), function (card) {
            var openCard = function () {
                var kind = card.getAttribute('data-mh-kind');
                var it = itemById[card.getAttribute('data-mh-id')];
                if (!it) { return; }
                if (kind === 'album') { openMusicAlbumDetailModal(it); }
                else if (kind === 'artist') { openMusicArtistDetailModal(it); }
                else if (kind === 'audiobook') {
                    playStreamFlixAudioItem(it);
                    audioMiniState.drawerTab = 'chapters';
                    audioMiniState.drawerOpen = true;
                    renderAudioMiniPlayerBar();
                }
            };
            card.addEventListener('click', openCard);
            card.addEventListener('keydown', function (ev) {
                if (ev.target !== card) { return; }
                if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openCard(); }
            });
        });

        var visibleSongs = mh.songs.filter(matchQ);
        var playAllSongs = scope.querySelector('#bfx-mh-songs-play');
        if (playAllSongs) {
            playAllSongs.addEventListener('click', function () { playStreamFlixAudioQueue(visibleSongs, 0, { shuffle: false }); });
        }
        var shufAllSongs = scope.querySelector('#bfx-mh-songs-shuffle');
        if (shufAllSongs) {
            shufAllSongs.addEventListener('click', function () { playStreamFlixAudioQueue(visibleSongs, 0, { shuffle: true }); });
        }
        bindTrackListRows(scope, visibleSongs);
        bindPlaylistCardsInScope(scope);
    }

    function bindTrackListRows(scope, tracks) {
        Array.prototype.forEach.call(scope.querySelectorAll('[data-trk-play]'), function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(btn.getAttribute('data-trk-play'), 10);
                if (!isNaN(idx) && tracks[idx]) {
                    playStreamFlixAudioQueue(tracks, idx, { shuffle: false });
                }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-trk-queue]'), function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var idx = parseInt(btn.getAttribute('data-trk-queue'), 10);
                if (!isNaN(idx) && tracks[idx]) {
                    enqueueStreamFlixAudioItem(tracks[idx]);
                }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-trk-pl]'), function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var idx = parseInt(btn.getAttribute('data-trk-pl'), 10);
                if (!isNaN(idx) && tracks[idx]) {
                    openAddToPlaylistModal([tracks[idx]], { defaultMediaType: 'Audio' });
                }
            });
        });
    }

    function openMusicAlbumDetailModal(album) {
        if (!album || !album.Id) { return; }
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token) { return; }
        var artUrl = getItemPosterUrl(album, 480);
        var artistName = album.AlbumArtist || (Array.isArray(album.Artists) && album.Artists[0]) || '';
        var artistId = (Array.isArray(album.AlbumArtists) && album.AlbumArtists[0] && album.AlbumArtists[0].Id) || '';
        var subMeta = [album.ProductionYear ? String(album.ProductionYear) : '', formatRuntimeTicks(album.RunTimeTicks), (Array.isArray(album.Genres) && album.Genres[0]) || ''].filter(Boolean).join(' · ');

        var modal = openModal(
            '<div class="bfx-mh-modal">'
            + '  <button type="button" class="streamflix-detail-close bfx-mh-modal-close" id="bfx-al-close" aria-label="Close">' + icon('close') + '</button>'
            + '  <div class="bfx-mh-modal-head">'
            + '    <div class="bfx-mh-modal-cover">' + (artUrl ? ('<img src="' + escapeHtml(artUrl) + '" alt="" />') : icon('music')) + '</div>'
            + '    <div class="bfx-mh-modal-info">'
            + '      <div class="bfx-mh-modal-kicker">ALBUM</div>'
            + '      <h2 class="bfx-mh-modal-title">' + escapeHtml(album.Name || 'Album') + '</h2>'
            + (artistName ? ('      <div class="bfx-mh-modal-artist">' + (artistId ? ('<button type="button" class="bfx-inline-credit-link" id="bfx-al-artist-btn">' + escapeHtml(artistName) + '</button>') : escapeHtml(artistName)) + '</div>') : '')
            + (subMeta ? ('      <div class="bfx-mh-modal-meta">' + escapeHtml(subMeta) + '</div>') : '')
            + '      <div class="bfx-mh-modal-actions">'
            + '        <button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-al-play">' + iconLabel('play', 'Play') + '</button>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-al-shuffle">' + iconLabel('shuffle', 'Shuffle') + '</button>'
            + (canManagePlaylists() ? '        <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-al-pl">' + iconLabel('plus', 'Add to Playlist') + '</button>' : '')
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + (album.Overview ? ('  <p class="bfx-mh-modal-overview">' + escapeHtml(album.Overview) + '</p>') : '')
            + '  <div class="bfx-mh-modal-body" id="bfx-al-tracks"><div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading tracks…</span></div></div>'
            + '</div>',
            { className: 'streamflix-modal-lg' }
        );

        var loadedTracks = [];
        var alCloseBtn = modal.modal.querySelector('#bfx-al-close');
        if (alCloseBtn) { alCloseBtn.addEventListener('click', function () { modal.close(); }); }
        var artistBtn = modal.modal.querySelector('#bfx-al-artist-btn');
        if (artistBtn && artistId) {
            artistBtn.addEventListener('click', function () {
                modal.close();
                openMusicArtistDetailModal({ Id: artistId, Name: artistName });
            });
        }
        modal.modal.querySelector('#bfx-al-play').addEventListener('click', function () {
            if (loadedTracks.length) { playStreamFlixAudioQueue(loadedTracks, 0, { shuffle: false }); }
            else { playStreamFlixAudioItem(album); }
        });
        modal.modal.querySelector('#bfx-al-shuffle').addEventListener('click', function () {
            if (loadedTracks.length) { playStreamFlixAudioQueue(loadedTracks, 0, { shuffle: true }); }
        });
        var alPlBtn = modal.modal.querySelector('#bfx-al-pl');
        if (alPlBtn) {
            alPlBtn.addEventListener('click', function () {
                if (loadedTracks.length) { openAddToPlaylistModal(loadedTracks, { defaultMediaType: 'Audio' }); }
            });
        }

        fetchUserItems(encodeURIComponent(auth.userId), 'ParentId=' + encodeURIComponent(album.Id) + '&Recursive=true&IncludeItemTypes=Audio&SortBy=ParentIndexNumber,IndexNumber,SortName&SortOrder=Ascending&Limit=200&Fields=Genres,PrimaryImageAspectRatio')
            .then(function (res) {
                if (modal.isClosed()) { return; }
                loadedTracks = (res && Array.isArray(res.Items)) ? res.Items : [];
                var host = modal.modal.querySelector('#bfx-al-tracks');
                if (!host) { return; }
                if (!loadedTracks.length) {
                    host.innerHTML = '<div class="bfx-mp-drawer-empty">No tracks found in this album.</div>';
                    return;
                }
                host.innerHTML = '<div class="bfx-trk-list">' + loadedTracks.map(function (t, i) {
                    return buildAudioTrackRowHtml(t, i, { showArt: false, showAlbum: false, useTrackNumber: true });
                }).join('') + '</div>';
                bindTrackListRows(host, loadedTracks);
            })
            .catch(function () {});
    }

    function openMusicArtistDetailModal(artist) {
        if (!artist || !artist.Id) { return; }
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token) { return; }
        var artUrl = getItemPosterUrl(artist, 420);
        var modal = openModal(
            '<div class="bfx-mh-modal">'
            + '  <button type="button" class="streamflix-detail-close bfx-mh-modal-close" id="bfx-ar-close" aria-label="Close">' + icon('close') + '</button>'
            + '  <div class="bfx-mh-modal-head">'
            + '    <div class="bfx-mh-modal-cover is-round">' + (artUrl ? ('<img src="' + escapeHtml(artUrl) + '" alt="" />') : icon('user')) + '</div>'
            + '    <div class="bfx-mh-modal-info">'
            + '      <div class="bfx-mh-modal-kicker">ARTIST</div>'
            + '      <h2 class="bfx-mh-modal-title">' + escapeHtml(artist.Name || 'Artist') + '</h2>'
            + '      <div class="bfx-mh-modal-actions">'
            + '        <button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-ar-play">' + iconLabel('play', 'Play All') + '</button>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-ar-shuffle">' + iconLabel('shuffle', 'Shuffle') + '</button>'
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <p class="bfx-mh-modal-overview" id="bfx-ar-bio"' + (artist.Overview ? '' : ' style="display:none;"') + '>' + escapeHtml(artist.Overview || '') + '</p>'
            + '  <div class="bfx-mh-modal-body" id="bfx-ar-body"><div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading discography…</span></div></div>'
            + '</div>',
            { className: 'streamflix-modal-lg' }
        );

        var uid = encodeURIComponent(auth.userId);
        var topTracks = [];
        var arCloseBtn = modal.modal.querySelector('#bfx-ar-close');
        if (arCloseBtn) { arCloseBtn.addEventListener('click', function () { modal.close(); }); }
        modal.modal.querySelector('#bfx-ar-play').addEventListener('click', function () {
            if (topTracks.length) { playStreamFlixAudioQueue(topTracks, 0, { shuffle: false }); }
        });
        modal.modal.querySelector('#bfx-ar-shuffle').addEventListener('click', function () {
            if (topTracks.length) { playStreamFlixAudioQueue(topTracks, 0, { shuffle: true }); }
        });

        var pDetail = typeof fetchFullItemDetails === 'function' ? fetchFullItemDetails(artist.Id).catch(function () { return null; }) : Promise.resolve(null);
        var pAlbums = fetchUserItems(uid, 'AlbumArtistIds=' + encodeURIComponent(artist.Id) + '&Recursive=true&IncludeItemTypes=MusicAlbum&SortBy=ProductionYear,SortName&SortOrder=Descending&Limit=50&Fields=Overview,Genres,PrimaryImageAspectRatio');
        var pTracks = fetchUserItems(uid, 'ArtistIds=' + encodeURIComponent(artist.Id) + '&Recursive=true&IncludeItemTypes=Audio&SortBy=PlayCount,SortName&SortOrder=Descending&Limit=30&Fields=Genres,PrimaryImageAspectRatio');

        Promise.all([pDetail, pAlbums, pTracks]).then(function (arr) {
            if (modal.isClosed()) { return; }
            var fullAr = arr[0];
            var bioEl = modal.modal.querySelector('#bfx-ar-bio');
            if (bioEl && fullAr && fullAr.Overview) {
                bioEl.textContent = fullAr.Overview;
                bioEl.style.display = '';
            }
            var albums = (arr[1] && Array.isArray(arr[1].Items)) ? arr[1].Items : [];
            topTracks = (arr[2] && Array.isArray(arr[2].Items)) ? arr[2].Items : [];
            var host = modal.modal.querySelector('#bfx-ar-body');
            if (!host) { return; }
            var html = '';
            if (albums.length > 0) {
                html += '<h3 class="bfx-mh-sec-title">Albums (' + albums.length + ')</h3>'
                    + '<div class="bfx-mh-grid is-compact">' + albums.map(function (al) { return buildMusicSquareCardHtml(al, 'album'); }).join('') + '</div>';
            }
            if (topTracks.length > 0) {
                html += '<h3 class="bfx-mh-sec-title">Top Tracks</h3>'
                    + '<div class="bfx-trk-list">' + topTracks.slice(0, 15).map(function (t, i) { return buildAudioTrackRowHtml(t, i, { showArt: true, showAlbum: true }); }).join('') + '</div>';
            }
            if (!html) {
                html = '<div class="bfx-mp-drawer-empty">No albums or songs found for this artist.</div>';
            }
            host.innerHTML = html;
            var alMap = Object.create(null);
            albums.forEach(function (al) { if (al && al.Id) { alMap[al.Id] = al; } });
            Array.prototype.forEach.call(host.querySelectorAll('[data-mh-play]'), function (btn) {
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var al = alMap[btn.getAttribute('data-mh-play')];
                    if (al) { playStreamFlixAudioItem(al); }
                });
            });
            Array.prototype.forEach.call(host.querySelectorAll('[data-mh-kind="album"]'), function (c) {
                var openArtistAlbum = function () {
                    var al = alMap[c.getAttribute('data-mh-id')];
                    if (al) { modal.close(); openMusicAlbumDetailModal(al); }
                };
                c.addEventListener('click', openArtistAlbum);
                c.addEventListener('keydown', function (ev) {
                    if (ev.target !== c) { return; }
                    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openArtistAlbum(); }
                });
            });
            bindTrackListRows(host, topTracks.slice(0, 15));
        }).catch(function () {});
    }

    /* ======================================================================
       3. PHOTOS & HOME VIDEOS GALLERY + FULLSCREEN LIGHTBOX (#bfx-photo-lightbox)
       ====================================================================== */
    function ensurePhotosHubDataLoaded(forceRefresh) {
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token || isMediaHubRestrictedSession()) {
            return;
        }
        var mh = state.mediaHub;
        var photoViews = getHubViewsByCollectionTypes(['photos', 'homevideos']);
        if (!mh.photosParentId && photoViews.length > 0) {
            mh.photosParentId = photoViews[0].Id;
            mh.photosTrail = [{ id: photoViews[0].Id, name: photoViews[0].Name || 'Photos' }];
        }
        var activePid = mh.photosParentId || '';
        var scopeKey = normalizeGuid(auth.userId) + ':' + normalizeGuid(activePid);
        if (!forceRefresh && (mh.photosLoadedFor === scopeKey || (mh.photosLoading && mh.photosLoadingFor === scopeKey))) {
            return;
        }
        var seq = ++mediaHubReqSeq.photos;
        mh.photosLoading = true;
        mh.photosLoadingFor = scopeKey;
        var uid = encodeURIComponent(auth.userId);
        var qs = (activePid ? ('ParentId=' + encodeURIComponent(activePid) + '&') : 'Recursive=true&IncludeItemTypes=Photo,PhotoAlbum,Video&')
            + 'SortBy=IsFolder,PremiereDate,DateCreated,SortName&SortOrder=Descending&Limit=200&Fields=Overview,PrimaryImageAspectRatio,DateCreated,ChildCount';

        var settlePhotos = function (res) {
            if (seq !== mediaHubReqSeq.photos) { return; }
            mh.photosLoading = false;
            if (!isMediaHubUserCurrent(auth.userId)) { return; }
            mh.photosLoadedFor = scopeKey;
            if (res) {
                mh.photosItems = Array.isArray(res.Items) ? res.Items : [];
            }
            if (state.activeCategory === 'photos') {
                renderCinemaHubContents();
            }
        };
        fetchUserItems(uid, qs).then(settlePhotos, function () { settlePhotos(null); });
    }

    function buildPhotosHubHtml() {
        ensurePhotosHubDataLoaded(false);
        var mh = state.mediaHub;
        var photoViews = getHubViewsByCollectionTypes(['photos', 'homevideos']);
        var filter = mh.photosFilter || 'all';
        var trail = Array.isArray(mh.photosTrail) && mh.photosTrail.length ? mh.photosTrail : [{ id: mh.photosParentId || '', name: 'Photos & Home Videos' }];

        var folders = [];
        var media = [];
        (mh.photosItems || []).forEach(function (it) {
            if (!it || !it.Id) { return; }
            if (it.IsFolder || it.Type === 'PhotoAlbum' || it.Type === 'Folder') {
                folders.push(it);
            } else if (it.Type === 'Photo' || it.Type === 'Video' || String(it.MediaType || '').toLowerCase() === 'photo' || String(it.MediaType || '').toLowerCase() === 'video') {
                if (filter === 'photos' && it.Type !== 'Photo' && String(it.MediaType || '').toLowerCase() !== 'photo') { return; }
                if (filter === 'videos' && it.Type !== 'Video' && String(it.MediaType || '').toLowerCase() !== 'video') { return; }
                media.push(it);
            }
        });
        var photoCount = media.filter(function (m) { return m.Type === 'Photo' || String(m.MediaType || '').toLowerCase() === 'photo'; }).length;
        var rootPid = normalizeGuid((trail[0] && trail[0].id) || mh.photosParentId || '');
        var nativeView = photoViews.filter(function (v) { return normalizeGuid(v.Id) === rootPid; })[0] || photoViews[0] || null;
        var nativeHref = nativeView ? buildNativeLibraryHash(nativeView) : '';

        var html = ''
            + '<section class="streamflix-row bfx-mh-header-sec" data-row-id="photos-hub-header">'
            + '  <div class="bfx-ltv-header">'
            + '    <div class="bfx-ltv-head-left">'
            + '      <div class="bfx-ltv-title-row">'
            + '        <span class="bfx-ltv-live-pill is-lg bfx-mh-badge">' + icon('image') + '<span>GALLERY</span></span>'
            + '        <div class="bfx-ph-crumbs">'
            + trail.map(function (tr, idx) {
                var isLast = idx === trail.length - 1;
                return (idx > 0 ? '<span class="bfx-ph-sep">/</span>' : '')
                    + '<button type="button" class="bfx-ph-crumb' + (isLast ? ' is-cur' : '') + '" data-ph-crumb="' + idx + '">' + escapeHtml(tr.name || 'Album') + '</button>';
            }).join('')
            + '        </div>'
            + '      </div>'
            + '      <div class="streamflix-FilterPills bfx-ltv-subpills">'
            + (photoViews.length > 1
                ? photoViews.map(function (pv) {
                    var isRoot = normalizeGuid(trail[0] && trail[0].id) === normalizeGuid(pv.Id);
                    return '<button type="button" class="streamflix-pill' + (isRoot ? ' active' : '') + '" data-ph-lib="' + escapeHtml(pv.Id) + '">' + escapeHtml(pv.Name || 'Photos') + '</button>';
                }).join('')
                : '')
            + '        <button type="button" class="streamflix-pill' + (filter === 'all' ? ' active' : '') + '" data-ph-filter="all">All</button>'
            + '        <button type="button" class="streamflix-pill' + (filter === 'photos' ? ' active' : '') + '" data-ph-filter="photos">Photos</button>'
            + '        <button type="button" class="streamflix-pill' + (filter === 'videos' ? ' active' : '') + '" data-ph-filter="videos">Videos</button>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-mh-head-tools">'
            + (photoCount > 0 ? '<button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-ph-slideshow">' + iconLabel('play', 'Slideshow') + '</button>' : '')
            + (nativeHref ? '<button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-native-lib-href="' + escapeHtml(nativeHref) + '">' + icon('externalLink') + '<span>Jellyfin View</span></button>' : '')
            + '    </div>'
            + '  </div>'
            + '</section>';

        if (mh.photosLoading) {
            return html + '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading gallery…</span></div>';
        }

        if (folders.length > 0) {
            html += '<section class="streamflix-row">'
                + '<h3 class="bfx-mh-sec-title">Albums &amp; Folders (' + folders.length + ')</h3>'
                + '<div class="bfx-ph-folder-grid">'
                + folders.map(function (fl) {
                    var thumb = getItemPosterUrl(fl, 420);
                    return '<button type="button" class="bfx-ph-folder" data-ph-folder="' + escapeHtml(fl.Id) + '">'
                        + '  <div class="bfx-ph-folder-art">' + (thumb ? ('<img loading="lazy" src="' + escapeHtml(thumb) + '" alt="" data-bfx-img="fade" />') : icon('folder')) + '</div>'
                        + '  <div class="bfx-ph-folder-copy">'
                        + '    <span class="bfx-ph-folder-name">' + escapeHtml(fl.Name || 'Album') + '</span>'
                        + (fl.ChildCount ? '<span class="bfx-ph-folder-cnt">' + fl.ChildCount + ' items</span>' : '')
                        + '  </div>'
                        + '</button>';
                }).join('')
                + '</div></section>';
        }

        if (media.length > 0) {
            html += '<section class="streamflix-row">'
                + '<div class="bfx-ph-grid">'
                + media.map(function (m, idx) {
                    var isVid = m.Type === 'Video' || String(m.MediaType || '').toLowerCase() === 'video';
                    var thumb = getItemPosterUrl(m, 520);
                    var dur = isVid ? formatRuntimeTicks(m.RunTimeTicks) : '';
                    return '<button type="button" class="bfx-ph-tile' + (isVid ? ' is-video' : '') + '" data-ph-idx="' + idx + '" aria-label="' + escapeHtml(m.Name || (isVid ? 'Video' : 'Photo')) + '">'
                        + (thumb
                            ? '  <img loading="lazy" src="' + escapeHtml(thumb) + '" alt="' + escapeHtml(m.Name || '') + '" data-bfx-img="fade" />'
                            : '  <span class="bfx-ph-tile-fallback">' + icon(isVid ? 'film' : 'image') + '</span>')
                        + (isVid ? '<span class="bfx-ph-vid-badge">' + icon('play') + (dur ? ('<span>' + escapeHtml(dur) + '</span>') : '') + '</span>' : '')
                        + (m.UserData && m.UserData.IsFavorite ? '<span class="bfx-ph-fav-dot" aria-label="Favorite">' + icon('star') + '</span>' : '')
                        + '</button>';
                }).join('')
                + '</div></section>';
        } else if (!folders.length) {
            html += buildEmptyStateHtml('image', 'No photos or home videos here yet', 'Add a Photos or Home Videos library in Jellyfin to browse and view slideshows.');
        }

        return html;
    }

    function bindPhotosHubInteractive(scope) {
        if (!scope || state.activeCategory !== 'photos') { return; }
        var mh = state.mediaHub;
        var filter = mh.photosFilter || 'all';
        var media = (mh.photosItems || []).filter(function (it) {
            if (!it || !it.Id || it.IsFolder || it.Type === 'PhotoAlbum' || it.Type === 'Folder') { return false; }
            var isPh = it.Type === 'Photo' || String(it.MediaType || '').toLowerCase() === 'photo';
            var isVid = it.Type === 'Video' || String(it.MediaType || '').toLowerCase() === 'video';
            if (filter === 'photos') { return isPh; }
            if (filter === 'videos') { return isVid; }
            return isPh || isVid;
        });

        Array.prototype.forEach.call(scope.querySelectorAll('[data-ph-filter]'), function (btn) {
            btn.addEventListener('click', function () {
                mh.photosFilter = btn.getAttribute('data-ph-filter') || 'all';
                renderCinemaHubContents();
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-ph-lib]'), function (btn) {
            btn.addEventListener('click', function () {
                var libId = btn.getAttribute('data-ph-lib') || '';
                var pv = getHubViewsByCollectionTypes(['photos', 'homevideos']).filter(function (v) { return v.Id === libId; })[0];
                mh.photosParentId = libId;
                mh.photosTrail = [{ id: libId, name: (pv && pv.Name) || 'Photos' }];
                mh.photosLoadedFor = '';
                renderCinemaHubContents();
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-ph-crumb]'), function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(btn.getAttribute('data-ph-crumb'), 10);
                if (!isNaN(idx) && mh.photosTrail && mh.photosTrail[idx]) {
                    mh.photosTrail = mh.photosTrail.slice(0, idx + 1);
                    mh.photosParentId = mh.photosTrail[idx].id;
                    mh.photosLoadedFor = '';
                    renderCinemaHubContents();
                }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-ph-folder]'), function (btn) {
            btn.addEventListener('click', function () {
                var fid = btn.getAttribute('data-ph-folder') || '';
                var found = (mh.photosItems || []).filter(function (x) { return x && x.Id === fid; })[0];
                if (found) {
                    mh.photosTrail = (mh.photosTrail || []).concat([{ id: found.Id, name: found.Name || 'Album' }]);
                    mh.photosParentId = found.Id;
                    mh.photosLoadedFor = '';
                    renderCinemaHubContents();
                }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-ph-idx]'), function (tile) {
            tile.addEventListener('click', function () {
                var idx = parseInt(tile.getAttribute('data-ph-idx'), 10);
                if (!isNaN(idx) && media[idx]) {
                    openPhotoLightbox(media, idx, { slideshow: false });
                }
            });
        });
        var slideBtn = scope.querySelector('#bfx-ph-slideshow');
        if (slideBtn) {
            slideBtn.addEventListener('click', function () {
                var photosOnly = media.filter(function (m) { return m.Type === 'Photo' || String(m.MediaType || '').toLowerCase() === 'photo'; });
                if (photosOnly.length > 0) {
                    openPhotoLightbox(photosOnly, 0, { slideshow: true });
                }
            });
        }
    }

    function openPhotoLightbox(items, startIdx, opts) {
        var list = Array.isArray(items) ? items.filter(function (x) { return x && x.Id; }) : [];
        if (!list.length) { return; }
        var cur = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));
        var zoomed = false;
        var showInfo = false;
        var slideshowOn = Boolean(opts && opts.slideshow);
        var slideshowTimer = null;
        var touchX = null;
        var closed = false;

        if (typeof state.activeLightboxClose === 'function') {
            try { state.activeLightboxClose(); } catch (ePrevLb) {}
        }
        var existing = document.getElementById('bfx-photo-lightbox');
        if (existing && existing.parentNode) { existing.parentNode.removeChild(existing); }

        document.body.classList.add('streamflix-modal-open');
        var lb = document.createElement('div');
        lb.id = 'bfx-photo-lightbox';
        lb.className = 'bfx-lb-overlay';
        lb.setAttribute('role', 'dialog');
        lb.setAttribute('aria-modal', 'true');
        lb.innerHTML = ''
            + '<div class="bfx-lb-top">'
            + '  <div class="bfx-lb-title" id="bfx-lb-title"></div>'
            + '  <div class="bfx-lb-tools">'
            + (list.length > 1 ? '    <button type="button" class="bfx-br-icon-btn" id="bfx-lb-slide" title="Slideshow">' + icon('play') + '<span>Slideshow</span></button>' : '')
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-lb-zoom" title="Zoom">' + icon('zoomIn') + '</button>'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-lb-fav" title="Favorite">' + icon('star') + '</button>'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-lb-info" title="Info">' + icon('info') + '</button>'
            + '    <button type="button" class="bfx-br-icon-btn" id="bfx-lb-close" aria-label="Close">' + icon('close') + '</button>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-lb-stage" id="bfx-lb-stage"></div>'
            + '<div class="bfx-lb-info-bar" id="bfx-lb-info-bar" hidden></div>'
            + (list.length > 1
                ? '<button type="button" class="bfx-lb-nav is-prev" id="bfx-lb-prev" aria-label="Previous">' + icon('chevronLeft') + '</button>'
                    + '<button type="button" class="bfx-lb-nav is-next" id="bfx-lb-next" aria-label="Next">' + icon('chevronRight') + '</button>'
                : '');
        document.body.appendChild(lb);

        function stopSlideshow() {
            slideshowOn = false;
            if (slideshowTimer) { clearInterval(slideshowTimer); slideshowTimer = null; }
            var sb = lb.querySelector('#bfx-lb-slide');
            if (sb) { sb.classList.remove('is-active'); sb.innerHTML = icon('play') + '<span>Slideshow</span>'; }
        }

        function startSlideshow() {
            stopSlideshow();
            if (list.length < 2) { return; }
            slideshowOn = true;
            var sb = lb.querySelector('#bfx-lb-slide');
            if (sb) { sb.classList.add('is-active'); sb.innerHTML = icon('pause') + '<span>Pause</span>'; }
            slideshowTimer = setInterval(function () {
                if (closed) { stopSlideshow(); return; }
                cur = (cur + 1) % list.length;
                showSlide();
            }, 4000);
        }

        function closeLb() {
            if (closed) { return; }
            closed = true;
            if (state.activeLightboxClose === closeLb) {
                state.activeLightboxClose = null;
            }
            stopSlideshow();
            document.removeEventListener('keydown', onLbKey, true);
            if (lb.parentNode) { lb.parentNode.removeChild(lb); }
            if (!document.querySelector('.streamflix-modal-backdrop, .streamflix-detail-modal, #bfx-book-reader')) {
                document.body.classList.remove('streamflix-modal-open');
            }
        }

        function isVideoItem(it) {
            return it.Type === 'Video' || String(it.MediaType || '').toLowerCase() === 'video';
        }

        function setZoom(on) {
            zoomed = on;
            var imgEl = lb.querySelector('#bfx-lb-img');
            if (imgEl) { imgEl.classList.toggle('is-zoomed', zoomed); }
        }

        // Title, favorite state, zoom visibility and info bar; never touches the stage image.
        function renderSlideMeta() {
            var it = list[cur];
            if (!it) { return; }
            var isVid = isVideoItem(it);
            lb.querySelector('#bfx-lb-title').textContent = (it.Name || 'Photo') + ' · ' + (cur + 1) + ' / ' + list.length;
            lb.querySelector('#bfx-lb-fav').classList.toggle('is-active', Boolean(it.UserData && it.UserData.IsFavorite));
            lb.querySelector('#bfx-lb-zoom').style.display = isVid ? 'none' : '';
            var infoBar = lb.querySelector('#bfx-lb-info-bar');
            infoBar.hidden = !showInfo;
            if (showInfo) {
                var dateTxt = '';
                var rawDt = it.PremiereDate || it.DateCreated || '';
                if (rawDt) {
                    try { dateTxt = new Date(rawDt).toLocaleDateString(); } catch (eDt) {}
                }
                var parts = [
                    it.Name || '',
                    dateTxt,
                    (it.Width && it.Height) ? (it.Width + ' × ' + it.Height) : '',
                    isVid ? formatRuntimeTicks(it.RunTimeTicks) : '',
                    it.Overview || ''
                ].filter(Boolean);
                infoBar.textContent = parts.join('  ·  ') || 'No additional metadata available.';
            }
        }

        function showSlide() {
            var it = list[cur];
            if (!it) { return; }
            zoomed = false;
            var isVid = isVideoItem(it);
            var hiUrl = buildItemImageUrl(it.Id, 'Primary', 1920, it.ImageTags && it.ImageTags.Primary);
            var stage = lb.querySelector('#bfx-lb-stage');
            stage.innerHTML = ''
                + '<img class="bfx-lb-img" id="bfx-lb-img" src="' + escapeHtml(hiUrl) + '" alt="' + escapeHtml(it.Name || '') + '" />'
                + (isVid ? '<button type="button" class="bfx-lb-vid-play" id="bfx-lb-vid-play">' + iconLabel('play', 'Play Video') + '</button>' : '');
            var imgEl = stage.querySelector('#bfx-lb-img');
            if (imgEl && !isVid) {
                imgEl.addEventListener('click', function () { setZoom(!zoomed); });
            }
            var vidBtn = stage.querySelector('#bfx-lb-vid-play');
            if (vidBtn) {
                vidBtn.addEventListener('click', function () {
                    closeLb();
                    playItemImmediately(it);
                });
            }
            renderSlideMeta();
        }

        function stepSlide(delta) {
            if (list.length < 2) { return; }
            cur = (cur + delta + list.length) % list.length;
            showSlide();
        }

        function onLbKey(ev) {
            if (closed) { return; }
            if (isRemoteBackEvent(ev)) { ev.preventDefault(); ev.stopPropagation(); closeLb(); }
            else if (ev.key === 'ArrowRight' && list.length > 1) { ev.preventDefault(); stepSlide(1); }
            else if (ev.key === 'ArrowLeft' && list.length > 1) { ev.preventDefault(); stepSlide(-1); }
            else if (ev.key === ' ' && list.length > 1) { ev.preventDefault(); if (slideshowOn) { stopSlideshow(); } else { startSlideshow(); } }
        }
        document.addEventListener('keydown', onLbKey, true);
        state.activeLightboxClose = closeLb;

        lb.querySelector('#bfx-lb-close').addEventListener('click', closeLb);
        lb.querySelector('#bfx-lb-zoom').addEventListener('click', function () { setZoom(!zoomed); });
        lb.querySelector('#bfx-lb-info').addEventListener('click', function () { showInfo = !showInfo; renderSlideMeta(); });
        var slideBtn = lb.querySelector('#bfx-lb-slide');
        if (slideBtn) { slideBtn.addEventListener('click', function () { if (slideshowOn) { stopSlideshow(); } else { startSlideshow(); } }); }
        lb.querySelector('#bfx-lb-fav').addEventListener('click', function () {
            var it = list[cur];
            if (!it) { return; }
            toggleFavoriteItem(it, null).then(function () {
                if (!closed && list[cur] === it) { renderSlideMeta(); }
            });
        });
        var pBtn = lb.querySelector('#bfx-lb-prev');
        var nBtn = lb.querySelector('#bfx-lb-next');
        if (pBtn) { pBtn.addEventListener('click', function () { stepSlide(-1); }); }
        if (nBtn) { nBtn.addEventListener('click', function () { stepSlide(1); }); }
        lb.addEventListener('touchstart', function (ev) { if (ev.touches && ev.touches.length === 1) { touchX = ev.touches[0].clientX; } }, { passive: true });
        lb.addEventListener('touchend', function (ev) {
            if (touchX === null || !ev.changedTouches || !ev.changedTouches.length) { touchX = null; return; }
            var dx = ev.changedTouches[0].clientX - touchX;
            touchX = null;
            if (Math.abs(dx) > 50) { stepSlide(dx < 0 ? 1 : -1); }
        }, { passive: true });

        showSlide();
        if (slideshowOn) { startSlideshow(); }
    }

    /* ======================================================================
       4. USER-CREATED CUSTOM PLAYLISTS (VIDEO & AUDIO)
       ====================================================================== */
    function ensureUserPlaylistsLoaded(forceRefresh) {
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token || isMediaHubRestrictedSession()) {
            return Promise.resolve([]);
        }
        var mh = state.mediaHub;
        var key = normalizeGuid(auth.userId);
        if (!forceRefresh && mh.playlistsLoadedFor === key) {
            return Promise.resolve(mh.playlists || []);
        }
        if (!forceRefresh && mh.playlistsLoading && mh.playlistsLoadingFor === key && mediaHubPlaylistsPromise) {
            return mediaHubPlaylistsPromise;
        }
        var seq = ++mediaHubReqSeq.playlists;
        mh.playlistsLoading = true;
        mh.playlistsLoadingFor = key;
        var settlePlaylists = function (res) {
            if (seq !== mediaHubReqSeq.playlists) {
                // Superseded: hand callers the newest in-flight result instead of a stale or empty list.
                return mediaHubPlaylistsPromise || (isMediaHubUserCurrent(auth.userId) ? (mh.playlists || []) : []);
            }
            mh.playlistsLoading = false;
            mediaHubPlaylistsPromise = null;
            if (!isMediaHubUserCurrent(auth.userId)) { return []; }
            mh.playlistsLoadedFor = key;
            if (res) {
                mh.playlists = Array.isArray(res.Items) ? res.Items : [];
                if (state.activeCategory === 'playlists' || state.activeCategory === 'mylist' || state.activeCategory === 'music') {
                    renderCinemaHubContents();
                }
            }
            return mh.playlists || [];
        };
        mediaHubPlaylistsPromise = fetchUserItems(encodeURIComponent(auth.userId), 'Recursive=true&IncludeItemTypes=Playlist&SortBy=SortName&SortOrder=Ascending&Limit=100&Fields=Overview,PrimaryImageAspectRatio,ChildCount,DateCreated')
            .then(settlePlaylists, function () { return settlePlaylists(null); });
        return mediaHubPlaylistsPromise;
    }

    function buildPlaylistCardHtml(pl) {
        var artUrl = getItemPosterUrl(pl, 360);
        var mt = String(pl.MediaType || '').toLowerCase() === 'audio' ? 'Audio Playlist' : 'Playlist';
        var cnt = pl.ChildCount ? (pl.ChildCount + (pl.ChildCount === 1 ? ' item' : ' items')) : mt;
        return ''
            + '<div class="bfx-mh-card bfx-pl-card" tabindex="0" role="button" data-pl-open="' + escapeHtml(pl.Id) + '">'
            + '  <div class="bfx-mh-art-wrap">'
            + (artUrl
                ? '    <img loading="lazy" src="' + escapeHtml(artUrl) + '" alt="' + escapeHtml(pl.Name || '') + '" data-bfx-img="fade" />'
                : '    <div class="bfx-mh-art-fallback">' + icon('listMusic') + '</div>')
            + '  </div>'
            + '  <div class="bfx-mh-name">' + escapeHtml(pl.Name || 'Untitled Playlist') + '</div>'
            + '  <div class="bfx-mh-sub">' + escapeHtml(cnt) + '</div>'
            + '</div>';
    }

    function buildMyListPlaylistsShelfHtml() {
        if (!canManagePlaylists()) { return ''; }
        ensureUserPlaylistsLoaded(false);
        var pls = (state.mediaHub && Array.isArray(state.mediaHub.playlists)) ? state.mediaHub.playlists : [];
        var createBtn = '<button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-pl-create="1">' + icon('plus') + '<span>New Playlist</span></button>';
        if (!pls.length) {
            return '<section class="streamflix-row bfx-pl-shelf" data-row-id="mylist-playlists">'
                + '  <div class="streamflix-row-header"><h2 class="streamflix-row-title">Your Playlists</h2>' + createBtn + '</div>'
                + '  <div class="bfx-pl-shelf-empty">Create custom video or music playlists to group movies, episodes, and tracks together.</div>'
                + '</section>';
        }
        return '<section class="streamflix-row bfx-pl-shelf" data-row-id="mylist-playlists">'
            + '  <div class="streamflix-row-header"><h2 class="streamflix-row-title">Your Playlists <span class="streamflix-row-count">' + pls.length + '</span></h2>' + createBtn + '</div>'
            + '  <div class="bfx-mh-grid is-compact">' + pls.map(buildPlaylistCardHtml).join('') + '</div>'
            + '</section>';
    }

    function buildPlaylistsHubHtml() {
        ensureUserPlaylistsLoaded(false);
        var pls = (state.mediaHub && Array.isArray(state.mediaHub.playlists)) ? state.mediaHub.playlists : [];
        var hdr = ''
            + '<section class="streamflix-row bfx-mh-header-sec">'
            + '  <div class="bfx-ltv-header">'
            + '    <div class="bfx-ltv-head-left">'
            + '      <div class="bfx-ltv-title-row">'
            + '        <span class="bfx-ltv-live-pill is-lg bfx-mh-badge">' + icon('listMusic') + '<span>PLAYLISTS</span></span>'
            + '        <h2 class="streamflix-row-title">Custom Playlists</h2>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-mh-head-tools">'
            + (canManagePlaylists() ? '<button type="button" class="streamflix-primary-btn bfx-btn-xs" data-pl-create="1">' + iconLabel('plus', 'New Playlist') + '</button>' : '')
            + '    </div>'
            + '  </div>'
            + '</section>';
        if (state.mediaHub.playlistsLoading && !pls.length) {
            return hdr + '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading playlists…</span></div>';
        }
        return hdr + (pls.length > 0
            ? '<section class="streamflix-row streamflix-row-grid"><div class="bfx-mh-grid">' + pls.map(buildPlaylistCardHtml).join('') + '</div></section>'
            : buildEmptyStateHtml('listMusic', 'No playlists yet', 'Create your first video or music playlist to start curating custom lineups.'));
    }

    function bindPlaylistCardsInScope(scope) {
        if (!scope) { return; }
        var pls = (state.mediaHub && Array.isArray(state.mediaHub.playlists)) ? state.mediaHub.playlists : [];
        var byId = Object.create(null);
        pls.forEach(function (pl) { if (pl && pl.Id) { byId[pl.Id] = pl; } });

        Array.prototype.forEach.call(scope.querySelectorAll('[data-pl-open]'), function (card) {
            if (card.__bfxPlBound) { return; }
            card.__bfxPlBound = true;
            var openIt = function () {
                var pl = byId[card.getAttribute('data-pl-open')];
                if (pl) { openPlaylistDetailModal(pl); }
            };
            card.addEventListener('click', openIt);
            card.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openIt(); }
            });
        });
        Array.prototype.forEach.call(scope.querySelectorAll('[data-pl-create]'), function (btn) {
            if (btn.__bfxPlBound) { return; }
            btn.__bfxPlBound = true;
            btn.addEventListener('click', function () {
                openAddToPlaylistModal([], { defaultMediaType: 'Video' });
            });
        });
    }

    function openAddToPlaylistModal(itemsToAdd, opts) {
        opts = opts || {};
        if (!canManagePlaylists()) {
            showToast('Playlists are disabled for this profile.', 'error');
            return;
        }
        var auth = getJellyfinAuthContext();
        var items = Array.isArray(itemsToAdd) ? itemsToAdd.filter(function (x) { return x && x.Id; }) : (itemsToAdd && itemsToAdd.Id ? [itemsToAdd] : []);
        var idsList = items.map(function (x) { return x.Id; });
        var inferredType = opts.defaultMediaType
            || ((items.length && (items[0].Type === 'Audio' || items[0].Type === 'AudioBook' || items[0].Type === 'MusicAlbum')) ? 'Audio' : 'Video');
        var heading = items.length === 1
            ? ('Add “' + (items[0].Name || 'Title') + '” to Playlist')
            : (items.length > 1 ? ('Add ' + items.length + ' Items to Playlist') : 'Create New Playlist');

        var modal = openModal(
            '<div class="bfx-pl-modal">'
            + '  <div class="bfx-pl-modal-head">'
            + '    <h2 class="streamflix-modal-title">' + escapeHtml(heading) + '</h2>'
            + '    <button type="button" class="streamflix-detail-close bfx-modal-close-inline bfx-notif-close" id="bfx-pl-close" aria-label="Close">' + icon('close') + '</button>'
            + '  </div>'
            + '  <form id="bfx-pl-create-form" class="bfx-pl-create-row">'
            + '    <input type="text" id="bfx-pl-new-name" class="streamflix-input" maxlength="80" placeholder="New playlist name…" required />'
            + '    <select id="bfx-pl-new-type" class="streamflix-input bfx-pl-type-sel" aria-label="Playlist type">'
            + '      <option value="Video"' + (inferredType === 'Video' ? ' selected' : '') + '>Video</option>'
            + '      <option value="Audio"' + (inferredType === 'Audio' ? ' selected' : '') + '>Audio</option>'
            + '    </select>'
            + '    <button type="submit" class="streamflix-primary-btn bfx-btn-xs" id="bfx-pl-create-btn">Create</button>'
            + '  </form>'
            + (items.length > 0
                ? '  <div class="bfx-pl-existing-hdr">Or add to an existing playlist</div>'
                    + '  <div id="bfx-pl-existing-list" class="bfx-pl-existing-list"><div class="bfx-mp-drawer-empty">Loading playlists…</div></div>'
                : '')
            + '</div>',
            { className: 'streamflix-modal-sm' }
        );

        var plCloseBtn = modal.modal.querySelector('#bfx-pl-close');
        if (plCloseBtn) { plCloseBtn.addEventListener('click', function () { modal.close(); }); }
        var form = modal.modal.querySelector('#bfx-pl-create-form');
        form.addEventListener('submit', function (ev) {
            ev.preventDefault();
            var nameIn = modal.modal.querySelector('#bfx-pl-new-name');
            var typeSel = modal.modal.querySelector('#bfx-pl-new-type');
            var submitBtn = modal.modal.querySelector('#bfx-pl-create-btn');
            var name = String((nameIn && nameIn.value) || '').trim();
            if (!name) { return; }
            var mType = (typeSel && typeSel.value === 'Audio') ? 'Audio' : 'Video';
            if (submitBtn) { submitBtn.disabled = true; }

            apiFetch('/Playlists', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    Name: name,
                    Ids: idsList,
                    UserId: auth.userId,
                    MediaType: mType,
                    IsPublic: false
                })
            }).then(function () {
                showToast('Created playlist “' + name + '”.', 'success');
                ensureUserPlaylistsLoaded(true);
                modal.close();
            }).catch(function () {
                if (submitBtn) { submitBtn.disabled = false; }
                showToast('Could not create playlist.', 'error');
            });
        });

        if (items.length > 0) {
            ensureUserPlaylistsLoaded(true).then(function (pls) {
                if (modal.isClosed()) { return; }
                var listEl = modal.modal.querySelector('#bfx-pl-existing-list');
                if (!listEl) { return; }
                if (!pls || !pls.length) {
                    listEl.innerHTML = '<div class="bfx-mp-drawer-empty">No existing playlists yet. Create one above.</div>';
                    return;
                }
                listEl.innerHTML = pls.map(function (pl) {
                    return '<button type="button" class="bfx-pl-pick-row" data-pl-add="' + escapeHtml(pl.Id) + '">'
                        + '  <span class="bfx-pl-pick-ico">' + icon('listMusic') + '</span>'
                        + '  <span class="bfx-pl-pick-name">' + escapeHtml(pl.Name || 'Playlist') + '</span>'
                        + '  <span class="bfx-pl-pick-cnt">' + (pl.ChildCount || 0) + '</span>'
                        + '</button>';
                }).join('');
                Array.prototype.forEach.call(listEl.querySelectorAll('[data-pl-add]'), function (btn) {
                    btn.addEventListener('click', function () {
                        var pid = btn.getAttribute('data-pl-add');
                        if (!pid) { return; }
                        btn.disabled = true;
                        apiFetch('/Playlists/' + encodeURIComponent(pid) + '/Items?ids=' + encodeURIComponent(idsList.join(',')) + '&userId=' + encodeURIComponent(auth.userId), {
                            method: 'POST'
                        }).then(function () {
                            showToast('Added to playlist.', 'success');
                            ensureUserPlaylistsLoaded(true);
                            modal.close();
                        }).catch(function () {
                            btn.disabled = false;
                            showToast('Could not add to playlist.', 'error');
                        });
                    });
                });
            });
        }
    }

    function openPlaylistDetailModal(playlist) {
        if (!playlist || !playlist.Id) { return; }
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token) { return; }
        var canEdit = canManagePlaylists();
        var deleteArmed = false;
        var deleteArmTimer = null;
        var plItems = [];

        var modal = openModal(
            '<div class="bfx-mh-modal">'
            + '  <button type="button" class="streamflix-detail-close bfx-mh-modal-close" id="bfx-pld-close" aria-label="Close">' + icon('close') + '</button>'
            + '  <div class="bfx-mh-modal-head">'
            + '    <div class="bfx-mh-modal-cover">' + (getItemPosterUrl(playlist, 320) ? ('<img src="' + escapeHtml(getItemPosterUrl(playlist, 320)) + '" alt="" />') : icon('listMusic')) + '</div>'
            + '    <div class="bfx-mh-modal-info">'
            + '      <div class="bfx-mh-modal-kicker">PLAYLIST</div>'
            + '      <h2 class="bfx-mh-modal-title" id="bfx-pld-title">' + escapeHtml(playlist.Name || 'Playlist') + '</h2>'
            + '      <div class="bfx-mh-modal-meta" id="bfx-pld-meta">Loading items…</div>'
            + '      <div class="bfx-mh-modal-actions">'
            + '        <button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-pld-play">' + iconLabel('play', 'Play All') + '</button>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-pld-shuffle">' + iconLabel('shuffle', 'Shuffle') + '</button>'
            + (canEdit ? '        <button type="button" class="streamflix-ghost-btn bfx-btn-xs bfx-btn-danger" id="bfx-pld-del">' + iconLabel('trash', 'Delete') + '</button>' : '')
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-mh-modal-body" id="bfx-pld-items"><div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading playlist…</span></div></div>'
            + '</div>',
            {
                className: 'streamflix-modal-lg',
                onClose: function () {
                    if (deleteArmTimer) { clearTimeout(deleteArmTimer); deleteArmTimer = null; }
                }
            }
        );

        var pldCloseBtn = modal.modal.querySelector('#bfx-pld-close');
        if (pldCloseBtn) { pldCloseBtn.addEventListener('click', function () { modal.close(); }); }

        function playPlaylistOrder(shuffled) {
            if (!plItems.length) { return; }
            var isAudioPl = plItems.every(function (x) { return x && (x.Type === 'Audio' || x.Type === 'AudioBook'); });
            if (isAudioPl) {
                // The mini-player owns shuffle so its toggle and un-shuffle order stay in sync.
                playStreamFlixAudioQueue(plItems.slice(), shuffled ? Math.floor(Math.random() * plItems.length) : 0, { shuffle: Boolean(shuffled) });
                return;
            }
            var list = plItems.slice();
            if (shuffled && list.length > 1) {
                for (var i = list.length - 1; i > 0; i--) {
                    var r = Math.floor(Math.random() * (i + 1));
                    var tmp = list[i]; list[i] = list[r]; list[r] = tmp;
                }
            }
            modal.close();
            try {
                var pm = window.StreamFlixPlaybackManager || window.playbackManager;
                if (pm && typeof pm.play === 'function') {
                    pm.play({ items: list });
                    return;
                }
            } catch (ePm) {}
            playItemImmediately(list[0]);
        }

        function renderPlRows() {
            var metaEl = modal.modal.querySelector('#bfx-pld-meta');
            var host = modal.modal.querySelector('#bfx-pld-items');
            if (!host) { return; }
            if (metaEl) { metaEl.textContent = plItems.length + (plItems.length === 1 ? ' item' : ' items'); }
            if (!plItems.length) {
                host.innerHTML = '<div class="bfx-mp-drawer-empty">This playlist is empty. Add movies, episodes, or songs from any title\'s More menu.</div>';
                return;
            }
            host.innerHTML = '<div class="bfx-trk-list">' + plItems.map(function (it, idx) {
                var thumb = getItemPosterUrl(it, 120) || ((it.AlbumId && it.AlbumPrimaryImageTag) ? buildItemImageUrl(it.AlbumId, 'Primary', 120, it.AlbumPrimaryImageTag) : '');
                var sub = [it.SeriesName || (Array.isArray(it.Artists) && it.Artists[0]) || it.Type || '', formatRuntimeTicks(it.RunTimeTicks)].filter(Boolean).join(' · ');
                var entryId = it.PlaylistItemId || '';
                return ''
                    + '<div class="bfx-trk-row">'
                    + '  <button type="button" class="bfx-trk-main" data-pld-play-idx="' + idx + '">'
                    + '    <span class="bfx-trk-num">' + (idx + 1) + '</span>'
                    + '    <span class="bfx-trk-thumb">' + (thumb ? ('<img loading="lazy" src="' + escapeHtml(thumb) + '" alt="" />') : icon('film')) + '</span>'
                    + '    <span class="bfx-trk-copy">'
                    + '      <span class="bfx-trk-title">' + escapeHtml(it.Name || 'Untitled') + '</span>'
                    + '      <span class="bfx-trk-sub">' + escapeHtml(sub) + '</span>'
                    + '    </span>'
                    + '  </button>'
                    + (canEdit && entryId
                        ? '  <div class="bfx-trk-actions">'
                            + (idx > 0 ? '<button type="button" class="bfx-trk-act" data-pld-move="' + idx + ':-1" title="Move up" aria-label="Move up">' + icon('arrowUp') + '</button>' : '')
                            + (idx < plItems.length - 1 ? '<button type="button" class="bfx-trk-act" data-pld-move="' + idx + ':1" title="Move down" aria-label="Move down">' + icon('arrowDown') + '</button>' : '')
                            + '<button type="button" class="bfx-trk-act" data-pld-rm="' + idx + '" title="Remove from playlist" aria-label="Remove">' + icon('close') + '</button>'
                            + '  </div>'
                        : '')
                    + '</div>';
            }).join('') + '</div>';

            Array.prototype.forEach.call(host.querySelectorAll('[data-pld-play-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-pld-play-idx'), 10);
                    var target = plItems[idx];
                    if (!target) { return; }
                    if (target.Type === 'Audio' || target.Type === 'AudioBook') {
                        var audioOnly = plItems.filter(function (x) { return x && (x.Type === 'Audio' || x.Type === 'AudioBook'); });
                        playStreamFlixAudioQueue(audioOnly, audioOnly.indexOf(target), { shuffle: false });
                    } else {
                        modal.close();
                        openHeroDetailModal(target);
                    }
                });
            });
            Array.prototype.forEach.call(host.querySelectorAll('[data-pld-move]'), function (btn) {
                btn.addEventListener('click', function () {
                    var parts = String(btn.getAttribute('data-pld-move') || '').split(':');
                    var idx = parseInt(parts[0], 10);
                    var delta = parseInt(parts[1], 10);
                    var target = plItems[idx];
                    var nextIdx = idx + delta;
                    if (!target || !target.PlaylistItemId || nextIdx < 0 || nextIdx >= plItems.length) { return; }
                    apiFetch('/Playlists/' + encodeURIComponent(playlist.Id) + '/Items/' + encodeURIComponent(target.PlaylistItemId) + '/Move/' + nextIdx, { method: 'POST' })
                        .then(function () {
                            plItems.splice(idx, 1);
                            plItems.splice(nextIdx, 0, target);
                            renderPlRows();
                        })
                        .catch(function () { showToast('Could not reorder playlist item.', 'error'); });
                });
            });
            Array.prototype.forEach.call(host.querySelectorAll('[data-pld-rm]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-pld-rm'), 10);
                    var target = plItems[idx];
                    if (!target || !target.PlaylistItemId) { return; }
                    apiFetch('/Playlists/' + encodeURIComponent(playlist.Id) + '/Items?entryIds=' + encodeURIComponent(target.PlaylistItemId), { method: 'DELETE' })
                        .then(function () {
                            plItems.splice(idx, 1);
                            renderPlRows();
                            ensureUserPlaylistsLoaded(true);
                        })
                        .catch(function () { showToast('Could not remove item from playlist.', 'error'); });
                });
            });
        }

        modal.modal.querySelector('#bfx-pld-play').addEventListener('click', function () { playPlaylistOrder(false); });
        modal.modal.querySelector('#bfx-pld-shuffle').addEventListener('click', function () { playPlaylistOrder(true); });
        var delBtn = modal.modal.querySelector('#bfx-pld-del');
        if (delBtn) {
            delBtn.addEventListener('click', function () {
                if (!deleteArmed) {
                    deleteArmed = true;
                    delBtn.innerHTML = iconLabel('trash', 'Confirm Delete');
                    deleteArmTimer = setTimeout(function () {
                        deleteArmed = false;
                        if (!modal.isClosed()) { delBtn.innerHTML = iconLabel('trash', 'Delete'); }
                    }, 4000);
                    return;
                }
                delBtn.disabled = true;
                apiFetch('/Items/' + encodeURIComponent(playlist.Id), { method: 'DELETE' })
                    .then(function () {
                        showToast('Deleted playlist “' + (playlist.Name || 'Playlist') + '”.', 'success');
                        ensureUserPlaylistsLoaded(true);
                        modal.close();
                    })
                    .catch(function () {
                        delBtn.disabled = false;
                        showToast('Could not delete playlist (check Jellyfin permissions).', 'error');
                    });
            });
        }

        apiFetch('/Playlists/' + encodeURIComponent(playlist.Id) + '/Items?userId=' + encodeURIComponent(auth.userId) + '&Fields=Overview,Genres,PrimaryImageAspectRatio')
            .catch(function () {
                return fetchUserItems(encodeURIComponent(auth.userId), 'ParentId=' + encodeURIComponent(playlist.Id) + '&Fields=Overview,Genres,PrimaryImageAspectRatio');
            })
            .then(function (res) {
                if (modal.isClosed()) { return; }
                plItems = (res && Array.isArray(res.Items)) ? res.Items : [];
                renderPlRows();
            })
            .catch(function () {
                if (!modal.isClosed()) { renderPlRows(); }
            });
    }
