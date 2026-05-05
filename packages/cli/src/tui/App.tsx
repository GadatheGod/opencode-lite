import React, { useState, useRef, useCallback, useEffect } from "react";
import { useApp, useInput, Text, Box } from "ink";
import {
  createClient,
  ToolRegistry,
  registerBuiltInTools,
  Session,
  loadConfig,
  saveConfig,
  MCPClient,
  SkillsLoader,
  CustomToolLoader,
  filterToolsByMode,
  runSubAgent,
  ChatMessage,
  ToolCall,
  Mode,
} from "@opencode-lite/core";

const BANNER = "opencode-lite v0.1.0";

export function App() {
  const { exit } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [mode, setMode] = useState<Mode>("build");
  const [busy, setBusy] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [status, setStatus] = useState("initializing...");

  const sessionRef = useRef(new Session());
  const toolsRef = useRef<ToolRegistry | null>(null);
  const mcpRef = useRef<MCPClient | null>(null);
  const initialized = useRef(false);

  // Initialize: load config, MCP servers, skills, custom tools
  useEffect(() => {
    async function init() {
      try {
        const config = await loadConfig();
        sessionRef.current.mode = mode;

        // Register built-in tools
        const registry = new ToolRegistry();
        const builtIns = registerBuiltInTools();
        for (const t of builtIns) {
          registry.register(t);
        }
        toolsRef.current = registry;

        // Load custom tools from config
        if (config.customTools && config.customTools.length > 0) {
          const customLoader = new CustomToolLoader();
          customLoader.registerMany(config.customTools);
          for (const t of customLoader.toToolFunctions()) {
            registry.register(t);
          }
        }

        // Load MCP servers
        if (config.mcpServers && Object.keys(config.mcpServers).length > 0) {
          const mcp = new MCPClient();
          for (const [name, serverConfig] of Object.entries(config.mcpServers)) {
            try {
              await mcp.connect(serverConfig, name);
            } catch (err: any) {
              console.error(`MCP server "${name}" failed: ${err.message}`);
            }
          }
          mcpRef.current = mcp;
          for (const t of mcp.toToolFunctions()) {
            registry.register(t);
          }
        }

        // Load skills
        const skillsLoader = new SkillsLoader();
        const skillPaths = [config.skillsDir, "./skills", "./.opencode/skills"].filter(Boolean);
        const skills = await skillsLoader.loadPaths(skillPaths as string[]);
        if (skills.length > 0) {
          sessionRef.current.setSystemPrompt(skillsLoader.getSystemPromptAddition());
        }

        setStatus(`ready (${registry.getAll().size} tools, ${skills.length} skills)`);
      } catch (err: any) {
        setStatus(`error: ${err.message}`);
      } finally {
        initialized.current = true;
      }
    }
    init();
  }, []);

  useEffect(() => {
    sessionRef.current.mode = mode;
  }, [mode]);

  const getActiveTools = useCallback(() => {
    if (!toolsRef.current) return [];
    const allTools = Array.from(toolsRef.current.getAll().values());
    return filterToolsByMode(allTools, mode);
  }, [mode]);

  const processMessage = useCallback(async (value: string) => {
    if (!value.trim() || busy || !toolsRef.current || !initialized.current) return;

    const cmd = value.trim();
    const [command, ...args] = cmd.split(" ");

    // Slash commands
    if (cmd.startsWith("/")) {
      switch (command.toLowerCase()) {
        case "/quit":
        case "/exit":
          exit();
          return;
        case "/mode":
          setMode(m => (m === "build" ? "plan" : "build"));
          return;
        case "/clear":
          sessionRef.current.clear();
          setMessages([]);
          return;
        case "/undo":
          if (sessionRef.current.undo()) {
            setMessages(sessionRef.current.getHistory().filter(m => m.role !== "system"));
          }
          return;
        case "/help":
          setMessages(prev => [...prev, {
            role: "assistant",
            content: `Commands:
  /help       Show this help
  /mode       Toggle plan/build (or press Tab)
  /clear      Clear conversation
  /undo       Undo last exchange
  /tools      List available tools
  /quit       Exit

Tab key toggles between plan and build mode.`,
          }]);
          return;
        case "/tools":
          if (toolsRef.current) {
            const toolList = Array.from(toolsRef.current.getAll().values())
              .map(t => `  ${t.definition.name}: ${t.definition.description}`)
              .join("\n");
            setMessages(prev => [...prev, { role: "assistant", content: `Available tools:\n${toolList}` }]);
          }
          return;
        case "/model":
          if (args[0]) {
            const config = await loadConfig();
            config.model = args[0];
            await saveConfig(config);
            setMessages(prev => [...prev, { role: "assistant", content: `Model set to: ${args[0]}` }]);
          } else {
            const config = await loadConfig();
            setMessages(prev => [...prev, { role: "assistant", content: `Current: ${config.provider}/${config.model}` }]);
          }
          return;
        case "@general":
        case "@explore":
          // Sub-agent invocation
          const agentType = command === "@general" ? "general" : "explore";
          const prompt = args.join(" ");
          if (!prompt) {
            setMessages(prev => [...prev, { role: "assistant", content: `Usage: ${command} <task description>` }]);
            return;
          }
          setBusy(true);
          setMessages(prev => [...prev, { role: "user", content: value }]);
          try {
            const config = await loadConfig();
            const client = await createClient(config);
            setMessages(prev => [...prev, { role: "assistant", content: `[${agentType} agent working...]` }]);
            const result = await runSubAgent(client, toolsRef.current!, agentType, prompt);
            setMessages(prev => [...prev, {
              role: "assistant",
              content: `[${result.agentName} agent]\n${result.text}`,
            }]);
          } catch (err: any) {
            setMessages(prev => [...prev, { role: "assistant", content: `Agent error: ${err.message}` }]);
          } finally {
            setBusy(false);
          }
          return;
      }
    }

    // Normal message processing
    const session = sessionRef.current;
    session.addUserMessage(value);
    setMessages(session.getHistory().filter(m => m.role !== "system"));
    setBusy(true);
    setStreamText("");

    try {
      const config = await loadConfig();
      const client = await createClient(config);

      let currentText = "";
      let toolCalls: ToolCall[] = [];
      const activeTools = getActiveTools();

      for await (const chunk of client.chat(session.getMessages(), activeTools.map(t => t.definition))) {
        currentText = chunk.text;
        toolCalls = chunk.toolCalls;
        setStreamText(currentText);
      }

      session.addAssistantMessage(currentText, toolCalls);
      setStreamText("");

      // Handle tool calls iteratively
      while (toolCalls.length > 0) {
        const results = [];
        for (const tc of toolCalls) {
          const result = await toolsRef.current!.execute(tc.name, tc.parameters);
          results.push(result);
          setMessages(prev => [
            ...prev,
            { role: "assistant", content: `[${tc.name}]`, toolCalls: [tc] },
            { role: "tool", content: result.content.slice(0, 3000), toolCallId: result.id },
          ]);
        }
        session.addToolResults(results);

        currentText = "";
        toolCalls = [];
        const freshTools = getActiveTools();
        for await (const chunk of client.chat(session.getMessages(), freshTools.map(t => t.definition))) {
          currentText = chunk.text;
          toolCalls = chunk.toolCalls;
          setStreamText(currentText);
        }
        session.addAssistantMessage(currentText, toolCalls);
        setStreamText("");
      }

      setMessages(session.getHistory().filter(m => m.role !== "system"));
    } catch (err: any) {
      const errMsg = `Error: ${err.message}`;
      session.addAssistantMessage(errMsg);
      setMessages(session.getHistory().filter(m => m.role !== "system"));
    } finally {
      setBusy(false);
    }
  }, [busy, exit, getActiveTools]);

  useInput(async (chr, key) => {
    if (key.tab) {
      setMode(m => (m === "build" ? "plan" : "build"));
      return;
    }
    if (key.return && !busy) {
      const val = inputValue;
      setInputValue("");
      await processMessage(val);
      return;
    }
    if (key.backspace) {
      setInputValue(prev => prev.slice(0, -1));
      return;
    }
    if (chr === "\u0003" || key.ctrlC) {
      exit();
      return;
    }
    if (chr) {
      setInputValue(prev => prev + chr);
    }
  });

  return (
    <Box direction="vertical" flexGrow={1}>
      <Box>
        <Text color="cyan" bold>{BANNER}</Text>
        <Box flexGrow={1} />
        <Text color={mode === "build" ? "green" : "yellow"}>{`[${mode.toUpperCase()}]`}</Text>
      </Box>

      <Box color="gray" borderBottomColor="gray" borderBottomStyle="single" />

      <Box direction="vertical" flexGrow={1} overflow="hidden" padding={[0, 1]}>
        {messages.map((m, i) => (
          <MessageBlock key={i} message={m} isLast={i === messages.length - 1} />
        ))}
        {busy && streamText && <Text color="cyan">{streamText}</Text>}
        {busy && !streamText && <Text color="yellow">thinking...</Text>}
        {!initialized.current && <Text color="gray">{status}</Text>}
      </Box>

      <Box color="gray" borderTopColor="gray" borderTopStyle="single" />

      <Box padding={[0, 1]}>
        <Text color="green">{`>`}</Text>
        <Text color="white">{inputValue}</Text>
        <Box width={1}>{busy ? <Text color="yellow">●</Text> : <Text> </Text>}</Box>
      </Box>

      <Box>
        <Text color="gray" dimColor>{status}</Text>
      </Box>
    </Box>
  );
}

function MessageBlock({ message, isLast }: { message: ChatMessage; isLast: boolean }) {
  if (message.role === "user") {
    return (
      <Box direction="vertical">
        <Text color="white" bold wrap="wrap">{message.content}</Text>
      </Box>
    );
  }

  if (message.role === "assistant") {
    return (
      <Box direction="vertical">
        {message.content && <Text color="cyan" wrap="wrap">{message.content}</Text>}
        {message.toolCalls && message.toolCalls.length > 0 && (
          <Box direction="vertical">
            {message.toolCalls.map((tc, i) => (
              <Text key={i} color="yellow">
                {"  "}{tc.name}({JSON.stringify(tc.parameters)})
              </Text>
            ))}
          </Box>
        )}
      </Box>
    );
  }

  if (message.role === "tool") {
    return (
      <Box direction="vertical" padding={[0, 2]}>
        <Text color="magenta">{"▸ tool output:"}</Text>
        <Text color="gray" wrap="wrap">{message.content}</Text>
      </Box>
    );
  }

  return null;
}
