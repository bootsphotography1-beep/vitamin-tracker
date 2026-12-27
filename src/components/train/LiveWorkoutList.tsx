import { Component, type ReactNode, type RefObject } from "react";

interface Props {
  scroll: RefObject<HTMLDivElement>;
  agentAt?: number;
  reduced: boolean;
  children: ReactNode;
}

type Positions = Map<HTMLElement, number>;

/** React calls getSnapshotBeforeUpdate while the previous DOM is still on
 * screen. Keep a visible set anchored when an agent inserts or removes rows
 * above it, including on WebKit where native scroll anchoring is unavailable. */
export class LiveWorkoutList extends Component<Props, object, Positions | null> {
  getSnapshotBeforeUpdate(previous: Props) {
    const list = this.props.scroll.current;
    if (!list || !this.props.agentAt || this.props.agentAt === previous.agentAt) return null;
    const positions: Positions = new Map();
    const top = list.getBoundingClientRect().top;
    for (const el of list.querySelectorAll<HTMLElement>(":scope > .tr-collapse, .tr-set[id]")) {
      positions.set(el, el.getBoundingClientRect().top - top);
    }
    return positions;
  }

  componentDidUpdate(_previous: Props, _state: object, positions: Positions | null) {
    const list = this.props.scroll.current;
    if (!list || !positions) return;
    const top = list.getBoundingClientRect().top;
    if (list.scrollTop > 0) {
      const visible = [...positions].filter(([el, y]) => el.isConnected && el.id && y >= 0 && y < list.clientHeight);
      const anchor = visible.find(([el]) => el.contains(document.activeElement)) ?? visible[0];
      if (anchor) list.scrollTop += anchor[0].getBoundingClientRect().top - top - anchor[1];
    }

    const timing = { duration: 200, easing: "cubic-bezier(0.65, 0, 0.35, 1)" };
    for (const lift of list.querySelectorAll<HTMLElement>(":scope > .tr-collapse")) {
      const before = positions.get(lift);
      if (before === undefined) {
        lift.animate?.([{ opacity: 0 }, { opacity: 1 }], timing);
        continue;
      }
      const dy = before - (lift.getBoundingClientRect().top - top);
      if (!this.props.reduced && Math.abs(dy) >= 1) {
        lift.animate?.([{ transform: `translateY(${dy}px)` }, { transform: "none" }], timing);
      }
      for (const row of lift.querySelectorAll<HTMLElement>(".tr-set[id]")) {
        if (!positions.has(row)) row.animate?.([{ opacity: 0 }, { opacity: 1 }], timing);
      }
    }
  }

  render() {
    return <div className="tr-scroll" ref={this.props.scroll}>{this.props.children}</div>;
  }
}
