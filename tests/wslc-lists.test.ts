import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseResources } from '../src/backend/wslc-lists';

const id = 'abc12345'.repeat(8);
const created = '2026-11-01 18:30:00 +0800 CST';
const ports = '0.0.0.0:8080->80/tcp, [::]:8080->80/tcp';

test('容器逐行 JSON：优先完整 ID、保留名称端口与健康状态，State 优先于 Status', () => {
  const row = {
    ID: id,
    Names: 'My_DB-1',
    Image: 'registry.local:5000/team/db:16',
    Ports: ports,
    State: 'running',
    Status: 'Up 2 minutes (healthy)',
    Platform: { architecture: 'amd64', os: 'linux' },
  };
  const input = `\ufeff${JSON.stringify(row)}\r\n\r\n${JSON.stringify({ ...row, ID: 'another', State: 'exited', Ports: '' })}\r\n`;
  const rows = parseResources('container', input);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    kind: 'container',
    id,
    name: row.Names,
    target: id,
    detail: row.Image,
    status: row.Status,
    extra: ports,
    running: true,
  });
  assert.equal(rows[1].running, false);
  assert.equal(rows[1].extra, '');
});

test('镜像数组：仓库带端口、同 ID 多标签、摘要与无标签镜像分别保留', () => {
  const base = {
    ID: `sha256:${id}`,
    Repository: 'localhost:5000/team/MyApp',
    Size: '8.3 MB',
    CreatedAt: created,
    Containers: '0',
    Digest: '<none>',
  };
  const rows = parseResources(
    'image',
    JSON.stringify(
      [
        { ...base, Tag: 'release-A' },
        { ...base, Tag: 'latest' },
        { ...base, Tag: base.ID },
        { ...base, Repository: '<none>', Tag: '<none>', Containers: 'N/A' },
      ],
      null,
      2,
    ),
  );
  assert.deepEqual(
    rows.map((r) => r.target),
    [
      `${base.Repository}:release-A`,
      `${base.Repository}:latest`,
      `${base.Repository}@${base.ID}`,
      base.ID,
    ],
  );
  assert.equal(rows[0].name, rows[0].target);
  assert.equal(rows[0].id, base.ID);
  assert.equal(rows[0].status, created);
  assert.equal(rows[0].detail, base.Size);
  assert.equal(rows[3].extra, '');
});

test('网络和卷用名称操作，卷没有 ID 或创建时间，N/A 表示无值', () => {
  const network = {
    Name: 'DevNet',
    Driver: 'bridge',
    ID: id,
    Scope: 'local',
    Internal: 'false',
    IPv4: 'true',
    IPv6: 'false',
    CreatedAt: created,
  };
  assert.deepEqual(parseResources('network', JSON.stringify(network)), [
    {
      kind: 'network',
      id,
      name: 'DevNet',
      target: 'DevNet',
      running: false,
      detail: 'bridge',
      status: created,
      extra: 'local',
    },
  ]);
  const path = '/var/lib/docker/volumes/cache-data/_data';
  const volume = {
    Name: 'cache-data',
    Driver: 'local',
    Mountpoint: path,
    Size: 'N/A',
    Status: 'N/A',
    Scope: 'local',
  };
  assert.deepEqual(parseResources('volume', JSON.stringify(volume)), [
    {
      kind: 'volume',
      id: '',
      name: volume.Name,
      target: volume.Name,
      detail: 'local',
      status: '',
      running: false,
      extra: path,
    },
  ]);
});

test('成功空输出与空数组合法，损坏、缺少标识或混入错误时整批拒绝', () => {
  for (const input of ['', '  \r\n', '\ufeff[]'])
    assert.deepEqual(parseResources('volume', input), []);
  for (const input of [
    'not json',
    'null',
    '[null]',
    '[{}]',
    '[[]]',
    '{"error":"denied"}',
    '{"Name":23}',
    '{"Name":"--all"}',
    '{"Name":"abc"}\n{',
    '[{"Name":"abc"},',
    '{"Name":"abc"}\n{"Name":""}',
  ]) {
    assert.throws(() => parseResources('volume', input), /无法解析 WSLC/);
  }
  assert.throws(
    () => parseResources('container', '{"ID":"xyz"}\nerror: private'),
    (err) =>
      err instanceof Error &&
      /第 2 项/.test(err.message) &&
      !err.message.includes('private'),
  );
});
