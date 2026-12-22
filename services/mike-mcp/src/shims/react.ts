/**
 * Stands in for `react` in the Worker bundle (wrangler.jsonc `alias`, vitest.config.ts and tsconfig.json point here).
 *
 * The app's pure modules we import through src/app.ts now read their copy through the app's i18n barrel, and that barrel also
 * exports React hooks. The Worker never renders, so the hooks only have to exist for the bundler; calling one is a bug.
 */
const unavailable = (name: string) => (): never => {
  throw new Error(`React.${name} is not available in the Worker.`);
};

export type ReactNode = unknown;
export const Fragment = Symbol.for("react.fragment");
export const createElement: (...args: unknown[]) => ReactNode = unavailable("createElement");
export const useMemo: <T>(factory: () => T, deps: readonly unknown[]) => T = unavailable("useMemo");
export const useSyncExternalStore: <T>(subscribe: (listener: () => void) => () => void, get: () => T, getServer?: () => T) => T = unavailable("useSyncExternalStore");
