import { expect, test } from "bun:test"
import { deepLinkArguments } from "./launch-links"

test("keeps krnl:// links and ignores Krnl's krnl:// links", () => {
  expect(
    deepLinkArguments(["Krnl.exe", "krnl://open-project?directory=C:\\repo", "krnl://session/ses_a", "--flag"]),
  ).toEqual(["krnl://open-project?directory=C:\\repo"])
})
