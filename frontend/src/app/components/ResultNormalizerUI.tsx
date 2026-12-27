"use client";

import React, { useState } from "react";

// Dynamic API Base URL configuration
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const TARGET_PILLS = [25, 30, 40, 50, 60, 80, 100];

function NormalizerStepIndicator({ complete }: { complete: boolean }) {
    return complete ? (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-green-700">
            <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M2 6l3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden sm:inline">Ready</span>
        </span>
    ) : (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-amber-600">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="hidden sm:inline">Incomplete</span>
        </span>
    );
}

interface RegulatedStudent {
    position: number;
    studentName: string;
    registerNo: string;
    originalMark: string;
    originalStatus: string;
    percentage: number;
    regulatedMark: string;
    regulatedStatus: string;
}

export default function ResultNormalizerUI() {
    const [targetMode, setTargetMode] = useState<"auto" | "fixed" | "custom">("auto");
    const [targetValue, setTargetValue] = useState<number>(50);
    const [customScale, setCustomScale] = useState("");
    const [detected, setDetected] = useState<{ globalMax: number; sourceScale: number; count: number } | null>(null);
    const [overrideOpen, setOverrideOpen] = useState(false);
    const [overrideValue, setOverrideValue] = useState("");
    const passThreshold = 40;
    const [deduplicate, setDeduplicate] = useState<boolean>(true);
    const [file, setFile] = useState<File | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [loading, setLoading] = useState<boolean>(false);
    const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [results, setResults] = useState<RegulatedStudent[]>([]);
    const [meta, setMeta] = useState<{ subject: string; class_name: string }>({
        subject: "",
        class_name: "",
    });
    const [metrics, setMetrics] = useState<{
        totalRowsProcessed: number;
        cleanCount: number;
        duplicatesRemoved: number;
        statusCorrections: number;
    } | null>(null);

    const parsedCustom = parseFloat(customScale);
    const customValid = targetMode === "custom" && !isNaN(parsedCustom) && parsedCustom > 0;
    const effectiveTarget = targetMode === "auto"
        ? detected?.sourceScale ?? null
        : targetMode === "custom"
            ? customValid
                ? parsedCustom
                : null
            : targetValue;
    const targetValid = targetMode === "auto" ? true : effectiveTarget !== null && effectiveTarget > 0;
    const targetBaseToSend = targetMode === "auto" ? 0 : targetMode === "custom" ? parsedCustom : targetValue;
    const normalizeDisabled = !file || !targetValid || loading;
    const normalizeLabel = loading
        ? "Processing Results..."
        : !file
            ? "Select a File to Continue"
: !targetValid
            ? "Set a Valid Target Scale to Continue"
            : targetMode === "auto"
                ? "Normalize Results (Auto)"
                : "Process & Normalize Results →";

    const handleNormalize = async () => {
        if (!file) {
            setError("Please select a result file (.csv or .xlsx).");
            return;
        }
        if (!targetValid) {
            setError("Please set a valid target scale.");
            return;
        }

        setError(null);
        setLoading(true);

        try {
            const formData = new FormData();
            formData.append("file", file);
            formData.append("target_base", targetBaseToSend.toString());
            formData.append("pass_threshold", passThreshold.toString());
            formData.append("deduplicate", deduplicate.toString());

            const res = await fetch(`${API_BASE_URL}/api/v1/normalize-scores`, {
                method: "POST",
                body: formData,
            });

            if (!res.ok) {
                throw new Error("Failed to process the uploaded file.");
            }

            const data = await res.json();
            setResults(data.students);
            setMetrics(data.metrics);
            if (data.metadata) {
                setMeta({
                    subject: data.metadata.subject || "EXAM RESULT BROADSHEET",
                    class_name: data.metadata.class_name || "",
                });
                if (typeof data.metadata.sourceScale === "number") {
                    setDetected({
                        globalMax: typeof data.metadata.globalMax === "number" ? data.metadata.globalMax : 0,
                        sourceScale: data.metadata.sourceScale,
                        count: data.metrics?.cleanCount ?? 0,
                    });
                }
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : "An error occurred while processing the file.");
        } finally {
            setLoading(false);
        }
    };

    const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); };
    const handleDragLeave = () => setIsDragging(false);
    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f) processFile(f);
    };

    const processFile = (f: File | null) => {
        setFile(f);
        setDetected(null);
        setOverrideOpen(false);
        setTargetMode("auto");
        setCustomScale("");
        if (f) {
            const fd = new FormData();
            fd.append("file", f);
            fetch(`${API_BASE_URL}/api/v1/detect-scale`, { method: "POST", body: fd })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => { if (d) setDetected(d); else setError("Auto-detect failed. You can still proceed or set a scale manually."); })
                .catch(() => { setDetected(null); setError("Auto-detect request failed. You can still proceed or set a scale manually."); });
        }
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        processFile(e.target.files?.[0] || null);
    };

    const openOverride = () => {
        setOverrideValue(detected ? String(detected.sourceScale) : "");
        setOverrideOpen(true);
    };

    const confirmOverride = () => {
        const v = parseFloat(overrideValue);
        if (!isNaN(v) && v > 0) {
            const pill = TARGET_PILLS.find((p) => p === v);
            if (pill) {
                setTargetValue(pill);
                setTargetMode("fixed");
            } else {
                setCustomScale(String(v));
                setTargetMode("custom");
            }
            setDetected((prev) => (prev ? { ...prev, sourceScale: v } : prev));
        }
        setOverrideOpen(false);
    };

    const handleDownloadPDF = async () => {
        if (results.length === 0) return;
        setDownloadingPdf(true);

        try {
            const response = await fetch(`${API_BASE_URL}/api/v1/export-results-pdf`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    subject: meta.subject,
                    class_name: meta.class_name,
                    students: results,
                }),
            });

            if (!response.ok) throw new Error("Failed to generate PDF");

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;

            // Smart file naming featuring Subject + Class Name
            const fileSubject = meta.subject ? meta.subject.replace(/[^a-zA-Z0-9]/g, "_") : "Results";
            const fileClass = meta.class_name ? `_${meta.class_name.replace(/[^a-zA-Z0-9]/g, "_")}` : "";

            a.download = `Results_${fileSubject}${fileClass}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
        } catch {
            alert("Could not download PDF. Check if backend server is running.");
        } finally {
            setDownloadingPdf(false);
        }
    };

    return (
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
            {/* Title Header */}
            <div className="mb-6 pt-4">
                <h2 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                    Result Normalizer & Broadsheet Engine
                </h2>
                <p className="mt-1 text-xs text-neutral-300 leading-relaxed">
                    Clean score scales, remove double submissions, and recalculate pass or fail statuses using a standard 40% pass mark.
                </p>
            </div>

            {/* Options Panel */}
            <div className="mb-6 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-mono uppercase tracking-wider text-neutral-400">Options & Scale</span>
                    <NormalizerStepIndicator complete={!normalizeDisabled} />
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                        <label className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                            Target Score Scale
                        </label>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => setTargetMode("auto")}
                                className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-all ${
                                    targetMode === "auto"
                                        ? "bg-black text-white border-black"
                                        : "bg-white text-neutral-700 border-neutral-200 hover:border-black"
                                }`}
                            >
                                Auto (match file)
                            </button>
                            {TARGET_PILLS.map((p) => (
                                <button
                                    key={p}
                                    type="button"
                                    onClick={() => { setTargetMode("fixed"); setTargetValue(p); }}
                                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-all ${
                                        targetMode === "fixed" && targetValue === p
                                            ? "bg-black text-white border-black"
                                            : "bg-white text-neutral-700 border-neutral-200 hover:border-black"
                                    }`}
                                >
                                    / {p}
                                </button>
                            ))}
                            <button
                                type="button"
                                onClick={() => setTargetMode("custom")}
                                className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-all ${
                                    targetMode === "custom"
                                        ? "bg-black text-white border-black"
                                        : "bg-white text-neutral-700 border-neutral-200 hover:border-black"
                                }`}
                            >
                                Custom
                            </button>
                        </div>
                        {targetMode === "custom" && (
                            <input
                                type="number"
                                min={1}
                                value={customScale}
                                onChange={(e) => setCustomScale(e.target.value)}
                                placeholder="Custom scale"
                                className="mt-1.5 w-24 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-800 focus:border-black focus:outline-none"
                            />
                        )}
                        {detected ? (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                                <span className="font-semibold">Detected source scale:</span>
                                <span className="font-mono font-bold">/ {detected.sourceScale}</span>
                                <span>({detected.count} unique students)</span>
                                <button type="button" onClick={openOverride} className="font-semibold underline">
                                    Click to override
                                </button>
                                {overrideOpen && (
                                    <span className="flex items-center gap-1.5">
                                        <input
                                            type="number"
                                            min={1}
                                            value={overrideValue}
                                            onChange={(e) => setOverrideValue(e.target.value)}
                                            className="w-20 rounded-md border border-amber-400 bg-white px-2 py-1 text-xs"
                                        />
                                        <button type="button" onClick={confirmOverride} className="rounded-md bg-amber-700 px-2 py-1 text-[11px] font-semibold text-white">
                                            Set
                                        </button>
                                        <button type="button" onClick={() => setOverrideOpen(false)} className="text-[11px] text-amber-700 underline">
                                            Cancel
                                        </button>
                                    </span>
                                )}
                            </div>
                        ) : (
                            <div className="mt-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-[11px] text-neutral-500">
                                Source scale auto-detection: uploads will detect dominant denominator automatically
                            </div>
                        )}
                    </div>

                    <div className="flex items-center justify-between md:justify-start md:gap-6 pt-2 md:pt-6">
                        <div className="text-xs text-neutral-600">
                            Pass Mark: <span className="font-bold text-neutral-900">40%</span>
                        </div>

                        <label className="flex cursor-pointer items-center gap-2">
                            <input
                                type="checkbox"
                                checked={deduplicate}
                                onChange={(e) => setDeduplicate(e.target.checked)}
                                className="h-4 w-4 rounded border-neutral-300 text-black focus:ring-black"
                            />
                            <span className="text-xs font-medium text-neutral-700">
                                Remove Duplicate Submissions
                            </span>
                        </label>
                    </div>
                </div>

                {/* File Picker */}
                <div className="mt-5 border-t border-neutral-100 pt-5">
                    <label className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                        Upload Result File (.csv / .xlsx)
                    </label>
                    <div
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={handleDrop}
                        className={`mt-2 border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
                            isDragging ? "border-neutral-900 bg-neutral-50" : file ? "border-neutral-300 bg-neutral-50/50" : "border-neutral-200 hover:border-neutral-300 bg-white"
                        }`}
                    >
                        <input
                            type="file"
                            accept=".csv,.xlsx,.xls"
                            onChange={handleFileChange}
                            id="result-file-input"
                            className="hidden"
                        />
                        <div className="max-w-xs mx-auto space-y-2">
                            {file ? (
                                <div>
                                    <p className="text-xs font-semibold text-neutral-900">{file.name}</p>
                                    <p className="text-[11px] text-neutral-400 mt-0.5">{(file.size / 1024).toFixed(1)} KB • Ready to process</p>
                                    <label htmlFor="result-file-input" className="inline-block mt-2 text-xs text-neutral-600 hover:text-neutral-900 underline cursor-pointer">Replace file</label>
                                </div>
                            ) : (
                                <div>
                                    <p className="text-xs font-medium text-neutral-800">
                                        Drag & drop your .csv/.xlsx file here, or{" "}
                                        <label htmlFor="result-file-input" className="text-neutral-900 font-semibold underline cursor-pointer">browse</label>
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {error && (
                    <div className="mt-4 rounded-lg bg-red-50 p-3 text-xs font-semibold text-red-600">
                        {error}
                    </div>
                )}

                <button
                    onClick={handleNormalize}
                    disabled={normalizeDisabled}
                    className="mt-5 w-full rounded-lg bg-black py-3 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:bg-neutral-400 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                    {loading ? (
                        <>
                            <div className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                            <span>Processing Results...</span>
                        </>
                    ) : (
                        <span>{normalizeLabel}</span>
                    )}
                </button>
            </div>

            {/* Metrics Cards */}
            {metrics && (
                <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-green-200 bg-green-50 p-4">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-green-700">Clean Records</div>
                        <div className="mt-1 text-xl font-extrabold text-green-900 sm:text-2xl">{metrics.cleanCount}</div>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Duplicates Removed</div>
                        <div className="mt-1 text-xl font-extrabold text-amber-900 sm:text-2xl">{metrics.duplicatesRemoved} Rows</div>
                    </div>
                    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700">Statuses Adjusted</div>
                        <div className="mt-1 text-xl font-extrabold text-blue-900 sm:text-2xl">{metrics.statusCorrections} Updated</div>
                    </div>
                </div>
            )}

            {/* Results Table Section */}
            {results.length > 0 && (
                <div className="space-y-3">
                    <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-xs">
                        <div className="flex items-center gap-2">
                            <span className="font-mono uppercase text-[10px] text-neutral-500">Students</span>
                            <span className="font-bold text-neutral-900">{results.length}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="font-mono uppercase text-[10px] text-neutral-500">Source Scale</span>
                            <span className="font-bold text-neutral-900">/ {detected?.sourceScale ?? effectiveTarget ?? "—"}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="font-mono uppercase text-[10px] text-neutral-500">Target Scale</span>
                            <span className="font-bold text-neutral-900">/ {effectiveTarget ?? "—"}</span>
                        </div>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                            <h3 className="text-sm font-bold text-neutral-800">
                                {meta.subject ? meta.subject : "Result Sheet"}
                            </h3>
                            {meta.class_name && (
                                <p className="text-xs text-neutral-500">{meta.class_name}</p>
                            )}
                        </div>

                        <button
                            onClick={handleDownloadPDF}
                            disabled={downloadingPdf}
                            className="flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-red-700 disabled:bg-neutral-400 shadow-sm"
                        >
                            {downloadingPdf ? "Generating PDF..." : "📄 Download PDF Broadsheet"}
                        </button>
                    </div>

                    <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-xl border border-neutral-200 bg-white shadow-sm">
                        <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead className="border-b border-neutral-200 bg-neutral-50 font-semibold text-neutral-600">
                                <tr>
                                    <th className="p-3 sm:p-4">Pos</th>
                                    <th className="p-3 sm:p-4">Student Name</th>
                                    <th className="p-3 sm:p-4">Register No</th>
                                    <th className="p-3 sm:p-4">Original Mark</th>
                                    <th className="p-3 sm:p-4">Raw %</th>
                                    <th className="p-3 sm:p-4 bg-neutral-100 font-bold text-black">Regulated Mark</th>
                                    <th className="p-3 sm:p-4">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100 font-medium">
                                {results.map((st) => (
                                    <tr key={st.registerNo} className="hover:bg-neutral-50">
                                        <td className="p-3 sm:p-4 font-bold text-neutral-500">#{st.position}</td>
                                        <td className="p-3 sm:p-4 font-semibold text-neutral-900">{st.studentName}</td>
                                        <td className="p-3 sm:p-4 text-neutral-500">{st.registerNo}</td>
                                        <td className="p-3 sm:p-4 text-neutral-400 line-through">{st.originalMark}</td>
                                        <td className="p-3 sm:p-4">{st.percentage}%</td>
                                        <td className="p-3 sm:p-4 bg-neutral-50 font-bold text-neutral-900">{st.regulatedMark}</td>
                                        <td className="p-3 sm:p-4">
                                            <span
                                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ${st.regulatedStatus === "Passed"
                                                        ? "bg-green-100 text-green-800"
                                                        : "bg-red-100 text-red-800"
                                                    }`}
                                            >
                                                {st.regulatedStatus}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}