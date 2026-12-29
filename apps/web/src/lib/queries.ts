import {
  DEFAULT_PREFERENCES, type CatalogList, type ContinueItem, type DiscoveryResult, type EngineConfig, type EnginePayload, type GenreMap, type HistoryItem, type LibraryItem, type LibraryList,
  type MarketplacePayload, type MediaCard, type MediaType, type MovieDetails, type Paged, type PlaybackSession, type Preferences, type Profile, type Recommendations, type SeasonDetails, type Segment, type ServiceAccount, type ServiceId,
  type SessionInfo, type SettingsPayload, type SortKey, type SubtitleSearch, type TitleDetails, type TitleState, type TvDetails,
} from '@sofiflix/shared';
import { infiniteQueryOptions, keepPreviousData, QueryClient, queryOptions, useInfiniteQuery, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError, apiStream, identifyAs, messageOf, queryString } from './api';
import { browserFormats } from './formats';
import { toast } from './toast';

const MINUTE = 60_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10 * MINUTE,
      gcTime: 60 * MINUTE,
      refetchOnWindowFocus: false,
      retry: (count, error) => count < 2 && (!(error instanceof ApiError) || error.status >= 500 || error.status === 0),
    },
    mutations: { onError: (error) => toast.error(messageOf(error)) },
  },
});

// A session can end on another device. Any 401 leads back to the sign-in page.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === 'updated' && event.action.type === 'error' && event.action.error instanceof ApiError && event.action.error.status === 401) {
    queryClient.setQueryData<SessionInfo>(['session'], (old) => ({ configured: old?.configured ?? true, authenticated: false, profile: null, profiles: [] }));
  }
});

/* ---------- Session and settings ---------- */

export const useSession = () => useQuery({
  queryKey: ['session'], staleTime: Infinity,
  queryFn: async () => {
    const session = await api<SessionInfo>('/session');
    identifyAs(session.profile);
    return session;
  },
});

/** After signing in or changing over, nothing of the last person stays behind. */
export function enter(session: SessionInfo): void {
  identifyAs(session.profile);
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
  queryClient.setQueryData(['session'], session);
}

export function useProfile() {
  const profiles = useSession().data?.profiles ?? [];
  const id = useSession().data?.profile;
  return { me: profiles.find((profile) => profile.id === id), main: profiles.find((profile) => profile.main), profiles };
}

export function useChooseProfile() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { me } = useProfile();
  return useMutation({
    mutationFn: (id: string) => api<SessionInfo>('/session/profile', { method: 'PUT', body: { id } }),
    onSuccess: (session) => {
      enter(session);
      // Right after signing in, the page that was asked for stays.
      if (me || pathname === '/profiles') void navigate('/');
    },
  });
}

/** Adding, changing and deleting. Forms show what went wrong themselves. */
export function useChangeProfiles(request: () => Promise<Profile[]>, done: () => void) {
  return useMutation({
    mutationFn: request, onError: () => {},
    onSuccess: (profiles) => {
      const session = queryClient.getQueryData<SessionInfo>(['session'])!;
      // Whoever deletes the profile they are watching with is asked again.
      if (session.profile && !profiles.some(({ id }) => id === session.profile)) enter({ ...session, profile: null, profiles });
      else queryClient.setQueryData<SessionInfo>(['session'], { ...session, profiles });
      done();
    },
  });
}

export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsPayload>('/settings') });
export const usePreferences = (): Preferences => useSettings().data?.preferences ?? DEFAULT_PREFERENCES;

export function useSavePreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (changes: Partial<Preferences>) => api<Preferences>('/settings/preferences', { method: 'PATCH', body: changes }),
    onMutate: (changes) => {
      const before = client.getQueryData<SettingsPayload>(['settings']);
      client.setQueryData<SettingsPayload>(['settings'], (old) => old && { ...old, preferences: { ...old.preferences, ...changes } });
      return { before };
    },
    onError: (error, _changes, context) => {
      client.setQueryData(['settings'], context?.before);
      toast.error(messageOf(error));
    },
    onSuccess: (_saved, changes) => {
      // These three change what TMDB returns.
      if ('language' in changes || 'region' in changes || 'includeAdult' in changes) void client.invalidateQueries({ queryKey: ['catalog'] });
    },
  });
}

