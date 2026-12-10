/* StreamFlix Client (12c) — Server-Authoritative Watch Together Sync Engine */
    /* ======================================================================
       PART B1. WATCH PARTY REAL-TIME TIMELINE & PLAYER SYNC ENGINE
       ====================================================================== */
    var PENDING_WATCHPARTY_KEY = 'streamflix_pending_watchparty_v2';
    var ACTIVE_WATCHPARTY_ROOM_KEY = 'streamflix_active_wp_room_v2';
    var WATCHPARTY_PARTICIPANT_KEY = 'streamflix_wp_participant_v2';
    var CO_WATCH_PROFILES_KEY = 'streamflix_cowatch_profiles_v1';

    var watchPartyState = {
        activeGroup: null,
        joinedGroupId: '',
        participantId: '',
        targetItem: null,
        groups: [],
        loading: false,
        processingPending: false,
        onModalRoomUpdated: null
    };

    var coWatchState = {
        profileIds: [],
        syncTimer: null,
        lastSyncedItemId: '',
        lastSyncedPosTicks: -1,
        lastSyncedAtMs: 0,
        completedItemId: '',
        inFlight: false,
        pendingPayload: null,
        unloadBound: false
    };

    try {
        var rawCoWatch = sessionStorage.getItem(CO_WATCH_PROFILES_KEY);
        if (rawCoWatch) {
            var parsedCoWatch = JSON.parse(rawCoWatch);
            if (Array.isArray(parsedCoWatch)) {
                coWatchState.profileIds = parsedCoWatch.filter(function (x) { return typeof x === 'string' && x.trim().length > 0; }).slice(0, 8);
            }
        }
    } catch (eCwLoad) {}

    var wpSync = {
        loopRunning: false,
        abortCtrl: null,
        driftTimer: null,
        pauseVerifyTimer: null,
        seekDebounceTimer: null,
        hardSeekSettleTimer: null,
        startupAlignTimer: null,
        bannerTimer: null,
        visibilityBound: false,
        snapshotPerfMs: 0,
        lastHalfRttSec: 0,
        lastVersion: 0,
        lastActionShownKey: '',
        lastSentActionId: '',
        suppressEventsUntil: 0,
        joinedAtMs: 0,
        followingItemId: '',
        autoLaunchedRoomItemKey: '',
        lastAutoLaunchItemId: '',
        lastAutoLaunchAtMs: 0,
        videoAttachedAtMs: 0,
        lastProgrammaticSeekAtMs: 0,
        lastProgrammaticSeekTargetSec: -1,
        lastTranscodeSeekAtMs: 0,
        lastUserGestureAtMs: 0,
        lastCommandSentAtMs: 0,
        lastCommandKind: '',
        streamOffsetSec: null,
        calibratedSrc: '',
        isTranscodingStream: false,
        lastNativeProgressAtMs: 0,
        isBuffering: false,
        autoplayBlocked: false,
        actionCounter: 0
    };

    try {
        watchPartyState.joinedGroupId = sessionStorage.getItem(ACTIVE_WATCHPARTY_ROOM_KEY) || '';
        watchPartyState.participantId = sessionStorage.getItem(WATCHPARTY_PARTICIPANT_KEY) || '';
    } catch (e) {}

    function getMyWatchPartyParticipantId() {
        var profSuffix = (state.activeProfile && state.activeProfile.id) ? ('_' + state.activeProfile.id) : '';
        var storageKey = WATCHPARTY_PARTICIPANT_KEY + profSuffix;
        if (watchPartyState.participantId && watchPartyState.participantId.length >= 8 && watchPartyState.participantKey === storageKey) {
            return watchPartyState.participantId;
        }
        var stored = '';
        try {
            stored = localStorage.getItem(storageKey) || sessionStorage.getItem(storageKey) || '';
        } catch (eRead) {}
        if (stored && stored.length >= 8) {
            watchPartyState.participantId = stored;
            watchPartyState.participantKey = storageKey;
            return stored;
        }
        var bytes = new Uint8Array(6);
        try {
            if (window.crypto && window.crypto.getRandomValues) {
                window.crypto.getRandomValues(bytes);
            } else {
                for (var b = 0; b < bytes.length; b++) {
                    bytes[b] = Math.floor(Math.random() * 256);
                }
            }
        } catch (e) {}
        var hex = '';
        for (var i = 0; i < bytes.length; i++) {
            hex += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
        }
        watchPartyState.participantId = 'wp-' + hex;
        watchPartyState.participantKey = storageKey;
        try {
            localStorage.setItem(storageKey, watchPartyState.participantId);
            sessionStorage.setItem(storageKey, watchPartyState.participantId);
        } catch (e) {}
        return watchPartyState.participantId;
    }

    function nextWatchPartyActionId() {
        wpSync.actionCounter = (wpSync.actionCounter + 1) % 1000000;
        var id = getMyWatchPartyParticipantId() + '-' + Date.now().toString(36) + '-' + wpSync.actionCounter;
        wpSync.lastSentActionId = id;
        return id;
    }

    function isWatchTogetherEnabled() {
        if (!state.config || state.config.enableWatchTogether === false) {
            return false;
        }
        if (!state.activeProfile || state.activeProfile.isKids) {
            return false;
        }
        return true;
    }

    function canUseSameScreenCoWatch() {
        if (!isWatchTogetherEnabled()) {
            return false;
        }
        if (typeof isGuestPassSession === 'function' && isGuestPassSession()) {
            return false;
        }
        if (state.activeProfile && state.activeProfile.isExternalUser) {
            return false;
        }
        return true;
    }

    function getEligibleCoWatchProfiles() {
        if (!canUseSameScreenCoWatch()) {
            return [];
        }
        var active = state.activeProfile || {};
        var activeId = String(active.id || '');
        var activeJfUid = active.jellyfinUserId ? normalizeGuid(active.jellyfinUserId) : '';
        var all = typeof getProfiles === 'function' ? getProfiles() : [];
        return all.filter(function (p) {
            if (!p || !p.id || p.id === activeId) {
                return false;
            }
            if (p.isExternalUser || p.showInHouseholdPicker === false) {
                return false;
            }
            if (activeJfUid && p.jellyfinUserId && normalizeGuid(p.jellyfinUserId) === activeJfUid) {
                return false;
            }
            return true;
        });
    }

    function persistCoWatchProfileIds(ids) {
        coWatchState.profileIds = ids;
        try {
            if (ids.length > 0) {
                sessionStorage.setItem(CO_WATCH_PROFILES_KEY, JSON.stringify(ids));
            } else {
                sessionStorage.removeItem(CO_WATCH_PROFILES_KEY);
            }
        } catch (eCwSave) {}
    }

    function getActiveCoWatchProfiles() {
        if (!coWatchState.profileIds.length || !canUseSameScreenCoWatch()) {
            return [];
        }
        var eligible = getEligibleCoWatchProfiles();
        var byId = {};
        for (var i = 0; i < eligible.length; i++) {
            byId[eligible[i].id] = eligible[i];
        }
        var activeList = [];
        var validIds = [];
        var seen = {};
        for (var j = 0; j < coWatchState.profileIds.length; j++) {
            var pid = String(coWatchState.profileIds[j] || '').trim();
            if (!pid || seen[pid] || !byId[pid]) {
                continue;
            }
            seen[pid] = true;
            validIds.push(pid);
            activeList.push(byId[pid]);
            if (validIds.length >= 8) {
                break;
            }
        }
        if (validIds.length !== coWatchState.profileIds.length) {
            persistCoWatchProfileIds(validIds);
        }
        return activeList;
    }

    function setCoWatchProfileIds(rawIds) {
        var eligible = getEligibleCoWatchProfiles();
        var eligibleMap = {};
        for (var i = 0; i < eligible.length; i++) {
            eligibleMap[eligible[i].id] = true;
        }
        var nextIds = [];
        var seen = {};
        var list = Array.isArray(rawIds) ? rawIds : [];
        for (var j = 0; j < list.length; j++) {
            var pid = String(list[j] || '').trim();
            if (!pid || seen[pid] || !eligibleMap[pid]) {
                continue;
            }
            seen[pid] = true;
            nextIds.push(pid);
            if (nextIds.length >= 8) {
                break;
            }
        }
        persistCoWatchProfileIds(nextIds);
        coWatchState.lastSyncedItemId = '';
        coWatchState.lastSyncedPosTicks = -1;
        coWatchState.completedItemId = '';
        if (nextIds.length > 0) {
            ensureCoWatchUnloadBound();
        }
        syncWatchPartyIndicators();
        return nextIds;
    }

    function toggleCoWatchProfile(profileId) {
        var pid = String(profileId || '').trim();
        if (!pid || !canUseSameScreenCoWatch()) {
            return false;
        }
        var current = getActiveCoWatchProfiles().map(function (p) { return p.id; });
        var idx = current.indexOf(pid);
        var added = idx === -1;
        if (added) {
            current.push(pid);
        } else {
            current.splice(idx, 1);
        }
        setCoWatchProfileIds(current);
        if (added && isVideoPlayerActive() && osdState && osdState.info && osdState.info.Id) {
            syncCoWatchPlaybackNow({ force: true });
        }
        return added;
    }

    function clearCoWatchProfiles() {
        if (coWatchState.syncTimer) {
            clearTimeout(coWatchState.syncTimer);
            coWatchState.syncTimer = null;
        }
        coWatchState.lastSyncedItemId = '';
        coWatchState.lastSyncedPosTicks = -1;
        coWatchState.lastSyncedAtMs = 0;
        coWatchState.completedItemId = '';
        coWatchState.pendingPayload = null;
        persistCoWatchProfileIds([]);
        syncWatchPartyIndicators();
    }

    function sanitizeCoWatchForActiveProfile() {
        if (!canUseSameScreenCoWatch()) {
            clearCoWatchProfiles();
            return;
        }
        getActiveCoWatchProfiles();
        syncWatchPartyIndicators();
    }

    function isCoWatchPlayableItem(item) {
        if (!item || !item.Id) {
            return false;
        }
        var t = String(item.Type || '');
        return !t || /^(Movie|Episode|Video|MusicVideo)$/i.test(t);
    }

    function buildCoWatchProgressPayload(videoEl, overrideItem, overridePosTicks, overrideDurTicks, forceCompleted) {
        var item = overrideItem || (osdState && osdState.info) || null;
        if (!isCoWatchPlayableItem(item)) {
            return null;
        }
        var itemId = normalizeGuid(item.Id);
        if (!itemId) {
            return null;
        }
        var posTicks = 0;
        if (typeof overridePosTicks === 'number' && isFinite(overridePosTicks) && overridePosTicks > 0) {
            posTicks = Math.round(overridePosTicks);
        } else if (videoEl) {
            var sec = typeof getEffectiveVideoPositionSec === 'function' ? getEffectiveVideoPositionSec(videoEl) : (Number(videoEl.currentTime) || 0);
            if (isFinite(sec) && sec > 0) {
                posTicks = Math.round(sec * 10000000);
            }
        }
        if (posTicks <= 0 && osdState && Number(osdState.lastKnownPosTicks) > 0 && osdState.info && normalizeGuid(osdState.info.Id) === itemId) {
            posTicks = Math.round(Number(osdState.lastKnownPosTicks));
        }
        var durTicks = (typeof overrideDurTicks === 'number' && isFinite(overrideDurTicks) && overrideDurTicks > 0)
            ? Math.round(overrideDurTicks)
            : (Number(item.RunTimeTicks) > 0 ? Math.round(Number(item.RunTimeTicks)) : (osdState && Number(osdState.lastKnownDurTicks) > 0 ? Math.round(Number(osdState.lastKnownDurTicks)) : 0));
        var completed = Boolean(forceCompleted || (durTicks > 0 && posTicks >= Math.round(durTicks * 0.90)));
        return {
            itemId: itemId,
            positionTicks: Math.max(0, posTicks),
            runTimeTicks: durTicks > 0 ? durTicks : null,
            completed: completed
        };
    }

    function dispatchCoWatchProgress(payload, opts) {
        opts = opts || {};
        if (!payload || !payload.itemId) {
            return;
        }
        var partners = getActiveCoWatchProfiles();
        if (!partners.length) {
            return;
        }
        if (!payload.completed && payload.positionTicks < 50000000) {
            return;
        }
        if (payload.completed) {
            if (coWatchState.completedItemId === payload.itemId && !opts.force) {
                return;
            }
            // Mark completion synchronously so a racing teardown/loadstart flush cannot resurrect the finished item
            coWatchState.completedItemId = payload.itemId;
        }
        if (!payload.completed && !opts.force
            && coWatchState.lastSyncedItemId === payload.itemId
            && Math.abs(payload.positionTicks - coWatchState.lastSyncedPosTicks) < 50000000) {
            return;
        }
        if (coWatchState.inFlight && !opts.keepalive) {
            coWatchState.pendingPayload = payload;
            return;
        }
        var body = {
            itemId: payload.itemId,
            sourceProfileId: (state.activeProfile && state.activeProfile.id) || '',
            targetProfileIds: partners.map(function (p) { return p.id; }),
            positionTicks: payload.positionTicks,
            runTimeTicks: payload.runTimeTicks,
            completed: Boolean(payload.completed)
        };
        if (!opts.keepalive) {
            coWatchState.inFlight = true;
        }
        apiFetch('/StreamFlix/WatchParty/CoWatchProgress', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            keepalive: Boolean(opts.keepalive),
            timeoutMs: 8000
        }).then(function (res) {
            coWatchState.lastSyncedItemId = payload.itemId;
            coWatchState.lastSyncedPosTicks = payload.positionTicks;
            coWatchState.lastSyncedAtMs = Date.now();
            if (!payload.completed && res && res.completed) {
                coWatchState.completedItemId = payload.itemId;
            }
        }).catch(function () {
            if (payload.completed && coWatchState.completedItemId === payload.itemId) {
                coWatchState.completedItemId = '';
            }
        }).then(function () {
            if (!opts.keepalive) {
                coWatchState.inFlight = false;
                var queued = coWatchState.pendingPayload;
                coWatchState.pendingPayload = null;
                if (queued) {
                    dispatchCoWatchProgress(queued, { force: Boolean(queued.completed) });
                }
            }
        });
    }

    function syncCoWatchPlaybackNow(opts) {
        opts = opts || {};
        if (!coWatchState.profileIds.length || !canUseSameScreenCoWatch()) {
            return;
        }
        var v = osdState && osdState.video ? osdState.video : null;
        var payload = buildCoWatchProgressPayload(v, null, null, null, Boolean(opts.completed));
        if (payload) {
            dispatchCoWatchProgress(payload, opts);
        }
    }

    function onCoWatchVideoEvent(evName, videoEl) {
        if (!coWatchState.profileIds.length || !canUseSameScreenCoWatch()) {
            return;
        }
        ensureCoWatchUnloadBound();
        if (evName === 'ended') {
            if (coWatchState.syncTimer) {
                clearTimeout(coWatchState.syncTimer);
                coWatchState.syncTimer = null;
            }
            var endPayload = buildCoWatchProgressPayload(videoEl, null, null, null, true);
            if (endPayload) {
                dispatchCoWatchProgress(endPayload, { force: true });
            }
            return;
        }
        if (evName === 'pause' || evName === 'seeked') {
            if (coWatchState.syncTimer) {
                clearTimeout(coWatchState.syncTimer);
            }
            coWatchState.syncTimer = setTimeout(function () {
                coWatchState.syncTimer = null;
                syncCoWatchPlaybackNow({});
            }, 1200);
            return;
        }
        if (evName === 'timeupdate') {
            var payload = buildCoWatchProgressPayload(videoEl, null, null, null, false);
            if (!payload) {
                return;
            }
            if (payload.completed) {
                if (coWatchState.completedItemId !== payload.itemId) {
                    dispatchCoWatchProgress(payload, { force: true });
                }
                return;
            }
            if (payload.positionTicks < 100000000) {
                return;
            }
            var nowMs = Date.now();
            if (nowMs - coWatchState.lastSyncedAtMs < 15000) {
                return;
            }
            if (coWatchState.lastSyncedItemId === payload.itemId
                && Math.abs(payload.positionTicks - coWatchState.lastSyncedPosTicks) < 80000000) {
                return;
            }
            dispatchCoWatchProgress(payload, {});
        }
    }

    function onCoWatchOsdTeardown(endedItem, endedPosTicks, endedDurTicks, useKeepalive) {
        if (coWatchState.syncTimer) {
            clearTimeout(coWatchState.syncTimer);
            coWatchState.syncTimer = null;
        }
        if (!coWatchState.profileIds.length || !canUseSameScreenCoWatch()) {
            return;
        }
        var payload = buildCoWatchProgressPayload(null, endedItem, endedPosTicks, endedDurTicks, false);
        if (payload && coWatchState.completedItemId !== payload.itemId) {
            dispatchCoWatchProgress(payload, { keepalive: Boolean(useKeepalive), force: true });
        }
        // Outgoing item is finished with; allow a later rewatch of it to flush normally
        coWatchState.completedItemId = '';
    }

    function ensureCoWatchUnloadBound() {
        if (coWatchState.unloadBound || typeof window === 'undefined' || !window.addEventListener) {
            return;
        }
        coWatchState.unloadBound = true;
        window.addEventListener('pagehide', function () {
            if (!coWatchState.profileIds.length || !canUseSameScreenCoWatch() || !isVideoPlayerActive()) {
                return;
            }
            var item = osdState && osdState.info ? osdState.info : null;
            var pos = osdState ? (Number(osdState.lastKnownPosTicks) || 0) : 0;
            var dur = osdState ? (Number(osdState.lastKnownDurTicks) || 0) : 0;
            var payload = buildCoWatchProgressPayload(osdState && osdState.video, item, pos, dur, false);
            if (payload && coWatchState.completedItemId !== payload.itemId) {
                dispatchCoWatchProgress(payload, { keepalive: true, force: true });
            }
        });
    }

    function isValidWatchPartyRoomCode(raw) {
        return /^[A-Za-z0-9-]{4,36}$/.test(String(raw || '').trim());
    }

    function extractWatchPartyCodeFromInput(rawInput) {
        var s = String(rawInput || '').trim();
        if (!s) {
            return '';
        }
        var m = s.match(/(?:[?&#]|^)watchparty=([A-Za-z0-9-]{4,36})/i);
        if (m && m[1]) {
            return m[1].toUpperCase();
        }
        if (s.indexOf('://') !== -1 || s.indexOf('/') !== -1) {
            return '';
        }
        var cleaned = s.replace(/[^A-Za-z0-9-]/g, '').toUpperCase();
        return isValidWatchPartyRoomCode(cleaned) ? cleaned : '';
    }

    function normalizeWatchPartyRoomSnapshot(raw) {
        if (!raw || typeof raw !== 'object') {
            return null;
        }
        var rid = String(raw.roomId || raw.RoomId || raw.groupId || raw.GroupId || '').trim().toUpperCase();
        if (!rid) {
            return null;
        }
        var rawParts = Array.isArray(raw.participants)
            ? raw.participants
            : (Array.isArray(raw.Participants) ? raw.Participants : []);
        var parts = rawParts.map(function (p) {
            if (!p || typeof p !== 'object') {
                return null;
            }
            return {
                participantId: String(p.participantId || p.ParticipantId || ''),
                profileId: String(p.profileId || p.ProfileId || ''),
                displayName: String(p.displayName || p.DisplayName || 'Viewer'),
                avatarEmoji: String(p.avatarEmoji || p.AvatarEmoji || '🎬'),
                avatarColorHex: String(p.avatarColorHex || p.AvatarColorHex || '#E50914'),
                isHost: Boolean(p.isHost !== undefined ? p.isHost : p.IsHost),
                positionSeconds: Number(p.positionSeconds !== undefined ? p.positionSeconds : (p.PositionSeconds || 0)) || 0,
                isBuffering: Boolean(p.isBuffering !== undefined ? p.isBuffering : p.IsBuffering)
            };
        }).filter(Boolean);

        var rName = String(raw.name || raw.Name || raw.groupName || raw.GroupName || 'Watch Party');
        var sNum = raw.seasonNumber !== undefined ? raw.seasonNumber : raw.SeasonNumber;
        var eNum = raw.episodeNumber !== undefined ? raw.episodeNumber : raw.EpisodeNumber;
        var rtTicks = raw.runTimeTicks !== undefined ? raw.runTimeTicks : raw.RunTimeTicks;
        var pCount = Number(raw.participantCount !== undefined ? raw.participantCount : raw.ParticipantCount) || parts.length || 1;

        return {
            roomId: rid,
            groupId: rid,
            name: rName,
            groupName: rName,
            version: Number(raw.version !== undefined ? raw.version : (raw.Version || 0)) || 0,
            serverNowUtcMs: Number(raw.serverNowUtcMs !== undefined ? raw.serverNowUtcMs : (raw.ServerNowUtcMs || Date.now())) || Date.now(),
            hostParticipantId: String(raw.hostParticipantId || raw.HostParticipantId || ''),
            hostProfileId: String(raw.hostProfileId || raw.HostProfileId || ''),
            creatorProfileId: String(raw.creatorProfileId || raw.CreatorProfileId || ''),
            hostName: String(raw.hostName || raw.HostName || ''),
            hostControlOnly: Boolean(raw.hostControlOnly !== undefined ? raw.hostControlOnly : raw.HostControlOnly),
            itemId: String(raw.itemId || raw.ItemId || ''),
            itemName: String(raw.itemName || raw.ItemName || ''),
            seriesName: String(raw.seriesName || raw.SeriesName || ''),
            seasonNumber: sNum != null ? Number(sNum) : null,
            episodeNumber: eNum != null ? Number(eNum) : null,
            itemType: String(raw.itemType || raw.ItemType || ''),
            runTimeTicks: rtTicks != null ? Number(rtTicks) : null,
            isPlaying: Boolean(raw.isPlaying !== undefined ? raw.isPlaying : raw.IsPlaying),
            state: String(raw.state || raw.State || 'Lobby'),
            basePositionSeconds: Number(raw.basePositionSeconds !== undefined ? raw.basePositionSeconds : (raw.BasePositionSeconds || 0)) || 0,
            expectedPositionSeconds: Number(raw.expectedPositionSeconds !== undefined ? raw.expectedPositionSeconds : (raw.ExpectedPositionSeconds || 0)) || 0,
            stateUpdatedAtUtcMs: Number(raw.stateUpdatedAtUtcMs !== undefined ? raw.stateUpdatedAtUtcMs : (raw.StateUpdatedAtUtcMs || 0)) || 0,
            lastActionId: String(raw.lastActionId || raw.LastActionId || ''),
            lastActionKind: String(raw.lastActionKind || raw.LastActionKind || ''),
            lastActorParticipantId: String(raw.lastActorParticipantId || raw.LastActorParticipantId || ''),
            lastActionBy: String(raw.lastActionBy || raw.LastActionBy || ''),
            lastActionText: String(raw.lastActionText || raw.LastActionText || ''),
            lastActionAtUtcMs: Number(raw.lastActionAtUtcMs !== undefined ? raw.lastActionAtUtcMs : (raw.LastActionAtUtcMs || 0)) || 0,
            participantCount: pCount,
            participants: parts
        };
    }

    function normalizeWatchPartyRoomsArray(rawList) {
        if (!Array.isArray(rawList)) {
            return [];
        }
        return rawList.map(normalizeWatchPartyRoomSnapshot).filter(Boolean);
    }

    function setJoinedWatchPartyGroupId(roomId) {
        var norm = roomId ? String(roomId).trim().toUpperCase() : '';
        watchPartyState.joinedGroupId = norm;
        try {
            if (norm) {
                sessionStorage.setItem(ACTIVE_WATCHPARTY_ROOM_KEY, norm);
            } else {
                sessionStorage.removeItem(ACTIVE_WATCHPARTY_ROOM_KEY);
            }
        } catch (e) {}
    }

    function markWatchPartyRoomItemAutoLaunched(roomId, itemId) {
        var r = String(roomId || '').trim().toUpperCase();
        var it = itemId ? normalizeGuid(itemId) : '';
        if (r && it) {
            wpSync.autoLaunchedRoomItemKey = r + ':' + it;
            wpSync.lastAutoLaunchItemId = it;
            wpSync.lastAutoLaunchAtMs = Date.now();
        }
    }

    function suppressLocalWatchPartyEvents(ms) {
        var until = performance.now() + Math.max(250, Number(ms) || 2500);
        if (until > wpSync.suppressEventsUntil) {
            wpSync.suppressEventsUntil = until;
        }
    }

    function isLocalWatchPartySuppressed() {
        return performance.now() < wpSync.suppressEventsUntil;
    }

    function isMyWatchPartyHostProfile(room) {
        if (!room || isGuestPassSession()) {
            return false;
        }
        var myProfId = String((state.activeProfile && state.activeProfile.id) || '').trim().toLowerCase();
        if (!myProfId) {
            return false;
        }
        var hostProf = String(room.hostProfileId || '').trim().toLowerCase();
        var creatorProf = String(room.creatorProfileId || '').trim().toLowerCase();
        return Boolean((hostProf && hostProf === myProfId) || (creatorProf && creatorProf === myProfId));
    }

    function canControlWatchPartyRoom(room) {
        var r = room || watchPartyState.activeGroup;
        if (!r) {
            return false;
        }
        if (!r.hostControlOnly) {
            return true;
        }
        if (r.hostParticipantId && r.hostParticipantId === getMyWatchPartyParticipantId()) {
            return true;
        }
        if (isMyWatchPartyHostProfile(r)) {
            return true;
        }
        return Boolean(!isGuestPassSession() && isProfileManagementAdmin());
    }

    function canDeleteWatchPartyRoom(room) {
        var r = room || watchPartyState.activeGroup;
        if (!r) {
            return false;
        }
        if (r.hostParticipantId && r.hostParticipantId === getMyWatchPartyParticipantId()) {
            return true;
        }
        if (!isGuestPassSession() && isProfileManagementAdmin()) {
            return true;
        }
        if (isMyWatchPartyHostProfile(r)) {
            return true;
        }
        if (!isGuestPassSession() && !r.hostControlOnly) {
            return true;
        }
        return false;
    }

    function getAuthoritativeRoomPositionSec(room) {
        var r = room || watchPartyState.activeGroup;
        if (!r) {
            return 0;
        }
        var base = Number(r.expectedPositionSeconds || 0) + (r.isPlaying ? (wpSync.lastHalfRttSec || 0) : 0);
        if (!r.isPlaying) {
            return Math.max(0, base);
        }
        var snapMs = wpSync.snapshotPerfMs || performance.now();
        var elapsed = Math.max(0, (performance.now() - snapMs) / 1000);
        var pos = base + elapsed;
        if (r.runTimeTicks && Number(r.runTimeTicks) > 0) {
            pos = Math.min(pos, Number(r.runTimeTicks) / 10000000);
        }
        return Math.max(0, pos);
    }

    function parseOsdClockTextToSec(text) {
        var clean = String(text || '').trim().replace(/^-\s*/, '');
        if (!clean || !/^\d+(?::\d{2}){1,2}$/.test(clean)) {
            return null;
        }
        var parts = clean.split(':').map(function (p) { return parseInt(p, 10) || 0; });
        if (parts.length === 3) {
            return parts[0] * 3600 + parts[1] * 60 + parts[2];
        }
        if (parts.length === 2) {
            return parts[0] * 60 + parts[1];
        }
        return null;
    }

    function getKnownTotalDurationSec(v) {
        var infoTicks = (osdState && osdState.info && Number(osdState.info.RunTimeTicks)) || 0;
        if (!infoTicks && watchPartyState.activeGroup && Number(watchPartyState.activeGroup.runTimeTicks) > 0) {
            infoTicks = Number(watchPartyState.activeGroup.runTimeTicks);
        }
        if (infoTicks > 0) {
            return infoTicks / 10000000;
        }
        var vd = v ? Number(v.duration) : 0;
        return (isFinite(vd) && vd > 0) ? vd : 0;
    }

    function isDirectFullTimelineVideo(v) {
        if (!v) {
            return false;
        }
        if (wpSync.streamOffsetSec !== null) {
            return wpSync.streamOffsetSec === 0 && !wpSync.isTranscodingStream;
        }
        var vd = Number(v.duration);
        if (!isFinite(vd) || vd <= 5) {
            return false;
        }
        var totalSec = getKnownTotalDurationSec(v);
        if (!totalSec || Math.abs(vd - totalSec) <= Math.max(25, totalSec * 0.06)) {
            return true;
        }
        return false;
    }

    function isTranscodedOrHlsStream(v) {
        if (wpSync.isTranscodingStream) {
            return true;
        }
        if (wpSync.streamOffsetSec !== null && wpSync.streamOffsetSec > 2) {
            return true;
        }
        var src = v ? String(v.currentSrc || v.src || '').toLowerCase() : '';
        if (src && (src.indexOf('.m3u8') !== -1 || src.indexOf('/videos/') !== -1 && src.indexOf('master.') !== -1 || src.indexOf('blob:') === 0)) {
            return true;
        }
        return !isDirectFullTimelineVideo(v);
    }

    function inferStreamOffsetSecIfNeeded(v, rawCur) {
        var curSrc = String(v.currentSrc || v.src || '');
        if (curSrc && wpSync.calibratedSrc && curSrc !== wpSync.calibratedSrc) {
            wpSync.streamOffsetSec = null;
            wpSync.calibratedSrc = '';
        }
        if (wpSync.streamOffsetSec !== null) {
            return wpSync.streamOffsetSec;
        }
        if (curSrc) {
            var m = curSrc.match(/[?&]StartTimeTicks=(\d+)/i);
            if (m && m[1]) {
                var startSec = parseInt(m[1], 10) / 10000000;
                if (isFinite(startSec) && startSec > 5 && rawCur < 20 && rawCur < startSec - 4) {
                    return startSec;
                }
            }
        }
        // Only inspect OSD clock when the OSD bottom bar is actively visible (Jellyfin freezes slider/clock DOM when OSD hides!)
        var visibleBottom = document.querySelector('#videoOsdPage:not(.hide) .videoOsdBottom:not(.hide)');
        if (visibleBottom) {
            var posEl = visibleBottom.querySelector('.osdPositionText');
            var clockSec = posEl ? parseOsdClockTextToSec(posEl.textContent) : null;
            if (clockSec !== null && Math.abs(clockSec - rawCur) > 12) {
                return Math.max(0, clockSec - rawCur);
            }
        }
        return 0;
    }

    function getEffectiveVideoPositionSec(v) {
        v = v || (osdState && osdState.video);
        if (!v) {
            return 0;
        }
        var rawCur = Math.max(0, Number(v.currentTime) || 0);
        var offset = inferStreamOffsetSecIfNeeded(v, rawCur);
        return Math.max(0, offset + rawCur);
    }

    function isWithinVideoSeekable(v, localSec) {
        if (!v || !isFinite(localSec) || localSec < 0) {
            return false;
        }
        try {
            var ranges = v.seekable;
            if (!ranges || !ranges.length) {
                return false;
            }
            for (var i = 0; i < ranges.length; i++) {
                var start = ranges.start(i);
                var end = ranges.end(i);
                if (localSec >= start - 0.5 && localSec <= end + 1.0 && (end - start > 25 || isDirectFullTimelineVideo(v))) {
                    return true;
                }
            }
        } catch (e) {}
        return false;
    }

    function seekEffectiveVideoToSec(v, targetSec, allowTranscodeRestart) {
        v = v || (osdState && osdState.video);
        if (!v) {
            return false;
        }
        var totalSec = getKnownTotalDurationSec(v);
        var clamped = Math.max(0, Number(targetSec) || 0);
        if (totalSec > 2 && clamped > totalSec - 0.5) {
            clamped = Math.max(0, totalSec - 0.5);
        }

        var isTranscode = isTranscodedOrHlsStream(v);
        var offset = inferStreamOffsetSecIfNeeded(v, Math.max(0, Number(v.currentTime) || 0));
        var localTarget = clamped - offset;

        // 1. Prefer direct HTMLMediaElement seek whenever target lies inside seekable buffer/timeline (zero FFmpeg restart!)
        if (localTarget >= 0 && (isDirectFullTimelineVideo(v) || isWithinVideoSeekable(v, localTarget))) {
            wpSync.lastProgrammaticSeekAtMs = Date.now();
            wpSync.lastProgrammaticSeekTargetSec = clamped;
            suppressLocalWatchPartyEvents(isTranscode ? 5500 : 3200);
            try {
                v.currentTime = localTarget;
                return true;
            } catch (eDirect) {}
        }

        // 2. Never restart server FFmpeg transcoding on routine background drift checks!
        if (allowTranscodeRestart === false) {
            return false;
        }

        var nowMs = Date.now();
        if (nowMs - wpSync.lastTranscodeSeekAtMs < 6000) {
            return false;
        }

        wpSync.lastTranscodeSeekAtMs = nowMs;
        wpSync.lastProgrammaticSeekAtMs = nowMs;
        wpSync.lastProgrammaticSeekTargetSec = clamped;
        suppressLocalWatchPartyEvents(8000);

        // 3. Try Jellyfin playbackManager.seek(ticks) first if exposed
        try {
            var pm = window.StreamFlixPlaybackManager || window.playbackManager;
            if (pm && typeof pm.seek === 'function') {
                pm.seek(Math.round(clamped * 10000000));
                if (wpSync.streamOffsetSec !== null && wpSync.streamOffsetSec > 0) {
                    wpSync.streamOffsetSec = clamped;
                }
                return true;
            }
        } catch (ePm) {}

        // 4. Fallback: single .osdPositionSlider 'change' event (never 'input' + 'change' double dispatch)
        var slider = document.querySelector('#videoOsdPage .osdPositionSlider');
        if (slider && totalSec > 5) {
            var pct = Math.min(99.95, Math.max(0, (clamped / totalSec) * 100));
            slider.__bfxWpProgrammatic = true;
            try {
                slider.value = String(pct.toFixed(3));
                slider.dispatchEvent(new Event('change', { bubbles: true }));
                if (wpSync.streamOffsetSec !== null && wpSync.streamOffsetSec > 0) {
                    wpSync.streamOffsetSec = clamped;
                }
            } catch (eSlider) {
                try { v.currentTime = Math.max(0, localTarget); } catch (e2) {}
            } finally {
                setTimeout(function () {
                    slider.__bfxWpProgrammatic = false;
                }, 250);
            }
            return true;
        }

        return false;
    }

    function showWatchPartyOsdBanner(text) {
        if (!text || !isVideoPlayerActive() || !document.body) {
            return;
        }
        var banner = document.getElementById('bfx-wp-osd-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'bfx-wp-osd-banner';
            banner.setAttribute('role', 'status');
            banner.setAttribute('aria-live', 'polite');
            document.body.appendChild(banner);
        }
        banner.innerHTML = '<span class="bfx-wp-pulse-dot" aria-hidden="true"></span><span>' + escapeHtml(text) + '</span>';
        void banner.offsetWidth;
        banner.classList.add('is-visible');
        if (wpSync.bannerTimer) {
            clearTimeout(wpSync.bannerTimer);
        }
        wpSync.bannerTimer = setTimeout(function () {
            var el = document.getElementById('bfx-wp-osd-banner');
            if (el) {
                el.classList.remove('is-visible');
            }
        }, 2900);
    }

    function removeWatchPartyAutoplayUnlockPill() {
        wpSync.autoplayBlocked = false;
        var el = document.getElementById('bfx-wp-autoplay-unlock');
        if (el && el.parentNode) {
            el.parentNode.removeChild(el);
        }
    }

    function showWatchPartyAutoplayUnlockPill() {
        if (!isVideoPlayerActive() || !document.body) {
            return;
        }
        wpSync.autoplayBlocked = true;
        var btn = document.getElementById('bfx-wp-autoplay-unlock');
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'bfx-wp-autoplay-unlock';
            btn.innerHTML = icon('play') + '<span>Tap to Sync &amp; Play with Party</span>';
            btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                removeWatchPartyAutoplayUnlockPill();
                var v = osdState && osdState.video;
                if (v && watchPartyState.activeGroup) {
                    suppressLocalWatchPartyEvents(4000);
                    seekEffectiveVideoToSec(v, getAuthoritativeRoomPositionSec(), true);
                    if (watchPartyState.activeGroup.isPlaying) {
                        var pr = v.play();
                        if (pr && typeof pr.catch === 'function') {
                            pr.catch(function () {});
                        }
                    }
                }
            });
            document.body.appendChild(btn);
        }
    }

    function resetVideoPlaybackRate(v) {
        v = v || (osdState && osdState.video);
        if (v && isFinite(v.playbackRate) && v.playbackRate !== 1) {
            try { v.playbackRate = 1; } catch (e) {}
        }
    }

    function bindWatchPartyVisibilityWatcher() {
        if (wpSync.visibilityBound || typeof document === 'undefined') {
            return;
        }
        wpSync.visibilityBound = true;
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden && watchPartyState.activeGroup && isWatchTogetherEnabled()) {
                suppressLocalWatchPartyEvents(2500);
                setTimeout(function () {
                    if (!document.hidden && watchPartyState.activeGroup) {
                        reconcilePlayerWithRoom(false);
                    }
                }, 900);
            }
        });
    }

    function reconcilePlayerWithRoom(forceHardSeek) {
        var room = watchPartyState.activeGroup;
        if (!room || !isWatchTogetherEnabled()) {
            resetVideoPlaybackRate();
            removeWatchPartyAutoplayUnlockPill();
            return;
        }

        // Never manipulate playback or auto-launch from a backgrounded mobile WebView / native ExoPlayer overlay
        if (document.hidden) {
            return;
        }

        // 1. One-shot auto-launch per (roomId + itemId) so slow HLS startup, native ExoPlayer, or pressing Back NEVER loops!
        var roomItemNorm = room.itemId ? normalizeGuid(room.itemId) : '';
        if (roomItemNorm && !isGateOpen()) {
            var curOsdNorm = (osdState && osdState.info && osdState.info.Id) ? normalizeGuid(osdState.info.Id) : '';
            var inPlayer = isVideoPlayerActive();
            var launchKey = room.roomId + ':' + roomItemNorm;

            if (inPlayer && curOsdNorm && curOsdNorm === roomItemNorm) {
                wpSync.autoLaunchedRoomItemKey = launchKey;
            } else if (!inPlayer || (curOsdNorm && curOsdNorm !== roomItemNorm)) {
                if (wpSync.autoLaunchedRoomItemKey !== launchKey) {
                    wpSync.autoLaunchedRoomItemKey = launchKey;
                    wpSync.lastAutoLaunchItemId = roomItemNorm;
                    wpSync.lastAutoLaunchAtMs = Date.now();
                    wpSync.followingItemId = roomItemNorm;
                    var startTicks = Math.max(0, Math.round(getAuthoritativeRoomPositionSec(room) * 10000000));
                    playItemImmediately(room.itemId, null, null, startTicks, { fromWatchPartyFollow: true });
                }
                return;
            }
        }

        // 2. Align <video> play/pause state & timeline calmly withoutplaybackRate jitter or buffering loops
        var v = osdState && osdState.video;
        if (!v || !isVideoPlayerActive() || v.readyState < 1) {
            return;
        }
        if (roomItemNorm && osdState.info && osdState.info.Id && normalizeGuid(osdState.info.Id) !== roomItemNorm) {
            return;
        }

        resetVideoPlaybackRate(v);

        var nowMs = Date.now();
        var isTranscode = isTranscodedOrHlsStream(v);
        var sinceAttachMs = nowMs - (wpSync.videoAttachedAtMs || 0);
        var sinceProgSeekMs = nowMs - (wpSync.lastProgrammaticSeekAtMs || 0);
        var expectedSec = getAuthoritativeRoomPositionSec(room);
        var actualSec = getEffectiveVideoPositionSec(v);
        var absDrift = Math.abs(actualSec - expectedSec);

        // Room is PAUSED
        if (!room.isPlaying) {
            removeWatchPartyAutoplayUnlockPill();
            if (!v.paused && !v.ended) {
                suppressLocalWatchPartyEvents(3000);
                try { v.pause(); } catch (ePause) {}
            }
            if (!v.seeking && !wpSync.isBuffering && sinceAttachMs > 2000 && sinceProgSeekMs > 4000) {
                if (forceHardSeek && absDrift > (isTranscode ? 3.5 : 1.5)) {
                    seekEffectiveVideoToSec(v, expectedSec, absDrift > 6.0);
                } else if (!forceHardSeek && !isTranscode && absDrift > 3.5) {
                    seekEffectiveVideoToSec(v, expectedSec, false);
                }
            }
            return;
        }

        // Room is PLAYING — start playback if paused (and not currently mid-seek)
        if (v.paused && !v.ended && !wpSync.autoplayBlocked && !v.seeking && sinceAttachMs > 900) {
            suppressLocalWatchPartyEvents(3200);
            try {
                var playPromise = v.play();
                if (playPromise && typeof playPromise.catch === 'function') {
                    playPromise.catch(function () {
                        showWatchPartyAutoplayUnlockPill();
                    });
                }
            } catch (ePlay) {
                showWatchPartyAutoplayUnlockPill();
            }
        }

        // Never interrupt a video element that is actively buffering or seeking!
        if (wpSync.isBuffering || v.seeking || v.readyState < 3) {
            if (forceHardSeek && !wpSync.hardSeekSettleTimer) {
                wpSync.hardSeekSettleTimer = setTimeout(function () {
                    wpSync.hardSeekSettleTimer = null;
                    if (watchPartyState.activeGroup && isVideoPlayerActive()) {
                        reconcilePlayerWithRoom(true);
                    }
                }, 1800);
            }
            return;
        }

        if (forceHardSeek) {
            if (sinceAttachMs < 2500) {
                if (!wpSync.hardSeekSettleTimer) {
                    wpSync.hardSeekSettleTimer = setTimeout(function () {
                        wpSync.hardSeekSettleTimer = null;
                        reconcilePlayerWithRoom(true);
                    }, 2200);
                }
                return;
            }
            if (sinceProgSeekMs < 2500 && Math.abs(expectedSec - wpSync.lastProgrammaticSeekTargetSec) < 3.0) {
                return;
            }
            if (absDrift > (isTranscode ? 4.0 : 1.8)) {
                seekEffectiveVideoToSec(v, expectedSec, true);
            }
            return;
        }

        // Periodic calm drift check: give mobile/transcode streams ample settle time and never restart FFmpeg for minor HLS latency
        var attachGraceMs = isTranscode ? 22000 : 12000;
        var seekGraceMs = isTranscode ? 20000 : 12000;
        if (sinceAttachMs < attachGraceMs || sinceProgSeekMs < seekGraceMs) {
            return;
        }

        var maxAllowedDriftSec = isTranscode ? 16.0 : 7.5;
        if (absDrift > maxAllowedDriftSec) {
            seekEffectiveVideoToSec(v, expectedSec, absDrift > 26.0);
        }
    }

    function applyIncomingRoomSnapshot(rawRoom, rttMs, opts) {
        var room = normalizeWatchPartyRoomSnapshot(rawRoom);
        if (!room || !room.roomId) {
            return null;
        }
        opts = opts || {};
        var prevVersion = wpSync.lastVersion || 0;
        var nextVersion = Number(room.version || 0);
        var versionChanged = !prevVersion || nextVersion !== prevVersion || Boolean(opts.forceReconcile);

        watchPartyState.activeGroup = room;
        setJoinedWatchPartyGroupId(room.roomId);
        wpSync.lastHalfRttSec = Math.min(1.0, Math.max(0, (Number(rttMs) || 0) / 2000));
        wpSync.snapshotPerfMs = performance.now();
        wpSync.lastVersion = nextVersion;

        if (room.itemId && wpSync.followingItemId && normalizeGuid(room.itemId) === wpSync.followingItemId && isVideoPlayerActive()) {
            wpSync.followingItemId = '';
        }

        var actionKey = String(room.version || '') + ':' + String(room.lastActionAtUtcMs || '');
        if (actionKey !== wpSync.lastActionShownKey) {
            var hadPrior = Boolean(wpSync.lastActionShownKey);
            wpSync.lastActionShownKey = actionKey;
            var isFromOther = room.lastActorParticipantId && room.lastActorParticipantId !== getMyWatchPartyParticipantId()
                && (!room.lastActionId || room.lastActionId !== wpSync.lastSentActionId);
            var isRecent = room.lastActionAtUtcMs && Math.abs((room.serverNowUtcMs || Date.now()) - room.lastActionAtUtcMs) < 8000;
            if (hadPrior && isFromOther && isRecent && room.lastActionText) {
                showWatchPartyOsdBanner(room.lastActionText);
            }
        }

        bindWatchPartyVisibilityWatcher();
        syncWatchPartyIndicators();
        ensureWatchPartyDriftTimer();
        ensureWatchPartyLongPollLoop();

        if (versionChanged) {
            var isOwnEcho = Boolean(room.lastActionId && room.lastActionId === wpSync.lastSentActionId);
            if (!isOwnEcho) {
                reconcilePlayerWithRoom(room.lastActionKind === 'seek' || room.lastActionKind === 'set_media');
            }
            if (typeof watchPartyState.onModalRoomUpdated === 'function') {
                try { watchPartyState.onModalRoomUpdated(room); } catch (eModal) {}
            }
        }
        return room;
    }

    function stopWatchPartySyncEngine() {
        wpSync.loopRunning = false;
        if (wpSync.abortCtrl) {
            try { wpSync.abortCtrl.abort(); } catch (e) {}
            wpSync.abortCtrl = null;
        }
        if (wpSync.driftTimer) {
            clearInterval(wpSync.driftTimer);
            wpSync.driftTimer = null;
        }
        if (wpSync.pauseVerifyTimer) {
            clearTimeout(wpSync.pauseVerifyTimer);
            wpSync.pauseVerifyTimer = null;
        }
        if (wpSync.seekDebounceTimer) {
            clearTimeout(wpSync.seekDebounceTimer);
            wpSync.seekDebounceTimer = null;
        }
        if (wpSync.hardSeekSettleTimer) {
            clearTimeout(wpSync.hardSeekSettleTimer);
            wpSync.hardSeekSettleTimer = null;
        }
        if (wpSync.startupAlignTimer) {
            clearTimeout(wpSync.startupAlignTimer);
            wpSync.startupAlignTimer = null;
        }
        wpSync.lastVersion = 0;
        wpSync.lastActionShownKey = '';
        wpSync.followingItemId = '';
        wpSync.autoLaunchedRoomItemKey = '';
        wpSync.lastAutoLaunchItemId = '';
        resetVideoPlaybackRate();
        removeWatchPartyAutoplayUnlockPill();
    }

    function ensureWatchPartyDriftTimer() {
        if (!watchPartyState.activeGroup) {
            if (wpSync.driftTimer) {
                clearInterval(wpSync.driftTimer);
                wpSync.driftTimer = null;
            }
            return;
        }
        if (wpSync.driftTimer) {
            return;
        }
        wpSync.driftTimer = setInterval(function () {
            if (!watchPartyState.activeGroup || !isWatchTogetherEnabled()) {
                stopWatchPartySyncEngine();
                return;
            }
            if (!document.hidden && !wpSync.isBuffering && isVideoPlayerActive()) {
                reconcilePlayerWithRoom(false);
            }
        }, 4000);
    }

    function detachEndedWatchPartyCleanly(notifyViewer) {
        var hadActive = Boolean(watchPartyState.activeGroup);
        setJoinedWatchPartyGroupId('');
        watchPartyState.activeGroup = null;
        stopWatchPartySyncEngine();
        syncWatchPartyIndicators();
        if (notifyViewer && hadActive) {
            if (isVideoPlayerActive()) {
                showWatchPartyOsdBanner('Watch Party ended.');
            } else if (typeof showToast === 'function') {
                showToast('Watch Party ended.', 'info');
            }
        }
        if (typeof watchPartyState.onModalRoomUpdated === 'function') {
            if (typeof refreshWatchPartyRoomsList === 'function') {
                refreshWatchPartyRoomsList(true).then(function () {
                    try {
                        if (typeof watchPartyState.onModalRoomUpdated === 'function') {
                            watchPartyState.onModalRoomUpdated(null);
                        }
                    } catch (eM) {}
                });
            } else {
                try { watchPartyState.onModalRoomUpdated(null); } catch (eM2) {}
            }
        }
    }

    function ensureWatchPartyLongPollLoop() {
        if (wpSync.loopRunning || !watchPartyState.joinedGroupId || !isWatchTogetherEnabled()) {
            return;
        }
        wpSync.loopRunning = true;

        function step(backoffMs) {
            if (!wpSync.loopRunning || !watchPartyState.joinedGroupId || !isWatchTogetherEnabled()) {
                wpSync.loopRunning = false;
                return;
            }
            var waitBefore = Math.max(0, Number(backoffMs) || 0);
            setTimeout(function () {
                if (!wpSync.loopRunning || !watchPartyState.joinedGroupId) {
                    wpSync.loopRunning = false;
                    return;
                }
                var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
                wpSync.abortCtrl = ctrl;
                var roomId = watchPartyState.joinedGroupId;
                var pid = getMyWatchPartyParticipantId();
                var profId = (state.activeProfile && state.activeProfile.id) || '';
                var sinceVer = wpSync.lastVersion || 0;
                var waitMs = document.hidden ? 12000 : 10000;
                var qs = '?roomId=' + encodeURIComponent(roomId)
                    + '&participantId=' + encodeURIComponent(pid)
                    + '&profileId=' + encodeURIComponent(profId)
                    + '&sinceVersion=' + encodeURIComponent(String(sinceVer))
                    + '&waitMs=' + (sinceVer > 0 ? waitMs : 0);

                if (!document.hidden && isVideoPlayerActive() && osdState && osdState.video) {
                    qs += '&pos=' + encodeURIComponent(getEffectiveVideoPositionSec(osdState.video).toFixed(2));
                    qs += '&buffering=' + (wpSync.isBuffering ? 'true' : 'false');
                }

                var t0 = Date.now();
                apiFetch('/StreamFlix/WatchParty/State' + qs, ctrl ? { signal: ctrl.signal } : {})
                    .then(function (res) {
                        var rtt = Date.now() - t0;
                        if (!wpSync.loopRunning || watchPartyState.joinedGroupId !== roomId) {
                            return;
                        }
                        var incomingRoom = res && (res.room || res.Room);
                        if (!res || res.active === false || res.Active === false || !incomingRoom) {
                            detachEndedWatchPartyCleanly(true);
                            return;
                        }
                        applyIncomingRoomSnapshot(incomingRoom, rtt);
                        step(document.hidden ? 1500 : 650);
                    })
                    .catch(function (err) {
                        if (!wpSync.loopRunning) {
                            return;
                        }
                        if (err && err.name === 'AbortError') {
                            return;
                        }
                        if (err && (err.status === 401 || err.status === 403 || err.status === 404)) {
                            detachEndedWatchPartyCleanly(err.status !== 401);
                            return;
                        }
                        step(2500);
                    });
            }, waitBefore);
        }

        step(0);
    }

    function sendWatchPartyCommand(action, extraPayload) {
        var room = watchPartyState.activeGroup;
        if (!room || !room.roomId || !isWatchTogetherEnabled()) {
            return Promise.resolve(null);
        }
        extraPayload = extraPayload || {};

        var nowMs = Date.now();
        if ((action === 'play' || action === 'pause' || action === 'seek')
            && wpSync.lastCommandKind === action
            && (nowMs - wpSync.lastCommandSentAtMs < 450)) {
            return Promise.resolve(room);
        }
        wpSync.lastCommandKind = action;
        wpSync.lastCommandSentAtMs = nowMs;

        var prof = state.activeProfile || {};
        var body = {
            roomId: room.roomId,
            participantId: getMyWatchPartyParticipantId(),
            profileId: prof.id || '',
            displayName: prof.name || '',
            avatarEmoji: prof.icon || '🎬',
            avatarColorHex: prof.color || '#E50914',
            action: action,
            actionId: nextWatchPartyActionId()
        };
        if (extraPayload.positionSeconds !== undefined && extraPayload.positionSeconds !== null) {
            body.positionSeconds = Math.max(0, Number(extraPayload.positionSeconds) || 0);
        }
        if (typeof extraPayload.isPlaying === 'boolean') {
            body.isPlaying = extraPayload.isPlaying;
        }
        if (typeof extraPayload.hostControlOnly === 'boolean') {
            body.hostControlOnly = extraPayload.hostControlOnly;
        }
        if (typeof extraPayload.isBuffering === 'boolean') {
            body.isBuffering = extraPayload.isBuffering;
        }
        var it = extraPayload.item;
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
        }

        var t0 = Date.now();
        return apiFetch('/StreamFlix/WatchParty/Command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function (res) {
            var cmdRoom = res && (res.room || res.Room);
            if (cmdRoom) {
                return applyIncomingRoomSnapshot(cmdRoom, Date.now() - t0);
            }
            return null;
        }).catch(function (err) {
            var errRoom = err && err.data && (err.data.room || err.data.Room);
            if (err && err.status === 404) {
                detachEndedWatchPartyCleanly(true);
                return null;
            }
            if (err && err.status === 403 && errRoom) {
                applyIncomingRoomSnapshot(errRoom, 0, { forceReconcile: true });
                showWatchPartyOsdBanner(err.message || 'Controls are locked to the host.');
            }
            return null;
        });
    }

    /* Passive calibration from Jellyfin's own /Sessions/Playing & /Sessions/Playing/Progress reports */
    function onWatchPartyNativeProgressReport(payload, urlLower) {
        if (!payload || typeof payload !== 'object') {
            return;
        }
        if (urlLower && urlLower.indexOf('/sessions/playing/stopped') !== -1) {
            wpSync.streamOffsetSec = null;
            wpSync.calibratedSrc = '';
            wpSync.isTranscodingStream = false;
            return;
        }
        wpSync.lastNativeProgressAtMs = Date.now();
        if (typeof payload.PlayMethod === 'string' && payload.PlayMethod) {
            wpSync.isTranscodingStream = payload.PlayMethod.toLowerCase() === 'transcode';
        }
        var v = osdState && osdState.video;
        if (!v || !isVideoPlayerActive() || v.seeking || payload.PositionTicks == null) {
            return;
        }
        if (Date.now() - wpSync.lastProgrammaticSeekAtMs < 2200) {
            return;
        }
        if (payload.ItemId && osdState.info && osdState.info.Id && normalizeGuid(payload.ItemId) !== normalizeGuid(osdState.info.Id)) {
            return;
        }
        var repSec = Math.max(0, Number(payload.PositionTicks) / 10000000);
        var rawCur = Math.max(0, Number(v.currentTime) || 0);
        if (isFinite(repSec)) {
            wpSync.streamOffsetSec = Math.abs(repSec - rawCur) < 3.0 ? 0 : Math.max(0, repSec - rawCur);
            wpSync.calibratedSrc = String(v.currentSrc || v.src || '');
        }
    }

    function onWatchPartyUserPlayerGesture() {
        wpSync.lastUserGestureAtMs = Date.now();
    }

    /* Hooks invoked by 08-cinema-hub-and-hero.js and 07-video-player-and-mobile-dock.js */
    function onWatchPartyBeforePlayResolved(playableItem, forcedStartPositionTicks, playOpts) {
        var room = watchPartyState.activeGroup;
        if (!room || !isWatchTogetherEnabled() || !playableItem || !playableItem.Id) {
            return forcedStartPositionTicks;
        }

        var playNorm = normalizeGuid(playableItem.Id);
        markWatchPartyRoomItemAutoLaunched(room.roomId, playNorm);

        if (playOpts && playOpts.fromWatchPartyFollow) {
            return forcedStartPositionTicks;
        }

        var roomNorm = room.itemId ? normalizeGuid(room.itemId) : '';
        var hasExplicitStart = typeof forcedStartPositionTicks === 'number' && isFinite(forcedStartPositionTicks) && forcedStartPositionTicks >= 0;

        if (roomNorm && playNorm === roomNorm && !hasExplicitStart) {
            wpSync.followingItemId = roomNorm;
            return Math.max(0, Math.round(getAuthoritativeRoomPositionSec(room) * 10000000));
        }

        if (canControlWatchPartyRoom(room)) {
            var chosenTicks = hasExplicitStart ? Math.floor(forcedStartPositionTicks) : 0;
            wpSync.followingItemId = playNorm;
            sendWatchPartyCommand('set_media', {
                item: playableItem,
                positionSeconds: chosenTicks / 10000000,
                isPlaying: true
            });
            return chosenTicks;
        }

        return forcedStartPositionTicks;
    }

    function onWatchPartyOsdInfoLoaded(item) {
        var room = watchPartyState.activeGroup;
        if (!room || !isWatchTogetherEnabled() || !item || !item.Id) {
            return;
        }
        var itemNorm = normalizeGuid(item.Id);
        var roomNorm = room.itemId ? normalizeGuid(room.itemId) : '';

        if (roomNorm && itemNorm === roomNorm) {
            wpSync.followingItemId = '';
            markWatchPartyRoomItemAutoLaunched(room.roomId, itemNorm);
            // Gentle check only — never force a transcode restart right as OSD metadata loads!
            reconcilePlayerWithRoom(false);
            return;
        }

        if (!roomNorm && canControlWatchPartyRoom(room)) {
            markWatchPartyRoomItemAutoLaunched(room.roomId, itemNorm);
            var v = osdState && osdState.video;
            sendWatchPartyCommand('set_media', {
                item: item,
                positionSeconds: v ? getEffectiveVideoPositionSec(v) : 0,
                isPlaying: v ? !v.paused : true
            });
            return;
        }

        if (roomNorm && itemNorm !== roomNorm) {
            if (wpSync.followingItemId === roomNorm) {
                return;
            }
            if (canControlWatchPartyRoom(room) && (Date.now() - wpSync.joinedAtMs > 4500)) {
                markWatchPartyRoomItemAutoLaunched(room.roomId, itemNorm);
                var vNow = osdState && osdState.video;
                sendWatchPartyCommand('set_media', {
                    item: item,
                    positionSeconds: vNow ? getEffectiveVideoPositionSec(vNow) : 0,
                    isPlaying: true
                });
            } else {
                reconcilePlayerWithRoom(false);
            }
        }
    }

    function onWatchPartySliderScrub(slider) {
        var room = watchPartyState.activeGroup;
        if (!room || !isWatchTogetherEnabled() || isLocalWatchPartySuppressed()) {
            return;
        }
        wpSync.lastUserGestureAtMs = Date.now();
        var v = osdState && osdState.video;
        var totalSec = getKnownTotalDurationSec(v);
        var pct = slider ? parseFloat(slider.value) : NaN;
        if (!isFinite(pct) || totalSec <= 0) {
            return;
        }
        var targetSec = Math.max(0, (pct / 100) * totalSec);
        if (!canControlWatchPartyRoom(room)) {
            reconcilePlayerWithRoom(true);
            showWatchPartyOsdBanner('Controls are locked to ' + (room.hostName || 'the host') + '.');
            return;
        }
        if (wpSync.seekDebounceTimer) {
            clearTimeout(wpSync.seekDebounceTimer);
        }
        wpSync.seekDebounceTimer = setTimeout(function () {
            wpSync.seekDebounceTimer = null;
            suppressLocalWatchPartyEvents(4500);
            sendWatchPartyCommand('seek', {
                positionSeconds: targetSec,
                isPlaying: v ? !v.paused : room.isPlaying
            });
        }, 320);
    }

    function onWatchPartyVideoEvent(evName, v) {
        var room = watchPartyState.activeGroup;
        if (!room || !isWatchTogetherEnabled() || !v) {
            return;
        }

        if (evName === 'waiting') {
            wpSync.isBuffering = true;
            return;
        }
        if (evName === 'playing') {
            wpSync.isBuffering = false;
            removeWatchPartyAutoplayUnlockPill();
            return;
        }
        if (evName === 'attached' || evName === 'loadstart') {
            wpSync.videoAttachedAtMs = Date.now();
            wpSync.isBuffering = false;
            wpSync.streamOffsetSec = null;
            wpSync.calibratedSrc = '';
            suppressLocalWatchPartyEvents(4500);
            resetVideoPlaybackRate(v);
            return;
        }
        if (evName === 'loadedmetadata') {
            resetVideoPlaybackRate(v);
            return;
        }
        if (evName === 'canplay') {
            wpSync.isBuffering = false;
            if (wpSync.startupAlignTimer) {
                clearTimeout(wpSync.startupAlignTimer);
            }
            wpSync.startupAlignTimer = setTimeout(function () {
                wpSync.startupAlignTimer = null;
                if (!watchPartyState.activeGroup || !isVideoPlayerActive() || wpSync.isBuffering) {
                    return;
                }
                if (!watchPartyState.activeGroup.isPlaying) {
                    reconcilePlayerWithRoom(false);
                }
            }, 1800);
            return;
        }

        if (document.hidden || isLocalWatchPartySuppressed()) {
            return;
        }

        if (evName === 'play') {
            removeWatchPartyAutoplayUnlockPill();
            if (wpSync.pauseVerifyTimer) {
                clearTimeout(wpSync.pauseVerifyTimer);
                wpSync.pauseVerifyTimer = null;
            }
            if (!canControlWatchPartyRoom(room) && !room.isPlaying) {
                reconcilePlayerWithRoom(false);
                showWatchPartyOsdBanner('Controls are locked to ' + (room.hostName || 'the host') + '.');
                return;
            }
            // Only broadcast 'play' when the room was actually paused!
            // Never broadcast 'play' when room.isPlaying is already true (otherwise buffering recovery yanks the room backward).
            if (!room.isPlaying) {
                sendWatchPartyCommand('play', {
                    positionSeconds: getEffectiveVideoPositionSec(v),
                    isPlaying: true
                });
            }
            return;
        }

        if (evName === 'pause') {
            if (v.ended || v.seeking || wpSync.isBuffering || wpSync.autoplayBlocked) {
                return;
            }
            var nowPauseMs = Date.now();
            if (nowPauseMs - wpSync.videoAttachedAtMs < 4000 || nowPauseMs - wpSync.lastProgrammaticSeekAtMs < 5500) {
                return;
            }
            if (wpSync.pauseVerifyTimer) {
                clearTimeout(wpSync.pauseVerifyTimer);
            }
            wpSync.pauseVerifyTimer = setTimeout(function () {
                wpSync.pauseVerifyTimer = null;
                if (document.hidden || !watchPartyState.activeGroup || !isVideoPlayerActive() || osdState.video !== v) {
                    return;
                }
                if (!v.paused || v.ended || v.seeking || wpSync.isBuffering || v.readyState < 2 || wpSync.autoplayBlocked || isLocalWatchPartySuppressed()) {
                    return;
                }
                if (!canControlWatchPartyRoom(watchPartyState.activeGroup)) {
                    if (watchPartyState.activeGroup.isPlaying) {
                        reconcilePlayerWithRoom(false);
                        showWatchPartyOsdBanner('Controls are locked to ' + (watchPartyState.activeGroup.hostName || 'the host') + '.');
                    }
                    return;
                }
                if (watchPartyState.activeGroup.isPlaying) {
                    sendWatchPartyCommand('pause', {
                        positionSeconds: getEffectiveVideoPositionSec(v),
                        isPlaying: false
                    });
                }
            }, 450);
            return;
        }

        if (evName === 'seeked') {
            if (wpSync.pauseVerifyTimer) {
                clearTimeout(wpSync.pauseVerifyTimer);
                wpSync.pauseVerifyTimer = null;
            }
            var nowSeekMs = Date.now();
            var seekPos = getEffectiveVideoPositionSec(v);

            // Ignore delayed HLS/mobile keyframe-snap 'seeked' events following startup or programmatic seeks
            if (nowSeekMs - wpSync.videoAttachedAtMs < 6000) {
                return;
            }
            if (nowSeekMs - wpSync.lastProgrammaticSeekAtMs < 12000
                && wpSync.lastProgrammaticSeekTargetSec >= 0
                && Math.abs(seekPos - wpSync.lastProgrammaticSeekTargetSec) < 7.0) {
                return;
            }
            // Require a recent human interaction in the player so automatic decoder/HLS buffer seeks never ping-pong
            if (nowSeekMs - wpSync.lastUserGestureAtMs > 4500) {
                return;
            }
            if (Math.abs(seekPos - getAuthoritativeRoomPositionSec(room)) < 3.0) {
                return;
            }
            if (!canControlWatchPartyRoom(room)) {
                reconcilePlayerWithRoom(true);
                showWatchPartyOsdBanner('Controls are locked to ' + (room.hostName || 'the host') + '.');
                return;
            }
            if (wpSync.seekDebounceTimer) {
                clearTimeout(wpSync.seekDebounceTimer);
            }
            wpSync.seekDebounceTimer = setTimeout(function () {
                wpSync.seekDebounceTimer = null;
                sendWatchPartyCommand('seek', {
                    positionSeconds: getEffectiveVideoPositionSec(v),
                    isPlaying: !v.paused
                });
            }, 320);
        }
    }

    function onWatchPartyOsdTeardown() {
        wpSync.isBuffering = false;
        wpSync.streamOffsetSec = null;
        wpSync.calibratedSrc = '';
        wpSync.isTranscodingStream = false;
        if (wpSync.pauseVerifyTimer) {
            clearTimeout(wpSync.pauseVerifyTimer);
            wpSync.pauseVerifyTimer = null;
        }
        if (wpSync.startupAlignTimer) {
            clearTimeout(wpSync.startupAlignTimer);
            wpSync.startupAlignTimer = null;
        }
        removeWatchPartyAutoplayUnlockPill();
        var banner = document.getElementById('bfx-wp-osd-banner');
        if (banner && banner.parentNode) {
            banner.parentNode.removeChild(banner);
        }
    }

