import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import PixWithdrawal, { withdrawalLabels } from "./PixWithdrawal";
import { Copy, Loader2, QrCode } from "lucide-react";
import { toast } from "sonner";
import { useApi, errMsg } from "@/lib/api";
import { Button } from "@/components/ui/button";

const money = n => ((n || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const labels = { pending: "Aguardando pagamento", paid: "Pagamento recebido", expired: "Pix expirado", failed: "Não concluído", review: "Em análise" };
export default function ProductionWallet({ wallet, userId, embedded = false, initialAmount }) {
  const { hash } = useLocation();
  const area = !embedded && ["#sacar-saldo", "#extrato"].includes(hash) ? hash : "#adicionar-saldo";
  const api = useApi();
  const cache = useQueryClient();
  const [dialogId,setDialogId] = useState(null);
  const [amount, setAmount] = useState(initialAmount ?? "25,00");
  const [document, setDocument] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [codeError, setCodeError] = useState(false);
  const lock = useRef(false);
  const storageKey = "pix-intent:" + userId;
  const [clock, setClock] = useState(Date.now);
  const operations = wallet.operations.map(op =>
    op.status === "pending" && clock >= Date.parse(op.created_at) + 180000
      ? {...op, status:"expired", pix_copy_paste:null, qr_image:null} : op);
  const shown = operations.find(op=>op.id===dialogId);
  const active = operations.find(o => ["pending", "review"].includes(o.status));
  const refreshing = useRef(false);
  const timed = active?.timed && active.status === "pending" ? active : null;
  const timedId = timed?.id;
  const pendingId = wallet.operations.find(op => op.status === "pending")?.id;
  useEffect(() => {
    if (!pendingId) return;
    setClock(Date.now());
    const tick = setInterval(() => setClock(Date.now()), 500);
    return () => clearInterval(tick);
  }, [pendingId]);
  const slotEnd = timed ? Date.parse(timed.expires_at || timed.created_at) : Infinity;
  const remaining = Math.max(0, Math.ceil((slotEnd - clock) / 1000));
  const sessionEnd = timed ? Date.parse(timed.created_at) + 180000 : Infinity;
  const needsCode = Boolean(timedId && (remaining === 0 || !timed?.pix_copy_paste));
  useEffect(() => {
    if (!needsCode) return;
    let cancelled = false;
    const refresh = async () => {
      if (refreshing.current || cancelled) return;
      refreshing.current = true;
      try {
        const {data} = await api.post("/wallet/deposits/" + timedId + "/code");
        if (cancelled) return;
        setCodeError(false);
        cache.setQueryData(["wallet",userId], old=>old && ({...old,operations:old.operations.map(op=>
          op.id===data.id && op.status==="pending" ? data : op)}));
        if(data.status==="paid") await cache.invalidateQueries({queryKey:["wallet",userId]});
      } catch { if (!cancelled) setCodeError(true); }
      finally { refreshing.current = false; }
    };
    refresh();
    const retry = setInterval(refresh, 3000);
    return () => { cancelled = true; clearInterval(retry); };
  }, [api, cache, userId, timedId, needsCode]);
  const validAmount = /^\d{1,3}([.,]\d{1,2})?$/.test(amount);
  const depositCents = validAmount ? Math.round(Number(amount.replace(",", ".")) * 100) : 0;
  const lastFee = wallet.deposit_fee_estimate_cents;
  const hasFeeHistory = Number.isInteger(lastFee) && lastFee >= 0;
  const estimatedFee = hasFeeHistory ? lastFee : 199;
  const input = "mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  async function deposit(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true; setBusy(true); setErrorMessage("");
    try {
      if (!/^\d{1,3}([.,]\d{1,2})?$/.test(amount)) throw new Error("Informe um valor entre R$ 5 e R$ 100.");
      const [whole, fraction = ""] = amount.replace(",", ".").split(".");
      const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (cents < 500 || cents > 10000) throw new Error("Informe um valor entre R$ 5 e R$ 100.");
      // Persist intent across reloads. Never store CPF/CNPJ or credentials in browser storage.
      let intent = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (intent && intent.amount !== cents) throw new Error("Repita o valor anterior para recuperar o Pix já solicitado.");
      if (!intent) {
        intent = { key: crypto.randomUUID(), amount: cents };
        sessionStorage.setItem(storageKey, JSON.stringify(intent));
      }
      const { data } = await api.post("/wallet/deposits", { amount_cents: cents, cpf_cnpj: document, idempotency_key: intent.key });
      sessionStorage.removeItem(storageKey);
      setDocument("");
      cache.setQueryData(["wallet",userId],old=>old && ({...old, operations:[data,...old.operations.filter(op=>op.id!==data.id)]}));
      setClock(Date.now());
      if (data.status === "pending") setDialogId(data.id);
      else toast.info(labels[data.status] || "Atualizando pagamento");
    } catch (error) {
      if (error.response?.status === 503 || error.response?.status === 409) sessionStorage.removeItem(storageKey);
      const message = error.response ? errMsg(error) : error.message;
      setErrorMessage(message);
      toast.error(message);
      cache.invalidateQueries({queryKey:["wallet",userId]});
    } finally {
      setBusy(false); lock.current = false;
    }
  }
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); toast.success("Pix Copia e Cola copiado"); }
    catch { toast.error("Selecione e copie o código no campo abaixo."); }
  }
  return <div className="motion-page min-w-0 space-y-4" data-testid="wallet-production">
    {!embedded && <><header><p className="text-xs text-muted-foreground">Seus pagamentos</p><h1 className="text-2xl font-bold">Carteira</h1></header>
    <section className="motion-card rounded-xl border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">Saldo disponível</p><p className="motion-value mt-1 text-2xl font-bold tabular-nums">{money(wallet.available_cents)}</p>
      {wallet.pending_cents > 0 && <p className="mt-2 text-sm">A receber pelos serviços: {money(wallet.pending_cents)}</p>}
    </section>
    <nav aria-label="Áreas da carteira" className="grid grid-cols-3 gap-2">
      {Object.entries({"#adicionar-saldo":"Depositar", "#sacar-saldo":"Sacar", "#extrato":"Extrato"}).map(([to, name]) =>
        <Link key={to} to={to} aria-current={area === to ? "page" : undefined}
          className={"motion-tap flex min-h-11 min-w-0 items-center justify-center rounded-lg border px-2 py-1.5 text-sm font-semibold " + (area === to ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>{name}</Link>)}
    </nav></>}
    {area === "#adicionar-saldo" && <>
    {!wallet.enabled ? <p role="status">Depósitos Pix temporariamente indisponíveis.</p> : <form onSubmit={deposit} aria-busy={busy} id="adicionar-saldo" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-lg font-semibold">Adicionar saldo via Pix</h2>
      <label className="block text-sm font-medium">Valor em reais<input aria-label="Valor do depósito" inputMode="decimal" className={input} value={amount} onChange={e => setAmount(e.target.value)} disabled={busy || active?.status === "review" || (!!active && clock < sessionEnd)} required /></label>
      <label className="block text-sm font-medium">Seu CPF ou CNPJ<input aria-label="CPF ou CNPJ" autoComplete="off" inputMode="numeric" maxLength={20} className={input} value={document} onChange={e => setDocument(e.target.value)} disabled={busy || active?.status === "review" || (!!active && clock < sessionEnd)} required /></label>
      <p className="text-sm text-muted-foreground">De R$ 5 a R$ 100. A tarifa é descontada do depósito.</p>
      {depositCents >= 500 && depositCents <= 10000 && <div className="space-y-1 border-l-2 border-primary pl-3" role="status">
        <p>Valor do Pix: {money(depositCents)}</p>
        <p>Tarifa estimada de recebimento: {money(Math.min(depositCents, estimatedFee))}</p>
        <strong>Saldo estimado a receber: {money(Math.max(0, depositCents - estimatedFee))}</strong>
        <p className="text-sm text-muted-foreground">Tarifa estimada. Confira o valor final no extrato.</p>
      </div>}
      {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
      <Button type="submit" className="min-h-11 w-full rounded-lg text-sm sm:w-auto" disabled={busy || active?.status === "review" || (!!active && clock < sessionEnd)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}{busy ? "Gerando Pix…" : "Adicionar saldo"}</Button>
      {active?.status==="pending" && <Button type="button" variant="outline" onClick={()=>setDialogId(active.id)}>Ver Pix</Button>}
      {active?.status==="review" && <p role="status">Estamos conferindo o depósito. Não pague novamente; acompanhe a confirmação no extrato.</p>}
    </form>}
    <Dialog open={Boolean(shown)} onOpenChange={open=>{if(!open)setDialogId(null);}}>
      <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-sm">
        <DialogTitle>Pix de {money(shown?.amount_cents)}</DialogTitle>
        <DialogDescription>Saldo liberado após a confirmação. Fechar não cancela o Pix.</DialogDescription>
        {shown?.status==="pending" ? <>
          <div role="timer" aria-label="Tempo restante" className="text-center font-mono text-2xl tabular-nums">
            {(() => {
              const seconds=shown.timed ? remaining : Math.max(0,Math.ceil((Date.parse(shown.created_at)+180000-clock)/1000));
              return [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
            })()}
          </div>
          {shown.pix_copy_paste && (!shown.timed || remaining>0) ? <>
            <img className="mx-auto h-56 w-56 bg-white p-2" src={"data:image/png;base64,"+shown.qr_image} alt="QR Code Pix" />
            <textarea aria-label="Pix Copia e Cola" readOnly rows={2} className={input} value={shown.pix_copy_paste} onFocus={e=>e.target.select()} />
            <Button onClick={()=>copy(shown.pix_copy_paste)}><Copy className="h-4 w-4" />Copiar Pix</Button>
          </> : <div className="mx-auto grid h-56 place-items-center" role="status"><Loader2 aria-hidden="true" className="animate-spin" /><p className="text-center text-sm">{codeError ? "Conexão indisponível. Tentando recuperar o Pix…" : "Preparando o QR Code…"}</p></div>}
        </> : <div role="status" className="space-y-3"><p>{labels[shown?.status]}</p>{shown?.status==="expired" && <p>O tempo para pagar terminou. Se ainda não pagou, feche esta janela e solicite um novo Pix.</p>}{shown?.status==="paid" && <p>O valor confirmado já foi adicionado ao seu saldo.</p>}<Button variant="outline" onClick={()=>setDialogId(null)}>{embedded ? "Voltar ao depósito" : "Voltar à carteira"}</Button></div>}
      </DialogContent>
    </Dialog>
    </>}
    {area === "#sacar-saldo" && <PixWithdrawal wallet={wallet} userId={userId} />}
    {area === "#extrato" && <section className="space-y-3" aria-labelledby="titulo-extrato">
      <h2 id="titulo-extrato" className="text-lg font-semibold">Extrato de movimentações</h2>
      {!wallet.operations.length && !wallet.withdrawals?.length && !wallet.service_entries?.length && <p>Nenhuma movimentação.</p>}
      {[...operations.map(op => ({...op, type:"Depósito", label:labels[op.status]})),
        ...(wallet.withdrawals || []).map(op => ({...op, type:"Saque", label:withdrawalLabels[op.status]})),
        ...(wallet.service_entries || []).map(op => ({...op, id:op._id, type:({service_income:"Serviço recebido",service_refund:"Reserva devolvida",service_reserve:"Valor reservado"})[op.kind], label:"Registrado"}))]
        .sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map(op => <article key={op.type + op.id} className="space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
          <div className="flex justify-between gap-2"><strong>{op.type}</strong><span>{money(op.amount_cents)}</span></div>
          <p>{op.label}</p>
          {op.credited_cents !== undefined && <p>Tarifa de recebimento: {money(op.amount_cents - op.credited_cents)} · Creditado: {money(op.credited_cents)}</p>}
          <time dateTime={op.created_at}>{new Date(op.created_at).toLocaleString("pt-BR")}</time>
        </article>)}
    </section>}
  </div>;
}
