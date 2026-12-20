import { SelectionLine } from "./selection-line";

export function ChartRanges({ ranges, selected, onSelect }: {
  ranges: readonly { label: string }[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div role="group" aria-label="Chart time range" className="relative flex gap-0.5">
      {ranges.map(({ label }, index) => (
        <button key={label} type="button" aria-pressed={selected === index} onClick={() => onSelect(index)}
          className="tnum min-h-9 min-w-9 px-2 text-xs font-medium text-fg-3 hover:text-fg aria-pressed:text-fg">
          <span data-line-label>{label}</span>
        </button>
      ))}
      <SelectionLine index={selected} className="bottom-0 text-signal" />
    </div>
  );
}
