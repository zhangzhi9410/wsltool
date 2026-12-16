import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseAction } from '../src/backend/commands';
import { Wslc, listArgs, taskArgs, viewArgs } from '../src/backend/wslc';
import { WslcConfigStore } from '../src/backend/wslc-config';
import { taskSchema, taskLabel, type WslcTask } from '../src/wslc';

const empty = { stdout: '', stderr: '' };
const launch = {
  op: 'run',
  image: 'registry.test:5000/team/web:1',
  name: 'web',
  publish: [{ host: 8080, container: 80, protocol: 'tcp' }],
  environment: ['NOTE=a b & c'],
  memory: '512M',
  cpus: 0.5,
  removeOnExit: true,
  command: ['sleep', '60'],
  network: 'app-net',
  mount: { source: 'web-data', dest: '/data', readOnly: true },
} satisfies WslcTask;
const noop = () => {};
const noTerminal = async () => {
  throw new Error('Unexpected terminal');
};

test('只读版本与会话探测不启动默认会话，失败能返回诊断', async (t) => {
  const calls: string[][] = [];
  const settings = await mkdtemp(join(tmpdir(), 'wslc-status-'));
  t.after(() => rm(settings, { recursive: true, force: true }));
  const client = new Wslc(async (args) => {
    calls.push(args);
    return {
      ...empty,
      stdout: args[0] === '--version' ? 'wslc 3.0.5.0' : 'no sessions',
    };
  }, new WslcConfigStore(settings));
  assert.deepEqual(await client.status(), {
    version: '3.0.5.0',
    sessions: 'no sessions',
  });
  assert.deepEqual(calls, [
    ['--version'],
    ['system', 'session', 'list', '--verbose'],
  ]);
  assert.match(
    (
      await new Wslc(async () => {
        throw new Error('missing');
      }).status()
    ).error!,
    /missing/,
  );
});

test('修复容器设置使用编辑时的版本，不启动 WSLC，也不覆盖后来写入的文件', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-wslc-repair-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'settings.yaml');
  await writeFile(file, '');
  const store = new WslcConfigStore(dir);
  const client = new Wslc(async () => {
    throw new Error('Unexpected command');
  }, store);
  const task = {
    op: 'repairSettings',
    revision: (await store.read()).revision,
  } satisfies WslcTask;
  const action = { kind: 'wslc', task };
  assert.deepEqual(parseAction(action), action);
  assert.throws(() =>
    parseAction({ ...action, task: { ...task, revision: '' } }),
  );
  await client.run(task, noop, noTerminal);
  assert.equal((await store.read()).emptyFile, false);
  await writeFile(file, 'session: {cpuCount: 2}');
  await assert.rejects(client.run(task, noop, noTerminal), /刷新/);
  assert.equal(await readFile(file, 'utf8'), 'session: {cpuCount: 2}');
});

test('资源查询仅用成功的 stdout，诊断输出不混入列表；拒绝任意命令', async () => {
  assert.deepEqual(listArgs('container'), [
    'container',
    'list',
    '--format',
    'json',
    '--no-trunc',
    '--all',
  ]);
  assert.deepEqual(listArgs('volume'), ['volume', 'list', '--format', 'json']);
  assert.deepEqual(viewArgs({ view: 'logs', target: 'web' }), [
    'container',
    'logs',
    '--tail',
    '200',
    '--timestamps',
    'web',
  ]);
  assert.deepEqual(viewArgs({ view: 'stats', target: 'web' }), [
    'container',
    'stats',
    '--format',
    'json',
    'web',
  ]);
  const client = new Wslc(async () => ({
    stdout: '{"Name":"cache"}',
    stderr: 'warning',
  }));
  assert.equal((await client.list('volume'))[0].name, 'cache');
  await assert.rejects(client.list('prune'));
  await assert.rejects(
    client.view({ view: 'inspect', resource: 'system', target: '--all' }),
  );
  assert.throws(() =>
    parseAction({
      kind: 'wslc',
      task: { op: 'shell', target: 'web', shell: 'powershell' },
    }),
  );
  assert.throws(() => taskSchema.parse({ op: 'terminate', confirm: false }));
});

test('日志保留标准输出和错误输出，空日志不混入界面占位文字', async () => {
  const request = { view: 'logs', target: 'web' };
  const client = new Wslc(async () => ({ stdout: 'ready', stderr: 'warning' }));
  assert.equal(await client.view(request), 'ready\nwarning');
  assert.equal(await new Wslc(async () => empty).view(request), '');
});

