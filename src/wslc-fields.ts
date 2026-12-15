import type { ConfigField, ConfigValues } from './config-fields';

// https://learn.microsoft.com/en-us/windows/wsl/wsl-container-settings
const resources = { section: 'session', group: '容器资源' };
const network = { section: 'session', group: '容器网络' };
export const WSLC_FIELDS: Readonly<Record<string, ConfigField>> = {
  'session.cpuCount': {
    ...resources,
    kind: 'integer',
    label: '逻辑处理器数',
    defaultValue: 'Windows 的全部逻辑处理器',
    description: '分配给容器会话的虚拟处理器数量，必须大于 0。',
    placeholder: '4',
  },
  'session.memorySize': {
    ...resources,
    kind: 'size',
    label: '内存上限',
    defaultValue: 'Windows 物理内存的 50%',
    description: '容器会话可用的最大内存，至少 1 MB。省略单位时按字节计。',
    placeholder: '8GB',
  },
  'session.maxStorageSize': {
    ...resources,
    kind: 'size',
    label: '虚拟磁盘容量上限',
    defaultValue: '1TB',
    description: '存放镜像和容器的 VHDX 最大容量，至少 1 MB。',
    placeholder: '500GB',
  },
  'session.storagePath': {
    ...resources,
    kind: 'path',
    label: '存储根目录',
    defaultValue: '%LOCALAPPDATA%',
    description:
      '默认会话的存储基目录。更改后将在新位置创建空会话，原有镜像和容器不会迁移。',
    placeholder: 'D:\\data',
  },
  'session.idleTimeout': {
    ...resources,
    kind: 'integer',
    label: '空闲超时（秒）',
    defaultValue: '30',
    description: '会话虚拟机空闲后继续运行的秒数，必须大于 0。',
    placeholder: '60',
  },
  'session.defaultBindingAddress': {
    ...network,
    kind: 'text',
    label: '默认端口绑定地址',
    defaultValue: '127.0.0.1',
    description:
      '发布端口时未指定地址所用的宿主机 IPv4 地址。0.0.0.0 会绑定所有网络接口。每次运行 wslc 命令时读取。',
    placeholder: '127.0.0.1',
  },
  'session.hostLoopback': {
    ...network,
    kind: 'text',
    label: '宿主机 DNS 名称',
    defaultValue: 'host.wslc.internal',
    description: '容器访问 Windows 宿主机的 DNS 名称。设为 none 可关闭此名称。',
    placeholder: 'host.wslc.internal',
  },
  credentialStore: {
    section: '',
    group: '凭据',
    kind: 'enum',
    label: '镜像仓库凭据存储',
    defaultValue: 'wincred',
    description:
      'wincred 使用 Windows 凭据管理器；file 使用经 DPAPI 加密的本地文件。每次运行 wslc 命令时读取。',
    options: ['wincred', 'file'],
  },
};

function validSize(value: string) {
  const match = /^(\d+)(?:([KMGTP])B?|B)?$/i.exec(value);
  if (!match || match[1].length > 20) return false;
  const power = match[2] ? 'KMGTP'.indexOf(match[2].toUpperCase()) + 1 : 0;
  const bytes = BigInt(match[1]) * 1024n ** BigInt(power);
  return bytes >= 1048576n && bytes <= 0xffffffffffffffffn;
}

export function validateWslc(changes: ConfigValues): void {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes))
    throw new Error('容器设置必须为键值对象。');
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(WSLC_FIELDS, key) || typeof value !== 'string')
      throw new Error('存在未知的容器设置或非字符串值。');
    if (value === '' || value === 'default') continue;
    const f = WSLC_FIELDS[key];
    if (!value.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
      throw new Error(`${f.label} 必须为非空单行文本。`);
    if (
      f.kind === 'integer' &&
      (!/^\d+$/.test(value) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) <= 0)
    )
      throw new Error(`${f.label} 必须是大于 0 的整数。`);
    if (f.kind === 'size' && !validSize(value))
      throw new Error(
        `${f.label} 至少为 1 MB，请填写整数字节数或带单位的大小，例如 8GB。`,
      );
    if (
      f.kind === 'path' &&
      (!/^[a-z]:\\[^:*?"<>|/]*$/i.test(value) ||
        value
          .slice(3)
          .split('\\')
          .some((part) => /[. ]$/.test(part)))
    )
      throw new Error('存储根目录需要 Windows 绝对路径，例如 D:\\data。');
    if (f.options && !f.options.includes(value))
      throw new Error(`${f.label} 只能选择 ${f.options.join(' 或 ')}。`);
    if (key === 'session.defaultBindingAddress') {
      const octets = value.split('.');
      if (
        octets.length !== 4 ||
        octets.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255)
      )
        throw new Error('默认端口绑定地址必须是有效的 IPv4 地址。');
    }
    if (key === 'session.hostLoopback') {
      const dns = value.replace(/\.$/, '');
      if (
        dns.length > 253 ||
        dns.split('.').some((p) => !/^(?!-)[a-z0-9-]{1,63}(?<!-)$/i.test(p))
      )
        throw new Error('请输入有效的宿主机 DNS 名称，或填入 none 禁用。');
    }
  }
}
