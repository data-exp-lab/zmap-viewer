# Desktop app

An Electron shell around the web viewer. The page is the same Vite build (`--mode desktop`),
served from an `app://bundle/` origin. The open dataset folder appears at `data/`, so the page's
loading code is unchanged. The page runs sandboxed, with no Node access and no preload; only
the main process (`src/main.ts`) reads files, and only those the dataset's layout lists.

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

Open a dataset with **File → Open Dataset Folder…** (it is remembered under **Open Recent** and
reopened at start). The panel's **Load folder…** and drag-and-drop still work, but read the files
into the page and are not remembered.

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
