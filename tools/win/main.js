'use strict';
/**
 * Velxio 中文版 · Electron 主进程
 *
 * 职责：拉起本地 Python 服务（launcher.py）→ 等 /health → 开窗口 → 退出时清进程。
 * 不做任何业务逻辑，界面与 API 都来自 runtime/。
 */
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const RUNTIME = path.join(__dirname, 'runtime');
const IS_SMOKE = process.argv.includes('--smoke');
const SHOT_ARG = process.argv.find((a) => a.startsWith('--screenshot='));
const SHOT_PATH = SHOT_ARG ? SHOT_ARG.slice('--screenshot='.length) : null;

// 用户目录固定用 ASCII 名字：中文目录名在部分 Windows 工具链/杀软下会出问题。
// 注意：不要用 app.getPath('userData')——目录不存在时它会自己去创建，
// 在受限环境里创建失败会直接崩进程；这里先自己建好，再把 Electron 指过去。
const APP_DATA =
  process.env.APPDATA || path.join(process.env.USERPROFILE || __dirname, 'AppData', 'Roaming');

function ensureDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return fs.existsSync(dir);
  } catch {
    return false;
  }
}

let USER_DATA = path.join(APP_DATA, 'velxio-zh');
if (!ensureDir(USER_DATA)) {
  const alt = path.join(process.env.LOCALAPPDATA || APP_DATA, 'velxio-zh');
  USER_DATA = ensureDir(alt) ? alt : path.join(__dirname, 'data');
  ensureDir(USER_DATA);
}
try {
  app.setPath('userData', USER_DATA);
} catch (e) {
  // 极端情况下（目录只读）退回 Electron 默认值：日志写不进来，但界面还能启动
  console.error('setPath(userData) 失败：', e);
}
const LOG_DIR = path.join(USER_DATA, 'logs');
let mainWindow = null;
let backend = null;
let backendLog = null;
let quitting = false;

const info = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(RUNTIME, 'version.json'), 'utf8'));
  } catch {
    return { version: '0.0.0', upstream: 'unknown' };
  }
})();

function logLine(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    if (!backendLog) {
      fs.mkdirSync(LOG_DIR, { recursive: true });
      backendLog = fs.createWriteStream(path.join(LOG_DIR, 'backend.log'), { flags: 'a' });
    }
    backendLog.write(line);
  } catch {
    /* 日志失败不影响启动 */
  }
  process.stdout.write(line);
}

function pickPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForHealth(port, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (backend && backend.exitCode !== null) {
        return reject(new Error(`后端进程已退出（code=${backend.exitCode}）`));
      }
      const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() > deadline) return reject(new Error('后端 90 秒内没有就绪'));
      setTimeout(tick, 400);
    };
    tick();
  });
}

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: pathname, timeout: 5000 }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      })
      .on('error', reject);
  });
}

/** 首次运行把随包带的 arduino 数据目录复制到用户目录（安装目录可能只读）。 */
function ensureUserData() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const pairs = [
    ['arduino-data', path.join(USER_DATA, 'arduino-data')],
  ];
  for (const [from, to] of pairs) {
    const src = path.join(RUNTIME, from);
    if (!fs.existsSync(src) || fs.existsSync(to)) continue;
    logLine(`首次运行：复制 ${from} -> ${to}`);
    fs.cpSync(src, to, { recursive: true });
  }
  for (const d of ['arduino-user', 'arduino-downloads', 'projects']) {
    fs.mkdirSync(path.join(USER_DATA, d), { recursive: true });
  }
}

