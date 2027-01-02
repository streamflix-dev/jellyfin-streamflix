/* StreamFlix Client (11/14) — Media Detail Modal, Seasons & Episode Picker */
    /* ----------------------------------------------------------------------
       7. Rich Netflix Media Detail Modal ('The Devil Wears Prada 2' Style Everywhere)
       ---------------------------------------------------------------------- */
    var openMediaDetailModal = openHeroDetailModal;
    function openHeroDetailModal(item, options) {
        if (!item) {
            return;
        }
        var opts = options || {};
        abortNavigationEpoch('modal');

        // Cleanly close any active detail modal first so Escape/history listeners never leak
        var inheritedPriorFocus = (state.activeDetailModal && state.activeDetailModal.priorFocus) || null;
        if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
            try { state.activeDetailModal.close(true, { replacingModal: true }); } catch (eClosePrev) {}
            state.activeDetailModal = null;
        }
        var existingModals = document.querySelectorAll('.streamflix-detail-modal');
        for (var eIdx = 0; eIdx < existingModals.length; eIdx++) {
            var oldWrap = existingModals[eIdx].closest ? existingModals[eIdx].closest('.streamflix-modal-backdrop') : existingModals[eIdx].parentNode;
            if (oldWrap && oldWrap.parentNode) {
                oldWrap.parentNode.removeChild(oldWrap);
            }
        }

        document.body.classList.add('streamflix-modal-open');
        if (typeof stopHeroVideoPreview === 'function') {
            stopHeroVideoPreview(false);
        }

        var isLiveTvItem = item.Type === 'TvChannel' || item.Type === 'Program';
        var isBookItem = item.Type === 'Book';
        var bookHasWidescreenBackdrop = isBookItem && Boolean(item.BackdropImageTags && item.BackdropImageTags.length > 0);
        var bookCoverUrl = isBookItem ? safeCssUrl(getItemPosterUrl(item, 480)) : '';
        var useBookCoverHero = isBookItem && !bookHasWidescreenBackdrop && Boolean(bookCoverUrl);
        var backdropUrl = (isBookItem && !bookHasWidescreenBackdrop) ? '' : safeCssUrl(getItemBackdropUrl(item, 1600));
        var year = item.ProductionYear ? String(item.ProductionYear) : '';
        var ratingPillHtml = buildMaturityPillHtml(item.OfficialRating);
        var runtime = (isPhotoMediaItem(item) || isBookItem) ? '' : formatRuntimeTicks(item.RunTimeTicks);
        var genres = Array.isArray(item.Genres) && item.Genres.length ? item.Genres.slice(0, 4) : [];
        var community = item.CommunityRating ? Number(item.CommunityRating).toFixed(1) : '';
        var isFav = item.UserData && item.UserData.IsFavorite;
        var isPlayed = item.UserData && item.UserData.Played;
        var canManageMedia = typeof canManageMediaItems === 'function' && canManageMediaItems();
        var showModalDownload = typeof canUserDownloadItem === 'function' && canUserDownloadItem(item);
        var bookPlayedPct = (isBookItem && !isPlayed && item.UserData && item.UserData.PlayedPercentage)
            ? Math.min(100, Math.max(2, Math.round(item.UserData.PlayedPercentage)))
            : 0;
        var hasResume = !isPlayed && Boolean(
            (item.UserData && item.UserData.PlaybackPositionTicks && item.UserData.PlaybackPositionTicks > 0)
            || bookPlayedPct > 0
        );
        var resumePct = isBookItem
            ? (bookPlayedPct > 0 ? bookPlayedPct : (hasResume ? 14 : 0))
            : (hasResume && item.RunTimeTicks
                ? Math.min(100, Math.max(2, Math.round(item.UserData.PlaybackPositionTicks / item.RunTimeTicks * 100)))
                : 0);
        var resumeLeftText = isBookItem
            ? (bookPlayedPct > 0 ? (bookPlayedPct + '% read') : (hasResume ? 'In progress' : ''))
            : (resumePct ? formatTimeLeft(item) : '');
        var brandInitial = getBrandLogoText().charAt(0) || 'S';
        var modalTopRank = getTop10Rank(item && item.Id);
        var modalLogoUrl = getItemLogoUrl(item, 720);

        var canSearchSubtitles = typeof canManageSubtitlesForItem === 'function' && canManageSubtitlesForItem(item, function () {
            if (!modalClosed && modalBackdrop.parentNode) {
                var subMoreBtn = qModal('#streamflix-modal-subtitles-btn');
                if (subMoreBtn && typeof canManageSubtitlesForItem === 'function' && canManageSubtitlesForItem(resolvedItem || item)) {
                    subMoreBtn.style.display = '';
                    syncMoreWrapVisibility();
                }
                if (resolvedItem) {
                    renderEnrichedDetails(resolvedItem);
                }
            }
        });
        var canManageDvr = canManageLiveTvDvr();
        var recordableProgram = !canManageDvr
            ? null
            : (item.Type === 'Program'
                ? item
                : ((item.Type === 'TvChannel' && item.CurrentProgram && item.CurrentProgram.Id) ? item.CurrentProgram : null));
        var resolveProgramTimerId = function (prog) {
            if (!prog || !prog.Id) {
                return '';
            }
            if (prog.TimerId) {
                return String(prog.TimerId);
            }
            if (state.liveTvEpg && state.liveTvEpg.timersByProgramId) {
                var hit = state.liveTvEpg.timersByProgramId[normalizeGuid(prog.Id)];
                if (hit) {
                    return String(hit);
                }
            }
            return '';
        };
        var initialTimerId = resolveProgramTimerId(recordableProgram);
        var isChannelOnlyArt = item.Type === 'TvChannel'
            && !(item.BackdropImageTags && item.BackdropImageTags.length > 0)
            && !(item.CurrentProgram && ((item.CurrentProgram.BackdropImageTags && item.CurrentProgram.BackdropImageTags.length > 0) || (item.CurrentProgram.ImageTags && (item.CurrentProgram.ImageTags.Thumb || item.CurrentProgram.ImageTags.Primary))));
        if (isChannelOnlyArt) {
            backdropUrl = '';
            if (!modalLogoUrl && item.ImageTags && item.ImageTags.Primary) {
                modalLogoUrl = apiBase() + '/Items/' + encodeURIComponent(item.Id) + '/Images/Primary?maxWidth=480&quality=90';
            }
        }
        var chNumLabel = (item.Number || item.ChannelNumber) ? ('CH ' + String(item.Number || item.ChannelNumber)) : '';
        var typeBadgeMap = {
            Recording: 'RECORDING',
            Series: 'SERIES',
            BoxSet: 'COLLECTION',
            Episode: 'EPISODE',
            MusicVideo: 'MUSIC VIDEO',
            MusicAlbum: 'ALBUM',
            AudioBook: 'AUDIOBOOK',
            Audio: 'AUDIO',
            Book: 'BOOK',
            Photo: 'PHOTOS',
            PhotoAlbum: 'PHOTOS'
        };
        var typeBadge = item.Type === 'TvChannel'
            ? (chNumLabel ? ('LIVE TV · ' + chNumLabel) : 'LIVE TV')
            : (item.Type === 'Program'
                ? (item.ChannelName ? ('ON TV · ' + item.ChannelName.toUpperCase()) : 'ON TV')
                : (typeBadgeMap[item.Type] || 'FILM'));
        var displayTitle = (item.Type === 'Episode' && item.SeriesName) ? item.SeriesName : (item.Name || 'Untitled');
        var formatShortProgTime = function (p) {
            if (!p || !p.StartDate) {
                return '';
            }
            try {
                var s = new Date(p.StartDate);
                var e = p.EndDate ? new Date(p.EndDate) : null;
                if (isNaN(s.getTime())) {
                    return '';
                }
                var fmt = function (dt) { return dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
                return e && !isNaN(e.getTime()) ? (fmt(s) + ' – ' + fmt(e)) : fmt(s);
            } catch (eTime) {
                return '';
            }
        };
        var episodeSubline = item.Type === 'Episode'
            ? ('Season ' + (item.ParentIndexNumber || 1) + ' • Episode ' + (item.IndexNumber || 1) + ' — ' + (item.Name || ''))
            : (item.Type === 'TvChannel' && item.CurrentProgram && item.CurrentProgram.Name
                ? ('On Now: ' + item.CurrentProgram.Name + (formatShortProgTime(item.CurrentProgram) ? (' (' + formatShortProgTime(item.CurrentProgram) + ')') : ''))
                : (item.Type === 'Program'
                    ? ([item.EpisodeTitle || '', formatShortProgTime(item)].filter(Boolean).join(' • '))
                    : ''));
        var effectiveOverview = item.Overview
            || (item.Type === 'TvChannel' && item.CurrentProgram && item.CurrentProgram.Overview ? item.CurrentProgram.Overview : '')
            || (isLiveTvItem ? 'Live broadcast stream.' : 'No description available.');

        var playBtnInitialLabel = isBookItem
            ? iconLabel('book', hasResume ? 'Continue Reading' : 'Read')
            : iconLabel('play', isLiveTvItem ? 'Watch Live' : (item.Type === 'BoxSet' ? 'Play Collection' : (hasResume ? 'Resume' : 'Play')));
        var buildInlineGenreLinksHtml = function (gList) {
            if (!Array.isArray(gList) || !gList.length) {
                return '';
            }
            return '<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">Genres:</span> '
                + gList.slice(0, 4).map(function (g) {
                    return '<button type="button" class="bfx-inline-credit-link" data-filter-genre="' + escapeHtml(g) + '">' + escapeHtml(g) + '</button>';
                }).join('<span class="bfx-credit-sep">, </span>')
                + '</div>';
        };
        var initialGenreSideHtml = buildInlineGenreLinksHtml(genres);

        var extractCleanTagline = function (src) {
            if (!src || !Array.isArray(src.Taglines) || !src.Taglines.length) {
                return '';
            }
            var rawTag = String(src.Taglines[0] || '').trim();
            if (!rawTag || rawTag.length > 180) {
                return '';
            }
            if (rawTag.toLowerCase() === displayTitle.toLowerCase()) {
                return '';
            }
            if (src.Overview && rawTag.toLowerCase() === String(src.Overview).trim().toLowerCase()) {
                return '';
            }
            return rawTag;
        };
        var initialTagline = extractCleanTagline(item);

        // Also update underlying #itemBackdrop so it is never black, unless an active #itemDetailPage owns it for a different item
        var underlyingBackdrop = document.getElementById('itemBackdrop');
        var backdropOwnerId = underlyingBackdrop && document.querySelector('#itemDetailPage:not(.hide)') ? underlyingBackdrop.getAttribute('data-streamflix-item-id') : '';
        if (underlyingBackdrop && backdropUrl && (!isBookItem || bookHasWidescreenBackdrop) && (!backdropOwnerId || backdropOwnerId === item.Id)) {
            underlyingBackdrop.style.backgroundImage = 'url("' + backdropUrl + '")';
            underlyingBackdrop.classList.remove('noBackdrop');
        }

        var hasWatchTogetherOpt = !isLiveTvItem && !isBookItem && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled();
        var wpLiveNow = Boolean(hasWatchTogetherOpt && typeof watchPartyState !== 'undefined' && watchPartyState.activeGroup);
        var hasRemoteCastOpt = !isBookItem && item.Type !== 'Program'
            && typeof canUseRemoteCastControl === 'function' && canUseRemoteCastControl();
        var canAddToPlaylist = !isLiveTvItem && !isBookItem && item.Type !== 'BoxSet'
            && typeof canManagePlaylists === 'function' && canManagePlaylists();
        var canRecommendItem = !isLiveTvItem && item.Type !== 'BoxSet' && canRecommendToProfiles();
        var hasInitialMoreActions = Boolean(hasWatchTogetherOpt || hasRemoteCastOpt || canAddToPlaylist || canRecommendItem || canSearchSubtitles || showModalDownload || (!isLiveTvItem && canManageMedia));

        var modalBackdrop = document.createElement('div');
        modalBackdrop.className = 'streamflix-modal-backdrop';
        modalBackdrop.innerHTML = ''
            + '<div class="streamflix-detail-modal' + (useBookCoverHero ? ' is-book-detail-modal' : '') + '">'
            + '  <div class="streamflix-detail-scroll">'
            + '    <div class="streamflix-detail-hero' + (useBookCoverHero ? ' is-book-detail' : '') + '" id="streamflix-modal-hero-banner"' + (backdropUrl ? ' style="background-image:url(\'' + escapeHtml(backdropUrl) + '\');"' : '') + '>'
            + (useBookCoverHero ? '      <div class="bfx-detail-book-bg" style="background-image:url(\'' + escapeHtml(bookCoverUrl) + '\');" aria-hidden="true"></div>' : '')
            + '      <button type="button" class="streamflix-detail-close" id="streamflix-detail-close-btn" aria-label="Close">' + icon('close') + '</button>'
            + (useBookCoverHero ? '      <div class="bfx-detail-book-cover-wrap"><img class="bfx-detail-book-cover" src="' + escapeHtml(bookCoverUrl) + '" alt="" data-bfx-img="fade" /></div>' : '')
            + '      <div class="bfx-detail-hero-inner">'
            + '        <div class="streamflix-hero-brand-row">'
            + '          <span class="streamflix-n-badge">' + escapeHtml(brandInitial) + '</span>'
            + '          <span class="streamflix-hero-series-tag">' + escapeHtml(typeBadge) + '</span>'
            + (modalTopRank ? '<span class="streamflix-hero-top10-pill"><b>TOP 10</b><span>#' + modalTopRank + ' Today</span></span>' : '')
            + '        </div>'
            + '        <div id="streamflix-modal-title-wrap" class="streamflix-detail-title-wrap' + (modalLogoUrl ? ' has-logo' : '') + '" style="margin:0 0 ' + (episodeSubline ? '6px' : '14px') + ' 0;">'
            + (modalLogoUrl
                ? '          <img class="streamflix-detail-logo" src="' + escapeHtml(modalLogoUrl) + '" alt="" data-bfx-logo-fallback="detail" />'
                : '')
            + '          <h2 class="streamflix-detail-title-text">' + escapeHtml(displayTitle) + '</h2>'
            + '        </div>'
            + (episodeSubline ? '<div id="streamflix-modal-episode-subline" class="bfx-detail-ep-subline">' + escapeHtml(episodeSubline) + '</div>' : '')
            + (resumePct
                ? '<div class="streamflix-detail-resume" id="streamflix-modal-resume-row"><div class="streamflix-hero-progress-bar"><span style="width:' + resumePct + '%;"></span></div>' + (resumeLeftText ? '<span>' + escapeHtml(resumeLeftText) + '</span>' : '') + '</div>'
                : '')
            + '        <div class="streamflix-hero-actions">'
            + '          <button type="button" class="streamflix-hero-play" id="streamflix-modal-play-btn">' + playBtnInitialLabel + '</button>'
            + (!isLiveTvItem && !isBookItem && item.Type !== 'BoxSet'
                ? '          <button type="button" class="streamflix-hero-secondary bfx-modal-trailer-btn" id="streamflix-modal-trailer-btn" style="display:none;">' + iconLabel('film', sfT('trailer')) + '</button>'
                : '')
            + (isLiveTvItem
                ? '          <button type="button" class="streamflix-hero-secondary" id="streamflix-modal-tvguide-btn">' + iconLabel('calendar', 'TV Guide') + '</button>'
                : '')
            + (recordableProgram
                ? '          <button type="button" class="streamflix-hero-secondary bfx-dvr-record-btn' + (initialTimerId ? ' is-recording' : '') + '" id="streamflix-modal-record-btn">' + iconLabel('recordDot', initialTimerId ? 'Scheduled' : 'Record') + '</button>'
                    + (recordableProgram.IsSeries || recordableProgram.SeriesId || recordableProgram.EpisodeTitle
                        ? (recordableProgram.SeriesTimerId
                            ? '          <button type="button" class="streamflix-hero-secondary bfx-dvr-record-btn is-recording" id="streamflix-modal-record-series-btn" disabled>' + iconLabel('check', 'Series Scheduled') + '</button>'
                            : '          <button type="button" class="streamflix-hero-secondary bfx-dvr-record-btn" id="streamflix-modal-record-series-btn">' + iconLabel('repeat', 'Record Series') + '</button>')
                        : '')
                : '')
            + (opts.fromSurprise
                ? '          <button type="button" class="streamflix-hero-secondary streamflix-modal-reshuffle" id="streamflix-modal-reshuffle-btn">' + iconLabel('shuffle', 'Shuffle Again') + '</button>'
                : '')
            + (item.Type !== 'Program'
                ? '          <button type="button" class="streamflix-hero-icon-btn' + (isFav ? ' active' : '') + '" id="streamflix-modal-fav-btn" data-bfx-tip="' + (isFav ? 'Remove from My List' : 'Add to My List') + '" aria-label="My List">' + icon(isFav ? 'check' : 'plus') + '</button>'
                : '')
            + (!isLiveTvItem
                ? '          <button type="button" class="streamflix-hero-icon-btn' + (isPlayed ? ' active' : '') + '" id="streamflix-modal-watched-btn" data-bfx-tip="' + (isBookItem ? (isPlayed ? 'Mark unread' : 'Mark as read') : (isPlayed ? 'Mark unwatched' : 'Mark watched')) + '" aria-label="' + (isBookItem ? (isPlayed ? 'Mark unread' : 'Mark as read') : (isPlayed ? 'Mark unwatched' : 'Mark watched')) + '">' + icon('eye') + '</button>'
                : '')
            + '          <div class="bfx-modal-more-wrap" id="streamflix-modal-more-wrap"' + (hasInitialMoreActions ? '' : ' style="display:none;"') + '>'
            + '            <button type="button" class="streamflix-hero-icon-btn' + (wpLiveNow ? ' active is-live' : '') + '" id="streamflix-modal-more-btn" data-bfx-tip="More options" aria-label="More options" aria-haspopup="menu">' + icon('moreHorizontal') + '</button>'
            + '            <div class="bfx-modal-more-menu" id="streamflix-modal-more-menu" role="menu" hidden>'
            + (hasWatchTogetherOpt
                ? '              <button type="button" class="bfx-more-menu-item' + (wpLiveNow ? ' is-live' : '') + '" id="streamflix-modal-watchparty-btn" role="menuitem">' + icon('party') + '<span>' + (wpLiveNow ? 'Watch Together (Live)' : 'Watch Together') + '</span></button>'
                : '')
            + (hasRemoteCastOpt
                ? '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-cast-btn" role="menuitem">' + icon('cast') + '<span>Play on Device</span></button>'
                : '')
            + (canAddToPlaylist
                ? '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-playlist-btn" role="menuitem">' + icon('listMusic') + '<span>Add to Playlist</span></button>'
                : '')
            + (canRecommendItem
                ? '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-recommend-btn" role="menuitem">' + icon('send') + '<span>Recommend to Profile</span></button>'
                : '')
            + '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-subtitles-btn" role="menuitem"' + (canSearchSubtitles ? '' : ' style="display:none;"') + '>' + icon('subtitles') + '<span>Search Subtitles</span></button>'
            + '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-download-btn" role="menuitem"' + (showModalDownload ? '' : ' style="display:none;"') + '>' + icon('download') + '<span>Download</span></button>'
            + (!isLiveTvItem && canManageMedia
                ? '              <button type="button" class="bfx-more-menu-item" id="streamflix-modal-manage-btn" role="menuitem">' + icon('edit') + '<span>Edit &amp; Manage Media</span></button>'
                : '')
            + '              <div id="streamflix-modal-ext-links" class="bfx-more-ext-group"></div>'
            + '            </div>'
            + '          </div>'
            + '        </div>'
            + '      </div>'
            + '    </div>'
            + '    <div class="streamflix-detail-body">'
            + '      <div class="bfx-detail-editorial-grid">'
            + '        <div class="bfx-detail-main-col">'
            + '          <div class="streamflix-hero-meta-row bfx-detail-meta-row" id="streamflix-modal-meta-row">'
            + (community ? '<span class="streamflix-hero-rating">' + icon('star') + escapeHtml(community) + '</span>' : '')
            + (year ? '<span>' + escapeHtml(year) + '</span>' : '')
            + ratingPillHtml
            + (runtime ? '<span id="streamflix-modal-runtime">' + escapeHtml(runtime.trim()) + '</span>' : '<span id="streamflix-modal-runtime" style="display:none;"></span>')
            + '<span id="streamflix-modal-quality-badges" class="bfx-quality-badges-wrap"></span>'
            + '          </div>'
            + '          <div id="streamflix-modal-tagline" class="streamflix-detail-tagline"' + (initialTagline ? '' : ' style="display:none;"') + '>' + escapeHtml(initialTagline) + '</div>'
            + '          <p id="streamflix-modal-overview" class="streamflix-detail-overview">'
            + escapeHtml(effectiveOverview)
            + '          </p>'
            + '          <div id="streamflix-modal-tracks-container"></div>'
            + '        </div>'
            + '        <aside id="streamflix-modal-credits-container" class="bfx-detail-side-col">'
            + initialGenreSideHtml
            + '        </aside>'
            + '      </div>'
            + '      <div id="streamflix-detail-episodes-section"></div>'
            + '      <div id="streamflix-detail-similar-section" style="margin-top:28px;"></div>'
            + '      <div id="streamflix-detail-seerr-similar-section"></div>'
            + '    </div>'
            + '  </div>'
            + '</div>';

        document.body.appendChild(modalBackdrop);
        hydrateCompleteImages(modalBackdrop);

        var detailDialogEl = modalBackdrop.querySelector('.streamflix-detail-modal');
        if (detailDialogEl) {
            detailDialogEl.setAttribute('role', 'dialog');
            detailDialogEl.setAttribute('aria-modal', 'true');
            detailDialogEl.setAttribute('aria-label', String(item.Name || 'Details'));
            detailDialogEl.setAttribute('tabindex', '-1');
        }

        var resolvedItem = item;
        var firstPlayableTarget = null;
        var activeTrackTargetItem = null;
        var selectedMediaSourceId = null;
        var selectedAudioStreamIndex = null;
        var selectedSubtitleStreamIndex = null;
        var targetDetailsCache = {};
        var targetDetailsFetchSeq = 0;

        function getValidatedSelectedMediaSourceId(target) {
            if (!selectedMediaSourceId || !target || !target.Id || !activeTrackTargetItem || !activeTrackTargetItem.Id) {
                return null;
            }
            if (normalizeGuid(target.Id) !== normalizeGuid(activeTrackTargetItem.Id)) {
                return null;
            }
            var srcs = typeof getItemPlayableMediaSources === 'function' ? getItemPlayableMediaSources(activeTrackTargetItem) : [];
            if (srcs.length < 2) {
                return null;
            }
            var wantNorm = normalizeGuid(selectedMediaSourceId);
            for (var si = 0; si < srcs.length; si++) {
                if (srcs[si] && srcs[si].Id && normalizeGuid(srcs[si].Id) === wantNorm) {
                    return String(srcs[si].Id);
                }
            }
            return null;
        }

        function buildLaunchTrackSelection(target) {
            var matchedTarget = Boolean(
                target && target.Id && activeTrackTargetItem && activeTrackTargetItem.Id
                && normalizeGuid(target.Id) === normalizeGuid(activeTrackTargetItem.Id)
            );
            var validMsId = matchedTarget ? getValidatedSelectedMediaSourceId(target) : null;
            return {
                audioIndex: matchedTarget ? selectedAudioStreamIndex : null,
                subtitleIndex: matchedTarget ? selectedSubtitleStreamIndex : null,
                mediaSourceId: validMsId
            };
        }
        var detailPriorFocus = (inheritedPriorFocus && document.contains(inheritedPriorFocus))
            ? inheritedPriorFocus
            : document.activeElement;
        if (!isTvOrDpadActive() && detailDialogEl) {
            try { detailDialogEl.focus({ preventScroll: true }); } catch (eFocus) {}
        }
        var modalClosed = false;

        function qModal(sel) {
            return modalBackdrop.querySelector(sel);
        }

        function cloneHistoryStateWith(rawState, setModalFlag) {
            var next = {};
            if (rawState && typeof rawState === 'object') {
                var keys = Object.keys(rawState);
                for (var ki = 0; ki < keys.length; ki++) {
                    var k = keys[ki];
                    if (k !== 'streamflixModal') {
                        next[k] = rawState[k];
                    }
                }
            }
            if (setModalFlag) {
                next.streamflixModal = true;
            }
            return next;
        }

        function isInsideDetailFocusScope(el) {
            if (!el) {
                return false;
            }
            if (detailDialogEl && (el === detailDialogEl || detailDialogEl.contains(el))) {
                return true;
            }
            var openMenu = qModal('#streamflix-modal-more-menu');
            return Boolean(openMenu && !openMenu.hidden && openMenu.contains(el));
        }

        function getDetailDialogFocusables() {
            if (!detailDialogEl) {
                return [];
            }
            return Array.prototype.filter.call(
                modalBackdrop.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
                function (el) {
                    if (!el || !el.getClientRects || el.getClientRects().length === 0) {
                        return false;
                    }
                    if (el.closest && el.closest('[hidden]')) {
                        return false;
                    }
                    try {
                        var cs = window.getComputedStyle(el);
                        if (cs && (cs.visibility === 'hidden' || cs.display === 'none')) {
                            return false;
                        }
                    } catch (eCs) {}
                    return true;
                }
            );
        }

        function onModalKeydown(ev) {
            if (isRemoteBackEvent(ev) && isTopModalBackdrop(modalBackdrop)) {
                ev.preventDefault();
                ev.stopImmediatePropagation();
                var openMenu = qModal('#streamflix-modal-more-menu');
                if (openMenu && !openMenu.hidden) {
                    closeMoreMenu();
                    return;
                }
                closeModal(false);
                return;
            }
            if (ev.key === 'Tab' && detailDialogEl && isTopModalBackdrop(modalBackdrop)) {
                var focusables = getDetailDialogFocusables();
                if (!focusables.length) {
                    ev.preventDefault();
                    try { detailDialogEl.focus({ preventScroll: true }); } catch (eTrap) {}
                    return;
                }
                var first = focusables[0];
                var last = focusables[focusables.length - 1];
                var activeEl = document.activeElement;
                if (!activeEl || !isInsideDetailFocusScope(activeEl)) {
                    ev.preventDefault();
                    try { (ev.shiftKey ? last : first).focus(); } catch (eTrapIn) {}
                } else if (ev.shiftKey && (activeEl === first || activeEl === detailDialogEl)) {
                    ev.preventDefault();
                    try { last.focus(); } catch (eTrapPrev) {}
                } else if (!ev.shiftKey && activeEl === last) {
                    ev.preventDefault();
                    try { first.focus(); } catch (eTrapNext) {}
                }
            }
        }
        document.addEventListener('keydown', onModalKeydown);

        function onDetailFocusIn(ev) {
            if (modalClosed || !detailDialogEl || !isTopModalBackdrop(modalBackdrop)) {
                return;
            }
            if (ev.target && !isInsideDetailFocusScope(ev.target)) {
                var fList = getDetailDialogFocusables();
                try { (fList[0] || detailDialogEl).focus({ preventScroll: true }); } catch (eFi) {}
            }
        }
        document.addEventListener('focusin', onDetailFocusIn);

        // Give non-route-backed pop-ups their own history entry so browser/phone Back closes one layer at a time
        var ownsHistoryEntry = false;
        function onPopState() {
            if (!isTopModalBackdrop(modalBackdrop)) {
                var stacked = document.querySelectorAll('.streamflix-modal-backdrop:not(.streamflix-modal-leave)');
                var topBackdrop = stacked.length ? stacked[stacked.length - 1] : null;
                if (topBackdrop && topBackdrop !== modalBackdrop && typeof topBackdrop.__bfxClose === 'function') {
                    try { topBackdrop.__bfxClose(); } catch (eTopClose) {}
                }
                try {
                    window.history.pushState(cloneHistoryStateWith(window.history.state, true), '', window.location.href);
                    ownsHistoryEntry = true;
                } catch (eRePush) {
                    ownsHistoryEntry = false;
                }
                return;
            }
            ownsHistoryEntry = false;
            closeModal(true, { restoreFocus: true });
        }
        if (!opts.isRouteBacked && (window.location.hash || '').indexOf('details') === -1) {
            try {
                var histState = window.history.state;
                if (!histState || !histState.streamflixModal) {
                    window.history.pushState(cloneHistoryStateWith(histState, true), '', window.location.href);
                }
                ownsHistoryEntry = true;
                window.addEventListener('popstate', onPopState);
            } catch (eHist) {}
        }

        if (isTvOrDpadActive()) {
            setTimeout(function () {
                var playFocus = qModal('#streamflix-modal-play-btn');
                if (playFocus) {
                    try { playFocus.focus({ preventScroll: true }); } catch (e) {}
                }
            }, 30);
        }

        function closeModal(keepRoute, closeOpts) {
            if (modalClosed) {
                return;
            }
            modalClosed = true;
            var replacingModal = Boolean(closeOpts && closeOpts.replacingModal);
            var shouldRestoreFocus = !replacingModal && (!keepRoute || Boolean(closeOpts && closeOpts.restoreFocus));
            if (typeof stopModalTrailer === 'function') {
                stopModalTrailer();
            }
            document.removeEventListener('keydown', onModalKeydown);
            document.removeEventListener('focusin', onDetailFocusIn);
            window.removeEventListener('popstate', onPopState);
            if (typeof onMoreMenuViewportChange === 'function') {
                window.removeEventListener('resize', onMoreMenuViewportChange);
            }
            if (state.activeDetailModal && state.activeDetailModal.el === modalBackdrop) {
                state.activeDetailModal = null;
            }
            if (modalBackdrop.parentNode) {
                modalBackdrop.parentNode.removeChild(modalBackdrop);
            }
            if (!document.querySelector('.streamflix-detail-modal')) {
                document.body.classList.remove('streamflix-modal-open');
            }
            if (!keepRoute && (opts.isRouteBacked || (window.location.hash || '').indexOf('details') !== -1)) {
                state.routeModalItemId = null;
                if (window.history.length > 1) {
                    window.history.back();
                } else {
                    window.location.hash = '#/home';
                }
            } else if (!keepRoute && ownsHistoryEntry) {
                ownsHistoryEntry = false;
                try { window.history.back(); } catch (eBack) {}
            } else if (keepRoute && ownsHistoryEntry && !replacingModal) {
                ownsHistoryEntry = false;
                try {
                    if (window.history.state && window.history.state.streamflixModal) {
                        window.history.replaceState(cloneHistoryStateWith(window.history.state, false), '', window.location.href);
                    }
                } catch (eRep) {}
            }
            if (shouldRestoreFocus && detailPriorFocus && detailPriorFocus.focus && document.contains(detailPriorFocus)) {
                setTimeout(function () {
                    if (!document.querySelector('.streamflix-modal-backdrop:not(.streamflix-modal-leave)') && !isVideoPlayerActive()) {
                        try { detailPriorFocus.focus({ preventScroll: true }); } catch (e) {}
                    }
                }, 20);
            }
        }

        state.activeDetailModal = { el: modalBackdrop, close: closeModal, priorFocus: detailPriorFocus };

        var closeBtnEl = qModal('#streamflix-detail-close-btn');
        if (closeBtnEl) {
            closeBtnEl.addEventListener('click', function () {
                closeModal(false);
            });
        }
        modalBackdrop.addEventListener('click', function (ev) {
            if (ev.target === modalBackdrop) {
                closeModal(false);
            }
        });

        var toggleProgramDvrTimer = function (progTarget, btnEl, compactMode) {
            if (!progTarget || !progTarget.Id || !btnEl || btnEl.disabled) {
                return;
            }
            var curTimerId = resolveProgramTimerId(progTarget);
            btnEl.disabled = true;
            var syncBtnState = function (hasTimer) {
                btnEl.disabled = false;
                btnEl.classList.toggle('is-recording', Boolean(hasTimer));
                if (compactMode) {
                    btnEl.innerHTML = icon('recordDot') + '<span>' + (hasTimer ? 'REC' : 'Record') + '</span>';
                    btnEl.title = hasTimer ? 'Cancel scheduled recording' : 'Record this program';
                } else {
                    btnEl.innerHTML = iconLabel('recordDot', hasTimer ? 'Scheduled' : 'Record');
                    btnEl.title = hasTimer ? 'Cancel scheduled DVR recording' : 'Record this broadcast';
                }
            };
            if (curTimerId) {
                apiFetch('/LiveTv/Timers/' + encodeURIComponent(curTimerId), { method: 'DELETE' })
                    .then(function () {
                        progTarget.TimerId = '';
                        if (state.liveTvEpg && state.liveTvEpg.timersByProgramId) {
                            delete state.liveTvEpg.timersByProgramId[normalizeGuid(progTarget.Id)];
                        }
                        if (state.liveTvData) { state.liveTvData.ts = 0; }
                        syncBtnState(false);
                        showToast('Cancelled recording for “' + (progTarget.Name || 'Program') + '”.', 'info');
                    })
                    .catch(function (err) {
                        btnEl.disabled = false;
                        showToast((err && err.status === 403) ? 'DVR recording management requires Live TV Management permission in Jellyfin.' : 'Could not cancel recording timer.', 'error');
                    });
                return;
            }

            apiFetch('/LiveTv/Timers/Defaults?programId=' + encodeURIComponent(progTarget.Id))
                .then(function (defaults) {
                    var payload = {};
                    if (defaults && typeof defaults === 'object') {
                        Object.keys(defaults).forEach(function (k) { payload[k] = defaults[k]; });
                    }
                    payload.ProgramId = progTarget.Id;
                    return apiFetch('/LiveTv/Timers', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                })
                .then(function () {
                    return apiFetch('/LiveTv/Timers').catch(function () { return { Items: [] }; });
                })
                .then(function (tRes) {
                    var createdId = 'scheduled';
                    var items = (tRes && Array.isArray(tRes.Items)) ? tRes.Items : [];
                    var normPid = normalizeGuid(progTarget.Id);
                    for (var ti = 0; ti < items.length; ti++) {
                        if (items[ti] && items[ti].Id && normalizeGuid(items[ti].ProgramId) === normPid && String(items[ti].Status || '').toLowerCase() !== 'cancelled') {
                            createdId = String(items[ti].Id);
                            break;
                        }
                    }
                    progTarget.TimerId = createdId;
                    if (state.liveTvEpg && state.liveTvEpg.timersByProgramId) {
                        state.liveTvEpg.timersByProgramId[normPid] = createdId;
                    }
                    if (state.liveTvData) { state.liveTvData.ts = 0; }
                    syncBtnState(true);
                    showToast('Recording scheduled for “' + (progTarget.Name || 'Program') + '”.', 'success');
                })
                .catch(function (err) {
                    btnEl.disabled = false;
                    showToast(getDvrErrorMessage(err, 'Could not schedule DVR recording.'), 'error');
                });
        };

        var tvGuideBtn = qModal('#streamflix-modal-tvguide-btn');
        if (tvGuideBtn) {
            tvGuideBtn.addEventListener('click', function () {
                closeModal(true);
                if (state.cinemaHubEnabled !== false && isOnHomeRoute() && typeof renderCinemaHubContents === 'function') {
                    state.activeCategory = 'livetv';
                    if (!state.liveTvUi) { state.liveTvUi = { tab: 'guide', filter: '', epgOffsetMins: 0 }; }
                    state.liveTvUi.tab = 'guide';
                    renderCinemaHubContents();
                    return;
                }
                var sid = resolveKnownServerId();
                window.location.hash = '#/livetv?tab=1' + (sid ? ('&serverId=' + encodeURIComponent(sid)) : '');
            });
        }

        var recordModalBtn = qModal('#streamflix-modal-record-btn');
        if (recordModalBtn && recordableProgram) {
            recordModalBtn.addEventListener('click', function () {
                toggleProgramDvrTimer(recordableProgram, recordModalBtn, false);
            });
        }

        var recordSeriesModalBtn = qModal('#streamflix-modal-record-series-btn');
        if (recordSeriesModalBtn && recordableProgram && recordableProgram.Id) {
            recordSeriesModalBtn.addEventListener('click', function () {
                if (recordSeriesModalBtn.disabled) { return; }
                recordSeriesModalBtn.disabled = true;
                apiFetch('/LiveTv/SeriesTimers/Defaults?programId=' + encodeURIComponent(recordableProgram.Id))
                    .then(function (defaults) {
                        var payload = {};
                        if (defaults && typeof defaults === 'object') {
                            Object.keys(defaults).forEach(function (k) { payload[k] = defaults[k]; });
                        }
                        payload.ProgramId = recordableProgram.Id;
                        return apiFetch('/LiveTv/SeriesTimers', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(payload)
                        });
                    })
                    .then(function () {
                        recordSeriesModalBtn.classList.add('is-recording');
                        recordSeriesModalBtn.innerHTML = iconLabel('check', 'Series Scheduled');
                        ensureLiveTvSeriesTimersLoaded(true);
                        showToast('Series recording rule created for “' + (recordableProgram.Name || 'Series') + '”.', 'success');
                    })
                    .catch(function (err) {
                        recordSeriesModalBtn.disabled = false;
                        showToast(getDvrErrorMessage(err, 'Could not schedule series recording.'), 'error');
                    });
            });
        }

        var mainPlayBtn = qModal('#streamflix-modal-play-btn');
        if (mainPlayBtn) {
            mainPlayBtn.addEventListener('click', function () {
                var playTarget = firstPlayableTarget || resolvedItem || item;
                var launchSel = buildLaunchTrackSelection(playTarget);
                closeModal(true);
                playItemImmediately(
                    playTarget,
                    launchSel.audioIndex,
                    launchSel.subtitleIndex,
                    null,
                    launchSel.mediaSourceId ? { mediaSourceId: launchSel.mediaSourceId } : null
                );
            });
        }

        var modalTrailerDesc = null;
        var modalTrailerMsgHandler = null;
        function stopModalTrailer() {
            if (modalTrailerMsgHandler) {
                window.removeEventListener('message', modalTrailerMsgHandler);
                modalTrailerMsgHandler = null;
            }
            var heroBannerEl = qModal('#streamflix-modal-hero-banner');
            if (!heroBannerEl) {
                return;
            }
            heroBannerEl.classList.remove('is-trailer-open');
            var existingStage = heroBannerEl.querySelector('.bfx-modal-trailer-stage');
            if (existingStage) {
                var ifr = existingStage.querySelector('iframe');
                if (ifr) {
                    try { ifr.src = 'about:blank'; } catch (eIfr) {}
                }
                var vid = existingStage.querySelector('video');
                if (vid) {
                    try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch (eVid) {}
                }
                if (existingStage.parentNode) {
                    existingStage.parentNode.removeChild(existingStage);
                }
            }
        }

        var modalTrailerBtn = qModal('#streamflix-modal-trailer-btn');
        if (modalTrailerBtn && typeof resolveItemTrailerDescriptor === 'function') {
            resolveItemTrailerDescriptor(item).then(function (desc) {
                if (modalClosed || !modalBackdrop.parentNode || !desc) {
                    return;
                }
                modalTrailerDesc = desc;
                modalTrailerBtn.style.display = '';
            }).catch(function () {});

            modalTrailerBtn.addEventListener('click', function () {
                if (!modalTrailerDesc) {
                    return;
                }
                var heroBannerEl = qModal('#streamflix-modal-hero-banner');
                if (!heroBannerEl) {
                    return;
                }
                stopModalTrailer();
                heroBannerEl.classList.add('is-trailer-open');
                var stage = document.createElement('div');
                stage.className = 'bfx-modal-trailer-stage';
                var backBtn = document.createElement('button');
                backBtn.type = 'button';
                backBtn.className = 'bfx-modal-trailer-back';
                backBtn.innerHTML = icon('chevronLeft') + '<span>Back</span>';
                backBtn.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    stopModalTrailer();
                });
                stage.appendChild(backBtn);

                if (modalTrailerDesc.kind === 'youtube' && modalTrailerDesc.youtubeId) {
                    var ytIfr = document.createElement('iframe');
                    ytIfr.className = 'bfx-modal-trailer-iframe';
                    ytIfr.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                    ytIfr.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen');
                    ytIfr.setAttribute('allowfullscreen', '');
                    ytIfr.setAttribute('title', (modalTrailerDesc.title || displayTitle || 'Official') + ' Trailer');
                    ytIfr.src = (typeof buildYouTubeRelaySrc === 'function')
                        ? buildYouTubeRelaySrc(modalTrailerDesc.youtubeId, { autoplay: true, mute: false, controls: true })
                        : (apiBase() + '/StreamFlix/Trailers/Embed/' + encodeURIComponent(modalTrailerDesc.youtubeId) + '?autoplay=1&mute=0&controls=1');
                    modalTrailerMsgHandler = function (ev) {
                        var expectedOrigin = typeof getYouTubeRelayExpectedOrigin === 'function' ? getYouTubeRelayExpectedOrigin() : '';
                        if (expectedOrigin && ev.origin !== expectedOrigin) {
                            return;
                        }
                        var d = ev && ev.data;
                        if (!d || d.source !== 'streamflix-yt' || ev.source !== ytIfr.contentWindow) {
                            return;
                        }
                        if (d.event === 'state' && d.state === 0) {
                            stopModalTrailer();
                        }
                    };
                    window.addEventListener('message', modalTrailerMsgHandler);
                    stage.appendChild(ytIfr);
                } else if (modalTrailerDesc.kind === 'local' && modalTrailerDesc.localTrailerId) {
                    var mAuth = getJellyfinAuthContext();
                    var mVid = document.createElement('video');
                    mVid.className = 'bfx-modal-trailer-video';
                    mVid.controls = true;
                    mVid.autoplay = true;
                    mVid.playsInline = true;
                    mVid.src = apiBase() + '/Videos/' + encodeURIComponent(modalTrailerDesc.localTrailerId) + '/stream?static=true&api_key=' + encodeURIComponent((mAuth && mAuth.token) || '');
                    mVid.addEventListener('ended', stopModalTrailer);
                    stage.appendChild(mVid);
                }
                heroBannerEl.appendChild(stage);
            });
        }

        var closeMoreMenu = function () {
            var mm = qModal('#streamflix-modal-more-menu');
            var mb = qModal('#streamflix-modal-more-btn');
            var restoreFocus = Boolean(mm && mb && document.activeElement && mm.contains(document.activeElement));
            if (mm) {
                mm.hidden = true;
                mm.classList.remove('is-open');
                mm.style.top = '';
                mm.style.bottom = '';
                mm.style.left = '';
                mm.style.right = '';
                mm.style.maxHeight = '';
            }
            if (mb) {
                mb.classList.remove('open');
                mb.setAttribute('aria-expanded', 'false');
                if (restoreFocus && !modalClosed) {
                    try { mb.focus({ preventScroll: true }); } catch (eFocus) { try { mb.focus(); } catch (eFocus2) {} }
                }
            }
        };
        var positionMoreMenu = function () {
            var mm = qModal('#streamflix-modal-more-menu');
            var mb = qModal('#streamflix-modal-more-btn');
            if (!mm || !mb || mm.hidden) {
                return;
            }
            var isNarrow = (typeof window.matchMedia === 'function')
                ? window.matchMedia('(max-width: 640px)').matches
                : (window.innerWidth > 0 && window.innerWidth <= 640);
            var isPhoneSheet = (document.body && document.body.classList.contains('bfx-phone-mode')) || isNarrow;
            if (isPhoneSheet) {
                mm.style.top = '';
                mm.style.bottom = '';
                mm.style.left = '';
                mm.style.right = '';
                mm.style.maxHeight = '';
                return;
            }
            var rect = mb.getBoundingClientRect();
            var vw = window.innerWidth || document.documentElement.clientWidth || 1024;
            var vh = window.innerHeight || document.documentElement.clientHeight || 768;
            var pad = 12;
            var gap = 8;
            mm.style.right = 'auto';
            mm.style.bottom = 'auto';
            mm.style.maxHeight = '';
            var menuW = Math.min(vw - pad * 2, Math.max(228, mm.offsetWidth || 236));
            var naturalH = mm.scrollHeight || mm.offsetHeight || 280;
            var spaceBelow = Math.max(0, vh - rect.bottom - gap - pad);
            var spaceAbove = Math.max(0, rect.top - gap - pad);
            var openBelow = spaceBelow >= naturalH || spaceBelow >= spaceAbove;
            var availH = Math.max(140, Math.min(openBelow ? spaceBelow : spaceAbove, vh - pad * 2));
            var actualH = Math.min(naturalH, availH);
            var topPos = openBelow
                ? Math.min(vh - pad - actualH, rect.bottom + gap)
                : Math.max(pad, rect.top - gap - actualH);
            var leftPos = rect.left;
            if (leftPos + menuW > vw - pad) {
                leftPos = rect.right - menuW;
            }
            leftPos = Math.max(pad, Math.min(vw - pad - menuW, leftPos));
            mm.style.top = Math.round(topPos) + 'px';
            mm.style.left = Math.round(leftPos) + 'px';
            mm.style.maxHeight = Math.round(availH) + 'px';
        };
        var onMoreMenuViewportChange = function () {
            var mm = qModal('#streamflix-modal-more-menu');
            if (mm && !mm.hidden) {
                positionMoreMenu();
            }
        };
        var syncMoreWrapVisibility = function () {
            var wrap = qModal('#streamflix-modal-more-wrap');
            var menu = qModal('#streamflix-modal-more-menu');
            if (!wrap || !menu) {
                return;
            }
            var hasVisibleItem = false;
            Array.prototype.forEach.call(menu.querySelectorAll('.bfx-more-menu-item'), function (itEl) {
                if (itEl.style.display !== 'none') {
                    hasVisibleItem = true;
                }
            });
            wrap.style.display = hasVisibleItem ? '' : 'none';
            onMoreMenuViewportChange();
        };

        var moreBtnEl = qModal('#streamflix-modal-more-btn');
        var moreMenuEl = qModal('#streamflix-modal-more-menu');
        if (moreBtnEl && moreMenuEl) {
            // Portal the menu directly under modalBackdrop so modal overflow:hidden and hero bounds never clip it.
            modalBackdrop.appendChild(moreMenuEl);
            moreBtnEl.setAttribute('aria-expanded', 'false');
            moreBtnEl.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                var willOpen = Boolean(moreMenuEl.hidden);
                if (!willOpen) {
                    closeMoreMenu();
                    return;
                }
                moreMenuEl.hidden = false;
                moreMenuEl.classList.add('is-open');
                moreBtnEl.classList.add('open');
                moreBtnEl.setAttribute('aria-expanded', 'true');
                positionMoreMenu();
            });
            var closeMoreOnScroll = function () {
                if (!moreMenuEl.hidden) {
                    closeMoreMenu();
                }
            };
            var detailScrollEl = qModal('.streamflix-detail-scroll') || qModal('.streamflix-detail-modal');
            if (detailScrollEl) {
                detailScrollEl.addEventListener('scroll', closeMoreOnScroll, { passive: true });
            }
            modalBackdrop.addEventListener('scroll', closeMoreOnScroll, { passive: true });
            window.addEventListener('resize', onMoreMenuViewportChange);
            modalBackdrop.addEventListener('click', function (ev) {
                if (!moreMenuEl.hidden && !moreMenuEl.contains(ev.target) && ev.target !== moreBtnEl) {
                    closeMoreMenu();
                }
            });
        }

        var favBtn = qModal('#streamflix-modal-fav-btn');
        if (favBtn) {
            favBtn.addEventListener('click', function () {
                var nextFav = !(item.UserData && item.UserData.IsFavorite);
                favBtn.innerHTML = icon(nextFav ? 'check' : 'plus');
                favBtn.classList.toggle('active', nextFav);
                favBtn.setAttribute('data-bfx-tip', nextFav ? 'Remove from My List' : 'Add to My List');
                toggleFavoriteItem(item, null);
            });
        }

        var syncSeriesModalEpisodesHook = null;
        var watchedBtn = qModal('#streamflix-modal-watched-btn');
        if (watchedBtn) {
            watchedBtn.addEventListener('click', function () {
                var nextPlayed = !(item.UserData && item.UserData.Played);
                watchedBtn.classList.toggle('active', nextPlayed);
                var playedActionLabel = isBookItem ? (nextPlayed ? 'Mark unread' : 'Mark as read') : (nextPlayed ? 'Mark unwatched' : 'Mark watched');
                watchedBtn.setAttribute('data-bfx-tip', playedActionLabel);
                watchedBtn.setAttribute('aria-label', playedActionLabel);
                var resumeRowEl = qModal('#streamflix-modal-resume-row');
                if (resumeRowEl && nextPlayed) {
                    resumeRowEl.style.display = 'none';
                }
                var mPlayBtn = qModal('#streamflix-modal-play-btn');
                if (mPlayBtn && nextPlayed && (isBookItem || (!isLiveTvItem && item.Type !== 'BoxSet'))) {
                    mPlayBtn.innerHTML = isBookItem ? iconLabel('book', 'Read') : iconLabel('play', 'Play');
                }
                togglePlayedItem(item, null, function (appliedPlayed) {
                    if (typeof syncSeriesModalEpisodesHook === 'function') {
                        syncSeriesModalEpisodesHook(appliedPlayed);
                    }
                });
                if (typeof syncSeriesModalEpisodesHook === 'function') {
                    syncSeriesModalEpisodesHook(nextPlayed);
                }
            });
        }

        var watchPartyBtn = qModal('#streamflix-modal-watchparty-btn');
        if (watchPartyBtn) {
            watchPartyBtn.addEventListener('click', function () {
                closeMoreMenu();
                if (typeof openWatchTogetherModal === 'function') {
                    openWatchTogetherModal({
                        item: resolvedItem || item,
                        playableTarget: firstPlayableTarget || resolvedItem || item
                    });
                }
            });
        }

        var castModalBtn = qModal('#streamflix-modal-cast-btn');
        if (castModalBtn) {
            castModalBtn.addEventListener('click', function () {
                closeMoreMenu();
                if (typeof openRemoteCastPickerModal === 'function') {
                    var castTarget = firstPlayableTarget || resolvedItem || item;
                    var castSel = buildLaunchTrackSelection(castTarget);
                    openRemoteCastPickerModal({
                        item: resolvedItem || item,
                        playableTarget: castTarget,
                        mediaSourceId: castSel.mediaSourceId,
                        audioStreamIndex: castSel.audioIndex,
                        subtitleStreamIndex: castSel.subtitleIndex,
                        onCastStarted: function () {
                            closeModal(true);
                        }
                    });
                }
            });
        }

        var openModalSubtitleSearch = function () {
            var targetSubItem = resolvedItem || item;
            if (typeof openRemoteSubtitleSearchModal !== 'function' || !targetSubItem || !targetSubItem.Id) {
                return;
            }
            openRemoteSubtitleSearchModal(targetSubItem, {
                onSubtitleDownloaded: function (freshItem, newSub) {
                    if (!freshItem || modalClosed || !modalBackdrop.parentNode) {
                        return;
                    }
                    if (newSub && typeof newSub.Index === 'number') {
                        selectedSubtitleStreamIndex = newSub.Index;
                    }
                    renderEnrichedDetails(freshItem);
                }
            });
        };

        var playlistModalBtn = qModal('#streamflix-modal-playlist-btn');
        if (playlistModalBtn) {
            playlistModalBtn.addEventListener('click', function () {
                closeMoreMenu();
                if (typeof openAddToPlaylistModal === 'function') {
                    var targetPlItem = resolvedItem || item;
                    openAddToPlaylistModal([targetPlItem], {
                        defaultMediaType: (targetPlItem && (targetPlItem.Type === 'Audio' || targetPlItem.Type === 'AudioBook')) ? 'Audio' : 'Video'
                    });
                }
            });
        }

        var recommendModalBtn = qModal('#streamflix-modal-recommend-btn');
        if (recommendModalBtn) {
            recommendModalBtn.addEventListener('click', function () {
                closeMoreMenu();
                openRecommendToProfileModal(resolvedItem || item);
            });
        }

        var subModalMoreBtn = qModal('#streamflix-modal-subtitles-btn');
        if (subModalMoreBtn) {
            subModalMoreBtn.addEventListener('click', function () {
                closeMoreMenu();
                openModalSubtitleSearch();
            });
        }

        var downloadModalBtn = qModal('#streamflix-modal-download-btn');
        if (downloadModalBtn) {
            downloadModalBtn.addEventListener('click', function () {
                closeMoreMenu();
                var targetDl = resolvedItem || item;
                if (typeof triggerDirectMediaDownload === 'function' && targetDl && targetDl.Id) {
                    triggerDirectMediaDownload(targetDl);
                }
            });
        }

        var manageMediaBtn = qModal('#streamflix-modal-manage-btn');
        if (manageMediaBtn) {
            manageMediaBtn.addEventListener('click', function () {
                closeMoreMenu();
                openManageMediaMenu({
                    item: resolvedItem || item,
                    onItemEdited: function (updatedItem) {
                        if (!updatedItem || !updatedItem.Id || modalClosed) {
                            return;
                        }
                        var ownUserData = (resolvedItem && resolvedItem.UserData) || (item && item.UserData);
                        if (ownUserData) {
                            updatedItem.UserData = ownUserData;
                        } else {
                            delete updatedItem.UserData;
                        }
                        var editedId = normalizeGuid(updatedItem.Id);
                        function mergeEditedMetadata(target) {
                            if (!target || target === updatedItem || normalizeGuid(target.Id) !== editedId) {
                                return;
                            }
                            Object.keys(updatedItem).forEach(function (key) {
                                if (key !== 'UserData') {
                                    target[key] = updatedItem[key];
                                }
                            });
                        }
                        mergeEditedMetadata(item);
                        mergeEditedMetadata(resolvedItem);
                        Object.keys(state.itemCache || {}).forEach(function (key) {
                            mergeEditedMetadata(state.itemCache[key]);
                        });
                        var editedItemPools = [
                            state.hubData && state.hubData.heroItems,
                            state.hubData && state.hubData.resumeItems,
                            state.hubData && state.hubData.nextUpItems,
                            state.hubData && state.hubData.top10Items,
                            state.hubData && state.hubData.favoriteItems,
                            state.hubData && state.hubData.recentMovies,
                            state.hubData && state.hubData.recentSeries,
                            state.hubData && state.hubData.allMovies,
                            state.hubData && state.hubData.allSeries,
                            state.hubData && state.hubData.collectionsItems,
                            state.hubData && state.hubData.allBooks,
                            state.hubData && state.hubData.recentBooks,
                            state.hubData && state.hubData.resumeBookItems,
                            state.searchResults,
                            state.browseFilter && state.browseFilter.items
                        ];
                        editedItemPools.forEach(function (pool) {
                            if (Array.isArray(pool)) {
                                pool.forEach(mergeEditedMetadata);
                            }
                        });
                        putCachedItem(updatedItem.Id, updatedItem);
                        if (updatedItem.Type === 'Episode') {
                            var sublineEl = qModal('#streamflix-modal-episode-subline');
                            if (sublineEl) {
                                sublineEl.textContent = 'Season ' + (updatedItem.ParentIndexNumber || 1)
                                    + ' • Episode ' + (updatedItem.IndexNumber || 1) + ' — ' + (updatedItem.Name || '');
                            }
                        } else if (updatedItem.Name) {
                            var titleTextEl = qModal('.streamflix-detail-title-text');
                            if (titleTextEl) {
                                titleTextEl.textContent = updatedItem.Name;
                            }
                        }
                        var editedOverviewEl = qModal('#streamflix-modal-overview');
                        if (editedOverviewEl) {
                            editedOverviewEl.textContent = updatedItem.Overview || 'No description available.';
                        }
                        var editedTaglineEl = qModal('#streamflix-modal-tagline');
                        if (editedTaglineEl) {
                            var editedTagline = extractCleanTagline(updatedItem);
                            editedTaglineEl.textContent = editedTagline;
                            editedTaglineEl.style.display = editedTagline ? '' : 'none';
                        }
                        var editedMetaRow = qModal('#streamflix-modal-meta-row');
                        if (editedMetaRow) {
                            var updCommunity = updatedItem.CommunityRating ? Number(updatedItem.CommunityRating).toFixed(1) : '';
                            var updYear = updatedItem.ProductionYear ? String(updatedItem.ProductionYear) : '';
                            var updRatingPillHtml = buildMaturityPillHtml(updatedItem.OfficialRating);
                            var updRuntime = (isPhotoMediaItem(updatedItem) || updatedItem.Type === 'Book') ? '' : formatRuntimeTicks(updatedItem.RunTimeTicks);
                            editedMetaRow.innerHTML = ''
                                + (updCommunity ? '<span class="streamflix-hero-rating">' + icon('star') + escapeHtml(updCommunity) + '</span>' : '')
                                + (updYear ? '<span>' + escapeHtml(updYear) + '</span>' : '')
                                + updRatingPillHtml
                                + (updRuntime ? '<span id="streamflix-modal-runtime">' + escapeHtml(updRuntime.trim()) + '</span>' : '<span id="streamflix-modal-runtime" style="display:none;"></span>')
                                + '<span id="streamflix-modal-quality-badges" class="bfx-quality-badges-wrap"></span>';
                        }
                        // Refresh artwork in place; tagged image URLs bypass the stale browser cache.
                        var editedHero = qModal('#streamflix-modal-hero-banner');
                        var editedBg = (editedHero && !useBookCoverHero) ? safeCssUrl(getItemBackdropUrl(updatedItem, 1600)) : '';
                        if (editedBg) {
                            editedHero.style.backgroundImage = 'url("' + editedBg + '")';
                        }
                        var editedTitleWrap = qModal('#streamflix-modal-title-wrap');
                        var editedLogoEl = editedTitleWrap && editedTitleWrap.querySelector('.streamflix-detail-logo');
                        var editedLogoUrl = getItemLogoUrl(updatedItem, 720);
                        if (editedLogoUrl && editedTitleWrap) {
                            if (!editedLogoEl) {
                                editedLogoEl = document.createElement('img');
                                editedLogoEl.className = 'streamflix-detail-logo';
                                editedLogoEl.alt = '';
                                editedLogoEl.setAttribute('data-bfx-logo-fallback', 'detail');
                                editedTitleWrap.insertBefore(editedLogoEl, editedTitleWrap.firstChild);
                            }
                            editedLogoEl.src = editedLogoUrl;
                            editedTitleWrap.classList.add('has-logo');
                            modalLogoUrl = editedLogoUrl;
                        } else if (editedLogoEl && /\/Images\/Logo\b/.test(editedLogoEl.getAttribute('src') || '')) {
                            editedLogoEl.parentNode.removeChild(editedLogoEl);
                            editedTitleWrap.classList.remove('has-logo');
                            modalLogoUrl = '';
                        }
                        renderEnrichedDetails(updatedItem);
                    },
                    onItemDeleted: function () {
                        closeModal(false);
                    }
                });
            });
        }

        var reshuffleBtn = qModal('#streamflix-modal-reshuffle-btn');
        if (reshuffleBtn) {
            reshuffleBtn.addEventListener('click', function () {
                triggerSurpriseMe();
            });
        }

        function bindGenreChipsInModal() {
            Array.prototype.forEach.call(modalBackdrop.querySelectorAll('[data-filter-genre]'), function (chip) {
                if (chip.getAttribute('data-bfx-bound') === '1') {
                    return;
                }
                chip.setAttribute('data-bfx-bound', '1');
                chip.addEventListener('click', function () {
                    var gName = chip.getAttribute('data-filter-genre') || '';
                    if (gName) {
                        closeModal(true);
                        applyBrowseFilter({ kind: 'genre', name: gName });
                    }
                });
            });
        }
        bindGenreChipsInModal();

        function renderTrackAndQualitySection(targetItem, metaItem) {
            if (!targetItem || !modalBackdrop.parentNode || modalClosed) {
                return;
            }
            var metaSource = metaItem || resolvedItem || targetItem;
            var prevTargetId = (activeTrackTargetItem && activeTrackTargetItem.Id) ? normalizeGuid(activeTrackTargetItem.Id) : '';
            var nextTargetId = targetItem.Id ? normalizeGuid(targetItem.Id) : '';
            if (prevTargetId && nextTargetId && prevTargetId !== nextTargetId) {
                selectedMediaSourceId = null;
                selectedAudioStreamIndex = null;
                selectedSubtitleStreamIndex = null;
            }
            activeTrackTargetItem = targetItem;

            var playableSources = typeof getItemPlayableMediaSources === 'function'
                ? getItemPlayableMediaSources(targetItem)
                : [];
            var hasMultiVersion = playableSources.length >= 2;
            var activeMediaSource = null;
            if (hasMultiVersion) {
                if (selectedMediaSourceId) {
                    var wantMsNorm = normalizeGuid(selectedMediaSourceId);
                    for (var msIdx = 0; msIdx < playableSources.length; msIdx++) {
                        if (playableSources[msIdx] && playableSources[msIdx].Id && normalizeGuid(playableSources[msIdx].Id) === wantMsNorm) {
                            activeMediaSource = playableSources[msIdx];
                            break;
                        }
                    }
                    if (!activeMediaSource) {
                        selectedMediaSourceId = null;
                        selectedAudioStreamIndex = null;
                        selectedSubtitleStreamIndex = null;
                    }
                }
                if (!activeMediaSource) {
                    activeMediaSource = playableSources[0];
                    selectedMediaSourceId = activeMediaSource && activeMediaSource.Id ? String(activeMediaSource.Id) : null;
                }
            } else {
                selectedMediaSourceId = null;
                activeMediaSource = playableSources[0] || null;
            }

            var streams = hasMultiVersion
                ? ((activeMediaSource && Array.isArray(activeMediaSource.MediaStreams)) ? activeMediaSource.MediaStreams : [])
                : ((targetItem.MediaStreams && targetItem.MediaStreams.length)
                    ? targetItem.MediaStreams
                    : ((activeMediaSource && Array.isArray(activeMediaSource.MediaStreams)) ? activeMediaSource.MediaStreams : []));
            var videoStreams = streams.filter(function (s) { return s && s.Type === 'Video'; });
            var audioStreams = streams.filter(function (s) { return s && s.Type === 'Audio'; });
            var subStreams = streams.filter(function (s) { return s && s.Type === 'Subtitle'; });
            // Drop any stale stream index that does not exist on the currently selected MediaSource
            if (streams.length > 0 && selectedAudioStreamIndex !== null
                && !audioStreams.some(function (a) { return a && a.Index === selectedAudioStreamIndex; })) {
                selectedAudioStreamIndex = null;
            }
            if (streams.length > 0 && selectedSubtitleStreamIndex !== null && selectedSubtitleStreamIndex !== -1
                && !subStreams.some(function (s) { return s && s.Index === selectedSubtitleStreamIndex; })) {
                selectedSubtitleStreamIndex = null;
            }

            // Refresh runtime span when switching between editions of different lengths (e.g. Theatrical vs Director's Cut)
            var runtimeEl = qModal('#streamflix-modal-runtime');
            if (runtimeEl && metaSource.Type !== 'Series' && metaSource.Type !== 'BoxSet' && metaSource.Type !== 'Book' && !isPhotoMediaItem(metaSource)) {
                var effRuntimeTicks = (activeMediaSource && Number(activeMediaSource.RunTimeTicks) > 0)
                    ? Number(activeMediaSource.RunTimeTicks)
                    : Number(targetItem.RunTimeTicks || metaSource.RunTimeTicks || 0);
                var effRuntimeText = formatRuntimeTicks(effRuntimeTicks).trim();
                runtimeEl.textContent = effRuntimeText;
                runtimeEl.style.display = effRuntimeText ? '' : 'none';
            }

            var suppressSeriesSingleTracks = metaSource.Type === 'Series' && !hasMultiVersion;

            // Render clean monochrome technical spec tags when EnableRichDetailBadges is active (Book format & pages always show)
            var richBadgesOn = !(state.config && state.config.enableRichDetailBadges === false);
            var qBadgesEl = qModal('#streamflix-modal-quality-badges');
            if (qBadgesEl) {
                var qList = [];
                if (metaSource.Type === 'Book') {
                    if (typeof getBookFormatLabel === 'function') {
                        var bkFmtBadge = getBookFormatLabel(metaSource);
                        if (bkFmtBadge) {
                            qList.push({ cls: 'is-codec', text: bkFmtBadge });
                        }
                    }
                    var pageCnt = Number(metaSource.PageCount || metaSource.ChildCount || 0);
                    if (pageCnt > 0) {
                        qList.push({ cls: 'is-ch', text: pageCnt + (pageCnt === 1 ? ' page' : ' pages') });
                    }
                }
                if (richBadgesOn) {
                    if (metaSource.Type !== 'Book' && metaSource.CriticRating != null && Number(metaSource.CriticRating) > 0) {
                        var cScore = Math.round(Number(metaSource.CriticRating));
                        qList.push({ cls: 'is-critic', text: (cScore >= 60 ? '🍅 ' : '🍿 ') + cScore + '%' });
                    }
                    var parsedSpecs = null;
                    if (hasMultiVersion && activeMediaSource && typeof extractMediaSourceSpecs === 'function') {
                        parsedSpecs = extractMediaSourceSpecs(activeMediaSource, targetItem);
                    } else if (!suppressSeriesSingleTracks && typeof extractItemMediaSpecs === 'function') {
                        var fullItem = targetItem;
                        parsedSpecs = extractItemMediaSpecs(fullItem);
                    }
                    if (parsedSpecs) {
                        var isPrimarySource = !hasMultiVersion || (playableSources[0] && activeMediaSource && playableSources[0].Id === activeMediaSource.Id);
                        if (isPrimarySource && targetItem.Id && (parsedSpecs.res || parsedSpecs.hdr || parsedSpecs.audio)) {
                            targetItem.MediaSpecs = { res: parsedSpecs.res, hdr: parsedSpecs.hdr, audio: parsedSpecs.audio };
                            if (state.itemCache) {
                                if (state.itemCache[targetItem.Id]) {
                                    state.itemCache[targetItem.Id].MediaSpecs = targetItem.MediaSpecs;
                                }
                                var normTargetId = typeof normalizeGuid === 'function' ? normalizeGuid(targetItem.Id) : '';
                                if (normTargetId && state.itemCache[normTargetId]) {
                                    state.itemCache[normTargetId].MediaSpecs = targetItem.MediaSpecs;
                                }
                            }
                        }
                        if (parsedSpecs.res) {
                            var resMap = { '8K': '8K UHD', '4K': '4K UHD', '1440p': '1440p', HD: 'HD' };
                            qList.push({ cls: 'is-res', text: resMap[parsedSpecs.res] || parsedSpecs.res });
                        } else if (hasMultiVersion && parsedSpecs.resShort) {
                            qList.push({ cls: 'is-res', text: parsedSpecs.resShort });
                        }
                        if (parsedSpecs.hdr) {
                            qList.push({ cls: 'is-hdr', text: parsedSpecs.hdr === 'DV' ? 'Dolby Vision' : parsedSpecs.hdr });
                        }
                        if (parsedSpecs.videoCodec === 'AV1') {
                            qList.push({ cls: 'is-codec', text: 'AV1' });
                        } else if (hasMultiVersion && parsedSpecs.codecShort) {
                            qList.push({ cls: 'is-codec', text: parsedSpecs.codecShort });
                        }
                        if (parsedSpecs.audio) {
                            var audioMap = { ATMOS: 'Dolby Atmos', 'DTS:X': 'DTS:X', TRUEHD: 'TrueHD', 'DTS-HD': 'DTS-HD' };
                            if (audioMap[parsedSpecs.audio]) {
                                qList.push({ cls: 'is-audio', text: audioMap[parsedSpecs.audio] });
                            }
                        }
                        if (parsedSpecs.channels >= 8) {
                            qList.push({ cls: 'is-ch', text: '7.1' });
                        } else if (parsedSpecs.channels >= 6) {
                            qList.push({ cls: 'is-ch', text: '5.1' });
                        }
                        if (parsedSpecs.hasSubtitles || subStreams.length > 0) {
                            qList.push({ cls: 'is-cc', text: 'CC' });
                        }
                    }
                }
                qBadgesEl.innerHTML = qList.slice(0, 6).map(function (b) {
                    return '<span class="bfx-qbadge ' + b.cls + '">' + escapeHtml(b.text) + '</span>';
                }).join('');
            }

            // Render compact Version (only when 2+ MediaSources), Audio & Subtitles selector bar
            var tracksEl = qModal('#streamflix-modal-tracks-container');
            var restoreFocusId = (tracksEl && document.activeElement && tracksEl.contains(document.activeElement) && document.activeElement.id)
                ? document.activeElement.id
                : '';
            if (tracksEl && !suppressSeriesSingleTracks && (hasMultiVersion || (!richBadgesOn && videoStreams.length > 0) || audioStreams.length > 0 || subStreams.length > 0)) {
                var pillsHtml = '';
                if (hasMultiVersion) {
                    var versionEntries = typeof buildMediaSourceDisplayList === 'function'
                        ? buildMediaSourceDisplayList(targetItem, playableSources)
                        : playableSources.map(function (ms, idx) {
                            return { id: String(ms.Id), label: typeof formatMediaSourceEditionLabel === 'function' ? formatMediaSourceEditionLabel(ms, targetItem, playableSources) : ('Version ' + (idx + 1)) };
                        });
                    var effVersionId = (activeMediaSource && activeMediaSource.Id) ? String(activeMediaSource.Id) : '';
                    var effVersionNorm = effVersionId ? normalizeGuid(effVersionId) : '';
                    var effVersionLabel = '';
                    var vOpts = versionEntries.map(function (ve) {
                        var isCurVer = effVersionNorm && normalizeGuid(ve.id) === effVersionNorm;
                        if (isCurVer && !effVersionLabel) {
                            effVersionLabel = ve.label;
                        }
                        return '<option value="' + escapeHtml(ve.id) + '"' + (isCurVer ? ' selected' : '') + '>' + escapeHtml(ve.label) + '</option>';
                    }).join('');
                    if (!effVersionLabel && versionEntries[0]) {
                        effVersionLabel = versionEntries[0].label;
                    }
                    pillsHtml += '<div class="streamflix-modal-track-pill is-version-pill" title="' + escapeHtml(effVersionLabel) + '">'
                        + '<span class="track-icon" aria-hidden="true">' + icon('layers') + '</span>'
                        + '<span class="track-label">Version</span>'
                        + '<span class="track-sep" aria-hidden="true"></span>'
                        + '<span class="track-val">' + escapeHtml(effVersionLabel) + '</span>'
                        + '<span class="track-caret" aria-hidden="true">' + icon('chevronDown') + '</span>'
                        + '<select id="streamflix-modal-version-select" aria-label="Version" class="track-native-select">' + vOpts + '</select>'
                        + '</div>';
                }
                if (!richBadgesOn && !hasMultiVersion && videoStreams.length > 0) {
                    var vLabel = videoStreams[0].DisplayTitle || videoStreams[0].Codec || 'HD';
                    pillsHtml += '<div class="streamflix-modal-track-pill is-static" title="' + escapeHtml(vLabel) + '">'
                        + '<span class="track-icon" aria-hidden="true">' + icon('film') + '</span>'
                        + '<span class="track-label">Video</span>'
                        + '<span class="track-sep" aria-hidden="true"></span>'
                        + '<span class="track-static-val">' + escapeHtml(vLabel) + '</span>'
                        + '</div>';
                }
                var smartAudioIdx = null;
                var smartSubIdx = null;
                if (typeof loadProfileSeriesTrackStore === 'function' && typeof buildSmartRulePref === 'function') {
                    try {
                        var modalStore = loadProfileSeriesTrackStore();
                        var modalLib = typeof resolveOsdItemLibrarySync === 'function' ? resolveOsdItemLibrarySync(targetItem) : null;
                        var modalRule = (modalLib && modalLib.id && modalStore.byLibrary && modalStore.byLibrary[modalLib.id])
                            || modalStore.profileDefault
                            || null;
                        if (modalRule && typeof modalRule === 'object') {
                            var modalPref = buildSmartRulePref(modalRule.audioLang, modalRule.subLang, modalRule.subOff);
                            if (modalPref.audio && typeof pickBestMatchingAudioIndex === 'function') {
                                smartAudioIdx = pickBestMatchingAudioIndex(audioStreams, modalPref.audio);
                            }
                            if (modalPref.sub && typeof pickBestMatchingSubtitleIndex === 'function') {
                                smartSubIdx = pickBestMatchingSubtitleIndex(subStreams, modalPref.sub);
                            }
                        }
                    } catch (eModalSmart) {}
                }
                if (audioStreams.length > 0) {
                    var effAudioIdx = selectedAudioStreamIndex !== null
                        ? selectedAudioStreamIndex
                        : (smartAudioIdx !== null
                            ? smartAudioIdx
                            : ((audioStreams.filter(function (a) { return a.IsDefault; })[0] || audioStreams[0]).Index));
                    var effAudioLabel = '';
                    var aOpts = audioStreams.map(function (a) {
                        var lbl = a.DisplayTitle || a.Language || ('Track ' + a.Index);
                        var isDef = a.Index === effAudioIdx;
                        if (isDef && !effAudioLabel) { effAudioLabel = lbl; }
                        return '<option value="' + a.Index + '"' + (isDef ? ' selected' : '') + '>' + escapeHtml(lbl) + '</option>';
                    }).join('');
                    if (!effAudioLabel && audioStreams[0]) {
                        effAudioLabel = audioStreams[0].DisplayTitle || audioStreams[0].Language || ('Track ' + audioStreams[0].Index);
                    }
                    pillsHtml += '<div class="streamflix-modal-track-pill" title="' + escapeHtml(effAudioLabel) + '">'
                        + '<span class="track-icon" aria-hidden="true">' + icon('volume') + '</span>'
                        + '<span class="track-label">Audio</span>'
                        + '<span class="track-sep" aria-hidden="true"></span>'
                        + '<span class="track-val">' + escapeHtml(effAudioLabel) + '</span>'
                        + '<span class="track-caret" aria-hidden="true">' + icon('chevronDown') + '</span>'
                        + '<select id="streamflix-modal-audio-select" aria-label="Audio" class="track-native-select">' + aOpts + '</select>'
                        + '</div>';
                }
                if (subStreams.length > 0) {
                    var defSubStream = subStreams.filter(function (s) { return s.IsDefault || s.IsForced; })[0];
                    var effSubIdx = selectedSubtitleStreamIndex !== null
                        ? selectedSubtitleStreamIndex
                        : (smartSubIdx !== null ? smartSubIdx : (defSubStream ? defSubStream.Index : -1));
                    var effSubLabel = effSubIdx === -1 ? 'Off' : '';
                    var sOpts = '<option value="-1"' + (effSubIdx === -1 ? ' selected' : '') + '>Off</option>' + subStreams.map(function (s) {
                        var lbl = s.DisplayTitle || s.Language || ('Sub ' + s.Index);
                        var isDef = s.Index === effSubIdx;
                        if (isDef && !effSubLabel) { effSubLabel = lbl; }
                        return '<option value="' + s.Index + '"' + (isDef ? ' selected' : '') + '>' + escapeHtml(lbl) + '</option>';
                    }).join('');
                    if (!effSubLabel) { effSubLabel = 'Off'; }
                    pillsHtml += '<div class="streamflix-modal-track-pill" title="' + escapeHtml(effSubLabel) + '">'
                        + '<span class="track-icon" aria-hidden="true">' + icon('subtitles') + '</span>'
                        + '<span class="track-label">Subtitles</span>'
                        + '<span class="track-sep" aria-hidden="true"></span>'
                        + '<span class="track-val">' + escapeHtml(effSubLabel) + '</span>'
                        + '<span class="track-caret" aria-hidden="true">' + icon('chevronDown') + '</span>'
                        + '<select id="streamflix-modal-sub-select" aria-label="Subtitles" class="track-native-select">' + sOpts + '</select>'
                        + '</div>';
                }
                tracksEl.innerHTML = pillsHtml ? ('<div class="streamflix-modal-tracks-row">' + pillsHtml + '</div>') : '';

                var syncTrackPillValue = function (selEl) {
                    if (!selEl || !selEl.parentNode) { return; }
                    var opt = selEl.options && selEl.selectedIndex >= 0 ? selEl.options[selEl.selectedIndex] : null;
                    var text = opt ? String(opt.textContent || opt.label || '') : '';
                    var valEl = selEl.parentNode.querySelector('.track-val');
                    if (valEl) { valEl.textContent = text; }
                    selEl.parentNode.setAttribute('title', text);
                };

                var vSelEl = qModal('#streamflix-modal-version-select');
                if (vSelEl) {
                    syncTrackPillValue(vSelEl);
                    vSelEl.addEventListener('change', function () {
                        selectedMediaSourceId = vSelEl.value ? String(vSelEl.value) : null;
                        selectedAudioStreamIndex = null;
                        selectedSubtitleStreamIndex = null;
                        syncTrackPillValue(vSelEl);
                        renderTrackAndQualitySection(targetItem, metaSource);
                    });
                }
                var aSelEl = qModal('#streamflix-modal-audio-select');
                if (aSelEl) {
                    syncTrackPillValue(aSelEl);
                    aSelEl.addEventListener('change', function () {
                        var parsedA = parseInt(aSelEl.value, 10);
                        selectedAudioStreamIndex = isNaN(parsedA) ? null : parsedA;
                        syncTrackPillValue(aSelEl);
                    });
                }
                var sSelEl = qModal('#streamflix-modal-sub-select');
                if (sSelEl) {
                    syncTrackPillValue(sSelEl);
                    sSelEl.addEventListener('change', function () {
                        var parsedS = parseInt(sSelEl.value, 10);
                        selectedSubtitleStreamIndex = isNaN(parsedS) ? null : parsedS;
                        syncTrackPillValue(sSelEl);
                    });
                }
                if (restoreFocusId) {
                    var refocusEl = qModal('#' + restoreFocusId);
                    if (refocusEl && typeof refocusEl.focus === 'function') {
                        try { refocusEl.focus({ preventScroll: true }); } catch (eRefocus) {}
                    }
                }
            } else if (tracksEl) {
                tracksEl.innerHTML = '';
            }
        }

        function hydrateActiveSeriesTargetTracks(targetEp) {
            if (!targetEp || !targetEp.Id || modalClosed || !modalBackdrop.parentNode) {
                return;
            }
            var normEp = normalizeGuid(targetEp.Id);
            if (targetDetailsCache[normEp]) {
                renderTrackAndQualitySection(targetDetailsCache[normEp], resolvedItem || item);
                return;
            }
            if (Array.isArray(targetEp.MediaSources) && targetEp.MediaSources.length) {
                targetDetailsCache[normEp] = targetEp;
                renderTrackAndQualitySection(targetEp, resolvedItem || item);
                return;
            }
            if (activeTrackTargetItem && activeTrackTargetItem.Id && normalizeGuid(activeTrackTargetItem.Id) !== normEp) {
                activeTrackTargetItem = null;
                selectedMediaSourceId = null;
                selectedAudioStreamIndex = null;
                selectedSubtitleStreamIndex = null;
                renderTrackAndQualitySection(resolvedItem || item, resolvedItem || item);
            }
            var reqSeq = ++targetDetailsFetchSeq;
            fetchFullItemDetails(targetEp.Id).then(function (epFull) {
                if (modalClosed || !modalBackdrop.parentNode || reqSeq !== targetDetailsFetchSeq) {
                    return;
                }
                if (epFull && epFull.Id) {
                    targetDetailsCache[normEp] = epFull;
                    if (firstPlayableTarget && normalizeGuid(firstPlayableTarget.Id) === normEp) {
                        firstPlayableTarget = epFull;
                        renderTrackAndQualitySection(epFull, resolvedItem || item);
                    }
                }
            }).catch(function () {});
        }

        function renderEnrichedDetails(fullItem) {
            if (!fullItem || !modalBackdrop.parentNode || modalClosed) {
                return;
            }
            resolvedItem = fullItem;
            var dlBtn = qModal('#streamflix-modal-download-btn');
            if (dlBtn && typeof canUserDownloadItem === 'function') {
                dlBtn.style.display = canUserDownloadItem(fullItem) ? '' : 'none';
            }
            var canSubNow = typeof canManageSubtitlesForItem === 'function' && canManageSubtitlesForItem(fullItem);
            var subMoreBtnNow = qModal('#streamflix-modal-subtitles-btn');
            if (subMoreBtnNow) {
                subMoreBtnNow.style.display = canSubNow ? '' : 'none';
            }
            var fullHasBackdrop = (fullItem.BackdropImageTags && fullItem.BackdropImageTags.length > 0)
                || (fullItem.Type !== 'TvChannel' && fullItem.Type !== 'Book')
                || (fullItem.CurrentProgram && ((fullItem.CurrentProgram.BackdropImageTags && fullItem.CurrentProgram.BackdropImageTags.length > 0) || (fullItem.CurrentProgram.ImageTags && (fullItem.CurrentProgram.ImageTags.Thumb || fullItem.CurrentProgram.ImageTags.Primary))));
            var betterBg = fullHasBackdrop ? safeCssUrl(getItemBackdropUrl(fullItem, 1600)) : '';
            var heroBanner = qModal('#streamflix-modal-hero-banner');
            if (heroBanner && betterBg && !useBookCoverHero) {
                heroBanner.style.backgroundImage = 'url("' + betterBg + '")';
            }
            if (!modalLogoUrl) {
                var enrichedLogo = getItemLogoUrl(fullItem, 720);
                var titleWrapEl = qModal('#streamflix-modal-title-wrap');
                if (enrichedLogo && titleWrapEl && !titleWrapEl.querySelector('.streamflix-detail-logo')) {
                    modalLogoUrl = enrichedLogo;
                    var logoImg = document.createElement('img');
                    logoImg.className = 'streamflix-detail-logo';
                    logoImg.alt = '';
                    logoImg.setAttribute('data-bfx-logo-fallback', 'detail');
                    logoImg.src = enrichedLogo;
                    titleWrapEl.classList.add('has-logo');
                    titleWrapEl.insertBefore(logoImg, titleWrapEl.firstChild);
                    hydrateCompleteImages(titleWrapEl);
                }
            }
            var taglineEl = qModal('#streamflix-modal-tagline');
            var enrichedTagline = extractCleanTagline(fullItem);
            if (taglineEl && enrichedTagline) {
                taglineEl.textContent = enrichedTagline;
                taglineEl.style.display = '';
            }
            var overviewEl = qModal('#streamflix-modal-overview');
            if (overviewEl && fullItem.Overview) {
                overviewEl.textContent = fullItem.Overview;
            }

            if (fullItem.Type === 'Series' && firstPlayableTarget && firstPlayableTarget.Id) {
                var cachedEpTarget = targetDetailsCache[normalizeGuid(firstPlayableTarget.Id)];
                renderTrackAndQualitySection(cachedEpTarget || fullItem, fullItem);
            } else {
                renderTrackAndQualitySection(fullItem, fullItem);
            }

            // Populate External Links inside More Options menu so bottom stays uncluttered
            var extUrls = (Array.isArray(fullItem.ExternalUrls) ? fullItem.ExternalUrls : []).filter(function (u) {
                return u && u.Name && typeof u.Url === 'string' && /^https?:\/\//i.test(u.Url.trim());
            });
            var extGroupEl = qModal('#streamflix-modal-ext-links');
            if (extGroupEl) {
                extGroupEl.innerHTML = extUrls.slice(0, 4).map(function (u) {
                    return '<a href="' + escapeHtml(u.Url.trim()) + '" target="_blank" rel="noopener noreferrer" class="bfx-more-menu-item is-ext" role="menuitem">'
                        + icon('externalLink') + '<span>View on ' + escapeHtml(u.Name) + '</span></a>';
                }).join('');
            }
            syncMoreWrapVisibility();

            // Render right-column editorial credits (Cast, Genres, Director / Studio — comma-separated, zero pill clutter)
            var creditsEl = qModal('#streamflix-modal-credits-container');
            if (creditsEl) {
                var people = Array.isArray(fullItem.People) ? fullItem.People : [];
                var authors = fullItem.Type === 'Book'
                    ? people.filter(function (p) { return p && (p.Type === 'Author' || p.Type === 'Writer') && p.Name; }).slice(0, 3)
                    : [];
                var directors = people.filter(function (p) { return p && p.Type === 'Director' && p.Name; }).slice(0, 2);
                var cast = people.filter(function (p) { return p && p.Type === 'Actor' && p.Name; }).slice(0, 4);
                var effectiveGenres = (Array.isArray(fullItem.Genres) && fullItem.Genres.length) ? fullItem.Genres : genres;

                var renderInlinePeople = function (list, roleType) {
                    return list.map(function (p) {
                        return '<button type="button" class="bfx-inline-credit-link" data-person-name="' + escapeHtml(p.Name) + '" data-person-id="' + escapeHtml(p.Id || '') + '" data-person-role="' + escapeHtml(roleType) + '">' + escapeHtml(p.Name) + '</button>';
                    }).join('<span class="bfx-credit-sep">, </span>');
                };

                var sideLines = [];
                if (authors.length) {
                    sideLines.push('<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">' + (authors.length > 1 ? 'Authors:' : 'Author:') + '</span> ' + renderInlinePeople(authors, 'Author') + '</div>');
                }
                if (fullItem.Type === 'Book' && fullItem.SeriesName) {
                    var seriesLabel = String(fullItem.SeriesName).trim() + (fullItem.IndexNumber ? (' · Book #' + fullItem.IndexNumber) : '');
                    sideLines.push('<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">Series:</span> <span class="bfx-studio-chip">' + escapeHtml(seriesLabel) + '</span></div>');
                }
                if (cast.length) {
                    sideLines.push('<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">Cast:</span> ' + renderInlinePeople(cast, 'Actor') + '</div>');
                }
                if (effectiveGenres.length) {
                    sideLines.push(buildInlineGenreLinksHtml(effectiveGenres));
                }
                if (directors.length) {
                    sideLines.push('<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">Director:</span> ' + renderInlinePeople(directors, 'Director') + '</div>');
                }
                var richBadgesOn = !(state.config && state.config.enableRichDetailBadges === false);
                if ((richBadgesOn || fullItem.Type === 'Book') && Array.isArray(fullItem.Studios) && fullItem.Studios.length) {
                    var studioNames = fullItem.Studios
                        .map(function (s) { return typeof s === 'string' ? s : (s && s.Name ? s.Name : ''); })
                        .filter(Boolean)
                        .slice(0, 2);
                    if (studioNames.length) {
                        sideLines.push('<div class="bfx-side-meta-line"><span class="bfx-side-meta-label">' + (fullItem.Type === 'Book' ? 'Publisher:' : 'Studio:') + '</span> <span class="bfx-studio-chip">' + escapeHtml(studioNames.join(', ')) + '</span></div>');
                    }
                }
                creditsEl.innerHTML = sideLines.join('');
                bindGenreChipsInModal();
                Array.prototype.forEach.call(creditsEl.querySelectorAll('[data-person-name]'), function (pChip) {
                    pChip.addEventListener('click', function () {
                        var pName = pChip.getAttribute('data-person-name') || '';
                        var pId = pChip.getAttribute('data-person-id') || '';
                        var pRole = pChip.getAttribute('data-person-role') || 'Actor';
                        if (pName) {
                            closeModal(true);
                            applyBrowseFilter({ kind: 'person', role: pRole, name: pName, id: pId });
                        }
                    });
                });
            }
            if (typeof loadSeerrSimilarSectionForDetailModal === 'function') {
                loadSeerrSimilarSectionForDetailModal(fullItem, modalBackdrop, function () { return modalClosed; }, closeModal);
            }
        }

        var needsMediaSourcesHydration = !isLiveTvItem && !isBookItem
            && item.Type !== 'Series' && item.Type !== 'BoxSet' && item.Type !== 'MusicAlbum'
            && !isPhotoMediaItem(item)
            && (!Array.isArray(item.MediaSources) || !item.MediaSources.length);
        var hasImmediatePartialDetails = Boolean(item.MediaStreams || item.People || item.MediaSources);
        if (hasImmediatePartialDetails) {
            safeRenderBoundary('detail-modal:enriched', function () { renderEnrichedDetails(item); });
        }
        if (item.Id && (!hasImmediatePartialDetails || !Array.isArray(item.People) || needsMediaSourcesHydration)) {
            fetchFullItemDetails(item.Id).then(function (fullIt) {
                safeRenderBoundary('detail-modal:enriched', function () { renderEnrichedDetails(fullIt); });
            }).catch(function () {});
        }

        var auth = getJellyfinAuthContext();

        // If BoxSet (Collection / Franchise Hub), load all Movies/Series with progress & sort controls!
        if (item.Type === 'BoxSet' && auth.userId) {
            var colContainer = qModal('#streamflix-detail-episodes-section');
            if (colContainer) {
                colContainer.innerHTML = '<div style="color:#888;font-size:13px;">Loading franchise titles…</div>';
                fetchUserItems(encodeURIComponent(auth.userId), 'ParentId=' + encodeURIComponent(item.Id) + '&Recursive=true&IncludeItemTypes=Movie,Series,Video&SortBy=PremiereDate,ProductionYear,SortName&SortOrder=Ascending&Limit=100&Fields=Overview,Genres,PrimaryImageAspectRatio,DateCreated,MediaStreams')
                    .then(function (res) {
                        var rawColItems = (res && res.Items) || [];
                        if (!rawColItems.length || !modalBackdrop.parentNode || modalClosed) {
                            colContainer.innerHTML = '';
                            return;
                        }
                        var watchedCount = 0;
                        var totalRuntimeTicks = 0;
                        var resumableColItem = null;
                        var firstUnwatchedColItem = null;

                        rawColItems.forEach(function (ci) {
                            if (!ci) { return; }
                            if (ci.RunTimeTicks > 0) {
                                totalRuntimeTicks += Number(ci.RunTimeTicks);
                            }
                            var ud = ci.UserData || {};
                            if (ud.Played) {
                                watchedCount++;
                            } else if (!firstUnwatchedColItem) {
                                firstUnwatchedColItem = ci;
                            }
                            if (!resumableColItem && Number(ud.PlaybackPositionTicks) > 0) {
                                resumableColItem = ci;
                            }
                        });

                        firstPlayableTarget = resumableColItem || firstUnwatchedColItem || rawColItems[0];
                        var playBtnEl = qModal('#streamflix-modal-play-btn');
                        if (playBtnEl && firstPlayableTarget && firstPlayableTarget.Name) {
                            var ctaPrefix = resumableColItem
                                ? 'Resume '
                                : (watchedCount > 0 && firstUnwatchedColItem ? 'Continue: ' : (watchedCount === rawColItems.length ? 'Rewatch ' : 'Play '));
                            playBtnEl.innerHTML = iconLabel('play', ctaPrefix + firstPlayableTarget.Name);
                        }

                        var progressPct = Math.round((watchedCount / rawColItems.length) * 100);
                        var totalRtText = formatRuntimeTicks(totalRuntimeTicks);
                        var colSortMode = 'release';
                        var showcaseRich = !(state.config && state.config.enableCollectionShowcase === false);
                        var colLayoutMode = showcaseRich ? 'timeline' : 'grid';

                        var renderCollectionView = function () {
                            if (modalClosed || !modalBackdrop.parentNode) {
                                return;
                            }
                            var curWatched = 0;
                            var nextUpId = '';
                            rawColItems.forEach(function (ci) {
                                if (!ci) { return; }
                                var ud = ci.UserData || {};
                                if (ud.Played) {
                                    curWatched++;
                                } else if (!nextUpId) {
                                    nextUpId = ci.Id;
                                }
                            });
                            progressPct = Math.round((curWatched / rawColItems.length) * 100);
                            var sorted = rawColItems.slice();
                            if (colSortMode === 'newest') {
                                sorted.sort(function (a, b) {
                                    return (Number(b.ProductionYear) || 0) - (Number(a.ProductionYear) || 0);
                                });
                            } else if (colSortMode === 'rating') {
                                sorted.sort(function (a, b) {
                                    return (Number(b.CommunityRating) || 0) - (Number(a.CommunityRating) || 0);
                                });
                            }
                            if (!showcaseRich) {
                                colContainer.innerHTML = ''
                                    + '<h3 class="streamflix-detail-h3">Collection (' + rawColItems.length + ')</h3>'
                                    + '<div class="streamflix-grid">' + sorted.map(buildPosterCardHtml).join('') + '</div>';
                                bindInteractiveCardsInContainer(colContainer, sorted, function () { closeModal(true); });
                                return;
                            }
                            var timelineHtml = colLayoutMode === 'timeline'
                                ? '<div class="bfx-fran-timeline">' + sorted.map(function (ci, idx) {
                                    var ciPlayed = Boolean(ci.UserData && ci.UserData.Played);
                                    var ciPct = (!ciPlayed && ci.UserData && ci.UserData.PlayedPercentage) ? Math.round(ci.UserData.PlayedPercentage) : 0;
                                    var ciRt = formatRuntimeTicks(ci.RunTimeTicks);
                                    var ciRating = ci.CommunityRating ? Number(ci.CommunityRating).toFixed(1) : '';
                                    var isNextTarget = nextUpId && ci.Id === nextUpId;
                                    return ''
                                        + '<div class="streamflix-episode-row bfx-fran-row' + (ciPlayed ? ' is-watched' : '') + (isNextTarget ? ' is-next-up' : '') + '" tabindex="0" role="button" data-fran-id="' + escapeHtml(ci.Id) + '">'
                                        + '  <div class="streamflix-ep-index">#' + (idx + 1) + '</div>'
                                        + '  <div class="streamflix-ep-thumb">'
                                        + '    <img loading="lazy" src="' + escapeHtml(getItemBackdropUrl(ci, 420)) + '" alt="' + escapeHtml(ci.Name || '') + '" data-bfx-img="fade" />'
                                        + (ciPlayed ? '    <span class="streamflix-ep-watched-badge" title="Watched">' + icon('check') + '</span>' : '')
                                        + (ciPct > 0 ? '<div class="streamflix-progress-track"><div class="streamflix-progress-fill" style="width:' + ciPct + '%;"></div></div>' : '')
                                        + '  </div>'
                                        + '  <div style="flex:1;min-width:0;">'
                                        + '    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">'
                                        + '      <div style="display:flex;align-items:center;gap:8px;min-width:0;">'
                                        + '        <span style="font-size:15px;font-weight:700;color:#fff;">' + escapeHtml(ci.Name || '') + '</span>'
                                        + (isNextTarget ? '<span class="bfx-fran-upnext-pill">NEXT UNWATCHED</span>' : '')
                                        + '      </div>'
                                        + '      <div style="font-size:12px;color:#a3a3ad;display:flex;align-items:center;gap:8px;flex-shrink:0;">'
                                        + (ciRating ? '<span style="color:#f5c518;font-weight:700;">★ ' + escapeHtml(ciRating) + '</span>' : '')
                                        + (ci.ProductionYear ? '<span>' + escapeHtml(String(ci.ProductionYear)) + '</span>' : '')
                                        + (ciRt ? '<span>' + escapeHtml(ciRt.trim()) + '</span>' : '')
                                        + '      </div>'
                                        + '    </div>'
                                        + '    <div style="font-size:12.5px;color:#a3a3ad;margin-top:4px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + escapeHtml(ci.Overview || '') + '</div>'
                                        + '  </div>'
                                        + '  <div class="streamflix-ep-actions">'
                                        + '    <button type="button" class="streamflix-ep-watched-btn' + (ciPlayed ? ' active' : '') + '" data-fran-watched-id="' + escapeHtml(ci.Id) + '" title="' + (ciPlayed ? 'Mark unwatched' : 'Mark watched') + '" aria-label="' + (ciPlayed ? 'Mark unwatched' : 'Mark watched') + '">' + icon(ciPlayed ? 'check' : 'eye') + '</button>'
                                        + '  </div>'
                                        + '</div>';
                                }).join('') + '</div>'
                                : '<div class="streamflix-grid">' + sorted.map(buildPosterCardHtml).join('') + '</div>';

                            colContainer.innerHTML = ''
                                + '<div class="bfx-franchise-hub">'
                                + '  <div class="bfx-franchise-top">'
                                + '    <div>'
                                + '      <h3 class="bfx-franchise-heading">Franchise Collection (' + rawColItems.length + ')</h3>'
                                + '      <div class="bfx-franchise-sub">Watched ' + curWatched + ' of ' + rawColItems.length + ' (' + progressPct + '%)' + (totalRtText ? ' · ' + escapeHtml(totalRtText.trim()) + ' total' : '') + '</div>'
                                + '    </div>'
                                + '    <div class="bfx-franchise-controls">'
                                + '      <button type="button" class="bfx-ep-shuffle-btn" id="bfx-fran-shuffle-btn" title="Play a random film from this collection">' + icon('shuffle') + '<span>' + escapeHtml(sfT('shuffle')) + '</span></button>'
                                + '      <div class="bfx-franchise-sorts" role="tablist" aria-label="View mode">'
                                + '        <button type="button" class="bfx-fran-sort-pill' + (colLayoutMode === 'timeline' ? ' active' : '') + '" data-col-layout="timeline">Timeline</button>'
                                + '        <button type="button" class="bfx-fran-sort-pill' + (colLayoutMode === 'grid' ? ' active' : '') + '" data-col-layout="grid">Posters</button>'
                                + '      </div>'
                                + '      <div class="bfx-franchise-sorts" role="tablist" aria-label="Sort collection">'
                                + '        <button type="button" class="bfx-fran-sort-pill' + (colSortMode === 'release' ? ' active' : '') + '" data-col-sort="release">Release Order</button>'
                                + '        <button type="button" class="bfx-fran-sort-pill' + (colSortMode === 'newest' ? ' active' : '') + '" data-col-sort="newest">Newest</button>'
                                + '        <button type="button" class="bfx-fran-sort-pill' + (colSortMode === 'rating' ? ' active' : '') + '" data-col-sort="rating">Top Rated</button>'
                                + '      </div>'
                                + '    </div>'
                                + '  </div>'
                                + '  <div class="bfx-franchise-bar"><span style="width:' + progressPct + '%;"></span></div>'
                                + timelineHtml
                                + '</div>';

                            hydrateCompleteImages(colContainer);
                            var shufBtn = colContainer.querySelector('#bfx-fran-shuffle-btn');
                            if (shufBtn) {
                                shufBtn.addEventListener('click', function () {
                                    var unwatched = rawColItems.filter(function (x) { return x && (!x.UserData || !x.UserData.Played); });
                                    var pool = unwatched.length ? unwatched : rawColItems;
                                    var pick = pool[Math.floor(Math.random() * pool.length)];
                                    if (pick) {
                                        closeModal(true);
                                        playItemImmediately(pick);
                                    }
                                });
                            }
                            Array.prototype.forEach.call(colContainer.querySelectorAll('[data-col-layout]'), function (lBtn) {
                                lBtn.addEventListener('click', function () {
                                    colLayoutMode = lBtn.getAttribute('data-col-layout') || 'timeline';
                                    renderCollectionView();
                                });
                            });
                            Array.prototype.forEach.call(colContainer.querySelectorAll('[data-col-sort]'), function (sBtn) {
                                sBtn.addEventListener('click', function () {
                                    colSortMode = sBtn.getAttribute('data-col-sort') || 'release';
                                    renderCollectionView();
                                });
                            });
                            if (colLayoutMode === 'timeline') {
                                var byId = {};
                                sorted.forEach(function (ci) { if (ci && ci.Id) { byId[ci.Id] = ci; } });
                                Array.prototype.forEach.call(colContainer.querySelectorAll('[data-fran-watched-id]'), function (wBtn) {
                                    wBtn.addEventListener('click', function (ev) {
                                        ev.preventDefault();
                                        ev.stopPropagation();
                                        var cid = wBtn.getAttribute('data-fran-watched-id');
                                        if (byId[cid]) {
                                            togglePlayedItem(byId[cid], null, function () { renderCollectionView(); });
                                        }
                                    });
                                });
                                Array.prototype.forEach.call(colContainer.querySelectorAll('[data-fran-id]'), function (fRow) {
                                    var openOrPlay = function (ev) {
                                        if (ev && ev.target && ev.target.closest && ev.target.closest('button')) { return; }
                                        var cid = fRow.getAttribute('data-fran-id');
                                        var target = byId[cid];
                                        if (target) {
                                            if (target.Type === 'Series') {
                                                openHeroDetailModal(target);
                                            } else {
                                                closeModal(true);
                                                playItemImmediately(target);
                                            }
                                        }
                                    };
                                    fRow.addEventListener('click', openOrPlay);
                                    fRow.addEventListener('keydown', function (ev) {
                                        if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === fRow) {
                                            ev.preventDefault();
                                            openOrPlay(ev);
                                        }
                                    });
                                });
                            } else {
                                bindInteractiveCardsInContainer(colContainer, sorted, function () {
                                    closeModal(true);
                                });
                            }
                        };

                        renderCollectionView();
                    })
                    .catch(function () {
                        if (colContainer) {
                            colContainer.innerHTML = '';
                        }
                    });
            }
        }

        // If TV Series OR Episode of a Series, load Seasons & Episodes!
        var seriesIdForEpisodes = item.Type === 'Series' ? item.Id : (item.Type === 'Episode' ? item.SeriesId : null);
        if (seriesIdForEpisodes && auth.userId) {
            var epContainer = qModal('#streamflix-detail-episodes-section');
            if (epContainer) {
                epContainer.innerHTML = '<div style="color:#888;font-size:13px;">Loading episodes…</div>';
                apiFetch('/Shows/' + encodeURIComponent(seriesIdForEpisodes) + '/Episodes?userId=' + encodeURIComponent(auth.userId) + '&Fields=Overview,PrimaryImageAspectRatio,Path')
                    .then(function (res) {
                        var eps = (res && res.Items) || [];
                        if (!eps.length || !modalBackdrop.parentNode || modalClosed) {
                            epContainer.innerHTML = '';
                            return;
                        }
                        var epMap = {};
                        var seasonsMap = {};
                        var seasonNums = [];
                        var resumableEp = null;
                        var firstUnwatchedEp = null;

                        eps.forEach(function (ep) {
                            if (ep && ep.Id) {
                                epMap[ep.Id] = ep;
                            }
                            if (!resumableEp && ep.UserData && ep.UserData.PlaybackPositionTicks > 0) {
                                resumableEp = ep;
                            }
                            if (!firstUnwatchedEp && (!ep.UserData || !ep.UserData.Played)) {
                                firstUnwatchedEp = ep;
                            }
                            var sNum = ep.ParentIndexNumber || 1;
                            if (!seasonsMap[sNum]) {
                                seasonsMap[sNum] = [];
                                seasonNums.push(sNum);
                            }
                            seasonsMap[sNum].push(ep);
                        });

                        if (item.Type === 'Series') {
                            firstPlayableTarget = resumableEp || firstUnwatchedEp || eps[0];
                            var modalPlayBtn = qModal('#streamflix-modal-play-btn');
                            if (modalPlayBtn && firstPlayableTarget) {
                                var sTag = 'S' + (firstPlayableTarget.ParentIndexNumber || 1) + ':E' + (firstPlayableTarget.IndexNumber || 1);
                                modalPlayBtn.innerHTML = iconLabel('play', (resumableEp ? 'Resume ' : 'Play ') + sTag);
                            }
                            if (firstPlayableTarget) {
                                hydrateActiveSeriesTargetTracks(firstPlayableTarget);
                            }
                        }

                        var selectedSeason = (item.Type === 'Episode' && item.ParentIndexNumber && seasonsMap[item.ParentIndexNumber])
                            ? item.ParentIndexNumber
                            : (firstPlayableTarget && firstPlayableTarget.ParentIndexNumber && seasonsMap[firstPlayableTarget.ParentIndexNumber]
                                ? firstPlayableTarget.ParentIndexNumber
                                : seasonNums[0]);

                        function recomputeModalEpisodePlayTargetAndSeriesState() {
                            resumableEp = null;
                            firstUnwatchedEp = null;
                            var allWatched = eps.length > 0;
                            eps.forEach(function (ep) {
                                if (!ep) { return; }
                                var ud = ep.UserData || {};
                                if (!resumableEp && ud.PlaybackPositionTicks > 0) {
                                    resumableEp = ep;
                                }
                                if (!ud.Played) {
                                    allWatched = false;
                                    if (!firstUnwatchedEp) {
                                        firstUnwatchedEp = ep;
                                    }
                                }
                            });
                            if (item.Type === 'Series') {
                                var prevFirstId = (firstPlayableTarget && firstPlayableTarget.Id) ? normalizeGuid(firstPlayableTarget.Id) : '';
                                firstPlayableTarget = resumableEp || firstUnwatchedEp || eps[0];
                                var nextFirstId = (firstPlayableTarget && firstPlayableTarget.Id) ? normalizeGuid(firstPlayableTarget.Id) : '';
                                var modalPlayBtnNow = qModal('#streamflix-modal-play-btn');
                                if (modalPlayBtnNow && firstPlayableTarget) {
                                    var sTagNow = 'S' + (firstPlayableTarget.ParentIndexNumber || 1) + ':E' + (firstPlayableTarget.IndexNumber || 1);
                                    modalPlayBtnNow.innerHTML = iconLabel('play', (resumableEp ? 'Resume ' : 'Play ') + sTagNow);
                                }
                                if (firstPlayableTarget && nextFirstId && nextFirstId !== prevFirstId) {
                                    hydrateActiveSeriesTargetTracks(firstPlayableTarget);
                                }
                                item.UserData = item.UserData || {};
                                item.UserData.Played = allWatched;
                                if (watchedBtn) {
                                    watchedBtn.classList.toggle('active', allWatched);
                                    watchedBtn.setAttribute('data-bfx-tip', allWatched ? 'Mark unwatched' : 'Mark watched');
                                }
                            } else if (item.Type === 'Episode' && epMap[item.Id] && epMap[item.Id].UserData && watchedBtn) {
                                var selfPlayed = Boolean(epMap[item.Id].UserData.Played);
                                watchedBtn.classList.toggle('active', selfPlayed);
                                watchedBtn.setAttribute('data-bfx-tip', selfPlayed ? 'Mark unwatched' : 'Mark watched');
                            }
                        }

                        syncSeriesModalEpisodesHook = function (playedFlag) {
                            if (item.Type === 'Series') {
                                eps.forEach(function (ep) {
                                    if (!ep) { return; }
                                    ep.UserData = ep.UserData || {};
                                    ep.UserData.Played = Boolean(playedFlag);
                                    ep.UserData.PlaybackPositionTicks = 0;
                                    ep.UserData.PlayedPercentage = 0;
                                });
                            } else if (item.Type === 'Episode' && epMap[item.Id]) {
                                epMap[item.Id].UserData = epMap[item.Id].UserData || {};
                                epMap[item.Id].UserData.Played = Boolean(playedFlag);
                                epMap[item.Id].UserData.PlaybackPositionTicks = 0;
                                epMap[item.Id].UserData.PlayedPercentage = 0;
                            }
                            recomputeModalEpisodePlayTargetAndSeriesState();
                            renderSeasonEpisodes();
                        };

                        function renderSeasonEpisodes(restoreFocusEpId) {
                            if (modalClosed || !modalBackdrop.parentNode) {
                                return;
                            }
                            var seasonEps = seasonsMap[selectedSeason] || [];
                            var allSeasonWatched = seasonEps.length > 0 && seasonEps.every(function (ep) {
                                return Boolean(ep && ep.UserData && ep.UserData.Played);
                            });
                            var seasonOpts = seasonNums.map(function (sNum) {
                                return '<option value="' + sNum + '"' + (sNum === selectedSeason ? ' selected' : '') + '>Season ' + sNum + ' (' + seasonsMap[sNum].length + ' Episodes)</option>';
                            }).join('');

                            var listHtml = seasonEps.map(function (ep, idx) {
                                var thumbUrl = getItemBackdropUrl(ep, 400);
                                var epDur = formatRuntimeTicks(ep.RunTimeTicks);
                                var epPlayed = Boolean(ep.UserData && ep.UserData.Played);
                                var pct = (!epPlayed && ep.UserData && ep.UserData.PlayedPercentage) ? Math.round(ep.UserData.PlayedPercentage) : 0;
                                var isCurrentEp = (item.Type === 'Episode' && normalizeGuid(ep.Id) === normalizeGuid(item.Id))
                                    || (firstPlayableTarget && normalizeGuid(ep.Id) === normalizeGuid(firstPlayableTarget.Id));
                                var canDlEp = typeof canUserDownloadItem === 'function' && canUserDownloadItem(ep);
                                var epWatchedLabel = epPlayed ? 'Mark episode unwatched' : 'Mark episode watched';
                                return ''
                                    + '<div class="streamflix-episode-row' + (epPlayed ? ' is-watched' : '') + '" tabindex="0" role="button" data-ep-id="' + escapeHtml(ep.Id) + '" style="' + (isCurrentEp ? 'background:rgba(229,9,20,0.12);border-left:3px solid #E50914;' : '') + '">'
                                    + '  <div class="streamflix-ep-index">' + (ep.IndexNumber || (idx + 1)) + '</div>'
                                    + '  <div class="streamflix-ep-thumb">'
                                    + '    <img loading="lazy" src="' + escapeHtml(thumbUrl) + '" alt="' + escapeHtml(ep.Name) + '" data-bfx-img="fade" />'
                                    + (epPlayed ? '    <span class="streamflix-ep-watched-badge" title="Watched">' + icon('check') + '</span>' : '')
                                    + (pct > 0 ? '<div class="streamflix-progress-track"><div class="streamflix-progress-fill" style="width:' + pct + '%;"></div></div>' : '')
                                    + '  </div>'
                                    + '  <div style="flex:1;min-width:0;">'
                                    + '    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">'
                                    + '      <div style="font-size:14.5px;font-weight:700;color:#fff;">' + escapeHtml(ep.Name) + '</div>'
                                    + '      <div style="font-size:12px;color:#999;flex-shrink:0;">' + escapeHtml(epDur) + '</div>'
                                    + '    </div>'
                                    + '    <div style="font-size:12.5px;color:#a3a3ad;margin-top:4px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">'
                                    + escapeHtml(ep.Overview || '')
                                    + '    </div>'
                                    + '  </div>'
                                    + '  <div class="streamflix-ep-actions">'
                                    + '    <button type="button" class="streamflix-ep-watched-btn' + (epPlayed ? ' active' : '') + '" data-ep-watched-id="' + escapeHtml(ep.Id) + '" title="' + epWatchedLabel + '" aria-label="' + epWatchedLabel + '" aria-pressed="' + (epPlayed ? 'true' : 'false') + '">' + icon(epPlayed ? 'check' : 'eye') + '</button>'
                                    + (canDlEp
                                        ? '    <button type="button" class="streamflix-ep-download-btn" data-ep-download-id="' + escapeHtml(ep.Id) + '" aria-label="Download Episode">' + icon('download') + '</button>'
                                        : '')
                                    + '  </div>'
                                    + '</div>';
                            }).join('');

                            epContainer.innerHTML = ''
                                + '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin:22px 0 14px 0;border-top:1px solid rgba(255,255,255,0.09);padding-top:18px;flex-wrap:wrap;">'
                                + '  <h3 style="margin:0;font-size:18px;font-weight:800;letter-spacing:-0.01em;">' + escapeHtml(sfT('episodes')) + '</h3>'
                                + '  <div class="bfx-episodes-head-right">'
                                + (seasonEps.length >= 1
                                    ? '    <button type="button" class="bfx-ep-shuffle-btn bfx-season-watched-btn' + (allSeasonWatched ? ' active' : '') + '" id="streamflix-modal-season-watched-btn" title="' + (allSeasonWatched ? ('Mark Season ' + selectedSeason + ' unwatched') : ('Mark Season ' + selectedSeason + ' watched')) + '" aria-label="' + (allSeasonWatched ? ('Mark Season ' + selectedSeason + ' unwatched') : ('Mark Season ' + selectedSeason + ' watched')) + '">' + icon(allSeasonWatched ? 'check' : 'eye') + '<span>' + (allSeasonWatched ? 'Season Watched' : 'Mark Season Watched') + '</span></button>'
                                    : '')
                                + (eps.length >= 2
                                    ? '    <button type="button" class="bfx-ep-shuffle-btn" id="streamflix-modal-shuffle-ep-btn" data-bfx-tip="Play a random episode" aria-label="Shuffle episodes">' + icon('shuffle') + '<span>' + escapeHtml(sfT('shuffle')) + '</span></button>'
                                    : '')
                                + (seasonNums.length > 1 ? '    <select id="streamflix-season-select" class="streamflix-select" style="width:auto;min-width:172px;height:36px;padding:0 12px;font-size:13px;">' + seasonOpts + '</select>' : '')
                                + '  </div>'
                                + '</div>'
                                + '<div>' + listHtml + '</div>';

                            hydrateCompleteImages(epContainer);

                            var seasonWatchedBtn = epContainer.querySelector('#streamflix-modal-season-watched-btn');
                            if (seasonWatchedBtn) {
                                seasonWatchedBtn.addEventListener('click', function (ev) {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    var targetPlayed = !allSeasonWatched;
                                    var seasonId = (seasonEps[0] && seasonEps[0].SeasonId) ? String(seasonEps[0].SeasonId) : '';
                                    seasonEps.forEach(function (ep) {
                                        if (!ep) { return; }
                                        ep.UserData = ep.UserData || {};
                                        ep.UserData.Played = targetPlayed;
                                        ep.UserData.PlaybackPositionTicks = 0;
                                        ep.UserData.PlayedPercentage = 0;
                                    });
                                    recomputeModalEpisodePlayTargetAndSeriesState();
                                    renderSeasonEpisodes();
                                    if (seasonId) {
                                        togglePlayedItem({ Id: seasonId, UserData: { Played: !targetPlayed } }, null);
                                    } else {
                                        Promise.all(seasonEps.map(function (ep) {
                                            var uid = encodeURIComponent(auth.userId);
                                            var iid = encodeURIComponent(ep.Id);
                                            var m = targetPlayed ? 'POST' : 'DELETE';
                                            return apiFetch('/UserPlayedItems/' + iid + '?userId=' + uid, { method: m }).catch(function () {
                                                return apiFetch('/Users/' + uid + '/PlayedItems/' + iid, { method: m });
                                            });
                                        })).then(function () {
                                            loadCinemaHubData(true);
                                        }).catch(function () {});
                                    }
                                });
                            }

                            var shuffleEpBtn = epContainer.querySelector('#streamflix-modal-shuffle-ep-btn');
                            if (shuffleEpBtn) {
                                shuffleEpBtn.addEventListener('click', function () {
                                    var unwatchedPool = eps.filter(function (e) { return e && (!e.UserData || !e.UserData.Played); });
                                    var pool = unwatchedPool.length >= 2 ? unwatchedPool : eps;
                                    var pick = pool[Math.floor(Math.random() * pool.length)];
                                    if (pick) {
                                        var shufSel = buildLaunchTrackSelection(pick);
                                        closeModal(true);
                                        playItemImmediately(
                                            pick,
                                            shufSel.audioIndex,
                                            shufSel.subtitleIndex,
                                            null,
                                            shufSel.mediaSourceId ? { mediaSourceId: shufSel.mediaSourceId } : null
                                        );
                                    }
                                });
                            }

                            var sSel = epContainer.querySelector('#streamflix-season-select');
                            if (sSel) {
                                sSel.addEventListener('change', function () {
                                    selectedSeason = parseInt(sSel.value, 10) || seasonNums[0];
                                    renderSeasonEpisodes();
                                });
                            }

                            Array.prototype.forEach.call(epContainer.querySelectorAll('[data-ep-watched-id]'), function (wBtn) {
                                wBtn.addEventListener('click', function (ev) {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    var epId = wBtn.getAttribute('data-ep-watched-id');
                                    var epObj = epMap[epId];
                                    if (!epObj) {
                                        return;
                                    }
                                    var wasFocused = document.activeElement === wBtn;
                                    togglePlayedItem(epObj, null, function () {
                                        recomputeModalEpisodePlayTargetAndSeriesState();
                                        renderSeasonEpisodes(wasFocused ? epId : '');
                                    });
                                });
                                wBtn.addEventListener('keydown', function (ev) {
                                    if (ev.key === 'Enter' || ev.key === ' ') {
                                        ev.stopPropagation();
                                    }
                                });
                            });

                            Array.prototype.forEach.call(epContainer.querySelectorAll('[data-ep-download-id]'), function (dlBtn) {
                                dlBtn.addEventListener('click', function (ev) {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    var epId = dlBtn.getAttribute('data-ep-download-id');
                                    var epObj = epMap[epId] || epId;
                                    if (typeof triggerDirectMediaDownload === 'function') {
                                        triggerDirectMediaDownload(epObj);
                                    }
                                });
                                dlBtn.addEventListener('keydown', function (ev) {
                                    if (ev.key === 'Enter' || ev.key === ' ') {
                                        ev.stopPropagation();
                                    }
                                });
                            });

                            Array.prototype.forEach.call(epContainer.querySelectorAll('[data-ep-id]'), function (row) {
                                var triggerEp = function (ev) {
                                    if (ev && ev.target && ev.target.closest && ev.target.closest('button')) {
                                        return;
                                    }
                                    var epId = row.getAttribute('data-ep-id');
                                    var epObj = epMap[epId] || epId;
                                    var epSel = buildLaunchTrackSelection(typeof epObj === 'object' ? epObj : { Id: epId });
                                    closeModal(true);
                                    playItemImmediately(
                                        epObj,
                                        epSel.audioIndex,
                                        epSel.subtitleIndex,
                                        null,
                                        epSel.mediaSourceId ? { mediaSourceId: epSel.mediaSourceId } : null
                                    );
                                };
                                row.addEventListener('click', triggerEp);
                                row.addEventListener('keydown', function (ev) {
                                    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === row) {
                                        ev.preventDefault();
                                        triggerEp(ev);
                                    }
                                });
                            });

                            if (restoreFocusEpId) {
                                var focusBtn = epContainer.querySelector('[data-ep-watched-id="' + cssEscape(restoreFocusEpId) + '"]');
                                if (focusBtn) {
                                    try { focusBtn.focus({ preventScroll: true }); } catch (eFoc) {}
                                }
                            }
                        }
                        renderSeasonEpisodes();
                    })
                    .catch(function () {
                        if (epContainer) {
                            epContainer.innerHTML = '';
                        }
                    });
            }
        }

        // If Live TV Channel or airing Program, load upcoming EPG schedule + active DVR timers for this channel
        var schedChannelId = item.Type === 'TvChannel' ? item.Id : (item.Type === 'Program' ? item.ChannelId : '');
        if (schedChannelId && auth.userId) {
            var schedContainer = qModal('#streamflix-detail-episodes-section');
            if (schedContainer) {
                var pSchedProgs = apiFetch('/LiveTv/Programs?ChannelIds=' + encodeURIComponent(schedChannelId) + '&userId=' + encodeURIComponent(auth.userId) + '&HasAired=false&Limit=8&Fields=Overview')
                    .catch(function () { return { Items: [] }; });
                var pSchedTimers = apiFetch('/LiveTv/Timers')
                    .catch(function () { return { Items: [] }; });

                Promise.all([pSchedProgs, pSchedTimers])
                    .then(function (sArr) {
                        var progs = (sArr[0] && Array.isArray(sArr[0].Items)) ? sArr[0].Items : [];
                        var timers = (sArr[1] && Array.isArray(sArr[1].Items)) ? sArr[1].Items : [];
                        if (!modalBackdrop.parentNode || modalClosed) {
                            return;
                        }
                        var timerByProg = {};
                        timers.forEach(function (tm) {
                            if (tm && tm.Id && tm.ProgramId && String(tm.Status || '').toLowerCase() !== 'cancelled') {
                                timerByProg[normalizeGuid(tm.ProgramId)] = String(tm.Id);
                            }
                        });
                        if (recordableProgram && recordableProgram.Id && timerByProg[normalizeGuid(recordableProgram.Id)] && !recordableProgram.TimerId) {
                            recordableProgram.TimerId = timerByProg[normalizeGuid(recordableProgram.Id)];
                            if (recordModalBtn) {
                                recordModalBtn.classList.add('is-recording');
                                recordModalBtn.innerHTML = iconLabel('recordDot', 'Scheduled');
                                recordModalBtn.title = 'Cancel scheduled DVR recording';
                            }
                        }
                        if (!progs.length) {
                            return;
                        }
                        var nowMs = Date.now();
                        var rows = progs.map(function (pr, pIdx) {
                            if (pr && pr.Id && !pr.TimerId && timerByProg[normalizeGuid(pr.Id)]) {
                                pr.TimerId = timerByProg[normalizeGuid(pr.Id)];
                            }
                            var sMs = pr.StartDate ? Date.parse(pr.StartDate) : NaN;
                            var eMs = pr.EndDate ? Date.parse(pr.EndDate) : NaN;
                            var airing = !isNaN(sMs) && !isNaN(eMs) && nowMs >= sMs && nowMs < eMs;
                            var hasRec = Boolean(resolveProgramTimerId(pr));
                            var tWin = formatShortProgTime(pr);
                            return ''
                                + '<div class="bfx-ltv-sched-row' + (airing ? ' is-airing' : '') + '">'
                                + '  <div class="bfx-ltv-sched-time">'
                                + (airing ? '<span class="bfx-ltv-live-dot"></span><span>LIVE</span>' : ('<span>' + escapeHtml(tWin || 'Upcoming') + '</span>'))
                                + '  </div>'
                                + '  <div class="bfx-ltv-sched-main">'
                                + '    <div class="bfx-ltv-sched-title">' + escapeHtml(pr.Name || 'Program') + (pr.EpisodeTitle ? (' <span class="bfx-ltv-sched-ep">· ' + escapeHtml(pr.EpisodeTitle) + '</span>') : '') + '</div>'
                                + (airing && tWin ? ('    <div class="bfx-ltv-sched-sub">' + escapeHtml(tWin) + '</div>') : '')
                                + (pr.Overview ? ('    <div class="bfx-ltv-sched-desc">' + escapeHtml(pr.Overview) + '</div>') : '')
                                + '  </div>'
                                + (pr && pr.Id && canManageDvr
                                    ? ('  <button type="button" class="streamflix-ghost-btn bfx-sched-rec-btn bfx-dvr-record-btn' + (hasRec ? ' is-recording' : '') + '" data-sched-rec-idx="' + pIdx + '" title="' + (hasRec ? 'Cancel scheduled recording' : 'Record this program') + '">' + icon('recordDot') + '<span>' + (hasRec ? 'REC' : 'Record') + '</span></button>')
                                    : '')
                                + '</div>';
                        }).join('');
                        schedContainer.innerHTML = ''
                            + '<h3 class="streamflix-detail-h3" style="margin-bottom:12px;">Schedule</h3>'
                            + '<div class="bfx-ltv-sched-list">' + rows + '</div>';
                        Array.prototype.forEach.call(schedContainer.querySelectorAll('button[data-sched-rec-idx]'), function (rBtn) {
                            rBtn.addEventListener('click', function (ev) {
                                ev.preventDefault();
                                ev.stopPropagation();
                                var idx = parseInt(rBtn.getAttribute('data-sched-rec-idx'), 10);
                                if (!isNaN(idx) && progs[idx]) {
                                    toggleProgramDvrTimer(progs[idx], rBtn, true);
                                }
                            });
                        });
                    })
                    .catch(function () {});
            }
        }

        // Load Similar Titles ("More Like This")
        if (auth.userId && !isLiveTvItem) {
            var simTargetId = (item.Type === 'Episode' && item.SeriesId) ? item.SeriesId : item.Id;
            var simContainer = qModal('#streamflix-detail-similar-section');
            if (simContainer) {
                apiFetch('/Items/' + encodeURIComponent(simTargetId) + '/Similar?userId=' + encodeURIComponent(auth.userId) + '&Limit=8&Fields=Overview,Genres,Container,MediaStreams', { epochScope: 'modal' })
                    .then(function (res) {
                        var sims = (res && res.Items) || [];
                        if (!sims.length || !modalBackdrop.parentNode || modalClosed) {
                            return;
                        }
                        safeRenderBoundary('detail-modal:similar', function () {
                            var cards = sims.map(buildPosterCardHtml).join('');
                            simContainer.innerHTML = ''
                                + '<h3 class="streamflix-detail-h3">' + escapeHtml(sfT('more_like_this')) + '</h3>'
                                + '<div class="streamflix-grid streamflix-detail-grid">' + cards + '</div>';
                            bindInteractiveCardsInContainer(simContainer, sims, function () {
                                closeModal(true);
                            });
                        });
                    })
                    .catch(function () {});
            }
        }
    }
