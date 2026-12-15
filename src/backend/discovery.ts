import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { win32 } from 'node:path';
import { stripVTControlCharacters, promisify } from 'node:util';
import type { Snapshot, Distro, Online } from '../shared';
import { runWsl, wslPath } from './process';

type Registration = {
  name: string;
  id: string;
  path: string;
  vhd?: string;
  uid?: number;
  version?: number;
  isDefault: boolean;
  sparse?: boolean;
};
type Registry = {
  entries: Registration[];
  drives: string[];
  defaultVersion?: number;
};

// reg.exe uses the console code page, which may not represent the user's path.
// This script is constant: no registry values or user input become commands.
const queryRegistry = String.raw`
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  $root = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Lxss')
  $default = if ($root) { $root.GetValue('DefaultDistribution') }
  $version = if ($root) { $root.GetValue('DefaultVersion') }
  $entries = @(if ($root) { foreach ($id in $root.GetSubKeyNames()) {
    $k = $root.OpenSubKey($id)
    if ($k -and $k.GetValue('DistributionName')) {
      $sparse = $false
      try {
        $vhdName = $k.GetValue('VhdFileName'); if (-not $vhdName) { $vhdName = 'ext4.vhdx' }
        $sparse = [bool]([IO.File]::GetAttributes((Join-Path $k.GetValue('BasePath') $vhdName)) -band [IO.FileAttributes]::SparseFile)
      } catch {}
      @{
        id = $id.Trim('{}').ToLowerInvariant(); name = $k.GetValue('DistributionName'); path = $k.GetValue('BasePath')
        uid = $k.GetValue('DefaultUid'); version = $k.GetValue('Version')
        isDefault = ($default -eq $id); vhd = $k.GetValue('VhdFileName')
        sparse = $sparse
      }
    }
  } })
  $drives = @(foreach ($d in [IO.DriveInfo]::GetDrives()) {
    if ($d.DriveType -in 'Fixed','Removable') { $d.Name }
  })
  ConvertTo-Json -Compress -InputObject @{ entries=$entries; drives=$drives; defaultVersion=$version }
`;

