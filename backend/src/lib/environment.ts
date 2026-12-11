/**
 * True only for explicitly local environments.
 *
 * Everything else, including an unset `NODE_ENV`, counts as a deployed environment, so
 * local-only shortcuts (mock settlement, demo overrides) stay off unless asked for.
 */
export function isLocalEnvironment(): boolean {
  const mode = process.env.NODE_ENV;
  return mode === "development" || mode === "test";
}
