import aDark2 from "../../assets/dither/a-dark@2x.png";
import aDark3 from "../../assets/dither/a-dark@3x.png";
import aLight2 from "../../assets/dither/a-light@2x.png";
import aLight3 from "../../assets/dither/a-light@3x.png";
import bDark2 from "../../assets/dither/b-dark@2x.png";
import bDark3 from "../../assets/dither/b-dark@3x.png";
import bLight2 from "../../assets/dither/b-light@2x.png";
import bLight3 from "../../assets/dither/b-light@3x.png";
import cDark2 from "../../assets/dither/c-dark@2x.png";
import cDark3 from "../../assets/dither/c-dark@3x.png";
import cLight2 from "../../assets/dither/c-light@2x.png";
import cLight3 from "../../assets/dither/c-light@3x.png";

/* The blank workout: one still, drawn ahead of time by qa/dither/art.mjs at 2x and 3x, over plain text. */

interface Still { light: [string, string]; dark: [string, string]; width: number; height: number }
const STILLS = {
  a: { light: [aLight2, aLight3], dark: [aDark2, aDark3], width: 208, height: 136 },
  b: { light: [bLight2, bLight3], dark: [bDark2, bDark3], width: 176, height: 152 },
  c: { light: [cLight2, cLight3], dark: [cDark2, cDark3], width: 232, height: 152 },
} satisfies Record<string, Still>;

/** Both themes are in the page and CSS shows one, so the picture changes in the same frame as the app does. */
function Blank({ still }: { still: Still }) {
  const art = (theme: "light" | "dark") => <img className="dth-still" data-for={theme} alt="" width={still.width} height={still.height}
    src={still[theme][1]} srcSet={`${still[theme][0]} 2x, ${still[theme][1]} 3x`} draggable={false}/>;
  return <div className="dth-empty" data-testid="dither-empty">
    <span className="dth-art" aria-hidden="true">{art("light")}{art("dark")}</span>
    <h2>No exercises yet</h2>
    <p>Add one and log your sets as you go.</p>
  </div>;
}
export const EmptyA = () => <Blank still={STILLS.a}/>;
export const EmptyB = () => <Blank still={STILLS.b}/>;
export const EmptyC = () => <Blank still={STILLS.c}/>;