async function readRegistry(): Promise<Registry> {
  if (process.platform === 'win32') {
    const exe = win32.join(
      win32.dirname(wslPath),
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    try {
      const { stdout } = await promisify(execFile)(
        exe,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', queryRegistry],
        { windowsHide: true, timeout: 4_000, maxBuffer: 1_048_576 },
      );
      if (stdout.trim()) return JSON.parse(stdout.trim());
    } catch {
      /* Registry details are optional, e.g. under application control. */
    }
  }
  return { entries: [], drives: [] };
}

let cached: { expires: number; value: Promise<Registry> } | undefined;
export function registry(refresh = false) {
  if (refresh || !cached || cached.expires < Date.now()) {
    cached = { expires: Date.now() + 30_000, value: readRegistry() };
  }
  return cached.value;
}

export function invalidateRegistry() {
  cached = undefined;
}

export function localPath(path: string, drives: string[]): string | undefined {
  if (typeof path !== 'string') return;
  const local = path.replace(/^(?:\\\\\?\\|\\\?\?\\)/, '');
  if (!/^[A-Za-z]:\\/.test(local) || /[\p{Cc}:*?"<>|/]/u.test(local.slice(3)))
    return;
  if (!drives.some((d) => d.toLowerCase() === local.slice(0, 3).toLowerCase()))
    return;
  return win32.normalize(local);
}

// Do not descend through a junction: it may lead to a network or WSL share.
export async function localDirectory(path: string, drives: string[]) {
  const location = localPath(path, drives);
  if (!location) return;
  let dir = location.slice(0, 3);
  for (const part of location.slice(3).split('\\').filter(Boolean)) {
    dir = win32.join(dir, part);
    try {
      if (!(await lstat(dir)).isDirectory()) return;
    } catch {
      // The path disappeared, or the user cannot read it. Treat it as invalid.
      return;
    }
  }
  return dir;
}

async function addMetadata(distro: Distro, reg: Registry): Promise<Distro> {
  const item = reg.entries.find((r) => r.name === distro.name);
  if (!item) return distro;
  distro.registrationId = item.id;
  if (typeof item.uid === 'number') distro.uid = item.uid >>> 0;
  if (typeof item.sparse === 'boolean') distro.sparse = item.sparse;
  const location = localPath(item.path, reg.drives);
  if (!location) return distro;
  distro.location = location;
  const file = item.vhd || 'ext4.vhdx';
  if (
    distro.version !== 2 ||
    typeof file !== 'string' ||
    !/^[^\\/:*?"<>|\p{Cc}]+\.vhdx?$/iu.test(file)
  )
    return distro;
  try {
    const dir = await localDirectory(location, reg.drives);
    if (!dir) return distro;
    const info = await lstat(win32.join(dir, file));
    if (info.isFile()) distro.size = info.size;
  } catch {
    /* The VHD may have been moved, locked, or removed. */
  }
  return distro;
}

function clean(text: string) {
  return stripVTControlCharacters(text)
    .replaceAll('\0', '')
    .replace(/\r+\n/g, '\n')
    .trim();
}

function stateOf(value: string): Distro['state'] {
  if (
    /^(running|运行中|正在运行|執行中|正在執行|実行中|실행 중|wird ausgeführt|läuft|en cours d[’']exécution|en ejecución|em execução|in esecuzione|выполняется|работает|uruchomiona)$/i.test(
      value,
    )
  )
    return 'running';
  if (
    /^(stopped|已停止|停止|停止中|중지됨|beendet|angehalten|arrêté|detenido|parado|arrestato|остановлен[ао]?|zatrzymana)$/i.test(
      value,
    )
  )
    return 'stopped';
  return 'other';
}

export function parseDistros(output: string): Distro[] {
  const rows: Distro[] = [];
  for (const raw of clean(output).split('\n')) {
    const line = raw.trim();
    // Columns are padded, and both names and translated states may contain spaces.
    const row = /^(\*?)\s*(\S.*?)\s+([12])$/.exec(line);
    if (!row) continue;
    const [, marker, fields, version] = row;
    const suffix = /^(.*\S)\s+(\S+)$/.exec(fields);
    const columns =
      suffix && stateOf(suffix[2]) !== 'other'
        ? suffix
        : (/^(.+?)(?: {2,}|\t+)\s*(\S.*)$/.exec(fields) ??
          /^(\S+)\s+(.+)$/.exec(fields));
    if (!columns) continue;
    rows.push({
      name: columns[1],
      state: stateOf(columns[2]),
      version: version === '1' ? 1 : 2,
      isDefault: marker === '*',
    });
  }
  return rows;
}

export function parseOnline(output: string): Online[] {
  const rows: Online[] = [];
  let header = false;
  for (const raw of clean(output).split('\n')) {
    const line = raw.trim();
    if (/^(?:NAME|名称|名稱|名前|NOM|NOMBRE|NOME|ИМЯ)\s+/i.test(line)) {
      header = true;
      continue;
    }
    const match = /^\*?\s*([A-Za-z0-9][\w.-]*)(\s+)(.+)$/.exec(line);
    if (!match || (!header && match[2] === ' ')) continue;
    rows.push({ name: match[1], label: match[3] });
  }
  return rows;
}

export async function listOnline(): Promise<Online[]> {
  const { stdout } = await runWsl(['--list', '--online'], { timeout: 25_000 });
  const rows = parseOnline(stdout);
  if (!rows.length)
    throw new Error(`未能读取在线发行版列表。${clean(stdout).slice(0, 512)}`);
  return rows;
}

export function isEmptyList(text: string) {
  return (
    /no (?:installed distributions|distributions (?:are )?installed)|(?:没有|沒有|尚未|未)(?:任何|已)?安[装裝](?:的)?(?: Linux )?(?:分发|发行版|發行版本?)|aka\.ms\/wslstore/i.test(
      text,
    ) ||
    (text.includes('--list --online') &&
      text.includes('--install') &&
      !text.includes('--help'))
  );
}

const probe = (args: string[]) =>
  runWsl(args, { timeout: 8_000, allowFailure: true });

async function installed(metadata: Promise<Registry>): Promise<Distro[]> {
  const { code, stdout, stderr } = await probe(['--list', '--verbose']);
  const output = clean(`${stdout}\n${stderr}`);
  if (isEmptyList(output) || (code === 0 && !output)) return [];
  let rows = code === 0 ? parseDistros(stdout) : [];
  let legacy = false;
  if (
    !rows.length &&
    /--help|--verbose|invalid command line option|无效的命令行选项/i.test(
      output,
    )
  ) {
    // Inbox versions predating --verbose can still report the names and running set.
    const quiet = await probe(['--list', '--quiet']);
    if (
      isEmptyList(`${quiet.stdout}\n${quiet.stderr}`) ||
      (quiet.code === 0 && !quiet.stdout.trim() && !quiet.stderr.trim())
    )
      return [];
    const reg = await metadata;
    if (quiet.code === 0) {
      legacy = true;
      for (const name of clean(quiet.stdout)
        .split('\n')
        .map((s) => s.trim())) {
        const entry = reg.entries.find((r) => r.name === name);
        if (entry)
          rows.push({
            name,
            state: 'other',
            version: entry.version === 2 ? 2 : 1,
            isDefault: entry.isDefault,
          });
      }
    }
  }
  if (!rows.length) {
    if (!code && /^NAME\s+STATE\s+VERSION$/i.test(output)) return [];
    throw new Error(
      `读取 WSL 发行版失败（退出码 ${code}）：${output.slice(0, 1024) || '未收到列表。'}`,
    );
  }
  if (rows.some((d) => d.state === 'other')) {
    const running = await probe(['--list', '--running', '--quiet']).catch(
      () => undefined,
    );
    if (running?.code === 0) {
      const active = new Set(
        clean(running.stdout)
          .split('\n')
          .map((s) => s.trim()),
      );
      for (const d of rows) {
        if (active.has(d.name)) d.state = 'running';
        else if (legacy) d.state = 'stopped';
      }
    }
  }
  const reg = await metadata;
  return Promise.all(rows.map((d) => addMetadata(d, reg)));
}

export async function listDistros(): Promise<Distro[]> {
  return installed(registry());
}

export function diagnostics(
  versionText: string,
  status: string,
  help: string,
  defaultVersion?: number,
) {
  const versions = versionText.split('\n');
  const index = versions.findIndex((line) =>
    /\bWSL\b.*[:：]\s*\d+\.\d+/i.test(line),
  );
  const number = /[:：]\s*(\d+(?:\.\d+)+[\w.+-]*)/;
  const version = versions[index]?.match(number)?.[1] ?? '';
  const kernelLine = [...versions, ...status.split('\n')].find(
    (line) =>
      /kernel|内核|內核|カーネル|ядра|noyau|커널|núcleo/i.test(line) &&
      number.test(line),
  );
  const next = index >= 0 ? versions[index + 1] : '';
  const kernel =
    (
      kernelLine ??
      (/WSLg|Windows|MSRDC|Direct3D|DXCore/i.test(next) ? '' : next)
    )?.match(number)?.[1] ?? '';
  const fallback = status.match(
    /^[^\n:：]*?(?:version|版本|バージョン|versión|versão|версия|버전)[^\n:：]*[:：]\s*([12])\s*$/im,
  )?.[1];
  const value = defaultVersion ?? Number(fallback);
  const capabilities = [
    ...new Set(help.match(/--[a-z0-9]+(?:-[a-z0-9]+)*/gi) ?? []),
  ];
  return {
    version,
    kernel,
    status,
    versionText,
    capabilities,
    defaultVersion: value === 1 || value === 2 ? (value as 1 | 2) : undefined,
  };
}

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

async function diagnosticText(flag: string) {
  try {
    const { stdout, stderr } = await probe([flag]);
    // --help prints useful text even with exit code 0xffffffff on modern WSL.
    return clean(`${stdout}\n${stderr}`);
  } catch (err) {
    return message(err);
  }
}

export async function discover(): Promise<Snapshot> {
  const metadata = registry(true);
  const [list, versionText, status, help, reg] = await Promise.all([
    installed(metadata).then(
      (distros) => ({ distros }),
      (err) => ({ distros: [], error: message(err) }),
    ),
    diagnosticText('--version'),
    diagnosticText('--status'),
    diagnosticText('--help'),
    metadata,
  ]);
  return {
    ...list,
    ...diagnostics(versionText, status, help, reg.defaultVersion),
  };
}
