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
let evidence, root, vault, profile, plugin, child, obsidianPid, socket, trusted = false;
let seq = 0;
let interrupted = false;
let desktopName = null;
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
  const today = new Date();
  if (today.getHours() < 4) today.setDate(today.getDate() - 1);
  today.setHours(12, 0, 0, 0);
  const archiveDates = Array.from({ length: 24 }, (_, i) => {
    const at = new Date(today);
    at.setDate(at.getDate() - 24 + i);
    return at;
  });
  const archiveLog = archiveDates.map((at, i) =>
    `${at.getTime()},${i % 4 === 0 ? 1 : 3},r,1,1,30000`).join(';');
  const lastArchive = archiveDates.at(-1).toISOString();
  const nextArchive = new Date(today.getTime() + 30 * 86400000).toISOString();
  note('Retry', 'active', '重试时为什么要加随机抖动？', '分散同时到达的请求。', '可靠性');
  note('Index', 'draft', '索引顺序有什么影响？', '决定有序前缀。', '数据库');
  note('Budget', 'rewrite', '如何分配超时预算？', '扣除已用时间。', '可靠性', 'sr_note: 补充案例');
  note('Archive', 'graduated', '何时可以归档？', '确认已经内化。', '归档', [
    'sr_due: ' + JSON.stringify(nextArchive),
    'sr_state: review',
    'sr_stability: 30',
    'sr_difficulty: 5',
    'sr_reps: 24',
    'sr_lapses: 6',
    'sr_last_review: ' + JSON.stringify(lastArchive),
    'sr_log: ' + JSON.stringify(archiveLog),
  ].join('\n'));
  if (feature === 'topic-preview') {
    mkdirSync(join(vault, 'Notes'), { recursive: true });
    writeFileSync(join(vault, 'Notes', 'Plain.md'), '# Plain Note\n\nNot a flashcard.\n');
  }
  if (feature === 'projects') {
    writeFileSync(join(vault, 'Plan.md'), '# Plan\n');
    for (const [name, value] of [['Retry', '["[[Plan]]", "Practice"]'], ['Index', 'Plan'], ['Budget', 'Plan B']]) {
      const file = noteFile(name);
      writeFileSync(file, read(file).replace('sr_status:', 'project: ' + value + '\nsr_status:'));
    }
  }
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
    if (desktopName && child.stdin && !child.stdin.destroyed) {
      child.stdin.end();
      await Promise.race([ended, sleep(4000, null, { ref: false })]);
    }
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await Promise.race([ended, sleep(6000, null, { ref: false })]);
    }
    assert(child.exitCode !== null || child.signalCode, 'Child has not exited, retaining scratch');
  }
  if (root) {
    const temp = realpathSync(tmpdir());
    assert(dirname(root) === temp && relative(temp, root).startsWith('recraft-qa-'));
    assert.equal(realpathSync(root), root);
    rmSync(root, { recursive: true, maxRetries: 10, retryDelay: 250 });
    assert(!existsSync(root));
    record('cleanup', { removed: root, pid: obsidianPid ?? child?.pid, ...(desktopName ? { desktop: desktopName } : {}) });
  }
}

const hiddenDesktopScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

