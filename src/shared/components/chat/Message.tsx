import type { ReactNode } from "react";
import { formatMessageMeta } from "./messageMeta";

type MessageProps = {
  from: "user" | "assistant";
  children: ReactNode;
  className?: string;
};

export function Message({ from, children, className = "" }: MessageProps) {
  return <div className={`message message--${from} ${className}`}>{children}</div>;
}

export function MessageMeta({ who, detail, children }: { who: string; detail?: string; children?: ReactNode }) {
  return <div className="message-meta">{formatMessageMeta(who, detail)}{children}</div>;
}

export function MessageBody({ children }: { children: ReactNode }) {
  return <div className="message-body">{children}</div>;
}

export function MessageActions({ children }: { children: ReactNode }) {
  return <div className="message-actions">{children}</div>;
}
