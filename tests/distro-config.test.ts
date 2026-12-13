import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import {
  link,
  mkdir,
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
import { DistroConfigStore } from '../src/backend/distro-config';

// Never use the WindowsApps bash.exe alias (it can wake a real distribution).
const shell =
  process.platform === 'win32'
    ? 'C:\\Program Files\\Git\\bin\\bash.exe'
    : '/bin/sh';
const isolated = { skip: !existsSync(shell) && 'Requires Git Bash or /bin/sh' };
const changes = { 'boot.systemd': 'true' };
const original =
  '\ufeff[boot]\nsystemd=false # 保留\r\n[other]\ncommand=$(touch injected)';

async function fixture(t: TestContext, content?: string | Buffer) {
  const dir = await mkdtemp(join(tmpdir(), 'desk-distro-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'wsl.conf');
  const backup = `${path}.wsltool.bak`;
  if (content !== undefined) await writeFile(path, content);
  const hooks = {
    running: true,
    launches: 0,
    stopAfter: Infinity,
    interruptRestore: false,
    beforeWrite: () => {},
  };
  const store = new DistroConfigStore('Dev', {
    list: async () => [
      {
        name: 'Dev',
        state:
          hooks.running && hooks.launches < hooks.stopAfter
            ? 'running'
            : 'stopped',
      },
    ],
    launch(name, body, hashes) {
      assert.equal(name, 'Dev');
      assert.equal(body.includes('/etc'), false);
      assert.equal(body.includes('injected'), false);
      assert.ok(
        hashes.every((value) => /^(missing|[0-9a-f]{64})$/.test(value)),
      );
      hooks.launches++;
      if (hashes.length) hooks.beforeWrite();
      if (hooks.interruptRestore && hashes.length) {
        const move = 'mv -fT "$tmp/previous" "$bak"';
        assert.ok(body.includes(move));
        body = body.replace(move, () => `${move}\nkill -TERM "$$"`);
      }
      return spawn(shell, ['-c', body, 'test', ...hashes], {
        cwd: dir,
        windowsHide: true,
        env: { ...process.env, BASH_ENV: '', ENV: '' },
      });
    },
  });
  return { dir, path, backup, store, hooks };
}

test('停止、名称不匹配或非法名称时不进入发行版', async () => {
  let called = false;
  for (const name of ['dev', 'Dev', '--help', '']) {
    const store = new DistroConfigStore(name, {
      list: async () => [
        { name: 'Dev', state: 'stopped' },
        { name: 'DEV', state: 'running' },
      ],
      launch: () => {
        called = true;
        throw new Error('unexpected call');
      },
    });
    await assert.rejects(store.read(), /未在运行|无效/);
    await assert.rejects(store.save(changes, ''), /未在运行|无效/);
    await assert.rejects(store.restore(''), /未在运行|无效/);
  }
  assert.equal(called, false);
});

test(
  '缺失、空文件与备份：先无损创建，恢复仅在有备份时可用',
  isolated,
  async (t) => {
    const { store, path, backup, dir } = await fixture(t);
    const first = await store.read();
    assert.equal(first.path, '/etc/wsl.conf');
    assert.equal(first.exists, false);
    await assert.rejects(store.restore(first.revision), /没有可恢复/);
    const saved = await store.save(changes, first.revision);
    assert.equal(saved.backup, false);
    assert.equal(await readFile(path, 'utf8'), '[boot]\nsystemd=true\n');
    assert.deepEqual(await readdir(dir), ['wsl.conf']);
    await writeFile(backup, '');
    const restored = await store.restore((await store.read()).revision);
    assert.equal(restored.exists, true);
    assert.equal((await readFile(path)).length, 0);
    assert.equal(await readFile(backup, 'utf8'), '[boot]\nsystemd=true\n');
    await unlink(path);
    await store.restore((await store.read()).revision);
    assert.equal(await readFile(path, 'utf8'), '[boot]\nsystemd=true\n');
  },
);

test(
  '保存与恢复保留 BOM、注释、未知行、混合换行和备份原始字节，内容不作命令执行',
  isolated,
  async (t) => {
    const { store, path, backup, dir } = await fixture(t, original);
    const first = await store.read();
    assert.equal(first.values['boot.systemd'], 'false');
    const saved = await store.save(changes, first.revision);
    assert.equal(saved.backup, true);
    assert.equal(
      await readFile(path, 'utf8'),
      original.replace('false', 'true'),
    );
    assert.equal(await readFile(backup, 'utf8'), original);
    assert.deepEqual(await store.save(changes, saved.revision), saved);
    await store.restore(saved.revision);
    assert.equal(await readFile(path, 'utf8'), original);
    assert.equal(
      await readFile(backup, 'utf8'),
      original.replace('false', 'true'),
    );
    assert.deepEqual((await readdir(dir)).sort(), [
      'wsl.conf',
      'wsl.conf.wsltool.bak',
    ]);
  },
);

test('读后编辑、备份变化和提交前竞争不会覆盖已有内容', isolated, async (t) => {
  const { store, path, backup, hooks } = await fixture(t, original);
  const first = await store.read();
  await writeFile(backup, 'old');
  await assert.rejects(store.save(changes, first.revision), /刷新/);
  const current = await store.read();
  hooks.beforeWrite = () => writeFileSync(path, 'external');
  await assert.rejects(store.save(changes, current.revision), /刷新/);
  assert.equal(await readFile(path, 'utf8'), 'external');
  assert.equal(await readFile(backup, 'utf8'), 'old');
});

test(
  '恢复时在两次替换之间中断，原配置和可用备份都不丢失',
  isolated,
  async (t) => {
    const { store, path, backup, hooks, dir } = await fixture(t, 'broken');
    await writeFile(backup, original);
    const { revision } = await store.read();
    hooks.interruptRestore = true;
    await assert.rejects(store.restore(revision));
    assert.equal(await readFile(path, 'utf8'), 'broken');
    assert.equal(await readFile(backup, 'utf8'), original);
    assert.deepEqual((await readdir(dir)).sort(), [
      'wsl.conf',
      'wsl.conf.wsltool.bak',
    ]);
    hooks.interruptRestore = false;
    await store.restore(revision);
    assert.equal(await readFile(path, 'utf8'), original);
  },
);

test('并发提交同一版本只能成功一次，无残留临时文件', isolated, async (t) => {
  const { store, path, backup, dir } = await fixture(t, original);
  const { revision } = await store.read();
  const results = await Promise.allSettled([
    store.save(changes, revision),
    store.save(changes, revision),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await readFile(path, 'utf8'), original.replace('false', 'true'));
  assert.equal(await readFile(backup, 'utf8'), original);
  assert.deepEqual((await readdir(dir)).sort(), [
    'wsl.conf',
    'wsl.conf.wsltool.bak',
  ]);
});

test(
  '非普通文件、硬链接、大文件、二进制和未知编码一律拒绝',
  isolated,
  async (t) => {
    const { store, path, backup } = await fixture(t, original);
    await link(path, backup);
    await assert.rejects(store.read(), /链接/);
    await unlink(backup);
    await mkdir(backup);
    await assert.rejects(store.read(), /普通文件/);
    await rm(backup, { recursive: true });
    await writeFile(path, Buffer.alloc(1048577));
    await assert.rejects(store.read(), /MiB/);
    await writeFile(path, Buffer.from([0]));
    await assert.rejects(store.read(), /空字节/);
    await writeFile(path, Buffer.from([0xff]));
    await assert.rejects(store.read(), /UTF-8/);
  },
);

test('发行版在写入前停止时，拒绝提交并保持文件原样', isolated, async (t) => {
  const { store, path, hooks } = await fixture(t, original);
  const { revision } = await store.read();
  hooks.running = false;
  await assert.rejects(store.save(changes, revision), /未在运行/);
  assert.equal(hooks.launches, 1);
  assert.equal(await readFile(path, 'utf8'), original);
});

test('预检完成后、提交前再次检查运行状态', isolated, async (t) => {
  const { store, path, hooks } = await fixture(t, original);
  const { revision } = await store.read();
  hooks.stopAfter = 2;
  await assert.rejects(store.save(changes, revision), /未在运行/);
  assert.equal(hooks.launches, 2);
  assert.equal(await readFile(path, 'utf8'), original);
});

test('损坏备份拒绝恢复，已有临时目录及其文件不可覆盖', isolated, async (t) => {
  const { store, path, backup, dir } = await fixture(t, original);
  const continued = '[boot]\ncommand=echo a\\\nb';
  await writeFile(backup, continued);
  await assert.rejects(store.restore((await store.read()).revision), /续行/);
  assert.equal(await readFile(backup, 'utf8'), continued);
  assert.equal(await readFile(path, 'utf8'), original);
  const lock = join(dir, '.wsl.conf.wsltool.lock');
  await mkdir(lock);
  await writeFile(join(lock, 'next'), 'foreign');
  await writeFile(backup, Buffer.from([0xff]));
  const { revision } = await store.read();
  await assert.rejects(store.restore(revision), /UTF-8/);
  await assert.rejects(store.save(changes, revision), /临时目录/);
  assert.equal(await readFile(path, 'utf8'), original);
  assert.equal(await readFile(join(lock, 'next'), 'utf8'), 'foreign');
  assert.deepEqual(await readFile(backup), Buffer.from([0xff]));
});
