import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {
  argumentsFor,
  parseAction,
  terminalArgumentLine,
} from '../src/backend/commands';
import { exportSafely, moveArchive, Selections } from '../src/backend/files';
import { Service } from '../src/backend/service';
import { parseRuntime } from '../src/backend/runtime';
import type { Snapshot } from '../src/shared';

const name = 'Dev Machine';
const registrationId = 'c427d197-c33e-4f5a-a336-a0db03c812ac';
const folder = 'D:\\WSL 存储\\Work & Lab';
const file = 'C:\\Backup\\Ubuntu.tar';
test('按需运行信息：区分可用内存、磁盘使用、IP 和缺失字段', () => {
  const info = parseRuntime(
    'alex\n',
    '172.26.0.12 2001:db8::1 warning',
    'MemTotal:   123456 kB\nMemFree: 100 kB\nMemAvailable:  3456 kB\n',
    'Filesystem   1024-blocks    Used Available Capacity Mounted on\n/dev/sdc 200000 100000 99999 51% /\n',
    '791.2 54.3',
  );
  assert.deepEqual(info, {
    user: 'alex',
    addresses: ['172.26.0.12', '2001:db8::1'],
    totalMemory: 123456 * 1024,
    availableMemory: 3456 * 1024,
    diskSize: 200000 * 1024,
    diskUsed: 100000 * 1024,
    diskFree: 99999 * 1024,
    uptime: 791.2,
  });
  const missing = parseRuntime('root', '', '', '', '');
  assert.equal(missing.user, 'root');
  assert.equal(missing.diskUsed, undefined);
  assert.equal(missing.totalMemory, undefined);
  assert.deepEqual(missing.addresses, []);
});
const fixture: Snapshot = {
  distros: [
    { name, registrationId, state: 'stopped', version: 2, isDefault: true },
  ],
  capabilities: [
    '--format',
    '--vhd',
    '--name',
    '--move',
    '--location',
    '--compact',
    '--resize',
    '--set-default-user',
    '--no-launch',
    '--web-download',
    '--set-version',
  ],
  status: '',
  kernel: '',
  version: '',
  versionText: '',
};
const args = (input: unknown, s = fixture) =>
  argumentsFor(parseAction(input), s);
async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'desk-operations-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('系统控制台保留带空格的发行版名称，WSL 选项不加引号', () => {
  assert.equal(
    terminalArgumentLine(args({ kind: 'terminal', name })),
    '--distribution "Dev Machine" --cd ~',
  );
  assert.equal(
    terminalArgumentLine(args({ kind: 'root', name })),
    '--distribution "Dev Machine" --cd ~ --user root',
  );
});

test('日常命令和存储管理使用固定参数数组，路径不经过命令行解释器', () => {
  assert.deepEqual(args({ kind: 'terminal', name }), [
    '--distribution',
    name,
    '--cd',
    '~',
  ]);
  assert.deepEqual(args({ kind: 'root', name }), [
    '--distribution',
    name,
    '--cd',
    '~',
    '--user',
    'root',
  ]);
  assert.deepEqual(args({ kind: 'stop', name }), ['--terminate', name]);
  assert.deepEqual(args({ kind: 'shutdown' }), ['--shutdown']);
  assert.deepEqual(args({ kind: 'move', name, folder }), [
    '--manage',
    name,
    '--move',
    folder,
  ]);
  assert.deepEqual(args({ kind: 'resize', name, gb: 1024 }), [
    '--manage',
    name,
    '--resize',
    '1024GB',
  ]);
  assert.deepEqual(args({ kind: 'user', name, user: 'test' }), [
    '--manage',
    name,
    '--set-default-user',
    'test',
  ]);
  assert.deepEqual(args({ kind: 'compact', name }), [
    '--manage',
    name,
    '--compact',
  ]);
  assert.deepEqual(args({ kind: 'convert', name, version: 1 }), [
    '--set-version',
    name,
    '1',
  ]);
  assert.deepEqual(
    args({ kind: 'install', name: 'Debian', alias: 'Test', folder, web: true }),
    [
      '--install',
      'Debian',
      '--no-launch',
      '--web-download',
      '--name',
      'Test',
      '--location',
      folder,
    ],
  );
});

test('拒绝未知调用、选项注入、越权路径、不存在的名称和非法容量', () => {
  for (const item of [
    null,
    {},
    { kind: 'exec', args: ['--help'] },
    { kind: 'terminal', name: '--help' },
    { kind: 'install', name: 'x ; bad', web: false },
    { kind: 'user', name, user: 'a\nroot' },
    { kind: 'move', name, folder: '\\\\wsl.localhost\\distro' },
    { kind: 'resize', name, gb: -42 },
    { kind: 'resize', name, gb: 0.2 },
    { kind: 'files', name: 'not here' },
  ])
    assert.throws(() => args(item));
});

