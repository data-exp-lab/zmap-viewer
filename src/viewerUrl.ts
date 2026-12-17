/**
 * Where share and view links point: this page, unless the build names a hosted viewer
 * (`VITE_VIEWER_URL`). The desktop app does, since its own app:// address means nothing to others.
 */
export function viewerUrl(env: string | undefined = import.meta.env.VITE_VIEWER_URL, here: Pick<Location, 'origin' | 'pathname'> = location): string {
  return env || `${here.origin}${here.pathname}`;
}
