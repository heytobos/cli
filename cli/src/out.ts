/**
 * Every command prints human text by default, and exactly one JSON object on stdout with
 * --json. Progress goes to stderr either way.
 */
export const EXIT = { ok: 0, error: 1, problems: 2, auth: 3, conflict: 4, limit: 5 } as const;

/** Said after a plan's limit or a frozen deck (exit 5), so the agent asks, not works around it. */
export const ASK_THE_PERSON =
  'This is for the person you work for to decide: show them the above, and wait for their answer. Don’t work around it, for instance by building the deck outside Tobos.';

export class CliError extends Error {
  readonly exit: number;
  readonly extra: Record<string, unknown>;

  constructor(message: string, exit: number = EXIT.error, extra: Record<string, unknown> = {}) {
    super(message);
    this.exit = exit;
    this.extra = extra;
  }
}

/** Set once a server names a newer CLI than this one. */
export let update: string | undefined;
export function offerUpdate(line: string) {
  update = line;
}

export interface Output {
  json: boolean;
  /** Progress, to stderr. Quiet in --json mode unless `always`. */
  note(message: string, always?: boolean): void;
  result(value: Record<string, unknown>, human: () => string | void): void;
}

/** Show terminal controls as text while keeping the CLI's line breaks and tabs. */
export function terminalText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

export function createOutput(json: boolean): Output {
  return {
    json,
    note(message, always = false) {
      if (!json || always) process.stderr.write(`${terminalText(message)}\n`);
    },
    result(value, human) {
      // An agent reads only stdout in --json mode, so a newer CLI is news in the result itself.
      if (json) process.stdout.write(`${JSON.stringify(update ? { ...value, update } : value)}\n`);
      else {
        const text = human();
        if (text) process.stdout.write(terminalText(text.endsWith('\n') ? text : `${text}\n`));
      }
    },
  };
}
