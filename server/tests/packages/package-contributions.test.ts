import { describe, it, expect } from 'vitest';
import { PackageContributions } from '../../src/packages/package-contributions.ts';
import { PackageFields } from '../../src/packages/package-fields.ts';
import { ShortcutManager } from '../../../ui/src/ui/shortcut-manager.ts';
import { FeatureKey } from '../../../lib/dist/sdk/feature-key.js';
import '../../../lib/dist/index.js';
import { SceneFacts } from '../../../lib/dist/rendering/scene-facts.js';

// The panels, title bar buttons, commands and permissions a package
// declares in its `package` block (workspace-panels-plan 2.11, WP 5.1):
// `parse` is the strict reading of the author's block, `read` the lenient
// one of an installed manifest.

/** The block of the plan's example, less the keys no package reads yet. */
function nest(): Record<string, any> {
  return {
    name: '@acme/nest',
    version: '0.3.0',
    permissions: ['scene:read', 'selection'],
    panels: [{
      id: 'sheets',
      title: 'Cut sheets',
      entry: 'ui/sheets.html',
      slot: 'split',
      scenes: ['part', 'assembly'],
      when: 'sheetMetal',
      whenMissing: 'This model has no flat part to nest.',
      icon: 'ui/icons/sheets.svg',
      split: { ratio: 0.5, stackedRatio: 0.4 },
      commands: [
        { id: 'fit', title: 'Fit the sheets to the panel', label: 'Fit', icon: 'ui/icons/fit.svg', shortcut: 'mod+shift+f' },
        { id: 'labels', title: 'Part labels', icon: 'ui/icons/labels.svg', toggle: true, keywords: ['names'] },
      ],
    }],
    commands: [{
      id: 'nest',
      title: 'Nest parts',
      tip: 'Lay the flat parts out on sheets',
      icon: 'ui/icons/nest.svg',
      keywords: ['laser', 'cut', 'sheet'],
      context: 'part',
      shortcut: 'np',
      run: { panel: 'sheets', args: { action: 'nest' } },
    }],
  };
}

/**
 * The example block with a page in the model's place and two kinds of
 * document (workspace-panels-plan WP 4.3): a nesting job, data about a
 * model, opened beside it; and a report, code about no model.
 */
function withDocuments(): Record<string, any> {
  const block = nest();
  block.panels.push({ id: 'report', title: 'Cut report', entry: 'ui/report.html', slot: 'full' });
  block.documents = [
    { id: 'job', suffix: '.job.json', title: 'Nesting job', icon: 'ui/icons/job.svg', panel: 'sheets', subject: 'field', template: 'ui/templates/job.json' },
    { id: 'report', suffix: '.report.js', title: 'Cut report', panel: 'report' },
  ];
  return block;
}

/** The problem `parse` answers for the example block with documents after `edit`. */
function documentProblem(edit: (block: Record<string, any>) => void): string {
  const block = withDocuments();
  edit(block);
  const parsed = PackageContributions.parse(block);
  if (!('problem' in parsed)) {
    throw new Error('the block was expected to be refused');
  }
  return parsed.problem;
}

/** The problem `parse` answers for the example block after `edit`. */
function problem(edit: (block: Record<string, any>) => void): string {
  const block = nest();
  edit(block);
  const parsed = PackageContributions.parse(block);
  if (!('problem' in parsed)) {
    throw new Error('the block was expected to be refused');
  }
  return parsed.problem;
}

const ID_RULE = 'letters, digits, "-" and "_", in dot-separated names that each start with a letter';
const SHORTCUT_RULE = 'lowercase letters typed in turn, as "fp", or modifiers and a key joined by "+", as "mod+shift+e"';

