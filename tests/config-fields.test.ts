import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CONFIG_FIELDS,
  DISTRO_FIELDS,
  fieldsFor,
  sizeInBytes,
  validateConfigChanges as validate,
  type ConfigValues,
} from '../src/config-fields';

const distro = (values: ConfigValues, original: ConfigValues = {}) =>
  validate(values, original, 'distro');

test('微软配置表：全局 33+2+7 项，发行版 7 组 19 项，原资源键顺序稳定', () => {
  assert.equal(fieldsFor('global'), CONFIG_FIELDS);
  assert.equal(fieldsFor('distro'), DISTRO_FIELDS);
  assert.deepEqual(Object.keys(CONFIG_FIELDS).slice(0, 3), [
    'memory',
    'processors',
    'swap',
  ]);
  for (const scope of ['global', 'distro'] as const) {
    const counts: Record<string, number> = {};
    const fields = fieldsFor(scope);
    for (const [key, field] of Object.entries(fields)) {
      counts[field.section] = (counts[field.section] ?? 0) + 1;
      assert.equal(
        scope === 'global'
          ? !key.includes('.')
          : key.startsWith(`${field.section}.`),
        true,
        key,
      );
      assert.ok(
        field.label && field.description && field.defaultValue && field.group,
        key,
      );
      if (field.kind === 'boolean')
        assert.deepEqual(field.options, ['true', 'false']);
      if (field.kind === 'enum' || field.kind === 'boolean')
        assert.ok(field.options?.includes(field.defaultValue), key);
      if (key === 'processors')
        assert.match(field.defaultValue, /全部逻辑处理器/);
      else if (['enum', 'boolean', 'integer'].includes(field.kind))
        validate({ [key]: field.defaultValue }, {}, scope);
      validate({ [key]: '' }, {}, scope);
    }
    assert.deepEqual(
      counts,
      scope === 'global'
        ? { wsl2: 33, general: 2, experimental: 7 }
        : {
            automount: 6,
            network: 3,
            interop: 2,
            user: 1,
            boot: 4,
            gpu: 2,
            time: 1,
          },
    );
  }
});

test('微软默认值、特殊构建、兼容性与依赖提示', () => {
  const globals = {
    vmIdleTimeout: '60000',
    instanceIdleTimeout: '15000',
    kernelBootTimeout: '30000',
    distributionStartTimeout: '60000',
    mountDeviceTimeout: '5000',
    initialAutoProxyTimeout: '1000',
    defaultVhdSize: '1099511627776',
    dnsTunnelingIpAddress: '10.255.255.254',
    swapFile: '%Temp%\\swap.vhdx',
    crashDumpFolder: '%Temp%\\wsl-crashes',
    distributionInstallPath: '%LocalAppData%\\wsl',
    autoMemoryReclaim: 'dropCache',
    sparseVhd: 'false',
    kernelDebugPort: '0',
    maxCrashDumpCount: '10',
    networkingMode: 'nat',
  };
  for (const [key, value] of Object.entries(globals))
    assert.equal(fieldsFor('global')[key].defaultValue, value, key);
  assert.match(CONFIG_FIELDS.memory.defaultValue, /50%/);
  assert.match(CONFIG_FIELDS.swap.defaultValue, /25%/);
  assert.match(CONFIG_FIELDS.telemetry.description, /非官方/);
  assert.match(CONFIG_FIELDS.ignoredPorts.requires!, /mirrored/);
  assert.match(CONFIG_FIELDS.bestEffortDnsParsing.requires!, /dnsTunneling/);
  assert.match(CONFIG_FIELDS.safeMode.requires!, /0\.66\.2/);
  assert.match(CONFIG_FIELDS.virtiofs.requires!, /hostFileSystemAccess/);
  assert.equal(DISTRO_FIELDS['boot.systemd'].defaultValue, 'false');
  assert.equal(DISTRO_FIELDS['automount.cgroups'].defaultValue, 'v2');
  assert.equal(DISTRO_FIELDS['boot.initTimeout'].defaultValue, '10000');
  assert.equal(DISTRO_FIELDS['automount.root'].defaultValue, '/mnt/');
  assert.match(DISTRO_FIELDS['boot.command'].description, /root/);
});

