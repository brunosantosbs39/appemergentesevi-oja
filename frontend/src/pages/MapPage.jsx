import { startPolling } from "@/lib/polling.mjs";
import { requestPrice } from "@/components/map/requestMarkers.mjs";
import { ApplyButton } from "@/components/requests/ApplyButton";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MapPinOff } from "lucide-react";
import { useApi } from "@/lib/api";
import { DEFAULT_POS, RADIUS_OPTIONS, brl, catOf, km } from "@/lib/constants";
import { useMe } from "@/context/MeContext";
import { useGeo } from "@/hooks/useGeo";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CategoryChips } from "@/components/common/CategoryChips";
import { UserAvatar } from "@/components/common/UserAvatar";
import { RatingBadge } from "@/components/common/StarRating";
import { MapView } from "@/components/map/MapView";
import { MapSkeleton } from "@/components/common/LoadingSkeletons";
import { CreateRequestDialog } from "@/components/requests/CreateRequestDialog";

const ProPopup = ({ p, canHire, onHire }) => (
  <div className="w-56" data-testid="map-pro-popup">
    <div className="flex items-center gap-3">
      <UserAvatar user={p} ring />
      <div className="min-w-0">
        <p className="truncate font-heading text-sm font-bold text-foreground">{p.name}</p>
        <p className="truncate text-xs text-muted-foreground">{catOf(p.categories?.[0]).label} • {km(p.distance_km)}</p>
      </div>
    </div>
    <div className="mt-2 flex items-center justify-between">
      <RatingBadge avg={p.rating_avg} count={p.rating_count} />
      {p.hourly_rate != null && <span className="text-xs font-semibold text-foreground">{brl(p.hourly_rate)}/h</span>}
    </div>
    <div className="mt-3 flex gap-2">
      <Link to={`/perfil/${p.user_id}`} className="flex-1 rounded-lg border border-border py-1.5 text-center text-xs font-semibold !text-foreground" data-testid="map-popup-profile-link">
        Ver perfil
      </Link>
      {canHire && (
        <button onClick={() => onHire(p)} className="flex-1 rounded-lg bg-primary py-1.5 text-xs font-semibold text-primary-foreground" data-testid="map-popup-hire-button">
          Solicitar
        </button>
      )}
    </div>
  </div>
);

const ReqPopup = ({ r }) => (
  <div className="w-52" data-testid="map-request-popup">
    <p className="font-mono text-[10px] uppercase tracking-widest text-amber-700">{catOf(r.category).label} • {km(r.distance_km)}</p>
    <p className="mt-1 font-heading text-sm font-bold text-foreground">{r.title}</p>
    <p className="text-xs font-semibold text-foreground">{requestPrice(r)} <span className="font-normal text-muted-foreground">· valor total</span></p>
    {r.description && <p className="mt-2 text-xs text-foreground">{r.description}</p>}
    {r.billing_type === "hourly" && <p className="text-xs text-muted-foreground">Contratação por hora</p>}
    {r.billing_type === "daily" && <p className="text-xs text-muted-foreground">Contratação por diária</p>}
    <Link to="/pedidos" className="mt-2 block rounded-lg bg-primary py-1.5 text-center text-xs font-semibold !text-primary-foreground" data-testid="map-popup-request-link">
      Ver pedido
    </Link>
    <ApplyButton request={r} />
  </div>
);

const ProListItem = ({ p }) => (
  <Link to={`/perfil/${p.user_id}`} data-testid={`map-pro-list-item-${p.user_id}`} className="motion-card motion-tap flex items-center gap-3 rounded-lg border border-border bg-card p-3 transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-foreground/50">
    <UserAvatar user={p} ring />
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-bold text-foreground">{p.name}</p>
      <p className="truncate text-xs text-muted-foreground">{p.headline || catOf(p.categories?.[0]).label}</p>
    </div>
    <div className="flex flex-col items-end gap-1">
      <RatingBadge avg={p.rating_avg} count={p.rating_count} />
      <span className="font-mono text-[10px] text-muted-foreground">{km(p.distance_km)}</span>
    </div>
  </Link>
);