/* StreamFlix Client (12d) — Watch Together Room Actions, Invite Links & Modal UI */
    /* ======================================================================
       PART B2. WATCH PARTY ROOM MANAGEMENT, INVITES & MODAL INTERFACE
       ====================================================================== */
    function formatWatchPartyClock(sec) {
        var total = Math.max(0, Math.round(Number(sec) || 0));
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        var pad = function (n) { return n < 10 ? ('0' + n) : String(n); };
        return h > 0 ? (h + ':' + pad(m) + ':' + pad(s)) : (m + ':' + pad(s));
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
        var base = window.location.origin + (window.location.pathname || '/web/');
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
        if (!state.activeProfile || !state.activeProfile.accessToken || isGateOpen()) {
            return;
        }
        var raw = null;
        try {
            raw = sessionStorage.getItem(PENDING_WATCHPARTY_KEY);
        } catch (e) {}
        if (!raw) {
            if (watchPartyState.joinedGroupId && !watchPartyState.activeGroup && isWatchTogetherEnabled()) {
                watchPartyState.processingPending = true;
                joinWatchPartyRoom(watchPartyState.joinedGroupId).then(function () {
                    watchPartyState.processingPending = false;
                }).catch(function () {
                    watchPartyState.processingPending = false;
                    setJoinedWatchPartyGroupId('');
                    syncWatchPartyIndicators();
                });
            }
            return;
        }

        var pending = null;
        try {
            pending = JSON.parse(raw);
            sessionStorage.removeItem(PENDING_WATCHPARTY_KEY);
        } catch (e) {
            return;
        }
        var code = pending && extractWatchPartyCodeFromInput(pending.roomId || pending.groupId);
        if (!code) {
            return;
        }
        if (pending.capturedAt && (Date.now() - Number(pending.capturedAt)) > 6 * 3600 * 1000) {
            return;
        }
        if (isKidsProfileActive()) {
            showToast('Switch to a non-Kids profile to join Watch Together.', 'info');
            return;
        }
        if (!isWatchTogetherEnabled()) {
            return;
        }

        watchPartyState.processingPending = true;
        joinWatchPartyRoom(code).then(function (room) {
            watchPartyState.processingPending = false;
            var roomLabel = (room && room.name) ? ('“' + room.name + '”') : ('Room ' + code);
            showToast('Joined ' + roomLabel + '!', 'success');
            // If room has no active media yet, open the Watch Together lobby modal so the viewer sees connected members
            if (room && !room.itemId && !isVideoPlayerActive()) {
                openWatchTogetherModal({});
            }
        }).catch(function (err) {
            watchPartyState.processingPending = false;
            showToast((err && err.message) || 'That Watch Party room is no longer active.', 'info');
        });
    }

