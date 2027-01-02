export type ScanMode = 'standard' | 'ai_advanced';

export type AiElement = {
  id: string;
  tag: string;
  role: string | null;
  name: string;
  type: string | null;
  href: string | null;
  required: boolean;
  unsafe: boolean;
};

export type AiNetworkEvent = {
  method: string;
  url: string;
  status: number | null;
  failed: boolean;
  // Set when Prevue's own network policy stopped the request.
  blocked?: boolean;
};

export type AiObservation = {
  url: string;
  title: string;
  headings: string[];
  visibleText: string;
  elements: AiElement[];
  forms: Array<{ name: string; fields: string[] }>;
  dialogs: string[];
  alerts: string[];
  selectedTabs: string[];
  consoleErrors: string[];
  network: AiNetworkEvent[];
  lastAction: string | null;
};

export type AiPlannerAction = {
  action: 'navigate' | 'click' | 'fill' | 'submit' | 'report' | 'stop';
  elementId?: string;
  url?: string;
  valueKind?: 'valid' | 'invalid' | 'empty';
  reason: string;
  finding?: AiProposedFinding;
};

export type AiProposedFinding = {
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'informational';
  classification: 'confirmed_defect' | 'potential_issue';
  expectedBehavior: string;
  actualBehavior: string;
  reproductionSteps: string[];
  suggestedFix?: string;
};

export type AiRecordedAction = {
  action: AiPlannerAction['action'];
  elementId?: string;
  elementName?: string;
  url?: string;
  valueKind?: 'valid' | 'invalid' | 'empty';
  value?: string;
};

export type AiUsageSnapshot = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  callCount: number;
  budgetUsd: number;
  pagesExplored: number;
  testsExecuted: number;
  findingsDiscovered: number;
  currentActivity: string | null;
  stoppedReason: string | null;
};

export function parseScanMode(configSnapshot: string): ScanMode {
  try {
    const parsed = JSON.parse(configSnapshot) as { mode?: unknown };
    return parsed.mode === 'ai_advanced' ? 'ai_advanced' : 'standard';
  } catch {
    return 'standard';
  }
}
