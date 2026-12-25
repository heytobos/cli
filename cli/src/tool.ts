/**
 * The coding tool this CLI runs in, as its login names it to the person approving it ("Claude
 * Code on dev-laptop", which the server reads back): by what the tool sets
 * in the environment of the commands it runs. Codex before Claude Code: run from inside Claude
 * Code, Codex keeps Claude Code's variables too. Any other, "a coding tool".
 */
export function toolName(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CODEX_THREAD_ID) return 'Codex';
  if (env.CLAUDECODE === '1') return 'Claude Code';
  return 'a coding tool';
}
