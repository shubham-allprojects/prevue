import type { AiObservation } from './ai-scan.types.js';
import type { WebsiteUnderstanding } from './ai-scan.understand.js';

export type SuggestedScenario = {
  title: string;
  steps: string[];
};

export function suggestScenarios(
  observation: AiObservation,
  understanding: WebsiteUnderstanding,
): SuggestedScenario[] {
  const scenarios: SuggestedScenario[] = [];
  if (observation.forms.length > 0) {
    scenarios.push({
      title: 'Suggested scenario: submit invalid data, correct it, then submit again',
      steps: [
        `Open ${observation.url}`,
        'Enter an invalid value in a visible form field',
        'Submit and confirm the form rejects the value',
        'Correct the value and submit again',
      ],
    });
  }
  if (observation.elements.some((element) => /search|filter/i.test(element.name))) {
    scenarios.push({
      title: 'Suggested scenario: combine search and filter, then open a result',
      steps: [
        `Open ${observation.url}`,
        'Apply a search term',
        'Apply a second filter',
        'Open a remaining result and confirm it matches both constraints',
      ],
    });
  }
  if (understanding.navigation.length > 1) {
    scenarios.push({
      title: 'Suggested scenario: change state, leave the page, then return',
      steps: [
        `Open ${observation.url}`,
        'Change a visible control or form value',
        `Open ${understanding.navigation[0]}`,
        'Go back and confirm the earlier state is still consistent',
      ],
    });
  }
  if (observation.consoleErrors.length > 0 || observation.network.some((item) => item.failed)) {
    scenarios.push({
      title: 'Suggested scenario: recover from the recorded error state',
      steps: [
        `Open ${observation.url}`,
        'Repeat the action that produced the recorded error',
        'Confirm whether the page explains the failure and can recover',
      ],
    });
  }
  return scenarios.slice(0, 4);
}
