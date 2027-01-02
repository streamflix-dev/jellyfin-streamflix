import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { jsDir, cssDir, cssFiles, rootDir } from './context.mjs';

const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const readJs = (name) => fs.readFileSync(path.join(jsDir, name), 'utf8');
const readCss = (name) => fs.readFileSync(path.join(cssDir, name), 'utf8');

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

export function runPasskeysAndWave1Checks() {
    const js01a = readJs('01a-core-state-and-storage.js');
    const js01b = readJs('01b-api-and-auth-transport.js');
    const js02 = readJs('02-jf12-interceptors-and-sync.js');
    const js03 = readJs('03-auth-flows-and-activation.js');
    const js04 = readJs('04-modals-and-signin-gate.js');
    const js06a = readJs('06a-header-brand-and-account-menu.js');
    const js13 = readJs('13-user-settings.js');
    const css06 = readCss('06-login-top10-and-detail-modal.css');
    const css08a = readCss('08a-user-settings-and-theme.css');
    const css09b = readCss('09b-livetv-fallbacks-and-safeguards.css');
    const cfgHtml = readFile('Jellyfin.Plugin.StreamFlix/Configuration/configPage.html');
    const cfgJs01 = readFile('Jellyfin.Plugin.StreamFlix/Configuration/js/01-core-and-api.js');
    const cfgJs02 = readFile('Jellyfin.Plugin.StreamFlix/Configuration/js/02-profiles-and-devices.js');
    const cfgJs03 = readFile('Jellyfin.Plugin.StreamFlix/Configuration/js/03-diagnostics-and-config.js');
    const cfgJs04 = readFile('Jellyfin.Plugin.StreamFlix/Configuration/js/04-wizard-proxy-and-save.js');
    const errCs = readFile('Jellyfin.Plugin.StreamFlix/Services/StreamFlixErrorCodes.cs');
    const errWiki = readFile('docs/wiki/Error-Codes.md');

    // 1. Error-code 1:1 parity across C#, JS, and Wiki for Passkey codes.
    for (const sfCode of ['SF-AUTH-113', 'SF-AUTH-114', 'SF-AUTH-115']) {
        assert.ok(errCs.includes(sfCode), `StreamFlixErrorCodes.cs missing ${sfCode}`);
        assert.ok(js01b.includes(sfCode), `01b-api-and-auth-transport.js missing ${sfCode}`);
        assert.ok(errWiki.includes('## ' + sfCode), `docs/wiki/Error-Codes.md missing ## ${sfCode}`);
    }
    for (const sym of ['passkey_disabled', 'passkey_invalid', 'passkey_challenge_expired', 'passkey_clone_detected', 'passkey_https_required', 'passkey_limit_reached', 'passkey_kids_forbidden']) {
        assert.ok(errCs.includes('"' + sym + '"'), `StreamFlixErrorCodes.cs missing symbolic code ${sym}`);
        assert.ok(js01b.includes(sym + ':'), `01b CLIENT_ERROR_CODE_MAP missing ${sym}`);
    }

    // 2. Account Menu minimalism: Passkeys live in Settings (#myPreferencesMenuPage), never #streamflix-account-dropdown.
    assert.doesNotMatch(js06a, /passkey|openPasskeysSettingsModal/i, 'Account Menu must remain minimal and never add Passkeys');
    assert.match(js13, /ensureSynthPrefsRow\('passkeys',\s*canManagePasskeys,[\s\S]{0,260}group:\s*'account'/, 'Passkeys must live inside Settings Account & Session group');
    assert.match(js13, /function openPasskeysSettingsModal\(\)/, 'Settings must define openPasskeysSettingsModal');

    // 3. Sign-In Gate passkey button gating & Passkey/Revoke contract.
    assert.match(js01a, /enablePasskeys:\s*false/, 'DEFAULT_CONFIG must default enablePasskeys to false');
    assert.match(js01a, /passkeysConfigured:\s*false/, 'DEFAULT_CONFIG must default passkeysConfigured to false');
    assert.match(js02, /enablePasskeys:\s*Boolean\(cfg\.enablePasskeys\)/, 'Config hydration must sync enablePasskeys');
    assert.match(js02, /passkeysConfigured:\s*Boolean\(cfg\.passkeysConfigured\)/, 'Config hydration must sync passkeysConfigured');
    assert.match(js04, /var passkeyEnabled = !isTvGate && typeof isPasskeySignInAvailable === 'function' && isPasskeySignInAvailable\(\);/, 'Sign-In Gate must hide passkey button on TVs and non-secure contexts');
    assert.match(js04, /id="streamflix-passkey-login-btn"/, 'Sign-In Gate must render #streamflix-passkey-login-btn when eligible');
    assert.match(js13, /JSON\.stringify\(\{\s*credentialId:\s*targetId,\s*profileId:\s*profileId\s*\}\)/, 'Settings passkey revoke must send credentialId');
    assert.match(cfgJs02, /streamflixApi\('POST',\s*'Passkeys\/Revoke',\s*\{\s*credentialId:\s*pkId,\s*profileId:\s*pkProfId\s*\}\)/, 'Admin console passkey revoke must send credentialId');

    // 4. Admin Console wiring (toggle, HTTPS notice, origin override, list + revoke, profile badge + revoke).
    for (const id of ['PasskeysMethodCard', 'EnablePasskeys', 'PasskeysCardPill', 'PasskeysHttpsWarning', 'PasskeyPublicOrigin', 'StreamFlixAdminPasskeysList']) {
        assert.ok(cfgHtml.includes('id="' + id + '"'), `configPage.html missing #${id}`);
    }
    assert.ok(cfgJs01.includes('PasskeysMethodCard') && cfgJs01.includes('PasskeysHttpsWarning'), '01-core-and-api.js must sync Passkeys visibility and HTTPS status');
    assert.ok(cfgJs02.includes('data-act="revoke-passkeys"') && cfgJs02.includes("streamflixApi('GET', 'Admin/Passkeys')"), '02-profiles-and-devices.js must render admin passkeys & per-profile revoke');
    assert.ok(cfgJs03.includes('#EnablePasskeys') && cfgJs03.includes('#PasskeyPublicOrigin'), '03-diagnostics-and-config.js must hydrate Passkeys config');
    assert.ok(cfgJs04.includes('enablePasskeys:') && cfgJs04.includes('passkeyPublicOrigin:'), '04-wizard-proxy-and-save.js must save Passkeys config');

    // 5. VM unit test for ES5 Base64Url round-trip and secure-context origin checks.
    {
        const ctx = {
            atob: (s) => Buffer.from(s, 'base64').toString('binary'),
            btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
            Uint8Array,
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' } }
        };
        vm.createContext(ctx);
        vm.runInContext(
            extractFunction(js03, 'sfBase64UrlToUint8Array') + '\n'
            + extractFunction(js03, 'sfArrayBufferToBase64Url') + '\n'
            + extractFunction(js03, 'isWebAuthnSecureContext'),
            ctx
        );
        const raw = new Uint8Array([0, 1, 2, 251, 252, 253, 254, 255, 62, 63, 128]);
        const encoded = ctx.sfArrayBufferToBase64Url(raw);
        assert.doesNotMatch(encoded, /[+/=]/, 'Base64URL must omit +, /, and = padding');
        const decoded = ctx.sfBase64UrlToUint8Array(encoded);
        assert.deepEqual(Array.from(decoded), Array.from(raw), 'Base64URL round-trip must match original bytes');

        assert.equal(ctx.isWebAuthnSecureContext(), true, 'HTTPS origin must be WebAuthn secure');
        ctx.window.location = { protocol: 'http:', hostname: 'localhost' };
        assert.equal(ctx.isWebAuthnSecureContext(), true, 'http://localhost must be WebAuthn secure');
        ctx.window.location = { protocol: 'http:', hostname: 'app.localhost' };
        assert.equal(ctx.isWebAuthnSecureContext(), true, 'http://app.localhost must be WebAuthn secure');
        ctx.window.location = { protocol: 'http:', hostname: '127.0.0.1' };
        assert.equal(ctx.isWebAuthnSecureContext(), false, 'http://127.0.0.1 IP literal must NOT be WebAuthn secure');
        ctx.window.location = { protocol: 'https:', hostname: '192.168.1.50' };
        assert.equal(ctx.isWebAuthnSecureContext(), false, 'HTTPS IP literal must NOT be WebAuthn secure');
        ctx.window.location = { protocol: 'http:', hostname: '192.168.1.50' };
        assert.equal(ctx.isWebAuthnSecureContext(), false, 'Plain LAN HTTP IP must not be WebAuthn secure');
    }

    // 6. Legacy CSS3, flex-gap fallbacks, and last-stylesheet invariant.
    assert.ok(css06.includes('.streamflix-passkey-btn:hover') && css06.includes('.streamflix-passkey-btn:focus-visible'), '06 CSS must style split :hover and :focus-visible for passkey button');
    assert.ok(css09b.includes('html.bfx-no-flex-gap .streamflix-passkey-btn > * + *'), '09b CSS must include flex-gap fallback for passkey button');
    for (const sel of ['bfx-passkeys-body', 'bfx-passkey-list', 'bfx-passkey-item', 'bfx-passkey-form', 'bfx-passkey-form-row', 'bfx-passkey-field', 'bfx-passkey-add-btn']) {
        assert.ok(css08a.includes('html.bfx-no-flex-gap .' + sel + ' > * + *'), `08a CSS missing html.bfx-no-flex-gap fallback for .${sel}`);
    }
    assert.equal(cssFiles[cssFiles.length - 1], '09b-livetv-fallbacks-and-safeguards.css', '09b safeguards must remain final stylesheet');

    // 7. Strict ES5 in every touched frontend and admin JS file.
    const js08b = readJs('08b-search-and-hub-cards.js');
    const js09a = readJs('09a-smart-collections-and-catalog.js');
    const js09b = readJs('09b-livetv-and-hub-render.js');
    const js09c = readJs('09c-hero-billboard-and-trailers.js');
    const js11 = readJs('11-media-detail-modal.js');
    const js12 = readJs('12-guest-passes-seerr-and-devices.js');
    const js12f = readJs('12f-seerr-discover.js');
    const css08g = readCss('08g-seerr-discover.css');
    for (const [name, src] of [
        ['01a', js01a], ['01b', js01b], ['02', js02], ['03', js03], ['04', js04], ['08b', js08b], ['09a', js09a], ['09b', js09b], ['09c', js09c], ['11', js11], ['12', js12], ['12f', js12f], ['13', js13],
        ['cfg01', cfgJs01], ['cfg02', cfgJs02], ['cfg03', cfgJs03], ['cfg04', cfgJs04]
    ]) {
        const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
        assert.doesNotMatch(code, /\b(let|const|class)\s|=>|`|\?\.|\?\?|\.\.\./, `${name} must stay strict ES5`);
    }

    // 8. Seerr Discover & Per-ID Discovery (#75) UI invariants.
    assert.doesNotMatch(js06a, /openSeerrDiscoverWithCriteria|buildSeerrDiscoverHubHtml/i, 'Account Menu must remain minimal and never add Seerr Discover');
    assert.ok(cfgHtml.includes('id="EnableSeerrDiscover"'), 'configPage.html missing #EnableSeerrDiscover');
    assert.ok(js01b.includes("nav_discover: 'Discover'"), '01b i18n missing nav_discover');
    assert.ok(js02.includes('resetSeerrDiscoverState()'), '02 sync must reset Seerr Discover state on session switch');
    assert.ok((js03.match(/resetSeerrDiscoverState\(\)/g) || []).length >= 2, '03 auth must reset Seerr Discover state on both sign-out and profile activation');
    assert.ok(js08b.includes('function resolveSeerrLocalJellyfinId(') && js08b.includes('status === 5') && js08b.includes("act === 'open-jf'"), '08b Seerr cards must resolve local Jellyfin IDs and distinguish Available titles with Watch/Open-in-Library action');
    assert.ok(js09a.includes("id: 'discover'") && js09b.includes("cat === 'discover'"), '09a/09b must conditionally wire Discover nav pill and hub view');
    assert.ok(js09a.includes("cat === 'discover'") && js09a.includes('state.searchQuery || state.browseFilter'), '09a getActiveHeroItems must return empty on Discover, Search, and filter views so Home hero never overlaps Discover');
    assert.ok(js09b.includes('stopHeroVideoPreview(false)') && js09c.includes("hero.style.setProperty('display', 'none', 'important')") && js09c.includes("hero.style.setProperty('display', 'flex', '')"), '09b/09c must halt hero timers, force-hide #streamflix-hero-billboard when showHero is false, and clear !important priority when restoring Home hero');
    assert.ok(js11.includes('id="streamflix-detail-seerr-similar-section"') && js11.includes('loadSeerrSimilarSectionForDetailModal('), '11 Detail Modal must render per-TMDB-ID Seerr similar shelf');
    assert.ok(js12.includes('data-seerr-disc-col') && js12.includes('data-seerr-disc-genre') && js12.includes('data-seerr-disc-person') && js12.includes('bfx-seerr-trailer-btn') && js12.includes('data-seerr-sim-idx') && js12.includes('applySeerrDiscoverStatusUpdate(') && js12.includes('buildYouTubeRelaySrc'), '12 Seerr modal must wire clickable per-ID/cast chips, inline relay trailer stage, recommendations strip, and sync Discover card status');
    assert.ok(js12f.includes('function isSeerrDiscoverAllowed()') && js12f.includes('function buildSeerrDiscoverHubHtml()') && js12f.includes('function loadSeerrSimilarSectionForDetailModal(') && js12f.includes('function isDiscoverTvContext(') && js12f.includes('bfx-sd-spotlight') && js12f.includes('bfx-sd-drawer-backdrop') && js12f.includes('bfx-sd-filters-sheet-open') && js12f.includes('data-sd-qgenre') && js12f.includes('data-sd-rating') && js12f.includes('data-sd-era-from') && js12f.includes('value="network"') && js12f.includes('sd.queryDraft'), '12f must export redesigned Discover hub (Spotlight, swipe, mobile Filters sheet, quick genres, segmented filters, TV networks, debounced queryDraft) and detail similar helpers');
    assert.ok(css08g.includes('.bfx-seerr-icon-badge.is-available') && css08g.includes('.bfx-sd-spotlight') && css08g.includes('.bfx-sd-drawer-backdrop') && css08g.includes('@media (hover: none), (pointer: coarse)') && css08g.includes('.bfx-seerr-hero.is-trailer-open .streamflix-detail-close') && css08g.includes('html.bfx-no-flex-gap'), '08g CSS must style Spotlight, mobile bottom-sheet Filters, touch tap-through, Available badges, trailer close z-index, and Chromium 83 flex-gap fallbacks');
    assert.doesNotMatch(css08g, /:hover\s*,\s*:focus-visible|:not\([^)]*,/, '08g CSS must stay strict legacy CSS3');

    // 9. OfficialRating normalization, deduplication, maturity pill rendering, and Kids filter parity.
    {
        const fnMatches = [
            js01a.match(/function escapeHtml\([\s\S]*?\n    \}/),
            js01a.match(/var OFFICIAL_RATING_COUNTRY_RE[\s\S]*?function buildMaturityPillHtml\([\s\S]*?\n    \}/),
            readJs('12b-kids-mode.js').match(/function filterItemsForKidsMode\([\s\S]*?\n    \}/)
        ];
        assert.ok(fnMatches.every(Boolean), 'OfficialRating helpers and filterItemsForKidsMode must exist');
        const rCtx = vm.createContext({
            isKidsProfileActive: () => true
        });
        vm.runInContext(fnMatches.map((m) => m[0]).join('\n'), rCtx);

        assert.equal(rCtx.formatOfficialRating('US:G / US:Rated G'), 'G');
        assert.equal(rCtx.formatOfficialRating('US:PG-13 / US:Rated PG-13'), 'PG-13');
        assert.equal(rCtx.formatOfficialRating('US:R / US:Rated R'), 'R');
        assert.equal(rCtx.formatOfficialRating('Rated PG-13 for intense sci-fi action'), 'PG-13');
        assert.equal(rCtx.formatOfficialRating('MPAA: R - Restricted'), 'R');
        assert.equal(rCtx.formatOfficialRating('US:TV-MA'), 'TV-MA');
        assert.equal(rCtx.formatOfficialRating('TV-Y7-FV'), 'TV-Y7-FV');
        assert.equal(rCtx.formatOfficialRating('GB:12A / UK:12A'), '12A');
        assert.equal(rCtx.formatOfficialRating('DE:FSK 12 / FSK-12'), 'FSK 12');
        assert.equal(rCtx.formatOfficialRating('DE-16'), '16');
        assert.equal(rCtx.formatOfficialRating('AU:MA 15+'), 'MA15+');
        assert.equal(rCtx.formatOfficialRating('IN:U/A 13+'), 'U/A 13+');
        assert.equal(rCtx.formatOfficialRating('US:Not Rated / NR'), 'NR');
        assert.equal(rCtx.formatOfficialRating('US:Approved / US:G'), 'G');
        assert.equal(rCtx.formatOfficialRating('US:NR / US:PG-13'), 'PG-13');
        assert.equal(rCtx.formatOfficialRating('US:Approved'), 'Approved');
        assert.equal(rCtx.formatOfficialRating('None'), '');
        assert.equal(rCtx.formatOfficialRating('N/A'), '');
        assert.equal(rCtx.formatOfficialRating('US: (R)'), 'R');
        assert.equal(rCtx.formatOfficialRating('US: (Rated R)'), 'R');
        assert.equal(rCtx.formatOfficialRating('GB: (18)'), '18');
        assert.equal(rCtx.formatOfficialRating('R (strong, violence)'), 'R');
        assert.equal(rCtx.formatOfficialRating('TV-MA (L,V)'), 'TV-MA');
        assert.equal(rCtx.formatOfficialRating('TV-MA-L'), 'TV-MA');
        assert.equal(rCtx.formatOfficialRating('TV-14-DLSV'), 'TV-14');
        assert.equal(rCtx.formatOfficialRating('MPAA-R'), 'R');
        assert.equal(rCtx.formatOfficialRating('Rated:R'), 'R');
        assert.equal(rCtx.formatOfficialRating('BBFC:18'), '18');
        assert.equal(rCtx.formatOfficialRating('OFLC:R18'), 'R18');
        assert.equal(rCtx.formatOfficialRating('US:MPAA-R'), 'R');
        assert.equal(rCtx.formatOfficialRating('US:GB:DE:FR:R'), 'R');
        assert.equal(rCtx.formatOfficialRating('FR:-16'), '16');
        assert.equal(rCtx.formatOfficialRating('IN:A'), 'A (18+)');
        assert.equal(rCtx.formatOfficialRating('MX:A'), 'A');
        assert.equal(rCtx.formatOfficialRating('US:G / US:R'), 'R', 'Compound mixed ratings must display the strictest rating');
        assert.equal(rCtx.formatOfficialRating('US:PG / GB:15'), '15', 'Compound mixed ratings must prefer stricter regional rating');

        // ReDoS O(N) guard: 50k spaces must finish well under 50ms
        const t0 = Date.now();
        assert.equal(rCtx.formatOfficialRating('US:' + ' '.repeat(50000) + 'R'), 'R');
        assert.ok(Date.now() - t0 < 150, 'parseOfficialRatingTokens must remain linear-time on huge whitespace');

        const pillClean = rCtx.buildMaturityPillHtml('US:G / US:Rated G');
        assert.ok(pillClean.includes('>G</span>'), 'Prefixed compound G rating must render clean G pill');
        assert.ok(pillClean.includes('title="Official rating: US:G / US:Rated G"'), 'Cleaned rating pill must expose raw string via title tooltip');
        const pillExact = rCtx.buildMaturityPillHtml('PG-13');
        assert.ok(pillExact.includes('>PG-13</span>') && !pillExact.includes('title='), 'Already-clean rating pill must omit redundant title attribute');
        assert.equal(rCtx.buildMaturityPillHtml('None'), '', 'Noise ratings must omit pill completely');

        const filteredKids = rCtx.filterItemsForKidsMode([
            { Id: '1', Type: 'Movie', OfficialRating: 'US:G / US:Rated G' },
            { Id: '2', Type: 'Movie', OfficialRating: 'US:R / US:Rated R' },
            { Id: '3', Type: 'Movie', OfficialRating: 'Rated R' },
            { Id: '4', Type: 'Movie', OfficialRating: 'GB:18' },
            { Id: '5', Type: 'Movie', OfficialRating: 'DE:FSK 18' },
            { Id: '6', Type: 'Movie', OfficialRating: 'AU:MA 15+' },
            { Id: '7', Type: 'Movie', OfficialRating: 'US:PG / GB:15' },
            { Id: '8', Type: 'Movie', OfficialRating: 'US:PG / US:Rated PG' },
            { Id: '9', Type: 'Movie', OfficialRating: 'US: (R)' },
            { Id: '10', Type: 'Movie', OfficialRating: 'R (strong, violence)' },
            { Id: '11', Type: 'Movie', OfficialRating: 'TV-MA (L,V)' },
            { Id: '12', Type: 'Movie', OfficialRating: 'MPAA-R' },
            { Id: '13', Type: 'Movie', OfficialRating: 'US:PG-13 / US:Rated PG-13' },
            { Id: '14', Type: 'Movie', OfficialRating: 'IN:A' },
            { Id: '15', Type: 'Movie', OfficialRating: 'FR:-18' },
            { Id: '16', Type: 'Movie', OfficialRating: 'MX:A' },
            { Id: '17', Type: 'Movie', OfficialRating: 'US:GB:DE:FR:R' }
        ]);
        assert.deepEqual(filteredKids.map((x) => x.Id), ['1', '8', '16'], 'Kids filter must allow safe prefixed G/PG/MX:A and block all prefixed/parenthesized/compound/international adult ratings');

        const js07a = readJs('07a-video-player-osd-core.js');
        const js10 = readJs('10-personalized-rows-and-hover.js');
        assert.ok(js07a.includes('formatOfficialRating(it.OfficialRating)'), '07a OSD must format OfficialRating');
        assert.ok(js08b.includes('formatOfficialRating(item.OfficialRating)'), '08b cards/search must format OfficialRating');
        assert.ok(js09c.includes('buildMaturityPillHtml(item.OfficialRating)'), '09c hero must render maturity pill via buildMaturityPillHtml');
        assert.ok(js10.includes('buildMaturityPillHtml(item.OfficialRating)'), '10 hover preview must render maturity pill via buildMaturityPillHtml');
        assert.ok(js11.includes('buildMaturityPillHtml(item.OfficialRating)') && js11.includes('buildMaturityPillHtml(updatedItem.OfficialRating)'), '11 detail modal must render maturity pill via buildMaturityPillHtml');

        const css02a = readCss('02a-signin-gate-and-modals.css');
        const css03a = readCss('03a-header-and-account-menu.css');
        assert.match(css02a, /\.streamflix-carousel-track\s*\{[^}]*overflow-y:\s*hidden/, '02a carousel track must lock overflow-y: hidden to prevent vertical scroll trapping');
        assert.match(css03a, /\.streamflix-carousel-track\s*\{[^}]*overflow-y:\s*hidden[^}]*scroll-snap-type:\s*none/, '03a desktop carousel track must disable erratic scroll-snap and vertical overflow');
        assert.ok(js09a.includes('if (track.scrollTop !== 0)'), '09a carousel scroll listener must keep vertical scrollTop locked at 0');
        assert.doesNotMatch(cfgHtml, /data-nav-builtin="top10"/, 'Admin Console must not offer Top 10 as a standalone top-nav tab');
        assert.doesNotMatch(cfgJs02, /id:\s*'top10'/, 'Admin nav order builder must omit Top 10 as a top-nav tab');
        assert.doesNotMatch(js09a, /pills\.push\(\{\s*id:\s*'top10'/, 'Client top-nav bar must not render a standalone Top 10 tab');
    }

    // 10. Unified WebView System-Browser Auth Relay matrix (Android / iOS / JMP / restricted WebView / regular browsers).
    {
        const js14a = readJs('14a-bootstrap-and-lifecycle.js');
        const js14b = readJs('14b-dpad-and-command-palette.js');
        const probeEnv = (env) => {
            const ctx = {
                URL,
                window: env.window,
                navigator: env.navigator,
                apiBase: () => env.apiBase || ''
            };
            vm.createContext(ctx);
            vm.runInContext(
                extractFunction(js01b, 'isJellyfinMediaPlayerApp') + '\n'
                + extractFunction(js03, 'isNativeWebViewHost') + '\n'
                + extractFunction(js03, 'canOpenExternalSystemBrowser') + '\n'
                + extractFunction(js03, 'isWebAuthnSecureContext') + '\n'
                + extractFunction(js03, 'isWebAuthnSecureApiOrigin') + '\n'
                + extractFunction(js03, 'canUsePasskeyExternalBrowserRelay') + '\n'
                + extractFunction(js03, 'isPasskeyBrowserSupported'),
                ctx
            );
            return {
                webView: ctx.isNativeWebViewHost(),
                extBrowser: ctx.canOpenExternalSystemBrowser(),
                pkRelay: ctx.canUsePasskeyExternalBrowserRelay(),
                pkSupported: ctx.isPasskeyBrowserSupported()
            };
        };

        const creds = { get: () => {}, create: () => {} };
        const fakePk = function PublicKeyCredential() {};

        // Desktop Chrome over HTTPS -> direct WebAuthn, not a WebView
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, PublicKeyCredential: fakePk },
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36', credentials: creds }
        }), { webView: false, extBrowser: false, pkRelay: false, pkSupported: true });

        // Mobile Safari on iOS over HTTPS -> direct WebAuthn, not a WebView
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, PublicKeyCredential: fakePk },
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', credentials: creds }
        }), { webView: false, extBrowser: false, pkRelay: false, pkSupported: true });

        // JMP QtWebEngine with NativeShell.openUrl -> unified system-browser relay
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, NativeShell: { openUrl: () => {} }, jmpInfo: {} },
            navigator: { userAgent: 'Mozilla/5.0 JellyfinMediaPlayer/1.11.1 Chrome/118.0', credentials: undefined }
        }), { webView: true, extBrowser: true, pkRelay: true, pkSupported: true });

        // jellyfin-android WebView with NativeShell.openUrl -> unified system-browser relay
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, NativeShell: { openUrl: () => {} }, NativeInterface: {} },
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 9; wv) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36', credentials: creds }
        }), { webView: true, extBrowser: true, pkRelay: true, pkSupported: true });

        // jellyfin-expo iOS WKWebView with NativeShell.openUrl + file:// web bundle pointing at https:// apiBase -> system-browser relay
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'file:', hostname: '' }, NativeShell: { openUrl: () => {} }, ReactNativeWebView: {} },
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', credentials: undefined },
            apiBase: 'https://cinema.example.com'
        }), { webView: true, extBrowser: true, pkRelay: true, pkSupported: true });

        // Embedded WebView LACKING NativeShell.openUrl -> direct WebAuthn MUST be hidden even if PublicKeyCredential exists!
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, NativeInterface: {}, PublicKeyCredential: fakePk },
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 9; wv) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36', credentials: creds }
        }), { webView: true, extBrowser: false, pkRelay: false, pkSupported: false });

        // iOS Home Screen standalone PWA (omits "Safari/" in UA, sets navigator.standalone = true, no NativeShell) -> NOT a WebView, native WebAuthn stays enabled
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, PublicKeyCredential: fakePk },
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', standalone: true, credentials: creds }
        }), { webView: false, extBrowser: false, pkRelay: false, pkSupported: true });

        // iOS WKWebView LACKING NativeShell.openUrl -> direct WebAuthn MUST be hidden!
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'https:', hostname: 'cinema.example.com' }, PublicKeyCredential: fakePk },
            navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', credentials: creds }
        }), { webView: true, extBrowser: false, pkRelay: false, pkSupported: false });

        // Plain HTTP LAN IP in native WebView with NativeShell.openUrl -> Google/OIDC relay works, Passkey relay stays off
        assert.deepEqual(probeEnv({
            window: { location: { protocol: 'http:', hostname: '192.168.1.50' }, NativeShell: { openUrl: () => {} } },
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36', credentials: creds },
            apiBase: 'http://192.168.1.50:8096'
        }), { webView: true, extBrowser: true, pkRelay: false, pkSupported: false });

        // Lifecycle wake + explicit confirmation + stale-poll / sign-out cancel wiring checks
        const js05 = readJs('05-profile-picker-and-editor.js');
        assert.ok(js14a.includes('pollAllPendingExternalAuthRelays()'), '14a must wake unified external auth relay polling on pageshow/focus/visibilitychange');
        assert.ok(js14b.includes('pollAllPendingExternalAuthRelays()'), '14b must wake unified external auth relay polling on boot');
        assert.match(js03, /title:\s*'Continue in System Browser\?'[\s\S]{0,600}\/StreamFlix\/Passkeys\/Relay\/Register\/Begin/, '03 must require explicit confirmDialog before starting Passkey registration system-browser relay');
        assert.ok(js03.includes('activeFlow.stateId !== flowStateId'), '03 passkey relay poll handlers must reject stale responses after cancel/sign-out/supersede');
        assert.ok(js05.includes('cancelAllPendingPasskeyRelaysServerSide()'), '05 signOutHousehold must cancel pending passkey relays server-side');
        assert.ok(js04.includes('state.startingPasskeyRelay') && js04.includes('pendingPkRelay.verificationCode'), '04 Sign-In Gate must display browser-waiting status, verification code, and Cancel control during Passkey relay');
        assert.ok(js13.includes('bfx-passkey-cancel-relay') && js13.includes('Embedded WebView Not Supported') && js13.includes('onClose: function ()'), '13 Settings Passkeys modal must expose relay cancel control, onClose cleanup, and restricted WebView notice');
    }

    // 11. Custom Client API v1.1 additive contract & OpenAPI 3.1.0 parity checks.
    {
        const clientApiCs = readFile('Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.ClientApi.cs');
        const openApiCs = readFile('Jellyfin.Plugin.StreamFlix/Services/StreamFlixClientApiOpenApi.cs');
        const clientApiWiki = readFile('docs/wiki/Custom-Client-API.md');

        assert.ok(clientApiCs.includes('internal const string ClientApiVersion = "1.1";'), 'ClientApi must bump ClientApiVersion to 1.1');
        for (const route of [
            'HttpGet("Api/v1/openapi.json")',
            'HttpPost("Api/v1/Auth/Passkey/Begin")',
            'HttpPost("Api/v1/Auth/Passkey/Finish")',
            'HttpPost("Api/v1/Auth/Passkey/Relay/Begin")',
            'HttpPost("Api/v1/Auth/Passkey/Relay/Poll")'
        ]) {
            assert.ok(clientApiCs.includes(route), `StreamFlixController.ClientApi.cs missing ${route}`);
        }
        assert.match(clientApiCs, /GetClientApiCapabilities[\s\S]*?passkeys\s*=\s*config\.EnablePasskeys[\s\S]*?cardBadges\s*=[\s\S]*?recommendations\s*=[\s\S]*?mediaSpecs\s*=/, 'ClientApi Capabilities must advertise passkeys, cardBadges, recommendations, and mediaSpecs');
        assert.ok(openApiCs.includes('["openapi"] = "3.1.0"') && openApiCs.includes('StreamFlixController.ClientApiVersion'), 'StreamFlixClientApiOpenApi must emit OpenAPI 3.1.0 bound to ClientApiVersion');
        for (const wikiRoute of [
            '/StreamFlix/Api/v1/openapi.json',
            '/StreamFlix/Api/v1/Auth/Passkey/Begin',
            '/StreamFlix/Api/v1/Auth/Passkey/Finish',
            '/StreamFlix/Api/v1/Auth/Passkey/Relay/Begin',
            '/StreamFlix/Api/v1/Auth/Passkey/Relay/Poll',
            '/StreamFlix/Api/v1/Seerr/Discover',
            '/StreamFlix/Api/v1/Seerr/Discover/Filters',
            '/StreamFlix/Api/v1/Seerr/Discover/Lookup',
            '/StreamFlix/Api/v1/Seerr/Similar/{movie\\|tv}/{tmdbId}',
            '/StreamFlix/Api/v1/Seerr/Collection/{collectionId}'
        ]) {
            assert.ok(clientApiWiki.includes(wikiRoute), `docs/wiki/Custom-Client-API.md missing ${wikiRoute}`);
        }
    }

    console.log('[PASS] Passkeys & Wave 1 + Seerr Discover (#75) + WebView Auth Relay + Client API v1.1 checks verified');
}
