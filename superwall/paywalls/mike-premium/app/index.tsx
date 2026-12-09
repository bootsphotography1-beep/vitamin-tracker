import React from "react";
import mikeMascot from "@/assets/mike-mascot.svg";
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
import { BenefitList } from "../components/BenefitList";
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
  const { restore, openUrl } = useActions();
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

  let yearlyDetail: string;
  if (isTrialEligible) {
    if (trialDays !== undefined && yearlyPrice) {
      yearlyDetail = t(
        plural(locale, trialDays) === "one" ? "plans.yearlyTrialOne" : "plans.yearlyTrial",
        { days: trialDays, price: yearlyPrice },
      );
    } else if (trialDays !== undefined) {
      yearlyDetail = t(
        plural(locale, trialDays) === "one"
          ? "plans.yearlyTrialOneUnpriced"
          : "plans.yearlyTrialUnpriced",
        { days: trialDays },
      );
    } else if (yearlyPrice) {
      yearlyDetail = t("plans.yearlyPrice", { price: yearlyPrice });
    } else {
      yearlyDetail = t("plans.yearlyTrialBare");
    }
  } else if (yearlyPrice) {
    yearlyDetail = t("plans.yearlyPrice", { price: yearlyPrice });
  } else {
    yearlyDetail = t("plans.yearlyUnpriced");
  }

  const yearlyTrailing = yearlyMonthlyPrice
    ? t("plans.perMonth", { monthlyPrice: yearlyMonthlyPrice })
    : undefined;

  const monthlyDetail = monthlyPrice
    ? t("plans.monthlyPrice", { price: monthlyPrice })
    : t("plans.monthlyUnpriced");

  const selectPlan = (plan: ProductReference) => {
    haptics.selection();
    setSelected(plan);
    setNotice(undefined);
  };

  let ctaLabel: string;
  if (selected === "yearly" && isTrialEligible) {
    ctaLabel =
      trialDays !== undefined
        ? t(plural(locale, trialDays) === "one" ? "cta.startTrialOne" : "cta.startTrial", {
            days: trialDays,
          })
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
      <div className="page-body">
        <div className="hero reveal" data-opened={opened ? "" : undefined}>
          <img
            className="mascot"
            src={mikeMascot}
            alt=""
            aria-hidden="true"
            draggable={false}
          />
          {contextLine ? <p className="context-line tabular">{contextLine}</p> : null}
          <h1 className="headline">{t("paywall.title")}</h1>
          <p className="subtitle">{t("paywall.subtitle")}</p>
        </div>

        <div className="reveal reveal-benefits" data-opened={opened ? "" : undefined}>
          <BenefitList
            listLabel={t("benefits.listLabel")}
            items={[
              { id: "ask_mike", label: t("benefits.askMike") },
              { id: "ai_food_scan", label: t("benefits.aiFoodScan") },
              { id: "mcp", label: t("benefits.mcp") },
              { id: "future", label: t("benefits.futureFeatures") },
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
            detail={yearlyDetail}
            badge={t("plans.bestValue")}
            trailingPrice={yearlyTrailing}
            onSelect={() => selectPlan("yearly")}
          />
          <PlanCard
            selected={selected === "monthly"}
            title={t("plans.monthlyTitle")}
            detail={monthlyDetail}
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
        <Button variant="primary" onClick={handlePurchase}>
          {ctaLabel}
        </Button>
        <p className="cancel-note">{t("footer.cancelAnytime")}</p>
        <div className="footer-links">
          <button type="button" className="link" onClick={handleRestore}>
            {t("footer.restore")}
          </button>
          <span className="footer-sep" aria-hidden="true" />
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
