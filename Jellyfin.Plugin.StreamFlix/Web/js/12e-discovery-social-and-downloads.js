/* StreamFlix Client (12e) — Discovery, Social, Watch Party Chat/Queue, Calendar, Notifications, Filmography & Downloads Queue */

    var WP_REACTION_MAP = {
        heart: '❤️',
        laugh: '😂',
        fire: '🔥',
        clap: '👏',
        wow: '😮',
        popcorn: '🍿',
        cry: '😢',
        thumbsup: '👍'
    };
    var WP_REACTION_KEYS = ['heart', 'laugh', 'fire', 'clap', 'wow', 'popcorn'];
    var WP_CHAT_EMPTY_TEXT = 'No messages yet. Say hi or drop a reaction!';

    var wpSocialUi = {
        drawerOpen: false,
        seenReactionIds: Object.create(null),
        chatRoomId: '',
        lastSeenMsgId: '',
        chatDraft: '',
        activeModalTab: 'room'
    };

    function resetDiscoverySocialState() {
        wpSocialUi.seenReactionIds = Object.create(null);
        wpSocialUi.chatRoomId = '';
        wpSocialUi.lastSeenMsgId = '';
        wpSocialUi.chatDraft = '';
        wpSocialUi.activeModalTab = 'room';
        closeInPlayerWatchPartyChat();
        state.recommendations = { loading: false, loadedFor: '', items: [], unreadCount: 0, seq: ((state.recommendations && state.recommendations.seq) || 0) + 1 };
        state.liveTvSeriesTimers = { loading: false, loadedFor: '', items: [], seq: ((state.liveTvSeriesTimers && state.liveTvSeriesTimers.seq) || 0) + 1 };
    }

    function removeElementsById(ids) {
        ids.forEach(function (id) {
            var el = document.getElementById(id);
            if (el && el.parentNode) { el.parentNode.removeChild(el); }
        });
    }

    function getServerProfileStorageKey(prefix) {
        var sid = normalizeGuid(resolveKnownServerId() || '');
        return prefix + (sid ? sid + '_' : '') + String((state.activeProfile && state.activeProfile.id) || 'default');
    }

    /* ======================================================================
       1. WATCH TOGETHER CHAT, LIVE REACTIONS & SHARED UP NEXT QUEUE
       ====================================================================== */
    function postWatchPartySocialCommand(action, extra, errorText) {
        var room = watchPartyState && watchPartyState.activeGroup;
        if (!room || !room.roomId) {
            return Promise.resolve(false);
        }
        var prof = state.activeProfile || {};
        var body = {
            roomId: room.roomId,
            participantId: getMyWatchPartyParticipantId(),
            profileId: prof.id || '',
            displayName: prof.name || '',
            avatarEmoji: prof.icon || '🎬',
            avatarColorHex: sanitizeHexColor(prof.color, '#E50914'),
            action: action,
            actionId: nextWatchPartyActionId()
        };
        Object.keys(extra || {}).forEach(function (k) { body[k] = extra[k]; });
        return apiFetch('/StreamFlix/WatchParty/Command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function (res) {
            if (res && res.room) {
                applyIncomingRoomSnapshot(normalizeWatchPartyRoomSnapshot(res.room), 0, { forceReconcile: action === 'queue_play_next' });
            }
            return true;
        }).catch(function (err) {
            if (errorText) { showToast((err && err.message) || errorText, 'error', 2600); }
            return false;
        });
    }

    function sendWatchPartyChatMessage(text) {
        var clean = String(text || '').trim().slice(0, 280);
        return clean ? postWatchPartySocialCommand('chat', { message: clean }, 'Could not send message.') : Promise.resolve(false);
    }

    function sendWatchPartyReaction(reactionKey) {
        return WP_REACTION_MAP[reactionKey] ? postWatchPartySocialCommand('react', { reaction: reactionKey }, '') : Promise.resolve(false);
    }

    function sendWatchPartyQueueCommand(action, payload) {
        var extra = {};
        var it = payload && payload.item;
        if (it && it.Id) {
            extra.itemId = it.Id;
            extra.itemName = it.Name || '';
            extra.seriesName = it.SeriesName || '';
            extra.itemType = it.Type || '';
            if (it.ParentIndexNumber != null) { extra.seasonNumber = Number(it.ParentIndexNumber); }
            if (it.IndexNumber != null) { extra.episodeNumber = Number(it.IndexNumber); }
            if (it.RunTimeTicks > 0) { extra.runTimeTicks = Number(it.RunTimeTicks); }
        }
        if (payload && payload.queueEntryId) {
            extra.queueEntryId = payload.queueEntryId;
        }
        return postWatchPartySocialCommand(action, extra, 'Could not update Watch Party queue.');
    }

    function triggerWatchPartyReactionBurst(rxn) {
        if (!rxn || !rxn.id || wpSocialUi.seenReactionIds[rxn.id]) {
            return;
        }
        wpSocialUi.seenReactionIds[rxn.id] = true;
        var seenKeys = Object.keys(wpSocialUi.seenReactionIds);
        if (seenKeys.length > 80) {
            for (var i = 0; i < 40; i++) {
                delete wpSocialUi.seenReactionIds[seenKeys[i]];
            }
        }
        var glyph = WP_REACTION_MAP[rxn.reaction];
        if (!glyph || !document.body) {
            return;
        }
        var stage = document.getElementById('bfx-wp-rxn-stage');
        if (!stage) {
            stage = document.createElement('div');
            stage.id = 'bfx-wp-rxn-stage';
            stage.className = 'bfx-wp-rxn-stage';
            stage.setAttribute('aria-hidden', 'true');
            document.body.appendChild(stage);
        }
        var bubble = document.createElement('div');
        bubble.className = 'bfx-wp-rxn-float';
        bubble.style.right = (8 + Math.floor(Math.random() * 68)) + 'px';
        bubble.innerHTML = '<span class="bfx-wp-rxn-glyph">' + escapeHtml(glyph) + '</span>'
            + '<span class="bfx-wp-rxn-who">' + escapeHtml(rxn.displayName || '') + '</span>';
        stage.appendChild(bubble);
        setTimeout(function () {
            if (bubble.parentNode) { bubble.parentNode.removeChild(bubble); }
            if (stage.childNodes.length === 0 && stage.parentNode) {
                stage.parentNode.removeChild(stage);
            }
        }, 2800);
    }

    function processIncomingWatchPartySocial(room) {
        if (!room || !room.roomId) {
            closeInPlayerWatchPartyChat();
            return;
        }
        var rxns = Array.isArray(room.reactions) ? room.reactions : [];
        var nowMs = Date.now();
        rxns.forEach(function (r) {
            if (r && r.id && (!r.sentAtUtcMs || (nowMs - r.sentAtUtcMs) < 10000)) {
                triggerWatchPartyReactionBurst(r);
            }
        });
        syncInPlayerWatchPartyChat(room);
    }

    function closeInPlayerWatchPartyChat() {
        wpSocialUi.drawerOpen = false;
        removeElementsById(['bfx-wp-player-chat', 'bfx-wp-chat-fab', 'bfx-wp-rxn-stage']);
    }

    function collapseInPlayerWatchPartyChat(focusFab) {
        if (!wpSocialUi.drawerOpen) {
            return false;
        }
        wpSocialUi.drawerOpen = false;
        syncInPlayerWatchPartyChat(watchPartyState.activeGroup);
        var fab = focusFab ? document.getElementById('bfx-wp-chat-fab') : null;
        if (fab) {
            try { fab.focus({ preventScroll: true }); } catch (e) {}
        }
        return true;
    }

    function isWatchPartyChatTarget(node) {
        var panel = document.getElementById('bfx-wp-player-chat');
        var fab = document.getElementById('bfx-wp-chat-fab');
        return Boolean(node && node.nodeType && ((panel && panel.contains(node)) || (fab && fab.contains(node))));
    }

    // Keys pressed inside the in-player chat never reach Jellyfin player hotkeys; Back/Escape collapses the drawer.
    function trapWatchPartyChatKeys(el) {
        ['keydown', 'keyup', 'keypress'].forEach(function (type) {
            el.addEventListener(type, function (ev) {
                if (type === 'keydown') {
                    if (isRemoteBackEvent(ev)) {
                        if (!collapseInPlayerWatchPartyChat(true)) {
                            return;
                        }
                        ev.preventDefault();
                    } else {
                        handleDpadArrowKey(ev);
                    }
                }
                ev.stopPropagation();
            });
        });
    }

    // Unread = messages from others after the last one seen in this room (stays accurate past the server ring-buffer cap).
    function countUnreadWatchPartyChat(room, msgs) {
        if (wpSocialUi.chatRoomId !== room.roomId) {
            wpSocialUi.chatRoomId = room.roomId;
            wpSocialUi.lastSeenMsgId = '';
        }
        if (wpSocialUi.drawerOpen) {
            var last = msgs[msgs.length - 1];
            wpSocialUi.lastSeenMsgId = (last && last.id) || wpSocialUi.lastSeenMsgId;
            return 0;
        }
        var me = getMyWatchPartyParticipantId();
        var count = 0;
        for (var i = msgs.length - 1; i >= 0; i--) {
            var m = msgs[i];
            if (m && m.id && m.id === wpSocialUi.lastSeenMsgId) { break; }
            if (m && m.participantId !== me) { count++; }
        }
        return count;
    }

    function buildWatchPartyChatListHtml(msgs) {
        return msgs.length
            ? msgs.map(buildWatchPartyChatBubbleHtml).join('')
            : '<div class="bfx-wp-chat-empty">' + WP_CHAT_EMPTY_TEXT + '</div>';
    }

    function fillWatchPartyChatList(listEl, room) {
        if (!listEl) { return false; }
        listEl.innerHTML = buildWatchPartyChatListHtml((room && Array.isArray(room.chatMessages)) ? room.chatMessages : []);
        listEl.scrollTop = listEl.scrollHeight;
        return true;
    }

    // Live-updates only the Watch Party modal chat list so typing in its input is never interrupted by a full re-render.
    function refreshWatchPartyModalChatList(rootEl, room) {
        return fillWatchPartyChatList(rootEl && rootEl.querySelector('#bfx-wp-mchat-list'), room);
    }

    function syncInPlayerWatchPartyChat(room) {
        var inVideo = typeof isVideoPlayerActive === 'function' && isVideoPlayerActive();
        if (!inVideo || !room || !room.roomId || !isWatchTogetherEnabled()) {
            wpSocialUi.drawerOpen = false;
            removeElementsById(['bfx-wp-player-chat', 'bfx-wp-chat-fab']);
            return;
        }
        var msgs = Array.isArray(room.chatMessages) ? room.chatMessages : [];
        var unread = countUnreadWatchPartyChat(room, msgs);

        var fab = document.getElementById('bfx-wp-chat-fab');
        if (!fab) {
            fab = document.createElement('button');
            fab.type = 'button';
            fab.id = 'bfx-wp-chat-fab';
            fab.className = 'bfx-wp-chat-fab';
            fab.setAttribute('aria-label', 'Watch Party Chat & Reactions');
            fab.addEventListener('click', function (ev) {
                ev.stopPropagation();
                wpSocialUi.drawerOpen = !wpSocialUi.drawerOpen;
                syncInPlayerWatchPartyChat(watchPartyState.activeGroup);
            });
            trapWatchPartyChatKeys(fab);
            document.body.appendChild(fab);
        }
        fab.classList.toggle('is-open', wpSocialUi.drawerOpen);
        fab.innerHTML = icon('messageSquare') + (unread > 0 ? ('<span class="bfx-wp-chat-badge">' + Math.min(99, unread) + '</span>') : '');

        var panel = document.getElementById('bfx-wp-player-chat');
        if (!wpSocialUi.drawerOpen) {
            removeElementsById(['bfx-wp-player-chat']);
            return;
        }
        if (!panel) {
            panel = document.createElement('aside');
            panel.id = 'bfx-wp-player-chat';
            panel.className = 'bfx-wp-player-chat';
            panel.setAttribute('aria-label', 'Watch Party Chat');
            panel.innerHTML = ''
                + '<div class="bfx-wp-pchat-head">'
                + '  <span class="bfx-wp-pchat-title">' + icon('messageSquare') + '<span>Party Chat</span></span>'
                + '  <button type="button" class="bfx-wp-pchat-x" id="bfx-wp-pchat-close" aria-label="Collapse chat">' + icon('close') + '</button>'
                + '</div>'
                + buildWatchPartyReactionBarHtml('data-wp-rxn')
                + '<div class="bfx-wp-pchat-list" id="bfx-wp-pchat-list"></div>'
                + '<form class="bfx-wp-pchat-form" id="bfx-wp-pchat-form">'
                + '  <input type="text" id="bfx-wp-pchat-input" class="streamflix-input bfx-wp-pchat-input" maxlength="280" placeholder="Say something…" autocomplete="off" />'
                + '  <button type="submit" class="streamflix-primary-btn bfx-btn-xs">Send</button>'
                + '</form>';
            document.body.appendChild(panel);
            trapWatchPartyChatKeys(panel);
            panel.querySelector('#bfx-wp-pchat-close').addEventListener('click', function () {
                collapseInPlayerWatchPartyChat(true);
            });
            bindWatchPartyChatControls(panel, 'data-wp-rxn', '#bfx-wp-pchat-form', '#bfx-wp-pchat-input');
        }
        fillWatchPartyChatList(panel.querySelector('#bfx-wp-pchat-list'), room);
    }

    function buildWatchPartyReactionBarHtml(attr) {
        return '<div class="bfx-wp-pchat-rxns">'
            + WP_REACTION_KEYS.map(function (k) {
                return '<button type="button" class="bfx-wp-rxn-btn" ' + attr + '="' + k + '" aria-label="React ' + k + '">' + WP_REACTION_MAP[k] + '</button>';
            }).join('')
            + '</div>';
    }

    function bindWatchPartyChatControls(rootEl, rxnAttr, formSel, inputSel) {
        Array.prototype.forEach.call(rootEl.querySelectorAll('[' + rxnAttr + ']'), function (btn) {
            btn.addEventListener('click', function () {
                sendWatchPartyReaction(btn.getAttribute(rxnAttr));
            });
        });
        var form = rootEl.querySelector(formSel);
        var inp = rootEl.querySelector(inputSel);
        if (!form || !inp) { return; }
        form.addEventListener('submit', function (ev) {
            ev.preventDefault();
            var txt = String(inp.value || '').trim();
            if (!txt) { return; }
            inp.value = '';
            wpSocialUi.chatDraft = '';
            sendWatchPartyChatMessage(txt);
        });
    }

    function buildWatchPartyChatBubbleHtml(m) {
        m = m || {};
        var mine = m.participantId === getMyWatchPartyParticipantId();
        var timeStr = '';
        if (m.sentAtUtcMs) {
            try { timeStr = new Date(m.sentAtUtcMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (eT) {}
        }
        return ''
            + '<div class="bfx-wp-chat-msg' + (mine ? ' is-mine' : '') + '">'
            + '  <span class="bfx-wp-chat-av" style="background:' + sanitizeHexColor(m.avatarColorHex, '#E50914') + ';">' + escapeHtml(m.avatarEmoji || '🎬') + '</span>'
            + '  <div class="bfx-wp-chat-body">'
            + '    <div class="bfx-wp-chat-meta"><strong>' + escapeHtml(m.displayName || 'Viewer') + '</strong>' + (timeStr ? ('<span>' + escapeHtml(timeStr) + '</span>') : '') + '</div>'
            + '    <div class="bfx-wp-chat-text">' + escapeHtml(m.text || '') + '</div>'
            + '  </div>'
            + '</div>';
    }

    function buildWatchPartyModalSocialSectionHtml(activeRoom, canControl, isGuestParty, resolvedPlayable) {
        var msgs = Array.isArray(activeRoom.chatMessages) ? activeRoom.chatMessages : [];
        var queue = (!isGuestParty && Array.isArray(activeRoom.upNextQueue)) ? activeRoom.upNextQueue : [];
        if (isGuestParty && wpSocialUi.activeModalTab === 'queue') {
            wpSocialUi.activeModalTab = 'room';
        }
        var tab = wpSocialUi.activeModalTab || 'room';
        var tabBtn = function (id, label, count) {
            return '<button type="button" class="streamflix-pill' + (tab === id ? ' active' : '') + '" data-wp-mtab="' + id + '">' + label
                + (count ? (' <span class="bfx-sp-pill-cnt">' + count + '</span>') : '') + '</button>';
        };
        var tabsBar = '<div class="bfx-wp-social-tabs" role="tablist">'
            + tabBtn('room', 'Room &amp; Invite', 0)
            + tabBtn('chat', 'Chat', msgs.length)
            + (!isGuestParty ? tabBtn('queue', 'Up Next', queue.length) : '')
            + '</div>';

        var panelHtml = '';
        if (tab === 'chat') {
            panelHtml = ''
                + '<div class="bfx-wp-social-box">'
                + buildWatchPartyReactionBarHtml('data-wp-mrxn')
                + '  <div class="bfx-wp-mchat-list" id="bfx-wp-mchat-list">' + buildWatchPartyChatListHtml(msgs) + '</div>'
                + '  <form class="bfx-wp-pchat-form" id="bfx-wp-mchat-form">'
                + '    <input type="text" id="bfx-wp-mchat-input" class="streamflix-input bfx-wp-pchat-input" maxlength="280" placeholder="Message Watch Party…" autocomplete="off" value="' + escapeHtml(wpSocialUi.chatDraft) + '" />'
                + '    <button type="submit" class="streamflix-primary-btn bfx-btn-xs">Send</button>'
                + '  </form>'
                + '</div>';
        } else if (tab === 'queue' && !isGuestParty) {
            var canQueueTarget = Boolean(
                canControl && resolvedPlayable && resolvedPlayable.Id
                && normalizeGuid(resolvedPlayable.Id) !== normalizeGuid(activeRoom.itemId || '')
                && !queue.some(function (q) { return q && normalizeGuid(q.itemId) === normalizeGuid(resolvedPlayable.Id); })
            );
            panelHtml = ''
                + '<div class="bfx-wp-social-box">'
                + (canQueueTarget
                    ? '<div class="bfx-wp-q-add-bar"><span>Queue <strong>' + escapeHtml(formatWatchPartyMediaLabel(resolvedPlayable)) + '</strong>?</span><button type="button" class="streamflix-primary-btn bfx-btn-xs" id="bfx-wp-q-add-target">' + icon('plus') + '<span>Add to Up Next</span></button></div>'
                    : '')
                + (queue.length
                    ? '<div class="bfx-wp-q-list">'
                        + queue.map(function (q, idx) {
                            return '<div class="bfx-wp-q-row">'
                                + '  <span class="bfx-wp-q-idx">#' + (idx + 1) + '</span>'
                                + '  <div class="bfx-wp-q-meta">'
                                + '    <div class="bfx-wp-q-title">' + escapeHtml(formatWatchPartyMediaLabel(q)) + '</div>'
                                + '    <div class="bfx-wp-q-sub">Added by ' + escapeHtml(q.addedBy || 'Host') + '</div>'
                                + '  </div>'
                                + (canControl
                                    ? '<div class="bfx-wp-q-ops">'
                                        + '<button type="button" class="streamflix-primary-btn bfx-btn-xs" data-wp-q-play="' + escapeHtml(q.entryId) + '">' + icon('play') + '<span>Play</span></button>'
                                        + '<button type="button" class="streamflix-ghost-btn bfx-btn-xs" data-wp-q-rm="' + escapeHtml(q.entryId) + '" aria-label="Remove">' + icon('close') + '</button>'
                                        + '</div>'
                                    : '')
                                + '</div>';
                        }).join('')
                        + '</div>'
                    : '<div class="bfx-wp-chat-empty">Shared Up Next queue is empty. Open any movie or episode and click Watch Together to queue it here.</div>')
                + '</div>';
        }
        return { tabsBar: tabsBar, panelHtml: panelHtml, activeTab: tab };
    }

    function bindWatchPartyModalSocialSection(rootEl, activeRoom, resolvedPlayable, rerenderFn) {
        if (!rootEl || !activeRoom) { return; }
        Array.prototype.forEach.call(rootEl.querySelectorAll('[data-wp-mtab]'), function (btn) {
            btn.addEventListener('click', function () {
                wpSocialUi.activeModalTab = btn.getAttribute('data-wp-mtab') || 'room';
                if (typeof rerenderFn === 'function') { rerenderFn(); }
            });
        });
        var chatInput = rootEl.querySelector('#bfx-wp-mchat-input');
        if (chatInput) {
            // Draft survives modal re-renders (tab switches, reactions, live room pushes).
            chatInput.addEventListener('input', function () { wpSocialUi.chatDraft = chatInput.value; });
        }
        bindWatchPartyChatControls(rootEl, 'data-wp-mrxn', '#bfx-wp-mchat-form', '#bfx-wp-mchat-input');
        var chatList = rootEl.querySelector('#bfx-wp-mchat-list');
        if (chatList) { chatList.scrollTop = chatList.scrollHeight; }
        var addTargetBtn = rootEl.querySelector('#bfx-wp-q-add-target');
        if (addTargetBtn && resolvedPlayable) {
            addTargetBtn.addEventListener('click', function () {
                addTargetBtn.disabled = true;
                sendWatchPartyQueueCommand('queue_add', { item: resolvedPlayable });
            });
        }
        [['data-wp-q-play', 'queue_play_next'], ['data-wp-q-rm', 'queue_remove']].forEach(function (pair) {
            Array.prototype.forEach.call(rootEl.querySelectorAll('[' + pair[0] + ']'), function (btn) {
                btn.addEventListener('click', function () {
                    sendWatchPartyQueueCommand(pair[1], { queueEntryId: btn.getAttribute(pair[0]) });
                });
            });
        });
    }

    /* ======================================================================
       2. UPCOMING RELEASES CALENDAR (New & Popular -> Coming Soon)
       ====================================================================== */
    // Date-only values ("YYYY-MM-DD" or UTC-midnight ISO air dates) are calendar days: map them to local midnight.
    function parseCalendarDateMs(raw) {
        var s = String(raw || '');
        var m = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z?)?$/.exec(s);
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Date.parse(s);
    }

    function buildUpcomingCalendarHtml(upcomingEpisodes, seerrComingSoon) {
        var entries = [];
        var now = new Date();
        var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        var dayMs = 24 * 3600 * 1000;
        var pushEntry = function (ent, rawDate) {
            var ts = parseCalendarDateMs(rawDate);
            ent.hasDate = !isNaN(ts);
            ent.ts = ent.hasDate ? ts : 8.64e15;
            if (ent.hasDate) {
                var d = new Date(ts);
                // Rounding absorbs 23/25-hour DST days between local midnights.
                ent.diffDays = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - startOfToday) / dayMs);
            } else {
                ent.diffDays = 99999;
            }
            entries.push(ent);
        };

        (Array.isArray(upcomingEpisodes) ? upcomingEpisodes : []).forEach(function (ep) {
            if (!ep || !ep.Id) { return; }
            pushEntry({
                attr: 'data-item-id="' + escapeHtml(ep.Id) + '"',
                title: ep.SeriesName || ep.Name || 'Episode',
                subtitle: (ep.ParentIndexNumber != null && ep.IndexNumber != null ? ('S' + ep.ParentIndexNumber + 'E' + ep.IndexNumber + ' · ') : '') + (ep.Name || ''),
                badge: 'TV Episode',
                thumb: getItemBackdropUrl(ep, 420) || getItemPosterUrl(ep, 300),
                external: false
            }, ep.PremiereDate);
        });

        (Array.isArray(seerrComingSoon) ? seerrComingSoon : []).forEach(function (sr) {
            if (!sr || !sr.tmdbId) { return; }
            var isTv = String(sr.mediaType || '').toLowerCase() === 'tv';
            var poster = typeof sr.posterUrl === 'string' ? sr.posterUrl.trim() : '';
            pushEntry({
                // Same key format as bindSeerrCardsInContainer so calendar cards get click, Enter/Space and D-pad handling.
                attr: 'data-seerr-key="' + escapeHtml((isTv ? 'tv' : 'movie') + ':' + sr.tmdbId) + '"',
                title: sr.title || sr.name || 'Upcoming Title',
                subtitle: isTv ? 'Requested Series' : 'Requested Movie',
                badge: 'Seerr',
                thumb: /^https:\/\//i.test(poster) ? poster : '',
                external: true
            }, sr.releaseDate || sr.firstAirDate);
        });

        if (!entries.length) {
            return '';
        }
        entries.sort(function (a, b) { return a.ts - b.ts; });

        var buckets = [
            { label: 'Recently Released', maxDays: 0, items: [] },
            { label: 'Today', maxDays: 1, items: [] },
            { label: 'Tomorrow', maxDays: 2, items: [] },
            { label: 'This Week', maxDays: 7, items: [] },
            { label: 'Next Week', maxDays: 14, items: [] },
            { label: 'Later', maxDays: Infinity, items: [] }
        ];
        entries.forEach(function (ent) {
            for (var bi = 0; bi < buckets.length; bi++) {
                if (ent.diffDays < buckets[bi].maxDays) {
                    buckets[bi].items.push(ent);
                    break;
                }
            }
        });

        var monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
        var html = '<div class="bfx-cal-wrap">';
        buckets.forEach(function (bk) {
            if (!bk.items.length) { return; }
            html += '<section class="bfx-cal-bucket">'
                + '  <h3 class="bfx-cal-bucket-title">' + escapeHtml(bk.label) + ' <span class="streamflix-row-count">' + bk.items.length + '</span></h3>'
                + '  <div class="bfx-cal-list">'
                + bk.items.map(function (ent) {
                    var dt = ent.hasDate ? new Date(ent.ts) : null;
                    var dd = ent.diffDays;
                    var countdown = !dt || dd < 0 ? '' : (dd === 0 ? 'Today' : (dd === 1 ? 'Tomorrow' : (dd < 180 ? ('In ' + dd + 'd') : '')));
                    return ''
                        + '<div class="bfx-cal-card" tabindex="0" role="button" ' + ent.attr + '>'
                        + '  <div class="bfx-cal-date"><span class="bfx-cal-mon">' + (dt ? monthNames[dt.getMonth()] : 'TBA') + '</span><span class="bfx-cal-day">' + (dt ? dt.getDate() : '—') + '</span></div>'
                        + '  <div class="bfx-cal-thumb">' + (ent.thumb ? ('<img loading="lazy" src="' + escapeHtml(ent.thumb) + '" alt="" data-bfx-img="fade"' + (ent.external ? ' referrerpolicy="no-referrer"' : '') + ' />') : icon('calendar')) + '</div>'
                        + '  <div class="bfx-cal-copy">'
                        + '    <div class="bfx-cal-title">' + escapeHtml(ent.title) + '</div>'
                        + '    <div class="bfx-cal-sub">' + escapeHtml(ent.subtitle) + '</div>'
                        + '  </div>'
                        + '  <div class="bfx-cal-right">'
                        + '    <span class="bfx-cal-pill">' + escapeHtml(ent.badge) + '</span>'
                        + (countdown ? ('    <span class="bfx-cal-eta">' + countdown + '</span>') : '')
                        + '  </div>'
                        + '</div>';
                }).join('')
                + '  </div>'
                + '</section>';
        });
        return html + '</div>';
    }

    /* ======================================================================
       3. IN-HOUSEHOLD "RECOMMEND TO PROFILE" SHARING
       ====================================================================== */
    function isRecommendationSessionBlocked() {
        return !state.activeProfile || !state.activeProfile.id || isGuestPassSession();
    }

    function canRecommendToProfiles() {
        if (isRecommendationSessionBlocked() || state.activeProfile.isKids || state.activeProfile.isExternalUser) {
            return false;
        }
        return getEligibleRecommendationTargets().length > 0;
    }

    function getEligibleRecommendationTargets() {
        var activeId = (state.activeProfile && state.activeProfile.id) ? String(state.activeProfile.id) : '';
        var all = typeof getProfiles === 'function' ? getProfiles() : [];
        return all.filter(function (p) {
            return p && p.id && String(p.id) !== activeId && !p.isExternalUser && p.showInHouseholdPicker !== false;
        });
    }

    function ensureProfileRecommendationsLoaded(forceRefresh) {
        if (isRecommendationSessionBlocked()) {
            return Promise.resolve([]);
        }
        var active = state.activeProfile;
        var rec = state.recommendations || (state.recommendations = { loading: false, loadedFor: '', items: [], unreadCount: 0, seq: 0 });
        var scopeKey = String(active.id) + ':' + normalizeGuid(getActiveUserId() || '');
        if (!forceRefresh && rec.loadedFor === scopeKey) {
            return Promise.resolve(rec.items || []);
        }
        var reqSeq = (rec.seq = (rec.seq || 0) + 1);
        rec.loading = true;
        return apiFetch('/StreamFlix/Recommendations?profileId=' + encodeURIComponent(active.id))
            .then(function (res) {
                if (rec.seq !== reqSeq) { return rec.items || []; }
                rec.loading = false;
                rec.loadedFor = scopeKey;
                rec.items = (res && Array.isArray(res.recommendations)) ? res.recommendations : [];
                rec.unreadCount = rec.items.filter(function (x) { return x && !x.read; }).length;
                if (state.activeCategory === 'all' && document.getElementById('streamflix-cinema-hub') && rec.unreadCount > 0) {
                    renderCinemaHubContents();
                }
                return rec.items;
            })
            .catch(function () {
                if (rec.seq === reqSeq) {
                    rec.loading = false;
                    rec.loadedFor = scopeKey;
                }
                return rec.items || [];
            });
    }

    // Applies a local mutation only if no profile switch / reload happened since `seq` was captured.
    function updateLocalRecommendations(seq, mutate) {
        var rec = state.recommendations;
        if (!rec || !Array.isArray(rec.items) || rec.seq !== seq) {
            return false;
        }
        mutate(rec);
        rec.unreadCount = rec.items.filter(function (x) { return x && !x.read; }).length;
        return true;
    }

    // Optimistic: local state flips immediately so badges and the home row never wait on the network.
    function markRecommendationsRead(recommendationId) {
        var pid = (state.activeProfile && state.activeProfile.id) || '';
        updateLocalRecommendations(state.recommendations && state.recommendations.seq, function (rec) {
            rec.items.forEach(function (r) { if (r && (!recommendationId || r.id === recommendationId)) { r.read = true; } });
        });
        apiFetch('/StreamFlix/Recommendations/Read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(recommendationId ? { profileId: pid, recommendationId: recommendationId } : { profileId: pid, markAll: true })
        }).catch(function () {});
    }

    function openRecommendToProfileModal(item) {
        if (!item || !item.Id || !canRecommendToProfiles()) {
            return;
        }
        var targets = getEligibleRecommendationTargets();
        var selectedId = targets[0].id;
        var modal = openModal(
            '<div class="bfx-rec-modal">'
            + '  <div class="bfx-notif-head">'
            + '    <h2 class="streamflix-modal-title">Recommend to Profile</h2>'
            + '    <button type="button" class="streamflix-detail-close bfx-modal-close-inline bfx-notif-close" id="bfx-rec-close" aria-label="Close">' + icon('close') + '</button>'
            + '  </div>'
            + '  <p class="bfx-rec-sub">Share <strong>' + escapeHtml(item.Name || 'this title') + '</strong> with someone in your household.</p>'
            + '  <div class="bfx-rec-targets" id="bfx-rec-targets">'
            + targets.map(function (p) {
                return '<button type="button" class="bfx-rec-target' + (p.id === selectedId ? ' is-selected' : '') + '" data-rec-pid="' + escapeHtml(p.id) + '">'
                    + '  <span class="bfx-cowatch-av" style="background:' + sanitizeHexColor(p.color, '#E50914') + ';">' + getProfileAvatarInnerHtml(p) + '</span>'
                    + '  <span class="bfx-rec-tname">' + escapeHtml(p.name || 'Profile') + '</span>'
                    + (p.isKids ? '<span class="bfx-cowatch-kids-tag">Kids</span>' : '')
                    + '</button>';
            }).join('')
            + '  </div>'
            + '  <label class="bfx-wp-field-label" for="bfx-rec-note">Personal note (optional)</label>'
            + '  <input type="text" id="bfx-rec-note" class="streamflix-input" maxlength="180" placeholder="You have to watch this!" />'
            + '  <div class="bfx-rec-actions">'
            + '    <button type="button" class="streamflix-ghost-btn" id="bfx-rec-cancel">Cancel</button>'
            + '    <button type="button" class="streamflix-primary-btn" id="bfx-rec-send">' + iconLabel('send', 'Send Recommendation') + '</button>'
            + '  </div>'
            + '</div>'
        );
        var root = modal.modal;
        var targetBtns = root.querySelectorAll('[data-rec-pid]');
        Array.prototype.forEach.call(targetBtns, function (btn) {
            btn.addEventListener('click', function () {
                selectedId = btn.getAttribute('data-rec-pid') || selectedId;
                Array.prototype.forEach.call(targetBtns, function (b) {
                    b.classList.toggle('is-selected', b.getAttribute('data-rec-pid') === selectedId);
                });
            });
        });
        var recCloseBtn = root.querySelector('#bfx-rec-close');
        if (recCloseBtn) { recCloseBtn.addEventListener('click', function () { modal.close(); }); }
        root.querySelector('#bfx-rec-cancel').addEventListener('click', function () { modal.close(); });
        var sendBtn = root.querySelector('#bfx-rec-send');
        sendBtn.addEventListener('click', function () {
            var note = String(root.querySelector('#bfx-rec-note').value || '').trim().slice(0, 180);
            sendBtn.disabled = true;
            apiFetch('/StreamFlix/Recommendations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fromProfileId: (state.activeProfile && state.activeProfile.id) || '',
                    toProfileId: selectedId,
                    itemId: item.Id,
                    note: note
                })
            }).then(function () {
                var targetObj = targets.filter(function (t) { return t.id === selectedId; })[0];
                showToast('Recommended to ' + ((targetObj && targetObj.name) || 'profile') + '.', 'success');
                modal.close();
            }).catch(function (err) {
                sendBtn.disabled = false;
                showToast((err && err.message) || 'Could not send recommendation.', 'error');
            });
        });
    }

    function buildRecommendedForYouHomeRowHtml() {
        var rec = state.recommendations;
        var unread = (rec && Array.isArray(rec.items)) ? rec.items.filter(function (r) { return r && !r.read; }) : [];
        if (!unread.length) {
            return '';
        }
        return ''
            + '<section class="streamflix-row bfx-rec-home-row" data-row-id="household-recommendations">'
            + '  <div class="streamflix-row-header">'
            + '    <h2 class="streamflix-row-title">Recommended for You <span class="streamflix-row-count">' + unread.length + '</span></h2>'
            + '    <button type="button" class="streamflix-row-link" id="bfx-rec-home-seen">Dismiss All</button>'
            + '  </div>'
            + '  <div class="bfx-rec-shelf">'
            + unread.slice(0, 10).map(function (r) {
                return ''
                    + '<div class="bfx-rec-card" tabindex="0" role="button" data-rec-open-item="' + escapeHtml(r.itemId) + '" data-rec-id="' + escapeHtml(r.id) + '">'
                    + '  <img class="bfx-rec-poster" loading="lazy" src="' + escapeHtml(buildItemImageUrl(r.itemId, 'Primary', 240)) + '" alt="" data-bfx-img="fade" />'
                    + '  <div class="bfx-rec-card-body">'
                    + '    <div class="bfx-rec-from">'
                    + '      <span class="bfx-wp-chat-av" style="background:' + sanitizeHexColor(r.fromAvatarColorHex, '#E50914') + ';">' + escapeHtml(r.fromAvatarEmoji || '🎬') + '</span>'
                    + '      <span>From <strong>' + escapeHtml(r.fromProfileName || 'Household') + '</strong></span>'
                    + '    </div>'
                    + '    <div class="bfx-rec-title">' + escapeHtml(r.itemName || 'Title') + '</div>'
                    + (r.note ? ('    <div class="bfx-rec-note">“' + escapeHtml(r.note) + '”</div>') : '')
                    + '  </div>'
                    + '  <button type="button" class="bfx-rec-dismiss" data-rec-dismiss="' + escapeHtml(r.id) + '" title="Dismiss" aria-label="Dismiss recommendation">' + icon('close') + '</button>'
                    + '</div>';
            }).join('')
            + '  </div>'
            + '</section>';
    }

    function bindRecommendedForYouHomeRow(scope) {
        if (!scope) { return; }
        var bindOnce = function (sel, fn) {
            Array.prototype.forEach.call(scope.querySelectorAll(sel), function (el) {
                if (el.__bfxBound) { return; }
                el.__bfxBound = true;
                fn(el);
            });
        };
        bindOnce('#bfx-rec-home-seen', function (btn) {
            btn.addEventListener('click', function () {
                markRecommendationsRead('');
                renderCinemaHubContents();
            });
        });
        bindOnce('[data-rec-dismiss]', function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var rid = btn.getAttribute('data-rec-dismiss');
                var seq = state.recommendations && state.recommendations.seq;
                if (!rid) { return; }
                apiFetch('/StreamFlix/Recommendations/' + encodeURIComponent(rid) + '?profileId=' + encodeURIComponent((state.activeProfile && state.activeProfile.id) || ''), { method: 'DELETE' })
                    .then(function () {
                        var applied = updateLocalRecommendations(seq, function (rec) {
                            rec.items = rec.items.filter(function (x) { return x && x.id !== rid; });
                        });
                        if (applied) { renderCinemaHubContents(); }
                    }).catch(function () {});
            });
        });
        bindOnce('[data-rec-open-item]', function (card) {
            var openRec = function () {
                var iid = card.getAttribute('data-rec-open-item');
                var rid = card.getAttribute('data-rec-id');
                if (rid) { markRecommendationsRead(rid); }
                if (iid) { openHeroDetailModalById(iid); }
            };
            card.addEventListener('click', openRec);
            card.addEventListener('keydown', function (ev) {
                if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === card) { ev.preventDefault(); openRec(); }
            });
        });
    }

    /* ======================================================================
       4. UNIFIED NOTIFICATIONS CENTER MODAL
       ====================================================================== */
    function getNotifSeenStorageKey() {
        return getServerProfileStorageKey(NOTIF_SEEN_PREFIX);
    }

    function canOpenNotificationsCenter() {
        return !isRecommendationSessionBlocked() && !state.activeProfile.isKids;
    }

    function getNotifWatchPartyRooms() {
        return (isWatchTogetherEnabled() && typeof watchPartyState !== 'undefined' && Array.isArray(watchPartyState.groups)) ? watchPartyState.groups : [];
    }

    // Movies and series merged, filtered to the last 7 days and sorted newest-first before capping.
    function getRecentArrivals() {
        var cutoff = Date.now() - (7 * 24 * 3600 * 1000);
        var hd = state.hubData || {};
        return dedupeMediaItems((hd.recentMovies || []).concat(hd.recentSeries || []))
            .map(function (it) { return { item: it, ts: (it.DateCreated && Date.parse(it.DateCreated)) || 0 }; })
            .filter(function (x) { return x.ts >= cutoff; })
            .sort(function (a, b) { return b.ts - a.ts; })
            .slice(0, 12);
    }

    function getUnreadNotificationsBadgeCount() {
        if (!canOpenNotificationsCenter()) { return 0; }
        var seen = loadJson(getNotifSeenStorageKey(), {});
        var count = (state.recommendations && Number(state.recommendations.unreadCount)) || 0;
        getNotifWatchPartyRooms().forEach(function (rm) { if (rm && rm.roomId && !seen['wp:' + rm.roomId]) { count++; } });
        getRecentArrivals().forEach(function (x) { if (!seen['new:' + normalizeGuid(x.item.Id)]) { count++; } });
        return Math.min(99, count);
    }

    function openNotificationsCenterModal() {
        if (!canOpenNotificationsCenter()) { return; }
        var seen = loadJson(getNotifSeenStorageKey(), {});
        var activeTab = 'all';
        var seerrReady = [];
        var modal = openModal(
            '<div class="bfx-notif-modal">'
            + '  <div class="bfx-notif-head">'
            + '    <h2 class="streamflix-modal-title">' + icon('bell') + '<span>Notifications</span></h2>'
            + '    <div class="bfx-notif-head-actions">'
            + '      <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-notif-mark-read">Mark all read</button>'
            + '      <button type="button" class="streamflix-detail-close bfx-modal-close-inline bfx-notif-close" id="bfx-notif-close" aria-label="Close">' + icon('close') + '</button>'
            + '    </div>'
            + '  </div>'
            + '  <div class="streamflix-FilterPills bfx-notif-tabs" role="tablist">'
            + '    <button type="button" class="streamflix-pill active" data-ntab="all">All</button>'
            + '    <button type="button" class="streamflix-pill" data-ntab="recs">Recommendations</button>'
            + '    <button type="button" class="streamflix-pill" data-ntab="arrivals">New &amp; Ready</button>'
            + '    <button type="button" class="streamflix-pill" data-ntab="parties">Watch Parties</button>'
            + '  </div>'
            + '  <div id="bfx-notif-body" class="bfx-notif-body"><div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading activity…</span></div></div>'
            + '</div>',
            { className: 'streamflix-modal-md' }
        );
        var root = modal.modal;

        function buildEntries() {
            var entries = [];
            var recs = (state.recommendations && Array.isArray(state.recommendations.items)) ? state.recommendations.items : [];
            recs.forEach(function (r) {
                if (!r) { return; }
                entries.push({
                    bucket: 'recs',
                    key: 'rec:' + r.id,
                    unread: !r.read,
                    icon: 'send',
                    title: (r.fromProfileName || 'Household') + ' recommended ' + (r.itemName || 'a title'),
                    sub: r.note || 'Tap to open details',
                    ts: Date.parse(r.createdAtUtc || '') || 0,
                    action: function () { modal.close(); openHeroDetailModalById(r.itemId); }
                });
            });
            getNotifWatchPartyRooms().forEach(function (rm) {
                if (!rm || !rm.roomId) { return; }
                entries.push({
                    bucket: 'parties',
                    key: 'wp:' + rm.roomId,
                    unread: !seen['wp:' + rm.roomId],
                    icon: 'party',
                    title: 'Watch Together live: ' + (rm.name || rm.roomId),
                    sub: (rm.itemName ? ('Watching ' + rm.itemName) : 'Waiting in lobby') + ' · Code ' + rm.roomId,
                    ts: rm.lastActionAtUtcMs || 0,
                    action: function () { modal.close(); openWatchTogetherModal({}); }
                });
            });
            seerrReady.forEach(function (sr) {
                var sKey = 'seerr:' + (sr.id || sr.tmdbId);
                entries.push({
                    bucket: 'arrivals',
                    key: sKey,
                    unread: !seen[sKey],
                    icon: 'seerrIcon',
                    title: 'Ready to Watch: ' + (sr.title || sr.name || 'Requested Title'),
                    sub: 'Your Seerr request is now available in your library.',
                    ts: Date.parse(sr.updatedAt || sr.createdAt || '') || 0,
                    action: function () {
                        modal.close();
                        if (sr.jellyfinItemId) { openHeroDetailModalById(sr.jellyfinItemId); } else { openSeerrRequestsModal(); }
                    }
                });
            });
            getRecentArrivals().forEach(function (x) {
                var it = x.item;
                var nKey = 'new:' + normalizeGuid(it.Id);
                entries.push({
                    bucket: 'arrivals',
                    key: nKey,
                    unread: !seen[nKey],
                    icon: 'film',
                    title: 'Newly Added: ' + (it.Name || 'Title'),
                    sub: [it.Type === 'Series' ? 'Series' : 'Movie', it.ProductionYear ? String(it.ProductionYear) : ''].filter(Boolean).join(' · '),
                    ts: x.ts,
                    action: function () { modal.close(); openHeroDetailModal(it); }
                });
            });
            entries.sort(function (a, b) {
                if (a.unread !== b.unread) { return a.unread ? -1 : 1; }
                return (b.ts || 0) - (a.ts || 0);
            });
            return entries;
        }

        function renderList() {
            if (modal.isClosed()) { return; }
            var body = root.querySelector('#bfx-notif-body');
            if (!body) { return; }
            var list = buildEntries().filter(function (e) { return activeTab === 'all' || e.bucket === activeTab; });
            if (!list.length) {
                body.innerHTML = '<div class="bfx-mp-drawer-empty">You\'re all caught up! Recommendations, fresh arrivals, and active Watch Parties show up here.</div>';
                return;
            }
            body.innerHTML = '<div class="bfx-notif-list">'
                + list.map(function (e, idx) {
                    return '<button type="button" class="bfx-notif-row' + (e.unread ? ' is-unread' : '') + '" data-nidx="' + idx + '">'
                        + '  <span class="bfx-notif-ico">' + icon(e.icon) + '</span>'
                        + '  <span class="bfx-notif-copy">'
                        + '    <span class="bfx-notif-title">' + escapeHtml(e.title) + '</span>'
                        + '    <span class="bfx-notif-sub">' + escapeHtml(e.sub) + '</span>'
                        + '  </span>'
                        + (e.unread ? '<span class="bfx-notif-dot" aria-hidden="true"></span>' : '')
                        + '</button>';
                }).join('')
                + '</div>';
            Array.prototype.forEach.call(body.querySelectorAll('[data-nidx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var ent = list[parseInt(btn.getAttribute('data-nidx'), 10)];
                    if (ent) {
                        seen[ent.key] = true;
                        saveJson(getNotifSeenStorageKey(), seen);
                        ent.action();
                    }
                });
            });
        }

        var tabBtns = root.querySelectorAll('[data-ntab]');
        Array.prototype.forEach.call(tabBtns, function (btn) {
            btn.addEventListener('click', function () {
                activeTab = btn.getAttribute('data-ntab') || 'all';
                Array.prototype.forEach.call(tabBtns, function (b) {
                    b.classList.toggle('active', b.getAttribute('data-ntab') === activeTab);
                });
                renderList();
            });
        });

        root.querySelector('#bfx-notif-mark-read').addEventListener('click', function () {
            buildEntries().forEach(function (e) { seen[e.key] = true; });
            saveJson(getNotifSeenStorageKey(), seen);
            markRecommendationsRead('');
            renderList();
            showToast('All notifications marked as read.', 'success', 2000);
        });
        var notifCloseBtn = root.querySelector('#bfx-notif-close');
        if (notifCloseBtn) {
            notifCloseBtn.addEventListener('click', function () { modal.close(); });
        }

        var pRecs = ensureProfileRecommendationsLoaded(true);
        var pWp = (typeof refreshWatchPartyRoomsList === 'function' && isWatchTogetherEnabled())
            ? refreshWatchPartyRoomsList(true).catch(function () { return []; })
            : Promise.resolve([]);
        var pSeerr = (typeof isCurrentProfileSeerrAllowed === 'function' && isCurrentProfileSeerrAllowed())
            ? apiFetch('/StreamFlix/Seerr/Requests?profileId=' + encodeURIComponent((state.activeProfile && state.activeProfile.id) || '')).catch(function () { return null; })
            : Promise.resolve(null);

        Promise.all([pRecs, pWp, pSeerr]).then(function (arr) {
            var reqs = (arr[2] && Array.isArray(arr[2].requests)) ? arr[2].requests : [];
            seerrReady = reqs.filter(function (r) {
                return r && (r.mediaStatus === 5 || r.mediaStatus === 4 || String(r.statusLabel || '').toLowerCase().indexOf('available') !== -1);
            }).slice(0, 12);
            renderList();
        }).catch(function () {
            renderList();
        });
    }

    /* ======================================================================
       5. RICH CAST & DIRECTOR FILMOGRAPHY + SEERR MISSING TITLES
       ====================================================================== */
    function loadRichPersonFilmographyExtras(bf, reqId) {
        if (!bf || bf.kind !== 'person') { return; }
        var auth = getJellyfinAuthContext();
        var pPerson = bf.id && typeof fetchFullItemDetails === 'function'
            ? fetchFullItemDetails(bf.id).catch(function () { return null; })
            : (auth.userId ? apiFetch('/Persons/' + encodeURIComponent(bf.name) + '?userId=' + encodeURIComponent(auth.userId)).catch(function () { return null; }) : Promise.resolve(null));

        var pSeerr = (typeof isCurrentProfileSeerrAllowed === 'function' && isCurrentProfileSeerrAllowed() && bf.name)
            ? apiFetch('/StreamFlix/Seerr/Search?query=' + encodeURIComponent(bf.name) + '&profileId=' + encodeURIComponent((state.activeProfile && state.activeProfile.id) || ''))
                .catch(function () { return null; })
            : Promise.resolve(null);

        Promise.all([pPerson, pSeerr]).then(function (arr) {
            if (state.browseFilterSeq !== reqId || state.browseFilter !== bf) {
                return;
            }
            if (arr[0] && arr[0].Id) {
                bf.personDetail = arr[0];
            }
            var rawSeerr = (arr[1] && Array.isArray(arr[1].results)) ? arr[1].results : [];
            // Library ownership is re-checked at render time (getPersonSeerrMissingTitles) because bf.items may still be loading.
            bf.seerrMissing = rawSeerr.filter(function (sr) {
                return sr && sr.tmdbId && (sr.mediaType === 'movie' || sr.mediaType === 'tv') && !sr.inLibrary && sr.mediaStatus !== 5;
            }).slice(0, 30);
            renderCinemaHubContents();
        }).catch(function () {});
    }

    function getPersonSeerrMissingTitles(bf) {
        if (!bf || !Array.isArray(bf.seerrMissing) || !bf.seerrMissing.length) { return []; }
        var owned = Object.create(null);
        (bf.items || []).forEach(function (it) {
            if (it && it.Name) { owned[String(it.Name).trim().toLowerCase()] = true; }
        });
        return bf.seerrMissing.filter(function (sr) {
            var titleKey = String(sr.title || sr.name || '').trim().toLowerCase();
            return titleKey && !owned[titleKey];
        }).slice(0, 12);
    }

    function buildPersonFilmographyHeaderHtml(bf) {
        var pd = bf && bf.personDetail;
        var pid = (pd && pd.Id) || (bf && bf.id) || '';
        var photoUrl = (pd && pd.ImageTags && pd.ImageTags.Primary)
            ? buildItemImageUrl(pd.Id, 'Primary', 320, pd.ImageTags.Primary)
            : (pid ? buildItemImageUrl(pid, 'Primary', 320) : '');
        var roleLabel = bf.role === 'Director' ? 'Director' : (bf.role === 'Author' ? 'Author' : 'Cast & Crew');
        var birthParts = [];
        var bornMs = pd ? parseCalendarDateMs(pd.PremiereDate) : NaN;
        if (!isNaN(bornMs)) {
            try { birthParts.push('Born ' + new Date(bornMs).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })); } catch (eB) {}
        }
        if (pd && Array.isArray(pd.ProductionLocations) && pd.ProductionLocations.length) {
            birthParts.push(String(pd.ProductionLocations[0]));
        }
        var bio = (pd && pd.Overview) ? String(pd.Overview).trim() : '';
        if (bio.length > 460) { bio = bio.slice(0, 457).trim() + '…'; }
        return ''
            + '<div class="bfx-person-hero">'
            + '  <div class="bfx-person-photo">'
            + (photoUrl ? ('<img src="' + escapeHtml(photoUrl) + '" alt="' + escapeHtml(bf.name || '') + '" data-bfx-img="fade" />') : icon('user'))
            + '  </div>'
            + '  <div class="bfx-person-meta">'
            + '    <span class="streamflix-filter-kicker">' + escapeHtml(roleLabel) + '</span>'
            + '    <h2 class="streamflix-row-title">' + escapeHtml(bf.name) + (!bf.loading ? ('<span class="streamflix-row-count">' + bf.items.length + '</span>') : '') + '</h2>'
            + (birthParts.length ? ('    <div class="bfx-person-facts">' + escapeHtml(birthParts.join(' · ')) + '</div>') : '')
            + (bio ? ('    <p class="bfx-person-bio">' + escapeHtml(bio) + '</p>') : '')
            + '  </div>'
            + '  <button type="button" class="streamflix-ghost-btn streamflix-filter-clear-btn" id="streamflix-clear-browse-filter">' + icon('chevronLeft') + '<span>Back to Browse</span></button>'
            + '</div>';
    }

    /* ======================================================================
       6. MULTI-DAY LIVE TV SERIES RECORDING RULES
       ====================================================================== */
    // DVR mutations are rejected server-side for Guest Passes and Kids profiles; hide the controls there too.
    function canManageLiveTvDvr() {
        return !isKidsProfileActive() && !isGuestPassSession();
    }

    function getDvrErrorMessage(err, fallback) {
        if (err && err.status === 403) {
            return (err.data && err.data.message) ? err.message : 'Requires Live TV recording management permission in Jellyfin.';
        }
        return fallback;
    }

    function ensureLiveTvSeriesTimersLoaded(forceRefresh) {
        if (!canManageLiveTvDvr() || !isLiveTvEnabledForCurrentProfile()) {
            return null;
        }
        var auth = getJellyfinAuthContext();
        if (!auth || !auth.userId || !auth.token) { return null; }
        var st = state.liveTvSeriesTimers || (state.liveTvSeriesTimers = { loading: false, loadedFor: '', items: [], seq: 0 });
        var key = normalizeGuid(auth.userId);
        if (!forceRefresh && st.loadedFor === key) {
            return st;
        }
        var reqSeq = (st.seq = (st.seq || 0) + 1);
        st.loading = true;
        var finish = function (items) {
            if (st.seq !== reqSeq) { return; }
            st.loading = false;
            st.loadedFor = key;
            st.items = items;
            if (state.activeCategory === 'livetv' && state.liveTvUi && state.liveTvUi.tab === 'series') {
                renderCinemaHubContents();
            }
        };
        apiFetch('/LiveTv/SeriesTimers')
            .then(function (res) { finish((res && Array.isArray(res.Items)) ? res.Items : []); })
            .catch(function () { finish([]); });
        return st;
    }

    function buildLiveTvSeriesRulesHtml() {
        var st = ensureLiveTvSeriesTimersLoaded(false);
        if (!st) {
            return '';
        }
        if (st.loading) {
            return '<div class="streamflix-filter-loading"><div class="streamflix-spinner-ring"></div><span>Loading series recording rules…</span></div>';
        }
        var items = Array.isArray(st.items) ? st.items : [];
        if (!items.length) {
            return buildEmptyStateHtml('recordDot', 'No series recording rules yet', 'Open any TV series program from the TV Guide and click Record Series to record upcoming episodes automatically.');
        }
        return '<div class="bfx-dvr-rules-list">'
            + items.map(function (rule) {
                var scope = rule.RecordAnyChannel ? 'Any Channel' : (rule.ChannelName || 'Assigned Channel');
                var eps = rule.RecordNewOnly ? 'New Episodes Only' : 'All Episodes';
                var pad = [];
                if (rule.PrePaddingSeconds > 0) { pad.push('-' + Math.round(rule.PrePaddingSeconds / 60) + 'm'); }
                if (rule.PostPaddingSeconds > 0) { pad.push('+' + Math.round(rule.PostPaddingSeconds / 60) + 'm'); }
                var meta = [scope, eps, pad.length ? ('Padding ' + pad.join(' / ')) : ''].filter(Boolean).join(' · ');
                return ''
                    + '<div class="bfx-dvr-rule-row">'
                    + '  <div class="bfx-dvr-rule-copy">'
                    + '    <div class="bfx-dvr-rule-name">' + escapeHtml(rule.Name || 'Series Rule') + '</div>'
                    + '    <div class="bfx-dvr-rule-sub">' + escapeHtml(meta) + '</div>'
                    + '  </div>'
                    + '  <button type="button" class="streamflix-ghost-btn bfx-btn-xs bfx-btn-danger" data-del-series-timer="' + escapeHtml(rule.Id) + '">' + icon('trash') + '<span>Cancel Rule</span></button>'
                    + '</div>';
            }).join('')
            + '</div>';
    }

    /* ======================================================================
       7. DOWNLOADS / OFFLINE QUEUE UI (NativeShell-Safe, Zero Raw <a download>)
       ====================================================================== */
    function getDownloadQueueStorageKey() {
        return getServerProfileStorageKey(DOWNLOAD_QUEUE_PREFIX);
    }

    function canViewDownloadsQueue() {
        if (isRecommendationSessionBlocked() || state.activeProfile.isKids) { return false; }
        return Boolean(
            (typeof currentUserHasDownloadPermission === 'function' && currentUserHasDownloadPermission())
            || (typeof canManageMediaItems === 'function' && canManageMediaItems())
        );
    }

    function loadDownloadQueueEntries() {
        var list = loadJson(getDownloadQueueStorageKey(), []);
        return Array.isArray(list) ? list : [];
    }

    function saveDownloadQueueEntries(list) {
        saveJson(getDownloadQueueStorageKey(), Array.isArray(list) ? list.slice(0, 60) : []);
    }

    function recordDownloadQueueEntry(itemObj, statusLabel) {
        if (!itemObj || !itemObj.Id) { return; }
        var normId = normalizeGuid(itemObj.Id);
        var list = loadDownloadQueueEntries().filter(function (x) { return x && normalizeGuid(x.itemId) !== normId; });
        list.unshift({
            itemId: String(itemObj.Id),
            name: String(itemObj.Name || 'Title').slice(0, 120),
            seriesName: String(itemObj.SeriesName || '').slice(0, 100),
            type: String(itemObj.Type || 'Video'),
            status: statusLabel || 'Queued',
            addedAt: Date.now()
        });
        saveDownloadQueueEntries(list);
    }

    function openDownloadsQueueModal() {
        if (!canViewDownloadsQueue()) {
            showToast('Downloads require content download permission in Jellyfin.', 'error');
            return;
        }
        var isNative = typeof supportsNativePhoneDownload === 'function' && supportsNativePhoneDownload();
        var modal = openModal(
            '<div class="bfx-dl-modal">'
            + '  <div class="bfx-notif-head">'
            + '    <h2 class="streamflix-modal-title">' + icon('download') + '<span>Offline Downloads Queue</span></h2>'
            + '    <div class="bfx-notif-head-actions">'
            + '      <button type="button" class="streamflix-ghost-btn bfx-btn-xs" id="bfx-dl-clear">Clear List</button>'
            + '      <button type="button" class="streamflix-detail-close bfx-modal-close-inline bfx-notif-close" id="bfx-dl-close" aria-label="Close">' + icon('close') + '</button>'
            + '    </div>'
            + '  </div>'
            + '<div class="bfx-dl-banner">' + (isNative
                ? 'Downloads dispatched to your Jellyfin mobile app appear below for quick re-download or playback.'
                : 'Offline file downloads are managed natively by the Jellyfin mobile app. Open a title in the Jellyfin mobile app to save it for offline viewing.') + '</div>'
            + '  <div id="bfx-dl-body" class="bfx-dl-body"></div>'
            + '</div>',
            { className: 'streamflix-modal-md' }
        );
        var root = modal.modal;

        function renderDl() {
            if (modal.isClosed()) { return; }
            var body = root.querySelector('#bfx-dl-body');
            if (!body) { return; }
            var entries = loadDownloadQueueEntries();
            if (!entries.length) {
                body.innerHTML = '<div class="bfx-mp-drawer-empty">Your offline queue is empty. Open any Movie or Episode in the Jellyfin mobile app and tap Download to save items for offline viewing.</div>';
                return;
            }
            body.innerHTML = '<div class="bfx-trk-list">'
                + entries.map(function (ent, idx) {
                    var dateTxt = '';
                    try { dateTxt = new Date(ent.addedAt).toLocaleDateString(); } catch (eD) {}
                    return ''
                        + '<div class="bfx-trk-row">'
                        + '  <button type="button" class="bfx-trk-main" data-dl-open="' + escapeHtml(ent.itemId) + '">'
                        + '    <span class="bfx-trk-thumb"><img loading="lazy" src="' + escapeHtml(buildItemImageUrl(ent.itemId, 'Primary', 120)) + '" alt="" /></span>'
                        + '    <span class="bfx-trk-copy">'
                        + '      <span class="bfx-trk-title">' + escapeHtml(ent.name || 'Title') + '</span>'
                        + '      <span class="bfx-trk-sub">' + escapeHtml([ent.seriesName, ent.status, dateTxt].filter(Boolean).join(' · ')) + '</span>'
                        + '    </span>'
                        + '  </button>'
                        + '  <div class="bfx-trk-actions">'
                        + (isNative ? ('<button type="button" class="bfx-trk-act" data-dl-retry="' + idx + '" title="Download now" aria-label="Download now">' + icon('download') + '</button>') : '')
                        + '    <button type="button" class="bfx-trk-act" data-dl-rm="' + idx + '" title="Remove" aria-label="Remove">' + icon('close') + '</button>'
                        + '  </div>'
                        + '</div>';
                }).join('')
                + '</div>';

            Array.prototype.forEach.call(body.querySelectorAll('[data-dl-open]'), function (btn) {
                btn.addEventListener('click', function () {
                    modal.close();
                    openHeroDetailModalById(btn.getAttribute('data-dl-open'));
                });
            });
            Array.prototype.forEach.call(body.querySelectorAll('[data-dl-retry]'), function (btn) {
                btn.addEventListener('click', function () {
                    var ent = entries[parseInt(btn.getAttribute('data-dl-retry'), 10)];
                    if (ent && typeof triggerDirectMediaDownload === 'function') {
                        triggerDirectMediaDownload({ Id: ent.itemId, Name: ent.name, Type: ent.type });
                        showToast('Sent “' + ent.name + '” to Jellyfin mobile downloads.', 'success');
                    }
                });
            });
            Array.prototype.forEach.call(body.querySelectorAll('[data-dl-rm]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = parseInt(btn.getAttribute('data-dl-rm'), 10);
                    if (idx >= 0 && idx < entries.length) {
                        entries.splice(idx, 1);
                        saveDownloadQueueEntries(entries);
                        renderDl();
                    }
                });
            });
        }

        root.querySelector('#bfx-dl-clear').addEventListener('click', function () {
            saveDownloadQueueEntries([]);
            renderDl();
        });
        var dlCloseBtn = root.querySelector('#bfx-dl-close');
        if (dlCloseBtn) {
            dlCloseBtn.addEventListener('click', function () { modal.close(); });
        }

        renderDl();
    }
