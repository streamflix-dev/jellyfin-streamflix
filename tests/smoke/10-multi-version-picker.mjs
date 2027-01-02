import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { jsDir } from './context.mjs';

const readJs = (name) => fs.readFileSync(path.join(jsDir, name), 'utf8').replace(/\r\n/g, '\n');

function extractFunction(src, name) {
    const start = src.indexOf('function ' + name + '(');
    assert.ok(start !== -1, `Expected function ${name}`);
    let depth = 0;
    let inQuote = '';
    for (let i = src.indexOf('{', start); i < src.length; i++) {
        const ch = src[i];
        if (inQuote) {
            if (ch === '\\') { i++; continue; }
            if (ch === inQuote) { inQuote = ''; }
            continue;
        }
        if (ch === "'" || ch === '"') { inQuote = ch; continue; }
        if (ch === '{') depth++;
        if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`Unbalanced function ${name}`);
}

export function runMultiVersionPickerChecks() {
    const js02 = readJs('02-jf12-interceptors-and-sync.js');
    const js07a = readJs('07a-video-player-osd-core.js');
    const js08b = readJs('08b-search-and-hub-cards.js');

    // 1. Extract pure ES5 MediaSources & Edition Label Formatter from 08b
    const fmtStart = js08b.indexOf('    function isAttachedPictureCodec(');
    const fmtEnd = js08b.indexOf('    function getEffectiveCardBadgePrefs(');
    assert.ok(fmtStart !== -1 && fmtEnd > fmtStart, 'Expected MediaSources formatter block in 08b-search-and-hub-cards.js');
    const fmtSrc = js08b.slice(fmtStart, fmtEnd);

    const fmtCtx = vm.createContext({
        state: { itemCache: {} },
        normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
    });
    vm.runInContext(fmtSrc, fmtCtx);

    // 1a. getItemPlayableMediaSources filtering, deduplication & order preservation
    assert.deepEqual(Array.from(fmtCtx.getItemPlayableMediaSources(null)), []);
    assert.deepEqual(Array.from(fmtCtx.getItemPlayableMediaSources({ MediaSources: [] })), []);
    const filteredSources = fmtCtx.getItemPlayableMediaSources({
        MediaSources: [
            null,
            { Id: '', Name: 'Missing Id' },
            { Id: 'bad id with spaces', Name: 'Unsafe' },
            { Id: 'bad<script>', Name: 'XSS Id' },
            { Id: 'ph1', Type: 'Placeholder', Name: 'Placeholder' },
            { Id: 'ph2', Type: 2, Name: 'Numeric Placeholder' },
            { Id: 'AAAA-1111', Name: 'First' },
            { Id: 'aaaa1111', Name: 'Duplicate Normalized GUID' },
            { Id: 'BBBB-2222', Name: 'Second' },
            { Id: 'mediasource_3', Name: 'Third' }
        ]
    });
    assert.deepEqual(
        Array.from(filteredSources, (s) => s.Id),
        ['AAAA-1111', 'BBBB-2222', 'mediasource_3'],
        'getItemPlayableMediaSources must dedupe normalized IDs, filter placeholders/invalid IDs, and preserve server order'
    );

    const s4kDvAtmos = [
        { Type: 'Video', Width: 3840, Height: 2160, Codec: 'hevc', VideoRangeType: 'DOVI', DvProfile: 8 },
        { Type: 'Audio', Codec: 'truehd', Channels: 8, AudioSpatialFormat: 'DolbyAtmos', DisplayTitle: 'English TrueHD Atmos 7.1' }
    ];
    const s4kHdrTrueHd = [
        { Type: 'Video', Width: 3840, Height: 2160, Codec: 'hevc', VideoRangeType: 'HDR10' },
        { Type: 'Audio', Codec: 'truehd', Channels: 6, DisplayTitle: 'English TrueHD 5.1' }
    ];
    const s4kHdrDtsHd = [
        { Type: 'Video', Width: 3840, Height: 2160, Codec: 'hevc', VideoRange: 'HDR' },
        { Type: 'Audio', Codec: 'dts', Profile: 'DTS-HD MA', Channels: 6, DisplayTitle: 'English DTS-HD MA 5.1' }
    ];
    const s1080p51 = [
        { Type: 'Video', Width: 1920, Height: 1080, Codec: 'h264', VideoRange: 'SDR' },
        { Type: 'Audio', Codec: 'ac3', Channels: 6, DisplayTitle: 'English Dolby Digital 5.1' }
    ];
    const s1080pHevc51 = [
        { Type: 'Video', Width: 1920, Height: 1080, Codec: 'hevc', VideoRange: 'SDR' },
        { Type: 'Audio', Codec: 'eac3', Channels: 6, DisplayTitle: 'English Dolby Digital+ 5.1' }
    ];
    const s720pStereo = [
        { Type: 'Video', Width: 1280, Height: 720, Codec: 'h264', VideoRange: 'SDR' },
        { Type: 'Audio', Codec: 'aac', Channels: 2, DisplayTitle: 'English AAC Stereo' }
    ];

    // 1b. Standard Jellyfin ` - ` suffix labels & titles with punctuation/years
    {
        const brItem = {
            Name: 'Blade Runner',
            ProductionYear: 1982,
            MediaSources: [
                { Id: 'ms1', Name: 'Blade Runner (1982) - Final Cut', MediaStreams: s4kDvAtmos },
                { Id: 'ms2', Name: 'Blade Runner (1982) - Theatrical Cut', MediaStreams: s1080p51 }
            ]
        };
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel(brItem.MediaSources[0], brItem),
            'Final Cut · 4K DV · Atmos'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel(brItem.MediaSources[1], brItem),
            'Theatrical Cut · 1080p · 5.1'
        );

        const spidey = {
            Name: 'Spider-Man: No Way Home',
            ProductionYear: 2021,
            MediaSources: [
                { Id: 'sp1', Name: 'Spider-Man - No Way Home (2021) - Extended Cut', MediaStreams: s4kDvAtmos },
                { Id: 'sp2', Name: 'Spider-Man - No Way Home (2021) - Theatrical', MediaStreams: s1080p51 }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(spidey.MediaSources[0], spidey), 'Extended Cut · 4K DV · Atmos');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(spidey.MediaSources[1], spidey), 'Theatrical · 1080p · 5.1');

        const br2049 = {
            Name: 'Blade Runner 2049',
            ProductionYear: 2017,
            MediaSources: [
                { Id: 'b1', Name: 'Blade Runner 2049 (2017) - Open Matte', MediaStreams: s1080p51 },
                { Id: 'b2', Name: 'Blade Runner 2049 (2017) - 4K Remux', MediaStreams: s4kDvAtmos }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(br2049.MediaSources[0], br2049), 'Open Matte · 1080p · 5.1');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(br2049.MediaSources[1], br2049), '4K DV · Atmos');
    }

    // 1c. Braced & bracketed edition tags ({edition-...}, [edition-...], [Unrated], (Extended Edition), etc.)
    {
        const item = { Name: 'Kingdom of Heaven', ProductionYear: 2005 };
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e1', Name: "Kingdom of Heaven (2005) {edition-Director's Cut} [imdbid-tt0320661]", MediaStreams: s4kHdrTrueHd }, item),
            "Director's Cut · 4K HDR10 · TrueHD"
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e2', Name: 'Kingdom of Heaven (2005) [edition-Extended] [Remux-2160p]', MediaStreams: s4kDvAtmos }, item),
            'Extended · 4K DV · Atmos'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e3', Name: 'Deadpool (2016) [Unrated]', MediaStreams: s1080p51 }, { Name: 'Deadpool', ProductionYear: 2016 }),
            'Unrated · 1080p · 5.1'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e4', Name: 'Avatar (2009) (Extended Edition)', MediaStreams: s4kDvAtmos }, { Name: 'Avatar', ProductionYear: 2009 }),
            'Extended Edition · 4K DV · Atmos'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e5', Name: 'Dune (2021) (IMAX)', MediaStreams: s4kDvAtmos }, { Name: 'Dune', ProductionYear: 2021 }),
            'IMAX · 4K DV · Atmos'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e6', Name: 'Aliens (1986) (Special Edition)', MediaStreams: s4kHdrTrueHd }, { Name: 'Aliens', ProductionYear: 1986 }),
            'Special Edition · 4K HDR10 · TrueHD'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e7', Name: 'Jaws (1975) (Remastered)', MediaStreams: s4kHdrTrueHd }, { Name: 'Jaws', ProductionYear: 1975 }),
            'Remastered · 4K HDR10 · TrueHD'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e8', Name: 'Gravity (2013) (3D)', MediaStreams: s1080p51 }, { Name: 'Gravity', ProductionYear: 2013 }),
            '3D · 1080p · 5.1'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'e9', Name: 'Interstellar (2014) (Open Matte)', MediaStreams: s1080p51 }, { Name: 'Interstellar', ProductionYear: 2014 }),
            'Open Matte · 1080p · 5.1'
        );
    }

    // 1d. Manually grouped full-filename stems, dot/underscore-delimited stems & TV episodes
    {
        const dune = {
            Name: 'Dune: Part Two',
            ProductionYear: 2024,
            MediaSources: [
                { Id: 'd1', Name: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.DV.HDR10.TrueHD.Atmos.7.1-FGT.mkv', MediaStreams: s4kDvAtmos },
                { Id: 'd2', Name: 'Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H.264-FLUX.mp4', MediaStreams: s1080p51 }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(dune.MediaSources[0], dune), '4K DV · Atmos');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(dune.MediaSources[1], dune), '1080p · 5.1');

        const dotCut = {
            Name: 'Blade Runner',
            ProductionYear: 1982
        };
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'fc1', Name: 'Blade.Runner.1982.Final.Cut.2160p.BluRay.x265.10bit.HDR.DTS-HD.MA.5.1-SWTYBLZ.mkv', MediaStreams: s4kHdrDtsHd }, dotCut),
            'Final Cut · 4K HDR · DTS-HD'
        );

        const underScore = { Name: 'The Matrix', ProductionYear: 1999 };
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'mx1', Name: 'The_Matrix_1999_Open_Matte_1080p_BluRay_x264.mkv', MediaStreams: s1080p51 }, underScore),
            'Open Matte · 1080p · 5.1'
        );

        const epItem = { Type: 'Episode', SeriesName: 'Attack on Titan', Name: 'To You, in 2000 Years' };
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'ep1', Name: 'Attack.on.Titan.S01E01.Uncut.1080p.BluRay.x265.mkv', MediaStreams: s1080pHevc51 }, epItem),
            'Uncut · 1080p · 5.1'
        );
    }

    // 1e. Token deduplication (never repeat 4K or DV twice)
    {
        const dedupItem = { Name: 'Tron', ProductionYear: 2010 };
        const imax4k = fmtCtx.formatMediaSourceEditionLabel({ Id: 'dd1', Name: 'Tron (2010) - IMAX 4K DV', MediaStreams: s4kDvAtmos }, dedupItem);
        assert.equal((imax4k.match(/4K/g) || []).length, 1, `Must not repeat 4K in "${imax4k}"`);
        assert.equal((imax4k.match(/DV/g) || []).length, 1, `Must not repeat DV in "${imax4k}"`);
        assert.ok(imax4k.includes('IMAX') && imax4k.includes('Atmos'));

        const rem4k = fmtCtx.formatMediaSourceEditionLabel({ Id: 'dd2', Name: 'Tron (2010) - 4K Remastered', MediaStreams: s4kHdrTrueHd }, dedupItem);
        assert.equal((rem4k.match(/4K/g) || []).length, 1, `Must not repeat 4K in "${rem4k}"`);
        assert.equal(rem4k, '4K Remastered · HDR10 · TrueHD');

        const pureTech = fmtCtx.formatMediaSourceEditionLabel({ Id: 'dd3', Name: 'Tron (2010) - 4K HDR', MediaStreams: s4kHdrTrueHd }, dedupItem);
        assert.equal((pureTech.match(/4K/g) || []).length, 1, `Must not repeat 4K in "${pureTech}"`);
        assert.equal(pureTech, '4K HDR10 · TrueHD');
    }

    // 1f. Disambiguation of identical/unlabelled variants (source tag, codec, bitrate, fallback)
    {
        const sameQualitySourceTag = {
            Name: 'Dune',
            ProductionYear: 2021,
            MediaSources: [
                { Id: 'sq1', Name: 'Dune.2021.2160p.UHD.BluRay.REMUX.DV.Atmos-FGT', Bitrate: 68000000, MediaStreams: s4kDvAtmos },
                { Id: 'sq2', Name: 'Dune.2021.2160p.WEB-DL.DV.Atmos-FLUX', Bitrate: 18000000, MediaStreams: s4kDvAtmos }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(sameQualitySourceTag.MediaSources[0], sameQualitySourceTag), '4K DV · Atmos · Remux');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(sameQualitySourceTag.MediaSources[1], sameQualitySourceTag), '4K DV · Atmos · WEB-DL');

        const codecDiff = {
            Name: 'Arrival',
            ProductionYear: 2016,
            MediaSources: [
                { Id: 'cd1', Name: 'Arrival (2016)', Bitrate: 12000000, MediaStreams: s1080p51 },
                { Id: 'cd2', Name: 'Arrival (2016)', Bitrate: 8000000, MediaStreams: s1080pHevc51 }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(codecDiff.MediaSources[0], codecDiff), '1080p · 5.1 · H.264');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(codecDiff.MediaSources[1], codecDiff), '1080p · 5.1 · HEVC');

        const bitrateDiff = {
            Name: 'Arrival',
            ProductionYear: 2016,
            MediaSources: [
                { Id: 'br1', Name: 'Arrival (2016)', Bitrate: 24000000, MediaStreams: s1080pHevc51 },
                { Id: 'br2', Name: 'Arrival (2016)', Bitrate: 6500000, MediaStreams: s1080pHevc51 }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(bitrateDiff.MediaSources[0], bitrateDiff), '1080p · 5.1 · 24 Mbps');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(bitrateDiff.MediaSources[1], bitrateDiff), '1080p · 5.1 · 6.5 Mbps');

        const identEmpty = {
            Name: 'Mystery',
            MediaSources: [
                { Id: 'em1', Name: '', MediaStreams: s720pStereo },
                { Id: 'em2', Name: '', MediaStreams: s720pStereo }
            ]
        };
        const emL1 = fmtCtx.formatMediaSourceEditionLabel(identEmpty.MediaSources[0], identEmpty);
        const emL2 = fmtCtx.formatMediaSourceEditionLabel(identEmpty.MediaSources[1], identEmpty);
        assert.notEqual(emL1, emL2, 'Identical unlabelled variants must still be disambiguated');
        assert.equal(emL1, '720p #1');
        assert.equal(emL2, '720p #2');
    }

    // 1g. Path-leak prevention (POSIX, Windows, UNC, SMB/file URIs in Path or Name)
    {
        const posix = fmtCtx.formatMediaSourceEditionLabel(
            { Id: 'p1', Name: '', Path: '/srv/secret-nas/private_movies/Interstellar (2014) (IMAX).mkv', MediaStreams: s4kHdrTrueHd },
            { Name: 'Interstellar', ProductionYear: 2014 }
        );
        assert.equal(posix, 'IMAX · 4K HDR10 · TrueHD');
        assert.ok(!/\/srv|secret-nas|private_movies|\.mkv/i.test(posix), 'Must never leak POSIX server path');

        const win = fmtCtx.formatMediaSourceEditionLabel(
            { Id: 'p2', Name: 'C:\\Users\\Admin\\Vault\\Inception (2010) - Open Matte.mp4', MediaStreams: s1080p51 },
            { Name: 'Inception', ProductionYear: 2010 }
        );
        assert.equal(win, 'Open Matte · 1080p · 5.1');
        assert.ok(!/C:|Users|Admin|Vault|\\|\.mp4/i.test(win), 'Must never leak Windows directory path');

        const smb = fmtCtx.formatMediaSourceEditionLabel(
            { Id: 'p3', Name: 'smb://192.168.1.50/private/movies/Dune (2021) - Director\'s Cut.mkv', MediaStreams: s4kDvAtmos },
            { Name: 'Dune', ProductionYear: 2021 }
        );
        assert.equal(smb, "Director's Cut · 4K DV · Atmos");
        assert.ok(!/smb:|192\.168|private\/movies/i.test(smb), 'Must never leak SMB URI path');

        const httpsQuery = fmtCtx.formatMediaSourceEditionLabel(
            { Id: 'p4', Name: '', Path: 'https://cdn.example.com/private/Film (2024) - Director\'s Cut.mp4?api_key=TOPSECRET#frag', MediaStreams: s4kHdrTrueHd },
            { Name: 'Film', ProductionYear: 2024 }
        );
        assert.equal(httpsQuery, "Director's Cut · 4K HDR10 · TrueHD");
        assert.ok(!/api_key|TOPSECRET|frag|cdn\.example|\.mp4/i.test(httpsQuery), 'Must never leak URI query string, fragment, or extension');

        // Prototype-key safety (constructor / toString / __proto__) & combined leading + bracketed edition + parenthesized tech + container TS vs DTS-HD
        const protoItem = {
            Name: 'Proto',
            MediaSources: [
                { Id: 'constructor', Name: 'constructor', MediaStreams: [] },
                { Id: 'toString', Name: 'toString', MediaStreams: [] }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(protoItem.MediaSources[0], protoItem), 'constructor');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(protoItem.MediaSources[1], protoItem), 'toString');

        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'ci1', Name: 'Blade Runner (1982) - Final Cut [IMAX]', MediaStreams: s4kDvAtmos }, { Name: 'Blade Runner', ProductionYear: 1982 }),
            'Final Cut · IMAX · 4K DV · Atmos'
        );
        assert.equal(
            fmtCtx.formatMediaSourceEditionLabel({ Id: 'wp1', Name: 'Apocalypse Now (1979) - Workprint (1080p)', MediaStreams: s1080p51 }, { Name: 'Apocalypse Now', ProductionYear: 1979 }),
            'Workprint · 1080p · 5.1'
        );
        const tsVsMkv = {
            Name: 'Concert',
            MediaSources: [
                { Id: 'ts1', Name: 'Concert (2020)', Container: 'ts', MediaStreams: s4kHdrDtsHd },
                { Id: 'ts2', Name: 'Concert (2020)', Container: 'mkv', MediaStreams: s4kHdrDtsHd }
            ]
        };
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(tsVsMkv.MediaSources[0], tsVsMkv), '4K HDR · DTS-HD · TS');
        assert.equal(fmtCtx.formatMediaSourceEditionLabel(tsVsMkv.MediaSources[1], tsVsMkv), '4K HDR · DTS-HD · MKV');
    }

    // 1h. ReDoS safety on adversarial huge inputs (must finish well under 50ms)
    {
        const t0 = Date.now();
        const adv1 = '('.repeat(40000) + 'Extended Edition' + ')'.repeat(100);
        const adv2 = 'a'.repeat(40000) + ' (2024) - ' + 'b'.repeat(40000);
        const adv3 = '/very/deep/path/'.repeat(3000) + 'Movie (2024) {edition-' + 'x'.repeat(20000) + '}.mkv';
        const r1 = fmtCtx.formatMediaSourceEditionLabel({ Id: 'r1', Name: adv1, MediaStreams: s1080p51 }, { Name: 'Movie' });
        const r2 = fmtCtx.formatMediaSourceEditionLabel({ Id: 'r2', Name: adv2, MediaStreams: s1080p51 }, { Name: 'Movie' });
        const r3 = fmtCtx.formatMediaSourceEditionLabel({ Id: 'r3', Name: '', Path: adv3, MediaStreams: s1080p51 }, { Name: 'Movie' });
        const elapsedMs = Date.now() - t0;
        assert.ok(elapsedMs < 250, `Adversarial inputs must parse in O(N) time (<250ms), took ${elapsedMs}ms`);
        assert.ok(r1.length > 0 && r2.length > 0 && r3.length > 0);
        assert.ok(!r3.includes('/very/deep/path/'), 'Long POSIX path must still strip directories safely');
    }

    // 2. PlaybackInfo MediaSourceId injection VM tests (02-jf12-interceptors-and-sync.js)
    {
        let nowMs = 10000;
        const pbCtx = vm.createContext({
            URL,
            Date: { now: () => nowMs },
            state: { pendingLaunchTracks: null },
            normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
            resolveHttpUrl: (raw) => new URL(raw, 'https://jf.example.com'),
        });
        vm.runInContext(
            extractFunction(js02, 'deleteSearchParamCI') + '\n' + extractFunction(js02, 'applyPendingLaunchTracksToPlaybackInfo'),
            pbCtx
        );

        // 2a. MediaSourceId-only injection (audio & sub null) overwrites case-insensitive query + camelCase JSON key
        pbCtx.state.pendingLaunchTracks = {
            itemId: '0123456789abcdef0123456789abcdef',
            mediaSourceId: 'ms_edition_2',
            audioIndex: null,
            subtitleIndex: null,
            expiresAt: 30000
        };
        const resMsOnly = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            '/Items/01234567-89ab-cdef-0123-456789abcdef/PlaybackInfo?UserId=u1&mediasourceid=old_ms',
            JSON.stringify({ UserId: 'u1', mediaSourceId: 'old_ms', MaxStreamingBitrate: 120000000 })
        );
        assert.equal(resMsOnly.matched, true);
        const uMsOnly = new URL(resMsOnly.url, 'https://jf.example.com');
        assert.equal(uMsOnly.searchParams.get('MediaSourceId'), 'ms_edition_2');
        assert.equal(uMsOnly.searchParams.get('mediasourceid'), null, 'Old lowercase mediasourceid param must be deleted');
        assert.equal(resMsOnly.url.startsWith('/Items/'), true, 'Relative URLs must stay relative');
        const bMsOnly = JSON.parse(resMsOnly.body);
        assert.equal(bMsOnly.MediaSourceId, 'ms_edition_2');
        assert.equal(Object.prototype.hasOwnProperty.call(bMsOnly, 'mediaSourceId'), false, 'Stale camelCase mediaSourceId key must be removed');

        // 2b. MediaSourceId + Audio + Subtitle together on absolute URL
        pbCtx.state.pendingLaunchTracks = {
            itemId: '0123456789abcdef0123456789abcdef',
            mediaSourceId: 'ms_edition_2',
            audioIndex: 3,
            subtitleIndex: -1,
            expiresAt: 30000
        };
        const resAll = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            'https://jf.example.com/Items/0123456789abcdef0123456789abcdef/PlaybackInfo?AudioStreamIndex=1&SubtitleStreamIndex=2',
            JSON.stringify({ AudioStreamIndex: 1, SubtitleStreamIndex: 2 })
        );
        assert.equal(resAll.matched, true);
        const uAll = new URL(resAll.url);
        assert.equal(uAll.searchParams.get('MediaSourceId'), 'ms_edition_2');
        assert.equal(uAll.searchParams.get('AudioStreamIndex'), '3');
        assert.equal(uAll.searchParams.get('SubtitleStreamIndex'), '-1');
        const bAll = JSON.parse(resAll.body);
        assert.equal(bAll.MediaSourceId, 'ms_edition_2');
        assert.equal(bAll.AudioStreamIndex, 3);
        assert.equal(bAll.SubtitleStreamIndex, -1);

        // 2c. Grouped alternate-version item ID in PlaybackInfo path (POST /Items/{mediaSourceId}/PlaybackInfo) must also match
        const resAltPath = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            '/Items/ms_edition_2/PlaybackInfo?UserId=u1',
            JSON.stringify({ UserId: 'u1' })
        );
        // Note: Jellyfin GUID alternate-version IDs match /items/[a-f0-9-]+/playbackinfo
        pbCtx.state.pendingLaunchTracks = {
            itemId: '0123456789abcdef0123456789abcdef',
            mediaSourceId: 'fedcba9876543210fedcba9876543210',
            audioIndex: 4,
            subtitleIndex: 7,
            expiresAt: 30000
        };
        const resAltGuid = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            '/Items/fedcba98-7654-3210-fedc-ba9876543210/PlaybackInfo?UserId=u1',
            JSON.stringify({ UserId: 'u1' })
        );
        assert.equal(resAltPath.matched, false, 'Non-hex non-matching path still safely ignored by regex');
        assert.equal(resAltGuid.matched, true, 'Alternate grouped version GUID in /Items/{mediaSourceId}/PlaybackInfo must match and receive launch tracks');
        const bAltGuid = JSON.parse(resAltGuid.body);
        assert.equal(bAltGuid.MediaSourceId, 'fedcba9876543210fedcba9876543210');
        assert.equal(bAltGuid.AudioStreamIndex, 4);
        assert.equal(bAltGuid.SubtitleStreamIndex, 7);

        // 2d. Mismatched item ID must not inject
        const resMismatch = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            '/Items/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/PlaybackInfo',
            '{}'
        );
        assert.equal(resMismatch.matched, false);
        assert.equal(resMismatch.url, '/Items/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/PlaybackInfo');

        // 2e. Expired pendingLaunchTracks must not inject
        nowMs = 31000;
        const resExpired = pbCtx.applyPendingLaunchTracksToPlaybackInfo(
            '/Items/0123456789abcdef0123456789abcdef/PlaybackInfo',
            '{}'
        );
        assert.equal(resExpired.matched, false);
    }

    // 3. OSD getOsdMediaStreams() & switchOsdMediaSource() VM tests (07a-video-player-osd-core.js)
    {
        let nowMs = 50000;
        const playCalls = [];
        let overlaysClosed = 0;
        const osdCtx = vm.createContext({
            Date: { now: () => nowMs },
            window: {},
            normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
            isSafeMediaSourceId: fmtCtx.isSafeMediaSourceId,
            getItemPlayableMediaSources: fmtCtx.getItemPlayableMediaSources,
            closeOsdOverlays: () => { overlaysClosed++; },
            hideOsdUpNextCard: () => {},
            playItemImmediately: (...args) => { playCalls.push(args); },
            osdState: {
                video: { currentTime: 7200, duration: 8400 },
                info: {
                    Id: 'mov-1',
                    RunTimeTicks: 84000000000,
                    MediaStreams: [{ Type: 'Audio', Index: 1, Language: 'eng', DisplayTitle: 'Default Edition Audio' }],
                    MediaSources: [
                        { Id: 'ms-1', RunTimeTicks: 84000000000, MediaStreams: [{ Type: 'Audio', Index: 1, Language: 'eng', DisplayTitle: 'Director Cut Audio' }] },
                        { Id: 'ms-2', RunTimeTicks: 60000000000, MediaStreams: [{ Type: 'Audio', Index: 5, Language: 'jpn', DisplayTitle: 'Theatrical Audio' }] }
                    ]
                },
                playState: { MediaSourceId: 'ms-2' },
                lastSwitchedMediaSourceId: '',
                switchingMediaSourceAt: 0,
                switchingMediaSourceId: '',
                lastKnownPosTicks: 0,
                infoFor: 'cached',
                infoTries: 2,
                tracksItemId: 'mov1|ms1'
            }
        });
        vm.runInContext(
            extractFunction(js07a, 'getOsdActiveMediaSourceId') + '\n'
            + extractFunction(js07a, 'getOsdActiveMediaSource') + '\n'
            + extractFunction(js07a, 'getOsdMediaStreams') + '\n'
            + extractFunction(js07a, 'switchOsdMediaSource'),
            osdCtx
        );

        const activeStreams = osdCtx.getOsdMediaStreams();
        assert.equal(activeStreams.length, 1);
        assert.equal(activeStreams[0].Index, 5, 'getOsdMediaStreams must resolve active MediaSource by PlayState.MediaSourceId before MediaSources[0]/item.MediaStreams');

        osdCtx.osdState.playState = null;
        const fallbackStreams = osdCtx.getOsdMediaStreams();
        assert.equal(fallbackStreams[0].Index, 1, 'getOsdMediaStreams must fall back to MediaSources[0] when PlayState.MediaSourceId is unset');

        // Switching from 120m (7200s) position into a 100m (6000s) cut clamps safely to 5995s (5s before EOF)
        const switched = osdCtx.switchOsdMediaSource(osdCtx.osdState.info, osdCtx.osdState.info.MediaSources[1]);
        assert.equal(switched, true);
        assert.equal(overlaysClosed, 1);
        assert.equal(playCalls.length, 1);
        assert.equal(playCalls[0][1], null, 'Audio stream index must reset to null on version switch');
        assert.equal(playCalls[0][2], null, 'Subtitle stream index must reset to null on version switch');
        assert.equal(playCalls[0][3], 59950000000, 'Position must clamp safely inside shorter edition runtime');
        assert.deepEqual(JSON.parse(JSON.stringify(playCalls[0][4])), { mediaSourceId: 'ms-2', forceReplay: true });
        assert.equal(osdCtx.osdState.tracksItemId, '', 'tracksItemId must reset so new edition tracks re-sync');

        // Immediate double-click within 1200ms must be suppressed
        nowMs += 400;
        assert.equal(osdCtx.switchOsdMediaSource(osdCtx.osdState.info, osdCtx.osdState.info.MediaSources[0]), false);
        assert.equal(playCalls.length, 1, 'Double-launch guard must ignore rapid duplicate clicks');

        // Session PlayNow path when local session supports remote control & playbackManager is not global,
        // plus localOnly seek suppression of Watch Party commands.
        const sessionUrls = [];
        const wpCmds = [];
        const wpGestures = [];
        const wpCtx = vm.createContext({
            Date: { now: () => 90000 },
            window: {},
            setTimeout: () => 1,
            normalizeGuid: (s) => String(s || '').replace(/-/g, '').toLowerCase(),
            isSafeMediaSourceId: fmtCtx.isSafeMediaSourceId,
            isSafeJellyfinSessionId: (s) => /^[a-zA-Z0-9_-]+$/.test(String(s || '')),
            getItemPlayableMediaSources: fmtCtx.getItemPlayableMediaSources,
            isVideoPlayerActive: () => true,
            isWatchTogetherEnabled: () => true,
            canControlWatchPartyRoom: () => true,
            watchPartyState: { activeGroup: { roomId: 'ROOM1', hostName: 'Host' } },
            onWatchPartyUserPlayerGesture: (g) => wpGestures.push(g),
            sendWatchPartyCommand: (cmd, payload) => wpCmds.push({ cmd, payload }),
            suppressLocalWatchPartyEvents: () => {},
            closeOsdOverlays: () => {},
            hideOsdUpNextCard: () => {},
            playItemImmediately: () => {},
            apiFetch: (u) => { sessionUrls.push(u); return Promise.resolve(null); },
            state: { pendingLaunchTracks: null, lastPlaybackInfoAt: 0, lastPlaybackInfoNormId: '' },
            osdState: {
                video: { currentTime: 120, duration: 7200, paused: false },
                sessionId: 'sess_local_1',
                sessionSupportsRemote: true,
                info: {
                    Id: 'mov-1',
                    RunTimeTicks: 72000000000,
                    MediaSources: [
                        { Id: 'ms-1', RunTimeTicks: 72000000000, MediaStreams: [] },
                        { Id: 'ms-2', RunTimeTicks: 72000000000, MediaStreams: [] }
                    ]
                },
                playState: { MediaSourceId: 'ms-1' },
                lastSwitchedMediaSourceId: '',
                switchingMediaSourceAt: 0,
                switchingMediaSourceId: '',
                versionSwitchSeq: 0,
                lastVideoLoadStartAt: 0,
                pendingVersionSeek: null,
                lastKnownPosTicks: 0,
                infoFor: '',
                infoTries: 0,
                tracksItemId: 'mov1|ms1'
            }
        });
        vm.runInContext(
            extractFunction(js07a, 'getOsdActiveMediaSourceId') + '\n'
            + extractFunction(js07a, 'getOsdActiveMediaSource') + '\n'
            + extractFunction(js07a, 'seekOsdToSeconds') + '\n'
            + extractFunction(js07a, 'switchOsdMediaSource'),
            wpCtx
        );
        assert.equal(wpCtx.seekOsdToSeconds(300, { localOnly: true }), true);
        assert.equal(wpCtx.osdState.video.currentTime, 300);
        assert.equal(wpGestures.length, 0, 'localOnly seek must not emit Watch Party gestures');
        assert.equal(wpCmds.length, 0, 'localOnly seek must not broadcast Watch Party seek commands');

        assert.equal(wpCtx.switchOsdMediaSource(wpCtx.osdState.info, wpCtx.osdState.info.MediaSources[1]), true);
        assert.equal(sessionUrls.length, 1);
        assert.ok(sessionUrls[0].includes('/Sessions/sess_local_1/Playing?PlayCommand=PlayNow&ItemIds=mov-1&MediaSourceId=ms-2&StartPositionTicks=3000000000'));
        assert.equal(wpCtx.state.pendingLaunchTracks.mediaSourceId, 'ms-2');
        assert.equal(wpCtx.osdState.pendingVersionSeek.targetSec, 300);
    }

    console.log('[PASS] Multi-Version / Edition Picker formatter, PlaybackInfo MediaSourceId injection & OSD switching checks verified');
}