describe('PackageContributions.parse: the author\'s block', () => {
  it('reads the panels, their buttons, the commands and the permissions as written', () => {
    const block = nest();
    expect(PackageContributions.parse(block)).toEqual({
      contributions: { permissions: block.permissions, panels: block.panels, commands: block.commands },
    });
  });

  it('reads a block that declares nothing as nothing, and fills in the slot a panel leaves out', () => {
    expect(PackageContributions.parse({ name: '@acme/kit', version: '0.1.0' }))
      .toEqual({ contributions: { permissions: [], panels: [], commands: [] } });
    const parsed = PackageContributions.parse({ panels: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.htm' }] });
    expect(parsed).toEqual({
      contributions: { permissions: [], panels: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.htm', slot: 'split' }], commands: [] },
    });
  });

  it('takes a command that opens the Export dialog on an output, a full-slot panel, and each permission once', () => {
    const parsed = PackageContributions.parse({
      permissions: ['selection', 'selection'],
      panels: [{ id: 'job', title: 'Job', entry: 'ui/job.html', slot: 'full' }],
      commands: [{ id: 'dxf', title: 'Export sheets', run: { output: 'flat-pattern' } }],
    });
    expect(parsed).toEqual({
      contributions: {
        permissions: ['selection'],
        panels: [{ id: 'job', title: 'Job', entry: 'ui/job.html', slot: 'full' }],
        commands: [{ id: 'dxf', title: 'Export sheets', run: { output: 'flat-pattern' } }],
      },
    });
  });

  it('refuses an id that is not plain', () => {
    expect(problem((b) => { b.panels[0].id = '@acme/nest:sheets'; }))
      .toBe(`with a panel whose "id" "@acme/nest:sheets" is not a plain id (${ID_RULE})`);
    expect(problem((b) => { delete b.panels[0].id; })).toBe('with a panel without an "id"');
    expect(problem((b) => { b.commands[0].id = 'nest parts'; }))
      .toBe(`with a command whose "id" "nest parts" is not a plain id (${ID_RULE})`);
    expect(problem((b) => { b.panels[0].commands[0].id = '1fit'; }))
      .toBe(`whose panel "sheets" has a button whose "id" "1fit" is not a plain id (${ID_RULE})`);
  });

  it('refuses two panels, two commands or two buttons of one id', () => {
    expect(problem((b) => { b.panels.push({ ...b.panels[0] }); }))
      .toBe('with two panels of the id "sheets": give each panel its own id');
    expect(problem((b) => { b.commands.push({ ...b.commands[0] }); }))
      .toBe('with two commands of the id "nest": give each command its own id');
    expect(problem((b) => { b.panels[0].commands[1].id = 'fit'; }))
      .toBe('whose panel "sheets" has two buttons of the id "fit": give each button its own id');
  });

  it('refuses a missing title or entry, and a title over 60 characters', () => {
    expect(problem((b) => { delete b.panels[0].title; })).toBe('whose panel "sheets" has no "title"');
    expect(problem((b) => { b.panels[0].title = '  '; })).toBe('whose panel "sheets" has no "title"');
    expect(problem((b) => { b.panels[0].title = 'x'.repeat(61); }))
      .toBe('whose panel "sheets" has a "title" of 61 characters; it can have at most 60');
    expect(problem((b) => { delete b.panels[0].entry; })).toBe('whose panel "sheets" has no "entry"');
    expect(problem((b) => { delete b.commands[0].title; })).toBe('whose command "nest" has no "title"');
    expect(problem((b) => { delete b.panels[0].commands[0].title; }))
      .toBe('whose panel "sheets" has a button "fit" without a "title"');
  });

  it('refuses an entry or icon that is not under ui/, climbs with "..", or has the wrong extension', () => {
    const notUnderUi = (path: string) => `${JSON.stringify(path)} that is not a path under ui/ (as "ui/…", without "..")`;
    expect(problem((b) => { b.panels[0].entry = 'pages/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${notUnderUi('pages/sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = './ui/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${notUnderUi('./ui/sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = '/ui/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${notUnderUi('/ui/sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = 'ui/../parts/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${notUnderUi('ui/../parts/sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = 'ui\\sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${notUnderUi('ui\\sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = 'ui/sheets.js'; }))
      .toBe('whose panel "sheets" has an "entry" "ui/sheets.js" that is not an .html or .htm page');
    expect(problem((b) => { b.panels[0].entry = 7; })).toBe('whose panel "sheets" has an "entry" that is not a string');
    expect(problem((b) => { b.panels[0].icon = 'ui/icons/sheets.jpg'; }))
      .toBe('whose panel "sheets" has an "icon" "ui/icons/sheets.jpg" that is not an .svg or .png image');
    expect(problem((b) => { b.panels[0].icon = 'ui/../../sheets.svg'; })).toBe(`whose panel "sheets" has an "icon" ${notUnderUi('ui/../../sheets.svg')}`);
    expect(problem((b) => { b.panels[0].commands[0].icon = 'icons/fit.svg'; }))
      .toBe(`whose panel "sheets" has a button "fit" with an "icon" ${notUnderUi('icons/fit.svg')}`);
    expect(problem((b) => { b.commands[0].icon = 'ui/icons/nest.html'; }))
      .toBe('whose command "nest" has an "icon" "ui/icons/nest.html" that is not an .svg or .png image');
  });

  it('refuses an entry or icon under ui/_fluidcad/, in any case: the name is FluidCAD\'s', () => {
    const reserved = (path: string) => `${JSON.stringify(path)} under ui/_fluidcad/, a name that is FluidCAD's`;
    expect(problem((b) => { b.panels[0].entry = 'ui/_fluidcad/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${reserved('ui/_fluidcad/sheets.html')}`);
    expect(problem((b) => { b.panels[0].entry = 'ui/_FluidCAD/pages/sheets.html'; })).toBe(`whose panel "sheets" has an "entry" ${reserved('ui/_FluidCAD/pages/sheets.html')}`);
    expect(problem((b) => { b.panels[0].icon = 'ui/_fluidcad/sheets.svg'; })).toBe(`whose panel "sheets" has an "icon" ${reserved('ui/_fluidcad/sheets.svg')}`);
    expect(problem((b) => { b.panels[0].commands[0].icon = 'ui/_fluidcad/fit.svg'; }))
      .toBe(`whose panel "sheets" has a button "fit" with an "icon" ${reserved('ui/_fluidcad/fit.svg')}`);
    expect(problem((b) => { b.commands[0].icon = 'ui/_fluidcad/nest.svg'; })).toBe(`whose command "nest" has an "icon" ${reserved('ui/_fluidcad/nest.svg')}`);
    // Deeper down, or as part of a longer name, it is the package's own.
    const block = nest();
    block.panels[0].entry = 'ui/pages/_fluidcad/sheets.html';
    block.panels[0].icon = 'ui/_fluidcad-icons/sheets.svg';
    block.commands[0].icon = 'ui/_fluidcad.svg';
    expect(PackageContributions.parse(block)).not.toHaveProperty('problem');
  });

  it('takes a when that names one of the package\'s providers by its plain id, and, given the facts they tell, only one of those', () => {
    const block = nest();
    block.panels[0].when = 'sheets-ready';
    const parsed = PackageContributions.parse(block);
    expect('contributions' in parsed && parsed.contributions.panels[0].when).toBe('sheets-ready');
    expect(PackageContributions.parse(block, { facts: ['sheets-ready'] })).toHaveProperty('contributions');
    expect(PackageContributions.parse(block, { facts: ['stock'] })).toEqual({
      problem: 'whose panel "sheets" has a "when" "sheets-ready" that is neither a fact FluidCAD tells (sheetMetal, mates, sectionView) '
        + 'nor a fact one of its own providers tells: the providers in its providers/ folder that tell one are stock',
    });
    expect(PackageContributions.whenProblem('sheets-ready', [])).toBe('has a "when" "sheets-ready" that is neither a fact FluidCAD tells '
      + '(sheetMetal, mates, sectionView) nor a fact one of its own providers tells: none of the providers in its providers/ folder tells one');
    // A core fact needs no provider.
    expect(PackageContributions.whenProblem('sheetMetal', [])).toBeNull();
    // The scene tells a provider's fact by its key: the catalog keys the plain id as the engine keys the provider.
    expect(PackageContributions.factOf('@acme/nest', 'sheets-ready')).toBe('@acme/nest:sheets-ready');
    expect(PackageContributions.factOf('@acme/nest', 'sheetMetal')).toBe('sheetMetal');
  });

  it('refuses a slot other than split or full: the bottom slot is not offered to packages', () => {
    expect(problem((b) => { b.panels[0].slot = 'bottom'; }))
      .toBe('whose panel "sheets" has a "slot" "bottom" that is not one of: split, full');
  });

  it('refuses a scenes value other than part and assembly, and a when that is no core fact', () => {
    expect(problem((b) => { b.panels[0].scenes = ['part', 'drawing']; }))
      .toBe('whose panel "sheets" has "scenes" that is not a list of: part, assembly');
    expect(problem((b) => { b.panels[0].scenes = 'part'; }))
      .toBe('whose panel "sheets" has "scenes" that is not a list of: part, assembly');
    // A provider's fact is named by the plain id of one of the package's providers; a key is not.
    expect(problem((b) => { b.panels[0].when = '@acme/nest:sheets'; }))
      .toBe('whose panel "sheets" has a "when" "@acme/nest:sheets" that is neither a fact FluidCAD tells (sheetMetal, mates, sectionView) '
        + 'nor the plain id of one of the package\'s providers');
    expect(problem((b) => { b.commands[0].context = 'sketch'; }))
      .toBe('whose command "nest" has a "context" "sketch" that is not one of: part, assembly');
  });

  it('refuses a split out of range', () => {
    const sentence = 'whose panel "sheets" has a "split" that is not { ratio, stackedRatio }, each a number from 0.22 to 0.78';
    expect(problem((b) => { b.panels[0].split = { ratio: 0.9 }; })).toBe(sentence);
    expect(problem((b) => { b.panels[0].split = { ratio: 0.5, stackedRatio: '0.5' }; })).toBe(sentence);
    expect(problem((b) => { b.panels[0].split = 0.5; })).toBe(sentence);
  });

  it('refuses more than 8 buttons, and a button without an icon', () => {
    expect(problem((b) => {
      b.panels[0].commands = Array.from({ length: 9 }, (_, i) => ({ id: `b${i}`, title: `Button ${i}`, icon: 'ui/icons/fit.svg' }));
    })).toBe('whose panel "sheets" has 9 buttons; a panel can have at most 8');
    expect(problem((b) => { delete b.panels[0].commands[1].icon; }))
      .toBe('whose panel "sheets" has a button "labels" without an "icon"');
    expect(problem((b) => { b.panels[0].commands[1].toggle = 'yes'; }))
      .toBe('whose panel "sheets" has a button "labels" whose "toggle" is not true or false');
  });

  it('refuses a run that is not one of the two forms, or names a panel the block does not declare', () => {
    const forms = 'whose command "nest" has a "run" that is not { "panel": "<panel id>" } or { "output": "<output id>" }, each with optional "args"';
    expect(problem((b) => { delete b.commands[0].run; })).toBe('whose command "nest" has no "run"');
    expect(problem((b) => { b.commands[0].run = 'sheets'; })).toBe(forms);
    expect(problem((b) => { b.commands[0].run = { script: 'ui/nest.js' }; })).toBe(forms);
    expect(problem((b) => { b.commands[0].run = { panel: 'sheets', output: 'flat-pattern' }; })).toBe(forms);
    expect(problem((b) => { b.commands[0].run = { args: {} }; })).toBe(forms);
    expect(problem((b) => { b.commands[0].run = { panel: 'plates' }; }))
      .toBe('whose command "nest" runs the panel "plates", which the package does not declare');
    // A package cannot point at another package's panel.
    expect(problem((b) => { b.commands[0].run = { panel: '@bea-tools/nest:sheets' }; }))
      .toBe('whose command "nest" runs the panel "@bea-tools/nest:sheets", which the package does not declare');
    expect(problem((b) => { b.commands[0].run = { output: '' }; }))
      .toBe(`whose command "nest" runs the output "", which is not a plain id (${ID_RULE})`);
  });

  it('refuses an unknown permission, and a reserved one as not available yet', () => {
    expect(problem((b) => { b.permissions = ['scene:write']; }))
      .toBe('whose permission "scene:write" is not one FluidCAD knows (scene:read, selection)');
    for (const reserved of ['source:write', 'files', 'network']) {
      expect(problem((b) => { b.permissions = ['scene:read', reserved]; }))
        .toBe(`whose permission "${reserved}" is not available in this FluidCAD yet: remove it`);
    }
    expect(problem((b) => { b.permissions = 'scene:read'; })).toBe('whose "permissions" is not a list of strings');
    expect(PackageContributions.RESERVED_PERMISSIONS).toEqual(['source:write', 'files', 'network']);
  });

  it('refuses a block with workbenches as not read yet; documents are read', () => {
    expect(problem((b) => { b.workbenches = []; }))
      .toBe('with "workbenches", which this FluidCAD does not read yet: remove it');
    const block = withDocuments();
    expect('contributions' in PackageContributions.parse(block)).toBe(true);
  });

  it('refuses a key it does not read, on a panel, its split, a button and a command, and names the keys that are read', () => {
    expect(problem((b) => { b.panels[0].whenMising = 'No flat part.'; }))
      .toBe('whose panel "sheets" has a key "whenMising" that is not read (the keys are id, title, entry, slot, scenes, when, whenMissing, icon, split, rail, commands)');
    expect(problem((b) => { b.panels[0].split.stacked = 0.4; }))
      .toBe('whose panel "sheets" has a "split" key "stacked" that is not read (the keys are ratio, stackedRatio)');
    expect(problem((b) => { b.panels[0].commands[0].tooltip = 'Fit'; }))
      .toBe('whose panel "sheets" has a button "fit", which has a key "tooltip" that is not read (the keys are id, title, label, icon, toggle, keywords, shortcut, pick)');
    expect(problem((b) => { b.commands[0].panel = 'sheets'; }))
      .toBe('whose command "nest" has a key "panel" that is not read (the keys are id, title, tip, icon, keywords, context, run, shortcut, toolbar)');
  });

  it('reads an installed manifest that has a key it does not know: the panel and the command are kept', () => {
    const block = nest();
    block.panels[0].fromALaterVersion = true;
    block.commands[0].fromALaterVersion = true;
    const read = PackageContributions.read(block);
    expect(read.panels.map((panel) => panel.id)).toEqual(['sheets']);
    expect(read.commands.map((command) => command.id)).toEqual(['nest']);
  });

  it('refuses lists that are not lists', () => {
    expect(problem((b) => { b.panels = { sheets: {} }; })).toBe('whose "panels" is not a list');
    expect(problem((b) => { b.commands = 'nest'; })).toBe('whose "commands" is not a list');
    expect(problem((b) => { b.panels[0] = 'sheets'; })).toBe('with a panel that is not an object { id, title, entry, … }');
    expect(problem((b) => { b.panels[0].commands = {}; })).toBe('whose panel "sheets" has "commands" that is not a list');
  });

  it('reads a shortcut on a command and on a button, and refuses a malformed one naming who declares it', () => {
    const parsed = PackageContributions.parse(nest());
    expect('contributions' in parsed && parsed.contributions.commands[0].shortcut).toBe('np');
    expect('contributions' in parsed && parsed.contributions.panels[0].commands?.[0].shortcut).toBe('mod+shift+f');
    expect(problem((b) => { b.commands[0].shortcut = 'cmd+n'; }))
      .toBe(`whose command "nest" has a "shortcut" "cmd+n" that is not a shortcut (${SHORTCUT_RULE})`);
    expect(problem((b) => { b.commands[0].shortcut = 7; }))
      .toBe(`whose command "nest" has a "shortcut" 7 that is not a shortcut (${SHORTCUT_RULE})`);
    expect(problem((b) => { b.panels[0].commands[0].shortcut = 'shift+'; }))
      .toBe(`whose panel "sheets" has a button "fit" whose "shortcut" "shift+" is not a shortcut (${SHORTCUT_RULE})`);
  });
});

describe('PackageContributions: a title bar button that opens the part picker (WP 5.10)', () => {
  it('reads a button\'s pick as written, and a button without one as before', () => {
    const block = nest();
    block.panels[0].commands.push({
      id: 'add', title: 'Add parts to the job', icon: 'ui/icons/add.svg',
      pick: { kinds: ['part'], multiple: true, quantities: true, hint: 'The parts to nest' },
    });
    block.panels[0].commands.push({ id: 'one', title: 'Choose one', icon: 'ui/icons/add.svg', pick: {} });
    const parsed = PackageContributions.parse(block);
    expect('contributions' in parsed && parsed.contributions.panels[0].commands).toEqual(block.panels[0].commands);
    expect('contributions' in parsed && parsed.contributions.panels[0].commands?.[0]).not.toHaveProperty('pick');
    expect(PackageContributions.read(block).panels[0].commands).toEqual(block.panels[0].commands);
  });

  it('refuses a pick that does not hold together, naming the button', () => {
    const add = (pick: unknown) => (b: Record<string, any>) => {
      b.panels[0].commands.push({ id: 'add', title: 'Add parts', icon: 'ui/icons/add.svg', pick });
    };
    const who = 'whose panel "sheets" has a button "add" whose "pick"';
    expect(problem(add(true))).toBe(`${who} is not an object { kinds, multiple, quantities, hint }`);
    expect(problem(add(['part']))).toBe(`${who} is not an object { kinds, multiple, quantities, hint }`);
    expect(problem(add({ kinds: [] }))).toBe(`${who} has "kinds" that is a list of: part, assembly, not empty`);
    expect(problem(add({ kinds: ['part', 'sketch'] }))).toBe(`${who} has "kinds" that is a list of: part, assembly, not empty`);
    expect(problem(add({ kinds: 'part' }))).toBe(`${who} has "kinds" that is a list of: part, assembly, not empty`);
    expect(problem(add({ multiple: 'yes' }))).toBe(`${who} has a "multiple" that is not true or false`);
    expect(problem(add({ quantities: 1 }))).toBe(`${who} has a "quantities" that is not true or false`);
    expect(problem(add({ hint: 7 }))).toBe(`${who} has a "hint" that is not a string`);
    expect(problem(add({ hint: 'x'.repeat(201) }))).toBe(`${who} has a "hint" of 201 characters; it can have at most 200`);
    expect(problem(add({ multiple: true, count: 3 })))
      .toBe(`${who} has a key "count" that is not read (the keys are kinds, multiple, quantities, hint)`);
  });

  it('read keeps the button and what it can read of its pick: a pick that is no object leaves a plain button', () => {
    const block = nest();
    block.panels[0].commands.push(
      { id: 'add', title: 'Add parts', icon: 'ui/icons/add.svg', pick: { kinds: ['sketch', 'assembly'], multiple: 'yes', quantities: true, hint: 'x'.repeat(250), later: 1 } },
      { id: 'plain', title: 'Plain', icon: 'ui/icons/add.svg', pick: 'parts' },
    );
    const [, , add, plain] = PackageContributions.read(block).panels[0].commands!;
    expect(add).toEqual({ id: 'add', title: 'Add parts', icon: 'ui/icons/add.svg', pick: { kinds: ['assembly'], quantities: true, hint: 'x'.repeat(200) } });
    expect(plain).toEqual({ id: 'plain', title: 'Plain', icon: 'ui/icons/add.svg' });
  });
});

describe('PackageContributions: the kinds of document a package adds (WP 4.3)', () => {
  it('reads each document as written, its subject none when left out, and the list only when one is declared', () => {
    const parsed = PackageContributions.parse(withDocuments());
    expect('contributions' in parsed && parsed.contributions.documents).toEqual([
      { id: 'job', suffix: '.job.json', title: 'Nesting job', icon: 'ui/icons/job.svg', panel: 'sheets', subject: 'field', template: 'ui/templates/job.json' },
      { id: 'report', suffix: '.report.js', title: 'Cut report', panel: 'report', subject: 'none' },
    ]);
    const none = PackageContributions.parse({ ...withDocuments(), documents: [] });
    expect('contributions' in none && 'documents' in none.contributions).toBe(false);
    expect(PackageContributions.isEmpty({ permissions: [], panels: [], commands: [] })).toBe(true);
  });

  it('takes a code document about the model it imports, beside it', () => {
    const block = withDocuments();
    block.documents = [{ id: 'cam', suffix: '.cam.js', title: 'Toolpaths', panel: 'sheets', subject: 'import', template: 'ui/cam.js' }];
    const parsed = PackageContributions.parse(block);
    expect('contributions' in parsed && parsed.contributions.documents?.[0]).toMatchObject({ suffix: '.cam.js', subject: 'import' });
  });

  it('refuses a suffix that is not .<word>.js or .<word>.json', () => {
    const rule = PackageContributions.DOCUMENT_SUFFIX_RULE;
    for (const suffix of ['.job', 'job.json', '.Job.json', '.job.ts', '.a.b.json', '.1job.json', '.job_x.json', '..json', '.job.JSON']) {
      expect(documentProblem((b) => { b.documents[0].suffix = suffix; }), suffix)
        .toBe(`whose document "job" has a "suffix" ${JSON.stringify(suffix)} that is not ${rule}`);
    }
    expect(documentProblem((b) => { b.documents[0].suffix = 7; }))
      .toBe(`whose document "job" has a "suffix" 7 that is not ${rule}`);
    expect(documentProblem((b) => { delete b.documents[0].suffix; })).toBe('whose document "job" has no "suffix"');
  });

  it('refuses a core suffix or one of its aliases, naming the kind', () => {
    expect(documentProblem((b) => { b.documents[1].suffix = '.params.js'; }))
      .toBe('whose document "report" has the "suffix" ".params.js", which is FluidCAD\'s own file kind "params" (Global params): choose another word');
    expect(documentProblem((b) => { b.documents[1].suffix = '.fluid.js'; }))
      .toBe('whose document "report" has the "suffix" ".fluid.js", which is FluidCAD\'s own file kind "part" (Part): choose another word');
    for (const suffix of ['.part.js', '.assembly.js', '.feature.js']) {
      expect(documentProblem((b) => { b.documents[1].suffix = suffix; }), suffix).toContain('which is FluidCAD\'s own file kind');
    }
  });

  it('refuses two documents of one suffix, or of one id', () => {
    expect(documentProblem((b) => { b.documents[1].suffix = '.job.json'; b.documents[1].panel = 'sheets'; b.documents[1].subject = 'field'; }))
      .toBe('with two documents of the suffix ".job.json", "job" and "report": a file of the suffix can open only one: give each document its own suffix');
    expect(documentProblem((b) => { b.documents[1].id = 'job'; }))
      .toBe('with two documents of the id "job": give each document its own id');
  });

  it('refuses a panel the package does not declare, and a document with no panel', () => {
    expect(documentProblem((b) => { b.documents[0].panel = 'plates'; }))
      .toBe('whose document "job" opens the panel "plates", which the package does not declare');
    expect(documentProblem((b) => { b.documents[0].panel = '@bea-tools/nest:sheets'; }))
      .toBe('whose document "job" opens the panel "@bea-tools/nest:sheets", which the package does not declare');
    expect(documentProblem((b) => { delete b.documents[0].panel; })).toBe('whose document "job" has no "panel"');
  });

  it('refuses a workbench, alone or with a panel', () => {
    expect(documentProblem((b) => { delete b.documents[0].panel; b.documents[0].workbench = 'nesting'; }))
      .toBe('whose document "job" has a "workbench", which this FluidCAD does not read yet: name a "panel" instead');
    expect(documentProblem((b) => { b.documents[0].workbench = 'nesting'; }))
      .toBe('whose document "job" has both a "panel" and a "workbench": a document opens one of them');
  });

  it('refuses a subject the document\'s form rules out, and one that is no subject', () => {
    expect(documentProblem((b) => { b.documents[0].subject = 'import'; }))
      .toBe('whose document "job" is a data document (.job.json) whose "subject" is "import", which only a code document (".<word>.js") has: a data document names its model by "field"');
    expect(documentProblem((b) => { b.documents[0].suffix = '.job.js'; b.documents[0].template = 'ui/templates/job.js'; }))
      .toBe('whose document "job" is a code document (.job.js) whose "subject" is "field", which only a data document (".<word>.json") has: a code document names its model by "import"');
    expect(documentProblem((b) => { b.documents[0].subject = 'model'; }))
      .toBe('whose document "job" has a "subject" "model" that is not one of: import, field, none');
  });

  it('refuses a document about no model beside the model, and one about a model in its place', () => {
    expect(documentProblem((b) => { b.documents[0].subject = 'none'; }))
      .toBe('whose document "job" is about no model ("subject" "none") and opens the panel "sheets" beside the model: give that panel "slot": "full", in the model\'s place, or give the document a "subject"');
    expect(documentProblem((b) => { delete b.documents[0].subject; }))
      .toContain('is about no model ("subject" "none")');
    expect(documentProblem((b) => { b.documents[1].subject = 'import'; }))
      .toBe('whose document "report" names its model by "import" and opens the panel "report" in the model\'s place, which would hide that model: give the panel "slot": "split", or the document "subject": "none"');
  });

  it('refuses a template or an icon that is not a file of ui/ of the right kind', () => {
    expect(documentProblem((b) => { b.documents[0].template = 'templates/job.json'; })).toContain('whose document "job" has a "template"');
    expect(documentProblem((b) => { b.documents[0].template = 'ui/templates/job.js'; })).toContain('a .json file, as the document is');
    expect(documentProblem((b) => { b.documents[1].template = 'ui/report.json'; })).toContain('a .js file, as the document is');
    expect(documentProblem((b) => { b.documents[0].template = 'ui/_fluidcad/job.json'; })).toContain('whose document "job" has a "template"');
    expect(documentProblem((b) => { b.documents[0].icon = 'ui/icons/job.gif'; })).toContain('whose document "job" has an "icon"');
  });

  it('refuses a key it does not read, a missing title or id, and a list that is no list', () => {
    expect(documentProblem((b) => { b.documents[0].extension = '.job.json'; }))
      .toBe('whose document "job" has a key "extension" that is not read (the keys are id, suffix, title, icon, panel, workbench, subject, template)');
    expect(documentProblem((b) => { delete b.documents[0].title; })).toBe('whose document "job" has no "title"');
    expect(documentProblem((b) => { delete b.documents[0].id; })).toBe('with a document without an "id"');
    expect(documentProblem((b) => { b.documents = { job: {} }; })).toBe('whose "documents" is not a list');
  });

  it('lists the templates and icons of documents among the files a set names', () => {
    const parsed = PackageContributions.parse(withDocuments());
    const files = 'contributions' in parsed ? PackageContributions.filesOf(parsed.contributions) : [];
    expect(files.filter((file) => file.owner.startsWith('document'))).toEqual([
      { path: 'ui/icons/job.svg', owner: 'document "job"', role: 'icon' },
      { path: 'ui/templates/job.json', owner: 'document "job"', role: 'template' },
    ]);
  });

  it('read keeps the documents that hold together: not a core suffix, a second of one suffix, or one whose panel is gone', () => {
    const block = withDocuments();
    block.documents.push(
      { id: 'params', suffix: '.params.js', title: 'Params', panel: 'report' },
      { id: 'job2', suffix: '.job.json', title: 'Job again', panel: 'sheets', subject: 'field' },
      { id: 'plates', suffix: '.plates.json', title: 'Plates', panel: 'plates', subject: 'field' },
      { id: 'later', suffix: '.later.json', title: 'Later', panel: 'sheets', subject: 'field', fromALaterVersion: true },
    );
    expect(PackageContributions.read(block).documents?.map((document) => document.id)).toEqual(['job', 'report', 'later']);
    expect(PackageContributions.read(nest())).not.toHaveProperty('documents');
  });

  it('says why a manifest\'s documents cannot be installed: a core suffix, a template or an icon the archive lacks', () => {
    const block = withDocuments();
    const files = PackageContributions.filesOf(PackageContributions.read(block)).map((file) => file.path);
    expect(PackageContributions.manifestProblem(block, files)).toBeNull();
    expect(PackageContributions.manifestProblem({ documents: {} }, files)).toBe('its "documents" is not a list');
    expect(PackageContributions.manifestProblem(block, files.filter((file) => file !== 'ui/templates/job.json')))
      .toBe("the document 'job' declares the template ui/templates/job.json, which the package doesn't ship");
    expect(PackageContributions.manifestProblem(block, files.filter((file) => file !== 'ui/icons/job.svg')))
      .toBe("the document 'job' declares the icon ui/icons/job.svg, which the package doesn't ship");
    block.documents[1].suffix = '.part.js';
    expect(PackageContributions.manifestProblem(block, files))
      .toBe('the document \'report\' takes the suffix .part.js, which is FluidCAD\'s own file kind "part" (Part)');
  });
});

describe('PackageContributions: where a panel is opened from', () => {
  it('reads a rail button on a panel with an icon, and a toolbar group on a command with one', () => {
    const block = nest();
    block.panels[0].rail = true;
    block.commands[0].toolbar = 'sheet-metal';
    const parsed = PackageContributions.parse(block);
    expect(parsed).toEqual({ contributions: { permissions: block.permissions, panels: block.panels, commands: block.commands } });
    expect('contributions' in parsed && parsed.contributions.panels[0].rail).toBe(true);
    expect('contributions' in parsed && parsed.contributions.commands[0].toolbar).toBe('sheet-metal');
    // Left out, a panel has no rail button and a command no toolbar button.
    const plain = PackageContributions.parse(nest());
    expect('contributions' in plain && plain.contributions.panels[0]).not.toHaveProperty('rail');
    expect('contributions' in plain && plain.contributions.commands[0]).not.toHaveProperty('toolbar');
  });

  it('takes rail: false on a panel without an icon', () => {
    const parsed = PackageContributions.parse({ panels: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', rail: false }] });
    expect('contributions' in parsed && parsed.contributions.panels[0].rail).toBe(false);
  });

  it('refuses a rail button on a panel with no icon, and a rail that is not true or false', () => {
    expect(problem((b) => { b.panels[0].rail = true; delete b.panels[0].icon; }))
      .toBe('whose panel "sheets" asks for a button in the side rail ("rail") without an "icon" to show there');
    expect(problem((b) => { b.panels[0].rail = 'left'; })).toBe('whose panel "sheets" has a "rail" that is not true or false');
  });

  it('refuses a toolbar on a command with no icon', () => {
    expect(problem((b) => { b.commands[0].toolbar = 'sheet-metal'; delete b.commands[0].icon; }))
      .toBe('whose command "nest" asks for a toolbar button ("toolbar") without an "icon" to show there');
  });

  it('refuses a toolbar that is not a plain name, is over 40 characters, or names a panel\'s title bar', () => {
    for (const name of ['', 'sheet metal', 7, ['create']]) {
      expect(problem((b) => { b.commands[0].toolbar = name; }))
        .toBe(`whose command "nest" has a "toolbar" ${JSON.stringify(name)} that is not a plain name (${ID_RULE})`);
    }
    expect(problem((b) => { b.commands[0].toolbar = 'x'.repeat(41); }))
      .toBe('whose command "nest" has a "toolbar" of 41 characters; it can have at most 40');
    const parsed = PackageContributions.parse({ ...nest(), commands: [{ ...nest().commands[0], toolbar: 'x'.repeat(40) }] });
    expect('contributions' in parsed).toBe(true);
    expect(problem((b) => { b.commands[0].toolbar = 'panel:sheets'; }))
      .toBe('whose command "nest" has a "toolbar" "panel:sheets" that starts with "panel:", which names a panel\'s own title bar: declare the button under the panel\'s "commands"');
  });

  it('read drops a rail or a toolbar with no icon, or a malformed one, and keeps the panel and the command', () => {
    const block = nest();
    block.panels[0].rail = true;
    block.commands[0].toolbar = 'sheet-metal';
    expect(PackageContributions.read(block).panels[0].rail).toBe(true);
    expect(PackageContributions.read(block).commands[0].toolbar).toBe('sheet-metal');

    delete block.panels[0].icon;
    delete block.commands[0].icon;
    const read = PackageContributions.read(block);
    expect(read.panels.map((panel) => panel.id)).toEqual(['sheets']);
    expect(read.panels[0]).not.toHaveProperty('rail');
    expect(read.commands.map((command) => command.id)).toEqual(['nest']);
    expect(read.commands[0]).not.toHaveProperty('toolbar');

    const malformed = nest();
    malformed.panels[0].rail = 'yes';
    malformed.commands[0].toolbar = 'panel:sheets';
    expect(PackageContributions.read(malformed).panels[0]).not.toHaveProperty('rail');
    expect(PackageContributions.read(malformed).commands[0]).toMatchObject({ id: 'nest' });
    expect(PackageContributions.read(malformed).commands[0]).not.toHaveProperty('toolbar');
  });
});

describe('PackageContributions.isShortcut', () => {
  // The page binds a declared shortcut with `ShortcutManager.register`,
  // which throws on a spelling it does not take: the two must agree on
  // every one of these.
  const EXAMPLES = [
    'c', 'fp', 'll', 'mod+z', 'mod+shift+z', 'ctrl+y', 'alt+shift+e', 'meta+k', 'mod+enter', 'shift+f5', 'mod+1', 'mod+Z',
    '', 'F', 'Fp', 'f p', 'f1', 'mod', 'mod+', '+z', 'mod++', 'ctrl+alt', 'cmd+z', 'Ctrl+z', 'mod-z', 'mod +z', 'z+mod',
  ];

  it('takes letter chords and modifier combos, and nothing else', () => {
    expect(EXAMPLES.filter((keys) => PackageContributions.isShortcut(keys))).toEqual([
      'c', 'fp', 'll', 'mod+z', 'mod+shift+z', 'ctrl+y', 'alt+shift+e', 'meta+k', 'mod+enter', 'shift+f5', 'mod+1', 'mod+Z',
      // Three letters typed in turn, and a combo whose key is named "alt".
      'mod', 'ctrl+alt',
      // A combo is read without regard to case; a chord is lowercase.
      'Ctrl+z',
    ]);
    expect(PackageContributions.isShortcut(undefined)).toBe(false);
    expect(PackageContributions.isShortcut(['mod', 'z'])).toBe(false);
  });

  it('takes exactly the spellings the page\'s ShortcutManager binds', () => {
    const binds = (keys: string): boolean => {
      try {
        new ShortcutManager().register(keys, () => {});
        return true;
      } catch {
        return false;
      }
    };
    for (const keys of EXAMPLES) {
      // The manager binds the empty chord to nothing reachable; a package may not declare it.
      if (keys === '') {
        continue;
      }
      expect(PackageContributions.isShortcut(keys), JSON.stringify(keys)).toBe(binds(keys));
    }
  });
});

describe('PackageContributions.read: an installed manifest', () => {
  it('reads what pack wrote', () => {
    const block = nest();
    expect(PackageContributions.read({ manifestVersion: 1, ...block }))
      .toEqual({ permissions: block.permissions, panels: block.panels, commands: block.commands });
  });

  it('reads a manifest from before panels, and anything that is no manifest, as nothing', () => {
    const nothing = { permissions: [], panels: [], commands: [] };
    expect(PackageContributions.read({ manifestVersion: 1, name: '@acme/kit', features: [], parts: [] })).toEqual(nothing);
    expect(PackageContributions.read(null)).toEqual(nothing);
    expect(PackageContributions.read({ panels: 'sheets', commands: {}, permissions: 'selection' })).toEqual(nothing);
  });

  it('keeps a panel whose when names one of the package\'s providers, and drops one whose when is no plain id', () => {
    const block = nest();
    block.panels.push(
      { id: 'plates', title: 'Plates', entry: 'ui/plates.html', when: 'plates' },
      { id: 'stock', title: 'Stock', entry: 'ui/stock.html', when: '@acme/other:stock' },
    );
    const read = PackageContributions.read(block);
    expect(read.panels.map((panel) => [panel.id, panel.when])).toEqual([['sheets', 'sheetMetal'], ['plates', 'plates']]);
  });

  it('drops a malformed panel and keeps the rest', () => {
    const block = nest();
    block.panels.push({ id: 'plates', title: 'Plates', entry: '../plates.html' }, { id: 'stock', title: 'Stock', entry: 'ui/stock.html' });
    const read = PackageContributions.read(block);
    expect(read.panels.map((panel) => panel.id)).toEqual(['sheets', 'stock']);
    expect(read.panels[1].slot).toBe('split');
    expect(read.commands.map((command) => command.id)).toEqual(['nest']);
  });

  it('drops a command whose panel was dropped, a malformed one, and a second of one id', () => {
    const block = nest();
    block.panels[0].slot = 'bottom';
    block.commands.push(
      { id: 'dxf', title: 'Export sheets', run: { output: 'flat-pattern' } },
      { id: 'dxf', title: 'Export again', run: { output: 'flat-pattern' } },
      { id: 'pdf', run: { output: 'flat-pattern' } },
    );
    const read = PackageContributions.read(block);
    expect(read.panels).toEqual([]);
    expect(read.commands).toEqual([{ id: 'dxf', title: 'Export sheets', run: { output: 'flat-pattern' } }]);
  });

  it('drops a panel whose page is under ui/_fluidcad/, which is never the package\'s to serve', () => {
    const block = nest();
    block.panels.push({ id: 'stock', title: 'Stock', entry: 'ui/_fluidcad/stock.html' });
    expect(PackageContributions.read(block).panels.map((panel) => panel.id)).toEqual(['sheets']);
  });

  it('drops an unknown or reserved permission, so an older engine grants less', () => {
    expect(PackageContributions.read({ permissions: ['scene:read', 'network', 'clipboard', 7, 'scene:read'] }).permissions).toEqual(['scene:read']);
  });

  it('drops a malformed shortcut and keeps the command and the button that declared it', () => {
    const block = nest();
    block.commands[0].shortcut = 'cmd+n';
    block.panels[0].commands[0].shortcut = '';
    const read = PackageContributions.read(block);
    expect(read.commands[0]).toMatchObject({ id: 'nest', title: 'Nest parts' });
    expect(read.commands[0]).not.toHaveProperty('shortcut');
    expect(read.panels[0].commands?.map((button) => [button.id, button.shortcut])).toEqual([['fit', undefined], ['labels', undefined]]);
  });
});

describe('PackageContributions: keys, paths and the files a set names', () => {
  it('keys an id by its package, as a feature is keyed', () => {
    expect(PackageContributions.keyOf('@acme/nest', 'sheets')).toBe('@acme/nest:sheets');
    expect(PackageContributions.keyOf('@acme/nest', 'sheets')).toBe(FeatureKey.of('@acme/nest', 'sheets'));
    expect(PackageContributions.parseKey('@acme/nest:sheets')).toEqual(FeatureKey.parse('@acme/nest:sheets'));
    expect(PackageContributions.parseKey('sheets')).toEqual({ packageName: null, id: 'sheets' });
  });

  it('names the folder of ui/ that is FluidCAD\'s, and tells a path under it, in any case', () => {
    expect(PackageContributions.UI_RESERVED).toBe('_fluidcad');
    for (const path of ['ui/_fluidcad', 'ui/_fluidcad/panel-kit.css', 'ui/_FLUIDCAD/a/b.svg']) {
      expect(PackageContributions.isReservedUiPath(path), path).toBe(true);
    }
    for (const path of ['ui/sheets.html', 'ui/lib/_fluidcad/x.css', 'ui/_fluidcad.css', '_fluidcad/panel-kit.css', 'docs/_fluidcad/x.md', 'ui']) {
      expect(PackageContributions.isReservedUiPath(path), path).toBe(false);
    }
  });

  it('names the facts the engine tells of every scene', () => {
    expect(PackageContributions.CORE_FACTS).toEqual(SceneFacts.CORE);
  });

  it('lists every file a set names, with who names it', () => {
    const parsed = PackageContributions.parse(nest());
    expect('contributions' in parsed && PackageContributions.filesOf(parsed.contributions)).toEqual([
      { path: 'ui/sheets.html', owner: 'panel "sheets"', role: 'entry' },
      { path: 'ui/icons/sheets.svg', owner: 'panel "sheets"', role: 'icon' },
      { path: 'ui/icons/fit.svg', owner: 'panel "sheets"\'s button "fit"', role: 'icon' },
      { path: 'ui/icons/labels.svg', owner: 'panel "sheets"\'s button "labels"', role: 'icon' },
      { path: 'ui/icons/nest.svg', owner: 'command "nest"', role: 'icon' },
    ]);
  });

  it('says why a manifest\'s contributions cannot be installed: a key that is no list, a page or an icon the archive lacks', () => {
    const block = nest();
    const files = PackageContributions.filesOf(PackageContributions.read(block)).map((file) => file.path);
    expect(PackageContributions.manifestProblem(block, files)).toBeNull();
    expect(PackageContributions.manifestProblem({ features: [] }, [])).toBeNull();
    expect(PackageContributions.manifestProblem({ panels: {} }, files)).toBe('its "panels" is not a list');
    expect(PackageContributions.manifestProblem({ permissions: 'selection' }, files)).toBe('its "permissions" is not a list');
    expect(PackageContributions.manifestProblem(block, files.filter((file) => file !== 'ui/sheets.html')))
      .toBe("the panel 'sheets' declares the entry ui/sheets.html, which the package doesn't ship");
    expect(PackageContributions.manifestProblem(block, files.filter((file) => file !== 'ui/icons/labels.svg')))
      .toBe("the panel 'sheets' declares the icon ui/icons/labels.svg, which the package doesn't ship");
    expect(PackageContributions.manifestProblem(block, files.filter((file) => file !== 'ui/icons/nest.svg')))
      .toBe("the command 'nest' declares the icon ui/icons/nest.svg, which the package doesn't ship");
  });
});

describe('PackageFields: the block with contributions', () => {
  it('reads them into contributions, absent for a block that declares none', () => {
    const block = nest();
    const parsed = PackageFields.parseInfo(block);
    expect(parsed).toEqual({
      info: {
        name: '@acme/nest',
        version: '0.3.0',
        contributions: { permissions: block.permissions, panels: block.panels, commands: block.commands },
      },
    });
    expect(PackageFields.parseInfo({ name: '@acme/kit', version: '0.1.0' })).toEqual({ info: { name: '@acme/kit', version: '0.1.0' } });
  });

  it('refuses the whole block on a problem, as for every other field', () => {
    const block = nest();
    block.permissions.push('network');
    expect(PackageFields.parseInfo(block)).toEqual({ problem: 'whose permission "network" is not available in this FluidCAD yet: remove it' });
  });

  it('keeps the author\'s permissions, panels and commands as written, and where written, through a write', () => {
    const existing = {
      panels: [{ title: 'Cut sheets', id: 'sheets', entry: 'ui/sheets.html', rail: false }],
      name: '@acme/nest',
      permissions: ['selection', 'scene:read'],
      version: '0.3.0',
      commands: [{ run: { panel: 'sheets' }, id: 'nest', title: 'Nest parts' }],
      description: 'Nesting',
    };
    const parsed = PackageFields.parseInfo(existing);
    if ('problem' in parsed) {
      throw new Error(parsed.problem);
    }
    // A version bump: the info as read, written back with one field changed.
    const merged = PackageFields.mergeInfo({ ...parsed.info, version: '0.3.1' }, existing);
    expect(merged).toEqual({ ...existing, version: '0.3.1' });
    expect(Object.keys(merged)).toEqual(['name', 'version', 'description', 'panels', 'permissions', 'commands']);
    // Written as the author wrote them: no slot filled in, no key dropped or moved.
    expect(JSON.stringify(merged.panels)).toBe(JSON.stringify(existing.panels));
    expect(JSON.stringify(merged.commands)).toBe(JSON.stringify(existing.commands));
    expect(merged).not.toHaveProperty('contributions');
  });
});

describe('PackageContributions: what a package\'s panels may do, as the user is told (WP 5.4)', () => {
  it('words each permission as what the panel\'s page may do, for one panel and for several', () => {
    expect(PackageContributions.permissionSentence('scene:read', 1)).toBe(
      'Its panel can read the model on screen: which file is open, the name and type of each feature, '
        + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.');
    expect(PackageContributions.permissionSentence('selection', 2)).toBe(
      'Its panels can see what you point at and select in the 3D view, clear the selection, '
        + 'light up faces and edges there, and ask you to click on the model to pick something.');
    expect(PackageContributions.noPermissionSentence(1)).toBe('Its panel draws in its own frame and reads nothing of the model.');
    expect(PackageContributions.noPermissionSentence(3)).toBe('Its panels draw in their own frame and read nothing of the model.');
    // A name this FluidCAD does not know is said, and not granted.
    expect(PackageContributions.permissionSentence('files', 1)).toBe('Its panel asks for "files", which this FluidCAD does not know and will not grant.');
  });

  it('reads a manifest\'s panels and the lines of what they may do: the known permissions in the table\'s order, then the unknown ones', () => {
    const manifest = { panels: nest().panels, permissions: ['files', 'selection', 'scene:read', 'selection'] };
    expect(PackageContributions.accessOf(manifest)).toEqual({
      panels: [{ id: 'sheets', title: 'Cut sheets' }],
      lines: [
        PackageContributions.permissionSentence('scene:read', 1),
        PackageContributions.permissionSentence('selection', 1),
        PackageContributions.permissionSentence('files', 1),
      ],
    });
  });

  it('says the panels read nothing when they ask for nothing it grants, and nothing at all of a package without panels', () => {
    const two = [{ id: 'a', title: 'A', entry: 'ui/a.html' }, { id: 'b', title: 'B', entry: 'ui/b.html' }];
    expect(PackageContributions.accessOf({ panels: two })!.lines).toEqual([PackageContributions.noPermissionSentence(2)]);
    expect(PackageContributions.accessOf({ panels: two, permissions: ['network'] })!.lines).toEqual([
      PackageContributions.noPermissionSentence(2),
      PackageContributions.permissionSentence('network', 2),
    ]);
    expect(PackageContributions.accessOf({ permissions: ['scene:read'], commands: [] })).toBeNull();
    expect(PackageContributions.accessOf(null)).toBeNull();
  });

  it('says a package\'s code runs whenever a project is open when its manifest lists a provider or an output, and nothing otherwise', () => {
    const sentence = 'Its code runs in FluidCAD whenever a project is open, to work out what its panels and exports show.';
    expect(PackageContributions.providerCodeSentence()).toBe(sentence);
    expect(PackageContributions.providerCodeOf({ providers: [{ id: 'sheets' }] })).toBe(sentence);
    expect(PackageContributions.providerCodeOf({ outputs: [{ id: 'sheets-csv' }] })).toBe(sentence);
    expect(PackageContributions.providerCodeOf({ providers: [], outputs: [] })).toBeNull();
    expect(PackageContributions.providerCodeOf(nest())).toBeNull();
    expect(PackageContributions.providerCodeOf(null)).toBeNull();
  });

  it('tells a panel API newer than the engine\'s only for a package with panels, and only a whole number', () => {
    const panels = nest().panels;
    expect(PackageContributions.newerPanelApi({ panels, panelApi: 2 }, 1)).toBe(2);
    expect(PackageContributions.newerPanelApi({ panels, panelApi: 1 }, 1)).toBeNull();
    // Packed before panelApi was written: version 1.
    expect(PackageContributions.newerPanelApi({ panels }, 1)).toBeNull();
    expect(PackageContributions.newerPanelApi({ panelApi: 2 }, 1)).toBeNull();
    expect(PackageContributions.newerPanelApi({ panels, panelApi: '2' }, 1)).toBeNull();
    expect(PackageContributions.isPanelApi(1)).toBe(true);
    for (const bad of [0, -1, 1.5, '1', null]) {
      expect(PackageContributions.isPanelApi(bad), String(bad)).toBe(false);
    }
  });
});
