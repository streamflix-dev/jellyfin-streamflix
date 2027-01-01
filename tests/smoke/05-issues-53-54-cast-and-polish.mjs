import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
    rootDir,
    jsDir,
    cssDir,
    cssFiles,
    ctrlDir,
    combinedJs,
    configJs,
    readJsPrefix,
    readWatchPartyJs,
    readCssPrefix,
    readCtrl,
    readSvc,
    splitTopLevel,
} from './context.mjs';

export async function runIssuesAndPolishChecks() {
    const css01 = readCssPrefix('01');
    const css02 = readCssPrefix('02');
    const css08 = readCssPrefix('08');
    // 21. Issue #53: Profile photo upload/clear responses ({ ok, avatarImageTag, profile }) must never wipe session/admin auth or trigger Dashboard logout loops
    {
        const js02 = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
        const js05 = fs.readFileSync(path.join(jsDir, '05-profile-picker-and-editor.js'), 'utf8');
        const ctrlProfCs = readCtrl('Profiles');
        const js01 = readJsPrefix('01');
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
        const js06 = readJsPrefix('06');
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
        const js08 = readJsPrefix('08');
        const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
        assert.match(js02, /replaceToolbarLogoInPlace\(\);\s*if \(typeof enhanceItemDetailPage === 'function'\) \{\s*enhanceItemDetailPage\(\);/,
            'applyConfigFromServerResponse must resync the #itemDetailPage kicker on live brand changes');
        assert.match(js11, /backdropOwnerId === item\.Id/, 'Hero modal must not overwrite #itemBackdrop owned by a different active #itemDetailPage item');
        const detailSrc = js06.slice(js06.indexOf('    var DETAIL_KICKER_TYPES'), js06.indexOf('    /* Jellyfin Quick Connect'));
        const backdropUrlSrc = (js08.match(/function buildItemImageUrl\([\s\S]*?function getItemBackdropUrl\([\s\S]*?\n {4}\}\n/) || [])[0];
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
        const wpJs = readWatchPartyJs();
        const wpCss = readCssPrefix('09');
        const detailCss = readCssPrefix('06');
        const wpCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.WatchParty.cs'), 'utf8');
        const gpCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.GuestPasses.cs'), 'utf8');
        const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
        const js14 = readJsPrefix('14');

        assert.match(manageJs, /act:\s*'collection'[\s\S]*?Add to collection/, 'Manage Media menu must include Add to collection');
        assert.match(manageJs, /\^\(Movie\|Series\|Video\|MusicVideo\)\$/, 'Add to collection must be limited to collection-visible item types');
        assert.match(manageJs, /IncludeItemTypes=BoxSet&Recursive=true/, 'Add to collection must list Jellyfin BoxSets');
        assert.match(manageJs, /\/Collections\?name=/, 'Add to collection must support creating a new collection via POST /Collections');
        assert.match(manageJs, /\/Collections\/'\s*\+\s*encodeURIComponent\(col\.id\)\s*\+\s*'\/Items\?ids=/, 'Add to collection must add/remove items via /Collections/{id}/Items');
        assert.doesNotMatch(manageJs, /ParentId='\s*\+\s*encodeURIComponent\(collectionId\)\s*\+\s*'&Ids=/, 'Membership probe must not combine ParentId with Ids');
        assert.match(detailCss, /\.bfx-col-row\.is-member\b/, 'Add to collection styles must be present');

        assert.match(wpCs, /\[HttpPost\("WatchParty\/InviteQr"\)\]/, 'Server must expose POST /StreamFlix/WatchParty/InviteQr');
        assert.match(wpCs, /StreamFlixWatchPartyService\.GetRoomSnapshot\(cleanRoomId\)[\s\S]{0,160}IsWatchPartyRoomVisibleToCaller\(caller,\s*resolvedProfile,\s*roomSnap\)/, 'InviteQr must verify room is active and visible to caller');
        assert.match(wpCs, /BuildExternalServerBaseUrl\(request\?\.ClientOrigin\)/, 'InviteQr must build trusted external/LAN base URL');
        assert.match(gpCs, /WatchPartyRoomId[\s\S]*?comboQrSvg/, 'GuestPasses/Create must return comboUrl and comboQrSvg for active Watch Party rooms');
        assert.match(wpJs, /\/StreamFlix\/WatchParty\/InviteQr/, 'Watch Together modal must fetch local SVG QR for Household invite link');
        assert.match(wpJs, /watchPartyRoomId:\s*activeRoom\.roomId/, 'Watch Together Guest Pass creation must pass watchPartyRoomId for combo QR');
        assert.match(wpJs, /openWatchPartyQrZoomModal/, 'Watch Together modal must provide enlarged TV/couch QR zoom modal');
        assert.match(wpJs, /mountSanitizedQrSvg\(/, 'Watch Party QR rendering must sanitize SVG via mountSanitizedQrSvg');
        assert.match(wpCss, /\.bfx-wp-qr-zoom-frame\b/, 'Watch Party enlarged QR CSS must be present');
        assert.match(wpCs, /\/web\/index\.html\?watchparty=/, 'Household invite URL must target /web/index.html so proxies keep ?watchparty=');
        assert.match(gpCs, /ResolveGuestPassWatchPartyRoom\(cleanWpRoom[\s\S]*?nextPasses\.Insert\(0, pass\);\s*config\.GuestPasses = nextPasses;/, 'GuestPasses/Create must reject ended Watch Party rooms before persisting the pass');
        assert.match(gpCs, /ActionResult\? ResolveGuestPassWatchPartyRoom\([\s\S]*?room_not_found/, 'Watch Party room validation must return room_not_found for ended rooms');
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
        const compatCs = readSvc('JellyfinCompat');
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
        // uses shared readCtrl() from context.mjs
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
        const coreJs = readJsPrefix('01');
        const authJs = fs.readFileSync(path.join(jsDir, '03-auth-flows-and-activation.js'), 'utf8');
        const hubJs = readJsPrefix('08');
        const allJs = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(jsDir, f), 'utf8')).join('\n');
        assert.equal((allJs.match(/saveJson\(CACHED_CONFIG_KEY/g) || []).length, 1, 'Every CACHED_CONFIG_KEY write must go through persistCachedConfigSnapshot (#54)');
        assert.match(coreJs, /config:\s*stripScopedConfigFields\(loadJson\(CACHED_CONFIG_KEY, null\)\)/, 'Cold-boot hydrate must strip scoped showcase/library lists (#54)');
        const strippedSaves = {};
        const stripCtx = vm.createContext({ CACHED_CONFIG_KEY: 'sf_cfg', saveJson: (k, v) => { strippedSaves[k] = v; } });
        vm.runInContext(coreJs.slice(coreJs.indexOf('    // CACHED_CONFIG_KEY is shared'), coreJs.indexOf('    function loadSessionJson')), stripCtx);
        const srcCfg = { hasAccess: true, showcaseItems: [{ id: 'x' }], serverLibraries: [{ id: 'y' }], profiles: [], guestPassWatchPartyRoomId: 'ABC123', guestPassWatchPartyItemId: 'i1', guestPassWatchPartyItemName: 'Movie' };
        stripCtx.persistCachedConfigSnapshot(srcCfg);
        assert.deepEqual(Object.keys(strippedSaves.sf_cfg).sort(), ['hasAccess', 'profiles']);
        assert.equal(srcCfg.showcaseItems.length, 1, 'Stripping must not mutate the live config');
        const lostSrc = syncJs.slice(syncJs.indexOf('    function handleHouseholdSessionLost'), syncJs.indexOf('    // Copies server-authoritative'));
        assert.match(lostSrc, /clearGuestPassConfigFields\(state\.config\);\s*clearShowcaseAndMediaCaches\(\);\s*persistCachedConfigSnapshot\(state\.config\);/, 'Session loss must always clear and persist scoped caches, incl. LAN bypass (#54)');
        const clearedGuestCfg = { isGuestPass: true, guestPassWatchPartyRoomId: 'ABC123', guestPassWatchPartyItemId: 'i1', guestPassWatchPartyItemName: 'Movie', lockedProfileId: 'p1' };
        stripCtx.clearGuestPassConfigFields(clearedGuestCfg);
        assert.deepEqual([clearedGuestCfg.isGuestPass, clearedGuestCfg.guestPassWatchPartyRoomId, clearedGuestCfg.guestPassWatchPartyItemId, clearedGuestCfg.guestPassWatchPartyItemName, clearedGuestCfg.lockedProfileId], [false, '', '', '', null], 'Sign-out/session loss must clear Guest Pass Watch Party scope');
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
        const headerJs = readJsPrefix('06');
        const detailJs = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
        const css03Full = readCssPrefix('03');
        const css08Full = readCssPrefix('08');

        assert.match(hubJs, /if \(!isRemoteCasting\) \{\s*showPlaybackLoader\(/, 'playItemImmediately must skip blocking playback loader while remote casting');
        assert.match(hubJs, /if \(!isRemoteCasting && itemObj && \(itemObj\.Type === 'Audio'/, 'playItemImmediately must not trap audio in local mini-player while remote casting');
        assert.match(detailJs, /id="streamflix-modal-cast-btn"[\s\S]*?Play on Device/, 'Media detail modal must expose neutral Play on Device action');
        assert.doesNotMatch(detailJs, /Play on Device \/ MPV Shim/, 'Media detail modal must use neutral Cast / Play on Device wording');
        assert.doesNotMatch(headerJs, /MPV SHIM|Play on Device \/ MPV Shim|findGoogleCastMenuItemInDom/, 'Header JS must not expose MPV Shim branding or dead helpers');
        assert.match(css03Full, /body\.streamflix-in-video-player #streamflix-remote-cast-bar[\s\S]*?display:\s*none\s*!important;/, 'Remote cast bar must hide inside video player');
        assert.match(css08Full, /\.nowPlayingBar,[\s\S]*?#streamflix-remote-cast-bar\s*\{\s*bottom:\s*calc\(68px \+ env\(safe-area-inset-bottom, 0px\)\) !important;\s*z-index:\s*9986 !important;/, 'Mobile dock CSS must lift .nowPlayingBar and #streamflix-remote-cast-bar above mobile dock');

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
        const sessionStore = {};
        const castCtx = vm.createContext({
            state: { activeProfile: { id: 'p1', isKids: false }, remoteCastTarget: null, remoteCastState: null, remoteCastPollTimer: null },
            sessionStorage: {
                getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
                setItem: (k, v) => { sessionStore[k] = String(v); },
                removeItem: (k) => { delete sessionStore[k]; },
            },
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

        // Session filtering & sorting: MPV Shim first, self deviceId, unsafe IDs, and stale idle ghost sessions excluded
        const twoHoursAgoIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        const oneMinAgoIso = new Date(Date.now() - 60 * 1000).toISOString();
        const sortedSessions = castCtx.filterAndSortRemoteSessions([
            { Id: 'own-sess', DeviceId: 'own-browser-dev-1', DeviceName: 'This Browser', Client: 'Jellyfin Web', SupportsRemoteControl: true, PlayableMediaTypes: ['Video'] },
            { Id: '../evil', DeviceId: 'bad-dev', DeviceName: 'Bad', Client: 'Jellyfin MPV Shim', SupportsRemoteControl: true, PlayableMediaTypes: ['Video'] },
            { Id: 'sess-stale-ghost', DeviceId: 'ghost-dev', DeviceName: 'Closed Tab', Client: 'Jellyfin Web', SupportsRemoteControl: true, PlayableMediaTypes: ['Video'], LastActivityDate: twoHoursAgoIso },
            { Id: 'sess-tv-1', DeviceId: 'tv-dev', DeviceName: 'Bedroom TV', Client: 'Android TV', SupportsRemoteControl: true, PlayableMediaTypes: ['Video', 'Audio'], LastActivityDate: oneMinAgoIso },
            { Id: 'sess-mpv-9', DeviceId: 'mpv-dev', DeviceName: 'HTPC', Client: 'Jellyfin MPV Shim', ApplicationVersion: '3.3.0', SupportsRemoteControl: true, PlayableMediaTypes: ['Video', 'Audio', 'Photo'], SupportedCommands: ['ToggleFullscreen', 'SetVolume', 'Mute', 'Unmute'], LastActivityDate: oneMinAgoIso },
        ]);
        assert.equal(sortedSessions.length, 2, 'Own browser session, unsafe IDs, and stale idle ghost sessions must be filtered out');
        assert.equal(sortedSessions[0].sessionId, 'sess-mpv-9', 'Jellyfin MPV Shim must sort first');
        assert.equal(sortedSessions[0].isMpvShim, true);
        assert.equal(sortedSessions[0].supportsPhoto, true);
        assert.equal(sortedSessions[1].deviceIcon, 'tv', 'Android TV session should resolve tv icon');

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
        const core01a = fs.readFileSync(path.join(jsDir, '01a-core-state-and-storage.js'), 'utf8');
        const fmtStart = core01a.indexOf('    function formatClockSeconds(');
        const fmtEnd = core01a.indexOf('\n    function formatDurationMinutes(', fmtStart);
        vm.runInContext(core01a.slice(fmtStart, fmtEnd), castCtx);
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

        // Rapid mute and explicit Pause / Unpause commands flip cleanly without blind toggle drift
        rcQ('[data-rc-act="mute"]').fire('click');
        rcQ('[data-rc-act="mute"]').fire('click');
        assert.deepEqual(fetchLog.slice(-2).map((f) => JSON.parse(f.opts.body).Name), ['Mute', 'Unmute']);
        rcQ('[data-rc-act="playpause"]').fire('click');
        assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Playing/Pause');
        assert.equal(rcQ('[data-rc-act="playpause"]').getAttribute('aria-label'), 'Play');
        assert.equal(rcBar.innerHTMLWrites, rcWrites, 'Optimistic control updates must not rebuild bar innerHTML');

        // Optimistic hold window prevents stale pre-command poll response from flickering Pause back to Play
        const stalePollSnap = {
            sessionId: 'sess-mpv-9',
            nowPlayingItem: { Id: 'ep_1', Name: 'Pilot', RunTimeTicks: 36000000000 },
            playState: { PositionTicks: 1200000000, IsPaused: false, IsMuted: true, VolumeLevel: 55, CanSeek: true },
        };
        castCtx.applyRemoteCastOptimisticOverlay(stalePollSnap);
        assert.equal(stalePollSnap.playState.IsPaused, true, 'Optimistic hold must preserve newly paused state against stale poll echo');
        assert.equal(stalePollSnap.playState.IsMuted, false, 'Optimistic hold must preserve newly unmuted state against stale poll echo');
        assert.equal(stalePollSnap.playState.PositionTicks, 18000000000, 'Optimistic hold must preserve seek target against stale poll echo');

        // Clicking playpause again sends explicit Unpause
        rcQ('[data-rc-act="playpause"]').fire('click');
        assert.equal(fetchLog[fetchLog.length - 1].url, '/Sessions/sess-mpv-9/Playing/Unpause');
        assert.equal(rcQ('[data-rc-act="playpause"]').getAttribute('aria-label'), 'Pause');

        // Live 1-second clock ticker advances playback position smoothly while playing and halts when paused
        castCtx.state.remoteCastState.playState.PositionTicks = 1000000000; // 100s
        castCtx.state.remoteCastState.playState.IsPaused = false;
        castCtx.remoteCastLastTickMs = Date.now() - 2000;
        castCtx.tickRemoteCastClock();
        assert.ok(castCtx.state.remoteCastState.playState.PositionTicks >= 1019000000 && castCtx.state.remoteCastState.playState.PositionTicks <= 1025000000, 'Live clock ticker must advance PositionTicks smoothly by elapsed seconds');
        const tickedPos = castCtx.state.remoteCastState.playState.PositionTicks;
        castCtx.state.remoteCastState.playState.IsPaused = true;
        castCtx.remoteCastLastTickMs = Date.now() - 2000;
        castCtx.tickRemoteCastClock();
        assert.equal(castCtx.state.remoteCastState.playState.PositionTicks, tickedPos, 'Live clock ticker must not advance while paused');

        // VolumeUp / VolumeDown commands are allowlisted and tab-scoped sessionStorage persistence validates userId
        await castCtx.sendRemoteCastCommand('VolumeUp', {});
        assert.equal(JSON.parse(fetchLog[fetchLog.length - 1].opts.body).Name, 'VolumeUp');
        await castCtx.sendRemoteCastCommand('VolumeDown', {});
        assert.equal(JSON.parse(fetchLog[fetchLog.length - 1].opts.body).Name, 'VolumeDown');
        castCtx.persistRemoteCastTarget(sortedSessions[0]);
        assert.equal(castCtx.loadPersistedRemoteCastTarget('u1').sessionId, 'sess-mpv-9', 'Persisted remote cast target must reload for matching userId');
        assert.equal(castCtx.loadPersistedRemoteCastTarget('u2'), null, 'Persisted remote cast target must reject mismatched userId');
        castCtx.persistRemoteCastTarget(null);
        assert.equal(castCtx.loadPersistedRemoteCastTarget('u1'), null, 'Clearing persisted remote cast target must empty sessionStorage entry');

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

        // Item-level optimistic holds clear on Stop while preserving device-level volume hold
        castCtx.sendRemoteCastVolume(62);
        castCtx.remoteCastOptimistic.audioVal = 2;
        castCtx.remoteCastOptimistic.audioUntil = Date.now() + 2200;
        castCtx.remoteCastOptimistic.subVal = 4;
        castCtx.remoteCastOptimistic.subUntil = Date.now() + 2200;
        const trackPollSnap = {
            sessionId: 'sess-mpv-9',
            nowPlayingItem: { Id: 'ep_2', Name: 'Second', RunTimeTicks: 36000000000 },
            playState: { AudioStreamIndex: 1, SubtitleStreamIndex: -1, VolumeLevel: 40 },
        };
        castCtx.applyRemoteCastOptimisticOverlay(trackPollSnap);
        assert.equal(trackPollSnap.playState.AudioStreamIndex, 2, 'Optimistic hold must preserve newly chosen AudioStreamIndex');
        assert.equal(trackPollSnap.playState.SubtitleStreamIndex, 4, 'Optimistic hold must preserve newly chosen SubtitleStreamIndex');
        assert.equal(trackPollSnap.playState.VolumeLevel, 62, 'Optimistic hold must preserve newly chosen VolumeLevel');
        await castCtx.sendRemoteCastPlaystate('Stop');
        assert.equal(castCtx.remoteCastOptimistic.audioUntil, 0, 'Stop must reset item-level audio optimistic hold');
        assert.equal(castCtx.remoteCastOptimistic.subUntil, 0, 'Stop must reset item-level subtitle optimistic hold');
        assert.ok(castCtx.remoteCastOptimistic.volUntil > Date.now(), 'Stop must preserve device-level volume optimistic hold');

        // Removing the control bar mid-drag must detach window pointer listeners and unlock drag flags without firing Seek
        const rcSeekbar = mountedBar.querySelector('[data-rc-act="seekbar"]');
        const fetchBeforeAbortDrag = fetchLog.length;
        rcSeekbar.fire('pointerdown', { button: 0, clientX: 60 });
        assert.equal(castCtx.remoteCastScrubDragging, true);
        castCtx.removeRemoteCastControlBar();
        assert.equal(castCtx.remoteCastScrubDragging, false, 'removeRemoteCastControlBar must reset remoteCastScrubDragging');
        assert.equal((winListeners.pointermove || new Set()).size + (winListeners.pointerup || new Set()).size + (winListeners.pointercancel || new Set()).size, 0, 'removeRemoteCastControlBar must detach active window drag listeners');
        assert.equal(fetchLog.length, fetchBeforeAbortDrag, 'Aborting drag via bar removal must not dispatch Seek');
        castCtx.syncRemoteCastControlBar();

        // Play Here (transferRemotePlaybackToLocalDevice) passes { forceReplay: true } and preserves metadata
        const localPlayCalls = [];
        castCtx.playItemImmediately = (...args) => { localPlayCalls.push(args); };
        castCtx.state.remoteCastState = Object.assign({}, sortedSessions[0], {
            nowPlayingItem: { Id: 'mov_77', Name: 'Interstellar', Type: 'Movie', ServerId: 'srv1', ImageTags: { Primary: 'tag1' }, RunTimeTicks: 101400000000 },
            playState: { PositionTicks: 24500000000, IsPaused: false, AudioStreamIndex: 1, SubtitleStreamIndex: 3 },
        });
        castCtx.transferRemotePlaybackToLocalDevice();
        assert.equal(localPlayCalls.length, 1, 'Play Here must invoke playItemImmediately');
        assert.equal(localPlayCalls[0][0].Id, 'mov_77');
        assert.equal(localPlayCalls[0][0].ServerId, 'srv1');
        assert.equal(localPlayCalls[0][3], 24500000000, 'Play Here must resume at exact remote timestamp');
        assert.equal(Boolean(localPlayCalls[0][4] && localPlayCalls[0][4].forceReplay), true, 'Play Here must pass forceReplay: true to bypass 2s dedup window');
        assert.equal(castCtx.state.remoteCastTarget, null, 'Play Here must disconnect remote target');

        // Re-attach target before native Chromecast handoff check
        castCtx.setRemoteCastTarget(sortedSessions[0], { silent: true });
        castCtx.state.remoteCastState = Object.assign({}, sortedSessions[0], {
            nowPlayingItem: { Id: 'ep_2', Name: 'Second', RunTimeTicks: 36000000000 },
            playState: { PositionTicks: 1200000000, IsPaused: false, IsMuted: false, VolumeLevel: 55, CanSeek: true },
        });
        castCtx.syncRemoteCastControlBar();

        // Full Cinema Remote Controller & CSS preset/bottom-sheet invariants
        assert.match(headerJs, /function openRemoteCastControllerModal\(/, '06b must expose Full Cinema Remote Controller modal');
        assert.match(headerJs, /function transferRemotePlaybackToLocalDevice\(/, '06b must expose Play Here transfer helper');
        assert.doesNotMatch(headerJs, /bfx-rcast-ctrl-stage-bg"\s+style="background-image/, '06b must render blurred backdrop via <img>, not inline CSS background-image url()');
        assert.match(css03Full, /\[data-bfx-preset="glass"\] #streamflix-remote-cast-bar/, '03c must style Cinema Glass remote cast bar');
        assert.match(css03Full, /\.bfx-rcast-controller-modal/, '03c must style Full Cinema Remote Controller sheet');
        const transport01b = fs.readFileSync(path.join(jsDir, '01b-api-and-auth-transport.js'), 'utf8');
        assert.match(transport01b, /if \(res\.status === 204 \|\| res\.status === 205\) \{\s*return null;\s*\}/, 'apiFetch must return null cleanly on 204/205 No Content even when Content-Type is application/json');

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
        const css04Full = readCssPrefix('04');
        const css05Full = readCssPrefix('05');
        const css06Full = readCssPrefix('06');
        const css09Full = readCssPrefix('09');
        const js01Full = readJsPrefix('01');
        const js04Full = fs.readFileSync(path.join(jsDir, '04-modals-and-signin-gate.js'), 'utf8');
        const js10Full = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
        const js12Full = fs.readFileSync(path.join(jsDir, '12-guest-passes-seerr-and-devices.js'), 'utf8');
        const js12cFull = readWatchPartyJs();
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

        // 3. Account menu single-row profile strip, Watch Together scroll root & copy trim, mobile polish
        assert.match(css03Full, /\.bfx-dd-profiles\s*\{[\s\S]*?display:\s*flex;\s*flex-wrap:\s*nowrap;[\s\S]*?overflow-x:\s*auto;/, 'Account dropdown profiles must stay on a single scrollable horizontal row');
        assert.match(css09Full, /\.bfx-wp-modal\s*\{[^}]*padding:\s*0\s*!important;[^}]*overflow:\s*hidden\s*!important;/, 'Watch Together modal outer shell must clip rounded corners cleanly');
        assert.match(css09Full, /#bfx-wp-modal-root\s*\{[^}]*overflow-y:\s*auto;/, 'Watch Together modal scrolling must live on #bfx-wp-modal-root');
        assert.doesNotMatch(js12cFull, /SYNCED CINEMA/, 'Watch Together idle kicker copy bloat must stay trimmed');
        assert.match(js12cFull, /function getEligibleGuestProfiles\(\)\s*\{[\s\S]{0,700}String\(p\.id\)\s*!==\s*activePid[\s\S]{0,300}guestProfileRules\.canUseAutoGuest\) \? others : eligible;/, 'Guest Party dropdown must exclude the active profile unless it is the only eligible target for a restricted manager');
        assert.match(css06Full, /\.bfx-modal-more-menu\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?max-height:\s*calc\(100vh - 24px\);[\s\S]*?overflow-y:\s*auto;/, 'Detail modal More menu must use viewport-clamped fixed positioning to avoid top/edge clipping');
        assert.doesNotMatch(css01, /::-webkit-scrollbar-thumb\s*\{[^}]*var\(--streamflix-red\)\s*!important/, 'Global scrollbar thumb must not force bright red !important');
        assert.doesNotMatch(hubJs, /state\.searchRecentTimer\s*=\s*setTimeout/, 'Search input must not auto-save partial mid-typing queries');

        // 4. TV Sign-In Gate (Scan with Phone QR + optional Password + opt-in Quick Connect button) & TV Cinema Hub / OSD polish
        const js02Full = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
        const js08aFull = fs.readFileSync(path.join(jsDir, '08a-playback-and-hub-data.js'), 'utf8');
        const js14bFull = fs.readFileSync(path.join(jsDir, '14b-dpad-and-command-palette.js'), 'utf8');
        const cfgHtmlFull = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Configuration', 'configPage.html'), 'utf8');
        assert.match(js02Full, /allowTvQuickConnect:\s*Boolean\(cfg\.allowTvQuickConnect\)/, 'PublicConfig hydration must preserve allowTvQuickConnect');
        assert.match(js02Full, /quickConnectEnabled:\s*Boolean\(cfg\.quickConnectEnabled\)/, 'PublicConfig hydration must preserve quickConnectEnabled');
        assert.match(js04Full, /isTvGate\s*&&\s*!state\.guestPassExpanded\s*&&\s*!state\.adminLoginExpanded/, 'TV Sign-In Gate must render dedicated TV-only layout');
        assert.match(js04Full, /streamflix-expand-tv-qc/, 'TV Sign-In Gate must gate Quick Connect behind an opt-in button');
        assert.match(js04Full, /viewKey = 'auth-tv-qc'[\s\S]*?streamflix-tv-qc-code/, 'TV Sign-In Gate must only show Quick Connect code when explicitly opened');
        assert.match(cfgHtmlFull, /id="AllowTvQuickConnect"/, 'Admin Console Sign-In & SSO must expose opt-in AllowTvQuickConnect toggle');
        assert.match(css05Full, /body\.bfx-tv-mode \.skinHeader:not\(\.osdHeader\) \.headerClock,[\s\S]*?display:\s*none\s*!important;/, 'TV header must hide native .headerClock outside video OSD');
        assert.match(css05Full, /body\.bfx-tv-mode\.streamflix-nf-player \.videoOsdBottom[\s\S]*?padding-bottom:\s*44px\s*!important;/, 'TV video OSD must apply overscan bottom padding');
        assert.match(css04Full, /padding-bottom:\s*20px\s*!important;/, 'Video OSD must include non-clamp() fallback padding for legacy engines');

        // 4b. Watch Party movie-scoped Guest Pass & single universal combo QR
        assert.match(js12cFull, /if \(hasActiveComboPass\)[\s\S]*?bfx-wp-revoke-guest-btn[\s\S]*?\} else \{[\s\S]*?bfx-wp-household-qr-btn/, 'Watch Together modal must show ONE universal combo QR instead of two stacked QRs when a Guest Pass is added');
        assert.match(js14bFull, /var hasActiveHouseholdProfile = Boolean\([\s\S]*?hasHouseholdAccess\(\)[\s\S]*?!isGuestPassSession\(\)[\s\S]*?state\.activeProfile\.accessToken[\s\S]*?findProfileById\(state\.activeProfile\.id\)/, 'Combo QR must only skip Guest Pass redemption when an active non-guest household profile is already signed in');
        assert.doesNotMatch(js14bFull, /runLifecycleTick/, 'Dead runLifecycleTick reference must not exist in bootstrap');
        assert.match(js08aFull, /isPlaybackBlockedByWatchPartyGuestScope\(playableId, false\)/, 'Playback launcher must enforce Watch-Party-scoped Guest Pass restriction after resolving playable item');
        assert.match(fs.readFileSync(path.join(jsDir, '07c-mobile-dock-and-audio-miniplayer.js'), 'utf8'), /isPlaybackBlockedByWatchPartyGuestScope\(item\.Id\)/, 'Audio mini-player must restrict Watch-Party-scoped Guest Passes to the active movie');
        assert.match(fs.readFileSync(path.join(jsDir, '14a-bootstrap-and-lifecycle.js'), 'utf8'), /gateView === 'auth-tv-qc' && state\.tvQuickConnectExpanded/, 'Remote Back must collapse TV Quick Connect');

        // 5. Error-Code 1:1 parity: SF-HC-01..11 documented, non-Seerr rate_limited -> SF-REQ-749, no dead #sf-diag-info anchor
        for (let n = 1; n <= 11; n++) {
            const hcId = `SF-HC-${String(n).padStart(2, '0')}`;
            assert.ok(wikiErrMd.includes(`## ${hcId}`), `docs/wiki/Error-Codes.md must document ${hcId}`);
        }
        assert.match(js01Full, /rate_limited:\s*'SF-REQ-749'/, 'Client error map must map generic rate_limited to SF-REQ-749');
        assert.match(js01Full, /seerr_rate_limited:\s*'SF-SEERR-406'/, 'Client error map must map seerr_rate_limited to SF-SEERR-406');
        assert.doesNotMatch(js01Full, /SF-DIAG-INFO/, 'Diagnostic markdown must not emit dead #sf-diag-info Wiki anchor');
        assert.doesNotMatch(js12Full, /function openActiveDevicesModal\s*\(/, 'Dead openActiveDevicesModal must stay removed');

        // 6. Windows JMP Server Switching, Non-Admin Settings QtWebEngine Polish, LG TV Clock Removal & QR Auto-Close
        const js03Full = fs.readFileSync(path.join(jsDir, '03-auth-flows-and-activation.js'), 'utf8');
        const js05Full = fs.readFileSync(path.join(jsDir, '05-profile-picker-and-editor.js'), 'utf8');
        const js06aFull = fs.readFileSync(path.join(jsDir, '06a-header-brand-and-account-menu.js'), 'utf8');
        const js12bFull = fs.readFileSync(path.join(jsDir, '12b-kids-mode.js'), 'utf8');
        const js13Full = fs.readFileSync(path.join(jsDir, '13-user-settings.js'), 'utf8');
        const js14aFull = fs.readFileSync(path.join(jsDir, '14a-bootstrap-and-lifecycle.js'), 'utf8');
        const css08aFull = fs.readFileSync(path.join(cssDir, '08a-user-settings-and-theme.css'), 'utf8');
        const css09bFull = fs.readFileSync(path.join(cssDir, '09b-livetv-fallbacks-and-safeguards.css'), 'utf8');
        const pairingCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.Pairing.cs'), 'utf8');

        assert.match(js01Full, /function isServerSelectionRoute\(\)/, 'Server selection route detector must exist');
        assert.match(js01Full, /function hasJmpSavedServerSwitcher\(\)/, 'JMP saved server switcher detector must exist');
        assert.match(js01Full, /function isSafeJmpScriptPath\(rawPath\)/, 'JMP scriptPath scheme validator must exist');
        assert.match(js01Full, /function canSwitchJellyfinServer\(\)/, 'Multi-server capability detector must exist');
        assert.match(js01Full, /function resetJmpSavedServer\(skipConfirm\)/, 'JMP find-webclient reset helper must exist');
        assert.match(js01Full, /function openJellyfinServerSelector\(opts\)/, 'Unified server selector launcher must exist');
        assert.match(js12bFull, /\(selectserver\|addserver\)\/\.test\(h\) && !getValidKidsExitSession\(\)/, 'Kids Mode must block unverified navigation to #/selectserver and #/addserver');
        assert.match(js14aFull, /onServerSelect && !kidsBlockedOnServerSelect[\s\S]*?APP_PHASES\.SERVER_SELECT/, 'Gate lifecycle must step aside cleanly on #/selectserver and #/addserver');
        assert.doesNotMatch(js14aFull, /activeClientServerId/, 'Late post-picker server mismatch check must be replaced by the early reset');

        // 7. Multi-server isolation, server selection route hardening, Kids Mode guards & UI polish
        const css07Full = fs.readFileSync(path.join(cssDir, '07-guest-passes-seerr-and-devices.css'), 'utf8');
        const evalHelper = (src, name, deps = '') => {
            const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}\\n'));
            assert.ok(m, name + ' source must be extractable');
            return new Function(deps + m[0] + '\nreturn ' + name + ';')();
        };
        const isSafeJmp = evalHelper(js01Full, 'isSafeJmpScriptPath');
        assert.equal(isSafeJmp('qrc:///web-client/extension'), true, 'JMP qrc:// scriptPath must be accepted');
        assert.equal(isSafeJmp('/web-client/extension'), true, 'JMP absolute-path scriptPath must be accepted');
        ['//evil.example', '/\\evil.example', '/x?y', '/x#y', '/x\ny', '/x\ty', 'javascript:alert(1)', ''].forEach((bad) => {
            assert.equal(isSafeJmp(bad), false, 'JMP scriptPath must reject ' + JSON.stringify(bad));
        });
        const js14aEarlyIdx = js14aFull.indexOf('if (resetStateForSwitchedJellyfinServer())');
        assert.ok(js14aEarlyIdx !== -1 && js14aEarlyIdx < js14aFull.indexOf('if (isAdminConfigRoute()) {\n            state.wasOnAdminRoute = true;')
            && js14aEarlyIdx < js14aFull.indexOf('if (!hasHouseholdAccess() || state.explicitAuthPrompt)'),
            'Switched-server reset must run before admin route, Sign-In Gate and Profile Picker logic');
        assert.match(js14aFull, /function resetStateForSwitchedJellyfinServer\(\)[\s\S]*?switchedServerResetFor === clientSid[\s\S]*?clearHouseholdSession\(\);[\s\S]*?clearActiveProfileState\(true\);[\s\S]*?clearShowcaseAndMediaCaches\(\);[\s\S]*?clearKidsExitSession\(\);[\s\S]*?localStorage\.removeItem\(CACHED_CONFIG_KEY\);[\s\S]*?state\.config = DEFAULT_CONFIG;[\s\S]*?state\.configAttempted = false;/, 'Switched-server reset must clear household session, profile, caches, Kids exit and cached config once per server');
        assert.match(js01Full, /function isApiClientOnServer\(ac, serverId\)[\s\S]*?normalizeGuid\(nativeSid\) === normalizeGuid\(serverId\)/, 'ApiClient server binding helper must compare native server ids');
        assert.match(js02Full, /ac\.accessToken = function \(\) \{\s*var adm = getActiveAdminAuthForRoute\(\);\s*if \(!isStreamFlixBoundApiClient\(ac, adm\)\) \{\s*return origAccessToken\(\);/, 'Patched accessToken must delegate to native token on other-server clients');
        assert.match(js02Full, /ac\.getCurrentUserId = function \(\) \{\s*var adm = getActiveAdminAuthForRoute\(\);\s*if \(!isStreamFlixBoundApiClient\(ac, adm\)\) \{\s*return origGetCurrentUserId\(\);/, 'Patched getCurrentUserId must delegate on other-server clients');
        assert.match(js02Full, /ac\.isLoggedIn = function \(\) \{\s*if \(isStreamFlixBoundApiClient\(ac, getActiveAdminAuthForRoute\(\)\)/, 'Patched isLoggedIn must be scoped to the bound server');
        assert.match(js02Full, /adm && adm\.user && adm\.userId && isStreamFlixBoundApiClient\(ac, adm\)/, 'Patched getCurrentUser must be scoped to the bound server');
        assert.match(js02Full, /var activeTok = sameServer \? getActiveToken\(\) : null;/, 'cm.getApi must not stamp the active token onto other-server SDK clients');
        assert.doesNotMatch(js02Full, /for \(var i = 0; i < creds\.Servers\.length; i\+\+\) \{\s*var srv = creds\.Servers\[i\];\s*srv\.ManualAddress/, 'Saved jellyfin_credentials must not overwrite every server entry');
        assert.match(js02Full, /var isMatch = cand\.Id\s*\? Boolean\(serverId && normalizeGuid\(cand\.Id\) === normalizeGuid\(serverId\)\)\s*: Boolean\(addrKey/, 'Saved jellyfin_credentials must update only the matching server entry');
        assert.match(js02Full, /if \(!isApiClientOnServer\(client, serverId\)\) \{\s*continue;/, 'applyJellyfinServerCredentials must skip ApiClients bound to other servers');
        assert.match(js01Full, /function isServerSelectionRoute\(\) \{[\s\S]*?#fallbackPage:not\(\.hide\)[\s\S]*?return false;[\s\S]*?\.test\(h\) && canSwitchJellyfinServer\(\);/, 'Server selection route must ignore #fallbackPage and only trust hash-only matches on multi-server clients');
        assert.match(js01Full, /clearTimeout\(jmpSelectorFallbackTimer\);[\s\S]*?if \(hasServerSelectionDom\(\)\) \{\s*return;\s*\}[\s\S]*?window\.location\.hash = '#\/home';[\s\S]*?resetJmpSavedServer\(false\);/, 'JMP selector fallback must dedupe, require mounted server list DOM, and reset to the desktop address screen');
        assert.match(js01Full, /function resetJmpSavedServer\(skipConfirm\) \{[\s\S]*?if \(jmpResetBusy\) \{[\s\S]*?ensureKidsServerSwitchAllowed\(/, 'JMP reset must dedupe confirm dialogs and enforce the Kids exit guard');
        assert.match(js01Full, /function openJellyfinServerSelector\(opts\) \{[\s\S]*?ensureKidsServerSwitchAllowed\(/, 'Server selector must enforce the Kids exit guard');
        assert.match(js01Full, /function ensureKidsServerSwitchAllowed\(retry\) \{[\s\S]*?if \(!isKidsExitLockRequired\(\)\) \{\s*saveKidsExitSession\(''\);/, 'Unlocked Kids profiles must stamp a Kids exit session before switching servers');
        assert.match(js01Full, /setTimeout\(goNow, 800\)/, 'JMP setValue fallback must allow slower settings flushes');
        assert.match(js01Full, /window\.location\.href = targetUrl;[\s\S]*?scheduleLifecycleTick\(600\);/, 'JMP reset must re-evaluate the Gate if navigation does not unload');
        assert.match(js01Full, /var performReset = function \(\) \{[\s\S]*?stopUiForServerSwitch\(false\);/, 'JMP reset must keep the Gate up until navigation starts');
        assert.equal((js01Full.match(/switch_server: '/g) || []).length, 14, 'switch_server must be translated in every SF_I18N locale');
        assert.match(js12bFull, /var hideOnRoute = isAdminConfigRoute\(\) \|\| isServerSelectionRoute\(\);[\s\S]*?!inVideo && !hideOnRoute;[\s\S]*?!inVideo && !hideOnRoute && !isMobileDockViewportActive\(\)/, 'Kids brand pill and Exit Kids button must hide on server selection screens');
        assert.match(js14aFull, /APP_PHASES\.SERVER_SELECT\);[\s\S]{0,200}?if \(state\.accountDropdownOpen\) \{\s*closeAccountDropdown\(\);/, 'Entering server selection must close the account dropdown');
        assert.match(js14aFull, /isServerSelectionRoute\(\) && document\.querySelector\('#selectServerPage:not\(\.hide\)'\)\) \{\s*ev\.preventDefault\(\);\s*leaveServerSelectionPage\(\);/, 'Remote Back on server selection must use the StreamFlix return path');
        assert.match(js13Full, /function leaveServerSelectionPage\(\) \{[\s\S]*?'#\/login\.html' \+ \(sid \? \('\?serverid=' \+ encodeURIComponent\(sid\)\) : ''\)/, 'Signed-out server selection Back must go to the server login page instead of bouncing via #/home');
        assert.match(js13Full, /row\.classList\.toggle\('bfx-prefs-hidden-row', !isAdmin\);/, 'Metadata Manager row visibility must follow the active profile admin state');
        assert.match(js13Full, /function enhanceServerSelectionPage\(\) \{[\s\S]*?classList\.toggle\('bfx-settings-offset-header'/, 'Server selection must detect MUI OffsetAppBar layout');
        assert.match(css08aFull, /body\.bfx-server-select-route:not\(\.bfx-settings-offset-header\) #selectServerPage:not\(\.hide\) \{\s*padding-top: 72px !important;/, 'Classic #selectServerPage must clear the fixed header');
        assert.match(css07Full, /body\.bfx-active:not\(\.bfx-settings-route\):has\(\.MuiToolbar-root svg\[data-testid="ArrowBackIcon"\]\) #bfx-fixed-corner-brand/, 'ArrowBackIcon corner-brand shift must not apply on Settings');
        assert.match(css08aFull, /body\.bfx-active\.bfx-settings-route #bfx-fixed-corner-brand \{\s*left: max\(16px, var\(--bfx-gutter, 4%\)\) !important;[\s\S]*?@media \(max-width: 600px\) \{\s*body\.bfx-active\.bfx-settings-route #bfx-fixed-corner-brand \{\s*left: 14px !important;/, 'Settings must restore the default corner-brand offset on desktop and phones');
        assert.match(css09bFull, /html\.bfx-no-flex-gap \.bfx-dd-tile > \* \+ \* \{\s*margin-left: 7px;/, 'Row-direction .bfx-dd-tile flex-gap fallback must use a horizontal margin');
        assert.match(js06aFull, /\(\(!isGuest \|\| showSwitchServerRow\) \? '<div class="streamflix-dd-divider"><\/div>' : ''\)/, 'Guest Pass dropdown must keep a divider above Switch Server');
        assert.match(js03Full, /if \(!window\.closed\) \{\s*showToast\('Your screen is signed in\. You can close this tab\.'/, 'TV QR approval must tell the user to close the tab when window.close() is blocked');
        assert.match(js04Full, /streamflix-gate-switch-server-btn/, 'Sign-In Gate must expose Switch Server button on JMP/multi-server clients');
        assert.match(js05Full, /streamflix-picker-switch-server-btn/, 'Profile Picker must expose Switch Server button on JMP/multi-server clients');
        assert.match(js06aFull, /streamflix-dd-switch-server/, 'Account dropdown must expose Switch Server row on JMP/multi-server clients');
        assert.match(js06aFull, /\.skinHeader:not\(\.osdHeader\) \.headerClock/, 'Header cleaner must suppress native .headerClock outside OSD');
        assert.match(js13Full, /ensureSynthPrefsRow\('server'/, 'Settings must synthesize Switch Server row when multi-server/JMP lacks a native row');
        assert.match(js13Full, /ensureSynthPrefsRow\('jmp-server'/, 'Settings must expose Change Desktop Server Address row when JMP userWebClient is set');
        assert.match(js13Full, /function enhanceServerSelectionPage\(\)/, 'Server selection screen must mount return & JMP desktop reset bar');
        assert.match(js13Full, /#selectServerPage, #addServerPage, \.addServerForm, #bfx-server-select-bar/, 'Global card click interceptor must ignore #selectServerPage server cards');
        assert.match(css08aFull, /body\.bfx-settings-route\.bfx-settings-offset-header #myPreferencesMenuPage:not\(\.hide\)/, 'MUI OffsetAppBar settings layout must avoid double top padding');
        assert.match(css08aFull, /body\.bfx-settings-route \.MuiToolbar-root \.bfx-mui-back-btn/, 'Settings pages must hide redundant MUI header back arrow');
        assert.match(css08aFull, /\.bfx-server-select-bar\s*\{/, 'Server selection action bar styles must be present');
        assert.match(css09bFull, /html\.bfx-no-flex-gap \.bfx-prefs-profile-card > \* \+ \*/, 'QtWebEngine/JMP flex-gap fallback must space Settings profile card');
        assert.match(css09bFull, /html\.bfx-no-flex-gap \.bfx-prefs-feature-card > \* \+ \*/, 'QtWebEngine/JMP flex-gap fallback must space Settings feature rows');
        assert.match(css09bFull, /html\.bfx-no-flex-gap \.bfx-dd-profiles > \* \+ \*/, 'Single-row flex .bfx-dd-profiles must have Chromium 83 flex-gap spacing');
        assert.doesNotMatch(css09bFull, /html\.bfx-no-flex-gap \.bfx-dd-tiles > \* \+ \*/, 'CSS grid .bfx-dd-tiles must not receive legacy flex margin stagger');
        assert.match(pairingCs, /function tryCloseQrTab\(\)/, 'Standalone TV QR approval page must auto-close tab after approval');
        assert.match(pairingCs, /var approved = false;[\s\S]*?if \(approved\)\s*\{\{[\s\S]*?tryCloseQrTab\(\);/, 'Standalone TV QR approval button must guard against duplicate POST after approval');
        assert.match(js03Full, /Device \(' \+ \(res\.code \|\| code\) \+ '\) unlocked! Closing this tab…[\s\S]*?tryCloseCurrentBrowserTab\(\);/, 'Redirected TV QR approval modal must attempt to auto-close tab after approval');

        // 8. Watch Party Guest Pass Overhaul (External auto-Guest account, no Who's Watching stall, smooth auto-join, 2h/post-movie lifecycle)
        const js07aFull = fs.readFileSync(path.join(jsDir, '07a-video-player-osd-core.js'), 'utf8');
        const js12SyncFull = fs.readFileSync(path.join(jsDir, '12c-watch-together-sync.js'), 'utf8');
        assert.match(js14aFull, /isGuestPassSession\(\)[\s\S]*?lockedGuestProf[\s\S]*?activateServerProfile\(lockedGuestProf, ''\)/, 'Gate lifecycle must auto-activate the locked Guest Pass profile instead of showing Who\'s Watching');
        assert.match(js05Full, /if \(isGuest && !state\.activatingProfileId && !state\.explicitPickerOpen && profiles\.length === 1\)/, 'Profile picker must auto-activate a single locked Guest Pass profile');
        assert.match(js03Full, /sessionStorage\.setItem\(PENDING_WATCHPARTY_KEY, JSON\.stringify\(\{[\s\S]*?roomId: wpRoomFromPass/, 'Guest Pass redemption must persist Watch Party room ID across reload');
        assert.match(js03Full, /fetchPublicConfig\(true\)/, 'Guest Pass redemption must force-refresh PublicConfig before reload');
        assert.match(js12cFull, /if \(!state\.configFresh \|\| !state\.activeProfile \|\| !state\.activeProfile\.accessToken \|\| isGateOpen\(\)\)/, 'Pending Watch Party join must wait for fresh server config before consuming storage');
        assert.match(js12SyncFull, /function isJellyfinWebReadyForWatchPartyPlay\(\)/, 'Watch Party sync engine must wait for Jellyfin Web readiness before auto-launching playback');
        assert.match(js07aFull, /ended:\s*function \(\) \{[\s\S]*?onWatchPartyVideoEvent\('ended', v\)/, 'Video player ended event must notify Watch Party sync engine');
        assert.match(js12SyncFull, /if \(evName === 'ended'\)[\s\S]*?sendWatchPartyCommand\('ended'/, 'Watch Party sync engine must report movie completion to server');
        assert.match(js12SyncFull, /pm && typeof pm\.stop === 'function'[\s\S]*?state\.explicitAuthPrompt = true;/, 'Ended Watch Party Guest Pass teardown must stop playbackManager and keep LAN guests on the ended screen');
        assert.match(js12cFull, /profileId: chosenProfId,[\s\S]*?durationHours: 2,/, 'Watch Party Guest Pass creation must default to external auto_guest and 2-hour idle lifetime');
        assert.match(js12Full, /value="auto_guest" selected/, 'Guest Passes modal must default to external auto_guest account when no Guest profile exists yet');
        assert.doesNotMatch(js12Full, /Create at least one non-Administrator household profile first/, 'Guest Passes modal must no longer block creation when no non-admin profile exists');

        // 9. Watch Party Guest Pass revocation, teardown & race hardening
        const wpCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.WatchParty.cs'), 'utf8');
        const gpCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.GuestPasses.cs'), 'utf8');
        const js12dFull = fs.readFileSync(path.join(jsDir, '12d-watch-together-ui.js'), 'utf8');
        assert.match(wpCtrlCs, /else if \(StreamFlixWatchPartyService\.IsRoomMovieCompleted\(room\.RoomId\)\)\s*\{\s*await RevokeWatchPartyGuestPassesAsync/, 'Guest Pass revocation after a command must be gated on server-side movie completion, not a raw "ended" action');
        assert.doesNotMatch(wpCtrlCs, /request\.Action\.Trim\(\), "ended"/, 'A rejected guest "ended" command must never revoke Watch Party Guest Passes');
        assert.match(wpCtrlCs, /var resolvedTicks = libItem\.RunTimeTicks is > 0 \? libItem\.RunTimeTicks : null;/, 'Watch Party runtime must derive strictly from server library metadata');
        assert.match(gpCtrlCs, /movieCompleted\s*\? BadRequest\(new \{ message = "Start the next title before creating a Watch Party Guest Pass\." \}\)/, 'CreateGuestPass must reject movie-completed Watch Party rooms');
        assert.equal((gpCtrlCs.match(/ResolveGuestPassWatchPartyRoom\(cleanWpRoom, out wpItemId, out wpItemName\)/g) || []).length, 2, 'CreateGuestPass must validate the room both before and under SyncLock');
        assert.ok((gpCtrlCs.match(/config\.Profiles\?\.ToArray\(\) \?\? Array\.Empty<StreamFlixProfileConfig>\(\)/g) || []).length >= 3, 'Guest profile helpers must snapshot config.Profiles');

        // 9b. Auto-guest gating, delegated-manager target rules, copy-on-write profile writers & scoping parity
        const profilesCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.Profiles.cs'), 'utf8');
        const avatarsCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.AvatarsAndPrefs.cs'), 'utf8');
        const clientApiCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.ClientApi.cs'), 'utf8');
        const mainCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.cs'), 'utf8');
        const compatPlaybackCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/JellyfinCompat.ClientApiAndPlayback.cs'), 'utf8');
        assert.match(gpCtrlCs, /if \(IsAutoGuestProfileRequest\(request\.ProfileId\)\)\s*\{[\s\S]{0,200}if \(!CanCallerUseAutoGuest\(config, caller\)\)[\s\S]{0,500}EnsureOrResolveAutoGuestProfileAsync\(config\)/, 'CreateGuestPass must reject unauthorized auto_guest requests before provisioning a Jellyfin user');
        assert.equal((gpCtrlCs.match(/ResolveGuestPassProfileOptions\(config, caller\)/g) || []).length, 2, 'List and Create Guest Pass responses must share one profile-options resolver');
        assert.match(gpCtrlCs, /defaultGuestProfileId,\s*canUseAutoGuest,\s*\}\);/, 'GET /StreamFlix/GuestPasses must return canUseAutoGuest');
        assert.match(gpCtrlCs, /canUseAutoGuest = nextCanUseAutoGuest,/, 'POST /StreamFlix/GuestPasses/Create must return canUseAutoGuest');
        assert.match(gpCtrlCs, /\|\| !string\.IsNullOrWhiteSpace\(targetProfile\.GoogleAccountEmail\)\)\s*\{\s*return false;\s*\}[\s\S]{0,200}return IsAutoProvisionedGuestProfile\(targetProfile\) \|\| !IsExternalUserProfile\(targetProfile\);/, 'Delegated managers must never bypass PIN/SSO locks on Guest-named profiles');
        assert.match(gpCtrlCs, /FindGuestPassManagerProfile[\s\S]{0,400}IsProfileLinkedToUserId\(p, uid\) && IsProfileAllowedGuestPassManager\(config, p\)/, 'Guest Pass target checks must resolve only an allowed manager profile');
        assert.match(gpCtrlCs, /if \(callerProfile == null\s*\|\| targetProfile == null/, 'Delegated target check must fail closed without a manager profile');
        assert.match(js12Full, /canUseAutoGuest && !hasDefaultGuest/, 'Guest Passes modal must only offer auto_guest when the server permits it');
        assert.match(js12Full, /canUseAutoGuest = Boolean\(res && res\.canUseAutoGuest\);/, 'Guest Passes modal must hydrate canUseAutoGuest from the list response');
        assert.match(js12cFull, /var source = guestProfileRules\.profiles \|\| \(isAdmin \? getProfiles\(\) : \[\]\);/, 'Watch Party Guest Pass picker must use server-scoped eligible profiles for non-admins');
        assert.match(js12cFull, /var profOpts = \(canAutoGuest\s*\?\s*'<option value="auto_guest"/, 'Watch Party Guest Pass picker must only render auto_guest when permitted');
        assert.doesNotMatch(profilesCs, /(GuestPassManagerProfileIds|GuestPasses|DeletedProfileIds)\??\.(RemoveAll|Remove|Add|Insert|Clear)\(/, 'Profile writers must replace shared config lists copy-on-write');
        assert.match(mainCtrlCs, /IsOwnProfileScopedJellyfinCaller\(PluginConfiguration config, CallerContext caller\) =>\s*caller\.Session != null[\s\S]{0,200}: !\(config\.BypassLoginGateOnLan && caller\.IsLocalLan\) && caller\.IsJellyfinAuthenticated && caller\.JellyfinUser != null;/, 'Own-profile scoping must cover raw non-admin Jellyfin tokens outside LAN bypass');
        assert.match(avatarsCs, /IsOwnProfileScopedJellyfinCaller\(config, caller\)\s*&& !IsProfileLinkedToUserId\(profile, ResolveScopedJellyfinUserId\(caller\)\)\)/, 'Profile avatar reads must scope raw non-admin Jellyfin tokens to their own profile');
        assert.match(compatPlaybackCs, /if \(enforceKidsSafeRatings && children\.Count == 0\)\s*\{\s*return null;/, 'Kids collection showcase must hide BoxSets with no kids-safe children');
        assert.match(clientApiCs, /var hasSharedHouseholdSession = caller != null[\s\S]{0,300}: config\.BypassLoginGateOnLan && caller\.IsLocalLan && !IsGateUnconfigured\(config\)\);/, 'Client API VerifyPin must honor LAN bypass household parity');
        assert.doesNotMatch(js12cFull, /\/StreamFlix\/Auth\/Logout/, 'Guest teardown must not call a non-existent logout route');
        assert.match(js12SyncFull, /function detachEndedWatchPartyCleanly\(notifyViewer, customMessage, opts\)[\s\S]*?if \(wpGuestScope \|\| options\.forceGuestTeardown\)[\s\S]*?apiBase\(\) \+ '\/Sessions\/Logout'[\s\S]*?keepalive: true[\s\S]*?'X-Emby-Token': guestTok[\s\S]*?if \(options\.skipEndedGate\)/, 'Guest teardown must revoke the Jellyfin token via /Sessions/Logout and support forced/gate-less teardown');
        const applyCfgSrc = js02Full.slice(js02Full.indexOf('    function applyConfigFromServerResponse'), js02Full.indexOf('        if (!resolvedAccess) {\n            clearAdminAuth();'));
        assert.ok(applyCfgSrc.indexOf('var prevWpScope') !== -1 && applyCfgSrc.indexOf('var prevWpScope') < applyCfgSrc.indexOf('state.config = {'), 'Guest scope must be captured before state.config is replaced');
        assert.match(applyCfgSrc, /if \(!cfg\.session\) \{\s*if \(hadGuestPassToken[\s\S]*?forceGuestTeardown: true[\s\S]*?clearHouseholdSession\(\);/, 'Expired Guest Pass on PublicConfig poll must force full teardown before clearing the session');
        const lostSrcGp = js02Full.slice(js02Full.indexOf('    function handleHouseholdSessionLost'), js02Full.indexOf('    // Copies server-authoritative'));
        assert.ok(lostSrcGp.indexOf('forceGuestTeardown: true') !== -1 && lostSrcGp.indexOf('forceGuestTeardown: true') < lostSrcGp.indexOf('clearHouseholdSession();'), 'Guest session loss must tear down before clearing the household session');
        assert.match(js05Full, /var wasGuest = isGuestPassSession\(\);[\s\S]*?forceGuestTeardown: wasGuest, skipEndedGate: true, skipServerLogout: true[\s\S]*?if \(wasGuest && openAccess\) \{\s*state\.explicitAuthPrompt = true;[\s\S]*?if \(wasGuest\) \{\s*renderGoogleAuthGate\(\);/, 'End Guest Session on LAN bypass must return to the Sign-In Gate, not the household picker');
        assert.match(js14aFull, /var seq = \+\+configFetchSeq;[\s\S]*?if \(seq !== configFetchSeq\) \{\s*return state\.config;/, 'Stale PublicConfig responses must not overwrite a newer forced refresh');
        assert.match(js08aFull, /positionSeconds: forcedStartPositionTicks > 0 \? \(forcedStartPositionTicks \/ 10000000\) : 0/, 'Lobby set_media must honor the forced start position');
        assert.match(js08aFull, /state\.googleUser\.guestPassWatchPartyItemId = updatedRoom\.itemId;[\s\S]*?saveJson\(GOOGLE_KEY, state\.googleUser\);/, 'Lobby pick must mirror the bound title onto the persisted guest session');
        assert.match(js08aFull, /if \(!isGateOpen\(\) && !isVideoPlayerActive\(\) && !\(liveRoom && liveRoom\.itemId\)/, 'Rejected Lobby pick must not stack the Watch Together modal over the Gate or player');
        assert.equal((js12dFull.match(/!isVideoPlayerActive\(\)[^\n]*&& !document\.getElementById\('bfx-wp-modal-root'\)\) \{\s*openWatchTogetherModal\(\{\}\);/g) || []).length, 2, 'Pending Watch Party auto-open must not stack duplicate modals');
        assert.match(js12dFull, /var switchTargetHtml = \(hasDifferentTarget && canControl && !guestTitleLocked\)/, 'Scoped Guest Passes must not see Switch Party once the title is locked');
        assert.match(js12dFull, /if \(leavingWpGuest\) \{[\s\S]*?m\.close\(\);\s*detachEndedWatchPartyCleanly\(false, 'You left the Watch Party\.', \{ forceGuestTeardown: true \}\);/, 'Scoped Guest Pass Leave must end the guest session instead of auto-rejoining');

        // 10. Full Books Library Support, Remote Subtitle Search & UI Polish / Bloat Removal
        {
            const compatCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/JellyfinCompat.cs'), 'utf8');
            const filterCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixStartupFilter.cs'), 'utf8');
            const js01aFull = fs.readFileSync(path.join(jsDir, '01a-core-state-and-storage.js'), 'utf8');
            const js01bFull = fs.readFileSync(path.join(jsDir, '01b-api-and-auth-transport.js'), 'utf8');
            const js07bFull = fs.readFileSync(path.join(jsDir, '07b-video-player-drawers-and-skip.js'), 'utf8');
            const js08bFull = fs.readFileSync(path.join(jsDir, '08b-search-and-hub-cards.js'), 'utf8');
            const js09aFull = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            const js09bFull = fs.readFileSync(path.join(jsDir, '09b-livetv-and-hub-render.js'), 'utf8');
            const js11Full = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const js11bFull = fs.readFileSync(path.join(jsDir, '11b-manage-media-tools.js'), 'utf8');
            const js14bFull = fs.readFileSync(path.join(jsDir, '14b-dpad-and-command-palette.js'), 'utf8');
            const css05Full = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
            const css06Full = fs.readFileSync(path.join(cssDir, '06-login-top10-and-detail-modal.css'), 'utf8');
            const css09aFull = fs.readFileSync(path.join(cssDir, '09a-kids-and-watch-together.css'), 'utf8');
            const cfgHtml = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');

            // 10a. Books support & Kids fail-closed gating
            assert.match(compatCs, /var totalBooksCount = enforceKidsSafeRatings \? 0 : SafeGetCount\(libraryManager, booksCountQuery\);/, 'HubBootstrap Books count must fail closed in Kids Mode');
            assert.match(compatCs, /if \(!enforceKidsSafeRatings && totalBooksCount > 0\)/, 'HubBootstrap Books query must fail closed in Kids Mode');
            assert.match(compatCs, /BaseItemKind\.Book/, 'HubBootstrap must query BaseItemKind.Book');
            assert.equal((js01bFull.match(/nav_books:/g) || []).length, 14, 'All 14 locales must define nav_books');
            assert.match(js08aFull, /function openBookReaderItem\(/, 'Book reader launch helper must exist');
            assert.match(js08bFull, /function getBookFormatLabel\(/, 'Book format badge helper must exist');
            assert.match(js09aFull, /if \(kidsOn && ct === 'books'\)/, 'Book libraries must stay hidden in Kids Mode');
            assert.match(js09aFull, /pills\.push\(\{ id: 'books', label: sfT\('nav_books'\), hide: !hasBooksTab \}\);/, 'Built-in Books nav pill must exist');
            assert.match(js09aFull, /d\.allBooks \|\| \[\]/, 'Interactive card binding must index d.allBooks');
            assert.match(js09bFull, /else if \(cat === 'books'\)/, 'Hub must render dedicated Books category view');
            assert.match(js09bFull, /data-mylist-filter="books"[\s\S]*?sfT\('nav_books'\)/, 'My List must support Books filter chip');
            assert.match(js11Full, /var isBookItem =[\s\S]*?playBtnInitialLabel = isBookItem[\s\S]*?'Continue Reading' : 'Read'/, 'Detail modal must customize layout for Books');
            assert.match(cfgHtml, /data-nav-builtin="books"/, 'Admin Console must include Books built-in nav toggle');

            // 10b. Remote Subtitle Search & security gating
            assert.match(filterCs, /IsSubtitleManagementRequest\(method, reqPath\)[\s\S]*?TryRejectRestrictedUserEndpointAsync\(context, "search or modify subtitles"\)/, 'StartupFilter must block Guest and Kids users from remote subtitle search/modification');
            assert.match(js11bFull, /function canManageSubtitlesForItem\(item, onPolicyLoaded\)/, 'Subtitle permission helper must exist');
            assert.match(js11bFull, /function openRemoteSubtitleSearchModal\(item, opts\)/, 'Remote Subtitle Search modal must exist');
            assert.match(js11bFull, /\/RemoteSearch\/Subtitles\//, 'Remote Subtitle Search must call Jellyfin RemoteSearch/Subtitles API');
            assert.match(js11bFull, /\/Videos\/' \+ encodeURIComponent\(itemId\) \+ '\/Subtitles\//, 'External subtitle delete must call Jellyfin DELETE /Videos/{id}/Subtitles/{idx}');
            assert.doesNotMatch(js11Full, /id="streamflix-modal-sub-search-btn"/, 'Detail modal track bar must not render an inline Find Subtitles button');
            assert.match(js11Full, /id="streamflix-modal-subtitles-btn"[\s\S]*?Search Subtitles/, 'Detail modal More menu must retain Search Subtitles');
            assert.match(css06Full, /\.bfx-sub-modal\s*\{/, 'Remote Subtitle Search modal CSS must exist');

            // 10c. UI polish & verified bloat removal + runtime formatter checks
            assert.doesNotMatch(js01aFull, /\bheroPaused\b|\bnotificationsLoadedForUser\b|\bnotificationsLoading\b/, 'Dead state properties must stay removed');
            assert.doesNotMatch(js01bFull, /\bnew_badge:|\bquick_jump:/, 'Unused i18n keys must stay removed');
            assert.match(js14bFull, /function openShortcutsGuideModal\(\)[\s\S]*?openModal\([\s\S]*?onClose:[\s\S]*?document\.removeEventListener\('keydown', onQuestionKey\)/, 'Shortcuts Guide modal must use openModal to prevent keydown listener leaks');
            assert.match(js14bFull, /function openCommandPaletteModal\(\)[\s\S]*?openModal\([\s\S]*?onClose:[\s\S]*?document\.removeEventListener\('keydown', onPaletteKey, true\)/, 'Command Palette modal must use openModal to prevent keydown listener leaks');
            assert.match(css09aFull, /#streamflix-account-dropdown \.bfx-dd-tile-label\s*\{[\s\S]*?overflow:\s*hidden !important;[\s\S]*?text-overflow:\s*ellipsis !important;/, 'Account menu quick tile labels must clip cleanly with ellipsis');
            assert.match(css05Full, /\.streamflix-detail-close:focus-visible/, 'Desktop :focus-visible outline rules must cover interactive StreamFlix controls');

            // 10d. Book reader dispatch, mid-playback subtitle tracks, Kids Books fail-closed, hover preview & palette Books
            const js07aFull = fs.readFileSync(path.join(jsDir, '07a-video-player-osd-core.js'), 'utf8');
            const js10Full = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
            const js12bFull = fs.readFileSync(path.join(jsDir, '12b-kids-mode.js'), 'utf8');
            assert.match(js08aFull, /var mediaTypeAttr = itemType === 'Book'\s*\? 'Book'/, 'Shortcut dispatch must tag Books with data-mediatype="Book"');
            assert.match(js08aFull, /function openBookReaderItem\([\s\S]*?if \(tryInPlaceJellyfinShortcutPlay\(id, [^\n]*\)\) \{\s*return;\s*\}[\s\S]*?var pm = /, 'Book reader must dispatch through Jellyfin shortcuts before playbackManager/details fallbacks');
            assert.match(js11bFull, /opts\.onSubtitleDeleted\(safeIdx\)/, 'Subtitle modal must notify callers about deleted external subtitles');
            assert.match(js09aFull, /IncludeItemTypes=Movie,Series' \+ \(allowBooks \? ',Book' : ''\)/, 'Browse filters must include Books outside Kids Mode');
            assert.match(js09aFull, /state\.browseFilter\.items = filterItemsForKidsMode\(/, 'Browse filter results must pass through the Kids filter');
            assert.match(js10Full, /item\.Type === 'Book'\s*\|\| item\.Type === 'Audio' \|\| item\.Type === 'AudioBook'[^\n]*resolveItemTrailerDescriptor/, 'Hover preview must never resolve trailers for Books or audio');
            assert.match(js10Full, /isBook \? \(inProgress \? 'Continue Reading' : 'Read'\)/, 'Hover preview CTA must use reading labels for Books');
            assert.match(js14bFull, /!isKidsProfileActive\(\) && state\.hubData && state\.hubData\.allBooks/, 'Command Palette must search local Books outside Kids Mode');
            assert.match(js14bFull, /it\.Type === 'Book' \? 'Book' : 'Movie'/, 'Command Palette must label Books as Book');
            assert.match(js14bFull, /if \(!m\.isClosed\(\)\) \{ renderList\(\); \}/, 'Command Palette async results must not render into a closed modal');

            const kidsFilterStart = js12bFull.indexOf('    function filterItemsForKidsMode(');
            const kidsFilterEnd = js12bFull.indexOf('\n    function itemMatchesKidsWorld(', kidsFilterStart);
            const kidsCtx = vm.createContext({ kidsOn: true });
            vm.runInContext('function isKidsProfileActive() { return kidsOn; }\n' + js12bFull.slice(kidsFilterStart, kidsFilterEnd), kidsCtx);
            const kidsPool = [{ Type: 'Book', Name: 'Dune' }, { Type: 'Movie', OfficialRating: 'G' }, { Type: 'Movie', OfficialRating: 'R' }];
            const kidsKept = kidsCtx.filterItemsForKidsMode(kidsPool);
            assert.equal(kidsKept.length, 1, 'Kids filter must reject Books and adult ratings');
            assert.equal(kidsKept[0].Type, 'Movie');
            kidsCtx.kidsOn = false;
            assert.equal(kidsCtx.filterItemsForKidsMode(kidsPool).length, 3, 'Non-Kids profiles must keep Books');

            const fmtCtx = vm.createContext({});
            const fmtSliceStart = js01aFull.indexOf('    function formatClockSeconds(');
            const fmtSliceEnd = js01aFull.indexOf('\n    var SVG_NS =', fmtSliceStart);
            vm.runInContext(js01aFull.slice(fmtSliceStart, fmtSliceEnd), fmtCtx);
            assert.equal(fmtCtx.formatClockSeconds(65, false), '1:05');
            assert.equal(fmtCtx.formatClockSeconds(3661, true), '1:01:01');
            assert.equal(fmtCtx.formatDurationMinutes(120), '2h', 'Exact hours must not leave trailing whitespace');
            assert.equal(fmtCtx.formatDurationMinutes(125), '2h 5m');
            assert.equal(fmtCtx.formatDurationMinutes(42), '42m');
        }

        // 11. CodeQL remediation & security/stability hardening
        {
            const js01bFull = fs.readFileSync(path.join(jsDir, '01b-api-and-auth-transport.js'), 'utf8');
            const js04Full = fs.readFileSync(path.join(jsDir, '04-modals-and-signin-gate.js'), 'utf8');
            const js09cFull = fs.readFileSync(path.join(jsDir, '09c-hero-billboard-and-trailers.js'), 'utf8');
            const js10Full = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
            const js11Full = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const js12cSync = fs.readFileSync(path.join(jsDir, '12c-watch-together-sync.js'), 'utf8');
            const js14aBoot = fs.readFileSync(path.join(jsDir, '14a-bootstrap-and-lifecycle.js'), 'utf8');
            const cfg04Js = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/04-wizard-proxy-and-save.js'), 'utf8');
            const authCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.Auth.cs'), 'utf8');
            const oidcCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.OidcAndRelay.cs'), 'utf8');
            const wpCtrlCs2 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.WatchParty.cs'), 'utf8');
            const profCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.Profiles.cs'), 'utf8');
            const clientApiCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.ClientApi.cs'), 'utf8');
            const seerrReqCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixSeerrService.Requests.cs'), 'utf8');
            const seerrTrCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixSeerrService.Transport.cs'), 'utf8');
            const trailersCtrlCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.Trailers.cs'), 'utf8');

            // CodeQL js/xss-through-dom: no DOM attribute read into apiBase / BootGuard; strict subpath normalization
            assert.doesNotMatch(js01bFull, /getAttribute\(['"]data-sf-base['"]\)/, 'Client JS must not read DOM data-sf-base into apiBase()');
            assert.doesNotMatch(authCtrlCs, /getAttribute\(['"]data-sf-base['"]\)/, 'BootGuard must not read DOM data-sf-base');
            assert.match(authCtrlCs, /window\.__SF_BASE_PREFIX__ = SERVER_BASE;/, 'BootGuard must expose server-resolved subpath prefix');
            const normStart = js01bFull.indexOf('    function normalizeSafeSubpathPrefix(');
            const normEnd = js01bFull.indexOf('\n    function resolveDetectedSubpathPrefix(', normStart);
            const normCtx = vm.createContext({});
            vm.runInContext(js01bFull.slice(normStart, normEnd), normCtx);
            assert.equal(normCtx.normalizeSafeSubpathPrefix('/jellyfin/'), '/jellyfin');
            assert.equal(normCtx.normalizeSafeSubpathPrefix('/media/jf'), '/media/jf');
            assert.equal(normCtx.normalizeSafeSubpathPrefix('/../evil'), '');
            assert.equal(normCtx.normalizeSafeSubpathPrefix('/a?b=1'), '');
            assert.equal(normCtx.normalizeSafeSubpathPrefix('/a<script>'), '');

            // CodeQL cs/user-controlled-bypass & Seerr TLS downgrade guard
            assert.doesNotMatch(seerrReqCs, /\bResolveApiAuthContextAsync\b/, 'Seerr outbound header resolver must not use misleading Auth method name');
            assert.match(seerrTrCs, /initialWasHttps && !string\.Equals\(nextUri\.Scheme, Uri\.UriSchemeHttps/, 'Seerr redirects must reject HTTPS-to-HTTP TLS downgrade');

            // Security hardening assertions
            assert.match(authCtrlCs, /AdminRecoveryLogin[\s\S]*?config\.AdminFallbackLanOnly && !isUnconfiguredGate && !isLocalLan[\s\S]*?var lockKey = "adm\|"/, 'AdminRecoveryLogin must honor AdminFallbackLanOnly and share adm| lockout keys');
            assert.match(oidcCtrlCs, /StartOidcSignIn[\s\S]*?oidc_begin\|[\s\S]*?TryConsumeRateWindow/, 'GET Oidc/Start must enforce rate limiting');
            assert.match(wpCtrlCs2, /DeleteWatchParty[\s\S]*?ValidateWatchPartyAccess[\s\S]*?GetRoomSnapshot[\s\S]*?IsWatchPartyRoomVisibleToCaller/, 'DeleteWatchParty must enforce ValidateWatchPartyAccess and room visibility before deleting');
            assert.match(wpCtrlCs2, /GetWatchPartyState[\s\S]*?GetRoomSnapshot\(roomId\)[\s\S]*?IsWatchPartyRoomVisibleToCaller[\s\S]*?WaitForRoomStateAsync/, 'GetWatchPartyState must verify room visibility before inserting participants');
            assert.match(profCtrlCs, /VerifyPin[\s\S]*?CanCallerActivateProfile\(/, 'Profiles/VerifyPin must enforce CanCallerActivateProfile');
            assert.match(clientApiCs, /VerifyClientApiProfilePin[\s\S]*?IsNonAdminJellyfinAuthKind[\s\S]*?CanCallerActivateProfile\(/, 'Client API VerifyPin must enforce household scoping and CanCallerActivateProfile');
            assert.match(clientApiCs, /UpdateClientApiMyPreferences[\s\S]*?if \(profile\.IsKids\)/, 'Client API preferences update must block Kids profiles');
            assert.match(profCtrlCs, /DeleteProfileAvatarBytes\(deletedProfileId\)/, 'DeleteProfile must remove orphaned avatar bytes from disk');

            // Stability & postMessage origin assertions
            assert.match(cfg04Js, /streamflixApi\('POST', 'Profiles\/Save'/, 'Setup Wizard must post Kids profile to Profiles/Save');
            assert.doesNotMatch(cfg04Js, /streamflixApi\('POST', 'Profiles'/, 'Setup Wizard must not call non-existent POST Profiles route');
            assert.match(js12cSync, /timeoutMs: waitMs \+ 10000/, 'Watch Party long-poll must override default 12s apiFetch timeout');
            assert.match(js12cSync, /wpSync\.pollTimer = setTimeout\(/, 'Watch Party long-poll must track pollTimer for clean cancellation');
            assert.match(js12cSync, /wpSync\.loopEpoch !== myEpoch/, 'Watch Party long-poll must guard against duplicate loops via loopEpoch');
            assert.match(js04Full, /backdrop\.__bfxClose = close;/, 'openModal must expose __bfxClose for leak-free bulk teardown');
            assert.match(js12cSync, /typeof mEl\.__bfxClose === 'function'/, 'Watch Party detach must invoke __bfxClose to clean keydown listeners');
            assert.match(js14aBoot, /var isSameActiveProfile = function \(\)[\s\S]*?state\.activeProfile\.accessToken === token/, 'Boot session verification must guard against concurrent profile switches');
            assert.match(js09cFull, /function getYouTubeRelayExpectedOrigin\(\)/, 'YouTube relay messaging must derive expected origin');
            assert.match(js10Full, /ev\.origin !== expectedOrigin/, 'Hover preview message handler must check ev.origin');
            assert.match(js11Full, /ev\.origin !== expectedOrigin/, 'Detail modal trailer message handler must check ev.origin');
            assert.match(trailersCtrlCs, /ev\.origin !== YT_ORIGIN/, 'YouTube relay embed must verify YouTube message origin');
        }

        // 12. Nav Bar Ordering, Books Polish & Focused UI / Preset / Legacy WebView Polish
        {
            const cfgHtml = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');
            const cfgJs02 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/02-profiles-and-devices.js'), 'utf8');
            const cfgJs04 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/04-wizard-proxy-and-save.js'), 'utf8');
            const ctrlMain = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.cs'), 'utf8');
            const js08a = fs.readFileSync(path.join(jsDir, '08a-playback-and-hub-data.js'), 'utf8');
            const js08b = fs.readFileSync(path.join(jsDir, '08b-search-and-hub-cards.js'), 'utf8');
            const js09a = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            const js09b = fs.readFileSync(path.join(jsDir, '09b-livetv-and-hub-render.js'), 'utf8');
            const js10 = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
            const js11 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const js11b = fs.readFileSync(path.join(jsDir, '11b-manage-media-tools.js'), 'utf8');
            const js12 = fs.readFileSync(path.join(jsDir, '12-guest-passes-seerr-and-devices.js'), 'utf8');
            const js12d = fs.readFileSync(path.join(jsDir, '12d-watch-together-ui.js'), 'utf8');
            const js14b = fs.readFileSync(path.join(jsDir, '14b-dpad-and-command-palette.js'), 'utf8');
            const css01 = fs.readFileSync(path.join(cssDir, '01-base-and-native-detail.css'), 'utf8');
            const css03a = fs.readFileSync(path.join(cssDir, '03a-header-and-account-menu.css'), 'utf8');
            const css03b = fs.readFileSync(path.join(cssDir, '03b-hub-browser-and-search.css'), 'utf8');
            const css04 = fs.readFileSync(path.join(cssDir, '04-hover-preview-and-player-osd.css'), 'utf8');
            const css05 = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
            const css06 = fs.readFileSync(path.join(cssDir, '06-login-top10-and-detail-modal.css'), 'utf8');
            const css09b = fs.readFileSync(path.join(cssDir, '09b-livetv-fallbacks-and-safeguards.css'), 'utf8');
            const allWebCss = fs.readdirSync(cssDir)
                .filter((f) => f.endsWith('.css'))
                .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
                .join('\n');

            // 12a. Nav bar item reordering (C#, Admin Console, Per-Profile Modal)
            assert.match(ctrlMain, /NormalizeNavOrderIds\(/, 'Server must validate and normalize NavOrder tokens');
            assert.match(ctrlMain, /FilterNavOrderForPublicScope\(config\.NavOrder, allowLibraries: hasAccess, allowDiscover: hasAccess && seerrEnabled && config\.EnableSeerrDiscover\)/, 'PublicConfig navOrder must strip library GUIDs and discover when caller lacks access or Seerr Discover is disabled');
            assert.match(cfgHtml, /id="StreamFlixNavOrderBar"/, 'Admin Console must render live Navigation bar order strip');
            assert.match(cfgJs02, /function renderNavOrderPreview\(/, 'Admin Console must wire live NavOrder preview and reordering');
            assert.match(cfgJs04, /navOrder:\s*getNavOrderForSave\(\)/, 'Admin Console save payload must include navOrder');
            assert.match(js09a, /id="bfx-prof-nav-order-strip"/, 'Per-profile Appearance modal must expose top-bar nav order strip');
            assert.match(js09a, /navOrder:\s*nextNavOrder/, 'Per-profile UI preference sync must submit custom navOrder');

            // 12b. P0 Visual Presets, Accent Variables, Mobile Subtitles/Tracks, Library Browser & Continue Reading fixes
            assert.equal((css01.match(/data-bfx-preset="(?:oled|glass|midnight)"\] \.streamflix-modal,[\s\S]{0,360}?background-image:\s*none !important;/g) || []).length, 3, 'OLED, Glass & Midnight presets must clear .streamflix-modal gradient background-image');
            assert.doesNotMatch(allWebCss, /--streamflix-accent\b/, 'Undefined --streamflix-accent CSS variable must not exist in Web/css');
            assert.doesNotMatch(css04, /:hover:not\(:focus-visible\)/, 'Hover preview overlay suppression must not use Chromium-83-incompatible :hover:not(:focus-visible)');
            assert.match(css06, /@media \(max-width: 640px\)[\s\S]*?\.bfx-sub-lang-wrap\s*\{\s*flex:\s*0 0 auto;/, 'Subtitle Search language picker must reset flex-basis on mobile column layout');
            assert.match(js09a, /var stWrap = document\.getElementById\('bfx-lb-studio-wrap'\);/, 'Library Browser must toggle display on #bfx-lb-studio-wrap');
            assert.match(js08a, /var listKey = isBookItem \? 'resumeBookItems' : 'resumeItems';/, 'Continue Reading removal and undo must target resumeBookItems for Books');

            // 12c. Books Polish (cards, hub filters, search tab, hover preview, detail cover showcase, command palette)
            assert.match(js08b, /class="bfx-book-fmt-pill"/, 'Book cards must show corner format badge pill');
            assert.match(js08b, /id:\s*'book',\s*label:\s*'Books'/, 'Search page must include Books filter tab');
            assert.match(js08b, /icon\(isBook \? 'book' : 'play'\)/, 'Card quick actions must use book icon and Read label for Books');
            assert.match(js09b, /data-books-filter="reading"/, 'Books hub must expose reading-status filter pills');
            assert.match(js10, /is-book-preview/, 'Book hover preview must use ambient blurred cover stage when no widescreen backdrop exists');
            assert.match(js11, /is-book-detail/, 'Book detail modal must use portrait cover showcase when no widescreen backdrop exists');
            assert.match(js14b, /closeLibraryBrowser\(true\)/, 'Command Palette category navigation must exit any active Library Browser');
            assert.match(css03a, /\.bfx-book-fmt-pill\b/, 'Book format badge styles must be defined');

            // 12d. Subtitles, Guest Passes, Watch Party & Home Row polish
            assert.match(js11b, /data-sub-retry="1"/, 'Remote Subtitle Search error state must provide inline Retry action');
            assert.match(js11b, /pendingDeleteTimer = setTimeout/, '2-tap external subtitle delete confirm must auto-reset on timeout');
            assert.match(js12, /class="bfx-gp-disabled-hint"/, 'Guest Pass form must explain why creation is disabled for restricted managers');
            assert.match(js12d, /bfx-wp-guest-card is-unavailable/, 'Watch Party must show unavailable note when a restricted manager has no eligible guest profiles');
            assert.doesNotMatch(css09b, /\.bfx-home-rows-cust-list\s*\{[^}]*max-height:\s*260px/, 'Home screen row customizer must not trap scrolling in a nested 260px box');
            assert.match(css03b, /\.bfx-nav-preview-pill\.is-pinned\b/, 'Per-profile top-bar order preview styles must be present');

            // 12e. Nav order scoping, admin preview parity, modal defaults & Books edge cases
            const ctrlClientApi = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.ClientApi.cs'), 'utf8');
            assert.match(ctrlClientApi, /BuildEffectiveClientPreferencesDto\(config, p, allowLibraries: exposeLinkScope\)/, 'Client API profile list must scope navOrder library tokens to callers allowed to see link scope');
            assert.match(ctrlClientApi, /FilterNavOrderForPublicScope\([\s\S]{0,160}?allowLibraries\)/, 'Client API navOrder must filter lib:<guid> tokens via FilterNavOrderForPublicScope');
            assert.match(ctrlClientApi, /p\?\.IsKids == true\)\s*\{\s*navOrder\.RemoveAll\(id => id == "books" \|\| id == "music" \|\| id == "photos" \|\| id == "livetv"\)/, 'Client API navOrder must strip books/music/photos/livetv for Kids profiles');
            assert.match(cfgJs02, /if \(!heroLibrariesLoaded\) \{\s*return navOrderCustomized \? currentNavOrder\.slice\(0, 64\) : \[\];/, 'Admin nav order save must not wipe lib:<guid> order before libraries load');
            assert.match(cfgJs02, /!heroLibrariesLoaded && currentNavOrder\.some\(function \(tok\) \{ return tok\.indexOf\('lib:'\) === 0; \}\)/, 'Admin nav order default check must treat unloaded lib tokens as customized');
            assert.doesNotMatch(cfgJs02, /if \(isAdminNavOrderDefault\(\)\) \{\s*return \[\];\s*\}/, 'Duplicate dead isAdminNavOrderDefault save branch must be removed');
            assert.match(cfgJs02, /=== 'boxsets' \? 'collections' : ''/, 'Admin built-in library matching must mirror Web client boxsets handling');
            assert.match(cfgJs02, /: !\(nameKind && !hiddenMap\[nameKind\]\)/, 'Admin nav preview default must keep built-ins and hide duplicate-named libraries like the Web client');
            assert.match(js09a, /function isMoviesBeforeSeriesInHomeOrder\(d, eligibleViews\)/, 'Movies-before-Shows ordering must be shared between nav pills and the customize modal');
            assert.match(js09a, /var buildDefaultModalNavOrder = function \(\) \{[\s\S]{0,700}?isMoviesBeforeSeriesInHomeOrder\([\s\S]{0,900}?cfg\.navOrder/, 'Customize modal default order must honor orderedViews and server navOrder');
            assert.match(js09a, /\? profPrefs\.order\s*: defaultModalNavOrder;/, 'Customize modal must seed the draft order from the effective server default');
            assert.match(js09a, /var nextNavOrder = isDraftNavOrderCustom\(\) \? draftNavOrder\.slice\(0, 64\) : \[\];/, 'Customize modal must save [] when the draft equals the server default');
            assert.match(js09a, /libraryIds: showLibsInNav \? nextLibs : \(profPrefs && Array\.isArray\(profPrefs\.libraryIds\) \? profPrefs\.libraryIds : undefined\)/, 'Local nav prefs must preserve library IDs when libraries are hidden from nav');
            assert.match(js09a, /d\.allSeries \|\| \[\], !isKids \? \(d\.allBooks \|\| \[\]\) : \[\]/, 'Surprise Me fallback pool must include Books outside Kids Mode');
            assert.match(js09a, /cat === 'books' && !isKids &&/, 'Surprise Me Books category must be blocked for Kids profiles');
            assert.match(js08a, /isBookItem \? \['allBooks', 'recentBooks', 'favoriteItems'\]/, 'Continue Reading removal must sync progress on all Books hub copies');
            assert.match(js08a, /forEachSiblingCopy\(clearItemProgress\);[\s\S]*?forEachSiblingCopy\(restoreProgress\);/, 'Continue Reading removal and undo must update sibling hub copies');
            assert.match(js10, /useBookCoverStage \? getItemPosterUrl\(item, 420\) : getItemBackdropUrl\(item, 780\);/, 'Book hover preview must not fall back to a guaranteed-404 backdrop URL');
            assert.match(js11, /\(isBookItem && !bookHasWidescreenBackdrop\) \? '' : safeCssUrl\(getItemBackdropUrl\(item, 1600\)\)/, 'Book detail modal must not request a backdrop when none exists');
            assert.match(js11, /heroBanner && betterBg && !useBookCoverHero/, 'Enriched detail must not overwrite the Book cover showcase hero');
            assert.match(css06, /\.bfx-detail-book-cover-wrap \{[^}]*height: 243px;/, 'Book cover wrap must set an explicit height for Chromium < 88');
            assert.match(css06, /@media \(max-width: 640px\)[\s\S]*?width: 132px;\s*height: 198px;/, 'Mobile Book cover wrap must set an explicit height for Chromium < 88');
            assert.match(css06, /html\.bfx-no-flex-gap \.streamflix-detail-hero\.is-book-detail \.bfx-detail-book-cover-wrap \{\s*margin-left: 24px;/, 'Book detail hero must provide a flex-gap margin fallback');

            // 12f. Native Jellyfin Admin Dashboard Redesign, Kill-Switch & Third-Party Plugin Isolation
            const css08cPath = path.join(cssDir, '08c-admin-dashboard-theme.css');
            assert.ok(fs.existsSync(css08cPath), 'Dedicated 08c-admin-dashboard-theme.css stylesheet must exist');
            const css08c = fs.readFileSync(css08cPath, 'utf8');
            const idx08c = cssFiles.indexOf('08c-admin-dashboard-theme.css');
            const idx09b = cssFiles.indexOf('09b-livetv-fallbacks-and-safeguards.css');
            assert.ok(idx08c >= 0 && idx08c < idx09b, '08c-admin-dashboard-theme.css must load before 09b video transparency safeguards');
            assert.doesNotMatch(css08c, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '08c must never combine :hover and :focus-visible in one selector list');
            assert.doesNotMatch(css08c, /:hover:not\(:focus-visible\)|:has\(|--streamflix-accent\b/, '08c must stay Chromium-83/JMP safe and use --bfx-accent');
            assert.match(css08c, /html:not\(\.bfx-in-video\):not\(\.transparentDocument\):not\(\.backgroundContainer-transparent\):not\(\.bfx-native-exo-playing\) body\.bfx-active\.bfx-dashboard-theme:not\(\.streamflix-in-video-player\):not\(\.bfx-native-exo-playing\)/, '08c canvas background must include full video playback transparency exclusions');
            assert.match(css08c, /html\.bfx-no-flex-gap body\.bfx-active\.bfx-dashboard-theme:not\(\.bfx-dashboard-plugin-page\) \.bfx-dash-qb-actions/, '08c Quick Bar must include Chromium 83 flex-gap fallback');
            for (const preset of ['oled', 'glass', 'midnight']) {
                assert.match(css08c, new RegExp(`body\\.bfx-active\\.bfx-dashboard-theme\\[data-bfx-dash-preset="${preset}"\\]`), `08c must define tokens for data-bfx-dash-preset="${preset}"`);
            }
            for (const sel of css08c.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) || []) {
                const trimmed = sel.trim();
                if (trimmed.startsWith('@')) continue;
                for (const part of splitTopLevel(trimmed)) {
                    assert.match(part, /body\.bfx-active\.bfx-dashboard-theme\b/, `Every selector in 08c must be scoped under body.bfx-active.bfx-dashboard-theme (found: ${part})`);
                }
            }
            for (const innerToken of ['.paperList', '.MuiOutlinedInput-root', '.MuiTableContainer-root', '.MuiDialog-paper', '.MuiSwitch-switchBase', 'form > .verticalSection:not(.hide)', '.bfx-dash-quickbar']) {
                assert.ok(css08c.includes(`:not(.bfx-dashboard-plugin-page) ${innerToken}`) || css08c.includes(`:not(.bfx-dashboard-plugin-page) .MuiDialog-root ${innerToken}`),
                    `Inner admin rule ${innerToken} must exclude .bfx-dashboard-plugin-page so third-party plugins stay untouched`);
            }
            const pluginCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Plugin.cs'), 'utf8');
            const cfgCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/PluginConfiguration.cs'), 'utf8');
            const dtosCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixDtos.cs'), 'utf8');
            const hubCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.HubBootstrap.cs'), 'utf8');
            const cfgJs03 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/03-diagnostics-and-config.js'), 'utf8');
            const js01b = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/01b-api-and-auth-transport.js'), 'utf8');
            const js06a = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/06a-header-brand-and-account-menu.js'), 'utf8');
            assert.match(cfgCs, /EnableDashboardTheme = true;/, 'PluginConfiguration must default EnableDashboardTheme = true');
            assert.match(pluginCs, /EnableDashboardTheme = BoolVal\(root, nameof\(PluginConfiguration\.EnableDashboardTheme\), true\)/, 'Plugin XML fallback must parse EnableDashboardTheme');
            assert.match(dtosCs, /public bool\? EnableDashboardTheme \{ get; set; \}/, 'DTOs must expose nullable EnableDashboardTheme so omitted payloads never disable it');
            assert.match(ctrlMain, /enableDashboardTheme = config\.EnableDashboardTheme,/, 'Controller must expose enableDashboardTheme in PublicConfig and AdminConfig');
            assert.match(hubCs, /if \(request\.EnableDashboardTheme\.HasValue\)/, 'Backup import must restore EnableDashboardTheme');
            assert.match(cfgHtml, /id="EnableDashboardTheme"[^>]*type="checkbox"/, 'Admin Console must expose #EnableDashboardTheme kill-switch checkbox');
            assert.match(cfgJs03, /'#EnableDashboardTheme'/, 'Admin Console JS must bind #EnableDashboardTheme');
            assert.match(cfgJs04, /enableDashboardTheme:/, 'Admin Console save payload must include enableDashboardTheme');

            // VM verification of route classification, third-party plugin isolation, kill-switch, video guard & non-destructive Quick Bar
            const adminRouteFnSrc = (js01b.match(/function isAdminRouteHash\(includeEmbedded, hashStr\) \{[\s\S]*?\n    \}/) || [])[0];
            const dashSyncFnSrc = (js06a.match(/function isAdminConfigRoute\(\) \{[\s\S]*?function syncDashboardThemeClasses\(overridePreset\) \{[\s\S]*?\n    \}/) || [])[0];
            assert.ok(adminRouteFnSrc && dashSyncFnSrc, 'Dashboard route and theme-class helpers must be present in 01b and 06a');
            const makeDashCtx = ({ hash = '#/home', enableDashboardTheme = true, embeddedAdminModalOpen = false, videoActive = false, pluginDisabled = false, hasPluginDom = false, hasDashboardDoc = false, preset = 'oled', mainHost = false } = {}) => {
                const classes = new Set(hasDashboardDoc ? ['dashboardDocument'] : []);
                const attrs = {};
                const hostChildren = [];
                const spacer = { classList: { contains: (c) => c === 'MuiToolbar-root' } };
                if (mainHost) hostChildren.push(spacer);
                const hostEl = {
                    tagName: mainHost ? 'MAIN' : 'DIV',
                    get firstChild() { return hostChildren[0] || null; },
                    get firstElementChild() { return hostChildren[0] || null; },
                    insertBefore: (n, ref) => {
                        const idx = ref ? hostChildren.indexOf(ref) : -1;
                        hostChildren.splice(idx >= 0 ? idx : hostChildren.length, 0, n);
                        n.parentNode = hostEl;
                    },
                    removeChild: (n) => { const idx = hostChildren.indexOf(n); if (idx >= 0) hostChildren.splice(idx, 1); n.parentNode = null; },
                };
                spacer.parentNode = hostEl;
                Object.defineProperty(spacer, 'nextSibling', { get: () => hostChildren[hostChildren.indexOf(spacer) + 1] || null });
                const nodesById = {};
                const ctx = vm.createContext({
                    state: { pluginDisabled, embeddedAdminModalOpen, config: { enableDashboardTheme } },
                    isVideoPlayerActive: () => videoActive,
                    getBrandLogoText: () => 'STREAMFLIX',
                    getEffectiveVisualPrefs: () => ({ preset }),
                    escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
                    window: { location: { hash } },
                    document: {
                        body: {
                            classList: {
                                contains: (c) => classes.has(c),
                                toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); return classes.has(c); },
                            },
                            getAttribute: (k) => (k in attrs ? attrs[k] : null),
                            setAttribute: (k, v) => { attrs[k] = String(v); },
                            removeAttribute: (k) => { delete attrs[k]; },
                        },
                        getElementById: (id) => nodesById[id] || null,
                        createElement: () => {
                            const elAttrs = {};
                            return {
                                set id(v) { this._id = v; nodesById[v] = this; },
                                get id() { return this._id; },
                                setAttribute: (k, v) => { elAttrs[k] = String(v); },
                                getAttribute: (k) => elAttrs[k] || null,
                                addEventListener: () => {},
                            };
                        },
                        querySelector: (sel) => {
                            if (sel.includes('pluginConfigurationPage')) return hasPluginDom ? {} : null;
                            if (mainHost) return sel === 'main' ? hostEl : null;
                            if (sel.includes('#dashboardPage') || sel.includes('main')) return hostEl;
                            return null;
                        },
                        querySelectorAll: () => [
                            { getAttribute: () => '#/dashboard/users', click: () => {} },
                            { getAttribute: () => '#/dashboard/libraries', click: () => {} },
                        ],
                    },
                });
                vm.runInContext(`${adminRouteFnSrc}\n${dashSyncFnSrc}`, ctx);
                const sync = (nextHash, overridePreset) => {
                    if (nextHash) ctx.window.location.hash = nextHash;
                    const res = vm.runInContext('({ isHash: isAdminRouteHash(), isCfg: isAdminConfigRoute(), isPlugin: isPluginConfigurationRoute() })', ctx);
                    res.themeOn = ctx.syncDashboardThemeClasses(overridePreset);
                    const bar = nodesById['bfx-dash-quickbar'];
                    return { ...res, classes: [...classes], dashPreset: attrs['data-bfx-dash-preset'] || null, quickBarMounted: Boolean(bar && hostChildren.includes(bar)), barHtml: (bar && bar.innerHTML) || '', hostChildren, spacer };
                };
                return { ctx, sync };
            };
            const probeDash = (opts = {}) => makeDashCtx(opts).sync();
            const overviewRes = probeDash({ hash: '#/dashboard' });
            assert.equal(overviewRes.themeOn, true, '#/dashboard must enable bfx-dashboard-theme');
            assert.equal(overviewRes.quickBarMounted, true, '#/dashboard overview must mount non-destructive Quick Bar');
            for (const h of ['#/dashboard/users', '#/dashboard/libraries', '#/encodingsettings', '#/scheduledtasks', '#/installedplugins', '#/library', '#/serveractivity.html', '#/device.html?id=1', '#/dlnasettings.html', '#/dlnaprofiles.html', '#/dlnaprofile.html?id=1', '#/cinemamodeconfiguration.html', '#/metadata']) {
                const r = probeDash({ hash: h });
                assert.equal(r.isHash, true, `${h} must be recognized by isAdminRouteHash() so admin auth applies`);
                assert.equal(r.themeOn, true, `${h} must enable bfx-dashboard-theme`);
                assert.equal(r.classes.includes('bfx-dashboard-plugin-page'), false, `${h} must not be marked as a plugin config page`);
                assert.equal(r.quickBarMounted, false, `Subpage ${h} must not mount Overview Quick Bar`);
            }
            for (const h of ['#/configurationpage?name=StreamFlix', '#/configurationpage?name=IntroSkipper']) {
                const r = probeDash({ hash: h });
                assert.equal(r.themeOn, true, `${h} must enable outer shell theme`);
                assert.equal(r.classes.includes('bfx-dashboard-plugin-page'), true, `${h} must mark bfx-dashboard-plugin-page to protect plugin forms`);
                assert.equal(r.quickBarMounted, false, `Plugin page ${h} must never mount Overview Quick Bar`);
            }
            for (const h of ['#/home', '#/livetv?tab=0', '#/userprofile', '#/movies', '#/details?id=1', '#/logout']) {
                const r = probeDash({ hash: h });
                assert.equal(r.themeOn, false, `User route ${h} must never enable bfx-dashboard-theme`);
                assert.equal(r.dashPreset, null, `User route ${h} must not carry data-bfx-dash-preset`);
            }
            assert.equal(probeDash({ hash: '#/dashboard', enableDashboardTheme: false }).themeOn, false, 'Kill-switch enableDashboardTheme=false must immediately disable bfx-dashboard-theme');
            assert.equal(probeDash({ hash: '#/dashboard', enableDashboardTheme: false }).quickBarMounted, false, 'Kill-switch enableDashboardTheme=false must remove Quick Bar');
            assert.equal(probeDash({ hash: '#/dashboard', videoActive: true }).themeOn, false, 'Active video playback must immediately disable bfx-dashboard-theme');
            const emb = probeDash({ hash: '#/home', embeddedAdminModalOpen: true });
            assert.equal(emb.isHash, true, 'Embedded admin modal must keep isAdminRouteHash() true for admin auth');
            assert.equal(emb.isCfg, false, 'Embedded admin modal over #/home must not mark #/home as isAdminConfigRoute()');
            assert.equal(emb.themeOn, false, 'Embedded admin modal over #/home must not turn on bfx-dashboard-theme');
            // Real #/home -> #/dashboard navigation sets data-bfx-dash-preset before the Quick Bar renders its preset label
            const nav = makeDashCtx({ hash: '#/home', preset: 'midnight' });
            assert.equal(nav.sync().dashPreset, null, '#/home must not set data-bfx-dash-preset');
            const navDash = nav.sync('#/dashboard');
            assert.equal(navDash.dashPreset, 'midnight', '#/home -> #/dashboard must set data-bfx-dash-preset from the effective preset');
            assert.match(navDash.barHtml, /Midnight Slate/, 'Quick Bar must render the active preset label on first render after navigation');
            const navOverride = nav.sync(null, 'glass');
            assert.equal(navOverride.dashPreset, 'glass', 'overridePreset must update data-bfx-dash-preset');
            assert.match(navOverride.barHtml, /Cinema Glass/, 'Quick Bar label must follow overridePreset');
            assert.equal(nav.sync('#/home').dashPreset, null, '#/dashboard -> #/home must remove data-bfx-dash-preset');
            // React <main> fallback host mounts the Quick Bar after the leading .MuiToolbar-root AppBar spacer
            const mainRes = makeDashCtx({ hash: '#/dashboard', mainHost: true }).sync();
            assert.equal(mainRes.quickBarMounted, true, 'Quick Bar must mount on a React <main> host');
            assert.equal(mainRes.hostChildren[0], mainRes.spacer, 'Quick Bar must never be inserted above the .MuiToolbar-root spacer');
            assert.equal(mainRes.hostChildren[1] && mainRes.hostChildren[1].id, 'bfx-dash-quickbar', 'Quick Bar must be inserted directly after the .MuiToolbar-root spacer');
            assert.match(js06a, /var node = ev\.target && ev\.target\.nodeType === 3 \? ev\.target\.parentNode : ev\.target;/, 'Quick Bar click handler must normalize Text-node targets before .closest()');

            // Kids Mode route guard & exit-PIN lock cover every admin hash recognized by isAdminRouteHash()
            const js12b = fs.readFileSync(path.join(jsDir, '12b-kids-mode.js'), 'utf8');
            const kidsBlockSrc = (js12b.match(/function isBlockedRouteInKidsMode\(hashStr\) \{[\s\S]*?\n    \}/) || [])[0];
            assert.ok(kidsBlockSrc, 'isBlockedRouteInKidsMode must be present in 12b');
            const kidsCtx = vm.createContext({ state: { embeddedAdminModalOpen: false }, window: { location: { hash: '#/home' } }, getValidKidsExitSession: () => null });
            vm.runInContext(`${adminRouteFnSrc}\n${kidsBlockSrc}`, kidsCtx);
            for (const h of ['#/dashboard', '#/configurationpage?name=StreamFlix', '#/general', '#/library', '#/installedplugins', '#/apikeys', '#/devices', '#/metadata', '#/serveractivity.html', '#/dlnaprofiles.html', '#/cinemamodeconfiguration.html', '#!/useredit.html?userId=1', '#/mypreferencesmenu', '#/userprofile', '#/quickconnect', '#/livetv', '#/selectserver']) {
                assert.equal(kidsCtx.isBlockedRouteInKidsMode(h), true, `Kids Mode must block ${h}`);
            }
            for (const h of ['#/home', '#/movies', '#/details?id=1', '#/video', '']) {
                assert.equal(kidsCtx.isBlockedRouteInKidsMode(h), false, `Kids Mode must not block ${h || '(empty)'}`);
            }
            assert.equal(kidsCtx.isAdminRouteHash(false, '#/general'), true, 'isAdminRouteHash must accept an explicit hash string');
            assert.equal(kidsCtx.isAdminRouteHash(false, '#/home'), false, 'Explicit non-admin hash must not fall back to window.location.hash');
            assert.match(js14b, /window\.__STREAMFLIX_OPEN_PROFILE_PICKER__ = function \(manage\) \{[\s\S]*?if \(typeof isKidsExitLockRequired === 'function' && isKidsExitLockRequired\(\)\) \{\s*return requestExitKidsVerification\(null\)/, 'Profile picker must always require Kids exit verification, including on admin routes');
            assert.doesNotMatch(js14b, /!isAdminConfigRoute\(\) && typeof isKidsExitLockRequired/, 'Admin routes must never skip Kids exit verification');

            // Toolbar items hidden on StreamFlix views are restored on #/home -> #/dashboard
            const toolbarSrc = (js06a.match(/function hideRedundantJellyfinAvatarIcon\(\) \{[\s\S]*?\n    \}\n\n    function hideRedundantHeaderNodes\(selector, nonAdminOnly\) \{[\s\S]*?\n    \}\n/) || [])[0];
            assert.ok(toolbarSrc, 'hideRedundantJellyfinAvatarIcon and hideRedundantHeaderNodes must be present in 06a');
            const mkToolbarEl = (cls) => {
                const elAttrs = {};
                const style = {};
                return {
                    id: '',
                    classList: { contains: (c) => cls.includes(c) },
                    style: { setProperty: (k, v) => { style[k] = v; }, removeProperty: (k) => { delete style[k]; } },
                    display: () => style.display || '',
                    getAttribute: (k) => (k in elAttrs ? elAttrs[k] : null),
                    setAttribute: (k, v) => { elAttrs[k] = String(v); },
                    removeAttribute: (k) => { delete elAttrs[k]; },
                    closest: () => null,
                };
            };
            const tabsEl = mkToolbarEl(['headerTabs']);
            const stackEl = mkToolbarEl(['MuiIconButton-root']);
            const avatarEl = mkToolbarEl(['MuiAvatar-root']);
            const toolbarEls = [tabsEl, stackEl, avatarEl];
            const toolbarCtx = vm.createContext({
                state: { cinemaHubEnabled: true },
                adminRoute: false,
                document: {
                    body: { classList: { toggle: () => {} } },
                    querySelectorAll: (sel) => {
                        if (sel === '[data-bfx-nonadmin-hidden="1"]') return toolbarEls.filter((el) => el.getAttribute('data-bfx-nonadmin-hidden') === '1');
                        if (sel.includes('.skinHeader .headerTabs')) return [tabsEl, stackEl];
                        if (sel.includes('.MuiToolbar-root .MuiAvatar-root')) return [avatarEl];
                        return [];
                    },
                },
            });
            vm.runInContext(`function isAdminConfigRoute() { return adminRoute; }\n${toolbarSrc}`, toolbarCtx);
            toolbarCtx.hideRedundantJellyfinAvatarIcon();
            for (const el of [tabsEl, stackEl, avatarEl]) assert.equal(el.display(), 'none', '#/home must hide redundant native toolbar items');
            assert.equal(tabsEl.getAttribute('data-bfx-nonadmin-hidden'), '1', 'Non-admin-only hidden headerTabs must be tagged');
            assert.equal(stackEl.getAttribute('data-bfx-nonadmin-hidden'), '1', 'Non-admin-only hidden MuiStack items must be tagged');
            assert.equal(avatarEl.getAttribute('data-bfx-nonadmin-hidden'), null, 'Always-hidden toolbar items must not be tagged');
            toolbarCtx.adminRoute = true;
            toolbarCtx.hideRedundantJellyfinAvatarIcon();
            assert.equal(tabsEl.display(), '', '#/home -> #/dashboard must restore headerTabs');
            assert.equal(stackEl.display(), '', '#/home -> #/dashboard must restore MuiStack toolbar items');
            assert.equal(stackEl.getAttribute('data-bfx-nonadmin-hidden'), null, 'Restored toolbar items must drop the non-admin tag');
            assert.equal(avatarEl.display(), 'none', 'Redundant avatar must stay hidden on admin routes');
        }

        // Manifest pre-1.0 prune, Admin Console accent parity & Cinema Player Completeness checks
        {
            const manifestArr = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
            assert.ok(Array.isArray(manifestArr) && manifestArr[0] && Array.isArray(manifestArr[0].versions), 'manifest.json must contain a versions array');
            assert.ok(manifestArr[0].versions.length > 0, 'manifest.json must keep 1.0+ versions');
            for (const entry of manifestArr[0].versions) {
                assert.match(String(entry.version || ''), /^1\./, `Pre-1.0 entry must be pruned from manifest.json: ${entry.version}`);
            }

            const cfgHtml = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');
            const cfgCss = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.css'), 'utf8');
            const css08c = fs.readFileSync(path.join(cssDir, '08c-admin-dashboard-theme.css'), 'utf8');
            const css05 = fs.readFileSync(path.join(cssDir, '05-phone-tv-and-player-drawers.css'), 'utf8');
            const js07a = fs.readFileSync(path.join(jsDir, '07a-video-player-osd-core.js'), 'utf8');
            const js07b = fs.readFileSync(path.join(jsDir, '07b-video-player-drawers-and-skip.js'), 'utf8');
            const js09a = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            const js13 = fs.readFileSync(path.join(jsDir, '13-user-settings.js'), 'utf8');
            const js14a = fs.readFileSync(path.join(jsDir, '14a-bootstrap-and-lifecycle.js'), 'utf8');

            assert.match(cfgHtml, /id="StreamFlixOpenDashboardBtn"[^>]*href="#\/dashboard"|href="#\/dashboard"[^>]*id="StreamFlixOpenDashboardBtn"/, 'Admin Console header must link back to #/dashboard');
            assert.match(cfgCss, /var\(--bfx-accent,\s*#E50914\)/, 'Admin Console CSS must follow active --bfx-accent token');
            assert.match(configJs, /page\.style\.setProperty\('--bfx-accent-ink', lum > 0\.45 \? '#0a0a0a' : '#ffffff'\)/, 'Admin Console accent picker must live-preview --bfx-accent and a contrast-safe ink');
            assert.doesNotMatch(configJs, /StreamFlixConfigLogo'\)\.style\.background/, 'Admin Console logo must follow --bfx-accent instead of an inline background');
            assert.match(cfgCss, /\.bfx-accent-light \.bfx-lib-chip input\[type="checkbox"\]:checked/, 'Checked checkbox ink must flip to dark on light accents');
            assert.match(css08c, /\.sessionNowPlayingContent/, '08c must polish native Active Devices cards');
            assert.match(css08c, /\.serverPaths/, '08c must polish Server Paths blocks');
            assert.match(css08c, /\.MuiTableContainer-root/, '08c must polish mobile admin tables');

            // Native Player Bar Restoration + Trickplay, Subtitle Style & Smart Language wiring
            assert.match(js07a, /Trickplay/, 'refreshOsdInfo must request Trickplay field');
            assert.match(js07a, /bindOsdTrickplayScrubber\(/, 'enhanceVideoOsd must bind Trickplay scrubber');
            assert.match(js07a, /streamflix-osd-episodes-btn/, 'Player bar must keep StreamFlix Episodes & Chapters drawer button');
            assert.match(js07a, /streamflix-osd-watchparty-btn/, 'Player bar must keep StreamFlix Watch Together button');
            assert.doesNotMatch(js07a, /bfx-unified-tracks|streamflix-osd-tracks-btn|streamflix-osd-extras-btn/, 'Player bar must not hide native Audio/Subtitles or mount custom Tracks/Extras popovers');
            assert.doesNotMatch(css05, /bfx-unified-tracks|#streamflix-osd-tracks|#streamflix-osd-extras|#bfx-osd-stats/, '05 CSS must keep native Audio/Subtitles visible and drop removed custom OSD popover styles');
            assert.match(js07b, /'\/Trickplay\/' \+ spec\.width \+ '\/' \+ Math\.floor\(thumbIdx \/ perTile\) \+ '\.jpg'/, 'Trickplay URL must target Jellyfin /Videos/{id}/Trickplay/{w}/{tile}.jpg');
            assert.match(js07b, /isOsdGuid\(spec\.mediaSourceId\) \? \('\?mediaSourceId='/, 'Trickplay must only send mediaSourceId when it is a valid GUID');
            assert.match(js07b, /trickplayFailedForId = normId/, 'Trickplay loader must suppress repeated 404 requests per item');
            assert.doesNotMatch(js07b, /api_key=|ApiKey=/i, '07b must never put access tokens in URLs');
            assert.doesNotMatch(js07b, /data-bfx-src/, 'Trickplay must not mirror tile URLs into DOM attributes');
            assert.match(js07b, /'touchend', 'touchcancel', 'pointercancel'/, 'Interrupted touch scrubs must hide the Trickplay preview');
            assert.doesNotMatch(js07b, /className = 'bfx-osd-(?:trickplay|stats)'/, 'Unused Trickplay/Stats class names must stay removed');
            assert.doesNotMatch(js07b, /appSettings\.maxStreamingBitrate|setOsdMaxBitrate|setOsdNightMode|toggleOsdTracksPopover|toggleOsdExtrasPopover/, 'Removed player popovers and bitrate/night-mode workarounds must stay removed');
            assert.match(js07a, /clearOsdTrickplayTileCache\(\);/, 'loadstart must revoke Trickplay Blob URLs');
            assert.match(js07b, /hideOsdTrickplayPreview\(\);\s*clearOsdTrickplayTileCache\(\);/, 'teardownVideoOsd must hide Trickplay and revoke Blob URLs');
            assert.match(js09a, /applySubtitleStylePrefs\(\)/, 'applyVisualPresetAndDensity must sync per-profile subtitle styles');
            assert.match(js14a, /removeAttribute\('data-bfx-sub-size'\)/, 'Plugin disable lifecycle must clean up subtitle style attributes');
            assert.match(js13, /ensureSynthPrefsRow\('smart-lang-subs', !isKidsActiveNow,/, 'Settings must expose Smart Audio, Subtitles & Style row (hidden for Kids profiles)');
            assert.match(js13, /function openSmartLanguageAndSubtitleModal\(\)/, '13-user-settings.js must define Smart Language & Subtitle modal');
            assert.match(js13, /skipTypes = \{ books: true, music: true, playlists: true, boxsets: true, audiobooks: true, photos: true, livetv: true \}/, 'Smart Language library picker must skip non-video libraries');
            assert.match(js13, /normalizeGuid\(hub\.userId\) === activeUid/, 'Smart Language modal must ignore hub views cached for another user');
            assert.match(js13, /!lazyViews && activeUid && !wpScoped\) \{[\s\S]*?fetchUserViews\(encodeURIComponent\(activeUid\)\)[\s\S]*?!modalRef\.isClosed\(\)/, 'Direct Settings loads must lazy-fetch libraries (never for Watch Party Guest Passes) and skip closed modals');
            assert.match(js13, /libIdSel\.addEventListener\('change', syncLibRuleSelects\)/, 'Picking a library must pre-populate its saved rule');
            assert.equal((`${js07b}\n${js13}`.match(/buildSubtitleStyleRowsHtml\(/g) || []).length, 2, 'Subtitle Appearance rows must come from one shared builder');
            assert.doesNotMatch(css05, /min\(600px/, 'Smart Language modal width must not rely on CSS min()');
            assert.match(css05, /html\.bfx-no-flex-gap \.bfx-sub-style-row > \* \+ \*,[\s\S]*?html\.bfx-no-flex-gap \.bfx-smart-lib-row > \* \+ \*/, 'Subtitle/Smart rows need flex-gap fallbacks');
            assert.match(css05, /html\.bfx-no-flex-gap \.bfx-smart-field > \* \+ \* \{\s*margin-top: 5px;/, 'Smart field columns need a flex-gap fallback');
            assert.match(css05, /html\[data-bfx-sub-size="xl"\] \.videoSubtitles/, '05 CSS must style subtitles via allowlisted data-bfx-sub-* attributes');
            assert.match(css05, /#bfx-osd-trickplay/, '05 CSS must style #bfx-osd-trickplay');
            assert.match(css05, /\.bfx-smart-lang-modal/, '05 CSS must style Smart Language Settings modal');

            // Behavioral VM check: Subtitle Style allowlist & Trickplay spec selection
            const playerHelpersSrc = js07b.slice(
                js07b.indexOf('    var SUB_STYLE_DEFAULTS ='),
                js07b.indexOf('    function hideOsdTrickplayPreview(')
            );
            const docAttrs = {};
            const playerCtx = vm.createContext({
                SUBTITLE_STYLE_PREF_PREFIX: 'sf_sub_',
                state: { activeProfile: { id: 'p1' } },
                osdState: { playState: null },
                document: {
                    documentElement: {
                        setAttribute: (k, v) => { docAttrs[k] = String(v); },
                    },
                },
                normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
                loadJson: () => null,
                saveJson: () => {},
            });
            vm.runInContext(playerHelpersSrc, playerCtx);

            // Allowlist strips invalid/XSS values
            const normBad = playerCtx.normalizeSubtitleStylePrefs({ size: '999px;background:red', color: 'javascript:x', bg: '<img', pos: 'top' });
            assert.deepEqual(JSON.parse(JSON.stringify(normBad)), { size: 'md', color: 'white', bg: 'shadow', pos: 'default' }, 'Subtitle style allowlist must reject invalid values');
            playerCtx.applySubtitleStylePrefs({ size: 'lg', color: 'yellow', bg: 'pill', pos: 'raised' });
            assert.deepEqual(docAttrs, { 'data-bfx-sub-size': 'lg', 'data-bfx-sub-color': 'yellow', 'data-bfx-sub-bg': 'pill', 'data-bfx-sub-pos': 'raised' });

            // Trickplay spec chooses resolution closest to 280px and ignores corrupt entries
            const tpSpec = playerCtx.resolveOsdTrickplaySpec({
                Id: 'mov1',
                MediaSources: [{ Id: 'ms1' }],
                Trickplay: {
                    ms1: {
                        bad: { Width: 0, Height: 0 },
                        '640': { Width: 640, Height: 360, TileWidth: 5, TileHeight: 5, ThumbnailCount: 20, Interval: 10000 },
                        '320': { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 120, Interval: 10000 },
                    },
                },
            });
            assert.equal(tpSpec.width, 320);
            assert.equal(tpSpec.mediaSourceId, 'ms1');
            assert.equal(tpSpec.intervalMs, 10000);
            playerCtx.osdState.playState = { MediaSourceId: 'ms2' };
            assert.equal(playerCtx.resolveOsdTrickplaySpec({
                Id: 'mov1',
                MediaSources: [{ Id: 'ms1' }],
                Trickplay: {
                    ms1: { '320': { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 120, Interval: 10000 } },
                    ms2: { '320': { Width: 320, Height: 136, TileWidth: 10, TileHeight: 10, ThumbnailCount: 120, Interval: 10000 } },
                },
            }).mediaSourceId, 'ms2', 'Trickplay must prefer the media source that is actually playing');
            assert.equal(playerCtx.isOsdGuid('ms1'), false);
            assert.equal(playerCtx.isOsdGuid('0123456789ABCDEF0123456789abcdef'), true);

            // Behavioral VM check: Trickplay tiles load via authenticated fetch into bounded, revocable Blob URLs
            {
                const tileSrc = js07b.slice(js07b.indexOf('    function clearOsdTrickplayTileCache('), js07b.indexOf('    function bindOsdTrickplayScrubber('));
                const fetches = [];
                const created = [];
                const revoked = [];
                const tileCtx = vm.createContext({
                    OSD_TRICKPLAY_CACHE_MAX: 8,
                    osdState: { trickplayTileCache: {}, trickplayFailedForId: '' },
                    nativeFetch: (url, init) => { fetches.push({ url, init }); return Promise.resolve({ ok: !url.includes('/404.jpg'), status: 404, blob: () => Promise.resolve('blob') }); },
                    window: {},
                    URL: { createObjectURL: () => { created.push(`blob:tile-${created.length}`); return created[created.length - 1]; }, revokeObjectURL: (u) => revoked.push(u) },
                    apiBase: () => 'https://jf.example.com',
                    buildJellyfinAuthHeaders: (extra) => ({ ...extra, Authorization: 'MediaBrowser Token="tok1"' }),
                    Date,
                });
                vm.runInContext(tileSrc, tileCtx);
                let ready = 0;
                for (let i = 0; i < 10; i++) {
                    tileCtx.fetchOsdTrickplayTile(`/Videos/mov1/Trickplay/320/${i}.jpg`, 'mov1', () => { ready++; });
                }
                tileCtx.fetchOsdTrickplayTile('/Videos/mov1/Trickplay/320/9.jpg', 'mov1', () => { ready++; });
                await new Promise((r) => setImmediate(r));
                assert.equal(fetches.length, 10, 'Cached/pending tiles must not be fetched twice');
                assert.ok(fetches.every((f) => !/ApiKey=|api_key=/i.test(f.url) && f.init.headers.Authorization), 'Trickplay tiles must authenticate via headers, never URL tokens');
                assert.equal(Object.keys(tileCtx.osdState.trickplayTileCache).length, 8, 'Trickplay tile cache must stay bounded');
                assert.equal(ready, 8, 'Evicted pending tiles must not create Blob URLs');
                tileCtx.fetchOsdTrickplayTile('/Videos/mov1/Trickplay/320/404.jpg', 'mov1', () => {});
                await new Promise((r) => setImmediate(r));
                assert.equal(tileCtx.osdState.trickplayFailedForId, 'mov1', 'Failed tiles must suppress further Trickplay requests for the item');
                tileCtx.clearOsdTrickplayTileCache();
                assert.deepEqual([...revoked].sort(), [...created].sort(), 'Clearing the cache must revoke every Blob URL');
                assert.equal(Object.keys(tileCtx.osdState.trickplayTileCache).length, 0);
            }

            // Behavioral VM check: Smart Language 3-tier precedence (Per-Series > Per-Library > Profile Default)
            const smartSrc = js07a.slice(
                js07a.indexOf('    var ISO_LANG_ALIASES = {'),
                js07a.indexOf('    function getOsdItemChapters(')
            );
            const trackStoreMem = {};
            const appliedSelections = [];
            const smartCtx = vm.createContext({
                SERIES_TRACK_PREF_PREFIX: 'sf_tr_',
                state: { activeProfile: { id: 'p1' }, hubData: { views: [{ Id: 'lib-anime', Name: 'Anime' }] } },
                osdState: {
                    info: { Id: 'ep1', SeriesId: 'ser1', ParentId: 'lib-anime' },
                    seriesTracksAppliedForItemId: '',
                    libraryAncestorCache: {},
                    osdItemLibraryId: 'lib-anime',
                    osdItemLibraryName: 'Anime',
                    audioIndex: 1,
                    subtitleIndex: -1,
                },
                normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
                loadJson: (k, fb) => (k in trackStoreMem ? JSON.parse(trackStoreMem[k]) : fb),
                saveJson: (k, v) => { trackStoreMem[k] = JSON.stringify(v); },
                getJellyfinAuthContext: () => ({ userId: 'u1', token: 'tok1' }),
                getActiveUserId: () => 'u1',
                apiFetch: () => Promise.resolve([]),
                getOsdMediaStreams: () => [
                    { Type: 'Audio', Index: 1, Language: 'eng', DisplayTitle: 'English' },
                    { Type: 'Audio', Index: 2, Language: 'jpn', DisplayTitle: 'Japanese' },
                    { Type: 'Subtitle', Index: 3, Language: 'eng', DisplayTitle: 'English' },
                    { Type: 'Subtitle', Index: 4, Language: 'spa', DisplayTitle: 'Spanish' },
                ],
                applyOsdTrackSelection: (kind, idx, isAuto) => { appliedSelections.push({ kind, idx, isAuto }); },
            });
            vm.runInContext(smartSrc, smartCtx);
            const testAudios = smartCtx.getOsdMediaStreams().filter((s) => s.Type === 'Audio');
            const testSubs = smartCtx.getOsdMediaStreams().filter((s) => s.Type === 'Subtitle');

            // 1) Profile Default applies when neither Series nor Library rule exists
            smartCtx.saveSmartLanguageRule('profile', '', '', 'eng', 'spa', false);
            smartCtx.maybeApplyRememberedSeriesTracks(smartCtx.osdState.info, testAudios, testSubs);
            assert.deepEqual(appliedSelections.map((s) => `${s.kind}:${s.idx}`), ['subtitle:4'], 'Profile default must apply Spanish subtitles');

            // 2) Per-Library override beats Profile Default
            appliedSelections.length = 0;
            smartCtx.saveSmartLanguageRule('library', 'lib-anime', 'Anime', 'jpn', 'eng', false);
            smartCtx.maybeApplyRememberedSeriesTracks(smartCtx.osdState.info, testAudios, testSubs);
            assert.deepEqual(appliedSelections.map((s) => `${s.kind}:${s.idx}`), ['audio:2', 'subtitle:3'], 'Per-library override must beat profile default');

            // 3) Stale invisible bySeries entries must NOT override playback, and explicit user launch picks must beat Per-Library / Profile defaults
            appliedSelections.length = 0;
            smartCtx.osdState.audioIndex = 2;
            smartCtx.osdState.subtitleIndex = 3;
            const stNow = smartCtx.loadProfileSeriesTrackStore();
            stNow.bySeries.ser1 = { audio: { lang: 'en', isCommentary: false }, sub: { off: true } };
            smartCtx.saveProfileSeriesTrackStore(stNow);
            smartCtx.maybeApplyRememberedSeriesTracks(smartCtx.osdState.info, testAudios, testSubs);
            assert.deepEqual(appliedSelections.map((s) => `${s.kind}:${s.idx}`), [], 'Stale bySeries records must never silently override active tracks');
            smartCtx.osdState.audioIndex = 1;
            smartCtx.osdState.subtitleIndex = -1;
            smartCtx.maybeApplyRememberedSeriesTracks(smartCtx.osdState.info, testAudios, testSubs, true, false);
            assert.deepEqual(appliedSelections.map((s) => `${s.kind}:${s.idx}`), ['subtitle:3'], 'Explicit Detail Modal audio pick must never be overwritten by Per-Library default');
            appliedSelections.length = 0;
            smartCtx.maybeApplyRememberedSeriesTracks(smartCtx.osdState.info, testAudios, testSubs, true, true);
            assert.deepEqual(appliedSelections.map((s) => `${s.kind}:${s.idx}`), [], 'Explicit audio and subtitle picks must suppress both Smart Language defaults');

            // Canonical 2-letter codes: every Settings option is a canonical fixed point and its English name maps onto it
            const langOpts = [...js13.matchAll(/\['([a-z]{2})', '([A-Za-z]+)'\]/g)].map((m) => [m[1], m[2]]);
            assert.equal(langOpts.length, 16, 'Smart Language picker must list 16 canonical 2-letter codes');
            for (const [code, name] of langOpts) {
                assert.equal(smartCtx.canonicalizeStreamLang(code), code, `${code} must be canonical`);
                assert.equal(smartCtx.canonicalizeStreamLang(name.toLowerCase()), code, `${name} must canonicalize to ${code}`);
            }
            assert.doesNotMatch(js13, /\['(?:eng|jpn|spa|hin|swe)', /, 'Smart Language picker must not use 3-letter codes');
            for (const [raw, want] of [['hin', 'hi'], ['swe', 'sv'], ['eng', 'en'], ['jpn', 'ja'], ['pt-BR', 'pt'], ['und', '']]) {
                assert.equal(smartCtx.canonicalizeStreamLang(raw), want, `${raw} must canonicalize to ${want}`);
            }
            smartCtx.saveSmartLanguageRule('profile', '', '', 'hin', 'swe', false);
            const profRule = smartCtx.loadProfileSeriesTrackStore().profileDefault;
            assert.deepEqual([profRule.audioLang, profRule.subLang], ['hi', 'sv'], 'Saved rules must store canonical 2-letter codes');

            // Hub views cached for another Jellyfin user must never resolve the playing item's library
            smartCtx.state.hubData.userId = 'other-user';
            assert.equal(smartCtx.resolveOsdItemLibrarySync({ Id: 'ep9', ParentId: 'lib-anime' }), null, 'Library lookup must ignore another user\'s hub views');
            smartCtx.state.hubData.userId = 'U1';
            assert.equal(smartCtx.resolveOsdItemLibrarySync({ Id: 'ep9', ParentId: 'lib-anime' }).name, 'Anime');
        }

        // Issue #59: LG webOS Origin: null, Quick Connect, Watchdog auto-dismiss, stale PublicConfig race & Native UI fallback
        {
            const errCs = readSvc('StreamFlixErrorCodes');
            const authCs = readCtrl('Auth');
            const sfCs = readSvc('StreamFlixStartupFilter');
            const js01a = fs.readFileSync(path.join(jsDir, '01a-core-state-and-storage.js'), 'utf8');
            const js01b = fs.readFileSync(path.join(jsDir, '01b-api-and-auth-transport.js'), 'utf8');
            const js02 = fs.readFileSync(path.join(jsDir, '02-jf12-interceptors-and-sync.js'), 'utf8');
            const js03 = fs.readFileSync(path.join(jsDir, '03-auth-flows-and-activation.js'), 'utf8');
            const js04 = fs.readFileSync(path.join(jsDir, '04-modals-and-signin-gate.js'), 'utf8');
            const js14a = fs.readFileSync(path.join(jsDir, '14a-bootstrap-and-lifecycle.js'), 'utf8');
            const js14b = fs.readFileSync(path.join(jsDir, '14b-dpad-and-command-palette.js'), 'utf8');
            const js05 = fs.readFileSync(path.join(jsDir, '05-profile-picker-and-editor.js'), 'utf8');
            const css02b = fs.readFileSync(path.join(cssDir, '02b-profile-picker-and-editor.css'), 'utf8');

            assert.match(errCs, /IsAllowedSmartTvNullOrigin\(/, 'SameOriginGuard must gate Smart TV Origin: null requests cleanly (#59)');
            assert.match(authCs, /data-sf-explicit-recovery/, 'BootGuard must distinguish explicit admin recovery from timeout watchdog (#59)');
            assert.match(authCs, /id=""sf-dm-native""/, 'BootGuard watchdog must offer 1-click Use Native Jellyfin UI button (#59)');
            assert.match(authCs, /isSmartTvBoot\(\) \? 12000 : 6500/, 'BootGuard must allow 12s boot window on Smart TVs (#59)');
            assert.match(authCs, /authInfo \?\?= new AuthorizationInfo\(\);/, 'BeginQuickConnectSignIn must handle missing Authorization headers cleanly (#59)');
            assert.match(sfCs, /if \(config != null && !config\.EnableStreamFlixUi\)\s*\{/, 'StartupFilter must keep the server-side UI disable switch (#59)');
            assert.doesNotMatch(sfCs, /sf_native/, 'StartupFilter must not skip bundle injection on unauthenticated ?sf_native=1; BootGuard/ClientScript enforce Kids & Guest scoping (#59)');
            assert.match(js01a, /function isLocalStoragePersistent\(\)/, '01a must probe localStorage persistence for opaque webOS WebViews (#59)');
            assert.match(js01b, /isNativeUiFallbackRequested\(\)/, 'isStreamFlixRuntimeEnabled must honor sf_native session opt-out (#59)');
            assert.match(js01b, /function resolveWindowHttpOrigin\(\)[\s\S]*?loc\.origin !== 'null'/, 'apiBase must never prepend literal "null" origin (#59)');
            assert.doesNotMatch(js01b, /new URL\([^)]*window\.location\.origin\)/, 'URL resolution must never use an opaque "null" base (#59)');
            assert.match(js02, /function clearHouseholdSession\(\) \{[^}]*invalidateInFlightPublicConfig\(\);/, 'Sign-out must invalidate in-flight authenticated PublicConfig (#59)');
            assert.match(js02, /function setHouseholdSession\(session\) \{[\s\S]*?authKind === 'guest_pass'\) \{\s*clearNativeUiFallbackSession\(\);/, 'Guest Pass sign-in must clear the Native UI fallback session (#59)');
            assert.match(js02, /invalidateInFlightPublicConfig\(\)/, 'setHouseholdSession must invalidate in-flight pre-login PublicConfig (#59)');
            assert.match(js02, /if \(sentSessionToken !== undefined && sentSessionToken !== \(\(state\.googleUser && state\.googleUser\.token\) \|\| ''\)\) \{\s*return state\.config;/, 'applyConfigFromServerResponse must drop PublicConfig fetched under a different session (#59)');
            assert.match(js03, /sendAnonEmbyAuth:\s*true/, 'QuickConnect/Begin must send anonymous MediaBrowser device header (#59)');
            assert.match(js03, /canReloadSafely = isLocalStoragePersistent\(\);/, 'activateServerProfile must skip page reload when localStorage is non-persistent (#59)');
            assert.match(js03, /if \(reloadMarked && isLocalStoragePersistent\(\)\) \{\s*window\.location\.reload\(\);/, 'Guest Pass redemption must not reload on non-persistent storage (#59)');
            assert.match(js03, /if \(activated\.isKids\) \{\s*clearNativeUiFallbackSession\(\);/, 'Kids activation must clear the Native UI fallback session (#59)');
            assert.match(js03, /completePendingTvPairApprovalIfAny\(\);\s*\}\s*fetchPublicConfig\(true\)\.catch/, 'No-reload activation path must force a fresh PublicConfig (#59)');
            assert.match(js05, /sessionStorage\.removeItem\('sf_native_ui_session'\);/, 'Household sign-out must clear the Native UI fallback session (#59)');
            assert.match(authCs, /clearNativeSession\(\);\s*unlockAdminRecoveryDom\(\);/, 'Admin recovery sign-in must clear the Native UI fallback session (#59)');
            assert.match(js04, /icon\('link'\) \+ '<span>' \+ escapeHtml\(sfT\('quick_connect'\)\) \+ '<\/span>'/, 'TV Quick Connect trigger label must be fully localized (#59)');
            assert.match(js14b, /if \(isNativeUiFallbackRequested\(\)\) \{\s*teardownStreamFlixUi\(\);\s*return;/, 'bootstrap must fully skip StreamFlix in Native UI fallback (#59)');
            assert.match(js14a, /if \(state\.pluginDisabled \|\| isNativeUiFallbackRequested\(\)\) \{\s*Array\.prototype\.forEach\.call\(document\.querySelectorAll\('link\[href\*="\/StreamFlix\/ClientStyles"\]'\)/, 'teardown must disable ClientStyles in Native UI fallback (#59)');
            assert.match(js14a, /document\.addEventListener\('keydown', function \(ev\) \{\s*if \(!isStreamFlixRuntimeEnabled\(\)\) \{\s*return;/, 'Global key handler must be inert when the runtime is off (#59)');
            assert.match(js14a, /isAdminConfigRoute\(\) \|\| !skewMarked \|\| !isLocalStoragePersistent\(\)/, 'Version-skew reload must not loop on non-persistent storage (#59)');
            assert.equal((js14a.match(/window\.location\.reload\(\);\s*return true;/g) || []).length, 1, 'Deferred version reload must be centralized in runPendingVersionReload (#59)');
            assert.match(authCs, /try \{\{ reloadBtn\.focus\(\); \}\} catch/, 'Watchdog must focus Reload for D-pad remotes (#59)');
            const bootGuardSrc = authCs.slice(authCs.indexOf('BuildBootGuardJavaScript('), authCs.indexOf('[HttpPost("VerifyGoogle")]'));
            assert.doesNotMatch(bootGuardSrc, /gap:\d/, 'BootGuard must use margins instead of flex gap for Chromium 68/83 (#59)');
            assert.match(bootGuardSrc, /var btnGap = 'margin:0 8px 8px 0;';/, 'BootGuard buttons must carry margin spacing (#59)');
            assert.match(bootGuardSrc, /\(allowNative \? '    <button id=""sf-dm-native""/, 'BootGuard must omit Native UI button for Kids/Guest sessions (#59)');
            assert.match(bootGuardSrc, /var srvAddr = resolveHttpOrigin\(\) \+ base;/, 'BootGuard must not write a "null" server address (#59)');
            assert.match(js04, /return fetchPublicConfig\(true\);/, 'Password login must force a fresh PublicConfig after sign-in (#59)');
            assert.match(js14b, /window\.webOS\s*!==\s*'undefined'/, 'detectTvEnvironment must detect webOS runtime globals (#59)');
            assert.match(js14b, /Stats for Nerds/, 'Shortcuts modal must list Shift+D Stats for Nerds shortcut');
            assert.match(css02b, /\.streamflix-tv-qc-trigger-btn:focus/, 'TV Quick Connect trigger button must have explicit focus styling');

            // Behavioral VM check: dismissStreamFlixBootCurtain auto-dismisses timeout watchdog but preserves explicit recovery
            const dismissSrc = js14a.slice(js14a.indexOf('    function dismissStreamFlixBootCurtain()'), js14a.indexOf('    function teardownStreamFlixUi()'));
            const runDismissTest = (attrs) => {
                let removed = false;
                const docAttrs = {};
                const curtain = {
                    style: {},
                    classList: { add: () => {} },
                    getAttribute: (k) => (k in attrs ? attrs[k] : null),
                    parentNode: { removeChild: () => { removed = true; } },
                };
                const dCtx = vm.createContext({
                    document: {
                        documentElement: {
                            getAttribute: (k) => (k in docAttrs ? docAttrs[k] : null),
                            setAttribute: (k, v) => { docAttrs[k] = String(v); },
                        },
                        getElementById: (id) => (id === 'sf-boot-curtain' ? curtain : null),
                    },
                    setTimeout: (fn) => { fn(); return 1; },
                });
                vm.runInContext(dismissSrc, dCtx);
                dCtx.dismissStreamFlixBootCurtain();
                return { removed, ready: docAttrs['data-sf-ready'] };
            };
            assert.equal(runDismissTest({ 'data-sf-deadman-mounted': '1' }).removed, true, 'Late ClientScript boot must auto-dismiss timeout watchdog overlay (#59)');
            assert.equal(runDismissTest({ 'data-sf-deadman-mounted': '1', 'data-sf-explicit-recovery': '1' }).removed, false, 'Explicit ?sf_admin_recovery=1 overlay must remain open (#59)');

            const memStore = (init) => {
                const m = Object.assign({}, init || {});
                return {
                    m,
                    getItem: (k) => (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null),
                    setItem: (k, v) => { m[k] = String(v); },
                    removeItem: (k) => { delete m[k]; },
                };
            };

            // Behavioral VM check: opaque Origin: null never throws or emits "null/..." URLs
            const originSrc = js01b.slice(js01b.indexOf('    function apiBase()'), js01b.indexOf('    function getJellyfinDeviceInfo()'));
            const runOrigin = (loc, apiClient) => {
                const oCtx = vm.createContext({
                    window: { location: loc },
                    URL,
                    resolveActiveApiClient: () => apiClient || null,
                    resolveDetectedSubpathPrefix: () => '',
                });
                vm.runInContext(originSrc, oCtx);
                return oCtx;
            };
            const opaque = runOrigin({ origin: 'null', protocol: 'https:', host: 'jf.example.com', pathname: '/web/' });
            assert.equal(opaque.resolveWindowHttpOrigin(), 'https://jf.example.com');
            assert.equal(opaque.apiBase(), 'https://jf.example.com', 'apiBase must rebuild http(s) origin from protocol/host when origin is "null" (#59)');
            assert.equal(opaque.isSafeSameOriginUrl('/Items?Limit=1'), true, 'Interceptors must keep working in opaque-origin webOS contexts (#59)');
            assert.equal(opaque.isSafeSameOriginUrl('https://jf.example.com/Users/Me'), true);
            assert.equal(opaque.isSafeSameOriginUrl('https://evil.example.com/Users/Me'), false);
            assert.equal(opaque.isSafeSameOriginUrl('//evil.example.com/x'), false);
            const opaqueFile = runOrigin({ origin: 'null', protocol: 'file:', host: '', pathname: '/index.html' });
            assert.equal(opaqueFile.resolveWindowHttpOrigin(), '');
            assert.equal(opaqueFile.isSafeSameOriginUrl('/Items'), false, 'Relative URLs must fail closed without an http(s) origin (#59)');
            const opaqueApi = runOrigin({ origin: 'null', protocol: 'file:', host: '', pathname: '/index.html' }, { serverAddress: () => 'https://media.example.com:8920/jf' });
            assert.equal(opaqueApi.resolveWindowHttpOrigin(), 'https://media.example.com:8920');
            assert.equal(opaqueApi.isSafeSameOriginUrl('https://media.example.com:8920/jf/Items'), true);

            // Behavioral VM check: opaque origins are never treated as persistent storage
            const lsSrc = 'var localStoragePersistentCache = null;\n' + js01a.slice(js01a.indexOf('    function isLocalStoragePersistent()'), js01a.indexOf('    function loadJson('));
            const lsCtx = vm.createContext({ window: { location: { origin: 'null' } }, localStorage: memStore() });
            vm.runInContext(lsSrc, lsCtx);
            assert.equal(lsCtx.isLocalStoragePersistent(), false, 'Opaque-origin storage must be treated as non-persistent (#59)');
            const lsCtx2 = vm.createContext({ window: { location: { origin: 'https://jf.example.com' } }, localStorage: memStore() });
            vm.runInContext(lsSrc, lsCtx2);
            assert.equal(lsCtx2.isLocalStoragePersistent(), true);

            // Behavioral VM check: Kids profiles & Guest Passes can never enter the Native UI fallback
            const nativeSrc = js01b.slice(js01b.indexOf('    function clearNativeUiFallbackSession()'), js01b.indexOf('    function isStreamFlixRuntimeEnabled()'));
            const runNative = (opts) => {
                const ls = memStore(opts.ls);
                const ss = memStore(opts.ss);
                const parse = (store) => (k, fb) => { const raw = store.getItem(k); return raw ? JSON.parse(raw) : fb; };
                const nCtx = vm.createContext({
                    window: { location: { search: opts.search || '', hash: opts.hash || '#/home' } },
                    state: opts.state || { activeProfile: null, googleUser: null, config: null },
                    localStorage: ls,
                    sessionStorage: ss,
                    loadJson: parse(ls),
                    loadSessionJson: parse(ss),
                    PROFILE_KEY: 'streamflix_active_profile_v64',
                    TAB_PROFILE_KEY: 'streamflix_tab_profile_v1',
                    GOOGLE_KEY: 'streamflix_session_v7',
                });
                vm.runInContext(nativeSrc, nCtx);
                return { result: nCtx.isNativeUiFallbackRequested(), flag: ss.getItem('sf_native_ui_session') };
            };
            assert.deepEqual(runNative({ search: '?sf_native=1' }), { result: true, flag: '1' }, 'Adult sessions may opt into Native UI (#59)');
            assert.deepEqual(runNative({}), { result: false, flag: null });
            assert.deepEqual(runNative({ search: '?sf_native=1', ls: { streamflix_active_profile_v64: JSON.stringify({ id: 'k', isKids: true }) } }), { result: false, flag: null }, 'Kids household profile must refuse ?sf_native=1 (#59)');
            assert.deepEqual(runNative({ ss: { sf_native_ui_session: '1', streamflix_tab_profile_v1: JSON.stringify({ id: 'k', isKids: true }) } }), { result: false, flag: null }, 'Kids tab profile must clear a stale Native UI session (#59)');
            assert.deepEqual(runNative({ search: '?sf_native=1', ls: { streamflix_session_v7: JSON.stringify({ token: 't', authKind: 'guest_pass' }) } }), { result: false, flag: null }, 'Guest Pass must refuse ?sf_native=1 (#59)');
            assert.deepEqual(runNative({ hash: '#/home?sf_native=1', ls: { _deviceId2: 'streamflix-guest-abc-123' } }), { result: false, flag: null }, 'Guest device must refuse sf_native (#59)');
            assert.deepEqual(runNative({ search: '?sf_native=1', state: { activeProfile: null, googleUser: null, config: { isGuestPass: true } } }), { result: false, flag: null });

            // Behavioral VM check: BootGuard restricted-session detection mirrors ClientScript
            const bgRestrictSrc = authCs.slice(authCs.indexOf('  function readStoredJson(storeName, key){{'), authCs.indexOf('  function clearNativeSession(){{'))
                .replace(/\{\{/g, '{').replace(/\}\}/g, '}');
            const runBgRestricted = (ls, ss) => {
                const bCtx = vm.createContext({});
                bCtx.window = { localStorage: memStore(ls), sessionStorage: memStore(ss) };
                vm.runInContext(bgRestrictSrc, bCtx);
                return bCtx.isRestrictedSession();
            };
            assert.equal(runBgRestricted({}, {}), false);
            assert.equal(runBgRestricted({ streamflix_active_profile_v64: JSON.stringify({ isKids: true }) }, {}), true);
            assert.equal(runBgRestricted({}, { streamflix_tab_profile_v1: JSON.stringify({ isKids: true }) }), true);
            assert.equal(runBgRestricted({ streamflix_session_v7: JSON.stringify({ authKind: 'guest_pass' }) }, {}), true);
            assert.equal(runBgRestricted({ _deviceId2: 'streamflix-guest-p1-x' }, {}), true);
            assert.match(authCs, /if \(isRestrictedSession\(\)\) \{\{\s*clearNativeSession\(\);\s*\}\} else if \(!explicitRecovery/, 'BootGuard must refuse sf_native for Kids/Guest sessions (#59)');

            // Behavioral VM check: stale PublicConfig responses are dropped on both sign-in and sign-out races
            const applyHead = js02.slice(js02.indexOf('    function applyConfigFromServerResponse(cfg, sentSessionToken) {'), js02.indexOf('        // Only full PublicConfig')) + '        return "applied";\n    }\n';
            const aCtx = vm.createContext({ state: { config: 'CURRENT', googleUser: null } });
            vm.runInContext(applyHead, aCtx);
            const fullCfg = { hasAccess: true, profiles: [] };
            aCtx.state.googleUser = { token: 'NEW' };
            assert.equal(aCtx.applyConfigFromServerResponse(fullCfg, ''), 'CURRENT', 'Pre-login PublicConfig must not overwrite a newly minted session (#59)');
            aCtx.state.googleUser = null;
            assert.equal(aCtx.applyConfigFromServerResponse(fullCfg, 'OLD'), 'CURRENT', 'Authenticated PublicConfig resolving after sign-out must not restore access (#59)');
            assert.equal(aCtx.applyConfigFromServerResponse(fullCfg, ''), 'applied');
            assert.equal(aCtx.applyConfigFromServerResponse(fullCfg), 'applied');
            aCtx.state.googleUser = { token: 'T' };
            assert.equal(aCtx.applyConfigFromServerResponse(fullCfg, 'T'), 'applied');

            // 12i. Admin & Curation Power Tools (Now Playing/Activity, Artwork Editor, Watch Stats, Outbound Webhooks)
            const ctrlMainP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.cs'), 'utf8');
            const webhookSvcCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixWebhookService.cs'), 'utf8');
            const devicesCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.DevicesAndSessions.cs'), 'utf8');
            const cfgHtmlP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');
            const cfgJs01P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/01-core-and-api.js'), 'utf8');
            const cfgJs02P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/02-profiles-and-devices.js'), 'utf8');
            const js06aP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/06a-header-brand-and-account-menu.js'), 'utf8');
            const js11bP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/11b-manage-media-tools.js'), 'utf8');
            const js13P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/13-user-settings.js'), 'utf8');
            const css06P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/css/06-login-top10-and-detail-modal.css'), 'utf8');
            const css08aP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/css/08a-user-settings-and-theme.css'), 'utf8');
            assert.match(webhookSvcCs, /AllowAutoRedirect = false/, 'Webhook HttpClient must disable redirects');
            assert.match(webhookSvcCs, /ConnectSafeExternalSocketAsync/, 'Webhook socket transport must route through SSRF-safe socket guard');
            assert.match(webhookSvcCs, /X-Gotify-Key/, 'Gotify must send app token via X-Gotify-Key header, never query string');
            assert.match(ctrlMainP3, /\[HttpPost\("Admin\/Webhooks\/Test"\)\][\s\S]{0,600}?IsEffectiveActiveAdmin\(caller\)/, 'Webhook test endpoint must enforce admin authorization');
            assert.match(ctrlMainP3, /hasWebhookSecretToken = !string\.IsNullOrWhiteSpace\(config\.WebhookSecretToken\)/, 'AdminConfig must mask WebhookSecretToken as boolean');
            assert.doesNotMatch(ctrlMainP3, /webhookSecretToken\s*=\s*config\.WebhookSecretToken/, 'AdminConfig/PublicConfig must never echo raw WebhookSecretToken');
            assert.match(devicesCs, /playMethod = rec\.PlayMethod/, 'Active Devices must expose live playback telemetry via reflection');
            assert.match(cfgHtmlP3, /id="StreamFlixNowPlayingBox"[\s\S]*?id="StreamFlixActivityBox"/, 'Admin Console must render Now Playing and Recent Server Activity panels');
            assert.match(cfgHtmlP3, /id="StreamFlixWebhooksSection"[\s\S]*?id="StreamFlixTestWebhookBtn"/, 'Admin Console must expose Outbound Webhook Notifications settings and test button');
            assert.match(cfgJs01P3, /syncWebhookProviderUi/, 'Admin Console JS must adapt fields per webhook provider');
            assert.match(cfgJs02P3, /renderNowPlayingPanel\(\);[\s\S]*?loadServerActivity/, 'Admin Console must load Now Playing controls and Server Activity feed');
            assert.match(js11bP3, /act:\s*'artwork'[\s\S]*?act:\s*'scan_library'/, 'Manage Media must offer Edit artwork and Scan libraries actions');
            assert.doesNotMatch(js11bP3, /\/Images\/Remote\?imageUrl=/, 'Artwork editor must not use removed Jellyfin /Images/Remote endpoint');
            assert.match(js11bP3, /referrerpolicy="no-referrer"[\s\S]{0,200}data-art-fallback=/, 'Artwork editor must render validated provider previews with no-referrer and clean fallback');
            assert.match(js11bP3, /\/RemoteImages\/Download\?type=/, 'Artwork editor must apply artwork via Jellyfin RemoteImages/Download API');
            assert.doesNotMatch(js06aP3, /streamflix-dd-watch-stats|streamflix-dd-notifications|streamflix-dd-downloads/, 'Account menu must stay minimal (Watch Stats, Notifications & Offline Downloads belong in Settings)');
            assert.match(js13P3, /data-bfx-notifications-card="1"[\s\S]*?data-bfx-watch-stats-card="1"[\s\S]*?data-bfx-downloads-card="1"/, 'Settings menu must house Notifications, Watch Stats, and Offline Downloads under Activity & Library');
            assert.match(js13P3, /function openWatchStatsModal\(\)/, 'User Settings must provide Watch Stats & Year in Review modal');
            assert.doesNotMatch(css06P3, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '06 CSS must never combine :hover and :focus-visible');
            assert.doesNotMatch(css08aP3, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '08a CSS must never combine :hover and :focus-visible');

            // Watch Stats: valid ItemFields, JF12 /Items routing, working click-throughs, Guest/Kids isolation, prototype-safe maps
            const statsSrcP3 = js13P3.slice(js13P3.indexOf('function canViewWatchStats()'));
            const js14bP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/14b-dpad-and-command-palette.js'), 'utf8');
            assert.match(statsSrcP3, /return !isGuestPassSession\(\) && !isKidsProfileActive\(\);/, 'Watch Stats must be blocked for every Guest Pass and Kids profile');
            assert.match(statsSrcP3, /function openWatchStatsModal\(\) \{\s*if \(!canViewWatchStats\(\)\)/, 'openWatchStatsModal must fail closed for Guest/Kids sessions');
            assert.match(js13P3, /showStats = canViewWatchStats\(\);[\s\S]{0,2400}showStats \? \(''\s*\+ '\s*<div class="bfx-prefs-feature-card" data-bfx-watch-stats-card="1"/, 'Settings Watch Stats card must be hidden for Guest/Kids sessions');
            assert.match(js14bP3, /if \(canViewWatchStats\(\)\) \{\s*acts\.push\(\{ kind: 'action', title: 'Watch Stats/, 'Command palette must hide Watch Stats for Guest/Kids sessions');
            assert.match(statsSrcP3, /fetchUserItems\(encodeURIComponent\(uid\), 'Filters=IsPlayed&[^']*&Fields=Genres,People,PrimaryImageAspectRatio&/, 'Watch Stats must use fetchUserItems with valid ItemFields only');
            assert.doesNotMatch(statsSrcP3, /apiFetch\('\/Users\/|Fields=[^'&]*(RunTimeTicks|UserData|SeriesName)/, 'Watch Stats must not hit removed JF12 routes or invalid ItemFields');
            assert.match(statsSrcP3, /normalizeGuid\(getActiveUserId\(\)\) !== normalizeGuid\(uid\)/, 'Watch Stats must drop responses after a profile switch');
            assert.match(statsSrcP3, /playedItems = filterItemsForKidsMode\(/, 'Watch Stats must pass played items through the Kids filter');
            assert.match(statsSrcP3, /openHeroDetailModalById\(tid\)/, 'Recently Completed must open the detail modal');
            assert.match(statsSrcP3, /applyBrowseFilter\(\{ kind: 'person', name: pName, id: personBtn\.getAttribute\('data-stats-person-id'\)/, 'Top Cast chips must browse by person id');
            assert.doesNotMatch(statsSrcP3, /openTitleDetailModal|openBrowseFilterView/, 'Watch Stats must not reference nonexistent navigation helpers');
            assert.equal((statsSrcP3.match(/Object\.create\(null\)/g) || []).length, 6, 'Watch Stats count maps must be prototype-free');
            assert.match(statsSrcP3, /uniqueSeries\[it\.SeriesId \|\| it\.SeriesName\] = true;[\s\S]*?seriesCounts\[it\.SeriesName\]/, 'Unique shows must key by SeriesId while Most-Watched lists human-readable names');

            // Artwork editor / Manage Media guards
            assert.match(js11bP3, /function fetchCurrentImages\(\) \{\s*if \(m\.isClosed\(\)\) \{\s*return;/, 'Delayed fetchCurrentImages must no-op after the artwork editor closes');
            assert.match(js11bP3, /includeAllLangs = Boolean\(allLangsCb\.checked\);\s*setPendingDel\(''\);/, 'Language toggle must disarm pending artwork delete');
            assert.match(js11bP3, /applyBusyUrl = String\(chosen\.Url\);\s*setPendingDel\(''\);/, 'Applying artwork must disarm pending artwork delete');
            assert.match(js11bP3, /pendingDelTimer = setTimeout\(function \(\) \{\s*setPendingDel\(''\);/, 'Armed artwork delete must auto-expire');
            assert.match(js11bP3, /function manageRefreshMetadata\(item\) \{\s*if \(!item \|\| !item\.Id \|\| !canManageMediaItems\(\)\) \{/, 'Refresh metadata must check item and admin capability upfront');
            assert.match(js11bP3, /function manageScanLibrary\(\) \{\s*if \(!canManageMediaItems\(\)\) \{/, 'Library scan must check admin capability upfront');
            assert.match(js11bP3, /var imgMode = \(mode === 'scan' && !repImgs\) \? 'Default' : 'FullRefresh';/, 'ReplaceAllImages must use FullRefresh image mode');
            const js11P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/11-media-detail-modal.js'), 'utf8');
            assert.match(js11P3, /modalBackdrop\.appendChild\(moreMenuEl\);[\s\S]{0,900}positionMoreMenu\(\);/, 'Detail modal More menu must portal onto modalBackdrop and position within viewport bounds');
            assert.match(js11P3, /safeCssUrl\(getItemBackdropUrl\(updatedItem, 1600\)\)[\s\S]{0,600}?getItemLogoUrl\(updatedItem, 720\)/, 'onItemEdited must refresh the open detail modal backdrop and logo');

            // Tagged image URLs bust Jellyfin's long-lived image cache after artwork edits
            const js08aP3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/js/08a-playback-and-hub-data.js'), 'utf8').replace(/\r\n/g, '\n');
            const imgUrlSrcP3 = (js08aP3.match(/function buildItemImageUrl\([\s\S]*?function getItemPosterUrl\([\s\S]*?\n {4}\}\n/) || [])[0];
            assert.ok(imgUrlSrcP3, 'Image URL builders must be extractable');
            const imgCtxP3 = vm.createContext({ apiBase: () => '' });
            vm.runInContext(imgUrlSrcP3, imgCtxP3);
            assert.equal(imgCtxP3.getItemPosterUrl({ Id: 'a1', Type: 'Movie', ImageTags: { Primary: 't 1' } }, 300), '/Items/a1/Images/Primary?maxWidth=300&quality=85&tag=t%201');
            assert.equal(imgCtxP3.getItemPosterUrl({ Id: 'e1', Type: 'Episode', SeriesId: 's1', SeriesPrimaryImageTag: 'sp', ImageTags: {} }), '/Items/s1/Images/Primary?maxWidth=420&quality=85&tag=sp');
            assert.equal(imgCtxP3.getItemPosterUrl({ Id: 'a2', Type: 'Movie', ImageTags: {} }), '', 'Untagged items must not request a guaranteed-404 poster');
            assert.equal(imgCtxP3.getItemBackdropUrl({ Id: 'a1', BackdropImageTags: ['b0'] }), '/Items/a1/Images/Backdrop/0?maxWidth=1280&quality=85&tag=b0');
            assert.equal(imgCtxP3.getItemBackdropUrl({ Id: 'e1', Type: 'Episode', SeriesId: 's1' }), '/Items/s1/Images/Backdrop/0?maxWidth=1280&quality=85');

            // Chromium 83 / QtWebEngine 5.15 fallbacks
            assert.match(css06P3, /html\.bfx-no-flex-gap \.bfx-art-card-foot > \* \+ \*/, 'Artwork cards need flex-gap fallbacks');
            assert.match(css06P3, /@supports not \(aspect-ratio: 1 \/ 1\) \{\s*\.bfx-art-cur-thumb \{ height:/, 'Artwork thumbs need aspect-ratio fallbacks');
            assert.match(css08aP3, /html\.bfx-no-flex-gap \.bfx-stats-body > \* \+ \*/, 'Watch Stats layout needs flex-gap fallbacks');
            assert.match(css08aP3, /@supports not \(aspect-ratio: 1 \/ 1\) \{\s*\.bfx-stats-recent-item img \{ height:/, 'Watch Stats posters need aspect-ratio fallbacks');

            // Webhook secret hygiene, TLS policy pools, header safety, and session-merge correctness
            const hubCsP3 = readCtrl('HubBootstrap');
            const cfgJs03P3 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/03-diagnostics-and-config.js'), 'utf8');
            assert.match(hubCsP3, /webhookUrl = includeSecrets \? [^\n]* : null,[\s\S]{0,200}webhookSecondaryKey = includeSecrets \? [^\n]* : null,/, 'Sanitized backups must redact webhook URL and routing key');
            assert.match(hubCsP3, /else if \(whProviderChanged\)\s*\{\s*config\.WebhookUrl = string\.Empty;/, 'Sanitized imports that switch provider must drop the previous webhook URL');
            assert.match(ctrlMainP3, /webhookUrl = StreamFlixWebhookService\.MaskWebhookUrlForDisplay\(config\.WebhookUrl\)/, 'AdminConfig must mask Discord webhook tokens');
            assert.match(ctrlMainP3, /clear \|\| \(\(providerChanged \|\| pathChanged\) && !hasExplicitNewToken\)/, 'Provider or Ntfy path changes must drop the stored webhook token unless a new one is supplied');
            assert.match(ctrlMainP3, /request\?\.WebhookAllowSelfSignedCerts \?\? config\.WebhookAllowSelfSignedCerts/, 'Webhook test must honor the unsaved self-signed checkbox');
            assert.match(webhookSvcCs, /StrictTlsHttpClient = CreateWebhookHttpClient\(allowSelfSignedCerts: false\)[\s\S]*?LanSelfSignedHttpClient = CreateWebhookHttpClient\(allowSelfSignedCerts: true\)/, 'Webhook TLS policies must use separate connection pools');
            assert.doesNotMatch(webhookSvcCs, /Plugin\.Instance\?\.Configuration\?\.WebhookAllowSelfSignedCerts/, 'Certificate validation must not read live config mid-request');
            assert.match(webhookSvcCs, /catch \(HttpRequestException ex\) when \(ex\.InnerException is InvalidOperationException blocked\)/, 'SSRF socket rejections must surface as 400');
            assert.match(webhookSvcCs, /=\?UTF-8\?B\?/, 'Non-ASCII Ntfy titles must be RFC 2047 encoded');
            assert.match(cfgJs03P3, /webhookAllowSelfSignedCerts: Boolean\(\$\('#WebhookAllowSelfSignedCerts'\)/, 'Admin Console must send the self-signed checkbox with webhook tests');
            assert.match(devicesCs, /sess\.NowPlayingItem != null \|\| string\.IsNullOrEmpty\(rec\.NowPlaying\)/, 'Idle sessions must never replace the playing session id');
            assert.match(devicesCs, /rec\.IsPaused = false;\s*rec\.PlayMethod = string\.Empty;\s*rec\.PositionTicks = 0;\s*rec\.TranscodeVideoCodec = string\.Empty;\s*rec\.TranscodeAudioCodec = string\.Empty;/, 'Playback telemetry must reset per playing session');
            for (const part of ['Auth', 'OidcAndRelay', 'SeerrAndShowcase', 'WatchParty', 'GuestPasses']) {
                assert.match(readCtrl(part), /SafeActorLabel\(/, part + ' webhook payloads must mask email-like actor labels');
            }
            assert.equal((fs.readFileSync(path.join(ctrlDir, 'StreamFlixController.Auth.cs'), 'utf8').match(/EventDeviceLogin/g) || []).length, 5, 'Every password, Google, recovery, and Quick Connect sign-in must emit device-login webhooks');

            // Admin Console: Show All loads activity, timer stops on unmount, no window.prompt, validation-aligned readiness
            assert.match(cfgJs01P3, /if \(next === 'devices' \|\| next === 'all'\) \{\s*loadActiveDevices\(\);\s*loadServerActivity\(\);/, 'Show All must load devices and server activity');
            assert.match(cfgJs02P3, /if \(!page\.isConnected \|\| \(activeConfigTab !== 'devices' && activeConfigTab !== 'all'\)\)[\s\S]{0,300}if \(document\.hidden\)/, 'Auto-refresh must stop on unmount and pause while hidden');
            assert.doesNotMatch(configJs, /window\.prompt\('Send an on-screen/, 'Now Playing messages must use the in-page prompt');
            assert.match(cfgHtmlP3, /id="StreamFlixConfirmInput"/, 'Confirm modal must provide an inline text input');
            assert.match(cfgJs01P3, /function isWebhookSecretBound\(\)[\s\S]{0,400}webhookSavedProvider[\s\S]{0,200}webhookSavedOrigin/, 'Saved-token hint must follow provider and origin changes');

            // 13. Complete Media Hubs (Book/Comic Reader, Music & Audiobooks, Photos Lightbox, Custom Playlists)
            const bookSvcCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixBookReaderService.cs'), 'utf8');
            const bookCtrlCs = readCtrl('Books');
            const filterP2 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixStartupFilter.cs'), 'utf8');
            const js07cP2 = fs.readFileSync(path.join(jsDir, '07c-mobile-dock-and-audio-miniplayer.js'), 'utf8');
            const js09dP2 = fs.readFileSync(path.join(jsDir, '09d-media-hubs-and-readers.js'), 'utf8');
            const js09bP2 = fs.readFileSync(path.join(jsDir, '09b-livetv-and-hub-render.js'), 'utf8');
            const js11P2 = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const css08dP2 = fs.readFileSync(path.join(cssDir, '08d-media-hubs-and-readers.css'), 'utf8');

            assert.match(bookSvcCs, /DtdProcessing = DtdProcessing\.Prohibit[\s\S]{0,120}XmlResolver = null/, 'Book reader XML parser must prohibit DTDs and null XmlResolver');
            assert.match(bookCtrlCs, /IsGuestSession\(caller\)[\s\S]*?scope\.Any\(p => p\.IsKids\)[\s\S]*?IsItemVisibleCompat\(item, user\)[\s\S]*?IsItemInAllowedLibraries\(/, 'Book reader endpoints must enforce Guest, Kids, visibility, and allowed-library ACLs');
            assert.match(bookCtrlCs, /errorCode = StreamFlixErrorCodes\.ProfileActivationForbidden/, 'Book reader Kids denial must use the profile error code, not the Watch Together mapping');
            assert.equal((bookCtrlCs.match(/Response\.Headers\["Content-Security-Policy"\]/g) || []).length, 3, 'Book reader Page, Asset, and Pdf responses must send a Content-Security-Policy');
            assert.match(bookSvcCs, /WebUtility\.HtmlDecode/, 'EPUB named HTML entities must be decoded to numeric references');
            assert.match(filterP2, /HttpMethods\.IsDelete\(method\)[\s\S]{0,120}SegmentEquals\(segments\[n - 1\], "Items"\)[\s\S]{0,200}NormalizeGuidId\(segments\[n - 1\]\)/, 'StartupFilter must block Guest and Kids DELETE /Items and /Items/{id}');
            assert.doesNotMatch(bookCtrlCs, /path\s*=\s*bookItem\.Path|bookItem\.Path\s*\}/, 'Book reader responses must never leak local filesystem paths');
            assert.match(filterP2, /IsPlaylistMutationRequest\(method, reqPath\)[\s\S]{0,200}TryRejectRestrictedUserEndpointAsync\(context, "create or modify playlists"\)/, 'StartupFilter must block Guest and Kids playlist mutations');
            assert.match(js09dP2, /function openStreamFlixBookReader\([\s\S]*?URL\.revokeObjectURL/, 'Built-in Book Reader must clean up Blob URLs on teardown');
            assert.match(js09dP2, /function buildMusicHubHtml\(\)[\s\S]*?function openMusicAlbumDetailModal\([\s\S]*?function openMusicArtistDetailModal\(/, 'Music & Audiobooks hub must provide Albums, Artists, Songs, and Audiobooks views');
            assert.match(js09dP2, /function buildPhotosHubHtml\(\)[\s\S]*?function openPhotoLightbox\(/, 'Photos & Home Videos hub must provide gallery and fullscreen lightbox');
            assert.match(js09dP2, /function openAddToPlaylistModal\([\s\S]*?function openPlaylistDetailModal\(/, 'Custom Playlists must support creation, addition, reordering, and deletion');
            assert.match(js07cP2, /id="bfx-audio-drawer"[\s\S]*?id="bfx-mp-shuffle"[\s\S]*?id="bfx-mp-repeat"[\s\S]*?id="bfx-mp-speed"[\s\S]*?id="bfx-mp-xfade"/, 'Audio mini-player must include Shuffle, Repeat, Speed, Crossfade, and expandable Queue/Lyrics/Chapters drawer');
            assert.match(js07cP2, /\/Audio\/' \+ encodeURIComponent\(item\.Id\) \+ '\/Lyrics/, 'Audio mini-player must fetch synced Jellyfin lyrics');
            assert.match(js09bP2, /cat === 'music'[\s\S]*?cat === 'photos'[\s\S]*?cat === 'playlists'/, 'Hub renderer must mount Music, Photos, and Playlists views');
            assert.match(js11P2, /id="streamflix-modal-playlist-btn"/, 'Detail modal More menu must include Add to Playlist');
            assert.doesNotMatch(css08dP2, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '08d CSS must never combine :hover and :focus-visible');
            assert.match(css08dP2, /@supports not \(aspect-ratio: 1 \/ 1\)/, '08d CSS must include legacy aspect-ratio fallbacks');
            assert.match(css08dP2, /html\.bfx-no-flex-gap/, '08d CSS must include flex-gap fallbacks');
            assert.match(css08dP2, /body\.bfx-has-miniplayer #streamflix-cinema-hub/, '08d CSS must reserve scroll clearance for the audio mini-player');
            assert.match(css08dP2, /html\.bfx-in-video [^{]*\.bfx-br-overlay[\s\S]{0,400}display: none !important/, 'Reader, lightbox, and mini-player must hide during video playback');

            // 13a. Media hub hardening: SSO binary fetches, stale-response guards, Blob cleanup, playlist/queue sync
            const js08aP2 = fs.readFileSync(path.join(jsDir, '08a-playback-and-hub-data.js'), 'utf8');
            const js09aP2 = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            assert.match(js09dP2, /function fetchAuthenticatedBlobUrl\([\s\S]{0,400}'Accept': '\*\/\*'[\s\S]{0,300}X-StreamFlix-Session[\s\S]{0,200}init\.signal = o\.signal[\s\S]{0,950}o\.isStale\(\)[\s\S]{0,80}URL\.revokeObjectURL/, 'Book reader binary fetches must send the StreamFlix session, accept any type, abort, and revoke late Blob URLs');
            assert.match(js09dP2, /function openStreamFlixBookReader\([\s\S]{0,800}state\.activeBookReaderClose\(\)/, 'Re-opening the reader must tear down the previous instance');
            assert.match(js09dP2, /function openPhotoLightbox\([\s\S]{0,800}state\.activeLightboxClose\(\)/, 'Re-opening the lightbox must tear down the previous instance');
            assert.match(js09dP2, /var seq = \+\+chapterReqSeq;[\s\S]{0,120}seq !== chapterReqSeq/, 'EPUB chapter loads must drop out-of-order responses');
            assert.match(js09dP2, /if \(pageInFlight\[key\]\)[\s\S]{0,1200}isStrip \? 16 : 14[\s\S]{0,200}isStrip \? 13 : 6/, 'CBZ page fetches must dedupe and keep the vertical strip window alive');
            ['music', 'photos', 'playlists'].forEach((k) => {
                assert.match(js09dP2, new RegExp(`var seq = \\+\\+mediaHubReqSeq\\.${k};[\\s\\S]*?seq !== mediaHubReqSeq\\.${k}[\\s\\S]{0,200}isMediaHubUserCurrent\\(auth\\.userId\\)`), `${k} hub loader must ignore stale or cross-profile responses`);
            });
            assert.match(js09dP2, /function resetMediaHubState\(\) \{\s*mediaHubReqSeq\.music\+\+;\s*mediaHubReqSeq\.photos\+\+;\s*mediaHubReqSeq\.playlists\+\+;\s*mediaHubPlaylistsPromise = null;/, 'Profile reset must invalidate in-flight media hub loads');
            assert.match(js09dP2, /mh\.playlistsLoadingFor === key && mediaHubPlaylistsPromise\)\s*\{\s*return mediaHubPlaylistsPromise;/, 'Concurrent playlist loads must share the in-flight promise');
            assert.match(js09dP2, /playStreamFlixAudioQueue\(audioOnly, audioOnly\.indexOf\(target\)/, 'Playlist rows must map the clicked index into the audio-only queue');
            assert.match(js09dP2, /playStreamFlixAudioQueue\(plItems\.slice\(\), [^;]*\{ shuffle: Boolean\(shuffled\) \}\)/, 'Audio playlist shuffle must be owned by the mini-player');
            assert.doesNotMatch(js09dP2, /setTimeout\(renderSlide/, 'Lightbox favorite must update from the request result, not a timer');
            assert.doesNotMatch(js09dP2, /getItemPosterUrl\(m, 520\) \|\| buildItemImageUrl/, 'Gallery tiles without artwork must use an icon fallback');
            assert.match(js07cP2, /\/Audio\/' \+ encodeURIComponent\(cur\.Id\) \+ '\/stream\?static=true/, 'Mini-player fallback must use the static audio stream');
            assert.doesNotMatch(js07cP2, /\/Download' \+/, 'Mini-player fallback must not require download permission');
            assert.match(js07cP2, /if \(!isAutoAdvance \|\| !audioMiniState\.crossfadeFading/, 'Manual track starts must reset crossfade volume');
            assert.match(js07cP2, /audioMiniState\.origQueue\.indexOf\(removed\)/, 'Queue removal must also update the un-shuffle order');
            assert.match(js08aP2, /function fetchUserItems\([\s\S]{0,1200}ChildCount[\s\S]{0,200}fetchUserItems\(uid, stripped\)/, 'Item queries must retry without ChildCount on stricter servers');
            assert.match(js08aP2, /function toggleFavoriteItem\([\s\S]{0,600}return apiFetch\('\/UserFavoriteItems\//, 'toggleFavoriteItem must return its request promise');
            assert.match(js09aP2, /excluded = \{ music: 1, audiobooks: 1, photos: 1, homevideos: 1,/, 'Home video libraries must route to the Photos hub, not a library pill');
            assert.match(js09bP2, /hubRestricted && \(ct === 'music' \|\| ct === 'audiobooks' \|\| ct === 'photos' \|\| ct === 'homevideos' \|\| ct === 'playlists'\)/, 'My Media must hide media hub libraries in Kids and Watch Party guest sessions');

            // 14. Discovery, Social & Ecosystem (Watch Party Chat/Reactions/Queue, Calendar, Notifications, Filmography, Recommendations, Multi-Day EPG/Series Rules, Downloads Queue, Companion SDK docs)
            const wpSvcP4 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixWatchPartyService.cs'), 'utf8');
            const wpCtrlP4 = readCtrl('WatchParty');
            const recSvcP4 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixRecommendationService.cs'), 'utf8');
            const recCtrlP4 = readCtrl('Recommendations');
            const startupFilterP4 = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Services/StreamFlixStartupFilter.cs'), 'utf8');
            const clientApiP4 = readCtrl('ClientApi');
            const js12eP4 = fs.readFileSync(path.join(jsDir, '12e-discovery-social-and-downloads.js'), 'utf8');
            const css08eP4 = fs.readFileSync(path.join(cssDir, '08e-discovery-social.css'), 'utf8');
            const sdkDocP4 = fs.readFileSync(path.join(rootDir, 'docs/wiki/Custom-Client-API.md'), 'utf8');

            assert.match(wpSvcP4, /action == "chat"[\s\S]*?action == "react"[\s\S]*?case "queue_add":[\s\S]*?case "queue_play_next":/, 'Watch Party service must support chat, allowlisted reactions, and shared Up Next queue');
            assert.match(wpCtrlP4, /isQueueMutation[\s\S]{0,600}guest_pass_restricted[\s\S]*?room\.UpNextQueue\.Clear\(\)/, 'Watch Party controller must block Guest Pass queue edits and redact Up Next queue for guests');
            assert.match(recSvcP4, /MaxPerRecipient = 30[\s\S]*?MaxTotalEntries = 200/, 'Recommendations store must stay bounded');
            assert.match(recCtrlP4, /var recipientUser = GetUserByIdString\(recipientProfile\.JellyfinUserId\);[\s\S]{0,120}recipientUser == null[\s\S]{0,120}IsUserDisabledCompat\(recipientUser\)[\s\S]{0,80}IsRecommendationVisibleToProfile\(libItem, recipientUser, recipientProfile\)/, 'Recommendations endpoint must fail closed on unlinked/disabled recipients and enforce recipient ACL checks');
            assert.match(recCtrlP4, /IsRecommendableItemType\(item\.GetType\(\)\.Name, profile\.IsKids\)[\s\S]{0,80}IsKidsSafeItem\(item\)[\s\S]{0,80}IsItemVisibleCompat\(item, user\)[\s\S]{0,120}IsItemInAllowedLibraries\(/, 'Recommendation visibility must enforce item-type allowlist, Kids ratings, and library ACLs');
            assert.match(recCtrlP4, /return requested != null && eligible\.Contains\(requested\) \? requested : null;/, 'Recommendation profile resolution must fail closed instead of falling back to another linked profile');
            assert.doesNotMatch(recCtrlP4, /code = "invalid_targets"/, 'Recommendations must use invalid_payload, not the Watch Party invalid_targets code');
            assert.match(clientApiP4, /\[HttpPost\("Api\/v1\/Recommendations"\)\][\s\S]*?\[HttpPost\("Api\/v1\/Recommendations\/Read"\)\][\s\S]*?\[HttpDelete\("Api\/v1\/Recommendations\/\{recommendationId\}"\)\]/, 'Custom Client API v1 must expose recommendation mutations');
            assert.match(wpCtrlP4, /FindPlayNextTarget\(preRoom, queueEntryId\)[\s\S]{0,200}CanCallerSeeWatchPartyItem\(caller, resolvedProfile, target\.ItemId\)[\s\S]{0,120}WatchPartyMediaForbidden\(\)[\s\S]*?StreamFlixWatchPartyService\.ApplyCommand\(/, 'queue_play_next must validate the target entry before mutating room media');
            assert.match(wpCtrlP4, /BindOrRevokeWatchPartyGuestPassesOnMediaChangeAsync[\s\S]{0,400}if \(!IsWatchPartyRoomVisibleToCaller\(caller, resolvedProfile, room\)\)/, 'Guest Pass rebind/revoke must run before the post-command visibility check');
            assert.match(startupFilterP4, /SegmentEquals\(segments\[i \+ 1\], "Recordings"\)/, 'StartupFilter must block Guest/Kids DVR recording deletion');
            assert.match(startupFilterP4, /IsLiveTvRecordingMutationRequest\(method, reqPath\)[\s\S]{0,180}TryRejectRestrictedUserEndpointAsync/, 'StartupFilter must block Guest Passes and Kids profiles from mutating Live TV timers or series rules');
            assert.match(clientApiP4, /\[HttpGet\("Api\/v1\/Recommendations"\)\]/, 'Custom Client API v1 must expose profile recommendations');
            assert.match(js12eP4, /function sendWatchPartyChatMessage\([\s\S]*?function buildUpcomingCalendarHtml\([\s\S]*?function openRecommendToProfileModal\([\s\S]*?function openNotificationsCenterModal\([\s\S]*?function loadRichPersonFilmographyExtras\([\s\S]*?function buildLiveTvSeriesRulesHtml\([\s\S]*?function openDownloadsQueueModal\(/, '12e module must provide all Discovery, Social, and Downloads features');
            assert.match(js09bP2, /data-epg-day="[\s\S]*?id: 'series', label: 'Series Rules'[\s\S]*?data-cs-view="calendar"/, 'Hub renderer must include 7-day EPG switcher, Series Rules tab, and Upcoming Calendar toggle');
            assert.match(js11P2, /id="streamflix-modal-record-series-btn"[\s\S]*?id="streamflix-modal-recommend-btn"/, 'Detail modal must expose Record Series and Recommend to Profile actions');
            assert.doesNotMatch(css08eP4, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '08e CSS must never combine :hover and :focus-visible');
            assert.match(css08eP4, /html\.bfx-no-flex-gap/, '08e CSS must include flex-gap fallbacks');
            assert.match(sdkDocP4, /class StreamFlixClient[\s\S]*?class StreamFlixCompanionClient[\s\S]*?\/StreamFlix\/Api\/v1\/Recommendations/, 'Custom Client API wiki must include TypeScript, Swift, and Kotlin SDK examples');

            // 15. Page-by-page Book Reader, HTML5 video black letterbox canvas, hero YouTube visibility, wizard gate & OSD header isolation
            const js09dBr = fs.readFileSync(path.join(jsDir, '09d-media-hubs-and-readers.js'), 'utf8');
            const js07cVid = fs.readFileSync(path.join(jsDir, '07c-mobile-dock-and-audio-miniplayer.js'), 'utf8').replace(/\r\n/g, '\n');
            const js01bWiz = fs.readFileSync(path.join(jsDir, '01b-api-and-auth-transport.js'), 'utf8');
            const css08dBr = fs.readFileSync(path.join(cssDir, '08d-media-hubs-and-readers.css'), 'utf8');
            const css03aHdr = fs.readFileSync(path.join(cssDir, '03a-header-and-account-menu.css'), 'utf8');
            const css09bSaf = fs.readFileSync(path.join(cssDir, '09b-livetv-fallbacks-and-safeguards.css'), 'utf8');
            assert.match(js09dBr, /function turnEpubPage\(delta\)[\s\S]*?function goToEpubPage\([\s\S]*?function relayoutEpubPages\(/, 'Book Reader must implement true page-by-page EPUB pagination');
            assert.match(js09dBr, /popEl\.addEventListener\('click', function \(ev\) \{\s*ev\.stopPropagation\(\);\s*\}\);/, 'Book Reader Aa popover must stop click propagation so inner re-renders do not auto-close the popover');
            assert.match(js09dBr, /var stageW = Math\.floor\(stageEl\.clientWidth \|\| window\.innerWidth \|\| 0\);[\s\S]{0,220}shellEl\.classList\.toggle\('is-spread', useSpread\);[\s\S]{0,160}var vw = Math\.floor\(viewportEl\.clientWidth\);/, 'Book Reader spread relayout must toggle is-spread before measuring viewport width');
            assert.match(css08dBr, /body\.bfx-active #bfx-book-reader \.bfx-br-epub-article h1[\s\S]{0,400}font-family: inherit !important;[\s\S]{0,120}color: var\(--bfx-br-heading\) !important;/, 'Book Reader headings must beat global Netflix Sans !important rules across all themes');
            assert.match(css03aHdr, /body\.bfx-active:not\(\.streamflix-on-home\):not\(\.bfx-admin-route\):not\(\.streamflix-in-video-player\) \.skinHeader/, 'Scrolled/non-home frosted header rule must not paint a stuck bar over #/video');
            assert.match(css03aHdr, /\.bfx-hero-yt-wrap\s*\{[\s\S]{0,260}opacity:\s*0;\s*visibility:\s*hidden;[\s\S]{0,160}\.bfx-hero-yt-wrap\.is-playing\s*\{\s*opacity:\s*1;\s*visibility:\s*visible;/, 'Hero YouTube preview iframe must stay visibility:hidden until playback starts');
            assert.match(css09bSaf, /html:not\(\.bfx-native-exo-playing\):not\(\.layout-tv\) body\.bfx-active\.streamflix-in-video-player\.bfx-html5-video-surface:not\(\.bfx-native-exo-playing\):not\(\.bfx-tv-mode\) \.videoPlayerContainer:not\(\.hide\):not\(\.backdropPlayerContainer\)[\s\S]{0,360}background-color: #000000 !important;/, 'Standard browser HTML5 <video> letterbox canvas must stay pitch-black even with Jellyfin html.transparentDocument');
            assert.match(css09bSaf, /html:not\(\.bfx-native-exo-playing\):not\(\.layout-tv\) body\.bfx-active\.streamflix-in-video-player:not\(\.bfx-native-exo-playing\):not\(\.bfx-tv-mode\):not\(\.bfx-native-shell\) \.videoPlayerContainer:not\(\.hide\):not\(\.backdropPlayerContainer\):has\(video\.htmlvideoplayer\[src\]:not\(\[src=""\]\):not\(\.hide\)\)/, 'Frame-0 :has() HTML5 letterbox rule must exclude native-shell WebViews and empty placeholder <video> nodes');
            assert.match(js01bWiz, /function isJellyfinStartupWizardRoute\(\)[\s\S]{0,220}state\.config\.startupWizardPending !== true/, 'First-run Jellyfin wizard bypass must fail closed unless server reports startupWizardPending === true');

            // VM verification of hasActiveHtml5VideoSurface() across standard browser (with Jellyfin transparentDocument), iOS WKWebView native shell, empty <video>, JMP, ExoPlayer, and Smart TV
            const html5HostSrc = (js07cVid.match(/function isNativeHybridVideoHost\(\) \{[\s\S]*?\n {4}\}\n/) || [])[0];
            const html5SurfSrc = (js07cVid.match(/function hasActiveHtml5VideoSurface\(inVideo\) \{[\s\S]*?\n {4}\}\n/) || [])[0];
            assert.ok(html5HostSrc && html5SurfSrc, 'isNativeHybridVideoHost() and hasActiveHtml5VideoSurface() must exist in 07c-mobile-dock-and-audio-miniplayer.js');
            const probeHtml5Surface = ({ inVideo = true, docClasses = [], bodyClasses = [], isTv = false, isJmp = false, winProps = {}, videos = [] } = {}) => {
                const docSet = new Set(docClasses);
                const bodySet = new Set(bodyClasses);
                const ctx = vm.createContext({
                    window: { ...winProps },
                    detectTvEnvironment: () => isTv,
                    isJellyfinMediaPlayerApp: () => isJmp,
                    isVideoPlayerActive: () => inVideo,
                    syncHtml5VideoSurfaceClass: () => {},
                    document: {
                        documentElement: { classList: { contains: (c) => docSet.has(c) } },
                        body: { classList: { contains: (c) => bodySet.has(c), toggle: () => {} } },
                        querySelectorAll: () => videos.map((v) => ({
                            currentSrc: '',
                            srcObject: null,
                            readyState: 0,
                            videoWidth: 0,
                            offsetWidth: 1280,
                            offsetHeight: 720,
                            attrs: {},
                            getAttribute(k) { return this.attrs[k] || null; },
                            setAttribute(k, val) { this.attrs[k] = String(val); },
                            closest: () => null,
                            querySelector: () => null,
                            addEventListener: () => {},
                            ...v,
                        })),
                    },
                });
                return vm.runInContext(`${html5HostSrc}\n${html5SurfSrc}\nhasActiveHtml5VideoSurface(${Boolean(inVideo)});`, ctx);
            };
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], videos: [{ currentSrc: 'blob:http://localhost/1', readyState: 4, videoWidth: 1920 }] }), true, 'Desktop/mobile browser HTML5 <video> must activate black letterbox surface even when Jellyfin sets html.transparentDocument');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], videos: [{ attrs: { src: 'http://localhost:18096/Videos/1/stream' }, readyState: 0 }] }), true, 'Populated src browser HTML5 <video> must activate black letterbox surface before first frame');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], videos: [{}] }), false, 'Empty placeholder <video class="htmlvideoplayer"> must never activate black letterbox surface');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], videos: [{ currentSrc: 'blob:http://localhost/1', offsetWidth: 0, offsetHeight: 0 }] }), false, 'Collapsed 0x0 hidden <video> must never activate black letterbox surface');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], winProps: { NativeShell: {} }, videos: [{ attrs: { src: 'http://localhost/stub' }, readyState: 0, videoWidth: 0 }] }), false, 'Native WebView shell (iOS WKWebView) with unloaded/empty video.htmlvideoplayer stub must stay transparent');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], winProps: { webkit: { messageHandlers: {} } }, videos: [{}] }), false, 'iOS WKWebView mounting an empty video.htmlvideoplayer node must stay transparent');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], winProps: { NativeShell: {} }, videos: [{ currentSrc: 'http://localhost/1', readyState: 4, videoWidth: 1280 }] }), true, 'Native WebView actually decoding HTML5 video frames (videoWidth > 0 && readyState >= 2) gets black letterbox bars');
            assert.equal(probeHtml5Surface({ docClasses: ['transparentDocument'], isJmp: true, videos: [{ currentSrc: 'http://localhost/1', readyState: 4, videoWidth: 1280 }] }), false, 'Jellyfin Media Player (mpv) must always stay transparent');
            assert.equal(probeHtml5Surface({ docClasses: ['bfx-native-exo-playing'], videos: [{ currentSrc: 'blob:http://localhost/1', readyState: 4, videoWidth: 1920 }] }), false, 'Android ExoPlayer must stay transparent');
            assert.equal(probeHtml5Surface({ docClasses: ['layout-tv'], videos: [{ currentSrc: 'blob:http://localhost/1', readyState: 4, videoWidth: 1920 }] }), false, 'TV layout must stay transparent');
            assert.equal(probeHtml5Surface({ isTv: true, videos: [{ currentSrc: 'blob:http://localhost/1', readyState: 4, videoWidth: 1920 }] }), false, 'Smart TV environment must stay transparent');

            // Poster & Card Media Badges: CSS order, legacy CSS3 safety, full config persistence, shared parser, and VM rendering
            const idx08f = cssFiles.indexOf('08f-poster-media-badges.css');
            const idx09bLast = cssFiles.indexOf('09b-livetv-fallbacks-and-safeguards.css');
            assert.ok(idx08f >= 0 && idx08f < idx09bLast, '08f-poster-media-badges.css must load before 09b transparency safeguards');
            const css08f = fs.readFileSync(path.join(cssDir, '08f-poster-media-badges.css'), 'utf8');
            assert.doesNotMatch(css08f, /:hover,\s*[^{]*:focus-visible|:focus-visible,\s*[^{]*:hover/, '08f badge CSS must split :hover and :focus-visible');
            assert.doesNotMatch(css08f, /:not\([^)]*,[^)]*\)/, '08f badge CSS must not use CSS4 :not(a, b)');
            assert.match(css08f, /html\.bfx-no-flex-gap \.bfx-spec-pills/, '08f badge CSS must include html.bfx-no-flex-gap fallbacks');
            assert.match(css08f, /@media \(max-width: 640px\)[\s\S]*?\.bfx-spec-item\.is-rank-3/, '08f badge CSS must auto-trim 3rd badge on phones <= 640px');

            const js08bBadges = fs.readFileSync(path.join(jsDir, '08b-search-and-hub-cards.js'), 'utf8').replace(/\r\n/g, '\n');
            const js11Badges = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const js09aBadges = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            const cfgHtmlBadges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');
            const cfgJs03Badges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/03-diagnostics-and-config.js'), 'utf8');
            const cfgJs04Badges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/04-wizard-proxy-and-save.js'), 'utf8');
            const pluginCsBadges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Plugin.cs'), 'utf8');
            const hubBootCsBadges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Controllers/StreamFlixController.HubBootstrap.cs'), 'utf8');

            assert.match(js11Badges, /extractItemMediaSpecs\(fullItem\)/, 'Detail modal must reuse shared extractItemMediaSpecs parser');
            assert.match(js09aBadges, /data-vis-badge-style=/, 'Appearance modal must expose per-profile Poster Badges override');
            assert.match(cfgHtmlBadges, /id="StreamFlixCardBadgePreview"[\s\S]*?id="CardBadgeStyle"|id="CardBadgeStyle"[\s\S]*?id="StreamFlixCardBadgePreview"/, 'Admin Console must expose CardBadgeStyle controls and live preview');
            assert.match(cfgJs03Badges, /function renderCardBadgePreview\(\)/, 'Admin Console JS must render live poster badge preview');
            assert.match(cfgJs04Badges, /cardBadgeStyle:[\s\S]*?cardBadgeShowStatus:/, 'Admin Console Save must persist all CardBadge settings');
            assert.match(pluginCsBadges, /nameof\(PluginConfiguration\.CardBadgeStyle\)[\s\S]*?nameof\(PluginConfiguration\.CardBadgeShowStatus\)/, 'Plugin.cs XML recovery must restore all CardBadge settings');
            assert.match(hubBootCsBadges, /cardBadgeStyle = NormalizeCardBadgeStyle\(config\.CardBadgeStyle\)[\s\S]*?cardBadgeShowStatus = config\.CardBadgeShowStatus/, 'Backup Export must include all CardBadge settings');

            const badgeHelpersMatch = js08bBadges.match(/var CARD_BADGE_GLYPHS = \{[\s\S]*?function buildPosterCardHtml\(item\)/);
            assert.ok(badgeHelpersMatch, 'Card badge helpers must be extractable from 08b-search-and-hub-cards.js');
            const badgeHelpersSrc = badgeHelpersMatch[0].replace(/\n    function buildPosterCardHtml\(item\)$/, '');
            const runBadgeVm = (cfgOverride, profStyle, itemObj, optsObj) => {
                const ctx = vm.createContext({
                    state: { config: { cardBadgeStyle: 'pills', cardBadgeIconMode: 'icons', cardBadgeTone: 'monochrome', cardBadgeShowResolution: true, cardBadgeIncludeHd: false, cardBadgeShowVideoRange: true, cardBadgeShowAudio: true, cardBadgeIncludeSurround: false, cardBadgeShowStatus: true, ...cfgOverride }, itemCache: {} },
                    getEffectiveVisualPrefs: () => ({ cardBadgeStyle: profStyle || '' }),
                    normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
                    escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
                });
                vm.runInContext(badgeHelpersSrc, ctx);
                return {
                    specs: ctx.extractItemMediaSpecs(itemObj),
                    res: ctx.buildCardMediaBadgesResult(itemObj, optsObj || {}),
                };
            };
            const sample4k = { Id: 'm1', Type: 'Movie', MediaSpecs: { res: '4K', hdr: 'DV', audio: 'ATMOS' } };
            const sampleHd = { Id: 'm2', Type: 'Movie', MediaStreams: [{ Type: 'Video', Width: 1920, Height: 1080, VideoRange: 'SDR' }, { Type: 'Audio', Channels: 6, Codec: 'ac3' }] };
            const rPills = runBadgeVm({}, '', sample4k);
            assert.match(rPills.res.html, /bfx-spec-pills tone-monochrome/, 'Default style renders monochrome frosted micro-pills');
            assert.match(rPills.res.html, /is-mark-4k[\s\S]*is-mark-dolby[\s\S]*VISION[\s\S]*is-mark-dolby[\s\S]*ATMOS/, 'Default iconMode=icons renders authentic downloaded 4K, Dolby Vision, and Dolby Atmos SVG marks');
            assert.match(rPills.res.html, /is-rank-1[\s\S]*data-spec-label="4K"[\s\S]*is-rank-2[\s\S]*data-spec-label="DV"[\s\S]*is-rank-3[\s\S]*data-spec-label="ATMOS"/, 'Renders up to 3 ranked specs on desktop');
            const rDtsHdr = runBadgeVm({}, '', { Id: 'm4', Type: 'Movie', MediaSpecs: { res: '4K', hdr: 'HDR10', audio: 'DTS:X' } });
            assert.match(rDtsHdr.res.html, /is-mark-hdr10[\s\S]*is-mark-dts[\s\S]*:X/, 'Renders authentic downloaded HDR10 and DTS:X monochrome SVG marks');
            const rText = runBadgeVm({ cardBadgeIconMode: 'text', cardBadgeTone: 'subtle_tint' }, '', sample4k);
            assert.doesNotMatch(rText.res.html, /<svg/, 'iconMode=text omits SVG glyphs');
            assert.match(rText.res.html, /tone-subtle_tint/, 'subtle_tint tone class applied');
            const rStrip = runBadgeVm({ cardBadgeStyle: 'strip' }, '', sample4k);
            assert.equal(rStrip.res.hasStrip, true, 'strip style sets hasStrip=true so Top-Left flags shift cleanly');
            assert.match(rStrip.res.html, /bfx-spec-strip/, 'strip style renders top spec strip');
            const rRibbon = runBadgeVm({ cardBadgeStyle: 'ribbon' }, '', sample4k);
            assert.match(rRibbon.res.html, /bfx-spec-ribbon[\s\S]*4K · DV/, 'ribbon style renders compact top-2 corner ribbon');
            const rRibbonLong = runBadgeVm({ cardBadgeStyle: 'ribbon' }, '', { Id: 'm3', Type: 'Movie', MediaSpecs: { res: '4K', hdr: 'HDR10', audio: 'DTS:X' } });
            assert.match(rRibbonLong.res.html, /bfx-spec-ribbon[\s\S]*4K HDR10/, 'ribbon style omits middot for longer pairs so text never clips');
            const rOff = runBadgeVm({}, 'off', sample4k);
            assert.equal(rOff.res.html, '', 'Per-profile off override hides all media-spec badges');
            const rHdDefault = runBadgeVm({}, '', sampleHd);
            assert.equal(rHdDefault.specs.res, 'HD', 'extractItemMediaSpecs parses 1080p stream to HD');
            assert.equal(rHdDefault.specs.audio, '5.1', 'extractItemMediaSpecs parses 6-ch stream to 5.1');
            assert.equal(rHdDefault.res.html, '', 'Premium-only defaults hide 1080p HD and 5.1 surround badges');
            const rHdIncluded = runBadgeVm({ cardBadgeIncludeHd: true, cardBadgeIncludeSurround: true }, '', sampleHd);
            assert.match(rHdIncluded.res.html, /data-spec-label="HD"[\s\S]*is-mark-hd[\s\S]*data-spec-label="5\.1"[\s\S]*is-mark-surround/, 'Enabling includeHd and includeSurround displays HD and 5.1 badges');

            // Verify downloaded local badge SVGs exist, contain no external URLs, and stay synced with client & admin preview registries
            const badgeAssetsDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Web/assets/badges');
            for (const svgFile of ['dolby.svg', 'dts.svg', 'hdr10.svg', 'hdr10plus.svg', 'uhd-4k.svg', 'uhd-8k.svg', 'hd.svg', 'hdr.svg', 'surround.svg']) {
                const rawSvg = fs.readFileSync(path.join(badgeAssetsDir, svgFile), 'utf8');
                assert.doesNotMatch(rawSvg.replace('xmlns="http://www.w3.org/2000/svg"', ''), /https?:\/\/|<script|\bon[a-z]+\s*=/i, svgFile + ' must be a clean offline monochrome SVG');
                const pathMatch = rawSvg.match(/<path d="([^"]+)"/);
                assert.ok(pathMatch && js08bBadges.includes(pathMatch[1]), '08b CARD_BADGE_GLYPHS must include path from ' + svgFile);
                assert.ok(cfgJs03Badges.includes(pathMatch[1]), 'Admin preview ADMIN_BADGE_GLYPHS must include path from ' + svgFile);
            }
            assert.doesNotMatch(cfgJs03Badges, /preset\.toUpperCase\(\)/, 'Admin badge preview must not render raw NETFLIX preset label');
            assert.match(cfgHtmlBadges, /data-badge-seg="CardBadgeStyle"/, 'Admin badge controls must use sleek segmented buttons');
            const cfgCssBadges = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.css'), 'utf8');
            const dashCssBadges = fs.readFileSync(path.join(cssDir, '08c-admin-dashboard-theme.css'), 'utf8');
            assert.match(cfgCssBadges, /#StreamFlixConfigPage \.selectArrowContainer[\s\S]*?display:none !important;/, 'Admin Console CSS must hide double-line native selectArrowContainer');
            assert.match(dashCssBadges, /\.selectArrowContainer\s*\{\s*display: none !important;/, 'Dashboard theme CSS must hide double-line native selectArrowContainer');

            const js01aBadges = fs.readFileSync(path.join(jsDir, '01a-core-state-and-storage.js'), 'utf8').replace(/\r\n/g, '\n');
            const putCacheMatch = js01aBadges.match(/function putCachedItem\(id, item\) \{[\s\S]*?\n    \}\n/);
            assert.ok(putCacheMatch, 'putCachedItem must be extractable');
            const cacheCtx = vm.createContext({
                state: { itemCache: { abc123: { Id: 'abc-123', MediaSpecs: { res: '4K', hdr: 'DV', audio: 'ATMOS' } } } },
                normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
            });
            vm.runInContext(putCacheMatch[0] + '\n' + badgeHelpersSrc, cacheCtx);
            const strippedItem = { Id: 'abc-123', Name: 'Dune' };
            cacheCtx.putCachedItem('abc-123', strippedItem);
            assert.deepEqual(strippedItem.MediaSpecs, { res: '4K', hdr: 'DV', audio: 'ATMOS' }, 'putCachedItem must preserve MediaSpecs when /Items response omits MediaStreams');
            const normMissItem = { Id: 'def-456', Name: 'Blade Runner' };
            cacheCtx.state.itemCache['def-456'] = normMissItem;
            cacheCtx.state.itemCache['def456'] = { Id: 'def456', MediaSpecs: { res: '4K', hdr: 'HDR10', audio: 'DTS:X' } };
            assert.equal(cacheCtx.extractItemMediaSpecs(normMissItem).hdr, 'HDR10', 'extractItemMediaSpecs must fall back to normalized-GUID cache entry when direct entry lacks specs');
            assert.match(js08bBadges, /PrimaryImageAspectRatio,Container,MediaStreams/, 'Search query must request MediaStreams for card badges');
            assert.match(js09aBadges, /OfficialRating,Container,MediaStreams[\s\S]*cardBadgeStyle:[\s\S]*ChildCount,Container,MediaStreams[\s\S]*CommunityRating,Container,MediaStreams/, 'Browse, Library, Library Browser, and local UI migration must support MediaStreams and cardBadgeStyle');
            assert.match(js11Badges, /PrimaryImageAspectRatio,DateCreated,MediaStreams[\s\S]*Overview,Genres,Container,MediaStreams/, 'Collection and Similar queries must request MediaStreams for card badges');
        }

        // OfficialRating normalization, deduplication, maturity pill rendering, Kids filter parity, Top 10 scroll & nav tab checks
        {
            const js01aRat = fs.readFileSync(path.join(jsDir, '01a-core-state-and-storage.js'), 'utf8').replace(/\r\n/g, '\n');
            const js12bRat = fs.readFileSync(path.join(jsDir, '12b-kids-mode.js'), 'utf8').replace(/\r\n/g, '\n');
            const fnMatches = [
                js01aRat.match(/function escapeHtml\([\s\S]*?\n    \}/),
                js01aRat.match(/var OFFICIAL_RATING_COUNTRY_RE[\s\S]*?function buildMaturityPillHtml\([\s\S]*?\n    \}/),
                js12bRat.match(/function filterItemsForKidsMode\([\s\S]*?\n    \}/),
            ];
            assert.ok(fnMatches.every(Boolean), 'OfficialRating helpers and filterItemsForKidsMode must exist');
            const rCtx = vm.createContext({ isKidsProfileActive: () => true });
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
                { Id: '17', Type: 'Movie', OfficialRating: 'US:GB:DE:FR:R' },
            ]);
            assert.deepEqual(filteredKids.map((x) => x.Id), ['1', '8', '16'], 'Kids filter must allow safe prefixed G/PG/MX:A and block all prefixed/parenthesized/compound/international adult ratings');

            const js07aRat = fs.readFileSync(path.join(jsDir, '07a-video-player-osd-core.js'), 'utf8');
            const js08bRat = fs.readFileSync(path.join(jsDir, '08b-search-and-hub-cards.js'), 'utf8');
            const js09aRat = fs.readFileSync(path.join(jsDir, '09a-smart-collections-and-catalog.js'), 'utf8');
            const js09cRat = fs.readFileSync(path.join(jsDir, '09c-hero-billboard-and-trailers.js'), 'utf8');
            const js10Rat = fs.readFileSync(path.join(jsDir, '10-personalized-rows-and-hover.js'), 'utf8');
            const js11Rat = fs.readFileSync(path.join(jsDir, '11-media-detail-modal.js'), 'utf8');
            const css02aRat = fs.readFileSync(path.join(cssDir, '02a-signin-gate-and-modals.css'), 'utf8');
            const css03aRat = fs.readFileSync(path.join(cssDir, '03a-header-and-account-menu.css'), 'utf8');
            const cfgHtmlNav = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/configPage.html'), 'utf8');
            const cfgJs02Nav = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix/Configuration/js/02-profiles-and-devices.js'), 'utf8');
            assert.ok(js07aRat.includes('formatOfficialRating(it.OfficialRating)'), '07a OSD must format OfficialRating');
            assert.ok(js08bRat.includes('formatOfficialRating(item.OfficialRating)'), '08b cards/search must format OfficialRating');
            assert.ok(js09cRat.includes('buildMaturityPillHtml(item.OfficialRating)'), '09c hero must render maturity pill via buildMaturityPillHtml');
            assert.ok(js10Rat.includes('buildMaturityPillHtml(item.OfficialRating)'), '10 hover preview must render maturity pill via buildMaturityPillHtml');
            assert.ok(js11Rat.includes('buildMaturityPillHtml(item.OfficialRating)') && js11Rat.includes('buildMaturityPillHtml(updatedItem.OfficialRating)'), '11 detail modal must render maturity pill via buildMaturityPillHtml');
            assert.match(css02aRat, /\.streamflix-carousel-track\s*\{[^}]*overflow-y:\s*hidden/, '02a carousel track must lock overflow-y: hidden to prevent vertical scroll trapping');
            assert.match(css03aRat, /\.streamflix-carousel-track\s*\{[^}]*overflow-y:\s*hidden[^}]*scroll-snap-type:\s*none/, '03a desktop carousel track must disable erratic scroll-snap and vertical overflow');
            assert.ok(js09aRat.includes('if (track.scrollTop !== 0)'), '09a carousel scroll listener must keep vertical scrollTop locked at 0');
            assert.doesNotMatch(cfgHtmlNav, /data-nav-builtin="top10"/, 'Admin Console must not offer Top 10 as a standalone top-nav tab');
            assert.doesNotMatch(cfgJs02Nav, /id:\s*'top10'/, 'Admin nav order builder must omit Top 10 as a top-nav tab');
            assert.doesNotMatch(js09aRat, /pills\.push\(\{\s*id:\s*'top10'/, 'Client top-nav bar must not render a standalone Top 10 tab');
        }
    }
    console.log('[PASS] 1.0 hardening audit (palette, Kids caches, #46 hover order, Admin portals, Error-Codes 1:1, wiki drift, security headers, icons, Seerr cards, co-watching, empty-password remediation, video transparency, #53 avatar & detail card fixes, Add to Collection, Watch Party QR, #54 profile switcher library scoping, remote cast, webOS TV #59, desktop/mobile UI, Books hub, Remote Subtitles, CodeQL, nav reordering, UI polish, Admin Dashboard theming, Cinema Player completeness, Complete Media Hubs & Discovery/Social/Ecosystem) verified');
}
