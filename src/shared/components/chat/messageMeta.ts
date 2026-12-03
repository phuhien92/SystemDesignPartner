export function formatMessageMeta(who: string, detail?: string): string {
  return detail ? `${who} · ${detail}` : who;
}
