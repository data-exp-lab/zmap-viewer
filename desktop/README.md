# Desktop app

An Electron shell around the web viewer. The page is the same Vite build (`--mode desktop`),
served from an `app://bundle/` origin. The open dataset folder appears at `data/`, so the page's
loading code is unchanged. The page runs sandboxed, with no Node access. Its only way to the main
process is the bridge in `src/preload.ts` (`window.zmapDesktop`, typed in `../src/desktop.ts`): a
few fixed calls, checked by the main process, that never pass a path to the page. Only the main
process (`src/main.ts`) reads files: those the dataset's layout lists, and scene files.

The app never contains data: the dataset copy is skipped in desktop mode, and
`scripts/check-no-data.mjs` fails the build if a dataset file is present.

## Build and run

```bash
cd desktop
npm ci
npm start                 # build, then run from source
npm start -- /path/to/folder   # open a dataset folder directly
npm run dist              # unsigned package for this OS, in release/
```

Packages for all three platforms come from the **Desktop app (unsigned)** workflow, which runs on
pull requests that touch the desktop app and by hand (Actions → Run workflow); download them from
the run's artifacts.

Open a dataset with **File → Open Dataset Folder…**, the toolbar's **Open folder**, or by dropping
the folder on the window. Folders are remembered under **Open Recent Folder**, and the last one
reopens at start.

## Scenes

A scene file (`.zmapscene`, `src/scene.ts`) is a saved view plus a pointer to its dataset folder:
the absolute path, the path relative to the scene file, and a fingerprint (surface ids and a hash of
the layout). **Save Scene** (Ctrl/Cmd+S), **Save Scene As…**, **Open Scene…** and **Open Recent
Scene** are in the File menu, and the panel's Save/Open buttons do the same. Double-clicking a
scene file opens it in the app.

- Opening looks for the data next to the scene first, then at the saved path, so a project folder
  can be moved or copied. If neither exists the app offers to locate it or open the view alone.
- A folder not opened before needs a yes first (a scene file may come from someone else), and the
  app warns if the folder lacks surfaces the scene was saved with.
- The view inside is the viewer document unchanged: it never names a file, and the page never sees
  the paths. Plain saved views (`view.json`) open too, onto the dataset already open.
- The title shows the scene's name, with • while it has unsaved changes; closing or opening
  something else asks before discarding them.
- A scene file names where its data lives: one for the restricted dataset is restricted too.

Share and view links point to the GitHub Pages viewer (`VITE_VIEWER_URL` in `../.env.desktop`).

## Opening unsigned test builds

- **macOS** (`.zip`, ad-hoc signed): unzip, then right-click the app → Open. On recent macOS, if it
  is blocked, allow it under System Settings → Privacy & Security → Open Anyway, or run
  `xattr -dr com.apple.quarantine "ZMAP Viewer.app"`.
- **Windows** (`.zip`): unzip and run `ZMAP Viewer.exe`. SmartScreen warns about an unknown
  publisher: More info → Run anyway.
- **Linux** (`.AppImage`): `chmod +x` it and run it. On Ubuntu 24.04 and others that restrict
  unprivileged user namespaces, Electron's sandbox cannot start and the app exits at once;
  run it with `--no-sandbox` for testing (this turns off Chromium's process sandbox).
