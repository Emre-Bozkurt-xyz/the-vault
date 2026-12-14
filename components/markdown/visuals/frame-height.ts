/** Taller visuals scroll inside their frame. */
export const MAX_FRAME_HEIGHT = 6000;
/**
 * A visual sized by its own frame (`100vh` plus a margin) grows by the same
 * amount each time the frame does, forever. After this many equal steps it
 * goes back to the height it started from, and scrolls.
 */
const MAX_EQUAL_STEPS = 3;

/**
 * Decides a frame's height from what its content measures. Returns null when
 * the frame should stay as it is.
 */
export function createHeightFollower() {
  let measuredWidth = 0;
  let growth = { step: 0, count: 0, from: 0 };
  let chasing = false;

  return (measured: { width: number; current: number; content: number }) => {
    const { width, current, content } = measured;
    if (width === 0) return null; // In a hidden tab or panel.
    if (width !== measuredWidth) {
      measuredWidth = width;
      growth = { step: 0, count: 0, from: 0 };
      chasing = false;
    }
    if (chasing) return null;

    const step = content - current;
    if (step > 0 && current < MAX_FRAME_HEIGHT) {
      growth = step === growth.step ? { ...growth, count: growth.count + 1 } : { step, count: 1, from: current };
    }
    chasing = growth.count >= MAX_EQUAL_STEPS;

    const height = chasing ? growth.from : Math.min(MAX_FRAME_HEIGHT, content);
    return { height, scrolls: content > height };
  };
}
