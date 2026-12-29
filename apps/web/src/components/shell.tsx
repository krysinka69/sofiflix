import { Menu, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { useProfile } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Lift } from './lift';
import { ProfileMenu } from './profile-menu';

interface Page { to: string; label: string; /** Another address that belongs to this page. */ also?: string }
const PAGES: Page[] = [
  { to: '/', label: 'Home' }, { to: '/movies', label: 'Movies', also: '/movie/' }, { to: '/tv', label: 'TV shows' }, { to: '/discover', label: 'Discover' },
  { to: '/watchlist', label: 'Watchlist' }, { to: '/history', label: 'History' }, { to: '/engine', label: 'Engine' }, { to: '/settings', label: 'Settings' },
];
/** The engine is shared, and only the main profile changes it. */
const usePages = () => { const main = useProfile().me?.main; return PAGES.filter(({ to }) => main || to !== '/engine'); };
const isOpen = ({ to, also }: Page, path: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`) || (!!also && path.startsWith(also)));

/** Every page opened by its address has the key “default”, so those are told apart by their address. */
const scrollKey = ({ key, pathname, search }: { key: string; pathname: string; search: string }) => (key === 'default' ? pathname + search : key);

/** A play button with a long shadow. The tab icon in public/icon.svg is the same drawing. */
const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={cn('[clip-path:inset(0_round_24%)]', className)}>
    <path d="M0 0H32V32H0Z" className="fill-action" />
    <g strokeWidth="2.6" strokeLinejoin="round"><path d="M11.2 24 24.6 16 44 35.4V44H31.2Z" fill="#8f1510" stroke="#8f1510" /><path d="M11.2 8V24L24.6 16Z" fill="#fff" stroke="#fff" /></g>
  </svg>
);
const Wordmark = () => <span className="inline-flex items-center gap-3 text-[19px] font-semibold tracking-[-0.03em] whitespace-nowrap [font-stretch:125%]"><Mark className="size-7" />Sofiflix</span>;

/** The main links, with one red line that slides to the current page. */
function Links({ path }: { path: string }) {
  const nav = useRef<HTMLElement>(null);
  const line = useRef<HTMLElement>(null);
  const pages = usePages();
  const active = pages.findIndex((page) => isOpen(page, path));
  useLayoutEffect(() => {
    const move = () => {
      const link = nav.current?.querySelectorAll('a')[active];
      if (!line.current) return;
      line.current.style.opacity = link ? '1' : '0';
      if (link) Object.assign(line.current.style, { translate: `${link.offsetLeft}px 0`, width: `${link.offsetWidth}px` });
    };
    move();
    void document.fonts.ready.then(move);
    window.addEventListener('resize', move);
    return () => window.removeEventListener('resize', move);
  }, [active]);
  return (
    <nav ref={nav} aria-label="Main" className="relative hidden h-16 items-center gap-5 min-[1100px]:flex xl:gap-7">
      {pages.map((page, index) => <Link key={page.to} to={page.to} aria-current={index === active ? 'page' : undefined} className={cn('flex h-16 items-center text-sm font-medium whitespace-nowrap transition-colors', index === active ? 'text-ink' : 'text-soft hover:text-ink')}>{page.label}</Link>)}
      <i ref={line} aria-hidden className="absolute bottom-0 left-0 z-10 h-0.5 bg-action transition-[translate,width,opacity] duration-500 ease-drive" />
    </nav>
  );
}

export function Shell() {
  const { pathname: path } = useLocation();
  const pages = usePages();
  const [menu, setMenu] = useState(false);
  const [top, setTop] = useState(true);
  // These pages start with a large picture, which the bar lies over.
  const picture = path === '/' || /^\/(movie|tv)\/\d+$/.test(path);

  useEffect(() => {
    document.documentElement.dataset['bar'] = 'top';
    const scroll = () => setTop(window.scrollY < 40);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    scroll();
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('keydown', key);
    return () => { document.documentElement.dataset['bar'] = 'none'; window.removeEventListener('scroll', scroll); window.removeEventListener('keydown', key); };
  }, []);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    document.documentElement.style.overflow = menu ? 'hidden' : '';
    return () => { document.documentElement.style.overflow = ''; };
  }, [menu]);

  const icon = 'grid size-11 place-items-center text-soft transition-colors hover:text-ink';
  return (
    <>
      <a href="#content" className="caps fixed top-3 left-3 z-50 -translate-y-20 bg-action px-5 py-3.5 text-white focus:translate-y-0">Skip to content</a>
      <header className={cn('sticky top-0 z-30 transition-colors duration-300', picture && top && !menu ? 'bg-transparent' : 'bg-ground')}>
        <div className="gutter flex h-16 items-center gap-6 xl:gap-10">
          <Link to="/" aria-label="Sofiflix, home" className="flex"><Wordmark /></Link>
          <Links path={path} />
          <div className="ml-auto flex items-center">
            <Link to="/search" aria-label="Search" title="Search" aria-current={path === '/search' ? 'page' : undefined} className={cn(icon, path === '/search' && 'text-ink')}><Search className="size-4" /></Link>
            <ProfileMenu className="min-[1100px]:-mr-2" />
            <button type="button" aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} onClick={() => setMenu(!menu)} className={cn(icon, 'min-[1100px]:hidden')}>{menu ? <X className="size-5.5" /> : <Menu className="size-5.5" />}</button>
          </div>
        </div>
        <i aria-hidden className={cn('scrolled absolute inset-x-0 bottom-0 h-0.5 bg-action', menu && 'invisible')} />
        {menu && (
          <nav aria-label="Main" className="gutter absolute inset-x-0 top-16 flex h-[calc(100dvh-4rem)] flex-col overflow-y-auto bg-ground pt-6 pb-8 min-[1100px]:hidden">
            {pages.map((page, index) => {
              const open = isOpen(page, path);
              return (
                <Link key={page.to} to={page.to} onClick={() => setMenu(false)} aria-current={open ? 'page' : undefined} style={{ animationDelay: `${index * 45}ms` } as CSSProperties} className={cn('display flex min-h-14 animate-arrive items-center gap-4 text-[34px]', open ? 'text-ink' : 'text-soft')}>
                  {open && <i aria-hidden className="h-1 w-8 bg-action" />}{page.label}
                </Link>
              );
            })}
          </nav>
        )}
      </header>
      <main id="content" tabIndex={-1} className={cn('min-h-[calc(100dvh-4rem)] overflow-x-clip pb-28 outline-none', picture && '-mt-16')}><Outlet /></main>
      <ScrollRestoration getKey={scrollKey} />
    </>
  );
}

/** Tabs for a page with sections: at the side on wide screens, scrolling sideways on phones. */
export function SectionTabs({ label, base, sections }: { label: string; base: string; sections: Record<string, readonly [string, ...unknown[]]> }) {
  const tabs = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // Bring the open one into view where they scroll.
  useEffect(() => { tabs.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [pathname]);
  return (
    <nav ref={tabs} aria-label={label} className="no-scrollbar -mx-(--gutter) flex gap-6 overflow-x-auto px-(--gutter) lg:sticky lg:top-28 lg:mx-0 lg:flex-col lg:gap-0 lg:self-start lg:px-0">
      {Object.entries(sections).map(([key, [name]]) => (
        <NavLink
          key={key} to={`${base}/${key}`}
          className={({ isActive }) => cn('shrink-0 border-b-2 py-3 text-[15px] font-medium transition-colors lg:border-b-0 lg:border-l-2 lg:py-2.5 lg:pl-4', isActive ? 'border-action text-ink' : 'border-transparent text-faint hover:text-ink lg:border-line')}
        >{name}</NavLink>
      ))}
    </nav>
  );
}

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="gutter flex flex-wrap items-end justify-between gap-x-8 gap-y-5 pt-8 pb-9 sm:pt-12">
      <Lift key={title} text={title} className="text-title" />
      {children}
    </header>
  );
}