test('容器参数隔离、只读挂载、限制、映射和命令，历史不含环境变量', async () => {
  assert.deepEqual(taskArgs(launch), [
    'container',
    'run',
    '--detach',
    '--name',
    'web',
    '--network',
    'app-net',
    '--cpus',
    '0.5',
    '--memory',
    '512M',
    '--rm',
    '--publish',
    '8080:80/tcp',
    '--env',
    'NOTE=a b & c',
    '--volume',
    'web-data:/data:ro',
    'registry.test:5000/team/web:1',
    'sleep',
    '60',
  ]);
  assert.equal(taskLabel(launch), '运行容器 · web');
  assert.deepEqual(parseAction({ kind: 'wslc', task: launch }), {
    kind: 'wslc',
    task: launch,
  });
  const client = new Wslc(async (_, options) => {
    assert.equal(options?.privateOutput, true);
    return empty;
  });
  await client.run(launch, noop, noTerminal);
  for (const bad of [
    { image: '--version' },
    { name: ';foo' },
    { environment: ['KEY'] },
    { memory: '-1' },
    { command: ['--cidfile'] },
    { publish: [{ host: 65536, container: 80, protocol: 'tcp' }] },
    { publish: [{ host: 80, container: 0, protocol: 'udp' }] },
    { privileged: true },
    { mount: { source: '../data', dest: '/data', readOnly: false } },
  ])
    assert.throws(() => taskSchema.parse({ ...launch, ...bad }));
});

test('镜像、网络、卷、默认会话命令遵循子命令参数顺序', () => {
  const dir = 'D:\\projects\\web source';
  assert.deepEqual(
    taskArgs({ op: 'build', folder: dir, image: 'app:1', noCache: true }),
    [
      'image',
      'build',
      '--progress',
      'plain',
      '--tag',
      'app:1',
      '--no-cache',
      dir,
    ],
  );
  assert.deepEqual(taskArgs({ op: 'tag', target: 'app:1', image: 'app:2' }), [
    'image',
    'tag',
    'app:1',
    'app:2',
  ]);
  assert.deepEqual(
    taskArgs({ op: 'connect', network: 'appnet', target: 'api' }),
    ['network', 'connect', 'appnet', 'api'],
  );
  assert.deepEqual(taskArgs({ op: 'createVolume', name: 'cache' }), [
    'volume',
    'create',
    'cache',
  ]);
  assert.deepEqual(taskArgs({ op: 'terminate', confirm: true }), [
    'system',
    'session',
    'terminate',
  ]);
  assert.deepEqual(taskArgs({ op: 'shell', target: 'web', shell: '/bin/sh' }), [
    'container',
    'exec',
    '--interactive',
    '--tty',
    'web',
    '/bin/sh',
  ]);
});

test('删除前复查资源名称、ID 和运行状态，不传 force', async () => {
  const calls: string[][] = [];
  let running = true;
  const client = new Wslc(async (args) => {
    calls.push(args);
    return {
      ...empty,
      stdout: JSON.stringify({
        ID: 'abc',
        Names: 'web',
        State: running ? 'running' : 'exited',
      }),
    };
  });
  const action = {
    op: 'remove',
    target: 'abc',
    id: 'abc',
    resource: 'container',
    confirmation: 'web',
  } satisfies WslcTask;
  await assert.rejects(client.run(action, noop, noTerminal), /停止/);
  running = false;
  await assert.rejects(
    client.run({ ...action, id: 'old' }, noop, noTerminal),
    /目标/,
  );
  await assert.rejects(
    client.run({ ...action, confirmation: 'other' }, noop, noTerminal),
    /目标/,
  );
  await client.run(action, noop, noTerminal);
  assert.deepEqual(
    calls.filter((a) => a[1] === 'remove'),
    [['container', 'remove', 'abc']],
  );
});

test('命名容器的删除确认使用容器名称，不被参数校验误拒', () => {
  const task = {
    op: 'remove',
    resource: 'container',
    target: 'abc',
    id: 'abc',
    confirmation: 'web',
  } satisfies WslcTask;
  assert.deepEqual(parseAction({ kind: 'wslc', task }), { kind: 'wslc', task });
});

test('归档和挂载路径须经原生选择，导出拒绝覆盖和半成品', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-wslc-file-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'image.tar');
  const task = { op: 'save', target: 'cache', file } satisfies WslcTask;
  const client = new Wslc(async (args) => {
    assert.deepEqual(args.slice(0, 3), ['image', 'save', '--output']);
    assert.notEqual(args[3], file);
    await writeFile(args[3], 'archive');
    return empty;
  });
  await assert.rejects(client.run(task, noop, noTerminal), /重新选择/);
  await assert.rejects(
    client.run(
      { ...launch, mount: { ...launch.mount, source: 'C:\\foo' } },
      noop,
      noTerminal,
    ),
    /重新选择/,
  );
  await assert.rejects(
    client.run(
      { op: 'build', image: 'a', folder: dir, noCache: false },
      noop,
      noTerminal,
    ),
    /重新选择/,
  );
  client.remember('tarOut', file);
  await client.run(task, noop, noTerminal);
  await assert.rejects(client.run(task, noop, noTerminal), /已存在/);
  assert.equal(await readFile(file, 'utf8'), 'archive');
});
