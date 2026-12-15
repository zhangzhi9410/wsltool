import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  Info,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import type { HealthItem, HealthReport } from '../shared';
import { Empty, Header, Loading, message, useDesk } from './common';

const icons = {
  ok: CheckCircle2,
  warn: TriangleAlert,
  error: CircleAlert,
  info: Info,
};
const labels = { ok: '通过', warn: '提醒', error: '问题', info: '提示' };

function Item({ item }: { item: HealthItem }) {
  const { go } = useDesk();
  const Icon = icons[item.level];
  return (
    <div className={`health-item ${item.level}`}>
      <Icon />
      <div className="grow">
        <strong>{item.title}</strong>
        <small>{item.detail}</small>
        {item.hint && <small className="health-hint">{item.hint}</small>}
      </div>
      {item.page && item.level !== 'ok' && (
        <button className="link small" onClick={() => go(item.page!)}>
          前往处理
        </button>
      )}
    </div>
  );
}

export function Health() {
  const [report, setReport] = useState<HealthReport>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  async function load() {
    setLoading(true);
    setError('');
    try {
      setReport(await window.desk.health());
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const count = (level: HealthItem['level']) =>
    report?.items.filter((i) => i.level === level).length ?? 0;
  return (
    <>
      <Header title="诊断中心">
        <button onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? 'spin' : ''} />
          重新体检
        </button>
      </Header>
      <p className="muted">
        一键体检只读取本机状态和配置，不会启动发行版或修改任何设置。
      </p>
      {loading && !report ? (
        <Loading text="正在体检" />
      ) : error && !report ? (
        <Empty icon={CircleAlert} text={error}>
          <button onClick={() => void load()}>重试</button>
        </Empty>
      ) : report ? (
        <>
          <div className="health-summary">
            {(['error', 'warn', 'ok', 'info'] as const).map((level) => {
              const Icon = icons[level];
              return (
                <div className={level} key={level}>
                  <Icon />
                  <b>{count(level)}</b>
                  <small>{labels[level]}</small>
                </div>
              );
            })}
          </div>
          {error && <p className="warning">{error}</p>}
          <div className="health-list">
            {report.items.map((item) => (
              <Item key={item.id} item={item} />
            ))}
          </div>
          <p className="muted">
            上次体检：
            {new Date(report.at).toLocaleTimeString('zh-CN', { hour12: false })}
          </p>
        </>
      ) : null}
    </>
  );
}
