import { Component, createRef, type ReactNode } from "react";
import { MOTION_S_CURVE } from "../motion/motionTokens";

export const CHIP_FADE_MS = 400;
export const TYPED_FADE_MS = 200;

/** Swaps the content under the chips: the old content fades out over the new one fading in, so no frame is empty.
 *  The old content is a copy that nothing can reach. A class, because only it can copy the DOM before React changes it. */
export class Crossfade extends Component<{ pane: string; ms: number; fadeIn: boolean; still: boolean; children: ReactNode }> {
  private box = createRef<HTMLDivElement>();
  private ghost: HTMLElement | null = null;
  private fades: Animation[] = [];

  private stop() {
    this.fades.forEach((fade) => fade.cancel());
    this.fades = [];
    this.ghost?.remove();
    this.ghost = null;
  }

  getSnapshotBeforeUpdate(prev: { pane: string }): HTMLElement | null {
    const pane = this.box.current?.firstElementChild;
    if (prev.pane === this.props.pane || this.props.still || !(pane instanceof HTMLElement) || typeof pane.animate !== "function") return null;
    const copy = pane.cloneNode(true) as HTMLElement;
    copy.classList.add("afs-ghost");
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
      for (const name of ["id", "data-testid", "data-result-row", "data-mike-focus-result", "data-enter"]) el.removeAttribute(name);
      el.classList.remove("search-result-wrap");
    }
    // A copied picture loads again and shows blank for a moment. This pane is about to go, so its own pictures move over.
    const pictures = pane.querySelectorAll("img");
    copy.querySelectorAll("img").forEach((img, i) => img.replaceWith(pictures[i]!));
    return copy;
  }

  componentDidUpdate(prev: { pane: string }, _state: unknown, copy: HTMLElement | null) {
    if (prev.pane === this.props.pane) return;
    this.stop();
    const pane = this.box.current?.firstElementChild;
    if (!copy || !(pane instanceof HTMLElement)) return;
    this.box.current!.append(copy);
    this.ghost = copy;
    const timing = { duration: this.props.ms, easing: MOTION_S_CURVE, fill: "both" } as const;
    const out = copy.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    this.fades = [out];
    if (this.props.fadeIn) this.fades.push(pane.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, fill: "backwards" }));
    out.onfinish = () => { if (this.ghost === copy) this.stop(); };
  }

  componentWillUnmount() { this.stop(); }

  render() {
    return <div ref={this.box} className="afs-panes"><div key={this.props.pane} className="afs-pane">{this.props.children}</div></div>;
  }
}
