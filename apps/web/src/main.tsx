import { QueryClientProvider } from '@tanstack/react-query';
import { Fragment, lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, isRouteErrorResponse, Link, Outlet, RouterProvider, useRouteError } from 'react-router';
import { Messages } from './components/messages';
import { Shell } from './components/shell';
import { EmptyState, ErrorState, Spinner } from './components/states';
import { Button } from './components/ui/button';
import { TooltipProvider } from './components/ui/overlay';
import './index.css';
import { queryClient, usePreferences, useSession } from './lib/queries';
import { Browse } from './pages/browse';
import Discover from './pages/discover';
import History from './pages/history';
import Home from './pages/home';
import { Login } from './pages/login';
import { Profiles } from './pages/profiles';
import SearchPage from './pages/search';
import { Title } from './pages/title';
import Together from './pages/together';
import Watchlist from './pages/watchlist';

const Watch = lazy(() => import('./player/watch'));
const Settings = lazy(() => import('./pages/settings'));
const Engine = lazy(() => import('./pages/engine'));

const Page = ({ children }: { children: ReactNode }) => <Suspense fallback={<div className="grid min-h-[60dvh] place-items-center"><Spinner className="size-10" /></div>}>{children}</Suspense>;

/** Mirrors appearance preferences onto <html>, where the stylesheet reads them. */
function Appearance() {
  const { cardSize, reduceMotion } = usePreferences();
  useEffect(() => {
    Object.assign(document.documentElement.dataset, { cards: cardSize, motion: reduceMotion ? 'reduced' : 'full' });
  }, [cardSize, reduceMotion]);
  return null;
}

function Gate() {
  const session = useSession();
  if (session.isPending) return <div className="grid min-h-dvh place-items-center"><Spinner className="size-10" /></div>;
  if (session.error && !session.data) return <div className="gutter grid min-h-dvh place-items-center"><ErrorState error={session.error} onRetry={() => void session.refetch()} /></div>;
  if (!session.data?.authenticated) return <Login configured={session.data?.configured ?? true} />;
  const { profile } = session.data;
  if (!profile) return <Profiles />;
  // Everything on the page belongs to one person, so it starts afresh with the next.
  return <Fragment key={profile}><Appearance /><Outlet /></Fragment>;
}

function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  return <div className="gutter grid min-h-dvh place-items-center"><ErrorState error={new Error('This page ran into a problem. Reloading usually helps.')} onRetry={() => window.location.reload()} /></div>;
}
const NotFound = () => <div className="gutter grid min-h-[80dvh] items-center"><EmptyState title="Page not found" action={<Button variant="primary" asChild><Link to="/">Go to Home</Link></Button>}>There is nothing at this address.</EmptyState></div>;

const router = createBrowserRouter([{
  element: <Gate />, errorElement: <RouteError />,
  children: [
    {
      element: <Shell />, errorElement: <RouteError />,
      children: [
        { index: true, element: <Home /> },
        { path: 'movies', element: <Browse key="movie" type="movie" /> },
        { path: 'tv', element: <Browse key="tv" type="tv" /> },
        { path: 'movie/:id', element: <Title type="movie" /> },
        { path: 'tv/:id', element: <Title type="tv" /> },
        { path: 'discover', element: <Discover /> },
        { path: 'search', element: <SearchPage /> },
        { path: 'watchlist', element: <Watchlist /> },
        { path: 'history', element: <History /> },
        { path: 'engine/:section?', element: <Page><Engine /></Page> },
        { path: 'settings/:section?', element: <Page><Settings /></Page> },
        { path: '*', element: <NotFound /> },
      ],
    },
    { path: 'profiles', element: <Profiles /> },
    { path: 'together/:code', element: <Together /> },
    { path: 'watch/movie/:id', element: <Page><Watch /></Page> },
    { path: 'watch/tv/:id/:season/:episode', element: <Page><Watch /></Page> },
  ],
}]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={350}>
        <RouterProvider router={router} />
        <Messages />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
