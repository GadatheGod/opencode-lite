import React, { useState, useRef, useCallback, useEffect } from "react";
import { render, useApp, useInput, useStdin, useStdout, Text, Box } from "ink";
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
import { basename } from "node:path";

const BANNER = "opencode-lite v0.1.0";
const CWD = basename(process.cwd());

function useLineInput(
  onSubmit: (value: string) => void,
  disabled: boolean,
  onScrollUp?: () => void,
  onScrollDown?: () => void,
): { value: string; cursorPos: number } {
  const [inputValue, setInputValue] = useState("");
  const [cursorPos, setCursorPos] = useState(0);
  const inputValueRef = useRef(inputValue);
  const cursorPosRef = useRef(cursorPos);
  const disabledRef = useRef(disabled);
  const scrollUpRef = useRef(onScrollUp);
  const scrollDownRef = useRef(onScrollDown);

  inputValueRef.current = inputValue;
  cursorPosRef.current = cursorPos;
  disabledRef.current = disabled;
  scrollUpRef.current = onScrollUp;
  scrollDownRef.current = onScrollDown;

  const { stdin } = useStdin();

  useEffect(() => {
    let escSeq = "";
    let escTimer: ReturnType<typeof setTimeout> | null = null;

    const processEscSeq = (seq: string) => {
      if (disabledRef.current) return;
      const pos = cursorPosRef.current;
      const val = inputValueRef.current;

      // PageUp / PageDown — scroll messages
      if (seq === "\x1b[5~") { scrollUpRef.current?.(); return; }
      if (seq === "\x1b[6~") { scrollDownRef.current?.(); return; }

      // Arrow keys in input
      if (seq === "\x1b[D" || seq === "\x1bOD") setCursorPos(p => Math.max(0, p - 1));
      else if (seq === "\x1b[C" || seq === "\x1bOC") setCursorPos(p => Math.min(val.length, p + 1));
      else if (seq === "\x1b[A" || seq === "\x1bOA") { /* Up — ignore in single-line input */ }
      else if (seq === "\x1b[B" || seq === "\x1bOB") { /* Down — ignore */ }
      else if (seq === "\x1b[3~") {
        // Delete key
        setInputValue(prev => pos < prev.length ? prev.slice(0, pos) + prev.slice(pos + 1) : prev);
      }
      else if (seq === "\x1b[1~" || seq === "\x1bOH") setCursorPos(0); // Home
      else if (seq === "\x1b[4~" || seq === "\x1bOF") setCursorPos(val.length); // End
    };

    const onData = (chunk: string | Buffer) => {
      if (disabledRef.current) return;
      const data = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (!data) return;

      for (let i = 0; i < data.length; i++) {
        const code = data[i].charCodeAt(0);
        const val = inputValueRef.current;
        const pos = cursorPosRef.current;

        // ESC start
        if (code === 0x1b) {
          if (escTimer) clearTimeout(escTimer);
          escSeq = data[i];
          escTimer = setTimeout(() => {
            escTimer = null;
            if (escSeq === "\x1b") { setInputValue(""); setCursorPos(0); }
            escSeq = "";
          }, 50);
          continue;
        }

        // Building escape sequence — terminal CSI sequences end with char >= 0x40 ('@')
        if (escSeq) {
          if (escTimer) clearTimeout(escTimer);
          escTimer = null;
          escSeq += data[i];
          if (data[i].charCodeAt(0) >= 0x40) {
            processEscSeq(escSeq);
            escSeq = "";
          }
          continue;
        }

        // Ctrl+C — exit
        if (code === 3) { process.exit(0); continue; }

        // Enter — submit
        if (code === 13 || code === 10) {
          onSubmit(inputValueRef.current);
          setInputValue("");
          setCursorPos(0);
          continue;
        }

        // Backspace / Delete
        if (code === 8 || code === 127) {
          if (pos > 0) {
            setInputValue(prev => prev.slice(0, pos - 1) + prev.slice(pos));
            setCursorPos(pos - 1);
          }
          continue;
        }

        // Ctrl shortcuts
        if (code >= 1 && code <= 31) {
          const letter = String.fromCharCode(code + 96);
          if (letter === "a") { setCursorPos(0); continue; }      // Ctrl+A — home
          if (letter === "e") { setCursorPos(val.length); continue; } // Ctrl+E — end
          if (letter === "u") { setInputValue(""); setCursorPos(0); continue; } // Ctrl+U — clear line
          if (letter === "k") { setInputValue(prev => prev.slice(0, pos)); continue; } // Ctrl+K — delete to end
          if (letter === "w") {
            let np = pos;
            setInputValue(prev => {
              let j = pos;
              while (j > 0 && prev[j - 1] === " ") j--;
              while (j > 0 && prev[j - 1] !== " ") j--;
              np = j;
              return prev.slice(0, j) + prev.slice(pos);
            });
            setCursorPos(np);
            continue;
          }
        }

        // Printable chars
        if (code >= 32) {
          setInputValue(prev => prev.slice(0, pos) + data[i] + prev.slice(pos));
          setCursorPos(pos + 1);
        }
      }
    };

    stdin.setEncoding("utf8");
    stdin.on("data", onData);
    return () => {
      stdin.off("data", onData);
      if (escTimer) clearTimeout(escTimer);
    };
  }, [stdin, onSubmit]);

  // Swallow Ink's useInput so our raw stdin handler is sole owner
  useInput((_input, _key) => {});

  return { value: inputValue, cursorPos };
}

