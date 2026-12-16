import assert from 'node:assert/strict';
import {
  link,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parse } from 'yaml';
import { WslcConfigStore } from '../src/backend/wslc-config';
import { WSLC_FIELDS, validateWslc } from '../src/wslc-fields';
import type { ConfigValues } from '../src/config-fields';

async function fixture(t: TestContext, initial?: string) {
  const root = await mkdtemp(join(tmpdir(), 'desk-wslc-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = initial === undefined ? join(root, 'wslc') : root;
  const path = join(dir, 'settings.yaml');
  if (initial !== undefined) await writeFile(path, initial);
  return {
    root,
    dir,
    path,
    backup: `${path}.wsltool.bak`,
    store: new WslcConfigStore(dir),
  };
}

const all: ConfigValues = {
  'session.cpuCount': '4',
  'session.memorySize': '8GB',
  'session.maxStorageSize': '500GB',
  'session.storagePath': 'D:\\data # 示例',
  'session.defaultBindingAddress': '127.0.0.1',
  'session.hostLoopback': 'none',
  'session.idleTimeout': '60',
  credentialStore: 'file',
};

test('微软文档列出的 8 个键：读取不创建目录，首次保存与重置', async (t) => {
  const { root, dir, store, path } = await fixture(t);
  assert.deepEqual(Object.keys(WSLC_FIELDS).sort(), Object.keys(all).sort());
  const empty = await store.read();
  assert.equal(empty.exists, false);
  assert.deepEqual(
    await store.save({ 'session.cpuCount': '' }, empty.revision),
    empty,
  );
  assert.deepEqual(await readdir(root), []);
  const saved = await store.save(all, empty.revision);
  assert.deepEqual(saved.values, all);
  assert.equal(saved.backup, false);
  assert.deepEqual(await readdir(dir), ['settings.yaml']);
  const content = parse(await readFile(path, 'utf8'));
  assert.equal(content.session.cpuCount, 4);
  assert.equal(content.session.idleTimeout, 60);
  assert.equal(content.credentialStore, 'file');
  assert.equal(content.session.credentialStore, undefined);
  const reset = await store.save(
    Object.fromEntries(Object.keys(all).map((k) => [k, ''])),
    saved.revision,
  );
  assert.deepEqual(reset.values, {});
  assert.deepEqual((await store.restore(reset.revision)).values, all);
});

test('WSLC 容量、超时、地址、DNS、路径和枚举校验', () => {
  for (const size of [
    '1048576',
    '1048576B',
    '1024k',
    '1024KB',
    '1m',
    '1MB',
    '2G',
    '3gB',
    '1t',
    '1TB',
    '1p',
    '1PB',
  ])
    validateWslc({
      'session.memorySize': size,
      'session.maxStorageSize': size,
    });
  for (const [key, values] of Object.entries({
    'session.cpuCount': ['-1', '0', '1.5', '1e5'],
    'session.idleTimeout': ['0', '-1'],
    'session.maxStorageSize': [
      '1023KB',
      '1048575',
      '0GB',
      '2.5GB',
      '1KiB',
      '4GB\nother: true',
    ],
    'session.defaultBindingAddress': [
      '127.1',
      '256.0.0.0',
      '127.000.1.1',
      '::1',
    ],
    'session.hostLoopback': ['bad..name', '-bad', 'a b', '127.0.0.1\r'],
    'session.storagePath': [
      'C:relative',
      '/tmp',
      'C:\\bad:file',
      'D:\\bad|dir',
    ],
    credentialStore: ['plaintext', 'FILE'],
    unknown: ['yes'],
  }))
    for (const v of values) assert.throws(() => validateWslc({ [key]: v }));
  validateWslc({
    'session.hostLoopback': 'host.wslc.internal',
    'session.defaultBindingAddress': '0.0.0.0',
    credentialStore: 'wincred',
  });
  for (const k of Object.keys(all)) {
    validateWslc({ [k]: 'default' });
    validateWslc({ [k]: '' });
  }
  for (const v of [
    null,
    [],
    { 'session.cpuCount': 4 },
    { constructor: 'value' },
  ])
    assert.throws(() => validateWslc(v as unknown as ConfigValues));
});

test('单项修改保留 BOM、原始空格、未知结构、中文注释和混合换行，备份可交换', async (t) => {
  const source =
    '\ufeff# 测试\r\nsession:\r\n    cpuCount:    2   # 保留\r\n    invalidField: [1,  2]\ncredentialStore: default';
  const { path, backup, store } = await fixture(t, source);
  const first = await store.read();
  assert.deepEqual(first.values, { 'session.cpuCount': '2' });
  const edited = await store.save({ 'session.cpuCount': '8' }, first.revision);
  const next = source.replace('    2   #', '    8   #');
  assert.equal(await readFile(path, 'utf8'), next);
  assert.equal(await readFile(backup, 'utf8'), source);
  const restored = await store.restore(edited.revision);
  assert.equal(await readFile(path, 'utf8'), source);
  assert.equal(await readFile(backup, 'utf8'), next);
  assert.deepEqual(await store.restore(restored.revision), edited);
});

test('空文件、注释模板、空 session 与行内映射都可添加新键', async (t) => {
  for (const source of [
    '',
    '# session:\n#   memorySize: default\n',
    'session:\n  # memorySize: default\n',
    'session: { cpuCount: 2, extra: [a,b] } # keep\n',
  ]) {
    const { store, path, backup } = await fixture(t, source);
    const first = await store.read();
    const result = await store.save(
      { 'session.memorySize': '4GB' },
      first.revision,
    );
    assert.equal(result.values['session.memorySize'], '4GB');
    const file = await readFile(path, 'utf8');
    if (source.includes('memorySize: default'))
      assert.match(file, /memorySize: default/);
    if (source.includes('extra')) {
      assert.deepEqual(parse(file).session.extra, ['a', 'b']);
      assert.match(file, /# keep/);
    }
    assert.equal(await readFile(backup, 'utf8'), source);
    await store.restore(result.revision);
    assert.equal(await readFile(path, 'utf8'), source);
  }
});

test('不覆盖无效 YAML、重复键、错误结构、非 UTF-8 文件及硬链接', async (t) => {
  const { store, path, backup } = await fixture(t, '');
  for (const bad of [
    'session: [',
    'session: 1\nsession: 2',
    '[a,b]',
    'session: wrong',
    'session: {cpuCount: [4]}',
    'a: 1\n---\nb: 2',
    Buffer.from([255]),
    Buffer.alloc(1048577),
  ]) {
    await writeFile(path, bad);
    await assert.rejects(store.read());
    assert.deepEqual(await readFile(path), Buffer.from(bad));
  }
  await writeFile(path, 'session: {}');
  await link(path, backup);
  await assert.rejects(store.read(), /链接/);
});

test('拒绝过期配置、损坏的备份及同时提交同一版本', async (t) => {
  const { store, dir, path, backup } = await fixture(t, 'session: {}\n');
  const first = await store.read();
  await writeFile(path, 'session: {cpuCount: 1}\n');
  await assert.rejects(store.save(all, first.revision), /刷新/);
  const updated = await store.read();
  await writeFile(backup, 'bad: [');
  await assert.rejects(store.save(all, updated.revision), /刷新/);
  const current = await store.read();
  await assert.rejects(store.restore(current.revision), /YAML/);
  const results = await Promise.allSettled([
    store.save(all, current.revision),
    new WslcConfigStore(dir).save(
      { 'session.cpuCount': '2' },
      current.revision,
    ),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await readFile(backup, 'utf8'), 'session: {cpuCount: 1}\n');
  assert.deepEqual((await readdir(dir)).sort(), [
    'settings.yaml',
    'settings.yaml.wsltool.bak',
  ]);
});

test('修复或直接保存空设置时保留已有的非空备份，并检查备份版本', async (t) => {
  for (const repair of [true, false]) {
    const { store, path, backup } = await fixture(t, '');
    const initial = await store.read();
    const previous = 'session: {cpuCount: 3}\n';
    await writeFile(backup, previous);
    await assert.rejects(store.repairEmpty(initial.revision), /刷新/);
    assert.equal(await readFile(path, 'utf8'), '');
    const before = await store.read();
    const saved = repair
      ? await store.repairEmpty(before.revision)
      : await store.save({ 'session.cpuCount': '2' }, before.revision);
    assert.equal(saved.emptyFile, false);
    assert.equal(await readFile(backup, 'utf8'), previous);
    const restored = await store.restore(saved.revision);
    assert.equal(restored.values['session.cpuCount'], '3');
  }
});

test('0 字节的 settings.yaml 被标记为无效并可修复为合法 YAML 映射', async (t) => {
  const { store, path, backup } = await fixture(t, '');
  const before = await store.read();
  assert.equal(before.emptyFile, true);
  assert.deepEqual(before.values, {});
  const fixed = await store.repairEmpty(before.revision);
  assert.equal(fixed.emptyFile, false);
  assert.deepEqual(fixed.values, {});
  assert.equal(await readFile(path, 'utf8'), '# WSL container settings\n{}\n');
  assert.equal(await readFile(backup, 'utf8'), '');
  await assert.rejects(store.repairEmpty(fixed.revision), /不是空文件/);
});
