import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRequire } from "node:module"
import { test } from "node:test"
import vm from "node:vm"
import ts from "typescript"

function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), "quota-test-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    return { dir, now: 0, account: "first", token: "test" }
}

async function client(state, fetch) {
    const require = createRequire(import.meta.url)
    const context = vm.createContext({
        process: { platform: "linux", pid: process.pid, env: { XDG_CACHE_HOME: state.dir, CLAUDE_CONFIG_DIR: state.dir } },
        Date: class extends Date { static now() { return state.now } },
        AbortSignal,
        fetch,
        require(id) {
            if (id === "node:fs/promises") {
                const fs = require(id)
                return { ...fs, readFile: async (path, ...args) => {
                    if (path === join(state.dir, ".credentials.json")) return JSON.stringify({ claudeAiOauth: { accessToken: state.token, expiresAt: state.expiresAt } })
                    if (path === join(state.dir, ".claude.json")) return JSON.stringify({ oauthAccount: { accountUuid: state.account } })
                    return fs.readFile(path, ...args)
                } }
            }
            if (id === "@opencode/plugin") return { Plugin: { define: plugin => plugin } }
            if (id === "@opencode/plugin/rpc") return { Rpc: { define: rpc => rpc } }
            if (id === "./rpc.js") return load("rpc")
            if (id === "./cache.js") return load("cache")
            return require(id)
        },
    })
    function load(name) {
        const source = readFileSync(new URL(`../../plugins/quota-usage/${name}.ts`, import.meta.url), "utf8")
        const { outputText } = ts.transpileModule(source, {
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
        })
        return vm.runInContext(`(exports => { ${outputText}; return exports })({})`, context)
    }
    let read
    await load("index").default.setup({
        integration: {
            list: async () => ({ data: [{ id: state.openai ? "openai" : "claude-agent", connections: [{ type: "credential", method: state.openai ? "oauth" : "external" }] }] }),
            connection: {
                active: async () => ({ type: "credential", method: "oauth" }),
                resolve: async () => ({ type: "oauth", access: state.token, metadata: { accountID: state.account, enterpriseUrl: state.url } }),
            },
        },
        rpc: { register(_, handlers) { read = async (input = {}) => (await handlers.read(input, { signal: new AbortController().signal })).providers[0] } },
    })
    return read
}

test("OpenAI shares usage and credit reads, ages both timers and refreshes after redemption", async t => {
    const state = { ...fixture(t), openai: true }
    const requests = { usage: 0, credits: 0 }
    const fetch = async url => {
        if (url.endsWith("/wham/usage")) {
            requests.usage++
            return Response.json({ rate_limit: { primary_window: { used_percent: 20, reset_after_seconds: 600 } } })
        }
        assert.ok(url.endsWith("/wham/rate-limit-reset-credits"))
        requests.credits++
        return Response.json({ available_count: requests.credits === 1 ? 1 : 0,
            credits: requests.credits === 1 ? [{ status: "available", expires_at: new Date(300_000).toISOString() }] : [] })
    }
    const a = await client(state, fetch)
    const b = await client(state, fetch)
    const results = await Promise.all([a(), b(), a()])
    for (const result of results) {
        assert.equal(result.entries[0].remaining, 80)
        assert.equal("error" in result, false, "RPC requires a string when error is present")
    }
    assert.deepEqual(requests, { usage: 1, credits: 1 })
    state.now = 179_999
    state.token = "rotated"
    const hit = await b()
    assert.equal(hit.entries[0].reset, 421)
    assert.equal(hit.entries[1].expiries[0], 121)
    state.now++
    await a()
    assert.deepEqual(requests, { usage: 2, credits: 2 })
    await b({ refreshOpenAI: true })
    assert.deepEqual(requests, { usage: 3, credits: 3 })
    state.account = "other"
    await b()
    assert.deepEqual(requests, { usage: 4, credits: 4 })
    state.url = "https://example.invalid/backend-api"
    await b()
    assert.deepEqual(requests, { usage: 5, credits: 5 })
})

test("OpenAI persists endpoint-specific 429s and never bypasses Retry-After on redemption", async t => {
    const state = { ...fixture(t), openai: true }
    let usage = 0
    let credits = 0
    const fetch = async url => {
        if (url.endsWith("/wham/usage")) {
            if (++usage === 2) return new Response(null, { status: 429, headers: { "Retry-After": "600" } })
            return Response.json({ rate_limit: { primary_window: { used_percent: 25 } } })
        }
        if (++credits === 1) return new Response(null, { status: 429 })
        return Response.json({ available_count: 2 })
    }
    const read = await client(state, fetch)
    assert.equal((await read()).entries[0].remaining, 75)
    state.now = 180_000
    const stale = await read()
    assert.match(stale.error, /rate limited/i)
    assert.equal(stale.entries[0].remaining, 75)
    assert.equal(credits, 1)
    const restarted = await client(state, fetch)
    state.now = 779_999
    const partial = await restarted({ refreshOpenAI: true })
    assert.equal(partial.entries[1].remaining, 2)
    assert.equal(usage, 2)
    state.now++
    assert.equal((await restarted()).error, undefined)
    assert.equal(usage, 3)
})

