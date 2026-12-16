import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Plus, RefreshCw, X } from 'lucide-react';
import {
  confirmationText,
  resourceNames,
  taskNames,
  taskSchema,
  type Resource,
  type WslcPicker,
  type WslcTask,
  type WslcView,
} from '../wslc';
import {
  CopyButton,
  IconBtn,
  Loading,
  message,
  Modal,
  SearchBox,
} from './common';

type SimpleDialog =
  | 'pull'
  | 'build'
  | 'createVolume'
  | 'createNetwork'
  | 'terminate';
export type WslcDialog =
  | { type: 'view'; title: string; request: WslcView }
  | { type: 'run'; image?: string }
  | { [K in SimpleDialog]: { type: K } }[SimpleDialog]
  | {
      type: 'tag' | 'shell' | 'remove' | 'connect' | 'disconnect';
      row: Resource;
    }
  | { type: 'lifecycle'; row: Resource; op: 'start' | 'stop' | 'restart' }
  | {
      type: 'archive';
      op: 'load' | 'import' | 'save' | 'export';
      row?: Resource;
    };
type Props = { close: () => void; submit: (task: WslcTask) => void };

function View({
  request,
  title,
  close,
}: {
  request: WslcView;
  title: string;
  close: () => void;
}) {
  const [data, set] = useState<string>();
  const [error, fail] = useState('');
  const [epoch, reload] = useState(0);
  const [query, search] = useState('');
  const output = useRef<HTMLPreElement>(null);
  const logs = request.view === 'logs';
  const term = query.trim().toLowerCase();
  const { visible, count } = useMemo(() => {
    if (!term || !data) return { visible: data || '', count: 0 };
    const matches = data
      .split('\n')
      .filter((line) => line.toLowerCase().includes(term));
    return { visible: matches.join('\n'), count: matches.length };
  }, [term, data]);
  const loading = !error && data === undefined;
  useLayoutEffect(() => {
    const el = output.current;
    if (el) el.scrollTop = logs && !term ? el.scrollHeight : 0;
  }, [logs, data, term]);
  useEffect(() => {
    let live = true;
    set(undefined);
    fail('');
    window.desk.wslcView(request).then(
      (value) => {
        if (live) set(value);
      },
      (e) => {
        if (live) fail(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [request, epoch]);
  return (
    <Modal wide title={title} close={close}>
      <div className="line wc-output-tools">
        {logs ? (
          <>
            <SearchBox value={query} set={search} placeholder="筛选日志行" />
            <small className="grow" role="status">
              {data && (term ? `匹配 ${count} 行` : '最近 200 行')}
            </small>
          </>
        ) : (
          <small className="grow">输出可能包含敏感信息，请谨慎分享。</small>
        )}
        <CopyButton
          value={error || visible}
          title={error ? '复制错误信息' : term ? '复制匹配行' : '复制全部内容'}
        />
        <IconBtn
          title="刷新内容"
          disabled={loading}
          spin={loading}
          icon={RefreshCw}
          onClick={() => reload((n) => n + 1)}
        />
      </div>
      <div className={logs ? 'wc-log-panel' : undefined}>
        {error ? (
          <p className="warning">{error}</p>
        ) : loading ? (
          <Loading />
        ) : visible ? (
          <pre className="wc-output" tabIndex={0} ref={output}>
            {visible}
          </pre>
        ) : (
          <div className="empty" role="status">
            {data ? '没有匹配的日志行' : '暂无日志'}
            {data && <button onClick={() => search('')}>清除筛选</button>}
          </div>
        )}
      </div>
      {logs && <small>日志可能包含敏感信息，请谨慎分享。</small>}
    </Modal>
  );
}

function Pick({
  kind,
  value,
  set,
}: {
  kind: WslcPicker;
  value: string;
  set: (v: string) => void;
}) {
  const [error, fail] = useState('');
  return (
    <label>
      {
        {
          bind: 'Windows 目录',
          tarIn: 'TAR 文件',
          tarOut: '保存到新文件',
          context: '构建上下文目录',
        }[kind]
      }
      <button
        className="path"
        title={value}
        onClick={async () => {
          try {
            fail('');
            const selected = await window.desk.wslcPick(kind);
            if (selected) set(selected);
          } catch (e) {
            fail(message(e));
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

function problem(t: WslcTask) {
  const result = taskSchema.safeParse(t);
  if (result.success) return '';
  const errors: Record<string, string> = {
    name: '名称只允许字母、数字、点、下划线和短横线。',
    image: '请填写有效的镜像名与标签。',
    memory: '内存格式示例：512M、2G。',
    cpus: 'CPU 数必须大于零。',
    environment: '环境变量每行一个，格式 KEY=VALUE。',
    publish: '主机和容器端口都必须在 1 至 65535 之间。',
    command: '请核对启动命令与参数。',
    mount: '请选择本地目录或填写卷名，目标为 Linux 绝对路径。',
    target: '请核对容器或镜像标识。',
    network: '请核对网络名称。',
  };
  return (
    errors[String(result.error.issues[0]?.path[0])] || '请检查名称及文件路径。'
  );
}

function Run({ close, submit, source }: { source?: string } & Props) {
  const [image, setImage] = useState(source || '');
  const [name, setName] = useState('');
  const [memory, setMemory] = useState('');
  const [cpus, setCpus] = useState('');
  const [network, setNetwork] = useState('');
  const [env, setEnv] = useState('');
  const [cmd, setCmd] = useState('');
  const [remove, setRemove] = useState(false);
  const [mount, setMount] = useState('');
  const [from, setFrom] = useState('');
  const [dest, setDest] = useState('');
  const [readOnly, setReadOnly] = useState(true);
  const [ports, setPorts] = useState<
    { host: string; container: string; protocol: 'tcp' | 'udp' }[]
  >([]);
  const lines = (text: string) => text.split(/\r?\n/).filter((s) => s.trim());
  const task: WslcTask = {
    op: 'run',
    image: image.trim(),
    name: name.trim() || undefined,
    network: network.trim() || undefined,
    cpus: cpus ? Number(cpus) : undefined,
    memory: memory.trim() || undefined,
    environment: lines(env),
    command: lines(cmd),
    mount: mount ? { source: from, dest, readOnly } : undefined,
    removeOnExit: remove,
    publish: ports.map((p) => ({
      host: Number(p.host),
      container: Number(p.container),
      protocol: p.protocol,
    })),
  };
  const error = image.trim() ? problem(task) : '';
  return (
    <Modal
      wide
      close={close}
      title="运行容器"
      button="后台运行"
      disabled={!image.trim() || !!error}
      submit={() => submit(task)}
    >
      <div className="wc-grid">
        <label>
          镜像
          <input
            value={image}
            onChange={(e) => setImage(e.target.value)}
            placeholder="nginx:latest"
          />
        </label>
        <label>
          容器名
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="自动命名"
          />
        </label>
        <label>
          CPU 上限
          <input
            value={cpus}
            type="number"
            min="0.01"
            step="0.1"
            placeholder="例如 1.5"
            onChange={(e) => setCpus(e.target.value)}
          />
        </label>
        <label>
          内存上限
          <input
            value={memory}
            placeholder="例如 512M"
            onChange={(e) => setMemory(e.target.value)}
          />
        </label>
      </div>
      <div className="line split">
        <strong>端口映射</strong>
        <button
          className="small"
          onClick={() =>
            setPorts([...ports, { host: '', container: '', protocol: 'tcp' }])
          }
        >
          <Plus />
          添加端口
        </button>
      </div>
      {ports.map((p, i) => (
        <div className="line wc-port" key={i}>
          <input
            type="number"
            aria-label="主机端口"
            min="1"
            max="65535"
            placeholder="主机端口"
            value={p.host}
            onChange={(e) =>
              setPorts(
                ports.map((v, j) =>
                  i === j ? { ...v, host: e.target.value } : v,
                ),
              )
            }
          />
          <span>→</span>
          <input
            type="number"
            aria-label="容器端口"
            min="1"
            max="65535"
            placeholder="容器端口"
            value={p.container}
            onChange={(e) =>
              setPorts(
                ports.map((v, j) =>
                  i === j ? { ...v, container: e.target.value } : v,
                ),
              )
            }
          />
          <select
            aria-label="协议"
            value={p.protocol}
            onChange={(e) =>
              setPorts(
                ports.map((v, j) =>
                  i === j
                    ? {
                        ...v,
                        protocol: e.target.value === 'udp' ? 'udp' : 'tcp',
                      }
                    : v,
                ),
              )
            }
          >
            <option value="tcp">TCP</option>
            <option value="udp">UDP</option>
          </select>
          <IconBtn
            title="移除端口"
            icon={X}
            onClick={() => setPorts(ports.filter((_, j) => i !== j))}
          />
        </div>
      ))}
      <div className="wc-grid">
        <label>
          网络
          <input
            value={network}
            onChange={(e) => setNetwork(e.target.value)}
            placeholder="默认网络"
          />
        </label>
        <label>
          挂载
          <select
            value={mount}
            onChange={(e) => {
              setMount(e.target.value);
              setFrom('');
              setReadOnly(true);
            }}
          >
            <option value="">不挂载</option>
            <option value="volume">命名卷</option>
            <option value="bind">Windows 目录</option>
          </select>
        </label>
        {mount && (
          <>
            {mount === 'bind' ? (
              <Pick kind="bind" value={from} set={setFrom} />
            ) : (
              <label>
                卷名
                <input
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  placeholder="app-data"
                />
              </label>
            )}
            <label>
              容器内路径
              <input
                value={dest}
                onChange={(e) => setDest(e.target.value)}
                placeholder="/data"
              />
            </label>
          </>
        )}
      </div>
      {mount && (
        <label className="check">
          <input
            type="checkbox"
            checked={readOnly}
            onChange={(e) => setReadOnly(e.target.checked)}
          />
          只读挂载
        </label>
      )}
      {mount === 'bind' && !readOnly && (
        <small className="red">容器将能修改和删除所选目录中的文件。</small>
      )}
      <details className="wc-advanced">
        <summary>环境变量与启动命令</summary>
        <div className="wc-grid">
          <label>
            环境变量（每行一个）
            <textarea
              value={env}
              autoComplete="off"
              onChange={(e) => setEnv(e.target.value)}
              placeholder="TZ=Asia/Shanghai"
            />
          </label>
          <label>
            命令与参数（每行一项）
            <textarea
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              placeholder={'sleep\n3600'}
            />
          </label>
        </div>
        <small>环境变量会传给命令行和容器，不要填写密码或令牌。</small>
      </details>
      <label className="check">
        <input
          type="checkbox"
          checked={remove}
          onChange={(e) => setRemove(e.target.checked)}
        />
        退出时自动删除容器
      </label>
      <small>本地缺少的镜像会自动下载。请仅运行可信镜像。</small>
      {error && (
        <span className="red" role="alert">
          {error}
        </span>
      )}
    </Modal>
  );
}

export function WslcDialogs({
  spec: s,
  close,
  submit,
}: Props & { spec: WslcDialog }) {
  const [text, set] = useState('');
  const [file, pick] = useState('');
  const [option, check] = useState(false);
  const field = (label: string, placeholder: string) => (
    <label>
      {label}
      <input
        autoComplete="off"
        value={text}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  const checkbox = (label: string) => (
    <label className="check">
      <input
        type="checkbox"
        checked={option}
        onChange={(e) => check(e.target.checked)}
      />
      {label}
    </label>
  );
  const current = 'row' in s && s.row ? confirmationText(s.row) : '';
  const value = text.trim();
  switch (s.type) {
    case 'view':
      return <View request={s.request} title={s.title} close={close} />;
    case 'run':
      return <Run source={s.image} submit={submit} close={close} />;
    case 'terminate':
      return (
        <Modal
          close={close}
          title="终止默认容器会话"
          danger
          button="终止会话"
          submit={() => submit({ op: 'terminate', confirm: true })}
        >
          <p className="warning">
            默认会话及其中运行的容器将停止，未保存的工作可能丢失。下次连接会重新启动会话。
          </p>
        </Modal>
      );
    case 'shell':
      return (
        <Modal
          close={close}
          title={`打开终端 · ${current}`}
          button="打开"
          submit={() =>
            submit({
              op: 'shell',
              target: s.row.target,
              shell: option ? '/bin/bash' : '/bin/sh',
            })
          }
        >
          <label>
            容器内 Shell
            <select
              value={option ? 'bash' : 'sh'}
              onChange={(e) => check(e.target.value === 'bash')}
            >
              <option value="sh">/bin/sh</option>
              <option value="bash">/bin/bash</option>
            </select>
          </label>
        </Modal>
      );
    case 'lifecycle':
      return (
        <Modal
          close={close}
          title={taskNames[s.op]}
          button="确认"
          submit={() => submit({ op: s.op, target: s.row.target })}
        >
          <strong>{current}</strong>
          <p>
            {s.op === 'start'
              ? `使用镜像 ${s.row.detail} 启动。`
              : '容器进程会中断，启用了自动删除的容器可能在退出后被移除。'}
          </p>
        </Modal>
      );
    case 'remove':
      return (
        <Modal
          close={close}
          title={`删除${resourceNames[s.row.kind]}`}
          danger
          button="确认删除"
          disabled={text !== current}
          submit={() =>
            submit({
              op: 'remove',
              resource: s.row.kind,
              target: s.row.target,
              id: s.row.id,
              confirmation: text,
            })
          }
        >
          <p className="warning">
            操作不可撤销。
            {s.row.kind === 'volume'
              ? '该卷中的所有数据都会丢失。'
              : s.row.kind === 'container'
                ? '未保存在独立卷中的数据会丢失。'
                : ''}
          </p>
          <code>{current}</code>
          {field('输入上面的完整名称或标识以确认', current)}
        </Modal>
      );
    case 'archive': {
      const output = s.op === 'save' || s.op === 'export';
      const task: WslcTask =
        s.op === 'load'
          ? { op: 'load', file }
          : s.op === 'import'
            ? { op: 'import', file, image: value }
            : { op: s.op, file, target: s.row!.target };
      return (
        <Modal
          close={close}
          title={taskNames[s.op]}
          button={taskNames[s.op]}
          disabled={!file || !!problem(task)}
          submit={() => submit(task)}
        >
          {current && <code>{current}</code>}
          <Pick kind={output ? 'tarOut' : 'tarIn'} value={file} set={pick} />
          {s.op === 'import' && field('新镜像名', 'example:latest')}
          <p>
            {s.op === 'export'
              ? '导出容器的文件系统，不包含挂载卷或镜像历史。'
              : s.op === 'save'
                ? '镜像归档可在「加载归档」中恢复。'
                : '只导入来源可信的归档，已有同名标签可能被替换。'}
          </p>
        </Modal>
      );
    }
    default: {
      const task: WslcTask =
        s.type === 'pull'
          ? { op: 'pull', image: value }
          : s.type === 'build'
            ? { op: 'build', folder: file, image: value, noCache: option }
            : s.type === 'tag'
              ? { op: 'tag', target: s.row.target, image: value }
              : s.type === 'createNetwork'
                ? { op: 'createNetwork', name: value, internal: option }
                : s.type === 'createVolume'
                  ? { op: 'createVolume', name: value }
                  : { op: s.type, target: value, network: s.row.target };
      const error = value && (s.type !== 'build' || file) ? problem(task) : '';
      return (
        <Modal
          close={close}
          title={taskNames[s.type]}
          button={taskNames[s.type]}
          disabled={!value || !!error || (s.type === 'build' && !file)}
          submit={() => submit(task)}
        >
          {current && <code>{current}</code>}
          {s.type === 'build' && (
            <Pick kind="context" value={file} set={pick} />
          )}
          {s.type === 'createNetwork' || s.type === 'createVolume'
            ? field('名称', s.type === 'createVolume' ? 'app-data' : 'app-net')
            : s.type === 'connect' || s.type === 'disconnect'
              ? field('容器名称或 ID', 'my-web')
              : field('镜像名与标签', 'nginx:latest')}
          {s.type === 'build' && (
            <>
              {checkbox('禁用构建缓存')}
              <p>构建会读取所选目录并执行其中的构建指令。请确认项目可信。</p>
            </>
          )}
          {s.type === 'createNetwork' && checkbox('仅内部访问')}
          {s.type === 'disconnect' && <p>该容器在此网络上的连接将中断。</p>}
          {error && <small className="red">{error}</small>}
        </Modal>
      );
    }
  }
}
