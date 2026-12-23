export interface TerminalSettings {
  transparency: number;
  textColor: string;
  backgroundColor: string;
  highlightColor: string;
  fontSize: number;
  lineHeight: number;
}

export type TerminalConnection = 'connecting' | 'open' | 'closed';

export interface TerminalEntry {
  text: string;
}

/** The journal shown in a log view, the system one or that of the performance tracing. */
export type LogSource = 'system' | 'performance';
