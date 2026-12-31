'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MainContent } from '@/components/layout/main-content';
import { PageHeader } from '@/components/layout/page-header';
import { QueryState } from '@/components/resources/query-state';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiGet, apiSend } from '@/lib/api';
import type { Application, ScanDetails } from '@/lib/api-types';

export default function NewScanPage() {
  const router = useRouter();
  const [applicationId, setApplicationId] = useState<string>('');
  const applicationsQuery = useQuery({
    queryKey: ['applications'],
    queryFn: () => apiGet<Application[]>('/applications'),
  });
  const createScan = useMutation({
    mutationFn: (id: string) => apiSend<ScanDetails>('/scans', 'POST', { applicationId: id }),
    onSuccess: (scan) => {
      router.push(`/scans/${scan.id}`);
    },
  });

  return (
    <MainContent>
      <PageHeader title="New Scan" description="Start a scan for a registered application." />
      <QueryState
        isPending={applicationsQuery.isPending}
        isError={applicationsQuery.isError}
        error={applicationsQuery.error}
        isEmpty={(applicationsQuery.data?.length ?? 0) === 0}
        emptyTitle="No applications"
        emptyDescription="Register an application before starting a scan."
        onRetry={() => void applicationsQuery.refetch()}
      >
        <form
          className="max-w-md space-y-4 rounded-xl border border-border bg-surface p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (applicationId) {
              createScan.mutate(applicationId);
            }
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="scan-application">Application</Label>
            <Select
              value={applicationId || null}
              onValueChange={(value) => {
                if (typeof value === 'string') {
                  setApplicationId(value);
                }
              }}
            >
              <SelectTrigger id="scan-application" className="w-full">
                <SelectValue placeholder="Select an application" />
              </SelectTrigger>
              <SelectContent>
                {applicationsQuery.data?.map((application) => (
                  <SelectItem key={application.id} value={application.id}>
                    {application.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {createScan.isError ? (
            <p className="text-sm text-destructive">
              {createScan.error instanceof Error
                ? createScan.error.message
                : 'Unable to start the scan.'}
            </p>
          ) : null}
          <Button type="submit" disabled={!applicationId || createScan.isPending}>
            {createScan.isPending ? 'Starting…' : 'Start scan'}
          </Button>
        </form>
      </QueryState>
    </MainContent>
  );
}
