import React from "react";
import { createRoot } from "react-dom/client";
import Layout from "../../superwall/paywalls/mike-premium/app/layout";
import Index from "../../superwall/paywalls/mike-premium/app/index";

// Query params: ?theme=dark  ?eligible=0  ?unpriced=1  ?plan=monthly
//               ?inset=0 (drop the simulated safe area)  ?feature=ask_mike&daily_limit=3
const q = new URLSearchParams(window.location.search);
document.documentElement.classList.toggle("dark", q.get("theme") === "dark");

// The Superwall router insets the paywall from the screen edges; on an iPhone
// with a Dynamic Island that is 59 pt top and 34 pt bottom.
const inset = q.get("inset") === "0" ? { top: 0, bottom: 0 } : { top: 59, bottom: 34 };

function App() {
  React.useEffect(() => {
    if (q.get("plan") === "monthly") {
      document.querySelector<HTMLElement>('[role="radio"]:nth-of-type(2)')?.click();
    }
  }, []);
  return (
    <div
      style={{
        display: "flex",
        flex: "1 1 auto",
        flexDirection: "column",
        paddingTop: inset.top,
        paddingBottom: inset.bottom,
      }}
    >
      <Layout>
        <Index />
      </Layout>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
