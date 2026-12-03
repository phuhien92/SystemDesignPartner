import { webAddress } from "../../../shared/lib/links/webAddress";

/** A web page an answer points to, and the words shown for it. */
export type AnswerLink = { title: string; url: string };

/** A tutor answer as the panel shows it: its text with any links in place, and the source links listed under it. */
export type ReadAnswer = { parts: Array<string | AnswerLink>; sources: AnswerLink[] };

// A Markdown link [title](address) or a bare address. Only http(s) is matched, and webAddress checks each one again.
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>()[\]]+/g;
// Punctuation after a bare address in a sentence belongs to the sentence.
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/;
const LIST_MARKER = /^(?:[-*•]|\d+[.)])\s+/;
const MARKDOWN_LINE = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)\.?$/;
// A bare address alone on its line, or after a title: "Title: address", "Title - address", "Title (address)".
const ADDRESS_LINE = /^(?:(.+?)\s*(?::|\s[-–—]|\()\s*)?<?(https?:\/\/[^\s<>()[\]]+?)[>)]?\.?$/;
// A short label such as "Sources:" or "Further reading:" just above the source lines; the chips replace it.
const SOURCES_LABEL = /^[^\s:]+(?:\s+[^\s:]+){0,2}:$/;
const PAGE_EXTENSION = /\.(?:html?|php|aspx?|md|pdf)$/i;

function splitLinks(text: string): Array<string | AnswerLink> {
  const parts: Array<string | AnswerLink> = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const start = match.index ?? 0;
    const named = match[1] !== undefined;
    const raw = named ? match[0] : match[0].replace(TRAILING_PUNCTUATION, "");
    const url = webAddress(named ? match[2] : raw);
    if (!url) continue;
    if (start > last) parts.push(text.slice(last, start));
    parts.push({ title: named ? match[1].trim() : raw, url });
    last = start + raw.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** A name for a page given only its address: the last part of its path in words, else the site. */
function titleFromUrl(url: string): string {
  const { hostname, pathname } = new URL(url);
  const slug = pathname.split("/").filter(Boolean).pop() ?? "";
  let words: string;
  try {
    words = decodeURIComponent(slug);
  } catch {
    // A malformed %-escape keeps the path part as written.
    words = slug;
  }
  words = words.replace(PAGE_EXTENSION, "").replace(/[-_+]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : hostname.replace(/^www\./, "");
}

function sourceLine(line: string): AnswerLink | undefined {
  const rest = line.replace(LIST_MARKER, "");
  const markdown = rest.match(MARKDOWN_LINE);
  if (markdown) {
    const url = webAddress(markdown[2]);
    return url ? { title: markdown[1].trim(), url } : undefined;
  }
  const address = rest.match(ADDRESS_LINE);
  const url = address && webAddress(address[2]);
  if (!address || !url) return undefined;
  return { title: address[1]?.trim() || titleFromUrl(url), url };
}

/**
 * Splits an answer into its text and the source links it ends with. Lines at the end that hold only a link become
 * sources, shown as chips under the answer; a link inside a sentence stays where it is, as a link.
 */
export function readAnswer(text: string): ReadAnswer {
  const lines = text.trimEnd().split("\n");
  const found: AnswerLink[] = [];
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1].trim();
    if (line !== "") {
      const source = sourceLine(line);
      if (!source) break;
      found.unshift(source);
    }
    end--;
  }
  if (found.length > 0 && end > 0 && SOURCES_LABEL.test(lines[end - 1].trim())) end--;

  const body = lines.slice(0, end).join("\n").trimEnd();
  const sources = found.filter((s, i) => found.findIndex((other) => other.url === s.url) === i);
  return { parts: body ? splitLinks(body) : [], sources };
}

/**
 * An answer as plain text for the clipboard. A link in a sentence keeps its address in brackets after its title, and
 * the sources under the answer follow as a list, so no address is lost when the chips are not pasted.
 */
export function answerCopyText(text: string): string {
  const { parts, sources } = readAnswer(text);
  const body = parts
    .map((part) => (typeof part === "string" ? part : part.title === part.url ? part.url : `${part.title} (${part.url})`))
    .join("");
  const list = sources.map((source) => `- ${source.title}: ${source.url}`).join("\n");
  return [body, list && `Sources:\n${list}`].filter(Boolean).join("\n\n");
}
