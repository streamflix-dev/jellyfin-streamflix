import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
    configCssPath,
    configJsDir,
    configJsFiles,
    cssDir,
    cssFiles,
    jsDir,
    jsFiles,
    rootDir
} from './context.mjs';

const require = createRequire(import.meta.url);

// Explicit allowlist of standard browser, Web API, and Jellyfin host globals
// permitted as free identifiers or typeof probes inside the client & admin IIFEs.
const ALLOWED_HOST_GLOBALS = new Set([
    'window', 'document', 'navigator', 'location', 'history', 'screen', 'localStorage', 'sessionStorage',
    'console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame',
    'fetch', 'XMLHttpRequest', 'Headers', 'Request', 'Response', 'AbortController', 'URL', 'URLSearchParams', 'FormData', 'Blob', 'File', 'FileReader',
    'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'TouchEvent', 'ErrorEvent', 'MessageEvent', 'MutationObserver', 'IntersectionObserver', 'ResizeObserver',
    'HTMLElement', 'Element', 'Node', 'NodeList', 'DocumentFragment', 'Image', 'Audio', 'Option',
    'HTMLVideoElement', 'HTMLAudioElement', 'HTMLCanvasElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
    'BroadcastChannel', 'WebSocket', 'EventSource', 'AudioContext', 'webkitAudioContext', 'MediaSource', 'VTTCue', 'TextTrackCue',
    'Promise', 'Object', 'Array', 'String', 'Number', 'Boolean', 'RegExp', 'Date', 'Math', 'JSON',
    'Error', 'TypeError', 'RangeError', 'SyntaxError', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Uint8Array', 'ArrayBuffer', 'DataView',
    'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
    'atob', 'btoa', 'escape', 'unescape', 'undefined', 'NaN', 'Infinity',
    'getComputedStyle', 'matchMedia', 'performance', 'crypto', 'Intl', 'CSS', 'DOMParser', 'XMLSerializer', 'NodeFilter', 'getSelection',
    'alert', 'confirm', 'prompt', 'open', 'close', 'scrollTo', 'scrollBy', 'queueMicrotask', 'structuredClone',
    'ApiClient', 'Dashboard', 'Emby', 'playbackManager', 'Hls', 'chrome', 'webOS', 'tizen', 'NativeShell', 'Android', 'webkit',
    'PublicKeyCredential', 'AuthenticatorAssertionResponse', 'AuthenticatorAttestationResponse'
]);

