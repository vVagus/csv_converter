"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";

// Dynamic API Base URL for local development and production deployment
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

interface ConvertMetrics {
    total_questions_processed: number;
    total_answer_corrections: number;
    total_issues_flagged: number;
}
interface CsvFile {
    class_name: string;
    count: number;
    filename: string;
    download_url: string;
}
interface ConvertResult {
    session_id: string;
    metrics: ConvertMetrics;
    csv_files: CsvFile[];
    audit_summary: string[];
}

const STARLITE_SUBJECTS = [
    "MATHEMATICS",
    "ENGLISH LANGUAGE",
    "SOCIAL AND CITIZENSHIP STUDIES",
    "FRENCH",
    "MUSIC",
    "BUSINESS STUDIES",
    "CHRISTIAN RELIGIOUS STUDIES",
    "HISTORY",
    "COMPUTER STUDIES",
    "PHYSICAL AND HEALTH EDUCATION",
    "YORUBA",
    "BASIC SCIENCE",
    "BEAUTY AND COSMETOLOGY",
    "LITERATURE IN ENGLISH",
    "LIVESTOCK MANAGEMENT",
    "BASIC TECHNOLOGY",
    "AGRICULTURAL SCIENCE",
    "SOCIAL STUDIES",
    "FINE ART",
    "DIGITAL TECHNOLOGY",
    "COMMERCE",
    "LITERATURE-IN-ENGLISH",
    "ECONOMICS",
    "PHYSICS",
    "CHEMISTRY",
    "BIOLOGY",
    "FURTHER MATHEMATICS",
    "FINANCIAL ACCOUNTING",
    "GOVERNMENT",
    "CIVIC EDUCATION",
    "CITIZENSHIP AND HERITAGE STUDIES",
    "SECURITY EDUCATION",
    "HOME ECONOMICS",
    "MARKETING",
    "FISHERIES",
    "CATERING CRAFT PRACTICES",
    "GEOGRAPHY",
    "PREVOCATIONAL STUDIES",
    "NATIONAL VALUE",
    "BASIC SCIENCE & TECHNOLOGY",
    "GENERAL STUDIES",
    "STARLITE COLLEGE TRIAL EXAM",
    "INTERMEDIATE SCIENCE",
];

const MARK_OPTIONS = ["0.5", "0.8", "1", "1.5", "2"];

type FilterableComboboxProps = {
    label: string;
    value: string;
    options: string[];
    onChange: (val: string) => void;
    onSelect?: (val: string) => void;
    helper?: string;
    helperIcon?: string;
    inputMode?: "text" | "numeric";
    placeholder?: string;
    pills?: string[];
    pulseWhenEmpty?: boolean;
};

