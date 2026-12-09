/** A one-shot request, from anywhere in the app, for the You tab to open
 *  straight on the My Goals editor the next time it mounts (Today's "Get
 *  started" card uses it for "Set your targets"). In memory only. */
let pending = false;

export function requestGoalsEditor(): void {
  pending = true;
}

/** True once after a request; clears it. */
export function consumeGoalsEditorRequest(): boolean {
  const was = pending;
  pending = false;
  return was;
}
