#!/usr/bin/env node
// Run only against a disposable Electron profile created by this process.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync,
  copyFileSync, readdirSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const artifacts = join(repo, '.tmp', 'verify-recraft');
const builds = ['manifest.json', 'main.js', 'styles.css'];
const read = p => readFileSync(p, 'utf8');
const hash = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const hashes = dir => Object.fromEntries(builds.map(name => [name, hash(join(dir, name))]));
const json = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const exe = process.env.OBSIDIAN_EXE || [
  join(process.env.ProgramFiles || '', 'Obsidian', 'Obsidian.exe'),
  join(process.env.LOCALAPPDATA || '', 'Programs', 'Obsidian', 'Obsidian.exe'),
].find(p => existsSync(p));
const id = () => randomBytes(8).toString('hex');
const manifest = JSON.parse(read(join(repo, 'manifest.json')));
assert.equal(manifest.id, 'recraft');
let evidence, root, vault, profile, plugin, child, socket, trusted = false;
let seq = 0;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { interrupted = true; });
function checkSignal() {
  if (interrupted) throw Error('Interrupted; cleaning up this run');
}
function record(action, data = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), action, ...data });
  appendFileSync(join(evidence, 'actions.jsonl'), line + '\n');
  console.log(line);
}
async function wait(label, check, timeout = 12000) {
  const until = Date.now() + timeout;
  do {
    checkSignal();
    if (child && (child.exitCode !== null || child.signalCode)) throw Error('Obsidian exited before ' + label);
    const result = await check();
    if (result) return result;
    await sleep(150);
  } while (Date.now() < until);
  throw Error('Timed out waiting for ' + label);
}
function seed(token) {
  mkdirSync(plugin, { recursive: true });
  mkdirSync(profile);
  mkdirSync(join(vault, 'Cards'));
  json(join(profile, 'obsidian.json'), { vaults: { [token]: { path: vault, ts: Date.now(), open: true } }, autoUpdate: false });
  json(join(vault, '.obsidian', 'community-plugins.json'), ['recraft']);
  json(join(vault, '.obsidian', 'app.json'), { showInlineTitle: true });
  for (const name of builds) copyFileSync(join(repo, name), join(plugin, name));
  function note(name, status, question, answer, tag, extra = '') {
    const text = ['---', 'sr_id: qa-' + name, 'sr_status: ' + status, 'tags: [' + tag + ']',
      ...extra ? [extra] : [], '---', '## 问题', question, '', '---', '', '## 提示', '先考虑请求的时序。',
      '', '## 要点', '- 区分请求与结果', '', '## 解析', answer, ''].join('\n');
    writeFileSync(join(vault, 'Cards', name + '.md'), text);
  }
  note('Retry', 'active', '重试时为什么要加随机抖动？', '分散同时到达的请求。', '可靠性');
  note('Index', 'draft', '索引顺序有什么影响？', '决定有序前缀。', '数据库');
  note('Budget', 'rewrite', '如何分配超时预算？', '扣除已用时间。', '可靠性', 'sr_note: 补充案例');
  note('Archive', 'graduated', '何时可以归档？', '确认已经内化。', '归档');
  if (feature === 'projects') {
    writeFileSync(join(vault, 'Plan.md'), '# Plan\n');
    for (const [name, value] of [['Retry', '["[[Plan]]", "Practice"]'], ['Index', 'Plan'], ['Budget', 'Plan B']]) {
      const file = noteFile(name);
      writeFileSync(file, read(file).replace('sr_status:', 'project: ' + value + '\nsr_status:'));
    }
  }
  const logs = join(plugin, 'logs');
  mkdirSync(logs);
  const today = new Date();
  if (today.getHours() < 4) today.setDate(today.getDate() - 1);
  today.setHours(12, 0, 0, 0);
  const events = Array.from({ length: 24 }, (_, i) => {
    const at = new Date(today);
    at.setDate(at.getDate() - 24 + i);
    return JSON.stringify({ ts: at.toISOString(), cardId: 'qa-Archive', cardPath: 'Cards/Archive.md',
      rating: i % 4 === 0 ? 1 : 3, state: 'review', elapsedDays: 1, scheduledDays: 1, durationMs: 30000 });
  });
  writeFileSync(join(logs, 'seed.jsonl'), events.join('\n') + '\n');
}
async function connect() {
  const file = join(profile, 'DevToolsActivePort');
  const port = await wait('an isolated DevToolsActivePort', () => existsSync(file) && Number(read(file).split('\n')[0]), 20000);
  assert(Number.isInteger(port) && port > 0 && port < 65536);
  const host = '127.0.0.1:' + port;
  const target = await wait('Obsidian renderer', async () => {
    const list = await (await fetch('http://' + host + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(3000) })).json();
    return list.find(t => t.type === 'page' && t.url.startsWith('app://obsidian.md/'));
  });
  const url = new URL(target.webSocketDebuggerUrl);
  assert(url.protocol === 'ws:' && url.host === host);
  socket = new WebSocket(url);
  await new Promise((ok, fail) => {
    socket.onopen = ok;
    socket.onerror = () => fail(Error('Cannot attach to isolated Obsidian'));
  });
  return port;
}
function cdp(method, params = {}) {
  const request = ++seq;
  return new Promise((ok, fail) => {
    const timeout = setTimeout(() => finish(Error(method + ' timeout')), 10000);
    function finish(error, result) {
      clearTimeout(timeout);
      socket.removeEventListener('message', handle);
      if (error) fail(error); else ok(result);
    }
    function handle(event) {
      const msg = JSON.parse(event.data);
      if (msg.id === request) finish(msg.error && Error(msg.error.message), msg.result);
    }
    socket.addEventListener('message', handle);
    socket.send(JSON.stringify({ id: request, method, params }));
  });
}
async function evaluate(expression) {
  const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
  return reply.result.value;
}
async function cleanup() {
  socket?.close();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const ended = new Promise(ok => child.once('exit', ok));
    child.kill();
    await Promise.race([ended, sleep(6000, null, { ref: false })]);
    assert(child.exitCode !== null || child.signalCode, 'Child has not exited, retaining scratch');
  }
  if (root) {
    const temp = realpathSync(tmpdir());
    assert(dirname(root) === temp && relative(temp, root).startsWith('recraft-qa-'));
    assert.equal(realpathSync(root), root);
    rmSync(root, { recursive: true, maxRetries: 10, retryDelay: 250 });
    assert(!existsSync(root));
    record('cleanup', { removed: root, pid: child?.pid });
  }
}

