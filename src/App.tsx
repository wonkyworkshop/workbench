import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import LinkExtension from "@tiptap/extension-link";
import { DynamicIcon, iconNames, type IconName } from "lucide-react/dynamic";
import { HexColorPicker } from "react-colorful";
import JSZip from "jszip";
import {
  Archive, Bold, BookOpen, Bookmark, Box, CalendarDays, Camera, Check, ChevronDown, Cog,
  Clock3, Download, File, FileText, Flag, FolderOpen, Image, Import, Italic, Link as LinkIcon,
  Hammer, Heart, Home, Layers, Lightbulb, List, ListOrdered, LogIn, Menu, MoreHorizontal, Music,
  Pencil, Plus, Quote, RefreshCw, Rocket, Search, Settings, Star, Trash2, Upload, Video, Wrench, X, Cpu
} from "lucide-react";
import { useAuth, type UploadLimitsMb } from "./Auth";
import { emptyData, plainText, removeNotebook, removeSession, uid, type Capture, type Milestone, type Project, type RichDoc, type Session, type WorkbenchData } from "./domain";
import { loadData, saveData, validateEnvelope } from "./storage";

type SaveState = "saved" | "saving" | "error" | "temporary";
const MEGABYTE = 1024 * 1024;
const UPLOAD_LIMIT_RANGES_MB: Record<keyof UploadLimitsMb, { minimum: number; maximum: number }> = {
  photo: { minimum: 1, maximum: 25 },
  file: { minimum: 1, maximum: 50 },
  video: { minimum: 1, maximum: 2048 },
  backup: { minimum: 1, maximum: 2048 }
};
const isoNow = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (date: string, compact = false) => new Intl.DateTimeFormat("en-GB", compact
  ? { day: "numeric", month: "short" }
  : { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date.slice(0, 10)}T12:00:00`));
const fmtTime = (date: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(date));
const fileSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
const attachmentType = (attachment: WorkbenchData["attachments"][number]) => {
  if (attachment.mime.startsWith("image/")) return { key: "images", label: "Images" };
  if (attachment.mime.startsWith("video/")) return { key: "videos", label: "Videos" };
  const extension = attachment.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "application/json": "JSON",
    "application/zip": "ZIP archives",
    "application/x-zip-compressed": "ZIP archives",
    "text/plain": "Text",
    "text/csv": "CSV",
    "text/markdown": "Markdown",
    "application/msword": "Word documents",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word documents",
    "application/vnd.ms-excel": "Spreadsheets",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Spreadsheets"
  };
  const knownLabel = known[attachment.mime];
  const label = knownLabel ?? (extension ? extension.toUpperCase() : attachment.mime.split("/").pop()?.replace(/[.+-]/g, " ") || "Other files");
  return { key: knownLabel ? `type:${knownLabel}` : extension ? `extension:${extension}` : `mime:${attachment.mime}`, label };
};
const safeFilename = (value: string) => value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "attachment";
const colorInk = (hex: string) => {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 < 135 ? "#ffffff" : "#243538";
};

async function exportNotebook(projectId: string, data: WorkbenchData) {
  const notebook = data.projects.find(project => project.id === projectId);
  if (!notebook) throw new Error("Notebook not found.");
  if (!import.meta.env.DEV) {
    const response = await fetch(`/api/notebooks/${encodeURIComponent(projectId)}/export`, { credentials: "same-origin" });
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(result.error || "Notebook export failed.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeFilename(notebook.title).toLowerCase().replace(/\s+/g, "-") || "notebook"}-${today()}.zip`;
    anchor.click();
    URL.revokeObjectURL(url);
    return;
  }
  const sessions = data.sessions.filter(session => session.projectId === projectId);
  const sessionIds = new Set(sessions.map(session => session.id));
  const captures = data.captures.filter(capture => capture.projectId === projectId && sessionIds.has(capture.sessionId));
  const attachmentIds = new Set(captures.flatMap(capture => capture.attachmentId ? [capture.attachmentId] : []));
  const attachments = data.attachments.filter(attachment => attachmentIds.has(attachment.id));
  const milestones = data.milestones.filter(milestone => milestone.projectId === projectId);
  const zip = new JSZip();
  const exportedAttachments = attachments.map(attachment => {
    const filePath = `files/${attachment.id}-${safeFilename(attachment.name)}`;
    const comma = attachment.dataUrl.indexOf(",");
    const descriptor = attachment.dataUrl.slice(0, comma);
    const payload = attachment.dataUrl.slice(comma + 1);
    if (comma < 0) throw new Error(`Attachment “${attachment.name}” has invalid stored data.`);
    zip.file(filePath, descriptor.includes(";base64") ? payload : decodeURIComponent(payload), descriptor.includes(";base64") ? { base64: true } : undefined);
    const { dataUrl: _dataUrl, ...metadata } = attachment;
    return { ...metadata, file: filePath };
  });
  zip.file("notebook.json", JSON.stringify({
    app: "workbench-notebook",
    version: 1,
    exportedAt: isoNow(),
    notebook,
    sessions,
    captures,
    milestones,
    attachments: exportedAttachments
  }, null, 2));
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFilename(notebook.title).toLowerCase().replace(/\s+/g, "-") || "notebook"}-${today()}.zip`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function useWorkbench() {
  const [data, setData] = useState<WorkbenchData>(() => {
    try { return loadData() ?? emptyData(); } catch { return emptyData(); }
  });
  const [saveState, setSaveState] = useState<SaveState>(import.meta.env.DEV ? "saved" : "saving");
  const [saveMessage, setSaveMessage] = useState("");
  const [receivingUpdates, setReceivingUpdates] = useState(false);
  const [hydrated, setHydrated] = useState(import.meta.env.DEV);
  const revision = useRef(0);
  const skipSave = useRef(false);
  const dataRef = useRef(data);
  const saveStateRef = useRef(saveState);
  dataRef.current = data;
  saveStateRef.current = saveState;

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let active = true;
    const hydrate = async () => {
      try {
        const response = await fetch("/api/data", { credentials: "same-origin", headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("The notebook server is unavailable.");
        let snapshot = await response.json() as { initialized: boolean; revision: number; data: WorkbenchData };
        if (!snapshot.initialized) {
          const candidate = emptyData();
          const created = await fetch("/api/data", {
            method: "PUT", credentials: "same-origin",
            headers: { "Content-Type": "application/json", "If-Match": String(snapshot.revision) },
            body: JSON.stringify({ data: candidate })
          });
          if (!created.ok) throw new Error("Initial notebook data could not be stored.");
          snapshot = await created.json() as typeof snapshot;
        }
        if (!active) return;
        revision.current = snapshot.revision;
        skipSave.current = true;
        setData(snapshot.data);
        try { saveData(snapshot.data); } catch { /* server remains canonical */ }
        setSaveMessage("");
        setSaveState("saved");
      } catch {
        if (active) {
          setSaveMessage("The notebook server is unavailable.");
          setSaveState("temporary");
        }
      } finally {
        if (active) setHydrated(true);
      }
    };
    void hydrate();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    setSaveState("saving");
    const snapshot = data;
    const timer = window.setTimeout(async () => {
      if (import.meta.env.DEV) {
        try { saveData(snapshot); setSaveMessage(""); setSaveState("saved"); } catch (error) { setSaveMessage(error instanceof Error ? error.message : "Browser storage failed."); setSaveState("error"); }
        return;
      }
      try {
        const response = await fetch("/api/data", {
          method: "PUT", credentials: "same-origin",
          headers: { "Content-Type": "application/json", "If-Match": String(revision.current) },
          body: JSON.stringify({ data: snapshot })
        });
        if (response.status === 401) { window.location.reload(); return; }
        if (!response.ok) {
          const result = await response.json().catch(() => ({})) as { error?: string };
          throw new Error(result.error || (response.status === 409 ? "Data changed in another browser." : "Save failed."));
        }
        const saved = await response.json() as { revision: number; data: WorkbenchData };
        revision.current = saved.revision;
        if (dataRef.current === snapshot) {
          skipSave.current = true;
          setData(saved.data);
        }
        try { saveData(saved.data); } catch { /* server remains canonical */ }
        setSaveMessage("");
        setSaveState("saved");
      } catch (error) {
        setSaveMessage(error instanceof Error ? error.message : "Save failed.");
        setSaveState("error");
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [data, hydrated]);

  useEffect(() => {
    if (import.meta.env.DEV || !hydrated) return;
    let active = true;
    let syncing = false;
    let activityTimer: number | undefined;
    const sync = async () => {
      if (!active || syncing || document.visibilityState === "hidden" || saveStateRef.current !== "saved") return;
      syncing = true;
      const startingRevision = revision.current;
      const startingData = dataRef.current;
      try {
        const response = await fetch("/api/data", { credentials: "same-origin", headers: { Accept: "application/json" } });
        if (response.status === 401) { window.location.reload(); return; }
        if (!response.ok) return;
        const snapshot = await response.json() as { revision: number; data: WorkbenchData };
        if (
          active &&
          snapshot.revision > startingRevision &&
          revision.current === startingRevision &&
          dataRef.current === startingData &&
          saveStateRef.current === "saved"
        ) {
          setReceivingUpdates(true);
          revision.current = snapshot.revision;
          skipSave.current = true;
          setData(snapshot.data);
          try { saveData(snapshot.data); } catch { /* server remains canonical */ }
          window.clearTimeout(activityTimer);
          activityTimer = window.setTimeout(() => setReceivingUpdates(false), 1200);
        }
      } finally {
        syncing = false;
      }
    };
    const timer = window.setInterval(() => void sync(), 2000);
    const resume = () => { if (document.visibilityState === "visible") void sync(); };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearTimeout(activityTimer);
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [hydrated]);

  const uploadVideo = (file: File, sessionId: string, text: string, onProgress: (progress: number) => void) => {
    if (import.meta.env.DEV) return Promise.reject(new Error("Video uploads require the production server."));
    setSaveMessage("");
    setSaveState("saving");
    return new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const form = new FormData();
      form.append("video", file);
      form.append("sessionId", sessionId);
      form.append("text", text);
      request.open("POST", "/api/videos");
      request.withCredentials = true;
      request.setRequestHeader("If-Match", String(revision.current));
      request.upload.onprogress = event => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      request.onerror = () => {
        const error = new Error("The video upload was interrupted.");
        setSaveMessage(error.message);
        setSaveState("error");
        reject(error);
      };
      request.onload = () => {
        let result: { error?: string; revision?: number; data?: WorkbenchData } = {};
        try { result = JSON.parse(request.responseText); } catch { /* handled below */ }
        if (request.status < 200 || request.status >= 300 || result.revision === undefined || !result.data) {
          const error = new Error(result.error || "Video upload failed.");
          setSaveMessage(error.message);
          setSaveState("error");
          reject(error);
          return;
        }
        revision.current = result.revision;
        skipSave.current = true;
        setData(result.data);
        try { saveData(result.data); } catch { /* server remains canonical */ }
        setSaveMessage("");
        setSaveState("saved");
        resolve();
      };
      request.send(form);
    });
  };

  const importBackup = (file: File, onProgress: (progress: number) => void) => {
    if (import.meta.env.DEV) return Promise.reject(new Error("ZIP restore requires the production server."));
    setSaveMessage("");
    setSaveState("saving");
    return new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const form = new FormData();
      form.append("backup", file);
      request.open("POST", "/api/backup/import");
      request.withCredentials = true;
      request.setRequestHeader("If-Match", String(revision.current));
      request.upload.onprogress = event => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      request.onerror = () => {
        const error = new Error("The backup upload was interrupted.");
        setSaveMessage(error.message);
        setSaveState("error");
        reject(error);
      };
      request.onload = () => {
        let result: { error?: string; revision?: number; data?: WorkbenchData } = {};
        try { result = JSON.parse(request.responseText); } catch { /* handled below */ }
        if (request.status < 200 || request.status >= 300 || result.revision === undefined || !result.data) {
          const error = new Error(result.error || "Backup import failed.");
          setSaveMessage(error.message);
          setSaveState("error");
          reject(error);
          return;
        }
        revision.current = result.revision;
        skipSave.current = true;
        setData(result.data);
        try { saveData(result.data); } catch { /* server remains canonical */ }
        setSaveMessage("");
        setSaveState("saved");
        resolve();
      };
      request.send(form);
    });
  };

  const update = (fn: (current: WorkbenchData) => WorkbenchData) => setData(current => fn(current));
  return { data, setData, update, uploadVideo, importBackup, saveState, saveMessage, receivingUpdates };
}

export default function App() {
  const wb = useWorkbench();
  const [captureOpen, setCaptureOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => { setDrawer(false); }, [location.pathname]);
  return (
    <div className="app-shell">
      <Sidebar data={wb.data} drawer={drawer} close={() => setDrawer(false)} newCapture={() => setCaptureOpen(true)} />
      <div className="mobile-topbar">
        <button className="icon-button" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu /></button>
        <Link className="mobile-brand" to="/"><Brand /></Link>
        <button className="icon-button" onClick={() => setProjectOpen(true)} aria-label="More options"><MoreHorizontal /></button>
      </div>
      <main className="workspace">
        <Routes>
          <Route path="/" element={<Notebooks {...wb} create={() => setProjectOpen(true)} />} />
          <Route path="/recent" element={<Recent {...wb} />} />
          <Route path="/captures" element={<AllCaptures {...wb} />} />
          <Route path="/settings" element={<SettingsPage {...wb} />} />
          <Route path="/notebook/:projectId" element={<ProjectNotebook {...wb} openCapture={() => setCaptureOpen(true)} />} />
          <Route path="/notebook/:projectId/timeline" element={<Timeline {...wb} />} />
          <Route path="/notebook/:projectId/files" element={<FilesView {...wb} />} />
          <Route path="/project/:projectId" element={<ProjectNotebook {...wb} openCapture={() => setCaptureOpen(true)} />} />
          <Route path="/project/:projectId/timeline" element={<Timeline {...wb} />} />
          <Route path="/project/:projectId/files" element={<FilesView {...wb} />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <nav className="mobile-nav" aria-label="Primary">
        <NavLink to="/"><BookOpen /><span>Notebooks</span></NavLink>
        <button onClick={() => setCaptureOpen(true)}><Camera /><span>Capture</span></button>
        <NavLink to="/recent"><Clock3 /><span>Recent</span></NavLink>
      </nav>
      {captureOpen && <CaptureDialog {...wb} close={() => setCaptureOpen(false)} />}
      {projectOpen && <ProjectDialog {...wb} close={() => setProjectOpen(false)} />}
      <SyncStatus state={wb.saveState} message={wb.saveMessage} receiving={wb.receivingUpdates} />
    </div>
  );
}

function Brand() {
  return <><span className="brand-mark"><BookOpen size={21} /></span><strong>Workbench</strong></>;
}

function Sidebar({ data, drawer, close, newCapture }: { data: WorkbenchData; drawer: boolean; close: () => void; newCapture: () => void }) {
  const activeSession = data.sessions.find(session => session.status === "open");
  const activeNotebook = activeSession && data.projects.find(project => project.id === activeSession.projectId);
  return <>
    {drawer && <button className="drawer-scrim" onClick={close} aria-label="Close menu" />}
    <aside className={`sidebar ${drawer ? "is-open" : ""}`}>
      <div className="brand"><Brand /><button className="drawer-close" onClick={close} aria-label="Close menu"><X /></button></div>
      <button className="new-capture" onClick={newCapture}><Plus /> New capture</button>
      {activeSession && <Link className="active-session-link" to={`/notebook/${activeSession.projectId}`} onClick={close}>
        <span className="active-session-icon"><Clock3 /></span>
        <span><small>Continue active session</small><strong>{activeSession.title}</strong>{activeNotebook && <em>{activeNotebook.title}</em>}</span>
      </Link>}
      <nav className="main-nav">
        <NavLink to="/"><BookOpen /> Notebooks</NavLink>
        <NavLink to="/recent"><Clock3 /> Recent sessions</NavLink>
        <NavLink to="/captures"><Image /> All captures</NavLink>
      </nav>
      <div className="project-nav">
        <div className="side-label"><span>Notebooks</span></div>
        {data.projects.filter(p => !p.archived).map((p, i) => (
          <NavLink key={p.id} to={`/notebook/${p.id}`}><span className="notebook-nav-icon" style={{ backgroundColor: p.color ?? "#86cecb", color: colorInk(p.color ?? "#86cecb") }}><NotebookGlyph icon={p.icon} fallback={i} /></span><span>{p.title}</span></NavLink>
        ))}
      </div>
      <NavLink className="settings-link" to="/settings"><Settings /> Settings / About</NavLink>
    </aside>
  </>;
}

function NotebookGlyph({ icon, fallback = 0 }: { icon?: Project["icon"]; fallback?: number }) {
  const selected = icon ?? (fallback % 3 === 0 ? "box" : fallback % 3 === 1 ? "bookmark" : "archive");
  if (selected === "bookmark") return <Bookmark />;
  if (selected === "archive") return <Archive />;
  if (selected === "cpu") return <Cpu />;
  if (selected === "lightbulb") return <Lightbulb />;
  if (selected === "layers") return <Layers />;
  if (selected === "wrench") return <Wrench />;
  if (selected === "hammer") return <Hammer />;
  if (selected === "cog") return <Cog />;
  if (selected === "rocket") return <Rocket />;
  if (selected === "star") return <Star />;
  if (selected === "camera") return <Camera />;
  if (selected === "file") return <FileText />;
  if (selected === "heart") return <Heart />;
  if (selected === "home") return <Home />;
  if (selected === "music") return <Music />;
  if (iconNames.includes(selected as IconName)) return <DynamicIcon name={selected as IconName} fallback={() => <Box />} />;
  return <Box />;
}

type WbProps = ReturnType<typeof useWorkbench>;

function PageHeader({ title, eyebrow, children }: { title: string; eyebrow?: string; children?: ReactNode }) {
  return <header className="page-header">{eyebrow && <div className="eyebrow">{eyebrow}</div>}<div className="header-row"><h1>{title}</h1>{children}</div></header>;
}

function Notebooks({ data, update, create }: WbProps & { create: () => void }) {
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [deleteProject, setDeleteProject] = useState<Project>();
  const projects = data.projects.filter(p => p.archived === archived && `${p.title} ${p.description}`.toLowerCase().includes(query.toLowerCase()));
  const remove = () => {
    if (!deleteProject) return;
    update(current => current.projects.find(project => project.id === deleteProject.id)?.archived
      ? removeNotebook(current, deleteProject.id)
      : current);
    setDeleteProject(undefined);
  };
  return <div className="page notebooks-page">
    <PageHeader title="Notebooks" eyebrow="Workbench">
      <button className="primary" onClick={create}><Plus /> New notebook</button>
    </PageHeader>
    <div className="list-toolbar">
      <label className="search-field"><Search /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notebooks" /></label>
      <button className="text-button" onClick={() => setArchived(v => !v)}>{archived ? "View active" : "View archive"}</button>
    </div>
    {projects.length === 0 ? <Empty icon={<BookOpen />} title={archived ? "Nothing archived" : "Start your first notebook"} text="Capture the work as it happens, then pick up exactly where you left off." action={!archived ? <button className="primary" onClick={create}>Create a notebook</button> : undefined} /> :
      <div className="notebook-grid">{projects.map((p, i) => {
        const sessions = data.sessions.filter(s => s.projectId === p.id);
        return <article className="notebook-card" key={p.id} style={{ borderTopColor: p.color ?? ["#86cecb", "#e12885", "#bec8d1"][i % 3] }}>
          <Link to={`/notebook/${p.id}`} className="card-main">
            <div className="project-icon" style={{ backgroundColor: p.color ?? ["#86cecb", "#e12885", "#bec8d1"][i % 3], color: colorInk(p.color ?? ["#86cecb", "#e12885", "#bec8d1"][i % 3]) }}><NotebookGlyph icon={p.icon} fallback={i} /></div>
            <div><h2>{p.title}</h2><p>{p.description || "A notebook for work in progress."}</p></div>
            {p.checkpoint && <div className="checkpoint-excerpt"><Bookmark /> <span>{p.checkpoint}</span></div>}
            <footer><span>{sessions.length} session{sessions.length === 1 ? "" : "s"}</span><span>Updated {fmtDate(p.updatedAt, true)}</span></footer>
          </Link>
          <div className="notebook-card-actions">
            <button className="archive-button" title={p.archived ? "Restore notebook" : "Archive notebook"} aria-label={p.archived ? `Restore ${p.title}` : `Archive ${p.title}`} onClick={() => update(d => ({ ...d, projects: d.projects.map(x => x.id === p.id ? { ...x, archived: !x.archived } : x) }))}><Archive /></button>
            {p.archived && <button className="delete-notebook-button" title="Delete notebook permanently" aria-label={`Delete ${p.title} permanently`} onClick={() => setDeleteProject(p)}><Trash2 /></button>}
          </div>
        </article>;
      })}</div>}
    {deleteProject && <Modal title="Delete notebook permanently?" close={() => setDeleteProject(undefined)}>
      <div className="destructive-dialog">
        <span><Trash2 /></span>
        <div><strong>{deleteProject.title}</strong><p>This permanently removes the notebook, its sessions, captures, milestones, and attached files. This cannot be undone.</p></div>
      </div>
      <div className="dialog-actions"><button className="secondary" onClick={() => setDeleteProject(undefined)}>Keep notebook</button><button className="danger-button" onClick={remove}><Trash2 /> Delete permanently</button></div>
    </Modal>}
  </div>;
}

function ProjectTabs({ id }: { id: string }) {
  return <nav className="project-tabs">
    <NavLink end to={`/notebook/${id}`}><BookOpen /> Notebook</NavLink>
    <NavLink to={`/notebook/${id}/timeline`}><span className="timeline-icon">⌁</span> Timeline</NavLink>
    <NavLink to={`/notebook/${id}/files`}><FolderOpen /> Files</NavLink>
  </nav>;
}

function ProjectTop({ project, data, update }: { project: Project; data: WorkbenchData; update: WbProps["update"] }) {
  const [editOpen, setEditOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const download = async () => {
    setExporting(true);
    try { await exportNotebook(project.id, data); }
    catch (error) { window.alert(error instanceof Error ? error.message : "The notebook could not be exported."); }
    finally { setExporting(false); }
  };
  return <>
    <div className="breadcrumbs"><Link to="/">Notebooks</Link><span>/</span><span>{project.title}</span></div>
    <div className="notebook-title-line">
      <div className="notebook-title-icon" style={{ backgroundColor: project.color ?? "#86cecb", color: colorInk(project.color ?? "#86cecb") }}><NotebookGlyph icon={project.icon} /></div>
      <PageHeader title={project.title}><div className="notebook-header-actions"><button className="secondary export-notebook" onClick={download} disabled={exporting}><Download /> {exporting ? "Exporting…" : "Export ZIP"}</button><button className="secondary edit-notebook" onClick={() => setEditOpen(true)}><Pencil /> Edit notebook</button></div></PageHeader>
    </div>
    <p className="project-description">{project.description}</p>
    <ProjectTabs id={project.id} />
    {editOpen && <NotebookDetailsDialog project={project} update={update} close={() => setEditOpen(false)} />}
  </>;
}

function ProjectNotebook({ data, update, saveState, saveMessage, openCapture }: WbProps & { openCapture: () => void }) {
  const { projectId } = useParams();
  const project = data.projects.find(p => p.id === projectId);
  const sessions = data.sessions.filter(s => s.projectId === projectId).sort((a, b) => b.date.localeCompare(a.date));
  const [selectedId, setSelectedId] = useState(() => sessions.find(s => s.status === "open")?.id ?? sessions[0]?.id);
  const selected = sessions.find(s => s.id === selectedId) ?? sessions[0];
  const [finishOpen, setFinishOpen] = useState(false);
  const [sessionDetailsOpen, setSessionDetailsOpen] = useState(false);
  const navigate = useNavigate();
  if (!project) return <MissingProject />;
  const start = () => {
    const other = data.sessions.find(s => s.status === "open");
    if (other) { navigate(`/notebook/${other.projectId}`); return; }
    const id = uid("session");
    const session: Session = { id, projectId: project.id, title: `Session — ${fmtDate(today(), true)}`, date: today(), status: "open", content: { type: "doc", content: [] }, createdAt: isoNow(), updatedAt: isoNow() };
    update(d => ({ ...d, sessions: [session, ...d.sessions] }));
    setSelectedId(id);
  };
  return <div className="page project-page">
    <ProjectTop project={project} data={data} update={update} />
    {project.checkpoint && <section className="checkpoint"><Bookmark /><strong>Where I left off</strong><span>{project.checkpoint}</span><button onClick={selected?.status === "open" ? () => document.querySelector<HTMLElement>(".ProseMirror")?.focus() : start}>{selected?.status === "open" ? "Resume session" : "Start session"}</button></section>}
    <div className="session-layout">
      <div className="session-main">
        {selected ? <>
          <div className="session-heading">
            <div>
              <label className="sr-only" htmlFor="session-title">Session title</label>
              <input id="session-title" className="session-title-input" value={selected.title} onChange={e => updateSession(update, selected.id, { title: e.target.value, updatedAt: isoNow() })} />
              <div className="session-meta"><CalendarDays /> {fmtDate(selected.date)} <span>·</span>
                <span className={selected.status === "open" ? "open-state" : ""}>{selected.status === "open" ? "● Open session" : "Finished"}</span>
              </div>
            </div>
            <div className="session-heading-actions">
              <button className="secondary session-details-button" onClick={() => setSessionDetailsOpen(true)}><Pencil /> Session details</button>
              {selected.status === "open" ? <button className="secondary" onClick={() => setFinishOpen(true)}>Finish session</button> :
                <button className="secondary" onClick={() => {
                  const other = data.sessions.find(s => s.status === "open" && s.id !== selected.id);
                  if (other) {
                    window.alert(`“${other.title}” is already open. Continue or finish it before reopening this session.`);
                    navigate(`/notebook/${other.projectId}`);
                  } else updateSession(update, selected.id, { status: "open", finishedAt: undefined });
                }}>Reopen session</button>}
            </div>
          </div>
          <RichEditor key={selected.id} content={selected.content} editable={selected.status === "open"} onChange={content => updateSession(update, selected.id, { content, updatedAt: isoNow() })} />
          <CaptureStream data={data} session={selected} update={update} />
          {selected.status === "open" && <button className="add-inline" onClick={openCapture}><Plus /> Add a note, photo or file…</button>}
        </> : <Empty icon={<FileText />} title="No sessions yet" text="Start with a title, then write as you work." action={<button className="primary" onClick={start}>Start a session</button>} />}
      </div>
      <aside className="session-aside">
        <SaveIndicator state={saveState} message={saveMessage} />
        <h3>Sessions</h3>
        {sessions.map(s => <button className={s.id === selected?.id ? "active" : ""} key={s.id} onClick={() => setSelectedId(s.id)}><span>{s.title}</span><small>{fmtDate(s.date, true)}</small></button>)}
        {!sessions.some(s => s.status === "open") && <button className="new-session-side" onClick={start}><Plus /> New session</button>}
      </aside>
    </div>
    {finishOpen && selected && <FinishDialog session={selected} project={project} update={update} close={() => setFinishOpen(false)} />}
    {sessionDetailsOpen && selected && <SessionDetailsDialog session={selected} data={data} update={update} close={() => setSessionDetailsOpen(false)} />}
  </div>;
}

function updateSession(update: WbProps["update"], id: string, patch: Partial<Session>) {
  update(d => ({ ...d, sessions: d.sessions.map(s => s.id === id ? { ...s, ...patch } : s) }));
}

function RichEditor({ content, editable, onChange }: { content: RichDoc; editable: boolean; onChange: (doc: RichDoc) => void }) {
  const editor = useEditor({
    extensions: [StarterKit, LinkExtension.configure({ openOnClick: false })],
    content, editable,
    editorProps: { attributes: { "aria-label": "Session notes", "data-placeholder": "What are you working on?" } },
    onUpdate: ({ editor }) => onChange(editor.getJSON() as RichDoc)
  });
  useEffect(() => { editor?.setEditable(editable); }, [editor, editable]);
  if (!editor) return null;
  const link = () => {
    const previous = editor.getAttributes("link").href as string | undefined;
    const href = window.prompt("Link URL", previous ?? "https://");
    if (href === null) return;
    if (!href) editor.chain().focus().unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  };
  return <div className={`editor ${editable ? "" : "read-only"}`}>
    {editable && <div className="editor-toolbar" role="toolbar" aria-label="Formatting">
      <button onClick={() => editor.chain().focus().toggleBold().run()} className={editor.isActive("bold") ? "active" : ""} aria-label="Bold"><Bold /></button>
      <button onClick={() => editor.chain().focus().toggleItalic().run()} className={editor.isActive("italic") ? "active" : ""} aria-label="Italic"><Italic /></button>
      <button onClick={() => editor.chain().focus().toggleBulletList().run()} className={editor.isActive("bulletList") ? "active" : ""} aria-label="Bullet list"><List /></button>
      <button onClick={() => editor.chain().focus().toggleOrderedList().run()} className={editor.isActive("orderedList") ? "active" : ""} aria-label="Numbered list"><ListOrdered /></button>
      <button onClick={link} className={editor.isActive("link") ? "active" : ""} aria-label="Link"><LinkIcon /></button>
      <button onClick={() => editor.chain().focus().toggleBlockquote().run()} className={editor.isActive("blockquote") ? "active" : ""} aria-label="Quote"><Quote /></button>
      <select aria-label="Text style" value={editor.isActive("heading", { level: 2 }) ? "h2" : "p"} onChange={e => e.target.value === "h2" ? editor.chain().focus().toggleHeading({ level: 2 }).run() : editor.chain().focus().setParagraph().run()}><option value="p">Normal</option><option value="h2">Heading</option></select>
    </div>}
    <EditorContent editor={editor} />
  </div>;
}

function CaptureStream({ data, session, update }: { data: WorkbenchData; session: Session; update: WbProps["update"] }) {
  const [deleting, setDeleting] = useState<Capture>();
  const captures = data.captures.filter(c => c.sessionId === session.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const remove = (capture: Capture) => {
    update(d => ({
      ...d,
      captures: d.captures.filter(item => item.id !== capture.id),
      attachments: capture.attachmentId ? d.attachments.filter(attachment => attachment.id !== capture.attachmentId) : d.attachments
    }));
    setDeleting(undefined);
  };
  if (!captures.length) return null;
  return <><div className="capture-stream">{captures.map(c => {
    const attachment = data.attachments.find(a => a.id === c.attachmentId);
    const imageAttachment = attachment?.mime.startsWith("image/");
    const videoAttachment = attachment?.mime.startsWith("video/");
    return <article key={c.id} className={`capture-item ${c.kind} ${imageAttachment ? "image" : ""} ${videoAttachment ? "video" : ""}`}>
      <div className="capture-time">{fmtTime(c.createdAt)} · {c.kind === "decision" ? "Decision" : c.kind === "note" ? "Quick note" : c.kind}</div>
      {imageAttachment && attachment && <LightboxImage src={attachment.dataUrl} alt={c.text || attachment.name} name={attachment.name} />}
      {videoAttachment && attachment && <VideoLightbox attachment={attachment} alt={c.text || attachment.name} />}
      {c.kind === "file" && attachment && <a className="file-chip" href={attachment.dataUrl} download={attachment.name}><File /> <span>{attachment.name}</span><Download /></a>}
      {c.text && <p contentEditable={session.status === "open"} suppressContentEditableWarning onBlur={e => update(d => ({ ...d, captures: d.captures.map(x => x.id === c.id ? { ...x, text: e.currentTarget.textContent ?? "" } : x) }))}>{c.text}</p>}
      {session.status === "open" && <button className="remove-capture" aria-label={`Delete ${c.kind}`} onClick={() => setDeleting(c)}><X /></button>}
    </article>;
  })}</div>
    {deleting && <Modal title={`Delete this ${deleting.kind}?`} close={() => setDeleting(undefined)}>
      <div className="destructive-dialog"><span><Trash2 /></span><div><strong>{data.attachments.find(attachment => attachment.id === deleting.attachmentId)?.name || deleting.text || `${deleting.kind[0].toUpperCase()}${deleting.kind.slice(1)} capture`}</strong><p>This permanently removes the {deleting.kind}{deleting.attachmentId ? " and its stored attachment" : ""}. This cannot be undone.</p></div></div>
      <div className="dialog-actions"><button className="secondary" onClick={() => setDeleting(undefined)}>Keep it</button><button className="danger-button" onClick={() => remove(deleting)}><Trash2 /> Delete permanently</button></div>
    </Modal>}
  </>;
}

function SaveIndicator({ state, message = "" }: { state: SaveState; message?: string }) {
  return <div className={`save-state ${state}`} title={message || undefined}><Check /> {state === "saved" ? (import.meta.env.DEV ? "Saved in this browser" : "Saved to server") : state === "saving" ? "Saving…" : state === "temporary" ? "Using browser cache" : message ? `Could not save: ${message}` : "Could not save"}</div>;
}

function SyncStatus({ state, message, receiving }: { state: SaveState; message: string; receiving: boolean }) {
  if (state === "saved" && !receiving) return null;
  const text = receiving ? "Receiving updates…" : state === "saving" ? "Syncing…" : state === "temporary" ? "Server unavailable" : "Sync failed";
  return <div className={`sync-status ${state} ${receiving ? "receiving" : ""}`} role="status" title={message || undefined}><RefreshCw /> <span>{text}</span></div>;
}

function FinishDialog({ session, project, update, close }: { session: Session; project: Project; update: WbProps["update"]; close: () => void }) {
  const [checkpoint, setCheckpoint] = useState(project.checkpoint ?? "");
  const finish = () => {
    const now = isoNow();
    update(d => ({ ...d,
      sessions: d.sessions.map(s => s.id === session.id ? { ...s, status: "finished", finishedAt: now, updatedAt: now } : s),
      projects: d.projects.map(p => p.id === project.id ? { ...p, checkpoint: checkpoint.trim() || p.checkpoint, updatedAt: now } : p)
    }));
    close();
  };
  return <Modal title="Finish this session" close={close}>
    <p className="dialog-intro">Leave yourself one useful sentence for next time. This is optional.</p>
    <label>Where did you leave off?<textarea autoFocus value={checkpoint} onChange={e => setCheckpoint(e.target.value)} placeholder="What changed, what is unclear, or what should you try next?" /></label>
    <div className="dialog-actions"><button className="secondary" onClick={close}>Keep writing</button><button className="primary" onClick={finish}>Finish session</button></div>
  </Modal>;
}

function SessionDetailsDialog({ session, data, update, close }: { session: Session; data: WorkbenchData; update: WbProps["update"]; close: () => void }) {
  const [title, setTitle] = useState(session.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const captures = data.captures.filter(capture => capture.sessionId === session.id);
  const attachments = captures.filter(capture => capture.attachmentId).length;
  const save = () => {
    if (!title.trim()) return;
    updateSession(update, session.id, { title: title.trim(), updatedAt: isoNow() });
    close();
  };
  const remove = () => {
    update(current => removeSession(current, session.id));
    close();
  };
  return <Modal title="Session details" close={close}>
    <label>Session title<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
    <div className="immutable-date"><CalendarDays /><div><span>Session date</span><strong>{fmtDate(session.date)}</strong><small>The date remains unchanged when the session is renamed.</small></div></div>
    {confirmDelete ? <div className="delete-confirmation session-delete-confirmation"><div><strong>Delete this session permanently?</strong><span>This removes its notes, {captures.length} capture{captures.length === 1 ? "" : "s"}, and {attachments} attached file{attachments === 1 ? "" : "s"}. This cannot be undone.</span></div><button className="secondary" onClick={() => setConfirmDelete(false)}>Keep session</button><button className="danger-button" onClick={remove}><Trash2 /> Delete session</button></div> :
      <div className="dialog-actions"><button className="danger-button milestone-delete" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete session</button><button className="secondary" onClick={close}>Cancel</button><button className="primary" disabled={!title.trim()} onClick={save}>Save name</button></div>}
  </Modal>;
}

function Timeline({ data, update }: WbProps) {
  const { projectId } = useParams();
  const project = data.projects.find(p => p.id === projectId);
  const [filter, setFilter] = useState<"all" | "sessions" | "decisions" | "images" | "videos" | "milestones">("all");
  const [query, setQuery] = useState("");
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [editingMilestone, setEditingMilestone] = useState<Milestone | undefined>();
  if (!project) return <MissingProject />;
  type Event = { type: "session" | "decision" | "image" | "video" | "milestone"; date: string; id: string; item: Session | Capture | Milestone };
  const events: Event[] = [
    ...data.sessions.filter(s => s.projectId === project.id).map(item => ({ type: "session" as const, date: item.date, id: item.id, item })),
    ...data.captures.filter(c => c.projectId === project.id && c.kind === "decision").map(item => ({ type: "decision" as const, date: item.createdAt, id: item.id, item })),
    ...data.captures.filter(c => c.projectId === project.id && data.attachments.find(attachment => attachment.id === c.attachmentId)?.mime.startsWith("image/")).map(item => ({ type: "image" as const, date: item.createdAt, id: item.id, item })),
    ...data.captures.filter(c => c.projectId === project.id && data.attachments.find(attachment => attachment.id === c.attachmentId)?.mime.startsWith("video/")).map(item => ({ type: "video" as const, date: item.createdAt, id: item.id, item })),
    ...data.milestones.filter(m => m.projectId === project.id).map(item => ({ type: "milestone" as const, date: item.date, id: item.id, item }))
  ].filter(e => filter === "all" ? !["image", "video", "decision"].includes(e.type) : e.type === filter.slice(0, -1))
    .filter(e => {
      const text = e.type === "session" ? `${(e.item as Session).title} ${plainText((e.item as Session).content)}` : ["image", "video", "decision"].includes(e.type) ? (e.item as Capture).text : `${(e.item as Milestone).title} ${(e.item as Milestone).note}`;
      return (text ?? "").toLowerCase().includes(query.toLowerCase());
    }).sort((a, b) => b.date.localeCompare(a.date));
  return <div className="page timeline-page">
    <ProjectTop project={project} data={data} update={update} />
    <div className="timeline-heading"><div><h2>The story so far</h2><p>Every session, discovery and change in one place.</p></div><button className="secondary" onClick={() => { setEditingMilestone(undefined); setMilestoneOpen(true); }}><Flag /> Add milestone</button></div>
    <div className="timeline-tools"><div className="filter-pills">{(["all", "sessions", "decisions", "images", "videos", "milestones"] as const).map(f => <button key={f} onClick={() => setFilter(f)} className={filter === f ? "active" : ""}>{f === "all" ? "Everything" : f[0].toUpperCase() + f.slice(1)}</button>)}</div><label className="search-field compact"><Search /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search story" /></label></div>
    <div className="timeline-list">{events.map(e => <TimelineItem key={`${e.type}-${e.id}`} event={e} data={data} onEditMilestone={milestone => { setEditingMilestone(milestone); setMilestoneOpen(true); }} />)}</div>
    {!events.length && <Empty icon={<Search />} title="No matching entries" text="Try another filter or search phrase." />}
    {milestoneOpen && <MilestoneDialog project={project} milestone={editingMilestone} update={update} close={() => { setMilestoneOpen(false); setEditingMilestone(undefined); }} />}
  </div>;
}

function TimelineItem({ event, data, onEditMilestone }: { event: { type: string; date: string; item: Session | Capture | Milestone }; data: WorkbenchData; onEditMilestone: (milestone: Milestone) => void }) {
  if (event.type === "milestone") {
    const m = event.item as Milestone;
    return <article className="timeline-entry milestone-entry"><time>{fmtDate(event.date, true)}</time><div className="timeline-dot"><Flag /></div><div><h3>{m.title}</h3>{m.note && <p>{m.note}</p>}<button className="entry-edit" onClick={() => onEditMilestone(m)}>Edit milestone</button></div></article>;
  }
  if (event.type === "image") {
    const c = event.item as Capture;
    const a = data.attachments.find(a => a.id === c.attachmentId);
    const session = data.sessions.find(s => s.id === c.sessionId);
    return <article className="timeline-entry photo-entry"><time>{fmtDate(event.date, true)}</time><div className="timeline-dot" /><div>{a && <LightboxImage src={a.dataUrl} alt={c.text ?? a.name} name={a.name} />}<h3>{c.text || a?.name}</h3><Link to={`/notebook/${c.projectId}`}>{session?.title}</Link></div></article>;
  }
  if (event.type === "decision") {
    const capture = event.item as Capture;
    const session = data.sessions.find(item => item.id === capture.sessionId);
    return <article className="timeline-entry decision-entry"><time>{fmtDate(event.date, true)}</time><div className="timeline-dot"><Bookmark /></div><div><span className="capture-label">Decision</span><h3>{capture.text}</h3><Link to={`/notebook/${capture.projectId}`}>{session?.title}</Link></div></article>;
  }
  if (event.type === "video") {
    const capture = event.item as Capture;
    const attachment = data.attachments.find(item => item.id === capture.attachmentId);
    const session = data.sessions.find(item => item.id === capture.sessionId);
    return <article className="timeline-entry photo-entry video-entry"><time>{fmtDate(event.date, true)}</time><div className="timeline-dot"><Video /></div><div>{attachment && <VideoLightbox attachment={attachment} alt={capture.text || attachment.name} />}<h3>{capture.text || attachment?.name}</h3><Link to={`/notebook/${capture.projectId}`}>{session?.title}</Link></div></article>;
  }
  const s = event.item as Session;
  const captures = data.captures.filter(c => c.sessionId === s.id);
  const photos = captures.filter(c => data.attachments.find(attachment => attachment.id === c.attachmentId)?.mime.startsWith("image/")).slice(0, 2);
  const videos = captures.filter(c => data.attachments.find(attachment => attachment.id === c.attachmentId)?.mime.startsWith("video/")).slice(0, 2);
  const decisions = captures.filter(c => c.kind === "decision");
  return <article className="timeline-entry"><time>{fmtDate(s.date, true)}</time><div className="timeline-dot" /><div>
    <h3>{s.title}</h3><div className="entry-meta">{s.status === "open" ? <span className="open-state">Open session</span> : "Finished session"}</div>
    <p>{plainText(s.content).replace(s.title, "").trim()}</p>
    {!!photos.length && <div className="timeline-photos">{photos.map(c => { const a = data.attachments.find(a => a.id === c.attachmentId); return a && <LightboxImage key={c.id} src={a.dataUrl} alt={c.text || a.name} name={a.name} />; })}</div>}
    {!!videos.length && <div className="timeline-videos">{videos.map(c => { const attachment = data.attachments.find(item => item.id === c.attachmentId); return attachment && <VideoLightbox key={c.id} attachment={attachment} alt={c.text || attachment.name} />; })}</div>}
    {!!decisions.length && <div className="timeline-decisions">{decisions.map(c => <div key={c.id}><Bookmark /><span><strong>Decision</strong> — {c.text}</span></div>)}</div>}
    <footer><span>{captures.filter(c => c.kind === "note").length} notes · {decisions.length} decisions · {photos.length} images · {videos.length} videos · {captures.filter(c => c.kind === "file").length} files</span><Link to={`/notebook/${s.projectId}`}>{s.status === "open" ? "Continue writing →" : "Open session →"}</Link></footer>
  </div></article>;
}

function MilestoneDialog({ project, milestone, update, close }: { project: Project; milestone?: Milestone; update: WbProps["update"]; close: () => void }) {
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [date, setDate] = useState(milestone?.date ?? today());
  const [note, setNote] = useState(milestone?.note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const futureDate = date > today();
  const save = () => {
    if (!title.trim() || futureDate) return;
    update(d => ({ ...d, milestones: milestone
      ? d.milestones.map(item => item.id === milestone.id ? { ...item, title: title.trim(), date, note: note.trim() } : item)
      : [...d.milestones, { id: uid("milestone"), projectId: project.id, title: title.trim(), date, note: note.trim() }]
    }));
    close();
  };
  const remove = () => {
    if (!milestone) return;
    update(d => ({ ...d, milestones: d.milestones.filter(item => item.id !== milestone.id) }));
    close();
  };
  return <Modal title={milestone ? "Edit milestone" : "Add a milestone"} close={close}>
    <div className="milestone-dialog-intro"><span><Flag /></span><div><strong>{project.title}</strong><p>{milestone ? "Update this moment in the notebook’s story." : "Mark a meaningful moment in this notebook’s story."}</p></div></div>
    <label>Milestone title<input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="First working prototype" /></label>
    <label>Date<input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} />{futureDate && <span className="field-error">Milestones cannot be dated in the future.</span>}</label>
    <label>Note <span className="optional">Optional</span><textarea value={note} onChange={e => setNote(e.target.value)} placeholder="What made this moment significant?" /></label>
    {confirmDelete ? <div className="delete-confirmation"><div><strong>Delete this milestone?</strong><span>This removes it from the notebook timeline.</span></div><button className="secondary" onClick={() => setConfirmDelete(false)}>Keep it</button><button className="danger-button" onClick={remove}><Trash2 /> Delete milestone</button></div> :
      <div className="dialog-actions">{milestone && <button className="danger-button milestone-delete" onClick={() => setConfirmDelete(true)}><Trash2 /> Delete</button>}<button className="secondary" onClick={close}>Cancel</button><button className="primary" disabled={!title.trim() || futureDate} onClick={save}>{milestone ? "Save changes" : "Add milestone"}</button></div>}
  </Modal>;
}

function FilesView({ data, update }: WbProps) {
  const { projectId } = useParams();
  const project = data.projects.find(p => p.id === projectId);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  if (!project) return <MissingProject />;
  const projectCaptures = data.captures.filter(capture => capture.projectId === project.id && capture.attachmentId);
  const attachmentCounts = new Map<string, { key: string; label: string; count: number }>();
  for (const capture of projectCaptures) {
    const attachment = data.attachments.find(item => item.id === capture.attachmentId);
    if (!attachment) continue;
    const type = attachmentType(attachment);
    const existing = attachmentCounts.get(type.key);
    attachmentCounts.set(type.key, { ...type, count: (existing?.count ?? 0) + 1 });
  }
  const imageOption = attachmentCounts.get("images");
  const typeOptions = [...attachmentCounts.values()].filter(option => option.key !== "images").sort((a, b) => a.label.localeCompare(b.label));
  const captures = projectCaptures
    .filter(capture => {
      if (kind === "all") return true;
      const attachment = data.attachments.find(item => item.id === capture.attachmentId);
      return attachment ? attachmentType(attachment).key === kind : false;
    })
    .filter(c => {
      const attachment = data.attachments.find(item => item.id === c.attachmentId);
      const session = data.sessions.find(item => item.id === c.sessionId);
      return `${attachment?.name ?? ""} ${c.text ?? ""} ${session?.title ?? ""}`.toLowerCase().includes(query.toLowerCase());
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <div className="page files-page"><ProjectTop project={project} data={data} update={update} /><div className="section-heading"><div><h2>Files & photographs</h2><p>Everything added to this notebook, in one place.</p></div></div>
    <div className="list-toolbar files-toolbar">
      <label className="search-field"><Search /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search filenames, captions and sessions" /></label>
      <label className="capture-filter"><span className="sr-only">Filter attachments by type</span><select value={kind} onChange={event => setKind(event.target.value)}><option value="all">All attachments ({projectCaptures.length})</option>{imageOption && <option value="images">Images ({imageOption.count})</option>}{typeOptions.map(option => <option key={option.key} value={option.key}>{option.label} ({option.count})</option>)}</select><ChevronDown /></label>
    </div>
    {captures.length ? <div className="file-grid">{captures.map(c => {
      const a = data.attachments.find(a => a.id === c.attachmentId); const s = data.sessions.find(s => s.id === c.sessionId); if (!a) return null;
      return <article key={c.id} className="file-card">{a.mime.startsWith("image/") ? <LightboxImage src={a.dataUrl} alt={c.text || a.name} name={a.name} /> : a.mime.startsWith("video/") ? <VideoLightbox attachment={a} alt={c.text || a.name} /> : <div className="file-placeholder"><FileText /></div>}<div><h3>{a.name}</h3><p>{fileSize(a.size)} · {fmtDate(a.createdAt, true)}</p><p>From <Link to={`/notebook/${project.id}`}>{s?.title}</Link></p></div><a className="icon-button" href={a.dataUrl} download={a.name} aria-label={`Download ${a.name}`}><Download /></a></article>;
    })}</div> : <Empty icon={<FolderOpen />} title={query || kind !== "all" ? "No matching attachments" : "No files yet"} text={query || kind !== "all" ? "Try another search or attachment type." : "Photos and small files added to sessions will appear here."} />}
  </div>;
}

function Recent({ data }: WbProps) {
  const sessions = [...data.sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return <div className="page"><PageHeader title="Recent sessions" eyebrow="Across your notebooks" /><div className="simple-list page-list">{sessions.map(s => { const p = data.projects.find(p => p.id === s.projectId); return <Link to={`/notebook/${s.projectId}`} key={s.id}><div className="list-icon"><FileText /></div><div><h2>{s.title}</h2><p>{plainText(s.content).slice(0, 150)}</p><small>{p?.title} · {fmtDate(s.date)}</small></div><span className={s.status === "open" ? "status-pill" : ""}>{s.status === "open" ? "Open" : ""}</span></Link>; })}</div></div>;
}

function AllCaptures({ data }: WbProps) {
  const [query, setQuery] = useState(""); const [kind, setKind] = useState("all");
  const captures = [...data.captures].filter(capture => {
    const attachment = data.attachments.find(item => item.id === capture.attachmentId);
    const category = attachment?.mime.startsWith("image/") ? "image" : attachment?.mime.startsWith("video/") ? "video" : capture.kind;
    return (kind === "all" || category === kind) && `${capture.text ?? ""} ${attachment?.name ?? ""}`.toLowerCase().includes(query.toLowerCase());
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <div className="page"><PageHeader title="All captures" eyebrow="Across your notebooks" /><div className="list-toolbar"><label className="search-field"><Search /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notes, decisions, captions and files" /></label><label className="capture-filter"><span className="sr-only">Filter by capture type</span><select value={kind} onChange={e => setKind(e.target.value)}><option value="all">All types</option><option value="note">Notes</option><option value="decision">Decisions</option><option value="image">Images</option><option value="video">Videos</option><option value="file">Files</option></select><ChevronDown /></label></div><div className="capture-list">{captures.map(c => { const p = data.projects.find(p => p.id === c.projectId); const s = data.sessions.find(s => s.id === c.sessionId); const a = data.attachments.find(a => a.id === c.attachmentId); const isImage = a?.mime.startsWith("image/"); const isVideo = a?.mime.startsWith("video/"); return <Link to={`/notebook/${c.projectId}`} key={c.id} className="capture-row">{isImage && a ? <img src={a.dataUrl} alt="" /> : isVideo && a?.thumbnailUrl ? <img src={a.thumbnailUrl} alt="" /> : <div className={`capture-kind ${isVideo ? "video" : c.kind}`}>{isVideo ? <Video /> : c.kind === "file" ? <File /> : c.kind === "decision" ? <Bookmark /> : <FileText />}</div>}<div><span className="capture-label">{isImage ? "image" : isVideo ? "video" : c.kind}</span><h3>{c.text || a?.name || "Untitled capture"}</h3><p>{p?.title} · {s?.title} · {fmtDate(c.createdAt, true)}</p></div></Link>; })}</div></div>;
}

function CaptureDialog({ data, update, uploadVideo, close }: WbProps & { close: () => void }) {
  const { uploadLimitsMb } = useAuth();
  const open = data.sessions.find(s => s.status === "open");
  const [sessionId, setSessionId] = useState(open?.id ?? "");
  const [kind, setKind] = useState<"note" | "decision" | "photo" | "video" | "file">("note");
  const [text, setText] = useState(""); const [picked, setPicked] = useState<{ name: string; mime: string; size: number; dataUrl: string } | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [error, setError] = useState(""); const [processing, setProcessing] = useState(false);
  const [uploading, setUploading] = useState(false); const [uploadProgress, setUploadProgress] = useState(0); const navigate = useNavigate();
  const session = data.sessions.find(s => s.id === sessionId);
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0]; if (!file) return;
    if (kind === "video") {
      if (file.size > uploadLimitsMb.video * MEGABYTE) setError(`Please choose a video under ${uploadLimitsMb.video} MB.`);
      else { setVideoFile(file); setError(""); }
      input.value = "";
      return;
    }
    const maximumPhotoSourceMb = uploadLimitsMb.photo * 6;
    if (kind === "photo" && file.size > maximumPhotoSourceMb * MEGABYTE) { setError(`Please choose a photo under ${maximumPhotoSourceMb} MB so it can be processed safely.`); input.value = ""; return; }
    if (kind === "file" && file.size > uploadLimitsMb.file * MEGABYTE) { setError(`Please choose a file under ${uploadLimitsMb.file} MB.`); input.value = ""; return; }
    setProcessing(true);
    try {
      if (kind === "photo") {
        const processed = await processPhoto(file, uploadLimitsMb.photo * MEGABYTE);
        if (processed.size > uploadLimitsMb.photo * MEGABYTE) { setError(`This photo could not be compressed under ${uploadLimitsMb.photo} MB. Try a smaller image.`); return; }
        setPicked(processed); setError(""); return;
      }
      const dataUrl = await fileToDataUrl(file);
      setPicked({ name: file.name, mime: file.type || "application/octet-stream", size: file.size, dataUrl });
      setError("");
    } catch {
      setError(kind === "photo" ? "That image could not be processed. Your draft is still here." : "That file could not be read. Your draft is still here.");
    } finally {
      setProcessing(false);
      input.value = "";
    }
  };
  const save = async () => {
    if (!session) { setError("Choose an open session first."); return; }
    if (kind === "video") {
      if (!videoFile) { setError("Choose a video to add."); return; }
      setUploading(true);
      setUploadProgress(0);
      try {
        await uploadVideo(videoFile, session.id, text.trim(), setUploadProgress);
        close();
        navigate(`/notebook/${session.projectId}`);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Video upload failed.");
      } finally {
        setUploading(false);
      }
      return;
    }
    if ((kind === "photo" || kind === "file") && !picked) { setError(`Choose a ${kind} to add.`); return; }
    if ((kind === "note" || kind === "decision") && !text.trim()) return;
    const captureId = uid("capture"), attachmentId = picked ? uid("attachment") : undefined, now = isoNow();
    update(d => ({ ...d,
      captures: [...d.captures, { id: captureId, projectId: session.projectId, sessionId: session.id, kind, text: text.trim(), attachmentId, createdAt: now }],
      attachments: picked ? [...d.attachments, { id: attachmentId!, ...picked, createdAt: now }] : d.attachments,
      sessions: d.sessions.map(s => s.id === session.id ? { ...s, updatedAt: now } : s),
      projects: d.projects.map(p => p.id === session.projectId ? { ...p, updatedAt: now } : p)
    }));
    close(); navigate(`/notebook/${session.projectId}`);
  };
  return <Modal title="Add to session" close={uploading ? () => undefined : close} large>
    {session ? <div className="capture-destination"><Box /><div><span>{data.projects.find(p => p.id === session.projectId)?.title}</span><strong>{session.title}</strong></div><select aria-label="Capture destination" value={sessionId} onChange={e => setSessionId(e.target.value)}>{data.sessions.filter(s => s.status === "open").map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></div> :
      <div className="notice">There is no open session. Start or reopen one from a notebook, then capture into it.</div>}
    <div className="capture-tabs">{(["note", "decision", "photo", "video", "file"] as const).map(k => <button key={k} disabled={uploading} className={kind === k ? "active" : ""} onClick={() => { setKind(k); setPicked(null); setVideoFile(null); setError(""); }}>{k === "note" ? <FileText /> : k === "decision" ? <Bookmark /> : k === "photo" ? <Camera /> : k === "video" ? <Video /> : <File />}<span>{k[0].toUpperCase() + k.slice(1)}</span></button>)}</div>
    {kind === "note" || kind === "decision" ? <label>{kind === "decision" ? "Decision" : "Quick note"}<textarea value={text} onChange={e => setText(e.target.value)} placeholder={kind === "decision" ? "What did you decide, and why?" : "What just happened?"} /></label> :
      <div className="file-picker">
        {kind === "video" ? <div className="picker-placeholder video-picker">{uploading ? <><span className="auth-button-spinner processing-spinner" /><strong>{uploadProgress < 100 ? `Uploading… ${uploadProgress}%` : "Preparing playback video…"}</strong><span>{uploadProgress < 100 ? "Keep this window open" : "Creating a compatible MP4 and thumbnail"}</span></> : videoFile ? <><Video /><strong>{videoFile.name}</strong><span>{fileSize(videoFile.size)}</span></> : <><Video /><strong>Choose or record a video</strong><span>Up to {uploadLimitsMb.video} MB</span></>}</div> :
          picked && picked.mime.startsWith("image/") ? <img src={picked.dataUrl} alt="Preview" /> : <div className="picker-placeholder">{processing ? <><span className="auth-button-spinner processing-spinner" /><strong>Optimizing photo…</strong><span>This may take a moment</span></> : picked ? <><File /><strong>{picked.name}</strong><span>{fileSize(picked.size)}</span></> : <><Upload /><strong>Choose a {kind}</strong><span>{kind === "photo" ? `Optimized automatically up to ${uploadLimitsMb.photo} MB` : `Up to ${uploadLimitsMb.file} MB`}</span></>}</div>}
        {kind === "photo" || kind === "video" ? <div className="media-input-actions">
          <label className={`secondary file-input ${processing || uploading ? "disabled" : ""}`}>{processing ? "Processing…" : uploading ? "Uploading…" : kind === "photo" ? "Take photo" : "Record video"}<input type="file" disabled={processing || uploading} accept={kind === "photo" ? "image/*" : "video/*"} capture="environment" onChange={choose} /></label>
          <label className={`secondary file-input ${processing || uploading ? "disabled" : ""}`}>Choose existing<input type="file" disabled={processing || uploading} accept={kind === "photo" ? "image/*" : "video/*"} onChange={choose} /></label>
        </div> :
          <label className={`secondary file-input ${processing ? "disabled" : ""}`}>{processing ? "Processing…" : picked ? "Choose another" : "Choose file"}<input type="file" disabled={processing} onChange={choose} /></label>}
        <label>{kind === "photo" || kind === "video" ? "Caption" : "Note"} <span className="optional">Optional</span><input disabled={uploading} value={text} onChange={e => setText(e.target.value)} placeholder={kind === "photo" || kind === "video" ? "What does this show?" : "Why is this useful?"} /></label>
      </div>}
    {error && <div className="error-message">{error}</div>}
    <div className="dialog-actions"><button className="secondary" onClick={close} disabled={uploading}>Cancel</button><button className="primary" onClick={() => void save()} disabled={processing || uploading || !session || (kind === "note" || kind === "decision" ? !text.trim() : kind === "video" ? !videoFile : !picked)}>{uploading ? "Uploading video…" : "Save to notebook"}</button></div>
  </Modal>;
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image encoding failed.")), "image/jpeg", quality));
}

async function processPhoto(file: globalThis.File, maximumBytes: number): Promise<{ name: string; mime: string; size: number; dataUrl: string }> {
  const targetBytes = Math.floor(maximumBytes * .96);
  const objectUrl = URL.createObjectURL(file);
  const image = new window.Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = objectUrl;
    });
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) throw new Error("Image has no dimensions.");

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable.");
    let longestEdge = Math.min(2400, Math.max(sourceWidth, sourceHeight));
    let smallest: Blob | undefined;

    while (longestEdge >= 560) {
      const scale = Math.min(1, longestEdge / Math.max(sourceWidth, sourceHeight));
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      for (const quality of [.82, .72, .62, .52, .42]) {
        const blob = await canvasToJpeg(canvas, quality);
        if (!smallest || blob.size < smallest.size) smallest = blob;
        if (blob.size <= targetBytes) {
          return {
            name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
            mime: "image/jpeg",
            size: blob.size,
            dataUrl: await fileToDataUrl(blob)
          };
        }
      }
      longestEdge = Math.floor(longestEdge * .78);
    }

    if (!smallest) throw new Error("Image encoding failed.");
    return {
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mime: "image/jpeg",
      size: smallest.size,
      dataUrl: await fileToDataUrl(smallest)
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function ProjectDialog({ update, close }: WbProps & { close: () => void }) {
  const [title, setTitle] = useState(""); const [description, setDescription] = useState(""); const [link, setLink] = useState("");
  const [icon, setIcon] = useState("box"); const [color, setColor] = useState("#86cecb");
  const navigate = useNavigate();
  const create = () => { if (!title.trim()) return; const id = uid("notebook"), now = isoNow(); update(d => ({ ...d, projects: [...d.projects, { id, title: title.trim(), description: description.trim(), icon, color, links: link.trim() ? [link.trim()] : [], createdAt: now, updatedAt: now, archived: false }] })); close(); navigate(`/notebook/${id}`); };
  return <Modal title="New notebook" close={close} large><p className="dialog-intro">Give the work a name and make it easy to spot.</p><label>Notebook title<input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Desk lamp, revision B" /></label><label>Description <span className="optional">Optional</span><textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="A short note about what you’re making." /></label><NotebookAppearance icon={icon} color={color} setIcon={setIcon} setColor={setColor} /><label>Related link <span className="optional">Optional</span><input type="url" value={link} onChange={e => setLink(e.target.value)} placeholder="https://github.com/…" /></label><div className="dialog-actions"><button className="secondary" onClick={close}>Cancel</button><button className="primary" disabled={!title.trim()} onClick={create}>Create notebook</button></div></Modal>;
}

function NotebookDetailsDialog({ project, update, close }: { project: Project; update: WbProps["update"]; close: () => void }) {
  const [title, setTitle] = useState(project.title);
  const [description, setDescription] = useState(project.description);
  const [link, setLink] = useState(project.links[0] ?? "");
  const [icon, setIcon] = useState(project.icon ?? "box");
  const [color, setColor] = useState(project.color ?? "#86cecb");
  const save = () => {
    if (!title.trim()) return;
    update(d => ({ ...d, projects: d.projects.map(p => p.id === project.id ? {
      ...p, title: title.trim(), description: description.trim(), icon, color,
      links: link.trim() ? [link.trim(), ...p.links.slice(1)] : p.links.slice(1), updatedAt: isoNow()
    } : p) }));
    close();
  };
  return <Modal title="Edit notebook" close={close} large>
    <label>Notebook title<input autoFocus value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label>Description <span className="optional">Optional</span><textarea value={description} onChange={e => setDescription(e.target.value)} /></label>
    <NotebookAppearance icon={icon} color={color} setIcon={setIcon} setColor={setColor} />
    <label>Related link <span className="optional">Optional</span><input type="url" value={link} onChange={e => setLink(e.target.value)} placeholder="https://github.com/…" /></label>
    <div className="dialog-actions"><button className="secondary" onClick={close}>Cancel</button><button className="primary" disabled={!title.trim()} onClick={save}>Save changes</button></div>
  </Modal>;
}

const NOTEBOOK_ICONS = [
  "box", "bookmark", "archive", "cpu", "lightbulb", "layers", "wrench", "hammer",
  "cog", "rocket", "star", "camera", "file", "heart", "home", "music",
  "drill", "circuit-board", "printer", "ruler"
] as const;
const ICON_KEYWORDS: Partial<Record<string, string>> = {
  box: "cube package object 3d", bookmark: "mark save ribbon", archive: "storage drawer",
  cpu: "electronics computer chip software", lightbulb: "idea lamp electricity",
  layers: "stack cad design", wrench: "tool workshop repair", hammer: "tool workshop making",
  cog: "gear mechanical settings", rocket: "launch experiment", star: "favorite milestone",
  camera: "photo image", file: "document notes", heart: "favorite personal",
  home: "house room", music: "audio sound", drill: "tool workshop making",
  "circuit-board": "electronics pcb hardware", printer: "print paper 3d",
  ruler: "measure design cad"
};

function NotebookAppearance({ icon, color, setIcon, setColor }: {
  icon: string; color: string;
  setIcon: (icon: string) => void; setColor: (color: string) => void;
}) {
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const colorButtonRef = useRef<HTMLButtonElement>(null);
  const [colorPickerPosition, setColorPickerPosition] = useState({ top: 0, left: 0 });
  const [iconQuery, setIconQuery] = useState("");
  const normalizedQuery = iconQuery.trim().toLowerCase();
  const matchingIcons: string[] = normalizedQuery
    ? iconNames
      .filter(option => option.includes(normalizedQuery) || ICON_KEYWORDS[option]?.includes(normalizedQuery))
      .sort((a, b) => Number(b.startsWith(normalizedQuery)) - Number(a.startsWith(normalizedQuery)) || a.localeCompare(b))
      .slice(0, 80)
    : [...NOTEBOOK_ICONS];
  useEffect(() => {
    if (!colorPickerOpen) return;
    const position = () => {
      const rect = colorButtonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 240;
      const height = 270;
      const top = rect.bottom + height + 8 <= window.innerHeight ? rect.bottom + 8 : Math.max(8, rect.top - height - 8);
      const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width));
      setColorPickerPosition({ top, left });
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [colorPickerOpen]);
  return <fieldset className="appearance-fieldset">
    <legend>Appearance</legend>
    <div className="appearance-current">
      <div className="appearance-control">
        <span className="field-caption">Icon</span>
        <button type="button" className="current-icon" onClick={() => { setColorPickerOpen(false); setIconPickerOpen(open => !open); }} aria-expanded={iconPickerOpen} aria-label={`Change ${icon} icon`}>
          <span style={{ backgroundColor: color, color: colorInk(color) }}><NotebookGlyph icon={icon} /></span>
          <small>{icon}</small>
        </button>
      </div>
      <div className="appearance-control colour-control">
        <span className="field-caption">Colour</span>
        <button ref={colorButtonRef} type="button" className="current-colour" style={{ backgroundColor: color, color: colorInk(color) }} onClick={() => { setIconPickerOpen(false); setColorPickerOpen(open => !open); }} aria-expanded={colorPickerOpen} aria-label="Choose notebook colour">
          <span>{color.toUpperCase()}</span>
        </button>
        {colorPickerOpen && createPortal(<div className="color-picker-panel" style={colorPickerPosition}>
          <HexColorPicker color={color} onChange={setColor} />
          <div><code>{color.toUpperCase()}</code><button type="button" className="primary" onClick={() => setColorPickerOpen(false)}>Done</button></div>
        </div>, document.body)}
      </div>
    </div>
    {iconPickerOpen && <div className="icon-picker">
      <div className="icon-picker-header">
        <label className="icon-search"><Search /><input autoFocus value={iconQuery} onChange={event => setIconQuery(event.target.value)} placeholder="Search icons" aria-label="Search icons" /></label>
        <button type="button" className="icon-button" onClick={() => setIconPickerOpen(false)} aria-label="Close icon picker"><X /></button>
      </div>
      <div className="icon-picker-meta">{normalizedQuery ? `${matchingIcons.length}${matchingIcons.length === 80 ? "+" : ""} matching icons` : `Search ${iconNames.length.toLocaleString()} Lucide icons`}</div>
      <div className="icon-options">
        {matchingIcons.map(option => <button type="button" key={option} className={icon === option ? "selected" : ""} onClick={() => { setIcon(option); setIconPickerOpen(false); setIconQuery(""); }} aria-label={`${option.replaceAll("-", " ")} icon`} aria-pressed={icon === option}><NotebookGlyph icon={option} /><span>{option.replaceAll("-", " ")}</span></button>)}
        {!matchingIcons.length && <p className="no-icon-results">No icons match “{iconQuery}”.</p>}
      </div>
    </div>}
  </fieldset>;
}

function SettingsPage({ data, setData, importBackup, saveState, saveMessage }: WbProps) {
  const fileRef = useRef<HTMLInputElement>(null); const [message, setMessage] = useState(""); const [importing, setImporting] = useState(false);
  const { username, sessionLifetimeDays, uploadLimitsMb, updateSessionLifetime, updateUploadLimits, logout } = useAuth();
  const [sessionDays, setSessionDays] = useState(String(sessionLifetimeDays));
  const [savingSession, setSavingSession] = useState(false);
  const [uploadLimitValues, setUploadLimitValues] = useState<Record<keyof UploadLimitsMb, string>>(() => ({
    photo: String(uploadLimitsMb.photo),
    file: String(uploadLimitsMb.file),
    video: String(uploadLimitsMb.video),
    backup: String(uploadLimitsMb.backup)
  }));
  const [savingUploadLimits, setSavingUploadLimits] = useState(false);
  useEffect(() => setSessionDays(String(sessionLifetimeDays)), [sessionLifetimeDays]);
  useEffect(() => setUploadLimitValues({
    photo: String(uploadLimitsMb.photo),
    file: String(uploadLimitsMb.file),
    video: String(uploadLimitsMb.video),
    backup: String(uploadLimitsMb.backup)
  }), [uploadLimitsMb]);
  const buildDate = new Date(import.meta.env.VITE_BUILT_AT);
  const builtAt = Number.isNaN(buildDate.getTime()) ? import.meta.env.VITE_BUILT_AT : buildDate.toLocaleString();
  const exportData = async () => {
    try {
      const blob = import.meta.env.DEV
        ? new Blob([JSON.stringify({ app: "workbench", version: 1, savedAt: isoNow(), data }, null, 2)], { type: "application/json" })
        : await fetch("/api/backup", { credentials: "same-origin" }).then(response => {
            if (!response.ok) throw new Error("The server could not generate a backup.");
            return response.blob();
          });
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `workbench-backup-${today()}.${import.meta.env.DEV ? "json" : "zip"}`; a.click(); URL.revokeObjectURL(url);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Backup could not be exported."); }
  };
  const importData = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (/\.zip$/i.test(file.name) || file.type.includes("zip")) {
        if (file.size > uploadLimitsMb.backup * MEGABYTE) throw new Error(`Backup exceeds the ${uploadLimitsMb.backup} MB upload limit.`);
        if (!confirm("Replace all current server data with this Workbench ZIP backup? This cannot be undone.")) return;
        setImporting(true);
        setMessage("Uploading backup…");
        await importBackup(file, progress => setMessage(progress < 100 ? `Uploading backup… ${progress}%` : "Restoring data and preparing video playback…"));
        setMessage("Backup restored successfully.");
        return;
      }
      const parsed = validateEnvelope(JSON.parse(await file.text()));
      const counts = `${parsed.data.projects.length} notebooks and ${parsed.data.sessions.length} sessions`;
      if (confirm(`Replace the current server data with ${counts} from this backup?`)) { setData(parsed.data); setMessage("Backup queued for import."); }
    } catch (e) { setMessage(e instanceof Error ? e.message : "That backup could not be imported."); }
    finally { setImporting(false); event.target.value = ""; }
  };
  const saveSessionLifetime = async () => {
    const days = Number(sessionDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setMessage("Session lifetime must be a whole number between 1 and 365 days.");
      return;
    }
    setSavingSession(true);
    try {
      await updateSessionLifetime(days);
      setSessionDays(String(days));
      setMessage(`Session lifetime updated to ${days} day${days === 1 ? "" : "s"}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Authentication settings could not be saved.");
    } finally {
      setSavingSession(false);
    }
  };
  const saveUploadLimits = async () => {
    const limits = Object.fromEntries(Object.entries(uploadLimitValues).map(([key, value]) => [key, Number(value)])) as unknown as UploadLimitsMb;
    const invalid = (Object.keys(UPLOAD_LIMIT_RANGES_MB) as Array<keyof UploadLimitsMb>).find(key => {
      const range = UPLOAD_LIMIT_RANGES_MB[key];
      return !Number.isInteger(limits[key]) || limits[key] < range.minimum || limits[key] > range.maximum;
    });
    if (invalid) {
      const range = UPLOAD_LIMIT_RANGES_MB[invalid];
      setMessage(`${invalid[0].toUpperCase() + invalid.slice(1)} limit must be a whole number between ${range.minimum} and ${range.maximum} MB.`);
      return;
    }
    setSavingUploadLimits(true);
    try {
      await updateUploadLimits(limits);
      setUploadLimitValues({
        photo: String(limits.photo),
        file: String(limits.file),
        video: String(limits.video),
        backup: String(limits.backup)
      });
      setMessage("Upload limits updated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload limits could not be saved.");
    } finally {
      setSavingUploadLimits(false);
    }
  };
  const uploadLimitsChanged = (Object.keys(uploadLimitValues) as Array<keyof UploadLimitsMb>).some(key => uploadLimitValues[key] !== String(uploadLimitsMb[key]));
  return <div className="page settings-page"><PageHeader title="Settings & About" eyebrow="Workbench" />
    <section className="settings-section software-info"><h2>Software information</h2><dl className="build-details">
      <div><dt>Version</dt><dd>v{import.meta.env.VITE_APP_VERSION}</dd></div>
      <div><dt>Source commit</dt><dd><code title={import.meta.env.VITE_SOURCE_COMMIT}>{import.meta.env.VITE_SOURCE_COMMIT}</code></dd></div>
      <div><dt>Build hash</dt><dd><code title={import.meta.env.VITE_BUILD_HASH}>{import.meta.env.VITE_BUILD_HASH}</code></dd></div>
      <div><dt>Built</dt><dd>{builtAt}</dd></div>
      <div><dt>Data schema</dt><dd>v{import.meta.env.VITE_DATA_SCHEMA_VERSION}</dd></div>
      <div><dt>Persistence</dt><dd><SaveIndicator state={saveState} message={saveMessage} /></dd></div>
    </dl></section>
    <section className="settings-section"><h2>Security</h2>
      <div className="setting-row"><div><h3>Signed in as {username}</h3><p>The server account protects this deployment.</p></div><button className="secondary" onClick={() => void logout()}><LogIn /> Sign out</button></div>
      <div className="setting-row"><div><h3>Session lifetime</h3><p>Stay signed in for this many days. Saving also renews the current session.</p></div>
        <form className="session-duration-control" onSubmit={event => { event.preventDefault(); void saveSessionLifetime(); }}>
          <label><span className="sr-only">Session lifetime in days</span><input type="number" min="1" max="365" step="1" value={sessionDays} onChange={event => setSessionDays(event.target.value)} /><span>days</span></label>
          <button className="secondary" disabled={savingSession || sessionDays === String(sessionLifetimeDays)}>{savingSession ? "Saving…" : "Save"}</button>
        </form>
      </div>
    </section>
    <section className="settings-section"><h2>Upload limits</h2>
      <p className="settings-section-intro">Maximum size for each uploaded item. Limits apply immediately and are stored with the server configuration.</p>
      <form className="upload-limits-form" onSubmit={event => { event.preventDefault(); void saveUploadLimits(); }}>
        {([
          ["photo", "Processed photos", "Photos are resized and compressed before upload."],
          ["file", "Files", "Maximum size for an ordinary attached file."],
          ["video", "Videos", "Maximum size for a recorded or selected video."],
          ["backup", "Backup imports", "Maximum size for an uploaded ZIP backup."]
        ] as const).map(([key, label, description]) => <label className="upload-limit-field" key={key}>
          <span><strong>{label}</strong><small>{description}</small></span>
          <span><input type="number" min={UPLOAD_LIMIT_RANGES_MB[key].minimum} max={UPLOAD_LIMIT_RANGES_MB[key].maximum} step="1" value={uploadLimitValues[key]} onChange={event => setUploadLimitValues(values => ({ ...values, [key]: event.target.value }))} /><em>MB</em></span>
        </label>)}
        <div className="upload-limits-actions"><button className="secondary" disabled={savingUploadLimits || !uploadLimitsChanged}>{savingUploadLimits ? "Saving…" : "Save upload limits"}</button></div>
      </form>
    </section>
    <section className="settings-section"><h2>Backup & transfer</h2><div className="setting-row"><div><h3>Export backup</h3><p>Download a ZIP containing notebook data and every original attachment, including videos.</p></div><button className="secondary" onClick={() => void exportData()}><Download /> Export ZIP</button></div><div className="setting-row"><div><h3>Import backup</h3><p>Restore a complete Workbench ZIP, or import an earlier JSON backup.</p></div><button className="secondary" disabled={importing} onClick={() => fileRef.current?.click()}><Import /> {importing ? "Importing…" : "Import backup"}</button><input ref={fileRef} type="file" accept=".zip,application/zip,.json,application/json" hidden onChange={importData} /></div></section>
    {message && <div className="settings-message">{message}</div>}
  </div>;
}

