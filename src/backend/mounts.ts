import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { win32 } from 'node:path';
import type { DiskInfo } from '../shared';
import { wslPath } from './process';

// Win32_DiskDrive is the same source Microsoft's mount guide uses.
// This script is constant: no user input is interpolated into PowerShell.
const diskQuery = String.raw`
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  $items = @(Get-CimInstance Win32_DiskDrive | ForEach-Object {
    [pscustomobject]@{
      id = [string]$_.DeviceID
      model = [string]$_.Model
      size = [double]$_.Size
      interfaceType = [string]$_.InterfaceType
      partitions = [int]$_.Partitions
    }
  })
  ConvertTo-Json -Compress -InputObject $items
`;

export async function listDisks(): Promise<DiskInfo[]> {
  if (process.platform !== 'win32') return [];
  const exe = win32.join(
    win32.dirname(wslPath),
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  try {
    const { stdout } = await promisify(execFile)(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', diskQuery],
      { windowsHide: true, timeout: 10_000, maxBuffer: 1_048_576 },
    );
    const text = stdout.trim();
    if (!text) return [];
    const raw: unknown = JSON.parse(text);
    const rows = Array.isArray(raw) ? raw : [raw];
    return rows
      .map((item): DiskInfo | undefined => {
        if (!item || typeof item !== 'object') return undefined;
        const row = item as Record<string, unknown>;
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        if (!id.startsWith('\\\\.\\')) return undefined;
        const size = Number(row.size);
        return {
          id,
          model: typeof row.model === 'string' ? row.model : '',
          size: Number.isFinite(size) && size > 0 ? size : 0,
          interfaceType:
            typeof row.interfaceType === 'string' ? row.interfaceType : '',
          partitions: Number.isInteger(row.partitions)
            ? Number(row.partitions)
            : 0,
        };
      })
      .filter((row): row is DiskInfo => row !== undefined)
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    throw new Error(
      `无法读取物理磁盘列表：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
