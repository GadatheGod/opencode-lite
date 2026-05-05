import { Config, ProviderName } from "../types.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, basename } from "node:path";

function expandTilde(path: string): string {
  if (path.startsWith("~")) {
    return ((process.env.HOME || process.env.USERPROFILE || "") + path.slice(1)).replace(/\\$/g, "");
  }
  return path;
}

const CONFIG_DIR = process.env.XDG_CONFIG_HOME || join(expandTilde("~"), ".config");
const CONFIG_PATH = join(CONFIG_DIR, "opencode-lite", "config.json");

export async function loadConfig(): Promise<Config> {
  try {
    const raw = await readFile(CONFIG_PATH, "utf-8");
    return JSON.parse(raw) as Config;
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
