import { useProfile } from "../lib/api";
import { cn } from "./ui";
import type { Profile } from "@shared/persona";

/**
 * The assistant's picture: your uploaded photo, or its emoji in a circle.
 * Size with `size` (pixels) or with classes (e.g. "h-14 w-14 text-3xl sm:h-[72px] sm:w-[72px]").
 */
export function AssistantAvatar({ size, profile, className }: { size?: number; profile?: Profile; className?: string }) {
  const saved = useProfile();
  const p = profile ?? saved; // Settings passes its unsaved draft for the live preview
  const style = size ? { width: size, height: size, fontSize: Math.round(size * 0.55) } : undefined;
  return p.assistantAvatar ? (
    <img src={p.assistantAvatar} alt={p.assistantName} style={style} className={cn("shrink-0 rounded-full object-cover ring-1 ring-line", className)} draggable={false} />
  ) : (
    <span style={style} className={cn("grid shrink-0 place-items-center rounded-full bg-raised leading-none", className)} role="img" aria-label={p.assistantName}>
      {p.assistantEmoji || "✨"}
    </span>
  );
}
