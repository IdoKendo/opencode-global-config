import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { Plugin } from "@opencode/plugin"
import { cachePath, claudeCachePath, loadCache, withCacheLock, type QuotaCache } from "./cache.js"
import { CLAUDE_POLL_MS, OPENAI_POLL_MS, connectedQuotaProviders, QuotaUsageRpc, type QuotaEntry, type QuotaProvider, type QuotaProviderID } from "./rpc.js"

type ServerContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

const DEFAULT_BASE_URL = "https://chatgpt.com/backend-api"
const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"
const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials"
const INITIAL_BACKOFF_MS = 5 * 60_000
const MAX_BACKOFF_MS = 30 * 60_000
const execFileAsync = promisify(execFile)

class QuotaHttpError extends Error {
    constructor(readonly status: number, readonly retryAfterMs?: number) {
        super(`Quota request failed (${status})`)
    }
}

const pendingReads = new Map<string, Promise<QuotaProvider>>()
const claude = { id: "claude", name: "Claude" } as const
const openai = { id: "openai", name: "OpenAI" } as const
type Provider = Pick<QuotaProvider, "id" | "name">

export default Plugin.define({
    id: "local.quota-usage-server",
    async setup(ctx) {
        const { data: integrations } = await ctx.integration.list()
        if (connectedQuotaProviders(integrations).length === 0) return

        await ctx.rpc.register(QuotaUsageRpc, {
            async read(input, call) {
                try {
                    // Re-list so connecting or disconnecting a provider is picked up without a restart.
                    const { data: current } = await ctx.integration.list()
                    const refreshOpenAI = isObject(input) && input.refreshOpenAI === true
                    const readers: Record<QuotaProviderID, () => Promise<QuotaProvider | null>> = {
                        openai: () => readOpenAI(ctx, call.signal, refreshOpenAI),
                        claude: () => readClaude(call.signal),
                    }
                    // Each reader reports its own failure, so one provider's outage never hides the other's usage.
                    const providers = (await Promise.all(
                        connectedQuotaProviders(current).map((id) => readers[id]())
                    )).filter((provider): provider is QuotaProvider => provider !== null)
                    return { connected: providers.length > 0, providers }
                } catch {
                    return call.error("unavailable", "Unable to load quota usage", {})
                }
            },
        })
    },
})

async function readOpenAI(ctx: ServerContext, signal: AbortSignal, refresh = false): Promise<QuotaProvider | null> {
    try {
        for (const integrationID of ["openai", "codex"]) {
            const connection = await ctx.integration.connection.active(integrationID)
            if (!connection) continue
            const credential = await ctx.integration.connection.resolve(connection)
            if (credential?.type !== "oauth") continue
            const metadata = credential.metadata
            const accountID = typeof metadata?.accountID === "string" ? metadata.accountID : undefined
            const enterpriseUrl = typeof metadata?.enterpriseUrl === "string" ? metadata.enterpriseUrl : undefined
            const baseUrl = process.env.OPENCODE_CODEX_BASE_URL ?? enterpriseUrl ?? DEFAULT_BASE_URL
            const trimmed = baseUrl.replace(/\/+$/, "")
            const normalized = /https:\/\/(chatgpt\.com|chat\.openai\.com)$/.test(trimmed) ? `${trimmed}/backend-api` : trimmed
            const headers = {
                Authorization: `Bearer ${credential.access}`,
                Accept: "application/json",
                ...(accountID ? { "ChatGPT-Account-Id": accountID } : {}),
            }
            const credentialID = connection.type === "credential" ? connection.id : undefined
            const identity = accountID || credentialID ? [accountID, credentialID] : credential.access
            const usageUrl = trimmed.includes("/backend-api") ? `${trimmed}/wham/usage` : `${trimmed}/api/codex/usage`
            const creditsUrl = `${normalized}/wham/rate-limit-reset-credits`
            const read = async (url: string, load: () => Promise<QuotaEntry[]>) =>
                readQuota(openai, await cachePath("openai", JSON.stringify([url, identity])), signal, load, refresh)
            const [usage, credits] = await Promise.all([
                read(usageUrl, async () => extractQuotaEntries(await fetchJson(usageUrl, headers))),
                read(creditsUrl, async () => {
                    const entry = extractResetCreditEntry(await fetchJson(creditsUrl, {
                        ...headers,
                        "OpenAI-Beta": "codex-1",
                        originator: "Codex Desktop",
                    }))
                    return entry ? [entry] : []
                }),
            ])
            const entries = [...usage.entries]
            const extra = entries.findIndex(entry => entry.id === "extra-usage")
            entries.splice(extra < 0 ? entries.length : extra, 0, ...credits.entries)
            const error = usage.error ?? (credits.error && credits.entries.length ? `Reset credits: ${credits.error}` : undefined)
            return error ? { ...openai, entries, error } : { ...openai, entries }
        }
        return null
    } catch {
        // Never forward credential resolution errors or authenticated response bodies.
        return { ...openai, entries: [], error: "Unable to load OpenAI quota usage" }
    }
}

