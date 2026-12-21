import { M3eFormField } from '@m3e/react/form-field';
import { M3eOption } from '@m3e/react/option';
import { M3eSelect, type M3eSelectElement } from '@m3e/react/select';
import { useId } from 'react';

type Choice = { value: string; label: string; menuLabel?: string };

// FormField 2.14 installs its own value accessor on slotted controls. Let Lit
// finish the select's first update before that accessor shadows the prototype.
function connectSelect(select: M3eSelectElement | null) {
  if (!select || select.hasUpdated) return;
  select.slot = 'pending';
  void select.updateComplete.then(() => select.removeAttribute('slot'));
}

// The panel commits on pointerup. With reduced motion it can disappear before
// the synthetic touch click, which would activate the control underneath.
function guardTouchSelection(event: Event) {
  const select = event.currentTarget as M3eSelectElement;
  const panel = select.getAttribute('aria-controls');
  if (panel)
    document.getElementById(panel)?.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string;
  value: string;
  options: readonly Choice[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <M3eFormField className={className} variant="outlined" floatLabel="always" hideSubscript="always">
      <label slot="label" htmlFor={id}>
        {label}
      </label>
      <M3eSelect
        ref={connectSelect}
        id={id}
        aria-label={label}
        value={value}
        disabled={disabled}
        onToggle={guardTouchSelection}
        onChange={(event) => {
          const next = (event.currentTarget as M3eSelectElement).value;
          if (typeof next === 'string') onChange(next);
        }}
      >
        <span slot="value">{options.find((option) => option.value === value)?.label}</span>
        {options.map((option) => (
          <M3eOption key={option.value} value={option.value}>
            {/* M3E clones options on child-list mutations. Replace just the label
                when its count changes so the panel updates without losing selection. */}
            <span key={option.menuLabel ?? option.label}>{option.menuLabel ?? option.label}</span>
          </M3eOption>
        ))}
      </M3eSelect>
    </M3eFormField>
  );
}
