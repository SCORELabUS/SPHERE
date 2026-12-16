import mongoose, { Schema } from 'mongoose';

// A pricing a user keeps among their favorites, to find it again without remembering
// where it lives. Bound to the pricing's identity (pricingId), so it survives renames and
// collection moves; the delete hooks of PricingMongoose drop it with the pricing.
const pricingFavoriteSchema = new Schema(
  {
    _userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    pricingId: { type: Schema.Types.ObjectId, ref: 'PricingIdentity', required: true },
  },
  { timestamps: true }
);

pricingFavoriteSchema.index({ _userId: 1, pricingId: 1 }, { unique: true });
pricingFavoriteSchema.index({ _userId: 1, createdAt: -1 });
pricingFavoriteSchema.index({ pricingId: 1 });

const pricingFavoriteModel = mongoose.model('PricingFavorite', pricingFavoriteSchema, 'pricingFavorites');

export default pricingFavoriteModel;
