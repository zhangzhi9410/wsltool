import { createHash } from 'node:crypto';
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { isMap, isScalar, parseDocument, stringify } from 'yaml';
import type { ConfigState, ConfigValues } from '../config-fields';
import { validateWslc, WSLC_FIELDS } from '../wslc-fields';

const maxBytes = 1024 * 1024;
const stale = '容器配置或备份已被修改，请刷新后再操作。';
const tooLarge = '容器配置或备份超过 1 MiB。';
const digest = (bytes: Buffer | null) =>
  bytes === null ? 'missing' : createHash('sha256').update(bytes).digest('hex');

async function load(path: string): Promise<Buffer | null> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1)
      throw new Error('容器配置和备份必须是普通文件，不能是链接。');
    if (stat.size > maxBytes) throw new Error(tooLarge);
    return await readFile(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

function parse(bytes: Buffer | null) {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes ?? undefined);
  } catch {
    throw new Error('容器配置文件必须使用 UTF-8 编码。');
  }
  if (text.includes('\0')) throw new Error('容器配置包含空字节。');
  const doc = parseDocument(text, { intAsBigInt: true });
  const issue = doc.errors[0] ?? doc.warnings[0];
  if (issue)
    throw new Error(
      `YAML 格式错误（第 ${issue.linePos?.[0]?.line ?? 1} 行），请检查容器配置。`,
    );
  if (doc.contents && !isMap(doc.contents))
    throw new Error('容器 YAML 顶层必须是映射。');
  const session = doc.get('session', true);
  const emptySession = isScalar(session) && session.value === null;
  if (session !== undefined && !emptySession && !isMap(session))
    throw new Error('容器 YAML 的 session 必须是映射。');
  if (isMap(session) && session.anchor)
    throw new Error('请先移除 session 的 YAML 锚点，以免更改其他引用。');
  const values: ConfigValues = {};
  for (const key of Object.keys(WSLC_FIELDS)) {
    const node = doc.getIn(key.split('.'), true);
    if (node === undefined) continue;
    if (!isScalar(node) || node.anchor || node.tag)
      throw new Error(`${key} 需要独立的 YAML 标量值。`);
    if (node.value != null && node.value !== 'default')
      values[key] = String(node.value);
  }

  function edit(changes: ConfigValues) {
    validateWslc(changes);
    // Replace just the scalar spans for ordinary in-place edits. Fall back to
    // YAML's comment-preserving document API for structural changes.
    const patches: { start: number; end: number; value: string }[] = [];
    let structural = false;
    for (const [key, input] of Object.entries(changes)) {
      const raw = input === 'default' ? '' : input;
      if (raw === (values[key] ?? '')) continue;
      const path = key.split('.');
      if (
        path.length === 2 &&
        emptySession &&
        doc.get('session', true) === session
      ) {
        const map = doc.createNode({});
        map.commentBefore = [session.commentBefore, session.comment]
          .filter(Boolean)
          .join('\n');
        doc.set('session', map);
      }
      const field = WSLC_FIELDS[key];
      const value = !raw
        ? 'default'
        : field.kind === 'integer'
          ? Number(raw)
          : field.kind === 'size' && /^\d+$/.test(raw)
            ? BigInt(raw)
            : raw;
      const old = doc.getIn(path, true);
      if (
        isScalar(old) &&
        old.range &&
        old.range[0] < old.range[1] &&
        !old.type?.startsWith('BLOCK') &&
        !(isMap(session) && session.flow) &&
        !(isMap(doc.contents) && doc.contents.flow)
      ) {
        patches.push({
          start: old.range[0],
          end: old.range[1],
          value: stringify(value, { lineWidth: 0 }).trimEnd(),
        });
      } else structural = true;
      doc.setIn(path, value);
    }
    if (!structural && !patches.length) return null;
    let output = text;
    if (structural) {
      output = doc.toString({ lineWidth: 0 });
      if (text && !text.endsWith('\n')) output = output.replace(/\n$/, '');
      if (text.match(/\r?\n/)?.[0] === '\r\n')
        output = output.replaceAll('\n', '\r\n');
    } else {
      for (const p of patches.sort((a, b) => b.start - a.start))
        output = output.slice(0, p.start) + p.value + output.slice(p.end);
    }
    const bom = bytes?.subarray(0, 3).toString('hex') === 'efbbbf';
    return Buffer.from((bom ? '\ufeff' : '') + output, 'utf8');
  }
  return { values, edit };
}

