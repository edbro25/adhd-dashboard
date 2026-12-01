import type { DB } from "./db";
import { addDays, MIN, startOfDay } from "./time";

// Default projects + realistic sample history so the dashboard is useful on first open.
// Sample entries use source='sample' and sample tasks is_sample=1, so they can be removed in Settings
// without touching anything you've tracked yourself.

export const DEFAULT_PROJECTS = [
  { name: "SPAT", color: "#3987e5" },
  { name: "Walmart", color: "#d95926" },
  { name: "Wonder Create", color: "#199e70" },
  { name: "Yankee Clipper", color: "#c98500" },
  { name: "Coloring Book", color: "#d55181" },
];

const SAMPLE_TASKS: Record<string, string[]> = {
  SPAT: ["Review outstanding development tasks", "Fix flaky map export", "Write release notes", "Triage new issues", "Refactor data loader"],
  Walmart: ["Respond to outstanding project emails", "Prep weekly status update", "Review vendor requirements", "Update pricing sheet"],
  "Wonder Create": ["Complete next creative deliverable", "Storyboard episode 3", "Collect client feedback", "Export final assets"],
  "Yankee Clipper": ["Review project progress", "Draft budget for Q1", "Call with designer"],
  "Coloring Book": ["Complete production tasks", "Ink pages 12–16", "Proof cover design", "Upload print files", "Write back-cover copy"],
};

/** Deterministic PRNG so sample data is stable across resets. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function seedProjects(db: DB) {
  const count = (db.prepare("SELECT COUNT(*) c FROM projects").get() as { c: number }).c;
  if (count > 0) return;
  const ins = db.prepare("INSERT INTO projects (name, color, daily_goal_minutes, sort_order, created_at) VALUES (?, ?, 0, ?, ?)");
  const created = addDays(startOfDay(Date.now()), -75);
  DEFAULT_PROJECTS.forEach((p, i) => ins.run(p.name, p.color, i, created));
}

export function seedSampleData(db: DB, now = Date.now(), days = 75) {
  seedProjects(db);
  const projects = db.prepare("SELECT id, name FROM projects WHERE archived = 0 ORDER BY sort_order").all() as { id: number; name: string }[];
  const rand = rng(42);
  const insEntry = db.prepare("INSERT INTO time_entries (project_id, started_at, ended_at, source) VALUES (?, ?, ?, 'sample')");
  const insTask = db.prepare(
    "INSERT INTO tasks (project_id, title, status, is_current, created_at, completed_at, is_sample) VALUES (?, ?, ?, ?, ?, ?, 1)",
  );
  const today0 = startOfDay(now);

  db.transaction(() => {
    // Tasks: first is current, a couple done in the past, rest open.
    for (const p of projects) {
      const titles = SAMPLE_TASKS[p.name] ?? ["Plan next milestone", "Review progress", "Clear inbox"];
      titles.forEach((title, i) => {
        const done = i >= titles.length - 2 && i > 0;
        const created = addDays(today0, -Math.floor(10 + rand() * 40));
        const completed = done ? addDays(today0, -Math.floor(rand() * 9)) + (9 + rand() * 8) * 60 * MIN : null;
        insTask.run(p.id, title, done ? "done" : i === 0 ? "doing" : "todo", i === 0 ? 1 : 0, created, completed);
      });
      // Some older completed tasks to fill analytics.
      for (let k = 0; k < 8; k++) {
        const t = addDays(today0, -Math.floor(10 + rand() * (days - 10))) + (10 + rand() * 8) * 60 * MIN;
        insTask.run(p.id, `${["Ship", "Review", "Draft", "Fix", "Plan"][k % 5]} ${["update", "batch", "milestone", "notes", "checklist"][(k * 3) % 5]} #${k + 1}`, "done", 0, t - 3 * 86400000, t);
      }
    }

    // Time entries for past days. Weekdays heavier, a few skipped days, slow upward trend.
    for (let d = days; d >= 1; d--) {
      const day0 = addDays(today0, -d);
      const dow = new Date(day0).getDay();
      const weekend = dow === 0 || dow === 6;
      if (rand() < (weekend ? 0.45 : 0.08)) continue; // day off
      const trend = 0.75 + (1 - d / days) * 0.4;
      const target = (weekend ? 90 : 175) * trend * (0.6 + rand() * 0.75); // minutes
      let cursor = day0 + (8.5 + rand() * 2) * 60 * MIN;
      let spent = 0;
      // Usually 2–5 projects a day, skewed so some projects lag (gives Today's Focus something to do).
      const order = [...projects].sort(() => rand() - 0.5).slice(0, 2 + Math.floor(rand() * 4));
      while (spent < target) {
        const p = order[Math.floor(rand() * order.length)];
        const len = Math.round(15 + rand() * 55);
        insEntry.run(p.id, cursor, cursor + len * MIN);
        spent += len;
        cursor += (len + 5 + rand() * 50) * MIN;
      }
    }

    // Today: a believable morning, never past "now".
    let cursor = today0 + 8.75 * 60 * MIN;
    for (const [idx, len] of [[0, 45], [1, 35], [2, 25]] as const) {
      const p = projects[idx];
      if (!p || cursor + len * MIN > now) break;
      insEntry.run(p.id, cursor, cursor + len * MIN);
      cursor += (len + 12) * MIN;
    }
  })();
}

export function removeSampleData(db: DB) {
  db.transaction(() => {
    db.prepare("DELETE FROM time_entries WHERE source = 'sample'").run();
    db.prepare("DELETE FROM tasks WHERE is_sample = 1").run();
  })();
}

export function resetAll(db: DB) {
  db.transaction(() => {
    db.exec("DELETE FROM time_entries; DELETE FROM tasks; DELETE FROM projects; DELETE FROM settings;");
    db.exec("UPDATE timer_state SET status='idle', project_id=NULL, task_id=NULL, entry_id=NULL, session_started_at=NULL, session_accumulated_ms=0, segment_started_at=NULL");
  })();
}

// `npm run seed` → wipe and reseed
if (process.argv[1]?.endsWith("seed.ts") && process.argv.includes("--reset")) {
  const { openDb } = await import("./db");
  const db = openDb();
  resetAll(db);
  seedSampleData(db);
  console.log("Seeded sample data.");
}
