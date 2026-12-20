import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import * as ts from "typescript";

/* App Store 1.0 compliance: HealthKit-derived data (weight, sleep, active and
 * resting energy, workouts, activity level derived from workouts, steps, body
 * measurements) must never reach product analytics. The analytics wrapper is
 * mocked here so every event the onboarding / nutrition-setup / Apple Health
 * flows emit is recorded, and a static scan covers every call site in src/. */

// ---------------------------------------------------------------------------
// Recording the analytics wrapper (mocked; the real wrapper still runs, so
// nothing about its behaviour changes for the rest of the suite).
// ---------------------------------------------------------------------------

const recorded = vi.hoisted(() => ({
  events: [] as Array<{ event: string; props: Record<string, unknown> }>,
  identified: [] as Array<{ userId: string; traits: Record<string, unknown> | undefined }>,
}));

vi.mock("../src/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/analytics")>();
  return {
    ...actual,
    trackEvent: (event: Parameters<typeof actual.trackEvent>[0], properties: Record<string, unknown> = {}) => {
      recorded.events.push({ event, props: { ...properties } });
      actual.trackEvent(event, properties);
    },
    trackOnboardingStep: (step: Parameters<typeof actual.trackOnboardingStep>[0], properties: Record<string, unknown> = {}) => {
      recorded.events.push({ event: "onboarding_step_viewed", props: { step, ...properties } });
      actual.trackOnboardingStep(step, properties);
    },
    identifyUser: (userId: string, traits?: Record<string, unknown>) => {
      recorded.identified.push({ userId, traits });
      actual.identifyUser(userId, traits);
    },
  };
});

// Imported after the mock is registered.
const { AuthProvider } = await import("../src/state/AuthContext");
const { AppStateProvider } = await import("../src/state/AppStateContext");
const { NutritionSetup } = await import("../src/components/nutrition-setup/NutritionSetup");
const { AppleHealthPanel, AppleHealthActivitySection } = await import(
  "../src/components/nutrition-setup/AppleHealthPanel"
);
const {
  deriveActivityFromWorkouts,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
} = await import("../src/lib/appleHealth");
import type { AppleHealthWorkoutSummary } from "../src/lib/appleHealth";

// ---------------------------------------------------------------------------
// Denylist — shared by the runtime and the static checks.
// ---------------------------------------------------------------------------

const DENIED_KEYS = new Set([
  "activity_level",
  "weight",
  "weight_kg",
  "sleep",
  "energy",
  "active_energy",
  "resting_energy",
  "workouts",
  "steps",
  "activity_source",
  "glucose",
  "bpm",
  "heartRate",
  "restingBpm",
  "autoLogged",
]);
const DENIED_KEY_PREFIX = /^(heart_rate|resting_bpm|health_|sleep_|workout|steps_|weight_|active_energy|resting_energy|glucose|blood_glucose)/;

function isDeniedKey(key: string): boolean {
  return DENIED_KEYS.has(key) || DENIED_KEY_PREFIX.test(key);
}

/** Identifiers that carry HealthKit-derived values. A property value that
 *  reads one of these is a leak regardless of the property's name. */
const HEALTH_VALUE_IDENT = /appleHealth|healthActivity|workoutSummary|HealthKit|healthKit|sleepDuration|restingEnergy|activeEnergy|bodyMass|workoutCount|avgDailyActive|[gG]lucose|mgDl|[hH]eartRate|[bB]pm|autoLogged/;

/** `activity_level` is allowed ONLY where the value is the person's own manual
 *  pick (the activity buttons), never the Apple Health level. Each pair below
 *  names the event and the source of the value it may carry. */
const MANUAL_ACTIVITY_LEVEL_EVENTS = new Set([
  "onboarding_activity_inspected",
  "onboarding_step_completed",
]);

// ---------------------------------------------------------------------------
// Static scan of every analytics call site in src/.
// ---------------------------------------------------------------------------

const SINK_FUNCTIONS = new Set(["trackEvent", "trackOnboardingStep", "identifyUser"]);
const SINK_METHODS = new Set(["capture", "identify", "setUserAttributes", "register"]);

/** Pass-through spreads inside the wrapper itself (it forwards whatever its
 *  caller passed). Every caller is scanned, so these are safe. */
const ALLOWED_PASSTHROUGH_SPREADS = new Set(["properties", "enriched"]);

interface Violation {
  where: string;
  message: string;
}

function calleeName(expr: ts.Expression): { name: string; method: boolean } | null {
  if (ts.isIdentifier(expr)) return { name: expr.text, method: false };
  if (ts.isPropertyAccessExpression(expr)) return { name: expr.name.text, method: true };
  return null;
}

