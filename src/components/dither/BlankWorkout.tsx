import { useState } from "react";
import { useT } from "../../i18n";
import dumbbellDark2 from "../../assets/dither/dumbbell-dark@2x.png";
import dumbbellDark3 from "../../assets/dither/dumbbell-dark@3x.png";
import dumbbellLight2 from "../../assets/dither/dumbbell-light@2x.png";
import dumbbellLight3 from "../../assets/dither/dumbbell-light@3x.png";
import kettlebellDark2 from "../../assets/dither/kettlebell-dark@2x.png";
import kettlebellDark3 from "../../assets/dither/kettlebell-dark@3x.png";
import kettlebellLight2 from "../../assets/dither/kettlebell-light@2x.png";
import kettlebellLight3 from "../../assets/dither/kettlebell-light@3x.png";
import barbellDark2 from "../../assets/dither/barbell-dark@2x.png";
import barbellDark3 from "../../assets/dither/barbell-dark@3x.png";
import barbellLight2 from "../../assets/dither/barbell-light@2x.png";
import barbellLight3 from "../../assets/dither/barbell-light@3x.png";
import "./dither.css";

/* Drawn ahead of time by qa/dither/art.mjs, at 2x and 3x, so nothing is resampled. */
const PICTURES = [
  { id: "dumbbell", light: [dumbbellLight2, dumbbellLight3], dark: [dumbbellDark2, dumbbellDark3], width: 208, height: 136 },
  { id: "kettlebell", light: [kettlebellLight2, kettlebellLight3], dark: [kettlebellDark2, kettlebellDark3], width: 176, height: 152 },
  { id: "barbell", light: [barbellLight2, barbellLight3], dark: [barbellDark2, barbellDark3], width: 232, height: 152 },
] as const;
const pick = () => PICTURES[Math.floor(Math.random() * PICTURES.length)]!;

/** A workout with no exercises: one of three pictures over plain text.
 *
 *  A picture is picked each time this appears: when it mounts, and when a minimized workout opens again, since the logger
 *  stays mounted while it is minimized. Nothing else changes it, so it holds still while the screen is open and while it
 *  slides away. */
export function BlankWorkout({ open }: { open: boolean }) {
  const t = useT();
  const [shown, setShown] = useState(() => ({ open, picture: pick(), visit: 0 }));
  if (shown.open !== open) setShown(open ? { open, picture: pick(), visit: shown.visit + 1 } : { ...shown, open });
  const { picture, visit } = shown;
  // Both themes are in the page and CSS shows one, so the picture changes in the same frame as the app does.
  const still = (theme: "light" | "dark") => <img className="dth-still" data-for={theme} alt="" width={picture.width} height={picture.height}
    src={picture[theme][1]} srcSet={`${picture[theme][0]} 2x, ${picture[theme][1]} 3x`} draggable={false}/>;
  return <div className="dth-empty" data-testid="workout-blank" data-picture={picture.id}>
    <span key={visit} className="dth-art" aria-hidden="true">{still("light")}{still("dark")}</span>
    <h2>{t("No exercises yet")}</h2>
    <p>{t("Add one and log your sets as you go.")}</p>
  </div>;
}