/* ---------- Catalogue ---------- */

const nextPage = <T,>(last: Paged<T>) => (last.page < last.totalPages ? last.page + 1 : undefined);

export const listOptions = (type: MediaType, list: CatalogList) => queryOptions({
  queryKey: ['catalog', 'list', type, list], queryFn: ({ signal }) => api<Paged<MediaCard>>(`/catalog/list/${type}/${list}`, { signal }),
});
export const useCatalogList = (type: MediaType, list: CatalogList) => useQuery(listOptions(type, list));

export const useGenres = () => useQuery({ queryKey: ['catalog', 'genres'], queryFn: () => api<GenreMap>('/catalog/genres'), staleTime: 24 * 60 * MINUTE });

export interface DiscoverQuery { type: MediaType; list?: CatalogList | undefined; genre?: number | undefined; year?: number | undefined; minRating?: number | undefined; sort: SortKey }

const browseOptions = ({ type, list, ...filters }: DiscoverQuery) => infiniteQueryOptions({
  queryKey: ['catalog', 'browse', type, list, filters],
  queryFn: ({ pageParam, signal }) => api<Paged<MediaCard>>(
    list ? `/catalog/list/${type}/${list}${queryString({ page: pageParam })}` : `/catalog/discover${queryString({ type, ...filters, page: pageParam })}`, { signal },
  ),
  initialPageParam: 1, getNextPageParam: nextPage,
});
export const useBrowse = (query: DiscoverQuery) => useInfiniteQuery(browseOptions(query));

export interface SearchQuery { q: string; type?: MediaType | undefined; genre?: number | undefined; year?: number | undefined; sort?: SortKey | undefined }
export const useSearch = (query: SearchQuery) => useInfiniteQuery({
  queryKey: ['catalog', 'search', query],
  queryFn: ({ pageParam, signal }) => api<Paged<MediaCard>>(`/catalog/search${queryString({ ...query, page: pageParam })}`, { signal }),
  initialPageParam: 1, getNextPageParam: nextPage, enabled: query.q.length > 0, placeholderData: keepPreviousData,
});

/** Joins pages and drops titles TMDB repeats when its ranking shifts between two requests. */
export function useUnique(pages: Paged<MediaCard>[] | undefined): MediaCard[] {
  return useMemo(() => {
    const seen = new Set<string>();
    return (pages ?? []).flatMap((page) => page.results).filter((card) => {
      const key = `${card.type}:${card.id}`;
      return !seen.has(key) && !!seen.add(key);
    });
  }, [pages]);
}

export const detailsOptions = <T extends TitleDetails = TitleDetails>(type: MediaType, id: number) => queryOptions({
  queryKey: ['catalog', type, id], queryFn: ({ signal }) => api<T>(`/catalog/${type}/${id}`, { signal }),
});
export const useMovie = (id: number, enabled = true) => useQuery({ ...detailsOptions<MovieDetails>('movie', id), enabled });
export const useTv = (id: number, enabled = true) => useQuery({ ...detailsOptions<TvDetails>('tv', id), enabled });
export const useSeason = (id: number, season: number | undefined) => useQuery({
  queryKey: ['catalog', 'tv', id, 'season', season], queryFn: ({ signal }) => api<SeasonDetails>(`/catalog/tv/${id}/season/${season}`, { signal }), enabled: season !== undefined,
});
/** Where the intro and the credits are. Without an answer the player simply offers nothing to skip. */
export const useSegments = ({ type, id, season, episode }: Omit<DiscoveryTarget, 'showAll'>, duration: number) => {
  const length = Math.round(duration);
  return useQuery({
    queryKey: ['segments', type, id, season, episode, length], enabled: length > 300, staleTime: 60 * MINUTE, retry: 1,
    queryFn: ({ signal }) => api<Segment[]>(`/catalog/segments/${type}/${id}${queryString({ season, episode, length })}`, { signal }),
  });
};
/** Belongs to the library, because it follows from it. */
export const useRecommended = () => useQuery({ queryKey: ['library', 'recommended'], queryFn: () => api<Recommendations>('/catalog/recommended') });

/* ---------- Library ---------- */

