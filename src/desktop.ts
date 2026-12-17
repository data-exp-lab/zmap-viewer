/**
 * The desktop app's bridge (desktop/src/preload.ts), present only when the page runs in it. It
 * passes no paths to the page: the app keeps track of folders and scene files itself.
 */
export interface DesktopBridge {
  /** Native folder dialog; the app reloads the page onto the folder chosen. */
  openDatasetFolder(): Promise<void>;
  /** A folder dropped on the page; false if it is not a folder the app can open. */
  openDroppedFolder(file: File): Promise<boolean>;
  /** Native dialog for a scene file or a saved view; the app reloads the page onto it. */
  openScene(): Promise<void>;
  /** Saves `viewJson` (a serialized view) as a scene that points at the open dataset. Returns the file's name, or null if cancelled. */
  saveScene(viewJson: string, saveAs: boolean): Promise<string | null>;
  /** The view of the scene just opened, once: the page applies it to the dataset it loads. */
  takeSceneView(): Promise<string | null>;
  /** Whether the open scene has changes not saved yet. */
  setEdited(edited: boolean): void;
  /** File → Save / Save As in the app's menu; returns a function that stops listening. */
  onSaveRequest(listener: (saveAs: boolean) => void): () => void;
}

export const desktop: DesktopBridge | undefined = (globalThis as { zmapDesktop?: DesktopBridge }).zmapDesktop;