function LightboxImage({ src, alt, name }: { src: string; alt: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="lightbox-trigger" onClick={() => setOpen(true)} aria-label={`View full image: ${alt}`}><img src={src} alt={alt} /></button>
    {open && <Modal title={alt || name} close={() => setOpen(false)} image>
      <div className="lightbox-view">
        <img src={src} alt={alt} />
        <a className="secondary button-link" href={src} download={name}><Download /> Download image</a>
      </div>
    </Modal>}
  </>;
}

function VideoLightbox({ attachment, alt }: { attachment: WorkbenchData["attachments"][number]; alt: string }) {
  const [open, setOpen] = useState(false);
  const source = attachment.playbackUrl || attachment.dataUrl;
  return <>
    <button type="button" className="lightbox-trigger video-lightbox-trigger" onClick={() => setOpen(true)} aria-label={`Play video: ${alt}`}>
      {attachment.thumbnailUrl ? <img src={attachment.thumbnailUrl} alt="" /> : <span className="video-placeholder"><Video /></span>}
      <span className="video-play"><Video /></span>
    </button>
    {open && <Modal title={alt || attachment.name} close={() => setOpen(false)} image>
      <div className="lightbox-view video-view">
        <video src={source} poster={attachment.thumbnailUrl} controls autoPlay playsInline />
        <a className="secondary button-link" href={attachment.dataUrl} download={attachment.name}><Download /> Download original</a>
      </div>
    </Modal>}
  </>;
}

function Modal({ title, close, children, large = false, image = false }: { title: string; close: () => void; children: ReactNode; large?: boolean; image?: boolean }) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === "Escape" && closeRef.current();
    const scrollY = window.scrollY;
    const previous = {
      position: document.body.style.position,
      top: document.body.style.top,
      width: document.body.style.width,
      overflow: document.body.style.overflow
    };
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = "100%";
    document.body.style.overflow = "hidden";
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      document.body.style.position = previous.position;
      document.body.style.top = previous.top;
      document.body.style.width = previous.width;
      document.body.style.overflow = previous.overflow;
      window.scrollTo(0, scrollY);
    };
  }, []);
  return createPortal(
    <div className={`modal-backdrop ${image ? "lightbox-backdrop" : ""}`} onMouseDown={e => e.target === e.currentTarget && close()}>
      <div className={`modal ${large ? "large" : ""} ${image ? "image-modal" : ""}`} role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header><h2 id="dialog-title">{title}</h2><button className="icon-button" onClick={close} aria-label="Close"><X /></button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><div>{icon}</div><h2>{title}</h2><p>{text}</p>{action}</div>;
}

function MissingProject() {
  return <div className="page"><Empty icon={<BookOpen />} title="Notebook not found" text="It may have been removed or this link is out of date." action={<Link className="primary button-link" to="/">Back to notebooks</Link>} /></div>;
}

function NotFound() {
  return <div className="page"><Empty icon={<Search />} title="Page not found" text="There is no notebook page at this address." action={<Link className="primary button-link" to="/">Back to notebooks</Link>} /></div>;
}