test('注销需要原样匹配名称，执行前重新检查运行状态', () => {
  const a = { kind: 'unregister', name, confirmation: name, registrationId };
  assert.throws(() => args({ ...a, registrationId: undefined }));
  assert.throws(() => args({ ...a, registrationId: 'invalid' }));
  for (const id of [undefined, '34c65771-9bc9-4064-9383-ac6b46587d92']) {
    assert.throws(
      () =>
        args(a, {
          ...fixture,
          distros: [{ ...fixture.distros[0], registrationId: id }],
        }),
      /注册信息/,
    );
  }
  assert.throws(
    () => args({ ...a, confirmation: name.toLowerCase() }),
    /不匹配/,
  );
  assert.deepEqual(args(a), ['--unregister', name]);
  const running: Snapshot = {
    ...fixture,
    distros: [{ ...fixture.distros[0], state: 'running' }],
  };
  for (const cmd of [
    a,
    { kind: 'export', name, file, format: 'tar' },
    { kind: 'move', name, folder },
    { kind: 'compact', name },
    { kind: 'user', name, user: 'dev' },
  ])
    assert.throws(() => args(cmd, running), /先停止/);
});

test('旧版本与未启用 WSL 1 的系统不会收到不兼容的请求', () => {
  assert.throws(
    () => args({ kind: 'compact', name }, { ...fixture, capabilities: [] }),
    /不支持/,
  );
  assert.throws(
    () =>
      args(
        { kind: 'convert', name, version: 1 },
        { ...fixture, status: '当前计算机配置不支持 WSL1。' },
      ),
    /尚未启用/,
  );
  assert.throws(
    () =>
      args(
        { kind: 'move', name, folder },
        { ...fixture, distros: [{ ...fixture.distros[0], version: 1 }] },
      ),
    /WSL 2/,
  );
});

test('备份与恢复的格式、扩展名和版本匹配，复制 VHDX 而非原地挂载', () => {
  const vhd = 'C:\\Backup\\dev.vhdx';
  assert.deepEqual(args({ kind: 'export', name, file, format: 'tar' }), [
    '--export',
    name,
    file,
  ]);
  assert.deepEqual(args({ kind: 'export', name, file: vhd, format: 'vhdx' }), [
    '--export',
    name,
    vhd,
    '--format',
    'vhd',
  ]);
  assert.throws(
    () => args({ kind: 'export', name, file, format: 'tar.gz' }),
    /扩展名/,
  );
  const restore = { kind: 'import', name: 'Clone', folder, version: 2, file };
  assert.deepEqual(args(restore), [
    '--import',
    'Clone',
    folder,
    file,
    '--version',
    '2',
  ]);
  assert.deepEqual(args({ ...restore, file: vhd }), [
    '--import',
    'Clone',
    folder,
    vhd,
    '--vhd',
  ]);
  assert.throws(() => args({ ...restore, file: vhd, version: 1 }), /WSL 2/);
  assert.throws(
    () =>
      args(restore, {
        ...fixture,
        distros: [{ ...fixture.distros[0], name: 'clone' }],
      }),
    /名称已被使用/,
  );
});

test('仅接受选择过的路径、非空导入文件和空目标目录', async (t) => {
  const dir = await temp(t);
  const folder = join(dir, 'new');
  await mkdir(folder);
  const file = join(dir, 'old.tar');
  await writeFile(file, 'backup');
  const chosen = new Selections();
  const restore = {
    kind: 'import',
    name: 'Clone',
    folder,
    version: 2,
    file,
  } as const;
  await assert.rejects(chosen.check(restore), /目录/);
  chosen.remember('folder', folder);
  chosen.remember('output', file);
  await assert.rejects(chosen.check(restore), /备份文件/);
  chosen.remember('archive', file);
  await chosen.check(restore);
  await writeFile(join(folder, 'a'), 'important');
  await assert.rejects(chosen.check(restore), /空文件夹/);
  await assert.rejects(
    chosen.check({ kind: 'export', file, name, format: 'tar' }),
    /已存在/,
  );
  assert.equal(await readFile(file, 'utf8'), 'backup');
});

test(
  '拒绝经由父目录链接选择的存储路径',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const dir = await temp(t);
    const real = join(dir, 'real');
    const alias = join(dir, 'alias');
    await mkdir(join(real, 'child'), { recursive: true });
    await symlink(real, alias, 'junction');
    const folder = join(alias, 'child');
    const file = join(folder, 'archive.tar');
    const picked = new Selections();
    picked.remember('folder', folder);
    picked.remember('output', file);
    await assert.rejects(
      picked.check({ kind: 'move', name, folder }),
      /链接目录/,
    );
    await assert.rejects(
      picked.check({ kind: 'export', name, file, format: 'tar' }),
      /链接目录/,
    );
  },
);

