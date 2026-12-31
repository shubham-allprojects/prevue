import { Button } from '@/components/ui/button';

export default function Home() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-6">
      <section className="w-full max-w-xl space-y-6">
        <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">Prevue</p>
        <div className="space-y-3">
          <h1 className="text-4xl font-semibold tracking-tight text-foreground">
            Project foundation is ready
          </h1>
          <p className="text-base leading-7 text-muted-foreground">
            The Next.js frontend and NestJS API are running as independent applications in this
            monorepo.
          </p>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg border border-border p-4">
            <dt className="text-muted-foreground">Frontend</dt>
            <dd className="mt-1 font-medium">http://localhost:3100</dd>
          </div>
          <div className="rounded-lg border border-border p-4">
            <dt className="text-muted-foreground">API health</dt>
            <dd className="mt-1 font-medium">{apiUrl}/health</dd>
          </div>
        </dl>
        <Button>Foundation verified</Button>
      </section>
    </main>
  );
}
