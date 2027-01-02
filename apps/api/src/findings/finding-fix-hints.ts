import { splitFingerprint } from './handoff.js';

export type FixHintConfidence = 'confirmed' | 'possible' | 'uncertain';

export type FindingFixHint = {
  likelyRootCause: string;
  causeConfidence: FixHintConfidence;
  explanation: string;
  suggestedFix: string;
  codeExample: string | null;
  codeExampleNote: string | null;
  verification: string;
  source: 'standard' | 'ai';
};

const EXAMPLE_NOTE =
  'Example pattern only. This is not source code, a file path, or a line number from the scanned application.';

const GENERIC_STORED_FIXES = new Set([
  'fix the recorded console error and the request or script that produced it',
  'fix the recorded console error',
  'restore the failed request or handle the failure in the ui',
  'correct the api handler so the recorded request returns the expected status',
  'align the ui success path with the failing api request recorded in the evidence',
  'fix the failed api request that followed the recorded ui action',
  'persist the submitted data and confirm it after the recorded action',
  'update the ui after the successful api response recorded in the evidence',
  'complete the recorded interaction path and re-scan',
  'correct the recorded accessibility violation on the affected element',
  'investigate the recorded performance measurement against the configured threshold',
  'correct the recorded security configuration finding and re-scan',
]);

export function buildFindingFixHint(input: {
  fingerprint: string;
  classification: string;
  module: string;
  title: string;
  description?: string;
  actualBehavior?: string;
  probableRootCause?: string;
  suggestedFix?: string | null;
  affectedUrl?: string | null;
  evidenceNotes?: string[];
  assumptions?: string[];
}): FindingFixHint {
  const { checkId } = splitFingerprint(input.fingerprint);
  const recorded = recordedFact(input);
  const confidence = confidenceFor(input.classification, recorded);
  const source = input.module === 'ai' || checkId.startsWith('ai.') ? 'ai' : 'standard';
  const likelyRootCause = rootCauseText(confidence, input.probableRootCause, recorded);
  const suggestedFix = suggestedFixText(input, checkId, recorded, source);
  const example = codeExampleFor(checkId, recorded);

  return {
    likelyRootCause,
    causeConfidence: confidence,
    explanation: explanationText(input, recorded, confidence),
    suggestedFix,
    codeExample: example,
    codeExampleNote: example ? EXAMPLE_NOTE : null,
    verification: verificationText(input.affectedUrl ?? null, checkId),
    source,
  };
}

function recordedFact(input: {
  actualBehavior?: string;
  evidenceNotes?: string[];
  probableRootCause?: string;
}): string {
  return (
    input.actualBehavior?.trim() ||
    input.evidenceNotes?.find((note) => isUsefulRecordedNote(note))?.trim() ||
    input.probableRootCause?.trim() ||
    ''
  );
}

function isUsefulRecordedNote(note: string): boolean {
  const text = note.trim();
  return text.length > 0 && !/^screenshot stored at\b/i.test(text);
}

function confidenceFor(classification: string, recorded: string): FixHintConfidence {
  if (recorded.length === 0 || classification === 'untested_area') {
    return 'uncertain';
  }
  if (classification === 'confirmed_defect') {
    return 'confirmed';
  }
  return 'possible';
}

function rootCauseText(
  confidence: FixHintConfidence,
  probableRootCause: string | undefined,
  recorded: string,
): string {
  if (confidence === 'uncertain') {
    return recorded.length === 0
      ? 'The stored scan evidence is not enough to identify a cause.'
      : `Possible cause, not confirmed: ${probableRootCause ?? recorded}`;
  }
  if (confidence === 'possible') {
    return `Possible cause based on recorded evidence: ${probableRootCause ?? recorded}`;
  }
  return probableRootCause && probableRootCause.length > 0
    ? `Recorded evidence supports this cause: ${probableRootCause}`
    : `Recorded evidence supports this cause: ${recorded}`;
}

