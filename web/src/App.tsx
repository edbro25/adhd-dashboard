import { ConfirmHost } from "./components/Confirm";
import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Sidebar } from "./components/Sidebar";
import { NowPlaying } from "./components/NowPlaying";
import { IS_DEMO, useSettings } from "./lib/api";
import { DemoBanner } from "./components/DemoBanner";
import { useNotifier } from "./lib/notify";
import Dashboard from "./pages/Dashboard";
import Projects from "./pages/Projects";
import Tasks from "./pages/Tasks";
import Calendar from "./pages/Calendar";
import Analytics from "./pages/Analytics";
import Integrations from "./pages/Integrations";
import SettingsPage from "./pages/Settings";
import MenuBar from "./pages/MenuBar";
import Delegate from "./pages/Delegate";

function useTheme() {
  const { data } = useSettings();
  useEffect(() => {
    if (!data) return;
    localStorage.setItem("theme", data.theme);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", data.theme === "dark" || (data.theme === "system" && mq.matches));
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [data?.theme]);
}

export default function App() {
  useTheme();
  useNotifier();
  // The menu bar panel is a standalone compact view with no sidebar.
  if (useLocation().pathname === "/menubar") return <MenuBar />;
  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-y-auto overflow-x-clip pb-24 md:pb-10">
        {IS_DEMO && <DemoBanner />}
        <div className="mx-auto max-w-[1240px] px-4 py-6 sm:px-8 sm:py-8">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/delegate" element={<Delegate />} />
            <Route path="/integrations" element={<Integrations />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      <NowPlaying />
      <ConfirmHost />
    </div>
  );
}
