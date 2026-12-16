import { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Box,
  Boxes,
  Cable,
  Container,
  Download,
  FileArchive,
  FileText,
  FolderInput,
  HardDrive,
  Info,
  Network,
  PackagePlus,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  RotateCw,
  SearchX,
  Square,
  SquareTerminal,
  Tag,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react';
import {
  resourceNames,
  type Resource,
  type ResourceKind,
  type WslcStatus,
  type WslcTask,
} from '../wslc';
import {
  CopyButton,
  Empty,
  Header,
  IconBtn,
  Loading,
  message,
  SearchBox,
  useDesk,
} from './common';
import { WslcDialogs, type WslcDialog } from './wslc-dialogs';
import { WslcSettings } from './wslc-settings';
import './wslc.css';

const tabs = { ...resourceNames, session: '会话', settings: '容器设置' };
type Tab = keyof typeof tabs;
const icons = {
  container: Container,
  image: Box,
  network: Network,
  volume: HardDrive,
};
type Open = (value: WslcDialog) => void;

function ResourceLine({
  row: r,
  open,
  disabled,
}: {
  row: Resource;
  open: Open;
  disabled: boolean;
}) {
  const kind = r.kind;
  const Icon = icons[kind];
  const detail = () =>
    open({
      type: 'view',
      title: r.name,
      request: { view: 'inspect', resource: kind, target: r.target },
    });
  const action = (op: 'start' | 'stop' | 'restart') =>
    open({ type: 'lifecycle', row: r, op });
  return (
    <div className="wc-row">
      <button
        className="flat wc-object"
        disabled={disabled}
        title={r.name}
        onClick={detail}
      >
        <Icon />
        <span className="grow">
          <strong className="truncate">{r.name}</strong>
          <small className="truncate" title={r.detail}>
            {r.detail || r.id}
          </small>
        </span>
      </button>
      <div className="wc-meta">
        {r.status && (
          <span
            className={
              kind === 'container' ? `state ${r.running ? 'running' : ''}` : ''
            }
          >
            {kind === 'container' && <i />}
            <span className="truncate" title={r.status}>
              {r.status}
            </span>
          </span>
        )}
        {r.extra && (
          <small className="truncate" title={r.extra}>
            {r.extra}
          </small>
        )}
      </div>
      <div className="line end wc-actions">
        {kind === 'container' && (
          <>
            <button
              className={r.running ? 'small stop' : 'small soft'}
              onClick={() => action(r.running ? 'stop' : 'start')}
              disabled={disabled}
            >
              {r.running ? <Square /> : <Play />}
              {r.running ? '停止' : '启动'}
            </button>
            {r.running && (
              <>
                <IconBtn
                  icon={RotateCw}
                  title="重启容器"
                  disabled={disabled}
                  onClick={() => action('restart')}
                />
                <IconBtn
                  icon={SquareTerminal}
                  title="打开容器终端"
                  disabled={disabled}
                  onClick={() => open({ type: 'shell', row: r })}
                />
                <IconBtn
                  icon={Activity}
                  title="资源占用"
                  disabled={disabled}
                  onClick={() =>
                    open({
                      type: 'view',
                      title: `资源占用 · ${r.name}`,
                      request: { view: 'stats', target: r.target },
                    })
                  }
                />
              </>
            )}
            <IconBtn
              icon={FileText}
              title="最近 200 行日志"
              disabled={disabled}
              onClick={() =>
                open({
                  type: 'view',
                  title: `日志 · ${r.name}`,
                  request: { view: 'logs', target: r.target },
                })
              }
            />
          </>
        )}
        {kind === 'image' && (
          <>
            <button
              className="small soft"
              disabled={disabled}
              onClick={() => open({ type: 'run', image: r.target })}
            >
              <Play />
              运行
            </button>
            <IconBtn
              icon={Tag}
              title="添加标签"
              disabled={disabled}
              onClick={() => open({ type: 'tag', row: r })}
            />
          </>
        )}
        {kind === 'network' && (
          <>
            <IconBtn
              icon={Cable}
              title="连接容器"
              disabled={disabled}
              onClick={() => open({ type: 'connect', row: r })}
            />
            <IconBtn
              icon={Unplug}
              title="断开容器"
              disabled={disabled}
              onClick={() => open({ type: 'disconnect', row: r })}
            />
          </>
        )}
        {(kind === 'container' || kind === 'image') && (
          <IconBtn
            icon={Upload}
            title={kind === 'image' ? '保存镜像归档' : '导出容器文件系统'}
            disabled={disabled}
            onClick={() =>
              open({
                type: 'archive',
                op: kind === 'image' ? 'save' : 'export',
                row: r,
              })
            }
          />
        )}
        <IconBtn
          icon={Info}
          title="查看详情"
          disabled={disabled}
          onClick={detail}
        />
        <IconBtn
          icon={Trash2}
          title={r.running ? '请先停止容器' : `删除${resourceNames[kind]}`}
          disabled={disabled || r.running}
          onClick={() => open({ type: 'remove', row: r })}
        />
      </div>
    </div>
  );
}

function Listing({
  kind,
  open,
  epoch,
  retry,
}: {
  kind: ResourceKind;
  open: Open;
  epoch: number;
  retry: () => void;
}) {
  const { activity } = useDesk();
  const [rows, setRows] = useState<Resource[]>([]);
  const [q, search] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    window.desk
      .wslcList(kind)
      .then(
        (data) => {
          if (active) setRows(data);
        },
        (e) => {
          if (active) setError(message(e));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kind, epoch]);
  const busy = loading || !!activity;
  const query = q.trim().toLowerCase();
  const found = rows.filter((r) =>
    [r.name, r.id, r.detail, r.status, r.extra]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );
  return (
    <>
      <div className="toolbar wc-tools">
        {kind === 'container' && (
          <button
            disabled={busy}
            className="primary"
            onClick={() => open({ type: 'run' })}
          >
            <Play />
            运行容器
          </button>
        )}
        {kind === 'image' && (
          <>
            <button
              disabled={busy}
              className="primary"
              onClick={() => open({ type: 'pull' })}
            >
              <Download />
              拉取镜像
            </button>
            <button disabled={busy} onClick={() => open({ type: 'build' })}>
              <PackagePlus />
              构建
            </button>
            <button
              disabled={busy}
              onClick={() => open({ type: 'archive', op: 'load' })}
            >
              <FileArchive />
              加载归档
            </button>
            <button
              disabled={busy}
              onClick={() => open({ type: 'archive', op: 'import' })}
            >
              <FolderInput />
              导入文件系统
            </button>
          </>
        )}
        {(kind === 'network' || kind === 'volume') && (
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              open({
                type: kind === 'network' ? 'createNetwork' : 'createVolume',
              })
            }
          >
            <Plus />
            创建{resourceNames[kind]}
          </button>
        )}
        <SearchBox
          value={q}
          set={search}
          placeholder={`搜索${resourceNames[kind]}`}
        />
      </div>
      {loading ? (
        <Loading />
      ) : error ? (
        <div className="warning line split" role="alert">
          <span className="grow">{error}</span>
          <button disabled={busy} onClick={retry}>
            <RefreshCw />
            重试
          </button>
        </div>
      ) : (
        <div className="table">
          <div className="wc-heading">
            {resourceNames[kind]} · {found.length}
            {query && ` / ${rows.length}`}
            {kind === 'container' &&
              `　运行中 ${found.filter((r) => r.running).length}`}
          </div>
          {found.length ? (
            found.map((r, i) => (
              <ResourceLine
                key={`${r.target}:${i}`}
                row={r.name ? r : { ...r, name: r.id }}
                open={open}
                disabled={busy}
              />
            ))
          ) : (
            <Empty
              icon={query ? SearchX : icons[kind]}
              text={query ? '没有匹配项' : `暂无${resourceNames[kind]}`}
            >
              {query && <button onClick={() => search('')}>清除筛选</button>}
            </Empty>
          )}
        </div>
      )}
    </>
  );
}

