import { useState, useEffect } from 'react';
import {
  Activity,
  Archive,
  ArrowLeftRight,
  ChevronRight,
  FolderInput,
  FolderOpen,
  HardDrive,
  Minimize2,
  RotateCw,
  SlidersHorizontal,
  Star,
  Trash2,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import {
  actionLabels,
  supportsWsl1,
  type Distro,
  type Format,
  type PickRequest,
  type Version,
  type RuntimeInfo,
} from '../shared';
import { fieldsFor } from '../config-fields';
import {
  bytes,
  CopyButton,
  Loading,
  message,
  Modal,
  useDesk,
  type DialogSpec,
} from './common';
import {
  ImportInPlaceDialog,
  MountDialog,
  SparseDialog,
} from './storage-dialogs';

function Runtime({ name }: { name: string }) {
  const [info, setInfo] = useState<RuntimeInfo>();
  const [error, setError] = useState('');
  const [counter, reload] = useState(0);
  useEffect(() => {
    let current = true;
    setInfo(undefined);
    setError('');
    window.desk.runtime(name).then(
      (data) => {
        if (current) setInfo(data);
      },
      (e) => {
        if (current) setError(message(e));
      },
    );
    return () => {
      current = false;
    };
  }, [name, counter]);
  return (
    <Modal title={`运行信息 · ${name}`}>
      {error ? (
        <p className="warning">{error}</p>
      ) : !info ? (
        <Loading />
      ) : (
        <div className="runtime">
          <div className="setting">
            Linux 用户<code>{info.user || '未知'}</code>
          </div>
          <div className="setting">
            IP 地址
            <div>
              {info.addresses.length
                ? info.addresses.map((ip) => (
                    <div key={ip} className="line end">
                      <code>{ip}</code>
                      <CopyButton value={ip} />
                    </div>
                  ))
                : '未获取'}
            </div>
          </div>
          <div className="setting">
            根目录已用 / 总量
            <code>
              {bytes(info.diskUsed)} / {bytes(info.diskSize)}
            </code>
          </div>
          <div className="setting">
            根目录可用<code>{bytes(info.diskFree)}</code>
          </div>
          <div className="setting">
            系统内存可用 / 总量
            <code>
              {bytes(info.availableMemory)} / {bytes(info.totalMemory)}
            </code>
          </div>
          <div className="setting">
            内核运行时间
            <code>
              {info.uptime !== undefined
                ? `${Math.floor(info.uptime / 3600)} 小时 ${Math.floor(info.uptime / 60) % 60} 分钟`
                : '未知'}
            </code>
          </div>
        </div>
      )}
      <div className="line end">
        <button onClick={() => reload(counter + 1)} disabled={!info && !error}>
          <RotateCw />
          刷新
        </button>
      </div>
    </Modal>
  );
}

function More({ d }: { d: Distro }) {
  const { s, show, run, confirm, configure } = useDesk();
  const { name, version, state } = d;
  const next = version === 1 ? 2 : 1;
  const stopped = state === 'stopped';
  const why = (cap?: string) =>
    cap && !s.capabilities.includes(cap)
      ? '请先更新 WSL'
      : !stopped
        ? '需先停止'
        : undefined;
  function entry(
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    reason?: string,
    danger = false,
  ) {
    return (
      <button
        className={'menu-item' + (danger ? ' red' : '')}
        disabled={!!reason}
        onClick={onClick}
      >
        <Icon />
        {label}
        <span />
        {reason || <ChevronRight />}
      </button>
    );
  }
  return (
    <Modal title={name}>
      <div className="menu">
        {entry(SlidersHorizontal, '发行版配置', () => configure(name))}
        {entry(
          Star,
          '设为默认发行版',
          () => run({ kind: 'setDefault', name }),
          d.isDefault ? '已是默认' : undefined,
        )}
        {!stopped &&
          entry(Activity, '运行信息', () => show({ kind: 'runtime', d }))}
        {!stopped &&
          entry(RotateCw, '重启', () =>
            confirm(
              { kind: 'restart', name },
              `将立即终止 ${name} 中的进程，然后重新启动。请先保存工作。`,
            ),
          )}
        {entry(
          Archive,
          '导出备份',
          () => show({ kind: 'export', name }),
          why(),
        )}
        {entry(
          UserRound,
          '更改默认用户',
          () => show({ kind: 'user', d }),
          why('--set-default-user'),
        )}
        {entry(
          ArrowLeftRight,
          `转换为 WSL ${next}`,
          () =>
            confirm(
              { kind: 'convert', version: next, name },
              `转换 ${name} 可能耗时较长，且需要额外磁盘空间。请先备份重要数据。`,
            ),
          next === 1 && !supportsWsl1(s.status)
            ? '系统未启用 WSL 1'
            : why('--set-version'),
        )}
        {version === 2 && (
          <>
            {entry(
              FolderInput,
              '迁移存储位置',
              () => show({ kind: 'move', d }),
              why('--move'),
            )}
            {entry(
              Minimize2,
              '压缩虚拟磁盘',
              () =>
                confirm(
                  { kind: 'compact', name },
                  `尝试回收 ${name} 虚拟磁盘中的空闲空间。请先备份数据，操作过程中不要启动发行版。`,
                ),
              why('--compact'),
            )}
            {entry(
              HardDrive,
              '调整磁盘容量',
              () => show({ kind: 'resize', d }),
              why('--resize'),
            )}
            {entry(
              HardDrive,
              '稀疏磁盘设置',
              () => show({ kind: 'sparse', d }),
              why('--set-sparse'),
            )}
          </>
        )}
        {entry(
          Trash2,
          '注销并删除数据',
          () => show({ kind: 'unregister', d }),
          why() || (!d.registrationId ? '无法核实注册信息' : undefined),
          true,
        )}
      </div>
    </Modal>
  );
}

function PathPicker({
  label,
  value,
  set,
  request,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  request: PickRequest;
}) {
  const [error, setError] = useState('');
  return (
    <label>
      {label}
      <button
        className="path"
        title={value}
        onClick={async () => {
          try {
            setError('');
            const file = await window.desk.pick(request);
            if (file) set(file);
          } catch (e) {
            setError(message(e));
          }
        }}
      >
        <span className="truncate">{value || '选择路径'}</span>
        <FolderOpen />
      </button>
      {error && <small className="red">{error}</small>}
    </label>
  );
}

function ReviewConfig({
  spec,
}: {
  spec: Extract<DialogSpec, { kind: 'reviewConfig' }>;
}) {
  const { run } = useDesk();
  const [checked, setChecked] = useState(false);
  const a = spec.action;
  const restore = a.kind === 'restoreDistro';
  const catalog = fieldsFor(a.kind === 'save' ? 'global' : 'distro');
  const root =
    restore || (a.kind === 'saveDistro' && !!a.changes['boot.command']);
  return (
    <Modal
      title={restore ? '恢复发行版配置' : '核对配置更改'}
      button={restore ? '恢复备份' : '确认保存'}
      danger={root}
      disabled={root && !checked}
      submit={() =>
        run(a.kind === 'save' ? a : { ...a, rootConfirmed: checked })
      }
    >
      <strong>
        {a.kind === 'save'
          ? '全局 WSL 2 · .wslconfig'
          : `${a.name} · /etc/wsl.conf`}
      </strong>
      {!restore && (
        <div className="config-review">
          {Object.entries(a.changes).map(([k, v]) => (
            <div key={k}>
              <strong>{catalog[k].label}</strong>
              <code>{k}</code>
              <div>
                <span>{spec.before[k] || '默认'}</span> →{' '}
                <b>{v || '恢复默认'}</b>
              </div>
            </div>
          ))}
        </div>
      )}
      {a.kind === 'save' &&
        [
          'kernel',
          'kernelModules',
          'kernelCommandLine',
          'systemDistro',
          'loadKernelModules',
        ].some((k) => a.changes[k]) && (
          <p className="warning">
            内核和系统映像设置会影响所有 WSL 2
            实例。请核对来源及路径，配置错误可能导致无法启动。
          </p>
        )}
      <p>
        {spec.existing ? '原文件会自动备份。' : '将创建配置文件。'}
        {a.kind === 'save'
          ? '完全关闭 WSL 后再次启动生效。'
          : '完全停止此发行版后再次启动生效。'}
      </p>
      {root && (
        <label className="check warning">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          {restore
            ? '我信任此备份，了解它可能包含以 root 身份运行的启动命令。'
            : '我已核实上面的启动命令，允许它在下次启动时以 root 身份执行。'}
        </label>
      )}
    </Modal>
  );
}

export function Dialogs({ spec }: { spec: DialogSpec }) {
  const { s, run, show, go } = useDesk();
  const [input, setInput] = useState('');
  const [folder, setFolder] = useState('');
  const [file, setFile] = useState('');
  const [version, setVersion] = useState<Version>(2);
  const [web, setWeb] = useState(false);
  const [vhdSize, setVhdSize] = useState('');
  const [fixedVhd, setFixedVhd] = useState(false);
  const [format, setFormat] = useState<Format>('tar');
  const [name, setName] = useState(
    spec.kind === 'export' && spec.name
      ? spec.name
      : (s.distros.find((d) => d.state === 'stopped') || s.distros[0])?.name ||
          '',
  );
  const kind = spec.kind;
  const field = (label: string, placeholder: string) => (
    <label>
      {label}
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
    </label>
  );
  const chooseFolder = (title = '目标目录（空文件夹）') => (
    <PathPicker
      label={title}
      value={folder}
      set={setFolder}
      request={{ kind: 'folder' }}
    />
  );
  const conflict = s.distros.some(
    (d) => d.name.toLowerCase() === input.toLowerCase(),
  );
  const valid =
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(input) &&
    !input.endsWith('.') &&
    !conflict;
  const nameField = (optional = false) => (
    <>
      {field(
        optional ? '自定义名称（可选）' : '新发行版名称',
        '例如 Ubuntu-Dev',
      )}
      {input && !valid && (
        <small className="red">
          {conflict
            ? '此名称已被占用。'
            : '以字母或数字开头，可含点、下划线和短横线，最多 64 个字符，不能以点结尾。'}
        </small>
      )}
    </>
  );
  switch (kind) {
    case 'reviewConfig':
      return <ReviewConfig spec={spec} />;
    case 'discard':
      return (
        <Modal
          title="放弃未保存的配置？"
          danger
          button="放弃更改"
          submit={() => {
            show(null);
            go(spec.to);
          }}
        >
          离开后，未保存的配置更改将丢失。
        </Modal>
      );
    case 'runtime':
      return <Runtime name={spec.d.name} />;
    case 'more':
      return <More d={spec.d} />;
    case 'confirm':
      return (
        <Modal
          title={actionLabels[spec.action.kind]}
          danger={spec.danger}
          button="确认"
          submit={() => run(spec.action)}
        >
          <p>{spec.text}</p>
        </Modal>
      );
    case 'error':
      return (
        <Modal title={spec.title}>
          {spec.name && <span>{spec.name}</span>}
          <pre>{spec.detail}</pre>
          <div className="line end">
            <CopyButton value={spec.detail} />
            <button onClick={() => show(null)}>关闭</button>
          </div>
        </Modal>
      );
    case 'unregister':
      return (
        <Modal
          title="注销发行版"
          danger
          button="永久删除"
          disabled={!spec.d.registrationId || input !== spec.d.name}
          submit={() => {
            const { name, registrationId } = spec.d;
            if (registrationId)
              void run({ kind, name, registrationId, confirmation: input });
          }}
        >
          <p className="warning">
            将永久删除 {spec.d.name}{' '}
            的文件系统、用户和所有数据。此操作不可撤销，请先确认备份可用。
          </p>
          {field('输入完整的发行版名称以确认', spec.d.name)}
        </Modal>
      );
    case 'user':
      return (
        <Modal
          title="更改默认用户"
          button="保存"
          disabled={!/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(input)}
          submit={() => run({ kind, name: spec.d.name, user: input })}
        >
          {field(`用户名 · ${spec.d.name}`, '已有的 Linux 用户名')}
        </Modal>
      );
    case 'move':
      return (
        <Modal
          title={`迁移 ${spec.d.name}`}
          button="开始迁移"
          disabled={!folder}
          submit={() => run({ kind, name: spec.d.name, folder })}
        >
          {chooseFolder()}
          <p>
            WSL 会将虚拟磁盘移动到新位置。请先备份，并确保目标磁盘空间充足。
          </p>
        </Modal>
      );
    case 'resize':
      return (
        <Modal
          title={`调整磁盘容量 · ${spec.d.name}`}
          button="确认调整"
          disabled={!/^\d+$/.test(input) || +input < 1 || +input > 65536}
          submit={() => run({ kind, name: spec.d.name, gb: +input })}
        >
          {field('新容量上限（GB）', '例如 1536')}
          <p className="warning">
            请先备份，并选择大于当前容量上限的值。虚拟磁盘文件的实际占用不代表容量上限。
          </p>
        </Modal>
      );
    case 'install': {
      const source = spec.item.name;
      const duplicate =
        !input &&
        s.distros.some((d) => d.name.toLowerCase() === source.toLowerCase());
      return (
        <Modal
          title={`安装 ${source}`}
          button="开始安装"
          disabled={
            duplicate ||
            (!!input && !valid) ||
            (!!vhdSize && !/^[1-9]\d{0,8}(?:GB|MB|TB)$/i.test(vhdSize))
          }
          submit={() =>
            run({
              kind,
              name: source,
              alias: input || undefined,
              folder: folder || undefined,
              web,
              version,
              ...(vhdSize ? { vhdSize } : {}),
              ...(fixedVhd ? { fixedVhd } : {}),
            })
          }
        >
          {s.capabilities.includes('--name') && nameField(true)}
          {duplicate && (
            <small className="red">同名发行版已存在，请使用其他名称。</small>
          )}
          {s.capabilities.includes('--location') &&
            chooseFolder('安装目录（可选，需为空）')}
          {s.capabilities.includes('--web-download') && (
            <label className="check">
              <input
                type="checkbox"
                checked={web}
                onChange={(e) => setWeb(e.target.checked)}
              />
              从网络下载，不使用 Microsoft Store
            </label>
          )}
          {s.capabilities.includes('--vhd-size') && (
            <label>
              虚拟磁盘容量（可选）
              <input
                value={vhdSize}
                onChange={(e) => setVhdSize(e.target.value)}
                placeholder="例如 64GB"
                autoComplete="off"
              />
            </label>
          )}
          {s.capabilities.includes('--fixed-vhd') && (
            <label className="check">
              <input
                type="checkbox"
                checked={fixedVhd}
                onChange={(e) => setFixedVhd(e.target.checked)}
              />
              创建固定大小的虚拟磁盘（--fixed-vhd）
            </label>
          )}
          <label>
            WSL 版本
            <select
              value={version}
              onChange={(e) => setVersion(+e.target.value as Version)}
            >
              <option value={2}>WSL 2</option>
              <option disabled={!supportsWsl1(s.status)} value={1}>
                WSL 1
              </option>
            </select>
          </label>
          <p>
            安装完成后不会自动启动。首次打开终端时，按发行版提示完成初始化。
          </p>
        </Modal>
      );
    }
    case 'import': {
      const vhd = /\.vhdx?$/i.test(file);
      return (
        <Modal
          title="从备份导入"
          button="开始导入"
          disabled={!file || !folder || !valid}
          submit={() =>
            run({ kind, file, folder, name: input, version: vhd ? 2 : version })
          }
        >
          <PathPicker
            label="备份文件"
            value={file}
            set={setFile}
            request={{ kind: 'archive' }}
          />
          {nameField()}
          {chooseFolder()}
          <label>
            WSL 版本
            <select
              value={vhd ? 2 : version}
              disabled={vhd}
              onChange={(e) => setVersion(+e.target.value as Version)}
            >
              <option value={2}>WSL 2</option>
              <option disabled={!supportsWsl1(s.status)} value={1}>
                WSL 1
              </option>
            </select>
          </label>
          <p>将创建独立的发行版，不覆盖现有实例。仅导入可信来源的文件。</p>
        </Modal>
      );
    }
    case 'export': {
      const selected = s.distros.find((d) => d.name === name);
      const stopped = selected?.state === 'stopped';
      return (
        <Modal
          title="导出备份"
          button="开始导出"
          disabled={!file || !stopped}
          submit={() => run({ kind, name, file, format })}
        >
          <label>
            发行版
            <select
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setFile('');
                setFormat('tar');
              }}
            >
              {s.distros.map((d) => (
                <option key={d.name}>{d.name}</option>
              ))}
            </select>
          </label>
          {!stopped && (
            <p className="warning">请先保存工作并停止此发行版，再导出备份。</p>
          )}
          <label>
            备份格式
            <select
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as Format);
                setFile('');
              }}
            >
              <option value="tar">TAR</option>
              {s.capabilities.includes('--format') && (
                <>
                  <option value="tar.gz">TAR.GZ</option>
                  <option value="tar.xz">TAR.XZ</option>
                  {selected?.version === 2 && (
                    <option value="vhdx">VHDX</option>
                  )}
                </>
              )}
            </select>
          </label>
          <PathPicker
            label="保存为新文件"
            request={{ kind: 'output', name, format }}
            value={file}
            set={setFile}
          />
        </Modal>
      );
    }
    case 'mount':
      return <MountDialog spec={spec} />;
    case 'sparse':
      return <SparseDialog d={spec.d} />;
    case 'importInPlace':
      return <ImportInPlaceDialog />;
  }
}
