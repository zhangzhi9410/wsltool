export type ConfigValues = Record<string, string>;

export type ConfigState = {
  values: ConfigValues;
  revision: string;
  exists: boolean;
  path: string;
  backup: boolean;
  emptyFile?: boolean;
};

export type ConfigScope = 'global' | 'distro';
export type ConfigField = {
  section: string;
  group: string;
  label: string;
  defaultValue: string;
  description: string;
  kind: 'boolean' | 'enum' | 'integer' | 'size' | 'path' | 'text';
  options?: readonly string[];
  placeholder?: string;
  requires?: string;
};

// https://learn.microsoft.com/windows/wsl/wsl-config (2026-10-16)
// Defaults describe WSL's behavior; they are never materialized into the INI file.
function group(section: string, group: string, compatibility?: string) {
  return (
    kind: ConfigField['kind'],
    label: string,
    defaultValue: string,
    description: string,
    extra: Pick<ConfigField, 'options' | 'placeholder' | 'requires'> = {},
  ): ConfigField => {
    const requires = [compatibility, extra.requires].filter(Boolean).join('；');
    return {
      section,
      group,
      kind,
      label,
      defaultValue,
      description,
      ...extra,
      ...(kind === 'boolean' ? { options: ['true', 'false'] } : {}),
      ...(requires ? { requires } : {}),
    };
  };
}
const resources = group('wsl2', '资源分配');
const network = group('wsl2', '网络与代理');
const kernel = group('wsl2', '内核与启动');
const devices = group('wsl2', '设备与图形');
const diagnostic = group('wsl2', '调试与诊断');
const general = group('general', '常规');
const experimental = group('experimental', '实验性选项');
const win11 = '仅 Windows 11';
const win22 = 'Windows 11 22H2 或更高版本';
const dnsTunnel = `${win22}；仅在 dnsTunneling=true 时生效`;
const mirrored = `${win22}；仅在 networkingMode=mirrored 时生效`;
const fields = {
  memory: resources(
    'size',
    '内存上限',
    'Windows 物理内存的 50%',
    '所有 WSL 2 发行版共享的虚拟机内存上限。省略单位时按字节计。',
    { placeholder: '8GB' },
  ),
  processors: resources(
    'integer',
    '逻辑处理器数',
    'Windows 的全部逻辑处理器',
    '分配给 WSL 2 虚拟机的逻辑处理器数量。',
    { placeholder: '4' },
  ),
  swap: resources(
    'size',
    '交换空间',
    'Windows 物理内存的 25%，向上取整到 GB',
    '内存不足时使用的磁盘交换空间。设为 0 可关闭交换文件。',
    { placeholder: '2GB 或 0' },
  ),
  swapFile: resources(
    'path',
    '交换文件路径',
    '%Temp%\\swap.vhdx',
    '存放交换空间的虚拟硬盘文件。',
    {
      placeholder: 'D:\\WSL\\swap.vhdx',
      requires: '仅在交换空间不为 0 时生效',
    },
  ),
  defaultVhdSize: resources(
    'size',
    '默认虚拟磁盘容量',
    '1099511627776',
    '新发行版虚拟磁盘的容量上限，默认 1 TB。不会调整已有磁盘。',
    { placeholder: '512GB' },
  ),
  vmIdleTimeout: resources(
    'integer',
    '虚拟机空闲超时（毫秒）',
    '60000',
    '虚拟机空闲多久后关闭。负数表示保持运行，直到关闭 WSL 或停止服务。',
    { requires: win11 },
  ),
  networkingMode: network(
    'enum',
    '网络模式',
    'nat',
    'none 断开网络。WSL 2.3.25 起，NAT 失败时回退到 Consomme（原名 virtioproxy）。bridged 自 2.4.5 起已弃用。',
    {
      options: [
        'nat',
        'mirrored',
        'consomme',
        'virtioproxy',
        'bridged',
        'none',
      ],
      requires: win22,
    },
  ),
  localhostForwarding: network(
    'boolean',
    '本地主机端口转发',
    'true',
    '允许 Windows 通过 localhost 访问虚拟机中绑定到本机或通配地址的端口。',
    { requires: '镜像网络模式会忽略此项' },
  ),
  dnsProxy: network(
    'boolean',
    'NAT DNS 代理',
    'true',
    '使用 Windows NAT 作为 Linux 的 DNS 服务器。关闭后直接使用 Windows 的 DNS 服务器。',
    { requires: '仅在 networkingMode=nat 时生效' },
  ),
  dnsTunneling: network(
    'boolean',
    'DNS 隧道',
    'true',
    '通过虚拟化通道将 Linux DNS 查询交给 Windows 解析。',
    { requires: `${win22}；需允许发行版自动生成 resolv.conf` },
  ),
  autoProxy: network(
    'boolean',
    '自动代理',
    'true',
    '让 WSL 使用 Windows 的 HTTP 代理设置。',
    { requires: win11 },
  ),
  firewall: network(
    'boolean',
    'Windows 防火墙',
    'true',
    '使用 Windows 防火墙和 Hyper-V 流量规则过滤 WSL 网络流量。',
    { requires: win22 },
  ),
  kernel: kernel(
    'path',
    '自定义 Linux 内核',
    '微软内置内核',
    '用于启动 WSL 2 的 Linux 内核文件的 Windows 绝对路径。',
    { placeholder: 'C:\\WSL\\bzImage' },
  ),
  kernelModules: kernel(
    'path',
    '内核模块虚拟磁盘',
    '无自定义模块磁盘',
    '为自定义 Linux 内核提供模块的 VHD 或 VHDX 文件。',
    { placeholder: 'C:\\WSL\\modules.vhdx' },
  ),
  kernelCommandLine: kernel(
    'text',
    '附加内核参数',
    '无',
    '启动 Linux 内核时追加的命令行参数。',
    { placeholder: 'vsyscall=emulate' },
  ),
  loadDefaultKernelModules: kernel(
    'boolean',
    '加载默认内核模块',
    'true',
    '启动时加载 tun、ip_tables 和 br_netfilter 模块。',
  ),
  loadKernelModules: kernel(
    'text',
    '附加内核模块',
    '无',
    '启动时额外加载的模块名称，以英文逗号分隔。关闭默认模块后仍会加载此列表。',
    { placeholder: 'overlay,ip6_tables' },
  ),
  systemDistro: kernel(
    'path',
    '系统发行版镜像',
    'WSL 随附的系统发行版',
    '自定义 WSL 系统发行版镜像，仅支持 .img 和 .vhd 文件。',
    { placeholder: 'D:\\WSL\\system.img' },
  ),
  safeMode: kernel(
    'boolean',
    '安全模式',
    'false',
    '禁用多项功能以恢复启动异常的发行版。',
    { requires: 'Windows 11 且 WSL 0.66.2 或更高版本' },
  ),
  kernelBootTimeout: kernel(
    'integer',
    '内核启动超时（毫秒）',
    '30000',
    '等待虚拟机中的 Linux 内核启动的最长时间。',
  ),
  distributionStartTimeout: kernel(
    'integer',
    '发行版启动超时（毫秒）',
    '60000',
    '等待 Linux 发行版启动的最长时间。',
  ),
  isolateDistroCgroup: kernel(
    'boolean',
    '隔离发行版控制组',
    'true',
    '为各发行版提供独立的 cgroup 层级。',
    { requires: '需要 cgroup v2' },
  ),
  guiApplications: devices(
    'boolean',
    'Linux 图形应用',
    'true',
    '通过 WSLg 运行 Linux 图形应用。',
  ),
  gpuSupport: devices(
    'boolean',
    '虚拟机 GPU 支持',
    'true',
    '允许 WSL 2 虚拟机使用 Windows GPU。',
  ),
  nestedVirtualization: devices(
    'boolean',
    '嵌套虚拟化',
    'true',
    '允许在 WSL 2 内运行其他虚拟机。',
    { requires: win11 },
  ),
  virtiofs: devices(
    'boolean',
    'VirtioFS 文件共享',
    'false',
    '通过实验性的 VirtioFS 共享 Windows 文件系统。',
    { requires: '需同时启用 virtio 和 hostFileSystemAccess' },
  ),
  mountDeviceTimeout: devices(
    'integer',
    '磁盘挂载超时（毫秒）',
    '5000',
    '挂载或卸载磁盘时等待设备操作的最长时间。',
  ),
  debugConsole: diagnostic(
    'boolean',
    '内核调试控制台',
    'false',
    '在发行版启动时打开显示 Linux 内核消息（dmesg）的窗口。',
    { requires: win11 },
  ),
  debugConsoleLogFile: diagnostic(
    'path',
    '内核控制台日志',
    '无',
    '将 Linux 内核控制台输出追加到指定的 Windows 文件。',
    { placeholder: 'C:\\Logs\\wsl.log' },
  ),
  kernelDebugPort: diagnostic(
    'integer',
    '内核调试端口',
    '0',
    'Linux 内核调试中继使用的端口。设为 0 关闭调试。',
  ),
  maxCrashDumpCount: diagnostic(
    'integer',
    '崩溃转储保留数量',
    '10',
    '超过此数量后，WSL 会删除较旧的转储文件。',
  ),
  crashDumpFolder: diagnostic(
    'path',
    '崩溃转储目录',
    '%Temp%\\wsl-crashes',
    '存放 WSL 崩溃转储文件的 Windows 目录。',
    { placeholder: 'D:\\WSL\\crashes' },
  ),
  telemetry: diagnostic(
    'boolean',
    '诊断遥测',
    'true',
    '发送 WSL 诊断遥测数据。官方版本默认开启，非官方版本默认关闭。',
  ),
  instanceIdleTimeout: general(
    'integer',
    '发行版空闲超时（毫秒）',
    '15000',
    '单个发行版空闲多久后停止。设为 -1 可关闭自动停止。',
  ),
  distributionInstallPath: general(
    'path',
    '默认安装目录',
    '%LocalAppData%\\wsl',
    '新安装发行版的 Windows 默认目录，不迁移现有发行版。',
    { placeholder: 'D:\\WSL' },
  ),
  autoMemoryReclaim: experimental(
    'enum',
    '自动内存回收',
    'dropCache',
    'disabled 关闭回收，gradual 逐步释放缓存，dropCache 立即释放缓存。',
    { options: ['disabled', 'gradual', 'dropCache'] },
  ),
  sparseVhd: experimental(
    'boolean',
    '新建稀疏虚拟磁盘',
    'false',
    '将新创建的虚拟磁盘标记为稀疏文件，不修改已有磁盘。',
  ),
  bestEffortDnsParsing: experimental(
    'boolean',
    '容错解析 DNS 请求',
    'false',
    'Windows 提取 DNS 查询问题并尝试解析，忽略无法识别的记录。',
    { requires: dnsTunnel },
  ),
  dnsTunnelingIpAddress: experimental(
    'text',
    'DNS 隧道服务器地址',
    '10.255.255.254',
    '写入 Linux /etc/resolv.conf 的 DNS 隧道 IPv4 地址。',
    { requires: dnsTunnel, placeholder: '10.255.255.254' },
  ),
  initialAutoProxyTimeout: experimental(
    'integer',
    '首次获取代理超时（毫秒）',
    '1000',
    '启动时等待 HTTP 代理信息的时间。超时后取得的信息要重启实例才生效。',
    { requires: `${win11}；仅在 autoProxy=true 时生效` },
  ),
  ignoredPorts: experimental(
    'text',
    '允许重复绑定的端口',
    '无',
    '即使 Windows 已占用，也允许 Linux 为内部流量绑定的端口，以英文逗号分隔。',
    { requires: mirrored, placeholder: '3000,9000,9090' },
  ),
  hostAddressLoopback: experimental(
    'boolean',
    '宿主机地址回环',
    'false',
    '允许 Windows 与 Linux 通过宿主机的其他 IPv4 地址互访，不影响 127.0.0.1。',
    { requires: mirrored },
  ),
};

