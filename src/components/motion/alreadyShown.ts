import { useContext, useState } from "react";
import { RoutePreviewContext } from "./RouteBlend";
import { arrivedByFinger } from "./swipeMotion";

/** True for a page being drawn under a moving finger, and for the live page that takes its place. What such a
 *  page plays when it is first seen (numbers counting up, figures filling in) has to be finished already, or it
 *  would start over at the moment the two change places. */
export function useAlreadyShown(): boolean {
  const preview = useContext(RoutePreviewContext);
  const [arrived] = useState(arrivedByFinger);
  return preview || arrived;
}
