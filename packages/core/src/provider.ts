export * as Provider from "./provider.js"

import { Context, Effect, Layer, Option, Schema, Stream, Struct } from "effect"
import { Provider } from "@krnl/schema/provider"
import { Model } from "@krnl/schema/model"
import { makeLocationNode } from "@krnl/util/effect/app-node"
import { HttpTimeout } from "@krnl/ai/effect"
import type { ProviderPackage } from "@krnl/ai/internal"
import { Npm } from "@krnl/util/npm"
import type { DeepMutable } from "./schema.js"
import { importModule, resolveModule } from "@krnl/util/runtime-import"
import { Bus } from "./bus.js"
import { Integration } from "./integration.js"
import { State } from "./state.js"
import { IntegrationConnection } from "./integration/connection.js"
import { Credential } from "@krnl/schema/credential"
import { Location } from "./location.js"
import { freeze } from "immer"
import { AISDKNative } from "./aisdk-native.js"

export { AISDK_PREFIX, aisdk, isAISDK, mergeHeaders, mergeOverlay, packageName } from "./aisdk-native.js"

export const ID = Provider.ID
export type ID = typeof ID.Type

export class LoadError extends Schema.TaggedError<LoadError>()("Provider.LoadError", {
  package: Schema.String,
  cause: Schema.Defect(),
}) {}

