import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { useTheme } from "../context/ThemeContext.jsx";
import {
  listStudyTabs,
  createStudyTab,
  deleteStudyTab,
  listStudyDocuments,
  uploadStudyDocument,
  getStudyDocumentFile,
  deleteStudyDocument,
  listStudyNotes,
  createStudyNote,
  updateStudyNote,
  deleteStudyNote,
  saveStudyDocumentTextEdits,
} from "../api/study.js";
import DashboardModeSwitch from "./DashboardModeSwitch.jsx";

// Load the PDF editor (pdf.js + pdf-lib) only when the user opens it.
const PdfTextEditor = lazy(() => import("./PdfTextEditor.jsx"));

const CLOCK_THEMES = {
  indigo: {
    label: "Indigo",
    grad: "from-indigo-500 via-purple-500 to-pink-500",
    accent: "#e0e7ff",
    tick: "rgba(255,255,255,0.45)",
    hand: "#ffffff",
    second: "#fbbf24",
  },
  ocean: {
    label: "Ocean",
    grad: "from-sky-500 via-cyan-500 to-blue-600",
    accent: "#e0f2fe",
    tick: "rgba(255,255,255,0.45)",
    hand: "#ffffff",
    second: "#fde047",
  },
  sunset: {
    label: "Sunset",
    grad: "from-orange-400 via-rose-500 to-pink-600",
    accent: "#ffe4e6",
    tick: "rgba(255,255,255,0.45)",
    hand: "#ffffff",
    second: "#fef08a",
  },
  forest: {
    label: "Forest",
    grad: "from-emerald-500 via-teal-500 to-green-600",
    accent: "#d1fae5",
    tick: "rgba(255,255,255,0.45)",
    hand: "#ffffff",
    second: "#fcd34d",
  },
  midnight: {
    label: "Midnight",
    grad: "from-slate-700 via-slate-800 to-black",
    accent: "#e2e8f0",
    tick: "rgba(255,255,255,0.35)",
    hand: "#ffffff",
    second: "#38bdf8",
  },
  candy: {
    label: "Candy",
    grad: "from-fuchsia-400 via-pink-500 to-rose-500",
    accent: "#fae8ff",
    tick: "rgba(255,255,255,0.45)",
    hand: "#ffffff",
    second: "#fef08a",
  },
};

function pad(n) {
  return String(n).padStart(2, "0");
}

function AnalogClock({ now, theme }) {
  const h = now.getHours() % 12;
  const m = now.getMinutes();
  const s = now.getSeconds();

  const hourAngle = h * 30 + m * 0.5;
  const minuteAngle = m * 6 + s * 0.1;
  const secondAngle = s * 6;

  const ticks = [];
  for (let i = 0; i < 60; i++) {
    const angle = (i * 6 * Math.PI) / 180;
    const major = i % 5 === 0;
    const outer = 88;
    const inner = major ? 80 : 84;
    const cx = 100;
    const cy = 100;
    ticks.push(
      <line
        key={i}
        x1={cx + inner * Math.sin(angle)}
        y1={cy - inner * Math.cos(angle)}
        x2={cx + outer * Math.sin(angle)}
        y2={cy - outer * Math.cos(angle)}
        stroke={theme.tick}
        strokeWidth={major ? 2.5 : 1}
        strokeLinecap="round"
      />
    );
  }

  const numbers = [
    { n: 12, x: 100, y: 34 },
    { n: 3, x: 166, y: 106 },
    { n: 6, x: 100, y: 174 },
    { n: 9, x: 34, y: 106 },
  ];

  return (
    <svg viewBox="0 0 200 200" className="w-full h-full" role="img" aria-label="Analog clock">
      <circle cx="100" cy="100" r="94" fill="rgba(0,0,0,0.14)" />
      <circle cx="100" cy="100" r="94" fill="none" stroke={theme.tick} strokeWidth="2" />
      {ticks}
      {numbers.map(({ n, x, y }) => (
        <text
          key={n}
          x={x}
          y={y}
          textAnchor="middle"
          fontSize="13"
          fontWeight="600"
          fill={theme.accent}
        >
          {n}
        </text>
      ))}
      {/* Hour hand */}
      <line
        x1="100"
        y1="112"
        x2="100"
        y2="58"
        stroke={theme.hand}
        strokeWidth="5"
        strokeLinecap="round"
        transform={`rotate(${hourAngle} 100 100)`}
      />
      {/* Minute hand */}
      <line
        x1="100"
        y1="114"
        x2="100"
        y2="36"
        stroke={theme.hand}
        strokeWidth="3.5"
        strokeLinecap="round"
        transform={`rotate(${minuteAngle} 100 100)`}
      />
      {/* Second hand */}
      <line
        x1="100"
        y1="118"
        x2="100"
        y2="30"
        stroke={theme.second}
        strokeWidth="1.5"
        strokeLinecap="round"
        transform={`rotate(${secondAngle} 100 100)`}
      />
      <circle cx="100" cy="100" r="5" fill={theme.second} />
      <circle cx="100" cy="100" r="2" fill="#0b0f19" />
    </svg>
  );
}

