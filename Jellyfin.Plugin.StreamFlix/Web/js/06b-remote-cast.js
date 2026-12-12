/* StreamFlix Client (06b) — Native Cast / Play On & Direct Remote Session Control */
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
                        ? 'Google Cast requires HTTPS (or localhost) in Chrome or Edge. Other Jellyfin players can still be used from Cast.'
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
        return sess.deviceName || sess.client || 'Remote Player';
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
        remoteCastVolumeDragging = false;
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
            + '    <h2>Play on Device</h2>'
            + '    <p class="streamflix-modal-text">'
            + (hasItemToCast
                ? ('Choose a player for &ldquo;' + escapeHtml(itemTitle) + '&rdquo;.')
                : 'Choose an active Jellyfin player on your network.')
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
                    + '  <p class="bfx-rcast-empty-desc">Open a remote Jellyfin player signed into your account on this server, then click Refresh.</p>'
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
                    + '<div class="bfx-rcast-device-row' + (isConn ? ' is-connected' : '') + '">'
                    + '  <button type="button" class="bfx-rcast-device-main" data-rc-idx="' + idx + '"' + (unsupported ? ' disabled aria-disabled="true"' : '') + '>'
                    + '    <span class="bfx-rcast-device-ico">' + icon(devIcon) + '</span>'
                    + '    <span class="bfx-rcast-device-copy">'
                    + '      <span class="bfx-rcast-device-title">'
                    + '        <span>' + escapeHtml(sess.deviceName) + '</span>'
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
