<script setup lang="ts">

import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { createNasShell, useNasLauncherContext } from '@valeriogc/nas-base-app';
import { setLocale, t } from '@/i18n';
import { useTerminalStore } from '@/store';

import AppView from '@/components/common/AppView.vue';
import TerminalConsole from '@/components/TerminalConsole.vue';
import CommonIcon from '@/components/common/CommonIcon.vue';
import CommonSegmented from '@/components/common/CommonSegmented.vue';
import OptionsModal from '@/components/OptionsModal.vue';
import OutputPanel from '@/components/OutputPanel.vue';
import settingsIcon from '@/assets/icons/settings.svg';
import clearIcon from '@/assets/icons/clear.svg';
import connectedIcon from '@/assets/icons/connected.svg';
import connectingIcon from '@/assets/icons/loading.svg';
import disconnectedIcon from '@/assets/icons/disconnected.svg';

const shell = createNasShell();

useNasLauncherContext({ shell, onLocaleChange: setLocale });

type View = 'console' | 'log' | 'performance';

const VIEWS: { value: View; label: string }[] = [
  { value: 'console', label: 'terminalConsole' },
  { value: 'log', label: 'terminalLog' },
  { value: 'performance', label: 'terminalPerformance' },
];

/** The tracing can be turned on or off from the System Monitor at any time. */
const TRACING_MS = 15000;

const terminal = useTerminalStore();
const settingsOpen = ref(false);
const view = ref<View>('console');
let before: View = 'console';
const views = computed(() =>
  VIEWS.map((option) =>
    option.value === 'performance' && !terminal.tracing
      ? { ...option, disabled: true, hint: 'terminalPerformanceOff' }
      : option,
  ),
);
let tracingTimer: number | undefined;
const onLog = computed(() => view.value !== 'console');
const connection = computed(() => (onLog.value ? terminal.logConnection : terminal.connection));
const connectionIcons = {
  connecting: connectingIcon,
  open: connectedIcon,
  closed: disconnectedIcon,
} as const;

const hasOutput = computed(() => (onLog.value ? terminal.log.length > 0 : terminal.received > 0));
const consolePanel = useTemplateRef<InstanceType<typeof TerminalConsole>>('console');

const look = computed(() => {
  const chosen = terminal.settings;
  if (!chosen) {
    return {};
  }
  return {
    '--terminal-text': chosen.textColor,
    '--terminal-background': `color-mix(in srgb, ${chosen.backgroundColor} ${100 - chosen.transparency}%, transparent)`,
    '--terminal-highlight': chosen.highlightColor,
    '--terminal-font-size': `${chosen.fontSize}px`,
    '--terminal-line-height': String(chosen.lineHeight),
  };
});

const surface = computed(() => {
  const chosen = terminal.settings;
  return chosen
    ? {
        background: `color-mix(in srgb, var(--surface) min(${100 - chosen.transparency}%, var(--nas-window-opacity, 100%)), transparent)`,
      }
    : {};
});

watch(view, async (shown, left) => {
  if (shown === 'performance') {
    before = left;
  }
  if (shown === 'console') {
    terminal.stopLog();
    await nextTick();
    consolePanel.value?.focus();
  } else {
    terminal.followLog(shown === 'performance' ? 'performance' : 'system');
  }
});

// The journal of a tracing turned off stops growing, so the view goes back to the previous one.
watch(
  () => terminal.tracing,
  (on) => {
    if (!on && view.value === 'performance') {
      view.value = before;
    }
  },
);

function reconnect() {
  if (onLog.value) {
    terminal.followLog();
  } else {
    terminal.connect();
  }
}

function clear() {
  if (onLog.value) {
    terminal.clearLog();
  } else {
    terminal.clear();
  }
}

function followTracing() {
  if (!document.hidden) {
    void terminal.loadTracing();
  }
}

onMounted(() => {
  terminal.loadSettings();
  void terminal.loadTracing();
  tracingTimer = window.setInterval(followTracing, TRACING_MS);
  window.addEventListener('focus', followTracing);
  document.addEventListener('visibilitychange', followTracing);
});

onBeforeUnmount(() => {
  terminal.stopLog();
  window.clearInterval(tracingTimer);
  window.removeEventListener('focus', followTracing);
  document.removeEventListener('visibilitychange', followTracing);
});

</script>

<template>
  <AppView :name="t('systemTerminal')" :style="surface">
    <div class="app_stack terminal_app" :style="look" data-testid="terminal_app">
      <div class="app_toolbar">
        <CommonSegmented
          v-model="view"
          :options="views"
          :label="t('systemTerminal')"
          testid="terminal_view"
        />
        <output
          class="terminal_connection"
          :title="t(`terminal_${connection}`)"
          data-testid="terminal_connection"
        >
          <CommonIcon :src="connectionIcons[connection]" :label="t(`terminal_${connection}`)" />
        </output>
        <button
          v-if="connection === 'closed'"
          type="button"
          data-testid="terminal_reconnect"
          @click="reconnect"
        >
          {{ t('terminalReconnect') }}
        </button>
        <button
          type="button"
          class="terminal_clear"
          :aria-label="t('terminalClear')"
          :title="t('terminalClear')"
          :disabled="!hasOutput"
          data-testid="terminal_clear"
          @click="clear"
        >
          <CommonIcon :src="clearIcon" />
        </button>
        <button
          type="button"
          class="terminal_settings_button"
          :aria-label="t('terminalSettings')"
          :title="t('terminalSettings')"
          :disabled="!terminal.settings"
          data-testid="terminal_settings_open"
          @click="settingsOpen = true"
        >
          <CommonIcon :src="settingsIcon" />
        </button>
      </div>

      <p v-if="terminal.error && !settingsOpen" role="alert" class="app_error">
        {{ terminal.error }}
      </p>

      <OutputPanel
        v-if="view === 'log'"
        :lines="terminal.log"
        :received="terminal.logReceived"
        :waiting="t('terminalLogWaiting')"
        :label="t('terminalLog')"
        testid="terminal_log"
      />
      <OutputPanel
        v-else-if="view === 'performance'"
        :lines="terminal.log"
        :received="terminal.logReceived"
        :waiting="t('terminalPerformanceWaiting')"
        :label="t('terminalPerformance')"
        testid="terminal_performance"
      />
      <TerminalConsole v-show="!onLog" ref="console" />

      <OptionsModal v-if="settingsOpen" v-model="settingsOpen" />
    </div>
  </AppView>
</template>

<style scoped lang="scss">

.terminal_app {
  height: 100%;
  min-height: 0;
}

.terminal_connection {
  display: inline-flex;
}

.terminal_clear {
  @extend %icon_button;
  margin-left: auto;
}

.terminal_settings_button {
  @extend %icon_button;
}

</style>
