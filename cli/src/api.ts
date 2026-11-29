import { settings } from './config.ts';
import { ASK_THE_PERSON, CliError, EXIT, offerUpdate } from './out.ts';

declare const TOBOS_VERSION: string;
export const VERSION = typeof TOBOS_VERSION === 'string' ? TOBOS_VERSION : 'dev';

/** Is version a newer than b? Plain x.y.z; anything else (a checkout's "dev") never is. */
export function newer(a: string, b: string): boolean {
  const parse = (v: string) =>
    /^\d+\.\d+\.\d+/.test(v) ? v.split('.').map((n) => parseInt(n)) : null;
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  /** Send no token (for login). */
  anonymous?: boolean;
  server?: string;
  /** For a raw body. */
  contentType?: string;
  /**
   * `server` is Mail's origin, as the server the token was made by named it (`/api/me`): the
   * token may go there too (mail.ts).
   */
  mail?: boolean;
  /**
   * The most milliseconds the request and its answer may take, for one a command can do without
   * (`open`'s share link): past it, it fails as an unreachable server does.
   */
  timeoutMs?: number;
}

export async function api<T = Record<string, unknown>>(
  path: string,
  options: ApiOptions = {},
): Promise<T> {
  const response = await request(path, options);
  const text = await response.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 500) };
  }
  if (!response.ok) throw failure(response, data);
  return data as T;
}

/**
 * A failed response as an error, with what the server says besides (a limit's plan) for --json.
 * A plan's limit (402) or a View only deck (423) exits with 5, and says whose decision it is.
 */
export function failure(response: Response, data: unknown, prefix = ''): CliError {
  // `{ error, message }`: `error` is the code, `message` what to do.
  const { error, message, ...extra } = data as { error?: string; message?: string };
  const said = prefix + (message ?? error ?? `${response.status} ${response.statusText}`);
  const limit = response.status === 402 || response.status === 423;
  return new CliError(
    limit ? `${said}\n${ASK_THE_PERSON}` : said,
    response.status === 401 ? EXIT.auth : limit ? EXIT.limit : EXIT.error,
    { ...extra, status: response.status },
  );
}

export async function request(path: string, options: ApiOptions = {}): Promise<Response> {
  const { server, token } = settings();
  const target = options.server ?? server;
  const headers: Record<string, string> = {
    'user-agent': `tobos/${VERSION}`,
    accept: 'application/json',
  };
  // Not a browser: say which server we mean, so SvelteKit's cross-site check has an origin.
  headers.origin = target;
  if (!options.anonymous) {
    if (!token)
      throw new CliError(
        'Not logged in: run `tobos login`, and give the person the address it prints.',
        EXIT.auth,
      );
    // The token is the server's it was made by, and goes to no other: not to the server a
    // working copy's git remote names, whoever set that remote (git's helper is as strict).
    if (!options.mail && new URL(target).origin !== new URL(server).origin)
      throw new CliError(
        `This deck is on ${target}, but you are logged in to ${server}, and the token goes only there. Log in to the deck's server with \`tobos login --server ${target}\`.`,
        EXIT.auth,
      );
    headers.authorization = `Bearer ${token}`;
  }
  let body: BodyInit | undefined;
  if (options.body instanceof Uint8Array || options.body instanceof ReadableStream) {
    body = options.body as BodyInit;
    if (options.contentType) headers['content-type'] = options.contentType;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const url = `${target}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      duplex: 'half',
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    } as RequestInit);
  } catch (error) {
    throw new CliError(
      `Can't reach ${target}: ${(error as Error).cause ?? (error as Error).message}`,
    );
  }
  // The server names the latest CLI on every response: the one place people learn of a new
  // one, and with it of a newer skill, which the new CLI writes over the old.
  const latest = response.headers.get('tobos-latest-cli');
  if (latest && newer(latest, VERSION))
    offerUpdate(`tobos ${latest} is out (you have ${VERSION}): npm i -g @tobos/cli`);
  return response;
}