export const useList = (list: LibraryList) => useQuery({ queryKey: ['library', list], queryFn: () => api<LibraryItem[]>(`/library/lists/${list}`) });
export const useContinue = () => useQuery({ queryKey: ['library', 'continue'], queryFn: () => api<ContinueItem[]>('/library/continue'), staleTime: 0 });
export const useHistory = () => useInfiniteQuery({
  queryKey: ['library', 'history'],
  queryFn: ({ pageParam }) => api<{ items: HistoryItem[]; next: number | null }>(`/library/history${queryString({ before: pageParam })}`),
  initialPageParam: null as number | null, getNextPageParam: (last) => last.next, staleTime: 0,
});
export const stateOptions = (type: MediaType, id: number) => queryOptions({
  queryKey: ['library', 'state', type, id], queryFn: () => api<TitleState>(`/library/state/${type}/${id}`), staleTime: 0,
});
export const useTitleState = (type: MediaType, id: number) => useQuery(stateOptions(type, id));

const LIST_NAMES: Record<LibraryList, string> = { watchlist: 'your watchlist', favorites: 'favourites' };

type Listable = Pick<LibraryItem, 'id' | 'type' | 'title' | 'year' | 'posterPath' | 'backdropPath' | 'rating'>;

export function useToggleList(list: LibraryList) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ item, add }: { item: Listable; add: boolean }) => api(`/library/lists/${list}/${item.type}/${item.id}`, { method: add ? 'PUT' : 'DELETE' }),
    onMutate: ({ item, add }) => {
      const key = ['library', list];
      const before = client.getQueryData<LibraryItem[]>(key);
      client.setQueryData<LibraryItem[]>(key, (old = []) => {
        const rest = old.filter((other) => !(other.id === item.id && other.type === item.type));
        const { id, type, title, year, posterPath, backdropPath, rating } = item;
        return add ? [{ id, type, title, year, posterPath, backdropPath, rating, addedAt: Date.now() }, ...rest] : rest;
      });
      return { before };
    },
    onError: (error, _variables, context) => {
      client.setQueryData(['library', list], context?.before);
      toast.error(messageOf(error));
    },
    onSuccess: (_result, { item, add }) => {
      toast(add ? `Added ${item.title} to ${LIST_NAMES[list]}` : `Removed ${item.title} from ${LIST_NAMES[list]}`);
      // For the next visit. A title that was just saved should not vanish from under the pointer.
      void client.invalidateQueries({ queryKey: ['library', 'recommended'], refetchType: 'none' });
    },
  });
}

/** Whether a title is saved, and a function that flips it. */
export function useSaved(list: LibraryList, item: Listable | undefined) {
  const { data } = useList(list);
  const { mutate } = useToggleList(list);
  const saved = !!item && !!data?.some((other) => other.id === item.id && other.type === item.type);
  return { saved, toggle: () => item && mutate({ item, add: !saved }) };
}

export function useLibraryMutation<Input>(request: (input: Input) => Promise<unknown>, success?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      if (success) toast(success);
      return client.invalidateQueries({ queryKey: ['library'] });
    },
  });
}

/* ---------- Discovery ---------- */

export interface DiscoveryTarget { type: MediaType; id: number; season: number | null; episode: number | null; showAll: boolean }

/** Fills in as add-ons answer. Each update replaces the one before, until `done` is set. */
export const useDiscovery = (target: DiscoveryTarget) => useQuery({
  queryKey: ['sources', target],
  queryFn: ({ client, queryKey, signal }) => apiStream<DiscoveryResult>('/discovery', { method: 'POST', body: { ...target, plays: browserFormats() }, signal }, (result) => {
    if (!signal.aborted) client.setQueryData(queryKey, result);
  }),
  // A search that was cut short is not worth keeping.
  staleTime: (query) => (query.state.data?.done ? 30 * MINUTE : 0),
  retry: false,
});

/** Subtitles from add-ons, for the file that is playing. Slower than the file itself, so they join later. */
export const useAddonSubtitles = (target: Omit<DiscoveryTarget, 'showAll'>, session: PlaybackSession | undefined) => useQuery({
  queryKey: ['subtitles', target, session?.fileName],
  queryFn: ({ client, queryKey, signal }) => apiStream<SubtitleSearch>('/resolution/subtitles', { method: 'POST', signal, body: { ...target, fileName: session!.fileName, sizeBytes: null } }, (result) => {
    if (!signal.aborted) client.setQueryData(queryKey, result);
  }),
  // An add-on that found nothing may have had a bad moment, so that answer is not kept. Nor is one that was cut short.
  enabled: !!session, retry: 1, refetchOnReconnect: false, staleTime: ({ state }) => (state.data?.done && state.data.tracks.length ? 30 * MINUTE : 0),
});

