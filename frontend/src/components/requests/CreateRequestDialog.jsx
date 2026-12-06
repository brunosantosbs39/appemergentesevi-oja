import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Loader2, Target } from "lucide-react";
import { toast } from "sonner";
import { errMsg, useApi } from "@/lib/api";
import { CATEGORIES, DEFAULT_POS } from "@/lib/constants";
import { useMe } from "@/context/MeContext";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ImageUpload } from "@/components/common/ImageUpload";
import { LocationPicker } from "@/components/map/LocationPicker";
import ProductionWallet from "@/components/wallet/ProductionWallet";

const money = cents => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function RequestTopUp({ balance, onClose, userId, targetPro }) {
  const api = useApi();
  const wallet = useQuery({
    queryKey: ["wallet", userId],
    queryFn: async () => (await api.get("/wallet")).data,
    refetchInterval: 5000,
  });
  const available = wallet.data?.available_cents ?? balance.available_cents;
  const missing = Math.max(0, balance.required_cents - available);
  const fee = wallet.data?.deposit_fee_estimate_cents ?? 199;
  const suggested = (Math.min(10000, Math.max(500, missing + fee)) / 100).toFixed(2).replace(".", ",");
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-md" data-testid="request-top-up-dialog">
        <DialogHeader>
          <DialogTitle>{missing ? "Saldo insuficiente" : "Saldo disponível"}</DialogTitle>
          <DialogDescription>
            {missing
              ? "Seu saldo não cobre o valor da vaga. Adicione saldo via Pix sem sair do formulário."
              : `Volte ao formulário e clique em ${targetPro ? "Enviar pedido" : "Publicar vaga"} novamente. Os dados foram mantidos.`}
          </DialogDescription>
        </DialogHeader>
        {missing > 0 && <>
          <p className="text-sm" role="status">Saldo atual: {money(available)}. Faltam {money(missing)}.</p>
          {missing + fee > 10000 && <p className="text-sm text-muted-foreground">Pode ser necessário fazer mais de um Pix devido ao limite de R$ 100 por depósito.</p>}
          {wallet.isError && <div role="alert"><p>Não foi possível atualizar a carteira.</p>
            <Button type="button" variant="outline" onClick={() => wallet.refetch()}>Tentar novamente</Button></div>}
          {!wallet.data && wallet.isPending && <p role="status">Carregando a carteira…</p>}
          {wallet.data?.mode === "production" && <ProductionWallet wallet={wallet.data} userId={userId} embedded initialAmount={suggested} />}
          {wallet.data && wallet.data.mode !== "production" && <p role="status">Depósitos Pix indisponíveis nesta versão.</p>}
        </>}
        <Button type="button" variant={missing ? "outline" : "default"} onClick={onClose}>
          Voltar ao formulário
        </Button>
      </DialogContent>
    </Dialog>
  );
}


const Field = ({ label, children }) => (
  <div className="space-y-1.5">
    <Label>{label}</Label>
    {children}
  </div>
);

