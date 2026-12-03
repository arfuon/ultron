"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Brain,
  Check,
  Edit3,
  FileText,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  MEMORY_CATEGORY_LABELS,
  createMemoryId,
  loadMeetings,
  loadMemories,
  saveMemories,
} from "@/lib/memory";
import type {
  MeetingSummary,
  MemoryCategory,
  MemoryItem,
} from "@/lib/types";

const CATEGORIES: MemoryCategory[] = [
  "name",
  "goals",
  "preferences",
  "people",
  "tasks",
  "meeting_notes",
  "other",
];

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [activeCategory, setActiveCategory] = useState<MemoryCategory | "all">(
    "all"
  );
  const [search, setSearch] = useState("");

  // Add form
  const [newCategory, setNewCategory] = useState<MemoryCategory>("goals");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<MemoryCategory>("other");
  const [editKey, setEditKey] = useState("");
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    queueMicrotask(() => {
      setMemories(loadMemories());
      setMeetings(loadMeetings());
    });
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (activeCategory !== "all" && m.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        m.key.toLowerCase().includes(q) ||
        m.value.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [activeCategory, memories, search]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey.trim() || !newValue.trim()) return;
    const item: MemoryItem = {
      id: createMemoryId(),
      category: newCategory,
      key: newKey.trim(),
      value: newValue.trim(),
      source: "manual",
      updatedAt: new Date().toISOString(),
    };
    const next = [item, ...memories];
    setMemories(next);
    saveMemories(next);
    setNewKey("");
    setNewValue("");
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditCategory(item.category);
    setEditKey(item.key);
    setEditValue(item.value);
  };

  const saveEdit = (id: string) => {
    if (!editKey.trim() || !editValue.trim()) return;
    const next = memories.map((m) =>
      m.id === id
        ? {
            ...m,
            category: editCategory,
            key: editKey.trim(),
            value: editValue.trim(),
            updatedAt: new Date().toISOString(),
          }
        : m
    );
    setMemories(next);
    saveMemories(next);
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    const next = memories.filter((m) => m.id !== id);
    setMemories(next);
    saveMemories(next);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl tracking-[0.18em] uppercase text-white flex items-center gap-2">
            <Brain className="w-5 h-5 text-[#ff3046]" />
            ULTRON MEMORY VAULT
          </h1>
          <p className="text-xs font-mono text-zinc-400 mt-1">
            Facts saved automatically from chats &amp; meetings. Relevant
            memories are sent with every request.
          </p>
        </div>
        <span className="px-3 py-1 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 font-mono text-xs text-cyan-200">
          {memories.length} STORED
        </span>
      </div>

      {/* Add Memory Card */}
      <form
        onSubmit={handleAdd}
        className="rounded-2xl border border-[#00e5ff]/25 bg-zinc-950/90 p-4 space-y-3"
      >
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#00e5ff]">
          Add Memory Manually
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
            className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#00e5ff]/50"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {MEMORY_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            placeholder="Label (e.g. Target Subscribers)"
            className="bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
          />
          <input
            type="text"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            placeholder="Value (e.g. Reach 100k by Q4)"
            className="sm:col-span-2 bg-black border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#00e5ff]/50"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#ff3046] hover:bg-[#ff3046]/90 text-white text-xs font-mono uppercase cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Save Memory
          </button>
        </div>
      </form>

      {/* Filter & Search */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
          <Search className="w-4 h-4 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Boss memories..."
            className="flex-1 bg-transparent text-xs text-zinc-100 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory("all")}
            className={`px-3 py-1 rounded-full text-[11px] font-mono border cursor-pointer transition ${
              activeCategory === "all"
                ? "border-[#ff3046] bg-[#ff3046]/20 text-white"
                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
            }`}
          >
            All ({memories.length})
          </button>
          {CATEGORIES.map((cat) => {
            const count = memories.filter((m) => m.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1 rounded-full text-[11px] font-mono border cursor-pointer transition ${
                  activeCategory === cat
                    ? "border-[#00e5ff] bg-[#00e5ff]/15 text-cyan-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                }`}
              >
                {MEMORY_CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Memory List */}
      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-zinc-900 bg-zinc-950/70 p-6 text-center text-xs font-mono text-zinc-500">
            No matching memories yet. Chat with Ultron or add one above.
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-zinc-800/90 bg-zinc-950/90 p-3.5 transition hover:border-[#00e5ff]/35"
            >
              {editingId === item.id ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={editCategory}
                      onChange={(e) =>
                        setEditCategory(e.target.value as MemoryCategory)
                      }
                      className="bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {MEMORY_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editKey}
                      onChange={(e) => setEditKey(e.target.value)}
                      className="sm:col-span-2 bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    className="w-full bg-black border border-zinc-700 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="flex items-center gap-1 px-3 py-1 rounded-lg border border-zinc-700 text-xs text-zinc-400 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => saveEdit(item.id)}
                      className="flex items-center gap-1 px-3 py-1 rounded-lg bg-[#00e5ff]/20 border border-[#00e5ff]/50 text-xs text-cyan-200 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase border border-[#ff3046]/40 bg-[#ff3046]/10 text-red-200">
                        {MEMORY_CATEGORY_LABELS[item.category]}
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {item.key}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-500">
                        [{item.source}]
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {item.value}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      aria-label="Edit memory"
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#00e5ff] hover:border-[#00e5ff]/40 transition cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      aria-label="Delete memory"
                      className="p-1.5 rounded-lg border border-zinc-800 text-zinc-400 hover:text-[#ff3046] hover:border-[#ff3046]/40 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Saved Meeting Logs */}
      {meetings.length > 0 && (
        <section className="pt-4 space-y-3 border-t border-zinc-900">
          <h2 className="font-mono text-xs tracking-[0.2em] uppercase text-[#00e5ff] flex items-center gap-2">
            <FileText className="w-4 h-4" />
            RECENT MEETING ARCHIVE ({meetings.length})
          </h2>
          <div className="space-y-3">
            {meetings.map((mt) => (
              <div
                key={mt.id}
                className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{mt.title}</span>
                  <span className="font-mono text-[10px] text-zinc-500">
                    {new Date(mt.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-zinc-300">{mt.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
