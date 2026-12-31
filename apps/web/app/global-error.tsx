'use client';

import { useEffect } from 'react';
import './globals.css';

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error('Prevue application error', {
      message: error.message,
      digest: error.digest,
      stack: error.stack,
    });
  }, [error]);

  return (
    <html lang="en">
      <body className="bg-background text-foreground antialiased">
        <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col justify-center px-5 py-8">
          <h1 className="text-xl font-semibold tracking-tight">Prevue could not load</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The application hit an unexpected error. Try again, or reload the page.
          </p>
          <button
            type="button"
            className="mt-4 w-fit rounded-lg border border-border px-3 py-2 text-sm"
            onClick={() => retry()}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
