import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { prefersReducedMotion } from '../theme/motion.js';

const closing = new WeakMap<HTMLDialogElement, object>();
const backdropPress = new WeakSet<HTMLDialogElement>();

// A backdrop event targets the dialog itself, just like its padding.
// Match both ends of the gesture so dragging out of a list cannot dismiss it.
function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const rect = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom
  );
}

export const lightDismiss = {
  closedby: 'any',
  onPointerDownCapture(event: PointerEvent<HTMLDialogElement>) {
    const dialog = event.currentTarget;
    if (dialog.closedBy === 'any') return;
    if (event.button === 0 && outside(event)) backdropPress.add(dialog);
    else backdropPress.delete(dialog);
  },
  onClick(event: MouseEvent<HTMLDialogElement>) {
    const dialog = event.currentTarget;
    if (backdropPress.delete(dialog) && outside(event)) dismissDialog(dialog);
  },
} as const;

// A quick Forward can restore a layer before its Back animation ends.
export function cancelDismiss(dialog: HTMLDialogElement | null) {
  if (!dialog || !closing.delete(dialog)) return;
  delete dialog.dataset.closing;
}

// Activity cleanup must release the top layer immediately.
// A late finish from a previous visit must not close a reopened dialog.
export function closeDialog(dialog: HTMLDialogElement) {
  closing.delete(dialog);
  dialog.close();
  delete dialog.dataset.closing;
}

// Only dismissal waits for the surface and scrim. An accepted action can
// start immediately, independently of the animation or a later unmount.
export function dismissDialog(dialog: HTMLDialogElement | null, onClosed?: () => void) {
  if (!dialog?.open || closing.has(dialog)) return false;
  dialog.dataset.closing = 'true';
  const animations = prefersReducedMotion() ? [] : dialog.getAnimations();
  const finish = () => {
    closeDialog(dialog);
    onClosed?.();
  };
  if (!animations.length) finish();
  else {
    const exit = Promise.allSettled(animations.map((animation) => animation.finished));
    closing.set(dialog, exit);
    void exit.finally(() => {
      if (closing.get(dialog) === exit) finish();
    });
  }
  return true;
}

// After a touch interaction Firefox can deliver Escape without firing the native cancel event.
// Route one key press through the dialog's existing cancel handler.
export function handleDialogEscape(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (typeof event.currentTarget.requestClose !== 'function') return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) event.currentTarget.requestClose();
}
