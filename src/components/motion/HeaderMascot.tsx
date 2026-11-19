import type { CSSProperties } from "react";
import { MikeMascot } from "./MikeMascot";
import { useReducedMotion } from "./useReducedMotion";
import "./shell-motion.css";

/* Mike · the header figure (design: Header walk and pull-to-refresh hop,
 * node 102:3593).
 *
 *  ONE standing Mike replaces the text wordmark. He stands on a rail in a
 *  stable header, walks a short, bounded distance at shell entry and after
 *  a settled tab change, and hops once when a pull at the top of the
 *  scroller is released above the threshold.
 *
 *  Four layers, each with exactly one job, so no two animations ever fight
 *  over the same transform:
 *
 *    walk   the bounded travel along the rail (a key change replays it)
 *    hop    the one hop after a pull (a key change replays it)
 *    lift   the pull the finger is making RIGHT NOW (a live value)
 *    art    the owner's artwork
 *
 *  Every animation plays once per event and finishes in a stable rest. */

export interface HeaderMascotProps {
  /** Incremented to replay the walk. */
  walkId: number;
  /** The pull distance in px the figure follows. */
  pull?: number;
  /** Incremented to play one hop. */
  hopId?: number;
  /** The pull distance at the moment of the hop, in px. */
  hopFrom?: number;
}

export function HeaderMascot({ walkId, pull = 0, hopId = 0, hopFrom = 0 }: HeaderMascotProps) {
  const reduced = useReducedMotion();
  const hopStyle = { "--ms-hop-from": `${hopFrom}px` } as CSSProperties;

  return (
    <div
      className="ms-header-mascot"
      data-testid="ms-header-mascot"
      data-ms-pull={Math.round(pull)}
      data-ms-walk={walkId}
      data-ms-hop={hopId}
    >
      <div
        className={`ms-header-walk${walkId > 0 ? " ms-header-walk--active" : ""}`}
        key={`walk-${walkId}`}
      >
        <div
          className={`ms-header-hop${hopId > 0 ? " ms-header-hop--active" : ""}`}
          key={`hop-${hopId}`}
          style={hopStyle}
        >
          <div
            className="ms-header-lift"
            style={reduced ? undefined : { transform: `translateY(${pull}px)` }}
          >
            <MikeMascot className="ms-header-art" size={52} shadow={false} />
          </div>
        </div>
      </div>
    </div>
  );
}
