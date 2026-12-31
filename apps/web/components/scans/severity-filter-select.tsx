'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export function SeverityFilterSelect({
  value,
  options,
  onValueChange,
}: {
  value: string;
  options: readonly string[];
  onValueChange: (value: string) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          onValueChange(nextValue);
        }
      }}
    >
      <SelectTrigger aria-label="Filter by severity" className="w-full sm:w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((severityOption) => (
          <SelectItem key={severityOption} value={severityOption}>
            {severityOption}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
