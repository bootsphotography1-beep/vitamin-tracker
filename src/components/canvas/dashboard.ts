import { showCanvasScreens, type CanvasScreens } from "./slot";
import { DateCapsule, NoWeek } from "./DateCapsule";
import { ScoreTop } from "./ring";
import { TodayCard, MealStatus, foodRingMask } from "../today/TodayCard";
import { RingTrends } from "./RingTrends";
import { RingTrain } from "./RingTrain";
import { RingMuscles } from "./RingMuscles";
import "../../styles/canvas/base.css";
import "../../styles/canvas/surface.css";
import "../../styles/canvas/ring.css";
import "../../styles/canvas/ring-muscles.css";
import "../../styles/canvas/ring-workout.css";
import "../../styles/canvas/date-capsule.css";

const dashboard: Partial<CanvasScreens> = {
  todayTop: DateCapsule, todayWeek: NoWeek, todayCard: TodayCard, todayMealStatus: MealStatus,
  trends: RingTrends, microsTop: ScoreTop, train: RingTrain, muscles: RingMuscles,
};

/** Swap the phone layout as a unit on resize. Wide screens keep their existing layout. */
export function installDashboard() {
  const phone = window.matchMedia("(max-width: 767.98px), (pointer: coarse) and (max-height: 549px)");
  const apply = () => {
    const html = document.documentElement;
    if (phone.matches) {
      html.dataset.canvas = "ring";
      html.style.setProperty("--td-fine", foodRingMask);
    } else {
      delete html.dataset.canvas;
      html.style.removeProperty("--td-fine");
    }
    showCanvasScreens(phone.matches ? dashboard : {});
  };
  apply();
  phone.addEventListener("change", apply);
}
