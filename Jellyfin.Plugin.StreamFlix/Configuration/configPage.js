
            (function () {
                var page = document.querySelector('#StreamFlixConfigPage');
                var form = page.querySelector('#StreamFlixConfigForm');
                var grid = page.querySelector('#StreamFlixProfilesGrid');
                var profiles = [];
                var guestPasses = [];
                var eligibleGuestProfiles = [];
                var activeDevices = [];
                var activeDeviceFilter = 'all';
                var activeConfigTab = 'profiles';
                var lastQrSharePayload = null;
                var lastPublic = null;
                var availableLibraries = [];
                var selectedHeroLibIds = [];
                var selectedNavHiddenBuiltIns = [];
                var selectedNavLibIds = [];
                var selectedGuestPassManagerIds = [];
                var guestPassManagersLoaded = false;
                var navLibsTouched = false;
                var heroLibrariesLoaded = false;
                var reorderBusy = false;
                var emptyPasswordProfiles = [];
                var randomizePasswordsBusy = false;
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
                    seerrClear: false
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

                    if (next === 'devices') {
                        loadActiveDevices();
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

                function closeConfirmModal(accepted) {
                    var modal = $('#StreamFlixConfirmModal');
                    if (modal) {
                        modal.classList.add('hide');
                        if (modal.parentNode !== page) {
                            page.appendChild(modal);
                        }
                    }
                    var resolver = activeConfirmResolver;
                    activeConfirmResolver = null;
                    if (resolver) {
                        resolver(Boolean(accepted));
                    }
                }

                function closeQrModal() {
                    qrModalOpen = false;
                    var modal = $('#StreamFlixQrModal');
                    if (modal) {
                        modal.classList.add('hide');
                        if (modal.parentNode !== page) {
                            page.appendChild(modal);
                        }
                    }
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
                    var qrModal = $('#StreamFlixQrModal');
                    if (qrModal) {
                        qrModal.classList.add('bfx-portal-backdrop');
                        if (qrModal.parentNode !== document.body) {
                            document.body.appendChild(qrModal);
                        }
                        qrModal.classList.remove('hide');
                    }
                }

                function confirmAction(text, title, confirmLabel) {
                    if (activeConfirmResolver) {
                        var stale = activeConfirmResolver;
                        activeConfirmResolver = null;
                        stale(false);
                    }
                    var modal = $('#StreamFlixConfirmModal');
                    if (!modal) {
                        return Promise.resolve(window.confirm(text));
                    }
                    $('#StreamFlixConfirmTitle').textContent = title || 'Are you sure?';
                    $('#StreamFlixConfirmBody').textContent = text || '';
                    $('#StreamFlixConfirmAcceptBtn').textContent = confirmLabel || 'Confirm';
                    confirmOpenedAt = Date.now();
                    modal.classList.add('bfx-portal-backdrop');
                    if (modal.parentNode !== document.body) {
                        document.body.appendChild(modal);
                    }
                    modal.classList.remove('hide');
                    setTimeout(function () {
                        var cancelBtn = $('#StreamFlixConfirmCancelBtn');
                        if (cancelBtn) {
                            try { cancelBtn.focus({ preventScroll: true }); } catch (e) { cancelBtn.focus(); }
                        }
                    }, 30);
                    return new Promise(function (resolve) {
                        activeConfirmResolver = resolve;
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

                function syncVisibility() {
                    var uiEnabled = $('#EnableStreamFlixUi').checked;
                    var enableGoogle = $('#EnableGoogleSignIn').checked;
                    var enableOidc = $('#EnableCustomOidc').checked;
                    var oidcAllowlist = $('#OidcRequireAllowlist').checked;
                    var allowStandard = $('#AllowStandardJellyfinLogin').checked;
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

                    var liveTvChip = $('#StreamFlixNavLiveTvChip');
                    if (liveTvChip) {
                        liveTvChip.classList.toggle('hide', !$('#EnableLiveTv').checked);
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
                    } else if (lanBypass) {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'ok', 'LAN bypass + Admin WAN');
                    } else {
                        setStatus('StreamFlixStatusGateDot', 'StreamFlixStatusGate', 'warn', 'Admin setup mode');
                    }

                    $('#StreamFlixStatusProfiles').textContent = String(profiles.length);

                    var onlineDevices = activeDevices.filter(function (d) { return Boolean(d.isLive || d.nowPlaying); }).length;
                    setStatus(
                        'StreamFlixStatusDevicesDot',
                        'StreamFlixStatusDevices',
                        activeDevices.length > 0 ? 'ok' : '',
                        activeDevices.length + ' signed in' + (onlineDevices > 0 ? (' (' + onlineDevices + ' live)') : '')
                    );
                    var tabDevBadge = $('#StreamFlixTabDevicesBadge');
                    if (tabDevBadge) {
                        tabDevBadge.textContent = String(activeDevices.length);
                    }

                    $('#StreamFlixNoAuthMethodWarning').classList.toggle('hide', !(!googleReady && !oidcReady && !allowStandard));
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

                function normalizeIdKey(id) {
                    return String(id || '').replace(/-/g, '').trim().toLowerCase();
                }

                function renderHeroLibraries() {
                    var host = $('#StreamFlixHeroLibrariesList');
                    if (!host) {
                        return;
                    }
                    if (!availableLibraries.length) {
                        host.innerHTML = '<div class="bfx-empty">No media libraries found yet.</div>';
                        return;
                    }
                    var selectedMap = {};
                    selectedHeroLibIds.forEach(function (id) {
                        selectedMap[normalizeIdKey(id)] = true;
                    });
                    host.innerHTML = availableLibraries.map(function (lib) {
                        var checked = Boolean(selectedMap[normalizeIdKey(lib.id)]);
                        return ''
                            + '<label class="bfx-lib-chip">'
                            + '  <input type="checkbox" data-hero-lib-id="' + esc(lib.id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '  <span>' + esc(lib.name) + '</span>'
                            + (lib.type ? '<span class="bfx-lib-type">' + esc(lib.type) + '</span>' : '')
                            + '</label>';
                    }).join('');
                }

                function getCheckedHeroLibraryIds() {
                    if (!heroLibrariesLoaded) {
                        return selectedHeroLibIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-hero-lib-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-hero-lib-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                function isSmartDuplicateLibraryName(libName) {
                    var low = String(libName || '').trim().toLowerCase();
                    var moviesChecked = Boolean(($('input[data-nav-builtin="movies"]') || {}).checked);
                    var seriesChecked = Boolean(($('input[data-nav-builtin="series"]') || {}).checked);
                    var colsChecked = Boolean(($('input[data-nav-builtin="collections"]') || {}).checked);
                    if (moviesChecked && (low === 'movies' || low === 'films')) {
                        return true;
                    }
                    if (seriesChecked && (low === 'shows' || low === 'tv shows' || low === 'tv' || low === 'series')) {
                        return true;
                    }
                    if (colsChecked && (low === 'collections' || low === 'boxsets' || low === 'box sets')) {
                        return true;
                    }
                    return false;
                }

                function renderNavLibraries() {
                    var wrap = $('#StreamFlixNavLibrariesWrap');
                    var showLibsEl = $('#ShowLibrariesInNav');
                    if (wrap && showLibsEl) {
                        wrap.classList.toggle('hide', !showLibsEl.checked);
                    }
                    var host = $('#StreamFlixNavLibrariesList');
                    if (!host) {
                        return;
                    }
                    if (!availableLibraries.length) {
                        host.innerHTML = '<div class="bfx-empty">No media libraries found yet.</div>';
                        return;
                    }
                    var hasExplicit = selectedNavLibIds.length > 0;
                    var explicitNone = selectedNavLibIds.indexOf('__NONE__') !== -1;
                    var selectedMap = {};
                    selectedNavLibIds.forEach(function (id) {
                        selectedMap[normalizeIdKey(id)] = true;
                    });
                    host.innerHTML = availableLibraries.map(function (lib) {
                        var checked = hasExplicit
                            ? (!explicitNone && Boolean(selectedMap[normalizeIdKey(lib.id)]))
                            : true;
                        return ''
                            + '<label class="bfx-lib-chip">'
                            + '  <input type="checkbox" data-nav-lib-id="' + esc(lib.id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '  <span>' + esc(lib.name) + '</span>'
                            + (lib.type ? '<span class="bfx-lib-type">' + esc(lib.type) + '</span>' : '')
                            + '</label>';
                    }).join('');
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-nav-lib-id]'), function (cb) {
                        cb.addEventListener('change', function () {
                            navLibsTouched = true;
                        });
                    });
                }

                function getUncheckedNavBuiltIns() {
                    var liveTvOn = Boolean($('#EnableLiveTv') && $('#EnableLiveTv').checked);
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                        var id = cb.getAttribute('data-nav-builtin');
                        if (id === 'livetv' && !liveTvOn) {
                            return;
                        }
                        if (!cb.checked && id) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                function getConfiguredNavLibraryIdsForSave() {
                    if (!heroLibrariesLoaded) {
                        return selectedNavLibIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-lib-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-nav-lib-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    if (!navLibsTouched && selectedNavLibIds.length === 0 && availableLibraries.length > 0 && out.length === availableLibraries.length) {
                        return [];
                    }
                    return out.length > 0 ? out : ['__NONE__'];
                }

                function loadHeroLibraries() {
                    var fetchFolders = (typeof window.ApiClient !== 'undefined' && window.ApiClient && typeof window.ApiClient.ajax === 'function')
                        ? ApiClient.ajax({
                            type: 'GET',
                            url: ApiClient.getUrl('Library/VirtualFolders'),
                            dataType: 'json'
                        })
                        : window.fetch('/Library/VirtualFolders', { headers: { 'Accept': 'application/json' } }).then(function (r) { return r.ok ? r.json() : []; });
                    return fetchFolders.then(function (folders) {
                        var list = Array.isArray(folders) ? folders : [];
                        availableLibraries = list
                            .map(function (f) {
                                var cType = String(f.CollectionType || '').toLowerCase();
                                return {
                                    id: String(f.ItemId || f.Id || '').trim(),
                                    name: String(f.Name || 'Library').trim(),
                                    type: cType === 'tvshows' ? 'TV' : (cType === 'movies' ? 'Movies' : (cType || 'Mixed')),
                                    rawType: cType
                                };
                            })
                            .filter(function (f) {
                                return f.id && f.rawType !== 'music' && f.rawType !== 'books' && f.rawType !== 'photos' && f.rawType !== 'playlists' && f.rawType !== 'livetv';
                            });
                        heroLibrariesLoaded = true;
                        renderHeroLibraries();
                        renderNavLibraries();
                    }).catch(function () {
                        $('#StreamFlixHeroLibrariesList').innerHTML = '<div class="bfx-empty">Could not load library list.</div>';
                        var navHost = $('#StreamFlixNavLibrariesList');
                        if (navHost) {
                            navHost.innerHTML = '<div class="bfx-empty">Could not load library list.</div>';
                        }
                    });
                }

                function resolveProfileLockBadge(p) {
                    if (!p || !p.googleLocked) {
                        return '';
                    }
                    var hint = p.googleAccountEmail || p.googleAccountHint || '';
                    var rawKind = String(p.accountLockKind || '').toLowerCase();
                    var googleOn = $('#EnableGoogleSignIn').checked && Boolean($('#GoogleClientId').value.trim());
                    var oidcOn = $('#EnableCustomOidc').checked && Boolean($('#OidcIssuerUrl').value.trim()) && Boolean($('#OidcClientId').value.trim());
                    var stdOn = $('#AllowStandardJellyfinLogin').checked;
                    var oidcLabel = ($('#OidcProviderName').value.trim() || 'OIDC');
                    var isEmail = !hint || hint.indexOf('@') !== -1;

                    var kind = rawKind;
                    if (kind === 'jellyfin') {
                        kind = 'jellyfin';
                    } else if (kind === 'oidc') {
                        kind = (!oidcOn && googleOn && isEmail) ? 'google' : 'oidc';
                    } else if (kind === 'google') {
                        kind = (!googleOn && oidcOn) ? 'oidc' : 'google';
                    } else if (kind === 'sso') {
                        kind = (oidcOn && !googleOn) ? 'oidc' : ((googleOn && !oidcOn) ? 'google' : 'sso');
                    } else if (hint && !isEmail) {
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
                        return '<span class="bfx-badge cyan" title="Locked to a Jellyfin account">Jellyfin' + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    if (kind === 'oidc') {
                        return '<span class="bfx-badge indigo" title="Locked to ' + esc(oidcLabel) + '">' + esc(oidcLabel) + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    if (kind === 'sso') {
                        return '<span class="bfx-badge indigo" title="Locked to an SSO account">SSO' + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    return '<span class="bfx-badge blue" title="Locked to a Google account">G ' + esc(hint) + '</span>';
                }

                function renderGuestPassManagers() {
                    var host = $('#GuestPassManagerProfiles');
                    if (!host) {
                        return;
                    }
                    if (!profiles.length) {
                        host.innerHTML = '<div class="bfx-empty">No profiles available yet.</div>';
                        return;
                    }
                    var selectedMap = {};
                    selectedGuestPassManagerIds.forEach(function (id) {
                        selectedMap[String(id || '').trim().toLowerCase()] = true;
                    });
                    var adminProfiles = profiles.filter(function (p) { return Boolean(p.isAdmin); });
                    var adultProfiles = profiles.filter(function (p) { return !p.isAdmin && !p.isKids; });
                    var chips = [];
                    adminProfiles.forEach(function (p) {
                        chips.push(''
                            + '<label class="bfx-lib-chip" style="opacity:.78;cursor:default;">'
                            + '  <input type="checkbox" checked disabled />'
                            + '  <span>' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name) + '</span>'
                            + '  <span class="bfx-lib-type">ADMIN</span>'
                            + '</label>');
                    });
                    adultProfiles.forEach(function (p) {
                        var isChecked = Boolean(selectedMap[String(p.id || '').trim().toLowerCase()]);
                        chips.push(''
                            + '<label class="bfx-lib-chip">'
                            + '  <input type="checkbox" data-gp-manager-id="' + esc(p.id) + '"' + (isChecked ? ' checked' : '') + ' />'
                            + '  <span>' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name) + '</span>'
                            + '</label>');
                    });
                    if (!chips.length) {
                        host.innerHTML = '<div class="bfx-empty">No adult profiles found.</div>';
                        return;
                    }
                    host.innerHTML = chips.join('');
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-gp-manager-id]'), function (cb) {
                        cb.addEventListener('change', function () {
                            selectedGuestPassManagerIds = getCheckedGuestPassManagerIds();
                        });
                    });
                }

                function getCheckedGuestPassManagerIds() {
                    var host = $('#GuestPassManagerProfiles');
                    if (!host || !profiles.length) {
                        return selectedGuestPassManagerIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-gp-manager-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-gp-manager-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                function renderProfiles() {
                    if (!profiles.length) {
                        grid.innerHTML = '<div class="bfx-empty">No profiles yet. Click <strong>+ Add Profile</strong> above to create one.</div>';
                        renderGuestPassManagers();
                        renderStatus();
                        return;
                    }
                    var canDelete = profiles.length > 1;
                    grid.innerHTML = profiles.map(function (p, idx) {
                        var isExt = Boolean(p.isExternalUser);
                        var badges = ''
                            + (p.isOwner ? '<span class="bfx-badge red">OWNER</span>' : '')
                            + (p.isAdmin ? '<span class="bfx-badge amber">ADMIN</span>' : '')
                            + (isExt ? '<span class="bfx-badge muted" title="Hidden from the household Who\'s watching? screen; signs in independently">EXTERNAL USER</span>' : '')
                            + (p.isKids ? ('<span class="bfx-badge green">' + (p.kidsExitPinRequired !== false ? 'KIDS · EXIT LOCK' : 'KIDS') + '</span>') : '')
                            + (p.hasPin ? '<span class="bfx-badge">🔒 PIN</span>' : '')
                            + resolveProfileLockBadge(p)
                            + (!p.jellyfinUserId ? '<span class="bfx-badge red">NOT LINKED</span>' : '');
                        return ''
                            + '<div class="bfx-prof" data-id="' + esc(p.id) + '">'
                            + '  <div class="bfx-prof-top">'
                            + '    <div class="bfx-avatar" style="background:' + safeHexColor(p.avatarColorHex) + ';">' + profileAvatarHtml(p) + '</div>'
                            + '    <div class="bfx-prof-main">'
                            + '      <div class="bfx-prof-name">' + esc(p.name || 'Profile') + '</div>'
                            + '      <div class="bfx-prof-meta">Jellyfin user: ' + esc(p.jellyfinUsername || '—') + '</div>'
                            + (badges ? '<div class="bfx-badges">' + badges + '</div>' : '')
                            + '    </div>'
                            + '  </div>'
                            + '  <div class="bfx-prof-foot">'
                            + '    <div class="bfx-prof-foot-left">'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="edit" title="Configure profile settings, avatar, parental limits &amp; PIN">✎ Edit</button>'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red" data-act="switch" title="Switch to this profile">Open</button>'
                            + (!p.isOwner
                                ? ('      <button type="button" class="bfx-btn bfx-btn-sm" data-act="toggle-household" data-show-household="' + (isExt ? '1' : '0') + '" title="' + (isExt ? 'Add to Household Who\'s watching? picker' : 'Mark as External User (hide from Household Who\'s watching? picker)') + '">' + (isExt ? '+ Household' : 'External') + '</button>')
                                : '')
                            + '    </div>'
                            + '    <div class="bfx-prof-foot-right">'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="up" title="Move earlier"' + (idx === 0 ? ' disabled' : '') + '>◀</button>'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="down" title="Move later"' + (idx === profiles.length - 1 ? ' disabled' : '') + '>▶</button>'
                            + (canDelete ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-act="delete" title="Delete profile">🗑</button>' : '')
                            + '    </div>'
                            + '  </div>'
                            + '</div>';
                    }).join('');
                    bindAvatarImgFallback(grid);
                    renderGuestPassManagers();
                    renderStatus();
                }

                function renderGuestPasses() {
                    var sel = $('#GuestPassProfileId');
                    var createBtn = $('#StreamFlixCreateGuestPassBtn');
                    var prevVal = sel.value;
                    if (!eligibleGuestProfiles.length) {
                        sel.innerHTML = '<option value="">No non-admin profiles yet</option>';
                        sel.disabled = true;
                        createBtn.disabled = true;
                        $('#StreamFlixNoGuestProfilesHint').classList.remove('hide');
                    } else {
                        sel.disabled = false;
                        createBtn.disabled = false;
                        $('#StreamFlixNoGuestProfilesHint').classList.add('hide');
                        sel.innerHTML = eligibleGuestProfiles.map(function (p) {
                            return '<option value="' + esc(p.id) + '">' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name + (p.isKids ? ' (Kids)' : '')) + '</option>';
                        }).join('');
                        if (prevVal && eligibleGuestProfiles.some(function (p) { return p.id === prevVal; })) {
                            sel.value = prevVal;
                        }
                    }

                    var host = $('#StreamFlixGuestPassesList');
                    if (!guestPasses.length) {
                        host.innerHTML = '<div class="bfx-empty">No Guest Passes created yet.</div>';
                        renderStatus();
                        return;
                    }

                    var phoneShareReady = canUsePhoneShare();
                    host.innerHTML = guestPasses.map(function (gp) {
                        var st = gp.status || 'active';
                        var canRevoke = st === 'active' || st === 'exhausted';
                        var badgeHtml = st === 'active'
                            ? '<span class="bfx-badge green">ACTIVE</span>'
                            : (st === 'revoked'
                                ? '<span class="bfx-badge red">REVOKED</span>'
                                : (st === 'exhausted'
                                    ? '<span class="bfx-badge amber">MAXED OUT</span>'
                                    : '<span class="bfx-badge muted">EXPIRED</span>'));
                        var redemptionsText = gp.maxRedemptions > 0
                            ? (gp.redemptionCount + ' / ' + gp.maxRedemptions + ' devices used')
                            : (gp.redemptionCount + ' redeemed (unlimited cap)');
                        var expDate = gp.expiresAtUtc ? new Date(gp.expiresAtUtc).toLocaleString() : '—';
                        var hasSyncShare = st === 'active' && phoneShareReady && Boolean(gp.code || gp.shareUrl);
                        return ''
                            + '<div class="bfx-pass-row' + (st !== 'active' ? ' inactive' : '') + '" data-pass-id="' + esc(gp.id) + '">'
                            + '  <div class="bfx-avatar" style="width:36px;height:36px;font-size:18px;background:' + safeHexColor(gp.profileColorHex) + ';">' + esc(gp.profileEmoji || '🎬') + '</div>'
                            + '  <div class="bfx-pass-main">'
                            + '    <div class="bfx-pass-title"><span>' + esc(gp.label || 'Guest Pass') + '</span>' + badgeHtml + '</div>'
                            + '    <div class="bfx-pass-sub">Profile: <strong>' + esc(gp.profileName || 'Guest') + '</strong> · ' + esc(redemptionsText) + ' · Expires: ' + esc(expDate) + '</div>'
                            + '  </div>'
                            + '  <div class="bfx-prof-actions">'
                            + (hasSyncShare
                                ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red bfx-gp-phone-share-inline" data-pass-act="share">📤 Share</button>'
                                : '')
                            + (st === 'active'
                                ? '<button type="button" class="bfx-btn bfx-btn-sm" data-pass-act="qr">QR &amp; Link</button>'
                                : '')
                            + (canRevoke
                                ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-pass-act="revoke">Revoke</button>'
                                : '')
                            + '  </div>'
                            + '</div>';
                    }).join('');
                    renderGuestPassManagers();
                    renderStatus();
                }

                function loadGuestPasses() {
                    return streamflixApi('GET', 'GuestPasses').then(function (res) {
                        guestPasses = (res && Array.isArray(res.passes)) ? res.passes : [];
                        eligibleGuestProfiles = (res && Array.isArray(res.eligibleProfiles)) ? res.eligibleProfiles : [];
                        renderGuestPasses();
                    }).catch(function () {
                        renderGuestPasses();
                    });
                }

                $('#StreamFlixCreateGuestPassBtn').addEventListener('click', function () {
                    if (!$('#EnableGuestPasses').checked) {
                        toast('Save settings with Temporary Guest Passes enabled first.');
                        return;
                    }
                    var profileId = $('#GuestPassProfileId').value;
                    if (!profileId) {
                        toast('Choose a non-administrator profile first.');
                        return;
                    }
                    var btn = $('#StreamFlixCreateGuestPassBtn');
                    var rawMax = parseInt($('#GuestPassMaxRedemptions').value, 10);
                    btn.disabled = true;
                    streamflixApi('POST', 'GuestPasses/Create', {
                        label: $('#GuestPassLabel').value.trim(),
                        profileId: profileId,
                        durationHours: parseInt($('#GuestPassDurationHours').value, 10) || 24,
                        maxRedemptions: isNaN(rawMax) ? 2 : rawMax
                    }).then(function (res) {
                        btn.disabled = false;
                        $('#GuestPassLabel').value = '';
                        loadGuestPasses();
                        openQrModal(res);
                    }).catch(function (err) {
                        btn.disabled = false;
                        toast(err.message || 'Could not create Guest Pass.');
                    });
                });

                $('#StreamFlixGuestPassesList').addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-pass-act]');
                    var row = btn && btn.closest('.bfx-pass-row');
                    if (!btn || !row) {
                        return;
                    }
                    var passId = row.getAttribute('data-pass-id');
                    var act = btn.getAttribute('data-pass-act');
                    if (act === 'share') {
                        var gpItem = guestPasses.find(function (x) { return x.id === passId; });
                        if (gpItem) {
                            triggerNativePhoneShare({
                                label: gpItem.label,
                                profileName: gpItem.profileName,
                                code: gpItem.code,
                                shareUrl: gpItem.shareUrl
                            });
                        }
                    } else if (act === 'qr') {
                        btn.disabled = true;
                        streamflixApi('GET', 'GuestPasses/' + encodeURIComponent(passId) + '/ShareInfo')
                            .then(function (res) {
                                btn.disabled = false;
                                openQrModal(res);
                            })
                            .catch(function (err) {
                                btn.disabled = false;
                                toast(err.message);
                            });
                    } else if (act === 'revoke') {
                        confirmAction(
                            'Revoke and delete this Guest Pass immediately? Any guest currently watching on this pass will be disconnected.',
                            'Revoke Guest Pass?',
                            'Revoke now'
                        ).then(function (ok) {
                            if (!ok) {
                                return;
                            }
                            btn.disabled = true;
                            streamflixApi('POST', 'GuestPasses/Revoke', { id: passId })
                                .then(function (res) {
                                    guestPasses = (res && Array.isArray(res.passes)) ? res.passes : [];
                                    renderGuestPasses();
                                    loadActiveDevices();
                                    toast('Guest Pass revoked and removed');
                                })
                                .catch(function (err) {
                                    btn.disabled = false;
                                    toast(err.message);
                                });
                        });
                    }
                });

                function applyPublic(pub) {
                    lastPublic = pub || null;
                    if (pub && Array.isArray(pub.profiles)) {
                        profiles = pub.profiles;
                    }
                    if (!guestPassManagersLoaded && pub && Array.isArray(pub.guestPassManagerProfileIds)) {
                        selectedGuestPassManagerIds = pub.guestPassManagerProfileIds.slice();
                    }
                    if (pub && pub.version) {
                        $('#StreamFlixVersionLabel').textContent = '· v' + String(pub.version).replace(/\.0$/, '');
                    }
                    renderProfiles();
                    loadGuestPasses();
                }

                function reorder(profileId, delta) {
                    if (reorderBusy) {
                        return;
                    }
                    var list = profiles.slice();
                    var idx = list.findIndex(function (p) { return p.id === profileId; });
                    var target = idx + delta;
                    if (idx < 0 || target < 0 || target >= list.length) {
                        return;
                    }
                    reorderBusy = true;
                    var tmp = list[idx];
                    list[idx] = list[target];
                    list[target] = tmp;
                    profiles = list;
                    renderProfiles();
                    streamflixApi('POST', 'Profiles/Reorder', { profileIds: list.map(function (p) { return p.id; }) })
                        .then(function (pub) {
                            reorderBusy = false;
                            applyPublic(pub);
                        })
                        .catch(function (err) {
                            reorderBusy = false;
                            toast(err.message);
                            loadProfiles();
                        });
                }

                function removeProfile(profileId) {
                    var p = profiles.find(function (x) { return x.id === profileId; });
                    if (!p) {
                        return;
                    }
                    confirmAction(
                        'Delete the profile "' + p.name + '"? Its linked Jellyfin user and watch history are preserved.',
                        'Delete profile?',
                        'Delete profile'
                    ).then(function (ok) {
                        if (!ok) {
                            return;
                        }
                        var card = grid.querySelector('.bfx-prof[data-id="' + cssAttrEscape(profileId) + '"]');
                        if (card) {
                            card.classList.add('busy');
                        }
                        streamflixApi('POST', 'Profiles/Delete', { profileId: profileId, currentPin: '' })
                            .then(function (pub) {
                                applyPublic(pub);
                                refreshEmptyPasswordStatus();
                                toast('Profile deleted');
                            })
                            .catch(function (err) {
                                if (card) {
                                    card.classList.remove('busy');
                                }
                                toast(err.message);
                            });
                    });
                }

                function openAdminProfileEditor(profileId) {
                    ensureClientBundle().then(function () {
                        if (typeof window.__STREAMFLIX_OPEN_PROFILE_EDITOR__ === 'function') {
                            window.__STREAMFLIX_OPEN_PROFILE_EDITOR__(profileId || null, function () {
                                loadProfiles();
                                refreshEmptyPasswordStatus();
                            });
                            return;
                        }
                        openPicker(true);
                    });
                }

                grid.addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-act]');
                    var card = btn && btn.closest('.bfx-prof');
                    if (!btn || !card) {
                        return;
                    }
                    var id = card.getAttribute('data-id');
                    var act = btn.getAttribute('data-act');
                    if (act === 'edit') {
                        openAdminProfileEditor(id);
                    } else if (act === 'up') {
                        reorder(id, -1);
                    } else if (act === 'down') {
                        reorder(id, 1);
                    } else if (act === 'switch') {
                        switchTo(id);
                    } else if (act === 'delete') {
                        removeProfile(id);
                    } else if (act === 'toggle-household') {
                        var wantHousehold = btn.getAttribute('data-show-household') === '1';
                        card.classList.add('busy');
                        streamflixApi('POST', 'Profiles/Visibility', { profileId: id, showInHouseholdPicker: wantHousehold })
                            .then(function (pub) {
                                applyPublic(pub);
                                toast(wantHousehold ? 'Added to Household picker' : 'Marked as External User (hidden from Household picker)');
                            })
                            .catch(function (err) {
                                card.classList.remove('busy');
                                toast(err.message);
                            });
                    }
                });

                $('#StreamFlixOpenPickerBtn').addEventListener('click', function () { openPicker(false); });
                $('#StreamFlixManageProfilesBtn').addEventListener('click', function () { openPicker(true); });
                $('#StreamFlixAddProfileAdminBtn').addEventListener('click', function () { openAdminProfileEditor(null); });

                function clearCurrentBrowserAuth() {
                    try {
                        if (typeof window.__STREAMFLIX_SIGN_OUT_LOCAL__ === 'function') {
                            window.__STREAMFLIX_SIGN_OUT_LOCAL__(true);
                        }
                    } catch (eHook) {}
                    try {
                        localStorage.removeItem('streamflix_session_v7');
                        localStorage.removeItem('streamflix_active_profile_v64');
                        localStorage.removeItem('streamflix_active_profile_v63');
                        localStorage.removeItem('streamflix_cached_config_v7');
                        var rawCreds = localStorage.getItem('jellyfin_credentials');
                        if (rawCreds) {
                            var creds = JSON.parse(rawCreds);
                            if (creds && Array.isArray(creds.Servers)) {
                                for (var i = 0; i < creds.Servers.length; i++) {
                                    delete creds.Servers[i].AccessToken;
                                    delete creds.Servers[i].UserId;
                                }
                                localStorage.setItem('jellyfin_credentials', JSON.stringify(creds));
                            }
                        }
                        if (window.ApiClient) {
                            if (typeof window.ApiClient.clearAuthenticationInfo === 'function') {
                                window.ApiClient.clearAuthenticationInfo();
                            } else if (typeof window.ApiClient.setAuthenticationInfo === 'function') {
                                window.ApiClient.setAuthenticationInfo(null, null);
                            }
                            if (window.ApiClient._sdk && typeof window.ApiClient._sdk.update === 'function') {
                                window.ApiClient._sdk.update({ accessToken: '' });
                            }
                        }
                    } catch (eClear) {}
                }

                function promptRevokeAllDevices(triggerBtn) {
                    confirmAction(
                        'Are you sure you want to sign every device out of StreamFlix? Active TVs, phones, browsers, Guest Passes, and this browser will immediately need to sign in again.',
                        'Are you sure? Sign out all devices',
                        'Yes, sign out all devices'
                    ).then(function (ok) {
                        if (!ok) {
                            return;
                        }
                        if (triggerBtn) {
                            triggerBtn.disabled = true;
                        }
                        streamflixApi('POST', 'Sessions/RevokeAll', {})
                            .then(function () {
                                if (triggerBtn) {
                                    triggerBtn.disabled = false;
                                }
                                toast('All devices have been signed out. Returning to Sign In…');
                                clearCurrentBrowserAuth();
                                setTimeout(function () {
                                    window.location.replace(window.location.pathname + '#/home');
                                }, 320);
                            })
                            .catch(function (err) {
                                if (triggerBtn) {
                                    triggerBtn.disabled = false;
                                }
                                toast((err && err.message) || 'Could not sign out all devices.');
                            });
                    });
                }

                $('#StreamFlixRevokeAllBtn').addEventListener('click', function () {
                    promptRevokeAllDevices($('#StreamFlixRevokeAllBtn'));
                });
                $('#StreamFlixDevicesRevokeAllBtn').addEventListener('click', function () {
                    promptRevokeAllDevices($('#StreamFlixDevicesRevokeAllBtn'));
                });

                $('#StreamFlixQrPhoneShareBtn').addEventListener('click', function () {
                    if (!lastQrSharePayload) {
                        return;
                    }
                    var pass = lastQrSharePayload.pass || {};
                    triggerNativePhoneShare({
                        label: pass.label,
                        profileName: pass.profileName,
                        code: lastQrSharePayload.code,
                        shareUrl: lastQrSharePayload.shareUrl
                    });
                });

                function getLocalConfigDeviceId() {
                    try {
                        if (window.ApiClient) {
                            if (typeof window.ApiClient.deviceId === 'function' && window.ApiClient.deviceId()) {
                                return window.ApiClient.deviceId();
                            }
                            if (window.ApiClient._deviceId) {
                                return window.ApiClient._deviceId;
                            }
                        }
                        return localStorage.getItem('_deviceId2') || '';
                    } catch (e) {
                        return '';
                    }
                }

                function deviceSvgForApp(deviceName, appName) {
                    var s = ((deviceName || '') + ' ' + (appName || '')).toLowerCase();
                    if (/tv|roku|fire|shield|bravia|webos|tizen|chromecast|appletv|kodi|infuse|vidaa/.test(s)) {
                        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="4.5" width="18.4" height="12.5" rx="2.2"/><path d="M8.5 20.5h7M12 17v3.5"/></svg>';
                    }
                    if (/iphone|ipad|android|mobile|ios|swiftfin|findroid|streamyfin|phone/.test(s)) {
                        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.4"/><path d="M11 18.2h2"/></svg>';
                    }
                    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M2 19h20"/></svg>';
                }

                function renderActiveDevicesList() {
                    var host = $('#StreamFlixActiveDevicesList');
                    if (!host) {
                        return;
                    }
                    setPill('StreamFlixDevicesCountPill', activeDevices.length > 0 ? 'ok' : '', activeDevices.length + ' signed in');
                    renderStatus();

                    Array.prototype.forEach.call(page.querySelectorAll('[data-dev-filter]'), function (fBtn) {
                        fBtn.classList.toggle('is-active', fBtn.getAttribute('data-dev-filter') === activeDeviceFilter);
                    });

                    var indexed = activeDevices.map(function (d, idx) { return { item: d, idx: idx }; }).filter(function (entry) {
                        var d = entry.item;
                        if (activeDeviceFilter === 'live') {
                            return Boolean(d.isLive || d.nowPlaying);
                        }
                        if (activeDeviceFilter === 'guest') {
                            return Boolean(d.isGuestPass);
                        }
                        return true;
                    });

                    if (!indexed.length) {
                        host.innerHTML = '<div class="bfx-empty">' + (activeDevices.length ? 'No devices match this filter.' : 'No signed-in devices reported right now.') + '</div>';
                        return;
                    }

                    host.innerHTML = indexed.map(function (entry) {
                        var d = entry.item;
                        var idx = entry.idx;
                        var isOnline = Boolean(d.isLive || d.nowPlaying);
                        var badges = ''
                            + (d.isCurrentDevice ? '<span class="bfx-badge red">THIS DEVICE</span>' : '')
                            + (d.nowPlaying
                                ? '<span class="bfx-badge green">▶ ' + esc(d.nowPlaying) + '</span>'
                                : (d.isLive ? '<span class="bfx-badge green">ONLINE</span>' : ''))
                            + (d.isGuestPass ? '<span class="bfx-badge amber">' + esc(d.guestPassLabel ? ('GUEST · ' + d.guestPassLabel) : 'GUEST PASS') + '</span>' : '')
                            + (d.isAdminUser ? '<span class="bfx-badge indigo">ADMIN</span>' : '');
                        var who = d.profileName
                            ? ('Profile: <strong>' + esc((d.profileEmoji ? d.profileEmoji + ' ' : '') + d.profileName) + '</strong>')
                            : (d.jellyfinUsername ? ('User: <strong>' + esc(d.jellyfinUsername) + '</strong>') : 'Session');
                        var lastSeen = d.lastActivityUtc ? new Date(d.lastActivityUtc).toLocaleString() : '';
                        return ''
                            + '<div class="bfx-device-row' + (d.isCurrentDevice ? ' is-self' : '') + '" data-dev-idx="' + idx + '">'
                            + '  <div class="bfx-device-ico' + (isOnline ? ' is-live' : '') + '">' + deviceSvgForApp(d.deviceName, d.appName) + '</div>'
                            + '  <div class="bfx-device-main">'
                            + '    <div class="bfx-device-title"><span>' + esc(d.deviceName || 'Unknown Device') + '</span>' + badges + '</div>'
                            + '    <div class="bfx-device-sub">' + who + ' · ' + esc(d.appName || 'Jellyfin Client') + (lastSeen ? ' · Last active: ' + esc(lastSeen) : '') + '</div>'
                            + '  </div>'
                            + '  <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-dev-revoke="' + idx + '">' + (d.isCurrentDevice ? 'Sign out here' : 'Sign out') + '</button>'
                            + '</div>';
                    }).join('');
                }

                function loadActiveDevices() {
                    var host = $('#StreamFlixActiveDevicesList');
                    if (host && !activeDevices.length) {
                        host.innerHTML = '<div class="bfx-empty">Loading signed-in devices…</div>';
                    }
                    var devId = getLocalConfigDeviceId();
                    return streamflixApi('GET', 'Devices?currentDeviceId=' + encodeURIComponent(devId))
                        .then(function (res) {
                            activeDevices = (res && Array.isArray(res.devices)) ? res.devices : [];
                            renderActiveDevicesList();
                        })
                        .catch(function (err) {
                            if (host) {
                                host.innerHTML = '<div class="bfx-empty">' + esc((err && err.message) || 'Could not load active devices.') + '</div>';
                            }
                        });
                }

                $('#StreamFlixDeviceFilters').addEventListener('click', function (e) {
                    var fBtn = e.target.closest('button[data-dev-filter]');
                    if (fBtn) {
                        activeDeviceFilter = fBtn.getAttribute('data-dev-filter') || 'all';
                        renderActiveDevicesList();
                    }
                });
                $('#StreamFlixRefreshDevicesBtn').addEventListener('click', function () {
                    loadActiveDevices();
                });
                $('#StreamFlixActiveDevicesList').addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-dev-revoke]');
                    if (!btn) {
                        return;
                    }
                    var idx = parseInt(btn.getAttribute('data-dev-revoke'), 10);
                    var target = activeDevices[idx];
                    if (!target || !target.deviceId) {
                        return;
                    }
                    var runRevoke = function () {
                        btn.disabled = true;
                        streamflixApi('POST', 'Devices/Revoke', {
                            deviceId: target.deviceId,
                            userId: target.userId || ''
                        }).then(function (res) {
                            if ((res && res.wasCurrentDevice) || target.isCurrentDevice) {
                                toast('Signed out this browser. Returning to Sign In…');
                                clearCurrentBrowserAuth();
                                setTimeout(function () {
                                    window.location.replace(window.location.pathname + '#/home');
                                }, 320);
                                return;
                            }
                            activeDevices = activeDevices.filter(function (x, i) { return i !== idx; });
                            renderActiveDevicesList();
                            toast('Signed out "' + (target.deviceName || 'device') + '".');
                        }).catch(function (err) {
                            btn.disabled = false;
                            toast((err && err.message) || 'Could not sign out device.');
                        });
                    };
                    if (target.isCurrentDevice) {
                        confirmAction(
                            'Sign out this browser session right now? You will need to sign in again.',
                            'Sign out this device?',
                            'Sign out'
                        ).then(function (ok) {
                            if (ok) {
                                runRevoke();
                            }
                        });
                    } else {
                        runRevoke();
                    }
                });

                function renderDiagnosticOutput(outBox, res, fallbackSummary) {
                    var st = (res && res.status) || 'ok';
                    var dotClass = st === 'ok' ? 'ok' : (st === 'warn' ? 'warn' : 'bad');
                    var rows = ((res && res.checks) || []).map(function (c) {
                        var cst = c.status || 'ok';
                        var pillLabel = cst === 'ok' ? 'PASS' : (cst === 'warn' ? 'WARN' : 'ERROR');
                        var codeBadge = c.code ? '<span class="bfx-hc-code">' + esc(c.code) + '</span>' : '';
                        return ''
                            + '<div class="bfx-oauth-check">'
                            + '  <span class="bfx-oauth-pill ' + esc(cst) + '">' + pillLabel + '</span>'
                            + '  <div>' + codeBadge + '<strong>' + esc(c.label) + ':</strong> ' + esc(c.detail) + '</div>'
                            + '</div>';
                    }).join('');
                    outBox.innerHTML = ''
                        + '<div class="bfx-oauth-summary"><span class="bfx-dot ' + dotClass + '"></span><span>' + esc((res && res.summary) || fallbackSummary) + '</span></div>'
                        + rows;
                }

                $('#StreamFlixTestOAuthBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestOAuthBtn');
                    var outBox = $('#StreamFlixOAuthTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Checking Client ID, URIs &amp; Google reachability…</div>';

                    var rawEmails = String($('#ApprovedGoogleEmails').value || '')
                        .split(/[\r\n,;]+/)
                        .map(function (s) { return s.trim(); })
                        .filter(Boolean);

                    streamflixApi('POST', 'TestOAuthConfig', {
                        googleClientId: $('#GoogleClientId').value,
                        originUri: $('#StreamFlixOriginUri').textContent,
                        redirectUris: [
                            $('#StreamFlixRedirectUri1').textContent,
                            $('#StreamFlixRedirectUri2').textContent
                        ],
                        approvedEmails: rawEmails
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OAuth Config';
                        renderDiagnosticOutput(outBox, res, 'OAuth validation complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OAuth Config';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'Validation request failed.') + '</span></div>';
                    });
                });

                $('#StreamFlixTestOidcBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestOidcBtn');
                    var outBox = $('#StreamFlixOidcTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Fetching OIDC .well-known discovery &amp; JWKS signing keys…</div>';

                    streamflixApi('POST', 'TestOidcConfig', {
                        oidcIssuerUrl: $('#OidcIssuerUrl').value,
                        oidcClientId: $('#OidcClientId').value,
                        callbackUri: $('#StreamFlixOidcCallbackUri').textContent,
                        oidcRequireAllowlist: $('#OidcRequireAllowlist').checked,
                        approvedOidcUsers: parseOidcUsers($('#ApprovedOidcUsers').value)
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OIDC Discovery';
                        renderDiagnosticOutput(outBox, res, 'OIDC validation complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OIDC Discovery';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'OIDC discovery check failed.') + '</span></div>';
                    });
                });

                $('#StreamFlixTestSeerrBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestSeerrBtn');
                    var outBox = $('#StreamFlixSeerrTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Testing Seerr reachability &amp; API key…</div>';

                    var typedKey = $('#SeerrApiKey').value.trim();
                    var sendKey = typedKey ? typedKey : ((secretState.seerrSaved && !secretState.seerrClear) ? '__KEEP__' : '');

                    streamflixApi('POST', 'Seerr/Test', {
                        seerrUrl: $('#SeerrUrl').value.trim(),
                        seerrApiKey: sendKey
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test Seerr Connection';
                        renderDiagnosticOutput(outBox, res, 'Seerr check complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test Seerr Connection';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'Seerr connection check failed.') + '</span></div>';
                    });
                });

                Array.prototype.forEach.call(page.querySelectorAll('[data-copy]'), function (btn) {
                    btn.addEventListener('click', function () {
                        var targetEl = $('#' + btn.getAttribute('data-copy'));
                        var text = targetEl ? targetEl.textContent : '';
                        var orig = btn.getAttribute('data-orig-label') || btn.textContent;
                        btn.setAttribute('data-orig-label', orig);
                        var done = function () {
                            if (btn._copyTimer) {
                                clearTimeout(btn._copyTimer);
                            }
                            btn.textContent = 'Copied';
                            btn._copyTimer = setTimeout(function () {
                                btn.textContent = orig;
                                btn._copyTimer = null;
                            }, 1400);
                        };
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(text).then(done, function () { toast(text); });
                        } else {
                            toast(text);
                        }
                    });
                });

                function onAuthOrStatusChange() {
                    if (profiles.length) {
                        renderProfiles();
                    } else {
                        renderStatus();
                    }
                }

                ['#GoogleClientId', '#ApprovedGoogleEmails', '#OidcProviderName', '#OidcIssuerUrl', '#OidcClientId', '#ApprovedOidcUsers', '#SeerrUrl', '#SeerrApiKey'].forEach(function (sel) {
                    $(sel).addEventListener('input', onAuthOrStatusChange);
                });
                function syncAccentUi(hex) {
                    var clean = safeHexColor(hex);
                    $('#CustomAccentColor').value = clean.toUpperCase();
                    $('#CustomAccentColorPicker').value = clean.length === 4
                        ? ('#' + clean[1] + clean[1] + clean[2] + clean[2] + clean[3] + clean[3]).toLowerCase()
                        : clean.toLowerCase();
                    $('#StreamFlixConfigLogo').style.background = clean;
                    Array.prototype.forEach.call(page.querySelectorAll('[data-accent-preset]'), function (sw) {
                        sw.classList.toggle('is-selected', String(sw.getAttribute('data-accent-preset') || '').toLowerCase() === clean.toLowerCase());
                    });
                }

                $('#CustomAccentColorPicker').addEventListener('input', function () {
                    syncAccentUi($('#CustomAccentColorPicker').value);
                });
                $('#CustomAccentColor').addEventListener('change', function () {
                    syncAccentUi($('#CustomAccentColor').value);
                });
                $('#StreamFlixAccentPresets').addEventListener('click', function (e) {
                    var sw = e.target.closest('button[data-accent-preset]');
                    if (sw) {
                        syncAccentUi(sw.getAttribute('data-accent-preset'));
                    }
                });

                function syncEmptyPasswordRemediationUi(list) {
                    if (Array.isArray(list)) {
                        emptyPasswordProfiles = list.filter(function (x) { return x && (x.label || x.profileName || x.username); });
                    }
                    var count = emptyPasswordProfiles.length;
                    var warnBox = $('#StreamFlixEmptyPwdWarning');
                    var summaryEl = $('#StreamFlixEmptyPwdSummary');
                    var healthBtn = $('#StreamFlixRandomizeEmptyPwdHealthBtn');
                    if (warnBox) {
                        warnBox.classList.toggle('hide', count === 0);
                    }
                    if (healthBtn) {
                        healthBtn.classList.toggle('hide', count === 0);
                    }
                    if (summaryEl && count > 0) {
                        var labels = emptyPasswordProfiles.map(function (x) {
                            return x.label || x.profileName || x.username;
                        });
                        summaryEl.innerHTML = '<strong>' + count + ' linked non-admin Jellyfin user(s) have an empty password:</strong> '
                            + esc(labels.join(', '))
                            + '. Assign random 256-bit passwords to close native passwordless login without touching admin accounts or existing passwords.';
                    } else if (summaryEl) {
                        summaryEl.innerHTML = '';
                    }
                }

                function refreshEmptyPasswordStatus() {
                    streamflixApi('GET', 'AdminConfig').then(function (cfg) {
                        syncEmptyPasswordRemediationUi(cfg && cfg.emptyPasswordProfiles);
                    }).catch(function () {});
                }

                function setRandomizeEmptyPwdButtonsBusy(busy) {
                    var btns = [
                        $('#StreamFlixRandomizeEmptyPwdProfilesBtn'),
                        $('#StreamFlixRandomizeEmptyPwdHealthBtn'),
                        $('#StreamFlixRandomizeEmptyPwdInlineBtn')
                    ];
                    btns.forEach(function (b) {
                        if (!b) {
                            return;
                        }
                        b.disabled = Boolean(busy);
                        b.textContent = busy ? 'Randomizing…' : 'Randomize Empty Passwords';
                    });
                }

                function runRandomizeEmptyPasswords() {
                    if (randomizePasswordsBusy) {
                        return Promise.resolve(null);
                    }
                    randomizePasswordsBusy = true;
                    setRandomizeEmptyPwdButtonsBusy(true);
                    return streamflixApi('POST', 'Admin/RandomizeEmptyPasswords', {}).then(function (res) {
                        randomizePasswordsBusy = false;
                        setRandomizeEmptyPwdButtonsBusy(false);
                        toast((res && res.message) || 'Passwordless linked users updated.');
                        syncEmptyPasswordRemediationUi(res && res.emptyPasswordProfiles);
                        loadProfiles();
                        return runHealthCheckNow().then(function () { return res; });
                    }).catch(function (err) {
                        randomizePasswordsBusy = false;
                        setRandomizeEmptyPwdButtonsBusy(false);
                        toast((err && err.message) || 'Could not randomize empty passwords.');
                        return null;
                    });
                }

                function runHealthCheckNow() {
                    var btn = $('#StreamFlixHealthCheckBtn');
                    var panel = $('#StreamFlixHealthCheckPanel');
                    btn.disabled = true;
                    btn.textContent = 'Checking…';
                    panel.classList.remove('hide');
                    panel.innerHTML = '<div class="bfx-oauth-summary">Running 10-point StreamFlix 1.0 system &amp; proxy health check…</div>';
                    return streamflixApi('GET', 'Admin/HealthCheck').then(function (res) {
                        btn.disabled = false;
                        btn.textContent = 'Run Health Check';
                        renderDiagnosticOutput(panel, res, 'Health check complete.');
                        var emptyList = (res && Array.isArray(res.emptyPasswordProfiles)) ? res.emptyPasswordProfiles : [];
                        syncEmptyPasswordRemediationUi(emptyList);
                        if (emptyList.length > 0) {
                            var bar = document.createElement('div');
                            bar.className = 'bfx-hc-remediate-bar';
                            bar.innerHTML = '<span>Assign random 256-bit passwords to the ' + emptyList.length + ' passwordless linked non-admin user(s) above.</span>'
                                + '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red" id="StreamFlixRandomizeEmptyPwdInlineBtn" data-randomize-empty-pwds="1">Randomize Empty Passwords</button>';
                            panel.appendChild(bar);
                            if (randomizePasswordsBusy) {
                                setRandomizeEmptyPwdButtonsBusy(true);
                            }
                        }
                        return res;
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = 'Run Health Check';
                        panel.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc((err && err.message) || 'Health check failed.') + '</span></div>';
                        return null;
                    });
                }

                $('#StreamFlixHealthCheckBtn').addEventListener('click', runHealthCheckNow);
                if ($('#StreamFlixRandomizeEmptyPwdProfilesBtn')) {
                    $('#StreamFlixRandomizeEmptyPwdProfilesBtn').addEventListener('click', runRandomizeEmptyPasswords);
                }
                if ($('#StreamFlixRandomizeEmptyPwdHealthBtn')) {
                    $('#StreamFlixRandomizeEmptyPwdHealthBtn').addEventListener('click', runRandomizeEmptyPasswords);
                }
                if ($('#StreamFlixHealthCheckPanel')) {
                    $('#StreamFlixHealthCheckPanel').addEventListener('click', function (e) {
                        if (e.target && e.target.closest && e.target.closest('[data-randomize-empty-pwds="1"]')) {
                            runRandomizeEmptyPasswords();
                        }
                    });
                }

                $('#StreamFlixRepairProfilesBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixRepairProfilesBtn');
                    btn.disabled = true;
                    btn.textContent = 'Repairing…';
                    streamflixApi('POST', 'AdminConfig/RepairProfiles', {}).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '🔧 Repair Profile Links';
                        toast((res && res.message) || 'Profile check complete.');
                        loadProfiles();
                        runHealthCheckNow();
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '🔧 Repair Profile Links';
                        toast((err && err.message) || 'Could not repair profile links.');
                    });
                });

                $('#StreamFlixExportBackupBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixExportBackupBtn');
                    var incSecrets = Boolean($('#StreamFlixExportIncludeSecrets') && $('#StreamFlixExportIncludeSecrets').checked);
                    btn.disabled = true;
                    streamflixApi('GET', 'AdminConfig/Export' + (incSecrets ? '?includeSecrets=true' : '')).then(function (backup) {
                        btn.disabled = false;
                        var jsonStr = JSON.stringify(backup, null, 2);
                        var blob = new Blob([jsonStr], { type: 'application/json' });
                        var url = URL.createObjectURL(blob);
                        var a = document.createElement('a');
                        var datePart = new Date().toISOString().slice(0, 10);
                        a.href = url;
                        a.download = 'streamflix-backup-v1-' + datePart + (incSecrets ? '-with-secrets' : '') + '.json';
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
                        toast('Exported StreamFlix JSON snapshot.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        toast((err && err.message) || 'Export failed.');
                    });
                });

                var pendingImportPayload = null;
                var pendingImportScope = 'all';

                function closeImportPreviewModal() {
                    pendingImportPayload = null;
                    var m = $('#StreamFlixImportPreviewModal');
                    if (m) {
                        m.classList.add('hide');
                        if (m.parentNode !== page) {
                            page.appendChild(m);
                        }
                    }
                }

                function openImportPreviewModal(fileName, parsed) {
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                        toast('Selected file is not a valid StreamFlix configuration object.');
                        return;
                    }
                    pendingImportPayload = parsed;
                    pendingImportScope = 'all';
                    var profList = Array.isArray(parsed.profiles) ? parsed.profiles : [];
                    var exportedWhen = parsed.exportedAtUtc ? new Date(parsed.exportedAtUtc).toLocaleString() : 'Unknown date';
                    var presetName = String(parsed.visualPreset || 'netflix');
                    var scaleName = String(parsed.uiScale || 'standard') === 'large' ? 'Large' : 'Standard';
                    var langName = String(parsed.uiLanguage || 'auto').toUpperCase();
                    var profChips = profList.length
                        ? profList.slice(0, 8).map(function (p) {
                            return '<span class="bfx-badge" style="margin:2px 4px 2px 0;">' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + (p.name || 'Profile')) + '</span>';
                        }).join('') + (profList.length > 8 ? '<span class="bfx-badge muted">+' + (profList.length - 8) + ' more</span>' : '')
                        : '<span style="opacity:.65;">None included in file (existing profiles kept)</span>';

                    $('#StreamFlixImportModalSub').textContent = 'File: ' + fileName + (parsed.pluginVersion ? (' · v' + parsed.pluginVersion) : '');
                    $('#StreamFlixImportPreviewSummary').innerHTML = ''
                        + '<div><strong>Exported:</strong> ' + esc(exportedWhen) + (parsed.includesSecrets ? ' <span class="bfx-badge amber">Includes Secrets</span>' : ' <span class="bfx-badge green">Sanitized (No Secrets)</span>') + '</div>'
                        + '<div style="margin-top:4px;"><strong>Appearance:</strong> Theme <code>' + esc(presetName) + '</code> · UI Size <code>' + esc(scaleName) + '</code> · Language <code>' + esc(langName) + '</code></div>'
                        + '<div style="margin-top:6px;"><strong>Profiles (' + profList.length + '):</strong> ' + profChips + '</div>';

                    var modalEl = $('#StreamFlixImportPreviewModal');
                    Array.prototype.forEach.call(modalEl.querySelectorAll('[data-import-scope]'), function (btn) {
                        btn.classList.toggle('is-selected', btn.getAttribute('data-import-scope') === 'all');
                    });
                    modalEl.classList.add('bfx-portal-backdrop');
                    if (modalEl.parentNode !== document.body) {
                        document.body.appendChild(modalEl);
                    }
                    modalEl.classList.remove('hide');
                }

                function handleBackupFileSelected(file) {
                    if (!file) {
                        return;
                    }
                    if (file.size > 5 * 1024 * 1024) {
                        toast('Backup file is too large (max 5 MB).');
                        return;
                    }
                    var reader = new FileReader();
                    reader.onload = function () {
                        var parsed = null;
                        try {
                            parsed = JSON.parse(String(reader.result || ''));
                        } catch (eJson) {
                            toast('Selected file is not valid JSON (SF-REQ-740).');
                            return;
                        }
                        openImportPreviewModal(file.name, parsed);
                    };
                    reader.readAsText(file);
                }

                Array.prototype.forEach.call($('#StreamFlixImportScopeChoices').querySelectorAll('[data-import-scope]'), function (sBtn) {
                    sBtn.addEventListener('click', function () {
                        pendingImportScope = sBtn.getAttribute('data-import-scope') === 'layout' ? 'layout' : 'all';
                        Array.prototype.forEach.call($('#StreamFlixImportScopeChoices').querySelectorAll('[data-import-scope]'), function (b) {
                            b.classList.toggle('is-selected', b === sBtn);
                        });
                    });
                });
                $('#StreamFlixImportCancelBtn').addEventListener('click', closeImportPreviewModal);
                $('#StreamFlixImportConfirmBtn').addEventListener('click', function () {
                    if (!pendingImportPayload) {
                        closeImportPreviewModal();
                        return;
                    }
                    var payloadToSend = {};
                    Object.keys(pendingImportPayload).forEach(function (k) {
                        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
                            payloadToSend[k] = pendingImportPayload[k];
                        }
                    });
                    payloadToSend.importScope = pendingImportScope;
                    var scopeLabel = pendingImportScope === 'layout' ? 'Appearance & Home layout' : 'Full configuration backup';
                    closeImportPreviewModal();
                    Dashboard.showLoadingMsg();
                    streamflixApi('POST', 'AdminConfig/Import', payloadToSend).then(function (res) {
                        Dashboard.hideLoadingMsg();
                        if (res && res.adminConfig) {
                            applyAdminConfig(res.adminConfig);
                        }
                        loadProfiles();
                        if (typeof window.__STREAMFLIX_REFRESH_CONFIG__ === 'function') {
                            window.__STREAMFLIX_REFRESH_CONFIG__();
                        }
                        toast(scopeLabel + ' restored successfully.');
                    }).catch(function (err) {
                        Dashboard.hideLoadingMsg();
                        toast((err && err.message) || 'Backup import failed.');
                    });
                });

                $('#StreamFlixImportBackupBtn').addEventListener('click', function () {
                    $('#StreamFlixImportFileInput').value = '';
                    $('#StreamFlixImportFileInput').click();
                });
                var dropZone = $('#StreamFlixBackupDropZone');
                if (dropZone) {
                    dropZone.addEventListener('click', function () {
                        $('#StreamFlixImportFileInput').value = '';
                        $('#StreamFlixImportFileInput').click();
                    });
                    dropZone.addEventListener('keydown', function (ev) {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault();
                            $('#StreamFlixImportFileInput').value = '';
                            $('#StreamFlixImportFileInput').click();
                        }
                    });
                    ['dragenter', 'dragover'].forEach(function (evName) {
                        dropZone.addEventListener(evName, function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            dropZone.classList.add('is-dragover');
                        });
                    });
                    ['dragleave', 'drop'].forEach(function (evName) {
                        dropZone.addEventListener(evName, function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            dropZone.classList.remove('is-dragover');
                        });
                    });
                    dropZone.addEventListener('drop', function (ev) {
                        var dt = ev.dataTransfer;
                        var droppedFile = dt && dt.files && dt.files[0];
                        if (droppedFile) {
                            handleBackupFileSelected(droppedFile);
                        }
                    });
                }
                $('#StreamFlixImportFileInput').addEventListener('change', function () {
                    var file = $('#StreamFlixImportFileInput').files && $('#StreamFlixImportFileInput').files[0];
                    handleBackupFileSelected(file);
                });

                $('#CustomBrandName').addEventListener('input', function () {
                    var val = $('#CustomBrandName').value.trim();
                    $('#StreamFlixConfigLogo').textContent = (val || 'STREAMFLIX').toUpperCase();
                });
                [
                    '#EnableStreamFlixUi',
                    '#EnableGoogleSignIn',
                    '#EnableCustomOidc',
                    '#OidcRequireAllowlist',
                    '#AllowStandardJellyfinLogin',
                    '#AllowAdminFallbackLogin',
                    '#AdminFallbackLanOnly',
                    '#BypassLoginGateOnLan',
                    '#TreatTailscaleAsLocalLan',
                    '#EnableGuestPasses',
                    '#EnableWatchTogether',
                    '#EnableLiveTv',
                    '#EnableHeroTrailerPreview',
                    '#AllowHeroTrailerAudio',
                    '#EnableRichDetailBadges',
                    '#EnableSkipIntro',
                    '#ShowLibrariesInNav',
                    '#ShowHeroAdvanced',
                    '#EnableSeerr'
                ].forEach(function (sel) {
                    $(sel).addEventListener('change', onAuthOrStatusChange);
                });
                $('#ShowLibrariesInNav').addEventListener('change', function () {
                    var wrap = $('#StreamFlixNavLibrariesWrap');
                    if (wrap) {
                        wrap.classList.toggle('hide', !$('#ShowLibrariesInNav').checked);
                    }
                });
                $('#EnableLiveTv').addEventListener('change', function () {
                    if ($('#EnableLiveTv').checked) {
                        var ltvBuiltIn = page.querySelector('input[data-nav-builtin="livetv"]');
                        if (ltvBuiltIn) {
                            ltvBuiltIn.checked = true;
                        }
                    }
                });
                Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                    cb.addEventListener('change', function () {
                        if (!navLibsTouched && selectedNavLibIds.length === 0) {
                            renderNavLibraries();
                        }
                    });
                });

                var CANONICAL_HOME_ROWS = [
                    { id: 'resume', label: 'Continue Watching' },
                    { id: 'nextup', label: 'Next Up' },
                    { id: 'livetv', label: 'Live TV · On Now (when Live TV enabled)' },
                    { id: 'personal', label: 'Top Picks for You' },
                    { id: 'because', label: 'Because You Watched (Dynamic)' },
                    { id: 'top10', label: 'Top 10 Today' },
                    { id: 'mylist', label: 'My List' },
                    { id: 'acclaimed', label: 'Critically Acclaimed' },
                    { id: 'movies', label: 'New Movies' },
                    { id: 'series', label: 'New Shows' },
                    { id: 'gems', label: 'Hidden Gems' },
                    { id: 'collections', label: 'Collections' },
                    { id: 'watchagain', label: 'Watch It Again' }
                ];
                var currentHomeRowOrder = CANONICAL_HOME_ROWS.map(function (r) { return r.id; });
                var currentHomeHiddenMap = {};

                function normalizeAdminHomeRowState(orderList, hiddenList) {
                    var seen = {};
                    var nextOrder = [];
                    (Array.isArray(orderList) ? orderList : []).forEach(function (id) {
                        var clean = String(id || '').trim().toLowerCase();
                        if (!seen[clean] && CANONICAL_HOME_ROWS.some(function (r) { return r.id === clean; })) {
                            seen[clean] = true;
                            nextOrder.push(clean);
                        }
                    });
                    CANONICAL_HOME_ROWS.forEach(function (r) {
                        if (!seen[r.id]) {
                            seen[r.id] = true;
                            nextOrder.push(r.id);
                        }
                    });
                    currentHomeRowOrder = nextOrder;
                    currentHomeHiddenMap = {};
                    (Array.isArray(hiddenList) ? hiddenList : []).forEach(function (id) {
                        var clean = String(id || '').trim().toLowerCase();
                        if (clean) {
                            currentHomeHiddenMap[clean] = true;
                        }
                    });
                }

                function renderHomeRowsEditor() {
                    var host = $('#StreamFlixHomeRowsEditor');
                    if (!host) {
                        return;
                    }
                    var labelMap = {};
                    CANONICAL_HOME_ROWS.forEach(function (r) { labelMap[r.id] = r.label; });
                    host.innerHTML = currentHomeRowOrder.map(function (id, idx) {
                        var checked = !currentHomeHiddenMap[id];
                        return ''
                            + '<div class="bfx-row" data-home-row-id="' + esc(id) + '" style="justify-content:space-between; padding:7px 10px; border-radius:8px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">'
                            + '  <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; font-size:13px; font-weight:600;">'
                            + '    <input type="checkbox" data-home-row-cb="' + esc(id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '    <span>' + esc(labelMap[id] || id) + '</span>'
                            + '  </label>'
                            + '  <div class="bfx-row" style="gap:4px;">'
                            + '    <button type="button" class="bfx-btn bfx-btn-sm" data-home-row-move="-1" data-row-idx="' + idx + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move up">▲</button>'
                            + '    <button type="button" class="bfx-btn bfx-btn-sm" data-home-row-move="1" data-row-idx="' + idx + '"' + (idx === currentHomeRowOrder.length - 1 ? ' disabled' : '') + ' title="Move down">▼</button>'
                            + '  </div>'
                            + '</div>';
                    }).join('');

                    Array.prototype.forEach.call(host.querySelectorAll('input[data-home-row-cb]'), function (cb) {
                        cb.addEventListener('change', function () {
                            var rid = cb.getAttribute('data-home-row-cb');
                            if (rid) {
                                if (cb.checked) {
                                    delete currentHomeHiddenMap[rid];
                                } else {
                                    currentHomeHiddenMap[rid] = true;
                                }
                            }
                        });
                    });
                    Array.prototype.forEach.call(host.querySelectorAll('button[data-home-row-move]'), function (btn) {
                        btn.addEventListener('click', function () {
                            var idx = parseInt(btn.getAttribute('data-row-idx'), 10);
                            var dir = parseInt(btn.getAttribute('data-home-row-move'), 10);
                            var target = idx + dir;
                            if (idx >= 0 && target >= 0 && target < currentHomeRowOrder.length) {
                                var tmp = currentHomeRowOrder[idx];
                                currentHomeRowOrder[idx] = currentHomeRowOrder[target];
                                currentHomeRowOrder[target] = tmp;
                                renderHomeRowsEditor();
                            }
                        });
                    });
                    var isDefaultRows = currentHomeRowOrder.join(',') === CANONICAL_HOME_ROWS.map(function (r) { return r.id; }).join(',')
                        && Object.keys(currentHomeHiddenMap).length === 0;
                    setPill('HomeRowsCustomPill', isDefaultRows ? '' : 'ok', isDefaultRows ? 'Default Order' : 'Customized');
                }

                function getHomeRowOrderForSave() {
                    var defOrder = CANONICAL_HOME_ROWS.map(function (r) { return r.id; });
                    if (currentHomeRowOrder.join(',') === defOrder.join(',')) {
                        return [];
                    }
                    return currentHomeRowOrder.slice();
                }

                function getHomeHiddenRowsForSave() {
                    return CANONICAL_HOME_ROWS
                        .map(function (r) { return r.id; })
                        .filter(function (id) { return Boolean(currentHomeHiddenMap[id]); });
                }

                $('#StreamFlixResetHomeRowsBtn').addEventListener('click', function () {
                    normalizeAdminHomeRowState([], []);
                    renderHomeRowsEditor();
                });

                function renderRedirectUris() {
                    var base = window.location.origin + window.location.pathname.replace(/index\.html$/, '');
                    $('#StreamFlixOriginUri').textContent = window.location.origin;
                    $('#StreamFlixRedirectUri1').textContent = base;
                    $('#StreamFlixRedirectUri2').textContent = base.replace(/\/?$/, '/') + 'index.html';
                    try {
                        $('#StreamFlixOidcCallbackUri').textContent = new URL(ApiClient.getUrl('StreamFlix/Oidc/Callback'), window.location.origin).href;
                    } catch (e) {
                        $('#StreamFlixOidcCallbackUri').textContent = window.location.origin + '/StreamFlix/Oidc/Callback';
                    }
                    try {
                        var apiBaseEl = $('#StreamFlixClientApiBaseUri');
                        if (apiBaseEl) {
                            apiBaseEl.textContent = new URL(ApiClient.getUrl('StreamFlix/Api/v1'), window.location.origin).href;
                        }
                    } catch (eApi) {
                        if ($('#StreamFlixClientApiBaseUri')) {
                            $('#StreamFlixClientApiBaseUri').textContent = window.location.origin + '/StreamFlix/Api/v1';
                        }
                    }
                }

                function loadProfiles() {
                    return streamflixApi('GET', 'PublicConfig').then(function (pub) {
                        applyPublic(pub);
                        ensureClientBundle();
                    }).catch(function () {
                        renderProfiles();
                    });
                }

                function applyAdminConfig(cfg) {
                    $('#EnableStreamFlixUi').checked = cfg.enableStreamFlixUi !== false;
                    $('#CustomBrandName').value = cfg.customBrandName || '';
                    $('#StreamFlixConfigLogo').textContent = ((cfg.customBrandName || '').trim() || 'STREAMFLIX').toUpperCase();
                    syncAccentUi(cfg.customAccentColor || '#E50914');
                    $('#EnableGoogleSignIn').checked = cfg.enableGoogleSignIn !== false;
                    $('#AllowStandardJellyfinLogin').checked = Boolean(cfg.allowStandardJellyfinLogin);
                    $('#AllowAdminFallbackLogin').checked = Boolean(cfg.allowAdminFallbackLogin);
                    $('#AdminFallbackLanOnly').checked = Boolean(cfg.adminFallbackLanOnly);
                    $('#BypassLoginGateOnLan').checked = Boolean(cfg.bypassLoginGateOnLan);
                    $('#TreatTailscaleAsLocalLan').checked = cfg.treatTailscaleAsLocalLan !== false;
                    $('#AutoProvisionJellyfinUsers').checked = cfg.autoProvisionJellyfinUsers !== false;
                    $('#EnableGuestPasses').checked = cfg.enableGuestPasses !== false;
                    selectedGuestPassManagerIds = Array.isArray(cfg.guestPassManagerProfileIds) ? cfg.guestPassManagerProfileIds.slice() : [];
                    guestPassManagersLoaded = true;
                    renderGuestPassManagers();
                    $('#EnableWatchTogether').checked = cfg.enableWatchTogether !== false;
                    $('#EnableLiveTv').checked = Boolean(cfg.enableLiveTv);
                    $('#EnableHeroTrailerPreview').checked = cfg.enableHeroTrailerPreview !== false;
                    var previewDurVal = Number(cfg.heroTrailerPreviewSeconds) || 6;
                    var previewSel = $('#HeroTrailerPreviewSeconds');
                    if (previewSel) {
                        var hasOpt = Array.prototype.some.call(previewSel.options, function (o) { return Number(o.value) === previewDurVal; });
                        if (!hasOpt) {
                            var customOpt = document.createElement('option');
                            customOpt.value = String(previewDurVal);
                            customOpt.textContent = previewDurVal + ' seconds';
                            previewSel.appendChild(customOpt);
                        }
                        previewSel.value = String(previewDurVal);
                    }
                    if ($('#AllowHeroTrailerAudio')) {
                        $('#AllowHeroTrailerAudio').checked = cfg.allowHeroTrailerAudio !== false;
                    }
                    $('#EnableRichDetailBadges').checked = cfg.enableRichDetailBadges !== false;
                    $('#EnableSkipIntro').checked = cfg.enableSkipIntro !== false;
                    $('#EnableHoverVideoPreviews').checked = cfg.enableHoverVideoPreviews !== false;
                    $('#EnableCommandPalette').checked = cfg.enableCommandPalette !== false;
                    $('#EnableCollectionShowcase').checked = cfg.enableCollectionShowcase !== false;
                    $('#EnableMyListTools').checked = cfg.enableMyListTools !== false;
                    $('#EnablePlayerExtras').checked = cfg.enablePlayerExtras !== false;
                    $('#AllowAutoSkipSegments').checked = cfg.allowAutoSkipSegments !== false;
                    $('#EnablePlayerChapterStrip').checked = cfg.enablePlayerChapterStrip !== false;
                    $('#EnableSeerrReadyBadge').checked = cfg.enableSeerrReadyBadge !== false;
                    $('#EnableCustomClientApi').checked = cfg.enableCustomClientApi !== false;
                    $('#ClientApiAllowAuth').checked = cfg.clientApiAllowAuth !== false;
                    $('#ClientApiAllowDiscovery').checked = cfg.clientApiAllowDiscovery !== false;
                    $('#ClientApiAllowSegments').checked = cfg.clientApiAllowSegments !== false;
                    $('#ClientApiAllowProfileSync').checked = cfg.clientApiAllowProfileSync !== false;
                    $('#ClientApiAllowWatchParty').checked = cfg.clientApiAllowWatchParty !== false;
                    $('#ClientApiAllowSeerr').checked = cfg.clientApiAllowSeerr !== false;
                    $('#CustomClientAllowedOrigins').value = (cfg.customClientAllowedOrigins || []).join('\n');
                    var v1Banner = $('#StreamFlixWelcomeV1Banner');
                    if (v1Banner) {
                        v1Banner.classList.toggle('hide', Boolean(cfg.dismissedWelcomeV1Banner));
                    }
                    syncExtrasAndClientApiUi();
                    $('#VisualPreset').value = cfg.visualPreset || 'netflix';
                    $('#CardDensity').value = cfg.cardDensity || 'standard';
                    $('#UiScale').value = cfg.uiScale || 'standard';
                    $('#UiLanguage').value = cfg.uiLanguage || 'auto';
                    normalizeAdminHomeRowState(cfg.homeRowOrder, cfg.homeHiddenRows);
                    renderHomeRowsEditor();
                    var hasCustomHomeRows = (Array.isArray(cfg.homeRowOrder) && cfg.homeRowOrder.length > 0)
                        || (Array.isArray(cfg.homeHiddenRows) && cfg.homeHiddenRows.length > 0);
                    var rowsDet = $('#HomeRowsCollapseDetails');
                    if (rowsDet) {
                        rowsDet.open = hasCustomHomeRows;
                    }
                    setPill('HomeRowsCustomPill', hasCustomHomeRows ? 'ok' : '', hasCustomHomeRows ? 'Customized' : 'Default Order');
                    $('#SessionLifetimeDays').value = cfg.sessionLifetimeDays > 0 ? cfg.sessionLifetimeDays : 30;
                    $('#Top10SelectionMode').value = cfg.top10SelectionMode || 'most_played';
                    $('#HeroSelectionMode').value = cfg.heroSelectionMode || 'recent';
                    var heroType = cfg.heroContentType || 'all';
                    var heroRot = (typeof cfg.heroRotationSeconds === 'number' && cfg.heroRotationSeconds >= 0) ? cfg.heroRotationSeconds : 9;
                    var heroSlides = cfg.heroSlideCount > 0 ? cfg.heroSlideCount : 8;
                    $('#HeroContentType').value = heroType;
                    $('#HeroRotationSeconds').value = heroRot;
                    $('#HeroSlideCount').value = heroSlides;
                    selectedHeroLibIds = Array.isArray(cfg.heroLibraryIds) ? cfg.heroLibraryIds.slice() : [];
                    $('#ShowHeroAdvanced').checked = Boolean(heroType !== 'all' || heroRot !== 9 || heroSlides !== 8 || selectedHeroLibIds.length > 0);
                    renderHeroLibraries();

                    $('#ShowLibrariesInNav').checked = cfg.showLibrariesInNav !== false;
                    selectedNavHiddenBuiltIns = Array.isArray(cfg.navHiddenBuiltIns)
                        ? cfg.navHiddenBuiltIns.map(function (x) { return String(x || '').trim().toLowerCase(); })
                        : [];
                    selectedNavLibIds = Array.isArray(cfg.navLibraryIds) ? cfg.navLibraryIds.slice() : [];
                    navLibsTouched = false;
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                        var bid = String(cb.getAttribute('data-nav-builtin') || '').toLowerCase();
                        cb.checked = selectedNavHiddenBuiltIns.indexOf(bid) === -1;
                    });
                    renderNavLibraries();

                    var gClientId = cfg.googleClientId || '';
                    $('#GoogleClientId').value = gClientId;
                    $('#GoogleClientSecret').value = '';
                    secretState.googleSaved = Boolean(cfg.hasGoogleClientSecret);
                    secretState.googleClear = false;
                    $('#ApprovedGoogleEmails').value = (cfg.approvedGoogleAccounts || []).join('\n');
                    $('#GoogleAdvancedDetails').open = !gClientId;

                    $('#EnableCustomOidc').checked = Boolean(cfg.enableCustomOidc);
                    $('#OidcProviderName').value = cfg.oidcProviderName || '';
                    $('#OidcIssuerUrl').value = cfg.oidcIssuerUrl || '';
                    $('#OidcClientId').value = cfg.oidcClientId || '';
                    $('#OidcClientSecret').value = '';
                    secretState.oidcSaved = Boolean(cfg.hasOidcClientSecret);
                    secretState.oidcClear = false;
                    $('#OidcRequireAllowlist').checked = Boolean(cfg.oidcRequireAllowlist);
                    $('#ApprovedOidcUsers').value = (cfg.approvedOidcUsers || []).join('\n');

                    $('#EnableSeerr').checked = Boolean(cfg.enableSeerr);
                    $('#SeerrUrl').value = cfg.seerrUrl || '';
                    $('#SeerrApiKey').value = '';
                    secretState.seerrSaved = Boolean(cfg.hasSeerrApiKey);
                    secretState.seerrClear = false;
                    $('#SeerrAllowKids').checked = Boolean(cfg.seerrAllowKids);
                    $('#SeerrAllowGuests').checked = Boolean(cfg.seerrAllowGuests);
                    $('#AllowSelfSignedSeerrCerts').checked = Boolean(cfg.allowSelfSignedSeerrCerts);

                    syncEmptyPasswordRemediationUi(cfg.emptyPasswordProfiles);
                    syncSecretUi();
                    onAuthOrStatusChange();
                }

                function buildGitHubErrorRedirectUrl() {
                    var raw = String(($('#StreamFlixErrorSearchInput') && $('#StreamFlixErrorSearchInput').value) || '').trim().toUpperCase();
                    var m = /\b(SF-[A-Z]+-\d{2,3})\b/.exec(raw);
                    return ApiClient.getUrl('StreamFlix/ErrorDocs' + (m ? ('?code=' + encodeURIComponent(m[1])) : ''));
                }

                $('#StreamFlixOpenGitHubErrorsBtn').addEventListener('click', function () {
                    window.open(buildGitHubErrorRedirectUrl(), '_blank', 'noopener,noreferrer');
                });
                $('#StreamFlixErrorSearchInput').addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        window.open(buildGitHubErrorRedirectUrl(), '_blank', 'noopener,noreferrer');
                    }
                });

                $('#StreamFlixCopyServerDiagBtn').addEventListener('click', function () {
                    streamflixApi('GET', 'Admin/HealthCheck').then(function (res) {
                        var lines = [
                            '### StreamFlix Server Health Report',
                            '- **Version:** `' + ((res && res.version) || '1.0.0.0') + '`',
                            '- **Server ABI:** `' + ((res && res.serverAbi) || 'unknown') + '`',
                            '- **Overall Status:** `' + String((res && res.status) || 'ok').toUpperCase() + '`',
                            '- **Summary:** ' + ((res && res.summary) || ''),
                            ''
                        ];
                        ((res && res.checks) || []).forEach(function (c) {
                            lines.push('- `[' + String(c.status || 'ok').toUpperCase() + ']` `' + (c.code || '') + '` **' + (c.label || '') + ':** ' + (c.detail || ''));
                        });
                        var md = lines.join('\n');
                        copyPlainText(md).then(function (ok) {
                            toast(ok ? 'Copied sanitized server diagnostic summary to clipboard.' : 'Diagnostic summary ready.');
                        });
                    }).catch(function (err) {
                        toast((err && err.message) || 'Could not generate server diagnostic summary.');
                    });
                });

                // Guided 60-Second Setup Wizard (v1.0)
                var wizardModalOpen = false;
                var wizardAutoPrompted = false;
                var wizardStep = 0;
                var wizardState = {
                    brandName: '',
                    accentColor: '#E50914',
                    visualPreset: 'netflix',
                    cardDensity: 'standard',
                    uiScale: 'standard',
                    uiLanguage: 'auto',
                    authMode: 'jellyfin',
                    lanBypass: false,
                    autoProvisionUsers: true,
                    createKidsProfile: false,
                    enableSkipIntro: true,
                    enableWatchTogether: true,
                    enableGuestPasses: true,
                    enableCustomClientApi: true,
                    seerrUrl: ''
                };

                function closeSetupWizard(markSkipped) {
                    wizardModalOpen = false;
                    var m = $('#StreamFlixSetupWizardModal');
                    if (m) {
                        m.classList.add('hide');
                        if (m.parentNode !== page) {
                            page.appendChild(m);
                        }
                    }
                    if (markSkipped) {
                        saveAdminConfigPayload({ setupWizardCompleted: true }, true);
                    }
                }

                function initWizardStateFromForm() {
                    wizardState.brandName = ($('#CustomBrandName').value || '').trim();
                    wizardState.accentColor = safeHexColor($('#CustomAccentColor').value || '#E50914');
                    wizardState.visualPreset = $('#VisualPreset').value || 'netflix';
                    wizardState.cardDensity = $('#CardDensity').value || 'standard';
                    wizardState.uiScale = $('#UiScale').value || 'standard';
                    wizardState.uiLanguage = $('#UiLanguage').value || 'auto';
                    if ($('#EnableCustomOidc').checked && $('#OidcIssuerUrl').value.trim()) {
                        wizardState.authMode = 'oidc';
                    } else if ($('#EnableGoogleSignIn').checked && $('#GoogleClientId').value.trim() && !$('#AllowStandardJellyfinLogin').checked) {
                        wizardState.authMode = 'google';
                    } else if ($('#AllowStandardJellyfinLogin').checked && $('#EnableGoogleSignIn').checked && $('#GoogleClientId').value.trim()) {
                        wizardState.authMode = 'hybrid';
                    } else {
                        wizardState.authMode = 'jellyfin';
                    }
                    wizardState.lanBypass = Boolean($('#BypassLoginGateOnLan').checked);
                    wizardState.autoProvisionUsers = Boolean($('#AutoProvisionJellyfinUsers').checked);
                    wizardState.createKidsProfile = !profiles.some(function (p) { return Boolean(p && p.isKids); });
                    wizardState.enableSkipIntro = Boolean($('#EnableSkipIntro').checked);
                    wizardState.enableWatchTogether = Boolean($('#EnableWatchTogether').checked);
                    wizardState.enableGuestPasses = Boolean($('#EnableGuestPasses').checked);
                    wizardState.enableCustomClientApi = Boolean($('#EnableCustomClientApi').checked);
                    wizardState.seerrUrl = ($('#SeerrUrl').value || '').trim();
                }

                function renderSetupWizardStep() {
                    $('#StreamFlixWizardStepBadge').textContent = 'Step ' + (wizardStep + 1) + ' of 4';
                    Array.prototype.forEach.call($('#StreamFlixWizardProgress').children, function (dot, idx) {
                        dot.classList.toggle('is-done', idx < wizardStep);
                        dot.classList.toggle('is-active', idx === wizardStep);
                    });
                    $('#StreamFlixWizardPrevBtn').style.visibility = wizardStep === 0 ? 'hidden' : 'visible';
                    $('#StreamFlixWizardNextBtn').textContent = wizardStep === 3 ? '✓ Finish & Launch StreamFlix' : 'Next →';

                    var body = $('#StreamFlixWizardBody');
                    if (wizardStep === 0) {
                        $('#StreamFlixWizardTitle').textContent = '1. Brand & Visual Theme';
                        $('#StreamFlixWizardSub').textContent = 'Pick your streaming brand wordmark, accent color, and default cinema look.';
                        var accents = ['#E50914', '#2563EB', '#7C3AED', '#059669', '#D97706', '#EC4899'];
                        var presets = [
                            { id: 'netflix', name: 'Netflix Classic', desc: '#141414 cinema dark' },
                            { id: 'oled', name: 'OLED Pure Black', desc: 'True #000000 pitch black' },
                            { id: 'glass', name: 'Cinema Glass', desc: 'Frosted sapphire glow' },
                            { id: 'midnight', name: 'Prime Midnight', desc: 'Deep slate theater' }
                        ];
                        body.innerHTML = ''
                            + '<div class="inputContainer" style="margin:0 0 12px;">'
                            + '  <label class="inputLabel inputLabelUnfocused" for="WizBrandName">Brand wordmark (leave empty for STREAMFLIX)</label>'
                            + '  <input id="WizBrandName" type="text" maxlength="32" is="emby-input" placeholder="STREAMFLIX" value="' + esc(wizardState.brandName) + '" style="width:100%;" />'
                            + '</div>'
                            + '<div style="margin:0 0 12px;">'
                            + '  <div class="inputLabel" style="margin-bottom:6px;">Accent color</div>'
                            + '  <div class="bfx-accent-presets">'
                            + accents.map(function (hx) {
                                var sel = hx.toLowerCase() === wizardState.accentColor.toLowerCase() ? ' is-selected' : '';
                                return '<button type="button" class="bfx-accent-swatch' + sel + '" data-wiz-accent="' + hx + '" style="background:' + hx + ';" title="' + hx + '"></button>';
                            }).join('')
                            + '  </div>'
                            + '</div>'
                            + '<div class="inputLabel" style="margin-bottom:6px;">Default Visual Theme (profiles can customize their own later)</div>'
                            + '<div class="bfx-wiz-choice-grid">'
                            + presets.map(function (pr) {
                                var sel = pr.id === wizardState.visualPreset ? ' is-selected' : '';
                                return '<button type="button" class="bfx-wiz-choice' + sel + '" data-wiz-preset="' + pr.id + '"><strong>' + esc(pr.name) + '</strong><small>' + esc(pr.desc) + '</small></button>';
                            }).join('')
                            + '</div>'
                            + '<div class="inputLabel" style="margin:12px 0 6px;">Default UI Size</div>'
                            + '<div class="bfx-wiz-choice-grid">'
                            + '<button type="button" class="bfx-wiz-choice' + (wizardState.uiScale !== 'large' ? ' is-selected' : '') + '" data-wiz-uiscale="standard"><strong>Standard</strong><small>Balanced cinema scale</small></button>'
                            + '<button type="button" class="bfx-wiz-choice' + (wizardState.uiScale === 'large' ? ' is-selected' : '') + '" data-wiz-uiscale="large"><strong>Large</strong><small>Bigger text, buttons &amp; cards</small></button>'
                            + '</div>';
                        body.querySelector('#WizBrandName').addEventListener('input', function (e) {
                            wizardState.brandName = e.target.value;
                        });
                        Array.prototype.forEach.call(body.querySelectorAll('[data-wiz-accent]'), function (sw) {
                            sw.addEventListener('click', function () {
                                wizardState.accentColor = sw.getAttribute('data-wiz-accent');
                                renderSetupWizardStep();
                            });
                        });
                        Array.prototype.forEach.call(body.querySelectorAll('[data-wiz-preset]'), function (pb) {
                            pb.addEventListener('click', function () {
                                wizardState.visualPreset = pb.getAttribute('data-wiz-preset');
                                renderSetupWizardStep();
                            });
                        });
                        Array.prototype.forEach.call(body.querySelectorAll('[data-wiz-uiscale]'), function (sb) {
                            sb.addEventListener('click', function () {
                                wizardState.uiScale = sb.getAttribute('data-wiz-uiscale') === 'large' ? 'large' : 'standard';
                                renderSetupWizardStep();
                            });
                        });
                    } else if (wizardStep === 1) {
                        $('#StreamFlixWizardTitle').textContent = '2. Household Sign-In Mode';
                        $('#StreamFlixWizardSub').textContent = 'Choose how household members unlock "Who\'s watching?" before selecting a profile.';
                        var modes = [
                            { id: 'jellyfin', name: 'Jellyfin Username & Password', desc: 'Zero external keys needed — works immediately with your Jellyfin users.' },
                            { id: 'hybrid', name: 'Hybrid (SSO + Jellyfin Login)', desc: 'Show Google / OIDC buttons alongside standard Jellyfin login.' },
                            { id: 'google', name: 'Google Sign-In Only', desc: 'Require approved Google accounts (configure Client ID in Sign-In & SSO).' },
                            { id: 'oidc', name: 'Custom OIDC SSO', desc: 'Authentik, Authelia, Pocket ID, or Keycloak (configure in Sign-In & SSO).' }
                        ];
                        body.innerHTML = ''
                            + '<div class="bfx-wiz-choice-grid">'
                            + modes.map(function (m) {
                                var sel = m.id === wizardState.authMode ? ' is-selected' : '';
                                return '<button type="button" class="bfx-wiz-choice' + sel + '" data-wiz-auth="' + m.id + '"><strong>' + esc(m.name) + '</strong><small>' + esc(m.desc) + '</small></button>';
                            }).join('')
                            + '</div>'
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-top:12px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizLanBypass"' + (wizardState.lanBypass ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Bypass Sign-In Gate on Home Network (LAN &amp; Tailscale)</div><div style="font-size:.8em; opacity:.7;">Jump straight to "Who\'s watching?" at home while keeping PINs and remote login active.</div></div>'
                            + '</label>';
                        Array.prototype.forEach.call(body.querySelectorAll('[data-wiz-auth]'), function (ab) {
                            ab.addEventListener('click', function () {
                                wizardState.authMode = ab.getAttribute('data-wiz-auth');
                                renderSetupWizardStep();
                            });
                        });
                        body.querySelector('#WizLanBypass').addEventListener('change', function (e) {
                            wizardState.lanBypass = e.target.checked;
                        });
                    } else if (wizardStep === 2) {
                        $('#StreamFlixWizardTitle').textContent = '3. Household Profiles & Kids Mode';
                        $('#StreamFlixWizardSub').textContent = 'Every StreamFlix profile maps to its own Jellyfin user so watch history and My List never mix.';
                        var hasKids = profiles.some(function (p) { return Boolean(p && p.isKids); });
                        body.innerHTML = ''
                            + '<div class="bfx-callout ok" style="margin:0 0 12px;">Currently configured: <strong>' + profiles.length + ' household profile(s)</strong>. You can add, PIN-lock, or reorder profiles anytime in <em>Manage Profiles</em>.</div>'
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-bottom:10px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizAutoProv"' + (wizardState.autoProvisionUsers ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Automatically create dedicated Jellyfin users for new profiles</div><div style="font-size:.8em; opacity:.7;">Recommended — keeps Continue Watching, Next Up, and parental limits separate.</div></div>'
                            + '</label>'
                            + (!hasKids
                                ? ('<label style="display:flex; align-items:flex-start; gap:9px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                                    + '  <input type="checkbox" id="WizCreateKids"' + (wizardState.createKidsProfile ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                                    + '  <div><div style="font-weight:700; font-size:.9em;">Create a dedicated Kids Profile (PG / TV-Y7)</div><div style="font-size:.8em; opacity:.7;">Adds a family-safe Kids World profile with Kids Exit Lock enabled.</div></div>'
                                    + '</label>')
                                : '');
                        body.querySelector('#WizAutoProv').addEventListener('change', function (e) {
                            wizardState.autoProvisionUsers = e.target.checked;
                        });
                        var ck = body.querySelector('#WizCreateKids');
                        if (ck) {
                            ck.addEventListener('change', function (e) {
                                wizardState.createKidsProfile = e.target.checked;
                            });
                        }
                    } else {
                        $('#StreamFlixWizardTitle').textContent = '4. Playback Extras & Launch';
                        $('#StreamFlixWizardSub').textContent = 'Enable StreamFlix\'s cinema playback features and finish your 1.0 setup.';
                        body.innerHTML = ''
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-bottom:9px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizSkipIntro"' + (wizardState.enableSkipIntro ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Skip Intro &amp; Exact-Credits Next Episode</div><div style="font-size:.8em; opacity:.7;">Uses Jellyfin MediaSegments, Intro Skipper, and MKV chapters automatically.</div></div>'
                            + '</label>'
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-bottom:9px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizWatchParty"' + (wizardState.enableWatchTogether ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Watch Together Synced Rooms</div><div style="font-size:.8em; opacity:.7;">Host real-time synced movie nights with 1-click room links.</div></div>'
                            + '</label>'
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-bottom:9px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizGuestPass"' + (wizardState.enableGuestPasses ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Temporary QR Guest Passes</div><div style="font-size:.8em; opacity:.7;">Issue time-limited, revocable guest links locked to a viewer profile.</div></div>'
                            + '</label>'
                            + '<label style="display:flex; align-items:flex-start; gap:9px; margin-bottom:11px; padding:10px 12px; border-radius:9px; background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1); cursor:pointer;">'
                            + '  <input type="checkbox" id="WizClientApi"' + (wizardState.enableCustomClientApi ? ' checked' : '') + ' style="accent-color:#E50914; margin-top:3px;" />'
                            + '  <div><div style="font-weight:700; font-size:.9em;">Custom Client &amp; Third-Party App API (<code>/StreamFlix/Api/v1</code>)</div><div style="font-size:.8em; opacity:.7;">Allow native TV, mobile &amp; desktop apps to connect — uncheck to disable external API endpoints.</div></div>'
                            + '</label>'
                            + '<div class="inputContainer" style="margin:0;">'
                            + '  <label class="inputLabel inputLabelUnfocused" for="WizSeerrUrl">Optional Seerr / Jellyseerr URL (can add API key later)</label>'
                            + '  <input id="WizSeerrUrl" type="text" is="emby-input" placeholder="http://localhost:5055" value="' + esc(wizardState.seerrUrl) + '" style="width:100%;" />'
                            + '</div>';
                        body.querySelector('#WizSkipIntro').addEventListener('change', function (e) { wizardState.enableSkipIntro = e.target.checked; });
                        body.querySelector('#WizWatchParty').addEventListener('change', function (e) { wizardState.enableWatchTogether = e.target.checked; });
                        body.querySelector('#WizGuestPass').addEventListener('change', function (e) { wizardState.enableGuestPasses = e.target.checked; });
                        body.querySelector('#WizClientApi').addEventListener('change', function (e) { wizardState.enableCustomClientApi = e.target.checked; });
                        body.querySelector('#WizSeerrUrl').addEventListener('input', function (e) { wizardState.seerrUrl = e.target.value; });
                    }
                }

                function openSetupWizard() {
                    initWizardStateFromForm();
                    wizardStep = 0;
                    wizardModalOpen = true;
                    var modal = $('#StreamFlixSetupWizardModal');
                    if (modal) {
                        modal.classList.add('bfx-portal-backdrop');
                        if (modal.parentNode !== document.body) {
                            document.body.appendChild(modal);
                        }
                        modal.classList.remove('hide');
                        renderSetupWizardStep();
                    }
                }

                function parseOriginLines(text) {
                    return String(text || '')
                        .split(/[\r\n,;]+/)
                        .map(function (s) { return s.trim(); })
                        .filter(Boolean);
                }

                function syncExtrasAndClientApiUi() {
                    var extraIds = [
                        '#EnableHoverVideoPreviews', '#EnableCommandPalette', '#EnableCollectionShowcase',
                        '#EnableMyListTools', '#EnablePlayerExtras', '#AllowAutoSkipSegments', '#EnablePlayerChapterStrip'
                    ];
                    var enCount = extraIds.filter(function (sel) { return Boolean($(sel) && $(sel).checked); }).length;
                    setPill('ExtrasSummaryPill', enCount > 0 ? 'ok' : '', enCount + ' / ' + extraIds.length + ' Enabled');

                    var apiOn = Boolean($('#EnableCustomClientApi') && $('#EnableCustomClientApi').checked);
                    setPill('ClientApiSectionPill', apiOn ? 'ok' : '', apiOn ? 'Enabled' : 'Disabled');
                    setPill('AuthClientApiCardPill', apiOn ? 'ok' : '', apiOn ? 'Enabled' : 'Disabled');
                    var mirrorCb = $('#AuthMirrorEnableCustomClientApi');
                    if (mirrorCb && mirrorCb.checked !== apiOn) {
                        mirrorCb.checked = apiOn;
                    }
                    var apiBody = $('#ClientApiConfigBody');
                    if (apiBody) {
                        apiBody.classList.toggle('hide', !apiOn);
                    }
                    var apiDisabledHint = $('#ClientApiDisabledHint');
                    if (apiDisabledHint) {
                        apiDisabledHint.classList.toggle('hide', apiOn);
                    }
                    var scopeIds = [
                        '#ClientApiAllowAuth', '#ClientApiAllowSegments', '#ClientApiAllowDiscovery',
                        '#ClientApiAllowProfileSync', '#ClientApiAllowWatchParty', '#ClientApiAllowSeerr'
                    ];
                    var scCount = scopeIds.filter(function (sel) { return Boolean($(sel) && $(sel).checked); }).length;
                    setPill('ClientApiScopesPill', scCount > 0 ? 'ok' : '', scCount + ' / ' + scopeIds.length + ' Scopes');
                }

                [
                    '#EnableHoverVideoPreviews', '#EnableCommandPalette', '#EnableCollectionShowcase',
                    '#EnableMyListTools', '#EnablePlayerExtras', '#AllowAutoSkipSegments', '#EnablePlayerChapterStrip',
                    '#EnableCustomClientApi', '#ClientApiAllowAuth', '#ClientApiAllowSegments', '#ClientApiAllowDiscovery',
                    '#ClientApiAllowProfileSync', '#ClientApiAllowWatchParty', '#ClientApiAllowSeerr'
                ].forEach(function (sel) {
                    var el = $(sel);
                    if (el) {
                        el.addEventListener('change', syncExtrasAndClientApiUi);
                    }
                });

                if ($('#StreamFlixDismissV1BannerBtn')) {
                    $('#StreamFlixDismissV1BannerBtn').addEventListener('click', function () {
                        var b = $('#StreamFlixWelcomeV1Banner');
                        if (b) { b.classList.add('hide'); }
                        saveAdminConfigPayload({ dismissedWelcomeV1Banner: true }, true).catch(function () {});
                    });
                }
                if ($('#AuthMirrorEnableCustomClientApi')) {
                    $('#AuthMirrorEnableCustomClientApi').addEventListener('change', function (e) {
                        if ($('#EnableCustomClientApi')) {
                            $('#EnableCustomClientApi').checked = Boolean(e.target.checked);
                        }
                        syncExtrasAndClientApiUi();
                    });
                }
                if ($('#AuthJumpClientApiScopesBtn')) {
                    $('#AuthJumpClientApiScopesBtn').addEventListener('click', function () {
                        setConfigTab('features');
                        var sec = $('#StreamFlixClientApiSection');
                        if (sec && sec.scrollIntoView) { sec.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
                    });
                }
                if ($('#StreamFlixJumpClientApiBtn')) {
                    $('#StreamFlixJumpClientApiBtn').addEventListener('click', function () {
                        setConfigTab('features');
                        var sec = $('#StreamFlixClientApiSection');
                        if (sec && sec.scrollIntoView) { sec.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
                    });
                }

                var activeProxyKind = 'nginx';
                function buildProxySnippet(kind) {
                    var host = window.location.hostname || 'media.example.com';
                    var sub = '';
                    try {
                        var u = new URL(ApiClient.getUrl('StreamFlix/PublicConfig'), window.location.origin);
                        var idx = u.pathname.indexOf('/StreamFlix/');
                        sub = idx > 0 ? u.pathname.slice(0, idx) : '';
                    } catch (e) {}
                    var pathPrefix = sub || '';
                    if (kind === 'caddy') {
                        return host + ' {\n'
                            + '    encode zstd gzip\n'
                            + (pathPrefix
                                ? ('    handle ' + pathPrefix + '* {\n        reverse_proxy 127.0.0.1:8096\n    }\n')
                                : '    reverse_proxy 127.0.0.1:8096\n')
                            + '    header {\n'
                            + '        Strict-Transport-Security "max-age=31536000; includeSubDomains"\n'
                            + '        X-Content-Type-Options "nosniff"\n'
                            + '        Referrer-Policy "strict-origin-when-cross-origin"\n'
                            + '        # Omit X-Frame-Options DENY/SAMEORIGIN so LG webOS / Tizen TV iframe apps load over HTTPS\n'
                            + '    }\n'
                            + '}';
                    }
                    if (kind === 'traefik') {
                        return 'http:\n'
                            + '  routers:\n'
                            + '    jellyfin-streamflix:\n'
                            + '      rule: "Host(`' + host + '`)' + (pathPrefix ? (' && PathPrefix(`' + pathPrefix + '`)') : '') + '"\n'
                            + '      entryPoints: [websecure]\n'
                            + '      tls:\n'
                            + '        certResolver: letsencrypt\n'
                            + '      service: jellyfin-svc\n'
                            + '  services:\n'
                            + '    jellyfin-svc:\n'
                            + '      loadBalancer:\n'
                            + '        servers:\n'
                            + '          - url: "http://127.0.0.1:8096"';
                    }
                    if (kind === 'fail2ban') {
                        return '# /etc/fail2ban/filter.d/jellyfin-streamflix.conf\n'
                            + '[Definition]\n'
                            + 'failregex = ^.*Authentication request for .* has been denied \\(IP: "<HOST>"\\)\\..*$\n'
                            + '            ^.*StreamFlix.*(?:rate.?limit|invalid_pin|SF-PIN-312|SF-AUTH-102).*<HOST>.*$\n'
                            + 'ignoreregex =\n\n'
                            + '# /etc/fail2ban/jail.d/jellyfin-streamflix.local\n'
                            + '[jellyfin-streamflix]\n'
                            + 'enabled  = true\n'
                            + 'port     = http,https\n'
                            + 'filter   = jellyfin-streamflix\n'
                            + 'logpath  = /var/log/jellyfin/log_*.log\n'
                            + 'maxretry = 6\n'
                            + 'findtime = 600\n'
                            + 'bantime  = 1800';
                    }
                    var loc = pathPrefix || '/';
                    var wsLoc = (pathPrefix || '') + '/socket';
                    return 'server {\n'
                        + '    listen 443 ssl http2;\n'
                        + '    server_name ' + host + ';\n\n'
                        + '    client_max_body_size 20M;\n'
                        + '    add_header X-Content-Type-Options "nosniff" always;\n'
                        + '    add_header Referrer-Policy "strict-origin-when-cross-origin" always;\n'
                        + '    # Omit X-Frame-Options DENY/SAMEORIGIN so LG webOS / Tizen TV iframe apps load over HTTPS\n\n'
                        + '    location ' + loc + ' {\n'
                        + '        proxy_pass http://127.0.0.1:8096' + pathPrefix + ';\n'
                        + '        proxy_set_header Host $host;\n'
                        + '        proxy_set_header X-Real-IP $remote_addr;\n'
                        + '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
                        + '        proxy_set_header X-Forwarded-Proto $scheme;\n'
                        + '        proxy_set_header X-Forwarded-Host $http_host;\n'
                        + '        proxy_buffering off;\n'
                        + '    }\n\n'
                        + '    location ' + wsLoc + ' {\n'
                        + '        proxy_pass http://127.0.0.1:8096' + wsLoc + ';\n'
                        + '        proxy_http_version 1.1;\n'
                        + '        proxy_set_header Upgrade $http_upgrade;\n'
                        + '        proxy_set_header Connection "upgrade";\n'
                        + '        proxy_set_header Host $host;\n'
                        + '        proxy_set_header X-Real-IP $remote_addr;\n'
                        + '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n'
                        + '        proxy_set_header X-Forwarded-Proto $scheme;\n'
                        + '    }\n'
                        + '}';
                }

                function openProxyGenModal() {
                    var m = $('#StreamFlixProxyGenModal');
                    if (!m) { return; }
                    m.classList.add('bfx-portal-backdrop');
                    if (m.parentNode !== document.body) { document.body.appendChild(m); }
                    $('#StreamFlixProxyGenCode').textContent = buildProxySnippet(activeProxyKind);
                    m.classList.remove('hide');
                }
                function closeProxyGenModal() {
                    var m = $('#StreamFlixProxyGenModal');
                    if (m) {
                        m.classList.add('hide');
                        if (m.parentNode !== page) { page.appendChild(m); }
                    }
                }
                if ($('#StreamFlixOpenProxyGenBtn')) {
                    $('#StreamFlixOpenProxyGenBtn').addEventListener('click', openProxyGenModal);
                }
                if ($('#StreamFlixJumpProxyWizardBtn')) {
                    $('#StreamFlixJumpProxyWizardBtn').addEventListener('click', function () {
                        setConfigTab('system');
                        openProxyGenModal();
                    });
                }
                if ($('#StreamFlixProxyGenCloseBtn')) {
                    $('#StreamFlixProxyGenCloseBtn').addEventListener('click', closeProxyGenModal);
                }
                if ($('#StreamFlixProxyGenCopyBtn')) {
                    $('#StreamFlixProxyGenCopyBtn').addEventListener('click', function () {
                        copyPlainText($('#StreamFlixProxyGenCode').textContent || '').then(function (ok) {
                            toast(ok ? 'Copied configuration snippet to clipboard.' : 'Snippet ready to copy.');
                        });
                    });
                }
                if ($('#StreamFlixProxyGenTabs')) {
                    Array.prototype.forEach.call($('#StreamFlixProxyGenTabs').querySelectorAll('[data-proxy-kind]'), function (tb) {
                        tb.addEventListener('click', function () {
                            activeProxyKind = tb.getAttribute('data-proxy-kind') || 'nginx';
                            Array.prototype.forEach.call($('#StreamFlixProxyGenTabs').querySelectorAll('[data-proxy-kind]'), function (b) {
                                b.classList.toggle('bfx-btn-red', b === tb);
                            });
                            $('#StreamFlixProxyGenCode').textContent = buildProxySnippet(activeProxyKind);
                        });
                    });
                }

                function buildAdminPayloadFromForm(overrides) {
                    var days = parseInt($('#SessionLifetimeDays').value, 10);
                    if (!(days >= 1 && days <= 365)) { days = 30; }
                    var heroSecs = parseInt($('#HeroRotationSeconds').value, 10);
                    if (isNaN(heroSecs) || heroSecs < 0 || heroSecs > 120) { heroSecs = 9; }
                    var heroSlides = parseInt($('#HeroSlideCount').value, 10);
                    if (isNaN(heroSlides) || heroSlides < 1 || heroSlides > 15) { heroSlides = 8; }
                    var googleSecretTyped = $('#GoogleClientSecret').value.trim();
                    var oidcSecretTyped = $('#OidcClientSecret').value.trim();
                    var seerrKeyTyped = $('#SeerrApiKey').value.trim();
                    var base = {
                        enableStreamFlixUi: $('#EnableStreamFlixUi').checked,
                        customBrandName: $('#CustomBrandName').value.trim().slice(0, 32),
                        customAccentColor: safeHexColor($('#CustomAccentColor').value),
                        requireGoogleAuth: true,
                        enableGoogleSignIn: $('#EnableGoogleSignIn').checked,
                        allowStandardJellyfinLogin: $('#AllowStandardJellyfinLogin').checked,
                        allowAdminFallbackLogin: $('#AllowAdminFallbackLogin').checked,
                        adminFallbackLanOnly: $('#AdminFallbackLanOnly').checked,
                        bypassLoginGateOnLan: $('#BypassLoginGateOnLan').checked,
                        treatTailscaleAsLocalLan: $('#TreatTailscaleAsLocalLan').checked,
                        autoProvisionJellyfinUsers: $('#AutoProvisionJellyfinUsers').checked,
                        enableGuestPasses: $('#EnableGuestPasses').checked,
                        guestPassManagerProfileIds: getCheckedGuestPassManagerIds(),
                        enableWatchTogether: $('#EnableWatchTogether').checked,
                        enableLiveTv: $('#EnableLiveTv').checked,
                        googleClientId: $('#GoogleClientId').value.trim(),
                        googleClientSecret: googleSecretTyped || '__KEEP__',
                        clearGoogleClientSecret: Boolean(secretState.googleClear && !googleSecretTyped),
                        approvedGoogleAccounts: parseEmails($('#ApprovedGoogleEmails').value),
                        sessionLifetimeDays: days,
                        top10SelectionMode: $('#Top10SelectionMode').value || 'most_played',
                        heroRotationSeconds: heroSecs,
                        heroSlideCount: heroSlides,
                        heroSelectionMode: $('#HeroSelectionMode').value || 'recent',
                        heroContentType: $('#HeroContentType').value || 'all',
                        heroLibraryIds: getCheckedHeroLibraryIds(),
                        enableHeroTrailerPreview: $('#EnableHeroTrailerPreview').checked,
                        heroTrailerPreviewSeconds: Math.max(3, Math.min(30, parseInt($('#HeroTrailerPreviewSeconds').value, 10) || 6)),
                        allowHeroTrailerAudio: $('#AllowHeroTrailerAudio').checked,
                        enableRichDetailBadges: $('#EnableRichDetailBadges').checked,
                        enableSkipIntro: $('#EnableSkipIntro').checked,
                        enableHoverVideoPreviews: $('#EnableHoverVideoPreviews').checked,
                        enableCommandPalette: $('#EnableCommandPalette').checked,
                        enableCollectionShowcase: $('#EnableCollectionShowcase').checked,
                        enableMyListTools: $('#EnableMyListTools').checked,
                        enablePlayerExtras: $('#EnablePlayerExtras').checked,
                        allowAutoSkipSegments: $('#AllowAutoSkipSegments').checked,
                        enablePlayerChapterStrip: $('#EnablePlayerChapterStrip').checked,
                        enableSeerrReadyBadge: $('#EnableSeerrReadyBadge').checked,
                        enableCustomClientApi: $('#EnableCustomClientApi').checked,
                        clientApiAllowAuth: $('#ClientApiAllowAuth').checked,
                        clientApiAllowDiscovery: $('#ClientApiAllowDiscovery').checked,
                        clientApiAllowSegments: $('#ClientApiAllowSegments').checked,
                        clientApiAllowProfileSync: $('#ClientApiAllowProfileSync').checked,
                        clientApiAllowWatchParty: $('#ClientApiAllowWatchParty').checked,
                        clientApiAllowSeerr: $('#ClientApiAllowSeerr').checked,
                        customClientAllowedOrigins: parseOriginLines($('#CustomClientAllowedOrigins').value),
                        visualPreset: $('#VisualPreset').value || 'netflix',
                        cardDensity: $('#CardDensity').value || 'standard',
                        uiScale: $('#UiScale').value || 'standard',
                        uiLanguage: $('#UiLanguage').value || 'auto',
                        homeRowOrder: getHomeRowOrderForSave(),
                        homeHiddenRows: getHomeHiddenRowsForSave(),
                        showLibrariesInNav: $('#ShowLibrariesInNav').checked,
                        navHiddenBuiltIns: getUncheckedNavBuiltIns(),
                        navLibraryIds: getConfiguredNavLibraryIdsForSave(),
                        enableCustomOidc: $('#EnableCustomOidc').checked,
                        oidcProviderName: $('#OidcProviderName').value.trim().slice(0, 32),
                        oidcIssuerUrl: $('#OidcIssuerUrl').value.trim(),
                        oidcClientId: $('#OidcClientId').value.trim(),
                        oidcClientSecret: oidcSecretTyped || '__KEEP__',
                        clearOidcClientSecret: Boolean(secretState.oidcClear && !oidcSecretTyped),
                        oidcRequireAllowlist: $('#OidcRequireAllowlist').checked,
                        approvedOidcUsers: parseOidcUsers($('#ApprovedOidcUsers').value),
                        enableSeerr: $('#EnableSeerr').checked,
                        seerrUrl: $('#SeerrUrl').value.trim(),
                        seerrApiKey: seerrKeyTyped || '__KEEP__',
                        clearSeerrApiKey: Boolean(secretState.seerrClear && !seerrKeyTyped),
                        seerrAllowKids: $('#SeerrAllowKids').checked,
                        seerrAllowGuests: $('#SeerrAllowGuests').checked,
                        allowSelfSignedSeerrCerts: $('#AllowSelfSignedSeerrCerts').checked,
                        setupWizardCompleted: true
                    };
                    if (overrides) {
                        Object.keys(overrides).forEach(function (k) { base[k] = overrides[k]; });
                    }
                    return base;
                }

                function saveAdminConfigPayload(overrides, silent) {
                    var payload = buildAdminPayloadFromForm(overrides);
                    return streamflixApi('POST', 'AdminConfig', payload).then(function (saved) {
                        applyAdminConfig(saved || payload);
                        if (!silent) {
                            toast('Setup saved.');
                        }
                        loadProfiles();
                        if (typeof window.__STREAMFLIX_REFRESH_CONFIG__ === 'function') {
                            window.__STREAMFLIX_REFRESH_CONFIG__();
                        }
                        return saved;
                    });
                }

                $('#StreamFlixOpenWizardBtn').addEventListener('click', openSetupWizard);
                $('#StreamFlixWizardDismissBtn').addEventListener('click', function () { closeSetupWizard(true); });
                $('#StreamFlixWizardPrevBtn').addEventListener('click', function () {
                    if (wizardStep > 0) {
                        wizardStep--;
                        renderSetupWizardStep();
                    }
                });
                $('#StreamFlixWizardNextBtn').addEventListener('click', function () {
                    if (wizardStep < 3) {
                        wizardStep++;
                        renderSetupWizardStep();
                        return;
                    }
                    $('#CustomBrandName').value = wizardState.brandName.trim().slice(0, 32);
                    syncAccentUi(wizardState.accentColor);
                    $('#VisualPreset').value = wizardState.visualPreset;
                    $('#CardDensity').value = wizardState.cardDensity;
                    $('#UiScale').value = wizardState.uiScale || 'standard';
                    $('#UiLanguage').value = wizardState.uiLanguage || 'auto';
                    $('#AllowStandardJellyfinLogin').checked = (wizardState.authMode === 'jellyfin' || wizardState.authMode === 'hybrid');
                    $('#EnableGoogleSignIn').checked = (wizardState.authMode === 'google' || wizardState.authMode === 'hybrid');
                    if (wizardState.authMode === 'oidc') {
                        $('#EnableCustomOidc').checked = true;
                    }
                    $('#BypassLoginGateOnLan').checked = wizardState.lanBypass;
                    $('#AutoProvisionJellyfinUsers').checked = wizardState.autoProvisionUsers;
                    $('#EnableSkipIntro').checked = wizardState.enableSkipIntro;
                    $('#EnableWatchTogether').checked = wizardState.enableWatchTogether;
                    $('#EnableGuestPasses').checked = wizardState.enableGuestPasses;
                    $('#EnableCustomClientApi').checked = wizardState.enableCustomClientApi;
                    syncExtrasAndClientApiUi();
                    if (wizardState.seerrUrl.trim()) {
                        $('#SeerrUrl').value = wizardState.seerrUrl.trim();
                        $('#EnableSeerr').checked = true;
                    }
                    Dashboard.showLoadingMsg();
                    var hasExistingKids = profiles.some(function (p) { return Boolean(p && p.isKids); });
                    var kidsPromise = (wizardState.createKidsProfile && !hasExistingKids)
                        ? streamflixApi('POST', 'Profiles', {
                            name: 'Kids',
                            avatarEmoji: '🦁',
                            avatarColorHex: '#00ACC1',
                            isKids: true,
                            kidsExitPinRequired: true,
                            maturityRating: 'Older Kids (TV-Y7 / PG)',
                            autoplayNextEpisode: true,
                            autoplayPreviews: false
                        }).catch(function () { return null; })
                        : Promise.resolve(null);

                    saveAdminConfigPayload({ setupWizardCompleted: true, resetVisualOverrides: true }, true)
                        .then(function () { return kidsPromise; })
                        .then(function () {
                            Dashboard.hideLoadingMsg();
                            closeSetupWizard(false);
                            loadProfiles();
                            setConfigTab('system');
                            runHealthCheckNow();
                            toast('StreamFlix setup complete!');
                        })
                        .catch(function (err) {
                            Dashboard.hideLoadingMsg();
                            toast((err && err.message) || 'Could not finish setup wizard.');
                        });
                });

                function loadPageData() {
                    if (!docKeydownBound) {
                        document.addEventListener('keydown', onDocumentKeydown);
                        docKeydownBound = true;
                    }
                    applyTabFromLocationHash();
                    Dashboard.showLoadingMsg();
                    renderRedirectUris();
                    loadProfiles();
                    loadHeroLibraries();
                    loadActiveDevices();

                    streamflixApi('GET', 'AdminConfig').then(function (cfg) {
                        applyAdminConfig(cfg || {});
                        Dashboard.hideLoadingMsg();
                        var h = String(window.location.hash || '');
                        var forceWiz = /[?&]wizard=1\b/i.test(h);
                        var suppressWiz = /[?&]wizard=0\b/i.test(h);
                        if (forceWiz || (!wizardAutoPrompted && !suppressWiz && cfg && cfg.setupWizardCompleted === false)) {
                            wizardAutoPrompted = true;
                            openSetupWizard();
                        }
                    }).catch(function () {
                        Dashboard.hideLoadingMsg();
                    });
                }

                page.addEventListener('viewshow', loadPageData);
                page.addEventListener('viewhide', function () {
                    if (docKeydownBound) {
                        document.removeEventListener('keydown', onDocumentKeydown);
                        docKeydownBound = false;
                    }
                    closeConfirmModal(false);
                    closeQrModal();
                    closeImportPreviewModal();
                    closeProxyGenModal();
                    if (wizardModalOpen) {
                        closeSetupWizard(false);
                    }
                });

                form.addEventListener('submit', function (e) {
                    e.preventDefault();
                    var days = parseInt($('#SessionLifetimeDays').value, 10);
                    if (!(days >= 1 && days <= 365)) {
                        toast('"Stay signed in" must be between 1 and 365 days.');
                        return false;
                    }
                    var heroSecs = parseInt($('#HeroRotationSeconds').value, 10);
                    if (isNaN(heroSecs) || heroSecs < 0 || heroSecs > 120) {
                        toast('Hero auto-rotation interval must be between 0 and 120 seconds.');
                        return false;
                    }
                    var heroSlides = parseInt($('#HeroSlideCount').value, 10);
                    if (isNaN(heroSlides) || heroSlides < 1 || heroSlides > 15) {
                        toast('Number of hero slides must be between 1 and 15.');
                        return false;
                    }

                    Dashboard.showLoadingMsg();
                    var payload = buildAdminPayloadFromForm();

                    streamflixApi('POST', 'AdminConfig', payload).then(function (saved) {
                        Dashboard.hideLoadingMsg();
                        applyAdminConfig(saved || payload);
                        toast('Settings saved.');
                        loadProfiles();
                        if (typeof window.__STREAMFLIX_REFRESH_CONFIG__ === 'function') {
                            window.__STREAMFLIX_REFRESH_CONFIG__();
                        }
                    }).catch(function (err) {
                        Dashboard.hideLoadingMsg();
                        toast((err && err.message) || 'Saving failed. Please try again.');
                    });
                    return false;
                });
            })();
        