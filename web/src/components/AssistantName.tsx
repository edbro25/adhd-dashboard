import { useProfile } from "../lib/api";

/** The assistant's chosen name with its picture, e.g. "Juno 🦉" or "Juno [photo]". The AI behind it is Claude. */
export function AssistantName({ emoji = false }: { emoji?: boolean }) {
  const p = useProfile();
  if (!emoji) return <>{p.assistantName}</>;
  if (p.assistantAvatar)
    return (
      <span className="inline-flex items-center gap-1 align-[-0.2em]">
        {p.assistantName}
        <img src={p.assistantAvatar} alt="" className="inline-block h-[1.2em] w-[1.2em] rounded-full object-cover" draggable={false} />
      </span>
    );
  return <>{p.assistantName}{p.assistantEmoji ? ` ${p.assistantEmoji}` : ""}</>;
}
