<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import {
  DEBUG_LOG_KEY,
  clearDebugLog,
  getDebugLog,
  isDebugMode,
  setDebugMode,
  type DebugEntry,
} from "@/utils/debugLog";

const emit = defineEmits<{ close: [] }>();

const enabled = ref(false);
const entries = ref<DebugEntry[]>([]);
const copied = ref("");

async function refresh() {
  entries.value = await getDebugLog();
}

function onStorageChange(changes: { [key: string]: chrome.storage.StorageChange }, area: string) {
  if (area === "local" && changes[DEBUG_LOG_KEY]) void refresh();
}

onMounted(async () => {
  enabled.value = await isDebugMode();
  await refresh();
  chrome.storage.onChanged.addListener(onStorageChange);
});
onUnmounted(() => chrome.storage.onChanged.removeListener(onStorageChange));

async function toggle() {
  await setDebugMode(enabled.value);
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { hour12: false });
}

function fmtSecs(ms: number) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function summary(e: DebugEntry) {
  const result = e.error ? "failed" : `${e.groups?.length ?? 0} groups`;
  return `${fmtTime(e.timestamp)} · ${e.model.split("/").pop()} · ${fmtSecs(e.durationMs)} · ${e.tabCount} tabs · ${result}`;
}

function entryText(e: DebugEntry) {
  return JSON.stringify(e, null, 2);
}

async function copyEntry(e: DebugEntry) {
  await navigator.clipboard.writeText(entryText(e));
  copied.value = e.id;
  setTimeout(() => (copied.value = ""), 1500);
}

function downloadAll() {
  const blob = new Blob([JSON.stringify(entries.value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `gruper-debug-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function clearAll() {
  await clearDebugLog();
  await refresh();
}
</script>

<template>
  <div class="bg-bg p-4 w-popup text-text font-sans text-sm antialiased">
    <div class="flex items-center justify-between mb-3">
      <div class="text-sm font-semibold text-text">Debug log</div>
      <button
        class="text-[11px] text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none p-0"
        @click="emit('close')"
      >
        Back
      </button>
    </div>

    <label class="flex items-center gap-2 text-xs text-text-secondary mb-1">
      <input v-model="enabled" type="checkbox" class="accent-accent" @change="toggle" />
      Record debug log
    </label>
    <div class="text-[10px] text-muted mb-3">
      Saves each run's input, the model's reasoning and answer, timestamps and the final groups.
      Stored locally in this browser (last 20 runs). Tab titles and URLs are included.
    </div>

    <div class="flex gap-2 mb-3">
      <button
        :disabled="!entries.length"
        class="flex-1 py-1.5 text-xs rounded-md bg-accent text-white border-none cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        @click="downloadAll"
      >
        Download JSON
      </button>
      <button
        :disabled="!entries.length"
        class="flex-1 py-1.5 text-xs text-muted bg-transparent border border-divider rounded-md cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        @click="clearAll"
      >
        Clear
      </button>
    </div>

    <div v-if="!entries.length" class="text-xs text-muted">No runs recorded yet.</div>

    <div class="flex flex-col gap-1.5 max-h-96 overflow-y-auto">
      <details v-for="e in entries" :key="e.id" class="border border-divider rounded-md bg-surface">
        <summary class="px-2.5 py-2 text-[11px] cursor-pointer" :class="e.error ? 'text-danger' : 'text-text-secondary'">
          {{ summary(e) }}
        </summary>
        <div class="px-2.5 pb-2.5 flex flex-col gap-2 text-[11px]">
          <div v-if="e.error" class="text-danger whitespace-pre-wrap">{{ e.error }}</div>

          <div v-if="e.groups?.length">
            <div class="text-muted uppercase tracking-wider text-[10px] mb-1">Groups</div>
            <div v-for="g in e.groups" :key="g.name" class="mb-1">
              <span class="font-semibold">{{ g.name }}</span>
              <span class="text-muted"> ({{ g.color }})</span>
              <div v-for="t in g.tabs" :key="t.id" class="text-text-secondary truncate pl-2">· {{ t.title || t.url }}</div>
            </div>
          </div>

          <div v-for="(a, i) in e.attempts" :key="i" class="border-t border-divider pt-2">
            <div class="text-muted uppercase tracking-wider text-[10px] mb-1">
              Attempt {{ i + 1 }} · {{ fmtTime(a.startedAt) }} · {{ fmtSecs(a.durationMs) }}
              <template v-if="a.finishReason"> · {{ a.finishReason }}</template>
            </div>
            <div v-if="a.reasoningParam" class="text-text-secondary font-mono">
              reasoning: {{ JSON.stringify(a.reasoningParam) }}
            </div>
            <div v-if="a.usage" class="text-text-secondary font-mono break-all">usage: {{ JSON.stringify(a.usage) }}</div>
            <div v-if="a.httpError" class="text-danger whitespace-pre-wrap">{{ a.httpError }}</div>
            <details v-if="a.reasoning" class="mt-1">
              <summary class="cursor-pointer text-text-secondary">Reasoning ({{ a.reasoning.length }} chars)</summary>
              <pre class="whitespace-pre-wrap break-words max-h-48 overflow-y-auto font-mono text-[10px] mt-1">{{ a.reasoning }}</pre>
            </details>
            <div v-else class="text-muted mt-1">No reasoning text returned by the provider.</div>
            <details class="mt-1">
              <summary class="cursor-pointer text-text-secondary">Output ({{ a.content.length }} chars)</summary>
              <pre class="whitespace-pre-wrap break-words max-h-48 overflow-y-auto font-mono text-[10px] mt-1">{{ a.content }}</pre>
            </details>
          </div>

          <details class="border-t border-divider pt-2">
            <summary class="cursor-pointer text-text-secondary">Input sent to the model</summary>
            <div v-for="(m, i) in e.messages" :key="i" class="mt-1">
              <div class="text-muted uppercase tracking-wider text-[10px]">{{ m.role }}</div>
              <pre class="whitespace-pre-wrap break-words max-h-48 overflow-y-auto font-mono text-[10px]">{{ m.content }}</pre>
            </div>
          </details>

          <button
            class="self-start text-[11px] text-muted hover:text-text-secondary cursor-pointer bg-transparent border-none p-0"
            @click="copyEntry(e)"
          >
            {{ copied === e.id ? "Copied" : "Copy this run as JSON" }}
          </button>
        </div>
      </details>
    </div>
  </div>
</template>
