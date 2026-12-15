import assert from 'node:assert/strict';
import {
  link,
  mkdtemp,
  readFile,
  readdir,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ConfigStore, parse } from '../src/backend/config';
import { validateConfigChanges, type ConfigValues } from '../src/config-fields';
import { readDrv, updateDrv } from '../src/drvfs';
import { parseAction } from '../src/backend/commands';

test('配置作用域隔离：同名 enabled 互不影响，保留注释和未知设置', () => {
  const text =
    '[automount]\nenabled = false # A\noptions = "metadata,uid=1000,case=dir"\n[interop]\nenabled=true\n[gpu]\nenabled = true\n[other]\nenabled=false\n';
  const ini = parse(text, 'distro');
  assert.deepEqual(ini.values, {
    'automount.enabled': 'false',
    'automount.options': 'metadata,uid=1000,case=dir',
    'interop.enabled': 'true',
    'gpu.enabled': 'true',
  });
  assert.equal(
    ini.apply({ 'interop.enabled': 'false' }),
    text.replace('[interop]\nenabled=true', '[interop]\nenabled=false'),
  );
  assert.equal(
    ini.apply({ 'automount.enabled': '' }),
    text.replace('enabled = false # A', '# A'),
  );
  assert.equal(
    ini.apply({ 'gpu.enabled': 'false' }),
    text.replace('enabled = true', 'enabled = false'),
  );
  assert.deepEqual(parse(text, 'global').values, {});
  assert.throws(() => ini.apply({ memory: '4GB' }));
  assert.throws(() => parse('', 'global').apply({ 'boot.systemd': 'true' }));
});

test('Linux 新文件使用 LF，启动命令分号、引号与井号不被当做注释', () => {
  const command = `printf '%s' 'x # y'; echo ok`;
  const data = {
    'boot.systemd': 'true',
    'boot.command': command,
    'network.hostname': 'test-host',
    'automount.root': '/win/',
    'automount.options':
      'metadata,uid=1003,gid=1003,umask=077,fmask=11,case=off',
  };
  const output = parse('', 'distro').apply(data);
  assert.ok(!output.includes('\r'));
  assert.ok(output.includes(`command="${command}"\n`));
  assert.ok(output.includes(`options="${data['automount.options']}"`));
  assert.deepEqual(parse(output, 'distro').values, data);
  assert.equal(
    parse(output, 'distro').apply({ 'boot.command': '' }),
    output.replace(`command="${command}"\n`, ''),
  );
});

test('WSL 去除外层引号及一层转义后得到用户确认的原命令', () => {
  const command = String.raw`echo "hello; date"; printf '%s\n' '#test'`;
  const encoded = String.raw`command="echo \"hello; date\"; printf '%s\\n' '#test'"`;
  const doc = parse('[boot]\ncommand=old # keep\n', 'distro');
  const next = doc.apply({ 'boot.command': command });
  assert.equal(next, `[boot]\n${encoded} # keep\n`);
  assert.equal(parse(next, 'distro').values['boot.command'], command);
  assert.equal(
    parse('[boot]\ncommand=echo "one; two" # note', 'distro').values[
      'boot.command'
    ],
    'echo one; two',
  );
  assert.throws(
    () => parse('[boot]\ncommand=echo x\\\nsystemd=false', 'distro'),
    /续行/,
  );
  assert.throws(() => parse('[boot]\ncommand=echo x\\nnext', 'distro'), /换行/);
  assert.throws(() => parse('[boot]\ncommand=echo "test', 'distro'), /双引号/);
});

test('旧网络别名与 wsl2 使用同一优先级，重置清除重复项', () => {
  const doc = parse(
    '[experimental]\nfirewall=false\nautoProxy=false\ndnsTunneling=true\nnetworkingMode=nat\n[wsl2]\nfirewall=true\n',
  );
  assert.deepEqual(doc.values, {
    firewall: 'false',
    autoProxy: 'false',
    dnsTunneling: 'true',
    networkingMode: 'nat',
  });
  assert.equal(parse(doc.apply({ firewall: 'true' })).values.firewall, 'true');
  assert.doesNotMatch(doc.apply({ firewall: '' }), /firewall/);
});

