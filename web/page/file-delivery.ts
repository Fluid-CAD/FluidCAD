import type { DeliveryResult, DesktopFileFilter } from '../../ui/src/desktop';
import { saveFile } from '../start/save-file.ts';

/** The save picker, which TypeScript's DOM library lacks: only Chromium has it. */
type SavePicker = (options: {
  id: string;
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

/** Hands the user a file made of the project: where they say, if the browser can ask, else as a download. */
export class FileDelivery {
  static async deliver(file: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult> {
    const showSaveFilePicker = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    let handle: FileSystemFileHandle;
    try {
      handle = await showSaveFilePicker?.call(window, { id: 'fluidcad-exports', suggestedName: name, types: filters.map(FileDelivery.typeOf) });
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return 'cancelled';
      }
      // The browser asks only for some seconds after a click, and a large export takes longer.
    }
    if (handle === undefined) {
      saveFile(file, name);
      return 'downloaded';
    }
    try {
      const stream = await handle.createWritable();
      await stream.write(file);
      await stream.close();
      return 'saved';
    } catch (error) {
      console.warn(`FluidCAD: ${name} could not be written:`, error);
      return 'failed';
    }
  }

  private static typeOf({ name, extensions }: DesktopFileFilter): { description: string; accept: Record<string, string[]> } {
    return { description: name, accept: { 'application/octet-stream': extensions.map((extension) => `.${extension}`) } };
  }
}
