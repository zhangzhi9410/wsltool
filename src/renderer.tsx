import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Archive,
  Boxes,
  CheckCircle2,
  CircleAlert,
  Container,
  HardDrive,
  LoaderCircle,
  Monitor,
  Moon,
  PackagePlus,
  ServerCog,
  Settings,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  actionLabels,
  type Action,
  type Activity,
  type Machine,
  type Snapshot,
} from './shared';
import {
  Desk,
  Header,
  IconBtn,
  Loading,
  message,
  type DialogSpec,
  type Page,
} from './ui/common';
import { Distros } from './ui/distros';
import { Dialogs } from './ui/dialogs';
import { Config } from './ui/config';
import { Health } from './ui/health';
import { Backups, Install, System } from './ui/pages';
import { Storage } from './ui/storage';
import { WslcPage } from './ui/wslc';
import { taskLabel } from './wslc';
import appIcon from './logo.svg';
import './index.css';

const nav: [Page, LucideIcon, string][] = [
  ['distros', Boxes, '发行版管理'],
  ['install', PackagePlus, '添加发行版'],
  ['backup', Archive, '备份与恢复'],
  ['config', SlidersHorizontal, 'WSL 配置'],
  ['storage', HardDrive, '磁盘与存储'],
  ['wslc', Container, 'WSL 容器'],
  ['health', Stethoscope, '诊断中心'],
  ['system', ServerCog, '系统维护'],
];
const initial: Snapshot = {
  distros: [],
  version: '',
  kernel: '',
  status: '',
  versionText: '',
  capabilities: [],
};

function Progress({ a }: { a: Activity }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const lines = a.output.trim().split(/[\r\n]/g);
  return (
    <div className="progress" role="status" aria-live="polite">
      <LoaderCircle className="spin" />
      <strong>{a.label}</strong>
      <small className="truncate grow">{lines.at(-1)}</small>
      <span>{Math.max(0, Math.floor((now - a.since) / 1000))} 秒</span>
    </div>
  );
}

