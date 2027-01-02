'use client';

import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/components/theme/theme-provider';
import type { Theme } from '@/lib/theme';
import { useIsClient } from '@/lib/use-is-client';

const THEME_OPTIONS: Array<{ value: Theme; label: string; icon: typeof SunIcon }> = [
  { value: 'light', label: 'Light', icon: SunIcon },
  { value: 'dark', label: 'Dark', icon: MoonIcon },
  { value: 'system', label: 'System', icon: MonitorIcon },
];

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  const isClient = useIsClient();
  const selectedTheme = isClient ? theme : 'system';

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="inline-flex items-center rounded-lg border border-sidebar-border bg-background p-0.5"
    >
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const selected = selectedTheme === option.value;

        return (
          <Button
            key={option.value}
            type="button"
            variant={selected ? 'secondary' : 'ghost'}
            size="icon-xs"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            onClick={() => setTheme(option.value)}
          >
            <Icon />
          </Button>
        );
      })}
    </div>
  );
}
