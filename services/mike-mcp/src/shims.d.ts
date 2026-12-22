// The app's pure modules mention a few browser globals inside functions the Worker never calls
// (nutrientReference.loadProfile/saveProfile use localStorage). Declare just enough for the type-checker.
declare const localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
// dates.ts / nutrientReference.ts read `window` only inside functions the Worker never calls.
declare const window: any;
// Vite's `?raw` imports (tests read wrangler.jsonc as text).
declare module "*?raw" {
  const text: string;
  export default text;
}
// The app's i18n store and region module mention these behind `typeof` guards or inside functions the Worker never calls.
declare const document: any;
type StorageEvent = any;
interface ImportMeta {
  glob<T>(patterns: string | string[]): Record<string, () => Promise<T>>;
}
