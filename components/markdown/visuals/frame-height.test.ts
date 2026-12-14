import { describe, expect, it } from "vitest";

import { createHeightFollower, MAX_FRAME_HEIGHT } from "./frame-height";

describe("createHeightFollower", () => {
  it("is as tall as the content, up to the cap", () => {
    const follow = createHeightFollower();
    expect(follow({ width: 600, current: 112, content: 300 })).toEqual({ height: 300, scrolls: false });
    expect(follow({ width: 600, current: 300, content: 120 })).toEqual({ height: 120, scrolls: false });
    expect(follow({ width: 600, current: 120, content: 9000 })).toEqual({ height: MAX_FRAME_HEIGHT, scrolls: true });
    expect(follow({ width: 0, current: 120, content: 50 })).toBeNull();
  });

  it("stops chasing content that grows with the frame, until the width changes", () => {
    const follow = createHeightFollower();
    let current = 112;
    for (let i = 0; i < 10; i += 1) current = follow({ width: 600, current, content: current + 40 })?.height ?? current;
    expect(current).toBe(112);
    expect(follow({ width: 600, current, content: 152 })).toBeNull();
    expect(follow({ width: 400, current, content: 152 })?.height).toBe(152);
  });

  it("follows content that really grows, by different amounts", () => {
    const follow = createHeightFollower();
    let current = 100;
    for (const content of [140, 190, 230, 300, 345, 400]) current = follow({ width: 600, current, content })!.height;
    expect(current).toBe(400);
  });
});
