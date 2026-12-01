import { Github, Monitor } from "lucide-react";

const REPO = "https://github.com/edbro25/adhd-dashboard";

/** Shown only in the public live demo. */
export function DemoBanner() {
  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-accent/30 bg-accent/10 px-4 py-2 text-sm backdrop-blur sm:px-8">
      <span className="font-medium">Live demo</span>
      <span className="text-muted">Sample data, running entirely in your browser. Nothing is sent anywhere; reload to start over.</span>
      <span className="ml-auto flex gap-3">
        <a className="inline-flex items-center gap-1 text-accent hover:underline" href={`${REPO}/releases/latest`}><Monitor size={14} /> Get the Mac app</a>
        <a className="inline-flex items-center gap-1 text-muted hover:text-fg" href={REPO}><Github size={14} /> GitHub</a>
      </span>
    </div>
  );
}
