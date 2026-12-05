import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

/**
 * A search field over a short list of options, usable from the keyboard alone: arrows move the
 * active option, Enter picks it, Escape closes. The caller owns the query and the options.
 */
export function Picker<T>({
  query,
  onQuery,
  options,
  keyOf,
  render,
  onPick,
  placeholder,
  label,
  autoFocus,
  onClose,
}: {
  query: string;
  onQuery: (value: string) => void;
  options: T[];
  keyOf: (option: T) => string | number;
  render: (option: T) => React.ReactNode;
  onPick: (option: T) => void;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  /** Escape with nothing typed, or a pick, asks to close. */
  onClose?: () => void;
}) {
  const id = useId();
  const [active, setActive] = useState(0);
  const index = Math.min(active, Math.max(options.length - 1, 0));
  const activeId = options[index] ? `${id}-${keyOf(options[index]!)}` : undefined;

  function pick(option: T) {
    onPick(option);
    onQuery("");
    setActive(0);
    onClose?.();
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <Plus className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-label={label}
          autoFocus={autoFocus}
          value={query}
          placeholder={placeholder}
          className="pl-8"
          onChange={(e) => {
            onQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((index + step + options.length) % Math.max(options.length, 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (options[index]) pick(options[index]!);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              if (query) onQuery("");
              else onClose?.();
            }
          }}
        />
      </div>
      {options.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="flex flex-col rounded-md border p-1">
          {options.map((option, i) => (
            <li
              key={keyOf(option)}
              id={`${id}-${keyOf(option)}`}
              role="option"
              aria-selected={i === index}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(option)}
              className={cn(
                "cursor-default rounded px-2 py-1 text-left text-sm",
                i === index ? "bg-accent" : "hover:bg-accent/60",
              )}
            >
              {render(option)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
