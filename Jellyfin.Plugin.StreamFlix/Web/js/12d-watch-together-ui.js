/* StreamFlix Client (12d) — Watch Together Rooms, Invites, QR & Modal Interface */
    /* ======================================================================
       PART B2. WATCH PARTY ROOM MANAGEMENT, INVITES & MODAL INTERFACE
       ====================================================================== */
    function formatWatchPartyClock(sec) {
        return formatClockSeconds(sec, true);
    }

    function formatWatchPartyMediaLabel(roomOrItem) {
        if (!roomOrItem) {
            return '';
        }
        var series = roomOrItem.seriesName || roomOrItem.SeriesName || '';
        var name = roomOrItem.itemName || roomOrItem.Name || '';
        var sNum = roomOrItem.seasonNumber != null ? roomOrItem.seasonNumber : roomOrItem.ParentIndexNumber;
        var eNum = roomOrItem.episodeNumber != null ? roomOrItem.episodeNumber : roomOrItem.IndexNumber;
        if (series) {
            var epTag = (sNum != null && eNum != null) ? ('S' + sNum + ':E' + eNum) : '';
            return [series, epTag, name].filter(Boolean).join(' · ');
        }
        return name || '';
    }

    function getActiveWatchPartyParticipantCount() {
        var g = watchPartyState.activeGroup;
        if (!g) {
            return 0;
        }
        if (typeof g.participantCount === 'number' && g.participantCount > 0) {
            return g.participantCount;
        }
        if (Array.isArray(g.participants) && g.participants.length > 0) {
            return g.participants.length;
        }
        return 1;
    }

    function syncWatchPartyIndicators() {
        var activeGroup = isWatchTogetherEnabled() ? watchPartyState.activeGroup : null;
        var count = activeGroup ? getActiveWatchPartyParticipantCount() : 0;
        var roomTitle = activeGroup ? (activeGroup.name || activeGroup.GroupName || 'Watch Party') : '';
        var coWatchList = getActiveCoWatchProfiles();
        var coWatchCount = coWatchList.length;
        var coWatchNames = coWatchList.map(function (p) { return p.name; }).filter(Boolean).join(', ');
        var hasAnyLive = Boolean(activeGroup || coWatchCount > 0);
        var isCoWatchOnly = Boolean(!activeGroup && coWatchCount > 0);

        // 1. Desktop / Tablet / TV top-right profile pill indicator
        var profBtn = document.getElementById('streamflix-header-profile-btn');
        if (profBtn) {
            var wpChip = profBtn.querySelector('.streamflix-header-watchparty');
            if (hasAnyLive && !wpChip) {
                wpChip = document.createElement('span');
                wpChip.className = 'streamflix-header-watchparty';
                profBtn.insertBefore(wpChip, profBtn.firstChild);
            } else if (!hasAnyLive && wpChip && wpChip.parentNode) {
                wpChip.parentNode.removeChild(wpChip);
                wpChip = null;
            }
            if (wpChip && hasAnyLive) {
                wpChip.classList.toggle('is-cowatch', isCoWatchOnly);
                var wantedHtml = activeGroup
                    ? ('<span class="bfx-wp-pulse-dot" aria-hidden="true"></span><span class="bfx-wp-chip-count">' + count + '</span>')
                    : (icon('users') + '<span class="bfx-wp-chip-count">+' + coWatchCount + '</span>');
                if (wpChip.innerHTML !== wantedHtml) {
                    wpChip.innerHTML = wantedHtml;
                }
                wpChip.title = activeGroup
                    ? ('In Watch Together: ' + roomTitle + ' (' + count + ')' + (coWatchNames ? (' · Watching with ' + coWatchNames) : ''))
                    : ('Watching with ' + coWatchNames + ' (progress mirrored)');
            }
        }

        // 2. Mobile floating dock profile avatar live dot
        var dockBtn = document.getElementById('bfx-dock-profile-btn');
        if (dockBtn) {
            var dockDot = dockBtn.querySelector('.bfx-dock-wp-dot');
            if (hasAnyLive && !dockDot) {
                dockDot = document.createElement('span');
                dockDot.className = 'bfx-dock-wp-dot';
                dockDot.setAttribute('aria-hidden', 'true');
                var av = dockBtn.querySelector('.bfx-dock-avatar');
                if (av) {
                    av.appendChild(dockDot);
                }
            } else if (!hasAnyLive && dockDot && dockDot.parentNode) {
                dockDot.parentNode.removeChild(dockDot);
                dockDot = null;
            }
            if (dockDot) {
                dockDot.classList.toggle('is-cowatch', isCoWatchOnly);
            }
        }

        // 3. Detail modal button state if open
        var detailWpBtn = document.getElementById('streamflix-modal-watchparty-btn');
        if (detailWpBtn) {
            detailWpBtn.classList.toggle('active', hasAnyLive);
            detailWpBtn.classList.toggle('is-live', hasAnyLive);
        }

        // 4. Video OSD button state if player is active
        var osdBtn = document.querySelector('#videoOsdPage .streamflix-osd-watchparty-btn');
        if (osdBtn) {
            var showOsd = isWatchTogetherEnabled();
            osdBtn.classList.toggle('hide', !showOsd);
            osdBtn.classList.toggle('is-live', hasAnyLive);
            osdBtn.classList.toggle('is-cowatch', isCoWatchOnly);
            osdBtn.title = activeGroup
                ? ('Watch Together · ' + roomTitle + (coWatchNames ? (' · With ' + coWatchNames) : ''))
                : (coWatchNames ? ('Watching with ' + coWatchNames + ' (progress mirrored)') : 'Watch Together');
            osdBtn.setAttribute('aria-label', osdBtn.title);
            var badge = osdBtn.querySelector('.bfx-osd-wp-badge');
            if (hasAnyLive) {
                if (!badge) {
                    badge = document.createElement('span');
                    badge.className = 'bfx-osd-wp-badge';
                    osdBtn.appendChild(badge);
                }
                badge.textContent = activeGroup ? String(count) : ('+' + coWatchCount);
            } else if (badge && badge.parentNode) {
                badge.parentNode.removeChild(badge);
            }
        }
        syncInPlayerWatchPartyChat(activeGroup);
    }

    function capturePendingWatchPartyFromUrl() {
        try {
            var searchStr = (window.location.search || '').replace(/^\?/, '');
            var hashStr = window.location.hash || '';
            var combined = searchStr + '&' + hashStr;
            if (combined.indexOf('watchparty=') === -1) {
                return null;
            }
            var extractParam = function (name) {
                var m = combined.match(new RegExp('(?:[#?&/]|^)' + name + '=([^&#]+)'));
                if (!m) {
                    return '';
                }
                try {
                    return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
                } catch (e) {
                    return m[1].trim();
                }
            };
            var roomCode = extractWatchPartyCodeFromInput(extractParam('watchparty'));
            var rawItem = extractParam('wpitem');
            if (!roomCode) {
                return null;
            }
            var payload = {
                roomId: roomCode,
                itemId: /^[0-9a-f-]{32,36}$/i.test(rawItem) ? rawItem : '',
                capturedAt: Date.now()
            };
            sessionStorage.setItem(PENDING_WATCHPARTY_KEY, JSON.stringify(payload));

            var hasAuthCallback = /(?:^|[?&])(access_token|sf_oidc|sf_oidc_error|sf_guest|sf_guest_error)=/.test(window.location.search || '');
            if (!hasAuthCallback && window.location.search && window.location.search.indexOf('watchparty=') !== -1) {
                var cleanedSearch = window.location.search
                    .replace(/([?&])watchparty=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                    .replace(/([?&])wpitem=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                    .replace(/[?&]$/, '');
                var cleanHash = (window.location.hash || '#/home')
                    .replace(/([?&])watchparty=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                    .replace(/([?&])wpitem=[^&#]*(&?)/gi, function (_, p1, p2) { return p2 ? p1 : ''; })
                    .replace(/[?&]$/, '');
                window.history.replaceState(null, document.title, window.location.pathname + cleanedSearch + cleanHash);
            }
            return payload;
        } catch (e) {
            return null;
        }
    }

    function refreshWatchPartyRoomsList(silent) {
        if (!isWatchTogetherEnabled()) {
            watchPartyState.groups = [];
            return Promise.resolve([]);
        }
        var profId = (state.activeProfile && state.activeProfile.id) || '';
        watchPartyState.loading = true;
        return apiFetch('/StreamFlix/WatchParty/Rooms?profileId=' + encodeURIComponent(profId)).then(function (res) {
            watchPartyState.loading = false;
            var rawRooms = res && (Array.isArray(res.rooms) ? res.rooms : (Array.isArray(res.Rooms) ? res.Rooms : []));
            var rooms = normalizeWatchPartyRoomsArray(rawRooms);
            watchPartyState.groups = rooms;
            return rooms;
        }).catch(function (err) {
            watchPartyState.loading = false;
            if (!silent) {
                showToast((err && err.message) || 'Could not load Watch Together rooms.', 'error');
            }
            return watchPartyState.groups || [];
        });
    }

    function createWatchPartyRoom(roomName, createOpts) {
        createOpts = createOpts || {};
        var prof = state.activeProfile || {};
        var cleanName = String(roomName || '').trim().slice(0, 64);
        if (!cleanName) {
            cleanName = (prof.name || 'StreamFlix') + '\'s Watch Party';
        }
        var body = {
            name: cleanName,
            participantId: getMyWatchPartyParticipantId(),
            profileId: prof.id || '',
            displayName: prof.name || '',
            avatarEmoji: prof.icon || '🎬',
            avatarColorHex: prof.color || '#E50914',
            hostControlOnly: Boolean(createOpts.hostControlOnly)
        };
        var it = createOpts.playableItem;
        if (it && it.Id) {
            body.itemId = it.Id;
            body.itemName = it.Name || '';
            body.seriesName = it.SeriesName || '';
            if (it.ParentIndexNumber != null) {
                body.seasonNumber = Number(it.ParentIndexNumber);
            }
            if (it.IndexNumber != null) {
                body.episodeNumber = Number(it.IndexNumber);
            }
            body.itemType = it.Type || '';
            if (it.RunTimeTicks && Number(it.RunTimeTicks) > 0) {
                body.runTimeTicks = Number(it.RunTimeTicks);
            }
            body.startPositionSeconds = Math.max(0, Number(createOpts.startPositionSeconds) || 0);
            body.isPlaying = Boolean(createOpts.isPlaying);
        }

        var t0 = Date.now();
        return apiFetch('/StreamFlix/WatchParty/Create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function (res) {
            var rtt = Date.now() - t0;
            wpSync.joinedAtMs = Date.now();
            var rawRooms = res && (Array.isArray(res.rooms) ? res.rooms : (Array.isArray(res.Rooms) ? res.Rooms : null));
            if (rawRooms) {
                watchPartyState.groups = normalizeWatchPartyRoomsArray(rawRooms);
            }
            var rawRoom = res && (res.room || res.Room);
            var normRoom = normalizeWatchPartyRoomSnapshot(rawRoom);
            if (normRoom && normRoom.roomId) {
                if (createOpts.suppressImmediateAutoFollow && normRoom.itemId) {
                    markWatchPartyRoomItemAutoLaunched(normRoom.roomId, normRoom.itemId);
                }
                var applied = applyIncomingRoomSnapshot(normRoom, rtt, { forceReconcile: true });
                if (applied && applied.roomId) {
                    return applied;
                }
            }
            throw new Error((res && (res.message || res.Message)) || 'Could not start Watch Party.');
        });
    }

    function joinWatchPartyRoom(rawRoomCode) {
        var code = extractWatchPartyCodeFromInput(rawRoomCode);
        if (!code) {
            return Promise.reject(new Error('Enter a valid Watch Party room code or link.'));
        }
        var prof = state.activeProfile || {};
        var t0 = Date.now();
        return apiFetch('/StreamFlix/WatchParty/Join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                roomId: code,
                participantId: getMyWatchPartyParticipantId(),
                profileId: prof.id || '',
                displayName: prof.name || '',
                avatarEmoji: prof.icon || '🎬',
                avatarColorHex: prof.color || '#E50914'
            })
        }).then(function (res) {
            var rtt = Date.now() - t0;
            wpSync.joinedAtMs = Date.now();
            wpSync.autoLaunchedRoomItemKey = '';
            wpSync.lastAutoLaunchItemId = '';
            var rawRooms = res && (Array.isArray(res.rooms) ? res.rooms : (Array.isArray(res.Rooms) ? res.Rooms : null));
            if (rawRooms) {
                watchPartyState.groups = normalizeWatchPartyRoomsArray(rawRooms);
            }
            var rawRoom = res && (res.room || res.Room);
            var applied = applyIncomingRoomSnapshot(rawRoom, rtt, { forceReconcile: true });
            if (applied && applied.roomId) {
                return applied;
            }
            throw new Error((res && (res.message || res.Message)) || 'Could not join Watch Party.');
        });
    }

    function leaveWatchPartyRoom(closeRoomForAll) {
        var prevRoomId = watchPartyState.joinedGroupId || (watchPartyState.activeGroup && watchPartyState.activeGroup.roomId) || '';
        var prof = state.activeProfile || {};
        setJoinedWatchPartyGroupId('');
        watchPartyState.activeGroup = null;
        watchPartyState.targetItem = null;
        stopWatchPartySyncEngine();
        syncWatchPartyIndicators();

        if (!prevRoomId) {
            return Promise.resolve();
        }
        return apiFetch('/StreamFlix/WatchParty/Leave', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                roomId: prevRoomId,
                participantId: getMyWatchPartyParticipantId(),
                profileId: prof.id || '',
                closeRoom: Boolean(closeRoomForAll)
            })
        }).then(function (res) {
            var rawRooms = res && (Array.isArray(res.rooms) ? res.rooms : (Array.isArray(res.Rooms) ? res.Rooms : null));
            if (rawRooms) {
                watchPartyState.groups = normalizeWatchPartyRoomsArray(rawRooms);
            }
        }).catch(function () {});
    }

    function deleteWatchPartyRoom(rawRoomCode) {
        var code = extractWatchPartyCodeFromInput(rawRoomCode || watchPartyState.joinedGroupId || (watchPartyState.activeGroup && watchPartyState.activeGroup.roomId) || '');
        if (!code) {
            return Promise.reject(new Error('Invalid Watch Party room code.'));
        }
        var prof = state.activeProfile || {};
        var wasMyActiveRoom = (watchPartyState.joinedGroupId && watchPartyState.joinedGroupId.toUpperCase() === code)
            || (watchPartyState.activeGroup && watchPartyState.activeGroup.roomId === code);

        if (wasMyActiveRoom) {
            setJoinedWatchPartyGroupId('');
            watchPartyState.activeGroup = null;
            watchPartyState.targetItem = null;
            stopWatchPartySyncEngine();
            syncWatchPartyIndicators();
        }

        return apiFetch('/StreamFlix/WatchParty/Delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                roomId: code,
                participantId: getMyWatchPartyParticipantId(),
                profileId: prof.id || ''
            })
        }).then(function (res) {
            var rawRooms = res && (Array.isArray(res.rooms) ? res.rooms : (Array.isArray(res.Rooms) ? res.Rooms : null));
            if (rawRooms) {
                watchPartyState.groups = normalizeWatchPartyRoomsArray(rawRooms);
            } else {
                watchPartyState.groups = (watchPartyState.groups || []).filter(function (g) {
                    return g && g.roomId !== code;
                });
            }
            return res;
        });
    }

    function buildWatchPartyInviteUrl(roomId) {
        var base = resolveWindowHttpOrigin() + (window.location.pathname || '/web/');
        return base + '?watchparty=' + encodeURIComponent(roomId) + '#/home';
    }

    function appendWatchPartyQueryToGuestUrl(guestUrl, roomId) {
        if (!guestUrl || !roomId) {
            return guestUrl || '';
        }
        var sep = guestUrl.indexOf('?') === -1 ? '?' : '&';
        return guestUrl + sep + 'watchparty=' + encodeURIComponent(roomId);
    }

    function processPendingWatchPartyIfReady() {
        if (watchPartyState.processingPending) {
            return;
        }
        if (!state.configFresh || !state.activeProfile || !state.activeProfile.accessToken || isGateOpen()) {
            return;
        }
        var raw = null;
        try {
            raw = sessionStorage.getItem(PENDING_WATCHPARTY_KEY);
        } catch (e) {}
        if (!raw) {
            var wpGuestScope = typeof getWatchPartyGuestScope === 'function' ? getWatchPartyGuestScope() : null;
            var autoRoomId = watchPartyState.joinedGroupId || (wpGuestScope && wpGuestScope.roomId) || '';
            if (autoRoomId && !watchPartyState.activeGroup && isWatchTogetherEnabled()) {
                watchPartyState.processingPending = true;
                joinWatchPartyRoom(autoRoomId).then(function (room) {
                    watchPartyState.processingPending = false;
                    if (room && !room.itemId && !isVideoPlayerActive() && wpGuestScope && !document.getElementById('bfx-wp-modal-root')) {
                        openWatchTogetherModal({});
                    }
                }).catch(function (err) {
                    watchPartyState.processingPending = false;
                    var isTerminal = !err || err.status === 401 || err.status === 403 || err.status === 404;
                    if (isTerminal) {
                        setJoinedWatchPartyGroupId('');
                        syncWatchPartyIndicators();
                        if (wpGuestScope && typeof detachEndedWatchPartyCleanly === 'function') {
                            detachEndedWatchPartyCleanly(true);
                        }
                    }
                });
            }
            return;
        }

        var pending = null;
        try {
            pending = JSON.parse(raw);
        } catch (e) {
            try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmBad) {}
            return;
        }
        var code = pending && extractWatchPartyCodeFromInput(pending.roomId || pending.groupId);
        if (!code) {
            try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmEmpty) {}
            return;
        }
        if (pending.capturedAt && (Date.now() - Number(pending.capturedAt)) > 6 * 3600 * 1000) {
            try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmOld) {}
            return;
        }
        if (isKidsProfileActive()) {
            try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmKids) {}
            showToast('Switch to a non-Kids profile to join Watch Together.', 'info');
            return;
        }
        if (!isWatchTogetherEnabled()) {
            return;
        }

        watchPartyState.processingPending = true;
        joinWatchPartyRoom(code).then(function (room) {
            watchPartyState.processingPending = false;
            try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmDone) {}
            var roomLabel = (room && room.name) ? ('“' + room.name + '”') : ('Room ' + code);
            showToast('Joined ' + roomLabel + '!', 'success');
            // If room has no active media yet, open the Watch Together lobby modal so the viewer sees connected members
            if (room && !room.itemId && !isVideoPlayerActive() && !document.getElementById('bfx-wp-modal-root')) {
                openWatchTogetherModal({});
            }
        }).catch(function (err) {
            watchPartyState.processingPending = false;
            var isTerminal = !err || err.status === 401 || err.status === 403 || err.status === 404;
            if (isTerminal) {
                try { sessionStorage.removeItem(PENDING_WATCHPARTY_KEY); } catch (eRmErr) {}
                var wpScopeErr = typeof getWatchPartyGuestScope === 'function' ? getWatchPartyGuestScope() : null;
                if (wpScopeErr && typeof detachEndedWatchPartyCleanly === 'function') {
                    detachEndedWatchPartyCleanly(true, (err && err.rawMessage) || 'This Watch Party has ended.');
                    return;
                }
                showToast((err && err.message) || 'That Watch Party room is no longer active.', 'info');
            }
        });
    }

