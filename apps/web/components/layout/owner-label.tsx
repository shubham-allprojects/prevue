import { apiGet } from '@/lib/api';
import { OwnerLabelClient } from '@/components/layout/owner-label-client';

type OwnerResponse = {
  name: string;
  label: string;
};

async function loadOwner(): Promise<OwnerResponse | null> {
  try {
    return await apiGet<OwnerResponse>('/owner');
  } catch {
    return null;
  }
}

export async function OwnerLabel() {
  const owner = await loadOwner();
  if (owner === null) {
    return <OwnerLabelClient />;
  }

  return <span>{owner.label}</span>;
}