export default function MapPage() {
  const api = useApi();
  const { me } = useMe();
  const [params] = useSearchParams();
  const valid = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const fromLink = params.has("lat") && params.has("lng") && valid(Number(params.get("lat")), Number(params.get("lng")));
  const initial = fromLink ? { lat: Number(params.get("lat")), lng: Number(params.get("lng")) } : valid(me.lat, me.lng) ? { lat: me.lat, lng: me.lng } : DEFAULT_POS;
  const { pos, status, locate, accuracy, updatedAt, locationVersion } = useGeo(initial);
  const [cat, setCat] = useState("todos");
  const [radius, setRadius] = useState(25);
  const [pros, setPros] = useState(null);
  const [reqs, setReqs] = useState([]);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [mapError, setMapError] = useState(false);
  const [hire, setHire] = useState(null);
  const isPro = true;

  // Keep the registered region until the user explicitly requests device location.

  useEffect(() => {
    const params = { lat: pos.lat, lng: pos.lng, radius_km: radius, ...(cat !== "todos" ? { category: cat } : {}) };
    let current = true; setPros(null); setReqs([]); setMapError(false);
    let loading = false;
    const refresh = async () => {
      if(loading)return;
      loading = true;
      try {
        const [p,r] = await Promise.all([api.get("/professionals", {params}), api.get("/requests/available", {params})]);
        if(current){setPros(p.data);setReqs(r.data);setMapError(false);setLastRefresh(Date.now());}
      } catch (error) { if(current){setPros(previous=>previous || []);setMapError(true);} throw error; }
      finally {loading=false;}
    };
    const stop = startPolling(refresh);
    const onPullRefresh = () => refresh().catch(() => {});
    window.addEventListener("app:pull-refresh", onPullRefresh);
    return () => { current = false; stop(); window.removeEventListener("app:pull-refresh", onPullRefresh); };
  }, [api, pos.lat, pos.lng, cat, radius, isPro]);

  return (
    <div className="motion-page">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="min-w-0 text-xl font-bold leading-tight">Mapa de oportunidades</h1>
        <Select value={String(radius)} onValueChange={(v) => setRadius(Number(v))}>
          <SelectTrigger className="h-11 w-28 shrink-0 rounded-lg border-border bg-card text-sm" aria-label="Distância de busca" data-testid="map-radius-select"><SelectValue /></SelectTrigger>
          <SelectContent>
            {RADIUS_OPTIONS.map((o) => <SelectItem key={o.v} value={String(o.v)}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <CategoryChips compact value={cat} onChange={setCat} testid="map-category-chip" />
      {mapError && <p role="alert" className="mt-3 text-xs text-destructive">Não foi possível atualizar os resultados.</p>}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {pros === null && !mapError ? <MapSkeleton /> : <MapView
          center={pos}
          onLocate={locate}
          locationStatus={status}
          updatedAt={updatedAt}
          accuracyMeters={accuracy}
          locationVersion={locationVersion}
          showMe={accuracy != null}
          radiusKm={radius}
          pros={pros || []}
          requests={reqs}
          className="h-[65svh] min-h-[390px] rounded-xl sm:h-[560px]"
          renderProPopup={(p) => <ProPopup p={p} canHire={true} onHire={setHire} />}
          renderRequestPopup={(r) => <ReqPopup r={r} />}
        />}
        <div className="space-y-3 lg:max-h-[560px] lg:overflow-y-auto lg:pr-1" data-testid="map-pros-list">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground" data-testid="map-results-count">
            {pros === null ? "Buscando..." : `${pros.length} profissionais${isPro ? ` • ${reqs.length} pedidos` : ""}`}
          </p>
          {pros?.length === 0 && reqs.length === 0 && !mapError && (
            <div className="rounded-lg border border-dashed border-border bg-card p-6 text-center" data-testid="map-empty-state">
              <MapPinOff className="mx-auto h-6 w-6 text-muted-foreground" />
              <p className="mt-2 text-sm font-semibold text-foreground">Nenhuma vaga ou profissional neste raio</p>
              {radius > 0 && (
                <Button variant="outline" size="sm" className="mt-3 rounded-lg" onClick={() => setRadius(0)} data-testid="map-show-all-button">
                  Ver todos
                </Button>
              )}
            </div>
          )}
          {pros?.map((p) => <ProListItem key={p.user_id} p={p} />)}
        </div>
      </div>
      <CreateRequestDialog open={!!hire} onOpenChange={(o) => !o && setHire(null)} targetPro={hire} />
    </div>
  );
}
