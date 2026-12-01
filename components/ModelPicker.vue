<script setup lang="ts">
import { ref, onMounted } from "vue";
import {
  AVAILABLE_MODELS,
  POPULAR_OPENROUTER_MODELS,
  getProviderConfig,
  saveProviderConfig,
  type Provider,
  type ModelOption,
} from "@/utils/config";

const emit = defineEmits<{
  apply: [config: { provider: Provider; model?: string; openrouterApiKey?: string; openrouterModel?: string; customModels?: string[]; blacklist?: string[] }];
  close: [];
}>();

const provider = ref<Provider>("local");
const localModel = ref("");
const apiKey = ref("");
const openrouterModel = ref("");
const customModels = ref<string[]>([]);
const newModel = ref("");
const showApiKey = ref(false);
const blacklist = ref("");

onMounted(async () => {
  const config = await getProviderConfig();
  provider.value = config.provider;
  localModel.value = config.model;
  apiKey.value = config.openrouterApiKey;
  openrouterModel.value = config.openrouterModel;
  blacklist.value = config.blacklist.join("\n");
  customModels.value = [...config.customModels];
  // Keep a previously typed-in model: if the saved model is neither popular nor
  // already saved, add it to the saved list.
  const current = config.openrouterModel;
  if (current && !POPULAR_OPENROUTER_MODELS.includes(current) && !customModels.value.includes(current)) {
    customModels.value.push(current);
  }
});

function selectOpenRouterModel(model: string) {
  openrouterModel.value = model;
}

function addCustomModel() {
  const id = newModel.value.trim();
  if (!id) return;
  if (!POPULAR_OPENROUTER_MODELS.includes(id) && !customModels.value.includes(id)) {
    customModels.value.push(id);
  }
  openrouterModel.value = id;
  newModel.value = "";
  // Persist right away so the list survives closing the popup without pressing Save.
  void saveProviderConfig({ customModels: [...customModels.value] });
}

function removeCustomModel(id: string) {
  customModels.value = customModels.value.filter((m) => m !== id);
  if (openrouterModel.value === id) {
    openrouterModel.value = customModels.value[0] ?? POPULAR_OPENROUTER_MODELS[0];
  }
  void saveProviderConfig({ customModels: [...customModels.value] });
}

function save() {
  // Don't lose a model ID that was typed but not added yet.
  if (newModel.value.trim()) addCustomModel();
  const blacklistEntries = blacklist.value
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (provider.value === "openrouter") {
    emit("apply", {
      provider: "openrouter",
      openrouterApiKey: apiKey.value,
      openrouterModel: openrouterModel.value,
      customModels: customModels.value,
      blacklist: blacklistEntries,
    });
  } else {
    emit("apply", {
      provider: "local",
      model: localModel.value,
      customModels: customModels.value,
      blacklist: blacklistEntries,
    });
  }
}
</script>

