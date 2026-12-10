import fs from 'node:fs';
import path from 'node:path';

export const rootDir = process.cwd();
export const jsDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Web', 'js');
export const cssDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Web', 'css');
export const configDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Configuration');
export const configJsDir = path.join(configDir, 'js');
export const ctrlDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Controllers');
export const svcDir = path.join(rootDir, 'Jellyfin.Plugin.StreamFlix', 'Services');
export const configHtmlPath = path.join(configDir, 'configPage.html');
export const configCssPath = path.join(configDir, 'configPage.css');

const ordinalSort = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).sort(ordinalSort);
export const cssFiles = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).sort(ordinalSort);
export const configJsFiles = fs.readdirSync(configJsDir).filter((f) => f.endsWith('.js')).sort(ordinalSort);

export const combinedJs = jsFiles
    .map((f) => `/* === ${f} === */\n` + fs.readFileSync(path.join(jsDir, f), 'utf8'))
    .join('\n');

export const configShellHtml = fs.readFileSync(configHtmlPath, 'utf8');
export const configCss = fs.readFileSync(configCssPath, 'utf8');
export const configJs = configJsFiles
    .map((f) => fs.readFileSync(path.join(configJsDir, f), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n');

export const configHtml = configShellHtml
    .replace('/*__STREAMFLIX_CONFIG_CSS__*/', () => configCss)
    .replace('/*__STREAMFLIX_CONFIG_JS__*/', () => configJs);

export function readJsPrefix(prefix) {
    return jsFiles
        .filter((f) => f.startsWith(prefix))
        .map((f) => fs.readFileSync(path.join(jsDir, f), 'utf8'))
        .join('\n');
}

export function readWatchPartyJs() {
    return jsFiles
        .filter((f) => f.startsWith('12c-') || f.startsWith('12d-'))
        .map((f) => fs.readFileSync(path.join(jsDir, f), 'utf8'))
        .join('\n');
}

export function readCssPrefix(prefix) {
    return cssFiles
        .filter((f) => f.startsWith(prefix))
        .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
        .join('\n');
}

export function readCtrl(name) {
    const parts = [path.join(ctrlDir, `StreamFlixController.${name}.cs`)];
    if (name === 'Profiles') {
        parts.push(path.join(ctrlDir, 'StreamFlixController.AvatarsAndPrefs.cs'));
    } else if (name === 'Auth') {
        parts.push(path.join(ctrlDir, 'StreamFlixController.Pairing.cs'));
    }
    return parts.filter((p) => fs.existsSync(p)).map((p) => fs.readFileSync(p, 'utf8')).join('\n');
}

export function readSvc(name) {
    return fs.readdirSync(svcDir)
        .filter((f) => f === `${name}.cs` || (f.startsWith(`${name}.`) && f.endsWith('.cs')))
        .sort(ordinalSort)
        .map((f) => fs.readFileSync(path.join(svcDir, f), 'utf8'))
        .join('\n');
}

export function makeStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
        setItem: (k, v) => map.set(String(k), String(v)),
        removeItem: (k) => map.delete(String(k)),
        clear: () => map.clear(),
    };
}

const broadcastChannels = new Set();

export class MockBroadcastChannel {
    constructor(name) {
        this.name = name;
        this.onmessage = null;
        broadcastChannels.add(this);
    }
    postMessage(data) {
        for (const ch of broadcastChannels) {
            if (ch !== this && ch.name === this.name && typeof ch.onmessage === 'function') {
                ch.onmessage({ data: structuredClone(data) });
            }
        }
    }
    close() {
        broadcastChannels.delete(this);
    }
}

export function splitTopLevel(s) {
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const ch of s) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
            parts.push(cur.trim());
            cur = '';
        } else {
            cur += ch;
        }
    }
    parts.push(cur.trim());
    return parts;
}

export const createLiveTvHubDom = () => {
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
