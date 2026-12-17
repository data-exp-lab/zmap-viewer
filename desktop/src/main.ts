import { app, BrowserWindow, dialog, Menu, protocol, session, shell, type MenuItemConstructorOptions } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gridPath, readLayout } from '../../scripts/surfaces.config.ts';
import { APP_ORIGIN, contentType, decodePath, fileUnder, route } from './serve';

/**
 * The desktop shell. The renderer is the web build, served from the app:// origin with the open
 * dataset folder at data/, so the page keeps the web build's rules: sandboxed, no Node, no preload.
 * Only this process reads local files, and only the files the dataset's layout lists.
 */

const RENDERER_DIR = join(dirname(fileURLToPath(import.meta.url)), 'renderer');
const MAX_RECENT = 8;

interface OpenDataset {
  dir: string;
  layoutJson: string;
  /** Paths the layout names (relative, as the renderer asks for them): the only files served. */
  files: Set<string>;
}

let dataset: OpenDataset | null = null;
let recent: string[] = [];
let win: BrowserWindow | null = null;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

const settingsPath = (): string => join(app.getPath('userData'), 'settings.json');

async function loadSettings(): Promise<void> {
  try {
    const raw: unknown = JSON.parse(await readFile(settingsPath(), 'utf8'));
    const list = (raw as { recent?: unknown }).recent;
    if (Array.isArray(list)) recent = list.filter((d): d is string => typeof d === 'string').slice(0, MAX_RECENT);
  } catch {
    recent = [];
  }
}

async function saveSettings(): Promise<void> {
  await mkdir(dirname(settingsPath()), { recursive: true });
  await writeFile(settingsPath(), JSON.stringify({ recent }, null, 2));
}

const isDir = (d: string): boolean => existsSync(d) && statSync(d).isDirectory();

/** Opens a dataset folder (layout.json, or ZMAP files to scan) and reloads the page onto it. */
async function openDataset(dirArg: string, { quiet = false } = {}): Promise<void> {
  const dir = resolve(dirArg);
  try {
    if (!isDir(dir)) throw new Error('not a folder');
    const { layout } = await readLayout(dir);
    const files = new Set([layout.prjPath, ...layout.surfaces.map((s) => gridPath(layout, s))]);
    dataset = { dir, layoutJson: JSON.stringify(layout), files };
    recent = [dir, ...recent.filter((d) => d !== dir)].slice(0, MAX_RECENT);
    await saveSettings();
  } catch (err) {
    if (!quiet) dialog.showErrorBox('Could not open the dataset', `${dir}\n\n${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  buildMenu();
  win?.loadURL(`${APP_ORIGIN}/`);
}

function closeDataset(): void {
  dataset = null;
  win?.loadURL(`${APP_ORIGIN}/`);
}

async function chooseDataset(): Promise<void> {
  const result = await dialog.showOpenDialog({ title: 'Open dataset folder', properties: ['openDirectory'] });
  if (!result.canceled && result.filePaths[0]) await openDataset(result.filePaths[0]);
}

const notFound = (): Response => new Response(null, { status: 404 });

async function serveFile(file: string | null): Promise<Response> {
  if (!file) return notFound();
  try {
    return new Response(await readFile(file), { headers: { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' } });
  } catch {
    return notFound();
  }
}

async function handle(request: Request): Promise<Response> {
  const r = route(request.url);
  switch (r.kind) {
    case 'renderer':
      return serveFile(fileUnder(RENDERER_DIR, decodePath(r.path)));
    case 'layout':
      // No dataset: a 404 shows the page's "drop a dataset folder" screen, which still works.
      return dataset ? new Response(dataset.layoutJson, { headers: { 'Content-Type': 'application/json' } }) : notFound();
    case 'data': {
      const rel = decodePath(r.path);
      return dataset && rel !== null && dataset.files.has(rel) ? serveFile(fileUnder(dataset.dir, rel)) : notFound();
    }
    default:
      return notFound();
  }
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const recentItems: MenuItemConstructorOptions[] = recent.length
    ? recent.map((d) => ({ label: d, click: () => void openDataset(d) }))
    : [{ label: 'None', enabled: false }];
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Dataset Folder…', accelerator: 'CmdOrCtrl+O', click: () => void chooseDataset() },
        { label: 'Open Recent', submenu: recentItems },
        { label: 'Close Dataset', enabled: dataset !== null, click: closeDataset },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Keeps every page on the app's origin; https links open in the system browser. */
function lockDown(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen');
  });
  app.on('web-contents-created', (_e, contents) => {
    const external = (url: string): void => {
      if (url.startsWith('https://')) void shell.openExternal(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      external(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (new URL(url).origin === APP_ORIGIN) return;
      event.preventDefault();
      external(url);
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'ZMAP viewer',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadURL(`${APP_ORIGIN}/`);
}

/** A folder given on the command line (after the app path, or after `.` in development). */
function folderArg(argv: string[]): string | undefined {
  return argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-') && isDir(a));
}

app.whenReady().then(async () => {
  protocol.handle('app', handle);
  lockDown();
  await loadSettings();
  const start = folderArg(process.argv) ?? recent.find(isDir);
  if (start) await openDataset(start, { quiet: true });
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
