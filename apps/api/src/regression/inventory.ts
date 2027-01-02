export type RouteSnapshot = {
  url: string;
  httpStatus: number | null;
  title: string | null;
};

export type ElementSnapshot = {
  routeUrl: string | null;
  role: string | null;
  name: string | null;
  selectorHint: string | null;
};

export type CheckSnapshot = {
  checkId: string;
  target: string;
  outcome: string;
  browser?: string;
};

export type InventoryChange = {
  kind: 'route' | 'element';
  change: 'added' | 'removed';
  key: string;
};

export type BrokenInteraction = {
  checkId: string;
  target: string;
  category: 'navigation' | 'form' | 'api' | 'other';
  previousOutcome: string | null;
  currentOutcome: string;
  classification: 'regression' | 'expected_change';
};

const NAVIGATION_CHECKS = new Set([
  'page.http_error',
  'page.unreachable',
  'link.visible_navigation',
  'network.request_failed',
]);
const FORM_CHECKS = new Set([
  'form.required_validation',
  'input.interaction',
  'button.interaction',
]);

export function elementKey(element: ElementSnapshot): string {
  return `${element.routeUrl ?? ''}|${element.role ?? ''}|${element.selectorHint ?? ''}|${element.name ?? ''}`;
}

export function compareInventory(
  currentRoutes: RouteSnapshot[],
  baselineRoutes: RouteSnapshot[],
  currentElements: ElementSnapshot[],
  baselineElements: ElementSnapshot[],
): {
  addedRoutes: string[];
  removedRoutes: string[];
  addedElements: string[];
  removedElements: string[];
  changedRoutes: Array<{
    url: string;
    previousStatus: number | null;
    currentStatus: number | null;
    previousTitle: string | null;
    currentTitle: string | null;
  }>;
  expectedChanges: InventoryChange[];
} {
  const currentRouteSet = new Set(currentRoutes.map((route) => route.url));
  const baselineRouteSet = new Set(baselineRoutes.map((route) => route.url));
  const addedRoutes = [...currentRouteSet].filter((url) => !baselineRouteSet.has(url)).sort();
  const removedRoutes = [...baselineRouteSet].filter((url) => !currentRouteSet.has(url)).sort();

  const currentElementSet = new Set(currentElements.map(elementKey));
  const baselineElementSet = new Set(baselineElements.map(elementKey));
  const addedElements = [...currentElementSet].filter((key) => !baselineElementSet.has(key)).sort();
  const removedElements = [...baselineElementSet]
    .filter((key) => !currentElementSet.has(key))
    .sort();

  const expectedChanges: InventoryChange[] = [
    ...addedRoutes.map((key) => ({ kind: 'route' as const, change: 'added' as const, key })),
    ...removedRoutes.map((key) => ({ kind: 'route' as const, change: 'removed' as const, key })),
    ...addedElements.map((key) => ({ kind: 'element' as const, change: 'added' as const, key })),
    ...removedElements.map((key) => ({
      kind: 'element' as const,
      change: 'removed' as const,
      key,
    })),
  ];

  const changedRoutes = currentRoutes
    .filter((route) => baselineRouteSet.has(route.url))
    .flatMap((route) => {
      const previous = baselineRoutes.find((item) => item.url === route.url);
      if (
        previous === undefined ||
        (previous.httpStatus === route.httpStatus && previous.title === route.title)
      ) {
        return [];
      }
      return [
        {
          url: route.url,
          previousStatus: previous.httpStatus,
          currentStatus: route.httpStatus,
          previousTitle: previous.title,
          currentTitle: route.title,
        },
      ];
    });

  return {
    addedRoutes,
    removedRoutes,
    addedElements,
    removedElements,
    changedRoutes,
    expectedChanges,
  };
}

export function categorizeCheck(checkId: string): BrokenInteraction['category'] {
  if (checkId.startsWith('api.') || checkId.startsWith('flow.')) {
    return 'api';
  }
  if (FORM_CHECKS.has(checkId)) {
    return 'form';
  }
  if (NAVIGATION_CHECKS.has(checkId)) {
    return 'navigation';
  }
  return 'other';
}

export function detectNewlyBrokenInteractions(
  current: CheckSnapshot[],
  baseline: CheckSnapshot[],
  addedRoutes: string[],
): BrokenInteraction[] {
  const baselineByKey = new Map(
    baseline.map((item) => [
      `${item.checkId}::${item.browser ?? ''}::${normalizeTarget(item.target)}`,
      item,
    ]),
  );
  const added = new Set(addedRoutes);
  const broken: BrokenInteraction[] = [];

  for (const result of current) {
    if (result.outcome !== 'fail' && result.outcome !== 'error') {
      continue;
    }
    const previous = baselineByKey.get(
      `${result.checkId}::${result.browser ?? ''}::${normalizeTarget(result.target)}`,
    );
    if (previous !== undefined && (previous.outcome === 'fail' || previous.outcome === 'error')) {
      continue;
    }
    const routeUrl = routeFromTarget(result.target);
    const expected = routeUrl !== null && added.has(routeUrl);
    broken.push({
      checkId: result.checkId,
      target: result.target,
      category: categorizeCheck(result.checkId),
      previousOutcome: previous?.outcome ?? null,
      currentOutcome: result.outcome,
      classification: expected ? 'expected_change' : 'regression',
    });
  }

  return broken;
}

export function classifyIntroducedFinding(
  fingerprint: string,
  addedRoutes: string[],
): 'regression' | 'expected_change' {
  return addedRoutes.some((url) => fingerprint.includes(url)) ? 'expected_change' : 'regression';
}

export function readinessVerdict(
  findings: Array<{ severity: string; status: string }>,
): 'ready' | 'ready_with_warnings' | 'not_ready' {
  const open = findings.filter((finding) => finding.status !== 'resolved');
  if (open.some((finding) => finding.severity === 'critical' || finding.severity === 'high')) {
    return 'not_ready';
  }
  if (open.some((finding) => finding.severity === 'medium' || finding.severity === 'low')) {
    return 'ready_with_warnings';
  }
  return 'ready';
}

function normalizeTarget(target: string): string {
  return target.replace(/#c[a-z0-9]+$/i, '');
}

function routeFromTarget(target: string): string | null {
  const match = target.match(/https?:\/\/[^\s#|]+/);
  return (
    match?.[0] ?? (target.startsWith('http') ? (target.split('#')[0]?.split('|')[0] ?? null) : null)
  );
}
