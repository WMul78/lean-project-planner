"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import ProgressBar from "@/app/components/ProgressBar";
import { supabase } from "@/lib/supabaseClient";
import { getActiveWorkspace, requireUser, WorkspaceRole } from "@/app/lib/appContext";
import { badgeBase, badgeClassForStatus, badgeClassForPriority, metaBadgeClass } from "@/app/lib/badges";
import ProjectChat from "@/app/components/ProjectChat";
import ProjectTabs from "./_components/ProjectTabs";

type Priority = "low" | "medium" | "high" | "very_high";
type ProjectType = "standard" | "pdca" | "dmaic";
type ProjectStatus = "proposed" | "active" | "done" | "archived";

const PHASES: Record<Exclude<ProjectType, "standard">, { value: string; label: string }[]> = {
  pdca: [
    { value: "plan", label: "Plan" },
    { value: "do", label: "Do" },
    { value: "check", label: "Check" },
    { value: "act", label: "Act" },
  ],
  dmaic: [
    { value: "define", label: "Define" },
    { value: "measure", label: "Measure" },
    { value: "analyze", label: "Analyze" },
    { value: "improve", label: "Improve" },
    { value: "control", label: "Control" },
  ],
};

type Project = {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  owner_id: string | null;
  created_by: string;

  deadline: string | null; // YYYY-MM-DD
  priority: Priority | null;
  project_type: ProjectType | null;
  phase: string | null;
  location_link: string | null;

  // NEW: needed for chat insert
  workspace_id?: string | null;
};

type Task = {
  id: string;
  project_id: string;
  title: string;
  description: string | null; // 👈 NIEUW
  inserted_at: string;
  assigned_to: string | null;
  estimated_minutes: number | null;
  is_done: boolean;
  completion_percent: number | null;
  phase: string | null;
  sort_order: number | null;
};

type Member = { id: string; full_name: string; email: string | null };

// ---- Chat types ----
type ProjectMessage = {
  id: string;
  project_id: string;
  workspace_id: string;
  user_id: string;
  body: string;
  inserted_at: string;
};

function minutesToHoursText(min: number | null | undefined) {
  const m = min ?? 0;
  const h = Math.round((m / 60) * 10) / 10;
  return `${h}h`;
}

function minutesToHoursInput(min: number | null | undefined) {
  if (!min) return "";
  const h = Math.round((min / 60) * 10) / 10;
  return String(h);
}

function hoursInputToMinutes(txt: string) {
  const clean = txt.replace(",", ".").trim();
  if (!clean) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 60);
}

function getCompletion(task: Task) {
  return task.completion_percent ?? (task.is_done ? 100 : 0);
}

const taskSortOptions = {
  newest: "Nieuwste eerst",
  oldest: "Oudste eerst",
  title: "Titel (A–Z)",
  manual: "Handmatige volgorde",
};
type TaskSort = keyof typeof taskSortOptions;

const taskFieldClass = "w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm";


function clampPhase(projectType: ProjectType | null | undefined, phase: string | null | undefined) {
  if (!projectType || projectType === "standard") return null;
  if (!phase) return null;
  const allowed = new Set(PHASES[projectType].map((p) => p.value));
  return allowed.has(phase) ? phase : null;
}

