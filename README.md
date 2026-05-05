# opencode-lite

A minimal AI coding agent for your terminal. TypeScript + Bun + ink. ~20KB bundled vs opencode's 80K+ lines.

## Features

- **6 built-in tools:** read, write, edit, bash, glob, grep
- **LLM providers:** OpenAI-compatible APIs, Anthropic (streaming)
- **MCP servers:** Connect external tool servers via STDIO transport
- **Agent skills:** Drop `SKILL.md` files into a directory to change agent behavior
- **Sub-agents:** `@general` and `@explore` for parallel research tasks
- **Custom tools:** Define JavaScript functions in config
- **Plan/Build modes:** Tab to toggle; plan mode blocks file writes and shell commands

## Prerequisites

- [Bun](https://bun.sh) 1.0+
- API key for an LLM provider (OpenAI, Anthropic, or any OpenAI-compatible endpoint)
- [ripgrep](https://github.com/BurntSushi/ripgrep) (optional, for the `grep` tool)

## Install

```bash
git clone https://github.com/<your-username>/opencode-lite.git
cd opencode-lite
bun install
```

## Configure

Copy the example config:

```bash
# Linux / macOS
mkdir -p ~/.config/opencode-lite
cp example-config.json ~/.config/opencode-lite/config.json

# Windows (PowerShell)
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.config\opencode-lite"
Copy-Item example-config.json "$env:USERPROFILE\.config\opencode-lite\config.json"
```

Edit `~/.config/opencode-lite/config.json`:

```json
{
  "provider": "openai",
  "model": "gpt-4o",
  "apiKey": "sk-your-key-here",
  "apiUrl": "https://api.openai.com/v1/chat/completions",
  "skillsDir": "/path/to/your/skills",
  "mcpServers": {},
  "customTools": []
}
```

### Provider Options

| Provider | `provider` value | API Key Env Var | Notes |
|---|---|---|---|
| OpenAI | `"openai"` | `OPENAI_API_KEY` | Default |
| Anthropic | `"anthropic"` | `ANTHROPIC_API_KEY` | Claude models |
| Any OpenAI-compatible | `"openai"` | — | Set `apiUrl` to your endpoint |

### Optional: Environment Variables

Instead of putting the key in config, you can use environment variables:

```bash
export OPENAI_API_KEY="sk-..."
# or
export ANTHROPIC_API_KEY="sk-ant-..."
```

## Run

```bash
cd packages/cli
bun run dev
```

Or from the project root:

```bash
bun run --filter opencode-lite dev
```

## Usage

### Commands

| Command | Description |
|---|---|
| `/help` | Show available commands |
| `/mode` | Toggle plan/build mode |
| `/clear` | Clear conversation |
| `/undo` | Undo last exchange |
| `/tools` | List available tools |
| `/model [name]` | Show or set current model |
| `/quit` | Exit |

### Keys

| Key | Action |
|---|---|
| `Tab` | Toggle plan/build mode |
| `Enter` | Send message |
| `Ctrl+C` | Exit |

### Sub-Agents

Invoke a sub-agent with `@general` or `@explore`:

```
@general Find all TODO comments in the src directory and summarize them
@explore How does authentication work in this codebase?
```

- **`@general`** — Full tool access, multi-step tasks
- **`@explore`** — Read-only, fast codebase exploration

### Plan vs Build Mode

- **Build mode** (default): Full access to all tools including file writes and shell commands
- **Plan mode**: Read-only. Blocks `write`, `edit`, and `bash`. Use for analyzing code before making changes.
- Toggle with `Tab` or `/mode`

## MCP Servers

Connect external MCP servers by adding them to your config:

```json
{
  "mcpServers": {
    "my-server": {
      "command": "/path/to/server-binary",
      "args": ["--option", "value"],
      "env": { "MY_VAR": "value" }
    }
  }
}
```

Tools from MCP servers are auto-discovered and prefixed with the server name (e.g., `my-server_toolname`).

## Agent Skills

Skills are Markdown files (`SKILL.md`) that inject instructions into the system prompt.

1. Create a directory for your skills:

```bash
mkdir -p ~/.opencode-lite/skills/my-skill
```

2. Add a `SKILL.md` file:

```markdown
# My Skill

Always format dates as ISO 8601.
Never use console.log in production code.
```

3. Point to it in config:

```json
{
  "skillsDir": "~/.opencode-lite/skills"
}
```

## Custom Tools

Define JavaScript functions that receive `params` and return a string result:

```json
{
  "customTools": [
    {
      "name": "weather",
      "description": "Get weather for a city",
      "parameters": {
        "city": { "type": "string", "description": "City name", "required": true }
      },
      "script": "const res = await fetch(`https://wttr.in/${params.city}?format=j1`); return JSON.stringify(await res.json());"
    }
  ]
}
```

## Project Structure

```
opencode-lite/
├── packages/
│   ├── core/          # LLM clients, tools, session, MCP, skills, agents
│   │   └── src/
│   │       ├── llm/           # OpenAI + Anthropic providers
│   │       ├── tools/         # Built-in + custom tool system
│   │       ├── session/       # Conversation management
│   │       ├── mcp/           # MCP client (STDIO transport)
│   │       ├── skills/        # Skill file loader
│   │       └── agent/         # Sub-agent system
│   └── cli/           # Terminal UI (ink + React)
│       └── src/
│           └── tui/App.tsx    # Main TUI component
├── skills/            # Drop SKILL.md files here
├── example-config.json
└── README.md
```

## License

MIT
