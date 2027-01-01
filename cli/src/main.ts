import { parseArgs, type ParseArgsConfig } from 'node:util';
import { VERSION } from './api.ts';
import type { Args } from './commands.ts';
import { commandHelp, HELP } from './help.ts';
import { CliError, createOutput, EXIT, terminalText, update } from './out.ts';
import { refresh } from './skill.ts';
import { TABLE } from './table.ts';

const COMMON: ParseArgsConfig['options'] = {
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

async function main(argv: string[]) {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help' || name === '-h') {
    // `tobos help <command>`: that command's, as `tobos <command> --help` gives it.
    const asked = name === 'help' ? rest[0] : undefined;
    const help = asked ? commandHelp(asked, rest[1]) : HELP;
    if (help === undefined) {
      process.stderr.write(
        terminalText(`tobos: Unknown command "${asked}". \`tobos help\` lists them.\n`),
      );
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
      if (name === 'check' && (error as Error).message.startsWith("Unknown option '--types'"))
        throw new CliError('`tobos check --types` has been removed. Run `tobos check`.');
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
      values: parsed.values as Args['values'],
    });
  } catch (error) {
    const known = error instanceof CliError;
    const message = known ? error.message : `${(error as Error).stack ?? error}`;
    if (json)
      process.stdout.write(
        `${JSON.stringify({ ok: false, error: message, ...(known ? error.extra : {}), ...(update ? { update } : {}) })}\n`,
      );
    else process.stderr.write(`tobos: ${terminalText(message)}\n`);
    process.exitCode = known ? error.exit : EXIT.error;
  }
  if (update && !json) process.stderr.write(`${terminalText(update)}\n`);
}

await main(process.argv.slice(2));
