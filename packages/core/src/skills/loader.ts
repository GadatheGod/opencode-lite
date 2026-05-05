import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

export interface SkillInfo {
  name: string;
  path: string;
  content: string;
  description?: string;
}

export class SkillsLoader {
  private skills: SkillInfo[] = [];

  async loadDirectory(dirPath: string): Promise<SkillInfo[]> {
    const resolved = resolve(dirPath);
    const entries = await readdir(resolved, { withFileTypes: true });

    const loaded: SkillInfo[] = [];

    for (const entry of entries) {
      const fullPath = join(resolved, entry.name);

      if (entry.isDirectory()) {
        // Look for SKILL.md in subdirectory
        const skillFile = join(fullPath, "SKILL.md");
        try {
          await stat(skillFile);
          const content = await readFile(skillFile, "utf-8");
          const description = this.extractDescription(content);
          loaded.push({
            name: entry.name,
            path: skillFile,
            content,
            description,
          });
        } catch {
          // No SKILL.md in this directory, skip
        }
      } else if (entry.name.endsWith(".md") && entry.name.toLowerCase() !== "readme.md") {
        // Load standalone markdown files as skills
        const content = await readFile(fullPath, "utf-8");
        const description = this.extractDescription(content);
        loaded.push({
          name: entry.name.replace(/\.md$/, ""),
          path: fullPath,
          content,
          description,
        });
      }
    }

    this.skills = loaded;
    return loaded;
  }

  async loadPaths(paths: string[]): Promise<SkillInfo[]> {
    const allSkills: SkillInfo[] = [];
    for (const path of paths) {
      try {
        const stats = await stat(path);
        if (stats.isDirectory()) {
          const loaded = await this.loadDirectory(path);
          allSkills.push(...loaded);
        } else if (path.endsWith(".md")) {
          const content = await readFile(path, "utf-8");
          allSkills.push({
            name: path.split("/").pop()?.split("\\").pop()?.replace(/\.md$/, "") || "skill",
            path,
            content,
            description: this.extractDescription(content),
          });
        }
      } catch {
        // Skip invalid paths
      }
    }
    this.skills = allSkills;
    return allSkills;
  }

  getSystemPromptAddition(): string {
    if (this.skills.length === 0) return "";

    const parts = this.skills.map(s => `## Skill: ${s.name}${s.description ? ` - ${s.description}` : ""}\n\n${s.content}`);
    return `\n# Loaded Skills\n\nThe following skills are loaded and active. Follow their instructions.\n\n${parts.join("\n\n---\n\n")}`;
  }

  getSkills(): SkillInfo[] {
    return [...this.skills];
  }

  hasSkill(name: string): boolean {
    return this.skills.some(s => s.name.toLowerCase() === name.toLowerCase());
  }

  private extractDescription(content: string): string {
    const firstLine = content.split("\n")[0].trim();
    if (firstLine.startsWith("#")) {
      return firstLine.replace(/^#+\s*/, "");
    }
    return firstLine.slice(0, 100);
  }
}
