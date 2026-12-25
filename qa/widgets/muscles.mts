/** Writes native/ios/App/MikeWidgets/MuscleFigure.swift: Train's own muscle figures (src/components/train/muscleFigure.ts) for the widgets.
 *  Run it again after the drawing changes: npx vite-node qa/widgets/muscles.mts */
import { writeFileSync } from "node:fs";
import { FIGURE_H, FIGURE_W, figureShapes, type FigureBody } from "../../src/components/train/muscleFigure";

/** The women's hands reach a little past the drawing's box, so the widget's box is this much wider on both sides. */
const ROOM = 3, MIDDLE = (FIGURE_W / 2 + ROOM) * 10;

/** Whole tenths of a unit: less than a tenth of a point at every widget size. One string per muscle and side, the outline first. */
export function figureParts(body: FigureBody, side: 0 | 1): [string, string][] {
  const parts = new Map<string, string>();
  for (const shape of figureShapes(body).filter(s => s.side === side)) {
    const id = shape.body ? "outline" : shape.muscle ?? "joints";
    let across = true;
    const d = shape.d.replace(/-?\d+(\.\d+)?/g, n => {
      let v = Math.round((Number(n) + (across ? ROOM : 0)) * 10);
      // The outline is two halves with half a unit between them, which shows as a scratch down the head. Here they meet.
      if (across && shape.body && Math.abs(v - MIDDLE) <= 3) v = MIDDLE;
      across = !across;
      if (v < 0) throw new Error(`${id} leaves the box: ${n}`);
      return String(v);
    });
    if (/[^MLCZ\d ]/.test(d)) throw new Error(`${id} uses a command the widget cannot read: ${d}`);
    parts.set(id, (parts.get(id) ?? "") + d);
  }
  return [...parts];
}

export function muscleFigureSwift(): string {
  const list = (body: FigureBody, side: 0 | 1) => figureParts(body, side).map(([id, d]) => `        Part(id: "${id}", data: "${d}"),`).join("\n");
  return `import SwiftUI

// Made by qa/widgets/muscles.mts from Train's own drawing (src/components/train/muscleFigure.ts). Change that, then run the script again.

/// The front or the back of Train's muscle figure, one shape for each muscle.
enum MuscleFigure {
    struct Part: Identifiable {
        /// A muscle id, "outline" for the body under them, or "joints" for the plates that are no muscle.
        let id: String
        /// M, L, C and Z with absolute points, in tenths of a unit.
        let data: String
    }

    static let width: CGFloat = ${FIGURE_W + 2 * ROOM}
    static let height: CGFloat = ${FIGURE_H}

    static func parts(female: Bool, back: Bool) -> [Part] {
        switch (female, back) {
        case (false, false): return maleFront
        case (false, true): return maleBack
        case (true, false): return femaleFront
        case (true, true): return femaleBack
        }
    }

    private static let maleFront: [Part] = [
${list("male", 0)}
    ]

    private static let maleBack: [Part] = [
${list("male", 1)}
    ]

    private static let femaleFront: [Part] = [
${list("female", 0)}
    ]

    private static let femaleBack: [Part] = [
${list("female", 1)}
    ]
}

/// One part of the figure, scaled to the height it is given.
struct MuscleShape: Shape {
    let data: String

    func path(in rect: CGRect) -> Path {
        let scale = rect.height / MuscleFigure.height / 10
        var path = Path()
        var points: [CGFloat] = []
        var command = UInt8(ascii: "M")
        var number: CGFloat?

        func point(_ index: Int) -> CGPoint {
            CGPoint(x: rect.minX + points[index] * scale, y: rect.minY + points[index + 1] * scale)
        }
        func finishNumber() {
            guard let value = number else { return }
            number = nil
            points.append(value)
            if command == UInt8(ascii: "C") {
                guard points.count == 6 else { return }
                path.addCurve(to: point(4), control1: point(0), control2: point(2))
            } else {
                guard points.count == 2 else { return }
                if command == UInt8(ascii: "M") { path.move(to: point(0)) } else { path.addLine(to: point(0)) }
            }
            points.removeAll(keepingCapacity: true)
        }

        for byte in data.utf8 {
            if byte >= 48 && byte <= 57 {
                number = (number ?? 0) * 10 + CGFloat(byte - 48)
                continue
            }
            finishNumber()
            if byte == UInt8(ascii: "Z") { path.closeSubpath() } else if byte != UInt8(ascii: " ") { command = byte }
        }
        finishNumber()
        return path
    }
}
`;
}

// The tests import this file to check that the Swift one is up to date.
if (!process.env.VITEST) writeFileSync("native/ios/App/MikeWidgets/MuscleFigure.swift", muscleFigureSwift());
