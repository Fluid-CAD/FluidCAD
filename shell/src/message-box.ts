import { dialog, type BrowserWindow } from 'electron';

/** A native message box, as a sheet on `parent` while there is one. */
export function messageBox(
  parent: BrowserWindow | null,
  options: Electron.MessageBoxOptions,
): Promise<Electron.MessageBoxReturnValue> {
  return parent && !parent.isDestroyed()
    ? dialog.showMessageBox(parent, options)
    : dialog.showMessageBox(options);
}

export function report(parent: BrowserWindow | null, message: string, detail: string): Promise<unknown> {
  return messageBox(parent, { type: 'error', message, detail });
}
