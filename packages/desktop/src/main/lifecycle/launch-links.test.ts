import { expect, test } from "bun:test"
import { deepLinkArguments } from "./launch-links"

test("keeps krnl:// links and ignores OpenCode's opencode:// links", () => {
  expect(
    deepLinkArguments(["Krnl.exe", "krnl://open-project?directory=C:\\repo", "opencode://session/ses_a", "--flag"]),
  ).toEqual(["krnl://open-project?directory=C:\\repo"])
})
