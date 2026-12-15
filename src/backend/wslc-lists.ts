import type { Resource, ResourceKind } from '../wslc';

type Row = Record<string, unknown>;

function field(row: Row, key: string): string {
  const value = row[key];
  if (value == null || value === '<none>' || value === 'N/A') return '';
  if (typeof value !== 'string') throw new Error();
  return value;
}

function imageReference(row: Row) {
  const repository = field(row, 'Repository');
  if (!repository) return '';
  const tag = field(row, 'Tag');
  // ImageService places TagOrDigest() in Tag, even without --digests.
  if (tag) return `${repository}${tag.includes(':') ? '@' : ':'}${tag}`;
  const digest = field(row, 'Digest');
  return digest ? `${repository}@${digest}` : repository;
}

function resource(kind: ResourceKind, raw: unknown): Resource {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error();
  const row = raw as Row;
  const id = field(row, 'ID') || field(row, 'Id');
  const created = field(row, 'CreatedAt');
  const status = field(row, 'Status');
  let name = '';
  let detail = '';
  let extra = '';
  let running = false;
  let displayStatus = status || created;
  switch (kind) {
    case 'container': {
      name = field(row, 'Names') || field(row, 'Name');
      const state = field(row, 'State');
      detail = field(row, 'Image');
      extra = field(row, 'Ports');
      displayStatus = status || state || created;
      running = state
        ? /^running$/i.test(state)
        : /^(up|running)\b/i.test(status);
      break;
    }
    case 'image': {
      name = imageReference(row);
      detail = field(row, 'Size');
      displayStatus = created || field(row, 'CreatedSince');
      const count = field(row, 'Containers');
      extra = count ? `容器数：${count}` : field(row, 'Digest');
      break;
    }
    case 'network':
    case 'volume':
      name = field(row, 'Name');
      detail = field(row, 'Driver');
      extra =
        (kind === 'volume' && field(row, 'Mountpoint')) || field(row, 'Scope');
      break;
  }
  const target = kind === 'container' ? id || name : name || id;
  if (!target.trim() || target.startsWith('-') || /\p{Cc}/u.test(target))
    throw new Error();
  return {
    kind,
    id,
    name,
    target,
    detail,
    status: displayStatus,
    running,
    extra,
  };
}

// WSLC 3.x PrintFormattedOutput writes one compact JSON object per line.
// Only pass stdout from a successful command: zero rows produce no output.
export function parseResources(kind: ResourceKind, text: string): Resource[] {
  const input = text.trim();
  if (!input) return [];
  let index = 0;
  try {
    const array = input.startsWith('[');
    const rows: unknown[] = array
      ? JSON.parse(input)
      : input.split(/\r?\n/).filter((line) => line.trim());
    return rows.map((value, i) => {
      index = i + 1;
      if (array) return resource(kind, value);
      if (typeof value !== 'string') throw new Error();
      return resource(kind, JSON.parse(value));
    });
  } catch {
    throw new Error(
      `无法解析 WSLC ${kind} 列表${index ? `第 ${index} 项` : ''}，请检查命令输出和 WSLC 版本。`,
    );
  }
}
