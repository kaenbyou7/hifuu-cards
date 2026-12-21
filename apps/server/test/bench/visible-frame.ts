import assert from 'node:assert/strict';
import type { Page } from 'playwright';

// A locator retry can arrive hundreds of milliseconds after the content.
// Inspect the rendered DOM on each frame and timestamp two rendering
// opportunities later, in the same clock as Resource Timing.
export async function visibleFrame(page: Page, selector: string, text?: string) {
  const tick = await page.waitForFunction(
    // Keep the predicate synchronous while waiting. A Promise resolving
    // to zero can itself satisfy a poll before the element exists.
    ({ css, content }) => {
      for (const node of document.querySelectorAll(css)) {
        if (content && !node.textContent?.includes(content)) continue;
        if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        return new Promise<number>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round(performance.now()))));
        });
      }
      return 0;
    },
    { css: selector, content: text },
    { polling: 'raf' },
  );
  try {
    const timestamp = await tick.jsonValue();
    assert(timestamp > 0, `No visible frame for ${selector}`);
    return timestamp;
  } finally {
    await tick.dispose();
  }
}
