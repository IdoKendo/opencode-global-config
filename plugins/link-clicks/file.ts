import { spawn } from "node:child_process"
import { constants } from "node:fs"
import { open } from "node:fs/promises"
import { homedir } from "node:os"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { CliRenderer } from "@opentui/core"

export async function readPreview(href: string, directory: string) {
  const anchor = /#L(\d+)(?:-L?(\d+))?$/i.exec(href)
  const target = anchor ? href.slice(0, anchor.index) : href
  if (!target || target.startsWith("#") || target.startsWith("//")) {
    throw new Error("This link does not specify a local file.")
  }

  let path: string
  if (/^file:/i.test(target)) {
    path = fileURLToPath(target)
  } else {
    if (/^[a-z][a-z\d+.-]*:/i.test(target)) throw new Error("Only local files can be previewed.")
    let name = target
    try { name = decodeURIComponent(target) } catch { /* Literal percent in a filename. */ }
    path = name.startsWith("~/") ? resolve(homedir(), name.slice(2)) : resolve(directory, name)
  }

  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error("The link does not point to a regular file.")
    if (stat.size > 4 * 1024 * 1024) throw new Error("The file exceeds the 4 MiB text preview limit.")
    const bytes = await handle.readFile()
    if (bytes.includes(0)) throw new Error("Binary files cannot be previewed as text.")
    const lines = bytes.toString("utf8").replace(/\r\n/g, "\n").split("\n")
    if (lines.length > 1 && lines.at(-1) === "") lines.pop()
    const line = (value: string) => Math.max(1, Math.min(lines.length, Number(value)))
    const start = anchor ? line(anchor[1]) : 1
    const end = anchor?.[2] ? Math.max(start, line(anchor[2])) : start
    return { path, lines, start, end, anchored: Boolean(anchor) }
  } finally {
    await handle.close()
  }
}

export async function editFile(renderer: CliRenderer, directory: string, path: string, line: number) {
  const editor = process.env.EDITOR || process.env.VISUAL || "vi"
  const args = /(?:^|\/|\s)(?:vi|n?vim|vimdiff|view|nano|emacs)(?:\s|$)/.test(editor)
    ? [`+${line}`, path]
    : [path]
  await renderer.suspend()
  try {
    await new Promise<void>((done, fail) => {
      // EDITOR is the user's command. The link itself is always a separate argv value.
      const child = spawn("/bin/sh", ["-c", `exec ${editor} "$@"`, "editor", ...args], {
        cwd: directory,
        stdio: "inherit",
      })
      child.once("error", fail)
      child.once("close", (code, signal) => {
        if (code === 0) done()
        else fail(new Error(`Editor exited with ${signal || `code ${code}`}.`))
      })
    })
  } finally {
    await renderer.resume()
  }
}