async function launch() {
  assert(exe && existsSync(exe), 'Set OBSIDIAN_EXE to the Obsidian desktop executable.');
  const build = hashes(repo);
  const token = id();
  mkdirSync(artifacts, { recursive: true });
  evidence = join(artifacts, token);
  mkdirSync(evidence);
  console.log('Evidence: ' + evidence);
  root = mkdtempSync(join(realpathSync(tmpdir()), 'recraft-qa-'));
  profile = join(root, 'profile');
  vault = join(root, 'Recraft-' + token);
  plugin = join(vault, '.obsidian', 'plugins', 'recraft');
  seed(token);
  json(join(evidence, 'seeded.json'), disk());
  child = spawn(exe, ['--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--disable-background-networking', '--no-first-run'], {
    env: { ...process.env, OBSIDIAN_CONFIG_DIR: profile, APPDATA: root, XDG_CONFIG_HOME: root },
    cwd: root, windowsHide: true, stdio: 'ignore',
  });
  await new Promise((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
  record('launch', { pid: child.pid, profile, vault, build });
  const port = await connect();
  return { token, port, build };
}


const rootSelector = '.workspace-leaf-content[data-type="recraft-workspace-view"] .recraft-view-mount';
const element = s => 'document.querySelector(' + JSON.stringify(s) + ')';
const visible = s => '!!' + element(s) + '?.getClientRects().length';
const txt = s => '(' + element(s) + '?.innerText || "")';
const count = s => 'document.querySelectorAll(' + JSON.stringify(s) + ').length';
async function verifyIdentity() {
  checkSignal();
  const path = await evaluate('window.app?.vault?.adapter?.getBasePath?.()');
  assert.equal(path, vault, 'Wrong vault; refusing UI input');
  assert.deepEqual(hashes(plugin), hashes(repo), 'Installed plugin files differ from this checkout');
  assert.deepEqual(readdirSync(dirname(plugin)), ['recraft']);
}
async function doctor() {
  await verifyIdentity();
  const status = await evaluate('({ ready: app.workspace.layoutReady, version: app.plugins.plugins.recraft?.manifest.version,' +
    'commands:Object.keys(app.commands.commands).filter(s=>s.startsWith("recraft:")),' +
    'files:app.vault.getMarkdownFiles().map(f=>f.path).sort(), modal:!!document.querySelector(".modal-container") })');
  assert(status.ready && !status.modal, 'Workspace not ready, or a dialog is blocking input');
  assert.equal(status.version, manifest.version);
  for (const cmd of ['open-workspace','start-review','review-drafts','create-card','learning-insights','browse-cards','open-rewrite-queue',
    'project-create','project-current','project-browse','project-review','copy-ai-spec','copy-card-format']) {
    assert(status.commands.includes('recraft:' + cmd), 'Missing command: ' + cmd);
  }
  for (const name of ['Archive','Budget','Retry','Index']) assert(status.files.includes('Cards/' + name + '.md'));
  assert(await evaluate(visible(rootSelector)), 'Recraft workspace not visible');
  return { vault, ...status, build: hashes(plugin) };
}
async function see(label, expression) {
  await wait(label, () => evaluate(expression));
  record('assert', { label, expression });
}
async function snapshot(name) {
  await verifyIdentity();
  const state = await evaluate('({vault:app.vault.getName(),active:app.workspace.activeLeaf?.view.getViewType(),' +
    'text:document.body.innerText.slice(0,5000),search:document.querySelector(".recraft-browser input[type=search]")?.value,controls:Array.from(document.querySelectorAll("button,select,input,summary"))' +
    '.filter(e=>e.getClientRects().length).map(e=>[e.getAttribute("aria-label")||e.innerText,e.getAttribute("aria-pressed"),e.disabled])})');
  json(join(evidence, name + '.json'), state);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(evidence, name + '.png'), Buffer.from(data, 'base64'));
  record('snapshot', { name, active: state.active });
}
async function click(selector, label = '') {
  await verifyIdentity();
  record('click', { selector, label });
  const query = 'Array.from(document.querySelectorAll(' + JSON.stringify(selector) + ')).filter(e=>e.getClientRects().length' +
    ' && !e.disabled && (!' + JSON.stringify(label) + ' || e.innerText.trim().startsWith(' + JSON.stringify(label) + ')))';
  const pt = await wait('unobstructed ' + selector + ' ' + label, () => evaluate(
    '(()=>{const matches=' + query + ';if(matches.length!==1)return null;const el=matches[0];' +
    'el.scrollIntoView({block:"center",behavior:"instant"});const r=el.getBoundingClientRect();' +
    'const x=r.left+r.width/2,y=r.top+r.height/2;return el.contains(document.elementFromPoint(x,y))?{x,y}:null})()'));
  for (const type of ['mousePressed','mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, ...pt, button: 'left', clickCount: 1 });
  }
}
const nav = label => click('.recraft-head nav button', label);
async function key(key, code, windowsVirtualKeyCode, modifiers = 0) {
  await verifyIdentity();
  record('key', { key, modifiers });
  for (const type of ['rawKeyDown','keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers });
  }
}
async function type(text) {
  await verifyIdentity();
  record('input', { text });
  await cdp('Input.insertText', { text });
}
async function command(name) {
  await key('p','KeyP',80,2);
  await see('command palette', visible('.prompt-input:focus'));
  await type('Recraft: ' + name);
  await see('matching command', txt('.suggestion-item.is-selected') + '.replace(/[\\s:：]/g,"").includes(' +
    JSON.stringify('Recraft' + name.replaceAll(' ','')) + ')');
  await key('Enter','Enter',13);
  await see('palette dismissed', '!document.querySelector(".prompt-input")');
}
async function ready() {
  await wait('vault initialization', () => evaluate('!!window.app?.vault?.adapter?.getBasePath?.()'), 25000);
  await verifyIdentity();
  trusted = true;
  await wait('trust prompt or plugin', () => evaluate('!!(app.plugins?.plugins?.recraft || document.querySelector(".modal button"))'));
  if (!await evaluate('!!app.plugins.plugins.recraft')) {
    const label = await evaluate('Array.from(document.querySelectorAll(".modal button"),e=>e.innerText).find(s=>/信任仓库作者并启用插件|Trust author and enable plugins/i.test(s))');
    assert.match(label, /信任仓库作者并启用插件|Trust author and enable plugins/i);
    await click('.modal button', label);
  }
  await wait('loaded Recraft commands and metadata', () => evaluate('app.workspace.layoutReady && ' +
    '!!app.commands.commands["recraft:open-workspace"] && !document.querySelector(".modal-container") && ' +
    'app.vault.getMarkdownFiles().filter(f=>app.metadataCache.getFileCache(f)?.frontmatter?.sr_id).length===4'), 22000);
  await command('Open review workspace');
  await see('one new card ready', txt('.recraft-counts') + '.replace(/\\s/g,"").includes("新卡1")');
  await see('Recraft tab', visible(rootSelector));
  record('doctor', await doctor());
  await snapshot('00-ready');
}
function disk() {
  const logs = join(plugin, 'logs');
  const files = readdirSync(vault, {recursive:true,withFileTypes:true})
    .filter(e=>e.isFile() && e.name.endsWith('.md')).map(e=>join(e.parentPath,e.name));
  for (const f of readdirSync(logs)) if (f.endsWith('.jsonl')) files.push(join(logs, f));
  if (existsSync(join(plugin, 'data.json'))) files.push(join(plugin, 'data.json'));
  return Object.fromEntries(files.sort().map(p=>[relative(vault,p).replaceAll('\\','/'),hash(p)]));
}


const contains = (s, value) => txt(s) + '.includes(' + JSON.stringify(value) + ')';
const question = '重试时为什么要加随机抖动？';
const answer = '分散同时到达的请求。';
const hub = () => see('dashboard', visible('.recraft-counts'));
async function returnFromBrowse() {
  if (await evaluate(visible('.recraft-browser .recraft-head nav'))) await nav('复习');
  else await click('.recraft-browse-head > button', '返回');
  await hub();
}
const homeFromReview = async () => { await click('.recraft-topbar [aria-label="返回"]'); await hub(); };
const front = () => see('question without answer', contains('.recraft-question', question) +
  ' && !document.querySelector(".recraft-analysis")');
const noteFile = name => join(vault, 'Cards', name + '.md');
// Exercise the actual view and Obsidian's bundled phone styles in the isolated desktop renderer.
// The simulated viewport is the plugin content area below the native title bar.
async function phoneViewport(width, height, classes, safe, keyboard = 0) {
  await verifyIdentity();
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await evaluate('(' + function (classes, safe, keyboard) {
    const body = document.body;
    body.classList.remove('theme-light','is-mobile','is-phone','is-android','has-native-chrome',
      'is-floating-nav','is-hidden-nav','auto-full-screen');
    body.classList.add('theme-dark','is-mobile','is-phone', ...classes);
    body.style.setProperty('--safe-area-inset-bottom', safe + 'px');
    body.style.setProperty('--keyboard-height', keyboard + 'px');
    if (!document.getElementById('qa-phone')) {
      const style = document.createElement('style');
      style.id = 'qa-phone';
      style.textContent = [
        'body :has(.recraft-view-mount) {display:block!important; position:static!important; transform:none!important; contain:none!important; overflow:visible!important; container-type:normal!important; width:100vw!important; height:100vh!important; mask-image:none!important}',
        'body :has(.recraft-view-mount)>:not(:has(.recraft-view-mount),.recraft-view-mount), .titlebar {display:none!important}',
        'body .view-content:has(.recraft-view-mount) {position:fixed!important; inset:0; margin:0!important; width:100vw; height:calc(100vh - var(--keyboard-height))!important;background:var(--background-primary)}',
        'body.is-floating-nav:not(.is-hidden-nav)::before,body.is-floating-nav:not(.is-hidden-nav)::after {content:""; position:fixed; z-index:9999; bottom:calc(var(--navbar-bottom-offset) - var(--keyboard-height)); height:var(--navbar-height); border-radius:40px; background:#383838; width:112px; left:16px}',
        'body.is-floating-nav:not(.is-hidden-nav)::after {left:auto;right:16px;width:var(--navbar-height);background:#8258de;border-radius:16px}',
      ].join('\n');
      document.head.append(style);
    }
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))));
  }.toString() + ')(' + JSON.stringify(classes) + ',' + safe + ',' + keyboard + ')');
}