test("Claude quota keeps the last reading during backoff and resets the delay on recovery", async t => {
    const state = fixture(t)
    const minute = 60_000
    let requests = 0
    let retryAfter
    const fetch = async () => {
        requests++
        return retryAfter === undefined
            ? Response.json({ five_hour: { utilization: requests === 1 ? 100 : 10 } })
            : new Response(null, { status: 429, headers: { "Retry-After": retryAfter } })
    }
    let read = await client(state, fetch)
    await read()
    retryAfter = "0"
    async function afterDelay(minutes) {
        const before = requests
        state.now += minutes * minute - 1
        await read()
        assert.equal(requests, before, `no request before ${minutes}m`)
        state.now++
        const result = await read()
        assert.equal(requests, before + 1)
        return result
    }
    for (const delay of [5, 5, 10, 20, 30]) {
        const cached = await afterDelay(delay)
        assert.equal(cached.entries[0].remaining, 0)
        assert.match(cached.error, /rate limited/i)
        read = await client(state, fetch)
    }
    retryAfter = "2400"
    await afterDelay(30)
    retryAfter = undefined
    const fresh = await afterDelay(40)
    assert.equal(fresh.error, undefined)
    assert.equal(fresh.entries[0].remaining, 90)
    retryAfter = "0"
    await afterDelay(5)
    await afterDelay(5)
})

test("independent plugin instances share a refresh and isolate account changes", async t => {
    const state = fixture(t)
    state.now = 10_000
    let requests = 0
    const fetch = async () => {
        requests++
        await new Promise(resolve => setTimeout(resolve, 30))
        return Response.json({ five_hour: { utilization: state.account === "first" ? 25 : 90 } })
    }
    const a = await client(state, fetch)
    const b = await client(state, fetch)
    const results = await Promise.all([a(), a(), b()])
    assert.equal(requests, 1)
    for (const result of results) assert.equal(result.entries[0].remaining, 75)
    state.token = "rotated"
    state.now -= 5_000
    await b()
    assert.equal(requests, 1)
    state.now--
    await b()
    assert.equal(requests, 2)
    state.now = 10_000
    state.account = "second"
    assert.equal((await a()).entries[0].remaining, 10)
    assert.equal(requests, 3)
})

test("an abandoned refresh does not erase the last reading on failure", async t => {
    const state = fixture(t)
    state.now = Date.now()
    let requests = 0
    const read = await client(state, async () => {
        requests++
        if (requests === 2) throw new Error("offline")
        return Response.json({ five_hour: { utilization: requests === 1 ? 20 : 40 } })
    })
    await read()
    const dir = join(state.dir, "opencode", "claude-quota")
    const lock = join(dir, `${readdirSync(dir)[0]}.lock`)
    mkdirSync(lock)
    const owner = join(lock, "abandoned")
    writeFileSync(owner, "")
    utimesSync(owner, new Date(state.now), new Date(state.now))
    state.now += 300_000
    const stale = await read()
    assert.match(stale.error, /unable to load/i)
    assert.equal(stale.entries[0].remaining, 80)
    assert.equal(requests, 2)
    assert.equal((await read()).entries[0].remaining, 60)
})

test("an expired Claude login keeps the last reading without a usage request", async t => {
    const state = fixture(t)
    state.now = 10_000
    let requests = 0
    const read = await client(state, async () => {
        requests++
        return Response.json({ five_hour: { utilization: 35, resets_at: new Date(state.now + 600_000).toISOString() } })
    })
    await read()
    state.now += 300_000
    state.expiresAt = state.now
    const stale = await read()
    assert.match(stale.error, /login expired/i)
    assert.equal(stale.entries[0].remaining, 65)
    assert.equal(stale.entries[0].reset, 300)
    assert.equal(requests, 1)
    state.token = "refreshed"
    state.expiresAt = state.now + 1
    assert.equal((await read()).error, undefined)
    assert.equal(requests, 2)
})

test("a cold 429 survives restart without leaking into another credential when metadata is absent", async t => {
    const state = fixture(t)
    state.account = undefined
    let requests = 0
    const fetch = async () => {
        requests++
        return requests === 1 ? new Response(null, { status: 429 }) : Response.json({ five_hour: { utilization: 30 } })
    }
    const first = await client(state, fetch)
    await first()
    const second = await client(state, fetch)
    const blocked = await second()
    assert.match(blocked.error, /rate limited/i)
    assert.equal(blocked.entries.length, 0)
    assert.equal(requests, 1)
    state.token = "another"
    assert.equal((await second()).entries[0].remaining, 70)
})
