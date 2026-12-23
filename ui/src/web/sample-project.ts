import bracket from './sample/bracket.part.js?raw';
import config from './sample/fluidcad.json?raw';
import ignored from './sample/gitignore?raw';
import init from './sample/init.js?raw';
import sizes from './sample/sizes.params.js?raw';
import type { ProjectContents } from './worker-messages';

/** What the page opens when it is given no project. */
export const SAMPLE_PROJECT: { name: string; files: ProjectContents } = {
  name: 'sample',
  files: {
    'init.js': { content: init },
    'fluidcad.json': { content: config },
    '.gitignore': { content: ignored },
    'bracket.part.js': { content: bracket },
    'sizes.params.js': { content: sizes },
  },
};
