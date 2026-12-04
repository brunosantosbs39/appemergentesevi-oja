import { Skeleton } from "@/components/ui/skeleton";

// Placeholders mirror the dimensions of actual content to avoid layout shifts.
export function FeedSkeleton({ count = 3 }) {
  return <div role="status" aria-label="Carregando publicações" className="space-y-4" data-testid="feed-skeleton">
    <span className="sr-only">Carregando publicações…</span>
    {Array.from({ length: count }, (_, i) => <div key={i} aria-hidden="true" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-3"><Skeleton className="h-11 w-11 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-32 max-w-full" /><Skeleton className="h-4 w-44 max-w-[75%]" /></div></div>
      <Skeleton className="h-5 w-3/4" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-5 w-28" /><Skeleton className="h-3 w-3/4" />
    </div>)}
  </div>;
}

export function RequestsSkeleton() {
  return <div role="status" aria-label="Carregando pedidos" data-testid="requests-skeleton">
    <span className="sr-only">Carregando pedidos…</span>
    <FeedSkeleton count={2} />
  </div>;
}

export function WalletSkeleton() {
  return <div role="status" aria-label="Carregando carteira" className="space-y-4" data-testid="wallet-skeleton">
    <span className="sr-only">Carregando carteira…</span>
    <div aria-hidden="true" className="space-y-2"><Skeleton className="h-3 w-28" /><Skeleton className="h-7 w-36" /></div>
    <div aria-hidden="true" className="space-y-3 rounded-xl border border-border bg-card p-4"><Skeleton className="h-4 w-28" /><Skeleton className="h-9 w-44" /></div>
    <div aria-hidden="true" className="grid grid-cols-3 gap-2">{Array.from({length: 3}, (_,i) => <Skeleton key={i} className="h-11 rounded-lg" />)}</div>
    <div aria-hidden="true" className="space-y-4 rounded-xl border border-border bg-card p-4"><Skeleton className="h-5 w-52 max-w-full" /><Skeleton className="h-3 w-24" /><Skeleton className="h-11 w-full rounded-lg" /><Skeleton className="h-3 w-32" /><Skeleton className="h-11 w-full rounded-lg" /><Skeleton className="h-11 w-40 max-w-full rounded-lg" /></div>
  </div>;
}

export function MapSkeleton() {
  return <div role="status" aria-label="Carregando mapa" className="space-y-3" data-testid="map-skeleton">
    <span className="sr-only">Carregando mapa…</span>
    <Skeleton aria-hidden="true" className="h-[65svh] min-h-[390px] w-full rounded-xl" />
    {Array.from({length:2}, (_,i) => <div aria-hidden="true" key={i} className="flex items-center gap-3 rounded-lg border border-border p-3"><Skeleton className="h-11 w-11 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /></div></div>)}
  </div>;
}

export function ConversationsSkeleton() {
  return <div role="status" aria-label="Carregando conversas" data-testid="conversations-skeleton">
    <span className="sr-only">Carregando conversas…</span>
    {Array.from({length:4}, (_,i) => <div key={i} aria-hidden="true" className="flex min-h-[86px] items-center gap-3 px-4 py-3"><Skeleton className="h-12 w-12 shrink-0 rounded-full" /><div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-5/6" /></div><Skeleton className="h-3 w-9" /></div>)}
  </div>;
}
