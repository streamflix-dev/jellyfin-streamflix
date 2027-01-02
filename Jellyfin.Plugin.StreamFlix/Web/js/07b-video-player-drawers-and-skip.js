/* StreamFlix Client (07b) — OSD Drawers, Track Picker, Skip Intro/Credits & Up Next */
    var SUB_STYLE_DEFAULTS = { size: 'md', color: 'white', bg: 'shadow', pos: 'default' };
    var SUB_STYLE_ALLOWED = {
        size: ['sm', 'md', 'lg', 'xl'],
        color: ['white', 'yellow', 'cyan'],
        bg: ['shadow', 'pill', 'box'],
        pos: ['default', 'raised']
    };
    var SUB_STYLE_ROWS = [
        ['Size', 'size', [['sm', 'S'], ['md', 'M'], ['lg', 'L'], ['xl', 'XL']]],
        ['Color', 'color', [['white', 'White'], ['yellow', 'Yellow'], ['cyan', 'Cyan']]],
        ['Backdrop', 'bg', [['shadow', 'Shadow'], ['pill', 'Pill'], ['box', 'Box']]],
        ['Position', 'pos', [['default', 'Bottom'], ['raised', 'Raised']]]
    ];
    var OSD_TRICKPLAY_CACHE_MAX = 8;

    function normalizeSubtitleStylePrefs(raw) {
        var r = (raw && typeof raw === 'object') ? raw : {};
        return {
            size: SUB_STYLE_ALLOWED.size.indexOf(r.size) !== -1 ? r.size : SUB_STYLE_DEFAULTS.size,
            color: SUB_STYLE_ALLOWED.color.indexOf(r.color) !== -1 ? r.color : SUB_STYLE_DEFAULTS.color,
            bg: SUB_STYLE_ALLOWED.bg.indexOf(r.bg) !== -1 ? r.bg : SUB_STYLE_DEFAULTS.bg,
            pos: SUB_STYLE_ALLOWED.pos.indexOf(r.pos) !== -1 ? r.pos : SUB_STYLE_DEFAULTS.pos
        };
    }

    function loadProfileSubtitleStylePrefs() {
        var pid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : 'default';
        return normalizeSubtitleStylePrefs(loadJson(SUBTITLE_STYLE_PREF_PREFIX + pid, null));
    }

    function saveProfileSubtitleStylePrefs(prefs) {
        var clean = normalizeSubtitleStylePrefs(prefs);
        var pid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : 'default';
        saveJson(SUBTITLE_STYLE_PREF_PREFIX + pid, clean);
        applySubtitleStylePrefs(clean);
        return clean;
    }

    // Shared by the Settings Subtitle Appearance modal (static allowlisted labels/values)
    function buildSubtitleStyleRowsHtml(stPrefs) {
        return SUB_STYLE_ROWS.map(function (row) {
            return '<div class="bfx-sub-style-row"><span>' + row[0] + '</span><div class="bfx-sub-style-pills">'
                + row[2].map(function (o) {
                    return '<button type="button" class="bfx-sub-mini-pill' + (stPrefs[row[1]] === o[0] ? ' is-on' : '') + '" data-sub-style-k="' + row[1] + '" data-sub-style-v="' + o[0] + '">' + o[1] + '</button>';
                }).join('')
                + '</div></div>';
        }).join('');
    }

    function applySubtitleStylePrefs(overridePrefs) {
        var root = document.documentElement;
        if (!root) {
            return;
        }
        var p = overridePrefs ? normalizeSubtitleStylePrefs(overridePrefs) : loadProfileSubtitleStylePrefs();
        root.setAttribute('data-bfx-sub-size', p.size);
        root.setAttribute('data-bfx-sub-color', p.color);
        root.setAttribute('data-bfx-sub-bg', p.bg);
        root.setAttribute('data-bfx-sub-pos', p.pos);
    }

    function isOsdGuid(id) {
        return /^[0-9a-f]{32}$/.test(normalizeGuid(id));
    }

    function resolveOsdTrickplaySpec(item) {
        if (!item || !item.Id || !item.Trickplay || typeof item.Trickplay !== 'object') {
            return null;
        }
        // Prefer the media source actually playing (multi-version items)
        var ps = osdState.playState || {};
        var msId = ps.MediaSourceId ? String(ps.MediaSourceId) : '';
        if (!msId && Array.isArray(item.MediaSources) && item.MediaSources[0] && item.MediaSources[0].Id) {
            msId = String(item.MediaSources[0].Id);
        }
        var byMs = (msId && item.Trickplay[msId]) || null;
        if (!byMs) {
            var msKeys = Object.keys(item.Trickplay);
            for (var k = 0; k < msKeys.length; k++) {
                if (item.Trickplay[msKeys[k]] && typeof item.Trickplay[msKeys[k]] === 'object') {
                    msId = msKeys[k];
                    byMs = item.Trickplay[msKeys[k]];
                    break;
                }
            }
        }
        if (!byMs || typeof byMs !== 'object') {
            return null;
        }
        var best = null;
        var bestDist = 999999;
        var widths = Object.keys(byMs);
        for (var i = 0; i < widths.length; i++) {
            var entry = byMs[widths[i]];
            var w = parseInt(entry && entry.Width || widths[i], 10);
            var h = parseInt(entry && entry.Height, 10);
            var tw = parseInt(entry && entry.TileWidth, 10);
            var th = parseInt(entry && entry.TileHeight, 10);
            var cnt = parseInt(entry && entry.ThumbnailCount, 10);
            var iv = parseInt(entry && entry.Interval, 10);
            if (!(w > 0 && h > 0 && tw > 0 && th > 0 && cnt > 0 && iv > 0)) {
                continue;
            }
            var dist = Math.abs(w - 280);
            if (dist < bestDist) {
                bestDist = dist;
                best = { mediaSourceId: msId, width: w, height: h, tileWidth: tw, tileHeight: th, count: cnt, intervalMs: iv };
            }
        }
        return best;
    }

    function hideOsdTrickplayPreview() {
        var el = document.getElementById('bfx-osd-trickplay');
        if (el) {
            el.classList.remove('is-visible');
        }
    }

    function clearOsdTrickplayTileCache() {
        var cache = osdState.trickplayTileCache || {};
        Object.keys(cache).forEach(function (k) {
            if (cache[k].url) {
                try { URL.revokeObjectURL(cache[k].url); } catch (eRevoke) {}
            }
        });
        osdState.trickplayTileCache = {};
    }

    // Tiles load through authenticated fetch into bounded Blob URLs, so the access token never lands in a URL or the DOM
    function fetchOsdTrickplayTile(path, normId, onReady) {
        var cache = osdState.trickplayTileCache;
        if (cache[path]) {
            cache[path].at = Date.now();
            return;
        }
        var fetchFn = nativeFetch || window.fetch;
        if (typeof fetchFn !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            osdState.trickplayFailedForId = normId;
            return;
        }
        var entry = { url: '', at: Date.now() };
        cache[path] = entry;
        var keys = Object.keys(cache);
        if (keys.length > OSD_TRICKPLAY_CACHE_MAX) {
            keys.sort(function (a, b) { return cache[a].at - cache[b].at; });
            keys.slice(0, keys.length - OSD_TRICKPLAY_CACHE_MAX).forEach(function (k) {
                if (cache[k].url) {
                    try { URL.revokeObjectURL(cache[k].url); } catch (eEvict) {}
                }
                delete cache[k];
            });
        }
        fetchFn(apiBase() + path, { headers: buildJellyfinAuthHeaders({ Accept: 'image/*' }) }).then(function (res) {
            if (!res.ok) {
                throw new Error('HTTP ' + res.status);
            }
            return res.blob();
        }).then(function (blob) {
            if (osdState.trickplayTileCache[path] === entry) {
                entry.url = URL.createObjectURL(blob);
                onReady();
            }
        }).catch(function () {
            if (osdState.trickplayTileCache[path] === entry) {
                delete osdState.trickplayTileCache[path];
                osdState.trickplayFailedForId = normId;
            }
        });
    }

    function bindOsdTrickplayScrubber(posSlider) {
        if (!posSlider || posSlider.__bfxTpBound) {
            return;
        }
        posSlider.__bfxTpBound = true;
        var want = null;
        // Move the sprite only once the wanted tile sheet is decoded so the previous sheet never flashes a wrong frame
        var paintTile = function () {
            var card = document.getElementById('bfx-osd-trickplay');
            var frameEl = card && card.querySelector('.bfx-tp-frame');
            var imgEl = card && card.querySelector('.bfx-tp-img');
            var entry = want && osdState.trickplayTileCache[want.path];
            if (!frameEl || !imgEl || !entry || !entry.url) {
                return;
            }
            var apply = function () {
                var w = want;
                var e = w && osdState.trickplayTileCache[w.path];
                if (!e || e.url !== imgEl.__bfxTileUrl) {
                    return;
                }
                frameEl.style.width = w.dispW + 'px';
                frameEl.style.height = w.dispH + 'px';
                imgEl.style.width = (w.dispW * w.cols) + 'px';
                imgEl.style.height = (w.dispH * w.rows) + 'px';
                imgEl.style.transform = 'translate3d(' + (-w.col * w.dispW) + 'px,' + (-w.row * w.dispH) + 'px,0)';
                frameEl.classList.remove('hide');
            };
            if (imgEl.__bfxTileUrl !== entry.url) {
                imgEl.__bfxTileUrl = entry.url;
                imgEl.onload = apply;
                imgEl.onerror = function () {
                    osdState.trickplayFailedForId = want ? want.normId : '';
                    frameEl.classList.add('hide');
                };
                imgEl.src = entry.url;
            } else if (imgEl.complete) {
                apply();
            }
        };
        var showAtClientX = function (clientX) {
            var item = osdState.info;
            var v = osdState.video;
            var durSec = (item && Number(item.RunTimeTicks) > 0)
                ? (Number(item.RunTimeTicks) / 10000000)
                : (v && isFinite(v.duration) && v.duration > 0 ? v.duration : 0);
            if (!(durSec > 0)) {
                hideOsdTrickplayPreview();
                return;
            }
            var rect = posSlider.getBoundingClientRect ? posSlider.getBoundingClientRect() : null;
            if (!rect || !(rect.width > 10)) {
                return;
            }
            var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            var targetSec = ratio * durSec;
            var card = document.getElementById('bfx-osd-trickplay');
            if (!card) {
                card = document.createElement('div');
                card.id = 'bfx-osd-trickplay';
                card.setAttribute('aria-hidden', 'true');
                card.innerHTML = ''
                    + '<div class="bfx-tp-frame hide"><img class="bfx-tp-img" alt="" /></div>'
                    + '<div class="bfx-tp-meta">'
                    + '  <span class="bfx-tp-time"></span>'
                    + '  <span class="bfx-tp-chap"></span>'
                    + '</div>';
                document.body.appendChild(card);
            }
            var frameEl = card.querySelector('.bfx-tp-frame');
            var timeEl = card.querySelector('.bfx-tp-time');
            var chapEl = card.querySelector('.bfx-tp-chap');

            var normId = item && item.Id ? normalizeGuid(item.Id) : '';
            var spec = (normId && osdState.trickplayFailedForId !== normId) ? resolveOsdTrickplaySpec(item) : null;
            if (spec) {
                var thumbIdx = Math.max(0, Math.min(spec.count - 1, Math.floor((targetSec * 1000) / spec.intervalMs)));
                var perTile = spec.tileWidth * spec.tileHeight;
                var within = thumbIdx % perTile;
                var dispW = Math.min(208, Math.max(140, spec.width));
                var tilePath = '/Videos/' + encodeURIComponent(item.Id) + '/Trickplay/' + spec.width + '/' + Math.floor(thumbIdx / perTile) + '.jpg'
                    + (isOsdGuid(spec.mediaSourceId) ? ('?mediaSourceId=' + encodeURIComponent(spec.mediaSourceId)) : '');
                want = {
                    path: tilePath,
                    normId: normId,
                    dispW: dispW,
                    dispH: Math.round(spec.height * dispW / spec.width),
                    cols: spec.tileWidth,
                    rows: spec.tileHeight,
                    col: within % spec.tileWidth,
                    row: Math.floor(within / spec.tileWidth)
                };
                fetchOsdTrickplayTile(tilePath, normId, paintTile);
                paintTile();
            } else {
                want = null;
                if (frameEl) {
                    frameEl.classList.add('hide');
                }
            }

            if (timeEl) {
                timeEl.textContent = formatClockHmsFromSec(targetSec);
            }
            if (chapEl) {
                var chaps = getOsdItemChapters();
                var chName = '';
                for (var ci = 0; ci < chaps.length; ci++) {
                    if (targetSec >= chaps[ci].startSec && targetSec < chaps[ci].endSec) {
                        chName = chaps[ci].name;
                        break;
                    }
                }
                chapEl.textContent = chName;
                chapEl.style.display = chName ? 'block' : 'none';
            }

            var cardW = spec ? Math.min(220, Math.max(152, spec.width + 12)) : 124;
            var leftPx = Math.max(12, Math.min((window.innerWidth || 1280) - cardW - 12, Math.round(clientX - cardW / 2)));
            var bottomPx = Math.max(76, Math.round((window.innerHeight || 720) - rect.top + 14));
            card.style.left = leftPx + 'px';
            card.style.bottom = bottomPx + 'px';
            card.classList.add('is-visible');
        };
        posSlider.addEventListener('mousemove', function (ev) {
            showAtClientX(ev.clientX);
        });
        posSlider.addEventListener('touchmove', function (ev) {
            if (ev.touches && ev.touches[0]) {
                showAtClientX(ev.touches[0].clientX);
            }
        }, { passive: true });
        ['mouseleave', 'pointerleave', 'touchend', 'touchcancel', 'pointercancel'].forEach(function (evName) {
            posSlider.addEventListener(evName, hideOsdTrickplayPreview);
        });
    }

    function closeOsdEpisodesDrawer() {
        osdState.episodesOpen = false;
        var el = document.getElementById('streamflix-osd-episodes');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
        syncOsdExtraButtons();
    }

    function closeOsdOverlays() {
        var closed = Boolean(osdState.episodesOpen);
        closeOsdEpisodesDrawer();
        return collapseInPlayerWatchPartyChat(false) || closed;
    }

    function toggleOsdEpisodesDrawer() {
        if (osdState.episodesOpen && document.getElementById('streamflix-osd-episodes')) {
            closeOsdEpisodesDrawer();
            return;
        }
        hideOsdPaused();
        hideOsdUpNextCard();
        osdState.episodesOpen = true;
        syncOsdExtraButtons();

        var it = osdState.info || {};
        var hasSeries = Boolean(it.Type === 'Episode' || it.SeriesId || isCurrentOsdEpisode());
        var chapters = getOsdItemChapters();
        var hasChapters = chapters.length >= 2;
        var versions = (it && typeof getItemPlayableMediaSources === 'function') ? getItemPlayableMediaSources(it) : [];
        var hasVersions = versions.length >= 2;
        var drawerModes = [];
        if (hasSeries) { drawerModes.push({ id: 'episodes', label: sfT('episodes') }); }
        if (hasChapters) { drawerModes.push({ id: 'chapters', label: sfT('chapters') + ' (' + chapters.length + ')' }); }
        if (hasVersions) { drawerModes.push({ id: 'versions', label: 'Versions (' + versions.length + ')' }); }
        osdState.drawerMode = drawerModes.length ? drawerModes[0].id : (hasSeries ? 'episodes' : 'chapters');
        var seriesTitle = it.SeriesName || osdDisplayInfo().title || (hasSeries ? sfT('episodes') : (hasChapters ? sfT('chapters') : 'Versions'));
        var curEpId = it.Id || '';
        var seriesId = it.SeriesId || '';
        var kickerParts = [];
        if (hasSeries) { kickerParts.push(drawerModes.length === 1 ? 'Episodes & Seasons' : sfT('episodes')); }
        if (hasChapters) { kickerParts.push(sfT('chapters')); }
        if (hasVersions) { kickerParts.push('Versions'); }
        var kickerLabel = kickerParts.join(' · ') || sfT('chapters');

        var existing = document.getElementById('streamflix-osd-episodes');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }

        var modeBarHtml = '';
        if (drawerModes.length >= 2) {
            modeBarHtml = '<div class="bfx-osd-drawer-mode-bar" id="streamflix-osd-drawer-mode">'
                + drawerModes.map(function (dm) {
                    return '<button type="button" class="bfx-osd-mode-pill' + (dm.id === osdState.drawerMode ? ' is-on' : '') + '" data-drawer-mode="' + escapeHtml(dm.id) + '">' + escapeHtml(dm.label) + '</button>';
                }).join('')
                + '</div>';
        }

        var wrap = document.createElement('div');
        wrap.id = 'streamflix-osd-episodes';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-label', kickerLabel);
        wrap.innerHTML = ''
            + '<div class="bfx-osd-drawer-scrim" data-ep-dismiss="1"></div>'
            + '<aside class="bfx-osd-drawer-panel">'
            + '  <div class="bfx-osd-drawer-head">'
            + '    <div class="bfx-osd-drawer-titles">'
            + '      <div class="bfx-osd-drawer-kicker">' + escapeHtml(kickerLabel) + '</div>'
            + '      <h3 class="bfx-osd-drawer-title">' + escapeHtml(seriesTitle) + '</h3>'
            + '    </div>'
            + '    <button type="button" class="bfx-osd-drawer-close" id="streamflix-osd-ep-close" title="Close" aria-label="Close">' + icon('close') + '</button>'
            + '  </div>'
            + modeBarHtml
            + '  <div class="bfx-osd-season-tabs" id="streamflix-osd-season-tabs"></div>'
            + '  <div class="bfx-osd-ep-list" id="streamflix-osd-ep-list">'
            + '    <div class="bfx-osd-ep-loading"><span class="streamflix-inline-spinner"></span><span>Loading…</span></div>'
            + '  </div>'
            + '</aside>';
        document.body.appendChild(wrap);

        wrap.querySelector('[data-ep-dismiss]').addEventListener('click', closeOsdEpisodesDrawer);
        wrap.querySelector('#streamflix-osd-ep-close').addEventListener('click', closeOsdEpisodesDrawer);

        var listEl = wrap.querySelector('#streamflix-osd-ep-list');
        var tabsEl = wrap.querySelector('#streamflix-osd-season-tabs');
        var loadedEps = null;

        function renderVersionsView() {
            tabsEl.style.display = 'none';
            if (!hasVersions) {
                listEl.innerHTML = '<div class="bfx-osd-ep-empty">Only one version is available for this title.</div>';
                return;
            }
            var activeMs = typeof getOsdActiveMediaSource === 'function' ? getOsdActiveMediaSource(it) : null;
            var activeMsNorm = (activeMs && activeMs.Id) ? normalizeGuid(activeMs.Id) : '';
            var entries = typeof buildMediaSourceDisplayList === 'function'
                ? buildMediaSourceDisplayList(it, versions)
                : versions.map(function (ms, idx) {
                    return { id: String(ms.Id), source: ms, label: 'Version ' + (idx + 1), detailMeta: '', specs: null };
                });
            var entryById = Object.create(null);
            listEl.innerHTML = entries.map(function (entry, idx) {
                entryById[entry.id] = entry;
                var isNow = activeMsNorm ? (normalizeGuid(entry.id) === activeMsNorm) : (idx === 0);
                var rtText = (entry.specs && entry.specs.runTimeTicks > 0) ? formatRuntimeTicks(entry.specs.runTimeTicks).trim().replace(/ /g, '\u00a0') : '';
                var metaLine = entry.detailMeta || '';
                if (metaLine && metaLine.toLowerCase() === String(entry.label || '').toLowerCase()) {
                    metaLine = '';
                }
                return ''
                    + '<button type="button" class="bfx-osd-ep-card bfx-osd-ver-card' + (isNow ? ' is-current' : '') + '" data-ver-id="' + escapeHtml(entry.id) + '">'
                    + '  <div class="bfx-osd-ch-badge bfx-osd-ver-ico" aria-hidden="true">' + icon('layers') + '</div>'
                    + '  <div class="bfx-osd-ep-body">'
                    + '    <div class="bfx-osd-ep-top bfx-osd-ver-top">'
                    + '      <span class="bfx-osd-ep-name">' + escapeHtml(entry.label) + '</span>'
                    + (isNow
                        ? '<span class="bfx-osd-ver-badge">Playing</span>'
                        : (rtText ? '<span class="bfx-osd-ep-dur">' + escapeHtml(rtText) + '</span>' : ''))
                    + '    </div>'
                    + (metaLine || (isNow && rtText)
                        ? ('<div class="bfx-osd-ep-desc bfx-osd-ver-meta">' + escapeHtml([metaLine, isNow ? rtText : ''].filter(Boolean).join(' · ')) + '</div>')
                        : '')
                    + '  </div>'
                    + '</button>';
            }).join('');

            Array.prototype.forEach.call(listEl.querySelectorAll('[data-ver-id]'), function (btn) {
                btn.addEventListener('click', function () {
                    var vid = btn.getAttribute('data-ver-id');
                    var entry = entryById[vid];
                    if (!entry || !entry.source) {
                        return;
                    }
                    if (activeMsNorm && normalizeGuid(entry.id) === activeMsNorm) {
                        closeOsdEpisodesDrawer();
                        if (osdState.video && osdState.video.paused) {
                            try { osdState.video.play(); } catch (eVp) {}
                        }
                        return;
                    }
                    switchOsdMediaSource(it, entry.source);
                });
            });
            var curVerCard = listEl.querySelector('.bfx-osd-ver-card.is-current');
            if (isTvOrDpadActive()) {
                var focusVer = curVerCard || listEl.querySelector('.bfx-osd-ver-card');
                if (focusVer) {
                    try { focusVer.focus({ preventScroll: true }); } catch (eVf) {}
                }
            }
        }

        function renderChaptersView() {
            tabsEl.style.display = 'none';
            var v = osdState.video;
            var curPos = v ? (Number(v.currentTime) || 0) : 0;
            if (typeof getEffectiveVideoPositionSec === 'function' && v && osdState.info && Number(osdState.info.RunTimeTicks) > 0) {
                var itemDurSec = Number(osdState.info.RunTimeTicks) / 10000000;
                if (itemDurSec > 60 && (!isFinite(v.duration) || v.duration < itemDurSec * 0.85)) {
                    curPos = getEffectiveVideoPositionSec(v);
                }
            }
            if (!chapters.length) {
                listEl.innerHTML = '<div class="bfx-osd-ep-empty">No chapters available for this title.</div>';
                return;
            }
            listEl.innerHTML = chapters.map(function (ch) {
                var isNow = curPos >= ch.startSec && curPos < ch.endSec;
                var spanMins = Math.max(1, Math.round((ch.endSec - ch.startSec) / 60));
                var chImg = (curEpId && ch.imageTag)
                    ? (apiBase() + '/Items/' + encodeURIComponent(curEpId) + '/Images/Chapter/' + ch.index + '?maxWidth=320&quality=84&tag=' + encodeURIComponent(ch.imageTag))
                    : '';
                return ''
                    + '<button type="button" class="bfx-osd-ep-card bfx-osd-ch-card' + (isNow ? ' is-current' : '') + '" data-ch-sec="' + ch.startSec + '">'
                    + (chImg
                        ? ('<div class="bfx-osd-ep-thumb"><img loading="lazy" src="' + escapeHtml(chImg) + '" alt="" data-bfx-img="fade" />'
                            + (isNow ? '<span class="bfx-osd-ep-now">Now</span>' : '<span class="bfx-osd-ep-play">' + icon('play') + '</span>')
                            + '</div>')
                        : ('<div class="bfx-osd-ch-badge">' + (ch.index + 1) + '</div>'))
                    + '  <div class="bfx-osd-ep-body">'
                    + '    <div class="bfx-osd-ep-top">'
                    + '      <span class="bfx-osd-ep-name">' + escapeHtml(ch.name) + '</span>'
                    + '      <span class="bfx-osd-ep-dur">' + escapeHtml(formatClockHmsFromSec(ch.startSec)) + '</span>'
                    + '    </div>'
                    + '    <div class="bfx-osd-ep-desc">' + spanMins + ' min' + (isNow ? ' · Playing now' : '') + '</div>'
                    + '  </div>'
                    + '</button>';
            }).join('');
            hydrateCompleteImages(listEl);
            Array.prototype.forEach.call(listEl.querySelectorAll('[data-ch-sec]'), function (btn) {
                btn.addEventListener('click', function () {
                    var targetSec = parseFloat(btn.getAttribute('data-ch-sec')) || 0;
                    if (seekOsdToSeconds(targetSec)) {
                        closeOsdEpisodesDrawer();
                        if (osdState.video && osdState.video.paused) {
                            try { osdState.video.play(); } catch (eP) {}
                        }
                    }
                });
            });
            var curCard = listEl.querySelector('.bfx-osd-ch-card.is-current');
            if (curCard && curCard.scrollIntoView) {
                try { curCard.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (eS) {}
            }
        }

        var modeBar = wrap.querySelector('#streamflix-osd-drawer-mode');
        var syncModeBarActivePill = function () {
            if (!modeBar) { return; }
            Array.prototype.forEach.call(modeBar.querySelectorAll('[data-drawer-mode]'), function (b) {
                b.classList.toggle('is-on', b.getAttribute('data-drawer-mode') === osdState.drawerMode);
            });
        };
        if (modeBar) {
            Array.prototype.forEach.call(modeBar.querySelectorAll('[data-drawer-mode]'), function (mb) {
                mb.addEventListener('click', function () {
                    osdState.drawerMode = mb.getAttribute('data-drawer-mode') || 'episodes';
                    syncModeBarActivePill();
                    if (osdState.drawerMode === 'chapters') {
                        safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
                    } else if (osdState.drawerMode === 'versions') {
                        safeRenderBoundary('osd:versions-drawer', renderVersionsView);
                    } else if (loadedEps && typeof loadedEps.__renderEpisodes === 'function') {
                        safeRenderBoundary('osd:episodes-drawer', loadedEps.__renderEpisodes);
                    }
                });
            });
        }

        if (!hasSeries) {
            if (osdState.drawerMode === 'versions') {
                safeRenderBoundary('osd:versions-drawer', renderVersionsView);
            } else {
                safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
            }
            return;
        }

        fetchOsdSeriesEpisodes(seriesId).then(function (eps) {
            if (!osdState.episodesOpen || !wrap.parentNode) {
                return;
            }
            if (!eps.length) {
                if (osdState.drawerMode === 'versions' && hasVersions) {
                    syncModeBarActivePill();
                    safeRenderBoundary('osd:versions-drawer', renderVersionsView);
                    return;
                }
                if (osdState.drawerMode === 'chapters' && hasChapters) {
                    syncModeBarActivePill();
                    safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
                    return;
                }
                if (hasChapters) {
                    osdState.drawerMode = 'chapters';
                    syncModeBarActivePill();
                    safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
                    return;
                }
                if (hasVersions) {
                    osdState.drawerMode = 'versions';
                    syncModeBarActivePill();
                    safeRenderBoundary('osd:versions-drawer', renderVersionsView);
                    return;
                }
                listEl.innerHTML = '<div class="bfx-osd-ep-empty">No other episodes found for this series.</div>';
                return;
            }
            var seasonsMap = {};
            var seasonNums = [];
            var epById = {};
            eps.forEach(function (ep) {
                if (ep && ep.Id) {
                    epById[ep.Id] = ep;
                }
                var sNum = ep.ParentIndexNumber || 1;
                if (!seasonsMap[sNum]) {
                    seasonsMap[sNum] = [];
                    seasonNums.push(sNum);
                }
                seasonsMap[sNum].push(ep);
            });
            var activeSeason = (it.ParentIndexNumber && seasonsMap[it.ParentIndexNumber])
                ? it.ParentIndexNumber
                : seasonNums[0];
            osdState.selectedSeason = activeSeason;

            function renderDrawerSeason() {
                tabsEl.innerHTML = seasonNums.map(function (sNum) {
                    var on = sNum === activeSeason;
                    return '<button type="button" class="bfx-osd-season-tab' + (on ? ' active' : '') + '" data-season-num="' + sNum + '">Season ' + sNum + '</button>';
                }).join('');
                tabsEl.style.display = seasonNums.length > 1 ? 'flex' : 'none';

                var sEps = seasonsMap[activeSeason] || [];
                listEl.innerHTML = sEps.map(function (ep, idx) {
                    var isCurrent = curEpId && normalizeGuid(ep.Id) === normalizeGuid(curEpId);
                    var pct = (ep.UserData && ep.UserData.PlayedPercentage) ? Math.min(100, Math.max(3, Math.round(ep.UserData.PlayedPercentage))) : 0;
                    var played = Boolean(ep.UserData && ep.UserData.Played);
                    var dur = formatRuntimeTicks(ep.RunTimeTicks);
                    var epNum = ep.IndexNumber != null ? ep.IndexNumber : (idx + 1);
                    return ''
                        + '<button type="button" class="bfx-osd-ep-card' + (isCurrent ? ' is-current' : '') + '" data-ep-id="' + escapeHtml(ep.Id) + '">'
                        + '  <div class="bfx-osd-ep-thumb">'
                        + '    <img loading="lazy" src="' + escapeHtml(getItemBackdropUrl(ep, 400)) + '" alt="" data-bfx-img="fade" />'
                        + (isCurrent
                            ? '<span class="bfx-osd-ep-now">Playing</span>'
                            : '<span class="bfx-osd-ep-play">' + icon('play') + '</span>')
                        + (!isCurrent && played ? '<span class="bfx-osd-ep-watched" title="Watched">' + icon('check') + '</span>' : '')
                        + (pct > 0 ? '<span class="bfx-osd-ep-bar"><i style="width:' + pct + '%"></i></span>' : '')
                        + '  </div>'
                        + '  <div class="bfx-osd-ep-body">'
                        + '    <div class="bfx-osd-ep-top">'
                        + '      <span class="bfx-osd-ep-name">' + epNum + '. ' + escapeHtml(ep.Name || ('Episode ' + epNum)) + '</span>'
                        + (dur ? '<span class="bfx-osd-ep-dur">' + escapeHtml(dur.trim()) + '</span>' : '')
                        + '    </div>'
                        + (ep.Overview ? '<div class="bfx-osd-ep-desc">' + escapeHtml(ep.Overview) + '</div>' : '')
                        + '  </div>'
                        + '</button>';
                }).join('');
                hydrateCompleteImages(listEl);

                Array.prototype.forEach.call(tabsEl.querySelectorAll('[data-season-num]'), function (tb) {
                    tb.addEventListener('click', function () {
                        activeSeason = parseInt(tb.getAttribute('data-season-num'), 10) || seasonNums[0];
                        osdState.selectedSeason = activeSeason;
                        renderDrawerSeason();
                    });
                });

                Array.prototype.forEach.call(listEl.querySelectorAll('[data-ep-id]'), function (cardBtn) {
                    cardBtn.addEventListener('click', function () {
                        var eid = cardBtn.getAttribute('data-ep-id');
                        if (curEpId && normalizeGuid(eid) === normalizeGuid(curEpId)) {
                            closeOsdEpisodesDrawer();
                            if (osdState.video && osdState.video.paused) {
                                try { osdState.video.play(); } catch (e) {}
                            }
                            return;
                        }
                        playEpisodeFromOsd(epById[eid] || { Id: eid });
                    });
                });

                var curCardEl = listEl.querySelector('.bfx-osd-ep-card.is-current');
                if (curCardEl && curCardEl.scrollIntoView) {
                    try { curCardEl.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) {}
                }
                if (isTvOrDpadActive()) {
                    var focusCard = curCardEl || listEl.querySelector('.bfx-osd-ep-card');
                    if (focusCard) {
                        try { focusCard.focus({ preventScroll: true }); } catch (e) {}
                    }
                }
            }

            loadedEps = { __renderEpisodes: renderDrawerSeason };
            if (osdState.drawerMode === 'chapters') {
                safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
            } else if (osdState.drawerMode === 'versions') {
                safeRenderBoundary('osd:versions-drawer', renderVersionsView);
            } else {
                safeRenderBoundary('osd:episodes-drawer', renderDrawerSeason);
            }
        });
    }

    function applyOsdTrackSelection(kind, idx) {
        var safeIdx = parseInt(idx, 10);
        if (isNaN(safeIdx) || safeIdx < -1 || safeIdx > 999) {
            return;
        }
        if (kind === 'audio') {
            osdState.audioIndex = safeIdx;
        } else {
            osdState.subtitleIndex = safeIdx;
        }
        var appliedViaPm = false;
        // 1. Direct Jellyfin playbackManager if exposed in global scope
        try {
            var pm = window.StreamFlixPlaybackManager || window.playbackManager;
            if (pm) {
                if (kind === 'audio' && typeof pm.setAudioStreamIndex === 'function') {
                    pm.setAudioStreamIndex(safeIdx);
                    appliedViaPm = true;
                } else if (kind === 'subtitle' && typeof pm.setSubtitleStreamIndex === 'function') {
                    pm.setSubtitleStreamIndex(safeIdx);
                    appliedViaPm = true;
                }
            }
        } catch (ePm) {}

        // 2. Jellyfin Session Command API — always target the device session with SupportsRemoteControl: true
        if (!appliedViaPm) {
            var sendSessionTrackCmd = function (sid) {
                if (!isSafeJellyfinSessionId(sid)) {
                    return;
                }
                var cmdName = kind === 'audio' ? 'SetAudioStreamIndex' : 'SetSubtitleStreamIndex';
                apiFetch('/Sessions/' + encodeURIComponent(sid) + '/Command', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        Name: cmdName,
                        Arguments: { Index: String(safeIdx) }
                    })
                }).catch(function () {});
            };
            if (osdState.sessionId && osdState.sessionSupportsRemote) {
                sendSessionTrackCmd(osdState.sessionId);
            } else {
                var auth = getJellyfinAuthContext();
                var devId = '';
                try {
                    devId = window.ApiClient && typeof window.ApiClient.deviceId === 'function' ? window.ApiClient.deviceId() : '';
                } catch (eDev) {}
                if (devId) {
                    apiFetch('/Sessions?deviceId=' + encodeURIComponent(devId)).then(function (sessions) {
                        var list = Array.isArray(sessions) ? sessions : [];
                        var fallback = null;
                        for (var k = 0; k < list.length; k++) {
                            if (list[k] && list[k].NowPlayingItem) {
                                fallback = list[k];
                                break;
                            }
                        }
                        var targetSess = pickControllableSessionFromList(list, fallback || list[0] || null, auth.userId);
                        if (targetSess && targetSess.Id) {
                            osdState.sessionId = targetSess.Id;
                            osdState.sessionSupportsRemote = Boolean(targetSess.SupportsRemoteControl);
                            sendSessionTrackCmd(targetSess.Id);
                        } else if (osdState.sessionId) {
                            sendSessionTrackCmd(osdState.sessionId);
                        }
                    }).catch(function () {
                        if (osdState.sessionId) {
                            sendSessionTrackCmd(osdState.sessionId);
                        }
                    });
                } else if (osdState.sessionId) {
                    sendSessionTrackCmd(osdState.sessionId);
                }
            }
        }
    }

    function hideOsdUpNextCard() {
        osdState.upNextVisible = false;
        if (osdState.upNextTimer) {
            clearInterval(osdState.upNextTimer);
            osdState.upNextTimer = null;
        }
        var el = document.getElementById('streamflix-osd-upnext');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
    }

    function formatShortClockSec(sec) {
        var total = Math.max(0, Math.round(Number(sec) || 0));
        var mins = Math.floor(total / 60);
        var rem = total % 60;
        return mins + ':' + (rem < 10 ? '0' : '') + rem;
    }

    function normalizeSkipSegmentKind(rawType) {
        var low = String(rawType || '').trim().toLowerCase();
        if (!low) {
            return '';
        }
        if (low === 'intro' || low === 'introduction' || low === 'opening') {
            return 'intro';
        }
        if (low === 'recap' || low === 'previously') {
            return 'recap';
        }
        if (low === 'commercial' || low === 'ad' || low === 'advertisement') {
            return 'commercial';
        }
        if (low === 'preview' || low === 'nextepisodepreview') {
            return 'preview';
        }
        if (low === 'outro' || low === 'credits' || low === 'endcredits' || low === 'ending') {
            return 'outro';
        }
        return '';
    }

    function getSkipSegmentLabel(kind) {
        if (kind === 'recap') { return sfT('skip_recap'); }
        if (kind === 'commercial') { return sfT('skip_ad'); }
        if (kind === 'preview') { return sfT('skip_preview'); }
        if (kind === 'outro') { return sfT('skip_credits'); }
        return sfT('skip_intro');
    }

    function parseAllSkipSegments(item, mediaSegmentsRes, introSkipperV2Res, introTimestampsV1Res) {
        var rawList = [];
        var pushSeg = function (kind, startSec, endSec) {
            var s = Number(startSec);
            var e = Number(endSec);
            if (!kind || !isFinite(s) || !isFinite(e) || s < 0 || e <= s + 2.5) {
                return;
            }
            rawList.push({
                kind: kind,
                label: getSkipSegmentLabel(kind),
                startSec: Math.round(s * 10) / 10,
                endSec: Math.round(e * 10) / 10,
                key: kind + ':' + Math.round(s) + ':' + Math.round(e)
            });
        };

        // 1. Jellyfin 10.10+ / 12.x native /MediaSegments/{itemId}
        var msItems = (mediaSegmentsRes && Array.isArray(mediaSegmentsRes.Items))
            ? mediaSegmentsRes.Items
            : (Array.isArray(mediaSegmentsRes) ? mediaSegmentsRes : []);
        msItems.forEach(function (ms) {
            if (!ms) { return; }
            var k = normalizeSkipSegmentKind(ms.Type || ms.type);
            var sTicks = ms.StartTicks != null ? Number(ms.StartTicks) : Number(ms.startTicks);
            var eTicks = ms.EndTicks != null ? Number(ms.EndTicks) : Number(ms.endTicks);
            if (k && isFinite(sTicks) && isFinite(eTicks)) {
                pushSeg(k, sTicks / 10000000, eTicks / 10000000);
            }
        });

        // 2. Intro Skipper plugin v2 (/Episode/{id}/IntroSkipperSegments)
        if (introSkipperV2Res && typeof introSkipperV2Res === 'object' && !Array.isArray(introSkipperV2Res)) {
            Object.keys(introSkipperV2Res).forEach(function (segKey) {
                var segObj = introSkipperV2Res[segKey];
                if (!segObj || typeof segObj !== 'object') { return; }
                var k = normalizeSkipSegmentKind(segObj.SegmentType || segKey);
                var st = segObj.Start != null ? segObj.Start : (segObj.IntroStart != null ? segObj.IntroStart : segObj.start);
                var en = segObj.End != null ? segObj.End : (segObj.IntroEnd != null ? segObj.IntroEnd : segObj.end);
                if (k && st != null && en != null) {
                    pushSeg(k, st, en);
                }
            });
        }

        // 3. Intro Skipper plugin v1 classic (/Episode/{id}/IntroTimestamps)
        if (introTimestampsV1Res && typeof introTimestampsV1Res === 'object') {
            var v1Valid = introTimestampsV1Res.Valid !== false && introTimestampsV1Res.valid !== false;
            var v1Start = introTimestampsV1Res.IntroStart != null ? introTimestampsV1Res.IntroStart : introTimestampsV1Res.introStart;
            var v1End = introTimestampsV1Res.IntroEnd != null ? introTimestampsV1Res.IntroEnd : introTimestampsV1Res.introEnd;
            if (v1Valid && v1Start != null && v1End != null) {
                pushSeg('intro', v1Start, v1End);
            }
        }

        // 4. Embedded Chapter markers fallback (when no MediaSegments / Intro Skipper segment covered that kind)
        var chapters = item && Array.isArray(item.Chapters) ? item.Chapters : [];
        if (chapters.length > 0) {
            var itemDurSec = (Number(item && item.RunTimeTicks) || 0) / 10000000;
            for (var cIdx = 0; cIdx < chapters.length; cIdx++) {
                var ch = chapters[cIdx];
                if (!ch || !ch.Name) { continue; }
                var chName = String(ch.Name).trim();
                var chStart = (Number(ch.StartPositionTicks) || 0) / 10000000;
                var nextCh = chapters[cIdx + 1];
                var chEnd = nextCh
                    ? ((Number(nextCh.StartPositionTicks) || 0) / 10000000)
                    : (itemDurSec > chStart ? itemDurSec : 0);
                if (chEnd <= chStart + 3) { continue; }
                var chKind = '';
                if (/^(intro|introduction|opening|op|opening\s*credits|theme|main\s*titles)$/i.test(chName) && (chEnd - chStart) <= 240) {
                    chKind = 'intro';
                } else if (/^(recap|previously(\s*on)?)$/i.test(chName) && (chEnd - chStart) <= 240) {
                    chKind = 'recap';
                } else if (/^(end\s*credits|credits|outro|ending|ed)$/i.test(chName)) {
                    chKind = 'outro';
                }
                if (chKind && !rawList.some(function (existing) { return existing.kind === chKind && Math.abs(existing.startSec - chStart) < 8; })) {
                    pushSeg(chKind, chStart, chEnd);
                }
            }
        }

        rawList.sort(function (a, b) { return a.startSec - b.startSec; });
        var deduped = [];
        rawList.forEach(function (seg) {
            var dup = deduped.some(function (d) {
                return d.kind === seg.kind && Math.abs(d.startSec - seg.startSec) < 3 && Math.abs(d.endSec - seg.endSec) < 4;
            });
            if (!dup) {
                deduped.push(seg);
            }
        });
        return deduped;
    }

    function fetchOsdSkipSegments(item) {
        if (!item || !item.Id) {
            osdState.segments = [];
            osdState.segmentsForId = '';
            return;
        }
        var normId = normalizeGuid(item.Id);
        if (osdState.segmentsForId === normId) {
            return;
        }
        osdState.segmentsForId = normId;
        if (Array.isArray(osdState.segmentsCache[normId])) {
            osdState.segments = osdState.segmentsCache[normId];
            checkOsdSkipSegment();
            return;
        }
        var iid = encodeURIComponent(item.Id);
        var isEpisodeItem = String(item.Type || '') === 'Episode';
        var pMediaSegs = apiFetch('/MediaSegments/' + iid).catch(function () { return null; });
        var pIntroV2 = isEpisodeItem ? apiFetch('/Episode/' + iid + '/IntroSkipperSegments').catch(function () { return null; }) : Promise.resolve(null);
        var pIntroV1 = isEpisodeItem ? apiFetch('/Episode/' + iid + '/IntroTimestamps').catch(function () { return null; }) : Promise.resolve(null);

        Promise.all([pMediaSegs, pIntroV2, pIntroV1]).then(function (arr) {
            var parsed = parseAllSkipSegments(item, arr[0], arr[1], arr[2]);
            osdState.segmentsCache[normId] = parsed;
            if (osdState.info && normalizeGuid(osdState.info.Id) === normId) {
                osdState.segments = parsed;
                checkOsdSkipSegment();
                checkOsdUpNext();
            }
        }).catch(function () {});
    }

    function hideOsdAutoSkipUndoPill() {
        if (osdState.autoSkipUndoTimer) {
            clearTimeout(osdState.autoSkipUndoTimer);
            osdState.autoSkipUndoTimer = null;
        }
        var el = document.getElementById('streamflix-osd-autoskip-undo');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
    }

    function getActiveAutoSkipMode() {
        if (state.config && state.config.allowAutoSkipSegments === false) {
            return 'off';
        }
        var m = (state.activeProfile && state.activeProfile.autoSkipIntroMode)
            ? String(state.activeProfile.autoSkipIntroMode).toLowerCase()
            : 'off';
        if (m === 'intro' || m === 'intro_recap') {
            return m;
        }
        return 'off';
    }

    function showOsdAutoSkipUndoPill(seg, prevSec) {
        hideOsdAutoSkipUndoPill();
        var msg = seg && seg.kind === 'recap' ? sfT('skipped_recap') : sfT('skipped_intro');
        var el = document.createElement('div');
        el.id = 'streamflix-osd-autoskip-undo';
        el.className = 'bfx-autoskip-undo-pill';
        el.setAttribute('role', 'status');
        el.innerHTML = ''
            + '<span class="bfx-autoskip-undo-msg">' + escapeHtml(msg) + '</span>'
            + '<button type="button" class="bfx-autoskip-undo-btn" id="streamflix-autoskip-undo-btn">' + escapeHtml(sfT('undo')) + '</button>';
        document.body.appendChild(el);
        var btn = el.querySelector('#streamflix-autoskip-undo-btn');
        if (btn) {
            btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                if (seg && seg.key) {
                    osdState.dismissedSegmentKeys[seg.key] = true;
                }
                hideOsdAutoSkipUndoPill();
                seekOsdToSeconds(Math.max(0, Number(prevSec) || 0));
            });
        }
        osdState.autoSkipUndoTimer = setTimeout(hideOsdAutoSkipUndoPill, 4500);
    }

    function hideOsdSkipPill() {
        osdState.activeSkipKey = '';
        var el = document.getElementById('streamflix-osd-skip-pill');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
    }

    function executeSkipSegment(seg) {
        var v = osdState.video;
        if (!v || !seg) {
            return;
        }
        var activeWpRoom = (typeof watchPartyState !== 'undefined' && watchPartyState && watchPartyState.activeGroup && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled())
            ? watchPartyState.activeGroup
            : null;
        if (activeWpRoom && typeof canControlWatchPartyRoom === 'function' && !canControlWatchPartyRoom(activeWpRoom)) {
            if (typeof showWatchPartyOsdBanner === 'function') {
                showWatchPartyOsdBanner('Controls are locked to ' + (activeWpRoom.hostName || 'the host') + '.');
            }
            return;
        }
        if (typeof onWatchPartyUserPlayerGesture === 'function') {
            onWatchPartyUserPlayerGesture('skip_segment');
        }
        var targetSec = Math.max(0, Number(seg.endSec) || 0);
        var seekHandled = false;
        if (typeof seekEffectiveVideoToSec === 'function') {
            try {
                seekHandled = Boolean(seekEffectiveVideoToSec(v, targetSec, true));
            } catch (eWpSeek) {
                seekHandled = false;
            }
        }
        if (!seekHandled) {
            try {
                var pm = window.StreamFlixPlaybackManager || window.playbackManager;
                var rawDur = Number(v.duration);
                var itemDur = (osdState.info && Number(osdState.info.RunTimeTicks) > 0) ? (Number(osdState.info.RunTimeTicks) / 10000000) : 0;
                if (pm && typeof pm.seek === 'function' && itemDur > 60 && (!isFinite(rawDur) || rawDur < itemDur * 0.85)) {
                    pm.seek(Math.round(targetSec * 10000000));
                } else {
                    v.currentTime = targetSec;
                }
            } catch (eSeek) {
                try { v.currentTime = targetSec; } catch (e2) {}
            }
        }
        if (activeWpRoom && typeof sendWatchPartyCommand === 'function') {
            if (typeof suppressLocalWatchPartyEvents === 'function') {
                suppressLocalWatchPartyEvents(4500);
            }
            sendWatchPartyCommand('seek', {
                positionSeconds: targetSec,
                isPlaying: !v.paused
            });
        }
        osdState.dismissedSegmentKeys[seg.key] = true;
        hideOsdSkipPill();
        osdFlash('chevronRight');
    }

    function checkOsdSkipSegment() {
        return safeRenderBoundary('osd:skip-segment', function () {
            checkOsdSkipSegmentInner();
        });
    }

    function checkOsdSkipSegmentInner() {
        if (state.config && state.config.enableSkipIntro === false) {
            hideOsdSkipPill();
            return;
        }
        var v = osdState.video;
        var segs = osdState.segments;
        if (!v || !Array.isArray(segs) || !segs.length || !isVideoPlayerActive() || osdState.episodesOpen) {
            hideOsdSkipPill();
            return;
        }
        var rawDur = Number(v.duration);
        var itemDur = (osdState.info && Number(osdState.info.RunTimeTicks) > 0) ? (Number(osdState.info.RunTimeTicks) / 10000000) : 0;
        var dur = (isFinite(rawDur) && rawDur > 0) ? rawDur : itemDur;
        var cur = Number(v.currentTime) || 0;
        if (itemDur > 60 && (!isFinite(rawDur) || rawDur < itemDur * 0.85) && typeof getEffectiveVideoPositionSec === 'function') {
            cur = getEffectiveVideoPositionSec(v);
            dur = itemDur;
        }
        if (!isFinite(cur) || cur < 0) {
            return;
        }

        var matched = null;
        for (var i = 0; i < segs.length; i++) {
            var s = segs[i];
            if (!s || osdState.dismissedSegmentKeys[s.key]) {
                continue;
            }
            if (cur >= s.startSec && cur < (s.endSec - 0.8)) {
                if (s.kind === 'outro') {
                    // Let Up Next handle end-of-episode credits when a next episode exists, EXCEPT when credits precede a post-credits scene!
                    var hasPostCreditsScene = dur > 0 && s.endSec < (dur - 8);
                    if (osdState.upNextVisible || (osdState.nextEpisode && !hasPostCreditsScene)) {
                        continue;
                    }
                    // On standalone movies without post-credits scene where endSec is the end of the file, don't seek to EOF
                    if (!hasPostCreditsScene && !osdState.nextEpisode) {
                        continue;
                    }
                }
                matched = s;
                break;
            }
        }

        if (!matched) {
            if (osdState.activeSkipKey) {
                hideOsdSkipPill();
            }
            return;
        }

        var autoSkipMode = getActiveAutoSkipMode();
        var shouldAutoSkip = (autoSkipMode === 'intro' && matched.kind === 'intro')
            || (autoSkipMode === 'intro_recap' && (matched.kind === 'intro' || matched.kind === 'recap'));
        if (shouldAutoSkip && cur < Math.min(matched.endSec - 1.2, matched.startSec + 6)) {
            var activeWpAuto = (typeof watchPartyState !== 'undefined' && watchPartyState && watchPartyState.activeGroup && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled())
                ? watchPartyState.activeGroup
                : null;
            var wpBlocked = Boolean(activeWpAuto && typeof canControlWatchPartyRoom === 'function' && !canControlWatchPartyRoom(activeWpAuto));
            if (!wpBlocked) {
                var prevPosSec = cur;
                executeSkipSegment(matched);
                showOsdAutoSkipUndoPill(matched, prevPosSec);
                return;
            }
        }

        var totalSpan = Math.max(1, matched.endSec - matched.startSec);
        var frac = Math.min(1, Math.max(0, (cur - matched.startSec) / totalSpan));
        var remSec = Math.max(1, Math.ceil(matched.endSec - cur));
        var pill = document.getElementById('streamflix-osd-skip-pill');

        if (!pill || osdState.activeSkipKey !== matched.key) {
            hideOsdSkipPill();
            osdState.activeSkipKey = matched.key;
            pill = document.createElement('div');
            pill.id = 'streamflix-osd-skip-pill';
            pill.className = 'bfx-skip-pill-wrap';
            pill.setAttribute('role', 'region');
            pill.setAttribute('aria-label', matched.label);
            pill.innerHTML = ''
                + '<button type="button" class="bfx-skip-pill-btn" id="streamflix-skip-pill-btn">'
                + '  <span class="bfx-skip-pill-fill" id="streamflix-skip-pill-fill" style="transform:scaleX(' + frac.toFixed(3) + ')"></span>'
                + '  <span class="bfx-skip-pill-content">'
                + '    <span class="bfx-skip-pill-ico">' + icon('chevronRight') + '</span>'
                + '    <span class="bfx-skip-pill-lbl">' + escapeHtml(matched.label) + '</span>'
                + '    <span class="bfx-skip-pill-rem" id="streamflix-skip-pill-rem">' + escapeHtml(formatShortClockSec(remSec)) + '</span>'
                + '    <kbd class="bfx-skip-pill-kbd" aria-hidden="true">S</kbd>'
                + '  </span>'
                + '</button>'
                + '<button type="button" class="bfx-skip-pill-dismiss" id="streamflix-skip-pill-dismiss" title="Dismiss" aria-label="Dismiss skip button">' + icon('close') + '</button>';
            document.body.appendChild(pill);

            var mainBtn = pill.querySelector('#streamflix-skip-pill-btn');
            var dismissBtn = pill.querySelector('#streamflix-skip-pill-dismiss');
            mainBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                executeSkipSegment(matched);
            });
            dismissBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                osdState.dismissedSegmentKeys[matched.key] = true;
                hideOsdSkipPill();
            });
            if (isTvOrDpadActive()) {
                try { mainBtn.focus({ preventScroll: true }); } catch (eFoc) {}
            }
        } else {
            var fillEl = pill.querySelector('#streamflix-skip-pill-fill');
            if (fillEl) {
                fillEl.style.transform = 'scaleX(' + frac.toFixed(3) + ')';
            }
            var remEl = pill.querySelector('#streamflix-skip-pill-rem');
            if (remEl) {
                remEl.textContent = formatShortClockSec(remSec);
            }
        }
    }

    function getExactOutroCreditsStartSec(dur) {
        var earliest = dur > 180 ? (dur * 0.52) : 0;
        if (Array.isArray(osdState.segments) && osdState.segments.length) {
            for (var s = 0; s < osdState.segments.length; s++) {
                var seg = osdState.segments[s];
                if (!seg || seg.kind !== 'outro' || seg.startSec < earliest) {
                    continue;
                }
                // Only treat as end-of-title credits when no post-credits scene follows (>8s after seg.endSec)
                var hasPostCreditsScene = dur > 0 && seg.endSec < (dur - 8);
                if (!hasPostCreditsScene) {
                    return seg.startSec;
                }
            }
        }
        var chapters = osdState.info && Array.isArray(osdState.info.Chapters) ? osdState.info.Chapters : [];
        for (var i = 0; i < chapters.length; i++) {
            var ch = chapters[i];
            if (ch && /^(end\s*credits|credits|outro|ending|ed)$/i.test(String(ch.Name || '').trim())) {
                var startSec = (Number(ch.StartPositionTicks) || 0) / 10000000;
                var hasLaterScene = (i + 1 < chapters.length) && (((Number(chapters[i + 1].StartPositionTicks) || 0) / 10000000) < (dur - 8));
                if (startSec >= earliest && !hasLaterScene) {
                    return startSec;
                }
            }
        }
        return -1;
    }

    function checkOsdUpNext() {
        var v = osdState.video;
        var activeWpRoom = (typeof watchPartyState !== 'undefined' && watchPartyState && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled())
            ? watchPartyState.activeGroup
            : null;
        var wpHostLockedForViewer = Boolean(activeWpRoom && typeof canControlWatchPartyRoom === 'function' && !canControlWatchPartyRoom(activeWpRoom));
        var nextTarget = wpHostLockedForViewer ? null : (osdState.nextEpisode || osdState.nextMovieRec);
        var isMovieRec = !osdState.nextEpisode && !wpHostLockedForViewer && Boolean(osdState.nextMovieRec);
        var curIt = osdState.info;
        if (!v || !nextTarget || !curIt || !isVideoPlayerActive() || osdState.episodesOpen) {
            if (osdState.upNextVisible && (osdState.episodesOpen || !isVideoPlayerActive() || !nextTarget)) {
                hideOsdUpNextCard();
            }
            return;
        }
        if (document.querySelector('.upNextDialog:not(.hide)')) {
            hideOsdUpNextCard();
            return;
        }
        var rawDur = Number(v.duration);
        var itemDur = (Number(curIt.RunTimeTicks) || 0) / 10000000;
        var hasFiniteVideoDur = isFinite(rawDur) && rawDur > 0;
        var dur = hasFiniteVideoDur ? rawDur : itemDur;
        var cur = Number(v.currentTime) || 0;
        if (itemDur > 60 && (!hasFiniteVideoDur || rawDur < itemDur * 0.85)) {
            dur = itemDur;
            if (typeof getEffectiveVideoPositionSec === 'function') {
                cur = getEffectiveVideoPositionSec(v);
            }
        }
        if (!dur || !isFinite(dur) || dur < 60 || !isFinite(cur)) {
            return;
        }
        var rem = dur - cur;
        var normCur = normalizeGuid(curIt.Id);
        if (osdState.upNextDismissedForId === normCur) {
            return;
        }
        var exactCreditsStart = getExactOutroCreditsStartSec(dur);
        var inExactCredits = exactCreditsStart > 0 && cur >= exactCreditsStart && rem > 0.3 && rem <= 300;
        var inFallbackTail = exactCreditsStart <= 0 && rem > 0.3 && rem <= 35;
        if (!inExactCredits && !inFallbackTail) {
            if (osdState.upNextVisible && (exactCreditsStart > 0 ? (cur < exactCreditsStart - 2) : (rem > 40))) {
                hideOsdUpNextCard();
            }
            return;
        }
        if (osdState.upNextVisible && document.getElementById('streamflix-osd-upnext')) {
            return;
        }
        var defaultCountdown = isTvOrDpadActive() ? 12 : 10;
        showOsdUpNextCard(nextTarget, normCur, Math.min(defaultCountdown, Math.max(4, Math.ceil(rem))), isMovieRec);
    }

    function showOsdUpNextCard(nextItem, normCurId, seconds, isMovieRec) {
        hideOsdUpNextCard();
        hideOsdPaused();
        osdState.upNextVisible = true;
        osdState.upNextCountdown = seconds || 10;
        osdState.upNextTotal = osdState.upNextCountdown;

        var autoplay = !isMovieRec && !(state.activeProfile && state.activeProfile.autoplayNextEpisode === false);
        var titleText = '';
        if (isMovieRec) {
            titleText = (nextItem.Name || 'Recommended') + (nextItem.ProductionYear ? ' (' + nextItem.ProductionYear + ')' : '');
        } else {
            var epTag = 'S' + (nextItem.ParentIndexNumber || 1) + ':E' + (nextItem.IndexNumber || 1);
            titleText = epTag + (nextItem.Name ? ' · ' + nextItem.Name : '');
        }
        var kickerLabel = isMovieRec ? sfT('up_next') : sfT('next_episode');
        var playBtnLabel = isMovieRec ? sfT('play') : sfT('play_next');
        var card = document.createElement('div');
        card.id = 'streamflix-osd-upnext';
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', kickerLabel);
        card.innerHTML = ''
            + '<div class="bfx-upnext-thumb" data-upnext-play="1">'
            + '  <img src="' + escapeHtml(getItemBackdropUrl(nextItem, 480)) + '" alt="" data-bfx-img="fade" />'
            + '  <span class="bfx-upnext-thumb-play">' + icon('play') + '</span>'
            + '</div>'
            + '<div class="bfx-upnext-body">'
            + '  <div class="bfx-upnext-kicker"><span>' + escapeHtml(kickerLabel) + '</span>' + (autoplay ? ('<b id="streamflix-upnext-secs">in ' + osdState.upNextCountdown + 's</b>') : '') + '</div>'
            + '  <div class="bfx-upnext-title">' + escapeHtml(titleText) + '</div>'
            + '  <div class="bfx-upnext-actions">'
            + '    <button type="button" class="bfx-upnext-play-btn" id="streamflix-upnext-play">'
            + '      <span class="bfx-upnext-fill" id="streamflix-upnext-fill" style="transform:scaleX(0)"></span>'
            + '      <span class="bfx-upnext-play-content">' + icon('play') + '<span>' + escapeHtml(playBtnLabel) + '</span></span>'
            + '    </button>'
            + '    <button type="button" class="bfx-upnext-dismiss-btn" id="streamflix-upnext-dismiss">' + escapeHtml(sfT('watch_credits')) + '</button>'
            + '  </div>'
            + '</div>';
        document.body.appendChild(card);
        hydrateCompleteImages(card);

        var startNow = function () {
            if (isMovieRec) {
                closeOsdOverlays();
                hideOsdUpNextCard();
                playItemImmediately(nextItem, null, null, 0);
            } else {
                playEpisodeFromOsd(nextItem);
            }
        };
        var playBtnEl = card.querySelector('#streamflix-upnext-play');
        playBtnEl.addEventListener('click', startNow);
        card.querySelector('[data-upnext-play]').addEventListener('click', startNow);
        card.querySelector('#streamflix-upnext-dismiss').addEventListener('click', function () {
            osdState.upNextDismissedForId = normCurId;
            hideOsdUpNextCard();
        });
        if (isTvOrDpadActive()) {
            try { playBtnEl.focus({ preventScroll: true }); } catch (eUpFoc) {}
        }

        if (!autoplay) {
            return;
        }

        osdState.upNextTimer = setInterval(function () {
            if (!osdState.upNextVisible || !document.getElementById('streamflix-osd-upnext')) {
                hideOsdUpNextCard();
                return;
            }
            if (osdState.video && osdState.video.paused) {
                return;
            }
            osdState.upNextCountdown = Math.max(0, osdState.upNextCountdown - 1);
            var secsEl = document.getElementById('streamflix-upnext-secs');
            if (secsEl) {
                secsEl.textContent = osdState.upNextCountdown > 0 ? ('in ' + osdState.upNextCountdown + 's') : 'Starting…';
            }
            var fillEl = document.getElementById('streamflix-upnext-fill');
            if (fillEl && osdState.upNextTotal > 0) {
                var frac = (osdState.upNextTotal - osdState.upNextCountdown) / osdState.upNextTotal;
                fillEl.style.transform = 'scaleX(' + Math.min(1, Math.max(0, frac)).toFixed(3) + ')';
            }
            if (osdState.upNextCountdown <= 0) {
                hideOsdUpNextCard();
                playEpisodeFromOsd(nextItem);
            }
        }, 1000);
    }

    function teardownVideoOsd() {
        if (!document.body.classList.contains('streamflix-nf-player') && !osdState.video && !osdState.docBound) {
            return;
        }
        var watchedLongEnough = Boolean(osdState.attachedAt && (Date.now() - osdState.attachedAt) > 3500);
        document.body.classList.remove('streamflix-nf-player', 'streamflix-osd-paused-on', 'bfx-skip-pill-enabled');
        unbindOsdVideo();
        if (osdState.docBound) {
            ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (evName) {
                document.removeEventListener(evName, onOsdActivity, { capture: true });
            });
            osdState.docBound = false;
        }
        if (osdState.pausedTimer) {
            clearTimeout(osdState.pausedTimer);
            osdState.pausedTimer = null;
        }
        if (osdState.flashTimer) {
            clearTimeout(osdState.flashTimer);
            osdState.flashTimer = null;
        }
        closeOsdOverlays();
        hideOsdTrickplayPreview();
        clearOsdTrickplayTileCache();
        osdState.trickplayFailedForId = '';
        osdState.osdItemLibraryId = '';
        osdState.osdItemLibraryName = '';
        hideOsdSkipPill();
        hideOsdAutoSkipUndoPill();
        hideOsdUpNextCard();
        if (typeof onWatchPartyOsdTeardown === 'function') {
            onWatchPartyOsdTeardown();
        }
        ['streamflix-osd-flash', 'streamflix-osd-paused', 'streamflix-osd-episodes', 'streamflix-osd-upnext', 'streamflix-osd-skip-pill', 'streamflix-osd-autoskip-undo', 'bfx-osd-trickplay'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el && el.parentNode) {
                el.parentNode.removeChild(el);
            }
        });
        var endedPlayedItem = osdState.info || state.lastPlayRawTarget || null;
        var endedPosTicks = Number(osdState.lastKnownPosTicks) || 0;
        var endedDurTicks = Number(osdState.lastKnownDurTicks) || (endedPlayedItem && Number(endedPlayedItem.RunTimeTicks)) || 0;
        if (typeof onCoWatchOsdTeardown === 'function') {
            // Only mirror the item the OSD actually resolved; lastPlayRawTarget can be stale mid episode-transition
            onCoWatchOsdTeardown(osdState.info, endedPosTicks, endedDurTicks, true);
        }
        osdState.fetching = false;
        osdState.info = null;
        osdState.infoFor = '';
        osdState.infoTries = 0;
        osdState.sessionId = '';
        osdState.sessionSupportsRemote = false;
        osdState.playState = null;
        osdState.audioIndex = null;
        osdState.subtitleIndex = null;
        osdState.tracksItemId = '';
        osdState.lastKnownPosTicks = 0;
        osdState.lastKnownDurTicks = 0;
        if (watchedLongEnough || endedPosTicks > 0) {
            if (typeof syncPostPlaybackHubProgress === 'function') {
                syncPostPlaybackHubProgress(endedPlayedItem, endedPosTicks, endedDurTicks);
            } else if (typeof loadPersonalRows === 'function') {
                setTimeout(function () {
                    if (!isVideoPlayerActive() && typeof loadPersonalRows === 'function') {
                        loadPersonalRows(true);
                    }
                }, 900);
            }
        }
        osdState.lastSwitchedEpisodeId = '';
        osdState.lastSwitchedMediaSourceId = '';
        osdState.switchingMediaSourceAt = 0;
        osdState.switchingMediaSourceId = '';
        osdState.versionSwitchSeq = 0;
        osdState.lastVideoLoadStartAt = 0;
        osdState.pendingVersionSeek = null;
        osdState.episodesCache = {};
        osdState.nextEpisode = null;
        osdState.nextMovieRec = null;
        osdState.nextEpisodeForId = '';
        osdState.upNextDismissedForId = '';
        osdState.segments = [];
        osdState.segmentsForId = '';
        osdState.activeSkipKey = '';
        osdState.dismissedSegmentKeys = {};
        if (state.trampolineDetailLaunch && state.trampolineDetailLaunch.videoEntered) {
            var trampReturn = state.trampolineDetailLaunch.returnHash || '#/home';
            var trampItemId = state.trampolineDetailLaunch.itemId;
            setTimeout(function () {
                if (isVideoPlayerActive()) {
                    return;
                }
                var curHash = String(window.location.hash || '');
                var hm = curHash.match(/[?&]id=([a-f0-9-]+)/i);
                if (curHash.toLowerCase().indexOf('details') !== -1 && hm && normalizeGuid(hm[1]) === trampItemId) {
                    state.trampolineDetailLaunch = null;
                    try {
                        window.location.replace(window.location.pathname + window.location.search + trampReturn);
                    } catch (eTrampExit) {
                        window.location.hash = trampReturn;
                    }
                } else {
                    state.trampolineDetailLaunch = null;
                }
            }, 90);
        }
    }
