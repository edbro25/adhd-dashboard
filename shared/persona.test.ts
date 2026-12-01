import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE, PERSONALITIES, assistantLine, greeting, normalizeProfile, nudgeCopy, personaPrompt, situation, type Personality } from "./persona";

const day = { hour: 10, todayMin: 0, goalMin: 180, running: false, streakDays: 0 };

describe("assistant profile and personality", () => {
  it("greets you by name", () => {
    expect(greeting(19, "Ed")).toBe("Good evening, Ed!");
    expect(greeting(9, "  Ed ")).toBe("Good morning, Ed!");
    expect(greeting(14, "")).toBe("Good afternoon.");
    expect(greeting(2, "Ed")).toBe("Hello, Ed!");
  });

  it("reads the day: fresh, running, started, close, done, late", () => {
    expect(situation(day)).toBe("fresh");
    expect(situation({ ...day, running: true, todayMin: 20 })).toBe("running");
    expect(situation({ ...day, todayMin: 60 })).toBe("started");
    expect(situation({ ...day, todayMin: 160 })).toBe("close");
    expect(situation({ ...day, todayMin: 200, running: true })).toBe("done");
    expect(situation({ ...day, hour: 22, todayMin: 30 })).toBe("late");
  });

  it("says something different per personality, fills in your name and minutes, and is stable for the day", () => {
    const lines = (Object.keys(PERSONALITIES) as Personality[]).map((personality) =>
      assistantLine({ ...DEFAULT_PROFILE, name: "Ed", personality }, { ...day, todayMin: 165 }, "Tue Dec 01 2026"),
    );
    expect(new Set(lines).size).toBe(4);
    for (const l of lines) expect(l).not.toMatch(/\{|\}/);
    // Over a few days, the "minutes left" lines show up, filled in with 15.
    const week = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].flatMap((d) =>
      (Object.keys(PERSONALITIES) as Personality[]).map((personality) => assistantLine({ ...DEFAULT_PROFILE, personality }, { ...day, todayMin: 165 }, d)),
    );
    expect(week.some((l) => /\b15 min\b/.test(l))).toBe(true);
    expect(week.every((l) => !/\d+ min/.test(l) || /\b15 min\b/.test(l))).toBe(true);
    const a = assistantLine({ ...DEFAULT_PROFILE, personality: "cheerful" }, day, "Tue Dec 01 2026");
    expect(assistantLine({ ...DEFAULT_PROFILE, personality: "cheerful" }, day, "Tue Dec 01 2026")).toBe(a);
    expect(a).not.toMatch(/, ,|,!|  /); // no dangling name punctuation without a name
  });

  it("nudges and celebrations take on the personality", () => {
    expect(nudgeCopy({ ...DEFAULT_PROFILE, name: "Ed", personality: "cheerful" }).goalReached).toContain("Ed");
    expect(nudgeCopy({ ...DEFAULT_PROFILE, personality: "coach" }).nearGoal(12)).toBe("12 minutes to your goal. Finish it.");
    expect(nudgeCopy(DEFAULT_PROFILE).goalReached).toBe("You hit your daily goal. Anything more is a bonus.");
  });

  it("cleans what's saved: lengths, control characters, unknown personalities, empty assistant name", () => {
    const p = normalizeProfile({ name: "Ed\n\u0007" + "x".repeat(60), assistantName: "   ", personality: "evil" as Personality, assistantEmoji: "🦊" });
    expect(p.name.startsWith("Ed")).toBe(true);
    expect(p.name).not.toMatch(/[\n\u0007]/);
    expect(p.name.length).toBeLessThanOrEqual(40);
    expect(p.assistantName).toBe("Juno");
    expect(p.personality).toBe("calm");
    expect(p.assistantEmoji).toBe("🦊");
  });

  it("the AI persona paragraph names both of you and keeps the rules", () => {
    const text = personaPrompt({ name: "Ed", assistantName: "Juno", assistantEmoji: "🦉", personality: "coach" });
    expect(text).toContain("Your name is Juno 🦉.");
    expect(text).toContain("The user's name is Ed");
    expect(text).toContain(PERSONALITIES.coach.prompt);
    expect(personaPrompt(DEFAULT_PROFILE)).not.toContain("user's name");
  });
});