const packages = new Map<string, Promise<unknown>>()
const builtins = new Map<string, () => Promise<unknown>>([
  ["@krnl/ai/providers/alibaba", () => import("@krnl/ai/providers/alibaba")],
  ["@krnl/ai/providers/alibaba/chat", () => import("@krnl/ai/providers/alibaba/chat")],
  ["@krnl/ai/providers/alibaba/messages", () => import("@krnl/ai/providers/alibaba/messages")],
  ["@krnl/ai/providers/alibaba/responses", () => import("@krnl/ai/providers/alibaba/responses")],
  ["@krnl/ai/providers/alibaba/images", () => import("@krnl/ai/providers/alibaba/images")],
  ["@krnl/ai/providers/alibaba/embeddings", () => import("@krnl/ai/providers/alibaba/embeddings")],
  ["@krnl/ai/providers/amazon-bedrock", () => import("@krnl/ai/providers/amazon-bedrock")],
  ["@krnl/ai/providers/amazon-bedrock/mantle", () => import("@krnl/ai/providers/amazon-bedrock/mantle")],
  [
    "@krnl/ai/providers/amazon-bedrock/mantle/chat",
    () => import("@krnl/ai/providers/amazon-bedrock/mantle/chat"),
  ],
  [
    "@krnl/ai/providers/amazon-bedrock/mantle/messages",
    () => import("@krnl/ai/providers/amazon-bedrock/mantle/messages"),
  ],
  [
    "@krnl/ai/providers/amazon-bedrock/mantle/responses",
    () => import("@krnl/ai/providers/amazon-bedrock/mantle/responses"),
  ],
  ["@krnl/ai/providers/anthropic", () => import("@krnl/ai/providers/anthropic")],
  ["@krnl/ai/providers/anthropic-compatible", () => import("@krnl/ai/providers/anthropic-compatible")],
  ["@krnl/ai/providers/azure", () => import("@krnl/ai/providers/azure")],
  ["@krnl/ai/providers/azure/chat", () => import("@krnl/ai/providers/azure/chat")],
  ["@krnl/ai/providers/azure/responses", () => import("@krnl/ai/providers/azure/responses")],
  ["@krnl/ai/providers/azure/images", () => import("@krnl/ai/providers/azure/images")],
  ["@krnl/ai/providers/azure/embeddings", () => import("@krnl/ai/providers/azure/embeddings")],
  ["@krnl/ai/providers/azure/messages", () => import("@krnl/ai/providers/azure/messages")],
  ["@krnl/ai/providers/baseten", () => import("@krnl/ai/providers/baseten")],
  ["@krnl/ai/providers/baseten/decisions", () => import("@krnl/ai/providers/baseten/decisions")],
  ["@krnl/ai/providers/byteplus/videos", () => import("@krnl/ai/providers/byteplus/videos")],
  ["@krnl/ai/providers/cerebras", () => import("@krnl/ai/providers/cerebras")],
  ["@krnl/ai/providers/cloudflare-ai-gateway", () => import("@krnl/ai/providers/cloudflare-ai-gateway")],
  [
    "@krnl/ai/providers/cloudflare-ai-gateway/decisions",
    () => import("@krnl/ai/providers/cloudflare-ai-gateway/decisions"),
  ],
  ["@krnl/ai/providers/cloudflare-workers-ai", () => import("@krnl/ai/providers/cloudflare-workers-ai")],
  [
    "@krnl/ai/providers/cloudflare-workers-ai/decisions",
    () => import("@krnl/ai/providers/cloudflare-workers-ai/decisions"),
  ],
  [
    "@krnl/ai/providers/cloudflare-workers-ai/images",
    () => import("@krnl/ai/providers/cloudflare-workers-ai/images"),
  ],
  ["@krnl/ai/providers/cohere", () => import("@krnl/ai/providers/cohere")],
  ["@krnl/ai/providers/cohere/chat", () => import("@krnl/ai/providers/cohere/chat")],
  ["@krnl/ai/providers/cohere/embeddings", () => import("@krnl/ai/providers/cohere/embeddings")],
  ["@krnl/ai/providers/deepinfra", () => import("@krnl/ai/providers/deepinfra")],
  ["@krnl/ai/providers/deepinfra/embeddings", () => import("@krnl/ai/providers/deepinfra/embeddings")],
  ["@krnl/ai/providers/deepseek", () => import("@krnl/ai/providers/deepseek")],
  ["@krnl/ai/providers/digitalocean", () => import("@krnl/ai/providers/digitalocean")],
  ["@krnl/ai/providers/digitalocean/decisions", () => import("@krnl/ai/providers/digitalocean/decisions")],
  ["@krnl/ai/providers/digitalocean/embeddings", () => import("@krnl/ai/providers/digitalocean/embeddings")],
  ["@krnl/ai/providers/digitalocean/images", () => import("@krnl/ai/providers/digitalocean/images")],
  ["@krnl/ai/providers/digitalocean/responses", () => import("@krnl/ai/providers/digitalocean/responses")],
  ["@krnl/ai/providers/fireworks", () => import("@krnl/ai/providers/fireworks")],
  ["@krnl/ai/providers/fireworks/embeddings", () => import("@krnl/ai/providers/fireworks/embeddings")],
  ["@krnl/ai/providers/google", () => import("@krnl/ai/providers/google")],
  ["@krnl/ai/providers/google/decisions", () => import("@krnl/ai/providers/google/decisions")],
  ["@krnl/ai/providers/google/interactions", () => import("@krnl/ai/providers/google/interactions")],
  ["@krnl/ai/providers/google/embeddings", () => import("@krnl/ai/providers/google/embeddings")],
  ["@krnl/ai/providers/google/images", () => import("@krnl/ai/providers/google/images")],
  ["@krnl/ai/providers/google/videos", () => import("@krnl/ai/providers/google/videos")],
  ["@krnl/ai/providers/google-vertex", () => import("@krnl/ai/providers/google-vertex")],
  ["@krnl/ai/providers/google-vertex/chat", () => import("@krnl/ai/providers/google-vertex/chat")],
  ["@krnl/ai/providers/google-vertex/gemini", () => import("@krnl/ai/providers/google-vertex/gemini")],
  [
    "@krnl/ai/providers/google-vertex/interactions",
    () => import("@krnl/ai/providers/google-vertex/interactions"),
  ],
  ["@krnl/ai/providers/google-vertex/messages", () => import("@krnl/ai/providers/google-vertex/messages")],
  ["@krnl/ai/providers/google-vertex/mistral", () => import("@krnl/ai/providers/google-vertex/mistral")],
  ["@krnl/ai/providers/google-vertex/responses", () => import("@krnl/ai/providers/google-vertex/responses")],
  ["@krnl/ai/providers/google-vertex/embeddings", () => import("@krnl/ai/providers/google-vertex/embeddings")],
  ["@krnl/ai/providers/google-vertex/images", () => import("@krnl/ai/providers/google-vertex/images")],
  ["@krnl/ai/providers/google-vertex-messages", () => import("@krnl/ai/providers/google-vertex-messages")],
  ["@krnl/ai/providers/groq", () => import("@krnl/ai/providers/groq")],
  ["@krnl/ai/providers/meta", () => import("@krnl/ai/providers/meta")],
  ["@krnl/ai/providers/meta/chat", () => import("@krnl/ai/providers/meta/chat")],
  ["@krnl/ai/providers/meta/images", () => import("@krnl/ai/providers/meta/images")],
  ["@krnl/ai/providers/meta/messages", () => import("@krnl/ai/providers/meta/messages")],
  ["@krnl/ai/providers/meta/responses", () => import("@krnl/ai/providers/meta/responses")],
  ["@krnl/ai/providers/minimax", () => import("@krnl/ai/providers/minimax")],
  ["@krnl/ai/providers/minimax/chat", () => import("@krnl/ai/providers/minimax/chat")],
  ["@krnl/ai/providers/minimax/images", () => import("@krnl/ai/providers/minimax/images")],
  ["@krnl/ai/providers/minimax/messages", () => import("@krnl/ai/providers/minimax/messages")],
  ["@krnl/ai/providers/minimax/responses", () => import("@krnl/ai/providers/minimax/responses")],
  ["@krnl/ai/providers/minimax/videos", () => import("@krnl/ai/providers/minimax/videos")],
  ["@krnl/ai/providers/mistral", () => import("@krnl/ai/providers/mistral")],
  ["@krnl/ai/providers/moonshot", () => import("@krnl/ai/providers/moonshot")],
  ["@krnl/ai/providers/moonshot/chat", () => import("@krnl/ai/providers/moonshot/chat")],
  ["@krnl/ai/providers/moonshot/messages", () => import("@krnl/ai/providers/moonshot/messages")],
  ["@krnl/ai/providers/moonshot/responses", () => import("@krnl/ai/providers/moonshot/responses")],
  ["@krnl/ai/providers/openai", () => import("@krnl/ai/providers/openai")],
  ["@krnl/ai/providers/openai/chat", () => import("@krnl/ai/providers/openai/chat")],
  ["@krnl/ai/providers/openai/responses", () => import("@krnl/ai/providers/openai/responses")],
  ["@krnl/ai/providers/openai/images", () => import("@krnl/ai/providers/openai/images")],
  ["@krnl/ai/providers/openai/embeddings", () => import("@krnl/ai/providers/openai/embeddings")],
  ["@krnl/ai/providers/openai-compatible", () => import("@krnl/ai/providers/openai-compatible")],
  [
    "@krnl/ai/providers/openai-compatible/responses",
    () => import("@krnl/ai/providers/openai-compatible/responses"),
  ],
  ["@krnl/ai/providers/openai-compatible/images", () => import("@krnl/ai/providers/openai-compatible/images")],
  [
    "@krnl/ai/providers/openai-compatible/decisions",
    () => import("@krnl/ai/providers/openai-compatible/decisions"),
  ],
  [
    "@krnl/ai/providers/openai-compatible/embeddings",
    () => import("@krnl/ai/providers/openai-compatible/embeddings"),
  ],
  [
    "@krnl/ai/providers/openai-compatible-responses",
    () => import("@krnl/ai/providers/openai-compatible-responses"),
  ],
  ["@krnl/ai/providers/krnl/decisions", () => import("@krnl/ai/providers/krnl/decisions")],
  ["@krnl/ai/providers/openrouter", () => import("@krnl/ai/providers/openrouter")],
  ["@krnl/ai/providers/openrouter/decisions", () => import("@krnl/ai/providers/openrouter/decisions")],
  ["@krnl/ai/providers/openrouter/embeddings", () => import("@krnl/ai/providers/openrouter/embeddings")],
  ["@krnl/ai/providers/openrouter/images", () => import("@krnl/ai/providers/openrouter/images")],
  ["@krnl/ai/providers/openrouter/videos", () => import("@krnl/ai/providers/openrouter/videos")],
  ["@krnl/ai/providers/openrouter/responses", () => import("@krnl/ai/providers/openrouter/responses")],
  ["@krnl/ai/providers/togetherai", () => import("@krnl/ai/providers/togetherai")],
  ["@krnl/ai/providers/typesafe-ai/decisions", () => import("@krnl/ai/providers/typesafe-ai/decisions")],
  ["@krnl/ai/providers/venice", () => import("@krnl/ai/providers/venice")],
  ["@krnl/ai/providers/venice/responses", () => import("@krnl/ai/providers/venice/responses")],
  ["@krnl/ai/providers/volcengine/videos", () => import("@krnl/ai/providers/volcengine/videos")],
  ["@krnl/ai/providers/vercel-ai-gateway", () => import("@krnl/ai/providers/vercel-ai-gateway")],
  ["@krnl/ai/providers/vercel-ai-gateway/chat", () => import("@krnl/ai/providers/vercel-ai-gateway/chat")],
  [
    "@krnl/ai/providers/vercel-ai-gateway/messages",
    () => import("@krnl/ai/providers/vercel-ai-gateway/messages"),
  ],
  [
    "@krnl/ai/providers/vercel-ai-gateway/responses",
    () => import("@krnl/ai/providers/vercel-ai-gateway/responses"),
  ],
  [
    "@krnl/ai/providers/vercel-ai-gateway/decisions",
    () => import("@krnl/ai/providers/vercel-ai-gateway/decisions"),
  ],
  ["@krnl/ai/providers/vercel-ai-gateway/images", () => import("@krnl/ai/providers/vercel-ai-gateway/images")],
  [
    "@krnl/ai/providers/vercel-ai-gateway/embeddings",
    () => import("@krnl/ai/providers/vercel-ai-gateway/embeddings"),
  ],
  ["@krnl/ai/providers/xai", () => import("@krnl/ai/providers/xai")],
  ["@krnl/ai/providers/xai/images", () => import("@krnl/ai/providers/xai/images")],
  ["@krnl/ai/providers/xai/videos", () => import("@krnl/ai/providers/xai/videos")],
  ["@krnl/ai/providers/zai", () => import("@krnl/ai/providers/zai")],
  ["@krnl/ai/providers/zai/chat", () => import("@krnl/ai/providers/zai/chat")],
  ["@krnl/ai/providers/zai/images", () => import("@krnl/ai/providers/zai/images")],
  ["@krnl/ai/providers/zai-coding-plan", () => import("@krnl/ai/providers/zai-coding-plan")],
  ["@krnl/ai/providers/zai-coding-plan/chat", () => import("@krnl/ai/providers/zai-coding-plan/chat")],
  ["@krnl/ai/providers/zai-coding-plan/messages", () => import("@krnl/ai/providers/zai-coding-plan/messages")],
  [
    "@krnl/ai/providers/zai-coding-plan/responses",
    () => import("@krnl/ai/providers/zai-coding-plan/responses"),
  ],
])

