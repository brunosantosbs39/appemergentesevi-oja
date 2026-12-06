import { ApplicationsPanel } from "@/components/requests/ApplicationsPanel";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Loader2, MessageCircle, Play, Star } from "lucide-react";
import { toast } from "sonner";
import { errMsg, useApi } from "@/lib/api";
import { useMe } from "@/context/MeContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const RequestActions = ({ request: r, onUpdated, onReview }) => {
  const api = useApi();
  const { me } = useMe();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(null);
  const [cancellation, setCancellation] = useState(null);
  const [reason, setReason] = useState("");
  const [codeStep, setCodeStep] = useState(null);
  const [enteredCode, setEnteredCode] = useState("");
  const [issuedCode, setIssuedCode] = useState(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("");
  const isClient = r.client_id === me.user_id;
  const isPro = r.professional_id === me.user_id;
  const otherId = isClient ? r.professional_id : r.client_id;
  const reviewed = isClient ? r.client_reviewed : r.pro_reviewed;
  const needsSchedule = r.availability_mode === "until_filled" && !!r.parent_request_id && r.status === "aceito" && !r.service_schedule_confirmed_at;
  const proposedSchedule = r.service_schedule_proposal;

  const run = async (status, label, code = null) => {
    if (busy) return;
    setBusy(status);
    try {
      const action = status === "em_andamento" ? "check-in" : status === "concluido" ? "check-out" : "status";
      const { data } = await api.post(`/requests/${r.id}/${action}`, action === "status" ? { status, reason: reason.trim(), ...(code ? { code } : {}) } : { code });
      onUpdated(data);
      toast.success(label);
      setCancellation(null);
      setReason("");
      setCodeStep(null);
      setEnteredCode("");
      setIssuedCode(null);

    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const requestCode = async (phase) => {
    if (busy) return;
    setBusy("issue");
    try {
      const { data } = await api.post(`/requests/${r.id}/attendance-code`, { phase });
      setIssuedCode({ phase, code: data.code });
    } catch (error) { toast.error(errMsg(error)); }
    finally { setBusy(null); }
  };
  const confirmCode = () => {
    if (!/^[0-9]{4}$/.test(enteredCode)) return toast.error("Informe os quatro números do código.");
    const start = codeStep === "inicio";
    run(start ? "em_andamento" : "concluido", start ? "Serviço iniciado" : "Serviço finalizado", enteredCode);
  };
  const confirm = async () => {
    if (busy) return;
    setBusy("confirm");
    try {
      const { data } = await api.post(`/requests/${r.id}/confirm-completion`, {});
      onUpdated(data);
      toast.success("Sua confirmação foi registrada. Nenhum pagamento foi movimentado.");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(null); }
  };
  const chat = async () => {
    try {
      const { data } = await api.post("/conversations", { user_id: otherId, request_id: r.id });
      navigate(`/chat/${data.id}`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const proposeSchedule = async () => {
    if (busy || !scheduleDate || !scheduleTime) return;
    setBusy("schedule");
    try {
      const date = new Date(scheduleDate + "T" + scheduleTime + ":00");
      if (date <= new Date()) { toast.error("Escolha uma data e horário futuros."); return; }
      const { data } = await api.post("/requests/" + r.id + "/schedule", {
        service_date: scheduleDate, service_time: scheduleTime,
        service_utc_offset_minutes: -date.getTimezoneOffset(),
      });
      onUpdated(data);
      setScheduleOpen(false);
      toast.success("Horário enviado para confirmação do profissional.");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(null); }
  };
  const confirmSchedule = async () => {
    if (busy) return;
    setBusy("schedule-confirm");
    try {
      const { data } = await api.post("/requests/" + r.id + "/schedule/confirm", {});
      onUpdated(data);
      toast.success("Horário confirmado. Check-in liberado.");
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(null); }
  };
  const spin = (s) => busy === s && <Loader2 className="h-4 w-4 animate-spin" />;

  return (
    <>
      <Dialog open={scheduleOpen} onOpenChange={open => { if (!busy) setScheduleOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agendar início do serviço</DialogTitle>
            <DialogDescription>Proponha uma data e hora ao profissional contratado. O check-in e os prazos de presença só serão ativados após ele confirmar.</DialogDescription>
          </DialogHeader>
          <label className="space-y-1 text-sm font-medium">Data do serviço
            <Input type="date" value={scheduleDate} onChange={e => setScheduleDate(e.target.value)} required data-testid="schedule-service-date" />
          </label>
          <label className="space-y-1 text-sm font-medium">Hora de início
            <Input type="time" value={scheduleTime} onChange={e => setScheduleTime(e.target.value)} required data-testid="schedule-service-time" />
          </label>
          <Button disabled={!!busy || !scheduleDate || !scheduleTime} onClick={proposeSchedule} data-testid="propose-service-schedule">
            {spin("schedule")} Enviar horário ao profissional
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={!!codeStep} onOpenChange={open => { if (!open && !busy) { setCodeStep(null); setEnteredCode(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{codeStep === "inicio" ? "Iniciar serviço" : "Finalizar serviço"}</DialogTitle>
            <DialogDescription>Peça ao contratante o código de 4 dígitos para confirmar esta etapa.</DialogDescription>
          </DialogHeader>
          <label htmlFor={`service-code-${r.id}`} className="text-sm font-medium">Código de confirmação</label>
          <Input id={`service-code-${r.id}`} inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{4}" maxLength={4} value={enteredCode}
            onChange={event => setEnteredCode(event.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="0000" className="text-center text-xl tracking-widest" />
          <Button type="button" disabled={!!busy || enteredCode.length !== 4} onClick={confirmCode}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Confirmar {codeStep === "inicio" ? "início" : "conclusão"}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={!!issuedCode} onOpenChange={open => { if (!open && !busy) setIssuedCode(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{issuedCode?.phase === "inicio" ? "Código para iniciar" : "Código para finalizar"}</DialogTitle>
            <DialogDescription>Informe este código ao profissional presencialmente. Ele é válido apenas para esta etapa do serviço.</DialogDescription>
          </DialogHeader>
          <p className="text-center text-3xl font-bold tracking-[0.35em]" data-testid="attendance-owner-code">{issuedCode?.code}</p>
          <p className="text-xs text-muted-foreground">O código anterior deixa de funcionar quando um novo é gerado.</p>
        </DialogContent>
      </Dialog>
      <Dialog open={!!cancellation} onOpenChange={(open) => { if (!open && !busy) setCancellation(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{cancellation === "pendente" ? "Desistir do serviço?" : "Cancelar pedido?"}</DialogTitle>
            <DialogDescription>
              {cancellation === "pendente" ? "Sua participação será encerrada e a posição ficará disponível novamente, respeitando a validade da vaga." : r.staffing_version || r.parent_request_id ? "A vaga será excluída da divulgação. Todos os compromissos ainda não iniciados dessa vaga serão cancelados e as reservas serão devolvidas. Não é possível excluir enquanto houver um serviço em andamento." : "O pedido será encerrado e não receberá novas candidaturas."}
              {r.payment_status === "reserved" && !r.check_in_at ? " O saldo reservado será devolvido à carteira do contratante." : ""}
            </DialogDescription>
          </DialogHeader>
          <label htmlFor={`cancel-reason-${r.id}`} className="text-sm font-medium">Motivo</label>
          <Textarea id={`cancel-reason-${r.id}`} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} disabled={!!busy} placeholder="Explique o motivo (mínimo de 5 caracteres)" />
          <p className="text-xs text-muted-foreground">O cancelamento justificado não registra falta nem gera bloqueio. O motivo ficará registrado para as partes envolvidas.</p>
          <Button variant="outline" disabled={!!busy} onClick={() => setCancellation(null)}>Manter serviço</Button>
          <Button disabled={!!busy || reason.trim().length < 5} onClick={() => run(cancellation, cancellation === "pendente" ? "Desistência registrada" : "Pedido cancelado")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Confirmar {cancellation === "pendente" ? "desistência" : "cancelamento"}
          </Button>
        </DialogContent>
      </Dialog>
      {needsSchedule && (isClient || isPro) && <div className="w-full space-y-2 rounded-lg border border-border bg-muted/50 p-3" data-testid="service-schedule-pending">
        <p className="text-sm font-semibold">Horário do serviço ainda não confirmado</p>
        {proposedSchedule ? <p className="text-sm text-muted-foreground">
          Proposta: {proposedSchedule.service_date?.split("-").reverse().join("/")} às {proposedSchedule.service_time}. {isClient ? "Aguardando confirmação do profissional." : "Confirme para liberar o check-in."}
        </p> : <p className="text-sm text-muted-foreground">{isClient ? "Defina o início combinado para o profissional confirmar." : "Aguardando o contratante informar a data e o horário."}</p>}
        {isClient && <Button type="button" variant="outline" disabled={!!busy} onClick={() => { setScheduleDate(proposedSchedule?.service_date || ""); setScheduleTime(proposedSchedule?.service_time || ""); setScheduleOpen(true); }} data-testid="open-schedule-service-button">
          {proposedSchedule ? "Alterar proposta de horário" : "Definir data e horário"}
        </Button>}
        {isPro && proposedSchedule && <Button type="button" disabled={!!busy} onClick={confirmSchedule} data-testid="confirm-service-schedule">
          {spin("schedule-confirm")} Confirmar data e horário
        </Button>}
      </div>}
      {r.last_cancellation && (isClient || isPro) && <p className="w-full text-sm text-muted-foreground">Último cancelamento ou desistência: {r.last_cancellation.reason}</p>}
      {(isClient || isPro) && ["aceito", "em_andamento", "concluido"].includes(r.status) && <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto" data-testid="request-wallet-button"><Link to={r.payment_status ? "/carteira#extrato" : `/carteira?servico=${encodeURIComponent(r.id)}#reservar-pagamento`}>{!r.payment_status && isClient && r.status !== "concluido" ? "Adicionar saldo e reservar pagamento" : "Ver pagamento na carteira"}</Link></Button>}
      {isClient && !r.parent_request_id && <ApplicationsPanel request={r} onUpdated={onUpdated} />}
      {otherId && r.status !== "pendente" && (
        <Button disabled={!!busy} variant="outline" className="rounded-none" onClick={chat} data-testid="request-chat-button">
          <MessageCircle className="h-4 w-4" /> Chat
        </Button>
      )}
      {(isClient || isPro) && ["aceito", "em_andamento", "concluido"].includes(r.status) && (
        <ol aria-label="Etapas do serviço" className="my-2 grid w-full grid-cols-3 gap-2 text-center text-xs">
          {[["aceito", "A iniciar"], ["em_andamento", "Em andamento"], ["concluido", "Finalizado"]].map(([status, label], index) => (
            <li key={status} aria-current={r.status === status ? "step" : undefined} className={r.status === status ? "border-t-2 border-foreground pt-2 font-bold" : "border-t border-border pt-2 text-muted-foreground"}>
              {index + 1}. {label}
            </li>
          ))}
        </ol>
      )}
      {isClient && !needsSchedule && !!r.professional_id && ["aceito", "em_andamento"].includes(r.status) && (
        <Button type="button" variant="outline" disabled={!!busy} className="min-h-11 w-full sm:w-auto"
          onClick={() => requestCode(r.status === "aceito" ? "inicio" : "fim")} data-testid="issue-service-code-button">
          {busy === "issue" && <Loader2 className="h-4 w-4 animate-spin" />}
          {r.status === "aceito" ? "Código para iniciar" : "Código para finalizar"}
        </Button>
      )}
      {isPro && r.status === "aceito" && !needsSchedule && <p className="w-full text-sm text-emerald-600">Serviço aprovado pelo contratante. Solicite o código ao contratante para iniciar.</p>}
      {isPro && r.status === "aceito" && !needsSchedule && (
        <Button disabled={!!busy} className="min-h-11 w-full rounded-lg bg-secondary hover:bg-secondary sm:w-auto" onClick={() => { setEnteredCode(""); setCodeStep("inicio"); }} data-testid="start-service-button">
          {spin("em_andamento") || <Play className="h-4 w-4" />} Iniciar serviço
        </Button>
      )}
      {isPro && r.status === "em_andamento" && (
        <Button disabled={!!busy} className="min-h-11 w-full rounded-lg sm:w-auto" onClick={() => { setEnteredCode(""); setCodeStep("fim"); }} data-testid="complete-service-button">
          {spin("concluido") || <CheckCircle2 className="h-4 w-4" />} Finalizar serviço
        </Button>
      )}
      {isPro && r.status === "aceito" && (
        <Button disabled={!!busy} variant="ghost" className="rounded-none text-foreground" onClick={() => { setReason(""); setCancellation("pendente"); }} data-testid="release-service-button">
          Cancelar compromisso
        </Button>
      )}
      {isClient && !(r.payment_status === "reserved" && r.check_in_at) && ["pendente", "preenchido", "aceito", "em_andamento"].includes(r.status) && (
        <Button disabled={!!busy} variant="ghost" className="rounded-none text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => { setReason(""); setCancellation("cancelado"); }} data-testid="cancel-service-button">
          {r.staffing_version || r.parent_request_id ? "Excluir vaga" : "Cancelar"}
        </Button>
      )}
      {r.status === "concluido" && r.check_out_at && r.payment_status === "released" && (isClient || isPro) && <p className="text-sm">Pagamento liberado na carteira do profissional.</p>}
      {r.status === "concluido" && r.check_out_at && r.payment_status !== "released" && (isClient || isPro) && (
        <div className="w-full border border-border bg-card p-4 space-y-3">
          <p className="text-sm">{r.completion_confirmed_at ? "Conclusão confirmada pelos dois." : "A conclusão precisa da confirmação das duas pessoas."}</p>
          {(r.completion_confirmations || []).includes(me.user_id)
            ? <p className="text-sm text-muted-foreground">Sua confirmação já foi registrada.</p>
            : <Button disabled={!!busy} variant="outline" onClick={confirm} data-testid="confirm-completion-button">{spin("confirm")} Confirmar conclusão</Button>}
          <p className="text-xs text-muted-foreground">{r.payment_status ? "Quando os dois confirmarem, o valor combinado será liberado na carteira do profissional." : "As duas partes confirmam a conclusão do serviço."}</p>
        </div>
      )}
      {r.status === "concluido" && otherId && !reviewed && (
        <Button disabled={!!busy} className="rounded-none bg-amber-500 text-black hover:bg-amber-600" onClick={() => onReview(r)} data-testid="rate-service-button">
          <Star className="h-4 w-4" /> Avaliar
        </Button>
      )}
      {r.status === "concluido" && reviewed && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700" data-testid="service-reviewed-label">
          <CheckCircle2 className="h-4 w-4" /> Você já avaliou
        </span>
      )}
    </>
  );
};
