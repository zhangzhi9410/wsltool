import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argumentsFor, parseAction } from '../src/backend/commands';
import { evaluateHealth } from '../src/backend/health';
import type { Snapshot } from '../src/shared';

const caps = [
  '--manage',
  '--set-sparse',
  '--import-in-place',
  '--mount',
  '--unmount',
  '--vhd',
  '--bare',
  '--name',
  '--type',
  '--options',
  '--partition',
  '--vhd-size',
  '--fixed-vhd',
  '--version',
  '--no-launch',
  '--web-download',
];

const snapshot: Snapshot = {
  distros: [
    {
      name: 'Ubuntu-24.04',
      state: 'stopped',
      version: 2,
      isDefault: true,
      registrationId: 'c427d197-c33e-4f5a-a336-a0db03c812ac',
    },
  ],
  version: '3.0.5.0',
  kernel: '6.18.58.1-1',
  status: '',
  versionText: '',
  defaultVersion: 2,
  capabilities: caps,
};

test('存储管理命令：稀疏磁盘、原地注册、安装容量参数', () => {
  assert.deepEqual(
    argumentsFor(
      parseAction({ kind: 'sparse', name: 'Ubuntu-24.04', sparse: true }),
      snapshot,
    ),
    ['--manage', 'Ubuntu-24.04', '--set-sparse', 'true'],
  );
  assert.deepEqual(
    argumentsFor(
      parseAction({ kind: 'sparse', name: 'Ubuntu-24.04', sparse: false }),
      snapshot,
    ),
    ['--manage', 'Ubuntu-24.04', '--set-sparse', 'false'],
  );
  assert.deepEqual(
    argumentsFor(
      parseAction({
        kind: 'importInPlace',
        name: 'Ubuntu-Dev',
        file: 'D:\\disks\\ubuntu.vhdx',
      }),
      snapshot,
    ),
    ['--import-in-place', 'Ubuntu-Dev', 'D:\\disks\\ubuntu.vhdx'],
  );
  const install = argumentsFor(
    parseAction({
      kind: 'install',
      name: 'Ubuntu-Dev',
      web: true,
      vhdSize: '64GB',
      fixedVhd: true,
      version: 2,
    }),
    snapshot,
  );
  assert.deepEqual(install, [
    '--install',
    'Ubuntu-Dev',
    '--no-launch',
    '--web-download',
    '--vhd-size',
    '64GB',
    '--fixed-vhd',
    '--version',
    '2',
  ]);
  assert.throws(
    () =>
      parseAction({ kind: 'install', name: 'X', web: false, vhdSize: '64' }),
    /参数无效/,
  );
  assert.throws(
    () =>
      argumentsFor(
        parseAction({ kind: 'importInPlace', name: 'X', file: 'C:\\x.tar' }),
        snapshot,
      ),
    /VHD/,
  );
});

test('磁盘挂载命令：选项按 wsl --mount 语法生成并拒绝注入', () => {
  const disk = String.raw`\\.\PHYSICALDRIVE1`;
  assert.deepEqual(
    argumentsFor(
      parseAction({
        kind: 'mountDisk',
        disk,
        vhd: false,
        bare: true,
        partition: 2,
        type: 'ext4',
        options: 'data=ordered',
        mountName: 'data',
      }),
      snapshot,
    ),
    [
      '--mount',
      disk,
      '--bare',
      '--partition',
      '2',
      '--type',
      'ext4',
      '--options',
      'data=ordered',
      '--name',
      'data',
    ],
  );
  const vhd = 'D:\\disks\\data.vhdx';
  assert.deepEqual(
    argumentsFor(
      parseAction({ kind: 'mountDisk', disk: vhd, vhd: true, bare: false }),
      snapshot,
    ),
    ['--mount', vhd, '--vhd'],
  );
  assert.deepEqual(
    argumentsFor(parseAction({ kind: 'unmountDisk' }), snapshot),
    ['--unmount'],
  );
  assert.deepEqual(
    argumentsFor(parseAction({ kind: 'unmountDisk', disk: vhd }), snapshot),
    ['--unmount', vhd],
  );
  for (const bad of ['--help', '\\\\wsl.localhost\\Ubuntu', 'C:\\bad\nname']) {
    assert.throws(() =>
      parseAction({ kind: 'mountDisk', disk: bad, vhd: false, bare: false }),
    );
  }
  assert.throws(() =>
    parseAction({
      kind: 'mountDisk',
      disk,
      vhd: false,
      bare: false,
      partition: 0,
    }),
  );
  assert.throws(
    () =>
      argumentsFor(
        parseAction({ kind: 'mountDisk', disk, vhd: false, bare: false }),
        {
          ...snapshot,
          capabilities: [],
        },
      ),
    /不支持/,
  );
});

