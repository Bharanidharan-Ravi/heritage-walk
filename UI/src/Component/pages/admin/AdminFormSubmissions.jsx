import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { useAdminAuth } from "../../Admin/AuthContext";
import { adminApi } from "../../Admin/adminApi";
import { adminConfig } from "../../Config/admin.config";
import { adminUi } from "../../Config/adminUi.config";
import { qk } from "../../../queryKeys";
import {
  buildColumnCatalogue,
  distinctColumnValues,
  flattenFormData,
  matchesFilter,
  orderedFormDataKeys,
  prettifyKey,
  readColumn,
} from "../../Admin/submissionsUtil";

// formData keys are whatever the form builder saved, so look the
// registration type up case-insensitively.
const getRegistrationType = (formData = {}) => {
  const key = Object.keys(formData).find((k) => k.toLowerCase() === "registrationtype");
  return key ? formData[key] : "";
};

const shortId = (id = "") => String(id).slice(0, 8).toUpperCase();

// Export filename stamp: 2026-12-28_14-05
const stamp = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
};

// Turn the filtered rows into a 2D matrix [[header], [row], [row], ...]
// — shared by the Excel and PDF exports so both have the same shape.
function buildExportMatrix(rows, columns) {
  const header = columns.map((c) => c.label);
  const body = rows.map((s) =>
    columns.map((c) => {
      const v = readColumn(s, c.key);
      if (v == null) return "";
      if (c.date && v) {
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
      }
      return typeof v === "object" ? JSON.stringify(v) : String(v);
    })
  );
  return { header, body };
}