/** Native `@krnl/ai/providers/*` entrypoints bundled with Core and loadable by name from config. */
export const builtinPackages: ReadonlySet<string> = new Set(builtins.keys())

export const loadPackage = Effect.fn("Provider.loadPackage")(function* (input: string, npm?: Npm.Interface) {
  const specifier = AISDKNative.packageName(input)
  const builtin = builtins.get(specifier)
  if (builtin) return yield* importPackage(specifier, specifier, builtin)
  const resolved = yield* Effect.sync(() => {
    if (specifier.startsWith("file://") || specifier.startsWith("@krnl/ai/")) return specifier
    try {
      return import.meta.resolve(specifier)
    } catch {
      return undefined
    }
  })
  if (resolved) return yield* importPackage(specifier, resolved)
  if (!npm) {
    return yield* new LoadError({
      package: specifier,
      cause: new Error(`Provider package ${specifier} is not installed`),
    })
  }
  const parts = specifier.split("/")
  const root = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier)
  const installed = yield* npm.add(root).pipe(Effect.mapError((cause) => new LoadError({ package: specifier, cause })))
  const entrypoint = yield* Effect.try({
    try: () => resolveModule(specifier, installed.directory),
    catch: (cause) => new LoadError({ package: specifier, cause }),
  })
  return yield* importPackage(specifier, entrypoint)
})

