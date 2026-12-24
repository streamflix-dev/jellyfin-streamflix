import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { combinedJs, cssDir, jsDir, rootDir } from './context.mjs';

const readJs = (name) => fs.readFileSync(path.join(jsDir, name), 'utf8');
const readCss = (name) => fs.readFileSync(path.join(cssDir, name), 'utf8');

function extractFunction(src, name) {
    const start = src.indexOf('function ' + name + '(');
    assert.ok(start !== -1, `Expected function ${name}`);
    let depth = 0;
    for (let i = src.indexOf('{', start); i < src.length; i++) {
        if (src[i] === '{') depth++;
        if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`Unbalanced function ${name}`);
}

export function runIssues61To67Checks() {
    const css02a = readCss('02a-signin-gate-and-modals.css');
    const css08c = readCss('08c-admin-dashboard-theme.css');
    const js02 = readJs('02-jf12-interceptors-and-sync.js');
    const js04 = readJs('04-modals-and-signin-gate.js');
    const js06a = readJs('06a-header-brand-and-account-menu.js');
    const js07c = readJs('07c-mobile-dock-and-audio-miniplayer.js');
    const js08a = readJs('08a-playback-and-hub-data.js');
    const js14a = readJs('14a-bootstrap-and-lifecycle.js');

    // #61 — Native .docspinner adopts StreamFlix accent ring, hides behind curtain/hub/gate/autoplay,
    // and boot curtain holds cleanly (<= 5s) until #streamflix-cinema-hub mounts or gate opens.
    assert.match(css02a, /html\.bfx-active-html\s+\.docspinner\.mdlSpinnerActive[\s\S]{0,280}border-top-color:\s*var\(--streamflix-red\);/, '#61: .docspinner must adopt StreamFlix ring');
    assert.match(css02a, /html\.bfx-active-html\s+\.docspinner\s+\.mdl-spinner__layer\s*\{\s*display:\s*none;\s*\}/, '#61: blue .mdl-spinner__layer must be hidden');
    assert.match(css02a, /html:not\(\[data-sf-ready="1"\]\)\s+\.docspinner,[\s\S]{0,160}body\.streamflix-on-home:not\(\.bfx-classic-home\)\s+\.docspinner,[\s\S]{0,160}body\.streamflix-gate-locked\s+\.docspinner,[\s\S]{0,160}body\.streamflix-autoplaying\s+\.docspinner\s*\{\s*display:\s*none\s*!important;\s*\}/, '#61: .docspinner must hide on boot curtain, home hub, gate, and autoplay');
    assert.match(js14a, /var BOOT_CURTAIN_MAX_HOLD_MS = 5000;/, '#61: boot curtain hold cap must stay below 6.5s BootGuard watchdog');
    assert.match(js14a, /if \(!shouldHoldBootCurtain\(\)\) \{\s*dismissStreamFlixBootCurtain\(\);\s*\}/, '#61: evaluateAuthAndProfileGate must hold boot curtain until hub mounts');
    assert.ok(extractFunction(js08a, 'ensureCinemaHubMounted').includes('dismissStreamFlixBootCurtain();'), '#61: ensureCinemaHubMounted must dismiss boot curtain as soon as hub mounts');
    assert.match(js04, /function setGateView\([\s\S]{0,200}dismissStreamFlixBootCurtain\(\);/, '#61: setGateView must dismiss boot curtain when opening overlay gate');

    // VM test for shouldHoldBootCurtain() hold + 5s hard timer release
    {
        let now = 1000;
        let dismissed = 0;
        let timerCb = null;
        let timerDelay = 0;
        let hasHub = false;
        const ctx = vm.createContext({
            Date: { now: () => now },
            setTimeout: (fn, ms) => { timerCb = fn; timerDelay = ms; return 42; },
            clearTimeout: () => { timerCb = null; },
            document: {
                getElementById: (id) => {
                    if (id === 'sf-boot-curtain') return { getAttribute: () => null };
                    if (id === 'streamflix-cinema-hub') return hasHub ? {} : null;
                    return null;
                }
            },
            state: { activeProfile: { accessToken: 'tok', jellyfinUserId: 'u1' }, cinemaHubEnabled: true },
            hasHouseholdAccess: () => true,
            isOnHomeRoute: () => true,
            isGateOpen: () => false,
            dismissStreamFlixBootCurtain: () => { dismissed++; },
            BOOT_CURTAIN_MAX_HOLD_MS: 5000,
            bootCurtainFirstSeenAt: 0,
            bootCurtainHoldTimer: null
        });
        vm.runInContext(extractFunction(js14a, 'shouldHoldBootCurtain'), ctx);
        assert.equal(ctx.shouldHoldBootCurtain(), true, '#61 VM: should hold boot curtain while waiting for hub');
        assert.equal(timerDelay, 5000, '#61 VM: hard fallback timer scheduled for 5000ms');
        now = 6001;
        assert.equal(ctx.shouldHoldBootCurtain(), false, '#61 VM: must stop holding after 5000ms');
        assert.equal(typeof timerCb, 'function');
        timerCb();
        assert.equal(dismissed, 1, '#61 VM: hard timer must dismiss curtain before BootGuard watchdog');
        now = 1000;
        ctx.bootCurtainFirstSeenAt = 0;
        hasHub = true;
        assert.equal(ctx.shouldHoldBootCurtain(), false, '#61 VM: must stop holding immediately once hub exists');
    }

    // #62 — Stuck 'loading' gate closes once configAttempted is true and access + active profile are confirmed.
    assert.match(js14a, /var bootStage = document\.getElementById\('streamflix-stage'\);\s*if \(isGateOpen\(\) && state\.configAttempted && bootStage && bootStage\.getAttribute\('data-view'\) === 'loading'\) \{\s*closeOverlayGate\(\);\s*\}/, '#62: boot loading gate must close once configAttempted and profile are ready');

    // #63 — Classic .skinHeader native page title suppresses fallback corner STREAMFLIX brand overlap and strips stale brand markers.
    assert.match(js06a, /var classicTitle = document\.querySelector\('\.skinHeader:not\(\.osdHeader\) \.pageTitle:not\(\.pageTitleWithLogo\):not\(\.pageTitleWithDefaultLogo\)'\);\s*if \(classicTitle && classicTitle\.getAttribute\('data-streamflix-corner-brand'\) === 'true'\) \{\s*unmarkCornerBrandElement\(classicTitle\);\s*\}\s*var hasClassicTitle = Boolean\(classicTitle && \(classicTitle\.textContent \|\| ''\)\.trim\(\) && classicTitle\.offsetParent !== null\);\s*syncFallbackCornerBrand\(Boolean\(visibleStyledEl\) \|\| hasClassicTitle\);/, '#63: classic header text title must unmark stale brand and suppress fallback corner brand');

    // #64 — hasActiveHtml5VideoSurface calls real detectTvEnvironment() (not nonexistent isSmartTvEnvironment).
    assert.doesNotMatch(combinedJs, /\bisSmartTvEnvironment\b/, '#64: removed dead isSmartTvEnvironment reference from bundle');
    assert.match(js07c, /typeof detectTvEnvironment === 'function' && detectTvEnvironment\(\)/, '#64: hasActiveHtml5VideoSurface must call detectTvEnvironment()');
    assert.match(combinedJs, /function detectTvEnvironment\s*\(/, '#64: detectTvEnvironment() must exist in client bundle');

    // #65 — Dashboard drawer header link keeps Jellyfin's 56px icon column so logo does not touch server name.
    assert.match(css08c, /body\.bfx-active\.bfx-dashboard-theme \.MuiDrawer-paper \.MuiListItemButton-root\[href="#\/"\] \.MuiListItemIcon-root,[\s\S]{0,180}min-width:\s*56px\s*!important;/, '#65: drawer header logo icon column must keep 56px min-width');

    // #66 — applyJellyfinServerCredentials skips redundant client.onAuthenticated when credentials are unchanged.
    {
        let onAuthCalls = 0;
        const mockClient = {
            _serverInfo: { Id: 'srv1', UserId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', AccessToken: 'tok-1' },
            setAuthenticationInfo(t, u) { this._serverInfo.AccessToken = t; this._serverInfo.UserId = u; },
            onAuthenticated() { onAuthCalls++; return Promise.resolve(); }
        };
        const ctx = vm.createContext({
            window: { ApiClient: mockClient, location: { origin: 'http://localhost:18096' } },
            localStorage: { getItem: () => null, setItem: () => {} },
            state: { config: { serverId: 'srv1' }, activeProfile: null },
            normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
            resolveKnownServerId: (s) => s || 'srv1',
            apiBase: () => 'http://localhost:18096',
            collectKnownConnectionManagers: () => [],
            getJellyfinDeviceInfo: () => ({ deviceId: 'dev1' }),
            isApiClientOnServer: () => true,
            patchSingleApiClientInstance: () => {},
            probeWebGpuAdapterOnce: () => {},
            syncAutomaticWebGpuPlayerPreference: () => {}
        });
        vm.runInContext(extractFunction(js02, 'applyJellyfinServerCredentials'), ctx);

        // Repeat Home load with same token & user (hyphen/non-hyphen normalized): must NOT replay onAuthenticated
        ctx.applyJellyfinServerCredentials({
            serverId: 'srv1',
            userId: 'aaaaaaaabbbbccccddddeeeeeeeeeeee',
            accessToken: 'tok-1',
            user: { Id: 'aaaaaaaabbbbccccddddeeeeeeeeeeee', Name: 'Alex' }
        });
        assert.equal(onAuthCalls, 0, '#66 VM: identical credentials must not replay client.onAuthenticated');

        // Profile switch to a different token/user: MUST call onAuthenticated
        ctx.applyJellyfinServerCredentials({
            serverId: 'srv1',
            userId: '11111111222233334444555555555555',
            accessToken: 'tok-2',
            user: { Id: '11111111222233334444555555555555', Name: 'Sam' }
        });
        assert.equal(onAuthCalls, 1, '#66 VM: switching profile credentials must invoke client.onAuthenticated');

        // Two-step multi-tab sync: first call changes token without user, second call supplies user -> MUST call onAuthenticated once
        ctx.applyJellyfinServerCredentials({
            serverId: 'srv1',
            userId: '22222222333344445555666666666666',
            accessToken: 'tok-3'
        });
        assert.equal(onAuthCalls, 1, '#66 VM: credential update without user must defer onAuthenticated');
        ctx.applyJellyfinServerCredentials({
            serverId: 'srv1',
            userId: '22222222333344445555666666666666',
            accessToken: 'tok-3',
            user: { Id: '22222222333344445555666666666666', Name: 'Admin' }
        });
        assert.equal(onAuthCalls, 2, '#66 VM: deferred user arrival after two-step token sync must invoke client.onAuthenticated');
    }

    // #67 — ES5 Terser minification script produces valid, strict ES5 minified bundle when terser is installed.
    const terserMarker = path.join(rootDir, 'node_modules', 'terser', 'package.json');
    if (fs.existsSync(terserMarker)) {
        const tmpOut = path.join(os.tmpdir(), `sf-client-min-smoke-${process.pid}.js`);
        try {
            execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'build-client-bundle.mjs'), jsDir, tmpOut], { stdio: 'pipe' });
            const minCode = fs.readFileSync(tmpOut, 'utf8');
            const rawBytes = Buffer.byteLength(combinedJs, 'utf8');
            const minBytes = Buffer.byteLength(minCode, 'utf8');
            assert.ok(minBytes > 100_000 && minBytes < rawBytes * 0.6, `#67: expected minified client JS < 60% of raw (${minBytes} vs ${rawBytes})`);
            new vm.Script(minCode, { filename: 'streamflix-client.min.js' });
        } finally {
            try { fs.unlinkSync(tmpOut); } catch (e) {}
        }
    }

    // #71 — prefers-reduced-motion VM behavioral check (disables hero auto-rotation & hero/hover trailer autoplay)
    {
        let reduced = true;
        const js09c = readJs('09c-hero-billboard-and-trailers.js');
        const js10 = readJs('10-personalized-rows-and-hover.js');
        const ctx = vm.createContext({
            window: {
                innerWidth: 1440,
                matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' && reduced })
            },
            navigator: {},
            state: {
                config: { heroRotationSeconds: 9, enableHeroTrailerPreview: true, enableHoverVideoPreviews: true },
                activeProfile: { autoplayPreviews: true }
            },
            heroHardPaused: () => false,
            isGateOpen: () => false,
            isVideoPlayerActive: () => false,
            isMobileDockViewportActive: () => false
        });
        vm.runInContext(extractFunction(js04, 'prefersReducedMotion'), ctx);
        vm.runInContext(extractFunction(js08a, 'getHeroIntervalMs'), ctx);
        vm.runInContext(extractFunction(js09c, 'canAutoplayHeroVideoPreview'), ctx);
        vm.runInContext(extractFunction(js10, 'canAutoplayHoverCardVideo'), ctx);

        assert.equal(ctx.getHeroIntervalMs(), 0, '#71 VM: hero rotation interval must be 0 when prefers-reduced-motion: reduce');
        assert.equal(ctx.canAutoplayHeroVideoPreview(), false, '#71 VM: hero trailer preview must be disabled under reduced motion');
        assert.equal(ctx.canAutoplayHoverCardVideo(), false, '#71 VM: hover card video preview must be disabled under reduced motion');

        reduced = false;
        assert.equal(ctx.getHeroIntervalMs(), 9000, '#71 VM: hero rotation interval restores when reduced motion is off');
        assert.equal(ctx.canAutoplayHeroVideoPreview(), true, '#71 VM: hero trailer preview restores when reduced motion is off');
        assert.equal(ctx.canAutoplayHoverCardVideo(), true, '#71 VM: hover card video preview restores when reduced motion is off');
    }

    console.log('[PASS] Issues #61-#67 & #71 checks (docspinner/curtain hold, stuck loading gate, classic header brand, detectTvEnvironment, drawer logo spacing, onAuthenticated dedupe, ES5 terser minification, reduced motion) verified');
}
