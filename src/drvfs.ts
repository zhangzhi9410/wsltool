// These are sub-options of [automount] options, not separate INI keys.
export const drvFields = {
  uid: ['文件所有者 UID', '默认用户 UID'],
  gid: ['文件所属组 GID', '默认用户 GID'],
  umask: ['通用权限掩码', '022'],
  fmask: ['文件权限掩码', '000'],
  dmask: ['目录权限掩码', '000'],
  metadata: ['Linux 权限元数据', '关闭'],
  case: ['区分大小写', 'off'],
} as const;
export type DrvKey = keyof typeof drvFields;
const tokens = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const keyOf = (part: string) => part.split('=', 1)[0].trim().toLowerCase();

export function readDrv(value: string, k: DrvKey) {
  const part = tokens(value).findLast((t) => keyOf(t) === k);
  if (!part) return '';
  return part.includes('=') ? part.slice(part.indexOf('=') + 1).trim() : 'true';
}

export function updateDrv(value: string, k: DrvKey, next: string) {
  const parts = tokens(value);
  const pos = parts.findIndex((t) => keyOf(t) === k);
  const rest = parts.filter((t) => keyOf(t) !== k);
  if (next)
    rest.splice(
      pos < 0 ? rest.length : pos,
      0,
      k === 'metadata' ? 'metadata' : `${k}=${next}`,
    );
  return rest.join(',');
}
