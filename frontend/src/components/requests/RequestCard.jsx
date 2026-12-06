import { ApplyButton } from "@/components/requests/ApplyButton";
import { ContactButton } from "@/components/chat/ContactButton";
import { ServiceAttendance } from "@/components/requests/ServiceAttendance";
import { Link } from "react-router-dom";
import { Clock, MapPin, Navigation, Target, Wallet, CalendarDays } from "lucide-react";
import { imgUrl } from "@/lib/api";
import { ago, brl, catOf, km } from "@/lib/constants";
import { StatusBadge } from "@/components/common/Misc";
import { UserAvatar } from "@/components/common/UserAvatar";
import { Stars } from "@/components/common/StarRating";

const Party = ({ user, label }) => (
  <Link to={`/perfil/${user.user_id}`} className="flex min-h-14 items-start gap-1.5 rounded-xl bg-card px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" data-testid="service-request-party-link">
    <span className="flex w-[88px] shrink-0 flex-col items-center gap-1.5">
      <UserAvatar user={user} className="h-12 w-12" />
      <span data-testid="request-party-rating" className="flex flex-col items-center gap-0.5" aria-label={user.rating_count > 0 ? `Avaliação média de ${Number(user.rating_avg || 0).toFixed(1).replace(".", ",")} de 5 estrelas, em ${user.rating_count} avaliações` : "Ainda não possui avaliações"}>
        <Stars value={user.rating_count > 0 ? user.rating_avg : 0} size={15} />
        <span className="text-[10px] leading-4 text-muted-foreground">{user.rating_count > 0 ? `(${user.rating_count})` : "0 avaliações"}</span>
      </span>
    </span>
    <span className="min-w-0 flex-1 pt-1">
      <span className="block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="block break-words text-sm font-semibold text-foreground">{user.name}</span>
    </span>
  </Link>
);

export const RequestCard = ({ request: r, me, children }) => {
  const cat = catOf(r.category);
  const iAmClient = r.client_id === me.user_id;
  const other = iAmClient ? r.professional : r.client;
  const vacancyFull = r.status === "preenchido" || (r.staffing_version && Number(r.filled_slots || 0) >= Number(r.worker_count || 1));
  const vacancyOpen = r.status === "pendente" && !r.is_expired && !vacancyFull;
  return (
    <article
      data-testid={`service-request-${r.id}`}
      className="motion-card box-border w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-border bg-card p-3 sm:p-4 shadow-sm transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-foreground/40 hover:shadow-lg"
    >
      {other && <div className="border-b border-border pb-3"><Party user={other} label={iAmClient ? "Profissional" : "Contratante"} /></div>}
      <div className="mt-3 flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words font-mono text-[9px] uppercase tracking-wider text-muted-foreground">{r.category_detail || cat.label}</span>
            <StatusBadge status={r.deleted_at ? "excluido" : r.status} />
            {r.is_expired && r.status === "pendente" && <span className="text-xs font-semibold text-muted-foreground">Prazo encerrado</span>}
            {r.target_pro_id && r.status === "pendente" && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-amber-400 px-2 py-0.5 text-[9px] font-bold uppercase text-black">
                <Target className="h-3 w-3 shrink-0" /> <span className="min-w-0 break-words">{iAmClient ? `Direto: ${r.target_pro?.name || "profissional"}` : "Direto para você"}</span>
              </span>
            )}
          </div>
          <h3 className="mt-1 break-words font-heading text-base font-bold leading-snug text-foreground" data-testid="service-request-title">{r.title}</h3>
          {r.staffing_version && <p className="mt-2 text-xs">{r.filled_slots || 0} de {r.worker_count} posições preenchidas para a mesma função · valor por profissional</p>}
          {r.parent_request_id && <p className="mt-2 text-xs text-muted-foreground">{iAmClient ? "Você contratou este serviço" : "Você trabalha neste serviço"}</p>}
          {r.description && <p className="mt-1 line-clamp-3 break-words text-xs text-foreground">{r.description}</p>}
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm leading-relaxed text-muted-foreground [&>span]:max-w-full [&>span]:min-w-0 [&>span]:break-words">
            <span className="inline-flex basis-full items-center gap-2 text-base font-extrabold text-foreground" data-testid="service-request-budget">
              <Wallet className="h-4 w-4 shrink-0 text-foreground" /> {brl(r.agreed_budget ?? r.my_application?.negotiated_budget ?? r.budget)}
            </span>
            {r.service_date && r.service_time && <span className="inline-flex basis-full items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0" /> Agendado para {r.service_date.split("-").reverse().join("/")} às {r.service_time}</span>}
            {r.address && <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4 shrink-0" /> {r.address}</span>}
            {r.distance_km != null && (
              <span className="inline-flex items-center gap-1" data-testid="service-request-distance">
                <Navigation className="h-4 w-4 shrink-0" /> {km(r.distance_km)}
              </span>
            )}
            {r.expires_at && <span>{r.is_expired ? "Prazo encerrado" : "Candidaturas até"}: {new Date(r.expires_at).toLocaleString("pt-BR")}</span>}
            <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4 shrink-0" /> {ago(r.created_at)}</span>
          </div>
        </div>
        {r.image && <img src={imgUrl(r.image)} alt="" loading="lazy" decoding="async" className="hidden h-20 w-20 rounded-xl object-cover sm:block" />}
      </div>
      {!iAmClient && !r.direct_invitation && (vacancyFull
        ? <p role="status" data-testid="vacancy-filled-notice" className="mt-4 rounded-lg border border-border bg-muted px-3 py-2 text-center text-sm font-semibold text-muted-foreground">Vaga preenchida · candidaturas e contatos encerrados</p>
        : vacancyOpen && <ContactButton userId={r.client_id} requestId={r.id} label="Conversar com o anunciante" className="mt-5 min-h-12 w-full" testid="vacancy-chat-button" />)}
      <ApplyButton request={r} />
      <ServiceAttendance request={r} />
      {children && <div className="mt-4 flex min-w-0 flex-wrap gap-2 [&>*]:max-w-full">{children}</div>}
    </article>
  );
};
