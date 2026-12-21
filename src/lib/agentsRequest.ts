/** Opens Profile › Connected agents the next time More mounts (Log food's "Log with your agent" row uses it).
 *  A one-shot module flag, like goalsEditorRequest. */
let requested = false;

export function requestConnectedAgents(): void {
  requested = true;
}

export function consumeConnectedAgentsRequest(): boolean {
  const was = requested;
  requested = false;
  return was;
}