export type ConfigKey = keyof typeof fields;
export const CONFIG_FIELDS: Readonly<Record<ConfigKey, ConfigField>> = fields;

const automount = group('automount', '自动挂载');
const net = group('network', '网络');
const interop = group(
  'interop',
  'Windows 互操作',
  'Windows 10 1809（内部版本 17763）或更高版本',
);
const user = group('user', '用户', 'Windows 内部版本 18980 或更高版本');
const boot = group('boot', '启动', 'Windows 11 或 Windows Server 2022');
const gpu = group('gpu', 'GPU', '仅 WSL 2，需启用全局 GPU 支持');
const time = group('time', '时间');
export const DISTRO_FIELDS = {
  'automount.enabled': automount(
    'boolean',
    '自动挂载固定驱动器',
    'true',
    '在启动时通过 DrvFs 挂载 Windows 固定驱动器。关闭后仍可手动挂载或使用 fstab。',
  ),
  'automount.mountFsTab': automount(
    'boolean',
    '处理文件系统挂载表',
    'true',
    '启动时读取 /etc/fstab，挂载列出的文件系统。',
  ),
  'automount.root': automount(
    'path',
    '挂载根目录',
    '/mnt/',
    'Windows 驱动器在 Linux 中的挂载位置，例如默认将 C 盘挂载到 /mnt/c。',
    { requires: '自动挂载已启用', placeholder: '/mnt/' },
  ),
  'automount.options': automount(
    'text',
    'DrvFs 挂载选项',
    '无',
    '为所有自动挂载的驱动器追加选项。uid 和 gid 默认取发行版用户；掩码默认为 022、000、000，metadata 默认关闭，case 默认为 off。',
    {
      requires: '仅支持 DrvFs 选项；权限掩码仅在启用 metadata 时生效',
      placeholder: 'metadata,uid=1000,gid=1000,umask=022,case=dir',
    },
  ),
  'automount.ldconfig': automount(
    'boolean',
    '注册 GPU 动态库',
    'true',
    '将 Windows 提供的 GPU 库加入动态链接器搜索路径并运行 ldconfig。',
    { requires: '仅 WSL 2 且已启用 GPU 支持' },
  ),
  'automount.cgroups': automount(
    'enum',
    '控制组层级',
    'v2',
    '指定挂载的 Linux cgroup 层级。',
    { options: ['v1', 'v2'], requires: '仅 WSL 2；隔离发行版控制组需要 v2' },
  ),
  'network.generateHosts': net(
    'boolean',
    '自动生成 hosts',
    'true',
    '生成 /etc/hosts 中的主机名和 IP 地址映射。',
  ),
  'network.generateResolvConf': net(
    'boolean',
    '自动生成 DNS 配置',
    'true',
    '生成 /etc/resolv.conf 中的 DNS 服务器列表。关闭后需自行管理解析配置。',
    { requires: '使用 DNS 隧道时需启用' },
  ),
  'network.hostname': net(
    'text',
    '发行版主机名',
    'Windows 主机名',
    '在当前发行版中使用的 Linux 主机名。',
    { placeholder: 'dev-machine' },
  ),
  'interop.enabled': interop(
    'boolean',
    '启动 Windows 进程',
    'true',
    '允许从 Linux 应用和终端启动 Windows 可执行文件。',
  ),
  'interop.appendWindowsPath': interop(
    'boolean',
    '追加 Windows 搜索路径',
    'true',
    '把 Windows PATH 中的目录加入 Linux 的 $PATH。',
  ),
  'user.default': user(
    'text',
    '默认 Linux 用户',
    '首次运行时创建的用户',
    '新会话默认使用的已有 Linux 账户。',
    { placeholder: 'alex' },
  ),
  'boot.command': boot(
    'text',
    '启动命令',
    '无',
    '每次启动此实例时以 root 身份执行的单行命令。仅填写可信命令。',
    { placeholder: 'service docker start' },
  ),
  'boot.systemd': boot(
    'boolean',
    '使用 systemd',
    'false',
    '让 systemd 作为发行版的初始化进程。部分发行版已预设开启。',
    { requires: '仅 WSL 2；需支持 systemd 的新版 WSL 和发行版' },
  ),
  'boot.protectBinfmt': boot(
    'boolean',
    '保护 binfmt 配置',
    'true',
    '阻止 WSL 自动生成 systemd 单元。',
    { requires: '仅在 systemd 已启用时生效' },
  ),
  'boot.initTimeout': boot(
    'integer',
    'systemd 初始化超时（毫秒）',
    '10000',
    '等待 systemd 完成初始化的最长时间。',
    { requires: '仅在 systemd 已启用时生效' },
  ),
  'gpu.enabled': gpu(
    'boolean',
    '访问 Windows GPU',
    'true',
    '允许 Linux 应用通过半虚拟化使用 Windows GPU。',
  ),
  'gpu.appendLibPath': gpu(
    'boolean',
    '追加 GPU 库路径',
    'true',
    '将 /usr/lib/wsl/lib 加入 Linux 的 $PATH。',
    { requires: '仅在 gpu.enabled=true 时生效' },
  ),
  'time.useWindowsTimezone': time(
    'boolean',
    '同步 Windows 时区',
    'true',
    '使用 Windows 设置的时区，并随其变化同步。',
  ),
};

