// ==UserScript==
// @name         Super Discord
// @namespace    doreso999-crypto
// @version      1.27.6
// @description  Channel and thread shortcuts with searchable, sortable lists
// @match        https://discord.com/*
// @match        https://ptb.discord.com/*
// @match        https://canary.discord.com/*
// @grant        GM_addStyle
// @grant        unsafeWindow
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/doreso999-crypto/super_discord/main/Discord-Channel-Shortcut-Pro.user.js
// @downloadURL  https://raw.githubusercontent.com/doreso999-crypto/super_discord/main/Discord-Channel-Shortcut-Pro.user.js
// ==/UserScript==

(function () {
    'use strict';
    try {
    const VERSION = '1.27.6';
    const KEY = 'dcsp_v1_data';
    // Remove an older instance before initializing the updated interface.
    document.getElementById('dcsp-root')?.remove();
    document.getElementById('dcsp-panel')?.remove();
    document.getElementById('dcsp-status')?.remove();
    document.getElementById('dcsp-db-status')?.remove();

    let data;
    try { data = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { data = {}; }
    data.channels = Array.isArray(data.channels) ? data.channels : [];
    data.tickety = Array.isArray(data.tickety) ? data.tickety : [];
    data.history = Array.isArray(data.history) ? data.history : [];
    data.statusUpdates = Array.isArray(data.statusUpdates) ? data.statusUpdates : [];
    data.statusKeywords = Array.isArray(data.statusKeywords) ? [...new Set(data.statusKeywords.map(word => String(word || '').trim()).filter(Boolean))] : [];
    data.keywordChannels = Array.isArray(data.keywordChannels) ? data.keywordChannels : [];
    data.keywordMonitorWords = Array.isArray(data.keywordMonitorWords) ? data.keywordMonitorWords : [];
    data.keywordMatches = Array.isArray(data.keywordMatches) ? data.keywordMatches : [];
    // Existing saved status entries predate read tracking; treat them as already read.
    for (const entry of data.statusUpdates) if (typeof entry.read !== 'boolean') entry.read = true;
    data.position = data.position || { left: window.innerWidth - 74, top: window.innerHeight - 74 };

    let localFileHandle = null;
    let externalDatabaseDirty = false;
    let fileWriteQueue = Promise.resolve();
    let databaseReady = Promise.resolve();
    const DB_HANDLE_KEY='database'; const BACKUP_KEY='dcsp_v1_safety_backup'; let lastBackupAt=null;
    let lastBackupAttemptAt=0;
    try { const priorBackup=JSON.parse(localStorage.getItem(BACKUP_KEY)||'null'); if (priorBackup?.createdAt && Number.isFinite(Date.parse(priorBackup.createdAt))) lastBackupAt=priorBackup.createdAt; } catch {}
function createSafetyBackup(reason){try{const snap={createdAt:new Date().toISOString(),reason,data:JSON.parse(JSON.stringify(data))};localStorage.setItem(BACKUP_KEY,JSON.stringify(snap));lastBackupAt=snap.createdAt;return true;}catch(e){console.error(e);return false;}}
function databaseHealth(){const issues=[];for(const k of ['channels','tickety','history','statusUpdates'])if(!Array.isArray(data[k]))issues.push(k+' is not an array');let backupAvailable=false;try{backupAvailable=!!localStorage.getItem(BACKUP_KEY);}catch{}return{issues,backupAvailable,lastBackupAt};}
function restoreSafetyBackup(){let p=null;try{p=JSON.parse(localStorage.getItem(BACKUP_KEY)||'null');}catch{}if(!validDatabase(p?.data)){showToast('No valid safety backup is available.','error');return;}if(!confirm('Restore safety backup from '+p.createdAt+'? Current data will be replaced.'))return;data={...p.data,channels:p.data.channels,tickety:p.data.tickety,history:Array.isArray(p.data.history)?p.data.history:[],statusUpdates:Array.isArray(p.data.statusUpdates)?p.data.statusUpdates:[],position:p.data.position||data.position};applyPosition();save();renderAll();showToast('Safety backup restored.');}
    function openHandleStore() {
        return new Promise((resolve,reject) => {
            const request = indexedDB.open('super-discord-file-handles',1);
            request.onupgradeneeded = () => request.result.createObjectStore('handles');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
    async function storeFileHandle(handle) {
        const db = await openHandleStore();
        await new Promise((resolve,reject) => {
            const tx = db.transaction('handles','readwrite');
            tx.objectStore('handles').put(handle,DB_HANDLE_KEY);
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        db.close();
    }
    async function getStoredFileHandle() {
        const db = await openHandleStore();
        const value = await new Promise((resolve,reject) => {
            const tx = db.transaction('handles','readonly');
            const request = tx.objectStore('handles').get(DB_HANDLE_KEY);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        });
        db.close(); return value;
    }
    const validDatabase = value => !!value && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.channels) && Array.isArray(value.tickety) && (value.history === undefined || Array.isArray(value.history)) && (value.statusUpdates === undefined || Array.isArray(value.statusUpdates));
    const databasePayload = () => ({app:'Super Discord',schemaVersion:1,exportedAt:new Date().toISOString(),data});
    let databaseWriteRevision = 0;
    async function writeExternalDatabase() {
        const handle = localFileHandle;
        if (!handle) { externalDatabaseDirty = true; setDatabaseStatus('disconnected', 'changes saved in browser only'); return false; }
        externalDatabaseDirty = true;
        const revision = ++databaseWriteRevision;
        const snapshot = JSON.stringify(databasePayload(),null,2);
        fileWriteQueue = fileWriteQueue.catch(() => {}).then(async () => {
            const writable = await handle.createWritable();
            try {
                await writable.write(snapshot);
                await writable.close();
            } catch (error) {
                try { await writable.abort(); } catch {}
                throw error;
            }
        });
        try {
            await fileWriteQueue;
            if (revision === databaseWriteRevision) {
                externalDatabaseDirty = false;
                setDatabaseStatus('connected', 'all changes saved');
            }
            return true;
        } catch (error) {
            console.error('[super_discord] local database write failed:',error);
            if (revision === databaseWriteRevision) {
                externalDatabaseDirty = true;
                setDatabaseStatus('failed', 'write error');
                statusMessage('Local file save failed — browser backup retained; reconnect required');
            }
            return false;
        }
    }
    function statusMessage(message) {
        const node = document.getElementById('dcsp-status');
        if (node) node.textContent = message + ' · v' + VERSION;
    }
    let toastTimer = null;
    function showToast(message, type = 'success') {
        let node = document.getElementById('dcsp-toast');
        if (!node) {
            node = document.createElement('div');
            node.id = 'dcsp-toast';
            (document.body || document.documentElement).appendChild(node);
        }
        node.dataset.type = type === 'error' ? 'error' : 'success';
        node.textContent = message;
        node.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => node.classList.remove('visible'), 2600);
    }
    let databaseStatusCheckRunning = false;
    function setDatabaseStatus(state, detail) {
        const nodes = [document.getElementById('dcsp-db-inline')].filter(Boolean);
        const label = state === 'connected' ? 'Connected to local database' :
            (state === 'checking' ? 'CHECKING…' :
            state === 'failed' ? 'SAVE FAILED' :
            'NOT CONNECTED') + (detail ? ' · ' + detail : '');
        for (const node of nodes) {
            node.dataset.state = state;
            node.textContent = label;
        }
    }
    async function monitorDatabasePermission() {
        if (databaseStatusCheckRunning) return;
        databaseStatusCheckRunning = true;
        try {
            if (!localFileHandle) {
                setDatabaseStatus('disconnected');
                return;
            }
            const permission = await localFileHandle.queryPermission({mode:'readwrite'});
            if (permission === 'granted') {
                if (externalDatabaseDirty) {
                    setDatabaseStatus('checking', 'syncing pending changes');
                    await writeExternalDatabase();
                } else {
                    setDatabaseStatus('connected', 'permission active');
                }
            } else {
                setDatabaseStatus('disconnected', externalDatabaseDirty ? 'permission required · changes saved in browser only' : 'permission required');
            }
        } catch (error) {
            setDatabaseStatus('failed', 'file unavailable');
            const button = document.getElementById('dcsp-local-db');
        } finally {
            databaseStatusCheckRunning = false;
        }
    }
    const save = () => {
        updateNotificationIndicators();
        try {
            localStorage.setItem(KEY, JSON.stringify(data));
            const now=Date.now();
            if ((!lastBackupAt || now-Date.parse(lastBackupAt)>30*60*1000) && now-lastBackupAttemptAt>30*60*1000) {
                lastBackupAttemptAt=now;
                createSafetyBackup('automatic-periodic');
            }
        } catch (error) {
            console.error('[super_discord] local cache write failed:',error);
            statusMessage('WARNING: browser backup failed — export your database immediately');
        }
        externalDatabaseDirty = true;
        if (localFileHandle) writeExternalDatabase();
        else setDatabaseStatus('disconnected', 'changes saved in browser only · use Set Save Location to connect');
    };
    async function restoreExternalDatabase() {
        try {
            const handle = await getStoredFileHandle();
            if (!handle) return;
            localFileHandle = handle;
            const permission = await handle.queryPermission({mode:'readwrite'});
            if (permission !== 'granted') {
                setDatabaseStatus('disconnected', 'permission required');
                if (button) button.textContent = 'Reconnect Local DB';
                statusMessage('Local database needs permission — reconnect');
                return;
            }
            const file = await handle.getFile();
            const parsed = file.size ? JSON.parse(await file.text()) : null;
            const imported = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
            if (validDatabase(imported)) {
                data = {...imported,channels:imported.channels,tickety:imported.tickety,history:Array.isArray(imported.history)?imported.history:data.history,statusUpdates:Array.isArray(imported.statusUpdates)?imported.statusUpdates:data.statusUpdates,position:imported.position || data.position};
                applyPosition();
                const button = document.getElementById('dcsp-local-db');
                if (button) button.textContent = 'Local DB Connected';
                setDatabaseStatus('connected', 'permission active');
                statusMessage('Local database loaded');
            } else {
                setDatabaseStatus('failed', 'invalid database file');
                statusMessage('Local database file is invalid — reconnect to repair');
                localFileHandle = null;
            }
        } catch (error) {
            console.warn('[super_discord] could not restore local database:',error);
            localFileHandle = null;
            setDatabaseStatus('disconnected', 'unavailable');
            statusMessage('Local database unavailable — reconnect');
        }
    }
    databaseReady = restoreExternalDatabase();
    const currentRoute = () => {
        const m = location.pathname.match(/^\/channels\/(\d+)\/(\d+)/);
        return m ? { guild: m[1], id: m[2] } : null;
    };
    const discordCreatedAt = id => {
        try { return Number((BigInt(id) >> 22n) + 1420070400000n); } catch { return null; }
    };
    function channelName() {
        // Discord's current thread/channel header uses this heading structure.
        const selectors = [
            'h3[aria-hidden="true"][data-text-variant="heading-xxl/semibold"]',
            '[data-channel-name]',
            'main h1',
            'header h1',
            'section[aria-label] h1'
        ];
        for (const selector of selectors) {
            const el = document.querySelector(selector);
            const n = (el?.getAttribute('data-channel-name') || el?.textContent || '').trim();
            if (n && n.length < 150 && !/^Channel \d+$/.test(n)) return n.replace(/^#\s*/, '');
        }
        return 'Channel ' + (currentRoute()?.id || '');
    }
    const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const relativeAge = timestamp => {
        if (!timestamp) return 'Unknown';
        const ms = Math.max(0, Date.now() - timestamp);
        const days = Math.floor(ms / 86400000);
        if (days >= 365) return Math.floor(days / 365) + 'y ' + Math.floor((days % 365) / 30) + 'mo ago';
        if (days >= 30) return Math.floor(days / 30) + 'mo ' + (days % 30) + 'd ago';
        if (days > 0) return days + 'd ago';
        const hours = Math.floor(ms / 3600000);
        if (hours > 0) return hours + 'h ago';
        const mins = Math.floor(ms / 60000);
        return mins > 0 ? mins + 'm ago' : 'just now';
    };
    const dateLabel = ts => ts ? new Date(ts).toLocaleDateString() : 'Unknown';

    const addStyle = typeof GM_addStyle === 'function' ? GM_addStyle : css => { const style = document.createElement('style'); style.textContent = css; (document.head || document.documentElement).appendChild(style); };
    addStyle(`
        :root{--dcsp-bg:#202127;--dcsp-surface:#262830;--dcsp-raised:#2c2f38;--dcsp-line:#393d48;--dcsp-text:#e7e9ef;--dcsp-muted:#969cab;--dcsp-accent:#7885f5;--dcsp-accent-soft:rgba(120,133,245,.13);--dcsp-danger:#e47d86}
        #dcsp-status{position:fixed;left:12px;top:10px;z-index:999998;padding:5px 8px;border:1px solid rgba(255,255,255,.08);border-radius:6px;background:rgba(28,29,35,.78);color:#aeb3c0;font:10px/1.3 Arial,sans-serif;letter-spacing:.02em;pointer-events:none;user-select:none;backdrop-filter:blur(10px)}
        #dcsp-status:before{content:'';display:inline-block;width:6px;height:6px;margin-right:6px;border-radius:50%;background:#67c995;vertical-align:1px}
        #dcsp-toast{position:fixed;left:50%;bottom:24px;z-index:2147483646;max-width:min(420px,calc(100vw - 32px));padding:11px 16px;border:1px solid rgba(93,190,130,.42);border-radius:8px;background:#183b2a;color:#c8f5d8;font:600 12px/1.4 Arial,sans-serif;box-shadow:0 5px 18px rgba(0,0,0,.24);opacity:0;visibility:hidden;transform:translate(-50%,8px);transition:opacity .16s ease,transform .16s ease,visibility .16s}
        #dcsp-toast[data-type="error"]{border-color:rgba(235,91,101,.5);background:#451f25;color:#ffd1d4}
        #dcsp-toast.visible{opacity:1;visibility:visible;transform:translate(-50%,0)}
        #dcsp-root{position:static;z-index:999999;width:0;height:0}
        #dcsp-toggle{position:fixed;left:0;top:0;z-index:1000001;display:flex;align-items:center;justify-content:center;width:48px;height:48px;margin:0;border:2px solid #f2cf45;border-radius:13px;background:#2463eb;color:#fff;font-size:calc(21px / var(--dcsp-zoom-factor, 1));font-weight:600;cursor:pointer;box-shadow:0 4px 16px rgba(20,83,210,.38),0 0 0 1px rgba(242,207,69,.18);touch-action:none;user-select:none;-webkit-user-select:none;transition:background .18s ease,border-color .18s ease,transform .18s ease,box-shadow .18s ease}
        #dcsp-toggle:hover{background:#3475ff;border-color:#ffe36a;transform:translateY(-1px);box-shadow:0 7px 20px rgba(20,83,210,.48),0 0 0 2px rgba(242,207,69,.12)}
        #dcsp-toggle:active{transform:scale(.96)}
        .dcsp-notification-dot{position:absolute;top:-4px;right:-4px;width:10px;height:10px;border:0;border-radius:50%;background:#ff3b45;box-shadow:none;display:none;pointer-events:none}
        .dcsp-notification-dot.visible{display:block}
        .dcsp-tab .dcsp-notification-dot{top:5px;right:7px;width:8px;height:8px;border:0;box-shadow:none}
        #dcsp-backdrop{position:fixed;inset:0;z-index:999998;background:rgba(0,0,0,.46);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .2s ease,visibility .2s ease;backdrop-filter:blur(1.5px)}
        #dcsp-backdrop.open{opacity:1;visibility:visible;pointer-events:auto}
        #dcsp-panel{position:fixed;display:flex;flex-direction:column;width:min(840px,calc(100vw - 20px));height:min(80vh,calc(100vh - 20px));max-height:calc(100vh - 20px);overflow:hidden;background:var(--dcsp-bg);color:var(--dcsp-text);border:1px solid rgba(255,255,255,.09);border-radius:14px;box-shadow:0 22px 70px rgba(0,0,0,.48);z-index:1000000;box-sizing:border-box;visibility:hidden;opacity:0;pointer-events:none;transform:translateY(9px) scale(.99);transform-origin:top right;transition:opacity .2s ease,transform .24s cubic-bezier(.2,.75,.25,1),visibility .24s}
        #dcsp-panel.open{visibility:visible;opacity:1;pointer-events:auto;transform:translateY(0) scale(1)}
        .dcsp-header{display:flex;align-items:center;justify-content:space-between;flex-shrink:0;padding:17px 20px;background:#23252c;border-bottom:1px solid rgba(255,255,255,.055);font-size:calc(14px / var(--dcsp-zoom-factor, 1));font-weight:650;letter-spacing:.055em}
        .dcsp-header button{border:0;background:transparent;color:var(--dcsp-muted);cursor:pointer;font-size:calc(22px / var(--dcsp-zoom-factor, 1))}
        .dcsp-header-actions{display:flex;align-items:center;gap:8px}
        .dcsp-menu-wrap{position:relative;display:flex;align-items:center}
        .dcsp-menu-toggle{display:flex;align-items:center;justify-content:center;width:36px;height:36px;padding:7px;border:1px solid var(--dcsp-line)!important;border-radius:7px;background:#292c34!important;color:#dce0eb!important;cursor:pointer}
        .dcsp-menu-toggle:hover{background:#363a45!important;border-color:#626a7a!important}
        .dcsp-menu-toggle svg{width:19px;height:19px}
        .dcsp-header-actions-menu{position:absolute;top:calc(100% + 9px);right:0;z-index:20;display:none;flex-direction:column;gap:6px;min-width:180px;padding:9px;border:1px solid #454545;border-radius:9px;background:#292929;box-shadow:0 12px 32px rgba(0,0,0,.48)}
        .dcsp-header-actions-menu.open{display:flex}
        .dcsp-header-actions-menu .dcsp-action{width:100%;text-align:left;white-space:nowrap}
        .dcsp-header-actions .dcsp-action{border:1px solid var(--dcsp-line);border-radius:7px;background:transparent;color:#c5c9d4;font-size:calc(12px / var(--dcsp-zoom-factor, 1));font-weight:550;padding:8px 11px;line-height:1.2;transition:all .18s ease}
        .dcsp-header-actions .dcsp-action:hover{background:var(--dcsp-raised);border-color:#555b6b;color:#fff}
        .dcsp-db-inline-wrap{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 16px;background:#1d1f25;border-bottom:1px solid var(--dcsp-line);font-size:calc(11px / var(--dcsp-zoom-factor, 1))}
        #dcsp-db-inline{min-width:0;color:#d5d8e0;font-weight:650;letter-spacing:.025em}
        #dcsp-db-inline:before{content:'';display:inline-block;width:7px;height:7px;margin-right:8px;border-radius:50%;background:#969cab;vertical-align:0}
        #dcsp-db-inline[data-state="connected"]:before{background:#67c995;box-shadow:0 0 7px rgba(103,201,149,.55)}
        #dcsp-db-inline[data-state="disconnected"]:before{background:#ff5964;box-shadow:0 0 9px rgba(255,70,82,.85)}
        #dcsp-db-inline[data-state="failed"]:before{background:#ff5964;box-shadow:0 0 9px rgba(255,70,82,.85)}
        .dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="disconnected"]),.dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="failed"]){background:#3a171c;border-bottom-color:#a93642;box-shadow:inset 4px 0 0 #ff5964}
        #dcsp-db-inline[data-state="disconnected"],#dcsp-db-inline[data-state="failed"]{color:#ff9aa2;font-weight:800;text-shadow:0 0 10px rgba(255,70,82,.18)}
        .dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="disconnected"]) #dcsp-db-reconnect,.dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="failed"]) #dcsp-db-reconnect{border-color:#d94b58;background:#8f2631;color:#fff;font-weight:750}
        .dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="disconnected"]) #dcsp-db-reconnect:hover,.dcsp-db-inline-wrap:has(#dcsp-db-inline[data-state="failed"]) #dcsp-db-reconnect:hover{background:#b83240}
        #dcsp-db-inline[data-state="checking"]:before{background:#8da6e8}
        #dcsp-db-reconnect{flex-shrink:0;border:1px solid var(--dcsp-line);border-radius:6px;background:#292c34;color:#e7e9ef;padding:5px 9px;font-size:calc(10px / var(--dcsp-zoom-factor, 1));font-weight:600;cursor:pointer}
        #dcsp-db-reconnect:hover{background:#363a45;border-color:#626a7a}
        .dcsp-history-note{color:var(--dcsp-muted);font-size:calc(12px / var(--dcsp-zoom-factor, 1));margin-top:5px}
        .dcsp-tabs{display:flex;gap:7px;padding:12px 16px;background:#1e2027;border-bottom:1px solid var(--dcsp-line)}
        .dcsp-tab{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;flex:1;min-width:0;padding:11px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dcsp-muted);cursor:pointer;font-size:calc(13px / var(--dcsp-zoom-factor, 1));font-weight:600;white-space:nowrap;transition:color .18s ease,background .18s ease,border-color .18s ease}
        .dcsp-tab svg{width:16px;height:16px;flex:0 0 16px;opacity:.78}
        .dcsp-tab:hover{color:#e4e6ed;background:rgba(255,255,255,.045)}
        .dcsp-tab.active{color:#f2f3fa;background:var(--dcsp-accent-soft);border-color:rgba(120,133,245,.24)}
        .dcsp-tab.active svg{opacity:1;color:#aeb7ff}
        .dcsp-tab.active:after{content:none}
        .dcsp-pin-indicator{align-self:center;padding:3px 6px;border-radius:4px;background:rgba(120,133,245,.16);color:#aeb7ff;font-size:9px;font-weight:800}
        .dcsp-search-wrap{position:relative;display:flex;align-items:center;flex:1;min-width:0}
        .dcsp-search-icon{position:absolute;left:12px;width:16px;height:16px;color:#858c9b;pointer-events:none}
        .dcsp-search{width:100%;padding-left:37px!important}
        .dcsp-user-name{display:flex;align-items:center;gap:7px;margin-right:5px;padding:7px 10px;border:1px solid rgba(255,255,255,.07);border-radius:7px;color:#dce0eb;font-size:calc(12px / var(--dcsp-zoom-factor, 1));font-weight:650;letter-spacing:0;white-space:nowrap}
        .dcsp-user-name svg{width:15px;height:15px;color:#9da5b5}
        .dcsp-tab-panel{display:none;flex-direction:column;min-height:0;flex:1}
        .dcsp-tab-panel.active{display:flex}
        .dcsp-toolbar{display:flex;gap:9px;align-items:center;padding:15px 16px;flex-shrink:0}
        .dcsp-search{box-sizing:border-box;min-width:0;flex:1;padding:11px 13px;border:1px solid var(--dcsp-line);border-radius:8px;outline:none;background:#1b1d23;color:var(--dcsp-text);font-size:calc(13px / var(--dcsp-zoom-factor, 1));transition:border-color .18s ease,box-shadow .18s ease}
        .dcsp-search::placeholder{color:#777e8d}
        .dcsp-search:focus,.dcsp-sort:focus{border-color:var(--dcsp-accent);box-shadow:0 0 0 3px rgba(120,133,245,.12)}
        .dcsp-sort{padding:10px 12px;border:1px solid var(--dcsp-line);border-radius:8px;background:#1b1d23;color:#d7dae3;font-size:calc(12px / var(--dcsp-zoom-factor, 1));outline:none;transition:border-color .18s ease,box-shadow .18s ease}
        .dcsp-list{overflow-y:auto;min-height:0;flex:1;padding:0 16px 12px;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#4a4e5b transparent}
        .dcsp-item{display:flex;align-items:center;gap:12px;padding:15px 16px;margin-bottom:8px;border:1px solid transparent;border-radius:9px;background:var(--dcsp-surface);cursor:pointer;min-width:0;transition:background .18s ease,border-color .18s ease,transform .18s ease,box-shadow .18s ease;animation:none}
        .dcsp-item:hover{background:#30343e;border-color:rgba(255,255,255,.075);transform:translateY(-1px)}
        .dcsp-item.dcsp-current{border-color:rgba(120,133,245,.48);background:var(--dcsp-accent-soft);box-shadow:inset 2px 0 0 var(--dcsp-accent)}
        .dcsp-item.dcsp-current:hover{background:rgba(120,133,245,.19)}
        .dcsp-item.dcsp-colored{background:color-mix(in srgb,var(--dcsp-card-color) 68%,#202127);border:1px solid color-mix(in srgb,var(--dcsp-card-color) 82%,#ffffff);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dcsp-card-color) 18%,transparent)}
        .dcsp-item.dcsp-colored .dcsp-name{color:#fff}
        .dcsp-item.dcsp-colored .dcsp-meta{color:rgba(255,255,255,.82)}
        .dcsp-item.dcsp-colored .dcsp-grip{color:rgba(255,255,255,.78)}
        .dcsp-item.dcsp-colored .dcsp-action{background:rgba(0,0,0,.18);border-color:rgba(255,255,255,.24);color:#fff}
        .dcsp-item.dcsp-colored:hover{background:color-mix(in srgb,var(--dcsp-card-color) 78%,#202127)}
        .dcsp-item.dcsp-colored.dcsp-current{box-shadow:inset 0 0 0 2px rgba(255,255,255,.38);border-color:rgba(255,255,255,.72)}
        .dcsp-item.dcsp-tickety-mentioned{background:rgba(220,132,35,.22);border-color:rgba(220,132,35,.48)}
        .dcsp-item.dcsp-tickety-mentioned:hover{background:rgba(220,132,35,.29)}
        .dcsp-item.dcsp-tickety-activity{background:rgba(75,139,203,.22);border-color:rgba(75,139,203,.48)}
        .dcsp-item.dcsp-tickety-activity:hover{background:rgba(75,139,203,.29)}
        .dcsp-item.dcsp-tickety-upload{background:rgba(220,132,35,.22);border-color:rgba(220,132,35,.48)}
        .dcsp-item.dcsp-tickety-upload:hover{background:rgba(220,132,35,.29)}
        .dcsp-upload-badge{display:inline-flex;align-items:center;gap:4px;margin-left:7px;padding:2px 6px;border:1px solid rgba(235,155,65,.42);border-radius:5px;background:rgba(220,132,35,.17);color:#ffc078;font-size:calc(9px / var(--dcsp-zoom-factor, 1));font-weight:750;letter-spacing:.035em;vertical-align:1px}
        .dcsp-upload-meta{margin-top:4px;color:#ffc078;font-size:calc(10px / var(--dcsp-zoom-factor, 1))}
        .dcsp-context-menu .dcsp-color-option{display:flex;align-items:center;gap:9px}
        .dcsp-color-swatch{width:13px;height:13px;border-radius:4px;border:1px solid rgba(255,255,255,.3);flex-shrink:0}
        .dcsp-item.dragging{opacity:.35;transform:scale(.99)}
        .dcsp-item.drag-over{border-color:var(--dcsp-accent);background:var(--dcsp-accent-soft)}
        .dcsp-grip{color:#747b8b;font-size:calc(17px / var(--dcsp-zoom-factor, 1));cursor:grab;user-select:none;flex-shrink:0}
        .dcsp-name-wrap{flex:1;min-width:0}
        .dcsp-name{font-size:calc(13px / var(--dcsp-zoom-factor, 1));font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e5e7ee}
        .dcsp-name.dcsp-stale{display:inline-block;max-width:100%;box-sizing:border-box;padding:3px 7px;border:1px solid rgba(228,125,134,.5);border-radius:6px;color:#f0a4aa}
        .dcsp-stale-warning{margin-top:5px;color:#e99aa1;font-size:calc(11px / var(--dcsp-zoom-factor, 1));font-weight:550}
        .dcsp-meta{display:flex;flex-wrap:wrap;gap:5px 14px;margin-top:5px;color:var(--dcsp-muted);font-size:calc(11px / var(--dcsp-zoom-factor, 1));line-height:1.45}
        .dcsp-actions{display:flex;gap:5px;flex-shrink:0}
        .dcsp-action{border:1px solid var(--dcsp-line);border-radius:7px;padding:7px 9px;background:#22252c;color:#c4c8d2;cursor:pointer;font-size:calc(12px / var(--dcsp-zoom-factor, 1));transition:all .16s ease}
        .dcsp-action:hover{background:#393e4a;border-color:#555c6d;color:#fff}
        .dcsp-remove{color:var(--dcsp-danger)}
        .dcsp-unread{display:inline-flex;align-items:center;gap:5px;margin-left:8px;padding:3px 7px;border-radius:5px;background:rgba(203,75,88,.17);color:#f09aa2;font-size:calc(9px / var(--dcsp-zoom-factor, 1));font-weight:700;letter-spacing:.045em;vertical-align:middle}
        .dcsp-unread:before{content:'';width:5px;height:5px;border-radius:50%;background:#e77c87}.dcsp-unread.dcsp-new-activity{background:rgba(75,139,203,.17);color:#91c5f3}.dcsp-unread.dcsp-new-activity:before{background:#72b5f0}.dcsp-unread:not(.dcsp-new-activity){background:rgba(220,132,35,.17);color:#ffc078}.dcsp-unread:not(.dcsp-new-activity):before{background:#e99a3e}
        .dcsp-context-menu{position:fixed;z-index:2147483646;min-width:170px;padding:5px;background:#242730;border:1px solid var(--dcsp-line);border-radius:9px;box-shadow:0 12px 34px rgba(0,0,0,.42);box-sizing:border-box;animation:dcsp-menu-in .13s ease both}
        .dcsp-context-menu:before{content:'';position:absolute;top:var(--dcsp-arrow-y,20px);width:0;height:0;border-top:8px solid transparent;border-bottom:8px solid transparent}
        .dcsp-context-menu[data-side='right']:before{left:-9px;border-right:9px solid var(--dcsp-line)}
        .dcsp-context-menu[data-side='left']:before{right:-9px;border-left:9px solid var(--dcsp-line)}
        .dcsp-context-menu button{display:block;width:100%;padding:9px 11px;border:0;border-radius:6px;background:transparent;color:#e5e7ee;text-align:left;font:12px Arial,sans-serif;cursor:pointer;transition:background .15s ease,color .15s ease}
        .dcsp-context-menu button:hover{background:rgba(255,255,255,.07);color:#fff}
        .dcsp-add{flex-shrink:0;margin:8px 16px 15px;padding:11px 13px;border:1px solid rgba(120,133,245,.35);border-radius:8px;background:var(--dcsp-accent-soft);color:#c4caff;cursor:pointer;font-size:calc(12px / var(--dcsp-zoom-factor, 1));font-weight:600;transition:background .18s ease,border-color .18s ease,transform .18s ease}
        .dcsp-add:hover{background:rgba(120,133,245,.22);border-color:rgba(120,133,245,.65);transform:translateY(-1px)}
        .dcsp-empty{padding:34px 12px;text-align:center;color:var(--dcsp-muted);font-size:calc(13px / var(--dcsp-zoom-factor, 1));line-height:1.6}
        .dcsp-status-card{color:var(--dcsp-text)!important;border-radius:9px!important;padding:18px 20px!important;margin-bottom:10px!important}
        .dcsp-status-card .dcsp-status-client{color:#f0f1f5!important;font-size:calc(19px / var(--dcsp-zoom-factor, 1))!important;font-weight:750!important}
        .dcsp-status-heading{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
        .dcsp-status-card .dcsp-status-message{color:#d7dae3!important;font-size:calc(15px / var(--dcsp-zoom-factor, 1))!important;line-height:1.55!important;margin-top:8px}
        .dcsp-status-card .dcsp-status-card-date,.dcsp-status-card .dcsp-status-card-details{color:#aeb4c1!important;font-size:calc(13px / var(--dcsp-zoom-factor, 1))!important}
        .dcsp-status-card .dcsp-status-card-date{padding:0!important;border:0!important;background:transparent!important;font-weight:700!important}
        .dcsp-status-card .dcsp-status-kind{font-size:calc(12px / var(--dcsp-zoom-factor, 1))!important}
        .dcsp-status-card.dcsp-status-unread{background:#3a3f49!important}
        .dcsp-status-card.dcsp-status-unread:hover{background:#3a3f49!important}
        .dcsp-status-mark-read{flex:0 0 auto;padding:8px 10px;border:1px solid rgba(150,156,171,.28);border-radius:7px;background:transparent;color:var(--dcsp-muted);font-size:calc(11px / var(--dcsp-zoom-factor, 1));cursor:pointer}
        .dcsp-status-mark-read:hover{background:rgba(255,255,255,.06);color:#e7e9ef}
        .dcsp-search-highlight{background:rgba(255,210,90,.28);color:#ffe29a;border-radius:2px;padding:0 1px;font-weight:750}
        .dcsp-status-day-divider{display:flex;align-items:center;gap:12px;margin:20px 0 12px;color:#cbd5e1;font-size:calc(14px / var(--dcsp-zoom-factor, 1));font-weight:800;letter-spacing:.08em;white-space:nowrap}
        .dcsp-status-day-divider:before,.dcsp-status-day-divider:after{content:"";height:1px;background:rgba(148,163,184,.42);flex:1;min-width:12px}
        .dcsp-status-day-divider span{padding:5px 10px;border:1px solid rgba(148,163,184,.3);border-radius:5px;background:rgba(148,163,184,.1)}
        .dcsp-status-load-more{display:block;width:100%;margin:14px 0 8px;padding:12px 4px;color:#9da4b2;text-align:center;font-size:calc(12px / var(--dcsp-zoom-factor, 1));font-weight:500}
        .dcsp-status-kind{display:inline-flex;align-items:center;margin-right:8px;padding:4px 9px;border-radius:5px;font-size:calc(11px / var(--dcsp-zoom-factor, 1));font-weight:800;letter-spacing:.05em}
        .dcsp-status-kind.continued{background:rgba(75,139,203,.2);color:#9bcafa}
        .dcsp-status-kind.paused{background:rgba(220,160,55,.2);color:#ffd08a}
        .dcsp-status-kind.stopped{background:rgba(220,85,95,.2);color:#ffabb1}
        .dcsp-status-message{margin-top:7px;color:#e0e3ea;font-size:calc(14px / var(--dcsp-zoom-factor, 1));line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
        .dcsp-status-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-top:8px;font-size:calc(11px / var(--dcsp-zoom-factor, 1));line-height:1.5}.dcsp-status-card-date{display:inline-flex;align-items:center;padding:4px 9px;border:1px solid rgba(120,133,245,.55);border-radius:5px;background:rgba(120,133,245,.19);color:#d8dcff;font-size:calc(12px / var(--dcsp-zoom-factor, 1));font-weight:800;letter-spacing:.025em}.dcsp-status-card-details{color:#c0c5d1;font-size:calc(12px / var(--dcsp-zoom-factor, 1))}
        .dcsp-status-toolbar{flex-wrap:wrap;gap:7px}.dcsp-status-toolbar .dcsp-search{flex:1 1 210px}.dcsp-status-toolbar .dcsp-sort{flex:0 1 auto}.dcsp-date-filter{min-width:135px;color-scheme:dark}.dcsp-status-client{font-size:calc(14px / var(--dcsp-zoom-factor, 1));font-weight:700;color:#f0f1f4;overflow-wrap:anywhere}.dcsp-status-sender{margin-top:3px;color:var(--dcsp-muted);font-size:calc(10px / var(--dcsp-zoom-factor, 1))}.dcsp-status-toolbar .dcsp-date-filter{width:145px}
                @keyframes dcsp-menu-in{from{opacity:0;transform:translateY(4px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
        @media(max-width:600px){.dcsp-toolbar{flex-wrap:wrap}.dcsp-sort{width:100%}.dcsp-item{align-items:flex-start;flex-wrap:wrap}.dcsp-actions{margin-left:28px}.dcsp-header{padding:13px 14px}.dcsp-header-actions{gap:5px}.dcsp-header-actions .dcsp-action{padding:7px 8px;font-size:calc(11px / var(--dcsp-zoom-factor, 1))}}
        @media(prefers-reduced-motion:reduce){#dcsp-panel,.dcsp-item,.dcsp-tab,.dcsp-action,.dcsp-add,#dcsp-toggle,.dcsp-context-menu{animation:none!important;transition:none!important}}
        /* Simplified, low-contrast interface */
        #dcsp-panel{background:#242424;border:1px solid #454545;border-radius:10px;box-shadow:0 16px 44px rgba(0,0,0,.42)}
        .dcsp-header{padding:14px 17px;background:#171a22;border-bottom:1px solid #343a48;box-shadow:0 3px 12px rgba(0,0,0,.22);letter-spacing:.025em;font-weight:600}
        .dcsp-tabs{gap:3px;padding:9px 12px 0;background:#242424;border-bottom:1px solid #393939}
        .dcsp-tab{border-radius:5px 5px 0 0;font-weight:550;padding-top:10px;padding-bottom:12px}
        .dcsp-tab.active{background:rgba(255,255,255,.06);color:#f0f0f0}
        .dcsp-tab.active:after{background:#8b9bb4}
        .dcsp-item{padding:11px 12px;border-radius:7px;background:#2b2b2b;border:1px solid #373737}
        .dcsp-item:hover{background:#323232;border-color:#505050;transform:none}
        .dcsp-item.dcsp-current{border-color:#65758c;background:rgba(101,117,140,.13);box-shadow:inset 2px 0 0 #8798b0}
        .dcsp-search,.dcsp-sort{border-radius:6px;background:#202020;border-color:#414141}
        .dcsp-add{border-radius:6px;background:#30343a;border-color:#50545b;color:#e0e0e0}
        .dcsp-add:hover{background:#383d44;border-color:#656b75;transform:none}
        #dcsp-toggle{box-shadow:0 3px 12px rgba(0,0,0,.32);border-radius:11px;transition:transform .16s ease,box-shadow .16s ease,background .16s ease}
        #dcsp-toggle:hover{box-shadow:0 5px 16px rgba(0,0,0,.38)}
        .dcsp-header-actions .dcsp-action{border-radius:6px;padding:7px 10px}
        .dcsp-add{margin:10px 12px 12px;padding:11px;border-radius:7px}
        .dcsp-notification-dot{border:0;box-shadow:none}

        /* Expanded workspace: 5% breathing room around the panel and larger typography. */
        #dcsp-panel{border-radius:12px}
        .dcsp-header{padding:19px 24px;font-size:calc(17px / var(--dcsp-zoom-factor, 1))}
        .dcsp-header-actions .dcsp-action{font-size:calc(14px / var(--dcsp-zoom-factor, 1));padding:10px 13px}
        .dcsp-db-inline-wrap{padding:11px 20px;font-size:calc(13px / var(--dcsp-zoom-factor, 1))}
        #dcsp-db-inline{font-size:calc(13px / var(--dcsp-zoom-factor, 1))}
        #dcsp-db-reconnect{font-size:calc(12px / var(--dcsp-zoom-factor, 1));padding:7px 11px}
        .dcsp-tabs{gap:7px;padding:16px 20px 0}
        .dcsp-tab{font-size:calc(16px / var(--dcsp-zoom-factor, 1));padding:14px 15px 16px}
        .dcsp-toolbar{gap:11px;padding:18px 20px}
        .dcsp-search,.dcsp-sort{font-size:calc(15px / var(--dcsp-zoom-factor, 1));padding:13px 15px}
        .dcsp-list{padding:0 20px 18px}
        /* Readability pass: apply larger, legible typography to every shortcut card. */
        .dcsp-item{gap:17px;padding:20px 21px;margin-bottom:12px;min-height:76px}
        .dcsp-name{font-size:calc(19px / var(--dcsp-zoom-factor, 1));line-height:1.4;white-space:normal;overflow-wrap:anywhere}
        .dcsp-meta{font-size:calc(15px / var(--dcsp-zoom-factor, 1));line-height:1.6;gap:7px 16px;margin-top:8px}
        .dcsp-stale-warning{font-size:calc(14px / var(--dcsp-zoom-factor, 1));line-height:1.5}
        .dcsp-upload-badge{font-size:calc(12px / var(--dcsp-zoom-factor, 1));padding:3px 8px}
        .dcsp-upload-meta{font-size:calc(13px / var(--dcsp-zoom-factor, 1));line-height:1.5}
        .dcsp-grip{font-size:calc(20px / var(--dcsp-zoom-factor, 1))}
        .dcsp-action{font-size:calc(14px / var(--dcsp-zoom-factor, 1));padding:9px 11px}
        .dcsp-unread{font-size:calc(12px / var(--dcsp-zoom-factor, 1));padding:4px 8px}
        .dcsp-status-client{font-size:calc(20px / var(--dcsp-zoom-factor, 1));line-height:1.4}
        .dcsp-status-sender{font-size:calc(14px / var(--dcsp-zoom-factor, 1))}
        .dcsp-status-message{font-size:calc(16px / var(--dcsp-zoom-factor, 1));line-height:1.65}
        .dcsp-status-meta{font-size:calc(14px / var(--dcsp-zoom-factor, 1));line-height:1.6}
        .dcsp-status-kind{font-size:calc(14px / var(--dcsp-zoom-factor, 1));padding:6px 10px}
        .dcsp-status-card-date{font-size:calc(14px / var(--dcsp-zoom-factor, 1));padding:5px 10px}
        .dcsp-status-card-details{font-size:calc(14px / var(--dcsp-zoom-factor, 1))}
        .dcsp-empty{font-size:calc(15px / var(--dcsp-zoom-factor, 1));padding:24px}
        .dcsp-add{font-size:calc(15px / var(--dcsp-zoom-factor, 1));padding:14px;margin:12px 20px 18px}
        @media(max-width:700px){
            .dcsp-header{align-items:flex-start;gap:12px;flex-wrap:wrap}
            .dcsp-header-actions{flex-wrap:wrap}
            .dcsp-tabs{padding-left:10px;padding-right:10px;gap:2px}
            .dcsp-tab{font-size:calc(11px / var(--dcsp-zoom-factor, 1));padding:10px 5px;gap:5px}
            .dcsp-tab svg{width:14px;height:14px;flex-basis:14px}
            .dcsp-header-actions{gap:5px}
            .dcsp-header-actions .dcsp-action{padding:7px 8px;font-size:calc(10px / var(--dcsp-zoom-factor, 1))}
            .dcsp-toolbar{padding:12px;gap:8px}
            .dcsp-list{padding-left:12px;padding-right:12px}
        }
    `);

    const root = document.createElement('div');
    root.id = 'dcsp-root';
    root.innerHTML = `
      <div id="dcsp-panel">
        <div class="dcsp-header"><span>SUPER DISCORD SHORTCUTS · v${VERSION}</span><div class="dcsp-header-actions"><span class="dcsp-user-name" id="dcsp-user-name" title="Discord account"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/></svg><span id="dcsp-user-name-text">Discord User</span></span><div class="dcsp-menu-wrap"><button type="button" class="dcsp-menu-toggle" id="dcsp-menu-toggle" aria-label="Open database menu" aria-expanded="false" title="Database options"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button><div class="dcsp-header-actions-menu" id="dcsp-header-actions-menu"><button type="button" class="dcsp-action" id="dcsp-settings">Settings · Word Adder</button><button type="button" class="dcsp-action" id="dcsp-load-db">Load Database</button><button type="button" class="dcsp-action" id="dcsp-db-reconnect" title="Reconnect the saved database file">Reconnect</button><button type="button" class="dcsp-action" id="dcsp-set-location" title="Choose a JSON file or a folder for automatic database saving">Set Save Location</button><button type="button" class="dcsp-action" id="dcsp-export">Export DB</button><button type="button" class="dcsp-action" id="dcsp-import">Import DB</button><button type="button" class="dcsp-action" id="dcsp-restore-backup">Restore Safety Backup</button><button type="button" class="dcsp-action" id="dcsp-db-health">Database Health</button><input id="dcsp-import-file" type="file" accept="application/json,.json" hidden></div></div></div></div>
        <div class="dcsp-db-inline-wrap"><span id="dcsp-db-inline" data-state="checking">CHECKING…</span></div>
        <div class="dcsp-tabs" role="tablist">
          <button class="dcsp-tab active" id="dcsp-tab-channels" role="tab" aria-selected="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16"/></svg><span>Channels</span></button>
          <button class="dcsp-tab" id="dcsp-tab-tickety" role="tab" aria-selected="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h5"/></svg><span>Tickety</span><span class="dcsp-notification-dot" id="dcsp-tickety-notification" aria-label="Unread activity or mention"></span></button>
          <button class="dcsp-tab" id="dcsp-tab-history" role="tab" aria-selected="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg><span>History</span></button>
          <button class="dcsp-tab" id="dcsp-tab-status" role="tab" aria-selected="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l2.5-7 4.5 14 2.5-7H21"/></svg><span>Client Status</span></button><button class="dcsp-tab" id="dcsp-tab-activity" role="tab" aria-selected="false"><span>Activity</span><span class="dcsp-notification-dot" id="dcsp-activity-notification"></span></button><button class="dcsp-tab" id="dcsp-tab-monitor" role="tab" aria-selected="false"><span>Keyword Monitor</span></button>
        </div>
        <section class="dcsp-tab-panel active" id="dcsp-channels-panel" role="tabpanel">
          <div class="dcsp-toolbar"><div class="dcsp-search-wrap"><svg class="dcsp-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input class="dcsp-search" id="dcsp-search-channels" placeholder="Search" autocomplete="off"></div><select class="dcsp-sort" id="dcsp-sort-channels"><option value="manual">Manual order</option><option value="newest">Newest created</option><option value="oldest">Oldest created</option><option value="az">Alphabetical A–Z</option><option value="za">Alphabetical Z–A</option></select></div>
          <div class="dcsp-list" id="dcsp-list-channels"></div>
          <button class="dcsp-add" id="dcsp-add-channels">+ Add Current Channel / Thread</button>
        </section>
        <section class="dcsp-tab-panel" id="dcsp-tickety-panel" role="tabpanel">
          <div class="dcsp-toolbar"><div class="dcsp-search-wrap"><svg class="dcsp-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input class="dcsp-search" id="dcsp-search-tickety" placeholder="Search" autocomplete="off"></div><select class="dcsp-sort" id="dcsp-sort-tickety"><option value="manual">Manual order</option><option value="newest">Newest created</option><option value="oldest">Oldest created</option><option value="az">Alphabetical A–Z</option><option value="za">Alphabetical Z–A</option></select></div>
          <div class="dcsp-list" id="dcsp-list-tickety"></div>
          <button class="dcsp-add" id="dcsp-add-tickety">+ Add Current Channel / Thread</button>
        </section>
        <section class="dcsp-tab-panel" id="dcsp-history-panel" role="tabpanel">
          <div class="dcsp-toolbar"><div class="dcsp-search-wrap"><svg class="dcsp-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input class="dcsp-search" id="dcsp-search-history" placeholder="Search" autocomplete="off"></div><select class="dcsp-sort" id="dcsp-sort-history"><option value="manual">Newest closed</option><option value="oldest">Oldest closed</option><option value="az">Alphabetical A–Z</option><option value="za">Alphabetical Z–A</option></select></div>
          <div class="dcsp-list" id="dcsp-list-history"></div>
        </section>
        <section class="dcsp-tab-panel" id="dcsp-status-panel" role="tabpanel">
          <div class="dcsp-toolbar dcsp-status-toolbar"><div class="dcsp-search-wrap"><svg class="dcsp-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input class="dcsp-search" id="dcsp-search-status" placeholder="Search" autocomplete="off"></div><select class="dcsp-sort" id="dcsp-status-order" aria-label="Sort"><option value="newest">Sort</option><option value="oldest">Oldest first</option><option value="relevant">Most relevant</option></select><select class="dcsp-sort" id="dcsp-sort-status" aria-label="Filter"><option value="all">Filter</option><option value="paused">Pause</option><option value="stopped">Stop</option><option value="continued">Continue</option></select><input class="dcsp-sort dcsp-date-filter" id="dcsp-status-date" type="date" aria-label="Date" title="Date"><button type="button" class="dcsp-status-mark-read" id="dcsp-status-mark-read">Mark all as read</button></div>
          <div class="dcsp-list" id="dcsp-list-status"></div>
        </section>
        <section class="dcsp-tab-panel" id="dcsp-activity-panel" role="tabpanel"><div class="dcsp-toolbar"><select class="dcsp-sort" id="dcsp-activity-filter"><option value="all">All activity</option><option value="unread">Unread</option><option value="mentions">Mentions</option><option value="files">New files</option></select><button type="button" class="dcsp-action" id="dcsp-activity-mark-all">Mark all handled</button></div><div class="dcsp-list" id="dcsp-list-activity"></div></section>
         <section class="dcsp-tab-panel" id="dcsp-monitor-panel" role="tabpanel"><div class="dcsp-toolbar"><input class="dcsp-search" id="dcsp-monitor-channel-name" readonly placeholder="Open a channel to add it"><button class="dcsp-action" id="dcsp-monitor-add-channel">+ Add current channel</button></div><div class="dcsp-list" id="dcsp-monitor-channels"></div><div class="dcsp-toolbar"><input class="dcsp-search" id="dcsp-monitor-word" placeholder="Word or phrase"><button class="dcsp-action" id="dcsp-monitor-add-word">Add word</button><button class="dcsp-action" id="dcsp-monitor-clear">Clear matches</button></div><div class="dcsp-toolbar" id="dcsp-monitor-count"></div><div class="dcsp-list" id="dcsp-list-monitor"></div></section>
      </div>
      <button id="dcsp-toggle" title="Channel Shortcuts"><span id="dcsp-toggle-label">#</span><span class="dcsp-notification-dot" id="dcsp-floating-notification" aria-label="Unread activity or mention"></span></button>`;
    const backdrop = document.createElement('div');
    backdrop.id = 'dcsp-backdrop';
    backdrop.setAttribute('aria-hidden','true');
    document.body.appendChild(backdrop);
    document.body.appendChild(root);
    const launcherButton = root.querySelector('#dcsp-toggle');
    launcherButton.setAttribute('aria-label','Open Super Discord');
    const status = document.createElement('div');
    status.id = 'dcsp-status'; status.textContent = 'super_discord is running · v' + VERSION;
    document.body.appendChild(status);
    monitorDatabasePermission();
    setInterval(monitorDatabasePermission, 5000);

    // Discord is a single-page app and may replace its page containers.
    // Keep the floating launcher and running indicator mounted across rerenders.
    const mountObserver = new MutationObserver(() => {
        if (!document.body) return;
        if (!backdrop.isConnected) document.body.appendChild(backdrop);
        if (!root.isConnected) document.body.appendChild(root);
        if (!status.isConnected) document.body.appendChild(status);
    });
    mountObserver.observe(document.documentElement, {subtree:true, childList:true});

    const panel = root.querySelector('#dcsp-panel');
    const toggle = root.querySelector('#dcsp-toggle');
    const menuToggle = root.querySelector('#dcsp-menu-toggle');
    const headerMenu = root.querySelector('#dcsp-header-actions-menu');
    const settingsButton = root.querySelector('#dcsp-settings');
    let settingsOverlay = null;
    function openWordSettings() {
        data.statusKeywords = Array.isArray(data.statusKeywords) ? data.statusKeywords : [];
        if (settingsOverlay) settingsOverlay.remove();
        settingsOverlay = document.createElement('div');
        settingsOverlay.id = 'dcsp-word-settings';
        settingsOverlay.style.cssText = 'position:absolute;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;padding:22px;background:rgba(0,0,0,.72);';
        const card = document.createElement('div');
        card.style.cssText = 'width:min(480px,100%);max-height:85%;overflow:auto;padding:22px;border:1px solid #454b59;border-radius:12px;background:#252831;color:#e7e9ef;box-sizing:border-box;';
        const title = document.createElement('div'); title.textContent = 'Status Word Adder';
        title.style.cssText = 'font-size:19px;font-weight:700;margin-bottom:8px;';
        const help = document.createElement('p');
        help.textContent = 'Add words or phrases that should trigger a Client Status capture. Matching ignores capitalization and checks whole words or phrases. STOP, PAUSE, and CONTINUE remain built in.';
        help.style.cssText = 'color:#aeb4c2;font-size:13px;line-height:1.55;margin:0 0 16px;';
        const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-bottom:16px;';
        const input = document.createElement('input'); input.type='text'; input.placeholder='Enter a word or phrase'; input.maxLength=80;
        input.style.cssText = 'flex:1;min-width:0;padding:12px;border:1px solid #454b59;border-radius:7px;background:#1b1e25;color:#fff;font-size:14px;';
        const add = document.createElement('button'); add.type='button'; add.textContent='Add';
        add.style.cssText = 'padding:0 17px;border:1px solid #6876df;border-radius:7px;background:#5868d8;color:#fff;font-weight:650;cursor:pointer;';
        row.append(input,add);
        const list = document.createElement('div'); list.style.cssText='display:flex;flex-direction:column;gap:8px;';
        const footer = document.createElement('div'); footer.style.cssText='display:flex;justify-content:flex-end;margin-top:20px;';
        const close = document.createElement('button'); close.type='button'; close.textContent='Done';
        close.style.cssText='padding:10px 18px;border:1px solid #454b59;border-radius:7px;background:#30343e;color:#e7e9ef;cursor:pointer;';
        footer.appendChild(close);
        const renderWords = () => {
            list.replaceChildren();
            if (!data.statusKeywords.length) { const empty=document.createElement('div'); empty.textContent='No custom words added yet.'; empty.style.cssText='padding:12px;color:#969cab;font-size:13px;'; list.appendChild(empty); return; }
            data.statusKeywords.forEach(word => {
                const item=document.createElement('div'); item.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid #393e49;border-radius:7px;background:#2b2f39;';
                const label=document.createElement('span'); label.textContent=word; label.style.cssText='overflow-wrap:anywhere;font-size:14px;';
                const remove=document.createElement('button'); remove.type='button'; remove.textContent='Remove'; remove.style.cssText='flex-shrink:0;border:1px solid #6b4148;border-radius:6px;background:transparent;color:#f09aa2;padding:6px 9px;cursor:pointer;';
                remove.addEventListener('click',()=>{data.statusKeywords=data.statusKeywords.filter(value=>value!==word);save();renderWords();});
                item.append(label,remove); list.appendChild(item);
            });
        };
        const addWord=()=>{
            const word=input.value.trim(); if(!word)return;
            if(data.statusKeywords.some(value=>value.toLowerCase()===word.toLowerCase())){showToast('That word or phrase is already in the list.','error');return;}
            data.statusKeywords.push(word); data.statusKeywords.sort((a,b)=>a.localeCompare(b)); input.value=''; save(); renderWords();
        };
        add.addEventListener('click',addWord);
        input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();addWord();}});
        const closeSettings=()=>{settingsOverlay?.remove();settingsOverlay=null;};
        close.addEventListener('click',closeSettings);
        settingsOverlay.addEventListener('click',event=>{if(event.target===settingsOverlay)closeSettings();});
        card.append(title,help,row,list,footer); settingsOverlay.appendChild(card); panel.appendChild(settingsOverlay);
        renderWords(); input.focus();
    }
    settingsButton.addEventListener('click',openWordSettings);
    const closeHeaderMenu = () => {
        headerMenu.classList.remove('open');
        menuToggle.setAttribute('aria-expanded','false');
    };
    menuToggle.addEventListener('click', event => {
        event.stopPropagation();
        const opening = !headerMenu.classList.contains('open');
        headerMenu.classList.toggle('open', opening);
        menuToggle.setAttribute('aria-expanded', String(opening));
    });
    headerMenu.addEventListener('click', event => {
        if (event.target.closest('.dcsp-action')) closeHeaderMenu();
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('.dcsp-menu-wrap')) closeHeaderMenu();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeHeaderMenu();
    });
    let fixedFontScaleLastRatio = 0;
    function updateFixedFontScale() {
        // Chromium may report the pre-zoom devicePixelRatio while a userscript
        // is first injected. Re-read it after layout and keep it synchronized.
        const ratio = Math.max(0.5, Math.min(4, Number(window.devicePixelRatio) || 1));
        if (Math.abs(ratio - fixedFontScaleLastRatio) > 0.001) {
            fixedFontScaleLastRatio = ratio;
            document.documentElement.style.setProperty('--dcsp-zoom-factor', String(ratio));
            root.style.setProperty('--dcsp-zoom-factor', String(ratio));
        }
    }
    updateFixedFontScale();
    requestAnimationFrame(() => requestAnimationFrame(updateFixedFontScale));
    window.addEventListener('resize', updateFixedFontScale, {passive:true});
    window.visualViewport?.addEventListener('resize', updateFixedFontScale, {passive:true});
    // Catch zoom changes that occur during initial page/script startup without
    // requiring the user to switch to 100% and back.
    const fixedFontScaleMonitor = window.setInterval(updateFixedFontScale, 300);
    function getDiscordDisplayName() {
        const nameNode = document.querySelector('[class*="nameTag"] [data-text-variant="body-md/medium"]');
        return (nameNode?.textContent || '').trim();
    }
    function getDatabaseFileName() {
        const rawName = getDiscordDisplayName() || 'Discord-User';
        const safeName = rawName.replace(/[<>:"/\\|?*\\x00-\\x1F]/g,'').replace(/[. ]+$/,'').trim().slice(0,64) || 'Discord-User';
        return safeName + '-super-discord.json';
    }
    function updateDiscordProfileName() {
        const name = getDiscordDisplayName();
        const target = root.querySelector('#dcsp-user-name-text');
        if (target && name && target.textContent !== name) target.textContent = name;
    }
    updateDiscordProfileName();
    const profileObserver = new MutationObserver(updateDiscordProfileName);
    profileObserver.observe(document.body,{subtree:true,childList:true,characterData:true});
    let activeTab = 'channels';
    const refs = {};
    refs.activity={button:root.querySelector('#dcsp-tab-activity'),section:root.querySelector('#dcsp-activity-panel')};
    refs.monitor={button:root.querySelector('#dcsp-tab-monitor'),section:root.querySelector('#dcsp-monitor-panel')};
    function updateNotificationIndicators() {
        const hasNotifications = ['channels','tickety'].some(tab =>
            data[tab].some(entry => !!(entry.mentioned || entry.unread || entry.activity))
        );
        const hasTicketyNotifications = data.tickety.some(entry => !!(entry.mentioned || entry.unread || entry.activity));
        const floatingDot = root.querySelector('#dcsp-floating-notification');
        const ticketyDot = root.querySelector('#dcsp-tickety-notification'); const activityDot=root.querySelector('#dcsp-activity-notification');
        if (floatingDot) floatingDot.classList.toggle('visible', hasNotifications);
        if (ticketyDot) ticketyDot.classList.toggle('visible', hasTicketyNotifications); if(activityDot)activityDot.classList.toggle('visible',hasNotifications||data.tickety.some(e=>e.uploadActivity));
    }
    updateNotificationIndicators();
    for (const tab of ['channels','tickety','history','status']) {
        refs[tab] = {
            search: root.querySelector('#dcsp-search-' + tab),
            sort: root.querySelector('#dcsp-sort-' + tab),
            list: root.querySelector('#dcsp-list-' + tab),
            add: root.querySelector('#dcsp-add-' + tab),
            button: root.querySelector('#dcsp-tab-' + tab),
            section: root.querySelector('#dcsp-' + tab + '-panel')
        };
    }
    refs.activity.filter=root.querySelector('#dcsp-activity-filter'); refs.activity.list=root.querySelector('#dcsp-list-activity'); refs.activity.filter.addEventListener('change',renderActivity);
    refs.monitor.channels=root.querySelector('#dcsp-monitor-channels');refs.monitor.list=root.querySelector('#dcsp-list-monitor');refs.monitor.channelName=root.querySelector('#dcsp-monitor-channel-name');refs.monitor.word=root.querySelector('#dcsp-monitor-word');refs.monitor.count=root.querySelector('#dcsp-monitor-count');refs.monitor.addChannel=root.querySelector('#dcsp-monitor-add-channel');refs.monitor.addWord=root.querySelector('#dcsp-monitor-add-word');refs.monitor.clear=root.querySelector('#dcsp-monitor-clear');
    refs.monitor.addChannel.addEventListener('click',addKeywordMonitorChannel);refs.monitor.addWord.addEventListener('click',addKeywordMonitorWord);refs.monitor.word.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addKeywordMonitorWord();}});refs.monitor.clear.addEventListener('click',()=>{if(confirm('Clear all keyword matches?')){data.keywordMatches=[];save();renderKeywordMonitor();}});
    refs.status.order = root.querySelector('#dcsp-status-order');
    refs.status.date = root.querySelector('#dcsp-status-date');
    refs.status.markRead = root.querySelector('#dcsp-status-mark-read');
    refs.status.order.addEventListener('change', () => { statusVisibleLimit=20; renderStatus(); });
    refs.status.date.addEventListener('change', () => { statusVisibleLimit=20; renderStatus(); });
    refs.status.markRead.addEventListener('click', () => {
        let changed = false;
        for (const entry of data.statusUpdates) {
            if (!entry.read) { entry.read = true; changed = true; }
        }
        if (changed) save();
        renderStatus();
    });
    let statusScrollLoading = false;
    refs.status.list.addEventListener('scroll', () => {
        const node=refs.status.list;
        if(statusScrollLoading || statusVisibleLimit>=data.statusUpdates.length) return;
        if(node.scrollTop+node.clientHeight<node.scrollHeight-90) return;
        statusScrollLoading=true;
        statusVisibleLimit+=10;
        renderStatus();
        requestAnimationFrame(()=>{statusScrollLoading=false;});
    });
    function activateTab(tab) {
        activeTab = tab;
        for (const name of ['channels','tickety','history','status','activity','monitor']) {
            refs[name].button.classList.toggle('active', name === tab);
            refs[name].button.setAttribute('aria-selected', String(name === tab));
            refs[name].section.classList.toggle('active', name === tab);
        }
        requestAnimationFrame(positionPanel);
    }
    refs.channels.button.addEventListener('click', () => activateTab('channels'));
    refs.tickety.button.addEventListener('click', () => activateTab('tickety'));
    refs.history.button.addEventListener('click', () => activateTab('history'));
    refs.status.button.addEventListener('click', () => activateTab('status')); refs.activity.button.addEventListener('click',()=>activateTab('activity')); refs.monitor.button.addEventListener('click',()=>activateTab('monitor'));

    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    // Read thread ownership from Discord's own Flux stores; never infer it from message authors.
    const loadDatabaseButton = root.querySelector('#dcsp-load-db');
    const setLocationButton = root.querySelector('#dcsp-set-location');
    const databaseConnectButton = root.querySelector('#dcsp-db-reconnect');
    function applyImportedDatabase(imported) {
        data = {...imported,channels:imported.channels,tickety:imported.tickety,history:Array.isArray(imported.history)?imported.history:data.history,statusUpdates:Array.isArray(imported.statusUpdates)?imported.statusUpdates:data.statusUpdates,position:imported.position || data.position};
        applyPosition();
        renderAll();
    }
    loadDatabaseButton.addEventListener('click', async () => {
        try {
            if (typeof pageWindow.showOpenFilePicker !== 'function') throw new Error('This browser does not support the file picker API. Use Microsoft Edge or Chrome.');
            const handles = await Reflect.apply(pageWindow.showOpenFilePicker,pageWindow,[{multiple:false,mode:'readwrite',types:[{description:'Super Discord database',accept:{'application/json':['.json']}}]}]);
            const handle = handles[0];
            const file = await handle.getFile();
            const parsed = JSON.parse(await file.text());
            const imported = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
            if (!validDatabase(imported)) throw new Error('The selected file is not a valid Super Discord database.');
            if (!confirm('Load this database and replace the current in-browser data? The selected file will also become the automatic save location.')) return;
            if(!createSafetyBackup('before-load'))throw new Error('Safety backup failed; load cancelled.');
            applyImportedDatabase(imported);
            localFileHandle = handle;
            await storeFileHandle(handle);
            const saved = await writeExternalDatabase();
            if (!saved) throw new Error('The database was loaded, but writing to the selected file failed. Your browser copy remains available.');
            statusMessage('Database loaded and connected for automatic saving');
        } catch (error) {
            if (error?.name === 'AbortError') return;
            console.error('[super_discord] database load failed:',error);
            alert('Could not load database: ' + (error?.message || error));
        }
    });
    setLocationButton.addEventListener('click', async () => {
        try {
            const chooseFile = confirm('Choose a specific JSON database file? Select Cancel to choose a folder instead.');
            let handle;
            if (chooseFile) {
                if (typeof pageWindow.showSaveFilePicker !== 'function') throw new Error('This browser does not support the file picker API. Use Microsoft Edge or Chrome.');
                handle = await Reflect.apply(pageWindow.showSaveFilePicker,pageWindow,[{suggestedName:getDatabaseFileName(),types:[{description:'Super Discord database',accept:{'application/json':['.json']}}]}]);
            } else {
                if (typeof pageWindow.showDirectoryPicker !== 'function') throw new Error('This browser does not support folder access. Use Microsoft Edge or Chrome.');
                const directory = await Reflect.apply(pageWindow.showDirectoryPicker,pageWindow,[{mode:'readwrite'}]);
                handle = await directory.getFileHandle(getDatabaseFileName(),{create:true});
            }
            const file = await handle.getFile();
            if (file.size) {
                let parsed = null;
                try { parsed = JSON.parse(await file.text()); } catch {}
                const imported = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
                if (validDatabase(imported)) {
                    if (confirm('The selected location already contains a Super Discord database. Load it and replace the current data? Select Cancel to keep the current data and overwrite that file.')) {
                        applyImportedDatabase(imported);
                    } else if (!confirm('Overwrite the existing database with your current data?')) {
                        return;
                    }
                } else if (!confirm('The selected file is not a valid database. Overwrite it with your current data?')) {
                    return;
                }
            }
            localFileHandle = handle;
            await storeFileHandle(handle);
            const saved = await writeExternalDatabase();
            if (!saved) throw new Error('The save location was selected, but the database could not be written there.');
            statusMessage('Save location connected · automatic saving enabled');
        } catch (error) {
            if (error?.name === 'AbortError') return;
            console.error('[super_discord] save location selection failed:',error);
            setDatabaseStatus('failed','could not set save location');
            alert('Could not set database save location: ' + (error?.message || error));
        }
    });
    databaseConnectButton.addEventListener('click', async () => {
        try {
            if (!localFileHandle) {
                localFileHandle = await getStoredFileHandle();
            }
            if (!localFileHandle) {
                setDatabaseStatus('disconnected','no saved file handle');
                statusMessage('No previous database location found — set a save location first');
                showToast('No saved database location. Use Set Save Location first.','error');
                return;
            }
            const permission = await localFileHandle.requestPermission({mode:'readwrite'});
            if (permission !== 'granted') {
                setDatabaseStatus('disconnected','permission not granted');
                statusMessage('Database permission was not granted');
                return;
            }
            const saved = await writeExternalDatabase();
            if (!saved) throw new Error('The database could not be written. Check file access and try again.');
            statusMessage('Database reconnected and synced');
        } catch (error) {
            console.error('[super_discord] database reconnect failed:',error);
            setDatabaseStatus('failed','reconnect or sync failed');
            alert('Could not reconnect or sync the local database: ' + (error?.message || error) + '\\n\\nYour browser copy remains available if browser storage is working.');
        }
    });
    const exportButton = root.querySelector('#dcsp-export');
    const importButton = root.querySelector('#dcsp-import');
    const importFile = root.querySelector('#dcsp-import-file');
    root.querySelector('#dcsp-restore-backup').addEventListener('click',restoreSafetyBackup);
    root.querySelector('#dcsp-db-health').addEventListener('click',()=>{const h=databaseHealth();alert('DATABASE HEALTH\n\n'+(h.issues.length?h.issues.join('\n'):'Integrity checks passed.')+'\nBackup: '+(h.backupAvailable?'Available':'Not yet created')+'\nLast backup: '+(h.lastBackupAt||'Not recorded')+'\nLocal file: '+(localFileHandle?'Connected':'Not connected'));});
    root.querySelector('#dcsp-activity-mark-all').addEventListener('click',()=>{for(const t of ['channels','tickety'])for(const e of data[t]){e.mentioned=e.unread=e.activity=e.uploadActivity=false;}save();renderAll();});
    exportButton.addEventListener('click', () => {
        const payload = { app:'Super Discord', schemaVersion:1, exportedAt:new Date().toISOString(), data };
        const blob = new Blob([JSON.stringify(payload,null,2)], {type:'application/json'});
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = 'super-discord-database-' + new Date().toISOString().slice(0,10) + '.json';
        document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    importButton.addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', async () => {
        const file = importFile.files?.[0]; if (!file) return;
        try {
            const parsed = JSON.parse(await file.text());
            const imported = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
            if (!Array.isArray(imported.channels) || !Array.isArray(imported.tickety) || (imported.history !== undefined && !Array.isArray(imported.history))) throw new Error('This file is not a valid Super Discord database.');
            if (!confirm('Import this database and replace your current Channels, Tickety, History, and panel settings? A safety backup will be created first.')) return;
            if(!createSafetyBackup('before-import'))throw new Error('Safety backup failed; import cancelled.');
            data = { ...imported, channels:imported.channels, tickety:imported.tickety, history:Array.isArray(imported.history)?imported.history:data.history, statusUpdates:Array.isArray(imported.statusUpdates)?imported.statusUpdates:data.statusUpdates, position:imported.position || data.position };
            applyPosition(); save(); renderAll(); requestAnimationFrame(positionPanel); status.textContent = 'Database imported · v' + VERSION;
            setTimeout(()=>status.textContent='super_discord is running · v'+VERSION,2500);
        } catch (error) { alert('Import failed: ' + error.message); }
        finally { importFile.value = ''; }
    });

    function applyPosition() {
        const saved = data.position && Number.isFinite(Number(data.position.left)) && Number.isFinite(Number(data.position.top))
            ? data.position : {left:window.innerWidth - 74,top:window.innerHeight - 74};
        const maxLeft = Math.max(8,window.innerWidth - 56);
        const maxTop = Math.max(8,window.innerHeight - 56);
        data.position = {
            left:Math.max(8,Math.min(Number(saved.left),maxLeft)),
            top:Math.max(8,Math.min(Number(saved.top),maxTop))
        };
        toggle.style.left = data.position.left + 'px';
        toggle.style.top = data.position.top + 'px';
        toggle.style.right = 'auto';
        toggle.style.bottom = 'auto';
    }
    applyPosition();
    let launcherDrag = null;
    let suppressLauncherClick = false;
    toggle.addEventListener('pointerdown',event=>{
        if(event.button !== 0) return;
        launcherDrag = {pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,left:data.position.left,top:data.position.top,moved:false};
        toggle.setPointerCapture(event.pointerId);
    });
    toggle.addEventListener('pointermove',event=>{
        if(!launcherDrag || event.pointerId !== launcherDrag.pointerId) return;
        const dx=event.clientX-launcherDrag.startX, dy=event.clientY-launcherDrag.startY;
        if(!launcherDrag.moved && Math.hypot(dx,dy)<5) return;
        launcherDrag.moved=true;
        suppressLauncherClick=true;
        data.position.left=launcherDrag.left+dx;
        data.position.top=launcherDrag.top+dy;
        applyPosition();
    });
    const finishLauncherDrag=event=>{
        if(!launcherDrag || event.pointerId !== launcherDrag.pointerId) return;
        const moved=launcherDrag.moved;
        launcherDrag=null;
        if(moved) {
            save();
            setTimeout(()=>{suppressLauncherClick=false;},0);
        }
    };
    toggle.addEventListener('pointerup',finishLauncherDrag);
    toggle.addEventListener('pointercancel',finishLauncherDrag);
    toggle.addEventListener('click',event=>{
        if(suppressLauncherClick) {
            event.preventDefault();
            event.stopImmediatePropagation();
            suppressLauncherClick=false;
        }
    },true);
    function positionPanel() {
        if (!panel.classList.contains('open')) return;
        // Keep a consistent 5% border of Discord visible around the expanded panel.
        const marginX = Math.max(12, Math.round(window.innerWidth * 0.05));
        const marginY = Math.max(12, Math.round(window.innerHeight * 0.05));
        const width = Math.max(320, window.innerWidth - marginX * 2);
        const height = Math.max(320, window.innerHeight - marginY * 2);
        panel.style.width = width + 'px';
        panel.style.height = height + 'px';
        panel.style.maxHeight = height + 'px';
        panel.style.left = marginX + 'px';
        panel.style.top = marginY + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }
    function expand() { panel.classList.add('open'); backdrop.classList.add('open'); root.querySelector('#dcsp-toggle-label').textContent = '×'; renderAll(); requestAnimationFrame(positionPanel); }
    function collapse() { panel.classList.remove('open'); backdrop.classList.remove('open'); root.querySelector('#dcsp-toggle-label').textContent = '#'; }
    backdrop.addEventListener('click', collapse);
    toggle.addEventListener('click', async () => { await databaseReady; panel.classList.contains('open') ? collapse() : expand(); });

    // Ctrl+Space toggles the panel; leave text entry and IME shortcuts untouched.
    document.addEventListener('keydown', async event => {
        if (!(event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey &&
              (event.code === 'Space' || event.key === ' '))) return;
        const target = event.target;
        if (target instanceof Element &&
            (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]'))) return;
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        await databaseReady;
        panel.classList.contains('open') ? collapse() : expand();
    }, true);

    function normalize(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,''); }
    function editDistance(a,b) {
        if (Math.abs(a.length-b.length) > 3) return 99;
        let prev = Array.from({length:b.length+1},(_,i)=>i);
        for(let i=1;i<=a.length;i++){const cur=[i];for(let j=1;j<=b.length;j++)cur[j]=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=cur;}
        return prev[b.length];
    }
    function fuzzyMatch(name, query) {
        const n=normalize(name), q=normalize(query);
        if(!q || n.includes(q)) return true;
        if(q.length < 3) return n.startsWith(q);
        if(editDistance(n,q) <= Math.max(1,Math.floor(q.length*.28))) return true;
        const words=String(name).toLowerCase().split(/\s+/).map(normalize);
        return words.some(w=>w.includes(q)||editDistance(w,q)<=Math.max(1,Math.floor(q.length*.28)));
    }
    function openShortcutMenu(entry, tab, anchor) {
        document.querySelectorAll('.dcsp-context-menu').forEach(menu=>menu.remove());
        const menu=document.createElement('div');menu.className='dcsp-context-menu';
        const addOption=(label,handler,extra='')=>{
            const button=document.createElement('button');button.type='button';button.textContent=label;
            if(extra)button.classList.add(extra);
            button.addEventListener('click',event=>{event.stopPropagation();menu.remove();handler();});
            menu.appendChild(button);
        };
        addOption('Copy link',()=>{
            const url=location.origin+'/channels/'+entry.guild+'/'+entry.id;
            const copied=()=>{status.textContent='Link copied · v'+VERSION;setTimeout(()=>status.textContent='super_discord is running · v'+VERSION,1500);};
            if(navigator.clipboard?.writeText)navigator.clipboard.writeText(url).then(copied).catch(()=>prompt('Copy this link:',url));
            else prompt('Copy this link:',url);
        });
        if(tab==='channels'){
            addOption(entry.pinned?'Unpin channel':'Pin to top',()=>{entry.pinned=!entry.pinned;save();render('channels');});
            addOption('Change color',()=>{
                menu.remove();
                const palette=[['Default',null],['Slate','#718096'],['Blue','#3979d6'],['Teal','#269b91'],['Green','#4b9b62'],['Amber','#c18a32'],['Rose','#c65d75'],['Purple','#8966c7']];
                const colorPanel=document.createElement('div');colorPanel.className='dcsp-context-menu dcsp-color-panel';
                const heading=document.createElement('div');heading.textContent='Choose card color';heading.style.cssText='padding:9px 11px 7px;color:#c4c9d5;font:11px Arial,sans-serif;font-weight:700;text-transform:uppercase;letter-spacing:.08em';colorPanel.appendChild(heading);
                for(const [label,color] of palette){
                    const option=document.createElement('button');option.type='button';option.className='dcsp-color-option';
                    const swatch=document.createElement('span');swatch.className='dcsp-color-swatch';swatch.style.background=color||'#2b2b2b';
                    const labelNode=document.createElement('span');labelNode.textContent=label+(entry.cardColor===color?'  ✓':'');option.append(swatch,labelNode);
                    option.addEventListener('click',event=>{event.stopPropagation();if(color)entry.cardColor=color;else delete entry.cardColor;save();colorPanel.remove();render('channels');});
                    colorPanel.appendChild(option);
                }
                document.body.appendChild(colorPanel);
                const rect=anchor.getBoundingClientRect();const panelRect=colorPanel.getBoundingClientRect();const margin=8,gap=10;
                const left=rect.right+gap+panelRect.width<=window.innerWidth-margin?rect.right+gap:rect.left-panelRect.width-gap;
                colorPanel.style.left=Math.max(margin,Math.min(left,window.innerWidth-panelRect.width-margin))+'px';
                colorPanel.style.top=Math.max(margin,Math.min(rect.top+rect.height/2-panelRect.height/2,window.innerHeight-panelRect.height-margin))+'px';
                const dismissColor=event=>{if(!colorPanel.contains(event.target)){colorPanel.remove();document.removeEventListener('pointerdown',dismissColor,true);document.removeEventListener('keydown',escapeColor,true);}};
                const escapeColor=event=>{if(event.key==='Escape'){colorPanel.remove();document.removeEventListener('pointerdown',dismissColor,true);document.removeEventListener('keydown',escapeColor,true);}};
                setTimeout(()=>document.addEventListener('pointerdown',dismissColor,true),0);
                document.addEventListener('keydown',escapeColor,true);
            });
        }
        if(tab==='history'){
            addOption('Delete permanently',()=>{
                if(!confirm('Permanently delete “'+entry.name+'” from History? This cannot be undone.'))return;
                data.history=data.history.filter(x=>x.archiveId!==entry.archiveId);save();renderHistory();
            },'dcsp-remove');
        }else{
            addOption('Rename',()=>{
                const value=prompt('Enter a new shortcut name:',entry.name);if(value===null)return;
                const clean=value.trim();if(!clean){showToast('Name cannot be empty.','error');return;}
                entry.name=clean;save();render(tab);
            });
            const destination=tab==='channels'?'tickety':'channels';
            const destinationLabel=destination==='tickety'?'Tickety':'Channels';
            addOption('Move to '+destinationLabel,()=>{
                if(data[destination].some(x=>x.guild===entry.guild&&x.id===entry.id)){showToast('Already saved in '+destinationLabel+'.','error');return;}
                data[tab]=data[tab].filter(x=>!(x.guild===entry.guild&&x.id===entry.id));
                data[destination].push(entry);save();renderAll();
            });
            addOption('Delete shortcut',()=>{
                const destinationName = tab === 'tickety' ? 'History' : 'this list';
                if(!confirm('Delete “'+entry.name+'” from '+(tab==='tickety'?'Tickety':'Channels')+'?'+(tab==='tickety'?' It will be saved in History.':'')))return;
                data[tab]=data[tab].filter(x=>!(x.guild===entry.guild&&x.id===entry.id));
                if(tab==='tickety'){
                    const archived={...entry,closedAt:Date.now(),sourceTab:'tickety',archiveId:String(entry.guild)+':'+String(entry.id)+':'+String(Date.now()),closeReason:'Manually deleted from Tickety'};
                    data.history.unshift(archived);
                    save();renderAll();
                    status.textContent='Shortcut moved to History · v'+VERSION;
                    setTimeout(()=>status.textContent='super_discord is running · v'+VERSION,2500);
                }else{
                    save();render(tab);
                }
            },'dcsp-remove');
        }
        document.body.appendChild(menu);
        const anchorRect=anchor.getBoundingClientRect();
        const menuRect=menu.getBoundingClientRect();
        const gap=10, margin=8;
        const placeRight=anchorRect.right+gap+menuRect.width<=window.innerWidth-margin || anchorRect.left-menuRect.width-gap<margin;
        const side=placeRight?'right':'left';
        const left=placeRight?anchorRect.right+gap:anchorRect.left-menuRect.width-gap;
        const top=Math.max(margin,Math.min(anchorRect.top+anchorRect.height/2-menuRect.height/2,window.innerHeight-menuRect.height-margin));
        menu.dataset.side=side;
        menu.style.left=Math.max(margin,Math.min(left,window.innerWidth-menuRect.width-margin))+'px';
        menu.style.top=top+'px';
        menu.style.setProperty('--dcsp-arrow-y',Math.max(10,Math.min(anchorRect.top+anchorRect.height/2-top-8,menuRect.height-26))+'px');
        const cleanup=()=>{document.removeEventListener('pointerdown',dismiss,true);document.removeEventListener('keydown',escape,true);};
        const dismiss=event=>{if(!menu.contains(event.target)){menu.remove();cleanup();}};
        const escape=event=>{if(event.key==='Escape'){menu.remove();cleanup();}};
        setTimeout(()=>document.addEventListener('pointerdown',dismiss,true),0);
        document.addEventListener('keydown',escape,true);
    }
    function extractClientName(content) {
        const text = String(content || '').replace(/<@&?\d+>/g, ' ').replace(/\s+/g, ' ').trim();
        const match = text.match(/\b(?:please\s+)?(?:pause|paused|stop|stopped|continue|continued)\b\s+(?:(?:the\s+)?disputes?\s+)?(?:for\s+)?(.+?)\s*[.!?,;:]*$/i);
        if (!match) return '';
        let candidate = match[1].replace(/\b(?:please|asap|immediately|thank\s+you|thanks)\b.*$/i, '').trim();
        candidate = candidate.replace(/^[\s:,-]+|[\s:,-]+$/g, '').replace(/[.!?,;:]+$/g, '').trim();
        const ignored = new Set(['the','dispute','disputes','for','client','please','asap','immediately']);
        const parts = candidate.split(/\s+/).filter(Boolean);
        if (parts.length < 2 || parts.length > 6 || parts.some(part => ignored.has(part.toLowerCase()))) return '';
        if (!parts.every(part => /^[\p{L}][\p{L}'’-]*$/u.test(part))) return '';
        return parts.map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
    }
    function statusRelevance(entry) {
        const statusWeight = entry.status === 'stopped' ? 3 : entry.status === 'paused' ? 2 : 1;
        return statusWeight;
    }
    let statusVisibleLimit=20;
    function appendSearchHighlight(container, value, query) {
        const source=String(value ?? '');
        const term=String(query ?? '').trim();
        container.replaceChildren();
        if(!term){container.textContent=source;return;}
        const escaped=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        let expression;
        try { expression=new RegExp(escaped,'gi'); } catch (_) { container.textContent=source; return; }
        let cursor=0, match;
        while((match=expression.exec(source))!==null){
            if(match.index>cursor) container.appendChild(document.createTextNode(source.slice(cursor,match.index)));
            const mark=document.createElement('mark');
            mark.className='dcsp-search-highlight';
            mark.textContent=match[0];
            container.appendChild(mark);
            cursor=match.index+match[0].length;
            if(!match[0].length) expression.lastIndex++;
        }
        if(cursor<source.length) container.appendChild(document.createTextNode(source.slice(cursor)));
        if(!container.childNodes.length) container.textContent=source;
    }
    function statusDayKey(timestamp) {
        const date=new Date(Number(timestamp)||Date.now());
        return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
    }
    function statusDayLabel(timestamp) {
        return new Date(Number(timestamp)||Date.now()).toLocaleDateString(undefined,{month:'short',day:'2-digit',year:'numeric'}).toUpperCase();
    }
    function renderStatus() {
        const list=refs.status.list, query=refs.status.search.value.trim(), filter=refs.status.sort.value;
        const order=refs.status.order?.value || 'newest';
        const selectedDate=refs.status.date?.value ? new Date(refs.status.date.value+'T00:00:00').getTime() : null;
        const dayEnd=selectedDate===null ? null : selectedDate+86400000;
        let entries=data.statusUpdates.filter(entry => {
            const timestamp=Number(entry.timestamp || entry.detectedAt || 0);
            const clientName=entry.clientName || extractClientName(entry.content);
            return (filter==='all' || entry.status===filter) &&
                (selectedDate===null || (timestamp>=selectedDate && timestamp<dayEnd)) &&
                (fuzzyMatch(clientName,query) || fuzzyMatch(entry.author,query) || fuzzyMatch(entry.channelName,query) || fuzzyMatch(entry.content,query));
        }).slice();
        if(order==='oldest') entries.sort((a,b)=>(a.timestamp||a.detectedAt||0)-(b.timestamp||b.detectedAt||0));
        else if(order==='relevant') entries.sort((a,b)=>statusRelevance(b)-statusRelevance(a)||(b.timestamp||b.detectedAt||0)-(a.timestamp||a.detectedAt||0));
        else entries.sort((a,b)=>(b.timestamp||b.detectedAt||0)-(a.timestamp||a.detectedAt||0));
        list.replaceChildren();
        if(!entries.length){const empty=document.createElement('div');empty.className='dcsp-empty';empty.textContent=data.statusUpdates.length?'No matching status entries.':'No status entries detected yet. Status messages detected in monitored channels will appear here.';list.appendChild(empty);return;}
        const visible=entries.slice(0,statusVisibleLimit);
        let previousDay='';
        visible.forEach(entry=>{
            const timestamp=Number(entry.timestamp || entry.detectedAt || 0);
            const day=statusDayKey(timestamp);
            if(day!==previousDay){
                const divider=document.createElement('div');divider.className='dcsp-status-day-divider';
                const label=document.createElement('span');label.textContent=statusDayLabel(timestamp);
                divider.appendChild(label);list.appendChild(divider);previousDay=day;
            }
            const item=document.createElement('div');item.className='dcsp-item dcsp-status-card'+(entry.read===true?'':' dcsp-status-unread');item.title='Click to open the original Discord message';
            const wrap=document.createElement('div');wrap.className='dcsp-name-wrap';
            const heading=document.createElement('div');heading.className='dcsp-status-heading';
            const kind=document.createElement('span');kind.className='dcsp-status-kind '+entry.status;kind.textContent=entry.status==='paused'?'PAUSE':entry.status==='stopped'?'STOP':entry.status==='continued'?'CONTINUE':String(entry.statusKeyword||'CUSTOM').toUpperCase();
            const client=document.createElement('span');client.className='dcsp-status-client';appendSearchHighlight(client,entry.author || 'Unknown sender',query);
            heading.append(kind,client);
            const message=document.createElement('div');message.className='dcsp-status-message';const fullContent=String(entry.content||'').trim();
            appendSearchHighlight(message,fullContent,query);
            message.title=fullContent;
            const meta=document.createElement('div');meta.className='dcsp-status-meta';
            const date=document.createElement('span');date.className='dcsp-status-card-date';date.textContent=dateLabel(timestamp);
            const channel=document.createElement('span');channel.className='dcsp-status-card-details';channel.textContent=entry.channelName||'Unknown channel';
            const time=document.createElement('span');time.className='dcsp-status-card-details';time.textContent=Number.isFinite(timestamp)?new Date(timestamp).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'Time unavailable';
            meta.append(date,channel,time);
            wrap.append(heading,message,meta);item.appendChild(wrap);
            item.addEventListener('click',()=>{
                entry.read=true;save();item.classList.remove('dcsp-status-unread');
                collapse();
                const target='/channels/'+entry.guild+'/'+entry.channelId;
                if(location.pathname!==target){history.pushState(history.state,'',target);window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));}
                const scrollToMessage=()=>{
                    const node=[...document.querySelectorAll('[data-list-item-id*="chat-messages-"]')].find(el=>(el.getAttribute('data-list-item-id')||'').includes(entry.messageId));
                    if(node){node.scrollIntoView({block:'center',behavior:'smooth'});node.style.outline='2px solid #8b9bb4';setTimeout(()=>node.style.outline='',1800);}
                };
                setTimeout(scrollToMessage,900);
            });
            list.appendChild(item);
        });
        if(visible.length<entries.length){
            const more=document.createElement('div');more.className='dcsp-status-load-more';more.textContent='Scroll down to load another 10';
            list.appendChild(more);
        }
    }
    function renderHistory() {
        const list=refs.history.list, query=refs.history.search.value.trim(), mode=refs.history.sort.value;
        let entries=data.history.filter(e=>fuzzyMatch(e.name,query)).slice();
        if(mode==='oldest') entries.sort((a,b)=>(a.closedAt||0)-(b.closedAt||0));
        if(mode==='az') entries.sort((a,b)=>a.name.localeCompare(b.name));
        if(mode==='za') entries.sort((a,b)=>b.name.localeCompare(a.name));
        else if(mode==='manual') entries.sort((a,b)=>(b.closedAt||0)-(a.closedAt||0));
        list.replaceChildren();
        if(!entries.length){const empty=document.createElement('div');empty.className='dcsp-empty';empty.textContent=data.history.length?'No matching history entries.':'No closed shortcuts yet. Closed Tickety items will appear here.';list.appendChild(empty);return;}
        let previousDay='';
        entries.forEach(entry=>{
            const day=statusDayKey(entry.closedAt);
            if(day!==previousDay){
                const divider=document.createElement('div');divider.className='dcsp-status-day-divider';
                const label=document.createElement('span');label.textContent=statusDayLabel(entry.closedAt);
                divider.appendChild(label);list.appendChild(divider);previousDay=day;
            }
            const item=document.createElement('div');item.className='dcsp-item';item.title='Click to visit this closed channel';
            const wrap=document.createElement('div');wrap.className='dcsp-name-wrap';
            const name=document.createElement('div');name.className='dcsp-name';appendSearchHighlight(name,entry.name,query);name.title=entry.name;
            const meta=document.createElement('div');meta.className='dcsp-meta';
            meta.textContent='Closed: '+dateLabel(entry.closedAt)+' ('+relativeAge(entry.closedAt)+') · From: '+(entry.sourceTab==='tickety'?'Tickety':'Channels');
            wrap.append(name,meta);
            const actions=document.createElement('div');actions.className='dcsp-actions';
            const more=document.createElement('button');more.type='button';more.className='dcsp-action dcsp-more';more.textContent='⋯';more.title='More options';more.setAttribute('aria-label','More options');
            more.addEventListener('click',event=>{event.stopPropagation();openShortcutMenu(entry,'history',more);});
            more.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openShortcutMenu(entry,'history',more);});
            actions.appendChild(more);item.append(wrap,actions);
            item.addEventListener('click',()=>navigate(entry,'history'));
            item.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openShortcutMenu(entry,'history',more);});
            list.appendChild(item);
        });
    }
    function render(tab) {
        if(tab==='history'){renderHistory();return;}
        if(tab==='status'){renderStatus();return;}
        const list=refs[tab].list, query=refs[tab].search.value.trim(), mode=refs[tab].sort.value;
        const entries=data[tab].filter(c=>fuzzyMatch(c.name,query)).slice();
        if(mode==='newest') entries.sort((a,b)=>(b.createdAt||b.addedAt||0)-(a.createdAt||a.addedAt||0));
        if(mode==='oldest') entries.sort((a,b)=>(a.createdAt||a.addedAt||0)-(b.createdAt||b.addedAt||0));
        if(mode==='az') entries.sort((a,b)=>a.name.localeCompare(b.name));
        if(mode==='za') entries.sort((a,b)=>b.name.localeCompare(a.name));
        if(tab==='channels') entries.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
        list.replaceChildren();
        if(!entries.length){const empty=document.createElement('div');empty.className='dcsp-empty';empty.textContent=data[tab].length?'No matching shortcuts.':'No shortcuts saved in this tab yet. Open a channel or thread and add it below.';list.appendChild(empty);return;}
        const activeRoute = currentRoute();
        entries.forEach(entry=>{
            const item=document.createElement('div');item.className='dcsp-item';item.draggable=mode==='manual';item.dataset.id=entry.id;
            if(activeRoute && entry.guild===activeRoute.guild && entry.id===activeRoute.id) item.classList.add('dcsp-current');
            if(tab==='channels' && entry.cardColor){item.classList.add('dcsp-colored');item.style.setProperty('--dcsp-card-color',entry.cardColor);}
            if(tab==='tickety'){
                if(entry.uploadActivity && entry.unread) item.classList.add('dcsp-tickety-upload');
                else if(entry.mentioned) item.classList.add('dcsp-tickety-mentioned');
                else if(entry.unread || entry.activity) item.classList.add('dcsp-tickety-activity');
            }
            if(tab==='channels'&&entry.pinned){const p=document.createElement('span');p.className='dcsp-pin-indicator';p.textContent='PINNED';item.appendChild(p);} const grip=document.createElement('span');grip.className='dcsp-grip';grip.textContent='⠿';grip.title='Drag to reorder (Manual order)';
            const wrap=document.createElement('div');wrap.className='dcsp-name-wrap';
            const name=document.createElement('div');name.className='dcsp-name';name.textContent=entry.name;name.title=entry.name;
            const staleTickety = tab === 'tickety' && entry.lastVisitedAt && (Date.now() - entry.lastVisitedAt >= 6 * 86400000);
            if(staleTickety) name.classList.add('dcsp-stale');
            if(entry.mentioned || entry.activity || entry.unread){const badge=document.createElement('span');badge.className='dcsp-unread'+(entry.mentioned?'':' dcsp-new-activity');badge.textContent=entry.mentioned?'MENTION':'NEW ACTIVITY';name.appendChild(badge);}
            if(tab==='tickety' && entry.uploadActivity && entry.unread){const uploadBadge=document.createElement('span');uploadBadge.className='dcsp-upload-badge';uploadBadge.textContent='FILE UPLOADED';name.appendChild(uploadBadge);}
            const meta=document.createElement('div');meta.className='dcsp-meta';
            const created=entry.createdAt ? 'Created: '+dateLabel(entry.createdAt)+' ('+relativeAge(entry.createdAt)+')' : 'Created: unavailable';
            const details = tab === 'channels'
                ? ''
                : created+'  ·  Added: '+dateLabel(entry.addedAt)+'  ·  Last visited: '+(entry.lastVisitedAt?relativeAge(entry.lastVisitedAt):'Never');
            meta.textContent = tab === 'channels'
                ? (entry.mentioned ? 'You were mentioned' : entry.unread ? 'Unread activity detected' : entry.activity ? 'New message activity detected' : '')
                : details+(entry.mentioned?'  ·  You were mentioned':'')+(entry.activity?'  ·  New message activity detected':'')+(entry.unread?'  ·  Unread activity detected':'');
            meta.hidden = tab === 'channels' && !entry.activity && !entry.unread && !entry.mentioned;
            if(staleTickety){const warning=document.createElement('div');warning.className='dcsp-stale-warning';warning.textContent='Not visited for 6+ days — this ticket may close soon.';meta.appendChild(warning);}
            if(tab==='tickety' && entry.uploadActivity && entry.unread){const uploadMeta=document.createElement('div');uploadMeta.className='dcsp-upload-meta';uploadMeta.textContent='New attachment detected'+(entry.uploadCount>1?' · '+entry.uploadCount+' files':'');meta.appendChild(uploadMeta);}
            wrap.append(name,meta);
            const actions=document.createElement('div');actions.className='dcsp-actions';
            const more=document.createElement('button');more.type='button';more.className='dcsp-action dcsp-more';more.textContent='⋯';more.title='More options';more.setAttribute('aria-label','More options');
            more.addEventListener('click',event=>{event.stopPropagation();openShortcutMenu(entry,tab,more);});
            more.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openShortcutMenu(entry,tab,more);});
            actions.appendChild(more);item.append(grip,wrap,actions);
            item.addEventListener('click',()=>navigate(entry,tab));
            item.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();openShortcutMenu(entry,tab,more);});
            if(mode==='manual'){
                item.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain',entry.id);e.dataTransfer.effectAllowed='move';item.classList.add('dragging');});
                item.addEventListener('dragend',()=>{item.classList.remove('dragging');list.querySelectorAll('.drag-over').forEach(x=>x.classList.remove('drag-over'));});
                item.addEventListener('dragover',e=>{e.preventDefault();item.classList.add('drag-over');});
                item.addEventListener('dragleave',()=>item.classList.remove('drag-over'));
                item.addEventListener('drop',e=>{e.preventDefault();item.classList.remove('drag-over');const from=e.dataTransfer.getData('text/plain');if(!from||from===entry.id)return;const arr=data[tab],a=arr.findIndex(x=>x.id===from),b=arr.findIndex(x=>x.id===entry.id);if(a<0||b<0)return;const [moved]=arr.splice(a,1);arr.splice(b,0,moved);save();render(tab);});
            }
            list.appendChild(item);
        });
    }
    function renderActivity(){const list=refs.activity.list,f=refs.activity.filter.value;const entries=['channels','tickety'].flatMap(t=>data[t].filter(e=>e.mentioned||e.unread||e.activity||e.uploadActivity).map(e=>({...e,_tab:t}))).filter(e=>f==='all'||(f==='mentions'&&e.mentioned)||(f==='files'&&e.uploadActivity)||(f==='unread'&&(e.unread||e.activity)));list.replaceChildren();if(!entries.length){const n=document.createElement('div');n.className='dcsp-empty';n.textContent='No unhandled activity.';list.appendChild(n);return;}for(const e of entries){const c=document.createElement('div');c.className='dcsp-item';const w=document.createElement('div');w.className='dcsp-name-wrap';const n=document.createElement('div');n.className='dcsp-name';n.textContent=e.name;const m=document.createElement('div');m.className='dcsp-meta';m.textContent=[e._tab==='tickety'?'Tickety':'Channel',e.mentioned?'Mention':null,e.uploadActivity?'New file':null,e.unread||e.activity?'Unread activity':null].filter(Boolean).join(' · ');w.append(n,m);const a=document.createElement('div');a.className='dcsp-actions';const o=document.createElement('button');o.className='dcsp-action';o.textContent='Open';o.addEventListener('click',()=>navigate(e,e._tab));const h=document.createElement('button');h.className='dcsp-action';h.textContent='Mark handled';h.addEventListener('click',()=>{const x=data[e._tab].find(v=>v.guild===e.guild&&v.id===e.id);if(x){x.mentioned=x.unread=x.activity=x.uploadActivity=false;save();renderActivity();render(e._tab);}});a.append(o,h);c.append(w,a);list.appendChild(c);}}
    function renderAll(){render('channels');render('tickety');renderHistory();renderStatus();renderActivity();renderKeywordMonitor();updateNotificationIndicators();lastPanelRouteKey = routeKeyNow();}
    const routeKeyNow = () => { const route=currentRoute(); return route ? route.guild+':'+route.id : ''; };
    let lastPanelRouteKey = routeKeyNow();
    // Discord navigation can change routes without a page reload or popstate event.
    // Detect that change and refresh the current-channel highlight while the panel is open.
    setInterval(() => {
        if (!panel.classList.contains('open')) return;
        const routeKey = routeKeyNow();
        if (routeKey !== lastPanelRouteKey) renderAll();
    }, 1000);

    // Refresh Tickety inactivity warnings while the panel is open.
    // The 15-second check makes the 6-day warning appear without a Discord refresh.
    setInterval(() => {
        if (panel.classList.contains('open') && activeTab === 'tickety') render('tickety');
    }, 15000);

    // Track message-list changes in the currently open channel. This detects messages sent by
    // the user as well as incoming messages, and applies to saved entries in BOTH tabs.
    let messageRouteKey = null;
    let messageScanQueued = false;
    function latestVisibleMessageId() {
        const nodes = document.querySelectorAll('[data-list-item-id^="chat-messages-"],li[id^="chat-messages-"],[id^="chat-messages-"]');
        for (let i = nodes.length - 1; i >= 0; i--) {
            const node = nodes[i];
            const raw = node.getAttribute('data-list-item-id') || node.id || '';
            const match = raw.match(/chat-messages-(\d+)/);
            if (match) return match[1];
        }
        return null;
    }
    // Detect newly rendered attachments/media in the currently open saved Tickety.
    const attachmentSelector = [
        'a[href*="cdn.discordapp.com/attachments/"]',
        'a[href*="media.discordapp.net/attachments/"]',
        'a[href*="cdn.discordapp.com/ephemeral-attachments/"]',
        'a[href*="/attachments/"]',
        'img[src*="/attachments/"],img[src*="media.discordapp.net/"]',
        'video[src],video source[src],audio[src],audio source[src]',
        '[class*="attachment"] img[src],[class*="media"] img[src]'
    ].join(',');
    const attachmentExtensions = /\.(?:pdf|png|jpe?g|gif|webp|bmp|svg|tiff?|avif|heic|mp4|mov|webm|mkv|mp3|wav|ogg|m4a|flac|docx?|xlsx?|pptx?|csv|txt|rtf|zip|rar|7z|gz|tar|json|xml)(?:$|[?#])/i;
    function visibleAttachmentKeys() {
        const found = new Map();
        for (const node of document.querySelectorAll(attachmentSelector)) {
            const url = node.getAttribute('href') || node.getAttribute('src') || '';
            const name = node.getAttribute('download') || node.getAttribute('aria-label') || node.textContent || '';
            const parentText = node.closest('[class*="attachment"],[class*="embed"]')?.textContent || '';
            const key = url ? url.split(/[?#]/)[0] : (name + '|' + parentText).trim();
            const discordAttachment = /(?:cdn\.discordapp\.com\/attachments|media\.discordapp\.net\/attachments|cdn\.discordapp\.com\/ephemeral-attachments)/i.test(url);
            const mediaElement = /^(VIDEO|AUDIO)$/i.test(node.tagName);
            if (!key || !(attachmentExtensions.test(url) || attachmentExtensions.test(name+' '+parentText) || discordAttachment || mediaElement)) continue;
            // Attach media to its message so late-loaded historical media is ignored.
            const message = node.closest('[data-list-item-id^="chat-messages-"],[id^="chat-messages-"]');
            const rawMessageId = (message?.getAttribute('data-list-item-id') || message?.id || '').match(/chat-messages-(\d+)/)?.[1];
            if (rawMessageId) found.set(key, rawMessageId);
        }
        return found;
    }
    let attachmentRouteKey = null;
    let attachmentBaseline = new Set();
    let attachmentBaselineMessageId = null;
    let uploadScanQueued = false;
    function scanTicketUploads() {
        const route = currentRoute();
        if (!route) { attachmentRouteKey = null; attachmentBaseline = new Set(); attachmentBaselineMessageId = null; return; }
        const routeKey = route.guild + ':' + route.id;
        const current = visibleAttachmentKeys();
        const latestId = latestVisibleMessageId();
        const entries = data.tickety.filter(item => item.guild === route.guild && item.id === route.id);
        if (attachmentRouteKey !== routeKey) {
            attachmentRouteKey = routeKey;
            attachmentBaseline = new Set(current.keys());
            attachmentBaselineMessageId = latestId;
            return;
        }
        // If Discord had not rendered message rows during the first pass, establish
        // the baseline once the latest message ID becomes available.
        if (!attachmentBaselineMessageId && latestId) {
            attachmentBaselineMessageId = latestId;
            attachmentBaseline = new Set(current.keys());
            return;
        }
        const fresh = [...current.entries()].filter(([key, messageId]) =>
            !attachmentBaseline.has(key) && attachmentBaselineMessageId && BigInt(messageId) > BigInt(attachmentBaselineMessageId)
        );
        attachmentBaseline = new Set(current.keys());
        if (!fresh.length || !entries.length) return;
        const now = Date.now();
        let detectedAnyNew = false;
        for (const entry of entries) {
            const known = new Set(entry.uploadKeys || []);
            const unseen = fresh.filter(([key]) => !known.has(key));
            if (!unseen.length) continue;
            detectedAnyNew = true;
            entry.uploadActivity = true;
            entry.unread = true;
            entry.unreadDetectedAt = now;
            entry.uploadDetectedAt = now;
            entry.uploadCount = (entry.uploadCount || 0) + unseen.length;
            entry.uploadKeys = [...new Set([...(entry.uploadKeys || []), ...unseen.map(([key]) => key)])].slice(-100);
        }
        if (!detectedAnyNew) return;
        save();
        if (panel.classList.contains('open')) render('tickety');
    }
    function queueTicketUploadScan() {
        if (uploadScanQueued) return;
        uploadScanQueued = true;
        requestAnimationFrame(() => { uploadScanQueued = false; scanTicketUploads(); });
    }
    const uploadObserver = new MutationObserver(queueTicketUploadScan);
    uploadObserver.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['href','src','download','aria-label']});
    scanTicketUploads();

    function scanMessageActivity() {
        const route = currentRoute();
        if (!route) { messageRouteKey = null; return; }
        const routeKey = route.guild + ':' + route.id;
        const latestId = latestVisibleMessageId();
        if (!latestId) return;
        const entries = ['channels','tickety'].flatMap(tab => data[tab].filter(item => item.guild === route.guild && item.id === route.id));
        if (!entries.length) { messageRouteKey = routeKey; return; }
        let changed = false;
        // Establish a baseline when entering a channel; only later message changes count as activity.
        if (messageRouteKey !== routeKey) {
            for (const entry of entries) {
                if (entry.lastMessageId !== latestId) { entry.lastMessageId = latestId; changed = true; }
            }
            messageRouteKey = routeKey;
        } else {
            for (const entry of entries) {
                if (entry.lastMessageId && entry.lastMessageId !== latestId) {
                    // Message changes alone do not create Tickety notifications.
                    // Tickety notifications are mirrored only from its native sidebar badge.
                    if (!data.tickety.includes(entry)) {
                        entry.activity = true;
                        entry.unread = true;
                        entry.unreadDetectedAt = Date.now();
                        entry.activityDetectedAt = Date.now();
                    }
                    entry.lastMessageId = latestId;
                    changed = true;
                } else if (!entry.lastMessageId) {
                    entry.lastMessageId = latestId;
                    changed = true;
                }
            }
        }
        if (changed) {
            save();
            if (panel.classList.contains('open')) renderAll();
        }
    }
    // Explicit sender exclusions for status detection only.
    const excludedStatusAuthorIds = new Set(['1405873637378228301']);
    const excludedStatusAuthorNames = new Set(['dominic']);
    function isExcludedStatusAuthor(id, name) {
        const normalizedName = normalizeDiscordUsername(name);
        return (id && excludedStatusAuthorIds.has(String(id))) ||
            (normalizedName && excludedStatusAuthorNames.has(normalizedName));
    }
    // Remove previously captured status entries from the excluded sender as well.
    const statusCountBeforeExclusion = data.statusUpdates.length;
    data.statusUpdates = data.statusUpdates.filter(entry =>
        !isExcludedStatusAuthor(entry.authorId || '', entry.author || '')
    );
    if (data.statusUpdates.length !== statusCountBeforeExclusion) {
        try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (error) { console.warn('[super_discord] could not persist excluded status cleanup:', error); }
    }
    // Dispute Team roster is used only to identify mentions in Activities.
    const disputeTeamUsernames = new Set(['danlandicho','illoisa17_11843','liberthy','thor020132','eva022947','doreso999','jheamarie','khiel0801_40465','ghen0450']);
    function normalizeDiscordUsername(value) {
        return String(value || '').trim().replace(/^@+/, '').replace(/[.,!?;:]+$/, '').toLowerCase();
    }
    function statusMessageIdentity(entry) {
        return entry?.guild && entry?.channelId && entry?.messageId
            ? String(entry.guild)+':'+String(entry.channelId)+':'+String(entry.messageId)
            : String(entry?.key || '');
    }
    function upsertStatusMessage(record) {
        const identity=statusMessageIdentity(record);
        if(!identity) return false;
        const matches=data.statusUpdates.filter(entry=>statusMessageIdentity(entry)===identity);
        const existing=matches.shift() || null;
        // Remove any historical duplicate copies of this same Discord message.
        for(const duplicate of matches){data.statusUpdates.splice(data.statusUpdates.indexOf(duplicate),1);}
        if(existing){
            const changed=existing.status!==record.status || existing.content!==record.content || existing.author!==record.author ||
                existing.channelName!==record.channelName;
            const readState = existing.read === true;
            Object.assign(existing,record,{read:readState,detectedAt:existing.detectedAt||record.detectedAt});
            return changed || matches.length>0;
        }
        data.statusUpdates.unshift(record);
        return true;
    }
    function scanClientStatusMessages() {
        const route=currentRoute();
        if(!route) return;
        let changed=false;
        const messages=document.querySelectorAll('[role="article"][data-list-item-id*="chat-messages-"]');
        for(const node of messages){
            const raw=node.getAttribute('data-list-item-id')||'';
            const ids=raw.match(/chat-messages-(\d+)-(\d+)/);
            if(!ids) continue;
            const channelId=ids[1], messageId=ids[2];
            // A reply contains the quoted message's content node too. Only inspect
            // the content node whose ID belongs to this article's own message ID.
            const contentNode=[...node.querySelectorAll('[id^="message-content-"]')]
                .find(el=>el.id==='message-content-'+messageId && !el.closest('[id^="message-reply-context-"]'));
            if(!contentNode) continue;
            const content=(contentNode.innerText||contentNode.textContent||'').trim();
            if(!content) continue;
            const author=(node.querySelector('[id^="message-username-'+messageId+'"]')?.textContent||'Unknown sender').trim();
            const avatar = node.querySelector('img[src*="/avatars/"], img[srcset*="/avatars/"], img.avatar');
            const avatarSrc = [avatar?.getAttribute('src'), avatar?.getAttribute('srcset'), avatar?.currentSrc].filter(Boolean).join(' ');
            const avatarMatch = avatarSrc.match(/\/avatars\/(\d+)\//);
            const authorId = String(node.getAttribute('data-author-id') || node.querySelector('[data-author-id]')?.getAttribute('data-author-id') || avatarMatch?.[1] || '');
            if (isExcludedStatusAuthor(authorId, author)) continue;
            let status=null;
            if(/\b(?:STOPPED|STOPED|STOP)\b/i.test(content)) status='stopped';
            else if(/\b(?:PAUSED|PAUSE)\b/i.test(content)) status='paused';
            else if(/\b(?:CONTINUED|CONTINUE)\b/i.test(content)) status='continued';
            if(!status) continue;
            const key=String(route.guild)+':'+channelId+':'+messageId;
            const timeNode=node.querySelector('time[datetime]');
            const parsedTime=timeNode?.dateTime?Date.parse(timeNode.dateTime):NaN;
            const timestamp=Number.isFinite(parsedTime)?parsedTime:Date.now();
            const record={key,guild:route.guild,channelId,messageId,channelName:channelName(),author,authorId,status,content,timestamp,detectedAt:Date.now()};
            changed=upsertStatusMessage(record)||changed;
        }
        if(changed){save();if(panel.classList.contains('open')&&activeTab==='status')renderStatus();}
    }
    let statusScanQueued=false;
    function queueClientStatusScan(){
        if(statusScanQueued)return;
        statusScanQueued=true;
        requestAnimationFrame(()=>{statusScanQueued=false;scanClientStatusMessages();});
    }
    function queueMessageActivityScan() {
        if (messageScanQueued) return;
        messageScanQueued = true;
        requestAnimationFrame(() => { messageScanQueued = false; scanMessageActivity(); queueClientStatusScan(); });
    }
    const messageObserver = new MutationObserver(records=>{
        if(records.some(record=>record.type==='childList'||record.type==='characterData')){queueMessageActivityScan();queueClientStatusScan();}
    });
    messageObserver.observe(document.body, {subtree:true, childList:true, characterData:true});
    scanMessageActivity();
    queueClientStatusScan();

    // Global status monitoring. Capture live messages and messages loaded into channel history.
    let globalStatusMonitorAttached = false;
    let globalStatusDispatcher = null;
    let globalChannelStore = null;
    let globalStatusDiagnostics = { liveEvents: 0, historyEvents: 0, parsed: 0, captured: 0, ignored: 0, lastEventAt: 0 };
    let lastStatusDiagnosticLog = 0;

    function getDiscordWebpackRequire() {
        try {
            const chunks = window.webpackChunkdiscord_app;
            if (!Array.isArray(chunks)) return null;
            let webpackRequire = null;
            chunks.push([['dcsp_' + Date.now()], {}, req => { webpackRequire = req; }]);
            return webpackRequire;
        } catch (error) {
            console.warn('[super_discord] could not access Discord webpack runtime:', error);
            return null;
        }
    }

    function discoverGlobalStatusDependencies() {
        const webpackRequire = getDiscordWebpackRequire();
        if (!webpackRequire?.c) return false;
        const dispatchers = [];
        let channelStore = null;
        for (const module of Object.values(webpackRequire.c)) {
            const exp = module?.exports;
            if (!exp) continue;
            const candidates = [exp, exp.default];
            if (typeof exp === 'object' || typeof exp === 'function') {
                try { candidates.push(...Object.values(exp)); } catch {}
            }
            for (const candidate of candidates) {
                if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) continue;
                if (typeof candidate.subscribe === 'function' &&
                    typeof candidate.unsubscribe === 'function' &&
                    typeof candidate.dispatch === 'function') {
                    const score = (candidate._subscriptions && typeof candidate._subscriptions === 'object' ? 4 : 0) +
                        (candidate._actionHandlers ? 2 : 0) +
                        (candidate.waitFor ? 1 : 0);
                    dispatchers.push({ candidate, score });
                }
                if (!channelStore && typeof candidate.getChannel === 'function') channelStore = candidate;
            }
        }
        dispatchers.sort((a,b) => b.score - a.score);
        globalStatusDispatcher = dispatchers[0]?.candidate || null;
        globalChannelStore = channelStore;
        return !!globalStatusDispatcher;
    }

    function resolveStatusGuildId(message, event) {
        const direct = message?.guild_id || message?.guildId || event?.guild_id || event?.guildId || event?.guild?.id;
        if (direct) return String(direct);
        const channelId = String(message?.channel_id || message?.channelId || event?.channelId || event?.channel_id || event?.channel?.id || '');
        try {
            const channel = globalChannelStore?.getChannel?.(channelId);
            const guildId = channel?.guild_id || channel?.guildId;
            if (guildId) return String(guildId);
        } catch {}
        const route = currentRoute();
        return route?.id === channelId ? String(route.guild) : '';
    }

    const escapeStatusKeyword = word => String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    function getStatusFromContent(value) {
        const content = String(value || '').replace(/\s+/g, ' ').trim();
        if (!content) return null;
        if (/\b(?:STOPPED|STOPED|STOP)\b/i.test(content)) return 'stopped';
        if (/\b(?:PAUSED|PAUSE)\b/i.test(content)) return 'paused';
        if (/\b(?:CONTINUED|CONTINUE)\b/i.test(content)) return 'continued';
        for (const word of (data.statusKeywords || [])) {
            if (new RegExp('(^|[^a-z0-9])' + escapeStatusKeyword(word) + '([^a-z0-9]|$)', 'i').test(content)) return 'custom';
        }
        return null;
    }

    function unwrapDiscordMessage(rawMessage) {
        let value = rawMessage;
        for (let depth = 0; depth < 5 && value && typeof value === 'object'; depth++) {
            if (Array.isArray(value)) return null;
            if (value.message && typeof value.message === 'object') { value = value.message; continue; }
            if (value.data && typeof value.data === 'object') { value = value.data; continue; }
            if (value.payload && typeof value.payload === 'object') { value = value.payload; continue; }
            break;
        }
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    }

    function captureStatusMessage(rawMessage, event = {}, source = 'live') {
        const message = unwrapDiscordMessage(rawMessage);
        if (!message || typeof message !== 'object') { globalStatusDiagnostics.ignored++; return false; }
        const channelId = String(message.channel_id || message.channelId || event.channel_id || event.channelId || '');
        const messageId = String(message.id || message.message_id || '');
        if (!channelId || !messageId) { globalStatusDiagnostics.ignored++; return false; }
        const authorId = String(message.author?.id || message.author_id || '');
        const author = message.author?.global_name || message.author?.globalName ||
            message.author?.username || message.author?.name || 'Unknown sender';
        if (isExcludedStatusAuthor(authorId, author)) { globalStatusDiagnostics.ignored++; return false; }
        const content = String(message.content || '').trim();
        const status = getStatusFromContent(content);
        if (!status) { globalStatusDiagnostics.ignored++; return false; }
        const guildId = resolveStatusGuildId({...message, channel_id:channelId}, event);
        if (!guildId) { globalStatusDiagnostics.ignored++; return false; }

        globalStatusDiagnostics.parsed++;
        const key = guildId + ':' + channelId + ':' + messageId;
        const parsedTime = Date.parse(message.timestamp || message.edited_timestamp || '');
        const timestamp = Number.isFinite(parsedTime) ? parsedTime : discordCreatedAt(messageId) || Date.now();
        const route = currentRoute();
        let resolvedChannelName = route?.id === channelId ? channelName() : '';
        if (!resolvedChannelName) {
            try {
                const channel = globalChannelStore?.getChannel?.(channelId);
                resolvedChannelName = channel?.name || channel?.threadMetadata?.name || channel?.thread_metadata?.name || '';
            } catch {}
        }
        if (!resolvedChannelName) resolvedChannelName = 'Channel ' + channelId;
        const matchedCustomWord = status === 'custom' ? data.statusKeywords.find(word => new RegExp('(^|[^a-z0-9])' + escapeStatusKeyword(word) + '([^a-z0-9]|$)', 'i').test(content)) : '';
        const record = {
            key, guild: guildId, channelId, messageId,
            channelName: resolvedChannelName, author, authorId, status, statusKeyword:matchedCustomWord || '', content, timestamp,
            detectedAt: Date.now(), source
        };
        if (!upsertStatusMessage(record)) return false;
        
        save();
        globalStatusDiagnostics.captured++;
        if (panel.classList.contains('open') && activeTab === 'status') renderStatus();
        return true;
    }

    // Reuse the shared Dispute Team username roster and normalization helper.
    function captureDisputeTeamMention(payload) {
        const message = unwrapDiscordMessage(payload);
        if (!message || !Array.isArray(message.mentions) || !message.mentions.length) return false;
        const matchedMembers = message.mentions.filter(member => {
            const username = normalizeDiscordUsername(member?.username || member?.user?.username);
            return username && disputeTeamUsernames.has(username);
        });
        if (!matchedMembers.length) return false;
        const channelId = String(message.channel_id || message.channelId || payload?.channel_id || payload?.channelId || '');
        const guildId = resolveStatusGuildId({...message, channel_id:channelId}, payload || {});
        if (!channelId || !guildId) return false;
        const entries = ['channels','tickety'].flatMap(tab =>
            data[tab].filter(entry => String(entry.guild) === guildId && String(entry.id) === channelId)
                .map(entry => ({entry,tab}))
        );
        if (!entries.length) return false;
        const now = Date.now();
        const messageId = String(message.id || message.message_id || '');
        const memberNames = [...new Set(matchedMembers.map(member =>
            normalizeDiscordUsername(member?.username || member?.user?.username)
        ))];
        let changed = false;
        for (const {entry} of entries) {
            const known = Array.isArray(entry.teamMentionMessageIds) ? entry.teamMentionMessageIds : [];
            if (messageId && known.includes(messageId)) continue;
            entry.mentioned = true;
            entry.unread = true;
            entry.activity = true;
            entry.teamMentionDetectedAt = now;
            entry.teamMentionMembers = memberNames;
            if (messageId) entry.teamMentionMessageIds = [...known, messageId].slice(-200);
            changed = true;
        }
        if (!changed) return false;
        save();
        updateNotificationIndicators();
        if (panel.classList.contains('open')) renderAll();
        console.info('[super_discord] Dispute Team mention captured:', {channelId, guildId, members:memberNames});
        return true;
    }

    function captureGlobalStatusMessage(payload) {
        monitorMessage(payload,'live');
        globalStatusDiagnostics.liveEvents++;
        globalStatusDiagnostics.lastEventAt = Date.now();
        const message = unwrapDiscordMessage(payload);
        if (message) captureStatusMessage(message, payload || {}, 'live');
        else globalStatusDiagnostics.ignored++;
        logStatusDiagnostics(false);
    }

    function captureLoadedStatusHistory(payload) {
        monitorHistory(payload,'history');
        globalStatusDiagnostics.historyEvents++;
        globalStatusDiagnostics.lastEventAt = Date.now();
        if (!payload || typeof payload !== 'object') return;
        const channelId = String(payload.channelId || payload.channel_id || payload.channel?.id || payload.channel?.channel_id || '');
        const messages = new Map();
        const visit = (value, depth = 0) => {
            if (!value || depth > 4) return;
            if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
            if (typeof value !== 'object') return;
            if (value.id && (value.channel_id || value.channelId || value.content !== undefined)) { messages.set(String(value.id), value); return; }
            for (const key of ['messages','message','jump','around','before','after','threads','data','payload']) if (value[key] && typeof value[key] === 'object') visit(value[key], depth + 1);
        };
        visit(payload);
        for (const message of messages.values()) captureStatusMessage({...message, channel_id:message.channel_id || message.channelId || channelId}, {...payload, channelId}, 'history');
        logStatusDiagnostics(false);
    }

    function logStatusDiagnostics(force = false) {
        const now = Date.now();
        if (!force && now - lastStatusDiagnosticLog < 30000) return;
        lastStatusDiagnosticLog = now;
        console.info('[super_discord] status monitor diagnostics:', {...globalStatusDiagnostics, listenersRegistered:globalStatusMonitorAttached, eventDeliveryConfirmed:globalStatusDiagnostics.liveEvents > 0 || globalStatusDiagnostics.historyEvents > 0});
    }


    function addKeywordMonitorChannel(){const r=currentRoute();if(!r){showToast('Open a channel or thread first.','error');return;}data.keywordChannels=Array.isArray(data.keywordChannels)?data.keywordChannels:[];if(data.keywordChannels.some(x=>String(x.id)===r.id&&String(x.guild)===r.guild)){showToast('Already monitored.','error');return;}data.keywordChannels.push({id:r.id,guild:r.guild,name:channelName(),addedAt:Date.now()});save();renderKeywordMonitor();showToast('Added to Keyword Monitor.');}
    function addKeywordMonitorWord(){data.keywordMonitorWords=Array.isArray(data.keywordMonitorWords)?data.keywordMonitorWords:[];const w=refs.monitor.word.value.trim();if(!w)return;if(data.keywordMonitorWords.some(x=>x.toLowerCase()===w.toLowerCase())){showToast('Word already exists.','error');return;}data.keywordMonitorWords.push(w);refs.monitor.word.value='';save();renderKeywordMonitor();}
    function renderKeywordMonitor(){if(!refs.monitor?.channels)return;data.keywordChannels=Array.isArray(data.keywordChannels)?data.keywordChannels:[];data.keywordMonitorWords=Array.isArray(data.keywordMonitorWords)?data.keywordMonitorWords:[];data.keywordMatches=Array.isArray(data.keywordMatches)?data.keywordMatches:[];const r=currentRoute();refs.monitor.channelName.value=r?channelName()+' · '+r.id:'Open a channel first';refs.monitor.channels.replaceChildren();for(const ch of data.keywordChannels){const row=document.createElement('div');row.className='dcsp-item';const label=document.createElement('span');label.className='dcsp-name';label.textContent=ch.name+' · '+ch.id;const del=document.createElement('button');del.className='dcsp-action';del.textContent='Remove';del.onclick=()=>{data.keywordChannels=data.keywordChannels.filter(x=>x.id!==ch.id||x.guild!==ch.guild);save();renderKeywordMonitor();};row.append(label,del);refs.monitor.channels.append(row);}const words=document.createElement('div');words.className='dcsp-item';words.style.flexWrap='wrap';words.textContent='Keywords: ';for(const word of data.keywordMonitorWords){const chip=document.createElement('span');chip.textContent=word;chip.style.cssText='margin:3px 6px;padding:4px 7px;border:1px solid #4b5261;border-radius:5px;background:#20242c';const remove=document.createElement('button');remove.className='dcsp-action';remove.textContent='×';remove.title='Remove '+word;remove.onclick=()=>{data.keywordMonitorWords=data.keywordMonitorWords.filter(x=>x!==word);save();renderKeywordMonitor();};chip.append(remove);words.append(chip);}refs.monitor.channels.append(words);refs.monitor.list.replaceChildren();const matches=data.keywordMatches.slice().sort((a,b)=>b.timestamp-a.timestamp);refs.monitor.count.textContent=matches.length+' matches';if(!matches.length){const e=document.createElement('div');e.className='dcsp-empty';e.textContent='No keyword matches captured yet.';refs.monitor.list.append(e);return;}for(const m of matches.slice(0,300)){const card=document.createElement('div');card.className='dcsp-item';const info=document.createElement('div');info.className='dcsp-name-wrap';const title=document.createElement('div');title.className='dcsp-name';title.textContent=m.channelName;const content=document.createElement('div');content.className='dcsp-meta';content.textContent=m.content;const meta=document.createElement('div');meta.className='dcsp-meta';meta.textContent=m.author+' · '+m.matchedWords.join(', ')+' · '+new Date(m.timestamp).toLocaleString();info.append(title,content,meta);const open=document.createElement('button');open.className='dcsp-action';open.textContent='Open';open.onclick=()=>{history.pushState(history.state,'','/channels/'+m.guild+'/'+m.channelId);window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));};card.append(info,open);refs.monitor.list.append(card);}}
    function monitorMessage(raw,source='live',fallback=''){const m=unwrapDiscordMessage(raw);if(!m)return false;const channelId=String(m.channel_id||m.channelId||fallback||''),messageId=String(m.id||m.message_id||'');if(!channelId||!messageId)return false;data.keywordChannels=Array.isArray(data.keywordChannels)?data.keywordChannels:[];const selected=data.keywordChannels.find(x=>String(x.id)===channelId);const guild=resolveStatusGuildId({...m,channel_id:channelId},{})||String(selected?.guild||'');if(!guild)return false;const ch=data.keywordChannels.find(x=>String(x.id)===channelId&&String(x.guild)===guild);if(!ch)return false;const content=String(m.content||'').trim();if(!content)return false;data.keywordMonitorWords=Array.isArray(data.keywordMonitorWords)?data.keywordMonitorWords:[];const matchedWords=data.keywordMonitorWords.filter(w=>new RegExp('(^|[^a-z0-9])'+escapeStatusKeyword(w).replace(/\s+/g,'\\s+')+'([^a-z0-9]|$)','i').test(content));if(!matchedWords.length)return false;const key=guild+':'+channelId+':'+messageId;data.keywordMatches=Array.isArray(data.keywordMatches)?data.keywordMatches:[];if(data.keywordMatches.some(x=>x.key===key))return false;const parsed=Date.parse(m.timestamp||'');const author=m.author?.global_name||m.author?.username||m.author?.name||'Unknown sender';data.keywordMatches.unshift({key,guild,channelId,messageId,channelName:ch.name||('Channel '+channelId),author,content,matchedWords,timestamp:Number.isFinite(parsed)?parsed:(discordCreatedAt(messageId)||Date.now()),source});if(data.keywordMatches.length>1000)data.keywordMatches.length=1000;save();if(panel.classList.contains('open')&&activeTab==='monitor')renderKeywordMonitor();return true;}
    function monitorHistory(payload,source='history'){if(!payload||typeof payload!=='object')return;const fallback=String(payload.channelId||payload.channel_id||payload.channel?.id||'');const walk=(v,d=0)=>{if(!v||d>5)return;if(Array.isArray(v)){v.forEach(x=>walk(x,d+1));return;}if(typeof v!=='object')return;if(v.id&&(v.channel_id||v.channelId||v.content!==undefined)){monitorMessage({...v,channel_id:v.channel_id||v.channelId||fallback},source,fallback);return;}for(const k of ['messages','message','data','payload','jump','around','before','after'])if(v[k]&&typeof v[k]==='object')walk(v[k],d+1);};walk(payload);}
    function installMessageApiObserver(){try{const target=pageWindow;if(!target?.fetch||target.fetch.__dcspMonitor)return;const original=target.fetch;const wrapped=function(...args){const req=args[0],url=String(typeof req==='string'?req:(req?.url||''));const match=url.match(new RegExp('^(?:https?://discord\\.com)?/api/v[0-9]+/channels/([0-9]+)/messages(?:\\?|$)','i'));const result=original.apply(this,args);if(!match)return result;return result.then(response=>{try{response.clone().json().then(body=>{const arr=Array.isArray(body)?body:(Array.isArray(body?.messages)?body.messages:[]);arr.forEach(m=>monitorMessage(m,'api',match[1]));}).catch(()=>{});}catch{}return response;});};wrapped.__dcspMonitor=true;target.fetch=wrapped;console.info('[super_discord] keyword monitor API response observer installed; no extra requests.');}catch(e){console.warn('[super_discord] API observer unavailable:',e);}}
    function startGlobalStatusMonitor() {
        if (globalStatusMonitorAttached) return true;
        if (!discoverGlobalStatusDependencies()) {
            console.warn('[super_discord] global status monitor unavailable; DOM/history monitoring remains active.');
            return false;
        }
        try {
            globalStatusDispatcher.subscribe('MESSAGE_CREATE', captureGlobalStatusMessage);
            globalStatusDispatcher.subscribe('MESSAGE_CREATE', captureDisputeTeamMention);
            globalStatusDispatcher.subscribe('LOAD_MESSAGES_SUCCESS', captureLoadedStatusHistory);
            installMessageApiObserver();
            globalStatusMonitorAttached = true;
            console.log('[super_discord] global MESSAGE_CREATE and LOAD_MESSAGES_SUCCESS listeners registered; event delivery is not confirmed until diagnostics show incoming events.');
            logStatusDiagnostics(true);
            return true;
        } catch (error) {
            console.warn('[super_discord] could not subscribe to Discord message events:', error);
            return false;
        }
    }

    // Discord may initialize its Flux dispatcher after document-idle.
    databaseReady.then(() => {
        installMessageApiObserver();
        if (startGlobalStatusMonitor()) return;
        let attempts = 0;
        const retry = setInterval(() => {
            attempts++;
            if (startGlobalStatusMonitor() || attempts >= 30) clearInterval(retry);
        }, 1000);
    }).catch(error => console.warn('[super_discord] database initialization delayed global monitoring:', error));

    // Detect unread and mention states from Discord's rendered channel/thread sidebar.
    // Discord renders these as [data-list-item-id="channels___<ID>"], not anchor hrefs.
    function scanDiscordUnreadState() {
        let changed = false;
        const entries = [...data.channels, ...data.tickety];
        for (const node of document.querySelectorAll('[data-list-item-id^="channels___"]')) {
            const rawId = node.getAttribute('data-list-item-id') || '';
            const id = rawId.slice('channels___'.length);
            if (!/^\d+$/.test(id)) continue;
            const savedEntries = entries.filter(item => String(item.id) === id);
            if (!savedEntries.length) continue;
            // The numeric badge inside this exact thread row is authoritative.
            // Do not infer state from the thread name, aria labels, or generic unread classes.
            const badge = node.querySelector('[class*="channelInfo"] [class*="mentionsBadge"] [class*="numberBadge"]') ||
                node.querySelector('[class*="mentionsBadge"] [class*="numberBadge"]');
            const badgeText = badge?.textContent?.trim() || '';
            const badgeCount = /^\d+$/.test(badgeText) ? Number(badgeText) : 0;
            const hasBadge = !!badge && badgeCount > 0;
            for (const entry of savedEntries) {
                const nextMentioned = hasBadge;
                const nextUnread = hasBadge;
                if (!!entry.mentioned !== nextMentioned) { entry.mentioned = nextMentioned; changed = true; }
                if (!!entry.unread !== nextUnread) { entry.unread = nextUnread; changed = true; }
                // Preserve independently detected activity; a missing sidebar badge
                // does not prove that the user has handled a new message.
            }
        }
        if (changed) {
            save();
            updateNotificationIndicators();
            if (panel.classList.contains('open')) renderAll();
        }
    }
    let unreadScanQueued = false;
    const unreadObserver = new MutationObserver(records => {
        // Ignore message-list and unrelated UI mutations; only sidebar changes trigger a scan.
        const relevant = records.some(record => {
            const target = record.target?.nodeType === 1 ? record.target : record.target?.parentElement;
            if (target?.closest?.('#channels')) return true;
            return [...(record.addedNodes || []), ...(record.removedNodes || [])].some(node =>
                node.nodeType === 1 && (node.id === 'channels' || node.querySelector?.('#channels'))
            );
        });
        if (!relevant || unreadScanQueued) return;
        unreadScanQueued = true;
        requestAnimationFrame(() => { unreadScanQueued = false; scanDiscordUnreadState(); });
    });
    unreadObserver.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['aria-label','class','title'],characterData:true});
    scanDiscordUnreadState();
    // No interval polling: react only to Discord sidebar mutations and navigation.
    window.addEventListener('popstate', () => { scanDiscordUnreadState(); queueMessageActivityScan(); });

    let pendingTicketClose = null;
    // Capture the channel Discord creates after the Monitoring Issues button is clicked.
    let pendingMonitoringCapture = null;
    setInterval(() => {
        if (!pendingMonitoringCapture) return;
        if (Date.now() - pendingMonitoringCapture.startedAt > 60000) {
            pendingMonitoringCapture = null;
            return;
        }
        const route = currentRoute();
        if (!route || (route.guild === pendingMonitoringCapture.before.guild && route.id === pendingMonitoringCapture.before.id)) {
            pendingMonitoringCapture.candidate = null;
            pendingMonitoringCapture.candidateSince = 0;
            return;
        }
        const key = route.guild + ':' + route.id;
        if (pendingMonitoringCapture.candidate !== key) {
            pendingMonitoringCapture.candidate = key;
            pendingMonitoringCapture.candidateSince = Date.now();
            return;
        }
        if (Date.now() - pendingMonitoringCapture.candidateSince < 900) return;
        const now = Date.now();
        if (!data.tickety.some(item => item.guild === route.guild && item.id === route.id)) {
            data.tickety.push({
                id: route.id,
                guild: route.guild,
                name: channelName(),
                addedAt: now,
                createdAt: discordCreatedAt(route.id),
                lastVisitedAt: now,
                lastMessageId: latestVisibleMessageId()
            });
            save();
            if (panel.classList.contains('open')) renderAll();
            status.textContent = 'Monitoring Issues channel added to Tickety · v' + VERSION;
            setTimeout(() => { status.textContent = 'super_discord is running · v' + VERSION; }, 2500);
        }
        pendingMonitoringCapture = null;
    }, 250);
    document.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        const label = (button.innerText || button.textContent || '').replace(/\s+/g,' ').replace('🔒','').trim();
        const route = currentRoute();
        if (label === 'Monitoring Issues') {
            pendingMonitoringCapture = {
                before: route || {guild:'', id:''},
                startedAt: Date.now(),
                candidate: null,
                candidateSince: 0
            };
        }
        if (label === 'Save Changes' && route) {
            const renamedInput = document.querySelector('input[name="thread-name"]');
            const renamedName = renamedInput?.value?.trim();
            if (renamedName) {
                let renamed = false;
                for (const tab of ['channels','tickety','history']) {
                    for (const entry of data[tab]) {
                        if (entry.guild === route.guild && entry.id === route.id && entry.name !== renamedName) {
                            entry.name = renamedName;
                            renamed = true;
                        }
                    }
                }
                if (renamed) {
                    save();
                    if (panel.classList.contains('open')) renderAll();
                    status.textContent = 'Channel name updated · v' + VERSION;
                    setTimeout(() => { status.textContent = 'super_discord is running · v' + VERSION; }, 2500);
                }
            }
        }
        if (label === 'Close' && route && data.tickety.some(x=>x.guild===route.guild && x.id===route.id)) {
            pendingTicketClose = {guild:route.guild,id:route.id,at:Date.now()};
            return;
        }
        if (label === 'Submit' && pendingTicketClose && Date.now()-pendingTicketClose.at < 30000) {
            const pending = pendingTicketClose; pendingTicketClose = null;
            setTimeout(() => {
                const index = data.tickety.findIndex(x=>x.guild===pending.guild && x.id===pending.id);
                if (index < 0) return;
                const [closedEntry] = data.tickety.splice(index,1);
                closedEntry.closedAt = Date.now();
                closedEntry.sourceTab = 'tickety';
                closedEntry.archiveId = String(closedEntry.guild)+':'+String(closedEntry.id)+':'+String(closedEntry.closedAt);
                closedEntry.closeReason = 'Ticket closed through Close → Submit';
                data.history.unshift(closedEntry);
                save();
                if (panel.classList.contains('open')) renderAll();
            }, 1200);
        }
    }, true);
    function navigate(entry,tab) {
        entry.lastVisitedAt=Date.now();if(tab==='tickety'){entry.uploadActivity=false;entry.uploadClearedAt=Date.now();}entry.activity=false;entry.activityClearedAt=Date.now();entry.unread=false;entry.mentioned=false;entry.unreadClearedAt=Date.now();save();
        collapse();
        const path='/channels/'+entry.guild+'/'+entry.id;
        if(location.pathname!==path){history.pushState(history.state,'',path);window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));}
    }
    for(const tab of ['channels','tickety','history','status']){
        refs[tab].search.addEventListener('input',()=>render(tab));
        refs[tab].sort.addEventListener('change',()=>render(tab));
        if (!refs[tab].add) continue;
        refs[tab].add.addEventListener('click',()=>{
            const route=currentRoute();
            if(!route){showToast('Open a Discord channel or thread first.','error');return;}
            if(data[tab].some(c=>c.id===route.id&&c.guild===route.guild)){showToast('This channel is already saved in '+(tab==='tickety'?'Tickety':'Channels')+'.','error');return;}
            const now=Date.now();
            data[tab].push({id:route.id,guild:route.guild,name:channelName(),addedAt:now,createdAt:discordCreatedAt(route.id),lastVisitedAt:null,lastMessageId:latestVisibleMessageId()});
            save();render(tab);
            showToast('Added to '+(tab==='tickety'?'Tickety':'Channels')+'.','success');
        });
    }

    window.addEventListener('resize',()=>{applyPosition();positionPanel();});
    window.addEventListener('scroll',positionPanel,true);
    console.log('[super_discord] v'+VERSION+' loaded successfully.');
    } catch (error) {
        console.error('[super_discord] startup failed:', error);
        const showError = () => {
            const box = document.createElement('div');
            box.id = 'dcsp-fatal-error';
            box.textContent = 'Super Discord failed to start: ' + (error && error.message ? error.message : String(error));
            box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width: min(600px,90vw);padding:12px 16px;background:#8b2028;color:#fff;border:2px solid #ff737d;border-radius:8px;font:13px/1.4 Arial,sans-serif;box-shadow:0 4px 18px #0008';
            (document.body || document.documentElement).appendChild(box);
        };
        if (document.body || document.documentElement) showError();
        else document.addEventListener('DOMContentLoaded', showError, {once:true});
    }
})();