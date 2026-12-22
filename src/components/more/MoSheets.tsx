import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { intlLocale, useT } from "../../i18n";
import { REGION_CODES, regionDisplayName } from "../../lib/region";
import { Icon } from "../ui/Icon";
import { MoCard, MoRow } from "./MoreUi";
import "../../styles/more-you.css";
import { useExitGhost } from "../motion/exitGhost";

/** Bottom sheet from the Edit weight frame (300:6270): grabber, title on the left, Cancel on the right.
 *  X/Cancel only closes: nothing typed is ever confirmed or discarded with a prompt. */
export function MoSheet({ title, onClose, children, testId }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}) {
  const t = useT();
  const titleId = useId();
  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mo-sheet" });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const sheet = (
    <div
      ref={exitRef}
      className="mo-sheet-scrim"
      data-testid="mo-sheet-scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mo-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId}>
        <div className="mo-sheet-grabber" aria-hidden="true" />
        <div className="mo-sheet-head">
          <h2 id={titleId} className="mo-sheet-title">{title}</h2>
          <button type="button" className="mo-sheet-cancel" data-testid="mo-sheet-cancel" onClick={onClose}>
            {t("Cancel")}
          </button>
        </div>
        {children}
      </div>
    </div>
  );
  return typeof document === "undefined" ? sheet : createPortal(sheet, document.body);
}

export interface UnitOption {
  value: string;
  label: string;
}

/** A typed amount with the unit picker inside the field. No steppers. */
export function MoNumberSheet({
  title, initial, unit, units, onUnitChange, note, validate, onSave, onClose, testId, inputLabel, decimals = true,
}: {
  title: string;
  initial: string;
  /** The unit shown inside the field. */
  unit: string;
  /** When given, the unit is a picker. */
  units?: readonly UnitOption[];
  onUnitChange?: (unit: string, typed: string) => string;
  note?: ReactNode;
  /** Returns an error message, or null when the value can be saved. */
  validate: (typed: string, unit: string) => string | null;
  onSave: (typed: string, unit: string) => void;
  onClose: () => void;
  testId?: string;
  inputLabel?: string;
  decimals?: boolean;
}) {
  const t = useT();
  const [typed, setTyped] = useState(initial);
  const [currentUnit, setCurrentUnit] = useState(unit);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const end = input.value.length;
    try {
      input.setSelectionRange(end, end);
    } catch {
      // Some input modes refuse a selection.
    }
  }, []);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const problem = validate(typed, currentUnit);
    if (problem) {
      setError(problem);
      return;
    }
    onSave(typed, currentUnit);
  };

  const unitLabel = units?.find((option) => option.value === currentUnit)?.label ?? currentUnit;

  return (
    <MoSheet title={title} onClose={onClose} testId={testId}>
      <form onSubmit={submit} noValidate>
        <div className="mo-field" data-testid="mo-field">
          <input
            ref={inputRef}
            id={inputId}
            aria-label={inputLabel ?? title}
            type="text"
            inputMode={decimals ? "decimal" : "numeric"}
            autoComplete="off"
            enterKeyHint="done"
            value={typed}
            data-testid="mo-field-input"
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              setTyped(event.target.value.replace(/[^0-9.,]/g, ""));
              setError(null);
            }}
          />
          {units && units.length > 1 ? (
            <span className="mo-unit">
              <span aria-hidden="true">{unitLabel}</span>
              <Icon name="chevronDown" size={16} />
              <select
                aria-label={t("Unit")}
                data-testid="mo-unit-select"
                value={currentUnit}
                onChange={(event) => {
                  const next = event.target.value;
                  setTyped((value) => (onUnitChange ? onUnitChange(next, value) : value));
                  setCurrentUnit(next);
                  setError(null);
                }}
              >
                {units.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </span>
          ) : (
            <span className="mo-unit-fixed">{unitLabel}</span>
          )}
        </div>
        {note ? <div className="mo-sheet-note">{note}</div> : null}
        {error ? <p className="mo-sheet-error" role="alert" data-testid="mo-sheet-error">{error}</p> : null}
        <button type="submit" className="mo-cta" data-testid="mo-sheet-save">{t("Save")}</button>
      </form>
    </MoSheet>
  );
}

