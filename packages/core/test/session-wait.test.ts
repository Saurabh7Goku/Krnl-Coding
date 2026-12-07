import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Database } from "@krnl/core/database/database"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { LayerNode } from "@krnl/util/effect/layer-node"
import { Bus } from "@krnl/core/bus"
import { Location } from "@krnl/core/location"
import { Project } from "@krnl/core/project"
import { AbsolutePath } from "@krnl/core/schema"
import { Session } from "@krnl/core/session"
import { SessionProjector } from "@krnl/core/session/projector"
import { SessionExecution } from "@krnl/core/session/execution"
import { SessionStore } from "@krnl/core/session/store"
import { testEffect } from "./lib/effect"
import { globalProjectNode } from "./lib/project"

const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const awaited: Session.ID[] = []
const execution = Layer.mock(SessionExecution.Service, {
  awaitIdle: (sessionID) => Effect.sync(() => awaited.push(sessionID)),
})
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionStore.node, Session.node]),
    [Project.node.replace(globalProjectNode), SessionExecution.node.replace(execution)],
  ),
)

describe("Session.wait", () => {
  it.effect("delegates to SessionExecution.awaitIdle", () =>
    Effect.gen(function* () {
      awaited.length = 0
      const sessions = yield* Session.Service
      const session = yield* sessions.create({ location })

      yield* sessions.wait(session.id)

      expect(awaited).toEqual([session.id])
    }),
  )
})
