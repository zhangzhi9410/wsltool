import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { ConfigState, ConfigValues } from '../config-fields';
import { checkedName } from './commands';
import { parse } from './config';
import { listDistros } from './discovery';
import { wslPath } from './process';

const limit = 1024 * 1024;
const stale = '发行版配置或备份已被修改，请刷新后再操作。';
const errors: Record<number, string> = {
  41: '发行版配置和备份必须是普通文件，不能是链接。',
  42: '发行版配置或备份超过 1 MiB。',
  43: stale,
  44: '无法创建临时目录，请检查 /etc 权限或是否有其他写入任务。',
  45: '写入数据校验失败，配置未替换。',
};

// Relative names are intentional. Production enters /etc before this script;
// tests run the identical transaction in a private temporary working directory.
const script = `
set -eu
export PATH=/usr/bin:/bin LC_ALL=C
umask 077
cfg=wsl.conf
bak=wsl.conf.wsltool.bak
tmp=.wsl.conf.wsltool.lock

size() {
  [ ! -L "$1" ] || exit 41
  if [ ! -e "$1" ]; then echo -1; return; fi
  [ -f "$1" ] && [ "$(stat -c %h "$1")" = 1 ] || exit 41
  n=$(stat -c %s "$1")
  [ "$n" -le 1048576 ] || exit 42
  echo "$n"
}
verify() {
  n=$(size "$1") || exit $?
  if [ "$n" = -1 ]; then
    [ "$2" = missing ]
  else
    sum=$(sha256sum < "$1") || exit 45
    [ "\${sum%% *}" = "$2" ]
  fi
}
cleanup() {
  trap '' HUP INT TERM
  # A signal can arrive after either rename, before the shell records success.
  if [ "$publishing" = 1 ] && ! (verify "$cfg" "$3"); then
    if (verify "$bak" "$1"); then
      if [ "$2" = missing ]; then rm "$bak"; else mv -fT "$tmp/old-backup" "$bak"; fi
    elif ! (verify "$bak" "$2"); then
      exit 43
    fi
  fi
  rm -f "$tmp/next" "$tmp/previous" "$tmp/old-backup"
  rmdir "$tmp"
}
if [ "$#" = 3 ]; then
  mkdir "$tmp" || exit 44
  publishing=0
  trap 'cleanup "$@"' EXIT
  trap 'exit 1' HUP INT TERM
  verify "$cfg" "$1" && verify "$bak" "$2" || exit 43
  if [ "$1" != missing ]; then
    cp -p "$cfg" "$tmp/previous"
    cp -p "$cfg" "$tmp/next"
  elif [ "$2" = "$3" ]; then
    cp -p "$bak" "$tmp/next"
  fi
  cat > "$tmp/next"
  verify "$tmp/next" "$3" || exit 45
  verify "$cfg" "$1" && verify "$bak" "$2" || exit 43
  if [ "$1" = missing ]; then
    if [ "$2" != "$3" ]; then chmod 644 "$tmp/next"; fi
    ln -T "$tmp/next" "$cfg" || exit 43
    rm "$tmp/next"
  else
    verify "$tmp/previous" "$1" || exit 43
    if [ "$2" != missing ]; then
      cp -p "$bak" "$tmp/old-backup"
      verify "$tmp/old-backup" "$2" || exit 43
    fi
    verify "$bak" "$2" || exit 43
    publishing=1
    mv -fT "$tmp/previous" "$bak"
    verify "$cfg" "$1" || exit 43
    mv -fT "$tmp/next" "$cfg" || exit 43
    publishing=0
  fi
fi
a=$(size "$cfg")
b=$(size "$bak")
printf 'WSLDESK %s %s\\n' "$a" "$b"
if [ "$a" != -1 ]; then cat "$cfg"; fi
if [ "$b" != -1 ]; then cat "$bak"; fi
`;

interface Transport {
  list(): Promise<{ name: string; state: string }[]>;
  launch(
    name: string,
    body: string,
    hashes: string[],
  ): ChildProcessWithoutNullStreams;
}

const linux: Transport = {
  list: listDistros,
  launch: (name, body, hashes) =>
    spawn(
      wslPath,
      [
        '--distribution',
        name,
        '--user',
        'root',
        '--cd',
        '/',
        '--exec',
        '/bin/sh',
        '-c',
        'cd /etc || exit 1\n' + body,
        'wsl-config',
        ...hashes,
      ],
      { windowsHide: true, shell: false },
    ),
};

