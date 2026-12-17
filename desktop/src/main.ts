import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { datasetFiles, readLayout } from '../../scripts/surfaces.config.ts';
import { parseRange } from '../../src/data/range.ts';
import { candidateDirs, fingerprint, MAX_SCENE_BYTES, missingSurfaces, readScene, sceneText, SCENE_EXTENSION, type Fingerprint } from './scene';
import { APP_ORIGIN, contentType, decodePath, fileUnder, isAppUrl, route } from './serve';

/**
 * The desktop shell. The renderer is the web build, served from the app:// origin with the open
 * dataset folder at data/. The page is sandboxed with no Node access; its only way here is the
 * preload's fixed bridge (preload.ts). Only this process reads local files: the files the open
 * dataset's layout lists, and scene files a person opens.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const RENDERER_DIR = join(HERE, 'renderer');
const PRELOAD = join(HERE, 'preload.cjs');
const MAX_RECENT = 8;
const APP_NAME = 'ZMAP Viewer';

interface OpenDataset {
  dir: string;
  layoutJson: string;
  /** Paths the layout names (relative, as the renderer asks for them): the only files served. */
  files: Set<string>;
  fingerprint: Fingerprint;
}

let dataset: OpenDataset | null = null;
/** The scene file open now, if any: Save writes to it. */
let scenePath: string | null = null;
let edited = false;
/** The view of the scene just opened, handed to the page once after it reloads. */
let pendingView: string | null = null;
let recentFolders: string[] = [];
let recentScenes: string[] = [];
let win: BrowserWindow | null = null;
/** A scene or folder asked for before the window exists (macOS open-file, or the command line). */
let startupPath: string | undefined;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

// ---- settings ----

const settingsPath = (): string => join(app.getPath('userData'), 'settings.json');
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((d): d is string => typeof d === 'string').slice(0, MAX_RECENT) : []);

async function loadSettings(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(settingsPath(), 'utf8')) as { recent?: unknown; recentScenes?: unknown };
    recentFolders = strings(raw.recent);
    recentScenes = strings(raw.recentScenes);
  } catch {
    recentFolders = [];
    recentScenes = [];
  }
}

async function saveSettings(): Promise<void> {
  await mkdir(dirname(settingsPath()), { recursive: true });
  await writeFile(settingsPath(), JSON.stringify({ recent: recentFolders, recentScenes }, null, 2));
}

const pushRecent = (list: string[], item: string): string[] => [item, ...list.filter((d) => d !== item)].slice(0, MAX_RECENT);
const isDir = (d: string): boolean => existsSync(d) && statSync(d).isDirectory();
const isScenePath = (p: string): boolean => extname(p).toLowerCase() === `.${SCENE_EXTENSION}`;
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// ---- window state ----

function updateTitle(): void {
  if (!win) return;
  const name = scenePath ? basename(scenePath) : dataset ? basename(dataset.dir) : null;
  win.setTitle(name ? `${name}${edited ? ' •' : ''} — ${APP_NAME}` : APP_NAME);
  if (process.platform === 'darwin') {
    win.setRepresentedFilename(scenePath ?? '');
    win.setDocumentEdited(edited);
  }
}

function reloadPage(): void {
  edited = false;
  updateTitle();
  buildMenu();
  void win?.loadURL(`${APP_ORIGIN}/`);
}

