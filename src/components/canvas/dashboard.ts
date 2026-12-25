import { showCanvasScreens, type CanvasScreens } from "./slot";
import { DateCapsule, NoWeek } from "./DateCapsule";
import { EatenRing, ScoreTop } from "./ring";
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
  todayTop: DateCapsule, todayWeek: NoWeek, todayCard: EatenRing,
  trends: RingTrends, microsTop: ScoreTop, train: RingTrain, muscles: RingMuscles,
};

/** Swap the phone layout as a unit on resize. Wide screens keep their existing layout. */
export function installDashboard() {
  const phone = window.matchMedia("(max-width: 767.98px), (pointer: coarse) and (max-height: 549px)");
  const apply = () => {
    if (phone.matches) document.documentElement.dataset.canvas = "ring";
    else delete document.documentElement.dataset.canvas;
    showCanvasScreens(phone.matches ? dashboard : {});
  };
  apply();
  phone.addEventListener("change", apply);
}
