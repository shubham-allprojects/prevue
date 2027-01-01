const ZOOM_CLASS: Record<string, string> = {
  '0.5': 'evidence-zoom-50',
  '0.75': 'evidence-zoom-75',
  '1': 'evidence-zoom-100',
  '1.25': 'evidence-zoom-125',
  '1.5': 'evidence-zoom-150',
  '1.75': 'evidence-zoom-175',
  '2': 'evidence-zoom-200',
  '2.25': 'evidence-zoom-225',
  '2.5': 'evidence-zoom-250',
  '2.75': 'evidence-zoom-275',
  '3': 'evidence-zoom-300',
};

export function evidenceZoomClass(zoom: number): string {
  return ZOOM_CLASS[String(Number(zoom.toFixed(2)))] ?? 'evidence-zoom-100';
}
