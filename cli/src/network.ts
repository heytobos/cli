/**
 * A company network, for the requests the CLI makes (api.ts). Node's fetch goes past the proxy the
 * environment names (HTTPS_PROXY, HTTP_PROXY, NO_PROXY), and trusts its own list of certificates,
 * not the computer's, where a network that inspects its traffic installed its own. So the CLI goes
 * through undici, the library under Node's fetch, on every Node it runs on (22.18 has neither
 * `http.setGlobalProxyFromEnv` nor `tls.setDefaultCACertificates`): with a proxy named, from the
 * first request; with the computer's certificates, once a certificate was refused. Neither loads
 * undici on a network that needs neither.
 */
import tls from 'node:tls';

/** Where a company's IT reads which addresses Tobos needs, and the CLI's error sends the person. */
export const NETWORK_PAGE = 'https://tobos.ai/it#network';

const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

/** A proxy's address as undici takes it: `proxy.corp:8080`, as curl takes it, is http's. */
const addressOf = (value: string | undefined) => {
  const proxy = value?.trim();
  return proxy && !/^[a-z][a-z0-9+.-]*:\/\//i.test(proxy) ? `http://${proxy}` : proxy || undefined;
};

/** The proxy the environment names, if any, as curl and npm read it. */
export const proxyOf = (env: NodeJS.ProcessEnv = process.env): string | undefined =>
  addressOf(PROXY_VARS.map((name) => env[name]).find((value) => !!value?.trim()));

/** What fetch goes through now: Node's own, undici with the proxy, or that and the computer's certificates. */
let through: 'node' | 'proxy' | 'computer' = 'node';

/**
 * Fetch through the proxy the environment names, and with `computer`, trusting the certificates
 * the computer trusts besides Node's own (and NODE_EXTRA_CA_CERTS's).
 */
async function use(computer: boolean): Promise<void> {
  // undici is CommonJS: its exports are its default's, from source and from the bundle's chunk
  // alike, where it has no named ones.
  const { EnvHttpProxyAgent, setGlobalDispatcher } = (await import('undici')).default;
  const ca = computer
    ? [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]
    : undefined;
  const { env } = process;
  setGlobalDispatcher(
    new EnvHttpProxyAgent({
      // As undici reads them, the lower case first, with what curl takes besides.
      httpProxy: addressOf(env.http_proxy || env.HTTP_PROXY),
      httpsProxy: addressOf(env.https_proxy || env.HTTPS_PROXY),
      ...(ca ? { connect: { ca }, requestTls: { ca }, proxyTls: { ca } } : {}),
    }),
  );
  through = computer ? 'computer' : 'proxy';
}

/** Before a request: through the proxy, once, if the environment names one. */
export async function ready(): Promise<void> {
  if (through === 'node' && proxyOf()) await use(false);
}

/** The codes of a certificate that isn't one of those Node trusts. */
const UNTRUSTED = new Set([
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
]);

/** The code of what failed, from fetch's error or its cause. */
export function codeOf(error: unknown): string | undefined {
  for (let at = error as { code?: unknown; cause?: unknown } | undefined, i = 0; at && i < 4; i++) {
    if (typeof at.code === 'string') return at.code;
    at = at.cause as typeof at;
  }
  return undefined;
}

/**
 * After a request failed: whether to send it again, now trusting the computer's certificates, as
 * a certificate Node doesn't know was refused, and they weren't trusted yet.
 */
export async function retry(error: unknown): Promise<boolean> {
  if (through === 'computer' || !UNTRUSTED.has(codeOf(error) ?? '')) return false;
  await use(true);
  return true;
}

/** Why `target` couldn't be reached, and what to do, as the person or their IT can act on it. */
export function unreachable(target: string, error: unknown): string {
  const host = URL.parse(target)?.host ?? target;
  const code = codeOf(error);
  const cause = String((error as Error).cause ?? (error as Error).message);
  const proxy = proxyOf();
  // The proxy by its host alone: its address may carry a login, which goes into no transcript.
  const via = proxy && (URL.parse(proxy)?.host || 'in HTTPS_PROXY');
  const it = `On a company network, ask IT to allow the addresses at ${NETWORK_PAGE}.`;
  if (code && UNTRUSTED.has(code))
    return `Can't reach ${host}: the network shows a certificate this computer doesn't trust (${code}). A company network that inspects traffic installs its own: ask IT for it, and set NODE_EXTRA_CA_CERTS to its file.`;
  if (/Proxy response \(407\)/.test(cause))
    return `Can't reach ${host}: the proxy ${via ?? ''} asks for a login. Put it in the proxy's address, as http://user:password@host:port, in HTTPS_PROXY.`;
  if (proxy && /Proxy response|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(`${code} ${cause}`))
    return `Can't reach ${host} through the proxy ${via}: ${cause}. Check HTTPS_PROXY, or set NO_PROXY=${host} if this network reaches it directly. ${it}`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return `Can't reach ${host}: its name doesn't resolve on this network (${code}). This computer is offline, or the network allows only some addresses. ${it}`;
  if (
    !proxy &&
    [
      'ECONNREFUSED',
      'ECONNRESET',
      'ETIMEDOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_SOCKET',
    ].includes(code ?? '')
  )
    return `Can't reach ${host}: the network closed the connection (${code}). Behind a proxy, set HTTPS_PROXY to its address. ${it}`;
  return `Can't reach ${host}: ${cause}`;
}
