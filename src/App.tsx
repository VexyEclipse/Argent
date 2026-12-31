import "@/features/hub/hub.css";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { useAuth } from "@/auth/AuthProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { FullScreenLoader } from "@/components/States";
import { Shell, useTvNavigation } from "@/layouts/Shell";
import { TogetherRoot } from "@/features/together/TogetherRoot";
import { useDownloadsRunner } from "@/features/downloads/store";

import { HomePage } from "@/features/home/HomePage";
const LoginPage = lazy(() => import("@/auth/LoginPage").then(m => ({ default: m.LoginPage })));
const Hub = lazy(() => import("@/features/hub/Hub"));
const BrowsePage = lazy(() => import("@/features/library/BrowsePage"));
const CollectionsPage = lazy(() => import("@/features/library/CollectionsPage"));
const PlaylistsPage = lazy(() => import("@/features/playlists/PlaylistsPage"));
const AttentionPage = lazy(() => import("@/features/attention/AttentionPage"));
const LibraryPage = lazy(() => import("@/features/library/LibraryPage"));
const GenrePage = lazy(() => import("@/features/library/GenrePage"));
const StudioPage = lazy(() => import("@/features/library/StudioPage"));
const DetailsPage = lazy(() => import("@/features/details/DetailsPage"));
const PersonPage = lazy(() => import("@/features/details/PersonPage"));
const SearchPage = lazy(() => import("@/features/search/SearchPage"));
const PlayerPage = lazy(() => import("@/features/player/PlayerPage"));
const ProfilePage = lazy(() => import("@/features/profile/ProfilePage"));
const VaultPage = lazy(() => import("@/features/vault/VaultPage"));
const WatchlistPage = lazy(() => import("@/features/watchlist/WatchlistPage"));
const TogetherPage = lazy(() => import("@/features/together/TogetherPage"));
const TrendingPage = lazy(() => import("@/features/trending/TrendingPage"));
const DownloadsPage = lazy(() => import("@/features/downloads/DownloadsPage"));
const OfflineShell = lazy(() => import("@/features/downloads/OfflineShell").then((m) => ({ default: m.OfflineShell })));

export function App() {
  const { status } = useAuth();
  const location = useLocation();
  useTvNavigation();
  useDownloadsRunner();
  if (status === "loading") return <FullScreenLoader />;
  if (status === "signedOut") return <Suspense fallback={<FullScreenLoader />}><LoginPage /></Suspense>;

  // The server can't be reached: your downloads, and nothing that needs the server.
  if (status === "offline")
    return (
      <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route
            path="/play/:id"
            element={
              <ErrorBoundary resetKey={location.pathname} fullScreen>
                <PlayerPage />
              </ErrorBoundary>
            }
          />
          <Route element={<OfflineShell />}>
            <Route path="downloads" element={<DownloadsPage />} />
            <Route path="*" element={<Navigate to="/downloads" replace />} />
          </Route>
        </Routes>
      </Suspense>
    );

  return (
    <Suspense fallback={<FullScreenLoader />}>
      <TogetherRoot />
      <Routes>
        <Route
          path="/play/:id"
          element={
            <ErrorBoundary resetKey={location.pathname} fullScreen>
              <PlayerPage />
            </ErrorBoundary>
          }
        />
        <Route element={<Shell />}>
          <Route index element={<HomePage />} />
          <Route path="hub/:tab?" element={<Hub />} />
          <Route path="movies" element={<BrowsePage kind="Movie" />} />
          <Route path="series" element={<BrowsePage kind="Series" />} />
          <Route path="anime" element={<BrowsePage kind="Anime" />} />
          <Route path="collections" element={<CollectionsPage />} />
          <Route path="watchlist" element={<WatchlistPage />} />
          <Route path="playlists" element={<PlaylistsPage />} />
          <Route path="attention" element={<AttentionPage />} />
          <Route path="library/:id" element={<LibraryPage />} />
          <Route path="genre/:id" element={<GenrePage />} />
          <Route path="studio/:id" element={<StudioPage />} />
          <Route path="details/:id" element={<DetailsPage />} />
          <Route path="person/:id" element={<PersonPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="trending" element={<TrendingPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="vault" element={<VaultPage />} />
          <Route path="together" element={<TogetherPage />} />
          <Route path="downloads" element={<DownloadsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
