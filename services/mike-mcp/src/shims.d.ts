// The app's pure modules mention a few browser globals inside functions the Worker never calls
// (nutrientReference.loadProfile/saveProfile use localStorage). Declare just enough for the type-checker.
declare const localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
// dates.ts / nutrientReference.ts read `window` only inside functions the Worker never calls.
declare const window: any;
