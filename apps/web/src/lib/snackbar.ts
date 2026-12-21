import { t } from '../i18n/index.js';
import '@m3e/web/snackbar';
import type { M3eSnackbarElement } from '@m3e/web/snackbar';

type Priority = 'operation' | 'background';
type Active = { element: M3eSnackbarElement; priority: Priority; stopPositioning: () => void };
let active: Active | undefined;
const pending = new Map<Priority, string>();

function discard() {
  if (!active) return;
  const { element, stopPositioning } = active;
  active = undefined;
  stopPositioning();
  element.open = false;
  if (element.matches(':popover-open')) element.hidePopover();
  element.remove();
}

// Preserve the normal bottom inset (including the mobile navigation bar)
// unless the popover would cover a draw, flip or replay control. Layout
// offsets exclude the translation and the snackbar's own entrance animation.
function avoidDrawControls(element: HTMLElement) {
  const controls = '.home-layout :is(.desk-controls, .draw-again, .draw-gallery ~ .desk-actions)';
  const position = () => {
    const { offsetTop: top, offsetHeight: height, offsetLeft: left, offsetWidth: width } = element;
    let y = top;
    const rows = document.querySelectorAll(controls);
    for (let i = rows.length - 1; i >= 0; i--) {
      const box = rows.item(i).getBoundingClientRect();
      if (box.right <= left || box.left >= left + width || box.bottom <= y || box.top >= y + height) continue;
      y = box.top - height - 12;
    }
    element.style.translate = y < top ? `0 ${Math.max(0, y) - top}px` : '';
  };
  const observer = new ResizeObserver(position);
  observer.observe(element);
  // Activity can restore the desk without changing the size of the page.
  for (const target of document.querySelectorAll(`.app-content, .home-layout, ${controls}`)) observer.observe(target);
  window.addEventListener('resize', position);
  document.addEventListener('scroll', position, true);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', position);
    document.removeEventListener('scroll', position, true);
  };
}

function openNext() {
  if (active || !pending.size) return;
  // A new popover would otherwise appear above the open reader in the top layer.
  const modal = document.querySelector('dialog:modal');
  if (modal) {
    modal.addEventListener('close', openNext, { once: true });
    return;
  }
  const priority = pending.has('operation') ? 'operation' : 'background';
  const host = document.getElementById('app-theme');
  const message = pending.get(priority);
  pending.delete(priority);
  if (!host || !message) return;
  const element = document.createElement('m3e-snackbar');
  element.textContent = message;
  element.closeLabel = t('app.dismissSnackbar');
  element.dismissible = true;
  element.duration = priority === 'operation' ? 4000 : 5000;
  element.addEventListener('toggle', async (event) => {
    if (event.newState !== 'closed') return;
    // Wait only for transitions the browser actually created. Reduced motion
    // and interrupted exits settle without a second, fixed-duration timer.
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
    if (active?.element !== element) return;
    discard();
    openNext();
  });
  host.append(element);
  active = { element, priority, stopPositioning: avoidDrawControls(element) };
  element.open = true;
}

export function clearSnackbars() {
  pending.clear();
  discard();
}

// The most recent operation takes precedence immediately. Background events
// still coalesce behind it and never compete with a modal.
export function showSnackbar(message: string, priority: Priority = 'operation') {
  if (typeof document === 'undefined' || !message || (priority === 'background' && document.hidden)) return;
  if (active?.priority === priority && active.element.open && active.element.textContent === message) {
    pending.delete(priority);
    return;
  }
  pending.set(priority, message);
  if (priority === 'operation') discard();
  openNext();
}
