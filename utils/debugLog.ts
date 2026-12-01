// utils/debugLog.ts
//
// Optional debug log: when "debug mode" is on, every grouping run saves what was
// sent to the model, what came back (including reasoning when the provider returns
// it), timings and the resulting groups. Stored in chrome.storage.local.

export const DEBUG_MODE_KEY = "debugMode";
export const DEBUG_LOG_KEY = "debugLog";
const MAX_ENTRIES = 20;

export interface DebugAttempt {
  startedAt: string;
  durationMs: number;
  /** The `reasoning` request parameter used for this attempt (OpenRouter only). */
  reasoningParam?: unknown;
  finishReason?: string;
  /** The model's final answer text. */
  content: string;
  /** Reasoning / thinking text, if the provider returned any. */
  reasoning: string;
  usage?: unknown;
  httpError?: string;
}

export interface DebugEntry {
  id: string;
  timestamp: string;
  durationMs: number;
  provider: string;
  model: string;
  tabCount: number;
  additionalPrompt: string;
  messages: { role: string; content: string }[];
  attempts: DebugAttempt[];
  groups?: { name: string; color: string; tabs: { id: number; title: string; url: string }[] }[];
  error?: string;
}

export async function isDebugMode(): Promise<boolean> {
  try {
    const stored = await chrome.storage.local.get(DEBUG_MODE_KEY);
    return stored[DEBUG_MODE_KEY] === true;
  } catch {
    return false;
  }
}

export async function setDebugMode(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [DEBUG_MODE_KEY]: on });
}

export async function getDebugLog(): Promise<DebugEntry[]> {
  const stored = await chrome.storage.local.get(DEBUG_LOG_KEY);
  return Array.isArray(stored[DEBUG_LOG_KEY]) ? (stored[DEBUG_LOG_KEY] as DebugEntry[]) : [];
}

export async function appendDebugEntry(entry: DebugEntry): Promise<void> {
  const log = await getDebugLog();
  log.unshift(entry); // newest first
  await chrome.storage.local.set({ [DEBUG_LOG_KEY]: log.slice(0, MAX_ENTRIES) });
}

export async function clearDebugLog(): Promise<void> {
  await chrome.storage.local.remove(DEBUG_LOG_KEY);
}
