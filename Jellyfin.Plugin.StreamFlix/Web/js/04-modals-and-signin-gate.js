/* StreamFlix Client (04/14) — Modal Primitives, PIN Pad & Sign-In Gate */
    /* ----------------------------------------------------------------------
       UI primitives: overlay stage, modals, toasts, confirm dialogs, PIN pad
       ---------------------------------------------------------------------- */
    var GOOGLE_G_SVG = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
    var OIDC_SSO_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8.5" cy="12" r="4.2"/><path d="M12.7 12H21M18 12v3M21 12v2.2"/></svg>';
    var PASSKEY_BTN_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.5" cy="7.5" r="3.5"/><path d="M3.5 19a6 6 0 0 1 9.8-4.6"/><circle cx="17.5" cy="14" r="2.6"/><path d="M17.5 16.6V21M17.5 19.2h2.2"/></svg>';
    var JELLYFIN_USER_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>';
    var GOOGLE_BADGE_SVG = '<svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
    var OIDC_BADGE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8.5" cy="12" r="4.2"/><path d="M12.7 12H21M18 12v3M21 12v2.2"/></svg>';
    var JELLYFIN_BADGE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>';

    function getProfileLockMeta(p) {
        var cfg = state.config || {};
        var googleOn = Boolean(cfg.enableGoogleSignIn !== false && cfg.googleConfigured);
        var oidcOn = Boolean(cfg.enableCustomOidc && cfg.oidcConfigured);
        var stdOn = Boolean(cfg.allowStandardJellyfinLogin);
        var rawKind = String((p && p.accountLockKind) || '').toLowerCase();
        var rawVal = String((p && p.googleAccountEmail) || '').trim();
        var isEmailLike = !rawVal || rawVal.indexOf('@') !== -1;

        var kind = rawKind;
        if (kind === 'jellyfin') {
            kind = 'jellyfin';
        } else if (kind === 'oidc') {
            kind = (!oidcOn && googleOn && isEmailLike) ? 'google' : 'oidc';
        } else if (kind === 'google') {
            kind = (!googleOn && oidcOn) ? 'oidc' : 'google';
        } else if (kind === 'sso') {
            kind = (oidcOn && !googleOn) ? 'oidc' : ((googleOn && !oidcOn) ? 'google' : 'sso');
        } else if (rawVal && !isEmailLike) {
            kind = oidcOn ? 'oidc' : 'jellyfin';
        } else if (oidcOn && !googleOn) {
            kind = 'oidc';
        } else if (googleOn && oidcOn) {
            kind = 'sso';
        } else if (!googleOn && !oidcOn && stdOn) {
            kind = 'jellyfin';
        } else {
            kind = 'google';
        }

        if (kind === 'jellyfin') {
            return {
                kind: 'jellyfin',
                badgeClass: 'is-jellyfin',
                badgeSvg: JELLYFIN_BADGE_SVG,
                providerLabel: 'Jellyfin'
            };
        }
        if (kind === 'oidc') {
            return {
                kind: 'oidc',
                badgeClass: 'is-oidc',
                badgeSvg: OIDC_BADGE_SVG,
                providerLabel: getOidcProviderLabel()
            };
        }
        if (kind === 'sso') {
            return {
                kind: 'sso',
                badgeClass: 'is-oidc',
                badgeSvg: OIDC_BADGE_SVG,
                providerLabel: 'SSO'
            };
        }
        return {
            kind: 'google',
            badgeClass: 'is-google',
            badgeSvg: GOOGLE_BADGE_SVG,
            providerLabel: 'Google'
        };
    }

    function prefersReducedMotion() {
        try {
            return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (e) {
            return false;
        }
    }

    function randomToken(byteCount) {
        var n = byteCount || 16;
        var out = '';
        try {
            var arr = new Uint8Array(n);
            (window.crypto || window.msCrypto).getRandomValues(arr);
            for (var i = 0; i < arr.length; i++) {
                out += ('0' + arr[i].toString(16)).slice(-2);
            }
            return out;
        } catch (e) {
            for (var j = 0; j < n * 2; j++) {
                out += Math.floor(Math.random() * 16).toString(16);
            }
            return out;
        }
    }

    function ensureOverlayRoot() {
        syncDeviceLayoutClasses();
        document.body.classList.add('streamflix-gate-locked');
        var root = document.getElementById('streamflix-overlay-root');
        if (!root) {
            var stale = document.getElementById('streamflix-overlay-root-closing');
            if (stale && stale.parentNode) {
                stale.parentNode.removeChild(stale);
            }
            root = document.createElement('div');
            root.id = 'streamflix-overlay-root';
            root.className = 'streamflix-overlay';
            root.setAttribute('role', 'dialog');
            root.setAttribute('aria-modal', 'true');
            root.innerHTML = ''
                + buildNetflixBackdropWallHtml()
                + '<div class="streamflix-topbar" id="streamflix-gate-topbar">'
                + '  <div class="streamflix-wordmark">' + escapeHtml(getBrandLogoText()) + '</div>'
                + '  <div class="streamflix-topbar-actions" id="streamflix-gate-actions"></div>'
                + '</div>'
                + '<div class="streamflix-stage" id="streamflix-stage"></div>';
            document.body.appendChild(root);
        }
        return root;
    }

    function isPickerGateView(viewKey) {
        return typeof viewKey === 'string' && viewKey.indexOf('picker') === 0;
    }

    function syncNetflixBackdropWallForView(viewKey) {
        var root = document.getElementById('streamflix-overlay-root');
        if (root && viewKey !== undefined && viewKey !== null) {
            root.setAttribute('data-gate-view', String(viewKey));
        }
        var grid = document.getElementById('streamflix-netflix-wall-grid');
        if (!grid) {
            return;
        }
        // Never show library movie pictures on the unauthenticated login / setup screens — only in the profile picker.
        if (!isPickerGateView(viewKey) || !hasHouseholdAccess() || isGuestPassSession()) {
            if (grid.innerHTML !== '') {
                grid.innerHTML = '';
            }
            grid.removeAttribute('data-wall-sig');
            return;
        }
        var items = getShowcaseItemsForWall();
        var wallSig = items.map(function (x) { return normalizeGuid(x.id); }).join(',');
        if (grid.children.length === 0 || grid.getAttribute('data-wall-sig') !== wallSig) {
            grid.setAttribute('data-wall-sig', wallSig);
            grid.innerHTML = buildNetflixBackdropWallGridTilesHtml(items);
            bindNetflixWallImageFallbacks(grid);
        }
    }

    // Swaps the gate's centre content without rebuilding the mosaic wall unnecessarily, animating only when the view changes.
    function setGateView(viewKey, actionsHtml, stageHtml) {
        if (typeof dismissStreamFlixBootCurtain === 'function') {
            dismissStreamFlixBootCurtain();
        }
        var root = ensureOverlayRoot();
        root.setAttribute('data-gate-view', viewKey || '');
        var actions = root.querySelector('#streamflix-gate-actions');
        var stage = root.querySelector('#streamflix-stage');
        if (actions) {
            actions.innerHTML = actionsHtml || '';
        }
        if (stage) {
            var changed = stage.getAttribute('data-view') !== viewKey;
            stage.setAttribute('data-view', viewKey);
            stage.innerHTML = stageHtml;
            stage.classList.toggle('streamflix-stage-static', !changed);
            if (changed && !prefersReducedMotion()) {
                stage.classList.remove('streamflix-stage-enter');
                void stage.offsetWidth;
                stage.classList.add('streamflix-stage-enter');
            }
        }
        syncNetflixBackdropWallForView(viewKey);
        return root;
    }

    function closeOverlayGate() {
        state.explicitPickerOpen = false;
        state.explicitAuthPrompt = false;
        state.openedDirectlyToManage = false;
        state.manageMode = false;
        document.body.classList.remove('streamflix-gate-locked');
        var root = document.getElementById('streamflix-overlay-root');
        if (!root) {
            return;
        }
        // Rename immediately so every "is the gate open?" check sees it as closed while it fades out
        root.id = 'streamflix-overlay-root-closing';
        root.classList.add('streamflix-overlay-leaving');
        setTimeout(function () {
            if (root.parentNode) {
                root.parentNode.removeChild(root);
            }
        }, prefersReducedMotion() ? 0 : 280);
    }

    function openErrorCodeReferenceModal(initialCode) {
        var cleanCode = extractStreamFlixErrorCode(initialCode) || '';
        var docsUrl = getStreamFlixErrorDocsUrl(cleanCode);
        var redirectPath = apiBase() + '/StreamFlix/ErrorDocs' + (cleanCode ? ('?code=' + encodeURIComponent(cleanCode)) : '');
        var openedWin = null;
        if (!isJellyfinMediaPlayerApp()) {
            try {
                openedWin = window.open(redirectPath, '_blank', 'noopener,noreferrer');
            } catch (eWin) {
                openedWin = null;
            }
        }
        if (openedWin) {
            return null;
        }

        // Fallback dialog when popup/external tab is blocked (e.g. embedded Desktop WebView)
        var m = openModal(''
            + '<div class="bfx-cs-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('shield') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>Error Code Reference</h2>'
            + '    <p class="streamflix-modal-text">Browse error explanations and step-by-step troubleshooting guides in the official StreamFlix GitHub Wiki.</p>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-err-ref-card is-highlighted" style="margin:12px 0;">'
            + '  <div class="bfx-err-ref-top">'
            + '    <div class="bfx-err-ref-badges">'
            + '      <code class="bfx-err-code-pill">' + escapeHtml(cleanCode || 'SF-*') + '</code>'
            + '      <strong class="bfx-err-ref-title">GitHub Documentation Lookup</strong>'
            + '    </div>'
            + '  </div>'
            + '  <div class="bfx-err-ref-meaning" style="word-break:break-all;"><a href="' + escapeHtml(docsUrl) + '" target="_blank" rel="noopener noreferrer" style="color:#fff;text-decoration:underline;">' + escapeHtml(docsUrl) + '</a></div>'
            + '</div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
            + '  <button type="button" class="streamflix-ghost-btn" id="bfx-err-copy-url">Copy GitHub Link</button>'
            + '  <button type="button" class="streamflix-ghost-btn" id="bfx-err-copy-latest">Copy Diagnostic Report</button>'
            + '  <a class="streamflix-btn-primary" id="bfx-err-open-github" href="' + escapeHtml(docsUrl) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Open on GitHub &#8599;</a>'
            + '  <button type="button" class="streamflix-ghost-btn" data-err-close="1">Close</button>'
            + '</div>', { className: 'bfx-err-ref-modal' });

        var copyUrlBtn = m.modal.querySelector('#bfx-err-copy-url');
        var copyLatestBtn = m.modal.querySelector('#bfx-err-copy-latest');
        var openGhBtn = m.modal.querySelector('#bfx-err-open-github');
        var closeBtn = m.modal.querySelector('[data-err-close="1"]');
        if (copyUrlBtn) {
            copyUrlBtn.addEventListener('click', function () {
                copyTextToClipboard(docsUrl, 'Copied GitHub documentation URL.');
            });
        }
        if (copyLatestBtn) {
            copyLatestBtn.addEventListener('click', function () {
                var md = buildDiagnosticReportMarkdown({ code: cleanCode || undefined });
                copyTextToClipboard(md, 'Diagnostic report copied to clipboard.');
            });
        }
        if (openGhBtn && window.NativeShell && typeof window.NativeShell.openUrl === 'function') {
            openGhBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                try {
                    window.NativeShell.openUrl(docsUrl);
                } catch (eOpen) {}
            });
        }
        if (closeBtn) {
            closeBtn.addEventListener('click', function () { m.close(false); });
        }
        return m;
    }

    function ensureToastHost() {
        var host = document.getElementById('streamflix-toast-host');
        if (!host) {
            host = document.createElement('div');
            host.id = 'streamflix-toast-host';
            host.setAttribute('aria-live', 'polite');
            document.body.appendChild(host);
        }
        return host;
    }

    function dismissToastEl(toast, animMs) {
        if (!toast || !toast.parentNode || toast.classList.contains('streamflix-toast-leave')) {
            return;
        }
        toast.classList.add('streamflix-toast-leave');
        setTimeout(function () {
            if (toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, prefersReducedMotion() ? 0 : (animMs || 220));
    }

    function showToast(message, type, timeoutMs) {
        if (!message || !document.body) {
            return;
        }
        var host = ensureToastHost();
        var toast = document.createElement('div');
        toast.className = 'streamflix-toast streamflix-toast-' + (type || 'info');
        var toastGlyph = type === 'error' ? '!' : (type === 'success' ? '✓' : 'i');
        var detectedCode = type === 'error'
            ? (extractStreamFlixErrorCode(message)
                || (state.lastDiagnosticError && (Date.now() - state.lastDiagnosticError.at < 2000) ? extractStreamFlixErrorCode(state.lastDiagnosticError.code) : ''))
            : '';
        var errActionsHtml = (type === 'error' && detectedCode)
            ? ('<span class="streamflix-toast-err-actions">'
                + '<button type="button" class="streamflix-toast-mini-btn" data-toast-act="copy">Copy Report</button>'
                + '<button type="button" class="streamflix-toast-mini-btn" data-toast-act="guide">Why?</button>'
                + '</span>')
            : '';
        toast.innerHTML = '<span class="streamflix-toast-icon">' + toastGlyph + '</span>'
            + '<span class="streamflix-toast-msg">' + escapeHtml(message) + '</span>'
            + errActionsHtml;
        host.appendChild(toast);
        while (host.children.length > 3) {
            host.removeChild(host.firstChild);
        }
        var removeToast = function () { dismissToastEl(toast, 240); };
        var copyAct = toast.querySelector('[data-toast-act="copy"]');
        if (copyAct) {
            copyAct.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                var md = buildDiagnosticReportMarkdown({ code: detectedCode, message: message });
                copyTextToClipboard(md);
                copyAct.textContent = 'Copied!';
                setTimeout(removeToast, 900);
            });
        }
        var guideAct = toast.querySelector('[data-toast-act="guide"]');
        if (guideAct) {
            guideAct.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                removeToast();
                openErrorCodeReferenceModal(detectedCode);
            });
        }
        toast.addEventListener('click', removeToast);
        setTimeout(removeToast, timeoutMs || (type === 'error' ? (detectedCode ? 7500 : 5200) : 3200));
    }

    function showActionToast(message, actionLabel, onAction, timeoutMs) {
        if (!message || !document.body) {
            return null;
        }
        var dur = timeoutMs || 5000;
        var host = ensureToastHost();
        var prevUndo = host.querySelectorAll('.streamflix-toast-action');
        for (var i = 0; i < prevUndo.length; i++) {
            if (prevUndo[i].parentNode) {
                prevUndo[i].parentNode.removeChild(prevUndo[i]);
            }
        }
        var toast = document.createElement('div');
        toast.className = 'streamflix-toast streamflix-toast-info streamflix-toast-action';
        toast.style.setProperty('--bfx-toast-ms', dur + 'ms');
        toast.innerHTML = ''
            + '<span class="streamflix-toast-msg">' + escapeHtml(message) + '</span>'
            + '<button type="button" class="streamflix-toast-undo-btn">' + icon('undo') + '<span>' + escapeHtml(actionLabel || 'Undo') + '</span></button>'
            + '<button type="button" class="streamflix-toast-dismiss" title="Dismiss" aria-label="Dismiss">' + icon('close') + '</button>'
            + '<span class="streamflix-toast-progress" aria-hidden="true"></span>';
        host.appendChild(toast);
        while (host.children.length > 3) {
            host.removeChild(host.firstChild);
        }
        var handled = false;
        var timer = null;
        var removeToast = function () {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            dismissToastEl(toast, 220);
        };
        var undoBtn = toast.querySelector('.streamflix-toast-undo-btn');
        if (undoBtn) {
            undoBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                if (handled) {
                    return;
                }
                handled = true;
                removeToast();
                if (typeof onAction === 'function') {
                    onAction();
                }
            });
        }
        var disBtn = toast.querySelector('.streamflix-toast-dismiss');
        if (disBtn) {
            disBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                removeToast();
            });
        }
        timer = setTimeout(removeToast, dur);
        return toast;
    }

    // Stacked modals each register a document keydown listener; only the top-most open backdrop may handle Escape/Back.
    function isTopModalBackdrop(el) {
        var open = document.querySelectorAll('.streamflix-modal-backdrop:not(.streamflix-modal-leave)');
        return !open.length || open[open.length - 1] === el;
    }

    function openModal(innerHtml, options) {
        options = options || {};
        var backdrop = document.createElement('div');
        var overAdmin = Boolean(options.overAdmin || state.embeddedAdminModalOpen || document.getElementById('bfx-embedded-admin-modal'));
        backdrop.className = 'streamflix-modal-backdrop streamflix-modal-animated'
            + (overAdmin ? ' is-over-admin' : '')
            + (options.allowInVideoPlayer ? ' is-over-player' : '');
        var safeModalCls = sanitizeClassNames(options.className);
        backdrop.innerHTML = '<div class="streamflix-modal' + (safeModalCls ? ' ' + safeModalCls : '') + '" role="dialog" aria-modal="true">' + innerHtml + '</div>';
        document.body.appendChild(backdrop);
        var closed = false;
        var closedByKey = false;
        var priorFocus = document.activeElement;

        function onKey(ev) {
            if (isRemoteBackEvent(ev) && options.dismissible !== false && isTopModalBackdrop(backdrop)) {
                ev.preventDefault();
                ev.stopImmediatePropagation();
                closedByKey = true;
                close();
            }
        }

        function close(result) {
            if (closed) {
                return;
            }
            closed = true;
            document.removeEventListener('keydown', onKey, true);
            backdrop.classList.add('streamflix-modal-leave');
            setTimeout(function () {
                if (backdrop.parentNode) {
                    backdrop.parentNode.removeChild(backdrop);
                }
            }, prefersReducedMotion() ? 0 : 190);
            if (typeof options.onClose === 'function') {
                options.onClose(result);
            }
            if ((closedByKey || isTvOrDpadActive()) && priorFocus && priorFocus.focus && document.contains(priorFocus)) {
                setTimeout(function () {
                    try { priorFocus.focus({ preventScroll: true }); } catch (e) {}
                }, 20);
            }
        }

        backdrop.__bfxClose = close;
        document.addEventListener('keydown', onKey, true);
        backdrop.addEventListener('mousedown', function (ev) {
            if (ev.target === backdrop && options.dismissible !== false) {
                close();
            }
        });

        return {
            el: backdrop,
            modal: backdrop.firstElementChild || backdrop.firstChild || backdrop,
            close: close,
            isClosed: function () { return closed; }
        };
    }

    function confirmDialog(opts) {
        opts = opts || {};
        return new Promise(function (resolve) {
            var m = openModal(''
                + '<h2>' + escapeHtml(opts.title || 'Are you sure?') + '</h2>'
                + '<p class="streamflix-modal-text">' + escapeHtml(opts.message || '') + '</p>'
                + '<div class="streamflix-modal-actions streamflix-modal-actions-end">'
                + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">' + escapeHtml(opts.cancelText || 'Cancel') + '</button>'
                + '  <button type="button" class="' + (opts.danger ? 'streamflix-btn-danger' : 'streamflix-btn-primary') + '" data-act="ok">' + escapeHtml(opts.confirmText || 'OK') + '</button>'
                + '</div>', {
                className: 'streamflix-modal-sm',
                onClose: function (result) { resolve(result === true); }
            });
            m.modal.querySelector('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });
            var okBtn = m.modal.querySelector('[data-act="ok"]');
            okBtn.addEventListener('click', function () { m.close(true); });
            setTimeout(function () {
                try { okBtn.focus(); } catch (e) {}
            }, 40);
        });
    }

    // Netflix-style PIN entry: digit boxes, auto-submit, paste support, shake on error.
    function openPinPad(opts) {
        var profile = opts.profile || {};
        var len = profile.pinLength > 0 ? Math.min(8, profile.pinLength) : 4;
        var boxesHtml = '';
        for (var i = 0; i < len; i++) {
            boxesHtml += '<span class="streamflix-pin-box"></span>';
        }
        var m = openModal(''
            + '<div class="streamflix-pin-avatar" style="background:' + escapeHtml(profile.color || '#E50914') + ';">' + escapeHtml(profile.icon || '🔒') + '</div>'
            + '<h2>' + escapeHtml(opts.title || 'Profile Lock') + '</h2>'
            + '<p class="streamflix-modal-text">' + (opts.subtitleHtml || ('Enter your PIN to open <strong>' + escapeHtml(profile.name || '') + '</strong>.')) + '</p>'
            + '<label class="streamflix-pin-pad">'
            + '  <input type="password" class="streamflix-pin-input" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="' + len + '" aria-label="PIN" />'
            + '  <span class="streamflix-pin-boxes">' + boxesHtml + '</span>'
            + '</label>'
            + '<div class="streamflix-pin-msg" aria-live="assertive">' + escapeHtml(opts.initialError || '') + '</div>'
            + '<div class="streamflix-modal-actions streamflix-modal-actions-center">'
            + '  <button type="button" class="streamflix-ghost-btn" data-act="cancel">Cancel</button>'
            + '</div>', {
                className: 'streamflix-modal-pin',
                onClose: opts.onClose
            });

        var input = m.modal.querySelector('.streamflix-pin-input');
        var boxEls = m.modal.querySelectorAll('.streamflix-pin-box');
        var msg = m.modal.querySelector('.streamflix-pin-msg');
        var busy = false;

        function paint() {
            var v = input.value;
            var focused = document.activeElement === input;
            for (var k = 0; k < boxEls.length; k++) {
                boxEls[k].classList.toggle('filled', k < v.length);
                boxEls[k].classList.toggle('active', focused && k === Math.min(v.length, len - 1));
            }
        }

        function fail(text) {
            msg.textContent = text || 'Incorrect PIN. Please try again.';
            m.modal.classList.remove('streamflix-shake');
            void m.modal.offsetWidth;
            m.modal.classList.add('streamflix-shake');
            input.value = '';
            paint();
            try { input.focus(); } catch (e) {}
        }

        function submit() {
            if (busy || input.disabled) {
                return;
            }
            var pin = input.value;
            if (pin.length < len) {
                return;
            }
            busy = true;
            m.modal.classList.add('streamflix-busy');
            msg.textContent = '';
            Promise.resolve(opts.submit(pin)).then(function (result) {
                busy = false;
                m.close(true);
                if (typeof opts.onSuccess === 'function') {
                    opts.onSuccess(pin, result);
                }
            }).catch(function (err) {
                busy = false;
                m.modal.classList.remove('streamflix-busy');
                var code = err && err.code;
                if (code === 'pin_locked') {
                    fail(err.message);
                    input.disabled = true;
                    var waitSecs = (err.data && err.data.retryAfterSeconds) || 60;
                    setTimeout(function () {
                        input.disabled = false;
                        msg.textContent = '';
                    }, Math.min(waitSecs * 1000, 300000));
                    return;
                }
                if (code === 'pin_invalid' || code === 'pin_required') {
                    fail(err.message);
                    return;
                }
                m.close(false);
                if (typeof opts.onError === 'function') {
                    opts.onError(err);
                } else {
                    showToast((err && err.message) || 'Something went wrong.', 'error');
                }
            });
        }

        input.addEventListener('input', function () {
            input.value = input.value.replace(/\D/g, '').slice(0, len);
            if (msg.textContent && !busy) {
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
        m.modal.querySelector('[data-act="cancel"]').addEventListener('click', function () { m.close(false); });
        setTimeout(function () {
            try { input.focus(); } catch (e) {}
            paint();
        }, 40);
        if (opts.initialError) {
            m.modal.classList.add('streamflix-shake');
        }
        return m;
    }

    function getShowcaseItemsForWall() {
        var list = [];
        if (!hasHouseholdAccess() || isGuestPassSession()) {
            return list;
        }
        var seen = {};
        var noBackdropMap = state.noBackdropItemIds || {};

        function pushCandidate(id, name, type, hasBackdrop, hasPrimary) {
            if (!id) {
                return;
            }
            var norm = normalizeGuid(id);
            if (!norm || seen[norm]) {
                return;
            }
            seen[norm] = true;
            var resolvedBackdrop = noBackdropMap[norm]
                ? false
                : (typeof hasBackdrop === 'boolean' ? hasBackdrop : undefined);
            var resolvedPrimary = typeof hasPrimary === 'boolean' ? hasPrimary : true;
            list.push({
                id: String(id),
                name: String(name || 'Featured Title'),
                type: String(type || 'Movie'),
                hasBackdrop: resolvedBackdrop,
                hasPrimary: resolvedPrimary
            });
        }

        function inferDtoBackdrop(it) {
            return Boolean(
                (Array.isArray(it.BackdropImageTags) && it.BackdropImageTags.length > 0)
                || (Array.isArray(it.ParentBackdropImageTags) && it.ParentBackdropImageTags.length > 0)
            );
        }

        function inferDtoPrimary(it) {
            return Boolean((it.ImageTags && it.ImageTags.Primary) || it.SeriesPrimaryImageTag);
        }

        // 1. Authoritative server-scoped showcaseItems from /StreamFlix/PublicConfig
        var hasAuthoritativeServerShowcase = Boolean(state.configLoadedFromServer && state.config && Array.isArray(state.config.showcaseItems));
        if (hasAuthoritativeServerShowcase) {
            state.config.showcaseItems.forEach(function (it) {
                if (it && (it.id || it.Id)) {
                    var hb = typeof it.hasBackdrop === 'boolean' ? it.hasBackdrop : (it.BackdropImageTags ? inferDtoBackdrop(it) : undefined);
                    var hp = typeof it.hasPrimary === 'boolean' ? it.hasPrimary : (it.ImageTags ? inferDtoPrimary(it) : true);
                    pushCandidate(it.id || it.Id, it.name || it.Name, it.type || it.Type, hb, hp);
                }
            });
        }

        // Only supplement before the server responds, and strictly from caches scoped to the exact active user/session
        if (!hasAuthoritativeServerShowcase) {
            var activeUidNorm = normalizeGuid(getActiveUserId());
            if (state.hubData && activeUidNorm && state.hubData.userId && normalizeGuid(state.hubData.userId) === activeUidNorm) {
                var memPools = [
                    state.hubData.heroItems,
                    state.hubData.top10Items,
                    state.hubData.allMovies,
                    state.hubData.allSeries
                ];
                memPools.forEach(function (pool) {
                    if (Array.isArray(pool)) {
                        pool.forEach(function (it) {
                            if (it && it.Id && (it.Type === 'Movie' || it.Type === 'Series')) {
                                pushCandidate(it.Id, it.Name, it.Type, inferDtoBackdrop(it), inferDtoPrimary(it));
                            }
                        });
                    }
                });
            }

            var cachedShowcase = loadJson(SHOWCASE_ITEMS_KEY, null);
            var expectedScope = typeof getShowcaseCacheScopeKey === 'function' ? getShowcaseCacheScopeKey(state.config) : '';
            if (cachedShowcase && !Array.isArray(cachedShowcase)
                && typeof cachedShowcase.scope === 'string' && expectedScope && cachedShowcase.scope === expectedScope
                && Array.isArray(cachedShowcase.items)) {
                cachedShowcase.items.forEach(function (it) {
                    if (it && (it.id || it.Id)) {
                        var hbCached = typeof it.hasBackdrop === 'boolean' ? it.hasBackdrop : undefined;
                        var hpCached = typeof it.hasPrimary === 'boolean' ? it.hasPrimary : true;
                        pushCandidate(it.id || it.Id, it.name || it.Name, it.type || it.Type, hbCached, hpCached);
                    }
                });
            } else if (Array.isArray(cachedShowcase)) {
                // Purge legacy unscoped localStorage showcase arrays so prior users' artwork cannot leak
                try { localStorage.removeItem(SHOWCASE_ITEMS_KEY); } catch (ePurgeLegacy) {}
            }
        }

        // Prefer titles with verified backdrops first so the wall avoids missing-image tiles
        var withBd = list.filter(function (x) { return x.hasBackdrop === true; });
        var other = list.filter(function (x) { return x.hasBackdrop !== true && (x.hasBackdrop !== false || x.hasPrimary !== false); });
        return withBd.length >= 12 ? withBd.concat(other) : list;
    }

    function buildNetflixBackdropWallGridTilesHtml(precomputedItems) {
        var items = Array.isArray(precomputedItems) ? precomputedItems : getShowcaseItemsForWall();
        var totalTiles = 36;
        var fallbackPalettes = [
            'linear-gradient(135deg, #2b090c 0%, #12131a 60%, #090a0f 100%)',
            'linear-gradient(135deg, #0d1b2a 0%, #1b263b 60%, #090a0f 100%)',
            'linear-gradient(135deg, #1f1135 0%, #111625 60%, #090a0f 100%)',
            'linear-gradient(135deg, #1b2d2a 0%, #101820 60%, #090a0f 100%)',
            'linear-gradient(135deg, #331812 0%, #17131c 60%, #090a0f 100%)',
            'linear-gradient(135deg, #192236 0%, #12131a 60%, #090a0f 100%)'
        ];
        var base = apiBase();
        var brandInitial = getBrandLogoText().charAt(0) || 'S';
        var noBackdropMap = state.noBackdropItemIds || {};
        var tilesHtml = '';

        for (var i = 0; i < totalTiles; i++) {
            var palette = fallbackPalettes[i % fallbackPalettes.length];
            if (items.length > 0) {
                var item = items[i % items.length];
                var normId = normalizeGuid(item.id);
                var eid = encodeURIComponent(item.id);
                var canUseBackdrop = item.hasBackdrop !== false && !noBackdropMap[normId];
                var canUsePrimary = item.hasPrimary !== false;
                var backdropSrc = base + '/Items/' + eid + '/Images/Backdrop/0?maxWidth=520&quality=80';
                var primarySrc = base + '/Items/' + eid + '/Images/Primary?maxWidth=380&quality=80';
                var imgTagHtml = '';
                if (canUseBackdrop) {
                    imgTagHtml = '  <img src="' + escapeHtml(backdropSrc) + '"'
                        + (canUsePrimary ? (' data-fallback-src="' + escapeHtml(primarySrc) + '"') : '')
                        + ' data-wall-item-id="' + escapeHtml(normId) + '" data-wall-kind="backdrop" alt="' + escapeHtml(item.name) + '" loading="eager" decoding="async" />';
                } else if (canUsePrimary) {
                    imgTagHtml = '  <img src="' + escapeHtml(primarySrc) + '" data-wall-item-id="' + escapeHtml(normId) + '" data-wall-kind="primary" alt="' + escapeHtml(item.name) + '" loading="eager" decoding="async" />';
                }
                tilesHtml += ''
                    + '<div class="streamflix-netflix-wall-tile" style="background:' + palette + ';">'
                    + imgTagHtml
                    + '  <span class="streamflix-netflix-wall-badge">' + escapeHtml(brandInitial) + '</span>'
                    + '  <div class="streamflix-netflix-wall-caption">' + escapeHtml(item.name) + '</div>'
                    + '</div>';
            } else {
                tilesHtml += ''
                    + '<div class="streamflix-netflix-wall-tile" style="background:' + palette + ';">'
                    + '  <span class="streamflix-netflix-wall-badge">' + escapeHtml(brandInitial) + '</span>'
                    + '</div>';
            }
        }
        return tilesHtml;
    }

    function buildNetflixBackdropWallHtml() {
        return ''
            + '<div class="streamflix-netflix-wall-wrap" aria-hidden="true">'
            + '  <div class="streamflix-netflix-wall-grid" id="streamflix-netflix-wall-grid"></div>'
            + '  <div class="streamflix-netflix-wall-scrim"></div>'
            + '  <div class="streamflix-netflix-horizon-arc"></div>'
            + '</div>';
    }

    function bindNetflixWallImageFallbacks(container) {
        if (!container) {
            return;
        }
        var imgs = container.querySelectorAll('.streamflix-netflix-wall-tile img');
        Array.prototype.forEach.call(imgs, function (img) {
            if (img.getAttribute('data-streamflix-bound') === '1') {
                return;
            }
            img.setAttribute('data-streamflix-bound', '1');
            if (img.complete && img.naturalWidth > 0) {
                img.classList.add('is-loaded');
            } else {
                img.addEventListener('load', function () {
                    img.classList.add('is-loaded');
                });
            }
            img.addEventListener('error', function () {
                var wallId = img.getAttribute('data-wall-item-id');
                if (wallId && img.getAttribute('data-wall-kind') === 'backdrop') {
                    state.noBackdropItemIds[wallId] = true;
                }
                var fallback = img.getAttribute('data-fallback-src');
                if (fallback && img.getAttribute('data-tried-fallback') !== '1') {
                    img.setAttribute('data-tried-fallback', '1');
                    img.setAttribute('data-wall-kind', 'primary');
                    img.src = fallback;
                } else {
                    img.style.display = 'none';
                }
            });
        });
    }

    function refreshNetflixBackdropWallInPlace() {
        var stage = document.getElementById('streamflix-stage');
        var viewKey = stage ? (stage.getAttribute('data-view') || '') : '';
        syncNetflixBackdropWallForView(viewKey);
    }

    /* ----------------------------------------------------------------------
       3. Screen A: Sign-In Gate (Google OAuth, Standard Jellyfin Login, Hybrid Mode & Admin Sign-In)
       ---------------------------------------------------------------------- */
    function buildPasswordLoginFormHtml(opts) {
        opts = opts || {};
        var endpoint = opts.endpoint || '/StreamFlix/Auth/StandardLogin';
        var btnLabel = opts.buttonLabel || 'Sign In';
        var userLabel = opts.usernamePlaceholder || 'Jellyfin username';
        var pwdLabel = opts.passwordPlaceholder || 'Password';
        var adminOnly = Boolean(opts.adminOnly);
        return ''
            + '<form class="streamflix-login-form" id="streamflix-password-login-form" data-endpoint="' + escapeHtml(endpoint) + '" data-admin-only="' + (adminOnly ? '1' : '0') + '" novalidate>'
            + '  <div class="streamflix-auth-alert streamflix-auth-alert-error" id="streamflix-login-form-error" style="display:none;" role="alert" aria-live="assertive"></div>'
            + '  <div class="streamflix-login-field">'
            + '    <input type="text" class="streamflix-login-input" id="streamflix-login-username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="' + escapeHtml(userLabel) + '" aria-label="' + escapeHtml(userLabel) + '" required />'
            + '  </div>'
            + '  <div class="streamflix-login-field streamflix-login-pwd-wrap">'
            + '    <input type="password" class="streamflix-login-input" id="streamflix-login-password" name="password" autocomplete="current-password" placeholder="' + escapeHtml(pwdLabel) + '" aria-label="' + escapeHtml(pwdLabel) + '" />'
            + '    <button type="button" class="streamflix-pwd-toggle" id="streamflix-pwd-toggle-btn" title="Show password" aria-label="Show password">' + icon('eye') + '</button>'
            + '  </div>'
            + '  <button type="submit" class="streamflix-btn-primary streamflix-btn-block streamflix-login-submit" id="streamflix-password-submit-btn">'
            + (adminOnly ? icon('shield') : '')
            + '    <span>' + escapeHtml(btnLabel) + '</span>'
            + '  </button>'
            + '</form>';
    }

    function bindPasswordLoginForm(root) {
        var form = root && root.querySelector('#streamflix-password-login-form');
        if (!form) {
            return;
        }
        var userIn = form.querySelector('#streamflix-login-username');
        var pwdIn = form.querySelector('#streamflix-login-password');
        var pwdToggle = form.querySelector('#streamflix-pwd-toggle-btn');
        var submitBtn = form.querySelector('#streamflix-password-submit-btn');
        var errBox = form.querySelector('#streamflix-login-form-error');
        var card = form.closest ? form.closest('.streamflix-auth-card') : null;
        var endpoint = form.getAttribute('data-endpoint') || '/StreamFlix/Auth/StandardLogin';
        var adminOnly = form.getAttribute('data-admin-only') === '1';
        var busy = false;

        if (pwdToggle && pwdIn) {
            pwdToggle.addEventListener('click', function () {
                var showing = pwdIn.type === 'text';
                pwdIn.type = showing ? 'password' : 'text';
                pwdToggle.innerHTML = icon(showing ? 'eye' : 'eyeOff');
                pwdToggle.title = showing ? 'Show password' : 'Hide password';
                pwdToggle.setAttribute('aria-label', pwdToggle.title);
                try { pwdIn.focus(); } catch (e) {}
            });
        }

        function showFormError(msg) {
            if (errBox) {
                var fCode = extractStreamFlixErrorCode(msg);
                errBox.innerHTML = '<span>' + escapeHtml(msg || 'Sign-in failed.') + '</span>'
                    + (fCode
                        ? ('<span class="streamflix-err-inline-tools">'
                            + '<button type="button" class="streamflix-link-btn" data-form-err-copy="' + escapeHtml(fCode) + '">Copy Report</button>'
                            + '<button type="button" class="streamflix-link-btn" data-form-err-guide="' + escapeHtml(fCode) + '">Error Guide</button>'
                            + '</span>')
                        : '');
                errBox.style.display = 'flex';
                var cpB = errBox.querySelector('[data-form-err-copy]');
                if (cpB) {
                    cpB.addEventListener('click', function () {
                        copyTextToClipboard(buildDiagnosticReportMarkdown({ code: fCode, message: msg }), 'Diagnostic report copied.');
                    });
                }
                var gdB = errBox.querySelector('[data-form-err-guide]');
                if (gdB) {
                    gdB.addEventListener('click', function () {
                        openErrorCodeReferenceModal(fCode);
                    });
                }
            }
            if (card) {
                card.classList.remove('streamflix-shake');
                void card.offsetWidth;
                card.classList.add('streamflix-shake');
            }
        }

        function clearFormError() {
            if (errBox && errBox.style.display !== 'none') {
                errBox.style.display = 'none';
                errBox.textContent = '';
            }
        }

        if (userIn) {
            userIn.addEventListener('input', clearFormError);
        }
        if (pwdIn) {
            pwdIn.addEventListener('input', clearFormError);
        }

        form.addEventListener('submit', function (ev) {
            ev.preventDefault();
            if (busy) {
                return;
            }
            var username = userIn ? userIn.value.trim() : '';
            var password = pwdIn ? pwdIn.value : '';
            if (!username) {
                showFormError(adminOnly ? 'Enter a Jellyfin Administrator username.' : 'Enter your Jellyfin username.');
                if (userIn) {
                    try { userIn.focus(); } catch (e) {}
                }
                return;
            }

            busy = true;
            clearFormError();
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.classList.add('streamflix-btn-loading');
            }
            var dev = getJellyfinDeviceInfo();
            apiFetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: username,
                    password: password,
                    deviceId: dev.deviceId,
                    deviceName: dev.deviceName,
                    clientName: dev.appName,
                    clientVersion: dev.appVersion
                })
            }).then(function (res) {
                busy = false;
                if (!res || !res.verified || !res.sessionToken) {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.classList.remove('streamflix-btn-loading');
                    }
                    showFormError((res && res.message) || 'Sign-in could not be verified.');
                    return;
                }

                state.adminLoginExpanded = false;
                setHouseholdSession({
                    token: res.sessionToken,
                    authKind: res.authKind || (adminOnly ? 'jellyfin_admin' : 'jellyfin'),
                    email: '',
                    username: res.username || username,
                    userId: res.userId || '',
                    name: res.name || res.username || username,
                    isAdmin: Boolean(res.isAdmin || adminOnly),
                    picture: '',
                    expiresAt: res.expiresAt || ''
                });

                clearActiveProfileState(true);

                if (res.jellyfinAccessToken && res.userId) {
                    if (res.isAdmin || adminOnly) {
                        saveAdminAuth({
                            userId: res.userId,
                            userName: res.username || username,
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
                var tvPairDone = typeof completePendingTvPairApprovalIfAny === 'function'
                    ? completePendingTvPairApprovalIfAny()
                    : null;
                return Promise.resolve(tvPairDone).then(function () {
                    return fetchPublicConfig(true);
                }).then(function () {
                    var pending = pendingId ? findProfileById(pendingId) : null;
                    if (!pending && !res.isAdmin && !adminOnly) {
                        var allProfs = (state.config && Array.isArray(state.config.profiles)) ? state.config.profiles : [];
                        var activatable = allProfs.filter(function (p) { return p && p.canActivate !== false; });
                        if (activatable.length === 1) {
                            pending = activatable[0];
                        }
                    }
                    renderProfilePickerGate();
                    if (pending) {
                        handleSelectProfile(pending);
                    } else {
                        showToast('Signed in as ' + (res.username || username), 'success');
                    }
                });
            }).catch(function (err) {
                busy = false;
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.classList.remove('streamflix-btn-loading');
                }
                var code = err && err.code;
                showFormError((err && err.message) || 'Invalid Jellyfin username or password.');
                if (code === 'admin_only') {
                    if (userIn) {
                        try { userIn.focus(); userIn.select(); } catch (e1) {}
                    }
                } else if (pwdIn) {
                    pwdIn.value = '';
                    try { pwdIn.focus(); } catch (e2) {}
                }
            });
        });
    }

    function renderGoogleAuthGate(statusText, errorText) {
        var cfg = state.config || DEFAULT_CONFIG;
        var pendingPkRelay = typeof loadPendingPasskeyLoginRelay === 'function' ? loadPendingPasskeyLoginRelay() : null;
        var pendingOidcRelay = typeof loadPendingOidcFlow === 'function' ? loadPendingOidcFlow() : null;
        var pendingGoogleRelay = typeof loadPendingGoogleDesktopFlow === 'function' ? loadPendingGoogleDesktopFlow() : null;
        var hasStoredExternalRelay = Boolean(pendingPkRelay || pendingOidcRelay || pendingGoogleRelay);
        var busy = Boolean(state.verifyingGoogle || state.passkeyInFlight || state.startingOidcRedirect || state.startingGoogleDesktopRelay || state.startingPasskeyRelay || pendingPkRelay);
        var waitingExternalBrowser = Boolean((state.startingOidcRedirect || state.startingGoogleDesktopRelay || state.startingPasskeyRelay || hasStoredExternalRelay)
            && typeof canOpenExternalSystemBrowser === 'function'
            && canOpenExternalSystemBrowser());
        var stageHtml;
        var viewKey = 'auth';

        if (!state.configFresh && !state.configAttempted && !cfg.googleConfigured && !cfg.oidcConfigured && !cfg.allowStandardJellyfinLogin && !cfg.enablePasskeys) {
            // Server config hasn't arrived yet: show a neutral loader instead of flashing the setup card
            setGateView('loading', '', ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="streamflix-auth-card streamflix-auth-card-loading"><span class="streamflix-inline-spinner"></span></div>'
                + '</div>');
            return;
        }

        var googleEnabled = cfg.enableGoogleSignIn !== false && Boolean(cfg.googleConfigured);
        var oidcEnabled = Boolean(cfg.enableCustomOidc && cfg.oidcConfigured);
        var ssoEnabled = googleEnabled || oidcEnabled;
        var oidcLabel = getOidcProviderLabel();
        var stdEnabled = Boolean(cfg.allowStandardJellyfinLogin);
        var canAdminFallback = Boolean(cfg.canShowAdminFallback);
        var guestPassesEnabled = areGuestPassesEnabled();

        if (!canAdminFallback && state.adminLoginExpanded) {
            state.adminLoginExpanded = false;
        }
        if (!guestPassesEnabled && state.guestPassExpanded) {
            state.guestPassExpanded = false;
        }

        var guestFootBtnHtml = guestPassesEnabled
            ? ('<button type="button" class="streamflix-admin-fallback-link streamflix-guest-pass-link" id="streamflix-expand-guest-pass">'
                + icon('ticket') + '<span>' + escapeHtml(sfT('have_guest_pass')) + '</span>'
                + '</button>')
            : '';

        var isTvGate = (typeof detectTvEnvironment === 'function' && detectTvEnvironment())
            || (typeof isTvOrDpadActive === 'function' && isTvOrDpadActive());
        var isPhoneGate = !isTvGate && (typeof detectPhoneEnvironment === 'function' && detectPhoneEnvironment());
        var passkeyEnabled = !isTvGate && typeof isPasskeySignInAvailable === 'function' && isPasskeySignInAvailable();
        var passkeyConfigured = Boolean(cfg.enablePasskeys && cfg.passkeysConfigured);
        var tvQuickConnectReady = isTvGate && Boolean(state.config && state.config.allowTvQuickConnect && state.config.quickConnectEnabled);
        var showTvQuickConnect = tvQuickConnectReady && !state.guestPassExpanded && !state.adminLoginExpanded && Boolean(state.tvQuickConnectExpanded);
        var showQrSidePanel = isTvGate
            ? (!state.guestPassExpanded && !state.adminLoginExpanded && !showTvQuickConnect)
            : (!state.guestPassExpanded && !state.adminLoginExpanded && (ssoEnabled || stdEnabled || passkeyEnabled || passkeyConfigured) && Boolean(state.tvQrExpanded));
        var tvQcFootBtnHtml = (tvQuickConnectReady && !showTvQuickConnect)
            ? ('<button type="button" class="streamflix-admin-fallback-link streamflix-tv-qc-trigger-btn" id="streamflix-expand-tv-qc">'
                + icon('link') + '<span>' + escapeHtml(sfT('quick_connect')) + '</span>'
                + '</button>')
            : '';
        var qrToggleFootBtnHtml = (!isPhoneGate && !isTvGate && (ssoEnabled || stdEnabled || passkeyEnabled || passkeyConfigured))
            ? ('<button type="button" class="streamflix-admin-fallback-link" id="streamflix-toggle-tv-qr">'
                + icon('qr') + '<span>' + escapeHtml(state.tvQrExpanded ? sfT('hide_phone_qr') : sfT('scan_phone')) + '</span>'
                + '</button>')
            : '';
        var tvQrPanelHtml = showQrSidePanel
            ? (''
                + '<div class="streamflix-tv-qr-panel">'
                + '  <div class="streamflix-auth-kicker">Instant Sign-In</div>'
                + '  <h2>' + escapeHtml(sfT('scan_phone')) + '</h2>'
                + '  <div class="streamflix-tv-qr-box" id="streamflix-tv-qr-svg"><span class="streamflix-inline-spinner"></span></div>'
                + '  <div class="streamflix-tv-qr-code-pill" id="streamflix-tv-qr-code">' + escapeHtml((state.tvPairData && state.tvPairData.code) || '•••-•••') + '</div>'
                + '  <p class="streamflix-tv-qr-sub" id="streamflix-tv-qr-status">Point your phone camera at the QR code to unlock ' + escapeHtml(getBrandName()) + ' without typing.</p>'
                + '  <button type="button" class="streamflix-link-btn" id="streamflix-refresh-tv-qr">Refresh QR code</button>'
                + '</div>')
            : '';

        var defaultRelayStatus = (pendingPkRelay && pendingPkRelay.verificationCode)
            ? ('Complete passkey sign-in in your browser (Code: ' + String(pendingPkRelay.verificationCode).replace(/-/g, '\u2011') + ')…')
            : 'Complete sign-in in your browser — this app will unlock automatically…';
        var effectiveStatus = statusText || (waitingExternalBrowser ? defaultRelayStatus : '');
        var gateErrCode = errorText ? extractStreamFlixErrorCode(errorText) : '';
        var alertsHtml = ''
            + (effectiveStatus
                ? '<div class="streamflix-auth-alert"><span class="streamflix-inline-spinner"></span><span>' + escapeHtml(effectiveStatus) + '</span>'
                    + (waitingExternalBrowser ? ' <button type="button" class="streamflix-link-btn" id="streamflix-cancel-desktop-sso" style="margin-left:auto;">Cancel</button>' : '')
                    + '</div>'
                : '')
            + (errorText
                ? ('<div class="streamflix-auth-alert streamflix-auth-alert-error"><span>' + escapeHtml(errorText) + '</span>'
                    + '<span class="streamflix-err-inline-tools">'
                    + '<button type="button" class="streamflix-link-btn" id="streamflix-gate-copy-report">Copy Report</button>'
                    + '<button type="button" class="streamflix-link-btn" id="streamflix-gate-err-guide">' + (gateErrCode ? escapeHtml(gateErrCode) + ' Guide' : 'Error Guide') + '</button>'
                    + '</span></div>')
                : '');

        var passkeyBtnHtml = passkeyEnabled
            ? '<button type="button" class="streamflix-passkey-btn' + ((!ssoEnabled && !stdEnabled) ? ' streamflix-passkey-btn-primary' : '') + '" id="streamflix-passkey-login-btn"' + (busy ? ' disabled' : '') + '>'
              + PASSKEY_BTN_SVG
              + '<span>' + escapeHtml(state.startingPasskeyRelay ? 'Waiting for browser…' : (state.passkeyInFlight ? 'Verifying passkey…' : 'Sign in with Passkey')) + '</span>'
              + '</button>'
            : '';

        var ssoButtonsHtml = '<div class="streamflix-sso-stack">'
            + (googleEnabled
                ? '<button type="button" class="streamflix-google-btn" id="streamflix-google-login-btn"' + (busy ? ' disabled' : '') + '>'
                  + GOOGLE_G_SVG
                  + '<span>' + escapeHtml(state.startingGoogleDesktopRelay ? 'Waiting for browser…' : (busy ? 'Verifying…' : sfT('continue_google'))) + '</span>'
                  + '</button>'
                : '')
            + (oidcEnabled
                ? '<button type="button" class="streamflix-oidc-btn' + (!googleEnabled ? ' streamflix-oidc-btn-primary' : '') + '" id="streamflix-oidc-login-btn"' + (busy ? ' disabled' : '') + '>'
                  + OIDC_SSO_SVG
                  + '<span>' + (state.startingOidcRedirect ? (waitingExternalBrowser ? 'Waiting for browser…' : 'Redirecting…') : (busy ? 'Verifying…' : ('Continue with ' + escapeHtml(oidcLabel)))) + '</span>'
                  + '</button>'
                : '')
            + passkeyBtnHtml
            + '</div>';

        var ssoLeadCopy = (googleEnabled && oidcEnabled)
            ? ('Sign in with Google or ' + escapeHtml(oidcLabel) + ' to unlock ' + escapeHtml(getBrandName()) + ' on this device. You\'ll choose who\'s watching next.')
            : (oidcEnabled
                ? ('Sign in with ' + escapeHtml(oidcLabel) + ' to unlock ' + escapeHtml(getBrandName()) + ' on this device. You\'ll choose who\'s watching next.')
                : ('Use your approved Google account to unlock ' + escapeHtml(getBrandName()) + ' on this device. You\'ll choose who\'s watching next.'));

        var hybridLeadCopy = (googleEnabled && oidcEnabled)
            ? ('Sign in with Google, ' + escapeHtml(oidcLabel) + ', or your Jellyfin account to unlock ' + escapeHtml(getBrandName()) + ' and choose who\'s watching.')
            : ('Sign in with ' + (oidcEnabled ? escapeHtml(oidcLabel) : 'Google') + ' or your Jellyfin account to unlock ' + escapeHtml(getBrandName()) + ' and choose who\'s watching.');

        if (isTvGate && !state.guestPassExpanded && !state.adminLoginExpanded) {
            // Smart TV Sign-In Gate: Scan with Phone QR (+ Jellyfin Password when enabled; optional Quick Connect behind button)
            if (showTvQuickConnect) {
                viewKey = 'auth-tv-qc';
                stageHtml = ''
                    + '<div class="streamflix-center-stage">'
                    + '  <div class="streamflix-auth-single-wrap">'
                    + '    <div class="streamflix-auth-card streamflix-tv-qc-card">'
                    + '      <div class="streamflix-auth-kicker">Quick Connect</div>'
                    + '      <h1>' + escapeHtml(sfT('quick_connect')) + '</h1>'
                    + '      <div class="streamflix-tv-qr-code-pill streamflix-tv-qc-code-pill" id="streamflix-tv-qc-code">' + escapeHtml((state.tvQuickConnectData && state.tvQuickConnectData.code) || '••••••') + '</div>'
                    + '      <p class="streamflix-tv-qr-sub" id="streamflix-tv-qc-status">Enter this code under Quick Connect on your phone or browser to sign in.</p>'
                    + '      <button type="button" class="streamflix-link-btn" id="streamflix-refresh-tv-qc">Refresh Quick Connect code</button>'
                    + alertsHtml
                    + '      <div class="streamflix-auth-foot">'
                    + '        <button type="button" class="streamflix-link-btn" id="streamflix-collapse-tv-qc">← Back to Sign-In</button>'
                    + '      </div>'
                    + '    </div>'
                    + '  </div>'
                    + '</div>';
            } else if (stdEnabled) {
                viewKey = 'auth-tv-std';
                stageHtml = ''
                    + '<div class="streamflix-center-stage">'
                    + '  <div class="streamflix-tv-auth-split">'
                    + tvQrPanelHtml
                    + '    <div class="streamflix-auth-card">'
                    + '      <h1>' + escapeHtml(sfT('sign_in')) + '</h1>'
                    + '      <p>Sign in with your Jellyfin account to unlock ' + escapeHtml(getBrandName()) + ' on this TV.</p>'
                    + alertsHtml
                    + buildPasswordLoginFormHtml({
                        endpoint: '/StreamFlix/Auth/StandardLogin',
                        buttonLabel: 'Sign In',
                        usernamePlaceholder: 'Jellyfin username',
                        passwordPlaceholder: 'Password',
                        adminOnly: false
                    })
                    + (tvQcFootBtnHtml ? ('      <div class="streamflix-auth-foot streamflix-auth-foot-row">' + tvQcFootBtnHtml + '      </div>') : '')
                    + '    </div>'
                    + '  </div>'
                    + '</div>';
            } else {
                viewKey = 'auth-tv';
                var tvQrOnlyPanelHtml = ''
                    + '<div class="streamflix-tv-qr-panel">'
                    + '  <div class="streamflix-auth-kicker">Instant Sign-In</div>'
                    + '  <h2>' + escapeHtml(sfT('scan_phone')) + '</h2>'
                    + '  <div class="streamflix-tv-qr-box" id="streamflix-tv-qr-svg"><span class="streamflix-inline-spinner"></span></div>'
                    + '  <div class="streamflix-tv-qr-code-pill" id="streamflix-tv-qr-code">' + escapeHtml((state.tvPairData && state.tvPairData.code) || '•••-•••') + '</div>'
                    + '  <p class="streamflix-tv-qr-sub" id="streamflix-tv-qr-status">Point your phone camera at the QR code to unlock ' + escapeHtml(getBrandName()) + ' without typing.</p>'
                    + alertsHtml
                    + '  <button type="button" class="streamflix-link-btn" id="streamflix-refresh-tv-qr">Refresh QR code</button>'
                    + (tvQcFootBtnHtml ? ('  <div class="streamflix-auth-foot streamflix-auth-foot-row">' + tvQcFootBtnHtml + '  </div>') : '')
                    + '</div>';
                stageHtml = ''
                    + '<div class="streamflix-center-stage">'
                    + '  <div class="streamflix-auth-single-wrap">'
                    + tvQrOnlyPanelHtml
                    + '  </div>'
                    + '</div>';
            }
        } else if (state.guestPassExpanded) {
            viewKey = 'auth-guest';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="streamflix-auth-card' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <div class="streamflix-auth-kicker">Temporary Invite</div>'
                + '    <h1>Guest Pass</h1>'
                + '    <p>Paste your Guest Pass code or invite link below to start watching on ' + escapeHtml(getBrandName()) + '.</p>'
                + alertsHtml
                + '    <form class="streamflix-login-form" id="streamflix-guest-redeem-form" autocomplete="off">'
                + '      <div class="streamflix-login-field">'
                + '        <input type="text" class="streamflix-login-input" id="streamflix-guest-code-input" placeholder="sf_gp_… or invite link" autocomplete="off" spellcheck="false" required />'
                + '      </div>'
                + '      <div class="streamflix-login-form-error" id="streamflix-guest-form-error" aria-live="assertive"></div>'
                + '      <button type="submit" class="streamflix-btn-primary streamflix-login-submit" id="streamflix-guest-submit-btn">Redeem Guest Pass</button>'
                + '    </form>'
                + '    <div class="streamflix-auth-foot">'
                + '      <button type="button" class="streamflix-link-btn" id="streamflix-collapse-guest-pass">← Back to Sign-In</button>'
                + '    </div>'
                + '  </div>'
                + '</div>';
        } else if (!ssoEnabled && !stdEnabled && !passkeyConfigured) {
            // Unconfigured Setup / Owner-Only Mode (no SSO, no Standard login, and no registered passkeys yet)
            viewKey = 'setup';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="' + (showQrSidePanel ? 'streamflix-tv-auth-split' : 'streamflix-auth-single-wrap') + '">'
                + tvQrPanelHtml
                + '  <div class="streamflix-auth-card streamflix-auth-card-setup' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <div class="streamflix-auth-kicker">Administrator Access</div>'
                + '    <h1>Sign in to ' + escapeHtml(getBrandName()) + '</h1>'
                + '    <p>Sign in with a Jellyfin <strong>Administrator</strong> account to open profiles or configure Google Sign-In &amp; household access in <strong>Dashboard → Plugins → StreamFlix</strong>.</p>'
                + alertsHtml
                + buildPasswordLoginFormHtml({
                    endpoint: '/StreamFlix/Auth/AdminLogin',
                    buttonLabel: 'Sign in as Administrator',
                    usernamePlaceholder: 'Administrator username',
                    passwordPlaceholder: 'Password',
                    adminOnly: true
                })
                + ((guestFootBtnHtml || qrToggleFootBtnHtml)
                    ? ('    <div class="streamflix-auth-foot streamflix-auth-foot-row">' + guestFootBtnHtml + qrToggleFootBtnHtml + '</div>')
                    : '')
                + '    <details class="streamflix-setup-hint">'
                + '      <summary>Setting up Google OAuth?</summary>'
                + '      <div class="streamflix-setup-hint-body">'
                + '        Authorized Redirect URI for Google Cloud Console:'
                + '        <code class="streamflix-auth-code">' + escapeHtml(getGoogleRedirectUri()) + '</code>'
                + '      </div>'
                + '    </details>'
                + '  </div>'
                + '  </div>'
                + '</div>';
        } else if ((ssoEnabled || passkeyConfigured) && !stdEnabled && state.adminLoginExpanded && canAdminFallback) {
            // Expanded Admin Sign-In fallback view on SSO-Only or Passkey-Only Sign-In screen
            viewKey = 'auth-admin';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="streamflix-auth-card">'
                + '    <div class="streamflix-auth-kicker">Server Owner</div>'
                + '    <h1>Admin Sign-In</h1>'
                + '    <p>Sign in with a Jellyfin <strong>Administrator</strong> account. Standard non-admin accounts are strictly blocked on this fallback.</p>'
                + alertsHtml
                + buildPasswordLoginFormHtml({
                    endpoint: '/StreamFlix/Auth/AdminLogin',
                    buttonLabel: 'Sign in as Administrator',
                    usernamePlaceholder: 'Administrator username',
                    passwordPlaceholder: 'Password',
                    adminOnly: true
                })
                + '    <div class="streamflix-auth-foot">'
                + '      <button type="button" class="streamflix-link-btn" id="streamflix-collapse-admin-login">← Back to Sign-In</button>'
                + '    </div>'
                + '  </div>'
                + '</div>';
        } else if (!ssoEnabled && !stdEnabled && passkeyConfigured) {
            // Passkey-Only Mode (+ Guest Pass, Phone QR, and optional gated Admin Sign-In fallback)
            var pkAdminFootBtnHtml = canAdminFallback
                ? ('<button type="button" class="streamflix-admin-fallback-link" id="streamflix-expand-admin-login">'
                    + icon('shield') + '<span>Admin Sign-In</span>'
                    + '</button>')
                : '';
            viewKey = 'auth-passkey';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="' + (showQrSidePanel ? 'streamflix-tv-auth-split' : 'streamflix-auth-single-wrap') + '">'
                + tvQrPanelHtml
                + '  <div class="streamflix-auth-card' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <div class="streamflix-auth-kicker">Passwordless Sign-In</div>'
                + '    <h1>Sign in to ' + escapeHtml(getBrandName()) + '</h1>'
                + '    <p>' + (passkeyEnabled
                    ? ('Use a saved passkey on this device to unlock ' + escapeHtml(getBrandName()) + '.')
                    : ('Passkeys require <strong>HTTPS</strong> (or <code>localhost</code>) in a supported browser. Use Phone QR or another enabled sign-in option below.')) + '</p>'
                + alertsHtml
                + (passkeyEnabled ? ('    <div class="streamflix-sso-stack">' + passkeyBtnHtml + '</div>') : '')
                + ((guestFootBtnHtml || qrToggleFootBtnHtml || pkAdminFootBtnHtml)
                    ? ('    <div class="streamflix-auth-foot streamflix-auth-foot-row">' + guestFootBtnHtml + qrToggleFootBtnHtml + pkAdminFootBtnHtml + '</div>')
                    : '')
                + '  </div>'
                + '  </div>'
                + '</div>';
        } else if (ssoEnabled && stdEnabled) {
            // Hybrid Mode: SSO (Google / OIDC) + Standard Jellyfin Account Sign-In
            viewKey = 'auth-hybrid';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="' + (showQrSidePanel ? 'streamflix-tv-auth-split' : 'streamflix-auth-single-wrap') + '">'
                + tvQrPanelHtml
                + '  <div class="streamflix-auth-card' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <h1>' + escapeHtml(sfT('sign_in')) + '</h1>'
                + '    <p>' + hybridLeadCopy + '</p>'
                + alertsHtml
                + ssoButtonsHtml
                + '    <div class="streamflix-auth-divider"><span>or sign in with Jellyfin</span></div>'
                + buildPasswordLoginFormHtml({
                    endpoint: '/StreamFlix/Auth/StandardLogin',
                    buttonLabel: 'Sign in with Jellyfin Account',
                    usernamePlaceholder: 'Jellyfin username',
                    passwordPlaceholder: 'Password',
                    adminOnly: false
                })
                + ((guestFootBtnHtml || qrToggleFootBtnHtml)
                    ? ('    <div class="streamflix-auth-foot streamflix-auth-foot-row">' + guestFootBtnHtml + qrToggleFootBtnHtml + '    </div>')
                    : '')
                + '  </div>'
                + '  </div>'
                + '</div>';
        } else if (!ssoEnabled && stdEnabled) {
            // Standard Jellyfin Login Only (+ optional Passkey sign-in)
            viewKey = 'auth-standard';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="' + (showQrSidePanel ? 'streamflix-tv-auth-split' : 'streamflix-auth-single-wrap') + '">'
                + tvQrPanelHtml
                + '  <div class="streamflix-auth-card' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <h1>' + escapeHtml(sfT('sign_in')) + '</h1>'
                + '    <p>' + (passkeyEnabled
                    ? ('Sign in with a passkey or your Jellyfin account to unlock ' + escapeHtml(getBrandName()) + ' on this device.')
                    : ('Sign in with your Jellyfin account to unlock ' + escapeHtml(getBrandName()) + ' on this device. You\'ll choose who\'s watching next.')) + '</p>'
                + alertsHtml
                + (passkeyEnabled
                    ? ('    <div class="streamflix-sso-stack">' + passkeyBtnHtml + '</div>'
                        + '    <div class="streamflix-auth-divider"><span>or sign in with password</span></div>')
                    : '')
                + buildPasswordLoginFormHtml({
                    endpoint: '/StreamFlix/Auth/StandardLogin',
                    buttonLabel: 'Sign In',
                    usernamePlaceholder: 'Jellyfin username',
                    passwordPlaceholder: 'Password',
                    adminOnly: false
                })
                + ((guestFootBtnHtml || qrToggleFootBtnHtml)
                    ? ('    <div class="streamflix-auth-foot streamflix-auth-foot-row">' + guestFootBtnHtml + qrToggleFootBtnHtml + '    </div>')
                    : '')
                + '  </div>'
                + '  </div>'
                + '</div>';
        } else {
            // SSO Only (Google, OIDC, or both) + Guest Pass + optional subtle Admin Sign-In button/link
            var adminFootBtnHtml = canAdminFallback
                ? ('<button type="button" class="streamflix-admin-fallback-link" id="streamflix-expand-admin-login">'
                    + icon('shield') + '<span>Admin Sign-In</span>'
                    + '</button>')
                : '';
            viewKey = 'auth';
            stageHtml = ''
                + '<div class="streamflix-center-stage">'
                + '  <div class="' + (showQrSidePanel ? 'streamflix-tv-auth-split' : 'streamflix-auth-single-wrap') + '">'
                + tvQrPanelHtml
                + '  <div class="streamflix-auth-card' + (busy ? ' streamflix-busy' : '') + '">'
                + '    <h1>' + escapeHtml(sfT('sign_in')) + '</h1>'
                + '    <p>' + ssoLeadCopy + '</p>'
                + alertsHtml
                + ssoButtonsHtml
                + ((guestFootBtnHtml || qrToggleFootBtnHtml || adminFootBtnHtml)
                    ? ('    <div class="streamflix-auth-foot streamflix-auth-foot-row">' + guestFootBtnHtml + qrToggleFootBtnHtml + adminFootBtnHtml + '    </div>')
                    : '')
                + '  </div>'
                + '  </div>'
                + '</div>';
        }

        var hasPendingOidcNow = typeof loadPendingOidcFlow === 'function' && Boolean(loadPendingOidcFlow());
        transitionAppPhase(hasPendingOidcNow ? APP_PHASES.OIDC_PENDING : APP_PHASES.AUTH_REQUIRED);

        var canSwitchSrv = canSwitchJellyfinServer();
        var authActionsHtml = ''
            + (canSwitchSrv
                ? ('<button type="button" class="streamflix-ghost-btn" id="streamflix-gate-switch-server-btn" title="Switch Jellyfin Server">'
                    + icon('server') + '<span>' + escapeHtml(sfT('switch_server')) + '</span></button>')
                : '')
            + ((typeof canCancelExplicitAuthToPicker === 'function' && canCancelExplicitAuthToPicker())
                ? ('<button type="button" class="streamflix-ghost-btn" id="streamflix-cancel-explicit-auth-btn">'
                    + icon('chevronLeft') + '<span>Back to Profiles</span></button>')
                : '');

        var root = setGateView(viewKey, authActionsHtml, stageHtml);

        var gateSwitchServerBtn = root.querySelector('#streamflix-gate-switch-server-btn');
        if (gateSwitchServerBtn) {
            gateSwitchServerBtn.addEventListener('click', function () {
                openJellyfinServerSelector();
            });
        }

        var cancelExplicitAuthBtn = root.querySelector('#streamflix-cancel-explicit-auth-btn');
        if (cancelExplicitAuthBtn) {
            cancelExplicitAuthBtn.addEventListener('click', function () {
                if (typeof cancelExplicitAuthPrompt === 'function') {
                    cancelExplicitAuthPrompt();
                }
            });
        }

        var loginBtn = root.querySelector('#streamflix-google-login-btn');
        if (loginBtn) {
            loginBtn.addEventListener('click', function () {
                startGoogleOAuthRedirect('', '');
            });
        }

        var oidcBtn = root.querySelector('#streamflix-oidc-login-btn');
        if (oidcBtn) {
            oidcBtn.addEventListener('click', function () {
                startOidcRedirect('', '');
            });
        }

        var passkeyBtn = root.querySelector('#streamflix-passkey-login-btn');
        if (passkeyBtn) {
            passkeyBtn.addEventListener('click', function () {
                if (typeof startPasskeySignIn === 'function') {
                    startPasskeySignIn();
                }
            });
        }

        var cancelDesktopSsoBtn = root.querySelector('#streamflix-cancel-desktop-sso');
        if (cancelDesktopSsoBtn) {
            cancelDesktopSsoBtn.addEventListener('click', function () {
                if (typeof cancelPendingDesktopAuthFlows === 'function') {
                    cancelPendingDesktopAuthFlows();
                }
            });
        }

        var gateCopyRepBtn = root.querySelector('#streamflix-gate-copy-report');
        if (gateCopyRepBtn) {
            gateCopyRepBtn.addEventListener('click', function () {
                copyTextToClipboard(buildDiagnosticReportMarkdown({ code: gateErrCode || undefined, message: errorText }), 'Diagnostic report copied.');
            });
        }
        var gateErrGuideBtn = root.querySelector('#streamflix-gate-err-guide');
        if (gateErrGuideBtn) {
            gateErrGuideBtn.addEventListener('click', function () {
                openErrorCodeReferenceModal(gateErrCode || '');
            });
        }

        var expandAdminBtn = root.querySelector('#streamflix-expand-admin-login');
        if (expandAdminBtn) {
            expandAdminBtn.addEventListener('click', function () {
                state.guestPassExpanded = false;
                state.tvQuickConnectExpanded = false;
                state.adminLoginExpanded = true;
                if (typeof stopTvPairSignInPolling === 'function') {
                    stopTvPairSignInPolling();
                }
                if (typeof stopTvQuickConnectPolling === 'function') {
                    stopTvQuickConnectPolling();
                }
                renderGoogleAuthGate();
            });
        }

        var collapseAdminBtn = root.querySelector('#streamflix-collapse-admin-login');
        if (collapseAdminBtn) {
            collapseAdminBtn.addEventListener('click', function () {
                state.adminLoginExpanded = false;
                renderGoogleAuthGate();
            });
        }

        var expandGuestBtn = root.querySelector('#streamflix-expand-guest-pass');
        if (expandGuestBtn) {
            expandGuestBtn.addEventListener('click', function () {
                state.adminLoginExpanded = false;
                state.tvQuickConnectExpanded = false;
                state.guestPassExpanded = true;
                if (typeof stopTvPairSignInPolling === 'function') {
                    stopTvPairSignInPolling();
                }
                if (typeof stopTvQuickConnectPolling === 'function') {
                    stopTvQuickConnectPolling();
                }
                renderGoogleAuthGate();
            });
        }

        var collapseGuestBtn = root.querySelector('#streamflix-collapse-guest-pass');
        if (collapseGuestBtn) {
            collapseGuestBtn.addEventListener('click', function () {
                state.guestPassExpanded = false;
                renderGoogleAuthGate();
            });
        }

        var toggleTvQrBtn = root.querySelector('#streamflix-toggle-tv-qr');
        if (toggleTvQrBtn) {
            toggleTvQrBtn.addEventListener('click', function () {
                state.tvQrExpanded = !state.tvQrExpanded;
                if (!state.tvQrExpanded && typeof stopTvPairSignInPolling === 'function') {
                    stopTvPairSignInPolling();
                }
                renderGoogleAuthGate();
            });
        }

        var refreshTvQrBtn = root.querySelector('#streamflix-refresh-tv-qr');
        if (refreshTvQrBtn) {
            refreshTvQrBtn.addEventListener('click', function () {
                if (typeof startOrRefreshTvPairQr === 'function') {
                    startOrRefreshTvPairQr(true);
                }
            });
        }

        var expandTvQcBtn = root.querySelector('#streamflix-expand-tv-qc');
        if (expandTvQcBtn) {
            expandTvQcBtn.addEventListener('click', function () {
                state.tvQuickConnectExpanded = true;
                if (typeof stopTvPairSignInPolling === 'function') {
                    stopTvPairSignInPolling();
                }
                renderGoogleAuthGate();
            });
        }

        var collapseTvQcBtn = root.querySelector('#streamflix-collapse-tv-qc');
        if (collapseTvQcBtn) {
            collapseTvQcBtn.addEventListener('click', function () {
                state.tvQuickConnectExpanded = false;
                if (typeof stopTvQuickConnectPolling === 'function') {
                    stopTvQuickConnectPolling();
                }
                renderGoogleAuthGate();
            });
        }

        var refreshTvQcBtn = root.querySelector('#streamflix-refresh-tv-qc');
        if (refreshTvQcBtn) {
            refreshTvQcBtn.addEventListener('click', function () {
                if (typeof startOrRefreshTvQuickConnect === 'function') {
                    startOrRefreshTvQuickConnect(true);
                }
            });
        }

        if (showQrSidePanel && typeof startOrRefreshTvPairQr === 'function') {
            startOrRefreshTvPairQr(false);
        } else if (!showQrSidePanel && typeof stopTvPairSignInPolling === 'function') {
            stopTvPairSignInPolling();
        }

        if (showTvQuickConnect && typeof startOrRefreshTvQuickConnect === 'function') {
            startOrRefreshTvQuickConnect(false);
        } else if (typeof stopTvQuickConnectPolling === 'function') {
            stopTvQuickConnectPolling();
        }

        var guestForm = root.querySelector('#streamflix-guest-redeem-form');
        if (guestForm) {
            var guestInput = guestForm.querySelector('#streamflix-guest-code-input');
            var guestErr = guestForm.querySelector('#streamflix-guest-form-error');
            var guestSubmit = guestForm.querySelector('#streamflix-guest-submit-btn');
            var guestBusy = false;
            guestForm.addEventListener('submit', function (ev) {
                ev.preventDefault();
                if (guestBusy) {
                    return;
                }
                var val = (guestInput && guestInput.value ? guestInput.value : '').trim();
                if (!val) {
                    if (guestErr) { guestErr.textContent = 'Please enter a Guest Pass code or invite link.'; }
                    return;
                }
                guestBusy = true;
                if (guestErr) { guestErr.textContent = ''; }
                if (guestSubmit) {
                    guestSubmit.disabled = true;
                    guestSubmit.classList.add('streamflix-btn-loading');
                }
                redeemGuestPassCode(val).catch(function (err) {
                    guestBusy = false;
                    if (guestSubmit) {
                        guestSubmit.disabled = false;
                        guestSubmit.classList.remove('streamflix-btn-loading');
                    }
                    if (guestErr) {
                        guestErr.textContent = (err && err.message) || 'Invalid or expired Guest Pass.';
                    }
                    if (guestInput) {
                        try { guestInput.focus(); guestInput.select(); } catch (eSel) {}
                    }
                });
            });
        }

        bindPasswordLoginForm(root);

        if (!busy) {
            setTimeout(function () {
                var primarySsoBtn = loginBtn || oidcBtn || passkeyBtn;
                var focusTarget;
                if (viewKey === 'auth-guest') {
                    focusTarget = root.querySelector('#streamflix-guest-code-input');
                } else if (viewKey === 'auth-tv-qc') {
                    focusTarget = root.querySelector('#streamflix-refresh-tv-qc') || root.querySelector('#streamflix-collapse-tv-qc');
                } else if (viewKey === 'auth-tv' || viewKey === 'auth-tv-std') {
                    // Never auto-focus the username input on TVs: it pops the full-screen OS keyboard over the QR code.
                    focusTarget = root.querySelector('#streamflix-refresh-tv-qr') || root.querySelector('#streamflix-expand-tv-qc') || primarySsoBtn;
                } else if (viewKey === 'auth' || viewKey === 'auth-hybrid' || viewKey === 'auth-passkey') {
                    focusTarget = primarySsoBtn || root.querySelector('#streamflix-login-username');
                } else {
                    focusTarget = root.querySelector('#streamflix-login-username') || primarySsoBtn;
                }
                if (focusTarget) {
                    try { focusTarget.focus(); } catch (e) {}
                }
            }, 60);
        }
    }
