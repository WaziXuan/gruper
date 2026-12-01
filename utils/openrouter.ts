// utils/openrouter.ts
//
// Minimal OpenRouter API client using the OpenAI-compatible chat completions endpoint.

import type { DebugAttempt } from "@/utils/debugLog";

const BASE_URL = "https://openrouter.ai/api/v1";

interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatCompletionResponse {
  choices: {
    message: {
      content: string;
      reasoning?: string | null;
      reasoning_details?: { text?: string; summary?: string }[];
    };
    finish_reason?: string;
  }[];
  usage?: unknown;
}

function extractReasoning(message: ChatCompletionResponse["choices"][number]["message"] | undefined): string {
  if (!message) return "";
  if (typeof message.reasoning === "string" && message.reasoning) return message.reasoning;
  if (Array.isArray(message.reasoning_details)) {
    return message.reasoning_details
      .map((d) => d.text ?? d.summary ?? "")
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export async function chatCompletion(
  apiKey: string,
  model: string,
  messages: Message[],
  options: {
    temperature?: number;
    max_tokens?: number;
    /** Called after every request attempt (used by the debug log). */
    onAttempt?: (attempt: DebugAttempt) => void;
  } = {},
): Promise<string> {
  // Grouping is a simple classification task, so start with reasoning off — several
  // models (Nemotron 3.5, ERNIE 5.5) otherwise burn the whole max_tokens budget
  // thinking and get cut off. If a model refuses to run without reasoning, or still
  // runs out of tokens, fall back to low-effort reasoning.
  const attempts: Record<string, unknown>[] = [
    { enabled: false },
    { effort: "low" },
  ];
  const MAX_RATE_LIMIT_RETRIES = 3;
  let rateLimitRetries = 0;

  for (let i = 0; i < attempts.length; i++) {
    const startedMs = Date.now();
    const startedAt = new Date(startedMs).toISOString();
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://github.com/nicedoctor/gruper",
        "X-Title": "Gruper",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.3,
        // Reasoning tokens count against max_tokens — leave headroom so the
        // JSON isn't cut off.
        max_tokens: options.max_tokens ?? 8192,
        reasoning: attempts[i],
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      options.onAttempt?.({
        startedAt,
        durationMs: Date.now() - startedMs,
        reasoningParam: attempts[i],
        content: "",
        reasoning: "",
        httpError: `${res.status}: ${body}`,
      });
      // Free models share upstream rate limits (e.g. tokens per minute). Wait and
      // retry the same attempt a few times instead of failing the whole run.
      if (res.status === 429 && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter, 60) * 1000
          : 5000 * 2 ** rateLimitRetries; // 5s, 10s, 20s
        rateLimitRetries++;
        await new Promise((r) => setTimeout(r, waitMs));
        i--; // repeat this attempt
        continue;
      }
      // A model that can't run with reasoning disabled: try the next setting.
      if (res.status === 400 && i < attempts.length - 1) continue;
      throw new Error(`OpenRouter API error (${res.status}): ${body}`);
    }

    const data: ChatCompletionResponse = await res.json();
    const choice = data.choices[0];
    options.onAttempt?.({
      startedAt,
      durationMs: Date.now() - startedMs,
      reasoningParam: attempts[i],
      finishReason: choice?.finish_reason,
      content: choice?.message?.content ?? "",
      reasoning: extractReasoning(choice?.message),
      usage: data.usage,
    });

    if (choice?.finish_reason === "length") {
      if (i < attempts.length - 1) continue;
      throw new Error("Model response was cut off before finishing. Try a different model or fewer tabs.");
    }
    return choice?.message?.content ?? "";
  }
  return "";
}
