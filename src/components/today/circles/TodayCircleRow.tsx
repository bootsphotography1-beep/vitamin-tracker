import { useId, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import type { NutrientId } from "../../../data/nutrients";
import { useT } from "../../../i18n";
import { formatNumber } from "../../../lib/format";
import { foodNameParts } from "../../../lib/foodTitle";
import type { DiaryEntry } from "../../../lib/storage";
import { selectDiaryTargets } from "../../diaryNutrientPreviewModel";
import { FoodNameText, wholeGrams } from "../../MacroColumns";
import { OrbitRing, macroArcs } from "../../orbit/OrbitRing";
import { useNutritionProfile } from "../../reference/useNutritionProfile";
import { FavouriteStar } from "../../ui/FoodRowIcon";
import { FoodTile } from "../../v7/FoodTile";
import type { CircleRowVariant } from "./variant";
import "../../../styles/today-circles.css";

/*
 * SCAFFOLD, dev only (see variant.ts). Three ways to show a logged food's macros as circles on Today:
 *   V1 "Orbit"  one ring at the right with the calories in it, the same ring as food search. Tap it for the grams.
 *   V2 "Trio"   a ring each for protein, carbs and fat, filled by today's target. Tap them to swap grams and percent.
 *   V3 "Halo"   the ring goes around the food's own icon; calories and grams stay in text. Nothing to open.
 * The new VoiceOver sentences are plain English on purpose: they join the translation catalogue once one is picked.
 */

const MACROS = [
  { id: "protein", key: "protein", label: "Protein", letter: "P" },
  { id: "carbohydrates", key: "carbs", label: "Carbs", letter: "C" },
  { id: "totalFat", key: "fat", label: "Fat", letter: "F" },
] as const;

export interface TodayCircleRowProps {
  variant: CircleRowVariant;
  entry: DiaryEntry;
  /** The row's accessible name, as on the shipped row. */
  label: string;
  /** "6 oz", or "Custom meal". */
  amount: string;
  kcal: number | null;
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined;
  micros: number;
  agent: string | null;
  customMeal: boolean;
  tabHidden?: boolean;
  rowRef?: Ref<HTMLButtonElement>;
  onOpen: () => void;
}

/** The search ring's arcs, with two small mercies for a real plate: a macro that reads "0 g" draws nothing, and one that
 *  is there but tiny keeps an arc wide enough to see instead of a hairline. The grams in text stay exact. */
function plateArcs(grams: ReadonlyArray<number | null>, gap: number) {
  const perGram = [4, 4, 9];
  const kcal = grams.map((g, i) => (g != null && Math.round(g) > 0 ? g * perGram[i]! : 0));
  const total = kcal.reduce((sum, n) => sum + n, 0);
  const [p, c, f] = kcal.map((n, i) => (n > 0 ? Math.max(n, total * (gap + 0.03)) / perGram[i]! : 0));
  return macroArcs(p, c, f, gap);
}

/* V2: one switch for every row, so foods stay comparable with each other. */
let showPercent = false;
const listeners = new Set<() => void>();
const percentStore = {
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  get: () => showPercent,
  toggle: () => { showPercent = !showPercent; listeners.forEach((fn) => fn()); },
};

export default function TodayCircleRow(props: TodayCircleRowProps) {
  const { variant, entry, label, amount, kcal, per100g, micros, agent, customMeal, tabHidden, rowRef, onOpen } = props;
  const t = useT();
  const descriptionId = useId();
  const grams = MACROS.map((m) => {
    const per = per100g?.[m.id];
    return { ...m, grams: typeof per === "number" ? (per * entry.grams) / 100 : null };
  });
  const kcalText = kcal == null ? "—" : formatNumber(kcal, "kcal");
  const tabIndex = tabHidden ? -1 : undefined;

  const name = (
    <span className="tc-name" data-tc-box="name">
      <FoodNameText {...foodNameParts({ name: entry.name, qualifier: entry.qualifier, custom: customMeal })} />
    </span>
  );
  const sub = (
    <span className="tc-sub" data-tc-box="sub">
      <span>{amount}</span>
      {agent ? <span>{t("via {agent}", { agent })}</span> : null}
      {micros > 0 ? <span className="tc-micros">{t("+{count} micros", { count: micros })}</span> : null}
    </span>
  );
  const tile = (size: number, radius: number) => (
    <FoodTile className="tc-tile" id={entry.foodId} name={entry.name} size={size} radius={radius} customMeal={customMeal} />
  );

  return (
    <div className={`tc tc-${variant}`} data-tc-row={entry.id}>
      {/* The whole row opens the food; the ring and the star are buttons of their own, above it. */}
      <button type="button" className="mike-food-row tc-hit" ref={rowRef} tabIndex={tabIndex} aria-label={label} aria-describedby={descriptionId} onClick={onOpen} />
      <span id={descriptionId} className="sr-only">
        {kcalText} kcal, {grams.map((m) => `${t(m.label)} ${wholeGrams(m.grams)}`).join(", ")}
      </span>
      {variant === "v1" ? <OrbitRow {...{ entry, name, sub, tile, grams, kcalText, tabIndex }} /> : null}
      {variant === "v2" ? <TrioRow {...{ entry, name, sub, tile, grams, kcal, kcalText, tabIndex }} /> : null}
      {variant === "v3" ? (
        <>
          <span className="tc-halo" data-tc-box="ring">
            <OrbitRing size={56} rings={[{ width: 4, track: true, arcs: plateArcs(grams.map((m) => m.grams), 0.025) }]}>
              {tile(42, 21)}
            </OrbitRing>
          </span>
          <span className="tc-text">
            {name}
            {sub}
            <span className="tc-legend" data-tc-box="macros" aria-hidden="true">
              {grams.map((m) => (
                <span key={m.key} className={`is-${m.key}`}><b>{m.letter}</b> {wholeGrams(m.grams)}</span>
              ))}
            </span>
          </span>
          <span className="tc-kcal" data-tc-box="kcal" aria-hidden="true">{kcalText}<small>kcal</small></span>
        </>
      ) : null}
      <span className="tc-star" data-tc-box="star">
        <FavouriteStar foodId={entry.foodId} name={entry.name} qualifier={entry.qualifier} />
      </span>
    </div>
  );
}

type MacroGrams = ReadonlyArray<(typeof MACROS)[number] & { grams: number | null }>;
interface PartProps {
  entry: DiaryEntry;
  name: ReactNode;
  sub: ReactNode;
  tile: (size: number, radius: number) => ReactNode;
  grams: MacroGrams;
  kcalText: string;
  tabIndex: number | undefined;
}

function OrbitRow({ entry, name, sub, tile, grams, kcalText, tabIndex }: PartProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="tc-icon" data-tc-box="icon">{tile(44, 13)}</span>
      <span className="tc-text">{name}{sub}</span>
      <button
        type="button"
        className="tc-ring-button"
        data-tc-box="ring"
        data-testid={`tc-toggle-${entry.id}`}
        tabIndex={tabIndex}
        aria-expanded={open}
        aria-label={`Macros in ${entry.name}`}
        onClick={() => setOpen(!open)}
      >
        <OrbitRing size={48} rings={[{ width: 4, track: true, arcs: plateArcs(grams.map((m) => m.grams), 0.03) }]}>
          <span className="tc-ring-kcal">{kcalText}</span>
        </OrbitRing>
      </button>
      <span className="tc-unfold" data-open={open} aria-hidden="true">
        <span>
          <span className="tc-grams">
            {grams.map((m) => (
              <span key={m.key} className={`is-${m.key}`}><b>{wholeGrams(m.grams)}</b><small>{t(m.label)}</small></span>
            ))}
          </span>
        </span>
      </span>
    </>
  );
}

