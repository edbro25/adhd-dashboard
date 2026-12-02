import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { renderSVG } from "uqr";
import { X } from "lucide-react";
import { api } from "../lib/api";
import type { RemoteStatus } from "../../../server/remote";

/** The private address your phone can open: Tailscale Serve, or a connected Cloudflare Tunnel. Null when neither is set up. */
export function usePhoneUrl(): string | null {
  const { data } = useQuery({ queryKey: ["remote-access"], queryFn: () => api<RemoteStatus>("/remote-access"), staleTime: 60_000 });
  if (!data) return null;
  if (data.tailscale.url && !data.tailscale.funnel) return `${data.tailscale.url}/`;
  if (data.state === "connected" && data.hostname) return `https://${data.hostname}/`;
  return null;
}

/** Full-panel overlay with a QR code for the phone link. Generated locally; nothing is sent anywhere. */
export function PhoneQr({ url, via, onClose }: { url: string; via: "tailscale" | "cloudflare"; onClose: () => void }) {
  // Dark modules on white with a quiet zone: what phone cameras read most reliably, in light or dark mode.
  const src = useMemo(() => `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(url, { ecc: "M", border: 2 }))}`, [url]);
  return (
    <div role="dialog" aria-modal aria-label="Open on your phone" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-panel/95 p-5 text-center backdrop-blur-sm">
      <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 rounded-full p-1.5 text-muted hover:bg-raised hover:text-fg"><X size={16} /></button>
      <p className="text-sm font-semibold">Open on your phone</p>
      <img src={src} alt={`QR code for ${url}`} className="h-48 w-48 rounded-xl bg-white p-2 shadow-lg" draggable={false} />
      <p className="max-w-[260px] text-xs text-muted">
        Point your iPhone camera at the code and tap the link.
        {via === "tailscale" ? " Tailscale needs to be on." : " Sign in with your Cloudflare code."}
      </p>
      <p className="max-w-full break-all font-mono text-[10.5px] text-faint">{url}</p>
      <button onClick={onClose} className="mt-1 rounded-lg px-3 py-1.5 text-xs font-medium text-accent hover:bg-raised">Done</button>
    </div>
  );
}
