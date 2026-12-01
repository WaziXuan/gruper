import { defineBackground } from "wxt/utils/define-background";
import { MLCEngine } from "@mlc-ai/web-llm";
import {
  applyGroups,
  buildGroupingRequest,
  extractJson,
  getCurrentTabs,
  getProviderConfig,
  remapTabIds,
  toMessage,
} from "@/utils/config";
import { GROUPING_STATE_KEY, type GroupingMessage, type GroupingState } from "@/utils/grouping";
import { chatCompletion } from "@/utils/openrouter";
import { appendDebugEntry, isDebugMode, type DebugEntry } from "@/utils/debugLog";

export default defineBackground({
  type: "module",

  main() {
    let engine: MLCEngine | undefined;
    let loadedModel: string | undefined;
    let state: GroupingState | null | undefined;
    let pendingWrite = Promise.resolve();
    let badgeTimeout: ReturnType<typeof setTimeout> | undefined;

    function publish(next: GroupingState | null) {
      state = next;
      pendingWrite = pendingWrite
        .then(() => chrome.storage.session.set({ [GROUPING_STATE_KEY]: next }))
        .catch((err) => console.error("[Gruper] Could not save grouping status:", err));
    }

    async function getState(): Promise<GroupingState | null> {
      if (state !== undefined) return state;
      const stored = await chrome.storage.session.get(GROUPING_STATE_KEY);
      if (state !== undefined) return state;
      const previous = stored[GROUPING_STATE_KEY] as GroupingState | null | undefined;
      if (previous?.phase === "running") {
        const interrupted: GroupingState = {
          phase: "failed",
          text: "Chrome stopped the background task. Run grouping again.",
          windowId: previous.windowId,
        };
        publish(interrupted);
        return interrupted;
      }
      state = previous ?? null;
      return state;
    }

    function setBadge(text: string, color: string) {
      void chrome.action.setBadgeText({ text }).catch(console.error);
      void chrome.action.setBadgeBackgroundColor({ color }).catch(console.error);
    }

    async function groupTabs(windowId: number | undefined, additionalPrompt: string, fromShortcut: boolean) {
      clearTimeout(badgeTimeout);
      setBadge("…", "#6366f1");
      // Calling an extension API during a pending run resets the worker's idle timer.
      const keepAlive = setInterval(() => {
        void chrome.runtime.getPlatformInfo().catch(console.error);
      }, 20_000);

      const runStartedMs = Date.now();
      const debug: DebugEntry | undefined = (await isDebugMode())
        ? {
            id: `${runStartedMs}`,
            timestamp: new Date(runStartedMs).toISOString(),
            durationMs: 0,
            provider: "",
            model: "",
            tabCount: 0,
            additionalPrompt,
            messages: [],
            attempts: [],
          }
        : undefined;

      try {
        const tabs = await getCurrentTabs(windowId);
        windowId ??= tabs[0]?.windowId;
        if (tabs.length === 0) {
          publish({ phase: "done", windowId, text: "No ungrouped tabs", groups: [] });
          return;
        }

        const config = await getProviderConfig();
        const { messages, idMap } = buildGroupingRequest(tabs, additionalPrompt);
        const groupingText = `Grouping ${tabs.length} tabs…`;
        let raw: string;

        if (debug) {
          debug.provider = config.provider;
          debug.model = config.provider === "openrouter" ? config.openrouterModel : config.model;
          debug.tabCount = tabs.length;
          debug.messages = messages;
        }

        if (config.provider === "openrouter") {
          if (!config.openrouterApiKey) throw new Error("OpenRouter API key not set. Click Model to configure.");
          publish({ phase: "running", windowId, text: groupingText });
          raw = await chatCompletion(config.openrouterApiKey, config.openrouterModel, messages, {
            temperature: 0.3,
            onAttempt: debug ? (attempt) => debug.attempts.push(attempt) : undefined,
          });
        } else {
          const localEngine = engine ??= new MLCEngine();
          const generate = async () => {
            if (loadedModel !== config.model) {
              publish({ phase: "running", windowId, text: "Loading local model…" });
              let lastPct = -1;
              localEngine.setInitProgressCallback(({ progress, text }) => {
                const pct = Math.round(progress * 100);
                if (pct === lastPct) return;
                lastPct = pct;
                publish({ phase: "running", windowId, text: "Loading local model…", progress: { pct, label: text } });
              });
              loadedModel = undefined;
              try {
                await localEngine.reload(config.model);
                loadedModel = config.model;
              } finally {
                localEngine.setInitProgressCallback(undefined);
              }
            }
            publish({ phase: "running", windowId, text: groupingText });
            const attemptStartedMs = Date.now();
            const reply = await localEngine.chat.completions.create({
              messages,
              temperature: 0.3,
              max_tokens: 1024,
            });
            const content = reply.choices[0]?.message.content ?? "";
            debug?.attempts.push({
              startedAt: new Date(attemptStartedMs).toISOString(),
              durationMs: Date.now() - attemptStartedMs,
              finishReason: reply.choices[0]?.finish_reason ?? undefined,
              content,
              reasoning: "",
              usage: reply.usage,
            });
            return content;
          };
          try {
            raw = await generate();
          } catch (err) {
            const message = toMessage(err);
            if (!loadedModel || (!message.includes("Model not loaded") && !message.includes("BindingError"))) throw err;
            loadedModel = undefined;
            raw = await generate();
          }
        }

        const originalUrls = new Map(tabs.map((tab) => [tab.id, tab.url]));
        const currentTabs = (await getCurrentTabs(windowId)).filter((tab) =>
          originalUrls.has(tab.id) && originalUrls.get(tab.id) === tab.url
        );
        const groups = await applyGroups(remapTabIds(extractJson(raw).groups, idMap), currentTabs);
        if (debug) {
          const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
          debug.groups = groups.map((g) => ({
            name: g.name,
            color: g.color,
            tabs: g.tabIds.map((id) => ({
              id,
              title: tabsById.get(id)?.title ?? "",
              url: tabsById.get(id)?.url ?? "",
            })),
          }));
        }
        const text = groups.length > 0
          ? `Done — ${groups.length} group${groups.length === 1 ? "" : "s"} created`
          : "No groups were created";
        publish({ phase: "done", windowId, text, groups });
        setBadge(groups.length > 0 ? "✓" : "!", groups.length > 0 ? "#22c55e" : "#f59e0b");
        if (fromShortcut) {
          void chrome.notifications.create({
            type: "basic",
            iconUrl: chrome.runtime.getURL("/icons/icon128.png"),
            title: "Gruper",
            message: text,
          }).catch(console.error);
        }
      } catch (err) {
        console.error("[Gruper] Background grouping failed:", err);
        const text = toMessage(err);
        if (debug) debug.error = text;
        publish({ phase: "failed", windowId, text });
        setBadge("!", "#ef4444");
        if (fromShortcut) {
          void chrome.notifications.create({
            type: "basic",
            iconUrl: chrome.runtime.getURL("/icons/icon128.png"),
            title: "Gruper",
            message: text,
          }).catch(console.error);
        }
      } finally {
        if (debug) {
          debug.durationMs = Date.now() - runStartedMs;
          await appendDebugEntry(debug).catch((err) => console.error("[Gruper] Could not save debug log:", err));
        }
        clearInterval(keepAlive);
        badgeTimeout = setTimeout(() => {
          void chrome.action.setBadgeText({ text: "" }).catch(console.error);
        }, 3_000);
      }
    }

    function startGrouping(windowId?: number, additionalPrompt = "", fromShortcut = false) {
      if (state?.phase !== "running") {
        publish({ phase: "running", windowId, text: "Finding ungrouped tabs…" });
        void groupTabs(windowId, additionalPrompt, fromShortcut);
      }
      return state;
    }

    chrome.runtime.onMessage.addListener((message: GroupingMessage, _sender, sendResponse) => {
      if (message?.type === "gruper:start-grouping") {
        sendResponse(startGrouping(message.windowId, message.additionalPrompt));
      } else if (message?.type === "gruper:get-grouping-state") {
        void getState().then(sendResponse, () => sendResponse(null));
        return true;
      } else if (message?.type === "gruper:dismiss-grouping-result") {
        if (state && state.phase !== "running" && (state.windowId == null || state.windowId === message.windowId)) {
          publish(null);
        }
        sendResponse(null);
      }
    });

    // Self-update for unpacked installs: an outside job rebuilds into this folder and
    // writes version.json last. When its build ID differs from the one baked into
    // this bundle, reload — but never in the middle of a grouping run.
    const UPDATE_ALARM = "gruper-check-update";
    void chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 1 });
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name !== UPDATE_ALARM || state?.phase === "running") return;
      void fetch(chrome.runtime.getURL("/version.json"), { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : undefined))
        .then((info: { buildId?: string } | undefined) => {
          if (info?.buildId && info.buildId !== __BUILD_ID__) chrome.runtime.reload();
        })
        .catch(() => undefined); // no version.json (e.g. dev mode) — nothing to do
    });

    chrome.commands.onCommand.addListener((command, tab) => {
      if (command === "group-tabs") startGrouping(tab?.windowId, "", true);
    });
  },
});