test('稀疏磁盘只允许已停止的 WSL 2 发行版', () => {
  const running: Snapshot = {
    ...snapshot,
    distros: [{ ...snapshot.distros[0], state: 'running' }],
  };
  assert.throws(
    () =>
      argumentsFor(
        parseAction({ kind: 'sparse', name: 'Ubuntu-24.04', sparse: true }),
        running,
      ),
    /先停止/,
  );
  const wsl1: Snapshot = {
    ...snapshot,
    distros: [{ ...snapshot.distros[0], version: 1 }],
  };
  assert.throws(
    () =>
      argumentsFor(
        parseAction({ kind: 'sparse', name: 'Ubuntu-24.04', sparse: true }),
        wsl1,
      ),
    /WSL 2/,
  );
});

const healthy: Snapshot = {
  distros: [
    { name: 'Ubuntu-24.04', state: 'stopped', version: 2, isDefault: true },
  ],
  version: '3.0.5.0',
  kernel: '6.18.58.1-1',
  status: '默认版本: 2',
  versionText: '',
  defaultVersion: 2,
  capabilities: caps,
};

test('一键体检：健康环境只产生通过/提示项，不产生告警', () => {
  const items = evaluateHealth(healthy, {
    totalMemory: 16 * 1024 ** 3,
    cores: 8,
    freeDisk: { free: 200 * 1024 ** 3, total: 1000 * 1024 ** 3 },
    config: { exists: true, backup: false, values: {} },
  });
  assert.ok(items.length >= 5);
  assert.equal(
    items.filter((i) => i.level === 'error' || i.level === 'warn').length,
    0,
  );
  assert.ok(items.some((i) => i.id === 'wsl' && i.level === 'ok'));
});

test('一键体检：能发现 WSL 错误、WSL 1 发行版、内存超限和空间不足', () => {
  const s: Snapshot = {
    ...healthy,
    distros: [
      { name: 'Old', state: 'stopped', version: 1, isDefault: true },
      { name: 'Idle', state: 'other', version: 2, isDefault: false },
    ],
    defaultVersion: 1,
    kernel: '',
  };
  const items = evaluateHealth(s, {
    totalMemory: 4 * 1024 ** 3,
    cores: 2,
    freeDisk: { free: 100 * 1024 ** 2, total: 100 * 1024 ** 3 },
    config: {
      exists: true,
      backup: false,
      values: { memory: '8GB', processors: '4' },
    },
  });
  assert.ok(items.some((i) => i.id === 'wsl1' && i.level === 'warn'));
  assert.ok(
    items.some((i) => i.id === 'default-version' && i.level === 'warn'),
  );
  assert.ok(items.some((i) => i.id === 'memory-limit' && i.level === 'warn'));
  assert.ok(items.some((i) => i.id === 'cpu-limit' && i.level === 'warn'));
  assert.ok(items.some((i) => i.id === 'disk-free' && i.level === 'error'));
  assert.ok(items.some((i) => i.id === 'distro-state' && i.level === 'warn'));
  const broken = evaluateHealth(
    { ...healthy, distros: [], error: '找不到 wsl.exe' },
    { totalMemory: 1, cores: 1 },
  );
  assert.equal(broken.find((i) => i.id === 'wsl')?.level, 'error');
  assert.ok(broken.some((i) => i.id === 'wslconfig'));
});
