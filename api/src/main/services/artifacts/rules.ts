import { randomBytes } from 'node:crypto';

export const ANONYMOUS_TOKEN_BYTES = 24;
export const ANONYMOUS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
export const MAX_ARTIFACT_LINKS = 20;
export const anonymousToken = () => randomBytes(ANONYMOUS_TOKEN_BYTES).toString('base64url');

export function publicVersion(v: { private?: boolean }) {
  return v.private !== true;
}

export function canSeeProposal(
  author: string,
  userId: string,
  reader: boolean,
  maintainer: boolean
) {
  return maintainer || (reader && author === userId);
}

// Only a publisher who can inspect the actual target can review a merge.
export async function canMaintain(
  hasPrivate: boolean,
  readsPrivate: boolean,
  mayPublish: () => Promise<boolean> | boolean
) {
  return (readsPrivate || !hasPrivate) && (await mayPublish());
}
