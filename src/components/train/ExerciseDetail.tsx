import { useContext, useMemo, useState } from "react";
import { msg, t, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { hasTutorial, openTutorial } from "../../lib/nativeTutorial";
import { EXERCISE_ICONS } from "../../lib/train/exerciseIcons";
import { EXERCISE_STEPS } from "../../lib/train/exerciseSteps";
import { muscleName } from "../../lib/train/muscleMap";
import { sessionPoints } from "../../lib/train/sessionSeries";
import type { Equipment, MuscleGroup } from "../../lib/train/types";
import { byId } from "../../lib/train/workout";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { Icon } from "../ui/Icon";
import { ExerciseDemo } from "./ExerciseDemo";
import { ExerciseThumb } from "./ExerciseThumb";
import { TrainNavContext, useTrainNav } from "./nav";
import { SessionGraph } from "./SessionGraph";
import { useTraining } from "./TrainingContext";
import "./media.css";
import "./detail.css";

/** Equipment display names, keyed as in TrainSettings' EQUIPMENT_LABELS. */
const EQUIPMENT_LABELS: Record<Equipment, string> = {
  barbell: msg("Barbell"),
  dumbbell: msg("Dumbbell"),
  kettlebell: msg("Kettlebell"),
  cable: msg("Cable"),
  machine: msg("Machine"),
  "smith-machine": msg("Smith machine"),
  "ez-bar": msg("Ez bar"),
  "trap-bar": msg("Trap bar"),
  bench: msg("Bench"),
  "pull-up-bar": msg("Pull up bar"),
  band: msg("Band"),
  bodyweight: msg("Bodyweight"),
};

/** Muscle ids with a canonical label in muscleMap; anything else (corrupt stored
 *  custom exercises) falls back to the prettified id, as before. */
const KNOWN_MUSCLES = new Set<string>(["chest", "upper-back", "lats", "shoulders", "rear-delts", "biceps", "triceps", "forearms", "core", "quads", "hamstrings", "glutes", "calves", "adductors"]);

function pretty(value: string): string {
  const words = value.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function muscleLabel(m: MuscleGroup): string {
  return KNOWN_MUSCLES.has(m) ? muscleName(m) : pretty(m);
}

function equipmentLabel(e: Equipment): string {
  const label = EQUIPMENT_LABELS[e];
  return label === undefined ? pretty(e) : t(label);
}

function subtitle(primary: MuscleGroup[], equipment: Equipment[]): string {
  const firstEquipment = equipment[0] ? [equipmentLabel(equipment[0])] : [];
  return [...primary.map(muscleLabel), ...firstEquipment].join(" · ");
}

/** Opens the 3D tutorial. The only way in: nothing 3D loads until this is tapped. */
function TutorialButton({ exerciseId, name }: { exerciseId: string; name: string }) {
  const t = useT();
  const { profile } = useNutritionProfile();
  const [state, setState] = useState<"idle" | "open" | "failed">("idle");
  const open = async () => {
    if (state === "open") return;
    haptic("light");
    setState("open");
    try {
      await openTutorial(exerciseId, name, profile.sex);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return <>
    <button type="button" className="tr-secondary tr-ex-tutorial" onClick={() => void open()}>{t("Fullscreen tutorial")}</button>
    {state === "failed" ? <p className="tr-ex-tutorial-error" role="alert">{t("The tutorial did not open. Try again.")}</p> : null}
  </>;
}

export function ExerciseDetail({ exerciseId, embedded }: { exerciseId: string; embedded?: boolean }) {
  const t = useT();
  const { data } = useTraining();
  const nav = useContext(TrainNavContext);
  const exercise = byId.get(exerciseId);
  const drawn = EXERCISE_ICONS.has(exerciseId);
  const unit = data.settings.unit;
  const custom = exerciseId.startsWith("custom-");
  const name = exercise ? (custom ? exercise.name : t(exercise.name)) : t("Exercise");
  const steps = EXERCISE_STEPS[exerciseId]?.steps ?? exercise?.cues ?? [];

  const history = useMemo(() => sessionPoints(data.sessions, exerciseId, unit), [data.sessions, exerciseId, unit]);

  return <div className="tr-ex-body">
    <div className="tr-ex-head">
      <div>
        <h1>{name}</h1>
        {exercise ? <p className="tr-ex-subtitle">{subtitle(exercise.primary, exercise.equipment)}</p> : null}
      </div>
      {drawn ? <ExerciseThumb exerciseId={exerciseId} size={56} /> : null}
    </div>

    {drawn ? <ExerciseDemo exerciseId={exerciseId} name={name} /> : <div className="tr-ex-demo-card tr-card">
      <div className="tr-ex-media tr-ex-media-empty" aria-hidden="true"><span>{name.slice(0, 1)}</span></div>
    </div>}

    {hasTutorial(exerciseId) ? <TutorialButton exerciseId={exerciseId} name={name} /> : null}

    {steps.length ? <section className="tr-ex-card tr-card" aria-label={t("How to do it")}>
      <h2>{t("How to do it")}</h2>
      <ol className="tr-ex-steps">
        {steps.map((step, i) => <li key={i} className="tr-ex-step" style={{ animationDelay: `${i * 30}ms` }}>
          <span className="tr-ex-num" aria-hidden="true">{i + 1}</span>
          <span className="tr-ex-step-text">{custom ? step : t(step)}</span>
        </li>)}
      </ol>
    </section> : null}

    <section className="tr-ex-card tr-card" aria-label={t("Previous sessions")}>
      <h2>{t("Previous sessions")}</h2>
      {history.points.length
        ? <SessionGraph key={exerciseId} points={history.points} total={history.total} unit={unit} />
        : <p className="tr-ex-empty">{t("No previous sessions yet")}</p>}
    </section>

    {embedded
      ? <span className="tr-ex-footer">{t("Open Exercises Dataset (CC BY 4.0) · see Acknowledgements")}</span>
      : <button type="button" className="tr-ex-footer" onClick={() => nav?.push({ name: "acknowledgements" })}>
          {t("Open Exercises Dataset (CC BY 4.0) · see Acknowledgements")}
        </button>}
  </div>;
}

export function ExerciseDetailPage() {
  const t = useT();
  const nav = useTrainNav();
  const id = nav.route.name === "exercise" ? nav.route.id : "";
  return <div className="tr tr-page tr-detail-page">
    <button type="button" className="tr-detail-back" onClick={() => nav.back()}>
      <Icon name="chevronLeft" size={20} /> {t("Back")}
    </button>
    <div className="tr-scroll">
      <ExerciseDetail exerciseId={id} />
    </div>
  </div>;
}
