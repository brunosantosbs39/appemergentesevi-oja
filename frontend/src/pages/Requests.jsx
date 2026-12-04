import { useEffect, useState } from "react";
import { CalendarDays, ClipboardList, History } from "lucide-react";
import { RequestsSkeleton } from "@/components/common/LoadingSkeletons";
import { useMe } from "@/context/MeContext";
import { useMyRequests } from "@/components/requests/useMyRequests";
import { RequestList } from "@/components/requests/ClientRequests";
import { ReviewDialog } from "@/components/requests/ReviewDialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/Misc";

const startsAt = r => r.service_start_at ? new Date(r.service_start_at).getTime() : r.service_date && r.service_time ? new Date(r.service_date + "T" + r.service_time).getTime() : Infinity;
const dateTitle = r => Number.isFinite(startsAt(r)) ? new Date(startsAt(r)).toLocaleDateString("pt-BR", { weekday:"long", day:"2-digit", month:"long" }) : "Sem data";

export default function Requests() {
  const { me } = useMe();
  const { items, error, reload, update, markReviewed, hasMore, loadMore, loadingMore } = useMyRequests();
  const [tab, setTab] = useState("agenda");
  const [review, setReview] = useState(null);
  const mine = items?.filter(r => r.client_id === me.user_id || r.professional_id === me.user_id || r.my_application || r.target_pro_id === me.user_id) ?? null;
  const agenda = mine?.filter(r => !r.staffing_version && r.professional_id && ["aceito","em_andamento"].includes(r.status)).sort((a,b) => startsAt(a) - startsAt(b)) ?? null;
  const pending = mine?.filter(r => !r.parent_request_id && !["concluido","cancelado"].includes(r.status) && !(r.status === "pendente" && r.is_expired) && !(r.professional_id && ["aceito","em_andamento"].includes(r.status))) ?? null;
  const history = mine?.filter(r => ["concluido","cancelado"].includes(r.status) || (r.is_expired && ["pendente","preenchido"].includes(r.status) && !r.parent_request_id)) ?? null;
  // Only actionable items count: candidates awaiting the owner's decision or direct invitations for this professional.
  const attentionCount = pending?.reduce((total, r) => {
    const open = r.status === "pendente" && !r.is_expired;
    if (!open) return total;
    if (r.client_id === me.user_id) {
      return total + (r.applications || []).filter(a => a.status === "pending").length;
    }
    return total + (r.direct_invitation && r.target_pro_id === me.user_id ? 1 : 0);
  }, 0) ?? 0;
  useEffect(() => {
    if (review) return;
    const next = items?.find(r => r.status === "concluido" && r.check_out_at && (r.client_id === me.user_id ? !r.client_reviewed : r.professional_id === me.user_id && !r.pro_reviewed) && !sessionStorage.getItem("review-prompt:" + me.user_id + ":" + r.id));
    if (next) {
      sessionStorage.setItem("review-prompt:" + me.user_id + ":" + next.id, "1");
      setReview(next);
    }
  }, [items, me.user_id, review]);
  const actions = { me, onUpdated: r => { update(r); reload(); }, onReview: setReview };
  const grouped = [];
  for (const r of agenda || []) {
    const label = dateTitle(r);
    const last = grouped[grouped.length - 1];
    if (last && last.label === label) last.items.push(r);
    else grouped.push({ label, items:[r] });
  }
  return <section className="motion-page space-y-5" data-testid="requests-agenda-page">
    <header><p className="text-xs uppercase tracking-widest text-muted-foreground">Meus serviços</p><h1 className="font-heading text-2xl font-bold">Pedidos e agenda</h1></header>
    <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Acompanhar pedidos">
      {[{id:"agenda",label:"Agenda",icon:CalendarDays},{id:"pedidos",label:"Pedidos",icon:ClipboardList},{id:"historico",label:"Histórico",icon:History}].map(({id,label,icon:Icon}) =>
        <Button key={id} type="button" role="tab" aria-selected={tab===id} aria-controls={"panel-"+id} onClick={()=>setTab(id)} variant={tab===id?"default":"outline"} className="motion-tap relative min-h-12 gap-1 rounded-lg px-1 text-xs sm:text-sm">
          <Icon className="h-4 w-4 shrink-0" />{label}
          {id === "pedidos" && attentionCount > 0 && <span data-testid="requests-attention-badge" aria-label={`${attentionCount} candidaturas ou convites aguardando ação`} className="pointer-events-none absolute -right-1 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-background bg-red-600 px-1 text-[10px] font-bold leading-none text-white">{attentionCount > 9 ? "9+" : attentionCount}</span>}
        </Button>)}
    </div>
    {error && <div role="alert" className="space-y-2 border border-border p-3 text-sm">Não foi possível atualizar os pedidos. <Button variant="outline" size="sm" onClick={reload}>Tentar novamente</Button></div>}
    <div id={"panel-"+tab} role="tabpanel">
      {tab==="agenda" && <>
        <p className="mb-4 text-sm text-muted-foreground">Serviços confirmados em ordem de data. O profissional recebe lembretes antes do horário.</p>
        {items===null && <RequestsSkeleton />}
        {items!==null && !agenda.length && <EmptyState icon={CalendarDays} title="Nenhum serviço agendado" text="Um serviço aparece aqui automaticamente depois da contratação." />}
        {grouped.map(group=><div key={group.label} className="mb-6 space-y-3">
          <h2 className="border-b border-border pb-2 text-sm font-bold capitalize">{group.label}</h2>
          <RequestList items={group.items} {...actions} />
        </div>)}
      </>}
      {tab==="pedidos" && (items===null ? <RequestsSkeleton /> : <RequestList items={pending} {...actions} empty={<EmptyState icon={ClipboardList} title="Nenhum pedido pendente" text="Aqui ficam suas publicações, candidaturas e pedidos recebidos." />} />)}
      {tab==="historico" && (items===null ? <RequestsSkeleton /> : <RequestList items={history} {...actions} empty={<EmptyState icon={History} title="Sem histórico" text="Serviços encerrados e vagas expiradas aparecerão aqui." />} />)}
    </div>
    {hasMore && <Button variant="outline" disabled={loadingMore} onClick={()=>loadMore().catch(()=>{})}>{loadingMore?"Carregando...":"Carregar mais pedidos"}</Button>}
    <ReviewDialog key={review?.id} request={review} onClose={()=>setReview(null)} onDone={id=>markReviewed(id,review.client_id===me.user_id?"client_reviewed":"pro_reviewed")} />
  </section>;
}
