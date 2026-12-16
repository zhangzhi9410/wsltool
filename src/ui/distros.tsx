import { useState } from 'react';
import {
  Activity,
  Archive,
  Box,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  HardDrive,
  Import,
  Monitor,
  PackagePlus,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCw,
  SearchX,
  SlidersHorizontal,
  Square,
  SquareTerminal,
  Star,
  TriangleAlert,
} from 'lucide-react';
import { type Distro } from '../shared';
import {
  Brand,
  bytes,
  CopyButton,
  Empty,
  Header,
  IconBtn,
  SearchBox,
  useDesk,
} from './common';

function Row({ d, expand }: { d: Distro; expand: boolean }) {
  const { run, confirm, show, activity, configure } = useDesk();
  const [open, setOpen] = useState(expand);
  const { name, state, isDefault, version } = d;
  const running = state === 'running';
  const busy = !!activity || state === 'other';
  const root = `\\\\wsl.localhost\\${name}\\`;
  return (
    <section className={'distro' + (open ? ' expanded' : '')}>
      <div className="cols row">
        <button
          className="flat distro-title"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          title={name}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
          <Brand name={name} />
          <strong className="truncate">{name}</strong>
          {isDefault && (
            <span className="default">
              <Star size={12} fill="currentColor" />
              默认
            </span>
          )}
        </button>
        <span className={'state ' + state}>
          <i />
          {running ? '运行中' : state === 'stopped' ? '已停止' : '处理中'}
        </span>
        <span>WSL {version}</span>
        <span>{version === 2 ? bytes(d.size) : '不适用'}</span>
        <div className="line end">
          <button
            className={'small ' + (running ? 'stop' : 'soft')}
            disabled={busy}
            onClick={() =>
              running
                ? confirm(
                    { kind: 'stop', name },
                    `将立即终止 ${name} 中的全部进程，请先保存工作。`,
                    true,
                  )
                : run({ kind: 'start', name })
            }
          >
            {running ? <Square /> : <Play />}
            {running ? '停止' : '启动'}
          </button>
          <IconBtn
            title={running ? '打开终端' : '启动并打开终端'}
            icon={SquareTerminal}
            disabled={busy}
            onClick={() => run({ kind: 'terminal', name })}
          />
          <IconBtn
            title={running ? '浏览 Linux 文件' : '启动并浏览 Linux 文件'}
            icon={FolderOpen}
            disabled={busy}
            onClick={() => run({ kind: 'files', name })}
          />
          <IconBtn
            title="更多操作"
            icon={Ellipsis}
            disabled={busy}
            onClick={() => show({ kind: 'more', d })}
          />
        </div>
      </div>
      {open && (
        <div className="details">
          <div className="properties">
            <div>
              <span>存储位置</span>
              <code title={d.location}>{d.location || '未获取'}</code>
              {d.location && <CopyButton value={d.location} />}
            </div>
            <div>
              <span>默认 UID</span>
              {d.uid ?? '未获取'}
            </div>
            <div>
              <span>Linux 文件</span>
              <code title={root}>{root}</code>
              <CopyButton value={root} />
            </div>
          </div>
          <div className="line detail-actions">
            <button disabled={busy} onClick={() => configure(name)}>
              <SlidersHorizontal />
              发行版配置
            </button>
            {running && (
              <button
                disabled={busy}
                onClick={() => show({ kind: 'runtime', d })}
              >
                <Activity />
                运行信息
              </button>
            )}
            <button
              disabled={busy || running}
              title={running ? '请先停止发行版再导出备份' : undefined}
              onClick={() => show({ kind: 'export', name })}
            >
              <Archive />
              导出备份
            </button>
            {running && (
              <button
                disabled={busy}
                onClick={() =>
                  confirm(
                    { kind: 'restart', name },
                    `将终止 ${name} 中的所有进程并重新启动，请先保存工作。`,
                  )
                }
              >
                <RotateCw />
                重启
              </button>
            )}
            {!isDefault && (
              <button
                disabled={busy}
                onClick={() => run({ kind: 'setDefault', name })}
              >
                <Star />
                设为默认
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => run({ kind: 'root', name })}
              title="将以 root 身份启动发行版"
            >
              <SquareTerminal />
              Root 终端
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => show({ kind: 'more', d })}
            >
              管理发行版
              <ChevronRight />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function Distros() {
  const { s, refresh, syncing, confirm, go, show, activity } = useDesk();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const visible = s.distros.filter(
    (d) =>
      (filter === 'all' || d.state === filter) &&
      d.name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  const running = s.distros.filter((d) => d.state === 'running').length;
  const disks = s.distros.filter((d) => d.size !== undefined);
  return (
    <>
      <Header title="发行版管理">
        <IconBtn
          icon={RefreshCw}
          spin={syncing}
          title="刷新状态"
          disabled={syncing}
          onClick={refresh}
        />
        <button
          disabled={!!activity || !running}
          onClick={() =>
            confirm(
              { kind: 'shutdown' },
              '所有运行中的发行版和 WSL 2 虚拟机都会立即关闭，请先保存工作。',
              true,
            )
          }
        >
          <Power />
          全部关闭
        </button>
        <button className="primary" onClick={() => go('install')}>
          <Plus />
          添加发行版
        </button>
      </Header>
      {s.error ? (
        <Empty icon={TriangleAlert} text={s.error}>
          <button onClick={() => go('system')}>查看 WSL 状态</button>
        </Empty>
      ) : (
        <>
          <div className="overview">
            <div>
              <span className="tint mint">
                <Activity />
              </span>
              <div>
                <small>运行中 / 已安装</small>
                <b>
                  {running} <em>/ {s.distros.length}</em>
                </b>
              </div>
            </div>
            <div title="已读取的 WSL 2 虚拟磁盘文件大小合计">
              <span className="tint blue">
                <HardDrive />
              </span>
              <div>
                <small>虚拟磁盘占用</small>
                <b>
                  {disks.length
                    ? bytes(disks.reduce((n, d) => n + d.size!, 0))
                    : '—'}
                </b>
              </div>
            </div>
            <div>
              <span className="tint violet">
                <Monitor />
              </span>
              <div>
                <small>WSL 版本</small>
                <b>{s.version || '系统内置'}</b>
              </div>
            </div>
          </div>
          <div className="toolbar">
            <div className="tabs">
              {[
                ['all', '全部'],
                ['running', '运行中'],
                ['stopped', '已停止'],
              ].map(([k, label]) => (
                <button
                  key={k}
                  className={filter === k ? 'active' : ''}
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
            <SearchBox value={q} set={setQ} />
            <button onClick={() => show({ kind: 'import' })}>
              <Import />
              导入
            </button>
          </div>
          <div className="table">
            <div className="cols headings">
              <span>发行版名称</span>
              <span>状态</span>
              <span>版本</span>
              <span>虚拟磁盘</span>
              <span>操作</span>
            </div>
            {visible.map((d) => (
              <Row d={d} key={d.name} expand={s.distros.length === 1} />
            ))}
            {!visible.length &&
              (s.distros.length ? (
                <Empty icon={SearchX} text="没有匹配的发行版">
                  <button
                    onClick={() => {
                      setQ('');
                      setFilter('all');
                    }}
                  >
                    清除筛选
                  </button>
                </Empty>
              ) : (
                <Empty icon={Box} text="还没有安装发行版">
                  <button className="primary" onClick={() => go('install')}>
                    <PackagePlus />
                    在线安装
                  </button>
                </Empty>
              ))}
          </div>
        </>
      )}
    </>
  );
}
