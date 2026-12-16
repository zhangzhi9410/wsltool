import { z } from 'zod';

// Electron renderers use a strict CSP; avoid Zod's dynamic code generation probe.
if (typeof window !== 'undefined') z.config({ jitless: true });

export const resourceNames = {
  container: '容器',
  image: '镜像',
  network: '网络',
  volume: '数据卷',
};
export type ResourceKind = keyof typeof resourceNames;
export type Resource = {
  kind: ResourceKind;
  id: string;
  name: string;
  target: string;
  detail: string;
  status: string;
  running: boolean;
  extra: string;
};
export function confirmationText(row: Pick<Resource, 'name' | 'id'>) {
  return row.name || row.id;
}
export type WslcStatus = {
  version: string;
  sessions: string;
  error?: string;
  warning?: string;
};
export const resourceKind = z.enum(['container', 'image', 'network', 'volume']);
export const wslcPicker = z.enum(['tarIn', 'tarOut', 'context', 'bind']);
export type WslcPicker = z.infer<typeof wslcPicker>;
const identifier = z.string().regex(/^[a-zA-Z0-9_][\w.-]{0,254}$/);
const image = z
  .string()
  .max(512)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_./:@-]*$/)
  .refine((v) => !v.includes('..') && !v.includes('//'));
const target = z.union([image, identifier]);
const path = z
  .string()
  .max(32000)
  .regex(/^[A-Za-z]:\\[^\p{Cc}:*?"<>|/]+$/u);
const single = z
  .string()
  .max(4096)
  .regex(/^[^\p{Cc}]+$/u);
const port = z.number().int().min(1).max(65535);
const resource = { resource: resourceKind, target };
export const viewSchema = z.discriminatedUnion('view', [
  z.strictObject({ view: z.literal('inspect'), ...resource }),
  z.strictObject({ view: z.enum(['logs', 'stats']), target: identifier }),
  z.strictObject({ view: z.literal('info') }),
]);
export type WslcView = z.infer<typeof viewSchema>;
export const launchSchema = z.strictObject({
  op: z.literal('run'),
  image,
  name: identifier.optional(),
  publish: z
    .array(
      z.strictObject({
        host: port,
        container: port,
        protocol: z.enum(['tcp', 'udp']),
      }),
    )
    .max(50),
  environment: z.array(single.regex(/^[a-zA-Z_][\w]*=/)).max(100),
  memory: z
    .string()
    .regex(/^[1-9]\d{0,8}[MG]B?$/i)
    .optional(),
  cpus: z.number().positive().max(1024).optional(),
  network: identifier.optional(),
  mount: z
    .strictObject({
      source: z.union([identifier, path]),
      dest: z.string().regex(/^\/[^:\p{Cc},]*$/u),
      readOnly: z.boolean(),
    })
    .optional(),
  removeOnExit: z.boolean(),
  command: z
    .array(single)
    .max(64)
    .refine((a) => !a[0]?.startsWith('-')),
});
export const taskSchema = z.discriminatedUnion('op', [
  launchSchema,
  z.strictObject({
    op: z.enum(['start', 'stop', 'restart']),
    target: identifier,
  }),
  z.strictObject({
    op: z.literal('shell'),
    target: identifier,
    shell: z.enum(['/bin/sh', '/bin/bash']),
  }),
  z.strictObject({ op: z.literal('pull'), image }),
  z.strictObject({
    op: z.literal('build'),
    folder: path,
    image,
    noCache: z.boolean(),
  }),
  z.strictObject({ op: z.literal('tag'), target: image, image }),
  z.strictObject({ op: z.literal('load'), file: path }),
  z.strictObject({ op: z.literal('import'), file: path, image }),
  z.strictObject({ op: z.enum(['save', 'export']), file: path, target }),
  z.strictObject({
    op: z.literal('remove'),
    ...resource,
    id: z.string().max(512),
    confirmation: target,
  }),
  z.strictObject({
    op: z.literal('createNetwork'),
    name: identifier,
    internal: z.boolean(),
  }),
  z.strictObject({ op: z.literal('createVolume'), name: identifier }),
  z.strictObject({
    op: z.enum(['connect', 'disconnect']),
    network: identifier,
    target: identifier,
  }),
  z.strictObject({ op: z.literal('terminate'), confirm: z.literal(true) }),
  z.strictObject({
    op: z.literal('settings'),
    changes: z.record(z.string(), z.string()),
    revision: z.string().min(1),
  }),
  z.strictObject({
    op: z.enum(['restoreSettings', 'repairSettings']),
    revision: z.string().min(1),
  }),
]);
export type WslcTask = z.infer<typeof taskSchema>;
export const taskNames: Record<WslcTask['op'], string> = {
  run: '运行容器',
  start: '启动容器',
  stop: '停止容器',
  restart: '重启容器',
  shell: '打开容器终端',
  pull: '拉取镜像',
  build: '构建镜像',
  tag: '添加标签',
  load: '加载镜像',
  import: '导入文件系统',
  save: '保存镜像',
  export: '导出容器',
  remove: '删除资源',
  createNetwork: '创建网络',
  createVolume: '创建数据卷',
  connect: '连接网络',
  disconnect: '断开网络',
  terminate: '终止默认会话',
  settings: '保存容器设置',
  restoreSettings: '恢复容器设置',
  repairSettings: '修复空白容器设置文件',
};

export function taskLabel(t: WslcTask) {
  const label =
    t.op === 'remove' ? `删除${resourceNames[t.resource]}` : taskNames[t.op];
  const value =
    'name' in t && t.name
      ? t.name
      : 'image' in t
        ? t.image
        : 'target' in t
          ? t.target
          : '';
  return value ? `${label} · ${value}` : label;
}
