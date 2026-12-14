import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import * as pdfjsLib from "pdfjs-dist/build/pdf.mjs";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const SCALE = 1.5;

const keyFor = (page, index) => `${page}:${index}`;

function PdfPage({ pdfDoc, meta, editsMap, editing, onStartEdit, onCommitEdit, onCancelEdit, onChangeEdit, pdfDark }) {
  const canvasRef = useRef(null);
  const [size, setSize] = useState({ width: meta.width * SCALE, height: meta.height * SCALE });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const page = await pdfDoc.getPage(meta.pageNumber);
      const viewport = page.getViewport({ scale: SCALE });
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      if (!cancelled) setSize({ width: viewport.width, height: viewport.height });
    })().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, meta.pageNumber]);

  return (
    <div className="mx-auto" style={{ width: size.width }}>
      <div
        className="relative bg-white shadow-md"
        style={{
          width: size.width,
          height: size.height,
          filter: pdfDark ? "invert(1) hue-rotate(180deg)" : "none",
        }}
      >
        <canvas ref={canvasRef} className="block" />

        {meta.items.map((item) => {
          const itemKey = keyFor(meta.pageNumber, item.index);
          const edit = editsMap.get(itemKey);
          const isEditing =
            editing && editing.page === meta.pageNumber && editing.item.index === item.index;

          const box = {
            left: `${item.x * SCALE}px`,
            top: `${item.y * SCALE}px`,
            width: `${Math.max(item.width * SCALE, 6)}px`,
            height: `${Math.max(item.height * SCALE, 10)}px`,
            fontSize: `${Math.max(item.height * SCALE * 0.95, 6)}px`,
            lineHeight: `${Math.max(item.height * SCALE, 10)}px`,
            fontFamily: "Arial, Helvetica, sans-serif",
            whiteSpace: "nowrap",
            overflow: "visible",
          };

          if (isEditing) {
            return (
              <input
                key={itemKey}
                autoFocus
                value={editing.value}
                onChange={(e) => onChangeEdit(e.target.value)}
                onBlur={onCommitEdit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onCommitEdit();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onCancelEdit();
                  }
                }}
                className="absolute z-30 outline-none"
                style={{
                  ...box,
                  width: `${Math.max(item.width * SCALE, 140)}px`,
                  background: "#ffffff",
                  color: "#000000",
                  border: "1.5px solid #4f46e5",
                  padding: "0 1px",
                }}
              />
            );
          }

          return (
            <span
              key={itemKey}
              role="button"
              tabIndex={0}
              onClick={() => onStartEdit(meta.pageNumber, item)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onStartEdit(meta.pageNumber, item);
              }}
              className={`absolute z-10 cursor-text ${
                edit
                  ? "bg-white text-black"
                  : "text-transparent hover:bg-yellow-200/40 hover:outline hover:outline-1 hover:outline-yellow-500"
              }`}
              style={box}
              title={edit ? `Original: ${item.text}` : item.text}
            >
              {edit ? edit.newText : "\u00A0"}
            </span>
          );
        })}
      </div>
      <p className="text-center text-[10px] text-muted mt-1">Page {meta.pageNumber}</p>
    </div>
  );
}

