// Minimal markdown renderer for grill-with-ui (issue #9).
// Zero dependencies, no build step. Escape first, then add safe tags.
// This module is the testable seam. page.html inlines the same function.
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function formatInline(text: string): string {
  return text
    .replace(/\*\*(?!\s)([^*]+?)(?<!\s)\*\*/g, (_: string, b: string) => `<strong>${b}</strong>`)
    .replace(/(?<!\*)\*(?!\s)([^*]+?)(?<!\s)\*(?!\*)/g, (_: string, i: string) => `<em>${i}</em>`)
    .replace(/(^|\W)_([^_]+?)_(\W|$)/g, (_: string, pre: string, i: string, post: string) => `${pre}<em>${i}</em>${post}`);
}

export function md(text: unknown): string {
  const escaped = esc(text);
  // Protect code spans first so ** and * inside code stay literal.
  const codes: string[] = [];
  const noCode = escaped.replace(/`([^`\n]+?)`/g, (_: string, code: string) => {
    codes.push(`<code>${code}</code>`);
    return `\0CODE${codes.length - 1}\0`;
  });
  // Build links next, formatting the label but keeping the URL literal.
  // The finished <a> tags are stashed like code spans so bold/italic
  // never rewrites the href (e.g. https://example.com/_docs_/x).
  const links: string[] = [];
  const withLinks = noCode.replace(/\[([^\]]+?)\]\(([^)\s]+?)\)/g, (m: string, label: string, url: string) =>
    isSafeUrl(url)
      ? (() => {
          links.push(
            `<a href="${url}" target="_blank" rel="noopener noreferrer">${formatInline(label)}</a>`
          );
          return `\0LINK${links.length - 1}\0`;
        })()
      : m
  );
  const formatted = formatInline(withLinks);
  // Content is already escaped, so this injects only our safe tags.
  return formatted
    .replace(/\0LINK(\d+)\0/g, (m: string, n: string) => links[Number(n)] ?? m)
    .replace(/\0CODE(\d+)\0/g, (m: string, n: string) => codes[Number(n)] ?? m);
}

// Only absolute http(s) links render. Relative paths (/visual would open the
// agent's visual unsandboxed), protocol-relative //host, #fragments, and every
// other scheme stay plain text.
function isSafeUrl(url: string): boolean {
  return /^https?:\/\/[^\s"'<>]+$/.test(url);
}
