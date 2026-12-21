import type { ReactNode, Ref } from 'react';

// Read-only rows need neither a focus model nor slot measurement.
export function SegmentedList({
  ref,
  busy,
  children,
}: {
  ref?: Ref<HTMLOListElement>;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    /* oxlint-disable jsx-a11y/no-redundant-roles */
    // biome-ignore lint/a11y/noRedundantRoles: list-style none hides list semantics in WebKit
    <ol ref={ref} className="segmented-list" role="list" aria-busy={busy}>
      {children}
    </ol>
    /* oxlint-enable jsx-a11y/no-redundant-roles */
  );
}

export function SegmentedRow({
  leading,
  children,
  support,
  trailing,
  current,
}: {
  leading?: ReactNode;
  children: ReactNode;
  support: ReactNode;
  trailing?: ReactNode;
  current?: boolean;
}) {
  return (
    <li className="m3-body-large" aria-current={current || undefined}>
      {leading}
      <div className="min-w-0 flex-1">
        {children}
        <div className="row-support m3-body-medium">{support}</div>
      </div>
      {trailing}
    </li>
  );
}
