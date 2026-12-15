import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { actionLabels, type Activity } from '../shared';
import { ConfigStore } from './config';
import { DistroConfigStore } from './distro-config';
import {
  argumentsFor,
  parseAction,
  terminalArgumentLine,
  type CommandState,
} from './commands';
import {
  discover,
  invalidateRegistry,
  listDistros,
  registry,
} from './discovery';
import { exportSafely, Selections } from './files';
import { runWsl, wslPath } from './process';
import { Wslc } from './wslc';
import { taskLabel } from '../wslc';

async function terminal(args: string[], program = wslPath) {
  const wt = path.join(
    process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'),
    'Microsoft',
    'WindowsApps',
    'wt.exe',
  );
  // WindowsApps aliases can be executable even when existsSync returns false.
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(wt, ['-w', 'new', 'new-tab', program, ...args], {
        stdio: 'ignore',
      });
      const timer = setTimeout(() => {
        child.unref();
        resolve();
      }, 850);
      child.once('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`Windows Terminal 退出码 ${code}`));
      });
    });
    return;
  } catch {
    /* Terminal is unavailable; use the system console. */
  }
  // A detached console process with ignored stdio would not have an interactive terminal.
  const powershell = path.join(
    path.dirname(wslPath),
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const script =
    "$ErrorActionPreference = 'Stop'; Start-Process -WindowStyle Normal -FilePath $env:DESK_WSL -ArgumentList $env:DESK_ARGS";
  await promisify(execFile)(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 10000,
      env: {
        ...process.env,
        DESK_WSL: program,
        DESK_ARGS: terminalArgumentLine(args),
      },
    },
  );
}

async function start(name: string, s: CommandState) {
  // Keep a real Linux process alive. WSL can otherwise exit as soon as the CLI returns.
  const child = spawn(wslPath, argumentsFor({ kind: 'start', name }, s), {
    windowsHide: true,
    stdio: 'ignore',
  });
  let failed: Error | undefined;
  child.on('error', (err) => {
    failed = err;
  });
  child.unref();
  for (let i = 0; i < 35; i++) {
    await wait(i === 0 ? 500 : 800);
    if (failed) throw failed;
    if (child.exitCode !== null)
      throw new Error(
        '后台进程退出。请打开终端完成首次初始化，并确认发行版支持 sleep infinity。',
      );
    if (
      (await listDistros()).some(
        (d) => d.name === name && d.state === 'running',
      )
    )
      return;
  }
  throw new Error('未能确认运行状态。请刷新列表或通过终端检查启动信息。');
}

export class Service {
  readonly config = new ConfigStore(homedir());
  readonly selections = new Selections();
  readonly wslc = new Wslc();
  activity: Activity | null = null;
  private readonly reads = new Set<Promise<unknown>>();
  private longTaskSince?: number;
  private readonly notify: (a: Activity | null) => void;
  private readonly openFiles: (target: string) => Promise<string>;

  constructor(
    notify: (a: Activity | null) => void,
    openFiles: (target: string) => Promise<string>,
    private readonly run = runWsl,
  ) {
    this.notify = notify;
    this.openFiles = openFiles;
  }

  // The renderer may be gone by the time a background operation reports
  // progress. A broken listener must never leave activity stuck and lock the app.
  private report(activity: Activity | null) {
    try {
      this.notify(activity);
    } catch {
      /* The window was closed while the task was running. */
    }
  }

  get canLeaveTask() {
    return (
      this.longTaskSince !== undefined &&
      Date.now() - this.longTaskSince >= 120_000
    );
  }

  async readLinux<T>(read: () => Promise<T>): Promise<T> {
    if (this.activity) throw new Error('请等待当前任务完成。');
    const task = read();
    this.reads.add(task);
    try {
      return await task;
    } finally {
      this.reads.delete(task);
    }
  }

