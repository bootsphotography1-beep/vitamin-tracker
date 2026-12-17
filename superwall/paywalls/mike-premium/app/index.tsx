import React from "react";
import { Button } from "@/components/Button";
import {
  useActions,
  useHaptics,
  useIntroductoryOffer,
  useProducts,
  usePurchase,
  useSuperwallSnapshot,
  useTranslation,
  useVariables,
  type ProductReference,
} from "superwall/hooks";
import { AskMikeExample } from "../components/AskMikeExample";
import { PlanCard } from "../components/PlanCard";

/**
 * The plural category of `n` for `locale`, falling back to the English forms
 * when `Intl.PluralRules` cannot be built. The catalog has no plural engine,
 * so every count forks on this.
 */
function plural(locale: string, n: number): string {
  try {
    return new Intl.PluralRules(locale).select(n);
  } catch {
    return n === 1 ? "one" : "other";
  }
}

interface Notice {
  kind: "info" | "error";
  text: string;
}

export default function Index() {
  const { t, locale } = useTranslation();
  const haptics = useHaptics();
  const { close, restore, openUrl } = useActions();
  const { purchase } = usePurchase();
  const { getProduct } = useProducts();
  const { eligible } = useIntroductoryOffer();
  const { params } = useVariables();

  // The SDK preloads paywalls hidden; the entrance runs only once shown.
  const opened = useSuperwallSnapshot().paywall !== undefined;

  // Placement params: the context line, or nothing at all without them.
  const feature = typeof params.feature === "string" ? params.feature : undefined;
  const rawLimit = Number(params.daily_limit);
  const dailyLimit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : undefined;

  let contextLine: string | undefined;
  if (dailyLimit !== undefined && feature === "ask_mike") {
    contextLine =
      plural(locale, dailyLimit) === "one"
        ? t("context.askMikeOne")
        : t("context.askMike", { count: dailyLimit });
  } else if (dailyLimit !== undefined && feature === "ai_food_scan") {
    contextLine =
      plural(locale, dailyLimit) === "one"
        ? t("context.aiFoodScanOne")
        : t("context.aiFoodScan", { count: dailyLimit });
  } else {
    contextLine = undefined;
  }

  const [selected, setSelected] = React.useState<ProductReference>("yearly");
  const [notice, setNotice] = React.useState<Notice>();

  const yearly = getProduct("yearly");
  const monthly = getProduct("monthly");

  const isTrialEligible = eligible === true;
  const rawTrialDays = Number(yearly?.variables.trialPeriodDays);
  const trialDays =
    Number.isFinite(rawTrialDays) && rawTrialDays > 0
      ? Math.floor(rawTrialDays)
      : undefined;

  const yearlyPrice = yearly?.variables.price;
  const yearlyMonthlyPrice = yearly?.variables.monthlyPrice;
  const monthlyPrice = monthly?.variables.price;

  // Trial wording needs both: an eligible user AND the yearly plan selected.
  // Picking Monthly (or being ineligible) removes it everywhere.
  const showTrial = isTrialEligible && selected === "yearly";

  let trialLabel: string | undefined;
  if (showTrial) {
    trialLabel =
      trialDays !== undefined ? t("plans.trial", { days: trialDays }) : t("plans.trialBare");
  }

  const yearlyPriceLabel = yearlyPrice
    ? t("plans.yearlyPrice", { price: yearlyPrice })
    : t("plans.yearlyUnpriced");
  const yearlyEquivalent = yearlyMonthlyPrice
    ? t("plans.perMonth", { monthlyPrice: yearlyMonthlyPrice })
    : undefined;
  const monthlyPriceLabel = monthlyPrice
    ? t("plans.monthlyPrice", { price: monthlyPrice })
    : t("plans.monthlyUnpriced");

  // The renewal line names the charge that applies to the selected plan; it
  // is left out when the product has no price to state.
  let renewalLine: string | undefined;
  if (selected === "monthly") {
    renewalLine = monthlyPrice ? t("renewal.monthly", { price: monthlyPrice }) : undefined;
  } else if (!yearlyPrice) {
    renewalLine = undefined;
  } else if (showTrial && trialDays !== undefined) {
    renewalLine = t(
      plural(locale, trialDays) === "one" ? "renewal.afterTrialOne" : "renewal.afterTrial",
      { days: trialDays, price: yearlyPrice },
    );
  } else if (showTrial) {
    renewalLine = t("renewal.afterTrialBare", { price: yearlyPrice });
  } else {
    renewalLine = t("renewal.yearly", { price: yearlyPrice });
  }

  const selectPlan = (plan: ProductReference) => {
    haptics.selection();
    setSelected(plan);
    setNotice(undefined);
  };

  let ctaLabel: string;
  if (showTrial) {
    ctaLabel =
      trialDays !== undefined
        ? t("cta.startTrial", { days: trialDays })
        : t("cta.startTrialBare");
  } else {
    const activePrice = selected === "yearly" ? yearlyPrice : monthlyPrice;
    ctaLabel = activePrice ? t("cta.subscribe", { price: activePrice }) : t("cta.subscribeBare");
  }

  const handlePurchase = async () => {
    haptics.light();
    setNotice(undefined);
    const result = await purchase(selected);
    if (result.status === "completed") {
      haptics.success();
    } else if (result.status === "failed") {
      haptics.error();
      setNotice({ kind: "error", text: t("purchase.failed") });
    }
    // abandoned: the user closed the store sheet — nothing changes, nothing is said.
  };

  const handleRestore = async () => {
    haptics.light();
    setNotice(undefined);
    const result = await restore();
    if (result.status === "restored") {
      haptics.success();
      setNotice({ kind: "info", text: t("restore.restored") });
    } else {
      setNotice({ kind: "info", text: t("restore.failed") });
    }
  };

  const openTerms = () => {
    haptics.light();
    openUrl("https://www.apple.com/legal/internet-services/itunes/dev/stdeula/");
  };

  const openPrivacy = () => {
    haptics.light();
    openUrl("https://mike-beta.pages.dev/privacy");
  };

  return (
    <div className="page">
      <header className="header">
        <button
          type="button"
          className="header-btn header-close"
          aria-label={t("paywall.close")}
          onClick={() => {
            haptics.light();
            close();
          }}
        >
          <svg width="17" height="17" viewBox="0 0 17 17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M1.5 1.5L15.5 15.5M15.5 1.5L1.5 15.5" />
          </svg>
        </button>
        <span className="header-title">{t("paywall.headerTitle")}</span>
        <button type="button" className="header-btn header-restore" onClick={handleRestore}>
          {t("footer.restore")}
        </button>
      </header>

      <div className="page-body">
        <div className="hero reveal" data-opened={opened ? "" : undefined}>
          {contextLine ? <p className="context-line tabular">{contextLine}</p> : null}
          <h1 className="headline">{t("paywall.title")}</h1>
          <p className="subtitle">{t("paywall.subtitle")}</p>
        </div>

        <div className="reveal reveal-ask" data-opened={opened ? "" : undefined}>
          <AskMikeExample
            label={t("example.label")}
            question={t("example.question")}
            answer={t("example.answer")}
            rows={[
              { id: "yogurt", name: t("example.yogurt"), value: t("example.yogurtValue"), grams: 16.1 },
              { id: "oats", name: t("example.oats"), value: t("example.oatsValue"), grams: 5.3 },
              { id: "banana", name: t("example.banana"), value: t("example.bananaValue"), grams: 1.1 },
            ]}
          />
        </div>

        <div
          className="plans reveal reveal-plans"
          role="radiogroup"
          aria-label={t("plans.groupLabel")}
          data-opened={opened ? "" : undefined}
        >
          <PlanCard
            selected={selected === "yearly"}
            title={t("plans.yearlyTitle")}
            detail={trialLabel}
            price={yearlyPriceLabel}
            priceDetail={yearlyEquivalent}
            onSelect={() => selectPlan("yearly")}
          />
          <PlanCard
            selected={selected === "monthly"}
            title={t("plans.monthlyTitle")}
            price={monthlyPriceLabel}
            onSelect={() => selectPlan("monthly")}
          />
        </div>
      </div>

      <div className="actions">
        {notice ? (
          <p
            className={notice.kind === "error" ? "notice notice--error" : "notice"}
            role="status"
            aria-live="polite"
          >
            {notice.text}
          </p>
        ) : null}
        <p className="renewal-note tabular">
          {renewalLine ? <span>{renewalLine}</span> : null}
          <span>{t("renewal.cancelAnytime")}</span>
        </p>
        <Button variant="primary" className="cta" onClick={handlePurchase}>
          {ctaLabel}
        </Button>
        <div className="footer-links">
          <button type="button" className="link" onClick={openTerms}>
            {t("footer.terms")}
          </button>
          <span className="footer-sep" aria-hidden="true" />
          <button type="button" className="link" onClick={openPrivacy}>
            {t("footer.privacy")}
          </button>
        </div>
      </div>
    </div>
  );
}
