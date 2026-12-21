import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
    combinedJs,
    configHtml,
    makeStorage,
    MockBroadcastChannel,
    readCssPrefix,
} from './context.mjs';

export async function runSessionAndGateChecks() {
    const sharedLocalStorage = makeStorage();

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
    const css03 = readCssPrefix('03');
    const css05 = readCssPrefix('05');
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
    const css01 = readCssPrefix('01');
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
    const css02 = readCssPrefix('02');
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
    const css09 = readCssPrefix('09');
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
        assert.match(css01, /body\.bfx-active:not\(\.bfx-livetv-route\):not\(\.bfx-admin-route\)\s+\.skinHeader\s+\.headerTabs/, 'Native Jellyfin EPG and Admin Dashboard headerTabs must remain visible');
        console.log('[PASS] Opt-In Live TV compatibility (#19) defaults & UI/EPG hooks verified');
    }

    // Verify Mobile App Search Page bar & filter pills are never hidden by phone subnav declutter CSS, and mobile Recommended Search rows open the Detail Modal cleanly
    {
        const css08 = readCssPrefix('08');
        assert.match(css08, /\.streamflix-subnav:not\(\.bfx-sp-subnav\):not\(\.is-search-open\)\s+\.streamflix-search-box:not\(:focus-within\):not\(\.has-value\)/, 'Mobile dock subnav search hiding MUST exclude .bfx-sp-subnav');
        assert.match(css08, /\.bfx-search-page\s+\.bfx-sp-bar\s*\{[\s\S]*?display:\s*flex\s*!important;/, 'Mobile Search Page .bfx-sp-bar must enforce display: flex !important');
        assert.match(css05, /\.streamflix-subnav:not\(\.bfx-sp-subnav\):not\(\.is-search-open\)\s+\.streamflix-search-box/, '720px collapsed circle rule MUST exclude .bfx-sp-subnav');
        assert.match(combinedJs, /var\s+openMediaDetailModal\s*=\s*openHeroDetailModal\s*;/, 'openMediaDetailModal alias must be defined for mobile detail callers');
        assert.match(combinedJs, /var\s+openRecommendedDetail\s*=\s*function\s*\(\)\s*\{[\s\S]*?openHeroDetailModal\(itemObj\)[\s\S]*?openHeroDetailModalById\(rid\)/, 'Mobile Recommended Search rows ([data-sp-rec-id]) must route to openHeroDetailModal / openHeroDetailModalById');
        console.log('[PASS] Mobile App Search Page input bar, filter pills & Recommended Search detail modal wiring verified');
    }
}