function PlanningAmount({ minutes, estimate }: { minutes?: number; estimate: number }) {
  if (minutes === undefined) return <p className="text-sm text-gray-500">Planning niet beschikbaar</p>;
  if (estimate <= 0) return <p className="text-sm">{minutesToHoursText(minutes)} ingepland · geen schatting</p>;
  const percent = Math.floor(minutes / estimate * 100);
  return <ProgressBar value={Math.min(100, percent)}
    label={`${minutesToHoursText(minutes)} / ${minutesToHoursText(estimate)} (${percent}% ingepland)`} />;
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const router = useRouter();

  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole>("member");
  const [userId, setUserId] = useState<string | null>(null);
  const [projectMemberRole, setProjectMemberRole] = useState<string | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [todos, setTodos] = useState<Task[]>([]);
  const todosRef = useRef<Task[]>([]);
  useEffect(() => {
    todosRef.current = todos;
  }, [todos]);

  const [members, setMembers] = useState<Member[]>([]);
  const [taskSort, setTaskSort] = useState<TaskSort>("newest");
  const [hideDoneTasks, setHideDoneTasks] = useState(true);
  const [addingTask, setAddingTask] = useState(false);
  const addInFlight = useRef(false);
  const [taskFormError, setTaskFormError] = useState("");
  const [taskLoadError, setTaskLoadError] = useState("");
  const [schedule, setSchedule] = useState<{ total: number; tasks: Record<string, number> } | null>(null);

  // drag & drop state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // ---- Chat state ----
  const [messages, setMessages] = useState<ProjectMessage[]>([]);
  const [msgLoading, setMsgLoading] = useState(false);
  const [newMsg, setNewMsg] = useState("");
  const [lastReadAt, setLastReadAt] = useState<string | null>(null);

  const canEditProject = useMemo(() => workspaceRole === "owner" || workspaceRole === "admin", [workspaceRole]);

const [chatOpen, setChatOpen] = useState(false);
// Auto-enable chat scroll when the chat section becomes visible
const [chatSeen, setChatSeen] = useState(false);
const chatSectionRef = useRef<HTMLElement | null>(null);

useEffect(() => {
  const el = chatSectionRef.current;
  if (!el) return;

  const obs = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) {
        setChatSeen(true);
        // Optional: mark read when user actually views the chat section
        if (userId) markChatRead(projectId, userId);
      }
    },
    { threshold: 0.01 } // 15% visible is enough
  );

  obs.observe(el);
  return () => obs.disconnect();
}, [projectId, userId]);

  // Members can edit tasks if they are project member (or owner/admin via workspace)
  const canEditTodos = useMemo(() => {
    if (workspaceRole === "owner" || workspaceRole === "admin") return true;
    return projectMemberRole === "member" || projectMemberRole === "owner" || projectMemberRole === "admin";
  }, [workspaceRole, projectMemberRole]);

  const isStakeholder = useMemo(() => workspaceRole === "stakeholder", [workspaceRole]);

  const canReorder = canEditTodos && taskSort === "manual";
  const sortedTodos = useMemo(() => {
    return todos.filter(task => !hideDoneTasks || getCompletion(task) < 100).sort((a, b) => {
      const byDate = Date.parse(a.inserted_at) - Date.parse(b.inserted_at);
      if (taskSort === "newest") return -byDate || b.id.localeCompare(a.id);
      if (taskSort === "oldest") return byDate || a.id.localeCompare(b.id);
      if (taskSort === "title") return a.title.localeCompare(b.title, "nl") || -byDate;
      const byPosition = (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity);
      return byPosition || byDate || a.id.localeCompare(b.id);
    });
  }, [todos, hideDoneTasks, taskSort]);

  const labelForUser = useCallback(
    (uid: string) => {
      const m = members.find((x) => x.id === uid);
      if (!m) return uid.slice(0, 8);
      const name = (m.full_name ?? "").trim();
      if (name) return name;
      return m.email ?? uid.slice(0, 8);
    },
    [members]
  );

  const unreadCount = useMemo(() => {
  if (!userId) return 0;
  const last = lastReadAt ? new Date(lastReadAt).getTime() : 0;

  return messages.filter((m) => {
    const t = new Date(m.inserted_at).getTime();
    return m.user_id !== userId && t > last;
  }).length;
}, [messages, lastReadAt, userId]);



  async function loadProject() {
    const user = await requireUser(router);
    if (!user) return;
    setUserId(user.id);

    const ws = await getActiveWorkspace();
    if (!ws?.workspaceId) {
      alert("No active workspace found.");
      router.push("/projects");
      return;
    }
    setWorkspaceRole(ws.role);

    // NEW: include workspace_id for chat insert
    const { data: proj, error: projErr } = await supabase
      .from("projects")
      .select("id,workspace_id,name,description,status,owner_id,created_by,deadline,priority,project_type,phase,location_link")
      .eq("id", projectId)
      .single();

    if (projErr) {
      alert(projErr.message);
      router.push("/projects");
      return;
    }

    setProject(proj as Project);

    // Project membership role (for members collaboration)
    const { data: pm } = await supabase
      .from("project_members")
      .select("role")
      .eq("project_id", projectId)
      .eq("user_id", user.id)
      .maybeSingle();

    setProjectMemberRole(pm?.role ?? null);
  }



  
  async function loadTodos() {
    const { data, error } = await supabase.from("todos")
      .select("id,project_id,title,description,inserted_at,assigned_to,estimated_minutes,is_done,completion_percent,phase,sort_order")
      .eq("project_id", projectId);
    if (error) {
      console.error("Load tasks failed:", error);
      setTaskLoadError("De taken konden niet worden geladen. Controleer of de Supabase-migratie voor taakvoortgang is uitgevoerd.");
      return;
    }
    setTaskLoadError("");
    setTodos(data ?? []);
  }

  async function loadTotals(pid: string) {
    const { data, error } = await supabase.rpc("project_schedule_totals", { p_project_id: pid });
    if (error) {
      console.error("Load schedule failed:", error);
      setSchedule(null);
      return;
    }
    setSchedule(data);
  }

  async function loadWorkspaceMembers() {
    const ws = await getActiveWorkspace();
    if (!ws?.workspaceId) return;

    const { data, error } = await supabase
      .from("workspace_members")
      .select("user_id, profiles:profiles(full_name,email)")
      .eq("workspace_id", ws.workspaceId);

    if (error) {
      console.error("Load members error:", error);
      setMembers([]);
      return;
    }

    const rows = (data ?? []) as {
      user_id: string;
      profiles: Omit<Member, "id"> | Omit<Member, "id">[] | null;
    }[];
    setMembers(rows.map(row => {
      const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
      return {
        id: row.user_id,
        full_name: profile?.full_name || row.user_id.slice(0, 8),
        email: profile?.email ?? null,
      };
    }));
  }

  async function refreshAll() {
    await loadProject();
    await loadTodos();
    await loadWorkspaceMembers();
    if (projectId) await loadTotals(projectId);
  }

  // ---------------------------
  // Chat loaders/actions
  // ---------------------------
  async function loadChat(pid: string) {
    if (!pid) return;
    setMsgLoading(true);
    try {
      const { data, error } = await supabase
        .from("project_messages")
        .select("id,project_id,workspace_id,user_id,body,inserted_at")
        .eq("project_id", pid)
        .order("inserted_at", { ascending: true })
        .limit(200);

      if (error) {
        console.warn("Load chat failed:", error);
        setMessages([]);
        return;
      }

      setMessages((data ?? []) as ProjectMessage[]);
    } finally {
      setMsgLoading(false);
    }
  }

  async function loadChatReadState(pid: string, uid: string) {
    const { data, error } = await supabase
      .from("project_message_reads")
      .select("last_read_at")
      .eq("project_id", pid)
      .eq("user_id", uid)
      .maybeSingle();

    if (error) {
      console.warn("Load read state failed:", error);
      setLastReadAt(null);
      return;
    }

    setLastReadAt(data?.last_read_at ?? null);
  }

  async function markChatRead(pid: string, uid: string) {
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("project_message_reads").upsert({
      project_id: pid,
      user_id: uid,
      last_read_at: nowIso,
    });

    if (error) {
      console.warn("Mark read failed:", error);
      return;
    }

    setLastReadAt(nowIso);
  }

  async function sendMessage(bodyRaw?: string) {
  if (!project?.workspace_id) {
    alert("Project workspace_id missing (required for chat insert).");
    return;
  }
  if (!userId) return;

  const body = (bodyRaw ?? newMsg).trim();
  if (!body) return;

  setNewMsg("");

  // Optimistic UI
  const optimistic: ProjectMessage = {
    id: `tmp-${Date.now()}`,
    project_id: projectId,
    workspace_id: project.workspace_id,
    user_id: userId,
    body,
    inserted_at: new Date().toISOString(),
  };

  setMessages((cur) => [...cur, optimistic]);

  const { error } = await supabase.from("project_messages").insert({
    project_id: projectId,
    workspace_id: project.workspace_id,
    user_id: userId,
    body,
  });

  if (error) {
    console.error("Send message error:", error);
    alert(error.message);
    setMessages((cur) => cur.filter((m) => m.id !== optimistic.id));
    setNewMsg(body);
    return;
  }

  await loadChat(projectId);
  await markChatRead(projectId, userId);
}


  // Bootstrap
  useEffect(() => {
    (async () => {
      await loadProject();
      await loadTodos();
      await loadWorkspaceMembers();
      await loadTotals(projectId);

      // chat
      const u = await supabase.auth.getUser();
      const uid = u.data.user?.id ?? null;
      if (uid) {
        await loadChat(projectId);
        await loadChatReadState(projectId, uid);
       // await markChatRead(projectId, uid);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Realtime subscription for chat (INSERT only)
  useEffect(() => {
    if (!projectId) return;

    const channel = supabase
      .channel(`project-chat-${projectId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "project_messages",
          filter: `project_id=eq.${projectId}`,
        },
        (payload) => {
          const msg = payload.new as ProjectMessage;

          setMessages((cur) => {
            if (cur.some((x) => x.id === msg.id)) return cur;
            // if we had an optimistic temp message with same body+user very close in time,
            // keep it simple: just append; duplicates are prevented by id check only.
            return [...cur, msg];
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [projectId]);

  // ---- Todos CRUD ----
  async function addTodo(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEditTodos || !project || addInFlight.current) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const title = String(values.get("title") ?? "").trim();
    const hours = String(values.get("hours") ?? "").trim();
    const minutes = hoursInputToMinutes(hours);
    if (!title || (hours && (minutes === null || !Number.isSafeInteger(minutes) || minutes > 2147483647))) {
      setTaskFormError(!title ? "Vul een titel in." : "Vul een geldige urenschatting in, bijvoorbeeld 1,5.");
      return;
    }

    const maxSort = todosRef.current.filter(task => task.project_id === projectId)
      .reduce((max, task) => Math.max(max, task.sort_order ?? 0), 0);
    addInFlight.current = true;
    setAddingTask(true);
    setTaskFormError("");
    try {
      const { error } = await supabase.from("todos").insert({
        title,
        description: String(values.get("description") ?? "").trim() || null,
        project_id: projectId,
        assigned_to: String(values.get("assignee") ?? "") || null,
        estimated_minutes: minutes,
        sort_order: maxSort + 1,
        phase: clampPhase(project.project_type, String(values.get("phase") ?? "")),
      });
      if (error) {
        setTaskFormError("De taak kon niet worden toegevoegd. " + error.message);
        return;
      }
      form.reset();
      await refreshAll();
    } finally {
      addInFlight.current = false;
      setAddingTask(false);
    }
  }

  async function updateCompletion(task: Task, text: string) {
    const value = Number(text);
    if (!canEditTodos) return false;
    if (!text.trim() || !Number.isInteger(value) || value < 0 || value > 100) {
      alert("Vul een heel percentage van 0 tot en met 100 in.");
      return false;
    }
    if (value === getCompletion(task)) return true;

    const changes = { completion_percent: value, is_done: value === 100 };
    const { error } = await supabase.from("todos").update(changes).eq("id", task.id).select("id").single();
    if (error) {
      alert("De voortgang is niet opgeslagen. " + error.message);
      return false;
    }
    setTodos(current => current.map(item => item.id === task.id ? { ...item, ...changes } : item));
    return true;
  }

  async function removeTodo(todoId: string) {
    if (!canEditTodos) return;

    const { error } = await supabase.from("todos").delete().eq("id", todoId);
    if (error) return alert("No permission or error: " + error.message);

    await refreshAll();
  }

  async function updateTodoEstimate(todoId: string, hoursText: string) {
    if (!canEditTodos) return;

    const minutes = hoursInputToMinutes(hoursText);
    const next = minutes === null ? null : minutes;

    const { error } = await supabase.from("todos").update({ estimated_minutes: next }).eq("id", todoId);
    if (error) return alert(error.message);

    await refreshAll();
  }

  async function updateTodoAssignee(todoId: string, nextUserId: string | null) {
    if (!canEditTodos) return;

    const { error } = await supabase.from("todos").update({ assigned_to: nextUserId }).eq("id", todoId);
    if (error) return alert(error.message);

    await refreshAll();
  }

async function updateTodoDescription(todoId: string, value: string) {
  if (!canEditTodos) return;

  const clean = value.trim();

  const { error } = await supabase
    .from("todos")
    .update({ description: clean || null })
    .eq("id", todoId);

  if (error) {
    alert(error.message);
    return;
  }

  await refreshAll();
}

  async function updateTodoPhase(todoId: string, nextPhase: string | null) {
    if (!canEditTodos) return;

    const { error } = await supabase.from("todos").update({ phase: nextPhase }).eq("id", todoId);
    if (error) return alert(error.message);

    await refreshAll();
  }

  function onDragStart(todoId: string) {
    if (!canReorder) return;
    setDraggingId(todoId);
  }

  function onDragOver(todoId: string) {
    if (!canReorder) return;
    if (!draggingId || draggingId === todoId) return;
    setDragOverId(todoId);
  }

  async function onDrop(todoId: string) {
    if (!canReorder) return;
    const fromId = draggingId;
    const toId = todoId;
    setDragOverId(null);
    setDraggingId(null);

    if (!fromId || fromId === toId) return;

    const cur = sortedTodos;
    const fromIdx = cur.findIndex((t) => t.id === fromId);
    const toIdx = cur.findIndex((t) => t.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;

    const next = [...cur];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);

    const positions = new Map(next.map((task, index) => [cur[index].id, task]));
    const manualOrder = [...todos].sort((a, b) =>
      ((a.sort_order ?? Infinity) - (b.sort_order ?? Infinity)) ||
      Date.parse(a.inserted_at) - Date.parse(b.inserted_at) || a.id.localeCompare(b.id)
    );
    const optimistic = manualOrder.map((task, index) => ({
      ...(positions.get(task.id) ?? task), sort_order: index + 1,
    }));
    setTodos((prev) => {
      const map = new Map(optimistic.map((t) => [t.id, t]));
      return prev.map((t) => map.get(t.id) ?? t);
    });

    const payload = optimistic.map((t) => ({ id: t.id, sort_order: t.sort_order }));
    const { error } = await supabase.rpc("reorder_todos", {
      p_project_id: projectId,
      p_items: payload,
    });

    if (error) {
      console.error(error);
      alert(error.message);
      await refreshAll();
    }
  }

  if (!project) {
    return (
      <main className="p-6 max-w-3xl mx-auto">
        <div className="text-gray-500">Loading…</div>
      </main>
    );
  }

  const estimate = todos.reduce((sum, task) => sum + (task.estimated_minutes ?? 0), 0);
  const completion = todos.length
    ? Math.floor(todos.reduce((sum, task) => sum + getCompletion(task), 0) / todos.length)
    : null;

  const statusClass = `${badgeBase} ${badgeClassForStatus(project.status)}`;
  const prioClass = `${badgeBase} ${badgeClassForPriority(project.priority)}`;

  const canShowPhaseOnTodos = project.project_type && project.project_type !== "standard";

  return (
    <main className="p-6 max-w-3xl mx-auto">
      <ProjectTabs
  projectId={projectId}
  canEditProject={canEditProject}
  isStakeholder={isStakeholder}
  unreadCount={unreadCount}
  onOpenChat={() => {
    setChatOpen(true);
    document.getElementById("project-chat")?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (userId) markChatRead(projectId, userId);
  }}
/>

      <header className="flex items-start justify-between gap-3">
        <div>
          
          <h1 className="text-2xl font-semibold mt-3">{project.name}</h1>

          <div className="mt-2 flex flex-wrap gap-2">
            <span className={statusClass}>status: {project.status}</span>
            <span className={prioClass}>priority: {project.priority ?? "medium"}</span>
            {project.project_type ? <span className={metaBadgeClass()}>type: {project.project_type}</span> : null}
            {project.deadline ? <span className={metaBadgeClass()}>deadline: {project.deadline}</span> : null}
            {project.location_link ? <span className={metaBadgeClass()}>link</span> : null}
            <span className={metaBadgeClass()}>role: {workspaceRole}</span>

            {/* NEW: unread badge */}
            {unreadCount > 0 ? <span className={metaBadgeClass()}>unread: {unreadCount}</span> : null}
          </div>

          {project.description ? <p className="mt-3 text-sm text-gray-700">{project.description}</p> : null}
        </div>
      </header>

      <section className="mt-6 grid gap-4 rounded-lg border bg-white p-4 sm:grid-cols-2" aria-label="Projectvoortgang">
        <div>
          <h2 className="font-semibold">Ingepland</h2>
          <div className="mt-2"><PlanningAmount minutes={schedule?.total} estimate={estimate} /></div>
        </div>
        <div>
          <h2 className="font-semibold">Afgerond</h2>
          <div className="mt-2">
            {completion === null ? <p className="text-sm text-gray-500">Nog geen voortgang beschikbaar</p> :
              <ProgressBar value={completion} label={`${completion}% afgerond · gemiddelde van alle taken`} />}
          </div>
        </div>
      </section>

      {canEditTodos && (
        <section className="mt-6 rounded-lg border border-blue-200 bg-blue-50 p-4 text-gray-900" aria-labelledby="new-task-heading">
          <h2 id="new-task-heading" className="font-semibold">Nieuwe taak</h2>
          <form onSubmit={addTodo} key={projectId} className="mt-3">
            <fieldset disabled={addingTask} className="grid gap-3">
              <label className="grid gap-1 text-sm font-medium">
                Titel
                <input name="title" className={taskFieldClass} placeholder="Wat moet er gebeuren?" required />
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Omschrijving (optioneel)
                <textarea name="description" rows={2} className={taskFieldClass} />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-sm font-medium">
                  Geschatte uren
                  <input name="hours" inputMode="decimal" placeholder="Bijv. 1,5" className={taskFieldClass} />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Toewijzen aan
                  <select name="assignee" className={taskFieldClass}>
                    <option value="">Niet toegewezen</option>
                    {members.map(member => <option key={member.id} value={member.id}>{member.full_name}</option>)}
                  </select>
                </label>
                {canShowPhaseOnTodos && (
                  <label className="grid gap-1 text-sm font-medium">
                    Fase
                    <select name="phase" defaultValue={clampPhase(project.project_type, project.phase) ?? ""} className={taskFieldClass}>
                      <option value="">Geen fase</option>
                      {PHASES[project.project_type as Exclude<ProjectType, "standard">].map(phase =>
                        <option key={phase.value} value={phase.value}>{phase.label}</option>
                      )}
                    </select>
                  </label>
                )}
              </div>
              {taskFormError && <p role="alert" className="text-sm text-red-700">{taskFormError}</p>}
              <div><Button type="submit" variant="cta" disabled={addingTask}>{addingTask ? "Taak opslaan…" : "Taak toevoegen"}</Button></div>
            </fieldset>
          </form>
        </section>
      )}

      <section className="mt-6 rounded-lg border bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Taken</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              Sorteren
              <select value={taskSort} className="rounded-md border px-2 py-1"
                onChange={event => setTaskSort(event.target.value as TaskSort)}>
                {Object.entries(taskSortOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="accent-blue-600" checked={hideDoneTasks}
                onChange={event => setHideDoneTasks(event.target.checked)} />
              Afgeronde taken verbergen
            </label>
          </div>
        </div>
        {canReorder && <p className="mt-2 text-sm text-gray-500">Versleep taken om hun volgorde te wijzigen.</p>}
        {taskLoadError && <p className="mt-3 text-sm text-red-700" role="alert">{taskLoadError}</p>}
        <div className="mt-4 grid gap-2">
          {sortedTodos.length === 0 ? (
            <div className="text-sm text-gray-500">No tasks</div>
          ) : (
            sortedTodos.map((t) => {
              const completed = getCompletion(t);
              const isDragging = draggingId === t.id;
              const isOver = dragOverId === t.id;

              return (
                <div
                  key={t.id}
                  draggable={canReorder}
                  onDragStart={() => onDragStart(t.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    onDragOver(t.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    onDrop(t.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  className={[
                    "rounded-md border bg-white p-2 sm:p-3",
                    canReorder ? "cursor-move" : "cursor-default",
                    isDragging ? "opacity-60" : "",
                    isOver ? "ring-2 ring-blue-300" : "",
                  ].join(" ")}
                >
                  <div className="flex items-start justify-between gap-3 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="block max-w-full font-medium text-sm truncate">
                          {t.title}
                        </div>
                      <div className="mt-1 flex flex-wrap gap-2">
                        <span className={metaBadgeClass()}>
                          {completed === 100 ? "Afgerond" : completed === 0 ? "Niet gestart" : "In uitvoering"}
                        </span>
                        {canShowPhaseOnTodos ? <span className={metaBadgeClass()}>phase: {t.phase ?? "—"}</span> : null}
                      </div>
                    </div>

                    {canEditTodos ? (
                      <Button variant="danger" className="text-xs px-2 py-1 shrink-0" onClick={() => removeTodo(t.id)}>
                        Delete
                      </Button>
                    ) : null}
                  </div>
{/* Task details */}
<div className="mt-3">
  {t.description?.trim() ? (
    <div className="text-sm text-gray-500 line-clamp-2">
      {t.description}
    </div>
  ) : null}

  <details className="mt-2">
    <summary className="cursor-pointer text-xs text-gray-500 hover:text-gray-700">
      {t.description?.trim() ? "Edit details" : "Add details"}
    </summary>

    <div className="mt-2">
      <textarea
        className="w-full border rounded-md px-3 py-2 text-sm min-h-[100px]"
        defaultValue={t.description ?? ""}
        placeholder="Add more details for this task..."
        disabled={!canEditTodos}
        onBlur={(e) => updateTodoDescription(t.id, e.target.value)}
      />
    </div>
  </details>
</div>
                  <div className="mt-3 grid gap-3 md:grid-cols-3">
                    <div className="grid gap-1">
                      <label className="text-xs text-gray-500">Estimate (hours)</label>
                      <input
                        className="border rounded-md px-2 py-1 text-sm"
                        defaultValue={minutesToHoursInput(t.estimated_minutes)}
                        placeholder="0"
                        inputMode="decimal"
                        disabled={!canEditTodos}
                        onBlur={(e) => updateTodoEstimate(t.id, e.target.value)}
                      />
                    </div>

                    <div className="grid gap-1">
                      <label className="text-xs text-gray-500">Assignee</label>
                      <select
                        className="border rounded-md px-2 py-1 text-sm"
                        value={t.assigned_to ?? ""}
                        disabled={!canEditTodos}
                        onChange={(e) => updateTodoAssignee(t.id, e.target.value || null)}
                      >
                        <option value="">— Unassigned —</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.full_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {canShowPhaseOnTodos ? (
                      <div className="grid gap-1">
                        <label className="text-xs text-gray-500">Phase</label>
                        <select
                          className="border rounded-md px-2 py-1 text-sm"
                          value={t.phase ?? ""}
                          disabled={!canEditTodos}
                          onChange={(e) => updateTodoPhase(t.id, e.target.value || null)}
                        >
                          <option value="">— None —</option>
                          {PHASES[project.project_type as Exclude<ProjectType, "standard">].map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="hidden md:block" />
                    )}
                  </div>

                  <div className="mt-4 grid gap-3 border-t pt-3 sm:grid-cols-2">
                    <div>
                      <p className="mb-1 text-sm font-medium">Ingepland</p>
                      <PlanningAmount minutes={schedule ? schedule.tasks[t.id] ?? 0 : undefined} estimate={t.estimated_minutes ?? 0} />
                    </div>
                    <div>
                      <ProgressBar value={completed} label={`${completed}% afgerond`} />
                      {canEditTodos && (
                        <label className="mt-2 flex items-center gap-2 text-sm">
                          Afgerond (%)
                          <input type="number" min={0} max={100} step={1} key={completed} defaultValue={completed}
                            aria-label={`Afgerond percentage voor ${t.title}`}
                            className="w-20 rounded-md border px-2 py-1"
                            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
                            onBlur={async event => {
                              const input = event.currentTarget;
                              if (input.readOnly) return;
                              input.readOnly = true;
                              try {
                                if (!(await updateCompletion(t, input.value))) input.value = String(completed);
                              } finally {
                                input.readOnly = false;
                              }
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* ✅ Chat (added, but styling matches the app) */}
      <section className="mt-10 border rounded-lg p-4 bg-white">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            Chat{" "}
            {unreadCount > 0 ? (
              <span className="ml-2 text-xs px-2 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-900">
                {unreadCount} unread
              </span>
            ) : null}
          </h2>

          <Button
            variant="outline"
            onClick={async () => {
              await loadChat(projectId);
              if (userId) await markChatRead(projectId, userId);
            }}
          >
            Refresh
          </Button>
        </div>

      {msgLoading ? <div className="mt-3 text-sm text-gray-500">Loading chat…</div> : null}

<section
  id="project-chat"
  ref={(node) => {
    chatSectionRef.current = node;
  }}
  className="mt-6"
>
  <ProjectChat
    projectId={projectId}
    userId={userId}
    messages={messages}
    labelForUser={labelForUser}
    autoScrollEnabled={chatOpen || chatSeen}
    markRead={() => {
      if (userId) markChatRead(projectId, userId);
    }}
    sendMessage={async (body) => {
      setChatOpen(true);
      await sendMessage(body);
      await loadChat(projectId);
    }}
  />
</section>


      </section>
    </main>
  );
}
