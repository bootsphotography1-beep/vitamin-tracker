export default {
  paywall: {
    close: "Close",
    headerTitle: "Mike Premium",
    title: "Ask Mike anything about your meals",
    subtitle: "Get unlimited answers from your food log.",
  },
  context: {
    askMike: "You've used today's {count} free Mike answers",
    askMikeOne: "You've used today's free Mike answer",
    aiFoodScan: "You've used today's {count} free AI scans",
    aiFoodScanOne: "You've used today's free AI scan",
  },
  // Illustrative Ask Mike example (not the user's data): 16.1 + 5.3 + 1.1 = 22.5 g.
  example: {
    label: "Example of an Ask Mike answer",
    question: "Where did my protein come from?",
    answer: "Breakfast had 22.5 g of protein.",
    yogurt: "Greek yogurt",
    oats: "Oats",
    banana: "Banana",
    yogurtValue: "16.1 g",
    oatsValue: "5.3 g",
    bananaValue: "1.1 g",
  },
  plans: {
    groupLabel: "Subscription plans",
    yearlyTitle: "Yearly",
    monthlyTitle: "Monthly",
    yearlyPrice: "{price} / year",
    yearlyUnpriced: "Billed yearly",
    perMonth: "About {monthlyPrice} / month",
    monthlyPrice: "{price} / month",
    monthlyUnpriced: "Billed monthly",
    trial: "{days}-day trial",
    trialBare: "Free trial",
  },
  cta: {
    startTrial: "Start {days}-day trial",
    startTrialBare: "Start free trial",
    subscribe: "Subscribe · {price}",
    subscribeBare: "Subscribe",
  },
  // The renewal note above the button. It names the charge that applies to
  // the selected plan; trial wording only appears for an eligible yearly pick.
  renewal: {
    afterTrial: "After {days} days, {price} a year until canceled.",
    afterTrialOne: "After {days} day, {price} a year until canceled.",
    afterTrialBare: "After the free trial, {price} a year until canceled.",
    yearly: "{price} a year until canceled.",
    monthly: "{price} a month until canceled.",
    cancelAnytime: "Cancel anytime in the App Store.",
  },
  purchase: {
    failed: "Purchase didn't go through. Try again.",
  },
  restore: {
    restored: "Purchases restored.",
    failed: "Nothing to restore, or the store didn't answer. Try again.",
  },
  footer: {
    restore: "Restore",
    terms: "Terms",
    privacy: "Privacy",
  },
} as const;
