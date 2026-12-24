import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { ProjectArchive } from '../../server/src/project-store/project-archive';

type Association = { ext: string; mimeType?: string; role: string; rank: string };
const config = yaml.load(fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8')) as {
  fileAssociations: Association[];
  linux: { mimeTypes: string[]; desktop?: { entry?: Record<string, string> } };
};
const associationOf = (ext: string) => config.fileAssociations.find((association) => association.ext === ext)!;

describe('the file types the app is installed for', () => {
  it('has project files as its own, on every system', () => {
    expect(associationOf(ProjectArchive.EXTENSION.slice(1))).toMatchObject({ mimeType: 'application/x-fluidcad-project', role: 'Editor', rank: 'Owner' });
  });

  it('still takes no .js file from another program, and says in the desktop entry that it opens them', () => {
    expect(associationOf('js')).toMatchObject({ rank: 'Alternate' });
    expect(associationOf('js').mimeType).toBeUndefined();
    expect(config.linux.mimeTypes).toEqual(['text/javascript', 'application/javascript']);
    // electron-builder would replace it with the associations' own types.
    expect(config.linux.desktop?.entry?.MimeType).toBeUndefined();
  });
});
