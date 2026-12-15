import { statfs } from 'node:fs/promises';
import os from 'node:os';
import type { HealthItem, HealthReport, Snapshot } from '../shared';
import { sizeInBytes } from '../config-fields';
import { ConfigStore } from './config';
import { discover } from './discovery';

export type HealthFacts = {
  totalMemory: number;
  cores: number;
  freeDisk?: { free: number; total: number };
  config?: { exists: boolean; backup: boolean; values: Record<string, string> };
  configError?: string;
};

function amount(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(
    bytes === 0 ? 0 : Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  return `${Number((bytes / 1024 ** i).toFixed(1))} ${units[i]}`;
}

/** Turn a read-only WSL snapshot into a short, prioritised health report. */
export function evaluateHealth(s: Snapshot, f: HealthFacts): HealthItem[] {
  const items: HealthItem[] = [];
  if (s.error) {
    items.push({
      id: 'wsl',
      level: 'error',
      title: '无法读取 WSL 状态',
      detail: s.error,
      hint: '请到「系统维护」查看详细诊断，必要时更新或安装 WSL。',
      page: 'system',
    });
  } else if (!s.version) {
    items.push({
      id: 'wsl',
      level: 'error',
      title: '未检测到可用的 WSL',
      detail: 'wsl.exe 没有返回版本信息。',
      hint: '请在「系统维护」中尝试安装 WSL 组件。',
      page: 'system',
    });
  } else {
    items.push({
      id: 'wsl',
      level: 'ok',
      title: `WSL ${s.version} 已就绪`,
      detail: `内核 ${s.kernel || '版本未知'}。`,
    });
  }

  if (s.version) {
    if (!s.kernel)
      items.push({
        id: 'kernel',
        level: 'warn',
        title: '没有读到 WSL 内核版本',
        detail: '版本输出中没有可识别的内核版本。',
        hint: '如果 WSL 能正常运行，可以忽略；否则请更新 WSL。',
      });
    if (s.defaultVersion === 1)
      items.push({
        id: 'default-version',
        level: 'warn',
        title: '默认安装版本仍是 WSL 1',
        detail: '新安装的发行版会使用较旧的 WSL 1。',
        hint: '可在「系统维护 → 默认安装版本」改为 WSL 2。',
        page: 'system',
      });
    else if (s.defaultVersion === 2)
      items.push({
        id: 'default-version',
        level: 'ok',
        title: '默认安装版本为 WSL 2',
        detail: '新安装的发行版会使用 WSL 2。',
      });
  }

  const distros = s.distros;
  if (!s.error) {
    if (!distros.length)
      items.push({
        id: 'distros',
        level: 'warn',
        title: '还没有安装任何发行版',
        detail: '可以从「添加发行版」选择 Microsoft 官方提供的发行版。',
        page: 'distros',
      });
    else {
      const running = distros.filter((d) => d.state === 'running').length;
      items.push({
        id: 'distros',
        level: 'ok',
        title: `已安装 ${distros.length} 个发行版`,
        detail: `其中 ${running} 个正在运行。`,
        page: 'distros',
      });
      if (!distros.some((d) => d.isDefault))
        items.push({
          id: 'default-distro',
          level: 'warn',
          title: '没有可用的默认发行版',
          detail: '当前没有发行版被标记为默认。',
          hint: '在发行版详情中把常用的一个「设为默认」。',
          page: 'distros',
        });
      const wsl1 = distros.filter((d) => d.version === 1).length;
      if (wsl1)
        items.push({
          id: 'wsl1',
          level: 'warn',
          title: `${wsl1} 个发行版仍在使用 WSL 1`,
          detail: 'WSL 1 的文件系统性能和兼容性都不如 WSL 2。',
          hint: '停止发行版后可在「更多操作」中转换为 WSL 2。',
          page: 'distros',
        });
      const other = distros.filter((d) => d.state === 'other').length;
      if (other)
        items.push({
          id: 'distro-state',
          level: 'warn',
          title: `${other} 个发行版正在转换状态`,
          detail: '请在 WSL 完成安装、卸载或切换后再操作。',
        });
      if (distros.some((d) => d.version === 2 && d.size === undefined))
        items.push({
          id: 'disk-size',
          level: 'info',
          title: '部分虚拟磁盘大小未知',
          detail: '可能是注册表信息受限，或磁盘不在本机固定磁盘上。',
        });
    }

    const memory = s.version ? f.config?.values.memory : undefined;
    if (
      memory &&
      Number.isFinite(sizeInBytes(memory)) &&
      sizeInBytes(memory) > f.totalMemory
    )
      items.push({
        id: 'memory-limit',
        level: 'warn',
        title: 'WSL 内存上限高于本机物理内存',
        detail: `配置为 ${memory}，本机物理内存为 ${amount(f.totalMemory)}。`,
        page: 'config',
      });
    if (s.version) {
      const processors = f.config?.values.processors;
      if (
        processors &&
        /^\d+$/.test(processors) &&
        Number(processors) > f.cores
      )
        items.push({
          id: 'cpu-limit',
          level: 'warn',
          title: 'WSL 逻辑处理器数超过本机核心数',
          detail: `配置为 ${processors}，本机有 ${f.cores} 个逻辑处理器。`,
          page: 'config',
        });
    }
  }

  if (f.freeDisk && f.freeDisk.total > 0) {
    const { free, total } = f.freeDisk;
    if (free < 1024 ** 3 || free / total < 0.05)
      items.push({
        id: 'disk-free',
        level: 'error',
        title: '系统盘可用空间不足',
        detail: `系统盘剩余 ${amount(free)} / ${amount(total)}。`,
        hint: '空间不足会影响 WSL 更新、虚拟磁盘扩容和备份。',
        page: 'storage',
      });
    else if (free < 10 * 1024 ** 3)
      items.push({
        id: 'disk-free',
        level: 'warn',
        title: '系统盘可用空间偏低',
        detail: `系统盘剩余 ${amount(free)} / ${amount(total)}。`,
        hint: '可考虑压缩虚拟磁盘或迁移到其他磁盘。',
        page: 'storage',
      });
    else
      items.push({
        id: 'disk-free',
        level: 'ok',
        title: '系统盘可用空间充足',
        detail: `剩余 ${amount(free)} / ${amount(total)}。`,
      });
  }

  if (f.configError)
    items.push({
      id: 'wslconfig',
      level: 'error',
      title: '全局配置无法读取',
      detail: f.configError,
      hint: '请检查 %USERPROFILE%\\.wslconfig 的编码和格式。',
      page: 'config',
    });
  else if (f.config?.exists) {
    items.push({
      id: 'wslconfig',
      level: 'ok',
      title: '已找到 .wslconfig 全局配置',
      detail: f.config.backup
        ? '上次修改前自动生成的备份仍然可用。'
        : '使用中的全局配置可正常读取。',
      page: 'config',
    });
  } else {
    items.push({
      id: 'wslconfig',
      level: 'info',
      title: '尚未创建 .wslconfig',
      detail: '当前使用 WSL 的默认全局设置。',
      page: 'config',
    });
    if (f.config?.backup)
      items.push({
        id: 'wslconfig-backup',
        level: 'warn',
        title: '发现 .wslconfig 备份但配置文件不存在',
        detail: '可在「WSL 配置」中打开页面并恢复上次备份。',
        page: 'config',
      });
  }
  return items;
}

export async function healthReport(): Promise<HealthReport> {
  let snapshot: Snapshot;
  try {
    snapshot = await discover();
  } catch (e) {
    snapshot = {
      distros: [],
      version: '',
      kernel: '',
      status: '',
      versionText: '',
      capabilities: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
  const facts: HealthFacts = {
    totalMemory: os.totalmem(),
    cores: os.cpus().length,
  };
  try {
    const fs = await statfs(os.homedir());
    facts.freeDisk = {
      free: Number(fs.bavail) * Number(fs.bsize),
      total: Number(fs.blocks) * Number(fs.bsize),
    };
  } catch {
    /* Disk space is an optional check. */
  }
  try {
    const state = await new ConfigStore(os.homedir()).read();
    facts.config = {
      exists: state.exists,
      backup: state.backup,
      values: state.values,
    };
  } catch (e) {
    facts.configError = e instanceof Error ? e.message : String(e);
  }
  return { at: Date.now(), items: evaluateHealth(snapshot, facts) };
}
