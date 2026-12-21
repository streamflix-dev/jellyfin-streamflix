import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { jsDir, cssDir, cssFiles, combinedJs } from './context.mjs';

const readJs = (name) => fs.readFileSync(path.join(jsDir, name), 'utf8');
const readCss = (name) => fs.readFileSync(path.join(cssDir, name), 'utf8');

// Returns the full source of a top-level `function name(...) { ... }` declaration (brace-balanced).
function extractFunction(src, name) {
    const start = src.indexOf('function ' + name + '(');
    assert.ok(start !== -1, `Expected function ${name}`);
    let depth = 0;
    for (let i = src.indexOf('{', start); i < src.length; i++) {
        if (src[i] === '{') { depth++; }
        if (src[i] === '}' && --depth === 0) { return src.slice(start, i + 1); }
    }
    throw new Error(`Unbalanced function ${name}`);
}

export function runDiscoverySocialRegressionChecks() {
    const js04 = readJs('04-modals-and-signin-gate.js');
    const js07a = readJs('07a-video-player-osd-core.js');
    const js07b = readJs('07b-video-player-drawers-and-skip.js');
    const js08b = readJs('08b-search-and-hub-cards.js');
    const js09b = readJs('09b-livetv-and-hub-render.js');
    const js11 = readJs('11-media-detail-modal.js');
    const js12c = readJs('12c-watch-together-sync.js');
    const js12d = readJs('12d-watch-together-ui.js');
    const js12e = readJs('12e-discovery-social-and-downloads.js');
    const js14a = readJs('14a-bootstrap-and-lifecycle.js');
    const js14b = readJs('14b-dpad-and-command-palette.js');
    const css08e = readCss('08e-discovery-social.css');

    // 1. openModal returns { el, modal, close, isClosed }: callers must use `.modal` and className sizing.
    assert.match(extractFunction(js04, 'openModal'), /modal: backdrop\.firstElementChild/, 'openModal must expose the dialog element as .modal');
    assert.doesNotMatch(combinedJs, /\bmodal\.card\b/, 'No caller may use the non-existent openModal().card property');
    assert.doesNotMatch(combinedJs, /openModal\([\s\S]{0,4000}?\{\s*width:\s*\d+/, 'openModal ignores { width }; use a streamflix-modal-* className');

    // 2. In-player Watch Party chat: key isolation, Back/Escape, overlay + teardown lifecycle, D-pad scope.
    assert.match(extractFunction(js12e, 'trapWatchPartyChatKeys'), /\['keydown', 'keyup', 'keypress'\][\s\S]*isRemoteBackEvent\(ev\)[\s\S]*collapseInPlayerWatchPartyChat\(true\)[\s\S]*handleDpadArrowKey\(ev\)[\s\S]*ev\.stopPropagation\(\)/, 'In-player chat must stop key propagation and collapse on Back/Escape');
    assert.match(extractFunction(js12e, 'syncInPlayerWatchPartyChat'), /trapWatchPartyChatKeys\(fab\)[\s\S]*trapWatchPartyChatKeys\(panel\)/, 'Chat FAB and panel must both trap keys');
    assert.match(extractFunction(js12e, 'closeInPlayerWatchPartyChat'), /'bfx-wp-rxn-stage'/, 'Closing the in-player chat must also remove the reaction stage');
    assert.match(extractFunction(js07a, 'onOsdActivity'), /^function onOsdActivity\(ev\) \{\s*\/\/[^\n]*\n\s*if \(ev && isWatchPartyChatTarget\(ev\.target\)\) \{\s*return;/, 'onOsdActivity must ignore events from the Watch Party chat before hotkeys or gestures');
    assert.match(extractFunction(js07a, 'onOsdActivity'), /ev\.type === 'keydown' && !isEditableTarget\(ev\.target\)/, 'Typing in inputs must not count as a Watch Party player gesture');
    assert.match(extractFunction(js07b, 'closeOsdOverlays'), /return collapseInPlayerWatchPartyChat\(false\) \|\| closed;/, 'closeOsdOverlays must collapse the chat drawer');
    assert.match(extractFunction(js12c, 'onWatchPartyOsdTeardown'), /closeInPlayerWatchPartyChat\(\)/, 'Video teardown must remove the in-player chat');
    assert.match(js14a, /isRemoteBackEvent\(ev\) && \(osdState\.episodesOpen \|\| osdState\.tracksOpen \|\| wpSocialUi\.drawerOpen\)/, 'Back must close the open chat drawer');
    assert.match(extractFunction(js14b, 'getActiveDpadScope'), /getElementById\('bfx-wp-player-chat'\)[\s\S]{0,120}wpSocialUi\.drawerOpen && wpChatEl/, 'D-pad scope must include the open chat drawer');
    assert.match(extractFunction(js14b, 'handleDpadArrowKey'), /!osdState\.upNextVisible && !wpSocialUi\.drawerOpen/, 'D-pad arrows must navigate the open chat drawer during playback');
    assert.match(css08e, /body:not\(\.streamflix-in-video-player\):not\(\.streamflix-nf-player\) \.bfx-wp-chat-fab,\s*body:not\(\.streamflix-in-video-player\):not\(\.streamflix-nf-player\) \.bfx-wp-player-chat \{\s*display: none;/, 'Chat FAB/panel must be hidden outside the video player');

    // 3. Unread tracking survives the 60-message ring buffer and room switches (VM).
    {
        const ctx = { getMyWatchPartyParticipantId: () => 'me' };
        vm.createContext(ctx);
        vm.runInContext('var wpSocialUi = { drawerOpen: false, chatRoomId: "", lastSeenMsgId: "" };\n' + extractFunction(js12e, 'countUnreadWatchPartyChat'), ctx);
        const ring = (from, to) => Array.from({ length: to - from }, (_, i) => ({ id: 'm' + (from + i), participantId: (from + i) % 5 === 0 ? 'me' : 'peer' }));
        const room = { roomId: 'R1' };
        ctx.wpSocialUi.drawerOpen = true;
        assert.equal(ctx.countUnreadWatchPartyChat(room, ring(0, 60)), 0);
        ctx.wpSocialUi.drawerOpen = false;
        assert.equal(ctx.countUnreadWatchPartyChat(room, ring(10, 70)), 8, 'Unread must count new peer messages past the 60-message cap');
        assert.equal(ctx.countUnreadWatchPartyChat({ roomId: 'R2' }, ring(0, 3)), 2, 'Switching rooms must reset the seen marker');
        assert.doesNotMatch(js12e, /lastChatCount/, 'Unread must not be derived from message counts');
    }

    // 4. Modal chat stays live while typing and keeps drafts across re-renders.
    assert.match(extractFunction(js12d, 'onLiveRoomPush'), /focused\.id === 'bfx-wp-mchat-input'[\s\S]{0,200}refreshWatchPartyModalChatList\(rootEl, watchPartyState\.activeGroup\);\s*return;/, 'Focused modal chat input must get surgical live chat updates');
    assert.match(js12e, /id="bfx-wp-mchat-input"[^\n]*value="' \+ escapeHtml\(wpSocialUi\.chatDraft\)/, 'Modal chat input must restore the escaped draft');
    assert.match(js12e, /chatInput\.addEventListener\('input', function \(\) \{ wpSocialUi\.chatDraft = chatInput\.value; \}\)/, 'Modal chat draft must be tracked on input');

    // 5. Upcoming calendar: Seerr key binding, poster policy, local-midnight date parsing (VM).
    const calFn = extractFunction(js12e, 'buildUpcomingCalendarHtml');
    assert.match(calFn, /data-seerr-key="' \+ escapeHtml\(\(isTv \? 'tv' : 'movie'\) \+ ':' \+ sr\.tmdbId\)/, 'Seerr calendar cards must use data-seerr-key');
    assert.doesNotMatch(js12e, /data-seerr-tmdb|data-seerr-type/, 'Legacy unbound Seerr attributes must be gone');
    assert.match(calFn, /\/\^https:\\\/\\\/\/i\.test\(poster\)/, 'Seerr calendar posters must be HTTPS-only');
    assert.match(calFn, /referrerpolicy="no-referrer"/, 'Seerr calendar posters must not leak the referrer');
    {
        const ctx = {};
        vm.createContext(ctx);
        vm.runInContext(extractFunction(js12e, 'parseCalendarDateMs'), ctx);
        for (const raw of ['2026-12-25', '2026-12-25T00:00:00.0000000Z', '2026-12-25T00:00:00Z']) {
            const d = new Date(ctx.parseCalendarDateMs(raw));
            assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2026, 11, 25, 0], `Date-only value ${raw} must map to local midnight`);
        }
        assert.equal(ctx.parseCalendarDateMs('2026-12-25T18:30:00Z'), Date.parse('2026-12-25T18:30:00Z'), 'Timed values keep their instant');
        assert.ok(Number.isNaN(ctx.parseCalendarDateMs('')), 'Missing dates stay NaN');
    }
    assert.match(calFn, /label: 'Recently Released', maxDays: 0/, 'Past releases must not fall into Today');

    // 6. Seerr person filmography: clickable cards + render-time library dedupe.
    assert.match(extractFunction(js08b, 'bindSeerrCardsInContainer'), /state\.browseFilter && state\.browseFilter\.seerrMissing/, 'Person filmography Seerr cards must be bound');
    assert.match(js09b, /var pSeerrMissing = getPersonSeerrMissingTitles\(bf\);/, 'Missing titles must be deduped against bf.items at render time');
    assert.match(extractFunction(js12e, 'getPersonSeerrMissingTitles'), /bf\.items[\s\S]*owned\[titleKey\]/, 'Render-time dedupe must use the current library items');

    // 7. 7-day EPG: DST-safe day labels, day jump offset, active day, Later ceiling.
    assert.doesNotMatch(js09b, /1440 \* 60000|dIdx \* 1440|Math\.min\(8640/, 'EPG day math must use calendar dates, not fixed 24h offsets');
    assert.match(js09b, /function getEpgLocalDayStartMs\(dayIdx, hour\) \{[\s\S]{0,160}new Date\(n\.getFullYear\(\), n\.getMonth\(\), n\.getDate\(\) \+ dayIdx, hour \|\| 0\)/, 'EPG day starts must be computed with local calendar arithmetic');
    assert.match(js09b, /if \(startMs >= getEpgLocalDayStartMs\(di\)\) \{\s*activeDayIdx = di;/, 'Active EPG day must follow the window start across midnight');
    assert.match(js09b, /getEpgLocalDayStartMs\(dIdx, 8\)/, 'Future EPG days must open at a daytime offset');
    assert.match(js09b, /Math\.min\(getEpgMaxOffsetMins\(\),/, 'Later must be able to step across the last day');

    // 8. Storage scoping, notifications ordering, recommendation state, DVR gating, color sanitizing.
    assert.match(extractFunction(js12e, 'getServerProfileStorageKey'), /resolveKnownServerId\(\)/, 'Per-profile storage keys must include the server id');
    assert.match(extractFunction(js12e, 'getNotifSeenStorageKey'), /getServerProfileStorageKey\(NOTIF_SEEN_PREFIX\)/);
    assert.match(extractFunction(js12e, 'getDownloadQueueStorageKey'), /getServerProfileStorageKey\(DOWNLOAD_QUEUE_PREFIX\)/);
    assert.match(extractFunction(js12e, 'getRecentArrivals'), /\.filter\([\s\S]*\.sort\([\s\S]*\.slice\(0, 12\)/, 'Recent arrivals must filter and sort before capping');
    assert.match(extractFunction(js12e, 'getNotifWatchPartyRooms'), /isWatchTogetherEnabled\(\)/, 'Notification rooms must respect the Watch Together toggle');
    assert.match(extractFunction(js12e, 'markRecommendationsRead'), /updateLocalRecommendations\([\s\S]*r\.read = true/, 'Opening/marking recommendations must update local state immediately');
    assert.match(extractFunction(js12e, 'updateLocalRecommendations'), /rec\.seq !== seq/, 'Local recommendation updates must be guarded by seq');
    assert.match(extractFunction(js12e, 'canManageLiveTvDvr'), /!isKidsProfileActive\(\) && !isGuestPassSession\(\)/, 'DVR controls must be hidden for Kids and Guest Pass sessions');
    assert.match(js11, /var recordableProgram = !canManageDvr\s*\? null/, 'Detail modal must hide DVR buttons when DVR is not allowed');
    assert.match(js11, /pr && pr\.Id && canManageDvr/, 'Schedule rows must hide DVR buttons when DVR is not allowed');
    assert.match(js11, /recordableProgram\.SeriesTimerId[\s\S]{0,260}'Series Scheduled'/, 'Existing series rules must render as Series Scheduled');
    assert.match(js09b, /show: canManageLiveTvDvr\(\) && \(/, 'Series Rules tab must be hidden when DVR is not allowed');
    assert.doesNotMatch(js12e, /escapeHtml\([a-z]+\.(avatarColorHex|fromAvatarColorHex|color) \|\|/, 'Avatar colors must go through sanitizeHexColor');
    assert.equal((js12e.match(/sanitizeHexColor\(/g) || []).length, 4, 'All four 12e avatar color sinks must be sanitized');

    // 9. 08e CSS: flex-gap fallbacks, separate focus rules, preset coverage, last-stylesheet invariant.
    for (const sel of ['bfx-wp-rxn-float', 'bfx-wp-pchat-title', 'bfx-wp-chat-meta', 'bfx-wp-q-add-bar', 'bfx-wp-q-list', 'bfx-wp-q-row', 'bfx-cal-bar', 'bfx-cal-wrap', 'bfx-cal-bucket-title', 'bfx-cal-right', 'bfx-notif-head', 'bfx-notif-head .streamflix-modal-title', 'bfx-rec-target', 'bfx-rec-from', 'bfx-person-hero', 'bfx-dvr-rule-row']) {
        assert.ok(css08e.includes('html.bfx-no-flex-gap .' + sel + ' > * + *'), `Missing html.bfx-no-flex-gap fallback for .${sel}`);
    }
    for (const sel of ['bfx-wp-pchat-x', 'bfx-wp-rxn-btn', 'bfx-notif-row', 'bfx-rec-target', 'bfx-rec-card', 'bfx-rec-dismiss']) {
        assert.ok(css08e.includes('.' + sel + ':focus-visible'), `Missing :focus-visible style for .${sel}`);
    }
    for (const preset of ['oled', 'glass', 'midnight']) {
        assert.match(css08e, new RegExp(`body\\.bfx-active\\[data-bfx-preset="${preset}"\\] \\{\\s*--bfx-p4-panel:[^;]+;\\s*--bfx-p4-surface:[^;]+;\\s*--bfx-p4-border:`), `Missing ${preset} preset tokens`);
    }
    assert.doesNotMatch(css08e.replace(/\/\*[\s\S]*?\*\//g, ''), /:hover[^{}]*:focus-visible|:focus-visible[^{}]*:hover/, '08e must never mix :hover and :focus-visible in one rule');
    assert.equal(cssFiles[cssFiles.length - 1], '09b-livetv-fallbacks-and-safeguards.css', '09b transparency safeguards must remain the last stylesheet');
    assert.ok(cssFiles.indexOf('08e-discovery-social.css') < cssFiles.length - 1, '08e must load before the 09b safeguards');

    // 10. Strict ES5 in touched modules.
    for (const [name, src] of [['12e', js12e], ['09b', js09b], ['11', js11], ['07a', js07a], ['14b', js14b]]) {
        const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
        assert.doesNotMatch(code, /\b(let|const|class)\s|=>|`|\?\.|\?\?|\.\.\./, `${name} must stay strict ES5`);
    }

    console.log('[PASS] Discovery & Social regressions (openModal contract, in-player chat isolation & lifecycle, unread ring tracking, live modal chat, Seerr calendar keys & dates, filmography dedupe, DST-safe EPG, storage scoping, DVR gating, 08e legacy CSS & presets) verified');
}