function explanationText(
  input: { title: string; description?: string; classification: string; assumptions?: string[] },
  recorded: string,
  confidence: FixHintConfidence,
): string {
  const fact = recorded.length > 0 ? recorded : 'No recorded observation was available.';
  const base = input.description ?? input.title;
  if (input.classification === 'untested_area') {
    if (scenarioWasExecuted(input)) {
      return `${base} This suggested scenario was executed and remains informational unless a confirmed finding was stored.`;
    }
    return `${base} This check did not run, so the result is unverified.`;
  }
  if (confidence === 'possible') {
    return `${base} This still needs manual verification.`;
  }
  const cleaned = stripScreenshotRecordedFact(base);
  if (cleaned.includes(fact) || /Recorded fact:/i.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned} Recorded fact: ${fact}`.trim();
}

function stripScreenshotRecordedFact(text: string): string {
  return text.replace(/\s*Recorded fact:\s*Screenshot stored at \S+\.?/gi, '').trim();
}

function scenarioWasExecuted(input: { title: string; assumptions?: string[] }): boolean {
  return (
    input.title.startsWith('Suggested scenario:') &&
    (input.assumptions ?? []).some(
      (item) => item === 'execution: executed' || item === 'execution: inconclusive',
    )
  );
}

function suggestedFixText(
  input: {
    suggestedFix?: string | null;
    classification: string;
    title: string;
    assumptions?: string[];
  },
  checkId: string,
  recorded: string,
  source: 'standard' | 'ai',
): string {
  const stored = input.suggestedFix?.replace(/^Suggestion:\s*/i, '').trim() ?? '';
  if (source === 'ai' && stored.length > 0) {
    return asSentence(stored);
  }
  if (input.classification === 'untested_area') {
    if (scenarioWasExecuted(input)) {
      return 'Review the executed scenario result. Keep it informational unless a confirmed finding was stored.';
    }
    return 'Make the untested target reachable, then re-scan. Treat the area as unverified until then.';
  }

  const specific = specificFixFromEvidence(checkId, recorded);
  if (specific && (stored.length === 0 || isGenericStoredFix(stored))) {
    return specific;
  }
  if (stored.length > 0) {
    return asSentence(stored);
  }
  if (checkId.startsWith('a11y.')) {
    return 'Correct the recorded accessibility violation on the affected element, then re-scan.';
  }
  if (checkId.startsWith('sec.')) {
    return 'Correct the recorded security configuration finding without disabling unrelated protections, then re-scan.';
  }
  if (recorded.length > 0) {
    return `Investigate the recorded failure and correct the behaviour described in the evidence, then re-scan.`;
  }
  return 'Review the stored evidence for this problem, correct the recorded failure, then re-scan.';
}

function specificFixFromEvidence(checkId: string, recorded: string): string | null {
  if (recorded.length === 0) {
    return null;
  }
  if (checkId === 'console.error' && /content security policy|\bcsp\b/i.test(recorded)) {
    return 'Remove the blocked inline style or script, or serve it with the recorded CSP nonce or hash. Do not weaken CSP unless that is an intentional, reviewed change.';
  }
  if (checkId === 'console.error') {
    return `Fix the recorded console error: ${clipRecorded(recorded)}. Then re-scan.`;
  }
  if (
    checkId.startsWith('api.') ||
    checkId.startsWith('flow.') ||
    checkId === 'network.request_failed'
  ) {
    return `Investigate the recorded request or workflow failure (${clipRecorded(recorded)}) and correct that behaviour, then re-scan.`;
  }
  return `Investigate the recorded failure (${clipRecorded(recorded)}) and correct that behaviour, then re-scan.`;
}

function isGenericStoredFix(stored: string): boolean {
  return GENERIC_STORED_FIXES.has(stored.replace(/\.$/, '').trim().toLowerCase());
}

function clipRecorded(recorded: string): string {
  const compact = recorded.replace(/\s+/g, ' ').trim();
  return compact.length <= 180 ? compact : `${compact.slice(0, 177)}...`;
}

function asSentence(value: string): string {
  const text = value.trim();
  if (text.length === 0) {
    return text;
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function codeExampleFor(checkId: string, recorded: string): string | null {
  if (
    checkId === 'a11y.image-alt' ||
    /image-alt|alternative text/i.test(`${checkId} ${recorded}`)
  ) {
    return '<img src="photo.jpg" alt="Describe the image">';
  }
  if (checkId.includes('label') || /form.*label|missing.*label/i.test(`${checkId} ${recorded}`)) {
    return '<label for="email">Email</label>\n<input id="email" name="email">';
  }
  if (checkId === 'console.error' && /inline style/i.test(recorded)) {
    return '/* Prefer a stylesheet class over an inline style attribute. */\n.banner { display: block; }';
  }
  if (checkId.startsWith('sec.headers.csp')) {
    return "Content-Security-Policy: default-src 'self'";
  }
  return null;
}

function verificationText(affectedUrl: string | null, checkId: string): string {
  const open = affectedUrl ? `Open ${affectedUrl} and ` : '';
  if (checkId === 'console.error' || checkId === 'page.error') {
    return `${open}confirm the recorded console or page error no longer appears, then re-scan.`;
  }
  if (
    checkId.startsWith('api.') ||
    checkId.startsWith('flow.') ||
    checkId === 'network.request_failed'
  ) {
    return `${open}repeat the recorded request or action and confirm it succeeds, then re-scan.`;
  }
  return `${open}repeat the recorded steps and confirm the problem no longer appears, then re-scan.`;
}
