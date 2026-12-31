import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import type { QuotaEntry, QuotaProviderID } from "./rpc.js"

export type QuotaCache = {
    entries: QuotaEntry[]
    fetchedAt: number
    blockedUntil: number
    backoffMs: number
}

export async function claudeCachePath(token: string) {
    const config = process.env.CLAUDE_CONFIG_DIR
    const profile = config ? join(config, ".claude.json") : join(homedir(), ".claude.json")
    let identity = `token:${token}`
    try {
        const account = JSON.parse(await readFile(profile, "utf8")).oauthAccount
        if (typeof account?.accountUuid === "string" && account.accountUuid) {
            identity = JSON.stringify([account.accountUuid, account.organizationUuid])
        }
    } catch {
        // Without account metadata, isolate the cache by credential, including on rotation.
    }
    return cachePath("claude", identity)
}

export async function cachePath(provider: QuotaProviderID, identity: string) {
    const key = createHash("sha256").update(identity).digest("hex")
    const dir = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "opencode", `${provider}-quota`)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    return join(dir, `${key}.json`)
}

export async function loadCache(path: string): Promise<QuotaCache | undefined> {
    try {
        const data = JSON.parse(await readFile(path, "utf8"))
        if (Array.isArray(data?.entries) && data.entries.length <= 5 &&
            data.entries.every((e: QuotaEntry) => typeof e?.id === "string" && typeof e.name === "string" &&
                typeof e.unit === "string" && Number.isFinite(e.remaining) &&
                (e.reset === undefined || Number.isFinite(e.reset)) &&
                (e.progress === undefined || Number.isFinite(e.progress)) &&
                (e.info === undefined || typeof e.info === "string") &&
                (e.expiries === undefined || (Array.isArray(e.expiries) && e.expiries.every(Number.isFinite))) &&
                (e.window === undefined || typeof e.window === "string")) &&
            [data.fetchedAt, data.blockedUntil, data.backoffMs].every(n => Number.isSafeInteger(n) && n >= 0)) {
            return data
        }
    } catch (error) {
        if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
}

// Publish a nonempty directory atomically. A contender cannot replace it until
// the owner moves its unique file out, committing the reading in the same step.
export async function withCacheLock<T>(path: string, run: (save: (data: QuotaCache) => Promise<void>) => Promise<T>) {
    const lock = `${path}.lock`
    const owner = randomUUID()
    const pending = `${lock}.${owner}`
    const file = join(lock, owner)
    await mkdir(pending, { mode: 0o700 })
    try {
        await writeFile(join(pending, owner), "", { mode: 0o600 })
        for (let attempt = 0; ; attempt++) {
            try {
                await rename(pending, lock)
                break
            } catch (error) {
                if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
                // Reclaim only the observed owner's file, never a replacement lock.
                const [name] = await readdir(lock).catch(() => [])
                if (name) {
                    const previous = join(lock, name)
                    const info = await stat(previous).catch(() => undefined)
                    if (info && Date.now() - info.mtimeMs > 60_000) await unlink(previous).catch(() => {})
                }
                if (attempt >= 160) throw new Error("Quota refresh timed out")
                await wait(100)
            }
        }
        try {
            return await run(async data => {
                await writeFile(file, JSON.stringify(data), { flag: "r+" })
                await rename(file, path)
            })
        } finally {
            await unlink(file).catch(() => {})
            await rmdir(lock).catch(() => {})
        }
    } finally {
        await rm(pending, { recursive: true, force: true })
    }
}