/** Feet and inches typed side by side, or centimetres. */
export function MoHeightSheet({ initialCm, unit, onSave, onClose }: {
  initialCm: number | null;
  unit: "ft" | "cm";
  onSave: (cm: number, unit: "ft" | "cm") => void;
  onClose: () => void;
}) {
  const t = useT();
  const startFeet = initialCm != null ? Math.floor(initialCm / 2.54 / 12) : null;
  const startInches = initialCm != null ? Math.round(initialCm / 2.54 - (startFeet ?? 0) * 12) : null;
  const [currentUnit, setCurrentUnit] = useState<"ft" | "cm">(unit);
  const [feet, setFeet] = useState(startFeet != null ? String(startInches === 12 ? startFeet + 1 : startFeet) : "");
  const [inches, setInches] = useState(startInches != null ? String(startInches === 12 ? 0 : startInches) : "");
  const [cm, setCm] = useState(initialCm != null ? String(Math.round(initialCm)) : "");
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstRef.current?.focus({ preventScroll: true });
  }, [currentUnit]);

  const toCm = (): number | null => {
    if (currentUnit === "cm") {
      const value = Number(cm.replace(",", "."));
      return Number.isFinite(value) && value > 0 ? value : null;
    }
    const ft = feet.trim() === "" ? 0 : Number(feet);
    const inch = inches.trim() === "" ? 0 : Number(inches.replace(",", "."));
    if (!Number.isFinite(ft) || !Number.isFinite(inch) || (ft === 0 && inch === 0) || inch >= 12) return null;
    return (ft * 12 + inch) * 2.54;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = toCm();
    if (value == null || value < 80 || value > 250) {
      setError(currentUnit === "cm" ? t("Enter a height between 80 and 250 cm.") : t("Enter a height between 2 ft 8 in and 8 ft 2 in."));
      return;
    }
    onSave(Math.round(value * 10) / 10, currentUnit);
  };

  const unitPicker = (
    <span className="mo-unit">
      <span aria-hidden="true">{currentUnit === "ft" ? t("ft and in") : "cm"}</span>
      <Icon name="chevronDown" size={16} />
      <select
        aria-label={t("Unit")}
        data-testid="mo-unit-select"
        value={currentUnit}
        onChange={(event) => {
          const next = event.target.value as "ft" | "cm";
          const value = toCm();
          if (value != null) {
            if (next === "cm") setCm(String(Math.round(value)));
            else {
              const totalIn = value / 2.54;
              let ft = Math.floor(totalIn / 12);
              let inch = Math.round(totalIn - ft * 12);
              if (inch === 12) {
                ft += 1;
                inch = 0;
              }
              setFeet(String(ft));
              setInches(String(inch));
            }
          }
          setCurrentUnit(next);
          setError(null);
        }}
      >
        <option value="ft">{t("ft and in")}</option>
        <option value="cm">cm</option>
      </select>
    </span>
  );

  return (
    <MoSheet title={t("Height")} onClose={onClose} testId="mo-height-sheet">
      <form onSubmit={submit} noValidate>
        {currentUnit === "cm" ? (
          <div className="mo-field">
            <input ref={firstRef} aria-label={t("Height in centimetres")} type="text" inputMode="decimal" value={cm} data-testid="mo-height-cm"
              onChange={(event) => { setCm(event.target.value.replace(/[^0-9.,]/g, "")); setError(null); }} />
            {unitPicker}
          </div>
        ) : (
          <div className="mo-field">
            <input ref={firstRef} aria-label={t("Feet")} type="text" inputMode="numeric" value={feet} data-testid="mo-height-ft" style={{ maxWidth: 64 }}
              onChange={(event) => { setFeet(event.target.value.replace(/[^0-9]/g, "")); setError(null); }} />
            <span className="mo-unit-fixed" aria-hidden="true">ft</span>
            <input aria-label={t("Inches")} type="text" inputMode="decimal" value={inches} data-testid="mo-height-in" style={{ maxWidth: 72 }}
              onChange={(event) => { setInches(event.target.value.replace(/[^0-9.,]/g, "")); setError(null); }} />
            <span className="mo-unit-fixed" aria-hidden="true">in</span>
            <span style={{ flex: 1 }} />
            {unitPicker}
          </div>
        )}
        {error ? <p className="mo-sheet-error" role="alert" data-testid="mo-sheet-error">{error}</p> : null}
        <button type="submit" className="mo-cta" data-testid="mo-sheet-save">{t("Save")}</button>
      </form>
    </MoSheet>
  );
}

/** A short typed text value (first name). */
export function MoTextSheet({ title, initial, placeholder, onSave, onClose }: {
  title: string;
  initial: string;
  placeholder?: string;
  onSave: (value: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <MoSheet title={title} onClose={onClose} testId="mo-text-sheet">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave(value.trim().slice(0, 40));
        }}
        noValidate
      >
        <div className="mo-field">
          <input ref={ref} className="mo-field-text" aria-label={title} type="text" autoComplete="given-name" autoCapitalize="words" enterKeyHint="done"
            placeholder={placeholder} value={value} data-testid="mo-field-input" onChange={(event) => setValue(event.target.value)} />
        </div>
        <button type="submit" className="mo-cta" data-testid="mo-sheet-save">{t("Save")}</button>
      </form>
    </MoSheet>
  );
}

