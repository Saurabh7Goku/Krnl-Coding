import { Database as BunDatabase } from "bun:sqlite"
import type { Database } from "./db.js"

export const openDatabase = (file: string): Database => new BunDatabase(file, { create: true })
