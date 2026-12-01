<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
  forgetOwnGroups,
  getCurrentTabs,
  getOwnGroupIds,
  getProviderConfig,
  saveProviderConfig,
  toMessage,
  type ProviderConfig,
} from "@/utils/config";
import { GROUPING_STATE_KEY, type GroupingMessage, type GroupingState } from "@/utils/grouping";
import StatusDot from "@/components/StatusDot.vue";
import ProgressBar from "@/components/ProgressBar.vue";
import GroupItem from "@/components/GroupItem.vue";
import ModelPicker from "@/components/ModelPicker.vue";
import DebugLog from "@/components/DebugLog.vue";

const windowId = ref<number>();
const config = ref<ProviderConfig>();
const tabCount = ref<number | null>(null);
const requestPending = ref(false);
const grouping = ref<GroupingState | null>(null);
const actionError = ref("");
const readyText = ref("");
const showModelPicker = ref(false);
const showDebug = ref(false);
const useAdditionalPrompt = ref(false);
const additionalPrompt = ref("");
let stateVersion = 0;

const working = computed(() => requestPending.value || grouping.value?.phase === "running");
const windowGrouping = computed(() => {
  const current = grouping.value;
  return current?.windowId == null || current.windowId === windowId.value ? current : null;
});
const groups = computed(() => windowGrouping.value?.phase === "done" ? windowGrouping.value.groups : []);
const progress = computed(() => grouping.value?.phase === "running" ? grouping.value.progress : undefined);
const modelError = computed(() => config.value?.provider === "openrouter" && !config.value.openrouterApiKey
  ? "OpenRouter API key not set. Click Model to configure."
  : "");
const error = computed(() => actionError.value || modelError.value
  || (windowGrouping.value?.phase === "failed" ? windowGrouping.value.text : ""));
const status = computed(() => {
  if (working.value) return "working";
  if (error.value) return "error";
  return config.value ? "ready" : "loading";
});
const statusText = computed(() => {
  if (requestPending.value) return "Starting background grouping…";
  if (grouping.value?.phase === "running") return grouping.value.text;
  if (error.value) return "Something went wrong";
  return readyText.value || windowGrouping.value?.text || (config.value ? "Ready to group" : "Initializing…");
});
const modelBadge = computed(() => config.value?.provider === "openrouter"
  ? config.value.openrouterModel.split("/").pop()
  : config.value?.model.split("-").slice(0, 3).join("-").toLowerCase());

async function refreshTabCount() {
  tabCount.value = (await getCurrentTabs(windowId.value)).length;
}

function onStorageChange(changes: { [key: string]: chrome.storage.StorageChange }, area: string) {
  if (area !== "session" || !changes[GROUPING_STATE_KEY]) return;
  stateVersion++;
  grouping.value = (changes[GROUPING_STATE_KEY].newValue as GroupingState | null | undefined) ?? null;
  if (grouping.value?.phase === "running") {
    readyText.value = "";
  } else if (windowGrouping.value?.phase === "done") {
    useAdditionalPrompt.value = false;
    additionalPrompt.value = "";
    void refreshTabCount().catch((err) => { actionError.value = toMessage(err); });
  }
}

async function doGroupTabs() {
  if (working.value) return;
  actionError.value = "";
  readyText.value = "";
  requestPending.value = true;
  const version = stateVersion;
  try {
    const message: GroupingMessage = {
      type: "gruper:start-grouping",
      windowId: windowId.value,
      additionalPrompt: useAdditionalPrompt.value ? additionalPrompt.value : "",
    };
    const started = await chrome.runtime.sendMessage(message) as GroupingState;
    if (stateVersion === version) grouping.value = started;
  } catch (err) {
    actionError.value = toMessage(err);
  } finally {
    requestPending.value = false;
  }
}

/** onlyOwn: ungroup just the groups Gruper created (this browser session); otherwise every group in the window. */
async function handleClearGroups(onlyOwn: boolean) {
  if (working.value) return;
  actionError.value = "";
  try {
    const allGroups = await chrome.tabGroups.query({ windowId: windowId.value ?? chrome.windows.WINDOW_ID_CURRENT });
    const ownIds = onlyOwn ? new Set(await getOwnGroupIds()) : undefined;
    const tabGroups = ownIds ? allGroups.filter((g) => ownIds.has(g.id)) : allGroups;
    for (const group of tabGroups) {
      const tabs = await chrome.tabs.query({ groupId: group.id });
      const ids = tabs.flatMap((tab) => tab.id == null ? [] : [tab.id]);
      if (ids.length > 0) await chrome.tabs.ungroup(ids as [number, ...number[]]);
    }
    await forgetOwnGroups(tabGroups.map((g) => g.id));
    const message: GroupingMessage = { type: "gruper:dismiss-grouping-result", windowId: windowId.value };
    await chrome.runtime.sendMessage(message);
    await refreshTabCount();
    readyText.value = onlyOwn
      ? (tabGroups.length ? "Gruper's groups cleared" : "No Gruper groups to clear")
      : "All groups cleared";
  } catch (err) {
    actionError.value = toMessage(err);
  }
}

async function onApplyConfig(next: Partial<ProviderConfig>) {
  showModelPicker.value = false;
  actionError.value = "";
  try {
    await saveProviderConfig(next);
    config.value = await getProviderConfig();
    await refreshTabCount();
  } catch (err) {
    actionError.value = toMessage(err);
  }
}

