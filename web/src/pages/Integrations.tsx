import { useQuery } from "@tanstack/react-query";
import { Bot, CalendarDays, Github, Mail, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { Card } from "../components/ui";

type IntegrationInfo = {
  id: string; name: string; description: string; category: string; phase: number;
  scopes: { id: string; description: string; write?: boolean }[]; missingEnv: string[]; status: string; available: boolean;
};
const ICONS: Record<string, typeof Bot> = { calendar: CalendarDays, dev: Github, email: Mail, ai: Bot };

export default function Integrations() {
  const { data = [] } = useQuery({ queryKey: ["integrations"], queryFn: () => api<IntegrationInfo[]>("/integrations") });
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Optional plugins that bring your other tools into the dashboard. The core works without any of them.
          Credentials live in your local <code className="text-fg">.env</code> and database, and never in the repository.
        </p>
      </header>
      <div className="grid gap-3 md:grid-cols-2">
        {data.map((i) => {
          const Icon = ICONS[i.category] ?? Bot;
          return (
            <Card key={i.id} className="flex flex-col p-5">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-raised"><Icon size={19} /></div>
                <div className="flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{i.name}</h3>
                    <span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">Phase {i.phase}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted">{i.description}</p>
                </div>
              </div>
              <div className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs">
                <p className="flex items-center gap-1.5 font-medium text-muted"><ShieldCheck size={13} /> Will ask for</p>
                {i.scopes.map((s) => (
                  <p key={s.id} className="pl-5 text-faint">{s.description} {s.write ? <span className="text-warn">(can change data)</span> : <span>(read-only)</span>}</p>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-xs text-faint">{i.available ? i.status : "Not available yet"}</span>
                <button disabled className="h-8 rounded-lg bg-raised px-3 text-xs font-medium text-muted opacity-60">Connect</button>
              </div>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-faint">Building an integration? See <code>docs/INTEGRATIONS.md</code>.</p>
    </div>
  );
}