function ClockPanel({ onSwitchMode }) {
  const [now, setNow] = useState(new Date());
  const [themeKey, setThemeKey] = useState(() => localStorage.getItem("studyClockTheme") || "indigo");
  const [display, setDisplay] = useState(() => localStorage.getItem("studyClockDisplay") || "both");

  const [minutes, setMinutes] = useState(25);
  const [seconds, setSeconds] = useState(0);
  const [remaining, setRemaining] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const endRef = useRef(null);
  const audioRef = useRef(null);

  const theme = CLOCK_THEMES[themeKey] || CLOCK_THEMES.indigo;

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      toast.error("Full screen is not available in this browser");
    }
  };

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    localStorage.setItem("studyClockTheme", themeKey);
  }, [themeKey]);

  useEffect(() => {
    localStorage.setItem("studyClockDisplay", display);
  }, [display]);

  useEffect(() => {
    if (!running) return undefined;
    endRef.current = Date.now() + remaining * 1000;

    const id = setInterval(() => {
      const left = Math.max(0, Math.round((endRef.current - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        clearInterval(id);
        setRunning(false);
        setFinished(true);
        playAlarm();
        toast.success("⏰ Timer finished! Time for a short break.");
      }
    }, 250);

    return () => clearInterval(id);
    // We intentionally only restart the interval when running toggles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const playAlarm = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioRef.current) audioRef.current = new Ctx();
      const ctx = audioRef.current;
      const beep = (start, freq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
        gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + 0.45);
      };
      beep(0, 880);
      beep(0.5, 1100);
      beep(1.0, 880);
    } catch {
      // Audio not available — ignore
    }
  };

  const totalSeconds = Math.max(0, Number(minutes) * 60 + Number(seconds));
  const setPreset = (mins) => {
    setRunning(false);
    setFinished(false);
    setMinutes(mins);
    setSeconds(0);
    setRemaining(mins * 60);
  };

  const handleMinutesChange = (value) => {
    const v = Math.max(0, Math.min(999, Number(value) || 0));
    setMinutes(v);
    if (!running) {
      setFinished(false);
      setRemaining(v * 60 + (Number(seconds) || 0));
    }
  };

  const handleSecondsChange = (value) => {
    const v = Math.max(0, Math.min(59, Number(value) || 0));
    setSeconds(v);
    if (!running) {
      setFinished(false);
      setRemaining((Number(minutes) || 0) * 60 + v);
    }
  };

  const startTimer = () => {
    if (remaining <= 0) {
      setRemaining(totalSeconds || 60);
      endRef.current = Date.now() + (totalSeconds || 60) * 1000;
    }
    setFinished(false);
    setRunning(true);
  };

  const pauseTimer = () => setRunning(false);

  const resetTimer = () => {
    setRunning(false);
    setFinished(false);
    setRemaining(totalSeconds);
  };

  const timerProgress = useMemo(() => {
    if (totalSeconds <= 0) return 0;
    return Math.min(100, Math.max(0, (remaining / totalSeconds) * 100));
  }, [remaining, totalSeconds]);

  const timeLabel = now.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  const dateLabel = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

  return (
    <div className="space-y-4">
      {/* Mode switch + full screen — lives with the clock */}
      <div className="flex items-center justify-center gap-2 flex-wrap">
        <DashboardModeSwitch
          mode="study"
          onChange={(m) => m === "default" && onSwitchMode?.()}
        />
        <button
          onClick={toggleFullscreen}
          className="btn btn-secondary btn-sm text-xs flex items-center gap-1"
          title={isFullscreen ? "Exit full screen (Esc)" : "Study Mode in full screen (Esc to exit)"}
        >
          {isFullscreen ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
          )}
          {isFullscreen ? "Exit" : "Full screen"}
        </button>
      </div>

      {/* Clock card */}
      <div className={`rounded-2xl bg-gradient-to-br ${theme.grad} p-5 text-white shadow-lg`}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-[10px] uppercase tracking-widest text-white/70">Current time</p>
            <p className="text-[11px] text-white/80">{dateLabel}</p>
          </div>
          <select
            value={display}
            onChange={(e) => setDisplay(e.target.value)}
            className="text-xs rounded-lg bg-white/15 border border-white/25 px-2 py-1 text-white outline-none [&>option]:text-gray-900"
            aria-label="Clock display style"
          >
            <option value="both">Clock + Digital</option>
            <option value="analog">Analog only</option>
            <option value="digital">Digital only</option>
          </select>
        </div>

        {display !== "digital" && (
          <div className="mx-auto w-44 h-44 sm:w-52 sm:h-52 drop-shadow">
            <AnalogClock now={now} theme={theme} />
          </div>
        )}

        {display !== "analog" && (
          <div className="text-center mt-3">
            <p className="font-mono font-bold tabular-nums tracking-tight text-3xl sm:text-4xl">
              {timeLabel}
            </p>
          </div>
        )}

        {/* Theme swatches */}
        <div className="flex items-center justify-center gap-2 mt-4">
          {Object.entries(CLOCK_THEMES).map(([key, t]) => (
            <button
              key={key}
              onClick={() => setThemeKey(key)}
              title={t.label}
              aria-label={`${t.label} clock theme`}
              className={`w-6 h-6 rounded-full bg-gradient-to-br ${t.grad} ring-2 transition-transform hover:scale-110 ${
                themeKey === key ? "ring-white" : "ring-transparent"
              }`}
            />
          ))}
        </div>
      </div>

      {/* Timer card */}
      <div className="card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-accent-light text-accent flex items-center justify-center">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="13" r="8" />
                <path d="M12 9v4l2.5 2.5M9 2h6" strokeLinecap="round" />
              </svg>
            </span>
            <h3 className="text-sm font-bold text-primary">Focus Timer</h3>
          </div>
          {finished && <span className="badge badge-success text-[10px]">Time's up</span>}
        </div>

        {/* Timer display */}
        <div className="text-center">
          <p className={`font-mono font-bold tabular-nums text-4xl ${finished ? "text-success" : "text-primary"}`}>
            {pad(Math.floor(remaining / 60))}:{pad(remaining % 60)}
          </p>
          <div className="mt-2 h-1.5 rounded-full bg-tertiary overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                finished ? "bg-success" : "bg-accent"
              }`}
              style={{ width: `${timerProgress}%` }}
            />
          </div>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap gap-2">
          {[5, 15, 25, 45, 60].map((mins) => (
            <button
              key={mins}
              onClick={() => setPreset(mins)}
              className="px-2.5 py-1 rounded-lg text-xs font-medium bg-tertiary text-secondary hover:bg-accent-light hover:text-accent transition-colors"
            >
              {mins}m
            </button>
          ))}
        </div>

        {/* Custom time */}
        <div className="flex items-center gap-2">
          <label className="flex-1">
            <span className="text-[10px] uppercase tracking-wider text-muted">Minutes</span>
            <input
              type="number"
              min="0"
              max="999"
              value={minutes}
              onChange={(e) => handleMinutesChange(e.target.value)}
              className="input w-full text-center font-mono"
            />
          </label>
          <label className="flex-1">
            <span className="text-[10px] uppercase tracking-wider text-muted">Seconds</span>
            <input
              type="number"
              min="0"
              max="59"
              value={seconds}
              onChange={(e) => handleSecondsChange(e.target.value)}
              className="input w-full text-center font-mono"
            />
          </label>
        </div>

        {/* Controls */}
        <div className="flex gap-2">
          {!running ? (
            <button onClick={startTimer} className="btn btn-primary btn-sm flex-1">
              {remaining > 0 && remaining < totalSeconds ? "Resume" : "Start"}
            </button>
          ) : (
            <button onClick={pauseTimer} className="btn btn-secondary btn-sm flex-1">
              Pause
            </button>
          )}
          <button onClick={resetTimer} className="btn btn-secondary btn-sm">
            Reset
          </button>
        </div>
      </div>
    </div>
  );
}

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function StudyLibrary() {
  const { isDark } = useTheme();
  const [pdfDark, setPdfDark] = useState(() => {
    const saved = localStorage.getItem("studyPdfDark");
    if (saved !== null) return saved === "true";
    return isDark;
  });
  const [tabs, setTabs] = useState([]);
  const [activeTabId, setActiveTabId] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [blobUrl, setBlobUrl] = useState(null);
  const [loadingTabs, setLoadingTabs] = useState(true);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pendingFile, setPendingFile] = useState(null);
  const [pendingTitle, setPendingTitle] = useState("");
  const [addingTab, setAddingTab] = useState(false);
  const [newTabName, setNewTabName] = useState("");
  const [notes, setNotes] = useState([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [noteForm, setNoteForm] = useState(null);
  const [savingNote, setSavingNote] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const blobRef = useRef(null);
  const fileInputRef = useRef(null);

  const activeTab = tabs.find((t) => String(t._id) === String(activeTabId)) || null;

  useEffect(() => {
    localStorage.setItem("studyPdfDark", String(pdfDark));
  }, [pdfDark]);

  const loadTabs = async (preferredId) => {
    setLoadingTabs(true);
    try {
      const data = await listStudyTabs();
      const nextTabs = data.tabs || [];
      setTabs(nextTabs);
      setActiveTabId((prev) => {
        const want = preferredId || prev;
        if (want && nextTabs.some((t) => String(t._id) === String(want))) return want;
        return nextTabs[0]?._id || null;
      });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load study tabs");
    } finally {
      setLoadingTabs(false);
    }
  };

  useEffect(() => {
    loadTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeTabId) {
      setDocuments([]);
      setNotes([]);
      return;
    }
    setSelectedDoc(null);
    setNoteForm(null);
    setLoadingDocs(true);
    setLoadingNotes(true);
    listStudyDocuments(activeTabId)
      .then((data) => setDocuments(data.documents || []))
      .catch((err) => toast.error(err.response?.data?.message || "Failed to load PDFs"))
      .finally(() => setLoadingDocs(false));
    listStudyNotes(activeTabId)
      .then((data) => setNotes(data.notes || []))
      .catch((err) => toast.error(err.response?.data?.message || "Failed to load questions"))
      .finally(() => setLoadingNotes(false));
  }, [activeTabId]);

  // Revoke object URLs to avoid leaks
  const clearBlob = () => {
    if (blobRef.current) {
      URL.revokeObjectURL(blobRef.current);
      blobRef.current = null;
    }
    setBlobUrl(null);
  };

  useEffect(() => () => clearBlob(), []);

  const openDocument = async (doc) => {
    setSelectedDoc(doc);
    setEditingText(false);
    clearBlob();
    setLoadingFile(true);
    try {
      const blob = await getStudyDocumentFile(doc._id);
      const url = URL.createObjectURL(blob);
      blobRef.current = url;
      setBlobUrl(url);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not open this PDF");
      setSelectedDoc(null);
    } finally {
      setLoadingFile(false);
    }
  };

  const closeDocument = () => {
    setSelectedDoc(null);
    setEditingText(false);
    clearBlob();
  };

  const handleSaveTextEdits = async (textEdits) => {
    if (!selectedDoc) return;
    const data = await saveStudyDocumentTextEdits(selectedDoc._id, textEdits);
    const updated = data.document;
    setSelectedDoc(updated);
    setDocuments((prev) =>
      prev.map((d) => (String(d._id) === String(updated._id) ? updated : d))
    );
  };

  const handleTabClick = (id) => {
    if (String(id) === String(activeTabId)) return;
    closeDocument();
    setActiveTabId(id);
  };

  const handleAddTab = async (e) => {
    e.preventDefault();
    const name = newTabName.trim();
    if (!name) return;
    try {
      const data = await createStudyTab(name);
      setNewTabName("");
      setAddingTab(false);
      await loadTabs(data.tab?._id);
      toast.success("Tab added");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to add tab");
    }
  };

  const handleDeleteTab = async (tab) => {
    if (!window.confirm(`Delete "${tab.name}" and all its PDFs?`)) return;
    try {
      await deleteStudyTab(tab._id);
      if (String(selectedDoc?.tab) === String(tab._id)) closeDocument();
      await loadTabs();
      toast.success("Tab deleted");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to delete tab");
    }
  };

  const handleFilePicked = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf") {
      toast.error("Only PDF files are allowed");
      return;
    }
    setPendingFile(file);
    setPendingTitle(file.name.replace(/\.[^/.]+$/, ""));
    e.target.value = "";
  };

  const handleUpload = async () => {
    if (!pendingFile || !activeTabId) return;
    setUploading(true);
    try {
      await uploadStudyDocument(activeTabId, pendingFile, pendingTitle.trim());
      setPendingFile(null);
      setPendingTitle("");
      await Promise.all([
        listStudyDocuments(activeTabId).then((data) => setDocuments(data.documents || [])),
        loadTabs(activeTabId),
      ]);
      toast.success("PDF uploaded");
    } catch (err) {
      toast.error(err.response?.data?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDocument = async (doc) => {
    if (!window.confirm(`Delete "${doc.title}"?`)) return;
    try {
      await deleteStudyDocument(doc._id);
      if (String(selectedDoc?._id) === String(doc._id)) closeDocument();
      setDocuments((prev) => prev.filter((d) => String(d._id) !== String(doc._id)));
      loadTabs(activeTabId);
      toast.success("PDF deleted");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to delete PDF");
    }
  };

  const openAddNote = () => {
    setNoteForm({ id: null, question: "", answer: "" });
  };

  const openEditNote = (note) => {
    setNoteForm({ id: note._id, question: note.question, answer: note.answer });
  };

  const handleSaveNote = async (e) => {
    e?.preventDefault?.();
    if (!noteForm || !activeTabId) return;
    const question = noteForm.question.trim();
    const answer = noteForm.answer.trim();
    if (!question) return toast.error("Question is required");
    if (!answer) return toast.error("Answer is required");

    setSavingNote(true);
    try {
      if (noteForm.id) {
        const data = await updateStudyNote(noteForm.id, question, answer);
        setNotes((prev) =>
          prev.map((n) => (String(n._id) === String(data.note._id) ? data.note : n))
        );
        toast.success("Question updated");
      } else {
        const data = await createStudyNote(activeTabId, question, answer);
        setNotes((prev) => [...prev, data.note]);
        toast.success("Question added");
      }
      setNoteForm(null);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save question");
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (note) => {
    if (!window.confirm("Delete this question and answer?")) return;
    try {
      await deleteStudyNote(note._id);
      setNotes((prev) => prev.filter((n) => String(n._id) !== String(note._id)));
      if (String(noteForm?.id) === String(note._id)) setNoteForm(null);
      toast.success("Question deleted");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to delete question");
    }
  };

  return (
    <div className="card rounded-2xl overflow-hidden h-full flex flex-col">
      {/* Tabs header */}
      <div className="border-b border-color px-3 pt-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-2">
          {loadingTabs ? (
            <div className="skeleton h-8 w-40 rounded-lg" />
          ) : (
            tabs.map((tab) => {
              const isActive = String(tab._id) === String(activeTabId);
              return (
                <div key={tab._id} className="relative group shrink-0">
                  <button
                    onClick={() => handleTabClick(tab._id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                      isActive
                        ? "bg-accent-light text-accent"
                        : "text-secondary hover:bg-tertiary"
                    }`}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <path d="M14 2v6h6" />
                    </svg>
                    {tab.name}
                    {tab.documentCount > 0 && (
                      <span className="text-[10px] opacity-70">({tab.documentCount})</span>
                    )}
                  </button>
                  {tabs.length > 1 && (
                    <button
                      onClick={() => handleDeleteTab(tab)}
                      title="Delete tab"
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-danger text-white items-center justify-center hidden group-hover:flex"
                    >
                      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  )}
                </div>
              );
            })
          )}

          {addingTab ? (
            <form onSubmit={handleAddTab} className="flex items-center gap-1 shrink-0">
              <input
                autoFocus
                value={newTabName}
                onChange={(e) => setNewTabName(e.target.value)}
                placeholder="Tab name"
                className="input h-8 text-xs w-36"
                maxLength={60}
              />
              <button type="submit" className="btn btn-primary btn-sm px-2 py-1 text-xs">
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingTab(false);
                  setNewTabName("");
                }}
                className="btn btn-secondary btn-sm px-2 py-1 text-xs"
              >
                ✕
              </button>
            </form>
          ) : (
            <button
              onClick={() => setAddingTab(true)}
              className="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-dashed border-color text-muted hover:text-accent hover:border-accent transition-colors flex items-center gap-1"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Add tab
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div
        className={`flex-1 min-h-0 p-4 ${
          selectedDoc ? "flex flex-col overflow-hidden" : "overflow-y-auto"
        }`}
      >
        {selectedDoc ? (
          <div
            className={`flex flex-col flex-1 min-h-0 gap-3 ${
              pdfDark ? "dark bg-primary rounded-xl p-3" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-semibold text-primary truncate">{selectedDoc.title}</h3>
                <p className="text-[11px] text-muted truncate">
                  {activeTab?.name}
                  {selectedDoc.originalName ? ` · ${selectedDoc.originalName}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setEditingText((v) => !v)}
                  disabled={loadingFile || !blobUrl}
                  className={`btn btn-sm text-xs flex items-center gap-1 ${
                    editingText ? "btn-primary" : "btn-secondary"
                  }`}
                  title="Edit the text inside this PDF"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
                  </svg>
                  {editingText ? "View PDF" : "Edit text"}
                </button>
                <button
                  onClick={() => setPdfDark((v) => !v)}
                  className="btn btn-secondary btn-sm text-xs flex items-center gap-1"
                  title="Invert PDF colors — useful for white PDFs on a dark screen"
                >
                  {pdfDark ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                    </svg>
                  )}
                  {pdfDark ? "Light PDF" : "Dark PDF"}
                </button>
                {blobUrl && (
                  <a
                    href={blobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary btn-sm text-xs"
                  >
                    Open in new tab
                  </a>
                )}
                <button onClick={closeDocument} className="btn btn-secondary btn-sm text-xs">
                  ← Back
                </button>
              </div>
            </div>

            <div
              className="flex-1 min-h-[55vh] lg:min-h-0 rounded-xl border border-color overflow-hidden"
              style={{ backgroundColor: pdfDark ? "#0b0f19" : "#ffffff" }}
            >
              {loadingFile || !blobUrl ? (
                <div
                  className="h-full min-h-[55vh] lg:min-h-0 flex flex-col items-center justify-center gap-3"
                  style={{ color: pdfDark ? "#94a3b8" : "var(--text-muted)" }}
                >
                  <div className="w-8 h-8 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
                  <p className="text-sm">Loading PDF…</p>
                </div>
              ) : editingText ? (
                <Suspense
                  fallback={
                    <div className="h-full min-h-[55vh] lg:min-h-0 flex flex-col items-center justify-center gap-3 text-muted">
                      <div className="w-8 h-8 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
                      <p className="text-sm">Loading PDF editor…</p>
                    </div>
                  }
                >
                  <PdfTextEditor
                    blobUrl={blobUrl}
                    documentTitle={selectedDoc.title}
                    initialEdits={selectedDoc.textEdits || []}
                    pdfDark={pdfDark}
                    onSave={handleSaveTextEdits}
                  />
                </Suspense>
              ) : (
                <iframe
                  src={blobUrl}
                  title={selectedDoc.title}
                  className="w-full h-full min-h-[55vh] lg:min-h-0"
                  style={{
                    border: "none",
                    colorScheme: pdfDark ? "dark" : "light",
                    filter: pdfDark ? "invert(1) hue-rotate(180deg)" : "none",
                    backgroundColor: pdfDark ? "#0b0f19" : "#ffffff",
                  }}
                />
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Heading + upload */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-primary truncate">
                  {activeTab?.name || "Study Library"}
                </h2>
                <p className="text-xs text-muted">
                  {documents.length} {documents.length === 1 ? "PDF" : "PDFs"} · {notes.length}{" "}
                  {notes.length === 1 ? "question" : "questions"} · stored securely on Cloudinary
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button onClick={openAddNote} className="btn btn-secondary btn-sm">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9.09 9a3 3 0 1 1 4.83 2.39c-.86.64-1.42 1.32-1.42 2.11" />
                    <path d="M12 17h.01M12 3a9 9 0 1 0 9 9" />
                    <path d="M19 3v4M21 5h-4" />
                  </svg>
                  Add Question
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="btn btn-primary btn-sm"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                  </svg>
                  Upload PDF
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={handleFilePicked}
              />
            </div>

            {/* Pending upload form */}
            {pendingFile && (
              <div className="rounded-xl border border-brand-300 dark:border-brand-700 bg-tertiary p-3 flex flex-col sm:flex-row sm:items-end gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] text-muted truncate mb-1">
                    Selected: {pendingFile.name} ({formatSize(pendingFile.size)})
                  </p>
                  <input
                    value={pendingTitle}
                    onChange={(e) => setPendingTitle(e.target.value)}
                    placeholder="PDF title (e.g. Frontend Interview Preparation)"
                    className="input w-full text-sm"
                    maxLength={120}
                  />
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    onClick={handleUpload}
                    disabled={uploading}
                    className="btn btn-primary btn-sm"
                  >
                    {uploading ? "Uploading…" : "Upload"}
                  </button>
                  <button
                    onClick={() => {
                      setPendingFile(null);
                      setPendingTitle("");
                    }}
                    className="btn btn-secondary btn-sm"
                    disabled={uploading}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Documents */}
            {loadingDocs ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="skeleton h-24 rounded-xl" />
                ))}
              </div>
            ) : documents.length === 0 ? (
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-dashed border-color hover:border-accent transition-colors py-14 px-6 flex flex-col items-center gap-3 text-center"
              >
                <span className="w-14 h-14 rounded-2xl bg-accent-light text-accent flex items-center justify-center">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6M9 15h6M12 12v6" strokeLinecap="round" />
                  </svg>
                </span>
                <div>
                  <p className="font-medium text-primary">No PDFs yet</p>
                  <p className="text-xs text-muted mt-1">
                    Upload a PDF to start building “{activeTab?.name || "your study"}” material
                  </p>
                </div>
              </button>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {documents.map((doc) => (
                  <div
                    key={doc._id}
                    className="group rounded-xl border border-color bg-secondary p-3 hover:border-strong hover:shadow-sm transition-all"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        onClick={() => openDocument(doc)}
                        className="w-11 h-11 rounded-lg bg-danger-light text-danger flex items-center justify-center shrink-0"
                        title="Open PDF"
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <path d="M14 2v6h6" />
                        </svg>
                      </button>
                      <div className="flex-1 min-w-0">
                        <button
                          onClick={() => openDocument(doc)}
                          className="text-left font-medium text-primary text-sm truncate w-full hover:text-accent transition-colors"
                          title={doc.title}
                        >
                          {doc.title}
                        </button>
                        <p className="text-[11px] text-muted truncate mt-0.5">
                          {formatSize(doc.size)}
                          {doc.size ? " · " : ""}
                          {new Date(doc.uploadedAt || doc.createdAt).toLocaleDateString()}
                        </p>
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            onClick={() => openDocument(doc)}
                            className="text-[11px] font-medium text-accent hover:text-accent-hover"
                          >
                            View PDF
                          </button>
                          <span className="text-muted">·</span>
                          <button
                            onClick={() => handleDeleteDocument(doc)}
                            className="text-[11px] font-medium text-danger hover:underline"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Questions & Answers */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-primary flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-accent-light text-accent flex items-center justify-center">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9.09 9a3 3 0 1 1 4.83 2.39c-.86.64-1.42 1.32-1.42 2.11" />
                      <path d="M12 17h.01" />
                    </svg>
                  </span>
                  Questions &amp; Answers
                  <span className="badge badge-primary text-[10px]">{notes.length}</span>
                </h3>
                {!noteForm && (
                  <button
                    onClick={openAddNote}
                    className="text-[11px] font-medium text-accent hover:text-accent-hover"
                  >
                    + Add question
                  </button>
                )}
              </div>

              {noteForm && (
                <form
                  onSubmit={handleSaveNote}
                  className="rounded-xl border border-brand-300 dark:border-brand-700 bg-tertiary p-3 space-y-2"
                >
                  <p className="text-xs font-semibold text-primary">
                    {noteForm.id ? "Edit question" : "New question"}
                  </p>
                  <input
                    autoFocus
                    value={noteForm.question}
                    onChange={(e) => setNoteForm((f) => ({ ...f, question: e.target.value }))}
                    placeholder="Question (e.g. What is the difference between let and var?)"
                    className="input w-full text-sm"
                    maxLength={500}
                  />
                  <textarea
                    value={noteForm.answer}
                    onChange={(e) => setNoteForm((f) => ({ ...f, answer: e.target.value }))}
                    placeholder="Answer"
                    rows={4}
                    className="input w-full text-sm resize-y"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setNoteForm(null)}
                      className="btn btn-secondary btn-sm"
                      disabled={savingNote}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={savingNote}>
                      {savingNote
                        ? "Saving…"
                        : noteForm.id
                        ? "Update question"
                        : "Save question"}
                    </button>
                  </div>
                </form>
              )}

              {loadingNotes ? (
                <div className="space-y-2">
                  {[...Array(2)].map((_, i) => (
                    <div key={i} className="skeleton h-20 rounded-xl" />
                  ))}
                </div>
              ) : notes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-color py-6 px-4 text-center">
                  <p className="text-sm text-muted">No questions yet</p>
                  <p className="text-xs text-muted mt-1">
                    Add a question and answer to revise quickly
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {notes.map((note) => (
                    <div
                      key={note._id}
                      className="rounded-xl border border-color bg-secondary p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-primary text-sm whitespace-pre-wrap break-words">
                          {note.question}
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => openEditNote(note)}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted hover:text-accent hover:bg-tertiary transition-colors"
                            title="Edit question"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
                            </svg>
                          </button>
                          <button
                            onClick={() => handleDeleteNote(note)}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted hover:text-danger hover:bg-danger-light transition-colors"
                            title="Delete question"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                            </svg>
                          </button>
                        </div>
                      </div>
                      <p className="text-sm text-secondary mt-2 whitespace-pre-wrap break-words">
                        {note.answer}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StudyMode({ onSwitchMode }) {
  return (
    <div className="animate-fade-in lg:h-full">
      <div className="grid grid-cols-1 lg:grid-cols-[350px_1fr] gap-4 lg:h-full lg:min-h-0">
        <div className="lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          <ClockPanel onSwitchMode={onSwitchMode} />
        </div>
        <div className="lg:min-h-0">
          <StudyLibrary />
        </div>
      </div>
    </div>
  );
}
