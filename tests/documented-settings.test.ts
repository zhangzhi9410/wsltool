import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldsFor, type ConfigScope } from '../src/config-fields';
import { parse } from '../src/backend/config';
import { drvFields } from '../src/drvfs';

// Section/key contract from https://learn.microsoft.com/en-us/windows/wsl/wsl-config (2026-10-16).
const documented = {
  global: {
    wsl2: 'kernel kernelModules memory processors localhostForwarding kernelCommandLine safeMode swap swapFile guiApplications debugConsole maxCrashDumpCount nestedVirtualization vmIdleTimeout dnsProxy networkingMode firewall dnsTunneling autoProxy defaultVhdSize virtiofs kernelDebugPort gpuSupport systemDistro telemetry debugConsoleLogFile kernelBootTimeout distributionStartTimeout mountDeviceTimeout crashDumpFolder loadDefaultKernelModules loadKernelModules isolateDistroCgroup',
    general: 'instanceIdleTimeout distributionInstallPath',
    experimental:
      'autoMemoryReclaim sparseVhd bestEffortDnsParsing dnsTunnelingIpAddress initialAutoProxyTimeout ignoredPorts hostAddressLoopback',
  },
  distro: {
    automount: 'enabled mountFsTab root options ldconfig cgroups',
    network: 'generateHosts generateResolvConf hostname',
    interop: 'enabled appendWindowsPath',
    user: 'default',
    boot: 'command protectBinfmt systemd initTimeout',
    gpu: 'enabled appendLibPath',
    time: 'useWindowsTimezone',
  },
};
for (const scope of ['global', 'distro'] as ConfigScope[]) {
  test(`${scope}: Microsoft Learn 中每个键都可读取、修改、还原，且分组位置正确`, () => {
    const fields = fieldsFor(scope);
    const expected: Record<string, string> = {};
    const examples: Record<string, string> = {};
    for (const [section, names] of Object.entries(documented[scope])) {
      for (const name of names.split(' ')) {
        const id = scope === 'distro' ? `${section}.${name}` : name;
        const f = fields[id];
        assert.ok(f, `未实现 ${id}`);
        expected[id] = section;
        const sample: Record<string, string> = {
          kernel: 'C:\\WSL\\kernel',
          kernelModules: 'C:\\WSL\\modules.vhdx',
          systemDistro: 'C:\\WSL\\system.img',
          swapFile: 'C:\\WSL\\swap.vhdx',
          dnsTunnelingIpAddress: '10.0.2.2',
          ignoredPorts: '9000,3000',
          'automount.root': '/mnt/',
          'automount.options': 'metadata,uid=1000',
        };
        examples[id] =
          sample[id] ??
          f.options?.[0] ??
          {
            integer: '2',
            size: '4GB',
            path: 'D:\\WSL\\test',
            text: 'test',
            enum: '',
            boolean: '',
          }[f.kind];
        assert.ok(
          f.label && f.group && f.description && f.defaultValue,
          `缺少说明 ${id}`,
        );
        assert.ok(examples[id], `没有合法值 ${id}`);
      }
    }
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, v.section]),
      ),
      expected,
    );
    const out = parse('', scope).apply(examples);
    const read = parse(out, scope);
    assert.deepEqual(read.values, examples);
    const cleared = read.apply(
      Object.fromEntries(Object.keys(examples).map((k) => [k, ''])),
    );
    assert.deepEqual(parse(cleared, scope).values, {});
  });
}
test('DrvFs 子项与 Microsoft Learn 一致', () => {
  assert.deepEqual(
    Object.keys(drvFields).sort(),
    'uid gid umask fmask dmask metadata case'.split(' ').sort(),
  );
});
