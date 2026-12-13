import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Box,
  FileSliders,
  ListFilter,
  Monitor,
  Play,
  RefreshCw,
  Save,
  SearchX,
  Undo2,
  X,
} from 'lucide-react';
import {
  fieldsFor,
  normalizedValue,
  sizeInBytes,
  validateConfigChanges,
  type ConfigState,
  type ConfigValues,
  type ConfigScope,
} from '../config-fields';
import { drvFields } from '../drvfs';
import {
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
import { ConfigRow } from './config-row';
import './config.css';

const drvSearch =
  'drvfs ' +
  Object.entries(drvFields)
    .map(([k, [label]]) => `${k} ${label}`)
    .join(' ');

export function Config({ initialName }: { initialName?: string }) {
  const { s } = useDesk();
  const [name, selectName] = useState(
    initialName ||
      s.distros.find((d) => d.isDefault)?.name ||
      s.distros[0]?.name ||
      '',
  );
  const [scope, setScope] = useState<ConfigScope>(
    initialName ? 'distro' : 'global',
  );
  return (
    <Editor
      key={scope === 'global' ? 'global' : `distro:${name}`}
      scope={scope}
      name={name}
      onScope={setScope}
      onName={selectName}
    />
  );
}

type EditorProps = {
  scope: ConfigScope;
  name: string;
  onScope: (scope: ConfigScope) => void;
  onName: (name: string) => void;
};
function Editor({ scope, name, onScope, onName }: EditorProps) {
  const {
    s,
    configVersion,
    machine,
    activity,
    show,
    confirm,
    notice,
    setDirty,
    refresh,
    syncing,
  } = useDesk();
  const global = scope === 'global';
  const distro = s.distros.find((d) => d.name === name);
  const ready = global || distro?.state === 'running';
  const fields = fieldsFor(scope);
  const groups = Array.from(new Set(Object.values(fields).map((f) => f.group)));
  const [group, selectGroup] = useState('');
  const [query, search] = useState('');
  const [onlyChanged, filter] = useState(false);
  const [state, setState] = useState<ConfigState>();
  const [values, setValues] = useState<ConfigValues>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(ready);
  const [attempt, retry] = useState(0);
  const loadedVersion = useRef(configVersion);
  const changes = Object.fromEntries(
    Object.entries(values).filter(([k, v]) => v !== (state?.values[k] ?? '')),
  );
  const count = Object.keys(changes).length;
  useEffect(() => {
    // Keep the draft and its original revision through a stop/start or failed save.
    if (count && loadedVersion.current === configVersion) return;
    if (!ready) {
      setState(undefined);
      setValues({});
      setError('');
      filter(false);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    const request = global
      ? window.desk.config()
      : window.desk.distroConfig(name);
    request
      .then(
        (data) => {
          if (!active) return;
          loadedVersion.current = configVersion;
          setState(data);
          setValues(data.values);
          filter(false);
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
  }, [ready, attempt, global, name, configVersion]);
  const errors: ConfigValues = {};
  for (const [k, v] of Object.entries(changes)) {
    try {
      validateConfigChanges({ [k]: v }, state?.values, scope);
    } catch (e) {
      errors[k] = message(e);
    }
  }
  if (machine && Number(changes.processors) > machine.cores)
    errors.processors = `处理器数不能超过 ${machine.cores}。`;
  if (machine && changes.memory && sizeInBytes(changes.memory) > machine.memory)
    errors.memory = '内存上限不能超过宿主机物理内存。';
  const invalid = Object.keys(errors).length;
  const disabled =
    !!activity || loading || !ready || !state || !!error || syncing;
  const locked = !!count || !!activity;
  useEffect(() => {
    setDirty(count > 0);
    return () => setDirty(false);
  }, [count, setDirty]);
  function save() {
    if (!state || invalid || !count || disabled) return;
    for (const key of Object.keys(changes))
      changes[key] = normalizedValue(fields[key], changes[key]);
    const revision = state.revision;
    show({
      kind: 'reviewConfig',
      before: state.values,
      existing: state.exists,
      action: global
        ? { kind: 'save', changes, revision }
        : { kind: 'saveDistro', changes, revision, name },
    });
  }
  function restore() {
    if (!state?.backup) return;
    const revision = state.revision;
    if (global)
      confirm(
        { kind: 'restore', revision },
        '将恢复上次的全局配置备份。当前文件会被备份。',
      );
    else
      show({
        kind: 'reviewConfig',
        before: state.values,
        existing: state.exists,
        action: { kind: 'restoreDistro', revision, name, rootConfirmed: false },
      });
  }
  function reload() {
    if (!global) void refresh();
    retry((n) => n + 1);
  }
  function top() {
    document.querySelector('.scroll')?.scrollTo({ top: 0 });
  }
  useEffect(top, [scope, name, group, query, onlyChanged]);
  const term = query.trim().toLowerCase();
  const showDrv = !!term && drvSearch.toLowerCase().includes(term);
  const entries = Object.entries(fields).filter(([k, f]) => {
    if (onlyChanged && !Object.hasOwn(changes, k)) return false;
    if (group && group !== f.group) return false;
    return (
      !term ||
      (k === 'automount.options' && showDrv) ||
      [
        k,
        global ? `${f.section}.${k}` : f.section,
        f.label,
        f.group,
        f.description,
        f.requires,
        ...(f.options || []),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  });
  const clearFilters = () => {
    search('');
    selectGroup('');
    filter(false);
  };
  const path =
    state?.path || (global ? '%USERPROFILE%\\.wslconfig' : '/etc/wsl.conf');
  return (
    <div className="config-editor">
      <div className="config-top">
        <Header title="WSL 配置">
          <button
            className="link"
            onClick={() =>
              window.desk
                .configDocs(scope)
                .catch((e) => notice(message(e), true))
            }
          >
            <BookOpen />
            微软文档
          </button>
          <IconBtn
            icon={RefreshCw}
            title="重新读取配置"
            spin={loading || syncing}
            disabled={loading || !!activity || (!!count && ready) || syncing}
            onClick={reload}
          />
          <button
            disabled={!state?.backup || disabled || !!count}
            onClick={restore}
          >
            <Undo2 />
            恢复备份
          </button>
          <button
            className="primary"
            disabled={!count || disabled || !!invalid}
            onClick={save}
          >
            <Save />
            保存更改{count ? ` (${count})` : ''}
          </button>
        </Header>
        <div className="config-toolbar line">
          <div className="tabs">
            <button
              aria-pressed={global}
              className={global ? 'active' : ''}
              disabled={locked && !global}
              onClick={() => onScope('global')}
            >
              <Monitor />
              全局设置
            </button>
            <button
              aria-pressed={!global}
              className={!global ? 'active' : ''}
              disabled={locked && global}
              onClick={() => onScope('distro')}
            >
              <Box />
              发行版设置
            </button>
          </div>
          <select
            aria-label="筛选设置组"
            value={group}
            onChange={(e) => selectGroup(e.target.value)}
          >
            <option value="">全部分组</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <button
            className={'ico' + (onlyChanged ? ' soft' : '')}
            title="仅查看改动"
            aria-label="仅查看改动"
            aria-pressed={onlyChanged}
            disabled={!count && !onlyChanged}
            onClick={() => {
              selectGroup('');
              search('');
              filter(!onlyChanged);
            }}
          >
            <ListFilter />
          </button>
          <SearchBox
            value={query}
            set={(q) => {
              search(q);
              selectGroup('');
              filter(false);
            }}
            placeholder="搜索名称或配置键"
          />
        </div>
        <div className="config-path line">
          {!global && (
            <select
              aria-label="选择发行版"
              disabled={locked || !s.distros.length}
              value={name}
              onChange={(e) => onName(e.target.value)}
            >
              {!distro && (
                <option value={name}>{name || '尚未安装发行版'}</option>
              )}
              {s.distros.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name} · WSL {d.version}
                </option>
              ))}
            </select>
          )}
          <code className="truncate" title={path}>
            {path}
          </code>
          <CopyButton value={path} />
          {state && !state.exists && <small>尚未创建</small>}
          <small className="match-count">
            {entries.length} / {Object.keys(fields).length} 项
          </small>
          {count > 0 && (
            <button
              className="link small"
              onClick={() => {
                setValues(ready ? state!.values : {});
                if (!ready) setState(undefined);
                filter(false);
              }}
              disabled={!!activity}
            >
              <X />
              放弃更改
            </button>
          )}
        </div>
        {invalid > 0 && (
          <button
            className="link small invalid-summary"
            onClick={() => {
              clearFilters();
              requestAnimationFrame(() =>
                document
                  .getElementById(`field-${Object.keys(errors)[0]}`)
                  ?.focus(),
              );
            }}
          >
            有 {invalid} 项需要修正，查看首项
          </button>
        )}
      </div>
      {!ready && (
        <div className="preview-hint line split">
          <span>
            {count
              ? '发行版不可用，已保留未保存的更改。'
              : distro
                ? `${distro.state === 'stopped' ? '发行版已停止' : '发行版不可用'}，仅显示文档默认值。`
                : '未选择已安装的发行版，仅显示文档默认值。'}
          </span>
          {distro?.state === 'stopped' && (
            <button
              className="small"
              disabled={!!activity || syncing}
              onClick={() =>
                confirm(
                  { kind: 'start', name },
                  `将启动 ${name} 并以 root 身份读取 /etc/wsl.conf 和配置备份。实例会保持运行，已有的启动命令可能执行。`,
                )
              }
            >
              <Play />
              启动并读取
            </button>
          )}
        </div>
      )}
      {loading ? (
        <Loading text="正在读取配置" />
      ) : error ? (
        <Empty icon={FileSliders} text={error}>
          <button onClick={reload}>
            <RefreshCw />
            重新读取
          </button>
        </Empty>
      ) : !entries.length ? (
        <Empty icon={SearchX} text="没有匹配的设置">
          <button onClick={clearFilters}>清除筛选</button>
        </Empty>
      ) : (
        groups.map((g) => {
          const rows = entries.filter(([, f]) => f.group === g);
          if (!rows.length) return null;
          return (
            <section key={g} className="fields">
              <div className="line">
                <h2>{g}</h2>
                {global && g === fields.memory.group && machine && (
                  <small>
                    本机：{machine.cores} 逻辑处理器，{bytes(machine.memory)}{' '}
                    内存
                  </small>
                )}
              </div>
              {rows.map(([k, f]) => (
                <ConfigRow
                  key={k}
                  id={k}
                  field={f}
                  version={global ? undefined : distro?.version}
                  values={values}
                  set={(value) => setValues((old) => ({ ...old, [k]: value }))}
                  disabled={disabled}
                  changed={Object.hasOwn(changes, k)}
                  error={errors[k]}
                  showDrv={showDrv}
                />
              ))}
            </section>
          );
        })
      )}
    </div>
  );
}
