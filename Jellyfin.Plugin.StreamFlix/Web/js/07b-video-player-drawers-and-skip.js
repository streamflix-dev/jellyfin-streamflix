/* StreamFlix Client (07b) — OSD Drawers, Track Picker, Skip Intro/Credits & Up Next */
    function closeOsdEpisodesDrawer() {
        osdState.episodesOpen = false;
        var el = document.getElementById('streamflix-osd-episodes');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
        syncOsdExtraButtons();
    }

    function closeOsdTracksPopover() {
        osdState.tracksOpen = false;
        var el = document.getElementById('streamflix-osd-tracks');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
        syncOsdExtraButtons();
    }

    function closeOsdExtrasPopover() {
        osdState.extrasOpen = false;
        var el = document.getElementById('streamflix-osd-extras');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
        syncOsdExtraButtons();
    }

    function setOsdPlaybackRate(rate) {
        var r = Math.min(2.5, Math.max(0.5, Number(rate) || 1));
        osdState.playbackRate = r;
        if (osdState.video) {
            try { osdState.video.playbackRate = r; } catch (eRate) {}
        }
        syncOsdExtraButtons();
    }

    function formatSleepRemainingLabel() {
        if (osdState.sleepMode === 'episode_end') {
            return 'End of title';
        }
        if (!osdState.sleepMode || osdState.sleepMode === 'off' || !osdState.sleepEndAtMs) {
            return '';
        }
        var remSec = Math.max(0, Math.ceil((osdState.sleepEndAtMs - Date.now()) / 1000));
        return formatClockHmsFromSec(remSec);
    }

    function checkOsdSleepTimer() {
        if (!osdState.sleepMode || osdState.sleepMode === 'off' || osdState.sleepMode === 'episode_end') {
            return;
        }
        if (osdState.sleepEndAtMs > 0 && Date.now() >= osdState.sleepEndAtMs) {
            setOsdSleepTimer('off');
            hideOsdUpNextCard();
            if (osdState.video && !osdState.video.paused) {
                try { osdState.video.pause(); } catch (eSlp) {}
            }
            if (typeof showToast === 'function') {
                showToast('Sleep timer paused playback.');
            }
            return;
        }
        var remEl = document.getElementById('bfx-osd-sleep-rem');
        if (remEl) {
            remEl.textContent = formatSleepRemainingLabel();
        }
    }

    function setOsdSleepTimer(mode) {
        if (osdState.sleepTickTimer) {
            clearInterval(osdState.sleepTickTimer);
            osdState.sleepTickTimer = null;
        }
        var m = String(mode || 'off');
        if (m === '15' || m === '30' || m === '60') {
            osdState.sleepMode = m;
            osdState.sleepEndAtMs = Date.now() + (parseInt(m, 10) * 60000);
            osdState.sleepTickTimer = setInterval(checkOsdSleepTimer, 1000);
        } else if (m === 'episode_end') {
            osdState.sleepMode = 'episode_end';
            osdState.sleepEndAtMs = 0;
        } else {
            osdState.sleepMode = 'off';
            osdState.sleepEndAtMs = 0;
        }
        syncOsdExtraButtons();
    }

    function toggleOsdExtrasPopover() {
        if (osdState.extrasOpen && document.getElementById('streamflix-osd-extras')) {
            closeOsdExtrasPopover();
            return;
        }
        closeOsdEpisodesDrawer();
        closeOsdTracksPopover();
        hideOsdPaused();
        osdState.extrasOpen = true;
        syncOsdExtraButtons();

        var existing = document.getElementById('streamflix-osd-extras');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }
        var wrap = document.createElement('div');
        wrap.id = 'streamflix-osd-extras';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-label', sfT('playback_speed') + ' & ' + sfT('sleep_timer'));

        function renderExtrasBody() {
            var curRate = Number(osdState.playbackRate) || 1;
            var rates = [0.75, 1, 1.25, 1.5, 2];
            var speedPills = rates.map(function (r) {
                var on = Math.abs(curRate - r) < 0.01;
                return '<button type="button" class="bfx-osd-extra-pill' + (on ? ' is-on' : '') + '" data-osd-rate="' + r + '">' + r + '\u00d7</button>';
            }).join('');

            var isEp = Boolean(osdState.info ? (osdState.info.Type === 'Episode' || osdState.info.SeriesId) : isCurrentOsdEpisode());
            var sleepOpts = [
                { key: 'off', label: 'Off' },
                { key: '15', label: '15m' },
                { key: '30', label: '30m' },
                { key: '60', label: '60m' }
            ];
            if (isEp) {
                sleepOpts.push({ key: 'episode_end', label: 'End of Ep' });
            }
            var sleepPills = sleepOpts.map(function (opt) {
                var on = (osdState.sleepMode || 'off') === opt.key;
                return '<button type="button" class="bfx-osd-extra-pill' + (on ? ' is-on' : '') + '" data-osd-sleep="' + opt.key + '">' + escapeHtml(opt.label) + '</button>';
            }).join('');

            var sleepRem = formatSleepRemainingLabel();
            var canPip = Boolean(osdState.video && typeof document !== 'undefined' && document.pictureInPictureEnabled && !isWebGpuCustomPlaybackActive(osdState.video));
            var inPip = Boolean(typeof document !== 'undefined' && document.pictureInPictureElement);

            wrap.innerHTML = ''
                + '<div class="bfx-tracks-scrim" data-extras-dismiss="1"></div>'
                + '<div class="bfx-extras-card">'
                + '  <div class="bfx-extras-group">'
                + '    <div class="bfx-extras-head"><span>' + escapeHtml(sfT('playback_speed')) + '</span></div>'
                + '    <div class="bfx-extras-pills">' + speedPills + '</div>'
                + '  </div>'
                + '  <div class="bfx-extras-group">'
                + '    <div class="bfx-extras-head"><span>' + escapeHtml(sfT('sleep_timer')) + '</span>'
                + (sleepRem ? '<b class="bfx-osd-sleep-rem" id="bfx-osd-sleep-rem">' + escapeHtml(sleepRem) + '</b>' : '')
                + '    </div>'
                + '    <div class="bfx-extras-pills">' + sleepPills + '</div>'
                + '  </div>'
                + (canPip
                    ? ('<div class="bfx-extras-pip-row">'
                        + '<button type="button" class="bfx-extras-pip-btn' + (inPip ? ' is-on' : '') + '" id="bfx-osd-pip-btn">'
                        + '<span>Picture-in-Picture</span><b>' + (inPip ? 'Exit' : 'Pop Out') + '</b>'
                        + '</button>'
                        + '</div>')
                    : '')
                + '</div>';

            wrap.querySelector('[data-extras-dismiss]').addEventListener('click', closeOsdExtrasPopover);
            Array.prototype.forEach.call(wrap.querySelectorAll('[data-osd-rate]'), function (btn) {
                btn.addEventListener('click', function () {
                    setOsdPlaybackRate(parseFloat(btn.getAttribute('data-osd-rate')) || 1);
                    renderExtrasBody();
                });
            });
            Array.prototype.forEach.call(wrap.querySelectorAll('[data-osd-sleep]'), function (btn) {
                btn.addEventListener('click', function () {
                    setOsdSleepTimer(btn.getAttribute('data-osd-sleep') || 'off');
                    renderExtrasBody();
                });
            });
            var pipBtn = wrap.querySelector('#bfx-osd-pip-btn');
            if (pipBtn) {
                pipBtn.addEventListener('click', function () {
                    try {
                        if (document.pictureInPictureElement) {
                            document.exitPictureInPicture().then(renderExtrasBody).catch(function () {});
                        } else if (osdState.video && typeof osdState.video.requestPictureInPicture === 'function') {
                            osdState.video.requestPictureInPicture().then(function () {
                                closeOsdExtrasPopover();
                            }).catch(function () {});
                        }
                    } catch (ePip) {}
                });
            }
        }

        renderExtrasBody();
        document.body.appendChild(wrap);
        if (isTvOrDpadActive()) {
            var firstOpt = wrap.querySelector('.bfx-osd-extra-pill.is-on, .bfx-osd-extra-pill');
            if (firstOpt) {
                try { firstOpt.focus({ preventScroll: true }); } catch (eF) {}
            }
        }
    }

    function closeOsdOverlays() {
        var closed = Boolean(osdState.episodesOpen || osdState.tracksOpen || osdState.extrasOpen);
        closeOsdEpisodesDrawer();
        closeOsdTracksPopover();
        closeOsdExtrasPopover();
        return closed;
    }

    function toggleOsdEpisodesDrawer() {
        if (osdState.episodesOpen && document.getElementById('streamflix-osd-episodes')) {
            closeOsdEpisodesDrawer();
            return;
        }
        closeOsdTracksPopover();
        closeOsdExtrasPopover();
        hideOsdPaused();
        hideOsdUpNextCard();
        osdState.episodesOpen = true;
        syncOsdExtraButtons();

        var it = osdState.info || {};
        var hasSeries = Boolean(it.Type === 'Episode' || it.SeriesId || isCurrentOsdEpisode());
        var chapters = getOsdItemChapters();
        var hasChapters = chapters.length >= 2;
        osdState.drawerMode = hasSeries ? 'episodes' : 'chapters';
        var seriesTitle = it.SeriesName || osdDisplayInfo().title || (hasSeries ? sfT('episodes') : sfT('chapters'));
        var curEpId = it.Id || '';
        var seriesId = it.SeriesId || '';
        var kickerLabel = hasSeries && hasChapters
            ? (sfT('episodes') + ' & ' + sfT('chapters'))
            : (hasSeries ? 'Episodes & Seasons' : sfT('chapters'));

        var existing = document.getElementById('streamflix-osd-episodes');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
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
            + (hasSeries && hasChapters
                ? ('<div class="bfx-osd-drawer-mode-bar" id="streamflix-osd-drawer-mode">'
                    + '<button type="button" class="bfx-osd-mode-pill is-on" data-drawer-mode="episodes">' + escapeHtml(sfT('episodes')) + '</button>'
                    + '<button type="button" class="bfx-osd-mode-pill" data-drawer-mode="chapters">' + escapeHtml(sfT('chapters')) + ' (' + chapters.length + ')</button>'
                    + '</div>')
                : '')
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
        if (modeBar) {
            Array.prototype.forEach.call(modeBar.querySelectorAll('[data-drawer-mode]'), function (mb) {
                mb.addEventListener('click', function () {
                    osdState.drawerMode = mb.getAttribute('data-drawer-mode') || 'episodes';
                    Array.prototype.forEach.call(modeBar.querySelectorAll('[data-drawer-mode]'), function (b) {
                        b.classList.toggle('is-on', b.getAttribute('data-drawer-mode') === osdState.drawerMode);
                    });
                    if (osdState.drawerMode === 'chapters') {
                        safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
                    } else if (loadedEps && typeof loadedEps.__renderEpisodes === 'function') {
                        safeRenderBoundary('osd:episodes-drawer', loadedEps.__renderEpisodes);
                    }
                });
            });
        }

        if (!hasSeries) {
            safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
            return;
        }

        fetchOsdSeriesEpisodes(seriesId).then(function (eps) {
            if (!osdState.episodesOpen || !wrap.parentNode) {
                return;
            }
            if (!eps.length) {
                if (hasChapters) {
                    osdState.drawerMode = 'chapters';
                    safeRenderBoundary('osd:chapters-drawer', renderChaptersView);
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
            } else {
                safeRenderBoundary('osd:episodes-drawer', renderDrawerSeason);
            }
        });
    }

    function isOsdDynamicSubtitleIndex(idx) {
        var info = osdState.info;
        return Boolean(info && info.Id && osdState.dynamicSubKeys[normalizeGuid(info.Id) + ':' + idx]);
    }

    function clearOsdDynamicSubtitleTrack() {
        var dyn = osdState.dynamicSubTrack;
        osdState.dynamicSubTrack = null;
        osdState.dynamicSubSeq++;
        if (dyn) {
            if (dyn.el.parentNode) {
                dyn.el.parentNode.removeChild(dyn.el);
            }
            try { URL.revokeObjectURL(dyn.url); } catch (eRevoke) {}
        }
    }

    // Subtitles downloaded mid-playback are missing from the player's frozen PlaybackInfo streams, so the player
    // would turn them off. Render them as an authenticated WebVTT <track> on the <video> element instead.
    function showOsdDynamicSubtitleTrack(idx) {
        clearOsdDynamicSubtitleTrack();
        var vid = osdState.video;
        var info = osdState.info;
        var stream = getOsdMediaStreams().filter(function (st) { return st && st.Type === 'Subtitle' && st.Index === idx; })[0];
        var src = info && Array.isArray(info.MediaSources) ? info.MediaSources[0] : null;
        var mediaSourceId = (src && src.Id) || (info && info.Id);
        var fetchFn = nativeFetch || window.fetch;
        if (!vid || !info || !info.Id || !stream || typeof fetchFn !== 'function' || typeof Blob !== 'function') {
            return;
        }
        var seq = osdState.dynamicSubSeq;
        // Offset 0: Jellyfin HLS playlists span the full runtime, so cue times match video.currentTime.
        var url = apiBase() + '/Videos/' + encodeURIComponent(info.Id) + '/' + encodeURIComponent(mediaSourceId)
            + '/Subtitles/' + encodeURIComponent(String(idx)) + '/0/Stream.vtt';
        fetchFn(url, { headers: buildJellyfinAuthHeaders({ Accept: 'text/vtt,*/*' }) }).then(function (res) {
            if (!res.ok) {
                throw new Error('HTTP ' + res.status);
            }
            return res.text();
        }).then(function (vtt) {
            if (seq !== osdState.dynamicSubSeq || osdState.video !== vid || osdState.subtitleIndex !== idx) {
                return;
            }
            var blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
            var trackEl = document.createElement('track');
            trackEl.kind = 'subtitles';
            trackEl.label = String(stream.DisplayTitle || stream.Language || 'Subtitles');
            if (/^[a-z]{2,3}$/i.test(String(stream.Language || ''))) {
                trackEl.srclang = stream.Language;
            }
            trackEl.src = blobUrl;
            trackEl.default = true;
            trackEl.addEventListener('load', function () {
                if (seq === osdState.dynamicSubSeq && osdState.subtitleIndex === idx && trackEl.track) {
                    trackEl.track.mode = 'showing';
                }
            });
            vid.appendChild(trackEl);
            osdState.dynamicSubTrack = { el: trackEl, url: blobUrl };
            if (trackEl.track) {
                trackEl.track.mode = 'showing';
            }
        }).catch(function () {
            if (seq === osdState.dynamicSubSeq) {
                showToast('Could not load the downloaded subtitle.', 'error');
            }
        });
    }

    function applyOsdTrackSelection(kind, idx, isAutoApply) {
        var safeIdx = parseInt(idx, 10);
        if (isNaN(safeIdx) || safeIdx < -1 || safeIdx > 999) {
            return;
        }
        // Index sent to the player: dynamically injected subtitles turn the player's own subtitles off.
        var playerIdx = safeIdx;
        if (kind === 'audio') {
            osdState.audioIndex = safeIdx;
        } else {
            osdState.subtitleIndex = safeIdx;
            clearOsdDynamicSubtitleTrack();
            if (safeIdx >= 0 && isOsdDynamicSubtitleIndex(safeIdx)) {
                playerIdx = -1;
                showOsdDynamicSubtitleTrack(safeIdx);
            }
        }
        if (!isAutoApply) {
            recordSeriesTrackPreference(kind, safeIdx);
        }
        var appliedViaPm = false;
        // 1. Direct Jellyfin playbackManager if exposed in global scope
        try {
            var pm = window.StreamFlixPlaybackManager || window.playbackManager;
            if (pm) {
                if (kind === 'audio' && typeof pm.setAudioStreamIndex === 'function') {
                    pm.setAudioStreamIndex(playerIdx);
                    appliedViaPm = true;
                } else if (kind === 'subtitle' && typeof pm.setSubtitleStreamIndex === 'function') {
                    pm.setSubtitleStreamIndex(playerIdx);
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
                        Arguments: { Index: String(playerIdx) }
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

    function toggleOsdTracksPopover() {
        if (osdState.tracksOpen && document.getElementById('streamflix-osd-tracks')) {
            closeOsdTracksPopover();
            return;
        }
        closeOsdEpisodesDrawer();
        closeOsdExtrasPopover();
        hideOsdPaused();

        var streams = getOsdMediaStreams();
        var audios = streams.filter(function (st) { return st && st.Type === 'Audio'; });
        var subs = streams.filter(function (st) { return st && st.Type === 'Subtitle'; });
        var canSearchSubs = Boolean(osdState.info && typeof canManageSubtitlesForItem === 'function' && canManageSubtitlesForItem(osdState.info));

        // Fallback if server hasn't returned MediaStreams for an unusual source: open Jellyfin's native menu cleanly
        if (!audios.length && !subs.length && !canSearchSubs) {
            var page = document.getElementById('videoOsdPage');
            var fallbackBtn = page && (page.querySelector('.btnSubtitles:not(.hide)') || page.querySelector('.btnAudio:not(.hide)'));
            if (fallbackBtn) {
                fallbackBtn.__bfxBypass = true;
                try { fallbackBtn.click(); } finally { fallbackBtn.__bfxBypass = false; }
                return;
            }
        }

        osdState.tracksOpen = true;
        syncOsdExtraButtons();

        var existing = document.getElementById('streamflix-osd-tracks');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }

        var wrap = document.createElement('div');
        wrap.id = 'streamflix-osd-tracks';
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-label', 'Audio and Subtitles');

        function renderPopoverColumns() {
            var curAudio = osdState.audioIndex;
            var curSub = osdState.subtitleIndex != null ? osdState.subtitleIndex : -1;

            var audioListHtml = audios.length
                ? audios.map(function (a, i) {
                    var on = curAudio === a.Index || (curAudio == null && i === 0);
                    var label = a.DisplayTitle || a.Title || a.Language || ('Track ' + (i + 1));
                    return '<button type="button" class="bfx-track-opt' + (on ? ' is-selected' : '') + '" data-audio-idx="' + a.Index + '">'
                        + '<span class="bfx-track-check">' + (on ? icon('check') : '') + '</span>'
                        + '<span class="bfx-track-label">' + escapeHtml(label) + '</span>'
                        + '</button>';
                }).join('')
                : '<div class="bfx-track-empty">Default audio</div>';

            var subOffOn = curSub === -1;
            var subListHtml = '<button type="button" class="bfx-track-opt' + (subOffOn ? ' is-selected' : '') + '" data-sub-idx="-1">'
                + '<span class="bfx-track-check">' + (subOffOn ? icon('check') : '') + '</span>'
                + '<span class="bfx-track-label">Off</span>'
                + '</button>'
                + subs.map(function (sb, i) {
                    var on = curSub === sb.Index;
                    var label = sb.DisplayTitle || sb.Title || sb.Language || ('Subtitles ' + (i + 1));
                    return '<button type="button" class="bfx-track-opt' + (on ? ' is-selected' : '') + '" data-sub-idx="' + sb.Index + '">'
                        + '<span class="bfx-track-check">' + (on ? icon('check') : '') + '</span>'
                        + '<span class="bfx-track-label">' + escapeHtml(label) + '</span>'
                        + '</button>';
                }).join('');

            var hasSeriesCtx = Boolean(osdState.info && osdState.info.SeriesId);
            var seriesStore = hasSeriesCtx ? loadProfileSeriesTrackStore() : null;
            var memOn = Boolean(seriesStore && seriesStore.enabled);
            var sKey = hasSeriesCtx ? normalizeGuid(osdState.info.SeriesId) : '';
            var hasSavedForSeries = Boolean(memOn && sKey && seriesStore.bySeries && seriesStore.bySeries[sKey]);
            var seriesLabel = (osdState.info && osdState.info.SeriesName) ? osdState.info.SeriesName : 'this series';
            var seriesMemoryBarHtml = hasSeriesCtx
                ? ('<div class="bfx-tracks-memory-bar">'
                    + '<button type="button" class="bfx-tracks-mem-toggle' + (memOn ? ' is-on' : '') + '" id="bfx-tracks-mem-toggle">'
                    + '<span class="bfx-tracks-mem-dot"></span>'
                    + '<span>Remember Audio &amp; Subtitles per Series</span>'
                    + '</button>'
                    + (hasSavedForSeries ? '<span class="bfx-tracks-mem-saved" title="Saved for ' + escapeHtml(seriesLabel) + '">Saved</span>' : '')
                    + '</div>')
                : '';

            wrap.innerHTML = ''
                + '<div class="bfx-tracks-scrim" data-tracks-dismiss="1"></div>'
                + '<div class="bfx-tracks-card">'
                + '  <div class="bfx-tracks-cols">'
                + '    <div class="bfx-tracks-col">'
                + '      <div class="bfx-tracks-heading">Audio</div>'
                + '      <div class="bfx-tracks-list">' + audioListHtml + '</div>'
                + '    </div>'
                + '    <div class="bfx-tracks-col">'
                + '      <div class="bfx-tracks-heading-row">'
                + '        <div class="bfx-tracks-heading">Subtitles</div>'
                + (canSearchSubs
                    ? '<button type="button" class="bfx-tracks-sub-search-btn" id="bfx-tracks-sub-search-btn">' + icon('search') + '<span>Search</span></button>'
                    : '')
                + '      </div>'
                + '      <div class="bfx-tracks-list">' + subListHtml + '</div>'
                + '    </div>'
                + '  </div>'
                + seriesMemoryBarHtml
                + '</div>';

            wrap.querySelector('[data-tracks-dismiss]').addEventListener('click', closeOsdTracksPopover);
            var memToggleBtn = wrap.querySelector('#bfx-tracks-mem-toggle');
            if (memToggleBtn) {
                memToggleBtn.addEventListener('click', function () {
                    var curStore = loadProfileSeriesTrackStore();
                    curStore.enabled = !curStore.enabled;
                    saveProfileSeriesTrackStore(curStore);
                    if (curStore.enabled && osdState.info && osdState.info.SeriesId) {
                        if (osdState.audioIndex != null) {
                            recordSeriesTrackPreference('audio', osdState.audioIndex);
                        }
                        if (osdState.subtitleIndex != null) {
                            recordSeriesTrackPreference('subtitle', osdState.subtitleIndex);
                        }
                    }
                    renderPopoverColumns();
                });
            }
            Array.prototype.forEach.call(wrap.querySelectorAll('[data-audio-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-audio-idx'), 10);
                    applyOsdTrackSelection('audio', idx);
                    renderPopoverColumns();
                });
            });
            var subSearchOsdBtn = wrap.querySelector('#bfx-tracks-sub-search-btn');
            if (subSearchOsdBtn && typeof openRemoteSubtitleSearchModal === 'function' && osdState.info) {
                subSearchOsdBtn.addEventListener('click', function () {
                    var targetInfo = osdState.info;
                    var vid = osdState.video;
                    // Never pause/resume locally during Watch Party playback: it would desync the room.
                    var inWatchParty = typeof watchPartyState !== 'undefined' && watchPartyState && watchPartyState.activeGroup;
                    var wasPlaying = Boolean(!inWatchParty && vid && !vid.paused && !vid.ended);
                    closeOsdTracksPopover();
                    if (wasPlaying) {
                        try { vid.pause(); } catch (ePause) {}
                    }
                    var isCurrentItem = function (it) {
                        return Boolean(it && osdState.info && normalizeGuid(osdState.info.Id) === normalizeGuid(it.Id));
                    };
                    openRemoteSubtitleSearchModal(targetInfo, {
                        allowInVideoPlayer: true,
                        onSubtitleDownloaded: function (freshItem, newSub) {
                            if (!isCurrentItem(freshItem)) {
                                return;
                            }
                            var hasNewSub = Boolean(newSub && typeof newSub.Index === 'number');
                            if (hasNewSub && !getOsdMediaStreams().some(function (st) { return st && st.Type === 'Subtitle' && st.Index === newSub.Index; })) {
                                osdState.dynamicSubKeys[normalizeGuid(freshItem.Id) + ':' + newSub.Index] = true;
                            }
                            osdState.info.MediaStreams = freshItem.MediaStreams || osdState.info.MediaStreams;
                            osdState.info.MediaSources = freshItem.MediaSources || osdState.info.MediaSources;
                            if (hasNewSub) {
                                applyOsdTrackSelection('subtitle', newSub.Index);
                            }
                        },
                        onSubtitleDeleted: function (deletedIdx) {
                            if (targetInfo && targetInfo.Id && osdState.dynamicSubKeys) {
                                delete osdState.dynamicSubKeys[normalizeGuid(targetInfo.Id) + ':' + deletedIdx];
                            }
                            if (isCurrentItem(targetInfo) && osdState.subtitleIndex === deletedIdx) {
                                applyOsdTrackSelection('subtitle', -1, true);
                            }
                        },
                        onClose: function () {
                            if (wasPlaying && osdState.video && osdState.video.paused && !osdState.video.ended) {
                                try { osdState.video.play(); } catch (eResume) {}
                            }
                            if (isTvOrDpadActive()) {
                                var restoreBtn = document.querySelector('#bfx-osd-tracks-btn, .bfx-osd-tracks-btn, #bfx-osd-play-btn');
                                if (restoreBtn) {
                                    try { restoreBtn.focus({ preventScroll: true }); } catch (eFoc) {}
                                }
                            }
                        }
                    });
                });
            }
            Array.prototype.forEach.call(wrap.querySelectorAll('[data-sub-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-sub-idx'), 10);
                    applyOsdTrackSelection('subtitle', idx);
                    renderPopoverColumns();
                });
            });
        }

        renderPopoverColumns();
        document.body.appendChild(wrap);
        if (isTvOrDpadActive()) {
            var firstOpt = wrap.querySelector('.bfx-track-opt.is-selected, .bfx-track-opt');
            if (firstOpt) {
                try { firstOpt.focus({ preventScroll: true }); } catch (e) {}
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
        var pMediaSegs = apiFetch('/MediaSegments/' + iid).catch(function () { return null; });
        var pIntroV2 = apiFetch('/Episode/' + iid + '/IntroSkipperSegments').catch(function () { return null; });
        var pIntroV1 = apiFetch('/Episode/' + iid + '/IntroTimestamps').catch(function () { return null; });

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
        if (!v || !Array.isArray(segs) || !segs.length || !isVideoPlayerActive() || osdState.episodesOpen || osdState.tracksOpen) {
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
        if (!v || !nextTarget || !curIt || !isVideoPlayerActive() || osdState.episodesOpen || osdState.tracksOpen) {
            if (osdState.upNextVisible && (osdState.episodesOpen || osdState.tracksOpen || !isVideoPlayerActive() || !nextTarget)) {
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

        var autoplay = !isMovieRec && osdState.sleepMode !== 'episode_end' && !(state.activeProfile && state.activeProfile.autoplayNextEpisode === false);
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
        document.body.classList.remove('streamflix-nf-player', 'streamflix-osd-paused-on', 'bfx-unified-tracks', 'bfx-skip-pill-enabled');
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
        hideOsdSkipPill();
        hideOsdAutoSkipUndoPill();
        hideOsdUpNextCard();
        if (osdState.sleepTickTimer) {
            clearInterval(osdState.sleepTickTimer);
            osdState.sleepTickTimer = null;
        }
        osdState.sleepMode = 'off';
        osdState.sleepEndAtMs = 0;
        osdState.playbackRate = 1;
        if (typeof onWatchPartyOsdTeardown === 'function') {
            onWatchPartyOsdTeardown();
        }
        ['streamflix-osd-flash', 'streamflix-osd-paused', 'streamflix-osd-episodes', 'streamflix-osd-tracks', 'streamflix-osd-extras', 'streamflix-osd-upnext', 'streamflix-osd-skip-pill', 'streamflix-osd-autoskip-undo'].forEach(function (id) {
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
        osdState.dynamicSubKeys = {};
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
        osdState.episodesCache = {};
        osdState.nextEpisode = null;
        osdState.nextMovieRec = null;
        osdState.nextEpisodeForId = '';
        osdState.upNextDismissedForId = '';
        osdState.segments = [];
        osdState.segmentsForId = '';
        osdState.activeSkipKey = '';
        osdState.dismissedSegmentKeys = {};
    }
