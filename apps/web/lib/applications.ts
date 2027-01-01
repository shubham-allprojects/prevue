import { apiGet, apiSend } from '@/lib/api';
import { isApplication, isApplicationPage } from '@/lib/api-guards';
import type { Application } from '@/lib/api-types';
import { applicationNameFromUrl, urlsMatch } from '@/lib/scan-url';

const APPLICATION_PAGE_SIZE = 100;

export async function findOrCreateApplication(url: string): Promise<Application> {
  const existing = await findApplication(url);
  if (existing) {
    return existing;
  }

  try {
    return await apiSend('/applications', 'POST', isApplication, {
      name: applicationNameFromUrl(url),
      baseUrl: url,
    });
  } catch (error) {
    const created = await findApplication(url);
    if (created) {
      return created;
    }
    throw error;
  }
}

async function findApplication(url: string): Promise<Application | undefined> {
  let page = 1;
  for (;;) {
    const result = await apiGet(
      `/applications?page=${page}&limit=${APPLICATION_PAGE_SIZE}`,
      isApplicationPage,
    );
    const match = result.items.find((application) => urlsMatch(application.baseUrl, url));
    if (match) {
      return match;
    }
    if (page * result.limit >= result.total || result.items.length === 0) {
      return undefined;
    }
    page += 1;
  }
}
