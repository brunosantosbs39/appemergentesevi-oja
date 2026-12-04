import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { CreatePostDialog } from "@/components/feed/CreatePostDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEffect, useRef, useState } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useApi } from "@/lib/api";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { NotificationCenter } from "@/components/notifications/NotificationCenter";
import { LogoutButton } from "@/components/auth/LogoutButton";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { useClerk } from "@clerk/react";
import { ClipboardList, Home, Map, MessageCircle, User, Wallet, Building2, RefreshCw, Menu, Plus } from "lucide-react";
import { useMe } from "@/context/MeContext";
import { useUnread } from "@/hooks/useUnread";
import { Logo } from "@/components/common/Misc";
import { UserAvatar } from "@/components/common/UserAvatar";
import { cn } from "@/lib/utils";
import { ConnectionNotice } from "@/components/common/AppGuidance";

const NAV = [
  { to: "/feed", label: "Feed", icon: Home, id: "feed" },
  { to: "/mapa", label: "Mapa", icon: Map, id: "mapa" },
  { to: "/pedidos", label: "Pedidos", icon: ClipboardList, id: "pedidos" },
  { to: "/chat", label: "Chat", icon: MessageCircle, id: "chat" },
  { to: "/carteira", label: "Carteira", icon: Wallet, id: "carteira" },
  { to: "/empresas", label: "Empresas", icon: Building2, id: "empresas" },
  { to: "/perfil/me", label: "Perfil", icon: User, id: "perfil" },
];

function AccountMenu() {
  const { me } = useMe();
  const clerk = useClerk();
  return <DropdownMenu><DropdownMenuTrigger asChild>
    <button type="button" aria-label="Abrir menu da conta"><UserAvatar user={me} className="h-8 w-8" /></button>
  </DropdownMenuTrigger><DropdownMenuContent align="end">
    <DropdownMenuItem asChild><Link to="/perfil/me">Meu perfil</Link></DropdownMenuItem>
    <DropdownMenuItem onSelect={()=>clerk.openUserProfile()}>Gerenciar conta</DropdownMenuItem>
  </DropdownMenuContent></DropdownMenu>;
}

const Dot = ({ n, className }) =>
  n > 0 ? (
    <span data-testid="nav-unread-badge" className={cn("grid min-w-[18px] place-items-center rounded-none bg-rose-500 px-1 text-[10px] font-bold leading-[18px] text-white", className)}>
      {n > 9 ? "9+" : n}
    </span>
  ) : null;

