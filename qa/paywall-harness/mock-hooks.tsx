/**
 * HARNESS-ONLY stand-in for the Superwall SDK's `superwall/hooks`. It exists so
 * the real paywall source can render in a plain browser for screenshots.
 * Nothing here talks to Superwall, the App Store or any network.
 *
 * The sample product values below are HARNESS-ONLY and only mirror the store
 * products documented in docs/launch/superwall/README.md (yearly $29.99 with a
 * 7-day trial, monthly $4.99). The real paywall reads them from useProducts().
 */
import messages from "../../superwall/paywalls/mike-premium/messages/en";

export type ProductReference = "yearly" | "monthly";

const q = new URLSearchParams(window.location.search);
const unpriced = q.get("unpriced") === "1";

// HARNESS-ONLY sample values.
const SAMPLE = {
  yearly: { price: "$29.99", monthlyPrice: "$2.50", trialPeriodDays: "7" },
  monthly: { price: "$4.99", monthlyPrice: undefined, trialPeriodDays: undefined },
} as const;

type ProductVariables = { price?: string; monthlyPrice?: string; trialPeriodDays?: string };

export function useProducts() {
  return {
    getProduct: (ref: ProductReference): { variables: ProductVariables } => ({
      variables: unpriced ? {} : { ...SAMPLE[ref] },
    }),
  };
}

export function useIntroductoryOffer() {
  return { eligible: q.get("eligible") !== "0" };
}

export function useVariables() {
  const params: Record<string, unknown> = {};
  const feature = q.get("feature");
  if (feature) params.feature = feature;
  const limit = q.get("daily_limit");
  if (limit) params.daily_limit = Number(limit);
  return { params };
}

export function useSuperwallSnapshot() {
  return { paywall: {} };
}

export function useHaptics() {
  const noop = () => {};
  return { light: noop, selection: noop, success: noop, error: noop };
}

export function useActions() {
  return {
    close: () => console.info("[harness] close"),
    restore: async (): Promise<{ status: "restored" | "failed" }> => ({ status: "restored" }),
    openUrl: (url: string) => console.info("[harness] openUrl", url),
  };
}

export function usePurchase() {
  return {
    purchase: async (
      plan: ProductReference,
    ): Promise<{ status: "completed" | "failed" | "abandoned" }> => {
      console.info("[harness] purchase", plan);
      return { status: "abandoned" };
    },
  };
}

function lookup(key: string): string {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return typeof node === "string" ? node : key;
}

export function useTranslation() {
  return {
    locale: "en",
    t: (key: string, values?: Record<string, string | number>) =>
      lookup(key).replace(/\{(\w+)\}/g, (_m, name: string) =>
        values && name in values ? String(values[name]) : `{${name}}`,
      ),
  };
}
