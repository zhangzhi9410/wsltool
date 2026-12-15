import assert from 'node:assert/strict';
import { test } from 'node:test';
import { win32 } from 'node:path';
import { runWsl, wslDecoder, wslPath } from '../src/backend/process';
import {
  diagnostics,
  isEmptyList,
  localDirectory,
  localPath,
  parseDistros,
  parseOnline,
} from '../src/backend/discovery';

test('WSL 路径指向系统程序，不允许空命令意外启动发行版', async () => {
  assert.ok(win32.isAbsolute(wslPath));
  assert.match(wslPath, /\\(System32|Sysnative)\\wsl\.exe$/i);
  await assert.rejects(runWsl([]), /WSL/);
});

test('UTF-16LE、UTF-8 均支持 BOM、中文开头、空流和任意字节切分', () => {
  assert.equal(wslDecoder()(), '');
  for (const encoding of ['utf16le', 'utf8'] as const) {
    for (const bom of ['', '\ufeff']) {
      for (const text of [
        '版权所有 (c) Microsoft Corporation。\r\n',
        '默认分发: 开发环境\r\n',
        'WSL 版本：2.5.0\r\n系统𠮷：正在运行',
        'abc',
      ]) {
        const decode = wslDecoder();
        const bytes = Buffer.from(bom + text, encoding);
        const actual =
          [...bytes].map((n) => decode(Buffer.from([n]))).join('') + decode();
        assert.equal(actual, text, `${encoding}, ${text}`);
      }
    }
  }
});

test('发行版列表保留默认标志、包含空格的名称、WSL 版本及未知过渡状态', () => {
  const rows = parseDistros(
    '\ufeff  NAME          STATE       VERSION\r\n' +
      '* Ubuntu-26.04    Stopped         2\r\n' +
      '  工作 环境    正在运行     1\r\n' +
      '  Ubuntu 22.04 Running 2\r\n' +
      '  docker-desktop\tInstalling\t2\r\n' +
      '  Broken   Running   3\r\n',
  );
  assert.deepEqual(rows, [
    { name: 'Ubuntu-26.04', isDefault: true, state: 'stopped', version: 2 },
    { name: '工作 环境', isDefault: false, state: 'running', version: 1 },
    { name: 'Ubuntu 22.04', isDefault: false, state: 'running', version: 2 },
    { name: 'docker-desktop', isDefault: false, state: 'other', version: 2 },
  ]);
  assert.deepEqual(parseDistros('NAME STATE VERSION'), []);
});

test('多语言状态、单空格分隔及控制序列不污染名称', () => {
  const rows = parseDistros(
    '\x1b[32m* Dev\x1b[0m  En cours d’exécution   2\n' +
      'B 已停止  2\nC Wird ausgeführt 1\nD   実行中   2\nE  Beendet   2\n' +
      'F Stopping 2\nG Running 2\n',
  );
  assert.equal(rows[0].name, 'Dev');
  assert.deepEqual(
    rows.map((d) => d.state),
    ['running', 'stopped', 'running', 'running', 'stopped', 'other', 'running'],
  );
});

test('无发行版的引导输出与 WSL 组件故障、帮助文本分开处理', () => {
  assert.ok(
    isEmptyList('Windows Subsystem for Linux has no installed distributions.'),
  );
  assert.ok(isEmptyList('适用于 Linux 的 Windows 子系统没有已安装的分发。'));
  assert.ok(
    isEmptyList(
      '請使用 wsl.exe --list --online\n執行 wsl.exe --install <Distro>',
    ),
  );
  assert.ok(isEmptyList('https://aka.ms/wslstore'));
  assert.equal(
    isEmptyList('错误代码: Wsl/WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED'),
    false,
  );
  assert.equal(
    isEmptyList('--help\n--install\nwsl.exe --list --online'),
    false,
  );
});

test('在线列表略过说明和列标题，保留显示名及发行版标识符', () => {
  const rows = parseOnline(
    "The following is a list of valid distributions.\r\nInstall using 'wsl.exe --install <Distro>'.\r\n\r\n" +
      'NAME                            FRIENDLY NAME\r\n' +
      'Ubuntu-24.04                    Ubuntu 24.04 LTS\r\n' +
      'OracleLinux_8_10\tOracle Linux 8.10\r\n' +
      '* RLCPlus-9   Rocky Linux Plus 9 (CIQ)\r\n',
  );
  assert.deepEqual(rows, [
    { name: 'Ubuntu-24.04', label: 'Ubuntu 24.04 LTS' },
    { name: 'OracleLinux_8_10', label: 'Oracle Linux 8.10' },
    { name: 'RLCPlus-9', label: 'Rocky Linux Plus 9 (CIQ)' },
  ]);
  assert.deepEqual(parseOnline('无法下载列表。\n错误代码: Wsl/0x80072ee7'), []);
});

test('版本、带后缀内核、非零帮助中的字面选项和默认版本分别解析', () => {
  const text = 'WSL 版本: 3.0.5.0\n内核版本: 6.18.58.1-1\nWSLg 版本: 1.0.79';
  const status = '默认分发: demo\n默认版本：2\n当前计算机配置不支持 WSL1。';
  const help =
    '--manage <Distro>\n    --move <Location>\n--move\n--no-launch, -n\n--vhd-size <Size>\n--';
  assert.deepEqual(diagnostics(text, status, help), {
    version: '3.0.5.0',
    kernel: '6.18.58.1-1',
    status,
    versionText: text,
    defaultVersion: 2,
    capabilities: ['--manage', '--move', '--no-launch', '--vhd-size'],
  });
  assert.equal(diagnostics(text, status, help, 1).defaultVersion, 1);
});

test('旧版不支持 --version 时从状态读取内核，不把 Windows 或 WSLg 当作内核', () => {
  const result = diagnostics(
    'Invalid command line option: --version',
    'Default Version: 1\nKernel version: 5.10.16',
    '',
  );
  assert.equal(result.version, '');
  assert.equal(result.kernel, '5.10.16');
  assert.equal(result.defaultVersion, 1);
  assert.equal(
    diagnostics('WSL version: 2.5.1\nWSLg version: 1.0.7', '', '').kernel,
    '',
  );
  assert.equal(diagnostics('Windows version: 10.0.1.2', '', '').version, '');
});

test('只接受本机盘路径，拒绝 WSL 共享、设备路径、映射盘和 ADS', () => {
  const drives = ['C:\\', 'D:\\'];
  assert.equal(localPath('\\\\?\\C:\\开发 环境', drives), 'C:\\开发 环境');
  assert.equal(localPath('\\??\\d:\\dev', drives), 'd:\\dev');
  for (const path of [
    '\\\\wsl.localhost\\Demo',
    '\\\\wsl$\\Demo',
    '\\\\?\\UNC\\host\\share',
    '\\\\.\\C:\\x',
    'Z:\\network',
    'C:\\foo:stream',
    '/tmp',
    'C:relative',
    'C:\\bad\0name',
  ]) {
    assert.equal(localPath(path, drives), undefined, path);
  }
});

test('不存在的目录被视为不可用路径，而不是抛出系统错误', async () => {
  assert.equal(
    await localDirectory('C:\\definitely-not-an-existing-wsltool-dir', [
      'C:\\',
    ]),
    undefined,
  );
});
