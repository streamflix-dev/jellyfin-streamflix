import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const rootDir = process.cwd();
const jsDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Web', 'js');
const cssDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Web', 'css');
const configDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Configuration');
const configHtmlPath = path.join(configDir, 'configPage.html');
const configCssPath = path.join(configDir, 'configPage.css');
const configJsPath = path.join(configDir, 'configPage.js');

// 1. Verify all JS modules concatenate in exact Ordinal order & parse with zero syntax errors
const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
assert.ok(jsFiles.length >= 14, 'Expected all StreamFlix JS modules in Web/js');
assert.equal(jsFiles[0], '01-core-state-and-api.js', 'First JS module must be 01-core-state-and-api.js (opens IIFE)');
assert.equal(jsFiles[jsFiles.length - 1], '14-bootstrap-and-dpad-nav.js', 'Last JS module must be 14-bootstrap-and-dpad-nav.js (closes IIFE)');

const combinedJs = jsFiles
    .map((f) => `/* === ${f} === */\n` + fs.readFileSync(path.join(jsDir, f), 'utf8'))
    .join('\n');

new vm.Script(combinedJs, { filename: 'streamflix-bundle.js' });
console.log(`[PASS] JS bundle syntax check passed (${jsFiles.length} modules, ${Math.round(combinedJs.length / 1024)} KB)`);

