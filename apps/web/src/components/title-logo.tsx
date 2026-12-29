import { useState, type ReactNode } from 'react';
import { imageUrl } from '@/lib/images';
import { cn } from '@/lib/utils';

/** Some logos are black, which nobody would see on a dark picture. */
function isDark(image: HTMLImageElement): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = Math.max(1, Math.round((48 * image.naturalHeight) / image.naturalWidth));
  const context = canvas.getContext('2d');
  if (!context) return false;
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let [light, solid] = [0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const weight = data[i + 3]! / 255;
      light += (data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11) * weight;
      solid += weight;
    }
    return solid > 0 && light / solid < 50;
  } catch {
    return false;
  }
}

/** Sharp at the largest size shown here. The originals can be 12 MB. */
export const logoUrl = (path: string) => imageUrl(path, 780);

interface Props { path: string | null; title: string; className?: string; /** It is the main heading of the page. */ heading?: boolean; /** Stands in when there is no logo, or it does not load. */ children: ReactNode }

/** The title in its own lettering. */
export const TitleLogo = (props: Props) => <Logo key={props.path} {...props} />;

function Logo({ path, title, className, heading, children }: Props) {
  const [state, setState] = useState<'loading' | 'fine' | 'dark' | 'failed'>('loading');
  if (!path || state === 'failed') return children;
  const image = (
    <img
      src={logoUrl(path)} alt={title} crossOrigin="anonymous" draggable={false} onLoad={(event) => setState(isDark(event.currentTarget) ? 'dark' : 'fine')} onError={() => setState('failed')}
      className={cn('object-contain transition-opacity duration-300', className, state === 'loading' && 'opacity-0', state === 'dark' && 'brightness-0 invert')}
    />
  );
  return heading ? <h1>{image}</h1> : image;
}