test(
  '无硬链接时用同卷移动发布备份，目标被抢占时保留两份原件',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const dir = await temp(t);
    const staged = join(dir, '临时 & file.tar');
    const target = join(dir, 'backup.tar');
    await writeFile(staged, 'complete');
    await moveArchive(staged, target);
    assert.equal(await readFile(target, 'utf8'), 'complete');
    assert.deepEqual(await readdir(dir), ['backup.tar']);
    await writeFile(staged, 'another');
    await assert.rejects(moveArchive(staged, target));
    assert.equal(await readFile(target, 'utf8'), 'complete');
    assert.equal(await readFile(staged, 'utf8'), 'another');
  },
);

test('中途中断、零字节导出、目标文件竞争均不会留下伪备份或覆盖已有文件', async (t) => {
  const dir = await temp(t);
  const file = join(dir, 'a.tar');
  await assert.rejects(
    exportSafely(file, async (path) => {
      await writeFile(path, 'partial');
      throw new Error('中断');
    }),
    /中断/,
  );
  await assert.rejects(
    exportSafely(file, (path) => writeFile(path, '')),
    /为空/,
  );
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(
    exportSafely(file, async (path) => {
      await writeFile(path, 'backup');
      await writeFile(file, 'other');
    }),
  );
  assert.equal(await readFile(file, 'utf8'), 'other');
  await exportSafely(join(dir, 'b.tar'), (path) => writeFile(path, 'complete'));
  assert.equal(await readFile(join(dir, 'b.tar'), 'utf8'), 'complete');
  assert.deepEqual((await readdir(dir)).sort(), ['a.tar', 'b.tar']);
});

test('关闭 WSL 等待所有 Linux 读取结束，等待期间拒绝新的读取', async () => {
  const calls: string[][] = [];
  const instance = new Service(
    () => {},
    async () => '',
    async (args, options) => {
      calls.push(args);
      assert.equal(options?.timeout, 30_000);
      return { code: 0, stdout: '', stderr: '' };
    },
  );
  const a = Promise.withResolvers<void>();
  const b = Promise.withResolvers<void>();
  const first = instance.readLinux(() => a.promise);
  const second = instance.readLinux(() => b.promise);
  const shutdown = instance.execute({ kind: 'shutdown' });
  await assert.rejects(
    instance.readLinux(async () => {}),
    /等待/,
  );
  a.reject(new Error('读取中止'));
  await assert.rejects(first, /读取中止/);
  assert.deepEqual(calls, []);
  b.resolve();
  await Promise.all([second, shutdown]);
  assert.deepEqual(calls, [['--shutdown']]);
  await instance.readLinux(async () => {});
});

test('长任务不强制超时，两分钟后可手动退出，完成后恢复保护', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const instance = new Service(
    () => {},
    async () => '',
    async (_args, options) => {
      started.resolve();
      assert.equal(options?.timeout, 0);
      await finish.promise;
      return { code: 0, stdout: '', stderr: '' };
    },
  );
  const update = instance.execute({ kind: 'update' });
  await started.promise;
  now += 119_999;
  assert.equal(instance.canLeaveTask, false);
  now++;
  assert.equal(instance.canLeaveTask, true);
  finish.resolve();
  await update;
  assert.equal(instance.canLeaveTask, false);
});

test('任务互斥执行，失败时返回原因并清除进度', async () => {
  const progress: (string | undefined)[] = [];
  const instance = new Service(
    (activity) => progress.push(activity?.label),
    async () => {
      throw new Error('不应打开文件');
    },
    async () => {
      throw new Error('不应调用 WSL');
    },
  );
  const rejected = instance.execute({
    kind: 'import',
    name: 'Clone',
    folder,
    version: 2,
    file,
  });
  await assert.rejects(instance.execute({ kind: 'update' }), /等待/);
  await assert.rejects(rejected, /重新选择/);
  assert.equal(instance.activity, null);
  assert.deepEqual(progress, ['导入发行版 · Clone', undefined]);
});

test('进度通知失败不会留下永久锁定的活动状态', async () => {
  let shouldThrow = true;
  const instance = new Service(
    () => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('窗口已关闭');
      }
    },
    async () => '',
    async () => ({ code: 0, stdout: '', stderr: '' }),
  );
  await instance.execute({ kind: 'update' });
  assert.equal(instance.activity, null);
  await instance.execute({ kind: 'update' });
});
