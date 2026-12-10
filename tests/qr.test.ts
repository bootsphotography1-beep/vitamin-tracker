import { describe, expect, it } from "vitest";
import { qrMatrix } from "../src/lib/qr";

/** Finder pattern at (r0, c0): 7x7 dark ring, light ring, 3x3 dark core. */
function expectFinder(m: boolean[][], r0: number, c0: number): void {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const ring = r === 0 || r === 6 || c === 0 || c === 6;
      const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      expect(m[r0 + r][c0 + c], `finder (${r},${c})`).toBe(ring || core);
    }
  }
}

describe("qrMatrix", () => {
  it("returns a square matrix of size 4*version+17", () => {
    const m = qrMatrix("hi")!;
    expect(m).not.toBeNull();
    expect(m).toHaveLength(21); // version 1
    for (const row of m) expect(row).toHaveLength(21);
    const big = qrMatrix("https://example.invalid/mcp?x=" + "a".repeat(60))!;
    expect((big.length - 17) % 4).toBe(0);
    expect(big.length).toBeGreaterThan(21);
    expect(big.every((row) => row.length === big.length)).toBe(true);
  });

  it("draws finder patterns at the top-left, top-right and bottom-left corners", () => {
    const m = qrMatrix("https://example.invalid/mcp")!;
    const n = m.length;
    expectFinder(m, 0, 0);
    expectFinder(m, 0, n - 7);
    expectFinder(m, n - 7, 0);
    // Light separators next to the finders.
    expect(m[7][0]).toBe(false);
    expect(m[0][7]).toBe(false);
  });

  it("draws the alternating timing pattern on row 6 and column 6", () => {
    const m = qrMatrix("https://example.invalid/mcp")!;
    for (let i = 8; i < m.length - 8; i += 1) {
      expect(m[6][i], `row 6 col ${i}`).toBe(i % 2 === 0);
      expect(m[i][6], `row ${i} col 6`).toBe(i % 2 === 0);
    }
  });

  it("returns null when the text does not fit in version 11", () => {
    expect(qrMatrix("x".repeat(300))).toBeNull();
    expect(qrMatrix("x".repeat(200))).not.toBeNull();
  });

  it("is deterministic and differs for different input", () => {
    expect(qrMatrix("https://a.invalid")).toEqual(qrMatrix("https://a.invalid"));
    expect(qrMatrix("https://a.invalid")).not.toEqual(qrMatrix("https://b.invalid"));
  });
});
