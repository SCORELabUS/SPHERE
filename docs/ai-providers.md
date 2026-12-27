# AI providers: users' own language models

Beta feature `ai-models`. Users connect OpenAI-compatible providers with their own API keys and
choose which of their models, and how much reasoning, each AI feature uses. This note says where
the pieces are, how A-MINT gets the user's model, and what it would take to move all of it out of
SPHERE so that other products share one place to configure their AI.

## The pieces

| Concept | What it is |
| --- | --- |
| Provider | A connection: name, type, base URL and key. Saved once, however many of its models are used |
| Feature | Something that runs on a language model, `<product>/<feature>`: `sphere/orbit`, `sphere/harvey`, `sphere/a-mint` |
| Assignment | What one feature uses: the product's model (the default) or a provider, a model and a reasoning level |
| Gateway | An OpenAI-compatible address per feature, for features that run in other services |
| Session token | What opens a feature's gateway for one user, for a while. It is not the provider's key |

`api/src/main/services/ai-providers/` holds the logic: keys (`secret-box.ts`), addresses
(`safe-endpoint.ts`), the dialect of each provider (`openai-compatible.ts`, `reasoning.ts`), session
tokens, assignments and the gateway (`AiProviderService.ts`). It imports nothing of SPHERE and names
none of its features; `unit-tests/ai-models-api-docs.test.ts` fails if that changes. It is given:

- `features`: the registry. A feature is one entry in `config/aiProviders.ts`.
- `store` (`store.ts`): where providers and assignments are kept; here, `UserAiModelsRepository`.
- `sessions`: what signs the tokens.
- `allows(userId)`: who may use models of their own; here, who has beta features on.

SPHERE's side is that configuration, the controller and routes, and what each feature does with its
model: ORBIT asks for it (`modelFor`), HARVEY and A-MINT call the gateway.

## Adding a feature

1. Add an entry to `aiFeatures` in `api/src/main/config/aiProviders.ts`: id, name, description, what
   it needs from a model (`tools`, `json`) and the usage limit with SPHERE's own. It then shows in
   Settings → AI models, and ORBIT and the MCP server can read and change its model.
2. If it runs in the API, call `aiProviderService.modelFor(userId, id)`: null means SPHERE's model.
3. If it runs in another service, give it a `gateway` (minutes a session lasts, and seconds a call
   may take). The browser gets a token (`POST /users/me/settings/ai-models/sessions`) and hands it to
   the service, which uses `/api/v1/ai-gateway/<product>/<feature>` as its base URL and the token as
   its API key. Any OpenAI SDK works; `model` and the reasoning are replaced by the user's.
4. Have the service announce that it supports this and check it before sending a token
   (`HARVEY_SERVICES` in `frontend/src/modules/harvey/user-model.ts`): an older version would ignore
   the token and use its own model.

## A-MINT

The user asks HARVEY, HARVEY calls a tool of the MCP server, and the MCP server asks A-MINT to read
the page. The token follows that path and the key does not:

1. The browser asks for A-MINT's session only when the question brings a page, and sends it to HARVEY
   in `X-Amint-Provider-Token`, apart from HARVEY's own.
2. HARVEY puts it in the metadata of the tool call (`_meta`, `sphere/a-mint-token`). It is not an
   argument, so no model sees it and it is not logged with the call.
3. The MCP server checks it (`GET <gateway>/session`), looks in its cache under the scope the
   gateway answers (the same for every session of that user with that model, and nobody else's) and
   sends it to A-MINT as `api_key`, with the gateway as `base_url`.
4. A-MINT uses that key for that request only. SPHERE puts in the user's model, key and reasoning on
   each call.

Each of the three announces that it supports this, and none sends the token to one that does not.

The alternative was a token inside the base URL, which the A-MINT in production already accepts. It
was discarded: URLs end up in the logs of A-MINT, of its HTTP client and of proxies, and A-MINT would
send the server's own OpenAI key along with it. HARVEY and the MCP server had to change anyway.

What a token gives whoever gets hold of one: completions of that model, charged to the user, through
SPHERE, only at A-MINT's gateway and at most 60 a minute, until it expires (90 minutes, since an
extraction takes up to 30 and a question may bring several pages). It gives neither the key nor
anything in SPHERE. Changing the provider's key, removing it or turning beta features off ends it at
once. HARVEY's tokens last 15 minutes and do not open A-MINT's gateway, nor the other way round.

## Moving it out of SPHERE

The aim is one place, with the user's SCORETech Identity, to configure the AI of every product.
Nothing of this is done yet.

1. **The service.** `services/ai-providers/` with its routes, its own database and its own
   `LLM_PROVIDER_ENCRYPTION_KEY` and signing secret. Users are the subjects of Identity rather than
   SPHERE's ids, so `store` and `allows` change, and the module does not.
2. **The registry.** Products would declare their features (the entries of `aiFeatures`) when they
   are deployed instead of in SPHERE's code. Ids already carry the product, so they do not clash.
3. **Settings.** The page only draws what `GET /users/me/settings/ai-models` answers. It would move
   next to the account page of Identity, and SPHERE would link to it, as it does for the account. Its
   voice input block would stay in SPHERE: that model has no provider, and it and its settings live in
   the browser, under SPHERE's address.
4. **The data.** Copy the `userAiModels` documents under the new ids. Keys are sealed for a user and a
   provider (`ai-provider:<user>:<provider>`), so a script has to open and seal them again.
5. **SPHERE as one more product.** HARVEY and A-MINT only change `SPHERE_LLM_GATEWAY_URL`. ORBIT, which
   now asks for its model in the same process, would use the gateway like them, once the gateway
   streams: ORBIT shows its replies as they are written.

What another product needs then: to declare its features, to sign its users in with Identity, to ask
for a session per feature, and to use the gateway as the base URL of its OpenAI client. It never
stores or sees a key.

What is missing for that: streaming in the gateway, a session issued to a server rather than to a
browser, and usage per product, which SPHERE does not record either.
