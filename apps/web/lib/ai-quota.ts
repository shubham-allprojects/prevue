export function isAiQuotaFailure(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  return /openai_quota|credit balance|usage limit has been reached|insufficient_quota/i.test(value);
}
