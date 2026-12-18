import { beforeEach, describe, expect, it } from 'vitest';
import { DocumentWorkspaces, type DocumentWorkspaceKind, type DocumentShowArgs } from '../src/workspace/document-workspaces';

// The page's side of a document's tab (workspace-panels-plan WP 4.3): a
// package's document about a model asks the server for that model before
// its workspace opens beside it; one about no model opens its workspace at once.
// The workspace host is a fake that records what it is asked; the server a
// fake whose answers the test releases by hand.

const JOB: DocumentWorkspaceKind = { id: '@acme/nest:job', workspace: '@acme/nest:sheets', subject: 'field' };
const REPORT: DocumentWorkspaceKind = { id: '@acme/nest:report', workspace: '@acme/nest:report', subject: 'none' };
const HTML: DocumentWorkspaceKind = { id: 'html', workspace: 'html-page', subject: 'none' };

let calls: string[];
let held: string | null;
let answers: { absPath: string; resolve(args: DocumentShowArgs): void; reject(err: Error): void }[];
let workspaces: DocumentWorkspaces;

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  calls = [];
  held = null;
  answers = [];
  workspaces = new DocumentWorkspaces({
    host: {
      openForDocument: (kind, absPath, args) => {
        calls.push(`open ${kind.workspace} ${absPath}${args === undefined ? '' : ` ${JSON.stringify(args)}`}`);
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
    isFramed: workspaceId => workspaceId.includes(':'),
  });
});

describe('DocumentWorkspaces', () => {
  it('opens the workspace of a document about no model at once: a package\'s told the document\'s path from the root, the host\'s own as before', () => {
    expect(workspaces.open('/ws/a.report.js', REPORT)).toBe(true);
    expect(workspaces.open('/ws/page.html', HTML)).toBe(true);
    expect(calls).toEqual([
      'open @acme/nest:report /ws/a.report.js {"document":"a.report.js","subject":null}',
      'open html-page /ws/page.html',
    ]);
    expect(answers).toEqual([]);
  });

  it('asks the server for the model of a document about one, then opens its workspace beside it on what the server found', async () => {
    expect(workspaces.open('/ws/cuts/a.job.json', JOB)).toBe(false);
    expect(calls).toEqual(['leave']);
    answers[0].resolve({ document: 'cuts/a.job.json', subject: 'parts/bracket.part.js' });
    await settle();
    expect(calls.at(-1)).toBe('open @acme/nest:sheets /ws/cuts/a.job.json {"document":"cuts/a.job.json","subject":"parts/bracket.part.js"}');
  });

  it('opens a document a workspace just made (documents.create, open: true) on the model it names, as any tab of it (WP D3)', async () => {
    // The workspace that made it was open from its launcher, on the model: no document was active.
    expect(workspaces.open('/ws/shop/bench-2.quote.json', { id: '@acme/kerf:quote', workspace: '@acme/kerf:quotes', subject: 'field' })).toBe(false);
    expect(answers.map(answer => answer.absPath)).toEqual(['/ws/shop/bench-2.quote.json']);
    answers[0].resolve({ document: 'shop/bench-2.quote.json', subject: 'shop/bench.part.js' });
    await settle();
    expect(calls).toEqual([
      'leave',
      'open @acme/kerf:quotes /ws/shop/bench-2.quote.json {"document":"shop/bench-2.quote.json","subject":"shop/bench.part.js"}',
    ]);
  });

  it('opens it about no model when the server can\'t say, the scene left as it is', async () => {
    workspaces.open('/ws/a.job.json', JOB);
    answers[0].reject(new Error('offline'));
    await settle();
    expect(calls.at(-1)).toBe('open @acme/nest:sheets /ws/a.job.json {"document":"a.job.json","subject":null}');
  });

  it('opens nothing for a tab left, or another activated, before the server answered', async () => {
    workspaces.open('/ws/a.job.json', JOB);
    workspaces.leave();
    answers[0].resolve({ document: 'a.job.json', subject: null });
    await settle();
    expect(calls).toEqual(['leave', 'leave']);
    workspaces.open('/ws/a.job.json', JOB);
    workspaces.open('/ws/b.job.json', JOB);
    answers[1].resolve({ document: 'a.job.json', subject: null });
    answers[2].resolve({ document: 'b.job.json', subject: null });
    await settle();
    expect(calls.filter(call => call.startsWith('open'))).toEqual(['open @acme/nest:sheets /ws/b.job.json {"document":"b.job.json","subject":null}']);
  });

  it('leaves the last kind\'s workspace at once for another kind, and keeps the same kind\'s open until it is told the new file', () => {
    workspaces.open('/ws/a.report.js', REPORT);
    workspaces.open('/ws/a.job.json', JOB);
    expect(calls.at(-1)).toBe('leave');
    calls = [];
    workspaces.open('/ws/b.job.json', JOB);
    expect(calls).toEqual([]);
  });

  it('finds the model again when the active document changes on disk, and tells the workspace the document holds', async () => {
    workspaces.open('/ws/a.job.json', JOB);
    answers[0].resolve({ document: 'a.job.json', subject: 'one.part.js' });
    await settle();
    workspaces.fileChanged('/ws/other.job.json');
    expect(answers).toHaveLength(1);
    workspaces.fileChanged('/ws/a.job.json');
    answers[1].resolve({ document: 'a.job.json', subject: 'two.part.js' });
    await settle();
    expect(calls.at(-1)).toBe('update /ws/a.job.json {"document":"a.job.json","subject":"two.part.js"}');
  });

  it('opens a package\'s workspace that came after its tab became active, once the workspaces are on the page', async () => {
    let framed = false;
    const late = new DocumentWorkspaces({
      host: {
        openForDocument: (kind, absPath, args) => {
          calls.push(`open ${kind.workspace} ${absPath}${args === undefined ? '' : ` ${JSON.stringify(args)}`}`);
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
    late.workspacesChanged();
    expect(calls.at(-1)).toBe('open @acme/nest:report /ws/a.report.js {"document":"a.report.js","subject":null}');
    // Held now: later catalogs change nothing.
    late.workspacesChanged();
    expect(calls).toHaveLength(2);
    late.leave();
    late.workspacesChanged();
    expect(calls).toHaveLength(2);
  });

  it('tells a package\'s workspace no file outside the project', () => {
    expect(workspaces.open('/elsewhere/a.report.js', REPORT)).toBe(false);
    expect(calls).toEqual(['leave']);
  });
});