export const RequestForm = ({ targetPro, onCreated, onClose }) => {
  const timeInput = useRef(null);
  const api = useApi();
  const { me } = useMe();
  const [f, setF] = useState({
    billing_type: "fixed", quantity: "1", worker_count: "1",
    company_id: "", branch_id: "", service_date: "", availability_mode: "scheduled", daily_count: "1",
    category: targetPro?.categories?.[0] || "eletricista",
    title: "",
    description: "",
    budget: "",
    expires_at: "",
    address: targetPro ? "" : me.city || "", category_detail: targetPro?.categories?.[0] === "outros" ? targetPro.custom_roles?.[0] || "" : "", service_time: "",
  });
  const companyList = useQuery({queryKey:["companies",me.user_id],queryFn:async()=>(await api.get("/companies")).data});
  const [pos, setPos] = useState(me.lat != null ? { lat: me.lat, lng: me.lng } : DEFAULT_POS);
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [topUp, setTopUp] = useState(null);
  const submitting = useRef(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));

  const unit = f.branch_id ? companyList.data?.branches.find(b=>b.id===f.branch_id) : companyList.data?.companies.find(c=>c.id===f.company_id);
  const savedAddress = unit?.address?.trim();
  useEffect(() => {
    setPos(unit?.lat != null && unit?.lng != null ? {lat:unit.lat,lng:unit.lng} : me.lat != null ? {lat:me.lat,lng:me.lng} : DEFAULT_POS);
  }, [unit?.id, unit?.lat, unit?.lng, me.lat, me.lng]);
  const selectDate = e => {
    const date = e.target.value;
    setF(s=>({...s, service_date:date}));
    if (date) {
      timeInput.current?.focus();
      try { timeInput.current?.showPicker?.(); } catch { /* The time input remains focused. */ }
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (submitting.current || topUp) return;
    if (f.title.trim().length < 3) return toast.error("Descreva o serviço no título");
    if (f.availability_mode === "scheduled" && (!f.service_date || !f.service_time)) return toast.error("Informe o dia e o horário de início do serviço.");
    if (f.availability_mode === "scheduled" && new Date(`${f.service_date}T${f.service_time}:00`) <= new Date()) return toast.error("Escolha um horário futuro para o serviço.");
    submitting.current = true;
    setBusy(true);
    try {
      const body = { ...f, address:savedAddress || f.address.trim(), service_time:f.availability_mode === "scheduled" ? f.service_time || null : null, service_utc_offset_minutes:f.availability_mode === "scheduled" && f.service_date && f.service_time ? -new Date(`${f.service_date}T${f.service_time}:00`).getTimezoneOffset() : -180, category_detail:f.category==="outros" ? f.category_detail.trim() : "", company_id:f.company_id||null, branch_id:f.branch_id||null, service_date:f.availability_mode === "scheduled" ? f.service_date || null : null, availability_mode:f.availability_mode, daily_count:Number(f.daily_count), expires_at: null, budget: null, unit_cents:f.budget===""?null:Math.round(Number(f.budget)*100), quantity:f.billing_type==="fixed"?1:Number(f.quantity), lat: pos.lat, lng: pos.lng, image, target_pro_id: targetPro?.user_id || null };
      body.worker_count = targetPro ? 1 : Number(f.worker_count);
      const { data } = await api.post("/requests", body);
      toast.success(targetPro ? `Pedido enviado para ${targetPro.name}` : "Pedido publicado! Profissionais próximos já podem ver.");
      onCreated?.(data);
      onClose();
    } catch (err) {
      const detail = err.response?.data?.detail;
      if (err.response?.status === 409 && detail?.code === "insufficient_request_balance") setTopUp(detail);
      else toast.error(errMsg(err));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
    <form onSubmit={submit} className="space-y-4">
      {targetPro && (
        <div className="flex items-center gap-2 rounded-none bg-amber-50 p-3 text-sm text-amber-900" data-testid="request-target-banner">
          <Target className="h-4 w-4" /> Pedido direto para <strong>{targetPro.name}</strong>
        </div>
      )}
      <div className="space-y-3">
        <Field label="Categoria">
          <Select value={f.category} onValueChange={set("category")}>
            <SelectTrigger data-testid="request-category-select"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => <SelectItem key={c.slug} value={c.slug}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        {f.category==="outros" && <label className="block text-sm">Qual função precisa?<Input value={f.category_detail} onChange={set("category_detail")} required minLength={2} maxLength={100} /></label>}
        <Field label="O que você precisa?">
          <Input value={f.title} onChange={set("title")} maxLength={100} placeholder="Ex.: Garçom para evento" data-testid="request-title-input" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {!targetPro && <Field label="Tipo de contratação"><select className="w-full border border-border bg-background p-3" value={f.billing_type} onChange={e=>setF(s=>({...s,billing_type:e.target.value,quantity:"1"}))}><option value="daily">Diária</option><option value="hourly">Por hora</option><option value="fixed">Orçamento fechado</option></select></Field>}
        <Field label={f.billing_type==="daily"?"Valor da diária (R$)":f.billing_type==="hourly"?"Valor por hora (R$)":"Valor por profissional (R$)"}>
          <Input type="number" required={!!targetPro} min={targetPro ? "0.01" : "0"} step="0.01" inputMode="decimal" value={f.budget} onChange={set("budget")} placeholder="A combinar" data-testid="request-budget-input" />
        </Field>
      </div>
      {f.billing_type!=="fixed"&&<label className="block text-sm">{f.billing_type==="hourly"?"Quantidade de horas":"Quantidade de diárias"}<Input type="number" min={f.billing_type==="hourly"?"0.01":"1"} max="10000" step={f.billing_type==="hourly"?"0.01":"1"} value={f.quantity} onChange={set("quantity")} required/></label>}
      {!targetPro && <>
        <label className="block text-sm">Quantos profissionais?<Input type="number" min="1" max="100" step="1" required value={f.worker_count} onChange={set("worker_count")} data-testid="request-worker-count" /></label>
        <p className="text-xs text-muted-foreground">1 publicação = 1 função.</p>
        {f.budget !== "" && Number(f.worker_count) > 1 && <p className="text-sm font-medium">Por profissional: {(Number(f.budget)*(f.billing_type==="fixed"?1:Number(f.quantity))).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>}
      </>}
      {!targetPro && <Field label="Disponibilidade da vaga">
        <Select value={f.availability_mode} onValueChange={(mode) => setF(s => ({ ...s, availability_mode:mode, service_date: mode === "until_filled" ? "" : s.service_date, service_time: mode === "until_filled" ? "" : s.service_time }))}>
          <SelectTrigger data-testid="request-availability-mode"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="scheduled">Até o início do serviço</SelectItem>
            <SelectItem value="until_filled">Até preencher todas as posições</SelectItem>
          </SelectContent>
        </Select>
      </Field>}
      {(targetPro || f.availability_mode === "scheduled") && <div className="grid gap-3 sm:grid-cols-2">
        <label>Data do serviço<Input type="date" value={f.service_date} onChange={selectDate} required /></label>
        <label>Hora de início<Input ref={timeInput} type="time" value={f.service_time} onChange={set("service_time")} required /></label>
      </div>}
      <p className="text-xs text-muted-foreground">{f.availability_mode === "until_filled" && !targetPro ? "A vaga permanece disponível até todas as posições serem preenchidas. Combine a data e a hora do serviço após a escolha dos profissionais." : "As candidaturas terminam automaticamente no início do serviço ou quando todas as posições forem preenchidas."}</p>


      <Field label={savedAddress ? "Endereço da unidade selecionada" : "Endereço do serviço"}>
        <Input required={!!targetPro} readOnly={!!savedAddress} value={savedAddress || f.address} onChange={set("address")} maxLength={200} placeholder="Ex.: Rua das Flores, 120 - Pinheiros" data-testid="request-address-input" />
      </Field>
      <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-medium">Ajustar ponto no mapa (opcional)</summary><div className="mt-3"><LocationPicker value={pos} onChange={setPos} testid="request-location" /></div></details>
      {!targetPro && <><Field label="Detalhes (opcional)">
        <Textarea value={f.description} onChange={set("description")} rows={3} maxLength={2000} placeholder="Ex.: Atendimento em evento para 80 convidados" data-testid="request-description-input" />
      </Field>
      </>}
      {!targetPro && <Field label="Foto (opcional)">
        <ImageUpload value={image} onChange={setImage} className="h-32" testid="request-image" />
      </Field>}
      {(!targetPro || !!companyList.data?.companies.length) && <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm font-medium">Empresa / filial (opcional)</summary><fieldset className="mt-3 space-y-3">
        <label className="block text-sm">Empresa<select className="mt-1 w-full border border-border bg-background p-2" value={f.company_id} onChange={e=>setF(s=>({...s,company_id:e.target.value,branch_id:""}))}><option value="">Pedido pessoal</option>{companyList.data?.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {companyList.error&&<p role="alert">Não foi possível carregar empresas. Reabra o formulário para tentar novamente.</p>}
        {f.company_id&&<><label className="block text-sm">Unidade<select className="mt-1 w-full border border-border bg-background p-2" value={f.branch_id} onChange={set("branch_id")}><option value="">Matriz</option>{companyList.data?.branches.filter(b=>b.company_id===f.company_id).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label></>}
      </fieldset></details>}
      {targetPro && <p className="text-sm">Ao aceitar, o profissional confirma o serviço e o valor combinado é reservado na sua carteira.</p>}
      <Button type="submit" disabled={busy} className="h-12 w-full rounded-xl text-base font-semibold" data-testid="request-submit-button">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} {targetPro ? "Enviar pedido" : "Publicar vaga"}
      </Button>
    </form>
    {topUp && <RequestTopUp balance={topUp} userId={me.user_id} targetPro={targetPro} onClose={() => setTopUp(null)} />}
    </>
  );
};

export const CreateRequestDialog = ({ open, onOpenChange, targetPro, onCreated }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92vh] overflow-y-auto rounded-none sm:max-w-xl" data-testid="create-request-dialog">
      <DialogHeader className="sr-only">
        <DialogTitle className="font-heading text-2xl font-extrabold">{targetPro ? "Enviar pedido direto" : "Publicar vaga"}</DialogTitle>
        <DialogDescription>{targetPro ? "Envie o pedido ao profissional." : "Preencha os dados do serviço."}</DialogDescription>
      </DialogHeader>
      {open && <RequestForm targetPro={targetPro} onCreated={onCreated} onClose={() => onOpenChange(false)} />}
    </DialogContent>
  </Dialog>
);
