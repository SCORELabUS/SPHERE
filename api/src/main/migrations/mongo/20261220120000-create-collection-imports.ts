import { type Connection } from 'mongoose';
import CollectionImportMongoose from '../../repositories/mongoose/models/CollectionImportMongoose';

export async function up(connection: Connection): Promise<void> {
  const CollectionImport = connection.models.CollectionImport ||
    connection.model('CollectionImport', CollectionImportMongoose.schema, 'collectionImports');

  await CollectionImport.collection.createIndex({ _userId: 1, createdAt: -1 });
  await CollectionImport.collection.createIndex({ status: 1, createdAt: 1 });
  await CollectionImport.collection.createIndex({ _collectionId: 1 });
  await CollectionImport.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

export async function down(connection: Connection): Promise<void> {
  await connection.db?.collection('collectionImports').drop().catch(() => undefined);
}
