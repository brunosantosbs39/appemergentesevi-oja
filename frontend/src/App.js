import "@/App.css";
import "@/motion-system.css";
import { Component, lazy, Suspense } from "react";
import { BrowserRouter, useLocation } from "react-router-dom";
import Landing from "@/pages/Landing";
import RoutePending from "@/components/common/RoutePending";
import { readHomeSessionHint } from "@/lib/homeSessionHint.mjs";
import "@/design-polish.css";
import "@/brand-identity.css";

const AuthApp = lazy(() => import("./AuthApp"));

class RouteErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous) {
    if (this.state.failed && previous.pathname !== this.props.pathname) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.silent) return null;
    return <div className="mx-auto max-w-md space-y-3 px-4 py-12 text-center">
      <p role="alert">Não foi possível carregar esta página.</p>
      <button type="button" className="rounded-lg border px-4 py-2 font-semibold" onClick={() => window.location.reload()}>Tentar novamente</button>
    </div>;
  }
}

function AppEntry() {
  const { pathname } = useLocation();
  const home = pathname === "/";
  const needsAuth = !home || readHomeSessionHint();
  // Keep the landing usable without Clerk; preserve the provider when a
  // returning session goes from the home page to the feed.
  return <>
    {home && <Landing />}
    {needsAuth && <RouteErrorBoundary pathname={pathname} silent={home}>
      <Suspense fallback={home ? null : <RoutePending fullPage />}><AuthApp home={home} /></Suspense>
    </RouteErrorBoundary>}
  </>;
}

export default function App() {
  return <BrowserRouter><AppEntry /></BrowserRouter>;
}
