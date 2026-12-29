/*
 * A small stand-in for TMDB, for automated tests and for working on the
 * interface without an API key. It is never bundled into the app: the worker
 * only talks to it when TMDB_API_BASE points here, which `dev:fixtures` does.
 */
const GENRES = {
  movie: [[28, 'Action'], [12, 'Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [18, 'Drama'], [14, 'Fantasy'], [27, 'Horror'], [9648, 'Mystery'], [10749, 'Romance'], [878, 'Science Fiction'], [53, 'Thriller'], [10752, 'War']],
  tv: [[10759, 'Action & Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [18, 'Drama'], [9648, 'Mystery'], [10765, 'Sci-Fi & Fantasy'], [10768, 'War & Politics']],
};

const m = (id, title, date, vote, genres, runtime, poster, backdrop, overview, extra = {}) =>
  ({ id, title, date, vote, genres, runtime, poster, backdrop, overview, ...extra });

export const MOVIES = [
  m(693134, 'Dune: Part Two', '2024-02-27', 8.2, [878, 12], 167, '1pdfLvkbY9ohJlCjQH2CZjjYVvJ', 'xOMo8BRK7PfcJv9JCnx7s5hj0PX', 'Paul Atreides joins the Fremen and sets out against the people who destroyed his family.', { director: 'Denis Villeneuve', tagline: 'Long live the fighters.' }),
  m(157336, 'Interstellar', '2014-11-05', 8.4, [12, 18, 878], 169, 'gEU2QniE6E77NI6lCU6MxlNBvIx', 'rAiYTfKGqDCRIIqo664sY9XZIvQ', 'A crew travels through a wormhole near Saturn to look for a planet people could live on.', { director: 'Christopher Nolan', tagline: 'Mankind was born on Earth. It was never meant to die here.' }),
  m(335984, 'Blade Runner 2049', '2017-10-04', 7.6, [878, 18], 164, 'gajva2L0rPYkEWjzgFlBXCAVBE5', 'ilRyazdMJwN05exqhwK4tMKBYZs', 'A new blade runner uncovers a secret that sends him looking for Rick Deckard.', { director: 'Denis Villeneuve' }),
  m(872585, 'Oppenheimer', '2023-07-19', 8.1, [18, 10752], 181, '8Gxv8gSFCU0XGDykEGv7zR1n2ua', 'fm6KqXpk3M2HVveHwCrBSSBaO0V', 'The physicist who led the making of the atomic bomb, and what it cost him.', { director: 'Christopher Nolan' }),
  m(129, 'Spirited Away', '2001-07-20', 8.5, [16, 14], 125, '39wmItIWsg5sZMyRUHLkWBcuVCM', 'Ab8mkHmkYADjU7wQiOkia9BzGvS', 'A girl wanders into a world of spirits and has to work to free her parents.', { original: '千と千尋の神隠し', language: 'ja', director: 'Hayao Miyazaki' }),
  m(496243, 'Parasite', '2019-05-30', 8.5, [35, 53, 18], 133, '7IiTTgloJzvGI1TAYymCfbfl3vT', 'TU9NIjwzjoKPwQHoHshkFcQUCG', 'A family without work talks its way, one by one, into the home of a rich one.', { original: '기생충', language: 'ko', director: 'Bong Joon Ho' }),
  m(27205, 'Inception', '2010-07-15', 8.4, [28, 878, 12], 148, '9gk7adHYeDvHkCSEqAvQNLV5Uge', 's3TBrRGB1iav7gFOCNx3H31MoES', 'A thief who steals ideas from dreams is asked to plant one instead.', { director: 'Christopher Nolan' }),
  m(569094, 'Spider-Man: Across the Spider-Verse', '2023-05-31', 8.4, [16, 28, 12], 140, '8Vt6mWEReuy4Of61Lnj5Xj704m8', '4HodYYKEIsGOdinkGi2Ucz6X9i0', 'Miles Morales meets a society of Spider-People and falls out with them.'),
  m(346698, 'Barbie', '2023-07-19', 7.0, [35, 12], 114, 'iuFNMS8U5cb6xfzi51Dbkovj7vM', 'nHf61UzkfFno5X1ofIhugCPus2R', 'Barbie and Ken leave Barbie Land and find out what the real world is like.'),
  m(155, 'The Dark Knight', '2008-07-16', 8.5, [18, 28, 80], 152, 'qJ2tW6WMUDux911r6m7haRef0WH', 'nMKdUUepR0i5zn0y1T4CsSB5chy', 'Batman faces a criminal who wants nothing except chaos.', { director: 'Christopher Nolan' }),
  m(603, 'The Matrix', '1999-03-31', 8.2, [28, 878], 136, 'f89U3ADr1oiB1s9GkdPOEpXUk5H', 'icmmSD4vTTDKOq2vvdulafOGw93', 'A programmer learns that the world he knows is a simulation.'),
  m(550, 'Fight Club', '1999-10-15', 8.4, [18], 139, 'pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK', 'hZkgoQYus5vegHoetLkCJzb17zJ', 'An office worker who cannot sleep starts an underground club with a soap maker.'),
  m(680, 'Pulp Fiction', '1994-09-10', 8.5, [53, 80], 154, 'd5iIlFn5s0ImszYzBPb8JPIfbXD', 'suaEOtk1N1sgg2MTM7oZd2cfVp3', 'Two hitmen, a boxer and a gangster’s wife cross paths in Los Angeles.'),
  m(238, 'The Godfather', '1972-03-14', 8.7, [18, 80], 175, '3bhkrj58Vtu7enYsRolD1fZdja1', 'tmU7GeKVybMWFButWEGl2M4GeiP', 'The youngest son of a crime family is drawn into the business he wanted no part of.'),
  m(278, 'The Shawshank Redemption', '1994-09-23', 8.7, [18, 80], 142, 'q6y0Go1tsGEsmtFryDOJo3dEmqu', 'kXfqcdQKsToO0OUXHcrrNCHDBzO', 'A banker sentenced to life makes a friend in prison and keeps his hope.'),
  m(13, 'Forrest Gump', '1994-06-23', 8.5, [35, 18, 10749], 142, 'arw2vcBveWOVZr6pxd9XTd1TdQa', '7c9UVPPiTPltouxRVY6N9uugaVA', 'A man with a low IQ is present at some of the great events of his century.'),
  m(76341, 'Mad Max: Fury Road', '2015-05-13', 7.6, [28, 12, 878], 121, 'hA2ple9q4qnwxp3hKVNhroipsir', null, 'Two rebels cross a desert at speed with an army behind them.'),
  m(438631, 'Dune', '2021-09-15', 7.8, [878, 12], 155, 'd5NXSklXo0qyIYkgV94XAgMIckC', 'jYEW5xZkZk2WTrdbMGAPFuBqbDc', 'A gifted young man travels to the most dangerous planet there is.', { director: 'Denis Villeneuve' }),
  m(10331, 'Night of the Living Dead', '1968-10-04', 7.6, [27, 53], 96, 'rb2NWyb008u1EcKCOyXs2Nmj0ra', null, 'Strangers shelter in a farmhouse while the dead outside try to get in.', { director: 'George A. Romero', tagline: 'They won’t stay dead!' }),
  m(3085, 'His Girl Friday', '1940-01-18', 7.4, [35, 10749], 92, null, null, 'An editor uses one last story to keep his ex-wife and best reporter from remarrying.', { director: 'Howard Hawks' }),
];

const s = (id, name, date, vote, genres, seasons, poster, backdrop, overview, extra = {}) =>
  ({ id, name, date, vote, genres, seasons, poster, backdrop, overview, ...extra });

export const SHOWS = [
  s(95396, 'Severance', '2022-02-17', 8.4, [18, 9648, 10765], [9, 10], 'pPHpeI2X1qEd1CS1SeyrdhZ4qnT', 'ixgFmf1X59PUZam2qbAfskx2gQr', 'Office workers have their memories split between work and home.', { network: 'Apple TV+' }),
  s(126308, 'Shōgun', '2024-02-27', 8.5, [18, 10768], [10], '7O4iVfOMQmdCSxhOg1WnzG1AgYT', '5zmiBoMzeeVdQ62no55JOJMY498', 'A shipwrecked English sailor lands in the middle of a struggle for power in Japan.', { network: 'FX', aliases: ['Shogun'] }),
  s(100088, 'The Last of Us', '2023-01-15', 8.5, [18, 10765], [9, 7], 'uKvVjHNqB5VmOrdxqAt2F7J78ED', 'uDgy6hyPd82kOHh6I95FLtLnj6p', 'A smuggler takes a girl across what is left of the United States.', { network: 'HBO' }),
  s(1396, 'Breaking Bad', '2008-01-20', 8.9, [18, 80], [7, 13, 13, 13, 16], 'ggFHVNu6YYI5L9pCfOacjizRGt', 'tsRy63Mu5cu8etL1X7ZLyf7UP1M', 'A chemistry teacher with cancer starts making methamphetamine.', { network: 'AMC', status: 'Ended' }),
  s(94997, 'House of the Dragon', '2022-08-21', 8.3, [10765, 18], [10, 8], 'z2yahl2uefxDCl0nogcRBstwruJ', 'etj8E2o0Bud0HkONVQPjyCkIvpv', 'The Targaryens fight each other for the throne.', { network: 'HBO' }),
  s(1399, 'Game of Thrones', '2011-04-17', 8.5, [10765, 18], [10, 10, 10, 10, 10, 10, 7, 6], '1XS1oqL89opfnbLl8WnZY1O1uJx', '2OMB0ynKlyIenMJWI2Dy9IWT4c', 'Noble families fight for control of Westeros.', { network: 'HBO', status: 'Ended' }),
  s(66732, 'Stranger Things', '2016-07-15', 8.6, [18, 10765, 9648], [8, 9, 8, 9], '49WJfeN0moxb9IPfGn8AIqMGskD', '56v2KjBlU4XaOv9rVYEQypROD7P', 'A boy disappears, and his town turns out to have a secret underneath it.', { network: 'Netflix' }),
  s(136315, 'The Bear', '2022-06-23', 8.2, [35, 18], [8, 10], 'sHFlbKS3WLqMnp9t2ghADIJFnuQ', null, 'A fine-dining chef comes home to run his family’s sandwich shop.', { network: 'Hulu' }),
  s(60625, 'Rick and Morty', '2013-12-02', 8.7, [16, 35, 10765], [11, 10, 10], 'gdIrmf2DdY5mgN6ycVP0XlzKzbE', 'rBF8wVQN8hTWHspVZBlI3h7HZJ', 'A scientist drags his grandson through dangerous dimensions.', { network: 'Adult Swim' }),
  s(1438, 'The Wire', '2002-06-02', 8.6, [80, 18], [13, 12, 12, 13, 10], '4lbclFySvugI51fwsyxBTOm4DqK', 'layPSOJGckJv3PXZDIVluMq69mn', 'Baltimore, seen by its police, its dealers and everyone between them.', { network: 'HBO', status: 'Ended' }),
  s(2316, 'The Office', '2005-03-24', 8.6, [35], [6, 22, 25], '7DJKHzAi83BmQrWLrYYOqcoKfhR', 'mLyW3UTgi2lsMdtueYODcfAB9Ku', 'A documentary crew films the staff of a paper company.', { network: 'NBC', status: 'Ended' }),
  s(44217, 'Vikings', '2013-03-03', 8.1, [10759, 18, 10768], [9, 10, 10], 'bQLrHIRNEkE3PdIWQrZHynQZazu', 'lHe8iwM4Cdm6RSEiara4PN8ZcBd', 'A Norse farmer becomes a raider and then a king.', { network: 'History', status: 'Ended' }),
];

const image = (name) => (name ? `/${name}.jpg` : null);
const listMovie = (x) => ({ id: x.id, media_type: 'movie', title: x.title, release_date: x.date, poster_path: image(x.poster), backdrop_path: image(x.backdrop), vote_average: x.vote, vote_count: 9000, popularity: 50, overview: x.overview, genre_ids: x.genres });
const listShow = (x) => ({ id: x.id, media_type: 'tv', name: x.name, first_air_date: x.date, poster_path: image(x.poster), backdrop_path: image(x.backdrop), vote_average: x.vote, vote_count: 9000, popularity: 50, overview: x.overview, genre_ids: x.genres });
const page = (results, number = 1, size = 20) => ({ page: number, total_pages: Math.max(1, Math.ceil(results.length / size)), total_results: results.length, results: results.slice((number - 1) * size, number * size) });
const rotate = (list, by) => [...list.slice(by), ...list.slice(0, by)];
const genresOf = (type, ids) => ids.map((id) => GENRES[type].find(([g]) => g === id)).filter(Boolean).map(([id, name]) => ({ id, name }));
const cast = (key) => Array.from({ length: 8 }, (_, i) => ({ id: 1000 + i, name: `Cast Member ${i + 1}`, character: `Character ${i + 1}`, profile_path: null, roles: [{ character: `Character ${i + 1}` }], key }));
const video = { key: 'dQw4w9WgXcQ', site: 'YouTube', name: 'Official Trailer', type: 'Trailer', official: true };

/** Real IMDb ids where a test or an add-on needs them. The rest are made up. */
const IMDB = { 693134: 'tt15239678', 95396: 'tt11280740' };
const imdb = (id) => IMDB[id] ?? `tt${id}`;

function movie(x) {
  const similar = MOVIES.filter((o) => o.id !== x.id && o.genres.some((g) => x.genres.includes(g)));
  return {
    ...listMovie(x), original_title: x.original ?? x.title, original_language: x.language ?? 'en', tagline: x.tagline ?? '', runtime: x.runtime, status: 'Released',
    genres: genresOf('movie', x.genres), credits: { cast: cast(x.id), crew: x.director ? [{ id: 1, name: x.director, job: 'Director', profile_path: null }] : [] },
    videos: { results: [video] }, images: { backdrops: [] }, similar: { results: similar.map(listMovie) }, recommendations: { results: rotate(similar, 1).map(listMovie) },
    external_ids: { imdb_id: imdb(x.id), tvdb_id: null }, alternative_titles: { titles: [] }, release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }] },
  };
}

function show(x) {
  const last = x.seasons.length;
  const similar = SHOWS.filter((o) => o.id !== x.id && o.genres.some((g) => x.genres.includes(g)));
  return {
    ...listShow(x), original_name: x.name, original_language: 'en', tagline: '', last_air_date: '2025-03-20', status: x.status ?? 'Returning Series', episode_run_time: [50],
    genres: genresOf('tv', x.genres), networks: [{ name: x.network }], created_by: [{ id: 2, name: 'Show Creator', profile_path: null }],
    seasons: x.seasons.map((count, i) => ({ season_number: i + 1, name: `Season ${i + 1}`, episode_count: count, air_date: `${Number(x.date.slice(0, 4)) + i}-02-17`, poster_path: image(x.poster) })),
    last_episode_to_air: { season_number: last, episode_number: x.seasons[last - 1] }, next_episode_to_air: null, aggregate_credits: { cast: cast(x.id) },
    videos: { results: [video] }, images: { backdrops: [] }, similar: { results: similar.map(listShow) }, recommendations: { results: rotate(similar, 1).map(listShow) },
    external_ids: { imdb_id: imdb(x.id), tvdb_id: x.id }, alternative_titles: { results: (x.aliases ?? []).map((title) => ({ title })) }, content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] },
  };
}