export function App() {
  const { exit } = useApp();
  const { columns, rows } = useStdout();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mode, setMode] = useState<Mode>("build");
  const [busy, setBusy] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [status, setStatus] = useState("initializing...");
  const [connectionStatus, setConnectionStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [providerName, setProviderName] = useState("unknown");
  const [modelName, setModelName] = useState("unknown");
  const [totalTokens, setTotalTokens] = useState(0);

  // Scroll state: how many lines from bottom we're scrolled up
  const [scrollUp, setScrollUp] = useState(0);
  const scrollUpRef = useRef(0);
  scrollUpRef.current = scrollUp;

  const sessionRef = useRef(new Session());
  const toolsRef = useRef<ToolRegistry | null>(null);
  const mcpRef = useRef<MCPClient | null>(null);
  const initializedRef = useRef(false);
  const busyRef = useRef(false);
  const modeRef = useRef<Mode>("build");
  const totalTokensRef = useRef(0);

  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { sessionRef.current.mode = mode; }, [mode]);

  // Scroll handlers
  const handleScrollPageUp = useCallback(() => {
    setScrollUp(prev => prev + 5);
  }, []);

  const handleScrollPageDown = useCallback(() => {
    setScrollUp(prev => Math.max(0, prev - 5));
  }, []);

  // Auto-scroll to bottom when content grows (new messages / streaming)
  const prevContentLen = useRef(0);
  useEffect(() => {
    const currentLen = messages.reduce((s, m) => s + m.content.length, 0) + streamText.length;
    if (scrollUp > 0 && currentLen > prevContentLen.current) {
      setScrollUp(0);
    }
    prevContentLen.current = currentLen;
  });

  // Init
  useEffect(() => {
    async function init() {
      try {
        const config = await loadConfig();
        sessionRef.current.mode = mode;
        setProviderName(config.provider);
        setModelName(config.model || "default");

        const registry = new ToolRegistry();
        const builtIns = registerBuiltInTools();
        for (const t of builtIns) registry.register(t);
        toolsRef.current = registry;

        if (config.customTools && config.customTools.length > 0) {
          const customLoader = new CustomToolLoader();
          customLoader.registerMany(config.customTools);
          for (const t of customLoader.toToolFunctions()) registry.register(t);
        }

        if (config.mcpServers && Object.keys(config.mcpServers).length > 0) {
          const mcp = new MCPClient();
          for (const [name, serverConfig] of Object.entries(config.mcpServers)) {
            try { await mcp.connect(serverConfig, name); }
            catch (err: any) { console.error(`MCP "${name}" failed: ${err.message}`); }
          }
          mcpRef.current = mcp;
          for (const t of mcp.toToolFunctions()) registry.register(t);
        }

        const skillsLoader = new SkillsLoader();
        const skillPaths = [config.skillsDir, "./skills", "./.opencode/skills"].filter(Boolean);
        const skills = await skillsLoader.loadPaths(skillPaths as string[]);
        if (skills.length > 0) {
          sessionRef.current.setSystemPrompt(skillsLoader.getSystemPromptAddition());
        }

        setConnectionStatus("connected");
        setStatus(`ready (${registry.getAll().size} tools, ${skills.length} skills)`);
      } catch (err: any) {
        setConnectionStatus("error");
        setStatus(`error: ${err.message}`);
      } finally {
        initializedRef.current = true;
      }
    }
    init();
  }, []);

  const getActiveTools = useCallback(() => {
    if (!toolsRef.current) return [];
    return filterToolsByMode(
      Array.from(toolsRef.current.getAll().values()),
      modeRef.current
    );
  }, []);

  // Message handler
  const processMsgRef = useRef<(value: string) => void>(() => {});

  useEffect(() => {
    async function handleMessage(value: string) {
      if (!value.trim() || busyRef.current || !toolsRef.current || !initializedRef.current) return;

      const cmd = value.trim();
      const [command, ...args] = cmd.split(" ");

      if (cmd.startsWith("/")) {
        switch (command.toLowerCase()) {
          case "/quit":
          case "/exit": exit(); return;
          case "/mode": setMode(m => m === "build" ? "plan" : "build"); return;
          case "/clear": sessionRef.current.clear(); setMessages([]); setTotalTokens(0); totalTokensRef.current = 0; return;
          case "/undo":
            if (sessionRef.current.undo()) {
              setMessages(sessionRef.current.getHistory().filter(m => m.role !== "system"));
            }
            return;
          case "/help":
            setMessages(prev => [...prev, { role: "assistant", content: `Commands:
  /help       Show this help
  /mode       Toggle plan/build mode
  /clear      Clear conversation
  /undo       Undo last exchange
  /tools      List available tools
  /model      Show/change model
  /quit       Exit

Scroll: PageUp/PageDown to scroll messages` }]);
            return;
          case "/tools":
            if (toolsRef.current) {
              const list = Array.from(toolsRef.current.getAll().values())
                .map(t => `  ${t.definition.name}: ${t.definition.description}`)
                .join("\n");
              setMessages(prev => [...prev, { role: "assistant", content: `Available tools:\n${list}` }]);
            }
            return;
          case "/model":
            if (args[0]) {
              const cfg = await loadConfig();
              cfg.model = args[0];
              await saveConfig(cfg);
              setModelName(args[0]);
              setMessages(prev => [...prev, { role: "assistant", content: `Model set to: ${args[0]}` }]);
            } else {
              const cfg = await loadConfig();
              setMessages(prev => [...prev, { role: "assistant", content: `Current: ${cfg.provider}/${cfg.model}` }]);
            }
            return;
          case "@general":
          case "@explore": {
            const agentType = command === "@general" ? "general" : "explore";
            const prompt = args.join(" ");
            if (!prompt) {
              setMessages(prev => [...prev, { role: "assistant", content: `Usage: ${command} <task>` }]);
              return;
            }
            setBusy(true);
            setMessages(prev => [...prev, { role: "user", content: value }]);
            try {
              const config = await loadConfig();
              const client = await createClient(config);
              const result = await runSubAgent(client, toolsRef.current!, agentType, prompt);
              setMessages(prev => [...prev, { role: "assistant", content: `[${result.agentName}]\n${result.text}` }]);
            } catch (err: any) {
              setMessages(prev => [...prev, { role: "assistant", content: `Agent error: ${err.message}` }]);
            } finally { setBusy(false); }
            return;
          }
        }
      }

      // Normal chat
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

        totalTokensRef.current += Math.ceil(currentText.length / 4);
        setTotalTokens(totalTokensRef.current);
        session.addAssistantMessage(currentText, toolCalls);
        setStreamText("");

        while (toolCalls.length > 0) {
          const results: any[] = [];
          for (const tc of toolCalls) {
            const result = await toolsRef.current!.execute(tc.name, tc.parameters, tc.id);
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

          totalTokensRef.current += Math.ceil(currentText.length / 4);
          setTotalTokens(totalTokensRef.current);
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
    }

    processMsgRef.current = handleMessage;
  }, [exit, getActiveTools]);

  const handleSubmit = useCallback((value: string) => {
    if (!busyRef.current) processMsgRef.current(value);
  }, []);

  // Wire scroll callbacks into input handler
  const { value: inputValue, cursorPos } = useLineInput(
    handleSubmit, busy, handleScrollPageUp, handleScrollPageDown
  );

  // Layout math — FIXED heights (no flexGrow) to pin footer at bottom
  const termWidth = columns || 80;
  const termHeight = rows || 24;
  const fixedRows = 5; // header(1) + sep(1) + sep(1) + input(1) + status(1)
  const msgAreaRows = Math.max(termHeight - fixedRows, 3);
  const wrapW = termWidth - 2;

  // Word-wrap
  const wrapText = (text: string, maxW: number): string[] => {
    const out: string[] = [];
    for (const raw of text.split("\n")) {
      if (!raw) { out.push(""); continue; }
      let line = "";
      for (const word of raw.split(" ")) {
        const candidate = line ? line + " " + word : word;
        if (candidate.length > maxW && line) {
          out.push(line);
          line = word.length > maxW ? word.slice(0, maxW) : word;
          if (word.length > maxW) {
            let rest = word.slice(maxW);
            while (rest.length > maxW) { out.push(rest.slice(0, maxW)); rest = rest.slice(maxW); }
            if (rest) line = rest;
          }
        } else {
          line = candidate;
        }
      }
      if (line) out.push(line);
    }
    return out;
  };

  // Build all lines
  const allLines: { text: string; color: "white" | "cyan" | "yellow" | "magenta" }[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      for (const l of wrapText(m.content, wrapW)) allLines.push({ text: l, color: "white" });
    } else if (m.role === "assistant") {
      if (m.content) {
        for (const l of wrapText(m.content, wrapW)) allLines.push({ text: l, color: "cyan" });
      }
      if (m.toolCalls) {
        for (const tc of m.toolCalls) allLines.push({ text: `[${tc.name}]`, color: "yellow" });
      }
    } else if (m.role === "tool") {
      for (const l of wrapText(`[tool] ${m.content || ""}`, wrapW)) allLines.push({ text: l, color: "magenta" });
    }
  }

  // Streaming indicator
  if (busy && streamText) {
    for (const l of wrapText(streamText, wrapW)) allLines.push({ text: l, color: "cyan" });
  } else if (busy) {
    allLines.push({ text: "thinking...", color: "yellow" });
  }

  // Scroll math
  const totalLines = allLines.length;
  const maxScrollUp = Math.max(0, totalLines - msgAreaRows);
  const clampedScroll = Math.min(scrollUp, maxScrollUp);

  // Which lines to show: bottom-aligned by default (scrollUp=0 shows tail)
  const fromIdx = Math.max(0, totalLines - msgAreaRows - clampedScroll);
  const toIdx = Math.max(fromIdx, totalLines - clampedScroll);
  const visibleLines = allLines.slice(fromIdx, toIdx);

  // Top padding to fill viewport when content is short
  const topPad = Math.max(0, msgAreaRows - visibleLines.length);

  // Scrollbar: thumb position within visible area
  const needsScrollbar = totalLines > msgAreaRows;
  const scrollThumbPos = needsScrollbar
    ? Math.round((fromIdx / totalLines) * (msgAreaRows - 1))
    : -1;

  // Connection indicator
  const connColor = connectionStatus === "connected" ? "green" : connectionStatus === "error" ? "red" : "yellow";
  const connIcon = connectionStatus === "connected" ? "●" : connectionStatus === "error" ? "✗" : "◌";

  return (
    <Box flexDirection="column">
      {/* Header — exactly 1 row */}
      <Box flexDirection="row">
        <Text color="cyan" bold>{BANNER}</Text>
        <Box flexGrow={1} />
        <Text color={mode === "build" ? "green" : "yellow"}>{`[${mode.toUpperCase()}]`}</Text>
      </Box>

      {/* Separator — exactly 1 row */}
      <Box flexDirection="row">
        <Text color="gray">{`─`.repeat(termWidth)}</Text>
      </Box>

      {/* Message area — exactly msgAreaRows rows */}
      <Box flexDirection="column">
        {/* Top padding */}
        {Array.from({ length: topPad }).map((_, i) => (
          <Box key={`tp-${i}`} />
        ))}

        {/* Visible lines with scrollbar column */}
        {visibleLines.map((l, i) => (
          <Box key={i} flexDirection="row">
            <Text color={l.color}>{l.text}</Text>
            <Box flexGrow={1} />
            {needsScrollbar && (
              <Text color={i === scrollThumbPos ? "white" : "black"}>
                {i === scrollThumbPos ? "▓" : "░"}
              </Text>
            )}
          </Box>
        ))}

        {/* Bottom padding to fill remaining rows — pins footer at bottom */}
        {Array.from({ length: Math.max(0, msgAreaRows - topPad - visibleLines.length) }).map((_, i) => (
          <Box key={`bp-${i}`} />
        ))}
      </Box>

      {/* Separator — exactly 1 row */}
      <Box flexDirection="row">
        <Text color="gray">{`─`.repeat(termWidth)}</Text>
      </Box>

      {/* Input prompt — pinned to bottom area, exactly 1 row */}
      <Box flexDirection="row">
        <Text color="green">{`> `}</Text>
        {!busy && (
          <>
            <Text color="white">{inputValue.slice(0, cursorPos)}</Text>
            <Text color="white" invert>{` `}</Text>
            <Text color="white">{inputValue.slice(cursorPos)}</Text>
          </>
        )}
        {busy && <Text color="yellow">●</Text>}
      </Box>

      {/* Status bar — always last row of terminal */}
      <Box flexDirection="row">
        <Text color={connColor}>{connIcon}</Text>
        <Text color="gray"> {providerName}/{modelName}</Text>
        {totalTokens > 0 && <Text color="gray"> {totalTokens.toLocaleString()} tok</Text>}
        {scrollUp > 0 && <Text color="yellow"> scroll:{scrollUp}</Text>}
        <Box flexGrow={1} />
        <Text color="gray">{CWD}</Text>
        <Text color="gray"> {status}</Text>
      </Box>
    </Box>
  );
}
