import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '@/App.vue';
import { request } from '@/services/api';
import { useTerminalStore } from '@/store';
import { setLocale } from '@/i18n';
import { FakeEventSource, FakeWebSocket, FakeTerminal, settings } from '../fixtures';

vi.mock('@/services/api', () => ({ request: vi.fn() }));

let tracing = true;

beforeEach(() => {
  setActivePinia(createPinia());
  setLocale('en');
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('WebSocket', FakeWebSocket);
  FakeEventSource.opened.clear();
  tracing = true;
  vi.mocked(request)
    .mockReset()
    .mockImplementation(
      async (path) =>
        (path === '/terminal/performance'
          ? { enabled: tracing, running: tracing }
          : settings) as never,
    );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('mounts the terminal inside the standard launcher context', async () => {
  const wrapper = mount(App);
  await flushPromises();
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(wrapper.get('section').attributes('aria-label')).toBe('Terminal');
  wrapper.unmount();
});

it('opens an interactive shell, transports typed data and closes everything on unmount', async () => {
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  const socket = FakeWebSocket.last;
  socket.open();
  await flushPromises();
  expect(wrapper.get('[data-testid="terminal_connection"]').attributes('title')).toBe('Connected');
  expect(document.activeElement).toBe(FakeTerminal.last.field);
  FakeTerminal.last.data?.('ls\r');
  expect(new TextDecoder().decode(socket.sent.at(-1) as Uint8Array)).toBe('ls\r');
  FakeTerminal.last.binary?.('\xff');
  expect(socket.sent.at(-1)).toEqual(new Uint8Array([255]));
  socket.print('hello');
  await flushPromises();
  expect(wrapper.get('[data-testid="terminal_output"]').text()).toContain('hello');
  wrapper.unmount();
  expect(socket.closed).toBe(true);
  expect(FakeTerminal.last.disposed).toBe(true);
});

it('keeps appearance, clearing, reconnection and settings controls', async () => {
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  expect(wrapper.get('[data-testid="terminal_app"]').attributes('style')).toContain(
    '--terminal-font-size: 14px',
  );
  expect(wrapper.get('section').attributes('style')).toContain(
    'color-mix(in srgb, var(--surface) min(80%, var(--nas-window-opacity, 100%)), transparent)',
  );
  expect(FakeTerminal.last.options.theme).toMatchObject({
    foreground: settings.textColor,
    background: '#0e1922cc',
  });
  FakeWebSocket.last.open();
  FakeWebSocket.last.print('old output');
  await flushPromises();
  await wrapper.get('[data-testid="terminal_clear"]').trigger('click');
  expect(wrapper.get('[data-testid="terminal_output"]').text()).not.toContain('old output');
  FakeWebSocket.last.close();
  await flushPromises();
  await wrapper.get('[data-testid="terminal_reconnect"]').trigger('click');
  expect(useTerminalStore().connection).toBe('connecting');
  await wrapper.get('[data-testid="terminal_settings_open"]').trigger('click');
  expect(document.querySelector('[data-testid="terminal_settings"]')).not.toBeNull();
  wrapper.unmount();
});

it('switches to the journal without replacing the shell and reconnects/clears the journal', async () => {
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  const socket = FakeWebSocket.last;
  await wrapper.get('[data-testid="terminal_view_log"]').trigger('click');
  const log = FakeEventSource.last!;
  log.connect();
  log.print('Started nas-os.service.');
  await flushPromises();
  expect(wrapper.get('[data-testid="terminal_log"]').text()).toContain('Started nas-os.service.');
  expect(wrapper.get('[data-testid="terminal_output"]').isVisible()).toBe(false);
  expect(socket.closed).toBe(false);
  await wrapper.get('[data-testid="terminal_clear"]').trigger('click');
  expect(useTerminalStore().log).toEqual([]);
  log.fail(true);
  await flushPromises();
  await wrapper.get('[data-testid="terminal_reconnect"]').trigger('click');
  expect(FakeEventSource.last).not.toBe(log);
  await wrapper.get('[data-testid="terminal_view_console"]').trigger('click');
  expect(FakeEventSource.last?.closed).toBe(true);
  expect(wrapper.get('[data-testid="terminal_output"]').isVisible()).toBe(true);
  wrapper.unmount();
});

it('shows the journal of the performance tracing in its own view after the system log', async () => {
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  expect(wrapper.findAll('[data-testid^="terminal_view_"]').map((item) => item.text())).toEqual([
    'Console',
    'System log',
    'Performance',
  ]);
  await wrapper.get('[data-testid="terminal_view_log"]').trigger('click');
  await wrapper.get('[data-testid="terminal_view_performance"]').trigger('click');
  const performance = FakeEventSource.last!;
  expect(performance.url).toBe('api/terminal/performance-log');
  expect(wrapper.get('[data-testid="terminal_performance"]').text()).toContain(
    'Waiting for the performance log',
  );
  performance.connect();
  performance.print('performance tracing started');
  await flushPromises();
  expect(wrapper.get('[data-testid="terminal_performance"]').text()).toContain(
    'performance tracing started',
  );
  expect(wrapper.find('[data-testid="terminal_log"]').exists()).toBe(false);
  wrapper.unmount();
});

it('disables the performance view while the tracing is off and goes back to the view shown before', async () => {
  vi.useFakeTimers();
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  const performance = wrapper.get('[data-testid="terminal_view_performance"]');
  expect(performance.attributes('disabled')).toBeUndefined();
  expect(performance.attributes('title')).toBeUndefined();

  await wrapper.get('[data-testid="terminal_view_performance"]').trigger('click');
  expect(wrapper.find('[data-testid="terminal_performance"]').exists()).toBe(true);

  tracing = false;
  await vi.advanceTimersByTimeAsync(15000);
  await flushPromises();
  expect(performance.attributes('disabled')).toBeDefined();
  expect(performance.attributes('title')).toBe(
    'Available while the performance tracing is on in the System monitor',
  );
  expect(wrapper.find('[data-testid="terminal_performance"]').exists()).toBe(false);
  expect(wrapper.get('[data-testid="terminal_view_console"]').attributes('aria-pressed')).toBe(
    'true',
  );
  expect(FakeEventSource.last!.closed).toBe(true);

  tracing = true;
  window.dispatchEvent(new Event('focus'));
  await flushPromises();
  expect(performance.attributes('disabled')).toBeUndefined();
  wrapper.unmount();
  vi.mocked(request).mockClear();
  await vi.advanceTimersByTimeAsync(15000);
  expect(request).not.toHaveBeenCalled();
  vi.useRealTimers();
});

it('shows settings failures outside the modal', async () => {
  vi.mocked(request).mockRejectedValueOnce(new Error('offline'));
  const wrapper = mount(App);
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toBe('offline');
  wrapper.unmount();
});

it('leaves the performance view as soon as its journal shows the tracing stopping', async () => {
  vi.useFakeTimers();
  const wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  await wrapper.get('[data-testid="terminal_view_log"]').trigger('click');
  await wrapper.get('[data-testid="terminal_view_performance"]').trigger('click');
  const performance = FakeEventSource.last!;
  performance.connect();

  tracing = false;
  performance.print('Stopping nas-os-trace.service');
  performance.print('Stopped nas-os-trace.service');
  vi.mocked(request).mockClear();
  await vi.advanceTimersByTimeAsync(1000);
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/terminal/performance');
  expect(wrapper.get('[data-testid="terminal_view_log"]').attributes('aria-pressed')).toBe('true');
  expect(FakeEventSource.last!.url).toBe('api/terminal/log');
  wrapper.unmount();
  vi.useRealTimers();
});