/* StreamFlix Client (12e) — Watch Together Interactive Modal */
    function openWatchPartyQrZoomModal(opts) {
        opts = opts || {};
        if (!opts.qrSvg) {
            return null;
        }
        var isGuestCombo = opts.mode === 'guest';
        var kickerText = isGuestCombo ? '6-HOUR GUEST PASS + WATCH PARTY' : 'HOUSEHOLD WATCH PARTY';
        var roomTitle = String(opts.roomName || 'Watch Party');
        var roomCode = String(opts.roomCode || '').trim().toUpperCase();
        var subHtml = isGuestCombo
            ? ('Scan with a phone camera to sign in as <strong>' + escapeHtml(opts.profileName || 'Guest') + '</strong> and jump straight into sync.')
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
        var guestInvitePass = null;
        var householdQrByRoomId = {};
        var selectedGuestProfileId = '';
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
            var clientOrigin = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : '';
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

        function getEligibleGuestProfiles() {
            var activePid = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
            return getProfiles().filter(function (p) {
                return p && !p.isAdmin && !p.isOwner && !p.isKids && (!activePid || String(p.id) !== activePid);
            });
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
                    var bg = String(cp.color || '#E50914');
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
                    guestInvitePass = null;
                }
                ensureHouseholdQrLoaded(activeRoom.roomId);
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
                    var bg = String(p.avatarColorHex || '#10b981');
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

                var switchTargetHtml = (hasDifferentTarget && canControl)
                    ? ('<div class="bfx-wp-switch-box">'
                        + targetBannerHtml
                        + startPosHtml
                        + '<button type="button" class="bfx-wp-cta-primary" id="bfx-wp-play-selected-btn">'
                        + iconLabel('play', activeRoom.itemId ? 'Switch Party to This Title' : 'Start Playing Together')
                        + '</button>'
                        + '</div>')
                    : '';

                var guestComboHtml = '';
                if (canCreateGuestCombo) {
                    var guestProfiles = getEligibleGuestProfiles();
                    if (guestInvitePass && guestInvitePass.comboUrl) {
                        var hasGuestQr = Boolean(guestInvitePass.qrSvg);
                        guestComboHtml = ''
                            + '<div class="bfx-wp-guest-card is-ready">'
                            + '  <div class="bfx-wp-qr-layout">'
                            + (hasGuestQr
                                ? ('    <button type="button" class="bfx-wp-qr-thumb is-guest" id="bfx-wp-guest-qr-btn" title="Enlarge Guest Pass QR code for TV or couch scanning" aria-label="Enlarge Guest Pass Watch Party QR code">'
                                    + '      <span class="bfx-wp-qr-thumb-svg" id="bfx-wp-guest-qr-svg"></span>'
                                    + '      <span class="bfx-wp-qr-thumb-cap">' + icon('maximize') + '<span>Enlarge</span></span>'
                                    + '    </button>')
                                : '')
                            + '    <div class="bfx-wp-guest-info bfx-wp-qr-body">'
                            + '      <span class="bfx-wp-kicker">' + icon('ticket') + '<span>6-Hour Guest Pass + Watch Party Link</span></span>'
                            + '      <input type="text" class="streamflix-input bfx-wp-link-input bfx-wp-qr-link-field" id="bfx-wp-guest-url-input" readonly value="' + escapeHtml(guestInvitePass.comboUrl) + '" />'
                            + '      <div class="bfx-wp-qr-actions">'
                            + '        <button type="button" class="streamflix-btn-primary bfx-wp-inline-btn" id="bfx-wp-copy-guest-btn">' + iconLabel('copy', 'Copy') + '</button>'
                            + (hasGuestQr ? '        <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-zoom-guest-qr-btn">' + iconLabel('maximize', 'Enlarge QR') + '</button>' : '')
                            + (canPhoneShare ? '        <button type="button" class="streamflix-ghost-btn bfx-wp-inline-btn" id="bfx-wp-share-guest-btn">' + iconLabel('share', 'Share') + '</button>' : '')
                            + '      </div>'
                            + '      <div class="streamflix-field-hint" style="margin-top:6px;">Friends without an account scan or open this link to sign in as <strong>' + escapeHtml(guestInvitePass.profileName || 'Guest') + '</strong> and join in sync.</div>'
                            + '    </div>'
                            + '  </div>'
                            + '</div>';
                    } else if (guestProfiles.length > 0) {
                        var profOpts = guestProfiles.map(function (gp) {
                            return '<option value="' + escapeHtml(gp.id) + '"' + (gp.id === selectedGuestProfileId ? ' selected' : '') + '>' + escapeHtml((gp.icon ? gp.icon + ' ' : '') + gp.name) + '</option>';
                        }).join('');
                        guestComboHtml = ''
                            + '<div class="bfx-wp-guest-card">'
                            + '  <div class="bfx-wp-guest-row">'
                            + '    <div class="bfx-wp-guest-copy">'
                            + '      <div class="bfx-wp-guest-title">' + icon('ticket') + '<span>Inviting a friend without an account?</span></div>'
                            + '      <div class="streamflix-field-hint">Generate a 6-hour Guest Pass that drops them right into this party.</div>'
                            + '    </div>'
                            + '    <div class="bfx-wp-guest-controls">'
                            + (guestProfiles.length > 1 ? '<select id="bfx-wp-guest-prof-sel" class="streamflix-select bfx-wp-guest-select" aria-label="Guest profile">' + profOpts + '</select>' : '')
                            + '      <button type="button" class="streamflix-ghost-btn bfx-wp-action-pill" id="bfx-wp-make-guest-btn">' + iconLabel('plus', 'Guest Link') + '</button>'
                            + '    </div>'
                            + '  </div>'
                            + '</div>';
                    }
                }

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
                    + nowPlayingCardHtml
                    + switchTargetHtml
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
                    + guestComboHtml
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
                    leaveWatchPartyRoom(false).then(function () {
                        guestInvitePass = null;
                        showToast('Left Watch Party.', 'info');
                        return refreshWatchPartyRoomsList(true);
                    }).then(renderModalBody);
                });
            }

            var deletePartyBtn = rootEl.querySelector('#bfx-wp-delete-party-btn');
            if (deletePartyBtn && activeRoom) {
                deletePartyBtn.addEventListener('click', function () {
                    deletePartyBtn.disabled = true;
                    deletePartyBtn.classList.add('streamflix-btn-loading');
                    deleteWatchPartyRoom(activeRoom.roomId).then(function () {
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
                    var guestProfiles = getEligibleGuestProfiles();
                    var selEl = rootEl.querySelector('#bfx-wp-guest-prof-sel');
                    var chosenProfId = selEl ? selEl.value : (guestProfiles[0] && guestProfiles[0].id);
                    if (!chosenProfId) {
                        showToast('Create a non-admin profile first to issue a Guest Pass.', 'info');
                        return;
                    }
                    makeGuestBtn.disabled = true;
                    makeGuestBtn.classList.add('streamflix-btn-loading');
                    var labelMedia = formatWatchPartyMediaLabel(activeRoom) || targetTitle;
                    apiFetch('/StreamFlix/GuestPasses/Create', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            label: 'Watch Party' + (labelMedia ? (' · ' + labelMedia.slice(0, 26)) : ''),
                            profileId: chosenProfId,
                            durationHours: 6,
                            maxRedemptions: 4,
                            watchPartyRoomId: activeRoom.roomId
                        })
                    }).then(function (created) {
                        if (modalClosed) {
                            return;
                        }
                        var rawGuestUrl = (created && created.shareUrl) || '';
                        if (rawGuestUrl && rawGuestUrl.charAt(0) === '/') {
                            rawGuestUrl = window.location.origin + rawGuestUrl;
                        }
                        var pName = (created && created.pass && created.pass.profileName) || (created && created.profileName) || 'Guest';
                        var resolvedComboUrl = (created && created.comboUrl)
                            || appendWatchPartyQueryToGuestUrl(rawGuestUrl, activeRoom.roomId);
                        guestInvitePass = {
                            roomId: activeRoom.roomId,
                            profileName: pName,
                            comboUrl: resolvedComboUrl,
                            qrSvg: (created && created.comboQrSvg) || ''
                        };
                        renderModalBody();
                        if (guestInvitePass.comboUrl) {
                            copyTextToClipboard(guestInvitePass.comboUrl, '6-hour Guest Watch Party link copied!');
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
                            text: shareMedia ? ('Watch "' + shareMedia + '" together with me (6-hour Guest Pass included):') : ('Join my ' + getBrandName() + ' Watch Party (Guest Pass included):'),
                            url: guestUrlInput.value
                        }).catch(function () {});
                    } catch (e) {}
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
