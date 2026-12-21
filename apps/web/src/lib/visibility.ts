// Hidden Activity panels remain connected but have no layout boxes.
export function isRendered(element: Element) {
  return typeof element.checkVisibility === 'function'
    ? element.checkVisibility()
    : element.getClientRects().length > 0;
}
