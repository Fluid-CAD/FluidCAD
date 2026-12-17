import { describe, it, expect } from 'vitest';
import path from 'path';
import { Command } from 'commander';
import { projectDirectory } from '../lib/options.js';
import { registerDeprecateCommand } from '../commands/deprecate.js';
import { registerExportCommand } from '../commands/export.js';
import { registerInterfereCommand } from '../commands/interfere.js';
import { registerListingCommand } from '../commands/listing.js';
import { registerPackCommand } from '../commands/pack.js';
import { registerPackageCommand } from '../commands/package.js';
import { registerPublishCommand } from '../commands/publish.js';
import { registerServeCommand } from '../commands/serve.js';
import { registerVersionCommand } from '../commands/version.js';

// `--project <path>`, the project a command works on, and `-w, --workspace
// <path>`, the name it had through 0.1.0: every command that takes one takes
// the other, help lists only `--project`, and both name the same directory.

/** Every command that works on a project directory, by its path of names. */
function projectCommands(): { name: string; command: Command }[] {
  const program = new Command();
  for (const register of [
    registerDeprecateCommand, registerExportCommand, registerInterfereCommand, registerListingCommand,
    registerPackCommand, registerPackageCommand, registerPublishCommand, registerServeCommand, registerVersionCommand,
  ]) {
    register(program);
  }
  const found: { name: string; command: Command }[] = [];
  const walk = (command: Command, names: string[]) => {
    if (command.options.some((option) => option.long === '--project')) {
      found.push({ name: names.join(' '), command });
    }
    for (const sub of command.commands) {
      walk(sub, [...names, sub.name()]);
    }
  };
  walk(program, []);
  return found;
}

/** The options `args` set on the command at `name`, parsed on a fresh copy without running its action. */
function parsed(name: string, args: string[]): Record<string, unknown> {
  const command = projectCommands().find((entry) => entry.name === name)!.command;
  command.parseOptions(args);
  return command.opts();
}

describe('the project flag', () => {
  const commands = projectCommands();

  it('is on every command that works on a project', () => {
    expect(commands.map((entry) => entry.name).sort()).toEqual([
      'deprecate',
      'export', 'export dxf', 'export png', 'export step', 'export stl', 'export svg',
      'interfere',
      'listing notes', 'listing screenshots add', 'listing screenshots card', 'listing screenshots list',
      'listing screenshots order', 'listing screenshots remove', 'listing set', 'listing show',
      'pack', 'package init', 'publish', 'serve', 'version',
    ].sort());
  });

  it.each(commands.map((entry) => [entry.name, entry.command] as const))('%s lists --project in its help, and not --workspace', (_name, command) => {
    const help = command.helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).not.toContain('--workspace');
    expect(help).not.toMatch(/-w,/);
  });

  it.each(commands.map((entry) => entry.name))('%s still takes -w and --workspace for the project', (name) => {
    expect(projectDirectory(parsed(name, ['--project', '/cad/bracket']))).toBe(path.resolve('/cad/bracket'));
    expect(projectDirectory(parsed(name, ['--workspace', '/cad/lantern']))).toBe(path.resolve('/cad/lantern'));
    expect(projectDirectory(parsed(name, ['-w', '/cad/fork']))).toBe(path.resolve('/cad/fork'));
  });
});

describe('projectDirectory', () => {
  it('takes --project over the old --workspace, and the current directory without either', () => {
    expect(projectDirectory({ project: 'a', workspace: 'b' })).toBe(path.resolve('a'));
    expect(projectDirectory({ workspace: 'b' })).toBe(path.resolve('b'));
    expect(projectDirectory({})).toBe(process.cwd());
  });
});
