import { marked } from "marked"
import type { SessionMessageAssistant } from "@opencode/client"

export type ResponseLink = { label: string; href: string }

export function responseLinks(message: SessionMessageAssistant): ResponseLink[] {
  const seen = new Set<string>()
  const links: ResponseLink[] = []
  for (const part of message.content) {
    if (part.type !== "text") continue
    marked.walkTokens(marked.lexer(part.text), (token) => {
      if (token.type !== "link" || !token.href || seen.has(token.href)) return
      seen.add(token.href)
      links.push({ label: token.text.trim() || token.href, href: token.href })
    })
  }
  return links
}
