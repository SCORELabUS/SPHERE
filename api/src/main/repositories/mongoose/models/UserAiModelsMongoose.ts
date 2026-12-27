import mongoose, { Schema } from 'mongoose';
import { REASONING_LEVELS } from '../../../services/ai-providers/reasoning';

// The language models a user brings: the providers they connect and the model each
// feature uses. One document per user, so saving, assigning and removing are single
// atomic writes. A provider is an OpenAI-compatible API with, if it needs one, an API
// key, stored sealed (services/ai-providers/secret-box.ts) and never sent back; only its
// last characters are kept in the clear, to tell keys apart.
const sealedSecretSchema = new Schema(
  {
    v: { type: Number, required: true },
    iv: { type: String, required: true },
    ciphertext: { type: String, required: true },
    tag: { type: String, required: true },
  },
  { _id: false }
);

const providerSchema = new Schema({
  name: { type: String, required: true },
  // The preset it was added with (openai, anthropic, custom...): only for its label.
  // Named `kind` because Mongoose reads `type` as a declaration.
  kind: { type: String, required: true, default: 'custom' },
  baseUrl: { type: String, required: true },
  apiKey: { type: sealedSecretSchema, default: null },
  apiKeyLast4: { type: String, default: null },
  // The models of it the user has picked, the latest first.
  models: { type: [String], default: [] },
  // Moves on when its address or key change, so the sessions issued before stop working.
  revision: { type: Number, default: 1 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

const assignmentSchema = new Schema(
  {
    // An id of the feature registry, such as sphere/orbit.
    feature: { type: String, required: true },
    // False once the user goes back to the product's model; the rest is what it used.
    own: { type: Boolean, required: true, default: true },
    provider: { type: Schema.Types.ObjectId, required: true },
    model: { type: String, required: true },
    reasoning: { type: String, enum: ['default', ...REASONING_LEVELS], default: 'default' },
  },
  { _id: false }
);

const userAiModelsSchema = new Schema(
  {
    _userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    providers: { type: [providerSchema], default: [] },
    assignments: { type: [assignmentSchema], default: [] },
  },
  { timestamps: true }
);

userAiModelsSchema.index({ _userId: 1 }, { unique: true });

const userAiModelsModel = mongoose.model('UserAiModels', userAiModelsSchema, 'userAiModels');

export default userAiModelsModel;