function App() {
  const [page, go] = useState<Page>('distros');
  const [configName, setConfigName] = useState<string>();
  const [modal, show] = useState<DialogSpec | null>(null);
  const [s, setSnapshot] = useState(initial);
  const [machine, setMachine] = useState<Machine>();
  const [activity, setActivity] = useState<Activity | null>(null);
  const [configVersion, setConfigVersion] = useState(0);
  const [updated, setUpdated] = useState(0);
  const [syncing, setSync] = useState(true);
  const [dirty, setDirty] = useState(false);
  const navigate = (next: Page) => {
    if (page === next) return;
    if (next === 'config') setConfigName(undefined);
    if (dirty) show({ kind: 'discard', to: next });
    else go(next);
  };
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  const [toast, setToast] = useState<{ text: string; err?: boolean }>();
  const [mode, setMode] = useState(localStorage.mode || 'light');
  const [interval, setRate] = useState(Number(localStorage.rate ?? 10));
  const [autoDark, setDark] = useState(
    matchMedia('(prefers-color-scheme:dark)').matches,
  );
  const dark = mode === 'dark' || (mode === 'auto' && autoDark);
  const syncId = useRef(0);
  const toastId = useRef<number>(0);
  function notice(text: string, err = false) {
    setToast({ text, err });
    clearTimeout(toastId.current);
    toastId.current = window.setTimeout(
      () => setToast(undefined),
      err ? 8000 : 3500,
    );
  }
  function dismissSuccess() {
    if (toast && !toast.err) setToast(undefined);
  }
  async function refresh(full = true) {
    const id = ++syncId.current;
    setSync(true);
    try {
      const snapshot = full
        ? await window.desk.discover()
        : { distros: await window.desk.list() };
      if (id === syncId.current) {
        setSnapshot((old) => ({ ...old, error: undefined, ...snapshot }));
        setUpdated(Date.now());
      }
    } catch (e) {
      notice(message(e), true);
    } finally {
      if (id === syncId.current) setSync(false);
    }
  }
  useEffect(() => {
    const unsub = window.desk.onActivity(setActivity);
    void window.desk.activity().then(setActivity);
    void window.desk.machine().then(setMachine);
    void refresh();
    const mq = matchMedia('(prefers-color-scheme:dark)');
    const check = () => setDark(mq.matches);
    mq.addEventListener('change', check);
    return () => {
      unsub();
      mq.removeEventListener('change', check);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.mode = dark ? 'dark' : 'light';
    window.desk.theme(dark);
    localStorage.mode = mode;
  }, [mode, dark]);
  useEffect(() => {
    localStorage.rate = String(interval);
    if (!interval || syncing || activity || s.error || page !== 'distros')
      return;
    let disposed = false,
      inFlight = false;
    const tick = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const distros = await window.desk.list();
        if (!disposed) {
          setSnapshot((old) => ({ ...old, distros }));
          setUpdated(Date.now());
        }
      } catch (e) {
        if (!disposed) notice(message(e), true);
      } finally {
        inFlight = false;
      }
    };
    const id = setInterval(tick, interval * 1000);
    window.addEventListener('focus', tick);
    return () => {
      disposed = true;
      clearInterval(id);
      window.removeEventListener('focus', tick);
    };
  }, [interval, syncing, activity, s.error, page]);

  async function run(action: Action) {
    if (activity) return false;
    show(null);
    const label =
      action.kind === 'wslc'
        ? taskLabel(action.task)
        : actionLabels[action.kind];
    setActivity({
      label,
      since: Date.now(),
      output: '',
    });
    try {
      notice(await window.desk.run(action));
      if ('revision' in action) setConfigVersion((version) => version + 1);
      if (action.kind === 'importInPlace') go('distros');
      else if (action.kind === 'install' || action.kind === 'import')
        go((current) => (current === 'install' ? 'distros' : current));
      return true;
    } catch (e) {
      show({
        kind: 'error',
        title: `${label}失败`,
        name: 'name' in action ? action.name : undefined,
        detail: message(e),
      });
      return false;
    } finally {
      setActivity(null);
      if (
        action.kind !== 'save' &&
        action.kind !== 'restore' &&
        action.kind !== 'wslc'
      )
        await refresh(
          !!s.error ||
            ['setup', 'update', 'defaultVersion'].includes(action.kind),
        );
    }
  }
  const ctx = {
    s,
    configVersion,
    machine,
    activity,
    go,
    show,
    run,
    notice,
    refresh,
    syncing,
    setDirty,
    configure: (name: string) => {
      show(null);
      setConfigName(name);
      go('config');
    },
    confirm: (action: Action, text: string, danger = false) =>
      show({ kind: 'confirm', action, text, danger }),
  };
  return (
    <Desk.Provider value={ctx}>
      <div className="titlebar">
        <img src={appIcon} alt="" />
        WSL Desk
      </div>
      <div
        className="workspace"
        onClickCapture={dismissSuccess}
        onInputCapture={dismissSuccess}
      >
        <aside>
          <nav>
            {nav.map(([key, Icon, title], i) => (
              <button
                key={key}
                className={
                  (key === page ? 'selected ' : '') + (i === 3 ? 'group' : '')
                }
                aria-current={key === page ? 'page' : undefined}
                onClick={() => navigate(key)}
              >
                <Icon />
                {title}
              </button>
            ))}
          </nav>
          <div className="bottom">
            <button
              className={page === 'settings' ? 'selected' : ''}
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => navigate('settings')}
            >
              <Settings />
              应用设置
            </button>
          </div>
        </aside>
        <main>
          {activity && <Progress a={activity} />}
          <div className="scroll" key={page}>
            <div className="content">
              {!updated && syncing ? (
                <Loading text="正在读取 WSL 状态" />
              ) : page === 'distros' ? (
                <Distros />
              ) : page === 'install' ? (
                <Install />
              ) : page === 'backup' ? (
                <Backups />
              ) : page === 'system' ? (
                <System />
              ) : page === 'config' ? (
                <Config initialName={configName} />
              ) : page === 'storage' ? (
                <Storage />
              ) : page === 'wslc' ? (
                <WslcPage />
              ) : page === 'health' ? (
                <Health />
              ) : (
                <>
                  <Header title="应用设置" />
                  <div className="setting">
                    外观
                    <div className="tabs">
                      {(
                        [
                          ['light', '浅色', Sun],
                          ['dark', '深色', Moon],
                          ['auto', '跟随系统', Monitor],
                        ] as const
                      ).map(([key, label, Icon]) => (
                        <button
                          key={key}
                          className={mode === key ? 'active' : ''}
                          aria-pressed={mode === key}
                          onClick={() => setMode(key)}
                        >
                          <Icon />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="setting">
                    发行版状态刷新间隔
                    <select
                      value={interval}
                      onChange={(e) => setRate(+e.target.value)}
                    >
                      {[5, 10, 30, 60, 0].map((n) => (
                        <option key={n} value={n}>
                          {n ? `${n} 秒` : '手动刷新'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="setting">
                    <div className="line">
                      <img src={appIcon} width="23" alt="" />
                      WSL Desk
                    </div>
                    v{machine?.appVersion}
                  </div>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
      <div className="statusbar">
        <span className={'state ' + (updated && !s.error ? 'running' : '')}>
          <i />
          {s.error ? 'WSL 异常' : updated ? 'WSL 就绪' : '连接中'}
        </span>
        {s.kernel && <span>内核 {s.kernel}</span>}
        <span className="grow" />
        {updated > 0 && (
          <span>
            上次刷新{' '}
            {new Date(updated).toLocaleTimeString('zh-CN', { hour12: false })}
          </span>
        )}
      </div>
      {modal && <Dialogs spec={modal} key={modal.kind} />}
      {toast && (
        <div role="status" className="toast">
          {toast.err ? (
            <CircleAlert className="red" />
          ) : (
            <CheckCircle2 className="green" />
          )}
          {toast.text}
          <IconBtn title="关闭" icon={X} onClick={() => setToast(undefined)} />
        </div>
      )}
    </Desk.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
