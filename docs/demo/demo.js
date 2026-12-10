(function () {
    'use strict';

    var PROFILES = [
        { id: 'alex', name: 'Alex', initial: 'A', color: '#e50914', role: 'Owner', isAdmin: true, isKids: false },
        { id: 'maya', name: 'Maya', initial: 'M', color: '#2563eb', role: 'Household', isAdmin: false, isKids: false },
        { id: 'sam', name: 'Sam', initial: 'S', color: '#7c3aed', role: 'Kids', isAdmin: false, isKids: true }
    ];

    // Real public CC-BY Blender Open Movies hosted on Wikimedia Commons (MD5 paths verified)
    var CATALOG = [
        {
            id: 'cosmos',
            title: 'Cosmos Laundromat',
            year: 2015,
            runtimeMin: 12,
            runtimeSec: 730,
            rating: 'PG-13',
            score: '7.5',
            type: 'Movie',
            kidsSafe: false,
            genres: ['Animation', 'Sci-Fi', 'Fantasy'],
            director: 'Mathieu Auvray',
            cast: ['Pierre Bokma', 'Reinout Scholten van Aschat'],
            badges: ['4K', 'HDR', '5.1', 'CC'],
            progress: 0.34,
            topRank: 1,
            introEndSec: 36,
            palette: ['#1d3557', '#457b9d', '#0f172a'],
            overview: 'On a desolate island, a sheep named Franck meets a quirky salesman who offers him the gift of a lifetime: many lifetimes in many different worlds.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Cosmos_Laundromat_-_First_Cycle_-_Official_Blender_Foundation_release.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/3/36/Cosmos_Laundromat_-_First_Cycle_-_Official_Blender_Foundation_release.webm/Cosmos_Laundromat_-_First_Cycle_-_Official_Blender_Foundation_release.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/3/36/Cosmos_Laundromat_-_First_Cycle_-_Official_Blender_Foundation_release.webm', type: 'video/webm' }
            ]
        },
        {
            id: 'sintel',
            title: 'Sintel',
            year: 2010,
            runtimeMin: 15,
            runtimeSec: 888,
            rating: 'PG-13',
            score: '7.6',
            type: 'Movie',
            kidsSafe: false,
            genres: ['Animation', 'Fantasy', 'Action'],
            director: 'Colin Levy',
            cast: ['Halina Reijn', 'Thom Hoffman'],
            badges: ['4K', '5.1', 'CC'],
            progress: 0.62,
            topRank: 2,
            introEndSec: 42,
            palette: ['#7f1d1d', '#b45309', '#1c1917'],
            overview: 'A lonely young woman named Sintel travels across harsh lands searching for Scales, the baby dragon she once rescued and befriended.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/f/f1/Sintel_movie_4K.webm/Sintel_movie_4K.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/f/f1/Sintel_movie_4K.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/7/79/Sintel_movie_-_Blender_Fondation.ogv', type: 'video/ogg' }
            ]
        },
        {
            id: 'tears',
            title: 'Tears of Steel',
            year: 2012,
            runtimeMin: 12,
            runtimeSec: 734,
            rating: 'PG-13',
            score: '6.8',
            type: 'Movie',
            kidsSafe: false,
            genres: ['Sci-Fi', 'Action', 'VFX'],
            director: 'Ian Hubert',
            cast: ['Derek de Lint', 'Sergio Hasselbaink', 'Vanja Rukavina'],
            badges: ['4K', '5.1', 'CC'],
            progress: 0,
            topRank: 3,
            introEndSec: 34,
            palette: ['#0f766e', '#1e3a8a', '#090d16'],
            overview: 'In a futuristic Amsterdam, a group of warriors and scientists gather at the Oude Kerk to stage a crucial event from the past in a desperate attempt to save the world.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/1/10/Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm', type: 'video/webm' }
            ]
        },
        {
            id: 'spring',
            title: 'Spring',
            year: 2019,
            runtimeMin: 8,
            runtimeSec: 464,
            rating: 'G',
            score: '7.9',
            type: 'Movie',
            kidsSafe: true,
            genres: ['Animation', 'Adventure', 'Family'],
            director: 'Andy Goralczyk',
            cast: ['Blender Studio'],
            badges: ['4K', 'HDR', 'CC'],
            progress: 0.18,
            topRank: 4,
            introEndSec: 28,
            palette: ['#065f46', '#0e7490', '#0f172a'],
            overview: 'A shepherd girl and her dog face ancient spirits in order to continue the cycle of life in a poetic mountain valley.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Spring_-_Blender_Open_Movie.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/a/a5/Spring_-_Blender_Open_Movie.webm/Spring_-_Blender_Open_Movie.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/a/a5/Spring_-_Blender_Open_Movie.webm', type: 'video/webm' }
            ]
        },
        {
            id: 'bbb',
            title: 'Big Buck Bunny',
            year: 2008,
            runtimeMin: 10,
            runtimeSec: 596,
            rating: 'G',
            score: '6.6',
            type: 'Movie',
            kidsSafe: true,
            genres: ['Animation', 'Comedy', 'Family'],
            director: 'Sacha Goedegebure',
            cast: ['Blender Institute'],
            badges: ['4K', '60fps', 'CC'],
            progress: 0.48,
            topRank: 5,
            introEndSec: 32,
            palette: ['#15803d', '#0284c7', '#14261c'],
            overview: 'A giant, gentle rabbit deals with three mischievous forest rodents who disturb his peaceful morning in the meadow.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/c/c0/Big_Buck_Bunny_4K.webm/Big_Buck_Bunny_4K.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/c/c0/Big_Buck_Bunny_4K.webm', type: 'video/webm' }
            ]
        },
        {
            id: 'caminandes',
            title: 'Caminandes: Gran Dillama',
            year: 2013,
            runtimeMin: 3,
            runtimeSec: 150,
            rating: 'G',
            score: '7.4',
            type: 'Series',
            kidsSafe: true,
            genres: ['Animation', 'Comedy', 'Family'],
            director: 'Pablo Vazquez',
            cast: ['Koro the Llama'],
            badges: ['HD', 'CC'],
            progress: 0,
            topRank: 6,
            introEndSec: 16,
            palette: ['#c2410c', '#ca8a04', '#1f1610'],
            overview: 'Koro the Patagonian llama tries every creative trick he can imagine to reach the greener grass across the fence.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/7/7c/Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm/Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/7/7c/Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm', type: 'video/webm' }
            ]
        },
        {
            id: 'elephants',
            title: 'Elephants Dream',
            year: 2006,
            runtimeMin: 11,
            runtimeSec: 653,
            rating: 'PG',
            score: '5.8',
            type: 'Series',
            kidsSafe: true,
            genres: ['Animation', 'Sci-Fi', 'Adventure'],
            director: 'Bassam Kurdali',
            cast: ['Tygo Gernandt', 'Cas Jansen'],
            badges: ['1080p', '5.1', 'CC'],
            progress: 0,
            topRank: 7,
            introEndSec: 30,
            palette: ['#4338ca', '#6d28d9', '#111827'],
            overview: 'Two friends explore a surreal, shifting mechanical world where each sees the vast machine in a completely different way.',
            wikimediaPage: 'https://commons.wikimedia.org/wiki/File:Elephants_Dream_(2006)_1080p24.webm',
            sources: [
                { src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/2/28/Elephants_Dream_%282006%29_1080p24.webm/Elephants_Dream_%282006%29_1080p24.webm.720p.vp9.webm', type: 'video/webm' },
                { src: 'https://upload.wikimedia.org/wikipedia/commons/2/28/Elephants_Dream_%282006%29_1080p24.webm', type: 'video/webm' }
            ]
        }
    ];

    var state = {
        profile: PROFILES[0],
        category: 'all',
        kidsWorld: 'all',
        search: '',
        heroIndex: 0,
        preset: 'netflix',
        viewport: 'desktop',
        myList: { cosmos: true, spring: true },
        watchParty: null,
        dropdownOpen: false,
        cmdSelected: 0,
        player: {
            open: false,
            item: null,
            fallbackMode: false,
            fallbackPlaying: false,
            fallbackTime: 0,
            fallbackRaf: null,
            loadTimer: null,
            lastTickMs: 0,
            speed: 1,
            muted: false
        }
    };

    function $(id) { return document.getElementById(id); }

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function showToast(msg) {
        var host = $('sf-toast-host');
        if (!host) { return; }
        var el = document.createElement('div');
        el.className = 'sf-toast';
        el.textContent = msg;
        host.appendChild(el);
        setTimeout(function () {
            if (el.parentNode) { el.parentNode.removeChild(el); }
        }, 2800);
    }

    function visibleCatalog() {
        if (state.profile && state.profile.isKids) {
            return CATALOG.filter(function (it) { return it.kidsSafe; });
        }
        return CATALOG.slice();
    }

    function buildArtStyle(item) {
        var p = item.palette || ['#333', '#111', '#000'];
        return 'background: radial-gradient(circle at 75% 22%, ' + p[1] + ' 0%, ' + p[0] + ' 48%, ' + p[2] + ' 100%);';
    }

    function formatClock(sec) {
        var s = Math.max(0, Math.floor(sec || 0));
        var m = Math.floor(s / 60);
        var r = s % 60;
        return m + ':' + (r < 10 ? '0' : '') + r;
    }

    // Deterministic offline SVG QR pattern for Watch Together demo preview
    function buildDemoQrSvg(code) {
        var cells = 15;
        var seed = 0;
        for (var i = 0; i < code.length; i++) { seed = (seed * 31 + code.charCodeAt(i)) % 9973; }
        var rects = '';
        function finder(ox, oy) {
            rects += '<rect x="' + ox + '" y="' + oy + '" width="5" height="5" fill="#111"/>';
            rects += '<rect x="' + (ox + 1) + '" y="' + (oy + 1) + '" width="3" height="3" fill="#fff"/>';
            rects += '<rect x="' + (ox + 2) + '" y="' + (oy + 2) + '" width="1" height="1" fill="#111"/>';
        }
        finder(0, 0);
        finder(cells - 5, 0);
        finder(0, cells - 5);
        for (var y = 0; y < cells; y++) {
            for (var x = 0; x < cells; x++) {
                var inFinder = (x < 6 && y < 6) || (x >= cells - 6 && y < 6) || (x < 6 && y >= cells - 6);
                if (inFinder) { continue; }
                var v = ((x * 17 + y * 29 + seed) ^ (x * y + seed)) % 5;
                if (v === 0 || v === 2) {
                    rects += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="#111"/>';
                }
            }
        }
        return '<svg viewBox="0 0 ' + cells + ' ' + cells + '" width="100%" height="100%" role="img" aria-label="Watch Together QR code ' + esc(code) + '">' + rects + '</svg>';
    }

    function renderProfileHeader() {
        var p = state.profile;
        var av = $('sf-header-avatar');
        var nm = $('sf-header-name');
        var kidsPill = $('sf-kids-pill');
        var exitKids = $('sf-exit-kids-btn');
        var wpPill = $('sf-header-wp-pill');
        if (av) {
            av.textContent = p.initial;
            av.style.background = p.color;
        }
        if (nm) { nm.textContent = p.name; }
        var pickerClose = $('sf-picker-close-btn');
        if (pickerClose) { pickerClose.textContent = 'Continue as ' + p.name; }
        if (kidsPill) { kidsPill.hidden = !p.isKids; }
        if (exitKids) { exitKids.hidden = !p.isKids; }
        if (wpPill) { wpPill.hidden = !state.watchParty; }
        // Keep player OSD Watch Together controls in sync with profile and room state
        $('sf-osd-wp-btn').hidden = Boolean(p.isKids);
        $('sf-osd-wp-chip').hidden = !state.watchParty;
        document.body.classList.toggle('sf-kids-active', Boolean(p.isKids));
    }

    function renderPickerOverlay() {
        var grid = $('sf-profiles-grid');
        if (!grid) { return; }
        grid.innerHTML = PROFILES.map(function (p) {
            return ''
                + '<button type="button" class="sf-profile-tile" data-pick-prof="' + esc(p.id) + '">'
                + '  <span class="sf-profile-box" style="background:' + esc(p.color) + ';">'
                + '    <span>' + esc(p.initial) + '</span>'
                + '    <span class="sf-tile-tag">' + esc(p.role) + '</span>'
                + '  </span>'
                + '  <strong>' + esc(p.name) + '</strong>'
                + '</button>';
        }).join('');
        Array.prototype.forEach.call(grid.querySelectorAll('[data-pick-prof]'), function (btn) {
            btn.addEventListener('click', function () {
                selectProfile(btn.getAttribute('data-pick-prof'));
            });
        });
    }

    function selectProfile(id) {
        var found = PROFILES.filter(function (p) { return p.id === id; })[0] || PROFILES[0];
        state.profile = found;
        state.kidsWorld = 'all';
        state.heroIndex = 0;
        if (found.isKids) {
            state.watchParty = null;
            closeModal();
            if (state.player.open && state.player.item && !state.player.item.kidsSafe) { closePlayer(); }
        }
        $('sf-picker-overlay').hidden = true;
        closeDropdown();
        renderAll();
        showToast('Switched to ' + found.name + (found.isKids ? ' (Kids Mode active)' : ''));
    }

    function renderDropdown() {
        var dd = $('sf-account-dropdown');
        if (!dd) { return; }
        dd.hidden = !state.dropdownOpen;
        $('sf-profile-pill').setAttribute('aria-expanded', state.dropdownOpen ? 'true' : 'false');
        if (!state.dropdownOpen) { return; }
        var p = state.profile;
        var tiles = PROFILES.map(function (pr) {
            var cur = pr.id === p.id ? ' is-current' : '';
            return '<button type="button" class="sf-dd-prof' + cur + '" data-dd-prof="' + esc(pr.id) + '">'
                + '<span class="sf-dd-prof-av" style="background:' + esc(pr.color) + ';">' + esc(pr.initial) + '</span>'
                + '<span class="sf-dd-prof-name">' + esc(pr.name) + '</span>'
                + '</button>';
        }).join('')
            + '<button type="button" class="sf-dd-prof" data-dd-act="picker">'
            + '<span class="sf-dd-prof-av" style="background:rgba(255,255,255,0.08);border:1px dashed rgba(255,255,255,0.35);">+</span>'
            + '<span class="sf-dd-prof-name">Manage</span>'
            + '</button>';

        dd.innerHTML = ''
            + '<div class="sf-dd-head">'
            + '  <span class="sf-dd-prof-av" style="background:' + esc(p.color) + ';">' + esc(p.initial) + '</span>'
            + '  <div><strong>' + esc(p.name) + '</strong><div style="font-size:11.5px;color:var(--sf-muted);">' + esc(p.role) + ' Profile</div></div>'
            + '</div>'
            + '<div class="sf-dd-profiles">' + tiles + '</div>'
            + (!p.isKids
                ? '<button type="button" class="sf-dd-item" data-dd-act="wp"><span>Watch Together</span><small>' + (state.watchParty ? esc(state.watchParty.code) : 'Start Room') + '</small></button>'
                : '')
            + '<button type="button" class="sf-dd-item" data-dd-act="cmd"><span>Command Palette</span><small>Ctrl+K</small></button>'
            + '<button type="button" class="sf-dd-item" data-dd-act="theme"><span>Cycle Visual Theme</span><small>' + esc(state.preset) + '</small></button>';

        Array.prototype.forEach.call(dd.querySelectorAll('[data-dd-prof]'), function (btn) {
            btn.addEventListener('click', function () { selectProfile(btn.getAttribute('data-dd-prof')); });
        });
        Array.prototype.forEach.call(dd.querySelectorAll('[data-dd-act]'), function (btn) {
            btn.addEventListener('click', function () {
                var act = btn.getAttribute('data-dd-act');
                closeDropdown();
                if (act === 'picker') { $('sf-picker-overlay').hidden = false; }
                else if (act === 'wp') { openWatchTogetherModal(null); }
                else if (act === 'cmd') { openCommandPalette(); }
                else if (act === 'theme') { cyclePreset(); }
            });
        });
    }

    function closeDropdown() {
        state.dropdownOpen = false;
        renderDropdown();
    }

    function renderSubnav() {
        var navEl = $('sf-nav-pills');
        var tabs = [
            { id: 'all', label: 'Home' },
            { id: 'movies', label: 'Movies' },
            { id: 'series', label: 'Series' },
            { id: 'hot', label: 'New & Popular' },
            { id: 'mylist', label: 'My List' }
        ];
        navEl.innerHTML = tabs.map(function (t) {
            var cls = 'sf-pill' + (state.category === t.id && !state.search ? ' is-active' : '');
            return '<button type="button" class="' + cls + '" data-cat="' + t.id + '">' + esc(t.label) + '</button>';
        }).join('');
        Array.prototype.forEach.call(navEl.querySelectorAll('[data-cat]'), function (btn) {
            btn.addEventListener('click', function () {
                state.category = btn.getAttribute('data-cat');
                state.search = '';
                $('sf-search-input').value = '';
                renderAll();
            });
        });

        Array.prototype.forEach.call(document.querySelectorAll('[data-dock-cat]'), function (btn) {
            btn.classList.toggle('is-active', btn.getAttribute('data-dock-cat') === state.category && !state.search);
        });

        var worldsEl = $('sf-kids-worlds');
        if (state.profile.isKids) {
            worldsEl.hidden = false;
            var worlds = [
                { id: 'all', label: 'All Kids' },
                { id: 'Comedy', label: 'Comedy' },
                { id: 'Adventure', label: 'Adventure' },
                { id: 'Sci-Fi', label: 'Space & Sci-Fi' }
            ];
            worldsEl.innerHTML = worlds.map(function (w) {
                return '<button type="button" class="sf-world-btn' + (state.kidsWorld === w.id ? ' is-active' : '') + '" data-world="' + esc(w.id) + '">' + esc(w.label) + '</button>';
            }).join('');
            Array.prototype.forEach.call(worldsEl.querySelectorAll('[data-world]'), function (btn) {
                btn.addEventListener('click', function () {
                    state.kidsWorld = btn.getAttribute('data-world');
                    renderMain();
                    renderSubnav();
                });
            });
        } else {
            worldsEl.hidden = true;
        }
    }

    function renderHero() {
        var heroEl = $('sf-hero');
        var list = visibleCatalog();
        if (!list.length || state.search || state.category === 'mylist') {
            heroEl.hidden = true;
            return;
        }
        heroEl.hidden = false;
        if (state.heroIndex >= list.length) { state.heroIndex = 0; }
        var item = list[state.heroIndex];
        var inList = Boolean(state.myList[item.id]);
        var dotsHtml = list.slice(0, 5).map(function (it, idx) {
            return '<button type="button" class="sf-dot' + (idx === state.heroIndex ? ' is-active' : '') + '" data-hero-idx="' + idx + '" aria-label="Show ' + esc(it.title) + '"></button>';
        }).join('');

        heroEl.innerHTML = ''
            + '<div class="sf-hero-bg" style="' + buildArtStyle(item) + '"></div>'
            + '<div class="sf-hero-content">'
            + '  <div class="sf-hero-kicker">'
            + '    <span class="sf-hero-top10">TOP 10</span>'
            + '    <span>#' + item.topRank + ' Today · ' + esc(item.type) + '</span>'
            + '  </div>'
            + '  <h2 class="sf-hero-title">' + esc(item.title) + '</h2>'
            + '  <div class="sf-hero-meta">'
            + '    <span>' + esc(item.score) + ' / 10</span>'
            + '    <span>' + item.year + '</span>'
            + '    <span class="sf-badge-pill">' + esc(item.rating) + '</span>'
            + '    <span>' + item.runtimeMin + 'm</span>'
            + '    <span>' + esc(item.genres.join(' · ')) + '</span>'
            + '  </div>'
            + '  <p class="sf-hero-overview">' + esc(item.overview) + '</p>'
            + '  <div class="sf-hero-actions">'
            + '    <button type="button" class="sf-btn-play" data-hero-play="' + esc(item.id) + '">' + (item.progress > 0 ? 'Resume' : 'Play') + '</button>'
            + '    <button type="button" class="sf-btn-sec" data-hero-info="' + esc(item.id) + '">More Info</button>'
            + '    <button type="button" class="sf-btn-sec" data-hero-list="' + esc(item.id) + '">' + (inList ? 'In My List' : '+ My List') + '</button>'
            + '  </div>'
            + '  <div class="sf-hero-dots">' + dotsHtml + '</div>'
            + '</div>';

        heroEl.querySelector('[data-hero-play]').addEventListener('click', function () { openPlayer(item); });
        heroEl.querySelector('[data-hero-info]').addEventListener('click', function () { openDetailModal(item); });
        heroEl.querySelector('[data-hero-list]').addEventListener('click', function () { toggleMyList(item); });
        Array.prototype.forEach.call(heroEl.querySelectorAll('[data-hero-idx]'), function (d) {
            d.addEventListener('click', function () {
                state.heroIndex = Number(d.getAttribute('data-hero-idx')) || 0;
                renderHero();
            });
        });
    }

    function cardHtml(item, opts) {
        opts = opts || {};
        var isWide = Boolean(opts.wide);
        var cls = 'sf-card' + (isWide ? ' is-wide' : '') + (opts.extraClass ? (' ' + opts.extraClass) : '');
        var leftMin = item.progress > 0 ? Math.max(1, Math.round(item.runtimeMin * (1 - item.progress))) + 'm left' : (item.runtimeMin + 'm');
        return ''
            + '<button type="button" class="' + cls + '" data-item-id="' + esc(item.id) + '">'
            + '  <div class="sf-card-art" style="' + buildArtStyle(item) + '">'
            + '    <span class="sf-card-badge">' + esc(item.badges[0] || item.rating) + '</span>'
            + (isWide && item.progress > 0
                ? '<div class="sf-prog-track"><div class="sf-prog-fill" style="width:' + Math.round(item.progress * 100) + '%;"></div></div>'
                : '')
            + '  </div>'
            + '  <div class="sf-card-body">'
            + '    <div class="sf-card-title">' + esc(item.title) + '</div>'
            + '    <div class="sf-card-meta">' + item.year + ' · ' + esc(item.rating) + ' · ' + esc(leftMin) + '</div>'
            + '  </div>'
            + '</button>';
    }

    function bindCardClicks(root) {
        Array.prototype.forEach.call(root.querySelectorAll('[data-item-id]'), function (btn) {
            btn.addEventListener('click', function () {
                var id = btn.getAttribute('data-item-id');
                var found = CATALOG.filter(function (x) { return x.id === id; })[0];
                if (found) { openDetailModal(found); }
            });
        });
    }

    function renderMain() {
        var main = $('sf-main');
        var list = visibleCatalog();
        if (state.profile.isKids && state.kidsWorld !== 'all') {
            list = list.filter(function (it) { return it.genres.indexOf(state.kidsWorld) !== -1; });
        }

        if (state.search) {
            var q = state.search.toLowerCase();
            var hits = list.filter(function (it) {
                return it.title.toLowerCase().indexOf(q) !== -1
                    || it.genres.join(' ').toLowerCase().indexOf(q) !== -1
                    || it.director.toLowerCase().indexOf(q) !== -1
                    || it.cast.join(' ').toLowerCase().indexOf(q) !== -1;
            });
            main.innerHTML = ''
                + '<section class="sf-row">'
                + '  <div class="sf-row-head"><h3 class="sf-row-title">Search Results for "' + esc(state.search) + '"</h3><span class="sf-row-sub">' + hits.length + ' match(es)</span></div>'
                + (hits.length
                    ? '<div class="sf-grid">' + hits.map(function (it) { return cardHtml(it); }).join('') + '</div>'
                    : '<p style="padding:12px var(--sf-gutter);color:var(--sf-muted);">No titles matched your query.</p>')
                + '</section>';
            bindCardClicks(main);
            return;
        }

        if (state.category !== 'all') {
            var filtered = list;
            var heading = 'Browse';
            var emptyMsg = 'No titles in this category match the current filter.';
            if (state.category === 'movies') {
                filtered = list.filter(function (it) { return it.type === 'Movie'; });
                heading = 'Movies';
            } else if (state.category === 'series') {
                filtered = list.filter(function (it) { return it.type === 'Series'; });
                heading = 'Series & Anthologies';
            } else if (state.category === 'hot') {
                filtered = list.slice().sort(function (a, b) { return b.year - a.year; });
                heading = 'New & Popular';
            } else if (state.category === 'mylist') {
                filtered = list.filter(function (it) { return Boolean(state.myList[it.id]); });
                heading = 'My List';
                emptyMsg = 'No saved titles yet. Click "+ My List" on any film to add it here.';
            }
            main.innerHTML = ''
                + '<section class="sf-row">'
                + '  <div class="sf-row-head"><h3 class="sf-row-title">' + esc(heading) + '</h3><span class="sf-row-sub">' + filtered.length + ' title(s)</span></div>'
                + (filtered.length
                    ? '<div class="sf-grid">' + filtered.map(function (it) { return cardHtml(it); }).join('') + '</div>'
                    : '<p style="padding:12px var(--sf-gutter);color:var(--sf-muted);">' + esc(emptyMsg) + '</p>')
                + '</section>';
            bindCardClicks(main);
            return;
        }

        var cw = list.filter(function (it) { return it.progress > 0; });
        var html = '';
        if (cw.length) {
            html += '<section class="sf-row">'
                + '<div class="sf-row-head"><h3 class="sf-row-title">Continue Watching for ' + esc(state.profile.name) + '</h3><span class="sf-row-sub">Click any card for details or Play</span></div>'
                + '<div class="sf-track">' + cw.map(function (it) { return cardHtml(it, { wide: true }); }).join('') + '</div>'
                + '</section>';
        }

        html += '<section class="sf-row">'
            + '<div class="sf-row-head"><h3 class="sf-row-title">Top 10 Today</h3><span class="sf-row-sub">CC-BY Blender Open Movies</span></div>'
            + '<div class="sf-track">'
            + list.map(function (it, idx) {
                return '<button type="button" class="sf-top10-item" data-item-id="' + esc(it.id) + '">'
                    + '<span class="sf-top10-num">' + (idx + 1) + '</span>'
                    + '<div class="sf-card sf-top10-card">'
                    + '  <div class="sf-card-art" style="' + buildArtStyle(it) + '"><span class="sf-card-badge">' + esc(it.rating) + '</span></div>'
                    + '  <div class="sf-card-body"><div class="sf-card-title">' + esc(it.title) + '</div><div class="sf-card-meta">' + it.year + '</div></div>'
                    + '</div>'
                    + '</button>';
            }).join('')
            + '</div></section>';

        html += '<section class="sf-row">'
            + '<div class="sf-row-head"><h3 class="sf-row-title">Blender Open Movies Library</h3><span class="sf-row-sub">Wikimedia Commons Streams</span></div>'
            + '<div class="sf-track">' + list.map(function (it) { return cardHtml(it); }).join('') + '</div>'
            + '</section>';

        // Franchise Collection Timeline Showcase
        var watchedCount = cw.length;
        var pct = list.length ? Math.round((watchedCount / list.length) * 100) : 0;
        html += '<section class="sf-row">'
            + '<div class="sf-row-head"><h3 class="sf-row-title">Franchise Collection Timeline</h3><span class="sf-row-sub">Chronological Open Movies Anthology</span></div>'
            + '<div class="sf-collection-card">'
            + '  <div class="sf-collection-top"><strong>Blender Foundation Open Movies</strong><span class="sf-row-sub">' + watchedCount + ' / ' + list.length + ' in progress (' + pct + '%)</span></div>'
            + '  <div class="sf-collection-bar"><div class="sf-collection-bar-fill" style="width:' + pct + '%;"></div></div>'
            + '  <div class="sf-collection-chips">'
            + list.slice().sort(function (a, b) { return a.year - b.year; }).map(function (it) {
                return '<button type="button" class="sf-col-chip" data-item-id="' + esc(it.id) + '">' + it.year + ' · ' + esc(it.title) + '</button>';
            }).join('')
            + '  </div>'
            + '</div></section>';

        main.innerHTML = html;
        bindCardClicks(main);
    }

    function toggleMyList(item) {
        if (state.myList[item.id]) {
            delete state.myList[item.id];
            showToast('Removed "' + item.title + '" from My List');
        } else {
            state.myList[item.id] = true;
            showToast('Added "' + item.title + '" to My List');
        }
        renderHero();
        if (state.category === 'mylist') { renderMain(); }
    }

    function openModal(html) {
        var bd = $('sf-modal-backdrop');
        bd.innerHTML = '<div class="sf-modal" role="dialog" aria-modal="true">' + html + '</div>';
        bd.hidden = false;
        bd.onclick = function (ev) {
            if (ev.target === bd) { closeModal(); }
        };
    }

    function closeModal() {
        var bd = $('sf-modal-backdrop');
        bd.hidden = true;
        bd.innerHTML = '';
    }

    function openDetailModal(item) {
        var inList = Boolean(state.myList[item.id]);
        var badges = item.badges.map(function (b) { return '<span class="sf-badge-pill">' + esc(b) + '</span>'; }).join(' ');
        openModal(''
            + '<div class="sf-modal-hero" style="' + buildArtStyle(item) + '">'
            + '  <button type="button" class="sf-modal-close" data-m-close aria-label="Close">&times;</button>'
            + '  <div class="sf-hero-kicker"><span>' + esc(item.type) + ' · ' + item.year + '</span></div>'
            + '  <h2 style="margin:0 0 12px;font-size:28px;font-weight:900;">' + esc(item.title) + '</h2>'
            + '  <div class="sf-hero-actions">'
            + '    <button type="button" class="sf-btn-play" data-m-play>' + (item.progress > 0 ? 'Resume' : 'Play') + '</button>'
            + '    <button type="button" class="sf-btn-sec" data-m-list>' + (inList ? 'In My List' : '+ My List') + '</button>'
            + (!state.profile.isKids ? '<button type="button" class="sf-btn-sec" data-m-wp>Watch Together</button>' : '')
            + '  </div>'
            + '</div>'
            + '<div class="sf-modal-scroll">'
            + '  <div class="sf-hero-meta"><span>' + esc(item.score) + ' / 10</span><span class="sf-badge-pill">' + esc(item.rating) + '</span><span>' + item.runtimeMin + 'm</span> ' + badges + '</div>'
            + '  <div class="sf-detail-grid">'
            + '    <div><p style="margin:0;font-size:14px;line-height:1.58;color:#e5e7eb;">' + esc(item.overview) + '</p></div>'
            + '    <div>'
            + '      <p class="sf-meta-line"><strong>Director:</strong> ' + esc(item.director) + '</p>'
            + '      <p class="sf-meta-line"><strong>Cast:</strong> ' + esc(item.cast.join(', ')) + '</p>'
            + '      <p class="sf-meta-line"><strong>Genres:</strong> ' + esc(item.genres.join(', ')) + '</p>'
            + '      <p class="sf-meta-line"><strong>Stream:</strong> <a href="' + esc(item.wikimediaPage) + '" target="_blank" rel="noopener noreferrer">Wikimedia Commons (CC BY)</a></p>'
            + '    </div>'
            + '  </div>'
            + '</div>');

        var bd = $('sf-modal-backdrop');
        bd.querySelector('[data-m-close]').addEventListener('click', closeModal);
        bd.querySelector('[data-m-play]').addEventListener('click', function () {
            closeModal();
            openPlayer(item);
        });
        bd.querySelector('[data-m-list]').addEventListener('click', function (ev) {
            toggleMyList(item);
            ev.currentTarget.textContent = state.myList[item.id] ? 'In My List' : '+ My List';
        });
        var wpBtn = bd.querySelector('[data-m-wp]');
        if (wpBtn) {
            wpBtn.addEventListener('click', function () {
                openWatchTogetherModal(item);
            });
        }
    }

    function openWatchTogetherModal(targetItem) {
        if (state.profile.isKids) {
            showToast('Watch Together is disabled on Kids profiles.');
            return;
        }
        var room = state.watchParty;
        var html = '<div class="sf-modal-scroll">'
            + '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;">'
            + '  <div><h2 style="margin:0;font-size:21px;">Watch Together</h2><div style="font-size:12.5px;color:var(--sf-muted);">Sync playback across household devices and local SVG QR invites.</div></div>'
            + '  <button type="button" class="sf-ghost-btn" data-m-close style="padding:6px 12px;">Close</button>'
            + '</div>';

        if (!room) {
            html += '<div class="sf-wp-box">'
                + '  <div style="font-size:13px;margin-bottom:10px;"><strong>Selected Title:</strong> ' + esc(targetItem ? targetItem.title : 'Lobby (pick any film after starting)') + '</div>'
                + '  <button type="button" class="sf-btn-play" id="sf-wp-create-btn">Start Watch Party</button>'
                + '</div>';
        } else {
            html += '<div class="sf-wp-box">'
                + '  <div class="sf-wp-qr-row">'
                + '    <div class="sf-qr-box">' + buildDemoQrSvg(room.code) + '</div>'
                + '    <div style="flex:1;min-width:180px;">'
                + '      <div style="font-size:12px;color:#6ee7b7;font-weight:800;margin-bottom:4px;">LIVE ROOM · HOST: ' + esc(state.profile.name) + '</div>'
                + '      <div style="font-size:22px;font-weight:900;letter-spacing:0.12em;margin-bottom:6px;">' + esc(room.code) + '</div>'
                + '      <div style="font-size:12.5px;color:var(--sf-muted);margin-bottom:10px;">Zero-CDN local SVG QR invite · 1 participant synced</div>'
                + '      <div style="display:flex;gap:8px;flex-wrap:wrap;">'
                + (room.item ? '<button type="button" class="sf-btn-play" id="sf-wp-play-btn" style="height:36px;padding:0 14px;font-size:13px;">Launch Synced Player</button>' : '')
                + '        <button type="button" class="sf-ghost-btn" id="sf-wp-leave-btn" style="padding:7px 12px;font-size:12.5px;">End Room</button>'
                + '      </div>'
                + '    </div>'
                + '  </div>'
                + '</div>';
        }
        html += '</div>';
        openModal(html);

        var bd = $('sf-modal-backdrop');
        bd.querySelector('[data-m-close]').addEventListener('click', closeModal);
        var createBtn = bd.querySelector('#sf-wp-create-btn');
        if (createBtn) {
            createBtn.addEventListener('click', function () {
                var code = 'SF-' + Math.random().toString(36).slice(2, 6).toUpperCase();
                state.watchParty = { code: code, item: targetItem || visibleCatalog()[0] };
                renderProfileHeader();
                openWatchTogetherModal(state.watchParty.item);
                showToast('Watch Together room ' + code + ' started.');
            });
        }
        var leaveBtn = bd.querySelector('#sf-wp-leave-btn');
        if (leaveBtn) {
            leaveBtn.addEventListener('click', function () {
                state.watchParty = null;
                renderProfileHeader();
                closeModal();
                showToast('Ended Watch Together room.');
            });
        }
        var playBtn = bd.querySelector('#sf-wp-play-btn');
        if (playBtn && room && room.item) {
            playBtn.addEventListener('click', function () {
                closeModal();
                openPlayer(room.item);
            });
        }
    }

    function openCommandPalette() {
        state.cmdSelected = 0;
        openModal(''
            + '<input type="text" class="sf-cmd-input" id="sf-cmd-input" placeholder="Jump to a title, switch profile, change theme, or start Watch Together..." autocomplete="off" />'
            + '<div class="sf-cmd-list" id="sf-cmd-list" role="listbox"></div>');
        var bd = $('sf-modal-backdrop');
        var input = bd.querySelector('#sf-cmd-input');
        var listEl = bd.querySelector('#sf-cmd-list');
        var entries = [];

        function buildEntries(q) {
            var ql = (q || '').trim().toLowerCase();
            var items = [];
            visibleCatalog().forEach(function (it) {
                items.push({
                    title: it.title,
                    sub: it.type + ' · ' + it.year + ' · ' + it.rating,
                    run: function () { closeModal(); openDetailModal(it); }
                });
            });
            PROFILES.forEach(function (pr) {
                if (pr.id !== state.profile.id) {
                    items.push({
                        title: 'Switch Profile: ' + pr.name,
                        sub: pr.role,
                        run: function () { closeModal(); selectProfile(pr.id); }
                    });
                }
            });
            ['netflix', 'oled', 'glass', 'midnight'].forEach(function (th) {
                items.push({
                    title: 'Visual Preset: ' + th.toUpperCase(),
                    sub: 'Appearance',
                    run: function () { closeModal(); setPreset(th); }
                });
            });
            if (!state.profile.isKids) {
                items.push({
                    title: 'Watch Together',
                    sub: state.watchParty ? ('Active Room ' + state.watchParty.code) : 'Start synced room',
                    run: function () { openWatchTogetherModal(null); }
                });
            }
            return items.filter(function (e) {
                return !ql || e.title.toLowerCase().indexOf(ql) !== -1 || e.sub.toLowerCase().indexOf(ql) !== -1;
            }).slice(0, 12);
        }

        function paint() {
            entries = buildEntries(input.value);
            if (state.cmdSelected >= entries.length) { state.cmdSelected = Math.max(0, entries.length - 1); }
            listEl.innerHTML = entries.length
                ? entries.map(function (e, i) {
                    return '<button type="button" class="sf-cmd-item' + (i === state.cmdSelected ? ' is-selected' : '') + '" data-cmd-idx="' + i + '">'
                        + '<span>' + esc(e.title) + '</span><small>' + esc(e.sub) + '</small>'
                        + '</button>';
                }).join('')
                : '<div style="padding:18px;text-align:center;color:var(--sf-muted);font-size:13px;">No matching actions or titles.</div>';
            Array.prototype.forEach.call(listEl.querySelectorAll('[data-cmd-idx]'), function (btn) {
                btn.addEventListener('click', function () {
                    var idx = Number(btn.getAttribute('data-cmd-idx'));
                    if (entries[idx]) { entries[idx].run(); }
                });
            });
        }

        input.addEventListener('input', function () { state.cmdSelected = 0; paint(); });
        input.addEventListener('keydown', function (ev) {
            if (ev.key === 'ArrowDown') { ev.preventDefault(); if (entries.length) { state.cmdSelected = (state.cmdSelected + 1) % entries.length; paint(); } }
            else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (entries.length) { state.cmdSelected = (state.cmdSelected - 1 + entries.length) % entries.length; paint(); } }
            else if (ev.key === 'Enter') { ev.preventDefault(); if (entries[state.cmdSelected]) { entries[state.cmdSelected].run(); } }
        });
        paint();
        input.focus();
    }

    // Cinema Player: Real Wikimedia Commons CC-BY <video> + Animated Fallback Canvas
    function setPlayerStatus(text) {
        var el = $('sf-player-status');
        if (!el) { return; }
        el.textContent = text || '';
        el.hidden = !text;
    }

    function stopFallbackLoop() {
        if (state.player.fallbackRaf) {
            cancelAnimationFrame(state.player.fallbackRaf);
            state.player.fallbackRaf = null;
        }
    }

    function clearLoadTimer() {
        if (state.player.loadTimer) {
            clearTimeout(state.player.loadTimer);
            state.player.loadTimer = null;
        }
    }

    function drawFallbackFrame(ts) {
        var pl = state.player;
        if (!pl.open || !pl.fallbackMode) { return; }
        var canvas = $('sf-fallback-canvas');
        var ctx = canvas ? canvas.getContext('2d') : null;
        var item = pl.item;
        if (ctx && item) {
            if (pl.lastTickMs && pl.fallbackPlaying) {
                var dt = Math.min(0.25, (ts - pl.lastTickMs) / 1000) * pl.speed;
                pl.fallbackTime = Math.min(item.runtimeSec, pl.fallbackTime + dt);
                if (pl.fallbackTime >= item.runtimeSec) { pl.fallbackPlaying = false; }
            }
            pl.lastTickMs = ts;

            var w = canvas.width;
            var h = canvas.height;
            var p = item.palette || ['#222', '#444', '#000'];
            var grad = ctx.createRadialGradient(
                w * (0.5 + 0.22 * Math.sin(pl.fallbackTime * 0.4)),
                h * (0.42 + 0.14 * Math.cos(pl.fallbackTime * 0.3)),
                40,
                w * 0.5,
                h * 0.5,
                w * 0.72
            );
            grad.addColorStop(0, p[1]);
            grad.addColorStop(0.55, p[0]);
            grad.addColorStop(1, p[2]);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);

            // Subtle cinema letterbox bars & animated title plate
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(0, 0, w, 64);
            ctx.fillRect(0, h - 64, w, 64);
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.font = '900 54px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(item.title, w / 2, h / 2 - 10);
            ctx.fillStyle = 'rgba(255,255,255,0.72)';
            ctx.font = '600 22px sans-serif';
            ctx.fillText('Fallback Cinema Stage · ' + formatClock(pl.fallbackTime) + ' / ' + formatClock(item.runtimeSec), w / 2, h / 2 + 34);
            ctx.font = '500 16px sans-serif';
            ctx.fillStyle = 'rgba(255,255,255,0.55)';
            ctx.fillText('Wikimedia Commons stream unavailable or offline — all OSD controls remain interactive', w / 2, h / 2 + 72);

            syncOsdTime(pl.fallbackTime, item.runtimeSec);
        }
        pl.fallbackRaf = requestAnimationFrame(drawFallbackFrame);
    }

    function resetVideo(video) {
        video.onerror = video.oncanplay = video.onplay = video.onpause = video.ontimeupdate = null;
        try { video.pause(); } catch (e) {}
        video.removeAttribute('src');
        video.load();
    }

    function activateFallbackStage(reason) {
        var pl = state.player;
        var video = $('sf-video');
        var canvas = $('sf-fallback-canvas');
        clearLoadTimer();
        if (video) {
            // Keep the timeline position and stop any pending download or stale media events
            if (isFinite(video.currentTime) && video.currentTime > 0) { pl.fallbackTime = video.currentTime; }
            resetVideo(video);
            video.hidden = true;
        }
        pl.fallbackMode = true;
        pl.fallbackPlaying = true;
        pl.lastTickMs = 0;
        if (canvas) { canvas.hidden = false; }
        $('sf-osd-play').textContent = 'Pause';
        setPlayerStatus(reason || 'Offline fallback stage active (Wikimedia stream unavailable)');
        stopFallbackLoop();
        pl.fallbackRaf = requestAnimationFrame(drawFallbackFrame);
    }

    function syncOsdTime(cur, dur) {
        var safeDur = (dur && isFinite(dur) && dur > 0) ? dur : (state.player.item ? state.player.item.runtimeSec : 100);
        var safeCur = Math.max(0, Math.min(safeDur, cur || 0));
        $('sf-time-cur').textContent = formatClock(safeCur);
        $('sf-time-dur').textContent = formatClock(safeDur);
        $('sf-scrub').value = String(Math.round((safeCur / safeDur) * 1000));

        var introEnd = (state.player.item && state.player.item.introEndSec) || 35;
        $('sf-skip-pill').hidden = !(safeCur >= 4 && safeCur < introEnd);
    }

    function openPlayer(item) {
        var pl = state.player;
        pl.open = true;
        pl.item = item;
        pl.fallbackMode = false;
        pl.fallbackTime = Math.floor((item.progress || 0) * item.runtimeSec);
        pl.speed = Number($('sf-osd-speed').value) || 1;
        stopFallbackLoop();
        clearLoadTimer();

        $('sf-player-overlay').hidden = false;
        $('sf-osd-title').textContent = item.title;
        $('sf-osd-sub').textContent = item.year + ' · ' + item.rating + ' · ' + item.genres.join(' · ');
        $('sf-osd-source-link').href = item.wikimediaPage;

        var video = $('sf-video');
        var canvas = $('sf-fallback-canvas');
        canvas.hidden = true;
        video.hidden = false;
        video.innerHTML = '';

        var sourceIndex = 0;
        function loadNextSource() {
            clearLoadTimer();
            if (!pl.open || pl.fallbackMode) { return; }
            if (sourceIndex >= item.sources.length) {
                activateFallbackStage('Wikimedia Commons stream could not load — switched to Fallback Stage');
                return;
            }
            var srcObj = item.sources[sourceIndex++];
            setPlayerStatus('Loading Wikimedia Commons stream (' + sourceIndex + '/' + item.sources.length + ')...');
            video.src = srcObj.src;
            video.playbackRate = pl.speed;
            video.muted = pl.muted;
            video.load();
            pl.loadTimer = setTimeout(function () {
                if (pl.open && !pl.fallbackMode && video.readyState < 2) {
                    loadNextSource();
                }
            }, 12000);
            var playProm = video.play();
            if (playProm && typeof playProm.catch === 'function') {
                playProm.catch(function () {
                    // Autoplay block is not a fatal source error; let user click Play
                    $('sf-osd-play').textContent = 'Play';
                });
            }
        }

        video.onerror = function () { loadNextSource(); };
        video.oncanplay = function () {
            clearLoadTimer();
            if (!pl.open || pl.fallbackMode) { return; }
            setPlayerStatus('');
            if (pl.fallbackTime > 5 && video.currentTime < 2 && isFinite(video.duration) && pl.fallbackTime < video.duration - 15) {
                try { video.currentTime = pl.fallbackTime; } catch (e) {}
            }
        };
        video.onplay = function () { if (pl.open && !pl.fallbackMode) { $('sf-osd-play').textContent = 'Pause'; } };
        video.onpause = function () { if (pl.open && !pl.fallbackMode) { $('sf-osd-play').textContent = 'Play'; } };
        video.ontimeupdate = function () {
            if (!pl.fallbackMode) {
                syncOsdTime(video.currentTime, video.duration);
            }
        };

        loadNextSource();
        syncOsdTime(pl.fallbackTime, item.runtimeSec);
    }

    function closePlayer() {
        var pl = state.player;
        var video = $('sf-video');
        clearLoadTimer();
        stopFallbackLoop();
        if (pl.item) {
            var cur = pl.fallbackMode ? pl.fallbackTime : (video ? video.currentTime : 0);
            var dur = pl.fallbackMode ? pl.item.runtimeSec : ((video && isFinite(video.duration) && video.duration > 0) ? video.duration : pl.item.runtimeSec);
            if (dur > 0 && cur > 0) {
                pl.item.progress = Math.max(0, Math.min(0.96, cur / dur));
            }
        }
        if (video) { resetVideo(video); }
        if (document.fullscreenElement && document.exitFullscreen) {
            var ex = document.exitFullscreen();
            if (ex && typeof ex.catch === 'function') { ex.catch(function () {}); }
        }
        pl.open = false;
        pl.fallbackMode = false;
        $('sf-player-overlay').hidden = true;
        setPlayerStatus('');
        renderHero();
        renderMain();
    }

    function seekPlayerBy(deltaSec) {
        var pl = state.player;
        if (!pl.open || !pl.item) { return; }
        if (pl.fallbackMode) {
            pl.fallbackTime = Math.max(0, Math.min(pl.item.runtimeSec, pl.fallbackTime + deltaSec));
            syncOsdTime(pl.fallbackTime, pl.item.runtimeSec);
            return;
        }
        var v = $('sf-video');
        if (v && isFinite(v.duration)) {
            v.currentTime = Math.max(0, Math.min(v.duration, (v.currentTime || 0) + deltaSec));
        }
    }

    function skipPlayerIntro() {
        var pl = state.player;
        if (!pl.open || !pl.item) { return; }
        var target = pl.item.introEndSec || 35;
        if (pl.fallbackMode) {
            pl.fallbackTime = target;
            syncOsdTime(pl.fallbackTime, pl.item.runtimeSec);
        } else {
            var v = $('sf-video');
            if (v && isFinite(v.duration)) {
                try { v.currentTime = target; } catch (e) {}
            } else {
                // Metadata not loaded yet: oncanplay seeks to fallbackTime
                pl.fallbackTime = target;
            }
        }
        showToast('Skipped intro');
    }

    function setPreset(preset) {
        state.preset = preset;
        document.body.setAttribute('data-preset', preset);
        $('demo-preset-select').value = preset;
    }

    function cyclePreset() {
        var order = ['netflix', 'oled', 'glass', 'midnight'];
        var next = order[(order.indexOf(state.preset) + 1) % order.length];
        setPreset(next);
        showToast('Visual preset: ' + next);
    }

    function renderAll() {
        renderProfileHeader();
        renderDropdown();
        renderSubnav();
        renderHero();
        renderMain();
    }

    // Offset the sticky app header below the demo toolbar, whose height changes when it wraps
    function syncDemoBarHeight() {
        document.documentElement.style.setProperty('--demo-bar-h', $('demo-bar').offsetHeight + 'px');
    }
    window.addEventListener('resize', syncDemoBarHeight);
    syncDemoBarHeight();

    // Wire events
    $('demo-preset-select').addEventListener('change', function (ev) { setPreset(ev.target.value); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-viewport]'), function (btn) {
        btn.addEventListener('click', function () {
            state.viewport = btn.getAttribute('data-viewport');
            $('demo-stage').classList.toggle('is-mobile-frame', state.viewport === 'mobile');
            Array.prototype.forEach.call(document.querySelectorAll('[data-viewport]'), function (b) {
                b.classList.toggle('is-active', b === btn);
            });
        });
    });
    $('demo-open-picker-btn').addEventListener('click', function () { $('sf-picker-overlay').hidden = false; });
    $('demo-open-cmd-btn').addEventListener('click', openCommandPalette);
    $('sf-picker-close-btn').addEventListener('click', function () { $('sf-picker-overlay').hidden = true; });
    $('sf-brand-btn').addEventListener('click', function () {
        state.category = 'all';
        state.search = '';
        $('sf-search-input').value = '';
        renderAll();
    });
    $('sf-profile-pill').addEventListener('click', function (ev) {
        ev.stopPropagation();
        state.dropdownOpen = !state.dropdownOpen;
        renderDropdown();
    });
    $('sf-exit-kids-btn').addEventListener('click', function () {
        selectProfile('alex');
    });
    $('sf-surprise-btn').addEventListener('click', function () {
        var list = visibleCatalog();
        var pick = list[Math.floor(Math.random() * list.length)];
        if (pick) { openDetailModal(pick); }
    });
    $('sf-search-input').addEventListener('input', function (ev) {
        state.search = String(ev.target.value || '').trim();
        renderHero();
        renderMain();
        renderSubnav();
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-dock-cat]'), function (btn) {
        btn.addEventListener('click', function () {
            state.category = btn.getAttribute('data-dock-cat');
            state.search = '';
            $('sf-search-input').value = '';
            renderAll();
        });
    });
    $('sf-dock-profile-btn').addEventListener('click', function () {
        $('sf-picker-overlay').hidden = false;
    });

    // Player OSD controls
    $('sf-osd-back').addEventListener('click', closePlayer);
    $('sf-osd-play').addEventListener('click', function () {
        var pl = state.player;
        if (pl.fallbackMode) {
            pl.fallbackPlaying = !pl.fallbackPlaying;
            pl.lastTickMs = 0;
            $('sf-osd-play').textContent = pl.fallbackPlaying ? 'Pause' : 'Play';
            return;
        }
        var v = $('sf-video');
        if (v.paused) {
            var p = v.play();
            if (p && typeof p.catch === 'function') { p.catch(function () {}); }
        } else {
            v.pause();
        }
    });
    $('sf-osd-rw').addEventListener('click', function () { seekPlayerBy(-10); });
    $('sf-osd-ff').addEventListener('click', function () { seekPlayerBy(10); });
    $('sf-osd-mute').addEventListener('click', function () {
        state.player.muted = !state.player.muted;
        $('sf-video').muted = state.player.muted;
        $('sf-osd-mute').textContent = state.player.muted ? 'Unmute' : 'Mute';
    });
    $('sf-osd-speed').addEventListener('change', function (ev) {
        var rate = Number(ev.target.value) || 1;
        state.player.speed = rate;
        $('sf-video').playbackRate = rate;
    });
    $('sf-osd-fallback-toggle').addEventListener('click', function () {
        var pl = state.player;
        if (!pl.open || !pl.item) { return; }
        if (pl.fallbackMode) {
            // Resume the <video> stream from the current fallback timestamp
            if (pl.item.runtimeSec > 0) { pl.item.progress = Math.max(0, Math.min(0.96, pl.fallbackTime / pl.item.runtimeSec)); }
            openPlayer(pl.item);
        } else {
            activateFallbackStage('Fallback Cinema Stage enabled manually');
        }
    });
    $('sf-osd-wp-btn').addEventListener('click', function () { openWatchTogetherModal(state.player.item); });
    $('sf-osd-fs').addEventListener('click', function () {
        var el = $('sf-player-overlay');
        if (document.fullscreenElement && document.exitFullscreen) {
            var ex = document.exitFullscreen();
            if (ex && typeof ex.catch === 'function') { ex.catch(function () {}); }
        } else if (el && el.requestFullscreen) {
            var rq = el.requestFullscreen();
            if (rq && typeof rq.catch === 'function') { rq.catch(function () {}); }
        }
    });
    $('sf-scrub').addEventListener('input', function (ev) {
        var frac = Number(ev.target.value) / 1000;
        var pl = state.player;
        if (pl.fallbackMode && pl.item) {
            pl.fallbackTime = frac * pl.item.runtimeSec;
            syncOsdTime(pl.fallbackTime, pl.item.runtimeSec);
        } else {
            var v = $('sf-video');
            if (v && isFinite(v.duration)) { v.currentTime = frac * v.duration; }
        }
    });
    $('sf-skip-pill').addEventListener('click', skipPlayerIntro);

    // Global keyboard shortcuts
    document.addEventListener('click', function (ev) {
        var dd = $('sf-account-dropdown');
        if (state.dropdownOpen && (!dd || !dd.contains(ev.target))) { closeDropdown(); }
    });
    document.addEventListener('keydown', function (ev) {
        var key = String(ev.key || '');
        var tag = (ev.target && ev.target.tagName) || '';
        var inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        if ((ev.ctrlKey || ev.metaKey) && key.toLowerCase() === 'k') {
            ev.preventDefault();
            openCommandPalette();
            return;
        }
        if (key === 'Escape') {
            if (!$('sf-modal-backdrop').hidden) { closeModal(); return; }
            if (state.player.open) { closePlayer(); return; }
            if (state.dropdownOpen) { closeDropdown(); return; }
            if (!$('sf-picker-overlay').hidden) { $('sf-picker-overlay').hidden = true; return; }
        }
        if (inInput || !$('sf-modal-backdrop').hidden || !$('sf-picker-overlay').hidden) { return; }
        if (key === '/' && !state.player.open) {
            ev.preventDefault();
            $('sf-search-input').focus();
        } else if (state.player.open && key.toLowerCase() === 's' && !$('sf-skip-pill').hidden) {
            ev.preventDefault();
            skipPlayerIntro();
        } else if (state.player.open && key === ' ') {
            ev.preventDefault();
            $('sf-osd-play').click();
        }
    });

    renderPickerOverlay();
    renderAll();
})();
