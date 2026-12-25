import type { Page } from "@playwright/test";

/** Blood glucose switched on, with made-up readings in the seeded Apple Health (trainTrendsSeed.ts). Call it after openMike, then reload. */
export async function addGlucose(page: Page) {
  await page.addInitScript(() => {
    const day = 86_400_000, wave = (n: number) => 98 + Math.sin(n / 5) * 14 + Math.sin(n / 1.7) * 6;
    const plugins = (window as unknown as { Capacitor?: { Plugins: { MikeHealth: object } } }).Capacitor?.Plugins;
    if (plugins) Object.assign(plugins.MikeHealth, {
      bloodGlucoseSamples: async ({ startIso, endIso }: { startIso: string; endIso: string }) => {
        const samples = [];
        for (let t = Date.parse(startIso), n = 0; t < Math.min(Date.parse(endIso), Date.now() - 3 * 3_600_000); t += 3_600_000) samples.push({ t: new Date(t).toISOString(), mgDl: Math.round(wave(n++)), source: "Test meter" });
        return { status: "ok", samples };
      },
      bloodGlucoseDaily: async ({ days }: { days: number }) => ({ status: "ok", days: Array.from({ length: days }, (_, i) => {
        const at = new Date(Date.now() - (days - 1 - i) * day), pad = (n: number) => String(n).padStart(2, "0");
        return { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, avgMgDl: Math.round(wave(i * 3)), minMgDl: 74, maxMgDl: 141 };
      }) }),
    });
    for (const scope of ["local"]) localStorage.setItem(`mike:today-widgets:v2:${scope}`, JSON.stringify({ order: ["glucose"], hidden: [], known: ["glucose"], glucoseOptIn: true }));
    localStorage.setItem("bloom:apple-health-glucose-asked:v1", "true");
  });
}
