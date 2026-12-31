    /* =====================================================================
     *  Seerr Discover Hub & Per-TMDB-ID Discovery (Issue #75)
     * ===================================================================== */

    var seerrDiscoverReqSeq = 0;
    var seerrLookupReqSeq = 0;
    var seerrDiscoverAbort = null;
    var seerrFiltersAbort = null;
    var seerrLookupAbort = null;
    var seerrLookupTimer = null;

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

    function isSeerrDiscoverAllowed() {
        return Boolean(
            isCurrentProfileSeerrAllowed()
            && state.config
            && state.config.enableSeerrDiscover !== false
        );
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
            page: 1,
            totalPages: 1,
            totalResults: 0,
            mappedToSeerrUser: false,
            results: [],
            shelves: [],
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

    function cancelSeerrDiscoverPendingUi() {
        seerrLookupReqSeq++;
        if (seerrLookupAbort) {
            try { seerrLookupAbort.abort(); } catch (eLa) {}
            seerrLookupAbort = null;
        }
        if (seerrLookupTimer) {
            clearTimeout(seerrLookupTimer);
            seerrLookupTimer = null;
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
        renderCinemaHubContents();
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
                if (sd.sortBy === 'title.asc' || sd.sortBy === 'title.desc') {
                    sd.sortBy = 'popularity.desc';
                } else if (sd.sortBy === 'release_date.desc') {
                    sd.sortBy = 'first_air_date.desc';
                } else if (sd.sortBy === 'release_date.asc') {
                    sd.sortBy = 'first_air_date.asc';
                }
            } else {
                sd.networkId = 0;
                sd.networkLabel = '';
                if (sd.sortBy === 'first_air_date.desc') {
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

    function clearSeerrDiscoverFiltersOnly(sd) {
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
                if (state.activeCategory === 'discover' && sd.filtersOpen) {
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
            if (patch.studioId) { sd.studioId = Number(patch.studioId) || 0; sd.studioLabel = patch.studioLabel || ('Studio #' + sd.studioId); sd.feed = 'movies'; sd.mediaType = 'movie'; }
            if (patch.networkId) { sd.networkId = Number(patch.networkId) || 0; sd.networkLabel = patch.networkLabel || ('Network #' + sd.networkId); sd.feed = 'tv'; sd.mediaType = 'tv'; }
            if (patch.personId) { sd.personId = Number(patch.personId) || 0; sd.personLabel = patch.personLabel || ('Person #' + sd.personId); sd.feed = 'movies'; }
            if (patch.collectionId) { sd.collectionId = Number(patch.collectionId) || 0; sd.collectionLabel = patch.collectionLabel || ('Collection #' + sd.collectionId); sd.feed = 'movies'; sd.mediaType = 'movie'; }
            if (Array.isArray(patch.keywords)) { sd.keywords = patch.keywords.slice(); }
            if (patch.keywordLabels && typeof patch.keywordLabels === 'object') { sd.keywordLabels = patch.keywordLabels; }
            if (patch.query) { sd.query = String(patch.query).trim(); }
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
                    sd.studioId = idNum;
                    sd.studioLabel = name || ('Studio #' + idNum);
                    sd.networkId = 0;
                    sd.networkLabel = '';
                    sd.personId = 0;
                    sd.personLabel = '';
                    sd.collectionId = 0;
                    sd.collectionLabel = '';
                    sd.feed = 'movies';
                    sd.mediaType = 'movie';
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
                        sd.feed = sd.mediaType === 'tv' ? 'tv' : 'movies';
                    }
                }
                sd.lookupQuery = '';
                sd.lookupResults = [];
                sd.query = '';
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
            addChip('availability', 'requestable', 'Requestable Only');
        }
        if (sd.sortBy && sd.sortBy !== 'popularity.desc') {
            var sortLabels = {
                'vote_average.desc': 'Top Rated',
                'release_date.desc': 'Newest First',
                'first_air_date.desc': 'Newest First',
                'release_date.asc': 'Oldest First',
                'first_air_date.asc': 'Oldest First',
                'title.asc': 'Title A–Z'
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

    function buildSeerrDiscoverDrawerHtml(sd) {
        var isTv = sd.feed === 'tv' || sd.feed === 'upcoming_tv' || (sd.feed !== 'movies' && sd.mediaType === 'tv');
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var fd = sd.filtersData || {};
        var genreList = (isTv ? fd.tvGenres : fd.movieGenres) || [];
        var provList = (isTv ? fd.tvWatchProviders : fd.movieWatchProviders) || [];
        var langList = Array.isArray(fd.languages) ? fd.languages : [];

        var sortOptions = isTv
            ? [
                { v: 'popularity.desc', l: 'Most Popular' },
                { v: 'vote_average.desc', l: 'Top Rated' },
                { v: 'first_air_date.desc', l: 'Newest First' },
                { v: 'first_air_date.asc', l: 'Oldest First' }
            ]
            : [
                { v: 'popularity.desc', l: 'Most Popular' },
                { v: 'vote_average.desc', l: 'Top Rated' },
                { v: 'release_date.desc', l: 'Newest First' },
                { v: 'release_date.asc', l: 'Oldest First' },
                { v: 'title.asc', l: 'Title A–Z' }
            ];
        var certOptions = isTv
            ? (isKids ? ['', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG'] : ['', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'])
            : (isKids ? ['', 'G', 'PG'] : ['', 'G', 'PG', 'PG-13', 'R', 'NC-17']);

        var genresHtml = genreList.length
            ? genreList.map(function (g) {
                var active = sd.genres.indexOf(Number(g.id)) !== -1;
                return '<button type="button" class="bfx-sd-chip' + (active ? ' is-active' : '') + '" data-sd-genre="' + escapeHtml(String(g.id)) + '" data-sd-genre-name="' + escapeHtml(g.name || '') + '">' + escapeHtml(g.name || '') + '</button>';
            }).join('')
            : '<span class="bfx-sd-muted">' + (sd.filtersLoading ? 'Loading genres…' : 'Genres unavailable') + '</span>';

        var provsHtml = provList.length
            ? provList.slice(0, 16).map(function (p) {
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

        return ''
            + '<div class="bfx-sd-drawer" id="bfx-sd-drawer">'
            + '  <div class="bfx-sd-controls-grid">'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Media Type</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-type-sel">'
            + '        <option value="movie"' + (!isTv ? ' selected' : '') + '>Movies</option>'
            + '        <option value="tv"' + (isTv ? ' selected' : '') + '>TV Series</option>'
            + '      </select>'
            + '    </label>'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Sort By</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-sort-sel">'
            + sortOptions.map(function (o) {
                return '<option value="' + escapeHtml(o.v) + '"' + (o.v === sd.sortBy ? ' selected' : '') + '>' + escapeHtml(o.l) + '</option>';
            }).join('')
            + '      </select>'
            + '    </label>'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Availability</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-avail-sel">'
            + '        <option value="all"' + (sd.availability !== 'requestable' ? ' selected' : '') + '>All Titles</option>'
            + '        <option value="requestable"' + (sd.availability === 'requestable' ? ' selected' : '') + '>Requestable Only</option>'
            + '      </select>'
            + '    </label>'
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Min Rating</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-rating-sel">'
            + '        <option value="">Any</option>'
            + ['6', '7', '7.5', '8', '8.5'].map(function (r) {
                return '<option value="' + r + '"' + (String(sd.minRating) === r ? ' selected' : '') + '>' + r + '+ ★</option>';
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
            + '    <label class="bfx-sd-field">'
            + '      <span class="bfx-sd-label">Runtime</span>'
            + '      <select class="streamflix-select bfx-sd-select" id="bfx-sd-runtime-sel">'
            + '        <option value=""' + (!sd.runtimePreset ? ' selected' : '') + '>Any Length</option>'
            + '        <option value="short"' + (sd.runtimePreset === 'short' ? ' selected' : '') + '>Under 90 min</option>'
            + '        <option value="mid"' + (sd.runtimePreset === 'mid' ? ' selected' : '') + '>90 – 120 min</option>'
            + '        <option value="long"' + (sd.runtimePreset === 'long' ? ' selected' : '') + '>Over 2 hours</option>'
            + '      </select>'
            + '    </label>'
            + '  </div>'
            + '  <div class="bfx-sd-section">'
            + '    <div class="bfx-sd-sec-head"><span class="bfx-sd-label">Genres</span></div>'
            + '    <div class="bfx-sd-chips-wrap">' + genresHtml + '</div>'
            + '  </div>'
            + '  <div class="bfx-sd-section">'
            + '    <div class="bfx-sd-sec-head">'
            + '      <span class="bfx-sd-label">Streaming Services</span>'
            + '      <select class="streamflix-select bfx-sd-region-sel" id="bfx-sd-region-sel" aria-label="Watch region">' + regionOpts + '</select>'
            + '    </div>'
            + '    <div class="bfx-sd-chips-wrap">' + provsHtml + '</div>'
            + '  </div>'
            + '  <div class="bfx-sd-section">'
            + '    <div class="bfx-sd-sec-head"><span class="bfx-sd-label">Filter by Studio, Person or Keyword</span></div>'
            + '    <div class="bfx-sd-lookup-row">'
            + '      <select class="streamflix-select bfx-sd-lookup-kind" id="bfx-sd-lookup-kind" aria-label="Entity type">'
            + '        <option value="studio"' + (sd.lookupKind === 'studio' ? ' selected' : '') + '>Studio</option>'
            + '        <option value="person"' + (sd.lookupKind === 'person' ? ' selected' : '') + '>Person</option>'
            + '        <option value="keyword"' + (sd.lookupKind === 'keyword' ? ' selected' : '') + '>Keyword</option>'
            + '      </select>'
            + '      <input type="search" class="bfx-sd-input bfx-sd-lookup-input" id="bfx-sd-lookup-input" placeholder="Search e.g. A24, Christopher Nolan, cyberpunk…" value="' + escapeHtml(sd.lookupQuery || '') + '" autocomplete="off" spellcheck="false" />'
            + '    </div>'
            + '    <div class="bfx-sd-lookup-results" id="bfx-sd-lookup-results"></div>'
            + '  </div>'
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

        var headerHtml = ''
            + '<section class="streamflix-row bfx-sd-header-sec" data-row-id="seerr-discover-header">'
            + '  <div class="bfx-sd-header">'
            + '    <div class="bfx-sd-head-top">'
            + '      <div class="bfx-sd-title-group">'
            + '        <span class="bfx-sd-brand-pill">' + icon('seerrIcon') + '<span>DISCOVER</span></span>'
            + '        <h2 class="streamflix-row-title">Discover &amp; Request</h2>'
            + '      </div>'
            + '      <div class="bfx-sd-head-actions">'
            + '        <button type="button" class="streamflix-ghost-btn bfx-sd-action-btn" data-open-seerr-requests="1">' + icon('clock') + '<span>Requests</span></button>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-sd-toolbar">'
            + '      <div class="streamflix-FilterPills bfx-sd-feed-pills" role="tablist" aria-label="Discover feeds">'
            + feedTabs.map(function (ft) {
                var isAct = curFeedTab === ft.id && !sd.query && !sd.collectionId && !sd.personId;
                return '<button type="button" class="streamflix-pill' + (isAct ? ' active' : '') + '" data-sd-feed="' + escapeHtml(ft.id) + '" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '">' + escapeHtml(ft.label) + '</button>';
            }).join('')
            + '      </div>'
            + '      <div class="bfx-sd-toolbar-right">'
            + '        <div class="bfx-sd-search-wrap">'
            + '          <span class="bfx-sd-search-ico">' + icon('search') + '</span>'
            + '          <input type="search" id="bfx-sd-query-input" class="bfx-sd-search-input" placeholder="Title, tmdb:, imdb:, tvdb:…" value="' + escapeHtml(sd.query || '') + '" autocomplete="off" spellcheck="false" aria-label="Search Seerr or external ID" />'
            + (sd.query ? '<button type="button" class="bfx-sd-search-clr" id="bfx-sd-query-clear" aria-label="Clear search">' + icon('close') + '</button>' : '')
            + '        </div>'
            + '        <button type="button" class="streamflix-ghost-btn bfx-sd-filter-toggle' + (sd.filtersOpen || activeCount > 0 ? ' is-active' : '') + '" id="bfx-sd-filter-toggle" aria-expanded="' + (sd.filtersOpen ? 'true' : 'false') + '">'
            + icon('sliders')
            + '<span>Filters</span>'
            + (activeCount > 0 ? '<span class="bfx-sd-filter-cnt">' + activeCount + '</span>' : '')
            + '</button>'
            + '      </div>'
            + '    </div>'
            + (curFeedTab === 'upcoming_movies' && !sd.query && !sd.collectionId && !sd.personId
                ? ('<div class="bfx-sd-sub-toggle">'
                    + '<button type="button" class="bfx-sd-chip' + (sd.feed === 'upcoming_movies' ? ' is-active' : '') + '" data-sd-feed="upcoming_movies">Upcoming Movies</button>'
                    + '<button type="button" class="bfx-sd-chip' + (sd.feed === 'upcoming_tv' ? ' is-active' : '') + '" data-sd-feed="upcoming_tv">Upcoming Series</button>'
                    + '</div>')
                : '')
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
                        { actionHtml: exploreBtn }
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
                var countBadge = sd.totalResults > 0 ? ('<span class="streamflix-row-count">' + sd.totalResults + '</span>') : '';
                var canLoadMore = (sd.page || 1) < (sd.totalPages || 1) && !sd.collectionId && !sd.personId;
                bodyHtml += '<section class="streamflix-row streamflix-row-grid" data-row-id="seerr-discover-grid">'
                    + '  <div class="streamflix-row-header"><h2 class="streamflix-row-title"><span class="streamflix-row-title-text">' + escapeHtml(gridTitle) + '</span>' + countBadge + '</h2></div>'
                    + '  <div class="streamflix-grid">' + sd.results.map(buildSeerrCardHtml).join('') + '</div>'
                    + (canLoadMore
                        ? ('  <div class="bfx-sd-loadmore-wrap"><button type="button" class="streamflix-ghost-btn bfx-sd-loadmore-btn" id="bfx-sd-loadmore-btn"' + (sd.loadingMore ? ' disabled' : '') + '>' + (sd.loadingMore ? 'Loading more…' : 'Load More') + '</button></div>')
                        : '')
                    + '</section>';
            } else if (!sd.loading) {
                bodyHtml += buildEmptyStateHtml(
                    'seerrIcon',
                    sd.feed === 'watchlist' ? 'Your Seerr Watchlist is empty' : 'No matching titles found',
                    sd.feed === 'watchlist'
                        ? 'Titles added to your Watchlist in Seerr will show up here.'
                        : 'Try relaxing one of your filters or searching by title or TMDB / IMDb ID.'
                );
            }
        }

        return headerHtml + bodyHtml;
    }

    function bindSeerrDiscoverHubInteractive(rowsScope) {
        if (!rowsScope || state.activeCategory !== 'discover') {
            return;
        }
        var sd = ensureSeerrDiscoverState();

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-sd-feed]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var nextFeed = btn.getAttribute('data-sd-feed') || 'overview';
                sd.feed = nextFeed;
                sd.query = '';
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
                    cancelSeerrDiscoverPendingUi();
                }
                renderSeerrDiscoverPreservingFocus();
            });
        }

        var queryInput = rowsScope.querySelector('#bfx-sd-query-input');
        if (queryInput && !queryInput.__bfxBound) {
            queryInput.__bfxBound = true;
            var submitDiscoverQuery = function () {
                var v = String(queryInput.value || '').trim();
                sd.query = v;
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
                loadSeerrDiscoverPage(false);
            };
            queryInput.addEventListener('input', function () {
                sd.query = queryInput.value;
            });
            queryInput.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter') {
                    ev.preventDefault();
                    submitDiscoverQuery();
                } else if (ev.key === 'Escape' && queryInput.value) {
                    ev.preventDefault();
                    queryInput.value = '';
                    sd.query = '';
                    loadSeerrDiscoverPage(false);
                }
            });
            queryInput.addEventListener('search', function () {
                if (!queryInput.value && sd.query) {
                    sd.query = '';
                    loadSeerrDiscoverPage(false);
                }
            });
        }

        var queryClear = rowsScope.querySelector('#bfx-sd-query-clear');
        if (queryClear && !queryClear.__bfxBound) {
            queryClear.__bfxBound = true;
            queryClear.addEventListener('click', function () {
                sd.query = '';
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

        var clearAllBtn = rowsScope.querySelector('#bfx-sd-clear-all-btn');
        if (clearAllBtn && !clearAllBtn.__bfxBound) {
            clearAllBtn.__bfxBound = true;
            clearAllBtn.addEventListener('click', function () {
                var prevFeed = sd.feed;
                clearSeerrDiscoverFiltersOnly(sd);
                sd.feed = prevFeed || 'overview';
                loadSeerrDiscoverPage(false);
            });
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

        var drawerEl = rowsScope.querySelector('#bfx-sd-drawer');
        if (drawerEl) {
            var ensureFilterFeed = function () {
                if (sd.feed === 'overview' || sd.feed === 'trending' || sd.feed === 'watchlist' || sd.feed === 'upcoming_movies' || sd.feed === 'upcoming_tv') {
                    sd.feed = sd.mediaType === 'tv' ? 'tv' : 'movies';
                }
                sd.query = '';
                sd.collectionId = 0;
                sd.collectionLabel = '';
                sd.personId = 0;
                sd.personLabel = '';
            };

            var typeSel = drawerEl.querySelector('#bfx-sd-type-sel');
            if (typeSel) {
                typeSel.addEventListener('change', function () {
                    var nextType = typeSel.value === 'tv' ? 'tv' : 'movie';
                    resetTypeBoundDiscoverFilters(sd, nextType);
                    sd.feed = nextType === 'tv' ? 'tv' : 'movies';
                    sd.collectionId = 0; sd.collectionLabel = '';
                    loadSeerrDiscoverPage(false);
                });
            }
            [
                { sel: '#bfx-sd-sort-sel', prop: 'sortBy', def: 'popularity.desc', needFeed: true },
                { sel: '#bfx-sd-avail-sel', prop: 'availability', def: 'all', needFeed: false },
                { sel: '#bfx-sd-rating-sel', prop: 'minRating', def: '', needFeed: true },
                { sel: '#bfx-sd-lang-sel', prop: 'language', def: '', needFeed: true },
                { sel: '#bfx-sd-cert-sel', prop: 'certification', def: '', needFeed: true },
                { sel: '#bfx-sd-runtime-sel', prop: 'runtimePreset', def: '', needFeed: true }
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

            Array.prototype.forEach.call(drawerEl.querySelectorAll('[data-sd-genre]'), function (gBtn) {
                gBtn.addEventListener('click', function () {
                    var gid = parseInt(gBtn.getAttribute('data-sd-genre'), 10);
                    var gName = gBtn.getAttribute('data-sd-genre-name') || '';
                    if (!gid) { return; }
                    var idx = sd.genres.indexOf(gid);
                    if (idx !== -1) {
                        sd.genres.splice(idx, 1);
                    } else if (sd.genres.length < 8) {
                        sd.genres.push(gid);
                        if (gName) { sd.genreLabels[gid] = gName; }
                    }
                    ensureFilterFeed();
                    loadSeerrDiscoverPage(false);
                });
            });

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
                        + '  <div class="bfx-sd-detail-tabs" role="tablist" aria-label="Seerr similarity mode">'
                        + '    <button type="button" class="bfx-sd-chip' + (activeKind === 'recommendations' ? ' is-active' : '') + '" data-sd-sim-kind="recommendations">Recommended</button>'
                        + '    <button type="button" class="bfx-sd-chip' + (activeKind === 'similar' ? ' is-active' : '') + '" data-sd-sim-kind="similar">Similar</button>'
                        + '  </div>'
                        + '</div>'
                        + '<div class="streamflix-grid streamflix-detail-grid">' + items.map(buildSeerrCardHtml).join('') + '</div>';

                    bindSeerrCardsInContainer(container);
                    Array.prototype.forEach.call(container.querySelectorAll('[data-sd-sim-kind]'), function (tBtn) {
                        tBtn.addEventListener('click', function () {
                            var k = tBtn.getAttribute('data-sd-sim-kind') || 'recommendations';
                            if (k !== activeKind) {
                                fetchKind(k);
                            }
                        });
                    });
                    if (typeof closeModalFn === 'function' && !container.__bfxSimCloseBound) {
                        container.__bfxSimCloseBound = true;
                        var maybeCloseForJf = function (target) {
                            var card = target && target.closest ? target.closest('[data-seerr-key]') : null;
                            if (!card) { return; }
                            var actBtn = target.closest('[data-seerr-act]');
                            var act = actBtn ? actBtn.getAttribute('data-seerr-act') : '';
                            if (act === 'open-jf' || (!act && card.querySelector('[data-seerr-act="open-jf"]'))) {
                                closeModalFn(true);
                            }
                        };
                        container.addEventListener('click', function (ev) { maybeCloseForJf(ev.target); }, true);
                        container.addEventListener('keydown', function (ev) {
                            if (ev.key === 'Enter' || ev.key === ' ') { maybeCloseForJf(ev.target); }
                        }, true);
                    }
                })
                .catch(function () {});
        }

        fetchKind('recommendations');
    }
