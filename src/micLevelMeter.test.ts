import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MicLevelMeter from "./MicLevelMeter";

const render = (level: number) => renderToStaticMarkup(createElement(MicLevelMeter, { level }));

describe("MicLevelMeter", () => {
  it("zeigt bei Stille keinen aktiven Balken", () => {
    const html = render(0);
    expect(html).toContain('aria-valuenow="0"');
    expect(html).not.toContain("level-bar active");
  });

  it("füllt bei vollem Pegel alle 12 Balken", () => {
    const html = render(1);
    expect(html).toContain('aria-valuenow="100"');
    expect(html.match(/level-bar active/g)).toHaveLength(12);
  });
});
