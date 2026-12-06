/**
 * The chrome's stylesheet: tobos.ai's tokens and classes for what the viewer draws around a deck,
 * and for nothing of the deck's own. Every rule is under `@scope (.tobos-chrome) to (.tobos-stage)`,
 * so it never matches in a slide, and a scene inherits no token. A selector in @scope reaches only
 * below its root, so `.on-ink`, which marks the root itself, becomes `:where(:scope).on-ink`, and
 * so does `.divider`, each divider a part of the chrome of its own. Not
 * a layer, which any rule outside one would win over. Keyframes go outside the scope, as @scope
 * holds only style rules, under names of their own.
 */
export function chromeStylesheet(bundled: string): string {
  let css = uncommented(bundled)
    .replace(/:root\b/g, ':scope')
    // Starting a compound: the chrome element itself. After another class (.tooltip.on-ink), an
    // element below it.
    .replace(/(?<![\w\])-])\.(on-ink|divider|divider-rule)(?![\w-])/g, ':where(:scope).$1');
  // A keyframes' name is the page's, a deck's too: the chrome's are named apart.
  for (const [, name] of css.matchAll(/@keyframes\s+([\w-]+)/g))
    css = css.replace(new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'g'), `tobos-chrome-${name}`);
  const keyframes: string[] = [];
  let rules = '';
  let at = 0;
  for (const match of css.matchAll(/@keyframes\s+[\w-]+\s*\{/g)) {
    if (match.index < at) continue;
    const end = closing(css, match.index + match[0].length - 1);
    rules += css.slice(at, match.index);
    keyframes.push(css.slice(match.index, end + 1));
    at = end + 1;
  }
  rules += css.slice(at);
  return [...keyframes, '@scope (.tobos-chrome) to (.tobos-stage) {', rules.trim(), '}', ''].join(
    '\n',
  );
}

const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function closing(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return i;
  }
  throw new Error(`An unclosed { at ${open}.`);
}
