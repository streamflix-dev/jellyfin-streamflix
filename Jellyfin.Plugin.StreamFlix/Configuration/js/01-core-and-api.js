
            (function () {
                var page = document.querySelector('#StreamFlixConfigPage');
                var form = page.querySelector('#StreamFlixConfigForm');
                var grid = page.querySelector('#StreamFlixProfilesGrid');
                var profiles = [];
                var guestPasses = [];
                var eligibleGuestProfiles = [];
                var activeDevices = [];
                var adminPasskeys = [];
                var adminPasskeysOriginSupported = false;
                var adminPasskeysRpId = '';
                var activeDeviceFilter = 'all';
                var devicesAutoRefreshOn = false;
                var devicesAutoRefreshTimer = null;
                var serverActivityEntries = [];
                var activeConfigTab = 'profiles';
                var lastQrSharePayload = null;
                var lastPublic = null;
                var availableLibraries = [];
                var selectedHeroLibIds = [];
                var selectedNavHiddenBuiltIns = [];
                var selectedNavLibIds = [];
                var currentNavOrder = [];
                var navOrderCustomized = false;
                var selectedGuestPassManagerIds = [];
                var guestPassManagersLoaded = false;
                var navLibsTouched = false;
                var heroLibrariesLoaded = false;
                var hasMusicLibraries = false;
                var hasPhotosLibraries = false;
                var reorderBusy = false;
                var emptyPasswordProfiles = [];
                var randomizePasswordsBusy = false;
                var serverQuickConnectEnabled = false;
                var bundleLoadPromise = null;
                var activeConfirmResolver = null;
                var confirmOpenedAt = 0;
                var qrModalOpen = false;
                var docKeydownBound = false;
                var secretState = {
                    googleSaved: false,
                    googleClear: false,
                    oidcSaved: false,
                    oidcClear: false,
                    seerrSaved: false,
                    seerrClear: false,
                    webhookSaved: false,
                    webhookClear: false,
                    webhookSavedProvider: '',
                    webhookSavedOrigin: ''
                };

                function $(sel) {
                    return page.querySelector(sel) || document.querySelector(sel);
                }

                function esc(value) {
                    return String(value == null ? '' : value)
                        .replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;')
                        .replace(/>/g, '&gt;')
                        .replace(/"/g, '&quot;')
                        .replace(/'/g, '&#39;');
                }

                function cssAttrEscape(value) {
                    var s = String(value == null ? '' : value);
                    if (window.CSS && typeof window.CSS.escape === 'function') {
                        return window.CSS.escape(s);
                    }
                    return s.replace(/["\\]/g, '\\$&');
                }

                function safeHexColor(value) {
                    var s = String(value == null ? '' : value).trim();
                    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s) ? s : '#E50914';
                }

                // Emoji avatar, overlaid with the uploaded photo when the profile carries a scoped capability token
                // (native <img> loads cannot send auth headers). Broken images are removed so the emoji shows through.
                function profileAvatarHtml(p) {
                    var emoji = esc(p.avatarEmoji || '🎬');
                    var tag = String(p.avatarImageTag || '');
                    var token = String(p.avatarToken || '');
                    if (!p.useCustomAvatarImage || !tag || !/^[0-9a-f]{32}$/i.test(token) || !window.ApiClient || typeof window.ApiClient.getUrl !== 'function') {
                        return emoji;
                    }
                    var url = window.ApiClient.getUrl('StreamFlix/Profiles/' + encodeURIComponent(p.id) + '/Avatar?v=' + encodeURIComponent(tag) + '&t=' + encodeURIComponent(token));
                    return emoji + '<img class="bfx-avatar-img" src="' + esc(url) + '" alt="">';
                }

                function bindAvatarImgFallback(root) {
                    Array.prototype.forEach.call(root.querySelectorAll('img.bfx-avatar-img'), function (img) {
                        img.addEventListener('error', function () { img.remove(); });
                    });
                }

                function canUsePhoneShare() {
                    try {
                        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
                            return false;
                        }
                        var docEl = document.documentElement;
                        if (docEl && (docEl.classList.contains('layout-tv') || docEl.classList.contains('layout-desktop'))) {
                            return false;
                        }
                        var ua = navigator.userAgent || '';
                        if (/\b(SmartTV|SMART-TV|Web0S|WebOS|Tizen|BRAVIA|AFT[A-Z0-9]*|FireTV|Android\s*TV|GoogleTV|AppleTV|CrKey|Roku|Viera|NetCast|Xbox|PlayStation|SHIELD)\b/i.test(ua)) {
                            return false;
                        }
                        if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
                            return navigator.userAgentData.mobile === true;
                        }
                        if (/iPad|Tablet|PlayBook|Silk|Macintosh|Windows NT|CrOS/i.test(ua)) {
                            return false;
                        }
                        return /iPhone|iPod|Android.*Mobile|Windows Phone|Mobile.*Firefox|IEMobile/i.test(ua);
                    } catch (e) {
                        return false;
                    }
                }

                function resolveClientShareUrl(code, fallbackUrl) {
                    var cleanCode = String(code || '').trim();
                    if (cleanCode && window.location && window.location.origin) {
                        try {
                            if (window.ApiClient && typeof window.ApiClient.getUrl === 'function') {
                                return new URL(window.ApiClient.getUrl('StreamFlix/Guest/' + encodeURIComponent(cleanCode)), window.location.origin).href;
                            }
                        } catch (eUrl) {}
                        var basePath = String((window.location && window.location.pathname) || '').replace(/\/web\/?(index\.html)?$/i, '');
                        return window.location.origin + basePath.replace(/\/$/, '') + '/StreamFlix/Guest/' + encodeURIComponent(cleanCode);
                    }
                    return String(fallbackUrl || '').trim();
                }

                function copyPlainText(text) {
                    var val = String(text || '');
                    if (!val) {
                        return Promise.resolve(false);
                    }
                    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                        return navigator.clipboard.writeText(val).then(function () { return true; }, function () { return false; });
                    }
                    return Promise.resolve(false);
                }

                function triggerNativePhoneShare(opts) {
                    opts = opts || {};
                    var url = resolveClientShareUrl(opts.code, opts.shareUrl);
                    if (!url) {
                        toast('Invite link is not ready yet.');
                        return;
                    }
                    var brand = ($('#CustomBrandName').value || '').trim() || 'StreamFlix';
                    var title = (opts.label || 'Guest Pass') + ' — ' + brand;
                    var text = 'Join ' + brand + ' on the "' + (opts.profileName || 'Guest') + '" profile'
                        + (opts.code ? ' (TV Pass Code: ' + opts.code + ')' : '') + ':';

                    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
                        copyPlainText(url).then(function (ok) {
                            toast(ok ? 'Invite link copied to clipboard.' : url);
                        });
                        return;
                    }

                    var payload = { title: title, text: text, url: url };
                    if (typeof navigator.canShare === 'function') {
                        try {
                            if (!navigator.canShare(payload)) {
                                if (navigator.canShare({ title: title, url: url })) {
                                    payload = { title: title, url: url };
                                } else if (navigator.canShare({ url: url })) {
                                    payload = { url: url };
                                } else {
                                    payload = { title: title, text: text + ' ' + url };
                                }
                            }
                        } catch (eCan) {}
                    }

                    try {
                        navigator.share(payload).catch(function (err) {
                            if (err && err.name === 'AbortError') {
                                return;
                            }
                            copyPlainText(url).then(function (ok) {
                                toast(ok ? 'Invite link copied to clipboard.' : 'Could not open share sheet.');
                            });
                        });
                    } catch (eShare) {
                        copyPlainText(url).then(function (ok) {
                            toast(ok ? 'Invite link copied to clipboard.' : 'Could not open share sheet.');
                        });
                    }
                }

                function toast(message) {
                    if (window.require) {
                        try {
                            window.require(['toast'], function (t) { t(message); });
                            return;
                        } catch (e) {}
                    }
                    if (window.Dashboard && Dashboard.alert) {
                        Dashboard.alert(message);
                    }
                }

                function setPill(id, level, text) {
                    var el = $('#' + id);
                    if (!el) {
                        return;
                    }
                    el.className = 'bfx-pill' + (level ? ' ' + level : '');
                    el.textContent = text;
                }

                function setConfigTab(tabName) {
                    var aliasMap = { guests: 'features', seerr: 'features', appearance: 'home', backup: 'system', errorcodes: 'errors' };
                    var mapped = aliasMap[tabName] || tabName;
                    var valid = ['profiles', 'home', 'signin', 'features', 'devices', 'system', 'errors', 'all'];
                    var next = valid.indexOf(mapped) !== -1 ? mapped : 'profiles';
                    activeConfigTab = next;

                    Array.prototype.forEach.call(page.querySelectorAll('[data-cfg-tab]'), function (btn) {
                        var isMatch = btn.getAttribute('data-cfg-tab') === next;
                        btn.classList.toggle('is-active', isMatch);
                        btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
                    });

                    Array.prototype.forEach.call(page.querySelectorAll('[data-cfg-section]'), function (sec) {
                        var secKey = sec.getAttribute('data-cfg-section');
                        sec.classList.toggle('bfx-tab-hidden', next !== 'all' && secKey !== next);
                    });

                    var saveBar = $('#StreamFlixSaveBar');
                    if (saveBar) {
                        saveBar.classList.toggle('bfx-tab-hidden', next === 'devices' || next === 'system' || next === 'errors');
                    }

                    if (next === 'devices' || next === 'all') {
                        loadActiveDevices();
                        loadServerActivity();
                    } else {
                        stopDevicesAutoRefresh();
                    }
                    if (next === 'signin' || next === 'all') {
                        if (typeof loadAdminPasskeys === 'function') {
                            loadAdminPasskeys();
                        }
                    }
                    if (tabName === 'guests') {
                        var gpBox = $('#StreamFlixGuestPassesSection');
                        if (gpBox && typeof gpBox.scrollIntoView === 'function') {
                            try { gpBox.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
                        }
                    } else if (tabName === 'seerr') {
                        var srBox = $('#StreamFlixSeerrSection');
                        if (srBox && typeof srBox.scrollIntoView === 'function') {
                            try { srBox.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
                        }
                    }
                }

                function applyTabFromLocationHash() {
                    var h = String(window.location.hash || '');
                    var m = /[?&]tab=([a-z0-9_-]+)/i.exec(h);
                    if (m && m[1]) {
                        setConfigTab(m[1].toLowerCase());
                    } else {
                        setConfigTab(activeConfigTab || 'profiles');
                    }
                }

                $('#StreamFlixConfigTabs').addEventListener('click', function (e) {
                    var tabBtn = e.target.closest('button[data-cfg-tab]');
                    if (tabBtn) {
                        setConfigTab(tabBtn.getAttribute('data-cfg-tab'));
                    }
                });

                Array.prototype.forEach.call(page.querySelectorAll('[data-jump-tab]'), function (el) {
                    el.addEventListener('click', function () {
                        var targetTab = el.getAttribute('data-jump-tab');
                        setConfigTab(targetTab);
                        var scrollTarget = el.id === 'StreamFlixQuickBackupBtn' ? ($('#StreamFlixBackupSubbox') || $('#StreamFlixConfigTabs')) : $('#StreamFlixConfigTabs');
                        if (scrollTarget && typeof scrollTarget.scrollIntoView === 'function') {
                            try { scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
                        }
                    });
                });

                function openPortalModal(selOrEl) {
                    var m = typeof selOrEl === 'string' ? $(selOrEl) : selOrEl;
                    if (!m) { return null; }
                    m.classList.add('bfx-portal-backdrop');
                    // Portals live under <body>: carry the Admin Console's live accent preview along
                    m.classList.toggle('bfx-accent-light', page.classList.contains('bfx-accent-light'));
                    ['--bfx-accent', '--bfx-accent-rgb', '--bfx-accent-ink'].forEach(function (k) {
                        m.style.setProperty(k, page.style.getPropertyValue(k));
                    });
                    if (m.parentNode !== document.body) {
                        document.body.appendChild(m);
                    }
                    m.classList.remove('hide');
                    return m;
                }

                function closePortalModal(selOrEl) {
                    var m = typeof selOrEl === 'string' ? $(selOrEl) : selOrEl;
                    if (m) {
                        m.classList.add('hide');
                        if (m.parentNode !== page) {
                            page.appendChild(m);
                        }
                    }
                }

                function closeConfirmModal(accepted) {
                    closePortalModal('#StreamFlixConfirmModal');
                    var resolver = activeConfirmResolver;
                    activeConfirmResolver = null;
                    if (resolver) {
                        resolver(Boolean(accepted));
                    }
                }

                function closeQrModal() {
                    qrModalOpen = false;
                    closePortalModal('#StreamFlixQrModal');
                }

                function renderSafeQrSvg(targetEl, rawSvg) {
                    targetEl.textContent = '';
                    if (!rawSvg || typeof DOMParser === 'undefined') {
                        return;
                    }
                    try {
                        var doc = new DOMParser().parseFromString(String(rawSvg), 'image/svg+xml');
                        var parsedSvg = doc && doc.documentElement;
                        if (!parsedSvg || String(parsedSvg.nodeName).toLowerCase() !== 'svg') {
                            return;
                        }
                        var ns = 'http://www.w3.org/2000/svg';
                        var cleanSvg = document.createElementNS(ns, 'svg');
                        cleanSvg.setAttribute('viewBox', parsedSvg.getAttribute('viewBox') || '0 0 35 35');
                        cleanSvg.setAttribute('shape-rendering', 'crispEdges');
                        cleanSvg.setAttribute('role', 'img');
                        cleanSvg.setAttribute('aria-label', 'Guest Pass QR Code');

                        Array.prototype.forEach.call(parsedSvg.children || [], function (child) {
                            var tag = String(child.nodeName || '').toLowerCase();
                            if (tag === 'rect') {
                                var rect = document.createElementNS(ns, 'rect');
                                rect.setAttribute('width', child.getAttribute('width') || '100%');
                                rect.setAttribute('height', child.getAttribute('height') || '100%');
                                rect.setAttribute('fill', '#ffffff');
                                cleanSvg.appendChild(rect);
                            } else if (tag === 'path') {
                                var d = child.getAttribute('d') || '';
                                if (/^[MmHhVvZz0-9,.\s-]+$/.test(d)) {
                                    var path = document.createElementNS(ns, 'path');
                                    path.setAttribute('fill', '#000000');
                                    path.setAttribute('d', d);
                                    cleanSvg.appendChild(path);
                                }
                            }
                        });
                        targetEl.appendChild(cleanSvg);
                    } catch (e) {}
                }

                function openQrModal(info) {
                    if (!info) {
                        return;
                    }
                    var pass = info.pass || {};
                    var resolvedUrl = resolveClientShareUrl(info.code || pass.code, info.shareUrl || pass.shareUrl);
                    lastQrSharePayload = {
                        pass: pass,
                        code: info.code || pass.code || '',
                        shareUrl: resolvedUrl,
                        qrSvg: info.qrSvg || ''
                    };
                    $('#StreamFlixQrModalTitle').textContent = (pass.label || 'Guest Pass') + ' — Ready to Share';
                    var expText = pass.expiresAtUtc ? new Date(pass.expiresAtUtc).toLocaleString() : '';
                    $('#StreamFlixQrModalSub').textContent = 'Locked to profile "' + (pass.profileName || 'Guest') + '"' + (expText ? ' · Expires ' + expText : '');
                    $('#StreamFlixQrShareUrl').textContent = resolvedUrl;
                    $('#StreamFlixQrPassCode').textContent = lastQrSharePayload.code;
                    var phoneShareBtn = $('#StreamFlixQrPhoneShareBtn');
                    if (phoneShareBtn) {
                        phoneShareBtn.classList.toggle('hide', !(canUsePhoneShare() && resolvedUrl));
                    }
                    renderSafeQrSvg($('#StreamFlixQrSvgHost'), info.qrSvg || '');
                    qrModalOpen = true;
                    openPortalModal('#StreamFlixQrModal');
                }

                function confirmAction(text, title, confirmLabel, inputPlaceholder) {
                    if (activeConfirmResolver) {
                        var stale = activeConfirmResolver;
                        activeConfirmResolver = null;
                        stale(false);
                    }
                    var modal = $('#StreamFlixConfirmModal');
                    var wantsInput = typeof inputPlaceholder === 'string';
                    if (!modal) {
                        return Promise.resolve(window.confirm(text));
                    }
                    var input = $('#StreamFlixConfirmInput');
                    if (input) {
                        input.value = '';
                        input.placeholder = inputPlaceholder || '';
                        input.classList.toggle('hide', !wantsInput);
                    }
                    $('#StreamFlixConfirmTitle').textContent = title || 'Are you sure?';
                    $('#StreamFlixConfirmBody').textContent = text || '';
                    $('#StreamFlixConfirmAcceptBtn').textContent = confirmLabel || 'Confirm';
                    confirmOpenedAt = Date.now();
                    openPortalModal(modal);
                    setTimeout(function () {
                        var focusEl = wantsInput && input ? input : $('#StreamFlixConfirmCancelBtn');
                        if (focusEl) {
                            try { focusEl.focus({ preventScroll: true }); } catch (e) { focusEl.focus(); }
                        }
                    }, 30);
                    return new Promise(function (resolve) {
                        activeConfirmResolver = resolve;
                    });
                }

                // In-page text prompt (window.prompt is unavailable in embedded QtWebEngine / WebView hosts).
                function promptText(text, title, confirmLabel, placeholder) {
                    var input = $('#StreamFlixConfirmInput');
                    if (!input) {
                        return Promise.resolve(String(window.prompt(text, '') || '').trim());
                    }
                    return confirmAction(text, title, confirmLabel, placeholder || '').then(function (ok) {
                        return ok ? input.value.trim() : '';
                    });
                }

                function onDocumentKeydown(e) {
                    if (e.key === 'Escape') {
                        if (activeConfirmResolver) {
                            e.preventDefault();
                            closeConfirmModal(false);
                        } else if (qrModalOpen) {
                            e.preventDefault();
                            closeQrModal();
                        } else if (wizardModalOpen) {
                            e.preventDefault();
                            closeSetupWizard(false);
                        }
                    }
                }

                $('#StreamFlixConfirmCancelBtn').addEventListener('click', function () {
                    closeConfirmModal(false);
                });
                $('#StreamFlixConfirmAcceptBtn').addEventListener('click', function () {
                    if (Date.now() - confirmOpenedAt < 220) {
                        return;
                    }
                    closeConfirmModal(true);
                });
                if ($('#StreamFlixConfirmInput')) {
                    $('#StreamFlixConfirmInput').addEventListener('keydown', function (e) {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            closeConfirmModal(true);
                        }
                    });
                }
                $('#StreamFlixConfirmModal').addEventListener('click', function (e) {
                    if (e.target === $('#StreamFlixConfirmModal') && Date.now() - confirmOpenedAt >= 220) {
                        closeConfirmModal(false);
                    }
                });
                $('#StreamFlixQrCloseBtn').addEventListener('click', closeQrModal);
                $('#StreamFlixQrModal').addEventListener('click', function (e) {
                    if (e.target === $('#StreamFlixQrModal')) {
                        closeQrModal();
                    }
                });

                function streamflixApi(method, path, body) {
                    if (typeof window.ApiClient !== 'undefined' && window.ApiClient && typeof window.ApiClient.ajax === 'function') {
                        var options = {
                            type: method,
                            url: ApiClient.getUrl('StreamFlix/' + path),
                            dataType: 'json'
                        };
                        if (body !== undefined) {
                            options.data = JSON.stringify(body);
                            options.contentType = 'application/json';
                        }
                        return ApiClient.ajax(options).catch(function (err) {
                            if (err && typeof err.json === 'function') {
                                return err.json().catch(function () { return {}; }).then(function (data) {
                                    var baseMsg = (data && data.message) || ('Request failed (' + err.status + ')');
                                    var errCode = (data && data.errorCode) || '';
                                    var e = new Error(errCode && baseMsg.indexOf(errCode) === -1 ? (baseMsg + ' (' + errCode + ')') : baseMsg);
                                    e.status = err.status;
                                    e.errorCode = errCode;
                                    throw e;
                                });
                            }
                            throw err instanceof Error ? err : new Error('Request failed');
                        });
                    }
                    var fOpts = {
                        method: method,
                        headers: { 'Accept': 'application/json' }
                    };
                    if (body !== undefined) {
                        fOpts.headers['Content-Type'] = 'application/json';
                        fOpts.body = JSON.stringify(body);
                    }
                    var subBase = '';
                    try {
                        var pName = String((window.location && window.location.pathname) || '');
                        var wIdx = pName.toLowerCase().indexOf('/web/');
                        if (wIdx === -1 && /\/web$/i.test(pName)) {
                            wIdx = pName.length - 4;
                        }
                        if (wIdx > 0) {
                            subBase = pName.slice(0, wIdx).replace(/\/+$/, '');
                        }
                    } catch (eSub) {}
                    return window.fetch(subBase + '/StreamFlix/' + path, fOpts).then(function (res) {
                        if (!res.ok) {
                            return res.json().catch(function () { return {}; }).then(function (d) {
                                var baseMsg2 = (d && d.message) || ('HTTP ' + res.status);
                                var errCode2 = (d && d.errorCode) || '';
                                var e2 = new Error(errCode2 && baseMsg2.indexOf(errCode2) === -1 ? (baseMsg2 + ' (' + errCode2 + ')') : baseMsg2);
                                e2.status = res.status;
                                e2.errorCode = errCode2;
                                throw e2;
                            });
                        }
                        return res.json();
                    });
                }

                function getAssetQueryParam() {
                    var v = (lastPublic && (lastPublic.assetVersion || lastPublic.version)) || String(Date.now());
                    return 'v=' + encodeURIComponent(v);
                }

                function appendQuery(url, param) {
                    return url + (url.indexOf('?') === -1 ? '?' : '&') + param;
                }

                function ensureClientBundle() {
                    if (typeof window.__STREAMFLIX_OPEN_PROFILE_PICKER__ === 'function') {
                        return Promise.resolve();
                    }
                    if (bundleLoadPromise) {
                        return bundleLoadPromise;
                    }
                    var verParam = getAssetQueryParam();
                    if (!document.querySelector('link[href*="StreamFlix/ClientStyles"]')) {
                        var link = document.createElement('link');
                        link.rel = 'stylesheet';
                        link.href = appendQuery(ApiClient.getUrl('StreamFlix/ClientStyles'), verParam);
                        document.head.appendChild(link);
                    }
                    bundleLoadPromise = new Promise(function (resolve) {
                        var sc = document.createElement('script');
                        sc.src = appendQuery(ApiClient.getUrl('StreamFlix/ClientScript'), verParam);
                        sc.defer = true;
                        sc.onload = function () {
                            bundleLoadPromise = null;
                            resolve();
                        };
                        sc.onerror = function () {
                            bundleLoadPromise = null;
                            resolve();
                        };
                        document.head.appendChild(sc);
                    });
                    return bundleLoadPromise;
                }

                function openPicker(manage) {
                    ensureClientBundle().then(function () {
                        if (typeof window.__STREAMFLIX_OPEN_PROFILE_PICKER__ === 'function') {
                            window.__STREAMFLIX_OPEN_PROFILE_PICKER__(Boolean(manage));
                        } else {
                            toast('The StreamFlix interface is not loaded. Reload the page and try again.');
                        }
                    });
                }

                function switchTo(profileId) {
                    ensureClientBundle().then(function () {
                        if (typeof window.__STREAMFLIX_SWITCH_PROFILE__ === 'function') {
                            window.__STREAMFLIX_SWITCH_PROFILE__(profileId);
                        } else {
                            openPicker(false);
                        }
                    });
                }

                function setStatus(dotId, textId, level, text) {
                    var dot = $('#' + dotId);
                    if (dot) {
                        dot.className = 'bfx-dot' + (level ? ' ' + level : '');
                    }
                    var txt = $('#' + textId);
                    if (txt) {
                        txt.textContent = text;
                    }
                }

                function syncSecretUi() {
                    $('#GoogleClientSecretSavedHint').classList.toggle('hide', !(secretState.googleSaved && !secretState.googleClear));
                    $('#ClearGoogleClientSecretBtn').classList.toggle('hide', !(secretState.googleSaved && !secretState.googleClear));

                    $('#OidcClientSecretSavedHint').classList.toggle('hide', !(secretState.oidcSaved && !secretState.oidcClear));
                    $('#ClearOidcClientSecretBtn').classList.toggle('hide', !(secretState.oidcSaved && !secretState.oidcClear));

                    $('#SeerrApiKeySavedHint').classList.toggle('hide', !(secretState.seerrSaved && !secretState.seerrClear));
                    $('#ClearSeerrApiKeyBtn').classList.toggle('hide', !(secretState.seerrSaved && !secretState.seerrClear));
                }

                function webhookSecretOrigin(prov, url) {
                    if (prov === 'pushover') {
                        return 'pushover';
                    }
                    var m = /^(https?:\/\/[^\/?#]+)/i.exec(String(url || '').trim());
                    return m ? m[1].toLowerCase() : '';
                }

                function currentWebhookProvider() {
                    return $('#WebhookProvider') ? String($('#WebhookProvider').value || 'discord').toLowerCase() : 'discord';
                }

                // Mirrors the server: a stored webhook token only survives when provider and target origin are unchanged.
                function isWebhookSecretBound() {
                    var prov = currentWebhookProvider();
                    return Boolean(secretState.webhookSaved && !secretState.webhookClear
                        && prov === secretState.webhookSavedProvider
                        && webhookSecretOrigin(prov, $('#WebhookUrl') ? $('#WebhookUrl').value : '') === secretState.webhookSavedOrigin);
                }

                $('#ClearGoogleClientSecretBtn').addEventListener('click', function () {
                    secretState.googleClear = true;
                    $('#GoogleClientSecret').value = '';
                    syncSecretUi();
                });
                $('#ClearOidcClientSecretBtn').addEventListener('click', function () {
                    secretState.oidcClear = true;
                    $('#OidcClientSecret').value = '';
                    syncSecretUi();
                });
                $('#ClearSeerrApiKeyBtn').addEventListener('click', function () {
                    secretState.seerrClear = true;
                    $('#SeerrApiKey').value = '';
                    syncSecretUi();
                    onAuthOrStatusChange();
                });
                if ($('#ClearWebhookSecretBtn')) {
                    $('#ClearWebhookSecretBtn').addEventListener('click', function () {
                        secretState.webhookClear = true;
                        $('#WebhookSecretToken').value = '';
                        syncSecretUi();
                        onAuthOrStatusChange();
                    });
                }

                function syncWebhookProviderUi() {
                    var provEl = $('#WebhookProvider');
                    if (!provEl) {
                        return;
                    }
                    var prov = String(provEl.value || 'discord').toLowerCase();
                    var urlRow = $('#WebhookUrlRow');
                    var urlLbl = $('#WebhookUrlLabel');
                    var urlInput = $('#WebhookUrl');
                    var urlHint = $('#WebhookUrlHint');
                    var secRow = $('#WebhookSecretRow');
                    var secLbl = $('#WebhookSecretLabel');
                    var secInput = $('#WebhookSecretToken');
                    var subLbl = $('#WebhookSecondaryLabel');
                    var subInput = $('#WebhookSecondaryKey');
                    var subHint = $('#WebhookSecondaryHint');
                    var tlsRow = $('#WebhookSelfSignedRow');

                    if (prov === 'pushover') {
                        if (urlRow) { urlRow.classList.add('hide'); }
                        if (secRow) { secRow.classList.remove('hide'); }
                        if (secLbl) { secLbl.textContent = 'Pushover Application API Token'; }
                        if (secInput) { secInput.placeholder = 'Paste Pushover app token'; }
                        if (subLbl) { subLbl.textContent = 'Pushover User / Group Key'; }
                        if (subInput) { subInput.placeholder = 'Paste Pushover user key'; }
                        if (subHint) { subHint.textContent = 'Delivered directly over HTTPS to api.pushover.net.'; }
                        if (tlsRow) { tlsRow.classList.add('hide'); }
                    } else if (prov === 'gotify') {
                        if (urlRow) { urlRow.classList.remove('hide'); }
                        if (urlLbl) { urlLbl.textContent = 'Gotify Server URL'; }
                        if (urlInput) { urlInput.placeholder = 'http://gotify.lan:8080'; }
                        if (urlHint) { urlHint.innerHTML = 'Base Gotify server URL (StreamFlix posts to <code>/message</code> using <code>X-Gotify-Key</code>).'; }
                        if (secRow) { secRow.classList.remove('hide'); }
                        if (secLbl) { secLbl.textContent = 'Gotify Application Token'; }
                        if (secInput) { secInput.placeholder = 'Paste Gotify app token'; }
                        if (subLbl) { subLbl.textContent = 'Optional Note (unused for Gotify)'; }
                        if (subInput) { subInput.placeholder = 'Leave blank'; }
                        if (subHint) { subHint.textContent = 'Not required for Gotify.'; }
                        if (tlsRow) { tlsRow.classList.remove('hide'); }
                    } else if (prov === 'ntfy') {
                        if (urlRow) { urlRow.classList.remove('hide'); }
                        if (urlLbl) { urlLbl.textContent = 'Ntfy Server or Topic URL'; }
                        if (urlInput) { urlInput.placeholder = 'https://ntfy.sh/my-streamflix-alerts'; }
                        if (urlHint) { urlHint.innerHTML = 'Full topic URL (e.g. <code>https://ntfy.sh/my-topic</code>) or base server URL with Topic Name below.'; }
                        if (secRow) { secRow.classList.remove('hide'); }
                        if (secLbl) { secLbl.textContent = 'Ntfy Bearer Access Token (optional)'; }
                        if (secInput) { secInput.placeholder = 'Optional tk_... token for protected topics'; }
                        if (subLbl) { subLbl.textContent = 'Ntfy Topic Name (optional)'; }
                        if (subInput) { subInput.placeholder = 'Appended if URL has no topic path'; }
                        if (subHint) { subHint.textContent = 'Leave blank when the topic is already part of the URL.'; }
                        if (tlsRow) { tlsRow.classList.remove('hide'); }
                    } else {
                        if (urlRow) { urlRow.classList.remove('hide'); }
                        if (urlLbl) { urlLbl.textContent = 'Discord Webhook URL'; }
                        if (urlInput) { urlInput.placeholder = 'https://discord.com/api/webhooks/...'; }
                        if (urlHint) { urlHint.innerHTML = 'Official <code>https://discord.com/api/webhooks/...</code> URL. A saved webhook token is shown as <code>***</code>; paste a new URL to replace it.'; }
                        if (secRow) { secRow.classList.add('hide'); }
                        if (subLbl) { subLbl.textContent = 'Discord Bot Username (optional)'; }
                        if (subInput) { subInput.placeholder = 'Defaults to your StreamFlix brand name'; }
                        if (subHint) { subHint.textContent = 'Optional custom display name shown on Discord webhook messages.'; }
                        if (tlsRow) { tlsRow.classList.add('hide'); }
                    }
                }

                function syncVisibility() {
                    var uiEnabled = $('#EnableStreamFlixUi').checked;
                    var enableGoogle = $('#EnableGoogleSignIn').checked;
                    var enableOidc = $('#EnableCustomOidc').checked;
                    var oidcAllowlist = $('#OidcRequireAllowlist').checked;
                    var allowStandard = $('#AllowStandardJellyfinLogin').checked;
                    var enablePasskeys = $('#EnablePasskeys') ? $('#EnablePasskeys').checked : false;
                    var allowTvQuickConnect = $('#AllowTvQuickConnect') ? $('#AllowTvQuickConnect').checked : false;
                    var allowAdminFallback = $('#AllowAdminFallbackLogin').checked;
                    var lanBypass = $('#BypassLoginGateOnLan').checked;
                    var enableGuestPasses = $('#EnableGuestPasses').checked;
                    var showHeroAdv = $('#ShowHeroAdvanced').checked;
                    var enableSeerr = $('#EnableSeerr').checked;

                    $('#StreamFlixUiBrandingBox').classList.toggle('hide', !uiEnabled);
                    var homeDetailsWrap = $('#StreamFlixHomeDetailsWrap');
                    if (homeDetailsWrap) {
                        homeDetailsWrap.classList.toggle('hide', !uiEnabled);
                    }

                    $('#GoogleMethodCard').classList.toggle('is-on', enableGoogle);
                    $('#GoogleConfigBody').classList.toggle('hide', !enableGoogle);

                    $('#OidcMethodCard').classList.toggle('is-on', enableOidc);
                    $('#OidcConfigBody').classList.toggle('hide', !enableOidc);
                    $('#OidcAllowlistBody').classList.toggle('hide', !oidcAllowlist);

                    $('#StandardMethodCard').classList.toggle('is-on', allowStandard);
                    $('#StandardConfigBody').classList.toggle('hide', !allowStandard);

                    if ($('#PasskeysMethodCard')) {
                        $('#PasskeysMethodCard').classList.toggle('is-on', enablePasskeys);
                        $('#PasskeysConfigBody').classList.toggle('hide', !enablePasskeys);
                    }

                    if ($('#QuickConnectMethodCard')) {
                        $('#QuickConnectMethodCard').classList.toggle('is-on', allowTvQuickConnect);
                        $('#QuickConnectConfigBody').classList.toggle('hide', !allowTvQuickConnect);
                    }

                    $('#AdminFallbackMethodCard').classList.toggle('is-on', allowAdminFallback);
                    $('#AdminFallbackConfigBody').classList.toggle('hide', !allowAdminFallback);

                    $('#LanBypassMethodCard').classList.toggle('is-on', lanBypass);
                    $('#LanBypassConfigBody').classList.toggle('hide', !lanBypass);

                    $('#GuestPassesConfigBody').classList.toggle('hide', !enableGuestPasses);

                    $('#HeroAdvancedBody').classList.toggle('hide', !showHeroAdv);
                    var heroTrailerOpts = $('#HeroTrailerOptionsBox');
                    if (heroTrailerOpts) {
                        heroTrailerOpts.classList.toggle('hide', !$('#EnableHeroTrailerPreview').checked);
                    }

                    $('#SeerrConfigBody').classList.toggle('hide', !enableSeerr);
                    $('#StreamFlixTestSeerrBtn').classList.toggle('hide', !enableSeerr);
                    $('#SeerrAllowGuestsRow').classList.toggle('hide', !enableGuestPasses);

                    var enableWebhooks = Boolean($('#EnableWebhookNotifications') && $('#EnableWebhookNotifications').checked);
                    if ($('#WebhooksConfigBody')) {
                        $('#WebhooksConfigBody').classList.toggle('hide', !enableWebhooks);
                    }
                    if ($('#StreamFlixTestWebhookBtn')) {
                        $('#StreamFlixTestWebhookBtn').classList.toggle('hide', !enableWebhooks);
                    }
                    syncWebhookProviderUi();

                    var liveTvChip = $('#StreamFlixNavLiveTvChip');
                    if (liveTvChip) {
                        liveTvChip.classList.toggle('hide', !$('#EnableLiveTv').checked);
                    }
                    if (typeof renderNavOrderPreview === 'function') {
                        renderNavOrderPreview();
                    }
                }

                function renderStatus() {
                    syncVisibility();

                    var clientId = $('#GoogleClientId').value.trim();
                    var enableGoogle = $('#EnableGoogleSignIn').checked;
                    var googleReady = enableGoogle && Boolean(clientId);
                    var enableOidc = $('#EnableCustomOidc').checked;
                    var oidcReady = enableOidc && Boolean($('#OidcIssuerUrl').value.trim()) && Boolean($('#OidcClientId').value.trim());
                    var oidcLabel = ($('#OidcProviderName').value.trim() || 'OIDC');
                    var allowStandard = $('#AllowStandardJellyfinLogin').checked;
                    var enablePasskeys = $('#EnablePasskeys') ? $('#EnablePasskeys').checked : false;
                    var passkeyOriginVal = $('#PasskeyPublicOrigin') ? $('#PasskeyPublicOrigin').value.trim() : '';
                    var allowTvQuickConnect = $('#AllowTvQuickConnect') ? $('#AllowTvQuickConnect').checked : false;
                    var allowAdminFallback = $('#AllowAdminFallbackLogin').checked;
                    var adminLanOnly = $('#AdminFallbackLanOnly').checked;
                    var lanBypass = $('#BypassLoginGateOnLan').checked;
                    var enableGuestPasses = $('#EnableGuestPasses').checked;
                    var enableWatchTogether = $('#EnableWatchTogether').checked;
                    var enableLiveTv = $('#EnableLiveTv').checked;
                    var enableHeroTrailer = $('#EnableHeroTrailerPreview').checked;
                    var allowHeroAudio = $('#AllowHeroTrailerAudio') ? $('#AllowHeroTrailerAudio').checked : true;
                    var enableRichBadges = $('#EnableRichDetailBadges').checked;
                    var enableSkipIntro = $('#EnableSkipIntro').checked;
                    var accounts = parseEmails($('#ApprovedGoogleEmails').value);

                    setPill('WatchTogetherStatusPill', enableWatchTogether ? 'ok' : '', enableWatchTogether ? 'Enabled' : 'Off');
                    setPill('LiveTvStatusPill', enableLiveTv ? 'ok' : '', enableLiveTv ? 'Enabled' : 'Off');
                    setPill('HeroTrailerStatusPill', enableHeroTrailer ? 'ok' : '', enableHeroTrailer ? (allowHeroAudio ? 'Trailers + Audio' : 'Trailers (Silent)') : 'Trailers Off');
                    setPill('DetailBadgesStatusPill', (enableRichBadges || enableSkipIntro) ? 'ok' : '', (enableRichBadges && enableSkipIntro) ? 'All Active' : (enableRichBadges ? 'Badges Only' : (enableSkipIntro ? 'Skip Pill Only' : 'Minimal')));

                    var enableSeerr = $('#EnableSeerr').checked;
                    var seerrHasUrl = Boolean($('#SeerrUrl').value.trim());
                    var seerrHasKey = Boolean($('#SeerrApiKey').value.trim()) || (secretState.seerrSaved && !secretState.seerrClear);

                    if (!enableGoogle) {
                        setPill('GoogleCardPill', '', 'Off');
                    } else if (clientId) {
                        setPill('GoogleCardPill', 'ok', 'Active');
                    } else {
                        setPill('GoogleCardPill', 'warn', 'Needs Client ID');
                    }

                    if (!enableOidc) {
                        setPill('OidcCardPill', '', 'Off');
                    } else if (oidcReady) {
                        setPill('OidcCardPill', 'ok', 'Active');
                    } else {
                        setPill('OidcCardPill', 'warn', 'Needs Issuer & ID');
                    }

                    if (!allowStandard) {
                        setPill('StandardCardPill', '', 'Off');
                    } else if (googleReady || oidcReady) {
                        setPill('StandardCardPill', 'ok', 'Hybrid');
                        $('#StandardModeSummaryTitle').textContent = 'Hybrid Mode active (SSO + Jellyfin Password). ';
                    } else {
                        setPill('StandardCardPill', 'ok', 'Standalone');
                        $('#StandardModeSummaryTitle').textContent = 'Standalone Jellyfin Password Login active. ';
                    }

                    var passkeyOriginValid = false;
                    var passkeyDisplayRpId = adminPasskeysRpId || '';
                    if (passkeyOriginVal) {
                        var originMatch = /^(https|http):\/\/([a-z0-9.-]+)(?::\d{1,5})?$/i.exec(passkeyOriginVal.replace(/\/+$/, ''));
                        if (originMatch && originMatch[1] && originMatch[2]) {
                            var oScheme = originMatch[1].toLowerCase();
                            var oHost = originMatch[2].replace(/\.+$/, '').toLowerCase();
                            var oIsIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(oHost);
                            if (oHost && !oIsIp && (oScheme === 'https' || oHost === 'localhost' || oHost.slice(-10) === '.localhost')) {
                                passkeyOriginValid = true;
                                passkeyDisplayRpId = oHost;
                            }
                        }
                    } else if (window.location) {
                        var locProto = String(window.location.protocol || '').toLowerCase();
                        var locHost = String(window.location.hostname || '').replace(/\.+$/, '').toLowerCase();
                        var locIsIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(locHost) || locHost.indexOf(':') !== -1;
                        if (locHost && !locIsIp
                            && (locProto === 'https:'
                                || (locProto === 'http:' && (locHost === 'localhost' || locHost.slice(-10) === '.localhost')))) {
                            passkeyOriginValid = true;
                            if (!passkeyDisplayRpId) {
                                passkeyDisplayRpId = locHost;
                            }
                        }
                    }
                    var passkeyOriginReady = passkeyOriginValid || (!passkeyOriginVal && adminPasskeysOriginSupported);
                    if ($('#PasskeysCardPill')) {
                        if (!enablePasskeys) {
                            setPill('PasskeysCardPill', '', 'Off');
                        } else if (!passkeyOriginReady) {
                            setPill('PasskeysCardPill', 'warn', 'Needs HTTPS');
                        } else {
                            setPill('PasskeysCardPill', 'ok', adminPasskeys.length > 0 ? (adminPasskeys.length + ' Active') : 'Active');
                        }
                    }
                    if ($('#PasskeysHttpsWarning')) {
                        $('#PasskeysHttpsWarning').classList.toggle('hide', !(enablePasskeys && !passkeyOriginReady));
                    }
                    if ($('#PasskeysReadyCallout')) {
                        $('#PasskeysReadyCallout').classList.toggle('hide', !(enablePasskeys && passkeyOriginReady));
                        if ($('#PasskeysReadyTitle')) {
                            $('#PasskeysReadyTitle').textContent = passkeyDisplayRpId
                                ? ('Passkeys ready on ' + passkeyDisplayRpId + '. ')
                                : 'Passkeys ready. ';
                        }
                    }
                    var passkeysActiveWithCreds = enablePasskeys && adminPasskeys.length > 0;

                    if ($('#QuickConnectCardPill')) {
                        var qcCallout = $('#QuickConnectModeCallout');
                        if (!allowTvQuickConnect) {
                            setPill('QuickConnectCardPill', '', 'Off');
                        } else if (serverQuickConnectEnabled) {
                            setPill('QuickConnectCardPill', 'ok', 'Active');
                            if (qcCallout) { qcCallout.className = 'bfx-callout ok'; }
                            $('#QuickConnectModeSummaryTitle').textContent = 'TV Quick Connect enabled. ';
                            $('#QuickConnectModeSummaryDetail').textContent = 'Smart TVs show an optional Quick Connect button alongside Scan with Phone. Profile PINs, Kids restrictions, and Admin LAN-only rules remain enforced.';
                        } else {
                            setPill('QuickConnectCardPill', 'warn', 'Needs Jellyfin QC');
                            if (qcCallout) { qcCallout.className = 'bfx-callout'; }
                            $('#QuickConnectModeSummaryTitle').textContent = 'Quick Connect is off in Jellyfin. ';
                            $('#QuickConnectModeSummaryDetail').textContent = 'Enable Quick Connect in Jellyfin Dashboard -> General so Smart TVs can display the Quick Connect button.';
                        }
                    }

                    if (!allowAdminFallback) {
                        setPill('AdminFallbackCardPill', '', 'Off');
                    } else {
                        setPill('AdminFallbackCardPill', 'ok', adminLanOnly ? 'LAN Only' : 'Enabled');
                    }

                    setPill('LanBypassCardPill', lanBypass ? 'ok' : '', lanBypass ? 'Active on LAN' : 'Off');

                    var activePassCount = guestPasses.filter(function (g) { return g.status === 'active'; }).length;
                    if (!enableGuestPasses) {
                        setPill('GuestPassesSectionPill', '', 'Off');
                        setStatus('StreamFlixStatusGuestDot', 'StreamFlixStatusGuestPasses', '', 'Disabled');
                    } else {
                        setPill('GuestPassesSectionPill', 'ok', activePassCount > 0 ? (activePassCount + ' Active') : 'Enabled');
                        setStatus('StreamFlixStatusGuestDot', 'StreamFlixStatusGuestPasses', activePassCount > 0 ? 'ok' : '', activePassCount + ' active');
                    }

                    if (!enableSeerr) {
                        setPill('SeerrSectionPill', '', 'Off');
                        setStatus('StreamFlixStatusSeerrDot', 'StreamFlixStatusSeerr', '', 'Disabled');
                    } else if (seerrHasUrl && seerrHasKey) {
                        setPill('SeerrSectionPill', 'ok', 'Active');
                        setStatus('StreamFlixStatusSeerrDot', 'StreamFlixStatusSeerr', 'ok', 'Active in Search');
                    } else {
                        setPill('SeerrSectionPill', 'warn', 'Needs URL & Key');
                        setStatus('StreamFlixStatusSeerrDot', 'StreamFlixStatusSeerr', 'warn', 'Needs URL & API key');
                    }

                    var enableWebhooks = Boolean($('#EnableWebhookNotifications') && $('#EnableWebhookNotifications').checked);
                    var whProv = currentWebhookProvider();
                    var whUrl = $('#WebhookUrl') ? $('#WebhookUrl').value.trim() : '';
                    var whBound = isWebhookSecretBound();
                    var whTok = Boolean($('#WebhookSecretToken') && $('#WebhookSecretToken').value.trim()) || whBound;
                    var whSec = $('#WebhookSecondaryKey') ? $('#WebhookSecondaryKey').value.trim() : '';
                    var whHasHost = /^https?:\/\/[^\/?#]+/i.test(whUrl);
                    // Same rules as StreamFlixWebhookService.ResolveAndValidateTargetUri
                    var whReady = whProv === 'pushover' ? (whTok && Boolean(whSec))
                        : whProv === 'gotify' ? (whHasHost && whTok)
                        : whProv === 'ntfy' ? (/^https?:\/\/[^\/?#]+\/[^\/?#]/i.test(whUrl) || (whHasHost && /[A-Za-z0-9_-]/.test(whSec)))
                        : /^https:\/\/(discordapp\.com|((ptb|canary)\.)?discord\.com)\/api\/webhooks\//i.test(whUrl);
                    if ($('#WebhookSecretSavedHint')) {
                        $('#WebhookSecretSavedHint').classList.toggle('hide', !whBound);
                    }
                    if ($('#ClearWebhookSecretBtn')) {
                        $('#ClearWebhookSecretBtn').classList.toggle('hide', !whBound);
                    }
                    if (!enableWebhooks) {
                        setPill('WebhooksSectionPill', '', 'Off');
                    } else if (whReady) {
                        setPill('WebhooksSectionPill', 'ok', whProv.toUpperCase());
                    } else {
                        setPill('WebhooksSectionPill', 'warn', 'Needs Setup');
                    }

                    if (!enableGoogle && !enableOidc) {
                        setStatus('StreamFlixStatusGoogleDot', 'StreamFlixStatusGoogle', '', 'Disabled');
                    } else if (googleReady && oidcReady) {
                        setStatus('StreamFlixStatusGoogleDot', 'StreamFlixStatusGoogle', 'ok', 'Google + ' + oidcLabel);
                    } else if (googleReady) {
                        setStatus('StreamFlixStatusGoogleDot', 'StreamFlixStatusGoogle', 'ok', 'Google OAuth');
                    } else if (oidcReady) {
                        setStatus('StreamFlixStatusGoogleDot', 'StreamFlixStatusGoogle', 'ok', oidcLabel + ' (OIDC)');
                    } else {
                        setStatus('StreamFlixStatusGoogleDot', 'StreamFlixStatusGoogle', 'warn', 'Needs setup');
                    }

                    if ((googleReady || oidcReady) && allowStandard) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? 'Hybrid + LAN bypass' : 'Hybrid (SSO + JF)');
                    } else if (googleReady && oidcReady) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? 'Google + OIDC + LAN' : 'Google + OIDC');
                    } else if (oidcReady) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? oidcLabel + ' + LAN bypass' : oidcLabel + ' (OIDC)');
                    } else if (allowStandard) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? 'Jellyfin + LAN bypass' : 'Jellyfin password');
                    } else if (googleReady) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? 'Google + LAN bypass' : 'Google sign-in');
                    } else if (passkeysActiveWithCreds) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', lanBypass ? 'Passkeys + LAN bypass' : 'Passkeys');
                    } else if (lanBypass) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', 'LAN bypass + Admin WAN');
                    } else {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'warn', 'Admin setup mode');
                    }

                    $('#StreamFlixStatusProfiles').textContent = String(profiles.length);

                    var onlineDevices = activeDevices.filter(function (d) { return Boolean(d.isLive || d.nowPlaying); }).length;
                    var watchingNow = activeDevices.filter(function (d) { return Boolean(d.nowPlaying); }).length;
                    setStatus(
                        'StreamFlixStatusDevicesDot',
                        'StreamFlixStatusDevices',
                        activeDevices.length > 0 ? 'ok' : '',
                        watchingNow > 0
                            ? (watchingNow + ' watching · ' + activeDevices.length + ' signed in')
                            : (activeDevices.length + ' signed in' + (onlineDevices > 0 ? (' (' + onlineDevices + ' live)') : ''))
                    );
                    var tabDevBadge = $('#StreamFlixTabDevicesBadge');
                    if (tabDevBadge) {
                        tabDevBadge.textContent = String(activeDevices.length);
                    }

                    $('#StreamFlixNoAuthMethodWarning').classList.toggle('hide', !(!googleReady && !oidcReady && !allowStandard && !passkeysActiveWithCreds));
                    $('#StreamFlixNoAccountsWarning').classList.toggle('hide', !(googleReady && accounts.length === 0));

                    var exposedOwner = profiles.some(function (p) {
                        return p.isAdmin && !p.hasPin && !p.googleLocked;
                    });
                    $('#StreamFlixOwnerWarning').classList.toggle('hide', !exposedOwner);
                }

                function parseEmails(text) {
                    var seen = {};
                    return String(text || '')
                        .split(/[\r\n,;\s]+/)
                        .map(function (s) { return s.trim().toLowerCase(); })
                        .filter(function (s) {
                            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) || seen[s]) {
                                return false;
                            }
                            seen[s] = true;
                            return true;
                        });
                }

                function parseOidcUsers(text) {
                    var seen = {};
                    return String(text || '')
                        .split(/[\r\n,;]+/)
                        .map(function (s) { return s.trim(); })
                        .filter(function (s) {
                            var key = s.toLowerCase();
                            if (!s || s.length > 160 || seen[key]) {
                                return false;
                            }
                            seen[key] = true;
                            return true;
                        });
                }
