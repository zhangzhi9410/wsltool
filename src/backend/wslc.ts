import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { WslcConfigStore } from './wslc-config';
import { parseResources } from './wslc-lists';
import { exportSafely } from './files';
import {
  confirmationText,
  resourceKind,
  viewSchema,
  type ResourceKind,
  type WslcPicker,
  type WslcStatus,
  type WslcTask,
  type WslcView,
} from '../wslc';

// Do not resolve an executable from a project, build context or current directory.
export function wslcPath() {
  const program =
    process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files';
  const root = process.env.SystemRoot || 'C:\\Windows';
  const exe = [
    path.join(program, 'WSL', 'wslc.exe'),
    path.join(root, 'System32', 'wslc.exe'),
  ].find((p) => path.isAbsolute(p) && existsSync(p));
  if (!exe)
    throw new Error(
      '没有找到 wslc.exe。请在系统维护中将 WSL 更新至 2.9.3 或更高版本。',
    );
  return exe;
}

type Output = { stdout: string; stderr: string };
type Execute = (
  args: string[],
  options?: {
    onOutput?: (msg: string) => void;
    timeout?: number;
    privateOutput?: boolean;
  },
) => Promise<Output>;
const clean = (text: string) =>
  stripVTControlCharacters(text).replaceAll('\r\n', '\n').trim();
function explain(text: string) {
  const hints: string[] = [];
  if (
    /context deadline exceeded|i\/o timeout|no such host|connection refused|TLS handshake timeout/i.test(
      text,
    )
  )
    hints.push(
      '提示：无法连接镜像仓库。请检查网络、代理或 DNS，也可以先用 wslc image load 导入本地镜像。',
    );
  if (/settings\.yaml/i.test(text))
    hints.push('提示：可以到「WSL 容器 → 容器设置」查看并修复设置文件。');
  return hints.length ? `${text}\n${hints.join('\n')}` : text;
}
const execute: Execute = async (
  args,
  { onOutput, timeout = 30000, privateOutput = false } = {},
) => {
  const file = wslcPath();
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output: Output = { stdout: '', stderr: '' };
    const fail = (why: string) => {
      clearTimeout(timer);
      p.kill();
      reject(new Error(why));
    };
    const timer = setTimeout(
      () => fail('WSLC 操作超时，请刷新确认当前状态。'),
      timeout,
    );
    p.once('error', () => fail('无法启动 WSLC，请检查安装和权限。'));
    for (const key of ['stdout', 'stderr'] as const) {
      p[key].setEncoding('utf8');
      p[key].on('data', (chunk: string) => {
        if (privateOutput) return;
        output[key] += chunk;
        if (onOutput) {
          onOutput(stripVTControlCharacters(chunk));
          output[key] = output[key].slice(-8192);
        } else if (output[key].length > 8 * 1024 * 1024)
          fail('WSLC 输出超过 8 MiB，请用命令行查看。');
      });
      p[key].once('error', () => fail('读取 WSLC 输出失败。'));
    }
    p.once('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const why = privateOutput
          ? '请核对镜像、命令、端口与路径。含环境变量或构建内容的输出未记录。'
          : clean(output.stderr || output.stdout).slice(-1800);
        reject(
          new Error(
            `WSLC 命令失败（${code ?? '已中断'}）。${privateOutput ? why : explain(why)}`,
          ),
        );
      } else
        resolve({ stdout: clean(output.stdout), stderr: clean(output.stderr) });
    });
  });
};

export function listArgs(kind: ResourceKind) {
  const args = [kind, 'list', '--format', 'json'];
  if (kind !== 'volume') args.push('--no-trunc');
  if (kind === 'container') args.push('--all');
  return args;
}

export function viewArgs(req: WslcView) {
  switch (req.view) {
    case 'info':
      return ['system', 'info', '--format', 'json'];
    case 'logs':
      return ['container', 'logs', '--tail', '200', '--timestamps', req.target];
    case 'stats':
      return ['container', 'stats', '--format', 'json', req.target];
    case 'inspect':
      return [req.resource, 'inspect', req.target];
  }
}

type CommandTask = Exclude<WslcTask, { op: 'settings' | 'restoreSettings' }>;
export function taskArgs(t: CommandTask): string[] {
  switch (t.op) {
    case 'run': {
      const args = ['container', 'run', '--detach'];
      if (t.name) args.push('--name', t.name);
      if (t.network) args.push('--network', t.network);
      if (t.cpus) args.push('--cpus', String(t.cpus));
      if (t.memory) args.push('--memory', t.memory);
      if (t.removeOnExit) args.push('--rm');
      for (const p of t.publish)
        args.push('--publish', `${p.host}:${p.container}/${p.protocol}`);
      for (const variable of t.environment) args.push('--env', variable);
      if (t.mount)
        args.push(
          '--volume',
          `${t.mount.source}:${t.mount.dest}${t.mount.readOnly ? ':ro' : ''}`,
        );
      if (t.command[0]?.startsWith('-'))
        throw new Error('容器启动命令不能以短横线开头。');
      args.push(t.image, ...t.command);
      return args;
    }
    case 'start':
    case 'stop':
    case 'restart':
      return ['container', t.op, t.target];
    case 'shell':
      return ['container', 'exec', '--interactive', '--tty', t.target, t.shell];
    case 'pull':
      return ['image', 'pull', t.image];
    case 'tag':
      return ['image', 'tag', t.target, t.image];
    case 'build':
      return [
        'image',
        'build',
        '--progress',
        'plain',
        '--tag',
        t.image,
        ...(t.noCache ? ['--no-cache'] : []),
        t.folder,
      ];
    case 'load':
      return ['image', 'load', '--input', t.file];
    case 'import':
      return ['image', 'import', t.file, t.image];
    case 'save':
    case 'export':
      return [
        t.op === 'save' ? 'image' : 'container',
        t.op,
        '--output',
        t.file,
        t.target,
      ];
    case 'remove':
      return [t.resource, 'remove', t.target];
    case 'createVolume':
      return ['volume', 'create', t.name];
    case 'createNetwork':
      return [
        'network',
        'create',
        ...(t.internal ? ['--internal'] : []),
        t.name,
      ];
    case 'connect':
    case 'disconnect':
      return ['network', t.op, t.network, t.target];
    case 'terminate':
      return ['system', 'session', 'terminate'];
  }
}

