import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  shell,
  type OpenDialogOptions,
} from 'electron';
import os from 'node:os';
import path from 'node:path';
import { picker, checkedName } from './backend/commands';
import { DistroConfigStore } from './backend/distro-config';
import { discover, listDistros, listOnline } from './backend/discovery';
import { healthReport } from './backend/health';
import { listDisks } from './backend/mounts';
import { Service } from './backend/service';
import { runtime } from './backend/runtime';
import { wslcPicker } from './wslc';

const overlay = (dark = false) => ({
  color: dark ? '#181c20' : '#ffffff',
  symbolColor: dark ? '#e0e5e9' : '#34404a',
  height: 36,
});

function createWindow() {
  const win = new BrowserWindow({
    title: 'WSL Desk',
    width: 1190,
    height: 790,
    minWidth: 930,
    minHeight: 610,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenu(null);
  const service = new Service(
    (value) => {
      if (win.isDestroyed()) return;
      win.setProgressBar(value ? 2 : -1);
      win.webContents.send('desk:activity', value);
    },
    (target) => shell.openPath(target),
  );
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['继续编辑', '放弃并退出'],
      defaultId: 0,
      cancelId: 0,
      message: 'WSL 配置还有未保存的更改。',
    });
    if (choice === 1) event.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  win.on('close', (e) => {
    if (service.activity) {
      if (service.canLeaveTask) {
        const choice = dialog.showMessageBoxSync(win, {
          type: 'warning',
          buttons: ['继续等待', '退出管理器'],
          defaultId: 0,
          cancelId: 0,
          message: `任务仍未结束：${service.activity.label}`,
          detail:
            '退出后将无法跟踪任务结果。WSL 可能仍在写入，操作也可能中断。请勿重试或关机，直到确认任务已结束。',
        });
        if (choice !== 1) e.preventDefault();
        return;
      }
      e.preventDefault();
      dialog.showMessageBoxSync(win, {
        type: 'info',
        message: '请等待当前任务完成后再退出。',
        detail: service.activity.label,
      });
    }
  });
  const handle = (key: string, call: (arg: unknown) => unknown) => {
    ipcMain.handle(`desk:${key}`, (event, arg) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        throw new Error('无权访问。');
      return call(arg);
    });
  };
  handle('discover', discover);
  handle('list', () => listDistros());
  handle('runtime', (arg) => service.readLinux(() => runtime(arg)));
  handle('disks', () => listDisks());
  handle('health', () => healthReport());
  handle('online', listOnline);
  handle('machine', () => ({
    hostname: os.hostname(),
    memory: os.totalmem(),
    cores: os.cpus().length,
    os: os.version(),
    appVersion: app.getVersion(),
  }));
  handle('config', () => service.config.read());
  handle('distroConfig', (name) =>
    service.readLinux(() => new DistroConfigStore(checkedName(name)).read()),
  );
  handle('configDocs', (scope) =>
    shell.openExternal(
      'https://learn.microsoft.com/en-us/windows/wsl/wsl-config#' +
        (scope === 'distro' ? 'wslconf' : 'wslconfig'),
    ),
  );
  handle('configPath', async (kind) => {
    if (kind === 'newFile')
      return (await dialog.showSaveDialog(win, { title: '选择文件路径' }))
        .filePath;
    if (kind !== 'file' && kind !== 'folder')
      throw new Error('无效的路径类型。');
    const selected = await dialog.showOpenDialog(win, {
      properties: [kind === 'folder' ? 'openDirectory' : 'openFile'],
    });
    return selected.filePaths[0];
  });
  handle('current', () => service.activity);
  handle('run', (arg) => service.execute(arg));
  handle('theme', (dark) => win.setTitleBarOverlay(overlay(dark === true)));
  handle('copy', (text) => {
    if (typeof text !== 'string' || text.length > 1_000_000)
      throw new Error('无效的剪贴板内容。');
    clipboard.writeText(text);
  });
  handle('wslc-status', () => service.wslc.status());
  handle('wslc-settings', () => service.wslc.settings.read());
  handle('wslc-repair-settings', () => service.wslc.repairSettings());
  handle('wslc-list', (kind) => {
    if (service.activity) throw new Error('请等待当前任务结束。');
    return service.wslc.list(kind);
  });
  handle('wslc-view', (req) => {
    if (service.activity) throw new Error('请等待当前任务结束。');
    return service.wslc.view(req);
  });
  handle('wslc-docs', (settings) =>
    shell.openExternal(
      settings === true
        ? 'https://learn.microsoft.com/en-us/windows/wsl/wsl-container-settings'
        : 'https://learn.microsoft.com/en-us/windows/wsl/tutorials/wsl-containers',
    ),
  );
  handle('wslc-pick', async (input) => {
    const kind = wslcPicker.parse(input);
    let file: string | undefined;
    if (kind === 'tarOut') {
      file = (
        await dialog.showSaveDialog(win, {
          title: '导出到新 TAR 文件',
          defaultPath: `wslc-${Date.now()}.tar`,
          filters: [{ name: 'TAR 归档', extensions: ['tar'] }],
        })
      ).filePath;
    } else {
      const options: OpenDialogOptions =
        kind === 'tarIn'
          ? {
              title: '选择 TAR 归档',
              properties: ['openFile'],
              filters: [
                {
                  name: 'TAR 归档',
                  extensions: ['tar', 'gz', 'tgz', 'xz', 'zst'],
                },
              ],
            }
          : {
              title: kind === 'context' ? '选择镜像构建目录' : '选择挂载目录',
              properties: ['openDirectory'],
            };
      file = (await dialog.showOpenDialog(win, options)).filePaths[0];
    }
    if (file) service.wslc.remember(kind, file);
    return file;
  });
  handle('pick', async (input) => {
    const req = picker.parse(input);
    let value: string | undefined;
    if (req.kind === 'output') {
      const ext = req.format.split('.').at(-1)!;
      const date = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
      const r = await dialog.showSaveDialog(win, {
        title: '导出备份到新文件',
        defaultPath: `${req.name}-${date}.${req.format}`,
        filters: [{ name: req.format.toUpperCase(), extensions: [ext] }],
      });
      value = r.filePath;
    } else if (req.kind === 'disk') {
      const r = await dialog.showOpenDialog(win, {
        title: '选择虚拟磁盘',
        properties: ['openFile'],
        filters: [{ name: '虚拟磁盘', extensions: ['vhd', 'vhdx'] }],
      });
      value = r.filePaths[0];
    } else {
      const options: OpenDialogOptions =
        req.kind === 'folder'
          ? {
              title: '选择空文件夹',
              properties: ['openDirectory', 'createDirectory'],
            }
          : {
              title: '选择发行版备份',
              properties: ['openFile'],
              filters: [
                {
                  name: 'WSL 备份',
                  extensions: [
                    'tar',
                    'gz',
                    'xz',
                    'bz2',
                    'tgz',
                    'zst',
                    'vhd',
                    'vhdx',
                  ],
                },
              ],
            };
      value = (await dialog.showOpenDialog(win, options)).filePaths[0];
    }
    if (value) service.selections.remember(req.kind, value);
    return value;
  });
  win.once('ready-to-show', () => win.show());
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL)
    void win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else
    void win.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  void app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
