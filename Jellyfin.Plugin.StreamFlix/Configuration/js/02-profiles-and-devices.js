                function normalizeIdKey(id) {
                    return String(id || '').replace(/-/g, '').trim().toLowerCase();
                }

                function renderHeroLibraries() {
                    var host = $('#StreamFlixHeroLibrariesList');
                    if (!host) {
                        return;
                    }
                    var heroLibs = availableLibraries.filter(function (lib) { return lib.rawType !== 'books'; });
                    if (!heroLibs.length) {
                        host.innerHTML = '<div class="bfx-empty">No media libraries found yet.</div>';
                        return;
                    }
                    var selectedMap = {};
                    selectedHeroLibIds.forEach(function (id) {
                        selectedMap[normalizeIdKey(id)] = true;
                    });
                    host.innerHTML = heroLibs.map(function (lib) {
                        var checked = Boolean(selectedMap[normalizeIdKey(lib.id)]);
                        return ''
                            + '<label class="bfx-lib-chip">'
                            + '  <input type="checkbox" data-hero-lib-id="' + esc(lib.id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '  <span>' + esc(lib.name) + '</span>'
                            + (lib.type ? '<span class="bfx-lib-type">' + esc(lib.type) + '</span>' : '')
                            + '</label>';
                    }).join('');
                }

                function getCheckedHeroLibraryIds() {
                    if (!heroLibrariesLoaded) {
                        return selectedHeroLibIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-hero-lib-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-hero-lib-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                var CANONICAL_NAV_BUILTINS = [
                    { id: 'series', label: 'Shows' },
                    { id: 'movies', label: 'Movies' },
                    { id: 'books', label: 'Books' },
                    { id: 'music', label: 'Music' },
                    { id: 'photos', label: 'Photos' },
                    { id: 'hot', label: 'New & Popular' },
                    { id: 'livetv', label: 'Live TV' },
                    { id: 'discover', label: 'Discover' },
                    { id: 'collections', label: 'Collections' },
                    { id: 'top10', label: 'Top 10' },
                    { id: 'mylist', label: 'My List' }
                ];

                function normalizeNavOrderToken(raw) {
                    var clean = String(raw || '').trim();
                    if (!clean) {
                        return '';
                    }
                    var lower = clean.toLowerCase();
                    for (var i = 0; i < CANONICAL_NAV_BUILTINS.length; i++) {
                        if (CANONICAL_NAV_BUILTINS[i].id === lower) {
                            return lower;
                        }
                    }
                    if (lower.indexOf('lib:') === 0) {
                        var norm = normalizeIdKey(clean.slice(4));
                        return /^[0-9a-f]{32}$/.test(norm) ? ('lib:' + norm) : '';
                    }
                    return '';
                }

                function buildDefaultAdminNavOrder() {
                    var pre = ['series', 'movies', 'books', 'music', 'photos', 'hot', 'livetv', 'discover'];
                    var libs = availableLibraries
                        .map(function (lib) {
                            var norm = normalizeIdKey(lib.id);
                            return /^[0-9a-f]{32}$/.test(norm) ? ('lib:' + norm) : '';
                        })
                        .filter(Boolean);
                    var post = ['collections', 'top10', 'mylist'];
                    return pre.concat(libs, post);
                }

                function normalizeAdminNavOrder(rawOrder) {
                    var seen = {};
                    var next = [];
                    (Array.isArray(rawOrder) ? rawOrder : []).forEach(function (tok) {
                        var norm = normalizeNavOrderToken(tok);
                        if (norm && !seen[norm]) {
                            seen[norm] = true;
                            next.push(norm);
                        }
                    });
                    var defOrder = buildDefaultAdminNavOrder();
                    defOrder.forEach(function (tok) {
                        if (!seen[tok]) {
                            seen[tok] = true;
                            if (tok.indexOf('lib:') === 0) {
                                var colIdx = next.indexOf('collections');
                                if (colIdx !== -1) {
                                    next.splice(colIdx, 0, tok);
                                    return;
                                }
                            }
                            next.push(tok);
                        }
                    });
                    currentNavOrder = next;
                }

                function isAdminNavOrderDefault() {
                    if (!heroLibrariesLoaded && currentNavOrder.some(function (tok) { return tok.indexOf('lib:') === 0; })) {
                        return false;
                    }
                    var defOrder = buildDefaultAdminNavOrder();
                    var knownMap = {};
                    defOrder.forEach(function (t) { knownMap[t] = true; });
                    var active = currentNavOrder.filter(function (t) { return Boolean(knownMap[t]); });
                    return active.join(',') === defOrder.join(',');
                }

                function getNavOrderForSave() {
                    if (!heroLibrariesLoaded) {
                        return navOrderCustomized ? currentNavOrder.slice(0, 64) : [];
                    }
                    return isAdminNavOrderDefault() ? [] : currentNavOrder.slice(0, 64);
                }

                function swapAdminNavTokens(tokA, tokB) {
                    var idxA = currentNavOrder.indexOf(tokA);
                    var idxB = currentNavOrder.indexOf(tokB);
                    if (idxA === -1 || idxB === -1 || idxA === idxB) {
                        return false;
                    }
                    var tmp = currentNavOrder[idxA];
                    currentNavOrder[idxA] = currentNavOrder[idxB];
                    currentNavOrder[idxB] = tmp;
                    navOrderCustomized = !isAdminNavOrderDefault();
                    return true;
                }

                function moveAdminNavTokenBefore(dragTok, targetTok) {
                    var fromIdx = currentNavOrder.indexOf(dragTok);
                    var toIdx = currentNavOrder.indexOf(targetTok);
                    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) {
                        return false;
                    }
                    currentNavOrder.splice(fromIdx, 1);
                    var insertIdx = currentNavOrder.indexOf(targetTok);
                    if (insertIdx === -1) {
                        currentNavOrder.push(dragTok);
                    } else {
                        currentNavOrder.splice(fromIdx < toIdx ? insertIdx + 1 : insertIdx, 0, dragTok);
                    }
                    navOrderCustomized = !isAdminNavOrderDefault();
                    return true;
                }

                function bindAdminNavDrag(host, selector, attrName, onDropToken) {
                    var dragTok = '';
                    Array.prototype.forEach.call(host.querySelectorAll(selector), function (el) {
                        el.addEventListener('dragstart', function (ev) {
                            dragTok = el.getAttribute(attrName) || '';
                            el.classList.add('is-dragging');
                            if (ev.dataTransfer) {
                                ev.dataTransfer.effectAllowed = 'move';
                                try { ev.dataTransfer.setData('text/plain', dragTok); } catch (e) {}
                            }
                        });
                        el.addEventListener('dragend', function () {
                            dragTok = '';
                            el.classList.remove('is-dragging');
                            Array.prototype.forEach.call(host.querySelectorAll('.is-drag-over'), function (x) {
                                x.classList.remove('is-drag-over');
                            });
                        });
                        el.addEventListener('dragover', function (ev) {
                            if (!dragTok) {
                                return;
                            }
                            var targetTok = el.getAttribute(attrName) || '';
                            if (targetTok && targetTok !== dragTok) {
                                ev.preventDefault();
                                el.classList.add('is-drag-over');
                            }
                        });
                        el.addEventListener('dragleave', function () {
                            el.classList.remove('is-drag-over');
                        });
                        el.addEventListener('drop', function (ev) {
                            var targetTok = el.getAttribute(attrName) || '';
                            el.classList.remove('is-drag-over');
                            if (!dragTok || !targetTok || dragTok === targetTok) {
                                return;
                            }
                            ev.preventDefault();
                            onDropToken(dragTok, targetTok);
                        });
                    });
                }

                // Mirrors Web client matchBuiltInKindForView / isDuplicateBuiltInLibraryName so the preview matches the live nav bar.
                function matchAdminBuiltInKindForName(name) {
                    var nm = String(name || '').trim().toLowerCase();
                    if (nm === 'movies' || nm === 'films') { return 'movies'; }
                    if (nm === 'shows' || nm === 'tv shows' || nm === 'tv' || nm === 'series') { return 'series'; }
                    if (nm === 'books' || nm === 'ebooks' || nm === 'e-books') { return 'books'; }
                    if (nm === 'collections' || nm === 'boxsets' || nm === 'box sets') { return 'collections'; }
                    return '';
                }

                function matchAdminBuiltInKindForLibrary(lib) {
                    if (!lib) {
                        return '';
                    }
                    return matchAdminBuiltInKindForName(lib.name) || (String(lib.rawType || '').toLowerCase() === 'boxsets' ? 'collections' : '');
                }

                function bindAdminNavMoveButtons(host, moveAttr, orderedTokens, onMoved) {
                    Array.prototype.forEach.call(host.querySelectorAll('button[' + moveAttr + ']'), function (btn) {
                        btn.addEventListener('click', function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            var tok = btn.getAttribute('data-nav-token') || '';
                            var dir = parseInt(btn.getAttribute(moveAttr), 10) || 0;
                            var curPos = orderedTokens.indexOf(tok);
                            var targetTok = curPos === -1 ? '' : (orderedTokens[curPos + dir] || '');
                            if (targetTok && swapAdminNavTokens(tok, targetTok)) {
                                onMoved(tok, dir);
                            }
                        });
                    });
                }

                function focusAdminNavMoveButton(host, moveAttr, focusToken, focusDir) {
                    if (!focusToken) {
                        return;
                    }
                    var fBtn = host.querySelector('button[data-nav-token="' + focusToken + '"][' + moveAttr + '="' + focusDir + '"]');
                    if (!fBtn || fBtn.disabled) {
                        fBtn = host.querySelector('button[data-nav-token="' + focusToken + '"]:not(:disabled)');
                    }
                    if (fBtn) {
                        try { fBtn.focus(); } catch (e) {}
                    }
                }

                function isAdminBuiltInNavVisible(id) {
                    var liveTvOn = Boolean($('#EnableLiveTv') && $('#EnableLiveTv').checked);
                    if (id === 'livetv') {
                        return liveTvOn;
                    }
                    if (id === 'discover') {
                        var seerrOn = Boolean($('#EnableSeerr') && $('#EnableSeerr').checked);
                        var discOn = !$('#EnableSeerrDiscover') || Boolean($('#EnableSeerrDiscover').checked);
                        return (seerrOn && discOn) || selectedNavHiddenBuiltIns.indexOf('discover') !== -1;
                    }
                    if (id === 'music') {
                        return hasMusicLibraries || selectedNavHiddenBuiltIns.indexOf('music') !== -1;
                    }
                    if (id === 'photos') {
                        return hasPhotosLibraries || selectedNavHiddenBuiltIns.indexOf('photos') !== -1;
                    }
                    return true;
                }

                function getAdminOrderedBuiltIns(includeHidden) {
                    var labelMap = {};
                    CANONICAL_NAV_BUILTINS.forEach(function (b) { labelMap[b.id] = b.label; });
                    var ordered = [];
                    currentNavOrder.forEach(function (tok) {
                        var vis = isAdminBuiltInNavVisible(tok);
                        if (labelMap[tok] && (includeHidden || vis)) {
                            ordered.push({ id: tok, label: labelMap[tok], visible: vis });
                        }
                    });
                    CANONICAL_NAV_BUILTINS.forEach(function (b) {
                        var exists = ordered.some(function (x) { return x.id === b.id; });
                        var vis = isAdminBuiltInNavVisible(b.id);
                        if (!exists && (includeHidden || vis)) {
                            ordered.push({ id: b.id, label: b.label, visible: vis });
                        }
                    });
                    return ordered;
                }

                function getAdminOrderedLibraries() {
                    var rank = {};
                    currentNavOrder.forEach(function (tok, idx) {
                        if (tok.indexOf('lib:') === 0) {
                            rank[tok] = idx;
                        }
                    });
                    return availableLibraries.slice().sort(function (a, b) {
                        var ta = 'lib:' + normalizeIdKey(a.id);
                        var tb = 'lib:' + normalizeIdKey(b.id);
                        var ra = Object.prototype.hasOwnProperty.call(rank, ta) ? rank[ta] : 9999;
                        var rb = Object.prototype.hasOwnProperty.call(rank, tb) ? rank[tb] : 9999;
                        if (ra !== rb) {
                            return ra - rb;
                        }
                        return availableLibraries.indexOf(a) - availableLibraries.indexOf(b);
                    });
                }

                function renderNavBuiltIns(focusToken, focusDir) {
                    var host = $('#StreamFlixNavBuiltInsList');
                    if (!host) {
                        return;
                    }
                    var hiddenMap = {};
                    selectedNavHiddenBuiltIns.forEach(function (id) { hiddenMap[String(id || '').toLowerCase()] = true; });
                    var allItems = getAdminOrderedBuiltIns(true);
                    var visibleItems = allItems.filter(function (item) { return item.visible; });

                    host.innerHTML = ''
                        + '<label class="bfx-lib-chip" style="opacity:.72;cursor:default;">'
                        + '  <input type="checkbox" checked disabled />'
                        + '  <span>Home</span>'
                        + '  <span class="bfx-lib-type">PINNED</span>'
                        + '</label>'
                        + allItems.map(function (item) {
                            var checked = !hiddenMap[item.id];
                            var vIdx = -1;
                            for (var k = 0; k < visibleItems.length; k++) {
                                if (visibleItems[k].id === item.id) {
                                    vIdx = k;
                                    break;
                                }
                            }
                            var isFirst = vIdx <= 0;
                            var isLast = vIdx === -1 || vIdx >= visibleItems.length - 1;
                            var cls = 'bfx-lib-chip is-sortable' + (item.visible ? '' : ' hide') + (checked ? '' : ' is-unchecked');
                            var extraId = item.id === 'livetv' ? ' id="StreamFlixNavLiveTvChip"' : '';
                            return ''
                                + '<label class="' + cls + '"' + extraId + ' draggable="true" data-nav-sort-token="' + esc(item.id) + '">'
                                + '  <input type="checkbox" data-nav-builtin="' + esc(item.id) + '"' + (checked ? ' checked' : '') + ' />'
                                + '  <span>' + esc(item.label) + '</span>'
                                + '  <span class="bfx-chip-move-group">'
                                + '    <button type="button" class="bfx-chip-move-btn" data-nav-builtin-move="-1" data-nav-token="' + esc(item.id) + '"' + (isFirst ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + esc(item.label) + ' left">&#8249;</button>'
                                + '    <button type="button" class="bfx-chip-move-btn" data-nav-builtin-move="1" data-nav-token="' + esc(item.id) + '"' + (isLast ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + esc(item.label) + ' right">&#8250;</button>'
                                + '  </span>'
                                + '</label>';
                        }).join('');

                    Array.prototype.forEach.call(host.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                        cb.addEventListener('change', function () {
                            var bid = String(cb.getAttribute('data-nav-builtin') || '').toLowerCase();
                            var chip = cb.closest ? cb.closest('.bfx-lib-chip') : null;
                            if (chip) {
                                chip.classList.toggle('is-unchecked', !cb.checked);
                            }
                            selectedNavHiddenBuiltIns = getUncheckedNavBuiltIns();
                            if (!navLibsTouched && selectedNavLibIds.length === 0) {
                                renderNavLibraries();
                            }
                            renderNavOrderPreview();
                        });
                    });

                    bindAdminNavMoveButtons(host, 'data-nav-builtin-move', visibleItems.map(function (item) { return item.id; }), function (tok, dir) {
                        renderNavBuiltIns(tok, dir);
                        renderNavOrderPreview();
                    });

                    bindAdminNavDrag(host, '[data-nav-sort-token]', 'data-nav-sort-token', function (dragTok, targetTok) {
                        if (moveAdminNavTokenBefore(dragTok, targetTok)) {
                            renderNavBuiltIns();
                            renderNavOrderPreview();
                        }
                    });

                    focusAdminNavMoveButton(host, 'data-nav-builtin-move', focusToken, focusDir);
                }

                function syncSelectedNavLibsFromDom() {
                    if (!heroLibrariesLoaded) {
                        return;
                    }
                    var checkedIds = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-lib-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-nav-lib-id');
                        if (id) {
                            checkedIds.push(id);
                        }
                    });
                    selectedNavLibIds = checkedIds.length > 0 ? checkedIds : ['__NONE__'];
                }

                function renderNavLibraries(focusToken, focusDir) {
                    var wrap = $('#StreamFlixNavLibrariesWrap');
                    var showLibsEl = $('#ShowLibrariesInNav');
                    if (wrap && showLibsEl) {
                        wrap.classList.toggle('hide', !showLibsEl.checked);
                    }
                    var host = $('#StreamFlixNavLibrariesList');
                    if (!host) {
                        return;
                    }
                    if (!availableLibraries.length) {
                        host.innerHTML = '<div class="bfx-empty">No media libraries found yet.</div>';
                        renderNavOrderPreview();
                        return;
                    }
                    var hasExplicit = selectedNavLibIds.length > 0;
                    var explicitNone = selectedNavLibIds.indexOf('__NONE__') !== -1;
                    var selectedMap = {};
                    selectedNavLibIds.forEach(function (id) {
                        selectedMap[normalizeIdKey(id)] = true;
                    });
                    var orderedLibs = getAdminOrderedLibraries();
                    host.innerHTML = orderedLibs.map(function (lib, idx) {
                        var tok = 'lib:' + normalizeIdKey(lib.id);
                        var checked = hasExplicit
                            ? (!explicitNone && Boolean(selectedMap[normalizeIdKey(lib.id)]))
                            : true;
                        return ''
                            + '<label class="bfx-lib-chip is-sortable' + (checked ? '' : ' is-unchecked') + '" draggable="true" data-nav-lib-token="' + esc(tok) + '">'
                            + '  <input type="checkbox" data-nav-lib-id="' + esc(lib.id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '  <span>' + esc(lib.name) + '</span>'
                            + (lib.type ? '<span class="bfx-lib-type">' + esc(lib.type) + '</span>' : '')
                            + '  <span class="bfx-chip-move-group">'
                            + '    <button type="button" class="bfx-chip-move-btn" data-nav-lib-move="-1" data-nav-token="' + esc(tok) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + esc(lib.name) + ' left">&#8249;</button>'
                            + '    <button type="button" class="bfx-chip-move-btn" data-nav-lib-move="1" data-nav-token="' + esc(tok) + '"' + (idx === orderedLibs.length - 1 ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + esc(lib.name) + ' right">&#8250;</button>'
                            + '  </span>'
                            + '</label>';
                    }).join('');
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-nav-lib-id]'), function (cb) {
                        cb.addEventListener('change', function () {
                            navLibsTouched = true;
                            var chip = cb.closest ? cb.closest('.bfx-lib-chip') : null;
                            if (chip) {
                                chip.classList.toggle('is-unchecked', !cb.checked);
                            }
                            syncSelectedNavLibsFromDom();
                            renderNavOrderPreview();
                        });
                    });
                    bindAdminNavMoveButtons(host, 'data-nav-lib-move', orderedLibs.map(function (lib) { return 'lib:' + normalizeIdKey(lib.id); }), function (tok, dir) {
                        renderNavLibraries(tok, dir);
                        renderNavOrderPreview();
                    });
                    bindAdminNavDrag(host, '[data-nav-lib-token]', 'data-nav-lib-token', function (dragTok, targetTok) {
                        if (moveAdminNavTokenBefore(dragTok, targetTok)) {
                            renderNavLibraries();
                            renderNavOrderPreview();
                        }
                    });
                    focusAdminNavMoveButton(host, 'data-nav-lib-move', focusToken, focusDir);
                    renderNavOrderPreview();
                }

                function renderNavOrderPreview(focusToken, focusDir) {
                    var host = $('#StreamFlixNavOrderBar');
                    if (!host) {
                        return;
                    }
                    var showLibsOn = Boolean($('#ShowLibrariesInNav') && $('#ShowLibrariesInNav').checked);
                    var hiddenMap = {};
                    getUncheckedNavBuiltIns().forEach(function (id) { hiddenMap[id] = true; });

                    var libByTok = {};
                    var visibleLibMap = {};
                    var suppressBuiltIn = {};
                    var hasExplicit = selectedNavLibIds.length > 0;
                    var explicitNone = selectedNavLibIds.indexOf('__NONE__') !== -1;
                    var selectedMap = {};
                    selectedNavLibIds.forEach(function (id) { selectedMap[normalizeIdKey(id)] = true; });

                    if (showLibsOn) {
                        availableLibraries.forEach(function (lib) {
                            var norm = normalizeIdKey(lib.id);
                            var tok = 'lib:' + norm;
                            var nameKind = matchAdminBuiltInKindForName(lib.name);
                            // Uncustomized default: keep built-in tabs and hide same-named duplicate libraries (Web client parity).
                            var isChecked = hasExplicit ? (!explicitNone && Boolean(selectedMap[norm])) : !(nameKind && !hiddenMap[nameKind]);
                            libByTok[tok] = lib;
                            var matchedKind = matchAdminBuiltInKindForLibrary(lib);
                            if (isChecked) {
                                visibleLibMap[tok] = true;
                                if (matchedKind) {
                                    suppressBuiltIn[matchedKind] = true;
                                }
                            } else if (hasExplicit && matchedKind) {
                                suppressBuiltIn[matchedKind] = true;
                            }
                        });
                    }

                    var builtInLabelMap = {};
                    CANONICAL_NAV_BUILTINS.forEach(function (b) { builtInLabelMap[b.id] = b.label; });

                    var activePills = [];
                    currentNavOrder.forEach(function (tok) {
                        if (builtInLabelMap[tok]) {
                            if (!isAdminBuiltInNavVisible(tok)) {
                                return;
                            }
                            if (!hiddenMap[tok] && !suppressBuiltIn[tok]) {
                                activePills.push({ token: tok, label: builtInLabelMap[tok], tag: '' });
                            }
                        } else if (visibleLibMap[tok] && libByTok[tok]) {
                            activePills.push({ token: tok, label: libByTok[tok].name, tag: libByTok[tok].type || 'Library' });
                        }
                    });

                    host.innerHTML = ''
                        + '<span class="bfx-nav-order-pill is-pinned"><span>Home</span><span class="bfx-nav-pill-tag">PINNED</span></span>'
                        + activePills.map(function (p, idx) {
                            return ''
                                + '<span class="bfx-nav-order-pill" draggable="true" data-nav-preview-token="' + esc(p.token) + '">'
                                + '  <span>' + esc(p.label) + '</span>'
                                + (p.tag ? '<span class="bfx-nav-pill-tag">' + esc(p.tag) + '</span>' : '')
                                + '  <button type="button" class="bfx-chip-move-btn" data-nav-preview-move="-1" data-nav-token="' + esc(p.token) + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move left" aria-label="Move ' + esc(p.label) + ' left">&#8249;</button>'
                                + '  <button type="button" class="bfx-chip-move-btn" data-nav-preview-move="1" data-nav-token="' + esc(p.token) + '"' + (idx === activePills.length - 1 ? ' disabled' : '') + ' title="Move right" aria-label="Move ' + esc(p.label) + ' right">&#8250;</button>'
                                + '</span>';
                        }).join('');

                    bindAdminNavMoveButtons(host, 'data-nav-preview-move', activePills.map(function (p) { return p.token; }), function (tok, dir) {
                        renderNavBuiltIns();
                        renderNavLibraries();
                        renderNavOrderPreview(tok, dir);
                    });

                    bindAdminNavDrag(host, '[data-nav-preview-token]', 'data-nav-preview-token', function (dragTok, targetTok) {
                        if (moveAdminNavTokenBefore(dragTok, targetTok)) {
                            renderNavBuiltIns();
                            renderNavLibraries();
                            renderNavOrderPreview();
                        }
                    });

                    var isDef = isAdminNavOrderDefault();
                    setPill('NavOrderCustomPill', isDef ? '' : 'ok', isDef ? 'Default Order' : 'Customized');
                    var resetNavBtn = $('#StreamFlixResetNavOrderBtn');
                    if (resetNavBtn) {
                        resetNavBtn.disabled = isDef;
                    }

                    focusAdminNavMoveButton(host, 'data-nav-preview-move', focusToken, focusDir);
                }

                function getUncheckedNavBuiltIns() {
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-builtin]'), function (cb) {
                        var id = cb.getAttribute('data-nav-builtin');
                        if (!id || !isAdminBuiltInNavVisible(id)) {
                            return;
                        }
                        if (!cb.checked) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                function getConfiguredNavLibraryIdsForSave() {
                    if (!heroLibrariesLoaded) {
                        return selectedNavLibIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(page.querySelectorAll('input[data-nav-lib-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-nav-lib-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    if (!navLibsTouched && selectedNavLibIds.length === 0 && availableLibraries.length > 0 && out.length === availableLibraries.length) {
                        return [];
                    }
                    return out.length > 0 ? out : ['__NONE__'];
                }

                function loadHeroLibraries() {
                    var fetchFolders = (typeof window.ApiClient !== 'undefined' && window.ApiClient && typeof window.ApiClient.ajax === 'function')
                        ? ApiClient.ajax({
                            type: 'GET',
                            url: ApiClient.getUrl('Library/VirtualFolders'),
                            dataType: 'json'
                        })
                        : window.fetch('/Library/VirtualFolders', { headers: { 'Accept': 'application/json' } }).then(function (r) { return r.ok ? r.json() : []; });
                    return fetchFolders.then(function (folders) {
                        var list = Array.isArray(folders) ? folders : [];
                        hasMusicLibraries = list.some(function (f) {
                            var ct = String((f && f.CollectionType) || '').toLowerCase();
                            return ct === 'music' || ct === 'audiobooks';
                        });
                        hasPhotosLibraries = list.some(function (f) {
                            var ct = String((f && f.CollectionType) || '').toLowerCase();
                            return ct === 'photos' || ct === 'homevideos';
                        });
                        availableLibraries = list
                            .map(function (f) {
                                var cType = String(f.CollectionType || '').toLowerCase();
                                return {
                                    id: String(f.ItemId || f.Id || '').trim(),
                                    name: String(f.Name || 'Library').trim(),
                                    type: cType === 'tvshows' ? 'TV' : (cType === 'movies' ? 'Movies' : (cType === 'books' ? 'Books' : (cType || 'Mixed'))),
                                    rawType: cType
                                };
                            })
                            .filter(function (f) {
                                return f.id && f.rawType !== 'music' && f.rawType !== 'audiobooks' && f.rawType !== 'photos' && f.rawType !== 'homevideos' && f.rawType !== 'playlists' && f.rawType !== 'livetv';
                            });
                        heroLibrariesLoaded = true;
                        normalizeAdminNavOrder(currentNavOrder);
                        renderHeroLibraries();
                        renderNavBuiltIns();
                        renderNavLibraries();
                    }).catch(function () {
                        $('#StreamFlixHeroLibrariesList').innerHTML = '<div class="bfx-empty">Could not load library list.</div>';
                        var navHost = $('#StreamFlixNavLibrariesList');
                        if (navHost) {
                            navHost.innerHTML = '<div class="bfx-empty">Could not load library list.</div>';
                        }
                    });
                }

                function resolveProfileLockBadge(p) {
                    if (!p || !p.googleLocked) {
                        return '';
                    }
                    var hint = p.googleAccountEmail || p.googleAccountHint || '';
                    var rawKind = String(p.accountLockKind || '').toLowerCase();
                    var googleOn = $('#EnableGoogleSignIn').checked && Boolean($('#GoogleClientId').value.trim());
                    var oidcOn = $('#EnableCustomOidc').checked && Boolean($('#OidcIssuerUrl').value.trim()) && Boolean($('#OidcClientId').value.trim());
                    var stdOn = $('#AllowStandardJellyfinLogin').checked;
                    var oidcLabel = ($('#OidcProviderName').value.trim() || 'OIDC');
                    var isEmail = !hint || hint.indexOf('@') !== -1;

                    var kind = rawKind;
                    if (kind === 'jellyfin') {
                        kind = 'jellyfin';
                    } else if (kind === 'oidc') {
                        kind = (!oidcOn && googleOn && isEmail) ? 'google' : 'oidc';
                    } else if (kind === 'google') {
                        kind = (!googleOn && oidcOn) ? 'oidc' : 'google';
                    } else if (kind === 'sso') {
                        kind = (oidcOn && !googleOn) ? 'oidc' : ((googleOn && !oidcOn) ? 'google' : 'sso');
                    } else if (hint && !isEmail) {
                        kind = oidcOn ? 'oidc' : 'jellyfin';
                    } else if (oidcOn && !googleOn) {
                        kind = 'oidc';
                    } else if (googleOn && oidcOn) {
                        kind = 'sso';
                    } else if (!googleOn && !oidcOn && stdOn) {
                        kind = 'jellyfin';
                    } else {
                        kind = 'google';
                    }

                    if (kind === 'jellyfin') {
                        return '<span class="bfx-badge cyan" title="Locked to a Jellyfin account">Jellyfin' + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    if (kind === 'oidc') {
                        return '<span class="bfx-badge indigo" title="Locked to ' + esc(oidcLabel) + '">' + esc(oidcLabel) + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    if (kind === 'sso') {
                        return '<span class="bfx-badge indigo" title="Locked to an SSO account">SSO' + (hint ? ' · ' + esc(hint) : '') + '</span>';
                    }
                    return '<span class="bfx-badge blue" title="Locked to a Google account">G ' + esc(hint) + '</span>';
                }

                function renderGuestPassManagers() {
                    var host = $('#GuestPassManagerProfiles');
                    if (!host) {
                        return;
                    }
                    if (!profiles.length) {
                        host.innerHTML = '<div class="bfx-empty">No profiles available yet.</div>';
                        return;
                    }
                    var selectedMap = {};
                    selectedGuestPassManagerIds.forEach(function (id) {
                        selectedMap[String(id || '').trim().toLowerCase()] = true;
                    });
                    var adminProfiles = profiles.filter(function (p) { return Boolean(p.isAdmin); });
                    var adultProfiles = profiles.filter(function (p) { return !p.isAdmin && !p.isKids; });
                    var chips = [];
                    adminProfiles.forEach(function (p) {
                        chips.push(''
                            + '<label class="bfx-lib-chip" style="opacity:.78;cursor:default;">'
                            + '  <input type="checkbox" checked disabled />'
                            + '  <span>' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name) + '</span>'
                            + '  <span class="bfx-lib-type">ADMIN</span>'
                            + '</label>');
                    });
                    adultProfiles.forEach(function (p) {
                        var isChecked = Boolean(selectedMap[String(p.id || '').trim().toLowerCase()]);
                        chips.push(''
                            + '<label class="bfx-lib-chip">'
                            + '  <input type="checkbox" data-gp-manager-id="' + esc(p.id) + '"' + (isChecked ? ' checked' : '') + ' />'
                            + '  <span>' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name) + '</span>'
                            + '</label>');
                    });
                    if (!chips.length) {
                        host.innerHTML = '<div class="bfx-empty">No adult profiles found.</div>';
                        return;
                    }
                    host.innerHTML = chips.join('');
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-gp-manager-id]'), function (cb) {
                        cb.addEventListener('change', function () {
                            selectedGuestPassManagerIds = getCheckedGuestPassManagerIds();
                        });
                    });
                }

                function getCheckedGuestPassManagerIds() {
                    var host = $('#GuestPassManagerProfiles');
                    if (!host || !profiles.length) {
                        return selectedGuestPassManagerIds.slice();
                    }
                    var out = [];
                    Array.prototype.forEach.call(host.querySelectorAll('input[data-gp-manager-id]:checked'), function (cb) {
                        var id = cb.getAttribute('data-gp-manager-id');
                        if (id) {
                            out.push(id);
                        }
                    });
                    return out;
                }

                function renderProfiles() {
                    if (!profiles.length) {
                        grid.innerHTML = '<div class="bfx-empty">No profiles yet. Click <strong>+ Add Profile</strong> above to create one.</div>';
                        renderGuestPassManagers();
                        renderStatus();
                        return;
                    }
                    var canDelete = profiles.length > 1;
                    grid.innerHTML = profiles.map(function (p, idx) {
                        var isExt = Boolean(p.isExternalUser);
                        var badges = ''
                            + (p.isOwner ? '<span class="bfx-badge red">OWNER</span>' : '')
                            + (p.isAdmin ? '<span class="bfx-badge amber">ADMIN</span>' : '')
                            + (isExt ? '<span class="bfx-badge muted" title="Hidden from the household Who\'s watching? screen; signs in independently">EXTERNAL USER</span>' : '')
                            + (p.isKids ? ('<span class="bfx-badge green">' + (p.kidsExitPinRequired !== false ? 'KIDS · EXIT LOCK' : 'KIDS') + '</span>') : '')
                            + (p.hasPin ? '<span class="bfx-badge">🔒 PIN</span>' : '')
                            + (p.passkeyCount > 0 ? ('<span class="bfx-badge cyan" title="Registered passkeys for this profile">' + esc(String(p.passkeyCount)) + (p.passkeyCount === 1 ? ' PASSKEY' : ' PASSKEYS') + '</span>') : '')
                            + resolveProfileLockBadge(p)
                            + (!p.jellyfinUserId ? '<span class="bfx-badge red">NOT LINKED</span>' : '');
                        return ''
                            + '<div class="bfx-prof" data-id="' + esc(p.id) + '">'
                            + '  <div class="bfx-prof-top">'
                            + '    <div class="bfx-avatar" style="background:' + safeHexColor(p.avatarColorHex) + ';">' + profileAvatarHtml(p) + '</div>'
                            + '    <div class="bfx-prof-main">'
                            + '      <div class="bfx-prof-name">' + esc(p.name || 'Profile') + '</div>'
                            + '      <div class="bfx-prof-meta">Jellyfin user: ' + esc(p.jellyfinUsername || '—') + '</div>'
                            + (badges ? '<div class="bfx-badges">' + badges + '</div>' : '')
                            + '    </div>'
                            + '  </div>'
                            + '  <div class="bfx-prof-foot">'
                            + '    <div class="bfx-prof-foot-left">'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="edit" title="Configure profile settings, avatar, parental limits &amp; PIN">✎ Edit</button>'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red" data-act="switch" title="Switch to this profile">Open</button>'
                            + (!p.isOwner
                                ? ('      <button type="button" class="bfx-btn bfx-btn-sm" data-act="toggle-household" data-show-household="' + (isExt ? '1' : '0') + '" title="' + (isExt ? 'Add to Household Who\'s watching? picker' : 'Mark as External User (hide from Household Who\'s watching? picker)') + '">' + (isExt ? '+ Household' : 'External') + '</button>')
                                : '')
                            + (p.passkeyCount > 0
                                ? '      <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-act="revoke-passkeys" title="Revoke all registered passkeys for this profile">Revoke Passkeys</button>'
                                : '')
                            + '    </div>'
                            + '    <div class="bfx-prof-foot-right">'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="up" title="Move earlier"' + (idx === 0 ? ' disabled' : '') + '>◀</button>'
                            + '      <button type="button" class="bfx-btn bfx-btn-sm" data-act="down" title="Move later"' + (idx === profiles.length - 1 ? ' disabled' : '') + '>▶</button>'
                            + (canDelete ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-act="delete" title="Delete profile">🗑</button>' : '')
                            + '    </div>'
                            + '  </div>'
                            + '</div>';
                    }).join('');
                    bindAvatarImgFallback(grid);
                    renderGuestPassManagers();
                    renderStatus();
                }

                function renderGuestPasses() {
                    var sel = $('#GuestPassProfileId');
                    var createBtn = $('#StreamFlixCreateGuestPassBtn');
                    var prevVal = sel.value;
                    if (!eligibleGuestProfiles.length) {
                        sel.innerHTML = '<option value="">No non-admin profiles yet</option>';
                        sel.disabled = true;
                        createBtn.disabled = true;
                        $('#StreamFlixNoGuestProfilesHint').classList.remove('hide');
                    } else {
                        sel.disabled = false;
                        createBtn.disabled = false;
                        $('#StreamFlixNoGuestProfilesHint').classList.add('hide');
                        sel.innerHTML = eligibleGuestProfiles.map(function (p) {
                            return '<option value="' + esc(p.id) + '">' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + p.name + (p.isKids ? ' (Kids)' : '')) + '</option>';
                        }).join('');
                        if (prevVal && eligibleGuestProfiles.some(function (p) { return p.id === prevVal; })) {
                            sel.value = prevVal;
                        }
                    }

                    var host = $('#StreamFlixGuestPassesList');
                    if (!guestPasses.length) {
                        host.innerHTML = '<div class="bfx-empty">No Guest Passes created yet.</div>';
                        renderStatus();
                        return;
                    }

                    var phoneShareReady = canUsePhoneShare();
                    host.innerHTML = guestPasses.map(function (gp) {
                        var st = gp.status || 'active';
                        var canRevoke = st === 'active' || st === 'exhausted';
                        var badgeHtml = st === 'active'
                            ? '<span class="bfx-badge green">ACTIVE</span>'
                            : (st === 'revoked'
                                ? '<span class="bfx-badge red">REVOKED</span>'
                                : (st === 'exhausted'
                                    ? '<span class="bfx-badge amber">MAXED OUT</span>'
                                    : '<span class="bfx-badge muted">EXPIRED</span>'));
                        var redemptionsText = gp.maxRedemptions > 0
                            ? (gp.redemptionCount + ' / ' + gp.maxRedemptions + ' devices used')
                            : (gp.redemptionCount + ' redeemed (unlimited cap)');
                        var expDate = gp.expiresAtUtc ? new Date(gp.expiresAtUtc).toLocaleString() : '—';
                        var hasSyncShare = st === 'active' && phoneShareReady && Boolean(gp.code || gp.shareUrl);
                        return ''
                            + '<div class="bfx-pass-row' + (st !== 'active' ? ' inactive' : '') + '" data-pass-id="' + esc(gp.id) + '">'
                            + '  <div class="bfx-avatar" style="width:36px;height:36px;font-size:18px;background:' + safeHexColor(gp.profileColorHex) + ';">' + esc(gp.profileEmoji || '🎬') + '</div>'
                            + '  <div class="bfx-pass-main">'
                            + '    <div class="bfx-pass-title"><span>' + esc(gp.label || 'Guest Pass') + '</span>' + badgeHtml + '</div>'
                            + '    <div class="bfx-pass-sub">Profile: <strong>' + esc(gp.profileName || 'Guest') + '</strong> · ' + esc(redemptionsText) + ' · Expires: ' + esc(expDate) + '</div>'
                            + '  </div>'
                            + '  <div class="bfx-prof-actions">'
                            + (hasSyncShare
                                ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red bfx-gp-phone-share-inline" data-pass-act="share">📤 Share</button>'
                                : '')
                            + (st === 'active'
                                ? '<button type="button" class="bfx-btn bfx-btn-sm" data-pass-act="qr">QR &amp; Link</button>'
                                : '')
                            + (canRevoke
                                ? '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-pass-act="revoke">Revoke</button>'
                                : '')
                            + '  </div>'
                            + '</div>';
                    }).join('');
                    renderGuestPassManagers();
                    renderStatus();
                }

                function loadGuestPasses() {
                    return streamflixApi('GET', 'GuestPasses').then(function (res) {
                        guestPasses = (res && Array.isArray(res.passes)) ? res.passes : [];
                        eligibleGuestProfiles = (res && Array.isArray(res.eligibleProfiles)) ? res.eligibleProfiles : [];
                        renderGuestPasses();
                    }).catch(function () {
                        renderGuestPasses();
                    });
                }

                function renderAdminPasskeys() {
                    var host = $('#StreamFlixAdminPasskeysList');
                    if (!host) {
                        return;
                    }
                    if (!adminPasskeys.length) {
                        host.innerHTML = '<div class="bfx-empty">No passkeys registered yet. Household members can add passkeys in Settings -&gt; Passkeys.</div>';
                        renderStatus();
                        return;
                    }
                    host.innerHTML = adminPasskeys.map(function (pk) {
                        var created = pk.createdAtUtc ? new Date(pk.createdAtUtc).toLocaleDateString() : '—';
                        var lastUsed = pk.lastUsedAtUtc ? new Date(pk.lastUsedAtUtc).toLocaleString() : 'Never used';
                        var algLabel = pk.algorithm === -257 ? 'RS256' : 'ES256';
                        return ''
                            + '<div class="bfx-pass-row" data-admin-pk-id="' + esc(pk.id) + '" data-admin-pk-profile="' + esc(pk.profileId) + '">'
                            + '  <div class="bfx-pass-main">'
                            + '    <div class="bfx-pass-title">'
                            + '      <span>' + esc(pk.label || 'Passkey') + '</span>'
                            + '      <span class="bfx-badge cyan">' + esc(pk.profileName || 'Profile') + '</span>'
                            + '      <span class="bfx-badge muted">' + esc(algLabel) + '</span>'
                            + '    </div>'
                            + '    <div class="bfx-pass-sub">Domain: <code>' + esc(pk.rpId || '—') + '</code> · Added: ' + esc(created) + ' · Last used: ' + esc(lastUsed) + '</div>'
                            + '  </div>'
                            + '  <div class="bfx-prof-actions">'
                            + '    <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-admin-pk-revoke="1">Revoke</button>'
                            + '  </div>'
                            + '</div>';
                    }).join('');
                    renderStatus();
                }

                function loadAdminPasskeys() {
                    return streamflixApi('GET', 'Admin/Passkeys').then(function (res) {
                        adminPasskeys = (res && Array.isArray(res.passkeys)) ? res.passkeys : [];
                        adminPasskeysOriginSupported = Boolean(res && res.originSupported);
                        adminPasskeysRpId = (res && res.rpId) ? String(res.rpId) : '';
                        renderAdminPasskeys();
                    }).catch(function () {
                        renderAdminPasskeys();
                    });
                }

                if ($('#StreamFlixRefreshPasskeysBtn')) {
                    $('#StreamFlixRefreshPasskeysBtn').addEventListener('click', function () {
                        loadAdminPasskeys();
                    });
                }
                if ($('#StreamFlixAdminPasskeysList')) {
                    $('#StreamFlixAdminPasskeysList').addEventListener('click', function (e) {
                        var btn = e.target && e.target.closest ? e.target.closest('button[data-admin-pk-revoke]') : null;
                        var row = btn && btn.closest('.bfx-pass-row');
                        if (!btn || !row) {
                            return;
                        }
                        var pkId = row.getAttribute('data-admin-pk-id') || '';
                        var pkProfId = row.getAttribute('data-admin-pk-profile') || '';
                        if (!pkId) {
                            return;
                        }
                        confirmAction(
                            'Revoke this passkey immediately? Any session using this passkey will need to sign in again.',
                            'Revoke Passkey?',
                            'Revoke now'
                        ).then(function (ok) {
                            if (!ok) {
                                return;
                            }
                            btn.disabled = true;
                            streamflixApi('POST', 'Passkeys/Revoke', { credentialId: pkId, profileId: pkProfId })
                                .then(function () {
                                    toast('Passkey revoked.');
                                    loadAdminPasskeys();
                                    loadProfiles();
                                })
                                .catch(function (err) {
                                    btn.disabled = false;
                                    toast((err && err.message) || 'Could not revoke passkey.');
                                });
                        });
                    });
                }

                $('#StreamFlixCreateGuestPassBtn').addEventListener('click', function () {
                    if (!$('#EnableGuestPasses').checked) {
                        toast('Save settings with Temporary Guest Passes enabled first.');
                        return;
                    }
                    var profileId = $('#GuestPassProfileId').value;
                    if (!profileId) {
                        toast('Choose a non-administrator profile first.');
                        return;
                    }
                    var btn = $('#StreamFlixCreateGuestPassBtn');
                    var rawMax = parseInt($('#GuestPassMaxRedemptions').value, 10);
                    btn.disabled = true;
                    streamflixApi('POST', 'GuestPasses/Create', {
                        label: $('#GuestPassLabel').value.trim(),
                        profileId: profileId,
                        durationHours: parseInt($('#GuestPassDurationHours').value, 10) || 24,
                        maxRedemptions: isNaN(rawMax) ? 2 : rawMax
                    }).then(function (res) {
                        btn.disabled = false;
                        $('#GuestPassLabel').value = '';
                        loadGuestPasses();
                        openQrModal(res);
                    }).catch(function (err) {
                        btn.disabled = false;
                        toast(err.message || 'Could not create Guest Pass.');
                    });
                });

                $('#StreamFlixGuestPassesList').addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-pass-act]');
                    var row = btn && btn.closest('.bfx-pass-row');
                    if (!btn || !row) {
                        return;
                    }
                    var passId = row.getAttribute('data-pass-id');
                    var act = btn.getAttribute('data-pass-act');
                    if (act === 'share') {
                        var gpItem = guestPasses.find(function (x) { return x.id === passId; });
                        if (gpItem) {
                            triggerNativePhoneShare({
                                label: gpItem.label,
                                profileName: gpItem.profileName,
                                code: gpItem.code,
                                shareUrl: gpItem.shareUrl
                            });
                        }
                    } else if (act === 'qr') {
                        btn.disabled = true;
                        streamflixApi('GET', 'GuestPasses/' + encodeURIComponent(passId) + '/ShareInfo')
                            .then(function (res) {
                                btn.disabled = false;
                                openQrModal(res);
                            })
                            .catch(function (err) {
                                btn.disabled = false;
                                toast(err.message);
                            });
                    } else if (act === 'revoke') {
                        confirmAction(
                            'Revoke and delete this Guest Pass immediately? Any guest currently watching on this pass will be disconnected.',
                            'Revoke Guest Pass?',
                            'Revoke now'
                        ).then(function (ok) {
                            if (!ok) {
                                return;
                            }
                            btn.disabled = true;
                            streamflixApi('POST', 'GuestPasses/Revoke', { id: passId })
                                .then(function (res) {
                                    guestPasses = (res && Array.isArray(res.passes)) ? res.passes : [];
                                    renderGuestPasses();
                                    loadActiveDevices();
                                    toast('Guest Pass revoked and removed');
                                })
                                .catch(function (err) {
                                    btn.disabled = false;
                                    toast(err.message);
                                });
                        });
                    }
                });

                function applyPublic(pub) {
                    lastPublic = pub || null;
                    if (pub && Array.isArray(pub.profiles)) {
                        profiles = pub.profiles;
                    }
                    if (!guestPassManagersLoaded && pub && Array.isArray(pub.guestPassManagerProfileIds)) {
                        selectedGuestPassManagerIds = pub.guestPassManagerProfileIds.slice();
                    }
                    if (pub && pub.version) {
                        $('#StreamFlixVersionLabel').textContent = '· v' + String(pub.version).replace(/\.0$/, '');
                    }
                    renderProfiles();
                    loadGuestPasses();
                }

                function reorder(profileId, delta) {
                    if (reorderBusy) {
                        return;
                    }
                    var list = profiles.slice();
                    var idx = list.findIndex(function (p) { return p.id === profileId; });
                    var target = idx + delta;
                    if (idx < 0 || target < 0 || target >= list.length) {
                        return;
                    }
                    reorderBusy = true;
                    var tmp = list[idx];
                    list[idx] = list[target];
                    list[target] = tmp;
                    profiles = list;
                    renderProfiles();
                    streamflixApi('POST', 'Profiles/Reorder', { profileIds: list.map(function (p) { return p.id; }) })
                        .then(function (pub) {
                            reorderBusy = false;
                            applyPublic(pub);
                        })
                        .catch(function (err) {
                            reorderBusy = false;
                            toast(err.message);
                            loadProfiles();
                        });
                }

                function removeProfile(profileId) {
                    var p = profiles.find(function (x) { return x.id === profileId; });
                    if (!p) {
                        return;
                    }
                    confirmAction(
                        'Delete the profile "' + p.name + '"? Its linked Jellyfin user and watch history are preserved.',
                        'Delete profile?',
                        'Delete profile'
                    ).then(function (ok) {
                        if (!ok) {
                            return;
                        }
                        var card = grid.querySelector('.bfx-prof[data-id="' + cssAttrEscape(profileId) + '"]');
                        if (card) {
                            card.classList.add('busy');
                        }
                        streamflixApi('POST', 'Profiles/Delete', { profileId: profileId, currentPin: '' })
                            .then(function (pub) {
                                applyPublic(pub);
                                refreshEmptyPasswordStatus();
                                toast('Profile deleted');
                            })
                            .catch(function (err) {
                                if (card) {
                                    card.classList.remove('busy');
                                }
                                toast(err.message);
                            });
                    });
                }

                function openAdminProfileEditor(profileId) {
                    ensureClientBundle().then(function () {
                        if (typeof window.__STREAMFLIX_OPEN_PROFILE_EDITOR__ === 'function') {
                            window.__STREAMFLIX_OPEN_PROFILE_EDITOR__(profileId || null, function () {
                                loadProfiles();
                                refreshEmptyPasswordStatus();
                            });
                            return;
                        }
                        openPicker(true);
                    });
                }

                grid.addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-act]');
                    var card = btn && btn.closest('.bfx-prof');
                    if (!btn || !card) {
                        return;
                    }
                    var id = card.getAttribute('data-id');
                    var act = btn.getAttribute('data-act');
                    if (act === 'edit') {
                        openAdminProfileEditor(id);
                    } else if (act === 'up') {
                        reorder(id, -1);
                    } else if (act === 'down') {
                        reorder(id, 1);
                    } else if (act === 'switch') {
                        switchTo(id);
                    } else if (act === 'delete') {
                        removeProfile(id);
                    } else if (act === 'revoke-passkeys') {
                        var pkProf = profiles.find(function (x) { return x.id === id; });
                        confirmAction(
                            'Revoke all passkeys for "' + ((pkProf && pkProf.name) || 'this profile') + '"? Active passkey sessions for this profile will be signed out immediately.',
                            'Revoke Profile Passkeys?',
                            'Revoke all passkeys'
                        ).then(function (ok) {
                            if (!ok) {
                                return;
                            }
                            card.classList.add('busy');
                            streamflixApi('POST', 'Passkeys/Revoke', { profileId: id, revokeAllForProfile: true })
                                .then(function () {
                                    toast('Passkeys revoked for ' + ((pkProf && pkProf.name) || 'profile') + '.');
                                    loadProfiles();
                                    loadAdminPasskeys();
                                })
                                .catch(function (err) {
                                    card.classList.remove('busy');
                                    toast((err && err.message) || 'Could not revoke passkeys.');
                                });
                        });
                    } else if (act === 'toggle-household') {
                        var wantHousehold = btn.getAttribute('data-show-household') === '1';
                        card.classList.add('busy');
                        streamflixApi('POST', 'Profiles/Visibility', { profileId: id, showInHouseholdPicker: wantHousehold })
                            .then(function (pub) {
                                applyPublic(pub);
                                toast(wantHousehold ? 'Added to Household picker' : 'Marked as External User (hidden from Household picker)');
                            })
                            .catch(function (err) {
                                card.classList.remove('busy');
                                toast(err.message);
                            });
                    }
                });

                $('#StreamFlixOpenPickerBtn').addEventListener('click', function () { openPicker(false); });
                $('#StreamFlixManageProfilesBtn').addEventListener('click', function () { openPicker(true); });
                $('#StreamFlixAddProfileAdminBtn').addEventListener('click', function () { openAdminProfileEditor(null); });

                function clearCurrentBrowserAuth() {
                    try {
                        if (typeof window.__STREAMFLIX_SIGN_OUT_LOCAL__ === 'function') {
                            window.__STREAMFLIX_SIGN_OUT_LOCAL__(true);
                        }
                    } catch (eHook) {}
                    try {
                        localStorage.removeItem('streamflix_session_v7');
                        localStorage.removeItem('streamflix_active_profile_v64');
                        localStorage.removeItem('streamflix_active_profile_v63');
                        localStorage.removeItem('streamflix_cached_config_v7');
                        var rawCreds = localStorage.getItem('jellyfin_credentials');
                        if (rawCreds) {
                            var creds = JSON.parse(rawCreds);
                            if (creds && Array.isArray(creds.Servers)) {
                                for (var i = 0; i < creds.Servers.length; i++) {
                                    delete creds.Servers[i].AccessToken;
                                    delete creds.Servers[i].UserId;
                                }
                                localStorage.setItem('jellyfin_credentials', JSON.stringify(creds));
                            }
                        }
                        if (window.ApiClient) {
                            if (typeof window.ApiClient.clearAuthenticationInfo === 'function') {
                                window.ApiClient.clearAuthenticationInfo();
                            } else if (typeof window.ApiClient.setAuthenticationInfo === 'function') {
                                window.ApiClient.setAuthenticationInfo(null, null);
                            }
                            if (window.ApiClient._sdk && typeof window.ApiClient._sdk.update === 'function') {
                                window.ApiClient._sdk.update({ accessToken: '' });
                            }
                        }
                    } catch (eClear) {}
                }

                function promptRevokeAllDevices(triggerBtn) {
                    confirmAction(
                        'Are you sure you want to sign every device out of StreamFlix? Active TVs, phones, browsers, Guest Passes, and this browser will immediately need to sign in again.',
                        'Are you sure? Sign out all devices',
                        'Yes, sign out all devices'
                    ).then(function (ok) {
                        if (!ok) {
                            return;
                        }
                        if (triggerBtn) {
                            triggerBtn.disabled = true;
                        }
                        streamflixApi('POST', 'Sessions/RevokeAll', {})
                            .then(function () {
                                if (triggerBtn) {
                                    triggerBtn.disabled = false;
                                }
                                toast('All devices have been signed out. Returning to Sign In…');
                                clearCurrentBrowserAuth();
                                setTimeout(function () {
                                    window.location.replace(window.location.pathname + '#/home');
                                }, 320);
                            })
                            .catch(function (err) {
                                if (triggerBtn) {
                                    triggerBtn.disabled = false;
                                }
                                toast((err && err.message) || 'Could not sign out all devices.');
                            });
                    });
                }

                $('#StreamFlixRevokeAllBtn').addEventListener('click', function () {
                    promptRevokeAllDevices($('#StreamFlixRevokeAllBtn'));
                });
                $('#StreamFlixDevicesRevokeAllBtn').addEventListener('click', function () {
                    promptRevokeAllDevices($('#StreamFlixDevicesRevokeAllBtn'));
                });

                $('#StreamFlixQrPhoneShareBtn').addEventListener('click', function () {
                    if (!lastQrSharePayload) {
                        return;
                    }
                    var pass = lastQrSharePayload.pass || {};
                    triggerNativePhoneShare({
                        label: pass.label,
                        profileName: pass.profileName,
                        code: lastQrSharePayload.code,
                        shareUrl: lastQrSharePayload.shareUrl
                    });
                });

                function getLocalConfigDeviceId() {
                    try {
                        if (window.ApiClient) {
                            if (typeof window.ApiClient.deviceId === 'function' && window.ApiClient.deviceId()) {
                                return window.ApiClient.deviceId();
                            }
                            if (window.ApiClient._deviceId) {
                                return window.ApiClient._deviceId;
                            }
                        }
                        return localStorage.getItem('_deviceId2') || '';
                    } catch (e) {
                        return '';
                    }
                }

                function deviceSvgForApp(deviceName, appName) {
                    var s = ((deviceName || '') + ' ' + (appName || '')).toLowerCase();
                    if (/tv|roku|fire|shield|bravia|webos|tizen|chromecast|appletv|kodi|infuse|vidaa/.test(s)) {
                        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="4.5" width="18.4" height="12.5" rx="2.2"/><path d="M8.5 20.5h7M12 17v3.5"/></svg>';
                    }
                    if (/iphone|ipad|android|mobile|ios|swiftfin|findroid|streamyfin|phone/.test(s)) {
                        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.4"/><path d="M11 18.2h2"/></svg>';
                    }
                    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M2 19h20"/></svg>';
                }

                function formatTicksClock(ticks) {
                    var secs = Math.floor((Number(ticks) || 0) / 10000000);
                    if (!(secs > 0)) {
                        return '0:00';
                    }
                    var h = Math.floor(secs / 3600);
                    var m = Math.floor((secs % 3600) / 60);
                    var s = secs % 60;
                    var ss = (s < 10 ? '0' : '') + s;
                    return h > 0 ? (h + ':' + (m < 10 ? '0' : '') + m + ':' + ss) : (m + ':' + ss);
                }

                function jellyfinAdminAjax(method, relPath, bodyObj) {
                    if (window.ApiClient && typeof window.ApiClient.ajax === 'function') {
                        var opts = {
                            type: method,
                            url: ApiClient.getUrl(relPath)
                        };
                        if (bodyObj !== undefined) {
                            opts.data = JSON.stringify(bodyObj);
                            opts.contentType = 'application/json';
                        }
                        if (method === 'GET') {
                            opts.dataType = 'json';
                        }
                        return ApiClient.ajax(opts);
                    }
                    return Promise.reject(new Error('Jellyfin ApiClient is unavailable.'));
                }

                function renderNowPlayingPanel() {
                    var box = $('#StreamFlixNowPlayingBox');
                    var host = $('#StreamFlixNowPlayingList');
                    var pill = $('#StreamFlixStreamsCountPill');
                    if (!box || !host) {
                        return;
                    }
                    var streams = activeDevices.filter(function (d) { return Boolean(d && d.nowPlaying); });
                    if (pill) {
                        pill.classList.toggle('hide', streams.length === 0);
                        pill.textContent = streams.length + ' watching';
                    }
                    if (!streams.length) {
                        box.classList.add('hide');
                        host.innerHTML = '';
                        return;
                    }
                    box.classList.remove('hide');
                    setPill('StreamFlixNowPlayingLivePill', 'ok', streams.length + (streams.length === 1 ? ' Active Stream' : ' Active Streams'));
                    host.innerHTML = streams.map(function (d) {
                        var pos = Number(d.positionTicks) || 0;
                        var dur = Number(d.runTimeTicks) || 0;
                        var pct = dur > 0 ? Math.max(0, Math.min(100, Math.round((pos / dur) * 100))) : 0;
                        var pm = String(d.playMethod || '').trim();
                        var pmClass = pm.toLowerCase() === 'transcode' ? 'amber' : 'green';
                        var pmLabel = pm === 'DirectPlay' ? 'Direct Play' : (pm === 'DirectStream' ? 'Direct Stream' : (pm || 'Playing'));
                        var codecPart = (d.transcodeVideoCodec || d.transcodeAudioCodec)
                            ? (' · ' + [d.transcodeVideoCodec, d.transcodeAudioCodec].filter(Boolean).join('/').toUpperCase())
                            : '';
                        var who = d.profileName
                            ? ((d.profileEmoji ? d.profileEmoji + ' ' : '') + d.profileName)
                            : (d.jellyfinUsername || 'User');
                        var sidAttr = d.sessionId ? esc(d.sessionId) : '';
                        var controlsHtml = sidAttr
                            ? ('<div class="bfx-row" style="gap:5px;">'
                                + '<button type="button" class="bfx-btn bfx-btn-sm" data-np-cmd="PlayPause" data-np-sid="' + sidAttr + '">' + (d.isPaused ? 'Resume' : 'Pause') + '</button>'
                                + '<button type="button" class="bfx-btn bfx-btn-sm" data-np-cmd="Message" data-np-sid="' + sidAttr + '">Message</button>'
                                + '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-np-cmd="Stop" data-np-sid="' + sidAttr + '">Stop</button>'
                                + '</div>')
                            : '';
                        return ''
                            + '<div class="bfx-np-card">'
                            + '  <div class="bfx-np-title">' + esc(d.nowPlaying) + '</div>'
                            + '  <div class="bfx-np-meta">'
                            + '    <span><strong>' + esc(who) + '</strong></span>'
                            + '    <span>· ' + esc(d.deviceName || 'Device') + ' (' + esc(d.appName || 'Client') + ')</span>'
                            + '    <span class="bfx-badge ' + pmClass + '">' + esc(pmLabel + codecPart) + '</span>'
                            + (d.isPaused ? '<span class="bfx-badge muted">PAUSED</span>' : '')
                            + '  </div>'
                            + (dur > 0
                                ? ('<div class="bfx-np-bar-track"><div class="bfx-np-bar-fill" style="width:' + pct + '%;"></div></div>')
                                : '')
                            + '  <div class="bfx-np-foot">'
                            + '    <span class="bfx-np-time">' + (dur > 0 ? (esc(formatTicksClock(pos)) + ' / ' + esc(formatTicksClock(dur)) + ' (' + pct + '%)') : 'Live stream') + '</span>'
                            + controlsHtml
                            + '  </div>'
                            + '</div>';
                    }).join('');
                }

                function renderServerActivityList() {
                    var host = $('#StreamFlixActivityList');
                    if (!host) {
                        return;
                    }
                    if (!serverActivityEntries.length) {
                        host.innerHTML = '<div class="bfx-empty">No recent server activity entries reported.</div>';
                        return;
                    }
                    host.innerHTML = serverActivityEntries.slice(0, 20).map(function (entry) {
                        var sev = String(entry.Severity || entry.severity || 'Information').toLowerCase();
                        var badgeCls = sev.indexOf('err') !== -1 || sev.indexOf('crit') !== -1 ? 'red'
                            : (sev.indexOf('warn') !== -1 ? 'amber' : 'muted');
                        var badgeTxt = badgeCls === 'red' ? 'ERROR' : (badgeCls === 'amber' ? 'WARN' : 'INFO');
                        var title = String(entry.Name || entry.name || entry.Type || entry.type || 'Server event');
                        var detail = String(entry.ShortOverview || entry.Overview || entry.shortOverview || entry.overview || '');
                        var rawDate = entry.Date || entry.date || '';
                        var when = rawDate ? new Date(rawDate).toLocaleString() : '';
                        return ''
                            + '<div class="bfx-activity-row">'
                            + '  <span class="bfx-badge ' + badgeCls + '">' + badgeTxt + '</span>'
                            + '  <div class="bfx-activity-main">'
                            + '    <div><strong>' + esc(title) + '</strong></div>'
                            + (detail ? ('<div class="bfx-activity-sub">' + esc(detail) + '</div>') : '')
                            + '  </div>'
                            + (when ? ('<div class="bfx-activity-time">' + esc(when) + '</div>') : '')
                            + '</div>';
                    }).join('');
                }

                function loadServerActivity() {
                    var host = $('#StreamFlixActivityList');
                    if (host && !serverActivityEntries.length) {
                        host.innerHTML = '<div class="bfx-empty">Loading recent server activity…</div>';
                    }
                    return jellyfinAdminAjax('GET', 'System/ActivityLog/Entries?startIndex=0&limit=20')
                        .then(function (res) {
                            serverActivityEntries = (res && Array.isArray(res.Items)) ? res.Items : [];
                            renderServerActivityList();
                        })
                        .catch(function () {
                            if (host) {
                                host.innerHTML = '<div class="bfx-empty">Server activity log unavailable right now. Use Full Activity Log above to view it in Jellyfin Dashboard.</div>';
                            }
                        });
                }

                function stopDevicesAutoRefresh() {
                    devicesAutoRefreshOn = false;
                    if (devicesAutoRefreshTimer) {
                        clearInterval(devicesAutoRefreshTimer);
                        devicesAutoRefreshTimer = null;
                    }
                    var btn = $('#StreamFlixAutoRefreshDevicesBtn');
                    if (btn) {
                        btn.textContent = 'Auto-Refresh: Off';
                        btn.setAttribute('aria-pressed', 'false');
                        btn.classList.remove('bfx-btn-red');
                    }
                }

                function toggleDevicesAutoRefresh() {
                    if (devicesAutoRefreshOn) {
                        stopDevicesAutoRefresh();
                        return;
                    }
                    devicesAutoRefreshOn = true;
                    var btn = $('#StreamFlixAutoRefreshDevicesBtn');
                    if (btn) {
                        btn.textContent = 'Auto-Refresh: 10s';
                        btn.setAttribute('aria-pressed', 'true');
                        btn.classList.add('bfx-btn-red');
                    }
                    loadActiveDevices();
                    loadServerActivity();
                    devicesAutoRefreshTimer = setInterval(function () {
                        if (!page.isConnected || (activeConfigTab !== 'devices' && activeConfigTab !== 'all')) {
                            stopDevicesAutoRefresh();
                            return;
                        }
                        if (document.hidden) {
                            return;
                        }
                        loadActiveDevices();
                        loadServerActivity();
                    }, 10000);
                }

                function renderActiveDevicesList() {
                    var host = $('#StreamFlixActiveDevicesList');
                    if (!host) {
                        return;
                    }
                    setPill('StreamFlixDevicesCountPill', activeDevices.length > 0 ? 'ok' : '', activeDevices.length + ' signed in');
                    renderNowPlayingPanel();
                    renderStatus();

                    Array.prototype.forEach.call(page.querySelectorAll('[data-dev-filter]'), function (fBtn) {
                        fBtn.classList.toggle('is-active', fBtn.getAttribute('data-dev-filter') === activeDeviceFilter);
                    });

                    var indexed = activeDevices.map(function (d, idx) { return { item: d, idx: idx }; }).filter(function (entry) {
                        var d = entry.item;
                        if (activeDeviceFilter === 'live') {
                            return Boolean(d.isLive || d.nowPlaying);
                        }
                        if (activeDeviceFilter === 'guest') {
                            return Boolean(d.isGuestPass);
                        }
                        return true;
                    });

                    if (!indexed.length) {
                        host.innerHTML = '<div class="bfx-empty">' + (activeDevices.length ? 'No devices match this filter.' : 'No signed-in devices reported right now.') + '</div>';
                        return;
                    }

                    host.innerHTML = indexed.map(function (entry) {
                        var d = entry.item;
                        var idx = entry.idx;
                        var isOnline = Boolean(d.isLive || d.nowPlaying);
                        var badges = ''
                            + (d.isCurrentDevice ? '<span class="bfx-badge red">THIS DEVICE</span>' : '')
                            + (d.nowPlaying
                                ? '<span class="bfx-badge green">▶ ' + esc(d.nowPlaying) + '</span>'
                                : (d.isLive ? '<span class="bfx-badge green">ONLINE</span>' : ''))
                            + (d.isGuestPass ? '<span class="bfx-badge amber">' + esc(d.guestPassLabel ? ('GUEST · ' + d.guestPassLabel) : 'GUEST PASS') + '</span>' : '')
                            + (d.isAdminUser ? '<span class="bfx-badge indigo">ADMIN</span>' : '');
                        var who = d.profileName
                            ? ('Profile: <strong>' + esc((d.profileEmoji ? d.profileEmoji + ' ' : '') + d.profileName) + '</strong>')
                            : (d.jellyfinUsername ? ('User: <strong>' + esc(d.jellyfinUsername) + '</strong>') : 'Session');
                        var lastSeen = d.lastActivityUtc ? new Date(d.lastActivityUtc).toLocaleString() : '';
                        return ''
                            + '<div class="bfx-device-row' + (d.isCurrentDevice ? ' is-self' : '') + '" data-dev-idx="' + idx + '">'
                            + '  <div class="bfx-device-ico' + (isOnline ? ' is-live' : '') + '">' + deviceSvgForApp(d.deviceName, d.appName) + '</div>'
                            + '  <div class="bfx-device-main">'
                            + '    <div class="bfx-device-title"><span>' + esc(d.deviceName || 'Unknown Device') + '</span>' + badges + '</div>'
                            + '    <div class="bfx-device-sub">' + who + ' · ' + esc(d.appName || 'Jellyfin Client') + (lastSeen ? ' · Last active: ' + esc(lastSeen) : '') + '</div>'
                            + '  </div>'
                            + '  <button type="button" class="bfx-btn bfx-btn-sm bfx-btn-danger" data-dev-revoke="' + idx + '">' + (d.isCurrentDevice ? 'Sign out here' : 'Sign out') + '</button>'
                            + '</div>';
                    }).join('');
                }

                function loadActiveDevices() {
                    var host = $('#StreamFlixActiveDevicesList');
                    if (host && !activeDevices.length) {
                        host.innerHTML = '<div class="bfx-empty">Loading signed-in devices…</div>';
                    }
                    var devId = getLocalConfigDeviceId();
                    return streamflixApi('GET', 'Devices?currentDeviceId=' + encodeURIComponent(devId))
                        .then(function (res) {
                            activeDevices = (res && Array.isArray(res.devices)) ? res.devices : [];
                            renderActiveDevicesList();
                        })
                        .catch(function (err) {
                            if (host) {
                                host.innerHTML = '<div class="bfx-empty">' + esc((err && err.message) || 'Could not load active devices.') + '</div>';
                            }
                        });
                }

                $('#StreamFlixDeviceFilters').addEventListener('click', function (e) {
                    var fBtn = e.target.closest('button[data-dev-filter]');
                    if (fBtn) {
                        activeDeviceFilter = fBtn.getAttribute('data-dev-filter') || 'all';
                        renderActiveDevicesList();
                    }
                });
                $('#StreamFlixRefreshDevicesBtn').addEventListener('click', function () {
                    loadActiveDevices();
                    loadServerActivity();
                });
                if ($('#StreamFlixRefreshActivityBtn')) {
                    $('#StreamFlixRefreshActivityBtn').addEventListener('click', function () {
                        loadServerActivity();
                    });
                }
                if ($('#StreamFlixAutoRefreshDevicesBtn')) {
                    $('#StreamFlixAutoRefreshDevicesBtn').addEventListener('click', toggleDevicesAutoRefresh);
                }
                if ($('#StreamFlixScanAllLibrariesBtn')) {
                    $('#StreamFlixScanAllLibrariesBtn').addEventListener('click', function () {
                        var btn = $('#StreamFlixScanAllLibrariesBtn');
                        btn.disabled = true;
                        jellyfinAdminAjax('POST', 'Library/Refresh')
                            .then(function () {
                                btn.disabled = false;
                                toast('Library scan queued on Jellyfin server.');
                                setTimeout(loadServerActivity, 1200);
                            })
                            .catch(function (err) {
                                btn.disabled = false;
                                toast((err && err.message) || 'Could not queue library scan.');
                            });
                    });
                }
                if ($('#StreamFlixNowPlayingList')) {
                    $('#StreamFlixNowPlayingList').addEventListener('click', function (e) {
                        var cmdBtn = e.target.closest('button[data-np-cmd]');
                        if (!cmdBtn) {
                            return;
                        }
                        var cmd = cmdBtn.getAttribute('data-np-cmd');
                        var sid = cmdBtn.getAttribute('data-np-sid');
                        if (!cmd || !sid) {
                            return;
                        }
                        if (cmd === 'Message') {
                            promptText('Send an on-screen message to this active player.', 'Message Player', 'Send', 'Message text').then(function (text) {
                                if (!text) {
                                    return;
                                }
                                cmdBtn.disabled = true;
                                jellyfinAdminAjax('POST', 'Sessions/' + encodeURIComponent(sid) + '/Message', {
                                    Header: ($('#CustomBrandName').value || '').trim() || 'StreamFlix',
                                    Text: text.slice(0, 300),
                                    TimeoutMs: 8000
                                }).then(function () {
                                    cmdBtn.disabled = false;
                                    toast('Message sent to player.');
                                }).catch(function (err) {
                                    cmdBtn.disabled = false;
                                    toast((err && err.message) || 'Could not send message to player.');
                                });
                            });
                            return;
                        }
                        if (cmd !== 'PlayPause' && cmd !== 'Stop') {
                            return;
                        }
                        cmdBtn.disabled = true;
                        jellyfinAdminAjax('POST', 'Sessions/' + encodeURIComponent(sid) + '/Playing/' + encodeURIComponent(cmd))
                            .then(function () {
                                cmdBtn.disabled = false;
                                toast(cmd === 'Stop' ? 'Playback stopped on remote client.' : 'Toggled pause/resume on remote client.');
                                setTimeout(loadActiveDevices, 650);
                            })
                            .catch(function (err) {
                                cmdBtn.disabled = false;
                                toast((err && err.message) || 'Could not control remote session.');
                            });
                    });
                }
                $('#StreamFlixActiveDevicesList').addEventListener('click', function (e) {
                    var btn = e.target.closest('button[data-dev-revoke]');
                    if (!btn) {
                        return;
                    }
                    var idx = parseInt(btn.getAttribute('data-dev-revoke'), 10);
                    var target = activeDevices[idx];
                    if (!target || !target.deviceId) {
                        return;
                    }
                    var runRevoke = function () {
                        btn.disabled = true;
                        streamflixApi('POST', 'Devices/Revoke', {
                            deviceId: target.deviceId,
                            userId: target.userId || ''
                        }).then(function (res) {
                            if ((res && res.wasCurrentDevice) || target.isCurrentDevice) {
                                toast('Signed out this browser. Returning to Sign In…');
                                clearCurrentBrowserAuth();
                                setTimeout(function () {
                                    window.location.replace(window.location.pathname + '#/home');
                                }, 320);
                                return;
                            }
                            activeDevices = activeDevices.filter(function (x, i) { return i !== idx; });
                            renderActiveDevicesList();
                            toast('Signed out "' + (target.deviceName || 'device') + '".');
                        }).catch(function (err) {
                            btn.disabled = false;
                            toast((err && err.message) || 'Could not sign out device.');
                        });
                    };
                    if (target.isCurrentDevice) {
                        confirmAction(
                            'Sign out this browser session right now? You will need to sign in again.',
                            'Sign out this device?',
                            'Sign out'
                        ).then(function (ok) {
                            if (ok) {
                                runRevoke();
                            }
                        });
                    } else {
                        runRevoke();
                    }
                });