test('写入十进制整数和 WSL 支持的大写容量单位，路径中的 # 不截断', () => {
  const data = parse('').apply({
    processors: '08',
    vmIdleTimeout: '010',
    swap: '002gb',
    memory: '4g',
    kernel: 'C:\\#build\\kernel',
  });
  assert.match(data, /kernel="C:\\\\#build\\\\kernel"/);
  assert.deepEqual(parse(data).values, {
    processors: '8',
    vmIdleTimeout: '10',
    swap: '2GB',
    memory: '4G',
    kernel: 'C:\\#build\\kernel',
  });
  assert.equal(parse('[wsl2]\nprocessors=010').values.processors, '8');
  assert.throws(() => parse('').apply({ defaultVhdSize: '1PB' }));
});

test('Windows 路径只转义一次，新增 general、experimental 不破坏 wsl2', async (t) => {
  const { store, path } = await fixture(t, '[wsl2]\r\n# 自定义\r\n');
  const values = {
    kernel: 'D:\\内核\\vmlinux',
    distributionInstallPath: 'D:\\WSL Data',
    instanceIdleTimeout: '-1',
    defaultVhdSize: '1099511627776',
    ignoredPorts: '3000,9000',
  };
  const after = await store.save(values, (await store.read()).revision);
  assert.deepEqual(after.values, values);
  const data = await readFile(path, 'utf8');
  assert.ok(data.includes('kernel=D:\\\\内核\\\\vmlinux'));
  assert.ok(data.includes('distributionInstallPath=D:\\\\WSL Data'));
  assert.ok(data.includes('# 自定义'));
  assert.ok(data.includes('[general]'));
  assert.ok(data.includes('[experimental]'));
  assert.equal(parse(data).apply({ kernel: 'D:\\\\内核\\\\vmlinux' }), data);
});

test('DrvFs 子选项保留其他参数，删除重复键并正确处理裸标志', () => {
  const before = 'metadata,uid=1000,gid=1000,uid=1002,case=dir,extension=keep';
  assert.equal(readDrv(before, 'metadata'), 'true');
  assert.equal(readDrv(before, 'uid'), '1002');
  const next = updateDrv(before, 'uid', '42');
  assert.equal(next, 'metadata,uid=42,gid=1000,case=dir,extension=keep');
  assert.equal(
    updateDrv(next, 'metadata', ''),
    'uid=42,gid=1000,case=dir,extension=keep',
  );
  assert.equal(updateDrv('', 'metadata', 'true'), 'metadata');
  assert.equal(updateDrv('umask=022', 'umask', ''), '');
});

test('写入启动命令、恢复发行版配置要在主进程核对确认标志', () => {
  const a = {
    kind: 'saveDistro',
    name: 'Test',
    revision: 'v1',
    changes: { 'boot.command': 'echo test' },
  };
  assert.throws(() => parseAction(a), /root/);
  assert.throws(
    () =>
      parseAction({
        kind: 'restoreDistro',
        name: 'Test',
        revision: 'v1',
        rootConfirmed: false,
      }),
    /root/,
  );
  assert.deepEqual(parseAction({ ...a, rootConfirmed: true }), {
    ...a,
    rootConfirmed: true,
  });
  assert.throws(() =>
    parseAction({ ...a, name: '--help', rootConfirmed: true }),
  );
});

