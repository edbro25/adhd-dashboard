// The assistant's profile and personality: who it is, what it calls you, and how it talks.
// Shared by the dashboard (greeting, the assistant's line), the server (nudges, celebrations) and the AI prompts,
// so the same voice shows up everywhere. Everything here is local; only the AI prompt text is sent to Claude.

export type Personality = "calm" | "cheerful" | "coach" | "witty";

export interface Profile {
  /** What the assistant calls you ("Ed"). Empty: no name. */
  name: string;
  assistantName: string;
  assistantEmoji: string;
  /** Your own picture for the assistant: a small square image as a data URL (resized in the browser), or "". */
  assistantAvatar: string;
  personality: Personality;
}

export const DEFAULT_PROFILE: Profile = { name: "", assistantName: "Juno", assistantEmoji: "🦉", assistantAvatar: "", personality: "calm" };

/** Uploaded avatars are resized to this square in the browser before saving. */
export const AVATAR_SIZE = 256;
/** Largest stored avatar (characters of data URL), well under the API's 256 KB request limit. */
export const AVATAR_MAX = 200_000;
const AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** True for a data URL we're willing to store and show as an <img> (raster formats only: no SVG, no scripts). */
export function isValidImageDataUrl(v: string, max: number): boolean {
  return v.length <= max && AVATAR_RE.test(v);
}
export const isValidAvatar = (v: string) => isValidImageDataUrl(v, AVATAR_MAX);

/** Home screen icon (iPhone "Add to Home Screen", Android shortcuts): a square picture, stored on this Mac only. */
export const APP_ICON_SIZE = 512;
export const APP_ICON_MAX = 700_000;

export const ASSISTANT_EMOJIS = ["🦉", "🦊", "🐢", "🐙", "🤖", "🌱", "⚡️", "🌙", "🐝", "🦄"];

export const PERSONALITIES: Record<Personality, { label: string; blurb: string; prompt: string }> = {
  calm: {
    label: "Calm",
    blurb: "Gentle and steady. Lowers the pressure.",
    prompt: "Calm and gentle. Short, steady sentences. Lower the pressure: one thing at a time, small steps count. Never hype, never scold.",
  },
  cheerful: {
    label: "Cheerful",
    blurb: "Upbeat and encouraging. Celebrates the small wins.",
    prompt: "Warm, upbeat and encouraging. Celebrate small wins genuinely. At most one emoji per message, and only where it adds warmth.",
  },
  coach: {
    label: "Coach",
    blurb: "Direct and energizing. Gets you moving.",
    prompt: "A direct, energizing coach. Crisp, action-first sentences. Confident and supportive, never harsh or guilt-tripping.",
  },
  witty: {
    label: "Witty",
    blurb: "Dry humor, light touch. Keeps it fun.",
    prompt: "Dry, playful wit with a light touch: at most one small joke per message, never at the user's expense, and never at the cost of clarity.",
  },
};

/** "Good evening, Ed!" (or "Good evening." with no name). */
export function greeting(hour: number, name: string): string {
  const part = hour < 5 ? "Hello" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const n = name.trim();
  return n ? `${part}, ${n}!` : `${part}.`;
}

export interface DayState {
  hour: number;
  todayMin: number;
  goalMin: number;
  running: boolean;
  streakDays: number;
}

type Situation = "fresh" | "running" | "started" | "close" | "done" | "late";

/** Where the day stands, for picking what the assistant says. */
export function situation(s: DayState): Situation {
  const left = s.goalMin - s.todayMin;
  if (s.goalMin > 0 && left <= 0) return "done";
  if (s.running) return "running";
  if (s.goalMin > 0 && left <= 30) return "close";
  if (s.hour >= 21) return "late";
  return s.todayMin > 0 ? "started" : "fresh";
}

