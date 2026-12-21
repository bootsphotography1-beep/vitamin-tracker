/** Server only. Both parsers use the verified account, never a client-supplied ID.
 * A missing binding, outage or malformed reply must never enable unmetered inference. */
export async function takeVoiceLogSlot(
  fetcher: (url: string, init: RequestInit) => Promise<Response>,
  supabaseUrl: string | undefined,
  serviceKey: string | undefined,
  owner: string | null,
): Promise<number | null> {
  if (!supabaseUrl || !serviceKey) return null;
  try {
    const response = await fetcher(supabaseUrl.replace(/\/+$/, "") + "/rest/v1/rpc/take_voice_log_slot", {
      method: "POST",
      redirect: "error",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({ p_owner: owner }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const seconds: unknown = await response.json();
    return typeof seconds === "number" && Number.isInteger(seconds) && seconds >= 0 && seconds <= 60 ? seconds : null;
  } catch {
    return null;
  }
}
