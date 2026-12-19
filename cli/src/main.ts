import { parseArgs, type ParseArgsConfig } from 'node:util';
import { VERSION } from './api.ts';
import * as commands from './commands.ts';
import { commandHelp, HELP } from './help.ts';
import { mail } from './mail.ts';
import { CliError, createOutput, EXIT, update, type Output } from './out.ts';
import { refresh } from './skill.ts';

const COMMON: ParseArgsConfig['options'] = {
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

type Handler = (out: Output, args: commands.Args) => Promise<void>;

const TABLE: Record<string, { run: Handler; options?: ParseArgsConfig['options'] }> = {
  login: {
    run: commands.login,
    options: { server: { type: 'string' }, ref: { type: 'string' } },
  },
  logout: { run: commands.logout },
  whoami: { run: commands.whoami },
  ls: { run: commands.ls },
  new: {
    run: commands.create,
    options: {
      dir: { type: 'string' },
      'no-pull': { type: 'boolean' },
      theme: { type: 'string' },
      'theme-from': { type: 'string' },
      folder: { type: 'string' },
      workspace: { type: 'string' },
      drive: { type: 'string' },
      from: { type: 'string' },
    },
  },
  mv: {
    run: commands.mv,
    options: {
      name: { type: 'string' },
      workspace: { type: 'string' },
      drive: { type: 'string' },
      from: { type: 'string' },
      seat: { type: 'string', multiple: true },
      dry: { type: 'boolean' },
    },
  },
  mkdir: { run: commands.mkdir },
  pull: { run: commands.pull },
  outline: {
    run: commands.outline,
    options: {
      deck: { type: 'string' },
      after: { type: 'string' },
      before: { type: 'string' },
      chapter: { type: 'string' },
      start: { type: 'boolean' },
      title: { type: 'string' },
      hidden: { type: 'boolean' },
      all: { type: 'boolean' },
    },
  },
  notes: {
    run: commands.notes,
    options: {
      deck: { type: 'string' },
      notes: { type: 'string' },
      caption: { type: 'string' },
    },
  },
  check: {
    run: commands.check,
    options: {
      types: { type: 'boolean' },
      follow: { type: 'string' },
      version: { type: 'string' },
    },
  },
  push: {
    run: commands.push,
    options: {
      message: { type: 'string', short: 'm' },
      publish: { type: 'string' },
      follow: { type: 'string' },
      version: { type: 'string' },
    },
  },
  open: {
    run: commands.open,
    options: {
      deck: { type: 'string' },
      print: { type: 'boolean' },
    },
  },
  skill: { run: commands.skill },
  comments: {
    run: commands.comments,
    options: {
      deck: { type: 'string' },
      out: { type: 'string' },
      'no-pictures': { type: 'boolean' },
    },
  },
  mail: {
    run: mail,
    options: {
      inbox: { type: 'string' },
      label: { type: 'string', multiple: true },
      max: { type: 'string' },
      page: { type: 'string' },
      thread: { type: 'string' },
      draft: { type: 'string' },
      add: { type: 'string', multiple: true },
      remove: { type: 'string', multiple: true },
      archive: { type: 'boolean' },
      read: { type: 'boolean' },
      unread: { type: 'boolean' },
      star: { type: 'boolean' },
      restore: { type: 'boolean' },
      // Sort's before `trash`: refused, naming it.
      trash: { type: 'boolean' },
      untrash: { type: 'boolean' },
      to: { type: 'string', multiple: true },
      cc: { type: 'string', multiple: true },
      bcc: { type: 'string', multiple: true },
      subject: { type: 'string' },
      reply: { type: 'string' },
      text: { type: 'string' },
    },
  },
  render: {
    run: commands.render,
    options: {
      all: { type: 'boolean' },
      film: { type: 'boolean' },
      frames: { type: 'string' },
      out: { type: 'string' },
      scale: { type: 'string' },
      deck: { type: 'string' },
      message: { type: 'string', short: 'm' },
      rev: { type: 'string' },
    },
  },
};

async function main(argv: string[]) {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help' || name === '-h') {
    // `tobos help <command>`: that command's, as `tobos <command> --help` gives it.
    const asked = name === 'help' ? rest[0] : undefined;
    const help = asked ? commandHelp(asked, rest[1]) : HELP;
    if (help === undefined) {
      process.stderr.write(`tobos: Unknown command "${asked}". \`tobos help\` lists them.\n`);
      process.exitCode = EXIT.error;
    } else process.stdout.write(help);
    return;
  }
  if (name === '--version' || name === '-v' || name === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const command = TABLE[name];
  const json = rest.includes('--json');
  const out = createOutput(json);
  try {
    if (!command) throw new CliError(`Unknown command "${name}". \`tobos help\` lists them.`);
    let parsed;
    try {
      parsed = parseArgs({
        args: rest,
        options: { ...COMMON, ...command.options },
        allowPositionals: true,
      });
    } catch (error) {
      throw new CliError(`${(error as Error).message}. \`tobos help\` shows the options.`);
    }
    if (parsed.values.help) {
      process.stdout.write(commandHelp(name, parsed.positionals[0]) ?? HELP);
      return;
    }
    if (name !== 'skill')
      for (const { dir, reason } of refresh())
        out.note(
          `Couldn't update the skill in ${dir} (${reason}); \`tobos skill install\`, run where it may write there, does.`,
        );
    await command.run(out, {
      positionals: parsed.positionals,
      values: parsed.values as commands.Args['values'],
    });
  } catch (error) {
    const known = error instanceof CliError;
    const message = known ? error.message : `${(error as Error).stack ?? error}`;
    if (json)
      process.stdout.write(
        `${JSON.stringify({ ok: false, error: message, ...(known ? error.extra : {}), ...(update ? { update } : {}) })}\n`,
      );
    else process.stderr.write(`tobos: ${message}\n`);
    process.exitCode = known ? error.exit : EXIT.error;
  }
  if (update && !json) process.stderr.write(`${update}\n`);
}

await main(process.argv.slice(2));
