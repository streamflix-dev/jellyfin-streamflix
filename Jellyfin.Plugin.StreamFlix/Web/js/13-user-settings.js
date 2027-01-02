/* StreamFlix Client (13/14) — Redesigned User Settings & Preferences */
    /* ----------------------------------------------------------------------
       7b. Redesigned User Settings & Preferences (#/mypreferences* & #/userprofile)
       ---------------------------------------------------------------------- */
    var USER_PREFS_SUBPAGES = {
        profile: {
            icon: 'user',
            title: 'Account & Password',
            subtitle: 'Jellyfin password & server account image',
            selector: '#userProfilePage:not(.hide), .userProfilePage:not(.hide)'
        },
        display: {
            icon: 'tv',
            title: 'Display',
            subtitle: 'App language, date/time format & browsing behavior',
            selector: '#displayPreferencesPage:not(.hide), .displayPreferencesPage:not(.hide)'
        },
        home: {
            icon: 'grid',
            title: 'Libraries & Home Sections',
            subtitle: 'Configured library order & classic Jellyfin sections',
            selector: '#homePreferencesPage:not(.hide), .homePreferencesPage:not(.hide)'
        },
        playback: {
            icon: 'play',
            title: 'Playback',
            subtitle: 'Streaming quality, preferred audio language & autoplay',
            selector: '#languagePreferencesPage:not(.hide), #playbackPreferencesPage:not(.hide), .languagePreferencesPage:not(.hide)'
        },
        subtitles: {
            icon: 'subtitles',
            title: 'Subtitles',
            subtitle: 'Subtitle language, burn-in & caption appearance',
            selector: '#subtitlePreferencesPage:not(.hide), .subtitlePreferencesPage:not(.hide)'
        },
        controls: {
            icon: 'sliders',
            title: 'Controls',
            subtitle: 'Keyboard shortcuts & controller navigation',
            selector: '#controlsPreferencesPage:not(.hide), .controlsPreferencesPage:not(.hide)'
        }
    };

    function getUserPreferencesRouteKind() {
        var rawHash = String(window.location.hash || '');
        var h = rawHash.toLowerCase();
        if (h.indexOf('configurationpage') !== -1 || h.indexOf('dashboard') !== -1) {
            return '';
        }
        if (h.indexOf('mypreferencesquickconnect') !== -1) {
            try {
                window.location.replace('#/mypreferencesmenu');
            } catch (e) {
                window.location.hash = '#/mypreferencesmenu';
            }
            return '';
        }
        if (h.indexOf('mypreferencesmenu') !== -1) {
            return 'menu';
        }
        if (h.indexOf('mypreferencesdisplay') !== -1) {
            return 'display';
        }
        if (h.indexOf('mypreferenceshome') !== -1) {
            return 'home';
        }
        if (h.indexOf('mypreferencesplayback') !== -1) {
            return 'playback';
        }
        if (h.indexOf('mypreferencessubtitles') !== -1) {
            return 'subtitles';
        }
        if (h.indexOf('mypreferencescontrols') !== -1) {
            return 'controls';
        }
        if (h.indexOf('userprofile') !== -1 || h.indexOf('myprofile') !== -1) {
            var uidMatch = rawHash.match(/[?&]userid=([^&#]+)/i);
            if (!uidMatch) {
                return 'profile';
            }
            var targetUid = '';
            try {
                targetUid = decodeURIComponent(uidMatch[1]);
            } catch (e) {
                targetUid = uidMatch[1];
            }
            var activeUid = getActiveUserId();
            if (!activeUid || normalizeGuid(targetUid) === normalizeGuid(activeUid)) {
                return 'profile';
            }
            return '';
        }
        if (document.querySelector('#myPreferencesMenuPage:not(.hide)')) {
            return 'menu';
        }
        return '';
    }

    function isUserPreferencesRoute() {
        return Boolean(getUserPreferencesRouteKind());
    }

    function navigateBackToStreamFlixHome(ev) {
        if (ev && (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button > 0)) {
            return;
        }
        if (ev) {
            ev.preventDefault();
        }
        cancelPendingSearch();
        state.activeCategory = 'all';
        state.heroIndex = 0;
        state.searchQuery = '';
        state.searchResults = null;
        state.seerrSearchResults = null;
        state.browseFilter = null;
        state.libraryBrowser = null;
        if (!isOnHomeRoute()) {
            window.location.hash = '#/home';
        }
        setTimeout(function () {
            if (state.cinemaHubEnabled !== false && isOnHomeRoute()) {
                ensureCinemaHubMounted();
                renderCinemaHubContents();
            }
            try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
        }, 30);
    }

    function findActiveUserPreferencesPageEl(kind) {
        if (!kind) {
            return null;
        }
        if (kind === 'menu') {
            return document.querySelector('#myPreferencesMenuPage:not(.hide), .myPreferencesMenuPage:not(.hide)');
        }
        var meta = USER_PREFS_SUBPAGES[kind];
        if (meta && meta.selector) {
            var found = document.querySelector(meta.selector);
            if (found) {
                return found;
            }
        }
        return document.querySelector('.mainAnimatedPages > .page:not(.hide):not(#indexPage):not(#loginPage):not(#itemDetailPage):not(#videoOsdPage)');
    }

    function buildCinemaHubToggleCardHtml() {
        var brand = escapeHtml(getBrandName());
        var hubOn = state.cinemaHubEnabled !== false;
        var visPrefs = typeof getEffectiveVisualPrefs === 'function'
            ? getEffectiveVisualPrefs()
            : { preset: 'netflix', density: 'standard' };
        var presetLabelMap = {
            netflix: 'Netflix Classic',
            oled: 'OLED Pure Black',
            glass: 'Cinema Glass',
            midnight: 'Prime Midnight'
        };
        var activePresetLabel = presetLabelMap[visPrefs.preset] || 'Netflix Classic';
        var curScale = visPrefs.uiScale === 'large' ? 'large' : 'standard';
        return ''
            + '<div class="bfx-prefs-group" data-bfx-group="appearance">'
            + '  <div class="bfx-prefs-group-label">Appearance &amp; Home</div>'
            + '  <div class="bfx-prefs-group-card">'
            + '    <div class="bfx-prefs-feature-card" data-bfx-customize-nav="1" role="button" tabindex="0">'
            + '      <div class="bfx-prefs-feature-ico">' + icon('sliders') + '</div>'
            + '      <div class="bfx-prefs-feature-copy">'
            + '        <div class="bfx-prefs-feature-title-row">'
            + '          <span class="bfx-prefs-feature-title">Appearance, Navigation &amp; Home Layout</span>'
            + '        </div>'
            + '        <div class="bfx-prefs-feature-desc">Theme preset, card size, top-bar tabs &amp; Home row order</div>'
            + '      </div>'
            + '      <div class="bfx-prefs-row-trail">'
            + '        <span class="bfx-prefs-status-pill is-on" data-bfx-vis-preset-pill="1">' + escapeHtml(activePresetLabel) + '</span>'
            + '        <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-prefs-feature-card" data-bfx-uiscale-row="1">'
            + '      <div class="bfx-prefs-feature-ico">' + icon('tv') + '</div>'
            + '      <div class="bfx-prefs-feature-copy">'
            + '        <div class="bfx-prefs-feature-title-row">'
            + '          <span class="bfx-prefs-feature-title">' + escapeHtml(sfT('ui_size')) + '</span>'
            + '        </div>'
            + '        <div class="bfx-prefs-feature-desc">Switch between Standard and Large interface scaling immediately</div>'
            + '      </div>'
            + '      <div class="bfx-prefs-row-trail bfx-prefs-inline-pills">'
            + '        <button type="button" class="bfx-density-pill' + (curScale !== 'large' ? ' is-active' : '') + '" data-bfx-quick-uiscale="standard">' + escapeHtml(sfT('ui_size_standard')) + '</button>'
            + '        <button type="button" class="bfx-density-pill' + (curScale === 'large' ? ' is-active' : '') + '" data-bfx-quick-uiscale="large">' + escapeHtml(sfT('ui_size_large')) + '</button>'
            + '      </div>'
            + '    </div>'
            + '    <div class="bfx-prefs-feature-card" data-bfx-hub-card="1">'
            + '      <div class="bfx-prefs-feature-ico is-brand">' + icon('home') + '</div>'
            + '      <div class="bfx-prefs-feature-copy">'
            + '        <div class="bfx-prefs-feature-title-row">'
            + '          <span class="bfx-prefs-feature-title">' + brand + ' Home</span>'
            + '        </div>'
            + '        <div class="bfx-prefs-feature-desc">Billboard hero, Top 10 &amp; personalized carousels on this device</div>'
            + '      </div>'
            + '      <button type="button" role="switch" aria-checked="' + (hubOn ? 'true' : 'false') + '" aria-label="Toggle ' + brand + ' Home" class="bfx-prefs-toggle-btn" data-bfx-toggle-cinema-hub="1">'
            + '        <span class="bfx-switch' + (hubOn ? ' on' : '') + '"><i></i></span>'
            + '      </button>'
            + '    </div>'
            + '    <div class="bfx-prefs-feature-card" data-bfx-err-guide-card="1" role="button" tabindex="0">'
            + '      <div class="bfx-prefs-feature-ico">' + icon('shield') + '</div>'
            + '      <div class="bfx-prefs-feature-copy">'
            + '        <div class="bfx-prefs-feature-title-row">'
            + '          <span class="bfx-prefs-feature-title">Diagnostics &amp; Error Code Guide</span>'
            + '        </div>'
            + '        <div class="bfx-prefs-feature-desc">Open official SF-* error documentation in the GitHub Wiki</div>'
            + '      </div>'
            + '      <div class="bfx-prefs-row-trail">'
            + '        <span class="bfx-prefs-status-pill">Wiki &#8599;</span>'
            + '        <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
            + '      </div>'
            + '    </div>'
            + '  </div>'
            + '</div>'
            + buildSettingsActivityGroupHtml();
    }

    function buildSettingsActivityGroupHtml() {
        var showNotif = typeof canOpenNotificationsCenter === 'function' && canOpenNotificationsCenter();
        var showStats = canViewWatchStats();
        var showDownloads = typeof canViewDownloadsQueue === 'function' && canViewDownloadsQueue();
        if (!showNotif && !showStats && !showDownloads) {
            return '';
        }
        var unreadNotif = showNotif && typeof getUnreadNotificationsBadgeCount === 'function'
            ? getUnreadNotificationsBadgeCount()
            : 0;
        var dlCount = showDownloads && typeof loadDownloadQueueEntries === 'function'
            ? loadDownloadQueueEntries().length
            : 0;
        return ''
            + '<div class="bfx-prefs-group" data-bfx-group="activity">'
            + '  <div class="bfx-prefs-group-label">Activity &amp; Library</div>'
            + '  <div class="bfx-prefs-group-card">'
            + (showNotif ? (''
                + '    <div class="bfx-prefs-feature-card" data-bfx-notifications-card="1" role="button" tabindex="0">'
                + '      <div class="bfx-prefs-feature-ico">' + icon('bell') + '</div>'
                + '      <div class="bfx-prefs-feature-copy">'
                + '        <div class="bfx-prefs-feature-title-row">'
                + '          <span class="bfx-prefs-feature-title">Notifications</span>'
                + '        </div>'
                + '        <div class="bfx-prefs-feature-desc">Household recommendations, new arrivals &amp; active Watch Parties</div>'
                + '      </div>'
                + '      <div class="bfx-prefs-row-trail">'
                + (unreadNotif > 0 ? ('<span class="bfx-prefs-status-pill is-on">' + unreadNotif + ' new</span>') : '')
                + '        <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                + '      </div>'
                + '    </div>') : '')
            + (showStats ? (''
                + '    <div class="bfx-prefs-feature-card" data-bfx-watch-stats-card="1" role="button" tabindex="0">'
                + '      <div class="bfx-prefs-feature-ico">' + icon('barChart') + '</div>'
                + '      <div class="bfx-prefs-feature-copy">'
                + '        <div class="bfx-prefs-feature-title-row">'
                + '          <span class="bfx-prefs-feature-title">Watch Stats &amp; Year in Review</span>'
                + '        </div>'
                + '        <div class="bfx-prefs-feature-desc">Watch time, favorite genres, top shows &amp; yearly recap for this profile</div>'
                + '      </div>'
                + '      <div class="bfx-prefs-row-trail">'
                + '        <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                + '      </div>'
                + '    </div>') : '')
            + (showDownloads ? (''
                + '    <div class="bfx-prefs-feature-card" data-bfx-downloads-card="1" role="button" tabindex="0">'
                + '      <div class="bfx-prefs-feature-ico">' + icon('download') + '</div>'
                + '      <div class="bfx-prefs-feature-copy">'
                + '        <div class="bfx-prefs-feature-title-row">'
                + '          <span class="bfx-prefs-feature-title">Offline Downloads</span>'
                + '        </div>'
                + '        <div class="bfx-prefs-feature-desc">Review saved offline queue &amp; mobile downloads for this server</div>'
                + '      </div>'
                + '      <div class="bfx-prefs-row-trail">'
                + (dlCount > 0 ? ('<span class="bfx-prefs-status-pill">' + dlCount + '</span>') : '')
                + '        <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                + '      </div>'
                + '    </div>') : '')
            + '  </div>'
            + '</div>';
    }

    function bindCinemaHubToggleCards(container) {
        if (!container) {
            return;
        }
        var syncAllCards = function (enabled) {
            Array.prototype.forEach.call(document.querySelectorAll('[data-bfx-toggle-cinema-hub="1"]'), function (b) {
                b.setAttribute('aria-checked', enabled ? 'true' : 'false');
                var sw = b.querySelector('.bfx-switch');
                if (sw) {
                    sw.classList.toggle('on', enabled);
                }
            });
        };

        var bindModalCard = function (sel, openFn) {
            Array.prototype.forEach.call(container.querySelectorAll(sel), function (cardEl) {
                if (cardEl.getAttribute('data-bfx-bound') === '1') {
                    return;
                }
                cardEl.setAttribute('data-bfx-bound', '1');
                var run = function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (typeof openFn === 'function') {
                        openFn();
                    }
                };
                cardEl.addEventListener('click', run);
                cardEl.addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        run(ev);
                    }
                });
            });
        };
        bindModalCard('[data-bfx-notifications-card="1"]', function () {
            if (typeof openNotificationsCenterModal === 'function') { openNotificationsCenterModal(); }
        });
        bindModalCard('[data-bfx-watch-stats-card="1"]', openWatchStatsModal);
        bindModalCard('[data-bfx-downloads-card="1"]', function () {
            if (typeof openDownloadsQueueModal === 'function') { openDownloadsQueueModal(); }
        });

        Array.prototype.forEach.call(container.querySelectorAll('[data-bfx-err-guide-card="1"]'), function (errCard) {
            if (errCard.getAttribute('data-bfx-bound') === '1') {
                return;
            }
            errCard.setAttribute('data-bfx-bound', '1');
            var openGuide = function (ev) {
                if (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                }
                if (typeof openErrorCodeReferenceModal === 'function') {
                    var lastCode = (state.lastDiagnosticError && extractStreamFlixErrorCode(state.lastDiagnosticError.code)) || '';
                    openErrorCodeReferenceModal(lastCode);
                }
            };
            errCard.addEventListener('click', openGuide);
            errCard.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    openGuide(ev);
                }
            });
        });

        Array.prototype.forEach.call(container.querySelectorAll('[data-bfx-hub-card="1"]'), function (card) {
            if (card.getAttribute('data-bfx-bound') === '1') {
                return;
            }
            card.setAttribute('data-bfx-bound', '1');
            card.addEventListener('click', function (ev) {
                var next = !Boolean(state.cinemaHubEnabled !== false);
                setCinemaHubEnabled(next, false);
                syncAllCards(next);
                ev.stopPropagation();
            });
            var btn = card.querySelector('[data-bfx-toggle-cinema-hub="1"]');
            if (btn) {
                btn.addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        var next = !Boolean(state.cinemaHubEnabled !== false);
                        setCinemaHubEnabled(next, false);
                        syncAllCards(next);
                    }
                });
            }
        });

        Array.prototype.forEach.call(container.querySelectorAll('[data-bfx-quick-uiscale]'), function (sBtn) {
            if (sBtn.getAttribute('data-bfx-bound') === '1') {
                return;
            }
            sBtn.setAttribute('data-bfx-bound', '1');
            sBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                var targetScale = sBtn.getAttribute('data-bfx-quick-uiscale') === 'large' ? 'large' : 'standard';
                if (typeof setQuickProfileUiScale === 'function') {
                    setQuickProfileUiScale(targetScale);
                }
                Array.prototype.forEach.call(document.querySelectorAll('[data-bfx-quick-uiscale]'), function (b) {
                    b.classList.toggle('is-active', b.getAttribute('data-bfx-quick-uiscale') === targetScale);
                });
                showToast('UI Size set to ' + (targetScale === 'large' ? sfT('ui_size_large') : sfT('ui_size_standard')) + '.', 'success');
            });
        });

        Array.prototype.forEach.call(container.querySelectorAll('[data-bfx-customize-nav="1"]'), function (navCard) {
            if (navCard.getAttribute('data-bfx-bound') === '1') {
                return;
            }
            navCard.setAttribute('data-bfx-bound', '1');
            var openNav = function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                if (typeof openNavCustomizeModal === 'function') {
                    openNavCustomizeModal();
                }
            };
            navCard.addEventListener('click', openNav);
            navCard.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    openNav(ev);
                }
            });
        });
    }

    function findPrefsContentHost(pageEl) {
        if (!pageEl) {
            return null;
        }
        var children = pageEl.children || [];
        for (var i = 0; i < children.length; i++) {
            var ch = children[i];
            if (ch && ch.classList
                && (ch.classList.contains('padded-left') || ch.classList.contains('content-primary'))
                && ch.id !== 'fldImage'
                && ch.tagName !== 'FORM') {
                return ch;
            }
        }
        var padded = pageEl.querySelector('.padded-left:not(#fldImage):not(form), .content-primary:not(#fldImage):not(form)');
        if (padded) {
            return padded;
        }
        var ro = pageEl.querySelector('.readOnlyContent:not(#fldImage):not(form)');
        if (ro) {
            return ro;
        }
        var formEl = pageEl.querySelector('form');
        if (formEl && formEl.parentNode && formEl.parentNode !== document.body && formEl.parentNode.id !== 'fldImage') {
            return formEl.parentNode;
        }
        return pageEl;
    }

    function ensureOrganizedPrefsGroups(heroHost, isAdmin, brandName) {
        if (!heroHost) {
            return null;
        }
        var root = document.getElementById('bfx-prefs-groups');
        if (root && root.parentNode !== heroHost) {
            if (root.parentNode) {
                root.parentNode.removeChild(root);
            }
            root = null;
        }
        if (!root) {
            root = document.createElement('div');
            root.id = 'bfx-prefs-groups';
            root.className = 'bfx-prefs-groups';
            root.innerHTML = ''
                + '<div class="bfx-prefs-group" data-bfx-group="playback" data-bfx-empty-group="1">'
                + '  <div class="bfx-prefs-group-label">Playback &amp; Subtitles</div>'
                + '  <div class="bfx-prefs-group-card" data-bfx-group-list="playback"></div>'
                + '</div>'
                + '<div class="bfx-prefs-group" data-bfx-group="display" data-bfx-empty-group="1">'
                + '  <div class="bfx-prefs-group-label">Display &amp; Libraries</div>'
                + '  <div class="bfx-prefs-group-card" data-bfx-group-list="display"></div>'
                + '</div>'
                + '<div class="bfx-prefs-group" id="bfx-prefs-admin-group" data-bfx-group="admin" data-bfx-empty-group="1"></div>'
                + '<div class="bfx-prefs-group" data-bfx-group="account" data-bfx-empty-group="1">'
                + '  <div class="bfx-prefs-group-label">Account &amp; Session</div>'
                + '  <div class="bfx-prefs-group-card" data-bfx-group-list="account"></div>'
                + '</div>'
                + '<div class="bfx-prefs-group" data-bfx-group="other" data-bfx-empty-group="1">'
                + '  <div class="bfx-prefs-group-label">More Options</div>'
                + '  <div class="bfx-prefs-group-card" data-bfx-group-list="other"></div>'
                + '</div>';
            var heroEl = document.getElementById('bfx-prefs-hero');
            if (heroEl && heroEl.parentNode === heroHost) {
                heroHost.insertBefore(root, heroEl.nextSibling);
            } else {
                heroHost.insertBefore(root, heroHost.firstChild);
            }
        } else {
            var heroRef = document.getElementById('bfx-prefs-hero');
            if (heroRef && heroRef.parentNode === heroHost && heroRef.nextSibling !== root) {
                heroHost.insertBefore(root, heroRef.nextSibling);
            }
        }

        var adminGroupEl = root.querySelector('#bfx-prefs-admin-group');
        if (adminGroupEl) {
            var adminSig = String(Boolean(isAdmin)) + '|' + String(brandName || '');
            if (adminGroupEl.getAttribute('data-sig') !== adminSig) {
                adminGroupEl.setAttribute('data-sig', adminSig);
                if (isAdmin) {
                    adminGroupEl.removeAttribute('data-bfx-empty-group');
                    adminGroupEl.innerHTML = ''
                        + '<div class="bfx-prefs-group-label">Administration</div>'
                        + '<div class="bfx-prefs-group-card">'
                        + '  <a href="#/configurationpage?name=StreamFlix" class="bfx-prefs-row" data-bfx-admin-route="#/configurationpage?name=StreamFlix">'
                        + '    <div class="bfx-prefs-feature-ico">' + icon('sliders') + '</div>'
                        + '    <div class="bfx-prefs-feature-copy">'
                        + '      <div class="bfx-prefs-feature-title">' + escapeHtml(brandName) + ' Administration</div>'
                        + '      <div class="bfx-prefs-feature-desc">Authentication, Household Profiles, Guest Passes &amp; Seerr</div>'
                        + '    </div>'
                        + '    <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                        + '  </a>'
                        + '  <a href="#/configurationpage?name=StreamFlix&tab=devices" class="bfx-prefs-row" data-bfx-admin-route="#/configurationpage?name=StreamFlix&tab=devices">'
                        + '    <div class="bfx-prefs-feature-ico">' + icon('smartphone') + '</div>'
                        + '    <div class="bfx-prefs-feature-copy">'
                        + '      <div class="bfx-prefs-feature-title">Active Devices</div>'
                        + '      <div class="bfx-prefs-feature-desc">Inspect signed-in TVs, phones &amp; browsers or revoke sessions</div>'
                        + '    </div>'
                        + '    <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                        + '  </a>'
                        + '  <a href="#/dashboard" class="bfx-prefs-row" data-bfx-admin-route="#/dashboard">'
                        + '    <div class="bfx-prefs-feature-ico">' + icon('grid') + '</div>'
                        + '    <div class="bfx-prefs-feature-copy">'
                        + '      <div class="bfx-prefs-feature-title">Server Dashboard</div>'
                        + '      <div class="bfx-prefs-feature-desc">Libraries, transcoding, users &amp; Jellyfin plugins</div>'
                        + '    </div>'
                        + '    <span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>'
                        + '  </a>'
                        + '</div>';
                    Array.prototype.forEach.call(adminGroupEl.querySelectorAll('[data-bfx-admin-route]'), function (admBtn) {
                        admBtn.addEventListener('click', function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            openStreamFlixAdminRoute(admBtn.getAttribute('data-bfx-admin-route') || '#/configurationpage?name=StreamFlix');
                        });
                    });
                } else {
                    adminGroupEl.setAttribute('data-bfx-empty-group', '1');
                    adminGroupEl.innerHTML = '';
                }
            }
        }
        return root;
    }

    function enhanceNativePrefsMenuRows(menuPage, heroHost, isAdmin, brandName) {
        if (!menuPage) {
            return;
        }
        menuPage.classList.add('bfx-prefs-menu-enhanced');
        var hasNativeClientApi = Boolean(
            (window.NativeShell && typeof window.NativeShell.openClientSettings === 'function')
            || (window.NativeInterface && typeof window.NativeInterface.openClientSettings === 'function')
        );
        var isPhoneUi = Boolean(document.body && document.body.classList.contains('bfx-phone-mode'));

        var groupsRoot = ensureOrganizedPrefsGroups(heroHost, isAdmin, brandName);
        var buckets = {
            playback: [],
            display: [],
            account: [],
            other: []
        };

        var PREFS_ROW_SELECTOR = 'a.emby-button, a.listItem, button.listItem-border, button.listItem, .listItem-border';
        var rows = menuPage.querySelectorAll(PREFS_ROW_SELECTOR);
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!row || row.getAttribute('data-bfx-synth-row') || (row.closest && (row.closest('#bfx-prefs-hero') || row.closest('#bfx-prefs-admin-group')))) {
                continue;
            }
            if (row.parentElement && row.parentElement.closest && row.parentElement.closest(PREFS_ROW_SELECTOR)) {
                continue;
            }
            var rowIdLow = (row.id || '').toLowerCase();
            var cls = (row.className || '').toLowerCase();
            var href = (row.getAttribute('href') || '').toLowerCase();
            var existingKind = row.getAttribute('data-bfx-row-kind') || '';
            var labelEl = row.querySelector('.listItemBodyText') || row.querySelector('.listItemBody');
            var rawLabel = ((labelEl && labelEl.textContent) || '').trim().toLowerCase();

            var rowKind = existingKind;
            var rowSub = '';
            var rowIcon = 'gear';
            var rowTitleOverride = '';
            var rowGroup = 'other';
            var rowRank = 90;

            if (rowKind === 'profile' || (!rowKind && (cls.indexOf('lnkuserprofile') !== -1 || href.indexOf('userprofile') !== -1 || rawLabel === 'profile'))) {
                rowKind = 'profile';
                rowIcon = 'user';
                rowTitleOverride = 'Account & Password';
                rowSub = 'Jellyfin password & server account image';
                rowGroup = 'account';
                rowRank = 10;
            } else if (rowKind === 'clientsettings' || (!rowKind && (cls.indexOf('clientsettings') !== -1 || cls.indexOf('lnkclientsettings') !== -1 || rawLabel === 'client settings'))) {
                rowKind = 'clientsettings';
                rowIcon = 'smartphone';
                rowSub = 'App video player, downloads & device options';
                rowGroup = 'display';
                rowRank = 40;
                if (hasNativeClientApi) {
                    row.classList.remove('hide');
                }
            } else if (rowKind === 'downloads' || (!rowKind && (cls.indexOf('downloadsettings') !== -1 || cls.indexOf('downloadmanager') !== -1 || cls.indexOf('lnkdownloadpreferences') !== -1 || rawLabel === 'downloads' || rawLabel === 'download settings' || rawLabel === 'download manager'))) {
                rowKind = 'downloads';
                rowIcon = 'download';
                rowSub = 'Offline media storage & sync preferences';
                rowGroup = 'display';
                rowRank = 50;
            } else if (rowKind === 'display' || (!rowKind && (cls.indexOf('lnkdisplaypreferences') !== -1 || href.indexOf('mypreferencesdisplay') !== -1 || rawLabel === 'display'))) {
                rowKind = 'display';
                rowIcon = 'tv';
                rowSub = 'App language, date format & browsing options';
                rowGroup = 'display';
                rowRank = 10;
            } else if (rowKind === 'home' || (!rowKind && (cls.indexOf('lnkhomepreferences') !== -1 || href.indexOf('mypreferenceshome') !== -1 || rawLabel === 'home'))) {
                rowKind = 'home';
                rowIcon = 'grid';
                rowTitleOverride = 'Libraries & Home Sections';
                rowSub = 'Configured library order & classic Jellyfin sections';
                rowGroup = 'display';
                rowRank = 20;
            } else if (rowKind === 'playback' || (!rowKind && (cls.indexOf('lnklanguagepreferences') !== -1 || cls.indexOf('lnkplaybackpreferences') !== -1 || href.indexOf('mypreferencesplayback') !== -1 || rawLabel === 'playback'))) {
                rowKind = 'playback';
                rowIcon = 'play';
                rowSub = 'Streaming quality, preferred audio language & autoplay';
                rowGroup = 'playback';
                rowRank = 10;
            } else if (rowKind === 'subtitles' || (!rowKind && (cls.indexOf('lnksubtitlepreferences') !== -1 || href.indexOf('mypreferencessubtitles') !== -1 || rawLabel === 'subtitles'))) {
                rowKind = 'subtitles';
                rowIcon = 'subtitles';
                rowSub = 'Subtitle language, burn-in & caption appearance';
                rowGroup = 'playback';
                rowRank = 20;
            } else if (rowKind === 'controls' || (!rowKind && (cls.indexOf('lnkcontrolspreferences') !== -1 || href.indexOf('mypreferencescontrols') !== -1 || rawLabel === 'controls'))) {
                rowKind = 'controls';
                rowIcon = 'sliders';
                rowSub = 'Keyboard shortcuts & controller navigation';
                rowGroup = 'display';
                rowRank = 30;
                row.classList.toggle('bfx-prefs-hidden-row', isPhoneUi);
            } else if (rowKind === 'quickconnect' || (!rowKind && (cls.indexOf('lnkquickconnectpreferences') !== -1 || cls.indexOf('quickconnect') !== -1 || href.indexOf('mypreferencesquickconnect') !== -1 || rawLabel === 'quick connect'))) {
                rowKind = 'quickconnect';
                row.classList.add('hide', 'bfx-prefs-hidden-row');
            } else if (rowKind === 'dashboard' || (!rowKind && (cls.indexOf('lnkdashboard') !== -1 || href.indexOf('dashboard') !== -1 || rawLabel === 'dashboard'))) {
                rowKind = 'dashboard';
                row.classList.add('bfx-prefs-hidden-row');
            } else if (rowKind === 'logout' || (!rowKind && (cls.indexOf('btnlogout') !== -1 || rawLabel === 'sign out' || rawLabel === 'log out'))) {
                rowKind = 'logout';
                rowIcon = 'logout';
                rowTitleOverride = isGuestPassSession() ? 'Exit Guest Pass' : 'Sign out';
                rowSub = (isGuestPassSession() ? 'Exit Guest Pass on ' : 'Sign out of ') + brandName + ' on this device';
                rowGroup = 'account';
                rowRank = 30;
            } else if (rowKind === 'server' || (!rowKind && (cls.indexOf('btnselectserver') !== -1 || cls.indexOf('selectserver') !== -1 || rawLabel === 'select server' || rawLabel === 'switch server'))) {
                rowKind = 'server';
                rowIcon = 'server';
                rowTitleOverride = sfT('switch_server');
                rowSub = 'Switch Jellyfin servers or return to server selection';
                rowGroup = 'account';
                rowRank = 20;
                if (canSwitchJellyfinServer()) {
                    row.classList.remove('hide');
                }
            } else if (rowKind === 'exitapp' || (!rowKind && (cls.indexOf('exitapp') !== -1 || rawLabel === 'exit' || rawLabel === 'exit app'))) {
                rowKind = 'exitapp';
                rowIcon = 'close';
                rowSub = 'Close the desktop app';
                rowGroup = 'account';
                rowRank = 40;
            } else if (rowKind === 'twofactor' || (!rowKind && (rowIdLow === '__twofactor_settings_tile' || rowIdLow.indexOf('twofactor') !== -1 || cls.indexOf('twofactor') !== -1 || href.indexOf('twofactor') !== -1 || rawLabel.indexOf('two-factor') !== -1 || rawLabel.indexOf('2fa') !== -1))) {
                rowKind = 'twofactor';
                rowIcon = 'shield';
                rowGroup = 'other';
                rowRank = 20;
            } else if (rowKind === 'metadata' || (!rowKind && (cls.indexOf('metadatamanager') !== -1 || href.indexOf('edititemmetadata') !== -1 || rawLabel.indexOf('metadata') !== -1))) {
                rowKind = 'metadata';
                rowIcon = 'film';
                rowGroup = 'other';
                rowRank = 30;
                row.classList.toggle('bfx-prefs-hidden-row', !isAdmin);
            }

            if (rowKind && row.getAttribute('data-bfx-row-kind') !== rowKind) {
                row.setAttribute('data-bfx-row-kind', rowKind);
            }
            if (rowKind === 'quickconnect' || rowKind === 'dashboard') {
                continue;
            }

            if (rowKind === 'server' && row.getAttribute('data-bfx-server-bound') !== '1') {
                row.setAttribute('data-bfx-server-bound', '1');
                row.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    openJellyfinServerSelector();
                }, true);
            }

            if (rowKind === 'logout' && row.getAttribute('data-bfx-logout-bound') !== '1') {
                row.setAttribute('data-bfx-logout-bound', '1');
                row.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    var guest = isGuestPassSession();
                    confirmDialog({
                        title: guest ? 'Exit Guest Pass?' : ('Sign out of ' + getBrandName() + '?'),
                        message: guest ? 'You\'ll exit this Guest Pass on this device.' : 'You\'ll need to sign in again on this device.',
                        confirmText: guest ? 'Exit Guest Pass' : 'Sign Out'
                    }).then(function (ok) {
                        if (ok) {
                            signOutHousehold();
                        }
                    });
                }, true);
            }

            if (row.getAttribute('data-bfx-row-enhanced') !== '1') {
                var bodyEl = row.querySelector('.listItemBody');
                if (bodyEl) {
                    row.setAttribute('data-bfx-row-enhanced', '1');
                    var titleNode = row.querySelector('.listItemBodyText');
                    if (!titleNode) {
                        var firstTitleEl = bodyEl.firstElementChild;
                        if (firstTitleEl && !firstTitleEl.classList.contains('bfx-prefs-row-sub')) {
                            firstTitleEl.classList.add('listItemBodyText');
                            titleNode = firstTitleEl;
                        } else {
                            var directTitle = (bodyEl.textContent || '').trim();
                            if (directTitle) {
                                bodyEl.textContent = '';
                                titleNode = document.createElement('div');
                                titleNode.className = 'listItemBodyText';
                                titleNode.textContent = directTitle;
                                bodyEl.appendChild(titleNode);
                            }
                        }
                    }
                    if (titleNode && rowTitleOverride) {
                        titleNode.textContent = rowTitleOverride;
                    }
                    if (rowSub && !bodyEl.querySelector('.bfx-prefs-row-sub')) {
                        var subDiv = document.createElement('div');
                        subDiv.className = 'bfx-prefs-row-sub';
                        subDiv.textContent = rowSub;
                        bodyEl.appendChild(subDiv);
                    }
                    var iconEl = row.querySelector('.listItemIcon');
                    if (iconEl) {
                        iconEl.classList.add('bfx-svg-ico');
                        iconEl.innerHTML = icon(rowIcon);
                    }
                    var extraIcons = row.querySelectorAll('span.material-icons:not(.listItemIcon), i.md-icon:not(.listItemIcon), .listItemImage-chevron');
                    for (var ei = 0; ei < extraIcons.length; ei++) {
                        extraIcons[ei].style.display = 'none';
                        extraIcons[ei].setAttribute('aria-hidden', 'true');
                    }
                    if (rowKind !== 'logout' && rowKind !== 'exitapp' && !row.querySelector('.bfx-prefs-row-chev')) {
                        var chev = document.createElement('span');
                        chev.className = 'bfx-prefs-row-chev';
                        chev.setAttribute('aria-hidden', 'true');
                        chev.innerHTML = icon('chevronRight');
                        var innerItem = row.querySelector('.listItem') || row;
                        innerItem.appendChild(chev);
                    }
                }
            } else if (rowKind === 'logout' || rowKind === 'server') {
                var dynTitleNode = row.querySelector('.listItemBodyText');
                if (dynTitleNode && rowTitleOverride && dynTitleNode.textContent !== rowTitleOverride) {
                    dynTitleNode.textContent = rowTitleOverride;
                }
            }

            if (buckets[rowGroup]) {
                buckets[rowGroup].push({ row: row, rank: rowRank, idx: i });
            } else {
                buckets.other.push({ row: row, rank: rowRank, idx: i });
            }
        }

        if (groupsRoot) {
            var isKidsActiveNow = typeof isKidsProfileActive === 'function' && isKidsProfileActive();
            var hasVisibleRowKind = function (list, kindName) {
                for (var idxCheck = 0; idxCheck < list.length; idxCheck++) {
                    var candidate = list[idxCheck] && list[idxCheck].row;
                    if (candidate
                        && candidate.getAttribute('data-bfx-row-kind') === kindName
                        && !candidate.classList.contains('hide')
                        && !candidate.classList.contains('bfx-prefs-hidden-row')) {
                        return true;
                    }
                }
                return false;
            };

            var ensureSynthPrefsRow = function (synthKey, shouldShow, cfg) {
                var existingSynth = groupsRoot.querySelector('[data-bfx-synth-row="' + synthKey + '"]');
                if (!shouldShow) {
                    if (existingSynth && existingSynth.parentNode) {
                        existingSynth.parentNode.removeChild(existingSynth);
                    }
                    return;
                }
                if (!existingSynth) {
                    existingSynth = document.createElement('button');
                    existingSynth.type = 'button';
                    existingSynth.className = 'bfx-prefs-row';
                    existingSynth.setAttribute('data-bfx-synth-row', synthKey);
                    existingSynth.setAttribute('data-bfx-row-kind', cfg.kind);
                    existingSynth.innerHTML = ''
                        + '<div class="bfx-prefs-feature-ico">' + icon(cfg.iconName) + '</div>'
                        + '<div class="bfx-prefs-feature-copy">'
                        + '  <div class="bfx-prefs-feature-title">' + escapeHtml(cfg.title) + '</div>'
                        + '  <div class="bfx-prefs-feature-desc">' + escapeHtml(cfg.desc) + '</div>'
                        + '</div>'
                        + '<span class="bfx-prefs-row-chev" aria-hidden="true">' + icon('chevronRight') + '</span>';
                    existingSynth.addEventListener('click', function (ev) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        cfg.onClick();
                    });
                } else {
                    var tEl = existingSynth.querySelector('.bfx-prefs-feature-title');
                    var dEl = existingSynth.querySelector('.bfx-prefs-feature-desc');
                    if (tEl && tEl.textContent !== cfg.title) {
                        tEl.textContent = cfg.title;
                    }
                    if (dEl && dEl.textContent !== cfg.desc) {
                        dEl.textContent = cfg.desc;
                    }
                }
                buckets[cfg.group].push({ row: existingSynth, rank: cfg.rank, idx: 1000 + cfg.rank });
            };

            var canSwitchSrv = !isKidsActiveNow && canSwitchJellyfinServer();
            var hasJmpSwitcher = !isKidsActiveNow && hasJmpSavedServerSwitcher();
            var savedJmpHost = hasJmpSwitcher ? getJmpSavedServerUrl() : '';
            var passkeysOnServer = Boolean(state.config && state.config.enablePasskeys);
            var canManagePasskeys = Boolean(!isKidsActiveNow && !isGuestPassSession() && state.activeProfile && state.activeProfile.id && passkeysOnServer);
            var activePkCount = (state.activeProfile && typeof state.activeProfile.passkeyCount === 'number') ? state.activeProfile.passkeyCount : 0;
            var passkeySecureOnClient = (typeof isWebAuthnSecureContext === 'function' && isWebAuthnSecureContext())
                || (typeof canUsePasskeyExternalBrowserRelay === 'function' && canUsePasskeyExternalBrowserRelay());
            var passkeyRowDesc = !passkeySecureOnClient
                ? 'Requires HTTPS or localhost to add passkeys on this device'
                : (activePkCount > 0
                    ? (activePkCount + (activePkCount === 1 ? ' saved passkey' : ' saved passkeys') + ' · Face ID, Touch ID, Windows Hello & security keys')
                    : 'Sign in with Face ID, Touch ID, Windows Hello, or a hardware key');

            ensureSynthPrefsRow('passkeys', canManagePasskeys, {
                kind: 'passkeys',
                iconName: 'passkey',
                title: 'Passkeys',
                desc: passkeyRowDesc,
                group: 'account',
                rank: 15,
                onClick: function () {
                    openPasskeysSettingsModal();
                }
            });

            ensureSynthPrefsRow('smart-lang-subs', !isKidsActiveNow, {
                kind: 'smart-lang-subs',
                iconName: 'subtitles',
                title: 'Smart Audio, Subtitles & Style',
                desc: 'Per-profile & per-library language defaults and caption styling',
                group: 'playback',
                rank: 5,
                onClick: function () {
                    openSmartLanguageAndSubtitleModal();
                }
            });

            ensureSynthPrefsRow('clientsettings', !isKidsActiveNow && hasNativeClientApi && !hasVisibleRowKind(buckets.display, 'clientsettings'), {
                kind: 'clientsettings',
                iconName: 'smartphone',
                title: sfT('client_settings'),
                desc: 'App video player, downloads & device options',
                group: 'display',
                rank: 40,
                onClick: function () {
                    if (typeof openClientSettingsAction === 'function') {
                        openClientSettingsAction();
                    }
                }
            });

            ensureSynthPrefsRow('server', canSwitchSrv && !hasVisibleRowKind(buckets.account, 'server'), {
                kind: 'server',
                iconName: 'server',
                title: sfT('switch_server'),
                desc: 'Switch Jellyfin servers or return to server selection',
                group: 'account',
                rank: 20,
                onClick: function () {
                    openJellyfinServerSelector();
                }
            });

            ensureSynthPrefsRow('jmp-server', hasJmpSwitcher, {
                kind: 'jmp-server',
                iconName: 'laptop',
                title: 'Change Desktop Server Address',
                desc: savedJmpHost ? ('Connected to ' + savedJmpHost + ' · Return to server address screen') : 'Return to Jellyfin Media Player server address screen',
                group: 'account',
                rank: 22,
                onClick: function () {
                    resetJmpSavedServer(false);
                }
            });

            ['playback', 'display', 'account', 'other'].forEach(function (gKey) {
                var groupWrap = groupsRoot.querySelector('[data-bfx-group="' + gKey + '"]');
                var listHost = groupsRoot.querySelector('[data-bfx-group-list="' + gKey + '"]');
                if (!groupWrap || !listHost) {
                    return;
                }
                var entries = buckets[gKey] || [];
                entries.sort(function (a, b) {
                    return (a.rank - b.rank) || (a.idx - b.idx);
                });
                var hasVisible = false;
                for (var e = 0; e < entries.length; e++) {
                    var rEl = entries[e].row;
                    if (rEl.parentNode !== listHost || listHost.children[e] !== rEl) {
                        listHost.appendChild(rEl);
                    }
                    if (!rEl.classList.contains('hide') && !rEl.classList.contains('bfx-prefs-hidden-row')) {
                        hasVisible = true;
                    }
                }
                if (hasVisible) {
                    groupWrap.removeAttribute('data-bfx-empty-group');
                } else {
                    groupWrap.setAttribute('data-bfx-empty-group', '1');
                }
            });
        }

        // Collapse original emptied native .verticalSection wrappers
        var sections = menuPage.querySelectorAll('.verticalSection');
        for (var s = 0; s < sections.length; s++) {
            var sec = sections[s];
            if (!sec || (sec.closest && (sec.closest('#bfx-prefs-hero') || sec.closest('#bfx-prefs-groups')))) {
                continue;
            }
            var secRows = sec.querySelectorAll(PREFS_ROW_SELECTOR);
            var anyVisible = false;
            for (var r = 0; r < secRows.length; r++) {
                if (!secRows[r].classList.contains('hide')
                    && !secRows[r].classList.contains('bfx-prefs-hidden-row')
                    && secRows[r].getAttribute('data-bfx-row-kind') !== 'quickconnect') {
                    anyVisible = true;
                    break;
                }
            }
            if (anyVisible) {
                sec.removeAttribute('data-bfx-empty-section');
            } else {
                sec.setAttribute('data-bfx-empty-section', '1');
            }
        }
    }

    function clearUserPreferencesEnhancements() {
        if (document.body) {
            document.body.classList.remove('bfx-settings-route', 'bfx-settings-subpage', 'bfx-settings-offset-header');
        }
    }

    function clearServerSelectionEnhancements() {
        var bar = document.getElementById('bfx-server-select-bar');
        if (bar && bar.parentNode) {
            bar.parentNode.removeChild(bar);
        }
        if (document.body) {
            document.body.classList.remove('bfx-settings-offset-header');
        }
    }

    // Signed out, a multi-server router bounces unauthenticated #/home straight back to #/selectserver: use the server login page.
    function leaveServerSelectionPage() {
        if (hasHouseholdAccess()) {
            window.location.hash = '#/home';
        } else {
            var sid = getApiClientNativeServerId(window.ApiClient);
            window.location.hash = '#/login.html' + (sid ? ('?serverid=' + encodeURIComponent(sid)) : '');
        }
        scheduleLifecycleTick(0);
    }

    function enhanceServerSelectionPage() {
        try {
            var targetPage = document.querySelector('#selectServerPage:not(.hide)');
            if (!targetPage) {
                var addForm = document.querySelector('.page:not(.hide) .addServerForm');
                targetPage = addForm && addForm.closest ? addForm.closest('.page') : null;
            }
            if (!targetPage) {
                return;
            }
            if (document.body) {
                document.body.classList.toggle('bfx-settings-offset-header', Boolean(document.querySelector('header.MuiAppBar-root') && targetPage.closest('main')));
            }
            var host = targetPage.querySelector('.margin-auto-y, .padded-left') || targetPage;
            var brandName = getBrandName();
            var hasJmpSwitcher = hasJmpSavedServerSwitcher();
            var isSignedIn = hasHouseholdAccess();
            var sig = [brandName, hasJmpSwitcher, isSignedIn].join('|');

            var bar = document.getElementById('bfx-server-select-bar');
            if (bar && bar.parentNode !== host) {
                if (bar.parentNode) {
                    bar.parentNode.removeChild(bar);
                }
                bar = null;
            }
            if (!bar || bar.getAttribute('data-sig') !== sig) {
                if (!bar) {
                    bar = document.createElement('div');
                    bar.id = 'bfx-server-select-bar';
                    bar.className = 'bfx-server-select-bar';
                    host.insertBefore(bar, host.firstChild);
                }
                bar.setAttribute('data-sig', sig);
                var backLabel = isSignedIn ? ('Back to ' + brandName) : ('Back to ' + brandName + ' Sign-In');
                bar.innerHTML = ''
                    + '<button type="button" class="bfx-prefs-back-btn" id="bfx-server-select-back">' + icon('chevronLeft') + '<span>' + escapeHtml(backLabel) + '</span></button>'
                    + (hasJmpSwitcher
                        ? '<button type="button" class="bfx-prefs-pill-btn is-primary" id="bfx-server-select-jmp-reset">' + icon('laptop') + '<span>Change Desktop Server Address</span></button>'
                        : '');

                bar.querySelector('#bfx-server-select-back').addEventListener('click', leaveServerSelectionPage);
                var resetBtn = bar.querySelector('#bfx-server-select-jmp-reset');
                if (resetBtn) {
                    resetBtn.addEventListener('click', function () {
                        resetJmpSavedServer(false);
                    });
                }
            }
        } catch (e) {}
    }

    function enhanceUserPreferencesPages() {
        try {
            var kind = (!isVideoPlayerActive() && !isGateOpen() && !isAdminConfigRoute())
                ? getUserPreferencesRouteKind()
                : '';

            if (!kind || !state.activeProfile) {
                clearUserPreferencesEnhancements();
                return;
            }

            if (document.body) {
                document.body.classList.add('bfx-settings-route');
                document.body.classList.toggle('bfx-settings-subpage', kind !== 'menu');
            }

            var active = state.activeProfile;
            var sp = findProfileById(active.id) || active;
            var isGuest = isGuestPassSession();
            var isAdmin = !isGuest && isActiveProfileAdmin();
            var brandName = getBrandName();
            var uid = getActiveUserId() || active.jellyfinUserId || '';
            var uidSuffix = uid ? ('?userId=' + encodeURIComponent(uid)) : '';

            if (kind === 'menu') {
                var staleSub = document.getElementById('bfx-prefs-subbar');
                if (staleSub && staleSub.parentNode) {
                    staleSub.parentNode.removeChild(staleSub);
                }

                var menuPage = findActiveUserPreferencesPageEl('menu');
                if (!menuPage) {
                    return;
                }
                if (document.body) {
                    var hasMuiOffset = Boolean(document.querySelector('header.MuiAppBar-root') && menuPage.closest && menuPage.closest('main'));
                    document.body.classList.toggle('bfx-settings-offset-header', hasMuiOffset);
                }
                var heroHost = findPrefsContentHost(menuPage);

                var googleEmail = state.googleUser && state.googleUser.email;
                var sessionUsername = state.googleUser && state.googleUser.username;
                var isOidcSession = Boolean(state.googleUser && state.googleUser.authKind === 'oidc');
                var guestRel = isGuest
                    ? formatRelativeExpiry((state.config && state.config.guestPassExpiresAt) || (state.googleUser && state.googleUser.expiresAt))
                    : '';
                var accountSubLabel = isGuest
                    ? ('Temporary Guest Pass' + (guestRel ? ' · ' + guestRel : ''))
                    : (isOidcSession
                        ? ((state.googleUser.providerName || getOidcProviderLabel()) + ' · ' + (googleEmail || sessionUsername || active.jellyfinUsername || active.name))
                        : (googleEmail
                            || (sessionUsername ? ((state.googleUser.authKind === 'jellyfin_admin' ? 'Administrator · ' : 'Signed in as ') + sessionUsername) : '')
                            || (state.config && state.config.bypassLoginGateOnLan && state.config.isLocalLan ? ('Home Network · ' + (active.jellyfinUsername || active.name)) : '')
                            || ('Linked Jellyfin user: ' + (active.jellyfinUsername || active.name))));

                var effVis = typeof getEffectiveVisualPrefs === 'function' ? getEffectiveVisualPrefs() : { preset: 'netflix', density: 'standard' };
                var sigShowNotif = typeof canOpenNotificationsCenter === 'function' && canOpenNotificationsCenter();
                var sigUnreadNotif = sigShowNotif && typeof getUnreadNotificationsBadgeCount === 'function' ? getUnreadNotificationsBadgeCount() : 0;
                var sigShowStats = canViewWatchStats();
                var sigShowDl = typeof canViewDownloadsQueue === 'function' && canViewDownloadsQueue();
                var sigDlCount = sigShowDl && typeof loadDownloadQueueEntries === 'function' ? loadDownloadQueueEntries().length : 0;
                var sig = [
                    'menu',
                    active.id,
                    active.name,
                    active.icon,
                    active.color,
                    Boolean(active.isKids),
                    Boolean(sp && sp.hasPin),
                    Boolean(isAdmin),
                    Boolean(isGuest),
                    Boolean(state.cinemaHubEnabled !== false),
                    effVis.preset || 'netflix',
                    effVis.density || 'standard',
                    brandName,
                    accountSubLabel,
                    sigShowNotif ? '1' : '0',
                    String(sigUnreadNotif),
                    sigShowStats ? '1' : '0',
                    sigShowDl ? '1' : '0',
                    String(sigDlCount)
                ].join('|');

                var existingHero = document.getElementById('bfx-prefs-hero');
                if (existingHero && existingHero.parentNode !== heroHost) {
                    if (existingHero.parentNode) {
                        existingHero.parentNode.removeChild(existingHero);
                    }
                    existingHero = null;
                }

                if (!existingHero || existingHero.getAttribute('data-sig') !== sig) {
                    if (!existingHero) {
                        existingHero = document.createElement('div');
                        existingHero.id = 'bfx-prefs-hero';
                        existingHero.className = 'bfx-prefs-hero';
                        heroHost.insertBefore(existingHero, heroHost.firstChild);
                    }
                    existingHero.setAttribute('data-sig', sig);

                    var badgesHtml = ''
                        + (isGuest
                            ? '<span class="bfx-prefs-badge is-guest">Guest Pass</span>'
                            : (isAdmin ? '<span class="bfx-prefs-badge is-admin">Admin</span>' : ''))
                        + (active.isKids ? '<span class="bfx-prefs-badge is-kids">Kids</span>' : '')
                        + (sp && sp.hasPin ? '<span class="bfx-prefs-badge is-pin">' + icon('lock') + 'PIN</span>' : '');

                    existingHero.innerHTML = ''
                        + '<div class="bfx-prefs-topbar">'
                        + '  <a href="#/home" class="bfx-prefs-back-btn" data-bfx-prefs-home="1">' + icon('chevronLeft') + '<span>Back to ' + escapeHtml(brandName) + '</span></a>'
                        + '  <span class="bfx-prefs-kicker">Settings</span>'
                        + '</div>'
                        + '<div class="bfx-prefs-profile-card">'
                        + '  <div class="bfx-prefs-avatar" style="background:' + escapeHtml(active.color || '#E50914') + ';">' + getProfileAvatarInnerHtml(active) + '</div>'
                        + '  <div class="bfx-prefs-profile-meta">'
                        + '    <div class="bfx-prefs-profile-title-row">'
                        + '      <h1 class="bfx-prefs-profile-name">' + escapeHtml(active.name || 'Profile') + '</h1>'
                        + badgesHtml
                        + '    </div>'
                        + '    <div class="bfx-prefs-profile-sub">' + escapeHtml(accountSubLabel) + '</div>'
                        + '  </div>'
                        + (isGuest
                            ? ''
                            : ('  <div class="bfx-prefs-profile-actions">'
                                + '    <button type="button" class="bfx-prefs-pill-btn is-primary" data-bfx-prefs-edit-profile="1">' + icon('edit') + '<span>Edit Profile</span></button>'
                                + '    <button type="button" class="bfx-prefs-pill-btn" data-bfx-prefs-switch-profile="1">' + icon('users') + '<span>Switch Profile</span></button>'
                                + '  </div>'))
                        + '</div>'
                        + buildCinemaHubToggleCardHtml();

                    var homeBtn = existingHero.querySelector('[data-bfx-prefs-home="1"]');
                    if (homeBtn) {
                        homeBtn.addEventListener('click', navigateBackToStreamFlixHome);
                    }
                    var editProfBtn = existingHero.querySelector('[data-bfx-prefs-edit-profile="1"]');
                    if (editProfBtn) {
                        editProfBtn.addEventListener('click', function () {
                            openProfileEditorModal(findProfileById(active.id) || active);
                        });
                    }
                    var switchProfBtn = existingHero.querySelector('[data-bfx-prefs-switch-profile="1"]');
                    if (switchProfBtn) {
                        switchProfBtn.addEventListener('click', function () {
                            window.__STREAMFLIX_OPEN_PROFILE_PICKER__(false);
                        });
                    }
                    bindCinemaHubToggleCards(existingHero);
                }

                enhanceNativePrefsMenuRows(menuPage, heroHost, isAdmin, brandName);
                return;
            }

            // Subpage view (profile, display, home, playback, subtitles, controls)
            var staleHero = document.getElementById('bfx-prefs-hero');
            if (staleHero && staleHero.parentNode) {
                staleHero.parentNode.removeChild(staleHero);
            }

            var subPage = findActiveUserPreferencesPageEl(kind);
            if (!subPage) {
                return;
            }
            if (document.body) {
                var hasSubMuiOffset = Boolean(document.querySelector('header.MuiAppBar-root') && subPage.closest && subPage.closest('main'));
                document.body.classList.toggle('bfx-settings-offset-header', hasSubMuiOffset);
            }
            subPage.classList.add('bfx-prefs-subpage-enhanced');

            var subHost = findPrefsContentHost(subPage);

            var meta = USER_PREFS_SUBPAGES[kind] || {
                icon: 'sliders',
                title: 'Settings',
                subtitle: 'Account & playback preferences'
            };

            var showControlsTab = kind === 'controls' || !canUsePhoneNativeShare();
            var subSig = [
                kind,
                active.id,
                active.name,
                active.icon,
                active.color,
                Boolean(isGuest),
                Boolean(state.cinemaHubEnabled !== false),
                Boolean(showControlsTab),
                brandName,
                uid
            ].join('|');

            var existingSub = document.getElementById('bfx-prefs-subbar');
            if (existingSub && existingSub.parentNode !== subHost) {
                if (existingSub.parentNode) {
                    existingSub.parentNode.removeChild(existingSub);
                }
                existingSub = null;
            }

            if (!existingSub || existingSub.getAttribute('data-sig') !== subSig) {
                if (!existingSub) {
                    existingSub = document.createElement('div');
                    existingSub.id = 'bfx-prefs-subbar';
                    existingSub.className = 'bfx-prefs-subbar';
                    subHost.insertBefore(existingSub, subHost.firstChild);
                }
                existingSub.setAttribute('data-sig', subSig);

                var tabItems = [
                    { key: 'menu', label: 'Overview', href: '#/mypreferencesmenu' },
                    { key: 'playback', label: 'Playback', href: '#/mypreferencesplayback.html' + uidSuffix },
                    { key: 'subtitles', label: 'Subtitles', href: '#/mypreferencessubtitles.html' + uidSuffix },
                    { key: 'display', label: 'Display', href: '#/mypreferencesdisplay.html' + uidSuffix },
                    { key: 'home', label: 'Libraries & Home', href: '#/mypreferenceshome.html' + uidSuffix }
                ];
                if (showControlsTab) {
                    tabItems.push({ key: 'controls', label: 'Controls', href: '#/mypreferencescontrols.html' + uidSuffix });
                }
                tabItems.push({ key: 'profile', label: 'Account', href: '#/userprofile.html' + uidSuffix });

                var tabsHtml = tabItems.map(function (t) {
                    var isAct = t.key === kind;
                    return '<a href="' + escapeHtml(t.href) + '" class="bfx-prefs-tab' + (isAct ? ' is-active' : '') + '"' + (isAct ? ' aria-current="page"' : '') + '>' + escapeHtml(t.label) + '</a>';
                }).join('');

                var contextualCardHtml = '';
                if (kind === 'home') {
                    contextualCardHtml = buildCinemaHubToggleCardHtml();
                } else if (kind === 'profile' && !isGuest) {
                    contextualCardHtml = ''
                        + '<div class="bfx-prefs-context-card">'
                        + '  <div class="bfx-prefs-context-av" style="background:' + escapeHtml(active.color || '#E50914') + ';">' + getProfileAvatarInnerHtml(active) + '</div>'
                        + '  <div class="bfx-prefs-feature-copy">'
                        + '    <div class="bfx-prefs-feature-title">' + escapeHtml(brandName) + ' Profile: ' + escapeHtml(active.name || 'Profile') + '</div>'
                        + '    <div class="bfx-prefs-feature-desc">Customize your ' + escapeHtml(brandName) + ' emoji avatar, accent color, Kids mode, maturity rating, PIN, or SSO lock.</div>'
                        + '  </div>'
                        + '  <button type="button" class="bfx-prefs-pill-btn is-primary" data-bfx-sub-edit-profile="1">' + icon('edit') + '<span>Edit ' + escapeHtml(brandName) + ' Profile</span></button>'
                        + '</div>';
                }

                existingSub.innerHTML = ''
                    + '<div class="bfx-prefs-subtop">'
                    + '  <a href="#/mypreferencesmenu" class="bfx-prefs-back-btn">' + icon('chevronLeft') + '<span>All Settings</span></a>'
                    + '  <a href="#/home" class="bfx-prefs-home-chip" data-bfx-prefs-home="1">' + icon('home') + '<span>' + escapeHtml(brandName) + ' Home</span></a>'
                    + '</div>'
                    + '<div class="bfx-prefs-subhead">'
                    + '  <div class="bfx-prefs-subhead-ico">' + icon(meta.icon) + '</div>'
                    + '  <div class="bfx-prefs-subhead-copy">'
                    + '    <h1 class="bfx-prefs-subhead-title">' + escapeHtml(meta.title) + '</h1>'
                    + '    <p class="bfx-prefs-subhead-desc">' + escapeHtml(meta.subtitle) + '</p>'
                    + '  </div>'
                    + '</div>'
                    + '<nav class="bfx-prefs-tabs" aria-label="Settings sections">' + tabsHtml + '</nav>'
                    + contextualCardHtml;

                var subHomeBtn = existingSub.querySelector('[data-bfx-prefs-home="1"]');
                if (subHomeBtn) {
                    subHomeBtn.addEventListener('click', navigateBackToStreamFlixHome);
                }
                var subEditProfBtn = existingSub.querySelector('[data-bfx-sub-edit-profile="1"]');
                if (subEditProfBtn) {
                    subEditProfBtn.addEventListener('click', function () {
                        openProfileEditorModal(findProfileById(active.id) || active);
                    });
                }
                bindCinemaHubToggleCards(existingSub);
            }

            syncSubpageTrailingSectionCheckboxes(subPage);
        } catch (e) {}
    }

    function syncSubpageTrailingSectionCheckboxes(subPage) {
        if (!subPage || !subPage.querySelectorAll) {
            return;
        }
        var sections = subPage.querySelectorAll('form > .verticalSection');
        for (var i = 0; i < sections.length; i++) {
            var sec = sections[i];
            var nextEl = sec.nextElementSibling;
            var hasTrailingCb = Boolean(
                !sec.classList.contains('hide')
                && nextEl
                && nextEl.classList
                && nextEl.classList.contains('checkboxContainer')
                && !nextEl.classList.contains('hide')
            );
            sec.classList.toggle('bfx-has-trailing-checkbox', hasTrailingCb);
            if (nextEl && nextEl.classList && nextEl.classList.contains('checkboxContainer')) {
                nextEl.classList.toggle('bfx-trailing-section-checkbox', hasTrailingCb);
            }
        }
    }

    var activeTouchSelectSheetCleanup = null;

    function closeStreamFlixSelectBottomSheet() {
        if (typeof activeTouchSelectSheetCleanup === 'function') {
            var fn = activeTouchSelectSheetCleanup;
            activeTouchSelectSheetCleanup = null;
            try { fn(); } catch (e) {}
        }
        var existing = document.getElementById('bfx-touch-select-backdrop');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }
    }

    function isCoarsePointerDeviceForSelectSheet() {
        try {
            if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function shouldInterceptTouchSelect(selectEl) {
        if (!selectEl || selectEl.tagName !== 'SELECT' || selectEl.disabled) {
            return false;
        }
        if (selectEl.multiple || Number(selectEl.size) > 1) {
            return false;
        }
        if (!isStreamFlixRuntimeEnabled() || !document.body || !document.body.classList.contains('bfx-active')) {
            return false;
        }
        if (document.body.classList.contains('bfx-admin-route')
            || document.body.classList.contains('dashboardDocument')
            || isVideoPlayerActive()) {
            return false;
        }
        if (!isCoarsePointerDeviceForSelectSheet()) {
            return false;
        }
        if (selectEl.classList && selectEl.classList.contains('MuiSelect-nativeInput')) {
            return false;
        }
        if (selectEl.offsetParent === null) {
            return false;
        }
        try {
            var cs = window.getComputedStyle(selectEl);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) {
                return false;
            }
        } catch (e) {}
        return true;
    }

    function resolveSelectSheetTitle(selectEl) {
        if (!selectEl) {
            return 'Select Option';
        }
        var attrLabel = (selectEl.getAttribute('label') || '').trim();
        if (attrLabel) {
            return attrLabel;
        }
        if (selectEl.id && document.querySelectorAll) {
            var labels = document.querySelectorAll('label[for]');
            for (var i = 0; i < labels.length; i++) {
                if (labels[i].getAttribute('for') === selectEl.id) {
                    var lt = (labels[i].textContent || '').trim();
                    if (lt) {
                        return lt;
                    }
                }
            }
        }
        var container = selectEl.closest
            ? selectEl.closest('.selectContainer, .MuiFormControl-root, .inputContainer, .bfx-lb-control, .bfx-density-row')
            : null;
        if (container) {
            var lblEl = container.querySelector('.selectLabel, .MuiInputLabel-root, .inputLabel, label, span');
            if (lblEl && lblEl !== selectEl && !lblEl.contains(selectEl)) {
                var ct = (lblEl.textContent || '').trim();
                if (ct) {
                    return ct;
                }
            }
        }
        var ariaLabel = (selectEl.getAttribute('aria-label') || selectEl.getAttribute('title') || '').trim();
        return ariaLabel || 'Select Option';
    }

    function applyNativeSelectOptionChoice(selectEl, optionEl, optionIndex) {
        if (!selectEl || !optionEl) {
            return;
        }
        var nextValue = optionEl.value;
        try {
            var proto = window.HTMLSelectElement && window.HTMLSelectElement.prototype;
            var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
            if (desc && typeof desc.set === 'function') {
                desc.set.call(selectEl, nextValue);
            } else {
                selectEl.value = nextValue;
            }
        } catch (e) {
            selectEl.value = nextValue;
        }
        if (typeof optionIndex === 'number' && optionIndex >= 0 && selectEl.selectedIndex !== optionIndex) {
            selectEl.selectedIndex = optionIndex;
        }
        try {
            selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        } catch (e1) {}
        try {
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e2) {}
    }

    function isSelectElementNodeHidden(node) {
        if (!node) {
            return true;
        }
        if (node.hidden || (node.hasAttribute && node.hasAttribute('hidden'))) {
            return true;
        }
        if (node.classList && node.classList.contains('hide')) {
            return true;
        }
        if (node.style && node.style.display === 'none') {
            return true;
        }
        return false;
    }

    function openStreamFlixSelectBottomSheet(selectEl) {
        if (!selectEl || !document.body) {
            return;
        }
        closeStreamFlixSelectBottomSheet();

        var backdrop = document.createElement('div');
        backdrop.id = 'bfx-touch-select-backdrop';
        backdrop.className = 'bfx-touch-select-backdrop';
        backdrop.setAttribute('role', 'presentation');

        var sheet = document.createElement('div');
        sheet.className = 'bfx-touch-select-sheet';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        var titleText = resolveSelectSheetTitle(selectEl);
        sheet.setAttribute('aria-label', titleText);

        var grabber = document.createElement('div');
        grabber.className = 'bfx-touch-select-grabber';
        grabber.setAttribute('aria-hidden', 'true');
        sheet.appendChild(grabber);

        var head = document.createElement('div');
        head.className = 'bfx-touch-select-head';

        var titleEl = document.createElement('div');
        titleEl.className = 'bfx-touch-select-title';
        titleEl.textContent = titleText;
        head.appendChild(titleEl);

        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'bfx-touch-select-close';
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.innerHTML = icon('close');
        closeBtn.addEventListener('click', function () {
            closeStreamFlixSelectBottomSheet();
        });
        head.appendChild(closeBtn);
        sheet.appendChild(head);

        var list = document.createElement('div');
        list.className = 'bfx-touch-select-list';
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', titleText);

        var allOptions = Array.prototype.slice.call(selectEl.options || []);
        var selectedBtn = null;

        function appendOptionButton(opt, groupDisabled) {
            if (!opt || isSelectElementNodeHidden(opt)) {
                return null;
            }
            var optIndex = allOptions.indexOf(opt);
            var isSelected = optIndex >= 0 ? (optIndex === selectEl.selectedIndex) : Boolean(opt.selected);
            var isDisabled = Boolean(opt.disabled || groupDisabled);

            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bfx-touch-select-option'
                + (isSelected ? ' is-selected' : '')
                + (isDisabled ? ' is-disabled' : '');
            btn.setAttribute('role', 'option');
            btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            btn.disabled = isDisabled;

            var radio = document.createElement('span');
            radio.className = 'bfx-touch-select-radio';
            radio.setAttribute('aria-hidden', 'true');
            btn.appendChild(radio);

            var labelSpan = document.createElement('span');
            labelSpan.className = 'bfx-touch-select-option-label';
            labelSpan.textContent = (opt.textContent || opt.label || opt.value || '').trim() || opt.value || '';
            btn.appendChild(labelSpan);

            btn.addEventListener('click', function () {
                if (isDisabled) {
                    return;
                }
                applyNativeSelectOptionChoice(selectEl, opt, optIndex);
                closeStreamFlixSelectBottomSheet();
            });

            if (isSelected && !selectedBtn) {
                selectedBtn = btn;
            }
            list.appendChild(btn);
            return btn;
        }

        var children = selectEl.children || [];
        for (var c = 0; c < children.length; c++) {
            var child = children[c];
            if (!child || isSelectElementNodeHidden(child)) {
                continue;
            }
            var tag = (child.tagName || '').toUpperCase();
            if (tag === 'OPTGROUP') {
                var grpOpts = child.children || [];
                var visibleInGroup = [];
                for (var g = 0; g < grpOpts.length; g++) {
                    if (grpOpts[g] && (grpOpts[g].tagName || '').toUpperCase() === 'OPTION' && !isSelectElementNodeHidden(grpOpts[g])) {
                        visibleInGroup.push(grpOpts[g]);
                    }
                }
                if (visibleInGroup.length > 0) {
                    var grpLabel = (child.getAttribute('label') || '').trim();
                    if (grpLabel) {
                        var grpHead = document.createElement('div');
                        grpHead.className = 'bfx-touch-select-group-label';
                        grpHead.textContent = grpLabel;
                        list.appendChild(grpHead);
                    }
                    var grpDisabled = Boolean(child.disabled);
                    for (var v = 0; v < visibleInGroup.length; v++) {
                        appendOptionButton(visibleInGroup[v], grpDisabled);
                    }
                }
            } else if (tag === 'OPTION') {
                appendOptionButton(child, false);
            }
        }

        sheet.appendChild(list);
        backdrop.appendChild(sheet);
        backdrop.addEventListener('click', function (ev) {
            if (ev.target === backdrop) {
                closeStreamFlixSelectBottomSheet();
            }
        });

        var onKeyDown = function (ev) {
            if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                closeStreamFlixSelectBottomSheet();
            }
        };
        var onHashChange = function () {
            closeStreamFlixSelectBottomSheet();
        };
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('hashchange', onHashChange);
        activeTouchSelectSheetCleanup = function () {
            document.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('hashchange', onHashChange);
        };

        document.body.appendChild(backdrop);

        if (selectedBtn && typeof selectedBtn.scrollIntoView === 'function') {
            try {
                selectedBtn.scrollIntoView({ block: 'nearest' });
            } catch (e) {}
        }
    }

    function installTouchSelectBottomSheetInterceptor() {
        if (window.__STREAMFLIX_TOUCH_SELECT_INTERCEPTOR__) {
            return;
        }
        window.__STREAMFLIX_TOUCH_SELECT_INTERCEPTOR__ = true;

        document.addEventListener('mousedown', function (ev) {
            try {
                var target = ev.target;
                var selectEl = target && target.closest ? target.closest('select') : null;
                if (!shouldInterceptTouchSelect(selectEl)) {
                    return;
                }
                ev.preventDefault();
            } catch (e) {}
        }, true);

        document.addEventListener('click', function (ev) {
            try {
                var target = ev.target;
                var selectEl = target && target.closest ? target.closest('select') : null;
                if (!shouldInterceptTouchSelect(selectEl)) {
                    return;
                }
                ev.preventDefault();
                ev.stopPropagation();
                openStreamFlixSelectBottomSheet(selectEl);
            } catch (e) {}
        }, true);
    }

    function installGlobalCardClickInterceptor() {
        if (window.__STREAMFLIX_CARD_INTERCEPTOR__) {
            return;
        }
        window.__STREAMFLIX_CARD_INTERCEPTOR__ = true;

        document.addEventListener('click', function (ev) {
            try {
                // Never intercept programmatic/synthetic .click() calls (e.g. playItemImmediately)
                if (!ev.isTrusted) {
                    return;
                }
                if (!isStreamFlixRuntimeEnabled() || !document.body || !document.body.classList.contains('bfx-active')) {
                    return;
                }
                if (!getActiveToken()) {
                    return;
                }
                var target = ev.target;
                if (!target || !target.closest) {
                    return;
                }

                // 1. If the user clicks Play or Resume inside native #itemDetailPage ('The Devil Wears Prada 2' 880px card),
                // immediately show the playback loader so #itemDetailPage disappears right away while native onPlayClick starts the player!
                var detailPlayBtn = target.closest('#itemDetailPage .btnPlay, #itemDetailPage .btnResume, #itemDetailPage button[data-action="play"], #itemDetailPage button[data-action="resume"]');
                if (detailPlayBtn) {
                    if (state.activeProfile && state.activeProfile.accessToken && state.activeProfile.jellyfinUserId) {
                        applyJellyfinServerCredentials({
                            serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                            userId: state.activeProfile.jellyfinUserId,
                            accessToken: state.activeProfile.accessToken
                        });
                    }
                    patchJellyfinApiClientMethods();
                    if (typeof syncAutomaticWebGpuPlayerPreference === 'function') {
                        syncAutomaticWebGpuPlayerPreference(null, state.lastPlayNormId);
                    }
                    showPlaybackLoader('Starting playback…');
                    var detailPollStart = Date.now();
                    if (state.shortcutPollTimer) {
                        clearInterval(state.shortcutPollTimer);
                    }
                    state.shortcutPollTimer = setInterval(function () {
                        if (isVideoPlayerActive() || document.querySelector('.dialogContainer:not([data-bfx-dismissing="true"]) .dialog:not(.hide)') || (Date.now() - detailPollStart > 6500)) {
                            hidePlaybackLoader();
                        }
                    }, 100);
                    return;
                }

                // 2. If the user clicks "Movies", "TV Shows" ("Shows"), "Collections", or "Home" in the top bar (.MuiToolbar-root / .skinHeader) or side drawer (.MuiDrawer-root),
                // ensure it routes cleanly or switches the StreamFlix Cinema Hub category!
                var navClickEl = target.closest('.MuiToolbar-root a, .MuiToolbar-root button, .skinHeader a, .skinHeader button, .MuiDrawer-root a, .MuiDrawer-root button, .MuiListItemButton-root, #bfx-fixed-corner-brand');
                if (navClickEl && navClickEl.id !== 'streamflix-header-profile-btn' && !navClickEl.closest('#streamflix-account-dropdown')) {
                    if (navClickEl.id === 'bfx-fixed-corner-brand') {
                        navigateBackToStreamFlixHome(ev);
                        return;
                    }
                    var navHref = (navClickEl.getAttribute('href') || '').toLowerCase();
                    var navText = (navClickEl.textContent || '').trim().toLowerCase();
                    var wantCat = null;
                    if (navText === 'movies' || navHref.indexOf('#/movies') !== -1 || navHref.indexOf('collectiontype=movies') !== -1) {
                        wantCat = 'movies';
                    } else if (navText === 'tv shows' || navText === 'shows' || navHref.indexOf('#/tv') !== -1 || navHref.indexOf('collectiontype=tvshows') !== -1) {
                        wantCat = 'series';
                    } else if (navText === 'collections' || navHref.indexOf('collectiontype=boxsets') !== -1) {
                        wantCat = 'collections';
                    } else if (navText === 'home' || navClickEl.getAttribute('data-streamflix-corner-brand') === 'true') {
                        wantCat = 'all';
                    }

                    if (wantCat && state.cinemaHubEnabled && !isAdminConfigRoute()) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        cancelPendingSearch();
                        state.activeCategory = wantCat;
                        state.heroIndex = 0;
                        state.searchQuery = '';
                        state.searchResults = null;
                        state.seerrSearchResults = null;
                        state.browseFilter = null;
                        if (!isOnHomeRoute()) {
                            window.location.hash = '#/home';
                        }
                        setTimeout(function () {
                            ensureCinemaHubMounted();
                            renderCinemaHubContents();
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                        }, 30);
                        return;
                    }
                }

                // Ignore other clicks inside #itemDetailPage, user settings pages, server selection pages, video player, WebGPU Player floating windows, StreamFlix modals, Cinema Hub, mobile dock, top bar, side drawer, or dialogs
                if (isUserPreferencesRoute()
                    || isServerSelectionRoute()
                    || target.closest('#itemDetailPage, #selectServerPage, #addServerPage, .addServerForm, #bfx-server-select-bar, #myPreferencesMenuPage, #userProfilePage, #displayPreferencesPage, #homePreferencesPage, #languagePreferencesPage, #playbackPreferencesPage, #subtitlePreferencesPage, #controlsPreferencesPage, #myPreferencesQuickConnectPage, #bfx-prefs-hero, #bfx-prefs-subbar, #videoOsdPage, .videoPlayerContainer, .webgpuSettingsWindows, .webgpuWindow, .webgpuFailureDialog, .streamflix-modal-backdrop, #streamflix-cinema-hub, #streamflix-library-page-fallback, #streamflix-overlay-root, #streamflix-account-dropdown, #streamflix-header-profile-btn, #streamflix-mobile-dock, .MuiDrawer-root, .skinHeader, .videoOsdBottom, .actionSheet, .dialogContainer')) {
                    return;
                }

                // 3. If user clicked a quick Play / Resume overlay button on a native Jellyfin card (including big .overflowBackdropCard / .backdropCard),
                // play it through our reliable playItemImmediately engine!
                var nativePlayBtn = target.closest('button[data-action="play"], button[data-action="resume"], .cardOverlayFab-primary');
                if (nativePlayBtn) {
                    var parentCard = nativePlayBtn.closest('.card[data-id], .listItem[data-id], [data-id]');
                    var playId = (parentCard && parentCard.getAttribute('data-id')) || nativePlayBtn.getAttribute('data-id');
                    if (playId) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        playItemImmediately(playId);
                        return;
                    }
                }

                // Let Jellyfin handle Favorite / Watched / Menu buttons on native cards directly
                if (target.closest('button[data-action="menu"], button[data-action="toggleplayed"], .btnUserData')) {
                    return;
                }

                // 4. If user clicked a "My Media" library card or a link pointing to #/movies, #/tv, or #/list, route to the corresponding category!
                var anyAnchor = target.closest('a[href]');
                if (anyAnchor) {
                    var aHref = (anyAnchor.getAttribute('href') || '').toLowerCase();
                    if (aHref && aHref.indexOf('details?id=') === -1) {
                        if (state.cinemaHubEnabled) {
                            var mediaCat = null;
                            if (aHref.indexOf('movies') !== -1) {
                                mediaCat = 'movies';
                            } else if (aHref.indexOf('/tv') !== -1 || aHref.indexOf('tvshows') !== -1) {
                                mediaCat = 'series';
                            } else if (aHref.indexOf('boxsets') !== -1 || aHref.indexOf('/list') !== -1) {
                                mediaCat = 'collections';
                            }
                            if (mediaCat) {
                                ev.preventDefault();
                                ev.stopPropagation();
                                cancelPendingSearch();
                                state.activeCategory = mediaCat;
                                state.heroIndex = 0;
                                state.searchQuery = '';
                                state.searchResults = null;
                                state.seerrSearchResults = null;
                                state.browseFilter = null;
                                if (!isOnHomeRoute()) {
                                    window.location.hash = '#/home';
                                }
                                ensureCinemaHubMounted();
                                renderCinemaHubContents();
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                                return;
                            }
                        }
                        return;
                    }
                }

                // 5. If user clicked a Movie, Series, Episode, or BoxSet card in native library/home grids (including big .overflowBackdropCard),
                // open 'The Devil Wears Prada 2' Netflix card modal!
                var linkEl = target.closest('a[href*="details?id="]');
                var cardEl = target.closest('.card[data-id], .listItem[data-id]');
                var itemId = null;
                var itemType = '';

                if (linkEl) {
                    var href = linkEl.getAttribute('href') || '';
                    var m = href.match(/[?&]id=([a-f0-9-]+)/i);
                    if (m) {
                        itemId = m[1];
                    }
                }
                if (cardEl) {
                    itemId = itemId || cardEl.getAttribute('data-id');
                    itemType = (cardEl.getAttribute('data-type') || '').toLowerCase();
                }

                if (!itemId) {
                    return;
                }

                // If it's a top-level UserView / CollectionFolder card ("My Media"), switch to its Cinema Hub category
                if (itemType === 'collectionfolder' || itemType === 'userview' || isKnownTopLevelViewId(itemId)) {
                    if (state.cinemaHubEnabled) {
                        var inferred = inferItemTypesForParentOrRoute(itemId, '');
                        var targetCat = inferred === 'Movie' ? 'movies' : (inferred === 'Series' ? 'series' : 'collections');
                        ev.preventDefault();
                        ev.stopPropagation();
                        cancelPendingSearch();
                        state.activeCategory = targetCat;
                        state.heroIndex = 0;
                        state.searchQuery = '';
                        state.searchResults = null;
                        state.seerrSearchResults = null;
                        if (!isOnHomeRoute()) {
                            window.location.hash = '#/home';
                        }
                        ensureCinemaHubMounted();
                        renderCinemaHubContents();
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                    return;
                }

                // Let Folders, Persons/Actors, and Genres navigate to their list views (BoxSets open in our Netflix Collection Modal!)
                var nonModalTypes = ['folder', 'person', 'actor', 'genre', 'studio', 'playlist'];
                if (itemType && nonModalTypes.indexOf(itemType) !== -1) {
                    return;
                }

                var isCardLinkAction = Boolean(linkEl) || Boolean(target.closest('[data-action="link"], .cardImageContainer, .cardBox, .cardScalable, .cardPadder, .listItemBody'));
                if (!isCardLinkAction) {
                    return;
                }

                ev.preventDefault();
                ev.stopPropagation();
                openHeroDetailModalById(itemId, { isRouteBacked: false });
            } catch (e) {}
        }, true);
    }

    function openSmartLanguageAndSubtitleModal() {
        var LANG_OPTIONS = [
            ['', 'Jellyfin Default'],
            ['en', 'English'],
            ['ja', 'Japanese'],
            ['es', 'Spanish'],
            ['fr', 'French'],
            ['de', 'German'],
            ['it', 'Italian'],
            ['pt', 'Portuguese'],
            ['ko', 'Korean'],
            ['zh', 'Chinese'],
            ['ru', 'Russian'],
            ['ar', 'Arabic'],
            ['hi', 'Hindi'],
            ['nl', 'Dutch'],
            ['pl', 'Polish'],
            ['tr', 'Turkish'],
            ['sv', 'Swedish']
        ];
        // Saved rules hold canonical 2-letter codes; older 3-letter values are normalized the same way
        var langLabel = function (code) {
            var c = canonicalizeStreamLang(code);
            for (var i = 0; i < LANG_OPTIONS.length; i++) {
                if (LANG_OPTIONS[i][0] === c) {
                    return LANG_OPTIONS[i][1];
                }
            }
            return c ? c.toUpperCase() : 'Default';
        };
        var buildLangSelectOptions = function (selected, includeOff) {
            var sel = selected === '__off__' ? selected : canonicalizeStreamLang(selected);
            var out = [];
            if (includeOff) {
                out.push('<option value="__off__"' + (sel === '__off__' ? ' selected' : '') + '>Subtitles Off</option>');
            }
            for (var i = 0; i < LANG_OPTIONS.length; i++) {
                var code = LANG_OPTIONS[i][0];
                out.push('<option value="' + escapeHtml(code) + '"' + (sel === code ? ' selected' : '') + '>' + escapeHtml(LANG_OPTIONS[i][1]) + '</option>');
            }
            return out.join('');
        };
        // Libraries come from the Home hub cache when it belongs to the active user, otherwise from a lazy /Views fetch
        var lazyViews = null;
        var getVideoLibraries = function () {
            var hub = state.hubData || {};
            var activeUid = normalizeGuid(getActiveUserId());
            var views = (Array.isArray(hub.views) && hub.views.length && (!hub.userId || normalizeGuid(hub.userId) === activeUid))
                ? hub.views
                : ((lazyViews && lazyViews.uid === activeUid) ? lazyViews.items : []);
            var skipTypes = { books: true, music: true, playlists: true, boxsets: true, audiobooks: true, photos: true, livetv: true };
            var out = [];
            for (var i = 0; i < views.length; i++) {
                var v = views[i];
                if (!v || !v.Id || !v.Name) {
                    continue;
                }
                var ct = String(v.CollectionType || '').toLowerCase();
                if (skipTypes[ct]) {
                    continue;
                }
                out.push({ id: normalizeGuid(v.Id), name: String(v.Name) });
            }
            return out;
        };

        var modalRef = openModal('<div id="bfx-smart-lang-body"></div>', { className: 'bfx-smart-lang-modal' });

        function renderSmartModal() {
            var host = modalRef.modal && modalRef.modal.querySelector('#bfx-smart-lang-body');
            if (!host) {
                return;
            }
            var store = loadProfileSeriesTrackStore();
            var prof = store.profileDefault || null;
            var profAudio = (prof && prof.audioLang) || '';
            var profSub = (prof && prof.subOff) ? '__off__' : ((prof && prof.subLang) || '');
            var libs = getVideoLibraries();
            var libKeys = Object.keys(store.byLibrary);
            var stPrefs = loadProfileSubtitleStylePrefs();
            var activeUid = getActiveUserId();
            var wpScoped = typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope();
            if (!libs.length && !lazyViews && activeUid && !wpScoped) {
                // Direct Settings loads (no Home visit yet): fetch this user's libraries once, then re-render if still open
                var fetchUid = normalizeGuid(activeUid);
                lazyViews = { uid: fetchUid, items: [] };
                fetchUserViews(encodeURIComponent(activeUid)).then(function (res) {
                    lazyViews = { uid: fetchUid, items: (res && Array.isArray(res.Items)) ? res.Items : [] };
                    if (!modalRef.isClosed() && getVideoLibraries().length) {
                        renderSmartModal();
                    }
                }).catch(function () {});
            }

            var libRulesHtml = libKeys.length
                ? libKeys.map(function (k) {
                    var r = store.byLibrary[k];
                    if (!r) {
                        return '';
                    }
                    var descParts = [];
                    if (r.audioLang) {
                        descParts.push('Audio: ' + langLabel(r.audioLang));
                    }
                    if (r.subOff) {
                        descParts.push('Subs: Off');
                    } else if (r.subLang) {
                        descParts.push('Subs: ' + langLabel(r.subLang));
                    }
                    return '<div class="bfx-smart-lib-row">'
                        + '  <div class="bfx-smart-lib-copy">'
                        + '    <strong>' + escapeHtml(r.name || 'Library') + '</strong>'
                        + '    <span>' + escapeHtml(descParts.join(' · ') || 'Jellyfin Default') + '</span>'
                        + '  </div>'
                        + '  <button type="button" class="bfx-sub-mini-pill" data-smart-del-lib="' + escapeHtml(k) + '">Remove</button>'
                        + '</div>';
                }).join('')
                : '<div class="bfx-smart-empty">No per-library overrides saved yet.</div>';

            var libSelectHtml = libs.length
                ? ('<div class="bfx-smart-add-grid">'
                    + '<select id="bfx-smart-lib-id" class="streamflix-select" aria-label="Library">'
                    + libs.map(function (l) {
                        return '<option value="' + escapeHtml(l.id) + '">' + escapeHtml(l.name) + '</option>';
                    }).join('')
                    + '</select>'
                    + '<select id="bfx-smart-lib-audio" class="streamflix-select" aria-label="Library audio language">' + buildLangSelectOptions('', false) + '</select>'
                    + '<select id="bfx-smart-lib-sub" class="streamflix-select" aria-label="Library subtitle language">' + buildLangSelectOptions('', true) + '</select>'
                    + '<button type="button" class="streamflix-btn-primary bfx-smart-add-btn" id="bfx-smart-lib-save">Save</button>'
                    + '</div>')
                : '<div class="bfx-smart-empty">Open Home first to load your Jellyfin libraries.</div>';

            host.innerHTML = ''
                + '<div class="bfx-smart-head">'
                + '  <div>'
                + '    <h2>Smart Audio, Subtitles &amp; Style</h2>'
                + '    <p class="streamflix-modal-text">Applied automatically in order: Per-Library &rarr; Profile Default.</p>'
                + '  </div>'
                + '  <button type="button" class="streamflix-ghost-btn" id="bfx-smart-close" aria-label="Close">' + icon('close') + '</button>'
                + '</div>'
                + '<div class="bfx-smart-sec">'
                + '  <div class="bfx-smart-label">Profile Language Default</div>'
                + '  <div class="bfx-smart-pair">'
                + '    <label class="bfx-smart-field"><span>Audio</span><select id="bfx-smart-prof-audio" class="streamflix-select">' + buildLangSelectOptions(profAudio, false) + '</select></label>'
                + '    <label class="bfx-smart-field"><span>Subtitles</span><select id="bfx-smart-prof-sub" class="streamflix-select">' + buildLangSelectOptions(profSub, true) + '</select></label>'
                + '  </div>'
                + '  <div class="bfx-smart-row-actions">'
                + '    <button type="button" class="streamflix-btn-primary" id="bfx-smart-prof-save">Save Profile Default</button>'
                + (prof ? '<button type="button" class="streamflix-ghost-btn" id="bfx-smart-prof-clear">Clear</button>' : '')
                + '  </div>'
                + '</div>'
                + '<div class="bfx-smart-sec">'
                + '  <div class="bfx-smart-label">Per-Library Overrides</div>'
                + '  <div class="bfx-smart-lib-list">' + libRulesHtml + '</div>'
                + libSelectHtml
                + '</div>'
                + '<div class="bfx-smart-sec">'
                + '  <div class="bfx-smart-label">Subtitle Appearance</div>'
                + '  <div class="bfx-sub-style-panel bfx-smart-style-box">' + buildSubtitleStyleRowsHtml(stPrefs) + '</div>'
                + '  <div class="bfx-smart-sub-preview" data-size="' + escapeHtml(stPrefs.size) + '" data-color="' + escapeHtml(stPrefs.color) + '" data-bg="' + escapeHtml(stPrefs.bg) + '">'
                + '    <span>Sample cinema subtitle preview</span>'
                + '  </div>'
                + '</div>';

            var closeBtn = host.querySelector('#bfx-smart-close');
            if (closeBtn) {
                closeBtn.addEventListener('click', function () { modalRef.close(); });
            }
            var profSave = host.querySelector('#bfx-smart-prof-save');
            if (profSave) {
                profSave.addEventListener('click', function () {
                    var aVal = (host.querySelector('#bfx-smart-prof-audio') || {}).value || '';
                    var sVal = (host.querySelector('#bfx-smart-prof-sub') || {}).value || '';
                    if (!aVal && !sVal) {
                        clearSmartLanguageRule('profile');
                        showToast('Profile language default cleared.', 'info');
                    } else {
                        saveSmartLanguageRule('profile', '', '', aVal, sVal === '__off__' ? '' : sVal, sVal === '__off__');
                        showToast('Profile language default saved.', 'success');
                    }
                    renderSmartModal();
                });
            }
            var profClear = host.querySelector('#bfx-smart-prof-clear');
            if (profClear) {
                profClear.addEventListener('click', function () {
                    clearSmartLanguageRule('profile');
                    showToast('Profile language default cleared.', 'info');
                    renderSmartModal();
                });
            }
            var libIdSel = host.querySelector('#bfx-smart-lib-id');
            var libAudioSel = host.querySelector('#bfx-smart-lib-audio');
            var libSubSel = host.querySelector('#bfx-smart-lib-sub');
            // Show the library's saved rule (if any) instead of Jellyfin Default when it is picked
            var syncLibRuleSelects = function () {
                var r = libIdSel ? store.byLibrary[libIdSel.value] : null;
                if (libAudioSel) {
                    libAudioSel.value = r ? canonicalizeStreamLang(r.audioLang) : '';
                }
                if (libSubSel) {
                    libSubSel.value = r ? (r.subOff ? '__off__' : canonicalizeStreamLang(r.subLang)) : '';
                }
            };
            if (libIdSel) {
                libIdSel.addEventListener('change', syncLibRuleSelects);
                syncLibRuleSelects();
            }
            var libSave = host.querySelector('#bfx-smart-lib-save');
            if (libSave) {
                libSave.addEventListener('click', function () {
                    var lid = libIdSel ? libIdSel.value : '';
                    var lname = (libIdSel && libIdSel.options && libIdSel.selectedIndex >= 0) ? libIdSel.options[libIdSel.selectedIndex].text : 'Library';
                    var aVal = (libAudioSel && libAudioSel.value) || '';
                    var sVal = (libSubSel && libSubSel.value) || '';
                    if (!lid || (!aVal && !sVal)) {
                        showToast('Pick an audio or subtitle language to save a library rule.', 'info');
                        return;
                    }
                    saveSmartLanguageRule('library', lid, lname, aVal, sVal === '__off__' ? '' : sVal, sVal === '__off__');
                    showToast('Saved language default for ' + lname + '.', 'success');
                    renderSmartModal();
                });
            }
            Array.prototype.forEach.call(host.querySelectorAll('[data-smart-del-lib]'), function (btn) {
                btn.addEventListener('click', function () {
                    clearSmartLanguageRule('library', btn.getAttribute('data-smart-del-lib') || '');
                    renderSmartModal();
                });
            });
            Array.prototype.forEach.call(host.querySelectorAll('[data-sub-style-k]'), function (btn) {
                btn.addEventListener('click', function () {
                    var cur = loadProfileSubtitleStylePrefs();
                    cur[btn.getAttribute('data-sub-style-k')] = btn.getAttribute('data-sub-style-v');
                    saveProfileSubtitleStylePrefs(cur);
                    renderSmartModal();
                });
            });
        }

        renderSmartModal();
    }

    // Guest Passes authenticate as the host's Jellyfin user, so watch history is never exposed to them or Kids profiles.
    function canViewWatchStats() {
        return !isGuestPassSession() && !isKidsProfileActive();
    }

    function openWatchStatsModal() {
        if (!canViewWatchStats()) {
            showToast('Watch Stats are unavailable on Guest Passes and Kids profiles.', 'info');
            return;
        }
        var uid = getActiveUserId();
        if (!uid) {
            showToast('Sign in to view your Watch Stats.', 'info');
            return;
        }
        var active = state.activeProfile || {};
        var profName = active.name || active.jellyfinUsername || 'Your Profile';
        var curYear = new Date().getFullYear();
        var prevYear = curYear - 1;
        var periods = [
            { id: 'all', label: 'All Time' },
            { id: String(curYear), label: String(curYear) + ' Year in Review' },
            { id: String(prevYear), label: String(prevYear) },
            { id: '30d', label: 'Last 30 Days' }
        ];
        var activePeriod = 'all';
        var playedItems = [];
        var loading = true;
        var errMsg = '';
        var lastStats = null;

        var m = openModal(''
            + '<div class="bfx-sub-header">'
            + '  <div class="bfx-sub-title-wrap">'
            + '    <h2>Watch Stats &amp; Year in Review</h2>'
            + '    <p class="streamflix-modal-text bfx-sub-item-label">' + escapeHtml(profName) + ' · Scoped to your watched library history</p>'
            + '  </div>'
            + '  <button type="button" class="streamflix-detail-close bfx-modal-close-inline" data-act="close" aria-label="Close">' + icon('close') + '</button>'
            + '</div>'
            + '<div class="bfx-stats-periods" id="bfx-stats-periods" role="tablist">'
            + periods.map(function (p) {
                return '<button type="button" role="tab" class="bfx-art-tab' + (p.id === activePeriod ? ' is-active' : '') + '" data-stats-period="' + p.id + '" aria-selected="' + (p.id === activePeriod ? 'true' : 'false') + '">' + escapeHtml(p.label) + '</button>';
            }).join('')
            + '</div>'
            + '<div class="bfx-stats-body" id="bfx-stats-body" aria-live="polite"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" id="bfx-stats-copy-btn" disabled>' + iconLabel('copy', 'Copy Recap') + '</button>'
            + '  <button type="button" class="streamflix-btn-primary" data-act="done">Done</button>'
            + '</div>', { className: 'bfx-stats-modal' });

        var bodyEl = m.modal.querySelector('#bfx-stats-body');
        var periodsEl = m.modal.querySelector('#bfx-stats-periods');
        var copyBtn = m.modal.querySelector('#bfx-stats-copy-btn');
        m.modal.querySelector('[data-act="close"]').addEventListener('click', function () { m.close(); });
        m.modal.querySelector('[data-act="done"]').addEventListener('click', function () { m.close(); });

        function computeWatchStats(items, periodId) {
            var nowMs = Date.now();
            var cutoff30d = nowMs - (30 * 86400000);
            var filtered = items.filter(function (it) {
                if (!it) { return false; }
                if (periodId === 'all') { return true; }
                var rawDate = it.UserData && it.UserData.LastPlayedDate;
                if (!rawDate) { return false; }
                var ms = Date.parse(rawDate);
                if (isNaN(ms)) { return false; }
                if (periodId === '30d') {
                    return ms >= cutoff30d;
                }
                return new Date(ms).getFullYear() === parseInt(periodId, 10);
            });

            var totalTicks = 0;
            var movies = 0;
            var episodes = 0;
            var genreCounts = Object.create(null);
            var decadeCounts = Object.create(null);
            var seriesCounts = Object.create(null);
            var peopleCounts = Object.create(null);
            var peopleIds = Object.create(null);
            var uniqueSeries = Object.create(null);

            filtered.forEach(function (it) {
                var playCount = Math.max(1, Number(it.UserData && it.UserData.PlayCount) || 1);
                var mult = periodId === 'all' ? Math.min(playCount, 20) : 1;
                var ticks = Number(it.RunTimeTicks) || 0;
                if (ticks > 0) {
                    totalTicks += ticks * mult;
                }
                if (it.Type === 'Movie') {
                    movies++;
                } else if (it.Type === 'Episode') {
                    episodes++;
                    if (it.SeriesId || it.SeriesName) {
                        uniqueSeries[it.SeriesId || it.SeriesName] = true;
                    }
                    if (it.SeriesName) {
                        seriesCounts[it.SeriesName] = (seriesCounts[it.SeriesName] || 0) + 1;
                    }
                }
                if (Array.isArray(it.Genres)) {
                    it.Genres.forEach(function (g) {
                        var gn = String(g || '').trim();
                        if (gn) {
                            genreCounts[gn] = (genreCounts[gn] || 0) + 1;
                        }
                    });
                }
                var yr = parseInt(it.ProductionYear, 10);
                if (yr >= 1900 && yr <= 2100) {
                    var dec = Math.floor(yr / 10) * 10 + 's';
                    decadeCounts[dec] = (decadeCounts[dec] || 0) + 1;
                }
                if (Array.isArray(it.People)) {
                    it.People.slice(0, 6).forEach(function (p) {
                        if (p && p.Name && (p.Type === 'Actor' || p.Type === 'Director')) {
                            var pk = String(p.Name).trim();
                            if (pk) {
                                peopleCounts[pk] = (peopleCounts[pk] || 0) + 1;
                                peopleIds[pk] = peopleIds[pk] || p.Id || '';
                            }
                        }
                    });
                }
            });

            function topList(map, limit) {
                return Object.keys(map)
                    .map(function (k) { return { name: k, count: map[k] }; })
                    .sort(function (a, b) { return b.count - a.count; })
                    .slice(0, limit);
            }

            var totalMins = Math.round(totalTicks / 600000000);
            var hrs = Math.floor(totalMins / 60);
            var remMins = totalMins % 60;
            var days = (totalMins / 1440);
            return {
                count: filtered.length,
                totalMins: totalMins,
                timeLabel: hrs >= 1 ? (hrs + 'h ' + remMins + 'm') : (totalMins + 'm'),
                daysHint: days >= 1 ? (days.toFixed(1) + ' days watched') : (filtered.length + ' completed'),
                movies: movies,
                episodes: episodes,
                uniqueSeriesCount: Object.keys(uniqueSeries).length,
                topGenres: topList(genreCounts, 6),
                topDecades: topList(decadeCounts, 5),
                topSeries: topList(seriesCounts, 5),
                topPeople: topList(peopleCounts, 8).map(function (p) { p.id = peopleIds[p.name]; return p; }),
                recent: filtered.slice(0, 8)
            };
        }

        function renderStats() {
            if (m.isClosed() || !bodyEl) {
                return;
            }
            if (loading) {
                bodyEl.innerHTML = '<div class="bfx-sub-state"><span class="streamflix-inline-spinner"></span><span>Calculating watch statistics…</span></div>';
                copyBtn.disabled = true;
                return;
            }
            if (errMsg) {
                bodyEl.innerHTML = '<div class="bfx-sub-state is-error"><span>' + escapeHtml(errMsg) + '</span></div>';
                copyBtn.disabled = true;
                return;
            }
            var st = computeWatchStats(playedItems, activePeriod);
            lastStats = st;
            copyBtn.disabled = st.count === 0;
            if (!st.count) {
                bodyEl.innerHTML = '<div class="bfx-sub-state">No completed movies or episodes recorded for this period yet.</div>';
                return;
            }
            var maxGenre = st.topGenres.length ? st.topGenres[0].count : 1;
            var genresHtml = st.topGenres.length
                ? st.topGenres.map(function (g) {
                    var pct = Math.max(8, Math.round((g.count / maxGenre) * 100));
                    return '<div class="bfx-stats-bar-row">'
                        + '<span class="bfx-stats-bar-name">' + escapeHtml(g.name) + '</span>'
                        + '<span class="bfx-stats-bar-track"><span class="bfx-stats-bar-fill" style="width:' + pct + '%;"></span></span>'
                        + '<span class="bfx-stats-bar-val">' + g.count + '</span>'
                        + '</div>';
                }).join('')
                : '<div class="bfx-sub-existing-empty">No genre tags found.</div>';

            var seriesHtml = st.topSeries.length
                ? ('<div class="bfx-stats-card">'
                    + '  <div class="bfx-stats-card-title">Most-Watched Shows</div>'
                    + '  <div class="bfx-stats-list">'
                    + st.topSeries.map(function (s, idx) {
                        return '<div class="bfx-stats-list-row"><span><strong>#' + (idx + 1) + '</strong> ' + escapeHtml(s.name) + '</span><span class="bfx-stats-pill">' + s.count + ' ep' + (s.count === 1 ? '' : 's') + '</span></div>';
                    }).join('')
                    + '  </div>'
                    + '</div>')
                : '';

            var decadesHtml = st.topDecades.length
                ? ('<div class="bfx-stats-card">'
                    + '  <div class="bfx-stats-card-title">Favorite Eras</div>'
                    + '  <div class="bfx-stats-chips">'
                    + st.topDecades.map(function (d) {
                        return '<span class="bfx-stats-chip">' + escapeHtml(d.name) + ' <strong>' + d.count + '</strong></span>';
                    }).join('')
                    + '  </div>'
                    + '</div>')
                : '';

            var peopleHtml = st.topPeople.length
                ? ('<div class="bfx-stats-card">'
                    + '  <div class="bfx-stats-card-title">Top Cast &amp; Directors</div>'
                    + '  <div class="bfx-stats-chips">'
                    + st.topPeople.map(function (p) {
                        return '<button type="button" class="bfx-stats-chip is-btn" data-stats-person="' + escapeHtml(p.name) + '" data-stats-person-id="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + ' <strong>' + p.count + '</strong></button>';
                    }).join('')
                    + '  </div>'
                    + '</div>')
                : '';

            var recentHtml = st.recent.length
                ? ('<div class="bfx-stats-card">'
                    + '  <div class="bfx-stats-card-title">Recently Completed</div>'
                    + '  <div class="bfx-stats-recent">'
                    + st.recent.map(function (it) {
                        var title = (it.Type === 'Episode' && it.SeriesName) ? (it.SeriesName + ' · ' + (it.Name || '')) : (it.Name || '');
                        var targetId = it.Type === 'Episode' && it.SeriesId ? it.SeriesId : it.Id;
                        var poster = getItemPosterUrl(it, 240);
                        return '<button type="button" class="bfx-stats-recent-item" data-stats-item-id="' + escapeHtml(targetId) + '">'
                            + (poster ? '<img src="' + escapeHtml(poster) + '" alt="" loading="lazy" />' : '')
                            + '<span>' + escapeHtml(title) + '</span>'
                            + '</button>';
                    }).join('')
                    + '  </div>'
                    + '</div>')
                : '';

            bodyEl.innerHTML = ''
                + '<div class="bfx-stats-kpis">'
                + '  <div class="bfx-stats-kpi"><div class="bfx-stats-kpi-val">' + escapeHtml(st.timeLabel) + '</div><div class="bfx-stats-kpi-lbl">Watch Time</div><div class="bfx-stats-kpi-sub">' + escapeHtml(st.daysHint) + '</div></div>'
                + '  <div class="bfx-stats-kpi"><div class="bfx-stats-kpi-val">' + st.movies + '</div><div class="bfx-stats-kpi-lbl">Movies</div><div class="bfx-stats-kpi-sub">Completed films</div></div>'
                + '  <div class="bfx-stats-kpi"><div class="bfx-stats-kpi-val">' + st.episodes + '</div><div class="bfx-stats-kpi-lbl">Episodes</div><div class="bfx-stats-kpi-sub">' + st.uniqueSeriesCount + ' unique show' + (st.uniqueSeriesCount === 1 ? '' : 's') + '</div></div>'
                + '  <div class="bfx-stats-kpi"><div class="bfx-stats-kpi-val">' + escapeHtml(st.topGenres.length ? st.topGenres[0].name : '—') + '</div><div class="bfx-stats-kpi-lbl">Top Genre</div><div class="bfx-stats-kpi-sub">' + (st.topGenres.length ? (st.topGenres[0].count + ' titles') : 'No data') + '</div></div>'
                + '</div>'
                + '<div class="bfx-stats-card">'
                + '  <div class="bfx-stats-card-title">Top Genres</div>'
                + '  <div class="bfx-stats-bars">' + genresHtml + '</div>'
                + '</div>'
                + '<div class="bfx-stats-two-col">' + seriesHtml + decadesHtml + '</div>'
                + peopleHtml
                + recentHtml;
        }

        periodsEl.addEventListener('click', function (ev) {
            var btn = ev.target && ev.target.closest ? ev.target.closest('[data-stats-period]') : null;
            if (!btn) {
                return;
            }
            activePeriod = btn.getAttribute('data-stats-period') || 'all';
            Array.prototype.forEach.call(periodsEl.querySelectorAll('[data-stats-period]'), function (b) {
                var act = b.getAttribute('data-stats-period') === activePeriod;
                b.classList.toggle('is-active', act);
                b.setAttribute('aria-selected', act ? 'true' : 'false');
            });
            renderStats();
        });

        bodyEl.addEventListener('click', function (ev) {
            var t = ev.target && ev.target.closest ? ev.target : null;
            var itemBtn = t && t.closest('[data-stats-item-id]');
            var personBtn = t && t.closest('[data-stats-person]');
            var tid = itemBtn ? itemBtn.getAttribute('data-stats-item-id') : '';
            var pName = personBtn ? personBtn.getAttribute('data-stats-person') : '';
            if (tid) {
                m.close();
                openHeroDetailModalById(tid);
            } else if (pName) {
                m.close();
                applyBrowseFilter({ kind: 'person', name: pName, id: personBtn.getAttribute('data-stats-person-id') || '' });
            }
        });

        copyBtn.addEventListener('click', function () {
            if (!lastStats || !lastStats.count) {
                return;
            }
            var periodLabel = (periods.filter(function (p) { return p.id === activePeriod; })[0] || periods[0]).label;
            var lines = [
                getBrandName() + ' — ' + periodLabel + ' (' + profName + ')',
                'Watch Time: ' + lastStats.timeLabel + ' (' + lastStats.daysHint + ')',
                'Movies: ' + lastStats.movies + ' | Episodes: ' + lastStats.episodes + ' (' + lastStats.uniqueSeriesCount + ' shows)'
            ];
            if (lastStats.topGenres.length) {
                lines.push('Top Genres: ' + lastStats.topGenres.slice(0, 4).map(function (g) { return g.name + ' (' + g.count + ')'; }).join(', '));
            }
            if (lastStats.topSeries.length) {
                lines.push('Most-Watched Show: ' + lastStats.topSeries[0].name + ' (' + lastStats.topSeries[0].count + ' eps)');
            }
            copyTextToClipboard(lines.join('\n'), 'Watch Stats recap copied to clipboard.');
        });

        renderStats();
        fetchUserItems(encodeURIComponent(uid), 'Filters=IsPlayed&Recursive=true&IncludeItemTypes=Movie,Episode&Fields=Genres,People,PrimaryImageAspectRatio&Limit=1000&SortBy=DatePlayed&SortOrder=Descending')
            .then(function (res) {
                if (m.isClosed()) { return; }
                if (normalizeGuid(getActiveUserId()) !== normalizeGuid(uid) || !canViewWatchStats()) {
                    m.close();
                    return;
                }
                loading = false;
                playedItems = filterItemsForKidsMode((res && Array.isArray(res.Items)) ? res.Items : []);
                renderStats();
            })
            .catch(function (err) {
                if (m.isClosed()) { return; }
                loading = false;
                errMsg = (err && err.message) || 'Could not load watch statistics.';
                renderStats();
            });
    }

    function openPasskeysSettingsModal() {
        if (isGuestPassSession() || (typeof isKidsProfileActive === 'function' && isKidsProfileActive())) {
            showToast('Passkeys are unavailable on Kids profiles and Guest Passes.', 'info');
            return;
        }
        var active = state.activeProfile;
        if (!active || !active.id) {
            showToast('Select a profile first to manage passkeys.', 'info');
            return;
        }
        if (!state.config || !state.config.enablePasskeys) {
            showToast('Passkeys are currently disabled by the server administrator.', 'info');
            return;
        }

        var profileId = active.id;
        var profName = active.name || active.jellyfinUsername || 'Your Profile';
        var loading = true;
        var existingPendingReg = typeof loadPendingPasskeyRegisterRelay === 'function' ? loadPendingPasskeyRegisterRelay() : null;
        var busy = Boolean(existingPendingReg && (!existingPendingReg.profileId || existingPendingReg.profileId === profileId));
        var errMsg = '';
        var formErr = '';
        var passkeyList = [];
        var originSupported = typeof isPasskeyBrowserSupported === 'function' ? isPasskeyBrowserSupported() : false;
        var rpId = '';
        var requiresPin = Boolean(active.hasPin);
        var maxPerProfile = 10;

        var m = openModal(''
            + '<div class="bfx-sub-header">'
            + '  <div class="bfx-sub-title-wrap">'
            + '    <h2>Passkeys</h2>'
            + '    <p class="streamflix-modal-text bfx-sub-item-label">' + escapeHtml(profName) + ' · Passwordless sign-in with Face ID, Touch ID, Windows Hello &amp; hardware keys</p>'
            + '  </div>'
            + '  <button type="button" class="streamflix-detail-close bfx-modal-close-inline" data-act="close" aria-label="Close">' + icon('close') + '</button>'
            + '</div>'
            + '<div class="bfx-passkeys-body" id="bfx-passkeys-body" aria-live="polite"></div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="done">Done</button>'
            + '</div>', {
                className: 'bfx-passkeys-modal',
                onClose: function () {
                    state.passkeyRegisterRelayCallback = null;
                }
            });

        var bodyEl = m.modal.querySelector('#bfx-passkeys-body');
        var closePasskeysModal = function () {
            state.passkeyRegisterRelayCallback = null;
            m.close();
        };
        m.modal.querySelector('[data-act="close"]').addEventListener('click', closePasskeysModal);
        m.modal.querySelector('[data-act="done"]').addEventListener('click', closePasskeysModal);

        if (busy) {
            state.passkeyRegisterRelayCallback = {
                resolve: function (res) {
                    if (m.isClosed()) { return; }
                    busy = false;
                    if (res && Array.isArray(res.passkeys)) {
                        passkeyList = res.passkeys;
                        syncProfilePasskeyCount(passkeyList.length);
                    } else if (res && res.passkey && res.passkey.id) {
                        passkeyList = [res.passkey].concat(passkeyList.filter(function (x) { return x && x.id !== res.passkey.id; }));
                        syncProfilePasskeyCount(passkeyList.length);
                    }
                    showToast('Passkey saved for ' + profName + '.', 'success');
                    renderPasskeysModal();
                },
                reject: function (err) {
                    if (m.isClosed()) { return; }
                    busy = false;
                    formErr = (err && err.cancelled) ? '' : ((err && err.message) || 'Could not register passkey.');
                    renderPasskeysModal();
                }
            };
            if (typeof ensureDesktopAuthPollTimer === 'function') {
                ensureDesktopAuthPollTimer();
            }
        }

        function syncProfilePasskeyCount(nextCount) {
            if (state.activeProfile && state.activeProfile.id === profileId) {
                state.activeProfile.passkeyCount = nextCount;
                saveActiveProfileState(state.activeProfile, false);
            }
            if (state.config && Array.isArray(state.config.profiles)) {
                for (var i = 0; i < state.config.profiles.length; i++) {
                    if (state.config.profiles[i] && state.config.profiles[i].id === profileId) {
                        state.config.profiles[i].passkeyCount = nextCount;
                        break;
                    }
                }
            }
            var rowDescEl = document.querySelector('[data-bfx-synth-row="passkeys"] .bfx-prefs-feature-desc');
            var canShowCount = (typeof isWebAuthnSecureContext === 'function' && isWebAuthnSecureContext())
                || (typeof canUsePasskeyExternalBrowserRelay === 'function' && canUsePasskeyExternalBrowserRelay());
            if (rowDescEl && canShowCount) {
                rowDescEl.textContent = nextCount > 0
                    ? (nextCount + (nextCount === 1 ? ' saved passkey' : ' saved passkeys') + ' · Face ID, Touch ID, Windows Hello & security keys')
                    : 'Sign in with Face ID, Touch ID, Windows Hello, or a hardware key';
            }
        }

        function formatPkDate(isoStr) {
            if (!isoStr) {
                return 'Never used';
            }
            var rel = typeof formatRelativePast === 'function' ? formatRelativePast(isoStr) : '';
            if (rel) {
                return rel;
            }
            try {
                return new Date(isoStr).toLocaleDateString();
            } catch (e) {
                return '';
            }
        }

        function renderPasskeysModal() {
            if (m.isClosed() || !bodyEl) {
                return;
            }
            if (loading) {
                bodyEl.innerHTML = '<div class="bfx-sub-state"><span class="streamflix-inline-spinner"></span><span>Loading passkeys…</span></div>';
                return;
            }
            if (errMsg) {
                bodyEl.innerHTML = '<div class="bfx-sub-state is-error"><span>' + escapeHtml(errMsg) + '</span></div>';
                return;
            }

            var usingRelay = typeof canUsePasskeyExternalBrowserRelay === 'function' && canUsePasskeyExternalBrowserRelay();
            var inWebViewNoRelay = typeof isNativeWebViewHost === 'function' && isNativeWebViewHost() && !usingRelay;
            var browserReady = typeof isPasskeyBrowserSupported === 'function' && isPasskeyBrowserSupported();
            var secureCtx = usingRelay
                ? (typeof isWebAuthnSecureApiOrigin === 'function' && isWebAuthnSecureApiOrigin())
                : (typeof isWebAuthnSecureContext === 'function' && isWebAuthnSecureContext());
            var canRegister = originSupported && browserReady && passkeyList.length < maxPerProfile;

            var noticeHtml = '';
            if (!secureCtx || !originSupported) {
                noticeHtml = '<div class="bfx-passkey-notice is-warn">'
                    + '<strong>HTTPS Required:</strong> Passkeys require an <code>https://</code> domain (or <code>http://localhost</code>). '
                    + 'Open ' + escapeHtml(getBrandName()) + ' over HTTPS to add a passkey on this device.'
                    + '</div>';
            } else if (inWebViewNoRelay) {
                noticeHtml = '<div class="bfx-passkey-notice is-warn">'
                    + '<strong>Embedded WebView Not Supported:</strong> This app view cannot open your system browser for passkeys. '
                    + 'Open ' + escapeHtml(getBrandName()) + ' directly in Chrome, Safari, Firefox, or Edge to add a passkey.'
                    + '</div>';
            } else if (!browserReady) {
                noticeHtml = '<div class="bfx-passkey-notice is-warn">'
                    + '<strong>Browser Not Supported:</strong> This browser or WebView does not expose WebAuthn passkeys.'
                    + '</div>';
            }

            var listHtml = passkeyList.length
                ? ('<div class="bfx-passkey-list">'
                    + passkeyList.map(function (pk) {
                        var createdTxt = pk.createdAtUtc ? ('Added ' + formatPkDate(pk.createdAtUtc)) : '';
                        var usedTxt = pk.lastUsedAtUtc ? ('Last used ' + formatPkDate(pk.lastUsedAtUtc)) : 'Never used yet';
                        var metaParts = [createdTxt, usedTxt, pk.rpId ? ('Domain: ' + pk.rpId) : ''].filter(Boolean);
                        return ''
                            + '<div class="bfx-passkey-item" data-pk-id="' + escapeHtml(pk.id) + '">'
                            + '  <div class="bfx-passkey-item-ico">' + icon('passkey') + '</div>'
                            + '  <div class="bfx-passkey-item-main">'
                            + '    <div class="bfx-passkey-item-title">' + escapeHtml(pk.label || 'Passkey') + '</div>'
                            + '    <div class="bfx-passkey-item-meta">' + escapeHtml(metaParts.join(' · ')) + '</div>'
                            + '  </div>'
                            + '  <button type="button" class="streamflix-ghost-btn bfx-passkey-rm-btn" data-pk-remove="' + escapeHtml(pk.id) + '"' + (busy ? ' disabled' : '') + '>Remove</button>'
                            + '</div>';
                    }).join('')
                    + '</div>')
                : '<div class="bfx-passkey-empty">No passkeys saved for <strong>' + escapeHtml(profName) + '</strong> yet.</div>';

            var defaultLbl = typeof detectDefaultPasskeyDeviceLabel === 'function' ? detectDefaultPasskeyDeviceLabel() : 'This Device';
            var limitReached = passkeyList.length >= maxPerProfile;
            var addSectionHtml = ''
                + '<div class="bfx-passkey-add-card">'
                + '  <div class="bfx-passkey-add-head">'
                + '    <span class="bfx-passkey-add-title">Add Passkey</span>'
                + (rpId ? ('<span class="bfx-passkey-rp-pill">' + escapeHtml(rpId) + '</span>') : '')
                + '  </div>'
                + (limitReached
                    ? '<div class="bfx-passkey-empty" style="margin:0;">Maximum of ' + maxPerProfile + ' passkeys reached for this profile. Remove an older device to add a new one.</div>'
                    : (''
                        + '  <form class="bfx-passkey-form" id="bfx-passkey-add-form" novalidate>'
                        + '    <div class="bfx-passkey-form-row">'
                        + '      <label class="bfx-passkey-field">'
                        + '        <span>Device Name</span>'
                        + '        <input type="text" class="streamflix-login-input bfx-passkey-input" id="bfx-passkey-label-input" maxlength="48" placeholder="e.g. MacBook Touch ID, iPhone" value="' + escapeHtml(defaultLbl) + '"' + (!canRegister || busy ? ' disabled' : '') + ' />'
                        + '      </label>'
                        + (requiresPin
                            ? ('      <label class="bfx-passkey-field bfx-passkey-field-pin">'
                                + '        <span>Profile PIN</span>'
                                + '        <input type="password" class="streamflix-login-input bfx-passkey-input" id="bfx-passkey-pin-input" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="8" placeholder="Current PIN"' + (!canRegister || busy ? ' disabled' : '') + ' />'
                                + '      </label>')
                            : '')
                        + '    </div>'
                        + (formErr ? ('    <div class="bfx-passkey-err" role="alert" aria-live="assertive">' + escapeHtml(formErr) + '</div>') : '')
                        + '    <div class="bfx-passkey-form-foot">'
                        + '      <span class="bfx-passkey-hint">' + (passkeyList.length) + ' / ' + maxPerProfile + ' passkeys used'
                        + (usingRelay && busy ? ' · <button type="button" class="streamflix-link-btn" id="bfx-passkey-cancel-relay">Cancel</button>' : '')
                        + '</span>'
                        + '      <button type="submit" class="streamflix-btn-primary bfx-passkey-add-btn" id="bfx-passkey-add-submit"' + (!canRegister || busy ? ' disabled' : '') + '>'
                        + icon('passkey') + '<span>' + (busy ? (usingRelay ? 'Waiting for browser…' : 'Waiting for device…') : (usingRelay ? 'Register in Browser' : 'Register Passkey')) + '</span>'
                        + '      </button>'
                        + '    </div>'
                        + '  </form>'))
                + '</div>';

            bodyEl.innerHTML = noticeHtml + listHtml + addSectionHtml;

            var addForm = bodyEl.querySelector('#bfx-passkey-add-form');
            if (addForm) {
                addForm.addEventListener('submit', function (ev) {
                    ev.preventDefault();
                    if (busy || !canRegister) {
                        return;
                    }
                    var lblIn = addForm.querySelector('#bfx-passkey-label-input');
                    var pinIn = addForm.querySelector('#bfx-passkey-pin-input');
                    var lblVal = lblIn ? lblIn.value.trim() : '';
                    var pinVal = pinIn ? pinIn.value.trim() : '';
                    if (requiresPin && !pinVal) {
                        formErr = 'Enter your current profile PIN to register a passkey.';
                        renderPasskeysModal();
                        var retryPin = bodyEl.querySelector('#bfx-passkey-pin-input');
                        if (retryPin) { try { retryPin.focus(); } catch (eF) {} }
                        return;
                    }
                    busy = true;
                    formErr = '';
                    renderPasskeysModal();
                    registerProfilePasskey(profileId, lblVal, pinVal).then(function (res) {
                        busy = false;
                        if (res && Array.isArray(res.passkeys)) {
                            passkeyList = res.passkeys;
                            syncProfilePasskeyCount(passkeyList.length);
                        } else if (res && res.passkey && res.passkey.id) {
                            passkeyList = [res.passkey].concat(passkeyList.filter(function (x) { return x && x.id !== res.passkey.id; }));
                            syncProfilePasskeyCount(passkeyList.length);
                        }
                        showToast('Passkey saved for ' + profName + '.', 'success');
                        renderPasskeysModal();
                    }).catch(function (err) {
                        busy = false;
                        formErr = (err && err.cancelled) ? '' : ((err && err.message) || 'Could not register passkey.');
                        renderPasskeysModal();
                    });
                });
            }

            var cancelRelayBtn = bodyEl.querySelector('#bfx-passkey-cancel-relay');
            if (cancelRelayBtn) {
                cancelRelayBtn.addEventListener('click', function () {
                    if (typeof cancelPendingPasskeyRegisterRelay === 'function') {
                        cancelPendingPasskeyRegisterRelay();
                    }
                    busy = false;
                    formErr = '';
                    renderPasskeysModal();
                });
            }

            Array.prototype.forEach.call(bodyEl.querySelectorAll('[data-pk-remove]'), function (rmBtn) {
                rmBtn.addEventListener('click', function () {
                    if (busy) {
                        return;
                    }
                    var targetId = rmBtn.getAttribute('data-pk-remove') || '';
                    if (!targetId) {
                        return;
                    }
                    var targetItem = passkeyList.filter(function (x) { return x && x.id === targetId; })[0];
                    confirmDialog({
                        title: 'Remove Passkey?',
                        message: 'Remove "' + ((targetItem && targetItem.label) || 'this passkey') + '"? This device will no longer be able to sign in with it.',
                        confirmText: 'Remove Passkey',
                        danger: true
                    }).then(function (ok) {
                        if (!ok || m.isClosed()) {
                            return;
                        }
                        busy = true;
                        formErr = '';
                        renderPasskeysModal();
                        apiFetch('/StreamFlix/Passkeys/Revoke', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ credentialId: targetId, profileId: profileId })
                        }).then(function (res) {
                            busy = false;
                            if (res && Array.isArray(res.passkeys)) {
                                passkeyList = res.passkeys;
                            } else {
                                passkeyList = passkeyList.filter(function (x) { return x && x.id !== targetId; });
                            }
                            syncProfilePasskeyCount(passkeyList.length);
                            showToast('Passkey removed.', 'success');
                            renderPasskeysModal();
                        }).catch(function (err) {
                            busy = false;
                            formErr = (err && err.message) || 'Could not remove passkey.';
                            renderPasskeysModal();
                        });
                    });
                });
            });
        }

        renderPasskeysModal();
        apiFetch('/StreamFlix/Passkeys?profileId=' + encodeURIComponent(profileId))
            .then(function (res) {
                if (m.isClosed()) { return; }
                loading = false;
                passkeyList = (res && Array.isArray(res.passkeys)) ? res.passkeys : [];
                originSupported = Boolean(res && res.originSupported);
                rpId = (res && res.rpId) ? String(res.rpId) : '';
                requiresPin = Boolean(res && res.requiresPin);
                if (res && typeof res.maxPerProfile === 'number' && res.maxPerProfile > 0) {
                    maxPerProfile = res.maxPerProfile;
                }
                syncProfilePasskeyCount(passkeyList.length);
                renderPasskeysModal();
            })
            .catch(function (err) {
                if (m.isClosed()) { return; }
                loading = false;
                errMsg = (err && err.message) || 'Could not load passkeys.';
                renderPasskeysModal();
            });
    }
