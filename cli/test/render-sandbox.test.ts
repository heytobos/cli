/** Chromium's sandbox round a deck someone else wrote: asked for first, given up only where it can't start. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LaunchOptions } from 'playwright-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const launch = vi.fn<(options: LaunchOptions) => Promise<unknown>>();
vi.mock('playwright-core', () => ({ chromium: { launch } }));

const dir = mkdtempSync(join(tmpdir(), 'tobos-render-'));
const nothing = async () => undefined;
const page = { setDefaultTimeout() {}, on() {}, goto: nothing, waitForFunction: nothing };
const browser = {
  newPage: async () => ({ ...page, evaluate: nothing, close: nothing }),
  close: nothing,
};
/** As Playwright words a browser that ended as it started: its command, then what it wrote. */
const died = (wrote: string) =>
  new Error(
    `browserType.launch: Target closed\n  - <launching> /sandbox/chrome\n  - [pid=7][err] ${wrote}`,
  );

let said: string[];
let render: () => Promise<unknown>;
const asked = () => launch.mock.calls.map(([options]) => options.chromiumSandbox ?? false);

beforeEach(async () => {
  vi.stubEnv('XDG_CACHE_HOME', dir);
  vi.stubEnv('TOBOS_BROWSER', '/sandbox/chrome');
  said = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((line) => said.push(String(line)) > 0);
  launch.mockReset().mockResolvedValue(browser);
  vi.resetModules();
  const { renderBeats } = await import('../src/render.ts');
  render = () => renderBeats('http://x/', [], { dir, film: false, frames: 2, scale: 1, note() {} });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('starts Chromium once, in its sandbox', async () => {
  await render();
  expect(asked()).toEqual([true]);
  expect(said).toEqual([]);
});

it.each([
  'FATAL:zygote_host_impl_linux.cc(129)] No usable sandbox!',
  'ERROR:zygote_host_impl_linux.cc(117)] Running as root without --no-sandbox is not supported.',
  'FATAL:zygote_host_impl_linux.cc(207)] Failed to move to new namespace: Operation not permitted',
])('goes without where the sandbox cannot start, and says so once: %s', async (wrote) => {
  launch.mockRejectedValueOnce(died(wrote));
  await render();
  await render();
  expect(asked()).toEqual([true, false, false]);
  expect(said).toEqual(["Chromium's sandbox can't start here: rendering without it.\n"]);
});

it('goes without inside another sandbox on macOS, where its pages die', async () => {
  const newPage = vi.fn().mockRejectedValue(new Error('browser.newPage: Target crashed'));
  const close = vi.fn(nothing);
  launch.mockResolvedValueOnce({ newPage, close });
  await render();
  expect(asked()).toEqual([true, false]);
  expect(close).toHaveBeenCalledOnce();
  expect(said).toHaveLength(1);
});

it('never goes without once the sandbox has worked, however a deck crashes its browser', async () => {
  await render();
  launch.mockRejectedValue(died('Failed to move to new namespace: Resource unavailable'));
  await expect(render()).rejects.toThrow("didn't start");
  expect(asked()).toEqual([true, true]);
  expect(said).toEqual([]);
});

it('keeps an unrelated failure as it is, and its sandbox', async () => {
  launch.mockRejectedValue(died('error while loading shared libraries: libnss3.so'));
  await expect(render()).rejects.toThrow(
    "TOBOS_BROWSER (/sandbox/chrome) didn't start: browserType.launch: Target closed",
  );
  expect(asked()).toEqual([true]);
  expect(said).toEqual([]);
});
