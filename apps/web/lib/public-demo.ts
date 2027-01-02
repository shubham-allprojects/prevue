export const AI_SCAN_DISABLED_MESSAGE =
  'AI Advanced Scan is currently available exclusively during supervised live demonstrations. Please contact the developer for a live demo.';

export function isPublicDemo(): boolean {
  return process.env.NEXT_PUBLIC_PREVUE_PUBLIC === '1';
}
