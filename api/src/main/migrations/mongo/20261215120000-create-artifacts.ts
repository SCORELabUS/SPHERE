import type { Connection } from 'mongoose';

export async function up(connection: Connection) {
  const artifacts = connection.collection('artifacts');
  await artifacts.createIndex({ organizationId: 1, kind: 1, slug: 1 }, { unique: true });
  await artifacts.createIndex({ collectionId: 1 });
  await artifacts.createIndex({ 'links.token': 1 }, { sparse: true, unique: true });
}
export async function down(connection: Connection) {
  await connection.collection('artifacts').drop();
}
