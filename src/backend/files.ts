import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { link, lstat, mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Action } from '../shared';
import { localDirectory, registry } from './discovery';
import { wslPath } from './process';

export class Selections {
  private readonly picked = new Map<string, string>();
  remember(kind: 'folder' | 'archive' | 'output' | 'disk', path: string) {
    this.picked.set(kind, path);
  }
  private async local(dir: string) {
    if (
      process.platform === 'win32' &&
      !(await localDirectory(dir, (await registry()).drives))
    )
      throw new Error(
        '请选择本地磁盘上可访问的路径，不能使用映射盘或链接目录。',
      );
  }

  requirePicked(a: Action) {
    if ('folder' in a && a.folder && this.picked.get('folder') !== a.folder)
      throw new Error('请重新选择目标目录。');
    if (a.kind === 'import' && this.picked.get('archive') !== a.file)
      throw new Error('请重新选择备份文件。');
    if (a.kind === 'importInPlace' && this.picked.get('archive') !== a.file)
      throw new Error('请重新选择备份文件。');
    if (a.kind === 'export' && this.picked.get('output') !== a.file)
      throw new Error('请重新选择备份路径。');
    if (a.kind === 'mountDisk' && a.vhd && this.picked.get('disk') !== a.disk)
      throw new Error('请重新选择虚拟磁盘文件。');
  }

  async check(a: Action) {
    this.requirePicked(a);
    if ('folder' in a && a.folder) {
      await this.local(a.folder);
      const info = await lstat(a.folder);
      if (
        !info.isDirectory() ||
        info.isSymbolicLink() ||
        (await readdir(a.folder)).length
      )
        throw new Error('请选择本地磁盘上的空文件夹，避免覆盖已有数据。');
    }
    if (a.kind === 'import' || a.kind === 'importInPlace') {
      await this.local(dirname(a.file));
      const info = await lstat(a.file).catch(() => null);
      if (!info?.isFile() || !info.size)
        throw new Error('备份文件已移动、为空或无法访问。');
    }
    if (a.kind === 'export') {
      await this.local(dirname(a.file));
      const exists = await lstat(a.file).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
      if (exists)
        throw new Error('目标文件已存在，请换一个文件名。不会覆盖已有备份。');
    }
    if (a.kind === 'mountDisk' && a.vhd) {
      await this.local(dirname(a.disk));
      const info = await lstat(a.disk).catch(() => null);
      if (!info?.isFile() || !info.size)
        throw new Error('虚拟磁盘文件不存在或为空，请重新选择。');
    }
  }
}

// Staging is on the same volume. File.Move refuses to replace a racing writer.
export async function moveArchive(staged: string, target: string) {
  const powershell = join(
    dirname(wslPath),
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  await promisify(execFile)(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; [IO.File]::Move($env:DESK_STAGED, $env:DESK_TARGET)",
    ],
    {
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, DESK_STAGED: staged, DESK_TARGET: target },
    },
  );
}

// Never give WSL the destination: a failed export must not appear as a usable archive.
export async function exportSafely(
  target: string,
  write: (staged: string) => Promise<void>,
) {
  const dir = await mkdtemp(join(dirname(target), '.wsldesk-'));
  const staged = join(dir, basename(target));
  try {
    await write(staged);
    const info = await lstat(staged);
    if (!info.isFile() || !info.size)
      throw new Error('导出的文件为空，不能用作备份。');
    try {
      await link(staged, target);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') throw new Error('目标文件已存在，未覆盖。');
      if (
        process.platform !== 'win32' ||
        !['EPERM', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'EACCES', 'UNKNOWN'].includes(
          code || '',
        )
      )
        throw e;
      await moveArchive(staged, target);
    }
  } finally {
    await unlink(staged).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
