/* StreamFlix Client (14/14) — Lifecycle Bootstrap, Device Detection & Spatial D-Pad Navigation */
    /* ----------------------------------------------------------------------
       8. Bootstrap & Event-Driven Lifecycle (no fixed-rate polling)
       ---------------------------------------------------------------------- */
    var configFetchInFlight = null;
    var configFetchSeq = 0;
    var lastConfigFetchAt = 0;

    function dismissStreamFlixBootCurtain() {
        try {
            if (typeof bootCurtainHoldTimer !== 'undefined' && bootCurtainHoldTimer) {
                clearTimeout(bootCurtainHoldTimer);
                bootCurtainHoldTimer = null;
            }
            if (document.documentElement && document.documentElement.getAttribute('data-sf-ready') !== '1') {
                document.documentElement.setAttribute('data-sf-ready', '1');
            }
            var curtain = document.getElementById('sf-boot-curtain');
            // Always auto-dismiss normal boot curtains AND late timeout watchdogs once ClientScript initializes;
            // only keep an explicit ?sf_admin_recovery=1 admin recovery dialog open.
            if (curtain && curtain.getAttribute('data-sf-explicit-recovery') !== '1') {
                curtain.classList.add('sf-curtain-done');
                curtain.style.pointerEvents = 'none';
                curtain.style.opacity = '0';
                setTimeout(function () {
                    if (curtain.parentNode && curtain.getAttribute('data-sf-explicit-recovery') !== '1') {
                        curtain.parentNode.removeChild(curtain);
                    }
                }, 240);
            }
        } catch (eCur) {}
    }

    // Keep the boot curtain up until the Home hub mounts so there is no blank frame or native spinner flash.
    // Anchored to navigation start (<= 5s, strictly below the 6.5s BootGuard watchdog) so SF-BOOT-001 never fires falsely.
    var BOOT_CURTAIN_MAX_HOLD_MS = 5000;
    var bootCurtainFirstSeenAt = 0;
    var bootCurtainHoldTimer = null;
    function shouldHoldBootCurtain() {
        var curtain = document.getElementById('sf-boot-curtain');
        if (!curtain
            || curtain.getAttribute('data-sf-deadman-mounted') === '1'
            || curtain.getAttribute('data-sf-explicit-recovery') === '1'
            || !state.activeProfile || !state.activeProfile.accessToken || !state.activeProfile.jellyfinUserId
            || !state.cinemaHubEnabled || !hasHouseholdAccess()
            || !isOnHomeRoute() || isGateOpen()
            || document.getElementById('streamflix-cinema-hub')
            || document.getElementById('bfx-bedtime-lock-overlay')) {
            return false;
        }
        var now = Date.now();
        bootCurtainFirstSeenAt = bootCurtainFirstSeenAt || now;
        var elapsed = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
            ? Math.max(0, performance.now())
            : (now - bootCurtainFirstSeenAt);
        var remaining = Math.ceil(BOOT_CURTAIN_MAX_HOLD_MS - elapsed);
        if (remaining <= 0) {
            return false;
        }
        if (!bootCurtainHoldTimer) {
            bootCurtainHoldTimer = setTimeout(function () {
                bootCurtainHoldTimer = null;
                dismissStreamFlixBootCurtain();
            }, remaining);
        }
        return true;
    }

    function teardownStreamFlixUi() {
        dismissStreamFlixBootCurtain();
        try {
            clearUserPreferencesEnhancements();
        } catch (ePref) {}
        try {
            if (typeof stopHeroVideoPreview === 'function') {
                stopHeroVideoPreview(false);
            }
            if (typeof stopTvPairSignInPolling === 'function') {
                stopTvPairSignInPolling();
            }
            if (typeof stopTvQuickConnectPolling === 'function') {
                stopTvQuickConnectPolling();
            }
            if (typeof stopWatchPartySyncEngine === 'function') {
                stopWatchPartySyncEngine();
            }
            if (typeof hideOsdUpNextCard === 'function') {
                hideOsdUpNextCard();
            }
            if (typeof hideOsdPaused === 'function') {
                hideOsdPaused();
            }
            if (state.heroTimer) {
                clearInterval(state.heroTimer);
                state.heroTimer = null;
            }
            if (document.documentElement) {
                document.documentElement.classList.remove('bfx-active-html', 'bfx-in-video', 'bfx-native-exo-playing');
                document.documentElement.removeAttribute('data-bfx-sub-size');
                document.documentElement.removeAttribute('data-bfx-sub-color');
                document.documentElement.removeAttribute('data-bfx-sub-bg');
                document.documentElement.removeAttribute('data-bfx-sub-pos');
            }
            if (document.body) {
                [
                    'bfx-active',
                    'bfx-native-exo-playing',
                    'bfx-native-shell',
                    'bfx-html5-video-surface',
                    'streamflix-osd-paused-on',
                    'streamflix-gate-locked',
                    'streamflix-hub-filtered',
                    'streamflix-hub-active',
                    'streamflix-modal-open',
                    'streamflix-on-home',
                    'streamflix-on-details-page',
                    'streamflix-scrolled',
                    'bfx-admin-route',
                    'bfx-dashboard-theme',
                    'bfx-dashboard-plugin-page',
                    'bfx-classic-home',
                    'bfx-settings-route',
                    'bfx-settings-subpage',
                    'bfx-settings-offset-header',
                    'bfx-server-select-route',
                    'bfx-kids-mode',
                    'bfx-tv-mode',
                    'bfx-cast-probing',
                    'bfx-remote-cast-bar-open'
                ].forEach(function (cls) {
                    document.body.classList.remove(cls);
                });
            }
            if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
                stopStreamFlixAudioMiniPlayer();
            }
            if (typeof clearRemoteCastTarget === 'function') {
                clearRemoteCastTarget(true);
            }
            if (typeof closeEmbeddedStreamFlixSettingsModal === 'function') {
                closeEmbeddedStreamFlixSettingsModal(true);
            }
            if (typeof state.activeBookReaderClose === 'function') {
                try { state.activeBookReaderClose(); } catch (eTearBr) {}
                state.activeBookReaderClose = null;
            }
            if (typeof state.activeLightboxClose === 'function') {
                try { state.activeLightboxClose(); } catch (eTearLb) {}
                state.activeLightboxClose = null;
            }
            state.embeddedAdminModalOpen = false;
            if (document.body) {
                document.body.removeAttribute('data-bfx-preset');
                document.body.removeAttribute('data-bfx-dash-preset');
                document.body.removeAttribute('data-bfx-density');
                document.body.removeAttribute('data-bfx-ui-size');
                document.body.removeAttribute('data-bfx-lang');
            }
            [
                '#streamflix-overlay-root',
                '#streamflix-overlay-root-closing',
                '#streamflix-cinema-hub',
                '#streamflix-header-profile-btn',
                '#streamflix-header-bell-btn',
                '#streamflix-account-dropdown',
                '#streamflix-notif-dropdown',
                '#bfx-exit-kids-btn',
                '#bfx-kids-brand-pill',
                '#bfx-bedtime-lock-overlay',
                '#bfx-embedded-admin-modal',
                '#bfx-dash-quickbar',
                '#bfx-fixed-corner-brand',
                '#streamflix-mobile-dock',
                '#streamflix-playback-loader',
                '#bfx-wp-osd-banner',
                '#bfx-wp-autoplay-unlock',
                '#streamflix-osd-skip-pill',
                '#streamflix-osd-upnext',
                '#streamflix-osd-paused',
                '#streamflix-osd-flash',
                '#bfx-osd-trickplay',
                '#bfx-audio-miniplayer',
                '#streamflix-remote-cast-bar',
                '#bfx-audio-engine',
                '#bfx-net-status-pill',
                '#bfx-server-select-bar',
                '#bfx-touch-select-backdrop'
            ].forEach(function (sel) {
                var el = document.querySelector(sel);
                if (el && el.parentNode) {
                    el.parentNode.removeChild(el);
                }
            });
            Array.prototype.forEach.call(document.querySelectorAll('.streamflix-modal-backdrop'), function (mEl) {
                if (mEl && mEl.parentNode) {
                    mEl.parentNode.removeChild(mEl);
                }
            });
            Array.prototype.forEach.call(document.querySelectorAll('[data-streamflix-corner-brand="true"]'), function (bEl) {
                bEl.removeAttribute('data-streamflix-corner-brand');
            });
            // Live enableStreamFlixUi toggles keep styles loaded so a later re-enable renders without a reload.
            if (state.pluginDisabled || isNativeUiFallbackRequested()) {
                Array.prototype.forEach.call(document.querySelectorAll('link[href*="/StreamFlix/ClientStyles"]'), function (lnk) {
                    lnk.disabled = true;
                });
            }
        } catch (eTd) {}
    }

    var swSkewCheckRan = false;
    var netStatusHideTimer = null;
    var netRetryTimer = null;
    var netOfflineActive = false;
    var netListenersBound = false;

    function renderNetworkConnectivityPill(mode) {
        if (!document.body || state.pluginDisabled || isAdminConfigRoute()) {
            return;
        }
        if (netStatusHideTimer) {
            clearTimeout(netStatusHideTimer);
            netStatusHideTimer = null;
        }
        var pill = document.getElementById('bfx-net-status-pill');
        if (!mode) {
            if (pill && pill.parentNode) {
                pill.parentNode.removeChild(pill);
            }
            return;
        }
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'bfx-net-status-pill';
            pill.setAttribute('role', 'status');
            pill.setAttribute('aria-live', 'polite');
            document.body.appendChild(pill);
        }
        if (mode === 'offline') {
            pill.className = 'bfx-net-pill is-offline';
            pill.innerHTML = '<span class="bfx-net-dot"></span><span>Connection lost — reconnecting…</span>';
        } else if (mode === 'online') {
            pill.className = 'bfx-net-pill is-online';
            pill.innerHTML = '<span class="bfx-net-dot"></span><span>Back online</span>';
            netStatusHideTimer = setTimeout(function () {
                netStatusHideTimer = null;
                renderNetworkConnectivityPill('');
            }, 1800);
        } else if (mode === 'update') {
            pill.className = 'bfx-net-pill is-update';
            pill.innerHTML = '<span class="bfx-net-dot"></span><span>StreamFlix updated — reloading…</span>';
        }
    }

    function setNetworkOfflineState(isOffline) {
        if (isOffline) {
            if (!netOfflineActive) {
                netOfflineActive = true;
                renderNetworkConnectivityPill('offline');
            }
            if (!netRetryTimer) {
                netRetryTimer = setTimeout(function () {
                    netRetryTimer = null;
                    if (netOfflineActive && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
                        fetchPublicConfig();
                    }
                }, 6000);
            }
            return;
        }
        if (netRetryTimer) {
            clearTimeout(netRetryTimer);
            netRetryTimer = null;
        }
        if (netOfflineActive) {
            netOfflineActive = false;
            renderNetworkConnectivityPill('online');
            if (state.activeProfile && typeof loadCinemaHubData === 'function') {
                loadCinemaHubData(false);
            }
        }
    }

    function bindNetworkConnectivityListenersOnce() {
        if (netListenersBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
            return;
        }
        netListenersBound = true;
        window.addEventListener('offline', function () {
            setNetworkOfflineState(true);
        });
        window.addEventListener('online', function () {
            fetchPublicConfig();
        });
    }

    function flushStaleServiceWorkerAndBundleCaches(targetAssetVer) {
        var jobs = [];
        try {
            if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === 'function') {
                jobs.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
                    return Promise.all((regs || []).map(function (reg) {
                        try { return reg.update(); } catch (eUp) { return null; }
                    }));
                }).catch(function () {}));
            }
        } catch (eSw) {}
        try {
            if (typeof window !== 'undefined' && window.caches && typeof window.caches.keys === 'function') {
                jobs.push(window.caches.keys().then(function (cacheNames) {
                    return Promise.all((cacheNames || []).map(function (cName) {
                        return window.caches.open(cName).then(function (cache) {
                            return cache.keys().then(function (reqs) {
                                return Promise.all((reqs || []).map(function (req) {
                                    var u = String((req && req.url) || '');
                                    if (u.indexOf('/StreamFlix/ClientScript') !== -1
                                        || u.indexOf('/StreamFlix/ClientStyles') !== -1
                                        || u.indexOf('/StreamFlix/BootGuard') !== -1
                                        || /\/web\/index\.html(\?|$)/i.test(u)) {
                                        return cache.delete(req);
                                    }
                                    return false;
                                }));
                            });
                        }).catch(function () {});
                    }));
                }).catch(function () {}));
            }
        } catch (eCa) {}
        var fetchFn = nativeFetch || (typeof window !== 'undefined' && window.fetch);
        if (typeof fetchFn === 'function') {
            var q = encodeURIComponent(targetAssetVer || VERSION);
            jobs.push(fetchFn(apiBase() + '/StreamFlix/ClientScript?v=' + q, { cache: 'reload' }).catch(function () {}));
            jobs.push(fetchFn(apiBase() + '/StreamFlix/ClientStyles?v=' + q, { cache: 'reload' }).catch(function () {}));
        }
        return Promise.all(jobs);
    }

    function checkServiceWorkerVersionSkew(serverCfg) {
        if (!serverCfg || typeof serverCfg !== 'object') {
            return;
        }
        var srvVer = String(serverCfg.version || '').trim();
        var srvAsset = String(serverCfg.assetVersion || '').trim();
        if (!state.initialAssetVersion && srvAsset) {
            state.initialAssetVersion = srvAsset;
        }
        var versionMismatch = Boolean(srvVer && srvVer !== '0.0.0' && srvVer !== VERSION);
        var liveAssetChanged = Boolean(state.initialAssetVersion && srvAsset && srvAsset !== state.initialAssetVersion);
        if (!versionMismatch && !liveAssetChanged) {
            return;
        }
        var skewKey = srvVer + '|' + srvAsset;
        var skewMarked = false;
        try {
            if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('streamflix_sw_bust_v1') === skewKey) {
                return;
            }
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('streamflix_sw_bust_v1', skewKey);
                skewMarked = true;
            }
        } catch (eSs) {
            if (swSkewCheckRan) {
                return;
            }
        }
        swSkewCheckRan = true;
        flushStaleServiceWorkerAndBundleCaches(srvAsset || srvVer).then(function () {
            // Without a persisted reload marker (opaque/blocked storage) a reload could loop forever.
            if (isAdminConfigRoute() || !skewMarked || !isLocalStoragePersistent()) {
                return;
            }
            if (isVideoPlayerActive()) {
                state.pendingVersionReload = true;
                return;
            }
            renderNetworkConnectivityPill('update');
            setTimeout(function () {
                try {
                    if (window.location && typeof window.location.reload === 'function') {
                        window.location.reload();
                    }
                } catch (eRel) {}
            }, 180);
        });
    }

    function invalidateInFlightPublicConfig() {
        configFetchSeq++;
        configFetchInFlight = null;
    }

    function runPendingVersionReload() {
        if (!state.pendingVersionReload || isVideoPlayerActive() || isAdminConfigRoute() || !isLocalStoragePersistent()) {
            return false;
        }
        state.pendingVersionReload = false;
        try {
            if (window.location && typeof window.location.reload === 'function') {
                window.location.reload();
                return true;
            }
        } catch (eDefRel) {}
        return false;
    }

    function fetchPublicConfig(forceFresh) {
        bindNetworkConnectivityListenersOnce();
        if (configFetchInFlight && !forceFresh) {
            return configFetchInFlight;
        }
        lastConfigFetchAt = Date.now();
        // Monotonic guard: an older in-flight request must never overwrite a newer forced refresh.
        var seq = ++configFetchSeq;
        var sentSessionToken = (state.googleUser && state.googleUser.token) ? state.googleUser.token : '';
        var reqPromise = apiFetch('/StreamFlix/PublicConfig').then(function (cfg) {
            if (seq !== configFetchSeq) {
                return state.config;
            }
            setNetworkOfflineState(false);
            applyConfigFromServerResponse(cfg, sentSessionToken);
            checkServiceWorkerVersionSkew(cfg);
            return state.config;
        }).catch(function (err) {
            if (seq === configFetchSeq) {
                state.configAttempted = true;
                if (err && err.status === 404) {
                    state.pluginDisabled = true;
                    try { localStorage.removeItem(CACHED_CONFIG_KEY); } catch (eRm) {}
                    teardownStreamFlixUi();
                } else if (!err || !err.status) {
                    setNetworkOfflineState(true);
                }
            }
            if (!state.config) {
                state.config = DEFAULT_CONFIG;
            }
            return state.config;
        }).then(function (cfg) {
            if (configFetchInFlight === reqPromise) {
                configFetchInFlight = null;
            }
            return cfg;
        });
        configFetchInFlight = reqPromise;
        return reqPromise;
    }

    function verifyActiveJellyfinSessionOnce() {
        if (state.sessionVerifiedOnce || state.activatingProfileId || !state.activeProfile || !state.activeProfile.accessToken || !state.activeProfile.jellyfinUserId) {
            return;
        }
        state.sessionVerifiedOnce = true;

        var uid = state.activeProfile.jellyfinUserId;
        var token = state.activeProfile.accessToken;
        var authHeader = getEmbyAuthHeader(token);
        var fetchFn = nativeFetch || window.fetch;
        var isSameActiveProfile = function () {
            return Boolean(state.activeProfile
                && normalizeGuid(state.activeProfile.jellyfinUserId) === normalizeGuid(uid)
                && state.activeProfile.accessToken === token);
        };
        fetchFn(apiBase() + '/Users/' + encodeURIComponent(uid), {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'Authorization': authHeader,
                'X-Emby-Token': token,
                'X-Emby-Authorization': authHeader
            },
            cache: 'no-store'
        }).then(function (res) {
            if (!isSameActiveProfile()) {
                return null;
            }
            if (res.status === 401) {
                clearActiveProfileState(false);
                scheduleLifecycleTick(0);
                return null;
            }
            if (!res.ok) {
                return null;
            }
            return res.json();
        }).then(function (userDto) {
            if (userDto && isSameActiveProfile()) {
                var pol = userDto.Policy || userDto.policy;
                if (pol && (pol.IsAdministrator === true || pol.isAdministrator === true) && !isGuestPassSession()) {
                    saveAdminAuth({
                        userId: state.activeProfile.jellyfinUserId,
                        userName: userDto.Name || userDto.name || state.activeProfile.jellyfinUsername || 'Administrator',
                        accessToken: state.activeProfile.accessToken,
                        serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                        user: userDto
                    });
                }
                applyJellyfinServerCredentials({
                    serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                    userId: state.activeProfile.jellyfinUserId,
                    accessToken: state.activeProfile.accessToken,
                    user: userDto
                });
            }
        }).catch(function () {});
    }

    function isOnJellyfinLoginPage() {
        return (window.location.hash || '').toLowerCase().indexOf('login') !== -1
            || Boolean(document.querySelector('#loginPage:not(.hide)'));
    }

    // Multi-server clients: once the active ApiClient points at another Jellyfin server, drop every StreamFlix
    // session, profile, admin token and cache bound to the previous server before any route/gate logic runs.
    var switchedServerResetFor = '';
    function resetStateForSwitchedJellyfinServer() {
        var clientSid = normalizeGuid(getApiClientNativeServerId(window.ApiClient));
        var boundSid = normalizeGuid((state.activeProfile && state.activeProfile.serverId)
            || (state.adminAuth && state.adminAuth.serverId)
            || (state.config && state.config.serverId));
        if (!clientSid || !boundSid || clientSid === boundSid || switchedServerResetFor === clientSid) {
            return false;
        }
        switchedServerResetFor = clientSid;
        clearHouseholdSession(); // also clears adminAuth
        clearActiveProfileState(true);
        clearShowcaseAndMediaCaches();
        clearKidsExitSession();
        try {
            localStorage.removeItem(CACHED_CONFIG_KEY);
        } catch (eCache) {}
        state.config = DEFAULT_CONFIG;
        state.sessionVerifiedOnce = false;
        state.configFresh = false;
        state.configAttempted = false;
        fetchPublicConfig().then(function () {
            scheduleLifecycleTick(0);
        }).catch(function () {});
        return true;
    }

    function evaluateAuthAndProfileGate() {
        if (!isStreamFlixRuntimeEnabled()) {
            teardownStreamFlixUi();
            return;
        }
        if (isJellyfinStartupWizardRoute()) {
            state.wizardExitConfigRefreshed = false;
            teardownStreamFlixUi();
            var wizNow = Date.now();
            if (!state.lastWizardConfigPollAt || (wizNow - state.lastWizardConfigPollAt) >= 2500) {
                state.lastWizardConfigPollAt = wizNow;
                fetchPublicConfig().then(function () {
                    scheduleLifecycleTick(0);
                }).catch(function () {});
            }
            return;
        }
        if (state.config && state.config.startupWizardPending === true && !state.wizardExitConfigRefreshed) {
            state.wizardExitConfigRefreshed = true;
            fetchPublicConfig().then(function () {
                scheduleLifecycleTick(0);
            }).catch(function () {});
        }

        if (document.documentElement) {
            document.documentElement.classList.add('bfx-active-html');
        }
        if (document.body) {
            document.body.classList.add('bfx-active');
        }
        if (!shouldHoldBootCurtain()) {
            dismissStreamFlixBootCurtain();
        }

        installJellyfin12FetchInterceptor();
        patchJellyfinApiClientMethods();
        fixBrokenJellyfinRoutes();

        if (state.verifyingGoogle || state.activatingProfileId || state.desktopRelayTabClosed) {
            return;
        }

        ensureHeaderWidgets();
        if (runPendingVersionReload()) {
            return;
        }

        if (state.embeddedAdminModalOpen) {
            transitionAppPhase(APP_PHASES.EMBEDDED_ADMIN);
            return;
        }

        var onServerSelect = isServerSelectionRoute();
        var kidsBlockedOnServerSelect = onServerSelect && isKidsProfileActive() && !getValidKidsExitSession();
        if (onServerSelect && !kidsBlockedOnServerSelect) {
            transitionAppPhase(APP_PHASES.SERVER_SELECT);
            clearUserPreferencesEnhancements();
            if (state.accountDropdownOpen) {
                closeAccountDropdown();
            }
            stopTvPairSignInPolling();
            stopTvQuickConnectPolling();
            stopHeroVideoPreview(false);
            if (isGateOpen()) {
                closeOverlayGate();
            }
            var existingHubOnServerSelect = document.getElementById('streamflix-cinema-hub');
            if (existingHubOnServerSelect) {
                existingHubOnServerSelect.style.display = 'none';
            }
            if (document.body) {
                document.body.classList.remove('streamflix-hub-filtered', 'streamflix-hub-active');
                document.body.classList.add('bfx-server-select-route');
            }
            enhanceServerSelectionPage();
            return;
        }
        if (document.body && document.body.classList.contains('bfx-server-select-route')) {
            document.body.classList.remove('bfx-server-select-route');
            clearServerSelectionEnhancements();
        }

        if (resetStateForSwitchedJellyfinServer()) {
            return;
        }

        if (isAdminConfigRoute()) {
            state.wasOnAdminRoute = true;
            transitionAppPhase(APP_PHASES.ADMIN_ROUTE);
            if (typeof removeBedtimeLockOverlay === 'function') {
                removeBedtimeLockOverlay();
            }
            clearUserPreferencesEnhancements();
            var existingHubOnAdmin = document.getElementById('streamflix-cinema-hub');
            if (existingHubOnAdmin) {
                existingHubOnAdmin.style.display = 'none';
            }
            if (document.body) {
                document.body.classList.remove('streamflix-hub-filtered', 'streamflix-hub-active');
            }
            if (isGuestPassSession()) {
                window.location.hash = '#/home';
                return;
            }
            if (state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId) {
                var admUnderlying = typeof getUnderlyingApiClientAuth === 'function' ? getUnderlyingApiClientAuth() : null;
                if (!admUnderlying || !admUnderlying.loggedIn || normalizeGuid(admUnderlying.userId) !== normalizeGuid(state.adminAuth.userId) || admUnderlying.accessToken !== state.adminAuth.accessToken) {
                    applyJellyfinServerCredentials({
                        serverId: state.adminAuth.serverId || (state.config && state.config.serverId),
                        userId: state.adminAuth.userId,
                        accessToken: state.adminAuth.accessToken,
                        user: state.adminAuth.user || null
                    });
                }
            } else if (state.activeProfile && state.activeProfile.isAdmin && state.activeProfile.accessToken && state.activeProfile.jellyfinUserId) {
                saveAdminAuth({
                    userId: state.activeProfile.jellyfinUserId,
                    userName: state.activeProfile.jellyfinUsername || state.activeProfile.name || 'Administrator',
                    accessToken: state.activeProfile.accessToken,
                    serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                    user: state.activeProfile.user || null
                });
                applyJellyfinServerCredentials({
                    serverId: state.adminAuth.serverId || (state.config && state.config.serverId),
                    userId: state.adminAuth.userId,
                    accessToken: state.adminAuth.accessToken,
                    user: state.adminAuth.user || null
                });
            } else if (isProfileManagementAdmin()
                && typeof isCurrentJellyfinClientAdmin === 'function'
                && !isCurrentJellyfinClientAdmin()
                && (!state.lastAutoAdminElevateAt || Date.now() - state.lastAutoAdminElevateAt > 8000)) {
                state.lastAutoAdminElevateAt = Date.now();
                openStreamFlixAdminRoute(window.location.hash || '#/dashboard');
                return;
            } else if (state.configFresh
                && !(typeof isCurrentJellyfinClientAdmin === 'function' && isCurrentJellyfinClientAdmin())
                && !isProfileManagementAdmin()) {
                showToast('Switch to an Administrator profile first to open the Server Dashboard.', 'error');
                window.location.hash = '#/home';
                return;
            }
            if (isGateOpen() && !isUserProtectedOverlayPhase() && hasHouseholdAccess() && getActiveToken()) {
                closeOverlayGate();
            }
            return;
        }

        // Bug fix: when returning from Dashboard / Plugin Settings to Home on a non-admin profile,
        // immediately restore the active profile's Jellyfin credentials so the tab doesn't stay logged in as Admin.
        if (state.wasOnAdminRoute) {
            state.wasOnAdminRoute = false;
            if (state.activeProfile && state.activeProfile.accessToken && state.activeProfile.jellyfinUserId) {
                applyJellyfinServerCredentials({
                    serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                    userId: state.activeProfile.jellyfinUserId,
                    accessToken: state.activeProfile.accessToken,
                    user: null
                });
            }
        }

        var hashHasLogin = (window.location.hash || '').toLowerCase().indexOf('login') !== -1;

        if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
            state.explicitPickerOpen = false;
            state.openedDirectlyToManage = false;
            if (!hasHouseholdAccess()) {
                if (typeof removeBedtimeLockOverlay === 'function') {
                    removeBedtimeLockOverlay();
                }
                clearUserPreferencesEnhancements();
            }
            var hasPendingOidc = typeof loadPendingOidcFlow === 'function' && Boolean(loadPendingOidcFlow());
            transitionAppPhase(hasPendingOidc ? APP_PHASES.OIDC_PENDING : APP_PHASES.AUTH_REQUIRED);
            var stage = document.getElementById('streamflix-stage');
            var view = stage ? String(stage.getAttribute('data-view') || '') : '';
            var validAuthView = !state.configAttempted
                ? (view === 'loading')
                : (view.indexOf('auth') === 0 || view === 'setup');
            if (!isGateOpen() || !validAuthView) {
                renderGoogleAuthGate();
            }
            return;
        }
        // If upgrading from v5/v6.3, re-activate the previously selected profile on the server so it gets a fresh token
        if (!state.activeProfile && state.legacyProfileToMigrate && getProfiles().length > 0 && !state.explicitPickerOpen) {
            var migTarget = findProfileById(state.legacyProfileToMigrate.id);
            state.legacyProfileToMigrate = null;
            if (migTarget && !migTarget.hasPin && !(migTarget.googleLocked && !migTarget.googleLockSatisfied)) {
                activateServerProfile(migTarget, '').catch(function () {
                    renderProfilePickerGate();
                });
                return;
            }
        }

        // Sync display properties from the server profile, re-activating cleanly if it's been re-linked
        if (state.activeProfile && state.activeProfile.id && state.configFresh) {
            var sp = findProfileById(state.activeProfile.id);
            if (!sp && getProfiles().length > 0) {
                // The active profile was deleted on another device
                clearActiveProfileState(true);
            } else if (sp) {
                state.activeProfile.name = sp.name || state.activeProfile.name;
                state.activeProfile.color = sp.color || state.activeProfile.color;
                state.activeProfile.icon = sp.icon || state.activeProfile.icon;
                state.activeProfile.isKids = Boolean(sp.isKids);
                state.activeProfile.kidsExitPinRequired = sp.kidsExitPinRequired !== false;
                state.activeProfile.isAdmin = Boolean(sp.isAdmin);
                state.activeProfile.autoplayNextEpisode = sp.autoplayNextEpisode !== false;
                state.activeProfile.autoplayPreviews = sp.autoplayPreviews !== false;
                state.activeProfile.autoSkipIntroMode = sp.autoSkipIntroMode || state.activeProfile.autoSkipIntroMode || 'off';
                state.activeProfile.useCustomAvatarImage = Boolean(sp.useCustomAvatarImage);
                state.activeProfile.avatarImageTag = sp.avatarImageTag || '';
                state.activeProfile.avatarToken = sp.avatarToken || '';
                state.activeProfile.bedtimeStart = sp.bedtimeStart || '';
                state.activeProfile.bedtimeEnd = sp.bedtimeEnd || '';
                state.activeProfile.allowedLibraryIds = Array.isArray(sp.allowedLibraryIds) ? sp.allowedLibraryIds.slice() : [];
                state.activeProfile.seerrRequestQuota = typeof sp.seerrRequestQuota === 'number' ? sp.seerrRequestQuota : 0;
                state.activeProfile.jellyfinUsername = sp.jellyfinUsername || state.activeProfile.jellyfinUsername;
                saveSessionJson(TAB_PROFILE_KEY, state.activeProfile);
                if (!state.explicitPickerOpen
                    && !state.manageMode
                    && !isGateOpen()
                    && sp.jellyfinUserId
                    && normalizeGuid(sp.jellyfinUserId) !== normalizeGuid(state.activeProfile.jellyfinUserId)
                    && !sp.hasPin
                    && sp.googleLockSatisfied) {
                    activateServerProfile(sp, '').catch(function () {});
                    return;
                }
            }
        }

        // Guest Pass sessions are locked to a single non-admin profile: always auto-activate it instead of showing "Who's watching?".
        if (isGuestPassSession()
            && (!state.activeProfile || !state.activeProfile.id || !state.activeProfile.accessToken)
            && state.configFresh
            && !state.activatingProfileId) {
            var lockedGuestId = (state.config && state.config.lockedProfileId)
                || (state.googleUser && state.googleUser.lockedProfileId)
                || '';
            var lockedGuestProf = lockedGuestId ? findProfileById(lockedGuestId) : (getProfiles()[0] || null);
            if (lockedGuestProf) {
                activateServerProfile(lockedGuestProf, '').catch(function () {
                    handleHouseholdSessionLost();
                });
                return;
            }
        }

        if ((!state.activeProfile || !state.activeProfile.id || !state.activeProfile.accessToken)
            && state.configFresh
            && !state.explicitPickerOpen
            && !state.manageMode
            && !state.activatingProfileId
            && !(state.config && state.config.isAdmin)) {
            var isScopedJfUser = Boolean(
                (state.googleUser && (state.googleUser.authKind === 'jellyfin' || state.googleUser.authKind === 'quickconnect' || state.googleUser.authKind === 'passkey') && !state.googleUser.isAdmin)
                || (!state.googleUser
                    && state.config
                    && !(state.config.bypassLoginGateOnLan && state.config.isLocalLan)
                    && state.config.allowStandardJellyfinLogin
                    && state.config.hasAccess)
            );
            if (isScopedJfUser) {
                var scopedActivatable = getProfiles().filter(function (p) { return p && p.canActivate !== false; });
                if (scopedActivatable.length === 1 && !scopedActivatable[0].hasPin && scopedActivatable[0].googleLockSatisfied !== false) {
                    activateServerProfile(scopedActivatable[0], '').catch(function () {
                        renderProfilePickerGate();
                    });
                    return;
                }
            }
        }

        if (!state.activeProfile || !state.activeProfile.id || !state.activeProfile.accessToken || hashHasLogin) {
            if (typeof removeBedtimeLockOverlay === 'function') {
                removeBedtimeLockOverlay();
            }
            clearUserPreferencesEnhancements();
            transitionAppPhase(APP_PHASES.PICKER_REQUIRED);
            var pickerStage = document.getElementById('streamflix-stage');
            var pickerView = pickerStage && pickerStage.getAttribute('data-view');
            if (!isGateOpen() || !pickerView || pickerView.indexOf('picker') !== 0) {
                renderProfilePickerGate();
            }
            return;
        }

        if (window.ApiClient) {
            var rawSrv = window.ApiClient._serverInfo || {};
            var currentToken = rawSrv.AccessToken
                || (typeof window.ApiClient.__origAccessToken === 'function' ? window.ApiClient.__origAccessToken() : null);
            var currentUserId = rawSrv.UserId
                || (typeof window.ApiClient.__origGetCurrentUserId === 'function' ? window.ApiClient.__origGetCurrentUserId() : null);
            if (currentToken !== state.activeProfile.accessToken
                || normalizeGuid(currentUserId) !== normalizeGuid(state.activeProfile.jellyfinUserId)) {
                applyJellyfinServerCredentials({
                    serverId: state.activeProfile.serverId || state.config.serverId,
                    userId: state.activeProfile.jellyfinUserId,
                    accessToken: state.activeProfile.accessToken
                });
            }
        }

        verifyActiveJellyfinSessionOnce();
        if (typeof warmAdminAuthSilently === 'function') {
            warmAdminAuthSilently();
        }
        installGlobalCardClickInterceptor();

        // The boot-time "loading" gate has nothing left to wait for once config has been fetched and access + profile are valid.
        var bootStage = document.getElementById('streamflix-stage');
        if (isGateOpen() && state.configAttempted && bootStage && bootStage.getAttribute('data-view') === 'loading') {
            closeOverlayGate();
        }

        if (!isGateOpen()) {
            if (typeof enforceBedtimeLockOverlay === 'function' && enforceBedtimeLockOverlay()) {
                dismissStreamFlixBootCurtain();
                transitionAppPhase(APP_PHASES.BEDTIME_LOCKED);
                return;
            }
            transitionAppPhase(isVideoPlayerActive() ? APP_PHASES.VIDEO_PLAYER : APP_PHASES.HUB_BROWSE);
            ensureHeaderWidgets();
            enhanceItemDetailPage();
            enhanceLibraryListPages();
            enhanceUserPreferencesPages();
            if (isOnHomeRoute()) {
                ensureCinemaHubMounted();
            }
            if (typeof processPendingWatchPartyIfReady === 'function') {
                processPendingWatchPartyIfReady();
            }
        } else {
            transitionAppPhase(APP_PHASES.PICKER_OVERLAY);
            clearUserPreferencesEnhancements();
        }
    }

    /* Throttled scheduler: DOM mutations, routing and visibility changes trigger a tick (max ~4/s). */
    var lifecycleTimer = null;
    var lastLifecycleTickAt = 0;
    var LIFECYCLE_MIN_GAP_MS = 250;
    var lastSeenApiToken; // undefined until the first tick

    function scheduleLifecycleTick(delayMs) {
        if (lifecycleTimer) {
            return;
        }
        var sinceLast = Date.now() - lastLifecycleTickAt;
        var wait = Math.max(delayMs || 0, LIFECYCLE_MIN_GAP_MS - sinceLast, 0);
        lifecycleTimer = setTimeout(function () {
            lifecycleTimer = null;
            lastLifecycleTickAt = Date.now();
            try {
                lifecycleTick();
            } catch (e) {}
        }, wait);
    }

    function lifecycleTick() {
        // When someone signs in through Jellyfin's own login page, ask the server whether that unlocks StreamFlix
        var apiToken = null;
        try {
            apiToken = window.ApiClient && typeof window.ApiClient.accessToken === 'function' ? window.ApiClient.accessToken() : null;
        } catch (e) {}
        if (apiToken !== lastSeenApiToken) {
            var hadPrevious = lastSeenApiToken !== undefined;
            lastSeenApiToken = apiToken;
            if (hadPrevious && apiToken && !hasHouseholdAccess()) {
                fetchPublicConfig().then(function () { scheduleLifecycleTick(0); });
            }
        }

        // Periodically refresh server config (revoked sessions, profile changes on other devices, or Watch Party guest expiry)
        var configRefreshIntervalMs = (isGuestPassSession() && typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope())
            ? 25 * 1000
            : 5 * 60 * 1000;
        if (!document.hidden && Date.now() - lastConfigFetchAt > configRefreshIntervalMs && !state.verifyingGoogle && !state.activatingProfileId && !state.explicitAuthPrompt) {
            fetchPublicConfig().then(function () {
                rerenderPickerIfOpen();
                scheduleLifecycleTick(0);
            });
        }

        evaluateAuthAndProfileGate();
    }

    var OWN_UI_SELECTOR = '#streamflix-overlay-root, #streamflix-overlay-root-closing, #streamflix-cinema-hub, #streamflix-account-dropdown, #streamflix-notif-dropdown, '
        + '#streamflix-header-profile-btn, #streamflix-header-bell-btn, #bfx-exit-kids-btn, #bfx-kids-brand-pill, #bfx-bedtime-lock-overlay, #bfx-embedded-admin-modal, #bfx-server-select-bar, #streamflix-mobile-dock, #streamflix-toast-host, .streamflix-modal-backdrop, #streamflix-library-page-fallback, #bfx-hover-preview, '
        + '#streamflix-osd-episodes, #streamflix-osd-upnext, #streamflix-osd-paused, #streamflix-osd-flash, #bfx-wp-osd-banner, #bfx-wp-autoplay-unlock';

    function isOwnNode(node) {
        if (!node) {
            return false;
        }
        var el = node.nodeType === 1 ? node : node.parentNode;
        if (!el || el.nodeType !== 1) {
            return false;
        }
        var cls = String((el.getAttribute && el.getAttribute('class')) || '');
        if ((el.id && (el.id.indexOf('streamflix') === 0 || el.id.indexOf('bfx-') === 0))
            || cls.indexOf('streamflix-') !== -1
            || cls.indexOf('bfx-') !== -1) {
            return true;
        }
        return Boolean(el.closest && el.closest(OWN_UI_SELECTOR));
    }

    function isOwnMutation(mutation) {
        var doc = window.document;
        var body = doc ? doc.body : null;
        if (isOwnNode(mutation.target) && mutation.target !== body) {
            return true;
        }
        var nodes = [];
        Array.prototype.push.apply(nodes, mutation.addedNodes || []);
        Array.prototype.push.apply(nodes, mutation.removedNodes || []);
        if (!nodes.length) {
            return false;
        }
        for (var i = 0; i < nodes.length; i++) {
            if (nodes[i].nodeType === 3 && !String(nodes[i].nodeValue || '').trim()) {
                continue;
            }
            if (!isOwnNode(nodes[i])) {
                return false;
            }
        }
        return true;
    }

    function installLifecycleWatchers() {
        try { installHoverPreview(); } catch (eHover) {}
        if (window.MutationObserver && document.body) {
            var observer = new MutationObserver(function (mutations) {
                for (var i = 0; i < mutations.length; i++) {
                    if (!isOwnMutation(mutations[i])) {
                        scheduleLifecycleTick(0);
                        return;
                    }
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }

        window.addEventListener('hashchange', function () {
            try {
                fixBrokenJellyfinRoutes();
            } catch (e) {}
            if (!isOnHomeRoute() && typeof cancelSeerrDiscoverPendingUi === 'function') {
                cancelSeerrDiscoverPendingUi();
            }
            scheduleLifecycleTick(0);
        });
        window.addEventListener('popstate', function () { scheduleLifecycleTick(0); });
        window.addEventListener('pageshow', function (ev) {
            if (ev && ev.persisted && state.startingOidcRedirect) {
                state.startingOidcRedirect = false;
                if (!hasHouseholdAccess()) {
                    renderGoogleAuthGate();
                }
            }
            if (typeof pollPendingOidcFlowIfActive === 'function') {
                pollPendingOidcFlowIfActive();
            }
            if (typeof pollPendingGoogleDesktopFlowIfActive === 'function') {
                pollPendingGoogleDesktopFlowIfActive();
            }
            scheduleLifecycleTick(0);
        });
        window.addEventListener('focus', function () {
            if (typeof pollPendingOidcFlowIfActive === 'function') {
                pollPendingOidcFlowIfActive();
            }
            if (typeof pollPendingGoogleDesktopFlowIfActive === 'function') {
                pollPendingGoogleDesktopFlowIfActive();
            }
            scheduleLifecycleTick(0);
        });
        document.addEventListener('viewshow', function () { scheduleLifecycleTick(0); }, true);
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) {
                if (typeof pollPendingOidcFlowIfActive === 'function') {
                    pollPendingOidcFlowIfActive();
                }
                if (typeof pollPendingGoogleDesktopFlowIfActive === 'function') {
                    pollPendingGoogleDesktopFlowIfActive();
                }
                scheduleLifecycleTick(0);
            }
        });

        // Header turns into frosted glass once the page scrolls
        var scrollQueued = false;
        var onAnyScroll = function (ev) {
            if (scrollQueued) {
                return;
            }
            scrollQueued = true;
            (window.requestAnimationFrame || setTimeout)(function () {
                scrollQueued = false;
                var t = ev && ev.target;
                if (t && t.nodeType === 1 && t.closest && t.closest('#bfx-book-reader, #bfx-photo-lightbox, .streamflix-modal-backdrop')) {
                    return;
                }
                var y = window.pageYOffset || (document.documentElement && document.documentElement.scrollTop) || 0;
                if (t && t.nodeType === 1 && t !== document.documentElement && t !== document.body) {
                    if (t.scrollHeight - t.clientHeight < 40 || (t.classList && t.classList.contains('streamflix-carousel-track'))) {
                        return;
                    }
                    y = Math.max(y, t.scrollTop || 0);
                }
                var scrolled = y > 24;
                if (scrolled !== Boolean(state.headerScrolled)) {
                    state.headerScrolled = scrolled;
                    document.body.classList.toggle('streamflix-scrolled', scrolled);
                }
                if (state.heroVideoActive && typeof heroHardPaused === 'function' && heroHardPaused() && typeof stopHeroVideoPreview === 'function') {
                    stopHeroVideoPreview(false);
                }
            });
        };
        document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true });

        var lastPtrX = -1;
        var lastPtrY = -1;
        document.addEventListener('mousemove', function (ev) {
            if (ev.clientX === lastPtrX && ev.clientY === lastPtrY) {
                return;
            }
            lastPtrX = ev.clientX;
            lastPtrY = ev.clientY;
            if (document.body && document.body.classList.contains('bfx-dpad-nav')) {
                document.body.classList.remove('bfx-dpad-nav');
            }
        }, { passive: true });

        document.addEventListener('keydown', function (ev) {
            if (!isStreamFlixRuntimeEnabled()) {
                return;
            }
            if (isRemoteBackEvent(ev) && (osdState.episodesOpen || wpSocialUi.drawerOpen)) {
                ev.preventDefault();
                ev.stopPropagation();
                closeOsdOverlays();
                return;
            }
            if (isRemoteBackEvent(ev) && osdState.upNextVisible) {
                ev.preventDefault();
                ev.stopPropagation();
                osdState.upNextDismissedForId = normalizeGuid(osdState.info && osdState.info.Id);
                hideOsdUpNextCard();
                return;
            }
            if (isRemoteBackEvent(ev) && state.accountDropdownOpen) {
                ev.preventDefault();
                closeAccountDropdown();
                var pBtn = document.getElementById('streamflix-header-profile-btn');
                if (pBtn && isTvOrDpadActive()) {
                    try { pBtn.focus({ preventScroll: true }); } catch (e) {}
                }
                return;
            }
            if (isGateOpen() && !document.querySelector('.streamflix-modal-backdrop:not(.streamflix-modal-leave)')) {
                var gateStage = document.getElementById('streamflix-stage');
                var gateView = gateStage ? String(gateStage.getAttribute('data-view') || '') : '';
                if (isRemoteBackEvent(ev)) {
                    if (gateView === 'auth-guest' && state.guestPassExpanded) {
                        ev.preventDefault();
                        state.guestPassExpanded = false;
                        renderGoogleAuthGate();
                        return;
                    }
                    if (gateView === 'auth-admin' && state.adminLoginExpanded) {
                        ev.preventDefault();
                        state.adminLoginExpanded = false;
                        renderGoogleAuthGate();
                        return;
                    }
                    if (gateView === 'auth-tv-qc' && state.tvQuickConnectExpanded) {
                        ev.preventDefault();
                        state.tvQuickConnectExpanded = false;
                        if (typeof stopTvQuickConnectPolling === 'function') {
                            stopTvQuickConnectPolling();
                        }
                        renderGoogleAuthGate();
                        return;
                    }
                    if (gateView.indexOf('auth') === 0 && state.tvQrExpanded && !detectTvEnvironment()) {
                        ev.preventDefault();
                        state.tvQrExpanded = false;
                        if (typeof stopTvPairSignInPolling === 'function') {
                            stopTvPairSignInPolling();
                        }
                        if (typeof stopTvQuickConnectPolling === 'function') {
                            stopTvQuickConnectPolling();
                        }
                        renderGoogleAuthGate();
                        return;
                    }
                    if ((gateView.indexOf('auth') === 0 || gateView === 'setup')
                        && typeof canCancelExplicitAuthToPicker === 'function'
                        && canCancelExplicitAuthToPicker()) {
                        ev.preventDefault();
                        cancelExplicitAuthPrompt();
                        return;
                    }
                    if (gateView === 'picker-manage' && state.manageMode) {
                        ev.preventDefault();
                        state.manageMode = false;
                        renderProfilePickerGate();
                        return;
                    }
                    if (gateView === 'picker' && state.activeProfile && state.activeProfile.id && state.activeProfile.accessToken && !isOnJellyfinLoginPage()) {
                        ev.preventDefault();
                        closeOverlayGate();
                        scheduleLifecycleTick(0);
                        return;
                    }
                }
                if (gateView === 'picker' && !state.manageMode && !isGuestPassSession() && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !isEditableTarget(ev.target)) {
                    if (/^[1-9]$/.test(ev.key || '')) {
                        var quickIdx = parseInt(ev.key, 10) - 1;
                        var quickList = getProfiles();
                        if (quickList[quickIdx]) {
                            ev.preventDefault();
                            handleSelectProfile(quickList[quickIdx]);
                            return;
                        }
                    }
                }
            }
            if (isRemoteBackEvent(ev)
                && !isGateOpen()
                && !isVideoPlayerActive()
                && !document.querySelector('#bfx-book-reader, #bfx-photo-lightbox, .streamflix-modal-backdrop:not(.streamflix-modal-leave), .dialogContainer .dialog:not(.hide), .actionSheet:not(.hide)')) {
                if (isServerSelectionRoute() && document.querySelector('#selectServerPage:not(.hide)')) {
                    ev.preventDefault();
                    leaveServerSelectionPage();
                    return;
                }
                var backPrefsKind = getUserPreferencesRouteKind();
                if (backPrefsKind) {
                    ev.preventDefault();
                    if (backPrefsKind === 'menu') {
                        navigateBackToStreamFlixHome(ev);
                    } else {
                        window.location.hash = '#/mypreferencesmenu';
                    }
                    return;
                }
                if (isOnHomeRoute()) {
                    if ((typeof isSearchPageActive === 'function' && isSearchPageActive()) || state.searchQuery || state.mobileSearchOpen) {
                        ev.preventDefault();
                        if (typeof closeSearchPage === 'function') {
                            closeSearchPage();
                        } else {
                            cancelPendingSearch();
                            state.mobileSearchOpen = false;
                            state.searchQuery = '';
                            state.searchResults = null;
                            state.seerrSearchResults = null;
                            renderCinemaHubContents();
                        }
                        return;
                    }
                    if (state.libraryBrowser && state.libraryBrowser.active) {
                        ev.preventDefault();
                        if (typeof closeLibraryBrowser === 'function') {
                            closeLibraryBrowser();
                        } else {
                            state.libraryBrowser = null;
                            renderCinemaHubContents();
                        }
                        return;
                    }
                    if (state.browseFilter) {
                        ev.preventDefault();
                        state.browseFilter = null;
                        renderCinemaHubContents();
                        return;
                    }
                }
            }
            if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && String(ev.key || '').toLowerCase() === 'k') {
                if (!(state.config && state.config.enableCommandPalette === false) && !isGateOpen() && !isAdminConfigRoute()) {
                    ev.preventDefault();
                    openCommandPaletteModal();
                    return;
                }
            }
            if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
                var qTag = (document.activeElement && document.activeElement.tagName) || '';
                if (!/^(INPUT|TEXTAREA|SELECT)$/.test(qTag) && !(document.activeElement && document.activeElement.isContentEditable)
                    && !(state.config && state.config.enableCommandPalette === false) && !isGateOpen() && !isAdminConfigRoute()) {
                    ev.preventDefault();
                    openShortcutsGuideModal();
                    return;
                }
            }
            if (!ev.defaultPrevented && handleDpadArrowKey(ev)) {
                return;
            }
            if (ev.key === '/' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
                if (isVideoPlayerActive() || isGateOpen() || state.accountDropdownOpen || document.querySelector('#bfx-book-reader, #bfx-photo-lightbox, .streamflix-modal-backdrop')) {
                    return;
                }
                var tag = (document.activeElement && document.activeElement.tagName) || '';
                if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (document.activeElement && document.activeElement.isContentEditable)) {
                    return;
                }
                var spInput = document.getElementById('streamflix-search-page-input');
                if (spInput && spInput.offsetParent !== null) {
                    ev.preventDefault();
                    spInput.focus();
                    return;
                }
                if (document.body && document.body.classList.contains('bfx-phone-mode') && typeof openSearchPage === 'function') {
                    ev.preventDefault();
                    openSearchPage('', true);
                    return;
                }
                var search = document.getElementById('streamflix-live-search-input');
                if (search && search.offsetParent !== null) {
                    ev.preventDefault();
                    var subnavWrap = search.closest ? search.closest('.streamflix-subnav') : null;
                    if (subnavWrap) {
                        subnavWrap.classList.add('is-search-open');
                    }
                    search.focus();
                }
            }
        });

        var resizeTimer = null;
        window.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(function () {
                syncDeviceLayoutClasses();
                if (state.activeProfile && state.config && state.config.enableStreamFlixUi !== false) {
                    ensureHeaderWidgets();
                    if (runPendingVersionReload()) {
                        return;
                    }
                }
                syncHeroBleed();
                if (typeof syncSeerrDiscoverSheetBodyClass === 'function') {
                    syncSeerrDiscoverSheetBodyClass(Boolean(state.seerrDiscover && state.seerrDiscover.filtersOpen));
                }
                if ((window.innerWidth || 1024) > 640 && typeof clearSeerrDiscoverMobileInputFocus === 'function') {
                    clearSeerrDiscoverMobileInputFocus();
                }
                Array.prototype.forEach.call(document.querySelectorAll('#streamflix-cinema-hub .streamflix-carousel-wrap'), updatePaddleState);
            }, 150);
        });

        // Low-frequency safety net for changes that don't touch the DOM (e.g. ApiClient swapping credentials)
        setInterval(function () {
            if (!document.hidden) {
                scheduleLifecycleTick(0);
            }
        }, 2500);
    }
