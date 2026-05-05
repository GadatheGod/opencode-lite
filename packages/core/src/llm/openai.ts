import { ChatClient, ChatMessage, ToolDefinition, LLMResponse } from "../types.js";

export async function createOpenAIProvider(
  model: string,
  apiKey?: string,
  baseUrl?: string,
): Promise<ChatClient> {
  const url = baseUrl || "https://api.openai.com/v1/chat/completions";
  const key = apiKey || process.env.OPENAI_API_KEY;

  // Only require key for official OpenAI API, not local endpoints
  if (!key && !baseUrl && !process.env.OPENAI_BASE_URL) {
    throw new Error("OpenAI API key required. Set OPENAI_API_KEY or config.apiKey");
  }

  return {
    async *chat(messages: ChatMessage[], tools: ToolDefinition[]) {
      const body: Record<string, unknown> = {
        model,
        messages: mapMessages(messages),
        stream: true,
      };

      if (tools.length) {
        body.tools = tools.map(t => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: {
              type: "object",
              properties: t.parameters,
              required: Object.entries(t.parameters)
                .filter(([, p]) => (p as { required?: boolean }).required)
                .map(([k]) => k),
            },
          },
        }));
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (key) headers.Authorization = `Bearer ${key}`;

      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const err = await res.text();
        throw new Error(`OpenAI error ${res.status}: ${err}`);
      }

      if (!res.body) throw new Error("No response body");

      let fullText = "";
      let toolCalls: LLMResponse["toolCalls"] = [];
      let jsonBuf = "";

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      let done = false;
      while (!done) {
        const { done: readerDone, value } = await reader.read();
        if (readerDone) break;

        jsonBuf += decoder.decode(value, { stream: true });
        const lines = jsonBuf.split("\n");
        jsonBuf = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") { done = true; break; }

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta;
            if (!delta) continue;

            if (delta.content) {
              fullText += delta.content;
              yield { text: fullText, toolCalls };
            }

            if (delta.tool_calls) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index;
                if (!toolCalls[idx]) {
                  toolCalls[idx] = {
                    id: tc.id || `call_${idx}`,
                    name: tc.function?.name || "",
                    parameters: {},
                  };
                }
                if (tc.function?.arguments) {
                  (toolCalls[idx] as any)._argStr =
                    ((toolCalls[idx] as any)._argStr || "") + tc.function.arguments;
                }
              }
            }
          } catch {
            // Skip malformed chunks during streaming
          }
        }
      }

      // Parse accumulated argument strings
      for (const tc of toolCalls) {
        const argStr = (tc as any)._argStr;
        if (argStr) {
          try {
            tc.parameters = JSON.parse(argStr);
          } catch {
            tc.parameters = {};
          }
          delete (tc as any)._argStr;
        }
      }

      yield { text: fullText, toolCalls };
    },
  };
}

function mapMessages(messages: ChatMessage[]): any[] {
  return messages.map(m => {
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
      };
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map(tc => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.parameters),
          },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}