test('大小值支持原始字节及二进制单位，仅交换空间接受 0', () => {
  assert.equal(sizeInBytes('9'), 9);
  assert.equal(sizeInBytes('512B'), 512);
  assert.equal(sizeInBytes('256kb'), 256 * 1024);
  assert.equal(sizeInBytes('512MB'), 512 * 1024 ** 2);
  assert.equal(sizeInBytes('2gb'), 2 * 1024 ** 3);
  assert.equal(sizeInBytes('1TB'), 2 ** 40);
  validate({ memory: '9', swap: '0GB', defaultVhdSize: '1099511627776' });
  for (const value of [
    '-1GB',
    '1.5GB',
    ' 3',
    '3 MB',
    '8GB\r',
    '4GB\n',
    '1GB;bad',
    '1GBx',
    '9007199254740992',
  ]) {
    assert.ok(Number.isNaN(sizeInBytes(value)), value);
    assert.throws(() => validate({ memory: value }));
  }
  assert.throws(() => validate({ defaultVhdSize: '0' }));
  assert.throws(() => validate({ memory: '0MB' }));
});

test('旧网络模式、端口范围、DNS、超时及模块列表', () => {
  for (const networkingMode of [
    'nat',
    'mirrored',
    'consomme',
    'virtioproxy',
    'bridged',
    'none',
  ])
    validate({ networkingMode });
  validate({
    vmIdleTimeout: '-2',
    instanceIdleTimeout: '-1',
    kernelDebugPort: '65535',
    ignoredPorts: '1, 53,65535',
    dnsTunnelingIpAddress: '10.255.255.254',
    loadKernelModules: 'tun,br_netfilter,ip6-tables',
  });
  for (const [key, values] of Object.entries({
    kernelDebugPort: ['-1', '65536', '5e1'],
    ignoredPorts: ['0', '80,', '1,65536', '22-80'],
    dnsTunnelingIpAddress: ['10.0.0.256', 'a.b.c.d', '127.1', '1.2.3.4.5'],
    kernelBootTimeout: ['-1'],
    instanceIdleTimeout: ['-2'],
    processors: ['0', '2147483648'],
    loadKernelModules: ['x,,y', '../tun', 'tun;ls'],
  })) {
    for (const value of values)
      assert.throws(() => validate({ [key]: value }), `${key}=${value}`);
  }
});

test('Windows 路径接受单反斜杠和已转义的双反斜杠，发行版只接受绝对 Linux 路径', () => {
  validate({
    kernel: 'C:\\WSL 内核\\bzImage',
    kernelModules: 'D:\\\\WSL\\\\modules.vhdx',
    systemDistro: 'D:\\custom.vhd',
    distributionInstallPath: 'E:\\新建目录',
  });
  for (const path of [
    'C:temp',
    '/etc/image',
    '..\\test',
    'C:\\path:stream',
    'D:\\bad|file',
  ])
    assert.throws(() => validate({ kernel: path }));
  assert.throws(() => validate({ systemDistro: 'D:\\system.vhdx' }));
  distro({ 'automount.root': '/' });
  distro({ 'automount.root': '/mounted/windows/' });
  assert.throws(() => distro({ 'automount.root': 'C:\\windows' }));
});

test('DrvFs 七个标准选项及扩展项，拒绝错误掩码与注释注入', () => {
  const mount = (value: string) => distro({ 'automount.options': value });
  mount(
    'metadata,uid=1003,gid=1003,umask=077,fmask=11,dmask=000,case=off,extension=value,flag',
  );
  mount('uid=0, gid=0, case=force');
  for (const value of [
    'uid',
    'gid=-1',
    'uid=4294967295',
    'case=bad',
    'umask=888',
    'dmask=1x1',
    'fmask=12345',
    'metadata=false',
    '"metadata"',
    "'metadata'",
    'metadata#bad',
    'test;bad',
    'uid=0,,case=dir',
  ])
    assert.throws(() => mount(value), value);
});

test('作用域互斥，旧值不动，启动命令允许单行引号与注释字符', () => {
  distro({
    'boot.command': 'echo "abc; #"; service test start',
    'interop.enabled': 'false',
    'automount.enabled': 'true',
    'gpu.enabled': 'true',
    'network.hostname': 'Lab1.example',
    'user.default': 'DemoUser',
  });
  validate(
    { networkingMode: 'legacy-value' },
    { networkingMode: 'legacy-value' },
  );
  distro(
    { 'automount.options': 'legacy="option"' },
    { 'automount.options': 'legacy="option"' },
  );
  for (const suffix of ['\n[boot]', '\rnew=1', '\u0000', '\u2028', '\u2029'])
    assert.throws(() => distro({ 'boot.command': `service start${suffix}` }));
  assert.throws(() => validate({ 'boot.systemd': 'true' }));
  assert.throws(() => distro({ memory: '4GB' }));
  assert.throws(() => distro({ 'network.hostname': 'bad host' }));
  assert.throws(() => distro({ 'boot.initTimeout': '-1' }));
  assert.throws(() => distro({ 'automount.cgroups': 'v3' }));
  assert.throws(() => distro({ ['__proto__']: 'true' }));
});
