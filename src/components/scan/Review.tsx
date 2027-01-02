import { useRef, useState, type CSSProperties } from "react";
import { databaseName } from "../FoodSourceLine";
import { Icon } from "../ui/Icon";
import { FoodTile } from "../v7/FoodTile";
import { amounts, logLabel, macros, scanTotals, type ScanItem } from "./scanModel";

function Thumbnail({ photo }: { photo: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [large, setLarge] = useState(false);
  return <>
    <button className="sc-thumb" ref={button} onClick={() => setLarge(true)} aria-label="View meal photo">
      <img src={photo} alt="" />
    </button>
    {large && <button autoFocus className="sc-zoom" onClick={() => { setLarge(false); button.current?.focus(); }}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setLarge(false); button.current?.focus(); } }}
      aria-label="Close photo"><img src={photo} alt="Scanned meal" /><Icon name="close" /></button>}
  </>;
}

export function Review({ rows, setRows, photo, remaining, day, rescan, add, error }: {
  rows: ScanItem[]; setRows: (items: ScanItem[]) => void;
  photo?: string; remaining: number | null; day: string;
  rescan: () => void; add: () => void; error: string;
}) {
  const { kcal, grams, valid } = scanTotals(rows);
  const energy = grams.map((g, i) => (g ?? 0) * macros[i][2]);
  const energySum = energy.reduce((n, v) => n + v, 0);
  const first = rows[0];
  const update = (index: number, patch: Partial<ScanItem>) =>
    setRows(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <section className="sc-review" aria-label="Review scan">
    <div className="sc-card">
      <header>
        {photo ? <Thumbnail photo={photo} /> :
          <FoodTile id={first.food.id} name={first.title} size={52} radius={14} />}
        <div>
          <h2>{photo ? "Your meal" : "Barcode match"}</h2>
          <span>{photo ? rows.filter(r => r.selected).length + " of " + rows.length + " selected" :
            first.food.custom ? "Custom food" : databaseName(first.food).label}</span>
        </div>
        <strong>{kcal == null ? "—" : Math.round(kcal)} <small>kcal</small></strong>
      </header>
      <div className="sc-macros">
        {macros.map(([key, label], i) => <div key={key}>
          <span>{label}</span>
          <b>{grams[i] == null ? "—" : Math.round(grams[i]) + " g"}</b>
          <div><i style={{ width: (energySum ? energy[i] / energySum * 100 : 0) + "%" }} /></div>
        </div>)}
      </div>
      <div className="sc-rows">
        {rows.map((row, i) => {
          const values = amounts(row);
          return <div key={i} className="sc-reveal" style={{ "--delay": (140 + Math.min(i, 5) * 140) + "ms" } as CSSProperties}>
            <div><div className="sc-item" data-selected={row.selected}>
              <button aria-pressed={row.selected} onClick={() => update(i, { selected: !row.selected })}>
                <span className="sc-check">{row.selected && <Icon name="check" size={16} />}</span>
                <span>{row.title}
                  {row.confidence != null && <small>{Math.round(row.confidence * 100)}% match</small>}
                  {row.selected && row.check && <small className="sc-flag">Check amount</small>}
                </span>
              </button>
              <label>
                <input aria-label={row.title + " grams"} inputMode="decimal" value={row.grams} onFocus={e => e.target.select()}
                  aria-invalid={!values} disabled={!row.selected} onChange={e => update(i, { grams: e.target.value.replace(",", "."), check: false })} /> g
              </label>
              <span>{values?.energy != null && row.selected ? Math.round(values.energy) : "—"} <small>kcal</small></span>
            </div></div>
          </div>;
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      {rows.some(r => r.selected && !amounts(r)) && <p role="alert">Enter more than 0 and up to 5,000 g.</p>}
      <footer>
        <button className="sc-cta" disabled={!valid} onClick={add}>{logLabel(day, remaining, kcal)}</button>
        <button className="sc-rescan" onClick={rescan}><Icon name="scan" size={20} />Scan again</button>
      </footer>
    </div>
  </section>;
}
