interface ScreenDetailed {
  left: number;
  top: number;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
  isPrimary: boolean;
}

interface ScreenDetails {
  screens: ScreenDetailed[];
  currentScreen: ScreenDetailed;
}

/**
 * Open the audience window, on another screen if the Window Management API (Chrome, secure
 * context, allowed once) says where one is; else beside this one. Null if the browser blocked it.
 * A click may open a window for five seconds, so Chrome's question to the person gets three.
 * Never while the key press that asked (⌘-Enter) is still being handled: Chromium takes its ⌘
 * for "a tab", over the window asked for.
 */
export async function openAudience(url: string): Promise<Window | null> {
  await new Promise((resolve) => setTimeout(resolve));
  const name = 'tobos-audience';
  const beside = 'width=1280,height=720';
  const getScreenDetails = (
    window as unknown as { getScreenDetails?: () => Promise<ScreenDetails> }
  ).getScreenDetails;
  if (!getScreenDetails) return window.open(url, name, beside);
  const details = await Promise.race([
    // Permission denied: beside this one.
    getScreenDetails.call(window).catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, 3000)),
  ]);
  const other = details?.screens.find((s) => s !== details.currentScreen);
  if (!other) return window.open(url, name, beside);
  const features = `left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
  return window.open(url, name, features);
}

/**
 * The audience makes itself known to the presenter's view, so F there makes it fullscreen. The
 * deck's page opens the audience and then becomes the presenter's view: that view has no handle
 * on the window, but is the audience's opener.
 */
export function introduceAudience() {
  window.opener?.postMessage({ type: 'tobos:audience' }, location.origin);
}

export function audienceIn(event: MessageEvent): Window | null {
  const { type } = (event.data ?? {}) as { type?: unknown };
  if (type !== 'tobos:audience' || event.origin !== location.origin) return null;
  return event.source as Window | null;
}
