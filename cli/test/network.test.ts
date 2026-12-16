/**
 * The CLI on a company network: through the proxy the environment names, trusting a certificate
 * the computer trusts and Node doesn't (a network that inspects its traffic), and, where neither
 * helps, an error that says what to change. Each in a `tobos whoami` of its own, as fetch's
 * dispatcher is the process's.
 */
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttp, type Server } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const main = join(import.meta.dirname, '../src/main.ts');
const dir = mkdtempSync(join(tmpdir(), 'tobos-network-'));
const ME = JSON.stringify({ email: 'ada@example.com', apps: ['present'] });

/** `tobos whoami --json` with these variables besides a clean environment of its own. */
function whoami(env: Record<string, string>) {
  return new Promise<{ code: number; out: Record<string, unknown> }>((done) =>
    execFile(
      'node',
      [main, 'whoami', '--json'],
      {
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          XDG_CONFIG_HOME: dir,
          TOBOS_TOKEN: 'tobos_secret',
          ...env,
        },
      },
      (error, stdout) => done({ code: error ? Number(error.code) : 0, out: JSON.parse(stdout) }),
    ),
  );
}

const listen = async (server: Server) => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
};

/** A company's own root, and a certificate for localhost it signed, as an inspecting proxy has. */
function companyCertificates() {
  const at = (name: string) => join(dir, name);
  const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
  openssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    at('ca.key'),
    '-out',
    at('ca.pem'),
    '-days',
    '2',
    '-subj',
    '/CN=Company inspection',
  );
  openssl(
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    at('host.key'),
    '-out',
    at('host.csr'),
    '-subj',
    '/CN=localhost',
  );
  writeFileSync(at('ext'), 'subjectAltName=DNS:localhost');
  openssl(
    'x509',
    '-req',
    '-in',
    at('host.csr'),
    '-CA',
    at('ca.pem'),
    '-CAkey',
    at('ca.key'),
    '-CAcreateserial',
    '-out',
    at('host.pem'),
    '-days',
    '2',
    '-extfile',
    at('ext'),
  );
  return {
    ca: at('ca.pem'),
    key: readFileSync(at('host.key')),
    cert: readFileSync(at('host.pem')),
  };
}

describe('the CLI on a company network', () => {
  /** What the proxy was asked for, by the address asked. */
  const proxied: string[] = [];
  let proxy = '';
  let tobos = '';
  let ca = '';
  const servers: Server[] = [];

  beforeAll(async () => {
    // Tobos, as the only way out of the network reaches it: a proxy that tunnels every address
    // it is asked for (CONNECT) to it.
    const plain = createHttp((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(ME);
    });
    const plainPort = await listen(plain);
    const proxyServer = createHttp((_req, res) => res.writeHead(405).end());
    proxyServer.on('connect', (req, socket, head) => {
      proxied.push(req.url!);
      const upstream = connect(plainPort, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
        upstream.write(head);
        upstream.pipe(socket).pipe(upstream);
      });
      upstream.on('error', () => socket.destroy());
    });
    proxy = `http://127.0.0.1:${await listen(proxyServer)}`;
    const company = companyCertificates();
    ca = company.ca;
    const tls = createHttps({ key: company.key, cert: company.cert }, (_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(ME);
    });
    tobos = `https://localhost:${await listen(tls)}`;
    servers.push(plain, proxyServer, tls);
  });
  afterAll(() => servers.forEach((server) => server.close()));

  it('goes through the proxy HTTPS_PROXY or HTTP_PROXY names', async () => {
    const { code, out } = await whoami({
      TOBOS_SERVER: 'http://tobos.example',
      HTTP_PROXY: proxy,
    });
    expect(code).toBe(0);
    expect(out).toMatchObject({ email: 'ada@example.com' });
    expect(proxied).toContain('tobos.example:80');
  });

  it('takes a proxy without its scheme, as curl does', async () => {
    const { code, out } = await whoami({
      TOBOS_SERVER: 'http://bare.example',
      HTTP_PROXY: proxy.replace('http://', ''),
    });
    expect(code).toBe(0);
    expect(out).toMatchObject({ email: 'ada@example.com' });
    expect(proxied).toContain('bare.example:80');
  });

  it('goes through the proxy from the bundle npm ships too, where undici is a chunk of its own', async () => {
    // As build.ts bundles: undici, CommonJS, lands in a chunk whose one export is its default.
    const out = join(dir, 'bundle');
    await esbuild.build({
      entryPoints: { network: join(import.meta.dirname, '../src/network.ts') },
      outdir: out,
      splitting: true,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      banner: {
        js: "import { createRequire as __tobosRequire } from 'node:module';\nconst require = __tobosRequire(import.meta.url);",
      },
      logLevel: 'silent',
    });
    const script = join(out, 'probe.mjs');
    writeFileSync(
      script,
      "import { ready } from './network.js';\nawait ready();\nconst r = await fetch('http://bundled.example/api/me');\nconsole.log(JSON.stringify(await r.json()));\n",
    );
    const said = await new Promise<string>((done, fail) =>
      execFile(
        'node',
        [script],
        { env: { PATH: process.env.PATH, HTTP_PROXY: proxy } },
        (error, stdout, stderr) => (error ? fail(new Error(stderr)) : done(stdout)),
      ),
    );
    expect(JSON.parse(said)).toMatchObject({ email: 'ada@example.com' });
    expect(proxied).toContain('bundled.example:80');
  });

  // SSL_CERT_FILE stands for the computer's certificates on Linux alone: macOS and Windows keep
  // theirs elsewhere, where this test can't put one.
  it.skipIf(process.platform === 'darwin' || process.platform === 'win32')(
    'trusts a certificate the computer trusts, where Node’s own list doesn’t have it',
    async () => {
      const { code, out } = await whoami({ TOBOS_SERVER: tobos, SSL_CERT_FILE: ca });
      expect(code).toBe(0);
      expect(out).toMatchObject({ email: 'ada@example.com' });
    },
  );

  it('says which certificate to ask IT for, where the computer doesn’t trust it either', async () => {
    const { code, out } = await whoami({
      TOBOS_SERVER: tobos,
      SSL_CERT_FILE: join(dir, 'none.pem'),
    });
    expect(code).not.toBe(0);
    expect(out.error).toMatch(/certificate this computer doesn't trust/);
    expect(out.error).toMatch(/NODE_EXTRA_CA_CERTS/);
  });

  it('says to set HTTPS_PROXY where the network closes the connection, and names the proxy that failed', async () => {
    // A port nothing listens on, as a network refuses what goes past its proxy.
    const shut = createHttp();
    const port = await listen(shut);
    await new Promise((done) => shut.close(done));
    const closed = await whoami({ TOBOS_SERVER: `http://127.0.0.1:${port}` });
    expect(closed.out.error).toMatch(/Behind a proxy, set HTTPS_PROXY/);
    const broken = await whoami({
      TOBOS_SERVER: 'http://tobos.example',
      HTTP_PROXY: `http://127.0.0.1:${port}`,
    });
    expect(broken.out.error).toContain(`through the proxy 127.0.0.1:${port}`);
  });
});