export function fieldsFor(
  scope: ConfigScope,
): Readonly<Record<string, ConfigField>> {
  if (scope === 'global') return CONFIG_FIELDS;
  if (scope === 'distro') return DISTRO_FIELDS;
  throw new Error('不支持的配置范围。');
}

const units = ['B', 'K', 'M', 'G', 'T'];
export function sizeInBytes(value: string): number {
  const m = /^(\d+)([KMGT]B?|B)?$/i.exec(value);
  if (!m) return Number.NaN;
  const result =
    Number(m[1]) * 1024 ** units.indexOf(m[2]?.[0].toUpperCase() ?? 'B');
  return Number.isSafeInteger(result) ? result : Number.NaN;
}

export function normalizedValue(field: ConfigField, value: string) {
  if (!value) return '';
  if (field.kind === 'integer') return String(Number(value));
  if (field.kind === 'size')
    return value.toUpperCase().replace(/^0+(?=\d)/, '');
  return value;
}

function integer(value: string, min: number, max: number) {
  return /^-?\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

function validateMountOptions(value: string) {
  if (/["'#;]/.test(value)) throw new Error('挂载选项不能包含引号、# 或分号。');
  for (const part of value.split(',')) {
    const m = /^([\w.-]+)(?:=(.+))?$/.exec(part.trim());
    if (!m) throw new Error('挂载选项须以英文逗号分隔，不允许空项。');
    const [, option, arg] = m;
    switch (option.toLowerCase()) {
      case 'uid':
      case 'gid':
        if (!integer(arg, 0, 4294967294))
          throw new Error(`${option} 需要非负整数 ID。`);
        break;
      case 'umask':
      case 'fmask':
      case 'dmask':
        if (!/^[0-7]{1,4}$/.test(arg))
          throw new Error(`${option} 需要 1 至 4 位八进制数字。`);
        break;
      case 'case':
        if (!['off', 'dir', 'force'].includes(arg))
          throw new Error('case 仅支持 off、dir 或 force。');
        break;
      case 'metadata':
        if (arg !== undefined)
          throw new Error('metadata 是独立标志，不能附带值。');
        break;
      // Preserve DrvFs extensions unsupported by this version of the editor.
    }
  }
}

function validatePath(key: string, value: string) {
  if (key === 'automount.root') {
    if (!value.startsWith('/') || /[#;"\\]/.test(value))
      throw new Error('挂载根目录必须为 Linux 绝对路径。');
    return;
  }
  const path = value.replaceAll('\\\\', '\\');
  if (
    !/^[a-z]:\\[^:*?"<>|/]*$/i.test(path) ||
    path
      .slice(3)
      .split('\\')
      .some((part) => /[. ]$/.test(part))
  )
    throw new Error(`${key} 请填写 Windows 绝对路径，例如 D:\\WSL。`);
  if (
    !['distributionInstallPath', 'crashDumpFolder'].includes(key) &&
    path.endsWith('\\')
  )
    throw new Error(`${key} 需要文件路径。`);
  if (key === 'systemDistro' && !/\.(img|vhd)$/i.test(path))
    throw new Error('系统发行版仅支持 .img 或 .vhd 镜像。');
  if (key === 'kernelModules' && !/\.vhdx?$/i.test(path))
    throw new Error('内核模块需要 .vhd 或 .vhdx 文件。');
}

function validateText(key: string, value: string) {
  switch (key) {
    case 'dnsTunnelingIpAddress': {
      const parts = value.split('.');
      if (
        parts.length !== 4 ||
        parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255)
      )
        throw new Error('DNS 隧道需要有效的 IPv4 地址。');
      break;
    }
    case 'ignoredPorts':
      if (value.split(',').some((p) => !integer(p.trim(), 1, 65535)))
        throw new Error(
          '端口必须是 1 到 65535 之间的整数，多个端口用英文逗号分隔。',
        );
      break;
    case 'loadKernelModules':
      if (value.split(',').some((p) => !/^(?![.-])[\w.-]+$/.test(p.trim())))
        throw new Error('内核模块需要用英文逗号分隔的模块名称。');
      break;
    case 'automount.options':
      validateMountOptions(value);
      break;
    case 'network.hostname':
      if (
        value.length > 64 ||
        value.split('.').some((p) => !/^(?!-)[a-zA-Z0-9-]{1,63}(?<!-)$/.test(p))
      )
        throw new Error(
          '主机名须由字母、数字、短横线和点组成，不超过 64 个字符。',
        );
      break;
    case 'user.default':
      if (!/^[a-zA-Z_][\w.-]*\$?$/.test(value))
        throw new Error('请填写有效的 Linux 用户名。');
      break;
  }
}

// An old/custom value is safe to keep, but must never be inserted as a new setting.
export function validateConfigChanges(
  changes: ConfigValues,
  original: ConfigValues = {},
  scope: ConfigScope = 'global',
): void {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new Error('配置改动必须为键值对象。');
  }
  const schema = fieldsFor(scope);
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(schema, key) || typeof value !== 'string') {
      throw new Error('存在不支持的配置项或非字符串值。');
    }
    if (value === '' || value === original[key]) continue;

    const { options, kind, label } = schema[key];
    if (!value.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
      throw new Error(`${label} 须为非空单行文本，不能含控制字符。`);
    if (options) {
      if (!options.includes(value))
        throw new Error(`${key} 仅支持 ${options.join('、')}。`);
    } else if (kind === 'integer') {
      const min =
        key === 'processors'
          ? 1
          : key === 'vmIdleTimeout'
            ? -2147483648
            : key === 'instanceIdleTimeout'
              ? -1
              : 0;
      const max = key === 'kernelDebugPort' ? 65535 : 2147483647;
      if (!integer(value, min, max))
        throw new Error(`${label} 必须是 ${min} 到 ${max} 之间的整数。`);
    } else if (kind === 'size') {
      const bytes = sizeInBytes(value);
      if (!Number.isFinite(bytes) || (key !== 'swap' && bytes === 0))
        throw new Error(
          `${label} 请填写正整数字节数或带单位的大小，例如 512MB 或 8GB。${key === 'swap' ? '关闭交换空间请填 0。' : ''}`,
        );
    } else if (kind === 'path') validatePath(key, value);
    else validateText(key, value);
  }
}