function NavigationMenu({ me, unread }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild>
      <button type="button" aria-label="Abrir menu de navegação" data-testid="navigation-menu-trigger" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Menu aria-hidden="true" className="h-6 w-6" /></button>
    </SheetTrigger>
    <SheetContent side="left" className="flex w-[min(85vw,320px)] flex-col overflow-y-auto rounded-r-3xl bg-card">
      <SheetTitle>Menu</SheetTitle>
      <SheetDescription className="sr-only">Navegue pelas áreas do aplicativo.</SheetDescription>
      <nav aria-label="Navegação principal" className="mt-4 space-y-1">
        {NAV.map(({ to, label, icon: Icon, id }) => <NavLink key={id} to={to} onClick={() => setOpen(false)} data-testid={`sidebar-nav-${id}`}
          className={({isActive}) => cn("flex min-h-12 items-center gap-3 rounded-2xl px-4 py-3 font-semibold transition-colors",isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
          <Icon aria-hidden="true" className="h-[18px] w-[18px]" />{label}{id === "chat" && <Dot n={unread} className="ml-auto" />}
        </NavLink>)}
      </nav>
      <div className="mt-auto flex items-center gap-3 border-t border-border pt-5"><UserAvatar user={me} /><span className="min-w-0 flex-1 truncate font-semibold">{me.name}</span><AccountMenu /></div>
      <LogoutButton className="w-full" />
    </SheetContent>
  </Sheet>;
}

function WalletShortcut({userId}) {
  const api = useApi();
  const balance = useQuery({queryKey:["wallet-balance",userId], queryFn:async ()=>(await api.get("/wallet/balance")).data,
    refetchInterval:15000});
  const cents = balance.data?.available_cents;
  const amount = Number.isInteger(cents) ? (cents / 100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}) : null;
  return <Link to="/carteira#adicionar-saldo" data-testid="mobile-wallet-button" className="mr-auto flex min-h-11 items-center gap-2 border border-border px-3 text-sm font-semibold">
    <Wallet className="h-4 w-4" aria-hidden="true" />
    {amount === null ? (balance.isError ? "Consultar saldo" : "Carregando saldo…") : cents === 0 ? amount + " · Adicionar saldo" : "Saldo " + amount}
  </Link>;
}

function VersionNotice() {
  const [updated,setUpdated] = useState(false);
  useEffect(()=>{
    const loaded = Array.from(document.scripts).map(s=>s.src).find(src=>src.includes("/static/js/main."));
    if (!loaded) return;
    let active = true;
    async function check(){
      if(document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/asset-manifest.json",{cache:"no-store"});
        if(!res.ok) return;
        const manifest = await res.json();
        const main = manifest.files?.["main.js"];
        if(active && main && new URL(main,location.origin).pathname !== new URL(loaded).pathname) setUpdated(true);
      } catch { /* A later focus or interval will retry. */ }
    }
    document.addEventListener("visibilitychange",check);
    const timer=setInterval(check,60000);
    check();
    return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[]);
  return updated ? (
    <div
      role="status"
      data-testid="version-notice"
      className="mb-5 flex flex-col gap-3 rounded-2xl border border-primary/40 bg-gradient-to-r from-primary/15 via-card to-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <RefreshCw aria-hidden="true" className="h-5 w-5" />
        </span>
        <div>
          <p className="font-semibold leading-tight">Nova versão disponível</p>
          <p className="mt-1 text-sm text-muted-foreground">Atualize para ver as melhorias mais recentes.</p>
        </div>
      </div>
      <button
        type="button"
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={() => window.location.reload()}
      >
        <RefreshCw aria-hidden="true" className="h-4 w-4" />
        Atualizar agora
      </button>
    </div>
  ) : null;
}

const AppTop = ({ me, unread }) => (
  <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between gap-2 border-b border-border/60 bg-card/80 px-3 backdrop-blur-xl sm:px-6">
    <div className="flex min-w-0 items-center gap-2"><NavigationMenu me={me} unread={unread} /><Logo to="/feed" /></div>
    <div className="flex shrink-0 items-center gap-1"><NotificationCenter compact /><ThemeToggle compact /></div>
  </header>
);

const MOBILE_NAV = [NAV[0], NAV[2], { id: "publish" }, NAV[3], NAV[4]];
const BottomNav = ({ unread, onPublish }) => (
  <nav aria-label="Navegação principal no celular" className="fixed inset-x-2 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 grid grid-cols-5 gap-1 rounded-xl border border-border/60 bg-card/95 p-1 shadow-[0_12px_40px_-12px_rgba(15,23,42,0.35)] backdrop-blur-xl lg:hidden">
    {MOBILE_NAV.map(({ to, label, icon: Icon, id }) => id === "publish" ? (
      <button key={id} type="button" onClick={onPublish} aria-label="Criar publicação" data-testid="bottom-nav-publish" className="mx-auto flex min-h-12 w-full flex-col items-center justify-center gap-0.5 rounded-lg border border-primary/60 bg-primary/15 text-foreground shadow-sm transition-colors hover:bg-primary/25 focus-visible:ring-2 focus-visible:ring-ring">
        <Plus aria-hidden="true" className="h-6 w-6 stroke-[2.5]" /><span className="text-[9px] font-bold leading-tight">Publicar</span>
      </button>
    ) : (
      <NavLink key={id} to={to} data-testid={`bottom-nav-${id}`} aria-label={label}
        className={({isActive}) => cn("relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1 text-[9px] font-medium leading-tight transition-colors focus-visible:ring-2 focus-visible:ring-ring",isActive ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground")}>
        <Icon aria-hidden="true" className="h-[18px] w-[18px]" />{label}
        {id === "chat" && <Dot n={unread} className="absolute right-2 top-1" />}
      </NavLink>
    ))}
  </nav>
);

function AttendanceNotice() {
  const api = useApi();
  const { me } = useMe();
  const { data } = useQuery({ queryKey: ["attendance", me.user_id], queryFn: async () => (await api.get("/me/attendance")).data, refetchInterval: 30000 });
  const until = data?.attendance_blocked_until;
  if (!until || new Date(until) <= new Date()) return null;
  return <div role="status" className="mb-4 border border-border bg-card p-4 text-sm">
    <p className="font-semibold">Publicações e candidaturas temporariamente bloqueadas</p>
    <p>Faltas registradas: {data.attendance_absences}. Liberação: {new Date(until).toLocaleString("pt-BR")}.</p>
    <p>Você ainda pode acompanhar serviços já aceitos, conversar e acessar sua carteira.</p>
  </div>;
}

export default function AppShell() {
  const { me } = useMe();
  const unread = useUnread();
  const [publishing, setPublishing] = useState(false);
  const pullStart = useRef(null);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const onPullStart = (event) => {
    if (event.touches.length !== 1 || window.scrollY > 5 || document.querySelector('[role="dialog"]')) {
      pullStart.current = null;
      return;
    }
    if (event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) {
      pullStart.current = null;
      return;
    }
    pullStart.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  };
  const onPullEnd = (event) => {
    const start = pullStart.current;
    pullStart.current = null;
    if (!start || refreshingRef.current || !event.changedTouches.length || window.scrollY > 5) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (dy < 80 || Math.abs(dx) > dy * 0.6) return;
    refreshingRef.current = true;
    setPullRefreshing(true);
    window.dispatchEvent(new Event("app:pull-refresh"));
    Promise.allSettled([queryClient.invalidateQueries({ refetchType: "active" })])
      .finally(() => {
        setPullRefreshing(false);
        refreshingRef.current = false;
      });
  };
  const queryClient = useQueryClient();
  const pathname = useLocation().pathname;
  const isChat = pathname.startsWith("/chat");
  if (!me.registration_complete) return <Navigate to="/onboarding" replace />;
  return (
    <div className="sj-app min-h-screen bg-background" data-page={pathname.split("/")[1]}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-card focus:p-4 focus:text-foreground">Pular para o conteúdo</a>
      <AppTop me={me} unread={unread} />
      <main id="main-content" tabIndex={-1} onTouchStart={onPullStart} onTouchEnd={onPullEnd} onTouchCancel={() => { pullStart.current = null; }} className={isChat ? "fixed inset-x-0 bottom-0 top-[72px]" : "pb-28 lg:pb-10"}>
        <div className={isChat ? "h-full" : "mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-10 lg:pt-10"}>
          {pathname === "/carteira" && <div className="mb-4 flex items-center justify-end gap-3"><WalletShortcut userId={me.user_id} /></div>}
          {pullRefreshing && <p role="status" className="mb-3 flex items-center justify-center gap-2 text-xs text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" /> Atualizando…</p>}
          <VersionNotice />
          <ConnectionNotice />
          {!isChat && <AttendanceNotice />}
          <Outlet />
        </div>
      </main>
      <CreatePostDialog open={publishing} onOpenChange={setPublishing} onCreated={() => queryClient.invalidateQueries({queryKey:["regional-feed"]})} />
      {!isChat && <BottomNav unread={unread} onPublish={() => setPublishing(true)} />}
    </div>
  );
}
