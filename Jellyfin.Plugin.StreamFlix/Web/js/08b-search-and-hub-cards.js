/* StreamFlix Client (08b) — Live Search, Search Page, Seerr Search & Hub Card Renderers */
    function abortPendingSearchRequests() {
        if (state.seerrSearchAbort) {
            try { state.seerrSearchAbort.abort(); } catch (eAb1) {}
            state.seerrSearchAbort = null;
        }
        if (state.seerrLocalAbort) {
            try { state.seerrLocalAbort.abort(); } catch (eAb2) {}
            state.seerrLocalAbort = null;
        }
        if (state.searchPeopleAbort) {
            try { state.searchPeopleAbort.abort(); } catch (eAb3) {}
            state.searchPeopleAbort = null;
        }
    }

    function cancelPendingSearch() {
        if (state.searchDebounce) {
            clearTimeout(state.searchDebounce);
            state.searchDebounce = null;
        }
        abortPendingSearchRequests();
        state.searchSeq = (state.searchSeq || 0) + 1;
        state.searchLocalLoading = false;
        state.seerrSearchLoading = false;
    }

    function isSearchPageActive() {
        return Boolean(
            state.mobileSearchOpen
            || (state.searchQuery && String(state.searchQuery).trim())
            || state.searchGenreFilter
        );
    }

    function closeSearchPage(skipRender) {
        cancelPendingSearch();
        state.mobileSearchOpen = false;
        state.searchQuery = '';
        state.searchTypeFilter = 'all';
        state.searchGenreFilter = '';
        state.searchResults = null;
        state.searchPeopleResults = null;
        state.seerrSearchResults = null;
        state.searchLocalLoading = false;
        state.seerrSearchLoading = false;
        if (document.body) {
            document.body.classList.remove('bfx-mobile-search-focused', 'bfx-search-page-open');
        }
        if (!skipRender) {
            renderCinemaHubContents();
            if (typeof syncMobileDockState === 'function') {
                syncMobileDockState();
            }
        }
    }

    function openSearchPage(initialQuery, shouldFocus) {
        var nextQ = typeof initialQuery === 'string' ? initialQuery : state.searchQuery;
        state.mobileSearchOpen = true;
        state.browseFilter = null;
        state.libraryBrowser = null;
        if (typeof initialQuery === 'string') {
            state.searchQuery = nextQ;
            state.searchGenreFilter = '';
        }
        if (!isOnHomeRoute()) {
            window.location.hash = '#/home';
            setTimeout(function () {
                ensureCinemaHubMounted();
                if (state.searchQuery && String(state.searchQuery).trim()) {
                    previewInstantLocalSearch(state.searchQuery);
                    runLiveSearch(state.searchQuery);
                } else {
                    renderCinemaHubContents();
                }
                if (typeof syncMobileDockState === 'function') {
                    syncMobileDockState();
                }
                try { window.scrollTo(0, 0); } catch (eScr0) {}
                if (shouldFocus !== false) {
                    var spInLater = document.getElementById('streamflix-search-page-input');
                    if (spInLater) {
                        try { spInLater.focus(); } catch (eF0) {}
                    }
                }
            }, 35);
            return;
        }
        ensureCinemaHubMounted();
        if (state.searchQuery && String(state.searchQuery).trim()) {
            previewInstantLocalSearch(state.searchQuery);
            runLiveSearch(state.searchQuery);
        } else {
            renderCinemaHubContents();
        }
        if (typeof syncMobileDockState === 'function') {
            syncMobileDockState();
        }
        try { window.scrollTo(0, 0); } catch (eScr1) {}
        if (shouldFocus !== false) {
            var spIn = document.getElementById('streamflix-search-page-input');
            if (spIn) {
                try {
                    spIn.focus();
                    var len = spIn.value ? spIn.value.length : 0;
                    if (spIn.setSelectionRange) {
                        spIn.setSelectionRange(len, len);
                    }
                } catch (eF1) {}
            }
        }
    }

    function getRecentSearchStorageKey() {
        var pid = (state.activeProfile && state.activeProfile.id)
            || getActiveUserId()
            || 'default';
        return RECENT_SEARCHES_PREFIX + String(pid).replace(/[^a-zA-Z0-9_-]/g, '');
    }

    function getRecentSearches() {
        var list = loadJson(getRecentSearchStorageKey(), []);
        if (!Array.isArray(list)) {
            return [];
        }
        return list.filter(function (q) {
            return typeof q === 'string' && q.trim().length >= 2 && q.trim().length <= 60;
        }).slice(0, 8);
    }

    function saveRecentSearch(rawQuery) {
        var clean = String(rawQuery || '').trim();
        if (clean.length < 2 || clean.length > 60) {
            return;
        }
        var cur = getRecentSearches().filter(function (existing) {
            return existing.toLowerCase() !== clean.toLowerCase();
        });
        cur.unshift(clean);
        saveJson(getRecentSearchStorageKey(), cur.slice(0, 8));
    }

    function removeRecentSearch(rawQuery) {
        var clean = String(rawQuery || '').trim().toLowerCase();
        var next = getRecentSearches().filter(function (existing) {
            return existing.toLowerCase() !== clean;
        });
        saveJson(getRecentSearchStorageKey(), next);
    }

    function clearRecentSearches() {
        saveJson(getRecentSearchStorageKey(), []);
    }

    function normalizeSearchText(str) {
        var s = String(str == null ? '' : str).toLowerCase();
        if (s && typeof s.normalize === 'function') {
            try {
                s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            } catch (eNfd) {}
        }
        return s.replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function scoreSearchCandidate(it, rawQuery) {
        if (!it || !it.Id) {
            return 0;
        }
        var qNorm = normalizeSearchText(rawQuery);
        if (!qNorm) {
            return 0;
        }
        var qCompact = qNorm.replace(/\s+/g, '');
        var qTokens = qNorm.split(' ').filter(Boolean);

        var nameNorm = normalizeSearchText(it.Name);
        var nameCompact = nameNorm.replace(/\s+/g, '');
        var origNorm = normalizeSearchText(it.OriginalTitle);
        var origCompact = origNorm.replace(/\s+/g, '');
        var sortNorm = normalizeSearchText(it.SortName);
        var yearStr = it.ProductionYear ? String(it.ProductionYear) : '';
        var chNumRaw = (it.Type === 'TvChannel' && (it.Number || it.ChannelNumber)) ? String(it.Number || it.ChannelNumber).trim().toLowerCase() : '';
        var chNumNorm = chNumRaw ? normalizeSearchText(chNumRaw) : '';
        var curProgNorm = (it.Type === 'TvChannel' && it.CurrentProgram && it.CurrentProgram.Name) ? normalizeSearchText(it.CurrentProgram.Name) : '';
        var genresNorm = Array.isArray(it.Genres) ? normalizeSearchText(it.Genres.join(' ')) : '';
        var overviewNorm = (qNorm.length >= 3 && it.Overview) ? normalizeSearchText(it.Overview) : '';

        var rawTrimLow = String(rawQuery == null ? '' : rawQuery).trim().toLowerCase();
        var score = 0;
        if (nameNorm === qNorm || (origNorm && origNorm === qNorm)) {
            score = 1000;
        } else if (qCompact.length >= 2 && (nameCompact === qCompact || (origCompact && origCompact === qCompact))) {
            score = 960;
        } else if (chNumRaw && (chNumRaw === rawTrimLow || (chNumNorm && chNumNorm === qNorm))) {
            score = 920;
        } else if (nameNorm.indexOf(qNorm) === 0 || (origNorm && origNorm.indexOf(qNorm) === 0) || (sortNorm && sortNorm.indexOf(qNorm) === 0)) {
            score = 780;
        } else if (qCompact.length >= 3 && (nameCompact.indexOf(qCompact) === 0 || (origCompact && origCompact.indexOf(qCompact) === 0))) {
            score = 730;
        } else if ((' ' + nameNorm).indexOf(' ' + qNorm) !== -1 || (origNorm && (' ' + origNorm).indexOf(' ' + qNorm) !== -1)) {
            score = 590;
        } else if (qTokens.length > 1 && qTokens.every(function (tk) { return nameNorm.indexOf(tk) !== -1 || (origNorm && origNorm.indexOf(tk) !== -1); })) {
            score = 480;
        } else if (curProgNorm && (curProgNorm === qNorm || curProgNorm.indexOf(qNorm) === 0 || (' ' + curProgNorm).indexOf(' ' + qNorm) !== -1)) {
            score = 440;
        } else if (nameNorm.indexOf(qNorm) !== -1 || (origNorm && origNorm.indexOf(qNorm) !== -1)) {
            score = 360;
        } else if (qCompact.length >= 3 && (nameCompact.indexOf(qCompact) !== -1 || (origCompact && origCompact.indexOf(qCompact) !== -1))) {
            score = 330;
        } else if (curProgNorm && qNorm.length >= 3 && curProgNorm.indexOf(qNorm) !== -1) {
            score = 280;
        } else if (yearStr && yearStr === qNorm) {
            score = 260;
        } else if (qNorm.length >= 3 && genresNorm && (' ' + genresNorm).indexOf(' ' + qNorm) !== -1) {
            score = 200;
        } else if (qTokens.length >= 1 && qNorm.length >= 3 && overviewNorm && qTokens.every(function (tk) { return overviewNorm.indexOf(tk) !== -1; })) {
            score = 110;
        }

        if (score <= 0) {
            return 0;
        }
        var ratingBoost = Math.min(20, (Number(it.CommunityRating) || 0) * 2);
        var lenPenalty = Math.min(18, Math.max(0, nameNorm.length - qNorm.length) * 0.25);
        return score + ratingBoost - lenPenalty;
    }

    function rankSearchItems(items, rawQuery, keepZeroScoreServerHits) {
        if (!Array.isArray(items) || !items.length) {
            return [];
        }
        var seen = {};
        var scored = [];
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it || !it.Id || it.Type === 'Episode' || it.Type === 'Season') {
                continue;
            }
            var nid = normalizeGuid(it.Id);
            if (!nid || seen[nid]) {
                continue;
            }
            seen[nid] = true;
            var sc = scoreSearchCandidate(it, rawQuery);
            if (sc <= 0 && keepZeroScoreServerHits) {
                sc = 75 - Math.min(40, i * 0.5);
            }
            if (sc > 0) {
                scored.push({ item: it, score: sc });
            }
        }
        scored.sort(function (a, b) { return b.score - a.score; });
        return scored.slice(0, 60).map(function (entry) { return entry.item; });
    }

    function mergeUniqueMediaItems(primaryList, secondaryList) {
        var out = [];
        var seen = {};
        var pushList = function (arr) {
            if (!Array.isArray(arr)) {
                return;
            }
            for (var i = 0; i < arr.length; i++) {
                var it = arr[i];
                if (!it || !it.Id) {
                    continue;
                }
                var nid = normalizeGuid(it.Id);
                if (!nid || seen[nid]) {
                    continue;
                }
                seen[nid] = true;
                out.push(it);
            }
        };
        pushList(primaryList);
        pushList(secondaryList);
        return out.slice(0, 60);
    }

    function matchHubItemsLocally(cleanQuery) {
        var q = String(cleanQuery || '').trim();
        if (!q) {
            return [];
        }
        var d = state.hubData || {};
        var liveTvOn = typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile();
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var cachedList = [];
        if (state.itemCache && typeof state.itemCache === 'object') {
            Object.keys(state.itemCache).forEach(function (k) {
                var cit = state.itemCache[k];
                if (cit && cit.Id && (cit.Type === 'Movie' || cit.Type === 'Series' || cit.Type === 'BoxSet' || cit.Type === 'Video' || (!isKids && cit.Type === 'Book') || (liveTvOn && cit.Type === 'TvChannel'))) {
                    cachedList.push(cit);
                }
            });
        }
        var pool = [].concat(
            d.allMovies || [],
            d.allSeries || [],
            d.allBooks || [],
            d.collectionsItems || [],
            d.rawHeroItems || [],
            d.rawTop10Items || [],
            d.favoriteItems || [],
            (liveTvOn && state.liveTvData && Array.isArray(state.liveTvData.channels)) ? state.liveTvData.channels : [],
            cachedList
        );
        var ranked = rankSearchItems(pool, q, false);
        return typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode(ranked) : ranked;
    }

    function fetchLocalSearchItems(uid, cleanQuery, fields, signal) {
        var reqOpts = signal ? { signal: signal } : {};
        var liveTvOn = typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile();
        if (liveTvOn && (!state.liveTvData || !state.liveTvData.loaded) && typeof ensureLiveTvHubDataLoaded === 'function') {
            ensureLiveTvHubDataLoaded(false);
        }
        var hasBooks = !(typeof isKidsProfileActive === 'function' && isKidsProfileActive())
            && ((state.hubData && Array.isArray(state.hubData.allBooks) && state.hubData.allBooks.length > 0)
                || (state.hubData && Array.isArray(state.hubData.views) && state.hubData.views.some(function (v) { return v && String(v.CollectionType || '').toLowerCase() === 'books'; })));
        var itemTypes = 'Movie,Series,BoxSet,Video' + (hasBooks ? ',Book' : '') + (liveTvOn ? ',TvChannel' : '');
        var qs = 'SearchTerm=' + encodeURIComponent(cleanQuery)
            + '&IncludeItemTypes=' + itemTypes + '&Recursive=true&Limit=60&Fields=' + fields + (liveTvOn ? ',ChannelInfo' : '');

        return apiFetch('/Users/' + uid + '/Items?' + qs, reqOpts)
            .then(function (r1) {
                if (r1 && Array.isArray(r1.Items)) {
                    return r1.Items;
                }
                return [];
            })
            .catch(function (err) {
                if (err && err.name === 'AbortError') {
                    throw err;
                }
                return apiFetch('/Items?userId=' + uid + '&' + qs, reqOpts)
                    .then(function (rFallback) {
                        return (rFallback && Array.isArray(rFallback.Items)) ? rFallback.Items : [];
                    });
            });
    }

    function fetchSearchPeople(uid, cleanQuery, signal) {
        if (!cleanQuery || cleanQuery.length < 2) {
            return Promise.resolve([]);
        }
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
            return Promise.resolve([]);
        }
        var reqOpts = signal ? { signal: signal } : {};
        return apiFetch('/Persons?searchTerm=' + encodeURIComponent(cleanQuery) + '&limit=8&userId=' + uid, reqOpts)
            .then(function (res) {
                return (res && Array.isArray(res.Items)) ? res.Items : [];
            })
            .catch(function (err) {
                if (err && err.name === 'AbortError') {
                    throw err;
                }
                return [];
            });
    }

    function previewInstantLocalSearch(rawQuery) {
        abortPendingSearchRequests();
        var clean = String(rawQuery || '').trim();
        if (!clean) {
            state.searchResults = null;
            state.searchPeopleResults = null;
            state.seerrSearchResults = null;
            state.searchLocalLoading = false;
            state.seerrSearchLoading = false;
            renderCinemaHubContents();
            return;
        }
        state.mobileSearchOpen = true;
        state.searchGenreFilter = '';
        state.searchResults = matchHubItemsLocally(clean);
        state.searchPeopleResults = null;
        state.seerrSearchResults = null;
        state.searchLocalLoading = true;
        state.seerrSearchLoading = Boolean(isCurrentProfileSeerrAllowed() && clean.length >= 2);
        renderCinemaHubContents();
    }

    function runLiveSearch(query) {
        var auth = getJellyfinAuthContext();
        if (!auth.userId || !auth.token) {
            return;
        }
        abortPendingSearchRequests();
        var seq = (state.searchSeq = (state.searchSeq || 0) + 1);
        var clean = (query || '').trim();
        if (!clean) {
            state.searchResults = null;
            state.searchPeopleResults = null;
            state.seerrSearchResults = null;
            state.searchLocalLoading = false;
            state.seerrSearchLoading = false;
            renderCinemaHubContents();
            return;
        }

        state.mobileSearchOpen = true;
        state.searchGenreFilter = '';
        var instantLocal = matchHubItemsLocally(clean);
        if (!Array.isArray(state.searchResults) || instantLocal.length > 0) {
            state.searchResults = rankSearchItems(mergeUniqueMediaItems(instantLocal, state.searchResults || []), clean, true);
        }

        var uid = encodeURIComponent(auth.userId);
        var fields = 'Overview,Genres,PrimaryImageAspectRatio,Container,MediaStreams';
        var seerrAllowed = isCurrentProfileSeerrAllowed() && clean.length >= 2;
        state.searchLocalLoading = true;
        state.seerrSearchLoading = seerrAllowed;
        if (!seerrAllowed) {
            state.seerrSearchResults = null;
        }

        var localAbort = typeof AbortController === 'function' ? new AbortController() : null;
        state.seerrLocalAbort = localAbort;
        fetchLocalSearchItems(uid, clean, fields, localAbort ? localAbort.signal : null)
            .then(function (rawHits) {
                if (state.searchSeq !== seq) {
                    return;
                }
                state.searchLocalLoading = false;
                var filteredHits = typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode(rawHits || []) : (rawHits || []);
                var latestLocal = matchHubItemsLocally(clean);
                state.searchResults = rankSearchItems(mergeUniqueMediaItems(filteredHits, latestLocal), clean, true);
                renderCinemaHubContents();
            })
            .catch(function (err) {
                if ((err && err.name === 'AbortError') || state.searchSeq !== seq) {
                    return;
                }
                state.searchLocalLoading = false;
                state.searchResults = rankSearchItems(mergeUniqueMediaItems(state.searchResults || [], matchHubItemsLocally(clean)), clean, true);
                renderCinemaHubContents();
            });

        if (clean.length >= 2) {
            var peopleAbort = typeof AbortController === 'function' ? new AbortController() : null;
            state.searchPeopleAbort = peopleAbort;
            fetchSearchPeople(uid, clean, peopleAbort ? peopleAbort.signal : null)
                .then(function (peopleHits) {
                    if (state.searchSeq !== seq) {
                        return;
                    }
                    state.searchPeopleAbort = null;
                    state.searchPeopleResults = (peopleHits || []).filter(function (p) { return p && p.Name; }).slice(0, 8);
                    renderCinemaHubContents();
                })
                .catch(function () {});
        } else {
            state.searchPeopleResults = null;
        }

        if (seerrAllowed) {
            var pid = (state.activeProfile && state.activeProfile.id) || '';
            var seerrAbort = typeof AbortController === 'function' ? new AbortController() : null;
            state.seerrSearchAbort = seerrAbort;
            apiFetch(
                '/StreamFlix/Seerr/Search?query=' + encodeURIComponent(clean) + '&profileId=' + encodeURIComponent(pid),
                seerrAbort ? { signal: seerrAbort.signal } : {}
            )
                .then(function (sRes) {
                    if (state.searchSeq !== seq) {
                        return;
                    }
                    state.seerrSearchAbort = null;
                    state.seerrSearchLoading = false;
                    var rawSeerr = (sRes && Array.isArray(sRes.results)) ? sRes.results : [];
                    state.seerrSearchResults = rawSeerr;

                    var existingLocalMap = {};
                    (state.searchResults || []).forEach(function (li) {
                        if (li && li.Id) {
                            existingLocalMap[normalizeGuid(li.Id)] = true;
                        }
                    });
                    var missingJfIds = [];
                    rawSeerr.forEach(function (sItem) {
                        if (sItem && sItem.jellyfinMediaId) {
                            var normJf = normalizeGuid(sItem.jellyfinMediaId);
                            if (normJf && !existingLocalMap[normJf]) {
                                existingLocalMap[normJf] = true;
                                var cachedHit = findCachedItemById(sItem.jellyfinMediaId);
                                if (cachedHit && cachedHit.Id && cachedHit.Name) {
                                    var allowedCached = typeof filterItemsForKidsMode === 'function'
                                        ? filterItemsForKidsMode([cachedHit])
                                        : [cachedHit];
                                    if (allowedCached.length > 0) {
                                        state.searchResults = rankSearchItems(mergeUniqueMediaItems(state.searchResults || [], allowedCached), clean, true);
                                    }
                                } else if (missingJfIds.length < 4) {
                                    missingJfIds.push(sItem.jellyfinMediaId);
                                }
                            }
                        }
                    });

                    renderCinemaHubContents();

                    if (missingJfIds.length > 0) {
                        Promise.all(missingJfIds.map(function (mId) {
                            return fetchFullItemDetails(mId).catch(function () { return null; });
                        })).then(function (fetchedItems) {
                            if (state.searchSeq !== seq) {
                                return;
                            }
                            var validFetched = (fetchedItems || []).filter(function (x) {
                                return x && x.Id && x.Name && x.Type !== 'Episode' && x.Type !== 'Season';
                            });
                            if (typeof filterItemsForKidsMode === 'function') {
                                validFetched = filterItemsForKidsMode(validFetched);
                            }
                            if (validFetched.length > 0) {
                                state.searchResults = rankSearchItems(mergeUniqueMediaItems(state.searchResults || [], validFetched), clean, true);
                                renderCinemaHubContents();
                            }
                        });
                    }
                })
                .catch(function (err) {
                    if ((err && err.name === 'AbortError') || state.searchSeq !== seq) {
                        return;
                    }
                    state.seerrSearchAbort = null;
                    state.seerrSearchLoading = false;
                    state.seerrSearchResults = [];
                    renderCinemaHubContents();
                });
        }
    }

    function filterDeduplicatedSeerrResults(seerrList, localSearchList) {
        if (!Array.isArray(seerrList) || !seerrList.length) {
            return [];
        }
        var localIds = {};
        var localTitleKeys = {};
        var localMovieTitles = {};
        var d = state.hubData || {};
        [].concat(localSearchList || [], d.allMovies || [], d.allSeries || []).forEach(function (it) {
            if (!it) {
                return;
            }
            if (it.Id) {
                localIds[normalizeGuid(it.Id)] = it.Type || '';
            }
            var lowName = String(it.Name || '').trim().toLowerCase();
            var tKey = lowName + '|' + (it.ProductionYear || '');
            if (lowName) {
                localTitleKeys[tKey] = it.Type || '';
                if (it.Type === 'Movie') {
                    localMovieTitles[lowName] = it.ProductionYear || true;
                }
            }
        });
        return seerrList.filter(function (s) {
            if (!s || !s.tmdbId || !s.title) {
                return false;
            }
            var st = Number(s.mediaStatus) || 1;
            if (st === 7) {
                st = 1;
            }
            var isPartialTv = s.mediaType === 'tv' && st === 4;
            if (isPartialTv) {
                return true;
            }
            if (st === 5 || st === 6) {
                return false;
            }
            if (s.jellyfinMediaId && localIds[normalizeGuid(s.jellyfinMediaId)]) {
                return false;
            }
            var lowTitle = String(s.title || '').trim().toLowerCase();
            var sKey = lowTitle + '|' + (s.year || '');
            if (localTitleKeys[sKey]) {
                return false;
            }
            if (s.mediaType === 'movie' && !s.year && localMovieTitles[lowTitle]) {
                return false;
            }
            return true;
        });
    }

    function normalizeVerifiedJfId(rawId) {
        return (typeof rawId === 'string' && /^[a-f0-9]{32}$/i.test(rawId.trim())) ? rawId.trim() : '';
    }

    function resolveSeerrLocalJellyfinId(sItem) {
        if (!sItem) {
            return '';
        }
        var direct = normalizeVerifiedJfId(sItem.jellyfinMediaId);
        if (direct) {
            return direct;
        }
        var d = state.hubData;
        if (!d) {
            return '';
        }
        var isTv = String(sItem.mediaType || '').toLowerCase() === 'tv';
        var tmdbStr = sItem.tmdbId ? String(Number(sItem.tmdbId)) : '';
        var pools = isTv
            ? [d.allSeries || [], d.recentSeries || []]
            : [d.allMovies || [], d.recentMovies || []];
        var lowTitle = String(sItem.title || '').trim().toLowerCase();
        var itemYear = String(sItem.year || '').trim();
        var allowTitleMatch = Number(sItem.mediaStatus) === 5 && Boolean(lowTitle);
        var titleFallback = '';
        for (var p = 0; p < pools.length; p++) {
            var arr = pools[p];
            for (var i = 0; i < arr.length; i++) {
                var it = arr[i];
                if (!it || !it.Id) {
                    continue;
                }
                var pTmdb = it.ProviderIds
                    ? String(it.ProviderIds.Tmdb || it.ProviderIds.tmdb || it.ProviderIds.TMDB || '').trim()
                    : '';
                if (tmdbStr && pTmdb) {
                    if (pTmdb === tmdbStr) {
                        var normHit = normalizeVerifiedJfId(normalizeGuid(it.Id));
                        if (normHit) {
                            return normHit;
                        }
                    }
                    continue;
                }
                if (allowTitleMatch && !pTmdb && !titleFallback && itemYear && it.ProductionYear
                    && String(it.Name || '').trim().toLowerCase() === lowTitle
                    && String(it.ProductionYear) === itemYear) {
                    titleFallback = normalizeVerifiedJfId(normalizeGuid(it.Id));
                }
            }
        }
        return titleFallback;
    }

    function buildSeerrCardHtml(sItem) {
        var posterUrl = (typeof sItem.posterUrl === 'string' && /^https:\/\//i.test(sItem.posterUrl.trim())) ? sItem.posterUrl.trim() : '';
        var rawSt = Number(sItem.mediaStatus) || 1;
        var status = rawSt === 7 ? 1 : rawSt;
        var rawDl = (typeof sItem.downloadProgress === 'number' && !isNaN(sItem.downloadProgress))
            ? Math.max(0, Math.min(100, Math.round(sItem.downloadProgress)))
            : null;
        var customLbl = typeof sItem.statusLabel === 'string' ? sItem.statusLabel.trim() : '';
        var isDownloading = rawDl !== null || /^downloading/i.test(customLbl);
        var verifiedJfId = resolveSeerrLocalJellyfinId(sItem);
        var isAvailable = status === 5 || Boolean(verifiedJfId && status === 1);
        var isPending = !isAvailable && (status === 2 || status === 3 || isDownloading);
        var isPartial = !isAvailable && status === 4;
        var isTv = String(sItem.mediaType || '').toLowerCase() === 'tv';
        var key = (isTv ? 'tv' : 'movie') + ':' + sItem.tmdbId;
        var isSubmitting = Boolean(state.seerrSubmittingMap && state.seerrSubmittingMap[key]);

        var statusCls = isAvailable
            ? 'is-available'
            : (isDownloading
                ? 'is-downloading'
                : (status === 3 ? 'is-processing' : (status === 2 ? 'is-pending' : (isPartial ? 'is-partial' : 'is-requestable'))));

        var cornerTitle = isAvailable
            ? (verifiedJfId ? 'Available in Library' : 'Available in Seerr')
            : (isDownloading
                ? (customLbl || (rawDl !== null && rawDl > 0 ? ('Downloading · ' + rawDl + '%') : 'Downloading via Seerr'))
                : (status === 3
                    ? 'Processing in Seerr'
                    : (status === 2
                        ? 'Requested in Seerr'
                        : (isPartial ? 'Partially Available · Request Seasons via Seerr' : 'Available to Request via Seerr'))));

        var cornerIcon = isAvailable
            ? icon('check')
            : (isDownloading
                ? icon('download')
                : (isPending ? icon('clock') : icon('seerrIcon')));

        var ctaAct = (isAvailable && verifiedJfId)
            ? 'open-jf'
            : ((!isTv && status === 1 && !isPending) ? 'quick-request' : 'open-modal');
        var ctaInner = isSubmitting
            ? '<span class="bfx-qbtn-mini-spin"></span><span>Sending…</span>'
            : (isAvailable
                ? (icon(verifiedJfId ? 'play' : 'check') + '<span>' + (verifiedJfId ? 'Watch' : 'Available') + '</span>')
                : (isDownloading
                    ? (icon('download') + '<span>' + (rawDl !== null && rawDl > 0 ? (rawDl + '%') : 'Downloading') + '</span>')
                    : (isPending
                        ? (icon('check') + '<span>Requested</span>')
                        : (icon('plus') + '<span>' + (isTv && isPartial ? 'Seasons' : 'Request') + '</span>'))));

        var ctaTitle = isSubmitting
            ? 'Submitting request to Seerr…'
            : (isAvailable
                ? (verifiedJfId ? 'Open in Library' : 'Already available in Seerr')
                : (isPending
                    ? (cornerTitle + ' — click for details')
                    : (isTv ? 'Choose seasons to request' : '1-click request via Seerr')));

        var subTagText = isAvailable
            ? (verifiedJfId ? 'Watch' : 'Available')
            : (isDownloading
                ? (rawDl !== null && rawDl > 0 ? ('DL ' + rawDl + '%') : 'Downloading')
                : (isPending ? 'Requested' : (isPartial ? 'Partial' : 'Request')));

        var typeLabel = isTv ? 'Series' : 'Movie';
        var metaText = [sItem.year ? String(sItem.year) : '', typeLabel].filter(Boolean).join(' · ');
        var rating = sItem.rating ? Number(sItem.rating).toFixed(1) : '';
        var subLeftHtml = '';
        if (sItem.year && rating && Number(rating) > 0) {
            subLeftHtml = escapeHtml(String(sItem.year)) + '<span class="bfx-seerr-sub-rat"> · ★ ' + escapeHtml(rating) + '</span>';
        } else if (sItem.year) {
            subLeftHtml = escapeHtml(String(sItem.year));
        } else if (rating && Number(rating) > 0) {
            subLeftHtml = '★ ' + escapeHtml(rating);
        } else {
            subLeftHtml = escapeHtml(typeLabel);
        }

        return ''
            + '<div class="streamflix-poster-card bfx-seerr-card" data-seerr-key="' + escapeHtml(key) + '" tabindex="0" role="button" aria-label="' + escapeHtml(sItem.title + ' (' + cornerTitle + ')') + '">'
            + '  <div class="streamflix-poster-img-wrap">'
            + '    <div class="streamflix-card-fallback">' + escapeHtml(sItem.title) + '</div>'
            + (posterUrl
                ? '    <img class="streamflix-poster-img" loading="lazy" decoding="async" src="' + escapeHtml(posterUrl) + '" referrerpolicy="no-referrer" alt="" data-bfx-img="fade" />'
                : '')
            + '    <span class="bfx-seerr-icon-badge ' + statusCls + '" title="' + escapeHtml(cornerTitle) + '" aria-label="' + escapeHtml(cornerTitle) + '">' + cornerIcon + '</span>'
            + (rawDl !== null && rawDl > 0
                ? '    <div class="bfx-seerr-card-dl"><div class="streamflix-progress-fill" style="width:' + rawDl + '%;"></div></div>'
                : '')
            + '    <div class="streamflix-card-hover-overlay">'
            + '      <div class="streamflix-card-info">'
            + '        <div class="streamflix-card-title">' + escapeHtml(sItem.title) + '</div>'
            + '        <div class="streamflix-card-meta">'
            + (rating ? '<span class="streamflix-card-rating">' + icon('star') + escapeHtml(rating) + '</span>' : '')
            + '<span>' + escapeHtml(metaText) + '</span></div>'
            + (sItem.overview ? '<div class="bfx-seerr-overview">' + escapeHtml(sItem.overview) + '</div>' : '')
            + '      </div>'
            + '      <div class="streamflix-card-quick-btns bfx-seerr-quick-btns">'
            + '        <button type="button" class="bfx-seerr-card-cta ' + statusCls + (isSubmitting ? ' is-busy' : '') + '" data-seerr-act="' + ctaAct + '" title="' + escapeHtml(ctaTitle) + '" aria-label="' + escapeHtml(ctaTitle) + '"' + (isSubmitting ? ' disabled' : '') + '>' + ctaInner + '</button>'
            + '        <button type="button" class="streamflix-qbtn streamflix-qbtn-end" data-seerr-act="open-modal" title="Details &amp; Options" aria-label="Details">' + icon('chevronDown') + '</button>'
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="streamflix-poster-footer">'
            + '    <div class="streamflix-poster-name">' + escapeHtml(sItem.title) + '</div>'
            + '    <div class="streamflix-poster-sub"><span>' + subLeftHtml + '</span><span class="bfx-seerr-sub-tag ' + statusCls + '">' + escapeHtml(subTagText) + '</span></div>'
            + '  </div>'
            + '</div>';
    }

    function bindSingleSeerrCard(card, sItem) {
        if (!card || !sItem || card.__bfxSeerrBound) {
            return;
        }
        card.__bfxSeerrBound = true;
        card.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var actBtn = ev.target && ev.target.closest ? ev.target.closest('[data-seerr-act]') : null;
            var act = actBtn ? actBtn.getAttribute('data-seerr-act') : '';
            var jfId = resolveSeerrLocalJellyfinId(sItem);
            var normSt = Number(sItem.mediaStatus) === 7 ? 1 : (Number(sItem.mediaStatus) || 1);
            if (act === 'open-jf' || (!act && (normSt === 5 || Boolean(jfId && normSt === 1)) && jfId)) {
                if (jfId && typeof openHeroDetailModalById === 'function') {
                    ev.preventDefault();
                    openHeroDetailModalById(jfId);
                    return;
                }
            }
            if (act === 'quick-request' && typeof quickRequestSeerrMovie === 'function') {
                ev.preventDefault();
                quickRequestSeerrMovie(sItem);
                return;
            }
            openSeerrRequestModal(sItem);
        });
        card.addEventListener('keydown', function (ev) {
            if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === card) {
                ev.preventDefault();
                var jfIdK = resolveSeerrLocalJellyfinId(sItem);
                var normStK = Number(sItem.mediaStatus) === 7 ? 1 : (Number(sItem.mediaStatus) || 1);
                if ((normStK === 5 || Boolean(jfIdK && normStK === 1)) && jfIdK && typeof openHeroDetailModalById === 'function') {
                    openHeroDetailModalById(jfIdK);
                    return;
                }
                openSeerrRequestModal(sItem);
            }
        });
    }

    function refreshSingleSeerrCardDom(tmdbId, isTv) {
        var key = (isTv ? 'tv' : 'movie') + ':' + Number(tmdbId);
        var matchItem = null;
        var allPool = (state.seerrSearchResults || [])
            .concat(typeof collectSeerrDiscoverPoolItems === 'function' ? collectSeerrDiscoverPoolItems() : []);
        allPool.forEach(function (s) {
            if (s && Number(s.tmdbId) === Number(tmdbId) && (String(s.mediaType || '').toLowerCase() === 'tv') === Boolean(isTv)) {
                matchItem = s;
            }
        });
        if (!matchItem) {
            return false;
        }
        var existingCards = document.querySelectorAll('[data-seerr-key="' + key + '"]');
        if (!existingCards || !existingCards.length) {
            return false;
        }
        Array.prototype.forEach.call(existingCards, function (oldCard) {
            var parent = oldCard.parentNode;
            if (!parent) {
                return;
            }
            var wrap = document.createElement('div');
            wrap.innerHTML = buildSeerrCardHtml(matchItem);
            var freshCard = wrap.firstElementChild;
            if (freshCard) {
                parent.replaceChild(freshCard, oldCard);
                bindSingleSeerrCard(freshCard, matchItem);
                hydrateCompleteImages(freshCard);
            }
        });
        return true;
    }

    function collectSearchGenres(limit) {
        var d = state.hubData || {};
        var pool = [].concat(d.allMovies || [], d.allSeries || []);
        var counts = {};
        var seenItem = {};
        for (var i = 0; i < pool.length; i++) {
            var it = pool[i];
            if (!it || !it.Id || !Array.isArray(it.Genres)) {
                continue;
            }
            var nid = normalizeGuid(it.Id);
            if (seenItem[nid]) {
                continue;
            }
            seenItem[nid] = true;
            for (var g = 0; g < it.Genres.length; g++) {
                var gName = String(it.Genres[g] || '').trim();
                if (!gName) {
                    continue;
                }
                counts[gName] = (counts[gName] || 0) + 1;
            }
        }
        var sorted = Object.keys(counts).sort(function (a, b) {
            return counts[b] - counts[a];
        });
        return sorted.slice(0, limit || 14).map(function (name) {
            return { name: name, count: counts[name] };
        });
    }

    function getGenreFilteredPool(genreName) {
        var target = String(genreName || '').trim().toLowerCase();
        if (!target) {
            return [];
        }
        var d = state.hubData || {};
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var pool = dedupeMediaItems([].concat(d.allMovies || [], d.allSeries || [], isKids ? [] : (d.allBooks || [])));
        var matched = pool.filter(function (it) {
            return it && Array.isArray(it.Genres) && it.Genres.some(function (g) {
                return String(g || '').trim().toLowerCase() === target;
            });
        });
        matched.sort(function (a, b) {
            return (Number(b.CommunityRating) || 0) - (Number(a.CommunityRating) || 0);
        });
        return typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode(matched) : matched;
    }

    function getSearchPageStats() {
        var seerrOk = isCurrentProfileSeerrAllowed();
        var liveTvOn = typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile();
        var hasQuery = Boolean(state.searchQuery && String(state.searchQuery).trim());
        var rawLocal = hasQuery
            ? (Array.isArray(state.searchResults) ? state.searchResults : [])
            : (state.searchGenreFilter ? getGenreFilteredPool(state.searchGenreFilter) : []);
        var baseLocal = liveTvOn
            ? rawLocal
            : rawLocal.filter(function (it) { return it && it.Type !== 'TvChannel'; });
        var movies = baseLocal.filter(function (it) { return it && (it.Type === 'Movie' || it.Type === 'Video'); });
        var series = baseLocal.filter(function (it) { return it && it.Type === 'Series'; });
        var books = baseLocal.filter(function (it) { return it && it.Type === 'Book'; });
        var collections = baseLocal.filter(function (it) { return it && it.Type === 'BoxSet'; });
        var channels = liveTvOn ? baseLocal.filter(function (it) { return it && it.Type === 'TvChannel'; }) : [];
        var seerrFiltered = (seerrOk && hasQuery)
            ? filterDeduplicatedSeerrResults(state.seerrSearchResults, baseLocal)
            : [];
        return {
            seerrOk: seerrOk,
            liveTvOn: liveTvOn,
            hasQuery: hasQuery,
            baseLocal: baseLocal,
            movies: movies,
            series: series,
            books: books,
            collections: collections,
            channels: channels,
            seerrFiltered: seerrFiltered
        };
    }

    function buildSearchPageTabsHtml() {
        var st = getSearchPageStats();
        if (!st.hasQuery && !state.searchGenreFilter) {
            return '';
        }
        var tf = state.searchTypeFilter || 'all';
        var totalAll = st.baseLocal.length + st.seerrFiltered.length;
        var tabs = [
            { id: 'all', label: 'All', count: totalAll, show: true },
            { id: 'movie', label: 'Movies', count: st.movies.length, show: st.movies.length > 0 || tf === 'movie' },
            { id: 'series', label: 'Shows', count: st.series.length, show: st.series.length > 0 || tf === 'series' },
            { id: 'book', label: 'Books', count: st.books.length, show: st.books.length > 0 || tf === 'book' },
            { id: 'livetv', label: 'Live TV', count: st.channels.length, show: st.liveTvOn && (st.channels.length > 0 || tf === 'livetv') },
            { id: 'collection', label: 'Collections', count: st.collections.length, show: st.collections.length > 0 || tf === 'collection' },
            { id: 'request', label: 'Request', count: st.seerrFiltered.length, show: st.seerrOk && st.hasQuery && (st.seerrFiltered.length > 0 || state.seerrSearchLoading || tf === 'request') }
        ];
        if (!tabs.some(function (t) { return t.id === tf && t.show; })) {
            tf = 'all';
            state.searchTypeFilter = 'all';
        }
        var pillsHtml = tabs.filter(function (t) { return t.show; }).map(function (t) {
            var active = tf === t.id;
            return '<button type="button" class="streamflix-pill' + (active ? ' active' : '') + '" data-sp-tab="' + t.id + '">'
                + escapeHtml(t.label)
                + (t.count > 0 ? ' <span class="bfx-sp-pill-cnt">' + t.count + '</span>' : '')
                + '</button>';
        }).join('');
        var genreChip = (state.searchGenreFilter && !st.hasQuery)
            ? ('<button type="button" class="bfx-sp-active-genre" data-sp-clear-genre="1" title="Clear genre filter">'
                + '<span>' + escapeHtml(state.searchGenreFilter) + '</span>'
                + icon('close')
                + '</button>')
            : '';
        return genreChip + '<nav class="streamflix-FilterPills bfx-sp-filter-pills" aria-label="Filter results">' + pillsHtml + '</nav>';
    }

    function buildSearchPageShellHtml() {
        var seerrOk = isCurrentProfileSeerrAllowed();
        var placeholder = seerrOk ? 'Titles, actors, genres, or request…' : 'Titles, actors, genres…';
        var isBusy = Boolean(state.searchLocalLoading || state.seerrSearchLoading);
        var hasVal = Boolean(state.searchQuery && String(state.searchQuery).length > 0);
        return ''
            + '<div id="streamflix-search-page" class="bfx-search-page">'
            + '  <div class="streamflix-subnav bfx-sp-subnav">'
            + '    <div class="bfx-sp-left">'
            + '      <button type="button" id="bfx-sp-back-btn" class="streamflix-ghost-btn bfx-sp-back-btn" title="Back to Browse" aria-label="Back to Browse">'
            +          icon('chevronLeft') + '<span>Browse</span>'
            + '      </button>'
            + '      <div id="streamflix-search-page-tabs" class="bfx-sp-tabs-slot">' + buildSearchPageTabsHtml() + '</div>'
            + '    </div>'
            + '    <div class="streamflix-subnav-right bfx-sp-right">'
            + (seerrOk
                ? '      <button type="button" class="streamflix-ghost-btn bfx-sp-reqs-btn" data-open-seerr-requests="1" title="View Media Requests">' + icon('seerrIcon') + '<span>Requests</span></button>'
                : '')
            + '      <div class="streamflix-search-box bfx-sp-bar' + (hasVal ? ' has-value' : '') + '">'
            + '        <span class="streamflix-search-icon" aria-hidden="true">' + icon('search') + '</span>'
            + '        <input type="search" id="streamflix-search-page-input" class="streamflix-search-input bfx-sp-input" placeholder="' + escapeHtml(placeholder) + '" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Search" value="' + escapeHtml(state.searchQuery || '') + '" />'
            + '        <span id="bfx-sp-spinner" class="bfx-sp-spinner' + (isBusy ? ' is-visible' : '') + '" aria-hidden="true"></span>'
            + '        <button type="button" id="bfx-sp-clear-btn" class="streamflix-search-clear bfx-sp-clear-btn' + (hasVal ? ' is-visible' : '') + '" title="Clear search" aria-label="Clear search">' + icon('close') + '</button>'
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '  <div id="streamflix-search-page-body" class="streamflix-rows bfx-sp-body">' + buildSearchPageBodyHtml() + '</div>'
            + '</div>';
    }

    function buildMobileTopSearchRowHtml(item) {
        var thumb = getItemBackdropUrl(item, 480);
        var metaBits = [];
        if (item.ProductionYear) { metaBits.push(String(item.ProductionYear)); }
        if (item.Type === 'Series') { metaBits.push('Series'); } else if (item.Type === 'Movie') { metaBits.push('Movie'); }
        var cleanMobRating = formatOfficialRating(item.OfficialRating);
        if (cleanMobRating) { metaBits.push(cleanMobRating); }
        var rating = item.CommunityRating ? Number(item.CommunityRating).toFixed(1) : '';
        return ''
            + '<div class="bfx-sp-mobile-row" data-sp-rec-id="' + escapeHtml(item.Id) + '" tabindex="0" role="button" aria-label="' + escapeHtml(item.Name || 'Title') + '">'
            + '  <div class="bfx-sp-mobile-thumb">'
            + '    <img loading="lazy" decoding="async" src="' + escapeHtml(thumb) + '" alt="" data-bfx-img="fade" />'
            + '  </div>'
            + '  <div class="bfx-sp-mobile-info">'
            + '    <div class="bfx-sp-mobile-title">' + escapeHtml(item.Name || '') + '</div>'
            + '    <div class="bfx-sp-mobile-meta">'
            +        (rating ? '<span class="bfx-sp-mobile-star">' + icon('star') + escapeHtml(rating) + '</span>' : '')
            +        (metaBits.length ? '<span>' + escapeHtml(metaBits.join(' · ')) + '</span>' : '')
            + '    </div>'
            + '  </div>'
            + '  <button type="button" class="bfx-sp-mobile-play" data-sp-rec-play="' + escapeHtml(item.Id) + '" title="Play ' + escapeHtml(item.Name || '') + '" aria-label="Play ' + escapeHtml(item.Name || '') + '">' + icon('play') + '</button>'
            + '</div>';
    }

    function buildSearchDiscoveryHtml() {
        var d = state.hubData || {};
        var recents = getRecentSearches();
        var genres = collectSearchGenres(14);
        var isPhone = Boolean(document.body && document.body.classList.contains('bfx-phone-mode'));
        var popularPool = dedupeMediaItems([].concat(
            d.top10Items || [],
            d.heroItems || [],
            d.recentMovies || [],
            d.recentSeries || [],
            d.allMovies || [],
            d.allSeries || []
        )).slice(0, isPhone ? 16 : 18);

        var html = '';
        if (recents.length > 0) {
            html += ''
                + '<section class="streamflix-row bfx-sp-section">'
                + '  <div class="streamflix-row-header bfx-sp-sec-head">'
                + '    <h2 class="streamflix-row-title">Recent Searches</h2>'
                + '    <button type="button" class="bfx-sp-link-btn" data-sp-clear-recents="1">Clear</button>'
                + '  </div>'
                + '  <div class="bfx-sp-chip-wrap">'
                + recents.map(function (rq) {
                    return '<div class="bfx-sp-recent-pill">'
                        + '<button type="button" class="bfx-sp-recent-go" data-sp-recent-q="' + escapeHtml(rq) + '">' + icon('clock') + '<span>' + escapeHtml(rq) + '</span></button>'
                        + '<button type="button" class="bfx-sp-recent-del" data-sp-del-recent="' + escapeHtml(rq) + '" title="Remove" aria-label="Remove ' + escapeHtml(rq) + '">' + icon('close') + '</button>'
                        + '</div>';
                }).join('')
                + '  </div>'
                + '</section>';
        }

        if (genres.length > 0) {
            html += ''
                + '<section class="streamflix-row bfx-sp-section">'
                + '  <div class="streamflix-row-header bfx-sp-sec-head">'
                + '    <h2 class="streamflix-row-title">Genres</h2>'
                + ((d.allMovies && d.allMovies.length) + (d.allSeries && d.allSeries.length) >= 2
                    ? '    <button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-sp-surprise="1">' + icon('shuffle') + '<span>Surprise Me</span></button>'
                    : '')
                + '  </div>'
                + '  <div class="bfx-sp-chip-wrap">'
                + genres.map(function (gObj) {
                    return '<button type="button" class="bfx-sp-genre-pill" data-sp-genre="' + escapeHtml(gObj.name) + '">'
                        + '<span>' + escapeHtml(gObj.name) + '</span>'
                        + '<b class="bfx-sp-pill-cnt">' + gObj.count + '</b>'
                        + '</button>';
                }).join('')
                + '  </div>'
                + '</section>';
        }

        if (popularPool.length > 0) {
            html += ''
                + '<section class="streamflix-row streamflix-row-grid bfx-sp-section">'
                + '  <div class="streamflix-row-header">'
                + '    <h2 class="streamflix-row-title">' + (isPhone ? 'Recommended Searches' : 'Popular Searches') + '</h2>'
                + '  </div>'
                + (isPhone
                    ? '  <div class="bfx-sp-mobile-list">' + popularPool.map(buildMobileTopSearchRowHtml).join('') + '</div>'
                    : '  <div class="streamflix-grid">' + popularPool.map(buildPosterCardHtml).join('') + '</div>')
                + '</section>';
        } else if (!d.loaded) {
            html += '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading your library…</span></div>';
        }
        return html;
    }

    function buildSearchQuickMatchesHtml(cleanQ) {
        if (!cleanQ || cleanQ.length < 2) {
            return '';
        }
        var qLow = cleanQ.toLowerCase();
        var matchingGenres = collectSearchGenres(30).filter(function (g) {
            return g.name.toLowerCase().indexOf(qLow) !== -1;
        }).slice(0, 4);
        var people = Array.isArray(state.searchPeopleResults) ? state.searchPeopleResults.slice(0, 6) : [];
        if (!matchingGenres.length && !people.length) {
            return '';
        }
        var chips = '';
        matchingGenres.forEach(function (g) {
            chips += '<button type="button" class="bfx-sp-quick-pill is-genre" data-sp-genre="' + escapeHtml(g.name) + '">'
                + '<span>Genre · <strong>' + escapeHtml(g.name) + '</strong></span>'
                + '</button>';
        });
        people.forEach(function (p) {
            var hasImg = p.ImageTags && p.ImageTags.Primary;
            var imgUrl = hasImg
                ? (apiBase() + '/Items/' + encodeURIComponent(p.Id) + '/Images/Primary?maxHeight=96&quality=85')
                : '';
            var initials = String(p.Name || '?').trim().charAt(0).toUpperCase();
            chips += '<button type="button" class="bfx-sp-quick-pill is-person" data-sp-person-name="' + escapeHtml(p.Name) + '" data-sp-person-id="' + escapeHtml(p.Id || '') + '">'
                + '<span class="bfx-sp-person-ava">'
                + (imgUrl ? '<img src="' + escapeHtml(imgUrl) + '" alt="" data-bfx-img="fade" />' : escapeHtml(initials))
                + '</span>'
                + '<span>' + escapeHtml(p.Name) + '</span>'
                + '</button>';
        });
        return '<div class="bfx-sp-quick-strip" aria-label="Matching people and genres">' + chips + '</div>';
    }

    function buildSearchPageBodyHtml() {
        var cleanQ = String(state.searchQuery || '').trim();
        if (!cleanQ && !state.searchGenreFilter) {
            return buildSearchDiscoveryHtml();
        }

        var st = getSearchPageStats();
        var tf = state.searchTypeFilter || 'all';
        var visibleChannels = (st.liveTvOn && (tf === 'all' || tf === 'livetv')) ? st.channels : [];
        var visibleLocal = st.baseLocal.filter(function (it) { return it && it.Type !== 'TvChannel'; });
        if (tf === 'movie') {
            visibleLocal = st.movies;
        } else if (tf === 'series') {
            visibleLocal = st.series;
        } else if (tf === 'book') {
            visibleLocal = st.books;
        } else if (tf === 'collection') {
            visibleLocal = st.collections;
        } else if (tf === 'livetv' || tf === 'request') {
            visibleLocal = [];
        }
        var visibleSeerr = (tf === 'all' || tf === 'request') ? st.seerrFiltered : [];

        var quickHtml = cleanQ ? buildSearchQuickMatchesHtml(cleanQ) : '';
        var hasChannels = visibleChannels.length > 0;
        var hasLocal = visibleLocal.length > 0;
        var hasSeerr = visibleSeerr.length > 0;

        if (hasChannels || hasLocal || hasSeerr) {
            var html = quickHtml;
            if (hasChannels && typeof buildLiveTvCardHtml === 'function') {
                html += ''
                    + '<section class="streamflix-row streamflix-row-grid bfx-unified-search-section" data-row-id="search-livetv">'
                    + '  <div class="streamflix-row-header bfx-unified-search-header">'
                    + '    <h2 class="streamflix-row-title">Live TV Channels<span class="streamflix-row-count">' + visibleChannels.length + '</span></h2>'
                    + '  </div>'
                    + '  <div class="bfx-ltv-grid">' + visibleChannels.map(function (ch) { return buildLiveTvCardHtml(ch, 'channel'); }).join('') + '</div>'
                    + '</section>';
            }
            if (hasLocal) {
                var secHeading = state.searchGenreFilter && !cleanQ
                    ? (escapeHtml(state.searchGenreFilter) + ' Titles')
                    : (tf === 'movie'
                        ? 'Movies'
                        : (tf === 'series'
                            ? 'TV Shows'
                            : (tf === 'book'
                                ? 'Books'
                                : (tf === 'collection'
                                    ? 'Collections'
                                    : (st.seerrOk ? 'In Your Library' : 'Top Results')))));
                html += ''
                    + '<section class="streamflix-row streamflix-row-grid bfx-unified-search-section" data-row-id="search">'
                    + '  <div class="streamflix-row-header bfx-unified-search-header">'
                    + '    <h2 class="streamflix-row-title">' + secHeading + '<span class="streamflix-row-count">' + visibleLocal.length + '</span></h2>'
                    + (st.seerrOk && !hasSeerr && st.hasQuery && state.seerrSearchLoading
                        ? '    <span class="bfx-seerr-inline-spin"><span class="bfx-mini-ring"></span><span>Checking Seerr…</span></span>'
                        : '')
                    + '  </div>'
                    + '  <div class="streamflix-grid">' + visibleLocal.map(buildPosterCardHtml).join('') + '</div>'
                    + '</section>';
            } else if (cleanQ && tf !== 'request' && !hasChannels) {
                html += ''
                    + '<div class="bfx-search-lib-note">'
                    + '  <span>Not in your library yet for <strong>“' + escapeHtml(cleanQ) + '”</strong></span>'
                    + '</div>';
            }

            if (hasSeerr) {
                html += ''
                    + '<section class="streamflix-row streamflix-row-grid bfx-seerr-search-area" data-row-id="seerr-search" aria-label="Available to Request">'
                    + '  <div class="bfx-seerr-area-header">'
                    + '    <div class="bfx-seerr-area-heading">'
                    + '      <span class="bfx-seerr-area-ico">' + icon('seerrIcon') + '</span>'
                    + '      <h3 class="bfx-seerr-area-title">Available to Request</h3>'
                    + '      <span class="streamflix-row-count">' + visibleSeerr.length + '</span>'
                    + '      <span class="bfx-seerr-area-sub">From Seerr · Not in library</span>'
                    + '    </div>'
                    + '    <div class="bfx-seerr-area-actions">'
                    + (state.seerrSearchLoading
                        ? '      <span class="bfx-seerr-inline-spin"><span class="bfx-mini-ring"></span><span>Checking…</span></span>'
                        : '')
                    + '    </div>'
                    + '  </div>'
                    + '  <div class="streamflix-grid">' + visibleSeerr.map(buildSeerrCardHtml).join('') + '</div>'
                    + '</section>';
            }
            return html;
        }

        if (state.searchLocalLoading || state.seerrSearchLoading) {
            return quickHtml + '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Searching “' + escapeHtml(cleanQ) + '”…</span></div>';
        }

        var emptyHint = st.seerrOk
            ? 'No matching titles were found in your library or on Seerr.'
            : 'Check spelling, try a broader keyword, or pick a genre.';
        return quickHtml
            + buildEmptyStateHtml('search', 'No matches for “' + (cleanQ || state.searchGenreFilter) + '”', emptyHint)
            + (st.seerrOk ? '<div class="bfx-seerr-empty-reqs-wrap"><button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-open-seerr-requests="1">' + iconLabel('seerrIcon', 'View Media Requests') + '</button></div>' : '');
    }

    function buildSearchRowsHtml() {
        return buildSearchPageBodyHtml();
    }

    function bindSearchPageInteractive(pageRoot) {
        if (!pageRoot) {
            return;
        }
        var tabsEl = pageRoot.querySelector('#streamflix-search-page-tabs');
        if (tabsEl) {
            Array.prototype.forEach.call(tabsEl.querySelectorAll('[data-sp-tab]'), function (btn) {
                if (btn.__bfxBound) { return; }
                btn.__bfxBound = true;
                btn.addEventListener('click', function () {
                    state.searchTypeFilter = btn.getAttribute('data-sp-tab') || 'all';
                    renderCinemaHubContents();
                });
            });
            var clrGenreBtn = tabsEl.querySelector('[data-sp-clear-genre]');
            if (clrGenreBtn && !clrGenreBtn.__bfxBound) {
                clrGenreBtn.__bfxBound = true;
                clrGenreBtn.addEventListener('click', function () {
                    state.searchGenreFilter = '';
                    state.searchTypeFilter = 'all';
                    renderCinemaHubContents();
                });
            }
        }

        var bodyEl = pageRoot.querySelector('#streamflix-search-page-body') || pageRoot;

        Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-sp-recent-q]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var q = btn.getAttribute('data-sp-recent-q') || '';
                if (!q) { return; }
                state.searchQuery = q;
                state.searchTypeFilter = 'all';
                state.searchGenreFilter = '';
                var inp = document.getElementById('streamflix-search-page-input');
                if (inp) { inp.value = q; }
                previewInstantLocalSearch(q);
                runLiveSearch(q);
            });
        });

        Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-sp-del-recent]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                removeRecentSearch(btn.getAttribute('data-sp-del-recent') || '');
                renderCinemaHubContents();
            });
        });

        var clrAllRecents = bodyEl.querySelector('[data-sp-clear-recents]');
        if (clrAllRecents && !clrAllRecents.__bfxBound) {
            clrAllRecents.__bfxBound = true;
            clrAllRecents.addEventListener('click', function () {
                clearRecentSearches();
                renderCinemaHubContents();
            });
        }

        Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-sp-genre]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var g = btn.getAttribute('data-sp-genre') || '';
                if (!g) { return; }
                cancelPendingSearch();
                state.searchQuery = '';
                state.searchResults = null;
                state.seerrSearchResults = null;
                state.searchPeopleResults = null;
                state.searchTypeFilter = 'all';
                state.searchGenreFilter = g;
                var inp = document.getElementById('streamflix-search-page-input');
                if (inp) { inp.value = ''; }
                renderCinemaHubContents();
                try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (eS) { window.scrollTo(0, 0); }
            });
        });

        Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-sp-person-name]'), function (btn) {
            if (btn.__bfxBound) { return; }
            btn.__bfxBound = true;
            btn.addEventListener('click', function () {
                var pName = btn.getAttribute('data-sp-person-name') || '';
                var pId = btn.getAttribute('data-sp-person-id') || '';
                if (!pName) { return; }
                if (state.searchQuery && String(state.searchQuery).trim().length >= 2) {
                    saveRecentSearch(state.searchQuery);
                }
                closeSearchPage(true);
                applyBrowseFilter({ kind: 'person', role: 'Actor', name: pName, id: pId });
            });
        });

        var surpriseLink = bodyEl.querySelector('[data-sp-surprise]');
        if (surpriseLink && !surpriseLink.__bfxBound) {
            surpriseLink.__bfxBound = true;
            surpriseLink.addEventListener('click', function () {
                if (typeof triggerSurpriseMe === 'function') {
                    triggerSurpriseMe();
                }
            });
        }

        // Bind mobile recommended rows (tap row -> Detail Modal, tap play circle -> instant playback)
        Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-sp-rec-id]'), function (row) {
            if (row.__bfxBound) { return; }
            row.__bfxBound = true;
            var rid = row.getAttribute('data-sp-rec-id') || '';
            var openRecommendedDetail = function () {
                var itemObj = findCachedItemById(rid);
                if (itemObj && itemObj.Id && itemObj.Name) {
                    openHeroDetailModal(itemObj);
                } else {
                    openHeroDetailModalById(rid);
                }
            };
            row.addEventListener('click', function (ev) {
                var playBtn = ev.target && ev.target.closest ? ev.target.closest('[data-sp-rec-play]') : null;
                if (playBtn) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    var cachedForPlay = findCachedItemById(rid);
                    playItemImmediately(cachedForPlay || rid);
                    return;
                }
                openRecommendedDetail();
            });
            row.addEventListener('keydown', function (ev) {
                if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === row) {
                    ev.preventDefault();
                    openRecommendedDetail();
                }
            });
        });

        // Save recent search when user clicks any poster or Live TV card inside active search results
        if (state.searchQuery && String(state.searchQuery).trim().length >= 2) {
            Array.prototype.forEach.call(bodyEl.querySelectorAll('.streamflix-poster-card, .bfx-ltv-card'), function (card) {
                if (card.__bfxRecentHooked) { return; }
                card.__bfxRecentHooked = true;
                card.addEventListener('click', function () {
                    if (state.searchQuery && String(state.searchQuery).trim().length >= 2) {
                        saveRecentSearch(state.searchQuery);
                    }
                }, true);
            });
        }

        if (typeof bindInteractiveCardsInContainer === 'function') {
            bindInteractiveCardsInContainer(bodyEl, null, null);
        }
        bindSeerrCardsInContainer(pageRoot);
    }

    function bindSeerrCardsInContainer(containerEl) {
        if (!containerEl) {
            return;
        }
        Array.prototype.forEach.call(containerEl.querySelectorAll('[data-open-seerr-requests]'), function (btn) {
            if (btn.__bfxReqBtnBound) {
                return;
            }
            btn.__bfxReqBtnBound = true;
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                openSeerrRequestsModal();
            });
        });
        var map = {};
        var seerrPool = (state.seerrSearchResults || [])
            .concat((state.hotTabExtra && state.hotTabExtra.seerrComingSoon) || [])
            .concat((state.browseFilter && state.browseFilter.seerrMissing) || [])
            .concat(typeof collectSeerrDiscoverPoolItems === 'function' ? collectSeerrDiscoverPoolItems() : []);
        seerrPool.forEach(function (s) {
            if (s && s.tmdbId) {
                var k = (String(s.mediaType || '').toLowerCase() === 'tv' ? 'tv' : 'movie') + ':' + s.tmdbId;
                if (!map[k]) { map[k] = s; }
            }
        });
        Array.prototype.forEach.call(containerEl.querySelectorAll('[data-seerr-key]'), function (card) {
            var key = card.getAttribute('data-seerr-key');
            var sItem = map[key];
            if (sItem) {
                bindSingleSeerrCard(card, sItem);
            }
        });
        hydrateCompleteImages(containerEl);
    }

    function buildCardQuickButtons(item, withPlayed) {
        var isFav = item.UserData && item.UserData.IsFavorite;
        var isPlayed = item.UserData && item.UserData.Played;
        var isBook = item.Type === 'Book';
        return ''
            + '<div class="streamflix-card-quick-btns">'
            + '  <button type="button" class="streamflix-qbtn play" data-action="play" aria-label="' + (isBook ? 'Read' : 'Play') + '">' + icon(isBook ? 'book' : 'play') + '</button>'
            + '  <button type="button" class="streamflix-qbtn' + (isFav ? ' active' : '') + '" data-action="fav" aria-label="' + (isFav ? 'Remove from My List' : 'Add to My List') + '">' + icon(isFav ? 'check' : 'plus') + '</button>'
            + (withPlayed ? '  <button type="button" class="streamflix-qbtn' + (isPlayed ? ' active' : '') + '" data-action="played" aria-label="' + (isBook ? (isPlayed ? 'Mark unread' : 'Mark as read') : (isPlayed ? 'Mark unwatched' : 'Mark watched')) + '">' + icon('eye') + '</button>' : '')
            + '  <button type="button" class="streamflix-qbtn streamflix-qbtn-end" data-action="info" aria-label="More Info">' + icon('chevronDown') + '</button>'
            + '</div>';
    }

    function getBookSubtitleText(item) {
        if (!item || item.Type !== 'Book') {
            return '';
        }
        if (Array.isArray(item.People) && item.People.length) {
            for (var pi = 0; pi < item.People.length; pi++) {
                var p = item.People[pi];
                if (p && (p.Type === 'Author' || p.Type === 'Writer') && p.Name) {
                    return String(p.Name).trim();
                }
            }
        }
        if (item.SeriesName) {
            return String(item.SeriesName).trim() + (item.IndexNumber ? (' #' + item.IndexNumber) : '');
        }
        if (Array.isArray(item.Studios) && item.Studios.length) {
            var st0 = item.Studios[0];
            var stName = typeof st0 === 'string' ? st0 : (st0 && st0.Name ? st0.Name : '');
            if (stName) {
                return String(stName).trim();
            }
        }
        return '';
    }

    function getBookFormatLabel(item) {
        if (!item || item.Type !== 'Book') {
            return '';
        }
        var raw = item.Container
            || (Array.isArray(item.MediaSources) && item.MediaSources[0] && item.MediaSources[0].Container)
            || '';
        if (!raw && typeof item.Path === 'string') {
            var m = item.Path.match(/\.([a-z0-9]{2,6})$/i);
            if (m) { raw = m[1]; }
        }
        var clean = String(raw || '').split(',')[0].replace(/^\.+/, '').trim().toUpperCase();
        return (clean && clean.length <= 8) ? clean : '';
    }

    function buildCardMetaText(item) {
        var parts = [];
        if (item.ProductionYear) {
            parts.push(String(item.ProductionYear));
        }
        var cleanCardRating = formatOfficialRating(item.OfficialRating);
        if (cleanCardRating) {
            parts.push(cleanCardRating);
        }
        var isPhotoItem = isPhotoMediaItem(item);
        var rt = isPhotoItem ? '' : formatRuntimeTicks(item.RunTimeTicks);
        if (item.Type === 'Book') {
            var bookFmt = getBookFormatLabel(item);
            if (bookFmt) {
                parts.push(bookFmt);
            }
            parts.push('Book');
        } else if (rt && item.Type !== 'Series') {
            parts.push(rt.trim());
        } else if (item.Type === 'Series') {
            parts.push('Series');
        } else if (item.Type === 'BoxSet') {
            parts.push('Collection');
        } else if (isPhotoItem) {
            parts.push('Photos');
        }
        return parts.join(' · ');
    }

    /* Authentic monochrome SVG marks sourced from Jellyfin.Plugin.StreamFlix/Web/assets/badges/*.svg */
    var CARD_BADGE_GLYPHS = {
        dolby: '<svg class="bfx-spec-glyph is-mark-dolby" viewBox="0 3.56 24 16.88" fill="currentColor" aria-hidden="true"><path d="M0 3.564v16.872h2.488c4.648 0 8.438-3.788 8.438-8.436s-3.79-8.436-8.438-8.436H0zm21.512 0c-4.648 0-8.438 3.788-8.438 8.436s3.79 8.436 8.438 8.436H24V3.564h-2.488z"/></svg>',
        dts: '<svg class="bfx-spec-glyph is-mark-dts" viewBox="0 7.12 24 9.76" fill="currentColor" aria-hidden="true"><path d="m23.556 14.346-1.194-1.173a.841.841 0 0 1 .604-1.445h.59a.346.346 0 0 0 .349-.343v-.636H18.97a1.492 1.492 0 0 0-1.507 1.477v.003c0 .396.16.775.444 1.05l1.201 1.18a.841.841 0 0 1-.604 1.446h-1.849a1.306 1.306 0 0 1-1.317-1.294v-2.876h1.135a.346.346 0 0 0 .35-.343v-.636h-1.485V7.587l-3.866 1.66v1.494h-1.87V7.123h-2.87a.986.986 0 0 0-.997.98v2.638H3.67C1.514 10.741 0 11.893 0 13.81c0 1.71 1.776 3.068 3.676 3.068h4.615a1.306 1.306 0 0 0 1.318-1.294v-3.855h1.863v2.503c0 1.423.874 2.646 2.65 2.646h8.371A1.492 1.492 0 0 0 24 15.4v-.003a1.444 1.444 0 0 0-.444-1.051zM5.729 15.683a.217.217 0 0 1-.219.214h-.13c-1.34 0-1.835-.908-1.85-2.088.015-1.216.525-2.088 1.85-2.088h.349v3.962z"/></svg>',
        hdr10: '<svg class="bfx-spec-glyph is-mark-hdr10" viewBox="25 21.5 240 58" fill="currentColor" aria-hidden="true"><path d="M36.4,22.8v22.1h23.3V22.8h10v55.1h-10V53.6H36.4v24.3h-10V22.8H36.4z"/><path d="M79.6,23.5c4.4-0.7,10-1.1,16-1.1c10.3,0,17.4,2.1,22.5,6.4c5.3,4.3,8.6,10.9,8.6,20.3c0,9.8-3.3,17.2-8.6,21.9 c-5.5,5-14.2,7.5-24.9,7.5c-5.9,0-10.3-0.3-13.6-0.7V23.5z M89.6,70.1c1.4,0.2,3.5,0.2,5.6,0.2c13.1,0.1,20.8-7.1,20.8-21.1 c0.1-12.2-6.9-19.1-19.5-19.1c-3.2,0-5.5,0.2-6.9,0.6V70.1z"/><path d="M133.8,23.5c3.8-0.7,9.4-1.1,15.2-1.1c7.9,0,13.3,1.3,17,4.4c3,2.5,4.7,6.4,4.7,11c0,7.1-4.8,11.9-10,13.8v0.2 c3.9,1.5,6.3,5.3,7.7,10.6c1.7,6.9,3.2,13.2,4.3,15.4h-10.4c-0.8-1.6-2.1-6.1-3.7-13c-1.6-7.2-4.2-9.5-9.9-9.6h-5.1v22.6h-10V23.5 H133.8z M143.8,47.8h6c6.8,0,11-3.6,11-9.1c0-6-4.2-8.8-10.8-8.8c-3.2,0-5.2,0.2-6.2,0.5V47.8z"/><path d="M205.9,33.8h-0.2l-9.7,4.9l-1.7-7.6l12.9-6.4h8.4v53.1h-9.7V33.8z"/><path d="M263.3,51c0,17.1-6.7,27.8-19.4,27.8c-12.3,0-18.8-11.1-18.9-27.3c0-16.5,7-27.6,19.4-27.6C257.3,23.8,263.3,35.3,263.3,51 z M235.2,51.4c-0.1,12.9,3.5,19.6,9.1,19.6c5.9,0,9-7.2,9-19.9c0-12.3-2.9-19.6-9-19.6C238.9,31.5,235.1,38.1,235.2,51.4z"/></svg>',
        hdr10plus: '<svg class="bfx-spec-glyph is-mark-hdr10plus" viewBox="22 24.5 246 51" fill="currentColor" aria-hidden="true"><path d="M32.4,25.9v19.3h20.4V25.9h8.8v48.2h-8.8V52.8H32.4V74h-8.8V25.9H32.4z"/><path d="M70.2,26.5c3.9-0.6,8.8-1,14-1c9,0,15.2,1.9,19.7,5.6c4.6,3.8,7.5,9.5,7.5,17.7c0,8.6-2.9,15-7.5,19.2 c-4.8,4.4-12.4,6.6-21.8,6.6c-5.1,0-9-0.3-11.9-0.6C70.2,74,70.2,26.5,70.2,26.5z M79,67.4c1.2,0.2,3.1,0.2,4.9,0.2 c11.4,0.1,18.2-6.2,18.2-18.4c0-10.7-6.1-16.8-17.1-16.8c-2.8,0-4.8,0.2-6,0.5V67.4z"/><path d="M117.7,26.5c3.3-0.6,8.2-1,13.3-1c6.9,0,11.7,1.1,14.9,3.9c2.6,2.2,4.1,5.6,4.1,9.7c0,6.2-4.2,10.4-8.7,12.1v0.2 c3.4,1.3,5.5,4.6,6.7,9.3c1.5,6,2.8,11.6,3.8,13.4h-9.1c-0.7-1.4-1.9-5.4-3.2-11.4c-1.4-6.3-3.6-8.3-8.7-8.4h-4.4v19.8h-8.7 C117.7,74.1,117.7,26.5,117.7,26.5z M126.4,47.8h5.2c5.9,0,9.7-3.1,9.7-7.9c0-5.3-3.7-7.7-9.4-7.7c-2.8,0-4.6,0.2-5.4,0.4v15.2 H126.4z"/><path d="M180.7,35.5h-0.1l-8.5,4.3l-1.5-6.6l11.3-5.6h7.4v46.5h-8.5L180.7,35.5L180.7,35.5z"/><path d="M231,50.6c0,14.9-5.9,24.3-16.9,24.3c-10.7,0-16.4-9.7-16.5-23.9c0-14.4,6.1-24.2,17-24.2C225.7,26.8,231,36.8,231,50.6z M206.4,51c-0.1,11.3,3.1,17.2,7.9,17.2c5.1,0,7.9-6.3,7.9-17.4c0-10.8-2.6-17.2-7.9-17.2C209.6,33.5,206.3,39.3,206.4,51z"/><path d="M254.5,36.2v12.1h11.6v5.2h-11.6v12.2h-5.4V53.5h-11.6v-5.2h11.6V36.2H254.5z"/></svg>',
        uhd4k: '<svg class="bfx-spec-glyph is-mark-4k" viewBox="255 -606 440 250" fill="currentColor" aria-hidden="true"><path d="m570-450 77.55 82q2.02 2 16.41 8 15.47 0 21.97-14.43 6.5-14.44-3.93-26.15l-74-79.21 74-80.78q10.43-10.82 4.22-25.13Q680-600 664-600q-4.79 0-8.68 2-3.9 2-7.75 6l-77.29 82v-65q0-10.83-7.16-17.92-7.15-7.08-18.1-7.08-10.94 0-17.98 7.08Q520-585.83 520-575v190q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-65Zm-196.61 27v38q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-38h15q10.83 0 17.92-7.12 7.08-7.11 7.08-18 0-10.88-7.08-17.88-7.09-7-17.92-7h-15v-102q0-10.83-7.11-17.92-7.12-7.08-18-7.08-10.89 0-17.89 7.08-7 7.09-7 17.92v102h-64v-102q0-10.83-7.11-17.92-7.12-7.08-18-7.08-10.89 0-17.89 7.08-7 7.09-7 17.92v127q0 10.83 7.08 17.92 7.09 7.08 17.92 7.08h89Z"/></svg>',
        uhd8k: '<svg class="bfx-spec-glyph is-mark-4k" viewBox="255 -606 440 250" fill="currentColor" aria-hidden="true"><path d="m570-450 77.55 82q2.02 2 16.41 8 15.47 0 21.97-14.43 6.5-14.44-3.93-26.15l-74-79.21 74-80.78q10.43-10.82 4.22-25.13Q680-600 664-600q-4.79 0-8.68 2-3.9 2-7.75 6l-77.29 82v-65q0-10.83-7.16-17.92-7.15-7.08-18.1-7.08-10.94 0-17.98 7.08Q520-585.83 520-575v190q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-65Zm-276.04 90h103q14.02 0 23.51-9.49 9.49-9.49 9.49-23.51v-173q0-14.45-9.49-24.22-9.49-9.78-23.51-9.78h-103q-15.02 0-24.51 9.78-9.49 9.77-9.49 24.22v173q0 14.02 9.49 23.51 9.49 9.49 24.51 9.49Zm16-136v-71h70v71h-70Zm0 103v-70h70v70h-70Z"/></svg>',
        hd: '<svg class="bfx-spec-glyph is-mark-hd" viewBox="240 -606 480 252" fill="currentColor" aria-hidden="true"><path d="M292.83-446h100v64q0 10.83 7.11 17.92 7.12 7.08 17.72 7.08 10.6 0 17.88-7.08 7.29-7.09 7.29-17.92v-196q0-10.83-7.4-17.92-7.4-7.08-18.11-7.08-10.72 0-17.61 7.08-6.88 7.09-6.88 17.92v82h-100v-82q0-10.83-7.4-17.92-7.4-7.08-18-7.08t-17.6 7.08q-7 7.09-7 17.92v196q0 10.83 7.11 17.92 7.12 7.08 17.72 7.08 10.6 0 17.88-7.08 7.29-7.09 7.29-17.92v-64Zm245 89h129.73q20.18 0 35.18-15t15-35v-146q0-20-15-35t-35.18-15h-130.3q-8.15 0-13.83 6.25-5.69 6.25-5.69 13.84v206.39q0 7.69 6.03 13.61 6.02 5.91 14.06 5.91Zm29.91-50v-146h100v146h-100Z"/></svg>',
        hdr: '<svg class="bfx-spec-glyph is-mark-hdr" viewBox="24 -732 912 504" fill="currentColor" aria-hidden="true"><path d="M182.74-319.26q-65.52 0-110.63-44.83Q27-408.91 27-475q0-66.52 45.11-111.41t110.63-44.89q67.09 0 111.7 44.89 44.6 44.89 44.6 111.41 0 66.09-44.6 110.91-44.61 44.83-111.7 44.83Zm60.87-95.15q22.43-22.16 22.43-60.59 0-38.43-22.43-60.59-22.44-22.15-60.87-22.15-38.44 0-60.59 22.15Q100-513.43 100-475q0 38.43 22.15 60.59 22.15 22.15 60.59 22.15 38.43 0 60.87-22.15Zm266.61 109.28Q437.74-377.61 437.74-480t72.48-175.15q72.48-72.76 174.87-72.76t175.15 72.76Q933-582.39 933-480t-72.76 174.87q-72.76 72.48-175.15 72.48t-174.87-72.48Z"/></svg>',
        surround: '<svg class="bfx-spec-glyph is-mark-surround" viewBox="210 -664 540 370" fill="currentColor" aria-hidden="true"><path d="M561.5-400.5Q594-433 594-479t-32.5-78.5Q529-590 483-590t-78.5 32.5Q372-525 372-479t32.5 78.5Q437-368 483-368t78.5-32.5Zm126.28-78.44q0 33.24-11.5 64.18-11.5 30.93-30.93 57.8-7.44 10.44-6.94 22.44.5 12 9.5 20.72 9 8.71 21 8.71t20-10q28.44-35.43 43.65-77 15.22-41.57 15.22-87.04 0-45.66-15.22-87.29-15.21-41.62-43.65-77.06-8-10-20-10t-21 9q-9 9-9.5 21.28-.5 12.29 7.5 22.72 19.44 26.87 30.65 57.58 11.22 30.71 11.22 63.96ZM289.44-542.9q11.21-30.71 30.65-57.58 8-10.43 7.5-22.66-.5-12.22-9.5-21.34-9-9-21.5-9t-20.5 10q-28.44 35.44-43.15 77.21-14.72 41.77-14.72 87.45 0 45.69 14.72 86.99 14.71 41.31 43.15 76.74 8 10 20.5 9.72 12.5-.28 21.5-8.99 9-8.73 9.5-20.44.5-11.72-6.94-22.16-19.43-26.87-30.93-57.8-11.5-30.94-11.5-64.18 0-33.25 11.22-63.96Z"/></svg>'
    };

    function buildCardBadgeInnerHtml(sp, useIcons) {
        if (!useIcons) {
            return '<span>' + escapeHtml(sp.label) + '</span>';
        }
        var lbl = sp.label;
        if (lbl === '4K') { return CARD_BADGE_GLYPHS.uhd4k; }
        if (lbl === '8K') { return CARD_BADGE_GLYPHS.uhd8k; }
        if (lbl === 'HD') { return CARD_BADGE_GLYPHS.hd; }
        if (lbl === 'DV') { return CARD_BADGE_GLYPHS.dolby + '<span class="bfx-spec-word">VISION</span>'; }
        if (lbl === 'HDR10+') { return CARD_BADGE_GLYPHS.hdr10plus; }
        if (lbl === 'HDR10') { return CARD_BADGE_GLYPHS.hdr10; }
        if (lbl === 'HLG' || lbl === 'HDR') { return CARD_BADGE_GLYPHS.hdr + '<span>' + escapeHtml(lbl) + '</span>'; }
        if (lbl === 'ATMOS') { return CARD_BADGE_GLYPHS.dolby + '<span class="bfx-spec-word">ATMOS</span>'; }
        if (lbl === 'TRUEHD') { return CARD_BADGE_GLYPHS.dolby + '<span class="bfx-spec-word">TrueHD</span>'; }
        if (lbl === 'DTS:X') { return CARD_BADGE_GLYPHS.dts + '<span class="bfx-spec-dts-ext">:X</span>'; }
        if (lbl === 'DTS-HD') { return CARD_BADGE_GLYPHS.dts + '<span class="bfx-spec-dts-ext is-hd">HD</span>'; }
        if (lbl === '7.1' || lbl === '5.1') { return CARD_BADGE_GLYPHS.surround + '<span>' + escapeHtml(lbl) + '</span>'; }
        return '<span>' + escapeHtml(lbl) + '</span>';
    }

    function isAttachedPictureCodec(codec) {
        var c = String(codec || '').trim().toLowerCase();
        return c === 'mjpeg' || c === 'png' || c === 'webp' || c === 'bmp' || c === 'gif';
    }

    function extractItemMediaSpecs(item, skipCache) {
        var empty = { res: '', hdr: '', audio: '', videoCodec: '', channels: 0, hasSubtitles: false };
        if (!item) {
            return empty;
        }
        var streams = (Array.isArray(item.MediaStreams) && item.MediaStreams.length)
            ? item.MediaStreams
            : ((Array.isArray(item.MediaSources) && item.MediaSources[0] && Array.isArray(item.MediaSources[0].MediaStreams))
                ? item.MediaSources[0].MediaStreams
                : null);

        if (!streams || !streams.length) {
            var pre = item.MediaSpecs || item.mediaSpecs;
            if (!pre && !skipCache && item.Id && state.itemCache) {
                var normId = typeof normalizeGuid === 'function' ? normalizeGuid(item.Id) : '';
                var cDirect = state.itemCache[item.Id];
                var cNorm = normId ? state.itemCache[normId] : null;
                var cachedIt = (cDirect && cDirect !== item) ? cDirect : ((cNorm && cNorm !== item) ? cNorm : null);
                if (cachedIt) {
                    return extractItemMediaSpecs(cachedIt, true);
                }
            }
            if (pre && typeof pre === 'object') {
                return {
                    res: String(pre.res || pre.Res || ''),
                    hdr: String(pre.hdr || pre.Hdr || ''),
                    audio: String(pre.audio || pre.Audio || ''),
                    videoCodec: '',
                    channels: 0,
                    hasSubtitles: false
                };
            }
            return empty;
        }

        var primaryVideo = null;
        var audioTier = 0;
        var audioLabel = '';
        var maxChannels = 0;
        var hasSubtitles = false;

        for (var i = 0; i < streams.length; i++) {
            var s = streams[i];
            if (!s) {
                continue;
            }
            if (s.Type === 'Video') {
                var isPic = isAttachedPictureCodec(s.Codec);
                if (!primaryVideo) {
                    primaryVideo = s;
                } else {
                    var curPic = isAttachedPictureCodec(primaryVideo.Codec);
                    if (curPic && !isPic) {
                        primaryVideo = s;
                    } else if (!isPic && ((Number(s.Width) || 0) > (Number(primaryVideo.Width) || 0) || (Number(s.Height) || 0) > (Number(primaryVideo.Height) || 0))) {
                        primaryVideo = s;
                    }
                }
            } else if (s.Type === 'Audio') {
                var ch = Number(s.Channels) || 0;
                if (ch > maxChannels) {
                    maxChannels = ch;
                }
                var spatialUp = String(s.AudioSpatialFormat || '').toUpperCase();
                var codecUp = String(s.Codec || '').toUpperCase();
                var profileUp = String(s.Profile || '').toUpperCase();
                var textUp = (String(s.DisplayTitle || '') + ' ' + String(s.Title || '') + ' ' + profileUp + ' ' + codecUp).toUpperCase();
                if (spatialUp.indexOf('ATMOS') !== -1 || textUp.indexOf('ATMOS') !== -1) {
                    if (audioTier < 6) { audioTier = 6; audioLabel = 'ATMOS'; }
                } else if (spatialUp.indexOf('DTSX') !== -1 || textUp.indexOf('DTS:X') !== -1 || textUp.indexOf('DTS-X') !== -1 || textUp.indexOf('DTSX') !== -1) {
                    if (audioTier < 5) { audioTier = 5; audioLabel = 'DTS:X'; }
                } else if (textUp.indexOf('TRUEHD') !== -1) {
                    if (audioTier < 4) { audioTier = 4; audioLabel = 'TRUEHD'; }
                } else if (textUp.indexOf('DTS-HD') !== -1 || textUp.indexOf('DTSHD') !== -1 || textUp.indexOf('DTS-MA') !== -1 || textUp.indexOf('DTS:HD') !== -1 || (codecUp.indexOf('DTS') !== -1 && /\b(MA|HRA)\b/.test(profileUp))) {
                    if (audioTier < 3) { audioTier = 3; audioLabel = 'DTS-HD'; }
                }
            } else if (s.Type === 'Subtitle') {
                hasSubtitles = true;
            }
        }

        if (audioTier === 0) {
            if (maxChannels >= 8) { audioLabel = '7.1'; }
            else if (maxChannels >= 6) { audioLabel = '5.1'; }
        }

        var resLabel = '';
        var hdrLabel = '';
        var videoCodec = '';
        if (primaryVideo) {
            var vw = Number(primaryVideo.Width) || Number(item.Width) || 0;
            var vh = Number(primaryVideo.Height) || Number(item.Height) || 0;
            var vTitleUp = (String(primaryVideo.DisplayTitle || '') + ' ' + String(primaryVideo.Title || '')).toUpperCase();
            if (vw >= 7200 || vh >= 4200 || vTitleUp.indexOf('8K') !== -1 || vTitleUp.indexOf('4320P') !== -1) {
                resLabel = '8K';
            } else if (vw >= 3800 || vh >= 2100 || vTitleUp.indexOf('4K') !== -1 || vTitleUp.indexOf('2160P') !== -1) {
                resLabel = '4K';
            } else if (vw >= 2500 || vh >= 1400 || vTitleUp.indexOf('1440P') !== -1) {
                resLabel = '1440p';
            } else if (vw >= 1900 || vh >= 1040 || vTitleUp.indexOf('1080P') !== -1) {
                resLabel = 'HD';
            }
            var rangeUp = (String(primaryVideo.VideoRangeType || '') + ' ' + String(primaryVideo.VideoRange || '') + ' ' + String(primaryVideo.VideoDoViTitle || '') + ' ' + vTitleUp).toUpperCase();
            if ((Number(primaryVideo.DvProfile) || 0) > 0 || Boolean(primaryVideo.VideoDoViTitle) || rangeUp.indexOf('DOVI') !== -1 || rangeUp.indexOf('DOLBY VISION') !== -1) {
                hdrLabel = 'DV';
            } else if (rangeUp.indexOf('HDR10+') !== -1 || rangeUp.indexOf('HDR10PLUS') !== -1) {
                hdrLabel = 'HDR10+';
            } else if (rangeUp.indexOf('HDR10') !== -1) {
                hdrLabel = 'HDR10';
            } else if (rangeUp.indexOf('HLG') !== -1) {
                hdrLabel = 'HLG';
            } else if (/\bHDR\b/.test(rangeUp) && rangeUp.indexOf('SDR') === -1) {
                hdrLabel = 'HDR';
            }
            videoCodec = String(primaryVideo.Codec || '').toUpperCase();
        }

        return {
            res: resLabel,
            hdr: hdrLabel,
            audio: audioLabel,
            videoCodec: videoCodec,
            channels: maxChannels,
            hasSubtitles: hasSubtitles
        };
    }

    function getEffectiveCardBadgePrefs() {
        var cfg = state.config || {};
        var effVis = typeof getEffectiveVisualPrefs === 'function' ? getEffectiveVisualPrefs() : null;
        var rawStyle = String((effVis && effVis.cardBadgeStyle) || cfg.cardBadgeStyle || 'pills').trim().toLowerCase();
        var style = (rawStyle === 'strip' || rawStyle === 'ribbon' || rawStyle === 'off') ? rawStyle : 'pills';
        var iconMode = String(cfg.cardBadgeIconMode || 'icons').trim().toLowerCase() === 'text' ? 'text' : 'icons';
        var rawTone = String(cfg.cardBadgeTone || 'monochrome').trim().toLowerCase();
        var tone = (rawTone === 'subtle_tint' || rawTone === 'accent') ? rawTone : 'monochrome';
        return {
            style: style,
            iconMode: iconMode,
            tone: tone,
            showResolution: cfg.cardBadgeShowResolution !== false,
            includeHd: Boolean(cfg.cardBadgeIncludeHd),
            showVideoRange: cfg.cardBadgeShowVideoRange !== false,
            showAudio: cfg.cardBadgeShowAudio !== false,
            includeSurround: Boolean(cfg.cardBadgeIncludeSurround),
            showStatus: cfg.cardBadgeShowStatus !== false
        };
    }

    function buildCardMediaBadgesResult(item, opts) {
        opts = opts || {};
        var prefs = getEffectiveCardBadgePrefs();
        if (prefs.style === 'off' || !item || item.Type === 'Book' || item.Type === 'BoxSet' || item.Type === 'TvChannel' || item.Type === 'Program' || item.Type === 'Audio' || item.Type === 'MusicAlbum' || item.Type === 'Photo' || item.Type === 'PhotoAlbum') {
            return { html: '', hasStrip: false, prefs: prefs };
        }
        var specs = extractItemMediaSpecs(item);
        var entries = [];
        if (prefs.showResolution && specs.res) {
            var isPremiumRes = specs.res === '8K' || specs.res === '4K' || specs.res === '1440p';
            if (isPremiumRes || prefs.includeHd) {
                entries.push({ kind: 'res', label: specs.res });
            }
        }
        if (prefs.showVideoRange && specs.hdr) {
            entries.push({ kind: 'hdr', label: specs.hdr });
        }
        if (prefs.showAudio && specs.audio) {
            var isSurround = specs.audio === '7.1' || specs.audio === '5.1';
            if (!isSurround || prefs.includeSurround) {
                entries.push({ kind: 'audio', label: specs.audio });
            }
        }
        var cap = opts.isWide ? 2 : 3;
        entries = entries.slice(0, cap);
        if (!entries.length) {
            return { html: '', hasStrip: false, prefs: prefs };
        }

        var useIcons = prefs.iconMode !== 'text';
        var toneCls = 'tone-' + prefs.tone;

        if (prefs.style === 'strip') {
            var stripHtml = '<div class="bfx-spec-strip ' + toneCls + (opts.isWide ? ' is-wide' : '') + '" aria-hidden="true">'
                + entries.map(function (sp, idx) {
                    var rankCls = 'is-rank-' + (idx + 1);
                    return (idx > 0 ? '<span class="bfx-spec-strip-dot ' + rankCls + '"></span>' : '')
                        + '<span class="bfx-spec-item is-' + sp.kind + ' ' + rankCls + '" data-spec-label="' + escapeHtml(sp.label) + '">'
                        + buildCardBadgeInnerHtml(sp, useIcons)
                        + '</span>';
                }).join('')
                + '</div>';
            return { html: stripHtml, hasStrip: true, prefs: prefs };
        }

        if (prefs.style === 'ribbon' && !opts.isWide) {
            var ribParts = entries.slice(0, 2).map(function (sp) { return sp.label; });
            var ribSep = ribParts.join('').length > 6 ? ' ' : ' · ';
            var ribLabel = ribParts.join(ribSep);
            var ribKind = entries[0] ? ('is-' + entries[0].kind) : 'is-res';
            return {
                html: '<div class="bfx-spec-ribbon ' + toneCls + ' ' + ribKind + '" aria-hidden="true"><span>' + escapeHtml(ribLabel) + '</span></div>',
                hasStrip: false,
                prefs: prefs
            };
        }

        var pillsCls = 'bfx-spec-pills ' + toneCls + (opts.isWide ? ' is-wide' : '');
        var pillsHtml = '<div class="' + pillsCls + '" aria-hidden="true">'
            + entries.map(function (sp, idx) {
                var isMarkOnly = useIcons && (sp.label === '4K' || sp.label === '8K' || sp.label === 'HD' || sp.label === 'HDR10' || sp.label === 'HDR10+');
                return '<span class="bfx-spec-pill bfx-spec-item is-' + sp.kind + ' is-rank-' + (idx + 1) + (isMarkOnly ? ' is-mark-only' : '') + '" data-spec-label="' + escapeHtml(sp.label) + '">'
                    + buildCardBadgeInnerHtml(sp, useIcons)
                    + '</span>';
            }).join('')
            + '</div>';
        return { html: pillsHtml, hasStrip: false, prefs: prefs };
    }

    function buildCardFallbackHtml(item, titleOverride, isWide, hasArtwork) {
        var label = titleOverride || (item && item.Name) || 'Untitled';
        if (hasArtwork) {
            return '<div class="streamflix-card-fallback is-img-backed' + (isWide ? ' is-wide' : '') + '" aria-hidden="true">'
                + (!isWide ? ('<span class="bfx-fb-title">' + escapeHtml(label) + '</span>') : '')
                + '</div>';
        }
        var t = String((item && item.Type) || '');
        var glyph = t === 'Book' ? 'book'
            : ((t === 'Series' || t === 'Episode' || t === 'TvChannel' || t === 'Program') ? 'tv'
                : (t === 'AudioBook' ? 'headphones'
                    : ((t === 'MusicAlbum' || t === 'Audio') ? 'music'
                        : (t === 'BoxSet' ? 'sliders' : 'film'))));
        var year = (item && item.ProductionYear) ? String(item.ProductionYear) : '';
        var typeTag = t === 'Movie' ? 'Film'
            : (t === 'Book' ? (year ? '' : 'Book')
                : (t === 'Series' ? 'Series'
                    : (t === 'Episode' ? 'Episode'
                        : (t === 'TvChannel' ? 'Channel'
                            : (t === 'Program' ? 'Live'
                                : (t === 'BoxSet' ? 'Collection'
                                    : (t === 'AudioBook' ? 'Audiobook'
                                        : (t === 'MusicAlbum' || t === 'PhotoAlbum' ? 'Album'
                                            : (t === 'Audio' ? 'Audio'
                                                : (t === 'Photo' ? 'Photo'
                                                    : (t === 'Video' ? 'Video' : '')))))))))));
        var meta = [year, typeTag].filter(Boolean).join(' · ');
        return ''
            + '<div class="streamflix-card-fallback' + (isWide ? ' is-wide' : '') + '" aria-hidden="true">'
            + '  <span class="bfx-fb-icon">' + icon(glyph) + '</span>'
            + (!isWide ? '  <span class="bfx-fb-title">' + escapeHtml(label) + '</span>' : '')
            + (!isWide && meta ? '  <span class="bfx-fb-meta">' + escapeHtml(meta) + '</span>' : '')
            + '</div>';
    }

    function buildPosterCardHtml(item) {
        if (!item || !item.Id) {
            return '';
        }
        return safeRenderBoundary('card:poster', function () {
            var posterUrl = getItemPosterUrl(item, 400);
            var year = item.ProductionYear ? String(item.ProductionYear) : '';
            var isBook = item.Type === 'Book';
            var isPlayed = Boolean(item.UserData && item.UserData.Played);
            var unplayedCount = (!isBook && !isPlayed && item.Type === 'Series' && item.UserData && Number(item.UserData.UnplayedItemCount) > 0)
                ? Math.round(Number(item.UserData.UnplayedItemCount))
                : 0;
            var bookPct = (isBook && !isPlayed && item.UserData && item.UserData.PlayedPercentage)
                ? Math.min(100, Math.max(3, Math.round(item.UserData.PlayedPercentage)))
                : 0;
            var bookInProgress = isBook && !isPlayed && (bookPct > 0 || (item.UserData && Number(item.UserData.PlaybackPositionTicks) > 0));
            var bookBarPct = bookPct > 0 ? bookPct : (bookInProgress ? 14 : 0);
            var bookFmt = isBook ? getBookFormatLabel(item) : '';
            var bookSub = isBook ? getBookSubtitleText(item) : '';
            var genres = Array.isArray(item.Genres) ? item.Genres.slice(0, 2).join(' · ') : '';
            var rating = item.CommunityRating ? Number(item.CommunityRating).toFixed(1) : '';
            var topRank = getTop10Rank(item && item.Id);
            var subLeft = isBook
                ? (bookSub ? [bookSub, year].filter(Boolean).join(' · ') : ([year, bookFmt].filter(Boolean).join(' · ') || 'Book'))
                : year;
            var specBadgeRes = buildCardMediaBadgesResult(item, { isWide: false });
            var badgePrefs = specBadgeRes.prefs;
            var showStatus = badgePrefs.style !== 'off' && badgePrefs.showStatus;
            var topLeftHtml = '';
            if (showStatus) {
                if (topRank) {
                    topLeftHtml = '<span class="streamflix-top10-rank-badge" title="Ranked #' + topRank + ' in Top 10">#' + topRank + '</span>';
                } else if (bookInProgress) {
                    topLeftHtml = '<span class="streamflix-card-flag">' + (bookPct > 0 ? (bookPct + '% Read') : 'Reading') + '</span>';
                } else if (isRecentlyAdded(item)) {
                    topLeftHtml = '<span class="streamflix-card-flag">New</span>';
                }
            }
            var statusCornerHtml = '';
            if (showStatus) {
                if (isPlayed) {
                    statusCornerHtml = '<span class="streamflix-card-watched' + (isBook ? '' : ' is-bottom-corner') + '" title="' + (isBook ? 'Read' : 'Watched') + '">' + icon('check') + '</span>';
                } else if (unplayedCount > 0) {
                    var countLabel = unplayedCount > 99 ? '99+' : String(unplayedCount);
                    statusCornerHtml = '<span class="bfx-card-unwatched" title="' + unplayedCount + ' unwatched">' + escapeHtml(countLabel) + '</span>';
                }
            }

            return ''
                + '<div class="streamflix-poster-card' + (isBook ? ' is-book-card' : '') + (bookBarPct > 0 ? ' has-progress' : '') + '" data-item-id="' + escapeHtml(item.Id) + '" tabindex="0" role="button" aria-label="' + escapeHtml((topRank ? '#' + topRank + ' ' : '') + item.Name) + '">'
                + '  <div class="streamflix-poster-img-wrap' + (specBadgeRes.hasStrip ? ' has-spec-strip' : '') + '">'
                + '    ' + buildCardFallbackHtml(item, null, false, Boolean(posterUrl))
                + (posterUrl ? '    <img class="streamflix-poster-img" loading="lazy" src="' + escapeHtml(posterUrl) + '" alt="" data-bfx-img="fade" />' : '')
                + specBadgeRes.html
                + topLeftHtml
                + (bookFmt ? '<span class="bfx-book-fmt-pill">' + escapeHtml(bookFmt) + '</span>' : '')
                + statusCornerHtml
                + (bookBarPct > 0 ? '<div class="streamflix-progress-track"><div class="streamflix-progress-fill" style="width:' + bookBarPct + '%;"></div></div>' : '')
                + '    <div class="streamflix-card-hover-overlay">'
                + '      <div class="streamflix-card-info">'
                + '        <div class="streamflix-card-title">' + escapeHtml(item.Name) + '</div>'
                + '        <div class="streamflix-card-meta">'
                + (rating ? '<span class="streamflix-card-rating">' + icon('star') + escapeHtml(rating) + '</span>' : '')
                + '<span>' + escapeHtml(buildCardMetaText(item)) + '</span></div>'
                + ((bookSub || genres) ? '<div class="streamflix-card-genres">' + escapeHtml(bookSub || genres) + '</div>' : '')
                + '      </div>'
                + buildCardQuickButtons(item, true)
                + '    </div>'
                + '  </div>'
                + '  <div class="streamflix-poster-footer">'
                + '    <div class="streamflix-poster-name">' + escapeHtml(item.Name) + '</div>'
                + '    <div class="streamflix-poster-sub"><span>' + escapeHtml(subLeft) + '</span>' + (rating ? '<span class="streamflix-card-rating">' + icon('star') + escapeHtml(rating) + '</span>' : '') + '</div>'
                + '  </div>'
                + '</div>';
        }, '');
    }

    function buildWideCardHtml(item, opts) {
        if (!item || !item.Id) {
            return '';
        }
        return safeRenderBoundary('card:wide', function () {
            var backdropUrl = getItemBackdropUrl(item, 640);
            var pct = (item.UserData && item.UserData.PlayedPercentage) ? Math.min(100, Math.max(2, Math.round(item.UserData.PlayedPercentage))) : 0;
            var isPlayed = Boolean(item.UserData && item.UserData.Played);
            var canMarkPlayed = item.Type !== 'TvChannel' && item.Type !== 'Program';
            var hasResumePos = Boolean((opts && typeof opts === 'object' && opts.removable) || pct > 0 || (item.UserData && item.UserData.PlaybackPositionTicks > 0));
            var title = item.SeriesName ? item.SeriesName : item.Name;
            var timeLeft = formatTimeLeft(item);
            var sub = item.SeriesName
                ? ('S' + (item.ParentIndexNumber || 1) + ' E' + (item.IndexNumber || 1) + ' · ' + item.Name)
                : (timeLeft || buildCardMetaText(item));
            var specBadgeRes = buildCardMediaBadgesResult(item, { isWide: true });

            return ''
                + '<div class="streamflix-wide-card' + (pct > 0 ? ' has-progress' : '') + '" data-item-id="' + escapeHtml(item.Id) + '" tabindex="0" role="button" aria-label="' + escapeHtml(title) + '">'
                + '  <div class="streamflix-wide-img-wrap' + (specBadgeRes.hasStrip ? ' has-spec-strip' : '') + '">'
                + '    ' + buildCardFallbackHtml(item, title, true, Boolean(backdropUrl))
                + (backdropUrl ? '    <img class="streamflix-wide-img" loading="lazy" src="' + escapeHtml(backdropUrl) + '" alt="" data-bfx-img="fade" />' : '')
                + '    <div class="streamflix-wide-scrim"></div>'
                + specBadgeRes.html
                + '    <button type="button" class="streamflix-wide-play" data-action="play" title="' + (pct > 0 ? 'Resume' : 'Play') + '" aria-label="Play">' + icon('play') + '</button>'
                + '    <div class="streamflix-wide-actions">'
                + (hasResumePos ? '      <button type="button" class="streamflix-qbtn streamflix-qbtn-remove-resume" data-action="remove-resume" title="Remove from Continue Watching" aria-label="Remove from Continue Watching">' + icon('close') + '</button>' : '')
                + (canMarkPlayed ? '      <button type="button" class="streamflix-qbtn' + (isPlayed ? ' active' : '') + '" data-action="played" title="' + (isPlayed ? 'Mark unwatched' : 'Mark watched') + '" aria-label="' + (isPlayed ? 'Mark unwatched' : 'Mark watched') + '">' + icon('eye') + '</button>' : '')
                + '      <button type="button" class="streamflix-qbtn" data-action="info" title="Details" aria-label="Details">' + icon('info') + '</button>'
                + '    </div>'
                + '    <div class="streamflix-wide-caption">'
                + '      <div class="streamflix-wide-title">' + escapeHtml(title) + '</div>'
                + '      <div class="streamflix-wide-sub">' + escapeHtml(sub) + '</div>'
                + '    </div>'
                + (pct > 0
                    ? '<div class="streamflix-progress-track"><div class="streamflix-progress-fill" style="width:' + pct + '%;"></div></div>'
                    : '')
                + '  </div>'
                + '</div>';
        }, '');
    }

    function buildTop10CardHtml(item, rank) {
        if (!item || !item.Id) {
            return '';
        }
        return safeRenderBoundary('card:top10', function () {
            var posterUrl = getItemPosterUrl(item, 400);
            var specBadgeRes = buildCardMediaBadgesResult(item, { isWide: false });
            var showStatus = specBadgeRes.prefs.style !== 'off' && specBadgeRes.prefs.showStatus;
            return ''
                + '<div class="streamflix-top10-card" data-rank="' + rank + '" data-item-id="' + escapeHtml(item.Id) + '" tabindex="0" role="button" aria-label="' + escapeHtml('#' + rank + ' ' + item.Name) + '">'
                + '  <span class="streamflix-top10-num" aria-hidden="true">' + rank + '</span>'
                + '  <div class="streamflix-top10-poster' + (specBadgeRes.hasStrip ? ' has-spec-strip' : '') + '">'
                + '    ' + buildCardFallbackHtml(item, null, false, Boolean(posterUrl))
                + (posterUrl ? '    <img loading="lazy" src="' + escapeHtml(posterUrl) + '" alt="" data-bfx-img="fade" />' : '')
                + specBadgeRes.html
                + (showStatus ? ('    <span class="streamflix-top10-rank-badge" aria-hidden="true">#' + rank + '</span>') : '')
                + '    <div class="streamflix-card-hover-overlay">'
                + '      <div class="streamflix-card-info"><div class="streamflix-card-title">' + escapeHtml(item.Name) + '</div></div>'
                + buildCardQuickButtons(item, false)
                + '    </div>'
                + '  </div>'
                + '</div>';
        }, '');
    }

    function openManageContinueWatchingModal() {
        var resumeList = (state.hubData && Array.isArray(state.hubData.resumeItems)) ? state.hubData.resumeItems.slice() : [];
        if (!resumeList.length) {
            showToast('Nothing in Continue Watching right now.', 'info');
            return;
        }
        var selectedMap = {};
        var m = openModal('<div id="bfx-cw-manage-root"></div>', { className: 'streamflix-modal-md bfx-cw-manage-modal' });

        function renderModal() {
            var root = m.modal.querySelector('#bfx-cw-manage-root');
            if (!root) { return; }
            var selCount = Object.keys(selectedMap).filter(function (k) { return selectedMap[k]; }).length;
            var rowsHtml = resumeList.map(function (it) {
                var nid = normalizeGuid(it.Id);
                var checked = Boolean(selectedMap[nid]);
                var pct = (it.UserData && it.UserData.PlayedPercentage) ? Math.min(100, Math.max(1, Math.round(it.UserData.PlayedPercentage))) : 0;
                var title = it.SeriesName ? it.SeriesName : (it.Name || 'Title');
                var sub = it.SeriesName
                    ? ('S' + (it.ParentIndexNumber || 1) + ' E' + (it.IndexNumber || 1) + ' · ' + (it.Name || '') + (pct ? ' (' + pct + '%)' : ''))
                    : ((it.ProductionYear ? it.ProductionYear + ' · ' : '') + (pct ? pct + '% watched' : 'Started'));
                var cwThumbUrl = getItemBackdropUrl(it, 320);
                return ''
                    + '<label class="bfx-cw-row' + (checked ? ' is-checked' : '') + '">'
                    + '  <input type="checkbox" data-cw-id="' + escapeHtml(nid) + '"' + (checked ? ' checked' : '') + ' />'
                    + (cwThumbUrl
                        ? '  <img class="bfx-cw-thumb" src="' + escapeHtml(cwThumbUrl) + '" alt="" data-bfx-img="fade" />'
                        : '  <span class="bfx-cw-thumb bfx-cw-thumb-fallback" aria-hidden="true">' + icon('film') + '</span>')
                    + '  <span class="bfx-cw-meta">'
                    + '    <span class="bfx-cw-title">' + escapeHtml(title) + '</span>'
                    + '    <span class="bfx-cw-sub">' + escapeHtml(sub) + '</span>'
                    + '  </span>'
                    + '</label>';
            }).join('');

            root.innerHTML = ''
                + '<div class="bfx-modal-top">'
                + '  <div class="bfx-modal-top-title">'
                + '    <span class="bfx-modal-kicker">CLEAN UP</span>'
                + '    <h2>Manage Continue Watching</h2>'
                + '    <p class="streamflix-modal-text">Select titles to clear from your Continue Watching row.</p>'
                + '  </div>'
                + '  <button type="button" class="streamflix-detail-close bfx-modal-close-inline" data-cw-close="1" aria-label="Close">' + icon('close') + '</button>'
                + '</div>'
                + '<div class="bfx-cw-toolbar">'
                + '  <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-cw-sel-barely">Select &lt; 10% Watched</button>'
                + '  <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-cw-sel-all">' + (selCount === resumeList.length ? 'Clear Selection' : 'Select All') + '</button>'
                + '</div>'
                + '<div class="bfx-cw-manage-list">' + rowsHtml + '</div>'
                + '<div class="streamflix-modal-actions">'
                + '  <button type="button" class="streamflix-ghost-btn" data-cw-close="1">Cancel</button>'
                + '  <button type="button" class="streamflix-btn-primary" id="bfx-cw-remove-btn"' + (selCount === 0 ? ' disabled' : '') + '>Remove Selected' + (selCount > 0 ? ' (' + selCount + ')' : '') + '</button>'
                + '</div>';

            hydrateCompleteImages(root);
            Array.prototype.forEach.call(root.querySelectorAll('[data-cw-close]'), function (btn) {
                btn.addEventListener('click', function () { m.close(false); });
            });
            Array.prototype.forEach.call(root.querySelectorAll('input[data-cw-id]'), function (cb) {
                cb.addEventListener('change', function () {
                    selectedMap[cb.getAttribute('data-cw-id')] = Boolean(cb.checked);
                    renderModal();
                });
            });
            var barelyBtn = root.querySelector('#bfx-cw-sel-barely');
            if (barelyBtn) {
                barelyBtn.addEventListener('click', function () {
                    var matchedAny = false;
                    resumeList.forEach(function (it) {
                        var pct = (it.UserData && Number(it.UserData.PlayedPercentage)) || 0;
                        if (pct < 10) {
                            selectedMap[normalizeGuid(it.Id)] = true;
                            matchedAny = true;
                        }
                    });
                    if (!matchedAny) {
                        showToast('No items are under 10% watched.', 'info');
                    }
                    renderModal();
                });
            }
            var selAllBtn = root.querySelector('#bfx-cw-sel-all');
            if (selAllBtn) {
                selAllBtn.addEventListener('click', function () {
                    var allSelected = selCount === resumeList.length;
                    resumeList.forEach(function (it) {
                        selectedMap[normalizeGuid(it.Id)] = !allSelected;
                    });
                    renderModal();
                });
            }
            var remBtn = root.querySelector('#bfx-cw-remove-btn');
            if (remBtn) {
                remBtn.addEventListener('click', function () {
                    var toRemove = resumeList.filter(function (it) { return Boolean(selectedMap[normalizeGuid(it.Id)]); });
                    if (!toRemove.length) { return; }
                    var removeIds = {};
                    toRemove.forEach(function (it) {
                        removeIds[normalizeGuid(it.Id)] = true;
                        var wasPlayed = Boolean(it.UserData && it.UserData.Played);
                        if (it.UserData) {
                            it.UserData.PlaybackPositionTicks = 0;
                            it.UserData.PlayedPercentage = 0;
                        }
                        syncServerPlaybackPosition(it.Id, 0, !wasPlayed);
                    });
                    if (state.hubData && Array.isArray(state.hubData.resumeItems)) {
                        state.hubData.resumeItems = state.hubData.resumeItems.filter(function (x) {
                            return x && !removeIds[normalizeGuid(x.Id)];
                        });
                    }
                    m.close(true);
                    renderCinemaHubContents();
                    showToast('Removed ' + toRemove.length + ' ' + (toRemove.length === 1 ? 'title' : 'titles') + ' from Continue Watching.', 'success');
                });
            }
        }

        renderModal();
    }

    function buildRowHtml(rowId, title, cardsHtml, opts) {
        if (!cardsHtml) {
            return '';
        }
        opts = opts || {};
        var safeRowCls = sanitizeClassNames(opts.className);
        return ''
            + '<section class="streamflix-row' + (safeRowCls ? ' ' + safeRowCls : '') + '" data-row-id="' + escapeHtml(rowId) + '">'
            + '  <div class="streamflix-row-header">'
            + '    <h2 class="streamflix-row-title">' + title + '</h2>'
            + (opts.actionHtml || (opts.link ? '<button type="button" class="streamflix-row-link" data-cat-link="' + escapeHtml(opts.link) + '">' + escapeHtml(sfT('explore_all')) + icon('chevronRight') + '</button>' : ''))
            + '  </div>'
            + '  <div class="streamflix-carousel-wrap at-start">'
            + '    <button type="button" class="streamflix-paddle left" data-scroll-dir="-1" aria-label="Scroll left">' + icon('chevronLeft') + '</button>'
            + '    <div class="streamflix-carousel-track">' + cardsHtml + '</div>'
            + '    <button type="button" class="streamflix-paddle right" data-scroll-dir="1" aria-label="Scroll right">' + icon('chevronRight') + '</button>'
            + '  </div>'
            + '</section>';
    }

    function buildGridSectionHtml(sectionId, title, itemsList, opts) {
        if (!Array.isArray(itemsList) || itemsList.length === 0) {
            return '';
        }
        opts = opts || {};
        var cardsHtml = itemsList.map(buildPosterCardHtml).join('');
        return ''
            + '<section class="streamflix-row streamflix-row-grid" data-row-id="' + escapeHtml(sectionId) + '">'
            + '  <div class="streamflix-row-header">'
            + '    <h2 class="streamflix-row-title">' + title + '</h2>'
            + (opts.actionHtml || '')
            + '  </div>'
            + '  <div class="streamflix-grid">' + cardsHtml + '</div>'
            + (opts.footerHtml || '')
            + '</section>';
    }

    function buildEmptyStateHtml(iconName, title, text) {
        return ''
            + '<div class="streamflix-empty-state">'
            + '  <div class="streamflix-empty-icon">' + icon(iconName) + '</div>'
            + '  <div class="streamflix-empty-title">' + escapeHtml(title) + '</div>'
            + (text ? '<div class="streamflix-empty-text">' + escapeHtml(text) + '</div>' : '')
            + '</div>';
    }

    function rowTitle(text, count) {
        return escapeHtml(text) + (count ? '<span class="streamflix-row-count">' + count + '</span>' : '');
    }