type Snapshot = {
  current: Buffer | null;
  backup: Buffer | null;
  revision: string;
};

export class WslcConfigStore {
  private readonly path: string;
  private readonly backupPath: string;
  constructor(private readonly directory: string) {
    this.path = join(directory, 'settings.yaml');
    this.backupPath = `${this.path}.wsltool.bak`;
  }
  private async snapshot(expected?: string): Promise<Snapshot> {
    const [current, backup] = await Promise.all([
      load(this.path),
      load(this.backupPath),
    ]);
    const revision = `${digest(current)}:${digest(backup)}`;
    if (expected !== undefined && expected !== revision) throw new Error(stale);
    return { current, backup, revision };
  }
  async read(): Promise<ConfigState> {
    const { current, backup, revision } = await this.snapshot();
    return {
      values: parse(current).values,
      path: this.path,
      revision,
      exists: current !== null,
      backup: backup !== null,
      emptyFile: current !== null && current.length === 0,
    };
  }
  async repairEmpty(revision: string): Promise<ConfigState> {
    const before = await this.snapshot(revision);
    if (before.current === null || before.current.length !== 0)
      throw new Error('当前容器设置文件不是空文件，无需修复。');
    return this.commit(
      before,
      Buffer.from('# WSL container settings\n{}\n', 'utf8'),
    );
  }
  async save(changes: ConfigValues, revision: string): Promise<ConfigState> {
    if (!revision) throw new Error(stale);
    const before = await this.snapshot(revision);
    const next = parse(before.current).edit(changes);
    if (!next) return this.read();
    return this.commit(before, next);
  }
  async restore(revision: string): Promise<ConfigState> {
    if (!revision) throw new Error(stale);
    const before = await this.snapshot(revision);
    if (!before.backup) throw new Error('没有可恢复的容器配置备份。');
    parse(before.current);
    return this.commit(before, before.backup);
  }
  private async commit(before: Snapshot, next: Buffer): Promise<ConfigState> {
    if (next.length > maxBytes) throw new Error(tooLarge);
    parse(next);
    if (before.current?.equals(next)) return this.read();
    await mkdir(this.directory, { recursive: true });
    const pending = `${this.path}.wsltool.tmp`;
    const previous = `${this.backupPath}.tmp`;
    const staged = new Set<string>();
    const stage = async (path: string, data: Buffer) => {
      const file = await open(path, 'wx', 0o600).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
          throw new Error('容器配置临时文件已存在，请检查是否正在保存。');
        },
      );
      staged.add(path);
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
    };
    const replace = async (from: string, to: string) => {
      await rename(from, to);
      staged.delete(from);
    };
    // Never replace a usable backup with a zero-byte settings file.
    const keepBackup = before.current?.length === 0 && !!before.backup?.length;
    try {
      await stage(pending, next);
      if (before.current && !keepBackup) await stage(previous, before.current);
      await this.snapshot(before.revision);
      if (keepBackup) {
        await replace(pending, this.path);
      } else if (before.current) {
        await replace(previous, this.backupPath);
        try {
          if (!(await load(this.path))?.equals(before.current))
            throw new Error(stale);
          await replace(pending, this.path);
        } catch (e) {
          if ((await load(this.backupPath))?.equals(before.current)) {
            if (before.backup) {
              await stage(previous, before.backup);
              await replace(previous, this.backupPath);
            } else await unlink(this.backupPath);
          }
          throw e;
        }
      } else {
        await link(pending, this.path).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'EEXIST') throw new Error(stale);
          throw e;
        });
      }
    } finally {
      await Promise.all([...staged].map((path) => unlink(path)));
    }
    return this.read();
  }
}
