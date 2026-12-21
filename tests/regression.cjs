const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
let source = fs.readFileSync(path.join(__dirname, '../database.js'), 'utf8');
source = source.slice(0, source.lastIndexOf("    if (document.readyState")) + `
    window.api = { selectedSaveTarget, writeCheckpoint, saveData, createSaveSession,
        checkpointInfo, restoreLatestCheckpoint, removeAllKnownPluginData, normalizeAiFloorRange,
        renderBackup, bindEvents, latestStoryDate, relativeProjection, syncWorldbook, settingSet,
        normalizeData, templateFromData, deleteStoredFramesByAiFloor, queueWorldbookSync,
        readJsonFile, saveAndSync, recordFieldSize, bindMenuEvents, relativeTimeNotice,
        setModel(data) { app = createAppModel({ data: normalizeData(data) }); return app; }
    };
})();`;
const document = { getElementById: () => null };
let saves = 0, fail = false;
const context = { chat: [], chatId: 'test', chatMetadata: {}, saveChat: async () => {
    saves++;
    if (fail) throw Error('save failed');
} };
const env = { document, console: { ...console, warn: (...args) => { if (!String(args[1]).includes('delete failed')) console.warn(...args); } }, setTimeout, clearTimeout,
    SillyTavern: { getContext: () => context } };
