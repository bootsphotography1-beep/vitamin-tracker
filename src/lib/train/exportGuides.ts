export type WorkoutSource = "strong" | "hevy" | "fitnotes";

export interface WorkoutExportGuide {
  app: string;
  platform: "iOS" | "Android" | "iOS & Android";
  steps: readonly string[];
  sourceUrl: string;
}

/** Vendor instructions checked 2026-12-22. FitNotes here is James Gay's Android app. */
export const workoutExportGuides: Record<WorkoutSource, readonly WorkoutExportGuide[]> = {
  strong: (["iOS", "Android"] as const).map(platform => ({
    app: "Strong", platform, sourceUrl: "https://help.strongapp.io/article/235-export-workout-data",
    steps: ["Open Settings in Strong.", platform === "iOS" ? "Tap Export Strong Data." : "Tap Export Data.",
      "Save the CSV file to your device."],
  })),
  hevy: [{
    app: "Hevy", platform: "iOS & Android",
    sourceUrl: "https://help.hevyapp.com/hc/en-us/articles/43708290987415-Exporting-Your-Data-from-Hevy",
    steps: ["Open Profile and tap Settings.", "Tap Export & Import Data.", "Tap Export Data.",
      "Choose Export Workouts.", "Save the CSV file to your device."],
  }],
  fitnotes: [{
    app: "FitNotes", platform: "Android", sourceUrl: "https://www.fitnotesapp.com/settings/#spreadsheet-export",
    steps: ["Open the menu on the Home screen and choose Settings.", "Under Data, tap Spreadsheet Export.",
      "Choose Workout data.", "Tap Save Export to save the CSV file to your device."],
  }],
};