function exportToExcel(rows, columns, filenameBase) {
  const { header, body } = buildExportMatrix(rows, columns);
  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  // Reasonable column widths — 8 chars minimum, 40 max.
  ws["!cols"] = header.map((h, i) => {
    const maxLen = Math.max(
      h.length,
      ...body.map((r) => String(r[i] ?? "").length)
    );
    return { wch: Math.min(40, Math.max(8, maxLen + 2)) };
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Submissions");
  XLSX.writeFile(wb, `${filenameBase}_${stamp()}.xlsx`);
}

function exportToPdf(rows, columns, filenameBase) {
  const { header, body } = buildExportMatrix(rows, columns);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  doc.setFontSize(14);
  doc.text("Submissions", 40, 36);
  doc.setFontSize(10);
  doc.text(`${rows.length} rows · exported ${new Date().toLocaleString()}`, 40, 52);
  autoTable(doc, {
    startY: 64,
    head: [header],
    body,
    styles: { fontSize: 7, cellPadding: 3, overflow: "linebreak" },
    headStyles: { fillColor: [26, 32, 44], textColor: [244, 241, 234] },
    alternateRowStyles: { fillColor: [245, 240, 230] },
    margin: { left: 24, right: 24 },
  });
  doc.save(`${filenameBase}_${stamp()}.pdf`);
}

export default function AdminFormSubmissions() {
  const { id } = useParams();
  const { token } = useAdminAuth();
  const { theme, submissions: copy } = adminConfig;
  const { text, control, pad } = adminUi;

  const [statusFilter, setStatusFilter] = useState("All");
  const [regTypeFilter, setRegTypeFilter] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState(copy.sortOptions[0].value);
  const [selected, setSelected] = useState(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [conditions, setConditions] = useState([]);

  const {
    data: submissions = [],
    isLoading: loading,
    error: queryError,
  } = useQuery({
    queryKey: qk.formSubmissions(id),
    queryFn: () => adminApi.listSubmissions(token, id),
    staleTime: Infinity,
    enabled: !!token && !!id,
  });
  const error = queryError?.message || (queryError ? "Could not load submissions." : "");

  const statusMeta = (status) =>
    copy.statusFilters.find((f) => f.value === status) || { label: status, color: theme.textColor };

  const counts = useMemo(() => {
    const c = { All: submissions.length };
    for (const s of submissions) c[s.status] = (c[s.status] || 0) + 1;
    return c;
  }, [submissions]);

  const registrationTypes = useMemo(
    () => [...new Set(submissions.map((s) => getRegistrationType(s.formData)).filter(Boolean))].sort(),
    [submissions]
  );

  // Catalogue of every column we can filter/export on — envelope first,
  // then formData in the admin-config preferred order.
  const columnCatalogue = useMemo(
    () => buildColumnCatalogue(submissions, copy.envelopeColumns, copy.preferredFieldOrder),
    [submissions, copy.envelopeColumns, copy.preferredFieldOrder]
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = submissions.filter((s) => {
      if (statusFilter !== "All" && s.status !== statusFilter) return false;
      if (regTypeFilter && getRegistrationType(s.formData) !== regTypeFilter) return false;
      if (!matchesFilter(s, conditions)) return false;
      if (!term) return true;
      const haystack = [s.id, s.submitterName, s.submitterEmail, ...Object.values(flattenFormData(s.formData))]
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });

    const { field, dir } = copy.sortOptions.find((o) => o.value === sortBy) || copy.sortOptions[0];
    const sign = dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      if (field === "createdAt") return sign * (new Date(a.createdAt) - new Date(b.createdAt));
      if (field === "amountPaid") return sign * (Number(a.amountPaid) - Number(b.amountPaid));
      return sign * String(a[field] || "").localeCompare(String(b[field] || ""), undefined, { sensitivity: "base" });
    });
  }, [submissions, statusFilter, regTypeFilter, search, sortBy, copy.sortOptions, conditions]);

  const activeConditionCount = conditions.filter((c) => c.column && c.op).length;

  return (
    <div>
      <Link to="/admin/forms" className={control.btnLink} style={{ color: theme.accentColor }}>
        ← Back to forms
      </Link>
      <h1 className={`${text.header} mt-1.5 mb-3`}>{copy.title}</h1>

      {error && <p className={`${text.body} mb-2`} style={{ color: theme.dangerColor }}>{error}</p>}

      {/* Status filter cards */}
      <div className={`grid grid-cols-3 sm:grid-cols-6 ${adminUi.gap.sm} mb-3`}>
        {copy.statusFilters.map((f) => {
          const active = statusFilter === f.value;
          return (
            <button
              key={f.value}
              type="button"
              onClick={() => setStatusFilter(f.value)}
              className={`${pad.panel} ${adminUi.radius.card} border text-left transition-colors`}
              style={{
                backgroundColor: active ? "rgba(193,157,96,0.12)" : theme.cardBackground,
                borderColor: active ? f.color : theme.borderColor,
              }}
            >
              <p className={text.micro} style={{ color: f.color }}>{f.label}</p>
              <p className={text.subheader}>{counts[f.value] || 0}</p>
            </button>
          );
        })}
      </div>

      {/* Secondary filters */}
      <div className={`flex flex-col sm:flex-row flex-wrap ${adminUi.gap.sm} mb-3`}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={copy.searchPlaceholder}
          className={control.input}
        />
        <select
          value={regTypeFilter}
          onChange={(e) => setRegTypeFilter(e.target.value)}
          className={`${control.input} sm:w-56`}
          style={{ backgroundColor: theme.cardBackground }}
        >
          <option value="">{copy.allRegistrationTypes}</option>
          {registrationTypes.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className={`${control.input} sm:w-48`}
          style={{ backgroundColor: theme.cardBackground }}
          aria-label="Order by"
        >
          {copy.sortOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setFilterOpen(true)}
          className={control.btnGhost}
          style={{ borderColor: theme.borderColor, color: theme.accentColor }}
        >
          {copy.filterLabel}
          {activeConditionCount > 0 && (
            <span
              className={`${control.pill} ml-1.5`}
              style={{ color: theme.pageBackground, backgroundColor: theme.accentColor }}
            >
              {activeConditionCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => exportToExcel(filtered, columnCatalogue, copy.exportFileBase)}
          disabled={filtered.length === 0}
          className={control.btnGhost}
          style={{ borderColor: theme.borderColor, color: theme.successColor }}
        >
          {copy.exportExcelLabel}
        </button>
        <button
          type="button"
          onClick={() => exportToPdf(filtered, columnCatalogue, copy.exportFileBase)}
          disabled={filtered.length === 0}
          className={control.btnGhost}
          style={{ borderColor: theme.borderColor, color: theme.dangerColor }}
        >
          {copy.exportPdfLabel}
        </button>
      </div>

      {loading ? (
        <p className={`${text.body} opacity-60`}>Loading…</p>
      ) : submissions.length === 0 ? (
        <p className={`${text.body} opacity-60`}>No submissions yet.</p>
      ) : filtered.length === 0 ? (
        <p className={`${text.body} opacity-60`}>{copy.emptyFiltered}</p>
      ) : (
        <>
          <p className={`${text.micro} opacity-60 mb-2`}>
            {copy.countLabel
              .replace("{shown}", filtered.length)
              .replace("{total}", submissions.length)}
          </p>
          <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 ${adminUi.gap.sm}`}>
            {filtered.map((s) => (
              <SubmissionCard
                key={s.id}
                submission={s}
                meta={statusMeta(s.status)}
                regType={getRegistrationType(s.formData)}
                conditions={conditions}
                columnCatalogue={columnCatalogue}
                maxChips={copy.maxCardChips}
                onOpen={() => setSelected(s)}
              />
            ))}
          </div>
        </>
      )}

      {selected && (
        <SubmissionDetailModal
          submission={selected}
          meta={statusMeta(selected.status)}
          onClose={() => setSelected(null)}
        />
      )}

      {filterOpen && (
        <FilterModal
          columns={columnCatalogue}
          submissions={submissions}
          operators={copy.filterOperators}
          conditions={conditions}
          setConditions={setConditions}
          onClose={() => setFilterOpen(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------- card ---------

function SubmissionCard({ submission: s, meta, regType, conditions, columnCatalogue, maxChips, onOpen }) {
  const { theme } = adminConfig;
  const { text, control, pad } = adminUi;
  const [showAllChips, setShowAllChips] = useState(false);

  const activeChips = conditions
    .filter((c) => c.column && c.op)
    .map((c) => ({
      label: columnCatalogue.find((col) => col.key === c.column)?.label || prettifyKey(c.column),
      value: readColumn(s, c.column),
    }))
    .filter((chip) => chip.value !== "" && chip.value != null);

  const cap = maxChips ?? 4;
  const visibleChips = showAllChips ? activeChips : activeChips.slice(0, cap);
  const hiddenCount = activeChips.length - visibleChips.length;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`${pad.card} ${adminUi.radius.card} border text-left hover:brightness-110 transition`}
      style={{ backgroundColor: theme.cardBackground, borderColor: theme.borderColor }}
    >
      <div className="flex justify-between items-center mb-1">
        <span className={`${text.micro} opacity-50`} title={s.id}>#{shortId(s.id)}</span>
        <span
          className={control.pill}
          style={{ color: meta.color, backgroundColor: `${meta.color}1A` }}
        >
          {meta.label}
        </span>
      </div>
      <p className={`${text.bodyHeader} truncate`}>{s.submitterName || "—"}</p>
      <div className="flex justify-between items-center mt-1">
        <span className={`${text.body} opacity-60`}>{regType || "—"}</span>
        <span className={text.bodyHeader}>
          {s.amountPaid} {s.currency}
        </span>
      </div>
      {activeChips.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t" style={{ borderColor: theme.borderColor }}>
          {visibleChips.map((chip, i) => (
            <span
              key={i}
              className={`${text.micro} px-1.5 py-0.5 rounded-md`}
              style={{ backgroundColor: "rgba(193,157,96,0.12)", color: theme.accentColor }}
            >
              {chip.label}: {String(chip.value)}
            </span>
          ))}
          {(hiddenCount > 0 || showAllChips) && activeChips.length > cap && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                setShowAllChips((v) => !v);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowAllChips((v) => !v);
                }
              }}
              className={`${text.micro} px-1.5 py-0.5 rounded-md cursor-pointer`}
              style={{ backgroundColor: "rgba(193,157,96,0.2)", color: theme.accentColor }}
            >
              {showAllChips ? "Show less" : `+${hiddenCount} more`}
            </span>
          )}
        </div>
      )}
    </button>
  );
}

// -------------------------------------------------------- detail modal ----

function SubmissionDetailModal({ submission: s, meta, onClose }) {
  const { theme, submissions: copy } = adminConfig;
  const { text, control, pad } = adminUi;

  // Render EVERY form field in the same order as the catalogue. That is
  // what fixes the "each submission has a different order" problem —
  // ordering is a property of the catalogue, not of Object.keys().
  const flat = useMemo(() => flattenFormData(s.formData), [s.formData]);
  const fieldKeys = useMemo(
    () => orderedFormDataKeys([s], copy.preferredFieldOrder),
    [s, copy.preferredFieldOrder]
  );

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 px-4" onClick={onClose}>
      <div
        className={`${pad.card} ${adminUi.radius.card} border w-full max-w-3xl max-h-[85vh] overflow-y-auto`}
        style={{ backgroundColor: theme.cardBackground, borderColor: theme.borderColor, color: theme.textColor }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: who paid what, status */}
        <div className="flex justify-between items-start mb-3">
          <div>
            <p className={`${text.micro} opacity-50`}>{copy.detailTitle} · #{shortId(s.id)}</p>
            <p className={text.subheader}>{s.submitterName || "—"}</p>
            <p className={`${text.body} opacity-60`}>{s.submitterEmail || "—"}</p>
          </div>
          <div className="text-right">
            <p className={text.bodyHeader}>{s.amountPaid} {s.currency}</p>
            <span className={control.pill} style={{ color: meta.color, backgroundColor: `${meta.color}1A` }}>
              {meta.label}
            </span>
          </div>
        </div>

        {/* Error log: only for Failed / Expired / PendingPayment rows, and
            only fetched when the admin clicks "View payment log" — keeps
            the list response light and avoids an extra DB hit per card. */}
        {["Failed", "Expired", "PendingPayment"].includes(s.status) && (
          <PaymentErrorLog submissionId={s.id} />
        )}

        {/* Form-data table: one column per field, rendered as a two-column
            label/value table so every submission reads in the same order. */}
        <div className="border rounded-md overflow-hidden" style={{ borderColor: theme.borderColor }}>
          <table className="w-full text-[12px] border-collapse">
            <tbody>
              {fieldKeys.map((k, i) => {
                const value = flat[k];
                const display =
                  value == null || value === ""
                    ? "—"
                    : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value);
                return (
                  <tr
                    key={k}
                    style={{
                      backgroundColor: i % 2 === 0 ? "rgba(255,255,255,0.02)" : "transparent",
                      borderBottom: `1px solid ${theme.borderColor}`,
                    }}
                  >
                    <td
                      className={`${text.micro} px-2.5 py-1.5 align-top w-1/3`}
                      style={{ color: theme.accentColor }}
                    >
                      {prettifyKey(k)}
                    </td>
                    <td className="px-2.5 py-1.5 align-top break-words">{display}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex justify-between items-center mt-3">
          <p className={`${text.micro} tracking-normal normal-case opacity-40`} title={s.id}>
            {new Date(s.createdAt).toLocaleString()} · {s.id}
          </p>
          <button
            type="button"
            onClick={onClose}
            className={control.btnGhost}
            style={{ borderColor: theme.borderColor, color: theme.accentColor }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------- error log --------

function PaymentErrorLog({ submissionId }) {
  const { theme } = adminConfig;
  const { text, control } = adminUi;
  const { token } = useAdminAuth();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(null);

  // Lazy query: `enabled: open` so the fetch only fires on the first click,
  // and React Query caches it so re-opening the modal is free.
  const { data: events = [], isFetching, error } = useQuery({
    queryKey: qk.submissionPaymentEvents(submissionId),
    queryFn: () => adminApi.getSubmissionPaymentEvents(token, submissionId),
    enabled: open && !!token,
    staleTime: 60_000,
  });

  if (!open) {
    return (
      <div className="mb-3">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={control.btnGhost}
          style={{ borderColor: `${theme.dangerColor}66`, color: theme.dangerColor }}
        >
          View payment log
        </button>
      </div>
    );
  }

  if (isFetching) {
    return <p className={`${text.body} opacity-60 mb-3`}>Loading payment log…</p>;
  }
  if (error) {
    return (
      <p className={`${text.body} mb-3`} style={{ color: theme.dangerColor }}>
        Could not load payment log: {error.message}
      </p>
    );
  }
  if (events.length === 0) {
    return <p className={`${text.body} opacity-60 mb-3`}>No gateway events recorded for this submission.</p>;
  }

  // Take the first non-empty outcome as the headline — that's usually the
  // gateway's own reason ("payment_failed", "order_expired", etc.).
  const headline = events.map((e) => e.outcome).find(Boolean) || "Payment did not complete";

  return (
    <div
      className="border rounded-md overflow-hidden mb-3"
      style={{ borderColor: `${theme.dangerColor}66`, backgroundColor: `${theme.dangerColor}0F` }}
    >
      <div className="px-3 py-2" style={{ borderBottom: `1px solid ${theme.dangerColor}33` }}>
        <p className={text.micro} style={{ color: theme.dangerColor }}>Payment error log</p>
        <p className={text.bodyHeader} style={{ color: theme.dangerColor }}>{headline}</p>
      </div>
      <table className="w-full text-[12px] border-collapse">
        <thead>
          <tr style={{ backgroundColor: "rgba(0,0,0,0.15)" }}>
            <th className={`${text.micro} text-left px-2.5 py-1.5`} style={{ color: theme.accentColor }}>When</th>
            <th className={`${text.micro} text-left px-2.5 py-1.5`} style={{ color: theme.accentColor }}>Event</th>
            <th className={`${text.micro} text-left px-2.5 py-1.5`} style={{ color: theme.accentColor }}>Outcome</th>
            <th className={`${text.micro} text-left px-2.5 py-1.5`} style={{ color: theme.accentColor }}>Raw</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e, i) => (
            <Fragment key={i}>
              <tr
                style={{
                  borderBottom: `1px solid ${theme.borderColor}`,
                  backgroundColor: i % 2 === 0 ? "rgba(255,255,255,0.02)" : "transparent",
                }}
              >
                <td className="px-2.5 py-1.5 align-top whitespace-nowrap">
                  {e.receivedAt ? new Date(e.receivedAt).toLocaleString() : "—"}
                </td>
                <td className="px-2.5 py-1.5 align-top">{e.eventType || "—"}</td>
                <td className="px-2.5 py-1.5 align-top">{e.outcome || "—"}</td>
                <td className="px-2.5 py-1.5 align-top">
                  {e.rawBody ? (
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === i ? null : i)}
                      className="underline"
                      style={{ color: theme.accentColor }}
                    >
                      {expanded === i ? "Hide" : "View"}
                    </button>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
              {expanded === i && e.rawBody && (
                <tr>
                  <td colSpan={4} className="px-2.5 py-2">
                    <pre
                      className="text-[11px] whitespace-pre-wrap break-words p-2 rounded"
                      style={{ backgroundColor: "rgba(0,0,0,0.25)", color: theme.textColor, maxHeight: "260px", overflow: "auto" }}
                    >
                      {formatMaybeJson(e.rawBody)}
                    </pre>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatMaybeJson(s) {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

// ------------------------------------------------------- filter modal ----

function FilterModal({ columns, submissions, operators, conditions, setConditions, onClose }) {
  const { theme, submissions: copy } = adminConfig;
  const { text, control, pad } = adminUi;

  // Working copy so Cancel discards the changes. Start with at least one
  // empty condition row so the user sees the Column/Operator/Value inputs
  // immediately instead of a bare "No conditions yet" message.
  const [draft, setDraft] = useState(() =>
    conditions.length
      ? conditions.map((c) => ({ ...c }))
      : [{ column: columns[0]?.key || "", op: "eq", value: "" }]
  );

  const addCondition = () =>
    setDraft((d) => [...d, { column: columns[0]?.key || "", op: "eq", value: "" }]);
  const removeCondition = (i) => setDraft((d) => d.filter((_, idx) => idx !== i));
  const updateCondition = (i, patch) =>
    setDraft((d) => d.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  const apply = () => {
    setConditions(draft.filter((c) => c.column && c.op));
    onClose();
  };
  const clearAll = () => setDraft([]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4" onClick={onClose}>
      <div
        className={`${pad.card} ${adminUi.radius.card} border w-full max-w-3xl max-h-[85vh] overflow-y-auto`}
        style={{ backgroundColor: theme.cardBackground, borderColor: theme.borderColor, color: theme.textColor }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-start mb-2">
          <div>
            <p className={text.subheader}>{copy.filterTitle}</p>
            <p className={`${text.body} opacity-60`}>{copy.filterHint}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={control.btnLink}
            style={{ color: theme.accentColor }}
          >
            ✕
          </button>
        </div>

        {draft.length === 0 ? (
          <p className={`${text.body} opacity-60 my-4`}>{copy.filterEmpty}</p>
        ) : (
          <div className="space-y-2 my-3">
            {draft.map((c, i) => {
              const operator = operators.find((o) => o.value === c.op) || operators[0];
              const valueOptions = distinctColumnValues(submissions, c.column);
              return (
                <div
                  key={i}
                  className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-start border rounded-md p-2"
                  style={{ borderColor: theme.borderColor }}
                >
                  {/* Column */}
                  <select
                    value={c.column}
                    onChange={(e) => updateCondition(i, { column: e.target.value, value: "" })}
                    className={control.input}
                    style={{ backgroundColor: theme.pageBackground }}
                  >
                    {columns.map((col) => (
                      <option key={col.key} value={col.key}>
                        {col.label}
                      </option>
                    ))}
                  </select>
                  {/* Operator */}
                  <select
                    value={c.op}
                    onChange={(e) => updateCondition(i, { op: e.target.value })}
                    className={control.input}
                    style={{ backgroundColor: theme.pageBackground }}
                  >
                    {operators.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {/* Value */}
                  {operator.needsValue ? (
                    operator.numeric ? (
                      <input
                        type="number"
                        value={c.value}
                        onChange={(e) => updateCondition(i, { value: e.target.value })}
                        className={control.input}
                        style={{ backgroundColor: theme.pageBackground }}
                        placeholder="Value"
                      />
                    ) : valueOptions.length > 0 && valueOptions.length <= 50 ? (
                      <select
                        value={c.value}
                        onChange={(e) => updateCondition(i, { value: e.target.value })}
                        className={control.input}
                        style={{ backgroundColor: theme.pageBackground }}
                      >
                        <option value="">— Select —</option>
                        {valueOptions.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={c.value}
                        onChange={(e) => updateCondition(i, { value: e.target.value })}
                        className={control.input}
                        style={{ backgroundColor: theme.pageBackground }}
                        placeholder="Value"
                      />
                    )
                  ) : (
                    <span className={`${text.body} opacity-50 self-center`}>—</span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeCondition(i)}
                    className={control.iconBtn}
                    aria-label="Remove condition"
                    style={{ color: theme.dangerColor }}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-2 justify-between mt-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={addCondition}
              className={control.btnGhost}
              style={{ borderColor: theme.borderColor, color: theme.accentColor }}
            >
              + {copy.filterAddLabel}
            </button>
            <button
              type="button"
              onClick={clearAll}
              className={control.btnLink}
              style={{ color: theme.dangerColor }}
              disabled={draft.length === 0}
            >
              {copy.filterClearLabel}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className={control.btnGhost}
              style={{ borderColor: theme.borderColor, color: theme.textColor }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={apply}
              className={control.btnPrimary}
              style={{ backgroundColor: theme.accentColor, color: theme.pageBackground }}
            >
              {copy.filterApplyLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
