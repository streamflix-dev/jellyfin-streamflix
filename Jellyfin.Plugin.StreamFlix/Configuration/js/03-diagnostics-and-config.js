                function renderDiagnosticOutput(outBox, res, fallbackSummary) {
                    var st = (res && res.status) || 'ok';
                    var dotClass = st === 'ok' ? 'ok' : (st === 'warn' ? 'warn' : 'bad');
                    var rows = ((res && res.checks) || []).map(function (c) {
                        var cst = c.status || 'ok';
                        var pillLabel = cst === 'ok' ? 'PASS' : (cst === 'warn' ? 'WARN' : 'ERROR');
                        var codeBadge = c.code ? '<span class="bfx-hc-code">' + esc(c.code) + '</span>' : '';
                        return ''
                            + '<div class="bfx-oauth-check">'
                            + '  <span class="bfx-oauth-pill ' + esc(cst) + '">' + pillLabel + '</span>'
                            + '  <div>' + codeBadge + '<strong>' + esc(c.label) + ':</strong> ' + esc(c.detail) + '</div>'
                            + '</div>';
                    }).join('');
                    outBox.innerHTML = ''
                        + '<div class="bfx-oauth-summary"><span class="bfx-dot ' + dotClass + '"></span><span>' + esc((res && res.summary) || fallbackSummary) + '</span></div>'
                        + rows;
                }

                $('#StreamFlixTestOAuthBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestOAuthBtn');
                    var outBox = $('#StreamFlixOAuthTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Checking Client ID, URIs &amp; Google reachability…</div>';

                    var rawEmails = String($('#ApprovedGoogleEmails').value || '')
                        .split(/[\r\n,;]+/)
                        .map(function (s) { return s.trim(); })
                        .filter(Boolean);

                    streamflixApi('POST', 'TestOAuthConfig', {
                        googleClientId: $('#GoogleClientId').value,
                        originUri: $('#StreamFlixOriginUri').textContent,
                        redirectUris: [
                            $('#StreamFlixRedirectUri1').textContent,
                            $('#StreamFlixRedirectUri2').textContent
                        ],
                        approvedEmails: rawEmails
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OAuth Config';
                        renderDiagnosticOutput(outBox, res, 'OAuth validation complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OAuth Config';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'Validation request failed.') + '</span></div>';
                    });
                });

                $('#StreamFlixTestOidcBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestOidcBtn');
                    var outBox = $('#StreamFlixOidcTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Fetching OIDC .well-known discovery &amp; JWKS signing keys…</div>';

                    streamflixApi('POST', 'TestOidcConfig', {
                        oidcIssuerUrl: $('#OidcIssuerUrl').value,
                        oidcClientId: $('#OidcClientId').value,
                        callbackUri: $('#StreamFlixOidcCallbackUri').textContent,
                        oidcRequireAllowlist: $('#OidcRequireAllowlist').checked,
                        approvedOidcUsers: parseOidcUsers($('#ApprovedOidcUsers').value)
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OIDC Discovery';
                        renderDiagnosticOutput(outBox, res, 'OIDC validation complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test OIDC Discovery';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'OIDC discovery check failed.') + '</span></div>';
                    });
                });

                $('#StreamFlixTestSeerrBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixTestSeerrBtn');
                    var outBox = $('#StreamFlixSeerrTestResult');
                    btn.disabled = true;
                    btn.textContent = 'Testing…';
                    outBox.classList.remove('hide');
                    outBox.innerHTML = '<div class="bfx-oauth-summary">Testing Seerr reachability &amp; API key…</div>';

                    var typedKey = $('#SeerrApiKey').value.trim();
                    var sendKey = typedKey ? typedKey : ((secretState.seerrSaved && !secretState.seerrClear) ? '__KEEP__' : '');

                    streamflixApi('POST', 'Seerr/Test', {
                        seerrUrl: $('#SeerrUrl').value.trim(),
                        seerrApiKey: sendKey
                    }).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test Seerr Connection';
                        renderDiagnosticOutput(outBox, res, 'Seerr check complete.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '✓ Test Seerr Connection';
                        outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc(err.message || 'Seerr connection check failed.') + '</span></div>';
                    });
                });

                if ($('#StreamFlixTestWebhookBtn')) {
                    $('#StreamFlixTestWebhookBtn').addEventListener('click', function () {
                        var btn = $('#StreamFlixTestWebhookBtn');
                        var outBox = $('#StreamFlixWebhookTestResult');
                        btn.disabled = true;
                        btn.textContent = 'Sending…';
                        outBox.classList.remove('hide');
                        outBox.innerHTML = '<div class="bfx-oauth-summary">Sending test notification…</div>';

                        var typedTok = $('#WebhookSecretToken') ? $('#WebhookSecretToken').value.trim() : '';
                        var sendTok = typedTok || (isWebhookSecretBound() ? '__KEEP__' : '');

                        streamflixApi('POST', 'Admin/Webhooks/Test', {
                            webhookProvider: currentWebhookProvider(),
                            webhookUrl: $('#WebhookUrl') ? $('#WebhookUrl').value.trim() : '',
                            webhookSecretToken: sendTok,
                            webhookSecondaryKey: $('#WebhookSecondaryKey') ? $('#WebhookSecondaryKey').value.trim() : '',
                            webhookAllowSelfSignedCerts: Boolean($('#WebhookAllowSelfSignedCerts') && $('#WebhookAllowSelfSignedCerts').checked)
                        }).then(function (res) {
                            btn.disabled = false;
                            btn.textContent = '✓ Send Test Notification';
                            renderDiagnosticOutput(outBox, res, 'Webhook test complete.');
                        }).catch(function (err) {
                            btn.disabled = false;
                            btn.textContent = '✓ Send Test Notification';
                            outBox.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc((err && err.message) || 'Webhook test failed.') + '</span></div>';
                        });
                    });
                }

                Array.prototype.forEach.call(page.querySelectorAll('[data-copy]'), function (btn) {
                    btn.addEventListener('click', function () {
                        var targetEl = $('#' + btn.getAttribute('data-copy'));
                        var text = targetEl ? targetEl.textContent : '';
                        var orig = btn.getAttribute('data-orig-label') || btn.textContent;
                        btn.setAttribute('data-orig-label', orig);
                        var done = function () {
                            if (btn._copyTimer) {
                                clearTimeout(btn._copyTimer);
                            }
                            btn.textContent = 'Copied';
                            btn._copyTimer = setTimeout(function () {
                                btn.textContent = orig;
                                btn._copyTimer = null;
                            }, 1400);
                        };
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(text).then(done, function () { toast(text); });
                        } else {
                            toast(text);
                        }
                    });
                });

                function onAuthOrStatusChange() {
                    if (profiles.length) {
                        renderProfiles();
                    } else {
                        renderStatus();
                    }
                }

                ['#GoogleClientId', '#ApprovedGoogleEmails', '#OidcProviderName', '#OidcIssuerUrl', '#OidcClientId', '#ApprovedOidcUsers', '#PasskeyPublicOrigin', '#SeerrUrl', '#SeerrApiKey', '#WebhookUrl', '#WebhookSecretToken', '#WebhookSecondaryKey'].forEach(function (sel) {
                    if ($(sel)) {
                        $(sel).addEventListener('input', onAuthOrStatusChange);
                    }
                });
                if ($('#EnableWebhookNotifications')) {
                    $('#EnableWebhookNotifications').addEventListener('change', onAuthOrStatusChange);
                }
                if ($('#WebhookProvider')) {
                    $('#WebhookProvider').addEventListener('change', onAuthOrStatusChange);
                }
                function syncAccentUi(hex) {
                    var clean = safeHexColor(hex);
                    var full = (clean.length === 4
                        ? ('#' + clean[1] + clean[1] + clean[2] + clean[2] + clean[3] + clean[3])
                        : clean).toLowerCase();
                    $('#CustomAccentColor').value = clean.toUpperCase();
                    $('#CustomAccentColorPicker').value = full;
                    // Live preview: scope the accent tokens (and a contrast-safe ink) to the Admin Console
                    var rgb = [1, 3, 5].map(function (i) { return parseInt(full.substr(i, 2), 16); });
                    var lum = rgb.reduce(function (sum, c, i) {
                        var s = c / 255;
                        return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
                    }, 0);
                    page.style.setProperty('--bfx-accent', full);
                    page.style.setProperty('--bfx-accent-rgb', rgb.join(', '));
                    page.style.setProperty('--bfx-accent-ink', lum > 0.45 ? '#0a0a0a' : '#ffffff');
                    page.classList.toggle('bfx-accent-light', lum > 0.45);
                    Array.prototype.forEach.call(page.querySelectorAll('[data-accent-preset]'), function (sw) {
                        sw.classList.toggle('is-selected', String(sw.getAttribute('data-accent-preset') || '').toLowerCase() === clean.toLowerCase());
                    });
                    if (typeof renderCardBadgePreview === 'function') {
                        renderCardBadgePreview();
                    }
                }

                $('#CustomAccentColorPicker').addEventListener('input', function () {
                    syncAccentUi($('#CustomAccentColorPicker').value);
                });
                $('#CustomAccentColor').addEventListener('change', function () {
                    syncAccentUi($('#CustomAccentColor').value);
                });
                $('#StreamFlixAccentPresets').addEventListener('click', function (e) {
                    var sw = e.target.closest('button[data-accent-preset]');
                    if (sw) {
                        syncAccentUi(sw.getAttribute('data-accent-preset'));
                    }
                });

                function syncEmptyPasswordRemediationUi(list) {
                    if (Array.isArray(list)) {
                        emptyPasswordProfiles = list.filter(function (x) { return x && (x.label || x.profileName || x.username); });
                    }
                    var count = emptyPasswordProfiles.length;
                    var warnBox = $('#StreamFlixEmptyPwdWarning');
                    var summaryEl = $('#StreamFlixEmptyPwdSummary');
                    var healthBtn = $('#StreamFlixRandomizeEmptyPwdHealthBtn');
                    if (warnBox) {
                        warnBox.classList.toggle('hide', count === 0);
                    }
                    if (healthBtn) {
                        healthBtn.classList.toggle('hide', count === 0);
                    }
                    if (summaryEl && count > 0) {
                        var labels = emptyPasswordProfiles.map(function (x) {
                            return x.label || x.profileName || x.username;
                        });
                        summaryEl.innerHTML = '<strong>' + count + ' linked non-admin Jellyfin user(s) have an empty password:</strong> '
                            + esc(labels.join(', '))
                            + '. Assign random 256-bit passwords to close native passwordless login without touching admin accounts or existing passwords.';
                    } else if (summaryEl) {
                        summaryEl.innerHTML = '';
                    }
                }

                function refreshEmptyPasswordStatus() {
                    streamflixApi('GET', 'AdminConfig').then(function (cfg) {
                        syncEmptyPasswordRemediationUi(cfg && cfg.emptyPasswordProfiles);
                    }).catch(function () {});
                }

                function setRandomizeEmptyPwdButtonsBusy(busy) {
                    var btns = [
                        $('#StreamFlixRandomizeEmptyPwdProfilesBtn'),
                        $('#StreamFlixRandomizeEmptyPwdHealthBtn'),
                        $('#StreamFlixRandomizeEmptyPwdInlineBtn')
                    ];
                    btns.forEach(function (b) {
                        if (!b) {
                            return;
                        }
                        b.disabled = Boolean(busy);
                        b.textContent = busy ? 'Randomizing…' : 'Randomize Empty Passwords';
                    });
                }

                function runRandomizeEmptyPasswords() {
                    if (randomizePasswordsBusy) {
                        return Promise.resolve(null);
                    }
                    randomizePasswordsBusy = true;
                    setRandomizeEmptyPwdButtonsBusy(true);
                    return streamflixApi('POST', 'Admin/RandomizeEmptyPasswords', {}).then(function (res) {
                        randomizePasswordsBusy = false;
                        setRandomizeEmptyPwdButtonsBusy(false);
                        toast((res && res.message) || 'Passwordless linked users updated.');
                        syncEmptyPasswordRemediationUi(res && res.emptyPasswordProfiles);
                        loadProfiles();
                        return runHealthCheckNow().then(function () { return res; });
                    }).catch(function (err) {
                        randomizePasswordsBusy = false;
                        setRandomizeEmptyPwdButtonsBusy(false);
                        toast((err && err.message) || 'Could not randomize empty passwords.');
                        return null;
                    });
                }

                function runHealthCheckNow() {
                    var btn = $('#StreamFlixHealthCheckBtn');
                    var panel = $('#StreamFlixHealthCheckPanel');
                    btn.disabled = true;
                    btn.textContent = 'Checking…';
                    panel.classList.remove('hide');
                    panel.innerHTML = '<div class="bfx-oauth-summary">Running 10-point StreamFlix 1.0 system &amp; proxy health check…</div>';
                    return streamflixApi('GET', 'Admin/HealthCheck').then(function (res) {
                        btn.disabled = false;
                        btn.textContent = 'Run Health Check';
                        renderDiagnosticOutput(panel, res, 'Health check complete.');
                        var emptyList = (res && Array.isArray(res.emptyPasswordProfiles)) ? res.emptyPasswordProfiles : [];
                        syncEmptyPasswordRemediationUi(emptyList);
                        if (emptyList.length > 0) {
                            var bar = document.createElement('div');
                            bar.className = 'bfx-hc-remediate-bar';
                            bar.innerHTML = '<span>Assign random 256-bit passwords to the ' + emptyList.length + ' passwordless linked non-admin user(s) above.</span>'
                                + '<button type="button" class="bfx-btn bfx-btn-sm bfx-btn-red" id="StreamFlixRandomizeEmptyPwdInlineBtn" data-randomize-empty-pwds="1">Randomize Empty Passwords</button>';
                            panel.appendChild(bar);
                            if (randomizePasswordsBusy) {
                                setRandomizeEmptyPwdButtonsBusy(true);
                            }
                        }
                        return res;
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = 'Run Health Check';
                        panel.innerHTML = '<div class="bfx-oauth-summary"><span class="bfx-dot bad"></span><span>' + esc((err && err.message) || 'Health check failed.') + '</span></div>';
                        return null;
                    });
                }

                $('#StreamFlixHealthCheckBtn').addEventListener('click', runHealthCheckNow);
                if ($('#StreamFlixRandomizeEmptyPwdProfilesBtn')) {
                    $('#StreamFlixRandomizeEmptyPwdProfilesBtn').addEventListener('click', runRandomizeEmptyPasswords);
                }
                if ($('#StreamFlixRandomizeEmptyPwdHealthBtn')) {
                    $('#StreamFlixRandomizeEmptyPwdHealthBtn').addEventListener('click', runRandomizeEmptyPasswords);
                }
                if ($('#StreamFlixHealthCheckPanel')) {
                    $('#StreamFlixHealthCheckPanel').addEventListener('click', function (e) {
                        if (e.target && e.target.closest && e.target.closest('[data-randomize-empty-pwds="1"]')) {
                            runRandomizeEmptyPasswords();
                        }
                    });
                }

                $('#StreamFlixRepairProfilesBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixRepairProfilesBtn');
                    btn.disabled = true;
                    btn.textContent = 'Repairing…';
                    streamflixApi('POST', 'AdminConfig/RepairProfiles', {}).then(function (res) {
                        btn.disabled = false;
                        btn.textContent = '🔧 Repair Profile Links';
                        toast((res && res.message) || 'Profile check complete.');
                        loadProfiles();
                        runHealthCheckNow();
                    }).catch(function (err) {
                        btn.disabled = false;
                        btn.textContent = '🔧 Repair Profile Links';
                        toast((err && err.message) || 'Could not repair profile links.');
                    });
                });

                $('#StreamFlixExportBackupBtn').addEventListener('click', function () {
                    var btn = $('#StreamFlixExportBackupBtn');
                    var incSecrets = Boolean($('#StreamFlixExportIncludeSecrets') && $('#StreamFlixExportIncludeSecrets').checked);
                    btn.disabled = true;
                    streamflixApi('GET', 'AdminConfig/Export' + (incSecrets ? '?includeSecrets=true' : '')).then(function (backup) {
                        btn.disabled = false;
                        var jsonStr = JSON.stringify(backup, null, 2);
                        var blob = new Blob([jsonStr], { type: 'application/json' });
                        var url = URL.createObjectURL(blob);
                        var a = document.createElement('a');
                        var datePart = new Date().toISOString().slice(0, 10);
                        a.href = url;
                        a.download = 'streamflix-backup-v1-' + datePart + (incSecrets ? '-with-secrets' : '') + '.json';
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
                        toast('Exported StreamFlix JSON snapshot.');
                    }).catch(function (err) {
                        btn.disabled = false;
                        toast((err && err.message) || 'Export failed.');
                    });
                });

                var pendingImportPayload = null;
                var pendingImportScope = 'all';

                function closeImportPreviewModal() {
                    pendingImportPayload = null;
                    closePortalModal('#StreamFlixImportPreviewModal');
                }

                function openImportPreviewModal(fileName, parsed) {
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                        toast('Selected file is not a valid StreamFlix configuration object.');
                        return;
                    }
                    pendingImportPayload = parsed;
                    pendingImportScope = 'all';
                    var profList = Array.isArray(parsed.profiles) ? parsed.profiles : [];
                    var exportedWhen = parsed.exportedAtUtc ? new Date(parsed.exportedAtUtc).toLocaleString() : 'Unknown date';
                    var presetName = String(parsed.visualPreset || 'netflix');
                    var scaleName = String(parsed.uiScale || 'standard') === 'large' ? 'Large' : 'Standard';
                    var langName = String(parsed.uiLanguage || 'auto').toUpperCase();
                    var badgeStyleName = String(parsed.cardBadgeStyle || 'pills');
                    var profChips = profList.length
                        ? profList.slice(0, 8).map(function (p) {
                            return '<span class="bfx-badge" style="margin:2px 4px 2px 0;">' + esc((p.avatarEmoji ? p.avatarEmoji + ' ' : '') + (p.name || 'Profile')) + '</span>';
                        }).join('') + (profList.length > 8 ? '<span class="bfx-badge muted">+' + (profList.length - 8) + ' more</span>' : '')
                        : '<span style="opacity:.65;">None included in file (existing profiles kept)</span>';

                    $('#StreamFlixImportModalSub').textContent = 'File: ' + fileName + (parsed.pluginVersion ? (' · v' + parsed.pluginVersion) : '');
                    $('#StreamFlixImportPreviewSummary').innerHTML = ''
                        + '<div><strong>Exported:</strong> ' + esc(exportedWhen) + (parsed.includesSecrets ? ' <span class="bfx-badge amber">Includes Secrets</span>' : ' <span class="bfx-badge green">Sanitized (No Secrets)</span>') + '</div>'
                        + '<div style="margin-top:4px;"><strong>Appearance:</strong> Theme <code>' + esc(presetName) + '</code> · Badges <code>' + esc(badgeStyleName) + '</code> · UI Size <code>' + esc(scaleName) + '</code> · Language <code>' + esc(langName) + '</code></div>'
                        + '<div style="margin-top:6px;"><strong>Profiles (' + profList.length + '):</strong> ' + profChips + '</div>';

                    var modalEl = $('#StreamFlixImportPreviewModal');
                    if (!modalEl) { return; }
                    Array.prototype.forEach.call(modalEl.querySelectorAll('[data-import-scope]'), function (btn) {
                        btn.classList.toggle('is-selected', btn.getAttribute('data-import-scope') === 'all');
                    });
                    openPortalModal(modalEl);
                }

                function handleBackupFileSelected(file) {
                    if (!file) {
                        return;
                    }
                    if (file.size > 5 * 1024 * 1024) {
                        toast('Backup file is too large (max 5 MB).');
                        return;
                    }
                    var reader = new FileReader();
                    reader.onload = function () {
                        var parsed = null;
                        try {
                            parsed = JSON.parse(String(reader.result || ''));
                        } catch (eJson) {
                            toast('Selected file is not valid JSON (SF-REQ-740).');
                            return;
                        }
                        openImportPreviewModal(file.name, parsed);
                    };
                    reader.readAsText(file);
                }

                Array.prototype.forEach.call($('#StreamFlixImportScopeChoices').querySelectorAll('[data-import-scope]'), function (sBtn) {
                    sBtn.addEventListener('click', function () {
                        pendingImportScope = sBtn.getAttribute('data-import-scope') === 'layout' ? 'layout' : 'all';
                        Array.prototype.forEach.call($('#StreamFlixImportScopeChoices').querySelectorAll('[data-import-scope]'), function (b) {
                            b.classList.toggle('is-selected', b === sBtn);
                        });
                    });
                });
                $('#StreamFlixImportCancelBtn').addEventListener('click', closeImportPreviewModal);
                $('#StreamFlixImportConfirmBtn').addEventListener('click', function () {
                    if (!pendingImportPayload) {
                        closeImportPreviewModal();
                        return;
                    }
                    var payloadToSend = {};
                    Object.keys(pendingImportPayload).forEach(function (k) {
                        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
                            payloadToSend[k] = pendingImportPayload[k];
                        }
                    });
                    payloadToSend.importScope = pendingImportScope;
                    var scopeLabel = pendingImportScope === 'layout' ? 'Appearance & Home layout' : 'Full configuration backup';
                    closeImportPreviewModal();
                    Dashboard.showLoadingMsg();
                    streamflixApi('POST', 'AdminConfig/Import', payloadToSend).then(function (res) {
                        Dashboard.hideLoadingMsg();
                        if (res && res.adminConfig) {
                            applyAdminConfig(res.adminConfig);
                        }
                        loadProfiles();
                        if (typeof window.__STREAMFLIX_REFRESH_CONFIG__ === 'function') {
                            window.__STREAMFLIX_REFRESH_CONFIG__();
                        }
                        toast(scopeLabel + ' restored successfully.');
                    }).catch(function (err) {
                        Dashboard.hideLoadingMsg();
                        toast((err && err.message) || 'Backup import failed.');
                    });
                });

                $('#StreamFlixImportBackupBtn').addEventListener('click', function () {
                    $('#StreamFlixImportFileInput').value = '';
                    $('#StreamFlixImportFileInput').click();
                });
                var dropZone = $('#StreamFlixBackupDropZone');
                if (dropZone) {
                    dropZone.addEventListener('click', function () {
                        $('#StreamFlixImportFileInput').value = '';
                        $('#StreamFlixImportFileInput').click();
                    });
                    dropZone.addEventListener('keydown', function (ev) {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault();
                            $('#StreamFlixImportFileInput').value = '';
                            $('#StreamFlixImportFileInput').click();
                        }
                    });
                    ['dragenter', 'dragover'].forEach(function (evName) {
                        dropZone.addEventListener(evName, function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            dropZone.classList.add('is-dragover');
                        });
                    });
                    ['dragleave', 'drop'].forEach(function (evName) {
                        dropZone.addEventListener(evName, function (ev) {
                            ev.preventDefault();
                            ev.stopPropagation();
                            dropZone.classList.remove('is-dragover');
                        });
                    });
                    dropZone.addEventListener('drop', function (ev) {
                        var dt = ev.dataTransfer;
                        var droppedFile = dt && dt.files && dt.files[0];
                        if (droppedFile) {
                            handleBackupFileSelected(droppedFile);
                        }
                    });
                }
                $('#StreamFlixImportFileInput').addEventListener('change', function () {
                    var file = $('#StreamFlixImportFileInput').files && $('#StreamFlixImportFileInput').files[0];
                    handleBackupFileSelected(file);
                });

                $('#CustomBrandName').addEventListener('input', function () {
                    var val = $('#CustomBrandName').value.trim();
                    $('#StreamFlixConfigLogo').textContent = (val || 'STREAMFLIX').toUpperCase();
                });
                [
                    '#EnableStreamFlixUi',
                    '#EnableDashboardTheme',
                    '#EnableGoogleSignIn',
                    '#EnableCustomOidc',
                    '#OidcRequireAllowlist',
                    '#AllowStandardJellyfinLogin',
                    '#EnablePasskeys',
                    '#AllowTvQuickConnect',
                    '#AllowAdminFallbackLogin',
                    '#AdminFallbackLanOnly',
                    '#BypassLoginGateOnLan',
                    '#TreatTailscaleAsLocalLan',
                    '#EnableGuestPasses',
                    '#EnableWatchTogether',
                    '#EnableLiveTv',
                    '#EnableHeroTrailerPreview',
                    '#AllowHeroTrailerAudio',
                    '#EnableRichDetailBadges',
                    '#EnableSkipIntro',
                    '#ShowLibrariesInNav',
                    '#ShowHeroAdvanced',
                    '#EnableSeerr'
                ].forEach(function (sel) {
                    $(sel).addEventListener('change', onAuthOrStatusChange);
                });
                $('#ShowLibrariesInNav').addEventListener('change', function () {
                    var wrap = $('#StreamFlixNavLibrariesWrap');
                    if (wrap) {
                        wrap.classList.toggle('hide', !$('#ShowLibrariesInNav').checked);
                    }
                    renderNavOrderPreview();
                });
                $('#EnableLiveTv').addEventListener('change', function () {
                    if ($('#EnableLiveTv').checked) {
                        selectedNavHiddenBuiltIns = selectedNavHiddenBuiltIns.filter(function (id) { return id !== 'livetv'; });
                    }
                    renderNavBuiltIns();
                    renderNavOrderPreview();
                });
                ['#EnableSeerr', '#EnableSeerrDiscover'].forEach(function (sel) {
                    var el = $(sel);
                    if (el) {
                        el.addEventListener('change', function () {
                            renderNavBuiltIns();
                            renderNavOrderPreview();
                        });
                    }
                });
                if ($('#StreamFlixResetNavOrderBtn')) {
                    $('#StreamFlixResetNavOrderBtn').addEventListener('click', function () {
                        navOrderCustomized = false;
                        normalizeAdminNavOrder([]);
                        renderNavBuiltIns();
                        renderNavLibraries();
                        renderNavOrderPreview();
                    });
                }

                /* Authentic monochrome SVG marks matching Web/assets/badges/*.svg */
                var ADMIN_BADGE_GLYPHS = {
                    dolby: '<svg class="bfx-bp-glyph is-mark-dolby" viewBox="0 3.56 24 16.88" fill="currentColor" aria-hidden="true"><path d="M0 3.564v16.872h2.488c4.648 0 8.438-3.788 8.438-8.436s-3.79-8.436-8.438-8.436H0zm21.512 0c-4.648 0-8.438 3.788-8.438 8.436s3.79 8.436 8.438 8.436H24V3.564h-2.488z"/></svg>',
                    dts: '<svg class="bfx-bp-glyph is-mark-dts" viewBox="0 7.12 24 9.76" fill="currentColor" aria-hidden="true"><path d="m23.556 14.346-1.194-1.173a.841.841 0 0 1 .604-1.445h.59a.346.346 0 0 0 .349-.343v-.636H18.97a1.492 1.492 0 0 0-1.507 1.477v.003c0 .396.16.775.444 1.05l1.201 1.18a.841.841 0 0 1-.604 1.446h-1.849a1.306 1.306 0 0 1-1.317-1.294v-2.876h1.135a.346.346 0 0 0 .35-.343v-.636h-1.485V7.587l-3.866 1.66v1.494h-1.87V7.123h-2.87a.986.986 0 0 0-.997.98v2.638H3.67C1.514 10.741 0 11.893 0 13.81c0 1.71 1.776 3.068 3.676 3.068h4.615a1.306 1.306 0 0 0 1.318-1.294v-3.855h1.863v2.503c0 1.423.874 2.646 2.65 2.646h8.371A1.492 1.492 0 0 0 24 15.4v-.003a1.444 1.444 0 0 0-.444-1.051zM5.729 15.683a.217.217 0 0 1-.219.214h-.13c-1.34 0-1.835-.908-1.85-2.088.015-1.216.525-2.088 1.85-2.088h.349v3.962z"/></svg>',
                    hdr10: '<svg class="bfx-bp-glyph is-mark-hdr10" viewBox="25 21.5 240 58" fill="currentColor" aria-hidden="true"><path d="M36.4,22.8v22.1h23.3V22.8h10v55.1h-10V53.6H36.4v24.3h-10V22.8H36.4z"/><path d="M79.6,23.5c4.4-0.7,10-1.1,16-1.1c10.3,0,17.4,2.1,22.5,6.4c5.3,4.3,8.6,10.9,8.6,20.3c0,9.8-3.3,17.2-8.6,21.9 c-5.5,5-14.2,7.5-24.9,7.5c-5.9,0-10.3-0.3-13.6-0.7V23.5z M89.6,70.1c1.4,0.2,3.5,0.2,5.6,0.2c13.1,0.1,20.8-7.1,20.8-21.1 c0.1-12.2-6.9-19.1-19.5-19.1c-3.2,0-5.5,0.2-6.9,0.6V70.1z"/><path d="M133.8,23.5c3.8-0.7,9.4-1.1,15.2-1.1c7.9,0,13.3,1.3,17,4.4c3,2.5,4.7,6.4,4.7,11c0,7.1-4.8,11.9-10,13.8v0.2 c3.9,1.5,6.3,5.3,7.7,10.6c1.7,6.9,3.2,13.2,4.3,15.4h-10.4c-0.8-1.6-2.1-6.1-3.7-13c-1.6-7.2-4.2-9.5-9.9-9.6h-5.1v22.6h-10V23.5 H133.8z M143.8,47.8h6c6.8,0,11-3.6,11-9.1c0-6-4.2-8.8-10.8-8.8c-3.2,0-5.2,0.2-6.2,0.5V47.8z"/><path d="M205.9,33.8h-0.2l-9.7,4.9l-1.7-7.6l12.9-6.4h8.4v53.1h-9.7V33.8z"/><path d="M263.3,51c0,17.1-6.7,27.8-19.4,27.8c-12.3,0-18.8-11.1-18.9-27.3c0-16.5,7-27.6,19.4-27.6C257.3,23.8,263.3,35.3,263.3,51 z M235.2,51.4c-0.1,12.9,3.5,19.6,9.1,19.6c5.9,0,9-7.2,9-19.9c0-12.3-2.9-19.6-9-19.6C238.9,31.5,235.1,38.1,235.2,51.4z"/></svg>',
                    hdr10plus: '<svg class="bfx-bp-glyph is-mark-hdr10plus" viewBox="22 24.5 246 51" fill="currentColor" aria-hidden="true"><path d="M32.4,25.9v19.3h20.4V25.9h8.8v48.2h-8.8V52.8H32.4V74h-8.8V25.9H32.4z"/><path d="M70.2,26.5c3.9-0.6,8.8-1,14-1c9,0,15.2,1.9,19.7,5.6c4.6,3.8,7.5,9.5,7.5,17.7c0,8.6-2.9,15-7.5,19.2 c-4.8,4.4-12.4,6.6-21.8,6.6c-5.1,0-9-0.3-11.9-0.6C70.2,74,70.2,26.5,70.2,26.5z M79,67.4c1.2,0.2,3.1,0.2,4.9,0.2 c11.4,0.1,18.2-6.2,18.2-18.4c0-10.7-6.1-16.8-17.1-16.8c-2.8,0-4.8,0.2-6,0.5V67.4z"/><path d="M117.7,26.5c3.3-0.6,8.2-1,13.3-1c6.9,0,11.7,1.1,14.9,3.9c2.6,2.2,4.1,5.6,4.1,9.7c0,6.2-4.2,10.4-8.7,12.1v0.2 c3.4,1.3,5.5,4.6,6.7,9.3c1.5,6,2.8,11.6,3.8,13.4h-9.1c-0.7-1.4-1.9-5.4-3.2-11.4c-1.4-6.3-3.6-8.3-8.7-8.4h-4.4v19.8h-8.7 C117.7,74.1,117.7,26.5,117.7,26.5z M126.4,47.8h5.2c5.9,0,9.7-3.1,9.7-7.9c0-5.3-3.7-7.7-9.4-7.7c-2.8,0-4.6,0.2-5.4,0.4v15.2 H126.4z"/><path d="M180.7,35.5h-0.1l-8.5,4.3l-1.5-6.6l11.3-5.6h7.4v46.5h-8.5L180.7,35.5L180.7,35.5z"/><path d="M231,50.6c0,14.9-5.9,24.3-16.9,24.3c-10.7,0-16.4-9.7-16.5-23.9c0-14.4,6.1-24.2,17-24.2C225.7,26.8,231,36.8,231,50.6z M206.4,51c-0.1,11.3,3.1,17.2,7.9,17.2c5.1,0,7.9-6.3,7.9-17.4c0-10.8-2.6-17.2-7.9-17.2C209.6,33.5,206.3,39.3,206.4,51z"/><path d="M254.5,36.2v12.1h11.6v5.2h-11.6v12.2h-5.4V53.5h-11.6v-5.2h11.6V36.2H254.5z"/></svg>',
                    uhd4k: '<svg class="bfx-bp-glyph is-mark-4k" viewBox="255 -606 440 250" fill="currentColor" aria-hidden="true"><path d="m570-450 77.55 82q2.02 2 16.41 8 15.47 0 21.97-14.43 6.5-14.44-3.93-26.15l-74-79.21 74-80.78q10.43-10.82 4.22-25.13Q680-600 664-600q-4.79 0-8.68 2-3.9 2-7.75 6l-77.29 82v-65q0-10.83-7.16-17.92-7.15-7.08-18.1-7.08-10.94 0-17.98 7.08Q520-585.83 520-575v190q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-65Zm-196.61 27v38q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-38h15q10.83 0 17.92-7.12 7.08-7.11 7.08-18 0-10.88-7.08-17.88-7.09-7-17.92-7h-15v-102q0-10.83-7.11-17.92-7.12-7.08-18-7.08-10.89 0-17.89 7.08-7 7.09-7 17.92v102h-64v-102q0-10.83-7.11-17.92-7.12-7.08-18-7.08-10.89 0-17.89 7.08-7 7.09-7 17.92v127q0 10.83 7.08 17.92 7.09 7.08 17.92 7.08h89Z"/></svg>',
                    uhd8k: '<svg class="bfx-bp-glyph is-mark-4k" viewBox="255 -606 440 250" fill="currentColor" aria-hidden="true"><path d="m570-450 77.55 82q2.02 2 16.41 8 15.47 0 21.97-14.43 6.5-14.44-3.93-26.15l-74-79.21 74-80.78q10.43-10.82 4.22-25.13Q680-600 664-600q-4.79 0-8.68 2-3.9 2-7.75 6l-77.29 82v-65q0-10.83-7.16-17.92-7.15-7.08-18.1-7.08-10.94 0-17.98 7.08Q520-585.83 520-575v190q0 10.83 7.12 17.92 7.11 7.08 18 7.08 10.88 0 17.88-7.08 7-7.09 7-17.92v-65Zm-276.04 90h103q14.02 0 23.51-9.49 9.49-9.49 9.49-23.51v-173q0-14.45-9.49-24.22-9.49-9.78-23.51-9.78h-103q-15.02 0-24.51 9.78-9.49 9.77-9.49 24.22v173q0 14.02 9.49 23.51 9.49 9.49 24.51 9.49Zm16-136v-71h70v71h-70Zm0 103v-70h70v70h-70Z"/></svg>',
                    hd: '<svg class="bfx-bp-glyph is-mark-hd" viewBox="240 -606 480 252" fill="currentColor" aria-hidden="true"><path d="M292.83-446h100v64q0 10.83 7.11 17.92 7.12 7.08 17.72 7.08 10.6 0 17.88-7.08 7.29-7.09 7.29-17.92v-196q0-10.83-7.4-17.92-7.4-7.08-18.11-7.08-10.72 0-17.61 7.08-6.88 7.09-6.88 17.92v82h-100v-82q0-10.83-7.4-17.92-7.4-7.08-18-7.08t-17.6 7.08q-7 7.09-7 17.92v196q0 10.83 7.11 17.92 7.12 7.08 17.72 7.08 10.6 0 17.88-7.08 7.29-7.09 7.29-17.92v-64Zm245 89h129.73q20.18 0 35.18-15t15-35v-146q0-20-15-35t-35.18-15h-130.3q-8.15 0-13.83 6.25-5.69 6.25-5.69 13.84v206.39q0 7.69 6.03 13.61 6.02 5.91 14.06 5.91Zm29.91-50v-146h100v146h-100Z"/></svg>',
                    hdr: '<svg class="bfx-bp-glyph is-mark-hdr" viewBox="24 -732 912 504" fill="currentColor" aria-hidden="true"><path d="M182.74-319.26q-65.52 0-110.63-44.83Q27-408.91 27-475q0-66.52 45.11-111.41t110.63-44.89q67.09 0 111.7 44.89 44.6 44.89 44.6 111.41 0 66.09-44.6 110.91-44.61 44.83-111.7 44.83Zm60.87-95.15q22.43-22.16 22.43-60.59 0-38.43-22.43-60.59-22.44-22.15-60.87-22.15-38.44 0-60.59 22.15Q100-513.43 100-475q0 38.43 22.15 60.59 22.15 22.15 60.59 22.15 38.43 0 60.87-22.15Zm266.61 109.28Q437.74-377.61 437.74-480t72.48-175.15q72.48-72.76 174.87-72.76t175.15 72.76Q933-582.39 933-480t-72.76 174.87q-72.76 72.48-175.15 72.48t-174.87-72.48Z"/></svg>',
                    surround: '<svg class="bfx-bp-glyph is-mark-surround" viewBox="210 -664 540 370" fill="currentColor" aria-hidden="true"><path d="M561.5-400.5Q594-433 594-479t-32.5-78.5Q529-590 483-590t-78.5 32.5Q372-525 372-479t32.5 78.5Q437-368 483-368t78.5-32.5Zm126.28-78.44q0 33.24-11.5 64.18-11.5 30.93-30.93 57.8-7.44 10.44-6.94 22.44.5 12 9.5 20.72 9 8.71 21 8.71t20-10q28.44-35.43 43.65-77 15.22-41.57 15.22-87.04 0-45.66-15.22-87.29-15.21-41.62-43.65-77.06-8-10-20-10t-21 9q-9 9-9.5 21.28-.5 12.29 7.5 22.72 19.44 26.87 30.65 57.58 11.22 30.71 11.22 63.96ZM289.44-542.9q11.21-30.71 30.65-57.58 8-10.43 7.5-22.66-.5-12.22-9.5-21.34-9-9-21.5-9t-20.5 10q-28.44 35.44-43.15 77.21-14.72 41.77-14.72 87.45 0 45.69 14.72 86.99 14.71 41.31 43.15 76.74 8 10 20.5 9.72 12.5-.28 21.5-8.99 9-8.73 9.5-20.44.5-11.72-6.94-22.16-19.43-26.87-30.93-57.8-11.5-30.94-11.5-64.18 0-33.25 11.22-63.96Z"/></svg>',
                    check: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4l3.1 3.1 6.5-6.8"/></svg>'
                };

                function buildAdminBadgeInnerHtml(sp, useIcons) {
                    if (!useIcons) {
                        return '<span>' + esc(sp.label) + '</span>';
                    }
                    var lbl = sp.label;
                    if (lbl === '4K') { return ADMIN_BADGE_GLYPHS.uhd4k; }
                    if (lbl === '8K') { return ADMIN_BADGE_GLYPHS.uhd8k; }
                    if (lbl === 'HD') { return ADMIN_BADGE_GLYPHS.hd; }
                    if (lbl === 'DV') { return ADMIN_BADGE_GLYPHS.dolby + '<span>VISION</span>'; }
                    if (lbl === 'HDR10+') { return ADMIN_BADGE_GLYPHS.hdr10plus; }
                    if (lbl === 'HDR10') { return ADMIN_BADGE_GLYPHS.hdr10; }
                    if (lbl === 'HLG' || lbl === 'HDR') { return ADMIN_BADGE_GLYPHS.hdr + '<span>' + esc(lbl) + '</span>'; }
                    if (lbl === 'ATMOS') { return ADMIN_BADGE_GLYPHS.dolby + '<span>ATMOS</span>'; }
                    if (lbl === 'TRUEHD') { return ADMIN_BADGE_GLYPHS.dolby + '<span>TrueHD</span>'; }
                    if (lbl === 'DTS:X') { return ADMIN_BADGE_GLYPHS.dts + '<span>:X</span>'; }
                    if (lbl === 'DTS-HD') { return ADMIN_BADGE_GLYPHS.dts + '<span>HD</span>'; }
                    if (lbl === '7.1' || lbl === '5.1') { return ADMIN_BADGE_GLYPHS.surround + '<span>' + esc(lbl) + '</span>'; }
                    return '<span>' + esc(lbl) + '</span>';
                }

                function syncCardBadgeSegUi() {
                    ['CardBadgeStyle', 'CardBadgeIconMode', 'CardBadgeTone'].forEach(function (id) {
                        var inputEl = $('#' + id);
                        var val = inputEl ? inputEl.value : '';
                        Array.prototype.forEach.call(page.querySelectorAll('button[data-badge-seg="' + id + '"]'), function (btn) {
                            var active = btn.getAttribute('data-seg-val') === val;
                            btn.classList.toggle('is-active', active);
                            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
                        });
                    });
                }

                function renderCardBadgePreview() {
                    var host = $('#StreamFlixCardBadgePreview');
                    if (!host) {
                        return;
                    }
                    syncCardBadgeSegUi();
                    var style = ($('#CardBadgeStyle') && $('#CardBadgeStyle').value) || 'pills';
                    var iconMode = ($('#CardBadgeIconMode') && $('#CardBadgeIconMode').value) || 'icons';
                    var tone = ($('#CardBadgeTone') && $('#CardBadgeTone').value) || 'monochrome';
                    var showRes = !$('#CardBadgeShowResolution') || $('#CardBadgeShowResolution').checked;
                    var includeHd = Boolean($('#CardBadgeIncludeHd') && $('#CardBadgeIncludeHd').checked);
                    var showHdr = !$('#CardBadgeShowVideoRange') || $('#CardBadgeShowVideoRange').checked;
                    var showAudio = !$('#CardBadgeShowAudio') || $('#CardBadgeShowAudio').checked;
                    var includeSurround = Boolean($('#CardBadgeIncludeSurround') && $('#CardBadgeIncludeSurround').checked);
                    var showStatus = !$('#CardBadgeShowStatus') || $('#CardBadgeShowStatus').checked;
                    var preset = ($('#VisualPreset') && $('#VisualPreset').value) || 'netflix';

                    var isOff = style === 'off';
                    var mtWrap = $('#StreamFlixCardBadgeModeToneWrap');
                    if (mtWrap) {
                        mtWrap.style.opacity = isOff ? '0.42' : '1';
                        mtWrap.style.pointerEvents = isOff ? 'none' : '';
                    }
                    var catWrap = $('#StreamFlixCardBadgeCategoriesWrap');
                    if (catWrap) {
                        catWrap.style.opacity = isOff ? '0.42' : '1';
                        catWrap.style.pointerEvents = isOff ? 'none' : '';
                    }
                    if ($('#CardBadgeIncludeHd')) { $('#CardBadgeIncludeHd').disabled = isOff || !showRes; }
                    if ($('#CardBadgeIncludeHdChip')) { $('#CardBadgeIncludeHdChip').classList.toggle('is-dim', !showRes); }
                    if ($('#CardBadgeIncludeSurround')) { $('#CardBadgeIncludeSurround').disabled = isOff || !showAudio; }
                    if ($('#CardBadgeIncludeSurroundChip')) { $('#CardBadgeIncludeSurroundChip').classList.toggle('is-dim', !showAudio); }

                    var styleLabels = { pills: 'Frosted Micro-Pills', strip: 'Sleek Top Spec Strip', ribbon: 'Subtle Corner Ribbon', off: 'Off (Artwork Only)' };
                    setPill('CardBadgeStatusPill', isOff ? '' : 'ok', styleLabels[style] || 'Frosted Micro-Pills');

                    host.setAttribute('data-preview-preset', preset);
                    var useIcons = iconMode !== 'text';
                    var previewPresetNames = { netflix: 'Classic Dark', oled: 'OLED Black', glass: 'Cinema Glass', midnight: 'Midnight Slate' };
                    var previewPresetLabel = previewPresetNames[preset] || 'Classic Dark';

                    function buildSampleSpecs(sample) {
                        if (isOff) { return []; }
                        var list = [];
                        if (showRes && sample.res && (sample.res !== 'HD' || includeHd)) {
                            list.push({ kind: 'res', label: sample.res });
                        }
                        if (showHdr && sample.hdr) {
                            list.push({ kind: 'hdr', label: sample.hdr });
                        }
                        if (showAudio && sample.audio) {
                            var isSurround = sample.audio === '7.1' || sample.audio === '5.1';
                            if (!isSurround || includeSurround) {
                                list.push({ kind: 'audio', label: sample.audio });
                            }
                        }
                        return list.slice(0, 3);
                    }

                    function renderSampleCard(sample) {
                        var specs = buildSampleSpecs(sample);
                        var hasStrip = !isOff && style === 'strip' && specs.length > 0;
                        var specHtml = '';
                        if (!isOff && specs.length > 0) {
                            if (style === 'pills') {
                                specHtml = '<div class="bfx-bp-pills">' + specs.map(function (sp) {
                                    return '<span class="bfx-bp-pill is-' + sp.kind + '">'
                                        + buildAdminBadgeInnerHtml(sp, useIcons)
                                        + '</span>';
                                }).join('') + '</div>';
                            } else if (style === 'strip') {
                                specHtml = '<div class="bfx-bp-strip">' + specs.map(function (sp, idx) {
                                    return (idx > 0 ? '<span class="bfx-bp-strip-dot"></span>' : '')
                                        + '<span class="bfx-bp-strip-item is-' + sp.kind + '">'
                                        + buildAdminBadgeInnerHtml(sp, useIcons)
                                        + '</span>';
                                }).join('') + '</div>';
                            } else if (style === 'ribbon') {
                                var rParts = specs.slice(0, 2).map(function (sp) { return sp.label; });
                                var ribText = rParts.join(rParts.join('').length > 6 ? ' ' : ' · ');
                                specHtml = '<div class="bfx-bp-ribbon">' + esc(ribText) + '</div>';
                            }
                        }
                        var tlHtml = (!isOff && showStatus && sample.topLeft)
                            ? '<span class="bfx-bp-status-tl">' + esc(sample.topLeft) + '</span>'
                            : '';
                        var brHtml = '';
                        if (!isOff && showStatus) {
                            if (sample.watched) {
                                brHtml = '<span class="bfx-bp-status-br is-watched" title="Watched">' + ADMIN_BADGE_GLYPHS.check + '</span>';
                            } else if (sample.unwatched) {
                                brHtml = '<span class="bfx-bp-status-br" title="Unwatched episodes">' + esc(String(sample.unwatched)) + '</span>';
                            }
                        }
                        return ''
                            + '<div class="bfx-bp-card">'
                            + '  <div class="bfx-bp-poster ' + sample.artCls + ' tone-' + esc(tone) + (hasStrip ? ' has-strip' : '') + '">'
                            + specHtml
                            + tlHtml
                            + brHtml
                            + '    <div class="bfx-bp-art-title">' + esc(sample.title) + '<span class="bfx-bp-art-sub">' + esc(sample.sub) + '</span></div>'
                            + '  </div>'
                            + '  <div class="bfx-bp-caption">' + esc(sample.caption) + '</div>'
                            + '</div>';
                    }

                    var samples = [
                        { artCls: 'is-cinema', title: 'SOLARIS', sub: '4K MASTER', caption: '4K · DV · Atmos', res: '4K', hdr: 'DV', audio: 'ATMOS', topLeft: '#1', watched: true, unwatched: 0 },
                        { artCls: 'is-series', title: 'SIGNAL', sub: 'SERIES', caption: '1080p · 5.1 Series', res: 'HD', hdr: '', audio: '5.1', topLeft: 'NEW', watched: false, unwatched: 6 }
                    ];
                    host.innerHTML = ''
                        + '<div class="bfx-bp-head"><span>Live Preview</span><span class="bfx-bp-preset-tag">' + esc(previewPresetLabel) + '</span></div>'
                        + '<div class="bfx-bp-cards">' + samples.map(renderSampleCard).join('') + '</div>';
                }

                if ($('#StreamFlixCardBadgesCard')) {
                    $('#StreamFlixCardBadgesCard').addEventListener('click', function (ev) {
                        var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-badge-seg]') : null;
                        if (!btn) {
                            return;
                        }
                        var targetId = btn.getAttribute('data-badge-seg');
                        var nextVal = btn.getAttribute('data-seg-val');
                        var inputEl = targetId ? $('#' + targetId) : null;
                        if (inputEl && nextVal != null) {
                            inputEl.value = nextVal;
                            renderCardBadgePreview();
                        }
                    });
                }

                [
                    '#CardBadgeShowResolution',
                    '#CardBadgeIncludeHd',
                    '#CardBadgeShowVideoRange',
                    '#CardBadgeShowAudio',
                    '#CardBadgeIncludeSurround',
                    '#CardBadgeShowStatus',
                    '#VisualPreset'
                ].forEach(function (sel) {
                    var el = $(sel);
                    if (el) {
                        el.addEventListener('change', renderCardBadgePreview);
                    }
                });

                var CANONICAL_HOME_ROWS = [
                    { id: 'resume', label: 'Continue Watching' },
                    { id: 'nextup', label: 'Next Up' },
                    { id: 'livetv', label: 'Live TV · On Now (when Live TV enabled)' },
                    { id: 'personal', label: 'Top Picks for You' },
                    { id: 'because', label: 'Because You Watched (Dynamic)' },
                    { id: 'top10', label: 'Top 10 Today' },
                    { id: 'mylist', label: 'My List' },
                    { id: 'acclaimed', label: 'Critically Acclaimed' },
                    { id: 'movies', label: 'New Movies' },
                    { id: 'series', label: 'New Shows' },
                    { id: 'gems', label: 'Hidden Gems' },
                    { id: 'collections', label: 'Collections' },
                    { id: 'watchagain', label: 'Watch It Again' }
                ];
                var currentHomeRowOrder = CANONICAL_HOME_ROWS.map(function (r) { return r.id; });
                var currentHomeHiddenMap = {};

                function normalizeAdminHomeRowState(orderList, hiddenList) {
                    var seen = {};
                    var nextOrder = [];
                    (Array.isArray(orderList) ? orderList : []).forEach(function (id) {
                        var clean = String(id || '').trim().toLowerCase();
                        if (!seen[clean] && CANONICAL_HOME_ROWS.some(function (r) { return r.id === clean; })) {
                            seen[clean] = true;
                            nextOrder.push(clean);
                        }
                    });
                    CANONICAL_HOME_ROWS.forEach(function (r) {
                        if (!seen[r.id]) {
                            seen[r.id] = true;
                            nextOrder.push(r.id);
                        }
                    });
                    currentHomeRowOrder = nextOrder;
                    currentHomeHiddenMap = {};
                    (Array.isArray(hiddenList) ? hiddenList : []).forEach(function (id) {
                        var clean = String(id || '').trim().toLowerCase();
                        if (clean) {
                            currentHomeHiddenMap[clean] = true;
                        }
                    });
                }

                function renderHomeRowsEditor() {
                    var host = $('#StreamFlixHomeRowsEditor');
                    if (!host) {
                        return;
                    }
                    var labelMap = {};
                    CANONICAL_HOME_ROWS.forEach(function (r) { labelMap[r.id] = r.label; });
                    host.innerHTML = currentHomeRowOrder.map(function (id, idx) {
                        var checked = !currentHomeHiddenMap[id];
                        return ''
                            + '<div class="bfx-row" data-home-row-id="' + esc(id) + '" style="justify-content:space-between; padding:7px 10px; border-radius:8px; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.08);">'
                            + '  <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; font-size:13px; font-weight:600;">'
                            + '    <input type="checkbox" data-home-row-cb="' + esc(id) + '"' + (checked ? ' checked' : '') + ' />'
                            + '    <span>' + esc(labelMap[id] || id) + '</span>'
                            + '  </label>'
                            + '  <div class="bfx-row" style="gap:4px;">'
                            + '    <button type="button" class="bfx-btn bfx-btn-sm" data-home-row-move="-1" data-row-idx="' + idx + '"' + (idx === 0 ? ' disabled' : '') + ' title="Move up">▲</button>'
                            + '    <button type="button" class="bfx-btn bfx-btn-sm" data-home-row-move="1" data-row-idx="' + idx + '"' + (idx === currentHomeRowOrder.length - 1 ? ' disabled' : '') + ' title="Move down">▼</button>'
                            + '  </div>'
                            + '</div>';
                    }).join('');

                    Array.prototype.forEach.call(host.querySelectorAll('input[data-home-row-cb]'), function (cb) {
                        cb.addEventListener('change', function () {
                            var rid = cb.getAttribute('data-home-row-cb');
                            if (rid) {
                                if (cb.checked) {
                                    delete currentHomeHiddenMap[rid];
                                } else {
                                    currentHomeHiddenMap[rid] = true;
                                }
                            }
                        });
                    });
                    Array.prototype.forEach.call(host.querySelectorAll('button[data-home-row-move]'), function (btn) {
                        btn.addEventListener('click', function () {
                            var idx = parseInt(btn.getAttribute('data-row-idx'), 10);
                            var dir = parseInt(btn.getAttribute('data-home-row-move'), 10);
                            var target = idx + dir;
                            if (idx >= 0 && target >= 0 && target < currentHomeRowOrder.length) {
                                var tmp = currentHomeRowOrder[idx];
                                currentHomeRowOrder[idx] = currentHomeRowOrder[target];
                                currentHomeRowOrder[target] = tmp;
                                renderHomeRowsEditor();
                            }
                        });
                    });
                    var isDefaultRows = currentHomeRowOrder.join(',') === CANONICAL_HOME_ROWS.map(function (r) { return r.id; }).join(',')
                        && Object.keys(currentHomeHiddenMap).length === 0;
                    setPill('HomeRowsCustomPill', isDefaultRows ? '' : 'ok', isDefaultRows ? 'Default Order' : 'Customized');
                }

                function getHomeRowOrderForSave() {
                    var defOrder = CANONICAL_HOME_ROWS.map(function (r) { return r.id; });
                    if (currentHomeRowOrder.join(',') === defOrder.join(',')) {
                        return [];
                    }
                    return currentHomeRowOrder.slice();
                }

                function getHomeHiddenRowsForSave() {
                    return CANONICAL_HOME_ROWS
                        .map(function (r) { return r.id; })
                        .filter(function (id) { return Boolean(currentHomeHiddenMap[id]); });
                }

                $('#StreamFlixResetHomeRowsBtn').addEventListener('click', function () {
                    normalizeAdminHomeRowState([], []);
                    renderHomeRowsEditor();
                });

                function renderRedirectUris() {
                    var base = window.location.origin + window.location.pathname.replace(/index\.html$/, '');
                    $('#StreamFlixOriginUri').textContent = window.location.origin;
                    $('#StreamFlixRedirectUri1').textContent = base;
                    $('#StreamFlixRedirectUri2').textContent = base.replace(/\/?$/, '/') + 'index.html';
                    try {
                        $('#StreamFlixOidcCallbackUri').textContent = new URL(ApiClient.getUrl('StreamFlix/Oidc/Callback'), window.location.origin).href;
                    } catch (e) {
                        $('#StreamFlixOidcCallbackUri').textContent = window.location.origin + '/StreamFlix/Oidc/Callback';
                    }
                    try {
                        var apiBaseEl = $('#StreamFlixClientApiBaseUri');
                        if (apiBaseEl) {
                            apiBaseEl.textContent = new URL(ApiClient.getUrl('StreamFlix/Api/v1'), window.location.origin).href;
                        }
                    } catch (eApi) {
                        if ($('#StreamFlixClientApiBaseUri')) {
                            $('#StreamFlixClientApiBaseUri').textContent = window.location.origin + '/StreamFlix/Api/v1';
                        }
                    }
                }

                function loadProfiles() {
                    return streamflixApi('GET', 'PublicConfig').then(function (pub) {
                        applyPublic(pub);
                        ensureClientBundle();
                    }).catch(function () {
                        renderProfiles();
                    });
                }

                function applyAdminConfig(cfg) {
                    $('#EnableStreamFlixUi').checked = cfg.enableStreamFlixUi !== false;
                    if ($('#EnableDashboardTheme')) {
                        $('#EnableDashboardTheme').checked = cfg.enableDashboardTheme !== false;
                    }
                    $('#CustomBrandName').value = cfg.customBrandName || '';
                    $('#StreamFlixConfigLogo').textContent = ((cfg.customBrandName || '').trim() || 'STREAMFLIX').toUpperCase();
                    syncAccentUi(cfg.customAccentColor || '#E50914');
                    $('#EnableGoogleSignIn').checked = cfg.enableGoogleSignIn !== false;
                    $('#AllowStandardJellyfinLogin').checked = Boolean(cfg.allowStandardJellyfinLogin);
                    if ($('#EnablePasskeys')) {
                        $('#EnablePasskeys').checked = Boolean(cfg.enablePasskeys);
                    }
                    if ($('#PasskeyPublicOrigin')) {
                        $('#PasskeyPublicOrigin').value = cfg.passkeyPublicOrigin || '';
                    }
                    if ($('#PasskeysOriginDetails')) {
                        $('#PasskeysOriginDetails').open = Boolean(cfg.passkeyPublicOrigin);
                    }
                    serverQuickConnectEnabled = Boolean(cfg.serverQuickConnectEnabled);
                    if ($('#AllowTvQuickConnect')) {
                        $('#AllowTvQuickConnect').checked = Boolean(cfg.allowTvQuickConnect);
                    }
                    $('#AllowAdminFallbackLogin').checked = Boolean(cfg.allowAdminFallbackLogin);
                    $('#AdminFallbackLanOnly').checked = Boolean(cfg.adminFallbackLanOnly);
                    $('#BypassLoginGateOnLan').checked = Boolean(cfg.bypassLoginGateOnLan);
                    $('#TreatTailscaleAsLocalLan').checked = cfg.treatTailscaleAsLocalLan !== false;
                    $('#AutoProvisionJellyfinUsers').checked = cfg.autoProvisionJellyfinUsers !== false;
                    $('#EnableGuestPasses').checked = cfg.enableGuestPasses !== false;
                    selectedGuestPassManagerIds = Array.isArray(cfg.guestPassManagerProfileIds) ? cfg.guestPassManagerProfileIds.slice() : [];
                    guestPassManagersLoaded = true;
                    renderGuestPassManagers();
                    $('#EnableWatchTogether').checked = cfg.enableWatchTogether !== false;
                    $('#EnableLiveTv').checked = Boolean(cfg.enableLiveTv);
                    $('#EnableHeroTrailerPreview').checked = cfg.enableHeroTrailerPreview !== false;
                    var previewDurVal = Number(cfg.heroTrailerPreviewSeconds) || 6;
                    var previewSel = $('#HeroTrailerPreviewSeconds');
                    if (previewSel) {
                        var hasOpt = Array.prototype.some.call(previewSel.options, function (o) { return Number(o.value) === previewDurVal; });
                        if (!hasOpt) {
                            var customOpt = document.createElement('option');
                            customOpt.value = String(previewDurVal);
                            customOpt.textContent = previewDurVal + ' seconds';
                            previewSel.appendChild(customOpt);
                        }
                        previewSel.value = String(previewDurVal);
                    }
                    if ($('#AllowHeroTrailerAudio')) {
                        $('#AllowHeroTrailerAudio').checked = cfg.allowHeroTrailerAudio !== false;
                    }
                    $('#EnableRichDetailBadges').checked = cfg.enableRichDetailBadges !== false;
                    $('#EnableSkipIntro').checked = cfg.enableSkipIntro !== false;
                    $('#EnableHoverVideoPreviews').checked = cfg.enableHoverVideoPreviews !== false;
                    $('#EnableCommandPalette').checked = cfg.enableCommandPalette !== false;
                    $('#EnableCollectionShowcase').checked = cfg.enableCollectionShowcase !== false;
                    $('#EnableMyListTools').checked = cfg.enableMyListTools !== false;
                    $('#AllowAutoSkipSegments').checked = cfg.allowAutoSkipSegments !== false;
                    $('#EnablePlayerChapterStrip').checked = cfg.enablePlayerChapterStrip !== false;
                    $('#EnableSeerrReadyBadge').checked = cfg.enableSeerrReadyBadge !== false;
                    if ($('#EnableSeerrDiscover')) {
                        $('#EnableSeerrDiscover').checked = cfg.enableSeerrDiscover !== false;
                    }
                    $('#EnableCustomClientApi').checked = cfg.enableCustomClientApi !== false;
                    $('#ClientApiAllowAuth').checked = cfg.clientApiAllowAuth !== false;
                    $('#ClientApiAllowDiscovery').checked = cfg.clientApiAllowDiscovery !== false;
                    $('#ClientApiAllowSegments').checked = cfg.clientApiAllowSegments !== false;
                    $('#ClientApiAllowProfileSync').checked = cfg.clientApiAllowProfileSync !== false;
                    $('#ClientApiAllowWatchParty').checked = cfg.clientApiAllowWatchParty !== false;
                    $('#ClientApiAllowSeerr').checked = cfg.clientApiAllowSeerr !== false;
                    $('#CustomClientAllowedOrigins').value = (cfg.customClientAllowedOrigins || []).join('\n');
                    var v1Banner = $('#StreamFlixWelcomeV1Banner');
                    if (v1Banner) {
                        v1Banner.classList.toggle('hide', Boolean(cfg.dismissedWelcomeV1Banner));
                    }
                    syncExtrasAndClientApiUi();
                    $('#VisualPreset').value = cfg.visualPreset || 'netflix';
                    $('#CardDensity').value = cfg.cardDensity || 'standard';
                    $('#UiScale').value = cfg.uiScale || 'standard';
                    $('#UiLanguage').value = cfg.uiLanguage || 'auto';
                    if ($('#CardBadgeStyle')) { $('#CardBadgeStyle').value = cfg.cardBadgeStyle || 'pills'; }
                    if ($('#CardBadgeIconMode')) { $('#CardBadgeIconMode').value = cfg.cardBadgeIconMode || 'icons'; }
                    if ($('#CardBadgeTone')) { $('#CardBadgeTone').value = cfg.cardBadgeTone || 'monochrome'; }
                    if ($('#CardBadgeShowResolution')) { $('#CardBadgeShowResolution').checked = cfg.cardBadgeShowResolution !== false; }
                    if ($('#CardBadgeIncludeHd')) { $('#CardBadgeIncludeHd').checked = Boolean(cfg.cardBadgeIncludeHd); }
                    if ($('#CardBadgeShowVideoRange')) { $('#CardBadgeShowVideoRange').checked = cfg.cardBadgeShowVideoRange !== false; }
                    if ($('#CardBadgeShowAudio')) { $('#CardBadgeShowAudio').checked = cfg.cardBadgeShowAudio !== false; }
                    if ($('#CardBadgeIncludeSurround')) { $('#CardBadgeIncludeSurround').checked = Boolean(cfg.cardBadgeIncludeSurround); }
                    if ($('#CardBadgeShowStatus')) { $('#CardBadgeShowStatus').checked = cfg.cardBadgeShowStatus !== false; }
                    renderCardBadgePreview();
                    normalizeAdminHomeRowState(cfg.homeRowOrder, cfg.homeHiddenRows);
                    renderHomeRowsEditor();
                    var hasCustomHomeRows = (Array.isArray(cfg.homeRowOrder) && cfg.homeRowOrder.length > 0)
                        || (Array.isArray(cfg.homeHiddenRows) && cfg.homeHiddenRows.length > 0);
                    var rowsDet = $('#HomeRowsCollapseDetails');
                    if (rowsDet) {
                        rowsDet.open = hasCustomHomeRows;
                    }
                    setPill('HomeRowsCustomPill', hasCustomHomeRows ? 'ok' : '', hasCustomHomeRows ? 'Customized' : 'Default Order');
                    $('#SessionLifetimeDays').value = cfg.sessionLifetimeDays > 0 ? cfg.sessionLifetimeDays : 30;
                    $('#Top10SelectionMode').value = cfg.top10SelectionMode || 'most_played';
                    $('#HeroSelectionMode').value = cfg.heroSelectionMode || 'recent';
                    var heroType = cfg.heroContentType || 'all';
                    var heroRot = (typeof cfg.heroRotationSeconds === 'number' && cfg.heroRotationSeconds >= 0) ? cfg.heroRotationSeconds : 9;
                    var heroSlides = cfg.heroSlideCount > 0 ? cfg.heroSlideCount : 8;
                    $('#HeroContentType').value = heroType;
                    $('#HeroRotationSeconds').value = heroRot;
                    $('#HeroSlideCount').value = heroSlides;
                    selectedHeroLibIds = Array.isArray(cfg.heroLibraryIds) ? cfg.heroLibraryIds.slice() : [];
                    $('#ShowHeroAdvanced').checked = Boolean(heroType !== 'all' || heroRot !== 9 || heroSlides !== 8 || selectedHeroLibIds.length > 0);
                    renderHeroLibraries();

                    $('#ShowLibrariesInNav').checked = cfg.showLibrariesInNav !== false;
                    selectedNavHiddenBuiltIns = Array.isArray(cfg.navHiddenBuiltIns)
                        ? cfg.navHiddenBuiltIns.map(function (x) { return String(x || '').trim().toLowerCase(); })
                        : [];
                    selectedNavLibIds = Array.isArray(cfg.navLibraryIds) ? cfg.navLibraryIds.slice() : [];
                    navLibsTouched = false;
                    navOrderCustomized = Array.isArray(cfg.navOrder) && cfg.navOrder.length > 0;
                    normalizeAdminNavOrder(cfg.navOrder);
                    renderNavBuiltIns();
                    renderNavLibraries();

                    var gClientId = cfg.googleClientId || '';
                    $('#GoogleClientId').value = gClientId;
                    $('#GoogleClientSecret').value = '';
                    secretState.googleSaved = Boolean(cfg.hasGoogleClientSecret);
                    secretState.googleClear = false;
                    $('#ApprovedGoogleEmails').value = (cfg.approvedGoogleAccounts || []).join('\n');
                    $('#GoogleAdvancedDetails').open = !gClientId;

                    $('#EnableCustomOidc').checked = Boolean(cfg.enableCustomOidc);
                    $('#OidcProviderName').value = cfg.oidcProviderName || '';
                    $('#OidcIssuerUrl').value = cfg.oidcIssuerUrl || '';
                    $('#OidcClientId').value = cfg.oidcClientId || '';
                    $('#OidcClientSecret').value = '';
                    secretState.oidcSaved = Boolean(cfg.hasOidcClientSecret);
                    secretState.oidcClear = false;
                    $('#OidcRequireAllowlist').checked = Boolean(cfg.oidcRequireAllowlist);
                    $('#ApprovedOidcUsers').value = (cfg.approvedOidcUsers || []).join('\n');

                    $('#EnableSeerr').checked = Boolean(cfg.enableSeerr);
                    $('#SeerrUrl').value = cfg.seerrUrl || '';
                    $('#SeerrApiKey').value = '';
                    secretState.seerrSaved = Boolean(cfg.hasSeerrApiKey);
                    secretState.seerrClear = false;
                    $('#SeerrAllowKids').checked = Boolean(cfg.seerrAllowKids);
                    $('#SeerrAllowGuests').checked = Boolean(cfg.seerrAllowGuests);
                    $('#AllowSelfSignedSeerrCerts').checked = Boolean(cfg.allowSelfSignedSeerrCerts);
                    renderNavBuiltIns();
                    renderNavOrderPreview();

                    if ($('#EnableWebhookNotifications')) {
                        $('#EnableWebhookNotifications').checked = Boolean(cfg.enableWebhookNotifications);
                    }
                    if ($('#WebhookProvider')) {
                        $('#WebhookProvider').value = cfg.webhookProvider || 'discord';
                    }
                    if ($('#WebhookUrl')) {
                        $('#WebhookUrl').value = cfg.webhookUrl || '';
                    }
                    if ($('#WebhookSecretToken')) {
                        $('#WebhookSecretToken').value = '';
                    }
                    secretState.webhookSaved = Boolean(cfg.hasWebhookSecretToken);
                    secretState.webhookClear = false;
                    secretState.webhookSavedProvider = String(cfg.webhookProvider || 'discord').toLowerCase();
                    secretState.webhookSavedOrigin = webhookSecretOrigin(secretState.webhookSavedProvider, cfg.webhookUrl);
                    if ($('#WebhookSecondaryKey')) {
                        $('#WebhookSecondaryKey').value = cfg.webhookSecondaryKey || '';
                    }
                    if ($('#WebhookAllowSelfSignedCerts')) {
                        $('#WebhookAllowSelfSignedCerts').checked = Boolean(cfg.webhookAllowSelfSignedCerts);
                    }
                    if ($('#WebhookOnSeerrRequest')) {
                        $('#WebhookOnSeerrRequest').checked = cfg.webhookOnSeerrRequest !== false;
                    }
                    if ($('#WebhookOnGuestPassRedeemed')) {
                        $('#WebhookOnGuestPassRedeemed').checked = cfg.webhookOnGuestPassRedeemed !== false;
                    }
                    if ($('#WebhookOnWatchPartyCreated')) {
                        $('#WebhookOnWatchPartyCreated').checked = cfg.webhookOnWatchPartyCreated !== false;
                    }
                    if ($('#WebhookOnNewDeviceLogin')) {
                        $('#WebhookOnNewDeviceLogin').checked = Boolean(cfg.webhookOnNewDeviceLogin);
                    }

                    syncEmptyPasswordRemediationUi(cfg.emptyPasswordProfiles);
                    syncSecretUi();
                    if (typeof loadAdminPasskeys === 'function') {
                        loadAdminPasskeys();
                    }
                    onAuthOrStatusChange();
                }

                function buildGitHubErrorRedirectUrl() {
                    var raw = String(($('#StreamFlixErrorSearchInput') && $('#StreamFlixErrorSearchInput').value) || '').trim().toUpperCase();
                    var m = /\b(SF-[A-Z]+-\d{2,3})\b/.exec(raw);
                    return ApiClient.getUrl('StreamFlix/ErrorDocs' + (m ? ('?code=' + encodeURIComponent(m[1])) : ''));
                }

                $('#StreamFlixOpenGitHubErrorsBtn').addEventListener('click', function () {
                    window.open(buildGitHubErrorRedirectUrl(), '_blank', 'noopener,noreferrer');
                });
                $('#StreamFlixErrorSearchInput').addEventListener('keydown', function (ev) {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        window.open(buildGitHubErrorRedirectUrl(), '_blank', 'noopener,noreferrer');
                    }
                });

                $('#StreamFlixCopyServerDiagBtn').addEventListener('click', function () {
                    streamflixApi('GET', 'Admin/HealthCheck').then(function (res) {
                        var lines = [
                            '### StreamFlix Server Health Report',
                            '- **Version:** `' + ((res && res.version) || '1.0.0.0') + '`',
                            '- **Server ABI:** `' + ((res && res.serverAbi) || 'unknown') + '`',
                            '- **Overall Status:** `' + String((res && res.status) || 'ok').toUpperCase() + '`',
                            '- **Summary:** ' + ((res && res.summary) || ''),
                            ''
                        ];
                        ((res && res.checks) || []).forEach(function (c) {
                            lines.push('- `[' + String(c.status || 'ok').toUpperCase() + ']` `' + (c.code || '') + '` **' + (c.label || '') + ':** ' + (c.detail || ''));
                        });
                        var md = lines.join('\n');
                        copyPlainText(md).then(function (ok) {
                            toast(ok ? 'Copied sanitized server diagnostic summary to clipboard.' : 'Diagnostic summary ready.');
                        });
                    }).catch(function (err) {
                        toast((err && err.message) || 'Could not generate server diagnostic summary.');
                    });
                });

                // Guided 60-Second Setup Wizard (v1.0)
                var wizardModalOpen = false;
                var wizardAutoPrompted = false;
                var wizardStep = 0;
                var wizardState = {
                    brandName: '',
                    accentColor: '#E50914',
                    visualPreset: 'netflix',
                    cardDensity: 'standard',
                    uiScale: 'standard',
                    uiLanguage: 'auto',
                    authMode: 'jellyfin',
                    lanBypass: false,
                    autoProvisionUsers: true,
                    createKidsProfile: false,
                    enableSkipIntro: true,
                    enableWatchTogether: true,
                    enableGuestPasses: true,
                    enableCustomClientApi: true,
                    seerrUrl: ''
                };
