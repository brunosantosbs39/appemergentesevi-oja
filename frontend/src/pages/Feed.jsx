import { RequestCard } from "@/components/requests/RequestCard";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ImagePlus, RefreshCw, Wallet } from "lucide-react";
import { FeedSkeleton } from "@/components/common/LoadingSkeletons";
import { useApi } from "@/lib/api";
import { canAutomaticallyRefreshFeed, feedRefreshInterval, hasFeedHistory } from "@/lib/feedRefresh.mjs";
import { useMe } from "@/context/MeContext";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/Misc";
import { CategoryChips } from "@/components/common/CategoryChips";
import { PostCard } from "@/components/feed/PostCard";
import { CreatePostDialog } from "@/components/feed/CreatePostDialog";
import { CreateRequestDialog } from "@/components/requests/CreateRequestDialog";

export default function Feed() {
  const api = useApi();
  const { me } = useMe();
  const [cat, setCat] = useState("todos");
  const [open, setOpen] = useState(false);
  const [hire, setHire] = useState(null);
  const balance = useQuery({queryKey:["wallet-balance",me.user_id],queryFn:async ()=>(await api.get("/wallet/balance")).data,refetchInterval:15000});
  const cents = balance.data?.available_cents;
  const formattedBalance = Number.isInteger(cents) ? (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}) : null;
  const timeline = useInfiniteQuery({
    queryKey: ["regional-feed", me.user_id, me.lat, me.lng, cat],
    initialPageParam: null,
    queryFn: async ({pageParam, signal}) => (await api.get("/feed/regional", {signal, params:{
      category:cat === "todos" ? undefined : cat, before:pageParam || undefined
    }})).data,
    getNextPageParam: page => page.next_cursor || undefined,
    refetchInterval: feedRefreshInterval,
    refetchOnMount: canAutomaticallyRefreshFeed,
    refetchOnReconnect: canAutomaticallyRefreshFeed
  });
  const items = useMemo(() => timeline.data?.pages.flatMap(page => page.items) ?? [], [timeline.data]);
  const refresh = () => timeline.refetch({ cancelRefetch: false });
  return (
    <div className="motion-page mx-auto w-full max-w-3xl">
      <section className="min-w-0">
        <h1 className="sr-only">Feed</h1>
        <Link to="/carteira" data-testid="feed-wallet-balance" className="motion-tap mb-4 flex min-h-20 items-center gap-3 rounded-2xl border border-primary/20 bg-primary/15 p-4 text-foreground transition-colors hover:bg-primary/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          <Wallet className="h-7 w-7 shrink-0" aria-hidden="true" />
          <span className="flex flex-col"><span className="text-sm font-medium">Saldo da carteira</span><strong className="text-xl">{formattedBalance ?? (balance.isError ? "Consultar saldo" : <span className="inline-block h-5 w-24 animate-pulse rounded bg-primary/15 align-middle" aria-label="Carregando saldo" />)}</strong></span>
        </Link>
        <CategoryChips searchOnly animatedPrompt value={cat} onChange={setCat} testid="feed-category-chip" />
        <div className="mt-3 hidden justify-end lg:flex">
          <Button onClick={() => setOpen(true)} className="min-h-11 rounded-xl" data-testid="create-post-trigger-button">
            <ImagePlus className="h-4 w-4" /> Nova postagem
          </Button>
        </div>
        <div data-testid="instagram-feed-container" className="mt-6 space-y-6">
          {hasFeedHistory(timeline.data) && !timeline.isError && (
            <Button variant="outline" disabled={timeline.isFetching} onClick={refresh}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {timeline.isRefetching ? "Atualizando…" : "Atualizar publicações"}
            </Button>
          )}
          {timeline.isLoading && !items.length && <FeedSkeleton />}
          {timeline.isError && <div role="alert" className="space-y-3 border border-border p-4"><p>Não foi possível atualizar o feed.{items.length > 0 && " As publicações anteriores continuam visíveis."}</p><Button variant="outline" disabled={timeline.isFetching} onClick={refresh}>{timeline.isFetching ? "Tentando novamente…" : "Tentar novamente"}</Button></div>}
          {timeline.isSuccess && !items.length && <EmptyState icon={ImagePlus} title="Nenhuma publicação ou vaga por aqui" text={timeline.data.pages[0].needs_location ? "Informe sua localização para encontrar oportunidades próximas." : "Tente outra categoria ou volte mais tarde."} action={timeline.data.pages[0].needs_location ? <Button asChild variant="outline"><Link to="/perfil/me">Atualizar localização</Link></Button> : cat !== "todos" ? <Button variant="outline" onClick={()=>setCat("todos")}>Limpar filtro</Button> : <Button variant="outline" onClick={()=>setOpen(true)}>Criar publicação</Button>} />}
          {items.map(({type,item}) => type === "request"
            ? <RequestCard key={"vaga-"+item.id} request={item} me={me} showWorkflowDetails={false} />
            : <PostCard key={"post-"+item.id} post={item} onHire={setHire} onDeleted={() => timeline.refetch()} />)}
          {timeline.isFetchingNextPage && <FeedSkeleton count={1} />}
          {timeline.hasNextPage && <Button variant="outline" disabled={timeline.isFetching} onClick={() => timeline.fetchNextPage({ cancelRefetch: false })}>{timeline.isFetchingNextPage ? "Carregando…" : "Carregar anteriores"}</Button>}
        </div>
      </section>
      <CreatePostDialog open={open} onOpenChange={setOpen} onCreated={() => timeline.refetch()} />
      <CreateRequestDialog open={!!hire} onOpenChange={(o) => !o && setHire(null)} targetPro={hire} />
    </div>
  );
}