function analyzeBundleScopes(acorn, dir, files, label) {
    const parts = [];
    const lineMap = [];
    let offset = 0;

    for (const file of files) {
        const src = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
        const lineCount = src.split('\n').length;
        lineMap.push({ file, start: offset + 1, end: offset + lineCount });
        parts.push(src);
        offset += lineCount;
    }

    const bundle = parts.join('\n');
    const ast = acorn.parse(bundle, { ecmaVersion: 5, locations: true });

    const locate = (line) => {
        for (const entry of lineMap) {
            if (line >= entry.start && line <= entry.end) {
                return `${entry.file}:${line - entry.start + 1}`;
            }
        }
        return `bundle:${line}`;
    };

    const unknownRefs = [];
    const undeclaredTypeof = [];
    const duplicateFunctions = [];

    function collectHoisted(node, fnScope) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            for (const child of node) collectHoisted(child, fnScope);
            return;
        }
        if (node.type === 'FunctionDeclaration') {
            if (node.id) {
                const loc = locate(node.loc.start.line);
                if (fnScope.fns.has(node.id.name)) {
                    duplicateFunctions.push(`${node.id.name} (${fnScope.fns.get(node.id.name)} & ${loc})`);
                } else {
                    fnScope.fns.set(node.id.name, loc);
                }
                fnScope.vars.add(node.id.name);
            }
            return;
        }
        if (node.type === 'FunctionExpression') return;
        if (node.type === 'VariableDeclaration' && node.kind === 'var') {
            for (const decl of node.declarations) {
                if (decl.id && decl.id.type === 'Identifier') {
                    fnScope.vars.add(decl.id.name);
                }
            }
        }
        for (const key of Object.keys(node)) {
            if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
            collectHoisted(node[key], fnScope);
        }
    }

    function isDeclared(name, scope) {
        let cur = scope;
        while (cur) {
            if (cur.vars.has(name)) return true;
            cur = cur.parent;
        }
        return false;
    }

    function walk(node, scope) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            for (const child of node) walk(child, scope);
            return;
        }
        if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') {
            const fnScope = { parent: scope, vars: new Set(['arguments']), fns: new Map() };
            if (node.type === 'FunctionExpression' && node.id) {
                fnScope.vars.add(node.id.name);
            }
            for (const param of node.params) {
                if (param && param.type === 'Identifier') fnScope.vars.add(param.name);
            }
            collectHoisted(node.body, fnScope);
            walk(node.body, fnScope);
            return;
        }
        if (node.type === 'CatchClause') {
            const catchScope = { parent: scope, vars: new Set(), fns: new Map() };
            if (node.param && node.param.type === 'Identifier') catchScope.vars.add(node.param.name);
            walk(node.body, catchScope);
            return;
        }
        if (node.type === 'MemberExpression') {
            walk(node.object, scope);
            if (node.computed) walk(node.property, scope);
            return;
        }
        if (node.type === 'Property') {
            if (node.computed) walk(node.key, scope);
            walk(node.value, scope);
            return;
        }
        if (node.type === 'LabeledStatement' || node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
            if (node.body) walk(node.body, scope);
            return;
        }
        if (node.type === 'VariableDeclarator') {
            if (node.init) walk(node.init, scope);
            return;
        }
        if (node.type === 'UnaryExpression' && node.operator === 'typeof' && node.argument.type === 'Identifier') {
            const name = node.argument.name;
            if (!isDeclared(name, scope) && !ALLOWED_HOST_GLOBALS.has(name)) {
                undeclaredTypeof.push(`${name} @ ${locate(node.loc.start.line)}`);
            }
            return;
        }
        if (node.type === 'Identifier') {
            if (!isDeclared(node.name, scope) && !ALLOWED_HOST_GLOBALS.has(node.name)) {
                unknownRefs.push(`${node.name} @ ${locate(node.loc.start.line)}`);
            }
            return;
        }
        for (const key of Object.keys(node)) {
            if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
            walk(node[key], scope);
        }
    }

    const rootScope = { parent: null, vars: new Set(), fns: new Map() };
    collectHoisted(ast, rootScope);
    walk(ast, rootScope);

    assert.deepEqual(
        unknownRefs,
        [],
        `${label}: found undeclared free identifier(s): ${unknownRefs.slice(0, 10).join(', ')}`
    );
    assert.deepEqual(
        undeclaredTypeof,
        [],
        `${label}: found undeclared typeof probe(s) (dead guard risk): ${undeclaredTypeof.slice(0, 10).join(', ')}`
    );
    assert.deepEqual(
        duplicateFunctions,
        [],
        `${label}: found duplicate function declaration(s) in same scope: ${duplicateFunctions.slice(0, 10).join(', ')}`
    );

    return Buffer.byteLength(bundle, 'utf8');
}

