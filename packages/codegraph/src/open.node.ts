import { DatabaseSync } from "node:sqlite"
import type { Database } from "./db.js"

// SAFETY: node:sqlite's DatabaseSync has the exec, prepare and close the code graph uses, with compatible statements.
export const openDatabase = (file: string): Database => new DatabaseSync(file) as unknown as Database
