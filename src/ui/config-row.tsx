import { useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, RotateCcw } from 'lucide-react';
import { type ConfigField, type ConfigValues } from '../config-fields';
import { drvFields, readDrv, updateDrv, type DrvKey } from '../drvfs';
import { IconBtn, useDesk, message } from './common';

const labels: Record<string, string> = {
  true: '启用',
  false: '禁用',
  nat: 'NAT',
  mirrored: '镜像网络',
  bridged: '桥接（已弃用）',
  consomme: 'Consomme',
  virtioproxy: 'VirtioProxy（旧名称）',
  none: '无网络',
  disabled: '禁用',
  gradual: '逐步回收',
  dropCache: '立即释放缓存',
  off: '关闭',
  dir: '按目录',
  force: '强制启用',
  wincred: 'Windows 凭据管理器',
  file: '加密文件',
};

function DrvOptions({
  value,
  set,
  disabled,
}: {
  value: string;
  set: (next: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="drv-options">
      {(Object.keys(drvFields) as DrvKey[]).map((k) => {
        const [label, hint] = drvFields[k];
        const v = readDrv(value, k);
        const change = (next: string) => set(updateDrv(value, k, next));
        return (
          <label key={k}>
            <span>
              {label}
              <code>{k}</code>
            </span>
            {k === 'metadata' ? (
              <input
                disabled={disabled}
                type="checkbox"
                checked={v === 'true'}
                onChange={(e) => change(e.target.checked ? 'true' : '')}
              />
            ) : k === 'case' ? (
              <select
                disabled={disabled}
                value={v}
                onChange={(e) => change(e.target.value)}
              >
                <option value="">默认 · off</option>
                {['off', 'dir', 'force'].map((s) => (
                  <option value={s} key={s}>
                    {labels[s]} · {s}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                inputMode="numeric"
                disabled={disabled}
                value={v}
                placeholder={hint}
                onChange={(e) => change(e.target.value)}
              />
            )}
          </label>
        );
      })}
      <small>权限掩码使用八进制，仅在启用 metadata 后生效。</small>
    </div>
  );
}

function dependency(key: string, values: ConfigValues, version?: number) {
  const mode = values.networkingMode?.toLowerCase() || 'nat';
  if (key === 'dnsProxy' && mode !== 'nat') return '仅 NAT 模式生效';
  if (key === 'localhostForwarding' && mode === 'mirrored')
    return '镜像模式会忽略此项';
  if (
    ['ignoredPorts', 'hostAddressLoopback'].includes(key) &&
    mode !== 'mirrored'
  )
    return '仅镜像网络生效';
  if (
    ['bestEffortDnsParsing', 'dnsTunnelingIpAddress'].includes(key) &&
    values.dnsTunneling === 'false'
  )
    return 'DNS 隧道已关闭';
  if (key === 'initialAutoProxyTimeout' && values.autoProxy === 'false')
    return '自动代理已关闭';
  if (key === 'swapFile' && /^0(?:[KMG]B)?$/i.test(values.swap || ''))
    return '交换空间已关闭';
  if (
    version === 1 &&
    [
      'boot.systemd',
      'boot.initTimeout',
      'automount.cgroups',
      'automount.ldconfig',
      'gpu.appendLibPath',
    ].includes(key)
  )
    return '当前实例为 WSL 1，此项仅对 WSL 2 生效';
  if (
    ['automount.options', 'automount.root'].includes(key) &&
    values['automount.enabled'] === 'false'
  )
    return '自动挂载已关闭';
  if (key === 'gpu.appendLibPath' && values['gpu.enabled'] === 'false')
    return 'GPU 已关闭';
  if (key === 'boot.initTimeout' && values['boot.systemd'] === 'false')
    return 'systemd 已关闭';
}

type Props = {
  id: string;
  field: ConfigField;
  values: ConfigValues;
  set: (v: string) => void;
  version?: number;
  disabled: boolean;
  changed: boolean;
  error?: string;
  showDrv: boolean;
};

export function ConfigRow({
  id,
  field: f,
  values,
  set,
  version,
  disabled,
  changed,
  error,
  showDrv,
}: Props) {
  const [expanded, expand] = useState(false);
  const { notice } = useDesk();
  const v = values[id] ?? '';
  const options = f.options || [];
  const defaultValue = labels[f.defaultValue] || f.defaultValue;
  const drv = id === 'automount.options';
  const path = f.kind === 'path' && f.section !== 'automount';
  const key = id.includes('.') || !f.section ? id : `${f.section}.${id}`;
  const dependencyText = dependency(id, values, version);
  const inputId = `field-${id}`;
  const readPath = async () => {
    const kind = [
      'distributionInstallPath',
      'crashDumpFolder',
      'session.storagePath',
    ].includes(id)
      ? 'folder'
      : ['swapFile', 'debugConsoleLogFile'].includes(id)
        ? 'newFile'
        : 'file';
    try {
      const value = await window.desk.configPath(kind);
      if (value) set(value);
    } catch (e) {
      notice(message(e), true);
    }
  };
  return (
    <div
      className={'config-row' + (changed ? ' changed' : '')}
      data-option={id}
    >
      <div className="config-setting">
        <div className="config-label">
          <div>
            <label htmlFor={inputId}>{f.label}</label>
            <code>{key}</code>
          </div>
          <small>{f.description}</small>
          {f.requires && (
            <small className="requirements">条件：{f.requires}</small>
          )}
          {dependencyText && (
            <small className="dependency">{dependencyText}</small>
          )}
          {error && (
            <small role="alert" className="red">
              {error}
            </small>
          )}
        </div>
        <div className="config-value">
          <div className="line">
            {f.kind === 'boolean' && (!v || options.includes(v)) ? (
              <div className="field-switch">
                <span>
                  {v ? '' : '默认 · '}
                  {labels[v || f.defaultValue] || defaultValue}
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  id={inputId}
                  disabled={disabled}
                  checked={(v || f.defaultValue) === 'true'}
                  onChange={(e) => set(String(e.target.checked))}
                />
              </div>
            ) : options.length ? (
              <select
                id={inputId}
                disabled={disabled}
                value={v}
                onChange={(e) => set(e.target.value)}
              >
                <option value="">默认 · {defaultValue}</option>
                {v && !options.includes(v) && <option value={v}>{v}</option>}
                {options.map((o) => (
                  <option key={o} value={o}>
                    {labels[o] || o}
                    {f.kind === 'enum' &&
                    labels[o] &&
                    labels[o].toLowerCase() !== o.toLowerCase()
                      ? ` · ${o}`
                      : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={inputId}
                type="text"
                aria-invalid={!!error}
                inputMode={f.kind === 'integer' ? 'numeric' : 'text'}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  f.placeholder
                    ? `示例：${f.placeholder}`
                    : `默认 · ${defaultValue}`
                }
                title={
                  v ||
                  (f.placeholder
                    ? `示例：${f.placeholder}`
                    : `默认：${defaultValue}`)
                }
                value={v}
                disabled={disabled}
                onChange={(e) => set(e.target.value)}
              />
            )}
            {path && (
              <IconBtn
                title={`浏览${f.label}`}
                disabled={disabled}
                icon={FolderOpen}
                onClick={readPath}
              />
            )}
            <IconBtn
              icon={RotateCcw}
              title={`恢复默认：${f.label}`}
              disabled={!v || disabled}
              onClick={() => set('')}
            />
          </div>
          {(v || (!options.length && f.placeholder)) && (
            <small>默认：{defaultValue}</small>
          )}
        </div>
      </div>
      {drv && (
        <>
          <button
            className="link small"
            aria-expanded={expanded || showDrv}
            onClick={() => expand(!expanded)}
            disabled={showDrv}
          >
            {expanded || showDrv ? <ChevronDown /> : <ChevronRight />}DrvFs
            挂载子选项 · 7
          </button>
          {(expanded || showDrv) && (
            <DrvOptions value={v} set={set} disabled={disabled} />
          )}
        </>
      )}
    </div>
  );
}