export class Wslc {
  readonly settings: WslcConfigStore;
  private readonly files = new Map<string, WslcPicker>();
  constructor(
    private readonly invoke: Execute = execute,
    settings?: WslcConfigStore,
  ) {
    this.settings =
      settings ??
      new WslcConfigStore(
        path.join(
          process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'),
          'wslc',
        ),
      );
  }
  remember(kind: WslcPicker, value: string) {
    this.files.set(value, kind);
  }
  private async validatePath(kind: WslcPicker, file: string) {
    if (this.files.get(file) !== kind)
      throw new Error('请重新选择文件或目录。');
    const info = await lstat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (kind === 'tarOut') {
      if (info) throw new Error('目标文件已存在，请换一个文件名。');
      if (!/\.tar$/i.test(file)) throw new Error('请选择 .tar 文件。');
    } else if (kind === 'tarIn') {
      if (!info?.isFile() || !info.size)
        throw new Error('源文件为空或无法访问。');
    } else if (!info?.isDirectory())
      throw new Error('必须选择真实的本地文件夹。');
  }
  async status(): Promise<WslcStatus> {
    let version = '';
    try {
      version = (
        await this.invoke(['--version'], { timeout: 8000 })
      ).stdout.replace(/^wslc\s*/i, '');
      const sessions = await this.invoke(
        ['system', 'session', 'list', '--verbose'],
        { timeout: 10000 },
      );
      let warning: string | undefined;
      try {
        if ((await this.settings.read()).emptyFile)
          warning =
            '容器设置文件 settings.yaml 是空文件，wslc 会将其视为无效的 YAML。请到「容器设置」中点击修复。';
      } catch {
        /* The settings page reports its own read errors. */
      }
      return warning
        ? { version, sessions: sessions.stdout, warning }
        : { version, sessions: sessions.stdout };
    } catch (e) {
      return { version, sessions: '', error: (e as Error).message };
    }
  }
  async list(input: unknown) {
    const kind = resourceKind.parse(input);
    const result = await this.invoke(listArgs(kind));
    return parseResources(kind, result.stdout);
  }
  async repairSettings() {
    const state = await this.settings.read();
    if (!state.emptyFile)
      throw new Error('当前容器设置文件不是空文件，无需修复。');
    return this.settings.repairEmpty(state.revision);
  }
  async view(input: unknown) {
    const req = viewSchema.parse(input);
    const result = await this.invoke(viewArgs(req));
    if (req.view === 'logs')
      return (
        [result.stdout, result.stderr].filter(Boolean).join('\n') ||
        '暂无日志。'
      );
    if (!result.stdout) return result.stderr || '暂无数据。';
    try {
      return JSON.stringify(JSON.parse(result.stdout), null, 2);
    } catch {
      return result.stdout;
    }
  }
  async run(
    t: WslcTask,
    progress: (message: string) => void,
    terminal: (args: string[], exe: string) => Promise<void>,
  ) {
    if (t.op === 'settings' || t.op === 'restoreSettings') {
      if (t.op === 'settings') await this.settings.save(t.changes, t.revision);
      else await this.settings.restore(t.revision);
      return '容器配置已写入。资源设置将在新会话启动时生效。';
    }
    if (t.op === 'shell') {
      await terminal(taskArgs(t), wslcPath());
      return '已请求打开容器终端。';
    }
    if (t.op === 'remove') {
      const fresh = (await this.list(t.resource)).find(
        (row) => row.target === t.target && row.id === t.id,
      );
      if (!fresh || t.confirmation !== confirmationText(fresh))
        throw new Error('目标已变化或确认名称不符，请刷新后重试。');
      if (fresh.running) throw new Error('请先停止容器。');
    }
    if (t.op === 'build') await this.validatePath('context', t.folder);
    if (t.op === 'run' && t.mount?.source.includes('\\'))
      await this.validatePath('bind', t.mount.source);
    if (t.op === 'import' || t.op === 'load')
      await this.validatePath('tarIn', t.file);
    const invoke = async (task: CommandTask) => {
      await this.invoke(taskArgs(task), {
        onOutput: progress,
        timeout: 60 * 60 * 1000,
        privateOutput:
          t.op === 'build' ||
          (t.op === 'run' &&
            (t.environment.length > 0 || t.command.length > 0)),
      });
    };
    if (t.op === 'export' || t.op === 'save') {
      await this.validatePath('tarOut', t.file);
      await exportSafely(t.file, (staged) => invoke({ ...t, file: staged }));
      return `已导出至 ${t.file}`;
    }
    await invoke(t);
    return '操作已完成。';
  }
}
