import type { FileSystem } from "@krnl/core/filesystem"
import { Bus } from "@krnl/core/bus"
import { Image } from "@krnl/core/image"
import { LocationServiceMap } from "@krnl/core/location-service-map"
import { makeLocationServiceMap } from "./location-service-map"
import type { LocationServices } from "@krnl/core/location-services"
import { Plugin } from "@krnl/core/plugin"
import { PluginHooks } from "@krnl/core/plugin/hooks"
import { Skill } from "@krnl/core/skill"
import type { Location } from "@krnl/schema/location"
import { makeGlobalNode } from "@krnl/util/effect/app-node"
import { LayerNode } from "@krnl/util/effect/layer-node"
import { Effect, Layer } from "effect"

// Plain-prompt unit fixtures use virtual directories.
export const promptLocationNode = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      return yield* makeLocationServiceMap(
        (_ref: Location.Ref) =>
          LayerNode.compile(LayerNode.group([PluginHooks.node, Image.node, Skill.node, Plugin.node]), {
            replacements: [
              Bus.node.replace(Layer.succeed(Bus.Service, bus)),
              Plugin.node.replace(Layer.mock(Plugin.Service, { awaitActivation: Effect.void })),
            ],
          }) as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>,
      )
    }),
  ),
  deps: [Bus.node],
})
