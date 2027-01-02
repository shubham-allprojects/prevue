import { buildPlannerPrompt } from './ai-scan.planner.js';

const SECRET = 'hunter2-Zx81-private';

describe('buildPlannerPrompt', () => {
  it('removes secrets from every field sent to OpenAI and keeps the useful context', () => {
    const prompt = buildPlannerPrompt({
      origin: 'http://localhost:4000',
      remainingInteractions: 5,
      remainingPages: 2,
      maxOutputTokens: 100,
      existingFindingTitles: [`Leaked password=${SECRET}`],
      recentActions: [`navigate:http://localhost:4000/a?token=${SECRET}`],
      observation: {
        url: `http://localhost:4000/orders?tab=open&access_token=${SECRET}`,
        title: `Orders token=${SECRET}`,
        headings: ['Orders', `password: ${SECRET}`],
        visibleText: `42 open orders {"password":"${SECRET}","region":"west"}`,
        elements: [
          {
            id: 'el-0',
            tag: 'a',
            role: 'link',
            name: 'Next page',
            type: null,
            href: `http://localhost:4000/next?page=2&api_key=${SECRET}`,
            required: false,
            unsafe: false,
          },
        ],
        forms: [{ name: 'Search', fields: ['Order number', `secret=${SECRET}`] }],
        dialogs: [],
        alerts: [],
        selectedTabs: [],
        consoleErrors: [`Request failed. Authorization: Bearer ${SECRET}`],
        network: [
          {
            method: 'GET',
            url: `http://localhost:4001/x?token=${SECRET}`,
            status: 500,
            failed: true,
          },
        ],
        lastAction: `Navigated to http://localhost:4000/a?token=${SECRET}`,
      },
    });

    expect(prompt).not.toContain(SECRET);
    const sent = JSON.parse(prompt) as {
      observation: {
        visibleText: string;
        elements: Array<{ id: string; href: string }>;
        network: unknown[];
      };
    };
    expect(sent.observation.visibleText).toContain('42 open orders');
    expect(sent.observation.visibleText).toContain('"region":"west"');
    expect(sent.observation.elements[0]?.id).toBe('el-0');
    expect(sent.observation.elements[0]?.href).toContain('page=2');
    expect(sent.observation.network[0]).toMatchObject({ status: 500, failed: true });
    expect(prompt).toContain('Request failed.');
  });
});