/* StreamFlix Client (12e) — Watch Together Interactive Modal */
    function openWatchPartyQrZoomModal(opts) {
        opts = opts || {};
        if (!opts.qrSvg) {
            return null;
        }
        var isGuestCombo = opts.mode === 'guest';
        var kickerText = isGuestCombo ? 'WATCH PARTY + MOVIE GUEST PASS' : 'HOUSEHOLD WATCH PARTY';
        var roomTitle = String(opts.roomName || 'Watch Party');
        var roomCode = String(opts.roomCode || '').trim().toUpperCase();
        var subHtml = isGuestCombo
            ? ('One QR for everyone: signed-in household members join with their own profile; friends sign in as <strong>' + escapeHtml(opts.profileName || 'Guest') + '</strong> for this movie &amp; Watch Party only.')
            : 'Scan with a phone camera to open your server and jump straight into this Watch Party.';

        var priorFocus = document.activeElement;
        var zm = openModal(''
            + '<div class="bfx-wp-qr-zoom-head">'
            + '  <span class="bfx-wp-qr-zoom-kicker' + (isGuestCombo ? ' is-guest' : '') + '">' + icon(isGuestCombo ? 'ticket' : 'qr') + '<span>' + kickerText + '</span></span>'
            + '  <h2 class="bfx-wp-qr-zoom-title">' + escapeHtml(roomTitle) + '</h2>'
            + '  <p class="streamflix-modal-text bfx-wp-qr-zoom-sub">' + subHtml + '</p>'
            + '</div>'
            + '<div class="bfx-wp-qr-zoom-stage">'
            + '  <div class="bfx-wp-qr-zoom-frame' + (isGuestCombo ? ' is-guest' : '') + '" id="bfx-wp-qr-zoom-host" aria-label="' + escapeHtml(isGuestCombo ? 'Guest Pass Watch Party QR Code' : 'Household Watch Party QR Code') + '"></div>'
            + '</div>'
            + (roomCode
                ? ('<div class="bfx-wp-qr-zoom-code-wrap">'
                    + '  <button type="button" class="bfx-wp-code-badge bfx-wp-qr-zoom-code" id="bfx-wp-qr-zoom-code-btn" title="Copy room code">'
                    + '    <span class="bfx-wp-code-prefix">CODE</span>'
                    + '    <span class="bfx-wp-code-val">' + escapeHtml(roomCode) + '</span>'
                    + icon('copy')
                    + '  </button>'
                    + '</div>')
                : '')
            + '<div class="streamflix-modal-actions bfx-wp-qr-zoom-actions">'
            + (opts.url ? '  <button type="button" class="streamflix-btn-primary" id="bfx-wp-qr-zoom-copy-btn">' + iconLabel('copy', isGuestCombo ? 'Copy Guest Link' : 'Copy Invite Link') + '</button>' : '')
            + '  <button type="button" class="streamflix-ghost-btn" data-act="close">Close</button>'
            + '</div>', {
            className: 'streamflix-modal-sm bfx-wp-qr-zoom-modal',
            allowInVideoPlayer: true,
            onClose: function () {
                if (typeof opts.onClose === 'function') {
                    opts.onClose(priorFocus);
                }
            }
        });

        mountSanitizedQrSvg(zm.modal.querySelector('#bfx-wp-qr-zoom-host'), opts.qrSvg);
        var closeBtn = zm.modal.querySelector('[data-act="close"]');
        if (closeBtn) {
            closeBtn.addEventListener('click', function () { zm.close(false); });
        }
        var copyCodeBtn = zm.modal.querySelector('#bfx-wp-qr-zoom-code-btn');
        if (copyCodeBtn && roomCode) {
            copyCodeBtn.addEventListener('click', function () {
                copyTextToClipboard(roomCode, 'Room code ' + roomCode + ' copied!');
            });
        }
        var copyUrlBtn = zm.modal.querySelector('#bfx-wp-qr-zoom-copy-btn');
        if (copyUrlBtn && opts.url) {
            copyUrlBtn.addEventListener('click', function () {
                copyTextToClipboard(opts.url, isGuestCombo ? 'Guest Watch Party link copied!' : 'Watch Party invite link copied!');
            });
        }
        var initialFocus = copyUrlBtn || closeBtn;
        setTimeout(function () {
            if (initialFocus && !zm.isClosed()) {
                try { initialFocus.focus({ preventScroll: true }); } catch (e) {}
            }
        }, 40);
        return zm;
    }

    function openWatchTogetherModal(opts) {
        opts = opts || {};
        if (!isWatchTogetherEnabled()) {
            return;
        }

        var inPlayerNow = isVideoPlayerActive();
        var rawContextItem = opts.item || (inPlayerNow && osdState && osdState.info ? osdState.info : null) || watchPartyState.targetItem || null;
        var resolvedPlayable = opts.playableTarget || rawContextItem || null;
        if (rawContextItem && rawContextItem.Id) {
            watchPartyState.targetItem = rawContextItem;
        }

        var defaultRoomName = ((state.activeProfile && state.activeProfile.name) || 'StreamFlix') + '\'s Watch Party';
        var selectedStartMode = inPlayerNow ? 'live' : 'beginning';
        var hostLockCreate = false;
        var draftJoinValue = '';
        watchPartyState.guestInviteByRoomId = watchPartyState.guestInviteByRoomId || {};
        var initialRoomId = (watchPartyState.activeGroup && watchPartyState.activeGroup.roomId) || '';
        var guestInvitePass = (initialRoomId && watchPartyState.guestInviteByRoomId[initialRoomId]) || null;
        var householdQrByRoomId = {};
        var selectedGuestProfileId = 'auto_guest';
        var activeQrZoom = null;
        var modalClosed = false;
        var liveClockTimer = null;

        var m = openModal('<div id="bfx-wp-modal-root" class="bfx-wp-root"><div class="bfx-wp-loading"><div class="streamflix-spinner-ring"></div><span>Loading Watch Together…</span></div></div>', {
            className: 'streamflix-modal-wide bfx-wp-modal',
            allowInVideoPlayer: true,
            onClose: function () {
                modalClosed = true;
                if (activeQrZoom) {
                    activeQrZoom.close(false);
                }
                if (liveClockTimer) {
                    clearInterval(liveClockTimer);
                    liveClockTimer = null;
                }
                if (watchPartyState.onModalRoomUpdated === onLiveRoomPush) {
                    watchPartyState.onModalRoomUpdated = null;
                }
            }
        });
        var rootEl = m.modal.querySelector('#bfx-wp-modal-root');

        // One zoom at a time; it closes itself when the room ends/changes and restores focus to its thumbnail.
        function openQrZoom(zoomOpts) {
            if (activeQrZoom || modalClosed) {
                return;
            }
            var fallbackSel = zoomOpts.mode === 'guest' ? '#bfx-wp-guest-qr-btn' : '#bfx-wp-household-qr-btn';
            zoomOpts.onClose = function (priorFocus) {
                activeQrZoom = null;
                if (modalClosed) {
                    return;
                }
                var target = (priorFocus && document.contains(priorFocus)) ? priorFocus : rootEl.querySelector(fallbackSel);
                if (target) {
                    setTimeout(function () {
                        try { target.focus({ preventScroll: true }); } catch (e) {}
                    }, 20);
                }
            };
            activeQrZoom = openWatchPartyQrZoomModal(zoomOpts);
            if (activeQrZoom) {
                activeQrZoom.roomId = zoomOpts.roomCode;
            }
        }

        function ensureHouseholdQrLoaded(roomId) {
            var key = String(roomId || '').trim().toUpperCase();
            if (!key || householdQrByRoomId[key]) {
                return;
            }
            householdQrByRoomId[key] = { status: 'loading', inviteUrl: '', qrSvg: '' };
            var profId = (state.activeProfile && state.activeProfile.id) || '';
            var clientOrigin = resolveWindowHttpOrigin();
            apiFetch('/StreamFlix/WatchParty/InviteQr', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    roomId: key,
                    profileId: profId,
                    clientOrigin: clientOrigin
                }),
                timeoutMs: 8000
            }).then(function (res) {
                if (res && res.qrSvg) {
                    householdQrByRoomId[key] = {
                        status: 'ready',
                        inviteUrl: String(res.inviteUrl || ''),
                        qrSvg: String(res.qrSvg)
                    };
                } else {
                    householdQrByRoomId[key] = { status: 'error', inviteUrl: '', qrSvg: '' };
                }
                if (!modalClosed) {
                    syncActiveRoomQrDom();
                }
            }).catch(function () {
                householdQrByRoomId[key] = { status: 'error', inviteUrl: '', qrSvg: '' };
                if (!modalClosed) {
                    syncActiveRoomQrDom();
                }
            });
        }

        function syncActiveRoomQrDom() {
            if (modalClosed || !rootEl || !m.modal.parentNode) {
                return;
            }
            var activeRoom = watchPartyState.activeGroup;
            if (!activeRoom || !activeRoom.roomId) {
                return;
            }
            var hEntry = householdQrByRoomId[activeRoom.roomId] || null;
            var hBtn = rootEl.querySelector('#bfx-wp-household-qr-btn');
            var hSvg = rootEl.querySelector('#bfx-wp-household-qr-svg');
            var hZoomBtn = rootEl.querySelector('#bfx-wp-zoom-household-qr-btn');
            var hInput = rootEl.querySelector('#bfx-wp-invite-input');
            if (hBtn && hSvg) {
                if (hEntry && hEntry.status === 'ready' && hEntry.qrSvg) {
                    hBtn.classList.remove('is-hidden', 'is-loading');
                    hBtn.disabled = false;
                    mountSanitizedQrSvg(hSvg, hEntry.qrSvg);
                    if (hZoomBtn) {
                        hZoomBtn.classList.remove('is-hidden');
                        hZoomBtn.disabled = false;
                    }
                    if (hInput && hEntry.inviteUrl && document.activeElement !== hInput) {
                        hInput.value = hEntry.inviteUrl;
                    }
                } else if (hEntry && hEntry.status === 'error') {
                    hBtn.classList.add('is-hidden');
                    if (hZoomBtn) {
                        hZoomBtn.classList.add('is-hidden');
                    }
                } else {
                    hBtn.classList.remove('is-hidden');
                    hBtn.classList.add('is-loading');
                    hBtn.disabled = true;
                    hSvg.innerHTML = '<span class="streamflix-spinner-ring bfx-wp-qr-spinner" aria-hidden="true"></span>';
                    if (hZoomBtn) {
                        hZoomBtn.classList.remove('is-hidden');
                        hZoomBtn.disabled = true;
                    }
                }
            }

            var gBtn = rootEl.querySelector('#bfx-wp-guest-qr-btn');
            var gSvg = rootEl.querySelector('#bfx-wp-guest-qr-svg');
            var gZoomBtn = rootEl.querySelector('#bfx-wp-zoom-guest-qr-btn');
            if (gBtn && gSvg) {
                if (guestInvitePass && guestInvitePass.roomId === activeRoom.roomId && guestInvitePass.qrSvg) {
                    gBtn.classList.remove('is-hidden', 'is-loading');
                    gBtn.disabled = false;
                    mountSanitizedQrSvg(gSvg, guestInvitePass.qrSvg);
                    if (gZoomBtn) {
                        gZoomBtn.classList.remove('is-hidden');
                        gZoomBtn.disabled = false;
                    }
                } else {
                    gBtn.classList.add('is-hidden');
                    if (gZoomBtn) {
                        gZoomBtn.classList.add('is-hidden');
                    }
                }
            }
        }

        var canPhoneShare = typeof canUsePhoneNativeShare === 'function' && canUsePhoneNativeShare();
        var isGuest = isGuestPassSession();
        var isAdmin = !isGuest && (typeof isActiveProfileAdmin === 'function' ? isActiveProfileAdmin() : Boolean(state.activeProfile && state.activeProfile.isAdmin));
        var canCreateGuestCombo = !isGuest && (typeof canActiveProfileManageGuestPasses === 'function' ? canActiveProfileManageGuestPasses() : (isAdmin && areGuestPassesEnabled()));
        var reconciledGuestRoomId = '';
        // Server-provided Guest Pass target rules (GET /StreamFlix/GuestPasses); admins may use auto_guest before it loads.
        var guestProfileRules = { profiles: null, canUseAutoGuest: isAdmin, sig: '' };

        function applyGuestProfileRules(res) {
            if (!res || !Array.isArray(res.eligibleProfiles)) {
                return false;
            }
            var canAuto = res.canUseAutoGuest === true;
            var sig = (canAuto ? '1|' : '0|') + res.eligibleProfiles.map(function (p) { return p ? String(p.id) : ''; }).join(',');
            var changed = sig !== guestProfileRules.sig;
            guestProfileRules = { profiles: res.eligibleProfiles, canUseAutoGuest: canAuto, sig: sig };
            return changed;
        }

        // Hydrates (or evicts) this room's combo Guest Pass from the server so reloads, other tabs/devices, and external
        // revokes never show a missing or dead combo QR. Non-blocking and runs once per room while the modal is open.
        function reconcileGuestComboPass(roomId) {
            var key = String(roomId || '').trim().toUpperCase();
            if (!canCreateGuestCombo || !key || reconciledGuestRoomId === key) {
                return;
            }
            reconciledGuestRoomId = key;
            var cached = watchPartyState.guestInviteByRoomId[roomId] || null;
            apiFetch('/StreamFlix/GuestPasses', { timeoutMs: 8000 }).then(function (res) {
                if (applyGuestProfileRules(res) && !modalClosed) {
                    renderModalBody();
                }
                // Skip if the modal closed or this tab created/removed a pass while the list was in flight.
                if (modalClosed || (watchPartyState.guestInviteByRoomId[roomId] || null) !== cached) {
                    return null;
                }
                var roomPasses = ((res && Array.isArray(res.passes)) ? res.passes : []).filter(function (p) {
                    return p && p.id && p.status === 'active' && String(p.watchPartyRoomId || '').trim().toUpperCase() === key;
                });
                var match = roomPasses.filter(function (p) { return cached && cached.passId === p.id; })[0] || roomPasses[0] || null;
                if (!match) {
                    if (cached) {
                        delete watchPartyState.guestInviteByRoomId[roomId];
                        if (guestInvitePass === cached) {
                            guestInvitePass = null;
                        }
                        renderModalBody();
                    }
                    return null;
                }
                if (cached && cached.passId === match.id && cached.qrSvg) {
                    return null;
                }
                return apiFetch('/StreamFlix/GuestPasses/' + encodeURIComponent(match.id) + '/ShareInfo', { timeoutMs: 8000 }).then(function (info) {
                    var comboUrl = (info && info.shareUrl) || match.shareUrl || '';
                    if (modalClosed || !comboUrl || (watchPartyState.guestInviteByRoomId[roomId] || null) !== cached) {
                        return;
                    }
                    var hydrated = {
                        passId: match.id,
                        roomId: roomId,
                        itemId: match.watchPartyItemId ? normalizeGuid(match.watchPartyItemId) : '',
                        profileName: match.profileName || 'Guest',
                        comboUrl: comboUrl,
                        qrSvg: (info && info.qrSvg) || ''
                    };
                    watchPartyState.guestInviteByRoomId[roomId] = hydrated;
                    if (!guestInvitePass || guestInvitePass.roomId === roomId) {
                        guestInvitePass = hydrated;
                    }
                    renderModalBody();
                });
            }).catch(function () {});
        }

        // Mirrors the server's Guest Pass target rules; falls back to local profiles only for admins until they load.
        function getEligibleGuestProfiles() {
            var activePid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
            var source = guestProfileRules.profiles || (isAdmin ? getProfiles() : []);
            var eligible = source.filter(function (p) {
                return p && !p.isAdmin && !p.isOwner && !p.isKids;
            });
            var others = eligible.filter(function (p) {
                return !activePid || String(p.id) !== activePid;
            });
            // Library-restricted managers without auto_guest may fall back to their own unlocked profile.
            return (others.length || guestProfileRules.canUseAutoGuest) ? others : eligible;
        }

        function getPersonalResumeSec(itemObj) {
            if (!itemObj || !itemObj.UserData || !itemObj.UserData.PlaybackPositionTicks) {
                return 0;
            }
            var sec = Number(itemObj.UserData.PlaybackPositionTicks) / 10000000;
            return (isFinite(sec) && sec >= 45) ? Math.floor(sec) : 0;
        }

        function computeChosenStartSec() {
            if (inPlayerNow && osdState && osdState.video && resolvedPlayable && osdState.info && normalizeGuid(resolvedPlayable.Id) === normalizeGuid(osdState.info.Id)) {
                return getEffectiveVideoPositionSec(osdState.video);
            }
            if (selectedStartMode === 'resume') {
                return getPersonalResumeSec(resolvedPlayable);
            }
            return 0;
        }

        function captureDraftInputs() {
            if (!rootEl) {
                return;
            }
            var nameField = rootEl.querySelector('#bfx-wp-room-input');
            if (nameField && typeof nameField.value === 'string') {
                var trimmed = nameField.value.trim();
                if (trimmed) {
                    defaultRoomName = trimmed;
                }
            }
            var joinField = rootEl.querySelector('#bfx-wp-code-join-input');
            if (joinField && typeof joinField.value === 'string') {
                draftJoinValue = joinField.value;
            }
            var guestSel = rootEl.querySelector('#bfx-wp-guest-prof-sel');
            if (guestSel && guestSel.value) {
                selectedGuestProfileId = guestSel.value;
            }
        }

        function syncJoinInputVisualMode(inputEl) {
            if (!inputEl) {
                return;
            }
            var val = String(inputEl.value || '').trim();
            var looksLikeUrl = val.indexOf('/') !== -1 || val.indexOf(':') !== -1 || val.indexOf('?') !== -1;
            inputEl.classList.toggle('is-code-mode', Boolean(val.length > 0 && !looksLikeUrl));
        }

        function onLiveRoomPush() {
            if (!rootEl || !m.modal.parentNode) {
                return;
            }
            var focused = document.activeElement;
            var focusInRoot = Boolean(focused && rootEl.contains(focused));
            if (focusInRoot && focused.id === 'bfx-wp-mchat-input' && watchPartyState.activeGroup) {
                // Keep live chat flowing without re-rendering (and interrupting) the focused chat input.
                refreshWatchPartyModalChatList(rootEl, watchPartyState.activeGroup);
                return;
            }
            if (focusInRoot && ((focused.tagName === 'INPUT' && !focused.readOnly) || focused.tagName === 'SELECT')) {
                return;
            }
            var focusId = focusInRoot ? focused.id : '';
            captureDraftInputs();
            renderModalBody();
            var refocus = focusId ? document.getElementById(focusId) : null;
            if (refocus && rootEl.contains(refocus)) {
                try { refocus.focus({ preventScroll: true }); } catch (e) {}
            }
        }
        watchPartyState.onModalRoomUpdated = onLiveRoomPush;

        function startLiveClockTicker() {
            if (liveClockTimer) {
                clearInterval(liveClockTimer);
                liveClockTimer = null;
            }
            liveClockTimer = setInterval(function () {
                if (!rootEl || !m.modal.parentNode) {
                    clearInterval(liveClockTimer);
                    liveClockTimer = null;
                    return;
                }
                var clockEl = rootEl.querySelector('#bfx-wp-live-pos-label');
                var room = watchPartyState.activeGroup;
                if (clockEl && room && room.itemId) {
                    var statusWord = room.isPlaying ? 'Playing' : 'Paused';
                    clockEl.textContent = statusWord + ' · ' + formatWatchPartyClock(getAuthoritativeRoomPositionSec(room));
                }
            }, 1000);
        }

        function renderModalBody() {
            if (!rootEl || !m.modal.parentNode) {
                return;
            }
            var activeRoom = normalizeWatchPartyRoomSnapshot(watchPartyState.activeGroup);
            if (activeRoom) {
                watchPartyState.activeGroup = activeRoom;
            }
            m.modal.classList.toggle('is-wp-live', Boolean(activeRoom));
            if (activeQrZoom && (!activeRoom || activeRoom.roomId !== activeQrZoom.roomId)) {
                activeQrZoom.close(false);
            }

            var rooms = normalizeWatchPartyRoomsArray(watchPartyState.groups);
            var targetTitle = formatWatchPartyMediaLabel(resolvedPlayable || rawContextItem);
            var resumeSec = (!inPlayerNow && resolvedPlayable) ? getPersonalResumeSec(resolvedPlayable) : 0;

            var startPosHtml = '';
            if (resolvedPlayable && resolvedPlayable.Id && resumeSec > 0 && !inPlayerNow) {
                startPosHtml = ''
                    + '<div class="bfx-wp-seg-group">'
                    + '  <span class="bfx-wp-field-label">Start Position for Everyone</span>'
                    + '  <div class="bfx-wp-seg-track" role="group" aria-label="Start position">'
                    + '    <button type="button" class="bfx-wp-seg-btn' + (selectedStartMode !== 'resume' ? ' is-active' : '') + '" data-wp-startmode="beginning">' + icon('clock') + '<span>From Beginning (0:00)</span></button>'
                    + '    <button type="button" class="bfx-wp-seg-btn' + (selectedStartMode === 'resume' ? ' is-active' : '') + '" data-wp-startmode="resume">' + icon('play') + '<span>My Resume (' + escapeHtml(formatWatchPartyClock(resumeSec)) + ')</span></button>'
                    + '  </div>'
                    + '</div>';
            }

            var targetBannerHtml = targetTitle
                ? (''
                    + '<div class="bfx-wp-target-banner">'
                    + '  <span class="bfx-wp-target-ico">' + icon('film') + '</span>'
                    + '  <div class="bfx-wp-target-copy">'
                    + '    <span class="bfx-wp-target-kicker">' + (inPlayerNow ? 'Currently open in player' : 'Ready to watch together') + '</span>'
                    + '    <strong>' + escapeHtml(targetTitle) + '</strong>'
                    + '  </div>'
                    + '</div>')
                : '';

            var connectedCount = activeRoom ? getActiveWatchPartyParticipantCount() : 0;
            var eligibleCoWatch = getEligibleCoWatchProfiles();
            var activeCoWatch = getActiveCoWatchProfiles();
            var activeCoWatchIds = {};
            for (var cwi = 0; cwi < activeCoWatch.length; cwi++) {
                activeCoWatchIds[activeCoWatch[cwi].id] = true;
            }
            var coWatchSectionHtml = '';
            if (eligibleCoWatch.length > 0) {
                var coWatchChipsHtml = eligibleCoWatch.map(function (cp) {
                    var selected = Boolean(activeCoWatchIds[cp.id]);
                    var bg = sanitizeHexColor(cp.color, '#E50914');
                    return '<button type="button" class="bfx-cowatch-chip' + (selected ? ' is-selected' : '') + '" data-cowatch-profile-id="' + escapeHtml(cp.id) + '" aria-pressed="' + (selected ? 'true' : 'false') + '">'
                        + '<span class="bfx-cowatch-av" style="background:' + escapeHtml(bg) + ';">' + getProfileAvatarInnerHtml(cp) + '</span>'
                        + '<span class="bfx-cowatch-name">' + escapeHtml(cp.name || 'Profile') + '</span>'
                        + (cp.isKids ? '<span class="bfx-cowatch-kids-tag">Kids</span>' : '')
                        + (selected ? '<span class="bfx-cowatch-check" aria-hidden="true">' + icon('check') + '</span>' : '')
                        + '</button>';
                }).join('');
                var coWatchNamesStr = activeCoWatch.map(function (cp) { return cp.name; }).filter(Boolean).join(', ');
                var hasTaggedKids = activeCoWatch.some(function (cp) { return Boolean(cp.isKids); });
                var coWatchNoteHtml = activeCoWatch.length > 0
                    ? ('<div class="bfx-cowatch-note">'
                        + (inPlayerNow && osdState && osdState.info
                            ? ('Mirroring progress for this title to <strong>' + escapeHtml(coWatchNamesStr) + '</strong>.')
                            : ('Titles you watch in this session will also save progress to <strong>' + escapeHtml(coWatchNamesStr) + '</strong>.'))
                        + (hasTaggedKids ? ' Library and Kids rating limits still apply.' : '')
                        + '</div>')
                    : '';
                coWatchSectionHtml = ''
                    + '<div class="bfx-cowatch-card' + (activeCoWatch.length > 0 ? ' is-active' : '') + '">'
                    + '  <div class="bfx-cowatch-head">'
                    + '    <div class="bfx-cowatch-head-copy">'
                    + '      <div class="bfx-cowatch-title-row">' + icon('users') + '<span>Watching on This Screen</span></div>'
                    + '      <div class="bfx-cowatch-sub">Tag household profiles beside you to save progress &amp; watched status to their profile too.</div>'
                    + '    </div>'
                    + (activeCoWatch.length > 0
                        ? ('    <div class="bfx-cowatch-actions">'
                            + '      <span class="bfx-cowatch-count-pill">Syncing · ' + activeCoWatch.length + '</span>'
                            + '      <button type="button" class="streamflix-ghost-btn bfx-cowatch-clear-btn" id="bfx-cowatch-clear-btn">Clear</button>'
                            + '    </div>')
                        : '')
                    + '  </div>'
                    + '  <div class="bfx-cowatch-chips" role="group" aria-label="Tag household profiles watching on this screen">' + coWatchChipsHtml + '</div>'
                    + coWatchNoteHtml
                    + '</div>';
            }

            var headerKickerHtml = activeRoom
                ? ('<span class="bfx-wp-head-kicker is-live"><span class="bfx-wp-pulse-dot" aria-hidden="true"></span><span>LIVE · ' + connectedCount + '</span></span>')
                : (activeCoWatch.length > 0
                    ? ('<span class="bfx-wp-head-kicker is-cowatch"><span>+' + activeCoWatch.length + ' TAGGED</span></span>')
                    : '');

            var html = ''
                + '<div class="bfx-wp-header">'
                + '  <div class="bfx-wp-title-wrap">'
                + '    <span class="bfx-wp-hero-ico' + (activeRoom ? ' is-live' : '') + '">' + icon('party') + '</span>'
                + '    <div class="bfx-wp-title-copy">'
                + headerKickerHtml
                + '      <h2 class="bfx-wp-main-title">Watch Together</h2>'
                + '      <p class="bfx-wp-main-sub">Sync playback across devices or tag profiles on this screen.</p>'
                + '    </div>'
                + '  </div>'
                + '  <div class="bfx-wp-header-actions">'
                + '    <button type="button" class="streamflix-ghost-btn bfx-wp-icon-btn" id="bfx-wp-refresh-btn" title="Refresh rooms" aria-label="Refresh rooms">' + icon('refresh') + '</button>'
                + '    <button type="button" class="streamflix-ghost-btn bfx-wp-icon-btn" id="bfx-wp-close-btn" title="Close" aria-label="Close">' + icon('close') + '</button>'
                + '  </div>'
                + '</div>';

            if (activeRoom) {
                var participants = Array.isArray(activeRoom.participants) && activeRoom.participants.length
                    ? activeRoom.participants
                    : [{
                        participantId: getMyWatchPartyParticipantId(),
                        displayName: (state.activeProfile && state.activeProfile.name) || 'You',
                        avatarEmoji: (state.activeProfile && state.activeProfile.icon) || '🎬',
                        avatarColorHex: (state.activeProfile && state.activeProfile.color) || '#E50914',
                        isHost: true
                    }];
                var isMyHost = activeRoom.hostParticipantId === getMyWatchPartyParticipantId() || isMyWatchPartyHostProfile(activeRoom) || isAdmin;
                var canControl = canControlWatchPartyRoom(activeRoom);
                var canDeleteActive = canDeleteWatchPartyRoom(activeRoom);
                if (guestInvitePass && guestInvitePass.roomId !== activeRoom.roomId) {
                    guestInvitePass = watchPartyState.guestInviteByRoomId[activeRoom.roomId] || null;
                } else if (!guestInvitePass && watchPartyState.guestInviteByRoomId[activeRoom.roomId]) {
                    guestInvitePass = watchPartyState.guestInviteByRoomId[activeRoom.roomId];
                }
                if (guestInvitePass && activeRoom.itemId) {
                    var activeItemNorm = normalizeGuid(activeRoom.itemId);
                    if (!guestInvitePass.itemId) {
                        guestInvitePass.itemId = activeItemNorm;
                    } else if (activeItemNorm && normalizeGuid(guestInvitePass.itemId) !== activeItemNorm) {
                        delete watchPartyState.guestInviteByRoomId[activeRoom.roomId];
                        guestInvitePass = null;
                    }
                }
                reconcileGuestComboPass(activeRoom.roomId);
                var hasActiveComboPass = Boolean(canCreateGuestCombo && guestInvitePass && guestInvitePass.roomId === activeRoom.roomId && guestInvitePass.comboUrl);
                if (!hasActiveComboPass) {
                    ensureHouseholdQrLoaded(activeRoom.roomId);
                }
                var householdQr = householdQrByRoomId[activeRoom.roomId] || null;
                var inviteUrl = (householdQr && householdQr.inviteUrl) || buildWatchPartyInviteUrl(activeRoom.roomId);
                var roomMediaLabel = formatWatchPartyMediaLabel(activeRoom);
                var livePosSec = getAuthoritativeRoomPositionSec(activeRoom);
                var hasDifferentTarget = Boolean(
                    resolvedPlayable && resolvedPlayable.Id
                    && (!activeRoom.itemId || normalizeGuid(resolvedPlayable.Id) !== normalizeGuid(activeRoom.itemId))
                );

                var partChipsHtml = participants.map(function (p) {
                    var pName = String(p.displayName || 'Viewer');
                    var emoji = String(p.avatarEmoji || '🎬');
                    var bg = sanitizeHexColor(p.avatarColorHex, '#10b981');
                    return '<span class="bfx-wp-member-chip">'
                        + '<span class="bfx-wp-member-av has-emoji" style="background:' + escapeHtml(bg) + ';">' + escapeHtml(emoji) + '</span>'
                        + '<span class="bfx-wp-member-name">' + escapeHtml(pName) + '</span>'
                        + (p.isHost ? '<span class="bfx-wp-member-tag is-host">Host</span>' : '')
                        + (p.isBuffering ? '<span class="bfx-wp-member-tag is-buffering">Syncing</span>' : '')
                        + '</span>';
                }).join('');

                var nowPlayingCardHtml = activeRoom.itemId
                    ? (''
                        + '<div class="bfx-wp-nowplaying-card">'
                        + '  <div class="bfx-wp-nowplaying-meta">'
                        + '    <span class="bfx-wp-nowplaying-kicker"><span class="bfx-wp-pulse-dot" aria-hidden="true"></span><span id="bfx-wp-live-pos-label">' + (activeRoom.isPlaying ? 'Playing' : 'Paused') + ' · ' + escapeHtml(formatWatchPartyClock(livePosSec)) + '</span></span>'
                        + '    <span class="bfx-wp-nowplaying-title">' + escapeHtml(roomMediaLabel || 'Synced Stream') + '</span>'
                        + '  </div>'
                        + '  <div class="bfx-wp-nowplaying-actions">'
                        + (inPlayerNow && osdState && osdState.info && normalizeGuid(osdState.info.Id) === normalizeGuid(activeRoom.itemId)
                            ? '<button type="button" class="streamflix-ghost-btn bfx-wp-action-pill" id="bfx-wp-resync-now-btn">' + iconLabel('refresh', 'Sync Now') + '</button>'
                            : '<button type="button" class="streamflix-btn-primary bfx-wp-action-pill" id="bfx-wp-watch-room-btn">' + iconLabel('play', 'Join Stream') + '</button>')
                        + '  </div>'
                        + '</div>')
                    : (''
                        + '<div class="bfx-wp-lobby-ready">'
                        + '  <div class="bfx-wp-lobby-ready-copy">'
                        + '    <strong>Lobby is live &amp; ready</strong>'
                        + '    <span>Share the room code or link below, then hit Play on any movie or show — everyone launches in sync at 0:00.</span>'
                        + '  </div>'
                        + (!hasDifferentTarget && !inPlayerNow
                            ? '  <button type="button" class="streamflix-ghost-btn bfx-wp-action-pill" id="bfx-wp-browse-hub-btn">' + iconLabel('film', 'Browse Titles') + '</button>'
                            : '')
                        + '</div>');

                // Watch-Party-scoped Guest Passes cannot switch the party title once the movie is locked.
                var guestTitleLocked = Boolean(activeRoom.itemId && typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope());
                var switchTargetHtml = (hasDifferentTarget && canControl && !guestTitleLocked)
                    ? ('<div class="bfx-wp-switch-box">'
                        + targetBannerHtml
                        + startPosHtml
                        + '<button type="button" class="bfx-wp-cta-primary" id="bfx-wp-play-selected-btn">'
                        + iconLabel('play', activeRoom.itemId ? 'Switch Party to This Title' : 'Start Playing Together')
                        + '</button>'
                        + '</div>')
                    : '';

                var inviteBlockHtml = '';
                if (hasActiveComboPass) {
                    var hasGuestQr = Boolean(guestInvitePass.qrSvg);
                    inviteBlockHtml = ''
                        + '<div class="bfx-wp-guest-card is-ready">'
                        + '  <div class="bfx-wp-qr-layout">'
                        + (hasGuestQr
                            ? ('    <button type="button" class="bfx-wp-qr-thumb is-guest" id="bfx-wp-guest-qr-btn" title="Enlarge combo QR code for TV or couch scanning" aria-label="Enlarge Watch Party combo QR code">'
                                + '      <span class="bfx-wp-qr-thumb-svg" id="bfx-wp-guest-qr-svg"></span>'
                                + '      <span class="bfx-wp-qr-thumb-cap">' + icon('maximize') + '<span>Enlarge</span></span>'
                                + '    </button>')
                            : '')
                        + '    <div class="bfx-wp-guest-info bfx-wp-qr-body">'
                        + '      <span class="bfx-wp-kicker">' + icon('ticket') + '<span>Watch Party + Movie Guest Pass (Combo QR)</span></span>'
                        + '      <input type="text" class="streamflix-input bfx-wp-link-input bfx-wp-qr-link-field" id="bfx-wp-guest-url-input" readonly value="' + escapeHtml(guestInvitePass.comboUrl) + '" />'
                        + '      <div class="bfx-wp-qr-actions">'
                        + '        <button type="button" class="streamflix-btn-primary bfx-wp-inline-btn" id="bfx-wp-copy-guest-btn">' + iconLabel('copy', 'Copy Link') + '</button>'
                        + (hasGuestQr ? '        <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-zoom-guest-qr-btn">' + iconLabel('maximize', 'Enlarge QR') + '</button>' : '')
                        + (canPhoneShare ? '        <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-share-guest-btn">' + iconLabel('share', 'Share') + '</button>' : '')
                        + (guestInvitePass.passId ? '        <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-revoke-guest-btn">' + iconLabel('trash', 'Remove Guest Pass') + '</button>' : '')
                        + '      </div>'
                        + '      <div class="streamflix-field-hint" style="margin-top:6px;">One QR for everyone: signed-in household members join as themselves; friends sign in as <strong>' + escapeHtml(guestInvitePass.profileName || 'Guest') + '</strong> for this Watch Party (2h idle limit, stays active while the movie plays, ends right after).</div>'
                        + '    </div>'
                        + '  </div>'
                        + '</div>';
                } else {
                    var guestAddPromptHtml = '';
                    if (canCreateGuestCombo) {
                        var guestProfiles = getEligibleGuestProfiles();
                        var hasExistingGuest = guestProfiles.some(function (gp) {
                            return gp && String(gp.name || '').trim().toLowerCase() === 'guest';
                        });
                        var canAutoGuest = guestProfileRules.canUseAutoGuest;
                        // auto_guest resolves to the existing "Guest" profile, so only list the others beside it.
                        var pickerProfiles = canAutoGuest ? guestProfiles.filter(function (gp) {
                            return gp && String(gp.name || '').trim().toLowerCase() !== 'guest';
                        }) : guestProfiles;
                        var profOpts = (canAutoGuest
                            ? '<option value="auto_guest"' + ((!selectedGuestProfileId || selectedGuestProfileId === 'auto_guest') ? ' selected' : '') + '>'
                                + (hasExistingGuest ? '🎟️ Guest (External)' : '🎟️ Guest (Auto External)')
                                + '</option>'
                            : '')
                            + pickerProfiles.map(function (gp) {
                                var gpIcon = gp.icon || gp.avatarEmoji;
                                return '<option value="' + escapeHtml(gp.id) + '"' + (gp.id === selectedGuestProfileId ? ' selected' : '') + '>' + escapeHtml((gpIcon ? gpIcon + ' ' : '') + gp.name) + '</option>';
                            }).join('');
                        if (canAutoGuest || pickerProfiles.length > 0) {
                            guestAddPromptHtml = ''
                                + '<div class="bfx-wp-guest-card">'
                                + '  <div class="bfx-wp-guest-row">'
                                + '    <div class="bfx-wp-guest-copy">'
                                + '      <div class="bfx-wp-guest-title">' + icon('ticket') + '<span>Inviting a friend without an account?</span></div>'
                                + '      <div class="streamflix-field-hint">Creates a Watch Party Guest Pass on ' + (canAutoGuest ? 'your external Guest account' : 'the selected profile') + ' (2h idle limit, stays active while the movie plays, cut immediately after).</div>'
                                + '    </div>'
                                + '    <div class="bfx-wp-guest-controls">'
                                + (pickerProfiles.length > 0 ? '<select id="bfx-wp-guest-prof-sel" class="streamflix-select bfx-wp-guest-select" aria-label="Guest profile">' + profOpts + '</select>' : '')
                                + '      <button type="button" class="streamflix-ghost-btn bfx-wp-action-pill" id="bfx-wp-make-guest-btn">' + iconLabel('plus', 'Add Guest Pass') + '</button>'
                                + '    </div>'
                                + '  </div>'
                                + '</div>';
                        } else if (guestProfileRules.profiles !== null) {
                            guestAddPromptHtml = ''
                                + '<div class="bfx-wp-guest-card is-unavailable">'
                                + '  <div class="bfx-wp-guest-row">'
                                + '    <div class="bfx-wp-guest-copy">'
                                + '      <div class="bfx-wp-guest-title">' + icon('ticket') + '<span>Watch Party Guest Pass unavailable</span></div>'
                                + '      <div class="streamflix-field-hint">No unlocked profiles are available within your library permissions. Ask an administrator to create or unlock an eligible profile.</div>'
                                + '    </div>'
                                + '  </div>'
                                + '</div>';
                        }
                    }
                    inviteBlockHtml = ''
                        + '  <div class="bfx-wp-invite-box">'
                        + '    <div class="bfx-wp-qr-layout">'
                        + '      <button type="button" class="bfx-wp-qr-thumb' + (householdQr && householdQr.status === 'error' ? ' is-hidden' : '') + '" id="bfx-wp-household-qr-btn" title="Enlarge QR code for TV or couch scanning" aria-label="Enlarge Household Watch Party QR code">'
                        + '        <span class="bfx-wp-qr-thumb-svg" id="bfx-wp-household-qr-svg"></span>'
                        + '        <span class="bfx-wp-qr-thumb-cap">' + icon('maximize') + '<span>Enlarge</span></span>'
                        + '      </button>'
                        + '      <div class="bfx-wp-qr-body">'
                        + '        <label class="bfx-wp-field-label" for="bfx-wp-invite-input">Household Invite Link &amp; QR</label>'
                        + '        <input type="text" class="streamflix-input bfx-wp-link-input bfx-wp-qr-link-field" id="bfx-wp-invite-input" readonly value="' + escapeHtml(inviteUrl) + '" />'
                        + '        <div class="bfx-wp-qr-actions">'
                        + '          <button type="button" class="streamflix-btn-primary bfx-wp-inline-btn" id="bfx-wp-copy-invite-btn">' + iconLabel('copy', 'Copy Link') + '</button>'
                        + '          <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn' + (householdQr && householdQr.status === 'error' ? ' is-hidden' : '') + '" id="bfx-wp-zoom-household-qr-btn">' + iconLabel('maximize', 'Enlarge QR') + '</button>'
                        + (canPhoneShare ? '          <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-share-invite-btn">' + iconLabel('share', 'Share') + '</button>' : '')
                        + '        </div>'
                        + '      </div>'
                        + '    </div>'
                        + '  </div>'
                        + guestAddPromptHtml;
                }

                var wpSocialSection = buildWatchPartyModalSocialSectionHtml(activeRoom, canControl, Boolean(getWatchPartyGuestScope()), resolvedPlayable);

                html += ''
                    + '<div class="bfx-wp-active-card">'
                    + '  <div class="bfx-wp-active-top">'
                    + '    <div class="bfx-wp-active-heading">'
                    + '      <h3 class="bfx-wp-room-name">' + escapeHtml(activeRoom.name || 'Watch Party') + '</h3>'
                    + '      <div class="bfx-wp-code-row">'
                    + '        <button type="button" class="bfx-wp-code-badge" id="bfx-wp-copy-code-btn" title="Copy 6-character room code">'
                    + '          <span class="bfx-wp-code-prefix">CODE</span>'
                    + '          <span class="bfx-wp-code-val">' + escapeHtml(activeRoom.roomId) + '</span>'
                    + icon('copy')
                    + '        </button>'
                    + (isMyHost
                        ? ('        <button type="button" class="bfx-wp-host-toggle' + (activeRoom.hostControlOnly ? ' is-locked' : '') + '" id="bfx-wp-toggle-lock-btn">'
                            + icon(activeRoom.hostControlOnly ? 'lock' : 'users')
                            + '<span>' + (activeRoom.hostControlOnly ? 'Host Controls Only' : 'Everyone Controls') + '</span></button>')
                        : (activeRoom.hostControlOnly
                            ? '<span class="bfx-wp-host-toggle is-locked" style="cursor:default;">' + icon('lock') + '<span>Host Controls Only</span></span>'
                            : '<span class="bfx-wp-host-toggle" style="cursor:default;">' + icon('users') + '<span>Everyone Controls</span></span>'))
                    + '      </div>'
                    + '    </div>'
                    + '    <div class="bfx-wp-active-actions">'
                    + (canDeleteActive
                        ? ('      <button type="button" class="streamflix-ghost-btn bfx-wp-leave-btn" id="bfx-wp-leave-btn" title="Leave on this device">' + iconLabel('logout', 'Leave') + '</button>'
                            + '      <button type="button" class="streamflix-btn-danger bfx-wp-delete-btn" id="bfx-wp-delete-party-btn" title="End and delete Watch Party for everyone">' + iconLabel('trash', 'Delete Party') + '</button>')
                        : ('      <button type="button" class="streamflix-btn-danger bfx-wp-leave-btn" id="bfx-wp-leave-btn">' + iconLabel('logout', 'Leave') + '</button>'))
                    + '    </div>'
                    + '  </div>'
                    + '  <div class="bfx-wp-members-wrap">'
                    + '    <div class="bfx-wp-field-label">Viewers in Room (' + participants.length + ')</div>'
                    + '    <div class="bfx-wp-members">' + partChipsHtml + '</div>'
                    + '  </div>'
                    + wpSocialSection.tabsBar
                    + (wpSocialSection.activeTab === 'room'
                        ? (nowPlayingCardHtml + switchTargetHtml + inviteBlockHtml)
                        : wpSocialSection.panelHtml)
                    + '</div>'
                    + coWatchSectionHtml;
            } else {
                var hasPlayableTarget = Boolean(resolvedPlayable && resolvedPlayable.Id);
                var roomsSectionHtml = rooms.length
                    ? (''
                        + '<div class="bfx-wp-rooms-section">'
                        + '  <div class="bfx-wp-field-label">Active Household Parties (' + rooms.length + ')</div>'
                        + '  <div class="bfx-wp-rooms-list">'
                        + rooms.map(function (r) {
                            var parts = Array.isArray(r.participants) ? r.participants : [];
                            var countNum = r.participantCount || parts.length || 1;
                            var countLabel = countNum === 1 ? '1 viewer' : (countNum + ' viewers');
                            var mediaText = formatWatchPartyMediaLabel(r);
                            var names = parts.map(function (p) { return p.displayName; }).filter(Boolean).slice(0, 3).join(', ');
                            var statusDetail = mediaText ? ((r.isPlaying ? 'Playing ' : 'Paused · ') + mediaText) : 'Waiting in lobby';
                            var canDeleteRow = canDeleteWatchPartyRoom(r);
                            var myPartId = getMyWatchPartyParticipantId();
                            var myProfId = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
                            var alreadyInRow = parts.some(function (pt) {
                                return pt && (pt.participantId === myPartId || (myProfId && pt.profileId && String(pt.profileId) === myProfId));
                            });
                            return ''
                                + '<div class="bfx-wp-room-row">'
                                + '  <div class="bfx-wp-room-meta">'
                                + '    <div class="bfx-wp-room-row-title">'
                                + '      <span class="bfx-wp-pulse-dot" aria-hidden="true"></span>'
                                + '      <span class="bfx-wp-room-row-name">' + escapeHtml(r.name || 'Watch Party') + '</span>'
                                + '      <span class="bfx-wp-mini-code">' + escapeHtml(r.roomId) + '</span>'
                                + '    </div>'
                                + '    <div class="bfx-wp-room-row-sub">' + escapeHtml([countLabel, statusDetail, names].filter(Boolean).join(' · ')) + '</div>'
                                + '  </div>'
                                + '  <div class="bfx-wp-room-row-actions">'
                                + '    <button type="button" class="streamflix-btn-primary bfx-wp-inline-btn" data-join-room-id="' + escapeHtml(r.roomId) + '">' + iconLabel('play', alreadyInRow ? 'Rejoin' : 'Join') + '</button>'
                                + (canDeleteRow
                                    ? '    <button type="button" class="streamflix-btn-danger bfx-wp-row-delete-btn" data-delete-room-id="' + escapeHtml(r.roomId) + '" title="Delete Watch Party" aria-label="Delete Watch Party ' + escapeHtml(r.name || r.roomId) + '">' + iconLabel('trash', 'Delete') + '</button>'
                                    : '')
                                + '  </div>'
                                + '</div>';
                        }).join('')
                        + '  </div>'
                        + '</div>')
                    : (''
                        + '<div class="bfx-wp-idle-foot">'
                        + '  <span class="bfx-wp-idle-dot" aria-hidden="true"></span>'
                        + '  <span>No live household rooms right now — start a new party above or enter a friend\'s code.</span>'
                        + '</div>');

                html += ''
                    + coWatchSectionHtml
                    + '<div class="bfx-wp-create-card">'
                    + targetBannerHtml
                    + '  <div class="bfx-wp-field-block">'
                    + '    <label class="bfx-wp-field-label" for="bfx-wp-room-input">Party Name</label>'
                    + '    <input type="text" id="bfx-wp-room-input" class="streamflix-input bfx-wp-input" maxlength="64" value="' + escapeHtml(defaultRoomName) + '" placeholder="Enter a room name" />'
                    + '  </div>'
                    + '  <div class="bfx-wp-seg-group">'
                    + '    <span class="bfx-wp-field-label">Playback Controls</span>'
                    + '    <div class="bfx-wp-seg-track" role="group" aria-label="Playback control permissions">'
                    + '      <button type="button" class="bfx-wp-seg-btn' + (!hostLockCreate ? ' is-active' : '') + '" data-wp-lockmode="everyone">' + icon('users') + '<span>Everyone Controls</span></button>'
                    + '      <button type="button" class="bfx-wp-seg-btn is-amber' + (hostLockCreate ? ' is-active' : '') + '" data-wp-lockmode="host">' + icon('lock') + '<span>Host Controls Only</span></button>'
                    + '    </div>'
                    + '  </div>'
                    + startPosHtml
                    + '  <div class="bfx-wp-create-actions">'
                    + (hasPlayableTarget && !inPlayerNow
                        ? ('    <button type="button" class="bfx-wp-cta-primary" id="bfx-wp-start-and-play-btn">' + iconLabel('play', 'Start & Play Together') + '</button>'
                            + '    <button type="button" class="bfx-wp-cta-secondary" id="bfx-wp-create-lobby-btn">' + iconLabel('party', 'Create Lobby First') + '</button>')
                        : ('    <button type="button" class="bfx-wp-cta-primary" id="bfx-wp-create-lobby-btn">' + iconLabel(inPlayerNow ? 'play' : 'party', inPlayerNow ? 'Start Synced Party Here' : 'Create Watch Party') + '</button>'))
                    + '  </div>'
                    + '</div>'
                    + '<div class="bfx-wp-join-code-box">'
                    + '  <label class="bfx-wp-field-label" for="bfx-wp-code-join-input">Join with Room Code or Invite Link</label>'
                    + '  <div class="bfx-wp-join-row">'
                    + '    <input type="text" id="bfx-wp-code-join-input" class="streamflix-input bfx-wp-input bfx-wp-code-input" maxlength="200" autocomplete="off" spellcheck="false" value="' + escapeHtml(draftJoinValue) + '" placeholder="Room code (e.g. K7M4X9) or invite link" />'
                    + '    <button type="button" class="bfx-wp-join-submit-btn" id="bfx-wp-code-join-btn"><span>Join Party</span>' + icon('chevronRight') + '</button>'
                    + '  </div>'
                    + '</div>'
                    + roomsSectionHtml;
            }

            rootEl.innerHTML = html;
            syncActiveRoomQrDom();
            startLiveClockTicker();
            if (activeRoom) {
                bindWatchPartyModalSocialSection(rootEl, activeRoom, resolvedPlayable, renderModalBody);
            }

            var closeBtn = rootEl.querySelector('#bfx-wp-close-btn');
            if (closeBtn) {
                closeBtn.addEventListener('click', function () { m.close(); });
            }
            var refreshBtn = rootEl.querySelector('#bfx-wp-refresh-btn');
            if (refreshBtn) {
                refreshBtn.addEventListener('click', function () {
                    captureDraftInputs();
                    Object.keys(householdQrByRoomId).forEach(function (k) {
                        if (householdQrByRoomId[k].status === 'error') {
                            delete householdQrByRoomId[k];
                        }
                    });
                    refreshBtn.classList.add('is-spinning');
                    refreshWatchPartyRoomsList(false).then(function () {
                        renderModalBody();
                    });
                });
            }

            var browseHubBtn = rootEl.querySelector('#bfx-wp-browse-hub-btn');
            if (browseHubBtn) {
                browseHubBtn.addEventListener('click', function () {
                    m.close();
                });
            }

            // renderModalBody() replaces rootEl.innerHTML; restore keyboard/D-pad focus to the matching chip
            var focusCoWatchChip = function (pid) {
                var chips = rootEl.querySelectorAll('[data-cowatch-profile-id]');
                var target = chips[0] || null;
                for (var ci = 0; pid && ci < chips.length; ci++) {
                    if (chips[ci].getAttribute('data-cowatch-profile-id') === pid) {
                        target = chips[ci];
                        break;
                    }
                }
                if (target) {
                    try { target.focus(); } catch (eFocus) {}
                }
            };
            Array.prototype.forEach.call(rootEl.querySelectorAll('[data-cowatch-profile-id]'), function (chip) {
                chip.addEventListener('click', function () {
                    captureDraftInputs();
                    var pid = chip.getAttribute('data-cowatch-profile-id');
                    if (pid) {
                        toggleCoWatchProfile(pid);
                        renderModalBody();
                        focusCoWatchChip(pid);
                    }
                });
            });
            var clearCoWatchBtn = rootEl.querySelector('#bfx-cowatch-clear-btn');
            if (clearCoWatchBtn) {
                clearCoWatchBtn.addEventListener('click', function () {
                    captureDraftInputs();
                    clearCoWatchProfiles();
                    renderModalBody();
                    focusCoWatchChip('');
                });
            }

            Array.prototype.forEach.call(rootEl.querySelectorAll('[data-wp-startmode]'), function (pill) {
                pill.addEventListener('click', function () {
                    captureDraftInputs();
                    selectedStartMode = pill.getAttribute('data-wp-startmode') || 'beginning';
                    renderModalBody();
                });
            });

            Array.prototype.forEach.call(rootEl.querySelectorAll('[data-wp-lockmode]'), function (seg) {
                seg.addEventListener('click', function () {
                    captureDraftInputs();
                    hostLockCreate = seg.getAttribute('data-wp-lockmode') === 'host';
                    renderModalBody();
                });
            });

            var runCreateParty = function (launchImmediately, triggerBtn) {
                captureDraftInputs();
                if (triggerBtn) {
                    triggerBtn.disabled = true;
                    triggerBtn.classList.add('streamflix-btn-loading');
                }
                var startSec = computeChosenStartSec();
                var createPayload = {
                    hostControlOnly: hostLockCreate,
                    playableItem: (launchImmediately || inPlayerNow) ? resolvedPlayable : null,
                    startPositionSeconds: startSec,
                    isPlaying: Boolean(launchImmediately || (inPlayerNow && osdState && osdState.video && !osdState.video.paused)),
                    suppressImmediateAutoFollow: Boolean(launchImmediately && !inPlayerNow)
                };
                createWatchPartyRoom(defaultRoomName, createPayload).then(function (room) {
                    var codeLabel = (room && room.roomId) ? room.roomId : '';
                    if (launchImmediately && resolvedPlayable && resolvedPlayable.Id && !inPlayerNow) {
                        m.close();
                        if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                            state.activeDetailModal.close(true);
                        }
                        showToast('Watch Party ' + (codeLabel ? (codeLabel + ' ') : '') + 'live! Starting synced playback…', 'success');
                        playItemImmediately(resolvedPlayable, null, null, Math.round(startSec * 10000000), { fromWatchPartyFollow: true });
                        return;
                    }
                    showToast('Watch Party ready' + (codeLabel ? (' · Code ' + codeLabel) : '') + '!', 'success');
                    renderModalBody();
                }).catch(function (err) {
                    if (triggerBtn) {
                        triggerBtn.disabled = false;
                        triggerBtn.classList.remove('streamflix-btn-loading');
                    }
                    showToast((err && err.message) || 'Could not start Watch Party.', 'error');
                });
            };

            var roomNameInput = rootEl.querySelector('#bfx-wp-room-input');
            var startAndPlayBtn = rootEl.querySelector('#bfx-wp-start-and-play-btn');
            var createLobbyBtn = rootEl.querySelector('#bfx-wp-create-lobby-btn');

            if (roomNameInput) {
                roomNameInput.addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        if (startAndPlayBtn) {
                            runCreateParty(true, startAndPlayBtn);
                        } else if (createLobbyBtn) {
                            runCreateParty(false, createLobbyBtn);
                        }
                    }
                });
            }
            if (startAndPlayBtn) {
                startAndPlayBtn.addEventListener('click', function () {
                    runCreateParty(true, startAndPlayBtn);
                });
            }
            if (createLobbyBtn) {
                createLobbyBtn.addEventListener('click', function () {
                    runCreateParty(false, createLobbyBtn);
                });
            }

            var codeJoinInput = rootEl.querySelector('#bfx-wp-code-join-input');
            var codeJoinBtn = rootEl.querySelector('#bfx-wp-code-join-btn');
            if (codeJoinInput && codeJoinBtn) {
                syncJoinInputVisualMode(codeJoinInput);
                codeJoinInput.addEventListener('input', function () {
                    draftJoinValue = codeJoinInput.value;
                    syncJoinInputVisualMode(codeJoinInput);
                });

                var submitCodeJoin = function () {
                    var parsedCode = extractWatchPartyCodeFromInput(codeJoinInput.value);
                    if (!parsedCode) {
                        showToast('Enter a valid 6-character room code or Watch Party invite link.', 'info');
                        codeJoinInput.focus();
                        return;
                    }
                    codeJoinBtn.disabled = true;
                    codeJoinBtn.classList.add('streamflix-btn-loading');
                    joinWatchPartyRoom(parsedCode).then(function (joinedRoom) {
                        draftJoinValue = '';
                        var joinedName = (joinedRoom && joinedRoom.name) || parsedCode;
                        showToast('Joined “' + joinedName + '”!', 'success');
                        if (joinedRoom && joinedRoom.itemId) {
                            m.close();
                        } else {
                            renderModalBody();
                        }
                    }).catch(function (err) {
                        codeJoinBtn.disabled = false;
                        codeJoinBtn.classList.remove('streamflix-btn-loading');
                        showToast((err && err.message) || 'Room not found.', 'error');
                    });
                };
                codeJoinBtn.addEventListener('click', submitCodeJoin);
                codeJoinInput.addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        submitCodeJoin();
                    }
                });
            }

            Array.prototype.forEach.call(rootEl.querySelectorAll('[data-join-room-id]'), function (joinBtn) {
                joinBtn.addEventListener('click', function () {
                    var rid = joinBtn.getAttribute('data-join-room-id');
                    joinBtn.disabled = true;
                    joinBtn.classList.add('streamflix-btn-loading');
                    joinWatchPartyRoom(rid).then(function (joinedRoom) {
                        showToast('Joined “' + ((joinedRoom && joinedRoom.name) || rid) + '”!', 'success');
                        if (joinedRoom && joinedRoom.itemId) {
                            m.close();
                        } else {
                            renderModalBody();
                        }
                    }).catch(function (err) {
                        joinBtn.disabled = false;
                        joinBtn.classList.remove('streamflix-btn-loading');
                        showToast((err && err.message) || 'Could not join Watch Party.', 'error');
                    });
                });
            });

            Array.prototype.forEach.call(rootEl.querySelectorAll('[data-delete-room-id]'), function (delBtn) {
                delBtn.addEventListener('click', function () {
                    var rid = delBtn.getAttribute('data-delete-room-id');
                    if (!rid) {
                        return;
                    }
                    captureDraftInputs();
                    delBtn.disabled = true;
                    delBtn.classList.add('streamflix-btn-loading');
                    deleteWatchPartyRoom(rid).then(function () {
                        showToast('Watch Party deleted.', 'info');
                        renderModalBody();
                    }).catch(function (err) {
                        delBtn.disabled = false;
                        delBtn.classList.remove('streamflix-btn-loading');
                        showToast((err && err.message) || 'Could not delete Watch Party.', 'error');
                    });
                });
            });

            var copyCodeBtn = rootEl.querySelector('#bfx-wp-copy-code-btn');
            if (copyCodeBtn && activeRoom) {
                copyCodeBtn.addEventListener('click', function () {
                    copyTextToClipboard(activeRoom.roomId, 'Room code ' + activeRoom.roomId + ' copied!');
                });
            }

            var toggleLockBtn = rootEl.querySelector('#bfx-wp-toggle-lock-btn');
            if (toggleLockBtn && activeRoom) {
                toggleLockBtn.addEventListener('click', function () {
                    toggleLockBtn.disabled = true;
                    sendWatchPartyCommand('toggle_host_only', { hostControlOnly: !activeRoom.hostControlOnly }).then(function () {
                        renderModalBody();
                    });
                });
            }

            var resyncBtn = rootEl.querySelector('#bfx-wp-resync-now-btn');
            if (resyncBtn) {
                resyncBtn.addEventListener('click', function () {
                    reconcilePlayerWithRoom(true);
                    showToast('Synced to live Watch Party timeline!', 'success');
                });
            }

            var watchRoomBtn = rootEl.querySelector('#bfx-wp-watch-room-btn');
            if (watchRoomBtn && activeRoom && activeRoom.itemId) {
                watchRoomBtn.addEventListener('click', function () {
                    var targetTicks = Math.max(0, Math.round(getAuthoritativeRoomPositionSec(activeRoom) * 10000000));
                    markWatchPartyRoomItemAutoLaunched(activeRoom.roomId, activeRoom.itemId);
                    m.close();
                    if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                        state.activeDetailModal.close(true);
                    }
                    playItemImmediately(activeRoom.itemId, null, null, targetTicks, { fromWatchPartyFollow: true, forceReplay: true });
                });
            }

            var playSelectedBtn = rootEl.querySelector('#bfx-wp-play-selected-btn');
            if (playSelectedBtn && resolvedPlayable && resolvedPlayable.Id) {
                playSelectedBtn.addEventListener('click', function () {
                    var startSec = computeChosenStartSec();
                    m.close();
                    if (state.activeDetailModal && typeof state.activeDetailModal.close === 'function') {
                        state.activeDetailModal.close(true);
                    }
                    playItemImmediately(resolvedPlayable, null, null, Math.round(startSec * 10000000), { forceReplay: true });
                });
            }

            var leaveBtn = rootEl.querySelector('#bfx-wp-leave-btn');
            if (leaveBtn) {
                leaveBtn.addEventListener('click', function () {
                    leaveBtn.disabled = true;
                    var leavingWpGuest = Boolean(typeof getWatchPartyGuestScope === 'function' && getWatchPartyGuestScope()
                        && typeof detachEndedWatchPartyCleanly === 'function');
                    if (leavingWpGuest) {
                        // Blocks processPendingWatchPartyIfReady from auto-rejoining while /Leave is in flight.
                        watchPartyState.processingPending = true;
                    }
                    leaveWatchPartyRoom(false).then(function () {
                        // Scoped Guest Passes end their session on Leave so lifecycleTick never auto-rejoins the room.
                        if (leavingWpGuest) {
                            watchPartyState.processingPending = false;
                            m.close();
                            detachEndedWatchPartyCleanly(false, 'You left the Watch Party.', { forceGuestTeardown: true });
                            return null;
                        }
                        if (activeRoom && activeRoom.roomId && watchPartyState.guestInviteByRoomId) {
                            delete watchPartyState.guestInviteByRoomId[activeRoom.roomId];
                        }
                        guestInvitePass = null;
                        showToast('Left Watch Party.', 'info');
                        return refreshWatchPartyRoomsList(true).then(renderModalBody);
                    });
                });
            }

            var deletePartyBtn = rootEl.querySelector('#bfx-wp-delete-party-btn');
            if (deletePartyBtn && activeRoom) {
                deletePartyBtn.addEventListener('click', function () {
                    deletePartyBtn.disabled = true;
                    deletePartyBtn.classList.add('streamflix-btn-loading');
                    deleteWatchPartyRoom(activeRoom.roomId).then(function () {
                        if (watchPartyState.guestInviteByRoomId) {
                            delete watchPartyState.guestInviteByRoomId[activeRoom.roomId];
                        }
                        guestInvitePass = null;
                        showToast('Watch Party deleted.', 'info');
                        renderModalBody();
                    }).catch(function (err) {
                        deletePartyBtn.disabled = false;
                        deletePartyBtn.classList.remove('streamflix-btn-loading');
                        showToast((err && err.message) || 'Could not delete Watch Party.', 'error');
                    });
                });
            }

            var copyInviteBtn = rootEl.querySelector('#bfx-wp-copy-invite-btn');
            var inviteInput = rootEl.querySelector('#bfx-wp-invite-input');
            if (copyInviteBtn && inviteInput) {
                copyInviteBtn.addEventListener('click', function () {
                    copyTextToClipboard(inviteInput.value, 'Watch Party invite link copied!');
                });
                inviteInput.addEventListener('click', function () {
                    try { inviteInput.select(); } catch (e) {}
                });
            }

            var openHouseholdQrZoom = function () {
                if (!activeRoom) {
                    return;
                }
                var hEntry = householdQrByRoomId[activeRoom.roomId];
                if (!hEntry || hEntry.status !== 'ready' || !hEntry.qrSvg) {
                    return;
                }
                openQrZoom({
                    mode: 'household',
                    roomName: activeRoom.name || 'Watch Party',
                    roomCode: activeRoom.roomId,
                    url: (inviteInput && inviteInput.value) || hEntry.inviteUrl || buildWatchPartyInviteUrl(activeRoom.roomId),
                    qrSvg: hEntry.qrSvg
                });
            };
            var householdQrBtn = rootEl.querySelector('#bfx-wp-household-qr-btn');
            var zoomHouseholdQrBtn = rootEl.querySelector('#bfx-wp-zoom-household-qr-btn');
            if (householdQrBtn) {
                householdQrBtn.addEventListener('click', openHouseholdQrZoom);
            }
            if (zoomHouseholdQrBtn) {
                zoomHouseholdQrBtn.addEventListener('click', openHouseholdQrZoom);
            }

            var shareInviteBtn = rootEl.querySelector('#bfx-wp-share-invite-btn');
            if (shareInviteBtn && inviteInput && activeRoom) {
                shareInviteBtn.addEventListener('click', function () {
                    var shareMedia = formatWatchPartyMediaLabel(activeRoom) || targetTitle;
                    try {
                        navigator.share({
                            title: activeRoom.name || (getBrandName() + ' Watch Party'),
                            text: shareMedia ? ('Join my Watch Party for "' + shareMedia + '" (Code ' + activeRoom.roomId + ')!') : ('Join my ' + getBrandName() + ' Watch Party (Code ' + activeRoom.roomId + ')!'),
                            url: inviteInput.value
                        }).catch(function () {});
                    } catch (e) {}
                });
            }

            var makeGuestBtn = rootEl.querySelector('#bfx-wp-make-guest-btn');
            if (makeGuestBtn && activeRoom) {
                makeGuestBtn.addEventListener('click', function () {
                    var selEl = rootEl.querySelector('#bfx-wp-guest-prof-sel');
                    var chosenProfId = (selEl && selEl.value) ? selEl.value : 'auto_guest';
                    makeGuestBtn.disabled = true;
                    makeGuestBtn.classList.add('streamflix-btn-loading');
                    var labelMedia = formatWatchPartyMediaLabel(activeRoom) || targetTitle;
                    apiFetch('/StreamFlix/GuestPasses/Create', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            label: 'Watch Party' + (labelMedia ? (' · ' + labelMedia.slice(0, 26)) : ''),
                            profileId: chosenProfId,
                            durationHours: 2,
                            maxRedemptions: 4,
                            watchPartyRoomId: activeRoom.roomId
                        })
                    }).then(function (created) {
                        if (modalClosed) {
                            if (created && created.createdAutoGuestProfile && typeof fetchPublicConfig === 'function') {
                                fetchPublicConfig(true).catch(function () {});
                            }
                            return;
                        }
                        applyGuestProfileRules(created);
                        if (created && created.createdAutoGuestProfile && typeof fetchPublicConfig === 'function') {
                            fetchPublicConfig(true).catch(function () {});
                        }
                        var rawGuestUrl = (created && created.shareUrl) || '';
                        if (rawGuestUrl && rawGuestUrl.charAt(0) === '/') {
                            rawGuestUrl = resolveWindowHttpOrigin() + rawGuestUrl;
                        }
                        var pName = (created && created.pass && created.pass.profileName) || (created && created.profileName) || 'Guest';
                        var resolvedComboUrl = (created && created.comboUrl)
                            || appendWatchPartyQueryToGuestUrl(rawGuestUrl, activeRoom.roomId);
                        guestInvitePass = {
                            passId: (created && created.pass && created.pass.id) || '',
                            roomId: activeRoom.roomId,
                            itemId: (created && created.pass && created.pass.watchPartyItemId) || (activeRoom.itemId ? normalizeGuid(activeRoom.itemId) : ''),
                            profileName: pName,
                            comboUrl: resolvedComboUrl,
                            qrSvg: (created && created.comboQrSvg) || ''
                        };
                        watchPartyState.guestInviteByRoomId[activeRoom.roomId] = guestInvitePass;
                        renderModalBody();
                        if (guestInvitePass.comboUrl) {
                            copyTextToClipboard(guestInvitePass.comboUrl, 'Combo Watch Party + Movie Guest Pass link copied!');
                        }
                    }).catch(function (err) {
                        makeGuestBtn.disabled = false;
                        makeGuestBtn.classList.remove('streamflix-btn-loading');
                        showToast((err && err.message) || 'Could not create Guest Pass link.', 'error');
                    });
                });
            }

            var copyGuestBtn = rootEl.querySelector('#bfx-wp-copy-guest-btn');
            var guestUrlInput = rootEl.querySelector('#bfx-wp-guest-url-input');
            if (copyGuestBtn && guestUrlInput) {
                copyGuestBtn.addEventListener('click', function () {
                    copyTextToClipboard(guestUrlInput.value, 'Guest Watch Party link copied!');
                });
                guestUrlInput.addEventListener('click', function () {
                    try { guestUrlInput.select(); } catch (e) {}
                });
            }
            var openGuestQrZoom = function () {
                if (!activeRoom || !guestInvitePass || !guestInvitePass.qrSvg) {
                    return;
                }
                openQrZoom({
                    mode: 'guest',
                    roomName: activeRoom.name || 'Watch Party',
                    roomCode: activeRoom.roomId,
                    profileName: guestInvitePass.profileName || 'Guest',
                    url: (guestUrlInput && guestUrlInput.value) || guestInvitePass.comboUrl,
                    qrSvg: guestInvitePass.qrSvg
                });
            };
            var guestQrBtn = rootEl.querySelector('#bfx-wp-guest-qr-btn');
            var zoomGuestQrBtn = rootEl.querySelector('#bfx-wp-zoom-guest-qr-btn');
            if (guestQrBtn) {
                guestQrBtn.addEventListener('click', openGuestQrZoom);
            }
            if (zoomGuestQrBtn) {
                zoomGuestQrBtn.addEventListener('click', openGuestQrZoom);
            }
            var shareGuestBtn = rootEl.querySelector('#bfx-wp-share-guest-btn');
            if (shareGuestBtn && guestUrlInput && activeRoom) {
                shareGuestBtn.addEventListener('click', function () {
                    var shareMedia = formatWatchPartyMediaLabel(activeRoom) || targetTitle;
                    try {
                        navigator.share({
                            title: activeRoom.name || (getBrandName() + ' Watch Party'),
                            text: shareMedia ? ('Watch "' + shareMedia + '" together with me (Watch Party Guest Pass included):') : ('Join my ' + getBrandName() + ' Watch Party (Guest Pass included):'),
                            url: guestUrlInput.value
                        }).catch(function () {});
                    } catch (e) {}
                });
            }
            var revokeGuestBtn = rootEl.querySelector('#bfx-wp-revoke-guest-btn');
            if (revokeGuestBtn && activeRoom && guestInvitePass && guestInvitePass.passId) {
                revokeGuestBtn.addEventListener('click', function () {
                    revokeGuestBtn.disabled = true;
                    var rid = activeRoom.roomId;
                    apiFetch('/StreamFlix/GuestPasses/Revoke', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: guestInvitePass.passId })
                    }).then(function () {
                        if (watchPartyState.guestInviteByRoomId) {
                            delete watchPartyState.guestInviteByRoomId[rid];
                        }
                        guestInvitePass = null;
                        if (!modalClosed) {
                            renderModalBody();
                        }
                        showToast('Watch Party Guest Pass removed.', 'info');
                    }).catch(function (err) {
                        revokeGuestBtn.disabled = false;
                        showToast((err && err.message) || 'Could not remove Guest Pass.', 'error');
                    });
                });
            }
        }

        var resolveTargetPromise = (rawContextItem && rawContextItem.Id && (rawContextItem.Type === 'Series' || rawContextItem.Type === 'Season'))
            ? resolvePlayableItem(rawContextItem).then(function (ep) {
                if (ep && ep.Id) {
                    resolvedPlayable = ep;
                }
            }).catch(function () {})
            : Promise.resolve();

        Promise.all([
            resolveTargetPromise,
            refreshWatchPartyRoomsList(true)
        ]).then(renderModalBody);
    }
