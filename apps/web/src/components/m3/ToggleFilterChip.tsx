import { M3eFilterChip } from '@m3e/react/chips';
import type { ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof M3eFilterChip>, 'onBeforeInput' | 'role' | 'selected'> & {
  selected: boolean;
  onSelectionChange: (selected: boolean) => void;
};

// Independent chips expose a pressed state. React owns selection so that a
// clear action or a change to another filter cannot leave Lit out of sync.
export function ToggleFilterChip({ selected, onSelectionChange, ...props }: Props) {
  return (
    <M3eFilterChip
      {...props}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- this custom element implements keyboard activation and aria-pressed
      role="button"
      selected={selected}
      onBeforeInput={(event) => {
        event.preventDefault();
        onSelectionChange(!selected);
      }}
    />
  );
}
