// ==UserScript==
// @name         Super Discord
// @namespace    doreso999-crypto
// @version      1.2.0
// @description  Discord channel shortcuts and Tickety tab with running status indicator
// @match        https://discord.com/*
// @match        https://ptb.discord.com/*
// @match        https://canary.discord.com/*
// @grant        GM_addStyle
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/doreso999-crypto/super_discord/main/Discord-Channel-Shortcut-Pro.user.js
// @downloadURL  https://raw.githubusercontent.com/doreso999-crypto/super_discord/main/Discord-Channel-Shortcut-Pro.user.js
// ==/UserScript==

(function () {
    'use strict';

    if (document.getElementById('dcsp-root')) return;

    const VERSION = '1.2.0';
    const KEY = 'dcsp_v1_data';

    let data;
    try {
        data = JSON.parse(localStorage.getItem(KEY) || '{}');
    } catch {
        data = {};
    }

    data.channels = Array.isArray(data.channels) ? data.channels : [];
    data.position = data.position || {
        left: window.innerWidth - 74,
        top: window.innerHeight - 74
    };

    const save = () =>
        localStorage.setItem(KEY, JSON.stringify(data));

    const currentRoute = () => {
        const match = location.pathname.match(/^\/channels\/(\d+)\/(\d+)/);
        return match ? { guild: match[1], id: match[2] } : null;
    };

    function channelName() {
        const selectors = [
            '[data-channel-name]',
            'main h1',
            'header h1',
            'section[aria-label] h1'
        ];

        for (const selector of selectors) {
            const el = document.querySelector(selector);
            const name = el?.getAttribute('data-channel-name')
                || el?.textContent?.trim();

            if (name && name.length < 100) {
                return name.replace(/^#\s*/, '');
            }
        }

        return 'Channel ' + (currentRoute()?.id || '');
    }

    GM_addStyle(`
        #dcsp-status {
            position: fixed;
            left: 12px;
            top: 10px;
            z-index: 999998;
            padding: 5px 8px;
            border: 1px solid #3f4147;
            border-radius: 5px;
            background: rgba(35, 36, 40, .88);
            color: #b5bac1;
            font: 11px/1.3 Arial, sans-serif;
            pointer-events: none;
            user-select: none;
        }

        #dcsp-status::before {
            content: '';
            display: inline-block;
            width: 6px;
            height: 6px;
            margin-right: 6px;
            border-radius: 50%;
            background: #23a559;
            vertical-align: 1px;
        }

        #dcsp-root {
            position: fixed;
            z-index: 999999;
            width: 50px;
            height: 50px;
        }

        #dcsp-toggle {
            width: 50px;
            height: 50px;
            border: 0;
            border-radius: 50%;
            background: #5865f2;
            color: white;
            font-size: 23px;
            font-weight: bold;
            cursor: pointer;
            box-shadow: 0 4px 15px #0006;
            transition: transform .15s, background .15s;
            touch-action: none;
        }

        #dcsp-toggle:hover {
            background: #4752c4;
            transform: scale(1.07);
        }

        #dcsp-panel {
            position: fixed;
            display: none;
            flex-direction: column;
            width: min(280px, calc(100vw - 20px));
            max-height: calc(100vh - 20px);
            overflow: hidden;
            background: #2b2d31;
            color: #f2f3f5;
            border: 1px solid #3f4147;
            border-radius: 12px;
            box-shadow: 0 8px 30px #0008;
            z-index: 1000000;
            box-sizing: border-box;
        }

        #dcsp-panel.open {
            display: flex;
            animation: dcsp-in .14s ease-out;
        }

        @keyframes dcsp-in {
            from {
                opacity: 0;
                transform: translateY(5px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }

        .dcsp-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-shrink: 0;
            padding: 13px;
            background: #232428;
            font-size: 14px;
            font-weight: bold;
        }

        .dcsp-header button {
            border: 0;
            background: transparent;
            color: #b5bac1;
            cursor: pointer;
            font-size: 20px;
        }

        .dcsp-header button:hover {
            color: white;
        }

        .dcsp-tabs {
            display: flex;
            flex-shrink: 0;
            gap: 6px;
            padding: 9px 10px 0;
            background: #2b2d31;
        }

        .dcsp-tab {
            flex: 1;
            padding: 8px 10px;
            border: 0;
            border-bottom: 2px solid transparent;
            border-radius: 5px 5px 0 0;
            background: transparent;
            color: #b5bac1;
            cursor: pointer;
            font-size: 12px;
            font-weight: 600;
        }

        .dcsp-tab.active {
            border-bottom-color: #5865f2;
            background: #383a40;
            color: #ffffff;
        }

        .dcsp-tab-panel {
            display: none;
            flex-direction: column;
            min-height: 0;
            flex: 1;
        }

        .dcsp-tab-panel.active {
            display: flex;
        }

        #dcsp-tickety-content {
            min-height: 140px;
            padding: 18px 12px;
            color: #b5bac1;
            font-size: 12px;
            text-align: center;
        }

        #dcsp-search {
            box-sizing: border-box;
            width: calc(100% - 20px);
            flex-shrink: 0;
            margin: 10px;
            padding: 10px;
            border: 1px solid #41434a;
            border-radius: 6px;
            outline: none;
            background: #1e1f22;
            color: white;
            font-size: 13px;
        }

        #dcsp-search:focus {
            border-color: #5865f2;
        }

        #dcsp-list {
            overflow-y: auto;
            min-height: 0;
            flex: 1;
            padding: 0 8px 8px;
            overscroll-behavior: contain;
        }

        .dcsp-item {
            display: flex;
            align-items: center;
            gap: 7px;
            padding: 9px;
            margin-bottom: 3px;
            border-radius: 6px;
            cursor: pointer;
            font-size: 13px;
            min-width: 0;
        }

        .dcsp-item:hover {
            background: #404249;
        }

        .dcsp-hash {
            color: #949ba4;
            font-size: 17px;
            flex-shrink: 0;
        }

        .dcsp-name {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .dcsp-action {
            flex-shrink: 0;
            opacity: 0;
            border: 0;
            background: transparent;
            cursor: pointer;
            font-size: 14px;
            padding: 3px;
        }

        .dcsp-item:hover .dcsp-action {
            opacity: 1;
        }

        .dcsp-rename {
            color: #b5bac1;
        }

        .dcsp-rename:hover {
            color: #ffffff;
        }

        .dcsp-remove {
            color: #ed4245;
        }

        .dcsp-remove:hover {
            color: #ff7779;
        }

        #dcsp-add {
            flex-shrink: 0;
            margin: 8px 10px 10px;
            padding: 10px;
            border: 0;
            border-radius: 6px;
            background: #5865f2;
            color: white;
            cursor: pointer;
            font-size: 13px;
            font-weight: bold;
        }

        #dcsp-add:hover {
            background: #4752c4;
        }

        .dcsp-empty {
            padding: 18px 8px;
            text-align: center;
            color: #949ba4;
            font-size: 12px;
        }

        @media (hover: none) {
            .dcsp-action {
                opacity: 1;
            }
        }
    `);

    const root = document.createElement('div');
    root.id = 'dcsp-root';

    root.innerHTML = `
        <div id="dcsp-panel">
            <div class="dcsp-header">
                <span>CHANNEL SHORTCUTS</span>
                <button id="dcsp-close" title="Minimize">−</button>
            </div>
            <div class="dcsp-tabs" role="tablist" aria-label="Shortcut sections">
                <button class="dcsp-tab active" id="dcsp-tab-channels" role="tab" aria-selected="true">Channels</button>
                <button class="dcsp-tab" id="dcsp-tab-tickety" role="tab" aria-selected="false">Tickety</button>
            </div>
            <section class="dcsp-tab-panel active" id="dcsp-channels-panel" role="tabpanel">
                <input id="dcsp-search"
                    placeholder="Search channels..."
                    autocomplete="off">
                <div id="dcsp-list"></div>
                <button id="dcsp-add">+ Add Current Channel</button>
            </section>
            <section class="dcsp-tab-panel" id="dcsp-tickety-panel" role="tabpanel">
                <div id="dcsp-tickety-content">Tickety tab</div>
            </section>
        </div>
        <button id="dcsp-toggle" title="Channel Shortcuts">#</button>
    `;

    document.body.appendChild(root);

    const status = document.createElement('div');
    status.id = 'dcsp-status';
    status.textContent = 'super_discord is running · v' + VERSION;
    status.setAttribute('aria-label', 'super_discord is running, version ' + VERSION);
    document.body.appendChild(status);

    const panel = root.querySelector('#dcsp-panel');
    const toggle = root.querySelector('#dcsp-toggle');
    const search = root.querySelector('#dcsp-search');
    const list = root.querySelector('#dcsp-list');
    const add = root.querySelector('#dcsp-add');
    const channelsTab = root.querySelector('#dcsp-tab-channels');
    const ticketyTab = root.querySelector('#dcsp-tab-tickety');
    const channelsPanel = root.querySelector('#dcsp-channels-panel');
    const ticketyPanel = root.querySelector('#dcsp-tickety-panel');

    function activateTab(name) {
        const channelsActive = name === 'channels';
        channelsTab.classList.toggle('active', channelsActive);
        ticketyTab.classList.toggle('active', !channelsActive);
        channelsTab.setAttribute('aria-selected', String(channelsActive));
        ticketyTab.setAttribute('aria-selected', String(!channelsActive));
        channelsPanel.classList.toggle('active', channelsActive);
        ticketyPanel.classList.toggle('active', !channelsActive);
        requestAnimationFrame(positionPanel);
    }

    channelsTab.addEventListener('click', () => activateTab('channels'));
    ticketyTab.addEventListener('click', () => activateTab('tickety'));

    function applyPosition() {
        const maxLeft = Math.max(0, window.innerWidth - 50);
        const maxTop = Math.max(0, window.innerHeight - 50);

        const left = Math.max(0, Math.min(
            Number(data.position.left ?? window.innerWidth - 74),
            maxLeft
        ));

        const top = Math.max(0, Math.min(
            Number(data.position.top ?? window.innerHeight - 74),
            maxTop
        ));

        root.style.left = `${left}px`;
        root.style.top = `${top}px`;
        root.style.right = 'auto';
        root.style.bottom = 'auto';

        data.position = { left, top };
    }

    applyPosition();

    function positionPanel() {
        if (!panel.classList.contains('open')) return;

        const rect = toggle.getBoundingClientRect();
        const margin = 10;
        const gap = 12;

        const panelWidth = Math.min(280, window.innerWidth - margin * 2);

        const spaceAbove = rect.top - gap - margin;
        const spaceBelow = window.innerHeight - rect.bottom - gap - margin;

        const openAbove = spaceAbove >= spaceBelow;
        const availableHeight = Math.max(
            120,
            openAbove ? spaceAbove : spaceBelow
        );

        panel.style.width = `${panelWidth}px`;
        panel.style.maxHeight = `${availableHeight}px`;

        const left = Math.max(
            margin,
            Math.min(
                rect.right - panelWidth,
                window.innerWidth - panelWidth - margin
            )
        );

        panel.style.left = `${left}px`;
        panel.style.right = 'auto';

        if (openAbove) {
            panel.style.top = 'auto';
            panel.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        } else {
            panel.style.bottom = 'auto';
            panel.style.top = `${rect.bottom + gap}px`;
        }
    }

    function expand() {
        panel.classList.add('open');
        toggle.textContent = '×';
        render();
        requestAnimationFrame(positionPanel);
    }

    function collapse() {
        panel.classList.remove('open');
        toggle.textContent = '#';
        search.value = '';
    }

    toggle.addEventListener('click', () => {
        panel.classList.contains('open') ? collapse() : expand();
    });

    root.querySelector('#dcsp-close').addEventListener('click', collapse);

    document.addEventListener('pointerdown', event => {
        if (
            panel.classList.contains('open') &&
            !root.contains(event.target) &&
            !panel.contains(event.target)
        ) {
            collapse();
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') collapse();
    });

    function render() {
        const query = search.value.toLowerCase().trim();

        const channels = data.channels.filter(channel =>
            channel.name.toLowerCase().includes(query)
        );

        list.replaceChildren();

        if (!channels.length) {
            const empty = document.createElement('div');
            empty.className = 'dcsp-empty';
            empty.textContent = data.channels.length
                ? 'No matching channels.'
                : 'No saved channels yet. Open a channel and add it below.';

            list.appendChild(empty);
            return;
        }

        channels.forEach(channel => {
            const item = document.createElement('div');
            item.className = 'dcsp-item';

            const hash = document.createElement('span');
            hash.className = 'dcsp-hash';
            hash.textContent = '#';

            const name = document.createElement('span');
            name.className = 'dcsp-name';
            name.textContent = channel.name;
            name.title = channel.name;

            const rename = document.createElement('button');
            rename.className = 'dcsp-action dcsp-rename';
            rename.textContent = '✎';
            rename.title = 'Rename shortcut';

            rename.addEventListener('click', event => {
                event.stopPropagation();

                const newName = prompt(
                    'Enter a new shortcut name:',
                    channel.name
                );

                if (newName === null) return;

                const cleanName = newName.trim();

                if (!cleanName) {
                    alert('Channel name cannot be empty.');
                    return;
                }

                channel.name = cleanName;
                save();
                render();
            });

            const remove = document.createElement('button');
            remove.className = 'dcsp-action dcsp-remove';
            remove.textContent = '×';
            remove.title = 'Remove shortcut';

            remove.addEventListener('click', event => {
                event.stopPropagation();

                data.channels = data.channels.filter(
                    c => c.id !== channel.id || c.guild !== channel.guild
                );

                save();
                render();
            });

            item.append(hash, name, rename, remove);

            item.addEventListener('click', () => {
                navigate(channel);
            });

            list.appendChild(item);
        });

        requestAnimationFrame(positionPanel);
    }

    function navigate(channel) {
        collapse();

        const path = `/channels/${channel.guild}/${channel.id}`;

        const link = [...document.querySelectorAll('a[href]')]
            .find(a => {
                try {
                    return new URL(a.href, location.origin).pathname === path;
                } catch {
                    return false;
                }
            });

        if (link) {
            link.click();
            return;
        }

        // Client-side fallback; avoids a full browser reload.
        if (location.pathname !== path) {
            history.pushState(history.state, '', path);
            window.dispatchEvent(new PopStateEvent('popstate', {
                state: history.state
            }));
        }
    }

    add.addEventListener('click', () => {
        const route = currentRoute();

        if (!route) {
            alert('Open a Discord server channel first.');
            return;
        }

        const existing = data.channels.find(
            c => c.id === route.id && c.guild === route.guild
        );

        if (existing) {
            alert('This channel is already saved.');
            return;
        }

        data.channels.push({
            id: route.id,
            guild: route.guild,
            name: channelName()
        });

        save();
        render();
    });

    search.addEventListener('input', render);

    let drag = null;
    let suppressClick = false;

    toggle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;

        drag = {
            x: event.clientX,
            y: event.clientY,
            left: root.getBoundingClientRect().left,
            top: root.getBoundingClientRect().top,
            moved: false
        };

        toggle.setPointerCapture(event.pointerId);
    });

    toggle.addEventListener('pointermove', event => {
        if (!drag) return;

        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;

        if (Math.abs(dx) + Math.abs(dy) > 5) {
            drag.moved = true;
        }

        if (!drag.moved) return;

        const left = Math.max(0, Math.min(
            window.innerWidth - 50,
            drag.left + dx
        ));

        const top = Math.max(0, Math.min(
            window.innerHeight - 50,
            drag.top + dy
        ));

        root.style.left = `${left}px`;
        root.style.top = `${top}px`;

        positionPanel();
    });

    toggle.addEventListener('pointerup', () => {
        if (!drag) return;

        if (drag.moved) {
            const rect = root.getBoundingClientRect();

            data.position = {
                left: rect.left,
                top: rect.top
            };

            save();

            suppressClick = true;
            setTimeout(() => suppressClick = false, 150);
        }

        drag = null;
    });

    toggle.addEventListener('click', event => {
        if (suppressClick) {
            event.stopImmediatePropagation();
            event.preventDefault();
        }
    }, true);

    window.addEventListener('resize', () => {
        applyPosition();
        positionPanel();
        save();
    });

    window.addEventListener('scroll', positionPanel, true);

    console.log('[super_discord] v' + VERSION + ' loaded successfully.');
})();