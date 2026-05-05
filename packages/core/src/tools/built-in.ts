import { ToolFunction } from "../types.js";
import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { dirname, join, resolve } from "node:path";

const execAsync = promisify(exec);

async function globRecursive(pattern: string, cwd: string): Promise<string[]> {
  const results: string[] = [];
  const segments = pattern.split("/");
  let currentBase = resolve(cwd);

  function processSegment(seg: string, base: string, idx: number): void {
    if (idx >= segments.length) {
      results.push(base === resolve(cwd) ? "." : resolve(base).substring(resolve(cwd).length + 1));
      return;
    }

    if (seg === "**") {
      const rest = segments.slice(idx + 1).join("/");
      walkDir(base, rest);
      return;
    }

    try {
      const entries = readdirSync(base);
      for (const entry of entries) {
        if (matchGlob(seg, entry)) {
          processSegment(segments[idx + 1], join(base, entry), idx + 1);
        }
      }
    } catch {
      // Directory doesn't exist or isn't readable
    }
  }

  function walkDir(base: string, remainingPattern: string): void {
    try {
      const entries = readdirSync(base);
      for (const entry of entries) {
        const fullPath = join(base, entry);
        const isDir = statSync(fullPath).isDirectory();
        if (isDir) {
          walkDir(fullPath, remainingPattern);
        }
        if (matchGlob(remainingPattern, entry)) {
          results.push(resolve(fullPath).substring(resolve(cwd).length + 1));
        }
      }
    } catch {
      // Skip unreadable directories
    }
  }

  function matchGlob(pattern: string, str: string): boolean {
    if (pattern === "*") return true;
    if (pattern === "**") return true;
    const regex = new RegExp("^" + pattern.replace(/\./g, "\\.").replace(/\*/g, "[^/]*") + "$");
    return regex.test(str);
  }

  function readdirSync(path: string): string[] {
    try {
      return readdirSyncNode(path);
    } catch {
      return [];
    }
  }

  function statSync(path: string) {
    return statSyncNode(path);
  }

  const { readdir: readdirSyncNode, stat: statSyncNode } = await import("node:fs");
  processSegment(segments[0], currentBase, 0);
  return results;
}

