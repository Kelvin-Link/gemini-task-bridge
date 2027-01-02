import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Minimal zero-dependency CLI flag parser.
 * Supports: --flag, --no-flag, --key value, --key=value, repeatable flags (multiFlags), positional args.
 * Pass `{ booleanFlags: ['dry-run', ...] }` so boolean flags never swallow subsequent positional arguments.
 */
export function parseArgs(argv, { booleanFlags = [] } = {}) {
  const positionals = [];
  const flags = {};
  const multiFlags = {};
  const boolSet = new Set(booleanFlags);

  const recordValue = (key, val) => {
    flags[key] = val;
    if (!multiFlags[key]) multiFlags[key] = [];
    multiFlags[key].push(val);
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--no-')) {
      flags[arg.slice(5)] = false;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        recordValue(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (!boolSet.has(key) && next !== undefined && !next.startsWith('-')) {
          recordValue(key, next);
          i++;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length === 2) {
      const key = arg.slice(1);
      const next = argv[i + 1];
      if (!boolSet.has(key) && next !== undefined && !next.startsWith('-')) {
        recordValue(key, next);
        i++;
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(arg);
  }

  return { positionals, flags, multiFlags };
}

export function getClipboard() {
  const res = spawnSync('pbpaste', [], { encoding: 'utf8' });
  if (res.status !== 0) return null;
  return res.stdout;
}

export function setClipboard(text) {
  const res = spawnSync('pbcopy', [], { input: text, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`pbcopy failed: ${res.stderr || res.status}`);
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function generateTaskId(slug = 'task') {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  const cleanSlug = String(slug)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'task';
  const rand = crypto.randomBytes(2).toString('hex');
  return `${stamp}-${rand}-${cleanSlug}`;
}

/**
 * Extracts inline `@image <path>` / `@attach <path>` directives from a prompt line.
 * Supports quoted ("..." / '...') and unquoted paths, resolving relative paths against workspace.
 */
export function parseAttachmentDirectives(rawText, workspace = process.cwd()) {
  const attachFiles = [];
  const directiveRe = /(?:^|\s)@(?:image|attach)\s+(?:"([^"]+)"|'([^']+)'|(\S+))/g;
  const cleaned = String(rawText || '').replace(directiveRe, (_full, dq, sq, bare) => {
    const rawPath = dq ?? sq ?? bare;
    if (rawPath) {
      attachFiles.push(path.resolve(workspace, rawPath));
    }
    return ' ';
  });
  return {
    promptText: cleaned.replace(/\s+/g, ' ').trim(),
    attachFiles: [...new Set(attachFiles)],
  };
}

/**
 * Extracts image/attachment paths from optional YAML frontmatter keys
 * (`images`, `image`, `attach_files`, `ref_images`).
 */
export function parseFrontmatterAttachments(markdownText, workspace = process.cwd()) {
  const match = String(markdownText || '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return [];
  const yaml = match[1];
  const lines = yaml.split(/\r?\n/);
  const keys = new Set(['images', 'image', 'attach_files', 'attach', 'ref_images']);
  const collected = [];

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m || !keys.has(m[1])) continue;
    const inline = m[2].trim();
    if (inline) {
      if (inline.startsWith('[') && inline.endsWith(']')) {
        for (const part of inline.slice(1, -1).split(',')) {
          const item = part.trim().replace(/^["']|["']$/g, '');
          if (item) collected.push(path.resolve(workspace, item));
        }
      } else {
        const item = inline.replace(/^["']|["']$/g, '');
        if (item) collected.push(path.resolve(workspace, item));
      }
      continue;
    }
    while (i + 1 < lines.length) {
      const itemMatch = lines[i + 1].match(/^\s*-\s+(.+)$/);
      if (!itemMatch) break;
      i++;
      const item = itemMatch[1].trim().replace(/^["']|["']$/g, '');
      if (item) collected.push(path.resolve(workspace, item));
    }
  }

  return [...new Set(collected)];
}

export const DEFAULT_GEMINI_MODEL = null;

export function getDefaultGeminiModel(env = process.env) {
  const raw = String(env.GTASK_DEFAULT_MODEL || '').trim();
  if (!raw || ['none', 'off', 'false'].includes(raw.toLowerCase())) {
    return DEFAULT_GEMINI_MODEL;
  }
  return raw;
}

/**
 * Resolves targetModel (auto-switch) and requireModel (strict check) from CLI flags.
 * Defaults to keeping the active Gemini model (or GTASK_DEFAULT_MODEL if set) unless overridden.
 */
export function resolveModelOptions(flags = {}, defaultModel = getDefaultGeminiModel()) {
  const requireModel =
    typeof flags['require-model'] === 'string' && flags['require-model'].trim()
      ? flags['require-model'].trim()
      : null;

  if (flags.model === false || flags['ensure-model'] === false || flags['model-check'] === false) {
    return { targetModel: null, requireModel };
  }

  if (typeof flags.model === 'string') {
    const trimmed = flags.model.trim();
    if (!trimmed || ['none', 'off', 'false'].includes(trimmed.toLowerCase())) {
      return { targetModel: null, requireModel };
    }
    return { targetModel: trimmed, requireModel };
  }

  if (requireModel) {
    return { targetModel: null, requireModel };
  }

  return { targetModel: defaultModel, requireModel: null };
}
