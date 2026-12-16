// Load the bundled main process in Electron with a separate profile and no write IPC.
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(
    require('electron'),
    [__filename],
    { env, stdio: 'inherit' },
  );
  process.exit(child.status ?? 1);
}
const { app, ipcMain, clipboard } = require('electron');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');

app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'desk-smoke-')));
const output = path.resolve('out', 'smoke');
mkdirSync(output, { recursive: true });
const timeout = setTimeout(() => {
  console.error('Desktop smoke test timed out');
  app.exit(1);
}, 45000);
const handle = ipcMain.handle.bind(ipcMain);
let simulated = false;
let distroReads = 0;
let simulatedChanges = {};
let failSave = false;
let simulatedState = 'running';
let fullRefreshes = 0;
let copied = '';
clipboard.writeText = (text) => {
  copied = text;
};
let settingsRevision = 0;
let settings = {};
let backup;
let logReads = 0;
const logLines = [
  'ERROR: retry',
  ...Array.from({ length: 60 }, (_, i) => 'info ' + i),
  'error: timeout',
];
function containerRequest(channel, arg) {
  switch (channel) {
    case 'desk:wslc-status':
      return {
        version: '3.0.5',
        sessions: '',
        warning: settingsRevision ? undefined : '空文件',
      };
    case 'desk:wslc-settings':
      return {
        values: settings,
        path: 'C:\\Users\\Test\\AppData\\Local\\wslc\\settings.yaml',
        revision: 'test-' + settingsRevision,
        exists: true,
        emptyFile: !settingsRevision,
        backup: !!backup,
      };
    case 'desk:run': {
      const task = arg.task;
      assert.equal(task.revision, 'test-' + settingsRevision);
      if (failSave) throw new Error('模拟容器配置写入失败');
      if (task.op === 'restoreSettings')
        [settings, backup] = [backup, settings];
      else if (task.op === 'settings') {
        backup = settings;
        settings = { ...settings, ...task.changes };
      } else assert.equal(task.op, 'repairSettings');
      settingsRevision++;
      return '模拟写入成功';
    }
    case 'desk:wslc-list':
      assert.equal(arg, 'container');
      return [
        {
          kind: 'container',
          name: 'test-web',
          id: 'abc',
          target: 'abc',
          detail: 'nginx:latest',
          status: 'Up 2 minutes',
          running: true,
          extra: '8080:80/tcp',
        },
      ];
    case 'desk:wslc-view':
      assert.deepEqual(arg, { view: 'logs', target: 'abc' });
      logReads++;
      return logReads === 3 ? '' : logLines.join('\n');
    default:
      throw new Error('Unexpected WSLC request');
  }
}
const testDistros = () => [
  {
    name: 'Test-Linux',
    state: simulatedState,
    version: 2,
    isDefault: true,
    registrationId: 'c427d197-c33e-4f5a-a336-a0db03c812ac',
  },
];
ipcMain.handle = (channel, invoke) =>
  handle(channel, async (...args) => {
    if (
      simulated &&
      (channel.startsWith('desk:wslc-') ||
        (channel === 'desk:run' && args[1].kind === 'wslc'))
    )
      return containerRequest(channel, args[1]);
    if (simulated && channel === 'desk:run' && args[1].kind === 'saveDistro') {
      assert.equal(args[1].name, 'Test-Linux');
      assert.equal(args[1].revision, 'test-only');
      if (failSave) {
        simulatedState = 'stopped';
        throw new Error('模拟保存前发行版停止');
      }
      simulatedChanges = args[1].changes;
      return '配置已写入。';
    }
    if (simulated && channel === 'desk:run' && args[1].kind === 'start') {
      assert.equal(args[1].name, 'Test-Linux');
      simulatedState = 'running';
      return '启动成功';
    }
    if (
      [
        'desk:run',
        'desk:pick',
        'desk:runtime',
        'desk:wslc-view',
        'desk:wslc-list',
        'desk:wslc-pick',
        'desk:configDocs',
        'desk:configPath',
      ].includes(channel)
    )
      throw new Error('Write not allowed in smoke test');
    if (channel === 'desk:distroConfig') {
      distroReads++;
      assert.equal(simulated, true, 'No real Linux config reads in tests');
      assert.equal(args[1], 'Test-Linux');
      return {
        values: {
          'boot.systemd': 'true',
          'automount.options': 'uid=1000,metadata,case=dir',
          ...simulatedChanges,
        },
        path: '/etc/wsl.conf',
        revision: 'test-only',
        backup: true,
        exists: true,
      };
    }
    if (simulated && channel === 'desk:list') return testDistros();
    if (simulated && channel === 'desk:discover') {
      fullRefreshes++;
      return {
        ...(await invoke(...args)),
        distros: testDistros(),
      };
    }
    return invoke(...args);
  });
