import React from "react";
import "./theme.css";
import { useActions, useHaptics, useTranslation } from "superwall/hooks";

/**
 * Mike Premium layout: the shell and the top-right close button. Everything
 * else — hero, benefits, plans, the sticky CTA — lives in the routes below.
 * Nothing sits below {children}, so no footer inset override.
 */
export default function Layout({ children }: { children: React.ReactNode }) {
  const { close } = useActions();
  const haptics = useHaptics();
  const { t } = useTranslation();

  return (
    <div className="shell">
      <button
        type="button"
        className="close"
        aria-label={t("paywall.close")}
        onClick={() => {
          haptics.light();
          close();
        }}
      >
        <span className="close-disc" aria-hidden="true">
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          >
            <path d="M1.75 1.75L12.25 12.25M12.25 1.75L1.75 12.25" />
          </svg>
        </span>
      </button>
      {children}
    </div>
  );
}
