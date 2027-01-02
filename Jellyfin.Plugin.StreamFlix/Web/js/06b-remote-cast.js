/* StreamFlix Client (06b) — Native Cast / Play On & Direct Remote Session Control */
    function getNativeCastState() {
        var b = findNativeHeaderButton('cast');
        var connected = false;
        var deviceName = '';
        if (b) {
            connected = b.classList.contains('castButton-active')
                || Boolean(b.querySelector('.cast_connected, svg[data-testid="CastConnectedIcon"]'));
            var nameEl = document.querySelector('.headerSelectedPlayer');
            if (connected && nameEl) {
                deviceName = (nameEl.textContent || '').trim();
            }
        }
        if (!connected) {
            try {
                var pm = window.StreamFlixPlaybackManager || window.playbackManager;
                var cur = pm && typeof pm.currentPlayer === 'function' ? pm.currentPlayer() : (pm && pm._currentPlayer);
                if (cur && cur.isLocalPlayer === false) {
                    connected = true;
                    deviceName = String(cur.deviceName || cur.name || 'Remote Player').trim();
                }
            } catch (ePm) {}
        }
        return { connected: connected, deviceName: connected ? deviceName : '' };
    }

    function anchorFloatingPlayOnSheetTopRight() {
        var sheets = document.querySelectorAll('.actionSheet.opened, .dialog.opened, .dialogContainer .dialog, #app-remote-play-menu .MuiPaper-root');
        var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
        var vh = window.innerHeight || document.documentElement.clientHeight || 800;
        var pad = vw <= 640 ? 10 : 24;
        var maxH = Math.max(120, vh - 80);
        for (var i = 0; i < sheets.length; i++) {
            var sh = sheets[i];
            var r = sh.getBoundingClientRect();
            if (r.width <= 0) {
                continue;
            }
            // Leave full-width bottom-docked mobile sheets in place so they don't snap to the top-right
            var isBottomDockedMobile = vw <= 640 && r.width >= vw - 24 && r.bottom >= vh - 8 && r.top > vh * 0.2;
            if (isBottomDockedMobile) {
                sh.style.setProperty('max-height', Math.max(160, vh - 24) + 'px', 'important');
                sh.style.setProperty('overflow-y', 'auto', 'important');
                continue;
            }
            if ((r.left < 80 && r.top < 96) || r.right > vw - 6 || r.left < 6 || r.bottom > vh - 6) {
                sh.style.setProperty('left', 'auto', 'important');
                sh.style.setProperty('bottom', 'auto', 'important');
                sh.style.setProperty('right', pad + 'px', 'important');
                sh.style.setProperty('top', Math.min(64, Math.max(8, vh - Math.min(r.height, maxH) - 8)) + 'px', 'important');
                sh.style.setProperty('max-width', 'calc(100vw - ' + (pad * 2) + 'px)', 'important');
                sh.style.setProperty('max-height', maxH + 'px', 'important');
                sh.style.setProperty('overflow-y', 'auto', 'important');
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
                // Other controllable Jellyfin players exist: never hijack to Google Cast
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
       Direct Remote Session Cast Control, Live Ticker & Cinema Remote Sheet
       ---------------------------------------------------------------------- */
    var REMOTE_CAST_STORAGE_KEY = 'streamflix_remote_cast_v1';
    var REMOTE_CAST_STALE_IDLE_MS = 45 * 60 * 1000;
    var REMOTE_CAST_OPTIMISTIC_HOLD_MS = 2200;
    var remoteCastGen = 0;
    var remoteCastPollInFlight = false;
    var remoteCastMissCount = 0;
    var remoteCastVolumeTimer = null;
    var remoteCastVolumeDragging = false;
    var remoteCastScrubDragging = false;
    var remoteCastScrubPreviewTicks = 0;
    var remoteCastLastBarScrubEndMs = 0;
    var remoteCastBarDragCleanup = null;
    var remoteCastCtrlDragCleanup = null;
    var remoteCastTickTimer = null;
    var remoteCastLastTickMs = 0;
    var remoteCastRestoreAttemptedUser = '';
    var remoteCastItemStreamsCache = Object.create(null);
    var remoteCastItemFetchInFlight = Object.create(null);
    var remoteCastControllerModal = null;
    var remoteCastTracksModalRef = null;
    var remoteCastOptimistic = {
        pausedUntil: 0, pausedVal: false,
        mutedUntil: 0, mutedVal: false,
        posUntil: 0, posVal: 0,
        volUntil: 0, volVal: 100,
        audioUntil: 0, audioVal: -1,
        subUntil: 0, subVal: -1
    };
    var REMOTE_CAST_PLAY_COMMANDS = { PlayNow: true, PlayNext: true, PlayLast: true };
    var REMOTE_CAST_PLAYSTATE_COMMANDS = {
        PlayPause: true, Pause: true, Unpause: true, Stop: true,
        NextTrack: true, PreviousTrack: true, Seek: true
    };
    var REMOTE_CAST_GENERAL_COMMANDS = {
        SetVolume: true, VolumeUp: true, VolumeDown: true, Mute: true, Unmute: true, ToggleMute: true,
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

    function classifyRemoteDeviceIcon(client, deviceName, isMpv) {
        if (isMpv) {
            return 'laptop';
        }
        var combined = String(client || '') + ' ' + String(deviceName || '');
        if (/tv|roku|apple\s*tv|webos|tizen|fire\s*tv|shield|chromecast|kodi|infuse|xbox|playstation/i.test(combined)) {
            return 'tv';
        }
        if (/iphone|ipad|android|mobile|phone|pixel|galaxy|swiftfin|findroid/i.test(combined)) {
            return 'smartphone';
        }
        if (/desktop|media\s*player|jmp|windows|mac|linux|chrome|firefox|edge|safari|brave/i.test(combined)) {
            return 'laptop';
        }
        return 'cast';
    }

    function normalizeRemoteSession(sess) {
        if (!sess || !isSafeJellyfinSessionId(sess.Id)) {
            return null;
        }
        var mediaTypes = Array.isArray(sess.PlayableMediaTypes) ? sess.PlayableMediaTypes.slice() : [];
        var lowTypes = mediaTypes.map(function (t) { return String(t || '').toLowerCase(); });
        var client = String(sess.Client || '').trim();
        var deviceName = String(sess.DeviceName || client || 'Remote Player').trim();
        var isMpv = isMpvShimSession(sess);
        var cmds = Array.isArray(sess.SupportedCommands) ? sess.SupportedCommands.slice() : [];
        var lastActMs = sess.LastActivityDate ? Date.parse(sess.LastActivityDate) : 0;
        if (!isFinite(lastActMs)) {
            lastActMs = 0;
        }
        var hasExplicitCmds = cmds.length > 0;
        var norm = {
            sessionId: String(sess.Id).trim(),
            client: client,
            deviceName: deviceName,
            deviceId: String(sess.DeviceId || '').trim(),
            appVersion: String(sess.ApplicationVersion || '').trim(),
            isMpvShim: isMpv,
            deviceIcon: classifyRemoteDeviceIcon(client, deviceName, isMpv),
            lastActivityMs: lastActMs,
            supportsPhoto: lowTypes.indexOf('photo') !== -1,
            // Sessions that do not report media types are assumed to accept audio
            supportsAudio: !lowTypes.length || lowTypes.indexOf('audio') !== -1,
            supportsMediaControl: sess.SupportsMediaControl !== false,
            supportedCommands: cmds,
            playableMediaTypes: mediaTypes,
            nowPlayingItem: sess.NowPlayingItem || null,
            playState: sess.PlayState || null
        };
        norm.supportsSetVolume = !hasExplicitCmds || isMpv || sessionSupportsCommand(norm, 'SetVolume');
        norm.supportsVolumeSteps = sessionSupportsCommand(norm, 'VolumeUp') || sessionSupportsCommand(norm, 'VolumeDown');
        return norm;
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
        var nowMs = Date.now();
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
            if (!norm) {
                continue;
            }
            // Drop stale idle ghost sessions (e.g. closed web tabs lingering in Jellyfin's session cache)
            if (!norm.nowPlayingItem && !norm.isMpvShim && norm.sessionId !== activeSid
                && norm.lastActivityMs > 0 && (nowMs - norm.lastActivityMs) > REMOTE_CAST_STALE_IDLE_MS) {
                continue;
            }
            out.push(norm);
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
            if (a.lastActivityMs !== b.lastActivityMs) {
                return b.lastActivityMs - a.lastActivityMs;
            }
            return a.deviceName.localeCompare(b.deviceName);
        });
        return out;
    }

    function persistRemoteCastTarget(target) {
        try {
            if (typeof sessionStorage === 'undefined') {
                return;
            }
            if (!target || !isSafeJellyfinSessionId(target.sessionId)) {
                sessionStorage.removeItem(REMOTE_CAST_STORAGE_KEY);
                return;
            }
            var auth = typeof getJellyfinAuthContext === 'function' ? getJellyfinAuthContext() : null;
            var uid = (auth && auth.userId) || '';
            if (!uid) {
                return;
            }
            sessionStorage.setItem(REMOTE_CAST_STORAGE_KEY, JSON.stringify({
                userId: String(uid),
                sessionId: target.sessionId,
                deviceId: target.deviceId || '',
                deviceName: target.deviceName || '',
                client: target.client || ''
            }));
        } catch (eStore) {}
    }

    function loadPersistedRemoteCastTarget(expectedUserId) {
        try {
            if (typeof sessionStorage === 'undefined') {
                return null;
            }
            var raw = sessionStorage.getItem(REMOTE_CAST_STORAGE_KEY);
            if (!raw) {
                return null;
            }
            var parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || !isSafeJellyfinSessionId(parsed.sessionId)) {
                return null;
            }
            if (expectedUserId && String(parsed.userId || '') !== String(expectedUserId)) {
                return null;
            }
            return parsed;
        } catch (eLoad) {
            return null;
        }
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

    function restoreSavedRemoteCastSessionIfAny() {
        if (state.remoteCastTarget || !canUseRemoteCastControl()) {
            return;
        }
        var auth = typeof getJellyfinAuthContext === 'function' ? getJellyfinAuthContext() : null;
        var uid = auth && auth.userId ? String(auth.userId) : '';
        if (!uid || remoteCastRestoreAttemptedUser === uid) {
            return;
        }
        remoteCastRestoreAttemptedUser = uid;
        var saved = loadPersistedRemoteCastTarget();
        if (!saved || saved.userId !== uid) {
            if (saved && saved.userId !== uid) {
                persistRemoteCastTarget(null);
            }
            return;
        }
        var wantedSid = saved.sessionId;
        var wantedDevId = String(saved.deviceId || '').toLowerCase();
        fetchControllableRemoteSessions().then(function (sessions) {
            var curAuth = typeof getJellyfinAuthContext === 'function' ? getJellyfinAuthContext() : null;
            var curUid = curAuth && curAuth.userId ? String(curAuth.userId) : '';
            if (curUid !== uid || state.remoteCastTarget || !canUseRemoteCastControl()) {
                return;
            }
            var match = null;
            for (var i = 0; i < sessions.length; i++) {
                if (sessions[i].sessionId === wantedSid) {
                    match = sessions[i];
                    break;
                }
            }
            if (!match && wantedDevId) {
                for (var j = 0; j < sessions.length; j++) {
                    if (sessions[j].deviceId && sessions[j].deviceId.toLowerCase() === wantedDevId) {
                        match = sessions[j];
                        break;
                    }
                }
            }
            if (match) {
                setRemoteCastTarget(match, { silent: true });
            } else {
                persistRemoteCastTarget(null);
            }
        }).catch(function () {
            if (remoteCastRestoreAttemptedUser === uid) {
                remoteCastRestoreAttemptedUser = '';
            }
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
        return formatClockSeconds((Number(ticks) || 0) / 10000000, false);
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

    function cancelRemoteCastBarDrag() {
        if (typeof remoteCastBarDragCleanup === 'function') {
            var fn = remoteCastBarDragCleanup;
            remoteCastBarDragCleanup = null;
            try { fn(); } catch (eDrag) {}
        }
        remoteCastVolumeDragging = false;
        remoteCastScrubDragging = false;
    }

    function cancelRemoteCastCtrlDrag() {
        if (typeof remoteCastCtrlDragCleanup === 'function') {
            var fn = remoteCastCtrlDragCleanup;
            remoteCastCtrlDragCleanup = null;
            try { fn(); } catch (eDrag) {}
        }
        remoteCastVolumeDragging = false;
        remoteCastScrubDragging = false;
    }

    function clearRemoteCastVolumeDebounce() {
        if (remoteCastVolumeTimer) {
            clearTimeout(remoteCastVolumeTimer);
            remoteCastVolumeTimer = null;
        }
    }

    function removeRemoteCastControlBar() {
        cancelRemoteCastBarDrag();
        clearRemoteCastVolumeDebounce();
        var existing = document.getElementById('streamflix-remote-cast-bar');
        if (existing && existing.parentNode) {
            existing.parentNode.removeChild(existing);
        }
        if (document.body) {
            document.body.classList.remove('bfx-remote-cast-bar-open');
        }
    }

    function resetRemoteCastItemOptimisticState() {
        remoteCastOptimistic.pausedUntil = 0;
        remoteCastOptimistic.posUntil = 0;
        remoteCastOptimistic.audioUntil = 0;
        remoteCastOptimistic.subUntil = 0;
    }

    function resetRemoteCastOptimisticState() {
        resetRemoteCastItemOptimisticState();
        remoteCastOptimistic.mutedUntil = 0;
        remoteCastOptimistic.volUntil = 0;
    }

    function clearRemoteCastTarget(silent) {
        var hadTarget = Boolean(state.remoteCastTarget);
        remoteCastGen++;
        cancelRemoteCastBarDrag();
        cancelRemoteCastCtrlDrag();
        clearRemoteCastVolumeDebounce();
        if (state.remoteCastPollTimer) {
            clearInterval(state.remoteCastPollTimer);
            state.remoteCastPollTimer = null;
        }
        if (remoteCastTickTimer) {
            clearInterval(remoteCastTickTimer);
            remoteCastTickTimer = null;
        }
        remoteCastMissCount = 0;
        remoteCastRestoreAttemptedUser = '';
        remoteCastItemStreamsCache = Object.create(null);
        remoteCastItemFetchInFlight = Object.create(null);
        resetRemoteCastOptimisticState();
        persistRemoteCastTarget(null);
        state.remoteCastTarget = null;
        state.remoteCastState = null;
        if (remoteCastControllerModal) {
            var ctrlRef = remoteCastControllerModal;
            remoteCastControllerModal = null;
            try { ctrlRef.close(true); } catch (eCtrl) {}
        }
        if (remoteCastTracksModalRef) {
            var trkRef = remoteCastTracksModalRef;
            remoteCastTracksModalRef = null;
            try { trkRef.close(true); } catch (eTrk) {}
        }
        removeRemoteCastControlBar();
        var hdrBtn = document.getElementById('streamflix-header-profile-btn');
        if (hdrBtn) {
            syncHeaderCastIndicator(hdrBtn);
        }
        if (hadTarget && !silent) {
            showToast('Disconnected from remote player.', 'info');
        }
    }

    function tickRemoteCastClock() {
        if (!state.remoteCastTarget || !state.remoteCastState) {
            return;
        }
        if (typeof document !== 'undefined' && document.hidden) {
            remoteCastLastTickMs = Date.now();
            return;
        }
        var now = Date.now();
        var elapsedMs = remoteCastLastTickMs > 0 ? Math.min(2500, Math.max(0, now - remoteCastLastTickMs)) : 1000;
        remoteCastLastTickMs = now;
        var st = state.remoteCastState;
        var np = st.nowPlayingItem;
        var ps = st.playState;
        if (!np || !ps || ps.IsPaused || remoteCastScrubDragging) {
            return;
        }
        var runTicks = typeof np.RunTimeTicks === 'number' && isFinite(np.RunTimeTicks) && np.RunTimeTicks > 0 ? np.RunTimeTicks : 0;
        if (runTicks <= 0) {
            return;
        }
        var curTicks = typeof ps.PositionTicks === 'number' && isFinite(ps.PositionTicks) ? Math.max(0, ps.PositionTicks) : 0;
        var nextTicks = Math.min(runTicks, curTicks + Math.round(elapsedMs * 10000));
        ps.PositionTicks = nextTicks;
        if (remoteCastOptimistic.posUntil > now) {
            remoteCastOptimistic.posVal = nextTicks;
        }
        syncRemoteCastControlBar();
    }

    function setRemoteCastTarget(sess, opts) {
        if (!sess || !isSafeJellyfinSessionId(sess.sessionId) || !canUseRemoteCastControl()) {
            return;
        }
        var options = opts || {};
        remoteCastGen++;
        cancelRemoteCastBarDrag();
        cancelRemoteCastCtrlDrag();
        clearRemoteCastVolumeDebounce();
        if (typeof stopStreamFlixAudioMiniPlayer === 'function') {
            try { stopStreamFlixAudioMiniPlayer({ skipReport: false }); } catch (eMp) {}
        }
        remoteCastMissCount = 0;
        resetRemoteCastOptimisticState();
        state.remoteCastTarget = {
            sessionId: sess.sessionId,
            deviceId: sess.deviceId || '',
            deviceName: sess.deviceName || sess.client || 'Remote Player',
            client: sess.client || '',
            isMpvShim: Boolean(sess.isMpvShim),
            deviceIcon: sess.deviceIcon || classifyRemoteDeviceIcon(sess.client, sess.deviceName, sess.isMpvShim),
            supportsPhoto: Boolean(sess.supportsPhoto),
            supportsAudio: sess.supportsAudio !== false,
            supportsSetVolume: sess.supportsSetVolume !== false,
            supportsVolumeSteps: Boolean(sess.supportsVolumeSteps),
            supportedCommands: Array.isArray(sess.supportedCommands) ? sess.supportedCommands.slice() : []
        };
        state.remoteCastState = sess;
        remoteCastLastTickMs = Date.now();
        persistRemoteCastTarget(state.remoteCastTarget);
        if (state.remoteCastPollTimer) {
            clearInterval(state.remoteCastPollTimer);
        }
        state.remoteCastPollTimer = setInterval(function () {
            pollRemoteCastSessionState();
        }, 3000);
        if (remoteCastTickTimer) {
            clearInterval(remoteCastTickTimer);
        }
        remoteCastTickTimer = setInterval(tickRemoteCastClock, 1000);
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
        var gen = remoteCastGen;
        remoteCastItemFetchInFlight[itemId] = true;
        apiFetch('/Users/' + encodeURIComponent(auth.userId) + '/Items/' + encodeURIComponent(itemId) + '?Fields=MediaStreams,MediaSources', { timeoutMs: 8000 }).then(function (full) {
            delete remoteCastItemFetchInFlight[itemId];
            if (gen !== remoteCastGen || !full || !state.remoteCastTarget) {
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
            if (remoteCastTracksModalRef && typeof remoteCastTracksModalRef.refresh === 'function') {
                remoteCastTracksModalRef.refresh();
            }
        }).catch(function () {
            delete remoteCastItemFetchInFlight[itemId];
        });
    }

    function applyRemoteCastOptimisticOverlay(matched) {
        if (!matched || !matched.playState || typeof matched.playState !== 'object') {
            return;
        }
        var now = Date.now();
        var ps = matched.playState;
        if (remoteCastOptimistic.pausedUntil > now) {
            if (Boolean(ps.IsPaused) === remoteCastOptimistic.pausedVal) {
                remoteCastOptimistic.pausedUntil = 0;
            } else {
                ps.IsPaused = remoteCastOptimistic.pausedVal;
            }
        }
        if (remoteCastOptimistic.mutedUntil > now) {
            if (Boolean(ps.IsMuted) === remoteCastOptimistic.mutedVal) {
                remoteCastOptimistic.mutedUntil = 0;
            } else {
                ps.IsMuted = remoteCastOptimistic.mutedVal;
            }
        }
        if (remoteCastOptimistic.posUntil > now) {
            var srvPos = typeof ps.PositionTicks === 'number' && isFinite(ps.PositionTicks) ? ps.PositionTicks : 0;
            if (Math.abs(srvPos - remoteCastOptimistic.posVal) <= 35000000) {
                remoteCastOptimistic.posUntil = 0;
            } else {
                ps.PositionTicks = remoteCastOptimistic.posVal;
            }
        }
        if (remoteCastOptimistic.volUntil > now) {
            var srvVol = typeof ps.VolumeLevel === 'number' && isFinite(ps.VolumeLevel) ? Math.round(ps.VolumeLevel) : -1;
            if (Math.abs(srvVol - remoteCastOptimistic.volVal) <= 2) {
                remoteCastOptimistic.volUntil = 0;
            } else {
                ps.VolumeLevel = remoteCastOptimistic.volVal;
            }
        }
        if (remoteCastOptimistic.audioUntil > now) {
            if (typeof ps.AudioStreamIndex === 'number' && ps.AudioStreamIndex === remoteCastOptimistic.audioVal) {
                remoteCastOptimistic.audioUntil = 0;
            } else {
                ps.AudioStreamIndex = remoteCastOptimistic.audioVal;
            }
        }
        if (remoteCastOptimistic.subUntil > now) {
            var curSub = typeof ps.SubtitleStreamIndex === 'number' ? ps.SubtitleStreamIndex : -1;
            if (curSub === remoteCastOptimistic.subVal) {
                remoteCastOptimistic.subUntil = 0;
            } else {
                ps.SubtitleStreamIndex = remoteCastOptimistic.subVal;
            }
        }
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
            var switchedSid = false;
            if (!matched && wantedDevId) {
                for (var j = 0; j < sessions.length; j++) {
                    if (sessions[j].deviceId && sessions[j].deviceId.toLowerCase() === wantedDevId) {
                        matched = sessions[j];
                        switchedSid = matched.sessionId !== wantedSid;
                        state.remoteCastTarget.sessionId = matched.sessionId;
                        persistRemoteCastTarget(state.remoteCastTarget);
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
            var prevItemId = (state.remoteCastState && state.remoteCastState.nowPlayingItem && state.remoteCastState.nowPlayingItem.Id) || '';
            var nextItemId = (matched.nowPlayingItem && matched.nowPlayingItem.Id) || '';
            if (switchedSid) {
                resetRemoteCastOptimisticState();
            } else if (prevItemId !== nextItemId) {
                resetRemoteCastItemOptimisticState();
            }
            applyRemoteCastOptimisticOverlay(matched);
            state.remoteCastTarget.deviceName = matched.deviceName;
            state.remoteCastTarget.client = matched.client;
            state.remoteCastTarget.isMpvShim = matched.isMpvShim;
            state.remoteCastTarget.deviceIcon = matched.deviceIcon;
            state.remoteCastTarget.supportsPhoto = matched.supportsPhoto;
            state.remoteCastTarget.supportsAudio = matched.supportsAudio;
            state.remoteCastTarget.supportsSetVolume = matched.supportsSetVolume;
            state.remoteCastTarget.supportsVolumeSteps = matched.supportsVolumeSteps;
            state.remoteCastTarget.supportedCommands = matched.supportedCommands;
            state.remoteCastState = matched;
            remoteCastLastTickMs = Date.now();
            if (matched.nowPlayingItem && matched.nowPlayingItem.Id) {
                ensureRemoteCastItemStreamsLoaded(matched.nowPlayingItem.Id);
            }
            syncRemoteCastControlBar();
            if (remoteCastTracksModalRef && typeof remoteCastTracksModalRef.refresh === 'function') {
                remoteCastTracksModalRef.refresh();
            }
            var hdrBtn = document.getElementById('streamflix-header-profile-btn');
            if (hdrBtn) {
                syncHeaderCastIndicator(hdrBtn);
            }
        }).catch(function () {
            remoteCastPollInFlight = false;
        });
    }

    function buildRemoteCastPlayUrl(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, playCommand, itemIds, mediaSourceId) {
        var cmd = Object.prototype.hasOwnProperty.call(REMOTE_CAST_PLAY_COMMANDS, playCommand) ? playCommand : 'PlayNow';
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
        var isSafeCastMsId = typeof isSafeMediaSourceId === 'function' ? isSafeMediaSourceId : isSafeJellyfinSessionId;
        var chosenMsId = (typeof mediaSourceId === 'string' && isSafeCastMsId(mediaSourceId))
            ? mediaSourceId.trim()
            : ((item && Array.isArray(item.MediaSources) && item.MediaSources[0] && isSafeCastMsId(item.MediaSources[0].Id))
                ? String(item.MediaSources[0].Id).trim()
                : '');
        if (ids.length === 1 && chosenMsId) {
            params.push('MediaSourceId=' + encodeURIComponent(chosenMsId));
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

    function sendRemoteCastPlay(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, targetName, playCommand, mediaSourceId) {
        if (!canUseRemoteCastControl() || !isSafeJellyfinSessionId(sessionId) || !item || !isSafeJellyfinSessionId(item.Id)) {
            return Promise.resolve(false);
        }
        var cmd = Object.prototype.hasOwnProperty.call(REMOTE_CAST_PLAY_COMMANDS, playCommand) ? playCommand : 'PlayNow';
        if (cmd === 'PlayNow') {
            resetRemoteCastOptimisticState();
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
            var url = buildRemoteCastPlayUrl(sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, cmd, ids, mediaSourceId);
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

    function dispatchPlayToNativeCastSession(remoteCast, item, audioStreamIndex, subtitleStreamIndex, startTicks, mediaSourceId) {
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
            return sendRemoteCastPlay(match.sessionId, item, audioStreamIndex, subtitleStreamIndex, startTicks, formatRemoteSessionLabel(match), 'PlayNow', mediaSourceId);
        }).catch(function () {
            return false;
        });
    }

    function sendRemoteCastPlaystate(command, seekTicks) {
        if (!state.remoteCastTarget || !canUseRemoteCastControl()) {
            return Promise.resolve(false);
        }
        var sid = state.remoteCastTarget.sessionId;
        if (!isSafeJellyfinSessionId(sid) || !Object.prototype.hasOwnProperty.call(REMOTE_CAST_PLAYSTATE_COMMANDS, command)) {
            return Promise.resolve(false);
        }
        if (command === 'Stop' || command === 'NextTrack' || command === 'PreviousTrack') {
            resetRemoteCastItemOptimisticState();
        }
        var path = '/Sessions/' + encodeURIComponent(sid) + '/Playing/' + encodeURIComponent(command);
        if (command === 'Seek' && typeof seekTicks === 'number' && isFinite(seekTicks)) {
            path += '?SeekPositionTicks=' + String(Math.max(0, Math.floor(seekTicks)));
        }
        return apiFetch(path, { method: 'POST', timeoutMs: 8000 }).then(function () {
            setTimeout(pollRemoteCastSessionState, 550);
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
        if (!isSafeJellyfinSessionId(sid) || !Object.prototype.hasOwnProperty.call(REMOTE_CAST_GENERAL_COMMANDS, name)) {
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
            setTimeout(pollRemoteCastSessionState, 550);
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
        if (!remoteCastItemStreamsCache[np.Id] && (!Array.isArray(np.MediaStreams) || !np.MediaStreams.length)) {
            ensureRemoteCastItemStreamsLoaded(np.Id);
        }

        function buildTracksGridHtml() {
            var curSt = state.remoteCastState || st;
            var curNp = (curSt && curSt.nowPlayingItem) || np;
            var streams = (curNp && curNp.Id && remoteCastItemStreamsCache[curNp.Id]) || (curNp && Array.isArray(curNp.MediaStreams) ? curNp.MediaStreams : []);
            var isFetching = Boolean(curNp && curNp.Id && remoteCastItemFetchInFlight[curNp.Id] && !streams.length);
            var audioTracks = streams.filter(function (s) { return s && s.Type === 'Audio'; });
            var subTracks = streams.filter(function (s) { return s && s.Type === 'Subtitle'; });
            var ps = (curSt && curSt.playState) || {};
            var curAudio = typeof ps.AudioStreamIndex === 'number' ? ps.AudioStreamIndex : -1;
            var curSub = typeof ps.SubtitleStreamIndex === 'number' ? ps.SubtitleStreamIndex : -1;

            var audioHtml = isFetching
                ? '<div class="bfx-rcast-empty-inline">Loading tracks…</div>'
                : (audioTracks.length
                    ? audioTracks.map(function (tr) {
                        var active = tr.Index === curAudio;
                        return '<button type="button" class="bfx-rcast-track-btn' + (active ? ' is-active' : '') + '" data-rc-audio="' + escapeHtml(String(tr.Index)) + '">'
                            + '<span>' + escapeHtml(formatRemoteStreamLabel(tr, 'Audio')) + '</span>'
                            + (active ? icon('check') : '')
                            + '</button>';
                    }).join('')
                    : '<div class="bfx-rcast-empty-inline">Default audio stream</div>');

            var subHtml = isFetching
                ? '<div class="bfx-rcast-empty-inline">Loading subtitles…</div>'
                : ('<button type="button" class="bfx-rcast-track-btn' + (curSub < 0 ? ' is-active' : '') + '" data-rc-sub="-1">'
                    + '<span>Off</span>' + (curSub < 0 ? icon('check') : '') + '</button>'
                    + subTracks.map(function (tr) {
                        var active = tr.Index === curSub;
                        return '<button type="button" class="bfx-rcast-track-btn' + (active ? ' is-active' : '') + '" data-rc-sub="' + escapeHtml(String(tr.Index)) + '">'
                            + '<span>' + escapeHtml(formatRemoteStreamLabel(tr, 'Subtitle')) + '</span>'
                            + (active ? icon('check') : '')
                            + '</button>';
                    }).join(''));

            return ''
                + '<div class="bfx-rcast-tracks-col">'
                + '  <div class="bfx-rcast-tracks-label">Audio</div>'
                + '  <div class="bfx-rcast-tracks-list">' + audioHtml + '</div>'
                + '</div>'
                + '<div class="bfx-rcast-tracks-col">'
                + '  <div class="bfx-rcast-tracks-label">Subtitles</div>'
                + '  <div class="bfx-rcast-tracks-list">' + subHtml + '</div>'
                + '</div>';
        }

        var m = openModal(''
            + '<div class="bfx-cs-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('subtitles') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>Audio &amp; Subtitles</h2>'
            + '    <p class="streamflix-modal-text" data-rc-tracks-sub="1">' + escapeHtml(formatRemoteSessionLabel(state.remoteCastTarget)) + ' · ' + escapeHtml(formatRemoteNowPlayingTitle(np)) + '</p>'
            + '  </div>'
            + '</div>'
            + '<div class="bfx-rcast-tracks-grid" data-rc-tracks-grid="1">' + buildTracksGridHtml() + '</div>'
            + '<div class="streamflix-modal-actions">'
            + '  <button type="button" class="streamflix-btn-primary" data-rc-tracks-done="1">Done</button>'
            + '</div>', {
            className: 'bfx-rcast-tracks-modal',
            onClose: function () {
                if (remoteCastTracksModalRef && remoteCastTracksModalRef.modal === m.modal) {
                    remoteCastTracksModalRef = null;
                }
            }
        });

        function bindTrackButtons() {
            var gridEl = m.modal.querySelector('[data-rc-tracks-grid="1"]');
            if (!gridEl) {
                return;
            }
            Array.prototype.forEach.call(gridEl.querySelectorAll('[data-rc-audio], [data-rc-sub]'), function (btn) {
                btn.addEventListener('click', function () {
                    var isAudio = btn.hasAttribute('data-rc-audio');
                    var idx = Math.floor(Number(btn.getAttribute(isAudio ? 'data-rc-audio' : 'data-rc-sub')));
                    if (!isFinite(idx) || (isAudio ? idx < 0 : idx < -1)) {
                        return;
                    }
                    sendRemoteCastCommand(isAudio ? 'SetAudioStreamIndex' : 'SetSubtitleStreamIndex', { Index: idx });
                    var holdUntil = Date.now() + REMOTE_CAST_OPTIMISTIC_HOLD_MS;
                    if (isAudio) {
                        remoteCastOptimistic.audioVal = idx;
                        remoteCastOptimistic.audioUntil = holdUntil;
                    } else {
                        remoteCastOptimistic.subVal = idx;
                        remoteCastOptimistic.subUntil = holdUntil;
                    }
                    if (state.remoteCastState) {
                        if (!state.remoteCastState.playState) {
                            state.remoteCastState.playState = {};
                        }
                        state.remoteCastState.playState[isAudio ? 'AudioStreamIndex' : 'SubtitleStreamIndex'] = idx;
                    }
                    refreshTracksGrid();
                });
            });
        }

        function refreshTracksGrid() {
            if (!m.modal || !m.modal.isConnected) {
                return;
            }
            var curSt = state.remoteCastState;
            var curNp = curSt && curSt.nowPlayingItem;
            var subEl = m.modal.querySelector('[data-rc-tracks-sub="1"]');
            if (subEl && state.remoteCastTarget) {
                subEl.textContent = formatRemoteSessionLabel(state.remoteCastTarget)
                    + (curNp ? (' · ' + formatRemoteNowPlayingTitle(curNp)) : '');
            }
            var gridEl = m.modal.querySelector('[data-rc-tracks-grid="1"]');
            if (gridEl) {
                gridEl.innerHTML = buildTracksGridHtml();
                bindTrackButtons();
            }
        }

        remoteCastTracksModalRef = {
            modal: m.modal,
            close: m.close,
            refresh: refreshTracksGrid
        };
        bindTrackButtons();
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

    // Optimistic play state updates with hold windows keep rapid clicks consistent until the next session poll catches up
    function seekRemoteCastTo(ticks) {
        var tl = getRemoteCastLiveTimeline();
        var next = Math.max(0, Math.floor(tl.runTicks > 0 ? Math.min(tl.runTicks, ticks) : ticks));
        tl.ps.PositionTicks = next;
        remoteCastLastTickMs = Date.now();
        remoteCastOptimistic.posVal = next;
        remoteCastOptimistic.posUntil = Date.now() + REMOTE_CAST_OPTIMISTIC_HOLD_MS;
        sendRemoteCastPlaystate('Seek', next);
        syncRemoteCastControlBar();
    }

    function toggleRemoteCastFlag(key) {
        var ps = getRemoteCastLiveTimeline().ps;
        ps[key] = !ps[key];
        var now = Date.now();
        if (key === 'IsPaused') {
            remoteCastLastTickMs = now;
            remoteCastOptimistic.pausedVal = Boolean(ps.IsPaused);
            remoteCastOptimistic.pausedUntil = now + REMOTE_CAST_OPTIMISTIC_HOLD_MS;
        } else if (key === 'IsMuted') {
            remoteCastOptimistic.mutedVal = Boolean(ps.IsMuted);
            remoteCastOptimistic.mutedUntil = now + REMOTE_CAST_OPTIMISTIC_HOLD_MS;
        }
        syncRemoteCastControlBar();
        return ps[key];
    }

    function sendRemoteCastVolume(val) {
        var clamped = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
        getRemoteCastLiveTimeline().ps.VolumeLevel = clamped;
        remoteCastOptimistic.volVal = clamped;
        remoteCastOptimistic.volUntil = Date.now() + REMOTE_CAST_OPTIMISTIC_HOLD_MS;
        sendRemoteCastCommand('SetVolume', { Volume: clamped });
        syncRemoteCastControlBar();
    }

    function stepRemoteCastVolume(delta) {
        var target = state.remoteCastTarget;
        if (target && !target.supportsSetVolume && target.supportsVolumeSteps) {
            sendRemoteCastCommand(delta >= 0 ? 'VolumeUp' : 'VolumeDown', {});
            return;
        }
        var ps = getRemoteCastLiveTimeline().ps;
        var cur = typeof ps.VolumeLevel === 'number' && isFinite(ps.VolumeLevel) ? Math.round(ps.VolumeLevel) : 100;
        sendRemoteCastVolume(cur + delta);
    }

    function transferRemotePlaybackToLocalDevice() {
        var st = state.remoteCastState;
        var np = st && st.nowPlayingItem;
        if (!state.remoteCastTarget || !np || !isSafeJellyfinSessionId(np.Id)) {
            return;
        }
        var fromLabel = formatRemoteSessionLabel(state.remoteCastTarget);
        var fromSid = state.remoteCastTarget.sessionId;
        var tl = getRemoteCastLiveTimeline();
        var resumeTicks = tl.posTicks;
        var ps = tl.ps;
        var audioIdx = typeof ps.AudioStreamIndex === 'number' ? ps.AudioStreamIndex : null;
        var subIdx = typeof ps.SubtitleStreamIndex === 'number' ? ps.SubtitleStreamIndex : null;
        var itemCopy = {
            Id: np.Id,
            Name: np.Name || '',
            Type: np.Type || 'Movie',
            SeriesName: np.SeriesName || '',
            SeriesId: np.SeriesId || '',
            SeasonId: np.SeasonId || '',
            ParentIndexNumber: np.ParentIndexNumber,
            IndexNumber: np.IndexNumber,
            RunTimeTicks: np.RunTimeTicks,
            Album: np.Album || '',
            AlbumId: np.AlbumId || '',
            Artists: Array.isArray(np.Artists) ? np.Artists.slice() : undefined,
            AlbumArtist: np.AlbumArtist || '',
            ImageTags: np.ImageTags || undefined,
            AlbumPrimaryImageTag: np.AlbumPrimaryImageTag || '',
            PrimaryImageTag: np.PrimaryImageTag || '',
            ServerId: np.ServerId || '',
            MediaSources: Array.isArray(np.MediaSources) ? np.MediaSources : undefined
        };
        if (isSafeJellyfinSessionId(fromSid)) {
            apiFetch('/Sessions/' + encodeURIComponent(fromSid) + '/Playing/Stop', { method: 'POST', timeoutMs: 6000 }).catch(function () {
                showToast(fromLabel + ' may still be playing.', 'info');
            });
        }
        clearRemoteCastTarget(true);
        showToast('Resuming "' + (itemCopy.Name || 'playback') + '" on this device…', 'info');
        if (typeof playItemImmediately === 'function') {
            playItemImmediately(itemCopy, audioIdx, subIdx, resumeTicks, { forceReplay: true });
        }
    }

    function bindRemoteCastVolumeSlider(volInput, opts) {
        if (!volInput) {
            return function () {};
        }
        var o = opts || {};
        var onDragState = typeof o.onDragState === 'function' ? o.onDragState : null;
        var onPreview = typeof o.onPreview === 'function' ? o.onPreview : null;
        var endDrag = function () {
            remoteCastVolumeDragging = false;
            if (onDragState) { onDragState(false); }
            window.removeEventListener('pointerup', endDrag);
            window.removeEventListener('pointercancel', endDrag);
        };
        volInput.addEventListener('pointerdown', function () {
            remoteCastVolumeDragging = true;
            if (onDragState) { onDragState(true); }
            window.addEventListener('pointerup', endDrag);
            window.addEventListener('pointercancel', endDrag);
        });
        volInput.addEventListener('blur', endDrag);
        volInput.addEventListener('input', function () {
            remoteCastVolumeDragging = true;
            if (onDragState) { onDragState(true); }
            var v = Math.max(0, Math.min(100, Math.round(Number(volInput.value) || 0)));
            var targetSid = state.remoteCastTarget ? state.remoteCastTarget.sessionId : '';
            if (onPreview) { onPreview(v); }
            clearRemoteCastVolumeDebounce();
            remoteCastVolumeTimer = setTimeout(function () {
                remoteCastVolumeTimer = null;
                if (state.remoteCastTarget && state.remoteCastTarget.sessionId === targetSid) {
                    sendRemoteCastVolume(v);
                }
            }, 140);
        });
        volInput.addEventListener('change', function () {
            var v = Math.max(0, Math.min(100, Math.round(Number(volInput.value) || 0)));
            endDrag();
            clearRemoteCastVolumeDebounce();
            sendRemoteCastVolume(v);
        });
        return endDrag;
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

    function computeRemoteCastBarProgressPct(posTicks, runTicks) {
        return runTicks > 0 ? Math.max(0, Math.min(100, (posTicks / runTicks) * 100)) : 0;
    }

    function syncOpenRemoteCastController() {
        if (!remoteCastControllerModal || !remoteCastControllerModal.modal || !remoteCastControllerModal.modal.isConnected) {
            remoteCastControllerModal = null;
            return;
        }
        if (typeof remoteCastControllerModal.sync === 'function') {
            remoteCastControllerModal.sync();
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
                ? '<div class="bfx-rcast-progress-wrap' + (view.canSeek ? ' is-seekable' : '') + '" data-rc-act="seekbar" title="' + (view.canSeek ? 'Click or drag to seek' : '') + '">'
                    + '<div class="bfx-rcast-progress-track"><div class="bfx-rcast-progress-fill"></div></div>'
                    + '</div>'
                : '')
            + '<div class="bfx-rcast-inner">'
            + '  <button type="button" class="bfx-rcast-meta" data-rc-act="expand" aria-label="Open full remote controls" title="Open remote controls">'
            + '    <span class="bfx-rcast-art">'
            + (view.artUrl
                ? '<img src="' + escapeHtml(view.artUrl) + '" alt="" loading="lazy"/>'
                : icon(view.deviceIcon || 'cast'))
            + '    </span>'
            + '    <span class="bfx-rcast-copy">'
            + '      <span class="bfx-rcast-title-row">'
            + '        <span class="bfx-rcast-title"></span>'
            + '      </span>'
            + '      <span class="bfx-rcast-sub"></span>'
            + '    </span>'
            + '  </button>'
            + '  <div class="bfx-rcast-controls">'
            + (view.hasNowPlaying
                ? ('    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="prev" aria-label="Previous track" title="Previous">' + icon('skipBack') + '</button>'
                    + (view.canSeek ? '<button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn bfx-rcast-hide-sm" data-rc-act="seek-back" aria-label="Seek back 10 seconds" title="Back 10s">-10s</button>' : '')
                    + '    <button type="button" class="bfx-rcast-btn is-primary" data-rc-act="playpause"></button>'
                    + (view.canSeek ? '<button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn bfx-rcast-hide-sm" data-rc-act="seek-fwd" aria-label="Seek forward 30 seconds" title="Forward 30s">+30s</button>' : '')
                    + '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="next" aria-label="Next track" title="Next">' + icon('skipForward') + '</button>'
                    + '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="stop" aria-label="Stop playback" title="Stop">' + icon('stop') + '</button>')
                : '')
            + (view.hasTrackChoice
                ? '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="tracks" aria-label="Audio and subtitles" title="Audio &amp; Subtitles">' + icon('subtitles') + '</button>'
                : '')
            + '    <div class="bfx-rcast-vol-wrap bfx-rcast-hide-sm">'
            + '      <button type="button" class="bfx-rcast-btn" data-rc-act="mute"></button>'
            + (view.supportsSetVolume
                ? '<input type="range" class="bfx-rcast-vol" min="0" max="100" step="1" aria-label="Remote volume" data-rc-act="volume"/>'
                : (view.supportsVolumeSteps
                    ? '<button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn" data-rc-act="vol-down" aria-label="Volume down" title="Volume down">−</button><button type="button" class="bfx-rcast-btn bfx-rcast-seek-btn" data-rc-act="vol-up" aria-label="Volume up" title="Volume up">+</button>'
                    : ''))
            + '    </div>'
            + (view.canFullscreen
                ? '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-sm" data-rc-act="fullscreen" aria-label="Toggle fullscreen on remote player" title="Toggle Fullscreen">' + icon('maximize') + '</button>'
                : '')
            + '    <button type="button" class="bfx-rcast-btn" data-rc-act="expand-btn" aria-label="Open remote controller" title="Remote Controls">' + icon('arrowUp') + '</button>'
            + '    <button type="button" class="bfx-rcast-btn bfx-rcast-hide-xs" data-rc-act="switch" aria-label="Switch cast device" title="Switch Player">' + icon('cast') + '</button>'
            + '    <button type="button" class="bfx-rcast-btn is-danger" data-rc-act="disconnect" aria-label="Disconnect remote player" title="Disconnect">' + icon('close') + '</button>'
            + '  </div>'
            + '</div>';

        cancelRemoteCastBarDrag();
        var barCleanups = [];
        remoteCastBarDragCleanup = function () {
            for (var c = 0; c < barCleanups.length; c++) {
                try { barCleanups[c](); } catch (eC) {}
            }
            barCleanups = [];
        };

        var seekbar = bar.querySelector('[data-rc-act="seekbar"]');
        if (seekbar && view.canSeek) {
            var activeMove = null;
            var activeEnd = null;
            var detachSeekListeners = function () {
                if (activeMove) {
                    window.removeEventListener('pointermove', activeMove);
                    activeMove = null;
                }
                if (activeEnd) {
                    window.removeEventListener('pointerup', activeEnd);
                    window.removeEventListener('pointercancel', activeEnd);
                    activeEnd = null;
                }
                if (seekbar.classList) { seekbar.classList.remove('is-dragging'); }
                remoteCastScrubDragging = false;
            };
            barCleanups.push(detachSeekListeners);
            var computeTicksFromClientX = function (clientX) {
                var rect = seekbar.getBoundingClientRect();
                if (!rect || rect.width <= 0) {
                    return null;
                }
                var frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                return Math.floor(getRemoteCastLiveTimeline().runTicks * frac);
            };
            seekbar.addEventListener('click', function (ev) {
                if (remoteCastScrubDragging || (Date.now() - remoteCastLastBarScrubEndMs) < 350) {
                    return;
                }
                var ticks = computeTicksFromClientX(ev.clientX);
                if (ticks !== null) {
                    seekRemoteCastTo(ticks);
                }
            });
            seekbar.addEventListener('pointerdown', function (ev) {
                if (ev.button !== undefined && ev.button !== 0) {
                    return;
                }
                var startTicks = computeTicksFromClientX(ev.clientX);
                if (startTicks === null) {
                    return;
                }
                detachSeekListeners();
                remoteCastScrubDragging = true;
                remoteCastScrubPreviewTicks = startTicks;
                if (seekbar.classList) { seekbar.classList.add('is-dragging'); }
                activeMove = function (mv) {
                    var t = computeTicksFromClientX(mv.clientX);
                    if (t !== null) {
                        remoteCastScrubPreviewTicks = t;
                        var tl = getRemoteCastLiveTimeline();
                        var fill = bar.querySelector('.bfx-rcast-progress-fill');
                        if (fill) {
                            fill.style.width = computeRemoteCastBarProgressPct(t, tl.runTicks).toFixed(2) + '%';
                        }
                        var targetName = (state.remoteCastTarget && state.remoteCastTarget.deviceName) || 'Remote Player';
                        setRemoteCastBarText(bar, '.bfx-rcast-sub', targetName + ' · ' + formatRemoteClockTicks(t) + ' / ' + formatRemoteClockTicks(tl.runTicks));
                    }
                };
                activeEnd = function () {
                    var finalTicks = remoteCastScrubPreviewTicks;
                    remoteCastLastBarScrubEndMs = Date.now();
                    detachSeekListeners();
                    seekRemoteCastTo(finalTicks);
                };
                window.addEventListener('pointermove', activeMove);
                window.addEventListener('pointerup', activeEnd);
                window.addEventListener('pointercancel', activeEnd);
            });
        }
        var handlers = {
            playpause: function () {
                var nextPaused = toggleRemoteCastFlag('IsPaused');
                sendRemoteCastPlaystate(nextPaused ? 'Pause' : 'Unpause');
            },
            stop: function () { sendRemoteCastPlaystate('Stop'); },
            prev: function () { sendRemoteCastPlaystate('PreviousTrack'); },
            next: function () { sendRemoteCastPlaystate('NextTrack'); },
            'seek-back': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks - 100000000); },
            'seek-fwd': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks + 300000000); },
            tracks: function () { openRemoteCastTracksModal(); },
            mute: function () {
                sendRemoteCastCommand(toggleRemoteCastFlag('IsMuted') ? 'Mute' : 'Unmute', {});
            },
            'vol-down': function () { stepRemoteCastVolume(-10); },
            'vol-up': function () { stepRemoteCastVolume(10); },
            fullscreen: function () { sendRemoteCastCommand('ToggleFullscreen', {}); },
            expand: function () { openRemoteCastControllerModal(); },
            'expand-btn': function () { openRemoteCastControllerModal(); },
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
            barCleanups.push(bindRemoteCastVolumeSlider(volInput, {}));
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
            || isAdminConfigRoute()) {
            removeRemoteCastControlBar();
            return;
        }
        if (isNativeJellyfinNowPlayingBarVisible()) {
            removeRemoteCastControlBar();
            syncOpenRemoteCastController();
            return;
        }
        var st = state.remoteCastState || target;
        var np = st.nowPlayingItem || null;
        var tl = getRemoteCastLiveTimeline();
        var ps = tl.ps;
        var posTicks = remoteCastScrubDragging ? remoteCastScrubPreviewTicks : tl.posTicks;
        var runTicks = tl.runTicks;
        var isPaused = Boolean(ps.IsPaused);
        var vol = typeof ps.VolumeLevel === 'number' && isFinite(ps.VolumeLevel)
            ? Math.max(0, Math.min(100, Math.round(ps.VolumeLevel)))
            : 100;
        var cachedStreams = (np && np.Id && remoteCastItemStreamsCache[np.Id]) || (np && Array.isArray(np.MediaStreams) ? np.MediaStreams : []);
        var artRaw = np && typeof getItemPosterUrl === 'function' ? getItemPosterUrl(np, 120) : '';
        var view = {
            isMpvShim: Boolean(target.isMpvShim),
            deviceIcon: target.deviceIcon || classifyRemoteDeviceIcon(target.client, target.deviceName, target.isMpvShim),
            hasNowPlaying: Boolean(np),
            hasRunTicks: runTicks > 0,
            canSeek: Boolean(np && runTicks > 0 && ps.CanSeek !== false),
            hasTrackChoice: Boolean(np && cachedStreams.some(function (s) { return s && (s.Type === 'Audio' || s.Type === 'Subtitle'); })),
            supportsSetVolume: target.supportsSetVolume !== false,
            supportsVolumeSteps: Boolean(target.supportsVolumeSteps),
            canFullscreen: sessionSupportsCommand(st, 'ToggleFullscreen') || Boolean(target.isMpvShim),
            artUrl: artRaw ? safeHttpOrRelativeUrl(artRaw) : ''
        };

        // Structural signature only: live values are patched in place so focus, artwork and progress transitions survive polls
        var sig = [
            target.sessionId,
            view.deviceIcon,
            np ? (np.Id || np.Name || '') : 'idle',
            view.hasRunTicks ? 'r1' : 'r0',
            view.canSeek ? 's1' : 's0',
            view.hasTrackChoice ? 't1' : 't0',
            view.supportsSetVolume ? 'v1' : (view.supportsVolumeSteps ? 'vs' : 'v0'),
            view.canFullscreen ? 'f1' : 'f0',
            view.artUrl
        ].join('|');

        var bar = document.getElementById('streamflix-remote-cast-bar');
        if (!bar || bar.getAttribute('data-rc-sig') !== sig) {
            if (bar && (remoteCastVolumeDragging || remoteCastScrubDragging)) {
                return;
            }
            bar = buildRemoteCastControlBar(bar, sig, view);
        }
        document.body.classList.add('bfx-remote-cast-bar-open');

        var fill = bar.querySelector('.bfx-rcast-progress-fill');
        if (fill) {
            fill.style.width = computeRemoteCastBarProgressPct(posTicks, runTicks).toFixed(2) + '%';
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
        syncOpenRemoteCastController();
    }

    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && state.remoteCastTarget) {
            remoteCastLastTickMs = Date.now();
            pollRemoteCastSessionState();
        }
    });

    function openRemoteCastControllerModal() {
        if (!state.remoteCastTarget || !canUseRemoteCastControl()) {
            openRemoteCastPickerModal({});
            return null;
        }
        if (remoteCastControllerModal && remoteCastControllerModal.modal && remoteCastControllerModal.modal.isConnected) {
            return remoteCastControllerModal;
        }

        var ctrlScrubDragging = false;
        var ctrlVolDragging = false;
        var lastStructSig = '';

        var m = openModal('<div class="bfx-rcast-ctrl-root" data-rc-ctrl-root="1"></div>', {
            className: 'bfx-rcast-controller-modal',
            onClose: function () {
                ctrlScrubDragging = false;
                ctrlVolDragging = false;
                cancelRemoteCastCtrlDrag();
                clearRemoteCastVolumeDebounce();
                if (remoteCastControllerModal && remoteCastControllerModal.modal === m.modal) {
                    remoteCastControllerModal = null;
                }
            }
        });

        function buildControllerInnerHtml(target, st, np, tl, opts) {
            var ps = tl.ps;
            var isPaused = Boolean(ps.IsPaused);
            var canSeek = Boolean(np && tl.runTicks > 0 && ps.CanSeek !== false);
            var cachedStreams = (np && np.Id && remoteCastItemStreamsCache[np.Id]) || (np && Array.isArray(np.MediaStreams) ? np.MediaStreams : []);
            var hasTracks = Boolean(np && (cachedStreams.some(function (s) { return s && (s.Type === 'Audio' || s.Type === 'Subtitle'); }) || remoteCastItemFetchInFlight[np.Id]));
            var canFullscreen = sessionSupportsCommand(st, 'ToggleFullscreen') || Boolean(target.isMpvShim);
            var devIcon = target.deviceIcon || classifyRemoteDeviceIcon(target.client, target.deviceName, target.isMpvShim);
            var artRaw = np && typeof getItemPosterUrl === 'function' ? getItemPosterUrl(np, 320) : '';
            var artUrl = artRaw ? safeHttpOrRelativeUrl(artRaw) : '';
            var statusLabel = np ? (isPaused ? 'Paused' : 'Playing') : 'Ready';
            var statusCls = np ? (isPaused ? ' is-paused' : ' is-playing') : '';
            var subMeta = [];
            if (np) {
                if (np.Type === 'Episode' && typeof np.ParentIndexNumber === 'number' && typeof np.IndexNumber === 'number') {
                    subMeta.push('S' + np.ParentIndexNumber + ' · E' + np.IndexNumber);
                }
                if (np.ProductionYear) {
                    subMeta.push(String(np.ProductionYear));
                }
                if (np.OfficialRating && typeof formatOfficialRating === 'function') {
                    var cleanRat = formatOfficialRating(np.OfficialRating);
                    if (cleanRat) { subMeta.push(cleanRat); }
                }
            }

            var stageHtml = np
                ? (''
                    + '<div class="bfx-rcast-ctrl-stage">'
                    + (artUrl ? '<img class="bfx-rcast-ctrl-stage-bg" src="' + escapeHtml(artUrl) + '" alt="" aria-hidden="true" loading="lazy"/>' : '')
                    + '  <div class="bfx-rcast-ctrl-poster">'
                    + (artUrl ? '<img src="' + escapeHtml(artUrl) + '" alt="" loading="lazy"/>' : icon('film'))
                    + '  </div>'
                    + '  <div class="bfx-rcast-ctrl-info">'
                    + '    <div class="bfx-rcast-ctrl-title" data-rc-ctrl="title">' + escapeHtml(np.Type === 'Episode' && np.SeriesName ? np.SeriesName : (np.Name || 'Now Playing')) + '</div>'
                    + (np.Type === 'Episode' && np.Name ? '<div class="bfx-rcast-ctrl-ep">' + escapeHtml(np.Name) + '</div>' : '')
                    + (subMeta.length ? '<div class="bfx-rcast-ctrl-meta">' + escapeHtml(subMeta.join(' · ')) + '</div>' : '')
                    + '  </div>'
                    + '</div>'
                    + (tl.runTicks > 0
                        ? (''
                            + '<div class="bfx-rcast-ctrl-timeline">'
                            + '  <input type="range" class="bfx-rcast-scrub" data-rc-ctrl="scrub" min="0" max="1000" step="1" value="0" aria-label="Playback position"' + (canSeek ? '' : ' disabled') + '/>'
                            + '  <div class="bfx-rcast-ctrl-times">'
                            + '    <span data-rc-ctrl="elapsed">0:00</span>'
                            + '    <span data-rc-ctrl="remaining">0:00</span>'
                            + '  </div>'
                            + '</div>')
                        : '')
                    + '<div class="bfx-rcast-ctrl-transport">'
                    + '  <button type="button" class="bfx-rcast-tbtn" data-rc-ctrl-act="prev" aria-label="Previous" title="Previous">' + icon('skipBack') + '</button>'
                    + (canSeek ? '  <button type="button" class="bfx-rcast-tbtn is-step" data-rc-ctrl-act="seek-back" aria-label="Back 10 seconds" title="Back 10s">-10s</button>' : '')
                    + '  <button type="button" class="bfx-rcast-tbtn is-primary" data-rc-ctrl-act="playpause"></button>'
                    + (canSeek ? '  <button type="button" class="bfx-rcast-tbtn is-step" data-rc-ctrl-act="seek-fwd" aria-label="Forward 30 seconds" title="Forward 30s">+30s</button>' : '')
                    + '  <button type="button" class="bfx-rcast-tbtn" data-rc-ctrl-act="next" aria-label="Next" title="Next">' + icon('skipForward') + '</button>'
                    + '</div>')
                : (''
                    + '<div class="bfx-rcast-ctrl-idle">'
                    + '  <div class="bfx-rcast-ctrl-idle-ico">' + icon(devIcon) + '</div>'
                    + '  <div class="bfx-rcast-ctrl-idle-title">Ready on ' + escapeHtml(target.deviceName) + '</div>'
                    + '  <p class="bfx-rcast-ctrl-idle-desc">Play any movie, show, or album in StreamFlix and it will launch directly on this player.</p>'
                    + '</div>');

            var volumeHtml = '';
            if (target.supportsSetVolume !== false) {
                volumeHtml = ''
                    + '<div class="bfx-rcast-ctrl-vol">'
                    + '  <button type="button" class="bfx-rcast-btn" data-rc-ctrl-act="mute"></button>'
                    + '  <input type="range" class="bfx-rcast-ctrl-vol-range" data-rc-ctrl="volume" min="0" max="100" step="1" value="100" aria-label="Remote volume"/>'
                    + '  <span class="bfx-rcast-ctrl-vol-pct" data-rc-ctrl="vol-pct">100%</span>'
                    + '</div>';
            } else if (target.supportsVolumeSteps) {
                volumeHtml = ''
                    + '<div class="bfx-rcast-ctrl-vol is-steps">'
                    + '  <button type="button" class="bfx-rcast-btn" data-rc-ctrl-act="mute"></button>'
                    + '  <button type="button" class="streamflix-ghost-btn bfx-rcast-ctrl-step-btn" data-rc-ctrl-act="vol-down">Vol −</button>'
                    + '  <button type="button" class="streamflix-ghost-btn bfx-rcast-ctrl-step-btn" data-rc-ctrl-act="vol-up">Vol +</button>'
                    + '</div>';
            }

            var chipsHtml = '';
            if (np || canFullscreen) {
                chipsHtml = '<div class="bfx-rcast-ctrl-chips">'
                    + (hasTracks ? '<button type="button" class="bfx-rcast-chip-btn" data-rc-ctrl-act="tracks">' + icon('subtitles') + '<span>Audio &amp; Subs</span></button>' : '')
                    + (canFullscreen ? '<button type="button" class="bfx-rcast-chip-btn" data-rc-ctrl-act="fullscreen">' + icon('maximize') + '<span>Fullscreen</span></button>' : '')
                    + (np ? '<button type="button" class="bfx-rcast-chip-btn" data-rc-ctrl-act="stop">' + icon('stop') + '<span>Stop</span></button>' : '')
                    + (np && isSafeJellyfinSessionId(np.Id) ? '<button type="button" class="bfx-rcast-chip-btn" data-rc-ctrl-act="play-here">' + icon('play') + '<span>Play Here</span></button>' : '')
                    + '</div>';
            }

            return ''
                + '<span class="bfx-rcast-sheet-handle" aria-hidden="true"></span>'
                + '<div class="bfx-rcast-ctrl-head">'
                + '  <div class="bfx-rcast-ctrl-dev">'
                + '    <span class="bfx-rcast-ctrl-dev-ico">' + icon(devIcon) + '</span>'
                + '    <div class="bfx-rcast-ctrl-dev-copy">'
                + '      <div class="bfx-rcast-ctrl-dev-name">' + escapeHtml(target.deviceName) + '</div>'
                + '      <div class="bfx-rcast-ctrl-dev-sub">'
                + '        <span class="bfx-rcast-live-pill' + statusCls + '" data-rc-ctrl="status">' + escapeHtml(statusLabel) + '</span>'
                + '        <span>' + escapeHtml(target.client || 'Remote Player') + '</span>'
                + '      </div>'
                + '    </div>'
                + '  </div>'
                + '  <button type="button" class="bfx-rcast-ctrl-close" data-rc-ctrl-act="close" aria-label="Close remote">' + icon('close') + '</button>'
                + '</div>'
                + stageHtml
                + volumeHtml
                + chipsHtml
                + '<div class="streamflix-modal-actions bfx-rcast-ctrl-foot">'
                + '  <button type="button" class="streamflix-ghost-btn" data-rc-ctrl-act="switch">' + icon('cast') + '<span>Switch Device</span></button>'
                + '  <button type="button" class="streamflix-ghost-btn is-danger" data-rc-ctrl-act="disconnect">Disconnect</button>'
                + '</div>';
        }

        function bindControllerEvents(root) {
            cancelRemoteCastCtrlDrag();
            var ctrlCleanups = [];
            remoteCastCtrlDragCleanup = function () {
                for (var c = 0; c < ctrlCleanups.length; c++) {
                    try { ctrlCleanups[c](); } catch (eC) {}
                }
                ctrlCleanups = [];
                ctrlScrubDragging = false;
                ctrlVolDragging = false;
            };

            var actions = {
                close: function () { m.close(false); },
                prev: function () { sendRemoteCastPlaystate('PreviousTrack'); },
                next: function () { sendRemoteCastPlaystate('NextTrack'); },
                'seek-back': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks - 100000000); },
                'seek-fwd': function () { seekRemoteCastTo(getRemoteCastLiveTimeline().posTicks + 300000000); },
                playpause: function () {
                    var nextPaused = toggleRemoteCastFlag('IsPaused');
                    sendRemoteCastPlaystate(nextPaused ? 'Pause' : 'Unpause');
                },
                stop: function () { sendRemoteCastPlaystate('Stop'); },
                tracks: function () { openRemoteCastTracksModal(); },
                fullscreen: function () { sendRemoteCastCommand('ToggleFullscreen', {}); },
                'play-here': function () {
                    m.close(true);
                    transferRemotePlaybackToLocalDevice();
                },
                mute: function () {
                    sendRemoteCastCommand(toggleRemoteCastFlag('IsMuted') ? 'Mute' : 'Unmute', {});
                },
                'vol-down': function () { stepRemoteCastVolume(-10); },
                'vol-up': function () { stepRemoteCastVolume(10); },
                'switch': function () {
                    clearRemoteCastVolumeDebounce();
                    m.close(true);
                    openRemoteCastPickerModal({});
                },
                disconnect: function () {
                    clearRemoteCastTarget(false);
                }
            };
            Object.keys(actions).forEach(function (act) {
                var btn = root.querySelector('[data-rc-ctrl-act="' + act + '"]');
                if (btn) {
                    btn.addEventListener('click', actions[act]);
                }
            });

            var scrub = root.querySelector('[data-rc-ctrl="scrub"]');
            if (scrub && !scrub.disabled) {
                var updateScrubVisual = function (rawVal) {
                    var tl = getRemoteCastLiveTimeline();
                    var frac = Math.max(0, Math.min(1, (Number(rawVal) || 0) / 1000));
                    var previewTicks = Math.floor(tl.runTicks * frac);
                    scrub.style.setProperty('--bfx-scrub-pct', (frac * 100).toFixed(2) + '%');
                    var elEl = root.querySelector('[data-rc-ctrl="elapsed"]');
                    var remEl = root.querySelector('[data-rc-ctrl="remaining"]');
                    if (elEl) { elEl.textContent = formatRemoteClockTicks(previewTicks); }
                    if (remEl) { remEl.textContent = '-' + formatRemoteClockTicks(Math.max(0, tl.runTicks - previewTicks)); }
                    return previewTicks;
                };
                var endScrub = function () {
                    ctrlScrubDragging = false;
                    remoteCastScrubDragging = false;
                    window.removeEventListener('pointerup', endScrub);
                    window.removeEventListener('pointercancel', endScrub);
                };
                ctrlCleanups.push(endScrub);
                scrub.addEventListener('pointerdown', function () {
                    ctrlScrubDragging = true;
                    remoteCastScrubDragging = true;
                    window.addEventListener('pointerup', endScrub);
                    window.addEventListener('pointercancel', endScrub);
                });
                scrub.addEventListener('input', function () {
                    ctrlScrubDragging = true;
                    remoteCastScrubDragging = true;
                    remoteCastScrubPreviewTicks = updateScrubVisual(scrub.value);
                });
                scrub.addEventListener('change', function () {
                    var targetTicks = updateScrubVisual(scrub.value);
                    endScrub();
                    seekRemoteCastTo(targetTicks);
                });
            }

            var volRange = root.querySelector('[data-rc-ctrl="volume"]');
            if (volRange) {
                ctrlCleanups.push(bindRemoteCastVolumeSlider(volRange, {
                    onDragState: function (dragging) { ctrlVolDragging = dragging; },
                    onPreview: function (v) {
                        volRange.style.setProperty('--bfx-vol-pct', v + '%');
                        var pctEl = root.querySelector('[data-rc-ctrl="vol-pct"]');
                        if (pctEl) { pctEl.textContent = v + '%'; }
                    }
                }));
            }
        }

        function syncController() {
            var root = m.modal && m.modal.querySelector('[data-rc-ctrl-root="1"]');
            var target = state.remoteCastTarget;
            if (!root || !target) {
                return;
            }
            var st = state.remoteCastState || target;
            var np = st.nowPlayingItem || null;
            var tl = getRemoteCastLiveTimeline();
            var ps = tl.ps;
            var canSeek = Boolean(np && tl.runTicks > 0 && ps.CanSeek !== false);
            var canFullscreen = sessionSupportsCommand(st, 'ToggleFullscreen') || Boolean(target.isMpvShim);
            var devIcon = target.deviceIcon || classifyRemoteDeviceIcon(target.client, target.deviceName, target.isMpvShim);
            var artRaw = np && typeof getItemPosterUrl === 'function' ? getItemPosterUrl(np, 320) : '';
            var artUrl = artRaw ? safeHttpOrRelativeUrl(artRaw) : '';
            var cachedStreams = (np && np.Id && remoteCastItemStreamsCache[np.Id]) || (np && Array.isArray(np.MediaStreams) ? np.MediaStreams : []);
            var hasTracks = Boolean(np && (cachedStreams.some(function (s) { return s && (s.Type === 'Audio' || s.Type === 'Subtitle'); }) || remoteCastItemFetchInFlight[np.Id]));
            var structSig = [
                target.sessionId,
                target.deviceName || '',
                target.client || '',
                devIcon,
                np ? (np.Id || np.Name || '') : 'idle',
                np && isSafeJellyfinSessionId(np.Id) ? 'ph1' : 'ph0',
                tl.runTicks > 0 ? 'r1' : 'r0',
                canSeek ? 's1' : 's0',
                canFullscreen ? 'f1' : 'f0',
                hasTracks ? 't1' : 't0',
                target.supportsSetVolume !== false ? 'v1' : (target.supportsVolumeSteps ? 'vs' : 'v0'),
                artUrl
            ].join('|');

            if (structSig !== lastStructSig) {
                if (ctrlScrubDragging || ctrlVolDragging) {
                    return;
                }
                lastStructSig = structSig;
                root.innerHTML = buildControllerInnerHtml(target, st, np, tl, {});
                bindControllerEvents(root);
            }

            var isPaused = Boolean(ps.IsPaused);
            var statusEl = root.querySelector('[data-rc-ctrl="status"]');
            if (statusEl) {
                statusEl.textContent = np ? (isPaused ? 'Paused' : 'Playing') : 'Ready';
                statusEl.classList.toggle('is-playing', Boolean(np && !isPaused));
                statusEl.classList.toggle('is-paused', Boolean(np && isPaused));
            }
            setRemoteCastToggleButton(root.querySelector('[data-rc-ctrl-act="playpause"]'), isPaused, 'Play', 'Pause', 'play', 'pause');
            setRemoteCastToggleButton(root.querySelector('[data-rc-ctrl-act="mute"]'), Boolean(ps.IsMuted), 'Unmute', 'Mute', 'volumeOff', 'volume');

            if (!ctrlScrubDragging && tl.runTicks > 0) {
                var scrub = root.querySelector('[data-rc-ctrl="scrub"]');
                var pct = computeRemoteCastBarProgressPct(tl.posTicks, tl.runTicks);
                if (scrub) {
                    scrub.value = String(Math.round(pct * 10));
                    scrub.style.setProperty('--bfx-scrub-pct', pct.toFixed(2) + '%');
                }
                var elEl = root.querySelector('[data-rc-ctrl="elapsed"]');
                var remEl = root.querySelector('[data-rc-ctrl="remaining"]');
                if (elEl) { elEl.textContent = formatRemoteClockTicks(tl.posTicks); }
                if (remEl) { remEl.textContent = '-' + formatRemoteClockTicks(Math.max(0, tl.runTicks - tl.posTicks)); }
            }

            if (!ctrlVolDragging) {
                var vol = typeof ps.VolumeLevel === 'number' && isFinite(ps.VolumeLevel)
                    ? Math.max(0, Math.min(100, Math.round(ps.VolumeLevel)))
                    : 100;
                var volRange = root.querySelector('[data-rc-ctrl="volume"]');
                var pctEl = root.querySelector('[data-rc-ctrl="vol-pct"]');
                if (volRange) {
                    volRange.value = String(vol);
                    volRange.style.setProperty('--bfx-vol-pct', vol + '%');
                }
                if (pctEl) { pctEl.textContent = vol + '%'; }
            }
        }

        remoteCastControllerModal = {
            modal: m.modal,
            close: m.close,
            sync: syncController
        };
        syncController();
        pollRemoteCastSessionState();
        return remoteCastControllerModal;
    }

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
        var hasBrowserCastApi = Boolean(
            castBtnNative
            || (window.chrome && window.chrome.cast && typeof window.chrome.cast.requestSession === 'function')
            || (window.cast && window.cast.framework && typeof window.cast.framework.CastContext === 'function')
        );

        var m = openModal(''
            + '<span class="bfx-rcast-sheet-handle" aria-hidden="true"></span>'
            + '<div class="bfx-cs-head bfx-rcast-modal-head">'
            + '  <div class="bfx-cs-head-ico">' + icon('cast') + '</div>'
            + '  <div class="bfx-cs-head-copy">'
            + '    <h2>Play on Device</h2>'
            + '    <p class="streamflix-modal-text">'
            + (hasItemToCast
                ? ('Choose a player for &ldquo;' + escapeHtml(itemTitle) + '&rdquo;.')
                : 'Choose a Jellyfin player or cast device on your network.')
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
            + '  <button type="button" class="streamflix-ghost-btn" data-rc-pick="close">Close</button>'
            + '</div>', { className: 'bfx-rcast-picker-modal' });

        var listEl = m.modal.querySelector('[data-rc-pick="list"]');
        var refreshBtn = m.modal.querySelector('[data-rc-pick="refresh"]');

        function buildChromecastRowHtml() {
            if (!hasBrowserCastApi) {
                return '';
            }
            var insecureHint = (typeof window.isSecureContext === 'boolean' && !window.isSecureContext)
                ? 'Google Cast requires HTTPS (or localhost); other native players still work'
                : 'Open browser Chromecast / Jellyfin Play On selector';
            return ''
                + '<div class="bfx-rcast-device-row bfx-rcast-chromecast-row">'
                + '  <button type="button" class="bfx-rcast-device-main" data-rc-pick="native-cast">'
                + '    <span class="bfx-rcast-device-ico">' + icon('cast') + '</span>'
                + '    <span class="bfx-rcast-device-copy">'
                + '      <span class="bfx-rcast-device-title"><span>Chromecast / Browser Cast</span></span>'
                + '      <span class="bfx-rcast-device-sub">' + escapeHtml(insecureHint) + '</span>'
                + '    </span>'
                + '    <span class="bfx-rcast-device-act">' + icon('chevronRight') + '</span>'
                + '  </button>'
                + '</div>';
        }

        function bindChromecastRow() {
            var nativeBtn = listEl && listEl.querySelector('[data-rc-pick="native-cast"]');
            if (nativeBtn) {
                nativeBtn.addEventListener('click', function () {
                    if (state.remoteCastTarget) {
                        clearRemoteCastTarget(true);
                    }
                    m.close(true);
                    openNativeHeaderMenu('cast', { forceNative: true });
                });
            }
        }

        function renderDeviceList(sessions, errMsg) {
            if (!listEl || !m.modal.isConnected) {
                return;
            }
            var castRowHtml = buildChromecastRowHtml();
            if (errMsg) {
                listEl.innerHTML = '<div class="bfx-rcast-empty">'
                    + '<p>' + escapeHtml(errMsg) + '</p>'
                    + '</div>' + castRowHtml;
                bindChromecastRow();
                return;
            }
            if (!sessions.length) {
                listEl.innerHTML = ''
                    + castRowHtml
                    + '<div class="bfx-rcast-empty">'
                    + '  <div class="bfx-rcast-empty-title">No controllable Jellyfin players online</div>'
                    + '  <p class="bfx-rcast-empty-desc">Open a Jellyfin TV, desktop, or mobile app signed into your account on this server, then tap Refresh.</p>'
                    + '  <button type="button" class="streamflix-btn-secondary bfx-rcast-qc-btn" data-rc-pick="quick-connect">' + icon('tv') + '<span>Authorize with Quick Connect</span></button>'
                    + '</div>';
                bindChromecastRow();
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
                var devIcon = sess.deviceIcon || classifyRemoteDeviceIcon(sess.client, sess.deviceName, sess.isMpvShim);
                var npArtRaw = sess.nowPlayingItem && typeof getItemPosterUrl === 'function' ? getItemPosterUrl(sess.nowPlayingItem, 96) : '';
                var npArt = npArtRaw ? safeHttpOrRelativeUrl(npArtRaw) : '';
                var npPaused = Boolean(sess.playState && sess.playState.IsPaused);
                var npLine = unsupported
                    ? ('Cannot play ' + (castIsPhoto ? 'photos' : 'audio'))
                    : (sess.nowPlayingItem
                        ? ((npPaused ? 'Paused: ' : 'Playing: ') + formatRemoteNowPlayingTitle(sess.nowPlayingItem))
                        : 'Ready to play');
                var subLine = (sess.client || 'Jellyfin Client')
                    + (sess.appVersion ? (' v' + sess.appVersion) : '')
                    + ' · ' + npLine;
                var showQueueNext = hasItemToCast && !unsupported && Boolean(sess.nowPlayingItem)
                    && castItem.Type !== 'TvChannel' && !castIsPhoto;
                var showOpenRemote = !hasItemToCast && isConn;
                var statusBadgeHtml = isConn
                    ? '<span class="bfx-rcast-live-pill">Connected</span>'
                    : (sess.nowPlayingItem ? '<span class="bfx-rcast-live-pill is-playing">' + (npPaused ? 'Paused' : 'Playing') + '</span>' : '');
                return ''
                    + '<div class="bfx-rcast-device-row' + (isConn ? ' is-connected' : '') + '">'
                    + '  <button type="button" class="bfx-rcast-device-main" data-rc-idx="' + idx + '"' + (unsupported ? ' disabled aria-disabled="true"' : '') + '>'
                    + '    <span class="bfx-rcast-device-ico' + (npArt ? ' has-art' : '') + '">'
                    + (npArt ? '<img src="' + escapeHtml(npArt) + '" alt="" loading="lazy"/>' : icon(devIcon))
                    + '    </span>'
                    + '    <span class="bfx-rcast-device-copy">'
                    + '      <span class="bfx-rcast-device-title">'
                    + '        <span>' + escapeHtml(sess.deviceName) + '</span>'
                    + statusBadgeHtml
                    + '      </span>'
                    + '      <span class="bfx-rcast-device-sub">' + escapeHtml(subLine) + '</span>'
                    + '    </span>'
                    + '    <span class="bfx-rcast-device-act">' + (hasItemToCast ? icon('play') : icon('chevronRight')) + '</span>'
                    + '  </button>'
                    + (showQueueNext
                        ? '<button type="button" class="bfx-rcast-queue-btn" data-rc-queue-idx="' + idx + '" title="Queue next on this player">Queue Next</button>'
                        : (showOpenRemote
                            ? '<button type="button" class="bfx-rcast-queue-btn" data-rc-open-ctrl="' + idx + '" title="Open remote controls">Remote</button>'
                            : ''))
                    + '</div>';
            }).join('') + castRowHtml;
            bindChromecastRow();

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
                        cmd,
                        options.mediaSourceId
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
                    var wasAlreadyConn = Boolean(activeSid && sess.sessionId === activeSid);
                    var willOpenRemote = !hasItemToCast && Boolean(sess.nowPlayingItem || wasAlreadyConn);
                    setRemoteCastTarget(sess, { silent: hasItemToCast || willOpenRemote });
                    m.close(true);
                    if (hasItemToCast) {
                        dispatchSelectedDevicePlay(sess, 'PlayNow');
                    } else if (willOpenRemote) {
                        openRemoteCastControllerModal();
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

            Array.prototype.forEach.call(listEl.querySelectorAll('[data-rc-open-ctrl]'), function (btn) {
                btn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    m.close(true);
                    openRemoteCastControllerModal();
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
            openRemoteCastControllerModal();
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
                if (state.remoteCastTarget && canUseRemoteCastControl()) {
                    openRemoteCastControllerModal();
                } else if (canUseRemoteCastControl()) {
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
