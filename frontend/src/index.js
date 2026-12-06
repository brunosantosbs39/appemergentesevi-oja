import React from "react";
import { ThemeProvider } from "next-themes";
import { ThemeChrome } from "@/components/theme/ThemeToggle";
import ReactDOM from "react-dom/client";
import "@/index.css";
import App from "@/App";

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="servicoja-theme" disableTransitionOnChange>
      <ThemeChrome />
      <App />
    </ThemeProvider>
  </React.StrictMode>,
);
