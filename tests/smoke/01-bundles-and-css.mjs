import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
    rootDir,
    cssDir,
    jsFiles,
    cssFiles,
    configJsFiles,
    combinedJs,
    configShellHtml,
    configCss,
    configJs,
} from './context.mjs';

export function runBundleAndCssChecks() {
    // 1. Verify all JS modules concatenate in exact Ordinal order & parse with zero syntax errors
    assert.ok(jsFiles.length >= 20, 'Expected all modular StreamFlix JS files in Web/js');
    assert.equal(jsFiles[0], '01a-core-state-and-storage.js', 'First JS module must be 01a-core-state-and-storage.js (opens IIFE)');
    assert.equal(jsFiles[jsFiles.length - 1], '14b-dpad-and-command-palette.js', 'Last JS module must be 14b-dpad-and-command-palette.js (closes IIFE)');

    new vm.Script(combinedJs, { filename: 'streamflix-bundle.js' });
    console.log(`[PASS] JS bundle syntax check passed (${jsFiles.length} modules, ${Math.round(combinedJs.length / 1024)} KB)`);

    // 2. Verify modular configPage.html + configPage.css + Configuration/js/*.js assemble & parse cleanly
    assert.ok(configJsFiles.length >= 4, 'Expected modular admin scripts under Configuration/js/');
    assert.match(configShellHtml, /\/\*__STREAMFLIX_CONFIG_CSS__\*\//, 'configPage.html must contain CSS assembly placeholder');
    assert.match(configShellHtml, /\/\*__STREAMFLIX_CONFIG_JS__\*\//, 'configPage.html must contain JS assembly placeholder');
    new vm.Script(configJs, { filename: 'configPage.js' });
    {
        const rawAdminCss = configCss.replace(/\/\*[\s\S]*?\*\//g, '');
        assert.equal((rawAdminCss.match(/\{/g) || []).length, (rawAdminCss.match(/\}/g) || []).length, 'Unbalanced braces in configPage.css');
    }
    {
        const objRelDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'obj', 'Release');
        if (fs.existsSync(objRelDir)) {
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
    console.log(`[PASS] Modular configPage.html + configPage.css + Configuration/js (${configJsFiles.length} modules) syntax & brace checks passed`);

    // 3. Verify CSS bundle balanced braces & zero external third-party URLs (SEC-05)
    for (const cf of cssFiles) {
        const fullCss = fs.readFileSync(path.join(cssDir, cf), 'utf8');
        const raw = fullCss.replace(/\/\*[\s\S]*?\*\//g, '');
        const opens = (raw.match(/\{/g) || []).length;
        const closes = (raw.match(/\}/g) || []).length;
        assert.equal(opens, closes, `Unbalanced CSS braces in ${cf}: {=${opens}, }=${closes}`);
        assert.doesNotMatch(raw, /url\(\s*['"]?https?:\/\//i, `${cf} must not reference external third-party HTTP(S) font/image URLs (SEC-05)`);
    }
    console.log(`[PASS] CSS brace balance & zero-external-CDN check passed (${cssFiles.length} stylesheets)`);
}
