import { Config, ProviderName } from "../types.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, expandUser } from "node:path";

const CONFIG_DIR = process.env.XDG_CONFIG_HOME || join(expandUser("~"), ".config");
const CONFIG_PATH = join(CONFIG_DIR, "opencode-lite", "config.json");

export async function loadConfig(): Promise<Config> {
  try {
    const raw = await readFile(CONFIG_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return getDefaultConfig();
  }
}

export async function saveConfig(config: Config): Promise<void> {
  await mkdir(join(CONFIG_DIR, "opencode-lite"), { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
}

export function getDefaultConfig(): Config {
  return {
    provider: "openai" as ProviderName,
    model: "gpt-4o",
  };
}

export function getConfigPath(): string {
  return CONFIG_PATH;
}

// Polyfill for expandUser on Windows
function expandUser(path: string): string {
  if (path.startsWith("~")) {
    return (process.env.HOME || process.env.USERPROFILE || "").replace(/\\$/g, "") + path.slice(1);
  }
  return path;
}
