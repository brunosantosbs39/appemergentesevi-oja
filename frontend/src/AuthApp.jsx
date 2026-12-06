import { lazy, Suspense, useEffect } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Show, useAuth } from "@clerk/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ClerkAuthProvider from "@/components/auth/ClerkAuthProvider";
import { MeProvider } from "@/context/MeContext";
import { Toaster } from "@/components/ui/sonner";
import RoutePending from "@/components/common/RoutePending";
import { rememberHomeSession } from "@/lib/homeSessionHint.mjs";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } },
});

const AppShell = lazy(() => import("@/components/layout/AppShell"));
const SignInPage = lazy(() => import("@/pages/AuthPages").then(module => ({ default: module.SignInPage })));
const SignUpPage = lazy(() => import("@/pages/AuthPages").then(module => ({ default: module.SignUpPage })));
const SsoCallback = lazy(() => import("@/pages/AuthPages").then(module => ({ default: module.SsoCallback })));
const Onboarding = lazy(() => import("@/pages/Onboarding"));
const Companies = lazy(() => import("@/pages/Companies"));
const Feed = lazy(() => import("@/pages/Feed"));
const MapPage = lazy(() => import("@/pages/MapPage"));
const WalletPage = lazy(() => import("@/pages/WalletPage"));
const Requests = lazy(() => import("@/pages/Requests"));
const Chat = lazy(() => import("@/pages/Chat"));
const Profile = lazy(() => import("@/pages/Profile"));

function SessionHint() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (isLoaded && typeof isSignedIn === "boolean") rememberHomeSession(isSignedIn);
  }, [isLoaded, isSignedIn]);
  return null;
}

const Protected = () => (
  <>
    <Show when="signed-in"><MeProvider><Outlet /></MeProvider></Show>
    <Show when="signed-out"><Navigate to="/sign-in" replace /></Show>
  </>
);

function Shell() {
  return <Suspense fallback={<RoutePending fullPage />}><AppShell /></Suspense>;
}

const Page = ({ children, fullPage }) => (
  <Suspense fallback={<RoutePending fullPage={fullPage} />}>{children}</Suspense>
);

export default function AuthApp({ home = false }) {
  return <QueryClientProvider client={queryClient}><ClerkAuthProvider silent={home}>
    <SessionHint />
    {home ? <Show when="signed-in"><Navigate to="/feed" replace /></Show> : <>
      <Routes>
        <Route path="/sso-callback" element={<Page fullPage><SsoCallback /></Page>} />
        <Route path="/sign-in/*" element={<Page fullPage><SignInPage /></Page>} />
        <Route path="/sign-up/*" element={<Page fullPage><SignUpPage /></Page>} />
        <Route element={<Protected />}>
          <Route path="/onboarding" element={<Page fullPage><Onboarding /></Page>} />
          <Route element={<Shell />}>
            <Route path="/feed" element={<Page><Feed /></Page>} />
            <Route path="/empresas" element={<Page><Companies /></Page>} />
            <Route path="/mapa" element={<Page><MapPage /></Page>} />
            <Route path="/carteira" element={<Page><WalletPage /></Page>} />
            <Route path="/pedidos" element={<Page><Requests /></Page>} />
            <Route path="/chat" element={<Page><Chat /></Page>} />
            <Route path="/chat/:id" element={<Page><Chat /></Page>} />
            <Route path="/perfil/:id" element={<Page><Profile /></Page>} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster richColors position="top-center" />
    </>}
  </ClerkAuthProvider></QueryClientProvider>;
}