app.on('browser-window-created', (_e, win) => {
  const wc = win.webContents;
  wc.on('preload-error', (_e, _path, error) => console.error(error));
  wc.on('console-message', (details) => {
    if (details.level === 'error') console.error(details.message);
  });
  wc.once('did-finish-load', () => {
    run(win).then(
      () => {
        clearTimeout(timeout);
        app.exit(0);
      },
      (error) => {
        console.error(error);
        app.exit(1);
      },
    );
  });
});
require(
  path.resolve(
    'out',
    require('../package.json').version,
    'WSL Desk-win32-x64/resources/app.asar/.vite/build/main.cjs',
  ),
);

async function run(win) {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const visible = (selector) =>
    js(`new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Missing ' + ${JSON.stringify(selector)} + ': ' + document.body.innerText.slice(0,500))),12000);
    function tick(){if(document.querySelector(${JSON.stringify(selector)})){clearTimeout(timer);requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)));}else requestAnimationFrame(tick);}
    tick();
  })`);
  const click = (sel) =>
    js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const fill = (sel, value) =>
    js(`{
    const el=document.querySelector(${JSON.stringify(sel)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }`);
  async function capture(name) {
    const box = await js(
      `({width:innerWidth,overflow:document.querySelector('.scroll').scrollWidth-document.querySelector('.scroll').clientWidth,heading:document.querySelector('h1')?.textContent})`,
    );
    console.log(name, box);
    assert.equal(box.overflow, 0);
    writeFileSync(
      path.join(output, `${name}.png`),
      (await wc.capturePage()).toPNG(),
    );
  }
  await visible('.statusbar .grow + span');
  await js("window.desk.copy('WSL Desk smoke')");
  assert.equal(copied, 'WSL Desk smoke');
  await capture('home');
  await click('nav button:nth-child(5)');
  await visible('.storage-note');
  await visible('.storage-list.disks .storage-card');
  assert.equal(
    await js('document.querySelector("h1").textContent'),
    '磁盘与存储',
  );
  await capture('storage');
  await click('nav button:nth-child(6)');
  await visible('h1');
  assert.equal(
    await js('document.querySelector("h1").textContent'),
    'WSL 容器',
  );
  await visible('.wc-disconnected');
  await capture('wslc');
  await click('nav button:nth-child(7)');
  await visible('.health-list');
  assert.equal(
    await js('document.querySelector("h1").textContent'),
    '诊断中心',
  );
  await capture('health');
  await click('nav button:first-child');
  await visible('.table, .empty');
  const initial = await js('window.desk.list()');
  if (initial.length) {
    await click('button[aria-label="更多操作"]');
    await visible('dialog .menu');
    await capture('actions');
    if (initial[0].state === 'stopped' && initial[0].registrationId) {
      await click('.menu button.red');
      await visible('dialog input');
      assert.equal(
        await js('document.querySelector("dialog button.danger").disabled'),
        true,
      );
    }
    await click('dialog .ico');
  }
  win.setSize(930, 610);
  await click('nav button:nth-child(3)');
  await visible('.setting .primary');
  await capture('backups');
  await click('.setting button:not(.primary)');
  await visible('dialog .path');
  await capture('import');
  await click('dialog .ico');
  await click('nav button:nth-child(4)');
  await visible('.fields, .empty');
  await capture('config');
  if (await js('!!document.querySelector(".fields input")')) {
    assert.equal(
      await js('document.querySelectorAll("[data-option]").length'),
      42,
    );
    await fill('.config-toolbar .search input', 'ignoredPorts');
    await visible('[data-option="ignoredPorts"]');
    assert.equal(
      await js('document.querySelectorAll("[data-option]").length'),
      1,
    );
    await fill('.config-toolbar .search input', '');
    await visible('[data-option="memory"]');
    if (initial.length && initial.every((d) => d.state === 'stopped')) {
      await click('.config-toolbar .tabs button:nth-child(2)');
      await visible('.preview-hint');
      assert.equal(distroReads, 0);
      assert.equal(
        await js('document.querySelectorAll("[data-option]").length'),
        19,
      );
      if (initial.length > 1) {
        await js(`{
          const sel=document.querySelector('.config-path select');
          sel.selectedIndex=sel.selectedIndex===0?1:0;
          sel.dispatchEvent(new Event('change',{bubbles:true}));
        }`);
        await visible('.preview-hint button');
        assert.equal(distroReads, 0);
        await capture('distro-preview');
      }
      await click('.preview-hint button');
      await visible('dialog');
      await click('dialog .ico');
      await click('.config-toolbar .tabs button:first-child');
      await visible('[data-option="memory"]');
    }
    await js(`{
      const el = document.querySelector('.fields input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, el.value === '4GB' ? '3GB' : '4GB');
      el.dispatchEvent(new Event('input', {bubbles:true}));
    }`);
    await visible('header button.primary:enabled');
    await click('header button.primary');
    await visible('dialog .config-review');
    assert.match(
      await js('document.querySelector("dialog").innerText'),
      /memory/,
    );
    await click('dialog .ico');
    await click('nav button:nth-child(8)');
    await visible('dialog button.danger');
    assert.match(
      await js('document.querySelector("dialog").innerText'),
      /未保存/,
    );
    await click('dialog button.danger');
  } else await click('nav button:nth-child(8)');
  await visible('pre');
  await capture('system');
  await click('.bottom button');
  await visible('.tabs');
  await click('.tabs button:nth-child(2)');
  await visible('html[data-mode="dark"]');
  await click('nav button:first-child');
  await visible('.table, .empty');
  await capture('narrow-dark');
  await click('nav button:nth-child(2)');
  await visible('.catalog-item,.warning');
  await capture('catalog');
  const final = await js('window.desk.list()');
  assert.deepEqual(final, initial);
  simulated = true;
  win.setSize(1190, 790);
  await click('nav button:nth-child(8)');
  await visible('header button[aria-label="刷新"]');
  await click('header button[aria-label="刷新"]');
  await visible('header button[aria-label="刷新"]:enabled');
  await click('nav button:nth-child(3)');
  await visible('.setting .primary:enabled');
  await click('.setting .primary');
  await visible('dialog select');
  assert.equal(
    await js('document.querySelector("dialog select").value'),
    'Test-Linux',
  );
  await click('dialog .ico');
  await click('nav button:first-child');
  await visible('.detail-actions button');
  await click('.detail-actions button');
  await visible('[data-option="boot.command"] input:enabled');
  assert.equal(distroReads, 1);
  await fill('.config-toolbar .search input', 'umask');
  await visible('.drv-options');
  assert.equal(
    await js('document.querySelectorAll(".drv-options label").length'),
    7,
  );
  await capture('drvfs');
  await fill('.drv-options label:first-child input', '1001');
  await visible('.config-path select:disabled');
  assert.equal(
    await js(
      `document.querySelector('[data-option="automount.options"] input').value`,
    ),
    'uid=1001,metadata,case=dir',
  );
  await fill('.config-toolbar .search input', 'boot.');
  await visible('[data-option="boot.command"]');
  await fill('[data-option="boot.command"] input', 'echo test');
  await click('header button.primary');
  await visible('dialog .config-review');
  assert.equal(
    await js('document.querySelector("dialog button.danger").disabled'),
    true,
  );
  await click('dialog input[type="checkbox"]');
  await visible('dialog button.danger:enabled');
  await click('dialog button.danger');
  await visible('.config-path select:enabled');
  assert.equal(distroReads, 2);
  assert.equal(
    await js(
      `document.querySelector('[data-option="boot.command"] input').value`,
    ),
    'echo test',
  );
  await capture('distro-settings');
  failSave = true;
  const command = '[data-option="boot.command"] input';
  await fill(command, 'echo "unsaved; draft"');
  await click('header button.primary');
  await visible('dialog .config-review');
  await click('dialog input[type="checkbox"]');
  await click('dialog button.danger');
  await visible('dialog pre');
  await click('dialog .ico');
  await visible('.preview-hint button:enabled');
  assert.equal(
    await js(`document.querySelector('${command}').value`),
    'echo "unsaved; draft"',
  );
  await click('.preview-hint button');
  await visible('dialog button.primary');
  await click('dialog button.primary');
  await visible('header button.primary:enabled');
  assert.equal(distroReads, 2);
  assert.equal(fullRefreshes, 1);
  failSave = false;
  await click('header button.primary');
  await visible('dialog .config-review');
  await click('dialog input[type="checkbox"]');
  await click('dialog button.danger');
  await visible('.config-path select:enabled');
  assert.equal(simulatedChanges['boot.command'], 'echo "unsaved; draft"');
  assert.equal(distroReads, 3);
  win.setSize(930, 610);
  await click('nav button:nth-child(6)');
  await visible('.wc-disconnected');
  await click('[data-tab="settings"]');
  const memory = '[data-option="session.memorySize"] input';
  const save = '.wc-config-controls button.primary';
  const submitSettings = async () => {
    await visible(save + ':enabled');
    await click(save);
    await visible('dialog .config-review');
    await click('dialog button.primary');
  };
  await visible('.wc-settings-warning button:enabled');
  await fill(memory, '512KB');
  await visible('.wc-settings-warning button:disabled');
  await visible(save + ':disabled');
  await click('.invalid-summary');
  await visible(memory + ':focus');
  await capture('wslc-invalid');
  await click('.wc-config-controls .link:not(.invalid-summary)');
  await visible('.wc-settings-warning button:enabled');
  await click('.wc-settings-warning button');
  await visible('.wc-settings:not(:has(.warning)) .config-row');
  assert.equal(settingsRevision, 1);
  await fill(memory, '2GB');
  await submitSettings();
  await visible(memory + '[value="2GB"]');
  await visible('[data-tab="container"]:enabled');
  await visible(save + ':disabled');
  assert.equal(settingsRevision, 2);
  await fill(memory, '3GB');
  failSave = true;
  await submitSettings();
  await visible('dialog pre');
  assert.match(
    await js('document.querySelector("dialog pre").textContent'),
    /模拟容器配置写入失败/,
  );
  await click('dialog .ico');
  await visible(memory + '[value="3GB"]');
  await visible('[data-tab="container"]:disabled');
  failSave = false;
  await submitSettings();
  await visible('.wc-config-controls button:not(.ico,.link,.primary):enabled');
  assert.equal(settingsRevision, 3);
  await click('.wc-config-controls button:not(.ico,.link,.primary)');
  await visible('dialog button.primary');
  await click('dialog button.primary');
  await visible(memory + '[value="2GB"]');
  assert.equal(settingsRevision, 4);
  await click('[data-tab="container"]');
  await visible('.wc-disconnected .primary');
  await click('.wc-disconnected .primary');
  await visible('.wc-row');
  const key = (key, ctrlKey = false) =>
    js(
      `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', ctrlKey: ${ctrlKey}, bubbles: true, cancelable: true }))`,
    );
  await key('f', true);
  await visible('.wc-tools input:focus');
  await fill('.wc-tools input', 'web');
  await click('[aria-label="最近 200 行日志"]');
  await visible('dialog .wc-output');
  assert.equal(
    await js('document.querySelector(".wc-output").scrollTop > 0'),
    true,
  );
  await key('f', true);
  await visible('dialog .search input:focus');
  await fill('dialog .search input', 'ERROR');
  await visible('[aria-label="复制匹配行"]:enabled');
  await click('[aria-label="刷新内容"]');
  await visible('dialog .wc-output');
  assert.equal(logReads, 2);
  await capture('wslc-logs');
  await click('[aria-label="复制匹配行"]');
  await visible('dialog [aria-label="已复制"]');
  assert.equal(copied, 'ERROR: retry\nerror: timeout');
  await key('f', true);
  assert.equal(await key('Escape'), false);
  await visible('dialog .search input:focus[value=""]');
  await fill('dialog .search input', 'absent');
  await visible('.wc-log-panel .empty button');
  await visible('dialog [aria-label="复制匹配行"]:disabled');
  await click('.wc-log-panel .empty button');
  await visible('.wc-log-panel pre');
  await click('[aria-label="刷新内容"]');
  await visible('.wc-log-panel .empty');
  await visible('dialog [aria-label="复制全部内容"]:disabled');
  assert.equal(
    await js('document.querySelector(".wc-log-panel").innerText'),
    '暂无日志',
  );
  await click('dialog .ico');
  await visible('.wc-tools input[value="web"]');
  await click('.wc-tools [aria-label="清空"]');
  await visible('.wc-tools input:focus[value=""]');
  console.log(
    'PASS: packaged desktop, read-only IPC, navigation, size, dark mode, container settings, log filtering, unchanged distributions',
  );
}
