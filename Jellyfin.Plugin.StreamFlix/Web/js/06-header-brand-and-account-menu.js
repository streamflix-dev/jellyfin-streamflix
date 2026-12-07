/* StreamFlix Client (06/14) — Custom Brand Wordmark, Quick Connect & Account Menu */
    /* ----------------------------------------------------------------------
       5. Merged Top-Right Profile & Account Dropdown Menu + STREAMFLIX Brand
       ---------------------------------------------------------------------- */
    function isAdminConfigRoute() {
        // Keep in sync with isAdminRouteHash() so native admin pages
        // (Dashboard, plugin config, Metadata Manager, and classic dashboard subpages) render untouched without StreamFlix chrome.
        var h = (window.location.hash || '').toLowerCase();
        if (h.indexOf('configurationpage') !== -1
            || h.indexOf('dashboard') !== -1
            || h.indexOf('#/metadata') === 0
            || h.indexOf('#!/metadata') === 0
            || /^#!?\/(useredit|userprofiles|usernew|userlibraryaccess|userparentalcontrol|userpassword|librarydisplay|encodingsettings|playbackconfiguration|streaming|devices|apikeys|log|networking|scheduledtasks|notificationsettings|dlna)\b/.test(h)) {
            return true;
        }
        return Boolean(document.body && document.body.classList && document.body.classList.contains('dashboardDocument'));
    }

    function setCinemaHubEnabled(nextEnabled, silent) {
        var enabled = Boolean(nextEnabled);
        state.cinemaHubEnabled = enabled;
        saveJson(CINEMA_HUB_PREF_KEY, enabled);
        if (document.body) {
            document.body.classList.toggle('bfx-classic-home', !enabled);
        }
        var existingHub = document.getElementById('streamflix-cinema-hub');
        if (!enabled && existingHub && existingHub.parentNode) {
            existingHub.parentNode.removeChild(existingHub);
            document.body.classList.remove('streamflix-hub-filtered', 'streamflix-hub-active');
        } else if (enabled && isOnHomeRoute()) {
            ensureCinemaHubMounted();
        }
        if (!silent) {
            showToast(getBrandName() + ' Home ' + (enabled ? 'enabled' : 'disabled') + '.', 'info');
        }
        return enabled;
    }

    function hideRedundantJellyfinAvatarIcon() {
        try {
            var adminRoute = isAdminConfigRoute();
            if (document.body) {
                document.body.classList.toggle('bfx-admin-route', adminRoute);
                document.body.classList.toggle('bfx-classic-home', state.cinemaHubEnabled === false);
            }
            if (typeof applyVisualPresetAndDensity === 'function') {
                applyVisualPresetAndDensity();
            }

            // Tag native Jellyfin top-left hamburger / drawer buttons so CSS hides them cleanly on StreamFlix views
            // while keeping them functional on Dashboard / Classic Jellyfin routes.
            var drawerSelectors = document.querySelectorAll(
                '.skinHeader:not(.osdHeader) .mainDrawerButton, '
                + '.skinHeader:not(.osdHeader) .barsMenuButton, '
                + '.skinHeader:not(.osdHeader) .headerMenuButton, '
                + '.skinHeader:not(.osdHeader) .material-icons.menu, '
                + '.MuiToolbar-root [data-testid="MenuIcon"], '
                + '.MuiToolbar-root button[title="Menu"], '
                + '.MuiToolbar-root button[aria-label="Menu"], '
                + '.MuiToolbar-root button[aria-label="Open navigation"], '
                + '.MuiToolbar-root button[aria-label="open drawer"]'
            );
            for (var d = 0; d < drawerSelectors.length; d++) {
                var dNode = drawerSelectors[d];
                var dBtn = dNode.closest ? (dNode.closest('button, a, [role="button"]') || dNode) : dNode;
                if (
                    dBtn
                    && dBtn.id !== 'streamflix-header-profile-btn'
                    && dBtn.getAttribute('data-streamflix-corner-brand') !== 'true'
                    && !(dBtn.closest && dBtn.closest('#streamflix-account-dropdown, #streamflix-overlay-root, .osdHeader'))
                ) {
                    if (dBtn.getAttribute('data-bfx-drawer-btn') !== '1') {
                        dBtn.setAttribute('data-bfx-drawer-btn', '1');
                    }
                }
            }

            var redundant = document.querySelectorAll(
                '.MuiToolbar-root .MuiAvatar-root, '
                + '.skinHeader .headerUserButton, '
                + '.skinHeader .headerSearchButton, '
                + '.skinHeader .headerTabs, '
                + '.skinHeader .sectionTabs, '
                + '.MuiToolbar-root a[href*="mypreferencesmenu"], '
                + '.skinHeader a[href*="mypreferencesmenu"], '
                + '.MuiToolbar-root a[href*="search"], '
                + '.skinHeader a[href*="search"], '
                + '.MuiToolbar-root button[title="Search"], '
                + '.MuiToolbar-root button[aria-label="Search"], '
                + '.skinHeader button[title="Search"], '
                + '.skinHeader button[aria-label="Search"], '
                + '.MuiToolbar-root [data-testid="SearchIcon"], '
                + '.MuiToolbar-root a[href*="tab="], '
                + '.MuiToolbar-root a[href*="#/movies"], '
                + '.MuiToolbar-root a[href*="#/tv"], '
                + '.MuiToolbar-root a[href*="#/list"], '
                + '.MuiToolbar-root a[href*="#/boxsets"], '
                + '.MuiToolbar-root button[aria-controls="user-views-menu"], '
                + '.MuiToolbar-root .MuiStack-root > :not(:first-child):not([data-streamflix-corner-brand="true"])'
            );
            for (var i = 0; i < redundant.length; i++) {
                var el = redundant[i];
                if (el.getAttribute && el.getAttribute('data-streamflix-corner-brand') === 'true') {
                    continue;
                }
                if (el.classList && (el.classList.contains('headerTabs') || el.classList.contains('sectionTabs'))) {
                    el.style.setProperty('display', 'none', 'important');
                    continue;
                }
                var btn = el.closest ? (el.closest('button') || el.closest('a') || el) : el;
                if (btn && btn.id !== 'streamflix-header-profile-btn' && btn.getAttribute('data-streamflix-corner-brand') !== 'true') {
                    btn.style.setProperty('display', 'none', 'important');
                }
            }
        } catch (e) {}
    }

    function isVideoPlayerActive() {
        var h = (window.location.hash || '').toLowerCase();
        if (h.indexOf('#/video') === 0 || h.indexOf('#!/video') === 0) {
            return true;
        }
        if (document.querySelector('#videoOsdPage:not(.hide)')) {
            return true;
        }
        var topPlayer = document.querySelector('.videoPlayerContainer.videoPlayerContainer-onTop:not(.hide):not(.backdropPlayerContainer)');
        if (topPlayer && topPlayer.offsetWidth > 100 && topPlayer.offsetHeight > 100) {
            return true;
        }
        // Non-onTop HTML5 video counts only in native fullscreen or as foreground playback (excludes Theme Videos / background browsing)
        var htmlVideo = document.querySelector('.videoPlayerContainer:not(.hide):not(.backdropPlayerContainer) video.htmlvideoplayer');
        if (!htmlVideo || htmlVideo.offsetWidth <= 100 || htmlVideo.offsetHeight <= 100) {
            return false;
        }
        var container = htmlVideo.closest ? htmlVideo.closest('.videoPlayerContainer') : null;
        var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (htmlVideo.webkitDisplayingFullscreen || (fsEl && (fsEl === htmlVideo || (container && container.contains(fsEl))))) {
            return true;
        }
        return !htmlVideo.paused && !htmlVideo.ended && htmlVideo.readyState >= 2 &&
            !document.querySelector('.mainAnimatedPages > .page:not(.hide):not(#videoOsdPage)') &&
            !document.querySelector('.backgroundContainer.withBackdrop');
    }

    function neutralizeConflictingBrandingCss() {
        try {
            // 1. Only neutralize legacy JellyFlix Custom CSS in #cssBranding if it does NOT contain our STREAMFLIX stylesheet.
            var brandingStyle = document.getElementById('cssBranding');
            if (brandingStyle && brandingStyle.textContent) {
                var bTxt = brandingStyle.textContent;
                if (bTxt.toLowerCase().indexOf('jellyflix') !== -1 && bTxt.indexOf('STREAMFLIX') === -1) {
                    brandingStyle.textContent = '';
                }
            }
            var allStyles = document.querySelectorAll('style, link[rel="stylesheet"]');
            for (var i = 0; i < allStyles.length; i++) {
                var el = allStyles[i];
                var href = (el.getAttribute && el.getAttribute('href')) || '';
                var txt = el.textContent || '';
                if (href.toLowerCase().indexOf('jellyflix') !== -1
                    || (txt.toLowerCase().indexOf('jellyflix') !== -1 && txt.indexOf('STREAMFLIX') === -1)) {
                    if (el.tagName === 'STYLE') {
                        el.textContent = '';
                    } else if (el.parentNode) {
                        el.parentNode.removeChild(el);
                    }
                }
            }

            // 2. Ensure our stylesheet is present, cache-busted by assetVersion, and placed at the end of <head> so it wins the CSS cascade
            var assetVer = (state.config && state.config.assetVersion) || VERSION;
            var wantedLinkId = 'streamflix-live-styles-' + String(assetVer).replace(/[^a-zA-Z0-9_.-]/g, '_');
            if (document.head && !document.getElementById(wantedLinkId)) {
                Array.prototype.forEach.call(document.querySelectorAll('link[id^="streamflix-live-styles-"]'), function (oldLink) {
                    if (oldLink.parentNode) {
                        oldLink.parentNode.removeChild(oldLink);
                    }
                });
                var liveLink = document.createElement('link');
                liveLink.id = wantedLinkId;
                liveLink.rel = 'stylesheet';
                liveLink.href = apiBase() + '/StreamFlix/ClientStyles?v=' + encodeURIComponent(assetVer);
                document.head.appendChild(liveLink);
            }
        } catch (e) {}
    }

    var DETAIL_KICKER_TYPES = {
        Movie: 'FILM', Series: 'SERIES', Episode: 'EPISODE', Season: 'SEASON', BoxSet: 'COLLECTION',
        Person: 'PERSON', MusicArtist: 'ARTIST', MusicAlbum: 'ALBUM', Audio: 'AUDIO', Playlist: 'PLAYLIST',
        Program: 'PROGRAM', TvChannel: 'LIVE TV', Recording: 'RECORDING', Book: 'BOOK', Trailer: 'TRAILER', MusicVideo: 'MUSIC VIDEO'
    };
    var DETAIL_BACKDROP_FALLBACK = 'radial-gradient(circle at 75% 25%, rgba(229, 9, 20, 0.25) 0%, rgba(24, 24, 24, 0.95) 70%)';

    // Only confirmed widescreen artwork may replace the #itemBackdrop gradient (no portrait Person/Book headshots or 404 Primary fallbacks)
    function itemHasWidescreenArt(item) {
        if (!item || item.Type === 'Person' || item.Type === 'Book') {
            return false;
        }
        var tags = item.ImageTags || {};
        var cp = item.CurrentProgram;
        return (Array.isArray(item.BackdropImageTags) && item.BackdropImageTags.length > 0)
            || Boolean(item.ParentBackdropItemId)
            || Boolean(tags.Thumb)
            || ((item.Type === 'Episode' || item.Type === 'Program') && Boolean(tags.Primary))
            || Boolean(cp && ((cp.BackdropImageTags && cp.BackdropImageTags.length) || (cp.ImageTags && (cp.ImageTags.Thumb || cp.ImageTags.Primary))));
    }

    // Recompute the brand kicker every pass so live customBrandName changes apply without navigation
    function syncDetailKicker(nameEl) {
        if (!nameEl) {
            return;
        }
        var brandName = (typeof getBrandLogoText === 'function' && getBrandLogoText()) || 'STREAMFLIX';
        var wantedKicker = brandName + '   ' + (nameEl.getAttribute('data-bfx-kicker-type') || 'FEATURE');
        if (nameEl.getAttribute('data-bfx-kicker') !== wantedKicker) {
            nameEl.setAttribute('data-bfx-kicker', wantedKicker);
        }
    }

    // Jellyfin hardcodes data-action="resume" on .btnPlay and only toggles .btnReplay for resumable items
    function syncDetailPlayButtonLabels(detailPage) {
        if (!detailPage) {
            return;
        }
        var dupLabels = detailPage.querySelectorAll('.streamflix-play-label');
        for (var i = 0; i < dupLabels.length; i++) {
            if (dupLabels[i].parentNode) {
                dupLabels[i].parentNode.removeChild(dupLabels[i]);
            }
        }
        var hasReplay = Boolean(detailPage.querySelector('.mainDetailButtons .btnReplay'));
        var replayVisible = Boolean(detailPage.querySelector('.mainDetailButtons .btnReplay:not(.hide)'));
        var playBtns = detailPage.querySelectorAll('.mainDetailButtons .btnPlay:not(.hide), .mainDetailButtons .btnResume:not(.hide)');
        for (var pi = 0; pi < playBtns.length; pi++) {
            var pb = playBtns[pi];
            var contentWrap = pb.querySelector('.detailButton-content') || pb;
            var isResumeBtn = pb.classList.contains('btnResume')
                || (hasReplay ? replayVisible : String(pb.getAttribute('data-action') || '').toLowerCase() === 'resume');
            var wantedLabel = typeof sfT === 'function' ? sfT(isResumeBtn ? 'resume' : 'play') : (isResumeBtn ? 'Resume' : 'Play');
            var existingText = contentWrap.querySelector('.detailButton-text');
            if (!existingText) {
                var lblSpan = document.createElement('span');
                lblSpan.className = 'detailButton-text bfx-detail-play-text';
                lblSpan.textContent = wantedLabel;
                contentWrap.appendChild(lblSpan);
            } else if (existingText.classList.contains('bfx-detail-play-text') && existingText.textContent !== wantedLabel) {
                existingText.textContent = wantedLabel;
            }
        }
    }

    function enhanceItemDetailPage() {
        try {
            if (isVideoPlayerActive()) {
                document.body.classList.remove('streamflix-on-details-page');
                return;
            }
            var h = (window.location.hash || '');
            var detailPage = document.querySelector('#itemDetailPage:not(.hide)');
            var onDetails = h.indexOf('details') !== -1 || Boolean(detailPage);
            document.body.classList.toggle('streamflix-on-details-page', onDetails);
            if (!onDetails) {
                return;
            }

            if (detailPage && detailPage.classList.contains('noBackdrop')) {
                detailPage.classList.remove('noBackdrop');
            }

            var idMatch = h.match(/[?&]id=([a-f0-9-]+)/i);
            var itemId = idMatch ? idMatch[1] : null;

            // Inject top-right '✕' close button inside #itemDetailPage so it behaves identically to 'The Devil Wears Prada 2' card
            if (detailPage && !document.getElementById('streamflix-detail-page-close')) {
                var closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.id = 'streamflix-detail-page-close';
                closeBtn.className = 'streamflix-detail-close';
                closeBtn.title = 'Close';
                closeBtn.innerHTML = icon('close');
                closeBtn.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (window.history.length > 1) {
                        window.history.back();
                    } else {
                        window.location.hash = '#/home';
                    }
                });
                detailPage.appendChild(closeBtn);
            }

            // Brand kicker: reset the item type on navigation, then always resync against the live brand name
            var nameContainerEl = detailPage ? detailPage.querySelector('.nameContainer') : null;
            if (nameContainerEl && nameContainerEl.getAttribute('data-bfx-kicker-item') !== (itemId || '')) {
                nameContainerEl.setAttribute('data-bfx-kicker-item', itemId || '');
                nameContainerEl.setAttribute('data-bfx-kicker-type', 'FEATURE');
            }
            syncDetailKicker(nameContainerEl);

            // Clear stale artwork on navigation; only confirmed widescreen art replaces the gradient fallback
            var backdropEl = document.getElementById('itemBackdrop');
            if (backdropEl && backdropEl.getAttribute('data-streamflix-item-id') !== (itemId || '')) {
                backdropEl.setAttribute('data-streamflix-item-id', itemId || '');
                backdropEl.style.backgroundImage = '';
                backdropEl.classList.remove('noBackdrop', 'hide');
                if (itemId) {
                    fetchFullItemDetails(itemId).then(function (fullItem) {
                        if (!fullItem) {
                            return;
                        }
                        var curPage = document.querySelector('#itemDetailPage:not(.hide)');
                        var curNameCont = curPage ? curPage.querySelector('.nameContainer') : null;
                        if (curNameCont && curNameCont.getAttribute('data-bfx-kicker-item') === itemId) {
                            curNameCont.setAttribute('data-bfx-kicker-type', DETAIL_KICKER_TYPES[fullItem.Type] || 'FEATURE');
                            syncDetailKicker(curNameCont);
                        }
                        syncDetailPlayButtonLabels(curPage);
                        var bestBg = itemHasWidescreenArt(fullItem) ? safeCssUrl(getItemBackdropUrl(fullItem, 1920)) : '';
                        var curBackdropEl = document.getElementById('itemBackdrop');
                        if (bestBg && curBackdropEl && curBackdropEl.getAttribute('data-streamflix-item-id') === itemId) {
                            curBackdropEl.style.backgroundImage = 'url("' + bestBg + '"), ' + DETAIL_BACKDROP_FALLBACK;
                            curBackdropEl.classList.remove('noBackdrop', 'hide');
                        }
                    }).catch(function () {});
                }
            }

            if (detailPage) {
                syncDetailPlayButtonLabels(detailPage);
                // Watched toggles only flip .btnReplay classes (not observed by the childList MutationObserver), so resync after the server round-trip
                if (!detailPage.hasAttribute('data-bfx-playstate-bound')) {
                    detailPage.setAttribute('data-bfx-playstate-bound', '1');
                    detailPage.addEventListener('click', function (ev) {
                        if (ev.target && ev.target.closest && ev.target.closest('.btnPlaystate')) {
                            var resync = function () { syncDetailPlayButtonLabels(document.querySelector('#itemDetailPage:not(.hide)')); };
                            setTimeout(resync, 350);
                            setTimeout(resync, 900);
                        }
                    });
                }
            }
        } catch (e) {}
    }

    /* Jellyfin Quick Connect: authorize another device (TV, phone, app) with the code it displays */
    function openQuickConnectModal() {
        var active = state.activeProfile || {};
        var len = 6;
        var boxesHtml = '';
        for (var i = 0; i < len; i++) {
            boxesHtml += '<span class="streamflix-pin-box"></span>';
        }
        var m = openModal(''
            + '<div class="streamflix-qc-badge">' + icon('tv') + '</div>'
            + '<h2>Quick Connect</h2>'
            + '<p class="streamflix-modal-text">On your TV or other device, choose <strong>Quick Connect</strong> on the Jellyfin sign-in screen and enter the code it shows. It will sign in as <strong>' + escapeHtml(active.name || 'this profile') + '</strong>.</p>'
            + '<label class="streamflix-pin-pad streamflix-qc-pad">'
            + '  <input type="text" class="streamflix-pin-input streamflix-qc-input" inputmode="numeric" autocomplete="one-time-code" maxlength="' + len + '" aria-label="Quick Connect code" />'
            + '  <span class="streamflix-pin-boxes">' + boxesHtml + '</span>'
            + '</label>'
            + '<div class="streamflix-pin-msg" aria-live="assertive"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-center">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">Cancel</button>'
            + '  <button type="button" class="streamflix-btn-primary" data-act="ok" disabled>Connect</button>'
            + '</div>', { className: 'streamflix-modal-pin streamflix-modal-qc' });

        var input = m.modal.querySelector('.streamflix-qc-input');
        var boxEls = m.modal.querySelectorAll('.streamflix-pin-box');
        var msg = m.modal.querySelector('.streamflix-pin-msg');
        var okBtn = m.modal.querySelector('[data-act="ok"]');
        var busy = false;

        function paint() {
            var v = input.value;
            var focused = document.activeElement === input;
            for (var k = 0; k < boxEls.length; k++) {
                boxEls[k].textContent = v.charAt(k) || '';
                boxEls[k].classList.toggle('filled', k < v.length);
                boxEls[k].classList.toggle('active', focused && k === Math.min(v.length, len - 1));
            }
            okBtn.disabled = busy || input.disabled || v.length < len;
        }

        function fail(text) {
            msg.textContent = text;
            m.modal.classList.remove('streamflix-shake');
            void m.modal.offsetWidth;
            m.modal.classList.add('streamflix-shake');
            try { input.focus(); input.select(); } catch (e) {}
            paint();
        }

        function submit() {
            var code = input.value;
            if (busy || code.length < len) {
                return;
            }
            busy = true;
            m.modal.classList.add('streamflix-busy');
            msg.textContent = '';
            paint();
            apiFetch('/QuickConnect/Authorize?code=' + encodeURIComponent(code), { method: 'POST' }).then(function () {
                busy = false;
                m.modal.classList.remove('streamflix-busy');
                m.modal.innerHTML = ''
                    + '<div class="streamflix-qc-badge streamflix-qc-success">' + icon('check') + '</div>'
                    + '<h2>Device connected</h2>'
                    + '<p class="streamflix-modal-text">Your device is now signed in as <strong>' + escapeHtml(active.name || 'this profile') + '</strong>.</p>'
                    + '<div class="streamflix-modal-actions streamflix-modal-actions-center"><button type="button" class="streamflix-btn-primary" data-act="done">Done</button></div>';
                m.modal.querySelector('[data-act="done"]').addEventListener('click', function () { m.close(true); });
                setTimeout(function () { m.close(true); }, 2600);
            }).catch(function (err) {
                busy = false;
                m.modal.classList.remove('streamflix-busy');
                var status = err && err.status;
                if (status === 404 || status === 400) {
                    fail('That code wasn\'t found or has expired. Check the code on your device and try again.');
                } else if (status === 401 || status === 403) {
                    fail('Quick Connect isn\'t available. An administrator can turn it on in Dashboard → General.');
                } else {
                    fail((err && err.message) || 'Couldn\'t connect the device. Please try again.');
                }
            });
        }

        input.addEventListener('input', function () {
            input.value = input.value.replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, len);
            if (msg.textContent && !busy && !input.disabled) {
                msg.textContent = '';
            }
            paint();
            if (input.value.length === len) {
                submit();
            }
        });
        input.addEventListener('focus', paint);
        input.addEventListener('blur', paint);
        input.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') {
                submit();
            }
        });
        okBtn.addEventListener('click', submit);
        m.modal.querySelector('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });

        apiFetch('/QuickConnect/Enabled').then(function (enabled) {
            if (enabled === false || enabled === 'false') {
                input.disabled = true;
                msg.textContent = 'Quick Connect is turned off on this server. An administrator can enable it in Dashboard → General.';
                paint();
            }
        }).catch(function () {});

        setTimeout(function () {
            try { input.focus(); } catch (e) {}
            paint();
        }, 40);
        return m;
    }

    /* Client Settings bridge for Jellyfin Mobile (Android / iOS), Jellyfin Media Player & Phone Web/PWA */
    function hasNativeClientSettingsBridge() {
        try {
            if (window.NativeShell && typeof window.NativeShell.openClientSettings === 'function') {
                return true;
            }
            if (window.NativeInterface && typeof window.NativeInterface.openClientSettings === 'function') {
                return true;
            }
            var nativeBtn = document.querySelector(
                '#myPreferencesMenuPage .clientSettings:not(.hide), '
                + '#myPreferencesMenuPage .lnkClientSettings:not(.hide), '
                + '.mainDrawer .clientSettings:not(.hide), '
                + '.MuiDrawer-root .clientSettings:not(.hide)'
            );
            if (nativeBtn && !nativeBtn.getAttribute('data-bfx-synth-client')) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function shouldShowClientSettingsAction() {
        if (hasNativeClientSettingsBridge()) {
            return true;
        }
        var isPhone = Boolean(document.body && document.body.classList.contains('bfx-phone-mode'));
        if (!isPhone && window.matchMedia) {
            try {
                isPhone = window.matchMedia('(max-width: 640px)').matches
                    && !(document.body && document.body.classList.contains('bfx-tv-mode'))
                    && !(document.documentElement && document.documentElement.classList.contains('layout-tv'));
            } catch (e) {}
        }
        return isPhone;
    }

    function openWebClientSettingsModal() {
        var active = state.activeProfile || {};
        var brand = escapeHtml(getBrandName());
        var uid = getActiveUserId() || active.jellyfinUserId || '';
        var uidSuffix = uid ? ('?userId=' + encodeURIComponent(uid)) : '';
        var hubOn = state.cinemaHubEnabled !== false;
        var canSelectServer = Boolean(
            (window.NativeShell && typeof window.NativeShell.selectServer === 'function')
            || document.querySelector('#myPreferencesMenuPage .btnSelectServer:not(.hide), #myPreferencesMenuPage .selectServer:not(.hide)')
        );

        var m = openModal(''
            + '<div class="bfx-cs-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('smartphone') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>Client Settings</h2>'
            + '    <p class="streamflix-modal-text">Player, streaming &amp; display options for this device.</p>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-cs-list">'
            + '  <button type="button" class="bfx-cs-row is-toggle" data-cs-act="toggle-hub" role="switch" aria-checked="' + (hubOn ? 'true' : 'false') + '">'
            + '    <span class="bfx-cs-row-ico is-brand">' + icon('home') + '</span>'
            + '    <span class="bfx-cs-row-body">'
            + '      <span class="bfx-cs-row-title">' + brand + ' Home on This Device</span>'
            + '      <span class="bfx-cs-row-sub">Billboard hero, Top 10 &amp; personalized rows</span>'
            + '    </span>'
            + '    <span class="bfx-switch' + (hubOn ? ' on' : '') + '" data-cs-hub-switch="1"><i></i></span>'
            + '  </button>'
            + '  <button type="button" class="bfx-cs-row" data-cs-act="customize-nav">'
            + '    <span class="bfx-cs-row-ico is-disp">' + icon('sliders') + '</span>'
            + '    <span class="bfx-cs-row-body">'
            + '      <span class="bfx-cs-row-title">Appearance, Navigation &amp; Home Layout</span>'
            + '      <span class="bfx-cs-row-sub">Visual theme preset, card size, tabs &amp; Home row order</span>'
            + '    </span>'
            + '    <span class="bfx-cs-row-chev">' + icon('chevronRight') + '</span>'
            + '  </button>'
            + '  <button type="button" class="bfx-cs-row" data-cs-href="#/mypreferencesplayback.html' + escapeHtml(uidSuffix) + '">'
            + '    <span class="bfx-cs-row-ico is-play">' + icon('play') + '</span>'
            + '    <span class="bfx-cs-row-body">'
            + '      <span class="bfx-cs-row-title">Playback &amp; Streaming Quality</span>'
            + '      <span class="bfx-cs-row-sub">Video bitrate, audio track preference &amp; autoplay</span>'
            + '    </span>'
            + '    <span class="bfx-cs-row-chev">' + icon('chevronRight') + '</span>'
            + '  </button>'
            + '  <button type="button" class="bfx-cs-row" data-cs-href="#/mypreferencessubtitles.html' + escapeHtml(uidSuffix) + '">'
            + '    <span class="bfx-cs-row-ico is-sub">' + icon('subtitles') + '</span>'
            + '    <span class="bfx-cs-row-body">'
            + '      <span class="bfx-cs-row-title">Subtitles &amp; Captions</span>'
            + '      <span class="bfx-cs-row-sub">Subtitle language, burn-in &amp; caption size</span>'
            + '    </span>'
            + '    <span class="bfx-cs-row-chev">' + icon('chevronRight') + '</span>'
            + '  </button>'
            + '  <button type="button" class="bfx-cs-row" data-cs-href="#/mypreferencesdisplay.html' + escapeHtml(uidSuffix) + '">'
            + '    <span class="bfx-cs-row-ico is-disp">' + icon('tv') + '</span>'
            + '    <span class="bfx-cs-row-body">'
            + '      <span class="bfx-cs-row-title">Display &amp; Appearance</span>'
            + '      <span class="bfx-cs-row-sub">Language, date format &amp; browsing layout</span>'
            + '    </span>'
            + '    <span class="bfx-cs-row-chev">' + icon('chevronRight') + '</span>'
            + '  </button>'
            + (canSelectServer
                ? ('  <button type="button" class="bfx-cs-row" data-cs-act="select-server">'
                    + '    <span class="bfx-cs-row-ico is-srv">' + icon('gear') + '</span>'
                    + '    <span class="bfx-cs-row-body">'
                    + '      <span class="bfx-cs-row-title">Select Server</span>'
                    + '      <span class="bfx-cs-row-sub">Switch or manage connected Jellyfin servers</span>'
                    + '    </span>'
                    + '    <span class="bfx-cs-row-chev">' + icon('chevronRight') + '</span>'
                    + '  </button>')
                : '')
            + '</div>'
            + '<div class="streamflix-modal-actions">'
            + '  <button type="button" class="streamflix-ghost-btn" data-cs-act="done">Done</button>'
            + '</div>', { className: 'bfx-client-settings-modal' });

        var hubBtn = m.modal.querySelector('[data-cs-act="toggle-hub"]');
        if (hubBtn) {
            hubBtn.addEventListener('click', function () {
                var next = !Boolean(state.cinemaHubEnabled !== false);
                setCinemaHubEnabled(next, false);
                hubBtn.setAttribute('aria-checked', next ? 'true' : 'false');
                var sw = hubBtn.querySelector('[data-cs-hub-switch="1"]');
                if (sw) {
                    sw.classList.toggle('on', next);
                }
            });
        }
        var navCustBtn = m.modal.querySelector('[data-cs-act="customize-nav"]');
        if (navCustBtn) {
            navCustBtn.addEventListener('click', function () {
                m.close(true);
                if (typeof openNavCustomizeModal === 'function') {
                    openNavCustomizeModal();
                }
            });
        }
        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-cs-href]'), function (btn) {
            btn.addEventListener('click', function () {
                var targetHref = btn.getAttribute('data-cs-href');
                m.close(true);
                if (targetHref) {
                    window.location.hash = targetHref;
                }
            });
        });
        var srvBtn = m.modal.querySelector('[data-cs-act="select-server"]');
        if (srvBtn) {
            srvBtn.addEventListener('click', function () {
                m.close(true);
                try {
                    if (window.NativeShell && typeof window.NativeShell.selectServer === 'function') {
                        window.NativeShell.selectServer();
                        return;
                    }
                    var nativeSrv = document.querySelector('#myPreferencesMenuPage .btnSelectServer:not(.hide), #myPreferencesMenuPage .selectServer:not(.hide)');
                    if (nativeSrv) {
                        nativeSrv.click();
                    }
                } catch (e) {}
            });
        }
        var doneBtn = m.modal.querySelector('[data-cs-act="done"]');
        if (doneBtn) {
            doneBtn.addEventListener('click', function () {
                m.close(false);
            });
        }
        return m;
    }

    function openClientSettingsAction() {
        try {
            if (window.NativeShell && typeof window.NativeShell.openClientSettings === 'function') {
                window.NativeShell.openClientSettings();
                return;
            }
            if (window.NativeInterface && typeof window.NativeInterface.openClientSettings === 'function') {
                window.NativeInterface.openClientSettings();
                return;
            }
            var nativeBtn = document.querySelector(
                '#myPreferencesMenuPage .clientSettings:not(.hide), '
                + '#myPreferencesMenuPage .lnkClientSettings:not(.hide), '
                + '.mainDrawer .clientSettings:not(.hide), '
                + '.MuiDrawer-root .clientSettings:not(.hide)'
            );
            if (nativeBtn && !nativeBtn.getAttribute('data-bfx-synth-client')) {
                var linkOrBtn = nativeBtn.matches('a, button') ? nativeBtn : (nativeBtn.querySelector('a, button') || nativeBtn);
                linkOrBtn.click();
                return;
            }
        } catch (e) {}
        openWebClientSettingsModal();
    }

    /* Jellyfin's Cast ("Play on") and SyncPlay header buttons are tucked out of sight (see CSS) and
       surfaced as tiles in the account menu instead; these helpers find and drive the native buttons. */
    var NATIVE_HEADER_SELECTORS = {
        cast: ['.headerCastButton', '.skinHeader .castButton', '.MuiToolbar-root button[title="Play On"]', '.MuiToolbar-root button[aria-label="Play On"]', '.MuiToolbar-root button[title="Cast"]', '.MuiToolbar-root button[aria-label="Cast"]'],
        sync: ['.headerSyncButton', '.skinHeader .syncButton', '.MuiToolbar-root button[title="SyncPlay"]', '.MuiToolbar-root button[aria-label="SyncPlay"]']
    };

    var NATIVE_HEADER_ICON_SELECTORS = {
        cast: '.material-icons.cast, .material-icons.cast_connected, svg[data-testid="CastIcon"], svg[data-testid="CastConnectedIcon"]',
        sync: '.material-icons.groups, .material-icons.group, .material-icons.group_add, svg[data-testid="GroupsIcon"], svg[data-testid="GroupIcon"], svg[data-testid="GroupAddIcon"]'
    };
    var NATIVE_HEADER_ROOTS = '.skinHeader, header, .MuiAppBar-root, .MuiToolbar-root';

    // Tag Jellyfin's Cast / SyncPlay header buttons, whatever header Jellyfin renders, so CSS can park them
    function tagNativeHeaderButtons() {
        var roots = document.querySelectorAll(NATIVE_HEADER_ROOTS);
        Object.keys(NATIVE_HEADER_ICON_SELECTORS).forEach(function (kind) {
            var found = [];
            (NATIVE_HEADER_SELECTORS[kind] || []).forEach(function (sel) {
                Array.prototype.push.apply(found, document.querySelectorAll(sel));
            });
            for (var r = 0; r < roots.length; r++) {
                var icons = roots[r].querySelectorAll(NATIVE_HEADER_ICON_SELECTORS[kind]);
                for (var i = 0; i < icons.length; i++) {
                    var b = icons[i].closest('button, a, [role="button"]');
                    if (b && !b.closest('#streamflix-account-dropdown, #streamflix-header-profile-btn, #streamflix-overlay-root')) {
                        found.push(b);
                    }
                }
            }
            found.forEach(function (b) {
                if (b.getAttribute('data-bfx-native') !== kind) {
                    b.setAttribute('data-bfx-native', kind);
                }
            });
        });
    }

    function findNativeHeaderButton(kind) {
        tagNativeHeaderButtons();
        var tagged = document.querySelectorAll('[data-bfx-native="' + kind + '"]');
        for (var t = 0; t < tagged.length; t++) {
            if (!tagged[t].classList.contains('hide') && !(tagged[t].closest && tagged[t].closest('.hide'))) {
                return tagged[t];
            }
        }
        var sels = NATIVE_HEADER_SELECTORS[kind] || [];
        for (var i = 0; i < sels.length; i++) {
            var list = document.querySelectorAll(sels[i]);
            for (var j = 0; j < list.length; j++) {
                var b = list[j];
                // Jellyfin adds .hide when the feature is unavailable for this user/device
                if (b.classList.contains('hide') || (b.closest && b.closest('.hide'))) {
                    continue;
                }
                return b;
            }
        }
        return null;
    }

    function getNativeCastState() {
        var b = findNativeHeaderButton('cast');
        if (!b) {
            return { connected: false, deviceName: '' };
        }
        var connected = b.classList.contains('castButton-active') || Boolean(b.querySelector('.cast_connected, svg[data-testid="CastConnectedIcon"]'));
        var nameEl = document.querySelector('.headerSelectedPlayer');
        return { connected: connected, deviceName: connected && nameEl ? (nameEl.textContent || '').trim() : '' };
    }

    function anchorFloatingPlayOnSheetTopRight() {
        var sheets = document.querySelectorAll('.actionSheet.opened, .dialog.opened, .dialogContainer .dialog, #app-remote-play-menu .MuiPaper-root');
        for (var i = 0; i < sheets.length; i++) {
            var sh = sheets[i];
            var r = sh.getBoundingClientRect();
            if (r.width > 0 && r.left < 80 && r.top < 96) {
                sh.style.setProperty('left', 'auto', 'important');
                sh.style.setProperty('right', '24px', 'important');
                sh.style.setProperty('top', '64px', 'important');
            }
        }
    }

    function getOpenRemotePlayMenus() {
        var list = document.querySelectorAll(
            '.actionSheet:not(.hide), '
            + '.dialogContainer .dialog.actionSheet:not(.hide), '
            + '#app-remote-play-menu:not(.MuiModal-hidden):not([aria-hidden="true"]), '
            + '.MuiPopover-root.MuiMenu-root:not(.MuiModal-hidden):not([aria-hidden="true"])'
        );
        var out = [];
        for (var i = 0; i < list.length; i++) {
            if (out.indexOf(list[i]) === -1) {
                out.push(list[i]);
            }
        }
        return out;
    }

    function isGoogleCastMenuItemNode(node) {
        if (!node) {
            return false;
        }
        var dataId = String((node.getAttribute && node.getAttribute('data-id')) || '').trim();
        if (dataId) {
            // Upstream action sheets use data-id="Google Cast" for the Cast player and the session id for every
            // other player, so a non-matching data-id is never classified by its display name
            return /google[\s_-]*cast|chromecast/i.test(dataId);
        }
        var labelNode = node.querySelector
            ? node.querySelector('.listItemBodyText, .actionSheetItemText, .MuiListItemText-primary')
            : null;
        var txt = String((labelNode ? labelNode.textContent : node.textContent) || '').replace(/\s+/g, ' ').trim();
        return /\b(google\s*cast|chromecast)\b/i.test(txt);
    }

    function classifyPlayOnSheetChoices(scopeNodes) {
        var roots = scopeNodes && scopeNodes.length
            ? scopeNodes
            : getOpenRemotePlayMenus();
        var googleChoices = [];
        var otherChoices = [];
        var seen = [];
        var itemSel = ''
            + '.actionSheetMenuItem:not([disabled]), '
            + '.MuiMenuItem-root:not(.Mui-disabled):not([aria-disabled="true"]), '
            + '[role="menuitem"]:not([aria-disabled="true"]):not([disabled]), '
            + 'button.listItem:not([disabled])';
        for (var r = 0; r < roots.length; r++) {
            var root = roots[r];
            if (!root || !root.querySelectorAll) {
                continue;
            }
            var items = root.querySelectorAll(itemSel);
            for (var i = 0; i < items.length; i++) {
                var cand = items[i];
                if (!cand || seen.indexOf(cand) !== -1) {
                    continue;
                }
                var cid = String((cand.getAttribute && cand.getAttribute('data-id')) || '').trim().toLowerCase();
                if (cid === 'cancel' || (cand.classList && (cand.classList.contains('actionSheetCancel') || cand.classList.contains('btnCancel')))) {
                    continue;
                }
                seen.push(cand);
                if (isGoogleCastMenuItemNode(cand)) {
                    googleChoices.push({ item: cand, root: root });
                } else {
                    otherChoices.push({ item: cand, root: root });
                }
            }
        }
        return { googleChoices: googleChoices, otherChoices: otherChoices };
    }

    function findGoogleCastMenuItemInDom(scopeNodes) {
        var classified = classifyPlayOnSheetChoices(scopeNodes);
        return classified.googleChoices.length > 0 ? classified.googleChoices[0] : null;
    }

    function cloakAndDismissIntermediaryCastMenu(root, alsoSendEscape) {
        if (!root) {
            return;
        }
        var wrap = (root.closest && root.closest('.dialogContainer')) || root;
        try {
            root.style.setProperty('opacity', '0', 'important');
            root.style.setProperty('pointer-events', 'none', 'important');
            if (wrap && wrap !== root) {
                wrap.style.setProperty('opacity', '0', 'important');
                wrap.style.setProperty('pointer-events', 'none', 'important');
            }
            var bd = wrap && wrap.previousElementSibling;
            if (bd && bd.classList && bd.classList.contains('dialogBackdrop')) {
                bd.style.setProperty('opacity', '0', 'important');
                bd.style.setProperty('pointer-events', 'none', 'important');
            }
        } catch (eStyle) {}
        if (alsoSendEscape) {
            try {
                var muiBd = root.querySelector && root.querySelector('.MuiBackdrop-root');
                if (muiBd && typeof muiBd.click === 'function') {
                    muiBd.click();
                } else if (wrap && wrap.classList && wrap.classList.contains('dialogContainer')) {
                    wrap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                    wrap.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                }
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
            } catch (eEsc) {}
        }
        setTimeout(function () {
            try {
                if (root && root.parentNode && root.classList && root.classList.contains('actionSheet') && !root.classList.contains('hide')) {
                    root.dispatchEvent(new Event('animationend'));
                }
            } catch (eAnim) {}
        }, 180);
    }

    function autoSelectGoogleCastFromPlayOnSheet(triggerClickFn) {
        if (!document.body) {
            if (typeof triggerClickFn === 'function') {
                triggerClickFn();
            }
            return;
        }
        var preOpenSheets = getOpenRemotePlayMenus();
        document.body.classList.add('bfx-cast-probing');
        var done = false;
        var pollId = null;
        var timeoutId = null;
        var obs = null;

        function finish(keepSheetVisible) {
            if (done) {
                return;
            }
            done = true;
            if (obs) {
                try { obs.disconnect(); } catch (e0) {}
                obs = null;
            }
            if (pollId) {
                clearInterval(pollId);
                pollId = null;
            }
            if (timeoutId) {
                clearTimeout(timeoutId);
                timeoutId = null;
            }
            if (keepSheetVisible) {
                document.body.classList.remove('bfx-cast-probing');
                anchorFloatingPlayOnSheetTopRight();
                setTimeout(anchorFloatingPlayOnSheetTopRight, 50);
            } else {
                setTimeout(function () {
                    if (document.body) {
                        document.body.classList.remove('bfx-cast-probing');
                    }
                }, 320);
            }
        }

        function getNewlyOpenedSheets() {
            return getOpenRemotePlayMenus().filter(function (n) {
                return preOpenSheets.indexOf(n) === -1;
            });
        }

        function resolveSheetChoices(sheets) {
            var classified = classifyPlayOnSheetChoices(sheets);
            if (classified.otherChoices.length > 0) {
                // Other controllable Jellyfin players (e.g. Jellyfin MPV Shim) exist: never hijack to Google Cast
                finish(true);
                return true;
            }
            if (classified.googleChoices.length > 0) {
                var found = classified.googleChoices[0];
                cloakAndDismissIntermediaryCastMenu(found.root, false);
                finish(false);
                try { found.item.click(); } catch (eClick) {}
                return true;
            }
            return false;
        }

        function inspectMenu() {
            if (done) {
                return;
            }
            var openNow = getNewlyOpenedSheets();
            if (!openNow.length || resolveSheetChoices(openNow)) {
                return;
            }
            for (var s = 0; s < openNow.length; s++) {
                var sheet = openNow[s];
                var disabledChoices = sheet.querySelectorAll('.Mui-disabled, [aria-disabled="true"], [disabled], .actionSheetText');
                if (disabledChoices.length > 0) {
                    cloakAndDismissIntermediaryCastMenu(sheet, true);
                    finish(false);
                    var castHint = (typeof window.isSecureContext === 'boolean' && !window.isSecureContext)
                        ? 'Google Cast requires HTTPS (or localhost) in Chrome or Edge. Remote Jellyfin players like MPV Shim can still be used from Play on Device.'
                        : 'No Google Cast or remote Jellyfin players were found online.';
                    showToast(castHint, 'info');
                    return;
                }
            }
        }

        if (typeof MutationObserver === 'function') {
            obs = new MutationObserver(inspectMenu);
            obs.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'aria-hidden', 'style']
            });
        }
        pollId = setInterval(inspectMenu, 25);
        timeoutId = setTimeout(function () {
            var remainingOpen = getNewlyOpenedSheets();
            if (remainingOpen.length && resolveSheetChoices(remainingOpen)) {
                return;
            }
            finish(remainingOpen.length > 0);
            if (!remainingOpen.length) {
                if (window.chrome && window.chrome.cast && typeof window.chrome.cast.requestSession === 'function') {
                    try { window.chrome.cast.requestSession(function () {}, function () {}); } catch (eV1) {}
                } else if (window.cast && window.cast.framework && typeof window.cast.framework.CastContext === 'function') {
                    try { window.cast.framework.CastContext.getInstance().requestSession(); } catch (eCast) {}
                }
            }
        }, 2800);

        if (typeof triggerClickFn === 'function') {
            triggerClickFn();
        }
        inspectMenu();
    }

    /* ----------------------------------------------------------------------
       Jellyfin MPV Shim & Direct Remote Session Cast Control
       ---------------------------------------------------------------------- */
    var remoteCastPollInFlight = false;
    var remoteCastMissCount = 0;
    var remoteCastVolumeTimer = null;
    var remoteCastVolumeDragging = false;
    var remoteCastItemStreamsCache = {};
    var remoteCastItemFetchInFlight = {};
    var REMOTE_CAST_PLAY_COMMANDS = { PlayNow: true, PlayNext: true, PlayLast: true };
    var REMOTE_CAST_PLAYSTATE_COMMANDS = {
        PlayPause: true, Pause: true, Unpause: true, Stop: true,
        NextTrack: true, PreviousTrack: true, Seek: true
    };
    var REMOTE_CAST_GENERAL_COMMANDS = {
        SetVolume: true, Mute: true, Unmute: true,
        SetAudioStreamIndex: true, SetSubtitleStreamIndex: true, ToggleFullscreen: true
    };

    function isRemoteCastAudioItem(item) {
        return Boolean(item && (item.Type === 'Audio' || item.Type === 'AudioBook' || item.Type === 'MusicAlbum'));
    }

    function canUseRemoteCastControl() {
        if (!isStreamFlixRuntimeEnabled()) {
            return false;
        }
        if (typeof isGuestPassSession === 'function' && isGuestPassSession()) {
            return false;
        }
        if ((typeof isKidsProfileActive === 'function' && isKidsProfileActive())
            || (state.activeProfile && state.activeProfile.isKids)) {
            return false;
        }
        var auth = typeof getJellyfinAuthContext === 'function'
            ? getJellyfinAuthContext()
            : { userId: getActiveUserId(), token: getActiveToken() };
        return Boolean(auth && auth.userId && auth.token);
    }

    function isMpvShimSession(sess) {
        if (!sess || typeof sess !== 'object') {
            return false;
        }
        return /mpv[\s_-]*shim/i.test(String(sess.Client || ''))
            || /mpv[\s_-]*shim/i.test(String(sess.ApplicationVersion || ''))
            || /mpv[\s_-]*shim/i.test(String(sess.DeviceName || ''));
    }

    function getOwnBrowserDeviceId() {
        try {
            // Prefer the DeviceId apiFetch sends so self-filtering always matches this browser's session
            var info = typeof getJellyfinDeviceInfo === 'function' ? getJellyfinDeviceInfo() : null;
            if (info && info.deviceId) {
                return String(info.deviceId).trim();
            }
            var ac = typeof resolveActiveApiClient === 'function' ? resolveActiveApiClient() : window.ApiClient;
            if (ac && typeof ac.deviceId === 'function') {
                return String(ac.deviceId() || '').trim();
            }
        } catch (eDev) {}
        return '';
    }

    function sessionSupportsCommand(sess, cmdName) {
        if (!sess || !cmdName) {
            return false;
        }
        var cmds = Array.isArray(sess.supportedCommands)
            ? sess.supportedCommands
            : (Array.isArray(sess.SupportedCommands) ? sess.SupportedCommands : []);
        var want = String(cmdName).toLowerCase();
        for (var i = 0; i < cmds.length; i++) {
            if (String(cmds[i] || '').toLowerCase() === want) {
                return true;
            }
        }
        return false;
    }

    function normalizeRemoteSession(sess) {
        if (!sess || !isSafeJellyfinSessionId(sess.Id)) {
            return null;
        }
        var mediaTypes = Array.isArray(sess.PlayableMediaTypes) ? sess.PlayableMediaTypes.slice() : [];
        var lowTypes = mediaTypes.map(function (t) { return String(t || '').toLowerCase(); });
        var client = String(sess.Client || '').trim();
        var deviceName = String(sess.DeviceName || client || 'Remote Player').trim();
        return {
            sessionId: String(sess.Id).trim(),
            client: client,
            deviceName: deviceName,
            deviceId: String(sess.DeviceId || '').trim(),
            appVersion: String(sess.ApplicationVersion || '').trim(),
            isMpvShim: isMpvShimSession(sess),
            supportsPhoto: lowTypes.indexOf('photo') !== -1,
            // Sessions that do not report media types are assumed to accept audio
            supportsAudio: !lowTypes.length || lowTypes.indexOf('audio') !== -1,
            supportsMediaControl: sess.SupportsMediaControl !== false,
            supportedCommands: Array.isArray(sess.SupportedCommands) ? sess.SupportedCommands.slice() : [],
            playableMediaTypes: mediaTypes,
            nowPlayingItem: sess.NowPlayingItem || null,
            playState: sess.PlayState || null
        };
    }

    function formatRemoteSessionLabel(sess) {
        if (!sess) {
            return 'Remote Player';
        }
        var name = sess.deviceName || sess.client || 'Remote Player';
        if (sess.isMpvShim && !/mpv[\s_-]*shim/i.test(name)) {
            return name + ' (MPV Shim)';
        }
        return name;
    }

    function filterAndSortRemoteSessions(rawList) {
        var list = Array.isArray(rawList) ? rawList : [];
        var ownDeviceId = getOwnBrowserDeviceId().toLowerCase();
        var activeSid = (state.remoteCastTarget && state.remoteCastTarget.sessionId) || '';
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var s = list[i];
            if (!s || !isSafeJellyfinSessionId(s.Id) || !s.SupportsRemoteControl) {
                continue;
            }
            var devId = String(s.DeviceId || '').trim().toLowerCase();
            if (ownDeviceId && devId && devId === ownDeviceId) {
                continue;
            }
            var mediaTypes = Array.isArray(s.PlayableMediaTypes) ? s.PlayableMediaTypes : [];
            if (mediaTypes.length > 0 && !/^(video|audio|photo)$/im.test(mediaTypes.join('\n'))) {
                continue;
            }
            var norm = normalizeRemoteSession(s);
            if (norm) {
                out.push(norm);
            }
        }
        out.sort(function (a, b) {
            var aConn = activeSid && a.sessionId === activeSid ? 1 : 0;
            var bConn = activeSid && b.sessionId === activeSid ? 1 : 0;
            if (aConn !== bConn) {
                return bConn - aConn;
            }
            if (a.isMpvShim !== b.isMpvShim) {
                return a.isMpvShim ? -1 : 1;
            }
            var aNp = a.nowPlayingItem ? 1 : 0;
            var bNp = b.nowPlayingItem ? 1 : 0;
            if (aNp !== bNp) {
                return bNp - aNp;
            }
            return a.deviceName.localeCompare(b.deviceName);
        });
        return out;
    }

    function fetchControllableRemoteSessions() {
        if (!canUseRemoteCastControl()) {
            return Promise.resolve([]);
        }
        var auth = typeof getJellyfinAuthContext === 'function'
            ? getJellyfinAuthContext()
            : { userId: getActiveUserId(), token: getActiveToken() };
        if (!auth || !auth.userId) {
            return Promise.resolve([]);
        }
        return apiFetch('/Sessions?ControllableByUserId=' + encodeURIComponent(auth.userId), { timeoutMs: 8000 }).then(function (sessions) {
            return filterAndSortRemoteSessions(sessions);
        });
    }

    function getActiveRemoteCastState() {
        if (state.remoteCastTarget) {
            if (!canUseRemoteCastControl()) {
                clearRemoteCastTarget(true);
            } else if (!yieldRemoteCastTargetToNativeCast()) {
                var t = state.remoteCastTarget;
                return {
                    connected: true,
                    isDirectSession: true,
                    sessionId: t.sessionId,
                    deviceName: formatRemoteSessionLabel(t),
                    rawDeviceName: t.deviceName,
                    client: t.client,
                    isMpvShim: Boolean(t.isMpvShim),
                    supportsPhoto: Boolean(t.supportsPhoto),
                    supportsAudio: t.supportsAudio !== false
                };
            }
        }
        var nativeInfo = getNativeCastState();
        return {
            connected: Boolean(nativeInfo && nativeInfo.connected),
            isDirectSession: false,
            sessionId: '',
            deviceName: (nativeInfo && nativeInfo.deviceName) || '',
            rawDeviceName: (nativeInfo && nativeInfo.deviceName) || '',
            client: '',
            isMpvShim: /mpv[\s_-]*shim/i.test((nativeInfo && nativeInfo.deviceName) || ''),
            supportsPhoto: false,
            supportsAudio: true
        };
    }

    function yieldRemoteCastTargetToNativeCast() {
        // A native Chromecast / Play On connection takes over; never keep two playback targets
        if (state.remoteCastTarget && getNativeCastState().connected) {
            clearRemoteCastTarget(true);
            return true;
        }
        return false;
    }

    function formatRemoteClockTicks(ticks) {
        var secs = Math.max(0, Math.floor((Number(ticks) || 0) / 10000000));
        var h = Math.floor(secs / 3600);
        var m = Math.floor((secs % 3600) / 60);
        var s = secs % 60;
        var sStr = s < 10 ? ('0' + s) : String(s);
        if (h > 0) {
            var mStr = m < 10 ? ('0' + m) : String(m);
            return h + ':' + mStr + ':' + sStr;
        }
        return m + ':' + sStr;
    }

    function formatRemoteNowPlayingTitle(np) {
        if (!np) {
            return '';
        }
        if (np.Type === 'Episode' && np.SeriesName) {
            var epCode = '';
            if (typeof np.ParentIndexNumber === 'number' && typeof np.IndexNumber === 'number') {
                epCode = 'S' + np.ParentIndexNumber + ':E' + np.IndexNumber + ' · ';
            }
            return np.SeriesName + ' — ' + epCode + (np.Name || '');
        }
        return String(np.Name || '');
    }

    function isNativeJellyfinNowPlayingBarVisible() {
        try {
            var bars = document.querySelectorAll('.nowPlayingBar');
            for (var i = 0; i < bars.length; i++) {
                var el = bars[i];
                if (!el || el.classList.contains('hide') || el.offsetParent === null) {
                    continue;
                }
                var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                if (!r || r.height > 8) {
                    return true;
                }
            }
        } catch (eBar) {}
        return false;
    }

    function removeRemoteCastControlBar() {
        var existing = document.getElementById('streamflix-remote-cast-bar');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }
        if (document.body) {
            document.body.classList.remove('bfx-remote-cast-bar-open');
        }
    }

    function clearRemoteCastTarget(silent) {
        var hadTarget = Boolean(state.remoteCastTarget);
        if (state.remoteCastPollTimer) {
            clearInterval(state.remoteCastPollTimer);
            state.remoteCastPollTimer = null;
        }
        if (remoteCastVolumeTimer) {
            clearTimeout(remoteCastVolumeTimer);
            remoteCastVolumeTimer = null;
        }
        remoteCastVolumeDragging = false;
        remoteCastMissCount = 0;
        remoteCastItemStreamsCache = {};
        remoteCastItemFetchInFlight = {};
        state.remoteCastTarget = null;
        state.remoteCastState = null;
        removeRemoteCastControlBar();
        var hdrBtn = document.getElementById('streamflix-header-profile-btn');
        if (hdrBtn) {
            syncHeaderCastIndicator(hdrBtn);
        }
        if (hadTarget && !silent) {
            showToast('Disconnected from remote player.', 'info');
        }
    }

    function setRemoteCastTarget(sess, opts) {
        if (!sess || !isSafeJellyfinSessionId(sess.sessionId) || !canUseRemoteCastControl()) {
            return;
        }
        var options = opts || {};
        if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
            try { stopStreamFlixAudioMiniPlayer({ skipReport: false }); } catch (eMp) {}
        }
        remoteCastMissCount = 0;
        state.remoteCastTarget = {
            sessionId: sess.sessionId,
            deviceId: sess.deviceId || '',
            deviceName: sess.deviceName || sess.client || 'Remote Player',
            client: sess.client || '',
            isMpvShim: Boolean(sess.isMpvShim),
            supportsPhoto: Boolean(sess.supportsPhoto),
            supportsAudio: sess.supportsAudio !== false,
            supportedCommands: Array.isArray(sess.supportedCommands) ? sess.supportedCommands.slice() : []
        };
        state.remoteCastState = sess;
        if (state.remoteCastPollTimer) {
            clearInterval(state.remoteCastPollTimer);
        }
        state.remoteCastPollTimer = setInterval(function () {
            pollRemoteCastSessionState();
        }, 4000);
        var hdrBtn = document.getElementById('streamflix-header-profile-btn');
        if (hdrBtn) {
            syncHeaderCastIndicator(hdrBtn);
        }
        syncRemoteCastControlBar();
        if (!options.silent) {
            showToast('Connected to ' + formatRemoteSessionLabel(state.remoteCastTarget) + '.', 'success');
        }
        if (sess.nowPlayingItem && sess.nowPlayingItem.Id) {
            ensureRemoteCastItemStreamsLoaded(sess.nowPlayingItem.Id);
        }
    }

    function handleRemoteSessionMissingError(err, fallbackName) {
        if (err && (err.status === 404 || err.status === 410)) {
            var label = fallbackName || (state.remoteCastTarget ? formatRemoteSessionLabel(state.remoteCastTarget) : 'Remote player');
            clearRemoteCastTarget(true);
            showToast(label + ' is no longer online.', 'info');
            return true;
        }
        return false;
    }

    function ensureRemoteCastItemStreamsLoaded(itemId) {
        if (!isSafeJellyfinSessionId(itemId) || remoteCastItemStreamsCache[itemId] || remoteCastItemFetchInFlight[itemId] || !canUseRemoteCastControl()) {
            return;
        }
        var auth = typeof getJellyfinAuthContext === 'function' ? getJellyfinAuthContext() : null;
        if (!auth || !auth.userId) {
            return;
        }
        remoteCastItemFetchInFlight[itemId] = true;
        apiFetch('/Users/' + encodeURIComponent(auth.userId) + '/Items/' + encodeURIComponent(itemId) + '?Fields=MediaStreams,MediaSources', { timeoutMs: 8000 }).then(function (full) {
            delete remoteCastItemFetchInFlight[itemId];
            if (!full || !state.remoteCastTarget) {
                return;
            }
            var streams = [];
            if (Array.isArray(full.MediaStreams) && full.MediaStreams.length) {
                streams = full.MediaStreams;
            } else if (Array.isArray(full.MediaSources) && full.MediaSources[0] && Array.isArray(full.MediaSources[0].MediaStreams)) {
                streams = full.MediaSources[0].MediaStreams;
            }
            var keys = Object.keys(remoteCastItemStreamsCache);
            if (keys.length >= 40) {
                delete remoteCastItemStreamsCache[keys[0]];
            }
            remoteCastItemStreamsCache[itemId] = streams;
            syncRemoteCastControlBar();
        }).catch(function () {
            delete remoteCastItemFetchInFlight[itemId];
        });
    }

    function pollRemoteCastSessionState() {
        if (!state.remoteCastTarget || remoteCastPollInFlight) {
            return;
        }
        if (typeof document !== 'undefined' && document.hidden) {
            return;
        }
        if (!canUseRemoteCastControl()) {
            clearRemoteCastTarget(true);
            return;
        }
        if (yieldRemoteCastTargetToNativeCast()) {
            return;
        }
        var wantedSid = state.remoteCastTarget.sessionId;
        var wantedDevId = (state.remoteCastTarget.deviceId || '').toLowerCase();
        remoteCastPollInFlight = true;
        fetchControllableRemoteSessions().then(function (sessions) {
            remoteCastPollInFlight = false;
            if (!state.remoteCastTarget || state.remoteCastTarget.sessionId !== wantedSid) {
                return;
            }
            var matched = null;
            for (var i = 0; i < sessions.length; i++) {
                if (sessions[i].sessionId === wantedSid) {
                    matched = sessions[i];
                    break;
                }
            }
            if (!matched && wantedDevId) {
                for (var j = 0; j < sessions.length; j++) {
                    if (sessions[j].deviceId && sessions[j].deviceId.toLowerCase() === wantedDevId) {
                        matched = sessions[j];
                        state.remoteCastTarget.sessionId = matched.sessionId;
                        break;
                    }
                }
            }
            if (!matched) {
                remoteCastMissCount++;
                if (remoteCastMissCount >= 2) {
                    var goneName = formatRemoteSessionLabel(state.remoteCastTarget);
                    clearRemoteCastTarget(true);
                    showToast(goneName + ' went offline.', 'info');
                }
                return;
            }
            remoteCastMissCount = 0;
            state.remoteCastTarget.deviceName = matched.deviceName;
            state.remoteCastTarget.client = matched.client;
            state.remoteCastTarget.isMpvShim = matched.isMpvShim;
            state.remoteCastTarget.supportsPhoto = matched.supportsPhoto;
            state.remoteCastTarget.supportsAudio = matched.supportsAudio;
            state.remoteCastTarget.supportedCommands = matched.supportedCommands;
            state.remoteCastState = matched;
            if (matched.nowPlayingItem && matched.nowPlayingItem.Id) {
                ensureRemoteCastItemStreamsLoaded(matched.nowPlayingItem.Id);
            }
            syncRemoteCastControlBar();
            var hdrBtn = document.getElementById('streamflix-header-profile-btn');
            if (hdrBtn) {
                syncHeaderCastIndicator(hdrBtn);
            }
        }).catch(function () {
            remoteCastPollInFlight = false;
        });
    }

    function buildRemoteCastPlayUrl(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, playCommand, itemIds) {
        var cmd = REMOTE_CAST_PLAY_COMMANDS[playCommand] ? playCommand : 'PlayNow';
        var ids = Array.isArray(itemIds) && itemIds.length ? itemIds : [String(item.Id)];
        var params = [
            'PlayCommand=' + encodeURIComponent(cmd),
            'ItemIds=' + ids.map(encodeURIComponent).join(',')
        ];
        // Explicit 0 forces start-from-beginning instead of the remote client's saved resume point
        if (cmd === 'PlayNow' && (!item || item.Type !== 'TvChannel') && typeof startTicks === 'number' && isFinite(startTicks) && startTicks >= 0) {
            params.push('StartPositionTicks=' + String(Math.floor(startTicks)));
        }
        if (audioStreamIndex !== undefined && audioStreamIndex !== null && audioStreamIndex !== '') {
            var aIdx = Math.floor(Number(audioStreamIndex));
            if (isFinite(aIdx) && aIdx >= 0) {
                params.push('AudioStreamIndex=' + String(aIdx));
            }
        }
        if (subtitleStreamIndex !== undefined && subtitleStreamIndex !== null && subtitleStreamIndex !== '') {
            var sIdx = Math.floor(Number(subtitleStreamIndex));
            if (isFinite(sIdx) && sIdx >= -1) {
                params.push('SubtitleStreamIndex=' + String(sIdx));
            }
        }
        if (ids.length === 1 && item && Array.isArray(item.MediaSources) && item.MediaSources[0] && isSafeJellyfinSessionId(item.MediaSources[0].Id)) {
            params.push('MediaSourceId=' + encodeURIComponent(String(item.MediaSources[0].Id)));
        }
        return '/Sessions/' + encodeURIComponent(sessionId) + '/Playing?' + params.join('&');
    }

    function resolveRemoteCastItemIds(item) {
        if (item.Type !== 'MusicAlbum') {
            return Promise.resolve([String(item.Id).trim()]);
        }
        // Remote clients cannot play album containers: expand to ordered track ids
        var auth = typeof getJellyfinAuthContext === 'function' ? getJellyfinAuthContext() : null;
        var uid = auth && auth.userId;
        if (!isSafeJellyfinSessionId(uid) || typeof fetchUserItems !== 'function') {
            return Promise.resolve([]);
        }
        return fetchUserItems(uid, 'ParentId=' + encodeURIComponent(item.Id) + '&Recursive=true&IncludeItemTypes=Audio&SortBy=ParentIndexNumber,IndexNumber,SortName&SortOrder=Ascending&Limit=80').then(function (res) {
            var tracks = res && Array.isArray(res.Items) ? res.Items : [];
            return tracks.map(function (t) {
                return String((t && t.Id) || '').trim();
            }).filter(isSafeJellyfinSessionId);
        }).catch(function () {
            return [];
        });
    }

    function sendRemoteCastPlay(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, targetName, playCommand) {
        if (!canUseRemoteCastControl() || !isSafeJellyfinSessionId(sessionId) || !item || !isSafeJellyfinSessionId(item.Id)) {
            return Promise.resolve(false);
        }
        var cmd = REMOTE_CAST_PLAY_COMMANDS[playCommand] ? playCommand : 'PlayNow';
        if (cmd === 'PlayNow') {
            if (typeof stopHeroVideoPreview === 'function') {
                try { stopHeroVideoPreview(false); } catch (eHero) {}
            }
            if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
                try { stopStreamFlixAudioMiniPlayer({ skipReport: false }); } catch (eMp) {}
            }
        }
        var title = item.Name || 'item';
        var label = targetName || (state.remoteCastTarget ? formatRemoteSessionLabel(state.remoteCastTarget) : 'remote player');
        return resolveRemoteCastItemIds(item).then(function (ids) {
            if (!ids.length) {
                showToast('No playable tracks found in "' + title + '".', 'info');
                return false;
            }
            var url = buildRemoteCastPlayUrl(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, cmd, ids);
            return apiFetch(url, { method: 'POST', timeoutMs: 10000 }).then(function () {
                showToast(
                    cmd === 'PlayNext'
                        ? ('Queued "' + title + '" next on ' + label + '.')
                        : ('Playing "' + title + '" on ' + label + '…'),
                    'success'
                );
                setTimeout(pollRemoteCastSessionState, 700);
                setTimeout(pollRemoteCastSessionState, 2200);
                return true;
            }).catch(function (err) {
                if (!handleRemoteSessionMissingError(err, label)) {
                    showToast('Could not send playback to ' + label + '.', 'error');
                }
                return false;
            });
        });
    }

    function dispatchPlayToNativeCastSession(remoteCast, item, audioStreamIndex, subtitleStreamIndex, startTicks) {
        if (!canUseRemoteCastControl() || !item || !isSafeJellyfinSessionId(item.Id)) {
            return Promise.resolve(false);
        }
        var wantedName = String((remoteCast && remoteCast.deviceName) || '').trim().toLowerCase();
        return fetchControllableRemoteSessions().then(function (sessions) {
            if (!sessions.length) {
                return false;
            }
            var match = null;
            if (wantedName) {
                for (var i = 0; i < sessions.length; i++) {
                    var dn = sessions[i].deviceName.toLowerCase();
                    var cl = sessions[i].client.toLowerCase();
                    if (dn === wantedName || cl === wantedName || wantedName.indexOf(dn) !== -1 || dn.indexOf(wantedName) !== -1) {
                        match = sessions[i];
                        break;
                    }
                }
            }
            if (!match && sessions.length === 1) {
                match = sessions[0];
            }
            if (!match) {
                return false;
            }
            return sendRemoteCastPlay(match.sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, formatRemoteSessionLabel(match), 'PlayNow');
        }).catch(function () {
            return false;
        });
    }

    function sendRemoteCastPlaystate(command, seekTicks) {
        if (!state.remoteCastTarget || !canUseRemoteCastControl()) {
            return Promise.resolve(false);
        }
        var sid = state.remoteCastTarget.sessionId;
        if (!isSafeJellyfinSessionId(sid) || !REMOTE_CAST_PLAYSTATE_COMMANDS[command]) {
            return Promise.resolve(false);
        }
        var path = '/Sessions/' + encodeURIComponent(sid) + '/Playing/' + encodeURIComponent(command);
        if (command === 'Seek' && typeof seekTicks === 'number' && isFinite(seekTicks)) {
            path += '?SeekPositionTicks=' + String(Math.max(0, Math.floor(seekTicks)));
        }
        return apiFetch(path, { method: 'POST', timeoutMs: 8000 }).then(function () {
            setTimeout(pollRemoteCastSessionState, 450);
            return true;
        }).catch(function (err) {
            if (!handleRemoteSessionMissingError(err)) {
                showToast('Remote command failed.', 'error');
            }
            return false;
        });
    }

    function sendRemoteCastCommand(name, args) {
        if (!state.remoteCastTarget || !canUseRemoteCastControl()) {
            return Promise.resolve(false);
        }
        var sid = state.remoteCastTarget.sessionId;
        if (!isSafeJellyfinSessionId(sid) || !REMOTE_CAST_GENERAL_COMMANDS[name]) {
            return Promise.resolve(false);
        }
        var safeArgs = {};
        if (args && typeof args === 'object') {
            Object.keys(args).forEach(function (k) {
                if (args[k] !== undefined && args[k] !== null) {
                    safeArgs[k] = String(args[k]);
                }
            });
        }
        return apiFetch('/Sessions/' + encodeURIComponent(sid) + '/Command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ Name: name, Arguments: safeArgs }),
            timeoutMs: 8000
        }).then(function () {
            setTimeout(pollRemoteCastSessionState, 450);
            return true;
        }).catch(function (err) {
            if (!handleRemoteSessionMissingError(err)) {
                showToast('Remote command failed.', 'error');
            }
            return false;
        });
    }

    function formatRemoteStreamLabel(stream, fallbackPrefix) {
        if (!stream) {
            return fallbackPrefix || 'Track';
        }
        if (stream.DisplayTitle) {
            return String(stream.DisplayTitle);
        }
        var parts = [];
        if (stream.Language) {
            parts.push(String(stream.Language).toUpperCase());
        }
        if (stream.Title) {
            parts.push(String(stream.Title));
        }
        if (stream.Codec) {
            parts.push(String(stream.Codec).toUpperCase());
        }
        if (stream.Channels) {
            parts.push(stream.Channels === 6 ? '5.1' : (stream.Channels === 8 ? '7.1' : (stream.Channels + 'ch')));
        }
        return parts.length ? parts.join(' · ') : ((fallbackPrefix || 'Track') + ' #' + stream.Index);
    }

    function openRemoteCastTracksModal() {
        var st = state.remoteCastState;
        var np = st && st.nowPlayingItem;
        if (!state.remoteCastTarget || !np || !np.Id) {
            return;
        }
        var streams = remoteCastItemStreamsCache[np.Id] || (Array.isArray(np.MediaStreams) ? np.MediaStreams : []);
        var audioTracks = streams.filter(function (s) { return s && s.Type === 'Audio'; });
        var subTracks = streams.filter(function (s) { return s && s.Type === 'Subtitle'; });
        var ps = st.playState || {};
        var curAudio = typeof ps.AudioStreamIndex === 'number' ? ps.AudioStreamIndex : -1;
        var curSub = typeof ps.SubtitleStreamIndex === 'number' ? ps.SubtitleStreamIndex : -1;

        var audioHtml = audioTracks.length
            ? audioTracks.map(function (tr) {
                var active = tr.Index === curAudio;
                return '<button type="button" class="bfx-rcast-track-btn' + (active ? ' is-active' : '') + '" data-rc-audio="' + escapeHtml(String(tr.Index)) + '">'
                    + '<span>' + escapeHtml(formatRemoteStreamLabel(tr, 'Audio')) + '</span>'
                    + (active ? icon('check') : '')
                    + '</button>';
            }).join('')
            : '<div class="bfx-rcast-empty-inline">Default audio stream</div>';

        var subHtml = '<button type="button" class="bfx-rcast-track-btn' + (curSub < 0 ? ' is-active' : '') + '" data-rc-sub="-1">'
            + '<span>Off</span>' + (curSub < 0 ? icon('check') : '') + '</button>'
            + subTracks.map(function (tr) {
                var active = tr.Index === curSub;
                return '<button type="button" class="bfx-rcast-track-btn' + (active ? ' is-active' : '') + '" data-rc-sub="' + escapeHtml(String(tr.Index)) + '">'
                    + '<span>' + escapeHtml(formatRemoteStreamLabel(tr, 'Subtitle')) + '</span>'
                    + (active ? icon('check') : '')
                    + '</button>';
            }).join('');

        var m = openModal(''
            + '<div class="bfx-cs-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('subtitles') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>Audio &amp; Subtitles</h2>'
            + '    <p class="streamflix-modal-text">' + escapeHtml(formatRemoteSessionLabel(state.remoteCastTarget)) + ' · ' + escapeHtml(formatRemoteNowPlayingTitle(np)) + '</p>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-rcast-tracks-grid">'
            + '  <div class="bfx-rcast-tracks-col">'
            + '    <div class="bfx-rcast-tracks-label">Audio</div>'
            + '    <div class="bfx-rcast-tracks-list">' + audioHtml + '</div>'
            + '  </div>'
            + '  <div class="bfx-rcast-tracks-col">'
            + '    <div class="bfx-rcast-tracks-label">Subtitles</div>'
            + '    <div class="bfx-rcast-tracks-list">' + subHtml + '</div>'
            + '  </div>'
            + '</div>'
            + '<div class="streamflix-modal-actions">'
            + '  <button type="button" class="streamflix-ghost-btn" data-rc-tracks-done="1">Done</button>'
            + '</div>', { className: 'bfx-rcast-tracks-modal' });

        Array.prototype.forEach.call(m.modal.querySelectorAll('[data-rc-audio], [data-rc-sub]'), function (btn) {
            btn.addEventListener('click', function () {
                var isAudio = btn.hasAttribute('data-rc-audio');
                var idx = Math.floor(Number(btn.getAttribute(isAudio ? 'data-rc-audio' : 'data-rc-sub')));
                if (!isFinite(idx)) {
                    return;
                }
                sendRemoteCastCommand(isAudio ? 'SetAudioStreamIndex' : 'SetSubtitleStreamIndex', { Index: idx });
                if (state.remoteCastState && state.remoteCastState.playState) {
                    state.remoteCastState.playState[isAudio ? 'AudioStreamIndex' : 'SubtitleStreamIndex'] = idx;
                }
                m.close(false);
            });
        });
        var doneBtn = m.modal.querySelector('[data-rc-tracks-done="1"]');
        if (doneBtn) {
            doneBtn.addEventListener('click', function () { m.close(false); });
        }
    }

    function getRemoteCastLiveTimeline() {
        var st = state.remoteCastState || {};
        if (!st.playState || typeof st.playState !== 'object') {
            st.playState = {};
        }
        var ps = st.playState;
        var np = st.nowPlayingItem || null;
        return {
            ps: ps,
            posTicks: typeof ps.PositionTicks === 'number' && isFinite(ps.PositionTicks) ? Math.max(0, ps.PositionTicks) : 0,
            runTicks: np && typeof np.RunTimeTicks === 'number' && isFinite(np.RunTimeTicks) && np.RunTimeTicks > 0 ? np.RunTimeTicks : 0
        };
    }

    // Optimistic play state updates keep rapid clicks consistent until the next session poll
    function seekRemoteCastTo(ticks) {
        var tl = getRemoteCastLiveTimeline();
        var next = Math.max(0, Math.floor(tl.runTicks > 0 ? Math.min(tl.runTicks, ticks) : ticks));
        tl.ps.PositionTicks = next;
        sendRemoteCastPlaystate('Seek', next);
        syncRemoteCastControlBar();
    }

    function toggleRemoteCastFlag(key) {
        var ps = getRemoteCastLiveTimeline().ps;
        ps[key] = !ps[key];
        syncRemoteCastControlBar();
        return ps[key];
    }

    function sendRemoteCastVolume(val) {
        getRemoteCastLiveTimeline().ps.VolumeLevel = val;
        sendRemoteCastCommand('SetVolume', { Volume: val });
    }

    function setRemoteCastToggleButton(btn, on, onLabel, offLabel, onIcon, offIcon) {
        var key = on ? '1' : '0';
        if (!btn || btn.getAttribute('data-rc-on') === key) {
            return;
        }
        var label = on ? onLabel : offLabel;
        btn.setAttribute('data-rc-on', key);
        btn.setAttribute('aria-label', label);
        btn.setAttribute('title', label);
        btn.innerHTML = icon(on ? onIcon : offIcon);
    }

    function setRemoteCastBarText(bar, sel, text) {
        var el = bar.querySelector(sel);
        if (el && el.textContent !== text) {
            el.textContent = text;
        }
    }

    function buildRemoteCastControlBar(bar, sig, view) {
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'streamflix-remote-cast-bar';
            bar.className = 'bfx-rcast-bar';
            bar.setAttribute('role', 'region');
            bar.setAttribute('aria-label', 'Remote player controls');
            document.body.appendChild(bar);
        }
        bar.setAttribute('data-rc-sig', sig);
        bar.innerHTML = ''
            + (view.hasRunTicks
                ? '<div class="bfx-rcast-progress-wrap' + (view.canSeek ? ' is-seekable' : '') + '" data-rc-act="seekbar" title="' + (view.canSeek ? 'Click to seek' : '') + '">'
                    + '<div class="bfx-rcast-progress-fill"></div>'
                    + '</div>'
                : '')
            + '<div class="bfx-rcast-inner">'
            + '  <div class="bfx-rcast-meta">'
            + '    <div class="bfx-rcast-art">'
            + (view.artUrl
                ? '<img src="' + escapeHtml(view.artUrl) + '" alt="" loading="lazy"/>'
                : icon(view.isMpvShim ? 'laptop' : 'cast'))
            + '    </div>'
            + '    <div class="bfx-rcast-copy">'
            + '      <div class="bfx-rcast-title-row">'
            + '        <span class="bfx-rcast-title"></span>'
            + (view.isMpvShim ? '<span class="bfx-rcast-mpv-pill">MPV SHIM</span>' : '')
            + '      </div>'
            + '      <div class="bfx-rcast-sub"></div>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-rcast-controls">'
            + (view.hasNowPlaying
                ? ('    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="prev" aria-label="Previous track" title="Previous">' + icon('skipBack') + '</button>'
                    + (view.canSeek ? '<button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn bfx-rcast-hide-sm" data-rc-act="seek-back" aria-label="Seek back 10 seconds" title="Back 10s">-10s</button>' : '')
                    + '    <button type="button" class="bfx-rcast-btn is-primary" data-rc-act="playpause"></button>'
                    + (view.canSeek ? '<button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn bfx-rcast-hide-sm" data-rc-act="seek-fwd" aria-label="Seek forward 30 seconds" title="Forward 30s">+30s</button>' : '')
                    + '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="next" aria-label="Next track" title="Next">' + icon('skipForward') + '</button>'
                    + '    <button type="button" class="bfx-rcast-btn" data-rc-act="stop" aria-label="Stop playback" title="Stop">' + icon('stop') + '</button>')
                : '')
            + (view.hasTrackChoice
                ? '    <button type="button" class="bfx-rcast-btn" data-rc-act="tracks" aria-label="Audio and subtitles" title="Audio &amp; Subtitles">' + icon('subtitles') + '</button>'
                : '')
            + '    <div class="bfx-rcast-vol-wrap bfx-rcast-hide-sm">'
            + '      <button type="button" class="bfx-rcast-btn" data-rc-act="mute"></button>'
            + '      <input type="range" class="bfx-rcast-vol" min="0" max="100" step="1" aria-label="Remote volume" data-rc-act="volume"/>'
            + '    </div>'
            + (view.canFullscreen
                ? '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="fullscreen" aria-label="Toggle fullscreen on remote player" title="Toggle Fullscreen">' + icon('maximize') + '</button>'
                : '')
            + '    <button type="button" class="bfx-rcast-btn" data-rc-act="switch" aria-label="Switch cast device" title="Switch Player">' + icon('cast') + '</button>'
            + '    <button type="button" class="bfx-rcast-btn is-danger" data-rc-act="disconnect" aria-label="Disconnect remote player" title="Disconnect">' + icon('close') + '</button>'
            + '  </div>'
            + '</div>';

        var seekbar = bar.querySelector('[data-rc-act="seekbar"]');
        if (seekbar && view.canSeek) {
            seekbar.addEventListener('click', function (ev) {
                var rect = seekbar.getBoundingClientRect();
                if (rect && rect.width > 0) {
                    seekRemoteCastTo(getRemoteCastLiveTimeline().runTicks * Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)));
                }
            });
        }
        var handlers = {
            playpause: function () {
                toggleRemoteCastFlag('IsPaused');
                sendRemoteCastPlaystate('PlayPause');
            },
            stop: function () { sendRemoteCastPlaystate('Stop'); },
            prev: function () { sendRemoteCastPlaystate('PreviousTrack'); },
            next: function () { sendRemoteCastPlaystate('NextTrack'); },
            'seek-back': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks - 100000000); },
            'seek-fwd': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks + 300000000); },
            tracks: function () { openRemoteCastTracksModal(); },
            mute: function () {
                // Explicit Mute/Unmute commands are supported by jellyfin-mpv-shim event_handler.py
                sendRemoteCastCommand(toggleRemoteCastFlag('IsMuted') ? 'Mute' : 'Unmute', {});
            },
            fullscreen: function () { sendRemoteCastCommand('ToggleFullscreen', {}); },
            'switch': function () { openRemoteCastPickerModal({}); },
            disconnect: function () { clearRemoteCastTarget(false); }
        };
        Object.keys(handlers).forEach(function (act) {
            var el = bar.querySelector('[data-rc-act="' + act + '"]');
            if (el) {
                el.addEventListener('click', handlers[act]);
            }
        });
        var volInput = bar.querySelector('[data-rc-act="volume"]');
        if (volInput) {
            var endVolumeDrag = function () {
                remoteCastVolumeDragging = false;
                window.removeEventListener('pointerup', endVolumeDrag);
                window.removeEventListener('pointercancel', endVolumeDrag);
            };
            volInput.addEventListener('pointerdown', function () {
                remoteCastVolumeDragging = true;
                // Release outside the slider must still unlock bar updates
                window.addEventListener('pointerup', endVolumeDrag);
                window.addEventListener('pointercancel', endVolumeDrag);
            });
            volInput.addEventListener('blur', endVolumeDrag);
            volInput.addEventListener('input', function () {
                remoteCastVolumeDragging = true;
                var val = Math.max(0, Math.min(100, Math.round(Number(volInput.value) || 0)));
                if (remoteCastVolumeTimer) {
                    clearTimeout(remoteCastVolumeTimer);
                }
                remoteCastVolumeTimer = setTimeout(function () {
                    remoteCastVolumeTimer = null;
                    sendRemoteCastVolume(val);
                }, 140);
            });
            volInput.addEventListener('change', function () {
                endVolumeDrag();
                if (remoteCastVolumeTimer) {
                    clearTimeout(remoteCastVolumeTimer);
                    remoteCastVolumeTimer = null;
                }
                sendRemoteCastVolume(Math.max(0, Math.min(100, Math.round(Number(volInput.value) || 0))));
            });
        }
        return bar;
    }

    function syncRemoteCastControlBar() {
        if (!document.body) {
            return;
        }
        var target = state.remoteCastTarget;
        if (!target
            || !canUseRemoteCastControl()
            || isVideoPlayerActive()
            || isGateOpen()
            || isAdminConfigRoute()
            || isNativeJellyfinNowPlayingBarVisible()) {
            removeRemoteCastControlBar();
            return;
        }
        var st = state.remoteCastState || target;
        var np = st.nowPlayingItem || null;
        var tl = getRemoteCastLiveTimeline();
        var ps = tl.ps;
        var posTicks = tl.posTicks;
        var runTicks = tl.runTicks;
        var isPaused = Boolean(ps.IsPaused);
        var vol = typeof ps.VolumeLevel === 'number' && isFinite(ps.VolumeLevel)
            ? Math.max(0, Math.min(100, Math.round(ps.VolumeLevel)))
            : 100;
        var cachedStreams = (np && np.Id && remoteCastItemStreamsCache[np.Id]) || (np && Array.isArray(np.MediaStreams) ? np.MediaStreams : []);
        var artRaw = np && typeof getItemPosterUrl === 'function' ? getItemPosterUrl(np, 120) : '';
        var view = {
            isMpvShim: Boolean(target.isMpvShim),
            hasNowPlaying: Boolean(np),
            hasRunTicks: runTicks > 0,
            canSeek: Boolean(np && runTicks > 0 && ps.CanSeek !== false),
            hasTrackChoice: Boolean(np && cachedStreams.some(function (s) { return s && (s.Type === 'Audio' || s.Type === 'Subtitle'); })),
            canFullscreen: sessionSupportsCommand(st, 'ToggleFullscreen') || Boolean(target.isMpvShim),
            artUrl: artRaw ? safeHttpOrRelativeUrl(artRaw) : ''
        };

        // Structural signature only: live values are patched in place so focus, artwork and progress transitions survive polls
        var sig = [
            target.sessionId,
            view.isMpvShim ? '1' : '0',
            np ? (np.Id || np.Name || '') : 'idle',
            view.hasRunTicks ? 'r1' : 'r0',
            view.canSeek ? 's1' : 's0',
            view.hasTrackChoice ? 't1' : 't0',
            view.canFullscreen ? 'f1' : 'f0',
            view.artUrl
        ].join('|');

        var bar = document.getElementById('streamflix-remote-cast-bar');
        if (!bar || bar.getAttribute('data-rc-sig') !== sig) {
            if (bar && remoteCastVolumeDragging) {
                return;
            }
            bar = buildRemoteCastControlBar(bar, sig, view);
        }
        document.body.classList.add('bfx-remote-cast-bar-open');

        var fill = bar.querySelector('.bfx-rcast-progress-fill');
        if (fill) {
            fill.style.width = (runTicks > 0 ? Math.max(0, Math.min(100, (posTicks / runTicks) * 100)) : 0).toFixed(2) + '%';
        }
        setRemoteCastBarText(bar, '.bfx-rcast-title', np ? formatRemoteNowPlayingTitle(np) : (target.deviceName || 'Remote Player'));
        setRemoteCastBarText(bar, '.bfx-rcast-sub', np
            ? (target.deviceName + (runTicks > 0 ? (' · ' + formatRemoteClockTicks(posTicks) + ' / ' + formatRemoteClockTicks(runTicks)) : (isPaused ? ' · Paused' : ' · Playing')))
            : ((target.client || 'Remote Player') + ' · Ready to play'));
        setRemoteCastToggleButton(bar.querySelector('[data-rc-act="playpause"]'), isPaused, 'Play', 'Pause', 'play', 'pause');
        setRemoteCastToggleButton(bar.querySelector('[data-rc-act="mute"]'), Boolean(ps.IsMuted), 'Unmute', 'Mute', 'volumeOff', 'volume');
        var volInput = bar.querySelector('[data-rc-act="volume"]');
        if (volInput && !remoteCastVolumeDragging && String(volInput.value) !== String(vol)) {
            volInput.value = String(vol);
        }
    }

    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && state.remoteCastTarget) {
            pollRemoteCastSessionState();
        }
    });

    function openRemoteCastPickerModal(opts) {
        if (!canUseRemoteCastControl()) {
            showToast('Remote device casting is unavailable on this profile.', 'info');
            return null;
        }
        var options = (opts && typeof opts === 'object') ? opts : {};
        var castItem = options.playableTarget || options.item || null;
        var hasItemToCast = Boolean(castItem && isSafeJellyfinSessionId(castItem.Id));
        var castIsPhoto = hasItemToCast && typeof isPhotoMediaItem === 'function' && isPhotoMediaItem(castItem);
        var castIsAudio = hasItemToCast && isRemoteCastAudioItem(castItem);
        var itemTitle = (options.item && options.item.Name) || (castItem && castItem.Name) || '';
        var castBtnNative = findNativeHeaderButton('cast');

        var m = openModal(''
            + '<div class="bfx-cs-head bfx-rcast-modal-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('cast') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>' + (hasItemToCast ? 'Play on Device' : 'Play on Device / MPV Shim') + '</h2>'
            + '    <p class="streamflix-modal-text">'
            + (hasItemToCast
                ? ('Choose a player for &ldquo;' + escapeHtml(itemTitle) + '&rdquo;.')
                : 'Select Jellyfin MPV Shim or any active Jellyfin player on your network.')
            + '</p>'
            + '  </div>'
            + '  <button type="button" class="bfx-rcast-refresh-btn" data-rc-pick="refresh" aria-label="Refresh devices" title="Refresh">' + icon('refresh') + '</button>'
            + '</div>'
            + '<div class="bfx-rcast-device-list" data-rc-pick="list">'
            + '  <div class="bfx-rcast-loading">Scanning for online Jellyfin players…</div>'
            + '</div>'
            + '<div class="streamflix-modal-actions bfx-rcast-modal-actions">'
            + (state.remoteCastTarget
                ? '  <button type="button" class="streamflix-ghost-btn is-danger" data-rc-pick="disconnect">Play on This Device</button>'
                : '')
            + (castBtnNative
                ? '  <button type="button" class="streamflix-ghost-btn" data-rc-pick="native-cast">' + icon('cast') + '<span>Chromecast / Play On</span></button>'
                : '')
            + '  <button type="button" class="streamflix-ghost-btn" data-rc-pick="close">Close</button>'
            + '</div>', { className: 'bfx-rcast-picker-modal' });

        var listEl = m.modal.querySelector('[data-rc-pick="list"]');
        var refreshBtn = m.modal.querySelector('[data-rc-pick="refresh"]');

        function renderDeviceList(sessions, errMsg) {
            if (!listEl || !m.modal.isConnected) {
                return;
            }
            if (errMsg) {
                listEl.innerHTML = '<div class="bfx-rcast-empty">'
                    + '<p>' + escapeHtml(errMsg) + '</p>'
                    + '</div>';
                return;
            }
            if (!sessions.length) {
                listEl.innerHTML = ''
                    + '<div class="bfx-rcast-empty">'
                    + '  <div class="bfx-rcast-empty-title">No controllable players found online</div>'
                    + '  <p class="bfx-rcast-empty-desc">Launch <strong>Jellyfin MPV Shim</strong> (or another Jellyfin client) signed into your account on this server, then click Refresh.</p>'
                    + '  <button type="button" class="streamflix-btn-secondary bfx-rcast-qc-btn" data-rc-pick="quick-connect">' + icon('tv') + '<span>Authorize with Quick Connect</span></button>'
                    + '</div>';
                var qcBtn = listEl.querySelector('[data-rc-pick="quick-connect"]');
                if (qcBtn) {
                    qcBtn.addEventListener('click', function () {
                        m.close(true);
                        if (typeof openQuickConnectModal === 'function') {
                            openQuickConnectModal();
                        }
                    });
                }
                return;
            }

            var activeSid = (state.remoteCastTarget && state.remoteCastTarget.sessionId) || '';
            listEl.innerHTML = sessions.map(function (sess, idx) {
                var isConn = Boolean(activeSid && sess.sessionId === activeSid);
                var unsupported = (castIsPhoto && !sess.supportsPhoto) || (castIsAudio && sess.supportsAudio === false);
                var devIcon = sess.isMpvShim ? 'laptop' : (/tv|android tv|roku|apple tv|webos|tizen/i.test(sess.client + ' ' + sess.deviceName) ? 'tv' : 'cast');
                var npLine = unsupported
                    ? ('Cannot play ' + (castIsPhoto ? 'photos' : 'audio'))
                    : (sess.nowPlayingItem
                        ? ('Playing: ' + formatRemoteNowPlayingTitle(sess.nowPlayingItem))
                        : 'Idle · Ready to play');
                var subLine = (sess.client || 'Jellyfin Client')
                    + (sess.appVersion ? (' v' + sess.appVersion) : '')
                    + ' · ' + npLine;
                var showQueueNext = hasItemToCast && !unsupported && Boolean(sess.nowPlayingItem)
                    && castItem.Type !== 'TvChannel' && !castIsPhoto;
                return ''
                    + '<div class="bfx-rcast-device-row' + (isConn ? ' is-connected' : '') + (sess.isMpvShim ? ' is-mpvshim' : '') + '">'
                    + '  <button type="button" class="bfx-rcast-device-main" data-rc-idx="' + idx + '"' + (unsupported ? ' disabled aria-disabled="true"' : '') + '>'
                    + '    <span class="bfx-rcast-device-ico">' + icon(devIcon) + '</span>'
                    + '    <span class="bfx-rcast-device-copy">'
                    + '      <span class="bfx-rcast-device-title">'
                    + '        <span>' + escapeHtml(sess.deviceName) + '</span>'
                    + (sess.isMpvShim ? '<span class="bfx-rcast-mpv-pill">MPV SHIM</span>' : '')
                    + (isConn ? '<span class="bfx-rcast-live-pill">Connected</span>' : '')
                    + '      </span>'
                    + '      <span class="bfx-rcast-device-sub">' + escapeHtml(subLine) + '</span>'
                    + '    </span>'
                    + '    <span class="bfx-rcast-device-act">' + (hasItemToCast ? icon('play') : icon('chevronRight')) + '</span>'
                    + '  </button>'
                    + (showQueueNext
                        ? '<button type="button" class="bfx-rcast-queue-btn" data-rc-queue-idx="' + idx + '" title="Queue next on this player">Queue Next</button>'
                        : '')
                    + '</div>';
            }).join('');

            function dispatchSelectedDevicePlay(sess, cmd) {
                var run = function (resolvedTarget) {
                    var finalItem = (resolvedTarget && isSafeJellyfinSessionId(resolvedTarget.Id)) ? resolvedTarget : castItem;
                    var finalTicks = (cmd === 'PlayNow' && finalItem && finalItem.UserData && Number(finalItem.UserData.PlaybackPositionTicks) > 0)
                        ? Math.floor(Number(finalItem.UserData.PlaybackPositionTicks))
                        : 0;
                    sendRemoteCastPlay(
                        sess.sessionId,
                        finalItem,
                        options.audioStreamIndex,
                        options.subtitleStreamIndex,
                        finalTicks,
                        formatRemoteSessionLabel(sess),
                        cmd
                    );
                    if (typeof options.onCastStarted === 'function') {
                        try { options.onCastStarted(sess); } catch (eCb) {}
                    }
                };
                var containerTypes = { Series: true, Season: true, BoxSet: true, Folder: true };
                if (containerTypes[castItem.Type] && typeof resolvePlayableItem === 'function') {
                    resolvePlayableItem(castItem).then(run).catch(function () { run(castItem); });
                } else {
                    run(castItem);
                }
            }

            Array.prototype.forEach.call(listEl.querySelectorAll('[data-rc-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var sess = sessions[Number(btn.getAttribute('data-rc-idx'))];
                    if (!sess || btn.disabled) {
                        return;
                    }
                    setRemoteCastTarget(sess, { silent: hasItemToCast });
                    m.close(true);
                    if (hasItemToCast) {
                        dispatchSelectedDevicePlay(sess, 'PlayNow');
                    }
                });
            });

            Array.prototype.forEach.call(listEl.querySelectorAll('[data-rc-queue-idx]'), function (btn) {
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    var sess = sessions[Number(btn.getAttribute('data-rc-queue-idx'))];
                    if (!sess || !hasItemToCast) {
                        return;
                    }
                    setRemoteCastTarget(sess, { silent: true });
                    m.close(true);
                    dispatchSelectedDevicePlay(sess, 'PlayNext');
                });
            });
        }

        function loadDevices() {
            if (listEl) {
                listEl.innerHTML = '<div class="bfx-rcast-loading">Scanning for online Jellyfin players…</div>';
            }
            if (refreshBtn) {
                refreshBtn.classList.add('is-spinning');
            }
            fetchControllableRemoteSessions().then(function (sessions) {
                if (refreshBtn) {
                    refreshBtn.classList.remove('is-spinning');
                }
                renderDeviceList(sessions, null);
            }).catch(function () {
                if (refreshBtn) {
                    refreshBtn.classList.remove('is-spinning');
                }
                renderDeviceList([], 'Could not query active Jellyfin sessions right now.');
            });
        }

        if (refreshBtn) {
            refreshBtn.addEventListener('click', loadDevices);
        }
        var discBtn = m.modal.querySelector('[data-rc-pick="disconnect"]');
        if (discBtn) {
            discBtn.addEventListener('click', function () {
                clearRemoteCastTarget(false);
                m.close(false);
            });
        }
        var nativeBtn = m.modal.querySelector('[data-rc-pick="native-cast"]');
        if (nativeBtn) {
            nativeBtn.addEventListener('click', function () {
                if (state.remoteCastTarget) {
                    clearRemoteCastTarget(true);
                }
                m.close(true);
                openNativeHeaderMenu('cast', { forceNative: true });
            });
        }
        var closeBtn = m.modal.querySelector('[data-rc-pick="close"]');
        if (closeBtn) {
            closeBtn.addEventListener('click', function () { m.close(false); });
        }

        loadDevices();
        return m;
    }

    function openNativeHeaderMenu(kind, opts) {
        var options = opts || {};
        if (kind === 'cast' && !options.forceNative && state.remoteCastTarget && canUseRemoteCastControl()) {
            openRemoteCastPickerModal({});
            return;
        }
        var b = findNativeHeaderButton(kind);
        if (!b) {
            if (kind === 'cast') {
                if (window.chrome && window.chrome.cast && typeof window.chrome.cast.requestSession === 'function') {
                    try {
                        window.chrome.cast.requestSession(function () {}, function () {});
                        return;
                    } catch (eV1Direct) {}
                }
                if (window.cast && window.cast.framework && typeof window.cast.framework.CastContext === 'function') {
                    try {
                        window.cast.framework.CastContext.getInstance().requestSession();
                        return;
                    } catch (eDirect) {}
                }
            }
            var unavailMsg = (typeof window.isSecureContext === 'boolean' && !window.isSecureContext)
                ? 'Google Cast requires HTTPS (or localhost) in Chrome or Edge.'
                : 'Casting isn\'t available on this browser or device.';
            showToast(unavailMsg, 'info');
            return;
        }
        if (kind === 'cast') {
            var castInfo = getNativeCastState();
            if (!castInfo.connected) {
                autoSelectGoogleCastFromPlayOnSheet(function () {
                    try { b.click(); } catch (e) {}
                });
                return;
            }
            setTimeout(function () {
                try { b.click(); } catch (e) {}
                setTimeout(anchorFloatingPlayOnSheetTopRight, 40);
                setTimeout(anchorFloatingPlayOnSheetTopRight, 140);
            }, 40);
            return;
        }
        setTimeout(function () {
            try { b.click(); } catch (e) {}
        }, 60);
    }

    document.addEventListener('click', function (ev) {
        if (!isStreamFlixRuntimeEnabled() || !ev || !ev.isTrusted || !ev.target || !ev.target.closest) {
            return;
        }
        var osdCastBtn = ev.target.closest('.osdHeader .btnCast, .osdHeader .headerCastButton, .osdHeader .castButton, #videoOsdPage .btnCast');
        if (!osdCastBtn) {
            return;
        }
        var castInfo = getNativeCastState();
        if (!castInfo.connected && !osdCastBtn.classList.contains('castButton-active')) {
            autoSelectGoogleCastFromPlayOnSheet(null);
        }
    }, true);

    function syncHeaderCastIndicator(btn) {
        if (!btn) {
            return;
        }
        yieldRemoteCastTargetToNativeCast();
        var info = getActiveRemoteCastState();
        var badge = btn.querySelector('.streamflix-header-cast');
        if (info.connected && !badge) {
            badge = document.createElement('span');
            badge.className = 'streamflix-header-cast';
            badge.innerHTML = icon('cast');
            badge.addEventListener('click', function (ev) {
                ev.stopPropagation();
                if (canUseRemoteCastControl()) {
                    openRemoteCastPickerModal({});
                } else {
                    openNativeHeaderMenu('cast');
                }
            });
            btn.insertBefore(badge, btn.firstChild);
        } else if (!info.connected && badge && badge.parentNode) {
            badge.parentNode.removeChild(badge);
        }
        if (badge && info.connected) {
            badge.title = 'Casting to ' + (info.deviceName || 'another device');
        }
        syncRemoteCastControlBar();
    }

    function closeNotificationsDropdown() {
        state.notificationsOpen = false;
        var nd = document.getElementById('streamflix-notif-dropdown');
        if (nd && nd.parentNode) {
            nd.parentNode.removeChild(nd);
        }
        var bell = document.getElementById('streamflix-header-bell-btn');
        if (bell && bell.parentNode) {
            bell.parentNode.removeChild(bell);
        }
    }

    function closeAccountDropdown() {
        state.accountDropdownOpen = false;
        var dd = document.getElementById('streamflix-account-dropdown');
        if (dd && dd.parentNode) {
            dd.parentNode.removeChild(dd);
        }
        var btn = document.getElementById('streamflix-header-profile-btn');
        if (btn) {
            btn.classList.remove('open');
        }
        syncMobileDockState();
    }

    var SEERR_SEEN_AVAIL_PREFIX = 'streamflix_seen_seerr_avail_v1_';

    function markSeerrAvailableRequestsSeen(requestsList) {
        var pid = (state.activeProfile && state.activeProfile.id) || '';
        if (!pid || !Array.isArray(requestsList)) {
            return;
        }
        var seenMap = {};
        var existing = loadJson(SEERR_SEEN_AVAIL_PREFIX + pid, []);
        if (Array.isArray(existing)) {
            existing.forEach(function (id) { seenMap[String(id)] = true; });
        }
        requestsList.forEach(function (r) {
            var k = String((r && r.statusKey) || '').toLowerCase();
            if ((k === 'available' || k === 'partial') && r && r.id) {
                seenMap[String(r.id)] = true;
            }
        });
        saveJson(SEERR_SEEN_AVAIL_PREFIX + pid, Object.keys(seenMap).slice(-200));
        state.seerrUnseenReadyCount = 0;
    }

    function ensureSeerrReadyBadgeChecked() {
        if (!state.activeProfile || !state.activeProfile.id || !isCurrentProfileSeerrAllowed()) {
            state.seerrUnseenReadyCount = 0;
            return;
        }
        if (state.config && state.config.enableSeerrReadyBadge === false) {
            state.seerrUnseenReadyCount = 0;
            return;
        }
        var pid = state.activeProfile.id;
        var now = Date.now();
        if (state.seerrReadyCheckedForPid === pid && state.seerrReadyCheckedAt && (now - state.seerrReadyCheckedAt) < 300000) {
            return;
        }
        state.seerrReadyCheckedForPid = pid;
        state.seerrReadyCheckedAt = now;
        apiFetch('/StreamFlix/Seerr/Requests?profileId=' + encodeURIComponent(pid)).then(function (res) {
            if (!state.activeProfile || state.activeProfile.id !== pid) {
                return;
            }
            var reqs = (res && Array.isArray(res.requests)) ? res.requests : [];
            var seenArr = loadJson(SEERR_SEEN_AVAIL_PREFIX + pid, null);
            if (!Array.isArray(seenArr)) {
                // First time seeing requests on this browser: baseline existing available items so we only badge newly fulfilled ones!
                markSeerrAvailableRequestsSeen(reqs);
                return;
            }
            var seenMap = {};
            seenArr.forEach(function (id) { seenMap[String(id)] = true; });
            var unseen = 0;
            reqs.forEach(function (r) {
                var k = String((r && r.statusKey) || '').toLowerCase();
                if ((k === 'available' || k === 'partial') && r && r.id && !seenMap[String(r.id)]) {
                    unseen++;
                }
            });
            state.seerrUnseenReadyCount = unseen;
            var liveRow = document.getElementById('streamflix-dd-seerr-requests');
            if (liveRow && unseen > 0 && !liveRow.querySelector('.bfx-dd-ready-pill')) {
                var pill = document.createElement('span');
                pill.className = 'bfx-dd-ready-pill';
                pill.textContent = sfT('ready_badge', { n: unseen });
                liveRow.appendChild(pill);
            }
        }).catch(function () {});
    }

    function toggleAccountDropdown() {
        if (state.accountDropdownOpen && document.getElementById('streamflix-account-dropdown')) {
            closeAccountDropdown();
            return;
        }
        closeNotificationsDropdown();
        var active = state.activeProfile;
        if (!active) {
            return;
        }
        ensureSeerrReadyBadgeChecked();
        state.accountDropdownOpen = true;
        var btn = document.getElementById('streamflix-header-profile-btn');
        if (btn) {
            btn.classList.add('open');
        }

        var existing = document.getElementById('streamflix-account-dropdown');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }

        var profiles = getProfiles();
        var isGuest = isGuestPassSession();
        var isKidsActive = Boolean(active.isKids);
        var isAdmin = !isGuest && !isKidsActive && isActiveProfileAdmin();
        var canManageGuests = !isGuest && !isKidsActive && canActiveProfileManageGuestPasses();
        var googleEmail = state.googleUser && state.googleUser.email;
        var sessionUsername = state.googleUser && state.googleUser.username;
        var isOidcSession = Boolean(state.googleUser && state.googleUser.authKind === 'oidc');
        var guestRel = isGuest
            ? formatRelativeExpiry((state.config && state.config.guestPassExpiresAt) || (state.googleUser && state.googleUser.expiresAt))
            : '';
        var accountSubLabel = isKidsActive
            ? ('Kids Mode' + (isGuest && guestRel ? (' · ' + guestRel) : ' · Family-friendly titles'))
            : (isGuest
                ? ('Temporary Guest Pass' + (guestRel ? ' · ' + guestRel : ''))
                : (isOidcSession
                    ? ((state.googleUser.providerName || getOidcProviderLabel()) + ' · ' + (googleEmail || sessionUsername || active.jellyfinUsername || active.name))
                    : (googleEmail
                        || (sessionUsername ? ((state.googleUser.authKind === 'jellyfin_admin' ? 'Admin · ' : 'Signed in as ') + sessionUsername) : '')
                        || (state.config && state.config.bypassLoginGateOnLan && state.config.isLocalLan ? ('Local Network · ' + (active.jellyfinUsername || active.name)) : '')
                        || ('Jellyfin user: ' + (active.jellyfinUsername || active.name)))));

        var otherProfiles = isGuest ? [] : profiles.filter(function (p) { return p.id !== active.id && !p.isExternalUser; });
        var quickProfilesHtml = otherProfiles.map(function (p) {
            var accountBlocked = p.canActivate === false;
            var lockedOut = (p.googleLocked && !p.googleLockSatisfied) || accountBlocked;
            var lockMeta = p.googleLocked ? getProfileLockMeta(p) : null;
            var lockHint = p.googleAccountEmail || p.googleAccountHint || '';
            var rowTitle = lockedOut
                ? (accountBlocked && !(p.googleLocked && !p.googleLockSatisfied)
                    ? (p.isAdmin ? 'Sign in as Administrator to switch' : 'Sign in with linked account to switch')
                    : ('Locked to ' + (lockMeta ? lockMeta.providerLabel : 'another') + (lockHint ? ' (' + lockHint + ')' : ' account')))
                : ('Switch to ' + p.name);
            var lockBadgeHtml = lockMeta
                ? '<span class="bfx-dd-prof-lock is-acct ' + lockMeta.badgeClass + '">' + lockMeta.badgeSvg + '</span>'
                : ((p.hasPin || accountBlocked) ? '<span class="bfx-dd-prof-lock">•••</span>' : '');
            return ''
                + '<button type="button" class="bfx-dd-prof' + (lockedOut ? ' is-locked' : '') + '" data-quick-switch-id="' + escapeHtml(p.id) + '" aria-label="' + escapeHtml(rowTitle) + '">'
                + '  <span class="bfx-dd-prof-av" style="background:' + escapeHtml(p.color || '#E50914') + ';">' + getProfileAvatarInnerHtml(p)
                + lockBadgeHtml
                + '</span>'
                + '  <span class="bfx-dd-prof-name">' + escapeHtml(p.name) + '</span>'
                + '</button>';
        }).join('');

        var ddItem = function (id, iconName, label, sub, extraClass, trailing) {
            return '<button type="button" role="menuitem" class="streamflix-dd-item' + (extraClass ? ' ' + extraClass : '') + '" id="' + id + '">'
                + '<span class="bfx-dd-ico">' + icon(iconName) + '</span>'
                + '<span class="bfx-dd-label">' + escapeHtml(label) + (sub ? '<small>' + escapeHtml(sub) + '</small>' : '') + '</span>'
                + (trailing || '')
                + '</button>';
        };

        var castBtnNative = findNativeHeaderButton('cast');
        var canRemoteCast = canUseRemoteCastControl();
        var castInfo = getActiveRemoteCastState();
        var isPhoneSheet = Boolean(document.body && document.body.classList.contains('bfx-phone-mode'));
        var canPhoneSurprise = isPhoneSheet
            && state.cinemaHubEnabled !== false
            && state.hubData
            && ((state.hubData.allMovies ? state.hubData.allMovies.length : 0) + (state.hubData.allSeries ? state.hubData.allSeries.length : 0)) >= 2;

        var ddTile = function (id, iconName, label, hint, extraClass) {
            return '<button type="button" role="menuitem" class="bfx-dd-tile' + (extraClass ? ' ' + extraClass : '') + '" id="' + id + '" aria-label="' + escapeHtml(hint) + '">'
                + '<span class="bfx-dd-tile-ico">' + icon(iconName) + '</span>'
                + '<span class="bfx-dd-tile-label">' + escapeHtml(label) + '</span>'
                + '</button>';
        };
        var wpEnabled = !isKidsActive && typeof isWatchTogetherEnabled === 'function' && isWatchTogetherEnabled();
        var wpActiveGroup = wpEnabled && typeof watchPartyState !== 'undefined' ? watchPartyState.activeGroup : null;
        var wpCount = wpActiveGroup && typeof getActiveWatchPartyParticipantCount === 'function' ? getActiveWatchPartyParticipantCount() : 0;
        var coWatchList = wpEnabled && typeof getActiveCoWatchProfiles === 'function' ? getActiveCoWatchProfiles() : [];
        var coWatchCount = coWatchList.length;
        var wpRowLive = Boolean(wpActiveGroup || coWatchCount > 0);
        var wpTrailingHtml = wpActiveGroup
            ? ('<span class="bfx-dd-wp-live-pill"><span class="bfx-wp-pulse-dot" aria-hidden="true"></span><span>Live · ' + wpCount + '</span></span>')
            : (coWatchCount > 0
                ? ('<span class="bfx-dd-wp-live-pill is-cowatch"><span>+' + coWatchCount + '</span></span>')
                : '');
        var wpSubLabel = wpActiveGroup
            ? ('In "' + (wpActiveGroup.name || wpActiveGroup.groupName || wpActiveGroup.GroupName || 'Watch Party') + '"' + (wpActiveGroup.roomId ? ' · ' + wpActiveGroup.roomId : '') + (coWatchCount > 0 ? (' · +' + coWatchCount + ' on screen') : ''))
            : (coWatchCount > 0
                ? ('With ' + coWatchList.map(function (p) { return p.name; }).filter(Boolean).slice(0, 3).join(', '))
                : '');

        var liveTvMenuEnabled = state.cinemaHubEnabled === false
            && typeof isLiveTvEnabledForCurrentProfile === 'function'
            && isLiveTvEnabledForCurrentProfile()
            && !(state.liveTvData && state.liveTvData.forbidden);
        var showClientSettingsRow = !isGuest && !isKidsActive && shouldShowClientSettingsAction();

        var showPhoneMyListTile = isPhoneSheet
            && state.cinemaHubEnabled !== false
            && !(typeof isNavBuiltInHidden === 'function' && isNavBuiltInHidden('mylist'));
        var tilesHtml = ''
            + (showPhoneMyListTile ? ddTile('streamflix-dd-mylist', 'bookmark', sfT('nav_mylist'), 'Saved movies & shows', 'is-mylist') : '')
            + (canPhoneSurprise ? ddTile('streamflix-dd-surprise', 'shuffle', sfT('surprise_me'), 'Pick something great to watch', 'is-surprise') : '')
            + ((!isGuest && !isKidsActive && (canRemoteCast || castBtnNative))
                ? ddTile('streamflix-dd-cast', 'cast', castInfo.connected ? sfT('casting') : sfT('cast'), castInfo.connected ? ('Connected to ' + (castInfo.deviceName || 'another device')) : 'Play on MPV Shim, TV, or Chromecast', 'is-cast' + (castInfo.connected ? ' is-live' : ''))
                : '')
            + (!isGuest && !isKidsActive ? ddTile('streamflix-dd-quick-connect', 'tv', sfT('quick_connect'), 'Sign in on a TV with a 6-digit code', 'is-qc') : '');

        var kidsLockNeeded = isKidsActive && typeof isKidsExitLockRequired === 'function' && isKidsExitLockRequired()
            && !(typeof getValidKidsExitSession === 'function' && getValidKidsExitSession());

        var hasActivityRows = Boolean(liveTvMenuEnabled || wpEnabled || isCurrentProfileSeerrAllowed() || (canManageGuests && !isAdmin));
        var adminDuoHtml = isAdmin
            ? ('<div class="bfx-dd-duo">'
                + '<button type="button" role="menuitem" class="bfx-dd-duo-btn" id="streamflix-dd-plugin-settings">' + icon('sliders') + '<span>' + escapeHtml(getBrandName()) + '</span></button>'
                + '<button type="button" role="menuitem" class="bfx-dd-duo-btn" id="streamflix-dd-dashboard">' + icon('grid') + '<span>' + escapeHtml(sfT('dashboard')) + '</span></button>'
                + '</div>')
            : '';

        var seerrReadyCount = (state.config && state.config.enableSeerrReadyBadge === false) ? 0 : (Number(state.seerrUnseenReadyCount) || 0);
        var seerrTrailingHtml = seerrReadyCount > 0
            ? ('<span class="bfx-dd-ready-pill">' + escapeHtml(sfT('ready_badge', { n: seerrReadyCount })) + '</span>')
            : '';

        var dd = document.createElement('div');
        dd.id = 'streamflix-account-dropdown';
        dd.setAttribute('role', 'menu');
        dd.innerHTML = ''
            + '<div class="streamflix-dd-active-header">'
            + '  <div class="streamflix-dd-active-avatar" style="background:' + escapeHtml(active.color || '#E50914') + ';">' + getProfileAvatarInnerHtml(active) + '</div>'
            + '  <div class="streamflix-dd-active-meta">'
            + '    <div class="streamflix-dd-active-name">'
            + '      <span>' + escapeHtml(active.name) + '</span>'
            + (isKidsActive
                ? '<span class="streamflix-dd-kids-pill">KIDS</span>'
                : (isGuest
                    ? '<span class="streamflix-dd-guest-pill">Guest</span>'
                    : (active.isAdmin ? '<span class="streamflix-dd-admin-pill">Admin</span>' : '')))
            + '    </div>'
            + '    <div class="streamflix-dd-active-sub">' + escapeHtml(accountSubLabel) + '</div>'
            + '  </div>'
            + '  <button type="button" class="bfx-dd-close" id="streamflix-dd-close" aria-label="Close menu">' + icon('chevronDown') + '</button>'
            + '</div>'
            + (isKidsActive && !isGuest
                ? ('<div class="bfx-dd-kids-exit-wrap"><button type="button" class="bfx-dd-exit-kids-btn" id="streamflix-dd-exit-kids">'
                    + (kidsLockNeeded ? icon('lock') : icon('logout'))
                    + '<span>' + escapeHtml(sfT('exit_kids')) + '</span></button></div>')
                : '')
            + (isGuest
                ? ''
                : (isKidsActive
                    ? (otherProfiles.length ? ('<div class="bfx-dd-profiles">' + quickProfilesHtml + '</div>') : '')
                    : ('<div class="bfx-dd-profiles">' + quickProfilesHtml
                        + '<button type="button" class="bfx-dd-prof bfx-dd-prof-manage" id="streamflix-dd-manage-profiles" aria-label="' + escapeHtml(sfT('manage_profiles')) + '"><span class="bfx-dd-prof-av">' + icon('edit') + '</span><span class="bfx-dd-prof-name">' + escapeHtml(sfT('manage')) + '</span></button>'
                        + '</div>')))
            + (tilesHtml ? ('<div class="bfx-dd-tiles">' + tilesHtml + '</div>') : '')
            + (isKidsActive
                ? ((isCurrentProfileSeerrAllowed() ? ('<div class="streamflix-dd-divider"></div>' + ddItem('streamflix-dd-seerr-requests', 'seerrIcon', sfT('media_requests'), '', '', seerrTrailingHtml)) : '')
                    + (isGuest ? ('<div class="streamflix-dd-divider"></div>' + ddItem('streamflix-dd-signout', 'logout', sfT('exit_guest'), '', 'danger')) : ''))
                : ((hasActivityRows ? '<div class="streamflix-dd-divider"></div>' : '')
                    + (liveTvMenuEnabled ? ddItem('streamflix-dd-livetv', 'tv', sfT('nav_livetv'), '', '') : '')
                    + (wpEnabled ? ddItem('streamflix-dd-watch-party', 'party', sfT('watch_together'), wpSubLabel, wpRowLive ? 'is-watchparty-live' : '', wpTrailingHtml) : '')
                    + (isCurrentProfileSeerrAllowed() ? ddItem('streamflix-dd-seerr-requests', 'seerrIcon', sfT('media_requests'), '', '', seerrTrailingHtml) : '')
                    + (canManageGuests ? ddItem('streamflix-dd-guest-passes', 'ticket', sfT('guest_passes'), '', '') : '')
                    + (!isGuest ? '<div class="streamflix-dd-divider"></div>' : '')
                    + (!isGuest ? ddItem('streamflix-dd-user-prefs', 'gear', sfT('settings'), '', '') : '')
                    + (showClientSettingsRow ? ddItem('streamflix-dd-client-settings', 'smartphone', sfT('client_settings'), '', 'is-client-settings') : '')
                    + adminDuoHtml
                    + '<div class="streamflix-dd-divider"></div>'
                    + ddItem('streamflix-dd-signout', 'logout', isGuest ? sfT('exit_guest') : sfT('sign_out'), '', 'danger')));

        document.body.appendChild(dd);

        Array.prototype.forEach.call(dd.querySelectorAll('[data-quick-switch-id]'), function (row) {
            row.addEventListener('click', function () {
                var target = findProfileById(row.getAttribute('data-quick-switch-id'));
                closeAccountDropdown();
                if (target) {
                    handleSelectProfile(target);
                }
            });
        });

        var bind = function (id, handler) {
            var el = document.getElementById(id);
            if (el) {
                el.addEventListener('click', function () {
                    closeAccountDropdown();
                    handler();
                });
            }
        };

        bind('streamflix-dd-close', function () {});
        bind('streamflix-dd-exit-kids', function () {
            if (typeof exitKidsModeToPicker === 'function') {
                exitKidsModeToPicker();
            }
        });
        bind('streamflix-dd-livetv', function () {
            if (state.cinemaHubEnabled === false) {
                var sid = resolveKnownServerId();
                window.location.hash = '#/livetv?tab=0' + (sid ? ('&serverId=' + encodeURIComponent(sid)) : '');
                return;
            }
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
            state.activeCategory = 'livetv';
            state.heroIndex = 0;
            if (!isOnHomeRoute()) {
                window.location.hash = '#/home';
                setTimeout(function () {
                    ensureCinemaHubMounted();
                    renderCinemaHubContents();
                    syncMobileDockState();
                    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
                }, 40);
            } else {
                ensureCinemaHubMounted();
                renderCinemaHubContents();
                syncMobileDockState();
                try { window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); } catch (e) {}
            }
        });
        bind('streamflix-dd-watch-party', function () {
            if (typeof openWatchTogetherModal === 'function') {
                openWatchTogetherModal({});
            }
        });
        bind('streamflix-dd-mylist', function () {
            cancelPendingSearch();
            state.mobileSearchOpen = false;
            state.searchQuery = '';
            state.searchResults = null;
            state.seerrSearchResults = null;
            state.browseFilter = null;
            state.libraryBrowser = null;
            state.activeCategory = 'mylist';
            state.heroIndex = 0;
            if (!isOnHomeRoute()) {
                window.location.hash = '#/home';
                setTimeout(function () {
                    ensureCinemaHubMounted();
                    renderCinemaHubContents();
                    syncMobileDockState();
                    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
                }, 40);
            } else {
                ensureCinemaHubMounted();
                renderCinemaHubContents();
                syncMobileDockState();
                try { window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); } catch (e) {}
            }
        });
        bind('streamflix-dd-surprise', function () {
            triggerSurpriseMe();
        });
        // Cast opens StreamFlix's remote player picker (MPV Shim + Jellyfin sessions + Chromecast bridge)
        bind('streamflix-dd-cast', function () {
            if (canUseRemoteCastControl()) {
                openRemoteCastPickerModal({});
            } else {
                openNativeHeaderMenu('cast');
            }
        });
        bind('streamflix-dd-quick-connect', function () {
            openQuickConnectModal();
        });
        bind('streamflix-dd-client-settings', function () {
            openClientSettingsAction();
        });
        bind('streamflix-dd-seerr-requests', function () {
            openSeerrRequestsModal();
        });
        bind('streamflix-dd-guest-passes', function () {
            openGuestPassesModal();
        });
        bind('streamflix-dd-manage-profiles', function () {
            window.__STREAMFLIX_OPEN_PROFILE_PICKER__(true);
        });
        bind('streamflix-dd-user-prefs', function () {
            window.location.hash = '#/mypreferencesmenu';
        });
        bind('streamflix-dd-plugin-settings', function () {
            openStreamFlixAdminRoute('#/configurationpage?name=StreamFlix');
        });
        bind('streamflix-dd-dashboard', function () {
            openStreamFlixAdminRoute('#/dashboard');
        });
        bind('streamflix-dd-signout', function () {
            var signoutMsg = isGuest
                ? 'You\'ll exit this Guest Pass on this device.'
                : (isOpenWithoutLogin(state.config) && !(state.googleUser && state.googleUser.token)
                    ? 'You\'ll exit this profile and return to Who\'s Watching.'
                    : 'You\'ll need to sign in again on this device.');
            confirmDialog({
                title: isGuest ? 'Exit Guest Pass?' : ('Sign out of ' + getBrandName() + '?'),
                message: signoutMsg,
                confirmText: isGuest ? 'Exit Guest Pass' : 'Sign Out'
            }).then(function (ok) {
                if (ok) {
                    signOutHousehold();
                }
            });
        });
        syncMobileDockState();
    }

    // Close dropdown when clicking outside
    document.addEventListener('click', function (ev) {
        if (state.notificationsOpen) {
            var nd = document.getElementById('streamflix-notif-dropdown');
            var bell = document.getElementById('streamflix-header-bell-btn');
            if (nd && !nd.contains(ev.target) && (!bell || !bell.contains(ev.target))) {
                closeNotificationsDropdown();
            }
        }
        if (!state.accountDropdownOpen) {
            return;
        }
        var dd = document.getElementById('streamflix-account-dropdown');
        var btn = document.getElementById('streamflix-header-profile-btn');
        var dock = document.getElementById('streamflix-mobile-dock');
        if (dd && !dd.contains(ev.target) && (!btn || !btn.contains(ev.target)) && (!dock || !dock.contains(ev.target))) {
            closeAccountDropdown();
        }
    });

    function unmarkCornerBrandElement(el) {
        if (!el) {
            return;
        }
        el.removeAttribute('data-streamflix-corner-brand');
        el.classList.remove('streamflix-toolbar-brand-link');
        var inlines = el.querySelectorAll('.streamflix-inline-brand');
        for (var i = 0; i < inlines.length; i++) {
            if (inlines[i].parentNode) {
                inlines[i].parentNode.removeChild(inlines[i]);
            }
        }
    }

    function styleCornerBrandElement(el) {
        if (!el) {
            return;
        }
        el.setAttribute('data-streamflix-corner-brand', 'true');
        el.classList.add('streamflix-toolbar-brand-link');
        if (!el.__bfxCornerResetBound) {
            el.__bfxCornerResetBound = true;
            el.addEventListener('click', function () {
                if (typeof isSearchPageActive === 'function' && isSearchPageActive() && typeof closeSearchPage === 'function') {
                    state.activeCategory = 'all';
                    closeSearchPage();
                } else if (state.browseFilter || state.libraryBrowser || state.activeCategory !== 'all') {
                    state.browseFilter = null;
                    state.libraryBrowser = null;
                    state.activeCategory = 'all';
                    if (isOnHomeRoute()) {
                        renderCinemaHubContents();
                    }
                }
            });
        }

        // Hide any Jellyfin triangle icon img / svg / startIcon inside the brand button
        var icons = el.querySelectorAll('img, svg, .MuiButton-startIcon, .MuiButton-icon');
        for (var k = 0; k < icons.length; k++) {
            icons[k].style.setProperty('display', 'none', 'important');
        }

        // Remove any legacy .streamflix-inline-brand child spans if native text nodes exist, or keep exactly ONE text node with the configured brand logo
        var brandLogo = getBrandLogoText();
        var inlines = el.querySelectorAll('.streamflix-inline-brand');
        for (var m = 1; m < inlines.length; m++) {
            if (inlines[m].parentNode) {
                inlines[m].parentNode.removeChild(inlines[m]);
            }
        }

        var foundFirstText = false;
        var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
        var node;
        while ((node = walker.nextNode())) {
            var val = (node.nodeValue || '').trim();
            if (val) {
                if (!foundFirstText) {
                    if (node.nodeValue !== brandLogo) {
                        node.nodeValue = brandLogo;
                    }
                    foundFirstText = true;
                } else {
                    // Clear any secondary text node so it can NEVER double
                    node.nodeValue = '';
                }
            }
        }
        if (!foundFirstText && !el.querySelector('.streamflix-inline-brand')) {
            var span = document.createElement('span');
            span.className = 'streamflix-inline-brand';
            span.textContent = brandLogo;
            el.appendChild(span);
        }
    }

    function syncNativeAppMuiBackButtonState() {
        if (!document.body) {
            return;
        }
        var hasVisibleBackBtn = false;
        var backIcons = document.querySelectorAll('.MuiToolbar-root svg[data-testid="ArrowBackIcon"]');
        for (var i = 0; i < backIcons.length; i++) {
            var btn = backIcons[i].closest ? backIcons[i].closest('.MuiIconButton-root, button, a') : backIcons[i].parentNode;
            if (btn && btn.classList) {
                btn.classList.add('bfx-mui-back-btn');
                if (btn.offsetParent !== null) {
                    hasVisibleBackBtn = true;
                }
            }
        }
        document.body.classList.toggle('bfx-has-mui-back-btn', hasVisibleBackBtn);
    }

    function syncFallbackCornerBrand(hasVisibleNativeBrand) {
        syncNativeAppMuiBackButtonState();
        var fb = document.getElementById('bfx-fixed-corner-brand');
        var suppressFallback = Boolean(hasVisibleNativeBrand)
            || isVideoPlayerActive()
            || isGateOpen()
            || isAdminConfigRoute()
            || (state.cinemaHubEnabled === false && !isUserPreferencesRoute());

        if (suppressFallback) {
            if (fb && fb.parentNode) {
                fb.parentNode.removeChild(fb);
            }
            return;
        }

        var brandLogo = getBrandLogoText();
        if (!fb && document.body) {
            fb = document.createElement('a');
            fb.id = 'bfx-fixed-corner-brand';
            fb.href = '#/home';
            fb.className = 'bfx-fixed-corner-brand';
            fb.setAttribute('aria-label', getBrandName() + ' Home');
            fb.addEventListener('click', function () {
                if (typeof isSearchPageActive === 'function' && isSearchPageActive() && typeof closeSearchPage === 'function') {
                    state.activeCategory = 'all';
                    closeSearchPage();
                }
            });
            document.body.appendChild(fb);
        }
        if (fb && fb.textContent !== brandLogo) {
            fb.textContent = brandLogo;
        }
    }

    function replaceToolbarLogoInPlace() {
        try {
            // Remove any legacy floating #streamflix-fixed-brand element
            var legacyFixed = document.getElementById('streamflix-fixed-brand');
            if (legacyFixed && legacyFixed.parentNode) {
                legacyFixed.parentNode.removeChild(legacyFixed);
            }

            // Never inject STREAMFLIX into the Video Player OSD header!
            if (isVideoPlayerActive()) {
                var osdTitles = document.querySelectorAll('.skinHeader .pageTitle, .osdHeader .pageTitle, [data-streamflix-corner-brand="true"]');
                for (var z = 0; z < osdTitles.length; z++) {
                    if (osdTitles[z].closest && osdTitles[z].closest('.skinHeader')) {
                        unmarkCornerBrandElement(osdTitles[z]);
                    }
                }
                syncFallbackCornerBrand(false);
                if (typeof syncKidsModeChrome === 'function') {
                    syncKidsModeChrome();
                }
                return;
            }

            var srvName = ((state.config && state.config.serverName) || '').toLowerCase();
            var hasMuiToolbar = Boolean(document.querySelector('.MuiToolbar-root'));
            var visibleStyledEl = null;

            // 1. If Jellyfin 10.11 / 12.1 React MuiToolbar is present, style ONLY the single first brand element inside .MuiToolbar-root
            if (hasMuiToolbar) {
                // Clean .skinHeader .pageTitle so we don't get a second STREAMFLIX logo underneath .MuiToolbar-root
                var skinLogos = document.querySelectorAll('.skinHeader .pageTitleWithDefaultLogo, .skinHeader .pageTitleWithLogo, .skinHeader [data-streamflix-corner-brand="true"]');
                for (var s = 0; s < skinLogos.length; s++) {
                    unmarkCornerBrandElement(skinLogos[s]);
                }

                var candidates = document.querySelectorAll('.MuiToolbar-root a, .MuiToolbar-root button');
                var styledOne = false;
                for (var i = 0; i < candidates.length; i++) {
                    var el = candidates[i];
                    if (el.id === 'streamflix-header-profile-btn') {
                        continue;
                    }
                    if (el.closest && (el.closest('.MuiDrawer-root') || el.closest('.MuiDrawer-paper'))) {
                        continue;
                    }
                    var href = (el.getAttribute('href') || '').toLowerCase();
                    var text = (el.textContent || '').trim().toLowerCase();
                    if (href.indexOf('tab=') !== -1 || text.indexOf('favorite') !== -1) {
                        continue;
                    }

                    var isHomeHref = href === '#/'
                        || href === '/web/#/'
                        || href === '#/home'
                        || href === '#/home.html'
                        || href === '/web/#/home'
                        || href === '/web/#/home.html';

                    var hasBrandImg = Boolean(el.querySelector('img'));
                    var currentBrandLower = getBrandLogoText().toLowerCase();
                    var isBrandText = text === 'jellyfin'
                        || text === 'streamflix'
                        || (currentBrandLower && text === currentBrandLower)
                        || (srvName && text === srvName);

                    if (!styledOne && (isHomeHref || hasBrandImg || isBrandText || el.getAttribute('data-streamflix-corner-brand') === 'true')) {
                        styleCornerBrandElement(el);
                        styledOne = true;
                        if (el.offsetParent !== null && el.getBoundingClientRect().width > 8) {
                            visibleStyledEl = el;
                        }
                    } else if (el.getAttribute('data-streamflix-corner-brand') === 'true') {
                        unmarkCornerBrandElement(el);
                    }
                }
                syncFallbackCornerBrand(Boolean(visibleStyledEl));
                if (typeof syncKidsModeChrome === 'function') {
                    syncKidsModeChrome();
                }
                return;
            }

            // 2. Fallback for classic skinHeader (when .MuiToolbar-root is not present and not in OSD)
            var classicLogos = document.querySelectorAll('.skinHeader:not(.osdHeader) .pageTitleWithDefaultLogo, .skinHeader:not(.osdHeader) .pageTitleWithLogo');
            if (classicLogos.length > 0) {
                var cl = classicLogos[0];
                var classicBrand = getBrandLogoText();
                cl.setAttribute('data-streamflix-corner-brand', 'true');
                cl.style.setProperty('background-image', 'none', 'important');
                cl.style.setProperty('width', 'auto', 'important');
                if (cl.textContent !== classicBrand) {
                    cl.innerHTML = '<span class="streamflix-inline-brand">' + escapeHtml(classicBrand) + '</span>';
                }
                if (cl.offsetParent !== null && cl.getBoundingClientRect().width > 8) {
                    visibleStyledEl = cl;
                }
            }
            syncFallbackCornerBrand(Boolean(visibleStyledEl));
            if (typeof syncKidsModeChrome === 'function') {
                syncKidsModeChrome();
            }
        } catch (e) {}
    }
