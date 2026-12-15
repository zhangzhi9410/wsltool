import { createHash } from 'node:crypto';
import { link, lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  fieldsFor,
  normalizedValue,
  validateConfigChanges,
  type ConfigScope,
  type ConfigState,
  type ConfigValues,
} from '../config-fields';

const maxBytes = 1024 * 1024;

async function load(path: string): Promise<Buffer | null> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) {
      throw new Error(`配置或备份必须是普通文件，不能是链接：${path}`);
    }
    if (info.size > maxBytes) throw new Error(`配置或备份超过 1 MB：${path}`);
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function decode(bytes: Buffer) {
  const marker = bytes.subarray(0, 2).toString('hex');
  const encoding =
    marker === 'fffe' ? 'utf-16le' : marker === 'feff' ? 'utf-16be' : 'utf-8';
  const bom =
    encoding !== 'utf-8' || bytes.subarray(0, 3).toString('hex') === 'efbbbf';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('无法无损读取配置，请使用 UTF-8 或带 BOM 的 UTF-16 编码。');
  }
  if (text.includes('\0')) throw new Error('配置含有空字节，请检查文件编码。');

  function encode(updated: string) {
    const data = Buffer.from(
      (bom ? '\ufeff' : '') + updated,
      encoding === 'utf-8' ? 'utf8' : 'utf16le',
    );
    return encoding === 'utf-16be' ? data.swap16() : data;
  }
  return { text, encode };
}

// WSL consumes double quotes and escapes before passing boot.command to /bin/sh.
function readValue(raw: string, semicolon: boolean) {
  const escapes: Record<string, string> = {
    n: '\n',
    t: '\t',
    b: '\b',
    '\\': '\\',
    '"': '"',
  };
  let quoted = false,
    value = '',
    end = 0,
    i = 0;
  for (; i < raw.length; i++) {
    const c = raw[i];
    if (!quoted && (c === '#' || (semicolon && c === ';'))) break;
    if (c === '"') quoted = !quoted;
    else if (c === '\\') {
      if (++i === raw.length)
        throw new Error('暂不支持编辑含反斜杠续行的 WSL 配置。');
      value += escapes[raw[i]] ?? '\\' + raw[i];
    } else value += c;
    if (quoted || !/[ \t]/.test(c)) end = value.length;
  }
  return {
    value: value.slice(0, end),
    comment: i < raw.length ? i : -1,
    quoted,
  };
}