function checkObjectLiteral(
  obj: ts.ObjectLiteralExpression,
  eventName: string | null,
  where: string,
  sourceFile: ts.SourceFile,
  violations: Violation[],
): void {
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      let expr = prop.expression;
      while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
      if (ts.isObjectLiteralExpression(expr)) {
        checkObjectLiteral(expr, eventName, where, sourceFile, violations);
      } else if (ts.isConditionalExpression(expr)) {
        for (const branch of [expr.whenTrue, expr.whenFalse]) {
          let inner = branch;
          while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
          if (ts.isObjectLiteralExpression(inner)) checkObjectLiteral(inner, eventName, where, sourceFile, violations);
          else if (!ALLOWED_PASSTHROUGH_SPREADS.has(branch.getText(sourceFile))) {
            violations.push({ where, message: `unresolvable spread ${branch.getText(sourceFile)}` });
          }
        }
      } else if (!ALLOWED_PASSTHROUGH_SPREADS.has(expr.getText(sourceFile))) {
        violations.push({ where, message: `unresolvable spread ${expr.getText(sourceFile)}` });
      }
      continue;
    }
    if (!prop.name || (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name))) continue;
    const key = prop.name.text;
    const valueText = ts.isPropertyAssignment(prop)
      ? prop.initializer.getText(sourceFile)
      : ts.isShorthandPropertyAssignment(prop)
        ? prop.name.text
        : "";
    if (valueText && HEALTH_VALUE_IDENT.test(valueText)) {
      violations.push({ where, message: `property "${key}" reads a Health value: ${valueText}` });
    }
    if (isDeniedKey(key)) {
      const manualActivity =
        key === "activity_level" && eventName !== null && MANUAL_ACTIVITY_LEVEL_EVENTS.has(eventName);
      if (!manualActivity) violations.push({ where, message: `denied property "${key}"` });
    }
  }
}

/** Every analytics call in one source file, as violations. Also returns how
 *  many call sites were inspected, so the scan can prove it looked at something. */
function scanSource(fileName: string, text: string): { violations: Violation[]; calls: number } {
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: Violation[] = [];
  let calls = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression);
      const isSink =
        callee !== null &&
        ((!callee.method && SINK_FUNCTIONS.has(callee.name)) || (callee.method && SINK_METHODS.has(callee.name)));
      if (isSink) {
        calls += 1;
        const where = `${fileName}:${sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1}`;
        const first = node.arguments[0];
        const eventName = first && ts.isStringLiteralLike(first) ? first.text : null;
        for (const arg of node.arguments) {
          if (ts.isObjectLiteralExpression(arg)) checkObjectLiteral(arg, eventName, where, sourceFile, violations);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { violations, calls };
}

function sourceFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFilesUnder(full));
    else if ([".ts", ".tsx"].includes(extname(full)) && !full.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Runtime helpers.
// ---------------------------------------------------------------------------

const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
env.IS_REACT_ACT_ENVIRONMENT = true;

const trained: AppleHealthWorkoutSummary = {
  status: "ready",
  days: 14,
  workoutCount: 7,
  totalMinutes: 317,
  workoutsPerWeek: 3.5,
  avgDailyActiveKcal: 418,
  lastWorkoutIso: "2026-11-25T14:00:00Z",
};

/** The level Apple Health derives from `trained`, and the distinctive numbers
 *  that must never appear as a top-level analytics property value. */
const HEALTH_LEVEL = deriveActivityFromWorkouts(trained);
const HEALTH_SENTINELS: unknown[] = [HEALTH_LEVEL, 418, 317, 7, 3.5];

function installHealth() {
  const plugin = {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(async () => undefined),
    activeEnergy: vi.fn(async () => ({ kilocalories: 418 })),
    restingEnergy: vi.fn(async () => ({ kilocalories: 1420 })),
    sleepDuration: vi.fn(async () => ({ minutes: 463 })),
    workoutSummary: vi.fn(async () => trained),
  };
  vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } });
  return plugin;
}

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node)));
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function click(host: HTMLElement, testId: string): void {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(node, `missing ${testId}`).not.toBeNull();
  act(() => node!.click());
}

/** Fails if any recorded analytics payload carries a Health-derived key, a
 *  denylisted key, or a Health sentinel as a top-level value. */
function expectNoHealthInEvents(label: string): void {
  for (const { event, props } of recorded.events) {
    for (const key of Object.keys(props)) {
      // activity_level is the person's own pick on these events; the value
      // check below still fails if it ever equals the Apple Health level.
      if (key === "activity_level" && MANUAL_ACTIVITY_LEVEL_EVENTS.has(event)) continue;
      expect(isDeniedKey(key), `${label}: ${event} carries denied key "${key}"`).toBe(false);
    }
    for (const value of Object.values(props)) {
      expect(HEALTH_SENTINELS.includes(value), `${label}: ${event} carries a Health value ${String(value)}`).toBe(false);
    }
  }
  for (const { userId, traits } of recorded.identified) {
    for (const key of Object.keys(traits ?? {})) {
      expect(isDeniedKey(key), `${label}: identify(${userId}) carries denied trait "${key}"`).toBe(false);
    }
  }
}

let mounted: { host: HTMLElement; unmount: () => void } | null = null;

