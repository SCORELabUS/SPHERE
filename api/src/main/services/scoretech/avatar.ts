// Only the verified ID token can select a design or opt into the private photo endpoint.
// Keep the access token inside the server-side session, never in a browser profile.
export type AvatarGrant =
  | { kind: 'photo'; bearer: string }
  | { kind: 'preset'; assetId: string }
  | { kind: 'initials' | 'icon'; backgroundColor: string; foregroundColor: string; assetId?: string };

const color = (value: unknown): value is string =>
  typeof value === 'string' && /^(#[a-fA-F0-9]{6}|graphite|tentu|stone|lime|paper|charcoal|cyan|pink|purple|orange|black|white)$/.test(value);

export function avatarGrant(value: unknown, access: unknown): AvatarGrant | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, assetId, backgroundColor, foregroundColor } = value as Record<string, unknown>;
  if (kind === 'photo') {
    return typeof access === 'string' && access ? { kind, bearer: access } : null;
  }
  if (kind === 'preset' && typeof assetId === 'string' && /^(owl|fox|octopus|robot)$/.test(assetId))
    return { kind, assetId };
  if (!color(backgroundColor) || !color(foregroundColor)) return null;
  if (kind === 'initials') return { kind, backgroundColor, foregroundColor };
  if (kind === 'icon' && typeof assetId === 'string' &&
    /^(spark|rocket|heart|leaf|star|avatar-([1-46-9]|10))$/.test(assetId))
    return { kind, assetId, backgroundColor, foregroundColor };
  return null;
}

export async function sharedAvatar(
  grant: AvatarGrant | null | undefined, issuer: string, clientId: string, subject: string
) {
  if (!grant) return null;
  if (grant.kind !== 'photo') return grant;
  const url = new URL(issuer);
  if (!/\/auth\/realms\/[^/]+$/.test(url.pathname)) return null;
  url.pathname = url.pathname.replace(/\/auth\/realms\/[^/]+$/, '/api/account/v1/avatar');
  const response = await fetch(url.href, {
    headers: { Authorization: 'Bearer ' + grant.bearer },
    redirect: 'error', signal: AbortSignal.timeout(3500),
  });
  if ([204, 401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw Error('Identity unavailable: avatar retrieval failed');
  const data = await response.json() as Record<string, unknown>;
  if (data.subject !== subject || data.clientId !== clientId || typeof data.photo !== 'string' ||
      data.photo.length > 512000 || !/^[a-zA-Z0-9+/]+=*$/.test(data.photo)) return null;
  const bytes = Buffer.from(data.photo, 'base64');
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null;
  return { kind: 'photo' as const, imageUrl: 'data:image/webp;base64,' + data.photo };
}