function TrioRow({ entry, name, sub, tile, grams, kcal, kcalText, tabIndex }: PartProps & { kcal: number | null }) {
  const percent = useSyncExternalStore(percentStore.subscribe, percentStore.get);
  const { profile, targets: personal } = useNutritionProfile();
  const targets = selectDiaryTargets(profile, personal);
  const share = (value: number | null, goal: number) => (value == null || !(goal > 0) ? null : value / goal);
  const percentText = (value: number | null) => (value == null ? "—" : `${Math.round(value * 100)}%`);
  /** Both readings stay in place and cross-fade, so nothing in the row moves. */
  const swap = (first: ReactNode, second: ReactNode) => (
    <span className="tc-swap" data-second={percent}><span>{first}</span><span>{second}</span></span>
  );
  return (
    <>
      <span className="tc-icon" data-tc-box="icon">{tile(44, 13)}</span>
      <span className="tc-text">{name}{sub}</span>
      <button
        type="button"
        className="tc-trio"
        data-tc-box="rings"
        data-testid={`tc-toggle-${entry.id}`}
        tabIndex={tabIndex}
        aria-pressed={percent}
        aria-label={`Show ${entry.name} as a share of today's targets`}
        onClick={percentStore.toggle}
      >
        <span className="tc-trio-kcal">{swap(kcalText, percentText(share(kcal, targets.energy)))}</span>
        {grams.map((m) => {
          const part = share(m.grams, targets[m.id]);
          const drawn = part && Math.round(m.grams ?? 0) > 0 ? Math.max(part, 0.03) : 0;
          return (
            <OrbitRing key={m.key} size={44} rings={[{ width: 4, track: true, arcs: [{ key: m.key, from: 0, length: drawn, color: `var(--orb-${m.key})` }] }]}>
              <span className="tc-trio-value">{swap(m.grams == null ? "—" : <>{Math.round(m.grams)}<small>g</small></>, percentText(part))}</span>
            </OrbitRing>
          );
        })}
      </button>
    </>
  );
}