<template>
  <div class="bg-bg p-4 w-popup text-text font-sans text-sm antialiased">
      <div class="text-sm font-semibold text-text mb-3">Settings</div>

      <!-- Provider toggle -->
      <div class="flex rounded-md border border-divider overflow-hidden mb-4">
        <button
          class="flex-1 py-1.5 text-xs font-medium transition-colors border-none cursor-pointer"
          :class="provider === 'local' ? 'bg-accent/15 text-accent' : 'bg-bg text-muted hover:text-text-secondary'"
          @click="provider = 'local'"
        >
          Local (WebLLM)
        </button>
        <button
          class="flex-1 py-1.5 text-xs font-medium transition-colors border-none cursor-pointer"
          :class="provider === 'openrouter' ? 'bg-accent/15 text-accent' : 'bg-bg text-muted hover:text-text-secondary'"
          @click="provider = 'openrouter'"
        >
          OpenRouter
        </button>
      </div>

      <!-- Local model list -->
      <template v-if="provider === 'local'">
        <div class="text-[10px] text-muted mb-2">Runs entirely in your browser via WebGPU.</div>
        <div class="flex flex-col gap-1.5">
          <button
            v-for="model in AVAILABLE_MODELS"
            :key="model.id"
            class="w-full flex justify-between items-center px-3 py-2 rounded-md text-xs border transition-colors cursor-pointer"
            :class="model.id === localModel
              ? 'bg-accent/15 border-accent/30 text-accent'
              : 'bg-bg border-divider text-text-secondary hover:bg-surface-hover hover:text-text'"
            @click="localModel = model.id"
          >
            <span>{{ model.id }}</span>
            <span v-if="model.tag" class="text-[10px] text-accent/70">{{ model.tag }}</span>
          </button>
        </div>
      </template>

      <!-- OpenRouter config -->
      <template v-else>
        <div class="text-[10px] text-muted mb-3">Use any model via OpenRouter's API.</div>

        <!-- API Key -->
        <label class="block mb-3">
          <span class="text-[10px] text-muted font-medium uppercase tracking-wider">API Key</span>
          <div class="relative mt-1">
            <input
              v-model="apiKey"
              :type="showApiKey ? 'text' : 'password'"
              placeholder="sk-or-..."
              class="w-full pl-3 pr-[36px] py-2 bg-bg border border-divider rounded-md text-xs text-text placeholder-muted/50 focus:outline-none focus:border-accent/50"
            />
            <button
              class="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted hover:text-text-secondary bg-transparent border-none cursor-pointer"
              @click="showApiKey = !showApiKey"
            >
              {{ showApiKey ? 'hide' : 'show' }}
            </button>
          </div>
        </label>

        <!-- Model selection -->
        <div class="mb-2">
          <span class="text-[10px] text-muted font-medium uppercase tracking-wider">Model</span>
        </div>
        <div class="flex flex-col gap-1.5 mb-2">
          <button
            v-for="model in POPULAR_OPENROUTER_MODELS"
            :key="model"
            class="w-full text-left px-3 py-2 rounded-md text-xs border transition-colors cursor-pointer"
            :class="model === openrouterModel
              ? 'bg-accent/15 border-accent/30 text-accent'
              : 'bg-bg border-divider text-text-secondary hover:bg-surface-hover hover:text-text'"
            @click="selectOpenRouterModel(model)"
          >
            {{ model }}
          </button>
        </div>

        <!-- Saved custom models -->
        <div v-if="customModels.length" class="mb-2">
          <span class="text-[10px] text-muted font-medium uppercase tracking-wider">My models</span>
        </div>
        <div v-if="customModels.length" class="flex flex-col gap-1.5 mb-2">
          <div
            v-for="model in customModels"
            :key="model"
            class="flex items-stretch rounded-md border transition-colors"
            :class="model === openrouterModel
              ? 'bg-accent/15 border-accent/30 text-accent'
              : 'bg-bg border-divider text-text-secondary hover:bg-surface-hover hover:text-text'"
          >
            <button
              class="flex-1 text-left px-3 py-2 text-xs cursor-pointer bg-transparent border-none text-inherit break-all"
              @click="selectOpenRouterModel(model)"
            >
              {{ model }}
            </button>
            <button
              class="px-3 text-xs text-muted hover:text-danger cursor-pointer bg-transparent border-none"
              :aria-label="`Remove ${model}`"
              @click="removeCustomModel(model)"
            >
              &#x2715;
            </button>
          </div>
        </div>

        <!-- Add a custom model -->
        <div class="flex gap-1.5">
          <input
            v-model="newModel"
            placeholder="add a model id, e.g. vendor/name:free"
            class="flex-1 min-w-0 px-3 py-2 bg-bg border border-divider rounded-md text-xs text-text placeholder-muted/50 focus:outline-none focus:border-accent/50"
            @keydown.enter="addCustomModel"
          />
          <button
            :disabled="!newModel.trim()"
            class="px-3 text-xs rounded-md bg-accent text-white border-none cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            @click="addCustomModel"
          >
            Add
          </button>
        </div>
      </template>

      <!-- Blacklist -->
      <div class="mt-4 pt-4 border-t border-divider">
        <span class="text-[10px] text-muted font-medium uppercase tracking-wider">Ignore tabs (URL contains)</span>
        <div class="text-[10px] text-muted mt-1 mb-1.5">
          One per line. Useful for pinned tabs in browsers that don't expose them (e.g. Dia).
        </div>
        <textarea
          v-model="blacklist"
          rows="3"
          placeholder="mail.google.com&#10;calendar.google.com&#10;music.youtube.com"
          class="w-full px-3 py-2 bg-bg border border-divider rounded-md text-xs text-text placeholder-muted/50 focus:outline-none focus:border-accent/50 resize-y font-mono leading-relaxed"
        />
      </div>

      <!-- Actions -->
      <div class="flex gap-2 mt-4">
        <button
          class="flex-1 py-2 text-xs font-medium rounded-md bg-accent text-white border-none cursor-pointer hover:bg-accent-hover transition-colors"
          @click="save"
        >
          Save
        </button>
        <button
          class="flex-1 py-2 text-xs text-muted hover:text-text-secondary transition-colors cursor-pointer bg-transparent border border-divider rounded-md"
          @click="emit('close')"
        >
          Cancel
        </button>
      </div>
  </div>
</template>