beforeEach(() => {
  window.localStorage.clear();
  recorded.events.length = 0;
  recorded.identified.length = 0;
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

// ---------------------------------------------------------------------------
// Tests.
// ---------------------------------------------------------------------------

describe("static: every analytics call site in src/ is free of Health-derived fields", () => {
  it("scans a real set of call sites (the check is not vacuous)", () => {
    const srcDir = join(process.cwd(), "src");
    let total = 0;
    for (const file of sourceFilesUnder(srcDir)) {
      total += scanSource(relative(srcDir, file), readFileSync(file, "utf8")).calls;
    }
    expect(total).toBeGreaterThan(40);
  });

  it("reports no denied property names or Health-derived values in any call site", () => {
    const srcDir = join(process.cwd(), "src");
    const found: string[] = [];
    for (const file of sourceFilesUnder(srcDir)) {
      const rel = relative(srcDir, file);
      const { violations } = scanSource(rel, readFileSync(file, "utf8"));
      for (const v of violations) found.push(`${v.where}: ${v.message}`);
    }
    expect(found).toEqual([]);
  });

  it("the scanner itself catches a Health leak (self-test)", () => {
    const leak = `
      trackEvent("onboarding_step_completed", { step: "activity", activity_level: appleHealthActivity });
      trackEvent("onboarding_step_completed", { step: "weight", weight_kg: 81.2 });
      client.capture("x", { sleep: 463 });
      identifyUser("u", { workouts: 7 });
      client.capture("x", { bpm: 95 });
      MikeSuperwall.setUserAttributes({ heart_rate: sample.bpm });
      trackEvent("onboarding_step_completed", { step: "activity", ...someHealthObject });
    `;
    const { violations } = scanSource("synthetic.tsx", leak);
    const messages = violations.map((v) => v.message).join("\n");
    expect(messages).toContain("reads a Health value");
    expect(messages).toContain('denied property "weight_kg"');
    expect(messages).toContain('denied property "sleep"');
    expect(messages).toContain('denied property "workouts"');
    expect(messages).toContain('denied property "bpm"');
    expect(messages).toContain('denied property "heart_rate"');
    expect(messages).toContain("unresolvable spread someHealthObject");
  });

  it("allows activity_level only where it is the person's manual pick", () => {
    const manual = `trackEvent("onboarding_activity_inspected", { activity_level: option, selected: true });`;
    expect(scanSource("manual.tsx", manual).violations).toEqual([]);
    const elsewhere = `trackEvent("help_faq_opened", { activity_level: option });`;
    expect(scanSource("elsewhere.tsx", elsewhere).violations.length).toBe(1);
  });
});

describe("runtime: the onboarding setup emits no Health-derived analytics", () => {
  it("Apple Health sets the activity level and the step completes without leaking it", async () => {
    installHealth();
    writeStoredAppleHealthWorkoutSummary(trained);
    setAppleHealthActivityOverrideEnabled(true);
    expect(HEALTH_LEVEL).not.toBeNull();

    mounted = mount(createElement(NutritionSetup, { initialStep: "goal", onFinish: vi.fn() }));
    await settle();
    click(mounted.host, "ns-goal-continue");
    await settle();

    const activityStep = recorded.events.find(
      (e) => e.event === "onboarding_step_completed" && e.props.step === "activity",
    );
    expect(activityStep, "the Apple Health activity step still reports completion").toBeDefined();
    expect("activity_source" in activityStep!.props).toBe(false);
    expect("activity_level" in activityStep!.props).toBe(false);
    expectNoHealthInEvents("setup with Apple Health");
  });

  it("reports interaction with the activity picker without reporting the answer", async () => {
    window.localStorage.clear();
    mounted = mount(createElement(NutritionSetup, { initialStep: "activity", onFinish: vi.fn() }));
    await settle();
    click(mounted.host, "ns-activity-manual");
    const light = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
      (b) => b.textContent?.includes("Lightly active"),
    );
    expect(light, "manual activity options are not shown").toBeDefined();
    act(() => light!.click());
    const inspected = recorded.events.find((e) => e.event === "onboarding_activity_inspected");
    expect(inspected, "the manual pick was not reported").toBeDefined();
    expect(inspected!.props).toEqual({ selected: true, surface: "onboarding" });
    expectNoHealthInEvents("manual activity pick");
  });
});

describe("runtime: the Apple Health panel emits no analytics", () => {
  it("connecting, reading and syncing workouts reports nothing to analytics", async () => {
    const plugin = installHealth();
    mounted = mount(createElement(AppleHealthPanel, { variant: "onboarding", onContinue: vi.fn() }));
    await settle();
    if (mounted.host.querySelector('[data-testid="apple-health-connect"]')) {
      click(mounted.host, "apple-health-connect");
      await settle();
    }
    expect(plugin.requestAccess).toHaveBeenCalled();
    expect(recorded.events).toEqual([]);

    mounted.unmount();
    mounted = mount(createElement(AppleHealthActivitySection));
    await settle();
    if (mounted.host.querySelector('[data-testid="apple-health-activity-sync"]')) {
      click(mounted.host, "apple-health-activity-sync");
      await settle();
    }
    expectNoHealthInEvents("Apple Health panel and activity section");
    expect(recorded.events).toEqual([]);
  });
});
