/** JSON-safe chat turn types shared by the assistant UI and server action. */

export type ChatTurn =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string }
  | {
      role: "tool";
      toolCallId: string;
      toolName: string;
      summary: string;
      content: string;
      mutated: boolean;
    }
  | {
      role: "assistant_tool_calls";
      toolCalls: { id: string; name: string; arguments: string }[];
    };

export type AssistantChatResult = {
  newTurns: ChatTurn[];
  error?: string;
};
