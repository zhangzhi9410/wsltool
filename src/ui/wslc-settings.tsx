import { useEffect, useState } from 'react';
import { FileSliders, RefreshCw, Save, Undo2, X } from 'lucide-react';
import type { WslcTask } from '../wslc';
import { WSLC_FIELDS, validateWslc } from '../wslc-fields';
import type { ConfigState, ConfigValues } from '../config-fields';
import { ConfigRow } from './config-row';
import { CopyButton, Empty, Loading, message, Modal, useDesk } from './common';

export function WslcSettings({
  submit,
  retry,
  onDirty,
}: {
  submit: (task: Extract<WslcTask, { revision: string }>) => void;
  retry: () => void;
  onDirty: (v: boolean) => void;
}) {
  const { activity, setDirty, machine } = useDesk();
  const [state, setState] = useState<ConfigState>();
  const [values, set] = useState<ConfigValues>({});
  const [error, fail] = useState('');
  const [confirm, prompt] = useState<'settings' | 'restoreSettings'>();
  useEffect(() => {
    let live = true;
    window.desk.wslcSettings().then(
      (data) => {
        if (live) {
          setState(data);
          set(data.values);
        }
      },
      (e) => {
        if (live) fail(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const changes = Object.fromEntries(
    Object.entries(values).filter(([k, v]) => v !== (state?.values[k] ?? '')),
  );
  const count = Object.keys(changes).length;
  useEffect(() => {
    onDirty(!!count);
    setDirty(!!count);
    return () => {
      setDirty(false);
      onDirty(false);
    };
  }, [setDirty, onDirty, count]);
  const problems: ConfigValues = {};
  for (const [k, v] of Object.entries(changes)) {
    try {
      validateWslc({ [k]: v });
    } catch (e) {
      problems[k] = message(e);
    }
  }
  if (machine && Number(changes['session.cpuCount']) > machine.cores)
    problems['session.cpuCount'] = `本机仅有 ${machine.cores} 个逻辑处理器。`;
  const invalid = Object.keys(problems);
  if (error)
    return (
      <Empty icon={FileSliders} text={error}>
        <button onClick={retry} disabled={!!activity}>
          <RefreshCw />
          重新读取
        </button>
      </Empty>
    );
  if (!state) return <Loading />;
  const entries = Object.entries(WSLC_FIELDS);
  const groups = Array.from(new Set(entries.map(([, f]) => f.group)));
  return (
    <div className="wc-settings">
      {state.emptyFile && (
        <div className="warning wc-settings-warning">
          <span className="grow">
            settings.yaml 是空文件，WSLC 会提示 YAML 无效。
            {count
              ? '保存更改即可修复。'
              : '可以写入空映射，继续使用默认设置。'}
          </span>
          <button
            disabled={!!activity || !!count}
            onClick={() =>
              submit({ op: 'repairSettings', revision: state.revision })
            }
          >
            修复空文件
          </button>
        </div>
      )}
      <div className="line wc-config-controls">
        <code className="truncate" title={state.path}>
          {state.path}
        </code>
        <CopyButton value={state.path} />
        {!state.exists && <small>尚未创建</small>}
        <div className="grow" />
        {!!invalid.length && (
          <button
            className="link small invalid-summary"
            disabled={!!activity}
            onClick={() =>
              document.getElementById('field-' + invalid[0])?.focus()
            }
          >
            有 {invalid.length} 项需要修正，查看首项
          </button>
        )}
        {!!count && (
          <button
            className="link"
            disabled={!!activity}
            onClick={() => set(state.values)}
          >
            <X />
            放弃更改
          </button>
        )}
        <button
          disabled={!!count || !!activity || !state.backup}
          onClick={() => prompt('restoreSettings')}
        >
          <Undo2 />
          恢复备份
        </button>
        <button
          className="primary"
          disabled={!count || !!activity || !!invalid.length}
          onClick={() => prompt('settings')}
        >
          <Save />
          保存更改{count ? ` (${count})` : ''}
        </button>
      </div>
      {groups.map((group) => (
        <section className="fields" key={group}>
          <h2>{group}</h2>
          {entries
            .filter(([, f]) => f.group === group)
            .map(([k, f]) => (
              <ConfigRow
                key={k}
                id={k}
                field={f}
                values={values}
                set={(v) => set((old) => ({ ...old, [k]: v }))}
                disabled={!!activity}
                changed={Object.hasOwn(changes, k)}
                error={problems[k]}
                showDrv={false}
              />
            ))}
        </section>
      ))}
      {confirm && (
        <Modal
          close={() => prompt(undefined)}
          title={confirm === 'settings' ? '核对容器设置' : '恢复容器设置'}
          button={confirm === 'settings' ? '确认保存' : '确认恢复'}
          submit={() => {
            prompt(undefined);
            submit(
              confirm === 'settings'
                ? { op: confirm, revision: state.revision, changes }
                : { op: confirm, revision: state.revision },
            );
          }}
        >
          {confirm === 'settings' && (
            <div className="config-review">
              {Object.entries(changes).map(([k, v]) => (
                <div key={k}>
                  <strong>{WSLC_FIELDS[k].label}</strong>
                  <code>{k}</code>
                  <div>
                    <span>{state.values[k] || '默认'}</span> →{' '}
                    <b>{v || '默认'}</b>
                  </div>
                </div>
              ))}
            </div>
          )}
          {(confirm === 'restoreSettings' ||
            Object.hasOwn(changes, 'session.storagePath')) && (
            <p className="warning">
              存储目录变更后将使用另一套存储。不会迁移旧镜像和容器。
            </p>
          )}
          {changes['session.defaultBindingAddress'] === '0.0.0.0' && (
            <p className="warning">新发布的端口将默认监听所有网络接口。</p>
          )}
          <p>
            {state.exists && !state.emptyFile && '当前文件将自动备份。'}
            默认绑定地址和凭据存储在下一条命令生效，其余设置在下次会话启动时生效。当前会话不会被强制终止。
          </p>
        </Modal>
      )}
    </div>
  );
}