function digest(data: Buffer | null) {
  return data === null
    ? 'missing'
    : createHash('sha256').update(data).digest('hex');
}

function decode(bytes: Buffer) {
  if (bytes.includes(0)) throw new Error('发行版配置含空字节，无法安全编辑。');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('发行版配置不是有效的 UTF-8，无法无损编辑。');
  }
}

function unpack(data: Buffer) {
  const end = data.indexOf(10);
  const header =
    end > 0 && end < 40
      ? /^WSLDESK (-1|\d+) (-1|\d+)$/.exec(data.toString('utf8', 0, end))
      : null;
  const a = Number(header?.[1]),
    b = Number(header?.[2]);
  const split = end + 1 + Math.max(a, 0);
  if (
    !header ||
    a > limit ||
    b > limit ||
    split + Math.max(b, 0) !== data.length
  )
    throw new Error('读取发行版配置时收到不完整的数据。');
  const current = a === -1 ? null : data.subarray(end + 1, split);
  const backup = b === -1 ? null : data.subarray(split);
  const revision = `${digest(current)}:${digest(backup)}`;
  return { current, backup, revision };
}

type Snapshot = ReturnType<typeof unpack>;
function state({ current, backup, revision }: Snapshot): ConfigState {
  return {
    path: '/etc/wsl.conf',
    exists: current !== null,
    backup: backup !== null,
    revision,
    values: current ? parse(decode(current), 'distro').values : {},
  };
}

export class DistroConfigStore {
  constructor(
    private readonly name: string,
    private readonly transport: Transport = linux,
  ) {}

  private async transaction(
    before?: Snapshot,
    next?: Buffer,
  ): Promise<Snapshot> {
    const name = checkedName(this.name);
    if (
      !(await this.transport.list()).some(
        (d) => d.name === name && d.state === 'running',
      )
    )
      throw new Error('发行版不存在或未在运行，请先启动后再操作。');
    const hashes =
      before && next
        ? [digest(before.current), digest(before.backup), digest(next)]
        : [];
    return new Promise((resolve, reject) => {
      const child = this.transport.launch(name, script, hashes);
      const chunks: Buffer[] = [];
      let length = 0;
      const fail = (
        text = '无法访问发行版配置。请检查 /etc 权限和发行版中的基本命令。',
      ) => {
        clearTimeout(timer);
        child.kill();
        reject(new Error(text));
      };
      const timer = setTimeout(
        () => fail('访问发行版配置超时，请刷新后确认状态。'),
        20000,
      );
      child.once('error', () => fail());
      // Never forward stderr, raw config bytes, or a child process error to logs.
      child.stderr.resume();
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 2 * limit + 40) fail(errors[42]);
        else chunks.push(chunk);
      });
      child.stdout.once('error', () => fail());
      child.stderr.once('error', () => fail());
      child.stdin.once('error', () => {
        /* A rejected commit may close stdin early. */
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code !== 0)
          return reject(
            new Error(
              errors[code ?? -1] ??
                '访问发行版配置失败，请检查 /etc 权限和发行版中的基本命令。',
            ),
          );
        try {
          resolve(unpack(Buffer.concat(chunks)));
        } catch (error) {
          reject(error);
        }
      });
      child.stdin.end(next);
    });
  }

  async read(): Promise<ConfigState> {
    return state(await this.transaction());
  }

  private async verified(revision: string) {
    const snap = await this.transaction();
    if (snap.revision !== revision) throw new Error(stale);
    return snap;
  }

  async save(changes: ConfigValues, revision: string): Promise<ConfigState> {
    const snap = await this.verified(revision);
    const bytes = snap.current ?? Buffer.alloc(0);
    const text = decode(bytes);
    const changed = parse(text, 'distro').apply(changes);
    if (changed === text) return state(snap);
    const bom = bytes.subarray(0, 3).toString('hex') === 'efbbbf';
    const next = Buffer.from((bom ? '\ufeff' : '') + changed);
    if (next.length > limit) throw new Error(errors[42]);
    return state(await this.transaction(snap, next));
  }

  async restore(revision: string): Promise<ConfigState> {
    const snap = await this.verified(revision);
    if (!snap.backup) throw new Error('没有可恢复的发行版配置备份。');
    parse(decode(snap.backup), 'distro');
    if (snap.current?.equals(snap.backup)) return state(snap);
    return state(await this.transaction(snap, snap.backup));
  }
}
