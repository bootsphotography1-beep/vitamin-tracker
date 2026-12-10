import { useState } from "react";
import "../../styles/v7/v7.css";
import { FoodRow } from "./FoodRow";
import { FavoriteTile } from "./FavoriteTile";
import { AmountCard, type UnitGroup } from "./AmountCard";
import { MicroList } from "./MicroList";
import { BUDDIES } from "./buddies";
import { BuddyCard } from "./BuddyCard";
import { BuddyAvatar } from "./BuddyAvatar";
import { ChoiceList, Glp1Choice } from "./Glp1Choice";
import { ConnectionCard, ConnectedAgentCard, PermissionsCard, RevokeButton, SectionLabel } from "./ConnectCards";
import { Num } from "./Num";
import type { BuddyId } from "../../state/buddyStore";

const GROUPS: UnitGroup[] = [
  { label: "Serving", options: [{ id: "serving", label: "serving", grams: "28 g" }] },
  {
    label: "Weight",
    options: [
      { id: "g", label: "g", grams: "1 g", name: "grams" },
      { id: "oz", label: "oz", grams: "28.3 g" },
      { id: "lb", label: "lb", grams: "453.6 g" },
    ],
  },
  {
    label: "Volume",
    options: [
      { id: "ml", label: "ml", grams: "1.4 g" },
      { id: "floz", label: "fl oz", grams: "42.4 g" },
      { id: "tsp", label: "tsp", grams: "7.1 g" },
      { id: "tbsp", label: "tbsp", grams: "21.3 g" },
      { id: "cup", label: "cup", grams: "340 g" },
    ],
  },
];

const ROWS = [
  { name: "Rolled oats", micros: [{ short: "Mn", pct: 39, tone: "mineral" as const }, { short: "B1", pct: 12, tone: "vitamin" as const }], serving: "1 serving (28 g)" },
  { name: "Greek yogurt", micros: [{ short: "B12", pct: 22, tone: "vitamin" as const }, { short: "Ca", pct: 15, tone: "mineral" as const }], serving: "1 serving (170 g)" },
  { name: "Salmon, baked", micros: [{ short: "Vit D", pct: 70, tone: "vitamin" as const }, { short: "B12", pct: 82, tone: "vitamin" as const }], serving: "1 serving (100 g)" },
  { name: "Greek yogurt, plain, nonfat, with live cultures", micros: [{ short: "B12", pct: 22, tone: "vitamin" as const }, { short: "Ca", pct: 15, tone: "mineral" as const }], serving: "1,250 g" },
];

const MICROS = [
  { id: "manganese", label: "Manganese", pct: 39, amount: 0.9, unit: "mg", tone: "mineral" as const },
  { id: "thiamin", label: "Thiamin (B1)", pct: 12, amount: 0.14, unit: "mg", tone: "vitamin" as const },
  { id: "magnesium", label: "Magnesium", pct: 9, amount: 38, unit: "mg", tone: "mineral" as const },
  { id: "iron", label: "Iron", pct: 6, amount: 1.1, unit: "mg", tone: "mineral" as const },
  { id: "potassium", label: "Potassium", pct: 3, amount: 75, unit: "mg", tone: "electrolyte" as const },
  { id: "folate", label: "Folate", pct: 2, amount: 8, unit: "mcg", tone: "vitamin" as const },
];

/** Dev-only: every v7 component in one place, light and dark follow the system. Reach it at #/dev/gallery. */
export function DevGallery() {
  const [buddy, setBuddy] = useState<BuddyId>("cap");
  const [glp, setGlp] = useState<"yes" | "no" | null>("yes");
  const [freq, setFreq] = useState<"weekly" | "daily" | "unsure" | null>(null);
  const [added, setAdded] = useState<Record<string, boolean>>({ "Rolled oats": true });
  const [unit, setUnit] = useState("g");
  const [amount, setAmount] = useState("28");
  const [perms, setPerms] = useState({ log: true, read: true });
  return (
    <div className="v7 v7-gallery" data-testid="v7-gallery" data-scroll-root>
      <section>
        <h2>Food row · typical, long name, empty-micros</h2>
        <div>
          {ROWS.map((r) => (
            <FoodRow key={r.name} {...r} added={Boolean(added[r.name])} onToggle={() => setAdded((a) => ({ ...a, [r.name]: !a[r.name] }))} />
          ))}
          <FoodRow name="Water" micros={[]} serving="1 cup (240 g)" />
        </div>
        <h2>Favorites</h2>
        <div className="v7-favs">
          {["Oats", "Egg", "Avocado", "Salmon", "Banana"].map((n) => (
            <FavoriteTile key={n} name={n} added={n === "Egg"} />
          ))}
        </div>
      </section>
      <section>
        <h2>Amount card · serving dropdown (tap the unit pill)</h2>
        <AmountCard value={amount} onValueChange={setAmount} unitId={unit} groups={GROUPS} onUnitChange={setUnit} perLabel="Per 0.5 g" />
        <AmountCard value="1,250" unitId="g" groups={GROUPS} onUnitChange={() => undefined} perLabel="Per 0.5 g" />
        <MicroList rows={MICROS} />
        <p className="v7-subline">Amount: <Num>{amount} {unit}</Num></p>
      </section>
      <section>
        <h2>Buddy avatar and cards</h2>
        <div style={{ display: "flex", gap: 12 }}>
          {BUDDIES.map((b) => <BuddyAvatar key={b.id} buddy={b.id} size={46} />)}
          {BUDDIES.map((b) => <BuddyAvatar key={b.id} buddy={b.id} size={36} />)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }} role="radiogroup" aria-label="Buddy">
          {BUDDIES.map((b) => <BuddyCard key={b.id} buddy={b} selected={buddy === b.id} onSelect={() => setBuddy(b.id)} />)}
        </div>
      </section>
      <section>
        <h2>GLP-1 Yes / No and follow-up</h2>
        <Glp1Choice value={glp} onChange={setGlp} />
        <ChoiceList compact label="How often" value={freq} onChange={setFreq} options={[{ value: "weekly", title: "Weekly" }, { value: "daily", title: "Daily" }, { value: "unsure", title: "Not sure" }]} />
      </section>
      <section>
        <h2>Connect an agent</h2>
        <SectionLabel>Connect</SectionLabel>
        <ConnectionCard url="https://mcp.mike.app/v1/mcp" token={{ masked: "mk_live_••••••••••", copyValue: "mk_live_example" }} onRegenerate={() => undefined} />
        <SectionLabel>Connected agents</SectionLabel>
        <ConnectedAgentCard name="Dots" status="Connected · last active 8:05 AM" />
        <SectionLabel>Permissions</SectionLabel>
        <PermissionsCard
          items={[
            { id: "log", title: "Log food", sub: "Add and edit entries on your behalf", on: perms.log },
            { id: "read", title: "Read today’s micros", sub: "See your 14/22 and nutrient gaps", on: perms.read },
          ]}
          onToggle={(id, next) => setPerms((p) => ({ ...p, [id]: next }))}
        />
        <RevokeButton name="Dots" onRevoke={() => undefined} />
      </section>
    </div>
  );
}
