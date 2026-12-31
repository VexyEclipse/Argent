import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PlatformProvider } from "@/platform/platform";
import { AuthProvider } from "@/auth/AuthProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { installErrorLogging } from "@/features/diagnostics/log";
import { hasDownloads } from "@/features/downloads/store";
import { installImageRecovery } from "@/platform/imageRecovery";
import { applyReduceMotion } from "@/platform/motion";
import { App } from "./App";
import "@/design/tokens.css";
import "@/design/base.css";
import "@/design/components.css";
import "@/design/layout.css";

// Running inside the Argent desktop app (Electron): the CSS leaves room for the
// native window buttons and makes the top bar draggable.
if (navigator.userAgent.includes("Electron/")) document.documentElement.dataset.shell = "desktop-app";

// "Reduce animations", before anything is drawn.
applyReduceMotion();

// Uncaught errors go into the diagnostics report (Profile → Settings → Help).
installErrorLogging();

// A slow or unreachable font host must never block the local interface.
window.addEventListener("load", () => {
  const sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = "https://fonts.googleapis.com/css2?family=Inter+Tight:ital,wght@0,400..800;1,400..800&family=Inter:ital,wght@0,400..700;1,400..700&display=swap";
  document.head.appendChild(sheet);
}, { once: true });

// Pictures that failed while the server couldn't read them come back by themselves.
installImageRecovery();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary fullScreen>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <PlatformProvider>
            <AuthProvider hasOfflineContent={hasDownloads}>
              <App />
            </AuthProvider>
          </PlatformProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