onMounted(async () => {
  chrome.storage.onChanged.addListener(onStorageChange);
  const version = stateVersion;
  try {
    const message: GroupingMessage = { type: "gruper:get-grouping-state" };
    const [currentWindow, settings, previous] = await Promise.all([
      chrome.windows.getCurrent(),
      getProviderConfig(),
      chrome.runtime.sendMessage(message) as Promise<GroupingState | null>,
    ]);
    windowId.value = currentWindow.id;
    config.value = settings;
    if (stateVersion === version) grouping.value = previous;
    await refreshTabCount();
  } catch (err) {
    actionError.value = toMessage(err);
  }
});

onUnmounted(() => chrome.storage.onChanged.removeListener(onStorageChange));
</script>

<template>
  <div v-if="!showModelPicker && !showDebug" class="w-popup bg-bg text-text font-sans text-sm leading-normal antialiased">
    <!-- Header -->
    <header class="flex items-center justify-between px-4 pt-3.5 pb-3 border-b border-divider">
      <div class="flex items-center gap-2.5">
        <div class="size-6 rounded-md bg-accent flex items-center justify-center text-sm text-white">&#x2B21;</div>
        <span class="text-sm font-semibold tracking-tight">Gruper</span>
      </div>
      <span class="text-2xs text-text-secondary bg-surface border border-divider px-2 py-0.5 rounded font-medium">
        {{ modelBadge }}
      </span>
    </header>

    <!-- Status -->
    <div class="flex items-center gap-2 px-4 py-2.5 border-b border-divider min-h-10">
      <StatusDot :state="status" />
      <span class="text-text-secondary text-xs flex-1 truncate">{{ statusText }}</span>
    </div>

    <!-- Progress -->
    <ProgressBar v-if="progress" :pct="progress.pct" :label="progress.label" />

    <!-- Tab count -->
    <div v-if="tabCount != null" class="px-4 py-2.5 text-text-secondary text-xs border-b border-divider">
      <span class="text-text font-semibold">{{ tabCount }}</span>
      ungrouped tab{{ tabCount !== 1 ? "s" : "" }}
    </div>

    <!-- Action -->
    <div class="flex flex-col gap-2.5 px-4 py-3.5">
      <label class="flex items-center gap-2 text-xs text-text-secondary">
        <input v-model="useAdditionalPrompt" type="checkbox" :disabled="working" class="accent-accent" />
        Add instructions for this run
      </label>
      <textarea
        v-if="useAdditionalPrompt"
        v-model="additionalPrompt"
        :disabled="working"
        rows="3"
        aria-label="Additional grouping instructions"
        placeholder="e.g. Put Moodle and course pages in a Coursework group"
        class="w-full resize-y rounded-md border border-divider bg-surface px-2.5 py-2 text-xs text-text placeholder:text-muted focus:border-accent focus:outline-none"
      ></textarea>
      <button :disabled="!config || !!modelError || working" class="btn-primary" @click="doGroupTabs">
        {{ working ? "Working..." : "Group Tabs" }}
      </button>
    </div>

    <!-- Error -->
    <div
      v-if="error"
      class="mx-4 mb-3 p-2.5 bg-danger/8 border border-danger/18 rounded-md text-danger text-2xs whitespace-pre-wrap max-h-36 overflow-y-auto"
    >
      {{ error }}
    </div>

    <!-- Results -->
    <div v-if="groups.length" class="border-t border-divider">
      <div class="px-4 pt-2.5 pb-1.5 text-muted text-2xs font-semibold tracking-wider uppercase">Groups Applied</div>
      <div class="px-4 pb-3.5 flex flex-col gap-1">
        <GroupItem v-for="g in groups" :key="g.name" :group="g" />
      </div>
    </div>

    <!-- Footer -->
    <footer class="px-4 py-2 pb-3 border-t border-divider flex items-center justify-between">
      <div class="flex items-center gap-3">
        <button :disabled="working" class="footer-link" title="Ungroup only the groups Gruper created" @click="handleClearGroups(true)">Clear groups</button>
        <button :disabled="working" class="footer-link" title="Ungroup every tab group in this window" @click="handleClearGroups(false)">Clear all groups</button>
      </div>
      <div class="flex items-center gap-3">
        <button class="footer-link" @click="showDebug = true">Debug</button>
        <button :disabled="working" class="footer-link" @click="showModelPicker = true">Model</button>
      </div>
    </footer>
  </div>

  <!-- Model picker (replaces main UI) -->
  <ModelPicker v-if="showModelPicker" @apply="onApplyConfig" @close="showModelPicker = false" />

  <!-- Debug log (replaces main UI) -->
  <DebugLog v-if="showDebug" @close="showDebug = false" />
</template>

<style scoped>
@reference "./style.css";

.btn-primary {
  @apply w-full py-2.5 px-4 bg-accent text-white border-none rounded-lg font-sans text-sm font-semibold cursor-pointer;
  @apply transition-all duration-150;
  @apply hover:enabled:bg-accent-hover hover:enabled:shadow-glow-accent-lg;
  @apply active:enabled:scale-98;
  @apply disabled:opacity-35 disabled:cursor-not-allowed;
}

.footer-link {
  @apply text-[11px] text-muted cursor-pointer transition-colors hover:text-text-secondary bg-transparent border-none p-0;
  @apply disabled:opacity-35 disabled:cursor-not-allowed;
}
</style>
