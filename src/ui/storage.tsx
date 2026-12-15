import { useEffect, useState } from 'react';
import {
  CircleAlert,
  HardDrive,
  Minimize2,
  Move,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { DiskInfo } from '../shared';
import { bytes, Empty, Header, IconBtn, message, useDesk } from './common';

function diskTitle(disk: DiskInfo) {
  return `${disk.model || disk.id}（${disk.id}）`;
}

export function Storage() {
  const { s, activity, refresh, syncing, show, confirm, notice } = useDesk();
  const [disks, setDisks] = useState<DiskInfo[]>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  async function loadDisks() {
    setLoading(true);
    setError('');
    try {
      setDisks(await window.desk.disks());
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void loadDisks();
  }, []);
  const v2 = s.distros.filter((d) => d.version === 2);
  return (
    <>
      <Header title="磁盘与存储">
        <IconBtn
          icon={RefreshCw}
          title="刷新磁盘信息"
          spin={loading || syncing}
          disabled={loading || syncing || !!activity}
          onClick={() => {
            void refresh();
            void loadDisks();
          }}
        />
      </Header>

      <div className="line split section-title">
        <h2>虚拟磁盘</h2>
        <small>WSL 2 · {v2.length} 个</small>
      </div>
      {!v2.length ? (
        <Empty icon={HardDrive} text="没有 WSL 2 发行版的虚拟磁盘可管理" />
      ) : (
        <div className="storage-list">
          {v2.map((d) => (
            <section className="storage-card" key={d.name}>
              <div className="grow">
                <strong>{d.name}</strong>
                <small>
                  {bytes(d.size)} · 稀疏磁盘：
                  {d.sparse === undefined
                    ? '未知'
                    : d.sparse
                      ? '已启用'
                      : '未启用'}
                </small>
              </div>
              <div className="line end">
                <button
                  className="small"
                  disabled={!!activity || d.state !== 'stopped'}
                  title="先停止发行版，再压缩虚拟磁盘"
                  onClick={() =>
                    confirm(
                      { kind: 'compact', name: d.name },
                      `尝试回收 ${d.name} 虚拟磁盘中的空闲空间。请先备份数据。`,
                    )
                  }
                >
                  <Minimize2 />
                  压缩
                </button>
                <button
                  className="small"
                  disabled={!!activity || d.state !== 'stopped'}
                  onClick={() => show({ kind: 'resize', d })}
                >
                  调整容量
                </button>
                <button
                  className="small"
                  disabled={!!activity || d.state !== 'stopped'}
                  onClick={() => show({ kind: 'sparse', d })}
                >
                  稀疏设置
                </button>
                <button
                  className="small"
                  disabled={!!activity || d.state !== 'stopped'}
                  onClick={() => show({ kind: 'move', d })}
                >
                  <Move />
                  迁移
                </button>
              </div>
            </section>
          ))}
        </div>
      )}
      <p className="muted storage-note">
        稀疏磁盘可通过 wsl --manage --set-sparse 自动回收已删除文件占用的空间。
        以上操作需要先停止对应发行版。
      </p>

      <div className="line split section-title">
        <h2>磁盘挂载</h2>
        <button
          className="small"
          disabled={!!activity}
          onClick={() => show({ kind: 'mount' })}
        >
          <Plus />
          挂载虚拟磁盘…
        </button>
      </div>
      <p className="muted">
        WSL 2 可以用 wsl --mount 挂载物理磁盘或 VHD/VHDX 虚拟磁盘，读取其中的
        Linux 文件系统。挂载需要管理员权限，并且不能挂载正在使用的磁盘。
      </p>
      {loading ? (
        <p className="muted">正在读取物理磁盘…</p>
      ) : error ? (
        <p className="warning">
          <CircleAlert /> {error}
          <button onClick={() => void loadDisks()}>重试</button>
        </p>
      ) : !disks?.length ? (
        <p className="muted">没有发现可用的物理磁盘。</p>
      ) : (
        <div className="storage-list disks">
          {disks.map((disk) => (
            <section className="storage-card" key={disk.id}>
              <div className="grow">
                <strong className="truncate" title={diskTitle(disk)}>
                  {disk.model || disk.id}
                </strong>
                <small>
                  {disk.id} · {bytes(disk.size)} ·{' '}
                  {disk.interfaceType || '未知接口'} · {disk.partitions} 个分区
                </small>
              </div>
              <button
                className="small"
                disabled={!!activity}
                onClick={() => show({ kind: 'mount', disk })}
              >
                挂载此磁盘…
              </button>
            </section>
          ))}
        </div>
      )}
      <div className="line storage-actions">
        <button
          disabled={!!activity}
          onClick={() =>
            confirm(
              { kind: 'unmountDisk' },
              '将卸载并分离 WSL 2 挂载的所有磁盘。请先关闭正在使用这些磁盘的程序。',
              true,
            )
          }
        >
          卸载全部挂载
        </button>
        <button
          disabled={!!activity}
          onClick={() => show({ kind: 'importInPlace' })}
        >
          原地注册已有 VHD…
        </button>
        <span className="grow" />
        <button
          className="link small"
          onClick={() =>
            notice('wsl --mount 在任何 WSL 2 发行版的 /mnt/wsl 下可见。')
          }
        >
          如何查看？
        </button>
      </div>
    </>
  );
}
