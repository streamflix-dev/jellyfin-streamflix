import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { minify } from 'terser';

const jsDir = path.resolve(process.argv[2] || 'Jellyfin.Plugin.StreamFlix/Web/js');
const outputPath = path.resolve(process.argv[3] || 'Jellyfin.Plugin.StreamFlix/obj/client.min.js');

// Match .NET StringComparer.Ordinal (UTF-16 code-unit order) used by Plugin.cs.
function compareOrdinal(a, b) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
}

async function main() {
    const files = fs.readdirSync(jsDir)
        .filter((name) => name.endsWith('.js'))
        .sort(compareOrdinal);

    if (files.length === 0) {
        throw new Error(`No client JS files found in ${jsDir}`);
    }

    const raw = files
        .map((name) => fs.readFileSync(path.join(jsDir, name), 'utf8').replace(/\r\n/g, '\n'))
        .join('\n');

    const result = await minify(raw, {
        ecma: 5,
        ie8: false,
        safari10: true,
        parse: {
            ecma: 5
        },
        compress: {
            ecma: 5,
            arrows: false,
            booleans_as_integers: false,
            computed_props: false,
            drop_console: false,
            hoist_funs: false,
            keep_fargs: true,
            passes: 2,
            typeofs: false
        },
        mangle: {
            safari10: true
        },
        format: {
            ecma: 5,
            ascii_only: false,
            comments: false,
            safari10: true
        }
    });

    if (!result || typeof result.code !== 'string' || result.code.length === 0) {
        throw new Error('Terser produced empty output for the StreamFlix client script bundle.');
    }

    // Syntax-verify the minified bundle before embedding it into the plugin DLL.
    new vm.Script(result.code, { filename: 'streamflix-client.min.js' });

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, result.code, 'utf8');

    const rawKb = (Buffer.byteLength(raw, 'utf8') / 1024).toFixed(1);
    const minKb = (Buffer.byteLength(result.code, 'utf8') / 1024).toFixed(1);
    const pct = ((1 - Buffer.byteLength(result.code, 'utf8') / Buffer.byteLength(raw, 'utf8')) * 100).toFixed(1);
    console.log(`StreamFlix client JS minified (ES5): ${rawKb} KB -> ${minKb} KB (-${pct}%, ${files.length} modules)`);
}

main().catch((err) => {
    console.error('[StreamFlix] Client JS minification failed:', err && err.message ? err.message : err);
    process.exit(1);
});
