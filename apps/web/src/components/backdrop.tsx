import { Artwork } from './artwork';

/** Artwork behind a page. The sharp file can be over 2 MB, so a light one stands in until it is there. */
export function Backdrop({ path, eager }: { path: string | null; eager?: boolean }) {
  // It ends just above the edge of the fade laid over it, or a thin line of it would show there.
  const place = 'absolute inset-x-0 top-0 h-[calc(100%-3px)] w-full object-top';
  return (
    <>
      <Artwork path={path} kind="backdrop" alt="" sizes="640px" {...(eager ? { eager } : {})} className={place} />
      <Artwork path={path} kind="backdrop" alt="" sizes="100vw" className={place} />
    </>
  );
}
