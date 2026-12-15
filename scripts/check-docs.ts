import assert from 'node:assert/strict';
import { fieldsFor } from '../src/config-fields';
import { drvFields } from '../src/drvfs';
import { WSLC_FIELDS } from '../src/wslc-fields';

// Deliberately separate from the offline test suite. Only parse markdown table
// identifiers, never executable content, and fail closed on a layout change.
const url =
  'https://raw.githubusercontent.com/MicrosoftDocs/WSL/main/WSL/wsl-config.md';

async function compare() {
  const result = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!result.ok) throw new Error(`MicrosoftDocs: HTTP ${result.status}`);
  const md = await result.text();
  console.log(url, md.match(/^ms.date: (.*)$/m)?.[1] || '');
  const expected = {
    global: [] as string[],
    distro: [] as string[],
    drv: [] as string[],
  };
  let scope: keyof typeof expected | undefined;
  let section = '';
  for (const line of md.split(/\r?\n/)) {
    if (/^#{2,4} /.test(line)) scope = undefined;
    if (line === '#### Automount options') scope = 'drv';
    const header = /^(wsl\.conf|\.wslconfig) section label: `\[(\w+)\]`/i.exec(
      line,
    );
    if (header) {
      scope = header[1] === 'wsl.conf' ? 'distro' : 'global';
      section = header[2];
    }
    const key = /^\|\s*`(\w+)`/.exec(line)?.[1];
    if (key && scope)
      expected[scope].push(scope === 'drv' ? key : `${section}.${key}`);
  }
  for (const type of ['global', 'distro', 'drv'] as const) {
    const found =
      type === 'drv'
        ? Object.keys(drvFields)
        : Object.entries(fieldsFor(type)).map(([key, f]) =>
            type === 'global' ? `${f.section}.${key}` : key,
          );
    assert.ok(expected[type].length, `未识别 ${type} 表，需检查原文格式。`);
    assert.deepEqual(found.sort(), expected[type].sort());
    console.log(`${type}: ${found.length} 项，配置段与键名一致。`);
  }
  const containerUrl = url.replace(
    'wsl-config.md',
    'wsl-container-settings.md',
  );
  const container = await fetch(containerUrl, {
    signal: AbortSignal.timeout(20000),
  });
  if (!container.ok) throw new Error(`MicrosoftDocs: HTTP ${container.status}`);
  const containerMd = await container.text();
  const containerKeys = [
    ...new Set(
      [...containerMd.matchAll(/^\|\s*`([\w.]+)`\s*\|/gm)].map(
        (match) => match[1],
      ),
    ),
  ];
  assert.ok(containerKeys.length, '未识别 WSLC 设置表，需检查原文格式。');
  assert.deepEqual(Object.keys(WSLC_FIELDS).sort(), containerKeys.sort());
  console.log(`wslc: ${containerKeys.length} 项，配置键名一致。`);
}
void compare().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
