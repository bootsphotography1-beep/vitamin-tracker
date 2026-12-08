import { definePaywall } from "superwall/config";

export default definePaywall({
  name: "Mike Premium",
  platforms: ["ios"],
  background: { light: "#F4F5F6", dark: "#0E1012" },
  presentation: { style: "fullscreen" },
  featureGating: "gated",
  products: {
    yearly: "mike_premium_yearly",
    monthly: "mike_premium_monthly",
  },
});