async function fixture(t: TestContext, content?: string | Buffer) {
  const directory = await mkdtemp(join(tmpdir(), 'wsltool-config-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.wslconfig');
  if (content !== undefined) await writeFile(path, content);
  return {
    directory,
    path,
    backup: `${path}.wsltool.bak`,
    store: new ConfigStore(directory),
  };
}

test('missing file: a no-op does not create anything, first save has no backup', async (t) => {
  const { store, directory, path } = await fixture(t);
  const other = join(directory, '.wslconfig.bak');
  await writeFile(other, 'user-owned');
  const empty = await store.read();
  assert.equal(empty.path, path);
  assert.equal(empty.exists, false);
  assert.equal(empty.backup, false);
  assert.deepEqual(empty.values, {});
  assert.deepEqual(await store.save({ memory: '' }, empty.revision), empty);
  assert.deepEqual(await readdir(directory), ['.wslconfig.bak']);

  const values = {
    memory: '4GB',
    processors: '2',
    swap: '0',
    sparseVhd: 'true',
  };
  const saved = await store.save(values, empty.revision);
  assert.equal(saved.exists, true);
  assert.equal(saved.backup, false);
  assert.deepEqual(saved.values, values);
  assert.equal(
    await readFile(path, 'utf8'),
    '[wsl2]\r\nmemory=4GB\r\nprocessors=2\r\nswap=0\r\n[experimental]\r\nsparseVhd=true\r\n',
  );
  await assert.rejects(store.restore(saved.revision), /没有可恢复/);
  assert.equal(await readFile(other, 'utf8'), 'user-owned');
});

for (const [label, encode] of [
  ['UTF-8', (s: string) => Buffer.from(s)],
  ['UTF-8 BOM', (s: string) => Buffer.from('\ufeff' + s)],
  ['UTF-16 LE', (s: string) => Buffer.from('\ufeff' + s, 'utf16le')],
  ['UTF-16 BE', (s: string) => Buffer.from('\ufeff' + s, 'utf16le').swap16()],
] as const) {
  test(`${label}: only the chosen value changes, including after undo/redo`, async (t) => {
    const original =
      '# 自定义\r\n[ WSL2 ] ; resource limits\n\tMeMory = 3GB  # 保留\r\nfoo = 普通值\r\nprocessors=custom\r\n[other]\nmemory=16GB';
    const oldBytes = encode(original);
    const newBytes = encode(original.replace('3GB', '512MB'));
    const { store, path, backup } = await fixture(t, oldBytes);
    const state = await store.read();
    assert.deepEqual(state.values, { memory: '3GB', processors: 'custom' });
    const saved = await store.save(
      { ...state.values, memory: '512MB' },
      state.revision,
    );
    assert.equal(saved.backup, true);
    assert.deepEqual(await readFile(path), newBytes);
    assert.deepEqual(await readFile(backup), oldBytes);
    assert.deepEqual(
      await store.save({ memory: '512MB' }, saved.revision),
      saved,
    );
    const restored = await store.restore(saved.revision);
    assert.deepEqual(restored.values, state.values);
    assert.deepEqual(await readFile(path), oldBytes);
    assert.deepEqual(await readFile(backup), newBytes);
    assert.deepEqual(await store.restore(restored.revision), saved);
    assert.deepEqual(await readFile(path), newBytes);
  });
}

test('section scope, duplicates, inline comments, unknown keys and LF without final newline', async (t) => {
  const original =
    '[wsl2]\nmemory=1GB\n# memory=legacy\n  memory = 2GB ; my note\nsparseVhd=false\n\n; custom section\n[other]\nnetworkingMode=custom\n[experimental]\nsparseVhd=true';
  const { store, path } = await fixture(t, original);
  const state = await store.read();
  assert.deepEqual(state.values, { memory: '1GB', sparseVhd: 'true' });
  const saved = await store.save(
    { memory: '', networkingMode: 'mirrored', autoMemoryReclaim: 'dropCache' },
    state.revision,
  );
  assert.equal(saved.values.memory, undefined);
  assert.equal(
    await readFile(path, 'utf8'),
    '[wsl2]\n# memory=legacy\n  ; my note\nsparseVhd=false\nnetworkingMode=mirrored\n\n; custom section\n[other]\nnetworkingMode=custom\n[experimental]\nsparseVhd=true\nautoMemoryReclaim=dropCache',
  );
});

test('未知配置行末尾的反斜杠不会阻断其他设置的读取和保存', () => {
  const text = '[wsl2]\nunknownValue=old\\\nmemory=1GB\n';
  const doc = parse(text);
  assert.deepEqual(doc.values, { memory: '1GB' });
  assert.equal(doc.apply({ memory: '2GB' }), text.replace('1GB', '2GB'));
});

test('reject unknown fields, invalid ranges, non-string IPC values and injected syntax before writing', async (t) => {
  const { store, directory } = await fixture(t);
  const { revision } = await store.read();
  const invalidChanges: unknown[] = [
    { memory: '0GB' },
    { memory: '9MBx' },
    { memory: '8GB\nfoo=bar' },
    { memory: '8GB\r' },
    { processors: '0' },
    { processors: '2147483648' },
    { processors: '1.2' },
    { processors: 4 },
    { swap: '-1GB' },
    { networkingMode: 'custom' },
    { autoMemoryReclaim: 'on' },
    { firewall: '1' },
    { dnsTunneling: true },
    { kernel: 'relative-path' },
    { constructor: 'key' },
    { ['__proto__']: 'key' },
    null,
    [],
  ];
  for (const invalid of invalidChanges) {
    await assert.rejects(store.save(invalid as ConfigValues, revision));
  }
  assert.deepEqual(await readdir(directory), []);
  validateConfigChanges({
    memory: '256mb',
    swap: '0GB',
    autoProxy: 'true',
    guiApplications: 'false',
    localhostForwarding: 'true',
    dnsTunneling: 'false',
    firewall: 'true',
    networkingMode: 'virtioproxy',
    autoMemoryReclaim: 'gradual',
  });
});

test('missing, empty and externally edited files are distinct revisions', async (t) => {
  const { store, path, backup } = await fixture(t);
  const empty = await store.read();
  await writeFile(path, '');
  await assert.rejects(store.save({ processors: '1' }, empty.revision), /刷新/);
  const present = await store.read();
  await assert.rejects(
    store.save({ processors: '1' }, undefined as unknown as string),
    /刷新/,
  );
  const updated = await store.save({ processors: '1' }, present.revision);
  assert.equal((await readFile(backup)).length, 0);
  await writeFile(path, '[wsl2]\r\nprocessors=2\r\n');
  await assert.rejects(store.save({ swap: '1GB' }, updated.revision), /刷新/);
  await assert.rejects(store.restore(updated.revision), /刷新/);
  const changed = await store.read();
  await writeFile(backup, 'changed externally');
  await assert.rejects(store.restore(changed.revision), /刷新/);
  await assert.rejects(store.save({ swap: '1GB' }, changed.revision), /刷新/);
  assert.equal(await readFile(backup, 'utf8'), 'changed externally');
  assert.equal(await readFile(path, 'utf8'), '[wsl2]\r\nprocessors=2\r\n');
});

test('a surviving backup can recreate a missing configuration', async (t) => {
  const { store, path, backup } = await fixture(t);
  await writeFile(backup, '[wsl2]\nmemory=3GB');
  const state = await store.read();
  assert.equal(state.exists, false);
  assert.equal(state.backup, true);
  const restored = await store.restore(state.revision);
  assert.equal(restored.values.memory, '3GB');
  assert.deepEqual(await readFile(path), await readFile(backup));
});

test('concurrent saves with the same revision cannot overwrite each other', async (t) => {
  const original = '[wsl2]\nmemory=1GB';
  const { store, directory, backup } = await fixture(t, original);
  const { revision } = await store.read();
  const results = await Promise.allSettled([
    store.save({ memory: '2GB' }, revision),
    new ConfigStore(directory).save({ memory: '3GB' }, revision),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await readFile(backup, 'utf8'), original);
  assert.deepEqual((await readdir(directory)).sort(), [
    '.wslconfig',
    '.wslconfig.wsltool.bak',
  ]);
});

test('do not follow hard links, clobber existing temp files or leave partial writes', async (t) => {
  const { store, directory, path, backup } = await fixture(t, '[wsl2]');
  const other = join(directory, 'other');
  await link(path, other);
  await assert.rejects(store.read(), /链接/);
  await unlink(other);
  const { revision } = await store.read();
  await writeFile(`${backup}.tmp`, 'foreign');
  await assert.rejects(
    store.save({ memory: '2GB' }, revision),
    /配置临时文件已存在/,
  );
  assert.equal(await readFile(path, 'utf8'), '[wsl2]');
  assert.equal(await readFile(`${backup}.tmp`, 'utf8'), 'foreign');
  assert.deepEqual((await readdir(directory)).sort(), [
    '.wslconfig',
    '.wslconfig.wsltool.bak.tmp',
  ]);
});

test('undecodable, binary, oversized files and corrupt backups are never applied', async (t) => {
  const { store, path, backup } = await fixture(t);
  for (const bad of [
    Buffer.from([0xff, 0x80]),
    Buffer.from('[wsl2]\0'),
    Buffer.alloc(1024 * 1024 + 1),
  ]) {
    await writeFile(path, bad);
    await assert.rejects(store.read(), /编码|超过/);
    assert.deepEqual(await readFile(path), bad);
  }
  await writeFile(path, '[wsl2]');
  await writeFile(backup, Buffer.from([0xff, 0xfe, 0x01]));
  await assert.rejects(store.restore((await store.read()).revision), /编码/);
  const continued = '[wsl2]\nkernelCommandLine=a\\\nb';
  await writeFile(backup, continued);
  await assert.rejects(store.restore((await store.read()).revision), /续行/);
  assert.equal(await readFile(backup, 'utf8'), continued);
  assert.equal(await readFile(path, 'utf8'), '[wsl2]');
});
