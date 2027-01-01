import { THEME_INIT_SCRIPT } from '@/lib/theme';

export function ThemeScript({ nonce }: { nonce?: string }) {
  // Browsers hide the nonce from scripts, so React would report a mismatch without the suppression.
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
    />
  );
}
