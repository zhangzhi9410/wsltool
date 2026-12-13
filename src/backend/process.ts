import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

const root = process.env.SystemRoot || 'C:\\Windows';
const wow64 = process.arch === 'ia32' && process.env.PROCESSOR_ARCHITEW6432;
export const wslPath = win32.join(
  /^[a-z]:\\/i.test(root) ? root : 'C:\\Windows',
  wow64 ? 'Sysnative' : 'System32',
  'wsl.exe',
);

interface Options {
  timeout?: number;
  onOutput?: (text: string) => void;
  allowFailure?: boolean;
}

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

// Inbox wsl.exe writes BOM-less UTF-16LE, newer versions can emit UTF-8.
// Decide once per stream, not per chunk: a character can span two reads.
export function wslDecoder() {
  let prefix = Buffer.alloc(0);
  let decoder: TextDecoder | undefined;
  return (chunk?: Buffer): string => {
    const stream = !!chunk;
    if (!decoder) {
      if (chunk) prefix = Buffer.concat([prefix, chunk]);
      const wide = prefix.includes(0) || prefix[0] === 0xff;
      if (stream && prefix.length < 64 && !wide && !prefix.includes(10))
        return '';
      let encoding = wide ? 'utf-16le' : 'utf-8';
      if (!wide) {
        try {
          new TextDecoder('utf-8', { fatal: true }).decode(prefix, { stream });
        } catch {
          encoding = 'utf-16le';
        }
      }
      decoder = new TextDecoder(encoding);
      chunk = prefix;
      prefix = Buffer.alloc(0);
    }
    return decoder.decode(chunk, { stream }).replaceAll('\0', '');
  };
}

export async function runWsl(
  args: string[],
  { timeout = 30_000, onOutput, allowFailure = false }: Options = {},
): Promise<Result> {
  if (process.platform !== 'win32')
    throw new Error('仅支持 Windows 上的 WSL。');
  if (!args.length) throw new Error('未指定 WSL 命令。');
  return new Promise((resolve, reject) => {
    const child = spawn(wslPath, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WSL_UTF8: '1' },
    });
    const result: Result = { code: -1, stdout: '', stderr: '' };
    const timer =
      timeout > 0
        ? setTimeout(() => {
            child.kill();
            reject(new Error(`WSL 命令超时（${timeout / 1000} 秒）。`));
          }, timeout)
        : undefined;

    function fail(err: NodeJS.ErrnoException) {
      clearTimeout(timer);
      const detail =
        err.code === 'ENOENT'
          ? '找不到 wsl.exe，请检查 WSL 是否已安装。'
          : err.message;
      reject(new Error(`无法执行 WSL 命令：${detail}`));
    }
    child.once('error', fail);
    for (const key of ['stdout', 'stderr'] as const) {
      const decode = wslDecoder();
      const append = (chunk?: Buffer) => {
        const text = decode(chunk);
        if (!text) return;
        // Keep recent diagnostics even for very long, chatty operations.
        result[key] += text;
        if (result[key].length > 1_048_576)
          result[key] = result[key].slice(-524_288);
        try {
          onOutput?.(text);
        } catch {
          // A closed progress window must not interrupt an ongoing operation.
          onOutput = undefined;
        }
      };
      child[key].on('data', append).once('end', append).once('error', fail);
    }
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code === null) {
        reject(new Error(`WSL 命令意外终止（${signal ?? '未知原因'}）。`));
      } else if (code !== 0 && !allowFailure) {
        const detail = (result.stderr.trim() || result.stdout.trim()).slice(
          -3072,
        );
        reject(
          new Error(
            `WSL 命令失败（退出码 ${code}）${detail ? `：${detail}` : '。'}`,
          ),
        );
      } else {
        resolve({ ...result, code });
      }
    });
  });
}