  async execute(input: unknown): Promise<string> {
    if (this.activity) throw new Error('请等待当前任务完成。');
    const a = parseAction(input);
    const name =
      a.kind === 'wslc' ? taskLabel(a.task) : 'name' in a ? a.name : undefined;
    const label = actionLabels[a.kind] + (name ? ` · ${name}` : '');
    this.activity = { label, since: Date.now(), output: '' };
    this.report(this.activity);
    let sent = 0;
    const onOutput = (text: string) => {
      if (!this.activity) return;
      this.activity.output = (this.activity.output + text).slice(-1024);
      if (Date.now() - sent > 120) {
        this.report(this.activity);
        sent = Date.now();
      }
    };
    try {
      await Promise.allSettled(this.reads);
      if (a.kind === 'save' || a.kind === 'restore') {
        if (a.kind === 'save') await this.config.save(a.changes, a.revision);
        else await this.config.restore(a.revision);
        return '配置已写入。关闭 WSL 后，在下次启动时生效。';
      }
      if (a.kind === 'saveDistro' || a.kind === 'restoreDistro') {
        const store = new DistroConfigStore(a.name);
        if (a.kind === 'saveDistro') await store.save(a.changes, a.revision);
        else await store.restore(a.revision);
        return `${a.name} 的配置已写入。完全停止该发行版后，在下次启动时生效。`;
      }
      if (a.kind === 'wslc') {
        this.longTaskSince = Date.now();
        return await this.wslc.run(a.task, onOutput, terminal);
      }
      this.selections.requirePicked(a);
      let s: CommandState;
      if (['setup', 'update', 'shutdown'].includes(a.kind)) {
        s = { distros: [], status: '', capabilities: [] };
      } else if (
        [
          'start',
          'stop',
          'restart',
          'terminal',
          'root',
          'files',
          'setDefault',
          'unregister',
        ].includes(a.kind)
      ) {
        s = { distros: await listDistros(), status: '', capabilities: [] };
      } else {
        const snapshot = await discover();
        if (snapshot.error) throw new Error(snapshot.error);
        s = snapshot;
      }
      await this.selections.check(a);
      if (a.kind === 'unregister') {
        const entry = (await registry(true)).entries.find(
          (r) => r.name === a.name,
        );
        if (entry?.id !== a.registrationId)
          throw new Error(
            '发行版注册信息已更改或无法核实，请刷新并重新确认注销。',
          );
      }
      const args = argumentsFor(a, s);
      if (a.kind === 'terminal' || a.kind === 'root') {
        await terminal(args);
        return '已请求打开终端。';
      }
      if (a.kind === 'files') {
        const failure = await this.openFiles(`\\\\wsl.localhost\\${a.name}\\`);
        if (failure) throw new Error(failure);
      } else if (a.kind === 'start') {
        if (!s.distros.some((x) => x.name === a.name && x.state === 'running'))
          await start(a.name, s);
      } else if (a.kind === 'export') {
        await exportSafely(a.file, async (file) => {
          this.longTaskSince = Date.now();
          await this.run(argumentsFor({ ...a, file }, s), {
            timeout: 0,
            onOutput,
          });
        });
      } else {
        const long = [
          'install',
          'setup',
          'update',
          'import',
          'move',
          'compact',
          'convert',
          'resize',
          'unregister',
          'sparse',
          'importInPlace',
          'mountDisk',
          'unmountDisk',
        ].includes(a.kind);
        if (long) this.longTaskSince = Date.now();
        await this.run(args, { timeout: long ? 0 : 30_000, onOutput });
        if (a.kind === 'restart') await start(a.name, s);
        if (a.kind === 'install') return '安装完成，请打开终端完成初始化。';
      }
      return `${actionLabels[a.kind]}成功`;
    } finally {
      this.longTaskSince = undefined;
      if (
        [
          'install',
          'import',
          'unregister',
          'move',
          'user',
          'convert',
          'setDefault',
          'sparse',
          'importInPlace',
        ].includes(a.kind)
      )
        invalidateRegistry();
      this.activity = null;
      this.report(null);
    }
  }
}