const settingsKeys = Struct.keys(Provider.Settings.schema.fields)
const providerOnlyKeys = settingsKeys.filter((key) => !(key in Model.Settings.schema.fields))

/** The provider options: every settings key Krnl doesn't read itself. */
export function nativeSettings(settings: Settings) {
  return Struct.omit(settings, settingsKeys)
}

/** Settings a model inherits from its provider. */
export function modelSettings(settings: Settings | undefined) {
  return settings && Struct.omit(settings, providerOnlyKeys)
}

const decodeTimeout = Schema.decodeUnknownOption(HttpTimeout)

/** Applied to `headerTimeout` when provider settings leave it unset or invalid. */
export const DEFAULT_TIMEOUT_MS = 300_000

/**
 * Replaces `DEFAULT_TIMEOUT_MS` for model families that can send no response headers for minutes: Gemini while it
 * thinks before a large tool call, and DeepSeek while a request waits in its queue.
 */
export const LONG_HEADER_TIMEOUT_MS = 600_000
const longHeaderFamilies = ["gemini", "deepseek"]

/**
 * Applied to `chunkTimeout` when provider settings leave it unset or invalid. Some providers, such as DeepSeek, have
 * specifically asked clients to allow at least 15 minutes, because their models can stream nothing for minutes while
 * they reason.
 */
