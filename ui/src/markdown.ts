/** Lightweight, XSS-safe Markdown renderer with clickable local file links. */

export function escHtml(raw: unknown): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface ParsedFileLink {
  path: string;
  line: string;
}

export function parseLocalTarget(rawTarget: string, workspace?: string): ParsedFileLink | null {
  let target = rawTarget.trim();
  if (!target) return null;
  // Reject non-file URL schemes (http/https handled separately, javascript/data blocked).
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^file:\/\//i.test(target) && !/^[a-z]:[\\/]/i.test(target)) {
    return null;
  }

  let line = '';
  const hashLine = target.match(/#L(\d+)(?:-L?\d+)?$/i);
  if (hashLine) {
    line = hashLine[1];
    target = target.slice(0, hashLine.index);
  }
  const colonLine = target.match(/:(\d+)(?::\d+)?$/);
  if (colonLine) {
    if (!line) line = colonLine[1];
    target = target.slice(0, colonLine.index);
  }

  if (/^file:\/\//i.test(target)) {
    let stripped = target.replace(/^file:\/\/\/?/i, '');
    try {
      stripped = decodeURIComponent(stripped);
    } catch {
      // Keep original if malformed percent-encoding.
    }
    if (/^[a-z]:[\\/]/i.test(stripped)) {
      return { path: stripped.replaceAll('/', '\\'), line };
    }
    if (stripped.startsWith('/')) {
      return { path: stripped, line };
    }
    return null;
  }

  // Codex style: /D:/Projects/... -> D:\Projects\...
  if (/^\/[a-z]:[\\/]/i.test(target)) {
    let normalized = target.slice(1);
    try {
      normalized = decodeURIComponent(normalized);
    } catch {
      // Keep raw path when not percent-encoded.
    }
    return { path: normalized.replaceAll('/', '\\'), line };
  }

  // Standard Windows absolute path: D:/... or D:\...
  if (/^[a-z]:[\\/]/i.test(target)) {
    return { path: target.replaceAll('/', '\\'), line };
  }

  // Relative path resolved against task workspace (e.g. codex_collab/server.py:120)
  if (workspace && !target.startsWith('#') && !target.startsWith('/') && !target.includes('..')) {
    const cleanWs = workspace.replace(/[\\/]+$/, '');
    const cleanRel = target.replace(/^\.[\\/]/, '').replaceAll('/', '\\');
    if (cleanRel && !/^[a-z]+:/i.test(cleanRel)) {
      return { path: `${cleanWs}\\${cleanRel}`, line };
    }
  }

  return null;
}

export function toFileUri(localPath: string): string {
  const slash = localPath.replaceAll('\\', '/');
  const segments = slash.split('/').map((seg, idx) => {
    if (idx === 0 && /^[a-z]:$/i.test(seg)) return seg;
    return encodeURIComponent(seg);
  });
  const joined = segments.join('/');
  return joined.startsWith('/') ? `file://${joined}` : `file:///${joined}`;
}

function renderInline(raw: string, workspace?: string, lang: 'zh-CN' | 'en' = 'zh-CN'): string {
  const isEn = lang === 'en';
  const codeTokens: string[] = [];
  let text = raw.replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code class="md-code">${escHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  const linkTokens: string[] = [];
  text = text.replace(/\[([^\]]+)\]\(([^)\r\n]+)\)/g, (_m, label: string, href: string) => {
    const trimmedHref = href.trim();
    const idx = linkTokens.length;
    if (/^https?:\/\//i.test(trimmedHref)) {
      const extTip = isEn ? `Open link in browser: ${trimmedHref}` : `在浏览器打开链接：${trimmedHref}`;
      linkTokens.push(
        `<a class="md-ext-link" href="#" data-ext-url="${escHtml(trimmedHref)}" title="${escHtml(extTip)}">${escHtml(label)}</a>`
      );
      return `\u0000LINK${idx}\u0000`;
    }
    const parsed = parseLocalTarget(trimmedHref, workspace);
    if (parsed) {
      const targetStr = `${parsed.path}${parsed.line ? `:${parsed.line}` : ''}`;
      const tip = isEn
        ? `Click to open file (Ctrl+Click to reveal in folder): ${targetStr}`
        : `点击打开文件（Ctrl+点击 或全局面板点击在文件夹中定位）：${targetStr}`;
      linkTokens.push(
        `<a class="md-file-link" href="#" data-file-path="${escHtml(parsed.path)}" data-line="${escHtml(parsed.line)}" title="${escHtml(tip)}">${escHtml(label)}</a>`
      );
      return `\u0000LINK${idx}\u0000`;
    }
    return escHtml(label);
  });

  text = escHtml(text);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  text = text.replace(/\u0000LINK(\d+)\u0000/g, (_m, idx) => linkTokens[Number(idx)] || '');
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeTokens[Number(idx)] || '');
  return text;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(trimmed);
}

export function renderMarkdown(raw: string, workspace?: string, lang: 'zh-CN' | 'en' = 'zh-CN'): string {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```([\w-]*)\s*$/);
    if (fence) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      html.push(`<pre class="md-pre"><code>${escHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      html.push('<hr class="md-hr" />');
      i += 1;
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const level = Math.min(4, heading[1].length);
      html.push(`<div class="md-h md-h${level}">${renderInline(heading[2], workspace, lang)}</div>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote class="md-quote">${renderMarkdown(quoteLines.join('\n'), workspace, lang)}</blockquote>`);
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const th = headers.map((c) => `<th>${renderInline(c, workspace, lang)}</th>`).join('');
      const trs = bodyRows.map((row) =>
        `<tr>${headers.map((_, idx) => `<td>${renderInline(row[idx] || '', workspace, lang)}</td>`).join('')}</tr>`
      ).join('');
      html.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''), workspace, lang)}</li>`);
        i += 1;
      }
      html.push(`<ul class="md-list">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''), workspace, lang)}</li>`);
        i += 1;
      }
      html.push(`<ol class="md-list">${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length
      && lines[i].trim()
      && !/^```/.test(lines[i])
      && !/^#{1,6}\s+/.test(lines[i])
      && !/^\s*>\s?/.test(lines[i])
      && !/^\s*[-*+]\s+/.test(lines[i])
      && !/^\s*\d+\.\s+/.test(lines[i])
      && !/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(lines[i])
      && !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    html.push(`<p class="md-p">${paraLines.map((l) => renderInline(l, workspace, lang)).join('<br />')}</p>`);
  }

  return `<div class="md-body">${html.join('')}</div>`;
}
