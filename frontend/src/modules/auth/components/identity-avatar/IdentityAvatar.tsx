import { useContext, useState, type CSSProperties, type ReactNode } from 'react';
import { LuHeart, LuLeaf, LuRocket, LuSparkles, LuStar, LuBot, LuBird, LuCat, LuFish } from 'react-icons/lu';
import { avatarArtwork } from './avatar-assets';
import { AvatarContext } from './AvatarContext';

const icons = new Map(Object.entries({
  spark: LuSparkles, rocket: LuRocket, heart: LuHeart, leaf: LuLeaf, star: LuStar,
  owl: LuBird, fox: LuCat, octopus: LuFish, robot: LuBot,
}));
const palette = new Map(Object.entries({
  graphite: '#212529', tentu: '#be1d37', stone: '#68737d', lime: '#ffd900', paper: '#ffffff',
  charcoal: '#343a40', cyan: '#00a6bf', pink: '#e472a8', purple: '#7654b2',
  orange: '#fa520f', black: '#000000', white: '#ffffff',
}));
const color = (value: string, fallback: string) =>
  /^#[a-f0-9]{6}$/i.test(value) ? value : palette.get(value) ?? fallback;

export function IdentityAvatar({ fallback, className, style }: {
  fallback: ReactNode; className: string; style?: CSSProperties;
}) {
  const avatar = useContext(AvatarContext);
  const [failed, setFailed] = useState<string>();
  const fg = color(avatar?.foregroundColor ?? '', '#ffffff');
  const id = avatar?.assetId ?? '';
  const Icon = icons.get(id);
  const artwork = avatar?.kind === 'icon' && Object.prototype.hasOwnProperty.call(avatarArtwork, id) ? avatarArtwork[id] : '';
  const photo = avatar?.kind === 'photo' && avatar.imageUrl?.startsWith('data:image/webp;base64,')
    ? avatar.imageUrl : '';
  const src = artwork ? 'data:image/svg+xml;utf8,' + encodeURIComponent(artwork.replace(/currentColor/g, fg)) : photo;
  const size = artwork ? '78%' : '100%';
  const colors = avatar ? { backgroundColor: color(avatar.backgroundColor ?? '', '#be1d37'), color: fg } : {};
  return (
    <span aria-hidden="true" className={className} style={{ ...style, ...colors, overflow: 'hidden' }}>
      {src && src !== failed ? (
        <img src={src} alt="" onError={() => setFailed(src)} style={{ width: size, height: size, objectFit: 'cover' }} />
      ) : Icon ? <Icon size="65%" /> : fallback}
    </span>
  );
}
