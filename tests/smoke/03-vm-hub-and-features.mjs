import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
    rootDir,
    combinedJs,
    configHtml,
    makeStorage,
    MockBroadcastChannel,
    createLiveTvHubDom,
    readCssPrefix,
    readCtrl,
} from './context.mjs';

export async function runVmHubAndFeatureChecks() {
    const css02 = readCssPrefix('02');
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
    assert.match(trailersControllerCs, /IsItemVisibleCompat\(item, caller\.JellyfinUser\)/, 'Trailers/Resolve must enforce Jellyfin user IsVisible parental/library checks');
    assert.match(trailersControllerCs, /IsItemAllowedForCallerProfileLibraries/, 'Trailers/Resolve must enforce per-profile AllowedLibraryIds');
    const watchPartyControllerCs = fs.readFileSync(path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers', 'StreamFlixController.WatchParty.cs'), 'utf8');
    assert.match(watchPartyControllerCs, /TryResolveAuthorizedWatchPartyMedia/, 'WatchParty Create & set_media must enforce Jellyfin user IsVisible and per-profile AllowedLibraryIds');
    const profilesControllerCs = readCtrl('Profiles');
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
        const authControllerCs = readCtrl('Auth');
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

        assert.equal(doc99.documentElement.getAttribute('data-sf-ready'), '1', 'Bootstrap must set data-sf-ready="1" to lift zero-flash cloak');
        win99.__STREAMFLIX_SIGN_OUT_LOCAL__(true);
        assert.equal(doc99.getElementById('bfx-audio-miniplayer'), null, 'Household sign-out must remove #bfx-audio-miniplayer');
        assert.equal(doc99.getElementById('bfx-audio-engine'), null, 'Household sign-out must remove #bfx-audio-engine');
        assert.equal(body99.classList.contains('streamflix-modal-open'), false, 'Household sign-out must clear streamflix-modal-open class');

        // 6. Security & cross-engine CSS/UI stability guards
        const css03 = readCssPrefix('03');
        assert.match(css03, /@supports\s*\(color:\s*color-mix\(/, 'Brand wordmark must wrap color-mix() in @supports for Chromium < 111 / QtWebEngine 5.15 compatibility');
        assert.doesNotMatch(css03, /streamflixSpin\b/, 'CSS animations must reference existing @keyframes streamflix-spin');
        assert.match(combinedJs, /function closeEmbeddedStreamFlixSettingsModal\b/, 'Embedded Plugin Settings modal must expose centralized teardown helper');
        assert.match(combinedJs, /playItemImmediately\(ep,\s*null,\s*null\)/, 'OSD episode transition must invoke seamless in-place playback without stale stream indices');
        console.log('[PASS] v0.9.9 Visual Presets, Rich Detail Badges, Decluttered Editorial Modal, Compact Account Menu, Settings Appearance Card, Skip Intro Pill & Audio Mini-Player verified');
    }
}
