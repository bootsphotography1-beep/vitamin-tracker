import "../../styles/v7/v7.css";
import type { CSSProperties } from "react";
import { Icon } from "../ui/Icon";
import { springCss, SELECTION_SPRING } from "../../lib/spring";
import { useT } from "../../i18n";

const sel = springCss(SELECTION_SPRING.response, SELECTION_SPRING.dampingFraction);
const SELECTION_STYLE = { "--v7-sel-dur": `${sel.durationMs}ms`, "--v7-sel-ease": sel.easing } as CSSProperties;

export interface ChoiceOption<T extends string> {
  value: T;
  title: string;
  sub?: string;
}

/** Radio card list. v7's GLP-1 control uses it at full size (353 × 96); the follow-up uses `compact`. */
export function ChoiceList<T extends string>({
  label,
  options,
  value,
  onChange,
  compact = false,
}: {
  label: string;
  options: ReadonlyArray<ChoiceOption<T>>;
  value: T | null;
  onChange: (next: T) => void;
  compact?: boolean;
}) {
  return (
    <div className="v7-choice-list" role="radiogroup" aria-label={label} style={SELECTION_STYLE}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          className={compact ? "v7-choice v7-choice-compact" : "v7-choice"}
          onClick={() => onChange(opt.value)}
        >
          <span className="v7-choice-text">
            <span className="v7-choice-title">{opt.title}</span>
            {opt.sub ? <span className="v7-choice-sub">{opt.sub}</span> : null}
          </span>
          <span className="v7-radio" aria-hidden="true"><Icon name="check" size={16} /></span>
        </button>
      ))}
    </div>
  );
}

/** "Are you on any GLP-1 medications?" Yes or No. */
export function Glp1Choice({ value, onChange }: { value: "yes" | "no" | null; onChange: (next: "yes" | "no") => void }) {
  const t = useT();
  return (
    <ChoiceList
      label={t("GLP-1 medications")}
      value={value}
      onChange={onChange}
      options={[
        { value: "yes", title: t("Yes"), sub: t("I take one or more") },
        { value: "no", title: t("No"), sub: t("I do not take any") },
      ]}
    />
  );
}
