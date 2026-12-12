/* StreamFlix Client (07c) — Header Widgets, Mobile Floating Dock & Audio Mini-Player */
    function ensureHeaderWidgets() {
        syncDeviceLayoutClasses();
        applyProfileAccent(state.activeProfile || null);
        var inVideo = isVideoPlayerActive();
        document.body.classList.toggle('streamflix-in-video-player', inVideo);
        if (document.documentElement) {
            document.documentElement.classList.toggle('bfx-in-video', inVideo);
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
    var audioMiniState = {
        audioEl: null,
        queue: [],
        index: 0,
        lastReportMs: 0,
        ownerUserId: '',
        ownerProfileId: '',
        requestSeq: 0
    };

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
        audioMiniState.index = 0;
        audioMiniState.ownerUserId = '';
        audioMiniState.ownerProfileId = '';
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
            || (cur.AlbumId ? (apiBase() + '/Items/' + encodeURIComponent(cur.AlbumId) + '/Images/Primary?maxWidth=240&quality=85') : '');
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
                + '    <button type="button" class="bfx-mp-btn" id="bfx-mp-prev" title="Back 15s / Previous" aria-label="Previous or back 15 seconds">' + icon('chevronLeft') + '</button>'
                + '    <button type="button" class="bfx-mp-btn is-play" id="bfx-mp-toggle" title="Play / Pause" aria-label="Play or pause"></button>'
                + '    <button type="button" class="bfx-mp-btn" id="bfx-mp-next" title="Forward 30s / Next" aria-label="Next or forward 30 seconds">' + icon('chevronRight') + '</button>'
                + '  </div>'
                + '  <div class="bfx-mp-right">'
                + '    <span class="bfx-mp-time" id="bfx-mp-time">0:00</span>'
                + '    <button type="button" class="bfx-mp-btn is-close" id="bfx-mp-close" title="Close player" aria-label="Close mini player">' + icon('close') + '</button>'
                + '  </div>'
                + '</div>';
            document.body.appendChild(bar);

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
            artEl.innerHTML = artUrl
                ? '<img src="' + escapeHtml(artUrl) + '" alt="" />'
                : icon('play');
        }
        var titleEl = bar.querySelector('#bfx-mp-title');
        if (titleEl) { titleEl.textContent = cur.Name || 'Untitled Track'; }
        var subEl = bar.querySelector('#bfx-mp-sub');
        if (subEl) { subEl.textContent = artistOrAlbum; }
        var toggleEl = bar.querySelector('#bfx-mp-toggle');
        if (toggleEl) { toggleEl.innerHTML = icon(a.paused ? 'play' : 'pause'); }
    }

    function startAudioQueueTrack(idx) {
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
                var now = Date.now();
                if (now - audioMiniState.lastReportMs > 10000) {
                    audioMiniState.lastReportMs = now;
                    reportMiniPlayerProgress('progress', cur, pos, a.paused);
                }
            });
            a.addEventListener('ended', function () {
                if (audioMiniState.index + 1 < audioMiniState.queue.length) {
                    startAudioQueueTrack(audioMiniState.index + 1);
                } else {
                    stopStreamFlixAudioMiniPlayer();
                }
            });
            a.addEventListener('error', function () {
                var cur = audioMiniState.queue[audioMiniState.index];
                if (cur && !a.__bfxFallbackTried) {
                    a.__bfxFallbackTried = true;
                    var auth = getJellyfinAuthContext();
                    a.src = apiBase() + '/Items/' + encodeURIComponent(cur.Id) + '/Download' + ((auth && auth.token) ? ('?ApiKey=' + encodeURIComponent(auth.token)) : '');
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
        a.src = buildAudioStreamUrl(track);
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
                        audioMiniState.queue = tracks;
                        startAudioQueueTrack(0);
                    }
                })
                .catch(function () {});
            return;
        }
        audioMiniState.queue = [item];
        startAudioQueueTrack(0);
    }