async function checkDock(name, selector, count, clearance, extra = 22) {
  const result = await evaluate('(' + function (selector) {
    const mount = document.querySelector('.recraft-view-mount').getBoundingClientRect();
    const controls = Array.from(document.querySelectorAll(selector), el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { label: el.innerText, gap: mount.bottom - r.bottom, hit: el.contains(hit),
        fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && el.scrollWidth <= el.clientWidth + 1 };
    });
    return { width: mount.width, height: mount.height, controls };
  }.toString() + ')(' + JSON.stringify(selector) + ')');
  record('phone-geometry', { name, clearance, ...result });
  await snapshot(name);
  assert.equal(result.controls.length, count);
  for (const control of result.controls) {
    assert(control.hit && control.fits, name + ' obscured ' + control.label);
    assert(control.gap >= clearance && control.gap <= clearance + extra, name + ' clearance ' + control.gap);
  }
}

const journeys = {
  async phone() {
    const android = ['is-android','has-native-chrome','is-floating-nav'];
    await click('.recraft-start .mod-cta','开始复习');
    await front();
    await phoneViewport(360, 686, android, 18);
    await checkDock('00-reveal', '.recraft-dock-primary', 1, 98);
    await click('.recraft-dock button','全部展开');
    await see('four ratings',count('.recraft-ratings button:enabled') + '===4');
    await checkDock('00-ratings', '.recraft-ratings button', 4, 98);
    await click('.recraft-context-toggle');
    await see('expanded memory panel in view', visible('.recraft-facts') + ' && ' +
      element('.recraft-facts') + '.getBoundingClientRect().bottom <= ' +
      element('.recraft-canvas') + '.getBoundingClientRect().bottom');
    const buttons = '.recraft-ratings button';
    await checkDock('01-android', buttons, 4, 98);
    await phoneViewport(320, 510, android, 24);
    await checkDock('02-small', buttons, 4, 104);
    await phoneViewport(390, 720, ['is-floating-nav'], 34);
    await checkDock('03-floating', buttons, 4, 82);
    await phoneViewport(360, 686, [...android, 'is-hidden-nav'], 18);
    await checkDock('04-hidden', buttons, 4, 18);
    await phoneViewport(360, 686, ['is-android','has-native-chrome'], 18);
    await checkDock('04-native', buttons, 4, 98);
    await phoneViewport(360, 686, android, 18);
    await click('.recraft-dock .recraft-mobile');
    await phoneViewport(360, 686, android, 18, 270);
    await checkDock('05-keyboard', '.recraft-rewrite button', 2, 0);
    await click('.recraft-rewrite button','取消');
    await phoneViewport(360, 686, android, 18);
    await homeFromReview();
    await nav('浏览');
    await click('.recraft-layout button','单卡');
    await see('browse card', visible('.recraft-browse-actions'));
    await see('single card tools in one row', element('.recraft-meta-row') + '.clientHeight <= 50');
    await checkDock('06-single', '.recraft-browse-actions button', 3, 98);
    await key('Escape','Escape',27);
    await click('.recraft-layout button','列表');
    await click('[aria-label="选择 Retry"]');
    await checkDock('07-batch', '.recraft-batch button', 4, 98);
  },
  async insights() {
    const trend = () => see('18 of 24 recalled, 12 minutes', [
      contains('.rc-metrics','75.0%'), contains('.rc-metrics','12 分钟'),
      contains('.rc-panel','18 / 24'), count('.rc-point') + '===10',
    ].join(' && '));
    await nav('洞察');
    await trend();
    await snapshot('01-trend');
    await click('.rc-segments button','7 天');
    await see('small sample withheld', contains('.rc-insights','满 20 次') + ' && ' + count('.rc-point') + '===0');
    await snapshot('02-sparse');
    await click('.rc-segments button','30 天');
    await trend();
    await click('.rc-pages button','主题');
    await see('topic comparison', 'Array.from(document.querySelectorAll(".rc-matrix button")).some(row => ' +
      'row.innerText.includes("归档") && row.innerText.includes("75.0%"))');
    await snapshot('03-topics');
    await click('.rc-pages button','日历');
    await see('30 study days',count('.rc-calendar button') + '===30');
    const yesterday = new Date(JSON.parse(read(join(plugin,'logs','seed.jsonl')).trim().split('\n').at(-1)).ts);
    const label = (yesterday.getMonth() + 1) + '/' + yesterday.getDate() + ' · 1 次评分';
    await click('.rc-calendar button[aria-label="' + label + '"]');
    await see('one rating on chosen day',count('.rc-record') + '===1 && ' + contains('.rc-record','Archive'));
    await snapshot('04-day');
    await click('.rc-segments button','全部');
    await see('all history',count('.rc-record') + '===24');
    await snapshot('05-history');
    await nav('复习'); await hub();
    await command('Open learning insights');
    await trend();
    await snapshot('06-command');
  },
  async browse() {
    const gallery = () => see('four cards, no answers', count('.recraft-tile') + '===4 && ' +
      contains('.recraft-gallery',question) + ' && !document.querySelector(".recraft-gallery .recraft-analysis")');
    await nav('浏览'); await gallery();
    await snapshot('01-gallery');
    await click('.recraft-copy-more');
    await see('both copy choices', contains('.menu','复制 AI 制卡提示词') + ' && ' + contains('.menu','复制 Markdown 格式规范'));
    await snapshot('01-copy-options');
    await key('Escape','Escape',27);
    await see('copy menu dismissed', '!document.querySelector(".menu")');
    await click('input[aria-label="搜索问题、文件名或标签"]');
    await type('抖动');
    await see('question search',count('.recraft-tile') + '===1 && ' + contains('.recraft-tile', question));
    await snapshot('02-found');
    await click('.recraft-tile-flip', '看答案');
    await see('answer in place',contains('.recraft-tile .recraft-analysis',answer));
    await click('.recraft-layout button','列表');
    await see('list remembers reveal',contains('.is-list .recraft-analysis',answer));
    await snapshot('03-list');
    await click('[aria-label="单卡浏览"]');
    await see('single card starts hidden', contains('.is-browsing .recraft-question',question) +
      ' && !document.querySelector(".is-browsing .recraft-analysis")');
    await snapshot('04-single');
    await click('.recraft-browse-actions .mod-cta','显示答案');
    await see('single answer',contains('.is-browsing .recraft-analysis',answer));
    await snapshot('05-answer');
    await key('Escape','Escape',27);
    await see('return to list',visible('.is-list .recraft-analysis') + ' && ' +
      element('.recraft-browser input[aria-label="搜索问题、文件名或标签"]') + '.value==="抖动"');
    await snapshot('06-return');
    await returnFromBrowse();
    await click('.recraft-counts button','新卡');
    await see('new only',contains('.recraft-chips','新卡') + ' && ' +
      count('.recraft-tile') + '===1 && ' + contains('.recraft-tile',question));
    await snapshot('07-new');
    await returnFromBrowse();
    for (const name of ['到期', '短期巩固']) {
      await click('.recraft-counts button',name);
      await see(name + ' empty',contains('.recraft-empty','没有符合条件的卡片'));
      await returnFromBrowse();
    }
    await click('.recraft-topic-more[aria-label="更多操作：可靠性"]');
    await click('.menu-item','浏览卡片');
    await see('topic: active cards only',count('.recraft-tile') + '===1 && ' + contains('.recraft-tile',question));
    await snapshot('08-topic');
    await returnFromBrowse();
    await command('Browse cards without scheduling');
    await see('topic retained across tabs', count('.recraft-tile') + '===1 && ' + contains('.recraft-chips','可靠性'));
    await click('.recraft-clear','清除全部'); await gallery();
    await snapshot('09-command');
    await key('/','Slash',191);
    await see('keyboard search', visible('.recraft-browser input[type=search]:focus'));
    await type('有序前缀');
    await see('answers excluded by default', contains('.recraft-empty','没有符合条件的卡片'));
    await click('.recraft-filter-toggle');
    await click('.recraft-fulltext input');
    await see('full text search', count('.recraft-tile') + '===1 && ' + contains('.recraft-tile','索引顺序'));
    await snapshot('10-full-text');
    await click('.recraft-clear','清除全部'); await gallery();
    await click('.recraft-filter-toggle');
    await key('j','KeyJ',74);
    await see('cursor on first card', visible('.recraft-tile:focus'));
    await key('Enter','Enter',13);
    await see('single card', visible('.recraft-single-head'));
    await click('.recraft-keep input');
    await key('ArrowRight','ArrowRight',39);
    await see('second card stays open', contains('.recraft-counter','2 / 4') + ' && ' + visible('.is-browsing .recraft-analysis'));
    await key('h','KeyH',72);
    await see('hint',contains('.recraft-hint','请求的时序'));
    await click('.is-browsing button','来源与记忆状态');
    await see('memory details',visible('.is-browsing .recraft-facts'));
    await snapshot('11-reading');
    await key('Escape','Escape',27);
    await see('restore cursor', visible('.recraft-tile:nth-child(2):focus'));
    await cdp('Emulation.setDeviceMetricsOverride', { width: 728, height: 820, deviceScaleFactor: 1, mobile: false });
    await see('narrow browser',element('.recraft-browser') + '.clientWidth < 500');
    await snapshot('12-narrow');
    await click('.recraft-layout button','列表');
    await see('compact status', visible('.recraft-tile .recraft-status'));
    await snapshot('13-narrow-list');
    await cdp('Emulation.clearDeviceMetricsOverride');
  },
  async projects() {
    async function openPlan() {
      await key('o','KeyO',79,2);
      await see('quick switcher', visible('.prompt-input:focus'));
      await type('Plan');
      await see('project note selected', contains('.suggestion-item.is-selected','Plan'));
      await key('Enter','Enter',13);
      await see('Plan active', 'app.workspace.getActiveFile()?.path==="Plan.md"');
    }
    await click('.recraft-filters button','项目');
    await click('[aria-label="收藏Plan"]');
    await see('favorite project', visible('[aria-label="取消收藏Plan"]'));
    await snapshot('01-projects');
    await openPlan();
    await command('Set current note as project');
    await wait('current project stored', () => existsSync(join(plugin, 'data.json')) &&
      JSON.parse(read(join(plugin, 'data.json'))).currentProject === '[[Plan]]');
    await command('Browse cards for this project');
    await see('project only',count('.recraft-tile') + '===2 && ' + contains('.recraft-chips','Plan')
      + ' && ' + contains('.recraft-gallery',question) + ' && ' + contains('.recraft-gallery','索引顺序'));
    await snapshot('02-scope');
    await click('.recraft-quick-review');
    await front();
    await snapshot('03-filtered');
    await click('.recraft-topbar [aria-label="返回"]');
    await see('return to same project',count('.recraft-tile') + '===2 && ' + contains('.recraft-chips','Plan'));
    await click('.recraft-layout button','列表');
    await click('[aria-label="选择 Index"]');
    await click('[aria-label="选择 Retry"]');
    await snapshot('04-selected');
    await click('.recraft-batch button','暂缓');
    await see('both deferred',count('.recraft-tile .is-paused') + '===2');
    await snapshot('05-deferred');
    await click('.recraft-tile:has([aria-label="选择 Retry"]) button[aria-label="更多操作"]');
    await click('.menu-item','恢复复习');
    await see('one resumed',count('.recraft-tile .is-active') + '===1');
    await openPlan();
    await command('Review cards for this project');
    await front();
    await snapshot('06-project-review');
    await openPlan();
    await command('Create flashcard for this project');
    await see('native editor', 'app.workspace.getActiveFile()?.path.startsWith("Cards/闪卡 ")');
    await snapshot('07-created');
    const created = readdirSync(join(vault,'Cards')).find(name=>name.startsWith('闪卡 '));
    const note = read(join(vault,'Cards', created));
    assert.match(note,/project:\s+- "\[\[Plan\]\]"/);
    assert.match(note,/sr_status: draft/);
    assert.match(read(noteFile('Index')), /sr_status: paused/);
    assert.match(read(noteFile('Retry')), /sr_status: active/);
    assert(read(noteFile('Retry')).includes(answer));
    assert(read(noteFile('Index')).includes('决定有序前缀'));
    const settings = JSON.parse(read(join(plugin,'data.json')));
    assert.deepEqual(settings.favorites, ['project:plan']);
    assert(!('query' in settings));
    json(join(evidence, 'projects.json'), { note, retry: read(noteFile('Retry')), index: read(noteFile('Index')) });
  },
  async review() {
    await click('.recraft-start .mod-cta','开始复习');
    await front(); await snapshot('01-workspace');
    await homeFromReview();
    await click('.recraft-topic-start','开始复习');
    await front(); await snapshot('02-topic');
    await homeFromReview();
    await command('Start global review');
    await front(); await snapshot('03-command');
    await key('h','KeyH',72);
    await see('hint',contains('.recraft-hint','请求的时序'));
    await snapshot('04-hint');
    await key(' ','Space',32);
    await see('checklist',visible('.recraft-check input'));
    await click('.recraft-check input');
    await see('self check',element('.recraft-check input') + '.checked');
    await snapshot('05-check');
    await click('.recraft-question'); // Release focus from the checkbox before using shortcuts.
    await key('a','KeyA',65);
    await see('explanation and four ratings',contains('.recraft-analysis',answer) + ' && ' +
      count('.recraft-ratings button:enabled') + '===4');
    await snapshot('06-explanation');
    assert.deepEqual(disk(),JSON.parse(read(join(evidence,'before.json'))),'Premature review write');
    await key('3','Digit3',51);
    await see('card advanced',contains('.recraft-session','稍后巩固') + ' || ' + contains('.recraft-session','本轮已结束'));
    await snapshot('07-rated');
    const logs = join(plugin,'logs');
    const shard = await wait('new device log',()=>readdirSync(logs).find(f=>f!=='seed.jsonl' && f.endsWith('.jsonl')));
    const raw = await wait('complete JSONL record', () => {
      const text = read(join(logs, shard));
      return text.endsWith('\n') && text.trim();
    });
    const entry = JSON.parse(raw);
    assert.equal(entry.cardId,'qa-Retry');
    assert.equal(entry.rating,3);
    assert.equal(entry.state,'new');
    const body = read(noteFile('Retry'));
    assert.match(body,/^sr_reps: 1\s*$/m);
    assert.match(body,/^sr_due: .+/m);
    assert.equal(entry.cardPath, 'Cards/Retry.md');
    assert(body.includes(entry.ts), 'Ledger time must match sr_last_review');
    assert(body.includes(answer));
    writeFileSync(join(evidence,'rated.md'),body);
    json(join(evidence,'rating.json'),entry);
  },
  async drafts() {
    const draft = () => see('one readable draft',contains('.recraft-triage','索引顺序') +
      ' && ' + contains('.recraft-triage','决定有序前缀'));
    await nav('草稿'); await draft();
    await snapshot('01-draft');
    await click('.recraft-layout button','列表');
    await see('list question',contains('.recraft-pick-text','索引顺序'));
    await snapshot('02-list');
    await click('.recraft-pick-text'); await draft();
    await nav('复习'); await hub();
    await command('Review draft cards'); await draft();
    await snapshot('03-command');
    await click('.recraft-triage .recraft-actions button','加入复习');
    await see('draft removed',contains('.recraft-empty','草稿已审完'));
    await snapshot('04-empty');
    const body = read(noteFile('Index'));
    assert.match(body,/^sr_status: active\s*$/m);
    assert.match(body,/^sr_id: qa-Index\s*$/m);
    assert(!body.includes('sr_due:') && body.includes('决定有序前缀'));
    writeFileSync(join(evidence,'approved.md'),body);
    await nav('复习');
    await see('two new cards',txt('.recraft-counts') + '.replace(/\\s/g,"").includes("新卡2")');
    await snapshot('05-count');
  },
  async rewrite() {
    const pending = () => see('revision note',contains('.recraft-item','补充案例'));
    await nav('待改'); await pending();
    await snapshot('01-note');
    await nav('复习'); await hub();
    await command('Open revision queue'); await pending();
    await snapshot('02-command');
    await click('.recraft-item button','修订完成');
    await see('queue empty',contains('.recraft-empty','目前没有待改的卡片'));
    await snapshot('03-complete');
    const body = read(noteFile('Budget'));
    assert.match(body,/^sr_status: active\s*$/m);
    assert.match(body,/^sr_id: qa-Budget\s*$/m);
    assert(!body.includes('sr_note:') && body.includes('扣除已用时间'));
    writeFileSync(join(evidence,'restored.md'),body);
  },
};