function FilterableCombobox({
    label,
    value,
    options,
    onChange,
    onSelect,
    helper,
    helperIcon,
    inputMode = "text",
    placeholder,
    pills,
    pulseWhenEmpty = false,
}: FilterableComboboxProps) {
    const isEmpty = value.trim() === "";
    const pulse = pulseWhenEmpty && isEmpty;
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(value);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const onDocClick = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener("mousedown", onDocClick);
        return () => document.removeEventListener("mousedown", onDocClick);
    }, []);

    const filtered = useMemo(() => {
        const q = draft.trim().toLowerCase();
        if (!q) return options;
        return options.filter((o) => o.toLowerCase().includes(q));
    }, [draft, options]);

    const commit = (val: string) => {
        setDraft(val);
        onChange(val);
        onSelect?.(val);
        setOpen(false);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Escape") {
            setOpen(false);
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            if (open) {
                const first = filtered[0];
                commit(first !== undefined ? first : draft.trim());
            } else {
                setOpen(true);
            }
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
        }
    };

    const showDropdown = open && filtered.length > 0;

    return (
        <div>
            <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-neutral-700">{label}</label>
                {helper && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-neutral-500 bg-neutral-100 border border-neutral-200 rounded-full px-2 py-0.5 font-mono">
                        {helperIcon && <span>{helperIcon}</span>}
                        {helper}
                    </span>
                )}
            </div>
            <div ref={containerRef} className="relative">
                <input
                    type="text"
                    value={draft}
                    inputMode={inputMode}
                    placeholder={placeholder}
                    onChange={(e) => {
                        setDraft(e.target.value);
                        onChange(e.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={handleKeyDown}
                    className={`w-full bg-neutral-50 border rounded-xl px-3.5 py-2.5 text-xs font-medium text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none transition-all ${
                        pulse ? "border-amber-400 ring-2 ring-amber-300 animate-pulse" : "border-neutral-200"
                    }`}
                />
                {showDropdown && (
                    <ul className="absolute z-10 mt-1 w-full max-h-48 overflow-auto bg-white border border-neutral-200 rounded-xl shadow-lg py-1 text-xs text-neutral-900">
                        {filtered.map((opt) => (
                            <li
                                key={opt}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => commit(opt)}
                                className={`px-3.5 py-2 cursor-pointer hover:bg-neutral-100 ${
                                    draft === opt ? "font-semibold bg-neutral-100" : ""
                                }`}
                            >
                                {opt}
                            </li>
                        ))}
                    </ul>
)}
            </div>
            {pills && pills.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {pills.map((p) => (
                        <button
                            key={p}
                            type="button"
                            onClick={() => commit(p)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all ${
                                value === p
                                    ? "bg-neutral-900 text-white border-neutral-900"
                                    : "bg-white text-neutral-700 border-neutral-200 hover:border-neutral-900"
                            }`}
                        >
                            {p}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

function StepIndicator({ complete }: { complete: boolean }) {
    return complete ? (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-green-700">
            <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M2 6l3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden sm:inline">Complete</span>
        </span>
    ) : (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-amber-600">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="hidden sm:inline">Incomplete</span>
        </span>
    );
}

export default function ConverterUI() {
    const [subject, setSubject] = useState("");
    const [group, setGroup] = useState("7");
    const [mark, setMark] = useState("0.5");
    const [inputMode, setInputMode] = useState<"file" | "text">("file");
    const [rawText, setRawText] = useState("");
    const [file, setFile] = useState<File | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<ConvertResult | null>(null);
    const [error, setError] = useState<string | null>(null);

    const sourcePresent = (inputMode === "file" && !!file) || (inputMode === "text" && rawText.trim() !== "");
    const metadataComplete = subject.trim() !== "" && group.trim() !== "" && mark.trim() !== "";
    const sourceComplete = sourcePresent;
    const subjectMissing = subject.trim() === "";
    const canConvert = !subjectMissing && sourcePresent && !loading;
    const buttonLabel = loading
        ? "Parsing & Solving Questions..."
        : subjectMissing
            ? "Select a Subject to continue"
            : !sourcePresent
                ? "Provide Source Content to continue"
                : "Convert to LMS CSV Structure →";

    const totalExported = result?.metrics?.total_questions_processed ?? 0;
    const corrections = result?.metrics?.total_answer_corrections ?? 0;
    const flagged = result?.metrics?.total_issues_flagged ?? 0;

    const handleConvert = async () => {
        setError(null);
        if (!subject.trim()) {
            setError("Please select or enter a subject.");
            return;
        }
        if (!sourcePresent) {
            setError("Please provide source content (a .docx file or raw text).");
            return;
        }

        setLoading(true);
        setResult(null);

        const formData = new FormData();
        formData.append("subject", subject);
        formData.append("question_group", group);
        formData.append("mark", mark);

        if (inputMode === "file" && file) {
            formData.append("file", file);
        } else {
            formData.append("raw_text", rawText);
        }

        try {
            const response = await fetch(`${API_BASE_URL}/api/v1/convert`, {
                method: "POST",
                body: formData,
            });

            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.detail || "Failed to process request.");
            }

            const data = await response.json();
            setResult(data);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Error connecting to backend server. Ensure backend is running."
            );
        } finally {
            setLoading(false);
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = () => {
        setIsDragging(false);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            const droppedFile = e.dataTransfer.files[0];
            if (droppedFile.name.endsWith(".docx")) {
                setFile(droppedFile);
                setError(null);
            } else {
                setError("Only .docx files are supported.");
            }
        }
    };

    return (
        <div className="min-h-screen bg-[#FAFAFA] text-neutral-900 font-sans selection:bg-neutral-900 selection:text-white py-12 px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto space-y-10">
                {/* Navigation / Header */}
                <header className="flex items-center justify-between border-b border-neutral-200/80 pb-6">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-neutral-900 rounded-lg flex items-center justify-center text-white font-mono font-bold text-sm shadow-sm">
                            LMS
                        </div>
                        <div>
                            <h1 className="text-base font-semibold text-neutral-900 tracking-tight">
                                Question Bank Engine
                            </h1>
                            <p className="text-xs text-neutral-500">
                                Document Parser & UTF-8 Formatter
                            </p>
                        </div>
                    </div>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-neutral-100 text-neutral-700 border border-neutral-200">
                        System Online
                    </span>
                </header>

                {/* Form Container */}
                <main className="bg-white border border-neutral-200/80 rounded-2xl p-6 sm:p-8 shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] space-y-8">
                    {/* Metadata Section */}
                    <div className="space-y-4">
                        <div className="flex items-center justify-between">
                            <h2 className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                                01 / Metadata Configuration
                            </h2>
                            <StepIndicator complete={metadataComplete} />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <FilterableCombobox
                                label="Subject"
                                value={subject}
                                options={STARLITE_SUBJECTS}
                                onChange={setSubject}
                                placeholder="Type or select subject..."
                                pulseWhenEmpty
                            />

                            <div>
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="block text-xs font-medium text-neutral-700">
                                        Question Group
                                    </label>
                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-neutral-500 bg-neutral-100 border border-neutral-200 rounded-full px-2 py-0.5 font-mono">
                                        Check Group ID
                                    </span>
                                </div>
                                <input
                                    type="text"
                                    value={group}
                                    onChange={(e) => setGroup(e.target.value)}
                                    className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-neutral-900 focus:bg-white focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none transition-all"
                                />
                            </div>

                            <FilterableCombobox
                                label="Mark Per Question"
                                value={mark}
                                options={MARK_OPTIONS}
                                onChange={setMark}
                                inputMode="numeric"
                                pills={MARK_OPTIONS}
                            />
                        </div>
                    </div>

                    <div className="h-[1px] bg-neutral-100" />

                    {/* Input Mode & Document Section */}
                    <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                                02 / Source Content
                            </h2>
                            <div className="flex items-center gap-2">
                                <StepIndicator complete={sourceComplete} />
                                <div className="bg-neutral-100 p-1 rounded-xl flex gap-1 border border-neutral-200/60">
                                <button
                                    onClick={() => setInputMode("file")}
                                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${inputMode === "file"
                                            ? "bg-white text-neutral-900 shadow-sm"
                                            : "text-neutral-500 hover:text-neutral-900"
                                        }`}
                                >
                                    Document (.docx)
                                </button>
                                <button
                                    onClick={() => setInputMode("text")}
                                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${inputMode === "text"
                                            ? "bg-white text-neutral-900 shadow-sm"
                                            : "text-neutral-500 hover:text-neutral-900"
                                        }`}
                                >
                                    Raw Text
                                </button>
                            </div>
                        </div>
                        </div>

                        {inputMode === "file" ? (
                            <div
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                                className={`border-2 border-dashed rounded-2xl p-8 sm:p-12 text-center transition-all ${isDragging
                                        ? "border-neutral-900 bg-neutral-50"
                                        : file
                                            ? "border-neutral-300 bg-neutral-50/50"
                                            : "border-neutral-200 hover:border-neutral-300 bg-white"
                                    }`}
                            >
                                <input
                                    type="file"
                                    accept=".docx"
                                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                                    id="file-input"
                                    className="hidden"
                                />

                                <div className="max-w-xs mx-auto space-y-3">
                                    <div className="w-10 h-10 bg-neutral-100 rounded-full flex items-center justify-center mx-auto text-neutral-600">
                                        📄
                                    </div>
                                    {file ? (
                                        <div>
                                            <p className="text-xs font-semibold text-neutral-900">
                                                {file.name}
                                            </p>
                                            <p className="text-[11px] text-neutral-400 mt-0.5">
                                                {(file.size / 1024).toFixed(1)} KB • Ready to convert
                                            </p>
                                            <label
                                                htmlFor="file-input"
                                                className="inline-block mt-3 text-xs text-neutral-600 hover:text-neutral-900 underline cursor-pointer"
                                            >
                                                Replace file
                                            </label>
                                        </div>
                                    ) : (
                                        <div>
                                            <p className="text-xs font-medium text-neutral-800">
                                                Drag & drop your .docx file here, or{" "}
                                                <label
                                                    htmlFor="file-input"
                                                    className="text-neutral-900 font-semibold underline cursor-pointer"
                                                >
                                                    browse
                                                </label>
                                            </p>
                                            <p className="text-[11px] text-neutral-400 mt-1">
                                                Supports multi-class examination papers
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <textarea
                                rows={7}
                                value={rawText}
                                onChange={(e) => setRawText(e.target.value)}
                                placeholder="Paste exam questions, passages, and stanzas here..."
                                className="w-full p-4 rounded-xl border border-neutral-200 bg-neutral-50/50 text-neutral-900 font-mono text-xs focus:bg-white focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900 focus:outline-none transition-all resize-y"
                            />
                        )}
                    </div>

                    {error && (
                        <div className="p-3.5 bg-neutral-900 text-white rounded-xl text-xs flex items-center justify-between font-mono">
                            <span>
                                <span>⚠️</span> {error}
                            </span>
                            <button
                                onClick={() => setError(null)}
                                className="text-neutral-400 hover:text-white"
                            >
                                ✕
                            </button>
                        </div>
                    )}

                    {/* Action Button */}
                    <button
                        onClick={handleConvert}
                        disabled={!canConvert}
                        className="w-full py-3.5 bg-neutral-900 hover:bg-neutral-800 text-white font-medium rounded-xl shadow-sm transition-all active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-xs tracking-wide cursor-pointer flex items-center justify-center gap-2"
                    >
                        {loading ? (
                            <>
                                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                <span>Parsing & Solving Questions...</span>
                            </>
                        ) : (
                            <span>{buttonLabel}</span>
                        )}
                    </button>
                </main>

                {/* Results Panel */}
                {result && (
                    <section className="bg-white border border-neutral-200/80 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 animate-in fade-in duration-300">
                        <div className="flex items-center justify-between pb-4 border-b border-neutral-100">
                            <div>
                                <h3 className="text-sm font-semibold text-neutral-900">
                                    Conversion Complete
                                </h3>
                                <p className="text-xs text-neutral-500">
                                    Processed into comma-safe, UTF-8 CSV assets
                                </p>
                            </div>
                            <div className="flex gap-6">
                                <div>
                                    <span className="block text-[10px] font-mono uppercase text-neutral-400">
                                        Total Items
                                    </span>
                                    <span className="text-sm font-semibold text-neutral-900">
                                        {result.metrics?.total_questions_processed || 0}
                                    </span>
                                </div>
                                <div>
                                    <span className="block text-[10px] font-mono uppercase text-neutral-400">
                                        Classes
                                    </span>
                                    <span className="text-sm font-semibold text-neutral-900">
                                        {result.csv_files?.length || 0}
                                    </span>
                                </div>
                                <div>
                                    <span className="block text-[10px] font-mono uppercase text-neutral-400">
                                        Corrections
                                    </span>
                                    <span className="text-sm font-semibold text-neutral-900">
                                        {result.metrics?.total_answer_corrections || 0}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Results Summary */}
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-xs">
                            <div className="flex items-center gap-2">
                                <span className="font-mono uppercase text-[10px] text-neutral-500">Exported</span>
                                <span className="font-bold text-neutral-900">{totalExported}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="font-mono uppercase text-[10px] text-neutral-500">Corrections</span>
                                <span className="font-bold text-neutral-900">{corrections}</span>
                            </div>
                            <div className={`flex items-center gap-2 ${flagged > 0 ? "text-amber-700" : "text-neutral-500"}`}>
                                <span className="font-mono uppercase text-[10px]">Flagged</span>
                                <span className={`font-bold ${flagged > 0 ? "text-amber-700" : "text-neutral-900"}`}>{flagged}</span>
                                {flagged > 0 && <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />}
                            </div>
                        </div>

                        {/* Generated CSV Downloads */}
                        <div className="space-y-3">
                            <h4 className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                                Generated Datasets
                            </h4>
                            <div className="grid grid-cols-1 gap-2.5">
                                {result.csv_files?.map((item: CsvFile, idx: number) => {
                                    // Ensure download URL points to full API path in production
                                    const fullDownloadUrl = item.download_url.startsWith("http")
                                        ? item.download_url
                                        : `${API_BASE_URL}${item.download_url}`;

                                    return (
                                        <div
                                            key={idx}
                                            className="p-3.5 bg-neutral-50 border border-neutral-200/60 rounded-xl flex items-center justify-between"
                                        >
                                            <div>
                                                <span className="text-xs font-medium text-neutral-900 block">
                                                    {item.class_name} Dataset
                                                </span>
                                                <span className="text-[11px] text-neutral-500">
                                                    {item.count} Questions • {mark} Marks each
                                                </span>
                                            </div>
                                            <a
                                                href={fullDownloadUrl}
                                                download
                                                className="px-3 py-1.5 bg-white border border-neutral-200 hover:border-neutral-900 text-neutral-900 text-xs font-medium rounded-lg shadow-sm transition-all"
                                            >
                                                Download CSV
                                            </a>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Audit Log */}
                        {result.audit_summary && result.audit_summary.length > 0 && (
                            <div className="bg-neutral-50 border border-neutral-200/60 rounded-xl p-4 space-y-2">
                                <h4 className="text-xs font-mono uppercase tracking-wider text-neutral-500">
                                    Verification & Audit Logs
                                </h4>
                                <ul className="space-y-1 pl-4 list-disc text-xs text-neutral-600 font-mono">
                                    {result.audit_summary.map((log: string, idx: number) => (
                                        <li key={idx}>{log}</li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </section>
                )}
            </div>
        </div>
    );
}