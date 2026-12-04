import { ProposalDialog } from "@/components/chat/ProposalDialog";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { errMsg, useApi } from "@/lib/api";
import { brl } from "@/lib/constants";
import { useMe } from "@/context/MeContext";
import { Button } from "@/components/ui/button";

export const ApplyButton = ({ request, onApplied }) => {
  const { me } = useMe();
  const api = useApi();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const [proposalChat, setProposalChat] = useState(null);
  const vacancyFull = request.status === "preenchido" || (request.staffing_version && Number(request.filled_slots || 0) >= Number(request.worker_count || 1));
  if (request.client_id === me.user_id || vacancyFull || request.status !== "pendente" || request.is_expired || request.expires_at && new Date(request.expires_at) <= new Date()) return null;
  const direct = request.direct_invitation && request.target_pro_id === me.user_id;
  const apply = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/requests/${request.id}/${direct ? "direct-accept" : "apply"}`);
      setApplied(true); onApplied?.(data.request);
      toast.success(direct ? "Pedido aceito." : "Candidatura enviada pelo valor anunciado. Aguarde aprovação do contratante.");
      navigate(`/chat/${data.conversation_id}`);
    } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
  };
  const openProposal = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post("/conversations", { user_id: request.client_id, request_id: request.id });
      setProposalChat(data.id);
    } catch (err) { toast.error(errMsg(err)); } finally { setBusy(false); }
  };
  return <>{!direct && !applied && !request.my_application && <>
    <Button type="button" variant="outline" disabled={busy} onClick={openProposal} className="mt-3 w-full">Fazer contraproposta</Button>
    {proposalChat && <ProposalDialog open conversationId={proposalChat} onOpenChange={() => setProposalChat(null)} onSent={() => { toast.success("Contraproposta enviada."); navigate("/chat/" + proposalChat); }} />}
  </>}<Button type="button" disabled={busy || applied || !!request.my_application} onClick={apply} className="mt-3 h-auto min-h-11 w-full whitespace-normal" data-testid="vacancy-apply-button">
    {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
    {direct ? (applied ? "Pedido aceito" : "Aceitar pedido por " + brl(request.budget)) : applied || request.my_application ? "Candidatura enviada" : `Candidatar-se${request.budget != null ? ` por ${brl(request.budget)}` : " à vaga"}`}
  </Button></>;
};