function season(x, number) {
  const count = x.seasons[number - 1];
  if (!count) return null;
  return {
    season_number: number, name: `Season ${number}`, overview: '', poster_path: image(x.poster),
    episodes: Array.from({ length: count }, (_, i) => ({
      id: x.id * 1000 + number * 100 + i, season_number: number, episode_number: i + 1, name: `Chapter ${i + 1}`, overview: `What happens in episode ${i + 1} of season ${number}.`,
      air_date: `${Number(x.date.slice(0, 4)) + number - 1}-03-${String((i % 28) + 1).padStart(2, '0')}`, runtime: 50, still_path: image(x.backdrop), vote_average: 8.1,
    })),
  };
}

const LIST_OFFSETS = { trending: 0, popular: 4, top_rated: 9, upcoming: 13, now_playing: 6, on_the_air: 3 };

/** Answers a TMDB path the way TMDB would, or returns null for a 404. */
export function answer(path, params) {
  const number = Number(params.get('page') ?? 1);
  let match;
  if (path === '/configuration') return { images: {} };
  if ((match = /^\/genre\/(movie|tv)\/list$/.exec(path))) return { genres: GENRES[match[1]].map(([id, name]) => ({ id, name })) };
  if ((match = /^\/trending\/(movie|tv)\/week$/.exec(path))) return page(match[1] === 'movie' ? MOVIES.map(listMovie) : SHOWS.map(listShow), number);
  if ((match = /^\/(movie|tv)\/(popular|top_rated|upcoming|now_playing|on_the_air)$/.exec(path))) {
    const by = LIST_OFFSETS[match[2]];
    return page(match[1] === 'movie' ? rotate(MOVIES, by).map(listMovie) : rotate(SHOWS, by % SHOWS.length).map(listShow), number);
  }
  if ((match = /^\/discover\/(movie|tv)$/.exec(path))) {
    const genre = Number(params.get('with_genres')) || null;
    const year = params.get('primary_release_year') ?? params.get('first_air_date_year');
    let list = (match[1] === 'movie' ? MOVIES : SHOWS).filter((x) => (!genre || x.genres.includes(genre)) && (!year || x.date.startsWith(year)) && x.vote >= Number(params.get('vote_average.gte') ?? 0));
    const sort = params.get('sort_by') ?? '';
    if (sort.startsWith('vote_average')) list = [...list].sort((a, b) => b.vote - a.vote);
    if (/date\.desc/.test(sort)) list = [...list].sort((a, b) => b.date.localeCompare(a.date));
    if (/date\.asc/.test(sort)) list = [...list].sort((a, b) => a.date.localeCompare(b.date));
    return page(list.map(match[1] === 'movie' ? listMovie : listShow), number);
  }
  if ((match = /^\/search\/(movie|tv|multi)$/.exec(path))) {
    const q = (params.get('query') ?? '').toLowerCase();
    const year = params.get('primary_release_year') ?? params.get('first_air_date_year');
    const hit = (name, date) => name.toLowerCase().includes(q) && (!year || date.startsWith(year));
    const movies = match[1] !== 'tv' ? MOVIES.filter((x) => hit(x.title, x.date)).map(listMovie) : [];
    const shows = match[1] !== 'movie' ? SHOWS.filter((x) => hit(x.name, x.date)).map(listShow) : [];
    return page([...movies, ...shows], number);
  }
  if ((match = /^\/tv\/(\d+)\/season\/(\d+)\/episode\/(\d+)$/.exec(path))) {
    const found = SHOWS.find((x) => x.id === Number(match[1]));
    const episode = found && season(found, Number(match[2]))?.episodes.find((e) => e.episode_number === Number(match[3]));
    return episode ? { ...episode, external_ids: { tvdb_id: null } } : null;
  }
  if ((match = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(path))) {
    const found = SHOWS.find((x) => x.id === Number(match[1]));
    return found ? season(found, Number(match[2])) : null;
  }
  if ((match = /^\/(movie|tv)\/(\d+)\/recommendations$/.exec(path))) {
    const found = (match[1] === 'movie' ? MOVIES : SHOWS).find((x) => x.id === Number(match[2]));
    return found ? page((match[1] === 'movie' ? movie(found) : show(found)).recommendations.results, number) : null;
  }
  if ((match = /^\/(movie|tv)\/(\d+)$/.exec(path))) {
    const found = (match[1] === 'movie' ? MOVIES : SHOWS).find((x) => x.id === Number(match[2]));
    return found ? (match[1] === 'movie' ? movie(found) : show(found)) : null;
  }
  return null;
}
