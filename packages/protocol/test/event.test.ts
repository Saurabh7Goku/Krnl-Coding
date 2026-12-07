import { expect, test } from "bun:test"
import { isKrnlEvent, KrnlEvent, type KrnlEventEncoded } from "../src/groups/event.js"

type JsonShape<Value> = Value extends string | number | boolean | null
  ? Value
  : Value extends undefined
    ? never
    : Value extends ReadonlyArray<infer Item>
      ? ReadonlyArray<JsonShape<Item>>
      : Value extends object
        ? {
            readonly [Key in keyof Value as undefined extends Value[Key] ? never : Key]: JsonShape<Value[Key]>
          } & {
            readonly [Key in keyof Value as undefined extends Value[Key] ? Key : never]?: JsonShape<
              Exclude<Value[Key], undefined>
            >
          }
        : Value

// JSON.stringify omits undefined object properties, so normalize them before
// requiring every runtime event shape to fit its encoded wire contract.
const wireReady: [JsonShape<KrnlEvent>] extends [JsonShape<KrnlEventEncoded>] ? true : false = true

test("classifies public events by type", () => {
  expect(isKrnlEvent({ type: "server.connected" })).toBe(true)
  expect(isKrnlEvent({ type: "mcp.status.changed" })).toBe(true)
  expect(isKrnlEvent({ type: "mcp.resources.changed" })).toBe(true)
  expect(isKrnlEvent({ type: "mcp.tools.changed" })).toBe(false)
  expect(isKrnlEvent({ type: "acme.updated" })).toBe(false)
})

test("keeps public event runtime values within the encoded contract", () => {
  expect(wireReady).toBe(true)
})