async function startBackend() {
  const python = path.join(RUNTIME, 'python', 'python.exe');
  const launcher = path.join(RUNTIME, 'launcher.py');
  const dist = path.join(RUNTIME, 'dist');
  if (!fs.existsSync(python)) throw new Error(`缺少 Python 运行时：${python}`);
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error(`缺少前端构建：${dist}`);

  const port = await pickPort();
  const env = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    VELXIO_NEWS: 'off',
    VELXIO_ZH_DATA: USER_DATA,
    FRONTEND_URL: `http://127.0.0.1:${port}`,
    PATH: `${path.join(RUNTIME, 'arduino-cli')}${path.delimiter}${process.env.PATH || ''}`,
    ARDUINO_DIRECTORIES_DATA: path.join(USER_DATA, 'arduino-data'),
    ARDUINO_DIRECTORIES_USER: path.join(USER_DATA, 'arduino-user'),
    ARDUINO_DIRECTORIES_DOWNLOADS: path.join(USER_DATA, 'arduino-downloads'),
  };
  logLine(`启动后端：${python} launcher.py --port ${port}`);
  backend = spawn(python, [launcher, '--port', String(port), '--dist', dist], {
    cwd: RUNTIME,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backend.stdout.on('data', (d) => logLine(String(d).trimEnd()));
  backend.stderr.on('data', (d) => logLine(String(d).trimEnd()));
  backend.on('exit', (code, signal) => {
    logLine(`后端退出：code=${code} signal=${signal}`);
    if (!quitting && mainWindow) {
      dialog.showErrorBox(
        'Velxio 后端已退出',
        `本地服务意外停止（code=${code}）。\n日志：${path.join(LOG_DIR, 'backend.log')}`,
      );
      app.quit();
    }
  });

  await waitForHealth(port);
  return port;
}

function killBackend() {
  if (!backend || backend.exitCode !== null) return;
  quitting = true;
  try {
    // uvicorn 会再拉起 arduino-cli，整棵树一起结束
    require('node:child_process').execFileSync('taskkill', ['/pid', String(backend.pid), '/t', '/f'], {
      windowsHide: true,
    });
  } catch {
    try {
      backend.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '重新加载界面', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.reload() },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 Velxio 中文版',
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: '关于',
              message: 'Velxio 中文版',
              detail:
                `版本：${info.version}\n上游提交：${info.upstream}\n构建时间：${info.builtAt || '未知'}\n\n` +
                '非官方简体中文 Windows 版，基于 AGPLv3 开源的 Velxio（https://velxio.dev）。\n' +
                '支持 Arduino（AVR）与 Raspberry Pi Pico（RP2040）；ESP32 等板型需要上游的授权 QEMU 运行时，本版未附带。\n\n' +
                '用户数据：' +
                USER_DATA,
            }),
        },
        {
          label: '打开日志目录',
          click: () => shell.openPath(LOG_DIR),
        },
        {
          label: '上游项目主页',
          click: () => shell.openExternal('https://github.com/davidmonterocrespo24/velxio'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function wireExternalLinks(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !url.includes('127.0.0.1')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.includes('127.0.0.1')) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
}

async function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0e0e12',
    title: 'Velxio 中文版',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  wireExternalLinks(mainWindow);
  // 桌面版直接进编辑器；根路径是营销落地页，装机用户不需要。
  await mainWindow.loadURL(`http://127.0.0.1:${port}/editor`);
}

async function smoke(port) {
  const health = await getJson(port, '/health');
  const page = await getJson(port, '/');
  const deep = await getJson(port, '/workspace/deep-link-test');
  const langOk = /lang="zh-CN"/.test(page.body);
  const deepOk = deep.status === 200 && /<!doctype html/i.test(deep.body);
  console.log(`[smoke] health ${health.status} ${health.body.slice(0, 80)}`);
  console.log(`[smoke] index ${page.status} ${page.body.length} bytes, lang=zh-CN ${langOk}`);
  console.log(`[smoke] deep-link fallback ${deepOk}`);
  if (health.status !== 200 || page.status !== 200 || !langOk || !deepOk) {
    console.error('[smoke] 失败');
    killBackend();
    app.exit(1);
    return;
  }
  console.log('[smoke] 通过');
  killBackend();
  app.exit(0);
}

app.commandLine.appendSwitch('lang', 'zh-CN');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('dev.velxio.zh.desktop');
    buildMenu();
    ensureUserData();
    try {
      const port = await startBackend();
      logLine(`后端就绪：http://127.0.0.1:${port}`);
      if (IS_SMOKE) return smoke(port);
      await createWindow(port);
      if (SHOT_PATH) {
        await new Promise((r) => setTimeout(r, 9000));
        const image = await mainWindow.webContents.capturePage();
        fs.writeFileSync(SHOT_PATH, image.toPNG());
        console.log(`[screenshot] 已保存 ${SHOT_PATH}`);
        killBackend();
        app.exit(0);
      }
    } catch (err) {
      logLine('启动失败：' + (err && err.stack ? err.stack : String(err)));
      dialog.showErrorBox(
        'Velxio 启动失败',
        `${err && err.message ? err.message : err}\n\n日志：${path.join(LOG_DIR, 'backend.log')}`,
      );
      app.exit(1);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || IS_SMOKE) app.quit();
  });

  app.on('before-quit', killBackend);
  app.on('will-quit', killBackend);
  process.on('exit', killBackend);
}