export default function PdfTextEditor({ blobUrl, documentTitle, initialEdits, pdfDark, onSave }) {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pages, setPages] = useState([]);
  const [edits, setEdits] = useState(() => (Array.isArray(initialEdits) ? initialEdits : []));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask = null;

    setLoading(true);
    setError("");
    setPdfDoc(null);
    setPages([]);

    (async () => {
      try {
        loadingTask = pdfjsLib.getDocument({ url: blobUrl });
        const doc = await loadingTask.promise;
        if (cancelled) {
          doc.destroy();
          return;
        }

        const meta = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const vp1 = page.getViewport({ scale: 1 });
          const text = await page.getTextContent();
          const items = [];

          text.items.forEach((item, idx) => {
            if (!item.transform || typeof item.str !== "string" || !item.str.trim()) return;
            const tx = pdfjsLib.Util.transform(vp1.transform, item.transform);
            const fontHeight = Math.hypot(tx[2], tx[3]) || 10;
            items.push({
              index: idx,
              text: item.str,
              x: tx[4],
              y: tx[5] - fontHeight,
              width: Math.max(item.width || 0, 2),
              height: fontHeight,
            });
          });

          meta.push({ pageNumber: i, width: vp1.width, height: vp1.height, items });
        }

        if (cancelled) {
          doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setPages(meta);
      } catch (e) {
        if (!cancelled) setError(e?.message || "Could not load this PDF for editing");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      try {
        loadingTask?.destroy?.();
      } catch {
        // ignore
      }
    };
  }, [blobUrl]);

  const editsMap = useMemo(() => {
    const map = new Map();
    edits.forEach((e) => map.set(keyFor(e.page, e.itemIndex), e));
    return map;
  }, [edits]);

  const startEdit = (pageNumber, item) => {
    const existing = editsMap.get(keyFor(pageNumber, item.index));
    setEditing({
      page: pageNumber,
      item,
      value: existing ? existing.newText : item.text,
    });
  };

  const commitEdit = () => {
    if (!editing) return;
    const { page, item, value } = editing;
    const itemKey = keyFor(page, item.index);

    setEdits((prev) => {
      const others = prev.filter((e) => keyFor(e.page, e.itemIndex) !== itemKey);
      if (value === item.text) return others;
      return [
        ...others,
        {
          page,
          itemIndex: item.index,
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
          fontSize: item.height,
          originalText: item.text,
          newText: value,
        },
      ];
    });
    setEditing(null);
  };

  const cancelEdit = () => setEditing(null);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(edits);
      toast.success("Text edits saved");
    } catch (e) {
      toast.error(e?.response?.data?.message || "Could not save text edits");
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async () => {
    if (edits.length === 0) {
      toast("Click some text and edit it first");
      return;
    }
    setDownloading(true);
    try {
      const bytes = await fetch(blobUrl).then((r) => r.arrayBuffer());
      const outDoc = await PDFDocument.load(bytes);
      const font = await outDoc.embedFont(StandardFonts.Helvetica);
      const outPages = outDoc.getPages();

      for (const edit of edits) {
        const page = outPages[edit.page - 1];
        if (!page) continue;
        const { height: ph } = page.getSize();
        const drawY = ph - edit.y - edit.height;
        const size = Math.max(4, edit.height * 0.9);

        // Cover the original text with a white rectangle
        page.drawRectangle({
          x: edit.x - 1,
          y: drawY - edit.height * 0.18,
          width: Math.max(edit.width + 2, 2),
          height: edit.height * 1.25,
          color: rgb(1, 1, 1),
        });

        if (edit.newText) {
          page.drawText(String(edit.newText).replace(/\s+/g, " "), {
            x: edit.x,
            y: drawY + edit.height * 0.14,
            size,
            font,
            color: rgb(0, 0, 0),
          });
        }
      }

      const out = await outDoc.save();
      const blob = new Blob([out], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(documentTitle || "study-document").replace(/[\\/:*?"<>|]+/g, "_")}-edited.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      toast.success("Edited PDF downloaded");
    } catch (e) {
      toast.error("Could not export the edited PDF");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="h-full flex flex-col" style={{ backgroundColor: pdfDark ? "#0b0f19" : "#e2e8f0" }}>
      {/* Toolbar */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-color">
        <p className="text-[11px] text-muted truncate">
          {loading
            ? "Loading text layer…"
            : `${edits.length} edit${edits.length === 1 ? "" : "s"} · click any text to edit`}
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading || loading || edits.length === 0}
            className="btn btn-secondary btn-sm text-xs"
          >
            {downloading ? "Exporting…" : "Download edited PDF"}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="btn btn-primary btn-sm text-xs"
          >
            {saving ? "Saving…" : "Save edits"}
          </button>
        </div>
      </div>

      {/* Pages */}
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-4">
        {loading && (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-muted py-16">
            <div className="w-8 h-8 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
            <p className="text-sm">Preparing editor…</p>
          </div>
        )}

        {!loading && error && (
          <div className="text-center py-16">
            <p className="text-sm text-danger">{error}</p>
            <p className="text-xs text-muted mt-1">This PDF may be scanned or protected.</p>
          </div>
        )}

        {!loading &&
          !error &&
          pdfDoc &&
          pages.map((meta) => (
            <PdfPage
              key={meta.pageNumber}
              pdfDoc={pdfDoc}
              meta={meta}
              editsMap={editsMap}
              editing={editing}
              onStartEdit={startEdit}
              onCommitEdit={commitEdit}
              onCancelEdit={cancelEdit}
              onChangeEdit={(value) => setEditing((prev) => (prev ? { ...prev, value } : prev))}
              pdfDark={pdfDark}
            />
          ))}

        {!loading && !error && pages.length === 0 && (
          <p className="text-center text-sm text-muted py-16">No editable text found in this PDF.</p>
        )}
      </div>
    </div>
  );
}