async function run(feature) {
  let failure;
  try {
    const session = await launch();
    json(join(evidence,'session.json'), { ...session, feature, root, pid: child.pid });
    await ready();
    const before = disk();
    json(join(evidence, 'before.json'), before);
    assert.deepEqual(before, JSON.parse(read(join(evidence, 'seeded.json'))), 'Startup changed the fixture');
    if (feature === 'doctor' && process.argv[4] === '--hold') {
      record('inspection', { token: session.token, seconds: 30 });
      for (let i = 0; i < 120; i++) {
        checkSignal();
        await sleep(250);
      }
    }
    record('drive', { feature });
    if (feature !== 'doctor') await journeys[feature]();
    const after = disk();
    json(join(evidence,'after.json'),after);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]).sort();
    record('disk-check', { feature, changed });
    const expected = { drafts: ['Cards/Index.md'], rewrite: ['Cards/Budget.md'] };
    if (feature === 'projects') {
      const newNote = changed.filter(name=>/^Cards\/闪卡 .*\.md$/.test(name));
      assert.equal(newNote.length, 1);
      const required = ['.obsidian/plugins/recraft/data.json','Cards/Index.md',...newNote];
      if (changed.includes('Cards/Retry.md')) required.push('Cards/Retry.md');
      assert.deepEqual(changed, required.sort());
    } else if (feature === 'review') {
      assert.equal(changed.length, 2);
      assert.match(changed[0], /^\.obsidian\/plugins\/recraft\/logs\/dev-[\w-]+\.jsonl$/);
      assert.equal(changed[1], 'Cards/Retry.md');
    } else assert.deepEqual(changed, expected[feature] ?? [], 'Unexpected writes');
  } catch (error) {
    failure = error;
    if (evidence) record('failure', { reason: error.message });
    if (trusted) {
      await snapshot('failure').catch(() => {});
      try { json(join(evidence, 'failed-disk.json'), disk()); } catch { /* retain original failure */ }
    }
  } finally {
    await cleanup();
  }
  if (failure) throw failure;
  for (const file of ['00-ready.png','actions.jsonl','before.json','after.json']) assert(readFileSync(join(evidence,file)).length);
  const snapshots = readdirSync(evidence).filter(name => name.endsWith('.png'));
  assert(feature === 'doctor' || snapshots.length > 1);
  for (const file of snapshots) {
    assert.equal(readFileSync(join(evidence, file)).subarray(1,4).toString(), 'PNG');
    assert(JSON.parse(read(join(evidence, file.replace('.png','.json')))).text);
  }
  checkSignal();
  record('pass', { feature, snapshots: snapshots.length });
}
const [mode, feature] = process.argv.slice(2);
if (mode === 'doctor') {
  // Passive inspection only. Never launch, trust, click, close or delete another run's vault.
  assert.match(feature ?? '', /^[a-f0-9]{16}$/);
  const state = JSON.parse(read(join(artifacts, feature, 'session.json')));
  assert.equal(state.token, feature);
  assert.equal(dirname(state.root), realpathSync(tmpdir()));
  assert(relative(realpathSync(tmpdir()), state.root).startsWith('recraft-qa-'));
  assert(existsSync(state.root), 'Run has already been cleaned up');
  profile = join(state.root, 'profile');
  vault = join(state.root, 'Recraft-' + feature);
  plugin = join(vault, '.obsidian', 'plugins', 'recraft');
  assert.deepEqual(state.build, hashes(repo));
  process.kill(state.pid, 0); // OS liveness query only
  try {
    assert.equal(await connect(), state.port);
    console.log(JSON.stringify(await doctor()));
  } finally { socket?.close(); }
} else {
  assert(mode === 'run' && (feature === 'doctor' || Object.hasOwn(journeys, feature)), 'Expected run doctor or a mapped journey');
  assert(process.argv.length === 4 || (feature === 'doctor' && process.argv.length === 5 && process.argv[4] === '--hold'),
    'Only run doctor accepts --hold');
  await run(feature);
}
