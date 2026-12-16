import { useEffect, useState } from 'react';
import {
  Archive,
  Download,
  Import,
  PackagePlus,
  Power,
  RefreshCw,
  SearchX,
  TriangleAlert,
} from 'lucide-react';
import { supportsWsl1, type Online, type Version } from '../shared';
import {
  Brand,
  bytes,
  CopyButton,
  Empty,
  Header,
  IconBtn,
  Loading,
  message,
  SearchBox,
  useDesk,
} from './common';

let catalog: Online[] = [];
export function Install() {
  const { s, show, activity } = useDesk();
  const [items, setItems] = useState(catalog);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      catalog = await window.desk.online();
      setItems(catalog);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (!catalog.length) void load();
  }, []);
  const query = q.trim().toLowerCase();
  const matching = items.filter((i) =>
    `${i.name} ${i.label}`.toLowerCase().includes(query),
  );
  return (
    <>
      <Header title="添加发行版">
        <button onClick={() => show({ kind: 'import' })}>
          <Import />
          从备份导入
        </button>
      </Header>
      <div className="toolbar">
        <h2>在线安装</h2>
        <small>
          {query && items.length
            ? `${matching.length} / ${items.length}`
            : items.length || ''}
        </small>
        <SearchBox value={q} set={setQ} />
        <IconBtn
          icon={RefreshCw}
          title="刷新在线列表"
          onClick={load}
          spin={loading}
          disabled={loading}
        />
      </div>
      {error && <div className="warning">{error}</div>}
      {loading ? (
        <Loading text="正在获取在线列表" />
      ) : !matching.length ? (
        <Empty icon={SearchX} text={error ? '无法加载列表' : '没有匹配项'}>
          {error && <button onClick={load}>重试</button>}
          {query && <button onClick={() => setQ('')}>清除筛选</button>}
        </Empty>
      ) : (
        <div className="catalog">
          {matching.map((i) => {
            const installed = s.distros.some(
              (d) => d.name.toLowerCase() === i.name.toLowerCase(),
            );
            return (
              <div key={i.name} className="catalog-item">
                <Brand name={i.label} />
                <div className="grow">
                  <strong>{i.label}</strong>
                  <small>{i.name}</small>
                </div>
                <button
                  className="small"
                  disabled={
                    !!activity ||
                    (installed && !s.capabilities.includes('--name'))
                  }
                  onClick={() => show({ kind: 'install', item: i })}
                >
                  <Download />
                  {installed
                    ? s.capabilities.includes('--name')
                      ? '安装副本'
                      : '已安装'
                    : '安装'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

export function Backups() {
  const { s, show, activity } = useDesk();
  return (
    <>
      <Header title="备份与恢复" />
      <div className="setting">
        <div>
          <strong>备份发行版</strong>
          <small>已安装 {s.distros.length} 个发行版</small>
        </div>
        <button
          className="primary"
          onClick={() => show({ kind: 'export' })}
          disabled={!!activity || !s.distros.length}
        >
          <Archive />
          导出备份
        </button>
      </div>
      <div className="setting">
        <div>
          <strong>恢复为新实例</strong>
          <small>TAR、压缩 TAR、VHD 或 VHDX 文件</small>
        </div>
        <button onClick={() => show({ kind: 'import' })} disabled={!!activity}>
          <Import />
          导入备份
        </button>
      </div>
    </>
  );
}

export function System() {
  const { s, refresh, syncing, activity, confirm, machine } = useDesk();
  const diagnostics = [s.status, s.versionText].filter(Boolean).join('\n\n');
  return (
    <>
      <Header title="系统维护">
        <IconBtn
          title="刷新"
          icon={RefreshCw}
          onClick={refresh}
          spin={syncing}
          disabled={syncing}
        />
        <button
          disabled={!!activity}
          onClick={() =>
            confirm(
              { kind: 'shutdown' },
              '将立即关闭所有发行版和 WSL 2 虚拟机，请先保存工作。',
              true,
            )
          }
        >
          <Power />
          关闭 WSL
        </button>
        <button
          className="primary"
          disabled={!!activity}
          onClick={() =>
            confirm(
              { kind: 'update' },
              '检查并安装最新稳定版 WSL。系统可能会请求管理员权限。',
            )
          }
        >
          <Download />
          更新 WSL
        </button>
      </Header>
      {s.error && (
        <p className="warning">
          <TriangleAlert />
          {s.error}
        </p>
      )}
      <div className="setting">
        <div>
          <strong>默认安装版本</strong>
          <small>新安装的发行版</small>
        </div>
        <select
          aria-label="默认安装版本"
          disabled={!!activity}
          value={s.defaultVersion || ''}
          onChange={(e) => {
            const version = +e.target.value as Version;
            confirm(
              { kind: 'defaultVersion', version },
              `将新发行版的默认版本改为 WSL ${version}，不转换现有发行版。`,
            );
          }}
        >
          {!s.defaultVersion && (
            <option value="" disabled>
              选择版本
            </option>
          )}
          <option value="2">WSL 2</option>
          <option value="1" disabled={!supportsWsl1(s.status)}>
            WSL 1
          </option>
        </select>
      </div>
      {(s.error || !s.version) && (
        <div className="setting">
          <strong>安装 WSL 组件</strong>
          <button
            disabled={!!activity}
            onClick={() =>
              confirm(
                { kind: 'setup' },
                '安装 WSL 所需的系统组件，不附带发行版。可能需要管理员权限和重启 Windows。',
              )
            }
          >
            <PackagePlus />
            安装 WSL
          </button>
        </div>
      )}
      <div className="setting">
        <div>
          <strong>{machine?.hostname}</strong>
          <small>{machine?.os}</small>
        </div>
        <span>
          {machine?.cores} 逻辑处理器 · {bytes(machine?.memory)} 内存
        </span>
      </div>
      <div className="line split section-title">
        <h2>状态与版本</h2>
        <CopyButton value={diagnostics} />
      </div>
      <pre>{diagnostics || '暂无版本信息'}</pre>
    </>
  );
}
