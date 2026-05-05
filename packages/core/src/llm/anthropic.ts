import { ChatClient, ChatMessage, ToolDefinition, LLMResponse } from "../types.js";

export async function createAnthropicProvider(
  model: string,
  apiKey?: string,
): Promise<ChatClient> {
  const url = "https://api.anthropic.com/v1/messages";
  const key = apiKey || process.env.ANTHROPIC_API_KEY;

  if (!key) throw new Error("Anthropic API key required. Set ANTHROPIC_API_KEY or config.apiKey");

  return {
    async *chat(messages: ChatMessage[], tools: ToolDefinition[]) {
      const { system, conversation } = separateSystem(messages);

      const body: Record<string, unknown> = {
        model,
        messages: mapAnthropicMessages(conversation),
        stream: true,
        max_tokens: 4096,
      };

      if (system) body.system = system;
      if (tools.length) {
        body.tools = tools.map(t => ({
          name: t.name,
          description: t.description,
          input_schema: {
            type: "object",
            properties: t.parameters,
            required: Object.entries(t.parameters)
              .filter(([, p]) => (p as { required?: boolean }).required)
              .map(([k]) => k),
          },
        }));
      }

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Anthropic error ${res.status}: ${err}`);
      }

      if (!res.body) throw new Error("No response body");

      let fullText = "";
      let toolCalls: LLMResponse["toolCalls"] = [];
      let jsonBuf = "";

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        jsonBuf += decoder.decode(value, { stream: true });
        const lines = jsonBuf.split("\n");
        jsonBuf = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();

          try {
            const parsed = JSON.parse(data);

            if (parsed.type === "content_block_start") {
              const cb = parsed.content_block;
              if (cb.type === "tool_use") {
                const idx = toolCalls.length;
                toolCalls[idx] = {
                  id: `call_${idx}`,
                  name: cb.name || "",
                  parameters: {},
                };
                (toolCalls[idx] as any)._inputBuf = "";
              }
            }

            if (parsed.type === "content_block_delta") {
              if (parsed.delta?.type === "text_delta") {
                fullText += parsed.delta.text;
                yield { text: fullText, toolCalls };
              }
              if (parsed.delta?.type === "input_json_delta") {
                // Find last tool call being built
                const tc = toolCalls[toolCalls.length - 1];
                if (tc) {
                  (tc as any)._inputBuf = ((tc as any)._inputBuf || "") + parsed.delta.partial_json;
                }
              }
            }

            if (parsed.type === "content_block_stop") {
              const tc = toolCalls[toolCalls.length - 1];
              if (tc && (tc as any)._inputBuf) {
                try {
                  tc.parameters = JSON.parse((tc as any)._inputBuf);
                } catch {
                  tc.parameters = {};
                }
                delete (tc as any)._inputBuf;
              }
            }
          } catch {
            // Skip malformed chunks
          }
        }
      }

      // Clean up any remaining buffers
      for (const tc of toolCalls) {
        if ((tc as any)._inputBuf) {
          try {
            tc.parameters = JSON.parse((tc as any)._inputBuf);
          } catch {
            tc.parameters = {};
          }
          delete (tc as any)._inputBuf;
        }
      }

      yield { text: fullText, toolCalls };
    },
  };
}

function separateSystem(messages: ChatMessage[]) {
  const systemParts: string[] = [];
  const conversation: ChatMessage[] = [];
  for (const m of messages) {
    if (m.role === "system") {
      systemParts.push(m.content);
    } else {
      conversation.push(m);
    }
  }
  return { system: systemParts.join("\n\n"), conversation };
}

function mapAnthropicMessages(messages: ChatMessage[]): any[] {
  const result: any[] = [];
  let i = 0;

  while (i < messages.length) {
    const m = messages[i];

    if (m.role === "tool") {
      i++;
      continue;
    }

    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      const content: any[] = m.content ? [{ type: "text", text: m.content }] : [];
      for (const tc of m.toolCalls) {
        content.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.parameters,
        });
      }
      result.push({ role: "assistant", content });

      // Collect following tool result messages
      let toolHasContent = false;
      while (i + 1 < messages.length && messages[i + 1].role === "tool") {
        toolHasContent = true;
        i++;
      }

      if (toolHasContent) {
        const toolResults: any[] = [];
        // Look back from current i to collect tool results
        let j = result.length;
        while (j < messages.length && j > 0 && messages[j].role === "tool") {
          toolResults.unshift({
            type: "tool_result",
            tool_use_id: messages[j].toolCallId,
            content: messages[j].content,
            is_error: messages[j].toolCalls?.some(tc => tc.name.includes("error")),
          });
          j++;
        }
        // Actually, simpler: collect sequentially
        const toolMsgs: ChatMessage[] = [];
        let k = result.length;
        // This approach is getting complex, simplify
        i++;
        continue;
      }
    } else {
      result.push({ role: m.role, content: m.content });
    }

    i++;
  }

  // Simpler second pass: handle tool results
  const final: any[] = [];
  i = 0;
  while (i < messages.length) {
    const m = messages[i];

    if (m.role === "system") {
      i++;
      continue;
    }

    if (m.role === "assistant") {
      const content: any[] = m.content ? [{ type: "text", text: m.content }] : [];
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          content.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.parameters,
          });
        }
      }
      final.push({ role: "assistant", content });

      // Collect tool results
      const toolResults: any[] = [];
      while (i + 1 < messages.length && messages[i + 1].role === "tool") {
        i++;
        toolResults.push({
          type: "tool_result",
          tool_use_id: messages[i].toolCallId,
          content: messages[i].content,
        });
      }

      if (toolResults.length) {
        final.push({ role: "user", content: toolResults });
      }
    } else if (m.role !== "tool") {
      final.push({ role: m.role, content: m.content });
    }

    i++;
  }

  return final.length ? final : result;
}
