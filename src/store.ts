import { defineStore } from 'pinia';
import { ref } from 'vue';
import { request } from '@/services/api';
import { failureMessage } from '@/services/failureMessage';
import type { LogSource, TerminalConnection, TerminalEntry, TerminalSettings } from '@/types';

const SESSION_URL = 'api/terminal/session';
const LOG_URLS: Record<LogSource, string> = {
  system: 'api/terminal/log',
  performance: 'api/terminal/performance-log',
};
const SETTINGS_PATH = '/settings/terminal';
const TRACING_PATH = '/terminal/performance';
/** Turning the tracing off writes its stop in its own journal, so a new line there is checked. */
const TRACING_CHECK_MS = 1000;

export const MAX_LINES = 2000;

function append(lines: TerminalEntry[], entry: TerminalEntry) {
  lines.push(entry);
  if (lines.length > MAX_LINES) {
    lines.splice(0, lines.length - MAX_LINES);
  }
}

export const useTerminalStore = defineStore('nas-system-terminal', () => {
  const received = ref(0);
  const cleared = ref(0);
  const connection = ref<TerminalConnection>('closed');
  const log = ref<TerminalEntry[]>([]);
  const logReceived = ref(0);
  const logConnection = ref<TerminalConnection>('closed');
  const logSource = ref<LogSource>('system');
  const settings = ref<TerminalSettings | null>(null);
  /** The performance tracing is on, so its journal has something to show. */
  const tracing = ref(false);
  const saving = ref(false);
  const error = ref('');
  let socket: WebSocket | null = null;
  let output: ((data: Uint8Array) => void) | null = null;
  let size = { cols: 80, rows: 24 };
  let logStream: EventSource | null = null;
  let tracingCheck: number | undefined;

  /** Follows one journal, the one followed last by default; another one starts from empty. */
  function followLog(source: LogSource = logSource.value) {
    stopLog();
    if (source !== logSource.value) {
      log.value = [];
      logSource.value = source;
    }
    logConnection.value = 'connecting';
    const stream = new EventSource(LOG_URLS[source]);
    stream.onopen = () => {
      logConnection.value = 'open';
    };
    stream.onmessage = (event: MessageEvent<string>) => {
      append(log.value, { text: event.data });
      logReceived.value += 1;
      if (source === 'performance') {
        checkTracingSoon();
      }
    };
    stream.onerror = () => {
      logConnection.value = stream.readyState === EventSource.CLOSED ? 'closed' : 'connecting';
    };
    logStream = stream;
  }

  function checkTracingSoon() {
    tracingCheck ??= window.setTimeout(() => {
      tracingCheck = undefined;
      void loadTracing();
    }, TRACING_CHECK_MS);
  }

  function stopLog() {
    window.clearTimeout(tracingCheck);
    tracingCheck = undefined;
    logStream?.close();
    logStream = null;
    logConnection.value = 'closed';
  }

  function clearLog() {
    log.value = [];
  }

  function setOutput(handler: ((data: Uint8Array) => void) | null) {
    output = handler;
  }

  function connect() {
    disconnect();
    connection.value = 'connecting';
    const url = new URL(SESSION_URL, window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const stream = new WebSocket(url);
    stream.binaryType = 'arraybuffer';
    socket = stream;
    stream.onopen = () => {
      connection.value = 'open';
      resize(size.cols, size.rows);
    };
    stream.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      received.value += 1;
      output?.(new Uint8Array(event.data));
    };
    stream.onerror = stream.onclose = () => {
      if (socket === stream) {
        connection.value = 'closed';
      }
    };
  }

  function disconnect() {
    const previous = socket;
    socket = null;
    previous?.close();
    connection.value = 'closed';
  }

  function send(data: Uint8Array<ArrayBuffer>) {
    if (socket?.readyState === WebSocket.OPEN) {
      for (let offset = 0; offset < data.length; offset += 65536) {
        socket.send(data.subarray(offset, offset + 65536));
      }
    }
  }

  function resize(cols: number, rows: number) {
    size = { cols, rows };
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(size));
    }
  }

  function clear() {
    cleared.value += 1;
    received.value = 0;
  }

  /** Without an answer the tracing counts as off, like a launcher that cannot run it. */
  async function loadTracing() {
    try {
      tracing.value = (await request<{ enabled: boolean }>(TRACING_PATH)).enabled === true;
    } catch {
      tracing.value = false;
    }
  }

  async function loadSettings() {
    try {
      settings.value = await request<TerminalSettings>(SETTINGS_PATH);
    } catch (reason) {
      error.value = failureMessage(reason);
    }
  }

  async function saveSettings(next: TerminalSettings) {
    saving.value = true;
    error.value = '';
    try {
      settings.value = await request<TerminalSettings>(SETTINGS_PATH, {
        method: 'PUT',
        body: JSON.stringify(next),
      });
    } catch (reason) {
      error.value = failureMessage(reason);
    } finally {
      saving.value = false;
    }
  }

  return {
    received,
    connection,
    cleared,
    log,
    logReceived,
    logConnection,
    logSource,
    settings,
    tracing,
    saving,
    error,
    connect,
    disconnect,
    setOutput,
    send,
    resize,
    clear,
    followLog,
    stopLog,
    clearLog,
    loadTracing,
    loadSettings,
    saveSettings,
  };
});
