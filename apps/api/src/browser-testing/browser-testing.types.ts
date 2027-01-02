import type { InteractionEffects } from './interaction-probe.js';

// What was seen and how to see it again. A failure cannot be recorded without one.
export type Observation = {
  observation: string;
  steps: string[];
};

export type CheckResultDraft = {
  checkId: string;
  target: string;
} & (
  | { outcome: 'pass' | 'untested' }
  | ({ outcome: 'fail' | 'potential_issue' } & Observation)
);

export type RouteRecord = {
  id: string;
  url: string;
};

export type ElementRecord = {
  id: string;
  routeId: string;
  role: string | null;
  name: string | null;
  selectorHint: string | null;
};

export type NetworkObservation = {
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  contentType: string | null;
  resourceType: string | null;
  source: 'browser';
  pageUrl: string;
  failed: boolean;
  failureText: string | null;
  body: string | null;
  startedAt: number | null;
};

export type InteractionObservation = {
  kind: 'page' | 'interaction';
  routeUrl: string;
  action: string;
  elementId: string | null;
  elementName: string | null;
  role: string | null;
  beforeUrl: string;
  afterUrl: string;
  beforeText: string;
  afterText: string;
  uiUnchanged: boolean;
  uiChanges?: string[];
  requests: NetworkObservation[];
  screenshotPath: string | null;
  consoleErrors: string[];
};

export type RouteEvidence = {
  routeUrl: string;
  loadedUrl: string;
  // True while Prevue reloads the page for its own checks, so that traffic is not recorded twice.
  paused: boolean;
  // The step being carried out, so an error can be traced to what caused it.
  action: string | null;
  consoleErrors: string[];
  pageErrors: string[];
  requests: NetworkObservation[];
  interactions: InteractionObservation[];
  bodyJobs: Array<Promise<void>>;
};

export type PressResult = {
  responded: boolean;
  effects: InteractionEffects;
  errors: string[];
};