async function readClaude(signal: AbortSignal): Promise<QuotaProvider> {
    try {
        // The Claude Agent integration stores no token in opencode; it reuses Claude Code's login.
        // Read it without refreshing, so the refresh token Claude Code relies on is never rotated here.
        const oauth = await readClaudeOAuth()
        if (!oauth) return { ...claude, entries: [], error: "Claude Code login not found; run `claude` and sign in" }
        const path = await claudeCachePath(oauth.accessToken)
        if (oauth.expiresAt !== undefined && oauth.expiresAt <= Date.now()) {
            // Keep the last reading visible until Claude Code refreshes its own token.
            return failure(claude, await loadCache(path).catch(() => undefined), "Claude Code login expired; send a Claude message or run `claude`")
        }
        return await readQuota(claude, path, signal, async () =>
            extractClaudeEntries(await fetchJson(CLAUDE_USAGE_URL, {
                Authorization: `Bearer ${oauth.accessToken}`,
                Accept: "application/json",
                "anthropic-beta": "oauth-2025-04-20",
            })))
    } catch {
        // Never forward credential contents or authenticated response bodies.
        return { ...claude, entries: [], error: "Unable to load Claude quota usage" }
    }
}

async function readQuota(provider: Provider, path: string, signal: AbortSignal, load: () => Promise<QuotaEntry[]>, refresh = false) {
    signal.throwIfAborted()
    const pending = pendingReads.get(path)
    if (pending) {
        if (!refresh) return pending
        // A redemption can complete while the pre-redemption request is still running.
        await pending
        const newer = pendingReads.get(path)
        if (newer) return newer
    }
    const read = refreshQuota(provider, path, load, refresh).finally(() => pendingReads.delete(path))
    pendingReads.set(path, read)
    return read
}

function failure(provider: Provider, cache: QuotaCache | undefined, error: string): QuotaProvider {
    const entries = cache ? elapseResets(cache.entries, Date.now() - cache.fetchedAt) : []
    return { ...provider, entries, error }
}

function cachedQuota(provider: Provider, cache: QuotaCache | undefined, refresh: boolean): QuotaProvider | undefined {
    if (!cache) return
    const now = Date.now()
    if (cache.blockedUntil > now) {
        return failure(provider, cache, `Rate limited; retry in ${Math.ceil((cache.blockedUntil - now) / 60_000)}m`)
    }
    const age = now - cache.fetchedAt
    // A small backward clock adjustment must not trigger a second usage request.
    const interval = provider.id === "openai" ? OPENAI_POLL_MS : CLAUDE_POLL_MS
    if (!refresh && cache.entries.length && age >= -5_000 && age < interval) {
        return { ...provider, entries: elapseResets(cache.entries, Math.max(0, age)) }
    }
}

async function refreshQuota(provider: Provider, path: string, load: () => Promise<QuotaEntry[]>, refresh: boolean): Promise<QuotaProvider> {
    let cache: QuotaCache | undefined
    try {
        cache = await loadCache(path)
        const hit = cachedQuota(provider, cache, refresh)
        if (hit) return hit
        return await withCacheLock(path, async save => {
            cache = await loadCache(path)
            const shared = cachedQuota(provider, cache, refresh)
            if (shared) return shared
            let entries: QuotaEntry[]
            try {
                entries = await load()
            } catch (error) {
                if (!(error instanceof QuotaHttpError) || error.status !== 429) throw error
                const delay = cache?.backoffMs || INITIAL_BACKOFF_MS
                cache = {
                    entries: cache?.entries ?? [], fetchedAt: cache?.fetchedAt ?? 0,
                    blockedUntil: Date.now() + Math.max(delay, error.retryAfterMs ?? 0),
                    backoffMs: Math.min(MAX_BACKOFF_MS, delay * 2),
                }
                await save(cache)
                return cachedQuota(provider, cache, refresh) ?? failure(provider, cache, "Rate limited")
            }
            if (!entries.length) return failure(provider, cache, "Usage payload did not include rate limits")
            await save({ entries, fetchedAt: Date.now(), blockedUntil: 0, backoffMs: INITIAL_BACKOFF_MS })
            return { ...provider, entries }
        })
    } catch {
        return failure(provider, cache, `Unable to load ${provider.name} quota usage`)
    }
}

