import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { ScanProgress } from '@/components/scans/scan-progress';

afterEach(cleanup);

test('shows remaining time when the first estimate arrives after the scan page opened', () => {
  const { rerender } = render(
    <ScanProgress
      status="running"
      currentStage="browser"
      progressPercent={12}
      estimatedRemainingSeconds={null}
    />,
  );

  expect(screen.getByText('Remaining time unavailable for this scan.')).toBeTruthy();

  rerender(
    <ScanProgress
      status="running"
      currentStage="browser"
      progressPercent={18}
      estimatedRemainingSeconds={180}
    />,
  );

  expect(screen.getByText('Estimated time remaining: 03:00')).toBeTruthy();
});

test('shows total time only after a scan has completed', () => {
  const { rerender } = render(
    <ScanProgress
      status="running"
      currentStage="browser"
      progressPercent={40}
      estimatedRemainingSeconds={90}
      startedAt="2027-01-01T23:28:42.819Z"
      finishedAt={null}
    />,
  );

  expect(screen.queryByText(/Scan took/)).toBeNull();

  rerender(
    <ScanProgress
      status="completed"
      currentStage="completed"
      progressPercent={100}
      startedAt="2027-01-01T23:28:42.819Z"
      finishedAt="2027-01-01T23:32:45.586Z"
    />,
  );

  expect(screen.getByText('Scan took 4m 3s')).toBeTruthy();
  expect(screen.queryByText(/Estimated time remaining/)).toBeNull();

  rerender(
    <ScanProgress
      status="failed"
      currentStage="failed"
      progressPercent={40}
      startedAt="2027-01-01T23:28:42.819Z"
      finishedAt="2027-01-01T23:32:45.586Z"
    />,
  );

  expect(screen.queryByText(/Scan took/)).toBeNull();
});
