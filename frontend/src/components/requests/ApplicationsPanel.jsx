import { brl, catOf } from "@/lib/constants";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Stars } from "@/components/common/StarRating";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { errMsg, useApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ContactButton } from "@/components/chat/ContactButton";

export const applicationLabel = (status) => ({ pending: "Aguardando aceite do contratante", approved: "Candidatura aprovada", declined: "Candidatura recusada", not_selected: "Vaga encerrada ou outro profissional selecionado", withdrawn: "Você desistiu deste serviço" }[status] || status);
export const ApplicationsPanel = ({ request, onUpdated }) => {
  const api = useApi();
  const [busy, setBusy] = useState(null);
  const decide = async (professionalId, status) => {
    if (busy) return;
    setBusy(professionalId);
    try {
      const { data } = await api.post(`/requests/${request.id}/applications/${professionalId}`, { status });
      onUpdated(data);
      toast.success(status === "approved" ? "Candidatura aprovada. Check-in liberado para este profissional." : "Candidatura recusada");
    } catch (err) { toast.error(errMsg(err)); } finally { setBusy(null); }
  };
  if (request.direct_invitation) return request.status === "pendente" ? <p>Aguardando o aceite do profissional.</p> : null;
  if (!request.applications?.length) return <p className="text-sm text-muted-foreground">Nenhuma candidatura recebida ainda. Mais de um profissional pode se candidatar à mesma vaga.</p>;
  const vacancyFull = request.status === "preenchido" || (request.staffing_version && Number(request.filled_slots || 0) >= Number(request.worker_count || 1));
  const awaiting = request.applications.filter(a => a.status === "pending");
  const candidates = [...request.applications].sort((a, b) => {
    if (a.status === "pending" && b.status !== "pending") return -1;
    if (a.status !== "pending" && b.status === "pending") return 1;
    return (a.applied_at || "").localeCompare(b.applied_at || "");
  });
  return <section className="w-full space-y-3 border-t border-border pt-4" aria-label="Candidaturas recebidas">
    <h4 className="font-bold">Candidaturas ({request.applications.length})</h4>
    {request.status === "pendente" && awaiting.length > 0 && <p className="text-xs text-muted-foreground" data-testid="applications-choice-hint">{awaiting.length} {awaiting.length === 1 ? "profissional aguardando" : "profissionais aguardando"} sua escolha. Compare os perfis e aprove quem preferir; candidatar-se não garante a vaga.</p>}
    {candidates.map((a) => <div key={a.professional_id} className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex w-24 shrink-0 flex-col items-center gap-1.5">
          <Link to={`/perfil/${a.professional_id}`} aria-label={`Ver foto e perfil de ${a.professional?.name || "candidato"}`} className="rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
            <UserAvatar user={a.professional || { user_id: a.professional_id, name: "Candidato" }} className="h-12 w-12" />
          </Link>
          <span data-testid="candidate-rating" className="flex w-full flex-col items-center gap-0.5" aria-label={a.professional?.rating_count > 0 ? `Avaliação média de ${Number(a.professional.rating_avg || 0).toFixed(1).replace(".", ",")} de 5 estrelas, em ${a.professional.rating_count} avaliações` : "Ainda não possui avaliações"}>
            <Stars value={a.professional?.rating_count > 0 ? a.professional?.rating_avg : 0} size={15} />
            <span className="text-[10px] leading-4 text-muted-foreground">{a.professional?.rating_count > 0 ? `(${a.professional.rating_count})` : "0 avaliações"}</span>
          </span>
        </div>
        <Link to={`/perfil/${a.professional_id}`} className="min-w-0 flex-1 pt-1 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" aria-label={`Ver perfil de ${a.professional?.name || "candidato"}`}>
          <p className="break-words text-sm font-semibold text-foreground">{a.professional?.name || "Ver perfil do candidato"}</p>
          <p className="mt-1 text-xs text-muted-foreground">{a.professional?.headline || (a.professional?.categories?.[0] ? catOf(a.professional.categories[0]).label : "Ver perfil profissional")}</p>
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">{applicationLabel(a.status)}</p>
      <p className="text-sm">{a.negotiated_budget != null ? `Valor negociado: ${brl(a.negotiated_budget)}` : `Valor anunciado: ${brl(request.budget)}`}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2 sm:col-span-1">
          {vacancyFull ? <span className="flex min-h-11 items-center justify-center rounded-lg border border-border bg-muted px-2 text-xs text-muted-foreground" aria-label="Contato encerrado para esta vaga">Contato encerrado</span> : <ContactButton userId={a.professional_id} requestId={request.id} label="Conversar" className="min-h-11 w-full min-w-0 rounded-lg px-3 text-sm" />}
        </div>
        {!vacancyFull && request.status === "pendente" && !request.is_expired && a.status === "pending" && <>
          <Button type="button" disabled={!!busy} onClick={() => decide(a.professional_id, "approved")} className="min-h-11 min-w-0 rounded-lg px-3 text-sm">{busy === a.professional_id && <Loader2 className="h-4 w-4 animate-spin" />}Aprovar</Button>
          <Button type="button" variant="outline" disabled={!!busy} onClick={() => decide(a.professional_id, "declined")} className="min-h-11 min-w-0 rounded-lg px-3 text-sm">Recusar</Button>
        </>}
      </div>
    </div>)}
  </section>;
};
