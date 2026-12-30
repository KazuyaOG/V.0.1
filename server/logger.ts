import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import type { LogEntry } from '../src/types/studio.js';
import { LOG_FILE, ensureStudioDirs } from './paths.js';

const MAX_IN_MEMORY = 300;
const entries: LogEntry[] = [];
const sensitiveValues = new Set<string>();

export function registerSensitiveValue(val: string | undefined | null): void {
  if (val && val.trim().length >= 8) {
    sensitiveValues.add(val.trim());
  }
}

export function unregisterSensitiveValue(val: string | undefined | null): void {
  if (val) sensitiveValues.delete(val.trim());
}

export function redactSecrets(input: string): string {
  let out = input;
  for (const secret of sensitiveValues) {
    if (secret.length >= 8) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  // Redact Bearer tokens and common key prefixes
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer [REDACTED]');
  out = out.replace(/\b(sk-[A-Za-z0-9_\-]{12,}|AIza[A-Za-z0-9_\-]{12,}|hf_[A-Za-z0-9]{12,}|civ_[A-Za-z0-9]{12,})\b/g, '[REDACTED_KEY]');
  return out;
}

export function logEvent(
  level: LogEntry['level'],
  category: LogEntry['category'],
  message: string
): LogEntry {
  const safeMsg = redactSecrets(message);
  const entry: LogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    category,
    message: safeMsg,
  };
  entries.unshift(entry);
  if (entries.length > MAX_IN_MEMORY) {
    entries.length = MAX_IN_MEMORY;
  }

  void ensureStudioDirs()
    .then(() =>
      fs.appendFile(
        LOG_FILE,
        `[${entry.timestamp}] [${level.toUpperCase()}] [${category}] ${safeMsg}\n`,
        'utf-8'
      )
    )
    .catch(() => {});

  return entry;
}

export function getLogs(limit = 150, category?: LogEntry['category']): LogEntry[] {
  const filtered = category ? entries.filter((e) => e.category === category) : entries;
  return filtered.slice(0, limit);
}

export async function clearLogs(): Promise<void> {
  entries.length = 0;
  await ensureStudioDirs();
  await fs.writeFile(LOG_FILE, '', 'utf-8');
}