env.window = env; env.parent = env;
vm.runInNewContext(source, env);
const api = env.api;
const field = 'TavernDB_ACU_IsolatedData';
const data = { sheet_custom: { name: '表', content: [[null, '索引', '时间'], ['1', 'A', '2025年9月1日']] } };
const frame = value => ({ storageFrame: { version: 2, checkpoint: { kind: 'full', createdAt: 1, data: value }, logEntries: [] } });
(async () => {
    context.chat = [{ is_user: false, mes: 'first' }, { is_user: true, mes: 'user' }, { is_user: false, mes: 'last', [field]: { '': frame(data), other: { keep: true } } }];
    assert.equal(api.selectedSaveTarget(context.chat, false, '').index, 2);
    assert.equal(api.selectedSaveTarget(context.chat, true, '1').index, 0);
    for (const bad of ['', '0', '1.5', '3', '-1', 'abc']) assert.throws(() => api.selectedSaveTarget(context.chat, true, bad));
    let model = api.setModel(data);
    model.customSaveEnabled = true; model.saveFloor = '1';
    const later = JSON.stringify(context.chat[2]);
    await api.saveData();
    assert.equal(context.chat[0][field][''].storageFrame.checkpoint.kind, 'full');
    assert.equal(JSON.stringify(context.chat[2]), later, 'later checkpoint untouched');
    assert.equal(context.chat[0].mes, 'first');
    assert.equal(api.checkpointInfo(context.chat).latest.index, 0, 'status tracks actual most recent save');
    assert.ok(api.restoreLatestCheckpoint(context.chat, null).sheet_custom);
    // Dialog confirmation is exercised by the browser flow. Simulate a failed insert here.
    model.customSaveEnabled = false;
    fail = true;
    const beforeFail = JSON.stringify(context.chat);
    await assert.rejects(api.saveData(), /save failed/);
    assert.equal(JSON.stringify(context.chat), beforeFail, 'failed save rolls back');
    fail = false;
    const session = api.createSaveSession();
    session.target = api.selectedSaveTarget(context.chat, true, 1);
    context.chat.unshift({ is_user: true, mes: 'inserted' });
    await assert.rejects(api.writeCheckpoint(session), /目标楼层已变化/);
    context.chat.shift();
    model = api.setModel(data);
    assert.equal(model.customSaveEnabled, false, 'new editor defaults to latest');
    await api.saveData();
    assert.equal(context.chat[2][field].other.keep, true);
    assert.throws(() => api.normalizeAiFloorRange('1.5', '2', context.chat));
    const old = [{ extra: { _acu_original_content: 'old' }, mes: 'keep' }];
    api.removeAllKnownPluginData(old, {});
    assert.equal(old[0].extra, undefined);
    assert.equal(old[0].mes, 'keep');
    const nodes = { '#acu-save-floor-field': { hidden: true }, '#acu-save-floor': { value: '' }, '[data-act="save-all"]': { textContent: '' } };
    const root = { scrollTop: 600, querySelector: key => nodes[key] || null };
    api.bindEvents(root);
    root.onchange({ target: { id: 'acu-custom-save', checked: true } });
    assert.equal(nodes['#acu-save-floor-field'].hidden, false);
    assert.match(nodes['[data-act="save-all"]'].textContent, /第 2 层/);
    root.oninput({ target: { id: 'acu-save-floor', value: '1' } });
    assert.equal(model.saveFloor, '1');
    root.onchange({ target: { id: 'acu-custom-save', checked: false } });
    assert.equal(root.scrollTop, 600);
    assert.equal(nodes['#acu-save-floor-field'].hidden, true);
    const output = {};
    api.renderBackup(output);
    assert.match(output.innerHTML, /<details class="inline-help"><summary/);
    assert.doesNotMatch(output.innerHTML, /<details[^>]* open/);
    const dates = [{ is_user: false, mes: '<content>【2025年9月1日】后来【2025年9月3日※' }];
    assert.equal(api.latestStoryDate(dates).day, 3);
    const original = JSON.stringify(data.sheet_custom.content);
    const projected = api.relativeProjection({ relativeTimeEnabled: true, relativeTimeColumn: '时间' }, data.sheet_custom.content[0], data.sheet_custom.content.slice(1), api.latestStoryDate(dates));
    assert.ok(projected.applied);
    assert.equal(JSON.stringify(data.sheet_custom.content), original);
    let book = 'renamed-book', nextUid = 10, deleteFails = false;
    const calls = [];
    const prefix = 'TavernDB-ACU-CustomExport-';
    const books = {
        'renamed-book': [{ uid: 1, comment: prefix + '@other-旧表' }, { uid: 2, comment: '用户条目', content: '保留' }, { uid: 3, comment: prefix + '旧版表' }],
        'second-book': [{ uid: 4, comment: prefix + '@old-旧表' }],
    };
    env.TavernHelper = {
        getCurrentCharPrimaryLorebook: async () => book,
        getLorebookEntries: async name => { calls.push(['read', name]); assert.ok(books[name], 'must not visit missing old book'); return books[name]; },
        deleteLorebookEntries: async (name, ids) => {
            calls.push(['delete', name]); if (deleteFails) throw Error('delete failed');
            books[name] = books[name].filter(entry => !ids.includes(entry.uid));
        },
        createLorebookEntries: async (name, entries) => { calls.push(['create', name]); books[name].push(...entries.map(entry => ({ ...entry, uid: nextUid++ }))); },
        setLorebookEntries: async (name, entries) => { calls.push(['update', name]); entries.forEach(entry => { books[name][books[name].findIndex(old => old.uid === entry.uid)] = entry; }); },
    };
    await api.settingSet('shujuku_v120_worldbook_active_projection_v2', { scopeKey: 'old', book: 'nonexistent-old-book' });
    const exportData = api.setModel(data).data;
    exportData.sheet_custom.exportConfig.enabled = true;
    let result = await api.syncWorldbook(exportData, { silent: true });
    assert.ok(result.ok);
    assert.equal(result.removed, 2);
    assert.deepEqual(calls.map(call => call[0]), ['read', 'delete', 'create']);
    assert.equal(books[book].find(entry => entry.uid === 2).content, '保留');
    books[book].push({ uid: 99, comment: prefix + '@other-后来加入' });
    calls.length = 0;
    result = await api.syncWorldbook(exportData, { silent: true });
    assert.equal(result.updated, 0, 'an unchanged projection must not be rewritten');
    assert.equal(result.removed, 0);
    assert.deepEqual(calls.map(call => call[0]), ['read']);
    exportData.sheet_custom.content[1][1] = 'changed $&';
    exportData.sheet_custom.exportConfig.injectionTemplate = '<story>$1</story>';
    result = await api.syncWorldbook(exportData, { silent: true });
    assert.equal(result.updated, 1);
    assert.ok(books[book].some(e => e.content?.includes('changed $&')), 'literal replacement characters survive template injection');
    assert.ok(books[book].some(entry => entry.uid === 99), 'no repeated residual sweep');
    context.chatId = 'another-chat';
    result = await api.syncWorldbook(exportData, { silent: true });
    assert.ok(result.ok);
    assert.equal(result.removed, 2, 'chat switch performs one sweep');
    const untouchedBook = JSON.stringify(books[book]);
    book = 'second-book'; deleteFails = true;
    result = await api.syncWorldbook(exportData, { silent: true });
    assert.equal(result.ok, false);
    deleteFails = false;
    result = await api.syncWorldbook(exportData, { silent: true });
    assert.ok(result.ok, 'failed cleanup can retry');
    assert.equal(result.removed, 1);
    assert.equal(JSON.stringify(books['renamed-book']), untouchedBook, 'other worldbook untouched');
    assert.ok(calls.every(call => call[1] !== 'nonexistent-old-book'));
    // Normalization keeps user fields/rows and strips obsolete configuration in one pass.
    const withBuiltins = { ...data, sheet_summary: { content: [[null, '旧默认表']] },
        sheet_json: JSON.stringify({ uid: 'custom', name: 'JSON', content: [[null, '值'], ['1', 'abc']], sourceData: { sql: true } }) };
    const normalized = api.normalizeData(withBuiltins);
    assert.equal(normalized.sheet_summary, undefined);
    assert.equal(normalized.sheet_json.content[1][1], 'abc');
    assert.equal(normalized.sheet_json.sourceData, undefined);
    assert.equal(api.templateFromData(normalized).sheet_json.content.length, 1);
    assert.equal(data.sheet_custom.content.length, 2);
    assert.equal(api.recordFieldSize('短内容'), 'short');
    assert.equal(api.recordFieldSize('长内容'.repeat(10000)), 'long');
    assert.equal(api.relativeTimeNotice({ enabledTables: 1, appliedTables: 0 }).kind, 'warning');

    const saveFunction = context.saveChat;
    delete context.saveChat;
    model = api.setModel(data);
    const beforeMissingInterface = JSON.stringify(context.chat);
    await assert.rejects(api.saveData(), /没有提供聊天保存接口/);
    assert.equal(JSON.stringify(context.chat), beforeMissingInterface);
    context.saveChat = saveFunction;

    // Refuse deletion if the surviving latest full snapshot is corrupted.
    const keptChat = context.chat;
    context.chat = [
        { is_user: false, [field]: { '': frame(data) } },
        { is_user: true, mes: '用户正文' },
        { is_user: false, [field]: { '': frame('broken') } },
        { is_user: false, [field]: { '': frame(data) } },
    ];
    const beforeDelete = JSON.stringify(context.chat);
    await assert.rejects(api.deleteStoredFramesByAiFloor('3', '3'), /无法由完整 checkpoint/);
    assert.equal(JSON.stringify(context.chat), beforeDelete);
    const deleted = await api.deleteStoredFramesByAiFloor('2', '3');
    assert.equal(deleted.removed, 2);
    assert.equal(context.chat[1].mes, '用户正文');
    context.chat = keptChat;

    // Import cancellation after switching chats must leave the new model untouched.
    let resolveFile;
    const importing = api.readJsonFile({ text: () => new Promise(resolve => { resolveFile = resolve; }) }, true);
    const nextModel = api.setModel({ sheet_next: { content: [[null, '新聊天']] } });
    resolveFile(JSON.stringify({ data }));
    await importing;
    assert.equal(nextModel.data.sheet_custom, undefined);

    // Two queued syncs from the old chat must not write after a chat switch.
    let releaseRead, signalRead;
    const readStarted = new Promise(resolve => { signalRead = resolve; });
    const originalRead = env.TavernHelper.getLorebookEntries;
    env.TavernHelper.getLorebookEntries = async name => {
        signalRead();
        await new Promise(resolve => { releaseRead = resolve; });
        return books[name];
    };
    calls.length = 0;
    const firstSync = api.queueWorldbookSync(exportData, { silent: true });
    await readStarted;
    const secondSync = api.queueWorldbookSync(exportData, { silent: true });
    const originalId = context.chatId;
    context.chatId = 'switched-during-sync';
    releaseRead();
    assert.equal((await firstSync).stale, true);
    assert.equal((await secondSync).stale, true);
    assert.equal(calls.length, 0);
    context.chatId = originalId;
    env.TavernHelper.getLorebookEntries = originalRead;

    // Keyword rows and extra index still use the original columns, not the virtual time column.
    const split = api.setModel(data).data;
    Object.assign(split.sheet_custom.exportConfig, { enabled: true, splitByRow: true, entryType: 'keyword', keywords: '索引', extraIndexEnabled: true, extraIndexColumns: ['索引'] });
    split.sheet_custom.content.push(['2', 'B', '2025年9月2日']);
    await api.syncWorldbook(split, { silent: true });
    const entries = books[book].filter(entry => entry.comment.startsWith(prefix));
    assert.equal(entries.filter(entry => entry.type === 'keyword').length, 2);
    assert.ok(entries.some(entry => entry.type === 'keyword' && entry.keys.includes('A')));
    assert.ok(entries.some(entry => entry.type === 'constant' && entry.content.includes('| 索引 |')));
    await api.saveAndSync(api.createSaveSession(), true);
    assert.equal(api.createSaveSession().app.dirtyTemplate, false);

    const readBook = env.TavernHelper.getCurrentCharPrimaryLorebook;
    env.TavernHelper.getCurrentCharPrimaryLorebook = async () => '';
    env.TavernHelper.getLorebooks = async () => ['无关世界书'];
    calls.length = 0;
    const noTarget = await api.syncWorldbook(split, { silent: true });
    assert.equal(noTarget.ok, false);
    assert.equal(calls.length, 0, 'unbound chat cannot touch an arbitrary worldbook');
    env.TavernHelper.getCurrentCharPrimaryLorebook = readBook;

    const sourceRow = JSON.stringify(data);
    const guided = api.restoreLatestCheckpoint([{is_user:false,[field]:{'':frame(data)}}],{
        sheet_custom:{name:'新表名',content:[[null, '编号', '时间', '备注']]}
    });
    assert.equal(guided.sheet_custom.content[1][3], '');
    assert.equal(guided.sheet_custom.content[1][1], 'A');
    guided.sheet_custom.content[1][1]='B';
    assert.equal(JSON.stringify(data),sourceRow,'draft never changes persisted row');

    const handlerChat = context.chat;
    const guide = 'TavernDB_ACU_InternalSheetGuide';
    context.chat[0][guide] = {version:2,tags:{'':{data}, sibling:{value:'untouched'}}};
    context.chatMetadata = {[guide]:{tags:{'':{data:{}}}}, [guide+'__chatId']:'other'};
    const metadataBefore = JSON.stringify(context.chatMetadata[guide]);
    await api.saveData();
    assert.equal(context.chat[0][guide].tags.sibling.value,'untouched');
    assert.equal(JSON.stringify(context.chatMetadata[guide]),metadataBefore);
    context.chat = [{is_user:false,mes:'new chat'}];
    await assert.rejects(api.saveData(), /聊天已切换/);
    assert.equal(context.chat[0][field],undefined);
    context.chat = handlerChat;
    const handlers = [];
    api.bindMenuEvents({ addEventListener: (type, callback, options) => handlers.push({ type, callback, options }) }, true);
    assert.equal(handlers.length, 6);
    assert.equal(handlers.find(item => item.type === 'touchend').options.passive, false);
    assert.ok(handlers.every(item => item.options.capture));
    console.log('PASS: save/rollback, cleanup, keyword/split/index export, stale queue/import, normalization and mobile event bindings');
})().catch(error => { console.error(error); process.exitCode = 1; });
