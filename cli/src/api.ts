import { settings } from './config.ts';
import { ready, retry, unreachable } from './network.ts';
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
  /** `server` is Mail's origin, as the token's own server named it: the token may go there too. */
  mail?: boolean;
  /** Past this, the request fails as an unreachable server does. */
  timeoutMs?: number;
  /** This token, sent to `server` only, rather than the one logged in: a login's old or new one. */
  token?: string;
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
 * A plan's limit (402) or a frozen deck (423) exits with 5, and says whose decision it is.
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
  const logged = settings();
  const target = options.server ?? logged.server;
  // A token given goes to the server it was given with, and is checked against no other.
  const server = options.token ? target : logged.server;
  const token = options.token ?? logged.token;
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
  // One deadline for the request, a second try included.
  const signal = options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
  const send = () =>
    fetch(url, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      duplex: 'half',
      ...(signal ? { signal } : {}),
    } as RequestInit);
  let response: Response;
  try {
    await ready();
    response = await send();
  } catch (error) {
    // A certificate Node doesn't know, the computer may: once more, trusting it. A stream sent
    // once can't be sent again; the next request goes so.
    try {
      if (!(body instanceof ReadableStream) && (await retry(error))) response = await send();
      else throw error;
    } catch (again) {
      throw new CliError(unreachable(target, again));
    }
  }
  // The server names the latest CLI on every response: the one place people learn of a new one.
  const latest = response.headers.get('tobos-latest-cli');
  if (latest && newer(latest, VERSION))
    offerUpdate(`tobos ${latest} is out (you have ${VERSION}): npm i -g @tobos/cli`);
  return response;
}
