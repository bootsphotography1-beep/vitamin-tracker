import "../../styles/v7/v7.css";
import { Icon } from "../ui/Icon";
import { FoodTile } from "./FoodTile";
import { Num } from "./Num";
import type { MicroShare } from "../../lib/v7Micros";
import { useT } from "../../i18n";

/** One food: 46 pt tile, name, up to two coloured nutrient dots with their share, the serving, and a + (34 pt, 44 pt hit area). */
export function FoodRow({
  name,
  id,
  micros,
  serving,
  amount,
  added = false,
  disabled = false,
  onOpen,
  onToggle,
}: {
  name: string;
  id?: string;
  micros: ReadonlyArray<Pick<MicroShare, "short" | "pct" | "tone">>;
  /** The meta line's serving text. Left out when `amount` is given. */
  serving?: string;
  /** What this row logs: the grams and the calories for them, shown right of the text. */
  amount?: { grams: number; kcal: number | null; /** The amount as logged ("5.5 oz"); falls back to grams. */ label?: string };
  added?: boolean;
  disabled?: boolean;
  onOpen?: () => void;
  onToggle?: () => void;
}) {
  const t = useT();
  const top = micros.slice(0, 2);
  return (
    <div className="v7-food-row" data-testid="v7-food-row">
      <FoodTile name={name} id={id} size={46} radius={14} />
      <button type="button" className="v7-food-main" onClick={onOpen} disabled={disabled}>
        <span className="v7-food-name">{name}</span>
        <span className="v7-food-meta">
          {top.map((m) => (
            <span key={m.short}>
              <i className="v7-dot" data-tone={m.tone} />
              <span className="v7-nut">{m.short} <Num>{m.pct}%</Num></span>
            </span>
          ))}
          {amount ? null : <span className="v7-serving">{serving}</span>}
        </span>
      </button>
      {amount ? (
        <span className="v7-food-amount" data-testid="v7-food-amount">
          <span className="v7-food-kcal"><Num>{amount.kcal == null ? "—" : `${Math.round(amount.kcal)} kcal`}</Num></span>
          <span className="v7-food-grams"><Num>{amount.label ?? `${Math.round(amount.grams * 10) / 10} g`}</Num></span>
        </span>
      ) : null}
      <button
        type="button"
        className="v7-add"
        aria-pressed={added}
        aria-label={added ? t("Remove {name}", { name }) : t("Add {name}", { name })}
        disabled={disabled}
        onClick={onToggle}
      >
        <Icon name={added ? "check" : "plus"} size={16} />
      </button>
    </div>
  );
}
