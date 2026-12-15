import { z } from 'zod';
import { supportsWsl1, type Action, type Snapshot } from '../shared';
import { taskSchema } from '../wslc';

const distro = z
  .string()
  .min(1)
  .max(256)
  .regex(/^(?![-. ])[\p{L}\p{N}_. -]+$/u);
export function checkedName(input: unknown) {
  const result = distro.safeParse(input);
  if (!result.success) throw new Error('无效的发行版名称。');
  return result.data;
}
const newName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/)
  .refine((v) => !v.endsWith('.'));
const version = z.union([z.literal(1), z.literal(2)]);
const file = z
  .string()
  .max(32767)
  .regex(/^[A-Za-z]:\\[^\p{Cc}:*?"<>|/]+$/u);
export const format = z.enum(['tar', 'tar.gz', 'tar.xz', 'vhdx']);
export const picker = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('folder') }),
  z.object({ kind: z.literal('archive') }),
  z.object({ kind: z.literal('disk') }),
  z.object({ kind: z.literal('output'), name: distro, format }),
]);
const diskPath = z
  .string()
  .min(1)
  .max(32767)
  .refine(
    (v) =>
      /^\\\\\.\\[A-Za-z0-9_.-]+$/.test(v) ||
      /^[A-Za-z]:\\[^\p{Cc}:*?"<>|/]+$/u.test(v),
  );
const action = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum([
      'start',
      'stop',
      'restart',
      'terminal',
      'root',
      'files',
      'setDefault',
      'compact',
    ]),
    name: distro,
  }),
  z.object({ kind: z.literal('convert'), name: distro, version }),
  z.object({
    kind: z.literal('user'),
    name: distro,
    user: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/),
  }),
  z.object({ kind: z.literal('move'), name: distro, folder: file }),
  z.object({
    kind: z.literal('resize'),
    name: distro,
    gb: z.number().int().min(1).max(65536),
  }),
  z.object({
    kind: z.literal('unregister'),
    name: distro,
    confirmation: distro,
    registrationId: z.guid(),
  }),
  z.object({
    kind: z.literal('install'),
    name: newName,
    alias: newName.optional(),
    web: z.boolean(),
    folder: file.optional(),
    version: version.optional(),
    vhdSize: z
      .string()
      .regex(/^[1-9]\d{0,8}(?:GB|MB|TB)$/i)
      .optional(),
    fixedVhd: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('import'),
    name: newName,
    version,
    file,
    folder: file,
  }),
  z.object({ kind: z.literal('export'), name: distro, file, format }),
  z.object({ kind: z.literal('defaultVersion'), version }),
  z.object({ kind: z.enum(['shutdown', 'update', 'setup']) }),
  z.object({
    kind: z.literal('save'),
    changes: z.record(z.string(), z.string()),
    revision: z.string(),
  }),
  z.object({ kind: z.literal('restore'), revision: z.string() }),
  z.object({
    kind: z.literal('saveDistro'),
    name: distro,
    changes: z.record(z.string(), z.string()),
    revision: z.string().min(1),
    rootConfirmed: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('restoreDistro'),
    name: distro,
    revision: z.string().min(1),
    rootConfirmed: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('sparse'),
    name: distro,
    sparse: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('importInPlace'), name: newName, file }),
  z.strictObject({
    kind: z.literal('mountDisk'),
    disk: diskPath,
    vhd: z.boolean(),
    bare: z.boolean(),
    mountName: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
      .optional(),
    type: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
      .optional(),
    options: z
      .string()
      .max(1024)
      .regex(/^[^\p{Cc}]+$/u)
      .optional(),
    partition: z.number().int().min(1).max(128).optional(),
  }),
  z.strictObject({ kind: z.literal('unmountDisk'), disk: diskPath.optional() }),
  z.strictObject({ kind: z.literal('wslc'), task: taskSchema }),
]);

export function parseAction(raw: unknown): Action {
  const r = action.safeParse(raw);
  if (!r.success)
    throw new Error('操作参数无效。请检查名称、数值范围及本地磁盘路径。');
  if (r.data.kind === 'unregister' && r.data.confirmation !== r.data.name)
    throw new Error('输入的名称不匹配，已取消注销。');
  if (
    r.data.kind === 'wslc' &&
    r.data.task.op === 'remove' &&
    r.data.task.target !== r.data.task.confirmation
  )
    throw new Error('删除确认不匹配。');
  if (
    (r.data.kind === 'restoreDistro' ||
      (r.data.kind === 'saveDistro' && r.data.changes['boot.command'])) &&
    !r.data.rootConfirmed
  )
    throw new Error('请确认启动命令可能以 root 身份执行。');
  return r.data;
}

export function terminalArgumentLine(args: string[]) {
  // WSL treats a quoted "--distribution" as a Linux command, not an option.
  return args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ');
}

export type CommandState = Pick<
  Snapshot,
  'distros' | 'status' | 'capabilities'