export const DEFAULT_CHUNK_TIMEOUT_MS = 900_000

/** One timeout setting without a default; invalid values are dropped. */
export function timeout(value: unknown) {
  return Option.getOrUndefined(decodeTimeout(value))
}

/**
 * Request timeouts from provider settings, resolved for every route. `timeout` has no default. The model's catalog
 * `family` (`gemini-pro`, `deepseek-flash`, ...) picks the `headerTimeout` default.
 */
export function timeouts(settings: Readonly<Record<string, unknown>>, family?: string) {
  return {
    timeout: timeout(settings.timeout),
    headerTimeout:
      timeout(settings.headerTimeout) ??
      (longHeaderFamilies.some((prefix) => family?.startsWith(prefix)) ? LONG_HEADER_TIMEOUT_MS : DEFAULT_TIMEOUT_MS),
    chunkTimeout: timeout(settings.chunkTimeout) ?? DEFAULT_CHUNK_TIMEOUT_MS,
  }
}

const decodeEncoding = Schema.decodeUnknownOption(Provider.Encoding)

/** Request body encoding from provider or model settings; invalid values are dropped. */
export function encoding(settings: Readonly<Record<string, unknown>>) {
  return Option.getOrUndefined(decodeEncoding(settings.encoding))
}

const decodeTls = Schema.decodeUnknownOption(Provider.Tls)

/** Client certificate from provider settings. An empty `cert` or `key`, such as a missing `{file:}`, leaves it unset. */
export function tls(settings: Readonly<Record<string, unknown>>) {
  const value = Option.getOrUndefined(decodeTls(settings.tls))
  return value?.cert && value.key ? value : undefined
}

export const Request = Provider.Request
export type Request = Provider.Request

export const Compaction = Provider.Compaction
export type Compaction = Provider.Compaction

export const Cache = Provider.Cache
export type Cache = Provider.Cache

export const Transport = Provider.Transport
export type Transport = Provider.Transport

export const Settings = Provider.Settings
export type Settings = Provider.Settings

export const Info = Provider.Info
export type Info = Provider.Info

export type MutableInfo = DeepMutable<Info>

export { Event } from "@krnl/schema/provider"

/** Provider metadata owns its drafts; model definitions remain immutable inputs. */
export type Definition = {
  readonly provider: Info
  readonly models: ReadonlyMap<Model.ID, Model.Info>
  readonly sourceConnection?: IntegrationConnection.Info
}