/* ---------- The streaming engine ---------- */

const ENGINE = ['engine'];
/** Changes are sent one after another, so a slow one can never undo a later one. */
const IN_ORDER = { mutationKey: ENGINE, scope: { id: 'engine' } };
type Sections = Partial<Omit<EngineConfig, 'version'>>;

export const useEngineState = () => useQuery({ queryKey: ENGINE, queryFn: ({ signal }) => api<EnginePayload>('/engine', { signal }) });
export const useEngineSaving = () => useIsMutating({ mutationKey: ENGINE }) > 0;

function useSettle() {
  const client = useQueryClient();
  return (payload: EnginePayload) => {
    // With more changes on the way, this answer is already out of date.
    if (client.isMutating({ mutationKey: ENGINE }) <= 1) client.setQueryData(ENGINE, payload);
    void client.invalidateQueries({ queryKey: ['sources'] });
    void client.invalidateQueries({ queryKey: ['versions'] });
  };
}

/** Saves whole sections of the active configuration. */
function useSaveEngine() {
  const client = useQueryClient();
  const settle = useSettle();
  return useMutation({
    ...IN_ORDER,
    mutationFn: (changes: Sections) => api<EnginePayload>('/engine', { method: 'PATCH', body: changes }),
    onSuccess: (payload, changes) => {
      settle(payload);
      if (changes.directories) void client.invalidateQueries({ queryKey: ['marketplace'] });
    },
    onError: (error) => {
      toast.error(messageOf(error));
      void client.invalidateQueries({ queryKey: ENGINE, exact: true });
    },
  });
}

/**
 * One section of the active configuration, and a function that changes it. Only for pages below the engine's own.
 * The change is given the latest state and shows at once, so two in quick succession never undo each other.
 */
export function useSection<K extends keyof Sections & keyof EngineConfig>(key: K): [EngineConfig[K], (change: (now: EngineConfig[K]) => EngineConfig[K]) => void] {
  const client = useQueryClient();
  const { data } = useEngineState();
  const { mutate } = useSaveEngine();
  return [data!.active.config[key], (change) => {
    void client.cancelQueries({ queryKey: ENGINE, exact: true });
    const now = client.getQueryData<EnginePayload>(ENGINE);
    if (!now) return;
    const next = change(now.active.config[key]);
    client.setQueryData<EnginePayload>(ENGINE, { ...now, active: { ...now.active, config: { ...now.active.config, [key]: next } } });
    mutate({ [key]: next } as Sections);
  }];
}

/** Everything that is more than a changed setting: connecting, installing, switching configurations. */
export function useEngineAction<Input = void>(request: (input: Input) => Promise<EnginePayload>, { success, inlineError = false, everything = false }: { success?: string; inlineError?: boolean; everything?: boolean } = {}) {
  const client = useQueryClient();
  const settle = useSettle();
  return useMutation({
    ...IN_ORDER,
    mutationFn: request,
    // Forms show the message next to the field instead, where it stays.
    ...(inlineError ? { onError: () => {} } : {}),
    onSuccess: (payload) => {
      settle(payload);
      if (success) toast(success);
      if (everything) void client.invalidateQueries({ queryKey: ['marketplace'] });
    },
  });
}

export const useMarketplace = () => useQuery({ queryKey: ['marketplace'], queryFn: ({ signal }) => api<MarketplacePayload>('/engine/marketplace', { signal }) });
/** Asking for the account also tests the connection, so the state shown elsewhere is read again. */
export const useServiceAccount = (id: ServiceId, enabled: boolean) => useQuery({
  queryKey: ['account', id], enabled,
  queryFn: async ({ client, signal }) => {
    const account = await api<ServiceAccount>(`/engine/services/${id}/account`, { signal });
    void client.invalidateQueries({ queryKey: ENGINE, exact: true });
    return account;
  },
});