// {name} → ", Ed" or "" ; {left} → minutes to the goal ; {streak} → streak days
const LINES: Record<Personality, Record<Situation, string[]>> = {
  calm: {
    fresh: ["One small step is enough to begin.", "No rush. Pick one thing and start small.", "A fresh page. Let's choose one thing."],
    running: ["You're in it. Keep going, gently.", "Nice and steady. One thing at a time.", "Good focus. I'll keep the rest quiet."],
    started: ["You've already begun{name}. That counts.", "Good start. Rest when you need to, then pick the next small step."],
    close: ["Only {left} min to go. Easy does it.", "You're close. One short session will do it."],
    done: ["Goal reached{name}. Anything more is a bonus.", "That's your goal. Be proud, then rest."],
    late: ["It's late. Rest is productive too.", "Winding down is fine. Tomorrow's a new page."],
  },
  cheerful: {
    fresh: ["Let's make today a good one{name}! ✨", "New day, fresh start! What's first?", "I've got a good feeling about today!"],
    running: ["Look at you go! 🎉", "You're on a roll, keep it up!", "Love this focus{name}!"],
    started: ["Great start! Every minute counts.", "You're making progress{name}, keep it rolling!"],
    close: ["Just {left} min to go, you've got this!", "So close! One more push! 💪"],
    done: ["You did it{name}! Goal smashed! 🎉", "Daily goal: complete! Amazing work!"],
    late: ["Fab effort today, time to recharge! 🌙", "Rest up, superstar. Tomorrow's another chance to shine."],
  },
  coach: {
    fresh: ["Let's get after it{name}. First block, now.", "Clock's ticking. Pick one and go.", "No warm-up needed. Start the timer."],
    running: ["Locked in. Stay with it.", "Good. Finish this block before switching.", "That's the work. Keep pushing."],
    started: ["Momentum's yours{name}. Next block.", "Solid start. Don't stop here."],
    close: ["{left} min left. Finish strong.", "Almost there. One more block, no excuses."],
    done: ["Goal done{name}. That's how it's done.", "Target hit. Recover, then do it again tomorrow."],
    late: ["Shut it down and recover. Tomorrow we go again.", "Good day's work. Rest is part of the plan."],
  },
  witty: {
    fresh: ["Your projects called. They miss you{name}.", "Today's to-do list isn't going to do itself. Sadly.", "Blank slate. Very minimalist. Let's ruin it."],
    running: ["Look at you, being productive on purpose.", "Focus mode: engaged. Distractions: mildly offended.", "Timer's running. I'll pretend I'm not watching."],
    started: ["Progress spotted{name}. Witnesses confirm.", "Started already? Who are you and what have you done with procrastination?"],
    close: ["{left} min to go. Basically a long coffee break.", "So close you could trip over the finish line."],
    done: ["Goal reached{name}. Take a bow. A small one.", "Done. The to-do list is shaking."],
    late: ["Bold of you to be here this late. Go to bed{name}.", "It's late. Even the cursor is yawning."],
  },
};

/** A stable pick for the day, so the line doesn't change on every refresh. */
function pick<T>(list: T[], seed: string): T {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0;
  return list[Math.abs(h) % list.length];
}

/** The assistant's one-liner under the greeting, reacting to how the day is going. */
export function assistantLine(p: Profile, s: DayState, day: string): string {
  const sit = situation(s);
  const line = pick(LINES[p.personality][sit], `${day}:${sit}`);
  return line
    .replace("{name}", p.name.trim() ? `, ${p.name.trim()}` : "")
    .replace("{left}", String(Math.max(1, Math.ceil(s.goalMin - s.todayMin))))
    .replace("{streak}", String(s.streakDays));
}

/** Nudge and celebration wording in the assistant's voice. */
export function nudgeCopy(p: Profile) {
  const n = p.name.trim();
  const comma = n ? `, ${n}` : "";
  const goal: Record<Personality, string> = {
    calm: "You hit your daily goal. Anything more is a bonus.",
    cheerful: `You hit your daily goal${comma}! 🎉 Anything more is a bonus.`,
    coach: `Daily goal: done${comma}. Strong work.`,
    witty: "Daily goal reached. The bar has been cleared, the crowd goes mild.",
  };
  const near: Record<Personality, (m: number) => string> = {
    calm: (m) => `You're ${m} minutes away from your daily goal.`,
    cheerful: (m) => `Only ${m} minutes to your daily goal, you've got this!`,
    coach: (m) => `${m} minutes to your goal. Finish it.`,
    witty: (m) => `${m} minutes to your goal. That's like, two songs.`,
  };
  const streak: Record<Personality, (d: number) => string> = {
    calm: (d) => `${d}-day goal streak. Keep the chain going.`,
    cheerful: (d) => `${d}-day goal streak! Keep it going! 🔥`,
    coach: (d) => `${d}-day streak. Don't break the chain.`,
    witty: (d) => `${d}-day streak. Statistically, you're on fire.`,
  };
  return { goalReached: goal[p.personality], nearGoal: near[p.personality], streak: streak[p.personality] };
}

/** The persona paragraph added to every AI system prompt. */
export function personaPrompt(p: Profile): string {
  const n = p.name.trim();
  return [
    `Your name is ${p.assistantName}${p.assistantEmoji ? ` ${p.assistantEmoji}` : ""}.`,
    n ? `The user's name is ${n}; address them by name occasionally, not in every sentence.` : "",
    `Personality: ${PERSONALITIES[p.personality].prompt}`,
    "Your personality shapes how you talk to the user. It never changes facts, numbers, safety rules or the required output format.",
  ]
    .filter(Boolean)
    .join(" ");
}

const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);

/** Validates and normalizes a profile patch from the client. */
export function normalizeProfile(patch: Partial<Profile>, base: Profile = DEFAULT_PROFILE): Profile {
  const next = { ...base, ...patch };
  return {
    name: clean(next.name, 40),
    assistantName: clean(next.assistantName, 24) || DEFAULT_PROFILE.assistantName,
    assistantEmoji: clean(next.assistantEmoji, 8),
    // Never truncate an image (that corrupts it): anything that isn't a small PNG/JPEG/WebP data URL is dropped.
    assistantAvatar: typeof next.assistantAvatar === "string" && isValidAvatar(next.assistantAvatar) ? next.assistantAvatar : "",
    personality: next.personality in PERSONALITIES ? next.personality : DEFAULT_PROFILE.personality,
  };
}