function lintStylesheet(fileName, src) {
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
    const lines = stripped.split(/\r?\n/);

    let inColorMixSupports = 0;
    let braceDepth = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const loc = `${fileName}:${i + 1}`;

        assert.equal(
            /--streamflix-accent\b/.test(line),
            false,
            `${loc}: forbidden --streamflix-accent token (use --bfx-accent / --streamflix-red)`
        );
        assert.equal(
            /:hover\s*:\s*not\s*\(\s*:focus-visible\s*\)/.test(line),
            false,
            `${loc}: forbidden :hover:not(:focus-visible) selector (breaks Chromium 83 / QtWebEngine)`
        );
        assert.equal(
            /:not\s*\([^)]*,[^)]*\)/.test(line),
            false,
            `${loc}: forbidden CSS4 :not(a, b) list (chain CSS3 :not(a):not(b))`
        );
        assert.equal(
            /url\(\s*['"]?https?:\/\//i.test(line),
            false,
            `${loc}: forbidden external HTTP(S) url() in CSS`
        );

        if (/@supports\b.*color-mix/i.test(line)) {
            inColorMixSupports = braceDepth + 1;
        }
        for (const ch of line) {
            if (ch === '{') {
                braceDepth++;
            } else if (ch === '}') {
                if (inColorMixSupports && braceDepth === inColorMixSupports) {
                    inColorMixSupports = 0;
                }
                braceDepth--;
            }
        }
        if (/color-mix\(/i.test(line) && !/@supports\b/i.test(line) && !inColorMixSupports) {
            assert.fail(`${loc}: unguarded color-mix() outside @supports block`);
        }
    }

    const blocks = stripped.split('{');
    let lineNo = 1;
    for (let b = 0; b < blocks.length - 1; b++) {
        const chunk = blocks[b];
        const selector = chunk.split('}').pop();
        const selLine = lineNo + chunk.slice(0, chunk.length - selector.length).split('\n').length - 1;
        lineNo += chunk.split('\n').length - 1;

        if (selector.includes(':hover') && selector.includes(':focus-visible') && selector.includes(',')) {
            assert.fail(`${fileName}:${selLine}: do not combine :hover and :focus-visible in a comma selector list`);
        }
        if (selector.includes(':has(') && selector.includes(',')) {
            const siblings = selector.split(',');
            if (siblings.some((s) => s.includes(':has(')) && siblings.some((s) => !s.includes(':has('))) {
                assert.fail(`${fileName}:${selLine}: do not mix :has(...) with standard selectors in the same rule`);
            }
        }
    }
}

export function runStaticRegressionGuards() {
    // 1. CSS ordering invariant: 09b-livetv-fallbacks-and-safeguards.css MUST remain last alphabetically.
    assert.equal(
        cssFiles[cssFiles.length - 1],
        '09b-livetv-fallbacks-and-safeguards.css',
        '09b-livetv-fallbacks-and-safeguards.css must remain the final stylesheet alphabetically'
    );

    // 2. Legacy CSS3, token, zero-CDN, and drawer-spacing lint across all client & admin stylesheets.
    let totalCssBytes = 0;
    for (const file of cssFiles) {
        const src = fs.readFileSync(path.join(cssDir, file), 'utf8');
        totalCssBytes += Buffer.byteLength(src, 'utf8');
        lintStylesheet(file, src);
    }
    lintStylesheet('configPage.css', fs.readFileSync(configCssPath, 'utf8'));

    const css08c = fs.readFileSync(path.join(cssDir, '08c-admin-dashboard-theme.css'), 'utf8');
    assert.match(
        css08c,
        /\.MuiListItemButton-root\[href="#\/"\]\s+\.MuiListItemIcon-root[\s\S]{0,180}min-width:\s*56px\s*!important;/,
        '08c-admin-dashboard-theme.css must keep 56px min-width on dashboard sidebar header logo icon'
    );

    // 3. UI minimalism & anti-duplication structural contracts.
    const js06a = fs.readFileSync(path.join(jsDir, '06a-header-brand-and-account-menu.js'), 'utf8');
    const dropdownIdx = js06a.indexOf('streamflix-account-dropdown');
    assert.ok(dropdownIdx !== -1, 'Expected streamflix-account-dropdown builder in 06a');
    for (const forbiddenLabel of ['Watch Stats & Year in Review', 'Offline Downloads', 'Notifications Center']) {
        assert.equal(
            js06a.includes(forbiddenLabel),
            false,
            `Account Menu module 06a must not contain secondary utility "${forbiddenLabel}" (belongs in Settings)`
        );
    }

    const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
    assert.equal(
        js11.includes('Find Subtitles'),
        false,
        '11-media-detail-modal.js must not duplicate an inline "Find Subtitles" button (lives in More menu)'
    );

    // v1.0.4 UI audit regression locks (hero trailer pause on account menu, mobile reader header fit,
    // notifications pill wrapping + close button, mini-player fallback + nowPlayingBar suppression, desktop header clearance)
    const js09c = fs.readFileSync(path.join(jsDir, '09c-hero-billboard-and-trailers.js'), 'utf8');
    assert.match(js09c, /state\.accountDropdownOpen\s*\|\|\s*document\.getElementById\('streamflix-account-dropdown'\)/, '09c heroHardPaused must pause hero trailer when account menu is open');
    assert.match(js06a, /toggleAccountDropdown\(\)[\s\S]{0,420}stopHeroVideoPreview\(false\);/, '06a toggleAccountDropdown must stop hero video preview');
    const css08e = fs.readFileSync(path.join(cssDir, '08e-discovery-social.css'), 'utf8');
    assert.match(css08e, /\.bfx-notif-tabs\s*\{[\s\S]{0,120}flex-wrap:\s*wrap;/, '08e .bfx-notif-tabs must wrap filter pills on mobile');
    const js12e = fs.readFileSync(path.join(jsDir, '12e-discovery-social-and-downloads.js'), 'utf8');
    assert.ok(js12e.includes('id="bfx-notif-close"') && js12e.includes('id="bfx-dl-close"'), '12e Notifications and Downloads modals must include explicit close buttons');
    const css08d = fs.readFileSync(path.join(cssDir, '08d-media-hubs-and-readers.css'), 'utf8');
    assert.match(css08d, /body\.bfx-active\.bfx-has-miniplayer\s+\.nowPlayingBar[\s\S]{0,120}display:\s*none\s*!important;/, '08d must hide redundant native .nowPlayingBar while StreamFlix mini-player is active');
    assert.match(css08c, /body\.bfx-active\.bfx-dashboard-theme\s+header\.MuiAppBar-root\s+\.MuiToolbar-root\s*\{[\s\S]{0,160}padding-right:\s*224px\s*!important;/, '08c must reserve desktop right clearance on dashboard toolbar so native buttons do not collide behind profile pill');
    const js07b = fs.readFileSync(path.join(jsDir, '07b-video-player-drawers-and-skip.js'), 'utf8');
    assert.match(js07b, /isEpisodeItem\s*\?\s*apiFetch\('\/Episode\/'/, '07b must only query /Episode/{id}/IntroSkipper* endpoints for Episode items');

    // v1.0.4 Batch 2 guards: conditional Music/Photos nav tabs, 09d/12e explicit modal close buttons,
    // guarded cover/backdrop img tags, and non-nested role="group" on playable music cards.
    const js09a = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
    assert.ok(js09a.includes("id: 'music'") && js09a.includes("id: 'photos'"), '09a must wire conditional Music and Photos nav tabs');
    const js09d = fs.readFileSync(path.join(jsDir, '09d-media-hubs-and-readers.js'), 'utf8');
    for (const closeId of ['id="bfx-al-close"', 'id="bfx-ar-close"', 'id="bfx-pl-close"', 'id="bfx-pld-close"']) {
        assert.ok(js09d.includes(closeId), `09d media-hub modals must include explicit close button (${closeId})`);
    }
    assert.ok(js12e.includes('id="bfx-rec-close"'), '12e Recommend to Profile modal must include explicit close button');
    assert.equal(
        /\bitem\.AlbumId\s*\?\s*buildItemImageUrl\(/.test(js09d) || /\bit\.AlbumId\s*\?\s*buildItemImageUrl\(/.test(js09d),
        false,
        '09d must guard AlbumId Primary image fetches with AlbumPrimaryImageTag to prevent 404s'
    );
    const js08b = fs.readFileSync(path.join(jsDir, '08b-search-and-hub-cards.js'), 'utf8');
    assert.match(js08b, /backdropUrl\s*\?\s*'    <img class="streamflix-wide-img"/, '08b buildWideCardHtml must guard <img class="streamflix-wide-img"> against empty backdropUrl');
    assert.ok(js08b.includes('function buildCardFallbackHtml('), '08b must provide stylized buildCardFallbackHtml for artwork-less cards');

    // Issues #68-#71 regression guards: detail dialog ARIA/focus-trap/select labels, hero dot 24px target,
    // Back button history entry on non-route detail pop-ups, and prefers-reduced-motion hero/hover autoplay suppression.
    assert.ok(
        js11.includes("detailDialogEl.setAttribute('role', 'dialog')")
        && js11.includes("detailDialogEl.setAttribute('aria-modal', 'true')")
        && js11.includes('id="streamflix-modal-audio-select" aria-label="Audio"')
        && js11.includes('id="streamflix-modal-sub-select" aria-label="Subtitles"'),
        '11-media-detail-modal.js must set dialog ARIA attributes and accessible labels on Audio/Subtitles selects (#68)'
    );
    assert.ok(
        js11.includes('function getDetailDialogFocusables()')
        && js11.includes('function isInsideDetailFocusScope(el)')
        && js11.includes("if (ev.key === 'Tab' && detailDialogEl && isTopModalBackdrop(modalBackdrop))"),
        '11-media-detail-modal.js must trap Tab focus inside the active detail dialog and portaled More menu (#68)'
    );
    assert.ok(
        js11.includes("window.addEventListener('popstate', onPopState)")
        && js11.includes('streamflixModal')
        && /function onPopState\(\)\s*\{\s*if \(!isTopModalBackdrop\(modalBackdrop\)\)/.test(js11),
        '11-media-detail-modal.js must manage a history entry so browser/phone Back closes one modal layer at a time (#70)'
    );
    const css03a = fs.readFileSync(path.join(cssDir, '03a-header-and-account-menu.css'), 'utf8');
    assert.match(
        css03a,
        /\.streamflix-hero-dot\s*\{[\s\S]{0,220}overflow:\s*visible;/,
        '03a .streamflix-hero-dot must use overflow: visible so its 24px ::before hit target is not clipped (#69)'
    );
    const js08a = fs.readFileSync(path.join(jsDir, '08a-playback-and-hub-data.js'), 'utf8');
    assert.match(
        js08a,
        /function getHeroIntervalMs\(\)\s*\{\s*if\s*\([^)]*prefersReducedMotion\(\)\)/,
        '08a getHeroIntervalMs must return 0 under prefers-reduced-motion (#71)'
    );
    assert.match(
        js09c,
        /function canAutoplayHeroVideoPreview\(\)\s*\{\s*if\s*\([^)]*prefersReducedMotion\(\)\)/,
        '09c canAutoplayHeroVideoPreview must return false under prefers-reduced-motion (#71)'
    );
    const js10 = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
    assert.match(
        js10,
        /function canAutoplayHoverCardVideo\(\)\s*\{\s*if\s*\([^)]*prefersReducedMotion\(\)\)/,
        '10 canAutoplayHoverCardVideo must return false under prefers-reduced-motion (#71)'
    );

    // v1.0.4 final polish guards: compact Account Menu, slimmer nav without red active bar, genre span spacing,
    // top spec strip corner rounding, native player Audio/Subtitles/Settings restoration, #/video brand cleanup,
    // PlaybackInfo track injection, and trampoline exit recovery.
    assert.match(css03a, /\.bfx-dd-profiles\s*\{[\s\S]{0,160}display:\s*flex;\s*flex-wrap:\s*nowrap;/, '03a .bfx-dd-profiles must stay on a single horizontal row');
    assert.ok(js06a.includes('bfx-dd-client-duo'), '06a must pair Client Settings and Switch Server in a compact duo row when both are shown');
    const css04 = fs.readFileSync(path.join(cssDir, '04-hover-preview-and-player-osd.css'), 'utf8');
    assert.doesNotMatch(css04, /\.streamflix-pill\.active\s*\{\s*box-shadow:\s*inset 0 -2px 0/, '04 CSS must not draw a thick red bottom border on .streamflix-pill.active');
    assert.match(js09c, /genres\.map\(function \(g\) \{ return '<span>' \+ escapeHtml\(g\) \+ '<\/span>'; \}\)\.join\('<i aria-hidden="true"><\/i>'\)/, '09c hero genres must wrap each label in <span> for Chromium 83 flex-gap spacing');
    const css08f = fs.readFileSync(path.join(cssDir, '08f-poster-media-badges.css'), 'utf8');
    assert.match(css08f, /\.bfx-spec-strip\s*\{[\s\S]{0,360}border-top-left-radius:\s*inherit;\s*border-top-right-radius:\s*inherit;/, '08f .bfx-spec-strip must inherit top corner radii so bars clip cleanly inside rounded posters');
    const js07a = fs.readFileSync(path.join(jsDir, '07a-video-player-osd-core.js'), 'utf8');
    assert.doesNotMatch(js07a, /bfx-unified-tracks|streamflix-osd-tracks-btn|streamflix-osd-extras-btn/, '07a must keep Jellyfin native Audio/Subtitles/Settings controls visible');
    assert.match(js06a, /if \(isVideoPlayerActive\(\)\) \{\s*var osdTitles = document\.querySelectorAll\([^\n]+\);\s*for \(var z = 0; z < osdTitles\.length; z\+\+\) \{\s*unmarkCornerBrandElement\(osdTitles\[z\]\);/, '06a replaceToolbarLogoInPlace must unmark all corner brand elements (including MUI toolbar) on #/video');
    const js02 = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
    assert.ok(js02.includes('function applyPendingLaunchTracksToPlaybackInfo('), '02 must inject explicit Detail Modal tracks into POST /Items/{id}/PlaybackInfo');
    assert.ok(js02.includes('function markPlaybackInfoDispatched(') && js02.includes('function deleteSearchParamCI('), '02 must track PlaybackInfo dispatch timestamps and delete track query params case-insensitively');
    assert.ok(js02.includes('input instanceof Request') && js02.includes('new Request(pbRes.url, input)'), '02 fetch interceptor must rewrite Request objects for PlaybackInfo track injection');
    assert.ok(js08a.includes('state.playLaunchSeq') && js08a.includes('function hasPlaybackInfoAlreadyDispatchedForLaunch('), '08a must sequence launches with playLaunchSeq and suppress duplicate fallbacks once PlaybackInfo fires');
    assert.ok(js08a.includes('state.trampolineDetailLaunch') && js08a.includes('function recoverFromFailedTrampoline('), '08a must guard trampoline launches with failure recovery and post-playback exit return');
    assert.ok(js07b.includes('state.trampolineDetailLaunch'), '07b teardownVideoOsd must return cleanly from hidden detail trampolines');
    assert.doesNotMatch(js07a, /store\.bySeries\[sKey\]/, '07a maybeApplyRememberedSeriesTracks must not silently force stale invisible bySeries overrides');
    assert.match(js07a, /var streams = getOsdMediaStreams\(\);\s*if \(!streams\.length\) \{/, '07a syncOsdActiveTracksFromInfo must defer locking tracksItemId and consuming pendingLaunchTracks until MediaStreams load');
    const css01 = fs.readFileSync(path.join(cssDir, '01-base-and-native-detail.css'), 'utf8');
    assert.ok(css01.includes('body.streamflix-in-video-player .MuiToolbar-root a[href="#/home"]'), '01 CSS must keep stock corner brand links hidden during #/video playback');
    const configHtml = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Configuration', 'configPage.html'), 'utf8');
    assert.ok(!configHtml.includes('id="EnablePlayerExtras"'), 'configPage.html must not expose dead #EnablePlayerExtras toggle after native OSD restoration');

    // v1.1.0 Multi-Version / Edition Picker regression guards: pure ES5 formatter, Detail Modal Version pill (2+ sources only),
    // PlaybackInfo MediaSourceId injection, active-edition OSD MediaStreams lookup, and drawer-only player version switching.
    assert.ok(
        js08b.includes('function getItemPlayableMediaSources(')
        && js08b.includes('function formatMediaSourceEditionLabel(')
        && js08b.includes('function buildMediaSourceDisplayList('),
        '08b must provide getItemPlayableMediaSources, formatMediaSourceEditionLabel, and buildMediaSourceDisplayList'
    );
    assert.ok(
        js11.includes('id="streamflix-modal-version-select" aria-label="Version"')
        && js11.includes('var hasMultiVersion = playableSources.length >= 2;')
        && js11.includes('id="streamflix-modal-runtime"'),
        '11-media-detail-modal.js must gate #streamflix-modal-version-select (aria-label="Version") behind 2+ MediaSources and refresh runtime'
    );
    assert.ok(
        js02.includes("deleteSearchParamCI(u.searchParams, 'mediasourceid')")
        && js02.includes("u.searchParams.set('MediaSourceId', pending.mediaSourceId)")
        && js02.includes('parsed.MediaSourceId = pending.mediaSourceId'),
        '02 must inject pendingLaunchTracks.mediaSourceId into PlaybackInfo query params and JSON body'
    );
    assert.ok(
        js08a.includes('pmOpts.mediaSourceId = launchMediaSourceId')
        && js08a.includes('mediaSourceId: hasLaunchMediaSource ? launchMediaSourceId : null'),
        '08a playItemImmediately must pass mediaSourceId to playbackManager.play and pendingLaunchTracks'
    );
    assert.ok(
        js07a.includes('function getOsdActiveMediaSource(')
        && js07a.includes('var activeMs = getOsdActiveMediaSource(it);')
        && js07a.includes('function switchOsdMediaSource('),
        '07a must resolve currently playing MediaSource in getOsdMediaStreams and support guarded switchOsdMediaSource'
    );
    assert.ok(
        js07b.includes('function renderVersionsView()')
        && js07b.includes('var hasVersions = versions.length >= 2;'),
        '07b must place player version switching inside the existing drawer only when 2+ MediaSources exist'
    );

    // 4. Acorn strict ES5 AST scope, undefined-identifier, dead-typeof, and duplicate-function checks.
    const acornMarker = path.join(rootDir, 'node_modules', 'acorn', 'package.json');
    let totalJsBytes = 0;
    let astStatus = 'skipped (acorn not installed)';
    if (fs.existsSync(acornMarker)) {
        const acorn = require('acorn');
        totalJsBytes = analyzeBundleScopes(acorn, jsDir, jsFiles, 'Web/js');
        analyzeBundleScopes(acorn, configJsDir, configJsFiles, 'Configuration/js');
        astStatus = 'Acorn ES5 AST scope + typeof + duplicate-fn verified';
    } else {
        for (const file of jsFiles) {
            totalJsBytes += fs.statSync(path.join(jsDir, file)).size;
        }
    }

    const jsKb = (totalJsBytes / 1024).toFixed(1);
    const cssKb = (totalCssBytes / 1024).toFixed(1);
    console.log(`[PASS] Static regression guards (${astStatus}; ${jsFiles.length} JS=${jsKb} KB, ${cssFiles.length} CSS=${cssKb} KB)`);
}
