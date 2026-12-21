/* StreamFlix Client (11b/14) — Admin Manage Media Tools (edit metadata, identify, refresh, media info, delete) */
    /* ----------------------------------------------------------------------
       7b. "Manage Media" menu — StreamFlix-styled equivalents of Jellyfin's
           native item context menu actions, driven by the Jellyfin REST API.
       ---------------------------------------------------------------------- */
    function canManageMediaItems() {
        if (isGuestPassSession()) {
            return false;
        }
        if (typeof isActiveProfileAdmin === 'function') {
            return isActiveProfileAdmin();
        }
        var active = state.activeProfile;
        if (!active || active.isKids) {
            return false;
        }
        var serverProfile = active.id && typeof findProfileById === 'function' ? findProfileById(active.id) : null;
        return Boolean(serverProfile ? serverProfile.isAdmin : active.isAdmin);
    }

    function getCachedCurrentUserPolicy(policyKey, onLoaded) {
        var uid = getActiveUserId();
        var normUid = uid ? normalizeGuid(uid) : '';
        var pick = function (obj, key) {
            var camel = key.charAt(0).toLowerCase() + key.slice(1);
            return obj ? (obj[key] !== undefined ? obj[key] : obj[camel]) : undefined;
        };
        var extractPolicy = function (u) {
            if (!u || typeof u !== 'object') {
                return null;
            }
            var pol = u.Policy || u.policy || null;
            var cfg = u.Configuration || u.configuration || null;
            if (!pol && !cfg) {
                return null;
            }
            var dl = pick(pol, 'EnableContentDownloading');
            var subs = pick(pol, 'EnableSubtitleManagement');
            var lang = pick(cfg, 'SubtitleLanguagePreference');
            return {
                EnableContentDownloading: typeof dl === 'boolean' ? dl : null,
                EnableSubtitleManagement: typeof subs === 'boolean' ? subs : null,
                SubtitleLanguagePreference: typeof lang === 'string' ? lang : null
            };
        };
        // Only trust an in-memory user object that belongs to the active user and answers the requested permission.
        var fromOwnUser = function (u) {
            if (!normUid || !u || normalizeGuid(u.Id || u.id) !== normUid) {
                return null;
            }
            var parsed = extractPolicy(u);
            var answers = parsed && (policyKey
                ? parsed[policyKey] !== null
                : (parsed.EnableContentDownloading !== null && parsed.EnableSubtitleManagement !== null));
            return answers ? parsed : null;
        };
        var active = state.activeProfile;
        var fromActive = active && fromOwnUser(active.user);
        if (fromActive) {
            return fromActive;
        }
        var ac = typeof resolveActiveApiClient === 'function' ? resolveActiveApiClient() : window.ApiClient;
        var fromAc = ac && fromOwnUser(ac._currentUser);
        if (fromAc) {
            return fromAc;
        }
        if (normUid && state.userPolicyCache && state.userPolicyCache[normUid]) {
            return state.userPolicyCache[normUid];
        }
        if (normUid && getActiveToken()) {
            state.userPolicyCache = state.userPolicyCache || {};
            state.userPolicyPending = state.userPolicyPending || {};
            if (typeof onLoaded === 'function') {
                state.userPolicyCallbacks = state.userPolicyCallbacks || {};
                state.userPolicyCallbacks[normUid] = state.userPolicyCallbacks[normUid] || [];
                state.userPolicyCallbacks[normUid].push(onLoaded);
            }
            if (!state.userPolicyPending[normUid]) {
                state.userPolicyPending[normUid] = true;
                apiFetch('/Users/' + encodeURIComponent(uid)).then(function (u) {
                    var parsed = extractPolicy(u);
                    if (parsed) {
                        state.userPolicyCache[normUid] = parsed;
                        if (parsed.EnableContentDownloading !== null) {
                            state.userDownloadPermCache = state.userDownloadPermCache || {};
                            state.userDownloadPermCache[normUid] = parsed.EnableContentDownloading;
                        }
                    }
                }).catch(function () {}).then(function () {
                    delete state.userPolicyPending[normUid];
                    var cbs = (state.userPolicyCallbacks && state.userPolicyCallbacks[normUid]) || [];
                    if (state.userPolicyCallbacks) {
                        delete state.userPolicyCallbacks[normUid];
                    }
                    var cached = state.userPolicyCache[normUid] || null;
                    cbs.forEach(function (fn) {
                        try { fn(cached); } catch (eCb) {}
                    });
                });
            }
        }
        return null;
    }

    function currentUserHasDownloadPermission() {
        if (isGuestPassSession() || (typeof isKidsProfileActive === 'function' && isKidsProfileActive())) {
            return false;
        }
        if (canManageMediaItems()) {
            return true;
        }
        var uid = getActiveUserId();
        if (uid && state.userDownloadPermCache && typeof state.userDownloadPermCache[normalizeGuid(uid)] === 'boolean') {
            return state.userDownloadPermCache[normalizeGuid(uid)];
        }
        var pol = getCachedCurrentUserPolicy('EnableContentDownloading');
        return Boolean(pol && pol.EnableContentDownloading === true);
    }

    function canManageSubtitlesForItem(item, onPolicyLoaded) {
        if (!item || !item.Id) {
            return false;
        }
        if (isGuestPassSession() || (typeof isKidsProfileActive === 'function' && isKidsProfileActive())) {
            return false;
        }
        if (item.LocationType === 'Virtual') {
            return false;
        }
        var t = String(item.Type || '');
        if (t !== 'Movie' && t !== 'Episode' && t !== 'Video' && t !== 'MusicVideo') {
            return false;
        }
        if (canManageMediaItems()) {
            return true;
        }
        var pol = getCachedCurrentUserPolicy('EnableSubtitleManagement', onPolicyLoaded);
        return Boolean(pol && pol.EnableSubtitleManagement === true);
    }

    function supportsNativePhoneDownload() {
        try {
            if (typeof isJellyfinMediaPlayerApp === 'function' && isJellyfinMediaPlayerApp()) {
                return false;
            }
            if (typeof detectTvEnvironment === 'function' && detectTvEnvironment()) {
                return false;
            }
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            if (/Windows NT|Win64|WOW64|CrOS|X11;\s*Linux\s+x86_64/i.test(ua)) {
                return false;
            }
            var ns = typeof window !== 'undefined' ? window.NativeShell : null;
            if (!ns || (typeof ns.downloadFiles !== 'function' && typeof ns.downloadFile !== 'function')) {
                return false;
            }
            if (ns.AppHost && typeof ns.AppHost.supports === 'function' && !ns.AppHost.supports('filedownload')) {
                return false;
            }
            var isPhone = (typeof detectPhoneEnvironment === 'function' && detectPhoneEnvironment())
                || /iPhone|iPod|Android.*Mobile/i.test(ua);
            return Boolean(isPhone);
        } catch (e) {
            return false;
        }
    }

    function canUserDownloadItem(item) {
        if (!supportsNativePhoneDownload()) {
            return false;
        }
        if (!item || !item.Id) {
            return false;
        }
        if (isGuestPassSession() || (typeof isKidsProfileActive === 'function' && isKidsProfileActive())) {
            return false;
        }
        if (item.LocationType === 'Virtual') {
            return false;
        }
        var t = String(item.Type || '');
        if (t !== 'Movie' && t !== 'Episode' && t !== 'Video') {
            return false;
        }
        if (item.CanDownload === true) {
            return true;
        }
        if (item.CanDownload === false) {
            return Boolean(canManageMediaItems());
        }
        return Boolean(currentUserHasDownloadPermission());
    }

    function buildNativeDownloadFilename(itemObj, itemId) {
        if (itemObj && typeof itemObj.Path === 'string' && itemObj.Path.trim()) {
            var fromPath = itemObj.Path.trim().replace(/^.*[\\/]/, '');
            if (fromPath) {
                return fromPath;
            }
        }
        var ext = (itemObj && itemObj.Container)
            || (itemObj && Array.isArray(itemObj.MediaSources) && itemObj.MediaSources[0] && itemObj.MediaSources[0].Container)
            || 'mp4';
        ext = String(ext).split(',')[0].replace(/^\.+/, '').trim() || 'mp4';
        var rawBaseName = (itemObj && itemObj.Name) ? String(itemObj.Name) : String(itemId);
        var cleanBase = rawBaseName.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim() || String(itemId);
        if (cleanBase.toLowerCase().slice(-(ext.length + 1)) === '.' + ext.toLowerCase()) {
            return cleanBase;
        }
        return cleanBase + '.' + ext;
    }

    function resolveActiveServerId(itemObj) {
        if (itemObj && itemObj.ServerId) {
            return String(itemObj.ServerId);
        }
        var ac = typeof resolveActiveApiClient === 'function' ? resolveActiveApiClient() : window.ApiClient;
        if (ac) {
            try {
                if (typeof ac.serverId === 'function' && ac.serverId()) {
                    return String(ac.serverId());
                }
                if (ac._serverInfo && ac._serverInfo.Id) {
                    return String(ac._serverInfo.Id);
                }
            } catch (e) {}
        }
        return 'jellyfin';
    }

    function triggerDirectMediaDownload(itemOrId, overrideToken) {
        if (!supportsNativePhoneDownload()) {
            return;
        }
        var itemObj = (itemOrId && typeof itemOrId === 'object') ? itemOrId : null;
        var itemId = typeof itemOrId === 'string' ? itemOrId : (itemObj && itemObj.Id);
        if (!itemId) {
            showToast('Could not determine item to download.', 'error');
            return;
        }
        var tok = sanitizeHeaderField(overrideToken || getActiveToken() || (state.adminAuth && state.adminAuth.accessToken) || '');
        if (!tok) {
            showToast('Sign in to download media.', 'error');
            return;
        }
        var absBase = apiBase() || resolveWindowHttpOrigin();
        try {
            absBase = new URL(absBase, window.location.href).toString().replace(/\/+$/, '');
        } catch (eUrl) {
            absBase = String(absBase).replace(/\/+$/, '');
        }
        var url = absBase + '/Items/' + encodeURIComponent(itemId) + '/Download?ApiKey=' + encodeURIComponent(tok);

        function invokeNativeShellDownload(resolvedItemObj) {
            var ns = window.NativeShell;
            if (!ns) {
                return;
            }
            var srvId = resolveActiveServerId(resolvedItemObj);
            var safeItem = {};
            if (resolvedItemObj && typeof resolvedItemObj === 'object') {
                Object.keys(resolvedItemObj).forEach(function (k) {
                    safeItem[k] = resolvedItemObj[k];
                });
            }
            safeItem.Id = String(safeItem.Id || itemId);
            safeItem.ServerId = String(safeItem.ServerId || srvId);
            if (!safeItem.MediaType) {
                safeItem.MediaType = 'Video';
            }
            var fname = buildNativeDownloadFilename(safeItem, itemId);
            var payload = {
                url: url,
                item: safeItem,
                itemId: String(itemId),
                serverId: safeItem.ServerId,
                title: String(safeItem.Name || fname),
                filename: fname
            };
            if (typeof ns.downloadFiles === 'function') {
                ns.downloadFiles([payload]);
            } else if (typeof ns.downloadFile === 'function') {
                ns.downloadFile(payload);
            }
            if (typeof recordDownloadQueueEntry === 'function') {
                recordDownloadQueueEntry(safeItem, 'Sent to App');
            }
        }

        var nsNow = window.NativeShell;
        if (itemObj && (itemObj.Path || (nsNow && typeof nsNow.downloadFiles === 'function'))) {
            invokeNativeShellDownload(itemObj);
            return;
        }

        var uid = getActiveUserId();
        var detailPath = uid
            ? ('/Users/' + encodeURIComponent(uid) + '/Items/' + encodeURIComponent(itemId))
            : ('/Items/' + encodeURIComponent(itemId) + '?Fields=Path,MediaSources');
        apiFetch(detailPath).then(function (fetched) {
            invokeNativeShellDownload(fetched || itemObj || { Id: itemId });
        }).catch(function () {
            invokeNativeShellDownload(itemObj || { Id: itemId });
        });
    }
    // so media management calls use an explicit admin-token request helper.
    function adminApiFetch(adminAuth, path, options) {
        options = options || {};
        var headers = {};
        if (options.headers) {
            Object.keys(options.headers).forEach(function (k) {
                headers[k] = options.headers[k];
            });
        }
        if (!headers['Accept']) {
            headers['Accept'] = 'application/json';
        }
        var token = sanitizeHeaderField(adminAuth && adminAuth.accessToken);
        if (token) {
            var authVal = getEmbyAuthHeader(token);
            headers['Authorization'] = authVal;
            headers['X-Emby-Authorization'] = authVal;
            headers['X-Emby-Token'] = token;
        }
        options.headers = headers;
        var fetchFn = nativeFetch || window.fetch;
        return fetchFn(apiBase() + path, options).then(function (res) {
            if (!res.ok) {
                return res.text().then(function (txt) {
                    var msg = 'HTTP ' + res.status;
                    try {
                        var parsed = JSON.parse(txt);
                        if (parsed && parsed.message) {
                            msg = parsed.message;
                        }
                    } catch (e) {
                        if (txt && txt.length < 300) {
                            msg = txt;
                        }
                    }
                    var err = new Error(msg);
                    err.status = res.status;
                    throw err;
                });
            }
            var ct = res.headers.get('content-type') || '';
            if (ct.indexOf('application/json') !== -1) {
                return res.json();
            }
            return res.text();
        });
    }

    function requestManageAdminAuth(suppliedPin, forceElevate) {
        if (isGuestPassSession()) {
            return Promise.reject(new Error('Guest passes cannot manage media.'));
        }
        if (!canManageMediaItems()) {
            return Promise.reject(new Error('Switch to an Administrator profile first to manage media.'));
        }
        if (!suppliedPin && !forceElevate) {
            if (typeof isCurrentJellyfinClientAdmin === 'function' && isCurrentJellyfinClientAdmin()) {
                syncAdminAuthFromLiveClient();
            }
            if (state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId) {
                return Promise.resolve(state.adminAuth);
            }
            if (state.activeProfile && state.activeProfile.isAdmin && state.activeProfile.accessToken && state.activeProfile.jellyfinUserId) {
                saveAdminAuth({
                    userId: state.activeProfile.jellyfinUserId,
                    userName: state.activeProfile.jellyfinUsername || state.activeProfile.name || 'Administrator',
                    accessToken: state.activeProfile.accessToken,
                    serverId: state.activeProfile.serverId || resolveKnownServerId(),
                    user: null
                });
                if (state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId) {
                    return Promise.resolve(state.adminAuth);
                }
            }
        }
        return postElevateAdmin(suppliedPin).then(function (res) {
            if (!res || !res.accessToken || !res.userId) {
                throw new Error('Could not activate Administrator session.');
            }
            saveAdminAuth({
                userId: res.userId,
                userName: res.userName || 'Administrator',
                accessToken: res.accessToken,
                serverId: res.serverId || (state.config && state.config.serverId) || '',
                user: res.user || null
            });
            return state.adminAuth;
        }).catch(function (err) {
            var code = err && err.code;
            if (!suppliedPin && (code === 'pin_required' || code === 'pin_invalid') && typeof openPinPad === 'function') {
                return new Promise(function (resolve, reject) {
                    var settled = false;
                    var ownerProf = getProfiles().filter(function (p) { return p.isOwner || p.isAdmin; })[0]
                        || { name: 'Administrator', icon: '👑', color: '#E50914' };
                    openPinPad({
                        profile: ownerProf,
                        title: 'Administrator PIN',
                        subtitleHtml: 'Enter the PIN for <strong>' + escapeHtml(ownerProf.name) + '</strong> to manage media.',
                        initialError: code === 'pin_invalid' ? err.message : '',
                        onClose: function () {
                            if (!settled) {
                                settled = true;
                                var cancelErr = new Error('Administrator sign-in was cancelled.');
                                cancelErr.code = 'elevation_cancelled';
                                reject(cancelErr);
                            }
                        },
                        submit: function (pin) {
                            return requestManageAdminAuth(pin, forceElevate).then(function (auth) {
                                settled = true;
                                resolve(auth);
                            });
                        }
                    });
                });
            }
            throw err;
        });
    }

    function runWithManageAuth(run) {
        return requestManageAdminAuth().then(function (adminAuth) {
            return run(adminAuth).catch(function (err) {
                if (err && err.status === 401) {
                    clearAdminAuth();
                    return requestManageAdminAuth('', true).then(run);
                }
                throw err;
            });
        });
    }

    function fetchItemAsAdmin(adminAuth, itemId) {
        var iid = encodeURIComponent(itemId);
        var uid = encodeURIComponent(adminAuth.userId);
        return adminApiFetch(adminAuth, '/Items/' + iid + '?userId=' + uid).catch(function () {
            return adminApiFetch(adminAuth, '/Users/' + uid + '/Items/' + iid);
        });
    }

    function joinEditableNames(arr) {
        if (!Array.isArray(arr) || !arr.length) {
            return '';
        }
        var hasComma = arr.some(function (n) { return String(n).indexOf(',') !== -1; });
        var joined = arr.join(hasComma ? '; ' : ', ');
        return hasComma ? joined + ';' : joined;
    }

    function splitEditableNames(raw) {
        var s = String(raw || '');
        var sep = s.indexOf(';') !== -1 ? ';' : ',';
        return s.split(sep).map(function (p) { return p.trim(); }).filter(Boolean);
    }

    function manageMediaErrorToast(err, fallback) {
        if (err && err.code === 'elevation_cancelled') {
            return;
        }
        showToast((err && err.message) || fallback, 'error');
    }

    function matchesManagedItemId(it, norm) {
        return Boolean(it && (normalizeGuid(it.Id) === norm
            || normalizeGuid(it.SeriesId) === norm
            || normalizeGuid(it.SeasonId) === norm
            || normalizeGuid(it.ParentId) === norm));
    }

    function purgeDeletedItemFromCaches(itemId) {
        var norm = normalizeGuid(itemId);
        try {
            Object.keys(state.itemCache || {}).forEach(function (k) {
                if (normalizeGuid(k) === norm || matchesManagedItemId(state.itemCache[k], norm)) {
                    delete state.itemCache[k];
                }
            });
        } catch (ePurge) {}
        var d = state.hubData || {};
        ['heroItems', 'resumeItems', 'nextUpItems', 'top10Items', 'favoriteItems',
            'recentMovies', 'recentSeries', 'allMovies', 'allSeries', 'collectionsItems'].forEach(function (key) {
            if (Array.isArray(d[key])) {
                d[key] = d[key].filter(function (it) { return !matchesManagedItemId(it, norm); });
            }
        });
        if (Array.isArray(state.searchResults)) {
            state.searchResults = state.searchResults.filter(function (it) { return !matchesManagedItemId(it, norm); });
        }
        if (state.browseFilter && Array.isArray(state.browseFilter.items)) {
            state.browseFilter.items = state.browseFilter.items.filter(function (it) { return !matchesManagedItemId(it, norm); });
        }
        state.personalRowsByUser = {};
        try {
            Array.prototype.forEach.call(document.querySelectorAll('[data-item-id="' + cssEscape(String(itemId)) + '"]'), function (card) {
                if (card.parentNode) {
                    card.parentNode.removeChild(card);
                }
            });
        } catch (eCards) {}
        if (state.hubData && state.hubData.loaded && typeof loadCinemaHubData === 'function') {
            loadCinemaHubData(true);
        }
    }

    function openManageMediaMenu(opts) {
        opts = opts || {};
        var item = opts.item;
        if (!item || !item.Id || !canManageMediaItems()) {
            return;
        }
        var displayName = (item.Type === 'Episode' && item.SeriesName)
            ? (item.SeriesName + ' — ' + (item.Name || 'Episode'))
            : (item.Name || 'this title');
        var canIdentify = item.Type === 'Movie' || item.Type === 'Series' || item.Type === 'BoxSet';
        var canSubSearch = canManageSubtitlesForItem(item);
        var collectionTarget = resolveCollectionTarget(item);
        var hasMediaInfo = item.Type === 'Movie' || item.Type === 'Episode'
            || (Array.isArray(item.MediaSources) && item.MediaSources.length > 0);

        var rows = [
            { act: 'edit', icon: 'edit', label: 'Edit metadata', hint: 'Title, overview, year, ratings, genres & tags' },
            { act: 'artwork', icon: 'image', label: 'Edit artwork', hint: 'Browse TMDB & Fanart posters, backdrops & logos' },
            canSubSearch ? { act: 'subtitles', icon: 'subtitles', label: 'Search subtitles', hint: 'Find and download subtitles from configured providers' } : null,
            collectionTarget ? { act: 'collection', icon: 'collection', label: collectionTarget === item ? 'Add to collection' : 'Add series to collection', hint: 'Add or remove this title from Jellyfin collections' } : null,
            canIdentify ? { act: 'identify', icon: 'search', label: 'Identify', hint: 'Match against metadata providers' } : null,
            { act: 'refresh', icon: 'refresh', label: 'Refresh metadata', hint: 'Scan for updates, missing metadata, or replace images' },
            { act: 'scan_library', icon: 'server', label: 'Scan libraries', hint: 'Trigger a Jellyfin library scan for new or moved files' },
            hasMediaInfo ? { act: 'info', icon: 'info', label: 'Media info', hint: 'Container, video, audio & subtitle streams' } : null,
            (hasMediaInfo && supportsNativePhoneDownload()) ? { act: 'download', icon: 'download', label: 'Download', hint: 'Save to the Jellyfin mobile app Downloads tab' } : null,
            { act: 'advanced', icon: 'sliders', label: 'Advanced editor', hint: 'Open Jellyfin\u2019s full Metadata Manager' },
            { act: 'delete', icon: 'trash', label: 'Delete media', hint: 'Permanently remove the files from disk', danger: true }
        ].filter(Boolean);

        var rowsHtml = rows.map(function (r) {
            return ''
                + '<button type="button" class="bfx-manage-row' + (r.danger ? ' is-danger' : '') + '" data-manage-act="' + r.act + '">'
                + icon(r.icon, 'bfx-manage-row-icon')
                + '<span class="bfx-manage-row-text">'
                + '  <span class="bfx-manage-row-label">' + escapeHtml(r.label) + '</span>'
                + '  <span class="bfx-manage-row-hint">' + escapeHtml(r.hint) + '</span>'
                + '</span>'
                + icon('chevronRight', 'bfx-manage-row-chev')
                + '</button>';
        }).join('');

        var m = openModal(''
            + '<h2>Manage Media</h2>'
            + '<p class="streamflix-modal-text">' + escapeHtml(displayName) + '</p>'
            + '<div class="bfx-manage-menu">' + rowsHtml + '</div>', { className: 'streamflix-modal-sm' });

        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-manage-act]'), function (btn) {
            btn.addEventListener('click', function () {
                var act = btn.getAttribute('data-manage-act');
                m.close();
                if (act === 'edit') {
                    manageEditMetadata(item, opts);
                } else if (act === 'artwork') {
                    manageEditArtwork(item, opts);
                } else if (act === 'subtitles') {
                    openRemoteSubtitleSearchModal(item, {
                        onSubtitleDownloaded: opts.onItemEdited
                    });
                } else if (act === 'collection') {
                    manageAddToCollection(collectionTarget, opts);
                } else if (act === 'identify') {
                    openIdentifyDialog(item, opts);
                } else if (act === 'refresh') {
                    manageRefreshMetadata(item);
                } else if (act === 'scan_library') {
                    manageScanLibrary();
                } else if (act === 'info') {
                    openMediaInfoDialog(item);
                } else if (act === 'download') {
                    manageDownloadMedia(item);
                } else if (act === 'advanced') {
                    if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                        try { state.activeDetailModal.close(true); } catch (eCloseDetail) {}
                    }
                    openStreamFlixAdminRoute('#/metadata?id=' + encodeURIComponent(item.Id));
                } else if (act === 'delete') {
                    manageDeleteMedia(item, opts);
                }
            });
        });
    }

    function manageEditMetadata(item, opts) {
        runWithManageAuth(function (adminAuth) {
            return fetchItemAsAdmin(adminAuth, item.Id).then(function (fullItem) {
                if (!fullItem || !fullItem.Id) {
                    throw new Error('Could not load item details.');
                }
                openEditMetadataDialog(adminAuth, fullItem, opts);
            });
        }).catch(function (err) {
            manageMediaErrorToast(err, 'Could not open the metadata editor.');
        });
    }

    function openEditMetadataDialog(adminAuth, fullItem, opts) {
        opts = opts || {};
        var origGenresText = joinEditableNames(fullItem.Genres);
        var origTagsText = joinEditableNames(fullItem.Tags);
        var origStudiosText = joinEditableNames(Array.isArray(fullItem.Studios)
            ? fullItem.Studios.map(function (s) { return s && s.Name ? s.Name : ''; }).filter(Boolean)
            : []);
        var origGenresArr = Array.isArray(fullItem.Genres) ? fullItem.Genres.slice() : [];
        var origTagsArr = Array.isArray(fullItem.Tags) ? fullItem.Tags.slice() : [];
        var origStudiosArr = Array.isArray(fullItem.Studios) ? fullItem.Studios.slice() : [];
        var listPlaceholder = 'Comma separated — use ; between names that contain commas';
        var m = openModal(''
            + '<h2>Edit Metadata</h2>'
            + '<p class="streamflix-modal-text">' + escapeHtml(fullItem.Name || '') + (fullItem.ProductionYear ? ' (' + fullItem.ProductionYear + ')' : '') + '</p>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-title">Title</label>'
            + '  <input type="text" id="bfx-meta-title" class="streamflix-input" maxlength="300" value="' + escapeHtml(fullItem.Name || '') + '" />'
            + '</div>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-sort">Sort Title</label>'
            + '  <input type="text" id="bfx-meta-sort" class="streamflix-input" maxlength="300" value="' + escapeHtml(fullItem.ForcedSortName || '') + '" placeholder="Leave blank to sort by title" />'
            + '</div>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-overview">Overview</label>'
            + '  <textarea id="bfx-meta-overview" class="streamflix-input bfx-meta-textarea" rows="5">' + escapeHtml(fullItem.Overview || '') + '</textarea>'
            + '</div>'
            + '<div class="streamflix-field-row">'
            + '  <div class="streamflix-field">'
            + '    <label for="bfx-meta-year">Year</label>'
            + '    <input type="number" id="bfx-meta-year" class="streamflix-input" min="1870" max="2200" value="' + (fullItem.ProductionYear || '') + '" />'
            + '  </div>'
            + '  <div class="streamflix-field">'
            + '    <label for="bfx-meta-rating">Parental Rating</label>'
            + '    <input type="text" id="bfx-meta-rating" class="streamflix-input" maxlength="30" value="' + escapeHtml(fullItem.OfficialRating || '') + '" placeholder="e.g. PG-13, TV-MA" />'
            + '  </div>'
            + '  <div class="streamflix-field">'
            + '    <label for="bfx-meta-community">Community Rating</label>'
            + '    <input type="number" id="bfx-meta-community" class="streamflix-input" min="0" max="10" step="0.1" value="' + (typeof fullItem.CommunityRating === 'number' ? fullItem.CommunityRating.toFixed(1) : '') + '" />'
            + '  </div>'
            + '</div>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-genres">Genres</label>'
            + '  <input type="text" id="bfx-meta-genres" class="streamflix-input" value="' + escapeHtml(origGenresText) + '" placeholder="' + listPlaceholder + '" />'
            + '</div>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-tags">Tags</label>'
            + '  <input type="text" id="bfx-meta-tags" class="streamflix-input" value="' + escapeHtml(origTagsText) + '" placeholder="' + listPlaceholder + '" />'
            + '</div>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-meta-studios">Studios</label>'
            + '  <input type="text" id="bfx-meta-studios" class="streamflix-input" value="' + escapeHtml(origStudiosText) + '" placeholder="' + listPlaceholder + '" />'
            + '</div>'
            + '<div class="streamflix-form-error" id="bfx-meta-err" aria-live="assertive"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">Cancel</button>'
            + '  <button type="button" class="streamflix-btn-primary" data-act="save">Save</button>'
            + '</div>');

        function q(sel) {
            return m.modal.querySelector(sel);
        }

        q('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });

        var saveBtn = q('[data-act="save"]');
        var errEl = q('#bfx-meta-err');
        var busy = false;
        saveBtn.addEventListener('click', function () {
            if (busy) {
                return;
            }
            var titleVal = q('#bfx-meta-title').value.trim();
            if (!titleVal) {
                errEl.textContent = 'Title is required.';
                return;
            }
            errEl.textContent = '';
            busy = true;
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving…';

            var yearRaw = q('#bfx-meta-year').value.trim();
            var commRaw = q('#bfx-meta-community').value.trim();
            fullItem.Name = titleVal;
            fullItem.ForcedSortName = q('#bfx-meta-sort').value.trim();
            fullItem.Overview = q('#bfx-meta-overview').value;
            fullItem.ProductionYear = yearRaw ? parseInt(yearRaw, 10) : null;
            fullItem.OfficialRating = q('#bfx-meta-rating').value.trim() || null;
            fullItem.CommunityRating = commRaw ? Math.min(10, Math.max(0, parseFloat(commRaw))) : null;
            var genresText = q('#bfx-meta-genres').value;
            fullItem.Genres = genresText.trim() !== origGenresText
                ? splitEditableNames(genresText)
                : origGenresArr.slice();
            var tagsText = q('#bfx-meta-tags').value;
            fullItem.Tags = tagsText.trim() !== origTagsText
                ? splitEditableNames(tagsText)
                : origTagsArr.slice();
            var studiosText = q('#bfx-meta-studios').value;
            fullItem.Studios = studiosText.trim() !== origStudiosText
                ? splitEditableNames(studiosText).map(function (n) { return { Name: n }; })
                : origStudiosArr.slice();

            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(fullItem.Id), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(fullItem)
                });
            }).then(function () {
                m.close(true);
                showToast('Metadata saved.', 'success');
                if (typeof opts.onItemEdited === 'function') {
                    opts.onItemEdited(fullItem);
                }
            }).catch(function (err) {
                busy = false;
                saveBtn.disabled = false;
                saveBtn.textContent = 'Save';
                errEl.textContent = (err && err.message) || 'Could not save metadata.';
            });
        });
    }

    function openIdentifyDialog(item, opts) {
        opts = opts || {};
        var m = openModal(''
            + '<h2>Identify</h2>'
            + '<p class="streamflix-modal-text">Search metadata providers and pick the correct match for <strong>' + escapeHtml(item.Name || '') + '</strong>.</p>'
            + '<div class="streamflix-field-row">'
            + '  <div class="streamflix-field" style="flex:2 1 auto;">'
            + '    <label for="bfx-identify-name">Name</label>'
            + '    <input type="text" id="bfx-identify-name" class="streamflix-input" value="' + escapeHtml(item.Name || '') + '" />'
            + '  </div>'
            + '  <div class="streamflix-field">'
            + '    <label for="bfx-identify-year">Year</label>'
            + '    <input type="number" id="bfx-identify-year" class="streamflix-input" min="1870" max="2200" value="' + (item.ProductionYear || '') + '" />'
            + '  </div>'
            + '</div>'
            + '<label class="streamflix-check" style="margin-top:4px;">'
            + '  <input type="checkbox" id="bfx-identify-replace-images" checked />'
            + '  <span>Replace existing images with the new match</span>'
            + '</label>'
            + '<div class="streamflix-form-error" id="bfx-identify-err" aria-live="assertive"></div>'
            + '<div class="bfx-identify-results" id="bfx-identify-results"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">Cancel</button>'
            + '  <button type="button" class="streamflix-btn-primary" data-act="search">' + iconLabel('search', 'Search') + '</button>'
            + '</div>');

        function q(sel) {
            return m.modal.querySelector(sel);
        }

        q('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });

        var searchBtn = q('[data-act="search"]');
        var errEl = q('#bfx-identify-err');
        var resultsEl = q('#bfx-identify-results');
        var busy = false;

        function applyResult(result) {
            var replaceImages = Boolean(q('#bfx-identify-replace-images') && q('#bfx-identify-replace-images').checked);
            var matchLabel = (result.Name || 'Unknown') + (result.ProductionYear ? ' (' + result.ProductionYear + ')' : '');
            confirmDialog({
                title: 'Apply this match?',
                message: 'Replace the metadata for "' + (item.Name || '') + '" with "' + matchLabel + '"'
                    + (result.SearchProviderName ? ' from ' + result.SearchProviderName : '') + '?'
                    + (replaceImages ? ' Existing images will be replaced.' : ''),
                confirmText: 'Apply'
            }).then(function (ok) {
                if (!ok) {
                    return;
                }
                runWithManageAuth(function (auth) {
                    return adminApiFetch(auth, '/Items/RemoteSearch/Apply/' + encodeURIComponent(item.Id) + '?replaceAllImages=' + (replaceImages ? 'true' : 'false'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(result)
                    });
                }).then(function () {
                    m.close(true);
                    showToast('Match applied — metadata is refreshing in the background.', 'success');
                }).catch(function (err) {
                    manageMediaErrorToast(err, 'Could not apply the selected match.');
                });
            });
        }

        function renderResults(results) {
            if (!Array.isArray(results) || !results.length) {
                resultsEl.innerHTML = '<div class="streamflix-field-hint">No matches found. Try adjusting the name or year.</div>';
                return;
            }
            resultsEl.innerHTML = results.slice(0, 12).map(function (r, idx) {
                var sub = [r.SearchProviderName || '', (r.Overview || '').slice(0, 140)].filter(Boolean).join(' · ');
                return ''
                    + '<button type="button" class="bfx-manage-row" data-identify-idx="' + idx + '">'
                    + '<span class="bfx-manage-row-text">'
                    + '  <span class="bfx-manage-row-label">' + escapeHtml((r.Name || 'Unknown') + (r.ProductionYear ? ' (' + r.ProductionYear + ')' : '')) + '</span>'
                    + '  <span class="bfx-manage-row-hint">' + escapeHtml(sub) + '</span>'
                    + '</span>'
                    + icon('chevronRight', 'bfx-manage-row-chev')
                    + '</button>';
            }).join('');
            Array.prototype.forEach.call(resultsEl.querySelectorAll('[data-identify-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var r = results[parseInt(btn.getAttribute('data-identify-idx'), 10)];
                    if (r) {
                        applyResult(r);
                    }
                });
            });
        }

        function runSearch() {
            if (busy) {
                return;
            }
            var nameVal = q('#bfx-identify-name').value.trim();
            if (!nameVal) {
                errEl.textContent = 'Enter a name to search for.';
                return;
            }
            errEl.textContent = '';
            busy = true;
            searchBtn.disabled = true;
            resultsEl.innerHTML = '<div class="streamflix-field-hint">Searching providers…</div>';
            var yearRaw = q('#bfx-identify-year').value.trim();
            var searchInfo = { Name: nameVal };
            if (yearRaw) {
                searchInfo.Year = parseInt(yearRaw, 10);
            }
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/RemoteSearch/' + encodeURIComponent(item.Type), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ItemId: item.Id, SearchInfo: searchInfo })
                });
            }).then(function (results) {
                busy = false;
                searchBtn.disabled = false;
                renderResults(results);
            }).catch(function (err) {
                busy = false;
                searchBtn.disabled = false;
                resultsEl.innerHTML = '';
                errEl.textContent = (err && err.message) || 'Provider search failed.';
            });
        }

        searchBtn.addEventListener('click', runSearch);
        q('#bfx-identify-name').addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') {
                runSearch();
            }
        });
    }

    function manageEditArtwork(item, opts) {
        if (!item || !item.Id || !canManageMediaItems()) {
            return;
        }
        runWithManageAuth(function (adminAuth) {
            openArtworkEditorModal(adminAuth, item, opts);
            return Promise.resolve();
        }).catch(function (err) {
            manageMediaErrorToast(err, 'Could not open the artwork editor.');
        });
    }

    function openArtworkEditorModal(adminAuth, item, opts) {
        opts = opts || {};
        var itemId = String(item.Id || '');
        var displayName = (item.Name || 'this title') + (item.ProductionYear ? ' (' + item.ProductionYear + ')' : '');
        var imageTypes = [
            { id: 'Primary', label: 'Poster' },
            { id: 'Backdrop', label: 'Backdrop' },
            { id: 'Logo', label: 'Logo' },
            { id: 'Thumb', label: 'Thumb' }
        ];
        var activeType = 'Primary';
        var includeAllLangs = false;
        var remoteImages = [];
        var currentImages = [];
        var loadingRemote = false;
        var remoteErr = '';
        var applyBusyUrl = '';
        var pendingDelKey = '';
        var pendingDelTimer = 0;
        var loadSeq = 0;
        var didMutate = false;

        var m = openModal(''
            + '<div class="bfx-sub-header">'
            + '  <div class="bfx-sub-title-wrap">'
            + '    <h2>Edit Artwork</h2>'
            + '    <p class="streamflix-modal-text bfx-sub-item-label">' + escapeHtml(displayName) + '</p>'
            + '  </div>'
            + '  <button type="button" class="streamflix-detail-close bfx-modal-close-inline" data-act="close" aria-label="Close">' + icon('close') + '</button>'
            + '</div>'
            + '<div class="bfx-art-toolbar">'
            + '  <div class="bfx-art-tabs" id="bfx-art-tabs" role="tablist">'
            + imageTypes.map(function (t) {
                return '<button type="button" role="tab" class="bfx-art-tab' + (t.id === activeType ? ' is-active' : '') + '" data-art-type="' + t.id + '" aria-selected="' + (t.id === activeType ? 'true' : 'false') + '">' + escapeHtml(t.label) + '</button>';
            }).join('')
            + '  </div>'
            + '  <label class="bfx-sub-check-pill">'
            + '    <input type="checkbox" id="bfx-art-all-langs" />'
            + '    <span>All languages</span>'
            + '  </label>'
            + '</div>'
            + '<div class="bfx-art-body">'
            + '  <div class="bfx-art-section-label">Current Artwork</div>'
            + '  <div class="bfx-art-current" id="bfx-art-current"></div>'
            + '  <div class="bfx-art-section-label" style="margin-top:14px;">Available from Providers (TMDB / Fanart)</div>'
            + '  <div class="bfx-art-grid" id="bfx-art-grid" aria-live="polite"></div>'
            + '</div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="done">Done</button>'
            + '</div>', {
            className: 'bfx-art-modal',
            onClose: function () {
                loadSeq++;
                clearTimeout(pendingDelTimer);
                if (didMutate) {
                    if (state.itemCache && itemId) {
                        delete state.itemCache[itemId];
                        delete state.itemCache[normalizeGuid(itemId)];
                    }
                    if (state.hubData && state.hubData.loaded && typeof loadCinemaHubData === 'function') {
                        loadCinemaHubData(true);
                    }
                    if (typeof opts.onItemEdited === 'function') {
                        fetchFullItemDetails(itemId).then(function (fresh) {
                            try { opts.onItemEdited(fresh || item); } catch (eCb) {}
                        }).catch(function () {
                            try { opts.onItemEdited(item); } catch (eCb2) {}
                        });
                    }
                }
            }
        });

        function q(sel) {
            return m.modal.querySelector(sel);
        }

        var tabsEl = q('#bfx-art-tabs');
        var allLangsCb = q('#bfx-art-all-langs');
        var curEl = q('#bfx-art-current');
        var gridEl = q('#bfx-art-grid');

        q('[data-act="close"]').addEventListener('click', function () { m.close(didMutate); });
        q('[data-act="done"]').addEventListener('click', function () { m.close(didMutate); });

        // Two-click delete arming auto-expires and is cleared by any other artwork action.
        function setPendingDel(key) {
            clearTimeout(pendingDelTimer);
            pendingDelKey = key;
            if (key) {
                pendingDelTimer = setTimeout(function () {
                    setPendingDel('');
                    renderCurrentStrip();
                }, 4000);
            }
        }

        function sanitizeRemoteImageUrl(rawUrl) {
            var s = String(rawUrl || '').trim();
            if (!/^https?:\/\//i.test(s) || /[\s\u0000-\u001F\u007F]/.test(s)) {
                return '';
            }
            return s;
        }

        function buildRemotePreviewUrl(img) {
            var thumb = sanitizeRemoteImageUrl(img && img.ThumbnailUrl);
            var full = sanitizeRemoteImageUrl(img && img.Url);
            if (thumb) {
                return { src: thumb, fallback: (full && full !== thumb) ? full : '' };
            }
            if (!full) {
                return { src: '', fallback: '' };
            }
            // Prefer lightweight w500 preview for TMDB /original/ assets while falling back to the exact provider URL.
            var tmdbThumb = full.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)original\//i, '$1w500/');
            return {
                src: tmdbThumb,
                fallback: tmdbThumb !== full ? full : ''
            };
        }

        function buildCurrentImgUrl(imgInfo) {
            var imgType = String((imgInfo && imgInfo.ImageType) || activeType);
            var idxPart = (imgType === 'Backdrop' && typeof imgInfo.ImageIndex === 'number') ? ('/' + imgInfo.ImageIndex) : '';
            var tag = imgInfo && imgInfo.ImageTag ? ('&tag=' + encodeURIComponent(imgInfo.ImageTag)) : ('&cb=' + Date.now());
            return apiBase() + '/Items/' + encodeURIComponent(itemId) + '/Images/' + encodeURIComponent(imgType) + idxPart + '?maxWidth=360' + tag;
        }

        function renderCurrentStrip() {
            if (m.isClosed() || !curEl) {
                return;
            }
            var matching = currentImages.filter(function (img) {
                return img && String(img.ImageType || '').toLowerCase() === activeType.toLowerCase();
            });
            if (!matching.length) {
                curEl.innerHTML = '<div class="bfx-sub-existing-empty">No ' + escapeHtml(activeType.toLowerCase()) + ' artwork currently set.</div>';
                return;
            }
            curEl.innerHTML = matching.map(function (img) {
                var idx = typeof img.ImageIndex === 'number' ? img.ImageIndex : 0;
                var delKey = img.ImageType + ':' + idx;
                var isConf = pendingDelKey === delKey;
                var dims = (img.Width && img.Height) ? (img.Width + '×' + img.Height) : '';
                return ''
                    + '<div class="bfx-art-cur-card' + (activeType === 'Primary' ? ' is-poster' : '') + '">'
                    + '  <div class="bfx-art-cur-thumb"><img src="' + escapeHtml(buildCurrentImgUrl(img)) + '" alt="" loading="lazy" /></div>'
                    + '  <div class="bfx-art-cur-foot">'
                    + '    <span>' + escapeHtml(dims || img.ImageType) + '</span>'
                    + '    <button type="button" class="bfx-sub-track-del' + (isConf ? ' is-confirm' : '') + '" data-art-del-type="' + escapeHtml(img.ImageType) + '" data-art-del-idx="' + idx + '" title="' + (isConf ? 'Click again to remove artwork' : 'Remove artwork') + '">'
                    + (isConf ? 'Remove?' : icon('trash'))
                    + '    </button>'
                    + '  </div>'
                    + '</div>';
            }).join('');
        }

        function renderRemoteGrid() {
            if (m.isClosed() || !gridEl) {
                return;
            }
            gridEl.className = 'bfx-art-grid'
                + (activeType === 'Primary' ? ' is-poster-grid' : '')
                + (activeType === 'Logo' ? ' is-logo-grid' : '');
            if (loadingRemote) {
                gridEl.innerHTML = '<div class="bfx-sub-state"><span class="streamflix-inline-spinner"></span><span>Loading ' + escapeHtml(activeType.toLowerCase()) + ' artwork from providers…</span></div>';
                return;
            }
            if (remoteErr) {
                gridEl.innerHTML = '<div class="bfx-sub-state is-error"><span>' + escapeHtml(remoteErr) + '</span><button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-art-retry="1">' + iconLabel('refresh', 'Retry') + '</button></div>';
                return;
            }
            if (!remoteImages.length) {
                gridEl.innerHTML = '<div class="bfx-sub-state">No remote ' + escapeHtml(activeType.toLowerCase()) + ' images found from enabled metadata providers.</div>';
                return;
            }
            gridEl.innerHTML = remoteImages.map(function (img, idx) {
                var rawUrl = String(img.Url || '');
                var preview = buildRemotePreviewUrl(img);
                var dims = (img.Width && img.Height) ? (img.Width + '×' + img.Height) : '';
                var lang = img.Language ? String(img.Language).toUpperCase() : '';
                var prov = String(img.ProviderName || 'Provider');
                var subMeta = [dims, lang].filter(Boolean).join(' · ');
                var fullTitle = [prov, dims, lang].filter(Boolean).join(' · ');
                var isBusy = Boolean(applyBusyUrl && applyBusyUrl === rawUrl);
                return ''
                    + '<div class="bfx-art-card">'
                    + '  <div class="bfx-art-thumb">'
                    + (preview.src
                        ? ('<img src="' + escapeHtml(preview.src) + '" referrerpolicy="no-referrer" alt="" loading="lazy"' + (preview.fallback ? (' data-art-fallback="' + escapeHtml(preview.fallback) + '"') : '') + ' />')
                        : ('<div class="bfx-art-thumb-fallback">' + icon('image') + '<span>No preview</span></div>'))
                    + '  </div>'
                    + '  <div class="bfx-art-card-foot">'
                    + '    <div class="bfx-art-card-meta" title="' + escapeHtml(fullTitle) + '">'
                    + '      <span class="bfx-art-card-prov">' + escapeHtml(prov) + '</span>'
                    + (subMeta ? ('      <span class="bfx-art-card-dims">' + escapeHtml(subMeta) + '</span>') : '')
                    + '    </div>'
                    + '    <button type="button" class="streamflix-btn-primary bfx-btn-xs" data-art-apply-idx="' + idx + '"' + (applyBusyUrl ? ' disabled' : '') + '>' + (isBusy ? 'Applying…' : 'Apply') + '</button>'
                    + '  </div>'
                    + '</div>';
            }).join('');

            Array.prototype.forEach.call(gridEl.querySelectorAll('.bfx-art-thumb img'), function (imgEl) {
                imgEl.addEventListener('error', function () {
                    var fb = imgEl.getAttribute('data-art-fallback') || '';
                    if (fb && imgEl.getAttribute('data-art-tried-fb') !== '1') {
                        imgEl.setAttribute('data-art-tried-fb', '1');
                        imgEl.src = fb;
                        return;
                    }
                    var wrap = imgEl.parentNode;
                    if (wrap) {
                        wrap.innerHTML = '<div class="bfx-art-thumb-fallback">' + icon('image') + '<span>Preview unavailable</span></div>';
                    }
                });
            });
        }

        function fetchCurrentImages() {
            if (m.isClosed()) {
                return;
            }
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(itemId) + '/Images');
            }).then(function (list) {
                currentImages = Array.isArray(list) ? list : [];
                renderCurrentStrip();
            }).catch(function () {
                currentImages = [];
                renderCurrentStrip();
            });
        }

        function fetchRemoteImages() {
            var seq = ++loadSeq;
            loadingRemote = true;
            remoteErr = '';
            remoteImages = [];
            renderCurrentStrip();
            renderRemoteGrid();
            var qs = '?type=' + encodeURIComponent(activeType)
                + '&includeAllLanguages=' + (includeAllLangs ? 'true' : 'false')
                + '&limit=24';
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(itemId) + '/RemoteImages' + qs);
            }).then(function (res) {
                if (m.isClosed() || seq !== loadSeq) {
                    return;
                }
                loadingRemote = false;
                var list = (res && Array.isArray(res.Images)) ? res.Images : [];
                remoteImages = list.filter(function (x) {
                    return x && typeof x.Url === 'string' && /^https?:\/\//i.test(x.Url.trim());
                });
                renderRemoteGrid();
            }).catch(function (err) {
                if (m.isClosed() || seq !== loadSeq) {
                    return;
                }
                loadingRemote = false;
                remoteErr = (err && err.message) || 'Could not load remote artwork from providers.';
                renderRemoteGrid();
            });
        }

        tabsEl.addEventListener('click', function (ev) {
            var tBtn = ev.target && ev.target.closest ? ev.target.closest('[data-art-type]') : null;
            if (!tBtn) {
                return;
            }
            var nextType = tBtn.getAttribute('data-art-type');
            if (!nextType || nextType === activeType) {
                return;
            }
            activeType = nextType;
            setPendingDel('');
            Array.prototype.forEach.call(tabsEl.querySelectorAll('[data-art-type]'), function (b) {
                var isAct = b.getAttribute('data-art-type') === activeType;
                b.classList.toggle('is-active', isAct);
                b.setAttribute('aria-selected', isAct ? 'true' : 'false');
            });
            fetchRemoteImages();
        });

        allLangsCb.addEventListener('change', function () {
            includeAllLangs = Boolean(allLangsCb.checked);
            setPendingDel('');
            fetchRemoteImages();
        });

        curEl.addEventListener('click', function (ev) {
            var delBtn = ev.target && ev.target.closest ? ev.target.closest('[data-art-del-type]') : null;
            if (!delBtn) {
                return;
            }
            var delType = delBtn.getAttribute('data-art-del-type') || activeType;
            var delIdx = parseInt(delBtn.getAttribute('data-art-del-idx'), 10) || 0;
            var key = delType + ':' + delIdx;
            if (pendingDelKey !== key) {
                setPendingDel(key);
                renderCurrentStrip();
                return;
            }
            setPendingDel('');
            var delPath = '/Items/' + encodeURIComponent(itemId) + '/Images/' + encodeURIComponent(delType)
                + (delType === 'Backdrop' ? ('/' + encodeURIComponent(String(delIdx))) : '');
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, delPath, { method: 'DELETE' });
            }).then(function () {
                didMutate = true;
                showToast(delType + ' artwork removed.', 'info');
                fetchCurrentImages();
            }).catch(function (err) {
                manageMediaErrorToast(err, 'Could not remove artwork.');
            });
        });

        gridEl.addEventListener('click', function (ev) {
            var retryBtn = ev.target && ev.target.closest ? ev.target.closest('[data-art-retry]') : null;
            if (retryBtn) {
                fetchRemoteImages();
                return;
            }
            var applyBtn = ev.target && ev.target.closest ? ev.target.closest('[data-art-apply-idx]') : null;
            if (!applyBtn || applyBusyUrl) {
                return;
            }
            var idx = parseInt(applyBtn.getAttribute('data-art-apply-idx'), 10);
            var chosen = remoteImages[idx];
            if (!chosen || !chosen.Url || !/^https?:\/\//i.test(String(chosen.Url).trim())) {
                return;
            }
            applyBusyUrl = String(chosen.Url);
            setPendingDel('');
            renderCurrentStrip();
            renderRemoteGrid();
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(itemId)
                    + '/RemoteImages/Download?type=' + encodeURIComponent(activeType)
                    + '&imageUrl=' + encodeURIComponent(applyBusyUrl), {
                    method: 'POST'
                });
            }).then(function () {
                applyBusyUrl = '';
                didMutate = true;
                showToast(activeType + ' artwork updated.', 'success');
                renderRemoteGrid();
                setTimeout(fetchCurrentImages, 450);
            }).catch(function (err) {
                applyBusyUrl = '';
                renderRemoteGrid();
                manageMediaErrorToast(err, 'Could not download and apply selected artwork.');
            });
        });

        fetchCurrentImages();
        fetchRemoteImages();
    }

    function manageRefreshMetadata(item) {
        if (!item || !item.Id || !canManageMediaItems()) {
            return;
        }
        var displayName = item.Name || 'this title';
        var m = openModal(''
            + '<h2>Refresh Metadata</h2>'
            + '<p class="streamflix-modal-text">Choose how Jellyfin should refresh <strong>' + escapeHtml(displayName) + '</strong>'
            + (item.Type === 'Series' || item.Type === 'BoxSet' ? ' and its child items' : '') + '.</p>'
            + '<div class="streamflix-field">'
            + '  <label for="bfx-refresh-mode">Refresh mode</label>'
            + '  <select id="bfx-refresh-mode" class="streamflix-input">'
            + '    <option value="missing">Search for missing metadata (Recommended)</option>'
            + '    <option value="scan">Scan for new and updated files</option>'
            + '    <option value="replace">Replace all metadata</option>'
            + '  </select>'
            + '</div>'
            + '<label class="streamflix-check" style="margin-top:6px;">'
            + '  <input type="checkbox" id="bfx-refresh-replace-images" />'
            + '  <span>Replace existing posters, backdrops &amp; logos</span>'
            + '</label>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">Cancel</button>'
            + '  <button type="button" class="streamflix-btn-primary" data-act="go">' + iconLabel('refresh', 'Refresh') + '</button>'
            + '</div>', { className: 'streamflix-modal-sm' });

        m.modal.querySelector('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });
        m.modal.querySelector('[data-act="go"]').addEventListener('click', function () {
            var mode = (m.modal.querySelector('#bfx-refresh-mode') || {}).value || 'missing';
            var repImgs = Boolean((m.modal.querySelector('#bfx-refresh-replace-images') || {}).checked);
            var metaMode = mode === 'scan' ? 'Default' : 'FullRefresh';
            var imgMode = (mode === 'scan' && !repImgs) ? 'Default' : 'FullRefresh';
            var repMeta = mode === 'replace';
            m.close(true);
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(item.Id)
                    + '/Refresh?Recursive=true&MetadataRefreshMode=' + metaMode
                    + '&ImageRefreshMode=' + imgMode
                    + '&ReplaceAllMetadata=' + (repMeta ? 'true' : 'false')
                    + '&ReplaceAllImages=' + (repImgs ? 'true' : 'false'), {
                    method: 'POST'
                });
            }).then(function () {
                showToast('Metadata refresh queued.', 'success');
            }).catch(function (err) {
                manageMediaErrorToast(err, 'Could not queue the metadata refresh.');
            });
        });
    }

    function manageScanLibrary() {
        if (!canManageMediaItems()) {
            return;
        }
        confirmDialog({
            title: 'Scan all libraries?',
            message: 'Start a background Jellyfin library scan to detect newly added, renamed, or removed media files?',
            confirmText: 'Scan Now'
        }).then(function (ok) {
            if (!ok) {
                return;
            }
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Library/Refresh', { method: 'POST' });
            }).then(function () {
                showToast('Library scan started in the background.', 'success');
            }).catch(function (err) {
                manageMediaErrorToast(err, 'Could not start library scan.');
            });
        });
    }

    function manageDeleteMedia(item, opts) {
        opts = opts || {};
        confirmDialog({
            title: 'Delete media?',
            message: 'Permanently delete "' + (item.Name || '') + '"'
                + (item.Type === 'Series' || item.Type === 'BoxSet' ? ' and everything it contains' : '')
                + ' from the library and from disk? This cannot be undone.',
            confirmText: 'Delete',
            danger: true
        }).then(function (ok) {
            if (!ok) {
                return;
            }
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, '/Items/' + encodeURIComponent(item.Id), { method: 'DELETE' });
            }).then(function () {
                showToast('"' + (item.Name || 'Item') + '" deleted.', 'success');
                purgeDeletedItemFromCaches(item.Id);
                if (typeof opts.onItemDeleted === 'function') {
                    opts.onItemDeleted();
                }
            }).catch(function (err) {
                manageMediaErrorToast(err, 'Could not delete this item.');
            });
        });
    }

    function manageDownloadMedia(item) {
        if (!item || !item.Id || !supportsNativePhoneDownload()) {
            return;
        }
        var immediateTok = (state.adminAuth && state.adminAuth.accessToken)
            || (canManageMediaItems() ? getActiveToken() : '');
        if (immediateTok) {
            triggerDirectMediaDownload(item, immediateTok);
            return;
        }
        runWithManageAuth(function (auth) {
            triggerDirectMediaDownload(item, auth.accessToken);
            return Promise.resolve();
        }).catch(function (err) {
            manageMediaErrorToast(err, 'Could not start the download.');
        });
    }

    function formatMediaInfoSize(bytes) {
        if (!bytes || bytes <= 0) {
            return '';
        }
        if (bytes >= 1073741824) {
            return (bytes / 1073741824).toFixed(2) + ' GB';
        }
        return (bytes / 1048576).toFixed(1) + ' MB';
    }

    function formatMediaInfoBitrate(bps) {
        if (!bps || bps <= 0) {
            return '';
        }
        return (bps / 1000000).toFixed(1) + ' Mbps';
    }

    function openMediaInfoDialog(item) {
        fetchFullItemDetails(item.Id).then(function (full) {
            var src = (Array.isArray(full.MediaSources) && full.MediaSources[0]) || null;
            var streams = (Array.isArray(full.MediaStreams) && full.MediaStreams.length)
                ? full.MediaStreams
                : ((src && Array.isArray(src.MediaStreams)) ? src.MediaStreams : []);

            function kv(key, val) {
                return val
                    ? '<span class="bfx-mediainfo-key">' + escapeHtml(key) + '</span><span class="bfx-mediainfo-val">' + escapeHtml(String(val)) + '</span>'
                    : '';
            }

            function sectionFor(stream) {
                var pairs = '';
                pairs += kv('Codec', (stream.Codec || '').toUpperCase());
                if (stream.Type === 'Video') {
                    pairs += kv('Resolution', stream.Width && stream.Height ? stream.Width + '×' + stream.Height : '');
                    pairs += kv('Profile', stream.Profile);
                    pairs += kv('Bit depth', stream.BitDepth ? stream.BitDepth + ' bit' : '');
                    pairs += kv('Video range', stream.VideoRange);
                    pairs += kv('Frame rate', stream.RealFrameRate ? Number(stream.RealFrameRate).toFixed(2) + ' fps' : '');
                } else if (stream.Type === 'Audio') {
                    pairs += kv('Language', stream.DisplayLanguage || stream.Language);
                    pairs += kv('Layout', stream.ChannelLayout || (stream.Channels ? stream.Channels + ' ch' : ''));
                } else {
                    pairs += kv('Language', stream.DisplayLanguage || stream.Language);
                    pairs += kv('Forced', stream.IsForced ? 'Yes' : '');
                    pairs += kv('Default', stream.IsDefault ? 'Yes' : '');
                }
                pairs += kv('Bitrate', formatMediaInfoBitrate(stream.BitRate));
                pairs += kv('Title', stream.DisplayTitle);
                return pairs
                    ? '<div class="bfx-mediainfo-section"><h3>' + escapeHtml(stream.Type) + (typeof stream.Index === 'number' ? ' #' + stream.Index : '') + '</h3><div class="bfx-mediainfo-grid">' + pairs + '</div></div>'
                    : '';
            }

            var generalPairs = '';
            if (src) {
                generalPairs += kv('Container', (src.Container || full.Container || '').toUpperCase());
                generalPairs += kv('Size', formatMediaInfoSize(src.Size));
                generalPairs += kv('Total bitrate', formatMediaInfoBitrate(src.Bitrate));
                generalPairs += kv('Path', src.Path);
            }

            var bodyHtml = (generalPairs
                ? '<div class="bfx-mediainfo-section"><h3>General</h3><div class="bfx-mediainfo-grid">' + generalPairs + '</div></div>'
                : '')
                + streams.map(sectionFor).join('');

            var m = openModal(''
                + '<h2>Media Info</h2>'
                + '<p class="streamflix-modal-text">' + escapeHtml(full.Name || item.Name || '') + '</p>'
                + '<div class="bfx-mediainfo-scroll">' + (bodyHtml || '<div class="streamflix-field-hint">No media stream information available.</div>') + '</div>'
                + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
                + '  <button type="button" class="streamflix-ghost-btn" data-act="close">Close</button>'
                + '</div>');
            m.modal.querySelector('[data-act="close"]').addEventListener('click', function () { m.close(); });
        }).catch(function () {
            showToast('Could not load media information.', 'error');
        });
    }

    // Jellyfin collections only surface movies, series and videos; episodes/seasons map to their parent series.
    function resolveCollectionTarget(item) {
        if (item.Type === 'Episode' || item.Type === 'Season') {
            return item.SeriesId ? { Id: item.SeriesId, Name: item.SeriesName || item.Name, Type: 'Series' } : null;
        }
        return /^(Movie|Series|Video|MusicVideo)$/.test(item.Type || '') ? item : null;
    }

    function fetchAdminItems(adminAuth, qs) {
        var uid = encodeURIComponent(adminAuth.userId);
        return adminApiFetch(adminAuth, '/Items?userId=' + uid + '&' + qs).catch(function () {
            return adminApiFetch(adminAuth, '/Users/' + uid + '/Items?' + qs);
        }).then(function (res) {
            return (res && Array.isArray(res.Items)) ? res.Items : [];
        });
    }

    function fetchCollectionsAsAdmin(adminAuth) {
        return fetchAdminItems(adminAuth, 'IncludeItemTypes=BoxSet&Recursive=true&SortBy=SortName&SortOrder=Ascending'
            + '&Fields=ChildCount,RecursiveItemCount&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=false&Limit=1000');
    }

    function checkItemInCollectionAsAdmin(adminAuth, collectionId, normItemId) {
        return fetchAdminItems(adminAuth, 'ParentId=' + encodeURIComponent(collectionId)
            + '&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=false&Limit=2000').then(function (items) {
            return {
                isMember: items.some(function (it) { return Boolean(it) && normalizeGuid(it.Id) === normItemId; }),
                count: items.length
            };
        });
    }

    function manageAddToCollection(item, opts) {
        if (!item || !item.Id || !canManageMediaItems()) {
            return;
        }
        runWithManageAuth(function (adminAuth) {
            return fetchCollectionsAsAdmin(adminAuth).then(function (rawCollections) {
                openAddToCollectionDialog(adminAuth, item, rawCollections, opts);
            });
        }).catch(function (err) {
            manageMediaErrorToast(err, 'Could not load Jellyfin collections.');
        });
    }

    function openAddToCollectionDialog(adminAuth, item, initialCollections, opts) {
        opts = opts || {};
        var normItemId = normalizeGuid(item.Id);
        var displayName = (item.Name || 'this title') + (item.ProductionYear ? ' (' + item.ProductionYear + ')' : '');
        var collections = (Array.isArray(initialCollections) ? initialCollections : []).filter(function (c) {
            return c && c.Id;
        }).map(function (c) {
            return {
                id: String(c.Id),
                normId: normalizeGuid(c.Id),
                name: String(c.Name || 'Untitled Collection'),
                count: typeof c.ChildCount === 'number' ? c.ChildCount
                    : (typeof c.RecursiveItemCount === 'number' ? c.RecursiveItemCount : null)
            };
        });

        // normCollectionId -> true | false | undefined (not probed yet)
        var membership = {};
        var probed = {};
        var userTouched = {};
        var pendingById = {};
        var probeQueue = [];
        var probeWorkers = 0;
        var scrollTimer = null;
        var filterQuery = '';
        var creatingBusy = false;
        var didMutate = false;

        var m = openModal(''
            + '<h2>Add to Collection</h2>'
            + '<p class="streamflix-modal-text">' + escapeHtml(displayName) + '</p>'
            + '<div class="bfx-col-create-box">'
            + '  <label class="bfx-col-section-label" for="bfx-col-new-name">Create New Collection</label>'
            + '  <div class="bfx-col-create-row">'
            + '    <input type="text" id="bfx-col-new-name" class="streamflix-input" maxlength="120" placeholder="New collection name…" autocomplete="off" />'
            + '    <button type="button" class="streamflix-btn-primary" id="bfx-col-create-btn">' + iconLabel('plus', 'Create & Add') + '</button>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-col-filter-wrap" id="bfx-col-filter-wrap">'
            + '  <input type="search" id="bfx-col-filter" class="streamflix-input" placeholder="Filter existing collections…" autocomplete="off" />'
            + '</div>'
            + '<div class="streamflix-form-error" id="bfx-col-err" aria-live="assertive"></div>'
            + '<div class="bfx-col-list" id="bfx-col-list"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="close">Done</button>'
            + '</div>', {
            className: 'bfx-col-modal',
            onClose: function () {
                clearTimeout(scrollTimer);
                if (!didMutate) {
                    return;
                }
                if (state.hubData && state.hubData.loaded && typeof loadCinemaHubData === 'function') {
                    loadCinemaHubData(true);
                }
                if (typeof opts.onCollectionsChanged === 'function') {
                    try { opts.onCollectionsChanged(); } catch (eCb) {}
                }
            }
        });

        function q(sel) {
            return m.modal.querySelector(sel);
        }

        var listEl = q('#bfx-col-list');
        var errEl = q('#bfx-col-err');
        var newNameInput = q('#bfx-col-new-name');
        var createBtn = q('#bfx-col-create-btn');
        var filterWrap = q('#bfx-col-filter-wrap');
        var filterInput = q('#bfx-col-filter');

        q('[data-act="close"]').addEventListener('click', function () { m.close(didMutate); });

        function findCollection(normId) {
            for (var i = 0; i < collections.length; i++) {
                if (collections[i].normId === normId) {
                    return collections[i];
                }
            }
            return null;
        }

        function matchesFilter(name) {
            var needle = filterQuery.trim().toLowerCase();
            return !needle || name.toLowerCase().indexOf(needle) !== -1;
        }

        function getFilteredCollections() {
            return collections.filter(function (c) { return matchesFilter(c.name); });
        }

        // Probe the leading rows of the current view (at least 30, more once scrolled); failed probes stay retryable.
        function probeVisibleRows() {
            var firstRow = listEl.firstElementChild;
            var rowH = (firstRow && firstRow.offsetHeight) || 0;
            var inView = rowH ? Math.ceil((listEl.scrollTop + listEl.clientHeight) / rowH) + 4 : 0;
            getFilteredCollections().slice(0, Math.max(30, inView)).forEach(function (c) {
                if (!probed[c.normId] && !userTouched[c.normId]) {
                    probed[c.normId] = true;
                    probeQueue.push(c);
                }
            });
            while (probeWorkers < 4 && probeQueue.length) {
                probeWorkers++;
                runProbeWorker();
            }
        }

        function runProbeWorker() {
            var col = probeQueue.shift();
            if (!col || m.isClosed()) {
                probeWorkers--;
                return;
            }
            checkItemInCollectionAsAdmin(state.adminAuth || adminAuth, col.id, normItemId).then(function (res) {
                if (!userTouched[col.normId]) {
                    membership[col.normId] = res.isMember;
                    col.count = res.count;
                    renderList();
                }
            }, function () {
                delete probed[col.normId];
            }).then(runProbeWorker);
        }

        function toggleCollectionMembership(col) {
            if (pendingById[col.normId]) {
                return;
            }
            var wasIn = membership[col.normId] === true;
            var knownOut = membership[col.normId] === false;
            pendingById[col.normId] = true;
            errEl.textContent = '';
            renderList();

            var reqUrl = '/Collections/' + encodeURIComponent(col.id) + '/Items?ids=' + encodeURIComponent(item.Id);
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, reqUrl, { method: wasIn ? 'DELETE' : 'POST' });
            }).then(function () {
                delete pendingById[col.normId];
                userTouched[col.normId] = true;
                didMutate = true;
                membership[col.normId] = !wasIn;
                if (typeof col.count === 'number') {
                    col.count = wasIn ? Math.max(0, col.count - 1) : col.count + (knownOut ? 1 : 0);
                }
                showToast((wasIn ? 'Removed from "' : 'Added to "') + col.name + '".', wasIn ? 'info' : 'success');
                renderList();
            }).catch(function (err) {
                delete pendingById[col.normId];
                if (!m.isClosed() && (!err || err.code !== 'elevation_cancelled')) {
                    errEl.textContent = (err && err.message) || ('Could not update "' + col.name + '".');
                }
                renderList();
            });
        }

        function renderRow(c) {
            var isIn = membership[c.normId] === true;
            var isBusy = Boolean(pendingById[c.normId]);
            var countText = typeof c.count === 'number' ? (c.count === 1 ? '1 title' : (c.count + ' titles')) : 'Collection';
            return ''
                + '<div class="bfx-col-row' + (isIn ? ' is-member' : '') + '">'
                + '  <div class="bfx-col-row-info">'
                + '    <div class="bfx-col-row-name-wrap">'
                + '      <span class="bfx-col-row-name">' + escapeHtml(c.name) + '</span>'
                + (isIn ? '<span class="bfx-col-member-pill">In collection</span>' : '')
                + '    </div>'
                + '    <span class="bfx-col-row-meta">' + escapeHtml(countText) + '</span>'
                + '  </div>'
                // Busy rows stay focusable (aria-disabled, not disabled) so D-pad focus survives re-renders.
                + '  <button type="button" class="' + (isIn ? 'streamflix-ghost-btn bfx-col-toggle-btn is-remove' : 'streamflix-btn-primary bfx-col-toggle-btn')
                + (isBusy ? ' is-busy" aria-disabled="true' : '') + '" data-col-toggle="' + escapeHtml(c.normId) + '">'
                + (isBusy ? '<span>Updating…</span>' : (isIn ? iconLabel('close', 'Remove') : iconLabel('plus', 'Add')))
                + '  </button>'
                + '</div>';
        }

        function renderList() {
            if (m.isClosed()) {
                return;
            }
            filterWrap.style.display = collections.length > 6 ? '' : 'none';
            var active = document.activeElement;
            var focusNorm = (active && listEl.contains(active)) ? active.getAttribute('data-col-toggle') : null;
            var scrollTop = listEl.scrollTop;
            var visible = getFilteredCollections();
            listEl.innerHTML = visible.length
                ? visible.map(renderRow).join('')
                : '<div class="streamflix-field-hint bfx-col-empty">' + (collections.length
                    ? 'No collections match your filter.'
                    : 'No collections exist yet. Create your first collection above to add this title.') + '</div>';
            listEl.scrollTop = scrollTop;
            if (focusNorm) {
                Array.prototype.some.call(listEl.querySelectorAll('[data-col-toggle]'), function (btn) {
                    if (btn.getAttribute('data-col-toggle') !== focusNorm) {
                        return false;
                    }
                    try { btn.focus({ preventScroll: true }); } catch (eFocus) {}
                    return true;
                });
            }
        }

        function handleCreateCollection() {
            if (creatingBusy) {
                return;
            }
            var rawName = (newNameInput.value || '').trim();
            if (!rawName) {
                errEl.textContent = 'Enter a collection name.';
                newNameInput.focus();
                return;
            }
            var lowerName = rawName.toLowerCase();
            var dup = collections.filter(function (c) { return c.name.toLowerCase() === lowerName; })[0];
            if (dup) {
                errEl.textContent = 'A collection named "' + dup.name + '" already exists — use the list below to update it.';
                return;
            }
            errEl.textContent = '';
            creatingBusy = true;
            createBtn.disabled = true;
            var createPath = '/Collections?name=' + encodeURIComponent(rawName)
                + '&ids=' + encodeURIComponent(item.Id)
                + '&isLocked=false';
            runWithManageAuth(function (auth) {
                return adminApiFetch(auth, createPath, { method: 'POST' });
            }).then(function (created) {
                creatingBusy = false;
                createBtn.disabled = false;
                didMutate = true;
                var newId = (created && (created.Id || created.id)) ? String(created.Id || created.id) : '';
                if (newId) {
                    var normNew = normalizeGuid(newId);
                    collections.push({ id: newId, normId: normNew, name: rawName, count: 1 });
                    membership[normNew] = true;
                    userTouched[normNew] = true;
                    collections.sort(function (a, b) {
                        var an = a.name.toLowerCase();
                        var bn = b.name.toLowerCase();
                        return an < bn ? -1 : (an > bn ? 1 : 0);
                    });
                }
                newNameInput.value = '';
                if (!matchesFilter(rawName)) {
                    filterQuery = '';
                    filterInput.value = '';
                }
                showToast('Created "' + rawName + '" and added title.', 'success');
                renderList();
            }).catch(function (err) {
                creatingBusy = false;
                createBtn.disabled = false;
                if (!m.isClosed() && (!err || err.code !== 'elevation_cancelled')) {
                    errEl.textContent = (err && err.message) || 'Could not create collection.';
                }
            });
        }

        createBtn.addEventListener('click', handleCreateCollection);
        newNameInput.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') {
                ev.preventDefault();
                handleCreateCollection();
            }
        });
        filterInput.addEventListener('input', function () {
            filterQuery = filterInput.value || '';
            listEl.scrollTop = 0;
            renderList();
            probeVisibleRows();
        });
        listEl.addEventListener('click', function (ev) {
            var btn = ev.target && ev.target.closest ? ev.target.closest('[data-col-toggle]') : null;
            var col = btn ? findCollection(btn.getAttribute('data-col-toggle')) : null;
            if (col) {
                toggleCollectionMembership(col);
            }
        });
        listEl.addEventListener('scroll', function () {
            clearTimeout(scrollTimer);
            scrollTimer = setTimeout(probeVisibleRows, 150);
        });

        renderList();
        probeVisibleRows();
    }

    /* ----------------------------------------------------------------------
       7c. Remote Subtitle Search & Download (Detail Modal + Video Player)
       ---------------------------------------------------------------------- */
    var SUBTITLE_LANG_STORAGE_KEY = 'streamflix_sub_lang_v1';
    var SUBTITLE_UI_TO_ISO3 = {
        en: 'eng', es: 'spa', fr: 'fre', de: 'ger', pt: 'por', it: 'ita', nl: 'dut',
        pl: 'pol', ru: 'rus', tr: 'tur', ja: 'jpn', ko: 'kor', zh: 'chi', ar: 'ara'
    };
    var SUBTITLE_FALLBACK_CULTURES = [
        { code: 'eng', name: 'English' },
        { code: 'spa', name: 'Spanish' },
        { code: 'fre', name: 'French' },
        { code: 'ger', name: 'German' },
        { code: 'ita', name: 'Italian' },
        { code: 'por', name: 'Portuguese' },
        { code: 'dut', name: 'Dutch' },
        { code: 'pol', name: 'Polish' },
        { code: 'rus', name: 'Russian' },
        { code: 'tur', name: 'Turkish' },
        { code: 'jpn', name: 'Japanese' },
        { code: 'kor', name: 'Korean' },
        { code: 'chi', name: 'Chinese' },
        { code: 'ara', name: 'Arabic' },
        { code: 'swe', name: 'Swedish' },
        { code: 'nor', name: 'Norwegian' },
        { code: 'dan', name: 'Danish' },
        { code: 'fin', name: 'Finnish' },
        { code: 'heb', name: 'Hebrew' },
        { code: 'hin', name: 'Hindi' },
        { code: 'vie', name: 'Vietnamese' },
        { code: 'ind', name: 'Indonesian' }
    ];

    function getSubtitleLangStorageKey() {
        var pid = (state.activeProfile && state.activeProfile.id) || getActiveUserId() || 'default';
        return SUBTITLE_LANG_STORAGE_KEY + '_' + String(pid).replace(/[^a-zA-Z0-9_-]/g, '');
    }

    function resolveDefaultSubtitleLanguageCode() {
        var saved = loadJson(getSubtitleLangStorageKey(), '');
        if (typeof saved === 'string' && /^[a-z]{2,3}$/i.test(saved.trim())) {
            return saved.trim().toLowerCase();
        }
        var pol = getCachedCurrentUserPolicy('SubtitleLanguagePreference');
        if (pol && pol.SubtitleLanguagePreference && /^[a-z]{2,3}$/i.test(pol.SubtitleLanguagePreference.trim())) {
            return pol.SubtitleLanguagePreference.trim().toLowerCase();
        }
        var uiLang = typeof getEffectiveUiLanguage === 'function' ? getEffectiveUiLanguage() : 'en';
        return SUBTITLE_UI_TO_ISO3[uiLang] || 'eng';
    }

    function loadSubtitleCultures() {
        if (Array.isArray(state.subtitleCulturesCache) && state.subtitleCulturesCache.length > 0) {
            return Promise.resolve(state.subtitleCulturesCache);
        }
        return apiFetch('/Localization/Cultures').then(function (list) {
            if (!Array.isArray(list) || !list.length) {
                return SUBTITLE_FALLBACK_CULTURES;
            }
            var seen = {};
            var parsed = [];
            list.forEach(function (c) {
                if (!c) {
                    return;
                }
                var code = String(c.ThreeLetterISOLanguageName || c.TwoLetterISOLanguageName || '').trim().toLowerCase();
                var label = String(c.DisplayName || c.Name || code).trim();
                if (!code || !/^[a-z]{2,3}$/.test(code) || !label || seen[code]) {
                    return;
                }
                seen[code] = true;
                parsed.push({ code: code, name: label });
            });
            parsed.sort(function (a, b) {
                var an = a.name.toLowerCase();
                var bn = b.name.toLowerCase();
                return an < bn ? -1 : (an > bn ? 1 : 0);
            });
            state.subtitleCulturesCache = parsed.length ? parsed : SUBTITLE_FALLBACK_CULTURES;
            return state.subtitleCulturesCache;
        }).catch(function () {
            return SUBTITLE_FALLBACK_CULTURES;
        });
    }

    function extractSubtitleStreamsFromItem(it) {
        if (!it) {
            return [];
        }
        var streams = (Array.isArray(it.MediaStreams) && it.MediaStreams.length)
            ? it.MediaStreams
            : ((Array.isArray(it.MediaSources) && it.MediaSources[0] && Array.isArray(it.MediaSources[0].MediaStreams))
                ? it.MediaSources[0].MediaStreams
                : []);
        return streams.filter(function (s) { return s && s.Type === 'Subtitle'; });
    }

    function formatCompactDownloadCount(n) {
        var num = Number(n);
        if (!isFinite(num) || num <= 0) {
            return '';
        }
        if (num >= 1000000) {
            return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
        }
        if (num >= 1000) {
            return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
        }
        return String(Math.round(num));
    }

    function openRemoteSubtitleSearchModal(item, opts) {
        opts = opts || {};
        if (!item || !item.Id || !canManageSubtitlesForItem(item)) {
            showToast('You do not have permission to search subtitles for this title.', 'info');
            return;
        }
        var itemId = String(item.Id);
        var displayName = item.Type === 'Episode' && item.SeriesName
            ? (item.SeriesName + ' · S' + (item.ParentIndexNumber || 1) + 'E' + (item.IndexNumber || 1) + ' — ' + (item.Name || 'Episode'))
            : ((item.Name || 'Untitled') + (item.ProductionYear ? (' (' + item.ProductionYear + ')') : ''));

        var cultures = (Array.isArray(state.subtitleCulturesCache) && state.subtitleCulturesCache.length)
            ? state.subtitleCulturesCache
            : SUBTITLE_FALLBACK_CULTURES;
        var selectedLang = resolveDefaultSubtitleLanguageCode();
        var perfectMatchOnly = false;
        var filterQuery = '';
        var results = [];
        var searching = true;
        var lastError = '';
        var searchSeq = 0;
        var downloadedIds = {};
        var pendingIds = {};
        var pendingDeleteIdx = null;
        var currentItem = item;
        var didMutate = false;

        function buildCultureOptionsHtml() {
            var hasSelected = cultures.some(function (c) { return c.code === selectedLang; });
            var list = hasSelected ? cultures : [{ code: selectedLang, name: selectedLang.toUpperCase() }].concat(cultures);
            return list.map(function (c) {
                return '<option value="' + escapeHtml(c.code) + '"' + (c.code === selectedLang ? ' selected' : '') + '>' + escapeHtml(c.name) + '</option>';
            }).join('');
        }

        function getSelectedLangName() {
            for (var i = 0; i < cultures.length; i++) {
                if (cultures[i].code === selectedLang) {
                    return cultures[i].name;
                }
            }
            return selectedLang.toUpperCase();
        }

        var pendingDeleteTimer = null;
        function clearPendingDeleteTimer() {
            if (pendingDeleteTimer) {
                clearTimeout(pendingDeleteTimer);
                pendingDeleteTimer = null;
            }
        }
        var m = openModal(''
            + '<div class="bfx-sub-header">'
            + '  <div class="bfx-sub-title-wrap">'
            + '    <h2>Search Subtitles</h2>'
            + '    <p class="streamflix-modal-text bfx-sub-item-label">' + escapeHtml(displayName) + '</p>'
            + '  </div>'
            + '  <button type="button" class="streamflix-detail-close bfx-modal-close-inline" data-act="close" aria-label="Close">' + icon('close') + '</button>'
            + '</div>'
            + '<div class="bfx-sub-controls">'
            + '  <label class="bfx-sub-lang-wrap">'
            + '    <span class="bfx-sub-ctrl-label">Language</span>'
            + '    <select id="bfx-sub-lang-select" class="streamflix-input bfx-sub-select">' + buildCultureOptionsHtml() + '</select>'
            + '  </label>'
            + '  <label class="bfx-sub-check-pill">'
            + '    <input type="checkbox" id="bfx-sub-perfect-toggle" />'
            + '    <span>Hash match only</span>'
            + '  </label>'
            + '  <button type="button" class="streamflix-btn-primary bfx-sub-search-btn" id="bfx-sub-search-btn">' + iconLabel('search', 'Search') + '</button>'
            + '</div>'
            + '<div class="bfx-sub-existing" id="bfx-sub-existing"></div>'
            + '<div class="bfx-sub-filter-wrap" id="bfx-sub-filter-wrap" style="display:none;">'
            + '  <input type="search" id="bfx-sub-filter-input" class="streamflix-input" placeholder="Filter results by release name or provider…" autocomplete="off" />'
            + '</div>'
            + '<div class="bfx-sub-results" id="bfx-sub-results" aria-live="polite"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="done">Done</button>'
            + '</div>', {
            className: 'bfx-sub-modal',
            allowInVideoPlayer: Boolean(opts.allowInVideoPlayer),
            onClose: function () {
                searchSeq++;
                clearPendingDeleteTimer();
                if (typeof opts.onClose === 'function') {
                    try { opts.onClose(didMutate, currentItem); } catch (eClose) {}
                }
            }
        });

        function q(sel) {
            return m.modal.querySelector(sel);
        }

        var langSel = q('#bfx-sub-lang-select');
        var perfectToggle = q('#bfx-sub-perfect-toggle');
        var searchBtn = q('#bfx-sub-search-btn');
        var existingEl = q('#bfx-sub-existing');
        var filterWrap = q('#bfx-sub-filter-wrap');
        var filterInput = q('#bfx-sub-filter-input');
        var resultsEl = q('#bfx-sub-results');

        q('[data-act="close"]').addEventListener('click', function () { m.close(didMutate); });
        q('[data-act="done"]').addEventListener('click', function () { m.close(didMutate); });

        function refreshItemStreams(prevIndicesMap) {
            if (state.itemCache && itemId) {
                delete state.itemCache[itemId];
                delete state.itemCache[normalizeGuid(itemId)];
            }
            var auth = getJellyfinAuthContext();
            var url = auth && auth.userId
                ? ('/Users/' + encodeURIComponent(auth.userId) + '/Items/' + encodeURIComponent(itemId))
                : ('/Items/' + encodeURIComponent(itemId));
            return apiFetch(url).then(function (fresh) {
                if (!fresh || !fresh.Id) {
                    return null;
                }
                currentItem = fresh;
                if (typeof putCachedItem === 'function') {
                    putCachedItem(fresh.Id, fresh);
                }
                var updatedSubs = extractSubtitleStreamsFromItem(fresh);
                var newlyAdded = null;
                if (prevIndicesMap) {
                    for (var i = updatedSubs.length - 1; i >= 0; i--) {
                        if (!prevIndicesMap[updatedSubs[i].Index]) {
                            newlyAdded = updatedSubs[i];
                            break;
                        }
                    }
                }
                renderExistingTracks();
                if (typeof opts.onSubtitleDownloaded === 'function') {
                    try { opts.onSubtitleDownloaded(fresh, newlyAdded); } catch (eCb) {}
                }
                return { item: fresh, newSub: newlyAdded };
            }).catch(function () {
                return null;
            });
        }

        function renderExistingTracks() {
            if (m.isClosed() || !existingEl) {
                return;
            }
            var subs = extractSubtitleStreamsFromItem(currentItem);
            if (!subs.length) {
                existingEl.innerHTML = '<div class="bfx-sub-existing-empty">No subtitle tracks currently attached to this title.</div>';
                return;
            }
            var chipsHtml = subs.map(function (s, idx) {
                var lbl = s.DisplayTitle || s.Title || s.Language || ('Subtitle ' + (idx + 1));
                var isExt = Boolean(s.IsExternal) && typeof s.Index === 'number';
                var isConfirm = pendingDeleteIdx === s.Index;
                return '<span class="bfx-sub-track-chip' + (isExt ? ' is-external' : '') + '">'
                    + '<span class="bfx-sub-track-chip-lbl">' + escapeHtml(lbl) + '</span>'
                    + (isExt
                        ? ('<button type="button" class="bfx-sub-track-del' + (isConfirm ? ' is-confirm' : '') + '" data-del-sub-idx="' + s.Index + '" title="' + (isConfirm ? 'Click again to delete external subtitle' : 'Delete external subtitle') + '" aria-label="Delete subtitle">'
                            + (isConfirm ? 'Delete?' : icon('close')) + '</button>')
                        : '')
                    + '</span>';
            }).join('');
            existingEl.innerHTML = '<div class="bfx-sub-existing-head">Current tracks (' + subs.length + ')</div>'
                + '<div class="bfx-sub-existing-list">' + chipsHtml + '</div>';
        }

        function renderResults() {
            if (m.isClosed() || !resultsEl) {
                return;
            }
            if (searching) {
                filterWrap.style.display = 'none';
                resultsEl.innerHTML = '<div class="bfx-sub-state"><span class="streamflix-inline-spinner"></span><span>Searching subtitle providers for ' + escapeHtml(getSelectedLangName()) + '…</span></div>';
                return;
            }
            if (lastError) {
                filterWrap.style.display = 'none';
                resultsEl.innerHTML = '<div class="bfx-sub-state is-error"><span>' + escapeHtml(lastError) + '</span><button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-sub-retry="1">' + iconLabel('refresh', 'Retry') + '</button></div>';
                return;
            }
            filterWrap.style.display = results.length > 6 ? '' : 'none';
            var qLower = (filterQuery || '').trim().toLowerCase();
            var visible = qLower
                ? results.filter(function (r) {
                    var hay = (String(r.Name || '') + ' ' + String(r.ProviderName || '') + ' ' + String(r.Format || '') + ' ' + String(r.Comment || '')).toLowerCase();
                    return hay.indexOf(qLower) !== -1;
                })
                : results;

            if (!visible.length) {
                var emptyText = results.length
                    ? 'No subtitle results match your filter.'
                    : (perfectToggle && perfectToggle.checked
                        ? ('No hash-matched subtitles found for ' + getSelectedLangName() + '. Uncheck "Hash match only" to broaden the search.')
                        : ('No subtitles found for ' + getSelectedLangName() + '. Make sure a subtitle provider plugin (such as OpenSubtitles) is installed and configured in Jellyfin Dashboard -> Plugins.'));
                resultsEl.innerHTML = '<div class="bfx-sub-state">' + escapeHtml(emptyText) + '</div>';
                return;
            }

            resultsEl.innerHTML = visible.map(function (r, idx) {
                var subId = String(r.Id || '');
                var title = String(r.Name || subId || ('Subtitle #' + (idx + 1)));
                var isDone = Boolean(subId && downloadedIds[subId]);
                var isBusy = Boolean(subId && pendingIds[subId]);
                var badges = [];
                if (r.IsHashMatch) {
                    badges.push('<span class="bfx-sub-badge is-hash">Hash Match</span>');
                }
                if (r.HearingImpaired) {
                    badges.push('<span class="bfx-sub-badge" title="Hearing Impaired (SDH)">HI</span>');
                }
                if (r.Forced) {
                    badges.push('<span class="bfx-sub-badge">Forced</span>');
                }
                if (r.Format) {
                    badges.push('<span class="bfx-sub-badge">' + escapeHtml(String(r.Format).toUpperCase()) + '</span>');
                }
                var metaParts = [];
                if (r.ProviderName) {
                    metaParts.push(String(r.ProviderName));
                }
                var dlText = formatCompactDownloadCount(r.DownloadCount);
                if (dlText) {
                    metaParts.push(dlText + ' downloads');
                }
                if (r.CommunityRating != null && Number(r.CommunityRating) > 0) {
                    metaParts.push('★ ' + Number(r.CommunityRating).toFixed(1));
                }
                if (r.FrameRate != null && Number(r.FrameRate) > 0) {
                    metaParts.push(Number(r.FrameRate).toFixed(3).replace(/\.?0+$/, '') + ' fps');
                }
                var btnClass = isDone
                    ? 'streamflix-ghost-btn bfx-sub-dl-btn is-done'
                    : 'streamflix-btn-primary bfx-sub-dl-btn';
                var btnLabel = isBusy
                    ? '<span>Downloading…</span>'
                    : (isDone ? iconLabel('check', 'Downloaded') : iconLabel('download', 'Download'));

                return '<div class="bfx-col-row bfx-sub-row' + (isDone ? ' is-member' : '') + '">'
                    + '  <div class="bfx-col-row-info">'
                    + '    <div class="bfx-col-row-name-wrap">'
                    + '      <span class="bfx-col-row-name">' + escapeHtml(title) + '</span>'
                    + badges.join('')
                    + '    </div>'
                    + (metaParts.length ? '<div class="bfx-col-row-meta">' + escapeHtml(metaParts.join(' · ')) + '</div>' : '')
                    + '  </div>'
                    + '  <button type="button" class="' + btnClass + (isBusy ? ' is-busy' : '') + '" data-sub-dl-id="' + escapeHtml(subId) + '"' + ((isBusy || isDone || !subId) ? ' disabled' : '') + '>'
                    + btnLabel
                    + '  </button>'
                    + '</div>';
            }).join('');
        }

        function runSearch() {
            if (m.isClosed()) {
                return;
            }
            var seq = ++searchSeq;
            selectedLang = String((langSel && langSel.value) || selectedLang || 'eng').trim().toLowerCase();
            if (!/^[a-z]{2,3}$/.test(selectedLang)) {
                selectedLang = 'eng';
            }
            saveJson(getSubtitleLangStorageKey(), selectedLang);
            perfectMatchOnly = Boolean(perfectToggle && perfectToggle.checked);
            searching = true;
            lastError = '';
            results = [];
            filterQuery = '';
            if (filterInput) {
                filterInput.value = '';
            }
            if (searchBtn) {
                searchBtn.disabled = true;
            }
            renderResults();

            var qs = perfectMatchOnly ? '?isPerfectMatch=true' : '';
            apiFetch('/Items/' + encodeURIComponent(itemId) + '/RemoteSearch/Subtitles/' + encodeURIComponent(selectedLang) + qs)
                .then(function (data) {
                    if (m.isClosed() || seq !== searchSeq) {
                        return;
                    }
                    searching = false;
                    if (searchBtn) {
                        searchBtn.disabled = false;
                    }
                    results = Array.isArray(data) ? data.filter(function (x) { return x && x.Id; }) : [];
                    renderResults();
                })
                .catch(function (err) {
                    if (m.isClosed() || seq !== searchSeq) {
                        return;
                    }
                    searching = false;
                    if (searchBtn) {
                        searchBtn.disabled = false;
                    }
                    var status = err && (err.status || err.httpStatus);
                    if (status === 403) {
                        lastError = 'Your Jellyfin account does not have permission to search or download subtitles (enable "Allow subtitle management" in Jellyfin Dashboard -> Users).';
                    } else if (status === 404) {
                        lastError = 'This media item could not be found on the server.';
                    } else {
                        lastError = (err && err.message) || 'Could not reach Jellyfin subtitle providers. Check that a subtitle plugin is enabled.';
                    }
                    renderResults();
                });
        }

        function downloadRemoteSubtitle(subId) {
            if (!subId || pendingIds[subId] || downloadedIds[subId] || m.isClosed()) {
                return;
            }
            var prevSubs = extractSubtitleStreamsFromItem(currentItem);
            var prevMap = {};
            prevSubs.forEach(function (s) { prevMap[s.Index] = true; });
            pendingIds[subId] = true;
            renderResults();

            apiFetch('/Items/' + encodeURIComponent(itemId) + '/RemoteSearch/Subtitles/' + encodeURIComponent(subId), {
                method: 'POST'
            }).then(function () {
                delete pendingIds[subId];
                downloadedIds[subId] = true;
                didMutate = true;
                renderResults();
                showToast('Subtitle downloaded.', 'success');
                // Slow storage may not expose the new stream yet: retry once (~1.1s total) before giving up.
                setTimeout(function () {
                    refreshItemStreams(prevMap).then(function (res) {
                        if (res && !res.newSub) {
                            setTimeout(function () {
                                refreshItemStreams(prevMap);
                            }, 650);
                        }
                    });
                }, 450);
            }).catch(function (err) {
                delete pendingIds[subId];
                renderResults();
                var msg = (err && err.status === 403)
                    ? 'Subtitle management permission is required on your Jellyfin account.'
                    : ((err && err.message) || 'Could not download this subtitle.');
                showToast(msg, 'error');
            });
        }

        function deleteExternalSubtitle(subIdx) {
            var safeIdx = parseInt(subIdx, 10);
            if (isNaN(safeIdx) || safeIdx < 0) {
                return;
            }
            if (pendingDeleteIdx !== safeIdx) {
                clearPendingDeleteTimer();
                pendingDeleteIdx = safeIdx;
                renderExistingTracks();
                var confirmBtn = existingEl && existingEl.querySelector('[data-del-sub-idx="' + safeIdx + '"]');
                if (confirmBtn) {
                    try { confirmBtn.focus(); } catch (eFoc) {}
                }
                pendingDeleteTimer = setTimeout(function () {
                    pendingDeleteTimer = null;
                    if (pendingDeleteIdx === safeIdx) {
                        pendingDeleteIdx = null;
                        renderExistingTracks();
                    }
                }, 4500);
                return;
            }
            clearPendingDeleteTimer();
            pendingDeleteIdx = null;
            apiFetch('/Videos/' + encodeURIComponent(itemId) + '/Subtitles/' + encodeURIComponent(String(safeIdx)), {
                method: 'DELETE'
            }).then(function () {
                didMutate = true;
                showToast('External subtitle removed.', 'success');
                if (typeof opts.onSubtitleDeleted === 'function') {
                    try { opts.onSubtitleDeleted(safeIdx); } catch (eDelCb) {}
                }
                refreshItemStreams(null);
            }).catch(function (err) {
                showToast((err && err.message) || 'Could not remove external subtitle.', 'error');
                renderExistingTracks();
            });
        }

        langSel.addEventListener('change', runSearch);
        perfectToggle.addEventListener('change', runSearch);
        searchBtn.addEventListener('click', runSearch);
        filterInput.addEventListener('input', function () {
            filterQuery = filterInput.value || '';
            renderResults();
        });
        resultsEl.addEventListener('click', function (ev) {
            var retryBtn = ev.target && ev.target.closest ? ev.target.closest('[data-sub-retry]') : null;
            if (retryBtn) {
                runSearch();
                return;
            }
            var btn = ev.target && ev.target.closest ? ev.target.closest('[data-sub-dl-id]') : null;
            if (btn && !btn.disabled) {
                downloadRemoteSubtitle(btn.getAttribute('data-sub-dl-id'));
            }
        });
        existingEl.addEventListener('click', function (ev) {
            var delBtn = ev.target && ev.target.closest ? ev.target.closest('[data-del-sub-idx]') : null;
            if (delBtn) {
                deleteExternalSubtitle(delBtn.getAttribute('data-del-sub-idx'));
            }
        });
        m.modal.addEventListener('click', function (ev) {
            if (pendingDeleteIdx !== null && !(ev.target && ev.target.closest && ev.target.closest('[data-del-sub-idx]'))) {
                clearPendingDeleteTimer();
                pendingDeleteIdx = null;
                renderExistingTracks();
            }
        });

        renderExistingTracks();
        if (!extractSubtitleStreamsFromItem(currentItem).length) {
            refreshItemStreams(null);
        }
        loadSubtitleCultures().then(function (loaded) {
            if (m.isClosed() || !Array.isArray(loaded) || !loaded.length) {
                return;
            }
            cultures = loaded;
            langSel.innerHTML = buildCultureOptionsHtml();
        });
        runSearch();
        if (typeof isTvOrDpadActive === 'function' && isTvOrDpadActive()) {
            try { (searchBtn || langSel).focus({ preventScroll: true }); } catch (eInitFoc) {}
        }
    }
