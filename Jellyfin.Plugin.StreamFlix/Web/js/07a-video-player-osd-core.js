/* StreamFlix Client (07/14) — Netflix Video Player OSD, Header Widgets & Mobile Floating Dock */
    /* ----------------------------------------------------------------------
       v7.3 — Netflix-style video player. This skins and extends Jellyfin's own
       player controls (it never replaces them), so subtitles, audio tracks,
       casting, SyncPlay and every keyboard shortcut keep working as before.
       ---------------------------------------------------------------------- */
    var OSD_PAUSED_DELAY_MS = 6000;
    var osdState = {
        video: null,
        videoHandlers: null,
        attachedAt: 0,
        info: null,
        infoFor: '',
        infoTries: 0,
        fetching: false,
        pausedTimer: null,
        flashTimer: null,
        docBound: false,
        sessionId: '',
        sessionSupportsRemote: false,
        playState: null,
        playMethod: '',
        transcodingInfo: null,
        audioIndex: null,
        subtitleIndex: null,
        subOffsetMs: 0,
        subStyleOpen: false,
        statsOpen: false,
        statsTimer: null,
        nightMode: false,
        maxBitrate: null,
        infoRefreshTimer: null,
        trickplayFailedForId: '',
        trickplayTileCache: {},
        libraryAncestorCache: {},
        osdItemLibraryId: '',
        osdItemLibraryName: '',
        dynamicSubTrack: null,
        dynamicSubSeq: 0,
        dynamicSubKeys: {},
        tracksItemId: '',
        lastSwitchedEpisodeId: '',
        episodesCache: {},
        episodesOpen: false,
        tracksOpen: false,
        extrasOpen: false,
        drawerMode: 'episodes',
        playbackRate: 1,
        sleepMode: 'off',
        sleepEndAtMs: 0,
        sleepTickTimer: null,
        autoSkipUndoTimer: null,
        selectedSeason: null,
        nextEpisode: null,
        nextMovieRec: null,
        nextEpisodeForId: '',
        upNextVisible: false,
        upNextDismissedForId: '',
        upNextCountdown: 0,
        upNextTotal: 10,
        upNextTimer: null,
        segments: [],
        segmentsForId: '',
        segmentsCache: {},
        activeSkipKey: '',
        dismissedSegmentKeys: {}
    };

    function osdSkipSeconds(kind) {
        var uid = getJellyfinAuthContext().userId || '';
        var raw = null;
        try {
            raw = window.localStorage.getItem(uid + '-' + kind) || window.localStorage.getItem(kind);
        } catch (e) {}
        var ms = parseInt(raw || (kind === 'skipBackLength' ? '10000' : '30000'), 10);
        return isNaN(ms) ? 0 : Math.round(ms / 1000);
    }

    // Swap Jellyfin's ⏪/⏩ glyphs for "10s back / 30s forward" icons that match the user's skip lengths
    function swapOsdSkipIcon(btn, baseIcon, byLength, secs) {
        var ic = btn && btn.querySelector('.material-icons');
        if (!ic) {
            return;
        }
        var target = byLength[secs] || baseIcon;
        if (ic.classList.contains(target)) {
            return;
        }
        ic.classList.remove(baseIcon);
        Object.keys(byLength).forEach(function (k) { ic.classList.remove(byLength[k]); });
        ic.classList.add(target);
    }

    function osdFallbackInfo() {
        var t = String(document.title || '').trim();
        if (!t || /^jellyfin$/i.test(t)) {
            var pt = document.querySelector('.skinHeader .pageTitle');
            t = pt ? String(pt.textContent || '').trim() : '';
        }
        t = t.replace(/\s*\(\d{4}\)\s*$/, '');
        var parts = t.split(' - ');
        return { title: parts[0] || '', sub: parts.slice(1).join(' · '), overview: '', logo: '' };
    }

    function osdDisplayInfo() {
        var it = osdState.info;
        if (!it || !it.Name) {
            return osdFallbackInfo();
        }
        var isEp = it.Type === 'Episode';
        var logo = '';
        if (isEp && it.ParentLogoItemId && it.ParentLogoImageTag) {
            logo = apiBase() + '/Items/' + encodeURIComponent(it.ParentLogoItemId) + '/Images/Logo?maxWidth=700&quality=90&tag=' + encodeURIComponent(it.ParentLogoImageTag);
        } else if (!isEp) {
            logo = getItemLogoUrl(it, 700);
        }
        var epTag = isEp && it.IndexNumber != null
            ? ((it.ParentIndexNumber != null ? 'S' + it.ParentIndexNumber + ':' : '') + 'E' + it.IndexNumber)
            : '';
        return {
            title: isEp ? (it.SeriesName || it.Name) : it.Name,
            sub: isEp
                ? [epTag, it.Name].filter(Boolean).join(' · ')
                : [it.ProductionYear, it.OfficialRating, formatRuntimeTicks(it.RunTimeTicks).trim()].filter(Boolean).join(' · '),
            overview: it.Overview || '',
            logo: logo
        };
    }

    function paintOsdTitle() {
        var el = document.querySelector('#videoOsdPage .streamflix-osd-title');
        if (!el) {
            return;
        }
        var info = osdDisplayInfo();
        var html = info.title
            ? '<b>' + escapeHtml(info.title) + '</b>' + (info.sub ? '<span>' + escapeHtml(info.sub) + '</span>' : '')
            : '';
        if (el.getAttribute('data-html') !== html) {
            el.setAttribute('data-html', html);
            el.innerHTML = html;
        }
    }

    function isSafeJellyfinSessionId(sid) {
        var s = String(sid || '').trim();
        return Boolean(s && s.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(s));
    }

    function pickControllableSessionFromList(list, fallbackSession, preferredUserId) {
        var sessions = Array.isArray(list) ? list : [];
        var normUid = preferredUserId ? normalizeGuid(preferredUserId) : '';
        var bestWithNp = null;
        var bestControllable = null;
        for (var i = 0; i < sessions.length; i++) {
            var s = sessions[i];
            if (!s || !isSafeJellyfinSessionId(s.Id) || !s.SupportsRemoteControl) {
                continue;
            }
            if (normUid && s.UserId && normalizeGuid(s.UserId) !== normUid) {
                continue;
            }
            if (s.NowPlayingItem && !bestWithNp) {
                bestWithNp = s;
            }
            if (!bestControllable) {
                bestControllable = s;
            }
        }
        var safeFallback = (fallbackSession && isSafeJellyfinSessionId(fallbackSession.Id)
            && (!normUid || !fallbackSession.UserId || normalizeGuid(fallbackSession.UserId) === normUid))
            ? fallbackSession
            : null;
        return bestWithNp || bestControllable || safeFallback;
    }

    // Ask the server what this device is playing so the title, episode and synopsis are exact
    function refreshOsdInfo(force) {
        var pmItem = null;
        try {
            var pmRef = window.StreamFlixPlaybackManager || window.playbackManager;
            if (pmRef && typeof pmRef.currentItem === 'function') {
                pmItem = pmRef.currentItem();
            }
        } catch (ePm) {}
        var pmItemId = (pmItem && pmItem.Id) ? normalizeGuid(pmItem.Id) : '';
        var srcSig = '';
        try {
            srcSig = (osdState.video && (osdState.video.currentSrc || osdState.video.src)) ? String(osdState.video.currentSrc || osdState.video.src).slice(-64) : '';
        } catch (eSrc) {}
        var key = String(document.title || '') + '|' + pmItemId + '|' + (osdState.lastSwitchedEpisodeId || '') + '|' + srcSig;
        if (osdState.fetching || (!force && !osdState.lastSwitchedEpisodeId && osdState.infoFor === key)) {
            return;
        }
        var auth = getJellyfinAuthContext();
        var deviceId = '';
        try {
            deviceId = window.ApiClient && typeof window.ApiClient.deviceId === 'function' ? window.ApiClient.deviceId() : '';
        } catch (e) {}
        if (!auth.userId || !deviceId) {
            return;
        }
        osdState.infoFor = key;
        osdState.fetching = true;
        var uid = encodeURIComponent(auth.userId);
        var fields = 'Overview,Genres,MediaSources,MediaStreams,ParentId,Chapters,Trickplay';
        apiFetch('/Sessions?deviceId=' + encodeURIComponent(deviceId)).then(function (sessions) {
            var list = Array.isArray(sessions) ? sessions : [];
            var np = null;
            var npSession = null;
            var wantedEpId = osdState.lastSwitchedEpisodeId ? normalizeGuid(osdState.lastSwitchedEpisodeId) : '';
            if (wantedEpId) {
                for (var w = 0; w < list.length; w++) {
                    if (list[w] && list[w].NowPlayingItem && normalizeGuid(list[w].NowPlayingItem.Id) === wantedEpId) {
                        npSession = list[w];
                        osdState.playState = list[w].PlayState || null;
                        np = list[w].NowPlayingItem;
                        osdState.lastSwitchedEpisodeId = '';
                        break;
                    }
                }
            }
            if (!np) {
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].NowPlayingItem) {
                        npSession = list[i];
                        osdState.playState = list[i].PlayState || null;
                        np = list[i].NowPlayingItem;
                        break;
                    }
                }
            }
            var cmdSession = pickControllableSessionFromList(list, npSession, auth.userId);
            osdState.sessionId = (cmdSession && cmdSession.Id) || '';
            osdState.sessionSupportsRemote = Boolean(cmdSession && cmdSession.SupportsRemoteControl);
            osdState.playMethod = (npSession && npSession.PlayState && npSession.PlayState.PlayMethod) || '';
            osdState.transcodingInfo = (npSession && npSession.TranscodingInfo) || null;
            if (!np || !np.Id) {
                return null;
            }
            var iid = encodeURIComponent(np.Id);
            return apiFetch('/Users/' + uid + '/Items/' + iid + '?Fields=' + fields).catch(function () {
                return apiFetch('/Users/' + uid + '/Items/' + iid);
            }).catch(function () {
                return apiFetch('/Items/' + iid + '?userId=' + uid + '&Fields=' + fields);
            }).catch(function () {
                return np;
            });
        }).then(function (item) {
            osdState.fetching = false;
            var title = String(document.title || '');
            var matches = item && item.Name && (
                (pmItemId && normalizeGuid(item.Id) === pmItemId)
                || (osdState.info && normalizeGuid(osdState.info.Id) !== normalizeGuid(item.Id))
                || title.indexOf(item.Name) !== -1
                || (item.SeriesName && title.indexOf(item.SeriesName) !== -1)
                || !title
                || /^jellyfin$/i.test(title)
            );
            if (matches) {
                osdState.info = item;
                osdState.infoTries = 0;
                syncOsdActiveTracksFromInfo(item);
                preloadOsdNextEpisode(item);
                fetchOsdSkipSegments(item);
                if (typeof onWatchPartyOsdInfoLoaded === 'function') {
                    onWatchPartyOsdInfoLoaded(item);
                }
            } else if (osdState.infoTries < 4) {
                // The server can lag a moment behind when the next episode starts — try again shortly
                osdState.infoTries++;
                osdState.infoFor = '';
            }
            paintOsdTitle();
            syncOsdExtraButtons();
            checkOsdSkipSegment();
            checkOsdUpNext();
        }).catch(function () {
            osdState.fetching = false;
            if (osdState.infoTries < 5) {
                osdState.infoTries++;
                osdState.infoFor = '';
            }
        });
    }

    function osdFlash(kind) {
        if (Date.now() - osdState.attachedAt < 1500 || prefersReducedMotion()) {
            return;
        }
        var el = document.getElementById('streamflix-osd-flash');
        if (!el) {
            el = document.createElement('div');
            el.id = 'streamflix-osd-flash';
            el.setAttribute('aria-hidden', 'true');
            document.body.appendChild(el);
        }
        el.innerHTML = icon(kind);
        el.classList.remove('is-on');
        void el.offsetWidth;
        el.classList.add('is-on');
        if (osdState.flashTimer) {
            clearTimeout(osdState.flashTimer);
        }
        osdState.flashTimer = setTimeout(function () {
            el.classList.remove('is-on');
        }, 700);
    }

    function hideOsdPaused() {
        var el = document.getElementById('streamflix-osd-paused');
        if (el) {
            el.classList.remove('is-on');
        }
        document.body.classList.remove('streamflix-osd-paused-on');
    }

    function armOsdPaused() {
        if (osdState.pausedTimer) {
            clearTimeout(osdState.pausedTimer);
            osdState.pausedTimer = null;
        }
        hideOsdPaused();
        var v = osdState.video;
        if (!v || !v.paused || v.ended) {
            return;
        }
        osdState.pausedTimer = setTimeout(showOsdPaused, OSD_PAUSED_DELAY_MS);
    }

    function isWebGpuWindowOpen() {
        return Boolean(document.querySelector('.webgpuSettingsWindows .webgpuWindow:not([hidden]), .webgpuFailureDialog:not(.hide), .dialog.webgpuDialog:not(.hide)'));
    }

    function isWebGpuCustomPlaybackActive(v) {
        var el = v || osdState.video;
        if (!el || !el.hasAttribute('disablepictureinpicture')) {
            return false;
        }
        return Boolean(window.WebGPUPlayer || window.WebGPUPlayerConfig || document.querySelector('#videoOsdPage .btnWebGPUPlayerSettings, .webgpuSettingsWindows'));
    }

    function syncWebGpuPipState() {
        var noPip = isWebGpuCustomPlaybackActive(osdState.video);
        document.body.classList.toggle('bfx-webgpu-no-pip', noPip);
    }

    // Netflix's "You're watching" screen after the video has been paused for a while
    function showOsdPaused() {
        osdState.pausedTimer = null;
        var v = osdState.video;
        if (!v || !v.paused || v.ended || !isVideoPlayerActive()) {
            return;
        }
        if (osdState.episodesOpen || osdState.tracksOpen || osdState.extrasOpen || osdState.upNextVisible || isWebGpuWindowOpen() || document.querySelector('.dialogContainer .dialog.opened, .actionSheet, .upNextDialog:not(.hide)')) {
            return;
        }
        var info = osdDisplayInfo();
        if (!info.title) {
            return;
        }
        var el = document.getElementById('streamflix-osd-paused');
        if (!el) {
            el = document.createElement('div');
            el.id = 'streamflix-osd-paused';
            el.setAttribute('aria-live', 'polite');
            document.body.appendChild(el);
        }
        var titleHtml = info.logo
            ? '<h2 class="streamflix-osd-paused-title has-logo"><img src="' + escapeHtml(info.logo) + '" alt="' + escapeHtml(info.title) + '" data-bfx-logo-fallback="osd-pause" /></h2>'
            : '<h2 class="streamflix-osd-paused-title">' + escapeHtml(info.title) + '</h2>';
        el.innerHTML = ''
            + '<div class="streamflix-osd-paused-inner">'
            + '  <div class="streamflix-osd-paused-kicker">You\u2019re watching</div>'
            + titleHtml
            + (info.sub ? '<div class="streamflix-osd-paused-sub">' + escapeHtml(info.sub) + '</div>' : '')
            + (info.overview ? '<p class="streamflix-osd-paused-overview">' + escapeHtml(info.overview) + '</p>' : '')
            + '</div>'
            + '<div class="streamflix-osd-paused-badge">Paused</div>';
        hydrateCompleteImages(el);
        void el.offsetWidth;
        el.classList.add('is-on');
        document.body.classList.add('streamflix-osd-paused-on');
    }

    function onOsdActivity(ev) {
        // Typing/clicking in the Watch Party chat is neither a player hotkey nor a synced player gesture.
        if (ev && isWatchPartyChatTarget(ev.target)) {
            return;
        }
        if (ev && ev.type === 'keydown' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
            var k = String(ev.key || '').toLowerCase();
            if (k === 's' && osdState.activeSkipKey && document.getElementById('streamflix-osd-skip-pill')) {
                var tg = ev.target && ev.target.tagName ? String(ev.target.tagName).toUpperCase() : '';
                if (tg !== 'INPUT' && tg !== 'TEXTAREA' && tg !== 'SELECT') {
                    var skipBtn = document.getElementById('streamflix-skip-pill-btn');
                    if (skipBtn) {
                        if (typeof onWatchPartyUserPlayerGesture === 'function') {
                            onWatchPartyUserPlayerGesture('keydown');
                        }
                        if (ev.cancelable) {
                            ev.preventDefault();
                        }
                        ev.stopPropagation();
                        skipBtn.click();
                        return;
                    }
                }
            }
            if (k === 'd' && ev.shiftKey && typeof toggleOsdStatsHud === 'function') {
                var tgD = ev.target && ev.target.tagName ? String(ev.target.tagName).toUpperCase() : '';
                if (tgD !== 'INPUT' && tgD !== 'TEXTAREA' && tgD !== 'SELECT') {
                    if (ev.cancelable) {
                        ev.preventDefault();
                    }
                    ev.stopPropagation();
                    toggleOsdStatsHud();
                    return;
                }
            }
        }
        if (ev && (ev.type === 'pointerdown' || ev.type === 'touchstart' || (ev.type === 'keydown' && !isEditableTarget(ev.target))) && typeof onWatchPartyUserPlayerGesture === 'function') {
            onWatchPartyUserPlayerGesture(ev.type);
        }
        if (!osdState.video) {
            return;
        }
        var wasOn = document.body.classList.contains('streamflix-osd-paused-on');
        if (wasOn || osdState.pausedTimer) {
            armOsdPaused();
        }
    }

    function unbindOsdVideo() {
        var v = osdState.video;
        var h = osdState.videoHandlers;
        if (v && h) {
            Object.keys(h).forEach(function (evName) {
                v.removeEventListener(evName, h[evName]);
            });
        }
        if (osdState.videoAttrObserver) {
            try { osdState.videoAttrObserver.disconnect(); } catch (eObs) {}
            osdState.videoAttrObserver = null;
        }
        osdState.video = null;
        osdState.videoHandlers = null;
        clearOsdDynamicSubtitleTrack();
        releaseOsdAudioGraphs();
        document.body.classList.remove('bfx-webgpu-no-pip');
    }

    function bindOsdVideo(v) {
        unbindOsdVideo();
        if (!v) {
            return;
        }
        osdState.video = v;
        osdState.attachedAt = Date.now();
        // Jellyfin can swap <video> elements mid-playback: carry Night Mode over once the new element has media
        var carryNight = osdState.nightMode;
        osdState.nightMode = false;
        var applyCarriedNight = function () {
            if (carryNight) {
                carryNight = false;
                setOsdNightMode(true);
            }
        };
        syncWebGpuPipState();
        if (typeof MutationObserver === 'function') {
            try {
                osdState.videoAttrObserver = new MutationObserver(function () {
                    syncWebGpuPipState();
                });
                osdState.videoAttrObserver.observe(v, { attributes: true, attributeFilter: ['disablepictureinpicture'] });
            } catch (eMo) {}
        }
        // Map raw <video>.currentTime onto media time for offset (HLS transcode) streams so OSD progress is never clobbered
        var getOsdVideoPosSec = function () {
            var sec = Number(v.currentTime) || 0;
            var durSec = Number(v.duration) || 0;
            var infoTicks = (osdState.info && Number(osdState.info.RunTimeTicks) > 0) ? Number(osdState.info.RunTimeTicks) : 0;
            if (infoTicks > 600000000 && (!isFinite(durSec) || durSec < (infoTicks / 10000000) * 0.85) && typeof getEffectiveVideoPositionSec === 'function') {
                sec = getEffectiveVideoPositionSec(v);
            }
            return sec;
        };
        var h = {
            play: function () {
                if (osdState.pausedTimer) {
                    clearTimeout(osdState.pausedTimer);
                    osdState.pausedTimer = null;
                }
                hideOsdPaused();
                osdFlash('play');
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('play', v);
                }
            },
            playing: function () {
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('playing', v);
                }
            },
            waiting: function () {
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('waiting', v);
                }
            },
            canplay: function () {
                applyCarriedNight();
                if (osdState.playbackRate && osdState.playbackRate !== 1) {
                    try { v.playbackRate = osdState.playbackRate; } catch (eRate) {}
                }
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('canplay', v);
                }
            },
            loadedmetadata: function () {
                if (osdState.playbackRate && osdState.playbackRate !== 1) {
                    try { v.playbackRate = osdState.playbackRate; } catch (eRate2) {}
                }
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('loadedmetadata', v);
                }
            },
            ended: function () {
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('ended', v);
                }
                if (typeof onCoWatchVideoEvent === 'function') {
                    onCoWatchVideoEvent('ended', v);
                }
                if (osdState.sleepMode === 'episode_end') {
                    setOsdSleepTimer('off');
                    hideOsdUpNextCard();
                    try { v.pause(); } catch (eEndPause) {}
                    if (typeof showToast === 'function') {
                        showToast('Sleep timer stopped playback after this title.');
                    }
                }
            },
            pause: function () {
                var pauseCur = getOsdVideoPosSec();
                if (isFinite(pauseCur) && pauseCur > 0) {
                    osdState.lastKnownPosTicks = Math.round(pauseCur * 10000000);
                }
                if (!v.ended && !v.seeking) {
                    osdFlash('pause');
                }
                armOsdPaused();
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('pause', v);
                }
                if (typeof onCoWatchVideoEvent === 'function') {
                    onCoWatchVideoEvent('pause', v);
                }
            },
            timeupdate: function () {
                var curSec = getOsdVideoPosSec();
                var durSec = Number(v.duration) || 0;
                var infoTicks = (osdState.info && Number(osdState.info.RunTimeTicks) > 0) ? Number(osdState.info.RunTimeTicks) : 0;
                if (isFinite(curSec) && curSec > 0) {
                    osdState.lastKnownPosTicks = Math.round(curSec * 10000000);
                }
                if (infoTicks > 0) {
                    osdState.lastKnownDurTicks = infoTicks;
                } else if (isFinite(durSec) && durSec > 0) {
                    osdState.lastKnownDurTicks = Math.round(durSec * 10000000);
                }
                checkOsdSkipSegment();
                checkOsdUpNext();
                if (typeof onCoWatchVideoEvent === 'function') {
                    onCoWatchVideoEvent('timeupdate', v);
                }
            },
            seeked: function () {
                var seekSec = getOsdVideoPosSec();
                if (isFinite(seekSec) && seekSec >= 0) {
                    osdState.lastKnownPosTicks = Math.round(seekSec * 10000000);
                }
                checkOsdSkipSegment();
                checkOsdUpNext();
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('seeked', v);
                }
                if (typeof onCoWatchVideoEvent === 'function') {
                    onCoWatchVideoEvent('seeked', v);
                }
            },
            loadstart: function () {
                // Flush outgoing item progress for same-screen co-watch partners before resetting for next episode
                if (osdState.info && osdState.info.Id && typeof onCoWatchOsdTeardown === 'function') {
                    onCoWatchOsdTeardown(osdState.info, Number(osdState.lastKnownPosTicks) || 0, Number(osdState.lastKnownDurTicks) || Number(osdState.info.RunTimeTicks) || 0, false);
                }
                // New media in the same element (next episode, track switch): forget the old details
                osdState.attachedAt = Date.now();
                osdState.lastKnownPosTicks = 0;
                osdState.lastKnownDurTicks = 0;
                osdState.info = null;
                osdState.infoFor = '';
                osdState.infoTries = 0;
                osdState.nextEpisode = null;
                osdState.nextMovieRec = null;
                osdState.nextEpisodeForId = '';
                osdState.upNextDismissedForId = '';
                osdState.segments = [];
                osdState.segmentsForId = '';
                osdState.activeSkipKey = '';
                osdState.dismissedSegmentKeys = {};
                if (osdState.subOffsetMs) {
                    applyOsdSubtitleOffset(0);
                }
                clearOsdTrickplayTileCache();
                osdState.trickplayFailedForId = '';
                osdState.osdItemLibraryId = '';
                osdState.osdItemLibraryName = '';
                osdState.playMethod = '';
                osdState.transcodingInfo = null;
                hideOsdPaused();
                hideOsdSkipPill();
                hideOsdAutoSkipUndoPill();
                hideOsdUpNextCard();
                hideOsdTrickplayPreview();
                closeOsdOverlays();
                if (typeof onWatchPartyVideoEvent === 'function') {
                    onWatchPartyVideoEvent('loadstart', v);
                }
                setTimeout(function () { refreshOsdInfo(false); paintOsdTitle(); syncOsdExtraButtons(); }, 1200);
            }
        };
        Object.keys(h).forEach(function (evName) {
            v.addEventListener(evName, h[evName]);
        });
        osdState.videoHandlers = h;
        if (v.readyState >= 3) {
            applyCarriedNight();
        }
        if (v.paused && !v.ended && v.readyState > 0) {
            armOsdPaused();
        }
        if (typeof onWatchPartyVideoEvent === 'function') {
            onWatchPartyVideoEvent('attached', v);
        }
    }

    function enhanceVideoOsd(active) {
        if (!active) {
            teardownVideoOsd();
            return;
        }
        document.body.classList.add('streamflix-nf-player');
        document.body.classList.toggle('bfx-skip-pill-enabled', !(state.config && state.config.enableSkipIntro === false));
        if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
            stopStreamFlixAudioMiniPlayer();
        }
        if (!osdState.docBound) {
            osdState.docBound = true;
            ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (evName) {
                document.addEventListener(evName, onOsdActivity, { passive: evName !== 'keydown', capture: true });
            });
        }
        var v = document.querySelector('video.htmlvideoplayer');
        if (v !== osdState.video) {
            bindOsdVideo(v);
        }
        if (typeof applySubtitleStylePrefs === 'function') {
            applySubtitleStylePrefs();
        }
        var page = document.getElementById('videoOsdPage');
        var buttons = page && page.querySelector('.videoOsdBottom .buttons');
        if (buttons && !buttons.querySelector('.streamflix-osd-title')) {
            var t = document.createElement('div');
            t.className = 'streamflix-osd-title';
            t.setAttribute('aria-hidden', 'true');
            buttons.appendChild(t);
        }
        if (page) {
            swapOsdSkipIcon(page.querySelector('.btnRewind'), 'fast_rewind', { 5: 'replay_5', 10: 'replay_10', 30: 'replay_30' }, osdSkipSeconds('skipBackLength'));
            swapOsdSkipIcon(page.querySelector('.btnFastForward'), 'fast_forward', { 5: 'forward_5', 10: 'forward_10', 30: 'forward_30' }, osdSkipSeconds('skipForwardLength'));
        }
        tidyOsdHeader();
        ensureOsdExtraButtons(page, buttons);
        refreshOsdInfo(false);
        paintOsdTitle();
        syncOsdExtraButtons();
    }

    // Jellyfin 12 draws the player's top bar with React (MUI). Drop its title (the bottom bar already shows it)
    // and the Watch Party button; CSS covers modern browsers, this covers browsers without :has().
    function tidyOsdHeader() {
        var bars = document.querySelectorAll('.osdHeader');
        for (var i = 0; i < bars.length; i++) {
            var bar = bars[i];
            bar.classList.add('bfx-osd-header');
            var titles = bar.querySelectorAll('.MuiToolbar-root > .MuiTypography-root, .pageTitle');
            for (var t = 0; t < titles.length; t++) {
                titles[t].classList.add('bfx-osd-hide');
            }
            var btns = bar.querySelectorAll('button');
            for (var b = 0; b < btns.length; b++) {
                var btn = btns[b];
                var label = (btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('aria-controls') || '');
                if (/sync[\s-]?play/i.test(label) || btn.classList.contains('headerSyncButton') || btn.querySelector('svg[data-testid="GroupsIcon"], .material-icons.groups')) {
                    btn.classList.add('bfx-osd-hide');
                }
            }
        }
    }

    function getOsdMediaStreams() {
        var it = osdState.info;
        if (!it) {
            return [];
        }
        if (Array.isArray(it.MediaStreams) && it.MediaStreams.length) {
            return it.MediaStreams;
        }
        if (Array.isArray(it.MediaSources) && it.MediaSources[0] && Array.isArray(it.MediaSources[0].MediaStreams)) {
            return it.MediaSources[0].MediaStreams;
        }
        return [];
    }

    var ISO_LANG_ALIASES = {
        eng: 'en', english: 'en',
        jpn: 'ja', jap: 'ja', japanese: 'ja',
        spa: 'es', spanish: 'es',
        fre: 'fr', fra: 'fr', french: 'fr',
        ger: 'de', deu: 'de', german: 'de',
        por: 'pt', portuguese: 'pt', pob: 'pt',
        ita: 'it', italian: 'it',
        rus: 'ru', russian: 'ru',
        kor: 'ko', korean: 'ko',
        chi: 'zh', zho: 'zh', cmn: 'zh', chinese: 'zh',
        ara: 'ar', arabic: 'ar',
        tur: 'tr', turkish: 'tr',
        pol: 'pl', polish: 'pl',
        dut: 'nl', nld: 'nl', dutch: 'nl',
        hin: 'hi', hindi: 'hi',
        swe: 'sv', swedish: 'sv'
    };

    function canonicalizeStreamLang(raw) {
        var s = String(raw || '').trim().toLowerCase();
        if (!s || s === 'und' || s === 'unknown') {
            return '';
        }
        var base = s.split(/[-_]/)[0];
        return ISO_LANG_ALIASES[s] || ISO_LANG_ALIASES[base] || base;
    }

    function normalizeTrackTitleSignature(st) {
        if (!st) {
            return '';
        }
        var t = String(st.Title || st.DisplayTitle || '').trim().toLowerCase();
        return t.replace(/\b(episode|ep\.?)\s*\d+\b/gi, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    }

    function isCommentaryStream(st) {
        if (!st) {
            return false;
        }
        var hay = String((st.Title || '') + ' ' + (st.DisplayTitle || '')).toLowerCase();
        return /\b(commentary|director|cast\s+track)\b/.test(hay);
    }

    function loadProfileSeriesTrackStore() {
        var pid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : 'default';
        var raw = loadJson(SERIES_TRACK_PREF_PREFIX + pid, null);
        if (!raw || typeof raw !== 'object') {
            return { enabled: true, bySeries: {}, byLibrary: {}, profileDefault: null };
        }
        return {
            enabled: raw.enabled !== false,
            bySeries: (raw.bySeries && typeof raw.bySeries === 'object') ? raw.bySeries : {},
            byLibrary: (raw.byLibrary && typeof raw.byLibrary === 'object') ? raw.byLibrary : {},
            profileDefault: (raw.profileDefault && typeof raw.profileDefault === 'object') ? raw.profileDefault : null
        };
    }

    function saveProfileSeriesTrackStore(store) {
        var pid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : 'default';
        var bySeries = (store && store.bySeries && typeof store.bySeries === 'object') ? store.bySeries : {};
        var byLibrary = (store && store.byLibrary && typeof store.byLibrary === 'object') ? store.byLibrary : {};
        var keys = Object.keys(bySeries);
        if (keys.length > 200) {
            keys.sort(function (a, b) {
                return ((bySeries[b] && bySeries[b].updatedAt) || 0) - ((bySeries[a] && bySeries[a].updatedAt) || 0);
            });
            var trimmed = {};
            for (var i = 0; i < 200; i++) {
                trimmed[keys[i]] = bySeries[keys[i]];
            }
            bySeries = trimmed;
        }
        var libKeys = Object.keys(byLibrary);
        if (libKeys.length > 64) {
            libKeys.sort(function (a, b) {
                return ((byLibrary[b] && byLibrary[b].updatedAt) || 0) - ((byLibrary[a] && byLibrary[a].updatedAt) || 0);
            });
            var trimmedLibs = {};
            for (var j = 0; j < 64; j++) {
                trimmedLibs[libKeys[j]] = byLibrary[libKeys[j]];
            }
            byLibrary = trimmedLibs;
        }
        saveJson(SERIES_TRACK_PREF_PREFIX + pid, {
            enabled: !(store && store.enabled === false),
            bySeries: bySeries,
            byLibrary: byLibrary,
            profileDefault: (store && store.profileDefault && typeof store.profileDefault === 'object') ? store.profileDefault : null
        });
    }

    function resolveOsdItemLibrarySync(item) {
        if (!item) {
            return null;
        }
        var hub = state.hubData || {};
        // Ignore hub views cached for a different Jellyfin user (profile switch before Home reloads)
        var views = (Array.isArray(hub.views) && (!hub.userId || normalizeGuid(hub.userId) === normalizeGuid(getActiveUserId()))) ? hub.views : [];
        var viewMap = {};
        for (var v = 0; v < views.length; v++) {
            if (views[v] && views[v].Id) {
                viewMap[normalizeGuid(views[v].Id)] = { id: normalizeGuid(views[v].Id), name: String(views[v].Name || 'Library') };
            }
        }
        var parentNorm = item.ParentId ? normalizeGuid(item.ParentId) : '';
        if (parentNorm && viewMap[parentNorm]) {
            return viewMap[parentNorm];
        }
        var cacheKey = normalizeGuid(item.SeriesId || item.ParentId || item.Id);
        if (cacheKey && osdState.libraryAncestorCache[cacheKey]) {
            return osdState.libraryAncestorCache[cacheKey];
        }
        return null;
    }

    function ensureOsdItemLibraryResolved(item, onResolved) {
        if (!item || !item.Id) {
            return;
        }
        var direct = resolveOsdItemLibrarySync(item);
        if (direct) {
            osdState.osdItemLibraryId = direct.id;
            osdState.osdItemLibraryName = direct.name;
            if (typeof onResolved === 'function') {
                onResolved(direct);
            }
            return;
        }
        var cacheKey = normalizeGuid(item.SeriesId || item.ParentId || item.Id);
        var auth = getJellyfinAuthContext();
        if (!cacheKey || !auth.userId) {
            if (typeof onResolved === 'function') {
                onResolved(null);
            }
            return;
        }
        var normItemId = normalizeGuid(item.Id);
        apiFetch('/Items/' + encodeURIComponent(item.Id) + '/Ancestors?userId=' + encodeURIComponent(auth.userId))
            .then(function (anc) {
                var list = Array.isArray(anc) ? anc : [];
                var folder = null;
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].Id && (list[i].Type === 'CollectionFolder' || list[i].CollectionType)) {
                        folder = { id: normalizeGuid(list[i].Id), name: String(list[i].Name || 'Library') };
                        break;
                    }
                }
                if (folder && folder.id) {
                    osdState.libraryAncestorCache[cacheKey] = folder;
                    if (osdState.info && normalizeGuid(osdState.info.Id) === normItemId) {
                        osdState.osdItemLibraryId = folder.id;
                        osdState.osdItemLibraryName = folder.name;
                    }
                }
                if (typeof onResolved === 'function' && osdState.info && normalizeGuid(osdState.info.Id) === normItemId) {
                    onResolved(folder);
                }
            }).catch(function () {
                if (typeof onResolved === 'function' && osdState.info && normalizeGuid(osdState.info.Id) === normItemId) {
                    onResolved(null);
                }
            });
    }

    function buildSmartRulePref(audioLang, subLang, subOff) {
        var out = {};
        var aClean = canonicalizeStreamLang(audioLang);
        var sClean = canonicalizeStreamLang(subLang);
        if (aClean) {
            out.audio = { lang: aClean, isCommentary: false };
        }
        if (subOff) {
            out.sub = { off: true };
        } else if (sClean) {
            out.sub = { off: false, lang: sClean, isForced: false, isSignsSongs: false, isCommentary: false };
        }
        return out;
    }

    function saveSmartLanguageRule(scope, libId, libName, audioLang, subLang, subOff) {
        var store = loadProfileSeriesTrackStore();
        var rule = {
            audioLang: canonicalizeStreamLang(audioLang),
            subLang: subOff ? '' : canonicalizeStreamLang(subLang),
            subOff: Boolean(subOff),
            updatedAt: Date.now()
        };
        if (scope === 'library' && libId) {
            var normLib = normalizeGuid(libId);
            if (!normLib) {
                return false;
            }
            rule.name = String(libName || 'Library').slice(0, 64);
            store.byLibrary[normLib] = rule;
        } else {
            store.profileDefault = rule;
        }
        saveProfileSeriesTrackStore(store);
        return true;
    }

    function clearSmartLanguageRule(scope, libId) {
        var store = loadProfileSeriesTrackStore();
        if (scope === 'library' && libId) {
            delete store.byLibrary[normalizeGuid(libId)];
        } else {
            store.profileDefault = null;
        }
        saveProfileSeriesTrackStore(store);
    }

    function recordSeriesTrackPreference(kind, selectedIdx) {
        var it = osdState.info;
        if (!it || !it.SeriesId) {
            return;
        }
        var store = loadProfileSeriesTrackStore();
        if (!store.enabled) {
            return;
        }
        var sKey = normalizeGuid(it.SeriesId);
        if (!sKey) {
            return;
        }
        var streams = getOsdMediaStreams();
        var rec = store.bySeries[sKey] && typeof store.bySeries[sKey] === 'object'
            ? store.bySeries[sKey]
            : {};
        if (kind === 'audio') {
            var chosenAudio = streams.filter(function (st) { return st && st.Type === 'Audio' && st.Index === selectedIdx; })[0];
            if (!chosenAudio) {
                return;
            }
            rec.audio = {
                lang: canonicalizeStreamLang(chosenAudio.Language),
                rawLang: String(chosenAudio.Language || '').trim().toLowerCase(),
                codec: String(chosenAudio.Codec || '').trim().toLowerCase(),
                channels: Number(chosenAudio.Channels) || 0,
                isCommentary: isCommentaryStream(chosenAudio),
                titleSig: normalizeTrackTitleSignature(chosenAudio)
            };
        } else if (kind === 'subtitle') {
            if (selectedIdx === -1) {
                rec.sub = { off: true };
            } else {
                var chosenSub = streams.filter(function (st) { return st && st.Type === 'Subtitle' && st.Index === selectedIdx; })[0];
                if (!chosenSub) {
                    return;
                }
                rec.sub = {
                    off: false,
                    lang: canonicalizeStreamLang(chosenSub.Language),
                    rawLang: String(chosenSub.Language || '').trim().toLowerCase(),
                    codec: String(chosenSub.Codec || '').trim().toLowerCase(),
                    isForced: Boolean(chosenSub.IsForced),
                    isSdh: Boolean(chosenSub.IsHearingImpaired) || /\b(sdh|cc|hearing)\b/i.test(String(chosenSub.DisplayTitle || chosenSub.Title || '')),
                    isSignsSongs: /\b(signs|songs)\b/i.test(String(chosenSub.DisplayTitle || chosenSub.Title || '')),
                    isCommentary: isCommentaryStream(chosenSub),
                    titleSig: normalizeTrackTitleSignature(chosenSub)
                };
            }
        }
        rec.updatedAt = Date.now();
        store.bySeries[sKey] = rec;
        saveProfileSeriesTrackStore(store);
    }

    function pickBestMatchingAudioIndex(audios, pref) {
        if (!pref || !Array.isArray(audios) || !audios.length) {
            return null;
        }
        var best = null;
        var bestScore = -999;
        for (var i = 0; i < audios.length; i++) {
            var a = audios[i];
            if (!a) { continue; }
            var score = 0;
            var aLang = canonicalizeStreamLang(a.Language);
            if (pref.lang && aLang) {
                if (aLang === pref.lang) {
                    score += 100;
                } else {
                    continue;
                }
            } else if (!pref.lang && !aLang && pref.titleSig && normalizeTrackTitleSignature(a) === pref.titleSig) {
                score += 85;
            } else {
                continue;
            }
            if (Boolean(pref.isCommentary) !== isCommentaryStream(a)) {
                score -= 60;
            }
            if (pref.titleSig && normalizeTrackTitleSignature(a) === pref.titleSig) {
                score += 24;
            }
            if (pref.channels && Number(a.Channels) === pref.channels) {
                score += 12;
            }
            if (pref.codec && String(a.Codec || '').toLowerCase() === pref.codec) {
                score += 6;
            }
            if (score > bestScore) {
                bestScore = score;
                best = a;
            }
        }
        return (best && bestScore >= 75) ? best.Index : null;
    }

    function pickBestMatchingSubtitleIndex(subs, pref) {
        if (!pref) {
            return null;
        }
        if (pref.off) {
            return -1;
        }
        if (!Array.isArray(subs) || !subs.length) {
            return null;
        }
        var best = null;
        var bestScore = -999;
        for (var i = 0; i < subs.length; i++) {
            var sb = subs[i];
            if (!sb) { continue; }
            var score = 0;
            var sLang = canonicalizeStreamLang(sb.Language);
            if (pref.lang && sLang) {
                if (sLang === pref.lang) {
                    score += 100;
                } else {
                    continue;
                }
            } else if (!pref.lang && !sLang && pref.titleSig && normalizeTrackTitleSignature(sb) === pref.titleSig) {
                score += 85;
            } else {
                continue;
            }
            var sbForced = Boolean(sb.IsForced);
            var sbSigns = /\b(signs|songs)\b/i.test(String(sb.DisplayTitle || sb.Title || ''));
            var sbSdh = Boolean(sb.IsHearingImpaired) || /\b(sdh|cc|hearing)\b/i.test(String(sb.DisplayTitle || sb.Title || ''));
            if (Boolean(pref.isForced) === sbForced) {
                score += 32;
            } else {
                score -= 42;
            }
            if (Boolean(pref.isSignsSongs) === sbSigns) {
                score += 22;
            } else {
                score -= 28;
            }
            if (Boolean(pref.isSdh) === sbSdh) {
                score += 14;
            }
            if (Boolean(pref.isCommentary) !== isCommentaryStream(sb)) {
                score -= 55;
            }
            if (pref.titleSig && normalizeTrackTitleSignature(sb) === pref.titleSig) {
                score += 20;
            }
            if (pref.codec && String(sb.Codec || '').toLowerCase() === pref.codec) {
                score += 6;
            }
            if (score > bestScore) {
                bestScore = score;
                best = sb;
            }
        }
        return (best && bestScore >= 70) ? best.Index : null;
    }

    function applyTrackRecIfMatched(rec, audios, subs) {
        if (!rec || typeof rec !== 'object') {
            return false;
        }
        var applied = false;
        if (rec.audio) {
            var targetAudioIdx = pickBestMatchingAudioIndex(audios, rec.audio);
            if (targetAudioIdx !== null && targetAudioIdx !== osdState.audioIndex) {
                applyOsdTrackSelection('audio', targetAudioIdx, true);
                applied = true;
            }
        }
        if (rec.sub) {
            var targetSubIdx = pickBestMatchingSubtitleIndex(subs, rec.sub);
            if (targetSubIdx !== null && targetSubIdx !== osdState.subtitleIndex) {
                applyOsdTrackSelection('subtitle', targetSubIdx, true);
                applied = true;
            }
        }
        return applied;
    }

    function maybeApplyRememberedSeriesTracks(item, audios, subs) {
        if (!item) {
            return;
        }
        var store = loadProfileSeriesTrackStore();
        // Precedence 1: Per-Series remembered track preference
        if (store.enabled && item.SeriesId) {
            var sKey = normalizeGuid(item.SeriesId);
            var seriesRec = sKey ? store.bySeries[sKey] : null;
            if (seriesRec && typeof seriesRec === 'object') {
                applyTrackRecIfMatched(seriesRec, audios, subs);
                ensureOsdItemLibraryResolved(item);
                return;
            }
        }
        // Precedence 2: Per-Library Smart Language Default -> Precedence 3: Per-Profile Default
        var applyLibOrProfileRule = function (libInfo) {
            var libRule = (libInfo && libInfo.id && store.byLibrary) ? store.byLibrary[libInfo.id] : null;
            var chosen = libRule || store.profileDefault;
            if (chosen && typeof chosen === 'object') {
                applyTrackRecIfMatched(buildSmartRulePref(chosen.audioLang, chosen.subLang, chosen.subOff), audios, subs);
            }
        };
        var directLib = resolveOsdItemLibrarySync(item);
        if (directLib) {
            osdState.osdItemLibraryId = directLib.id;
            osdState.osdItemLibraryName = directLib.name;
            applyLibOrProfileRule(directLib);
            return;
        }
        var hasLibRules = store.byLibrary && Object.keys(store.byLibrary).length > 0;
        if (hasLibRules) {
            var normItemId = normalizeGuid(item.Id);
            ensureOsdItemLibraryResolved(item, function (folder) {
                if (osdState.info && normalizeGuid(osdState.info.Id) === normItemId) {
                    applyLibOrProfileRule(folder);
                }
            });
            return;
        }
        ensureOsdItemLibraryResolved(item);
        applyLibOrProfileRule(null);
    }

    function syncOsdActiveTracksFromInfo(item) {
        if (!item || !item.Id) {
            return;
        }
        var normId = normalizeGuid(item.Id);
        if (osdState.tracksItemId === normId) {
            return;
        }
        osdState.tracksItemId = normId;
        var ps = osdState.playState || {};
        var streams = getOsdMediaStreams();
        var audios = streams.filter(function (st) { return st && st.Type === 'Audio'; });
        var subs = streams.filter(function (st) { return st && st.Type === 'Subtitle'; });
        if (ps.AudioStreamIndex !== undefined && ps.AudioStreamIndex !== null) {
            osdState.audioIndex = ps.AudioStreamIndex;
        } else {
            var defAudio = audios.filter(function (a) { return a.IsDefault; })[0] || audios[0];
            osdState.audioIndex = defAudio ? defAudio.Index : null;
        }
        if (ps.SubtitleStreamIndex !== undefined && ps.SubtitleStreamIndex !== null) {
            osdState.subtitleIndex = ps.SubtitleStreamIndex;
        } else {
            var defSub = subs.filter(function (sb) { return sb.IsDefault || sb.IsForced; })[0];
            osdState.subtitleIndex = defSub ? defSub.Index : -1;
        }
        maybeApplyRememberedSeriesTracks(item, audios, subs);
    }

    function isCurrentOsdEpisode() {
        var it = osdState.info;
        if (it && (it.Type === 'Episode' || it.SeriesId)) {
            return true;
        }
        return /\bS\d+\s*:\s*E\d+\b/i.test(String(document.title || ''));
    }

    function ensureOsdExtraButtons(page, buttons) {
        if (!page || !buttons) {
            return;
        }
        var anchor = buttons.querySelector('.btnSubtitles, .btnAudio, .btnWebGPUPlayerSettings, .btnVideoOsdSettings');
        if (!buttons.querySelector('.streamflix-osd-episodes-btn')) {
            var epBtn = document.createElement('button');
            epBtn.type = 'button';
            epBtn.className = 'streamflix-osd-custom-btn streamflix-osd-episodes-btn hide';
            epBtn.title = 'Episodes & Seasons';
            epBtn.setAttribute('aria-label', 'Episodes and Seasons');
            epBtn.innerHTML = icon('episodes');
            epBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                toggleOsdEpisodesDrawer();
            });
            if (anchor && anchor.parentNode === buttons) {
                buttons.insertBefore(epBtn, anchor);
            } else {
                buttons.appendChild(epBtn);
            }
        }
        if (!buttons.querySelector('.streamflix-osd-tracks-btn')) {
            var trBtn = document.createElement('button');
            trBtn.type = 'button';
            trBtn.className = 'streamflix-osd-custom-btn streamflix-osd-tracks-btn hide';
            trBtn.title = 'Audio & Subtitles';
            trBtn.setAttribute('aria-label', 'Audio and Subtitles');
            trBtn.innerHTML = icon('subtitles');
            trBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                toggleOsdTracksPopover();
            });
            if (anchor && anchor.parentNode === buttons) {
                buttons.insertBefore(trBtn, anchor);
            } else {
                buttons.appendChild(trBtn);
            }
        }
        if (!buttons.querySelector('.streamflix-osd-watchparty-btn')) {
            var wpBtn = document.createElement('button');
            wpBtn.type = 'button';
            wpBtn.className = 'streamflix-osd-custom-btn streamflix-osd-watchparty-btn hide';
            wpBtn.title = 'Watch Together';
            wpBtn.setAttribute('aria-label', 'Watch Together');
            wpBtn.innerHTML = icon('party');
            wpBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                if (typeof openWatchTogetherModal === 'function') {
                    openWatchTogetherModal({ item: osdState.info || null });
                }
            });
            if (anchor && anchor.parentNode === buttons) {
                buttons.insertBefore(wpBtn, anchor);
            } else {
                buttons.appendChild(wpBtn);
            }
        }
        if (!buttons.querySelector('.streamflix-osd-extras-btn')) {
            var exBtn = document.createElement('button');
            exBtn.type = 'button';
            exBtn.className = 'streamflix-osd-custom-btn streamflix-osd-extras-btn hide';
            exBtn.title = sfT('playback_speed') + ' & ' + sfT('sleep_timer');
            exBtn.setAttribute('aria-label', sfT('playback_speed') + ' & ' + sfT('sleep_timer'));
            exBtn.innerHTML = '<span class="bfx-osd-speed-lbl">1\u00d7</span>';
            exBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                toggleOsdExtrasPopover();
            });
            if (anchor && anchor.parentNode === buttons) {
                buttons.insertBefore(exBtn, anchor);
            } else {
                buttons.appendChild(exBtn);
            }
        }
        var posSlider = page.querySelector('.osdPositionSlider');
        if (posSlider && !posSlider.__bfxWpSliderBound) {
            posSlider.__bfxWpSliderBound = true;
            posSlider.addEventListener('change', function (ev) {
                if (posSlider.__bfxWpProgrammatic) {
                    return;
                }
                if (typeof onWatchPartySliderScrub === 'function') {
                    onWatchPartySliderScrub(posSlider, ev);
                }
            });
        }
        if (posSlider && !posSlider.__bfxTpBound) {
            bindOsdTrickplayScrubber(posSlider);
        }
        // Intercept native .btnSubtitles / .btnAudio clicks when streams are known so users always get the sleek two-column popover
        ['btnSubtitles', 'btnAudio'].forEach(function (cls) {
            var nb = buttons.querySelector('.' + cls);
            if (nb && !nb.__bfxTracksBound) {
                nb.__bfxTracksBound = true;
                nb.addEventListener('click', function (ev) {
                    if (nb.__bfxBypass) {
                        return;
                    }
                    if (getOsdMediaStreams().length > 0) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        toggleOsdTracksPopover();
                    }
                }, true);
            }
        });
    }

    function getOsdItemChapters() {
        if (state.config && state.config.enablePlayerChapterStrip === false) {
            return [];
        }
        var it = osdState.info;
        var raw = it && Array.isArray(it.Chapters) ? it.Chapters : [];
        if (raw.length < 2) {
            return [];
        }
        var durSec = (Number(it && it.RunTimeTicks) || 0) / 10000000;
        var out = [];
        for (var i = 0; i < raw.length; i++) {
            var ch = raw[i];
            if (!ch) { continue; }
            var startSec = Math.max(0, (Number(ch.StartPositionTicks) || 0) / 10000000);
            var nextCh = raw[i + 1];
            var endSec = nextCh
                ? Math.max(startSec, (Number(nextCh.StartPositionTicks) || 0) / 10000000)
                : (durSec > startSec ? durSec : startSec + 60);
            out.push({
                index: i,
                name: String(ch.Name || ('Chapter ' + (i + 1))).trim(),
                startSec: startSec,
                endSec: endSec,
                imageTag: ch.ImageTag ? String(ch.ImageTag) : ''
            });
        }
        return out;
    }

    function formatClockHmsFromSec(sec) {
        return formatClockSeconds(sec, false);
    }

    function seekOsdToSeconds(targetSec) {
        var v = osdState.video;
        if (!v) {
            return false;
        }
        var activeWpRoom = (typeof watchPartyState !== 'undefined' && watchPartyState && watchPartyState.activeGroup && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled())
            ? watchPartyState.activeGroup
            : null;
        if (activeWpRoom && typeof canControlWatchPartyRoom === 'function' && !canControlWatchPartyRoom(activeWpRoom)) {
            if (typeof showWatchPartyOsdBanner === 'function') {
                showWatchPartyOsdBanner('Controls are locked to ' + (activeWpRoom.hostName || 'the host') + '.');
            }
            return false;
        }
        if (typeof onWatchPartyUserPlayerGesture === 'function') {
            onWatchPartyUserPlayerGesture('seek_chapter');
        }
        var clamped = Math.max(0, Number(targetSec) || 0);
        var seekHandled = false;
        if (typeof seekEffectiveVideoToSec === 'function') {
            try {
                seekHandled = Boolean(seekEffectiveVideoToSec(v, clamped, true));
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
                    pm.seek(Math.round(clamped * 10000000));
                } else {
                    v.currentTime = clamped;
                }
            } catch (eSeek) {
                try { v.currentTime = clamped; } catch (e2) {}
            }
        }
        if (activeWpRoom && typeof sendWatchPartyCommand === 'function') {
            if (typeof suppressLocalWatchPartyEvents === 'function') {
                suppressLocalWatchPartyEvents(4500);
            }
            sendWatchPartyCommand('seek', {
                positionSeconds: clamped,
                isPlaying: !v.paused
            });
        }
        return true;
    }

    function syncOsdExtraButtons() {
        var page = document.getElementById('videoOsdPage');
        if (!page) {
            return;
        }
        var epBtn = page.querySelector('.streamflix-osd-episodes-btn');
        if (epBtn) {
            var hasEp = Boolean(osdState.info ? (osdState.info.Type === 'Episode' || osdState.info.SeriesId) : isCurrentOsdEpisode());
            var hasCh = getOsdItemChapters().length >= 2;
            var showEpOrCh = hasEp || hasCh;
            var epTitle = hasEp && hasCh ? (sfT('episodes') + ' & ' + sfT('chapters')) : (hasEp ? sfT('episodes') : sfT('chapters'));
            epBtn.title = epTitle;
            epBtn.setAttribute('aria-label', epTitle);
            epBtn.classList.toggle('hide', !showEpOrCh);
            epBtn.classList.toggle('is-active', Boolean(osdState.episodesOpen));
        }
        var trBtn = page.querySelector('.streamflix-osd-tracks-btn');
        var streams = getOsdMediaStreams();
        var hasStreams = streams.some(function (st) { return st && (st.Type === 'Audio' || st.Type === 'Subtitle'); });
        var subNative = page.querySelector('.btnSubtitles:not(.hide)');
        var audNative = page.querySelector('.btnAudio:not(.hide)');
        var showTracks = Boolean(hasStreams || subNative || audNative);
        if (trBtn) {
            trBtn.classList.toggle('hide', !showTracks);
            trBtn.classList.toggle('is-active', Boolean(osdState.tracksOpen));
        }
        var exBtn = page.querySelector('.streamflix-osd-extras-btn');
        if (exBtn) {
            var showExtras = !(state.config && state.config.enablePlayerExtras === false);
            var rateNum = Number(osdState.playbackRate) || 1;
            var rateTxt = (Math.round(rateNum * 100) / 100) + '\u00d7';
            var hasSleep = osdState.sleepMode && osdState.sleepMode !== 'off';
            exBtn.innerHTML = '<span class="bfx-osd-speed-lbl' + (hasSleep ? ' has-sleep' : '') + '">' + escapeHtml(rateTxt) + '</span>';
            exBtn.classList.toggle('hide', !showExtras);
            exBtn.classList.toggle('is-active', Boolean(osdState.extrasOpen || rateNum !== 1 || hasSleep));
        }
        document.body.classList.toggle('bfx-unified-tracks', showTracks);
        syncWebGpuPipState();
        if (typeof syncWatchPartyIndicators === 'function') {
            syncWatchPartyIndicators();
        }
    }

    function fetchOsdSeriesEpisodes(seriesId) {
        if (!seriesId) {
            return Promise.resolve([]);
        }
        if (Array.isArray(osdState.episodesCache[seriesId]) && osdState.episodesCache[seriesId].length) {
            return Promise.resolve(osdState.episodesCache[seriesId]);
        }
        var auth = getJellyfinAuthContext();
        var uid = auth && auth.userId ? encodeURIComponent(auth.userId) : '';
        if (!uid) {
            return Promise.resolve([]);
        }
        return apiFetch('/Shows/' + encodeURIComponent(seriesId) + '/Episodes?userId=' + uid + '&Fields=Overview,PrimaryImageAspectRatio')
            .catch(function () {
                return fetchUserItems(uid, 'ParentId=' + encodeURIComponent(seriesId) + '&Recursive=true&IncludeItemTypes=Episode&Fields=Overview,PrimaryImageAspectRatio');
            })
            .then(function (res) {
                var eps = (res && Array.isArray(res.Items)) ? res.Items : [];
                if (eps.length) {
                    osdState.episodesCache[seriesId] = eps;
                }
                return eps;
            })
            .catch(function () {
                return [];
            });
    }

    function preloadOsdNextEpisode(item) {
        if (!item || !item.Id) {
            osdState.nextEpisode = null;
            osdState.nextMovieRec = null;
            osdState.nextEpisodeForId = '';
            return;
        }
        var normCur = normalizeGuid(item.Id);
        if (osdState.nextEpisodeForId === normCur) {
            return;
        }
        osdState.nextEpisodeForId = normCur;
        osdState.nextEpisode = null;
        osdState.nextMovieRec = null;

        if (item.Type === 'Episode' && item.SeriesId) {
            fetchOsdSeriesEpisodes(item.SeriesId).then(function (eps) {
                if (!osdState.info || normalizeGuid(osdState.info.Id) !== normCur) {
                    return;
                }
                var idx = -1;
                for (var i = 0; i < eps.length; i++) {
                    if (eps[i] && normalizeGuid(eps[i].Id) === normCur) {
                        idx = i;
                        break;
                    }
                }
                if (idx === -1 && item.IndexNumber != null) {
                    for (var j = 0; j < eps.length; j++) {
                        if (eps[j] && (eps[j].ParentIndexNumber || 1) === (item.ParentIndexNumber || 1) && eps[j].IndexNumber === item.IndexNumber) {
                            idx = j;
                            break;
                        }
                    }
                }
                osdState.nextEpisode = (idx !== -1 && idx + 1 < eps.length) ? eps[idx + 1] : null;
                checkOsdUpNext();
            });
            return;
        }

        if (item.Type === 'Movie') {
            var auth = getJellyfinAuthContext();
            var uid = auth && auth.userId ? encodeURIComponent(auth.userId) : '';
            if (!uid) {
                return;
            }
            apiFetch('/Items/' + encodeURIComponent(item.Id) + '/Similar?userId=' + uid + '&Limit=8&Fields=Overview,Genres,PrimaryImageAspectRatio,ProductionYear,OfficialRating,ParentId')
                .then(function (res) {
                    if (!osdState.info || normalizeGuid(osdState.info.Id) !== normCur) {
                        return;
                    }
                    var sim = (res && Array.isArray(res.Items)) ? res.Items : [];
                    if (typeof filterItemsForKidsMode === 'function') {
                        sim = filterItemsForKidsMode(sim);
                    }
                    var allowedLibs = (state.activeProfile && Array.isArray(state.activeProfile.allowedLibraryIds) && state.activeProfile.allowedLibraryIds.length)
                        ? state.activeProfile.allowedLibraryIds.map(normalizeGuid)
                        : null;
                    if (allowedLibs) {
                        sim = sim.filter(function (cand) {
                            if (!cand || !cand.ParentId) {
                                return true;
                            }
                            var pNorm = normalizeGuid(cand.ParentId);
                            return !isKnownTopLevelViewId(cand.ParentId) || allowedLibs.indexOf(pNorm) !== -1;
                        });
                    }
                    var pick = null;
                    for (var k = 0; k < sim.length; k++) {
                        if (sim[k] && sim[k].Id && normalizeGuid(sim[k].Id) !== normCur && !(sim[k].UserData && sim[k].UserData.Played)) {
                            pick = sim[k];
                            break;
                        }
                    }
                    if (!pick && sim.length > 0 && sim[0] && normalizeGuid(sim[0].Id) !== normCur) {
                        pick = sim[0];
                    }
                    osdState.nextMovieRec = pick || null;
                    checkOsdUpNext();
                })
                .catch(function () {});
        }
    }

    function playEpisodeFromOsd(ep) {
        if (!ep || !ep.Id) {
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
        closeOsdOverlays();
        hideOsdUpNextCard();
        osdState.lastSwitchedEpisodeId = ep.Id;
        playItemImmediately(ep, null, null);
    }
