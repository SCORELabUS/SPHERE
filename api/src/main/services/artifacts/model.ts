import { compareVersionsNewestFirst } from '../../utils/version-order';
import { publicVersion } from './rules';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { generateSlug } from '../../utils/slug-manager';
import { formats } from './formats';
import type { EntityPermissions } from '../../types/models/EntityPermission';

export interface Release {
  id: string;
  version: string;
  content: string;
  private: boolean;
  createdAt: Date;
  addedAt?: Date;
  author: string;
  mergedFrom?: number;
}
export interface Proposal {
  number: number;
  author: string;
  title: string;
  baseId: string;
  createdAt?: Date;
  content: string;
  sourceId?: string;
  sourceVersion?: string;
  state: 'open' | 'merged' | 'withdrawn' | 'rejected';
  reason?: string;
}
export interface Artifact {
  _id: string;
  kind: keyof typeof formats;
  organizationId: string;
  collectionId: string | null;
  slug: string;
  name: string;
  description: string;
  badgeIds: string[];
  unlisted: boolean;
  revision: number;
  versions: Release[];
  followers: string[];
  links: { token: string; versionId?: string }[];
  grants: Record<string, EntityPermissions>;
  proposals: Proposal[];
  origin?: { id: string; versionId: string };
}
export const artifacts = () => mongoose.connection.db!.collection<Artifact>('artifacts');
export const newId = () => randomBytes(12).toString('hex');
export function check(
  condition: unknown,
  message = 'INVALID DATA: Invalid request'
): asserts condition {
  if (!condition) throw new Error(message);
}
export function id(value: unknown) {
  check(typeof value === 'string' && /^[a-f0-9]{24}$/.test(value));
  return value;
}
export function label(value: unknown, max = 120) {
  check(
    typeof value === 'string' && value.trim() && value.trim().length <= max,
    'INVALID DATA: Missing or invalid label'
  );
  return value.trim();
}
export function metadata(input: Record<string, unknown>) {
  const name = label(input.name);
  const slug = generateSlug(name);
  check(
    slug && typeof input.description === 'string' && input.description.length <= 1000,
    'INVALID DATA: Invalid name or description'
  );
  check(typeof input.unlisted === 'boolean');
  return {
    name,
    slug,
    description: input.description.trim(),
    unlisted: input.unlisted,
  };
}
export function release(
  a: Pick<Artifact, 'kind' | 'versions'>,
  input: Record<string, unknown>,
  author: string
) {
  const version = label(input.version, 64);
  check(/^[\w.-]+$/.test(version) && !/^\.+$/.test(version), 'INVALID DATA: Invalid version label');
  check(!a.versions.some(v => v.version === version), 'CONFLICT: Version already exists');
  check(input.private === undefined || typeof input.private === 'boolean');
  const addedAt = new Date();
  let createdAt = addedAt;
  if (input.createdAt !== undefined) {
    const value = input.createdAt;
    const invalid = 'INVALID DATA: Choose a valid release date and time up to now';
    check(
      input.action === 'publish' &&
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value),
      invalid
    );
    createdAt = new Date(value);
    check(
      Number.isFinite(createdAt.getTime()) &&
        createdAt <= addedAt &&
        createdAt.toISOString() === value.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z'),
      invalid
    );
  }
  const result: Release = {
    id: newId(),
    version,
    createdAt,
    addedAt,
    content: formats[a.kind].validate(input.content),
    author,
    private: input.private === true,
  };
  a.versions.push(result);
  a.versions.sort(compareVersionsNewestFirst);
  return result;
}
export function visible(a: Artifact, privateRead: boolean, listing = false) {
  return a.versions.filter(v => privateRead || (publicVersion(v) && !(listing && a.unlisted)));
}
export function sharedVersions(a: Artifact, token: string) {
  const link = a.links.find(l => l.token === token);
  return link
    ? visible(a, false)
        .filter(v => !link.versionId || v.id === link.versionId)
        .map(({ version, content, createdAt }) => ({ version, content, createdAt }))
    : [];
}