// 2. Verify modular configPage.html + configPage.css + configPage.js assemble & parse cleanly
const configShellHtml = fs.readFileSync(configHtmlPath, 'utf8');
const configCss = fs.readFileSync(configCssPath, 'utf8');
const configJs = fs.readFileSync(configJsPath, 'utf8');
assert.match(configShellHtml, /\/\*__STREAMFLIX_CONFIG_CSS__\*\//, 'configPage.html must contain CSS assembly placeholder');
assert.match(configShellHtml, /\/\*__STREAMFLIX_CONFIG_JS__\*\//, 'configPage.html must contain JS assembly placeholder');
const configHtml = configShellHtml
    .replace('/*__STREAMFLIX_CONFIG_CSS__*/', () => configCss)
    .replace('/*__STREAMFLIX_CONFIG_JS__*/', () => configJs);
new vm.Script(configJs, { filename: 'configPage.js' });
{
    const rawAdminCss = configCss.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal((rawAdminCss.match(/\{/g) || []).length, (rawAdminCss.match(/\}/g) || []).length, 'Unbalanced braces in configPage.css');
}
{
    const objRelDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'obj', 'Release');
    if (fs.existsSync(objRelDir)) {
        // Every built TFM must have produced the assembled config page (a missing file must fail, not silently skip)
        const tfms = fs.readdirSync(objRelDir).filter((d) => fs.existsSync(path.join(objRelDir, d, 'Jellyfin.Plugin.StreamFlix.dll')));
        for (const tfm of tfms) {
            const assembledPath = path.join(objRelDir, tfm, 'configPage.assembled.html');
            assert.ok(fs.existsSync(assembledPath), `${tfm} build output is missing configPage.assembled.html`);
            const assembled = fs.readFileSync(assembledPath, 'utf8');
            assert.doesNotMatch(assembled, /\/\*__STREAMFLIX_CONFIG_(?:CSS|JS)__\*\//, `${tfm} configPage.assembled.html still has unreplaced placeholders`);
            const scriptOpenTag = '<script type="text/javascript">';
            const openIdx = assembled.indexOf(scriptOpenTag);
            const jsStart = openIdx + scriptOpenTag.length;
            const jsEnd = openIdx >= 0 ? assembled.indexOf('</script>', jsStart) : -1;
            assert.ok(jsEnd >= 0, `${tfm} configPage.assembled.html is missing its <script> block`);
            const assembledJs = assembled.slice(jsStart, jsEnd);
            assert.equal(assembledJs.replace(/\r\n/g, '\n'), configJs.replace(/\r\n/g, '\n'), `${tfm} assembled configPage.js drifted from source (backslash or semicolon corruption)`);
            new vm.Script(assembledJs, { filename: `configPage.assembled.${tfm}.js` });
        }
    }
}
console.log('[PASS] Modular configPage.html + configPage.css + configPage.js syntax & brace checks passed');

// 3. Verify CSS bundle balanced braces & zero external third-party URLs (SEC-05)
const cssFiles = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).sort();
for (const cf of cssFiles) {
    const fullCss = fs.readFileSync(path.join(cssDir, cf), 'utf8');
    const raw = fullCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const opens = (raw.match(/\{/g) || []).length;
    const closes = (raw.match(/\}/g) || []).length;
    assert.equal(opens, closes, `Unbalanced CSS braces in ${cf}: {=${opens}, }=${closes}`);
    assert.doesNotMatch(raw, /url\(\s*['"]?https?:\/\//i, `${cf} must not reference external third-party HTTP(S) font/image URLs (SEC-05)`);
}
console.log(`[PASS] CSS brace balance & zero-external-CDN check passed (${cssFiles.length} stylesheets)`);

// 4. Verify Per-Tab Profile Isolation + BroadcastChannel Sign-Out + Error Code Mapping + Bedtime Wrap Math
function makeStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
        setItem: (k, v) => map.set(String(k), String(v)),
        removeItem: (k) => map.delete(String(k)),
        clear: () => map.clear(),
    };
}

const sharedLocalStorage = makeStorage();
const channels = new Set();

class MockBroadcastChannel {
    constructor(name) {
        this.name = name;
        this.onmessage = null;
        channels.add(this);
    }
    postMessage(data) {
        for (const ch of channels) {
            if (ch !== this && ch.name === this.name && typeof ch.onmessage === 'function') {
                ch.onmessage({ data: structuredClone(data) });
            }
        }
    }
    close() {
        channels.delete(this);
    }
}

function createDomStub() {
    const elementsById = new Map();
    const makeEl = (tag = 'div') => {
        const attrs = new Map();
        const classes = new Set();
        const el = {
            nodeType: 1,
            tagName: String(tag).toUpperCase(),
            id: '',
            className: '',
            innerHTML: '',
            textContent: '',
            value: '',
            style: {
                setProperty() {},
                removeProperty() {},
            },
            children: [],
            childNodes: [],
            parentNode: null,
            classList: {
                add: (...c) => c.forEach((x) => classes.add(x)),
                remove: (...c) => c.forEach((x) => classes.delete(x)),
                toggle: (x, force) => {
                    const next = force === undefined ? !classes.has(x) : Boolean(force);
                    if (next) classes.add(x);
                    else classes.delete(x);
                    return next;
                },
                contains: (x) => classes.has(x),
            },
            setAttribute(k, v) {
                attrs.set(k, String(v));
                if (k === 'id') {
                    this.id = String(v);
                    elementsById.set(this.id, this);
                }
            },
            getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
            removeAttribute: (k) => attrs.delete(k),
            hasAttribute: (k) => attrs.has(k),
            appendChild(child) {
                if (child) {
                    child.parentNode = this;
                    this.children.push(child);
                    if (child.id) elementsById.set(child.id, child);
                }
                return child;
            },
            removeChild(child) {
                if (child && child.id) elementsById.delete(child.id);
                if (child) child.parentNode = null;
                this.children = this.children.filter((x) => x !== child);
                return child;
            },
            insertBefore(child) {
                return this.appendChild(child);
            },
            insertAdjacentHTML() {},
            insertAdjacentElement() {},
            addEventListener() {},
            removeEventListener() {},
            querySelector: () => null,
            querySelectorAll: () => [],
            closest: () => null,
            getBoundingClientRect: () => ({ top: 0, left: 1200, right: 1280, width: 80, height: 40 }),
            focus() {},
        };
        return el;
    };
    const body = makeEl('body');
    const head = makeEl('head');
    const docEl = makeEl('html');
    return {
        documentElement: docEl,
        head,
        body,
        readyState: 'complete',
        hidden: false,
        title: 'StreamFlix',
        createElement: (t) => makeEl(t),
        getElementById: (id) => elementsById.get(id) || null,
        querySelector: (sel) => {
            if (sel && sel.startsWith('#') && !sel.includes(' ') && !sel.includes(':')) {
                return elementsById.get(sel.slice(1)) || null;
            }
            return null;
        },
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
        createTreeWalker: () => ({ nextNode: () => null }),
    };
}

function bootSimulatedTab(initialSessionProfile, mockConfigResponse) {
    const tabSession = makeStorage();
    if (initialSessionProfile) {
        tabSession.setItem('streamflix_tab_profile_v1', JSON.stringify(initialSessionProfile));
    }
    const document = createDomStub();
    const timers = [];
    const windowObj = {
        location: {
            origin: 'https://media.example.com',
            pathname: '/web/index.html',
            hash: '#/home',
            search: '',
            assign() {},
            reload() {},
            replace() {},
        },
        history: { length: 1, replaceState() {}, back() {} },
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', clipboard: { writeText: async () => {} } },
        document,
        localStorage: sharedLocalStorage,
        sessionStorage: tabSession,
        BroadcastChannel: MockBroadcastChannel,
        URL,
        URLSearchParams,
        Headers,
        Response,
        AbortController,
        MutationObserver: class { observe() {} disconnect() {} },
        CustomEvent: class { constructor(type) { this.type = type; } },
        Image: class { set src(_) { if (this.onload) this.onload(); } },
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        requestAnimationFrame: (fn) => { fn(); return 1; },
        setTimeout: (fn) => { timers.push(fn); return timers.length; },
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {},
        addEventListener() {},
        scrollTo() {},
        innerWidth: 1440,
        innerHeight: 900,
        fetch: async (url) => {
            const u = String(url);
            if (u.includes('/StreamFlix/PublicConfig')) {
                return new Response(JSON.stringify(mockConfigResponse), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            if (u.includes('/StreamFlix/Seerr/Search')) {
                return new Response(JSON.stringify({ code: 'seerr_timeout', errorCode: 'SF-SEERR-403', message: 'Seerr timed out.' }), {
                    status: 504,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return new Response(JSON.stringify({ Items: [] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        },
    };
    windowObj.window = windowObj;
    windowObj.self = windowObj;
    const ctx = vm.createContext(windowObj);
    vm.runInContext(combinedJs, ctx);
    return { windowObj, tabSession, document };
}

const baseMockConfig = {
    version: '0.9.8.1',
    assetVersion: '0.9.8.1',
    serverId: 'srv1',
    serverName: 'StreamFlix',
    customAccentColor: '#8B5CF6',
    enableStreamFlixUi: true,
    hasAccess: true,
    isAdmin: true,
    profiles: [
        { id: 'prof_owner', name: 'Owner', isAdmin: true, isOwner: true, jellyfinUserId: '11111111111111111111111111111111' },
        { id: 'prof_kids', name: 'Kids', isKids: true, bedtimeStart: '20:30', bedtimeEnd: '06:30', jellyfinUserId: '22222222222222222222222222222222' },
    ],
};

sharedLocalStorage.setItem('streamflix_session_v7', JSON.stringify({
    token: 'signed.household.token',
    email: 'family@example.com',
    authKind: 'google',
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
}));

const tabA = bootSimulatedTab(
    { id: 'prof_owner', name: 'Owner', isAdmin: true, jellyfinUserId: '11111111111111111111111111111111', accessToken: 'tok_owner' },
    baseMockConfig
);
const tabB = bootSimulatedTab(
    { id: 'prof_kids', name: 'Kids', isKids: true, jellyfinUserId: '22222222222222222222222222222222', accessToken: 'tok_kids' },
    baseMockConfig
);

await new Promise((r) => setTimeout(r, 30));

// Verify Tab A and Tab B maintain isolated per-tab profiles in sessionStorage
assert.equal(JSON.parse(tabA.tabSession.getItem('streamflix_tab_profile_v1')).id, 'prof_owner');
assert.equal(JSON.parse(tabB.tabSession.getItem('streamflix_tab_profile_v1')).id, 'prof_kids');
console.log('[PASS] Per-tab sessionStorage profile isolation verified');

// Verify explicit Manage Profiles overlay enters PICKER_OVERLAY phase and stays open across config refresh
await tabA.windowObj.__STREAMFLIX_OPEN_PROFILE_PICKER__(true);
tabA.windowObj.__STREAMFLIX_REFRESH_CONFIG__();
await new Promise((r) => setTimeout(r, 20));
assert.ok(tabA.document.getElementById('streamflix-overlay-root'), 'Manage Profiles overlay must stay mounted across background config refresh');
console.log('[PASS] Manage Profiles overlay stability across background refreshes verified');

// Verify BroadcastChannel sign-out clears household session across both tabs
tabA.windowObj.__STREAMFLIX_SIGN_OUT_LOCAL__(true);
// Trigger real broadcast via BroadcastChannel
const testSender = new MockBroadcastChannel('streamflix_auth_bus_v1');
testSender.postMessage({ type: 'auth_signout', sender: 'external_tab' });
assert.equal(tabB.tabSession.getItem('streamflix_tab_profile_v1'), null, 'Tab B profile must clear on household BroadcastChannel sign-out');
testSender.close();
console.log('[PASS] Multi-tab BroadcastChannel sign-out sync verified');

// Verify poster card uniform height CSS invariants & hover preview image hydration
const css03 = fs.readFileSync(path.join(cssDir, '03-header-hero-and-hub-cards.css'), 'utf8');
const css05 = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
assert.match(css03, /\.streamflix-poster-img[\s\S]*?position:\s*absolute;/, 'Poster images must be out-of-flow (position: absolute) so varying image ratios never alter card height');
assert.match(css03, /\.streamflix-grid\s*\{[\s\S]*?align-items:\s*start;/, 'Poster grids must enforce align-items: start');
assert.match(css03, /\.streamflix-grid\s+\.streamflix-poster-card\s*\{[\s\S]*?min-width:\s*0;/, 'Grid poster cards must enforce min-width: 0 so long titles cannot widen/lengthen columns');
assert.match(css05, /\.streamflix-carousel-track\s*>\s*\.streamflix-poster-card/, 'Phone/TV fixed card widths must be scoped to carousel tracks');
assert.match(combinedJs, /img\[data-bfx-img="pv"\]/, 'Hover preview images (data-bfx-img="pv") must be hydrated by Strict-CSP image loader');
console.log('[PASS] Uniform poster grid height & hover preview artwork invariants verified');

// Verify per-profile Guest Pass permission helper & admin Manage Media detail modal hooks
assert.match(combinedJs, /function\s+canActiveProfileManageGuestPasses\s*\(/, 'Per-profile Guest Pass permission helper must be present');
assert.match(combinedJs, /function\s+isActiveProfileAdmin\s*\(/, 'Active profile admin check must be present');
assert.match(combinedJs, /function\s+canManageMediaItems\s*\(/, 'Admin Manage Media permission check must be present');
assert.match(combinedJs, /streamflix-modal-manage-btn/, 'Admin Manage Media modal entry point must be wired');
console.log('[PASS] Per-profile Guest Pass permissions & Manage Media tools invariants verified');

// Verify v0.9.8.3 CSS scoping, clean UI teardown, JMP guard, active-profile admin gating & direct download buttons
const css01 = fs.readFileSync(path.join(cssDir, '01-base-and-native-detail.css'), 'utf8');
assert.match(css01, /body\.bfx-active\s+div#itemDetailPage:not\(\.hide\)/, '#itemDetailPage override must be scoped to body.bfx-active and :not(.hide)');
assert.match(css01, /body\.bfx-active\s+\.headerUserButton/, 'Native header button hiding must be scoped to body.bfx-active');
assert.match(combinedJs, /function\s+teardownStreamFlixUi\s*\(/, 'Clean UI teardown helper must be present');
assert.match(combinedJs, /function\s+isJellyfinMediaPlayerApp\s*\(/, 'Jellyfin Media Player mpv player preservation helper must be present');
assert.match(combinedJs, /function\s+isProfileManagementAdmin\s*\(/, 'Active-profile admin gate must be present');
assert.match(combinedJs, /function\s+supportsNativePhoneDownload\s*\(/, 'Phone-only NativeShell download gate must be present');
assert.match(combinedJs, /function\s+triggerDirectMediaDownload\s*\(/, 'NativeShell download dispatcher must be present');
assert.match(combinedJs, /\/Download\?ApiKey=/, 'Download URLs must use native ?ApiKey= query parameter');
assert.match(combinedJs, /ns\.downloadFiles\(\[payload\]\)/, 'Must invoke NativeShell.downloadFiles when supported');
assert.match(combinedJs, /ns\.downloadFile\(payload\)/, 'Must invoke NativeShell.downloadFile when supported');
assert.doesNotMatch(combinedJs, /\.download\s*=\s*['"]/, 'Must never start a raw <a download> browser file download');
assert.match(combinedJs, /streamflix-modal-download-btn/, 'Detail modal Download button must be wired');
assert.match(combinedJs, /data-ep-download-id/, 'Per-episode Download button must be wired');
console.log('[PASS] Clean UI teardown, JMP mpv support, active-admin scoping & native phone-only NativeShell downloads verified');

// Verify v0.9.8.7 QtWebEngine / Chromium 83+ CSS fallbacks & JMP system-browser SSO relay
const css02 = fs.readFileSync(path.join(cssDir, '02-modals-gate-and-profiles.css'), 'utf8');
assert.match(css02, /body\.bfx-active:not\(\.bfx-native-phone-download\)\s+#streamflix-modal-download-btn/, 'CSS must hide download buttons outside native phone apps');
assert.match(css02, /#streamflix-overlay-root\s*\{[\s\S]*?top:\s*0;[\s\S]*?left:\s*0;/, '#streamflix-overlay-root must include explicit top/right/bottom/left fallbacks for QtWebEngine');
assert.match(css02, /@supports\s+not\s*\(aspect-ratio:\s*1\s*\/\s*1\)/, 'Card aspect-ratio fallback block must be present for Chromium < 88 / QtWebEngine');
assert.match(combinedJs, /function\s+canOpenExternalSystemBrowser\s*\(/, 'JMP external system-browser SSO detection helper must be present');
assert.match(combinedJs, /\/StreamFlix\/Auth\/GoogleDesktopBegin/, 'Desktop Google OAuth relay begin endpoint must be wired');
assert.match(combinedJs, /\/StreamFlix\/Auth\/GoogleDesktopPoll/, 'Desktop Google OAuth relay poll endpoint must be wired');
assert.match(combinedJs, /\/StreamFlix\/Auth\/DesktopLaunch\?kind=/, 'Single-history DesktopLaunch browser tab opener must be wired for reliable window.close()');
assert.match(combinedJs, /streamflix_desktop_sso_v1/, 'BroadcastChannel auto-close notification for DesktopLaunch tab must be wired');
assert.match(combinedJs, /\/StreamFlix\/Auth\/TvPair\/Begin/, 'Smart TV Scan-to-Sign-In QR Begin endpoint must be wired');
assert.match(combinedJs, /\/StreamFlix\/Auth\/TvPair\/Poll/, 'Smart TV Scan-to-Sign-In QR Poll endpoint must be wired');
assert.match(combinedJs, /\/StreamFlix\/Auth\/TvPair\/Approve/, 'Smart TV Scan-to-Sign-In QR Approve endpoint must be wired');
assert.match(combinedJs, /keepalive:\s*true/, 'Phone TV QR approval must use keepalive fetch so profile reload never aborts TV unlock');
assert.match(combinedJs, /function\s+parseStoredTvPairCode\s*\(/, 'Pending TV QR pairing code storage parser with TTL must be wired');
assert.match(combinedJs, /function\s+getExactOutroCreditsStartSec\s*\(/, 'Exact-credits Next Episode & Movie Up Next segment detector must be wired');
assert.match(combinedJs, /osdState\.nextMovieRec/, 'Movie credits Up Next recommendation state must be wired');
assert.match(combinedJs, /function\s+completeDesktopBrowserTabClose\s*\(/, 'Auto-closing desktop SSO browser tab helper must be wired');
assert.match(combinedJs, /function\s+checkFlexGapSupport\s*\(/, 'Chromium 83 Flexbox gap runtime feature detection must be wired');
const css09 = fs.readFileSync(path.join(cssDir, '09-kids-and-watch-together.css'), 'utf8');
assert.match(css09, /html\.bfx-no-flex-gap\s+\.streamflix-hero-meta-row\s*>\s*\*\s*\+\s*\*/, 'Chromium 83 Flexbox gap fallback rules must be present');
assert.match(combinedJs, /function\s+openSearchPage\s*\(/, 'Dedicated Search Page opener must be wired');
assert.match(combinedJs, /function\s+closeSearchPage\s*\(/, 'Dedicated Search Page closer must be wired');
assert.match(combinedJs, /function\s+scoreSearchCandidate\s*\(/, 'Smart search relevance scorer must be wired');
assert.match(combinedJs, /streamflix-search-page-input/, 'Dedicated Search Page input must be wired');
assert.match(combinedJs, /is-pv-source/, 'Underlying poster card must be hidden via .is-pv-source while hover preview is expanded');
console.log('[PASS] QtWebEngine CSS fallbacks, Flexbox gap polyfill, auto-closing JMP SSO tab & unified Search UX verified');

// Verify Issue #21 fix: Local LAN / Tailscale profile sign-in prompt stays open across 2.5s lifecycle ticks & config refreshes until auth or manual cancel
{
    sharedLocalStorage.clear();
    const lanSession = makeStorage();
    const lanDoc = createDomStub();
    const lanStage = lanDoc.createElement('div');
    lanStage.setAttribute('id', 'streamflix-stage');
    const lanActions = lanDoc.createElement('div');
    lanActions.setAttribute('id', 'streamflix-gate-actions');
    let cancelBtnClickHandler = null;
    let confirmOkClickHandler = null;

    const origCreateElement = lanDoc.createElement.bind(lanDoc);
    lanDoc.createElement = (tag) => {
        const el = origCreateElement(tag);
        el.querySelector = (sel) => {
            if (sel === '#streamflix-stage') return lanStage;
            if (sel === '#streamflix-gate-actions') return lanActions;
            if (sel === '#streamflix-cancel-explicit-auth-btn' && String(lanActions.innerHTML || '').includes('streamflix-cancel-explicit-auth-btn')) {
                return {
                    addEventListener: (ev, fn) => {
                        if (ev === 'click') cancelBtnClickHandler = fn;
                    },
                };
            }
            return null;
        };
        const modalChild = origCreateElement('div');
        modalChild.querySelector = (sel) => {
            if (sel === '[data-act="ok"]') {
                return {
                    addEventListener: (ev, fn) => {
                        if (ev === 'click') confirmOkClickHandler = fn;
                    },
                    focus() {},
                };
            }
            return { addEventListener() {}, focus() {} };
        };
        el.firstChild = modalChild;
        return el;
    };

    const lanTimers = [];
    const lanIntervals = [];
    const lanMockConfig = {
        version: '0.9.8.9',
        assetVersion: '0.9.8.9',
        serverId: 'srv1',
        serverName: 'StreamFlix',
        enableStreamFlixUi: true,
        enableGoogleSignIn: false,
        googleConfigured: false,
        allowStandardJellyfinLogin: true,
        bypassLoginGateOnLan: true,
        treatTailscaleAsLocalLan: true,
        isLocalLan: true,
        hasAccess: true,
        isAdmin: false,
        profiles: [
            { id: 'prof_owner', name: 'Home', isAdmin: true, isOwner: true, canActivate: false, jellyfinUserId: '11111111111111111111111111111111' },
            { id: 'prof_member', name: 'Living Room', isAdmin: false, isOwner: false, canActivate: true, jellyfinUserId: '33333333333333333333333333333333' },
        ],
    };

    const flushLanTimers = () => {
        while (lanTimers.length > 0) {
            const fn = lanTimers.shift();
            fn();
        }
    };

    const lanWin = {
        location: {
            origin: 'http://100.101.202.42:8096',
            pathname: '/web/index.html',
            hash: '#/home',
            search: '',
            assign() {},
            reload() {},
            replace() {},
        },
        history: { length: 1, replaceState() {}, back() {} },
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', clipboard: { writeText: async () => {} } },
        document: lanDoc,
        localStorage: sharedLocalStorage,
        sessionStorage: lanSession,
        BroadcastChannel: MockBroadcastChannel,
        URL,
        URLSearchParams,
        Headers,
        Response,
        AbortController,
        MutationObserver: class { observe() {} disconnect() {} },
        CustomEvent: class { constructor(type) { this.type = type; } },
        Image: class { set src(_) { if (this.onload) this.onload(); } },
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        requestAnimationFrame: (fn) => { fn(); return 1; },
        setTimeout: (fn) => { lanTimers.push(fn); return lanTimers.length; },
        clearTimeout() {},
        setInterval: (fn) => { lanIntervals.push(fn); return lanIntervals.length; },
        clearInterval() {},
        addEventListener() {},
        scrollTo() {},
        innerWidth: 1440,
        innerHeight: 900,
        fetch: async (url) => {
            if (String(url).includes('/StreamFlix/PublicConfig')) {
                return new Response(JSON.stringify(lanMockConfig), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return new Response(JSON.stringify({ Items: [] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        },
    };
    lanWin.window = lanWin;
    lanWin.self = lanWin;
    vm.runInContext(combinedJs, vm.createContext(lanWin));
    await new Promise((r) => setTimeout(r, 25));
    flushLanTimers();

    assert.equal(lanWin.__STREAMFLIX_GET_APP_PHASE__(), 'PICKER_REQUIRED', 'LAN bypass user with no active profile must start on Who\'s Watching');
    assert.equal(lanStage.getAttribute('data-view'), 'picker');

    // Click admin "Home" profile -> confirm "Go to Sign In"
    await lanWin.__STREAMFLIX_SWITCH_PROFILE__('prof_owner');
    assert.ok(typeof confirmOkClickHandler === 'function', 'Selecting admin profile on LAN without admin auth must prompt to sign in');
    confirmOkClickHandler();
    await new Promise((r) => setTimeout(r, 10));
    flushLanTimers();

    assert.equal(lanWin.__STREAMFLIX_GET_APP_PHASE__(), 'AUTH_REQUIRED', 'Confirming Go to Sign In must enter AUTH_REQUIRED phase');
    assert.equal(lanStage.getAttribute('data-view'), 'auth-standard', 'Sign-In form must be displayed');
    assert.equal(lanSession.getItem('streamflix_pending_profile'), 'prof_owner', 'Pending profile must be preserved while signing in');
    assert.ok(typeof cancelBtnClickHandler === 'function', 'Back to Profiles cancel button must be bound on explicit LAN sign-in');

    // Simulate multiple 2.5s lifecycle ticks + background PublicConfig refreshes ("Wait a few seconds")
    assert.ok(lanIntervals.length >= 1, 'Expected 2.5s safety lifecycle interval to be registered');
    for (let tick = 0; tick < 4; tick++) {
        lanIntervals.forEach((fn) => fn());
        flushLanTimers();
    }
    await lanWin.__STREAMFLIX_REFRESH_CONFIG__();
    lanIntervals.forEach((fn) => fn());
    flushLanTimers();

    assert.equal(lanWin.__STREAMFLIX_GET_APP_PHASE__(), 'AUTH_REQUIRED', 'Sign-In screen must NOT close on 2.5s lifecycle ticks over LAN/Tailscale (#21)');
    assert.equal(lanStage.getAttribute('data-view'), 'auth-standard', 'Sign-In view must remain mounted until auth succeeds or user cancels (#21)');

    // Manual cancel returns cleanly to Profile Picker
    cancelBtnClickHandler();
    flushLanTimers();
    assert.equal(lanWin.__STREAMFLIX_GET_APP_PHASE__(), 'PICKER_REQUIRED', 'Cancelling explicit LAN sign-in must return to Profile Picker');
    assert.equal(lanStage.getAttribute('data-view'), 'picker');
    assert.equal(lanSession.getItem('streamflix_pending_profile'), null, 'Cancelling explicit sign-in must clear pending profile');
    console.log('[PASS] Local LAN / Tailscale explicit profile sign-in stability & cancel flow verified (#21)');
}

// Verify Opt-In Live TV Compatibility (#19) — MUST default to OFF (false) and wire Hub, Search, EPG Guide & Config toggle
{
    assert.match(combinedJs, /enableLiveTv:\s*false/, 'Live TV compatibility must default to false in DEFAULT_CONFIG');
    assert.match(combinedJs, /function\s+isLiveTvEnabledForCurrentProfile\s*\(/, 'Live TV profile/config gate must be present');
    assert.match(combinedJs, /function\s+ensureLiveTvHubDataLoaded\s*\(/, 'Live TV channel/program/recording loader must be present');
    assert.match(combinedJs, /function\s+buildLiveTvHubHtml\s*\(/, 'Native StreamFlix Live TV Hub builder must be present');
    assert.match(combinedJs, /function\s+buildLiveTvCardHtml\s*\(/, '16:9 Live TV channel/program card builder must be present');
    assert.match(configHtml, /id="EnableLiveTv"[^>]*type="checkbox"/, 'Admin config page must expose #EnableLiveTv checkbox');
    assert.doesNotMatch(configHtml, /id="EnableLiveTv"[^>]*checked/, '#EnableLiveTv checkbox must be unchecked (off) by default');
    assert.match(css01, /body\.bfx-active:not\(\.bfx-livetv-route\)\s+\.skinHeader\s+\.headerTabs/, 'Native Jellyfin EPG headerTabs must remain visible on #/livetv');
    console.log('[PASS] Opt-In Live TV compatibility (#19) defaults & UI/EPG hooks verified');
}

// Verify Mobile App Search Page bar & filter pills are never hidden by phone subnav declutter CSS, and mobile Recommended Search rows open the Detail Modal cleanly
{
    const css08 = fs.readFileSync(path.join(cssDir, '08-user-settings-and-mobile-dock.css'), 'utf8');
    assert.match(css08, /\.streamflix-subnav:not\(\.bfx-sp-subnav\):not\(\.is-search-open\)\s+\.streamflix-search-box:not\(:focus-within\):not\(\.has-value\)/, 'Mobile dock subnav search hiding MUST exclude .bfx-sp-subnav');
    assert.match(css08, /\.bfx-search-page\s+\.bfx-sp-bar\s*\{[\s\S]*?display:\s*flex\s*!important;/, 'Mobile Search Page .bfx-sp-bar must enforce display: flex !important');
    assert.match(css05, /\.streamflix-subnav:not\(\.bfx-sp-subnav\):not\(\.is-search-open\)\s+\.streamflix-search-box/, '720px collapsed circle rule MUST exclude .bfx-sp-subnav');
    assert.match(combinedJs, /var\s+openMediaDetailModal\s*=\s*openHeroDetailModal\s*;/, 'openMediaDetailModal alias must be defined for mobile detail callers');
    assert.match(combinedJs, /var\s+openRecommendedDetail\s*=\s*function\s*\(\)\s*\{[\s\S]*?openHeroDetailModal\(itemObj\)[\s\S]*?openHeroDetailModalById\(rid\)/, 'Mobile Recommended Search rows ([data-sp-rec-id]) must route to openHeroDetailModal / openHeroDetailModalById');
    console.log('[PASS] Mobile App Search Page input bar, filter pills & Recommended Search detail modal wiring verified');
}

// End-to-End VM Execution Test for Issue #19: PublicConfig hydration, Hub Bootstrap Live TV row, Nav Pill, Hub Click, Hot Toggle & Kids/Policy Isolation
{
    const createLiveTvHubDom = () => {
        const elementsById = new Map();
        let doc;
        const parseButtonsFromHtml = (html, ownerDoc) => {
            const nodes = [];
            const tagRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
            let m;
            while ((m = tagRe.exec(String(html || ''))) !== null) {
                const el = ownerDoc.createElement('button');
                const attrStr = m[1] || '';
                const inner = m[2] || '';
                el.innerHTML = inner;
                let strippedText = inner;
                for (let prevText = ''; strippedText !== prevText;) {
                    prevText = strippedText;
                    strippedText = strippedText.replace(/<[^>]*>/g, '');
                }
                el.textContent = strippedText.replace(/[<>]/g, '').trim();
                const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
                let am;
                while ((am = attrRe.exec(attrStr)) !== null) {
                    el.setAttribute(am[1], am[2] !== undefined ? am[2] : '');
                }
                nodes.push(el);
            }
            return nodes;
        };
        const makeEl = (tag = 'div') => {
            const attrs = new Map();
            const classes = new Set();
            const listeners = new Map();
            const heroChildren = new Map();
            let rawHtml = '';
            let parsedChildren = [];
            const el = {
                nodeType: 1,
                tagName: String(tag).toUpperCase(),
                id: '',
                value: '',
                offsetHeight: 62,
                clientWidth: 1200,
                scrollTop: 0,
                parentNode: null,
                children: [],
                childNodes: [],
                style: { display: '', setProperty() {}, removeProperty() {} },
                get className() { return Array.from(classes).join(' '); },
                set className(v) {
                    classes.clear();
                    String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
                },
                get innerHTML() { return rawHtml; },
                set innerHTML(v) {
                    rawHtml = String(v || '');
                    parsedChildren = parseButtonsFromHtml(rawHtml, doc);
                    const idRe = /\bid="([^"]+)"/g;
                    let im;
                    while ((im = idRe.exec(rawHtml)) !== null) {
                        const foundId = im[1];
                        const sub = elementsById.get(foundId) || makeEl('div');
                        sub.setAttribute('id', foundId);
                        sub.parentNode = el;
                        if (!el.children.includes(sub)) el.children.push(sub);
                    }
                },
                textContent: '',
                classList: {
                    add: (...c) => c.forEach((x) => classes.add(x)),
                    remove: (...c) => c.forEach((x) => classes.delete(x)),
                    toggle: (x, force) => {
                        const next = force === undefined ? !classes.has(x) : Boolean(force);
                        if (next) classes.add(x); else classes.delete(x);
                        return next;
                    },
                    contains: (x) => classes.has(x),
                },
                setAttribute(k, v) {
                    attrs.set(k, String(v));
                    if (k === 'id') { this.id = String(v); elementsById.set(this.id, this); }
                    if (k === 'class') { this.className = v; }
                },
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                removeAttribute: (k) => attrs.delete(k),
                hasAttribute: (k) => attrs.has(k),
                contains: (other) => Boolean(other && (other === el || other.parentNode === el)),
                appendChild(child) {
                    if (child) {
                        child.parentNode = this;
                        this.children.push(child);
                        if (child.id) elementsById.set(child.id, child);
                    }
                    return child;
                },
                removeChild(child) {
                    if (child && child.id) elementsById.delete(child.id);
                    if (child) child.parentNode = null;
                    this.children = this.children.filter((x) => x !== child);
                    return child;
                },
                insertBefore(child) { return this.appendChild(child); },
                insertAdjacentHTML(pos, htmlFrag) {
                    if ((pos === 'beforebegin' || pos === 'afterend') && this.parentNode) {
                        if (pos === 'beforebegin') {
                            this.parentNode.innerHTML = String(htmlFrag || '') + '<div id="' + this.id + '"></div>';
                        } else {
                            this.parentNode.innerHTML = (this.parentNode.innerHTML || '') + String(htmlFrag || '');
                        }
                        return;
                    }
                    this.innerHTML = (this.innerHTML || '') + String(htmlFrag || '');
                },
                insertAdjacentElement(_pos, child) { return this.appendChild(child); },
                addEventListener(type, fn) {
                    if (!listeners.has(type)) listeners.set(type, []);
                    listeners.get(type).push(fn);
                },
                removeEventListener() {},
                click() {
                    (listeners.get('click') || []).forEach((fn) => fn({ preventDefault() {}, stopPropagation() {}, target: el }));
                },
                querySelector(sel) {
                    if (sel === '.streamflix-hero-bg-stack' || sel === '.streamflix-hero-content-slot' || sel === '.streamflix-hero-nav' || sel === '.streamflix-hero-dots') {
                        if (!rawHtml.includes('streamflix-hero-bg-stack')) return null;
                        if (!heroChildren.has(sel)) heroChildren.set(sel, makeEl('div'));
                        return heroChildren.get(sel);
                    }
                    const all = this.querySelectorAll(sel);
                    return all.length ? all[0] : null;
                },
                querySelectorAll(sel) {
                    if (sel === '[data-cat-id]') return parsedChildren.filter((c) => c.hasAttribute('data-cat-id'));
                    if (sel === '[data-ltv-tab]') return parsedChildren.filter((c) => c.hasAttribute('data-ltv-tab'));
                    if (sel === '[data-hot-subtab]') return parsedChildren.filter((c) => c.hasAttribute('data-hot-subtab'));
                    if (sel === '.bfx-ltv-hub' && rawHtml.includes('bfx-ltv-hub')) return [el];
                    if (sel === '.streamflix-rows' && rawHtml.includes('streamflix-rows')) return [el];
                    return [];
                },
                closest: () => null,
                getBoundingClientRect: () => ({ top: 64, left: 0, right: 1440, width: 1440, height: 600 }),
                focus() {},
                blur() {},
            };
            return el;
        };
        doc = {
            readyState: 'complete',
            hidden: false,
            title: 'StreamFlix',
            activeElement: null,
            createElement: (t) => makeEl(t),
            getElementById: (id) => elementsById.get(id) || null,
            querySelector: (sel) => {
                if (sel && sel.startsWith('#') && !sel.includes(' ') && !sel.includes(':')) return elementsById.get(sel.slice(1)) || null;
                if (sel === '#indexPage:not(.hide)' || sel === '.page.homePage:not(.hide)' || sel === '.homeView, #indexPage, .homeSectionsContainer') return elementsById.get('indexPage') || null;
                if (sel && sel.includes('.homeSectionsContainer')) return elementsById.get('homeSections') || null;
                return null;
            },
            querySelectorAll: (sel) => (sel === '#indexPage, .homeView' && elementsById.get('indexPage') ? [elementsById.get('indexPage')] : []),
            addEventListener() {},
            removeEventListener() {},
            createTreeWalker: () => ({ nextNode: () => null }),
        };
        doc.documentElement = makeEl('html');
        doc.head = makeEl('head');
        doc.body = makeEl('body');
        const indexPage = makeEl('div');
        indexPage.setAttribute('id', 'indexPage');
        indexPage.className = 'page homePage';
        doc.body.appendChild(indexPage);
        const homeSections = makeEl('div');
        homeSections.setAttribute('id', 'homeSections');
        homeSections.className = 'homeSectionsContainer sections';
        indexPage.appendChild(homeSections);
        return doc;
    };

    const runLiveTvVmScenario = async ({
        enableLiveTv,
        profile,
        staleCachedConfig = false,
        enableHeroTrailerPreview = true,
        homeRowOrder = [],
        homeHiddenRows = [],
    }) => {
        let serverEnableLiveTv = enableLiveTv;
        const localStore = makeStorage();
        const sessionStore = makeStorage();
        const fullProfile = { ...profile, accessToken: 'tok_live' };
        localStore.setItem('streamflix_session_v7', JSON.stringify({
            token: 'signed.household.token',
            email: 'owner@example.com',
            authKind: 'google',
            isAdmin: Boolean(profile.isAdmin),
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }));
        localStore.setItem('jellyfin_credentials', JSON.stringify({
            Servers: [{ Id: 'srv_ltv', UserId: profile.jellyfinUserId, AccessToken: 'tok_live', ManualAddress: 'https://jellyfin.example.com' }],
        }));
        localStore.setItem('streamflix_active_profile_v64', JSON.stringify(fullProfile));
        sessionStore.setItem('streamflix_tab_profile_v1', JSON.stringify(fullProfile));
        if (staleCachedConfig) {
            localStore.setItem('streamflix_cached_config_v7', JSON.stringify({
                version: '0.9.2.16',
                serverId: 'srv_ltv',
                enableStreamFlixUi: true,
                hasAccess: true,
                showLibrariesInNav: true,
                profiles: [profile],
            }));
        }

        const doc = createLiveTvHubDom();
        const fetchedUrls = [];
        const mockViews = [
            { Id: 'lib_m', Name: 'Movies', CollectionType: 'movies' },
            { Id: 'lib_s', Name: 'Series', CollectionType: 'tvshows' },
            { Id: 'lib_a', Name: 'Anime', CollectionType: 'tvshows' },
            { Id: 'lib_r', Name: 'Recordings', CollectionType: 'mixed' },
            { Id: 'lib_ltv', Name: 'Live TV', CollectionType: 'livetv' },
        ];
        const mockMovies = [{ Id: 'mov_1', Name: 'Interstellar', Type: 'Movie', ProductionYear: 2014, CommunityRating: 8.7, ImageTags: { Primary: 'p1' }, BackdropImageTags: ['b1'] }];
        const mockSeries = [{ Id: 'ser_1', Name: 'Severance', Type: 'Series', ProductionYear: 2022, CommunityRating: 8.7, ImageTags: { Primary: 'p2' }, BackdropImageTags: ['b2'] }];
        const mockChannels = [{
            Id: 'ch_101',
            Name: 'BBC One HD',
            Number: '101',
            Type: 'TvChannel',
            ChannelType: 'TV',
            ImageTags: { Primary: 'ch1' },
            UserData: { IsFavorite: true },
            CurrentProgram: {
                Id: 'prog_1',
                Name: 'Planet Earth III',
                StartDate: new Date(Date.now() - 10 * 60000).toISOString(),
                EndDate: new Date(Date.now() + 50 * 60000).toISOString(),
            },
        }];

        const win = {
            location: { origin: 'https://jellyfin.example.com', pathname: '/web/index.html', hash: '#/home', search: '', assign() {}, reload() {}, replace() {} },
            history: { length: 1, replaceState() {}, back() {} },
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', clipboard: { writeText: async () => {} } },
            document: doc,
            localStorage: localStore,
            sessionStorage: sessionStore,
            BroadcastChannel: MockBroadcastChannel,
            ApiClient: {
                _serverInfo: { Id: 'srv_ltv', UserId: profile.jellyfinUserId, AccessToken: 'tok_live' },
                accessToken: () => 'tok_live',
                getCurrentUserId: () => profile.jellyfinUserId,
                serverId: () => 'srv_ltv',
            },
            URL,
            URLSearchParams,
            Headers,
            Response,
            AbortController,
            MutationObserver: class { observe() {} disconnect() {} },
            CustomEvent: class { constructor(type) { this.type = type; } },
            Image: class { set src(_) { if (this.onload) this.onload(); } },
            matchMedia: () => ({ matches: false, addEventListener() {} }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => (!ms || ms <= 1600 ? setTimeout(() => { try { fn(); } catch {} }, Math.min(Number(ms) || 0, 18)) : 1),
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            addEventListener() {},
            scrollTo() {},
            innerWidth: 1440,
            innerHeight: 900,
            fetch: async (url) => {
                const u = String(url);
                fetchedUrls.push(u);
                if (u.includes('/StreamFlix/PublicConfig')) {
                    return new Response(JSON.stringify({
                        version: '0.9.8.12',
                        assetVersion: '0.9.8.12',
                        serverId: 'srv_ltv',
                        serverName: 'StreamFlix',
                        enableStreamFlixUi: true,
                        hasAccess: true,
                        isAdmin: Boolean(profile.isAdmin),
                        enableLiveTv: serverEnableLiveTv,
                        enableHeroTrailerPreview,
                        homeRowOrder,
                        homeHiddenRows,
                        session: { authKind: 'google', email: 'owner@example.com', expiresAt: new Date(Date.now() + 86400000).toISOString() },
                        showLibrariesInNav: true,
                        navHiddenBuiltIns: [],
                        navLibraryIds: [],
                        profiles: [profile],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Hub/Bootstrap')) {
                    return new Response(JSON.stringify({
                        allMovies: mockMovies,
                        allSeries: mockSeries,
                        resumeItems: [],
                        nextUpItems: [],
                        favoriteItems: [],
                        collectionsItems: [],
                        filteredHeroPool: [],
                        views: mockViews,
                        popularScores: {},
                        totalMoviesCount: 1,
                        totalSeriesCount: 1,
                        totalCollectionsCount: 0,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/Users/Me')) {
                    return new Response(JSON.stringify({ Id: profile.jellyfinUserId, Name: profile.name, Policy: { IsAdministrator: Boolean(profile.isAdmin), EnableLiveTvAccess: profile.allowLiveTv !== false } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Channels')) {
                    return new Response(JSON.stringify({ Items: mockChannels, TotalRecordCount: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Programs/Recommended')) {
                    return new Response(JSON.stringify({ Items: [mockChannels[0].CurrentProgram] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Programs')) {
                    return new Response(JSON.stringify({
                        Items: [{
                            Id: 'prog_1',
                            ChannelId: 'ch_101',
                            Name: 'Planet Earth III',
                            EpisodeTitle: 'Coasts',
                            StartDate: new Date(Date.now() - 10 * 60000).toISOString(),
                            EndDate: new Date(Date.now() + 50 * 60000).toISOString(),
                        }],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Timers')) {
                    return new Response(JSON.stringify({
                        Items: [{ Id: 'tmr_1', ProgramId: 'prog_1', Status: 'New' }],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/Shows/Upcoming')) {
                    return new Response(JSON.stringify({
                        Items: [{
                            Id: 'ep_up_1',
                            SeriesId: 'ser_1',
                            SeriesName: 'Severance',
                            Name: 'Cold Harbor',
                            ParentIndexNumber: 2,
                            IndexNumber: 10,
                            PremiereDate: new Date(Date.now() + 3 * 86400000).toISOString(),
                            Type: 'Episode',
                        }],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Trailers/Resolve')) {
                    return new Response(JSON.stringify({
                        ok: true,
                        kind: 'youtube',
                        youtubeId: 'zSWdZVtXT7E',
                        title: 'Interstellar Official Trailer',
                        source: 'jellyfin_remote_trailer',
                        embedPath: '/StreamFlix/Trailers/Embed/zSWdZVtXT7E',
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Recordings')) {
                    return new Response(JSON.stringify({ Items: [{ Id: 'rec_1', Name: 'Recorded Match', Type: 'Recording' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return new Response(JSON.stringify({ Items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            },
        };
        win.window = win;
        win.self = win;
        vm.runInContext(combinedJs, vm.createContext(win));
        await new Promise((r) => setTimeout(r, 70));
        return {
            hub: doc.getElementById('streamflix-cinema-hub'),
            cachedCfg: JSON.parse(localStore.getItem('streamflix_cached_config_v7') || '{}'),
            localStore,
            fetchedUrls,
            win,
            setServerEnableLiveTv: (v) => { serverEnableLiveTv = v; },
        };
    };

    // 1. Enabled + Stale v0.9.2.16 cached config upgrade + Hub Bootstrap
    const ltvOn = await runLiveTvVmScenario({
        enableLiveTv: true,
        staleCachedConfig: true,
        profile: { id: 'streamflix_owner', name: 'Owner', isAdmin: true, isOwner: true, allowLiveTv: true, jellyfinUserId: '11111111111111111111111111111111' },
    });
    assert.equal(ltvOn.cachedCfg.enableLiveTv, true, 'applyConfigFromServerResponse MUST preserve enableLiveTv: true (#19)');
    assert.ok(ltvOn.hub, 'Cinema Hub must mount');
    assert.match(ltvOn.hub.innerHTML, /data-cat-id="livetv"[^>]*>Live TV<\/button>/, 'Live TV pill MUST render in .streamflix-FilterPills');
    assert.doesNotMatch(ltvOn.hub.innerHTML, /data-cat-id="lib:lib_ltv"/, 'Virtual livetv view must not duplicate Live TV pill');
    assert.match(ltvOn.hub.innerHTML, /data-row-id="livetv-home"/, 'Home page MUST render Live TV · On Now row after Hub Bootstrap');
    const ltvBtn = ltvOn.hub.querySelectorAll('[data-cat-id]').find((b) => b.getAttribute('data-cat-id') === 'livetv');
    assert.ok(ltvBtn, 'Live TV pill must be interactive');
    ltvBtn.click();
    assert.match(ltvOn.hub.innerHTML, /class="streamflix-row streamflix-row-grid bfx-ltv-hub"/, 'Clicking Live TV pill must render .bfx-ltv-hub');
    assert.match(ltvOn.hub.innerHTML, /Planet Earth III/, 'Live TV Hub must render airing program');

    // 2. Default OFF -> zero Live TV UI & zero /LiveTv/* requests, then hot-enable via __STREAMFLIX_REFRESH_CONFIG__
    const ltvOff = await runLiveTvVmScenario({
        enableLiveTv: false,
        profile: { id: 'streamflix_owner', name: 'Owner', isAdmin: true, isOwner: true, allowLiveTv: true, jellyfinUserId: '11111111111111111111111111111111' },
    });
    assert.equal(ltvOff.cachedCfg.enableLiveTv, false);
    assert.doesNotMatch(ltvOff.hub.innerHTML, /data-cat-id="livetv"/, 'Live TV pill must NOT render when enableLiveTv is false');
    assert.equal(ltvOff.fetchedUrls.some((u) => u.includes('/LiveTv/')), false, 'No /LiveTv/* requests when enableLiveTv is false');
    ltvOff.setServerEnableLiveTv(true);
    ltvOff.win.__STREAMFLIX_REFRESH_CONFIG__();
    await new Promise((r) => setTimeout(r, 70));
    assert.match(ltvOff.hub.innerHTML, /data-cat-id="livetv"[^>]*>Live TV<\/button>/, 'Hot config refresh must surface Live TV pill without reload');

    // 3. Kids profile & revoked user policy isolation
    const ltvKids = await runLiveTvVmScenario({
        enableLiveTv: true,
        profile: { id: 'prof_kids', name: 'Kids', isKids: true, allowLiveTv: false, jellyfinUserId: '22222222222222222222222222222222' },
    });
    assert.doesNotMatch(ltvKids.hub.innerHTML, /data-cat-id="livetv"/, 'Kids profile must never render Live TV pill');
    assert.equal(ltvKids.fetchedUrls.some((u) => u.includes('/LiveTv/')), false, 'Kids profile must never query /LiveTv/*');

    const ltvDenied = await runLiveTvVmScenario({
        enableLiveTv: true,
        profile: { id: 'prof_denied', name: 'Restricted', isKids: false, allowLiveTv: false, jellyfinUserId: '33333333333333333333333333333333' },
    });
    assert.doesNotMatch(ltvDenied.hub.innerHTML, /data-cat-id="livetv"/, 'Profile with allowLiveTv: false must not render Live TV pill');
    assert.equal(ltvDenied.fetchedUrls.some((u) => u.includes('/LiveTv/')), false, 'Profile with allowLiveTv: false must not query /LiveTv/*');

    // 4. v0.9.3.1 YouTube Hero Trailer Previews + Detail Modal YouTube Trailer + Inline EPG + Custom Home Rows + New & Popular Hub
    const v93 = await runLiveTvVmScenario({
        enableLiveTv: true,
        enableHeroTrailerPreview: true,
        staleCachedConfig: true,
        homeRowOrder: ['movies', 'top10'],
        homeHiddenRows: ['series'],
        profile: { id: 'streamflix_owner', name: 'Owner', isAdmin: true, isOwner: true, allowLiveTv: true, jellyfinUserId: '11111111111111111111111111111111' },
    });
    assert.equal(v93.cachedCfg.enableHeroTrailerPreview, true, 'enableHeroTrailerPreview must default to true');
    assert.ok(v93.fetchedUrls.some((u) => u.includes('/StreamFlix/Trailers/Resolve?itemId=')), 'Hero Billboard must resolve YouTube trailer via /StreamFlix/Trailers/Resolve');
    const heroEl = v93.hub.querySelector('#streamflix-hero-billboard') || v93.win.document.getElementById('streamflix-hero-billboard');
    const heroBgStack = heroEl && heroEl.querySelector('.streamflix-hero-bg-stack');
    assert.ok(heroBgStack && heroBgStack.children.some((w) => w.className.includes('bfx-hero-yt-wrap') && w.children.some((f) => String(f.src || '').includes('/StreamFlix/Trailers/Embed/zSWdZVtXT7E?autoplay=1&mute=1&controls=0&hero=1&start=10'))), 'Hero Billboard must mount Error-153-safe YouTube relay iframe with hero=1 & start offset');
    assert.match(combinedJs, /function getHeroTrailerPreviewDurationMs\b/, 'Hero Billboard trailer preview must support configurable duration factored into slide timeline');

    const moviesIdx = v93.hub.innerHTML.indexOf('data-row-id="movies"');
    const top10Idx = v93.hub.innerHTML.indexOf('data-row-id="top10"');
    assert.ok(moviesIdx > -1 && top10Idx > -1 && moviesIdx < top10Idx, 'Custom homeRowOrder must render New Movies before Top 10 Today');
    assert.doesNotMatch(v93.hub.innerHTML, /data-row-id="series"/, 'homeHiddenRows must hide New Shows row on Home');

    // Click Live TV -> click TV Guide sub-tab -> verify EPG timeline + REC badge
    const v93LtvPill = v93.hub.querySelectorAll('[data-cat-id]').find((b) => b.getAttribute('data-cat-id') === 'livetv');
    v93LtvPill.click();
    const guideTabBtn = v93.hub.querySelectorAll('[data-ltv-tab]').find((b) => b.getAttribute('data-ltv-tab') === 'guide');
    assert.ok(guideTabBtn, 'TV Guide sub-tab must render inside Live TV hub');
    guideTabBtn.click();
    await new Promise((r) => setTimeout(r, 45));
    assert.ok(v93.fetchedUrls.some((u) => u.includes('/LiveTv/Programs?')), 'TV Guide sub-tab must fetch /LiveTv/Programs');
    assert.ok(v93.fetchedUrls.some((u) => u.includes('/LiveTv/Timers')), 'TV Guide sub-tab must fetch /LiveTv/Timers');
    assert.match(v93.hub.innerHTML, /class="bfx-epg-wrap"/, 'TV Guide sub-tab must render .bfx-epg-wrap timeline');
    assert.match(v93.hub.innerHTML, /bfx-epg-rec-badge[^>]*>REC</, 'TV Guide sub-tab must display REC badge for scheduled timers');

    // Click New & Popular -> click Coming Soon sub-tab -> verify Upcoming TV Episodes
    const hotPill = v93.hub.querySelectorAll('[data-cat-id]').find((b) => b.getAttribute('data-cat-id') === 'hot');
    assert.ok(hotPill, 'New & Popular pill must render');
    hotPill.click();
    await new Promise((r) => setTimeout(r, 45));
    assert.match(v93.hub.innerHTML, /data-hot-subtab="comingsoon"/, 'New & Popular hub must render Coming Soon sub-tab');
    const comingSoonBtn = v93.hub.querySelectorAll('[data-hot-subtab]').find((b) => b.getAttribute('data-hot-subtab') === 'comingsoon');
    comingSoonBtn.click();
    assert.match(v93.hub.innerHTML, /data-row-id="hot-upcoming"/, 'Coming Soon sub-tab must render Upcoming TV Episodes row');
    assert.match(v93.hub.innerHTML, /Cold Harbor/, 'Coming Soon sub-tab must render upcoming episode title');

    // Verify Detail Modal YouTube Trailer button, 1-Click DVR Record & Admin Config controls
    assert.match(combinedJs, /streamflix-modal-trailer-btn/, 'Detail modal YouTube Trailer button must be wired');
    assert.match(combinedJs, /\/StreamFlix\/Trailers\/Embed\//, 'YouTube Error-153-safe embed relay endpoint must be wired');
    assert.match(combinedJs, /openHeroDetailModalById\(item\.Id\)/, 'Uncached card stubs must resolve full metadata via openHeroDetailModalById');
    assert.match(combinedJs, /admin_profile_required:\s*'SF-PROF-307'/, 'CLIENT_ERROR_CODE_MAP must include SF-PROF-307 activation error codes');
    assert.match(combinedJs, /watchparty_disabled:\s*'SF-WP-621'/, 'CLIENT_ERROR_CODE_MAP must include watchparty_disabled -> SF-WP-621');
    const trailersControllerCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Trailers.cs'), 'utf8');
    assert.match(trailersControllerCs, /IsEffectiveActiveAdmin\(caller\)/, 'Trailers/Resolve must scope admin bypass to IsEffectiveActiveAdmin so Kids/restricted profiles on primary SSO devices stay isolated');
    assert.match(trailersControllerCs, /IsVisible\(caller\.JellyfinUser\)/, 'Trailers/Resolve must enforce Jellyfin user IsVisible parental/library checks');
    assert.match(trailersControllerCs, /IsItemAllowedForCallerProfileLibraries/, 'Trailers/Resolve must enforce per-profile AllowedLibraryIds');
    const watchPartyControllerCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.WatchParty.cs'), 'utf8');
    assert.match(watchPartyControllerCs, /TryResolveAuthorizedWatchPartyMedia/, 'WatchParty Create & set_media must enforce Jellyfin user IsVisible and per-profile AllowedLibraryIds');
    const profilesControllerCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Profiles.cs'), 'utf8');
    assert.match(profilesControllerCs, /IsUnlinkedProfileCompatibleWithJellyfinLogin/, 'EnsureProfileForJellyfinUserNoLock must not hijack SSO-locked unlinked profiles');
    assert.match(combinedJs, /streamflix-modal-record-btn/, 'Detail modal 1-Click DVR Record button must be wired');
    assert.match(combinedJs, /\/LiveTv\/Timers\/Defaults\?programId=/, 'DVR recording must fetch Jellyfin /LiveTv/Timers/Defaults');
    assert.match(configHtml, /id="EnableHeroTrailerPreview"/, 'configPage.html must expose EnableHeroTrailerPreview toggle');
    assert.match(configHtml, /id="StreamFlixHomeRowsEditor"/, 'configPage.html must expose Home Page Row Order & Visibility editor');
    assert.match(configHtml, /data-cfg-tab="profiles"/, 'configPage.html must expose organized Profiles tab');
    assert.match(configHtml, /data-cfg-tab="home"[^>]*>Appearance &amp; Home</, 'configPage.html must expose organized Appearance & Home tab');
    assert.match(configHtml, /data-cfg-tab="signin"/, 'configPage.html must expose organized Sign-In & SSO tab');
    assert.match(configHtml, /data-cfg-tab="features"[^>]*>Features &amp; Requests</, 'configPage.html must expose organized Features & Requests tab');
    assert.match(configHtml, /data-cfg-tab="devices"/, 'configPage.html must expose organized Active Devices tab');
    assert.match(configHtml, /data-cfg-tab="system"[^>]*>System &amp; Backup</, 'configPage.html must expose organized System & Backup tab');

    console.log('[PASS] End-to-End VM YouTube Hero & Modal Trailers, Live TV EPG Timeline, DVR Record, Home Row Customizer & New & Popular Hub verified');

    // 5. Issue #22: Remote non-admin Jellyfin user auto-activates single scoped profile without household-linking block
    {
        const authControllerCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Auth.cs'), 'utf8');
        assert.doesNotMatch(authControllerCs, /not_household_member/, 'StandardLogin must never block valid Jellyfin users with not_household_member (#22)');
        assert.match(authControllerCs, /EnsureProfileForJellyfinUserAsync/, 'StandardLogin must auto-provision/link a StreamFlix profile for valid Jellyfin users (#22)');

        const localStore = makeStorage();
        const sessionStore = makeStorage();
        const remoteProfile = {
            id: 'streamflix_remote_friend',
            name: 'RemoteFriend',
            isAdmin: false,
            isOwner: false,
            canActivate: true,
            hasPin: false,
            googleLocked: true,
            accountLockKind: 'jellyfin',
            googleLockSatisfied: true,
            jellyfinUserId: '44444444444444444444444444444444',
            jellyfinUsername: 'RemoteFriend',
        };
        localStore.setItem('streamflix_session_v7', JSON.stringify({
            token: 'signed.remote.jf.token',
            authKind: 'jellyfin',
            username: 'RemoteFriend',
            userId: remoteProfile.jellyfinUserId,
            name: 'RemoteFriend',
            isAdmin: false,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }));
        const doc = createLiveTvHubDom();
        const remoteFetches = [];
        const win = {
            location: { origin: 'https://jellyfin.example.com', pathname: '/web/index.html', hash: '#/home', search: '', assign() {}, reload() {}, replace() {} },
            history: { length: 1, replaceState() {}, back() {} },
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', clipboard: { writeText: async () => {} } },
            document: doc,
            localStorage: localStore,
            sessionStorage: sessionStore,
            BroadcastChannel: MockBroadcastChannel,
            ApiClient: {
                _serverInfo: { Id: 'srv_rem', UserId: '', AccessToken: '' },
                accessToken: () => '',
                getCurrentUserId: () => '',
                serverId: () => 'srv_rem',
            },
            URL,
            URLSearchParams,
            Headers,
            Response,
            AbortController,
            MutationObserver: class { observe() {} disconnect() {} },
            CustomEvent: class { constructor(type) { this.type = type; } },
            Image: class { set src(_) { if (this.onload) this.onload(); } },
            matchMedia: () => ({ matches: false, addEventListener() {} }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => (!ms || ms <= 400 ? setTimeout(() => { try { fn(); } catch {} }, Math.min(Number(ms) || 0, 15)) : 1),
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            addEventListener() {},
            scrollTo() {},
            innerWidth: 430,
            innerHeight: 932,
            fetch: async (url) => {
                const u = String(url);
                remoteFetches.push(u);
                if (u.includes('/StreamFlix/PublicConfig')) {
                    return new Response(JSON.stringify({
                        version: '0.9.3.2',
                        assetVersion: '0.9.3.2',
                        serverId: 'srv_rem',
                        serverName: 'StreamFlix',
                        enableStreamFlixUi: true,
                        allowStandardJellyfinLogin: true,
                        isLocalLan: false,
                        hasAccess: true,
                        isAdmin: false,
                        session: { authKind: 'jellyfin', username: 'RemoteFriend', userId: remoteProfile.jellyfinUserId, expiresAt: new Date(Date.now() + 86400000).toISOString() },
                        profiles: [remoteProfile],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Profiles/Activate')) {
                    return new Response(JSON.stringify({
                        userId: remoteProfile.jellyfinUserId,
                        userName: 'RemoteFriend',
                        jellyfinUsername: 'RemoteFriend',
                        accessToken: 'tok_remote_friend',
                        serverId: 'srv_rem',
                        serverName: 'StreamFlix',
                        profile: remoteProfile,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Hub/Bootstrap')) {
                    return new Response(JSON.stringify({
                        allMovies: [],
                        allSeries: [],
                        resumeItems: [],
                        nextUpItems: [],
                        favoriteItems: [],
                        collectionsItems: [],
                        filteredHeroPool: [],
                        views: [],
                        popularScores: {},
                        totalMoviesCount: 0,
                        totalSeriesCount: 0,
                        totalCollectionsCount: 0,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return new Response(JSON.stringify({ Items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            },
        };
        win.window = win;
        win.self = win;
        vm.runInContext(combinedJs, vm.createContext(win));
        await new Promise((r) => setTimeout(r, 80));
        assert.ok(remoteFetches.some((u) => u.includes('/StreamFlix/Profiles/Activate')), 'Remote Jellyfin user with 1 scoped profile must auto-activate seamlessly (#22)');
        const activatedTabProf = JSON.parse(sessionStore.getItem('streamflix_tab_profile_v1') || '{}');
        assert.equal(activatedTabProf.id, 'streamflix_remote_friend', 'Remote Jellyfin user profile must become active in sessionStorage (#22)');
        console.log('[PASS] Issue #22 remote Jellyfin account auto-provisioning & single-profile auto-activation verified');
    }

    // 6. Issue #23: Home Screen Sections (homesection0..9), Configured Library Order (OrderedViews), HidePlayedInLatest & Live Sync on Save
    {
        const localStore = makeStorage();
        const sessionStore = makeStorage();
        const prof23 = {
            id: 'streamflix_owner',
            name: 'Owner',
            isAdmin: true,
            isOwner: true,
            allowLiveTv: true,
            jellyfinUserId: '55555555555555555555555555555555',
            accessToken: 'tok_23',
        };
        localStore.setItem('streamflix_session_v7', JSON.stringify({
            token: 'signed.23.token',
            email: 'owner@example.com',
            authKind: 'google',
            isAdmin: true,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }));
        localStore.setItem('jellyfin_credentials', JSON.stringify({
            Servers: [{ Id: 'srv_23', UserId: prof23.jellyfinUserId, AccessToken: 'tok_23', ManualAddress: 'https://jellyfin.example.com' }],
        }));
        localStore.setItem('streamflix_active_profile_v64', JSON.stringify(prof23));
        sessionStore.setItem('streamflix_tab_profile_v1', JSON.stringify(prof23));

        const idAnimeShows = '40000000000000000000000000000004';
        const idMovies = '10000000000000000000000000000001';
        const idAnimeMovies = '30000000000000000000000000000003';
        const idShows = '20000000000000000000000000000002';
        const idLiveTv = '90000000000000000000000000000009';

        let currentHomeSections = [
            'smalllibrarytiles',
            'resume',
            'nextup',
            'latestmedia',
            'resumebook',
            'livetv',
            'resumeaudio',
            'none',
            'none',
            'none',
        ];

        const doc23 = createLiveTvHubDom();
        const win23 = {
            location: { origin: 'https://jellyfin.example.com', pathname: '/web/index.html', hash: '#/home', search: '', assign() {}, reload() {}, replace() {} },
            history: { length: 1, replaceState() {}, back() {} },
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', clipboard: { writeText: async () => {} } },
            document: doc23,
            localStorage: localStore,
            sessionStorage: sessionStore,
            BroadcastChannel: MockBroadcastChannel,
            ApiClient: {
                _serverInfo: { Id: 'srv_23', UserId: prof23.jellyfinUserId, AccessToken: 'tok_23' },
                accessToken: () => 'tok_23',
                getCurrentUserId: () => prof23.jellyfinUserId,
                serverId: () => 'srv_23',
            },
            URL,
            URLSearchParams,
            Headers,
            Response,
            AbortController,
            MutationObserver: class { observe() {} disconnect() {} },
            CustomEvent: class { constructor(type) { this.type = type; } },
            Image: class { set src(_) { if (this.onload) this.onload(); } },
            matchMedia: () => ({ matches: false, addEventListener() {} }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => (!ms || ms <= 500 ? setTimeout(() => { try { fn(); } catch {} }, Math.min(Number(ms) || 0, 15)) : 1),
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            addEventListener() {},
            scrollTo() {},
            innerWidth: 1440,
            innerHeight: 900,
            fetch: async (url, init) => {
                const u = String(url);
                const method = String((init && init.method) || 'GET').toUpperCase();
                if (method === 'POST' && u.toLowerCase().includes('/displaypreferences/usersettings')) {
                    return new Response(null, { status: 204 });
                }
                if (u.includes('/StreamFlix/PublicConfig')) {
                    return new Response(JSON.stringify({
                        version: '0.9.8.16',
                        assetVersion: '0.9.8.16',
                        serverId: 'srv_23',
                        serverName: 'StreamFlix',
                        enableStreamFlixUi: true,
                        hasAccess: true,
                        isAdmin: true,
                        enableLiveTv: true,
                        enableHeroTrailerPreview: false,
                        showLibrariesInNav: true,
                        navHiddenBuiltIns: [],
                        navLibraryIds: [],
                        session: { authKind: 'google', email: 'owner@example.com', expiresAt: new Date(Date.now() + 86400000).toISOString() },
                        profiles: [prof23],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Hub/Bootstrap')) {
                    return new Response(JSON.stringify({
                        userId: prof23.jellyfinUserId,
                        serverId: 'srv_23',
                        // Intentionally pass unsorted views to verify client + server OrderedViews sorting
                        views: [
                            { Id: idAnimeMovies, Name: 'Anime Movies', CollectionType: 'movies', ImageTags: { Primary: 'am1' } },
                            { Id: idAnimeShows, Name: 'Anime Shows', CollectionType: 'tvshows', ImageTags: { Primary: 'as1' } },
                            { Id: idLiveTv, Name: 'Live TV', CollectionType: 'livetv' },
                            { Id: idMovies, Name: 'Movies', CollectionType: 'movies', ImageTags: { Primary: 'm1' } },
                            { Id: idShows, Name: 'TV Shows', CollectionType: 'tvshows', ImageTags: { Primary: 's1' } },
                        ],
                        userHomePreferences: {
                            hasCustomHomeSections: true,
                            homeSections: currentHomeSections,
                            orderedViews: [idAnimeShows, idMovies, idAnimeMovies, idShows],
                            latestItemsExcludes: [],
                            myMediaExcludes: [idLiveTv],
                            hidePlayedInLatest: true,
                        },
                        libraryLatest: [
                            {
                                id: idAnimeShows,
                                name: 'Anime Shows',
                                collectionType: 'tvshows',
                                items: [{ Id: 'as_1', Name: 'Frieren', Type: 'Series', ImageTags: { Primary: 'p_as1' }, UserData: { Played: false } }],
                            },
                            {
                                id: idMovies,
                                name: 'Movies',
                                collectionType: 'movies',
                                items: [
                                    { Id: 'm_played', Name: 'Already Watched Film', Type: 'Movie', ImageTags: { Primary: 'p_mp' }, UserData: { Played: true } },
                                    { Id: 'm_fresh', Name: 'Dune: Part Two', Type: 'Movie', ImageTags: { Primary: 'p_mf' }, UserData: { Played: false } },
                                ],
                            },
                            {
                                id: idAnimeMovies,
                                name: 'Anime Movies',
                                collectionType: 'movies',
                                items: [{ Id: 'am_1', Name: 'Suzume', Type: 'Movie', ImageTags: { Primary: 'p_am1' }, UserData: { Played: false } }],
                            },
                            {
                                id: idShows,
                                name: 'TV Shows',
                                collectionType: 'tvshows',
                                items: [{ Id: 's_1', Name: 'Severance', Type: 'Series', ImageTags: { Primary: 'p_s1' }, UserData: { Played: false } }],
                            },
                        ],
                        resumeItems: [{ Id: 'res_1', Name: 'Interstellar', Type: 'Movie', RunTimeTicks: 100000000, ImageTags: { Primary: 'pr1' }, BackdropImageTags: ['br1'], UserData: { PlaybackPositionTicks: 35000000, PlayedPercentage: 35 } }],
                        resumeBookItems: [{ Id: 'bk_1', Name: 'Project Hail Mary', Type: 'Book', ImageTags: { Primary: 'pbk1' }, UserData: { PlaybackPositionTicks: 100 } }],
                        resumeAudioItems: [],
                        nextUpItems: [{ Id: 'nx_1', Name: 'Hello, Ms. Cobel', SeriesId: 's_1', SeriesName: 'Severance', ParentIndexNumber: 2, IndexNumber: 1, Type: 'Episode', ImageTags: { Primary: 'pnx1' } }],
                        favoriteItems: [],
                        allMovies: [{ Id: 'm_fresh', Name: 'Dune: Part Two', Type: 'Movie', CommunityRating: 8.6, ImageTags: { Primary: 'p_mf' }, BackdropImageTags: ['bmf'] }],
                        allSeries: [{ Id: 's_1', Name: 'Severance', Type: 'Series', CommunityRating: 8.8, ImageTags: { Primary: 'p_s1' }, BackdropImageTags: ['bs1'] }],
                        collectionsItems: [],
                        filteredHeroPool: [],
                        popularScores: {},
                        totalMoviesCount: 2,
                        totalSeriesCount: 2,
                        totalCollectionsCount: 0,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/LiveTv/Channels')) {
                    return new Response(JSON.stringify({
                        Items: [{
                            Id: 'ch_23',
                            Name: 'HBO HD',
                            Number: '201',
                            Type: 'TvChannel',
                            ChannelType: 'TV',
                            ImageTags: { Primary: 'ch23' },
                            UserData: { IsFavorite: true },
                        }],
                        TotalRecordCount: 1,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/Users/Me')) {
                    return new Response(JSON.stringify({ Id: prof23.jellyfinUserId, Name: 'Owner', Policy: { IsAdministrator: true, EnableLiveTvAccess: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return new Response(JSON.stringify({ Items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            },
        };
        win23.window = win23;
        win23.self = win23;
        vm.runInContext(combinedJs, vm.createContext(win23));
        await new Promise((r) => setTimeout(r, 90));

        const hub23 = doc23.getElementById('streamflix-cinema-hub');
        const html23 = hub23.innerHTML;
        const rowIds23 = Array.from(html23.matchAll(/data-row-id="([^"]+)"/g), (m) => m[1]);
        const expectedPrefix = [
            'mymedia',
            'resume',
            'nextup',
            `latest-${idAnimeShows}`,
            `latest-${idMovies}`,
            `latest-${idAnimeMovies}`,
            `latest-${idShows}`,
            'resumebook',
            'livetv-home',
        ];
        assert.deepEqual(
            rowIds23.slice(0, expectedPrefix.length),
            expectedPrefix,
            'Home Screen rows must follow exact Jellyfin Home Sections 1–9 AND Configured Library Order (OrderedViews) (#23)'
        );

        // Verify My Media tiles respect OrderedViews and exclude MyMediaExcludes
        const myMediaIds = Array.from(html23.matchAll(/data-mymedia-id="([^"]+)"/g), (m) => m[1]);
        assert.deepEqual(
            myMediaIds,
            [idAnimeShows, idMovies, idAnimeMovies, idShows],
            'My Media library tiles must follow Configured Library Order and omit MyMediaExcludes (#23)'
        );

        // Verify Top Navigation Bar pills respect OrderedViews (Movies before Shows, Anime Shows before Anime Movies)
        const navPillIds = Array.from(html23.matchAll(/data-cat-id="([^"]+)"/g), (m) => m[1]);
        assert.ok(
            navPillIds.indexOf('movies') < navPillIds.indexOf('series'),
            'Top Nav Bar must place Movies before Shows when Movies precedes TV Shows in OrderedViews (#23)'
        );
        assert.ok(
            navPillIds.indexOf(`lib:${idAnimeShows}`) < navPillIds.indexOf(`lib:${idAnimeMovies}`),
            'Top Nav Bar library pills must follow Configured Library Order instead of alphabetical order (#23)'
        );

        // Verify HidePlayedInLatest filters out watched items from Recently Added rows
        assert.doesNotMatch(html23, /Already Watched Film/, 'HidePlayedInLatest must hide watched items from Recently Added rows (#23)');
        assert.match(html23, /Dune: Part Two/, 'Unwatched items must render in Recently Added rows (#23)');

        // Verify saving #/mypreferenceshome.html (POST /DisplayPreferences/usersettings) immediately invalidates cache & reorders Home
        currentHomeSections = ['livetv', 'smalllibrarytiles', 'resume', 'none', 'none', 'none', 'none', 'none', 'none', 'none'];
        await win23.fetch(`https://jellyfin.example.com/DisplayPreferences/usersettings?userId=${prof23.jellyfinUserId}&client=emby`, {
            method: 'POST',
            body: JSON.stringify({ CustomPrefs: { homesection0: 'livetv', homesection1: 'smalllibrarytiles', homesection2: 'resume' } }),
        });
        await new Promise((r) => setTimeout(r, 75));
        const updatedRowIds = Array.from(hub23.innerHTML.matchAll(/data-row-id="([^"]+)"/g), (m) => m[1]);
        assert.deepEqual(
            updatedRowIds.slice(0, 3),
            ['livetv-home', 'mymedia', 'resume'],
            'Saving Jellyfin Home Preferences must immediately invalidate SWR cache and update Home row order (#23)'
        );
        assert.equal(updatedRowIds.includes('nextup'), false, 'Setting Next Up to None in Jellyfin Home Preferences must hide Next Up on Home (#23)');
        assert.match(combinedJs, /streamflix-kids-bedtime-opt'\s*\+\s*\(draft\.isKids\s*\?\s*''\s*:\s*' is-hidden'\)/, 'Bedtime Window customization must only appear for Kids profiles');
        assert.match(combinedJs, /!p\.isKids\s*\|\|\s*p\.isAdmin\s*\|\|\s*!p\.bedtimeStart/, 'Bedtime lock enforcement must only apply to Kids profiles');
        assert.equal(doc23.getElementById('streamflix-header-bell-btn'), null, 'Header notification bell icon must not be rendered');
        console.log('[PASS] Issue #23 Jellyfin Home Sections 1–9, Configured Library Order (OrderedViews), HidePlayedInLatest & Live Sync verified');
    }

    // -------------------------------------------------------------------------
    // v0.9.9 Feature & Declutter Suite: Rich Detail Badges toggle, Series Shuffle,
    // Skip Intro Pill, Visual Presets & Card Density, Audio Mini-Player & Watch Activity
    // -------------------------------------------------------------------------
    {
        const ls99 = makeStorage();
        const ss99 = makeStorage();
        const doc99 = createLiveTvHubDom();
        const body99 = doc99.body;

        const prof99 = {
            id: 'prof_99',
            name: 'Alex',
            icon: '🎬',
            color: '#E50914',
            isAdmin: true,
            isOwner: true,
            isKids: false,
            allowLiveTv: false,
            canActivate: true,
            jellyfinUserId: '99999999999999999999999999999999',
            jellyfinUsername: 'Alex',
            accessToken: 'tok_99',
        };
        ls99.setItem('streamflix_session_v7', JSON.stringify({
            token: 'signed.99.token',
            email: 'alex@example.com',
            authKind: 'google',
            isAdmin: true,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }));
        ls99.setItem('jellyfin_credentials', JSON.stringify({
            Servers: [{ Id: 'srv_99', UserId: prof99.jellyfinUserId, AccessToken: 'tok_99', ManualAddress: 'https://jellyfin.example.com' }],
        }));
        ls99.setItem('streamflix_active_profile_v64', JSON.stringify(prof99));
        ss99.setItem('streamflix_tab_profile_v1', JSON.stringify(prof99));

        const idSeries99 = 'b9999999999999999999999999999991';
        const idAudio99  = 'a9999999999999999999999999999992';
        const idEp1_99   = 'e9999999999999999999999999999993';
        const idEp2_99   = 'e9999999999999999999999999999994';

        const seriesItem99 = {
            Id: idSeries99,
            Name: 'Cosmos Laundromat',
            Type: 'Series',
            ProductionYear: 2015,
            OfficialRating: 'PG',
            CommunityRating: 7.8,
            CriticRating: 94,
            RunTimeTicks: 7200000000,
            Genres: ['Animation', 'Sci-Fi'],
            Studios: [{ Name: 'Blender Studio' }],
            Overview: 'A sheep steps through a portal into infinite worlds.',
            ImageTags: { Primary: 'p_cos' },
            BackdropImageTags: ['b_cos'],
            ExternalUrls: [{ Name: 'IMDb', Url: 'https://www.imdb.com/title/tt4938464' }],
            MediaStreams: [
                { Type: 'Video', Index: 0, Codec: 'hevc', Width: 3840, Height: 2160, VideoRange: 'HDR', VideoRangeType: 'DOVIWithHDR10', DisplayTitle: '4K Dolby Vision' },
                { Type: 'Audio', Index: 1, Codec: 'eac3', Profile: 'Dolby Atmos', Channels: 6, Language: 'eng', IsDefault: true, DisplayTitle: 'English Atmos 5.1' },
                { Type: 'Subtitle', Index: 2, Codec: 'subrip', Language: 'eng', IsDefault: true, DisplayTitle: 'English SDH' },
            ],
        };
        const audioItem99 = {
            Id: idAudio99,
            Name: 'Snow Fight',
            Album: 'Sintel OST',
            Artists: ['Jan Morgenstern'],
            Type: 'Audio',
            RunTimeTicks: 1800000000,
            ImageTags: { Primary: 'p_aud' },
            UserData: { PlaybackPositionTicks: 300000000 },
        };

        let richBadgesCfg = true;
        let visualPresetCfg = 'oled';
        let cardDensityCfg = 'large';
        let uiScaleCfg = 'large';
        let uiLanguageCfg = 'auto';
        const loc99 = {
            href: 'https://jellyfin.example.com/web/index.html#/home',
            origin: 'https://jellyfin.example.com',
            pathname: '/web/index.html',
            search: '',
            hash: '#/home',
        };
        const makePubCfg99 = () => ({
            version: '1.0.0.2',
            serverId: 'srv_99',
            enableStreamFlixUi: true,
            requireGoogleAuth: true,
            enableGoogleSignIn: true,
            googleConfigured: true,
            hasAccess: true,
            isAdmin: true,
            enableWatchTogether: true,
            enableRichDetailBadges: richBadgesCfg,
            enableSkipIntro: true,
            visualPreset: visualPresetCfg,
            cardDensity: cardDensityCfg,
            uiScale: uiScaleCfg,
            uiLanguage: uiLanguageCfg,
            profiles: [prof99],
        });

        const win99 = {
            location: loc99,
            history: { length: 1, replaceState() {}, pushState() {}, back() {} },
            document: doc99,
            localStorage: ls99,
            sessionStorage: ss99,
            navigator: { userAgent: 'Mozilla/5.0 Chrome/128.0', maxTouchPoints: 0 },
            innerWidth: 1440,
            innerHeight: 900,
            screen: { width: 1920, height: 1080 },
            matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
            getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', getPropertyValue: () => '' }),
            requestAnimationFrame: (fn) => setTimeout(fn, 0),
            cancelAnimationFrame: clearTimeout,
            setTimeout,
            clearTimeout,
            setInterval: () => 1,
            clearInterval() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() {},
            scrollTo() {},
            CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            Event: class { constructor(t) { this.type = t; } },
            MutationObserver: class { observe() {} disconnect() {} },
            IntersectionObserver: class { observe() {} disconnect() {} },
            AbortController,
            URL,
            URLSearchParams,
            Headers,
            Response,
            ApiClient: {
                _serverInfo: { Id: 'srv_99', UserId: prof99.jellyfinUserId, AccessToken: 'tok_99' },
                accessToken: () => 'tok_99',
                getCurrentUserId: () => prof99.jellyfinUserId,
                serverId: () => 'srv_99',
                deviceId: () => 'dev_99',
            },
            fetch: async (input, init) => {
                const u = typeof input === 'string' ? input : input.url;
                if (u.includes('/StreamFlix/PublicConfig')) {
                    return new Response(JSON.stringify(makePubCfg99()), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/StreamFlix/Hub/Bootstrap')) {
                    return new Response(JSON.stringify({
                        userId: prof99.jellyfinUserId,
                        serverId: 'srv_99',
                        views: [{ Id: 'c9999999999999999999999999999999', Name: 'Shows', CollectionType: 'tvshows' }],
                        userHomePreferences: { hasCustomHomeSections: false, homeSections: [], orderedViews: [], latestItemsExcludes: [], myMediaExcludes: [], hidePlayedInLatest: false },
                        libraryLatest: [],
                        resumeItems: [seriesItem99],
                        resumeAudioItems: [audioItem99],
                        resumeBookItems: [],
                        nextUpItems: [],
                        favoriteItems: [],
                        allMovies: [],
                        allSeries: [seriesItem99],
                        collectionsItems: [],
                        filteredHeroPool: [seriesItem99],
                        popularScores: {},
                        totalMoviesCount: 0,
                        totalSeriesCount: 1,
                        totalCollectionsCount: 0,
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/Shows/') && u.includes('/Episodes')) {
                    return new Response(JSON.stringify({
                        Items: [
                            { Id: idEp1_99, Name: 'First Cycle', SeriesId: idSeries99, SeriesName: 'Cosmos Laundromat', Type: 'Episode', ParentIndexNumber: 1, IndexNumber: 1, RunTimeTicks: 7200000000 },
                            { Id: idEp2_99, Name: 'Second Cycle', SeriesId: idSeries99, SeriesName: 'Cosmos Laundromat', Type: 'Episode', ParentIndexNumber: 1, IndexNumber: 2, RunTimeTicks: 7000000000 },
                        ],
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/IntroSkipperSegments')) {
                    return new Response(JSON.stringify({ Introduction: { Start: 10, End: 76 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/MediaSegments/')) {
                    return new Response(JSON.stringify({ Items: [{ Type: 'Intro', StartTicks: 100000000, EndTicks: 760000000 }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes('/Sessions')) {
                    if (init && init.method === 'POST') {
                        return new Response(null, { status: 204 });
                    }
                    return new Response(JSON.stringify([{
                        Id: 'sess_99',
                        PlayState: { AudioStreamIndex: 1, SubtitleStreamIndex: 2 },
                        NowPlayingItem: { ...seriesItem99, Id: idEp1_99, Type: 'Episode', SeriesId: idSeries99, SeriesName: 'Cosmos Laundromat', ParentIndexNumber: 1, IndexNumber: 1, Name: 'First Cycle' },
                    }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes(idSeries99) || u.includes(idEp1_99)) {
                    return new Response(JSON.stringify(seriesItem99), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                if (u.includes(idAudio99)) {
                    return new Response(JSON.stringify(audioItem99), { status: 200, headers: { 'Content-Type': 'application/json' } });
                }
                return new Response(JSON.stringify({ Items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
            },
        };
        win99.window = win99;
        win99.self = win99;
        vm.runInContext(combinedJs, vm.createContext(win99));
        await new Promise((r) => setTimeout(r, 90));

        // 1. Visual Preset & Card Density applied from PublicConfig
        assert.equal(body99.getAttribute('data-bfx-preset'), 'oled', 'VisualPreset must apply data-bfx-preset="oled" on body');
        assert.equal(body99.getAttribute('data-bfx-density'), 'large', 'CardDensity must apply data-bfx-density="large" on body');

        // 2. Detail Modal with EnableRichDetailBadges=true + 2-column credits + More menu + Series Shuffle
        assert.match(combinedJs, /id="streamflix-modal-quality-badges"/, 'Detail modal must include quality badges slot');
        assert.match(combinedJs, /id="streamflix-modal-more-btn"/, 'Detail modal must include decluttered More Options button');
        assert.match(combinedJs, /id="streamflix-modal-shuffle-ep-btn"/, 'Series detail modal must include episode Shuffle button');

        const hub99 = doc99.getElementById('streamflix-cinema-hub');
        assert.ok(hub99, 'Cinema hub must mount for v0.9.9 suite');

        // 3. Compact Account Dropdown (no Watch Activity or Appearance & Layout in menu; Settings + side-by-side Admin/Dashboard)
        const profBtn99 = doc99.getElementById('streamflix-header-profile-btn');
        assert.ok(profBtn99, 'Header profile button must mount');
        profBtn99.click();
        assert.equal(doc99.getElementById('streamflix-dd-watch-activity'), null, 'Watch Activity must be removed from Account Dropdown');
        assert.equal(doc99.getElementById('streamflix-dd-appearance'), null, 'Appearance & Layout must be moved out of Account Dropdown into Settings');
        const settingsBtn99 = doc99.getElementById('streamflix-dd-user-prefs');
        assert.ok(settingsBtn99 && />Settings</.test(settingsBtn99.innerHTML), 'Account dropdown must expose concise Settings item');
        assert.ok(doc99.getElementById('streamflix-dd-plugin-settings') && doc99.getElementById('streamflix-dd-dashboard'), 'Admin account dropdown must expose side-by-side StreamFlix & Dashboard buttons');
        assert.doesNotMatch(combinedJs, /Profiles\/Activity|openWatchActivityModal/, 'Watch Activity client/API hooks must be completely removed');
        assert.match(combinedJs, /data-bfx-customize-nav="1"[\s\S]*?Appearance, Navigation &amp; Home Layout/, 'User Settings must expose Appearance, Navigation & Home Layout card');

        // 3b. Organized & Decluttered User Settings Menu (#/mypreferencesmenu)
        assert.match(combinedJs, /data-bfx-group="appearance"/, 'Settings menu must group Appearance & Home together');
        assert.match(combinedJs, /data-bfx-group="playback"/, 'Settings menu must group Playback & Subtitles together');
        assert.match(combinedJs, /data-bfx-group="display"/, 'Settings menu must group Display & Libraries together');
        assert.match(combinedJs, /id="bfx-prefs-admin-group"/, 'Settings menu must consolidate Administration into a single unified group');
        assert.match(combinedJs, /data-bfx-group="account"/, 'Settings menu must group Account & Session together');
        assert.match(combinedJs, /Libraries & Home Sections/, 'Settings menu must clarify native Home row as Libraries & Home Sections');
        assert.match(combinedJs, /Account & Password/, 'Settings menu must clarify native Profile row as Account & Password');
        assert.match(combinedJs, /data-bfx-vis-preset-pill="1"/, 'Appearance row must live-sync active visual preset pill');

        // 4. Persistent Music & Audiobook Glass Mini-Player + Skip Intro Pill regex & OSD checks
        assert.match(combinedJs, /id\s*=\s*'bfx-audio-miniplayer'|bfx-audio-miniplayer/, 'Persistent glass audio mini-player must be wired');
        assert.match(combinedJs, /IntroSkipperSegments/, 'Intro Skipper v2 endpoint must be supported in Skip Intro engine');
        assert.match(combinedJs, /IntroTimestamps/, 'Intro Skipper v1 endpoint must be supported in Skip Intro engine');
        assert.match(combinedJs, /\/MediaSegments\//, 'Jellyfin 10.10+/12 MediaSegments endpoint must be supported in Skip Intro engine');
        assert.match(combinedJs, /streamflix-osd-skip-pill/, 'Upgraded frosted-glass OSD Skip Intro pill must be wired');
        assert.doesNotMatch(combinedJs, /\/Download\?api_key=/, 'Audio & media Download fallback URLs must use native ?ApiKey= instead of legacy ?api_key=');
        assert.match(css02, /body\.bfx-active\.streamflix-modal-open/, 'Modal scroll lock must be scoped to body.bfx-active.streamflix-modal-open');

        // 5. Live PublicConfig visual preset, 2 UI sizes & multi-language refresh + Sign-Out cleanup
        assert.equal(body99.getAttribute('data-bfx-ui-size'), 'large', 'Initial PublicConfig uiScale="large" must set data-bfx-ui-size="large" on body');
        assert.equal(body99.getAttribute('data-bfx-lang'), 'en', 'Initial PublicConfig uiLanguage="auto" must resolve to "en"');
        richBadgesCfg = false;
        visualPresetCfg = 'midnight';
        cardDensityCfg = 'compact';
        uiScaleCfg = 'standard';
        uiLanguageCfg = 'es';
        await win99.__STREAMFLIX_REFRESH_CONFIG__();
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(body99.getAttribute('data-bfx-preset'), 'midnight', 'Live PublicConfig refresh must immediately update data-bfx-preset on body');
        assert.equal(body99.getAttribute('data-bfx-density'), 'compact', 'Live PublicConfig refresh must immediately update data-bfx-density on body');
        assert.equal(body99.getAttribute('data-bfx-ui-size'), 'standard', 'Live PublicConfig refresh must immediately update data-bfx-ui-size on body');
        assert.equal(body99.getAttribute('data-bfx-lang'), 'es', 'Live PublicConfig refresh must immediately update data-bfx-lang on body');
        profBtn99.click(); // close EN dropdown
        profBtn99.click(); // reopen in ES
        const settingsBtnEs = doc99.getElementById('streamflix-dd-user-prefs');
        assert.ok(settingsBtnEs && />Ajustes</.test(settingsBtnEs.innerHTML), 'Spanish UI language must localize Settings to Ajustes in Account Dropdown');

        win99.__STREAMFLIX_SIGN_OUT_LOCAL__(true);
        assert.equal(doc99.getElementById('bfx-audio-miniplayer'), null, 'Household sign-out must remove #bfx-audio-miniplayer');
        assert.equal(doc99.getElementById('bfx-audio-engine'), null, 'Household sign-out must remove #bfx-audio-engine');
        assert.equal(body99.classList.contains('streamflix-modal-open'), false, 'Household sign-out must clear streamflix-modal-open class');

        // 6. Security & cross-engine CSS/UI stability guards
        const css03 = fs.readFileSync(path.join(cssDir, '03-header-hero-and-hub-cards.css'), 'utf8');
        assert.match(css03, /@supports\s*\(color:\s*color-mix\(/, 'Brand wordmark must wrap color-mix() in @supports for Chromium < 111 / QtWebEngine 5.15 compatibility');
        assert.doesNotMatch(css03, /streamflixSpin\b/, 'CSS animations must reference existing @keyframes streamflix-spin');
        assert.match(combinedJs, /function closeEmbeddedStreamFlixSettingsModal\b/, 'Embedded Plugin Settings modal must expose centralized teardown helper');
        assert.match(combinedJs, /playItemImmediately\(ep,\s*null,\s*null\)/, 'OSD episode transition must invoke seamless in-place playback without stale stream indices');
        console.log('[PASS] v0.9.9 Visual Presets, Rich Detail Badges, Decluttered Editorial Modal, Compact Account Menu, Settings Appearance Card, Skip Intro Pill & Audio Mini-Player verified');

        // 7. v1.0.0-dev checks: Subpath detection, Zero-Flash curtain dismissal, Server-Synced Profile Prefs, Error Code Reference & 60s Setup Wizard
        const configHtmlV1 = configHtml;
        assert.match(configHtmlV1, /id="StreamFlixSetupWizardModal"/, 'Admin console must include 60-Second Guided Setup Wizard modal');
        assert.match(configHtmlV1, /data-cfg-tab="errors"/, 'Admin console must expose dedicated Error Codes reference tab');
        assert.match(configHtmlV1, /id="StreamFlixRepairProfilesBtn"/, 'System & Backup must expose 1-click Repair Profile Links button');
        assert.match(configHtmlV1, /id="StreamFlixExportIncludeSecrets"/, 'System & Backup must expose optional Include Secrets migration toggle');
        assert.match(combinedJs, /function resolveDetectedSubpathPrefix\b/, 'Client must include Jellyfin subpath BaseUrl resolver');
        assert.match(combinedJs, /function dismissStreamFlixBootCurtain\b/, 'Client must dismiss zero-flash #sf-boot-curtain on mount');
        assert.match(combinedJs, /function syncProfileUiPreferencesToServer\b/, 'Client must sync per-profile UI preferences to server');
        assert.match(combinedJs, /function openErrorCodeReferenceModal\b/, 'Client must expose Error Code Reference redirect/lookup handler');
        assert.match(combinedJs, /function getStreamFlixErrorDocsUrl\b/, 'Client must resolve external GitHub ERROR_CODES.md URLs');
        assert.doesNotMatch(combinedJs, /STREAMFLIX_FALLBACK_ERROR_GUIDE/, 'Error code prose table must live on GitHub rather than inside the plugin bundle');
        assert.match(configHtmlV1, /id="StreamFlixOpenGitHubErrorsBtn"/, 'Admin Error Codes tab must redirect to external GitHub ERROR_CODES.md');
        assert.match(combinedJs, /function autoSelectGoogleCastFromPlayOnSheet\b/, 'Cast action must bypass single-step Play On -> Google Cast intermediary');
        assert.match(combinedJs, /data-id="Google Cast"/, 'Cast matcher must match upstream Jellyfin Web actionSheet data-id="Google Cast"');
        assert.match(combinedJs, /#app-remote-play-menu:not\(\.MuiModal-hidden\)/, 'Cast matcher must handle keepMounted React #app-remote-play-menu');
        assert.match(css03, /body\.bfx-cast-probing\s+\.actionSheet/, 'CSS must hide transient Play On sheet during direct Google Cast probing');
        assert.match(css01, /data-bfx-ui-size="large"/, 'CSS must define whole-interface Large UI size scale rules');
        assert.match(combinedJs, /var SF_SUPPORTED_LANGUAGES\s*=/, 'Client must include 14-language + Auto localization engine');
        assert.match(configHtmlV1, /id="UiScale"/, 'Admin console must expose Default UI Size selector');
        assert.match(configHtmlV1, /id="UiLanguage"/, 'Admin console must expose Default UI Language selector');
        assert.match(css03, /\.streamflix-paddle\s*\{[\s\S]*?z-index:\s*40;/, 'Carousel < / > paddles must sit above hovered Top 10 & poster cards');
        assert.match(combinedJs, /function suppressHoverPreview\b/, 'Clicking or hovering carousel < / > paddles must suppress hover preview popups');
        assert.match(combinedJs, /function isCardMostlyClippedInCarousel\b/, 'Clipped edge cards under carousel paddles must not open hover previews');
        const css08 = fs.readFileSync(path.join(cssDir, '08-user-settings-and-mobile-dock.css'), 'utf8');
        assert.match(combinedJs, /function pickControllableSessionFromList\b/, 'OSD track switcher must resolve SupportsRemoteControl session (#24)');
        assert.match(combinedJs, /function isSafeJellyfinSessionId\b/, 'OSD track switcher must validate session IDs and scope to active user (#24)');
        assert.match(css08, /body\.bfx-settings-subpage\s+label\.checkboxContainer\.emby-checkbox-label/, 'CSS must prevent checkbox overlap when <label> is itself .checkboxContainer (#25)');
        assert.match(css08, /body\.bfx-settings-subpage\s+\.userPreferencesPage\s+form\s+\.MuiFilledInput-root/, 'CSS must theme Jellyfin React/MUI Display settings controls (#26)');
        assert.equal(doc99.documentElement.getAttribute('data-sf-ready'), '1', 'Bootstrap must set data-sf-ready="1" to lift zero-flash cloak');

        // 8. v1.0.6-rc.1 checks: Unified Monotonic Hero Progress Bar, Smooth Audio Fade + Off Option, Dynamic Because You Watched, Per-Series Track Memory, Non-Dashboard Theme & SW Skew Refresh
        assert.match(combinedJs, /function onHeroTrailerStartedForSlide\b/, 'Hero billboard must transition smoothly into video phase without resetting progress');
        assert.match(combinedJs, /function fadeHeroTrailerVolume\b/, 'Hero trailer must ramp audio volume smoothly via cosine ease-in-out');
        assert.match(combinedJs, /function isHeroTrailerAudioAllowed\b/, 'Hero trailer must enforce server-wide allowHeroTrailerAudio off toggle');
        assert.doesNotMatch(combinedJs, /stopHeroVideoPreview\(true\);\s*restartHeroTimer\(\);/, 'Ending a Hero trailer preview must NEVER call restartHeroTimer() and reset progress to 0');
        assert.match(combinedJs, /function recordSeriesTrackPreference\b/, 'OSD track switcher must persist per-series audio & subtitle preferences');
        assert.match(combinedJs, /function maybeApplyRememberedSeriesTracks\b/, 'OSD track switcher must auto-apply remembered audio & subtitle streams on subsequent episodes');
        assert.match(combinedJs, /function checkServiceWorkerVersionSkew\b/, 'Client must detect stale service-worker bundle skew and refresh safely');
        assert.match(css08, /body\.bfx-active:not\(\.bfx-admin-route\):not\(\.dashboardDocument\)/, 'Non-dashboard dark cinema theme must strictly exclude Dashboard routes');
        assert.match(configHtmlV1, /id="HeroTrailerPreviewSeconds"/, 'Admin console must expose Hero Trailer Preview Duration selector');
        assert.match(configHtmlV1, /id="AllowHeroTrailerAudio"/, 'Admin console must expose Allow Hero Trailer Audio toggle');
        assert.match(configHtmlV1, /id="StreamFlixImportPreviewModal"/, 'Admin console must expose interactive Import Preview & Scope modal');
        console.log('[PASS] v1.0 Zero-Flash Cloak, Unified Hero Progress Bar, Audio Fade, Dynamic Because You Watched, Series Track Memory, Non-Dashboard Theme & Backup Preview verified');

        // 9. v1.0.6-rc.2 checks: Unpaused Slide 1 Hero Trailer, OIDC GA (Out of Beta), External GitHub Error Docs, Quota Eviction, AbortController Epochs, Fault Boundaries & Self-Signed Seerr Toggle
        assert.doesNotMatch(combinedJs, /sendCommandToYouTubeRelay\(activeHeroYtIframe,\s*'pauseVideo'/, 'Hero trailer must never dispatch pauseVideo or start paused on Slide 1');
        assert.doesNotMatch(combinedJs, /heroVideoPausedByHover/, 'Hero billboard must not pause trailers on mouse hover or show pause/unpause UI');
        assert.doesNotMatch(configHtmlV1, /bfx-beta-tag/, 'Custom OpenID Connect (OIDC) must be graduated out of Beta in Admin UI');
        assert.match(configHtmlV1, /id="AllowSelfSignedSeerrCerts"/, 'Admin Seerr section must expose explicit self-signed HTTPS opt-in toggle');
        assert.match(combinedJs, /function pruneTransientStorageCaches\b/, 'Client must include multi-tier QuotaExceededError storage eviction');
        assert.match(combinedJs, /function abortNavigationEpoch\b/, 'Client must cancel superseded in-flight category/modal/profile requests via AbortController');
        assert.match(combinedJs, /function safeRenderBoundary\b/, 'Client must isolate card, row, modal, and OSD renders inside safeRenderBoundary');
        assert.match(combinedJs, /function safeHttpOrRelativeUrl\b/, 'Client must enforce strict URL/CSS scheme sanitization');
        const errorDocsMd = fs.readFileSync(path.join(cssDir, '../../../docs/wiki/Error-Codes.md'), 'utf8');
        for (const requiredCode of ['SF-BOOT-001', 'SF-AUTH-101', 'SF-OIDC-208', 'SF-PIN-312', 'SF-SEERR-402', 'SF-UI-801']) {
            assert.match(errorDocsMd, new RegExp('^##\\s+' + requiredCode + '\\b', 'm'), 'docs/wiki/Error-Codes.md must include heading anchor for ' + requiredCode);
        }
        assert.match(combinedJs, /data-ep-watched-id="/, 'Series Detail Modal episode rows must expose per-episode watched/unwatched toggle buttons (#27)');
        assert.match(combinedJs, /id="streamflix-modal-season-watched-btn"/, 'Series Detail Modal must expose per-season watched/unwatched toggle button (#27)');
        assert.match(combinedJs, /class="streamflix-ep-watched-badge"/, 'Watched episode rows must display a watched checkmark badge on episode thumbnails (#27)');

        // 10. v1.0.6-rc.3 checks: GitHub Issues #28 through #37
        const css06 = fs.readFileSync(path.join(cssDir, '06-login-top10-and-detail-modal.css'), 'utf8');
        const css07 = fs.readFileSync(path.join(cssDir, '07-guest-passes-seerr-and-devices.css'), 'utf8');
        // #28: Native app MUI back arrow + corner brand shift
        assert.match(css07, /ArrowBackIcon[\s\S]*?#bfx-fixed-corner-brand[\s\S]*?left:\s*64px\s*!important/, 'Native app MUI ArrowBackIcon must shift #bfx-fixed-corner-brand to left: 64px (#28)');
        assert.match(css07, /z-index:\s*9991\s*!important/, 'Native app MUI ArrowBackIcon button must sit above corner brand at z-index 9991 (#28)');
        assert.match(combinedJs, /function syncNativeAppMuiBackButtonState\b/, 'JS fallback class sync for MUI ArrowBackIcon must be defined (#28)');
        // #29: Unified 16.5px legacy checkboxes & wrapped mobile labels
        assert.match(css08, /\.emby-checkbox-label:not\(\.hide\)\s*>\s*\.checkboxOutline\s*\{[\s\S]*?width:\s*16\.5px\s*!important/, 'Legacy .emby-checkbox must use 16.5px box (#29)');
        assert.match(css08, /height:\s*auto\s*!important;\s*min-height:\s*38px\s*!important;\s*padding:\s*8px\s+12px\s+8px\s+46px\s*!important/, 'Settings checkbox labels must grow with wrapped text instead of overlapping descriptions (#29)');
        // #30: Subtitles trailing checkbox card merge
        assert.match(css08, /form\s*>\s*\.verticalSection:not\(\.hide\)\s*\+\s*\.checkboxContainer:not\(\.hide\)::before/, 'Trailing sibling .checkboxContainer on Subtitles settings must visually merge into .verticalSection card (#30)');
        assert.match(combinedJs, /function syncSubpageTrailingSectionCheckboxes\b/, 'JS fallback class sync for trailing section checkboxes must be defined (#30)');
        // #31: Touch bottom-sheet <select> picker
        assert.match(combinedJs, /function installTouchSelectBottomSheetInterceptor\b/, 'Coarse-pointer <select> bottom-sheet interceptor must be installed (#31)');
        assert.match(combinedJs, /function openStreamFlixSelectBottomSheet\b/, 'StreamFlix dark bottom-sheet <select> dialog builder must be defined (#31)');
        assert.match(css08, /\.bfx-touch-select-sheet\s*\{/, 'Bottom-sheet <select> picker styles must be present (#31)');
        // #32: Brand accent isolation (profile avatar color must NEVER hijack --bfx-accent) + red window header icon
        assert.doesNotMatch(combinedJs, /function applyProfileAccent[\s\S]{0,650}setProperty\('--bfx-accent'/, 'applyProfileAccent must NEVER overwrite --bfx-accent with the profile avatar color (#32)');
        assert.match(combinedJs, /root\.style\.setProperty\('--bfx-accent',\s*accentHex\)/, 'applyBrandAccentTheme must bind --bfx-accent to StreamFlix red / custom brand accent (#32)');
        assert.match(css08, /\.bfx-cs-head-ico\s*\{[\s\S]*?rgba\(229,\s*9,\s*20,\s*0\.16\)/, 'Modal header icon tile (.bfx-cs-head-ico) must use StreamFlix red instead of sky/indigo (#32)');
        // #33: Selected visual preset checkbox swatch
        assert.match(css06, /\.bfx-preset-tile\.is-active\s+\.bfx-preset-swatch\s*\{[\s\S]*?viewBox='0 0 24 24'/, 'Selected visual preset swatch must render as a StreamFlix-red checked square (#33)');
        // #34: StreamFlix modal 16.5px flex:none checkboxes
        assert.match(css08, /body\.bfx-active\s+\.streamflix-modal\s+input\[type="checkbox"\][\s\S]*?flex:\s*none\s*!important;[\s\S]*?width:\s*16\.5px\s*!important/, 'StreamFlix modal checkboxes must be fixed 16.5px flex:none boxes (#34)');
        // #35 & #41: Modal action ghost buttons match Save button (6px radius, exact 40px height compensating for 1px border)
        assert.match(css08, /body\.bfx-active\s+\.streamflix-modal-actions\s+\.streamflix-ghost-btn:not\(\.hide\)\s*\{[\s\S]*?border-radius:\s*6px\s*!important;[\s\S]*?padding:\s*10px\s+23px\s*!important;[\s\S]*?line-height:\s*18px\s*!important/, 'Modal action ghost buttons must match Save button 6px corners and exact 40px height (#35, #41)');
        // #36: Rounded-rectangle top bar matching Hero buttons (12px / 8px)
        assert.match(css03, /\.streamflix-FilterPills\s*\{[\s\S]*?border-radius:\s*12px;/, 'Top-bar .streamflix-FilterPills must use 12px rounded-rectangle corners (#36)');
        assert.match(css03, /\.streamflix-pill\s*\{[\s\S]*?border-radius:\s*8px;/, 'Top-bar .streamflix-pill tabs must use nested 8px corners (#36)');
        assert.match(css06, /body:not\(\.bfx-tv-mode\)\s+#streamflix-surprise-btn\s*\{[\s\S]*?border-radius:\s*12px;/, 'Top-bar #streamflix-surprise-btn must use 12px corners (#36)');
        // #37: Admin pages Save button & centered 16.5px legacy checkboxes
        assert.match(css08, /body\.bfx-admin-route\s+\.MuiButton-containedPrimary:not\(\.Mui-disabled\)/, 'Admin routes must style primary MUI and .button-submit buttons in StreamFlix red (#37)');
        assert.match(css08, /body\.bfx-admin-route\s+\.emby-checkbox-label:not\(\.hide\)\s*>\s*\.checkboxOutline/, 'Admin routes must style legacy .emby-checkbox controls as centered 16.5px StreamFlix checkboxes (#37)');
        // #38: Restrict "Who's watching?" picker & quick-switcher to Household Profiles while allowing admin Household/External control
        assert.match(combinedJs, /var householdProfiles = profiles\.filter\(function \(p\) \{ return !p\.isExternalUser; \}\);/, 'Profile Picker must filter out external user profiles when not in Manage mode (#38)');
        assert.match(combinedJs, /id="streamflix-prof-household"/, 'Profile Editor must expose admin Household Profile visibility toggle (#38)');
        assert.match(configHtmlV1, /data-act="toggle-household"/, 'Admin console profile cards must expose 1-click Household / External toggle (#38)');

        // UI & 3-Tab Profile Configurator Repolish
        assert.match(combinedJs, /data-prof-tab="identity"[\s\S]*?data-prof-tab="access"[\s\S]*?data-prof-tab="account"/, 'Profile Configurator must organize settings into 3 clean tabs (Profile & Avatar, Access & Parental, Account & Playback)');
        assert.match(combinedJs, /window\.__STREAMFLIX_OPEN_PROFILE_EDITOR__\s*=/, 'Client must expose __STREAMFLIX_OPEN_PROFILE_EDITOR__ for direct Admin Console profile editing');
        assert.match(css02, /\.streamflix-field\s*>\s*label:not\(\.streamflix-check\):not\(\.bfx-nav-cust-chip\)/, 'Field label uppercase rule must not override .streamflix-check or .bfx-nav-cust-chip labels');
        assert.match(configHtmlV1, /id="StreamFlixAddProfileAdminBtn"/, 'Admin Console Household Profiles section must provide a direct + Add Profile button');
        assert.match(configHtmlV1, /data-act="edit"/, 'Admin Console profile cards must provide a direct Edit action button');

        // #39: Hover preview Play/Resume rounded-rectangle shape & zero button clipping on narrow Top 10 cards
        const css04 = fs.readFileSync(path.join(cssDir, '04-hover-preview-and-player-osd.css'), 'utf8');
        const css05 = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
        assert.match(css04, /\.bfx-pv-play\s*\{[\s\S]*?border-radius:\s*9px;/, 'Hover preview Play/Resume button must match Hero rounded-rectangle shape rather than a 999px pill (#39)');
        assert.match(css04, /\.bfx-pv-play\s*\{[\s\S]*?flex:\s*0\s+1\s+auto;\s*min-width:\s*0;/, 'Hover preview Play/Resume button must shrink gracefully without pushing action buttons off-card (#39)');
        assert.match(css04, /\.bfx-pv-btn\s*\{[\s\S]*?flex:\s*0\s+0\s+34px;\s*width:\s*34px;\s*height:\s*34px;/, 'Hover preview circular action buttons must all fit inside narrow Top 10 preview cards (#39)');
        // #40: Consistent Hero brand-row ("S Film / S Series") & action-row vertical anchors + 0px subnav jump across hero/hero-less tabs
        assert.match(css03, /\.streamflix-hero-content-slot\s*\{[\s\S]*?min-height:\s*412px;/, 'Hero content slot must reserve consistent vertical height so S Film / S Series stays anchored across slides and tabs (#40)');
        assert.match(css03, /\.streamflix-hero-actions\s*\{\s*margin-top:\s*auto;/, 'Hero action row must pin to the bottom of .streamflix-hero-content-slot across slides (#40)');
        assert.match(css03, /#streamflix-cinema-hub:not\(\.streamflix-has-hero\)\s*>\s*\.streamflix-subnav[\s\S]*?margin-top:\s*var\(--bfx-subnav-top,\s*0px\);/, 'Hero-less tabs must offset .streamflix-subnav by --bfx-subnav-top so the top bar never jumps 10px (#40)');
        assert.match(combinedJs, /hub\.style\.setProperty\('--bfx-subnav-top',\s*subnavTop\s*\+\s*'px'\);\s*if\s*\(!hub\.classList\.contains\('streamflix-has-hero'\)\)/, 'syncHeroBleed must set --bfx-subnav-top before early-returning on hero-less tabs (#40)');
        assert.match(css05, /\.streamflix-hero-content-slot\s*\{\s*min-height:\s*252px;\s*\}/, 'Phone hero content slot must define responsive min-height (#40)');

        console.log('[PASS] v1.0.6-rc.6 UI Repolish + All 14 GitHub Issues (#27 through #40) verified');

        // 11. v1.0.6-rc.7 (1.0 Feature Freeze) checks: Custom Client API v1, GitHub Wiki Error Docs, Seerr Pinned Footer, UI Size Switcher & Hero Progress Sync
        assert.match(configHtmlV1, /id="EnableCustomClientApi"/, 'Admin Console must expose Custom Client API v1 master toggle');
        assert.match(configHtmlV1, /id="ClientApiScopesDetails"/, 'Admin Console must group Client API scopes inside a calm collapsible <details> drawer');
        assert.match(configHtmlV1, /id="StreamFlixOpenProxyGenBtn"/, 'Admin Console System & Backup must expose Reverse Proxy & fail2ban Config Generator');
        assert.doesNotMatch(configHtmlV1, /inside the plugin binary/i, 'Admin Console must not state that error docs are omitted from the plugin binary');
        assert.doesNotMatch(combinedJs, /inside the plugin binary/i, 'Client JS must not state that error docs are omitted from the plugin binary');
        assert.match(combinedJs, /https:\/\/github\.com\/streamflix-dev\/jellyfin-streamflix\/wiki\/Error-Codes/, 'Client error links must point to the official GitHub Wiki Error-Codes page');
        assert.match(css07, /#bfx-seerr-modal-root\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?max-height:\s*88vh;/, 'Seerr Request Modal root must be a bounded flex column so the Request button never clips off-screen');
        assert.match(css07, /\.bfx-seerr-foot\s*\{[\s\S]*?flex:\s*none;/, 'Seerr Request Modal footer (.bfx-seerr-foot) must remain pinned at the bottom');
        assert.match(combinedJs, /data-bfx-quick-uiscale="/, 'User Settings Hub must expose inline Standard | Large UI Size switcher pills');
        assert.match(combinedJs, /function syncPostPlaybackHubProgress\b/, 'Exiting playback must immediately sync PlaybackPositionTicks back to Hero & Continue Watching');
        assert.doesNotMatch(combinedJs, /if\s*\(intervalMs\s*<=\s*0\s*\|\|\s*prefersReducedMotion\(\)\)/, 'Hero progress timer must not freeze at 0% when OS reduced-motion is active');

        const wikiErrorDocsMd = fs.readFileSync(path.join(cssDir, '../../../docs/wiki/Error-Codes.md'), 'utf8');
        for (const wikiCode of ['SF-BOOT-001', 'SF-PROF-308', 'SF-API-901', 'SF-API-902', 'SF-API-903', 'SF-API-904', 'SF-API-905']) {
            assert.match(wikiErrorDocsMd, new RegExp('^##\\s+' + wikiCode + '\\b', 'm'), 'docs/wiki/Error-Codes.md must include heading anchor for ' + wikiCode);
        }
        const readmeMd = fs.readFileSync(path.join(cssDir, '../../../README.md'), 'utf8');
        assert.doesNotMatch(readmeMd, /^##\s+SF-BOOT-001\b/m, 'README.md must link to GitHub Wiki Error-Codes rather than embedding raw SF-* tables');
        assert.match(readmeMd, /StreamFlix `1\.0` Stable/i, 'README.md must document StreamFlix 1.0 Stable');
        console.log('[PASS] v1.0.6-rc.7 (1.0 Feature Freeze) Client API v1, GitHub Wiki, Seerr Footer, UI Size & Hero Progress checks verified');

        // 12. v1.0.6-rc.8 checks: Setup Wizard + Sign-In & SSO Client API Disable Toggle, OSD Network Recovery & Repo Hygiene
        assert.match(configHtmlV1, /id="WizClientApi"/, 'Guided Setup Wizard Step 4 must expose #WizClientApi enable/disable toggle');
        assert.match(configHtmlV1, /id="AuthMirrorEnableCustomClientApi"/, 'Sign-In & SSO tab must expose mirrored #AuthMirrorEnableCustomClientApi toggle');
        assert.match(configHtmlV1, /id="ClientApiDisabledHint"/, 'Admin Console must show #ClientApiDisabledHint confirmation callout when Client API is disabled');
        assert.match(combinedJs, /\.catch\(function\s*\(\)\s*\{\s*osdState\.fetching\s*=\s*false;\s*if\s*\(osdState\.infoTries\s*<\s*5\)\s*\{\s*osdState\.infoTries\+\+;\s*osdState\.infoFor\s*=\s*'';/, 'Video player refreshOsdInfo must reset osdState.infoFor on transient fetch failures so metadata retries recover');
        assert.ok(fs.existsSync(path.join(cssDir, '../../../.github/workflows/codeql.yml')), 'Repository must include CodeQL static security workflow');
        assert.ok(fs.existsSync(path.join(cssDir, '../../../.github/dependabot.yml')), 'Repository must include Dependabot configuration');
        assert.ok(fs.existsSync(path.join(cssDir, '../../../CONTRIBUTING.md')), 'Repository must include CONTRIBUTING.md');
        assert.ok(fs.existsSync(path.join(cssDir, '../../../CHANGELOG.md')), 'Repository must include CHANGELOG.md');
        console.log('[PASS] v1.0.6-rc.8 Setup Wizard & Dashboard API Disable Toggle, Player OSD Recovery & Repo Polish checks verified');

        // 13. v1.0.6-rc.9 Security Audit (SEC-01..07) & Option B Modular Architecture checks
        assert.match(combinedJs, /function openTvPairConfirmModal\b/, 'SEC-01: ?tvpair= URL handoff must open explicit user confirmation modal instead of silent auto-approval');
        assert.match(combinedJs, /return openTvPairConfirmModal\(code\);/, 'SEC-01: completePendingTvPairApprovalIfAny must delegate to openTvPairConfirmModal');
        assert.doesNotMatch(combinedJs, /adultPin:\s*String\(adultPin/, 'SEC-05: saveKidsExitSession must never store raw adultPin digits in sessionStorage');
        assert.match(combinedJs, /exitToken:\s*String\(exitToken/, 'SEC-05: saveKidsExitSession must store only server-signed exitToken');
        assert.ok(!fs.existsSync(path.join(rootDir, 'docs', 'ERROR_CODES.md')), 'Duplicate docs/ERROR_CODES.md must stay removed');
        assert.ok(!fs.existsSync(path.join(rootDir, 'docs', 'ERROR-CODES.md')), 'Duplicate docs/ERROR-CODES.md must stay removed');
        assert.ok(fs.existsSync(path.join(jsDir, '09a-smart-collections-and-catalog.js')), 'Option B: 09a-smart-collections-and-catalog.js must exist');
        assert.ok(fs.existsSync(path.join(jsDir, '09b-livetv-search-and-collections.js')), 'Option B: 09b-livetv-search-and-collections.js must exist');
        assert.ok(fs.existsSync(path.join(jsDir, '12b-kids-mode.js')), 'Option B: 12b-kids-mode.js must exist');
        assert.ok(fs.existsSync(path.join(jsDir, '12c-watch-together.js')), 'Option B: consolidated 12c-watch-together.js must exist');
        assert.ok(fs.existsSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.OidcAndRelay.cs')), 'Option B: StreamFlixController.OidcAndRelay.cs must exist');
        console.log('[PASS] v1.0.6-rc.9 Security Audit (SEC-01..07) & Option B Modular Architecture verified');

        // 14. GitHub Issues #41, #43, #44, #45, #46 regression checks
        assert.match(css02, /\.streamflix-btn-primary\s*\{[\s\S]*?padding:\s*11px\s+24px;[\s\S]*?line-height:\s*18px;/, '#41: .streamflix-btn-primary must have explicit 18px line-height + 11px vertical padding (40px)');
        assert.match(combinedJs, /function isPhotoMediaItem\(item\)/, '#44: Shared isPhotoMediaItem helper must centralize Photo/PhotoAlbum detection');
        assert.match(combinedJs, /var totalMins = Math\.round\(ticks \/ 600000000\);\s*if\s*\(totalMins <= 0\)\s*\{\s*return '';\s*\}/, '#44: formatRuntimeTicks must never render "0m" for sub-minute or photo items');
        assert.match(combinedJs, /var kicker = isPhotoHero\s*\?\s*'Photos'/, '#44: Photos library/item Hero must display "Photos" label instead of "Film"');
        assert.match(combinedJs, /activeHeroLibCt === 'homevideos' && \/photo\/i\.test\(activeHeroLibName\) && item\.Type !== 'Video'/, '#44: Home Videos & Photos library must preserve Video runtime/label for real video items');
        assert.match(configHtmlV1, /#StreamFlixConfigPage\s+\.emby-checkbox-label:not\(\.hide\)\s+\.checkboxLabel\s*\{\s*margin:0\s*!important;\s*padding:0\s*!important;/, '#45: Admin page .checkboxLabel must reset Jellyfin default left padding to prevent double-indent');
        assert.match(configHtmlV1, /#StreamFlixConfigPage\s+\.checkboxContainer\s+\.fieldDescription,[\s\S]*?margin:4px 0 0\s*!important;\s*padding-left:28px\s*!important/, '#45: Admin page checkbox descriptions must align with checkbox label left offset without left margin');
        assert.match(configHtmlV1, /#StreamFlixConfigPage\s+\.bfx-prof-name\s*\{[^}]*white-space:normal;\s*overflow-wrap:anywhere;/, '#45: Admin page profile names must wrap cleanly without ellipsis truncation');
        assert.match(configHtmlV1, /#StreamFlixConfigPage\s+select\[is="emby-select"\][\s\S]*?text-overflow:ellipsis\s*!important/, '#45: Admin page select fields must not clip text abruptly');
        assert.match(css08, /#myPreferencesMenuPage\.bfx-prefs-menu-enhanced\s+a\.emby-button:not\(\.listItem\)/, '#46: Settings menu block wrapper reset must not override direct a.listItem tiles such as 2FA');
        assert.match(css08, /#myPreferencesMenuPage\s+\.bfx-prefs-group-card\s*>\s*\.listItem\s+span\.material-icons:not\(\.listItemIcon\)\s*\{\s*display:\s*none\s*!important;/, '#46: Settings menu must hide duplicate trailing material-icons chevrons on 2FA / Metadata rows');
        assert.match(css08, /#myPreferencesMenuPage\s+\.bfx-prefs-group-card\s*>\s*\.listItem:hover\s+\.bfx-prefs-row-chev/, '#46: Direct .listItem tiles must match hover chevron animation');
        console.log('[PASS] GitHub Issues #41, #43, #44, #45 & #46 regression checks verified');

        // 15. 1.0 hardening audit (Option B) regression checks
        for (const deadFn of ['openHomeLayoutCustomizerModal', 'openWatchTogetherHubModal', 'initiateProfileSwitch', 'openProfilePickerOverlay', 'openStreamFlixAdminSettings']) {
            assert.doesNotMatch(combinedJs, new RegExp('\\b' + deadFn + '\\b'), 'H2: Command palette must not reference undefined ' + deadFn + '()');
        }
        assert.match(combinedJs, /window\.__STREAMFLIX_SWITCH_PROFILE__\(p\.id\)/, 'H2: Command palette profile actions must switch via __STREAMFLIX_SWITCH_PROFILE__');
        assert.match(combinedJs, /Fields=OfficialRating,Genres&SearchTerm=[\s\S]{0,200}?remoteItems = filterItemsForKidsMode\(/, 'H2: Command palette remote search must request rating/genre fields and apply the Kids filter');
        assert.match(combinedJs, /function getPersonalRowsKey\(userId\)[\s\S]*?state\.activeProfile\.id/, 'H3: Personal rows cache must be scoped per StreamFlix profile');
        assert.match(combinedJs, /state\.itemCache = \{\};\s*state\.personalRowsByUser = \{\};/, 'H3: Profile activation must reset cached personal rows');
        assert.doesNotMatch(combinedJs, /HUB_SWR_KEY_PREFIX/, 'H3: Classic hub SWR snapshot must not use an unscoped per-user key');
        assert.match(combinedJs, /function getClassicHubSwrKey\(userId\)\s*\{\s*return getHubSwrStorageKey\(userId\) \+ '_classic';/, 'H3: Classic hub SWR snapshot must be profile-scoped');
        const quickConnectNot = ':not(.hide):not(.bfx-prefs-hidden-row):not([data-bfx-row-kind="quickconnect"])';
        const prefsBaseIdx = css08.indexOf('a.emby-button.listItem' + quickConnectNot + ',');
        const prefsHoverIdx = css08.indexOf('a.emby-button' + quickConnectNot + ':hover');
        assert.ok(prefsBaseIdx > 0 && prefsHoverIdx > prefsBaseIdx, 'H6: #46 Settings row :hover background must come after the equal-specificity transparent base rule');
        const portalAppends = [...configJs.matchAll(/parentNode !== document\.body\)\s*\{\s*document\.body\.appendChild\((\w+)\)/g)].map((m) => m[1]);
        assert.ok(portalAppends.length >= 5, 'H7: Admin Console portal modals must be detected');
        for (const portalVar of new Set(portalAppends)) {
            assert.ok(configJs.includes(portalVar + ".classList.add('bfx-portal-backdrop')"), 'H7: Admin modal "' + portalVar + '" moved to <body> must add .bfx-portal-backdrop');
        }
        assert.match(configJs, /function closeProxyGenModal\(\)\s*\{[\s\S]*?page\.appendChild\(m\)/, 'H7: Proxy generator modal must re-parent into the page when closed');
        assert.match(configJs, /function openAdminProfileEditor\(profileId\)\s*\{\s*ensureClientBundle\(\)\.then\(/, 'Admin profile editor must wait for the client bundle before opening');
        const errorCodesCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Services', 'StreamFlixErrorCodes.cs'), 'utf8');
        const csCodes = [...new Set([...errorCodesCs.matchAll(/"(SF-[A-Z]+-\d+)"/g)].map((m) => m[1]))].sort();
        const wikiCodes = [...new Set([...wikiErrorDocsMd.matchAll(/^##\s+(SF-[A-Z]+-\d+)\b/gm)].map((m) => m[1]))].sort();
        assert.ok(csCodes.length >= 61, 'StreamFlixErrorCodes.cs must define the full SF-* catalog');
        assert.deepStrictEqual(wikiCodes, csCodes, 'docs/wiki/Error-Codes.md headings must match StreamFlixErrorCodes.cs 1-to-1');
        const wikiProxyMd = fs.readFileSync(path.join(rootDir, 'docs', 'wiki', 'Reverse-Proxy-and-Fail2Ban.md'), 'utf8');
        assert.doesNotMatch(wikiProxyMd, /StreamFlix AuthFailure/, 'Wiki fail2ban filter must not reference a log line StreamFlix never emits');
        assert.ok(wikiProxyMd.includes('failregex = ^.*Authentication request for .* has been denied \\(IP: "<HOST>"\\)\\..*$'), 'Wiki fail2ban filter must match the Admin generator regex');
        const wikiAuthMd = fs.readFileSync(path.join(rootDir, 'docs', 'wiki', 'Authentication-and-SSO.md'), 'utf8');
        assert.doesNotMatch(wikiAuthMd + wikiProxyMd, /StreamFlix\/Google\/Callback/, 'Wiki must not document the nonexistent /StreamFlix/Google/Callback redirect URI');

        // 16. Transport security, no-store headers, SHA-pinned workflows & release provenance
        const workflowsDir = path.join(rootDir, '.github', 'workflows');
        const workflowFiles = fs.readdirSync(workflowsDir).filter((f) => /\.ya?ml$/i.test(f));
        assert.ok(workflowFiles.length >= 4, 'All core GitHub workflow files must exist');
        for (const wf of workflowFiles) {
            const lines = fs.readFileSync(path.join(workflowsDir, wf), 'utf8').split(/\r?\n/);
            for (const line of lines) {
                const trimmed = line.replace(/^\s*-\s*/, '').trim();
                if (/^uses:\s*/.test(trimmed) && !/^uses:\s*\.\//.test(trimmed)) {
                    assert.match(trimmed, /^uses:\s*(['"]?)[^@\s'"]+@[0-9a-f]{40}\1(?:\s+#.*)?$/, `Workflow ${wf} action must be 40-char SHA-pinned: ${trimmed}`);
                }
            }
        }
        const buildPluginYml = fs.readFileSync(path.join(workflowsDir, 'build-plugin.yml'), 'utf8');
        assert.match(buildPluginYml, /SHA256SUMS\.txt/, 'build-plugin.yml must generate and attach SHA256SUMS.txt');
        assert.match(buildPluginYml, /actions\/attest-build-provenance@[0-9a-f]{40}/, 'build-plugin.yml must attest build provenance via SHA-pinned action');
        const ciDevYml = fs.readFileSync(path.join(workflowsDir, 'ci-dev.yml'), 'utf8');
        assert.match(ciDevYml, /Repository Security & Hygiene Gate/, 'ci-dev.yml must run the Repository Security & Hygiene Gate');

        const ctrlAuthCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Auth.cs'), 'utf8');
        const ctrlOidcCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.OidcAndRelay.cs'), 'utf8');
        const ctrlSeerrCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.SeerrAndShowcase.cs'), 'utf8');
        const ctrlGuestCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.GuestPasses.cs'), 'utf8');
        assert.match(ctrlAuthCs, /TestOAuthConfig\([\s\S]{0,120}SetNoStoreSecurityHeaders\(\);/, 'TestOAuthConfig must send no-store security headers');
        assert.match(ctrlOidcCs, /BeginOidcSignIn\([\s\S]{0,120}SetNoStoreSecurityHeaders\(\);/, 'BeginOidcSignIn must send no-store security headers');
        assert.match(ctrlOidcCs, /StartOidcSignIn\([\s\S]{0,220}SetNoStoreSecurityHeaders\(\);/, 'StartOidcSignIn must send no-store security headers');
        assert.match(ctrlOidcCs, /CompleteOidcHandoff\([\s\S]{0,120}SetNoStoreSecurityHeaders\(\);/, 'CompleteOidcHandoff must send no-store security headers');
        assert.match(ctrlOidcCs, /TestOidcConfig\([\s\S]{0,120}SetNoStoreSecurityHeaders\(\);/, 'TestOidcConfig must send no-store security headers');
        assert.match(ctrlSeerrCs, /GetPopularScores\([\s\S]{0,120}SetNoStoreSecurityHeaders\(\);/, 'GetPopularScores must send no-store security headers');
        assert.match(ctrlOidcCs, /AppendHandoffCookie\(/, 'OIDC handoff/state cookies must use HTTPS __Host- prefix helpers');
        assert.match(ctrlGuestCs, /AppendHandoffCookie\(/, 'Guest Pass handoff cookies must use HTTPS __Host- prefix helpers');

        // 17. Icon catalog completeness & 1.0 release version parity
        const iconPathsMatch = combinedJs.match(/var ICON_PATHS = \{([\s\S]*?)\n    \};/);
        assert.ok(iconPathsMatch, 'ICON_PATHS map must exist in client JS bundle');
        const definedIcons = new Set([...iconPathsMatch[1].matchAll(/^\s*['"]?([a-zA-Z0-9_]+)['"]?\s*:/gm)].map((m) => m[1]));
        const iconRefRe = /\b(?:icon|iconLabel)\(\s*(?:'([a-zA-Z0-9_]+)'|[^'"(),?]+\?\s*'([a-zA-Z0-9_]+)'\s*:\s*'([a-zA-Z0-9_]+)')|iconName\s*:\s*'([a-zA-Z0-9_]+)'/g;
        let ternaryIconRefs = 0;
        for (const m of combinedJs.matchAll(iconRefRe)) {
            if (m[2]) ternaryIconRefs++;
            for (const key of m.slice(1).filter(Boolean)) {
                assert.ok(definedIcons.has(key), `Unknown icon key "${key}" referenced in Web/js bundle`);
            }
        }
        assert.ok(ternaryIconRefs > 0, 'Icon key scan must cover ternary icon()/iconLabel() branches');
        const csprojText = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Jellyfin.Plugin.StreamFlix.csproj'), 'utf8');
        const buildYamlText = fs.readFileSync(path.join(rootDir, 'build.yaml'), 'utf8');
        const csprojVer = (csprojText.match(/<StreamFlixVersion[^>]*>([^<]+)<\/StreamFlixVersion>/) || [])[1];
        const jsVer = (combinedJs.match(/var VERSION = '([^']+)';/) || [])[1];
        const yamlVer = (buildYamlText.match(/^version:\s*"([^"]+)"/m) || [])[1];
        const wfVer = (buildPluginYml.match(/PLUGIN_VERSION:\s*"([^"]+)"/) || [])[1];
        assert.ok(csprojVer && csprojVer === jsVer && csprojVer === yamlVer && csprojVer === wfVer,
            `Version mismatch across .csproj (${csprojVer}), JS (${jsVer}), build.yaml (${yamlVer}), and build-plugin.yml (${wfVer})`);
        assert.match(css07, /\.bfx-seerr-card-cta\s*\{[^}]*flex:\s*1 1 0%?;[^}]*height:\s*28px;[^}]*border-radius:\s*8px;/, 'Seerr card CTA must use matched 28px height, 8px radius, and flex: 1 1 0 to prevent clipping on narrow cards');
        assert.match(css07, /\.bfx-seerr-card-cta\s*>\s*span:not\(\.bfx-qbtn-mini-spin\)\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/, 'Seerr card CTA text span must truncate cleanly without clipping its leading icon');
        assert.match(css07, /\.bfx-seerr-quick-btns\s+\.streamflix-qbtn\s*\{[^}]*width:\s*28px;[^}]*height:\s*28px;[^}]*border-radius:\s*8px;/, 'Seerr card details button must match the 28px height and 8px radius of the CTA');

        // 18. Same-Screen Co-Watching ("Watching on This Screen") & static-analysis hardening invariants
        const ctrlWpCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.WatchParty.cs'), 'utf8');
        const css09 = fs.readFileSync(path.join(cssDir, '09-kids-and-watch-together.css'), 'utf8');
        assert.match(ctrlWpCs, /\[HttpPost\("WatchParty\/CoWatchProgress"\)\]/, 'Co-Watch progress sync POST endpoint must exist');
        assert.match(ctrlWpCs, /SyncCoWatchProgress[\s\S]{0,600}SetNoStoreSecurityHeaders\(\);/, 'SyncCoWatchProgress must send no-store headers');
        assert.match(ctrlWpCs, /SyncCoWatchProgress[\s\S]{0,1200}IsGuestSession\(caller\)/, 'SyncCoWatchProgress must deny Guest Pass sessions');
        assert.match(ctrlWpCs, /SyncCoWatchProgress[\s\S]{0,1600}sourceProfile == null \? !effectiveAdmin : IsExternalUserProfile\(sourceProfile\)/, 'SyncCoWatchProgress must deny external and unmapped non-admin callers');
        assert.match(ctrlWpCs, /SyncCoWatchProgress[\s\S]{0,2200}TryConsumeRateWindow\(/, 'SyncCoWatchProgress must enforce rate limiting');
        assert.match(ctrlWpCs, /IsCoWatchPlayableItem\(libItem\)/, 'SyncCoWatchProgress must restrict targets to playable media');
        assert.match(ctrlWpCs, /IsKidsSafeOfficialRating\(/, 'SyncCoWatchProgress must enforce Kids rating checks on Kids target profiles');
        assert.match(ctrlWpCs, /SaveUserDataCompat\(/, 'SyncCoWatchProgress must use cross-ABI SaveUserDataCompat');
        assert.match(ctrlOidcCs, /LocalRedirect\(BuildOidcReturnUrl\(/, 'OIDC local return redirects must use LocalRedirect');
        assert.match(ctrlGuestCs, /LocalRedirect\(BuildGuestReturnUrl\(/, 'Guest Pass local return redirects must use LocalRedirect');
        assert.match(ctrlAuthCs, /first Google sign-in claimed; initial account added to Approved Google Accounts/, 'First-claim log must use a constant message');
        assert.doesNotMatch(ctrlAuthCs, /sign-in claimed[^\n]*\{Email\}/i, 'First-claim log must not include email addresses');
        assert.match(combinedJs, /CO_WATCH_PROFILES_KEY = 'streamflix_cowatch_profiles_v1'/, 'Co-watch tagged profiles must use per-tab sessionStorage key');
        assert.match(combinedJs, /\/StreamFlix\/WatchParty\/CoWatchProgress/, 'Frontend must POST co-watch playback progress to backend');
        assert.match(combinedJs, /onCoWatchVideoEvent\('ended'/, 'Video player ended event must flush co-watch completion');
        assert.match(combinedJs, /onCoWatchOsdTeardown\(osdState\.info, endedPosTicks/, 'Video player teardown must flush final co-watch progress for the resolved OSD item only');
        assert.match(combinedJs, /sanitizeCoWatchForActiveProfile\(\)/, 'Profile activation must sanitize active co-watch list');
        assert.match(combinedJs, /clearCoWatchProfiles\(\)/, 'Household sign-out must clear tagged co-watch profiles');
        assert.match(css09, /\.bfx-cowatch-card\s*\{/, 'Co-watch modal card styles must exist in 09-kids-and-watch-together.css');
        assert.match(css09, /\.bfx-cowatch-av\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/, 'Co-watch profile avatar must clip custom avatar photos cleanly');

        // 19. Empty-password linked profile Health Check warning & 1-click remediation invariants
        const ctrlHubCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.HubBootstrap.cs'), 'utf8');
        const ctrlMainCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.cs'), 'utf8');
        assert.match(ctrlHubCs, /\[HttpGet\("Admin\/HealthCheck"\)\][\s\S]{0,120}\[HttpGet\("AdminConfig\/HealthCheck"\)\]/, 'HealthCheck must serve both /StreamFlix/Admin/HealthCheck and /StreamFlix/AdminConfig/HealthCheck');
        assert.match(ctrlHubCs, /"SF-HC-11"[\s\S]{0,200}Linked Profile Password Security/, 'HealthCheck must include SF-HC-11 Linked Profile Password Security check');
        assert.match(ctrlHubCs, /\[HttpPost\("Admin\/RandomizeEmptyPasswords"\)\]/, 'Admin empty-password remediation endpoint must exist at POST /StreamFlix/Admin/RandomizeEmptyPasswords');
        assert.match(ctrlHubCs, /\[HttpPost\("AdminConfig\/RandomizeEmptyPasswords"\)\]/, 'Empty-password remediation endpoint must also exist at POST /StreamFlix/AdminConfig/RandomizeEmptyPasswords');
        const clearSeerrHandler = (configJs.match(/\$\('#ClearSeerrApiKeyBtn'\)\.addEventListener\('click', function \(\) \{[\s\S]*?\n\s*\}\);/) || [''])[0];
        assert.ok(clearSeerrHandler, '#ClearSeerrApiKeyBtn click handler must exist');
        assert.doesNotMatch(clearSeerrHandler, /cfg\.emptyPasswordProfiles/, '#ClearSeerrApiKeyBtn click handler must not reference out-of-scope cfg.emptyPasswordProfiles');
        assert.match(ctrlHubCs, /RandomizeEmptyProfilePasswords\(\)[\s\S]{0,350}SetNoStoreSecurityHeaders\(\);/, 'RandomizeEmptyProfilePasswords must send no-store security headers');
        assert.match(ctrlHubCs, /RandomizeEmptyProfilePasswords\(\)[\s\S]{0,550}IsEffectiveActiveAdmin\(caller\)/, 'RandomizeEmptyProfilePasswords must require an effective active admin');
        assert.match(ctrlHubCs, /RandomizeEmptyProfilePasswords\(\)[\s\S]{0,1100}TryConsumeRateWindow\(/, 'RandomizeEmptyProfilePasswords must enforce rate limiting');
        assert.match(ctrlHubCs, /RandomizeEmptyProfilePasswords\(\)[\s\S]{0,1500}Retry-After/, 'RandomizeEmptyProfilePasswords must set Retry-After header when rate limited');
        assert.match(ctrlHubCs, /RandomizeEmptyLinkedUserPasswordsAsync\(/, 'RandomizeEmptyProfilePasswords must delegate to RandomizeEmptyLinkedUserPasswordsAsync');
        assert.match(ctrlMainCs, /emptyPasswordProfiles\s*=/, 'AdminConfig response must surface emptyPasswordProfiles for immediate Profiles section warning');
        assert.match(configShellHtml, /id="StreamFlixEmptyPwdWarning"/, 'Admin Console Profiles section must include empty-password warning callout');
        assert.match(configShellHtml, /id="StreamFlixRandomizeEmptyPwdProfilesBtn"/, 'Admin Console Profiles section must include 1-click Randomize Empty Passwords button');
        assert.match(configShellHtml, /id="StreamFlixRandomizeEmptyPwdHealthBtn"/, 'Admin Console Health Check section must include 1-click Randomize Empty Passwords button');
        assert.match(configJs, /streamflixApi\('GET', 'Admin\/HealthCheck'\)/, 'Admin Console Health Check must query /StreamFlix/Admin/HealthCheck');
        assert.match(configJs, /streamflixApi\('POST', 'Admin\/RandomizeEmptyPasswords'/, 'Admin Console remediation button must POST to /StreamFlix/Admin/RandomizeEmptyPasswords');
        assert.match(configJs, /function runRandomizeEmptyPasswords\(\)[\s\S]{0,900}runHealthCheckNow\(\)/, 'Randomize Empty Passwords action must refresh the Health Check afterward');

        // 20. Video playback transparency regression guard across all visual presets, Kids Mode, Settings & native players
        assert.equal(cssFiles[cssFiles.length - 1], '09-kids-and-watch-together.css', '09-kids-and-watch-together.css must be the final stylesheet in ClientStyles bundle order');
        // Older engines (QtWebEngine 5.15 / Safari < 15.4) drop a whole rule when one selector is unsupported:
        // every :has() rule outside @supports must be isolated, and :not() must stay CSS3 (no `:not(a, b)` lists).
        const splitTopLevel = (s) => {
            const parts = [];
            let depth = 0, cur = '';
            for (const ch of s) {
                if (ch === '(') depth++;
                else if (ch === ')') depth--;
                if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
            }
            parts.push(cur.trim());
            return parts;
        };
        const ruleSelectors = (css) => {
            const out = [], stack = [];
            let buf = '';
            for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
                if (ch === '{') {
                    const prelude = buf.trim();
                    if (!prelude.startsWith('@') && !stack.includes(true)) out.push(prelude);
                    stack.push(prelude.startsWith('@supports'));
                    buf = '';
                } else if (ch === '}') { stack.pop(); buf = ''; } else if (ch === ';') buf = ''; else buf += ch;
            }
            return out;
        };
        for (const cf of cssFiles) {
            for (const sel of ruleSelectors(fs.readFileSync(path.join(cssDir, cf), 'utf8'))) {
                if (sel.includes(':has(')) {
                    const mixed = splitTopLevel(sel).filter((part) => !part.includes(':has('));
                    assert.deepEqual(mixed, [], `${cf}: :has() rule must not share a selector list with standard selectors: ${mixed.join(', ')}`);
                }
                for (let i = sel.indexOf(':not('); i !== -1; i = sel.indexOf(':not(', i + 5)) {
                    let depth = 0, j = i + 4;
                    for (; j < sel.length; j++) {
                        if (sel[j] === '(') depth++;
                        else if (sel[j] === ')' && --depth === 0) break;
                    }
                    const arg = sel.slice(i + 5, j);
                    assert.equal(splitTopLevel(arg).length, 1, `${cf}: CSS4 :not() selector list is unsupported on older engines: :not(${arg})`);
                }
            }
        }
        const videoGuard = 'html:not\\(\\.bfx-in-video\\):not\\(\\.transparentDocument\\):not\\(\\.backgroundContainer-transparent\\):not\\(\\.bfx-native-exo-playing\\)';
        const bodyGuard = ':not\\(\\.streamflix-in-video-player\\):not\\(\\.bfx-native-exo-playing\\)';
        assert.match(css01, new RegExp(`html\\.bfx-active-html${videoGuard.slice(4)},\\s*${videoGuard} body\\.bfx-active${bodyGuard},\\s*${videoGuard} body\\.bfx-active${bodyGuard} \\.backgroundContainer:not\\(\\.backgroundContainer-transparent\\)\\s*\\{`),
            'Global cinema background must exclude html.transparentDocument and all video player states');
        assert.match(css01, new RegExp(`${videoGuard}:has\\(`), 'Isolated :has() html background rule must exclude html.transparentDocument');
        assert.match(css01, new RegExp(`${videoGuard} body\\.bfx-active${bodyGuard} \\.backgroundContainer\\.withBackdrop:not\\(\\.backgroundContainer-transparent\\)\\s*\\{`),
            'Backdrop gradient must exclude html.transparentDocument and all video player states');
        assert.match(css01, /html\.bfx-in-video,\s*html\.transparentDocument,\s*html\.backgroundContainer-transparent,\s*body\.transparentDocument,\s*body\.streamflix-in-video-player,/,
            'Early transparency block must cover Jellyfin html.transparentDocument');
        for (const preset of ['oled', 'glass', 'midnight']) {
            const presetSel = `${videoGuard} body\\.bfx-active\\[data-bfx-preset="${preset}"\\]${bodyGuard}`;
            assert.match(css01, new RegExp(`${presetSel},\\s*${presetSel} \\.backgroundContainer:not\\(\\.backgroundContainer-transparent\\),\\s*${presetSel} #indexPage\\s*[,{]`),
                `Visual preset "${preset}" body, .backgroundContainer & #indexPage backgrounds must exclude html.transparentDocument and all video player states`);
            assert.doesNotMatch(css01, new RegExp(`(^|,)\\s*body\\.bfx-active\\[data-bfx-preset="${preset}"\\]\\s+#indexPage`, 'm'),
                `Visual preset "${preset}" must not keep an unguarded opaque #indexPage background`);
        }
        assert.match(css01, new RegExp(`${videoGuard} body\\.bfx-active\\[data-bfx-preset="oled"\\]${bodyGuard} #streamflix-cinema-hub\\s*\\{`), 'OLED Cinema Hub background must exclude video player states');
        assert.match(css08, new RegExp(`${videoGuard} body\\.bfx-settings-route${bodyGuard}\\s*\\{`), 'Settings route ambient body gradient must exclude video player states');
        assert.match(css09, new RegExp(`${videoGuard} body\\.bfx-kids-mode${bodyGuard}\\s*\\{`), 'Kids Mode ambient body gradient must exclude video player states');
        assert.match(css08, /body\.bfx-phone-mode\.bfx-mobile-dock-ready:not\(\.bfx-tv-mode\):not\(\.streamflix-in-video-player\):not\(\.bfx-native-exo-playing\)[^{]*::after\s*\{/,
            'Mobile dock bottom scrim must hide during native ExoPlayer playback');
        assert.match(css08, /body\.bfx-phone-mode\.bfx-mobile-dock-ready:not\(\.bfx-tv-mode\):not\(\.streamflix-in-video-player\):not\(\.bfx-native-exo-playing\)[^{]*#streamflix-mobile-dock\s*\{/,
            'Mobile dock must hide during native ExoPlayer playback');
        const safeguard = (css09.match(/Authoritative End-of-Bundle Video Player Transparency Safeguard[\s\S]*?\*\/\s*([^{]+)\{([^}]*)\}/) || []);
        assert.ok(safeguard[1], 'End-of-bundle video transparency safeguard must exist');
        assert.match(safeguard[2], /background:\s*transparent\s*!important;\s*background-color:\s*transparent\s*!important;\s*background-image:\s*none\s*!important;/,
            'End-of-bundle safeguard must force transparent background and background-image: none during playback');
        const safeguardSelectors = splitTopLevel(safeguard[1]);
        for (const sel of ['html.transparentDocument', 'body.transparentDocument', '.backgroundContainer.backgroundContainer-transparent',
            'body.bfx-active[data-bfx-preset] .backgroundContainer.backgroundContainer-transparent',
            'body.bfx-active[data-bfx-preset].streamflix-in-video-player #indexPage', 'body.bfx-active[data-bfx-preset].bfx-native-exo-playing #indexPage',
            ...['bfx-in-video', 'transparentDocument', 'backgroundContainer-transparent', 'bfx-native-exo-playing'].flatMap((c) => [
                `html.${c}`, `html.${c} body.bfx-active[data-bfx-preset]`, `html.${c} body.bfx-active[data-bfx-preset] .backgroundContainer`, `html.${c} body.bfx-active[data-bfx-preset] #indexPage`])]) {
            assert.ok(safeguardSelectors.includes(sel), `End-of-bundle safeguard must include \`${sel}\``);
        }
        assert.match(css09, /html\.bfx-in-video \.backdropContainer,\s*html\.transparentDocument \.backdropContainer,\s*html\.bfx-native-exo-playing \.backdropContainer,\s*body\.streamflix-in-video-player \.backdropContainer,\s*body\.bfx-native-exo-playing \.backdropContainer\s*\{\s*display:\s*none\s*!important;\s*opacity:\s*0\s*!important;\s*\}/,
            'Lingering .backdropContainer must be hidden during playback');
        assert.match(css09, new RegExp(`${videoGuard} body\\.bfx-active\\[data-bfx-preset\\]${bodyGuard}:has\\(\\.backgroundContainer\\.backgroundContainer-transparent\\) #indexPage\\s*\\{`),
            'Isolated :has() frame-0 safeguard must mirror the preset video guard and also clear #indexPage');

        // isVideoPlayerActive(): foreground playback only (never Theme Videos, background browsing, or reverse-proxy /video/ subpaths)
        const isVideoPlayerActiveSrc = (fs.readFileSync(path.join(jsDir, '06-header-brand-and-account-menu.js'), 'utf8').match(/function isVideoPlayerActive\(\) \{[\s\S]*?\n {4}\}\n/) || [])[0];
        assert.ok(isVideoPlayerActiveSrc, 'isVideoPlayerActive() must exist in 06-header-brand-and-account-menu.js');
        const probeVideoActive = ({ hash = '', pathname = '/web/index.html', pages = [], onTop = false, video = {}, fs: fsMode = null, withBackdrop = false, docClasses = [], osdBottom = false } = {}) => {
            const container = { contains: (el) => el === container || el === htmlVideo };
            const htmlVideo = video && { offsetWidth: 1280, offsetHeight: 720, paused: false, ended: false, readyState: 4, closest: () => container, ...video };
            const visiblePage = (pred) => pages.find((p) => !p.hidden && pred(p)) || null;
            const docClassSet = new Set(docClasses);
            const document = {
                documentElement: { classList: { contains: (c) => docClassSet.has(c) } },
                fullscreenElement: fsMode === 'video' ? htmlVideo : fsMode === 'container' ? container : null,
                querySelector(sel) {
                    if (sel === '#videoOsdPage:not(.hide)') return visiblePage((p) => p.id === 'videoOsdPage');
                    if (sel === '.mainAnimatedPages > .page:not(.hide):not(#videoOsdPage)') return visiblePage((p) => p.id !== 'videoOsdPage');
                    if (sel.includes('.videoPlayerContainer-onTop')) return onTop ? { offsetWidth: 1280, offsetHeight: 720 } : null;
                    if (sel.includes('video.htmlvideoplayer')) return htmlVideo || null;
                    if (sel === '.backgroundContainer.withBackdrop') return withBackdrop ? {} : null;
                    if (sel === '.videoOsdBottom:not(.hide)') return osdBottom ? {} : null;
                    throw new Error(`Unexpected isVideoPlayerActive() selector: ${sel}`);
                },
            };
            return vm.runInContext(`${isVideoPlayerActiveSrc}\nisVideoPlayerActive();`, vm.createContext({ window: { location: { hash, pathname } }, document }));
        };
        const osdHidden = { id: 'videoOsdPage', hidden: true };
        for (const [label, opts] of [
            ['#/video hash', { hash: '#/video', video: null }],
            ['#!/video hash', { hash: '#!/video', video: null }],
            ['html.transparentDocument (webOS/TV)', { docClasses: ['transparentDocument'], video: null }],
            ['html.backgroundContainer-transparent (webOS/TV)', { docClasses: ['backgroundContainer-transparent'], video: null }],
            ['visible #videoOsdPage', { pages: [{ id: 'videoOsdPage' }], video: null }],
            ['.videoPlayerContainer-onTop', { onTop: true, video: null }],
            ['iOS webkitDisplayingFullscreen', { pages: [{ id: 'itemDetailPage' }], video: { paused: true, webkitDisplayingFullscreen: true } }],
            ['document.fullscreenElement on video', { pages: [{ id: 'indexPage' }], fs: 'video' }],
            ['document.fullscreenElement on player container', { withBackdrop: true, fs: 'container' }],
            ['foreground playing HTML5 video', { pages: [osdHidden] }],
            ['TV layout playing video with visible .videoOsdBottom', { docClasses: ['layout-tv'], pages: [{ id: 'indexPage' }], osdBottom: true }],
        ]) {
            assert.equal(probeVideoActive(opts), true, `isVideoPlayerActive() must return true for ${label}`);
        }
        for (const [label, opts] of [
            ['Theme Video behind #itemDetailPage', { pages: [osdHidden, { id: 'itemDetailPage' }] }],
            ['background video behind #indexPage', { pages: [osdHidden, { id: 'indexPage' }] }],
            ['background video behind .backgroundContainer.withBackdrop', { pages: [osdHidden], withBackdrop: true }],
            ['paused video without fullscreen', { video: { paused: true } }],
            ['ended video without fullscreen', { video: { ended: true } }],
            ['unbuffered video (readyState < 2)', { video: { readyState: 1 } }],
            ['tiny inline video', { video: { offsetWidth: 80 } }],
            ['reverse-proxy /video/web/index.html on #/home', { hash: '#/home', pathname: '/video/web/index.html', pages: [{ id: 'indexPage' }], video: null }],
        ]) {
            assert.equal(probeVideoActive(opts), false, `isVideoPlayerActive() must return false for ${label}`);
        }

        // 21. Issue #53: Profile photo upload/clear responses ({ ok, avatarImageTag, profile }) must never wipe session/admin auth or trigger Dashboard logout loops
        {
            const js02 = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
            const js05 = fs.readFileSync(path.join(jsDir, '05-profile-picker-and-editor.js'), 'utf8');
            const ctrlProfCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Profiles.cs'), 'utf8');
            const js01 = fs.readFileSync(path.join(jsDir, '01-core-state-and-api.js'), 'utf8');
            const dtosCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixDtos.cs'), 'utf8');
            assert.doesNotMatch(js05, /applyConfigFromServerResponse\(\s*(?:avState|clrState)\s*\)/,
                'Avatar upload handler must not blindly pass partial { ok, profile } responses to applyConfigFromServerResponse()');
            assert.match(js05, /mergeProfileSnapshotIntoState\(avState && avState\.profile\)/,
                'Avatar upload handler must merge single-profile responses via mergeProfileSnapshotIntoState()');
            assert.match(js05, /clearCustomAvatar: Boolean\(clearPhotoRequested && !pendingAvatarDataUrl\)/,
                'Photo removal must be applied atomically inside /Profiles/Save');
            assert.doesNotMatch(js05, /\/Avatar\/Clear'/, 'Profile editor must not issue a redundant /Avatar/Clear round-trip');
            assert.match(js05, /avatarFailed = true;[\s\S]{0,1200}if \(!avatarFailed\) \{\s*showToast\(/,
                'A failed photo upload must suppress the conflicting "Profile saved." success toast');
            assert.match(js05, /syncActiveProfileFields\(findProfileById\(savedPid \|\| draft\.id\), true\)/,
                'Profile editor must reuse syncActiveProfileFields() instead of duplicating the field copy');

            // Server: scoped avatar capability token + shared upload/clear authorization (PIN + account lock)
            assert.match(ctrlProfCs, /GetProfileAvatar\(\[FromRoute\] string profileId, \[FromQuery\] string\? t = null\)[\s\S]{0,900}ValidateProfileAvatarToken\(config, profile\.Id, profile\.AvatarImageTag, t\)/,
                'GetProfileAvatar must accept a scoped HMAC token for native <img> loads');
            assert.match(ctrlProfCs, /avatarToken = isGuest && [^\n]+ComputeAvatarToken\(config, p\)/, 'MapProfilePublic must expose avatarToken');
            assert.match(ctrlProfCs, /UploadProfileAvatar[\s\S]{0,3000}AuthorizeProfileAvatarMutation\(config, caller, profile, request\?\.CurrentPin, "uploading a photo"\)/);
            assert.match(ctrlProfCs, /ClearProfileAvatar\(\[FromRoute\] string profileId, \[FromBody\] ClearProfileAvatarRequest\? request = null\)[\s\S]{0,1200}AuthorizeProfileAvatarMutation\(config, caller, profile, request\?\.CurrentPin, "removing its photo"\)/);
            const authSrc = ctrlProfCs.slice(ctrlProfCs.indexOf('private ObjectResult? AuthorizeProfileAvatarMutation('));
            for (const needle of ['IsEffectiveActiveAdmin(caller)', 'IsProfileLinkedToAdmin(profile)', 'caller.IsAdmin', 'profile.IsKids', 'CanCallerActivateProfile(', 'profile_account_mismatch', 'CheckGoogleLock(config, profile, caller) ?? CheckPin(profile, currentPin ?? string.Empty)']) {
                assert.ok(authSrc.includes(needle), `AuthorizeProfileAvatarMutation must enforce ${needle}`);
            }
            assert.match(dtosCs, /class UploadProfileAvatarRequest\s*\{[\s\S]{0,160}CurrentPin/);
            assert.match(dtosCs, /class ClearProfileAvatarRequest\s*\{\s*public string\? CurrentPin/);
            assert.match(ctrlProfCs.slice(ctrlProfCs.indexOf('ClearProfileAvatar')), /return Ok\(new\s*\{\s*ok\s*=\s*true,\s*avatarImageTag\s*=\s*string\.Empty,\s*profile\s*=\s*MapProfilePublic/,
                'ClearProfileAvatar response must include empty avatarImageTag for symmetry with UploadProfileAvatar');

            const sanitizeSrc = (js02.match(/function sanitizeHexColor\([\s\S]*?\n {4}\}\n/) || [])[0];
            const normalizeSrc = (js02.match(/function normalizeProfileModel\([\s\S]*?\n {4}\}\n/) || [])[0];
            const mergeSrc = (js02.match(/function mergeProfileSnapshotIntoState\([\s\S]*?\n {4}\}\n/) || [])[0];
            const applySrc = (js02.match(/function applyConfigFromServerResponse\([\s\S]*?\n {4}\}\n/) || [])[0];
            const syncSrc = (js02.match(/function syncActiveProfileFields\([\s\S]*?\n {4}\}\n/) || [])[0];
            const saveActiveSrc = (js01.match(/function saveActiveProfileState\([\s\S]*?\n {4}\}\n/) || [])[0];
            assert.ok(sanitizeSrc && normalizeSrc && mergeSrc && applySrc && syncSrc && saveActiveSrc, 'Config/profile state sync helpers must exist');

            const AV_TOKEN = 'ab'.repeat(16);
            const savedLocal = new Map([['sf_prof', { id: 'owner-1' }]]);
            const savedSession = new Map();
            const calls = { clearHousehold: 0, clearAdmin: 0, clearActive: 0, clearJf: 0, tick: 0 };
            const stateObj = {
                pluginDisabled: false,
                configFresh: true,
                configAttempted: true,
                sessionVerifiedOnce: true,
                googleUser: { token: 'sess-tok', email: 'owner@example.com', authKind: 'jellyfin_admin', isAdmin: true },
                adminAuth: { userId: 'jf-owner-1', accessToken: 'adm-tok', serverId: 'srv-1' },
                activeProfile: {
                    id: 'owner-1',
                    name: 'Owner',
                    isAdmin: true,
                    isOwner: true,
                    accessToken: 'adm-tok',
                    jellyfinUserId: 'jf-owner-1',
                    useCustomAvatarImage: false,
                    avatarImageTag: '',
                },
                config: {
                    serverId: 'srv-1',
                    hasAccess: true,
                    isAdmin: true,
                    profiles: [
                        { id: 'owner-1', name: 'Owner', isAdmin: true, isOwner: true, useCustomAvatarImage: false, avatarImageTag: '', jellyfinUserId: 'jf-owner-1' },
                        { id: 'kid-1', name: 'Kid', isAdmin: false, isKids: true, useCustomAvatarImage: false, avatarImageTag: '', jellyfinUserId: 'jf-kid-1' },
                    ],
                },
            };
            const ctx = vm.createContext({
                state: stateObj,
                VERSION: '1.0.1.1',
                DEFAULT_CONFIG: { profiles: [] },
                AVATAR_COLORS: ['#E50914'],
                AVATAR_ICONS: ['🎬'],
                CACHED_CONFIG_KEY: 'sf_cfg',
                PROFILE_KEY: 'sf_prof',
                TAB_PROFILE_KEY: 'sf_tab_prof',
                LEGACY_PROFILE_KEY: 'sf_prof_legacy',
                GOOGLE_KEY: 'sf_google',
                SHOWCASE_ITEMS_KEY: 'sf_showcase',
                localStorage: { removeItem() {} },
                document: { body: { classList: { contains: () => false } }, querySelector: () => null, getElementById: () => null },
                saveJson: (k, v) => savedLocal.set(k, structuredClone(v)),
                saveSessionJson: (k, v) => savedSession.set(k, structuredClone(v)),
                loadJson: (k, d) => (savedLocal.has(k) ? structuredClone(savedLocal.get(k)) : d),
                normalizeUiLanguageCode: (v) => v || 'auto',
                normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
                clearHouseholdSession: () => { calls.clearHousehold++; stateObj.googleUser = null; },
                clearAdminAuth: () => { calls.clearAdmin++; stateObj.adminAuth = null; },
                clearActiveProfileState: () => { calls.clearActive++; stateObj.activeProfile = null; },
                clearLocalJellyfinAuth: () => { calls.clearJf++; },
                scheduleLifecycleTick: () => { calls.tick++; },
                clearStaleHtmlCaches: () => {},
                neutralizeConflictingBrandingCss: () => {},
                replaceToolbarLogoInPlace: () => {},
                refreshNetflixBackdropWallInPlace: () => {},
                loadCinemaHubData: () => {},
            });
            const scopeKeySrc = js02.slice(js02.indexOf('    function getShowcaseCacheScopeKey'), js02.indexOf('    function isProfileManagementAdmin'));
            const cachedCfgSrc = js01.slice(js01.indexOf('    // CACHED_CONFIG_KEY is shared'), js01.indexOf('    function loadSessionJson'));
            vm.runInContext(`${cachedCfgSrc}\n${sanitizeSrc}\n${normalizeSrc}\n${saveActiveSrc}\n${syncSrc}\n${mergeSrc}\n${scopeKeySrc}\n${applySrc}`, ctx);
            const assertAuthPreserved = (label) => {
                assert.equal(stateObj.activeProfile.accessToken, 'adm-tok', `${label}: activeProfile.accessToken must be preserved`);
                assert.equal(stateObj.activeProfile.jellyfinUserId, 'jf-owner-1', `${label}: activeProfile.jellyfinUserId must be preserved`);
                assert.equal(stateObj.activeProfile.isOwner, true, `${label}: activeProfile.isOwner must be synced`);
            };

            // 1. UploadProfileAvatar response shape on Owner/Admin profile
            ctx.applyConfigFromServerResponse({
                ok: true,
                avatarImageTag: 'a1b2c3d4e5f6',
                profile: {
                    id: 'owner-1',
                    name: 'Owner',
                    isAdmin: true,
                    isOwner: true,
                    useCustomAvatarImage: true,
                    avatarImageTag: 'a1b2c3d4e5f6',
                    avatarToken: AV_TOKEN,
                    jellyfinUserId: 'jf-owner-1',
                },
            });
            assert.deepEqual(calls, { clearHousehold: 0, clearAdmin: 0, clearActive: 0, clearJf: 0, tick: 0 },
                'Uploading an Owner/Admin profile photo must never clear household/admin/active/Jellyfin auth or schedule a logout tick');
            assert.equal(stateObj.config.hasAccess, true);
            assert.equal(stateObj.config.isAdmin, true);
            assert.equal(stateObj.config.profiles.length, 2);
            assert.equal(stateObj.config.profiles[0].useCustomAvatarImage, true);
            assert.equal(stateObj.config.profiles[0].avatarImageTag, 'a1b2c3d4e5f6');
            assert.equal(stateObj.activeProfile.isAdmin, true);
            assert.equal(stateObj.activeProfile.useCustomAvatarImage, true);
            assert.equal(stateObj.activeProfile.avatarImageTag, 'a1b2c3d4e5f6');
            assert.equal(stateObj.activeProfile.avatarToken, AV_TOKEN);
            assertAuthPreserved('Upload');
            assert.equal(savedLocal.get('sf_prof').avatarImageTag, 'a1b2c3d4e5f6', 'Shared PROFILE_KEY holding the same profile id must be refreshed');
            assert.equal(savedSession.get('sf_tab_prof').avatarToken, AV_TOKEN);

            // 2. ClearProfileAvatar response shape
            ctx.applyConfigFromServerResponse({
                ok: true,
                avatarImageTag: '',
                profile: {
                    id: 'owner-1',
                    name: 'Owner',
                    isAdmin: true,
                    isOwner: true,
                    useCustomAvatarImage: false,
                    avatarImageTag: '',
                    jellyfinUserId: 'jf-owner-1',
                },
            });
            assert.deepEqual(calls, { clearHousehold: 0, clearAdmin: 0, clearActive: 0, clearJf: 0, tick: 0 },
                'Clearing an Owner/Admin profile photo must never clear auth or log out');
            assert.equal(stateObj.config.profiles[0].useCustomAvatarImage, false);
            assert.equal(stateObj.config.profiles[0].avatarImageTag, '');
            assert.equal(stateObj.activeProfile.useCustomAvatarImage, false);
            assert.equal(stateObj.activeProfile.avatarImageTag, '');
            assert.equal(stateObj.activeProfile.avatarToken, '');
            assertAuthPreserved('Clear');

            // 2b. Per-tab isolation: another tab's household default (PROFILE_KEY) must not be clobbered by background merges
            savedLocal.set('sf_prof', { id: 'kid-1' });
            ctx.mergeProfileSnapshotIntoState({ id: 'owner-1', name: 'Owner Renamed', isAdmin: true, isOwner: true, jellyfinUserId: 'jf-owner-1' });
            assert.equal(savedSession.get('sf_tab_prof').name, 'Owner Renamed');
            assert.equal(savedLocal.get('sf_prof').id, 'kid-1', 'Background merge must not overwrite another tab\'s PROFILE_KEY');
            ctx.applyConfigFromServerResponse({ hasAccess: true, isAdmin: true, session: { expiresAt: stateObj.googleUser.expiresAt }, profiles: structuredClone(stateObj.config.profiles), showcaseItems: [{ id: 'sc1' }], serverLibraries: [{ id: 'lib1' }] });
            assert.equal(savedLocal.get('sf_prof').id, 'kid-1', 'Full PublicConfig sync must not overwrite another tab\'s PROFILE_KEY');
            assert.equal(stateObj.config.serverLibraries.length, 1);
            assert.ok(savedLocal.has('sf_cfg') && !('showcaseItems' in savedLocal.get('sf_cfg')) && !('serverLibraries' in savedLocal.get('sf_cfg')),
                'CACHED_CONFIG_KEY must never persist showcaseItems/serverLibraries (#54)');
            assertAuthPreserved('Isolation');

            // 2c. Active profile still syncs when state.config is not loaded yet
            const cfgBackup = stateObj.config;
            stateObj.config = null;
            ctx.mergeProfileSnapshotIntoState({ id: 'owner-1', name: 'Owner', isAdmin: true, isOwner: true, useCustomAvatarImage: true, avatarImageTag: 'beef', avatarToken: AV_TOKEN });
            assert.equal(stateObj.config, null);
            assert.equal(stateObj.activeProfile.avatarImageTag, 'beef');
            assertAuthPreserved('Null config');
            stateObj.config = cfgBackup;

            // 3. Arbitrary non-PublicConfig object ({ ok: true }) must be ignored without wiping state
            ctx.applyConfigFromServerResponse({ ok: true });
            assert.deepEqual(calls, { clearHousehold: 0, clearAdmin: 0, clearActive: 0, clearJf: 0, tick: 0 });
            assert.equal(stateObj.config.hasAccess, true);
            assert.equal(stateObj.config.profiles.length, 2);

            // 4. Merging a newly created profile appends cleanly
            ctx.mergeProfileSnapshotIntoState({ id: 'new-prof-3', name: 'Guest', useCustomAvatarImage: true, avatarImageTag: 'ff00aa11bb22' });
            assert.equal(stateObj.config.profiles.length, 3);
            assert.equal(stateObj.config.profiles[2].avatarImageTag, 'ff00aa11bb22');

            // 5. Genuine revoked PublicConfig ({ hasAccess: false, profiles: [], session: null }) must still sign out
            ctx.applyConfigFromServerResponse({ hasAccess: false, isAdmin: false, profiles: [], session: null });
            assert.equal(calls.clearHousehold, 1, 'Genuine revoked PublicConfig must still clear household session');
            assert.equal(calls.clearAdmin, 1, 'Genuine revoked PublicConfig must still clear admin auth');
            assert.equal(calls.clearActive, 1, 'Genuine revoked PublicConfig must still clear active profile');
            assert.equal(calls.clearJf, 1, 'Genuine revoked PublicConfig must still clear local Jellyfin auth');

            // 6. getProfileAvatarUrl appends the capability token only when well-formed
            const avatarUrlSrc = (js01.match(/function getProfileAvatarUrl\([\s\S]*?\n {4}\}\n/) || [])[0];
            const urlCtx = vm.createContext({ apiBase: () => '' });
            vm.runInContext(avatarUrlSrc, urlCtx);
            assert.equal(urlCtx.getProfileAvatarUrl({ id: 'owner-1', useCustomAvatarImage: true, avatarImageTag: 'a1b2', avatarToken: AV_TOKEN }),
                `/StreamFlix/Profiles/owner-1/Avatar?v=a1b2&t=${AV_TOKEN}`);
            assert.equal(urlCtx.getProfileAvatarUrl({ id: 'owner-1', useCustomAvatarImage: true, avatarImageTag: 'a1b2', avatarToken: '"><x' }),
                '/StreamFlix/Profiles/owner-1/Avatar?v=a1b2');

            // 7. Admin Console route grants profile management with admin auth even when the active profile is non-admin
            const routeSrc = (js01.match(/function isAdminRouteHash\([\s\S]*?\n {4}\}\n/) || [])[0];
            const adminAuthSrc = (js01.match(/function getActiveAdminAuthForRoute\([\s\S]*?\n {4}\}\n/) || [])[0];
            const mgmtSrc = (js05.match(/function isProfileManagementAdmin\([\s\S]*?\n {4}\}\n/) || [])[0];
            assert.ok(routeSrc && adminAuthSrc && mgmtSrc);
            const mgmtState = { activeProfile: { id: 'kid-1', isAdmin: false }, adminAuth: { userId: 'jf-owner-1', accessToken: 'adm-tok' }, config: {}, googleUser: null };
            const mgmtCtx = vm.createContext({
                state: mgmtState,
                window: { location: { hash: '#/configurationpage?name=StreamFlix' } },
                isGuestPassSession: () => false,
                isActiveProfileAdmin: () => false,
                isHouseholdAdmin: () => false,
            });
            vm.runInContext(`${routeSrc}\n${adminAuthSrc}\n${mgmtSrc}`, mgmtCtx);
            assert.equal(mgmtCtx.isProfileManagementAdmin(), true, 'Admin Console must allow managing profiles with admin auth');
            mgmtCtx.window.location.hash = '#/home';
            assert.equal(mgmtCtx.isProfileManagementAdmin(), false, 'Outside admin routes the active profile decides');
            mgmtCtx.window.location.hash = '#/configurationpage?name=StreamFlix';
            mgmtState.adminAuth = null;
            assert.equal(mgmtCtx.isProfileManagementAdmin(), false, 'Admin routes without admin auth fall back to the active profile');
        }

        // 22. Issue #53 follow-up: Native #itemDetailPage card sizing, hero backdrop, track selector pills, Play contrast & custom brand kicker
        {
            const js06 = fs.readFileSync(path.join(jsDir, '06-header-brand-and-account-menu.js'), 'utf8');
            assert.match(css01, /body\.bfx-active div#itemDetailPage:not\(\.hide\)\s*\{[^}]*contain:\s*none\s*!important;[^}]*height:\s*auto\s*!important;[^}]*overflow:\s*hidden\s*!important;/,
                '#itemDetailPage must reset Jellyfin .mainAnimatedPage contain:size and overflow so it never collapses to a 440px scrollbox');
            assert.doesNotMatch(css01, /body\.bfx-active #itemDetailPage:not\(\.hide\) div#itemBackdrop:not\(\.hide\)\s*\{[^}]*background-image:[^;]*!important;/,
                '#itemBackdrop fallback gradient must not use !important so inline movie backdrop URLs render inside the card hero');
            assert.match(css01, /body\.bfx-active #itemDetailPage \.nameContainer\[data-bfx-kicker\]::before\s*\{[^}]*content:\s*attr\(data-bfx-kicker\)\s*!important;/,
                '#itemDetailPage kicker must use data-bfx-kicker so custom brand names replace hardcoded STREAMFLIX text');
            assert.match(css01, /#itemDetailPage \.detailPagePrimaryContent\s*\{[^}]*padding:\s*0 0 28px 0\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/,
                '.detailPagePrimaryContent must use border-box with zero extra horizontal inset inside .detailPagePrimaryContainer');
            assert.match(css01, /#itemDetailPage \.trackSelections \.selectArrowContainer > div\s*\{\s*display:\s*none\s*!important;\s*visibility:\s*hidden\s*!important;\s*\}/,
                'emby-select hidden "0" spacer inside .selectArrowContainer must stay hidden');
            assert.match(css01, /#itemDetailPage \.trackSelections \.emby-select\[disabled\] \+ \.selectArrowContainer\s*\{\s*display:\s*none\s*!important;\s*\}/,
                'Disabled read-only track selects (e.g. Video) must hide the dropdown chevron');
            assert.doesNotMatch(css01, /\.selectVideoContainer div:not\(\.selectArrowContainer\):not\(\.hide\)/,
                'Broad .selectVideoContainer descendant div rule must not exist (it unhid emby-select spacer "0")');
            assert.match(css01, /#itemDetailPage \.btnPlay\.show-focus:not\(\.hide\):focus[\s\S]{0,220}background:\s*#ffffff\s*!important;\s*color:\s*#000000\s*!important;/,
                'Primary Play button must keep high-contrast white/black styling when Jellyfin auto-focuses .show-focus');
            assert.match(css08, /\.page:not\(#StreamFlixConfigPage\) select\.emby-select:not\(\.detailTrackSelect\),/,
                'Generic non-dashboard select styling in 08 must skip only track selector pills (DVR editor selects stay styled)');
            assert.match(css08, /\.page:not\(#StreamFlixConfigPage\) select\.emby-select:not\(\.detailTrackSelect\):focus,/,
                'Generic non-dashboard select:focus styling in 08 must skip only track selector pills');
            assert.match(css08, /\.page:not\(#StreamFlixConfigPage\) input\.emby-input,/,
                'Generic input.emby-input styling must still reach #itemDetailPage DVR .seriesRecordingEditor fields');
            assert.match(css08, /bfx-mobile-dock-ready:not\(\.bfx-tv-mode\):not\(\.streamflix-in-video-player\) div#itemDetailPage:not\(\.hide\)\s*\{\s*margin-bottom:\s*calc\(96px/,
                'Phone dock must reserve bottom clearance below #itemDetailPage');
            assert.match(css01, /#itemDetailPage \.detailPageContent\s*\{\s*padding:\s*0\s*!important;/,
                '.detailPageContent must reset Jellyfin 32.45vw / 5% padding');
            assert.match(css01, /#itemDetailPage \.detailPageSecondaryContainer \.detailPagePrimaryContent\s*\{\s*padding:\s*0 32px 28px 32px\s*!important;/,
                'Jellyfin 10.9-10.10 .detailPagePrimaryContent inside .detailPageSecondaryContainer must carry the 32px inset');
            assert.match(css01, /#itemDetailPage \.detailSection > \.collectionItems:not\(\.hide\)\s*\{\s*order:\s*5\s*!important;/,
                'BoxSet .collectionItems must sort below Synopsis/track selectors');
            assert.match(css01, /#itemDetailPage \.trackSelections \.selectContainer:not\(\.hide\)\s*\{[^}]*min-width:\s*0\s*!important;/,
                'Track selector pills must be allowed to shrink on narrow phones');
            assert.match(css01, /@media \(max-width: 600px\)\s*\{\s*#itemDetailPage \.trackSelections \.selectContainer:not\(\.hide\)\s*\{\s*flex:\s*1 1 100%\s*!important;/,
                'Narrow phones must stack track selector pills full-width');
            assert.match(css02, /body\.bfx-active #itemDetailPage \.detailSection > \.detailVerticalSection:not\(\.hide\)\s*\{\s*padding-left:\s*0\s*!important;\s*padding-right:\s*0\s*!important;/,
                'Mobile nested .detailSection vertical sections must not be double-padded');
            assert.match(css01, /#itemDetailPage \.btnPlay\.show-focus:not\(\.hide\):focus,\s*#itemDetailPage \.btnResume\.show-focus:not\(\.hide\):focus\s*\{\s*transform:\s*scale\(1\.04\)\s*!important;/,
                'Focused Play pill must cap Jellyfin show-focus scale(1.2) at 1.04');
            assert.doesNotMatch(`${css01}\n${css02}\n${css08}`, /:not\([^)]*,[^)]*\)/, 'CSS must not use CSS4 :not() selector lists');

            // Behavioral: enhanceItemDetailPage() Play/Resume labels, stale backdrop reset, Person kicker & live brand sync
            const js02 = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
            const js08 = fs.readFileSync(path.join(jsDir, '08-cinema-hub-and-hero.js'), 'utf8');
            const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            assert.match(js02, /replaceToolbarLogoInPlace\(\);\s*if \(typeof enhanceItemDetailPage === 'function'\) \{\s*enhanceItemDetailPage\(\);/,
                'applyConfigFromServerResponse must resync the #itemDetailPage kicker on live brand changes');
            assert.match(js11, /backdropOwnerId === item\.Id/, 'Hero modal must not overwrite #itemBackdrop owned by a different active #itemDetailPage item');
            const detailSrc = js06.slice(js06.indexOf('    var DETAIL_KICKER_TYPES'), js06.indexOf('    /* Jellyfin Quick Connect'));
            const backdropUrlSrc = (js08.match(/function getItemBackdropUrl\([\s\S]*?\n {4}\}\n/) || [])[0];
            assert.ok(detailSrc.includes('function enhanceItemDetailPage()') && backdropUrlSrc);

            const parseSimple = (s) => {
                const m = s.match(/^(\w+)?(?:#([\w-]+))?((?:\.[\w-]+)*)((?::not\(\.[\w-]+\))*)$/);
                return { tag: m[1], id: m[2], cls: m[3].split('.').filter(Boolean), not: (m[4].match(/[\w-]+(?=\))/g) || []) };
            };
            const matchSimple = (el, s) => {
                const p = parseSimple(s);
                return (!p.tag || el.tagName === p.tag.toUpperCase()) && (!p.id || el.id === p.id)
                    && p.cls.every((c) => el.classList.contains(c)) && !p.not.some((c) => el.classList.contains(c));
            };
            const matchesChain = (el, parts) => {
                if (!matchSimple(el, parts[parts.length - 1])) return false;
                let i = parts.length - 2;
                for (let cur = el.parentNode; i >= 0 && cur; cur = cur.parentNode) if (matchSimple(cur, parts[i])) i--;
                return i < 0;
            };
            class El {
                constructor(tag, id = '', cls = '', attrs = {}) {
                    Object.assign(this, { tagName: tag.toUpperCase(), id, attrs: { ...attrs }, children: [], parentNode: null, style: { backgroundImage: '' }, textContent: '', listeners: {} });
                    this.className = cls;
                }
                set className(v) { const set = new Set(String(v).split(/\s+/).filter(Boolean)); this.classList = { contains: (c) => set.has(c), add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), toggle: (c, f) => ((f ?? !set.has(c)) ? set.add(c) : set.delete(c)) }; }
                appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
                removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; }
                getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
                setAttribute(n, v) { this.attrs[n] = String(v); }
                hasAttribute(n) { return n in this.attrs; }
                addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
                descendants() { return this.children.flatMap((c) => [c, ...c.descendants()]); }
                querySelectorAll(sel) { return this.descendants().filter((el) => sel.split(',').some((s) => matchesChain(el, s.trim().split(/\s+/)))); }
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
            }
            const root = new El('div');
            const page = root.appendChild(new El('div', 'itemDetailPage', 'page'));
            const backdrop = page.appendChild(new El('div', 'itemBackdrop'));
            const nameCont = page.appendChild(new El('div', '', 'nameContainer'));
            const buttons = page.appendChild(new El('div', '', 'mainDetailButtons'));
            const playBtn = buttons.appendChild(new El('button', '', 'btnPlay detailButton', { 'data-action': 'resume' }));
            playBtn.appendChild(new El('div', '', 'detailButton-content'));
            const replayBtn = buttons.appendChild(new El('button', '', 'btnReplay detailButton hide'));
            const playstateBtn = buttons.appendChild(new El('button', '', 'btnPlaystate detailButton'));
            const i18n = { en: { play: 'Play', resume: 'Resume' }, fr: { play: 'Lecture', resume: 'Reprendre' } };
            const items = {
                aaa111: { Id: 'aaa111', Type: 'Movie', BackdropImageTags: ['bd1'], ImageTags: { Primary: 'p1' } },
                bbb222: { Id: 'bbb222', Type: 'Person', ImageTags: { Primary: 'p2' } },
            };
            const env = { lang: 'en', brand: 'NEONFLIX' };
            const detailCtx = vm.createContext({
                window: { location: { hash: '#/details?id=aaa111' }, history: { length: 2, back() {} } },
                document: { body: new El('body'), querySelector: (s) => root.querySelector(s), getElementById: (id) => root.descendants().find((e) => e.id === id) || null, createElement: (t) => new El(t) },
                isVideoPlayerActive: () => false,
                icon: () => '',
                apiBase: () => '',
                safeCssUrl: (u) => u,
                getBrandLogoText: () => env.brand,
                sfT: (k) => i18n[env.lang][k],
                fetchFullItemDetails: (id) => Promise.resolve(items[id]),
                setTimeout: (fn) => fn(),
            });
            vm.runInContext(`${backdropUrlSrc}\n${detailSrc}`, detailCtx);
            const flush = () => new Promise((r) => setImmediate(r));
            const label = () => playBtn.querySelector('.detailButton-text').textContent;

            detailCtx.enhanceItemDetailPage();
            assert.equal(label(), 'Play', 'Unwatched .btnPlay[data-action="resume"] with hidden .btnReplay must read Play');
            await flush();
            assert.match(backdrop.style.backgroundImage, /^url\("\/Items\/aaa111\/Images\/Backdrop\/0[^"]*"\), radial-gradient\(/, 'Movie backdrop must layer over the crimson fallback gradient');
            assert.equal(nameCont.getAttribute('data-bfx-kicker'), 'NEONFLIX   FILM');

            replayBtn.classList.remove('hide');
            detailCtx.enhanceItemDetailPage();
            assert.equal(label(), 'Resume', 'Visible .btnReplay marks the item resumable');
            env.lang = 'fr';
            detailCtx.enhanceItemDetailPage();
            assert.equal(label(), 'Reprendre', 'Play/Resume label must follow live UI language changes');
            replayBtn.classList.add('hide');
            page.listeners.click.forEach((fn) => fn({ target: { closest: (s) => (s === '.btnPlaystate' ? playstateBtn : null) } }));
            assert.equal(label(), 'Lecture', 'Watched toggles must resync the Play/Resume label');
            assert.equal(page.listeners.click.length, 1, 'Playstate click listener must bind once');

            backdrop.style.backgroundImage = 'url("/stale")';
            detailCtx.window.location.hash = '#/details?id=bbb222';
            detailCtx.enhanceItemDetailPage();
            assert.equal(backdrop.style.backgroundImage, '', 'Navigating to a new item must clear stale #itemBackdrop artwork immediately');
            await flush();
            assert.equal(backdrop.style.backgroundImage, '', 'Person / no-widescreen items must keep the gradient fallback (no portrait or 404 Primary)');
            assert.equal(nameCont.getAttribute('data-bfx-kicker'), 'NEONFLIX   PERSON');

            env.brand = 'CINEMAX';
            detailCtx.enhanceItemDetailPage();
            assert.equal(nameCont.getAttribute('data-bfx-kicker'), 'CINEMAX   PERSON', 'Live customBrandName changes must update the kicker without navigation');
        }
        // Manage Media "Add to collection" & Watch Party QR codes
        {
            const manageJs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/11b-manage-media-tools.js'), 'utf8');
            const wpJs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/12c-watch-together.js'), 'utf8');
            const wpCss = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/css/09-kids-and-watch-together.css'), 'utf8');
            const detailCss = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/css/06-login-top10-and-detail-modal.css'), 'utf8');
            const wpCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.WatchParty.cs'), 'utf8');
            const gpCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.GuestPasses.cs'), 'utf8');
            const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const js14 = fs.readFileSync(path.join(jsDir, '14-bootstrap-and-dpad-nav.js'), 'utf8');

            assert.match(manageJs, /act:\s*'collection'[\s\S]*?Add to collection/, 'Manage Media menu must include Add to collection');
            assert.match(manageJs, /\^\(Movie\|Series\|Video\|MusicVideo\)\$/, 'Add to collection must be limited to collection-visible item types');
            assert.match(manageJs, /IncludeItemTypes=BoxSet&Recursive=true/, 'Add to collection must list Jellyfin BoxSets');
            assert.match(manageJs, /\/Collections\?name=/, 'Add to collection must support creating a new collection via POST /Collections');
            assert.match(manageJs, /\/Collections\/'\s*\+\s*encodeURIComponent\(col\.id\)\s*\+\s*'\/Items\?ids=/, 'Add to collection must add/remove items via /Collections/{id}/Items');
            assert.doesNotMatch(manageJs, /ParentId='\s*\+\s*encodeURIComponent\(collectionId\)\s*\+\s*'&Ids=/, 'Membership probe must not combine ParentId with Ids');
            assert.match(detailCss, /\.bfx-col-row\.is-member\b/, 'Add to collection styles must be present');

            assert.match(wpCs, /\[HttpPost\("WatchParty\/InviteQr"\)\]/, 'Server must expose POST /StreamFlix/WatchParty/InviteQr');
            assert.match(wpCs, /StreamFlixWatchPartyService\.IsRoomActive\(cleanRoomId\)/, 'InviteQr must verify room is active');
            assert.match(wpCs, /BuildExternalServerBaseUrl\(request\?\.ClientOrigin\)/, 'InviteQr must build trusted external/LAN base URL');
            assert.match(gpCs, /WatchPartyRoomId[\s\S]*?comboQrSvg/, 'GuestPasses/Create must return comboUrl and comboQrSvg for active Watch Party rooms');
            assert.match(wpJs, /\/StreamFlix\/WatchParty\/InviteQr/, 'Watch Together modal must fetch local SVG QR for Household invite link');
            assert.match(wpJs, /watchPartyRoomId:\s*activeRoom\.roomId/, 'Watch Together Guest Pass creation must pass watchPartyRoomId for combo QR');
            assert.match(wpJs, /openWatchPartyQrZoomModal/, 'Watch Together modal must provide enlarged TV/couch QR zoom modal');
            assert.match(wpJs, /mountSanitizedQrSvg\(/, 'Watch Party QR rendering must sanitize SVG via mountSanitizedQrSvg');
            assert.match(wpCss, /\.bfx-wp-qr-zoom-frame\b/, 'Watch Party enlarged QR CSS must be present');
            assert.match(wpCs, /\/web\/index\.html\?watchparty=/, 'Household invite URL must target /web/index.html so proxies keep ?watchparty=');
            assert.match(gpCs, /room_not_found[\s\S]*?config\.GuestPasses\.Insert\(0, pass\)/, 'GuestPasses/Create must reject ended Watch Party rooms before persisting the pass');
            assert.match(css01, /body\.streamflix-in-video-player \.streamflix-modal-backdrop:not\(\.is-over-player\),/, 'In-player modal hiding must exempt .is-over-player backdrops');
            assert.match(js14, /\.streamflix-modal-backdrop\.is-over-player:not\(\.streamflix-modal-leave\)/, 'D-pad arrows must work for modals opened over the video player');
            assert.equal((wpJs.match(/allowInVideoPlayer: true/g) || []).length, 2, 'Watch Together and QR zoom modals must render over the video player');
            assert.match(js11, /isRemoteBackEvent\(ev\) && isTopModalBackdrop\(modalBackdrop\)[\s\S]{0,60}stopImmediatePropagation/, 'Detail modal Escape must only close the top-most modal');
            assert.match(wpJs, /focused\.tagName === 'SELECT'/, 'Live room pushes must not re-render while the Guest profile <select> is focused');
            assert.match(wpJs, /gp\.id === selectedGuestProfileId \? ' selected'/, 'Guest profile selection must survive live re-renders');
            assert.match(wpJs, /\.then\(function \(created\) \{\s*if \(modalClosed\) \{/, 'Guest Pass creation must not re-render a closed modal');
            assert.match(wpJs, /householdQrByRoomId\[k\]\.status === 'error'/, 'Refresh must retry failed Household QR loads');
            assert.doesNotMatch(`${detailCss}\n${wpCss}`, /\.bfx-(?:col|wp-qr)[\w.-]*:hover[^{,]*,\s*\n[^{]*:focus-visible/, 'Collection/QR :hover and :focus-visible rules must be split for non-:focus-visible WebViews');
            assert.match(wpCss, /min\(300px, 68vw, 44vh\)/, 'QR zoom frame must fit short landscape viewports');
            assert.match(detailCss, /html\.bfx-no-flex-gap \.bfx-col-row > \* \+ \*/, 'Collection rows need a flex-gap fallback');
            assert.match(wpCss, /html\.bfx-no-flex-gap \.bfx-wp-qr-layout > \* \+ \*/, 'QR layout needs a flex-gap fallback');
            assert.ok(!manageJs.includes('\r'), '11b-manage-media-tools.js must use LF line endings');

            // Fake DOM shared by the behavioral checks below
            const fakeDoc = () => {
                const doc = { activeElement: null, listeners: [], body: { children: [] } };
                doc.body.appendChild = (el) => { el.parentNode = doc.body; doc.body.children.push(el); };
                doc.body.removeChild = (el) => { doc.body.children = doc.body.children.filter((x) => x !== el); el.parentNode = null; };
                doc.createElement = () => {
                    const el = { parentNode: null, innerHTML: '', listeners: {}, focus() { doc.activeElement = el; } };
                    let cls = new Set();
                    Object.defineProperty(el, 'className', { get: () => [...cls].join(' '), set: (v) => { cls = new Set(String(v).split(/\s+/).filter(Boolean)); } });
                    el.classList = { contains: (c) => cls.has(c), add: (c) => cls.add(c), remove: (c) => cls.delete(c) };
                    el.addEventListener = (t, fn) => { (el.listeners[t] ||= []).push(fn); };
                    return el;
                };
                doc.querySelectorAll = (sel) => {
                    assert.equal(sel, '.streamflix-modal-backdrop:not(.streamflix-modal-leave)');
                    return doc.body.children.filter((el) => el.classList.contains('streamflix-modal-backdrop') && !el.classList.contains('streamflix-modal-leave'));
                };
                doc.contains = (el) => doc.body.children.includes(el);
                doc.getElementById = () => null;
                doc.addEventListener = (t, fn) => doc.listeners.push(fn);
                doc.removeEventListener = (t, fn) => { doc.listeners = doc.listeners.filter((x) => x !== fn); };
                doc.keydown = (key) => {
                    let stopped = false;
                    const ev = { key, preventDefault() {}, stopImmediatePropagation() { stopped = true; } };
                    for (const fn of [...doc.listeners]) { if (stopped) break; fn(ev); }
                };
                return doc;
            };

            // Behavioral: stacked modals close one at a time on Escape/Back; over-player modals are tagged
            {
                const js04 = fs.readFileSync(path.join(jsDir, '04-modals-and-signin-gate.js'), 'utf8');
                const modalSrc = js04.slice(js04.indexOf('    // Stacked modals each register'), js04.indexOf('    function confirmDialog'));
                const doc = fakeDoc();
                const modalCtx = vm.createContext({
                    document: doc, state: {}, sanitizeClassNames: (c) => c || '', isRemoteBackEvent: (ev) => ev.key === 'Escape',
                    prefersReducedMotion: () => true, isTvOrDpadActive: () => false, setTimeout: (fn) => fn(),
                });
                vm.runInContext(modalSrc, modalCtx);
                const closed = [];
                const parent = modalCtx.openModal('<p>parent</p>', { allowInVideoPlayer: true, onClose: () => closed.push('parent') });
                const zoom = modalCtx.openModal('<p>zoom</p>', { onClose: () => closed.push('zoom') });
                assert.ok(parent.el.classList.contains('is-over-player') && !zoom.el.classList.contains('is-over-player'), 'allowInVideoPlayer must tag only the requesting backdrop');
                doc.keydown('Escape');
                assert.deepEqual(closed, ['zoom'], 'Escape on stacked modals must close only the top-most modal');
                doc.keydown('Escape');
                assert.deepEqual(closed, ['zoom', 'parent'], 'Second Escape must close the underlying modal');
            }

            // Behavioral: QR zoom renders over the player, focuses its primary action and reports prior focus on close
            {
                const zoomSrc = wpJs.slice(wpJs.indexOf('    function openWatchPartyQrZoomModal'), wpJs.indexOf('    function openWatchTogetherModal'));
                let modalOpts = null;
                const btns = {};
                const prior = { id: 'bfx-wp-household-qr-btn' };
                const zoomDoc = { activeElement: prior };
                const mkBtn = (id) => (btns[id] = { id, addEventListener() {}, focus() { zoomDoc.activeElement = this; } });
                const zoomCtx = vm.createContext({
                    document: zoomDoc, setTimeout: (fn) => fn(), escapeHtml: (s) => String(s), icon: () => '', iconLabel: (i, l) => l,
                    mountSanitizedQrSvg: () => {}, copyTextToClipboard: () => {},
                    openModal: (html, opts) => {
                        modalOpts = opts;
                        let isClosed = false;
                        return { modal: { querySelector: (s) => (s === '[data-act="close"]' ? mkBtn('close') : (html.includes(s.slice(1)) ? mkBtn(s.slice(1)) : null)) },
                            isClosed: () => isClosed, close: () => { isClosed = true; opts.onClose(); } };
                    },
                });
                vm.runInContext(zoomSrc, zoomCtx);
                let reported = null;
                const zm = zoomCtx.openWatchPartyQrZoomModal({ qrSvg: '<svg></svg>', url: 'https://x/web/index.html?watchparty=ABC123#/home', roomCode: 'abc123', onClose: (pf) => { reported = pf; } });
                assert.equal(modalOpts.allowInVideoPlayer, true, 'QR zoom must render over the video player');
                assert.equal(zoomDoc.activeElement, btns['bfx-wp-qr-zoom-copy-btn'], 'QR zoom must move focus to Copy so OK/Enter cannot reopen it');
                zm.close();
                assert.equal(reported, prior, 'QR zoom must hand prior focus back for restoration');
            }

            // Behavioral: Add to collection probes, toggles, creates and keeps focus
            {
                const colSrc = manageJs.slice(manageJs.indexOf('    // Jellyfin collections only surface'));
                const resolveCtx = vm.createContext({});
                vm.runInContext(colSrc.slice(0, colSrc.indexOf('    function fetchAdminItems')), resolveCtx);
                const movie = { Id: 'm1', Type: 'Movie' };
                assert.equal(resolveCtx.resolveCollectionTarget(movie), movie);
                assert.deepEqual({ ...resolveCtx.resolveCollectionTarget({ Id: 'e1', Type: 'Episode', SeriesId: 's1', SeriesName: 'Show' }) }, { Id: 's1', Name: 'Show', Type: 'Series' }, 'Episodes must target their parent series');
                assert.equal(resolveCtx.resolveCollectionTarget({ Id: 'e2', Type: 'Episode' }), null, 'Orphan episodes cannot be added to collections');
                ['BoxSet', 'TvChannel', 'Program'].forEach((t) => assert.equal(resolveCtx.resolveCollectionTarget({ Id: 'x', Type: t }), null, `${t} must not offer Add to collection`));

                const doc = { activeElement: null };
                const mkInput = () => ({ value: '', style: {}, listeners: {}, addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }, focus() {} });
                const listEl = mkInput();
                listEl.scrollTop = 0;
                listEl.clientHeight = 300;
                listEl.buttons = [];
                Object.defineProperty(listEl, 'innerHTML', {
                    get: () => listEl.html,
                    set(v) {
                        listEl.html = v;
                        listEl.buttons = v.split(/<div class="bfx-col-row(?=[ "])/).slice(1).map((row) => {
                            const btn = { row, getAttribute: (n) => (n === 'data-col-toggle' ? row.match(/data-col-toggle="([^"]+)"/)[1] : null), focus() { doc.activeElement = btn; } };
                            btn.closest = () => btn;
                            return btn;
                        });
                    },
                });
                listEl.contains = (el) => listEl.buttons.includes(el);
                listEl.querySelectorAll = () => listEl.buttons;
                Object.defineProperty(listEl, 'firstElementChild', { get: () => listEl.buttons[0] || null });
                const els = { '#bfx-col-list': listEl, '#bfx-col-err': mkInput(), '#bfx-col-new-name': mkInput(), '#bfx-col-create-btn': mkInput(), '#bfx-col-filter-wrap': mkInput(), '#bfx-col-filter': mkInput(), '[data-act="close"]': mkInput() };
                const rowFor = (id) => listEl.buttons.find((b) => b.getAttribute('data-col-toggle') === id);
                const fire = (el, type, ev = {}) => el.listeners[type].forEach((fn) => fn(ev));

                const calls = [];
                let inFlight = 0;
                let maxInFlight = 0;
                const failures = { c33: 2 }; // both the /Items and /Users/{id}/Items fallback fail once
                const members = { c02: ['item1', 'x'], c33: ['item1'] };
                const colCtx = vm.createContext({
                    document: doc, state: { adminAuth: { userId: 'fresh', accessToken: 't2' } }, setTimeout: () => 0, clearTimeout: () => {},
                    normalizeGuid: (s) => String(s).toLowerCase(), escapeHtml: (s) => String(s), iconLabel: (i, l) => l, showToast: () => {},
                    canManageMediaItems: () => true, manageMediaErrorToast: () => {}, runWithManageAuth: (fn) => fn({ userId: 'fresh', accessToken: 't2' }),
                    openModal: () => { let isClosed = false; return { modal: { querySelector: (s) => els[s] }, isClosed: () => isClosed, close: () => { isClosed = true; } }; },
                    adminApiFetch: (auth, url, opts) => {
                        calls.push({ auth, url, method: (opts && opts.method) || 'GET' });
                        const parent = (url.match(/ParentId=(\w+)/) || [])[1];
                        if (!parent) return Promise.resolve(opts && /^\/Collections\?/.test(url) ? { Id: 'NEW1' } : {});
                        inFlight++;
                        maxInFlight = Math.max(maxInFlight, inFlight);
                        return Promise.resolve().then(() => {
                            inFlight--;
                            if (failures[parent]-- > 0) throw new Error('probe failed');
                            return { Items: (members[parent] || []).map((Id) => ({ Id })) };
                        });
                    },
                });
                vm.runInContext(colSrc, colCtx);
                const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
                const raw = Array.from({ length: 35 }, (_, i) => ({ Id: `c${String(i).padStart(2, '0')}`, Name: i === 34 ? 'Zeta Picks' : `Set ${String(i).padStart(2, '0')}`, ChildCount: 0 }));
                colCtx.openAddToCollectionDialog({ userId: 'stale', accessToken: 't1' }, { Id: 'ITEM1', Name: 'Movie' }, raw, {});
                await flush();
                const probes = () => calls.filter((c) => /ParentId=/.test(c.url));
                assert.equal(probes().length, 30, 'Opening with >30 collections must still probe the first 30 (ChildCount 0 is not trusted)');
                assert.ok(maxInFlight <= 4, 'Membership probes must stay within 4 concurrent requests');
                assert.ok(probes().every((c) => c.auth.userId === 'fresh' && /Limit=2000/.test(c.url)), 'Probes must use the freshest admin auth and Limit=2000');
                assert.match(rowFor('c02').row, /is-member[\s\S]*2 titles[\s\S]*Remove/, 'Probe results must mark membership and refresh the stale count');
                assert.match(rowFor('c05').row, />Add\s*</);

                rowFor('c05').focus();
                fire(listEl, 'click', { target: rowFor('c05') });
                assert.match(rowFor('c05').row, /is-busy" aria-disabled="true[\s\S]*Updating/, 'Busy rows must stay focusable while updating');
                assert.equal(doc.activeElement, rowFor('c05'), 'Focus must follow the toggled row across re-renders');
                await flush();
                assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/Collections/c05/Items?ids=ITEM1'));
                assert.match(rowFor('c05').row, /is-member[\s\S]*1 title[\s\S]*Remove/);
                assert.equal(doc.activeElement, rowFor('c05'), 'Focus must survive the settled re-render');

                els['#bfx-col-filter'].value = 'zeta';
                fire(els['#bfx-col-filter'], 'input');
                await flush();
                assert.equal(listEl.buttons.length, 1);
                assert.ok(probes().some((c) => /ParentId=c34/.test(c.url)), 'Filtering must probe newly visible rows beyond the first 30');

                els['#bfx-col-filter'].value = 'set 33';
                fire(els['#bfx-col-filter'], 'input');
                await flush();
                assert.match(rowFor('c33').row, />Add\s*</, 'Failed probes leave membership unknown');
                fire(els['#bfx-col-filter'], 'input');
                await flush();
                assert.match(rowFor('c33').row, /Remove/, 'Failed probes must be retried on the next filter pass');

                els['#bfx-col-new-name'].value = 'Brand New';
                fire(els['#bfx-col-create-btn'], 'click');
                await flush();
                assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/Collections?name=Brand%20New&ids=ITEM1&isLocked=false'));
                assert.equal(els['#bfx-col-filter'].value, '', 'Creating a collection outside the active filter must clear the filter');
                assert.match(rowFor('new1').row, /is-member[\s\S]*Remove/, 'Newly created collection must render as a member');
                assert.equal(listEl.buttons.length, 36);
            }
        }
        // Issue #54: Profile switcher background artwork & server API library scoping
        {
            const ctrlMainCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.cs'), 'utf8');
            const ctrlSeerrCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.SeerrAndShowcase.cs'), 'utf8');
            const compatCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/JellyfinCompat.cs'), 'utf8');
            const syncJs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/02-jf12-interceptors-and-sync.js'), 'utf8');
            const gateJs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/04-modals-and-signin-gate.js'), 'utf8');
            const pickerJs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/05-profile-picker-and-editor.js'), 'utf8');

            assert.match(ctrlMainCs, /serverLibraries\s*=\s*hasAccess\s*&&\s*effectiveAdmin\s*\?/, 'PublicConfig must not leak all serverLibraries to non-admin callers (#54)');
            assert.match(ctrlMainCs, /showcaseItems\s*=\s*hasAccess\s*&&\s*!isGuestPass\s*\?\s*GetShowcaseItemsForCaller\(/, 'PublicConfig showcaseItems must be caller/library scoped (#54)');
            assert.match(ctrlSeerrCs, /FilterPopularScoresForUser\(/, 'GetPopularScores must filter scores for non-admin callers (#54)');
            assert.match(ctrlSeerrCs, /VerifyLocalJellyfinMediaId\(\s*string\?\s*rawId,\s*CallerContext\s*caller/, 'Seerr VerifyLocalJellyfinMediaId must check caller visibility (#54)');
            assert.match(compatCs, /popularScores\s*=\s*scopedPopularScores/, 'BuildHubBootstrap must filter popularScores to visible items (#54)');
            assert.match(pickerJs, /clearShowcaseAndMediaCaches\(\);\s*if\s*\(!openAccess\)/, 'Sign-out must always clear showcase/media caches even on LAN bypass (#54)');

            // Server invariants: fail-closed folder checks, picker sampling, Watch Party media scoping, metadata minimization
            const ctrlDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers');
            const readCtrl = (name) => fs.readFileSync(path.join(ctrlDir, 'StreamFlixController.' + name + '.cs'), 'utf8');
            const folderSetSrc = compatCs.slice(compatCs.indexOf('internal static bool IsItemInAnyFolderSet('), compatCs.indexOf('public static List<object> GetServerMediaLibraries'));
            assert.doesNotMatch(folderSetSrc, /return true;/, 'IsItemInAnyFolderSet must fail closed on null/empty/throwing GetCollectionFolders (#54)');
            assert.ok((compatCs.match(/FailsClosedForZeroFolders\(/g) || []).length >= 5, 'Hub/ClientApi item queries must fail closed for zero accessible folders (#54)');
            for (const key of ['AllowedTags', 'BlockUnratedItems', 'BlockedTags', 'MaxParentalRatingSubScore']) {
                assert.ok(compatCs.includes('"' + key + '"'), 'Scoped showcase cache key must include ' + key + ' (#54)');
            }
            const callerShowcaseSrc = ctrlSeerrCs.slice(ctrlSeerrCs.indexOf('GetShowcaseItemsForCaller('), ctrlSeerrCs.indexOf('private object SerializeSeerrDetail('));
            assert.match(callerShowcaseSrc, /IsUnlockedPickerShowcaseProfile\(config, p, caller, localNow\)/, 'Unactivated picker must skip PIN/lock/bedtime profiles (#54)');
            assert.match(callerShowcaseSrc, /CanCallerActivateProfile\(config, p, linkedUser, false, caller, out _\)/, 'Unactivated picker must only sample activatable profiles (#54)');
            assert.match(callerShowcaseSrc, /enforceKids \|\| hasKidsOnPicker/, 'Shared picker with Kids cards must use Kids-safe artwork (#54)');
            assert.doesNotMatch(readCtrl('WatchParty') + readCtrl('ClientApi'), /rooms = StreamFlixWatchPartyService\.ListActiveRooms\(\)/, 'Watch Party room lists must be filtered by caller media access (#54)');
            assert.match(readCtrl('Trailers'), /linkedProfiles\.All\(ProfileAllows\)/, 'Trailer lookup without a profile must not widen access via Any (#54)');
            assert.match(readCtrl('Profiles'), /allowedLibraryIds = exposeLinkScope \?/, 'MapProfilePublic must hide library scope for non-activatable profiles (#54)');
            assert.match(ctrlMainCs, /heroLibraryIds = hasAccess \?/, 'PublicConfig heroLibraryIds requires household access (#54)');
            assert.match(ctrlMainCs, /navLibraryIds = hasAccess \?/, 'PublicConfig navLibraryIds requires household access (#54)');

            // Unscoped CACHED_CONFIG_KEY: single stripping writer, stripped hydrate, session-lost/profile-switch ordering
            const coreJs = fs.readFileSync(path.join(jsDir, '01-core-state-and-api.js'), 'utf8');
            const authJs = fs.readFileSync(path.join(jsDir, '03-auth-flows-and-activation.js'), 'utf8');
            const hubJs = fs.readFileSync(path.join(jsDir, '08-cinema-hub-and-hero.js'), 'utf8');
            const allJs = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(jsDir, f), 'utf8')).join('\n');
            assert.equal((allJs.match(/saveJson\(CACHED_CONFIG_KEY/g) || []).length, 1, 'Every CACHED_CONFIG_KEY write must go through persistCachedConfigSnapshot (#54)');
            assert.match(coreJs, /config:\s*stripScopedConfigFields\(loadJson\(CACHED_CONFIG_KEY, null\)\)/, 'Cold-boot hydrate must strip scoped showcase/library lists (#54)');
            const strippedSaves = {};
            const stripCtx = vm.createContext({ CACHED_CONFIG_KEY: 'sf_cfg', saveJson: (k, v) => { strippedSaves[k] = v; } });
            vm.runInContext(coreJs.slice(coreJs.indexOf('    // CACHED_CONFIG_KEY is shared'), coreJs.indexOf('    function loadSessionJson')), stripCtx);
            const srcCfg = { hasAccess: true, showcaseItems: [{ id: 'x' }], serverLibraries: [{ id: 'y' }], profiles: [] };
            stripCtx.persistCachedConfigSnapshot(srcCfg);
            assert.deepEqual(Object.keys(strippedSaves.sf_cfg).sort(), ['hasAccess', 'profiles']);
            assert.equal(srcCfg.showcaseItems.length, 1, 'Stripping must not mutate the live config');
            const lostSrc = syncJs.slice(syncJs.indexOf('    function handleHouseholdSessionLost'), syncJs.indexOf('    // Copies server-authoritative'));
            assert.match(lostSrc, /lockedProfileId = null;\s*clearShowcaseAndMediaCaches\(\);\s*persistCachedConfigSnapshot\(state\.config\);/, 'Session loss must always clear and persist scoped caches, incl. LAN bypass (#54)');
            assert.match(syncJs, /function setHouseholdSession\(session\) \{[^}]*clearAdminAuth\(\);/, 'Every sign-in must drop stale adminAuth (#54)');
            const actSrc = authJs.slice(authJs.indexOf('    function activateServerProfile'), authJs.indexOf('    function getUnderlyingApiClientAuth'));
            const switchIdx = actSrc.indexOf('if (activated.id !== prevProfileId || normNewUid !== normPrevUid) {');
            assert.ok(switchIdx > 0 && switchIdx < actSrc.indexOf('persistCachedConfigSnapshot(state.config)'), 'Profile switch must clear scoped caches before persisting CACHED_CONFIG_KEY (#54)');
            assert.match(actSrc.slice(switchIdx), /^[^]*?showcaseItems = \[\];\s*state\.config\.serverLibraries = \[\];[^]*?removeItem\(SHOWCASE_ITEMS_KEY\)/);
            assert.doesNotMatch(actSrc, /sessionHasAdmin/, 'Non-admin profile activation must not persist isAdmin from the household session (#54)');
            assert.match(hubJs, /function persistShowcaseWallCache\(\) \{\s*try \{\s*if \(state\.configLoadedFromServer && hasHouseholdAccess\(\) && !isGuestPassSession\(\)\)/, 'Wall cache writes require server-loaded config (#54)');
            assert.equal((hubJs.match(/saveJson\(SHOWCASE_ITEMS_KEY/g) || []).length, 1);
            // Behavioral VM check: scoped showcaseItems, empty server list overwrite, legacy cache purge & wall signature rebuild
            const scopeFnSrc = syncJs.slice(syncJs.indexOf('    function getShowcaseCacheScopeKey'), syncJs.indexOf('    function isProfileManagementAdmin'));
            const wallSrc = gateJs.slice(gateJs.indexOf('    function isPickerGateView'), gateJs.indexOf('    // Swaps the gate'))
                + '\n'
                + gateJs.slice(gateJs.indexOf('    function getShowcaseItemsForWall'), gateJs.indexOf('    function buildNetflixBackdropWallHtml'));
            const store = new Map();
            store.set('sf_showcase', JSON.stringify([{ id: 'restricted999', name: 'Secret Admin Film', hasBackdrop: true }]));
            const gridAttrs = {};
            const gridEl = {
                innerHTML: '',
                children: [],
                getAttribute: (k) => (k in gridAttrs ? gridAttrs[k] : null),
                setAttribute: (k, v) => { gridAttrs[k] = String(v); },
                removeAttribute: (k) => { delete gridAttrs[k]; },
                querySelectorAll: () => [],
            };
            const wallCtx = vm.createContext({
                SHOWCASE_ITEMS_KEY: 'sf_showcase',
                state: {
                    configLoadedFromServer: false,
                    noBackdropItemIds: {},
                    itemCache: { leak1: { Id: 'leak1', Name: 'Cached Restricted', Type: 'Movie', BackdropImageTags: ['b'] } },
                    hubData: { userId: 'other-user', allMovies: [{ Id: 'hubLeak', Name: 'Other User Movie', Type: 'Movie', BackdropImageTags: ['b'] }] },
                    activeProfile: { id: 'p-restricted', jellyfinUserId: 'user-restricted' },
                    config: { isAdmin: false, isGuestPass: false, hasAccess: true, profiles: [{ id: 'p-restricted' }], showcaseItems: [{ id: 'coldboot01', name: 'Cold Boot Leak', type: 'Movie', hasBackdrop: true }] },
                },
                document: { getElementById: (id) => (id === 'streamflix-netflix-wall-grid' ? gridEl : null) },
                localStorage: {
                    getItem: (k) => (store.has(k) ? store.get(k) : null),
                    setItem: (k, v) => store.set(k, String(v)),
                    removeItem: (k) => store.delete(k),
                },
                loadJson: (k, fb) => (store.has(k) ? JSON.parse(store.get(k)) : fb),
                normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
                getActiveUserId: () => 'user-restricted',
                hasHouseholdAccess: () => true,
                isGuestPassSession: () => false,
                apiBase: () => '',
                getBrandLogoText: () => 'S',
                escapeHtml: (s) => String(s || ''),
                bindNetflixWallImageFallbacks: () => {},
            });
            vm.runInContext(`${scopeFnSrc}\n${wallSrc}`, wallCtx);

            // Cold-boot config.showcaseItems, legacy unscoped localStorage, itemCache and mismatched hubData must all be excluded
            assert.deepEqual(Array.from(wallCtx.getShowcaseItemsForWall()), [], 'Cold-boot cached showcaseItems, legacy localStorage, itemCache and other-user hubData must never leak into wall (#54)');
            assert.equal(store.has('sf_showcase'), false, 'Legacy unscoped localStorage showcase array must be purged (#54)');

            // Server returns authorized item -> wall renders it and records data-wall-sig
            wallCtx.state.configLoadedFromServer = true;
            wallCtx.state.config.showcaseItems = [{ id: 'allowed001', name: 'Allowed Movie', type: 'Movie', hasBackdrop: true, hasPrimary: true }];
            wallCtx.syncNetflixBackdropWallForView('picker');
            assert.equal(gridEl.getAttribute('data-wall-sig'), 'allowed001');
            assert.match(gridEl.innerHTML, /Allowed Movie/);
            assert.doesNotMatch(gridEl.innerHTML, /Secret Admin Film|Cached Restricted|Other User Movie/);

            // Server subsequently returns empty showcaseItems (e.g. restricted empty library) -> wall MUST rebuild & clear prior artwork
            gridEl.children = [{}];
            wallCtx.state.config.showcaseItems = [];
            wallCtx.syncNetflixBackdropWallForView('picker');
            assert.equal(gridEl.getAttribute('data-wall-sig'), '');
            assert.doesNotMatch(gridEl.innerHTML, /Allowed Movie|<img /);

            // Jellyfin MPV Shim & Direct Remote Cast Support checks
            const headerJs = fs.readFileSync(path.join(jsDir, '06-header-brand-and-account-menu.js'), 'utf8');
            const detailJs = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const css03Full = fs.readFileSync(path.join(cssDir, '03-header-hero-and-hub-cards.css'), 'utf8');
            const css08Full = fs.readFileSync(path.join(cssDir, '08-user-settings-and-mobile-dock.css'), 'utf8');

            assert.match(hubJs, /if \(!isRemoteCasting\) \{\s*showPlaybackLoader\(/, 'playItemImmediately must skip blocking playback loader while remote casting');
            assert.match(hubJs, /if \(!isRemoteCasting && itemObj && \(itemObj\.Type === 'Audio'/, 'playItemImmediately must not trap audio in local mini-player while remote casting');
            assert.match(detailJs, /id="streamflix-modal-cast-btn"[\s\S]*?Play on Device/, 'Media detail modal must expose neutral Play on Device action');
            assert.doesNotMatch(detailJs, /Play on Device \/ MPV Shim/, 'Media detail modal must use neutral Cast / Play on Device wording');
            assert.doesNotMatch(headerJs, /MPV SHIM|Play on Device \/ MPV Shim|findGoogleCastMenuItemInDom/, 'Header JS must not expose MPV Shim branding or dead helpers');
            assert.match(css03Full, /body\.streamflix-in-video-player #streamflix-remote-cast-bar[\s\S]*?display:\s*none\s*!important;/, 'Remote cast bar must hide inside video player');
            assert.match(css08Full, /\.nowPlayingBar,[\s\S]*?#streamflix-remote-cast-bar\s*\{\s*bottom:\s*calc\(78px \+ env\(safe-area-inset-bottom, 0px\)\) !important;\s*z-index:\s*9986 !important;/, 'Mobile dock CSS must lift .nowPlayingBar and #streamflix-remote-cast-bar above mobile dock');

            // Behavioral VM test for Play On non-hijacking, MPV Shim discovery/sorting, play URL & 404 recovery
            const castSlice = headerJs.slice(
                headerJs.indexOf('    function isGoogleCastMenuItemNode('),
                headerJs.indexOf('    function openRemoteCastTracksModal(')
            );
            const makeChoiceNode = (dataId, text, extraClass) => {
                let clicked = false;
                const classes = new Set((extraClass || 'actionSheetMenuItem').split(/\s+/).filter(Boolean));
                return {
                    get clicked() { return clicked; },
                    click() { clicked = true; },
                    textContent: text,
                    classList: { contains: (c) => classes.has(c) },
                    getAttribute: (k) => (k === 'data-id' ? dataId : null),
                    matches: (sel) => (dataId === 'Google Cast' && sel.includes('data-id="Google Cast"')) || (dataId === 'chromecast' && sel.includes('data-id="chromecast"')),
                    querySelector: () => null,
                };
            };
            const bodyClasses = new Set();
            let openSheets = [];
            let anchored = 0;
            const fetchLog = [];
            let nextFetchStatus = 204;
            const toasts = [];
            let nativeCastState = { connected: false, deviceName: '' };
            const castCtx = vm.createContext({
                state: { activeProfile: { id: 'p1', isKids: false }, remoteCastTarget: null, remoteCastState: null, remoteCastPollTimer: null },
                window: { isSecureContext: true, ApiClient: { deviceId: () => 'own-browser-dev-1' } },
                document: {
                    hidden: false,
                    body: { classList: { add: (c) => bodyClasses.add(c), remove: (c) => bodyClasses.delete(c), contains: (c) => bodyClasses.has(c) } },
                    getElementById: () => null,
                    querySelectorAll: () => [],
                    dispatchEvent: () => {},
                },
                setTimeout: (fn) => { return 1; },
                clearTimeout: () => {},
                setInterval: () => 1,
                clearInterval: () => {},
                getOpenRemotePlayMenus: () => openSheets,
                anchorFloatingPlayOnSheetTopRight: () => { anchored++; },
                getNativeCastState: () => nativeCastState,
                isStreamFlixRuntimeEnabled: () => true,
                isGuestPassSession: () => false,
                isKidsProfileActive: () => Boolean(castCtx.state.activeProfile && castCtx.state.activeProfile.isKids),
                getJellyfinAuthContext: () => ({ userId: 'u1', token: 'tok1' }),
                getActiveUserId: () => 'u1',
                getActiveToken: () => 'tok1',
                resolveActiveApiClient: () => ({ deviceId: () => 'own-browser-dev-1' }),
                isSafeJellyfinSessionId: (sid) => /^[a-zA-Z0-9_-]{1,128}$/.test(String(sid || '').trim()),
                syncHeaderCastIndicator: () => {},
                syncRemoteCastControlBar: () => {},
                showToast: (msg, kind) => { toasts.push({ msg, kind }); },
                apiFetch: (url, opts) => {
                    fetchLog.push({ url, opts });
                    if (nextFetchStatus >= 400) {
                        const err = new Error('HTTP ' + nextFetchStatus);
                        err.status = nextFetchStatus;
                        return Promise.reject(err);
                    }
                    return Promise.resolve(null);
                },
            });
            vm.runInContext(castSlice, castCtx);

            // Scenario A: Google Cast + Jellyfin MPV Shim both present -> must NOT click Google Cast and must keep sheet visible
            const gcNodeA = makeChoiceNode('Google Cast', 'Google Cast');
            const mpvNodeA = makeChoiceNode('sess-mpv-1', 'Living Room PC - Jellyfin MPV Shim');
            const sheetA = {
                style: { setProperty: () => {} },
                querySelectorAll: (sel) => (sel.includes('actionSheetMenuItem') ? [gcNodeA, mpvNodeA] : []),
            };
            openSheets = [];
            castCtx.autoSelectGoogleCastFromPlayOnSheet(() => { openSheets = [sheetA]; });
            assert.equal(gcNodeA.clicked, false, 'Must NEVER auto-click Google Cast when Jellyfin MPV Shim is also in the Play On sheet');
            assert.equal(bodyClasses.has('bfx-cast-probing'), false, 'Must uncloak Play On sheet when MPV Shim is present');
            assert.ok(anchored >= 1, 'Must anchor visible Play On sheet top-right');

            // Scenario B: Only Google Cast (+ Cancel button) -> auto-clicks Google Cast
            const gcNodeB = makeChoiceNode('Google Cast', 'Google Cast');
            const cancelNodeB = makeChoiceNode('cancel', 'Cancel', 'actionSheetMenuItem actionSheetCancel');
            const sheetB = {
                style: { setProperty: () => {} },
                querySelectorAll: (sel) => (sel.includes('actionSheetMenuItem') ? [gcNodeB, cancelNodeB] : []),
            };
            openSheets = [];
            castCtx.autoSelectGoogleCastFromPlayOnSheet(() => { openSheets = [sheetB]; });
            assert.equal(gcNodeB.clicked, true, 'Must still auto-click Google Cast when it is the sole player choice');

            // Session filtering & sorting: MPV Shim first, self deviceId and unsafe IDs excluded
            const sortedSessions = castCtx.filterAndSortRemoteSessions([
                { Id: 'own-sess', DeviceId: 'own-browser-dev-1', DeviceName: 'This Browser', Client: 'Jellyfin Web', SupportsRemoteControl: true, PlayableMediaTypes: ['Video'] },
                { Id: '../evil', DeviceId: 'bad-dev', DeviceName: 'Bad', Client: 'Jellyfin MPV Shim', SupportsRemoteControl: true, PlayableMediaTypes: ['Video'] },
                { Id: 'sess-tv-1', DeviceId: 'tv-dev', DeviceName: 'Bedroom TV', Client: 'Android TV', SupportsRemoteControl: true, PlayableMediaTypes: ['Video', 'Audio'] },
                { Id: 'sess-mpv-9', DeviceId: 'mpv-dev', DeviceName: 'HTPC', Client: 'Jellyfin MPV Shim', ApplicationVersion: '3.3.0', SupportsRemoteControl: true, PlayableMediaTypes: ['Video', 'Audio', 'Photo'], SupportedCommands: ['ToggleFullscreen', 'SetVolume', 'Mute', 'Unmute'] },
            ]);
            assert.equal(sortedSessions.length, 2, 'Own browser session and unsafe session IDs must be filtered out');
            assert.equal(sortedSessions[0].sessionId, 'sess-mpv-9', 'Jellyfin MPV Shim must sort first');
            assert.equal(sortedSessions[0].isMpvShim, true);
            assert.equal(sortedSessions[0].supportsPhoto, true);

            // Kids & Guest Pass blocking
            assert.equal(castCtx.canUseRemoteCastControl(), true);
            castCtx.state.activeProfile.isKids = true;
            assert.equal(castCtx.canUseRemoteCastControl(), false, 'Kids profile must not access remote cast controls');
            castCtx.state.activeProfile.isKids = false;

            // Play URL & GeneralCommand payload + 404 cleanup
            const playUrl = castCtx.buildRemoteCastPlayUrl('sess-mpv-9', { Id: 'movie_123', MediaSources: [{ Id: 'src_456' }] }, 2, -1, 123456789.9, 'PlayNow');
            assert.equal(playUrl, '/Sessions/sess-mpv-9/Playing?PlayCommand=PlayNow&ItemIds=movie_123&StartPositionTicks=123456789&AudioStreamIndex=2&SubtitleStreamIndex=-1&MediaSourceId=src_456');

            castCtx.setRemoteCastTarget(sortedSessions[0], { silent: true });
            await castCtx.sendRemoteCastCommand('SetVolume', { Volume: 65 });
            assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Command');
            assert.equal(fetchLog[fetchLog.length - 1].opts.body, JSON.stringify({ Name: 'SetVolume', Arguments: { Volume: '65' } }));
            const blockedCmd = await castCtx.sendRemoteCastCommand('EvilCommand', {});
            assert.equal(blockedCmd, false, 'Unlisted general commands must be rejected');

            nextFetchStatus = 404;
            const playRes = await castCtx.sendRemoteCastPlay('sess-mpv-9', { Id: 'movie_123', Name: 'Test Film' }, null, null, 0, 'HTPC (MPV Shim)', 'PlayNow');
            assert.equal(playRes, false);
            assert.equal(castCtx.state.remoteCastTarget, null, '404 on remote session play must cleanly clear stale target');
            nextFetchStatus = 204;

            // Explicit StartPositionTicks=0 (start from beginning) is preserved; never sent for queueing or live TV
            assert.equal(castCtx.buildRemoteCastPlayUrl('s1', { Id: 'm1' }, null, null, 0, 'PlayNow'), '/Sessions/s1/Playing?PlayCommand=PlayNow&ItemIds=m1&StartPositionTicks=0');
            assert.equal(castCtx.buildRemoteCastPlayUrl('s1', { Id: 'm1' }, null, null, 0, 'PlayNext'), '/Sessions/s1/Playing?PlayCommand=PlayNext&ItemIds=m1');
            assert.equal(castCtx.buildRemoteCastPlayUrl('s1', { Id: 'ch1', Type: 'TvChannel' }, null, null, 0, 'PlayNow'), '/Sessions/s1/Playing?PlayCommand=PlayNow&ItemIds=ch1');

            // Session-id data-id named like a Chromecast must never be classified as the Google Cast plugin
            assert.equal(castCtx.isGoogleCastMenuItemNode(makeChoiceNode('a1b2c3d4', 'Living Room Chromecast')), false);
            assert.equal(castCtx.isGoogleCastMenuItemNode(makeChoiceNode('', 'Google Cast')), true, 'Menu items without data-id still match by label');

            // MusicAlbum containers expand to ordered, validated track ids before POST /Sessions/{id}/Playing
            const userItemQueries = [];
            let albumTracks = [{ Id: 'trk_1' }, { Id: '../bad' }, { Id: 'trk_2' }];
            castCtx.fetchUserItems = (uid, qs) => { userItemQueries.push({ uid, qs }); return Promise.resolve({ Items: albumTracks }); };
            castCtx.setRemoteCastTarget(sortedSessions[0], { silent: true });
            const albumRes = await castCtx.sendRemoteCastPlay('sess-mpv-9', { Id: 'album_1', Type: 'MusicAlbum', Name: 'LP' }, null, null, 0, 'HTPC', 'PlayNow');
            assert.equal(albumRes, true);
            assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Playing?PlayCommand=PlayNow&ItemIds=trk_1,trk_2&StartPositionTicks=0');
            assert.equal(userItemQueries[0].uid, 'u1');
            assert.match(userItemQueries[0].qs, /^ParentId=album_1&Recursive=true&IncludeItemTypes=Audio&SortBy=ParentIndexNumber,IndexNumber,SortName&SortOrder=Ascending&Limit=80$/);
            albumTracks = [];
            const fetchCountBeforeEmpty = fetchLog.length;
            assert.equal(await castCtx.sendRemoteCastPlay('sess-mpv-9', { Id: 'album_2', Type: 'MusicAlbum', Name: 'Empty' }, null, null, 0, 'HTPC', 'PlayNow'), false);
            assert.equal(fetchLog.length, fetchCountBeforeEmpty, 'Empty album must not POST a container id');
            assert.match(toasts[toasts.length - 1].msg, /No playable tracks/);

            // Catalog audio cards route through playItemImmediately while casting; albums skip video child resolution
            const catalogJs = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            assert.match(catalogJs, /rc && rc\.connected && typeof playItemImmediately === 'function'\) \{\s*playItemImmediately\(item\);/);
            assert.doesNotMatch(catalogJs, /isAudioMiniPlayerItem && item\.Id && typeof playStreamFlixAudioItem/);
            assert.match(hubJs, /item\.IsFolder\) && t !== 'musicalbum' && uid\)/);

            // Remote cast bar: structural rebuilds only, live values patched in place, optimistic controls, drag unlock
            const barSlice = headerJs.slice(
                headerJs.indexOf('    function getRemoteCastLiveTimeline('),
                headerJs.indexOf("    document.addEventListener('visibilitychange'")
            );
            const winListeners = {};
            castCtx.window.addEventListener = (type, fn) => { (winListeners[type] = winListeners[type] || new Set()).add(fn); };
            castCtx.window.removeEventListener = (type, fn) => { if (winListeners[type]) { winListeners[type].delete(fn); } };
            const fireWindow = (type) => Array.from(winListeners[type] || []).forEach((fn) => fn());
            const makeFakeEl = () => {
                const attrs = {};
                const listeners = {};
                let html = '';
                let cache = {};
                const el = {
                    style: {},
                    textContent: '',
                    value: '',
                    innerHTMLWrites: 0,
                    get innerHTML() { return html; },
                    set innerHTML(v) { html = String(v); cache = {}; el.innerHTMLWrites++; },
                    getAttribute: (k) => (k in attrs ? attrs[k] : null),
                    setAttribute: (k, v) => { attrs[k] = String(v); },
                    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
                    fire: (type, ev) => (listeners[type] || []).forEach((fn) => fn(ev || {})),
                    getBoundingClientRect: () => ({ left: 0, width: 200 }),
                    querySelector: (sel) => {
                        if (!(sel in cache)) {
                            const act = /^\[data-rc-act="([^"]+)"\]$/.exec(sel);
                            const cls = /^\.([\w-]+)$/.exec(sel);
                            const present = act
                                ? html.includes('data-rc-act="' + act[1] + '"')
                                : Boolean(cls && new RegExp('class="(?:[^"]*\\s)?' + cls[1] + '(?:\\s[^"]*)?"').test(html));
                            cache[sel] = present ? makeFakeEl() : null;
                        }
                        return cache[sel];
                    },
                };
                return el;
            };
            let mountedBar = null;
            castCtx.document.createElement = () => makeFakeEl();
            castCtx.document.body.appendChild = (el) => { el.parentNode = { removeChild: () => { mountedBar = null; } }; mountedBar = el; };
            castCtx.document.getElementById = (id) => (id === 'streamflix-remote-cast-bar' ? mountedBar : null);
            castCtx.isVideoPlayerActive = () => false;
            castCtx.isGateOpen = () => false;
            castCtx.isAdminConfigRoute = () => false;
            castCtx.icon = (name) => '<svg data-icon="' + name + '"></svg>';
            castCtx.escapeHtml = (s) => String(s);
            castCtx.safeHttpOrRelativeUrl = (u) => u;
            vm.runInContext(barSlice, castCtx);

            castCtx.state.remoteCastState = Object.assign({}, sortedSessions[0], {
                nowPlayingItem: { Id: 'ep_1', Name: 'Pilot', RunTimeTicks: 36000000000 },
                playState: { PositionTicks: 600000000, IsPaused: false, IsMuted: false, VolumeLevel: 40, CanSeek: true },
            });
            castCtx.syncRemoteCastControlBar();
            const rcBar = mountedBar;
            const rcWrites = rcBar.innerHTMLWrites;
            const rcQ = (sel) => rcBar.querySelector(sel);
            assert.ok(bodyClasses.has('bfx-remote-cast-bar-open'));
            assert.equal(rcQ('.bfx-rcast-title').textContent, 'Pilot');
            assert.equal(rcQ('.bfx-rcast-sub').textContent, 'HTPC · 1:00 / 1:00:00');
            assert.equal(rcQ('.bfx-rcast-progress-fill').style.width, '1.67%');
            assert.equal(rcQ('[data-rc-act="playpause"]').getAttribute('aria-label'), 'Pause');
            assert.equal(rcQ('[data-rc-act="volume"]').value, '40');

            // Poll tick: progress, clock and volume update without rebuilding the bar DOM
            castCtx.state.remoteCastState.playState.PositionTicks = 1200000000;
            castCtx.state.remoteCastState.playState.VolumeLevel = 55;
            castCtx.syncRemoteCastControlBar();
            assert.equal(rcBar.innerHTMLWrites, rcWrites, 'Live play state changes must not rebuild bar innerHTML');
            assert.equal(rcQ('.bfx-rcast-progress-fill').style.width, '3.33%');
            assert.equal(rcQ('.bfx-rcast-sub').textContent, 'HTPC · 2:00 / 1:00:00');
            assert.equal(rcQ('[data-rc-act="volume"]').value, '55');

            // Rapid seeks accumulate from live optimistic position
            rcQ('[data-rc-act="seek-fwd"]').fire('click');
            rcQ('[data-rc-act="seek-fwd"]').fire('click');
            rcQ('[data-rc-act="seek-back"]').fire('click');
            assert.deepEqual(fetchLog.slice(-3).map((f) => f.url), [
                '/Sessions/sess-mpv-9/Playing/Seek?SeekPositionTicks=1500000000',
                '/Sessions/sess-mpv-9/Playing/Seek?SeekPositionTicks=1800000000',
                '/Sessions/sess-mpv-9/Playing/Seek?SeekPositionTicks=1700000000',
            ]);
            rcQ('[data-rc-act="seekbar"]').fire('click', { clientX: 100 });
            assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Playing/Seek?SeekPositionTicks=18000000000');

            // Rapid mute and play/pause toggles flip cleanly
            rcQ('[data-rc-act="mute"]').fire('click');
            rcQ('[data-rc-act="mute"]').fire('click');
            assert.deepEqual(fetchLog.slice(-2).map((f) => JSON.parse(f.opts.body).Name), ['Mute', 'Unmute']);
            rcQ('[data-rc-act="playpause"]').fire('click');
            assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Playing/PlayPause');
            assert.equal(rcQ('[data-rc-act="playpause"]').getAttribute('aria-label'), 'Play');
            assert.equal(rcBar.innerHTMLWrites, rcWrites, 'Optimistic control updates must not rebuild bar innerHTML');

            // Volume drag released outside the slider (pointercancel) must unlock live updates
            const rcVol = rcQ('[data-rc-act="volume"]');
            rcVol.fire('pointerdown');
            assert.equal(castCtx.remoteCastVolumeDragging, true);
            castCtx.state.remoteCastState.playState.VolumeLevel = 90;
            castCtx.syncRemoteCastControlBar();
            assert.equal(rcVol.value, '55', 'Volume slider must not jump while dragging');
            fireWindow('pointercancel');
            assert.equal(castCtx.remoteCastVolumeDragging, false);
            assert.equal((winListeners.pointerup || new Set()).size + (winListeners.pointercancel || new Set()).size, 0, 'Drag release listeners must be one-shot');
            castCtx.syncRemoteCastControlBar();
            assert.equal(rcVol.value, '90');

            // Structural change (new item) rebuilds once
            castCtx.state.remoteCastState.nowPlayingItem = { Id: 'ep_2', Name: 'Second', RunTimeTicks: 36000000000 };
            castCtx.syncRemoteCastControlBar();
            assert.equal(rcBar.innerHTMLWrites, rcWrites + 1);
            assert.equal(rcQ('.bfx-rcast-title').textContent, 'Second');

            // Native Chromecast / Play On connection takes over and clears the direct session target and caches
            castCtx.remoteCastItemStreamsCache.ep_2 = [];
            nativeCastState = { connected: true, deviceName: 'Living Room TV' };
            castCtx.pollRemoteCastSessionState();
            assert.equal(castCtx.state.remoteCastTarget, null, 'Native cast connection must clear the direct remote target');
            assert.equal(castCtx.getActiveRemoteCastState().isDirectSession, false);
            assert.equal(Object.keys(castCtx.remoteCastItemStreamsCache).length, 0);
            assert.equal(mountedBar, null);
            assert.equal(bodyClasses.has('bfx-remote-cast-bar-open'), false);
            nativeCastState = { connected: false, deviceName: '' };

            // Phase 1 polish, webOS TV, Desktop/Watch Together, Mobile UI, Error-Code 1:1 & Debloat invariants
            const css04Full = fs.readFileSync(path.join(cssDir, '04-hover-preview-and-player-osd.css'), 'utf8');
            const css05Full = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
            const css06Full = fs.readFileSync(path.join(cssDir, '06-login-top10-and-detail-modal.css'), 'utf8');
            const css09Full = fs.readFileSync(path.join(cssDir, '09-kids-and-watch-together.css'), 'utf8');
            const js01Full = fs.readFileSync(path.join(jsDir, '01-core-state-and-api.js'), 'utf8');
            const js04Full = fs.readFileSync(path.join(jsDir, '04-modals-and-signin-gate.js'), 'utf8');
            const js10Full = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
            const js12Full = fs.readFileSync(path.join(jsDir, '12-guest-passes-seerr-and-devices.js'), 'utf8');
            const js12cFull = fs.readFileSync(path.join(jsDir, '12c-watch-together.js'), 'utf8');
            const wikiErrMd = fs.readFileSync(path.join(rootDir, 'docs', 'wiki', 'Error-Codes.md'), 'utf8');

            // 1. Zero comma-combined :focus-visible rules across all stylesheets (QtWebEngine/webOS safety)
            for (const cf of fs.readdirSync(cssDir).filter((f) => f.endsWith('.css'))) {
                const rawCss = fs.readFileSync(path.join(cssDir, cf), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
                let m;
                const ruleRe = /([^{};@]+)\{/g;
                while ((m = ruleRe.exec(rawCss)) !== null) {
                    const parts = splitTopLevel(m[1]).map((s) => s.trim()).filter(Boolean);
                    if (parts.length < 2) continue;
                    const hasFv = parts.some((p) => p.includes(':focus-visible') && !p.includes(':not(:focus-visible)'));
                    const hasOther = parts.some((p) => !p.includes(':focus-visible'));
                    assert.ok(!(hasFv && hasOther), `${cf}: must not combine :focus-visible with other selectors (${m[1].trim().slice(0, 80)})`);
                }
            }

            // 2. Hybrid/touchscreen laptop hover previews use (any-hover: hover) + touch pointer suppression
            assert.match(js10Full, /\(any-hover:\s*hover\)/, 'Hover previews must use (any-hover: hover) for hybrid laptops');
            assert.doesNotMatch(js10Full, /\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/, 'Hover previews must not block touchscreen laptops with (pointer: fine)');
            assert.match(js10Full, /lastPointerWasTouch/, 'Hover previews must suppress touch taps while allowing mouse/trackpad');

            // 3. Account menu 4-column unclipped profile grid, Watch Together scroll root & copy trim, mobile polish
            assert.match(css03Full, /\.bfx-dd-profiles\s*\{[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);[\s\S]*?overflow:\s*visible;/, 'Account dropdown profiles must use unclipped 4-column grid');
            assert.match(css09Full, /\.bfx-wp-modal\s*\{[^}]*padding:\s*0\s*!important;[^}]*overflow:\s*hidden\s*!important;/, 'Watch Together modal outer shell must clip rounded corners cleanly');
            assert.match(css09Full, /#bfx-wp-modal-root\s*\{[^}]*overflow-y:\s*auto;/, 'Watch Together modal scrolling must live on #bfx-wp-modal-root');
            assert.doesNotMatch(js12cFull, /SYNCED CINEMA/, 'Watch Together idle kicker copy bloat must stay trimmed');
            assert.match(js12cFull, /function getEligibleGuestProfiles\(\)\s*\{[\s\S]{0,300}String\(p\.id\)\s*!==\s*activePid/, 'Guest Party dropdown must exclude active profile');
            assert.match(css06Full, /\.bfx-modal-more-menu\s*\{[\s\S]*?right:\s*0;\s*left:\s*auto;/, 'Detail modal More menu must right-align to avoid right-edge clipping');
            assert.doesNotMatch(css01, /::-webkit-scrollbar-thumb\s*\{[^}]*var\(--streamflix-red\)\s*!important/, 'Global scrollbar thumb must not force bright red !important');
            assert.doesNotMatch(hubJs, /state\.searchRecentTimer\s*=\s*setTimeout/, 'Search input must not auto-save partial mid-typing queries');

            // 4. TV Sign-In Gate (Quick Connect + Scan with Phone + conditional Password) & TV Cinema Hub / OSD polish
            assert.match(js04Full, /isTvGate\s*&&\s*!state\.guestPassExpanded\s*&&\s*!state\.adminLoginExpanded/, 'TV Sign-In Gate must render dedicated TV-only layout');
            assert.match(js04Full, /streamflix-tv-qc-code/, 'TV Sign-In Gate must render Quick Connect card');
            assert.match(css05Full, /body\.bfx-tv-mode \.skinHeader:not\(\.osdHeader\) \.headerClock/, 'TV header must space .headerClock clear of profile pill');
            assert.match(css05Full, /body\.bfx-tv-mode\.streamflix-nf-player \.videoOsdBottom[\s\S]*?padding-bottom:\s*44px\s*!important;/, 'TV video OSD must apply overscan bottom padding');
            assert.match(css04Full, /padding-bottom:\s*20px\s*!important;/, 'Video OSD must include non-clamp() fallback padding for legacy engines');

            // 5. Error-Code 1:1 parity: SF-HC-01..11 documented, non-Seerr rate_limited -> SF-REQ-749, no dead #sf-diag-info anchor
            for (let n = 1; n <= 11; n++) {
                const hcId = `SF-HC-${String(n).padStart(2, '0')}`;
                assert.ok(wikiErrMd.includes(`## ${hcId}`), `docs/wiki/Error-Codes.md must document ${hcId}`);
            }
            assert.match(js01Full, /rate_limited:\s*'SF-REQ-749'/, 'Client error map must map generic rate_limited to SF-REQ-749');
            assert.match(js01Full, /seerr_rate_limited:\s*'SF-SEERR-406'/, 'Client error map must map seerr_rate_limited to SF-SEERR-406');
            assert.doesNotMatch(js01Full, /SF-DIAG-INFO/, 'Diagnostic markdown must not emit dead #sf-diag-info Wiki anchor');
            assert.doesNotMatch(js12Full, /function openActiveDevicesModal\s*\(/, 'Dead openActiveDevicesModal must stay removed');
        }
        console.log('[PASS] 1.0 hardening audit (palette, Kids caches, #46 hover order, Admin portals, Error-Codes 1:1, wiki drift, security headers, icons, Seerr cards, co-watching, empty-password remediation, video transparency, #53 avatar & detail card fixes, Add to Collection, Watch Party QR, #54 profile switcher library scoping, remote cast, webOS TV, desktop/mobile UI & debloat) verified');
    }
}

console.log('ALL STREAMFLIX SMOKE CHECKS PASSED!');
