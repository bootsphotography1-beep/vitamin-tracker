import { describe, expect, it } from "vitest";
import { FOOD_SCALE_GUIDE } from "../src/data/measuringGuides";
import { FOOD_SCALE_PROMPT, foodScaleReply, isFoodScaleQuestion } from "../src/lib/mikeChat";

/* The food scale guide moved out of onboarding and Help into Ask Mike. */
describe("Ask Mike · food scale guide", () => {
  it("recognises the ways people ask how to use a scale", () => {
    for (const prompt of [
      FOOD_SCALE_PROMPT,
      "how do I use a kitchen scale",
      "What does tare mean?",
      "how should I weigh my food",
      "Using a scale for oats?",
      "Is a digital scale worth it",
    ]) {
      expect(isFoodScaleQuestion(prompt), prompt).toBe(true);
    }
  });

  it("leaves other questions to the coach", () => {
    for (const prompt of ["What am I low on today?", "How can I get more iron?", "Why might I feel tired today?", "Rate my lunch on a scale of 1 to 10"]) {
      expect(isFoodScaleQuestion(prompt), prompt).toBe(false);
    }
  });

  it("answers with every step of the guide, in Mike's voice, plus the video", () => {
    const reply = foodScaleReply();
    FOOD_SCALE_GUIDE.steps.forEach((step, index) => {
      expect(reply).toContain(`${index + 1}. ${step.title}.`);
    });
    expect(reply).toContain("I convert g, oz");
    expect(reply).not.toContain("Mike converts");
    expect(reply).toContain(FOOD_SCALE_GUIDE.video.url);
  });
});