/** Before replacing the open scene: false if the person wants to keep unsaved changes. */
function confirmDiscard(): boolean {
  if (!edited || !win || !scenePath) return true;
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    message: `Discard unsaved changes to ${basename(scenePath)}?`,
    buttons: ['Discard changes', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  return choice === 0;
}

// ---- datasets ----

/** Reads a dataset folder (layout.json, or ZMAP files to scan). Does not touch the page. */
async function readDataset(dirArg: string): Promise<OpenDataset> {
  const dir = resolve(dirArg);
  if (!isDir(dir)) throw new Error('not a folder');
  const { layout } = await readLayout(dir);
  const layoutJson = JSON.stringify(layout);
  const files = new Set(datasetFiles(layout));
  return { dir, layoutJson, files, fingerprint: fingerprint(layoutJson, layout.surfaces.map((s) => s.id)) };
}

async function useDataset(next: OpenDataset): Promise<void> {
  dataset = next;
  recentFolders = pushRecent(recentFolders, next.dir);
  await saveSettings();
}

/** Opens a folder as a new, unsaved scene. */
async function openDatasetFolder(dir: string, { quiet = false } = {}): Promise<boolean> {
  if (!confirmDiscard()) return false;
  try {
    await useDataset(await readDataset(dir));
  } catch (err) {
    if (!quiet) dialog.showErrorBox('Could not open the dataset', `${dir}\n\n${errorText(err)}`);
    return false;
  }
  scenePath = null;
  pendingView = null;
  reloadPage();
  return true;
}

async function chooseDatasetFolder(): Promise<void> {
  if (!confirmDiscard()) return;
  const result = await dialog.showOpenDialog({ title: 'Open dataset folder', properties: ['openDirectory'] });
  if (!result.canceled && result.filePaths[0]) {
    edited = false;
    await openDatasetFolder(result.filePaths[0]);
  }
}

function closeDataset(): void {
  if (!confirmDiscard()) return;
  dataset = null;
  scenePath = null;
  pendingView = null;
  reloadPage();
}

// ---- scenes ----

/**
 * Finds the scene's dataset: next to the scene first, then where it was; else asks. A folder the
 * person has not opened before needs their yes, since the scene file may come from someone else.
 */
async function findSceneDataset(pointer: NonNullable<ReturnType<typeof readScene>['dataset']>, file: string): Promise<OpenDataset | 'view-only' | null> {
  let dir = candidateDirs(pointer, file).find(isDir);
  if (!dir) {
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'warning',
      message: 'The scene’s dataset folder was not found.',
      detail: `It was saved with ${pointer.path}`,
      buttons: ['Locate…', 'Open the view only', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    });
    if (choice === 2) return null;
    if (choice === 1) return 'view-only';
    const result = await dialog.showOpenDialog({ title: `Locate ${basename(pointer.path)}`, properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    dir = result.filePaths[0];
  } else if (!recentFolders.includes(dir) && dataset?.dir !== dir) {
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'question',
      message: 'Open the data this scene points to?',
      detail: dir,
      buttons: ['Open', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice !== 0) return null;
  }
  const found = await readDataset(dir);
  const missing = missingSurfaces(pointer.fingerprint, found.fingerprint);
  if (missing.length) {
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'warning',
      message: 'This folder does not have every surface the scene was saved with.',
      detail: `${dir}\n\nMissing: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', …' : ''}`,
      buttons: ['Open anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice !== 0) return null;
  }
  return found;
}

/** Opens a scene file (or a plain saved view, onto the open dataset). */
async function openSceneFile(fileArg: string): Promise<void> {
  if (!confirmDiscard()) return;
  const file = resolve(fileArg);
  try {
    if ((await stat(file)).size > MAX_SCENE_BYTES) throw new Error(`larger than ${MAX_SCENE_BYTES} bytes`);
    const { viewJson, dataset: pointer } = readScene(await readFile(file, 'utf8'));
    if (pointer) {
      const found = await findSceneDataset(pointer, file);
      if (found === null) return;
      if (found !== 'view-only') await useDataset(found);
    }
    pendingView = viewJson;
    scenePath = isScenePath(file) ? file : null;
    if (scenePath) recentScenes = pushRecent(recentScenes, file);
    await saveSettings();
  } catch (err) {
    dialog.showErrorBox('Could not open the scene', `${file}\n\n${errorText(err)}`);
    return;
  }
  reloadPage();
}

async function chooseScene(): Promise<void> {
  const result = await dialog.showOpenDialog({
    title: 'Open scene',
    properties: ['openFile'],
    filters: [
      { name: 'Scenes and saved views', extensions: [SCENE_EXTENSION, 'json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (!result.canceled && result.filePaths[0]) await openSceneFile(result.filePaths[0]);
}

async function saveScene(viewJson: string, saveAs: boolean): Promise<string | null> {
  let file = saveAs ? null : scenePath;
  if (!file) {
    const result = await dialog.showSaveDialog({
      title: 'Save scene',
      defaultPath: scenePath ?? `${dataset ? basename(dataset.dir) : 'scene'}.${SCENE_EXTENSION}`,
      filters: [{ name: 'Scenes', extensions: [SCENE_EXTENSION] }],
    });
    if (result.canceled || !result.filePath) return null;
    file = result.filePath;
  }
  if (!isScenePath(file)) file = `${file}.${SCENE_EXTENSION}`;
  await writeFile(file, sceneText(viewJson, dataset && { dir: dataset.dir, fingerprint: dataset.fingerprint }, file));
  scenePath = file;
  edited = false;
  recentScenes = pushRecent(recentScenes, file);
  await saveSettings();
  updateTitle();
  buildMenu();
  return basename(file);
}

/** A scene file or a dataset folder, from the command line, a second launch or the OS. */
async function openPath(p: string): Promise<void> {
  if (isDir(p)) await openDatasetFolder(p);
  else await openSceneFile(p);
}

const requestSave = (saveAs: boolean): void => win?.webContents.send('zmap:save-request', saveAs);

// ---- serving the page and its data ----

const notFound = (): Response => new Response(null, { status: 404 });

/**
 * A file, or the byte range a `Range` header asks for: image tiles are read from large files a
 * range at a time, and only that range is read from disk.
 */
async function serveFile(file: string | null, rangeHeader: string | null = null): Promise<Response> {
  if (!file) return notFound();
  const headers = { 'Content-Type': contentType(file), 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
  try {
    const { size } = await stat(file);
    const range = parseRange(rangeHeader, size);
    if (range === null) return new Response(await readFile(file), { headers });
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const length = range.end - range.start + 1;
    const buf = Buffer.alloc(length);
    const fh = await open(file, 'r');
    try {
      await fh.read(buf, 0, length, range.start);
    } finally {
      await fh.close();
    }
    return new Response(buf, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } });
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
      // No dataset: a 404 shows the page's "drop a dataset folder" screen.
      return dataset ? new Response(dataset.layoutJson, { headers: { 'Content-Type': 'application/json' } }) : notFound();
    case 'data': {
      const rel = decodePath(r.path);
      return dataset && rel !== null && dataset.files.has(rel) ? serveFile(fileUnder(dataset.dir, rel), request.headers.get('Range')) : notFound();
    }
    default:
      return notFound();
  }
}

// ---- the bridge ----

/** Only the app's own page, in the main window, may use the bridge. */
function fromPage(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const url = e.senderFrame?.url;
  return !!win && e.sender === win.webContents && !!url && isAppUrl(url);
}

function registerBridge(): void {
  const guarded = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => (e: IpcMainInvokeEvent, ...args: A): Promise<R> => {
    if (!fromPage(e)) throw new Error('not allowed');
    return fn(...args);
  };
  ipcMain.handle('zmap:open-dataset-folder', guarded(chooseDatasetFolder));
  ipcMain.handle(
    'zmap:open-dropped-folder',
    guarded(async (path: unknown) => typeof path === 'string' && path !== '' && isDir(path) && openDatasetFolder(path)),
  );
  ipcMain.handle('zmap:open-scene', guarded(chooseScene));
  ipcMain.handle(
    'zmap:save-scene',
    guarded(async (viewJson: unknown, saveAs: unknown) => {
      if (typeof viewJson !== 'string' || viewJson.length > MAX_SCENE_BYTES) throw new Error('not a view');
      return saveScene(viewJson, saveAs === true);
    }),
  );
  ipcMain.handle(
    'zmap:take-scene-view',
    guarded(async () => {
      const view = pendingView;
      pendingView = null;
      return view;
    }),
  );
  ipcMain.on('zmap:set-edited', (e, value: unknown) => {
    if (!fromPage(e) || !scenePath) return;
    edited = value === true;
    updateTitle();
  });
}

// ---- menu and window ----

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const recentItems = (list: string[], open: (p: string) => void): MenuItemConstructorOptions[] =>
    list.length ? list.map((p) => ({ label: p, click: () => open(p) })) : [{ label: 'None', enabled: false }];
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Dataset Folder…', accelerator: 'CmdOrCtrl+O', click: () => void chooseDatasetFolder() },
        { label: 'Open Recent Folder', submenu: recentItems(recentFolders, (p) => void openDatasetFolder(p)) },
        { type: 'separator' },
        { label: 'Open Scene…', accelerator: 'CmdOrCtrl+Shift+O', click: () => void chooseScene() },
        { label: 'Open Recent Scene', submenu: recentItems(recentScenes, (p) => void openSceneFile(p)) },
        { label: 'Save Scene', accelerator: 'CmdOrCtrl+S', enabled: dataset !== null, click: () => requestSave(false) },
        { label: 'Save Scene As…', accelerator: 'CmdOrCtrl+Shift+S', enabled: dataset !== null, click: () => requestSave(true) },
        { type: 'separator' },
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

/** 3Dconnexion's own vendor id, or Logitech's (older models) with a 3Dconnexion name. */
function isSpaceMouse(d: { vendorId: number; name: string }): boolean {
  return d.vendorId === 0x256f || (d.vendorId === 0x046d && /space|3dconnexion/i.test(d.name));
}

/** Keeps every page on the app's origin; https links open in the system browser. */
function lockDown(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen');
  });
  // WebHID, for a SpaceMouse only: the page's device chooser picks the first one plugged in,
  // and the app's own pages may open it again later without asking.
  session.defaultSession.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    callback(details.deviceList.find(isSpaceMouse)?.deviceId ?? null);
  });
  session.defaultSession.setDevicePermissionHandler(
    (details) => details.deviceType === 'hid' && details.origin === APP_ORIGIN && isSpaceMouse(details.device as Electron.HIDDevice),
  );
  app.on('web-contents-created', (_e, contents) => {
    const external = (url: string): void => {
      if (url.startsWith('https://')) void shell.openExternal(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      external(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isAppUrl(url)) return;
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
    title: APP_NAME,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: PRELOAD },
  });
  // The title says which scene is open; the page's own <title> does not replace it.
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!confirmDiscard()) e.preventDefault();
  });
  win.on('closed', () => {
    win = null;
  });
  updateTitle();
  void win.loadURL(`${APP_ORIGIN}/`);
}

/** A scene file or folder on the command line (after the app path, or after `.` in development). */
function pathArg(argv: string[]): string | undefined {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .find((a) => !a.startsWith('-') && existsSync(a) && (isDir(a) || isScenePath(a) || extname(a).toLowerCase() === '.json'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // A second launch (double-clicking a scene file on Windows and Linux) opens it here.
  app.on('second-instance', (_e, argv) => {
    const p = argv.slice(1).find((a) => !a.startsWith('-') && existsSync(a) && (isDir(a) || isScenePath(a)));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    if (p) void openPath(p);
  });
  // macOS sends opened files as events, possibly before the app is ready.
  app.on('open-file', (e, p) => {
    e.preventDefault();
    if (win) void openPath(p);
    else startupPath = p;
  });

  app.whenReady().then(async () => {
    protocol.handle('app', handle);
    lockDown();
    registerBridge();
    await loadSettings();
    buildMenu();
    createWindow();
    const start = startupPath ?? pathArg(process.argv);
    if (start) await openPath(start);
    else {
      const last = recentFolders.find(isDir);
      if (last) await openDatasetFolder(last, { quiet: true });
    }
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
