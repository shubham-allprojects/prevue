import { apiGet, apiSend } from '@/lib/api';
import { isApplication, isApplicationList } from '@/lib/api-guards';
import type { Application } from '@/lib/api-types';
import { applicationNameFromUrl, urlsMatch } from '@/lib/scan-url';

export async function findOrCreateApplication(url: string): Promise<Application> {
  const applications = await apiGet('/applications', isApplicationList);
  const existing = applications.find((application) => urlsMatch(application.baseUrl, url));
  if (existing) {
    return existing;
  }

  try {
    return await apiSend('/applications', 'POST', isApplication, {
      name: applicationNameFromUrl(url),
      baseUrl: url,
    });
  } catch (error) {
    const refreshed = await apiGet('/applications', isApplicationList);
    const created = refreshed.find((application) => urlsMatch(application.baseUrl, url));
    if (created) {
      return created;
    }
    throw error;
  }
}
