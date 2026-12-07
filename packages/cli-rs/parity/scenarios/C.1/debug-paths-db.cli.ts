// `debug paths db` with a relative `KRNL_DB`, which resolves against the data directory.
import { defineCli } from "../../cli/run"

export default defineCli({
  args: ["debug", "paths", "db"],
  env: { KRNL_DB: "../custom/./my.db" },
})
