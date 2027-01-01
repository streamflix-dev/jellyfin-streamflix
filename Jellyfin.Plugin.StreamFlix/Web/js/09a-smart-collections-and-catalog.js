/* StreamFlix Client (09/14) — Smart Collections & Curated Genre Rows */
    /* ----------------------------------------------------------------------
       v7.3 — Smart collections: rows built automatically from your library
       ---------------------------------------------------------------------- */
    var SMART_MIN_ITEMS = 6;
    var FAMILY_RATINGS = { 'G': 1, 'PG': 1, 'TV-G': 1, 'TV-Y': 1, 'TV-Y7': 1, 'TV-Y7-FV': 1, 'TV-PG': 1, 'U': 1, 'PG-8': 1, 'ALL': 1 };

    function smartByRating(a, b) {
        return (Number(b.CommunityRating) || 0) - (Number(a.CommunityRating) || 0);
    }

    function buildSmartCollections(d) {
        d = d || state.hubData || {};
        var movies = (d.allMovies || []).filter(function (it) { return it && it.Id; });
        var series = (d.allSeries || []).filter(function (it) { return it && it.Id; });
        var sig = movies.length + ':' + series.length + ':' + (movies[0] ? movies[0].Id : '') + ':' + (series[0] ? series[0].Id : '') + ':' + getEffectiveUiLanguage();
        if (state.smartCache && state.smartCache.sig === sig && state.smartCache.movies === d.allMovies) {
            return state.smartCache.rows;
        }
        var rows = [];
        var add = function (id, title, items, scope) {
            if (items.length >= SMART_MIN_ITEMS) {
                rows.push({ id: id, title: title, items: items.slice(0, 24), scope: scope });
            }
        };
        var rated = function (it, min) { return Number(it.CommunityRating) >= min; };
        var played = function (it) { return Boolean(it.UserData && it.UserData.Played); };
        var now = Date.now();
        var oldEnough = function (it) {
            var t = it.DateCreated ? Date.parse(it.DateCreated) : NaN;
            return isNaN(t) || now - t > 60 * 24 * 3600 * 1000;
        };

        var acclaimedMovies = movies.filter(function (it) { return rated(it, 7.5); }).sort(smartByRating);
        var acclaimedShows = series.filter(function (it) { return rated(it, 7.5); }).sort(smartByRating);
        add('smart-acclaimed', sfT('row_acclaimed'), movies.concat(series).filter(function (it) { return rated(it, 7.5); }).sort(smartByRating), 'home');
        add('smart-acclaimed-movies', 'Critically Acclaimed Movies', acclaimedMovies, 'movies');
        add('smart-acclaimed-shows', 'Critically Acclaimed Shows', acclaimedShows, 'series');
        add('smart-gems', sfT('row_gems'), movies.concat(series).filter(function (it) {
            return !played(it) && rated(it, 7) && oldEnough(it);
        }).sort(smartByRating), 'home');
        add('smart-short', 'Under 90 Minutes', movies.filter(function (it) {
            var ticks = Number(it.RunTimeTicks) || 0;
            return ticks > 0 && ticks <= 95 * 60 * 10000000;
        }).sort(smartByRating), 'movies');

        var thisDecade = Math.floor(new Date().getFullYear() / 10) * 10;
        var decades = {};
        movies.forEach(function (it) {
            var y = Number(it.ProductionYear) || 0;
            if (!y) {
                return;
            }
            var dec = y < 1970 ? 1900 : Math.floor(y / 10) * 10;
            if (dec >= thisDecade) {
                return;
            }
            (decades[dec] = decades[dec] || []).push(it);
        });
        Object.keys(decades).map(Number).filter(function (dec) {
            return decades[dec].length >= SMART_MIN_ITEMS;
        }).sort(function (a, b) {
            return decades[b].length - decades[a].length;
        }).slice(0, 2).sort(function (a, b) { return a - b; }).forEach(function (dec) {
            var label = dec === 1900 ? 'Classics' : (dec < 2000 ? '\u2019' + String(dec).slice(2) + 's Favourites' : dec + 's Favourites');
            add('smart-decade-' + dec, label, decades[dec].slice().sort(smartByRating), 'movies');
        });

        add('smart-family', 'Family Night', movies.concat(series).filter(function (it) {
            var rTokens = parseOfficialRatingTokens(it.OfficialRating);
            if (!rTokens.length) {
                return false;
            }
            for (var ri = 0; ri < rTokens.length; ri++) {
                if (FAMILY_RATINGS[rTokens[ri].toUpperCase()] !== 1) {
                    return false;
                }
            }
            return true;
        }).sort(smartByRating), 'movies');

        var binge = series.filter(function (it) {
            return String(it.Status || '') === 'Ended' && (Number(it.ChildCount) || 0) >= 2;
        });
        if (binge.length < SMART_MIN_ITEMS) {
            binge = series.filter(function (it) { return (Number(it.ChildCount) || 0) >= 3; });
        }
        add('smart-binge', 'Binge-Worthy Series', binge.sort(smartByRating), 'series');

        state.smartCache = { sig: sig, movies: d.allMovies, rows: rows };
        return rows;
    }

    function smartRowsHtml(ids) {
        var rows = buildSmartCollections();
        return rows.filter(function (r) {
            return ids === '*' || ids.indexOf(r.id) !== -1 || (ids.indexOf('smart-decade') !== -1 && r.id.indexOf('smart-decade-') === 0);
        }).map(function (r) {
            return buildRowHtml(r.id, rowTitle(r.title), r.items.map(buildPosterCardHtml).join(''), { className: 'streamflix-row-smart' });
        }).join('');
    }

    function buildGenreCollectionRowsHtml(itemsPool) {
        if (!Array.isArray(itemsPool) || itemsPool.length === 0) {
            return '';
        }
        var genreBuckets = {};
        var genreOrder = [];
        itemsPool.forEach(function (it) {
            if (!it || !Array.isArray(it.Genres)) {
                return;
            }
            it.Genres.forEach(function (g) {
                var gClean = String(g || '').trim();
                if (!gClean) {
                    return;
                }
                if (!genreBuckets[gClean]) {
                    genreBuckets[gClean] = [];
                    genreOrder.push(gClean);
                }
                if (genreBuckets[gClean].length < 20) {
                    genreBuckets[gClean].push(it);
                }
            });
        });
        genreOrder.sort(function (a, b) {
            return genreBuckets[b].length - genreBuckets[a].length;
        });
        return genreOrder.slice(0, 6).map(function (gName, idx) {
            if (genreBuckets[gName].length < 2 && genreOrder.length > 3) {
                return '';
            }
            return buildRowHtml('genre-' + idx, rowTitle(gName), genreBuckets[gName].map(buildPosterCardHtml).join(''));
        }).join('');
    }

    function updatePaddleState(wrap) {
        var track = wrap && wrap.querySelector('.streamflix-carousel-track');
        if (!track) {
            return;
        }
        var max = track.scrollWidth - track.clientWidth;
        wrap.classList.toggle('at-start', track.scrollLeft <= 4);
        wrap.classList.toggle('at-end', track.scrollLeft >= max - 4);
        wrap.classList.toggle('no-scroll', max <= 4);
    }

    function collectLibraryViewCachedItems() {
        var out = [];
        var map = state.libraryViewData || {};
        Object.keys(map).forEach(function (k) {
            var entry = map[k];
            if (entry && Array.isArray(entry.items)) {
                out = out.concat(entry.items);
            }
        });
        return out;
    }

    function collectLibraryLatestItems(d) {
        var out = [];
        var list = (d && Array.isArray(d.libraryLatest)) ? d.libraryLatest : [];
        list.forEach(function (entry) {
            if (entry && Array.isArray(entry.items)) {
                entry.items.forEach(function (it) {
                    if (it && it.Id) {
                        out.push(it);
                    }
                });
            }
        });
        return out;
    }

    function bindInteractiveCardsInContainer(containerEl, extraItemsList, onAfterPlay) {
        if (!containerEl) {
            return;
        }
        var d = state.hubData || {};
        var itemMap = {};
        var liveChannelPrograms = [];
        if (state.liveTvData && Array.isArray(state.liveTvData.channels)) {
            state.liveTvData.channels.forEach(function (ch) {
                if (ch && ch.CurrentProgram && ch.CurrentProgram.Id) {
                    liveChannelPrograms.push(ch.CurrentProgram);
                }
            });
        }
        [
            d.heroItems, d.resumeItems, d.resumeAudioItems || [], d.resumeBookItems || [], d.nextUpItems, d.top10Items,
            d.favoriteItems, d.recentMovies, d.recentSeries, d.recentBooks || [], collectLibraryLatestItems(d),
            d.allMovies, d.allSeries, d.allBooks || [], d.collectionsItems,
            state.searchResults || [], (state.browseFilter && state.browseFilter.items) || [],
            (state.libraryBrowser && state.libraryBrowser.items) || [], collectLibraryViewCachedItems(),
            (state.liveTvData && state.liveTvData.channels) || [],
            (state.liveTvData && state.liveTvData.onNow) || [],
            (state.liveTvData && state.liveTvData.recordings) || [],
            liveChannelPrograms,
            (state.liveTvEpg && state.liveTvEpg.programs) || [],
            (state.hotTabExtra && state.hotTabExtra.upcomingEpisodes) || [],
            personalRowItems(), extraItemsList || []
        ].forEach(function (arr) {
            (arr || []).forEach(function (it) {
                if (it && it.Id) {
                    // The same title can sit in several rows; keep the copy that knows how far in you are
                    var normKey = normalizeGuid(it.Id);
                    var prev = itemMap[it.Id] || (normKey ? itemMap[normKey] : null);
                    var prevPct = prev && prev.UserData && prev.UserData.PlayedPercentage;
                    if (!prevPct || (it.UserData && it.UserData.PlayedPercentage)) {
                        itemMap[it.Id] = it;
                        if (normKey) {
                            itemMap[normKey] = it;
                        }
                    }
                }
            });
        });

        Array.prototype.forEach.call(containerEl.querySelectorAll('.streamflix-paddle'), function (paddle) {
            paddle.addEventListener('mouseenter', function () {
                if (typeof suppressHoverPreview === 'function') {
                    suppressHoverPreview(220);
                }
            });
            paddle.addEventListener('pointerdown', function (ev) {
                ev.stopPropagation();
                if (typeof suppressHoverPreview === 'function') {
                    suppressHoverPreview(600);
                }
            });
            paddle.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                if (typeof suppressHoverPreview === 'function') {
                    suppressHoverPreview(650);
                }
                var dir = parseInt(paddle.getAttribute('data-scroll-dir'), 10) || 1;
                var track = paddle.parentNode && paddle.parentNode.querySelector('.streamflix-carousel-track');
                if (track) {
                    track.scrollBy({ left: dir * Math.round(track.clientWidth * 0.86), behavior: 'smooth' });
                }
            });
        });

        Array.prototype.forEach.call(containerEl.querySelectorAll('.streamflix-carousel-wrap'), function (wrap) {
            var track = wrap.querySelector('.streamflix-carousel-track');
            if (!track) {
                return;
            }
            var pending = false;
            track.addEventListener('scroll', function () {
                if (track.scrollTop !== 0) {
                    track.scrollTop = 0;
                }
                if (pending) {
                    return;
                }
                pending = true;
                (window.requestAnimationFrame || setTimeout)(function () {
                    pending = false;
                    updatePaddleState(wrap);
                });
            }, { passive: true });
            updatePaddleState(wrap);
        });

        Array.prototype.forEach.call(containerEl.querySelectorAll('[data-item-id]'), function (card) {
            var itemId = card.getAttribute('data-item-id');
            var normCardId = normalizeGuid(itemId);
            var item = itemMap[itemId] || (normCardId ? itemMap[normCardId] : null) || findCachedItemById(itemId) || { Id: itemId };
            card.__bfxItem = item;
            var isAudioMiniPlayerItem = Boolean(
                item && (item.Type === 'Audio' || item.Type === 'AudioBook' || item.Type === 'MusicAlbum')
            );
            var isNativeReaderItem = Boolean(
                item && item.Type === 'Book'
            );
            var openNativeItemRoute = function () {
                var srv = item.ServerId || (state.config && state.config.serverId) || '';
                window.location.hash = '#/details?id=' + encodeURIComponent(item.Id) + (srv ? ('&serverId=' + encodeURIComponent(srv)) : '');
            };
            var playAudioCardItem = function () {
                // While casting, playItemImmediately sends audio to the active remote target instead of the local mini-player
                var rc = typeof getActiveRemoteCastState === 'function' ? getActiveRemoteCastState() : null;
                if (rc && rc.connected && typeof playItemImmediately === 'function') {
                    playItemImmediately(item);
                } else if (typeof playStreamFlixAudioItem === 'function') {
                    playStreamFlixAudioItem(item);
                }
            };
            var openCardDetail = function () {
                if (item && item.Type === 'Playlist' && item.Id && typeof openPlaylistDetailModal === 'function') {
                    openPlaylistDetailModal(item);
                    return;
                }
                if (item && item.Type === 'Photo' && item.Id && typeof openPhotoLightbox === 'function') {
                    openPhotoLightbox([item], 0);
                    return;
                }
                if (item && item.Type === 'MusicAlbum' && item.Id && typeof openMusicAlbumDetailModal === 'function') {
                    var rcAl = typeof getActiveRemoteCastState === 'function' ? getActiveRemoteCastState() : null;
                    if (rcAl && rcAl.connected) {
                        playAudioCardItem();
                    } else {
                        openMusicAlbumDetailModal(item);
                    }
                    return;
                }
                if (isAudioMiniPlayerItem && item.Id) {
                    playAudioCardItem();
                    return;
                }
                if (!item.Name && item.Id && typeof openHeroDetailModalById === 'function') {
                    openHeroDetailModalById(item.Id);
                } else {
                    openHeroDetailModal(item);
                }
            };

            card.addEventListener('click', function (ev) {
                var actionBtn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
                if (actionBtn) {
                    ev.stopPropagation();
                    var act = actionBtn.getAttribute('data-action');
                    if (act === 'play') {
                        if (isAudioMiniPlayerItem && item.Id) {
                            playAudioCardItem();
                            return;
                        }
                        if (isNativeReaderItem && item.Id) {
                            if (typeof openBookReaderItem === 'function') {
                                openBookReaderItem(item, item.Id);
                            } else {
                                openNativeItemRoute();
                            }
                            return;
                        }
                        if (typeof onAfterPlay === 'function') {
                            onAfterPlay();
                        }
                        navigateOrPlayItem(item);
                    } else if (act === 'fav') {
                        toggleFavoriteItem(item, actionBtn);
                    } else if (act === 'played') {
                        togglePlayedItem(item, actionBtn);
                    } else if (act === 'remove-resume') {
                        removeFromContinueWatching(item);
                    } else if (act === 'info') {
                        openCardDetail();
                    }
                    return;
                }
                openCardDetail();
            });
            card.addEventListener('keydown', function (ev) {
                if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === card) {
                    ev.preventDefault();
                    openCardDetail();
                }
            });
        });
        hydrateCompleteImages(containerEl);
    }

    function getActiveHeroItems() {
        if (state.searchQuery || state.browseFilter || (state.libraryBrowser && state.libraryBrowser.active)) {
            return [];
        }
        var d = state.hubData;
        var limit = getHeroSlideLimit();
        var cat = state.activeCategory || 'all';
        if (cat.indexOf('lib:') === 0) {
            var libId = cat.slice(4);
            var libEntry = state.libraryViewData && state.libraryViewData[normalizeGuid(libId)];
            if (libEntry && libEntry.collectionType === 'books') {
                return [];
            }
            if (libEntry && Array.isArray(libEntry.heroItems) && libEntry.heroItems.length > 0) {
                return libEntry.heroItems.slice(0, limit);
            }
            return [];
        }
        if (cat === 'movies') {
            return (d.recentMovies && d.recentMovies.length) ? d.recentMovies.slice(0, limit) : (d.heroItems || []).slice(0, limit);
        }
        if (cat === 'series') {
            return (d.recentSeries && d.recentSeries.length) ? d.recentSeries.slice(0, limit) : (d.heroItems || []).slice(0, limit);
        }
        if (cat === 'books' || cat === 'collections' || cat === 'mylist' || cat === 'top10' || cat === 'hot' || cat === 'livetv' || cat === 'discover' || cat === 'music' || cat === 'photos' || cat === 'playlists') {
            return [];
        }
        if (d.heroItems && d.heroItems.length) {
            return d.heroItems.slice(0, limit);
        }
        return (d.recentMovies || []).concat(d.recentSeries || []).slice(0, limit);
    }

    function pickSurpriseTitle() {
        var d = state.hubData || {};
        var cat = state.activeCategory || 'all';
        var isKids = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var basePool = [];
        if (cat.indexOf('lib:') === 0) {
            var libEntry = state.libraryViewData && state.libraryViewData[normalizeGuid(cat.slice(4))];
            if (libEntry && Array.isArray(libEntry.items) && libEntry.items.length >= 2) {
                basePool = dedupeMediaItems(libEntry.items);
            }
        }
        if (!basePool.length && cat === 'movies' && Array.isArray(d.allMovies) && d.allMovies.length >= 2) {
            basePool = dedupeMediaItems(d.allMovies);
        } else if (!basePool.length && cat === 'series' && Array.isArray(d.allSeries) && d.allSeries.length >= 2) {
            basePool = dedupeMediaItems(d.allSeries);
        } else if (!basePool.length && cat === 'books' && !isKids && Array.isArray(d.allBooks) && d.allBooks.length >= 2) {
            basePool = dedupeMediaItems(d.allBooks);
        } else if (!basePool.length) {
            basePool = dedupeMediaItems([].concat(d.allMovies || [], d.allSeries || [], !isKids ? (d.allBooks || []) : []));
        }
        if (!basePool.length) {
            return null;
        }
        var unwatched = basePool.filter(function (it) {
            return !(it.UserData && it.UserData.Played);
        });
        var candidatePool = unwatched.length >= 2 ? unwatched : basePool;
        if (candidatePool.length > 1 && state.lastSurpriseId) {
            var lastNorm = normalizeGuid(state.lastSurpriseId);
            var filtered = candidatePool.filter(function (it) {
                return normalizeGuid(it.Id) !== lastNorm;
            });
            if (filtered.length > 0) {
                candidatePool = filtered;
            }
        }
        var picked = candidatePool[Math.floor(Math.random() * candidatePool.length)];
        if (picked && picked.Id) {
            state.lastSurpriseId = picked.Id;
        }
        return picked || null;
    }

    function triggerSurpriseMe() {
        var chosen = pickSurpriseTitle();
        if (!chosen) {
            showToast('Add a few movies or shows to use Surprise Me.', 'info');
            return;
        }
        openHeroDetailModal(chosen, { fromSurprise: true });
    }

    function applyBrowseFilter(filterSpec) {
        if (!filterSpec || !filterSpec.name) {
            return;
        }
        cancelPendingSearch();
        var reqId = (state.browseFilterSeq = (state.browseFilterSeq || 0) + 1);
        state.searchQuery = '';
        state.searchResults = null;
        state.seerrSearchResults = null;
        state.browseFilter = {
            kind: filterSpec.kind || 'genre',
            role: filterSpec.role || '',
            name: String(filterSpec.name).trim(),
            id: filterSpec.id ? String(filterSpec.id).trim() : '',
            loading: true,
            items: []
        };

        if (!isOnHomeRoute()) {
            window.location.hash = '#/home';
        }
        ensureCinemaHubMounted();
        renderCinemaHubContents();
        try {
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        } catch (e) {
            window.scrollTo(0, 0);
        }

        var d = state.hubData || {};
        var allowBooks = !isKidsProfileActive();
        var fullLocalPool = dedupeMediaItems([].concat(d.allMovies || [], d.allSeries || [], (allowBooks && d.allBooks) || []));
        var auth = getJellyfinAuthContext();
        var uid = auth && auth.userId ? encodeURIComponent(auth.userId) : '';
        var targetLower = state.browseFilter.name.toLowerCase();
        var browseQuery = function (filterParam) {
            return 'Recursive=true&IncludeItemTypes=Movie,Series' + (allowBooks ? ',Book' : '') + '&' + filterParam +
                '&SortBy=CommunityRating,DateCreated&SortOrder=Descending&Limit=100&Fields=Overview,Genres,PrimaryImageAspectRatio,DateCreated,OfficialRating,Container,MediaStreams';
        };

        var finish = function (serverItems, localFallback) {
            if (state.browseFilterSeq !== reqId || !state.browseFilter) {
                return;
            }
            state.browseFilter.items = filterItemsForKidsMode(dedupeMediaItems([].concat(serverItems || [], localFallback || [])));
            state.browseFilter.loading = false;
            renderCinemaHubContents();
        };

        if (state.browseFilter.kind === 'genre') {
            var localGenreHits = fullLocalPool.filter(function (it) {
                return Array.isArray(it.Genres) && it.Genres.some(function (g) {
                    return String(g || '').toLowerCase() === targetLower;
                });
            });
            if (!uid) {
                finish([], localGenreHits);
                return;
            }
            fetchUserItems(uid, browseQuery('Genres=' + encodeURIComponent(state.browseFilter.name)))
                .then(function (res) {
                    finish((res && res.Items) || [], localGenreHits);
                })
                .catch(function () {
                    finish([], localGenreHits);
                });
            return;
        }

        // Person filter (Director / Cast / Author)
        if (!uid) {
            finish([], []);
            return;
        }
        if (typeof loadRichPersonFilmographyExtras === 'function') {
            loadRichPersonFilmographyExtras(state.browseFilter, reqId);
        }
        var personNameEnc = encodeURIComponent(state.browseFilter.name);
        var personByIdPromise = state.browseFilter.id
            ? fetchUserItems(uid, browseQuery('PersonIds=' + encodeURIComponent(state.browseFilter.id)))
            : Promise.resolve({ Items: [] });

        personByIdPromise.then(function (resById) {
            var byIdItems = (resById && resById.Items) || [];
            if (byIdItems.length > 0) {
                finish(byIdItems, []);
                return null;
            }
            return fetchUserItems(uid, browseQuery('Person=' + personNameEnc))
                .then(function (resByName) {
                    finish((resByName && resByName.Items) || [], []);
                });
        }).catch(function () {
            finish([], []);
        });
    }

    /* ----------------------------------------------------------------------
       Top Navigation Customization, User Library Views & Full Library Browser
       ---------------------------------------------------------------------- */
    var LIBRARY_BROWSER_PAGE_SIZE = 60;
    var LIBRARY_BROWSER_SORTS = [
        { key: 'date_desc', label: 'Date Added (Newest)', sortBy: 'DateCreated,SortName', sortOrder: 'Descending' },
        { key: 'date_asc', label: 'Date Added (Oldest)', sortBy: 'DateCreated,SortName', sortOrder: 'Ascending' },
        { key: 'alpha_asc', label: 'Alphabetical (A–Z)', sortBy: 'SortName', sortOrder: 'Ascending' },
        { key: 'alpha_desc', label: 'Alphabetical (Z–A)', sortBy: 'SortName', sortOrder: 'Descending' },
        { key: 'year_desc', label: 'Release Year (Newest)', sortBy: 'ProductionYear,PremiereDate,SortName', sortOrder: 'Descending' },
        { key: 'year_asc', label: 'Release Year (Oldest)', sortBy: 'ProductionYear,PremiereDate,SortName', sortOrder: 'Ascending' },
        { key: 'rating_desc', label: 'Community Rating', sortBy: 'CommunityRating,SortName', sortOrder: 'Descending' },
        { key: 'critic_desc', label: 'Critic Rating', sortBy: 'CriticRating,CommunityRating,SortName', sortOrder: 'Descending' },
        { key: 'runtime_desc', label: 'Runtime (Longest)', sortBy: 'RunTimeTicks,SortName', sortOrder: 'Descending' },
        { key: 'runtime_asc', label: 'Runtime (Shortest)', sortBy: 'RunTimeTicks,SortName', sortOrder: 'Ascending' },
        { key: 'random', label: 'Random Shuffle', sortBy: 'Random', sortOrder: 'Descending' }
    ];

    function getCurrentServerNavSig() {
        var cfg = state.config || {};
        var showLibs = cfg.showLibrariesInNav !== false;
        var liveTvOn = Boolean(cfg.enableLiveTv);
        var hid = Array.isArray(cfg.navHiddenBuiltIns) ? cfg.navHiddenBuiltIns.map(function (x) { return String(x || '').trim().toLowerCase(); }).filter(Boolean).join(',') : '';
        var libs = Array.isArray(cfg.navLibraryIds) ? cfg.navLibraryIds.map(function (x) { return normalizeGuid(x) || String(x || '').trim(); }).filter(Boolean).join(',') : '';
        var ord = Array.isArray(cfg.navOrder) ? cfg.navOrder.map(function (x) { return String(x || '').trim().toLowerCase(); }).filter(Boolean).join(',') : '';
        return String(showLibs) + '|' + String(liveTvOn) + '|' + hid + '|' + libs + '|' + ord;
    }

    var migratedServerUiPrefsMap = {};

    function findServerProfileConfigRecord(pid) {
        if (!pid) {
            return null;
        }
        var list = (state.config && Array.isArray(state.config.profiles)) ? state.config.profiles : [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id === pid) {
                return list[i];
            }
        }
        return null;
    }

    function syncProfileUiPreferencesToServer(payload) {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid || isGuestPassSession()) {
            return Promise.resolve(null);
        }
        var rec = findServerProfileConfigRecord(pid);
        if (rec && payload) {
            if (payload.resetToDefault) {
                rec.uiPrefsCustomized = false;
                rec.visualPresetOverride = '';
                rec.cardDensityOverride = '';
                rec.uiScaleOverride = '';
                rec.uiLanguageOverride = '';
                rec.cardBadgeStyleOverride = '';
                rec.customHomeRowOrder = [];
                rec.customHomeHiddenRows = [];
                rec.customNavHiddenBuiltIns = [];
                rec.customNavLibraryIds = [];
                rec.customNavOrder = [];
                rec.customNavLibrariesConfigured = false;
            } else {
                rec.uiPrefsCustomized = true;
                if (payload.visualPreset !== undefined) { rec.visualPresetOverride = payload.visualPreset || ''; }
                if (payload.cardDensity !== undefined) { rec.cardDensityOverride = payload.cardDensity || ''; }
                if (payload.uiScale !== undefined) { rec.uiScaleOverride = payload.uiScale || ''; }
                if (payload.uiLanguage !== undefined) { rec.uiLanguageOverride = payload.uiLanguage || ''; }
                if (payload.cardBadgeStyle !== undefined) { rec.cardBadgeStyleOverride = payload.cardBadgeStyle || ''; }
                if (Array.isArray(payload.homeRowOrder)) { rec.customHomeRowOrder = payload.homeRowOrder.slice(); }
                if (Array.isArray(payload.homeHiddenRows)) { rec.customHomeHiddenRows = payload.homeHiddenRows.slice(); }
                if (Array.isArray(payload.navHiddenBuiltIns)) { rec.customNavHiddenBuiltIns = payload.navHiddenBuiltIns.slice(); }
                if (Array.isArray(payload.navOrder)) { rec.customNavOrder = payload.navOrder.slice(); }
                if (Array.isArray(payload.navLibraryIds)) {
                    rec.customNavLibraryIds = payload.navLibraryIds.slice();
                    rec.customNavLibrariesConfigured = true;
                }
            }
        }
        return apiFetch('/StreamFlix/Profiles/' + encodeURIComponent(pid) + '/UiPreferences', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload || {})
        }).then(function (res) {
            if (res && res.profile && typeof mergeProfileSnapshotIntoState === 'function') {
                mergeProfileSnapshotIntoState(res.profile);
            }
            if (typeof broadcastAuthBusMessage === 'function') {
                broadcastAuthBusMessage('config_updated');
            }
            return res;
        }).catch(function () {
            return null;
        });
    }

    function maybeMigrateLocalUiPrefsOnce(pid) {
        if (!pid || migratedServerUiPrefsMap[pid] || isGuestPassSession()) {
            return;
        }
        var rec = findServerProfileConfigRecord(pid);
        if (!rec || rec.uiPrefsCustomized) {
            return;
        }
        var localNav = loadJson(NAV_PROFILE_PREF_PREFIX + pid, null);
        var localRow = loadJson(HOME_ROW_PREF_PREFIX + pid, null);
        var localVis = loadJson(VISUAL_PREF_PREFIX + pid, null);
        if (!(localNav && localNav.customized) && !(localRow && localRow.customized) && !(localVis && localVis.customized)) {
            return;
        }
        migratedServerUiPrefsMap[pid] = true;
        syncProfileUiPreferencesToServer({
            visualPreset: (localVis && localVis.customized && localVis.preset) ? localVis.preset : '',
            cardDensity: (localVis && localVis.customized && localVis.density) ? localVis.density : '',
            uiScale: (localVis && localVis.customized && localVis.uiScale) ? localVis.uiScale : '',
            uiLanguage: (localVis && localVis.customized && localVis.uiLanguage) ? localVis.uiLanguage : '',
            cardBadgeStyle: (localVis && localVis.customized && localVis.cardBadgeStyle) ? localVis.cardBadgeStyle : '',
            homeRowOrder: (localRow && localRow.customized && Array.isArray(localRow.order)) ? localRow.order : [],
            homeHiddenRows: (localRow && localRow.customized && Array.isArray(localRow.hiddenRows)) ? localRow.hiddenRows : [],
            navHiddenBuiltIns: (localNav && localNav.customized && Array.isArray(localNav.hiddenBuiltIns)) ? localNav.hiddenBuiltIns : [],
            navLibraryIds: (localNav && localNav.customized && Array.isArray(localNav.libraryIds)) ? localNav.libraryIds : null,
            navOrder: (localNav && localNav.customized && Array.isArray(localNav.order)) ? localNav.order : [],
            navLibrariesConfigured: Boolean(localNav && localNav.customized && Array.isArray(localNav.libraryIds))
        });
    }

    function getProfileNavPrefs() {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return null;
        }
        var rec = findServerProfileConfigRecord(pid);
        if (rec && rec.uiPrefsCustomized && (rec.customNavLibrariesConfigured || (Array.isArray(rec.customNavHiddenBuiltIns) && rec.customNavHiddenBuiltIns.length > 0) || (Array.isArray(rec.customNavOrder) && rec.customNavOrder.length > 0))) {
            return {
                customized: true,
                hiddenBuiltIns: Array.isArray(rec.customNavHiddenBuiltIns) ? rec.customNavHiddenBuiltIns : [],
                libraryIds: rec.customNavLibrariesConfigured && Array.isArray(rec.customNavLibraryIds) ? rec.customNavLibraryIds : undefined,
                order: Array.isArray(rec.customNavOrder) ? rec.customNavOrder : []
            };
        }
        var stored = loadJson(NAV_PROFILE_PREF_PREFIX + pid, null);
        if (!stored || typeof stored !== 'object' || !stored.customized) {
            return null;
        }
        if (stored.serverNavSig !== getCurrentServerNavSig()) {
            return null;
        }
        maybeMigrateLocalUiPrefsOnce(pid);
        return stored;
    }

    function saveProfileNavPrefs(prefs) {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return;
        }
        if (prefs && typeof prefs === 'object') {
            prefs.serverNavSig = getCurrentServerNavSig();
        }
        saveJson(NAV_PROFILE_PREF_PREFIX + pid, prefs || null);
    }

    function getEffectiveHiddenBuiltInNavMap() {
        var map = {};
        var profPrefs = getProfileNavPrefs();
        var list = profPrefs && Array.isArray(profPrefs.hiddenBuiltIns)
            ? profPrefs.hiddenBuiltIns
            : ((state.config && Array.isArray(state.config.navHiddenBuiltIns)) ? state.config.navHiddenBuiltIns : []);
        list.forEach(function (id) {
            var clean = String(id || '').trim().toLowerCase();
            if (clean && clean !== 'all') {
                map[clean] = true;
            }
        });
        return map;
    }

    var CANONICAL_HOME_ROW_SPECS = [
        { id: 'resume', label: 'Continue Watching' },
        { id: 'nextup', label: 'Next Up' },
        { id: 'livetv', label: 'Live TV · On Now' },
        { id: 'personal', label: 'Top Picks for You' },
        { id: 'because', label: 'Because You Watched (Dynamic)' },
        { id: 'top10', label: 'Top 10 Today' },
        { id: 'mylist', label: 'My List' },
        { id: 'acclaimed', label: 'Critically Acclaimed' },
        { id: 'movies', label: 'New Movies' },
        { id: 'series', label: 'New Shows' },
        { id: 'gems', label: 'Hidden Gems' },
        { id: 'collections', label: 'Collections' },
        { id: 'watchagain', label: 'Watch It Again' }
    ];

    function getCurrentServerHomeRowsSig() {
        var cfg = state.config || {};
        var ord = Array.isArray(cfg.homeRowOrder) ? cfg.homeRowOrder.join(',') : '';
        var hid = Array.isArray(cfg.homeHiddenRows) ? cfg.homeHiddenRows.join(',') : '';
        return ord + '|' + hid;
    }

    function getProfileHomeRowPrefs() {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return null;
        }
        var rec = findServerProfileConfigRecord(pid);
        if (rec && rec.uiPrefsCustomized && ((Array.isArray(rec.customHomeRowOrder) && rec.customHomeRowOrder.length > 0) || (Array.isArray(rec.customHomeHiddenRows) && rec.customHomeHiddenRows.length > 0))) {
            return {
                customized: true,
                order: Array.isArray(rec.customHomeRowOrder) ? rec.customHomeRowOrder : [],
                hiddenRows: Array.isArray(rec.customHomeHiddenRows) ? rec.customHomeHiddenRows : []
            };
        }
        var stored = loadJson(HOME_ROW_PREF_PREFIX + pid, null);
        if (!stored || typeof stored !== 'object' || !stored.customized) {
            return null;
        }
        if (stored.serverHomeSig !== getCurrentServerHomeRowsSig()) {
            return null;
        }
        maybeMigrateLocalUiPrefsOnce(pid);
        return stored;
    }

    function saveProfileHomeRowPrefs(prefs) {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return;
        }
        if (prefs && typeof prefs === 'object') {
            prefs.serverHomeSig = getCurrentServerHomeRowsSig();
        }
        saveJson(HOME_ROW_PREF_PREFIX + pid, prefs || null);
    }

    var JELLYFIN_HOME_SECTION_MAP = {
        smalllibrarytiles: 'mymedia',
        librarybuttons: 'mymedia',
        resume: 'resume',
        nextup: 'nextup',
        latestmedia: 'latestmedia',
        livetv: 'livetv',
        resumeaudio: 'resumeaudio',
        resumebook: 'resumebook',
        activerecordings: 'activerecordings'
    };

    var STREAMFLIX_CURATED_BONUS_ROWS = [
        'personal',
        'because',
        'top10',
        'mylist',
        'acclaimed',
        'gems',
        'collections',
        'watchagain'
    ];

    function getEffectiveHomeRowPlan() {
        var prof = getProfileHomeRowPrefs();
        var cfg = state.config || {};
        var homePrefs = (state.hubData && state.hubData.userHomePreferences) || null;
        var rawHidden = prof && Array.isArray(prof.hiddenRows)
            ? prof.hiddenRows
            : (Array.isArray(cfg.homeHiddenRows) ? cfg.homeHiddenRows : []);

        var allKnownRowIds = {
            mymedia: true,
            resume: true,
            nextup: true,
            latestmedia: true,
            livetv: true,
            resumeaudio: true,
            resumebook: true,
            activerecordings: true,
            personal: true,
            because: true,
            top10: true,
            mylist: true,
            acclaimed: true,
            movies: true,
            series: true,
            gems: true,
            collections: true,
            watchagain: true
        };

        var hiddenMap = {};
        rawHidden.forEach(function (id) {
            var clean = String(id || '').trim().toLowerCase();
            if (allKnownRowIds[clean]) {
                hiddenMap[clean] = true;
            }
        });

        // Honor Jellyfin User Settings -> Home (homesection0..homesection9) whenever configured by the user
        // and not overridden by a newer explicit profile modal customization.
        if (!prof && homePrefs && homePrefs.hasCustomHomeSections && Array.isArray(homePrefs.homeSections) && homePrefs.homeSections.length > 0) {
            var jfOrder = [];
            var jfSeen = {};
            homePrefs.homeSections.forEach(function (sec) {
                var cleanSec = String(sec || '').trim().toLowerCase();
                if (!cleanSec || cleanSec === 'none') {
                    return;
                }
                var mapped = JELLYFIN_HOME_SECTION_MAP[cleanSec];
                if (mapped && !jfSeen[mapped]) {
                    jfSeen[mapped] = true;
                    jfOrder.push(mapped);
                }
            });

            // Append StreamFlix curated discovery rows after the user's configured Jellyfin Home Sections,
            // preserving any Admin homeRowOrder relative priority among those curated rows.
            var bonusAllowed = {};
            STREAMFLIX_CURATED_BONUS_ROWS.forEach(function (b) { bonusAllowed[b] = true; });
            (Array.isArray(cfg.homeRowOrder) ? cfg.homeRowOrder : []).forEach(function (id) {
                var c = String(id || '').trim().toLowerCase();
                if (bonusAllowed[c] && !jfSeen[c]) {
                    jfSeen[c] = true;
                    jfOrder.push(c);
                }
            });
            STREAMFLIX_CURATED_BONUS_ROWS.forEach(function (b) {
                if (!jfSeen[b]) {
                    jfSeen[b] = true;
                    jfOrder.push(b);
                }
            });

            return {
                order: jfOrder,
                hiddenMap: hiddenMap,
                isDefaultOrder: false,
                usesJellyfinSections: true
            };
        }

        var rawOrder = prof && Array.isArray(prof.order)
            ? prof.order
            : (Array.isArray(cfg.homeRowOrder) ? cfg.homeRowOrder : []);
        var allowedMap = {};
        CANONICAL_HOME_ROW_SPECS.forEach(function (r) { allowedMap[r.id] = true; });
        allowedMap.mymedia = true;
        allowedMap.latestmedia = true;
        allowedMap.resumebook = true;
        allowedMap.resumeaudio = true;
        allowedMap.activerecordings = true;

        var seen = {};
        var order = [];
        rawOrder.forEach(function (id) {
            var clean = String(id || '').trim().toLowerCase();
            if (allowedMap[clean] && !seen[clean]) {
                seen[clean] = true;
                order.push(clean);
            }
        });
        CANONICAL_HOME_ROW_SPECS.forEach(function (r) {
            if (!seen[r.id]) {
                seen[r.id] = true;
                order.push(r.id);
            }
        });
        var hasProfileBooksRow = !(typeof isKidsProfileActive === 'function' && isKidsProfileActive())
            && Boolean(state.hubData && ((Array.isArray(state.hubData.allBooks) && state.hubData.allBooks.length > 0) || (Array.isArray(state.hubData.resumeBookItems) && state.hubData.resumeBookItems.length > 0)));
        if (hasProfileBooksRow && !seen.resumebook) {
            seen.resumebook = true;
            var insertBookIdx = order.indexOf('nextup');
            if (insertBookIdx === -1) {
                insertBookIdx = order.indexOf('resume');
            }
            if (insertBookIdx !== -1) {
                order.splice(insertBookIdx + 1, 0, 'resumebook');
            } else {
                order.push('resumebook');
            }
        }

        // If the user configured Jellyfin's Library Order (OrderedViews) without custom homesection* overrides or Admin homeRowOrder,
        // replace the generic merged New Movies / New Shows rows with per-library "Recently Added in {Library}" in exact OrderedViews order!
        var hasUserOrderedViews = Boolean(
            !prof
            && rawOrder.length === 0
            && homePrefs
            && Array.isArray(homePrefs.orderedViews)
            && homePrefs.orderedViews.length > 0
            && state.hubData
            && Array.isArray(state.hubData.libraryLatest)
            && state.hubData.libraryLatest.length > 0
        );
        if (hasUserOrderedViews && !hiddenMap.movies && !hiddenMap.series) {
            var replacedLatest = false;
            var mappedOrder = [];
            order.forEach(function (rid) {
                if (rid === 'movies' || rid === 'series') {
                    if (!replacedLatest) {
                        replacedLatest = true;
                        mappedOrder.push('latestmedia');
                    }
                } else {
                    mappedOrder.push(rid);
                }
            });
            order = mappedOrder;
        }

        var defSeq = CANONICAL_HOME_ROW_SPECS.map(function (r) { return r.id; }).join(',');
        return {
            order: order,
            hiddenMap: hiddenMap,
            isDefaultOrder: order.join(',') === defSeq,
            usesJellyfinSections: false
        };
    }

    function isNavBuiltInHidden(builtInId) {
        var map = getEffectiveHiddenBuiltInNavMap();
        return Boolean(map[String(builtInId || '').toLowerCase()]);
    }

    function getEligibleUserLibraryViews(d) {
        var views = (d && Array.isArray(d.views)) ? d.views : ((state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : []);
        var kidsOn = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var excluded = { music: 1, audiobooks: 1, photos: 1, homevideos: 1, playlists: 1, livetv: 1 };
        return views.filter(function (v) {
            if (!v || !v.Id || !v.Name) {
                return false;
            }
            var ct = String(v.CollectionType || '').toLowerCase();
            if (kidsOn && ct === 'books') {
                return false;
            }
            return !excluded[ct];
        });
    }

    function matchBuiltInKindForView(view) {
        if (!view) {
            return '';
        }
        var low = String(view.Name || '').trim().toLowerCase();
        var ct = String(view.CollectionType || '').trim().toLowerCase();
        if (low === 'movies' || low === 'films') {
            return 'movies';
        }
        if (low === 'shows' || low === 'tv shows' || low === 'tv' || low === 'series') {
            return 'series';
        }
        if (low === 'books' || low === 'ebooks' || low === 'e-books') {
            return 'books';
        }
        if (low === 'collections' || low === 'boxsets' || low === 'box sets' || ct === 'boxsets') {
            return 'collections';
        }
        return '';
    }

    function isDuplicateBuiltInLibraryName(viewName, hiddenBuiltInMap) {
        var low = String(viewName || '').trim().toLowerCase();
        if (!hiddenBuiltInMap.movies && (low === 'movies' || low === 'films')) {
            return true;
        }
        if (!hiddenBuiltInMap.series && (low === 'shows' || low === 'tv shows' || low === 'tv' || low === 'series')) {
            return true;
        }
        if (!hiddenBuiltInMap.books && (low === 'books' || low === 'ebooks' || low === 'e-books')) {
            return true;
        }
        if (!hiddenBuiltInMap.collections && (low === 'collections' || low === 'boxsets' || low === 'box sets')) {
            return true;
        }
        return false;
    }

    function getDefaultVisibleLibraryIdsMap(views, hiddenBuiltInMap) {
        var out = {};
        var cfg = state.config || {};
        if (cfg.showLibrariesInNav === false) {
            return out;
        }
        var cfgLibIds = Array.isArray(cfg.navLibraryIds) ? cfg.navLibraryIds : [];
        if (cfgLibIds.length > 0) {
            if (cfgLibIds.indexOf('__NONE__') !== -1) {
                return out;
            }
            var allow = {};
            cfgLibIds.forEach(function (id) {
                var norm = normalizeGuid(id);
                if (norm) {
                    allow[norm] = true;
                }
            });
            views.forEach(function (v) {
                var norm = normalizeGuid(v.Id);
                if (allow[norm]) {
                    out[norm] = true;
                }
            });
            return out;
        }
        // Smart default when uncustomized: surface all custom/additional libraries (e.g. "Anime", "Anime Movies", "4K")
        // without duplicating a single standard "Movies" or "Shows" pill already shown in the nav bar.
        views.forEach(function (v) {
            if (!isDuplicateBuiltInLibraryName(v.Name, hiddenBuiltInMap)) {
                out[normalizeGuid(v.Id)] = true;
            }
        });
        return out;
    }

    function isMoviesBeforeSeriesInHomeOrder(d, eligibleViews) {
        if (!(d && d.userHomePreferences && Array.isArray(d.userHomePreferences.orderedViews) && d.userHomePreferences.orderedViews.length > 0)) {
            return false;
        }
        var firstMoviesPos = -1;
        var firstSeriesPos = -1;
        eligibleViews.forEach(function (v, idx) {
            var k = matchBuiltInKindForView(v);
            if (k === 'movies' && firstMoviesPos === -1) {
                firstMoviesPos = idx;
            } else if (k === 'series' && firstSeriesPos === -1) {
                firstSeriesPos = idx;
            }
        });
        return firstMoviesPos !== -1 && (firstSeriesPos === -1 || firstMoviesPos < firstSeriesPos);
    }

    function hasHubViewsOfTypes(d, types) {
        var views = (d && Array.isArray(d.views)) ? d.views : ((state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : []);
        return views.some(function (v) {
            if (!v || !v.Id) { return false; }
            var ct = String(v.CollectionType || '').toLowerCase();
            return types.indexOf(ct) !== -1;
        });
    }

    function getConfiguredNavPills(d) {
        d = d || state.hubData || {};
        var cfg = state.config || {};
        var hiddenBuiltInMap = getEffectiveHiddenBuiltInNavMap();
        var eligibleViews = getEligibleUserLibraryViews(d);
        var profPrefs = getProfileNavPrefs();
        var visibleLibMap = {};
        var showLibsInNav = cfg.showLibrariesInNav !== false;
        var cfgLibIds = Array.isArray(cfg.navLibraryIds) ? cfg.navLibraryIds : [];
        var hasExplicitServerLibs = showLibsInNav && cfgLibIds.length > 0;

        var normalizeNavToken = function (raw) {
            var s = String(raw || '').trim();
            if (!s) {
                return '';
            }
            var low = s.toLowerCase();
            if (low.indexOf('lib:') === 0) {
                var norm = normalizeGuid(s.slice(4));
                return norm ? ('lib:' + norm) : '';
            }
            return low;
        };

        if (showLibsInNav) {
            if (profPrefs && Array.isArray(profPrefs.libraryIds)) {
                profPrefs.libraryIds.forEach(function (id) {
                    var norm = normalizeGuid(id);
                    if (norm) {
                        visibleLibMap[norm] = true;
                    }
                });
            } else {
                visibleLibMap = getDefaultVisibleLibraryIdsMap(eligibleViews, hiddenBuiltInMap);
            }
        }

        // Prevent duplicate tabs AND honor explicit unchecking of Movies / TV Shows / Collections under "Visible Jellyfin libraries"
        var suppressBuiltIn = {};
        if (showLibsInNav && (Object.keys(visibleLibMap).length > 0 || (hasExplicitServerLibs && !profPrefs))) {
            eligibleViews.forEach(function (v) {
                var kind = matchBuiltInKindForView(v);
                if (!kind) {
                    return;
                }
                var normId = normalizeGuid(v.Id);
                if (visibleLibMap[normId]) {
                    suppressBuiltIn[kind] = true;
                } else if (hasExplicitServerLibs && !profPrefs) {
                    suppressBuiltIn[kind] = true;
                }
            });
        }

        var pills = [{ id: 'all', label: sfT('nav_home'), hide: false }];
        if (isMoviesBeforeSeriesInHomeOrder(d, eligibleViews)) {
            if (!hiddenBuiltInMap.movies && !suppressBuiltIn.movies) {
                pills.push({ id: 'movies', label: sfT('nav_movies'), hide: !d.allMovies.length });
            }
            if (!hiddenBuiltInMap.series && !suppressBuiltIn.series) {
                pills.push({ id: 'series', label: sfT('nav_shows'), hide: !d.allSeries.length });
            }
        } else {
            if (!hiddenBuiltInMap.series && !suppressBuiltIn.series) {
                pills.push({ id: 'series', label: sfT('nav_shows'), hide: !d.allSeries.length });
            }
            if (!hiddenBuiltInMap.movies && !suppressBuiltIn.movies) {
                pills.push({ id: 'movies', label: sfT('nav_movies'), hide: !d.allMovies.length });
            }
        }
        if (!hiddenBuiltInMap.books && !suppressBuiltIn.books) {
            var hasBooksTab = !(typeof isKidsProfileActive === 'function' && isKidsProfileActive())
                && Boolean((Array.isArray(d.allBooks) && d.allBooks.length > 0) || (Array.isArray(d.resumeBookItems) && d.resumeBookItems.length > 0));
            pills.push({ id: 'books', label: sfT('nav_books'), hide: !hasBooksTab });
        }
        var navHubRestricted = typeof isMediaHubRestrictedSession === 'function' && isMediaHubRestrictedSession();
        if (!hiddenBuiltInMap.music) {
            pills.push({ id: 'music', label: sfT('nav_music'), hide: navHubRestricted || !hasHubViewsOfTypes(d, ['music', 'audiobooks']) });
        }
        if (!hiddenBuiltInMap.photos) {
            pills.push({ id: 'photos', label: sfT('nav_photos'), hide: navHubRestricted || !hasHubViewsOfTypes(d, ['photos', 'homevideos']) });
        }
        if (!hiddenBuiltInMap.hot) {
            pills.push({ id: 'hot', label: sfT('nav_hot'), hide: !(d.allMovies.length || d.allSeries.length) });
        }

        var liveTvAllowed = typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile();
        if (liveTvAllowed && !hiddenBuiltInMap.livetv) {
            var ltvForbidden = Boolean(state.liveTvData && state.liveTvData.forbidden);
            pills.push({ id: 'livetv', label: sfT('nav_livetv'), hide: ltvForbidden });
        }

        if (typeof isSeerrDiscoverAllowed === 'function' && isSeerrDiscoverAllowed() && !hiddenBuiltInMap.discover) {
            pills.push({ id: 'discover', label: sfT('nav_discover'), hide: false });
        }

        eligibleViews.forEach(function (v) {
            var normId = normalizeGuid(v.Id);
            if (visibleLibMap[normId]) {
                pills.push({
                    id: 'lib:' + v.Id,
                    label: String(v.Name || 'Library'),
                    view: v,
                    hide: false
                });
            }
        });

        var hasExplicitPillPrefs = Boolean(profPrefs && Array.isArray(profPrefs.hiddenBuiltIns));
        var hasServerHiddenBuiltIns = Array.isArray(cfg.navHiddenBuiltIns) && cfg.navHiddenBuiltIns.length > 0;
        if (!hiddenBuiltInMap.collections && !suppressBuiltIn.collections) {
            pills.push({
                id: 'collections',
                label: sfT('nav_collections'),
                hide: !d.collectionsItems.length && !(hasExplicitPillPrefs || hasServerHiddenBuiltIns)
            });
        }
        // Top 10 already lives on Home and inside New & Popular -> Trending; keep top nav uncluttered unless New & Popular is hidden or user opted in
        var showTop10Tab = !hiddenBuiltInMap.top10 && (Boolean(hiddenBuiltInMap.hot) || hasExplicitPillPrefs);
        if (showTop10Tab) {
            pills.push({ id: 'top10', label: sfT('nav_top10'), hide: !d.top10Items.length });
        }
        if (!hiddenBuiltInMap.mylist) {
            pills.push({ id: 'mylist', label: sfT('nav_mylist'), hide: false });
        }

        var rawOrder = (profPrefs && Array.isArray(profPrefs.order) && profPrefs.order.length > 0)
            ? profPrefs.order
            : (Array.isArray(cfg.navOrder) ? cfg.navOrder : []);
        if (rawOrder.length > 0 && pills.length > 2) {
            var rankMap = {};
            var rankCounter = 0;
            rawOrder.forEach(function (tok) {
                var norm = normalizeNavToken(tok);
                if (norm && norm !== 'all' && !Object.prototype.hasOwnProperty.call(rankMap, norm)) {
                    rankMap[norm] = rankCounter++;
                }
            });
            if (rankCounter > 0) {
                var homePill = pills[0];
                var rest = pills.slice(1).map(function (p, origIdx) {
                    var pKey = p.view ? ('lib:' + normalizeGuid(p.view.Id)) : String(p.id || '').toLowerCase();
                    return {
                        pill: p,
                        origIdx: origIdx,
                        rank: Object.prototype.hasOwnProperty.call(rankMap, pKey) ? rankMap[pKey] : 9999
                    };
                });
                rest.sort(function (a, b) {
                    if (a.rank !== b.rank) {
                        return a.rank - b.rank;
                    }
                    return a.origIdx - b.origIdx;
                });
                pills = [homePill].concat(rest.map(function (x) { return x.pill; }));
            }
        }
        return pills;
    }

    function getProfileVisualPrefs() {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return null;
        }
        var rec = findServerProfileConfigRecord(pid);
        if (rec && state.configFresh) {
            if (rec.uiPrefsCustomized && (rec.visualPresetOverride || rec.cardDensityOverride || rec.uiScaleOverride || rec.uiLanguageOverride || rec.cardBadgeStyleOverride)) {
                var synced = {
                    customized: true,
                    preset: rec.visualPresetOverride || '',
                    density: rec.cardDensityOverride || '',
                    uiScale: rec.uiScaleOverride || '',
                    uiLanguage: rec.uiLanguageOverride || '',
                    cardBadgeStyle: rec.cardBadgeStyleOverride || ''
                };
                saveJson(VISUAL_PREF_PREFIX + pid, synced);
                return synced;
            }
            saveJson(VISUAL_PREF_PREFIX + pid, null);
            return null;
        }
        if (rec && rec.uiPrefsCustomized && (rec.visualPresetOverride || rec.cardDensityOverride || rec.uiScaleOverride || rec.uiLanguageOverride || rec.cardBadgeStyleOverride)) {
            return {
                customized: true,
                preset: rec.visualPresetOverride || '',
                density: rec.cardDensityOverride || '',
                uiScale: rec.uiScaleOverride || '',
                uiLanguage: rec.uiLanguageOverride || '',
                cardBadgeStyle: rec.cardBadgeStyleOverride || ''
            };
        }
        var stored = loadJson(VISUAL_PREF_PREFIX + pid, null);
        if (!stored || typeof stored !== 'object' || !stored.customized) {
            return null;
        }
        maybeMigrateLocalUiPrefsOnce(pid);
        return stored;
    }

    function setQuickProfileUiScale(targetScale) {
        var nextScale = targetScale === 'large' ? 'large' : 'standard';
        var cfg = state.config || {};
        var serverDefScale = String(cfg.uiScale || 'standard').toLowerCase() === 'large' ? 'large' : 'standard';
        var curVis = getProfileVisualPrefs() || { customized: false, preset: '', density: '', uiScale: '', uiLanguage: '', cardBadgeStyle: '' };
        var scaleOverride = nextScale === serverDefScale ? '' : nextScale;
        var nextVis = {
            customized: Boolean(curVis.preset || curVis.density || scaleOverride || curVis.uiLanguage || curVis.cardBadgeStyle),
            preset: curVis.preset || '',
            density: curVis.density || '',
            uiScale: scaleOverride,
            uiLanguage: curVis.uiLanguage || '',
            cardBadgeStyle: curVis.cardBadgeStyle || ''
        };
        saveProfileVisualPrefs(nextVis.customized ? nextVis : null);
        syncProfileUiPreferencesToServer({ uiScale: scaleOverride });
        applyVisualPresetAndDensity();
        ensureHeaderWidgets();
        if (document.getElementById('streamflix-cinema-hub')) {
            renderCinemaHubContents();
        }
    }

    function saveProfileVisualPrefs(prefs) {
        var pid = state.activeProfile && state.activeProfile.id;
        if (!pid) {
            return;
        }
        saveJson(VISUAL_PREF_PREFIX + pid, prefs || null);
    }

    function getEffectiveVisualPrefs() {
        var prof = getProfileVisualPrefs();
        var cfg = state.config || {};
        var rawPreset = String((prof && prof.preset) || cfg.visualPreset || 'netflix').trim().toLowerCase();
        var preset = (rawPreset === 'oled' || rawPreset === 'glass' || rawPreset === 'midnight') ? rawPreset : 'netflix';
        var rawDensity = String((prof && prof.density) || cfg.cardDensity || 'standard').trim().toLowerCase();
        var density = (rawDensity === 'compact' || rawDensity === 'large') ? rawDensity : 'standard';
        var rawScale = String((prof && prof.uiScale) || cfg.uiScale || 'standard').trim().toLowerCase();
        var uiScale = rawScale === 'large' ? 'large' : 'standard';
        var rawLang = String((prof && prof.uiLanguage) || cfg.uiLanguage || 'auto').trim().toLowerCase();
        var uiLanguage = normalizeUiLanguageCode(rawLang);
        var rawBadge = String((prof && prof.cardBadgeStyle) || cfg.cardBadgeStyle || 'pills').trim().toLowerCase();
        var cardBadgeStyle = (rawBadge === 'strip' || rawBadge === 'ribbon' || rawBadge === 'off') ? rawBadge : 'pills';
        return {
            preset: preset,
            density: density,
            uiScale: uiScale,
            uiLanguage: uiLanguage,
            cardBadgeStyle: cardBadgeStyle,
            resolvedLang: getEffectiveUiLanguage(uiLanguage !== 'auto' ? uiLanguage : undefined),
            customized: Boolean(prof && prof.customized)
        };
    }

    function applyVisualPresetAndDensity(overridePreset, overrideDensity, overrideUiScale, overrideUiLanguage) {
        if (!document.body) {
            return;
        }
        syncDashboardThemeClasses(overridePreset);
        if (isAdminConfigRoute()) {
            document.body.removeAttribute('data-bfx-preset');
            document.body.removeAttribute('data-bfx-density');
            document.body.removeAttribute('data-bfx-ui-size');
            document.body.removeAttribute('data-bfx-lang');
            return;
        }
        var eff = getEffectiveVisualPrefs();
        var p = overridePreset || eff.preset;
        var d = overrideDensity || eff.density;
        var s = (overrideUiScale === 'large' || overrideUiScale === 'standard') ? overrideUiScale : eff.uiScale;
        var lang = overrideUiLanguage ? getEffectiveUiLanguage(overrideUiLanguage) : eff.resolvedLang;
        if (document.body.getAttribute('data-bfx-preset') !== p) {
            document.body.setAttribute('data-bfx-preset', p);
        }
        if (document.body.getAttribute('data-bfx-density') !== d) {
            document.body.setAttribute('data-bfx-density', d);
        }
        if (document.body.getAttribute('data-bfx-ui-size') !== s) {
            document.body.setAttribute('data-bfx-ui-size', s);
        }
        if (document.body.getAttribute('data-bfx-lang') !== lang) {
            document.body.setAttribute('data-bfx-lang', lang);
        }
        if (typeof applySubtitleStylePrefs === 'function') {
            applySubtitleStylePrefs();
        }
    }

    function openNavCustomizeModal() {
        var d = state.hubData || {};
        var cfg = state.config || {};
        var showLibsInNav = cfg.showLibrariesInNav !== false;
        var eligibleViews = showLibsInNav ? getEligibleUserLibraryViews(d) : [];
        var profPrefs = getProfileNavPrefs();
        var hiddenMap = getEffectiveHiddenBuiltInNavMap();
        var visibleLibMap = (profPrefs && Array.isArray(profPrefs.libraryIds))
            ? (function () {
                var m = {};
                profPrefs.libraryIds.forEach(function (id) { m[normalizeGuid(id)] = true; });
                return m;
            })()
            : getDefaultVisibleLibraryIdsMap(eligibleViews, hiddenMap);

        var isKidsNow = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
        var hubRestrictedNow = typeof isMediaHubRestrictedSession === 'function' && isMediaHubRestrictedSession();
        var hasBooksAvailable = !isKidsNow && Boolean(
            (Array.isArray(d.allBooks) && d.allBooks.length > 0)
            || (Array.isArray(d.resumeBookItems) && d.resumeBookItems.length > 0)
            || eligibleViews.some(function (v) { return String(v.CollectionType || '').toLowerCase() === 'books'; })
        );
        var hasMusicAvailable = !hubRestrictedNow && (Boolean(hiddenMap.music) || hasHubViewsOfTypes(d, ['music', 'audiobooks']));
        var hasPhotosAvailable = !hubRestrictedNow && (Boolean(hiddenMap.photos) || hasHubViewsOfTypes(d, ['photos', 'homevideos']));
        var builtIns = [
            { id: 'series', label: sfT('nav_shows') },
            { id: 'movies', label: sfT('nav_movies') }
        ];
        if (hasBooksAvailable) {
            builtIns.push({ id: 'books', label: sfT('nav_books') });
        }
        if (hasMusicAvailable) {
            builtIns.push({ id: 'music', label: sfT('nav_music') });
        }
        if (hasPhotosAvailable) {
            builtIns.push({ id: 'photos', label: sfT('nav_photos') });
        }
        builtIns.push({ id: 'hot', label: sfT('nav_hot') });
        if (typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile()) {
            builtIns.push({ id: 'livetv', label: sfT('nav_livetv') });
        }
        if (typeof isSeerrDiscoverAllowed === 'function' && isSeerrDiscoverAllowed()) {
            builtIns.push({ id: 'discover', label: sfT('nav_discover') });
        }
        builtIns.push(
            { id: 'collections', label: sfT('nav_collections') },
            { id: 'top10', label: sfT('nav_top10') },
            { id: 'mylist', label: sfT('nav_mylist') }
        );

        var draftNavHidden = {};
        Object.keys(hiddenMap).forEach(function (k) { draftNavHidden[k] = true; });
        var draftNavLibChecked = {};
        eligibleViews.forEach(function (v) {
            var norm = normalizeGuid(v.Id);
            if (norm) {
                draftNavLibChecked[norm] = Boolean(visibleLibMap[norm]);
            }
        });

        var normalizeModalNavToken = function (raw) {
            var s = String(raw || '').trim();
            if (!s) {
                return '';
            }
            var low = s.toLowerCase();
            if (low.indexOf('lib:') === 0) {
                var norm = normalizeGuid(s.slice(4));
                return norm ? ('lib:' + norm) : '';
            }
            return low;
        };

        // Effective server default for this profile: built-ins (honoring Jellyfin's Movies-before-Shows view order) + libraries,
        // then re-ranked by the admin's server nav order exactly like getConfiguredNavPills.
        var buildDefaultModalNavOrder = function () {
            var pre = [];
            var post = [];
            builtIns.forEach(function (b) {
                if (b.id === 'collections' || b.id === 'top10' || b.id === 'mylist') {
                    post.push(b.id);
                } else {
                    pre.push(b.id);
                }
            });
            if (isMoviesBeforeSeriesInHomeOrder(d, getEligibleUserLibraryViews(d))) {
                var sIdx = pre.indexOf('series');
                var mIdx = pre.indexOf('movies');
                if (sIdx !== -1 && mIdx !== -1) {
                    pre[sIdx] = 'movies';
                    pre[mIdx] = 'series';
                }
            }
            var libToks = eligibleViews.map(function (v) { return 'lib:' + normalizeGuid(v.Id); }).filter(function (t) { return t !== 'lib:'; });
            var base = pre.concat(libToks, post);
            var ranked = [];
            (Array.isArray(cfg.navOrder) ? cfg.navOrder : []).forEach(function (tok) {
                var norm = normalizeModalNavToken(tok);
                if (norm && base.indexOf(norm) !== -1 && ranked.indexOf(norm) === -1) {
                    ranked.push(norm);
                }
            });
            base.forEach(function (tok) {
                if (ranked.indexOf(tok) === -1) {
                    ranked.push(tok);
                }
            });
            return ranked;
        };

        var defaultModalNavOrder = buildDefaultModalNavOrder();
        var initialNavOrderSrc = (profPrefs && Array.isArray(profPrefs.order) && profPrefs.order.length > 0)
            ? profPrefs.order
            : defaultModalNavOrder;
        var draftNavOrder = [];
        var seenNavTok = {};
        initialNavOrderSrc.forEach(function (tok) {
            var norm = normalizeModalNavToken(tok);
            if (norm && norm !== 'all' && !seenNavTok[norm]) {
                seenNavTok[norm] = true;
                draftNavOrder.push(norm);
            }
        });
        defaultModalNavOrder.forEach(function (tok) {
            if (!seenNavTok[tok]) {
                seenNavTok[tok] = true;
                if (tok.indexOf('lib:') === 0) {
                    var cIdx = draftNavOrder.indexOf('collections');
                    if (cIdx !== -1) {
                        draftNavOrder.splice(cIdx, 0, tok);
                        return;
                    }
                }
                draftNavOrder.push(tok);
            }
        });
        var isDraftNavOrderCustom = function () {
            var curFiltered = draftNavOrder.filter(function (t) { return defaultModalNavOrder.indexOf(t) !== -1; });
            return curFiltered.join(',') !== defaultModalNavOrder.join(',');
        };

        var profRowPrefs = getProfileHomeRowPrefs();
        var profVisualPrefs = getProfileVisualPrefs();
        var effVisual = getEffectiveVisualPrefs();
        var draftPreset = effVisual.preset;
        var draftDensity = effVisual.density;
        var draftUiScale = effVisual.uiScale;
        var draftUiLanguage = (profVisualPrefs && profVisualPrefs.uiLanguage) ? normalizeUiLanguageCode(profVisualPrefs.uiLanguage) : effVisual.uiLanguage;
        var draftCardBadgeStyle = (profVisualPrefs && profVisualPrefs.cardBadgeStyle) ? String(profVisualPrefs.cardBadgeStyle).trim().toLowerCase() : '';
        if (draftCardBadgeStyle && draftCardBadgeStyle !== 'pills' && draftCardBadgeStyle !== 'strip' && draftCardBadgeStyle !== 'ribbon' && draftCardBadgeStyle !== 'off') {
            draftCardBadgeStyle = '';
        }
        var heroAudioServerAllowed = isHeroTrailerAudioAllowed() && (state.config && state.config.enableHeroTrailerPreview !== false);
        var draftHeroAudioMuted = isHeroPreviewCurrentlyMuted();
        var effRowPlan = getEffectiveHomeRowPlan();
        var draftRowOrder = effRowPlan.order.slice();
        var draftRowHidden = {};
        Object.keys(effRowPlan.hiddenMap).forEach(function (k) { draftRowHidden[k] = true; });

        var presetSpecs = [
            { id: 'netflix', label: 'Netflix Classic', sub: '#141414 cinema dark', swatch: '#141414' },
            { id: 'oled', label: 'OLED Pure Black', sub: 'True #000000 pitch black', swatch: '#000000' },
            { id: 'glass', label: 'Cinema Glass', sub: 'Frosted sapphire glow', swatch: '#0d1526' },
            { id: 'midnight', label: 'Prime Midnight', sub: 'Deep slate theater', swatch: '#0f172a' }
        ];
        var uiScaleSpecs = [
            { id: 'standard', label: sfT('ui_size_standard') },
            { id: 'large', label: sfT('ui_size_large') }
        ];
        var densitySpecs = [
            { id: 'compact', label: 'Compact' },
            { id: 'standard', label: 'Standard' },
            { id: 'large', label: 'Large' }
        ];
        var badgeStyleSpecs = [
            { id: '', label: 'Default' },
            { id: 'pills', label: 'Pills' },
            { id: 'strip', label: 'Strip' },
            { id: 'ribbon', label: 'Ribbon' },
            { id: 'off', label: 'Off' }
        ];
        var presetsHtml = presetSpecs.map(function (ps) {
            var act = ps.id === draftPreset ? ' is-active' : '';
            return ''
                + '<button type="button" class="bfx-preset-tile' + act + '" data-vis-preset="' + ps.id + '">'
                + '  <span class="bfx-preset-swatch" style="background:' + ps.swatch + ';"></span>'
                + '  <span class="bfx-preset-copy"><b>' + escapeHtml(ps.label) + '</b><small>' + escapeHtml(ps.sub) + '</small></span>'
                + '</button>';
        }).join('');
        var uiScaleHtml = uiScaleSpecs.map(function (us) {
            var act = us.id === draftUiScale ? ' is-active' : '';
            return '<button type="button" class="bfx-density-pill' + act + '" data-vis-uiscale="' + us.id + '">' + escapeHtml(us.label) + '</button>';
        }).join('');
        var densityHtml = densitySpecs.map(function (ds) {
            var act = ds.id === draftDensity ? ' is-active' : '';
            return '<button type="button" class="bfx-density-pill' + act + '" data-vis-density="' + ds.id + '">' + escapeHtml(ds.label) + '</button>';
        }).join('');
        var badgeStyleHtml = badgeStyleSpecs.map(function (bs) {
            var act = bs.id === draftCardBadgeStyle ? ' is-active' : '';
            return '<button type="button" class="bfx-density-pill' + act + '" data-vis-badge-style="' + bs.id + '">' + escapeHtml(bs.label) + '</button>';
        }).join('');
        var langOptionsHtml = SF_SUPPORTED_LANGUAGES.map(function (lg) {
            var sel = lg.code === draftUiLanguage ? ' selected' : '';
            return '<option value="' + escapeHtml(lg.code) + '"' + sel + '>' + escapeHtml(lg.label) + '</option>';
        }).join('');

        var profName = (state.activeProfile && state.activeProfile.name) || 'this profile';
        var m = openModal(''
            + '<div class="bfx-nav-cust-top">'
            + '  <div class="bfx-cs-head" style="margin-bottom:0;">'
            + '    <div class="bfx-cs-head-ico">' + icon('sliders') + '</div>'
            + '    <div class="bfx-cs-head-copy">'
            + '      <h2>Appearance, Navigation &amp; Home Layout</h2>'
            + '      <p class="streamflix-modal-text">Personalize theme, UI size, language, top-bar categories, and Home rows for <strong>' + escapeHtml(profName) + '</strong>.</p>'
            + '    </div>'
            + '    <button type="button" class="bfx-prof-ed-close" data-nav-act="cancel" title="Close" aria-label="Close">' + icon('close') + '</button>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-nav-cust-scroll">'
            + '  <div class="bfx-nav-cust-section" style="margin-top:0;">'
            + '    <div class="bfx-nav-cust-label">Visual Preset, UI Size &amp; Language</div>'
            + '    <div class="bfx-preset-grid" id="bfx-vis-preset-grid">' + presetsHtml + '</div>'
            + '    <div class="bfx-density-card">'
            + '      <div class="bfx-density-row"><span>' + escapeHtml(sfT('ui_size')) + '</span><div class="bfx-density-pills" id="bfx-vis-uiscale-pills">' + uiScaleHtml + '</div></div>'
            + '      <div class="bfx-density-row"><span>Card Size</span><div class="bfx-density-pills" id="bfx-vis-density-pills">' + densityHtml + '</div></div>'
            + '      <div class="bfx-density-row"><span>Poster Badges</span><div class="bfx-density-pills" id="bfx-vis-badge-style-pills">' + badgeStyleHtml + '</div></div>'
            + '      <div class="bfx-density-row"><span>' + escapeHtml(sfT('app_language')) + '</span><select id="bfx-vis-lang-select" class="streamflix-select bfx-vis-lang-select">' + langOptionsHtml + '</select></div>'
            + (heroAudioServerAllowed
                ? ('      <div class="bfx-density-row"><span>Hero Trailer Audio</span><div class="bfx-density-pills" id="bfx-vis-heroaudio-pills">'
                    + '<button type="button" class="bfx-density-pill' + (draftHeroAudioMuted ? ' is-active' : '') + '" data-vis-hero-muted="1">Off (Muted)</button>'
                    + '<button type="button" class="bfx-density-pill' + (!draftHeroAudioMuted ? ' is-active' : '') + '" data-vis-hero-muted="0">Sound On (Fade)</button>'
                    + '</div></div>')
                : '')
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-nav-cust-section">'
            + '    <div class="bfx-nav-cust-label-row"><span class="bfx-nav-cust-label">Built-In Tabs</span><span class="bfx-nav-cust-hint">Drag or use arrows to reorder</span></div>'
            + '    <div class="bfx-nav-cust-grid" id="bfx-prof-nav-builtins-grid"></div>'
            + '  </div>'
            + (showLibsInNav
                ? ('  <div class="bfx-nav-cust-section">'
                    + '    <div class="bfx-nav-cust-label-row"><span class="bfx-nav-cust-label">Your Jellyfin Libraries</span><span class="bfx-nav-cust-hint">Checked matching libraries replace built-in tabs</span></div>'
                    + '    <div class="bfx-nav-cust-grid" id="bfx-prof-nav-libs-grid"></div>'
                    + '  </div>')
                : '')
            + '  <div class="bfx-nav-cust-section">'
            + '    <div class="bfx-nav-cust-label-row">'
            + '      <span class="bfx-nav-cust-label">Top Bar Order</span>'
            + '      <button type="button" class="streamflix-ghost-btn bfx-nav-order-reset-btn" id="bfx-prof-nav-order-reset">Reset Order</button>'
            + '    </div>'
            + '    <div class="bfx-nav-order-preview-strip" id="bfx-prof-nav-order-strip"></div>'
            + '  </div>'
            + '  <div class="bfx-nav-cust-section" style="margin-bottom:0;">'
            + '    <div class="bfx-nav-cust-label">Home Screen Row Order</div>'
            + '    <div class="bfx-home-rows-cust-list" id="bfx-prof-home-rows-list"></div>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-nav-cust-foot">'
            + '  <div class="streamflix-modal-actions" style="justify-content:space-between;margin-top:0;">'
            + ((profPrefs || profRowPrefs || profVisualPrefs)
                ? '    <button type="button" class="streamflix-ghost-btn" data-nav-act="reset">Use Server Default</button>'
                : '    <span></span>')
            + '    <div class="streamflix-inline-row">'
            + '      <button type="button" class="streamflix-ghost-btn" data-nav-act="cancel">Cancel</button>'
            + '      <button type="button" class="streamflix-btn-primary" data-nav-act="save">Save</button>'
            + '    </div>'
            + '  </div>'
            + '</div>', {
            className: 'bfx-nav-customize-modal',
            onClose: function (result) {
                if (result !== true) {
                    applyVisualPresetAndDensity();
                }
            }
        });

        var builtInsHostEl = m.modal.querySelector('#bfx-prof-nav-builtins-grid');
        var libsHostEl = m.modal.querySelector('#bfx-prof-nav-libs-grid');
        var navStripEl = m.modal.querySelector('#bfx-prof-nav-order-strip');
        var navResetOrderBtn = m.modal.querySelector('#bfx-prof-nav-order-reset');

        var swapDraftNavTokens = function (tokA, tokB) {
            var idxA = draftNavOrder.indexOf(tokA);
            var idxB = draftNavOrder.indexOf(tokB);
            if (idxA === -1 || idxB === -1 || idxA === idxB) {
                return false;
            }
            var tmp = draftNavOrder[idxA];
            draftNavOrder[idxA] = draftNavOrder[idxB];
            draftNavOrder[idxB] = tmp;
            return true;
        };

        var moveDraftNavToken = function (dragTok, targetTok) {
            var fromIdx = draftNavOrder.indexOf(dragTok);
            var toIdx = draftNavOrder.indexOf(targetTok);
            if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) {
                return false;
            }
            draftNavOrder.splice(fromIdx, 1);
            var insIdx = draftNavOrder.indexOf(targetTok);
            if (insIdx === -1) {
                draftNavOrder.push(dragTok);
            } else {
                draftNavOrder.splice(fromIdx < toIdx ? insIdx + 1 : insIdx, 0, dragTok);
            }
            return true;
        };

        var bindModalNavDrag = function (host, selector, attrName, onDropFn) {
            if (!host) {
                return;
            }
            var dragTok = '';
            Array.prototype.forEach.call(host.querySelectorAll(selector), function (el) {
                el.addEventListener('dragstart', function (ev) {
                    dragTok = el.getAttribute(attrName) || '';
                    el.classList.add('is-dragging');
                    if (ev.dataTransfer) {
                        ev.dataTransfer.effectAllowed = 'move';
                        try { ev.dataTransfer.setData('text/plain', dragTok); } catch (e) {}
                    }
                });
                el.addEventListener('dragend', function () {
                    dragTok = '';
                    el.classList.remove('is-dragging');
                    Array.prototype.forEach.call(host.querySelectorAll('.is-drag-over'), function (x) {
                        x.classList.remove('is-drag-over');
                    });
                });
                el.addEventListener('dragover', function (ev) {
                    if (!dragTok) {
                        return;
                    }
                    var tTok = el.getAttribute(attrName) || '';
                    if (tTok && tTok !== dragTok) {
                        ev.preventDefault();
                        el.classList.add('is-drag-over');
                    }
                });
                el.addEventListener('dragleave', function () {
                    el.classList.remove('is-drag-over');
                });
                el.addEventListener('drop', function (ev) {
                    var tTok = el.getAttribute(attrName) || '';
                    el.classList.remove('is-drag-over');
                    if (!dragTok || !tTok || dragTok === tTok) {
                        return;
                    }
                    ev.preventDefault();
                    onDropFn(dragTok, tTok);
                });
            });
        };

        var restoreModalNavFocus = function (host, tok, dir, dirAttr) {
            if (!host || !tok) {
                return;
            }
            var btn = host.querySelector('button[data-nav-tok="' + tok + '"][' + dirAttr + '="' + dir + '"]');
            if (!btn || btn.disabled) {
                btn = host.querySelector('button[data-nav-tok="' + tok + '"]:not(:disabled)');
            }
            if (btn) {
                try { btn.focus(); } catch (e) {}
            }
        };

        var bindModalNavMoves = function (host, moveAttr, orderedTokens, hostKey) {
            Array.prototype.forEach.call(host.querySelectorAll('button[' + moveAttr + ']'), function (btn) {
                btn.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    var tok = btn.getAttribute('data-nav-tok') || '';
                    var dir = parseInt(btn.getAttribute(moveAttr), 10) || 0;
                    var cur = orderedTokens.indexOf(tok);
                    var nxtTok = cur === -1 ? '' : (orderedTokens[cur + dir] || '');
                    if (nxtTok && swapDraftNavTokens(tok, nxtTok)) {
                        renderModalNavControls({ host: hostKey, tok: tok, dir: dir });
                    }
                });
            });
        };

        var renderModalNavControls = function (focusTarget) {
            var builtInMap = {};
            builtIns.forEach(function (b) { builtInMap[b.id] = b; });
            var orderedBuiltIns = [];
            draftNavOrder.forEach(function (tok) {
                if (builtInMap[tok]) {
                    orderedBuiltIns.push(builtInMap[tok]);
                }
            });
            builtIns.forEach(function (b) {
                if (!orderedBuiltIns.some(function (x) { return x.id === b.id; })) {
                    orderedBuiltIns.push(b);
                }
            });

            if (builtInsHostEl) {
                builtInsHostEl.innerHTML = ''
                    + '<label class="bfx-nav-cust-chip is-locked">'
                    + '  <input type="checkbox" checked disabled />'
                    + '  <span>Home</span><small>Pinned</small>'
                    + '</label>'
                    + orderedBuiltIns.map(function (b, idx) {
                        var on = !draftNavHidden[b.id];
                        return ''
                            + '<label class="bfx-nav-cust-chip is-sortable' + (on ? '' : ' is-unchecked') + '" draggable="true" data-nav-bi-tok="' + escapeHtml(b.id) + '">'
                            + '  <input type="checkbox" data-nav-builtin="' + escapeHtml(b.id) + '"' + (on ? ' checked' : '') + ' />'
                            + '  <span>' + escapeHtml(b.label) + '</span>'
                            + '  <span class="bfx-nav-chip-arrows">'
                            + '    <button type="button" class="bfx-nav-chip-move" data-nav-bi-move="-1" data-nav-tok="' + escapeHtml(b.id) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + escapeHtml(b.label) + ' left">&#8249;</button>'
                            + '    <button type="button" class="bfx-nav-chip-move" data-nav-bi-move="1" data-nav-tok="' + escapeHtml(b.id) + '"' + (idx === orderedBuiltIns.length - 1 ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + escapeHtml(b.label) + ' right">&#8250;</button>'
                            + '  </span>'
                            + '</label>';
                    }).join('');

                Array.prototype.forEach.call(builtInsHostEl.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                    cb.addEventListener('change', function () {
                        var bid = cb.getAttribute('data-nav-builtin');
                        if (bid) {
                            if (cb.checked) { delete draftNavHidden[bid]; }
                            else { draftNavHidden[bid] = true; }
                        }
                        renderModalNavControls();
                    });
                });
                bindModalNavMoves(builtInsHostEl, 'data-nav-bi-move', orderedBuiltIns.map(function (b) { return b.id; }), 'builtins');
                bindModalNavDrag(builtInsHostEl, '[data-nav-bi-tok]', 'data-nav-bi-tok', function (dTok, tTok) {
                    if (moveDraftNavToken(dTok, tTok)) {
                        renderModalNavControls();
                    }
                });
            }

            var viewByTok = {};
            eligibleViews.forEach(function (v) {
                var norm = normalizeGuid(v.Id);
                if (norm) { viewByTok['lib:' + norm] = v; }
            });
            var orderedViews = [];
            draftNavOrder.forEach(function (tok) {
                if (viewByTok[tok]) {
                    orderedViews.push(viewByTok[tok]);
                }
            });
            eligibleViews.forEach(function (v) {
                if (orderedViews.indexOf(v) === -1) {
                    orderedViews.push(v);
                }
            });

            if (libsHostEl) {
                if (orderedViews.length > 0) {
                    libsHostEl.innerHTML = orderedViews.map(function (v, idx) {
                        var norm = normalizeGuid(v.Id);
                        var tok = 'lib:' + norm;
                        var on = Boolean(draftNavLibChecked[norm]);
                        var ct = String(v.CollectionType || '').toLowerCase();
                        var badge = ct === 'tvshows' ? 'TV' : (ct === 'movies' ? 'Movies' : (ct === 'books' ? 'Books' : (ct === 'boxsets' ? 'BoxSets' : 'Library')));
                        return ''
                            + '<label class="bfx-nav-cust-chip is-sortable' + (on ? '' : ' is-unchecked') + '" draggable="true" data-nav-lib-tok="' + escapeHtml(tok) + '">'
                            + '  <input type="checkbox" data-nav-lib-id="' + escapeHtml(v.Id) + '"' + (on ? ' checked' : '') + ' />'
                            + '  <span>' + escapeHtml(v.Name) + '</span><small>' + escapeHtml(badge) + '</small>'
                            + '  <span class="bfx-nav-chip-arrows">'
                            + '    <button type="button" class="bfx-nav-chip-move" data-nav-lib-move="-1" data-nav-tok="' + escapeHtml(tok) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + escapeHtml(v.Name) + ' left">&#8249;</button>'
                            + '    <button type="button" class="bfx-nav-chip-move" data-nav-lib-move="1" data-nav-tok="' + escapeHtml(tok) + '"' + (idx === orderedViews.length - 1 ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + escapeHtml(v.Name) + ' right">&#8250;</button>'
                            + '  </span>'
                            + '</label>';
                    }).join('');
                    Array.prototype.forEach.call(libsHostEl.querySelectorAll('input[data-nav-lib-id]'), function (cb) {
                        cb.addEventListener('change', function () {
                            var norm = normalizeGuid(cb.getAttribute('data-nav-lib-id'));
                            if (norm) {
                                draftNavLibChecked[norm] = cb.checked;
                            }
                            renderModalNavControls();
                        });
                    });
                    bindModalNavMoves(libsHostEl, 'data-nav-lib-move', orderedViews.map(function (v) { return 'lib:' + normalizeGuid(v.Id); }), 'libs');
                    bindModalNavDrag(libsHostEl, '[data-nav-lib-tok]', 'data-nav-lib-tok', function (dTok, tTok) {
                        if (moveDraftNavToken(dTok, tTok)) {
                            renderModalNavControls();
                        }
                    });
                } else {
                    libsHostEl.innerHTML = '<div class="streamflix-modal-text" style="margin:4px 0 0;">No accessible media libraries loaded yet.</div>';
                }
            }

            if (navStripEl) {
                var suppressBuiltIn = {};
                orderedViews.forEach(function (v) {
                    var norm = normalizeGuid(v.Id);
                    if (draftNavLibChecked[norm]) {
                        var kind = matchBuiltInKindForView(v);
                        if (kind) { suppressBuiltIn[kind] = true; }
                    }
                });
                var activePreview = [];
                draftNavOrder.forEach(function (tok) {
                    if (builtInMap[tok]) {
                        if (!draftNavHidden[tok] && !suppressBuiltIn[tok]) {
                            activePreview.push({ token: tok, label: builtInMap[tok].label });
                        }
                    } else if (viewByTok[tok]) {
                        var norm = normalizeGuid(viewByTok[tok].Id);
                        if (draftNavLibChecked[norm]) {
                            activePreview.push({ token: tok, label: viewByTok[tok].Name });
                        }
                    }
                });
                navStripEl.innerHTML = ''
                    + '<span class="bfx-nav-preview-pill is-pinned"><span>Home</span><small>Pinned</small></span>'
                    + activePreview.map(function (p, idx) {
                        return ''
                            + '<span class="bfx-nav-preview-pill" draggable="true" data-nav-prev-tok="' + escapeHtml(p.token) + '">'
                            + '  <span>' + escapeHtml(p.label) + '</span>'
                            + '  <button type="button" class="bfx-nav-chip-move" data-nav-prev-move="-1" data-nav-tok="' + escapeHtml(p.token) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + escapeHtml(p.label) + ' left">&#8249;</button>'
                            + '  <button type="button" class="bfx-nav-chip-move" data-nav-prev-move="1" data-nav-tok="' + escapeHtml(p.token) + '"' + (idx === activePreview.length - 1 ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + escapeHtml(p.label) + ' right">&#8250;</button>'
                            + '</span>';
                    }).join('');
                bindModalNavMoves(navStripEl, 'data-nav-prev-move', activePreview.map(function (p) { return p.token; }), 'strip');
                bindModalNavDrag(navStripEl, '[data-nav-prev-tok]', 'data-nav-prev-tok', function (dTok, tTok) {
                    if (moveDraftNavToken(dTok, tTok)) {
                        renderModalNavControls();
                    }
                });
            }

            if (navResetOrderBtn) {
                navResetOrderBtn.disabled = !isDraftNavOrderCustom();
            }

            if (focusTarget) {
                var focusAttrs = { builtins: [builtInsHostEl, 'data-nav-bi-move'], libs: [libsHostEl, 'data-nav-lib-move'], strip: [navStripEl, 'data-nav-prev-move'] };
                var fa = focusAttrs[focusTarget.host];
                if (fa) {
                    restoreModalNavFocus(fa[0], focusTarget.tok, focusTarget.dir, fa[1]);
                }
            }
        };
        if (navResetOrderBtn) {
            navResetOrderBtn.addEventListener('click', function () {
                draftNavOrder = defaultModalNavOrder.slice();
                renderModalNavControls();
            });
        }
        renderModalNavControls();

        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-preset]'), function (pBtn) {
            pBtn.addEventListener('click', function () {
                draftPreset = pBtn.getAttribute('data-vis-preset') || 'netflix';
                Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-preset]'), function (b) {
                    b.classList.toggle('is-active', b === pBtn);
                });
                applyVisualPresetAndDensity(draftPreset, draftDensity, draftUiScale, draftUiLanguage);
            });
        });
        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-uiscale]'), function (sBtn) {
            sBtn.addEventListener('click', function () {
                draftUiScale = sBtn.getAttribute('data-vis-uiscale') === 'large' ? 'large' : 'standard';
                Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-uiscale]'), function (b) {
                    b.classList.toggle('is-active', b === sBtn);
                });
                applyVisualPresetAndDensity(draftPreset, draftDensity, draftUiScale, draftUiLanguage);
            });
        });
        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-density]'), function (dBtn) {
            dBtn.addEventListener('click', function () {
                draftDensity = dBtn.getAttribute('data-vis-density') || 'standard';
                Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-density]'), function (b) {
                    b.classList.toggle('is-active', b === dBtn);
                });
                applyVisualPresetAndDensity(draftPreset, draftDensity, draftUiScale, draftUiLanguage);
            });
        });
        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-badge-style]'), function (bBtn) {
            bBtn.addEventListener('click', function () {
                draftCardBadgeStyle = bBtn.getAttribute('data-vis-badge-style') || '';
                Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-badge-style]'), function (b) {
                    b.classList.toggle('is-active', b === bBtn);
                });
            });
        });
        var langSelectEl = m.modal.querySelector('#bfx-vis-lang-select');
        if (langSelectEl) {
            langSelectEl.addEventListener('change', function () {
                draftUiLanguage = normalizeUiLanguageCode(langSelectEl.value);
                applyVisualPresetAndDensity(draftPreset, draftDensity, draftUiScale, draftUiLanguage);
            });
        }
        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-hero-muted]'), function (haBtn) {
            haBtn.addEventListener('click', function () {
                draftHeroAudioMuted = haBtn.getAttribute('data-vis-hero-muted') !== '0';
                Array.prototype.forEach.call(m.modal.querySelectorAll('[data-vis-hero-muted]'), function (b) {
                    b.classList.toggle('is-active', b === haBtn);
                });
            });
        });

        var rowHostEl = m.modal.querySelector('#bfx-prof-home-rows-list');
        var liveTvOnNowAllowed = typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile();
        var rowTitleMap = {
            mymedia: 'My Media',
            latestmedia: 'Recently Added Media (by Library Order)',
            resumebook: 'Continue Reading',
            resumeaudio: 'Continue Listening',
            activerecordings: 'Active Recordings'
        };
        CANONICAL_HOME_ROW_SPECS.forEach(function (r) { rowTitleMap[r.id] = r.label; });
        var renderModalHomeRows = function (focusRowId, focusDir) {
            if (!rowHostEl) {
                return;
            }
            var shownOrder = draftRowOrder.filter(function (rid) {
                return (rid !== 'livetv' || liveTvOnNowAllowed) && (rid !== 'resumebook' || hasBooksAvailable);
            });
            rowHostEl.innerHTML = shownOrder.map(function (rid, idx) {
                var on = !draftRowHidden[rid];
                return ''
                    + '<div class="bfx-home-row-cust-item' + (on ? '' : ' is-hidden-row') + (focusRowId === rid ? ' is-moved' : '') + '" data-cust-row="' + escapeHtml(rid) + '">'
                    + '  <label class="bfx-home-row-cust-lbl">'
                    + '    <input type="checkbox" data-cust-row-cb="' + escapeHtml(rid) + '"' + (on ? ' checked' : '') + ' />'
                    + '    <span>' + escapeHtml(rowTitleMap[rid] || rid) + '</span>'
                    + '  </label>'
                    + '  <div class="bfx-home-row-cust-btns">'
                    + '    <button type="button" class="streamflix-ghost-btn bfx-home-row-move-btn" data-cust-move="-1" data-cust-id="' + escapeHtml(rid) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move row up" aria-label="Move up">' + icon('arrowUp') + '</button>'
                    + '    <button type="button" class="streamflix-ghost-btn bfx-home-row-move-btn" data-cust-move="1" data-cust-id="' + escapeHtml(rid) + '"' + (idx === shownOrder.length - 1 ? ' disabled' : '') + ' title="Move row down" aria-label="Move down">' + icon('arrowDown') + '</button>'
                    + '  </div>'
                    + '</div>';
            }).join('');
            Array.prototype.forEach.call(rowHostEl.querySelectorAll('input[data-cust-row-cb]'), function (cb) {
                cb.addEventListener('change', function () {
                    var rid = cb.getAttribute('data-cust-row-cb');
                    if (rid) {
                        if (cb.checked) { delete draftRowHidden[rid]; }
                        else { draftRowHidden[rid] = true; }
                        var rowEl = cb.closest ? cb.closest('.bfx-home-row-cust-item') : null;
                        if (rowEl) {
                            rowEl.classList.toggle('is-hidden-row', !cb.checked);
                        }
                    }
                });
            });
            Array.prototype.forEach.call(rowHostEl.querySelectorAll('button[data-cust-move]'), function (btn) {
                btn.addEventListener('click', function () {
                    var rid = btn.getAttribute('data-cust-id');
                    var dir = parseInt(btn.getAttribute('data-cust-move'), 10) || 0;
                    var curIdx = draftRowOrder.indexOf(rid);
                    var nextIdx = curIdx + dir;
                    while (nextIdx >= 0 && nextIdx < draftRowOrder.length && ((!liveTvOnNowAllowed && draftRowOrder[nextIdx] === 'livetv') || (!hasBooksAvailable && draftRowOrder[nextIdx] === 'resumebook'))) {
                        nextIdx += dir;
                    }
                    if (curIdx !== -1 && nextIdx >= 0 && nextIdx < draftRowOrder.length) {
                        var tmp = draftRowOrder[curIdx];
                        draftRowOrder[curIdx] = draftRowOrder[nextIdx];
                        draftRowOrder[nextIdx] = tmp;
                        renderModalHomeRows(rid, dir);
                    }
                });
            });
            if (focusRowId) {
                var nextBtn = rowHostEl.querySelector('button[data-cust-id="' + focusRowId + '"][data-cust-move="' + focusDir + '"]');
                if (!nextBtn || nextBtn.disabled) {
                    nextBtn = rowHostEl.querySelector('button[data-cust-id="' + focusRowId + '"]:not(:disabled)');
                }
                if (nextBtn) {
                    try { nextBtn.focus(); } catch (e) {}
                }
            }
        };
        renderModalHomeRows();

        var syncSettingsPageVisualPills = function (presetId, uiScaleId) {
            var pMap = { netflix: 'Netflix Classic', oled: 'OLED Pure Black', glass: 'Cinema Glass', midnight: 'Prime Midnight' };
            Array.prototype.forEach.call(document.querySelectorAll('[data-bfx-vis-preset-pill="1"]'), function (p) {
                p.textContent = pMap[presetId] || 'Netflix Classic';
            });
            Array.prototype.forEach.call(document.querySelectorAll('[data-bfx-quick-uiscale]'), function (b) {
                var val = b.getAttribute('data-bfx-quick-uiscale') === 'large' ? 'large' : 'standard';
                b.classList.toggle('is-active', val === uiScaleId);
            });
        };

        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-nav-act="cancel"]'), function (cBtn) {
            cBtn.addEventListener('click', function () {
                m.close(false);
            });
        });
        var resetBtn = m.modal.querySelector('[data-nav-act="reset"]');
        if (resetBtn) {
            resetBtn.addEventListener('click', function () {
                saveProfileNavPrefs(null);
                saveProfileHomeRowPrefs(null);
                saveProfileVisualPrefs(null);
                syncProfileUiPreferencesToServer({ resetToDefault: true });
                applyVisualPresetAndDensity();
                ensureHeaderWidgets();
                if (typeof syncMobileDockState === 'function') {
                    syncMobileDockState();
                }
                var effDefVis = getEffectiveVisualPrefs();
                syncSettingsPageVisualPills(effDefVis.preset, effDefVis.uiScale);
                m.close(true);
                if (document.getElementById('streamflix-cinema-hub')) {
                    renderCinemaHubContents();
                }
                showToast('Appearance, navigation & Home layout reset to server defaults.', 'info');
            });
        }
        var saveBtn = m.modal.querySelector('[data-nav-act="save"]');
        if (saveBtn) {
            saveBtn.addEventListener('click', function () {
                var nextHidden = builtIns
                    .map(function (b) { return b.id; })
                    .filter(function (bid) { return Boolean(draftNavHidden[bid]); });
                var nextLibs = eligibleViews
                    .filter(function (v) { return Boolean(draftNavLibChecked[normalizeGuid(v.Id)]); })
                    .map(function (v) { return v.Id; });
                var nextNavOrder = isDraftNavOrderCustom() ? draftNavOrder.slice(0, 64) : [];
                var nextHiddenRows = Object.keys(draftRowHidden).filter(function (k) { return Boolean(draftRowHidden[k]); });
                var srvCfg = state.config || {};
                var srvPreset = String(srvCfg.visualPreset || 'netflix').toLowerCase();
                var srvDensity = String(srvCfg.cardDensity || 'standard').toLowerCase();
                var srvScale = String(srvCfg.uiScale || 'standard').toLowerCase() === 'large' ? 'large' : 'standard';
                var srvLang = normalizeUiLanguageCode(srvCfg.uiLanguage || 'auto');
                var srvBadgeStyle = String(srvCfg.cardBadgeStyle || 'pills').toLowerCase();

                var presetOvr = draftPreset === srvPreset ? '' : draftPreset;
                var densityOvr = draftDensity === srvDensity ? '' : draftDensity;
                var scaleOvr = draftUiScale === srvScale ? '' : draftUiScale;
                var langOvr = draftUiLanguage === srvLang ? '' : draftUiLanguage;
                var badgeOvr = (!draftCardBadgeStyle || draftCardBadgeStyle === srvBadgeStyle) ? '' : draftCardBadgeStyle;
                var hasAnyVisOvr = Boolean(presetOvr || densityOvr || scaleOvr || langOvr || badgeOvr);

                saveProfileNavPrefs({
                    customized: true,
                    hiddenBuiltIns: nextHidden,
                    libraryIds: showLibsInNav ? nextLibs : (profPrefs && Array.isArray(profPrefs.libraryIds) ? profPrefs.libraryIds : undefined),
                    order: nextNavOrder
                });
                saveProfileHomeRowPrefs({
                    customized: true,
                    order: draftRowOrder.slice(),
                    hiddenRows: nextHiddenRows
                });
                saveProfileVisualPrefs(hasAnyVisOvr ? {
                    customized: true,
                    preset: presetOvr,
                    density: densityOvr,
                    uiScale: scaleOvr,
                    uiLanguage: langOvr,
                    cardBadgeStyle: badgeOvr
                } : null);
                syncProfileUiPreferencesToServer({
                    visualPreset: presetOvr,
                    cardDensity: densityOvr,
                    uiScale: scaleOvr,
                    uiLanguage: langOvr,
                    cardBadgeStyle: badgeOvr,
                    homeRowOrder: draftRowOrder.slice(),
                    homeHiddenRows: nextHiddenRows,
                    navHiddenBuiltIns: nextHidden,
                    navLibraryIds: showLibsInNav ? nextLibs : undefined,
                    navOrder: nextNavOrder,
                    navLibrariesConfigured: showLibsInNav
                });
                if (heroAudioServerAllowed) {
                    setHeroPreviewMutedPref(draftHeroAudioMuted, true);
                }
                state.smartCache = null;
                applyVisualPresetAndDensity();
                ensureHeaderWidgets();
                if (typeof syncMobileDockState === 'function') {
                    syncMobileDockState();
                }
                syncSettingsPageVisualPills(draftPreset, draftUiScale);
                m.close(true);
                if (document.getElementById('streamflix-cinema-hub')) {
                    renderCinemaHubContents();
                }
                showToast('Appearance & Home layout updated.', 'success');
            });
        }
        return m;
    }

    function findLibraryViewById(viewId) {
        var norm = normalizeGuid(viewId);
        if (!norm) {
            return null;
        }
        var views = getEligibleUserLibraryViews(state.hubData);
        for (var i = 0; i < views.length; i++) {
            if (normalizeGuid(views[i].Id) === norm) {
                return views[i];
            }
        }
        return null;
    }

    function resolveItemTypesForLibraryView(view) {
        var ct = String((view && view.CollectionType) || '').toLowerCase();
        var nm = String((view && view.Name) || '');
        if (ct === 'movies') {
            return 'Movie';
        }
        if (ct === 'tvshows') {
            return 'Series';
        }
        if (ct === 'books') {
            return 'Book';
        }
        if (ct === 'boxsets') {
            return 'BoxSet';
        }
        if (ct === 'photos' || (ct === 'homevideos' && /photo/i.test(nm))) {
            return 'Video,Photo,PhotoAlbum';
        }
        return 'Movie,Series,BoxSet,Video';
    }

    function ensureLibraryCategoryLoaded(view) {
        if (!view || !view.Id) {
            return null;
        }
        var norm = normalizeGuid(view.Id);
        if (!state.libraryViewData) {
            state.libraryViewData = {};
        }
        var existing = state.libraryViewData[norm];
        if (existing && (existing.loaded || existing.loading)) {
            return existing;
        }
        var auth = getJellyfinAuthContext();
        if (!auth || !auth.userId) {
            return null;
        }
        var entry = {
            id: view.Id,
            name: view.Name || 'Library',
            collectionType: String(view.CollectionType || '').toLowerCase(),
            itemTypes: resolveItemTypesForLibraryView(view),
            loading: true,
            loaded: false,
            items: [],
            recentItems: [],
            topRatedItems: [],
            heroItems: [],
            totalCount: 0
        };
        state.libraryViewData[norm] = entry;

        var uid = encodeURIComponent(auth.userId);
        var pid = encodeURIComponent(view.Id);
        var fields = 'Overview,Genres,PrimaryImageAspectRatio,DateCreated,ChildCount,Container,MediaStreams';
        var itemTypes = entry.itemTypes;

        var pRecent = fetchUserItems(uid, 'ParentId=' + pid + '&Recursive=true&IncludeItemTypes=' + encodeURIComponent(itemTypes) + '&Limit=60&SortBy=DateCreated,SortName&SortOrder=Descending&Fields=' + fields);
        var pRated = fetchUserItems(uid, 'ParentId=' + pid + '&Recursive=true&IncludeItemTypes=' + encodeURIComponent(itemTypes) + '&Limit=24&SortBy=CommunityRating,DateCreated&SortOrder=Descending&Fields=' + fields)
            .catch(function () { return { Items: [] }; });

        Promise.all([pRecent, pRated]).then(function (resList) {
            var kFilter = typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode : function (arr) { return arr || []; };
            var kidsActive = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
            var recentItems = kFilter((resList[0] && resList[0].Items) || []);
            var ratedItems = kFilter((resList[1] && resList[1].Items) || []).filter(function (it) {
                return (Number(it.CommunityRating) || 0) >= 6.8;
            });
            var rawTotal = Number(resList[0] && resList[0].TotalRecordCount) || 0;

            entry.items = dedupeMediaItems(recentItems.concat(ratedItems));
            entry.recentItems = recentItems.slice(0, 24);
            entry.topRatedItems = ratedItems.slice(0, 20);
            entry.heroItems = recentItems.filter(function (it) {
                return (Array.isArray(it.BackdropImageTags) && it.BackdropImageTags.length > 0)
                    || (it.ImageTags && it.ImageTags.Primary);
            }).slice(0, 12);
            entry.totalCount = kidsActive ? recentItems.length : Math.max(rawTotal, recentItems.length);
            entry.loading = false;
            entry.loaded = true;
            if (document.getElementById('streamflix-cinema-hub') && state.activeCategory === ('lib:' + view.Id)) {
                renderCinemaHubContents();
            }
        }).catch(function () {
            entry.loading = false;
            entry.loaded = true;
            if (document.getElementById('streamflix-cinema-hub') && state.activeCategory === ('lib:' + view.Id)) {
                renderCinemaHubContents();
            }
        });

        return entry;
    }

    function disconnectLibraryBrowserObserver() {
        if (state.libraryBrowserObserver) {
            try { state.libraryBrowserObserver.disconnect(); } catch (eObs) {}
            state.libraryBrowserObserver = null;
        }
    }

    function getLibraryBrowserSortSpec(sortKey) {
        for (var i = 0; i < LIBRARY_BROWSER_SORTS.length; i++) {
            if (LIBRARY_BROWSER_SORTS[i].key === sortKey) {
                return LIBRARY_BROWSER_SORTS[i];
            }
        }
        return LIBRARY_BROWSER_SORTS[0];
    }

    function openLibraryBrowser(opts) {
        opts = opts || {};
        disconnectLibraryBrowserObserver();
        state.browseFilter = null;
        state.libraryBrowser = {
            active: true,
            scopeKey: String(opts.scopeKey || 'movies'),
            title: String(opts.title || 'Library'),
            parentId: String(opts.parentId || ''),
            itemTypes: String(opts.itemTypes || 'Movie,Series'),
            sortKey: String(opts.initialSort || 'alpha_asc'),
            genre: String(opts.initialGenre || ''),
            yearFilter: '',
            watchState: 'all',
            officialRating: '',
            studioId: '',
            startLetter: '',
            items: [],
            totalCount: 0,
            startIndex: 0,
            hasMore: false,
            loading: true,
            loadingMore: false,
            facetsLoaded: false,
            genres: [],
            years: [],
            decades: [],
            officialRatings: [],
            studios: []
        };
        renderCinemaHubContents();
        loadLibraryBrowserFacets();
        fetchLibraryBrowserPage(true);
        try {
            var hubEl = document.getElementById('streamflix-cinema-hub');
            if (hubEl) {
                hubEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
            }
        } catch (eSc) {}
    }

    function closeLibraryBrowser() {
        disconnectLibraryBrowserObserver();
        state.libraryBrowser = null;
        renderCinemaHubContents();
    }

    function loadLibraryBrowserFacets() {
        var lb = state.libraryBrowser;
        var auth = getJellyfinAuthContext();
        if (!lb || !auth || !auth.userId) {
            return;
        }
        var uid = encodeURIComponent(auth.userId);
        var qsBase = 'userId=' + uid
            + (lb.parentId ? ('&parentId=' + encodeURIComponent(lb.parentId)) : '')
            + (lb.itemTypes ? ('&includeItemTypes=' + encodeURIComponent(lb.itemTypes)) : '');

        var pFilters = apiFetch('/Items/Filters?' + qsBase).catch(function () { return null; });
        var pStudios = apiFetch('/Studios?userId=' + uid
            + (lb.parentId ? ('&parentId=' + encodeURIComponent(lb.parentId)) : '')
            + (lb.itemTypes ? ('&includeItemTypes=' + encodeURIComponent(lb.itemTypes)) : '')
            + '&Recursive=true&SortBy=SortName&SortOrder=Ascending&Limit=100')
            .catch(function () { return null; });

        Promise.all([pFilters, pStudios]).then(function (resArr) {
            if (!state.libraryBrowser || state.libraryBrowser !== lb) {
                return;
            }
            var fData = resArr[0] || {};
            var sData = resArr[1] || {};

            var genres = Array.isArray(fData.Genres) ? fData.Genres.filter(Boolean) : [];
            if (!genres.length) {
                var gSeen = {};
                var d = state.hubData || {};
                var genreFallbackPool = lb.itemTypes === 'Book'
                    ? (d.allBooks || [])
                    : [].concat(d.allMovies || [], d.allSeries || []);
                genreFallbackPool.forEach(function (it) {
                    (it.Genres || []).forEach(function (g) {
                        var gc = String(g || '').trim();
                        if (gc && !gSeen[gc]) {
                            gSeen[gc] = true;
                            genres.push(gc);
                        }
                    });
                });
                genres.sort();
            }

            var rawYears = Array.isArray(fData.Years)
                ? fData.Years.map(function (y) { return Number(y); }).filter(function (y) { return y > 1880 && y < 2100; })
                : [];
            rawYears.sort(function (a, b) { return b - a; });
            var decSeen = {};
            var decades = [];
            rawYears.forEach(function (y) {
                var dec = Math.floor(y / 10) * 10;
                if (!decSeen[dec]) {
                    decSeen[dec] = true;
                    decades.push(dec);
                }
            });

            var ratings = Array.isArray(fData.OfficialRatings) ? fData.OfficialRatings.filter(Boolean) : [];
            var ratingGroupsMap = {};
            var ratingGroups = [];
            ratings.forEach(function (rawR) {
                var rawStr = String(rawR || '').trim();
                if (!rawStr) { return; }
                var lbl = formatOfficialRating(rawStr);
                if (!lbl) { return; }
                var key = lbl.toUpperCase();
                if (!ratingGroupsMap[key]) {
                    ratingGroupsMap[key] = { label: lbl, rawValues: [] };
                    ratingGroups.push(ratingGroupsMap[key]);
                }
                if (ratingGroupsMap[key].rawValues.indexOf(rawStr) === -1) {
                    ratingGroupsMap[key].rawValues.push(rawStr);
                }
            });
            ratingGroups.sort(function (a, b) {
                var oa = getOfficialRatingSortRank(a.label);
                var ob = getOfficialRatingSortRank(b.label);
                if (oa !== ob) { return oa - ob; }
                return a.label.localeCompare(b.label);
            });
            var studios = Array.isArray(sData.Items)
                ? sData.Items.filter(function (st) { return st && st.Id && st.Name; }).map(function (st) {
                    return { id: String(st.Id), name: String(st.Name) };
                })
                : [];

            lb.genres = genres;
            lb.years = rawYears;
            lb.decades = decades;
            lb.officialRatings = ratingGroups;
            if (lb.officialRating && !ratingGroupsMap[lb.officialRating.toUpperCase()]) {
                lb.officialRating = '';
            }
            lb.studios = studios;
            lb.facetsLoaded = true;
            syncLibraryBrowserSelectOptionsInPlace();
        });
    }

    function expandYearFilterToCsv(yearFilter) {
        var val = String(yearFilter || '').trim();
        if (!val) {
            return '';
        }
        if (val.indexOf('decade:') === 0) {
            var start = parseInt(val.slice(7), 10);
            if (!isNaN(start) && start >= 1900 && start <= 2100) {
                var yrs = [];
                for (var y = start; y < start + 10; y++) {
                    yrs.push(String(y));
                }
                return yrs.join(',');
            }
            return '';
        }
        return /^\d{4}$/.test(val) ? val : '';
    }

    function fetchLibraryBrowserPage(reset) {
        var lb = state.libraryBrowser;
        if (!lb || !lb.active) {
            return;
        }
        var auth = getJellyfinAuthContext();
        if (!auth || !auth.userId) {
            lb.loading = false;
            lb.loadingMore = false;
            renderCinemaHubContents();
            return;
        }
        if (!reset && (lb.loading || lb.loadingMore || !lb.hasMore)) {
            return;
        }

        var reqId = (state.libraryBrowserSeq = (state.libraryBrowserSeq || 0) + 1);
        var startIdx = reset ? 0 : lb.startIndex;
        if (reset) {
            disconnectLibraryBrowserObserver();
            lb.loading = true;
            lb.loadingMore = false;
            lb.items = [];
            lb.startIndex = 0;
            lb.hasMore = false;
            renderCinemaHubContents();
        } else {
            lb.loadingMore = true;
            updateLibraryBrowserFooterInPlace();
        }

        var uid = encodeURIComponent(auth.userId);
        var sortSpec = getLibraryBrowserSortSpec(lb.sortKey);
        var fields = 'Overview,Genres,PrimaryImageAspectRatio,DateCreated,ChildCount,OfficialRating,RunTimeTicks,ProductionYear,CommunityRating,Container,MediaStreams';
        var params = [
            'Recursive=true',
            'StartIndex=' + startIdx,
            'Limit=' + LIBRARY_BROWSER_PAGE_SIZE,
            'SortBy=' + encodeURIComponent(sortSpec.sortBy),
            'SortOrder=' + encodeURIComponent(sortSpec.sortOrder),
            'Fields=' + fields
        ];
        if (lb.parentId) {
            params.push('ParentId=' + encodeURIComponent(lb.parentId));
        }
        if (lb.itemTypes) {
            params.push('IncludeItemTypes=' + encodeURIComponent(lb.itemTypes));
        }
        if (lb.genre) {
            params.push('Genres=' + encodeURIComponent(lb.genre));
        }
        var yearsCsv = expandYearFilterToCsv(lb.yearFilter);
        if (yearsCsv) {
            params.push('Years=' + encodeURIComponent(yearsCsv));
        }
        var jfFilters = [];
        if (lb.watchState === 'unplayed') {
            jfFilters.push('IsUnplayed');
        } else if (lb.watchState === 'played') {
            jfFilters.push('IsPlayed');
        } else if (lb.watchState === 'favorites') {
            jfFilters.push('IsFavorite');
        } else if (lb.watchState === 'resumable') {
            jfFilters.push('IsResumable');
        }
        if (jfFilters.length > 0) {
            params.push('Filters=' + jfFilters.join(','));
        }
        if (lb.officialRating) {
            var matchedGroup = null;
            var rGroups = Array.isArray(lb.officialRatings) ? lb.officialRatings : [];
            for (var rgIdx = 0; rgIdx < rGroups.length; rgIdx++) {
                var grp = rGroups[rgIdx];
                if (grp && typeof grp === 'object' && grp.label === lb.officialRating) {
                    matchedGroup = grp;
                    break;
                }
            }
            var rawRatingParam = (matchedGroup && Array.isArray(matchedGroup.rawValues) && matchedGroup.rawValues.length)
                ? matchedGroup.rawValues.join('|')
                : lb.officialRating;
            params.push('OfficialRatings=' + encodeURIComponent(rawRatingParam));
        }
        if (lb.studioId) {
            params.push('StudioIds=' + encodeURIComponent(lb.studioId));
        }
        if (lb.startLetter === '#') {
            params.push('NameLessThan=A');
        } else if (/^[A-Z]$/.test(lb.startLetter)) {
            params.push('NameStartsWith=' + lb.startLetter);
        }

        fetchUserItems(uid, params.join('&')).then(function (res) {
            if (state.libraryBrowserSeq !== reqId || state.libraryBrowser !== lb) {
                return;
            }
            var rawPage = (res && Array.isArray(res.Items)) ? res.Items : [];
            var kFilter = typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode : function (arr) { return arr || []; };
            var kidsActive = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
            var filteredPage = kFilter(rawPage);
            var apiTotal = Number(res && res.TotalRecordCount) || 0;

            lb.startIndex = startIdx + rawPage.length;
            lb.loading = false;
            lb.loadingMore = false;

            if (reset) {
                lb.items = filteredPage;
            } else {
                var existingSeen = {};
                lb.items.forEach(function (it) {
                    if (it && it.Id) {
                        existingSeen[normalizeGuid(it.Id)] = true;
                    }
                });
                var newlyAdded = [];
                filteredPage.forEach(function (it) {
                    if (it && it.Id && !existingSeen[normalizeGuid(it.Id)]) {
                        existingSeen[normalizeGuid(it.Id)] = true;
                        lb.items.push(it);
                        newlyAdded.push(it);
                    }
                });
                lb.totalCount = kidsActive
                    ? (rawPage.length < LIBRARY_BROWSER_PAGE_SIZE ? lb.items.length : Math.max(apiTotal, lb.items.length))
                    : Math.max(apiTotal, lb.items.length);
                lb.hasMore = rawPage.length >= LIBRARY_BROWSER_PAGE_SIZE && lb.startIndex < Math.max(apiTotal, lb.startIndex);
                appendLibraryBrowserCardsInPlace(newlyAdded);
                return;
            }

            lb.totalCount = kidsActive
                ? (rawPage.length < LIBRARY_BROWSER_PAGE_SIZE ? lb.items.length : Math.max(apiTotal, lb.items.length))
                : Math.max(apiTotal, lb.items.length);
            lb.hasMore = rawPage.length >= LIBRARY_BROWSER_PAGE_SIZE && lb.startIndex < Math.max(apiTotal, lb.startIndex);
            renderCinemaHubContents();
        }).catch(function () {
            if (state.libraryBrowserSeq !== reqId || state.libraryBrowser !== lb) {
                return;
            }
            lb.loading = false;
            lb.loadingMore = false;
            lb.hasMore = false;
            if (reset) {
                renderCinemaHubContents();
            } else {
                updateLibraryBrowserFooterInPlace();
            }
        });
    }

    function hasActiveLibraryBrowserFilter(lb) {
        if (!lb) {
            return false;
        }
        return Boolean(lb.genre || lb.yearFilter || (lb.watchState && lb.watchState !== 'all') || lb.officialRating || lb.studioId || lb.startLetter);
    }

    function buildLibraryBrowserSelectOptionsHtml(lb) {
        var genreOpts = '<option value="">All Genres</option>' + (lb.genres || []).map(function (g) {
            return '<option value="' + escapeHtml(g) + '"' + (lb.genre === g ? ' selected' : '') + '>' + escapeHtml(g) + '</option>';
        }).join('');

        var yearOpts = '<option value="">Any Year</option>';
        if (lb.decades && lb.decades.length > 0) {
            yearOpts += '<optgroup label="Decades">' + lb.decades.map(function (dec) {
                var dVal = 'decade:' + dec;
                return '<option value="' + dVal + '"' + (lb.yearFilter === dVal ? ' selected' : '') + '>' + dec + 's</option>';
            }).join('') + '</optgroup>';
        }
        if (lb.years && lb.years.length > 0) {
            yearOpts += '<optgroup label="Release Year">' + lb.years.map(function (yr) {
                var yVal = String(yr);
                return '<option value="' + yVal + '"' + (lb.yearFilter === yVal ? ' selected' : '') + '>' + yVal + '</option>';
            }).join('') + '</optgroup>';
        }

        var ratingOpts = '<option value="">Any Rating</option>' + (lb.officialRatings || []).map(function (r) {
            var lbl = (r && typeof r === 'object') ? r.label : (formatOfficialRating(r) || String(r || ''));
            return '<option value="' + escapeHtml(lbl) + '"' + (lb.officialRating === lbl ? ' selected' : '') + '>' + escapeHtml(lbl) + '</option>';
        }).join('');

        var isBookBrowser = lb.itemTypes === 'Book';
        var studioOpts = '<option value="">' + (isBookBrowser ? 'All Publishers' : 'All Studios') + '</option>' + (lb.studios || []).map(function (st) {
            return '<option value="' + escapeHtml(st.id) + '"' + (lb.studioId === st.id ? ' selected' : '') + '>' + escapeHtml(st.name) + '</option>';
        }).join('');

        return {
            genreOpts: genreOpts,
            yearOpts: yearOpts,
            ratingOpts: ratingOpts,
            studioOpts: studioOpts
        };
    }

    function syncLibraryBrowserSelectOptionsInPlace() {
        var lb = state.libraryBrowser;
        if (!lb) {
            return;
        }
        var built = buildLibraryBrowserSelectOptionsHtml(lb);
        var gSel = document.getElementById('bfx-lb-genre');
        if (gSel) { gSel.innerHTML = built.genreOpts; }
        var ySel = document.getElementById('bfx-lb-year');
        if (ySel) { ySel.innerHTML = built.yearOpts; }
        var rSel = document.getElementById('bfx-lb-rating');
        if (rSel) { rSel.innerHTML = built.ratingOpts; }
        var rWrap = document.getElementById('bfx-lb-rating-wrap');
        if (rWrap && lb.itemTypes === 'Book') {
            rWrap.style.display = (lb.officialRatings && lb.officialRatings.length > 0) ? '' : 'none';
        }
        var stSel = document.getElementById('bfx-lb-studio');
        if (stSel) { stSel.innerHTML = built.studioOpts; }
        var stWrap = document.getElementById('bfx-lb-studio-wrap');
        if (stWrap) {
            stWrap.style.display = (lb.studios && lb.studios.length > 0) ? '' : 'none';
        }
    }

    function buildLibraryBrowserFooterHtml(lb) {
        if (!lb || lb.loading || !lb.items.length) {
            return '';
        }
        var shown = lb.items.length;
        var total = Math.max(lb.totalCount || 0, shown);
        var noun = lb.itemTypes === 'Book' ? 'books' : 'titles';
        var moreLabel = lb.itemTypes === 'Book' ? 'Load More Books' : 'Load More Titles';
        return ''
            + '<div class="bfx-lb-footer" id="bfx-lb-footer">'
            + '  <div class="bfx-lb-progress-text" id="bfx-lb-status">Showing <strong>' + shown + '</strong> of <strong>' + total + '</strong> ' + noun + '</div>'
            + (lb.hasMore
                ? ('  <button type="button" class="streamflix-ghost-btn bfx-lb-more-btn" id="bfx-lb-more-btn"' + (lb.loadingMore ? ' disabled' : '') + '>'
                    + (lb.loadingMore ? '<span class="bfx-mini-ring"></span><span>Loading more…</span>' : '<span>' + moreLabel + '</span>')
                    + '</button>'
                    + '  <div class="bfx-lb-sentinel" id="bfx-lb-sentinel" aria-hidden="true"></div>')
                : '')
            + '</div>';
    }

    function updateLibraryBrowserFooterInPlace() {
        var lb = state.libraryBrowser;
        var host = document.getElementById('bfx-lb-footer-wrap');
        if (!lb || !host) {
            return;
        }
        host.innerHTML = buildLibraryBrowserFooterHtml(lb);
        var moreBtn = document.getElementById('bfx-lb-more-btn');
        if (moreBtn) {
            moreBtn.addEventListener('click', function () {
                fetchLibraryBrowserPage(false);
            });
        }
        connectLibraryBrowserInfiniteScroll();
    }

    function appendLibraryBrowserCardsInPlace(newItems) {
        var lb = state.libraryBrowser;
        var grid = document.getElementById('bfx-lb-grid');
        if (!lb || !grid) {
            renderCinemaHubContents();
            return;
        }
        if (newItems && newItems.length > 0) {
            var tempWrap = document.createElement('div');
            tempWrap.innerHTML = newItems.map(buildPosterCardHtml).join('');
            bindInteractiveCardsInContainer(tempWrap, newItems, null);
            while (tempWrap.firstChild) {
                grid.appendChild(tempWrap.firstChild);
            }
        }
        var countBadge = document.getElementById('bfx-lb-total-badge');
        if (countBadge) {
            countBadge.textContent = String(lb.totalCount || lb.items.length);
        }
        updateLibraryBrowserFooterInPlace();
    }

    function connectLibraryBrowserInfiniteScroll() {
        disconnectLibraryBrowserObserver();
        var lb = state.libraryBrowser;
        if (!lb || !lb.hasMore || lb.loading || lb.loadingMore || typeof IntersectionObserver === 'undefined') {
            return;
        }
        var sentinel = document.getElementById('bfx-lb-sentinel');
        if (!sentinel) {
            return;
        }
        state.libraryBrowserObserver = new IntersectionObserver(function (entries) {
            for (var i = 0; i < entries.length; i++) {
                if (entries[i].isIntersecting) {
                    fetchLibraryBrowserPage(false);
                    break;
                }
            }
        }, { rootMargin: '650px 0px' });
        state.libraryBrowserObserver.observe(sentinel);
    }

    function buildLibraryBrowserHtml(lb) {
        var isBookBrowser = lb.itemTypes === 'Book';
        var sortList = isBookBrowser
            ? LIBRARY_BROWSER_SORTS.filter(function (s) {
                return s.key !== 'critic_desc' && s.key !== 'runtime_desc' && s.key !== 'runtime_asc';
            })
            : LIBRARY_BROWSER_SORTS;
        var sortOpts = sortList.map(function (s) {
            return '<option value="' + s.key + '"' + (lb.sortKey === s.key ? ' selected' : '') + '>' + escapeHtml(s.label) + '</option>';
        }).join('');
        var watchOpts = (isBookBrowser
            ? [
                { val: 'all', label: 'All Reading States' },
                { val: 'unplayed', label: 'Unread' },
                { val: 'played', label: 'Read' },
                { val: 'favorites', label: 'Favorites (My List)' },
                { val: 'resumable', label: 'Continue Reading' }
            ]
            : [
                { val: 'all', label: 'All Watch States' },
                { val: 'unplayed', label: 'Unwatched' },
                { val: 'played', label: 'Watched' },
                { val: 'favorites', label: 'Favorites (My List)' },
                { val: 'resumable', label: 'Continue Watching' }
            ]).map(function (w) {
            return '<option value="' + w.val + '"' + (lb.watchState === w.val ? ' selected' : '') + '>' + w.label + '</option>';
        }).join('');

        var selHtml = buildLibraryBrowserSelectOptionsHtml(lb);
        var letters = [''].concat(['#'], 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
        var alphaHtml = letters.map(function (ch) {
            var label = ch === '' ? 'All' : ch;
            var active = lb.startLetter === ch;
            return '<button type="button" class="bfx-lb-alpha-btn' + (active ? ' active' : '') + '" data-lb-letter="' + escapeHtml(ch) + '">' + escapeHtml(label) + '</button>';
        }).join('');

        var hasFilters = hasActiveLibraryBrowserFilter(lb);
        var countVal = !lb.loading ? (lb.totalCount || lb.items.length) : null;

        return ''
            + '<section class="streamflix-row streamflix-row-grid bfx-lib-browser" data-row-id="library-browser">'
            + '  <div class="bfx-lb-header">'
            + '    <div class="bfx-lb-title-wrap">'
            + '      <span class="streamflix-filter-kicker">Full Catalog Browser</span>'
            + '      <h2 class="streamflix-row-title">' + escapeHtml(lb.title)
            + (countVal !== null ? '<span class="streamflix-row-count" id="bfx-lb-total-badge">' + countVal + '</span>' : '')
            + '      </h2>'
            + '    </div>'
            + '    <div class="bfx-lb-header-actions">'
            + (hasFilters ? '<button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-lb-reset-filters">' + icon('refresh') + '<span>Reset Filters</span></button>' : '')
            + '      <button type="button" class="streamflix-ghost-btn streamflix-filter-clear-btn" id="bfx-lb-close-btn">' + icon('chevronLeft') + '<span>Back to Featured</span></button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-lb-toolbar" role="region" aria-label="Sort and filter library">'
            + '    <label class="bfx-lb-control"><span class="bfx-lb-control-lbl">Sort</span><select id="bfx-lb-sort" class="bfx-lb-select">' + sortOpts + '</select></label>'
            + '    <label class="bfx-lb-control"><span class="bfx-lb-control-lbl">Genre</span><select id="bfx-lb-genre" class="bfx-lb-select">' + selHtml.genreOpts + '</select></label>'
            + '    <label class="bfx-lb-control"><span class="bfx-lb-control-lbl">Year</span><select id="bfx-lb-year" class="bfx-lb-select">' + selHtml.yearOpts + '</select></label>'
            + '    <label class="bfx-lb-control"><span class="bfx-lb-control-lbl">Status</span><select id="bfx-lb-watch" class="bfx-lb-select">' + watchOpts + '</select></label>'
            + '    <label class="bfx-lb-control" id="bfx-lb-rating-wrap" style="' + ((isBookBrowser && !(lb.officialRatings && lb.officialRatings.length > 0)) ? 'display:none;' : '') + '"><span class="bfx-lb-control-lbl">Rating</span><select id="bfx-lb-rating" class="bfx-lb-select">' + selHtml.ratingOpts + '</select></label>'
            + '    <label class="bfx-lb-control" id="bfx-lb-studio-wrap" style="' + ((lb.studios && lb.studios.length > 0) ? '' : 'display:none;') + '"><span class="bfx-lb-control-lbl">' + (isBookBrowser ? 'Publisher' : 'Studio') + '</span><select id="bfx-lb-studio" class="bfx-lb-select">' + selHtml.studioOpts + '</select></label>'
            + '  </div>'
            + '  <div class="bfx-lb-alpha-bar" role="navigation" aria-label="Jump by first letter">' + alphaHtml + '</div>'
            + (lb.loading
                ? '  <div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading catalog…</span></div>'
                : (lb.items.length > 0
                    ? '  <div class="streamflix-grid bfx-lib-browser-grid" id="bfx-lb-grid">' + lb.items.map(buildPosterCardHtml).join('') + '</div>'
                    : buildEmptyStateHtml(isBookBrowser ? 'book' : 'film', isBookBrowser ? 'No matching books' : 'No matching titles', hasFilters ? 'Try adjusting or resetting your active filters above.' : 'This library doesn\'t have any matching items yet.')))
            + '  <div id="bfx-lb-footer-wrap">' + buildLibraryBrowserFooterHtml(lb) + '</div>'
            + '</section>';
    }

    function bindLibraryBrowserInteractive(rowsScope) {
        var lb = state.libraryBrowser;
        if (!lb || !rowsScope) {
            return;
        }
        var closeBtn = rowsScope.querySelector('#bfx-lb-close-btn');
        if (closeBtn) {
            closeBtn.addEventListener('click', closeLibraryBrowser);
        }
        var resetBtn = rowsScope.querySelector('#bfx-lb-reset-filters');
        if (resetBtn) {
            resetBtn.addEventListener('click', function () {
                lb.genre = '';
                lb.yearFilter = '';
                lb.watchState = 'all';
                lb.officialRating = '';
                lb.studioId = '';
                lb.startLetter = '';
                fetchLibraryBrowserPage(true);
            });
        }
        var bindSel = function (id, prop) {
            var el = rowsScope.querySelector('#' + id);
            if (el) {
                el.addEventListener('change', function () {
                    lb[prop] = el.value || '';
                    fetchLibraryBrowserPage(true);
                });
            }
        };
        bindSel('bfx-lb-sort', 'sortKey');
        bindSel('bfx-lb-genre', 'genre');
        bindSel('bfx-lb-year', 'yearFilter');
        bindSel('bfx-lb-watch', 'watchState');
        bindSel('bfx-lb-rating', 'officialRating');
        bindSel('bfx-lb-studio', 'studioId');

        Array.prototype.forEach.call(rowsScope.querySelectorAll('[data-lb-letter]'), function (btn) {
            btn.addEventListener('click', function () {
                var picked = btn.getAttribute('data-lb-letter') || '';
                lb.startLetter = (lb.startLetter === picked && picked !== '') ? '' : picked;
                if (lb.startLetter && lb.sortKey.indexOf('alpha_') !== 0) {
                    lb.sortKey = 'alpha_asc';
                }
                fetchLibraryBrowserPage(true);
            });
        });

        var moreBtn = rowsScope.querySelector('#bfx-lb-more-btn');
        if (moreBtn) {
            moreBtn.addEventListener('click', function () {
                fetchLibraryBrowserPage(false);
            });
        }
        connectLibraryBrowserInfiniteScroll();
    }

    function buildBrowseCatalogBtnHtml(scopeKey, title, parentId, itemTypes, totalCount, isFooter) {
        var countLabel = totalCount > 0 ? ('All ' + totalCount + ' ') : 'Full ';
        var label = isFooter
            ? ('Browse ' + countLabel + 'Titles with Sort & Filter')
            : ('Browse All' + (totalCount > 0 ? (' (' + totalCount + ')') : '') + ' · Sort & Filter');
        return '<button type="button" class="' + (isFooter ? 'streamflix-btn-primary bfx-browse-all-footer-btn' : 'streamflix-ghost-btn bfx-browse-all-hdr-btn') + '"'
            + ' data-open-lib-browser="1"'
            + ' data-lb-scope="' + escapeHtml(scopeKey) + '"'
            + ' data-lb-title="' + escapeHtml(title) + '"'
            + ' data-lb-parent="' + escapeHtml(parentId || '') + '"'
            + ' data-lb-types="' + escapeHtml(itemTypes || 'Movie,Series') + '">'
            + icon('sliders') + '<span>' + escapeHtml(label) + '</span>'
            + '</button>';
    }

    function ensureHotTabExtraLoaded() {
        var auth = getJellyfinAuthContext();
        if (!auth || !auth.userId || !auth.token) {
            return;
        }
        var cacheKey = normalizeGuid(auth.userId) + ':' + ((state.activeProfile && state.activeProfile.id) || '');
        if (!state.hotTabExtra) {
            state.hotTabExtra = { loading: false, loadedForUser: '', upcomingEpisodes: [], seerrComingSoon: [] };
        }
        if (state.hotTabExtra.loading || state.hotTabExtra.loadedForUser === cacheKey) {
            return;
        }
        state.hotTabExtra.loading = true;
        var uid = encodeURIComponent(auth.userId);
        var pUpcoming = apiFetch('/Shows/Upcoming?userId=' + uid + '&Limit=18&Fields=Overview,PrimaryImageAspectRatio')
            .then(function (r) { return (r && Array.isArray(r.Items)) ? r.Items : []; })
            .catch(function () { return []; });

        var seerrOk = isCurrentProfileSeerrAllowed();
        var pid = (state.activeProfile && state.activeProfile.id) || '';
        var pSeerrReqs = seerrOk
            ? apiFetch('/StreamFlix/Seerr/Requests?profileId=' + encodeURIComponent(pid))
                .then(function (r) { return (r && Array.isArray(r.requests)) ? r.requests : []; })
                .catch(function () { return []; })
            : Promise.resolve([]);

        Promise.all([pUpcoming, pSeerrReqs]).then(function (arr) {
            var kFilter = typeof filterItemsForKidsMode === 'function' ? filterItemsForKidsMode : function (x) { return x || []; };
            state.hotTabExtra.upcomingEpisodes = kFilter(arr[0] || []);
            state.hotTabExtra.seerrComingSoon = (arr[1] || []).filter(function (req) {
                var st = Number(req && req.mediaStatus) || 0;
                return req && req.tmdbId && req.title && st !== 5 && st !== 6 && !req.jellyfinMediaId;
            }).slice(0, 18);
            state.hotTabExtra.loading = false;
            state.hotTabExtra.loadedForUser = cacheKey;
            if (document.getElementById('streamflix-cinema-hub') && state.activeCategory === 'hot') {
                renderCinemaHubContents();
            }
        }).catch(function () {
            state.hotTabExtra.loading = false;
            state.hotTabExtra.loadedForUser = cacheKey;
        });
    }

    function buildUpcomingEpisodeWideCardHtml(ep) {
        var backdropUrl = getItemBackdropUrl(ep, 640);
        var title = ep.SeriesName || ep.Name || 'Upcoming Episode';
        var airLabel = '';
        if (ep.PremiereDate) {
            var ms = Date.parse(ep.PremiereDate);
            if (!isNaN(ms)) {
                try {
                    airLabel = 'Airs ' + new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                } catch (eD) {}
            }
        }
        var epCode = 'S' + (ep.ParentIndexNumber || 1) + ':E' + (ep.IndexNumber || 1);
        var sub = [airLabel, epCode, ep.Name].filter(Boolean).join(' · ');
        return ''
            + '<div class="streamflix-wide-card" data-item-id="' + escapeHtml(ep.SeriesId || ep.Id) + '" tabindex="0" role="button" aria-label="' + escapeHtml(title + ' ' + sub) + '">'
            + '  <div class="streamflix-wide-img-wrap">'
            + '    <div class="streamflix-card-fallback">' + escapeHtml(title) + '</div>'
            + '    <img class="streamflix-wide-img" loading="lazy" src="' + escapeHtml(backdropUrl) + '" alt="" data-bfx-img="fade" />'
            + '    <div class="streamflix-wide-scrim"></div>'
            + (airLabel ? '    <span class="streamflix-card-flag" style="top:10px;left:10px;">' + escapeHtml(airLabel) + '</span>' : '')
            + '    <div class="streamflix-wide-caption">'
            + '      <div class="streamflix-wide-title">' + escapeHtml(title) + '</div>'
            + '      <div class="streamflix-wide-sub">' + escapeHtml(sub) + '</div>'
            + '    </div>'
            + '  </div>'
            + '</div>';
    }

    /* ----------------------------------------------------------------------
       Opt-In Live TV Hub (Channels, On Now, Favorites, Recordings & EPG Link)
       ---------------------------------------------------------------------- */