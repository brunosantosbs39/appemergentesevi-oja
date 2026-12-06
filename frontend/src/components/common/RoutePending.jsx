import { Skeleton } from "@/components/ui/skeleton";

export default function RoutePending({ fullPage = false }) {
  return <div role="status" className={fullPage ? "mx-auto min-h-screen max-w-3xl space-y-4 px-4 py-12" : "mx-auto max-w-3xl space-y-4 py-4"}>
    <span className="sr-only">Carregando página…</span>
    <Skeleton aria-hidden="true" className="h-6 w-40 max-w-full motion-reduce:animate-none" />
    <Skeleton aria-hidden="true" className="h-20 w-full rounded-xl motion-reduce:animate-none" />
    <Skeleton aria-hidden="true" className="h-32 w-full rounded-xl motion-reduce:animate-none" />
  </div>;
}
