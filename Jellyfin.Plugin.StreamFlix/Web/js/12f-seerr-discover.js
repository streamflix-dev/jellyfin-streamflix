    /* =====================================================================
     *  Seerr Discover Hub & Per-TMDB-ID Discovery (Issue #75)
     * ===================================================================== */

    var seerrDiscoverReqSeq = 0;
    var seerrLookupReqSeq = 0;
    var seerrDiscoverAbort = null;
    var seerrFiltersAbort = null;
    var seerrLookupAbort = null;
    var seerrLookupTimer = null;
    var seerrQueryDebounceTimer = null;
    var seerrSpotlightTimer = null;
    var seerrSheetEscHandler = null;
    var seerrDiscoverInputFocused = false;

    var SEERR_WATCH_REGIONS = [
        { code: 'US', label: 'United States' },
        { code: 'GB', label: 'United Kingdom' },
        { code: 'CA', label: 'Canada' },
        { code: 'AU', label: 'Australia' },
        { code: 'DE', label: 'Germany' },
        { code: 'FR', label: 'France' },
        { code: 'NL', label: 'Netherlands' },
        { code: 'ES', label: 'Spain' },
        { code: 'IT', label: 'Italy' },
        { code: 'PL', label: 'Poland' },
        { code: 'BR', label: 'Brazil' },
        { code: 'JP', label: 'Japan' },
        { code: 'KR', label: 'South Korea' }
    ];

    var SEERR_ERA_PRESETS = [
        { id: '2020s', label: '2020s', from: '2020', to: '2029' },
        { id: '2010s', label: '2010s', from: '2010', to: '2019' },
        { id: '2000s', label: '2000s', from: '2000', to: '2009' },
        { id: 'classic', label: 'Classic', from: '1950', to: '1999' }
    ];

    function isSeerrDiscoverAllowed() {
        return Boolean(
            isCurrentProfileSeerrAllowed()
            && state.config
            && state.config.enableSeerrDiscover !== false
        );
    }

    function formatDiscoverCount(n) {
        var num = Number(n) || 0;
        if (num <= 0) {
            return '';
        }
        if (num >= 20000) {
            return '20,000+';
        }
        if (num >= 10000) {
            return '10,000+';
        }
        return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    function createDefaultSeerrDiscoverState() {
        return {
            feed: 'overview',
            mediaType: 'movie',
            sortBy: 'popularity.desc',
            genres: [],
            genreLabels: {},
            yearFrom: '',
            yearTo: '',
            minRating: '',
            language: '',
            watchRegion: 'US',
            watchProviders: [],
            providerLabels: {},
            runtimePreset: '',
            certification: '',
            availability: 'all',
            studioId: 0,
            studioLabel: '',
            networkId: 0,
            networkLabel: '',
            personId: 0,
            personLabel: '',
            collectionId: 0,
            collectionLabel: '',
            keywords: [],
            keywordLabels: {},
            query: '',
            queryDraft: '',
            page: 1,
            totalPages: 1,
            totalResults: 0,
            mappedToSeerrUser: false,
            results: [],
            shelves: [],
            spotlightIdx: 0,
            collectionName: '',
            collectionOverview: '',
            collectionBackdropUrl: '',
            loading: false,
            loadingMore: false,
            loadedFor: '',
            error: '',
            filtersOpen: false,
            filtersLoading: false,
            filtersRegionLoaded: '',
            filtersData: null,
            lookupKind: 'studio',
            lookupQuery: '',
            lookupLoading: false,
            lookupResults: [],
            detailSimilarPool: []
        };
    }

    function ensureSeerrDiscoverState() {
        if (!state.seerrDiscover) {
            state.seerrDiscover = createDefaultSeerrDiscoverState();
        }
        return state.seerrDiscover;
    }

    function stopSeerrSpotlightTimer() {
        if (seerrSpotlightTimer) {
            clearInterval(seerrSpotlightTimer);
            seerrSpotlightTimer = null;
        }
    }

    function clearSeerrDiscoverMobileInputFocus() {
        if (seerrDiscoverInputFocused) {
            seerrDiscoverInputFocused = false;
            if (document.body && !(typeof isSearchPageActive === 'function' && isSearchPageActive())) {
                document.body.classList.remove('bfx-mobile-search-focused');
            }
        }
    }

    function syncSeerrDiscoverSheetBodyClass(isOpen) {
        var active = Boolean(isOpen && state.activeCategory === 'discover');
        var isPhoneWidth = (window.innerWidth || 1024) <= 640;
        if (document.body) {
            document.body.classList.toggle('bfx-sd-filters-sheet-open', active && isPhoneWidth);
        }
        if (active && !seerrSheetEscHandler) {
            seerrSheetEscHandler = function (ev) {
                if (ev.key !== 'Escape' || ev.defaultPrevented) {
                    return;
                }
                if (!state.seerrDiscover || !state.seerrDiscover.filtersOpen || state.activeCategory !== 'discover') {
                    return;
                }
                if ((typeof isOnHomeRoute === 'function' && !isOnHomeRoute())
                    || (typeof isGateOpen === 'function' && isGateOpen())
                    || (typeof isVideoPlayerActive === 'function' && isVideoPlayerActive())
                    || document.querySelector('.streamflix-modal-backdrop, .dialogContainer .dialog:not(.hide), .actionSheet:not(.hide), #bfx-book-reader, #bfx-photo-lightbox')) {
                    return;
                }
                ev.preventDefault();
                state.seerrDiscover.filtersOpen = false;
                syncSeerrDiscoverSheetBodyClass(false);
                renderSeerrDiscoverPreservingFocus();
            };
            document.addEventListener('keydown', seerrSheetEscHandler);
        } else if (!active && seerrSheetEscHandler) {
            document.removeEventListener('keydown', seerrSheetEscHandler);
            seerrSheetEscHandler = null;
        }
    }

    function cancelSeerrDiscoverPendingUi() {
        seerrLookupReqSeq++;
        stopSeerrSpotlightTimer();
        clearSeerrDiscoverMobileInputFocus();
        syncSeerrDiscoverSheetBodyClass(false);
        if (seerrLookupAbort) {
            try { seerrLookupAbort.abort(); } catch (eLa) {}
            seerrLookupAbort = null;
        }
        if (seerrLookupTimer) {
            clearTimeout(seerrLookupTimer);
            seerrLookupTimer = null;
        }
        if (seerrQueryDebounceTimer) {
            clearTimeout(seerrQueryDebounceTimer);
            seerrQueryDebounceTimer = null;
        }
    }

    function resetSeerrDiscoverState() {
        seerrDiscoverReqSeq++;
        cancelSeerrDiscoverPendingUi();
        if (seerrDiscoverAbort) {
            try { seerrDiscoverAbort.abort(); } catch (eD) {}
            seerrDiscoverAbort = null;
        }
        if (seerrFiltersAbort) {
            try { seerrFiltersAbort.abort(); } catch (eF) {}
            seerrFiltersAbort = null;
        }
        state.seerrDiscover = createDefaultSeerrDiscoverState();
    }

    function renderSeerrDiscoverPreservingFocus() {
        if (state.activeCategory !== 'discover' || typeof renderCinemaHubContents !== 'function') {
            syncSeerrDiscoverSheetBodyClass(false);
            return;
        }
        var active = document.activeElement;
        var focusId = (active && active.id && active.id.indexOf('bfx-sd-') === 0) ? active.id : '';
        var selStart = null;
        var selEnd = null;
        if (focusId && typeof active.selectionStart === 'number') {
            try {
                selStart = active.selectionStart;
                selEnd = active.selectionEnd;
            } catch (eSel) {}
        }
        var prevDrawerBody = document.getElementById('bfx-sd-drawer-body');
        var prevDrawerScrollTop = prevDrawerBody ? prevDrawerBody.scrollTop : 0;
        var prevFeedStrip = document.querySelector('.bfx-sd-feed-pills');
        var prevFeedScrollLeft = prevFeedStrip ? prevFeedStrip.scrollLeft : 0;
        var prevGenreStrip = document.querySelector('.bfx-sd-genre-strip');
        var prevGenreScrollLeft = prevGenreStrip ? prevGenreStrip.scrollLeft : 0;
        var prevDrawerGenreStrip = document.querySelector('.bfx-sd-drawer-genre-scroll');
        var prevDrawerGenreScrollLeft = prevDrawerGenreStrip ? prevDrawerGenreStrip.scrollLeft : 0;
        var prevProvStrip = document.querySelector('.bfx-sd-prov-scroll');
        var prevProvScrollLeft = prevProvStrip ? prevProvStrip.scrollLeft : 0;

        renderCinemaHubContents();

        var nextDrawerBody = document.getElementById('bfx-sd-drawer-body');
        if (nextDrawerBody && prevDrawerScrollTop > 0) {
            nextDrawerBody.scrollTop = prevDrawerScrollTop;
        }
        var nextFeedStrip = document.querySelector('.bfx-sd-feed-pills');
        if (nextFeedStrip && prevFeedScrollLeft > 0) {
            nextFeedStrip.scrollLeft = prevFeedScrollLeft;
        }
        var nextGenreStrip = document.querySelector('.bfx-sd-genre-strip');
        if (nextGenreStrip && prevGenreScrollLeft > 0) {
            nextGenreStrip.scrollLeft = prevGenreScrollLeft;
        }
        var nextDrawerGenreStrip = document.querySelector('.bfx-sd-drawer-genre-scroll');
        if (nextDrawerGenreStrip && prevDrawerGenreScrollLeft > 0) {
            nextDrawerGenreStrip.scrollLeft = prevDrawerGenreScrollLeft;
        }
        var nextProvStrip = document.querySelector('.bfx-sd-prov-scroll');
        if (nextProvStrip && prevProvScrollLeft > 0) {
            nextProvStrip.scrollLeft = prevProvScrollLeft;
        }
        if (focusId) {
            var restored = document.getElementById(focusId);
            if (restored && typeof restored.focus === 'function') {
                try { restored.focus({ preventScroll: true }); } catch (eFoc) {}
                if (selStart !== null && typeof restored.setSelectionRange === 'function') {
                    try { restored.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart); } catch (eRng) {}
                }
            }
        }
    }

    function resetTypeBoundDiscoverFilters(sd, nextType) {
        if (sd.mediaType !== nextType) {
            sd.genres = [];
            sd.genreLabels = {};
            sd.watchProviders = [];
            sd.providerLabels = {};
            sd.certification = '';
            if (nextType === 'tv') {
                sd.studioId = 0;
                sd.studioLabel = '';
                if (sd.lookupKind === 'studio') {
                    sd.lookupKind = 'network';
                }
                if (sd.sortBy === 'original_title.asc' || sd.sortBy === 'title.asc') {
                    sd.sortBy = 'original_name.asc';
                } else if (sd.sortBy === 'original_title.desc' || sd.sortBy === 'title.desc' || sd.sortBy === 'revenue.desc') {
                    sd.sortBy = 'popularity.desc';
                } else if (sd.sortBy === 'release_date.desc' || sd.sortBy === 'primary_release_date.desc') {
                    sd.sortBy = 'first_air_date.desc';
                } else if (sd.sortBy === 'release_date.asc' || sd.sortBy === 'primary_release_date.asc') {
                    sd.sortBy = 'first_air_date.asc';
                }
            } else {
                sd.networkId = 0;
                sd.networkLabel = '';
                if (sd.lookupKind === 'network') {
                    sd.lookupKind = 'studio';
                }
                if (sd.sortBy === 'original_name.asc') {
                    sd.sortBy = 'original_title.asc';
                } else if (sd.sortBy === 'original_name.desc') {
                    sd.sortBy = 'original_title.desc';
                } else if (sd.sortBy === 'first_air_date.desc') {
                    sd.sortBy = 'release_date.desc';
                } else if (sd.sortBy === 'first_air_date.asc') {
                    sd.sortBy = 'release_date.asc';
                }
            }
        }
        sd.mediaType = nextType;
    }

    function getSeerrDiscoverProfileKey() {
        var pid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : 'anon';
        var kids = (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) ? 'k1' : 'k0';
        var guest = (typeof isGuestPassSession === 'function' && isGuestPassSession()) ? 'g1' : 'g0';
        return pid + '|' + kids + '|' + guest;
    }

    function countActiveSeerrDiscoverFilters(sd) {
        if (!sd) {
            return 0;
        }
        var n = 0;
        if (sd.sortBy && sd.sortBy !== 'popularity.desc') { n++; }
        if (Array.isArray(sd.genres) && sd.genres.length > 0) { n += sd.genres.length; }
        if (sd.yearFrom || sd.yearTo) { n++; }
        if (sd.minRating) { n++; }
        if (sd.language) { n++; }
        if (Array.isArray(sd.watchProviders) && sd.watchProviders.length > 0) { n += sd.watchProviders.length; }
        if (sd.runtimePreset) { n++; }
        if (sd.certification) { n++; }
        if (sd.availability === 'requestable') { n++; }
        if (sd.studioId > 0) { n++; }
        if (sd.networkId > 0) { n++; }
        if (sd.personId > 0) { n++; }
        if (sd.collectionId > 0) { n++; }
        if (Array.isArray(sd.keywords) && sd.keywords.length > 0) { n += sd.keywords.length; }
        return n;
    }

    function hasActiveSeerrDiscoverCriteria(sd) {
        if (!sd) {
            return false;
        }
        return Boolean(
            (sd.query && String(sd.query).trim().length >= 2)
            || sd.collectionId > 0
            || sd.personId > 0
            || sd.studioId > 0
            || sd.networkId > 0
            || (Array.isArray(sd.genres) && sd.genres.length > 0)
            || sd.yearFrom
            || sd.yearTo
            || sd.minRating
            || sd.language
            || (Array.isArray(sd.watchProviders) && sd.watchProviders.length > 0)
            || sd.runtimePreset
            || sd.certification
            || (Array.isArray(sd.keywords) && sd.keywords.length > 0)
            || (sd.sortBy && sd.sortBy !== 'popularity.desc')
        );
    }

    function isDiscoverTvContext(sd) {
        if (!sd) {
            return false;
        }
        return sd.feed === 'tv' || sd.feed === 'upcoming_tv' || (sd.feed !== 'movies' && sd.feed !== 'overview' && sd.mediaType === 'tv');
    }

    function clearSeerrDiscoverFiltersOnly(sd) {
        sd.mediaType = 'movie';
        sd.sortBy = 'popularity.desc';
        sd.genres = [];
        sd.genreLabels = {};
        sd.yearFrom = '';
        sd.yearTo = '';
        sd.minRating = '';
        sd.language = '';
        sd.watchProviders = [];
        sd.providerLabels = {};
        sd.runtimePreset = '';
        sd.certification = '';
        sd.availability = 'all';
        sd.studioId = 0;
        sd.studioLabel = '';
        sd.networkId = 0;
        sd.networkLabel = '';
        sd.personId = 0;
        sd.personLabel = '';
        sd.collectionId = 0;
        sd.collectionLabel = '';
        sd.keywords = [];
        sd.keywordLabels = {};
        sd.query = '';
        sd.queryDraft = '';
        sd.page = 1;
        sd.collectionName = '';
        sd.collectionOverview = '';
        sd.collectionBackdropUrl = '';
    }

    function collectSeerrDiscoverPoolItems() {
        var sd = state.seerrDiscover;
        if (!sd) {
            return [];
        }
        var out = [];
        if (Array.isArray(sd.results)) {
            out = out.concat(sd.results);
        }
        if (Array.isArray(sd.shelves)) {
            sd.shelves.forEach(function (sh) {
                if (sh && Array.isArray(sh.items)) {
                    out = out.concat(sh.items);
                }
            });
        }
        if (Array.isArray(sd.detailSimilarPool)) {
            out = out.concat(sd.detailSimilarPool);
        }
        return out;
    }

    function getSeerrSpotlightItems(sd) {
        if (!sd || !Array.isArray(sd.shelves) || !sd.shelves.length) {
            return [];
        }
        var pool = [];
        var seen = {};
        for (var i = 0; i < sd.shelves.length && pool.length < 6; i++) {
            var sh = sd.shelves[i];
            if (!sh || !Array.isArray(sh.items)) {
                continue;
            }
            for (var j = 0; j < sh.items.length && pool.length < 6; j++) {
                var it = sh.items[j];
                if (!it || !it.tmdbId || !it.title) {
                    continue;
                }
                if (typeof it.backdropUrl !== 'string' || !/^https:\/\//i.test(it.backdropUrl)) {
                    continue;
                }
                var k = (it.mediaType || 'movie') + ':' + it.tmdbId;
                if (!seen[k]) {
                    seen[k] = true;
                    pool.push(it);
                }
            }
        }
        return pool;
    }

    function applySeerrDiscoverStatusUpdate(tmdbId, isTv, nextStatus, nextLabel) {
        var sd = state.seerrDiscover;
        if (!sd) {
            return;
        }
        var syncList = function (arr) {
            if (!Array.isArray(arr)) {
                return;
            }
            arr.forEach(function (it) {
                if (it && Number(it.tmdbId) === Number(tmdbId) && (String(it.mediaType || '').toLowerCase() === 'tv') === Boolean(isTv)) {
                    it.mediaStatus = nextStatus;
                    it.statusLabel = nextLabel;
                    if (nextStatus === 1) {
                        it.downloadProgress = null;
                    }
                }
            });
        };
        syncList(sd.results);
        syncList(sd.detailSimilarPool);
        if (Array.isArray(sd.shelves)) {
            sd.shelves.forEach(function (sh) {
                if (sh) {
                    syncList(sh.items);
                }
            });
        }
        // Keep spotlight CTA in sync if currently displayed
        var spotEl = document.getElementById('bfx-sd-spotlight');
        if (spotEl && state.activeCategory === 'discover') {
            var spotItems = getSeerrSpotlightItems(sd);
            var activeSpot = spotItems.length ? spotItems[sd.spotlightIdx % spotItems.length] : null;
            if (activeSpot && Number(activeSpot.tmdbId) === Number(tmdbId) && (String(activeSpot.mediaType || '').toLowerCase() === 'tv') === Boolean(isTv)) {
                renderSeerrSpotlightInto(spotEl, sd);
            }
        }
    }

    function ensureSeerrDiscoverFiltersLoaded(forceRegion) {
        if (!isSeerrDiscoverAllowed()) {
            return;
        }
        var sd = ensureSeerrDiscoverState();
        var region = String(forceRegion || sd.watchRegion || 'US').toUpperCase();
        var profKey = getSeerrDiscoverProfileKey();
        var targetKey = profKey + '|' + region;
        if (sd.filtersData && sd.filtersRegionLoaded === targetKey) {
            return;
        }
        if (sd.filtersLoading && sd.filtersRegionLoaded === targetKey) {
            return;
        }
        if (seerrFiltersAbort) {
            try { seerrFiltersAbort.abort(); } catch (eFa) {}
            seerrFiltersAbort = null;
        }
        sd.filtersLoading = true;
        sd.filtersRegionLoaded = targetKey;
        seerrFiltersAbort = typeof AbortController === 'function' ? new AbortController() : null;
        var activeProfId = (state.activeProfile && state.activeProfile.id) || '';
        var url = '/StreamFlix/Seerr/Discover/Filters?watchRegion=' + encodeURIComponent(region) + '&profileId=' + encodeURIComponent(activeProfId);
        apiFetch(url, seerrFiltersAbort ? { signal: seerrFiltersAbort.signal } : {})
            .then(function (res) {
                if (sd.filtersRegionLoaded !== targetKey) {
                    return;
                }
                seerrFiltersAbort = null;
                sd.filtersLoading = false;
                if (res && typeof res === 'object') {
                    sd.filtersData = res;
                }
                if (state.activeCategory === 'discover') {
                    renderSeerrDiscoverPreservingFocus();
                }
            })
            .catch(function (err) {
                if (err && err.name === 'AbortError') {
                    return;
                }
                if (sd.filtersRegionLoaded === targetKey) {
                    seerrFiltersAbort = null;
                    sd.filtersLoading = false;
                    sd.filtersRegionLoaded = '';
                }
            });
    }

    function buildSeerrDiscoverRequestUrl(sd, pageNum) {
        var params = [];
        var addP = function (k, v) {
            if (v !== null && v !== undefined && String(v).trim() !== '') {
                params.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v).trim()));
            }
        };

        var effectiveFeed = sd.feed || 'overview';
        var hasFilters = hasActiveSeerrDiscoverCriteria(sd);
        if (effectiveFeed === 'overview' && hasFilters) {
            if (sd.networkId > 0) {
                effectiveFeed = 'tv';
            } else if (sd.studioId > 0 || sd.collectionId > 0) {
                effectiveFeed = 'movies';
            } else {
                effectiveFeed = sd.mediaType === 'tv' ? 'tv' : 'movies';
            }
        }
        var effectiveType = sd.mediaType || (effectiveFeed === 'tv' || effectiveFeed === 'upcoming_tv' ? 'tv' : 'movie');
        if (effectiveFeed === 'movies' || effectiveFeed === 'upcoming_movies') {
            effectiveType = 'movie';
        } else if (effectiveFeed === 'tv' || effectiveFeed === 'upcoming_tv') {
            effectiveType = 'tv';
        } else if (sd.personId > 0) {
            effectiveType = 'all';
        }

        addP('feed', effectiveFeed);
        addP('mediaType', effectiveType);
        addP('page', pageNum || 1);
        if (sd.query && String(sd.query).trim().length >= 2) {
            addP('query', String(sd.query).trim());
        }
        if (sd.collectionId > 0) {
            addP('collectionId', sd.collectionId);
        } else if (sd.personId > 0) {
            addP('personId', sd.personId);
        } else if (effectiveFeed === 'movies' || effectiveFeed === 'tv') {
            if (sd.sortBy && sd.sortBy !== 'popularity.desc') {
                addP('sortBy', sd.sortBy);
            }
            if (Array.isArray(sd.genres) && sd.genres.length > 0) {
                addP('genres', sd.genres.join(','));
            }
            if (sd.yearFrom) {
                addP('yearFrom', sd.yearFrom);
            }
            if (sd.yearTo) {
                addP('yearTo', sd.yearTo);
            }
            if (sd.minRating) {
                addP('minRating', sd.minRating);
            }
            if (sd.language) {
                addP('language', sd.language);
            }
            if (Array.isArray(sd.watchProviders) && sd.watchProviders.length > 0) {
                addP('watchRegion', sd.watchRegion || 'US');
                addP('watchProviders', sd.watchProviders.join(','));
            }
            if (sd.runtimePreset === 'short') {
                addP('maxRuntime', 90);
            } else if (sd.runtimePreset === 'mid') {
                addP('minRuntime', 90);
                addP('maxRuntime', 120);
            } else if (sd.runtimePreset === 'long') {
                addP('minRuntime', 120);
            }
            if (effectiveType === 'movie' && sd.studioId > 0) {
                addP('studioId', sd.studioId);
            }
            if (effectiveType === 'tv' && sd.networkId > 0) {
                addP('networkId', sd.networkId);
            }
            if (Array.isArray(sd.keywords) && sd.keywords.length > 0) {
                addP('keywords', sd.keywords.join(','));
            }
            if (sd.certification) {
                addP('certification', sd.certification);
            }
        }
        if (sd.availability === 'requestable') {
            addP('availability', 'requestable');
        }
        var activeProfId = (state.activeProfile && state.activeProfile.id) || '';
        addP('profileId', activeProfId);
        return '/StreamFlix/Seerr/Discover?' + params.join('&');
    }

    function loadSeerrDiscoverPage(appendNext) {
        if (!isSeerrDiscoverAllowed()) {
            return;
        }
        var sd = ensureSeerrDiscoverState();
        var nextPage = appendNext ? Math.min((sd.page || 1) + 1, sd.totalPages || 50) : 1;
        if (appendNext && (sd.loadingMore || nextPage <= (sd.page || 1))) {
            return;
        }
        var mySeq = ++seerrDiscoverReqSeq;
        if (seerrDiscoverAbort) {
            try { seerrDiscoverAbort.abort(); } catch (eAb) {}
            seerrDiscoverAbort = null;
        }
        seerrDiscoverAbort = typeof AbortController === 'function' ? new AbortController() : null;
        var profKey = getSeerrDiscoverProfileKey();
        if (appendNext) {
            sd.loadingMore = true;
        } else {
            sd.loading = true;
            sd.error = '';
            sd.results = [];
            sd.shelves = [];
            sd.totalResults = 0;
            sd.spotlightIdx = 0;
        }
        renderSeerrDiscoverPreservingFocus();

        var reqUrl = buildSeerrDiscoverRequestUrl(sd, nextPage);
        apiFetch(reqUrl, seerrDiscoverAbort ? { signal: seerrDiscoverAbort.signal } : {})
            .then(function (res) {
                if (mySeq !== seerrDiscoverReqSeq) {
                    return;
                }
                seerrDiscoverAbort = null;
                sd.loading = false;
                sd.loadingMore = false;
                sd.loadedFor = profKey;
                sd.error = '';
                if (res && typeof res === 'object') {
                    sd.page = Number(res.page) || nextPage;
                    sd.totalPages = Number(res.totalPages) || 1;
                    sd.totalResults = Number(res.totalResults) || 0;
                    sd.mappedToSeerrUser = Boolean(res.mappedToSeerrUser);
                    sd.collectionName = typeof res.collectionName === 'string' ? res.collectionName : '';
                    sd.collectionOverview = typeof res.collectionOverview === 'string' ? res.collectionOverview : '';
                    sd.collectionBackdropUrl = typeof res.collectionBackdropUrl === 'string' ? res.collectionBackdropUrl : '';
                    var incoming = Array.isArray(res.results) ? res.results : [];
                    if (appendNext && Array.isArray(sd.results)) {
                        var seen = {};
                        sd.results.forEach(function (it) {
                            if (it && it.tmdbId) {
                                seen[(it.mediaType || 'movie') + ':' + it.tmdbId] = true;
                            }
                        });
                        incoming.forEach(function (it) {
                            if (it && it.tmdbId) {
                                var k = (it.mediaType || 'movie') + ':' + it.tmdbId;
                                if (!seen[k]) {
                                    seen[k] = true;
                                    sd.results.push(it);
                                }
                            }
                        });
                    } else {
                        sd.results = incoming;
                    }
                    sd.shelves = Array.isArray(res.shelves) ? res.shelves : [];
                }
                renderSeerrDiscoverPreservingFocus();
            })
            .catch(function (err) {
                if (mySeq !== seerrDiscoverReqSeq || (err && err.name === 'AbortError')) {
                    return;
                }
                seerrDiscoverAbort = null;
                sd.loading = false;
                sd.loadingMore = false;
                sd.loadedFor = profKey;
                sd.error = (err && err.message) || 'Could not load Seerr Discover right now.';
                renderSeerrDiscoverPreservingFocus();
            });
    }

    function openSeerrDiscoverWithCriteria(patch) {
        if (!isSeerrDiscoverAllowed()) {
            showToast('Seerr Discover is not enabled for this profile.', 'info');
            return;
        }
        var sd = ensureSeerrDiscoverState();
        clearSeerrDiscoverFiltersOnly(sd);
        cancelSeerrDiscoverPendingUi();
        sd.lookupQuery = '';
        sd.lookupResults = [];
        sd.lookupLoading = false;
        sd.filtersOpen = Boolean(patch && patch.openFilters);
        if (patch && typeof patch === 'object') {
            if (patch.feed) { sd.feed = patch.feed; }
            if (patch.mediaType) { sd.mediaType = patch.mediaType; }
            if (patch.sortBy) { sd.sortBy = patch.sortBy; }
            if (Array.isArray(patch.genres)) { sd.genres = patch.genres.slice(); }
            if (patch.genreLabels && typeof patch.genreLabels === 'object') { sd.genreLabels = patch.genreLabels; }
            if (patch.studioId) { sd.studioId = Number(patch.studioId) || 0; sd.studioLabel = patch.studioLabel || ('Studio #' + sd.studioId); sd.feed = 'movies'; sd.mediaType = 'movie'; sd.lookupKind = 'studio'; }
            if (patch.networkId) { sd.networkId = Number(patch.networkId) || 0; sd.networkLabel = patch.networkLabel || ('Network #' + sd.networkId); sd.feed = 'tv'; sd.mediaType = 'tv'; sd.lookupKind = 'network'; }
            if (patch.personId) { sd.personId = Number(patch.personId) || 0; sd.personLabel = patch.personLabel || ('Person #' + sd.personId); sd.feed = 'movies'; }
            if (patch.collectionId) { sd.collectionId = Number(patch.collectionId) || 0; sd.collectionLabel = patch.collectionLabel || ('Collection #' + sd.collectionId); sd.feed = 'movies'; sd.mediaType = 'movie'; }
            if (Array.isArray(patch.keywords)) { sd.keywords = patch.keywords.slice(); }
            if (patch.keywordLabels && typeof patch.keywordLabels === 'object') { sd.keywordLabels = patch.keywordLabels; }
            if (patch.query) { sd.query = String(patch.query).trim(); sd.queryDraft = sd.query; }
        }
        state.activeCategory = 'discover';
        state.searchQuery = '';
        state.searchResults = null;
        state.seerrSearchResults = null;
        state.browseFilter = null;
        state.libraryBrowser = null;
        state.mobileSearchOpen = false;
        if (typeof isOnHomeRoute === 'function' && !isOnHomeRoute()) {
            window.location.hash = '#/home';
        }
        ensureSeerrDiscoverFiltersLoaded();
        loadSeerrDiscoverPage(false);
        var hubEl = document.getElementById('streamflix-cinema-hub');
        if (hubEl && hubEl.scrollIntoView) {
            try { hubEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' }); } catch (eScr) {}
        }
    }

    function runSeerrEntityLookup(kind, rawQuery) {
        var sd = ensureSeerrDiscoverState();
        var q = String(rawQuery || '').trim();
        sd.lookupKind = kind || 'studio';
        sd.lookupQuery = q;
        var myLookupSeq = ++seerrLookupReqSeq;
        if (seerrLookupAbort) {
            try { seerrLookupAbort.abort(); } catch (eLa) {}
            seerrLookupAbort = null;
        }
        if (q.length < 2) {
            sd.lookupLoading = false;
            sd.lookupResults = [];
            renderSeerrLookupResultsInline();
            return;
        }
        sd.lookupLoading = true;
        renderSeerrLookupResultsInline();
        seerrLookupAbort = typeof AbortController === 'function' ? new AbortController() : null;
        var activeProfId = (state.activeProfile && state.activeProfile.id) || '';
        var url = '/StreamFlix/Seerr/Discover/Lookup?kind=' + encodeURIComponent(sd.lookupKind)
            + '&query=' + encodeURIComponent(q)
            + '&profileId=' + encodeURIComponent(activeProfId);
        apiFetch(url, seerrLookupAbort ? { signal: seerrLookupAbort.signal } : {})
            .then(function (res) {
                if (myLookupSeq !== seerrLookupReqSeq || state.activeCategory !== 'discover') {
                    return;
                }
                seerrLookupAbort = null;
                sd.lookupLoading = false;
                sd.lookupResults = (res && Array.isArray(res.results)) ? res.results : [];
                renderSeerrLookupResultsInline();
            })
            .catch(function (err) {
                if (myLookupSeq !== seerrLookupReqSeq || (err && err.name === 'AbortError')) {
                    return;
                }
                seerrLookupAbort = null;
                sd.lookupLoading = false;
                sd.lookupResults = [];
                if (state.activeCategory === 'discover') {
                    renderSeerrLookupResultsInline();
                }
            });
    }

    function renderSeerrLookupResultsInline() {
        var host = document.getElementById('bfx-sd-lookup-results');
        if (!host) {
            return;
        }
        var sd = ensureSeerrDiscoverState();
        if (sd.lookupLoading) {
            host.innerHTML = '<div class="bfx-sd-lookup-empty">Searching…</div>';
            return;
        }
        if (!sd.lookupQuery || sd.lookupQuery.length < 2) {
            host.innerHTML = '';
            return;
        }
        if (!Array.isArray(sd.lookupResults) || sd.lookupResults.length === 0) {
            host.innerHTML = '<div class="bfx-sd-lookup-empty">No matching ' + escapeHtml(sd.lookupKind) + ' found.</div>';
            return;
        }
        host.innerHTML = sd.lookupResults.map(function (ent) {
            var img = (typeof ent.imageUrl === 'string' && /^https:\/\//i.test(ent.imageUrl)) ? ent.imageUrl : '';
            return '<button type="button" class="bfx-sd-lookup-chip" data-sd-pick-kind="' + escapeHtml(sd.lookupKind) + '" data-sd-pick-id="' + escapeHtml(String(ent.id)) + '" data-sd-pick-name="' + escapeHtml(ent.name || '') + '">'
                + (img ? '<img class="bfx-sd-lookup-thumb" src="' + escapeHtml(img) + '" alt="" referrerpolicy="no-referrer" />' : '')
                + '<span>' + escapeHtml(ent.name || '') + '</span>'
                + '</button>';
        }).join('');
        Array.prototype.forEach.call(host.querySelectorAll('[data-sd-pick-id]'), function (btn) {
            btn.addEventListener('click', function () {
                var k = btn.getAttribute('data-sd-pick-kind') || 'studio';
                var idNum = parseInt(btn.getAttribute('data-sd-pick-id'), 10);
                var name = btn.getAttribute('data-sd-pick-name') || '';
                if (!idNum || idNum <= 0) {
                    return;
                }
                if (k === 'studio') {
                    resetTypeBoundDiscoverFilters(sd, 'movie');
                    sd.studioId = idNum;
                    sd.studioLabel = name || ('Studio #' + idNum);
                    sd.networkId = 0;
                    sd.networkLabel = '';
                    sd.personId = 0;
                    sd.personLabel = '';
                    sd.collectionId = 0;
                    sd.collectionLabel = '';
                    sd.feed = 'movies';
                } else if (k === 'network') {
                    resetTypeBoundDiscoverFilters(sd, 'tv');
                    sd.networkId = idNum;
                    sd.networkLabel = name || ('Network #' + idNum);
                    sd.studioId = 0;
                    sd.studioLabel = '';
                    sd.personId = 0;
                    sd.personLabel = '';
                    sd.collectionId = 0;
                    sd.collectionLabel = '';
                    sd.feed = 'tv';
                } else if (k === 'person') {
                    sd.personId = idNum;
                    sd.personLabel = name || ('Person #' + idNum);
                    sd.collectionId = 0;
                    sd.collectionLabel = '';
                    sd.studioId = 0;
                    sd.studioLabel = '';
                    sd.networkId = 0;
                    sd.networkLabel = '';
                    if (sd.feed === 'overview' || sd.feed === 'watchlist') {
                        sd.feed = 'movies';
                    }
                } else if (k === 'keyword') {
                    if (sd.keywords.indexOf(idNum) === -1 && sd.keywords.length < 6) {
                        sd.keywords.push(idNum);
                        sd.keywordLabels[idNum] = name || ('Keyword #' + idNum);
                    }
                    if (sd.feed === 'overview' || sd.feed === 'trending' || sd.feed === 'watchlist') {
                        sd.feed = isDiscoverTvContext(sd) ? 'tv' : 'movies';
                    }
                }
                sd.lookupQuery = '';
                sd.lookupResults = [];
                sd.query = '';
                sd.queryDraft = '';
                loadSeerrDiscoverPage(false);
            });
        });
    }

    function buildSeerrActiveFilterChipsHtml(sd) {
        var chips = [];
        var addChip = function (kind, val, label) {
            chips.push(
                '<button type="button" class="bfx-sd-active-chip" data-sd-remove-kind="' + escapeHtml(kind) + '" data-sd-remove-val="' + escapeHtml(String(val)) + '" aria-label="Remove filter ' + escapeHtml(label) + '">'
                + '<span>' + escapeHtml(label) + '</span>'
                + icon('close')
                + '</button>'
            );
        };
        if (sd.collectionId > 0) {
            addChip('collection', sd.collectionId, 'Collection: ' + (sd.collectionLabel || sd.collectionName || ('#' + sd.collectionId)));
        }
        if (sd.personId > 0) {
            addChip('person', sd.personId, 'Person: ' + (sd.personLabel || ('#' + sd.personId)));
        }
        if (sd.studioId > 0) {
            addChip('studio', sd.studioId, 'Studio: ' + (sd.studioLabel || ('#' + sd.studioId)));
        }
        if (sd.networkId > 0) {
            addChip('network', sd.networkId, 'Network: ' + (sd.networkLabel || ('#' + sd.networkId)));
        }
        (sd.genres || []).forEach(function (gid) {
            var lbl = (sd.genreLabels && sd.genreLabels[gid]) || '';
            if (!lbl && sd.filtersData) {
                var src = (sd.mediaType === 'tv' ? sd.filtersData.tvGenres : sd.filtersData.movieGenres) || [];
                for (var i = 0; i < src.length; i++) {
                    if (src[i] && Number(src[i].id) === Number(gid)) { lbl = src[i].name; break; }
                }
            }
            addChip('genre', gid, lbl || ('Genre #' + gid));
        });
        (sd.watchProviders || []).forEach(function (pid) {
            var pLbl = (sd.providerLabels && sd.providerLabels[pid]) || '';
            if (!pLbl && sd.filtersData) {
                var pSrc = (sd.mediaType === 'tv' ? sd.filtersData.tvWatchProviders : sd.filtersData.movieWatchProviders) || [];
                for (var j = 0; j < pSrc.length; j++) {
                    if (pSrc[j] && Number(pSrc[j].id) === Number(pid)) { pLbl = pSrc[j].name; break; }
                }
            }
            addChip('provider', pid, pLbl || ('Provider #' + pid));
        });
        (sd.keywords || []).forEach(function (kid) {
            addChip('keyword', kid, '#' + ((sd.keywordLabels && sd.keywordLabels[kid]) || String(kid)));
        });
        if (sd.yearFrom || sd.yearTo) {
            addChip('year', '1', 'Year: ' + (sd.yearFrom || '…') + '–' + (sd.yearTo || 'Now'));
        }
        if (sd.minRating) {
            addChip('rating', sd.minRating, 'Rating ' + sd.minRating + '+');
        }
        if (sd.language) {
            addChip('language', sd.language, 'Lang: ' + sd.language.toUpperCase());
        }
        if (sd.certification) {
            addChip('certification', sd.certification, 'Rated: ' + sd.certification);
        }
        if (sd.runtimePreset) {
            var rtMap = { short: 'Under 90m', mid: '90–120m', long: '2h+' };
            addChip('runtime', sd.runtimePreset, rtMap[sd.runtimePreset] || sd.runtimePreset);
        }
        if (sd.availability === 'requestable') {
            addChip('availability', 'requestable', 'Not in Library');
        }
        if (sd.sortBy && sd.sortBy !== 'popularity.desc') {
            var sortLabels = {
                'vote_average.desc': 'Top Rated',
                'release_date.desc': 'Newest First',
                'first_air_date.desc': 'Newest First',
                'release_date.asc': 'Oldest First',
                'first_air_date.asc': 'Oldest First',
                'original_title.asc': 'Title A–Z',
                'original_name.asc': 'Title A–Z',
                'revenue.desc': 'Box Office'
            };
            addChip('sort', sd.sortBy, 'Sort: ' + (sortLabels[sd.sortBy] || sd.sortBy));
        }
        if (!chips.length) {
            return '';
        }
        return '<div class="bfx-sd-active-chips">'
            + chips.join('')
            + '<button type="button" class="bfx-sd-clear-all" id="bfx-sd-clear-all-btn">Clear all</button>'
            + '</div>';
    }

    function buildSeerrGenreChipButtonsHtml(list, sd, allLabel, chipClass) {
        var hasGenre = Array.isArray(sd.genres) && sd.genres.length > 0;
        return '<button type="button" class="' + chipClass + (!hasGenre ? ' is-active' : '') + '" data-sd-qgenre="0">' + escapeHtml(allLabel) + '</button>'
            + list.slice(0, 18).map(function (g) {
                var active = hasGenre && sd.genres.indexOf(Number(g.id)) !== -1;
                return '<button type="button" class="' + chipClass + (active ? ' is-active' : '') + '" data-sd-qgenre="' + escapeHtml(String(g.id)) + '" data-sd-genre-name="' + escapeHtml(g.name || '') + '">' + escapeHtml(g.name || '') + '</button>';
            }).join('');
    }

    function buildSeerrQuickGenreStripHtml(sd) {
        if (!sd || sd.query || sd.collectionId > 0 || sd.personId > 0 || sd.feed === 'watchlist') {
            return '';
        }
        var fd = sd.filtersData;
        var isTv = isDiscoverTvContext(sd);
        var list = fd ? ((isTv ? fd.tvGenres : fd.movieGenres) || []) : [];
        if (!list.length) {
            return '';
        }
        return ''
            + '<div class="bfx-sd-genre-strip" role="navigation" aria-label="Quick genre filter">'
            + buildSeerrGenreChipButtonsHtml(list, sd, 'All Genres', 'bfx-sd-gchip')
            + '</div>';
    }

    function buildSeerrSpotlightInnerHtml(sd) {
        var items = getSeerrSpotlightItems(sd);
        if (!items.length) {
            return '';
        }
        var idx = ((sd.spotlightIdx || 0) % items.length + items.length) % items.length;
        var item = items[idx];
        var isTv = String(item.mediaType || '').toLowerCase() === 'tv';
        var rawSt = Number(item.mediaStatus) || 1;
        var status = rawSt === 7 ? 1 : rawSt;
        var verifiedJfId = typeof resolveSeerrLocalJellyfinId === 'function' ? resolveSeerrLocalJellyfinId(item) : normalizeVerifiedJfId(item.jellyfinMediaId);
        var isAvailable = status === 5 || Boolean(verifiedJfId && status === 1);
        var isPending = !isAvailable && (status === 2 || status === 3);
        var isPartial = !isAvailable && status === 4;
        var rating = item.rating ? Number(item.rating).toFixed(1) : '';
        var bgSafe = safeCssUrl(item.backdropUrl || '');
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();

        var primaryLabel = isAvailable
            ? (verifiedJfId ? 'Watch in Library' : 'Available in Seerr')
            : (isPending
                ? 'Requested'
                : (isTv ? (isPartial ? 'Request More Seasons' : 'Request Series') : 'Request Movie'));
        var primaryIcon = isAvailable ? (verifiedJfId ? 'play' : 'check') : (isPending ? 'check' : 'plus');
        var primaryAct = (isAvailable && verifiedJfId)
            ? 'watch'
            : ((!isTv && status === 1 && !isPending) ? 'quick-request' : 'details');
        var primaryCls = isAvailable ? 'is-available' : (isPending ? 'is-pending' : '');

        var showSpotStatus = isAvailable || isPending || isPartial;
        var statusBadgeCls = isAvailable ? 'is-available' : (isPending ? 'is-pending' : 'is-partial');
        var statusBadgeText = isAvailable ? 'Available' : (isPending ? 'Requested' : 'Partially Available');

        return ''
            + (bgSafe ? '<div class="bfx-sd-spot-bg" style="background-image:url(\'' + escapeHtml(bgSafe) + '\');" aria-hidden="true"></div>' : '')
            + '<div class="bfx-sd-spot-scrim" aria-hidden="true"></div>'
            + '<div class="bfx-sd-spot-content">'
            + '  <div class="bfx-sd-spot-badges">'
            + '    <span class="bfx-sd-spot-kicker">' + icon('seerrIcon') + '<span>' + (isKids ? 'FAMILY' : 'TRENDING') + '<span class="bfx-sd-spot-kicker-long">' + (isKids ? ' PICKS' : ' ON SEERR') + '</span></span></span>'
            + '    <span class="bfx-sd-spot-sep" aria-hidden="true">·</span>'
            + '    <span class="bfx-seerr-type">' + (isTv ? 'SERIES' : 'MOVIE') + '</span>'
            + (showSpotStatus ? ('    <span class="bfx-seerr-badge ' + statusBadgeCls + '">' + escapeHtml(statusBadgeText) + '</span>') : '')
            + '  </div>'
            + '  <h2 class="bfx-sd-spot-title">' + escapeHtml(item.title || '') + '</h2>'
            + '  <div class="bfx-sd-spot-meta">'
            + (rating ? '<span class="streamflix-hero-rating">' + icon('star') + escapeHtml(rating) + '</span>' : '')
            + (item.year ? '<span>' + escapeHtml(String(item.year)) + '</span>' : '')
            + '  </div>'
            + (item.overview ? '<p class="bfx-sd-spot-overview">' + escapeHtml(item.overview) + '</p>' : '')
            + '  <div class="bfx-sd-spot-actions">'
            + '    <button type="button" class="streamflix-btn-primary bfx-sd-spot-cta ' + primaryCls + '" data-sd-spot-act="' + primaryAct + '">' + icon(primaryIcon) + '<span>' + escapeHtml(primaryLabel) + '</span></button>'
            + '    <button type="button" class="streamflix-ghost-btn bfx-sd-spot-info" data-sd-spot-act="details">' + icon('info') + '<span>Details</span></button>'
            + '  </div>'
            + '</div>'
            + (items.length > 1
                ? ('<div class="bfx-sd-spot-nav">'
                    + '  <button type="button" class="bfx-sd-spot-arrow" data-sd-spot-step="-1" aria-label="Previous featured title">' + icon('chevronLeft') + '</button>'
                    + '  <div class="bfx-sd-spot-dots">'
                    + items.map(function (_, dIdx) {
                        return '<button type="button" class="bfx-sd-spot-dot' + (dIdx === idx ? ' is-active' : '') + '" data-sd-spot-dot="' + dIdx + '" aria-label="Slide ' + (dIdx + 1) + '"></button>';
                    }).join('')
                    + '  </div>'
                    + '  <button type="button" class="bfx-sd-spot-arrow" data-sd-spot-step="1" aria-label="Next featured title">' + icon('chevronRight') + '</button>'
                    + '</div>')
                : '');
    }

    function renderSeerrSpotlightInto(spotEl, sd) {
        if (!spotEl) {
            return;
        }
        var items = getSeerrSpotlightItems(sd);
        if (!items.length) {
            spotEl.innerHTML = '';
            return;
        }
        var activeEl = document.activeElement;
        var focusStep = (activeEl && spotEl.contains(activeEl)) ? activeEl.getAttribute('data-sd-spot-step') : null;
        var focusDot = (activeEl && spotEl.contains(activeEl)) ? activeEl.getAttribute('data-sd-spot-dot') : null;
        spotEl.innerHTML = buildSeerrSpotlightInnerHtml(sd);
        var idx = ((sd.spotlightIdx || 0) % items.length + items.length) % items.length;
        var activeItem = items[idx];
        var ctaBtn = spotEl.querySelector('[data-sd-spot-act]');
        Array.prototype.forEach.call(spotEl.querySelectorAll('[data-sd-spot-act]'), function (btn) {
            btn.addEventListener('click', function () {
                var act = btn.getAttribute('data-sd-spot-act');
                if (act === 'watch') {
                    var jfId = typeof resolveSeerrLocalJellyfinId === 'function' ? resolveSeerrLocalJellyfinId(activeItem) : normalizeVerifiedJfId(activeItem.jellyfinMediaId);
                    if (jfId && typeof openHeroDetailModalById === 'function') {
                        openHeroDetailModalById(jfId);
                        return;
                    }
                } else if (act === 'quick-request' && typeof quickRequestSeerrMovie === 'function') {
                    quickRequestSeerrMovie(activeItem);
                    return;
                }
                openSeerrRequestModal(activeItem);
            });
        });
        Array.prototype.forEach.call(spotEl.querySelectorAll('[data-sd-spot-step]'), function (btn) {
            btn.addEventListener('click', function () {
                var delta = parseInt(btn.getAttribute('data-sd-spot-step'), 10) || 1;
                sd.spotlightIdx = (idx + delta + items.length) % items.length;
                renderSeerrSpotlightInto(spotEl, sd);
            });
        });
        Array.prototype.forEach.call(spotEl.querySelectorAll('[data-sd-spot-dot]'), function (btn) {
            btn.addEventListener('click', function () {
                sd.spotlightIdx = parseInt(btn.getAttribute('data-sd-spot-dot'), 10) || 0;
                renderSeerrSpotlightInto(spotEl, sd);
            });
        });
        if (ctaBtn) {
            spotEl.setAttribute('data-spot-idx', String(idx));
        }
        if (focusStep) {
            var restoredStep = spotEl.querySelector('[data-sd-spot-step="' + focusStep + '"]');
            if (restoredStep && restoredStep.focus) { try { restoredStep.focus({ preventScroll: true }); } catch (eFs) {} }
        } else if (focusDot !== null && focusDot !== '') {
            var restoredDot = spotEl.querySelector('[data-sd-spot-dot="' + String(idx) + '"]');
            if (restoredDot && restoredDot.focus) { try { restoredDot.focus({ preventScroll: true }); } catch (eFd) {} }
        }
    }

    function buildSeerrDiscoverDrawerHtml(sd) {
        var isTv = isDiscoverTvContext(sd);
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var fd = sd.filtersData || {};
        var provList = (isTv ? fd.tvWatchProviders : fd.movieWatchProviders) || [];
        var langList = Array.isArray(fd.languages) ? fd.languages : [];

        var sortOptions = isTv
            ? [
                { v: 'popularity.desc', l: 'Most Popular' },
                { v: 'vote_average.desc', l: 'Top Rated' },
                { v: 'first_air_date.desc', l: 'Newest First' },
                { v: 'first_air_date.asc', l: 'Oldest First' },
                { v: 'original_name.asc', l: 'Title A–Z' }
            ]
            : [
                { v: 'popularity.desc', l: 'Most Popular' },
                { v: 'vote_average.desc', l: 'Top Rated' },
                { v: 'release_date.desc', l: 'Newest First' },
                { v: 'release_date.asc', l: 'Oldest First' },
                { v: 'revenue.desc', l: 'Box Office' },
                { v: 'original_title.asc', l: 'Title A–Z' }
            ];
        var certOptions = isTv
            ? (isKids ? ['', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG'] : ['', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'])
            : (isKids ? ['', 'G', 'PG'] : ['', 'G', 'PG', 'PG-13', 'R', 'NC-17']);

        var provsHtml = provList.length
            ? provList.slice(0, 18).map(function (p) {
                var active = sd.watchProviders.indexOf(Number(p.id)) !== -1;
                var logo = (typeof p.imageUrl === 'string' && /^https:\/\//i.test(p.imageUrl)) ? p.imageUrl : '';
                return '<button type="button" class="bfx-sd-chip bfx-sd-prov-chip' + (active ? ' is-active' : '') + '" data-sd-prov="' + escapeHtml(String(p.id)) + '" data-sd-prov-name="' + escapeHtml(p.name || '') + '">'
                    + (logo ? '<img class="bfx-sd-prov-logo" src="' + escapeHtml(logo) + '" alt="" referrerpolicy="no-referrer" />' : '')
                    + '<span>' + escapeHtml(p.name || '') + '</span>'
                    + '</button>';
            }).join('')
            : '<span class="bfx-sd-muted">' + (sd.filtersLoading ? 'Loading providers…' : 'No providers for region') + '</span>';

        var regionOpts = SEERR_WATCH_REGIONS.map(function (r) {
            return '<option value="' + escapeHtml(r.code) + '"' + (r.code === (sd.watchRegion || 'US') ? ' selected' : '') + '>' + escapeHtml(r.code + ' · ' + r.label) + '</option>';
        }).join('');

        var langOpts = '<option value="">Any Language</option>' + langList.map(function (lg) {
            return '<option value="' + escapeHtml(lg.code) + '"' + (lg.code === sd.language ? ' selected' : '') + '>' + escapeHtml(lg.name) + '</option>';
        }).join('');

        var activeCnt = countActiveSeerrDiscoverFilters(sd);
        var showDrawerGenres = !sd.query && !(sd.collectionId > 0) && !(sd.personId > 0) && sd.feed !== 'watchlist';
        var drawerGenreList = showDrawerGenres ? ((isTv ? fd.tvGenres : fd.movieGenres) || []) : [];
        var drawerGenresHtml = drawerGenreList.length
            ? ('  <div class="bfx-sd-section bfx-sd-drawer-genres-sec">'
                + '    <div class="bfx-sd-sec-head"><span class="bfx-sd-label">Genres</span></div>'
                + '    <div class="bfx-sd-chips-wrap bfx-sd-drawer-genre-scroll">'
                + buildSeerrGenreChipButtonsHtml(drawerGenreList, sd, 'All', 'bfx-sd-chip')
                + '    </div>'
                + '  </div>')
            : '';

        return ''
            + '<div class="bfx-sd-drawer-backdrop" id="bfx-sd-drawer-backdrop">'
            + '<div class="bfx-sd-drawer" id="bfx-sd-drawer" role="dialog" aria-label="Discover filters">'
            + '  <div class="bfx-sd-drawer-head">'
            + '    <span class="bfx-sd-drawer-handle" aria-hidden="true"></span>'
            + '    <div class="bfx-sd-drawer-head-row">'
            + '      <div class="bfx-sd-drawer-title">' + icon('sliders') + '<span>Filters</span>' + (activeCnt > 0 ? ('<span class="bfx-sd-filter-cnt">' + activeCnt + '</span>') : '') + '</div>'
            + '      <button type="button" class="bfx-sd-drawer-close" id="bfx-sd-drawer-close" aria-label="Close filters">' + icon('close') + '</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-sd-drawer-body" id="bfx-sd-drawer-body">'
            + drawerGenresHtml
            + '  <div class="bfx-sd-pill-groups">'
            + '    <div class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Type</span>'
            + '      <div class="bfx-sd-seg">'
            + '        <button type="button" class="bfx-sd-seg-btn' + (!isTv ? ' is-active' : '') + '" data-sd-type="movie">Movies</button>'
            + '        <button type="button" class="bfx-sd-seg-btn' + (isTv ? ' is-active' : '') + '" data-sd-type="tv">TV Series</button>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Availability</span>'
            + '      <div class="bfx-sd-seg">'
            + '        <button type="button" class="bfx-sd-seg-btn' + (sd.availability !== 'requestable' ? ' is-active' : '') + '" data-sd-avail="all">All Titles</button>'
            + '        <button type="button" class="bfx-sd-seg-btn' + (sd.availability === 'requestable' ? ' is-active' : '') + '" data-sd-avail="requestable">Not in Library</button>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Min Rating</span>'
            + '      <div class="bfx-sd-seg">'
            + [{ v: '', l: 'Any' }, { v: '6', l: '6+' }, { v: '7', l: '7+' }, { v: '7.5', l: '7.5+' }, { v: '8', l: '8+' }].map(function (r) {
                return '<button type="button" class="bfx-sd-seg-btn' + (String(sd.minRating || '') === r.v ? ' is-active' : '') + '" data-sd-rating="' + r.v + '">' + r.l + '</button>';
            }).join('')
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Runtime</span>'
            + '      <div class="bfx-sd-seg">'
            + [{ v: '', l: 'Any' }, { v: 'short', l: '< 90m' }, { v: 'mid', l: '90–120m' }, { v: 'long', l: '2h+' }].map(function (rt) {
                return '<button type="button" class="bfx-sd-seg-btn' + ((sd.runtimePreset || '') === rt.v ? ' is-active' : '') + '" data-sd-runtime="' + rt.v + '">' + rt.l + '</button>';
            }).join('')
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-sd-controls-grid">'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Sort By</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-sort-sel">'
            + sortOptions.map(function (o) {
                return '<option value="' + escapeHtml(o.v) + '"' + (o.v === sd.sortBy ? ' selected' : '') + '>' + escapeHtml(o.l) + '</option>';
            }).join('')
            + '      </select>'
            + '    </label>'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Language</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-lang-sel">' + langOpts + '</select>'
            + '    </label>'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Certification</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-cert-sel">'
            + certOptions.map(function (c) {
                return '<option value="' + escapeHtml(c) + '"' + (c === sd.certification ? ' selected' : '') + '>' + escapeHtml(c || (isKids ? 'Kids Safe (Up to ' + (isTv ? 'TV-PG' : 'PG') + ')' : 'Any Rating')) + '</option>';
            }).join('')
            + '      </select>'
            + '    </label>'
            + '    <div class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Release Year</span>'
            + '      <div class="bfx-sd-year-row">'
            + '        <input type="number" class="bfx-sd-input" id="bfx-sd-year-from" min="1900" max="2035" placeholder="From" value="' + escapeHtml(String(sd.yearFrom || '')) + '" aria-label="Release year from" />'
            + '        <span class="bfx-sd-sep">–</span>'
            + '        <input type="number" class="bfx-sd-input" id="bfx-sd-year-to" min="1900" max="2035" placeholder="To" value="' + escapeHtml(String(sd.yearTo || '')) + '" aria-label="Release year to" />'
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-sd-era-row">'
            + '    <span class="bfx-sd-label">Quick Era</span>'
            + '    <div class="bfx-sd-chips-wrap">'
            + SEERR_ERA_PRESETS.map(function (er) {
                var actEra = String(sd.yearFrom || '') === er.from && String(sd.yearTo || '') === er.to;
                return '<button type="button" class="bfx-sd-chip' + (actEra ? ' is-active' : '') + '" data-sd-era-from="' + er.from + '" data-sd-era-to="' + er.to + '">' + er.label + '</button>';
            }).join('')
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-sd-section">'
            + '    <div class="bfx-sd-sec-head">'
            + '      <span class="bfx-sd-label">Streaming Services</span>'
            + '      <select class="streamflix-select bfx-sd-region-sel" id="bfx-sd-region-sel" aria-label="Watch region">' + regionOpts + '</select>'
            + '    </div>'
            + '    <div class="bfx-sd-chips-wrap bfx-sd-prov-scroll">' + provsHtml + '</div>'
            + '  </div>'
            + '  <div class="bfx-sd-section">'
            + '    <div class="bfx-sd-sec-head"><span class="bfx-sd-label">Filter by Studio, TV Network, Person or Keyword</span></div>'
            + '    <div class="bfx-sd-lookup-row">'
            + '      <select class="streamflix-select bfx-sd-lookup-kind" id="bfx-sd-lookup-kind" aria-label="Entity type">'
            + '        <option value="studio"' + (sd.lookupKind === 'studio' ? ' selected' : '') + '>Studio</option>'
            + '        <option value="network"' + (sd.lookupKind === 'network' ? ' selected' : '') + '>TV Network</option>'
            + '        <option value="person"' + (sd.lookupKind === 'person' ? ' selected' : '') + '>Person</option>'
            + '        <option value="keyword"' + (sd.lookupKind === 'keyword' ? ' selected' : '') + '>Keyword</option>'
            + '      </select>'
            + '      <input type="search" class="bfx-sd-input bfx-sd-lookup-input" id="bfx-sd-lookup-input" placeholder="Search e.g. A24, HBO, Christopher Nolan, cyberpunk…" value="' + escapeHtml(sd.lookupQuery || '') + '" autocomplete="off" spellcheck="false" />'
            + '    </div>'
            + '    <div class="bfx-sd-lookup-results" id="bfx-sd-lookup-results"></div>'
            + '  </div>'
            + '  </div>'
            + '  <div class="bfx-sd-drawer-foot">'
            + '    <span class="bfx-sd-muted bfx-sd-drawer-status">' + (activeCnt > 0 ? (activeCnt + ' active filter' + (activeCnt === 1 ? '' : 's')) : 'Showing all matching Seerr titles') + '</span>'
            + '    <div class="bfx-sd-drawer-foot-btns">'
            + (activeCnt > 0 ? '<button type="button" class="streamflix-ghost-btn bfx-sd-foot-btn" id="bfx-sd-drawer-reset">Reset</button>' : '')
            + '      <button type="button" class="streamflix-btn-primary bfx-sd-foot-btn bfx-sd-foot-done" id="bfx-sd-drawer-done">Done</button>'
            + '    </div>'
            + '  </div>'
            + '</div>'
            + '</div>';
    }

    function buildSeerrDiscoverHubHtml() {
        if (!isSeerrDiscoverAllowed()) {
            return buildEmptyStateHtml('seerrIcon', 'Seerr Discover is unavailable', 'Ask your server administrator to configure Seerr and enable Discover.');
        }
        var sd = ensureSeerrDiscoverState();
        var profKey = getSeerrDiscoverProfileKey();
        if (!sd.loading && sd.loadedFor !== profKey) {
            ensureSeerrDiscoverFiltersLoaded();
            setTimeout(function () {
                if (state.activeCategory === 'discover' && sd.loadedFor !== getSeerrDiscoverProfileKey() && !sd.loading) {
                    loadSeerrDiscoverPage(false);
                }
            }, 0);
        }

        var isGuest = typeof isGuestPassSession === 'function' && isGuestPassSession();
        var activeCount = countActiveSeerrDiscoverFilters(sd);
        var feedTabs = [
            { id: 'overview', label: 'Overview' },
            { id: 'movies', label: 'Movies' },
            { id: 'tv', label: 'Series' },
            { id: 'trending', label: 'Trending' },
            { id: 'upcoming_movies', label: 'Upcoming' }
        ];
        if (!isGuest) {
            feedTabs.push({ id: 'watchlist', label: 'Watchlist' });
        }

        var curFeedTab = sd.feed || 'overview';
        if (curFeedTab === 'upcoming_tv') {
            curFeedTab = 'upcoming_movies';
        }

        var draftVal = typeof sd.queryDraft === 'string' ? sd.queryDraft : (sd.query || '');
        var headerHtml = ''
            + '<section class="streamflix-row bfx-sd-header-sec" data-row-id="seerr-discover-header">'
            + '  <div class="bfx-sd-header">'
            + '    <div class="bfx-sd-cmdbar">'
            + '      <div class="streamflix-FilterPills bfx-sd-feed-pills" role="tablist" aria-label="Discover feeds">'
            + feedTabs.map(function (ft) {
                var isAct = curFeedTab === ft.id && !sd.query && !sd.collectionId && !sd.personId;
                return '<button type="button" class="streamflix-pill' + (isAct ? ' active' : '') + '" data-sd-feed="' + escapeHtml(ft.id) + '" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '">' + escapeHtml(ft.label) + '</button>';
            }).join('')
            + '      </div>'
            + '      <div class="bfx-sd-toolbar-right">'
            + '        <div class="bfx-sd-search-wrap">'
            + '          <span class="bfx-sd-search-ico">' + icon('search') + '</span>'
            + '          <input type="search" id="bfx-sd-query-input" class="bfx-sd-search-input" placeholder="Search titles or ID…" value="' + escapeHtml(draftVal) + '" autocomplete="off" spellcheck="false" aria-label="Search Seerr titles or tmdb:, imdb:, tvdb: ID" />'
            + (draftVal ? '<button type="button" class="bfx-sd-search-clr" id="bfx-sd-query-clear" aria-label="Clear search">' + icon('close') + '</button>' : '')
            + '        </div>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-sd-filter-toggle' + (sd.filtersOpen || activeCount > 0 ? ' is-active' : '') + '" id="bfx-sd-filter-toggle" aria-label="' + (activeCount > 0 ? ('Filters (' + activeCount + ' active)') : 'Filters') + '" aria-expanded="' + (sd.filtersOpen ? 'true' : 'false') + '">'
            + icon('sliders')
            + '<span class="bfx-sd-filter-lbl">Filters</span>'
            + (activeCount > 0 ? '<span class="bfx-sd-filter-cnt">' + activeCount + '</span>' : '')
            + '</button>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-sd-action-btn" data-open-seerr-requests="1" title="View Media Requests" aria-label="View Media Requests">' + icon('clock') + '<span>Requests</span></button>'
            + '      </div>'
            + '    </div>'
            + (curFeedTab === 'upcoming_movies' && !sd.query && !sd.collectionId && !sd.personId
                ? ('<div class="bfx-sd-sub-toggle">'
                    + '<button type="button" class="bfx-sd-chip' + (sd.feed === 'upcoming_movies' ? ' is-active' : '') + '" data-sd-feed="upcoming_movies">Upcoming Movies</button>'
                    + '<button type="button" class="bfx-sd-chip' + (sd.feed === 'upcoming_tv' ? ' is-active' : '') + '" data-sd-feed="upcoming_tv">Upcoming Series</button>'
                    + '</div>')
                : '')
            + buildSeerrQuickGenreStripHtml(sd)
            + buildSeerrActiveFilterChipsHtml(sd)
            + (sd.filtersOpen ? buildSeerrDiscoverDrawerHtml(sd) : '')
            + '  </div>'
            + '</section>';

        var bodyHtml = '';
        if (sd.loading) {
            bodyHtml = '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading Discover from Seerr…</span></div>';
        } else if (sd.error) {
            bodyHtml = '<section class="streamflix-row" data-row-id="seerr-discover-error">'
                + '<div class="bfx-sd-error-box">'
                + '  <p>' + escapeHtml(sd.error) + '</p>'
                + '  <button type="button" class="streamflix-ghost-btn" id="bfx-sd-retry-btn">' + icon('refresh') + '<span>Retry</span></button>'
                + '</div>'
                + '</section>';
        } else if (sd.feed === 'overview' && !hasActiveSeerrDiscoverCriteria(sd) && !sd.query) {
            var spotItems = getSeerrSpotlightItems(sd);
            if (spotItems.length > 0) {
                bodyHtml += '<section class="streamflix-row bfx-sd-spot-sec" data-row-id="sd-spotlight">'
                    + '<div class="bfx-sd-spotlight" id="bfx-sd-spotlight">' + buildSeerrSpotlightInnerHtml(sd) + '</div>'
                    + '</section>';
            }
            if (Array.isArray(sd.shelves) && sd.shelves.length > 0) {
                sd.shelves.forEach(function (shelf) {
                    if (!shelf || !Array.isArray(shelf.items) || !shelf.items.length) {
                        return;
                    }
                    var targetFeed = shelf.key === 'trending'
                        ? 'trending'
                        : (shelf.key === 'popular_movies' || shelf.key === 'top_rated_movies'
                            ? 'movies'
                            : (shelf.key === 'popular_tv' || shelf.key === 'top_rated_tv'
                                ? 'tv'
                                : (shelf.key === 'upcoming_tv' ? 'upcoming_tv' : 'upcoming_movies')));
                    var sortHint = (shelf.key === 'top_rated_movies' || shelf.key === 'top_rated_tv') ? 'vote_average.desc' : '';
                    var exploreBtn = '<button type="button" class="streamflix-row-link" data-sd-shelf-more="' + escapeHtml(targetFeed) + '" data-sd-shelf-sort="' + escapeHtml(sortHint) + '">' + escapeHtml(sfT('explore_all')) + ' ›</button>';
                    bodyHtml += buildRowHtml(
                        'sd-shelf-' + shelf.key,
                        '<span class="streamflix-row-title-text">' + escapeHtml(shelf.title || 'Discover') + '</span>',
                        shelf.items.map(buildSeerrCardHtml).join(''),
                        { actionHtml: exploreBtn, className: 'bfx-sd-shelf' }
                    );
                });
            } else if (!sd.loading) {
                bodyHtml = buildEmptyStateHtml('seerrIcon', 'No Discover titles returned', 'Check that Seerr is online and reachable from your Jellyfin server.');
            }
        } else {
            if (sd.collectionId > 0 && sd.collectionName) {
                var colBg = safeCssUrl(sd.collectionBackdropUrl || '');
                bodyHtml += '<section class="streamflix-row" data-row-id="sd-collection-banner">'
                    + '<div class="bfx-sd-col-banner"' + (colBg ? (' style="background-image:url(\'' + escapeHtml(colBg) + '\');"') : '') + '>'
                    + '  <div class="bfx-sd-col-scrim"></div>'
                    + '  <div class="bfx-sd-col-copy">'
                    + '    <span class="bfx-sd-col-kicker">' + icon('collection') + '<span>COLLECTION</span></span>'
                    + '    <h3>' + escapeHtml(sd.collectionName) + '</h3>'
                    + (sd.collectionOverview ? '<p>' + escapeHtml(sd.collectionOverview) + '</p>' : '')
                    + '  </div>'
                    + '</div>'
                    + '</section>';
            }

            if (sd.feed === 'watchlist' && !sd.mappedToSeerrUser && !sd.query && !sd.collectionId && !sd.personId) {
                bodyHtml += buildEmptyStateHtml(
                    'bookmark',
                    'No Seerr account matched to this profile',
                    'Link your Jellyfin user or email to a Seerr account to view your personal Watchlist here.'
                );
            } else if (Array.isArray(sd.results) && sd.results.length > 0) {
                var gridTitle = sd.query
                    ? ('Search: “' + sd.query + '”')
                    : (sd.collectionId > 0
                        ? (sd.collectionName || sd.collectionLabel || 'Collection')
                        : (sd.personId > 0
                            ? ('Credits: ' + (sd.personLabel || ('#' + sd.personId)))
                            : (sd.feed === 'watchlist'
                                ? 'Your Seerr Watchlist'
                                : (sd.feed === 'trending'
                                    ? 'Trending Now'
                                    : (sd.feed === 'upcoming_movies'
                                        ? 'Upcoming Movies'
                                        : (sd.feed === 'upcoming_tv'
                                            ? 'Upcoming Series'
                                            : (sd.feed === 'tv' ? 'Discover Series' : 'Discover Movies')))))));
                var fmtCount = formatDiscoverCount(sd.totalResults);
                var countBadge = fmtCount ? ('<span class="streamflix-row-count">' + escapeHtml(fmtCount) + '</span>') : '';
                var canLoadMore = (sd.page || 1) < (sd.totalPages || 1) && !sd.collectionId && !sd.personId;
                var loadMoreMeta = fmtCount ? ('Showing ' + sd.results.length + ' of ' + fmtCount) : '';
                bodyHtml += '<section class="streamflix-row streamflix-row-grid bfx-sd-grid-sec" data-row-id="seerr-discover-grid">'
                    + '  <div class="streamflix-row-header"><h2 class="streamflix-row-title"><span class="streamflix-row-title-text">' + escapeHtml(gridTitle) + '</span>' + countBadge + '</h2></div>'
                    + '  <div class="streamflix-grid">' + sd.results.map(buildSeerrCardHtml).join('') + '</div>'
                    + (canLoadMore
                        ? ('  <div class="bfx-sd-loadmore-wrap">'
                            + (loadMoreMeta ? '<span class="bfx-sd-loadmore-meta">' + escapeHtml(loadMoreMeta) + '</span>' : '')
                            + '    <button type="button" class="streamflix-ghost-btn bfx-sd-loadmore-btn" id="bfx-sd-loadmore-btn"' + (sd.loadingMore ? ' disabled' : '') + '>' + (sd.loadingMore ? 'Loading more…' : 'Load More') + '</button>'
                            + '  </div>')
                        : '')
                    + '</section>';
            } else if (!sd.loading) {
                var hasAnyResettable = activeCount > 0 || Boolean(sd.query);
                bodyHtml += buildEmptyStateHtml(
                    'seerrIcon',
                    sd.feed === 'watchlist' ? 'Your Seerr Watchlist is empty' : 'No matching titles found',
                    sd.feed === 'watchlist'
                        ? 'Titles added to your Watchlist in Seerr will show up here.'
                        : 'Try relaxing one of your filters or searching by title or TMDB / IMDb ID.'
                )
                    + (hasAnyResettable
                        ? '<div class="bfx-sd-empty-reset"><button type="button" class="streamflix-ghost-btn" id="bfx-sd-empty-reset-btn">' + icon('refresh') + '<span>Reset Filters</span></button></div>'
                        : '');
            }
        }

        return headerHtml + bodyHtml;
    }

    function bindSeerrDiscoverHubInteractive(rowsScope) {
        stopSeerrSpotlightTimer();
        if (!rowsScope || state.activeCategory !== 'discover') {
            clearSeerrDiscoverMobileInputFocus();
            syncSeerrDiscoverSheetBodyClass(false);
            return;
        }
        var sd = ensureSeerrDiscoverState();
        syncSeerrDiscoverSheetBodyClass(Boolean(sd.filtersOpen));

        if ((window.innerWidth || 1024) <= 640 && !sd.filtersOpen) {
            var feedStripEl = rowsScope.querySelector('.bfx-sd-feed-pills');
            var activeFeedBtn = feedStripEl ? feedStripEl.querySelector('.streamflix-pill.active') : null;
            if (feedStripEl && activeFeedBtn && feedStripEl.scrollLeft === 0) {
                var targetLeft = Math.max(0, activeFeedBtn.offsetLeft - Math.round((feedStripEl.clientWidth - activeFeedBtn.offsetWidth) / 2));
                if (targetLeft > 0) {
                    feedStripEl.scrollLeft = targetLeft;
                }
            }
        }

        var spotEl = rowsScope.querySelector('#bfx-sd-spotlight');
        if (spotEl) {
            renderSeerrSpotlightInto(spotEl, sd);
            var spotItems = getSeerrSpotlightItems(sd);
            if (spotItems.length > 1 && !spotEl.__bfxSwipeBound) {
                spotEl.__bfxSwipeBound = true;
                var spTouchX = 0;
                var spTouchY = 0;
                var spTracking = false;
                spotEl.addEventListener('touchstart', function (ev) {
                    if (!ev.touches || ev.touches.length !== 1) {
                        spTracking = false;
                        return;
                    }
                    if (ev.target && ev.target.closest && ev.target.closest('button, a, input')) {
                        spTracking = false;
                        return;
                    }
                    spTouchX = ev.touches[0].clientX;
                    spTouchY = ev.touches[0].clientY;
                    spTracking = true;
                }, { passive: true });
                spotEl.addEventListener('touchcancel', function () {
                    spTracking = false;
                }, { passive: true });
                spotEl.addEventListener('touchend', function (ev) {
                    if (!spTracking || !ev.changedTouches || !ev.changedTouches.length) {
                        return;
                    }
                    spTracking = false;
                    var dx = ev.changedTouches[0].clientX - spTouchX;
                    var dy = ev.changedTouches[0].clientY - spTouchY;
                    var curSpotList = getSeerrSpotlightItems(sd);
                    if (curSpotList.length > 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                        sd.spotlightIdx = ((sd.spotlightIdx || 0) + (dx < 0 ? 1 : -1) + curSpotList.length) % curSpotList.length;
                        renderSeerrSpotlightInto(spotEl, sd);
                    }
                }, { passive: true });
            }
            if (spotItems.length > 1 && !(typeof prefersReducedMotion === 'function' && prefersReducedMotion())) {
                var spotHovered = false;
                spotEl.addEventListener('mouseenter', function () { spotHovered = true; });
                spotEl.addEventListener('mouseleave', function () { spotHovered = false; });
                spotEl.addEventListener('focusin', function () { spotHovered = true; });
                spotEl.addEventListener('focusout', function () { spotHovered = false; });
                seerrSpotlightTimer = setInterval(function () {
                    if (state.activeCategory !== 'discover' || !document.body.contains(spotEl)) {
                        stopSeerrSpotlightTimer();
                        return;
                    }
                    if (spotHovered || document.hidden
                        || (typeof isVideoPlayerActive === 'function' && isVideoPlayerActive())
                        || (typeof isGateOpen === 'function' && isGateOpen())
                        || state.activeDetailModal
                        || document.querySelector('.streamflix-modal-backdrop')) {
                        return;
                    }
                    if (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) {
                        stopSeerrSpotlightTimer();
                        return;
                    }
                    var curList = getSeerrSpotlightItems(sd);
                    if (curList.length > 1) {
                        sd.spotlightIdx = ((sd.spotlightIdx || 0) + 1) % curList.length;
                        renderSeerrSpotlightInto(spotEl, sd);
                    }
                }, 9000);
            }
        }

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-sd-feed]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                cancelSeerrDiscoverPendingUi();
                var nextFeed = btn.getAttribute('data-sd-feed') || 'overview';
                sd.feed = nextFeed;
                sd.query = '';
                sd.queryDraft = '';
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
                if (nextFeed === 'tv' || nextFeed === 'upcoming_tv') {
                    resetTypeBoundDiscoverFilters(sd, 'tv');
                } else if (nextFeed === 'movies' || nextFeed === 'upcoming_movies') {
                    resetTypeBoundDiscoverFilters(sd, 'movie');
                } else if (nextFeed === 'overview' || nextFeed === 'trending' || nextFeed === 'watchlist') {
                    clearSeerrDiscoverFiltersOnly(sd);
                    sd.feed = nextFeed;
                }
                loadSeerrDiscoverPage(false);
            });
        });

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-sd-qgenre]'), function (gBtn) {
            if (gBtn.__bfxBound) { return; }
            gBtn.__bfxBound = true;
            gBtn.addEventListener('click', function () {
                var gid = parseInt(gBtn.getAttribute('data-sd-qgenre'), 10);
                var gName = gBtn.getAttribute('data-sd-genre-name') || '';
                if (!gid) {
                    sd.genres = [];
                    sd.genreLabels = {};
                    loadSeerrDiscoverPage(false);
                    return;
                }
                var idx = sd.genres.indexOf(gid);
                if (idx !== -1) {
                    sd.genres.splice(idx, 1);
                } else if (sd.genres.length < 8) {
                    sd.genres.push(gid);
                    if (gName) { sd.genreLabels[gid] = gName; }
                }
                if (sd.feed === 'overview' || sd.feed === 'trending' || sd.feed === 'watchlist' || sd.feed === 'upcoming_movies' || sd.feed === 'upcoming_tv') {
                    var targetTvG = isDiscoverTvContext(sd);
                    sd.mediaType = targetTvG ? 'tv' : 'movie';
                    sd.feed = targetTvG ? 'tv' : 'movies';
                }
                sd.query = '';
                sd.queryDraft = '';
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
                loadSeerrDiscoverPage(false);
            });
        });

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-sd-shelf-more]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var nextFeed = btn.getAttribute('data-sd-shelf-more') || 'movies';
                var nextSort = btn.getAttribute('data-sd-shelf-sort') || '';
                clearSeerrDiscoverFiltersOnly(sd);
                sd.feed = nextFeed;
                sd.mediaType = (nextFeed === 'tv' || nextFeed === 'upcoming_tv') ? 'tv' : 'movie';
                if (nextSort) {
                    sd.sortBy = nextSort;
                }
                loadSeerrDiscoverPage(false);
            });
        });

        var filterToggle = rowsScope.querySelector('#bfx-sd-filter-toggle');
        if (filterToggle && !filterToggle.__bfxBound) {
            filterToggle.__bfxBound = true;
            filterToggle.addEventListener('click', function () {
                sd.filtersOpen = !sd.filtersOpen;
                if (sd.filtersOpen) {
                    ensureSeerrDiscoverFiltersLoaded();
                } else {
                    if (seerrLookupTimer) { clearTimeout(seerrLookupTimer); seerrLookupTimer = null; }
                }
                renderSeerrDiscoverPreservingFocus();
            });
        }

        var queryInput = rowsScope.querySelector('#bfx-sd-query-input');
        if (queryInput && !queryInput.__bfxBound) {
            queryInput.__bfxBound = true;
            queryInput.addEventListener('focus', function () {
                if ((window.innerWidth || 1024) <= 640 && document.body) {
                    seerrDiscoverInputFocused = true;
                    document.body.classList.add('bfx-mobile-search-focused');
                }
            });
            queryInput.addEventListener('blur', function () {
                clearSeerrDiscoverMobileInputFocus();
            });
            var commitDiscoverQuery = function (rawVal) {
                if (seerrQueryDebounceTimer) {
                    clearTimeout(seerrQueryDebounceTimer);
                    seerrQueryDebounceTimer = null;
                }
                var v = String(rawVal || '').trim();
                sd.queryDraft = rawVal || '';
                if (!v) {
                    if (sd.query) {
                        sd.query = '';
                        loadSeerrDiscoverPage(false);
                    }
                    return;
                }
                if (v.length < 2) {
                    return;
                }
                sd.query = v;
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
                loadSeerrDiscoverPage(false);
            };
            queryInput.addEventListener('input', function () {
                var val = queryInput.value;
                sd.queryDraft = val;
                if (seerrQueryDebounceTimer) {
                    clearTimeout(seerrQueryDebounceTimer);
                    seerrQueryDebounceTimer = null;
                }
                var trimmed = String(val || '').trim();
                if (!trimmed) {
                    if (sd.query) {
                        sd.query = '';
                        loadSeerrDiscoverPage(false);
                    }
                    return;
                }
                if (trimmed.length >= 2) {
                    seerrQueryDebounceTimer = setTimeout(function () {
                        if (state.activeCategory === 'discover' && sd.queryDraft === val) {
                            commitDiscoverQuery(val);
                        }
                    }, 380);
                }
            });
            queryInput.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter') {
                    ev.preventDefault();
                    commitDiscoverQuery(queryInput.value);
                } else if (ev.key === 'Escape' && (queryInput.value || sd.query)) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    queryInput.value = '';
                    commitDiscoverQuery('');
                }
            });
            queryInput.addEventListener('search', function () {
                if (!queryInput.value && (sd.query || sd.queryDraft)) {
                    commitDiscoverQuery('');
                }
            });
        }

        var queryClear = rowsScope.querySelector('#bfx-sd-query-clear');
        if (queryClear && !queryClear.__bfxBound) {
            queryClear.__bfxBound = true;
            queryClear.addEventListener('click', function () {
                if (seerrQueryDebounceTimer) { clearTimeout(seerrQueryDebounceTimer); seerrQueryDebounceTimer = null; }
                sd.query = '';
                sd.queryDraft = '';
                loadSeerrDiscoverPage(false);
            });
        }

        var retryBtn = rowsScope.querySelector('#bfx-sd-retry-btn');
        if (retryBtn && !retryBtn.__bfxBound) {
            retryBtn.__bfxBound = true;
            retryBtn.addEventListener('click', function () {
                loadSeerrDiscoverPage(false);
            });
        }

        var loadMoreBtn = rowsScope.querySelector('#bfx-sd-loadmore-btn');
        if (loadMoreBtn && !loadMoreBtn.__bfxBound) {
            loadMoreBtn.__bfxBound = true;
            loadMoreBtn.addEventListener('click', function () {
                loadSeerrDiscoverPage(true);
            });
        }

        var resetAllFiltersNow = function () {
            var prevFeed = sd.feed;
            clearSeerrDiscoverFiltersOnly(sd);
            sd.feed = prevFeed || 'overview';
            loadSeerrDiscoverPage(false);
        };

        var clearAllBtn = rowsScope.querySelector('#bfx-sd-clear-all-btn');
        if (clearAllBtn && !clearAllBtn.__bfxBound) {
            clearAllBtn.__bfxBound = true;
            clearAllBtn.addEventListener('click', resetAllFiltersNow);
        }

        var emptyResetBtn = rowsScope.querySelector('#bfx-sd-empty-reset-btn');
        if (emptyResetBtn && !emptyResetBtn.__bfxBound) {
            emptyResetBtn.__bfxBound = true;
            emptyResetBtn.addEventListener('click', resetAllFiltersNow);
        }

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-sd-remove-kind]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var k = btn.getAttribute('data-sd-remove-kind');
                var v = btn.getAttribute('data-sd-remove-val');
                if (k === 'genre') {
                    sd.genres = sd.genres.filter(function (g) { return String(g) !== String(v); });
                } else if (k === 'provider') {
                    sd.watchProviders = sd.watchProviders.filter(function (p) { return String(p) !== String(v); });
                } else if (k === 'keyword') {
                    sd.keywords = sd.keywords.filter(function (kw) { return String(kw) !== String(v); });
                } else if (k === 'collection') {
                    sd.collectionId = 0; sd.collectionLabel = '';
                } else if (k === 'person') {
                    sd.personId = 0; sd.personLabel = '';
                } else if (k === 'studio') {
                    sd.studioId = 0; sd.studioLabel = '';
                } else if (k === 'network') {
                    sd.networkId = 0; sd.networkLabel = '';
                } else if (k === 'year') {
                    sd.yearFrom = ''; sd.yearTo = '';
                } else if (k === 'rating') {
                    sd.minRating = '';
                } else if (k === 'language') {
                    sd.language = '';
                } else if (k === 'certification') {
                    sd.certification = '';
                } else if (k === 'runtime') {
                    sd.runtimePreset = '';
                } else if (k === 'availability') {
                    sd.availability = 'all';
                } else if (k === 'sort') {
                    sd.sortBy = 'popularity.desc';
                }
                loadSeerrDiscoverPage(false);
            });
        });

        var drawerBackdropEl = rowsScope.querySelector('#bfx-sd-drawer-backdrop');
        var drawerEl = rowsScope.querySelector('#bfx-sd-drawer');
        var closeDrawerSheet = function () {
            sd.filtersOpen = false;
            syncSeerrDiscoverSheetBodyClass(false);
            renderSeerrDiscoverPreservingFocus();
        };
        if (drawerBackdropEl && !drawerBackdropEl.__bfxBound) {
            drawerBackdropEl.__bfxBound = true;
            drawerBackdropEl.addEventListener('click', function (ev) {
                if (ev.target === drawerBackdropEl && sd.filtersOpen) {
                    closeDrawerSheet();
                }
            });
        }
        if (drawerEl) {
            var headCloseBtn = drawerEl.querySelector('#bfx-sd-drawer-close');
            if (headCloseBtn) {
                headCloseBtn.addEventListener('click', closeDrawerSheet);
            }
            var ensureFilterFeed = function () {
                if (sd.feed === 'overview' || sd.feed === 'trending' || sd.feed === 'watchlist' || sd.feed === 'upcoming_movies' || sd.feed === 'upcoming_tv') {
                    var targetTvF = isDiscoverTvContext(sd);
                    sd.mediaType = targetTvF ? 'tv' : 'movie';
                    sd.feed = targetTvF ? 'tv' : 'movies';
                }
                sd.query = '';
                sd.queryDraft = '';
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
            };

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-type]'), function (btn) {
                btn.addEventListener('click', function () {
                    var nextType = btn.getAttribute('data-sd-type') === 'tv' ? 'tv' : 'movie';
                    resetTypeBoundDiscoverFilters(sd, nextType);
                    sd.feed = nextType === 'tv' ? 'tv' : 'movies';
                    sd.collectionId = 0; sd.collectionLabel = '';
                    loadSeerrDiscoverPage(false);
                });
            });

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-avail]'), function (btn) {
                btn.addEventListener('click', function () {
                    sd.availability = btn.getAttribute('data-sd-avail') === 'requestable' ? 'requestable' : 'all';
                    loadSeerrDiscoverPage(false);
                });
            });

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-rating]'), function (btn) {
                btn.addEventListener('click', function () {
                    sd.minRating = btn.getAttribute('data-sd-rating') || '';
                    ensureFilterFeed();
                    loadSeerrDiscoverPage(false);
                });
            });

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-runtime]'), function (btn) {
                btn.addEventListener('click', function () {
                    sd.runtimePreset = btn.getAttribute('data-sd-runtime') || '';
                    ensureFilterFeed();
                    loadSeerrDiscoverPage(false);
                });
            });

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-era-from]'), function (btn) {
                btn.addEventListener('click', function () {
                    var f = btn.getAttribute('data-sd-era-from') || '';
                    var t = btn.getAttribute('data-sd-era-to') || '';
                    if (String(sd.yearFrom || '') === f && String(sd.yearTo || '') === t) {
                        sd.yearFrom = '';
                        sd.yearTo = '';
                    } else {
                        sd.yearFrom = f;
                        sd.yearTo = t;
                    }
                    ensureFilterFeed();
                    loadSeerrDiscoverPage(false);
                });
            });

            [
                { sel: '#bfx-sd-sort-sel', prop: 'sortBy', def: 'popularity.desc', needFeed: true },
                { sel: '#bfx-sd-lang-sel', prop: 'language', def: '', needFeed: true },
                { sel: '#bfx-sd-cert-sel', prop: 'certification', def: '', needFeed: true }
            ].forEach(function (spec) {
                var el = drawerEl.querySelector(spec.sel);
                if (!el) { return; }
                el.addEventListener('change', function () {
                    sd[spec.prop] = el.value || spec.def;
                    if (spec.needFeed) { ensureFilterFeed(); }
                    loadSeerrDiscoverPage(false);
                });
            });

            var yrFromEl = drawerEl.querySelector('#bfx-sd-year-from');
            var yrToEl = drawerEl.querySelector('#bfx-sd-year-to');
            var applyYearChange = function () {
                sd.yearFrom = yrFromEl ? String(yrFromEl.value || '').trim() : '';
                sd.yearTo = yrToEl ? String(yrToEl.value || '').trim() : '';
                ensureFilterFeed();
                loadSeerrDiscoverPage(false);
            };
            if (yrFromEl) { yrFromEl.addEventListener('change', applyYearChange); }
            if (yrToEl) { yrToEl.addEventListener('change', applyYearChange); }

            var regSel = drawerEl.querySelector('#bfx-sd-region-sel');
            if (regSel) {
                regSel.addEventListener('change', function () {
                    sd.watchRegion = regSel.value || 'US';
                    sd.watchProviders = [];
                    sd.providerLabels = {};
                    if (sd.filtersData) {
                        sd.filtersData.movieWatchProviders = [];
                        sd.filtersData.tvWatchProviders = [];
                    }
                    ensureSeerrDiscoverFiltersLoaded(sd.watchRegion);
                    if (sd.feed === 'movies' || sd.feed === 'tv') {
                        loadSeerrDiscoverPage(false);
                    } else {
                        renderSeerrDiscoverPreservingFocus();
                    }
                });
            }

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-prov]'), function (pBtn) {
                pBtn.addEventListener('click', function () {
                    var pid = parseInt(pBtn.getAttribute('data-sd-prov'), 10);
                    var pName = pBtn.getAttribute('data-sd-prov-name') || '';
                    if (!pid) { return; }
                    var idx = sd.watchProviders.indexOf(pid);
                    if (idx !== -1) {
                        sd.watchProviders.splice(idx, 1);
                    } else if (sd.watchProviders.length < 10) {
                        sd.watchProviders.push(pid);
                        if (pName) { sd.providerLabels[pid] = pName; }
                    }
                    ensureFilterFeed();
                    loadSeerrDiscoverPage(false);
                });
            });

            var lkKind = drawerEl.querySelector('#bfx-sd-lookup-kind');
            var lkInput = drawerEl.querySelector('#bfx-sd-lookup-input');
            if (lkKind) {
                lkKind.addEventListener('change', function () {
                    sd.lookupKind = lkKind.value || 'studio';
                    if (lkInput && String(lkInput.value || '').trim().length >= 2) {
                        runSeerrEntityLookup(sd.lookupKind, lkInput.value);
                    } else {
                        sd.lookupResults = [];
                        renderSeerrLookupResultsInline();
                    }
                });
            }
            if (lkInput) {
                lkInput.addEventListener('input', function () {
                    sd.lookupQuery = lkInput.value;
                    if (seerrLookupTimer) {
                        clearTimeout(seerrLookupTimer);
                        seerrLookupTimer = null;
                    }
                    var val = lkInput.value;
                    seerrLookupTimer = setTimeout(function () {
                        runSeerrEntityLookup(sd.lookupKind, val);
                    }, 260);
                });
                if (sd.lookupQuery && sd.lookupResults.length > 0) {
                    renderSeerrLookupResultsInline();
                }
            }

            var doneBtn = drawerEl.querySelector('#bfx-sd-drawer-done');
            if (doneBtn) {
                doneBtn.addEventListener('click', closeDrawerSheet);
            }
            var resetBtn = drawerEl.querySelector('#bfx-sd-drawer-reset');
            if (resetBtn) {
                resetBtn.addEventListener('click', resetAllFiltersNow);
            }
        }
    }

    function loadSeerrSimilarSectionForDetailModal(fullItem, modalBackdrop, isModalClosedFn, closeModalFn) {
        if (!fullItem || !modalBackdrop || !isSeerrDiscoverAllowed()) {
            return;
        }
        var itemType = String(fullItem.Type || '');
        if (itemType !== 'Movie' && itemType !== 'Series') {
            return;
        }
        var provIds = fullItem.ProviderIds || {};
        var rawTmdb = provIds.Tmdb || provIds.tmdb || provIds.TMDB || '';
        var tmdbId = parseInt(String(rawTmdb || '').trim(), 10);
        if (!tmdbId || tmdbId <= 0) {
            return;
        }
        var container = modalBackdrop.querySelector('#streamflix-detail-seerr-similar-section');
        if (!container) {
            return;
        }
        var mediaPath = itemType === 'Series' ? 'tv' : 'movie';
        var loadedKey = mediaPath + ':' + tmdbId;
        if (container.getAttribute('data-bfx-seerr-sim-key') === loadedKey) {
            return;
        }
        container.setAttribute('data-bfx-seerr-sim-key', loadedKey);

        var activeKind = 'recommendations';
        var activeProfId = (state.activeProfile && state.activeProfile.id) || '';

        function fetchKind(kind) {
            activeKind = kind;
            var url = '/StreamFlix/Seerr/Similar/' + encodeURIComponent(mediaPath) + '/' + encodeURIComponent(String(tmdbId))
                + '?kind=' + encodeURIComponent(kind)
                + '&profileId=' + encodeURIComponent(activeProfId);
            apiFetch(url, { epochScope: 'modal' })
                .then(function (res) {
                    if (!modalBackdrop.parentNode || (typeof isModalClosedFn === 'function' && isModalClosedFn())) {
                        return;
                    }
                    var items = (res && Array.isArray(res.results)) ? res.results : [];
                    items = items.filter(function (x) {
                        return x && Number(x.tmdbId) > 0 && Number(x.tmdbId) !== tmdbId;
                    }).slice(0, 12);
                    if (!items.length) {
                        if (kind === 'recommendations') {
                            container.innerHTML = '';
                        }
                        return;
                    }
                    var sd = ensureSeerrDiscoverState();
                    sd.detailSimilarPool = items;
                    container.innerHTML = ''
                        + '<div class="bfx-sd-detail-head">'
                        + '  <h3 class="streamflix-detail-h3">' + icon('seerrIcon') + '<span>Discover Similar via Seerr</span></h3>'
                        + '  <div class="bfx-sd-detail-tabs">'
                        + '    <button type="button" class="bfx-sd-chip' + (activeKind === 'recommendations' ? ' is-active' : '') + '" data-sd-sim-kind="recommendations">Recommended</button>'
                        + '    <button type="button" class="bfx-sd-chip' + (activeKind === 'similar' ? ' is-active' : '') + '" data-sd-sim-kind="similar">Similar</button>'
                        + '  </div>'
                        + '</div>'
                        + '<div class="streamflix-detail-grid bfx-sd-detail-grid">' + items.map(buildSeerrCardHtml).join('') + '</div>';
                    bindSeerrCardsInContainer(container);
                    Array.prototype.forEach.call(container.querySelectorAll('[data-sd-sim-kind]'), function (btn) {
                        btn.addEventListener('click', function () {
                            var nextKind = btn.getAttribute('data-sd-sim-kind') || 'recommendations';
                            if (nextKind !== activeKind) {
                                fetchKind(nextKind);
                            }
                        });
                    });
                    if (!container.__bfxSimWatchCloseBound) {
                        container.__bfxSimWatchCloseBound = true;
                        container.addEventListener('click', function (ev) {
                            var cardEl = ev.target && ev.target.closest ? ev.target.closest('[data-seerr-key]') : null;
                            if (!cardEl) {
                                return;
                            }
                            var actEl = ev.target && ev.target.closest ? ev.target.closest('[data-seerr-act]') : null;
                            var act = actEl ? actEl.getAttribute('data-seerr-act') : '';
                            if (act === 'open-jf' && typeof closeModalFn === 'function') {
                                closeModalFn();
                            }
                        }, true);
                    }
                })
                .catch(function () {});
        }

        fetchKind('recommendations');
    }
