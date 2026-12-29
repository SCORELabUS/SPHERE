import { type Connection } from 'mongoose';
import UserAiModelsMongoose from '../../repositories/mongoose/models/UserAiModelsMongoose';

export async function up(connection: Connection): Promise<void> {
  const UserAiModels = connection.models.UserAiModels ||
    connection.model('UserAiModels', UserAiModelsMongoose.schema, 'userAiModels');

  await UserAiModels.collection.createIndex({ _userId: 1 }, { unique: true });
}

export async function down(connection: Connection): Promise<void> {
  await connection.db?.collection('userAiModels').drop().catch(() => undefined);
}