export interface Editor {
  readonly list: () => readonly Definition[]
  readonly get: (providerID: ID) => Definition | undefined
  readonly add: (definition: {
    readonly info: Info
    readonly models: readonly Model.Info[]
    readonly sourceConnection?: IntegrationConnection.Info
  }) => void
  readonly update: (providerID: ID, update: (provider: MutableInfo) => void) => void
  readonly remove: (providerID: ID) => void
  readonly models: {
    readonly set: (providerID: ID, models: readonly Model.Info[]) => void
    readonly update: (providerID: ID, modelID: Model.ID, update: (model: DeepMutable<Model.Info>) => void) => void
    readonly remove: (providerID: ID, modelID: Model.ID) => void
  }
}

export interface Snapshot {
  readonly records: ReadonlyMap<ID, Definition>
  readonly available: readonly Definition[]
  readonly providers: readonly Info[]
}

export interface Interface extends State.Transformable<Editor> {
  readonly get: (providerID: ID) => Effect.Effect<Info | undefined>
  readonly all: () => Effect.Effect<readonly Info[]>
  readonly available: () => Effect.Effect<readonly Info[]>
  /** Internal definition/access snapshot; raw model inventories never cross the HTTP API. */
  readonly snapshot: () => Effect.Effect<Snapshot>
}

export class Service extends Context.Service<Service, Interface>()("@krnl/Provider") {}

