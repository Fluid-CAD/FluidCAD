import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentPanels, type DocumentPanelKind, type DocumentShowArgs } from '../src/workspace/document-panels';

// The page's side of a document's tab (workspace-panels-plan WP 4.3): a
// package's document about a model asks the server for that model before
// its panel opens beside it; one about no model opens its panel at once.
// The panel host is a fake that records what it is asked; the server a
// fake whose answers the test releases by hand.

const JOB: DocumentPanelKind = { id: '@acme/nest:job', panel: '@acme/nest:sheets', subject: 'field' };
const REPORT: DocumentPanelKind = { id: '@acme/nest:report', panel: '@acme/nest:report', subject: 'none' };
const HTML: DocumentPanelKind = { id: 'html', panel: 'html-page', subject: 'none' };

let calls: string[];
let held: string | null;
let answers: { absPath: string; resolve(args: DocumentShowArgs): void; reject(err: Error): void }[];
let panels: DocumentPanels;

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  calls = [];
  held = null;
  answers = [];
  panels = new DocumentPanels({
    host: {
      openForDocument: (kind, absPath, args) => {
        calls.push(`open ${kind.panel} ${absPath}${args === undefined ? '' : ` ${JSON.stringify(args)}`}`);
        held = absPath;
        return kind.subject !== 'import' && kind.subject !== 'field';
      },
      leaveDocument: () => {
        calls.push('leave');
        held = null;
      },
      updateDocument: (absPath, args) => void calls.push(`update ${absPath} ${JSON.stringify(args)}`),
      get documentPath() {
        return held;
      },
    },
    relativePath: absPath => (absPath.startsWith('/ws/') ? absPath.slice('/ws/'.length) : null),
    openSubject: absPath => new Promise((resolve, reject) => answers.push({ absPath, resolve, reject })),
    isFramed: panelId => panelId.includes(':'),
  });
});

describe('DocumentPanels', () => {
  it('opens the panel of a document about no model at once: a package\'s told the document\'s path from the root, the host\'s own as before', () => {
    expect(panels.open('/ws/a.report.js', REPORT)).toBe(true);
    expect(panels.open('/ws/page.html', HTML)).toBe(true);
    expect(calls).toEqual([
      'open @acme/nest:report /ws/a.report.js {"document":"a.report.js","subject":null}',
      'open html-page /ws/page.html',
    ]);
    expect(answers).toEqual([]);
  });

  it('asks the server for the model of a document about one, then opens its panel beside it on what the server found', async () => {
    expect(panels.open('/ws/cuts/a.job.json', JOB)).toBe(false);
    expect(calls).toEqual(['leave']);
    answers[0].resolve({ document: 'cuts/a.job.json', subject: 'parts/bracket.part.js' });
    await settle();
    expect(calls.at(-1)).toBe('open @acme/nest:sheets /ws/cuts/a.job.json {"document":"cuts/a.job.json","subject":"parts/bracket.part.js"}');
  });

  it('opens it about no model when the server can\'t say, the scene left as it is', async () => {
    panels.open('/ws/a.job.json', JOB);
    answers[0].reject(new Error('offline'));
    await settle();
    expect(calls.at(-1)).toBe('open @acme/nest:sheets /ws/a.job.json {"document":"a.job.json","subject":null}');
  });

  it('opens nothing for a tab left, or another activated, before the server answered', async () => {
    panels.open('/ws/a.job.json', JOB);
    panels.leave();
    answers[0].resolve({ document: 'a.job.json', subject: null });
    await settle();
    expect(calls).toEqual(['leave', 'leave']);
    panels.open('/ws/a.job.json', JOB);
    panels.open('/ws/b.job.json', JOB);
    answers[1].resolve({ document: 'a.job.json', subject: null });
    answers[2].resolve({ document: 'b.job.json', subject: null });
    await settle();
    expect(calls.filter(call => call.startsWith('open'))).toEqual(['open @acme/nest:sheets /ws/b.job.json {"document":"b.job.json","subject":null}']);
  });

  it('leaves the last kind\'s panel at once for another kind, and keeps the same kind\'s open until it is told the new file', () => {
    panels.open('/ws/a.report.js', REPORT);
    panels.open('/ws/a.job.json', JOB);
    expect(calls.at(-1)).toBe('leave');
    calls = [];
    panels.open('/ws/b.job.json', JOB);
    expect(calls).toEqual([]);
  });

  it('finds the model again when the active document changes on disk, and tells the panel the document holds', async () => {
    panels.open('/ws/a.job.json', JOB);
    answers[0].resolve({ document: 'a.job.json', subject: 'one.part.js' });
    await settle();
    panels.fileChanged('/ws/other.job.json');
    expect(answers).toHaveLength(1);
    panels.fileChanged('/ws/a.job.json');
    answers[1].resolve({ document: 'a.job.json', subject: 'two.part.js' });
    await settle();
    expect(calls.at(-1)).toBe('update /ws/a.job.json {"document":"a.job.json","subject":"two.part.js"}');
  });

  it('opens a package\'s panel that came after its tab became active, once the panels are on the page', async () => {
    let framed = false;
    const late = new DocumentPanels({
      host: {
        openForDocument: (kind, absPath, args) => {
          calls.push(`open ${kind.panel} ${absPath}${args === undefined ? '' : ` ${JSON.stringify(args)}`}`);
          if (framed) {
            held = absPath;
          }
          return framed;
        },
        leaveDocument: () => {
          held = null;
        },
        updateDocument: () => {},
        get documentPath() {
          return held;
        },
      },
      relativePath: absPath => absPath.slice('/ws/'.length),
      openSubject: async () => ({ document: 'x', subject: null }),
      isFramed: () => framed,
    });
    late.open('/ws/a.report.js', REPORT);
    expect(calls).toEqual(['open @acme/nest:report /ws/a.report.js']);
    framed = true;
    late.panelsChanged();
    expect(calls.at(-1)).toBe('open @acme/nest:report /ws/a.report.js {"document":"a.report.js","subject":null}');
    // Held now: later catalogs change nothing.
    late.panelsChanged();
    expect(calls).toHaveLength(2);
    late.leave();
    late.panelsChanged();
    expect(calls).toHaveLength(2);
  });

  it('tells a package\'s panel no file outside the workspace', () => {
    expect(panels.open('/elsewhere/a.report.js', REPORT)).toBe(false);
    expect(calls).toEqual(['leave']);
  });
});
