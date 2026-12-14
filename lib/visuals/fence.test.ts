import { describe, expect, it } from "vitest";

import { svgSize, visualFenceKind } from "./fence";

describe("visualFenceKind", () => {
  it("draws every svg fence", () => {
    expect(visualFenceKind("svg")).toBe("svg");
    expect(visualFenceKind(" SVG title=x ")).toBe("svg");
  });

  it("draws html only when asked", () => {
    expect(visualFenceKind("html")).toBeNull();
    expect(visualFenceKind("html render")).toBe("html");
    expect(visualFenceKind("htm  wide render")).toBe("html");
    expect(visualFenceKind("html rendered")).toBeNull();
    expect(visualFenceKind("html render=no")).toBeNull();
  });

  it("leaves other code alone", () => {
    for (const info of ["", "xml", "js render", "render"]) expect(visualFenceKind(info)).toBeNull();
  });
});

describe("svgSize", () => {
  it("prefers the view box for the shape and the width for the size", () => {
    expect(svgSize('<svg width="300" height="10" viewBox="0 0 200 100">')).toEqual({ ratio: 2, width: 300 });
    expect(svgSize("<?xml version='1.0'?>\n<svg viewBox='0,0,400,100'>")).toEqual({ ratio: 4, width: null });
  });

  it("falls back to a fixed size, but not to a relative one", () => {
    expect(svgSize('<svg width="120px" height="60">')).toEqual({ ratio: 2, width: 120 });
    expect(svgSize('<svg width="100%" height="60">')).toBeNull();
    expect(svgSize('<svg stroke-width="2" viewBox="0 0 0 10">')).toBeNull();
    expect(svgSize("<p>no drawing</p>")).toBeNull();
  });
});