export function registerBuiltInTools(): ToolFunction[] {
  return [
    {
      definition: {
        name: "read",
        description: "Read the contents of a file.",
        parameters: {
          filePath: { type: "string", description: "Absolute path to the file", required: true },
          offset: { type: "number", description: "Line number to start from (1-indexed)" },
          limit: { type: "number", description: "Maximum lines to read" },
        },
      },
      execute: async ({ filePath, offset, limit }) => {
        if (!filePath || typeof filePath !== "string") throw new Error("filePath is required");
        const content = await readFile(filePath as string, "utf-8");
        const lines = content.split("\n");
        const start = (offset as number || 1) - 1;
        const end = limit ? start + (limit as number) : lines.length;
        const sliced = lines.slice(start, end);
        return sliced.map((l: string, i: number) => `${start + i + 1}: ${l}`).join("\n");
      },
    },

    {
      definition: {
        name: "write",
        description: "Write content to a file, overwriting if it exists. Creates parent directories if needed.",
        parameters: {
          filePath: { type: "string", description: "Absolute path to the file", required: true },
          content: { type: "string", description: "Content to write", required: true },
        },
      },
      execute: async ({ filePath, content }) => {
        if (!filePath || !content) throw new Error("filePath and content are required");
        const dir = dirname(filePath as string);
        await mkdir(dir, { recursive: true });
        await writeFile(filePath as string, content as string, "utf-8");
        return `Wrote ${String(content).length} bytes to ${filePath}`;
      },
    },

    {
      definition: {
        name: "edit",
        description: "Replace exact text in a file. Must match exactly including whitespace. Use replaceAll to replace all occurrences.",
        parameters: {
          filePath: { type: "string", description: "Absolute path to the file", required: true },
          oldString: { type: "string", description: "Exact text to find and replace", required: true },
          newString: { type: "string", description: "Replacement text", required: true },
          replaceAll: { type: "boolean", description: "Replace all occurrences (default: false)" },
        },
      },
      execute: async ({ filePath, oldString, newString, replaceAll }) => {
        if (!filePath || !oldString) throw new Error("filePath and oldString are required");
        let content = await readFile(filePath as string, "utf-8");
        const old = oldString as string;
        const isNew = newString as string;
        if (!content.includes(old)) {
          throw new Error(`Text not found in file. Ensure oldString matches exactly.`);
        }
        if (replaceAll) {
          content = content.split(old).join(isNew);
        } else {
          content = content.replace(old, isNew);
        }
        await writeFile(filePath as string, content, "utf-8");
        const count = (replaceAll ? content.split(isNew).length - 1 : 1);
        return `Replaced ${count} occurrence${count > 1 ? "s" : ""} in ${filePath}`;
      },
    },

    {
      definition: {
        name: "bash",
        description: "Execute a shell command.",
        parameters: {
          command: { type: "string", description: "Shell command to execute", required: true },
          timeout: { type: "number", description: "Timeout in ms (default 120000)" },
          workdir: { type: "string", description: "Working directory" },
        },
      },
      execute: async ({ command, timeout, workdir }) => {
        if (!command) throw new Error("command is required");
        try {
          const result = await execAsync(command as string, {
            timeout: (timeout as number) || 120000,
            cwd: (workdir as string) || undefined,
            maxBuffer: 1024 * 1024,
          });
          return (result.stdout || "").trim() || "(no output)";
        } catch (err: any) {
          const stderr = err.stderr ? err.stderr.trim() : "";
          const stdout = err.stdout ? err.stdout.trim() : "";
          const combined = [stdout, stderr].filter(Boolean).join("\n");
          throw new Error(`Exit code ${err.code}:\n${combined || "Command failed"}`);
        }
      },
    },

    {
      definition: {
        name: "glob",
        description: "Find files matching a glob pattern.",
        parameters: {
          pattern: { type: "string", description: "Glob pattern (e.g. '**/*.ts')", required: true },
          path: { type: "string", description: "Directory to search in" },
        },
      },
      execute: async ({ pattern, path }) => {
        if (!pattern) throw new Error("pattern is required");
        const cwd = (path as string) || ".";
        const results = await globRecursive(pattern as string, cwd);
        return results.join("\n") || "(no matches)";
      },
    },

    {
      definition: {
        name: "grep",
        description: "Search file contents using regex.",
        parameters: {
          pattern: { type: "string", description: "Regex pattern", required: true },
          path: { type: "string", description: "Directory to search" },
          include: { type: "string", description: "File glob filter (e.g. '*.ts')" },
        },
      },
      execute: async ({ pattern, path, include }) => {
        if (!pattern) throw new Error("pattern is required");
        const cwd = (path as string) || ".";
        const args = ["rg", "-n", "--color=never"];
        if (include) args.push("-g", include as string);
        args.push(pattern as string, cwd);
        try {
          const result = await execAsync(args.join(" "), { cwd });
          return (result.stdout || "").trim() || "(no matches)";
        } catch {
          return "(ripgrep not found - install ripgrep for grep tool)";
        }
      },
    },

    {
      definition: {
        name: "list_directory",
        description: "List files and directories in a path.",
        parameters: {
          path: { type: "string", description: "Directory path to list", required: true },
        },
      },
      execute: async ({ path }) => {
        if (!path) throw new Error("path is required");
        const entries = await readdir(path as string, { withFileTypes: true });
        return entries.map(e => e.isDirectory() ? `[DIR]  ${e.name}` : `[FILE] ${e.name}`).join("\n") || "(empty directory)";
      },
    },

    {
      definition: {
        name: "create_directory",
        description: "Create a directory, including parent directories if needed.",
        parameters: {
          path: { type: "string", description: "Directory path to create", required: true },
        },
      },
      execute: async ({ path }) => {
        if (!path) throw new Error("path is required");
        await mkdir(path as string, { recursive: true });
        return `Created directory: ${path}`;
      },
    },
  ];
}
