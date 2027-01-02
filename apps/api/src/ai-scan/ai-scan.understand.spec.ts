import { suggestScenarios } from './ai-scan.scenarios.js';
import { understandWebsite } from './ai-scan.understand.js';
import type { AiObservation } from './ai-scan.types.js';

const observation: AiObservation = {
  url: 'http://localhost/shop',
  title: 'Shop',
  headings: ['Catalog'],
  visibleText: 'Search products and open the cart.',
  elements: [
    {
      id: 'el-0',
      tag: 'input',
      role: 'textbox',
      name: 'Search',
      type: 'search',
      href: null,
      required: false,
      unsafe: false,
    },
    {
      id: 'el-1',
      tag: 'a',
      role: 'link',
      name: 'Cart',
      type: null,
      href: 'http://localhost/cart',
      required: false,
      unsafe: false,
    },
    {
      id: 'el-2',
      tag: 'a',
      role: 'link',
      name: 'Account',
      type: null,
      href: 'http://localhost/account',
      required: false,
      unsafe: false,
    },
  ],
  forms: [{ name: 'Search', fields: ['Search'] }],
  dialogs: [],
  alerts: [],
  selectedTabs: [],
  consoleErrors: [],
  network: [],
  lastAction: null,
};

describe('AI website understanding', () => {
  it('builds journeys only from observed content', () => {
    const understanding = understandWebsite(observation);
    expect(understanding.purpose).toBe('Catalog');
    expect(understanding.journeys.some((item) => /search or filter/i.test(item))).toBe(true);
    expect(understanding.journeys.some((item) => /cart/i.test(item))).toBe(true);
  });

  it('labels extra checks as suggested scenarios', () => {
    const scenarios = suggestScenarios(observation, understandWebsite(observation));
    expect(scenarios.length).toBeGreaterThan(0);
    expect(scenarios.every((item) => item.title.startsWith('Suggested scenario:'))).toBe(true);
  });
});
