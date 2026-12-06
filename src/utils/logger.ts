export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3,
}

export class Logger {
  private readonly context: string;
  private readonly logLevel: LogLevel;

  constructor(context: string, defaultLevel: LogLevel = LogLevel.INFO) {
    this.context = context;
    const raw = process.env.LOG_LEVEL;
    if (raw !== undefined && raw !== '') {
      const parsed = Number.parseInt(raw, 10);
      this.logLevel = Number.isFinite(parsed) ? parsed : defaultLevel;
    } else {
      this.logLevel = defaultLevel;
    }
  }

  private log(level: LogLevel, message: string, ...args: unknown[]): void {
    if (level < this.logLevel) return;

    const timestamp = new Date().toISOString();
    const levelStr = LogLevel[level] ?? 'INFO';
    const prefix = `[${timestamp}] [${levelStr}] [${this.context}]`;

    const formattedArgs = args
      .map((arg) => {
        if (arg instanceof Error) return arg.message;
        if (typeof arg === 'object' && arg !== null) {
          try {
            return JSON.stringify(arg) ?? String(arg);
          } catch {
            return String(arg);
          }
        }
        return String(arg);
      })
      .join(' ');

    const line = `${prefix} ${message} ${formattedArgs}`.trim();
    // MCP uses stdout for JSON-RPC; all diagnostics must go strictly to stderr.
    process.stderr.write(line + '\n');
  }

  debug(message: string, ...args: unknown[]): void {
    this.log(LogLevel.DEBUG, message, ...args);
  }

  info(message: string, ...args: unknown[]): void {
    this.log(LogLevel.INFO, message, ...args);
  }

  warn(message: string, ...args: unknown[]): void {
    this.log(LogLevel.WARN, message, ...args);
  }

  error(message: string, ...args: unknown[]): void {
    this.log(LogLevel.ERROR, message, ...args);
  }
}
