import type { ConfigState, ConfigValues } from './config-fields';

export type Version = 1 | 2;
export type Distro = {
  name: string;
  registrationId?: string;
  state: 'running' | 'stopped' | 'other';
  version: Version;
  isDefault: boolean;
  location?: string;
  size?: number;
  uid?: number;
};
export type Online = { name: string; label: string };
export type Snapshot = {
  distros: Distro[];
  version: string;
  kernel: string;
  status: string;
  versionText: string;
  defaultVersion?: Version;
  capabilities: string[];
  error?: string;
};

export const actionLabels = {
  start: '启动',
  stop: '停止',
  restart: '重启',
  terminal: '打开终端',
  root: '以 root 打开终端',
  files: '打开文件',
  setDefault: '设为默认',
  convert: '转换 WSL 版本',
  unregister: '注销发行版',
  user: '更改默认用户',
  export: '导出备份',
  import: '导入发行版',
  move: '迁移存储位置',
  resize: '调整磁盘容量',
  compact: '压缩虚拟磁盘',
  install: '安装发行版',
  setup: '安装 WSL',
  defaultVersion: '设置默认版本',
  update: '更新 WSL',
  shutdown: '关闭 WSL',
  save: '保存配置',
  restore: '恢复配置',
  saveDistro: '保存发行版配置',
  restoreDistro: '恢复发行版配置',
};
export type Format = 'tar' | 'tar.gz' | 'tar.xz' | 'vhdx';
export type Action =
  | {
      kind:
        | 'start'
        | 'restart'
        | 'stop'
        | 'terminal'
        | 'root'
        | 'files'
        | 'setDefault'
        | 'compact';
      name: string;
    }
  | {
      kind: 'unregister';
      name: string;
      confirmation: string;
      registrationId: string;
    }
  | { kind: 'convert'; name: string; version: Version }
  | { kind: 'move'; name: string; folder: string }
  | { kind: 'resize'; name: string; gb: number }
  | { kind: 'user'; name: string; user: string }
  | {
      kind: 'install';
      name: string;
      folder?: string;
      alias?: string;
      web: boolean;
    }
  | { kind: 'export'; name: string; file: string; format: Format }
  | {
      kind: 'import';
      name: string;
      file: string;
      folder: string;
      version: Version;
    }
  | { kind: 'defaultVersion'; version: Version }
  | { kind: 'shutdown' | 'update' | 'setup' }
  | { kind: 'save'; changes: ConfigValues; revision: string }
  | {
      kind: 'saveDistro';
      name: string;
      changes: ConfigValues;
      revision: string;
      rootConfirmed?: boolean;
    }
  | {
      kind: 'restoreDistro';
      name: string;
      revision: string;
      rootConfirmed: boolean;
    }
  | { kind: 'restore'; revision: string };
export type PickRequest =
  | { kind: 'folder' | 'archive' }
  | { kind: 'output'; name: string; format: Format };
export type Activity = { label: string; since: number; output: string };
export type Machine = {
  hostname: string;
  memory: number;
  cores: number;
  os: string;
  appVersion: string;
};
export type RuntimeInfo = {
  user?: string;
  addresses: string[];
  totalMemory?: number;
  availableMemory?: number;
  diskSize?: number;
  diskUsed?: number;
  diskFree?: number;
  uptime?: number;
};
export interface Bridge {
  discover(): Promise<Snapshot>;
  list(): Promise<Distro[]>;
  online(): Promise<Online[]>;
  machine(): Promise<Machine>;
  runtime(name: string): Promise<RuntimeInfo>;
  config(): Promise<ConfigState>;
  distroConfig(name: string): Promise<ConfigState>;
  configDocs(scope: 'global' | 'distro'): Promise<void>;
  configPath(kind: 'file' | 'folder' | 'newFile'): Promise<string | undefined>;
  pick(request: PickRequest): Promise<string | undefined>;
  run(action: Action): Promise<string>;
  activity(): Promise<Activity | null>;
  onActivity(listener: (activity: Activity | null) => void): () => void;
  theme(dark: boolean): void;
}
declare global {
  interface Window {
    desk: Bridge;
  }
}

export function supportsWsl1(status: string) {
  return !/(?:不支持\s*WSL\s*1|WSL\s*1 is not supported)/i.test(status);
}