public static class RecraftHiddenDesktop {
    const uint GENERIC_ALL = 0x10000000;
    const uint CREATE_SUSPENDED = 0x00000004;
    const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    const uint WAIT_TIMEOUT = 0x00000102;

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktopW(string lpszDesktop, IntPtr lpszDevice, IntPtr pDevmode, uint dwFlags, uint dwDesiredAccess, IntPtr lpsa);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoType, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo, uint cbJobObjectInfoLength);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr hThread);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO {
        public uint cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public uint dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public ushort wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION {
        public IntPtr hProcess, hThread;
        public uint dwProcessId, dwThreadId;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    static string QuoteArg(string arg) {
        if (arg.Length == 0) return "\\"\\"";
        bool needQuote = false;
        foreach (char c in arg) {
            if (c == ' ' || c == '\\t' || c == '"') { needQuote = true; break; }
        }
        if (!needQuote) return arg;
        var sb = new StringBuilder();
        sb.Append('"');
        int backslashes = 0;
        foreach (char c in arg) {
            if (c == '\\\\') { backslashes++; }
            else if (c == '"') { sb.Append('\\\\', backslashes * 2 + 1); sb.Append('"'); backslashes = 0; }
            else { sb.Append('\\\\', backslashes); sb.Append(c); backslashes = 0; }
        }
        sb.Append('\\\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }

    public static int Run(string desktopName, string exePath, string[] args, string cwd) {
        IntPtr hDesk = IntPtr.Zero;
        IntPtr hJob = IntPtr.Zero;
        var pi = new PROCESS_INFORMATION();
        try {
            hDesk = CreateDesktopW(desktopName, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
            if (hDesk == IntPtr.Zero) throw new Exception("CreateDesktopW failed: " + Marshal.GetLastWin32Error());
            hJob = CreateJobObjectW(IntPtr.Zero, null);
            if (hJob == IntPtr.Zero) throw new Exception("CreateJobObjectW failed: " + Marshal.GetLastWin32Error());
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if (!SetInformationJobObject(hJob, 9, ref info, (uint)Marshal.SizeOf(info))) {
                throw new Exception("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());
            }
            var cmd = new StringBuilder(QuoteArg(exePath));
            foreach (string a in args) { cmd.Append(' '); cmd.Append(QuoteArg(a)); }
            var si = new STARTUPINFO();
            si.cb = (uint)Marshal.SizeOf(si);
            si.lpDesktop = "WinSta0\\\\" + desktopName;
            if (!CreateProcessW(exePath, cmd.ToString(), IntPtr.Zero, IntPtr.Zero, false,
                CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, cwd, ref si, out pi)) {
                throw new Exception("CreateProcessW failed: " + Marshal.GetLastWin32Error());
            }
            if (!AssignProcessToJobObject(hJob, pi.hProcess)) {
                throw new Exception("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
            }
            if (ResumeThread(pi.hThread) == uint.MaxValue) {
                throw new Exception("ResumeThread failed: " + Marshal.GetLastWin32Error());
            }
            Console.WriteLine("PID:" + pi.dwProcessId);
            Console.Out.Flush();
            var stopTask = Task.Run(() => { try { Console.In.ReadLine(); } catch { } });
            while (!stopTask.IsCompleted && WaitForSingleObject(pi.hProcess, 100) == WAIT_TIMEOUT) { }
            uint code = 0;
            if (WaitForSingleObject(pi.hProcess, 0) == WAIT_TIMEOUT) {
                TerminateJobObject(hJob, 0);
                WaitForSingleObject(pi.hProcess, 5000);
            } else {
                GetExitCodeProcess(pi.hProcess, out code);
                TerminateJobObject(hJob, code);
            }
            return (int)code;
        } finally {
            if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            if (hJob != IntPtr.Zero) CloseHandle(hJob);
            if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        }
    }
}
"@
$argsList = [string[]](ConvertFrom-Json $env:RECRAFT_QA_ARGS)
exit [RecraftHiddenDesktop]::Run($env:RECRAFT_QA_DESKTOP, $env:RECRAFT_QA_EXE, $argsList, $env:RECRAFT_QA_CWD)
`;

async function spawnBackground(token, args, env) {
  desktopName = 'RecraftQA_' + token;
  const shell = process.env.PWSH_EXE || 'pwsh';
  child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', hiddenDesktopScript], {
    env: {
      ...env,
      RECRAFT_QA_DESKTOP: desktopName,
      RECRAFT_QA_EXE: exe,
      RECRAFT_QA_CWD: root,
      RECRAFT_QA_ARGS: JSON.stringify(args),
    },
    cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  obsidianPid = await new Promise((ok, fail) => {
    let buf = '';
    const timer = setTimeout(() => fail(Error('Timed out starting hidden desktop host: ' + stderr.trim())), 15000);
    function done(err, pid) {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('error', onError);
      child.off('exit', onExit);
      if (err) fail(err); else ok(pid);
    }
    function onData(chunk) {
      buf += chunk.toString();
      const match = buf.match(/PID:(\d+)/);
      if (match) done(null, Number(match[1]));
    }
    function onError(err) { done(err); }
    function onExit(code) { done(Error('Hidden desktop host exited (' + code + '): ' + stderr.trim())); }
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('exit', onExit);
  });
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
  const env = { ...process.env, OBSIDIAN_CONFIG_DIR: profile, APPDATA: root, XDG_CONFIG_HOME: root };
  const args = ['--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1',
    // An occluded test window can suspend the requestAnimationFrame that refreshes the workspace.
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', '--disable-background-networking', '--no-first-run'];
  if (useBackground) {
    await spawnBackground(token, args, env);
  } else {
    desktopName = null;
    child = spawn(exe, args, { env, cwd: root, windowsHide: true, stdio: 'ignore' });
    await new Promise((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
    obsidianPid = child.pid;
  }
  record('launch', { pid: obsidianPid, profile, vault, build, background: useBackground, ...(desktopName ? { desktop: desktopName } : {}) });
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
  const files = readdirSync(vault, {recursive:true,withFileTypes:true})
    .filter(e=>e.isFile() && e.name.endsWith('.md')).map(e=>join(e.parentPath,e.name));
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
// 390 × 844 CSS pixels, excluding the 111px occupied by the host header.
async function phoneViewport(classes, safe, keyboard = 0) {
  await verifyIdentity();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844 - 111, deviceScaleFactor: 1, mobile: false });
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
    await phoneViewport(android, 18);
    await checkDock('00-reveal', '.recraft-dock-primary', 1, 98);
    const primaryTop = element('.recraft-dock-primary') + '.getBoundingClientRect().top';
    const before = await evaluate(primaryTop);
    await click('.recraft-dock-primary', '揭晓要点');
    await see('next reveal stays in place above the navigation', contains('.recraft-dock-primary', '展开解析')
      + ' && Math.abs(' + primaryTop + ' - ' + before + ') <= 1');
    await checkDock('00-points', '.recraft-dock-primary', 1, 98);
    await click('.recraft-dock-secondary button', '收起答案');
    await click('.recraft-dock button','全部展开');
    await see('four ratings',count('.recraft-ratings button:enabled') + '===4');
    await checkDock('00-ratings', '.recraft-ratings button', 4, 98);
    await click('.recraft-context-toggle');
    await see('expanded memory panel in view', visible('.recraft-facts') + ' && ' +
      element('.recraft-facts') + '.getBoundingClientRect().bottom <= ' +
      element('.recraft-canvas') + '.getBoundingClientRect().bottom');
    const buttons = '.recraft-ratings button';
    await checkDock('01-android', buttons, 4, 98);
    await phoneViewport(android, 24);
    await checkDock('02-inset', buttons, 4, 104);
    await phoneViewport(['is-floating-nav'], 34);
    await checkDock('03-floating', buttons, 4, 82);
    await phoneViewport([...android, 'is-hidden-nav'], 18);
    await checkDock('04-hidden', buttons, 4, 18);
    await phoneViewport(['is-android','has-native-chrome'], 18);
    await checkDock('04-native', buttons, 4, 98);
    await phoneViewport(android, 18);
    await click('.recraft-dock .recraft-mobile');
    await phoneViewport(android, 18, 270);
    await checkDock('05-keyboard', '.recraft-rewrite button', 2, 0);
    await click('.recraft-rewrite button','取消');
    await phoneViewport(android, 18);
    await homeFromReview();
    await nav('浏览');
    await click('.recraft-layout button','单卡');
    await see('browse card', visible('.recraft-browse-actions'));
    await see('single card tools in one row', element('.recraft-meta-row') + '.clientHeight <= 50');
    await checkDock('06-single', '.recraft-browse-actions button', 3, 98);
    await key('Escape','Escape',27);
    await click('.recraft-layout button','列表');
    await click('[aria-label="选择 Retry"]');
    await click('.recraft-filter-toggle');
    await checkDock('07-batch', '.recraft-batch button:not(.recraft-batch-direct)', 2, 98);
    await click('.recraft-batch-menu');
    await see('batch status actions', contains('.menu','暂缓') + ' && ' + contains('.menu','毕业'));
    await key('Escape', 'Escape', 27);
  },
  async insights() {
    const trend = () => see('18 of 24 recalled, 12 minutes', [
      contains('.rc-metrics','75.0%'), contains('.rc-metrics','12 分钟'),
      contains('.rc-panel','18 / 24'), count('.rc-point') + '===10',
    ].join(' && '));
    await nav('洞察');
    await trend();
    await snapshot('01-trend');
    await evaluate('document.querySelector(".rc-model")?.scrollIntoView({ block: "end", behavior: "instant" })');
    await see('quiet personalization progress visible on trend', visible('.rc-model.is-quiet')
      + ' && !document.querySelector(".rc-detail")');
    await snapshot('01-trend-bottom');
    await evaluate('document.querySelector(".recraft-root")?.scrollTo({ top: 0, behavior: "instant" })');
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
    const logMatch = read(noteFile('Archive')).match(/^sr_log:\s*"?([^"\r\n]+)"?/m);
    assert(logMatch, 'Archive seed must carry sr_log');
    const lastTs = Number(logMatch[1].split(';').at(-1).split(',')[0]);
    const yesterday = new Date(lastTs);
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
  async priority() {
    const original = read(noteFile('Retry'));
    const starred = () => /^sr_priority: high$/m.test(read(noteFile('Retry')));
    await nav('浏览');
    await click('input[aria-label="搜索问题、文件名或标签"]');
    await type('抖动');
    await see('one result', count('.recraft-tile') + '===1 && ' + contains('.recraft-tile', question));
    await click('.recraft-tile .recraft-star[aria-pressed="false"]');
    await wait('priority persisted', starred);
    await click('.recraft-clear', '清除全部');
    await see('all four cards', count('.recraft-tile') + '===4');
    await click('.recraft-filter-toggle');
    await click('.recraft-only-high input');
    await see('only one starred card', count('.recraft-tile') + '===1 && ' + contains('.recraft-tile', question));
    await snapshot('01-starred');
    await click('.recraft-layout button', '列表');
    await see('list star', visible('.is-list .recraft-star[aria-pressed="true"]'));
    await click('[aria-label="单卡浏览"]');
    await see('single star', visible('.recraft-single-head .recraft-star[aria-pressed="true"]'));
    await click('.recraft-single-head [aria-label="返回列表"]');
    await click('.recraft-quick-review');
    await front();
    await snapshot('02-starred-review');
    await click('.recraft-topbar .recraft-star[aria-pressed="true"]');
    await wait('priority removed', () => !read(noteFile('Retry')).includes('sr_priority'));
    await front();
    await click('.recraft-topbar [aria-label="返回"]');
    await see('filter still active', contains('.recraft-empty', '没有符合条件的卡片'));
    await click('.recraft-empty button', '清除筛选');
    await see('all four cards again', count('.recraft-tile') + '===4');
    await click('.is-list .recraft-tile:has([aria-label="选择 Retry"]) .recraft-star');
    await wait('priority restored', starred);
    const result = read(noteFile('Retry'));
    assert.equal(result.split('---\n').slice(2).join('---\n'), original.split('---\n').slice(2).join('---\n'));
    assert.deepEqual(result.match(/^sr_.*$/gm).sort(), [...original.match(/^sr_.*$/gm), 'sr_priority: high'].sort());
    await snapshot('03-list');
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
    await see('empty queues stay on the dashboard', count('.recraft-counts button:disabled') + '===2');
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
    await click('[aria-label="更多操作：Plan"]');
    await click('.menu-item','设为默认制卡项目');
    await see('default visible', contains('.recraft-destination','Plan'));
    await snapshot('01-default');
    await click('[aria-label="取消默认制卡项目"]');
    await see('default cleared', '!document.querySelector(".recraft-destination")');
    await click('.recraft-new-more');
    await see('one-off menu', contains('.menu','新建普通卡片') + ' && ' + contains('.menu','为「Plan」新建'));
    await snapshot('01-options');
    await click('.menu-item','搜索项目');
    await see('picker',visible('.prompt-input:focus'));
    await type('Practice');
    await see('matching project', contains('.suggestion-item.is-selected','Practice'));
    await snapshot('01-search');
    await key('Escape','Escape',27);
    await see('picker dismissed', '!document.querySelector(".prompt-input,.modal-container")');
    await openPlan();
    await command('Set current note as default flashcard project');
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
    await command('Open review workspace');
    await homeFromReview();
    await click('.recraft-filters button','项目');
    await click('.recraft-topic:has([aria-label="更多操作：Plan B"]) .recraft-topic-link');
    await see('browser overrides default', contains('.recraft-destination','Plan B'));
    await snapshot('08-context');
    await click('.recraft-new > button:first-child');
    await see('second native card', 'app.workspace.activeLeaf?.view.file?.path.startsWith("Cards/闪卡 ")');
    const contextual = read(join(vault,await evaluate('app.workspace.activeLeaf.view.file.path')));
    assert.match(contextual,/project:\s+- "Plan B"/);
    assert(!contextual.includes('[[Plan]]'));
    await command('Open review workspace');
    await see('project still open', contains('.recraft-chips','Plan B'));
    await click('.recraft-new-more');
    await click('.menu-item','新建普通卡片');
    await see('ordinary native card', 'app.workspace.activeLeaf?.view.file?.path.startsWith("Cards/闪卡 ")');
    const ordinary = read(join(vault,await evaluate('app.workspace.activeLeaf.view.file.path')));
    assert(!ordinary.includes('project:'));
    assert.equal(JSON.parse(read(join(plugin,'data.json'))).currentProject, '[[Plan]]');
    await command('Open review workspace');
    await see('browser visible again', visible('.recraft-gallery'));
    await phoneViewport(['is-android','has-native-chrome','is-floating-nav'], 18);
    await see('phone create button', visible('.recraft-browse-head .recraft-compact-create'));
    await see('phone toolbar uses the visible project filter', contains('.recraft-chips','Plan B')
      + ' && !' + visible('.recraft-browse-head .recraft-destination'));
    await see('project notice dismissed', '!document.querySelector(".notice")');
    await snapshot('09-phone-context');
    await returnFromBrowse();
    await click('.recraft-filters button','项目');
    await snapshot('10-phone-projects');
    await click('.recraft-compact-create');
    await see('default and AI copy available in creation menu', contains('.menu','为「Plan」新建') + ' && ' +
      contains('.menu','复制 AI 制卡提示词'));
    await see('default can be cleared in menu', contains('.menu','取消默认制卡项目'));
    await key('Escape','Escape',27);
    await see('menu dismissed', '!document.querySelector(".menu")');
    await see('mobile creation menu fits', element('.recraft-head .recraft-create-tools') + '.clientHeight <= 48 && '
      + element('.recraft-head .recraft-create-tools') + '.scrollWidth <= ' + element('.recraft-head .recraft-create-tools') + '.clientWidth');
    await snapshot('11-phone-default');
    json(join(evidence, 'projects.json'), { note, contextual, ordinary, retry: read(noteFile('Retry')), index: read(noteFile('Index')) });
  },
  async review() {
    await click('.recraft-start .mod-cta','开始复习');
    await front(); await snapshot('01-workspace');
    await homeFromReview();
    await click('.recraft-topic-start','复习此主题');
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
    await see('checklist keeps native focus', visible('.recraft-check input:focus'));
    await key('a','KeyA',65);
    await see('explanation and four ratings',contains('.recraft-analysis',answer) + ' && ' +
      count('.recraft-ratings button:enabled') + '===4');
    await snapshot('06-explanation');
    assert.deepEqual(disk(),JSON.parse(read(join(evidence,'before.json'))),'Premature review write');
    await key('3','Digit3',51);
    await see('card advanced',contains('.recraft-session','稍后巩固') + ' || ' + contains('.recraft-session','本轮已结束'));
    await see('the pending step is separate from completed work',
      contains('.recraft-counter','1 / 1') + ' && ' + element('.recraft-progress') + '.value===1');
    await snapshot('07-rated');
    const body = await wait('frontmatter schedule and sr_log written', () => {
      const text = read(noteFile('Retry'));
      return /^sr_reps: 1\s*$/m.test(text) && /^sr_log:\s*.+$/m.test(text) ? text : null;
    });
    assert(!existsSync(join(plugin, 'logs')), 'Must not create external logs directory');
    assert.equal(await evaluate('document.body.classList.contains("recraft-hide-log-property")'), true);
    assert.match(body, /^sr_reps: 1\s*$/m);
    assert.match(body, /^sr_due: .+/m);
    const lastReviewMatch = body.match(/^sr_last_review:\s*"?([^"\r\n]+)"?/m);
    const logMatch = body.match(/^sr_log:\s*"?([^"\r\n]+)"?/m);
    assert(lastReviewMatch && logMatch, 'Retry.md must contain sr_last_review and sr_log');
    const [tsMs, rating, state, elapsed, scheduled, duration] = logMatch[1].split(',');
    assert.equal(Number(tsMs), Date.parse(lastReviewMatch[1]), 'sr_log timestamp must match sr_last_review');
    assert.equal(rating, '3');
    assert.equal(state, 'n');
    assert.equal(elapsed, '0');
    assert(Number.isFinite(Number(scheduled)) && Number(scheduled) >= 0);
    assert(duration !== undefined && Number.isFinite(Number(duration)) && Number(duration) >= 0);
    assert(body.includes(answer));
    writeFileSync(join(evidence,'rated.md'),body);
    json(join(evidence,'rating.json'),{ ts: new Date(Number(tsMs)).toISOString(), rating: Number(rating), state, elapsed: Number(elapsed), scheduled: Number(scheduled), durationMs: Number(duration) });
    // Open the rated card note and verify sr_log is hidden in the native Properties panel.
    await key('o', 'KeyO', 79, 2);
    await see('quick switcher', visible('.prompt-input:focus'));
    await type('Retry');
    await see('Retry selected', contains('.suggestion-item.is-selected', 'Retry'));
    await key('Enter', 'Enter', 13);
    await see('Retry active with hidden sr_log property',
      'app.workspace.getActiveFile()?.path==="Cards/Retry.md" && (() => { const el = document.querySelector(".metadata-property[data-property-key=\\"sr_log\\"]"); return !!el && getComputedStyle(el).display === "none"; })()');
    await snapshot('08-note-properties');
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
  async ['topic-preview']() {
    async function openNote(query, expectedPath) {
      await key('o', 'KeyO', 79, 2);
      await see('quick switcher', visible('.prompt-input:focus'));
      await type(query);
      await see('note selected', contains('.suggestion-item.is-selected', query));
      await key('Enter', 'Enter', 13);
      await see('note active', 'app.workspace.getActiveFile()?.path===' + JSON.stringify(expectedPath));
    }

    // 1. Quick-add menu on tag topic -> create new card seeded with that tag
    await click('[aria-label="往「可靠性」添加卡片"]');
    await see('topic add menu', contains('.menu', '新建卡片到此主题') + ' && ' + contains('.menu', '添加已有卡片到此主题'));
    await snapshot('01-topic-add-menu');
    await click('.menu-item', '新建卡片到此主题');
    await see('topic new card opened', 'app.workspace.getActiveFile()?.path.startsWith("Cards/闪卡 ")');
    const createdName = await evaluate('app.workspace.getActiveFile().path');
    const createdText = read(join(vault, createdName));
    assert.match(createdText, /tags:\s+- "可靠性"/);

    await click('.workspace-leaf.mod-active .recraft-star[aria-pressed="false"]');
    await wait('new draft starred', () => /^sr_priority: high$/m.test(read(join(vault, createdName))));
    await snapshot('01-starred-draft');

    // 2. Add existing card (Index) to tag topic
    await command('Open review workspace');
    await hub();
    await click('[aria-label="往「可靠性」添加卡片"]');
    await click('.menu-item', '添加已有卡片到此主题');
    await see('add existing panel', contains('.recraft-topic-picker', '向「可靠性」添加已有卡片')
      + ' && ' + contains('.recraft-topic-picker-list', 'Index'));
    await snapshot('02-add-existing-panel');
    await click('.recraft-topic-picker-list .recraft-pick', 'Index');
    await click('.recraft-topic-picker .mod-cta', '加入选中的 1 张卡片');
    await hub();
    await wait('Index tagged on disk', () => read(noteFile('Index')).includes('可靠性'));

    // 3. Folder-based saved scope requires explicit move confirmation prompt
    await click('.recraft-topic-tools button', '新建范围');
    await see('scope editor', visible('.recraft-scope'));
    await click('.recraft-scope input[name="name"]');
    await type('架构目录');
    await click('.recraft-scope input[name="tags"]');
    await type('arch');
    await click('.recraft-scope input[name="paths"]');
    await type('Cards/Arch');
    await click('.recraft-scope .mod-cta', '保存范围');
    await see('saved scope card visible', visible('[aria-label="往「架构目录」添加卡片"]'));
    await click('[aria-label="往「架构目录」添加卡片"]');
    await click('.menu-item', '添加已有卡片到此主题');
    await see('folder scope prompt', contains('.recraft-topic-picker', '此主题要求卡片位于「Cards/Arch/」目录'));
    await click('.recraft-topic-picker-list .recraft-pick', 'Archive');
    await see('move confirm warning', contains('.recraft-topic-picker .recraft-health', '移动到「Cards/Arch/」')
      + ' && document.querySelector(".recraft-topic-picker .mod-cta").disabled === true');
    await snapshot('03-move-confirm');
    await click('.recraft-topic-picker .recraft-health input[type="checkbox"]');
    await see('move submit enabled', 'document.querySelector(".recraft-topic-picker .mod-cta").disabled === false');
    await click('.recraft-topic-picker .mod-cta', '加入并移动 1 张卡片');
    await hub();
    await wait('Archive moved to Cards/Arch', () => existsSync(join(vault, 'Cards', 'Arch', 'Archive.md'))
      && !existsSync(noteFile('Archive')));
    assert.match(read(join(vault, 'Cards', 'Arch', 'Archive.md')), /arch/);

    // 4. Note-page flashcard preview: hidden on plain notes, visible on cards, opens split preview & command preview
    await openNote('Plain', 'Notes/Plain.md');
    await see('no star on plain note', '!document.querySelector(".workspace-leaf.mod-active .recraft-star")');
    await see('no preview action on plain note', '!document.querySelector(".workspace-leaf.mod-active .recraft-note-preview-action")');
    await openNote('Retry', 'Cards/Retry.md');
    await see('header preview action on card', visible('.workspace-leaf.mod-active .recraft-note-preview-action'));
    await snapshot('04-note-header-action');
    const visibleMarkdown = '[...document.querySelectorAll(".workspace-leaf-content[data-type=\\"markdown\\"]")].some(el => el.getClientRects().length > 0)';
    await click('.workspace-leaf.mod-active .recraft-note-preview-action');
    await see('split single-card preview', visible('.recraft-single-head')
      + ' && ' + contains('.recraft-reading', question)
      + ' && ' + visibleMarkdown);
    await snapshot('05-split-preview');
    const recraftCountAfterSplit = await evaluate(count('.workspace-leaf-content[data-type="recraft-workspace-view"]'));

    // Click back on the visible Retry editor pane, open Index, and preview via command palette.
    await click('.workspace-leaf-content[data-type="markdown"] .view-header-title', 'Retry');
    await see('left markdown pane active', 'app.workspace.getActiveFile()?.path==="Cards/Retry.md"');
    await openNote('Index', 'Cards/Index.md');
    await command('Preview current flashcard');
    await see('command preview updates existing split pane', visible('.recraft-single-head')
      + ' && ' + contains('.recraft-reading', '索引顺序')
      + ' && ' + count('.workspace-leaf-content[data-type="recraft-workspace-view"]') + '===' + recraftCountAfterSplit
      + ' && ' + visibleMarkdown);
    await snapshot('06-command-preview');
  },
};

async function run(feature) {
  let failure;
  try {
    const session = await launch();
    json(join(evidence,'session.json'), { ...session, feature, root, pid: obsidianPid, background: useBackground });
    await ready();
    const before = disk();
    json(join(evidence, 'before.json'), before);
    assert.deepEqual(before, JSON.parse(read(join(evidence, 'seeded.json'))), 'Startup changed the fixture');
    if (feature === 'doctor' && holdMode) {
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
    const expected = { review: ['Cards/Retry.md'], priority: ['Cards/Retry.md'], drafts: ['Cards/Index.md'], rewrite: ['Cards/Budget.md'] };
    if (feature === 'projects') {
      const newNote = changed.filter(name=>/^Cards\/闪卡 .*\.md$/.test(name));
      assert.equal(newNote.length, 3);
      const required = ['.obsidian/plugins/recraft/data.json','Cards/Index.md',...newNote];
      if (changed.includes('Cards/Retry.md')) required.push('Cards/Retry.md');
      assert.deepEqual(changed, required.sort());
    } else if (feature === 'topic-preview') {
      const newNote = changed.filter(name => /^Cards\/闪卡 .*\.md$/.test(name));
      assert.equal(newNote.length, 1);
      assert.deepEqual(changed, [
        '.obsidian/plugins/recraft/data.json',
        'Cards/Arch/Archive.md',
        'Cards/Archive.md',
        'Cards/Index.md',
        ...newNote,
      ].sort());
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
const [mode, feature, ...extraArgs] = process.argv.slice(2);
const visibleFlag = extraArgs.includes('--visible') || /^(1|true)$/i.test(process.env.RECRAFT_QA_VISIBLE || '');
const holdMode = extraArgs.includes('--hold');
const useBackground = process.platform === 'win32' && !visibleFlag;
if (mode === 'doctor') {
  // Passive inspection only. Never launch, trust, click, close or delete another run's vault.
  assert(extraArgs.length === 0, 'doctor accepts only a 16-hex run token');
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
  for (const flag of extraArgs) {
    assert(flag === '--visible' || (feature === 'doctor' && flag === '--hold'), 'Unsupported flag: ' + flag);
  }
  await run(feature);
}
