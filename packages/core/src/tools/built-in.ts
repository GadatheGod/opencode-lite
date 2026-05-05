import { ToolFunction } from "../types.js";
import { readFile, writeFile } from "node:fs/promises";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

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
        description: "Write content to a file, overwriting if it exists.",
        parameters: {
          filePath: { type: "string", description: "Absolute path to the file", required: true },
          content: { type: "string", description: "Content to write", required: true },
        },
      },
      execute: async ({ filePath, content }) => {
        if (!filePath || !content) throw new Error("filePath and content are required");
        await writeFile(filePath as string, content as string, "utf-8");
        return `Wrote ${String(content).length} bytes to ${filePath}`;
      },
    },

    {
      definition: {
        name: "edit",
        description: "Replace exact text in a file. Must match exactly including whitespace.",
        parameters: {
          filePath: { type: "string", description: "Absolute path to the file", required: true },
          oldString: { type: "string", description: "Exact text to find and replace", required: true },
          newString: { type: "string", description: "Replacement text", required: true },
        },
      },
      execute: async ({ filePath, oldString, newString }) => {
        if (!filePath || !oldString) throw new Error("filePath and oldString are required");
        let content = await readFile(filePath as string, "utf-8");
        if (!content.includes(oldString as string)) {
          throw new Error(`Text not found in file. Ensure oldString matches exactly.`);
        }
        content = content.replace(oldString as string, newString as string);
        await writeFile(filePath as string, content, "utf-8");
        return `Replaced text in ${filePath}`;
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
        const result = await execAsync(command as string, {
          timeout: (timeout as number) || 120000,
          cwd: (workdir as string) || undefined,
          maxBuffer: 512 * 1024,
        });
        return (result.stdout || "").trim() || (result.stderr || "") || "(no output)";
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
        const results = await Bun.glob(pattern as string, { cwd });
        return Array.from(results).join("\n") || "(no matches)";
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
  ];
}
