/* StreamFlix Client (03/14) — Google OAuth, Custom OIDC, Guest Handoff & Profile Activation */
    /* ----------------------------------------------------------------------
       1. Google OAuth 2.0 Flow (with CSRF state) & Server Verification
       ---------------------------------------------------------------------- */
    function getGoogleRedirectUri() {
        return resolveWindowHttpOrigin() + window.location.pathname;
    }

    function extractGoogleOAuthResultFromUrl() {
        var raw = (window.location.hash || '') + '&' + (window.location.search || '').replace(/^\?/, '');
        if (raw.indexOf('access_token=') === -1 && raw.indexOf('error=') === -1) {
            return null;
        }
        var param = function (name) {
            var match = raw.match(new RegExp('(?:[#?&/]|^)' + name + '=([^&]+)'));
            if (!match) {
                return '';
            }
            try {
                return decodeURIComponent(match[1].replace(/\+/g, ' '));
            } catch (e) {
                return match[1];
            }
        };
        var result = {
            token: param('access_token'),
            error: param('error'),
            state: param('state')
        };
        if (!result.token && !(result.error && result.state)) {
            return null;
        }

        var expected = '';
        try {
            expected = sessionStorage.getItem(OAUTH_STATE_KEY) || '';
            sessionStorage.removeItem(OAUTH_STATE_KEY);
        } catch (e) {}
        var relayPrefix = 'sf_jmp_';
        if (result.state && result.state.indexOf(relayPrefix) === 0) {
            var relayCandidate = result.state.slice(relayPrefix.length).trim().toLowerCase();
            if (/^[0-9a-f]{16,64}$/.test(relayCandidate)) {
                result.desktopRelayStateId = relayCandidate;
                result.stateOk = true;
            } else {
                result.stateOk = false;
            }
        } else {
            result.desktopRelayStateId = '';
            result.stateOk = Boolean(expected) && expected === result.state;
        }

        state.justCompletedGoogleOAuth = true;
        if (typeof capturePendingWatchPartyFromUrl === 'function') {
            capturePendingWatchPartyFromUrl();
        }
        if (typeof capturePendingTvPairFromUrl === 'function') {
            capturePendingTvPairFromUrl();
        }
        // Strip the token from the address bar without adding a session history entry (preserves window.close() eligibility)
        try {
            window.history.replaceState(null, document.title, window.location.pathname + '#/home');
        } catch (e) {
            if (!result.desktopRelayStateId) {
                window.location.hash = '#/home';
            }
        }
        return result;
    }

    function takePendingProfileId() {
        var pid = '';
        try {
            pid = sessionStorage.getItem(PENDING_PROFILE_KEY) || '';
            sessionStorage.removeItem(PENDING_PROFILE_KEY);
        } catch (e) {}
        return pid;
    }

    var TV_PAIR_PENDING_MAX_AGE_MS = 6 * 60 * 1000;

    function parseStoredTvPairCode(rawVal) {
        if (!rawVal) {
            return '';
        }
        var str = String(rawVal).trim();
        if (!str) {
            return '';
        }
        if (str.charAt(0) === '{') {
            try {
                var parsed = JSON.parse(str);
                if (!parsed || !parsed.code) {
                    return '';
                }
                if (parsed.savedAt && (Date.now() - Number(parsed.savedAt) > TV_PAIR_PENDING_MAX_AGE_MS)) {
                    return '';
                }
                return String(parsed.code).trim().toUpperCase();
            } catch (eJson) {
                return '';
            }
        }
        return /^[A-Za-z0-9-]{6,9}$/.test(str) ? str.toUpperCase() : '';
    }

    function capturePendingTvPairFromUrl() {
        try {
            var raw = (window.location.search || '') + '&' + (window.location.hash || '');
            var m = raw.match(/(?:[?&#]|^)tvpair=([A-Za-z0-9-]{6,9})/);
            if (m && m[1]) {
                var codeUpper = m[1].toUpperCase();
                var payload = JSON.stringify({ code: codeUpper, savedAt: Date.now() });
                try { sessionStorage.setItem(TV_PAIR_PENDING_KEY, payload); } catch (eS1) {}
                try { localStorage.setItem(TV_PAIR_PENDING_KEY, payload); } catch (eS2) {}
                var hasAuthCb = /(?:^|[?&#])(access_token|sf_oidc|sf_oidc_error|sf_guest|sf_guest_error)=/.test(raw);
                if (!hasAuthCb && window.history && typeof window.history.replaceState === 'function') {
                    var cleanSearch = (window.location.search || '')
                        .replace(/([?&])tvpair=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                        .replace(/[?&]$/, '');
                    var cleanHash = (window.location.hash || '#/home')
                        .replace(/([?&])tvpair=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                        .replace(/[?&]$/, '');
                    window.history.replaceState(null, document.title, window.location.pathname + cleanSearch + cleanHash);
                }
            }
        } catch (e) {}
    }

    function clearStoredTvPairPending() {
        try {
            sessionStorage.removeItem(TV_PAIR_PENDING_KEY);
            localStorage.removeItem(TV_PAIR_PENDING_KEY);
        } catch (e) {}
    }

    var tvPairConfirmModalOpen = false;

    function openTvPairConfirmModal(code) {
        if (tvPairConfirmModalOpen || typeof openModal !== 'function') {
            return Promise.resolve(null);
        }
        tvPairConfirmModalOpen = true;
        return new Promise(function (resolve) {
            var settled = false;
            var finish = function (val) {
                if (settled) {
                    return;
                }
                settled = true;
                tvPairConfirmModalOpen = false;
                resolve(val);
            };
            var safeCode = escapeHtml(code);
            var m = openModal(''
                + '<div style="text-align:center;padding:4px 0 8px;">'
                + '  <h2 class="streamflix-modal-title" style="margin:0 0 8px;">Approve TV / Device Sign-In?</h2>'
                + '  <p class="streamflix-modal-sub" style="margin:0 0 14px;">Only approve if you are looking at this exact pairing code on your TV or device right now:</p>'
                + '  <div style="display:inline-block;padding:10px 20px;border-radius:10px;background:rgba(229,9,20,0.14);border:1px solid rgba(229,9,20,0.45);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:24px;font-weight:800;letter-spacing:0.14em;color:#fff;margin-bottom:14px;">' + safeCode + '</div>'
                + '  <div id="bfx-tvpair-confirm-err" class="streamflix-pin-error" aria-live="assertive"></div>'
                + '</div>'
                + '<div class="streamflix-modal-actions" style="justify-content:space-between;margin-top:12px;">'
                + '  <button type="button" class="streamflix-ghost-btn" id="bfx-tvpair-confirm-cancel">Cancel</button>'
                + '  <button type="button" class="streamflix-btn-primary" id="bfx-tvpair-confirm-approve">Unlock Device (' + safeCode + ')</button>'
                + '</div>', {
                className: 'streamflix-modal-pin',
                onClose: function () {
                    finish(null);
                }
            });
            var modal = m.modal;
            var cancelBtn = modal.querySelector('#bfx-tvpair-confirm-cancel');
            var approveBtn = modal.querySelector('#bfx-tvpair-confirm-approve');
            var errEl = modal.querySelector('#bfx-tvpair-confirm-err');
            var busy = false;
            cancelBtn.addEventListener('click', function () {
                m.close();
            });
            approveBtn.addEventListener('click', function () {
                if (busy) {
                    return;
                }
                busy = true;
                approveBtn.disabled = true;
                apiFetch('/StreamFlix/Auth/TvPair/Approve', {
                    method: 'POST',
                    keepalive: true,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ code: code })
                }).then(function (res) {
                    if (res && res.ok) {
                        showToast('Device (' + (res.code || code) + ') unlocked! Closing this tab…', 'success', 4500);
                        m.close();
                        finish(res);
                        tryCloseCurrentBrowserTab();
                        setTimeout(tryCloseCurrentBrowserTab, 120);
                        setTimeout(tryCloseCurrentBrowserTab, 450);
                        // Mobile browsers often block window.close() on tabs opened from a camera QR scan
                        setTimeout(function () {
                            if (!window.closed) {
                                showToast('Your screen is signed in. You can close this tab.', 'info', 6000);
                            }
                        }, 700);
                        return;
                    }
                    busy = false;
                    approveBtn.disabled = false;
                    if (errEl) {
                        errEl.textContent = (res && res.message) || 'Pairing code expired or invalid.';
                    }
                }).catch(function (err) {
                    busy = false;
                    approveBtn.disabled = false;
                    if (errEl) {
                        errEl.textContent = (err && err.message) || 'Pairing code expired or could not be approved.';
                    }
                });
            });
        });
    }

    function completePendingTvPairApprovalIfAny() {
        var code = '';
        try {
            var rawStored = sessionStorage.getItem(TV_PAIR_PENDING_KEY) || localStorage.getItem(TV_PAIR_PENDING_KEY) || '';
            if (!rawStored) {
                return Promise.resolve(null);
            }
            code = parseStoredTvPairCode(rawStored);
            if (!code) {
                clearStoredTvPairPending();
                return Promise.resolve(null);
            }
        } catch (e) {
            return Promise.resolve(null);
        }
        if (isGuestPassSession()) {
            clearStoredTvPairPending();
            return Promise.resolve(null);
        }
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
            return Promise.resolve(null);
        }
        var hasHouseholdToken = Boolean(state.googleUser && state.googleUser.token);
        var hasActiveProfileToken = Boolean(state.activeProfile && state.activeProfile.accessToken);
        if (!hasHouseholdToken && !hasActiveProfileToken) {
            return Promise.resolve(null);
        }
        clearStoredTvPairPending();
        // SEC-01: Never auto-approve a ?tvpair= URL parameter silently — require explicit user confirmation!
        return openTvPairConfirmModal(code);
    }

    var tvPairPollTimer = null;

    function stopTvPairSignInPolling() {
        if (tvPairPollTimer) {
            clearInterval(tvPairPollTimer);
            tvPairPollTimer = null;
        }
        state.tvPairInFlight = false;
    }

    function startOrRefreshTvPairQr(forceNew) {
        if (state.tvPairStarting) {
            return;
        }
        var now = Date.now();
        if (!forceNew && state.tvPairData && state.tvPairData.expiresAtMs > now + 15000 && state.tvPairData.qrSvg) {
            mountTvPairQrIntoGate();
            ensureTvPairPollLoop();
            return;
        }
        state.tvPairStarting = true;
        apiFetch('/StreamFlix/Auth/TvPair/Begin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clientOrigin: resolveWindowHttpOrigin()
            })
        }).then(function (res) {
            state.tvPairStarting = false;
            if (!res || !res.pairId || !res.pollSecret || !res.code) {
                return;
            }
            var expMs = res.expiresAt ? Date.parse(res.expiresAt) : (Date.now() + 300000);
            state.tvPairData = {
                pairId: res.pairId,
                code: res.code,
                pollSecret: res.pollSecret,
                pairUrl: res.pairUrl || '',
                qrSvg: res.qrSvg || '',
                expiresAtMs: isNaN(expMs) ? (Date.now() + 300000) : expMs
            };
            mountTvPairQrIntoGate();
            ensureTvPairPollLoop();
        }).catch(function () {
            state.tvPairStarting = false;
            var statusEl = document.getElementById('streamflix-tv-qr-status');
            if (statusEl) {
                statusEl.textContent = 'Could not generate QR code.';
            }
        });
    }

    function mountTvPairQrIntoGate() {
        var box = document.getElementById('streamflix-tv-qr-svg');
        var codeEl = document.getElementById('streamflix-tv-qr-code');
        var statusEl = document.getElementById('streamflix-tv-qr-status');
        if (!box || !state.tvPairData) {
            return;
        }
        mountSanitizedQrSvg(box, state.tvPairData.qrSvg);
        if (codeEl) {
            codeEl.textContent = state.tvPairData.code || '------';
        }
        if (statusEl) {
            statusEl.textContent = 'Scan with your phone camera to sign in instantly';
        }
    }

    function ensureTvPairPollLoop() {
        if (tvPairPollTimer) {
            return;
        }
        tvPairPollTimer = setInterval(function () {
            if (!isGateOpen() || (hasHouseholdAccess() && !state.explicitAuthPrompt)) {
                stopTvPairSignInPolling();
                return;
            }
            var d = state.tvPairData;
            if (!d || !d.pairId || !d.pollSecret) {
                return;
            }
            if (Date.now() >= d.expiresAtMs) {
                state.tvPairData = null;
                startOrRefreshTvPairQr(true);
                return;
            }
            if (state.tvPairInFlight) {
                return;
            }
            state.tvPairInFlight = true;
            apiFetch('/StreamFlix/Auth/TvPair/Poll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pairId: d.pairId, pollSecret: d.pollSecret })
            }).then(function (res) {
                state.tvPairInFlight = false;
                if (!res || !res.status || res.status === 'pending') {
                    return;
                }
                if (res.status === 'expired' || res.status === 'invalid') {
                    state.tvPairData = null;
                    startOrRefreshTvPairQr(true);
                    return;
                }
                if (res.status === 'complete' && res.verified && res.sessionToken) {
                    stopTvPairSignInPolling();
                    stopTvQuickConnectPolling();
                    state.tvPairData = null;
                    state.tvQuickConnectData = null;
                    state.tvQuickConnectExpanded = false;
                    state.tvQrExpanded = false;
                    state.explicitAuthPrompt = false;
                    setHouseholdSession({
                        token: res.sessionToken,
                        authKind: res.authKind || 'google',
                        providerName: res.providerName || '',
                        email: res.email || '',
                        username: res.username || '',
                        userId: res.userId || '',
                        name: res.name || res.email || res.username || '',
                        picture: res.picture || '',
                        isAdmin: Boolean(res.isAdmin),
                        expiresAt: res.expiresAt || ''
                    });
                    clearActiveProfileState(true);
                    clearLocalJellyfinAuth();
                    var pendingId = takePendingProfileId();
                    fetchPublicConfig(true).then(function () {
                        var pending = pendingId ? findProfileById(pendingId) : null;
                        if (!pending && (res.authKind === 'jellyfin' || res.authKind === 'quickconnect' || res.authKind === 'passkey') && !res.isAdmin) {
                            var activatable = getProfiles().filter(function (p) { return p && p.canActivate !== false; });
                            if (activatable.length === 1) {
                                pending = activatable[0];
                            }
                        }
                        renderProfilePickerGate();
                        if (pending) {
                            handleSelectProfile(pending);
                        } else {
                            showToast('Signed in via phone QR' + (res.name ? (' as ' + res.name) : ''), 'success');
                        }
                    });
                }
            }).catch(function (err) {
                state.tvPairInFlight = false;
                if (err && (err.status === 401 || err.status === 404)) {
                    state.tvPairData = null;
                    startOrRefreshTvPairQr(true);
                }
            });
        }, 2000);
    }

    var tvQuickConnectPollTimer = null;
    var tvQuickConnectRestarts = 0;

    function stopTvQuickConnectPolling() {
        if (tvQuickConnectPollTimer) {
            clearInterval(tvQuickConnectPollTimer);
            tvQuickConnectPollTimer = null;
        }
        state.tvQuickConnectInFlight = false;
    }

    function mountTvQuickConnectIntoGate() {
        var codeEl = document.getElementById('streamflix-tv-qc-code');
        var statusEl = document.getElementById('streamflix-tv-qc-status');
        if (!codeEl || !state.tvQuickConnectData) {
            return;
        }
        codeEl.textContent = state.tvQuickConnectData.code || '------';
        if (statusEl) {
            statusEl.textContent = 'Enter this code under Quick Connect on your phone or browser to sign in.';
        }
    }

    function startOrRefreshTvQuickConnect(forceNew) {
        if (state.tvQuickConnectStarting) {
            return;
        }
        if (!forceNew && state.tvQuickConnectData && state.tvQuickConnectData.secret && state.tvQuickConnectData.code) {
            mountTvQuickConnectIntoGate();
            ensureTvQuickConnectPollLoop();
            return;
        }
        state.tvQuickConnectStarting = true;
        var qcCodeEl = document.getElementById('streamflix-tv-qc-code');
        var qcStEl = document.getElementById('streamflix-tv-qc-status');
        if (qcCodeEl && (forceNew || !state.tvQuickConnectData)) {
            qcCodeEl.textContent = '••••••';
        }
        if (qcStEl) {
            qcStEl.textContent = 'Requesting Quick Connect code…';
        }
        apiFetch('/StreamFlix/Auth/QuickConnect/Begin', {
            method: 'POST',
            sendAnonEmbyAuth: true,
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        }).then(function (res) {
            state.tvQuickConnectStarting = false;
            if (!res || res.enabled === false) {
                state.tvQuickConnectData = null;
                var disStatus = document.getElementById('streamflix-tv-qc-status');
                var disCode = document.getElementById('streamflix-tv-qc-code');
                if (disCode) { disCode.textContent = 'OFF'; }
                if (disStatus) { disStatus.textContent = (res && res.message) || 'Quick Connect is currently disabled in Jellyfin Dashboard -> General.'; }
                return;
            }
            if (!res.secret || !res.code) {
                var emptyErrEl = document.getElementById('streamflix-tv-qc-status');
                var emptyCodeEl = document.getElementById('streamflix-tv-qc-code');
                if (emptyCodeEl) { emptyCodeEl.textContent = '---'; }
                if (emptyErrEl) { emptyErrEl.textContent = (res && res.message) || 'Could not generate a Quick Connect code right now.'; }
                return;
            }
            state.tvQuickConnectData = {
                code: String(res.code),
                secret: String(res.secret)
            };
            mountTvQuickConnectIntoGate();
            ensureTvQuickConnectPollLoop();
        }).catch(function (err) {
            state.tvQuickConnectStarting = false;
            var errEl = document.getElementById('streamflix-tv-qc-status');
            var errCodeEl = document.getElementById('streamflix-tv-qc-code');
            if (errCodeEl) { errCodeEl.textContent = '---'; }
            if (errEl) {
                errEl.textContent = (err && (err.message || err.rawMessage)) || 'Could not generate a Quick Connect code right now.';
            }
        });
    }

    function setTvQuickConnectStatus(text) {
        var stEl = document.getElementById('streamflix-tv-qc-status');
        if (stEl && text) {
            stEl.textContent = text;
        }
    }

    // Bounded backoff so a broken Quick Connect backend cannot tight-loop Begin/Poll requests.
    function restartTvQuickConnectWithBackoff() {
        state.tvQuickConnectData = null;
        tvQuickConnectRestarts++;
        if (tvQuickConnectRestarts > 5) {
            stopTvQuickConnectPolling();
            setTvQuickConnectStatus('Quick Connect is unavailable right now. Use Refresh Quick Connect code to try again.');
            return;
        }
        setTimeout(function () {
            if (isGateOpen() && state.tvQuickConnectExpanded) {
                startOrRefreshTvQuickConnect(true);
            }
        }, Math.min(30000, 1000 * Math.pow(2, tvQuickConnectRestarts - 1)));
    }

    function ensureTvQuickConnectPollLoop() {
        if (tvQuickConnectPollTimer) {
            return;
        }
        tvQuickConnectPollTimer = setInterval(function () {
            if (!isGateOpen() || (hasHouseholdAccess() && !state.explicitAuthPrompt)) {
                stopTvQuickConnectPolling();
                return;
            }
            var d = state.tvQuickConnectData;
            if (!d || !d.secret || state.tvQuickConnectInFlight) {
                return;
            }
            state.tvQuickConnectInFlight = true;
            apiFetch('/StreamFlix/Auth/QuickConnect/Poll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ secret: d.secret })
            }).then(function (res) {
                state.tvQuickConnectInFlight = false;
                if (!res || !res.status || res.status === 'pending') {
                    tvQuickConnectRestarts = 0;
                    return;
                }
                if (res.status === 'expired' || res.status === 'invalid') {
                    restartTvQuickConnectWithBackoff();
                    return;
                }
                if (res.status === 'disabled' || res.status === 'denied') {
                    stopTvQuickConnectPolling();
                    setTvQuickConnectStatus(res.message);
                    return;
                }
                if (res.status === 'approved' && res.verified && res.sessionToken) {
                    tvQuickConnectRestarts = 0;
                    stopTvQuickConnectPolling();
                    stopTvPairSignInPolling();
                    state.tvQuickConnectData = null;
                    state.tvQuickConnectExpanded = false;
                    state.tvPairData = null;
                    state.tvQrExpanded = false;
                    state.explicitAuthPrompt = false;
                    setHouseholdSession({
                        token: res.sessionToken,
                        authKind: res.authKind || 'quickconnect',
                        providerName: '',
                        email: '',
                        username: res.username || '',
                        userId: res.userId || '',
                        name: res.name || res.username || '',
                        picture: '',
                        isAdmin: Boolean(res.isAdmin),
                        expiresAt: res.expiresAt || ''
                    });
                    clearActiveProfileState(true);
                    if (res.jellyfinAccessToken && res.userId) {
                        if (res.isAdmin) {
                            saveAdminAuth({
                                userId: res.userId,
                                userName: res.username || '',
                                accessToken: res.jellyfinAccessToken,
                                serverId: res.serverId || (state.config && state.config.serverId),
                                user: res.user || null
                            });
                        }
                        applyJellyfinServerCredentials({
                            serverId: res.serverId || (state.config && state.config.serverId),
                            userId: res.userId,
                            accessToken: res.jellyfinAccessToken,
                            user: res.user || null,
                            sessionInfo: res.sessionInfo || null
                        });
                    } else {
                        clearLocalJellyfinAuth();
                    }
                    var pendingId = takePendingProfileId();
                    fetchPublicConfig(true).then(function () {
                        var pending = pendingId ? findProfileById(pendingId) : null;
                        if (!pending && !res.isAdmin) {
                            var activatable = getProfiles().filter(function (p) { return p && p.canActivate !== false; });
                            if (activatable.length === 1) {
                                pending = activatable[0];
                            }
                        }
                        renderProfilePickerGate();
                        if (pending) {
                            handleSelectProfile(pending);
                        } else {
                            showToast('Signed in via Quick Connect' + (res.name ? (' as ' + res.name) : ''), 'success');
                        }
                    });
                }
            }).catch(function (err) {
                state.tvQuickConnectInFlight = false;
                var st = err && err.status;
                if (st === 403) {
                    stopTvQuickConnectPolling();
                    setTvQuickConnectStatus((err.rawMessage || err.message) || 'Quick Connect sign-in was denied.');
                } else if (st === 400 || st === 401 || st === 404) {
                    restartTvQuickConnectWithBackoff();
                }
            });
        }, 2500);
    }

    function isNativeWebViewHost() {
        try {
            if (isJellyfinMediaPlayerApp()) {
                return true;
            }
            if (window.NativeShell || window.NativeInterface || window.ReactNativeWebView) {
                return true;
            }
            if (window.webkit && window.webkit.messageHandlers && !window.safari) {
                var mh = window.webkit.messageHandlers;
                if (mh.NativeShell || mh.shell || mh.ReactNativeWebView || mh.jellyfin) {
                    return true;
                }
            }
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? String(navigator.userAgent) : '';
            if (/JellyfinAndroid|Jellyfin-Android|JellyfinMobile|Jellyfin-iOS|JellyfinExpo|;\s*wv\)/i.test(ua)) {
                return true;
            }
            // iOS Home Screen standalone PWAs omit "Safari/" from their UA and lack NativeShell,
            // yet run in Safari's WebAuthn-capable PWA runtime rather than an embedded native WebView.
            if (typeof navigator !== 'undefined' && navigator.standalone === true) {
                return false;
            }
            if (/iPhone|iPad|iPod/i.test(ua) && /AppleWebKit\//i.test(ua) && !/Safari\/|CriOS\/|FxiOS\/|EdgiOS\/|OPiOS\//i.test(ua)) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function canOpenExternalSystemBrowser() {
        try {
            return Boolean(
                isNativeWebViewHost()
                && window.NativeShell
                && typeof window.NativeShell.openUrl === 'function'
            );
        } catch (e) {
            return false;
        }
    }

    function openExternalSystemBrowserUrl(url) {
        if (!url || !canOpenExternalSystemBrowser()) {
            return false;
        }
        try {
            window.NativeShell.openUrl(url);
            return true;
        } catch (e) {
            return false;
        }
    }

    var desktopAuthPollTimer = null;

    function stopDesktopAuthPollTimerIfIdle() {
        if (!loadPendingGoogleDesktopFlow()
            && !loadPendingOidcFlow()
            && !loadPendingPasskeyLoginRelay()
            && !loadPendingPasskeyRegisterRelay()) {
            if (desktopAuthPollTimer) {
                clearInterval(desktopAuthPollTimer);
                desktopAuthPollTimer = null;
            }
        }
    }

    function pollAllPendingExternalAuthRelays() {
        var hasPending = Boolean(
            loadPendingGoogleDesktopFlow()
            || loadPendingOidcFlow()
            || loadPendingPasskeyLoginRelay()
            || loadPendingPasskeyRegisterRelay()
        );
        if (hasPending) {
            ensureDesktopAuthPollTimer();
        }
        pollPendingGoogleDesktopFlowIfActive();
        pollPendingOidcFlowIfActive();
        pollPendingPasskeyLoginRelayIfActive();
        pollPendingPasskeyRegisterRelayIfActive();
        stopDesktopAuthPollTimerIfIdle();
    }

    function ensureDesktopAuthPollTimer() {
        if (desktopAuthPollTimer) {
            return;
        }
        desktopAuthPollTimer = setInterval(function () {
            pollAllPendingExternalAuthRelays();
        }, 1500);
    }

    function savePendingGoogleDesktopFlow(stateId, pollSecret) {
        if (!stateId || !pollSecret) {
            return;
        }
        var payload = JSON.stringify({
            stateId: String(stateId),
            pollSecret: String(pollSecret),
            startedAt: Date.now()
        });
        try { sessionStorage.setItem(GOOGLE_DESKTOP_PENDING_KEY, payload); } catch (e1) {}
        try { localStorage.setItem(GOOGLE_DESKTOP_PENDING_KEY, payload); } catch (e2) {}
    }

    function loadPendingGoogleDesktopFlow() {
        var raw = '';
        try { raw = sessionStorage.getItem(GOOGLE_DESKTOP_PENDING_KEY) || ''; } catch (e1) {}
        if (!raw) {
            try { raw = localStorage.getItem(GOOGLE_DESKTOP_PENDING_KEY) || ''; } catch (e2) {}
        }
        if (!raw) {
            return null;
        }
        try {
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.stateId || !parsed.pollSecret) {
                clearPendingGoogleDesktopFlow();
                return null;
            }
            if (parsed.startedAt && (Date.now() - Number(parsed.startedAt) > 10 * 60 * 1000)) {
                clearPendingGoogleDesktopFlow();
                return null;
            }
            return parsed;
        } catch (e3) {
            clearPendingGoogleDesktopFlow();
            return null;
        }
    }

    function clearPendingGoogleDesktopFlow() {
        try { sessionStorage.removeItem(GOOGLE_DESKTOP_PENDING_KEY); } catch (e1) {}
        try { localStorage.removeItem(GOOGLE_DESKTOP_PENDING_KEY); } catch (e2) {}
    }

    function canCancelExplicitAuthToPicker() {
        if (!state.explicitAuthPrompt) {
            return false;
        }
        var cfg = state.config;
        return Boolean(
            isOpenWithoutLogin(cfg)
            || (cfg && cfg.hasAccess)
            || (state.googleUser && state.googleUser.token)
            || (state.activeProfile && state.activeProfile.id && state.activeProfile.accessToken)
        );
    }

    function cancelExplicitAuthPrompt() {
        state.explicitAuthPrompt = false;
        state.adminLoginExpanded = false;
        state.guestPassExpanded = false;
        state.tvQrExpanded = false;
        stopTvPairSignInPolling();
        stopTvQuickConnectPolling();
        var pendingPkLogin = loadPendingPasskeyLoginRelay();
        state.startingGoogleDesktopRelay = false;
        state.startingOidcRedirect = false;
        state.startingPasskeyRelay = false;
        state.passkeyInFlight = false;
        clearPendingGoogleDesktopFlow();
        clearPendingOidcFlow();
        clearPendingPasskeyLoginRelay();
        if (pendingPkLogin && pendingPkLogin.stateId) {
            apiFetch('/StreamFlix/Passkeys/Relay/Cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stateId: pendingPkLogin.stateId })
            }).catch(function () {});
        }
        stopDesktopAuthPollTimerIfIdle();
        takePendingProfileId();
        if (typeof isKidsExitLockRequired === 'function' && isKidsExitLockRequired()) {
            closeOverlayGate();
            scheduleLifecycleTick(0);
            return;
        }
        if (state.config && (isOpenWithoutLogin(state.config) || (state.googleUser && state.googleUser.token))) {
            state.config.hasAccess = true;
        }
        if (hasHouseholdAccess()) {
            renderProfilePickerGate();
            fetchPublicConfig().then(rerenderPickerIfOpen).catch(function () {});
        } else {
            renderGoogleAuthGate();
        }
    }

    function cancelPendingDesktopAuthFlows() {
        var pendingPkLogin = loadPendingPasskeyLoginRelay();
        state.startingGoogleDesktopRelay = false;
        state.startingOidcRedirect = false;
        state.startingPasskeyRelay = false;
        state.passkeyInFlight = false;
        clearPendingGoogleDesktopFlow();
        clearPendingOidcFlow();
        clearPendingPasskeyLoginRelay();
        if (pendingPkLogin && pendingPkLogin.stateId) {
            apiFetch('/StreamFlix/Passkeys/Relay/Cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stateId: pendingPkLogin.stateId })
            }).catch(function () {});
        }
        stopDesktopAuthPollTimerIfIdle();
        if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
            renderGoogleAuthGate();
        }
    }

    function pollPendingGoogleDesktopFlowIfActive() {
        if (state.googleDesktopPollInFlight || state.verifyingGoogle) {
            return;
        }
        var pendingFlow = loadPendingGoogleDesktopFlow();
        if (!pendingFlow || !pendingFlow.stateId || !pendingFlow.pollSecret) {
            return;
        }
        state.googleDesktopPollInFlight = true;
        apiFetch('/StreamFlix/Auth/GoogleDesktopPoll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stateId: pendingFlow.stateId,
                pollSecret: pendingFlow.pollSecret
            })
        }).then(function (res) {
            state.googleDesktopPollInFlight = false;
            if (!res || !res.status || res.status === 'pending') {
                return;
            }
            clearPendingGoogleDesktopFlow();
            state.startingGoogleDesktopRelay = false;
            stopDesktopAuthPollTimerIfIdle();
            if (res.status === 'complete' && res.verified && res.sessionToken) {
                state.justCompletedGoogleOAuth = true;
                setHouseholdSession({
                    token: res.sessionToken,
                    email: res.email,
                    name: res.name || res.email,
                    picture: res.picture || '',
                    expiresAt: res.expiresAt || ''
                });
                clearActiveProfileState(true);
                clearLocalJellyfinAuth();
                var pendingId = res.pendingProfileId || takePendingProfileId();
                Promise.resolve(completePendingTvPairApprovalIfAny()).then(function () {
                    return fetchPublicConfig(true);
                }).then(function () {
                    renderProfilePickerGate();
                    var pending = pendingId ? findProfileById(pendingId) : null;
                    if (pending) {
                        handleSelectProfile(pending);
                    } else {
                        showToast('Signed in as ' + res.email, 'success');
                    }
                });
                return;
            }
            if (res.status === 'error' && res.message) {
                takePendingProfileId();
                if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                    renderGoogleAuthGate(null, res.message);
                } else {
                    showToast(res.message, 'error');
                }
            } else if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate();
            }
        }).catch(function () {
            state.googleDesktopPollInFlight = false;
        });
    }

    function buildDesktopLaunchUrl(kind, stateId) {
        var retBase = (window.location && window.location.pathname) ? window.location.pathname : '/web/index.html';
        return apiBase()
            + '/StreamFlix/Auth/DesktopLaunch?kind=' + encodeURIComponent(kind || 'google')
            + '&stateId=' + encodeURIComponent(stateId || '')
            + '&returnWebBase=' + encodeURIComponent(retBase);
    }

    function startGoogleOAuthRedirect(pendingProfileId, loginHint) {
        var clientId = state.config && state.config.googleClientId;
        if (!clientId) {
            showToast('Google Sign-In isn\'t configured on this server yet.', 'error');
            return;
        }
        if (canOpenExternalSystemBrowser()) {
            if (state.startingGoogleDesktopRelay || state.verifyingGoogle) {
                return;
            }
            state.startingGoogleDesktopRelay = true;
            try {
                if (pendingProfileId) {
                    sessionStorage.setItem(PENDING_PROFILE_KEY, pendingProfileId);
                } else {
                    sessionStorage.removeItem(PENDING_PROFILE_KEY);
                }
            } catch (ePend) {}
            if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate('Finish Google sign-in in your browser…');
            }
            apiFetch('/StreamFlix/Auth/GoogleDesktopBegin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    returnWebBase: window.location.pathname || '/web/index.html',
                    pendingProfileId: pendingProfileId || '',
                    loginHint: loginHint || ''
                })
            }).then(function (res) {
                if (!res || !res.stateId || !res.pollSecret) {
                    throw new Error((res && res.message) || 'Could not start Google sign-in.');
                }
                savePendingGoogleDesktopFlow(res.stateId, res.pollSecret);
                var extUrl = buildDesktopLaunchUrl('google', res.stateId);
                ensureDesktopAuthPollTimer();
                if (!openExternalSystemBrowserUrl(extUrl)) {
                    throw new Error('Could not open your system browser for Google sign-in.');
                }
            }).catch(function (err) {
                state.startingGoogleDesktopRelay = false;
                clearPendingGoogleDesktopFlow();
                var msg = (err && err.message) || 'Could not start Google sign-in.';
                if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                    renderGoogleAuthGate(null, msg);
                } else {
                    showToast(msg, 'error');
                }
            });
            return;
        }
        var oauthState = randomToken(16);
        try {
            sessionStorage.setItem(OAUTH_STATE_KEY, oauthState);
            if (pendingProfileId) {
                sessionStorage.setItem(PENDING_PROFILE_KEY, pendingProfileId);
            } else {
                sessionStorage.removeItem(PENDING_PROFILE_KEY);
            }
        } catch (e) {}

        var authUrl = 'https://accounts.google.com/o/oauth2/v2/auth'
            + '?client_id=' + encodeURIComponent(clientId)
            + '&redirect_uri=' + encodeURIComponent(getGoogleRedirectUri())
            + '&response_type=token'
            + '&scope=' + encodeURIComponent('openid email profile')
            + '&state=' + encodeURIComponent(oauthState)
            + '&include_granted_scopes=true'
            + '&prompt=select_account'
            + (loginHint ? '&login_hint=' + encodeURIComponent(loginHint) : '');

        var btn = document.getElementById('streamflix-google-login-btn');
        if (btn) {
            btn.disabled = true;
            btn.classList.add('streamflix-btn-loading');
        }
        window.location.assign(authUrl);
    }

    function notifyDesktopLauncherCompleted(stateId, whoLabel, errorMsg) {
        var payload = {
            type: errorMsg ? 'desktop_sso_error' : 'desktop_sso_complete',
            stateId: String(stateId || ''),
            who: String(whoLabel || ''),
            message: String(errorMsg || ''),
            ts: Date.now()
        };
        try {
            if (typeof BroadcastChannel === 'function') {
                var bc = new BroadcastChannel('streamflix_desktop_sso_v1');
                bc.postMessage(payload);
            }
        } catch (eBc) {}
        try {
            localStorage.setItem('streamflix_desktop_sso_done_v1', JSON.stringify(payload));
        } catch (eLs) {}
    }

    function tryCloseCurrentBrowserTab() {
        try { window.close(); } catch (e1) {}
        try {
            var selfWin = window.open('', '_self');
            if (selfWin) {
                selfWin.close();
            }
        } catch (e2) {}
        try { window.close(); } catch (e3) {}
    }

    function completeDesktopBrowserTabClose(whoLabel, stateId) {
        state.desktopRelayTabClosed = true;
        notifyDesktopLauncherCompleted(stateId, whoLabel, '');
        tryCloseCurrentBrowserTab();
        setTimeout(tryCloseCurrentBrowserTab, 60);
        setTimeout(tryCloseCurrentBrowserTab, 180);

        var subCopy = whoLabel
            ? ('Signed in as <strong>' + escapeHtml(whoLabel) + '</strong>. Your app has been unlocked automatically — you can return to your app and close this window.')
            : 'Your app has been unlocked automatically — you can return to your app and close this window.';
        var root = setGateView('desktop-complete', '', ''
            + '<div class="streamflix-center-stage">'
            + '  <div class="streamflix-auth-card" style="text-align:center;">'
            + '    <div class="streamflix-qc-badge streamflix-qc-success" style="margin:0 auto 16px auto;">' + icon('check') + '</div>'
            + '    <h1 style="font-size:24px;margin-bottom:10px;">Signed in to ' + escapeHtml(getBrandName()) + '</h1>'
            + '    <p id="streamflix-close-relay-copy" style="margin-bottom:22px;">' + subCopy + '</p>'
            + '    <button type="button" class="streamflix-btn-primary" id="streamflix-close-relay-tab-btn" style="width:100%;">Close Tab</button>'
            + '    <div id="streamflix-close-relay-hint" style="margin-top:12px;font-size:12.5px;color:rgba(255,255,255,0.56);min-height:18px;"></div>'
            + '  </div>'
            + '</div>');
        var closeBtn = root && root.querySelector('#streamflix-close-relay-tab-btn');
        var hintEl = root && root.querySelector('#streamflix-close-relay-hint');
        if (closeBtn) {
            closeBtn.addEventListener('click', function () {
                tryCloseCurrentBrowserTab();
                setTimeout(function () {
                    if (!window.closed && hintEl) {
                        var shortcut = (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '')) ? '⌘W' : 'Ctrl+W';
                        hintEl.textContent = 'Your browser prevented closing this tab automatically — press ' + shortcut + ' to close it.';
                    }
                }, 160);
            });
        }
    }

    function verifyGoogleAccessToken(accessToken, desktopRelayStateId) {
        state.verifyingGoogle = true;
        renderGoogleAuthGate(desktopRelayStateId ? 'Completing sign-in for your app…' : 'Verifying your Google account…');

        return apiFetch('/StreamFlix/VerifyGoogle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                accessToken: accessToken,
                approveIfUnlisted: false,
                desktopRelayStateId: desktopRelayStateId || ''
            })
        }).then(function (res) {
            state.verifyingGoogle = false;
            if (!res || !res.verified || !res.sessionToken) {
                takePendingProfileId();
                if (desktopRelayStateId) {
                    notifyDesktopLauncherCompleted(desktopRelayStateId, '', (res && res.message) || 'Google verification failed.');
                    tryCloseCurrentBrowserTab();
                }
                renderGoogleAuthGate(null, (res && res.message) || 'Google verification failed.');
                return null;
            }

            if (res.desktopRelayCompleted) {
                takePendingProfileId();
                completeDesktopBrowserTabClose(res.email || res.name || '', desktopRelayStateId);
                return res;
            }

            clearPendingGoogleDesktopFlow();
            setHouseholdSession({
                token: res.sessionToken,
                email: res.email,
                name: res.name || res.email,
                picture: res.picture || '',
                expiresAt: res.expiresAt || ''
            });
            // Netflix-style: always choose who's watching after signing in
            clearActiveProfileState(true);
            clearLocalJellyfinAuth();

            var pendingId = takePendingProfileId();
            return Promise.resolve(completePendingTvPairApprovalIfAny()).then(function () {
                return fetchPublicConfig(true);
            }).then(function () {
                renderProfilePickerGate();
                var pending = pendingId ? findProfileById(pendingId) : null;
                if (pending) {
                    handleSelectProfile(pending);
                } else {
                    showToast('Signed in as ' + res.email, 'success');
                }
                return res;
            });
        }).catch(function (err) {
            state.verifyingGoogle = false;
            takePendingProfileId();
            renderGoogleAuthGate(null, (err && err.message) || 'Google verification failed.');
        });
    }

    /* ----------------------------------------------------------------------
       1b. Custom OpenID Connect (OIDC) Authorization Code + PKCE Flow
       ---------------------------------------------------------------------- */
    function getOidcProviderLabel() {
        var name = state.config && typeof state.config.oidcProviderName === 'string'
            ? state.config.oidcProviderName.trim()
            : '';
        return name || 'Single Sign-On';
    }

    function extractOidcCallbackFromUrl() {
        var searchStr = (window.location.search || '').replace(/^\?/, '');
        var hashStr = (window.location.hash || '');
        var raw = searchStr + '&' + hashStr;
        if (raw.indexOf('sf_oidc=') === -1 && raw.indexOf('sf_oidc_error=') === -1) {
            return null;
        }
        var param = function (name) {
            var match = raw.match(new RegExp('(?:[#?&/]|^)' + name + '=([^&#]+)'));
            if (!match) {
                return '';
            }
            try {
                return decodeURIComponent(match[1].replace(/\+/g, ' '));
            } catch (e) {
                return match[1];
            }
        };
        var okFlag = param('sf_oidc');
        var errMsg = param('sf_oidc_error');
        var stateId = param('sf_state');
        var isDesktop = param('sf_desktop') === '1';
        if (!okFlag && !errMsg) {
            return null;
        }
        state.justCompletedGoogleOAuth = true;
        if (typeof capturePendingWatchPartyFromUrl === 'function') {
            capturePendingWatchPartyFromUrl();
        }
        if (typeof capturePendingTvPairFromUrl === 'function') {
            capturePendingTvPairFromUrl();
        }
        try {
            window.history.replaceState(null, document.title, window.location.pathname + '#/home');
        } catch (e) {
            if (!isDesktop) {
                window.location.hash = '#/home';
            }
        }
        return {
            complete: okFlag === '1',
            error: errMsg,
            stateId: stateId || '',
            desktopRelay: isDesktop
        };
    }

    function savePendingOidcFlow(stateId, pollSecret) {
        if (!stateId || !pollSecret) {
            return;
        }
        var payload = JSON.stringify({
            stateId: String(stateId),
            pollSecret: String(pollSecret),
            startedAt: Date.now()
        });
        try { sessionStorage.setItem(OIDC_PENDING_KEY, payload); } catch (e1) {}
        try { localStorage.setItem(OIDC_PENDING_KEY, payload); } catch (e2) {}
    }

    function loadPendingOidcFlow() {
        var raw = '';
        try { raw = sessionStorage.getItem(OIDC_PENDING_KEY) || ''; } catch (e1) {}
        if (!raw) {
            try { raw = localStorage.getItem(OIDC_PENDING_KEY) || ''; } catch (e2) {}
        }
        if (!raw) {
            return null;
        }
        try {
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.stateId || !parsed.pollSecret) {
                clearPendingOidcFlow();
                return null;
            }
            if (parsed.startedAt && (Date.now() - Number(parsed.startedAt) > 10 * 60 * 1000)) {
                clearPendingOidcFlow();
                return null;
            }
            return parsed;
        } catch (e3) {
            clearPendingOidcFlow();
            return null;
        }
    }

    function clearPendingOidcFlow() {
        try { sessionStorage.removeItem(OIDC_PENDING_KEY); } catch (e1) {}
        try { localStorage.removeItem(OIDC_PENDING_KEY); } catch (e2) {}
    }

    function isMobileOrNativeWebView() {
        try {
            if (window.NativeShell || window.NativeInterface || window.ReactNativeWebView) {
                return true;
            }
            if (window.webkit && window.webkit.messageHandlers) {
                return true;
            }
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            return /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
        } catch (e) {
            return false;
        }
    }

    function navigateExternalNoReferrer(url) {
        if (canOpenExternalSystemBrowser()) {
            ensureDesktopAuthPollTimer();
            if (openExternalSystemBrowserUrl(url)) {
                return;
            }
        }
        // On mobile apps & embedded WebViews (jellyfin-expo WKWebView / Android WebView), synthetic <a rel="noreferrer">.click()
        // can trigger external browser interception instead of navigating the active WebView. Use location.assign directly there.
        if (isMobileOrNativeWebView()) {
            window.location.assign(url);
            return;
        }
        try {
            var a = document.createElement('a');
            a.href = url;
            a.rel = 'noreferrer';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                if (a.parentNode) {
                    a.parentNode.removeChild(a);
                }
            }, 0);
        } catch (e) {
            window.location.assign(url);
        }
    }

    function startOidcRedirect(pendingProfileId, loginHint) {
        if (!state.config || !state.config.enableCustomOidc || !state.config.oidcConfigured) {
            showToast('OpenID Connect isn\'t configured on this server yet.', 'error');
            return;
        }
        if (state.startingOidcRedirect || state.verifyingGoogle) {
            return;
        }
        state.startingOidcRedirect = true;

        try {
            if (pendingProfileId) {
                sessionStorage.setItem(PENDING_PROFILE_KEY, pendingProfileId);
            } else {
                sessionStorage.removeItem(PENDING_PROFILE_KEY);
            }
        } catch (e) {}

        var providerLabel = getOidcProviderLabel();
        if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
            renderGoogleAuthGate('Connecting to ' + providerLabel + '…');
        } else {
            var btn = document.getElementById('streamflix-oidc-login-btn');
            if (btn) {
                btn.disabled = true;
                btn.classList.add('streamflix-btn-loading');
            }
        }

        apiFetch('/StreamFlix/Oidc/Begin', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                returnWebBase: window.location.pathname || '/web/',
                pendingProfileId: pendingProfileId || '',
                loginHint: loginHint || '',
                desktopRelay: canOpenExternalSystemBrowser()
            })
        }).then(function (res) {
            if (!res || !res.authorizeUrl) {
                throw new Error((res && res.message) || ('Could not start ' + providerLabel + ' sign-in.'));
            }
            if (res.stateId && res.pollSecret) {
                savePendingOidcFlow(res.stateId, res.pollSecret);
            }
            if (canOpenExternalSystemBrowser() && res.stateId) {
                ensureDesktopAuthPollTimer();
                if (!openExternalSystemBrowserUrl(buildDesktopLaunchUrl('oidc', res.stateId))) {
                    throw new Error('Could not open your system browser for ' + providerLabel + ' sign-in.');
                }
                return;
            }
            navigateExternalNoReferrer(res.authorizeUrl);
        }).catch(function (err) {
            state.startingOidcRedirect = false;
            clearPendingOidcFlow();
            var msg = (err && err.message) || ('Could not start ' + providerLabel + ' sign-in.');
            if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate(null, msg);
            } else {
                showToast(msg, 'error');
            }
        });
    }

    function applyVerifiedOidcSession(res, providerLabel) {
        clearPendingOidcFlow();
        state.startingOidcRedirect = false;
        stopDesktopAuthPollTimerIfIdle();
        var resolvedProvider = res.providerName || providerLabel || getOidcProviderLabel();
        var resolvedEmail = res.email || '';
        var resolvedUser = res.username || res.name || (resolvedEmail ? '' : 'user');
        setHouseholdSession({
            token: res.sessionToken,
            authKind: 'oidc',
            providerName: resolvedProvider,
            email: resolvedEmail,
            username: resolvedUser,
            name: res.name || resolvedEmail || resolvedUser,
            picture: res.picture || '',
            expiresAt: res.expiresAt || ''
        });
        clearActiveProfileState(true);
        clearLocalJellyfinAuth();

        var pendingId = res.pendingProfileId || takePendingProfileId();
        return Promise.resolve(completePendingTvPairApprovalIfAny()).then(function () {
            return fetchPublicConfig(true);
        }).then(function () {
            renderProfilePickerGate();
            var pending = pendingId ? findProfileById(pendingId) : null;
            if (pending) {
                handleSelectProfile(pending);
            } else {
                var who = resolvedEmail || resolvedUser || resolvedProvider;
                showToast('Signed in via ' + resolvedProvider + (who && who !== resolvedProvider ? (' as ' + who) : ''), 'success');
            }
            return res;
        });
    }

    function completeOidcHandoff(oidcCb) {
        if (oidcCb && oidcCb.desktopRelay && oidcCb.complete && !oidcCb.error) {
            takePendingProfileId();
            completeDesktopBrowserTabClose('', oidcCb.stateId || '');
            return Promise.resolve(null);
        }
        state.verifyingGoogle = true;
        var providerLabel = getOidcProviderLabel();
        renderGoogleAuthGate('Completing ' + providerLabel + ' sign-in…');
        var pendingFlow = loadPendingOidcFlow();
        var reqStateId = (oidcCb && oidcCb.stateId) || (pendingFlow && pendingFlow.stateId) || '';
        var reqPollSecret = (pendingFlow && (!reqStateId || pendingFlow.stateId === reqStateId)) ? pendingFlow.pollSecret : '';

        return apiFetch('/StreamFlix/Oidc/Complete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stateId: reqStateId,
                pollSecret: reqPollSecret
            })
        }).then(function (res) {
            state.verifyingGoogle = false;
            if (!res || !res.verified || !res.sessionToken) {
                clearPendingOidcFlow();
                takePendingProfileId();
                renderGoogleAuthGate(null, (res && res.message) || (providerLabel + ' verification failed.'));
                return null;
            }
            return applyVerifiedOidcSession(res, providerLabel);
        }).catch(function (err) {
            state.verifyingGoogle = false;
            clearPendingOidcFlow();
            takePendingProfileId();
            renderGoogleAuthGate(null, (err && err.message) || (providerLabel + ' sign-in failed.'));
        });
    }

    function pollPendingOidcFlowIfActive() {
        if (state.oidcPollInFlight || state.verifyingGoogle) {
            return;
        }
        var pendingFlow = loadPendingOidcFlow();
        if (!pendingFlow || !pendingFlow.stateId || !pendingFlow.pollSecret) {
            return;
        }
        state.oidcPollInFlight = true;
        var providerLabel = getOidcProviderLabel();
        apiFetch('/StreamFlix/Oidc/Poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stateId: pendingFlow.stateId,
                pollSecret: pendingFlow.pollSecret
            })
        }).then(function (res) {
            state.oidcPollInFlight = false;
            if (!res || !res.status || res.status === 'pending') {
                return;
            }
            if (res.status === 'complete' && res.verified && res.sessionToken) {
                state.justCompletedGoogleOAuth = true;
                applyVerifiedOidcSession(res, providerLabel);
                return;
            }
            clearPendingOidcFlow();
            state.startingOidcRedirect = false;
            stopDesktopAuthPollTimerIfIdle();
            if (res.status === 'error' && res.message) {
                takePendingProfileId();
                if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                    renderGoogleAuthGate(null, res.message);
                } else {
                    showToast(res.message, 'error');
                }
            } else if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate();
            }
        }).catch(function () {
            state.oidcPollInFlight = false;
        });
    }

    /* ----------------------------------------------------------------------
       1c. Temporary Guest Pass Handoff & Code Redemption
       ---------------------------------------------------------------------- */
    function extractGuestCallbackFromUrl() {
        var searchStr = (window.location.search || '').replace(/^\?/, '');
        var hashStr = (window.location.hash || '');
        var raw = searchStr + '&' + hashStr;
        if (raw.indexOf('sf_guest=') === -1 && raw.indexOf('sf_guest_error=') === -1) {
            return null;
        }
        var param = function (name) {
            var match = raw.match(new RegExp('(?:[#?&/]|^)' + name + '=([^&#]+)'));
            if (!match) {
                return '';
            }
            try {
                return decodeURIComponent(match[1].replace(/\+/g, ' '));
            } catch (e) {
                return match[1];
            }
        };
        var okFlag = param('sf_guest');
        var errMsg = param('sf_guest_error');
        var wpCode = param('watchparty');
        if (!okFlag && !errMsg) {
            return null;
        }
        state.justCompletedGoogleOAuth = true;
        if (typeof capturePendingWatchPartyFromUrl === 'function') {
            capturePendingWatchPartyFromUrl();
        }
        try {
            window.history.replaceState(null, document.title, window.location.pathname + '#/home');
        } catch (e) {
            window.location.hash = '#/home';
        }
        return {
            complete: okFlag === '1',
            error: errMsg,
            watchPartyCode: wpCode
        };
    }

    function applyGuestRedemptionResponse(res) {
        state.guestPassExpanded = false;
        state.adminLoginExpanded = false;
        var passLabel = res.guestPassLabel || 'Guest Pass';
        var wpRoomFromPass = String(res.guestPassWatchPartyRoomId || '').trim().toUpperCase();
        var wpItemFromPass = String(res.guestPassWatchPartyItemId || '').trim();
        var wpItemNameFromPass = String(res.guestPassWatchPartyItemName || '').trim();
        setHouseholdSession({
            token: res.sessionToken,
            authKind: 'guest_pass',
            email: '',
            username: passLabel,
            name: passLabel,
            guestPassId: res.guestPassId || '',
            lockedProfileId: res.lockedProfileId || '',
            guestPassWatchPartyRoomId: wpRoomFromPass,
            guestPassWatchPartyItemId: wpItemFromPass,
            guestPassWatchPartyItemName: wpItemNameFromPass,
            picture: '',
            expiresAt: res.expiresAt || ''
        });

        // Clear any previous Watch Party room and persist the redeemed pass's room so post-reload boot joins immediately.
        if (typeof setJoinedWatchPartyGroupId === 'function') {
            setJoinedWatchPartyGroupId('');
        }
        if (wpRoomFromPass && typeof PENDING_WATCHPARTY_KEY === 'string') {
            try {
                sessionStorage.setItem(PENDING_WATCHPARTY_KEY, JSON.stringify({
                    roomId: wpRoomFromPass,
                    itemId: wpItemFromPass,
                    capturedAt: Date.now()
                }));
            } catch (eWp) {}
        }

        var act = res.activation;
        if (act && act.accessToken && act.userId) {
            var activated = normalizeProfileModel(act.profile || { id: res.lockedProfileId, name: act.userName || passLabel }, 0);
            activated.jellyfinUserId = act.userId || activated.jellyfinUserId;
            activated.jellyfinUsername = act.userName || act.jellyfinUsername || activated.jellyfinUsername;
            activated.accessToken = act.accessToken;
            activated.serverId = act.serverId || (state.config && state.config.serverId) || '';

            if (typeof clearRemoteCastTarget === 'function') {
                clearRemoteCastTarget(true);
            }
            saveActiveProfileState(activated, true);

            var credReady = Promise.race([
                Promise.resolve(applyJellyfinServerCredentials({
                    serverId: activated.serverId,
                    userId: activated.jellyfinUserId,
                    accessToken: activated.accessToken,
                    user: act.user || null,
                    sessionInfo: act.sessionInfo || null
                })).catch(function () {}),
                new Promise(function (resolve) { setTimeout(resolve, 1500); })
            ]);

            return credReady.then(function () {
                return fetchPublicConfig(true);
            }).then(function () {
                closeOverlayGate();
                closeAccountDropdown();
                ensureHeaderWidgets();
                var normUid = normalizeGuid(activated.jellyfinUserId);
                var reloadMarked = false;
                try {
                    sessionStorage.setItem('streamflix_reload_uid', normUid || 'guest');
                    reloadMarked = true;
                } catch (e) {}
                window.location.hash = '#/home';
                // Opaque/ephemeral storage would lose the Guest Pass on reload; continue in-page instead.
                if (reloadMarked && isLocalStoragePersistent()) {
                    window.location.reload();
                } else {
                    ensureCinemaHubMounted();
                }
                return res;
            });
        }

        clearActiveProfileState(true);
        return fetchPublicConfig(true).then(function () {
            var locked = res.lockedProfileId ? findProfileById(res.lockedProfileId) : (getProfiles()[0] || null);
            if (locked) {
                return activateServerProfile(locked, '').then(function () {
                    showToast('Welcome! Guest Pass activated.', 'success');
                    if (typeof processPendingWatchPartyIfReady === 'function') {
                        processPendingWatchPartyIfReady();
                    }
                    return res;
                });
            }
            renderGoogleAuthGate(null, 'This Guest Pass profile is currently unavailable.');
            return res;
        });
    }

    function completeGuestHandoff() {
        state.verifyingGoogle = true;
        renderGoogleAuthGate('Activating your Guest Pass…');
        var dev = getJellyfinDeviceInfo();
        return apiFetch('/StreamFlix/Guest/Complete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                deviceId: dev.deviceId,
                deviceName: dev.deviceName,
                appName: dev.appName,
                appVersion: dev.appVersion
            })
        }).then(function (res) {
            state.verifyingGoogle = false;
            if (!res || !res.verified || !res.sessionToken) {
                renderGoogleAuthGate(null, (res && res.message) || 'Guest Pass could not be activated.');
                return null;
            }
            return applyGuestRedemptionResponse(res);
        }).catch(function (err) {
            state.verifyingGoogle = false;
            renderGoogleAuthGate(null, (err && err.message) || 'Guest Pass could not be activated.');
        });
    }

    function redeemGuestPassCode(rawCode) {
        var cleaned = String(rawCode || '').trim();
        var pastedWpCode = (typeof extractWatchPartyCodeFromInput === 'function')
            ? extractWatchPartyCodeFromInput(cleaned)
            : '';
        // Accept full invite URLs pasted into the code input as well as raw codes
        var urlMatch = cleaned.match(/\/StreamFlix\/Guest\/([A-Za-z0-9_-]+)/i);
        if (urlMatch && urlMatch[1]) {
            cleaned = urlMatch[1];
        }
        if (pastedWpCode && typeof PENDING_WATCHPARTY_KEY === 'string') {
            try {
                sessionStorage.setItem(PENDING_WATCHPARTY_KEY, JSON.stringify({
                    roomId: pastedWpCode,
                    itemId: '',
                    capturedAt: Date.now()
                }));
            } catch (ePasteWp) {}
        }
        var dev = getJellyfinDeviceInfo();
        return apiFetch('/StreamFlix/Guest/Redeem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: cleaned,
                deviceId: dev.deviceId,
                deviceName: dev.deviceName,
                appName: dev.appName,
                appVersion: dev.appVersion
            })
        }).then(function (res) {
            if (!res || !res.verified || !res.sessionToken) {
                var e = new Error((res && res.message) || 'Invalid or expired Guest Pass.');
                throw e;
            }
            state.justCompletedGoogleOAuth = true;
            return applyGuestRedemptionResponse(res);
        });
    }

    /* ----------------------------------------------------------------------
       2. Server-Backed Profile Activation & Navigation
       ---------------------------------------------------------------------- */
    function findViewByType(wantType) {
        var views = (state.hubData && Array.isArray(state.hubData.views)) ? state.hubData.views : [];
        var wt = String(wantType || '').toLowerCase();
        for (var i = 0; i < views.length; i++) {
            var v = views[i];
            if (!v || !v.Id) {
                continue;
            }
            var ct = (v.CollectionType || '').toLowerCase();
            var nm = (v.Name || '').toLowerCase();
            if (wt === 'movies' && (ct === 'movies' || nm.indexOf('movie') !== -1)) {
                return v;
            }
            if (wt === 'tvshows' && (ct === 'tvshows' || nm.indexOf('show') !== -1 || nm.indexOf('tv') !== -1)) {
                return v;
            }
            if (wt === 'boxsets' && (ct === 'boxsets' || nm.indexOf('collection') !== -1)) {
                return v;
            }
        }
        return null;
    }

    function fixBrokenJellyfinRoutes() {
        if (typeof enforceKidsRouteGuard === 'function' && enforceKidsRouteGuard()) {
            return;
        }
        var onHome = isOnHomeRoute();
        if (document.body) {
            document.body.classList.toggle('streamflix-on-home', onHome);
        }

        var h = window.location.hash || '';
        if (h === '#!/home.html' || h === '#!/home' || h === '#/home.html' || h === '#!/index.html' || h === '#/index.html') {
            window.location.hash = '#/home';
            return;
        }

        // If Jellyfin's React Router rendered FallbackRoute (#fallbackPage — "Page not found") on the home route
        // (e.g. after returning from Google OAuth with #access_token=...), hide the error text immediately and trigger router navigation to #/home
        var fbPage = document.querySelector('#fallbackPage:not(.hide)');
        if (fbPage && onHome) {
            fbPage.classList.add('streamflix-recovered');
            if (!state.recoveringFallbackPage && !document.getElementById('streamflix-overlay-root')) {
                state.recoveringFallbackPage = true;
                var goHomeLink = fbPage.querySelector('a.button-link, a[href="#/home"], a[href="/"]');
                if (goHomeLink && typeof goHomeLink.click === 'function') {
                    try {
                        goHomeLink.click();
                    } catch (e) {}
                }
                window.location.hash = '#/';
                setTimeout(function () {
                    window.location.hash = '#/home';
                    state.recoveringFallbackPage = false;
                }, 60);
            }
        }

        var hLower = h.toLowerCase();
        var onLiveTvRoute = hLower.indexOf('#/livetv') === 0 || hLower.indexOf('#!/livetv') === 0;
        if (document.body) {
            document.body.classList.toggle('bfx-livetv-route', onLiveTvRoute);
        }
        if (onLiveTvRoute && state.cinemaHubEnabled !== false && !(typeof isLiveTvEnabledForCurrentProfile === 'function' && isLiveTvEnabledForCurrentProfile())) {
            if (document.body) {
                document.body.classList.remove('bfx-livetv-route');
            }
            window.location.hash = '#/home';
            return;
        }
        var existingLtvBack = document.getElementById('streamflix-livetv-return-btn');
        if (onLiveTvRoute && !isGateOpen() && !isVideoPlayerActive()) {
            if (!existingLtvBack && document.body) {
                var backBtn = document.createElement('button');
                backBtn.type = 'button';
                backBtn.id = 'streamflix-livetv-return-btn';
                backBtn.className = 'bfx-livetv-return-btn';
                backBtn.innerHTML = icon('chevronLeft') + '<span>Back to Live TV</span>';
                backBtn.addEventListener('click', function () {
                    state.activeCategory = 'livetv';
                    window.location.hash = '#/home';
                    setTimeout(function () {
                        if (typeof ensureCinemaHubMounted === 'function') {
                            ensureCinemaHubMounted();
                        }
                        if (typeof renderCinemaHubContents === 'function') {
                            renderCinemaHubContents();
                        }
                    }, 35);
                });
                document.body.appendChild(backBtn);
            }
        } else if (existingLtvBack && existingLtvBack.parentNode) {
            existingLtvBack.parentNode.removeChild(existingLtvBack);
        }

        if ((hLower.indexOf('#/search') === 0 || hLower.indexOf('#!/search') === 0) && state.cinemaHubEnabled !== false) {
            state.mobileSearchOpen = true;
            var qMatch = h.match(/[?&]query=([^&]+)/i);
            if (qMatch && qMatch[1]) {
                try {
                    state.searchQuery = decodeURIComponent(qMatch[1]);
                } catch (eDec) {
                    state.searchQuery = qMatch[1];
                }
                runLiveSearch(state.searchQuery);
            }
            window.location.hash = '#/home';
            setTimeout(function () {
                ensureCinemaHubMounted();
                renderCinemaHubContents();
                var sInput = document.getElementById('streamflix-live-search-input');
                if (sInput) {
                    sInput.focus();
                }
            }, 60);
            return;
        }

        var serverId = resolveKnownServerId();
        var updatedHash = h;

        // Jellyfin's list.js controller requires parentId=, whereas top bar sometimes passes topParentId= for Collections
        if (hLower.indexOf('#/list') === 0 && updatedHash.indexOf('topParentId=') !== -1 && updatedHash.indexOf('parentId=') === -1) {
            updatedHash = updatedHash.replace(/([?&])topParentId=/i, '$1parentId=');
        }

        // Ensure #/movies and #/tv have topParentId= if previously stripped
        if (hLower.indexOf('#/movies') === 0 && updatedHash.indexOf('topParentId=') === -1) {
            var mView = findViewByType('movies');
            if (mView && mView.Id) {
                updatedHash += (updatedHash.indexOf('?') === -1 ? '?' : '&') + 'topParentId=' + encodeURIComponent(mView.Id);
            }
        } else if (hLower.indexOf('#/tv') === 0 && updatedHash.indexOf('topParentId=') === -1) {
            var tvView = findViewByType('tvshows');
            if (tvView && tvView.Id) {
                updatedHash += (updatedHash.indexOf('?') === -1 ? '?' : '&') + 'topParentId=' + encodeURIComponent(tvView.Id);
            }
        }

        // Ensure serverId= is present on #/movies, #/tv, #/list, #/livetv, and #/details so ConnectionManager.getApiClient(params.serverId) never returns undefined
        if (serverId
            && (hLower.indexOf('#/movies') === 0 || hLower.indexOf('#/tv') === 0 || hLower.indexOf('#/list') === 0 || hLower.indexOf('#/details') === 0 || hLower.indexOf('#/livetv') === 0 || hLower.indexOf('#!/livetv') === 0)
            && updatedHash.indexOf('serverId=') === -1) {
            updatedHash += (updatedHash.indexOf('?') === -1 ? '?' : '&') + 'serverId=' + encodeURIComponent(serverId);
        }

        if (updatedHash !== h) {
            window.location.hash = updatedHash;
        }
    }

    /* ----------------------------------------------------------------------
       Native Passkeys (WebAuthn / FIDO2) — strict ES5 helpers & flows
       ---------------------------------------------------------------------- */
    function isWebAuthnSecureContext() {
        try {
            var loc = window.location;
            if (!loc) {
                return false;
            }
            var host = String(loc.hostname || '').toLowerCase().replace(/\.+$/, '');
            if (!host || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.indexOf(':') !== -1) {
                return false;
            }
            if (loc.protocol === 'https:') {
                return true;
            }
            if (loc.protocol === 'http:' && (host === 'localhost' || host.slice(-10) === '.localhost')) {
                return true;
            }
            return false;
        } catch (e) {
            return false;
        }
    }

    function isWebAuthnSecureApiOrigin() {
        try {
            if (isWebAuthnSecureContext()) {
                return true;
            }
            var base = typeof apiBase === 'function' ? String(apiBase() || '') : '';
            if (base && /^https?:\/\//i.test(base) && typeof URL === 'function') {
                var parsed = new URL(base);
                var proto = String(parsed.protocol || '').toLowerCase();
                var host = String(parsed.hostname || '').toLowerCase().replace(/\.+$/, '');
                if (!host || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.indexOf(':') !== -1) {
                    return false;
                }
                if (proto === 'https:') {
                    return true;
                }
                if (proto === 'http:' && (host === 'localhost' || host.slice(-10) === '.localhost')) {
                    return true;
                }
            }
        } catch (e) {}
        return false;
    }

    function canUsePasskeyExternalBrowserRelay() {
        try {
            return Boolean(canOpenExternalSystemBrowser() && isWebAuthnSecureApiOrigin());
        } catch (e) {
            return false;
        }
    }

    function isPasskeyBrowserSupported() {
        try {
            // Inside embedded native WebViews (Android WebView, iOS WKWebView, JMP QtWebEngine),
            // use the system-browser relay when NativeShell.openUrl is available, and hide direct
            // WebAuthn in WebViews lacking NativeShell.openUrl.
            if (isNativeWebViewHost()) {
                return canUsePasskeyExternalBrowserRelay();
            }
            return Boolean(
                typeof window !== 'undefined'
                && typeof window.PublicKeyCredential === 'function'
                && typeof navigator !== 'undefined'
                && navigator.credentials
                && typeof navigator.credentials.get === 'function'
                && typeof navigator.credentials.create === 'function'
                && isWebAuthnSecureContext()
            );
        } catch (e) {
            return false;
        }
    }

    function isPasskeySignInAvailable() {
        return Boolean(state.config && state.config.enablePasskeys && isPasskeyBrowserSupported());
    }

    function buildPasskeyRelayLaunchUrl(stateId) {
        return apiBase()
            + '/StreamFlix/Passkeys/Relay/Launch?stateId=' + encodeURIComponent(stateId || '');
    }

    function savePendingPasskeyLoginRelay(stateId, pollSecret, verificationCode) {
        if (!stateId || !pollSecret) {
            return;
        }
        var payload = JSON.stringify({
            stateId: String(stateId),
            pollSecret: String(pollSecret),
            verificationCode: String(verificationCode || ''),
            startedAt: Date.now()
        });
        try { sessionStorage.setItem(PASSKEY_LOGIN_RELAY_PENDING_KEY, payload); } catch (e1) {}
        try { localStorage.setItem(PASSKEY_LOGIN_RELAY_PENDING_KEY, payload); } catch (e2) {}
    }

    function loadPendingPasskeyLoginRelay() {
        var raw = '';
        try { raw = sessionStorage.getItem(PASSKEY_LOGIN_RELAY_PENDING_KEY) || ''; } catch (e1) {}
        if (!raw) {
            try { raw = localStorage.getItem(PASSKEY_LOGIN_RELAY_PENDING_KEY) || ''; } catch (e2) {}
        }
        if (!raw) {
            return null;
        }
        try {
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.stateId || !parsed.pollSecret) {
                clearPendingPasskeyLoginRelay();
                return null;
            }
            if (parsed.startedAt && (Date.now() - Number(parsed.startedAt) > 5 * 60 * 1000)) {
                clearPendingPasskeyLoginRelay();
                return null;
            }
            return parsed;
        } catch (e3) {
            clearPendingPasskeyLoginRelay();
            return null;
        }
    }

    function clearPendingPasskeyLoginRelay() {
        try { sessionStorage.removeItem(PASSKEY_LOGIN_RELAY_PENDING_KEY); } catch (e1) {}
        try { localStorage.removeItem(PASSKEY_LOGIN_RELAY_PENDING_KEY); } catch (e2) {}
    }

    function savePendingPasskeyRegisterRelay(stateId, pollSecret, profileId, profileName) {
        if (!stateId || !pollSecret) {
            return;
        }
        var payload = JSON.stringify({
            stateId: String(stateId),
            pollSecret: String(pollSecret),
            profileId: String(profileId || ''),
            profileName: String(profileName || ''),
            startedAt: Date.now()
        });
        try { sessionStorage.setItem(PASSKEY_REGISTER_RELAY_PENDING_KEY, payload); } catch (e1) {}
        try { localStorage.setItem(PASSKEY_REGISTER_RELAY_PENDING_KEY, payload); } catch (e2) {}
    }

    function loadPendingPasskeyRegisterRelay() {
        var raw = '';
        try { raw = sessionStorage.getItem(PASSKEY_REGISTER_RELAY_PENDING_KEY) || ''; } catch (e1) {}
        if (!raw) {
            try { raw = localStorage.getItem(PASSKEY_REGISTER_RELAY_PENDING_KEY) || ''; } catch (e2) {}
        }
        if (!raw) {
            return null;
        }
        try {
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.stateId || !parsed.pollSecret) {
                clearPendingPasskeyRegisterRelay();
                return null;
            }
            if (parsed.startedAt && (Date.now() - Number(parsed.startedAt) > 4 * 60 * 1000)) {
                clearPendingPasskeyRegisterRelay();
                return null;
            }
            return parsed;
        } catch (e3) {
            clearPendingPasskeyRegisterRelay();
            return null;
        }
    }

    function clearPendingPasskeyRegisterRelay() {
        try { sessionStorage.removeItem(PASSKEY_REGISTER_RELAY_PENDING_KEY); } catch (e1) {}
        try { localStorage.removeItem(PASSKEY_REGISTER_RELAY_PENDING_KEY); } catch (e2) {}
    }

    function cancelPendingPasskeyRegisterRelay() {
        var pending = loadPendingPasskeyRegisterRelay();
        clearPendingPasskeyRegisterRelay();
        stopDesktopAuthPollTimerIfIdle();
        var cb = state.passkeyRegisterRelayCallback;
        state.passkeyRegisterRelayCallback = null;
        if (pending && pending.stateId) {
            apiFetch('/StreamFlix/Passkeys/Relay/Cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stateId: pending.stateId })
            }).catch(function () {});
        }
        if (cb && typeof cb.reject === 'function') {
            var err = new Error('Passkey registration was cancelled.');
            err.cancelled = true;
            cb.reject(err);
        }
    }

    function cancelAllPendingPasskeyRelaysServerSide() {
        var pendingLogin = loadPendingPasskeyLoginRelay();
        var pendingReg = loadPendingPasskeyRegisterRelay();
        state.startingPasskeyRelay = false;
        state.passkeyInFlight = false;
        state.passkeyRegisterRelayCallback = null;
        clearPendingPasskeyLoginRelay();
        clearPendingPasskeyRegisterRelay();
        stopDesktopAuthPollTimerIfIdle();
        if (pendingLogin && pendingLogin.stateId) {
            apiFetch('/StreamFlix/Passkeys/Relay/Cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stateId: pendingLogin.stateId })
            }).catch(function () {});
        }
        if (pendingReg && pendingReg.stateId) {
            apiFetch('/StreamFlix/Passkeys/Relay/Cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stateId: pendingReg.stateId })
            }).catch(function () {});
        }
    }

    function pollPendingPasskeyLoginRelayIfActive() {
        if (state.passkeyRelayPollInFlight || state.verifyingGoogle) {
            return;
        }
        var pendingFlow = loadPendingPasskeyLoginRelay();
        if (!pendingFlow || !pendingFlow.stateId || !pendingFlow.pollSecret) {
            return;
        }
        var flowStateId = pendingFlow.stateId;
        state.passkeyRelayPollInFlight = true;
        apiFetch('/StreamFlix/Passkeys/Relay/Poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stateId: flowStateId,
                pollSecret: pendingFlow.pollSecret
            })
        }).then(function (res) {
            state.passkeyRelayPollInFlight = false;
            var activeFlow = loadPendingPasskeyLoginRelay();
            if (!activeFlow || activeFlow.stateId !== flowStateId) {
                return;
            }
            if (!res || !res.status || res.status === 'pending') {
                return;
            }
            clearPendingPasskeyLoginRelay();
            state.startingPasskeyRelay = false;
            state.passkeyInFlight = false;
            stopDesktopAuthPollTimerIfIdle();
            if (res.status === 'complete' && res.verified && res.sessionToken) {
                applyVerifiedPasskeyLoginResult(res);
                return;
            }
            if (res.status === 'error' && res.message) {
                if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                    renderGoogleAuthGate(null, res.message);
                } else {
                    showToast(res.message, 'error');
                }
            } else if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate();
            }
        }).catch(function (err) {
            state.passkeyRelayPollInFlight = false;
            if (!err || (err.status !== 401 && err.status !== 403 && err.status !== 404)) {
                return;
            }
            var activeFlow = loadPendingPasskeyLoginRelay();
            if (!activeFlow || activeFlow.stateId !== flowStateId) {
                return;
            }
            clearPendingPasskeyLoginRelay();
            state.startingPasskeyRelay = false;
            state.passkeyInFlight = false;
            stopDesktopAuthPollTimerIfIdle();
            var errMsg = (err && err.message) || 'Passkey session is no longer valid.';
            if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                renderGoogleAuthGate(null, errMsg);
            } else {
                showToast(errMsg, 'error');
            }
        });
    }

    function pollPendingPasskeyRegisterRelayIfActive() {
        if (state.passkeyRegisterRelayPollInFlight) {
            return;
        }
        var pendingFlow = loadPendingPasskeyRegisterRelay();
        if (!pendingFlow || !pendingFlow.stateId || !pendingFlow.pollSecret) {
            return;
        }
        var flowStateId = pendingFlow.stateId;
        state.passkeyRegisterRelayPollInFlight = true;
        apiFetch('/StreamFlix/Passkeys/Relay/Poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                stateId: flowStateId,
                pollSecret: pendingFlow.pollSecret
            })
        }).then(function (res) {
            state.passkeyRegisterRelayPollInFlight = false;
            var activeFlow = loadPendingPasskeyRegisterRelay();
            if (!activeFlow || activeFlow.stateId !== flowStateId) {
                return;
            }
            if (!res || !res.status || res.status === 'pending') {
                return;
            }
            clearPendingPasskeyRegisterRelay();
            stopDesktopAuthPollTimerIfIdle();
            var cb = state.passkeyRegisterRelayCallback;
            state.passkeyRegisterRelayCallback = null;
            if (res.status === 'complete' && res.ok) {
                if (cb && typeof cb.resolve === 'function') {
                    cb.resolve(res);
                } else {
                    var nextCount = Array.isArray(res.passkeys) ? res.passkeys.length : null;
                    if (nextCount !== null && state.activeProfile && state.activeProfile.id === pendingFlow.profileId) {
                        state.activeProfile.passkeyCount = nextCount;
                        saveActiveProfileState(state.activeProfile, false);
                    }
                    showToast('Passkey saved for ' + (pendingFlow.profileName || 'your profile') + '.', 'success');
                }
                return;
            }
            var errMsg = (res.status === 'error' && res.message)
                ? res.message
                : 'Passkey registration expired. Please try again.';
            if (cb && typeof cb.reject === 'function') {
                cb.reject(new Error(errMsg));
            } else {
                showToast(errMsg, 'info');
            }
        }).catch(function (err) {
            state.passkeyRegisterRelayPollInFlight = false;
            if (!err || (err.status !== 401 && err.status !== 403 && err.status !== 404)) {
                return;
            }
            var activeFlow = loadPendingPasskeyRegisterRelay();
            if (!activeFlow || activeFlow.stateId !== flowStateId) {
                return;
            }
            clearPendingPasskeyRegisterRelay();
            stopDesktopAuthPollTimerIfIdle();
            var cb = state.passkeyRegisterRelayCallback;
            state.passkeyRegisterRelayCallback = null;
            var errMsg = (err && err.message) || 'Passkey registration expired. Please try again.';
            if (cb && typeof cb.reject === 'function') {
                cb.reject(new Error(errMsg));
            } else {
                showToast(errMsg, 'info');
            }
        });
    }

    function sfBase64UrlToUint8Array(base64Url) {
        var clean = String(base64Url || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
        var pad = clean.length % 4;
        if (pad === 2) {
            clean += '==';
        } else if (pad === 3) {
            clean += '=';
        } else if (pad === 1) {
            throw new Error('Invalid base64url input.');
        }
        var bin = atob(clean);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) {
            out[i] = bin.charCodeAt(i);
        }
        return out;
    }

    function sfArrayBufferToBase64Url(buf) {
        var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0);
        var bin = '';
        for (var i = 0; i < bytes.length; i++) {
            bin += String.fromCharCode(bytes[i]);
        }
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function detectDefaultPasskeyDeviceLabel() {
        try {
            var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? String(navigator.userAgent) : '';
            var browser = 'Browser';
            if (/Edg\//i.test(ua)) { browser = 'Edge'; }
            else if (/OPR\//i.test(ua)) { browser = 'Opera'; }
            else if (/Firefox\//i.test(ua)) { browser = 'Firefox'; }
            else if (/Chrome\//i.test(ua)) { browser = 'Chrome'; }
            else if (/Safari\//i.test(ua)) { browser = 'Safari'; }

            if (/iPhone/i.test(ua)) { return 'iPhone'; }
            if (/iPad/i.test(ua)) { return 'iPad'; }
            if (/Android/i.test(ua)) { return 'Android Device'; }
            if (/Macintosh|Mac OS X/i.test(ua)) { return browser + ' on Mac'; }
            if (/Windows/i.test(ua)) { return browser + ' on Windows'; }
            if (/CrOS/i.test(ua)) { return 'Chromebook'; }
            if (/Linux/i.test(ua)) { return browser + ' on Linux'; }
            return browser;
        } catch (e) {
            return 'This Device';
        }
    }

    function mapWebAuthnBrowserError(err, isRegister) {
        if (!err) {
            return isRegister ? 'Could not register passkey.' : 'Passkey sign-in failed.';
        }
        var name = String(err.name || '');
        if (name === 'NotAllowedError' || name === 'AbortError') {
            return isRegister
                ? 'Passkey registration was cancelled or timed out.'
                : 'Passkey sign-in was cancelled or timed out.';
        }
        if (name === 'InvalidStateError') {
            return 'This authenticator already has a passkey registered for this profile.';
        }
        if (name === 'SecurityError') {
            return 'Passkeys require HTTPS (or localhost) with a valid domain name (SF-AUTH-115).';
        }
        if (name === 'NotSupportedError') {
            return 'This browser or device does not support passkeys.';
        }
        return err.message || (isRegister ? 'Could not register passkey.' : 'Passkey sign-in failed.');
    }

    function applyVerifiedPasskeyLoginResult(res) {
        stopTvPairSignInPolling();
        stopTvQuickConnectPolling();
        state.tvPairData = null;
        state.tvQuickConnectData = null;
        state.tvQuickConnectExpanded = false;
        state.tvQrExpanded = false;
        state.adminLoginExpanded = false;
        state.guestPassExpanded = false;
        state.explicitAuthPrompt = false;
        state.legacyProfileToMigrate = null;

        setHouseholdSession({
            token: res.sessionToken,
            authKind: res.authKind || (res.isAdmin ? 'passkey_admin' : 'passkey'),
            providerName: '',
            email: '',
            username: res.username || '',
            userId: res.userId || '',
            name: res.name || res.username || '',
            picture: '',
            isAdmin: Boolean(res.isAdmin),
            lockedProfileId: res.profileId || '',
            expiresAt: res.expiresAt || ''
        });

        var pendingId = takePendingProfileId();
        var prevProfileId = state.activeProfile ? state.activeProfile.id : '';
        var prevUserId = (state.activeProfile && state.activeProfile.jellyfinUserId)
            || (window.ApiClient && typeof window.ApiClient.getCurrentUserId === 'function' ? window.ApiClient.getCurrentUserId() : '');
        if (res.jellyfinAccessToken && res.userId && res.profile) {
            var activated = normalizeProfileModel(res.profile, 0);
            activated.jellyfinUserId = res.userId || activated.jellyfinUserId;
            activated.jellyfinUsername = res.username || activated.jellyfinUsername;
            activated.accessToken = res.jellyfinAccessToken;
            activated.serverId = res.serverId || (state.config && state.config.serverId) || '';

            if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
                stopStreamFlixAudioMiniPlayer();
            }
            if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                try { state.activeDetailModal.close(true); } catch (eDm) {}
                state.activeDetailModal = null;
            }
            if (document.body) {
                document.body.classList.remove('streamflix-modal-open');
            }

            saveActiveProfileState(activated, true);
            if (activated.isAdmin && activated.accessToken && activated.jellyfinUserId) {
                saveAdminAuth({
                    userId: activated.jellyfinUserId,
                    userName: activated.jellyfinUsername || activated.name,
                    accessToken: activated.accessToken,
                    serverId: activated.serverId,
                    user: res.user || null
                });
            } else {
                clearAdminAuth();
            }

            var normNewUid = normalizeGuid(activated.jellyfinUserId);
            var normPrevUid = normalizeGuid(prevUserId);
            if (activated.id !== prevProfileId || normNewUid !== normPrevUid) {
                if (typeof clearRemoteCastTarget === 'function') {
                    clearRemoteCastTarget(true);
                }
                if (state.config) {
                    state.config.showcaseItems = [];
                    state.config.serverLibraries = [];
                }
                try { localStorage.removeItem(SHOWCASE_ITEMS_KEY); } catch (eSc) {}
            }

            if (state.config) {
                state.config.isAdmin = Boolean(activated.isAdmin);
                if (!state.config.isAdmin) {
                    state.config.serverUsers = [];
                    state.config.approvedGoogleAccounts = [];
                    state.config.approvedOidcUsers = [];
                }
                if (res.serverId) {
                    state.config.serverId = res.serverId;
                }
                if (Array.isArray(state.config.profiles)) {
                    for (var pIdx = 0; pIdx < state.config.profiles.length; pIdx++) {
                        if (state.config.profiles[pIdx].id === activated.id) {
                            state.config.profiles[pIdx].jellyfinUserId = activated.jellyfinUserId;
                            state.config.profiles[pIdx].jellyfinUsername = activated.jellyfinUsername;
                            break;
                        }
                    }
                }
                persistCachedConfigSnapshot(state.config);
            }

            applyJellyfinServerCredentials({
                serverId: activated.serverId,
                userId: activated.jellyfinUserId,
                accessToken: activated.accessToken,
                user: res.user || null,
                sessionInfo: res.sessionInfo || null
            });

            closeOverlayGate();
            closeAccountDropdown();
            if (typeof clearKidsExitSession === 'function') {
                clearKidsExitSession();
            }
            if (typeof sanitizeCoWatchForActiveProfile === 'function') {
                sanitizeCoWatchForActiveProfile();
            }
            state.kidsWorld = 'all';
            ensureHeaderWidgets();
            if (typeof applyVisualPresetAndDensity === 'function') {
                applyVisualPresetAndDensity();
            }
            abortNavigationEpoch('profile');
            if (typeof cancelPendingSearch === 'function') {
                cancelPendingSearch();
            }
            if (typeof stopHeroVideoPreview === 'function') {
                stopHeroVideoPreview(false);
            }
            state.itemCache = {};
            state.personalRowsByUser = {};
            state.heroTrailerCache = {};
            state.heroTrailerInFlight = {};
            state.browseFilter = null;
            state.libraryBrowser = null;
            state.libraryViewData = {};
            state.liveTvData = null;
            state.liveTvEpg = null;
            state.hotTabExtra = null;
            state.searchQuery = '';
            state.searchResults = null;
            state.seerrSearchResults = null;
            if (typeof osdState !== 'undefined' && osdState) {
                osdState.episodesCache = {};
                osdState.segmentsCache = {};
            }
            if (typeof resetMediaHubState === 'function') {
                resetMediaHubState();
            }
            if (typeof resetDiscoverySocialState === 'function') {
                resetDiscoverySocialState();
            }
            if (typeof resetSeerrDiscoverState === 'function') {
                resetSeerrDiscoverState();
            }
            state.hubData.userId = null;
            state.hubData.loaded = false;
            state.hubData.loading = false;
            var existingHub = document.getElementById('streamflix-cinema-hub');
            if (existingHub && existingHub.parentNode) {
                existingHub.parentNode.removeChild(existingHub);
            }

            Promise.resolve(completePendingTvPairApprovalIfAny()).then(function () {
                var hasFallbackPage = Boolean(document.querySelector('#fallbackPage:not(.hide)'));
                var hasLoginPage = typeof isOnJellyfinLoginPage === 'function' && isOnJellyfinLoginPage();
                var missingHomePage = !document.getElementById('indexPage');
                var lastReloadUid = '';
                var lastLoginReloadTs = 0;
                try {
                    lastReloadUid = sessionStorage.getItem('streamflix_reload_uid') || '';
                    lastLoginReloadTs = Number(sessionStorage.getItem('streamflix_login_reload_ts') || 0);
                } catch (eRel) {}
                var needsLoginPageBoot = hasLoginPage && (!lastLoginReloadTs || (Date.now() - lastLoginReloadTs > 8000));
                var shouldReload = isLocalStoragePersistent() && (hasFallbackPage
                    || needsLoginPageBoot
                    || (normNewUid && normNewUid !== normPrevUid && lastReloadUid !== normNewUid)
                    || (missingHomePage && lastReloadUid !== normNewUid));
                if (shouldReload) {
                    try {
                        sessionStorage.setItem('streamflix_reload_uid', normNewUid || 'reloaded');
                        if (needsLoginPageBoot) {
                            sessionStorage.setItem('streamflix_login_reload_ts', String(Date.now()));
                        }
                    } catch (eSetRel) {}
                    window.location.hash = '#/home';
                    window.location.reload();
                    return null;
                }
                if (window.location.hash !== '#/home') {
                    window.location.hash = '#/home';
                }
                return fetchPublicConfig(true).then(function () {
                    ensureCinemaHubMounted();
                    if (!state.hubData.loading && !state.hubData.loaded) {
                        loadCinemaHubData(false);
                    }
                    showToast('Signed in with passkey as ' + (activated.name || res.name || 'Member'), 'success');
                });
            }).catch(function () {
                if (window.location.hash !== '#/home') {
                    window.location.hash = '#/home';
                }
                ensureCinemaHubMounted();
                if (!state.hubData.loading && !state.hubData.loaded) {
                    loadCinemaHubData(false);
                }
            });
            return;
        }

        clearActiveProfileState(true);
        clearLocalJellyfinAuth();
        Promise.resolve(completePendingTvPairApprovalIfAny()).then(function () {
            return fetchPublicConfig(true);
        }).then(function () {
            var target = (res.profileId ? findProfileById(res.profileId) : null) || (pendingId ? findProfileById(pendingId) : null);
            renderProfilePickerGate();
            if (target) {
                handleSelectProfile(target);
            } else {
                showToast('Signed in with passkey', 'success');
            }
        });
    }

    function startPasskeySignIn() {
        if (!isPasskeySignInAvailable()) {
            showToast('Passkeys require HTTPS (or localhost) and must be enabled in StreamFlix settings.', 'error');
            return;
        }
        if (state.passkeyInFlight || state.startingPasskeyRelay || state.verifyingGoogle || state.startingOidcRedirect || state.startingGoogleDesktopRelay) {
            return;
        }
        if (typeof isKidsProfileActive === 'function' && isKidsProfileActive()) {
            showToast('Exit Kids Mode with an adult PIN before switching accounts.', 'error');
            return;
        }

        if (canUsePasskeyExternalBrowserRelay()) {
            state.startingPasskeyRelay = true;
            state.passkeyInFlight = true;
            renderGoogleAuthGate('Finish passkey sign-in in your browser…');
            var relayDev = getJellyfinDeviceInfo();
            apiFetch('/StreamFlix/Passkeys/Relay/Login/Begin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    deviceId: relayDev.deviceId,
                    deviceName: relayDev.deviceName,
                    appName: relayDev.appName,
                    appVersion: relayDev.appVersion
                })
            }).then(function (relayRes) {
                if (!relayRes || !relayRes.stateId || !relayRes.pollSecret) {
                    throw new Error((relayRes && relayRes.message) || 'Could not start passkey sign-in.');
                }
                savePendingPasskeyLoginRelay(relayRes.stateId, relayRes.pollSecret, relayRes.verificationCode || '');
                ensureDesktopAuthPollTimer();
                var waitMsg = relayRes.verificationCode
                    ? ('Finish passkey sign-in in your browser (Code: ' + String(relayRes.verificationCode).replace(/-/g, '\u2011') + ')…')
                    : 'Finish passkey sign-in in your browser…';
                renderGoogleAuthGate(waitMsg);
                if (!openExternalSystemBrowserUrl(buildPasskeyRelayLaunchUrl(relayRes.stateId))) {
                    throw new Error('Could not open your system browser for passkey sign-in.');
                }
            }).catch(function (err) {
                state.startingPasskeyRelay = false;
                state.passkeyInFlight = false;
                clearPendingPasskeyLoginRelay();
                stopDesktopAuthPollTimerIfIdle();
                var msg = (err && err.message) || 'Could not start passkey sign-in.';
                if (!hasHouseholdAccess() || state.explicitAuthPrompt) {
                    renderGoogleAuthGate(null, msg);
                } else {
                    showToast(msg, 'error');
                }
            });
            return;
        }

        state.passkeyInFlight = true;
        renderGoogleAuthGate('Waiting for your passkey…');

        var challengeId = '';
        apiFetch('/StreamFlix/Passkeys/Login/Begin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        }).then(function (beginRes) {
            if (!beginRes || !beginRes.challengeId || !beginRes.publicKey || !beginRes.publicKey.challenge) {
                throw new Error((beginRes && beginRes.message) || 'Could not start passkey sign-in.');
            }
            challengeId = String(beginRes.challengeId);
            var pk = beginRes.publicKey;
            var publicKeyOpts = {
                challenge: sfBase64UrlToUint8Array(pk.challenge),
                rpId: String(pk.rpId || ''),
                timeout: typeof pk.timeout === 'number' ? pk.timeout : 120000,
                userVerification: pk.userVerification || 'required'
            };
            if (Array.isArray(pk.allowCredentials) && pk.allowCredentials.length > 0) {
                publicKeyOpts.allowCredentials = pk.allowCredentials.map(function (c) {
                    return {
                        type: c.type || 'public-key',
                        id: sfBase64UrlToUint8Array(c.id)
                    };
                });
            }
            return navigator.credentials.get({ publicKey: publicKeyOpts });
        }).then(function (cred) {
            if (!cred || !cred.response) {
                throw new Error('No passkey credential was returned by this device.');
            }
            renderGoogleAuthGate('Verifying passkey…');
            var dev = getJellyfinDeviceInfo();
            var rawIdB64 = cred.rawId ? sfArrayBufferToBase64Url(cred.rawId) : String(cred.id || '');
            return apiFetch('/StreamFlix/Passkeys/Login/Complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    challengeId: challengeId,
                    credentialId: rawIdB64,
                    clientDataJSON: sfArrayBufferToBase64Url(cred.response.clientDataJSON),
                    authenticatorData: sfArrayBufferToBase64Url(cred.response.authenticatorData),
                    signature: sfArrayBufferToBase64Url(cred.response.signature),
                    deviceId: dev.deviceId,
                    deviceName: dev.deviceName,
                    appName: dev.appName,
                    appVersion: dev.appVersion
                })
            });
        }).then(function (res) {
            state.passkeyInFlight = false;
            if (!res || !res.verified || !res.sessionToken) {
                throw new Error((res && res.message) || 'Passkey verification failed.');
            }
            applyVerifiedPasskeyLoginResult(res);
        }).catch(function (err) {
            state.passkeyInFlight = false;
            var errName = err && String(err.name || '');
            if (errName === 'NotAllowedError' || errName === 'AbortError') {
                renderGoogleAuthGate();
                return;
            }
            var msg = (err && err.status)
                ? (err.message || 'Passkey sign-in failed.')
                : mapWebAuthnBrowserError(err, false);
            renderGoogleAuthGate(null, msg);
        });
    }

    function registerProfilePasskey(profileId, label, currentPin) {
        if (!isPasskeyBrowserSupported()) {
            return Promise.reject(new Error('Passkeys require HTTPS (or localhost) in a supported browser (SF-AUTH-115).'));
        }
        var cleanLabel = String(label || '').trim().slice(0, 48) || detectDefaultPasskeyDeviceLabel();
        if (canUsePasskeyExternalBrowserRelay()) {
            var targetProf = profileId ? findProfileById(profileId) : state.activeProfile;
            var targetProfName = (targetProf && targetProf.name) || (state.activeProfile && state.activeProfile.name) || 'this profile';
            return confirmDialog({
                title: 'Continue in System Browser?',
                message: getBrandName() + ' will open your device\'s browser to register the passkey "' + cleanLabel + '" for ' + targetProfName + '. You will be asked to confirm again in your browser before saving.',
                confirmText: 'Open Browser'
            }).then(function (confirmed) {
                if (!confirmed) {
                    var cancelErr = new Error('Passkey registration was cancelled.');
                    cancelErr.cancelled = true;
                    throw cancelErr;
                }
                return apiFetch('/StreamFlix/Passkeys/Relay/Register/Begin', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        profileId: profileId || '',
                        label: cleanLabel,
                        currentPin: currentPin || ''
                    })
                });
            }).then(function (beginRes) {
                if (!beginRes || !beginRes.stateId || !beginRes.pollSecret) {
                    throw new Error((beginRes && beginRes.message) || 'Could not start passkey registration.');
                }
                return new Promise(function (resolve, reject) {
                    state.passkeyRegisterRelayCallback = { resolve: resolve, reject: reject };
                    savePendingPasskeyRegisterRelay(beginRes.stateId, beginRes.pollSecret, beginRes.profileId || profileId, beginRes.profileName || targetProfName);
                    ensureDesktopAuthPollTimer();
                    if (!openExternalSystemBrowserUrl(buildPasskeyRelayLaunchUrl(beginRes.stateId))) {
                        state.passkeyRegisterRelayCallback = null;
                        clearPendingPasskeyRegisterRelay();
                        stopDesktopAuthPollTimerIfIdle();
                        reject(new Error('Could not open your system browser to register a passkey.'));
                    }
                });
            });
        }
        var challengeId = '';
        return apiFetch('/StreamFlix/Passkeys/Register/Begin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                profileId: profileId || '',
                label: cleanLabel,
                currentPin: currentPin || ''
            })
        }).then(function (beginRes) {
            if (!beginRes || !beginRes.challengeId || !beginRes.publicKey || !beginRes.publicKey.challenge) {
                throw new Error((beginRes && beginRes.message) || 'Could not start passkey registration.');
            }
            challengeId = String(beginRes.challengeId);
            var pk = beginRes.publicKey;
            var createOpts = {
                challenge: sfBase64UrlToUint8Array(pk.challenge),
                rp: pk.rp,
                user: {
                    id: sfBase64UrlToUint8Array(pk.user && pk.user.id),
                    name: String((pk.user && pk.user.name) || 'member'),
                    displayName: String((pk.user && pk.user.displayName) || 'Member')
                },
                pubKeyCredParams: Array.isArray(pk.pubKeyCredParams) ? pk.pubKeyCredParams : [
                    { type: 'public-key', alg: -7 },
                    { type: 'public-key', alg: -257 }
                ],
                timeout: typeof pk.timeout === 'number' ? pk.timeout : 120000,
                attestation: pk.attestation || 'none',
                authenticatorSelection: pk.authenticatorSelection || {
                    residentKey: 'required',
                    requireResidentKey: true,
                    userVerification: 'required'
                },
                excludeCredentials: Array.isArray(pk.excludeCredentials)
                    ? pk.excludeCredentials.map(function (c) {
                        return {
                            type: c.type || 'public-key',
                            id: sfBase64UrlToUint8Array(c.id)
                        };
                    })
                    : []
            };
            return navigator.credentials.create({ publicKey: createOpts });
        }).then(function (cred) {
            if (!cred || !cred.response || !cred.response.attestationObject || !cred.response.clientDataJSON) {
                throw new Error('No passkey attestation was returned by this device.');
            }
            var transports = [];
            try {
                if (typeof cred.response.getTransports === 'function') {
                    var rawTransports = cred.response.getTransports();
                    if (Array.isArray(rawTransports)) {
                        transports = rawTransports.slice(0, 6);
                    }
                }
            } catch (eTr) {}
            return apiFetch('/StreamFlix/Passkeys/Register/Complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    challengeId: challengeId,
                    label: cleanLabel,
                    clientDataJSON: sfArrayBufferToBase64Url(cred.response.clientDataJSON),
                    attestationObject: sfArrayBufferToBase64Url(cred.response.attestationObject),
                    transports: transports
                })
            });
        }).catch(function (err) {
            if (err && err.status) {
                throw err;
            }
            throw new Error(mapWebAuthnBrowserError(err, true));
        });
    }

    function activateServerProfile(profile, suppliedPin, extraOpts) {
        extraOpts = extraOpts || {};
        var dev = getJellyfinDeviceInfo();
        var prevProfileId = state.activeProfile ? state.activeProfile.id : '';
        var prevUserId = (state.activeProfile && state.activeProfile.jellyfinUserId)
            || (window.ApiClient && typeof window.ApiClient.getCurrentUserId === 'function' ? window.ApiClient.getCurrentUserId() : '');
        var exitingKidsId = extraOpts.exitingKidsProfileId
            || ((state.activeProfile && state.activeProfile.isKids && !profile.isKids) ? state.activeProfile.id : '');
        var adultExitPinVal = extraOpts.usePinAsAdultExit
            ? (suppliedPin || '')
            : (extraOpts.adultExitPin || '');
        state.activatingProfileId = profile.id;
        return apiFetch('/StreamFlix/Profiles/Activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                profileId: profile.id,
                pin: suppliedPin || '',
                pinCode: suppliedPin || '',
                exitingKidsProfileId: exitingKidsId,
                adultExitPin: adultExitPinVal,
                deviceId: dev.deviceId,
                deviceName: dev.deviceName,
                appName: dev.appName,
                appVersion: dev.appVersion
            })
        }).then(function (res) {
            state.activatingProfileId = null;
            state.explicitAuthPrompt = false;
            state.legacyProfileToMigrate = null;
            var activated = normalizeProfileModel(res.profile || profile, 0);
            activated.jellyfinUserId = res.userId || activated.jellyfinUserId;
            activated.jellyfinUsername = res.userName || res.jellyfinUsername || activated.jellyfinUsername;
            activated.accessToken = res.accessToken;
            activated.serverId = res.serverId || (state.config && state.config.serverId) || '';

            // Stop any playing Audio Mini-Player or open Detail Modal before switching the active profile/token
            if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
                stopStreamFlixAudioMiniPlayer();
            }
            if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                try { state.activeDetailModal.close(true); } catch (eDm) {}
                state.activeDetailModal = null;
            }
            if (document.body) {
                document.body.classList.remove('streamflix-modal-open');
            }

            saveActiveProfileState(activated, true);

            if (activated.isAdmin && activated.accessToken && activated.jellyfinUserId && !isGuestPassSession()) {
                saveAdminAuth({
                    userId: activated.jellyfinUserId,
                    userName: activated.jellyfinUsername || activated.name,
                    accessToken: activated.accessToken,
                    serverId: activated.serverId,
                    user: res.user || null
                });
            } else {
                clearAdminAuth();
            }

            // Profile-scoped artwork/library lists must be dropped before CACHED_CONFIG_KEY is persisted (and before any reload)
            var normNewUid = normalizeGuid(activated.jellyfinUserId);
            var normPrevUid = normalizeGuid(prevUserId);
            if (activated.id !== prevProfileId || normNewUid !== normPrevUid) {
                if (typeof clearRemoteCastTarget === 'function') {
                    clearRemoteCastTarget(true);
                }
                if (state.config) {
                    state.config.showcaseItems = [];
                    state.config.serverLibraries = [];
                }
                try { localStorage.removeItem(SHOWCASE_ITEMS_KEY); } catch (eSc) {}
            }

            if (state.config) {
                state.config.isAdmin = Boolean(activated.isAdmin) && !isGuestPassSession();
                if (!state.config.isAdmin) {
                    state.config.serverUsers = [];
                    state.config.approvedGoogleAccounts = [];
                    state.config.approvedOidcUsers = [];
                }
                if (res.serverId) {
                    state.config.serverId = res.serverId;
                }
                if (Array.isArray(state.config.profiles)) {
                    for (var i = 0; i < state.config.profiles.length; i++) {
                        if (state.config.profiles[i].id === activated.id) {
                            state.config.profiles[i].jellyfinUserId = activated.jellyfinUserId;
                            state.config.profiles[i].jellyfinUsername = activated.jellyfinUsername;
                            break;
                        }
                    }
                }
                persistCachedConfigSnapshot(state.config);
            }

            applyJellyfinServerCredentials({
                serverId: activated.serverId,
                userId: activated.jellyfinUserId,
                accessToken: activated.accessToken,
                user: res.user || null,
                sessionInfo: res.sessionInfo || null
            });

            closeOverlayGate();
            closeAccountDropdown();
            if (typeof clearKidsExitSession === 'function') {
                clearKidsExitSession();
            }
            if (activated.isKids && typeof leaveWatchPartyRoom === 'function' && typeof watchPartyState !== 'undefined' && watchPartyState.activeGroup) {
                leaveWatchPartyRoom();
            }
            if (typeof sanitizeCoWatchForActiveProfile === 'function') {
                sanitizeCoWatchForActiveProfile();
            }
            state.kidsWorld = 'all';
            ensureHeaderWidgets();
            if (typeof applyVisualPresetAndDensity === 'function') {
                applyVisualPresetAndDensity();
            }

            // Reset Cinema Hub, search, browse filter, and per-user item/episode caches for the newly selected profile
            abortNavigationEpoch('profile');
            if (typeof cancelPendingSearch === 'function') {
                cancelPendingSearch();
            }
            if (typeof stopHeroVideoPreview === 'function') {
                stopHeroVideoPreview(false);
            }
            state.itemCache = {};
            state.personalRowsByUser = {};
            state.heroTrailerCache = {};
            state.heroTrailerInFlight = {};
            state.browseFilter = null;
            state.libraryBrowser = null;
            state.libraryViewData = {};
            state.liveTvData = null;
            state.liveTvEpg = null;
            state.hotTabExtra = null;
            if (typeof resetMediaHubState === 'function') {
                resetMediaHubState();
            }
            if (typeof resetDiscoverySocialState === 'function') {
                resetDiscoverySocialState();
            }
            if (typeof resetSeerrDiscoverState === 'function') {
                resetSeerrDiscoverState();
            }
            if (activated.isKids) {
                clearNativeUiFallbackSession();
                var activeCat = state.activeCategory || 'all';
                var activeLibId = activeCat.indexOf('lib:') === 0 ? normalizeGuid(activeCat.slice(4)) : '';
                var onBooksLib = !!activeLibId && (state.hubData.views || []).some(function (v) {
                    return v && normalizeGuid(v.Id) === activeLibId && String(v.CollectionType || '').toLowerCase() === 'books';
                });
                if (activeCat === 'livetv' || activeCat === 'books' || activeCat === 'music' || activeCat === 'photos' || activeCat === 'playlists' || onBooksLib) {
                    state.activeCategory = 'all';
                }
            }
            state.searchQuery = '';
            state.searchResults = null;
            state.seerrSearchResults = null;
            if (typeof osdState !== 'undefined' && osdState) {
                osdState.episodesCache = {};
                osdState.segmentsCache = {};
            }
            state.hubData.userId = null;
            state.hubData.loaded = false;
            state.hubData.loading = false;
            var existingHub = document.getElementById('streamflix-cinema-hub');
            if (existingHub && existingHub.parentNode) {
                existingHub.parentNode.removeChild(existingHub);
            }

            // If we just completed Google OAuth, or #fallbackPage ("Page not found") is mounted, or the Jellyfin user changed,
            // navigate cleanly to #/home and reload once so Jellyfin Web boots directly on #/home with fresh credentials
            var hasFallbackPage = Boolean(document.querySelector('#fallbackPage:not(.hide)'));
            var hasLoginPage = typeof isOnJellyfinLoginPage === 'function' && isOnJellyfinLoginPage();
            var missingHomePage = !document.getElementById('indexPage');
            var lastReloadUid = '';
            var lastLoginReloadTs = 0;
            try {
                lastReloadUid = sessionStorage.getItem('streamflix_reload_uid') || '';
                lastLoginReloadTs = Number(sessionStorage.getItem('streamflix_login_reload_ts') || 0);
            } catch (e) {}
            var needsLoginPageBoot = hasLoginPage && (!lastLoginReloadTs || (Date.now() - lastLoginReloadTs > 8000));

            var canReloadSafely = isLocalStoragePersistent();
            var shouldReload = canReloadSafely && (state.justCompletedGoogleOAuth
                || hasFallbackPage
                || needsLoginPageBoot
                || (normNewUid && normNewUid !== normPrevUid && lastReloadUid !== normNewUid)
                || (missingHomePage && lastReloadUid !== normNewUid));

            state.justCompletedGoogleOAuth = false;

            if (shouldReload) {
                try {
                    sessionStorage.setItem('streamflix_reload_uid', normNewUid || 'reloaded');
                    if (needsLoginPageBoot) {
                        sessionStorage.setItem('streamflix_login_reload_ts', String(Date.now()));
                    }
                } catch (e) {}
                window.location.hash = '#/home';
                window.location.reload();
                return activated;
            }

            if (window.location.hash !== '#/home') {
                window.location.hash = '#/home';
            }
            if (!activated.isKids) {
                completePendingTvPairApprovalIfAny();
            }
            fetchPublicConfig(true).catch(function () {});
            ensureCinemaHubMounted();
            if (!state.hubData.loading && !state.hubData.loaded) {
                loadCinemaHubData(false);
            }
            return activated;
        }).catch(function (err) {
            state.activatingProfileId = null;
            throw err;
        });
    }

    function getUnderlyingApiClientAuth() {
        var client = null;
        try {
            if (window.ServerConnections && typeof window.ServerConnections.currentApiClient === 'function') {
                client = window.ServerConnections.currentApiClient();
            }
        } catch (eSc) {}
        client = client || window.ApiClient || null;
        if (!client) {
            return { client: null, loggedIn: false, userId: '', accessToken: '', isAdmin: false };
        }
        var srv = client._serverInfo || {};
        var rawUid = srv.UserId
            || (typeof client.__origGetCurrentUserId === 'function' ? client.__origGetCurrentUserId() : '')
            || (typeof client.getCurrentUserId === 'function' ? client.getCurrentUserId() : '');
        var rawTok = srv.AccessToken
            || (typeof client.__origAccessToken === 'function' ? client.__origAccessToken() : '')
            || (typeof client.accessToken === 'function' ? client.accessToken() : '');
        var loggedIn = typeof client.__origIsLoggedIn === 'function'
            ? Boolean(client.__origIsLoggedIn())
            : (typeof client._loggedIn === 'boolean' ? Boolean(client._loggedIn) : Boolean(rawUid && rawTok));
        var u = client._currentUser;
        var pol = u && (u.Policy || u.policy);
        var uIsAdmin = false;
        if (u) {
            uIsAdmin = Boolean(pol && (pol.IsAdministrator === true || pol.isAdministrator === true) && normalizeGuid(u.Id || u.id) === normalizeGuid(rawUid));
        } else if (loggedIn && rawUid && rawTok && state.config && Array.isArray(state.config.serverUsers)) {
            uIsAdmin = state.config.serverUsers.some(function (su) {
                return Boolean(su && su.isAdmin && normalizeGuid(su.id) === normalizeGuid(rawUid));
            });
        }
        return {
            client: client,
            loggedIn: loggedIn,
            userId: rawUid || '',
            accessToken: rawTok || '',
            isAdmin: Boolean(loggedIn && rawTok && uIsAdmin)
        };
    }

    function isCurrentJellyfinClientAdmin() {
        try {
            var info = getUnderlyingApiClientAuth();
            return Boolean(info.client && info.loggedIn && info.accessToken && info.isAdmin);
        } catch (e) {
            return false;
        }
    }

    var adminBounceTimer = null;

    function closeEmbeddedStreamFlixSettingsModal(skipRefresh) {
        var backdrop = document.getElementById('bfx-embedded-admin-modal');
        state.embeddedAdminModalOpen = false;
        if (!backdrop) {
            return;
        }
        var cfgEl = backdrop.querySelector('#StreamFlixConfigPage');
        if (cfgEl) {
            try { cfgEl.dispatchEvent(new CustomEvent('viewhide')); } catch (eHide) {}
        }
        if (backdrop.parentNode) {
            backdrop.parentNode.removeChild(backdrop);
        }
        if (skipRefresh) {
            return;
        }
        if (state.activeProfile && state.activeProfile.accessToken && state.activeProfile.jellyfinUserId) {
            applyJellyfinServerCredentials({
                serverId: state.activeProfile.serverId || (state.config && state.config.serverId),
                userId: state.activeProfile.jellyfinUserId,
                accessToken: state.activeProfile.accessToken
            });
        }
        fetchPublicConfig().catch(function () {});
        scheduleLifecycleTick(0);
    }

    function openEmbeddedStreamFlixSettingsModal() {
        var existing = document.getElementById('bfx-embedded-admin-modal');
        if (existing) {
            return;
        }
        state.embeddedAdminModalOpen = true;
        closeAccountDropdown();
        closeOverlayGate();

        var backdrop = document.createElement('div');
        backdrop.id = 'bfx-embedded-admin-modal';
        backdrop.className = 'bfx-embedded-admin-backdrop';
        backdrop.setAttribute('role', 'dialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.setAttribute('aria-label', getBrandName() + ' Plugin Settings');
        backdrop.innerHTML = ''
            + '<div class="bfx-embedded-admin-shell">'
            + '  <div class="bfx-embedded-admin-topbar">'
            + '    <button type="button" class="streamflix-ghost-btn" id="bfx-embedded-admin-close">' + icon('chevronLeft') + '<span>Back to ' + escapeHtml(getBrandName()) + '</span></button>'
            + '    <span class="bfx-embedded-admin-title">' + escapeHtml(getBrandName()) + ' Plugin Settings</span>'
            + '  </div>'
            + '  <div class="bfx-embedded-admin-body" id="bfx-embedded-admin-body">'
            + '    <div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading Plugin Settings…</span></div>'
            + '  </div>'
            + '</div>';
        document.body.appendChild(backdrop);

        var closeEmbedded = function () {
            closeEmbeddedStreamFlixSettingsModal(false);
        };

        var closeBtn = backdrop.querySelector('#bfx-embedded-admin-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', closeEmbedded);
        }

        if (!window.Dashboard) {
            window.Dashboard = {
                showLoadingMsg: function () {},
                hideLoadingMsg: function () {},
                alert: function (msg) { showToast(typeof msg === 'string' ? msg : ((msg && msg.message) || ''), 'info'); },
                navigate: function (route) {
                    closeEmbedded();
                    window.location.hash = '#/' + String(route || 'home').replace(/^#!?\/?/, '');
                }
            };
        }

        apiFetch('/StreamFlix/AdminPageHtml').then(function (res) {
            var bodyEl = document.getElementById('bfx-embedded-admin-body');
            if (!bodyEl || !res || !res.html) {
                throw new Error('Could not load StreamFlix settings view.');
            }
            var doc = new DOMParser().parseFromString(String(res.html), 'text/html');
            var pageNode = doc.getElementById('StreamFlixConfigPage');
            if (!pageNode) {
                throw new Error('Invalid StreamFlix settings markup.');
            }
            var scripts = Array.prototype.slice.call(pageNode.querySelectorAll('script'));
            scripts.forEach(function (s) {
                if (s.parentNode) {
                    s.parentNode.removeChild(s);
                }
            });
            bodyEl.innerHTML = '';
            var importedPage = document.importNode(pageNode, true);
            importedPage.classList.remove('hide');
            bodyEl.appendChild(importedPage);

            var innerBackBtn = importedPage.querySelector('#StreamFlixBackHomeBtn');
            if (innerBackBtn) {
                innerBackBtn.addEventListener('click', function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    closeEmbedded();
                });
            }

            scripts.forEach(function (origScript) {
                var liveScript = document.createElement('script');
                liveScript.textContent = origScript.textContent || '';
                importedPage.appendChild(liveScript);
            });

            setTimeout(function () {
                try {
                    importedPage.dispatchEvent(new CustomEvent('viewshow'));
                } catch (eShow) {}
            }, 20);
        }).catch(function (err) {
            var bodyEl = document.getElementById('bfx-embedded-admin-body');
            if (bodyEl) {
                bodyEl.innerHTML = buildEmptyStateHtml('gear', 'Could not load Plugin Settings', (err && err.message) || 'Administrator access is required.');
            }
        });
    }

    function armPluginConfigBounceFallback(cleanRoute) {
        if (adminBounceTimer) {
            clearTimeout(adminBounceTimer);
            adminBounceTimer = null;
        }
        var lower = String(cleanRoute || '').toLowerCase();
        if (lower.indexOf('configurationpage') !== 0 || lower.indexOf('streamflix') === -1) {
            return;
        }
        adminBounceTimer = setTimeout(function () {
            adminBounceTimer = null;
            if (document.getElementById('StreamFlixConfigPage') || document.getElementById('bfx-embedded-admin-modal')) {
                return;
            }
            var curHash = String(window.location.hash || '').toLowerCase();
            var bouncedToHome = curHash === '' || curHash === '#' || curHash === '#/' || curHash.indexOf('#/home') === 0 || curHash.indexOf('#!/home') === 0;
            var hasFallback = Boolean(document.querySelector('#fallbackPage:not(.hide)'));
            if (bouncedToHome || hasFallback) {
                openEmbeddedStreamFlixSettingsModal();
            }
        }, 2200);
    }

    function navigateDirectAdminTarget(targetHash) {
        var raw = String(targetHash || '#/dashboard').trim();
        var cleanRoute = raw.replace(/^#!?\/?/, '').replace(/^\/+/, '') || 'dashboard';
        var hashDest = '#/' + cleanRoute;
        state.manageMode = false;
        closeAccountDropdown();
        closeOverlayGate();
        var existingHub = document.getElementById('streamflix-cinema-hub');
        if (existingHub) {
            existingHub.style.display = 'none';
        }
        if (document.body) {
            document.body.classList.remove('streamflix-hub-filtered', 'streamflix-hub-active');
        }
        armPluginConfigBounceFallback(cleanRoute);
        try {
            if (window.Dashboard && typeof window.Dashboard.navigate === 'function') {
                window.Dashboard.navigate(cleanRoute);
                return;
            }
        } catch (eNav) {}
        window.location.hash = hashDest;
    }

    function enterAdminRouteWithAuth(adminAuthObj, targetHash) {
        var raw = String(targetHash || '#/configurationpage?name=StreamFlix').trim();
        var cleanRoute = raw.replace(/^#!?\/?/, '').replace(/^\/+/, '') || 'dashboard';
        var hashDest = '#/' + cleanRoute;

        var beforeInfo = getUnderlyingApiClientAuth();
        var alreadySyncedInMemory = Boolean(
            beforeInfo.client
            && beforeInfo.loggedIn
            && beforeInfo.isAdmin
            && normalizeGuid(beforeInfo.userId) === normalizeGuid(adminAuthObj.userId)
            && beforeInfo.accessToken === adminAuthObj.accessToken
        );

        saveAdminAuth(adminAuthObj);
        var syncPromise = applyJellyfinServerCredentials({
            serverId: adminAuthObj.serverId || (state.config && state.config.serverId) || '',
            userId: adminAuthObj.userId,
            accessToken: adminAuthObj.accessToken,
            user: (state.adminAuth && state.adminAuth.user) || adminAuthObj.user || null,
            sessionInfo: adminAuthObj.sessionInfo || null
        });

        // When window.ApiClient already exists in memory (including Jellyfin iOS jellyfin-expo WKWebView & Safari),
        // NEVER call window.location.reload() — reloading resets mobile WKWebView wrappers back to #/home!
        // Wait for client.onAuthenticated (localusersignedin -> React UserProvider commit) before navigating.
        if (beforeInfo.client) {
            if (alreadySyncedInMemory) {
                navigateDirectAdminTarget(hashDest);
                return;
            }
            Promise.resolve(syncPromise).then(function () {
                setTimeout(function () {
                    navigateDirectAdminTarget(hashDest);
                }, 65);
            });
            return;
        }

        // Only perform a one-shot boot reload when window.ApiClient has not been created yet at all
        var lastReloadTs = 0;
        try {
            lastReloadTs = Number(sessionStorage.getItem('streamflix_admin_reload_ts') || 0);
        } catch (eSt) {}

        if (!lastReloadTs || (Date.now() - lastReloadTs > 8000)) {
            try {
                sessionStorage.setItem('streamflix_admin_reload_ts', String(Date.now()));
            } catch (eSet) {}
            state.manageMode = false;
            closeAccountDropdown();
            closeOverlayGate();
            if (window.location.hash !== hashDest) {
                window.location.hash = hashDest;
            }
            setTimeout(function () {
                window.location.reload();
            }, 20);
            return;
        }

        navigateDirectAdminTarget(hashDest);
    }

    function syncAdminAuthFromLiveClient() {
        var liveInfo = getUnderlyingApiClientAuth();
        if (liveInfo.userId && liveInfo.accessToken) {
            saveAdminAuth({
                userId: liveInfo.userId,
                userName: (liveInfo.client && liveInfo.client._currentUser && liveInfo.client._currentUser.Name) || 'Administrator',
                accessToken: liveInfo.accessToken,
                serverId: resolveKnownServerId(),
                user: (liveInfo.client && liveInfo.client._currentUser) || null
            });
        }
    }

    function postElevateAdmin(pin) {
        var dev = getJellyfinDeviceInfo();
        return apiFetch('/StreamFlix/Auth/ElevateAdmin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                deviceId: dev.deviceId,
                deviceName: dev.deviceName,
                appName: dev.appName,
                appVersion: dev.appVersion,
                pin: pin || ''
            })
        });
    }

    var adminElevationInFlight = false;
    function warmAdminAuthSilently() {
        var canElevateCurrent = (typeof isActiveProfileAdmin === 'function' && isActiveProfileAdmin())
            || isCurrentJellyfinClientAdmin();
        if (state.adminWarmAttempted
            || adminElevationInFlight
            || isGuestPassSession()
            || !canElevateCurrent
            || (state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId)) {
            return;
        }
        state.adminWarmAttempted = true;
        postElevateAdmin('').then(function (res) {
            if (res && res.accessToken && res.userId) {
                saveAdminAuth({
                    userId: res.userId,
                    userName: res.userName || 'Administrator',
                    accessToken: res.accessToken,
                    serverId: res.serverId || (state.config && state.config.serverId) || '',
                    user: res.user || null
                });
            }
        }).catch(function () {});
    }

    function openStreamFlixAdminRoute(targetHash, suppliedPin) {
        var dest = String(targetHash || '#/configurationpage?name=StreamFlix').trim();
        if (isGuestPassSession()) {
            showToast('Guest Pass sessions cannot open Administrator settings.', 'error');
            return;
        }
        var canUseAdmin = (typeof isActiveProfileAdmin === 'function' && isActiveProfileAdmin())
            || isCurrentJellyfinClientAdmin()
            || (!state.activeProfile && isHouseholdAdmin());
        if (!canUseAdmin) {
            showToast('Switch to an Administrator profile first to open Server Settings.', 'error');
            return;
        }
        if (!suppliedPin && isCurrentJellyfinClientAdmin()) {
            syncAdminAuthFromLiveClient();
            navigateDirectAdminTarget(dest);
            return;
        }
        if (!suppliedPin && state.adminAuth && state.adminAuth.accessToken && state.adminAuth.userId) {
            enterAdminRouteWithAuth(state.adminAuth, dest);
            return;
        }
        if (adminElevationInFlight) {
            return Promise.resolve();
        }
        adminElevationInFlight = true;
        return postElevateAdmin(suppliedPin).then(function (res) {
            adminElevationInFlight = false;
            if (!res || !res.accessToken || !res.userId) {
                throw new Error('Could not activate Administrator session.');
            }
            if (state.config) {
                state.config.isAdmin = true;
                if (res.serverId) {
                    state.config.serverId = res.serverId;
                }
                persistCachedConfigSnapshot(state.config);
            }
            enterAdminRouteWithAuth({
                userId: res.userId,
                userName: res.userName || 'Administrator',
                accessToken: res.accessToken,
                serverId: res.serverId || (state.config && state.config.serverId) || '',
                user: res.user || null,
                sessionInfo: res.sessionInfo || null
            }, dest);
            return res;
        }).catch(function (err) {
            adminElevationInFlight = false;
            if (suppliedPin) {
                throw err;
            }
            var code = err && err.code;
            if ((code === 'pin_required' || code === 'pin_invalid') && typeof openPinPad === 'function') {
                var ownerProf = getProfiles().filter(function (p) { return p.isOwner || p.isAdmin; })[0] || { name: 'Administrator', icon: '👑', color: '#E50914' };
                openPinPad({
                    profile: ownerProf,
                    title: 'Administrator PIN',
                    subtitleHtml: 'Enter the PIN for <strong>' + escapeHtml(ownerProf.name) + '</strong> to open settings.',
                    initialError: code === 'pin_invalid' ? err.message : '',
                    submit: function (pin) {
                        return openStreamFlixAdminRoute(dest, pin);
                    }
                });
                return null;
            }
            showToast((err && err.message) || 'Administrator access is required to open Plugin Settings.', 'error');
            return null;
        });
    }
