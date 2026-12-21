// 自用总结 · SillyTavern 扩展。原脚本署名：Cline (AI Assisted)。
(function () {
    'use strict';

    // 手动编辑 → 完整 checkpoint → 当前世界书临时条目；日常读写仅使用空标签槽。
    const PREFIX = 'shujuku_v120';
    const MINIMAL_INSTANCE_FLAG = '__ACU_STAR_DB_MINIMAL_VISUALIZER_LOADED__';
    const DATA_FIELD = 'TavernDB_ACU_IsolatedData';
    const GUIDE_FIELD = 'TavernDB_ACU_InternalSheetGuide';
    const SCOPE_FIELD = 'TavernDB_ACU_ScopedConfig';
    const LEGACY_TEMPLATE_FIELD = 'TavernDB_ACU_TableHeaderGuide';
    const SLOT = '';
    const SETTINGS_NAMESPACE = `${PREFIX}__userscript_settings_v1`;
    const CONFIG_IDB_NAME = `${PREFIX}_config_v1`;
    const CONFIG_IDB_STORE = 'kv';
    const MENU_ID = 'acu-minimal-editor-menu';
    const ROOT_ID = 'acu-minimal-editor-root';
    const NOTICE_ID = 'acu-minimal-editor-notices';
    const PAGE_SIZE = 50;
    const STORY_DATE_AI_LOOKBACK = 5;
    const MANAGED_COMMENT_PREFIX = 'TavernDB-ACU-CustomExport-';
    const WORLD_BOOK_TARGET_KEY = `${PREFIX}_worldbook_target_v1`;
    const UI_ACCENT_THEME_KEY = `${PREFIX}_ui_accent_theme_v1`;
    const IDB_OPEN_TIMEOUT_MS = 900;
    const MOBILE_DRAWER_SETTLE_MS = 180;
    // 这些是原版曾经写入聊天消息的已确认字段。卸载式清理只按这份
    // 白名单删除，不会碰 mes、普通 extra 或其它插件的未知字段。
    const LEGACY_MESSAGE_FIELDS = Object.freeze([
        'TavernDB_ACU_Data',
        'TavernDB_ACU_SummaryData',
        'TavernDB_ACU_IndependentData',
        'TavernDB_ACU_Identity',
        DATA_FIELD,
        'TavernDB_ACU_LocalMessageAnchor',
        'TavernDB_ACU_ModifiedKeys',
        'TavernDB_ACU_UpdateGroupKeys',
        '_acu_local_template_base_state_seeded',
        'qrf_plot',
        'qrf_plot_preset',
        'qrf_plot_tasks',
        '_plot_processed',
        '_qrf_plot_pending_hash',
        '_qrf_from_planning',
        '_acu_remote_memory_snapshot_anchor',
    ]);
    const LEGACY_EXTRA_FIELDS = Object.freeze([
        '_acu_original_content',
        '_acu_last_optimized_at',
        '_acu_last_optimized_message_id',
    ]);
    const TEMPLATE_MESSAGE_FIELDS = Object.freeze([GUIDE_FIELD, SCOPE_FIELD, LEGACY_TEMPLATE_FIELD]);
    const BUILTIN_UIDS = new Set([
        'sheet_dCudvUnH', 'sheet_DpKcVGqg', 'sheet_NcBlYRH5',
        'sheet_lEARaBa8', 'sheet_in05z9vz', 'sheet_etak47Ve',
        'sheet_3NoMc1wI', 'sheet_OptionsNew', 'sheet_global_data',
        'sheet_protagonist', 'sheet_important_non_romance', 'sheet_summary',
    ]);

    const clone = (value) => {
        if (value === undefined) return undefined;
        try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
    };
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const isSheetKey = key => typeof key === 'string' && key.startsWith('sheet_');
    const text = value => value === null || value === undefined ? '' : String(value);
    const parseJson = (value, fallback = null, copyObject = true) => {
        if (isObject(value) || Array.isArray(value)) return copyObject ? clone(value) : value;
        if (typeof value !== 'string' || !value.trim()) return fallback;
        try {
            const first = JSON.parse(value);
            if (typeof first === 'string') {
                try { return JSON.parse(first); } catch (_) { return first; }
            }
            return first;
        } catch (_) { return fallback; }
    };
    const normalizeUiAccentTheme = value => parseJson(value, value) === 'green' ? 'green' : 'blue';
    const esc = value => text(value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const newSheetKey = () => `sheet_${Math.random().toString(36).slice(2, 11)}`;
    const newEntryId = () => `minimal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

    /* -------------------- 宿主与通知 -------------------- */
    function context() {
        const host = window.SillyTavern;
        try { return host?.getContext?.() || host || {}; }
        catch { return {}; } // 酒馆启动时上下文可能尚未就绪。
    }
    const helper = () => window.TavernHelper;
    let worldbookOptions = [];
    let boundWorldbookOptions = [];
    let worldbookTarget = 'auto';
    let resolvedWorldbookTarget = '';
    const emptyChat = [];
    const chat = () => {
        const c = context();
        return Array.isArray(c.chat) ? c.chat : emptyChat;
    };
    function currentChatId() {
        const c = context();
        try {
            if (typeof c.getCurrentChatId === 'function') return text(c.getCurrentChatId());
            return text(c.chatId || '');
        } catch (_) { return ''; }
    }
    async function saveChat() {
        const c = context();
        const owner = typeof c.saveChat === 'function' ? c : window;
        if (typeof owner.saveChat !== 'function') throw new Error('宿主没有提供聊天保存接口，本次未保存。');
        if (await owner.saveChat() === false) throw new Error('酒馆未能保存聊天，请重试。');
    }
    function removeEditorNotices() {
        document.getElementById(NOTICE_ID)?.remove();
    }
    function showEditorNotice(message, kind = 'info') {
        // 编辑器内的通知需要显示在遮罩上方。
        if (!document?.body || !document.getElementById(ROOT_ID)) return false;
        const tone = ['success', 'warning', 'error', 'info'].includes(kind) ? kind : 'info';
        let layer = document.getElementById(NOTICE_ID);
        if (!layer) {
            layer = document.createElement('div');
            layer.id = NOTICE_ID;
            layer.className = 'acu-editor-notice-layer';
            document.body.appendChild(layer);
        }
        layer.dataset.accent = uiAccentTheme;
        while (layer.childElementCount >= 4) layer.firstElementChild?.remove();

        const notice = document.createElement('div');
        notice.className = `acu-editor-notice acu-editor-notice--${tone}`;
        notice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
        const mark = document.createElement('span');
        mark.className = 'acu-editor-notice-mark';
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = tone === 'success' ? '✓' : tone === 'warning' ? '!' : tone === 'error' ? '×' : 'i';
        const body = document.createElement('span');
        body.className = 'acu-editor-notice-text';
        body.textContent = text(message);
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'acu-editor-notice-close';
        close.setAttribute('aria-label', '关闭通知');
        close.textContent = '×';
        notice.append(mark, body, close);
        layer.appendChild(notice);

        let removed = false;
        let timer = null;
        const remove = () => {
            if (removed) return;
            removed = true;
            if (timer) clearTimeout(timer);
            notice.classList.add('leaving');
            setTimeout(() => {
                notice.remove();
                if (!layer.childElementCount) layer.remove();
            }, 170);
        };
        close.addEventListener('click', remove);
        // requestAnimationFrame may pause in a background/mobile webview tab.
        // A zero-delay timer guarantees that the notice never stays transparent.
        setTimeout(() => notice.classList.add('visible'), 0);
        timer = setTimeout(remove, tone === 'error' ? 6200 : tone === 'warning' ? 5200 : 3800);
        return true;
    }
    function notify(message, kind = 'info') {
        if (showEditorNotice(message, kind)) return;
        try {
            const toast = window.toastr;
            if (toast && typeof toast[kind] === 'function') { toast[kind](message); return; }
        } catch (_) { /* console fallback */ }
        if (kind === 'error') console.error(`[数据库] ${message}`);
        else console.log(`[数据库] ${message}`);
    }

    /* 只保存世界书目标和界面设置；没有默认表定义。 */
    let settingsNamespace = null;
    let settingsSave = null;
    let idbPromise = null;
    const idbMemory = new Map();
    function openIdb() {
        if (idbPromise) return idbPromise;
        idbPromise = new Promise(resolve => {
            let settled = false;
            let timeoutId = null;
            const finish = db => {
                if (settled) {
                    try { db?.close?.(); } catch (_) { /* late Safari success */ }
                    return;
                }
                settled = true;
                if (timeoutId) clearTimeout(timeoutId);
                resolve(db || null);
            };
            try {
                const request = window.indexedDB.open(CONFIG_IDB_NAME, 1);
                request.onupgradeneeded = () => {
                    if (!request.result.objectStoreNames.contains(CONFIG_IDB_STORE)) request.result.createObjectStore(CONFIG_IDB_STORE);
                };
                request.onsuccess = () => finish(request.result);
                request.onerror = () => finish(null);
                request.onblocked = () => finish(null);
                // WebKit can leave indexedDB.open() pending forever. Settings
                // are optional, so never let them block opening the editor.
                timeoutId = setTimeout(() => finish(null), IDB_OPEN_TIMEOUT_MS);
            } catch (_) { finish(null); }
        });
        return idbPromise;
    }
    async function idbGet(key) {
        if (idbMemory.has(key)) return idbMemory.get(key);
        const db = await openIdb();
        if (!db) return null;
        return new Promise(resolve => {
            try {
                const req = db.transaction(CONFIG_IDB_STORE, 'readonly').objectStore(CONFIG_IDB_STORE).get(key);
                req.onsuccess = () => { idbMemory.set(key, req.result); resolve(req.result ?? null); };
                req.onerror = () => resolve(null);
            } catch (_) { resolve(null); }
        });
    }
    async function idbSet(key, value) {
        idbMemory.set(key, value);
        const db = await openIdb();
        if (!db) return;
        try { db.transaction(CONFIG_IDB_STORE, 'readwrite').objectStore(CONFIG_IDB_STORE).put(value, key); } catch (_) { }
    }
    // 优先沿用酒馆已有的配置。旧浏览器存储只在设置缺失时读取。
    function initSettings() {
        const c = context();
        const raw = window.SillyTavern;
        const root = c.extensionSettings || raw?.extensionSettings || window.extension_settings;
        if (root) {
            root.__userscripts ??= {};
            settingsNamespace = root.__userscripts[SETTINGS_NAMESPACE] ??= {};
            settingsSave = c.saveSettingsDebounced || raw?.saveSettingsDebounced || window.saveSettingsDebounced;
        }
    }
    async function settingGet(key) {
        if (settingsNamespace && Object.hasOwn(settingsNamespace, key)) return settingsNamespace[key];
        const cached = await idbGet(key);
        if (cached != null) return cached;
        try { return window.localStorage?.getItem(key); } catch { return null; }
    }
    async function settingSet(key, value) {
        const serialized = typeof value === 'string' ? value : JSON.stringify(value);
        if (settingsNamespace) {
            settingsNamespace[key] = serialized;
            if (typeof settingsSave === 'function') {
                try { settingsSave(); return; } catch { /* 酒馆设置未就绪，使用本地存储。 */ }
            }
        }
        await idbSet(key, serialized);
        try { window.localStorage?.setItem(key, serialized); } catch { /* 隐私模式 */ }
    }

    async function readWorldbookTarget(scopeKey = currentChatId()) {
        const stored = await settingGet(WORLD_BOOK_TARGET_KEY);
        const parsed = parseJson(stored, null);
        if (isObject(parsed) && Object.hasOwn(parsed, scopeKey)) return text(parsed[scopeKey]).trim() || 'auto';
        return 'auto';
    }
    async function writeWorldbookTarget(value, scopeKey) {
        const target = text(value).trim() || 'auto';
        const stored = await settingGet(WORLD_BOOK_TARGET_KEY);
        const parsed = parseJson(stored, null);
        const mapping = isObject(parsed) ? { ...parsed } : {};
        mapping[scopeKey] = target;
        await settingSet(WORLD_BOOK_TARGET_KEY, JSON.stringify(mapping));
        return target;
    }
    function projectionScopeToken(scopeKey) {
        const source = text(scopeKey);
        let hash = 2166136261;
        for (let index = 0; index < source.length; index++) {
            hash ^= source.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(36).padStart(7, '0');
    }
    function managedProjectionPrefix(scopeKey) {
        return `${MANAGED_COMMENT_PREFIX}@${projectionScopeToken(scopeKey)}-`;
    }

    /* -------------------- 三个现行聊天字段 -------------------- */
    const firstMessage = () => isObject(chat()[0]) ? chat()[0] : null;
    function metadata() {
        const c = context();
        if (isObject(c.chatMetadata)) return c.chatMetadata;
        if (isObject(window.chat_metadata)) return window.chat_metadata;
        return null;
    }
    // 仅归属明确的缓存可覆盖当前槽。无归属时以首楼为准，保留其他槽。
    function readSlots(field, key) {
        const meta = metadata();
        const owner = text(meta?.[`${field}__chatId`]);
        const first = parseJson(firstMessage()?.[field], null, false)?.[key];
        const known = isObject(first) ? first : {};
        if (owner && owner !== currentChatId()) return known;
        const cached = parseJson(meta?.[field], null, false)?.[key];
        if (!isObject(cached)) return known;
        if (owner) return { ...known, ...cached };
        if (!isObject(first)) return {};
        const siblings = { ...cached };
        delete siblings[SLOT];
        return { ...siblings, ...known };
    }
    function writeField(field, value) {
        const c = context();
        const first = firstMessage();
        const meta = metadata();
        const hasValue = isObject(value) && Object.keys(value).length > 0;
        const ownerField = `${field}__chatId`;
        const active = currentChatId();
        const existingOwner = text(meta?.[ownerField]);
        // metadata 是全局活动聊天缓存；若它明确属于另一个聊天，切换尚未完成时
        // 只写当前聊天首楼，避免把当前模板覆盖到上一聊天的 metadata。
        const metadataBelongsToActive = existingOwner
            ? (!!active && existingOwner === active)
            // 没有 owner 且宿主也没有稳定聊天 ID 时，只有首楼明确带有该字段
            // 才认为这份 ownerless metadata 属于当前聊天；否则不做破坏性覆盖/删除。
            : (!!active || Object.prototype.hasOwnProperty.call(first || {}, field));
        if (meta && metadataBelongsToActive) {
            if (hasValue) meta[field] = clone(value); else delete meta[field];
            if (hasValue && active) meta[ownerField] = active;
            else delete meta[ownerField];
            try {
                if (typeof c.updateChatMetadata === 'function') {
                    const update = c.updateChatMetadata({ [field]: hasValue ? value : undefined, [ownerField]: hasValue && active ? active : undefined }, false);
                    update?.catch?.(error => console.warn('[数据库] 更新模板缓存失败', error));
                }
            } catch (_) { }
        }
        if (first) {
            if (hasValue) first[field] = clone(value); else delete first[field];
        }
    }
    function snapshotTemplateFields() {
        const fields = [...TEMPLATE_MESSAGE_FIELDS, ...TEMPLATE_MESSAGE_FIELDS.map(field => `${field}__chatId`)];
        const capture = (target, keys) => keys.map(key => ({
            key,
            had: !!target && Object.prototype.hasOwnProperty.call(target, key),
            value: target?.[key],
        }));
        return {
            chat: chat(),
            chatId: currentChatId(),
            first: firstMessage(),
            meta: metadata(),
            firstFields: capture(firstMessage(), TEMPLATE_MESSAGE_FIELDS),
            metaFields: capture(metadata(), fields),
        };
    }
    function restoreTemplateFields(snapshot) {
        const restore = (target, records) => {
            if (!target) return;
            records.forEach(record => {
                if (record.had) target[record.key] = record.value;
                else delete target[record.key];
            });
        };
        restore(snapshot?.first, snapshot?.firstFields || []);
        const sameChat = sameChatSnapshot(snapshot);
        if (!sameChat || metadata() !== snapshot?.meta) return;
        restore(snapshot.meta, snapshot.metaFields || []);
        const patch = {};
        (snapshot.metaFields || []).forEach(record => { patch[record.key] = record.had ? record.value : undefined; });
        try {
            const update = context().updateChatMetadata?.(patch, false);
            Promise.resolve(update).catch(() => {});
        } catch (_) { }
    }
    function isolatedContainer(message) {
        const parsed = parseJson(message?.[DATA_FIELD], null, false);
        return isObject(parsed) ? parsed : {};
    }
    function writeIsolatedContainer(message, container, originalValue = message?.[DATA_FIELD]) {
        if (!message) return;
        if (!isObject(container) || Object.keys(container).length === 0) {
            delete message[DATA_FIELD];
            return;
        }
        // 删除快照时保留其他槽原来的序列化格式。
        if (typeof originalValue === 'string') {
            try {
                const first = JSON.parse(originalValue);
                message[DATA_FIELD] = typeof first === 'string'
                    ? JSON.stringify(JSON.stringify(container))
                    : JSON.stringify(container);
            } catch (_) {
                message[DATA_FIELD] = JSON.stringify(container);
            }
        } else message[DATA_FIELD] = container;
    }
    function isV2Slot(slot) {
        return isObject(slot) && isObject(slot.storageFrame)
            && slot.storageFrame.version === 2 && Array.isArray(slot.storageFrame.logEntries);
    }
    function hasUsableFullCheckpoint(frame) {
        const checkpoint = frame?.checkpoint;
        if (!isObject(checkpoint) || checkpoint.kind !== 'full') return false;
        const data = parseJson(checkpoint.data, null, false);
        return isObject(data);
    }
    function frameHasReplayDelta(frame) {
        return Array.isArray(frame?.logEntries) && frame.logEntries.length > 0;
    }
    function currentGuide() {
        const slot = readSlots(GUIDE_FIELD, 'tags')[SLOT];
        const data = parseJson(slot?.data, null, false);
        return isObject(data) ? data : null;
    }
    function currentScopedTemplate() {
        const slot = readSlots(SCOPE_FIELD, 'template')[SLOT];
        if (typeof slot?.templateStr === 'string') return parseJson(slot.templateStr, null);
        if (isObject(slot?.template)) return slot.template;
        return null;
    }

    /* -------------------- 表格结构 -------------------- */
    const defaultPlacement = () => ({ position: 'at_depth_as_system', depth: 2, order: 10000 });
    const defaultExtraPlacement = () => ({ position: 'at_depth_as_system', depth: 2, order: 10010 });
    function delimitedList(value) {
        const values = Array.isArray(value) ? value : text(value).split(/[,，\n]/);
        return [...new Set(values.map(item => text(item).trim()).filter(Boolean))];
    }
    function normalizePosition(value, fallback = 'at_depth_as_system') {
        const raw = text(value).trim().toLowerCase();
        if (['before_char', 'before_character', 'before_character_definition', '0'].includes(raw)) return 'before_character_definition';
        if (['after_char', 'after_character', 'after_character_definition', '1'].includes(raw)) return 'after_character_definition';
        if (['system', 'at_depth_as_system'].includes(raw)) return 'at_depth_as_system';
        return fallback;
    }
    function normalizePlacement(raw, fallback = defaultPlacement()) {
        const source = isObject(raw) ? raw : {};
        const depth = Number.parseInt(source.depth, 10);
        const order = Number.parseInt(source.order, 10);
        return {
            position: normalizePosition(source.position, fallback.position),
            depth: Number.isFinite(depth) ? depth : fallback.depth,
            order: Number.isFinite(order) ? order : fallback.order,
        };
    }
    function normalizeExport(raw, name = '') {
        const parsed = parseJson(raw, null, false);
        const source = isObject(parsed) ? parsed : {};
        return {
            // 旧备份中的第二个世界书开关只作为读取条件；当前版合并为一个开关。
            enabled: source.enabled === true && source.injectIntoWorldbook !== false,
            splitByRow: source.splitByRow === true,
            entryName: text(source.entryName || name),
            entryType: source.entryType === 'keyword' ? 'keyword' : 'constant',
            keywords: text(source.keywords),
            preventRecursion: source.preventRecursion !== false,
            injectionTemplate: text(source.injectionTemplate),
            entryPlacement: normalizePlacement(source.entryPlacement, defaultPlacement()),
            extraIndexEnabled: source.extraIndexEnabled === true,
            extraIndexEntryName: text(source.extraIndexEntryName || `${name || '表格'}-索引`),
            extraIndexColumns: delimitedList(source.extraIndexColumns),
            extraIndexInjectionTemplate: text(source.extraIndexInjectionTemplate),
            extraIndexPlacement: normalizePlacement(source.extraIndexPlacement, defaultExtraPlacement()),
            relativeTimeEnabled: source.relativeTimeEnabled === true,
            relativeTimeColumn: text(source.relativeTimeColumn),
        };
    }
    function normalizeSheet(raw, key, keepRows = true, guide = null) {
        const parsed = parseJson(raw, null, false);
        const source = isObject(parsed) ? parsed : {};
        const definition = isObject(guide) ? { ...source, ...guide } : source;
        const name = text(definition.name || key);
        const oldContent = Array.isArray(source.content) ? source.content : [];
        const labels = guide?.content?.[0];
        const columns = Array.isArray(labels) && labels.length ? labels : oldContent[0];
        const header = Array.isArray(columns) && columns.length ? columns.slice() : [null, '列1'];
        if (header[0] === undefined) header[0] = null;
        const content = [header];
        if (keepRows) {
            oldContent.slice(1).forEach((rawRow, index) => {
                const row = Array.isArray(rawRow) ? rawRow.map(cell => cell && typeof cell === 'object' ? clone(cell) : cell) : [];
                while (row.length < header.length) row.push('');
                if (row.length > header.length) row.splice(header.length);
                if (!row[0] && row[0] !== 0) row[0] = String(index + 1);
                content.push(row);
            });
        }
        return {
            uid: text(definition.uid || key),
            name,
            content,
            exportConfig: normalizeExport(definition.exportConfig, name),
            orderNo: Number.isFinite(Number(definition.orderNo)) ? Math.trunc(Number(definition.orderNo)) : 0,
        };
    }
    function orderedKeys(data) {
        return Object.keys(data || {}).filter(isSheetKey).sort((a, b) => {
            const left = Number(data[a]?.orderNo), right = Number(data[b]?.orderNo);
            if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return left - right;
            if (Number.isFinite(left) !== Number.isFinite(right)) return Number.isFinite(left) ? -1 : 1;
            return a.localeCompare(b);
        });
    }
    function normalizeData(raw, keepRows = true, guide = null) {
        const parsedData = parseJson(raw, null, false);
        const source = isObject(parsedData) ? parsedData : {};
        const data = { mate: { type: 'chatSheets', version: Number(source.mate?.version) || 1 } };
        // 结构保存可以独立于快照发生。先合并列定义，再按最终列数复制一次数据。
        const structure = isObject(guide) ? guide : source;
        Object.keys(structure).filter(isSheetKey).forEach(key => {
            if (BUILTIN_UIDS.has(key)) return;
            const sheet = normalizeSheet(source[key], key, keepRows, guide?.[key]);
            if (!BUILTIN_UIDS.has(sheet.uid)) data[key] = sheet;
        });
        orderedKeys(data).forEach((key, index) => { data[key].orderNo = index; });
        return data;
    }

    function templateFromData(data) {
        return normalizeData(data, false);
    }
    function templateOverview(data) {
        const keys = orderedKeys(data);
        if (!keys.length) return '当前模板没有表格。\n点击“新表”创建第一张表。';
        return [`表格数：${keys.length}`, ...keys.map(key => {
            const sheet = data[key];
            const columns = (sheet.content?.[0] || []).slice(1).map(text).join(' / ') || '（无列）';
            return `· ${sheet.name || key}：${columns}`;
        })].join('\n');
    }
    /* -------------------- V2 checkpoint 读取与写回 -------------------- */
    function getFrameRefs(messages) {
        const refs = [];
        let aiFloor = 0;
        (Array.isArray(messages) ? messages : []).forEach((message, index) => {
            if (!message || message.is_user) return;
            aiFloor += 1;
            const slot = isolatedContainer(message)[SLOT];
            if (isV2Slot(slot)) refs.push({ message, index, aiFloor, frame: slot.storageFrame });
        });
        return refs;
    }
    function restoreLatestCheckpoint(messages, guide, frameRefs = null) {
        const refs = frameRefs || getFrameRefs(messages);
        const base = refs.findLast(ref => ref.frame.checkpoint?.kind === 'full');
        if (!base) return null;
        if (!hasUsableFullCheckpoint(base.frame)) {
            throw new Error(`AI 第 ${base.aiFloor} 层的最新 full checkpoint 已损坏，数据库不会回退旧快照或覆盖保存。`);
        }
        if (refs.some(ref => ref.index >= base.index && frameHasReplayDelta(ref.frame))) {
            throw new Error('快照之后还有增量记录，无法完整还原。请使用原插件导出完整备份。');
        }
        return normalizeData(base.frame.checkpoint.data, true, guide);
    }
    function checkpointInfo(messages) {
        const fullCheckpoints = getFrameRefs(messages)
            .filter(ref => hasUsableFullCheckpoint(ref.frame));
        const latest = fullCheckpoints.reduce((last, ref) => !last || Number(ref.frame.checkpoint.createdAt || 0) >= Number(last.frame.checkpoint.createdAt || 0) ? ref : last, null);
        return { latest, fullCheckpoints };
    }
    function aiFloorCount(messages) {
        return (Array.isArray(messages) ? messages : []).reduce((count, message) => count + (message && !message.is_user ? 1 : 0), 0);
    }
    function normalizeAiFloorRange(startFloor, endFloor, messages) {
        const total = aiFloorCount(messages);
        if (!total) throw new Error('当前聊天还没有 AI 楼层，无法删除本地数据。');
        const startText = text(startFloor).trim();
        const endText = text(endFloor).trim();
        const start = startText ? Number(startText) : 1;
        const end = endText ? Number(endText) : total;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > end || end > total) {
            throw new Error(`请输入有效的 AI 楼层范围（1 到 ${total}，首尾均包含）。`);
        }
        return { start, end, total };
    }

    function rememberDeletedProperty(changes, target, key) {
        changes.push({ target, key, value: target[key] });
        delete target[key];
    }
    function restoreDeletedProperties(changes) {
        for (const { target, key, value } of changes) target[key] = value;
    }
    function jsonByteLength(value) {
        try {
            const serialized = JSON.stringify(value) || '';
            if (typeof TextEncoder === 'function') return new TextEncoder().encode(serialized).length;
            return unescape(encodeURIComponent(serialized)).length;
        } catch (_) { return 0; }
    }
    function removeAllKnownPluginData(messages, metadataObject = metadata()) {
        const changes = [];
        let removed = 0;
        const fields = [...LEGACY_MESSAGE_FIELDS, ...TEMPLATE_MESSAGE_FIELDS];
        let removedCharacters = 0;
        const first = Array.isArray(messages) ? messages[0] : null;
        // 卸载前先记住首楼证据；字段稍后会从消息中删除，不能再用删除后的
        // 首楼判断 ownerless metadata 是否属于当前聊天。
        const firstFieldEvidence = new Set(
            fields.filter(field => Object.prototype.hasOwnProperty.call(first || {}, field)),
        );
        (Array.isArray(messages) ? messages : []).forEach(message => {
            if (!message) return;
            const keys = fields.filter(key => Object.hasOwn(message, key));
            const extras = isObject(message.extra) ? LEGACY_EXTRA_FIELDS.filter(key => Object.hasOwn(message.extra, key)) : [];
            if (!keys.length && !extras.length) return;
            const before = jsonByteLength(message);
            for (const key of keys) rememberDeletedProperty(changes, message, key);
            if (extras.length) {
                const extra = { ...message.extra };
                rememberDeletedProperty(changes, message, 'extra');
                for (const key of extras) delete extra[key];
                if (Object.keys(extra).length) message.extra = extra;
            }
            removed++;
            removedCharacters += Math.max(0, before - jsonByteLength(message));
        });
        const metadataChanges = [];
        const activeChatId = currentChatId();
        if (metadataObject && isObject(metadataObject)) {
            fields.flatMap(key => [key, `${key}__chatId`])
                .forEach(key => {
                    if (!Object.prototype.hasOwnProperty.call(metadataObject, key)) return;
                    const field = key.endsWith('__chatId') ? key.slice(0, -'__chatId'.length) : key;
                    const owner = text(metadataObject[`${field}__chatId`]).trim();
                    // 无归属标识时必须同时有首楼字段。
                    if (owner && (!activeChatId || owner !== activeChatId)) return;
                    if (!owner && !firstFieldEvidence.has(field)) return;
                    metadataChanges.push({ key, value: metadataObject[key] });
                    delete metadataObject[key];
                });
        }
        return {
            removed,
            removedCharacters,
            changes,
            metadataObject,
            metadataChanges,
            changed: removed > 0 || metadataChanges.length > 0,
        };
    }
    function assertFrameDeletionReplayable(messages, range) {
        const survivors = getFrameRefs(messages).filter(ref => ref.aiFloor < range.start || ref.aiFloor > range.end);
        if (!survivors.length) return;
        const base = survivors.findLast(ref => ref.frame.checkpoint?.kind === 'full');
        if (!base || !hasUsableFullCheckpoint(base.frame)
            || survivors.some(ref => ref.index >= base.index && frameHasReplayDelta(ref.frame))) {
            throw new Error('删除后剩余记录无法由完整 checkpoint 独立载入，请检查删除范围。');
        }
    }
    function restoreMetadataChanges(result) {
        if (!result?.metadataObject) return;
        [...(result.metadataChanges || [])].reverse().forEach(({ key, value }) => { result.metadataObject[key] = value; });
    }
    function removeStoredFramesInAiFloorRange(messages, range) {
        let aiFloor = 0;
        let removed = 0;
        let removedCharacters = 0;
        const changes = [];
        (Array.isArray(messages) ? messages : []).forEach(message => {
            if (!message || message.is_user) return;
            aiFloor += 1;
            if (aiFloor < range.start || aiFloor > range.end) return;
            const stored = isolatedContainer(message);
            if (!isV2Slot(stored[SLOT])) return;
            const before = jsonByteLength(message);
            const originalValue = message[DATA_FIELD];
            const container = { ...stored };
            changes.push({ message, hadField: Object.prototype.hasOwnProperty.call(message, DATA_FIELD), originalValue });
            delete container[SLOT];
            writeIsolatedContainer(message, container, originalValue);
            removed += 1;
            removedCharacters += Math.max(0, before - jsonByteLength(message));
        });
        return { ...range, removed, removedCharacters, changes };
    }

    async function deleteStoredFramesByAiFloor(startFloor, endFloor, saveSession = null) {
        const messages = saveSession?.chat || chat();
        if (saveSession) assertSaveSession(saveSession);
        const range = normalizeAiFloorRange(startFloor, endFloor, messages);
        assertFrameDeletionReplayable(messages, range);
        const result = removeStoredFramesInAiFloorRange(messages, range);
        if (!result.removed) return result;
        try {
            if (saveSession) assertSaveSession(saveSession);
            await saveChat();
            if (saveSession) assertSaveSession(saveSession);
            return result;
        } catch (error) {
            result.changes.forEach(change => {
                if (change.hadField) change.message[DATA_FIELD] = change.originalValue;
                else delete change.message[DATA_FIELD];
            });
            throw error;
        }
    }
    async function deleteAllKnownPluginData(saveSession = null) {
        const messages = saveSession?.chat || chat();
        if (saveSession) assertSaveSession(saveSession);
        const expectedChatId = saveSession?.chatId ?? currentChatId();
        const result = removeAllKnownPluginData(messages, metadata());
        if (!result.changed) return result;
        const contextObject = context();
        const metadataPatch = {};
        (result.metadataChanges || []).forEach(({ key }) => { metadataPatch[key] = undefined; });
        try {
            if (Object.keys(metadataPatch).length && typeof contextObject.updateChatMetadata === 'function') {
                await Promise.resolve(contextObject.updateChatMetadata(metadataPatch, false));
            }
            if (saveSession) assertSaveSession(saveSession);
            await saveChat();
            if (saveSession) assertSaveSession(saveSession);
            return result;
        } catch (error) {
            const stillSameChat = chat() === messages && (!expectedChatId || currentChatId() === expectedChatId);
            restoreDeletedProperties(result.changes);
            if (stillSameChat) restoreMetadataChanges(result);
            const restorePatch = {};
            (result.metadataChanges || []).forEach(({ key, value }) => { restorePatch[key] = value; });
            try {
                if (stillSameChat && Object.keys(restorePatch).length && typeof contextObject.updateChatMetadata === 'function') {
                    await Promise.resolve(contextObject.updateChatMetadata(restorePatch, false));
                }
            } catch (_) { }
            throw error;
        }
    }
    function lastAiMessage(messages) {
        for (let index = messages.length - 1; index >= 0; index--) {
            if (messages[index] && !messages[index].is_user) return { message: messages[index], index };
        }
        return null;
    }
    function selectedSaveTarget(messages, enabled, floor) {
        if (!enabled) return lastAiMessage(messages);
        const requested = Number(floor);
        if (!Number.isInteger(requested) || requested < 1) throw new Error('请输入有效的 AI 楼层正整数。');
        let count = 0;
        for (let index = 0; index < messages.length; index += 1) {
            const message = messages[index];
            if (message && !message.is_user && ++count === requested) return { message, index };
        }
        throw new Error('指定的 AI 楼层不存在，请检查楼层范围。');
    }
    async function writeCheckpoint(session) {
        assertSaveSession(session);
        const { chat: messages, target, data } = session;
        if (messages[target.index] !== target.message || target.message.is_user) {
            throw new Error('目标楼层已变化，请检查后重新保存。');
        }
        const hadField = Object.prototype.hasOwnProperty.call(target.message, DATA_FIELD);
        const originalValue = target.message[DATA_FIELD];
        const isolated = { ...isolatedContainer(target.message) };
        const aiFloor = session.customSaveEnabled ? Number(session.saveFloor) : aiFloorCount(messages);
        const frame = {
            version: 2,
            headRevision: `checkpoint:${newEntryId()}`,
            checkpoint: {
                kind: 'full',
                createdAt: Date.now(),
                reason: 'manual_visualizer',
                data,
            },
            logEntries: [],
        };
        isolated[SLOT] = { storageFrame: frame, _acu_storage_version: 2 };
        target.message[DATA_FIELD] = isolated;
        try {
            await saveChat();
            assertSaveSession(session);
            return { index: target.index, aiFloor };
        } catch (error) {
            if (hadField) target.message[DATA_FIELD] = originalValue;
            else delete target.message[DATA_FIELD];
            throw error;
        }
    }
    /* -------------------- 普通表格世界书同步 -------------------- */
    function normalizeWorldbookName(value) {
        if (typeof value === 'string' || typeof value === 'number') return text(value).trim();
        if (!value || typeof value !== 'object') return '';
        return text(value.name || value.bookName || value.lorebook || value.worldbook || value.id || '').trim();
    }
    function pushWorldbookNames(target, value) {
        if (Array.isArray(value)) {
            value.forEach(item => pushWorldbookNames(target, item));
            return;
        }
        const name = normalizeWorldbookName(value);
        if (name && !target.includes(name)) target.push(name);
    }
    async function boundWorldbooks() {
        const h = helper();
        const names = [];
        try {
            if (typeof h?.getCharLorebooks === 'function') {
                const value = await h.getCharLorebooks({ type: 'all' });
                if (isObject(value)) {
                    pushWorldbookNames(names, value.primary);
                    pushWorldbookNames(names, value.secondary);
                    pushWorldbookNames(names, value.additional);
                    pushWorldbookNames(names, value.lorebooks);
                } else pushWorldbookNames(names, value);
            }
        } catch (_) { /* optional API */ }
        try {
            if (typeof h?.getCurrentCharPrimaryLorebook === 'function') {
                const value = await h.getCurrentCharPrimaryLorebook();
                const name = normalizeWorldbookName(value);
                if (name) return [...new Set([name, ...names])];
            }
        } catch (_) { /* optional API */ }
        return names;
    }
    async function allWorldbooks() {
        const h = helper();
        const c = context();
        const raw = window.SillyTavern;
        const names = [];
        const readers = [
            [h, h?.getLorebooks], [h, h?.getWorldBooks], [c, c?.getWorldBooks],
            [raw, raw?.getWorldBooks], [window, window.getWorldBooks],
        ];
        for (const [owner, reader] of readers) {
            if (typeof reader !== 'function') continue;
            try {
                const value = await reader.call(owner);
                pushWorldbookNames(names, value);
                if (names.length) break;
            } catch (_) { /* try the next host API */ }
        }
        return names;
    }
    let bookListRequest = 0;
    async function loadWorldbookOptions() {
        const request = ++bookListRequest;
        const snapshot = { chat: chat(), chatId: currentChatId() };
        const [bound, all, target] = await Promise.all([boundWorldbooks(), allWorldbooks(), readWorldbookTarget()]);
        if (request !== bookListRequest || !sameChatSnapshot(snapshot)) return;
        boundWorldbookOptions = bound;
        worldbookOptions = [...new Set([...bound, ...all])];
        worldbookTarget = target;
        resolvedWorldbookTarget = target === 'auto' ? bound[0] || '' : target;
        const select = document.getElementById('acu-worldbook-target');
        if (select) select.innerHTML = worldbookTargetOptionsHtml();
        updateBookLabel();
        return worldbookOptions;
    }
    function updateBookLabel() {
        const label = document.getElementById('acu-book-label');
        if (label) label.textContent = resolvedWorldbookTarget || '未绑定，请选择世界书';
    }

    async function resolveTargetBook(scopeKey) {
        const target = await readWorldbookTarget(scopeKey);
        if (target !== 'auto') return target;
        return (await boundWorldbooks())[0] || '';
    }
    async function setWorldbookTarget(value) {
        const activeApp = app;
        const snapshot = { chat: chat(), chatId: currentChatId() };
        const scopeKey = currentChatId();
        if (!activeApp || !scopeKey || !sameChatSnapshot(activeApp)) throw new Error('请先打开聊天。');
        const generation = ++projectionGeneration;
        const isFresh = () => generation === projectionGeneration && app === activeApp && sameChatSnapshot(snapshot);
        ++bookListRequest;
        const target = await writeWorldbookTarget(value, scopeKey);
        if (!isFresh()) return;
        worldbookTarget = target;
        resolvedWorldbookTarget = target === 'auto' ? boundWorldbookOptions[0] || '' : target;
        updateBookLabel();
        await queueWorldbookSync(normalizeData(activeApp.data), { isFresh });
    }
    function markdownTable(header, rows) {
        const cell = value => text(value).replace(/\|/g, '\\|').replace(/\n/g, '<br>');
        const columns = header.slice(1).map(cell);
        if (!columns.length) return '';
        const rowLine = row => `| ${columns.map((_, index) => cell(row?.[index + 1])).join(' | ')} |`;
        return [`| ${columns.join(' | ')} |`, `|${columns.map(() => '---').join('|')}|`, ...rows.map(rowLine)].join('\n');
    }
    /* -------------------- 相对剧情时间 -------------------- */
    function calendarDate(yearValue, monthValue, dayValue) {
        const year = Number(yearValue), month = Number(monthValue), day = Number(dayValue);
        if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)
            || year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
        const stamp = Date.UTC(year, month - 1, day);
        const value = new Date(stamp);
        if (value.getUTCFullYear() !== year || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day) return null;
        return { year, month, day, stamp, label: `${year}年${month}月${day}日` };
    }
    function dateSegment(source, startIndex, maxLength = 180) {
        const rest = text(source).slice(startIndex, startIndex + maxLength);
        const ends = [rest.indexOf('】'), rest.search(/[\r\n]/)].filter(index => index >= 0);
        return ends.length ? rest.slice(0, Math.min(...ends)) : rest;
    }
    function spanEndDate(source, firstDate, tailIndex) {
        const segment = dateSegment(source, tailIndex);
        const range = /(?:至|到|—|–|－|-|~|～)\s*(?:(\d{4})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日/g;
        let best = firstDate;
        for (const match of segment.matchAll(range)) {
            const candidate = calendarDate(match[1] || firstDate.year, match[2] || firstDate.month, match[3]);
            if (candidate && candidate.stamp >= firstDate.stamp && candidate.stamp >= best.stamp) best = candidate;
        }
        return best;
    }
    function bracketStoryDate(source) {
        const value = text(source);
        const prefix = /【\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
        let latest = null;
        for (const match of value.matchAll(prefix)) {
            const first = calendarDate(match[1], match[2], match[3]);
            if (!first) continue;
            latest = spanEndDate(value, first, match.index + match[0].length);
        }
        return latest;
    }
    function storyDateFromMessage(message) {
        const value = text(message?.mes);
        if (!value) return null;
        const contentTags = [...value.matchAll(/<content(?:\s[^>]*)?>/gi)];
        if (contentTags.length) {
            const marker = contentTags[contentTags.length - 1];
            const afterContent = value.slice(marker.index + marker[0].length);
            const preferred = bracketStoryDate(afterContent);
            if (preferred) return preferred;
        }
        // 没有 content 标签或标签后的日期缺失时，只看消息开头，避免把
        // 正文中角色回忆、对白里的旧日期误当成当前剧情日期。
        return bracketStoryDate(value.slice(0, 600));
    }
    function latestStoryDate(messages = chat()) {
        const source = Array.isArray(messages) ? messages : [];
        let inspected = 0;
        let aiFloor = aiFloorCount(source);
        for (let index = source.length - 1; index >= 0 && inspected < STORY_DATE_AI_LOOKBACK; index -= 1) {
            const message = source[index];
            if (!message || message.is_user) continue;
            inspected += 1;
            const found = storyDateFromMessage(message);
            if (found) return { ...found, index, aiFloor, inspected };
            aiFloor -= 1;
        }
        return null;
    }
    function dateFromTableCell(value) {
        const source = text(value);
        const full = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
        let best = null;
        for (const match of source.matchAll(full)) {
            const first = calendarDate(match[1], match[2], match[3]);
            if (!first) continue;
            const candidate = spanEndDate(source, first, match.index + match[0].length);
            if (!best || candidate.stamp > best.stamp) best = candidate;
        }
        return best;
    }
    function relativeStoryTime(rowDate, anchorDate) {
        if (!rowDate || !anchorDate) return '';
        const days = Math.round((anchorDate.stamp - rowDate.stamp) / 86400000);
        if (days < 0) return '晚于当前剧情';
        if (days === 0) return '当天';
        if (days < 7) return `${days}天前`;
        if (days < 14) return '约1周前';
        if (days < 28) return `约${Math.round(days / 7)}周前`;
        if (days < 60) return '约1个月前';
        if (days < 335) return `约${Math.round(days / 30)}个月前`;
        if (days < 548) return '约1年前';
        return `约${Math.round(days / 365)}年前`;
    }
    function relativeProjection(config, header, rows, anchorDate) {
        const unchanged = { applied: false, header, rows };
        if (!config.relativeTimeEnabled || !anchorDate) return unchanged;
        const timeColumn = header.findIndex(value => text(value).trim() === text(config.relativeTimeColumn).trim());
        if (timeColumn < 1) return unchanged;
        const values = rows.map(row => relativeStoryTime(dateFromTableCell(row?.[timeColumn]), anchorDate));
        if (!values.some(Boolean)) return unchanged;
        const insertAt = timeColumn + 1;
        return {
            applied: true,
            header: [...header.slice(0, insertAt), '距当前剧情', ...header.slice(insertAt)],
            rows: rows.map((row, index) => [...row.slice(0, insertAt), values[index], ...row.slice(insertAt)]),
        };
    }
    /* -------------------- 世界书条目生成与同步 -------------------- */
    function resolveEntryKeys(config, header, rows) {
        const keys = [];
        delimitedList(config.keywords).forEach(token => {
            const column = header.findIndex(value => text(value).trim() === token);
            if (column > 0) {
                rows.forEach(row => keys.push(...delimitedList(row?.[column])));
            } else {
                keys.push(token);
            }
        });
        return [...new Set(keys)];
    }
    function placeEntry(entry, rawPlacement) {
        const config = normalizePlacement(rawPlacement);
        const output = { ...entry, position: config.position, order: config.order };
        if (config.position === 'at_depth_as_system') output.depth = config.depth;
        else delete output.depth;
        return output;
    }
    function relativeTimeNotice(relative) {
        if (!relative?.enabledTables) return { message: '', kind: 'success' };
        return {
            message: relative.anchor
                ? ` 剧情日期：${relative.anchor.label}（AI 第 ${relative.anchor.aiFloor} 层）；相对时间已用于 ${relative.appliedTables}/${relative.enabledTables} 张表。`
                : ` 最新 AI 楼层及前 ${STORY_DATE_AI_LOOKBACK - 1} 层没有识别到“【2025年9月19日”格式，相对时间未生成。`,
            kind: relative.appliedTables < relative.enabledTables ? 'warning' : 'success',
        };
    }
    function buildWorldbookEntries(data, scopedPrefix) {
        const candidates = [];
        const keys = orderedKeys(data);
        const needsRelativeTime = keys.some(key => data[key].exportConfig?.enabled && data[key].exportConfig?.relativeTimeEnabled);
        const storyDate = needsRelativeTime ? latestStoryDate(chat()) : null;
        const relativeTime = {
            enabledTables: 0,
            appliedTables: 0,
            anchor: storyDate,
        };
        const addCandidate = (identity, name, content, keys, placementConfig, type, preventRecursion) => {
            const entryType = type === 'keyword' ? 'keyword' : 'constant';
            const entryKeys = entryType === 'keyword' ? [...new Set(keys || [])] : [];
            if (entryType === 'keyword' && !entryKeys.length) return;
            candidates.push({ identity, name, content, keys: entryKeys, placementConfig, type: entryType, preventRecursion });
        };
        keys.forEach(key => {
            const sheet = data[key];
            const config = normalizeExport(sheet.exportConfig, sheet.name);
            if (!config.enabled) return;
            const header = sheet.content?.[0] || [];
            const rows = (sheet.content || []).slice(1)
                .filter(row => Array.isArray(row) && row.slice(1).some(value => text(value).trim()));
            if (!rows.length) return;
            const name = config.entryName || sheet.name || key;
            const identity = text(sheet.uid || key);
            const projected = relativeProjection(config, header, rows, storyDate);
            if (config.relativeTimeEnabled) {
                relativeTime.enabledTables += 1;
                if (projected.applied) relativeTime.appliedTables += 1;
            }
            const render = selected => {
                const table = markdownTable(projected.header, selected);
                return config.injectionTemplate
                    ? config.injectionTemplate.replace('$1', () => table)
                    : `# ${name}\n\n${table}`;
            };
            if (config.splitByRow) {
                rows.forEach((row, index) => addCandidate(
                    `${identity}:row:${text(row?.[0]) || index + 1}:${index}`,
                    `${name}-${index + 1}`,
                    render([projected.rows[index]]),
                    resolveEntryKeys(config, header, [row]),
                    config.entryPlacement,
                    config.entryType,
                    config.preventRecursion,
                ));
            } else {
                addCandidate(`${identity}:main`, name, render(projected.rows), resolveEntryKeys(config, header, rows), config.entryPlacement, config.entryType, config.preventRecursion);
            }
            if (config.extraIndexEnabled && config.extraIndexColumns.length) {
                const selected = config.extraIndexColumns
                    .map(column => header.findIndex(value => text(value).trim() === column))
                    .filter((index, position, indexes) => index > 0 && indexes.indexOf(index) === position);
                if (selected.length) {
                    const indexHeader = [header[0], ...selected.map(index => header[index])];
                    const indexRows = rows.map(row => [row[0], ...selected.map(index => row[index])]);
                    const indexTable = markdownTable(indexHeader, indexRows);
                    const indexName = config.extraIndexEntryName || `${name}-索引`;
                    const content = config.extraIndexInjectionTemplate
                        ? config.extraIndexInjectionTemplate.replace('$1', () => indexTable)
                        : `# ${indexName}\n\n${indexTable}`;
                    addCandidate(`${identity}:extra`, indexName, content, [], config.extraIndexPlacement, 'constant', config.preventRecursion);
                }
            }
        });
        const nameCounts = new Map();
        candidates.forEach(candidate => nameCounts.set(candidate.name, (nameCounts.get(candidate.name) || 0) + 1));
        const desired = candidates.map(candidate => placeEntry({
            // 单个旧式名称保持不变；只有同名候选才追加稳定 token，避免同名表、
            // 拆分行或索引条目互相覆盖。
            comment: `${scopedPrefix}${candidate.name}${nameCounts.get(candidate.name) > 1 ? `-${projectionScopeToken(candidate.identity)}` : ''}`,
            content: candidate.content,
            keys: candidate.keys,
            enabled: true,
            type: candidate.type,
            prevent_recursion: candidate.preventRecursion,
        }, candidate.placementConfig));
        return { desired, relativeTime };
    }

    // 只比较本插件写入的字段。宿主附加字段不参与判断。
    function sameEntry(old, next) {
        return Object.keys(next).every(key => key === 'keys'
            ? Array.isArray(old.keys) && old.keys.length === next.keys.length && old.keys.every((v, i) => v === next.keys[i])
            : old[key] === next[key]);
    }

    async function syncWorldbook(data, options = {}) {
        const silent = options.silent === true;
        const isFresh = options.isFresh || (() => true);
        const failed = message => {
            if (!silent) notify(message, 'warning');
            return { ok: false, message };
        };
        const projectionScopeKey = currentChatId();
        const h = helper();
        // 没有稳定聊天 ID 时不能安全区分同一本世界书里的临时条目；只读不写。
        if (!projectionScopeKey) {
            return failed('聊天标识尚未就绪，暂不写入世界书临时条目。');
        }
        if (!h || typeof h.getLorebookEntries !== 'function') {
            return failed('未检测到世界书编辑接口，已只保存表格数据。');
        }
        const scopedPrefix = managedProjectionPrefix(projectionScopeKey);
        const book = await resolveTargetBook(projectionScopeKey);
        if (!isFresh()) return { ok: false, stale: true };
        resolvedWorldbookTarget = book;
        updateBookLabel();
        if (!book) {
            return failed('当前没有可用的目标世界书，请在结构与注入中选择。');
        }
        let existing;
        try { existing = await h.getLorebookEntries(book); }
        catch { existing = null; }
        if (!isFresh()) return { ok: false, stale: true };
        if (!Array.isArray(existing)) {
            return failed(`无法读取「${book}」，请在结构与注入中检查目标。`);
        }
        const cleanupKey = JSON.stringify([projectionScopeKey, book]);
        const needsCleanup = cleanedProjectionTarget !== cleanupKey;
        // 切换后的首次同步检查所有本插件残留；后续只维护当前聊天条目。
        const managed = existing.filter(entry => text(entry?.comment).startsWith(needsCleanup ? MANAGED_COMMENT_PREFIX : scopedPrefix));
        const { desired, relativeTime } = buildWorldbookEntries(data, scopedPrefix);
        const byComment = new Map();
        if (!needsCleanup) managed.forEach(entry => {
            const matches = byComment.get(entry.comment) || [];
            matches.push(entry);
            byComment.set(entry.comment, matches);
        });
        if (managed.some(entry => entry.uid === undefined || entry.uid === null)) {
            return failed('临时条目缺少 UID，暂不同步，请刷新世界书后重试。');
        }
        const updates = [], creates = [];
        desired.forEach(next => {
            const previous = byComment.get(next.comment)?.shift();
            if (!previous) creates.push(next);
            else if (!sameEntry(previous, next)) updates.push({ ...next, uid: previous.uid });
        });
        const staleIds = (needsCleanup ? managed : [...byComment.values()].flat()).map(entry => entry.uid);
        try {
            // 先验证所需接口，避免缺少新增接口时先删掉旧临时条目。
            if (staleIds.length && typeof h.deleteLorebookEntries !== 'function') throw new Error('宿主缺少世界书条目删除接口');
            if (creates.length && typeof h.createLorebookEntries !== 'function') throw new Error('宿主缺少世界书条目新增接口');
            if (updates.length && typeof h.setLorebookEntries !== 'function') throw new Error('宿主缺少世界书条目更新接口');
            if (!isFresh()) return { ok: false, stale: true };
            if (staleIds.length) await h.deleteLorebookEntries(book, staleIds);
            if (!isFresh()) return { ok: false, stale: true };
            if (updates.length) await h.setLorebookEntries(book, updates);
            if (!isFresh()) return { ok: false, stale: true };
            if (creates.length) await h.createLorebookEntries(book, creates);
            if (!isFresh()) return { ok: false, stale: true };
            cleanedProjectionTarget = cleanupKey;
            if (!silent) {
                const notice = relativeTimeNotice(relativeTime);
                notify(`世界书「${book}」已同步：更新 ${updates.length} 条，新增 ${creates.length} 条，清理临时条目 ${staleIds.length} 条。${notice.message}`, notice.kind);
            }
            return { ok: true, book, updated: updates.length, created: creates.length, removed: staleIds.length, relativeTime };
        } catch (error) {
            if (!silent) notify(`世界书同步失败：${error?.message || error}`, 'error');
            else console.warn('[数据库] 自动同步世界书失败：', error);
            return { ok: false, message: error?.message || text(error) };
        }
    }

    /* -------------------- 编辑器模型与保存 -------------------- */
    let app = null;
    let settingsReady = false;
    let uiAccentTheme = 'blue';
    let listenerAttached = false;
    let saveInProgress = false;
    let pendingChatReload = false;
    let projectionGeneration = 0;
    let initialProjectionDone = false;
    let projectionScheduled = false;
    let worldbookQueue = Promise.resolve();
    let cleanedProjectionTarget = null;
    let scrollLockSnapshot = null;

    function queueWorldbookSync(data, options = {}) {
        const snapshot = { chat: chat(), chatId: currentChatId() };
        const generation = projectionGeneration;
        const isFresh = () => generation === projectionGeneration && sameChatSnapshot(snapshot) && (!options.isFresh || options.isFresh());
        const task = worldbookQueue.then(() => isFresh()
            ? syncWorldbook(data, { ...options, isFresh })
            : { ok: false, stale: true });
        worldbookQueue = task.catch(() => {});
        return task;
    }
    function createSaveSession() {
        if (!app || !sameChatSnapshot(app)) throw new Error('聊天已切换，请重新打开数据库。');
        if (!app.chat.length) throw new Error('请先打开有消息的聊天。');
        return {
            app,
            chat: chat(),
            chatId: currentChatId(),
            customSaveEnabled: app.customSaveEnabled,
            saveFloor: app.saveFloor,
        };
    }
    function assertSaveSession(session) {
        if (app !== session.app || !sameChatSnapshot(session)) {
            throw new Error('保存期间聊天已切换；已停止后续写入，请在新聊天中重新打开编辑器。');
        }
    }
    async function runSave(task) {
        if (saveInProgress) throw new Error('正在保存，请稍候。');
        const session = createSaveSession();
        saveInProgress = true;
        const root = document.getElementById(ROOT_ID);
        if (root) {
            root.setAttribute('aria-busy', 'true');
            root.querySelector('.win').inert = true;
            root.querySelector('[data-act="save-all"]').textContent = '处理中…';
        }
        try { return await task(session); }
        finally {
            saveInProgress = false;
            const currentRoot = document.getElementById(ROOT_ID);
            if (currentRoot && app) {
                currentRoot.removeAttribute('aria-busy');
                currentRoot.querySelector('.win').inert = false;
                currentRoot.querySelector('[data-act="save-all"]').textContent = saveButtonLabel();
                refreshDirty();
            }
            if (pendingChatReload) {
                pendingChatReload = false;
                triggerProjectionSync();
            }
        }
    }
    function resolveModel() {
        if (!settingsReady) {
            initSettings();
            settingsReady = true;
            const theme = settingsNamespace?.[UI_ACCENT_THEME_KEY];
            if (theme) uiAccentTheme = normalizeUiAccentTheme(theme);
            else void settingGet(UI_ACCENT_THEME_KEY).then(saved => {
                if (!saved || settingsNamespace?.[UI_ACCENT_THEME_KEY]) return;
                uiAccentTheme = normalizeUiAccentTheme(saved);
                applyUiAccentTheme(document.getElementById(ROOT_ID));
            });
        }
        const guide = currentGuide();
        const messages = chat();
        const refs = getFrameRefs(messages);
        const restored = restoreLatestCheckpoint(messages, guide, refs);
        if (refs.length && !restored) {
            throw new Error('当前聊天存在 V2 数据，但没有可读取的完整 checkpoint。为避免覆盖旧数据，数据库已停止载入。');
        }
        return { data: restored || templateFromData(currentScopedTemplate() || guide) };
    }
    function createAppModel(resolved) {
        return {
            chat: chat(), chatId: currentChatId(),
            data: resolved.data,
            active: orderedKeys(resolved.data)[0] || null,
            mode: 'data',
            dirtyData: false,
            dirtyTemplate: false,
            page: 0,
            reverseRows: false,
            customSaveEnabled: false,
            saveFloor: '',
        };
    }
    function sameChatSnapshot(snapshot) {
        return chat() === snapshot.chat && currentChatId() === snapshot.chatId;
    }
    async function syncCurrentChatProjection(generation) {
        const snapshot = { chat: chat(), chatId: currentChatId() };
        const isFresh = () => generation === projectionGeneration && sameChatSnapshot(snapshot);
        if (!snapshot.chatId) {
            cleanedProjectionTarget = null;
            if (app) closeApp();
            return;
        }
        let resolved;
        try {
            resolved = resolveModel();
        } catch (error) {
            // 数据损坏不等于空表，避免因读取失败清空世界书。
            if (isFresh() && document.getElementById(ROOT_ID)) closeApp();
            if (isFresh()) notify(error.message || text(error), 'warning');
            throw error;
        }
        if (!isFresh()) return;
        if (document.getElementById(ROOT_ID) && (!app || !sameChatSnapshot(app))) {
            app = createAppModel(resolved);
            render();
            void loadWorldbookOptions();
        }
        await queueWorldbookSync(resolved.data, { silent: true, isFresh });
    }
    function triggerProjectionSync() {
        // 同一轮事件合并。世界书写入统一排队，已过期的聊天直接跳过。
        ++projectionGeneration;
        if (projectionScheduled) return;
        projectionScheduled = true;
        queueMicrotask(() => {
            projectionScheduled = false;
            void syncCurrentChatProjection(projectionGeneration)
                .catch(error => console.warn('[数据库] 切换聊天失败', error));
        });
    }
    function scheduleInitialProjection(attempt = 0) {
        attachChatListener();
        const h = helper();
        if (!initialProjectionDone && typeof h?.getLorebookEntries === 'function' && (listenerAttached || currentChatId())) {
            initialProjectionDone = true;
            triggerProjectionSync();
        }
        if ((!listenerAttached || !initialProjectionDone) && attempt < 60) {
            setTimeout(() => scheduleInitialProjection(attempt + 1), 1000);
        }
    }
    function modelStatus() {
        const info = checkpointInfo(chat());
        const keys = orderedKeys(app.data);
        const rows = keys.reduce((total, key) => total + Math.max(0, (app.data[key].content?.length || 1) - 1), 0);
        return { ...info, rows, tables: keys.length };
    }
    function writeCurrentTemplateFields(template) {
        const guideContainer = { version: 2, tags: { ...readSlots(GUIDE_FIELD, 'tags') } };
        guideContainer.tags[SLOT] = {
            data: template,
            updatedAt: Date.now(),
            reason: 'minimal_editor',
            templateScopeMode: 'chat_override',
        };
        writeField(GUIDE_FIELD, guideContainer);

        const scopeContainer = { version: 1, template: { ...readSlots(SCOPE_FIELD, 'template') } };
        scopeContainer.template[SLOT] = {
            mode: 'chat_override',
            isolationKey: SLOT,
            templateStr: JSON.stringify(template),
            guideData: template,
            updatedAt: Date.now(),
            source: 'minimal_editor',
            reason: 'minimal_editor',
        };
        writeField(SCOPE_FIELD, scopeContainer);
        // 现行 Guide + Scope 已写好后，旧 TableHeaderGuide 只会造成重复体积。
        if (firstMessage()?.[LEGACY_TEMPLATE_FIELD] != null || metadata()?.[LEGACY_TEMPLATE_FIELD] != null) writeField(LEGACY_TEMPLATE_FIELD, {});
    }
    async function saveData(session = createSaveSession(), templateOnly = false) {
        assertSaveSession(session);
        if (!templateOnly) {
            session.target = selectedSaveTarget(session.chat, session.customSaveEnabled, session.saveFloor);
            if (!session.target) throw new Error('当前聊天还没有 AI 楼层，无法保存表格。');
            if (session.customSaveEnabled && isolatedContainer(session.target.message)[SLOT]) {
                const ok = await askEditor('覆盖已有快照？', `将用当前表格覆盖 AI 第 ${session.saveFloor} 层的快照，保留其他楼层。`, '覆盖快照');
                if (!ok) return false;
                assertSaveSession(session);
            }
        }
        session.data = normalizeData(session.app.data);
        const snapshot = snapshotTemplateFields();
        try {
            writeCurrentTemplateFields(templateFromData(session.data));
            if (templateOnly) await saveChat();
            else session.saved = await writeCheckpoint(session);
            assertSaveSession(session);
        } catch (error) {
            restoreTemplateFields(snapshot);
            throw error;
        }
        if (!templateOnly) session.app.dirtyData = false;
        session.app.dirtyTemplate = false;
        return true;
    }

    async function saveAndSync(session, templateOnly = false) {
        if (!await saveData(session, templateOnly)) return;
        const saved = templateOnly ? '模板已保存' : `已保存到 AI 第 ${session.saved.aiFloor} 层（消息 #${session.saved.index}）`;
        const result = await queueWorldbookSync(session.data, { silent: true, isFresh: () => app === session.app });
        assertSaveSession(session);
        const notice = relativeTimeNotice(result.relativeTime);
        if (result.ok) {
            const change = result.created + result.updated + result.removed;
            notify(`${saved}。世界书「${result.book}」${change ? '已同步' : '内容无变化'}。${notice.message}`, notice.kind);
        } else {
            notify(`${saved}。世界书未同步，${result.message || '目标已切换'}`, 'warning');
        }
        if (app.mode === 'status') renderPage(document.getElementById(ROOT_ID));
        const preview = document.getElementById('acu-date-preview');
        const anchor = result.relativeTime?.anchor;
        if (preview && anchor) preview.value = `${anchor.label} · AI 第 ${anchor.aiFloor} 层`;
    }

    /* -------------------- 界面布局与样式 -------------------- */
    function lockHostScroll() {
        if (!document?.body || scrollLockSnapshot) return;
        const html = document.documentElement;
        scrollLockSnapshot = {
            bodyOverflow: document.body.style.overflow,
            htmlOverflow: html?.style.overflow || '',
        };
        document.body.style.overflow = 'hidden';
        if (html) html.style.overflow = 'hidden';
    }
    function unlockHostScroll() {
        if (!document?.body || !scrollLockSnapshot) return;
        document.body.style.overflow = scrollLockSnapshot.bodyOverflow;
        if (document.documentElement) document.documentElement.style.overflow = scrollLockSnapshot.htmlOverflow;
        scrollLockSnapshot = null;
    }
    function pageRows(content, page, reverse) {
        const count = content.length - 1;
        const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
        const current = Math.max(0, Math.min(page, pageCount - 1));
        const start = current * PAGE_SIZE;
        const items = [];
        for (let i = start; i < Math.min(start + PAGE_SIZE, count); ++i) {
            const id = reverse ? count - i : i + 1;
            items.push({ id, row: content[id] });
        }
        return { page: current, pageCount, items };
    }
    function recordFieldSize(value, label = '') {
        const source = `${text(label)} ${text(value)}`;
        let weight = 0;
        for (const char of source) {
            if (char === '\n') weight += 12;
            else if (/[^\u0000-\u00ff]/.test(char)) weight += 2;
            else weight += 1;
            if (weight > 34) return 'long';
        }
        return 'short';
    }

    function applyUiAccentTheme(root) {
        if (!root) return;
        root.dataset.accent = uiAccentTheme;
        const button = root.querySelector('[data-act="toggle-theme"]');
        if (!button) return;
        const label = uiAccentTheme === 'blue' ? '切换为绿色' : '切换为蓝色';
        button.setAttribute('aria-label', label);
        button.title = label;
        button.setAttribute('aria-pressed', uiAccentTheme === 'green' ? 'true' : 'false');
        const noticeLayer = document.getElementById(NOTICE_ID);
        if (noticeLayer) noticeLayer.dataset.accent = uiAccentTheme;
    }
    async function toggleUiAccentTheme(root) {
        uiAccentTheme = uiAccentTheme === 'blue' ? 'green' : 'blue';
        applyUiAccentTheme(root);
        await settingSet(UI_ACCENT_THEME_KEY, uiAccentTheme);
    }
    /* -------------------- 页面渲染 -------------------- */
    const icons = {
        database: '<ellipse cx="10" cy="5" rx="7" ry="3"/><path d="M3 5v10a7 3 0 0 0 14 0V5M3 10a7 3 0 0 0 14 0"/>',
        palette: '<path d="M10 2a8 8 0 1 0 0 16c2.4 0 .2-2.4 1.3-3.9 1.1-1.5 6.7 1 6.7-4.2A8 8 0 0 0 10 2Z"/><path stroke-width="2.5" d="M6 9h.1M9 6h.1M13 7h.1M6.8 13h.1"/>',
        close: '<path d="m5 5 10 10M15 5 5 15"/>',
        plus: '<path d="M4 10h12M10 4v12"/>',
        delete: '<path d="M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M8.5 8v6M11.5 8v6"/>',
        up: '<path d="m5 12 5-5 5 5"/>',
        down: '<path d="m5 8 5 5 5-5"/>',
        prev: '<path d="m12 5-5 5 5 5"/>',
        next: '<path d="m8 5 5 5-5 5"/>',
        sort: '<path d="M4 5h9M4 10h6M4 15h3M15 8v8l-3-3m3 3 3-3"/>',
    };
    function icon(name) {
        return `<svg viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" fill="none" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${icons[name]}</svg>`;
    }
    function iconButton(action, label, glyph, attrs = '') {
        return `<button class="iconbtn" data-act="${action}" title="${label}" aria-label="${label}" ${attrs}>${icon(glyph)}</button>`;
    }
    const modes = { data: '数据', config: '结构与注入', template: '模板', status: '状态', backup: '数据管理' };

    function render() {
        const root = document.getElementById(ROOT_ID);
        if (!app || !root) return;
        const keys = orderedKeys(app.data);
        if (!app.active || !app.data[app.active]) app.active = keys[0] || null;
        if (!root.querySelector('.win')) {
            root.innerHTML = `<div class="mask"><section class="win" role="dialog" aria-modal="true" aria-label="数据库编辑器">
              <header class="head"><h1>${icon('database')}数据库</h1><span class="chat-id"></span>
                ${iconButton('toggle-theme', '切换颜色', 'palette')}${iconButton('close', '关闭', 'close')}</header>
              <div class="body"><aside class="side" aria-label="表格选择">
                <div class="side-title">当前表格</div><div id="acu-sheet-list"></div>
                <div class="side-actions"><button class="minibtn" data-act="add-sheet">${icon('plus')}新表</button>${iconButton('delete-sheet', '删除当前表', 'delete')}</div>
              </aside><div class="main"><nav class="tabs" aria-label="编辑器页面">
                ${Object.entries(modes).map(([id, name]) => `<button data-mode="${id}">${name}</button>`).join('')}
              </nav><main class="content" id="acu-content"></main></div></div>
              <footer class="foot"><span class="dirty" role="status"></span><button class="btn" data-act="save-all"></button></footer>
            </section></div>`;
            applyUiAccentTheme(root);
            bindEvents(root);
        }
        const chatId = root.querySelector('.chat-id');
        chatId.textContent = chatId.title = currentChatId() || '未连接聊天';
        const list = root.querySelector('#acu-sheet-list');
        list.innerHTML = keys.map((key, i) => {
            const active = app.active === key;
            const attr = `data-key="${esc(key)}"`;
            const name = esc(app.data[key].name);
            return `<div class="sheet${active ? ' active' : ''}">
                <button class="sheet-name" ${attr} title="${name}" aria-pressed="${active}">${name}</button>
                ${active && keys.length > 1 ? `<span class="sheet-order">
                  ${iconButton('up','上移表格','up',attr + (i ? '' : ' disabled'))}
                  ${iconButton('down','下移表格','down',attr + (i < keys.length - 1 ? '' : ' disabled'))}
                </span>` : ''}</div>`;
        }).join('');
        list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        root.querySelector('[data-act="delete-sheet"]').disabled = !app.active;
        root.querySelector('[data-act="save-all"]').textContent = saveButtonLabel();
        root.querySelectorAll('[data-mode]').forEach(tab => tab.setAttribute('aria-current', tab.dataset.mode === app.mode ? 'page' : 'false'));
        refreshDirty();
        renderPage(root);
    }

    function renderPage(root) {
        const content = root.querySelector('#acu-content');
        const sheet = app.data[app.active];
        content.classList.toggle('data-content', app.mode === 'data' && !!sheet);
        content.scrollTop = 0;
        if (app.mode === 'data' && sheet) renderData(content, sheet);
        else if (app.mode === 'config' && sheet) renderConfig(content, sheet);
        else if (app.mode === 'template') renderTemplate(content);
        else if (app.mode === 'status') renderStatus(content);
        else if (app.mode === 'backup') renderBackup(content);
        else content.innerHTML = '<div class="empty">还没有表格，点击「新表」或导入模板。</div>';
    }

    function renderData(element, sheet) {
        const header = sheet.content[0];
        const { items, page, pageCount } = pageRows(sheet.content, app.page, app.reverseRows);
        app.page = page;
        const labels = header.slice(2);
        const records = items.map(({ row, id }) => {
            const fields = labels.map((label, i) => {
                const value = row[i + 2];
                return `<div class="record-field ${recordFieldSize(value, label)}">
                  <span class="record-label">${esc(label)}</span>
                  <div class="record-value" aria-label="${esc(label)}" contenteditable="plaintext-only" data-cell-row="${id}" data-cell-col="${i + 2}">${esc(value)}</div>
                </div>`;
            }).join('');
            return `<article class="record-card"><header class="record-head">
                <span class="record-number">#${esc(text(row[0]).replace(/^#\s*/, ''))}</span>
                <span class="record-name" aria-label="${esc(header[1])}" contenteditable="plaintext-only" data-placeholder="未填写" data-cell-row="${id}" data-cell-col="1">${esc(row[1])}</span>
                ${iconButton('delete-row', '删除此行', 'delete', `data-row="${id}"`)}
              </header><div class="record-fields">${fields}</div></article>`;
        }).join('');
        element.innerHTML = `<div class="toolbar records-tools"><strong>${esc(sheet.name)}</strong><span class="hint">${sheet.content.length - 1} 行</span>
            <span class="grow"></span>
            ${pageCount > 1 ? `<span class="pages">${iconButton('prev-page','上一页','prev',page === 0 ? 'disabled' : '')}
            ${page + 1} / ${pageCount}${iconButton('next-page','下一页','next',page + 1 === pageCount ? 'disabled' : '')}</span>` : ''}
            <button class="minibtn" data-act="toggle-row-order" aria-pressed="${app.reverseRows}" title="切换行顺序">${icon('sort')}${app.reverseRows ? '倒序' : '正序'}</button>
            <button class="btn" data-act="add-row">${icon('plus')}添加行</button></div>
            <div class="record-list">${records || '<div class="empty">点击「添加行」写下第一条记录。</div>'}</div>`;
    }
    function placementHtml(prefix, value) {
        const options = { at_depth_as_system: '系统深度', before_character_definition: '角色定义前', after_character_definition: '角色定义后' };
        return `<div class="placement-grid">
          <label class="field">位置<select data-place="${prefix}-position" aria-label="条目位置">
            ${Object.entries(options).map(([id, name]) => `<option value="${id}" ${value.position === id ? 'selected' : ''}>${name}</option>`).join('')}
          </select></label>
          <label class="field">深度<input type="number" data-place="${prefix}-depth" value="${value.depth}" ${value.position === 'at_depth_as_system' ? '' : 'disabled'}></label>
          <label class="field">顺序<input type="number" data-place="${prefix}-order" value="${value.order}"></label>
        </div>`;
    }
    function worldbookTargetOptionsHtml() {
        const selected = worldbookTarget || 'auto';
        const names = [...worldbookOptions];
        if (selected !== 'auto' && !names.includes(selected)) names.unshift(selected);
        return `<option value="auto" ${selected === 'auto' ? 'selected' : ''}>自动：角色卡主世界书</option>${names.map(name => `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(name)}${boundWorldbookOptions.includes(name) ? '（角色卡绑定）' : ''}</option>`).join('')}`;
    }
    function timeColumnOptions(sheet) {
        const selected = sheet.exportConfig.relativeTimeColumn;
        return '<option value="">请选择列</option>' + sheet.content[0].slice(1).map(value => {
            const name = text(value).trim();
            return `<option value="${esc(name)}" ${name === selected ? 'selected' : ''}>${esc(name || '未命名列')}</option>`;
        }).join('');
    }
    function storyDateLabel() {
        const date = latestStoryDate();
        return date ? `${date.label} · AI 第 ${date.aiFloor} 层` : `最近 ${STORY_DATE_AI_LOOKBACK} 个 AI 楼层未识别`;
    }
    function renderConfig(element, sheet) {
        const config = sheet.exportConfig;
        const header = sheet.content[0];
        const toggle = (key, label) => `<label class="check"><input type="checkbox" data-export="${key}" ${config[key] ? 'checked' : ''}>${label}</label>`;
        element.innerHTML = `<div class="toolbar"><strong>结构与注入</strong><span class="grow"></span>
          <button class="minibtn" data-act="save-template-chat">保存结构并同步</button></div>
          <section class="card">
            <div class="form-grid">
              <label class="field col-8">表格名称<input data-config="name" value="${esc(sheet.name)}"></label>
              <label class="field col-4">顺序编号<input type="number" data-config="orderNo" value="${sheet.orderNo}"></label>
            </div>
            <div class="section-head subpanel"><h2>列定义</h2><button class="minibtn" data-act="add-col">${icon('plus')}添加列</button></div>
            <div class="columns">${header.slice(1).map((value, i) => `<div class="column-row">
              <span class="index">${i + 1}</span><input aria-label="第 ${i + 1} 列" data-col="${i + 1}" value="${esc(value)}">
              ${iconButton('delete-col', '删除此列', 'delete', `data-col="${i + 1}" ${header.length <= 2 ? 'disabled' : ''}`)}
            </div>`).join('')}</div>
          </section>
          <section class="card">
            <div class="section-head"><h2>目标世界书</h2>${helpHtml('目标世界书','当前聊天的全部表共用。切换聊天或目标书时，只清理目标书内的临时表格。')}</div>
            <div class="target-row"><select id="acu-worldbook-target" aria-label="目标世界书">${worldbookTargetOptionsHtml()}</select>
              <button class="minibtn" data-act="refresh-worldbooks">刷新列表</button></div>
            <p class="hint">当前目标　<span id="acu-book-label">${esc(resolvedWorldbookTarget || '未绑定，请选择世界书')}</span></p>
          </section>
          <section class="card">
            <div class="section-head"><h2>世界书注入</h2><span class="grow"></span>${toggle('enabled','启用此表注入')}</div>
            <div class="option-strip">${toggle('splitByRow','每行单独条目')}${toggle('preventRecursion','防止递归')}</div>
            <div class="form-grid">
              <label class="field col-8">条目名称<input data-export="entryName" value="${esc(config.entryName)}"></label>
              <label class="field col-4">条目类型<select data-export="entryType"><option value="constant">常量</option>
                <option value="keyword" ${config.entryType === 'keyword' ? 'selected' : ''}>关键词</option></select></label>
              <label class="field wide" id="acu-keywords" ${config.entryType === 'keyword' ? '' : 'hidden'}>关键词
                <input data-export="keywords" value="${esc(config.keywords)}" placeholder="固定词或列名，用逗号分隔"></label>
              <label class="field wide">注入模板<textarea data-export="injectionTemplate" placeholder="$1 代表表格">${esc(config.injectionTemplate)}</textarea></label>
            </div>
            ${placementHtml('entry', config.entryPlacement)}
            <div class="subpanel">
              <div class="section-head"><h3>相对剧情时间</h3>${helpHtml('相对剧情时间', '优先用最新 AI 楼层 <content> 后最后一个“【年月日”。找不到才逐层向前，最多看 5 层。跨度取结束日期，仅在世界书中显示。')}<span class="grow"></span>${toggle('relativeTimeEnabled','启用时间差')}</div>
              <div id="acu-time-fields" class="grid2" ${config.relativeTimeEnabled ? '' : 'hidden'}>
                <label class="field">表格中的时间列<select data-export="relativeTimeColumn">${timeColumnOptions(sheet)}</select></label>
                <label class="field">当前识别结果<input id="acu-date-preview" value="${config.relativeTimeEnabled ? esc(storyDateLabel()) : ''}" readonly></label>
              </div>
            </div>
            <div class="subpanel">
              <div class="section-head"><h3>额外索引</h3>${helpHtml('额外索引','从指定列生成一份常量索引，可独立设置注入位置。')}<span class="grow"></span>${toggle('extraIndexEnabled','启用索引')}</div>
              <div id="acu-index-fields" ${config.extraIndexEnabled ? '' : 'hidden'}>
                <div class="form-grid">
                  <label class="field col-6">索引条目名称<input data-export="extraIndexEntryName" value="${esc(config.extraIndexEntryName)}"></label>
                  <label class="field col-6">索引列<input data-export="extraIndexColumns" value="${esc(config.extraIndexColumns.join('，'))}" placeholder="列名，用逗号分隔"></label>
                  <label class="field wide">索引注入模板<textarea data-export="extraIndexInjectionTemplate" placeholder="$1 代表索引表格">${esc(config.extraIndexInjectionTemplate)}</textarea></label>
                </div>
                ${placementHtml('extra', config.extraIndexPlacement)}
              </div>
            </div>
          </section>`;
    }
    function renderTemplate(element) {
        element.innerHTML = `<section class="card"><h2>当前聊天模板</h2><p class="hint">包含表结构、列定义和世界书设置，不含数据行。</p><div class="toolbar"><button class="btn" data-act="save-template-chat">保存模板并同步世界书</button><button class="btn secondary" data-act="download-template">导出模板 JSON</button><label class="btn secondary" for="acu-template-file">导入模板 JSON</label><input class="file" id="acu-template-file" type="file" accept="application/json"></div><div class="code">${esc(templateOverview(app.data))}</div></section>`;
    }
    function renderStatus(element) {
        const status = modelStatus();
        const latest = status.latest;
        const checkpoint = latest?.frame?.checkpoint;
        const latestLabel = latest ? `AI 第 ${latest.aiFloor} 层 · 消息 #${latest.index}` : '尚未保存';
        const fullCheckpointLabel = status.fullCheckpoints.length
            ? status.fullCheckpoints.map(ref => `AI 第 ${ref.aiFloor} 层（消息 #${ref.index}）`).join('、')
            : '暂无';
        element.innerHTML = `<section class="card"><h2>当前聊天状态</h2><div class="status-list">
          <div class="stat full-checkpoint-stat"><b>聊天标识</b><span>${esc(currentChatId() || '未连接')}</span></div><div class="stat"><b>表格 / 数据行</b><span>${status.tables} / ${status.rows}</span></div>
          <div class="stat"><b>当前聊天 AI 楼层</b><span>${aiFloorCount(chat())}</span></div><div class="stat"><b>最近一次保存</b><span>${esc(latestLabel)}</span></div>
          <div class="stat"><b>保存时间</b><span>${checkpoint?.createdAt ? new Date(checkpoint.createdAt).toLocaleString() : '尚未保存'}</span></div>
          <div class="stat full-checkpoint-stat"><b>已保存 full checkpoint 的 AI 楼层</b><span>${esc(fullCheckpointLabel)}</span></div>
          </div></section>`;
    }
    function helpHtml(title, description) {
        return `<details class="inline-help"><summary aria-label="${esc(title)}说明">i</summary><p class="hint">${esc(description)}</p></details>`;
    }
    function saveButtonLabel() {
        return app.customSaveEnabled
            ? `保存到 AI 第 ${app.saveFloor || '…'} 层并同步世界书`
            : '保存并同步世界书';
    }
    function renderBackup(element) {
        const totalAiFloors = aiFloorCount(chat());
        element.innerHTML = `<section class="card"><div class="manage-head"><h2>数据管理</h2>${helpHtml('数据管理', '备份只包含当前模板和表格数据。导入后点击保存才会写回聊天；删除旧 checkpoint 可减小聊天文件。')}</div><div class="toolbar"><button class="btn secondary" data-act="download-backup">导出数据备份</button><label class="btn secondary" for="acu-backup-file">导入数据备份</label><input class="file" id="acu-backup-file" type="file" accept="application/json"></div></section>
          <section class="card"><div class="manage-head"><h2>保存位置</h2>${helpHtml('保存位置', '默认保存到最新 AI 楼层。指定旧楼层会保存当前编辑器的完整表格，不删除后续快照；重新载入仍读取位置最后的快照。关闭编辑器或切换聊天后恢复默认。')}</div>
          <label class="check"><input id="acu-custom-save" type="checkbox" ${app.customSaveEnabled ? 'checked' : ''}>保存到指定 AI 楼层</label>
          <div class="field" id="acu-save-floor-field" ${app.customSaveEnabled ? '' : 'hidden'}><label for="acu-save-floor">目标 AI 楼层（1–${totalAiFloors}）</label><input id="acu-save-floor" type="number" min="1" max="${totalAiFloors}" step="1" value="${esc(app.saveFloor)}" placeholder="${totalAiFloors || 1}"></div></section>
          <section class="card"><div class="manage-head"><h2>删除旧 checkpoint（按 AI 楼层）</h2>${helpHtml('删除旧 checkpoint', '首尾均包含，留空表示从第一层到最后一层。只删除本精简版空标签槽的完整 checkpoint；聊天正文、模板和其他标签槽保留。剩余记录须能由完整 checkpoint 独立载入。')}</div>
          <div class="grid2"><div class="field"><label for="acu-delete-start">起始 AI 楼层</label><input id="acu-delete-start" type="number" min="1" max="${totalAiFloors || 1}" placeholder="1"></div><div class="field"><label for="acu-delete-end">结束 AI 楼层</label><input id="acu-delete-end" type="number" min="1" max="${totalAiFloors || 1}" placeholder="${totalAiFloors || 1}"></div></div>
          <div class="manage-actions"><span class="hint">当前聊天共 ${totalAiFloors} 个 AI 楼层</span><button class="btn warn" data-act="delete-ai-range" ${totalAiFloors ? '' : 'disabled'}>删除范围内 checkpoint</button></div></section>
          <section class="card"><div class="manage-head"><h2>卸载式清理当前聊天</h2>${helpHtml('卸载式清理当前聊天', '删除整个聊天中已知的新旧数据库字段、首楼模板、ScopedConfig、旧表头和 metadata owner。聊天正文保留，表结构需要重新导入，建议先导出备份。')}<button class="btn warn manage-delete" data-act="purge-chat-data" ${chat().length ? '' : 'disabled'}>彻底移除本聊天数据库痕迹</button></div></section>`;
    }
    function buildBackup() {
        return {
            format: 'acu-v2-minimal-backup',
            version: 1,
            exportedAt: new Date().toISOString(),
            chatId: currentChatId(),
            messageCount: chat().length,
            template: templateFromData(app.data),
            // 备份也只导出当前精简版白名单，避免把旧 SQL/自动填表字段、
            // 外部索引状态或原版内置表再次带回聊天。
            data: normalizeData(app.data, true),
        };
    }
    function download(filename, value) {
        const blob = new Blob([value], { type: 'application/json;charset=utf-8' });
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(blob);
        anchor.download = filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    }

    /* -------------------- 编辑、导入与事件处理 -------------------- */
    // 对话框由编辑器持有。聊天改变或窗口关闭时按取消处理。
    function askEditor(title, description, action, initial) {
        const root = document.getElementById(ROOT_ID);
        const owner = app;
        const input = initial !== undefined;
        const dialog = document.createElement('dialog');
        dialog.setAttribute('aria-labelledby', 'acu-question');
        dialog.innerHTML = `<form method="dialog">
          <h2 id="acu-question">${esc(title)}</h2>
          ${description ? `<p>${esc(description)}</p>` : ''}
          ${input ? `<input aria-label="${esc(title)}" value="${esc(initial)}" required autofocus>` : ''}
          <div class="manage-actions"><button class="minibtn" type="button" ${input ? '' : 'autofocus'}>取消</button>
          <button class="btn ${input ? '' : 'warn'}" type="submit" value="ok">${esc(action)}</button></div>
        </form>`;
        root.appendChild(dialog);
        return new Promise(resolve => {
            const field = dialog.querySelector('input');
            dialog.querySelector('button').onclick = () => dialog.close();
            dialog.onclose = () => {
                const ok = dialog.returnValue === 'ok' && owner === app && sameChatSnapshot(owner);
                dialog.remove();
                resolve(ok && (field ? field.value.trim() : true));
            };
            dialog.showModal();
            field?.select();
        });
    }
    async function addSheet() {
        const name = await askEditor('新表名称', '', '新建', '新建表格');
        if (!name) return;
        const key = newSheetKey();
        app.data[key] = normalizeSheet({
            uid: key,
            name,
            content: [[null, '列1']],
            orderNo: orderedKeys(app.data).length,
        }, key, true);
        app.active = key;
        app.mode = 'data';
        app.page = 0;
        app.dirtyData = true;
        app.dirtyTemplate = true;
        render();
    }
    async function deleteActiveSheet() {
        if (!app.active || !app.data[app.active]) return;
        const key = app.active;
        if (!await askEditor('删除表格', `保存后将从当前聊天移除「${app.data[key].name}」及其全部记录。`, '删除表格')) return;
        delete app.data[key];
        app.active = orderedKeys(app.data)[0] || null;
        app.dirtyData = true;
        app.dirtyTemplate = true;
        render();
    }
    function moveSheet(key, delta) {
        const keys = orderedKeys(app.data);
        const from = keys.indexOf(key);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= keys.length) return;
        [keys[from], keys[to]] = [keys[to], keys[from]];
        keys.forEach((item, index) => { app.data[item].orderNo = index; });
        app.dirtyTemplate = true;
        render();
    }
    function addRow() {
        const sheet = app.data[app.active];
        if (!sheet) return;
        const used = new Set(sheet.content.slice(1).map(row => text(row?.[0])));
        let rowId = String(sheet.content.length);
        while (used.has(rowId)) rowId = String(Number(rowId) + 1);
        sheet.content.push([rowId, ...new Array(Math.max(0, sheet.content[0].length - 1)).fill('')]);
        app.page = app.reverseRows ? 0 : Math.max(0, Math.ceil((sheet.content.length - 1) / PAGE_SIZE) - 1);
        app.dirtyData = true;
        renderPage(document.getElementById(ROOT_ID));
        refreshDirty();
        const input = document.querySelector(`#acu-content [data-cell-row="${sheet.content.length - 1}"][data-cell-col="1"]`);
        input?.focus({ preventScroll: true });
        input?.closest('.record-card').scrollIntoView({ block: 'nearest' });
    }
    async function deleteRow(index) {
        const sheet = app.data[app.active];
        if (!sheet || index < 1 || index >= sheet.content.length) return;
        if (!await askEditor('删除记录', `删除 #${sheet.content[index][0]} ${text(sheet.content[index][1]).slice(0, 60)}？`, '删除记录')) return;
        const top = document.querySelector('#acu-content .record-list').scrollTop;
        sheet.content.splice(index, 1);
        app.dirtyData = true;
        renderPage(document.getElementById(ROOT_ID));
        document.querySelector('#acu-content .record-list').scrollTop = top;
        refreshDirty();
    }
    async function addColumn() {
        const sheet = app.data[app.active];
        if (!sheet) return;
        const name = await askEditor('新列名称', '', '添加列', `列${sheet.content[0].length}`);
        if (!name) return;
        sheet.content[0].push(name);
        sheet.content.slice(1).forEach(row => row.push(''));
        app.dirtyData = true;
        app.dirtyTemplate = true;
        render();
    }
    async function deleteColumn(index) {
        const sheet = app.data[app.active];
        if (!sheet || index < 1 || index >= sheet.content[0].length) return;
        if (sheet.content[0].length <= 2) return notify('请至少保留一列。', 'warning');
        if (!await askEditor('删除列', `「${sheet.content[0][index]}」及整列数据会一并删除。`, '删除列')) return;
        if (sheet.exportConfig.relativeTimeColumn === text(sheet.content[0][index]).trim()) sheet.exportConfig.relativeTimeColumn = '';
        sheet.content.forEach(row => row.splice(index, 1));
        app.dirtyData = true;
        app.dirtyTemplate = true;
        render();
    }
    function updateExportField(sheet, field, element) {
        const config = sheet.exportConfig;
        config[field] = element.type === 'checkbox'
            ? element.checked
            : field === 'extraIndexColumns' ? delimitedList(element.value) : element.value;
        app.dirtyTemplate = true;
    }
    function updatePlacementField(sheet, token, element) {
        const target = token.startsWith('entry-')
            ? sheet.exportConfig.entryPlacement
            : token.startsWith('extra-') ? sheet.exportConfig.extraIndexPlacement : null;
        if (!target) return;
        const field = token.endsWith('-position') ? 'position' : token.endsWith('-depth') ? 'depth' : 'order';
        target[field] = field === 'position' ? element.value : (Number(element.value) || 0);
        app.dirtyTemplate = true;
    }
    async function readJsonFile(file, isBackup) {
        const targetApp = app;
        const snapshot = { chat: chat(), chatId: currentChatId() };
        try {
            const parsed = parseJson(await file.text(), null);
            if (app !== targetApp || !sameChatSnapshot(snapshot)) return;
            if (saveInProgress) throw new Error('正在保存，请稍后重新导入。');
            if (!parsed) throw new Error('JSON 格式不正确');
            const source = isBackup ? parsed.data : (parsed.template || parsed);
            if (!isObject(source) || (!source.mate && !Object.keys(source).some(isSheetKey))) {
                throw new Error(isBackup ? '请选择从数据管理导出的备份文件。' : '文件中没有模板。');
            }
            app.data = isBackup ? normalizeData(source) : normalizeData(app.data, true, templateFromData(source));
            app.active = orderedKeys(app.data)[0] || null;
            app.page = 0;
            app.dirtyData = true;
            app.dirtyTemplate = true;
            render();
            notify('文件已读入；点击保存后才会写入当前聊天。', 'success');
        } catch (error) {
            notify(`读取失败：${error.message}`, 'error');
        }
    }
    async function reloadAfterCleanup() {
        app = createAppModel(resolveModel());
        render();
        await queueWorldbookSync(normalizeData(app.data), { silent: true });
    }
    function refreshDirty() {
        const indicator = document.getElementById(ROOT_ID)?.querySelector('.dirty');
        if (!indicator || !app) return;
        const dirty = app.dirtyData || app.dirtyTemplate;
        const label = dirty ? '有未保存修改' : '已保存';
        if (indicator.textContent !== label) indicator.textContent = label;
        indicator.classList.toggle('pending', dirty);
    }
    function bindEvents(root) {
        root.onkeydown = event => {
            if (event.key !== 'Escape' || event.isComposing || saveInProgress || event.target.closest('dialog')) return;
            event.stopPropagation();
            const help = root.querySelector('.inline-help[open]');
            if (help) help.open = false;
            else requestClose();
        };
        root.onclick = async event => {
            const target = event.target.closest('[data-act],[data-mode],[data-key]');
            root.querySelectorAll('.inline-help[open]').forEach(panel => {
                if (!panel.contains(event.target)) panel.open = false;
            });
            if (!target || saveInProgress) return;
            const action = target.dataset.act;
            if (target.dataset.mode) {
                if (target.dataset.mode === app.mode) return;
                root.querySelector('[aria-current="page"]')?.setAttribute('aria-current', 'false');
                app.mode = target.dataset.mode;
                target.setAttribute('aria-current', 'page');
                renderPage(root);
                return;
            }
            if (target.dataset.key && !action) { app.active = target.dataset.key; app.mode = 'data'; app.page = 0; render(); return; }
            if (action === 'close') { requestClose(); return; }
            if (action === 'toggle-theme') { await toggleUiAccentTheme(root); return; }
            if (action === 'add-sheet') { addSheet(); return; }
            if (action === 'delete-sheet') { deleteActiveSheet(); return; }
            if (action === 'up' || action === 'down') { moveSheet(target.dataset.key, action === 'up' ? -1 : 1); return; }
            if (action === 'add-row') { addRow(); return; }
            if (action === 'prev-page') { app.page = Math.max(0, app.page - 1); renderPage(root); return; }
            if (action === 'next-page') { app.page += 1; renderPage(root); return; }
            if (action === 'toggle-row-order') { app.reverseRows = !app.reverseRows; app.page = 0; renderPage(root); return; }
            if (action === 'delete-row') { deleteRow(Number(target.dataset.row)); return; }
            if (action === 'add-col') { addColumn(); return; }
            if (action === 'delete-col') { deleteColumn(Number(target.dataset.col)); return; }
            if (action === 'refresh-worldbooks') {
                try {
                    if (!await loadWorldbookOptions()) return;
                    notify(worldbookOptions.length ? `已找到 ${worldbookOptions.length} 本世界书。` : '没有通过当前接口找到世界书。', worldbookOptions.length ? 'success' : 'warning');
                } catch (error) { notify(`读取世界书列表失败：${error?.message || error}`, 'error'); }
                return;
            }
            if (action === 'delete-ai-range') {
                const first = root.querySelector('#acu-delete-start');
                const last = root.querySelector('#acu-delete-end');
                if (!first.reportValidity() || !last.reportValidity()) return;
                const start = first.value, end = last.value;
                let range;
                try { range = normalizeAiFloorRange(start, end, chat()); }
                catch (error) { notify(error.message || text(error), 'error'); return; }
                const dirtyWarning = app.dirtyData || app.dirtyTemplate
                    ? '\n\n当前编辑器还有未保存修改；删除后这些修改会丢失。'
                    : '';
                if (!await askEditor('删除旧快照', `将移除 AI 第 ${range.start} 到第 ${range.end} 层的表格快照，包含首尾两层。保留聊天正文和模板。此操作无法撤销。${dirtyWarning}`, '删除范围内快照')) return;
                try {
                    const result = await runSave(session => deleteStoredFramesByAiFloor(range.start, range.end, session));
                    if (result.removed) await reloadAfterCleanup();
                    notify(result.removed ? `已删除 ${result.removed} 个旧 checkpoint，聊天 JSON 预计减少约 ${result.removedCharacters || 0} 字节。` : '指定范围内没有可安全删除的 checkpoint。', 'success');
                } catch (error) { notify(`删除失败：${error?.message || error}`, 'error'); }
                return;
            }
            if (action === 'purge-chat-data') {
                const dirtyWarning = app.dirtyData || app.dirtyTemplate
                    ? '\n\n当前编辑器还有未保存修改；清理后这些修改会丢失。'
                    : '';
                if (!await askEditor('彻底清理当前聊天', `本聊天的全部表格、快照、模板和已知旧字段都将被移除。正文保留，建议先导出数据备份。${dirtyWarning}`, '彻底清理')) return;
                try {
                    const result = await runSave(deleteAllKnownPluginData);
                    if (result.changed) await reloadAfterCleanup();
                    notify(result.removed || result.metadataChanges?.length ? `已卸载本聊天数据库痕迹，预计减少约 ${result.removedCharacters || 0} 字节。` : '当前聊天没有发现已知数据库痕迹。', 'success');
                } catch (error) { notify(`卸载式清理失败：${error?.message || error}`, 'error'); }
                return;
            }
            try {
                if (action === 'save-all' || action === 'save-template-chat') {
                    await runSave(session => saveAndSync(session, action === 'save-template-chat'));
                    return;
                }
                if (action === 'download-template') { download('数据库-模板.json', JSON.stringify(templateFromData(app.data), null, 2)); return; }
                if (action === 'download-backup') {
                    download('数据库-数据备份.json', JSON.stringify(buildBackup(), null, 2));
                    return;
                }
            } catch (error) { notify(error.message || text(error), 'error'); }
        };
        root.oninput = event => {
            const element = event.target;
            if (element.type === 'checkbox' || element.type === 'file' || element.tagName === 'SELECT') return;
            if (element.id === 'acu-save-floor') {
                app.saveFloor = element.value;
                root.querySelector('[data-act="save-all"]').textContent = saveButtonLabel();
                return;
            }
            if (element.dataset.cellRow) {
                const sheet = app.data[app.active];
                const row = Number(element.dataset.cellRow);
                const column = Number(element.dataset.cellCol);
                if (sheet?.content?.[row]) {
                    const value = typeof element.innerText === 'string' ? element.innerText : element.textContent;
                    sheet.content[row][column] = text(value).replace(/\r\n/g, '\n');
                    const field = element.closest('.record-field');
                    if (field) {
                        const label = field.querySelector('.record-label')?.textContent || '';
                        const size = recordFieldSize(value, label);
                        if (!field.classList.contains(size)) field.className = `record-field ${size}`;
                    }
                    app.dirtyData = true;
                }
                refreshDirty();
                return;
            }
            const sheet = app.data[app.active];
            if (element.dataset.config && sheet) {
                const field = element.dataset.config;
                sheet[field] = field === 'orderNo' ? (Number(element.value) || 0) : element.value;
                if (field === 'name') {
                    const label = root.querySelector('.sheet.active .sheet-name');
                    label.textContent = label.title = element.value;
                }
                app.dirtyTemplate = true;
            } else if (element.dataset.col && sheet) {
                const index = Number(element.dataset.col);
                sheet.content[0][index] = element.value;
                app.dirtyTemplate = true;
            } else if (element.dataset.export && sheet) updateExportField(sheet, element.dataset.export, element);
            else if (element.dataset.place) updatePlacementField(sheet, element.dataset.place, element);
            refreshDirty();
        };
        root.onchange = event => {
            const element = event.target;
            if (element.id === 'acu-custom-save') {
                app.customSaveEnabled = element.checked;
                if (element.checked && !app.saveFloor) app.saveFloor = String(aiFloorCount(chat()) || '');
                root.querySelector('#acu-save-floor-field').hidden = !element.checked;
                root.querySelector('#acu-save-floor').value = app.saveFloor;
                root.querySelector('[data-act="save-all"]').textContent = saveButtonLabel();
                return;
            }
            if (element.id === 'acu-template-file' && element.files?.[0]) { void readJsonFile(element.files[0], false); return; }
            if (element.id === 'acu-backup-file' && element.files?.[0]) { void readJsonFile(element.files[0], true); return; }
            if (element.id === 'acu-worldbook-target') {
                void setWorldbookTarget(element.value)
                    .catch(error => notify(`设置世界书失败：${error?.message || error}`, 'error'));
                return;
            }
            if (element.dataset.col) {
                const sheet = app.data[app.active];
                const previous = element.defaultValue.trim();
                const current = element.value.trim();
                const config = sheet.exportConfig;
                if (previous && current && previous !== current) {
                    if (config.relativeTimeColumn === previous) config.relativeTimeColumn = current;
                    config.extraIndexColumns = config.extraIndexColumns.map(name => name === previous ? current : name);
                    config.keywords = config.keywords.split(/([,，\n])/).map(name => name.trim() === previous ? current : name).join('');
                    root.querySelector('[data-export="extraIndexColumns"]').value = config.extraIndexColumns.join('，');
                    root.querySelector('[data-export="keywords"]').value = config.keywords;
                }
                element.defaultValue = element.value;
                root.querySelector('[data-export="relativeTimeColumn"]').innerHTML = timeColumnOptions(sheet);
                return;
            }
            if (element.type !== 'checkbox' && element.tagName !== 'SELECT') return;
            const sheet = app.data[app.active];
            if (element.dataset.export && sheet) {
                updateExportField(sheet, element.dataset.export, element);
                switch (element.dataset.export) {
                    case 'relativeTimeEnabled':
                        root.querySelector('#acu-time-fields').hidden = !element.checked;
                        if (element.checked) root.querySelector('#acu-date-preview').value = storyDateLabel();
                        break;
                    case 'extraIndexEnabled':
                        root.querySelector('#acu-index-fields').hidden = !element.checked;
                        break;
                    case 'entryType':
                        root.querySelector('#acu-keywords').hidden = element.value !== 'keyword';
                        break;
                }
            }
            if (element.dataset.place) {
                updatePlacementField(sheet, element.dataset.place, element);
                element.closest('.placement-grid').querySelector('[data-place$="-depth"]').disabled = element.value !== 'at_depth_as_system';
            }
            refreshDirty();
        };
    }

    /* -------------------- 窗口、菜单与启动 -------------------- */
    async function requestClose() {
        if (!app.dirtyData && !app.dirtyTemplate || await askEditor('放弃未保存的修改？', '关闭后将丢失本次修改。', '放弃并关闭')) closeApp();
    }
    function closeApp() {
        document.getElementById(ROOT_ID)?.querySelector('dialog')?.close();
        removeEditorNotices();
        document.getElementById(ROOT_ID)?.remove();
        unlockHostScroll();
        app = null;
    }
    async function openApp() {
        attachChatListener();
        let root = document.getElementById(ROOT_ID);
        if (!root) {
            root = document.createElement('div');
            root.id = ROOT_ID;
            root.dataset.accent = uiAccentTheme;
            root.innerHTML = '<div class="mask"><div class="open-loading" role="status" aria-live="polite">正在打开数据库…</div></div>';
            document.body.appendChild(root);
        }
        lockHostScroll();
        try {
            if (!app || !sameChatSnapshot(app)) app = createAppModel(resolveModel());
        } catch (error) {
            root.remove();
            unlockHostScroll();
            app = null;
            throw error;
        }
        // 先显示编辑器，世界书列表在后台加载。
        render();
        void loadWorldbookOptions();
    }
    function menuClick(event) {
        event.preventDefault();
        event.stopPropagation();
        let drawerClosed = false;
        try {
            const menu = document.querySelector('#extensionsMenu');
            const button = document?.querySelector('#extensionsMenuButton');
            if (menu && button) {
                const style = window.getComputedStyle?.(menu);
                const visible = style
                    ? style.display !== 'none' && style.visibility !== 'hidden'
                    : menu.offsetParent !== null;
                if (visible) {
                    button.click();
                    drawerClosed = true;
                }
            }
        } catch (_) { /* the host menu is optional */ }
        const open = () => void openApp().catch(error => notify(error.message || text(error), 'error'));
        // 手机上的扩展抽屉会在当前 click 结束时完成关闭；等到下一任务再
        // 创建编辑器，避免宿主的收尾逻辑把刚插入的全屏根节点一起覆盖。
        if (drawerClosed) setTimeout(open, MOBILE_DRAWER_SETTLE_MS);
        else open();
    }
    let lastMenuActivationAt = 0;
    let menuTouchStart = null;
    function menuTargetFromEvent(event) {
        const target = event?.target;
        const element = target?.nodeType === 1 ? target : target?.parentElement;
        const item = element?.closest?.(`#${MENU_ID}`);
        return item && document.documentElement?.contains(item) ? item : null;
    }
    function activateMenuFromEvent(event) {
        if (event.type === 'pointerup' && event.pointerType !== 'pen' && (event.pointerType !== 'touch' || menuTouchStart)) return;
        if (!menuTargetFromEvent(event)) return;
        const now = Date.now();
        if (now - lastMenuActivationAt < 500) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        lastMenuActivationAt = now;
        menuClick(event);
    }
    function rememberMenuTouch(event) {
        if (!menuTargetFromEvent(event)) { menuTouchStart = null; return; }
        const touch = event.touches?.[0] || event.changedTouches?.[0];
        menuTouchStart = touch ? { id: touch.identifier, x: touch.clientX, y: touch.clientY } : null;
    }
    function activateMenuFromTouch(event) {
        if (!menuTouchStart || !menuTargetFromEvent(event)) { menuTouchStart = null; return; }
        const touches = Array.from(event.changedTouches || []);
        const touch = touches.find(item => item.identifier === menuTouchStart.id) || touches[0];
        const start = menuTouchStart;
        menuTouchStart = null;
        if (!touch || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 14) return;
        activateMenuFromEvent(event);
    }
    function resetMenuTouch() {
        menuTouchStart = null;
    }
    function activateMenuFromKeyboard(event) {
        if (!['Enter', ' '].includes(event.key) || !menuTargetFromEvent(event)) return;
        activateMenuFromEvent(event);
    }
    function bindMenuEvents(target, capture = false) {
        const handlers = {
            click: activateMenuFromEvent, pointerup: activateMenuFromEvent,
            touchstart: rememberMenuTouch, touchend: activateMenuFromTouch,
            touchcancel: resetMenuTouch, keydown: activateMenuFromKeyboard,
        };
        Object.entries(handlers).forEach(([type, handler]) => {
            target.addEventListener(type, handler, {
                capture, passive: type === 'touchstart' || type === 'touchcancel',
            });
        });
    }
    function installMenuItem() {
        if (document.getElementById(MENU_ID)) return true;
        const menu = document.querySelector('#extensionsMenu');
        if (!menu) return false;

        // 使用酒馆扩展菜单的原生容器，让移动端抽屉正确处理点按。
        const container = document.createElement('div');
        container.id = `${MENU_ID}-container`;
        container.className = 'extension_container interactable';
        container.tabIndex = 0;
        const item = document.createElement('div');
        item.id = MENU_ID;
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.tabIndex = 0;
        item.title = '打开数据库';
        item.innerHTML = '<div class="fa-fw fa-solid fa-table"></div><span>数据库</span>';
        container.appendChild(item);
        menu.appendChild(container);
        return true;
    }
    function insertMenu() {
        if (installMenuItem()) return;
        const observer = new MutationObserver(() => {
            if (installMenuItem()) observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }
    function attachChatListener() {
        if (listenerAttached) return;
        const c = context();
        const source = c.eventSource;
        const type = c.eventTypes?.CHAT_CHANGED;
        if (!source || !type || typeof source.on !== 'function') return;
        try {
            source.on(type, () => {
                if (app && sameChatSnapshot(app)) return;
                document.getElementById(ROOT_ID)?.querySelector('dialog')?.close();
                ++bookListRequest;
                worldbookOptions = [];
                boundWorldbookOptions = [];
                worldbookTarget = 'auto';
                resolvedWorldbookTarget = '';
                if (typeof helper()?.getLorebookEntries === 'function' && currentChatId()) initialProjectionDone = true;
                if (saveInProgress) { pendingChatReload = true; return; }
                triggerProjectionSync();
            });
            listenerAttached = true;
        } catch (_) { return; }
        // 若聊天事件接口比世界书接口更晚就绪，补做一次同步，避免漏掉等待期间发生的聊天切换。
        if (initialProjectionDone && currentChatId()) triggerProjectionSync();
    }
    function boot() {
        if (window[MINIMAL_INSTANCE_FLAG]) return;
        window[MINIMAL_INSTANCE_FLAG] = true;
        // 捕获代理支持菜单节点被宿主克隆替换。原生扩展只需注册一次。
        bindMenuEvents(document, true);
        insertMenu();
        scheduleInitialProjection();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
