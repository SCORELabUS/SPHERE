import { type Connection } from 'mongoose';
import PricingFavoriteMongoose from '../../repositories/mongoose/models/PricingFavoriteMongoose';

export async function up(connection: Connection): Promise<void> {
  const PricingFavorite = connection.models.PricingFavorite ||
    connection.model('PricingFavorite', PricingFavoriteMongoose.schema, 'pricingFavorites');

  await PricingFavorite.collection.createIndex({ _userId: 1, pricingId: 1 }, { unique: true });
  await PricingFavorite.collection.createIndex({ _userId: 1, createdAt: -1 });
  await PricingFavorite.collection.createIndex({ pricingId: 1 });
}

export async function down(connection: Connection): Promise<void> {
  await connection.db?.collection('pricingFavorites').drop().catch(() => undefined);
}
