import { Children, isValidElement, type ReactNode, type ComponentProps } from 'react';
import * as Select from '@radix-ui/react-select';
import { FiCheck, FiChevronDown, FiChevronUp } from 'react-icons/fi';

type Props = {
  value: string | number;
  onValueChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
};

// Prefix all keys so an empty option (e.g. no collection) is selectable in Radix.
export default function SphereSelect({
  value,
  onValueChange,
  children,
  className = '',
  disabled,
  ...rest
}: Props) {
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<ComponentProps<'option'>>(child) || child.type !== 'option') return [];
    return [
      {
        value: String(child.props.value),
        label: child.props.children,
        disabled: child.props.disabled,
      },
    ];
  });
  const selected = options.find(o => o.value === String(value));
  return (
    <Select.Root
      value={':' + value}
      onValueChange={key => onValueChange(key.slice(1))}
      disabled={disabled}
    >
      <Select.Trigger
        {...rest}
        className={`inline-flex min-w-0 max-w-full items-center justify-between gap-2 text-left transition-colors hover:border-tp-primary/50 focus-visible:ring-2 focus-visible:ring-tp-primary/25 data-[state=open]:border-tp-primary disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      >
        <span className="truncate">{selected?.label ?? 'Select…'}</span>
        <Select.Icon asChild>
          <FiChevronDown className="size-3.5 shrink-0 text-tp-steel" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={5}
          collisionPadding={12}
          className="z-[10000] min-w-[max(8rem,var(--radix-select-trigger-width))] max-w-[min(32rem,calc(100vw-1.5rem))] max-h-[min(20rem,var(--radix-select-content-available-height))] overflow-hidden rounded-xl border border-tp-hairline bg-tp-canvas text-tp-ink shadow-elevation-3"
        >
          <Select.ScrollUpButton className="flex justify-center py-1 text-tp-steel">
            <FiChevronUp />
          </Select.ScrollUpButton>
          <Select.Viewport className="p-1.5">
            {options.map(option => (
              <Select.Item
                key={option.value}
                value={':' + option.value}
                disabled={option.disabled}
                className="relative flex cursor-pointer select-none items-center rounded-lg py-2 pl-3 pr-9 text-sm outline-none data-[highlighted]:bg-tp-surface data-[state=checked]:bg-tp-primary/10 data-[state=checked]:font-medium data-[state=checked]:text-tp-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40"
              >
                <span className="break-words [overflow-wrap:anywhere]">
                  <Select.ItemText>{option.label}</Select.ItemText>
                </span>
                <Select.ItemIndicator className="absolute right-3">
                  <FiCheck className="size-4" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
          <Select.ScrollDownButton className="flex justify-center py-1 text-tp-steel">
            <FiChevronDown />
          </Select.ScrollDownButton>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
