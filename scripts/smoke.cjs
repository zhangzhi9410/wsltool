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
const { app, ipcMain } = require('electron');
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
  console.log(
    'PASS: packaged desktop, read-only IPC, navigation, size, dark mode, empty confirmation, unchanged distributions',
  );
}
