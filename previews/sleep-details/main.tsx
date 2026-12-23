import { useState } from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "../../src/styles/app.css";
import "../../src/styles/app-depth.css";
import "../../src/styles/editorial-type.css";
import "../../src/styles/bone-mono/tokens.css";
import "../../src/styles/v7/glass.css";
import "../../src/styles/v7/run15.css";
import "../../src/styles/v7/type.css";
import "../../src/styles/motion-tokens.css";
import "../../src/styles/v7/hybrid-dark.css";
import "../../src/styles/today-health-and-macro.css";
import "./preview.css";
import { SleepAnalysisScreen } from "../../src/components/SleepAnalysisScreen";
import { SAMPLE_TODAY, sampleNight } from "./sample";
import { PreviewScreen } from "./shared";
import { VariationA } from "./VariationA";
import { VariationB } from "./VariationB";
import { VariationC } from "./VariationC";

/* ?v=a|b|c|current  &theme=dark|light  &safe=1 (fake iPhone insets)  &inbed=unknown */
const query = new URLSearchParams(location.search);
const variation = query.get("v") ?? "a";
const theme = query.get("theme");
if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
if (query.has("safe")) document.documentElement.classList.add("sd-fake-safe");
const inBedKnown = query.get("inbed") !== "unknown";

function Current() {
  const [date, setDate] = useState(SAMPLE_TODAY);
  return (
    <SleepAnalysisScreen date={date} today={SAMPLE_TODAY} onBack={() => {}} onChangeNight={setDate} loadNight={async (d) => sampleNight(d)} />
  );
}

const Variation = { a: VariationA, b: VariationB, c: VariationC }[variation as "a"];

ReactDOM.createRoot(document.getElementById("root")!).render(
  variation === "current" ? <Current /> : <PreviewScreen variation={variation} inBedKnown={inBedKnown} Hero={Variation} />,
);
