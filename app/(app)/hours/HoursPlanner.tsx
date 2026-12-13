"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { completionFromPlanning, type PlanningProgress } from "@/app/lib/planningProgress";
import Button from "@/app/components/Button";
import { supabase } from "@/lib/supabaseClient";
import { getActiveWorkspace, requireUser } from "@/app/lib/appContext";

type ProjectStatus = "proposed" | "active" | "done" | "archived";

type ProjectRow = {
  id: string;
  name: string;
  status: ProjectStatus;
};

type TodoRow = {
  id: string;
  project_id: string;
  title: string;
  assigned_to: string | null;
  estimated_minutes: number | null;

  // Attached client-side after filtering projects by workspace.
  projects: { id: string; name: string; status: ProjectStatus } | null;
};

type EntryCell = {
  id: string;
  todo_id: string | null;
  project_id: string;
  user_id: string;
  entry_date: string; // YYYY-MM-DD
  minutes: number;
  note: string | null;
};

function iso(d: Date) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function startOfWeekMonday(d: Date) {
  const copy = new Date(d);
  const day = copy.getDay(); // 0=Sun..6=Sat
  const diff = (day === 0 ? -6 : 1) - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(d: Date, n: number) {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
}

function minutesToHoursText(min: number) {
  const h = Math.round((min / 60) * 10) / 10;
  return `${h}u`;
}

function minutesToHoursInput(minutes?: number) {
  return minutes ? String(Number((minutes / 60).toFixed(2))) : "";
}

function totalText(minutes: number) {
  return `${Math.floor(minutes / 60)} u ${minutes % 60} min`;
}

export default function HoursPlanner({ projectId }: { projectId?: string }) {
  const router = useRouter();

  const [loading, setLoading] = useState(true);

  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");

  const [userId, setUserId] = useState<string | null>(null);

  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeekMonday(new Date()));
  const days = useMemo(() => Array.from({ length: 5 }, (_, i) => addDays(weekStart, i)), [weekStart]); // Mon–Fri

  const [planning, setPlanning] = useState<PlanningProgress | null>(null);
  const [todos, setTodos] = useState<TodoRow[]>([]);
  const [entries, setEntries] = useState<EntryCell[]>([]);

  const [pendingSaves, setPendingSaves] = useState(0);
  const cells = useMemo(() => {
    const result: Record<string, EntryCell> = {};
    for (const entry of entries) {
      if (entry.todo_id) result[cellKey(entry.todo_id, entry.entry_date)] = entry;
    }
    return result;
  }, [entries]);

  const todayISO = useMemo(() => iso(new Date()), []);
  const [mobileDayIndex, setMobileDayIndex] = useState(0); // 0..4
  const mobileDay = days[mobileDayIndex];
  const mobileDayISO = mobileDay ? iso(mobileDay) : "";

  function cellKey(todoId: string, dateISO: string) {
    return `${todoId}|${dateISO}`;
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      setLoading(true);
      setLoadError("");
      setSaveError("");
      try {
        const user = await requireUser(router);
        if (!user || signal.aborted) return;
        const ws = await getActiveWorkspace();
        if (signal.aborted) return;
        if (!ws) throw new Error("Kies eerst een werkruimte bij Projects.");

        const projectsQuery = supabase.from("projects")
          .select("id,name,status").eq("workspace_id", ws.workspaceId);
        const { data: projects, error: projectError } = await (
          projectId
            ? projectsQuery.eq("id", projectId)
            : projectsQuery.not("status", "in", '("proposed","archived")')
        ).abortSignal(signal);
        if (projectError) throw projectError;
        const projectRows = (projects ?? []) as ProjectRow[];
        if (projectId && !projectRows.length) {
          throw new Error("Dit project is niet beschikbaar in de huidige werkruimte.");
        }

        const projectsById = new Map(projectRows.map(project => [project.id, project]));
        const projectIds = [...projectsById.keys()];
        const taskQuery = projectIds.length
          ? supabase.from("todos")
              .select("id,project_id,title,assigned_to,estimated_minutes")
              .in("project_id", projectIds).abortSignal(signal)
          : Promise.resolve({ data: [], error: null });

        // Include all projects (and weekend entries) in the personal week total.
        const entryQuery = supabase.from("time_entries")
          .select("id,todo_id,project_id,user_id,entry_date,minutes,note")
          .eq("workspace_id", ws.workspaceId).eq("user_id", user.id)
          .gte("entry_date", iso(weekStart)).lte("entry_date", iso(addDays(weekStart, 6)))
          .order("id").abortSignal(signal);
        const [{ data: tasks, error: taskError }, firstPage, progress] = await Promise.all([
          taskQuery,
          entryQuery.range(0, 499),
          projectIds.length
            ? supabase.rpc("planning_progress", { p_project_ids: projectIds }).abortSignal(signal)
            : Promise.resolve({ data: null, error: null }),
        ]);
        if (taskError) throw taskError;
        if (firstPage.error) throw firstPage.error;

        const weekEntries = [...(firstPage.data ?? [])] as EntryCell[];
        for (let offset = 500; weekEntries.length === offset && !signal.aborted; offset += 500) {
          const { data, error } = await entryQuery.range(offset, offset + 499);
          if (error) throw error;
          weekEntries.push(...(data ?? []) as EntryCell[]);
        }
        if (signal.aborted) return;

        const enriched: TodoRow[] = (tasks ?? []).map(task => ({
          ...task,
          projects: projectsById.get(task.project_id) ?? null,
        }));
        enriched.sort((a, b) =>
          (a.projects?.name ?? "").localeCompare(b.projects?.name ?? "") || a.title.localeCompare(b.title)
        );
        setWorkspaceId(ws.workspaceId);
        setUserId(user.id);
        setProjectName(projectId ? projectRows[0].name : "");
        if (progress.error) console.error("Could not load planning progress:", progress.error);
        setPlanning(progress.error ? null : progress.data);
        setTodos(enriched);
        setEntries(weekEntries);
      } catch (error) {
        if (!signal.aborted) {
          console.error("Could not load hours planner:", error);
          setLoadError(error instanceof Error ? error.message : "De uren konden niet worden geladen. Vernieuw de pagina en probeer het opnieuw.");
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [projectId, router, weekStart]);

  async function setCell(todo: TodoRow, dateISO: string, input: HTMLInputElement) {
    if (!workspaceId || !userId) return;

    const existing = cells[cellKey(todo.id, dateISO)];
    const original = minutesToHoursInput(existing?.minutes);
    const value = input.value.trim().replace(",", ".");
    if (value === original) return;

    const minutes = value === "" ? 0 : Math.round(Number(value) * 60);
    if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 2147483647 || (minutes === 0 && value !== "" && Number(value) !== 0)) {
      input.value = original;
      setSaveError("Vul een geldig aantal uren in, bijvoorbeeld 1,5. Maak het veld leeg om de uren te wissen.");
      return;
    }
    if (!minutes && !existing) {
      input.value = "";
      return;
    }
    if (minutes === existing?.minutes) {
      input.value = original;
      return;
    }

    setPendingSaves(count => count + 1);
    setSaveError("");
    try {
      if (!minutes && existing) {
        const { error } = await supabase.from("time_entries").delete()
          .eq("id", existing.id).select("id").single();
        if (error) throw error;
        setEntries(current => current.filter(entry => entry.id !== existing.id));
        adjustProgress(todo.id, dateISO, -existing.minutes);
        input.value = "";
        return;
      }

      const { data, error } = await supabase.from("time_entries")
        .upsert({
          workspace_id: workspaceId,
          project_id: todo.project_id,
          todo_id: todo.id,
          user_id: userId,
          logged_by: userId,
          entry_date: dateISO,
          minutes,
          note: existing?.note ?? null,
        }, { onConflict: "todo_id,entry_date,user_id" })
        .select("id,todo_id,project_id,user_id,entry_date,minutes,note")
        .single();
      if (error) throw error;
      setEntries(current => [...current.filter(entry => entry.id !== data.id), data as EntryCell]);
      adjustProgress(todo.id, dateISO, data.minutes - (existing?.minutes ?? 0));
      input.value = minutesToHoursInput(data.minutes);
    } catch (error) {
      console.error("Could not save planned hours:", error);
      input.value = original;
      setSaveError("De uren zijn niet opgeslagen. Probeer het opnieuw.");
    } finally {
      setPendingSaves(count => count - 1);
    }
  }

  function saveInput(todo: TodoRow, date: string, input: HTMLInputElement) {
    if (input.readOnly) return;
    input.readOnly = true;
    void setCell(todo, date, input).finally(() => { input.readOnly = false; });
  }

  const weekTotal = entries.reduce((sum, entry) => sum + entry.minutes, 0);
  const projectTotal = entries.reduce((sum, entry) => entry.project_id === projectId ? sum + entry.minutes : sum, 0);

  function dayTotalMinutes(dateISO: string) {
    return entries.reduce((sum, entry) =>
      entry.entry_date === dateISO && (!projectId || entry.project_id === projectId) ? sum + entry.minutes : sum,
    0);
  }

  function adjustProgress(taskId: string, date: string, delta: number) {
    setPlanning(current => {
      if (!current) return current;
      const task = current.tasks[taskId] ?? { planned: 0, elapsed: 0 };
      return {
        ...current,
        total: current.total + delta,
        tasks: {
          ...current.tasks,
          [taskId]: {
            planned: task.planned + delta,
            elapsed: task.elapsed + (date < current.asOf ? delta : 0),
          },
        },
      };
    });
  }

  function progressLabel(todo: TodoRow) {
    const elapsed = planning ? planning.tasks[todo.id]?.elapsed ?? 0 : undefined;
    const percent = completionFromPlanning(elapsed, todo.estimated_minutes);
    return percent === null ? "" : `${percent}% afgerond volgens planning`;
  }

  function nextWeek() {
    setMobileDayIndex(0);
    setWeekStart(addDays(weekStart, 7));
  }

  function prevWeek() {
    setMobileDayIndex(0);
    setWeekStart(addDays(weekStart, -7));
  }

  // Group by project
  const grouped = useMemo(() => {
    const g = new Map<string, { projectId: string; projectName: string; items: TodoRow[] }>();
    for (const t of todos) {
      const pid = t.project_id;
      const pname = t.projects?.name ?? "Project";
      const cur = g.get(pid) ?? { projectId: pid, projectName: pname, items: [] };
      cur.items.push(t);
      g.set(pid, cur);
    }
    return Array.from(g.values());
  }, [todos]);

  return (
    <main className="p-4 sm:p-6 max-w-6xl mx-auto">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Urenplanning{projectName && ` · ${projectName}`}</h1>
          <p className="mt-1 text-sm text-gray-500">Week van {iso(weekStart)}</p>
        </div>
        <Button variant="outline" disabled={pendingSaves > 0}
          onClick={() => router.push(projectId ? `/projects/${projectId}` : "/projects")}>
          {projectId ? "← Terug naar project" : "← Projecten"}
        </Button>
      </header>

      <section aria-label="Mijn weektotalen" className="sticky top-[72px] z-20 mt-4 flex flex-wrap gap-x-6 gap-y-1 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950 shadow-sm">
        <p role="status">Mijn weektotaal in deze werkruimte: <strong>{loading ? "Laden…" : loadError ? "—" : totalText(weekTotal)}</strong></p>
        {projectId && <p>Dit project: <strong>{loading ? "Laden…" : loadError ? "—" : totalText(projectTotal)}</strong></p>}
      </section>
      {saveError && <p role="alert" className="mt-3 text-sm text-red-700">{saveError}</p>}
      {loadError && <p role="alert" className="mt-3 text-sm text-red-700">{loadError}</p>}

      {!loading && !loadError && <>
      <p className="mt-4 text-sm text-gray-500">Vul uren per taak in, bijvoorbeeld 1,5. De invoer wordt opgeslagen zodra je het veld verlaat.</p>

      {/* Week nav */}
      <section className="mt-5 border rounded-lg bg-white p-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex gap-2">
            <Button variant="outline" onClick={prevWeek} disabled={pendingSaves > 0}>
              ← Prev
            </Button>
            <Button variant="outline" onClick={nextWeek} disabled={pendingSaves > 0}>
              Next →
            </Button>
          </div>

        {/* mobile day picker (mobile only) */}
        <div className="grid gap-1 md:hidden">
          <label className="text-sm font-medium">Mobile day</label>
           <select
            className="border rounded-md px-3 py-2"
            value={mobileDayIndex}
            onChange={(e) => setMobileDayIndex(Number(e.target.value))}
          >
            {days.map((d, i) => (
              <option key={i} value={i}>
                {iso(d)}
                {iso(d) === todayISO ? " (today)" : ""}
              </option>
            ))}
          </select>
        </div>
        </div>
      </section>

      {/* Desktop table */}
      <section className="mt-6 hidden md:block">
        <div className="overflow-x-auto border rounded-lg bg-white">
          <table className="min-w-[920px] w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="text-left p-3 border-b w-[360px]">Project / Task</th>
                {days.map((d) => {
                  const dISO = iso(d);
                  return (
                    <th key={dISO} className="text-left p-3 border-b w-[140px]">
                      <div className="font-medium">
                        {dISO} {dISO === todayISO ? "• Today" : ""}
                      </div>
                      <div className="text-xs text-gray-500">Total: {minutesToHoursText(dayTotalMinutes(dISO))}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {grouped.length === 0 ? (
                <tr>
                  <td className="p-4 text-gray-500" colSpan={1 + days.length}>
                    No tasks available (filters may hide everything).
                  </td>
                </tr>
              ) : (
                grouped.map((grp) => (
                  <React.Fragment key={grp.projectId}>
                    {/* Project row (clickable) */}
                    <tr className="bg-white">
                      <td className="p-3 border-b font-semibold text-gray-900" colSpan={1 + days.length}>
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => router.push(`/projects/${grp.projectId}`)}
                        >
                          {grp.projectName}
                        </button>
                      </td>
                    </tr>

                    {grp.items.map((t) => (
                      <tr key={t.id} className="hover:bg-gray-50/60">
                        <td className="p-3 border-b">
                          <div className="text-gray-900">{t.title}</div>
                          <div className="text-xs text-gray-500 flex gap-2 flex-wrap mt-1">
                            {t.estimated_minutes ? <span>Est: {minutesToHoursText(t.estimated_minutes)}</span> : null}
                            <span>{progressLabel(t)}</span>
                          </div>
                        </td>

                        {days.map((d) => {
                          const dISO = iso(d);
                          const key = cellKey(t.id, dISO);
                          const val = minutesToHoursInput(cells[key]?.minutes);

                          return (
                            <td key={dISO} className="p-2 border-b align-top">
                              <input
                                className={[
                                  "w-full border rounded-md px-2 py-1",
                                  dISO === todayISO ? "border-gray-900" : "",
                                ].join(" ")}
                                placeholder="h"
                                key={key + "|" + val}
                                defaultValue={val}
                                inputMode="decimal"
                                aria-label={`Uren voor ${t.title} op ${dISO}`}
                                onBlur={(e) => saveInput(t, dISO, e.currentTarget)}
                                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Mobile simplified */}
      <section className="mt-6 md:hidden">
        <div className="border rounded-lg bg-white p-4 overflow-hidden">
          <div className="text-sm text-gray-700">
            Day: <span className="font-medium">{mobileDayISO}</span>{" "}
            {mobileDayISO === todayISO ? <span className="text-gray-900">• Today</span> : null}
          </div>
          <div className="text-xs text-gray-500 mt-1">Total: {minutesToHoursText(dayTotalMinutes(mobileDayISO))}</div>

          <div className="mt-4 grid gap-4">
            {grouped.length === 0 ? (
              <div className="text-sm text-gray-500">No tasks available.</div>
            ) : (
              grouped.map((grp) => (
                <div key={grp.projectId} className="border rounded-lg p-3 overflow-hidden">
                  <button
                  type="button"
                  className="font-semibold text-gray-900 hover:underline break-words whitespace-normal line-clamp-2 text-left w-full"
                  onClick={() => router.push(`/projects/${grp.projectId}`)}
                  >
                  {grp.projectName}
               </button>

                  <div className="mt-2 grid gap-2">
                    {grp.items.map((t) => {
                      const key = cellKey(t.id, mobileDayISO);
                      const val = minutesToHoursInput(cells[key]?.minutes);

                      return (
                        <div key={t.id} className="flex items-center gap-2 min-w-0">
                     <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="text-sm text-gray-900 break-words whitespace-normal line-clamp-2">
                          {t.title}
                        </div>
                        <div className="text-xs text-gray-500">
                        {t.estimated_minutes ? `Est: ${minutesToHoursText(t.estimated_minutes)}` : "No estimate"} {progressLabel(t)}
                       </div>
                      </div>

                      <input
                      className="w-[86px] shrink-0 border rounded-md px-2 py-1 text-sm"
                        placeholder="h"
                        key={key + "|" + val}
                                defaultValue={val}
                                inputMode="decimal"
                                aria-label={`Uren voor ${t.title} op ${mobileDayISO}`}
                                onBlur={(e) => saveInput(t, mobileDayISO, e.currentTarget)}
                                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                      />
                    </div>

                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      </>}
    </main>
  );
}
