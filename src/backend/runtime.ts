import { isIP } from 'node:net';
import type { RuntimeInfo } from '../shared';
import { checkedName } from './commands';
import { listDistros } from './discovery';
import { runWsl } from './process';

export function parseRuntime(
  user: string,
  ips: string,
  mem: string,
  df: string,
  uptime: string,
): RuntimeInfo {
  const kib = (raw?: string) =>
    raw && /^\d+$/.test(raw) ? Number(raw) * 1024 : undefined;
  const fs = df
    .trim()
    .split('\n')
    .at(-1)
    ?.match(/\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+\/$/);
  const seconds = parseFloat(uptime);
  return {
    user: user.trim().slice(0, 128) || undefined,
    addresses: ips
      .trim()
      .split(/\s+/)
      .filter((ip) => isIP(ip))
      .slice(0, 24),
    totalMemory: kib(mem.match(/^MemTotal:\s+(\d+)\s+kB/m)?.[1]),
    availableMemory: kib(mem.match(/^MemAvailable:\s+(\d+)\s+kB/m)?.[1]),
    diskSize: kib(fs?.[1]),
    diskUsed: kib(fs?.[2]),
    diskFree: kib(fs?.[3]),
    uptime: Number.isFinite(seconds) ? seconds : undefined,
  };
}

export async function runtime(input: unknown) {
  const name = checkedName(input);
  const distros = await listDistros();
  if (!distros.some((d) => d.name === name && d.state === 'running'))
    throw new Error('发行版未在运行，请先启动。');
  const read = async (...args: string[]) =>
    runWsl(['--distribution', name, '--cd', '/', '--exec', ...args], {
      timeout: 6000,
    })
      .then((result) => result.stdout)
      .catch(() => '');
  const [user, ips, mem, df, uptime] = await Promise.all([
    read('id', '-un'),
    read('hostname', '-I'),
    read('cat', '/proc/meminfo'),
    read('df', '-Pk', '/'),
    read('cat', '/proc/uptime'),
  ]);
  if (![user, ips, mem, df, uptime].some(Boolean))
    throw new Error(
      '未能从发行版读取运行信息。请在终端确认 Linux 环境是否已初始化。',
    );
  return parseRuntime(user, ips, mem, df, uptime);
}
