import { useEffect, useState } from "react";
import { Button } from "./ui";

// In-app replacement for window.confirm(), which does nothing in the Mac app's window (it has no browser dialogs).
type Ask = { message: string; action: string; resolve: (ok: boolean) => void };
let show: ((a: Ask) => void) | null = null;

/** Ask before something that's hard to undo. Resolves to true only if the user clicks the action button. */
export const askConfirm = (message: string, action: string) =>
  new Promise<boolean>((resolve) => (show ? show({ message, action, resolve }) : resolve(false)));

/** Mounted once in App. */
export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    show = (next) => setAsk((prev) => (prev?.resolve(false), next));
    return () => void (show = null);
  }, []);
  const answer = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };
  useEffect(() => {
    if (!ask) return;
    // Capture phase, so Esc closes this and not the dialog underneath it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      answer(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [ask]);
  if (!ask) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={() => answer(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={ask.message} className="w-full max-w-sm animate-fade-up space-y-4 rounded-2xl border border-line bg-panel p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <p className="whitespace-pre-line text-sm">{ask.message}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" autoFocus onClick={() => answer(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => answer(true)}>{ask.action}</Button>
        </div>
      </div>
    </div>
  );
}