>;
export function argumentsFor(a: Action, s: CommandState): string[] {
  const d = 'name' in a ? s.distros.find((x) => x.name === a.name) : undefined;
  if (
    'name' in a &&
    a.kind !== 'install' &&
    a.kind !== 'import' &&
    a.kind !== 'importInPlace' &&
    !d
  )
    throw new Error('发行版已不存在，请刷新后重试。');
  if (
    a.kind === 'install' ||
    a.kind === 'import' ||
    a.kind === 'importInPlace'
  ) {
    const name = (a.kind === 'install' && a.alias) || a.name;
    if (s.distros.some((x) => x.name.toLowerCase() === name.toLowerCase()))
      throw new Error('此名称已被使用，请更换发行版名称。');
  }
  if ('version' in a && a.version === 1 && !supportsWsl1(s.status))
    throw new Error('此系统尚未启用 WSL 1，请先在 Windows 功能中启用。');
  if (
    [
      'convert',
      'compact',
      'move',
      'resize',
      'user',
      'export',
      'unregister',
      'sparse',
    ].includes(a.kind) &&
    d?.state !== 'stopped'
  )
    throw new Error('请先停止此发行版，再执行操作。');
  if (
    ['compact', 'resize', 'move', 'sparse'].includes(a.kind) &&
    d?.version !== 2
  )
    throw new Error('此操作仅适用于 WSL 2。');
  const feature = (flag: string) => {
    if (!s.capabilities.includes(flag))
      throw new Error(`当前 WSL 不支持 ${flag}，请先更新 WSL。`);
    return flag;
  };
  switch (a.kind) {
    case 'setup':
      return ['--install', '--no-distribution'];
    case 'update':
      return ['--update'];
    case 'shutdown':
      return ['--shutdown'];
    case 'stop':
    case 'restart':
      return ['--terminate', a.name];
    case 'start':
      return [
        '--distribution',
        a.name,
        '--cd',
        '~',
        '--exec',
        'sleep',
        'infinity',
      ];
    case 'root':
    case 'terminal':
      return [
        '--distribution',
        a.name,
        '--cd',
        '~',
        ...(a.kind === 'root' ? ['--user', 'root'] : []),
      ];
    case 'setDefault':
      return ['--set-default', a.name];
    case 'defaultVersion':
      return ['--set-default-version', String(a.version)];
    case 'convert':
      return [feature('--set-version'), a.name, String(a.version)];
    case 'unregister':
      if (!d?.registrationId || d.registrationId !== a.registrationId)
        throw new Error(
          '发行版注册信息已更改或无法核实，请刷新并重新确认注销。',
        );
      return ['--unregister', a.name];
    case 'user':
      return ['--manage', a.name, feature('--set-default-user'), a.user];
    case 'compact':
      return ['--manage', a.name, feature('--compact')];
    case 'move':
      return ['--manage', a.name, feature('--move'), a.folder];
    case 'resize':
      return ['--manage', a.name, feature('--resize'), `${a.gb}GB`];
    case 'sparse':
      return ['--manage', a.name, feature('--set-sparse'), String(a.sparse)];
    case 'importInPlace':
      if (!/\.vhdx?$/i.test(a.file))
        throw new Error('原地注册只支持 VHD 或 VHDX 文件。');
      return [feature('--import-in-place'), a.name, a.file];
    case 'mountDisk': {
      feature('--mount');
      const args = ['--mount', a.disk];
      if (a.vhd) args.push('--vhd');
      if (a.bare) args.push('--bare');
      if (a.partition !== undefined)
        args.push('--partition', String(a.partition));
      if (a.type) args.push('--type', a.type);
      if (a.options) args.push('--options', a.options);
      if (a.mountName) args.push('--name', a.mountName);
      return args;
    }
    case 'unmountDisk':
      return a.disk ? ['--unmount', a.disk] : ['--unmount'];
    case 'install':
      return [
        '--install',
        a.name,
        feature('--no-launch'),
        ...(a.web ? [feature('--web-download')] : []),
        ...(a.alias ? [feature('--name'), a.alias] : []),
        ...(a.folder ? [feature('--location'), a.folder] : []),
        ...(a.vhdSize ? [feature('--vhd-size'), a.vhdSize] : []),
        ...(a.fixedVhd ? [feature('--fixed-vhd')] : []),
        ...(a.version ? ['--version', String(a.version)] : []),
      ];
    case 'export': {
      if (!a.file.toLowerCase().endsWith(`.${a.format}`))
        throw new Error('保存路径的扩展名与备份格式不符。');
      if (a.format === 'vhdx' && d?.version !== 2)
        throw new Error('WSL 1 只能导出 TAR。');
      return [
        '--export',
        a.name,
        a.file,
        ...(a.format === 'tar'
          ? []
          : [feature('--format'), a.format === 'vhdx' ? 'vhd' : a.format]),
      ];
    }
    case 'import': {
      const vhd = /\.vhdx?$/i.test(a.file);
      if (!vhd && !/\.(tar(\.(gz|xz|bz2|zst))?|tgz)$/i.test(a.file))
        throw new Error('请选择 TAR 或 VHDX 备份。');
      if (vhd && a.version !== 2) throw new Error('VHDX 只能导入为 WSL 2。');
      return [
        '--import',
        a.name,
        a.folder,
        a.file,
        ...(vhd ? [feature('--vhd')] : ['--version', String(a.version)]),
      ];
    }
    case 'files':
    case 'save':
    case 'saveDistro':
    case 'restoreDistro':
    case 'restore':
    case 'wslc':
      return [];
  }
}
