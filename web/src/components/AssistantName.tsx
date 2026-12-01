import { useProfile } from "../lib/api";

/** The assistant's chosen name (and emoji), e.g. "Juno 🦉". The AI behind it is Claude. */
export function AssistantName({ emoji = false }: { emoji?: boolean }) {
  const p = useProfile();
  return <>{p.assistantName}{emoji && p.assistantEmoji ? ` ${p.assistantEmoji}` : ""}</>;
}