// Every location references the same index for a shared immutable definition array.
const definitions = new WeakMap<readonly Model.Info[], Map<ID, ReadonlyMap<Model.ID, Model.Info>>>()
function index(providerID: ID, models: readonly Model.Info[]) {
  const indexes = definitions.get(models) ?? new Map<ID, ReadonlyMap<Model.ID, Model.Info>>()
  const cached = indexes.get(providerID)
  if (cached) return cached
  // Model shares these definitions without copying, so a foreign definition takes this provider's identity here.
  const result = freeze(
    new Map(models.map((model) => [model.id, model.providerID === providerID ? model : { ...model, providerID }])),
    true,
  )
  indexes.set(providerID, result)
  definitions.set(models, indexes)
  return result
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const integrations = yield* Integration.Service
    const location = yield* Location.Service
    const state = State.create<
      Map<
        ID,
        {
          provider: MutableInfo
          models: ReadonlyMap<Model.ID, Model.Info>
          sourceConnection?: IntegrationConnection.Info
        }
      >,
      Editor
    >({
      name: "provider",
      initial: () => new Map(),
      editor: (records) => {
        const maps = new WeakSet<ReadonlyMap<Model.ID, Model.Info>>()
        const models = new WeakSet<Model.Info>()
        const entry = (id: ID) => {
          const current = records.get(id)
          if (current) return current
          const added = { provider: Info.empty(id) as MutableInfo, models: new Map<Model.ID, Model.Info>() }
          records.set(id, added)
          maps.add(added.models)
          return added
        }
        const writable = (id: ID) => {
          const record = entry(id)
          if (maps.has(record.models)) return record.models as Map<Model.ID, Model.Info>
          const owned = new Map(record.models)
          record.models = owned
          maps.add(owned)
          return owned
        }
        return {
          list: () => Array.from(records.values()),
          get: (id) => records.get(id),
          add: (definition) => {
            records.set(definition.info.id, {
              provider: structuredClone(definition.info) as MutableInfo,
              models: index(definition.info.id, definition.models),
              sourceConnection: definition.sourceConnection,
            })
          },
          update: (id, update) => {
            const record = entry(id)
            update(record.provider)
            record.provider.id = id
            AISDKNative.rewrite(record.provider, {
              builtins: builtinPackages,
              specifier: record.provider.package,
              providerID: id,
              canonical: record.provider.canonical,
            })
          },
          remove: (id) => {
            records.delete(id)
          },
          models: {
            set: (id, values) => {
              entry(id).models = index(id, values)
            },
            update: (providerID, modelID, update) => {
              const record = entry(providerID)
              const target = writable(providerID)
              const current = target.get(modelID)
              const model = // An earlier add/set can publish and freeze an owned model within this fold.
                (
                  current && models.has(current) && !Object.isFrozen(current)
                    ? current
                    : current
                      ? structuredClone(current)
                      : Model.Info.default(providerID, modelID)
                ) as DeepMutable<Model.Info>
              update(model)
              model.id = modelID
              model.providerID = providerID
              AISDKNative.rewrite(model, {
                builtins: builtinPackages,
                specifier: model.package ?? record.provider.package,
                providerID,
                canonical: model.canonical ?? record.provider.canonical,
                modelID: model.modelID ?? modelID,
              })
              models.add(model)
              target.set(modelID, model)
            },
            remove: (providerID, modelID) => {
              if (!records.has(providerID)) return
              writable(providerID).delete(modelID)
            },
          },
        }
      },
      notify: () => notify,
    })
    // Registrations may outlive a borrowed service layer; their later disposal must
    // not query dependencies that have already closed.
    yield* Effect.addFinalizer(() => State.shutdown(state.reload()))
    let cached: { records: Snapshot["records"]; value: Snapshot } | undefined
    const snapshot = Effect.fn("Provider.snapshot")(function* () {
      while (true) {
        const revision = integrations.revision()
        const records = state.get()
        // Connection presence decides availability; resolving OAuth tokens belongs to execution.
        const connections = yield* integrations.list()
        // Either fold can disable a plugin that also contributed to the other domain.
        if (revision !== integrations.revision() || records !== state.get()) continue
        const byID = new Map(connections.map((integration) => [integration.id, integration]))
        const available = Array.from(records.values()).filter((record) => {
          if (record.provider.activation === "disabled") return false
          const integration = byID.get(record.provider.integrationID ?? Integration.ID.make(record.provider.id))
          // Never combine the previous account's discovered endpoints/models with a new connection.
          if (
            record.sourceConnection &&
            IntegrationConnection.key(record.sourceConnection) !==
              IntegrationConnection.key(integration?.connections[0])
          )
            return false
          if (record.provider.activation === "enabled") return true
          if (integration?.connections.length) return true
          return record.provider.integrationID === undefined && !integration
        })
        // A credential change that leaves the same definitions available is not a catalog change.
        if (
          cached?.records === records &&
          cached.value.available.length === available.length &&
          cached.value.available.every((record, index) => record === available[index])
        )
          return cached.value
        const value = freeze({ records, available, providers: available.map((record) => record.provider) }, true)
        cached = { records, value }
        return value
      }
    })
    let published: Snapshot | undefined
    const notify: Effect.Effect<void> = Effect.gen(function* () {
      const value = yield* snapshot()
      if (value === published) return
      published = value
      yield* bus.publish(
        Provider.Event.Updated,
        {},
        {
          location: { directory: location.directory, workspaceID: location.workspaceID },
        },
      )
    })
    yield* bus.subscribe([Integration.Event.Updated, Credential.Event.Switched]).pipe(
      Stream.runForEach(() => notify),
      Effect.forkScoped({ startImmediately: true }),
    )
    return Service.of({
      transform: state.transform,
      reload: state.reload,
      get: Effect.fn("Provider.get")((id) => Effect.sync(() => freeze(state.get().get(id)?.provider, true))),
      all: Effect.fn("Provider.all")(() =>
        Effect.sync(() => Array.from(state.get().values(), (record) => freeze(record.provider, true))),
      ),
      available: Effect.fn("Provider.available")(() => snapshot().pipe(Effect.map((value) => value.providers))),
      snapshot,
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Bus.node, Integration.node, Location.node] })

const importPackage = Effect.fn("Provider.importPackage")(function* (
  specifier: string,
  entrypoint: string,
  load = () => importModule(entrypoint),
) {
  const module = yield* Effect.tryPromise({
    try: () => {
      const existing = packages.get(entrypoint)
      if (existing) return existing
      const loaded = load()
      packages.set(entrypoint, loaded)
      return loaded
    },
    catch: (cause) => new LoadError({ package: specifier, cause }),
  })
  if (typeof module !== "object" || module === null || typeof (module as { model?: unknown }).model !== "function") {
    return yield* new LoadError({
      package: specifier,
      cause: new Error(`Provider package ${specifier} does not export model(modelID, settings)`),
    })
  }
  return module as ProviderPackage.Definition
})