// Retain complete lines, including mixed line endings. Only replace the value
// span of a managed key, never re-serialize unknown INI syntax or comments.
export function parse(text: string, scope: ConfigScope = 'global') {
  const fields = fieldsFor(scope);
  const keys = Object.keys(fields);
  const sections = new Set(keys.map((k) => fields[k].section));
  const nameOf = (key: string) =>
    scope === 'distro' ? key.slice(key.indexOf('.') + 1) : key;
  const byName = new Map(
    keys.map((k) => [`${fields[k].section}.${nameOf(k)}`.toLowerCase(), k]),
  );
  if (scope === 'global') {
    for (const key of [
      'networkingMode',
      'dnsTunneling',
      'firewall',
      'autoProxy',
    ])
      byName.set(`experimental.${key.toLowerCase()}`, key);
  }
  const serialize = (key: string, value: string) => {
    if (scope === 'global' && fields[key].kind === 'path')
      value = value.replaceAll('\\\\', '\\');
    const escaped = normalizedValue(fields[key], value).replace(
      /["\\]/g,
      '\\$&',
    );
    return key === 'automount.options' ||
      value.includes('#') ||
      value.trim() !== value
      ? `"${escaped}"`
      : escaped;
  };
  const values: ConfigValues = {};
  const lines: string[] = [];
  const sectionEnds = new Map<string, number>();
  const settings: {
    key: string;
    index: number;
    prefix: string;
    suffix: string;
    removed: string;
  }[] = [];
  let section = '';
  for (const [raw, line, ending] of text.matchAll(
    /([^\r\n]*)(\r\n|\r|\n|$)/g,
  )) {
    if (!raw) break;
    const index = lines.push(raw) - 1;
    const trimmed = line.trim();
    if (!trimmed || /^[#;]/.test(trimmed)) continue;
    if (trimmed.startsWith('[')) {
      section =
        /^\[([^\]]+)\]\s*(?:[#;].*)?$/
          .exec(trimmed)?.[1]
          .trim()
          .toLowerCase() ?? '';
    }
    if (sections.has(section)) sectionEnds.set(section, index + 1);
    const equals = line.indexOf('=');
    if (equals < 0) continue;
    const key = byName.get(
      `${section}.${line.slice(0, equals).trim().toLowerCase()}`,
    );
    // Unmanaged keys are never parsed: an unfinished escape in a foreign
    // line must not block reading or saving the managed settings.
    if (!key) continue;
    const rest = line.slice(equals + 1).replace(/^[ \t]+/, '');
    const start = line.length - rest.length;
    const freeText =
      fields[key].kind === 'path' ||
      ['boot.command', 'kernelCommandLine'].includes(key);
    const parsed = readValue(rest, !freeText);
    if (
      key === 'boot.command' &&
      (parsed.quoted || /[\r\n]/.test(parsed.value))
    )
      throw new Error('启动命令包含未闭合的双引号或换行，无法安全编辑。');
    const comment = parsed.comment < 0 ? -1 : start + parsed.comment;
    const content = comment < 0 ? line : line.slice(0, comment);
    let value = parsed.value;
    if (fields[key].kind === 'integer' && /^-?0[0-7]+$/.test(value))
      value = String(parseInt(value, 8));
    values[key] ??= value;
    const indent = line.slice(0, line.length - line.trimStart().length);
    settings.push({
      key,
      index,
      prefix: line.slice(0, start),
      suffix: line.slice(Math.max(start, content.trimEnd().length)) + ending,
      removed: comment < 0 ? '' : indent + line.slice(comment) + ending,
    });
  }

  function apply(changes: ConfigValues) {
    validateConfigChanges(changes, values, scope);
    const edited = lines.slice();
    // WSL reads the first occurrence. Change all duplicates together so that
    // deleting a key cannot accidentally re-enable an earlier definition.
    for (const { key, index, prefix, suffix, removed } of settings) {
      if (!Object.hasOwn(changes, key)) continue;
      const value = changes[key];
      if (value === '') edited[index] = removed;
      else if (value !== values[key])
        edited[index] = prefix + serialize(key, value) + suffix;
    }

    const eol =
      text.match(/\r\n|\r|\n/)?.[0] ?? (scope === 'distro' ? '\n' : '\r\n');
    const additions = new Map<string, string[]>();
    for (const key of keys) {
      if (
        !Object.hasOwn(changes, key) ||
        !changes[key] ||
        Object.hasOwn(values, key)
      )
        continue;
      const { section } = fields[key];
      const entries = additions.get(section) ?? [];
      entries.push(`${nameOf(key)}=${serialize(key, changes[key])}`);
      additions.set(section, entries);
    }
    for (const [name, entries] of additions) {
      const end = sectionEnds.get(name);
      if (end !== undefined) {
        const previous = edited[end - 1];
        const separator = previous && !/[\r\n]$/.test(previous) ? eol : '';
        edited[end - 1] += separator + entries.join(eol) + eol;
      } else {
        edited.push(`[${name}]${eol}${entries.join(eol)}${eol}`);
        const previous = edited[edited.length - 2];
        if (previous && !/[\r\n]$/.test(previous))
          edited[edited.length - 2] += eol;
      }
    }
    const result = edited.join('');
    return text && !/[\r\n]$/.test(text)
      ? result.replace(/(?:\r\n|\r|\n)$/, '')
      : result;
  }
  return { values, apply };
}

type Snapshot = {
  current: Buffer | null;
  backup: Buffer | null;
  revision: string;
};

function digest(bytes: Buffer | null) {
  return bytes === null
    ? 'missing'
    : createHash('sha256').update(bytes).digest('hex');
}

const staleMessage = '配置或备份已被修改，请刷新后再操作。';

export class ConfigStore {
  private readonly path: string;
  private readonly backupPath: string;

  constructor(directory: string) {
    this.path = join(directory, '.wslconfig');
    this.backupPath = `${this.path}.wsltool.bak`;
  }

  private async snapshot(): Promise<Snapshot> {
    const [current, backup] = await Promise.all([
      load(this.path),
      load(this.backupPath),
    ]);
    const revision = `${digest(current)}:${digest(backup)}`;
    return { current, backup, revision };
  }

  private async verified(revision: string) {
    const snapshot = await this.snapshot();
    if (snapshot.revision !== revision) throw new Error(staleMessage);
    return snapshot;
  }

  async read(): Promise<ConfigState> {
    const { current, backup, revision } = await this.snapshot();
    return {
      values: current ? parse(decode(current).text).values : {},
      path: this.path,
      exists: current !== null,
      backup: backup !== null,
      revision,
    };
  }

  async save(changes: ConfigValues, revision: string): Promise<ConfigState> {
    const before = await this.verified(revision);
    const document = decode(before.current ?? Buffer.alloc(0));
    const next = parse(document.text).apply(changes);
    if (next === document.text) return this.read();
    return this.commit(before, document.encode(next));
  }

  async restore(revision: string): Promise<ConfigState> {
    const before = await this.verified(revision);
    if (!before.backup) throw new Error('没有可恢复的配置备份。');
    parse(decode(before.backup).text);
    return this.commit(before, before.backup);
  }

  private async commit(before: Snapshot, next: Buffer): Promise<ConfigState> {
    if (next.length > maxBytes) throw new Error('写入后的配置不能超过 1 MB。');
    if (before.current?.equals(next)) return this.read();
    const staged = new Set<string>();
    const stage = async (path: string, data: Buffer) => {
      const file = await open(path, 'wx', 0o600).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
          throw new Error(
            `配置临时文件已存在，请稍后刷新重试。若问题持续，请检查 ${path}`,
            { cause: error },
          );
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

    // Exclusive creation of the same sibling also serializes other instances.
    const pending = `${this.path}.wsltool.tmp`;
    const previous = `${this.backupPath}.tmp`;
    try {
      await stage(pending, next);
      if (before.current) await stage(previous, before.current);
      await this.verified(before.revision);
      if (before.current) {
        await replace(previous, this.backupPath);
        try {
          if (!(await load(this.path))?.equals(before.current))
            throw new Error(staleMessage);
          await replace(pending, this.path);
        } catch (error) {
          // Roll back only our backup, never an external edit.
          if (!(await load(this.backupPath))?.equals(before.current))
            throw error;
          if (before.backup) {
            await stage(previous, before.backup);
            await replace(previous, this.backupPath);
          } else {
            await unlink(this.backupPath);
          }
          throw error;
        }
      } else {
        // link fails if an external editor created the file meanwhile.
        await link(pending, this.path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
          throw new Error(staleMessage, { cause: error });
        });
      }
    } finally {
      await Promise.all([...staged].map((path) => unlink(path)));
    }
    return this.read();
  }
}