export function WslcPage() {
  const { run, go, notice, activity } = useDesk();
  const [tab, select] = useState<Tab>('container');
  const [status, setStatus] = useState<WslcStatus>();
  const [connected, connect] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [dialog, open] = useState<WslcDialog | null>(null);
  const [dirty, setDirty] = useState(false);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let active = true;
    setChecking(true);
    window.desk
      .wslcStatus()
      .then(
        (r) => {
          if (active) setStatus(r);
        },
        (e) => {
          if (active)
            setStatus({ version: '', sessions: '', error: message(e) });
        },
      )
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [epoch]);
  function refresh() {
    setEpoch((n) => n + 1);
  }
  async function execute(task: WslcTask) {
    open(null);
    if (task.op === 'terminate') connect(false);
    const success = await run({ kind: 'wslc', task });
    // A failed write must leave the draft and its original revision intact.
    if (success || !('revision' in task)) refresh();
  }
  const settings = tab === 'settings';
  const sessions =
    status?.sessions && !/Found 0 sessions\b/i.test(status.sessions)
      ? status.sessions
      : '暂无活动会话';
  return (
    <div className="wc-page">
      <Header title="WSL 容器">
        {status?.version && <small>WSLC {status.version}</small>}
        <button
          className="link"
          onClick={() =>
            window.desk
              .wslcDocs(settings)
              .catch((e) => notice(message(e), true))
          }
        >
          <BookOpen />
          微软文档
        </button>
        <IconBtn
          icon={RefreshCw}
          title="刷新容器状态"
          onClick={refresh}
          spin={checking}
          disabled={checking || dirty || !!activity}
        />
      </Header>
      <div className="line wc-tabs">
        <div className="tabs">
          {(Object.keys(tabs) as Tab[]).map((key) => (
            <button
              key={key}
              disabled={(dirty || !!activity) && tab !== key}
              data-tab={key}
              aria-pressed={tab === key}
              className={tab === key ? 'active' : ''}
              onClick={() => select(key)}
            >
              {tabs[key]}
            </button>
          ))}
        </div>
        {connected && !settings && (
          <button
            className="link"
            disabled={!!activity}
            onClick={() => connect(false)}
            title="停止查询，不终止会话"
          >
            <Unplug />
            断开查看
          </button>
        )}
      </div>
      {status?.warning && tab !== 'settings' && (
        <p className="warning">
          {status.warning}
          <button disabled={!!activity} onClick={() => select('settings')}>
            打开容器设置
          </button>
        </p>
      )}
      {settings ? (
        <WslcSettings
          key={epoch}
          onDirty={setDirty}
          submit={execute}
          retry={refresh}
        />
      ) : !status ? (
        <Loading />
      ) : !status.version ? (
        <Empty icon={Container} text={status.error || '未找到 WSLC'}>
          <button onClick={() => go('system')}>系统维护</button>
        </Empty>
      ) : tab === 'session' ? (
        <>
          <div className="line split section-title">
            <h2>活动会话</h2>
            <CopyButton value={status.error || sessions} />
          </div>
          {status.error ? (
            <p className="warning">{status.error}</p>
          ) : (
            <pre>{sessions}</pre>
          )}
          <div className="line wc-session">
            <h2 className="grow">默认会话</h2>
            <button
              disabled={!!activity}
              onClick={() =>
                open({
                  type: 'view',
                  title: '系统信息',
                  request: { view: 'info' },
                })
              }
              title="查询可能启动默认会话"
            >
              <Info />
              {connected ? '系统信息' : '连接并查看系统信息'}
            </button>
            <button
              className="red"
              disabled={!!activity}
              onClick={() => open({ type: 'terminate' })}
            >
              <Power />
              终止默认会话
            </button>
          </div>
        </>
      ) : !connected ? (
        <div className="wc-disconnected">
          <div className="line split">
            <h2>默认会话</h2>
            <small>WSL Container</small>
          </div>
          {status.error ? (
            <p className="warning">{status.error}</p>
          ) : (
            <pre>{sessions}</pre>
          )}
          <Empty icon={Boxes} text="连接可能启动容器虚拟机并创建存储磁盘。">
            <button
              className="primary"
              disabled={!!activity}
              onClick={() => connect(true)}
            >
              <Plug />
              连接并读取{resourceNames[tab]}
            </button>
          </Empty>
        </div>
      ) : (
        <Listing
          key={tab}
          kind={tab}
          open={open}
          epoch={epoch}
          retry={refresh}
        />
      )}
      {dialog && (
        <WslcDialogs spec={dialog} close={() => open(null)} submit={execute} />
      )}
    </div>
  );
}
