import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Icon } from "../src/components/ui/Icon";

describe("shared Icon contract", () => {
  it.each([16, 20, 24] as const)("renders a %ipx glyph in the shared line style", (size) => {
    const markup = renderToStaticMarkup(<Icon name="search" size={size} />);

    expect(markup).toContain(`width="${size}"`);
    expect(markup).toContain(`height="${size}"`);
    expect(markup).toContain('viewBox="0 0 24 24"');
    expect(markup).toContain('stroke="currentColor"');
    expect(markup).toContain('stroke-width="1.75"');
    expect(markup).toContain('stroke-linecap="round"');
    expect(markup).toContain('stroke-linejoin="round"');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('focusable="false"');
  });
});