function elapseResets(entries: QuotaEntry[], elapsedMs: number): QuotaEntry[] {
    const elapsed = Math.max(0, Math.floor(elapsedMs / 1000))
    return entries.map(entry => {
        if (entry.expiries) {
            const expiries = entry.expiries.filter(seconds => seconds > elapsed).map(seconds => seconds - elapsed)
            const expired = entry.expiries.length - expiries.length
            return { ...entry, expiries, remaining: Math.max(0, entry.remaining - expired) }
        }
        return entry.reset === undefined ? entry : { ...entry, reset: Math.max(0, entry.reset - elapsed) }
    })
}

async function readClaudeOAuth(): Promise<{ accessToken: string; expiresAt?: number } | null> {
    const sources: Array<() => Promise<string>> = []
    if (process.platform === "darwin") {
        sources.push(async () => (await execFileAsync(
            "security",
            ["find-generic-password", "-s", CLAUDE_KEYCHAIN_SERVICE, "-w"],
            { timeout: 5_000 },
        )).stdout)
    }
    const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
    sources.push(() => readFile(join(configDir, ".credentials.json"), "utf8"))
    for (const source of sources) {
        const raw = await source().catch(() => null)
        if (!raw) continue
        let parsed: unknown
        try {
            parsed = JSON.parse(raw)
        } catch {
            continue
        }
        const oauth = isObject(parsed) && isObject(parsed.claudeAiOauth) ? parsed.claudeAiOauth : null
        if (!oauth || typeof oauth.accessToken !== "string" || !oauth.accessToken) continue
        return { accessToken: oauth.accessToken, expiresAt: toNumber(oauth.expiresAt) ?? undefined }
    }
    return null
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
    const response = await fetch(url, {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
        const retryAfter = Number.parseInt(response.headers.get("retry-after") ?? "", 10)
        throw new QuotaHttpError(response.status, Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : undefined)
    }
    return response.json()
}

function extractQuotaEntries(payload: unknown): QuotaEntry[] {
    if (!isObject(payload)) return []
    const entries: QuotaEntry[] = []
    const rateLimit = isObject(payload.rate_limit) ? payload.rate_limit : null
    if (rateLimit) {
        const primary = isObject(rateLimit.primary_window) ? parseRateLimitWindow("primary", "Primary", rateLimit.primary_window) : null
        const secondary = isObject(rateLimit.secondary_window) ? parseRateLimitWindow("secondary", "Secondary", rateLimit.secondary_window) : null
        if (primary) entries.push(primary)
        if (secondary) entries.push(secondary)
    }
    const spendControl = isObject(payload.spend_control) ? payload.spend_control : null
    const extraUsage = spendControl && isObject(spendControl.individual_limit)
        ? parseExtraUsage(spendControl.individual_limit)
        : null
    if (extraUsage) entries.push(extraUsage)
    const credits = isObject(payload.credits) ? payload.credits : null
    if (credits) {
        if (credits.unlimited === true) entries.push({ id: "credits", name: "Credits", remaining: 0, unit: "credits", info: "unlimited" })
        else {
            const balance = toNumber(credits.balance)
            if (balance !== null) entries.push({ id: "credits", name: "Credits", remaining: balance, unit: "credits", info: "remaining" })
        }
    }
    return entries
}

function parseExtraUsage(limit: Record<string, unknown>): QuotaEntry | null {
    const used = toNumber(limit.used)
    const maximum = toNumber(limit.limit)
    if (used === null || maximum === null || maximum <= 0) return null
    const usedPercent = toNumber(limit.used_percent) ?? used / maximum * 100
    const boundedUsedPercent = Math.max(0, Math.min(100, usedPercent))
    return {
        id: "extra-usage",
        name: "Extra usage",
        remaining: Number(Math.max(0, maximum - used).toFixed(2)),
        unit: ` / ${Number(maximum.toFixed(2))} credits`,
        progress: 100 - boundedUsedPercent,
    }
}

function parseRateLimitWindow(id: string, name: string, snapshot: Record<string, unknown>): QuotaEntry | null {
    const used = toNumber(snapshot.used_percent)
    if (used === null) return null
    const remaining = Math.max(0, Math.min(100, 100 - used))
    const resetAfter = toNumber(snapshot.reset_after_seconds)
    const resetAt = toNumber(snapshot.reset_at)
    const windowSeconds = toNumber(snapshot.limit_window_seconds)
    const entry: QuotaEntry = { id, name, remaining, unit: "%", progress: remaining }
    if (windowSeconds) entry.window = describeWindow(windowSeconds)
    if (resetAfter !== null) entry.reset = resetAfter
    else if (resetAt !== null) entry.reset = Math.ceil(resetAt - Date.now() / 1000)
    return entry
}

const CLAUDE_WINDOWS = [
    // "primary"/"secondary" ids feed the footer summary, matching the OpenAI windows.
    { key: "five_hour", id: "primary", name: "Session", window: "5h window" },
    { key: "seven_day", id: "secondary", name: "Weekly", window: "7d window" },
    { key: "seven_day_opus", id: "weekly-opus", name: "Weekly Opus", window: "7d window" },
    { key: "seven_day_sonnet", id: "weekly-sonnet", name: "Weekly Sonnet", window: "7d window" },
] as const

function extractClaudeEntries(payload: unknown): QuotaEntry[] {
    if (!isObject(payload)) return []
    const entries: QuotaEntry[] = []
    for (const { key, id, name, window } of CLAUDE_WINDOWS) {
        const snapshot = payload[key]
        if (!isObject(snapshot)) continue
        const used = toNumber(snapshot.utilization)
        if (used === null) continue
        const remaining = Math.max(0, Math.min(100, 100 - used))
        const resetAt = typeof snapshot.resets_at === "string" ? Date.parse(snapshot.resets_at) : Number.NaN
        entries.push({
            id,
            name,
            remaining,
            unit: "%",
            progress: remaining,
            window,
            ...(Number.isFinite(resetAt) ? { reset: Math.max(0, Math.ceil((resetAt - Date.now()) / 1000)) } : {}),
        })
    }
    const extra = isObject(payload.extra_usage) ? payload.extra_usage : null
    if (extra?.is_enabled === true) {
        // Amounts are in minor currency units (for example cents).
        const scale = 10 ** (toNumber(extra.decimal_places) ?? 2)
        const used = toNumber(extra.used_credits)
        const limit = toNumber(extra.monthly_limit)
        const currency = typeof extra.currency === "string" ? extra.currency : "USD"
        if (used !== null && limit !== null && limit > 0) {
            const usedPercent = Math.max(0, Math.min(100, toNumber(extra.utilization) ?? used / limit * 100))
            entries.push({
                id: "extra-usage",
                name: "Extra usage",
                remaining: Number((used / scale).toFixed(2)),
                unit: ` / ${Number((limit / scale).toFixed(2))} ${currency}`,
                progress: 100 - usedPercent,
            })
        }
    }
    return entries
}

function extractResetCreditEntry(payload: unknown): QuotaEntry | null {
    if (!isObject(payload)) return null
    const availableCount = toNumber(payload.available_count)
    if (availableCount === null || availableCount < 0) return null
    const now = Date.now()
    const expiries = Array.isArray(payload.credits)
        ? payload.credits
            .filter((credit): credit is Record<string, unknown> => isObject(credit) && credit.status === "available")
            .map((credit) => typeof credit.expires_at === "string" ? Date.parse(credit.expires_at) : Number.NaN)
            .filter((expiresAt) => Number.isFinite(expiresAt) && expiresAt > now)
            .sort((left, right) => left - right)
        : []
    return {
        id: "reset-credits",
        name: "Limit Reset Credits",
        remaining: availableCount,
        unit: " available",
        expiries: expiries.map((expiresAt) => Math.ceil((expiresAt - now) / 1000)),
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function toNumber(value: unknown) {
    if (typeof value === "number" && Number.isFinite(value)) return value
    if (typeof value === "string") {
        const parsed = Number.parseFloat(value)
        if (Number.isFinite(parsed)) return parsed
    }
    return null
}

function describeWindow(seconds: number) {
    const minutes = Math.round(seconds / 60)
    if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h window`
    return `${minutes}m window`
}
