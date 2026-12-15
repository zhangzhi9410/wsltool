import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import type { DiskInfo } from '../shared';
import { message, Modal, useDesk, type DialogSpec } from './common';

const numberField = (value: string, min: number, max: number) =>
  !value || (/^\d+$/.test(value) && +value >= min && +value <= max);

function FilePicker({
  value,
  set,
  title,
}: {
  value: string;
  set: (value: string) => void;
  title: string;
}) {
  const [error, setError] = useState('');
  return (
    <label>
      {title}
      <button
        className="path"
        title={value}
        type="button"
        onClick={async () => {
          try {
            setError('');
            const result = await window.desk.pick({ kind: 'disk' });
            if (result) set(result);
          } catch (e) {
            setError(message(e));
          }
        }}
      >
        <span className="truncate">{value || '选择 .vhd / .vhdx 文件'}</span>
        <FolderOpen />
      </button>
      {error && <small className="red">{error}</small>}
    </label>
  );
}

export function MountDialog({
  spec,
}: {
  spec: Extract<DialogSpec, { kind: 'mount' }>;
}) {
  const { run } = useDesk();
  const [disk, setDisk] = useState(spec.disk?.id ?? '');
  const [vhd, setVhd] = useState(false);
  const [bare, setBare] = useState(false);
  const [partition, setPartition] = useState('');
  const [type, setType] = useState('');
  const [options, setOptions] = useState('');
  const [name, setName] = useState('');
  const value = disk.trim();
  const physical = /^\\\\\.\\[A-Za-z0-9_.-]+$/.test(value);
  const vhdFile = /^[A-Za-z]:\\/.test(value) && /\.vhdx?$/i.test(value);
  const typeOk = !type || /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(type);
  const nameOk = !name || /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name);
  const valid =
    (physical || (vhd && vhdFile)) &&
    numberField(partition, 1, 128) &&
    typeOk &&
    nameOk &&
    !/[\p{Cc}]/u.test(options);

  return (
    <Modal
      title="挂载磁盘到 WSL 2"
      button="挂载"
      disabled={!valid}
      submit={() =>
        run({
          kind: 'mountDisk',
          disk: value,
          vhd,
          bare,
          ...(partition ? { partition: +partition } : {}),
          ...(type ? { type } : {}),
          ...(options ? { options } : {}),
          ...(name ? { mountName: name } : {}),
        })
      }
    >
      <p className="warning">
        挂载需要管理员权限。wsl --mount 会附加整个磁盘；请勿挂载 Windows
        系统盘或正在使用的磁盘。处理重要数据前请先备份。
      </p>
      <label>
        磁盘设备或 VHD 路径
        <input
          value={disk}
          onChange={(e) => {
            setDisk(e.target.value);
            setVhd(/\.vhdx?$/i.test(e.target.value));
          }}
          placeholder="\\.\PHYSICALDRIVE1 或 D:\磁盘\data.vhdx"
          spellCheck={false}
        />
      </label>
      <FilePicker
        value={vhdFile ? disk : ''}
        set={(next) => {
          setDisk(next);
          setVhd(true);
        }}
        title="或选择虚拟磁盘文件"
      />
      {!physical && !vhdFile && value && (
        <small className="red">
          请输入 \\.\PHYSICALDRIVE 形式的设备路径，或选择 VHD/VHDX 文件。
        </small>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={vhd}
          disabled={physical}
          onChange={(e) => setVhd(e.target.checked)}
        />
        这是 VHD/VHDX 虚拟磁盘（--vhd）
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={bare}
          onChange={(e) => setBare(e.target.checked)}
        />
        只附加、不自动挂载（--bare）
      </label>
      <div className="mount-fields">
        <label>
          分区号（可选）
          <input
            value={partition}
            inputMode="numeric"
            onChange={(e) => setPartition(e.target.value)}
            placeholder="例如 1"
          />
        </label>
        <label>
          文件系统类型（可选）
          <input
            value={type}
            onChange={(e) => setType(e.target.value)}
            placeholder="默认 ext4"
          />
        </label>
        <label>
          挂载名（可选）
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如 data"
          />
        </label>
        <label>
          文件系统选项（可选）
          <input
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            placeholder="例如 data=ordered"
          />
        </label>
      </div>
      {!numberField(partition, 1, 128) && (
        <small className="red">分区号必须是 1 到 128 之间的整数。</small>
      )}
      {!typeOk && <small className="red">文件系统类型格式无效。</small>}
      {!nameOk && (
        <small className="red">
          挂载名只能包含字母、数字、点、下划线和短横线。
        </small>
      )}
      <p>
        挂载后，磁盘可在正在运行的发行版的 /mnt/wsl 下访问。必须至少有一个 WSL 2
        发行版在运行；挂载内容会随 WSL 关闭而分离。
      </p>
    </Modal>
  );
}

export function SparseDialog({
  d,
}: {
  d: Extract<DialogSpec, { kind: 'sparse' }>['d'];
}) {
  const { run } = useDesk();
  const [enabled, setEnabled] = useState(d.sparse !== false);
  return (
    <Modal
      title={`稀疏磁盘 · ${d.name}`}
      button="应用"
      submit={() => run({ kind: 'sparse', name: d.name, sparse: enabled })}
    >
      <p>
        稀疏文件只按实际使用量占用空间，并将已释放的块还给 Windows。
        启用或关闭不会改变磁盘中的现有数据，但操作前应先停止该发行版。
      </p>
      <label>
        稀疏磁盘（--set-sparse）
        <select
          value={enabled ? 'true' : 'false'}
          onChange={(e) => setEnabled(e.target.value === 'true')}
        >
          <option value="true">启用：使用后可自动回收空间</option>
          <option value="false">关闭：文件保持固定大小</option>
        </select>
      </label>
      <p className="muted">
        当前读取状态：
        {d.sparse === undefined ? '未知' : d.sparse ? '已启用' : '未启用'}。 仅
        WSL 2 支持此功能。
      </p>
    </Modal>
  );
}

export function ImportInPlaceDialog() {
  const { s, run } = useDesk();
  const [file, setFile] = useState('');
  const [name, setName] = useState('');
  const conflict = s.distros.some(
    (d) => d.name.toLowerCase() === name.toLowerCase(),
  );
  const valid =
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name) &&
    !name.endsWith('.') &&
    !conflict &&
    /\.vhdx?$/i.test(file);
  return (
    <Modal
      title="原地注册 VHD"
      button="注册为发行版"
      disabled={!valid}
      submit={() => run({ kind: 'importInPlace', name, file })}
    >
      <p className="warning">
        将直接使用指定的 VHD/VHDX，不会复制文件。磁盘必须是 ext4 格式的 WSL 2
        虚拟磁盘；请先确保磁盘未被使用并已备份。操作不会修改文件内容。
      </p>
      <FilePicker value={file} set={setFile} title="VHD/VHDX 文件" />
      <label>
        新发行版名称
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="例如 Ubuntu-Dev"
          autoComplete="off"
        />
      </label>
      {name && conflict && <small className="red">此名称已被占用。</small>}
      {name && !valid && !conflict && (
        <small className="red">
          以字母或数字开头，可含点、下划线和短横线，最多 64 个字符。
        </small>
      )}
      <p>这是 WSL 官方 wsl --import-in-place 的图形入口，仅适用于 WSL 2。</p>
    </Modal>
  );
}

export type { DiskInfo };
