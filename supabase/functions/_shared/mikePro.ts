/** Server check for Mike Pro, shared by the LLM gateway and mike-chat.
 *
 *  Reads the caller's own `user_entitlements` row with their token, so row-level security applies.
 *  The rule matches the app's `isActiveEntitlementRow` (src/lib/entitlements.ts): an active `mike_pro` row
 *  (founding, RevenueCat or manual) that has not expired. */
export type ProFetch = (input: string, init?: RequestInit) => Promise<Response>;

const SOURCES = ["grandfathered", "revenuecat", "manual"];

/** True or false from the database; null when it could not be asked (callers must refuse). */
export async function hasMikePro(
  user: { id: string; token: string },
  supabaseUrl: string,
  publicKey: string,
  fetcher: ProFetch,
  now = Date.now(),
): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher(
      `${supabaseUrl}/rest/v1/user_entitlements?select=status,source,expires_at&entitlement_id=eq.mike_pro&user_id=eq.${encodeURIComponent(user.id)}`,
      {
        headers: { apikey: publicKey, authorization: `Bearer ${user.token}`, accept: "application/json" },
        redirect: "manual",
        signal: controller.signal,
      },
    );
    if (!response.ok) return null;
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) return null;
    return rows.some((row: { status?: unknown; source?: unknown; expires_at?: unknown } | null) =>
      row?.status === "active" && typeof row.source === "string" && SOURCES.includes(row.source)
        && (!row.expires_at || Date.parse(String(row.expires_at)) > now));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