export interface ChoiceOption<T extends string> {
  id: T;
  label: string;
  detail?: string;
}

/** Pick one: a tap chooses and closes. */
export function MoChoiceSheet<T extends string>({ title, options, value, onChoose, onClose, testId }: {
  title: string;
  options: readonly ChoiceOption<T>[];
  value: T | null | undefined;
  onChoose: (value: T) => void;
  onClose: () => void;
  testId?: string;
}) {
  return (
    <MoSheet title={title} onClose={onClose} testId={testId}>
      <div className="mo-choice-list">
        <MoCard>
          {options.map((option) => (
            <MoRow
              key={option.id}
              title={option.label}
              detail={option.detail}
              checked={option.id === value}
              testId={`mo-choice-${option.id}`}
              onClick={() => onChoose(option.id)}
            />
          ))}
        </MoCard>
      </div>
    </MoSheet>
  );
}

/** Pick any: taps toggle checks, Save stores them. */
export function MoMultiChoiceSheet<T extends string>({ title, options, values, onSave, onClose, note, testId }: {
  title: string;
  options: readonly ChoiceOption<T>[];
  values: readonly T[];
  onSave: (values: T[]) => void;
  onClose: () => void;
  note?: ReactNode;
  testId?: string;
}) {
  const t = useT();
  const [chosen, setChosen] = useState<T[]>([...values]);
  return (
    <MoSheet title={title} onClose={onClose} testId={testId}>
      <div className="mo-choice-list">
        <MoCard>
          {options.map((option) => {
            const on = chosen.includes(option.id);
            return (
              <MoRow
                key={option.id}
                title={option.label}
                detail={option.detail}
                checked={on}
                testId={`mo-choice-${option.id}`}
                onClick={() => setChosen((current) => (on ? current.filter((id) => id !== option.id) : [...current, option.id]))}
              />
            );
          })}
        </MoCard>
        {note ? <p className="mo-footnote">{note}</p> : null}
      </div>
      <button type="button" className="mo-cta" data-testid="mo-sheet-save" onClick={() => onSave(chosen)}>{t("Save")}</button>
    </MoSheet>
  );
}

/** The app region: "Automatic" first, then a searchable list of every
 *  country, the current one checked. Built on MoSheet, so it slides in,
 *  closes on Escape or the scrim, and honours reduced motion like every
 *  other sheet. Country names come from Intl.DisplayNames in the app
 *  language. */
export function MoRegionSheet({ title, value, detected, note, onChoose, onClose, testId }: {
  title: string;
  /** The current choice: null means Automatic, else an ISO alpha-2 code. */
  value: string | null;
  /** The detected region code ("" when the device gives none). */
  detected: string;
  note?: ReactNode;
  onChoose: (code: string | null) => void;
  onClose: () => void;
  testId?: string;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const tag = intlLocale();
  const automaticLabel = detected
    ? t("Automatic (Detected: {name})", { name: regionDisplayName(detected, tag) })
    : t("Automatic");
  // Named and sorted once per language, not on every keystroke.
  const all = useMemo(() => {
    const collator = new Intl.Collator(tag);
    return REGION_CODES
      .map((code) => ({ code, name: regionDisplayName(code, tag) }))
      .sort((a, b) => collator.compare(a.name, b.name));
  }, [tag]);
  // "Aland" finds "Åland Islands".
  const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = plain(query.trim());
  const countries = q === "" ? all : all.filter((entry) => plain(entry.name).includes(q) || entry.code.toLowerCase() === q);
  return (
    <MoSheet title={title} onClose={onClose} testId={testId}>
      <div className="mo-field mo-region-search">
        <input
          type="text"
          value={query}
          placeholder={t("Search countries")}
          aria-label={t("Search countries")}
          autoComplete="off"
          data-testid="mo-region-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="mo-choice-list">
        <MoCard>
          <MoRow
            title={automaticLabel}
            checked={value === null}
            testId="mo-region-auto"
            onClick={() => onChoose(null)}
          />
          {countries.map((entry) => (
            <MoRow
              key={entry.code}
              title={entry.name}
              checked={value === entry.code}
              testId={`mo-region-${entry.code}`}
              onClick={() => onChoose(entry.code)}
            />
          ))}
        </MoCard>
      </div>
      {note ? <p className="mo-footnote">{note}</p> : null}
    </MoSheet>
  );
}
