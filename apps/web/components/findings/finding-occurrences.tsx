'use client';

import { useState } from 'react';
import type { Finding } from '@/lib/api-types';
import { displayFindingText, displayFindingTitle } from '@/lib/finding-display';
import { safeHttpUrl } from '@/lib/scan-url';
import { Button } from '@/components/ui/button';

export function FindingOccurrences({ finding }: { finding: Finding }) {
  const occurrences = finding.occurrences ?? [];
  const urls = finding.affectedUrls ?? (finding.affectedUrl ? [finding.affectedUrl] : []);
  const count = finding.occurrenceCount ?? Math.max(occurrences.length, 1);
  const [open, setOpen] = useState(false);

  if (count <= 1 && urls.length <= 1) {
    return null;
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Occurrences</h3>
      <p className="text-sm text-muted-foreground">
        {count === 1 ? '1 occurrence' : `${count} occurrences`}
        {urls.length > 0 ? ` across ${urls.length === 1 ? '1 URL' : `${urls.length} URLs`}` : ''}
      </p>
      {urls.length > 0 ? (
        <ul className="space-y-1">
          {urls.map((url) => {
            const href = safeHttpUrl(url);
            return (
              <li key={url} className="break-all text-sm">
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
                    {url}
                  </a>
                ) : (
                  url
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {occurrences.length > 1 ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Hide occurrence details' : 'Show occurrence details'}
          </Button>
          {open ? (
            <ul className="mt-2 space-y-3">
              {occurrences.map((occurrence) => (
                <li key={occurrence.id} className="rounded-xl border border-border p-3">
                  <p className="text-sm font-medium">
                    {displayFindingTitle({
                      title: occurrence.title,
                      affectedUrl: occurrence.affectedUrl,
                    })}
                  </p>
                  {occurrence.affectedUrl ? (
                    <p className="mt-1 break-all text-sm text-muted-foreground">
                      {occurrence.affectedUrl}
                    </p>
                  ) : null}
                  <p className="mt-2 text-sm text-muted-foreground">
                    {displayFindingText(occurrence.actualBehavior, {
                      affectedUrl: occurrence.affectedUrl,
                    }) || 'No recorded observation was available for this occurrence.'}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
