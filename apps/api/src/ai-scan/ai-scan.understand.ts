import type { AiObservation } from './ai-scan.types.js';

export type WebsiteUnderstanding = {
  purpose: string;
  pages: string[];
  navigation: string[];
  forms: string[];
  journeys: string[];
};

export function understandWebsite(observation: AiObservation): WebsiteUnderstanding {
  const purpose =
    observation.headings[0] ||
    observation.title ||
    observation.visibleText.slice(0, 120) ||
    'The page purpose could not be determined from visible content.';
  const navigation = observation.elements
    .filter((element) => element.role === 'link' || element.tag === 'a')
    .map((element) => element.name)
    .filter((name) => name.length > 0)
    .slice(0, 8);
  const forms = observation.forms.map((form) => `${form.name}: ${form.fields.join(', ')}`);
  const journeys: string[] = [];
  if (observation.forms.length > 0) {
    journeys.push('Complete a visible form and verify the resulting state.');
  }
  if (observation.elements.some((element) => /search|filter/i.test(element.name))) {
    journeys.push('Search or filter, then open a matching result.');
  }
  if (navigation.length > 1) {
    journeys.push('Move between related pages and confirm the previous state remains available.');
  }
  if (observation.elements.some((element) => /cart|bag|basket/i.test(element.name))) {
    journeys.push('Select an item and inspect the cart state without purchasing.');
  }
  return {
    purpose,
    pages: [observation.url],
    navigation,
    forms,
    journeys,
  };
}

export function mergeUnderstanding(
  current: WebsiteUnderstanding,
  observation: AiObservation,
): WebsiteUnderstanding {
  const next = understandWebsite(observation);
  return {
    purpose: current.purpose || next.purpose,
    pages: [...new Set([...current.pages, observation.url])].slice(0, 8),
    navigation: [...new Set([...current.navigation, ...next.navigation])].slice(0, 10),
    forms: [...new Set([...current.forms, ...next.forms])].slice(0, 8),
    journeys: [...new Set([...current.journeys, ...next.journeys])].slice(0, 8),
  };
}
