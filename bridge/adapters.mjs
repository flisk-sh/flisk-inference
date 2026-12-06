// One adapter per AI login (services/app/web/src/ai-logins.ts): how to run the official program and read what it prints.
// The program keeps its own login. Nothing here reads, copies or sends it.

// An @path in a message makes Claude read that file, even with every tool off. A zero-width space after each @ stops it.
const ZW = '\u200b';
const SYSTEM = 'You are Claude, in a plain chat. Answer the last User message. You have no tools, files or web access.';
const empty = (v) => v === undefined || (Array.isArray(v) && v.length === 0);

export const ADAPTERS = {
  claude: {
    bin: 'claude',
    models: ['sonnet', 'opus', 'haiku'],
    args: (model) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence',
      '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--disable-slash-commands',
      '--model', model, '--system-prompt', SYSTEM],
    env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', DISABLE_AUTOUPDATER: '1' },
    // The first line is ours, so a message that starts with / is never a command.
    input: (messages) => ('Conversation:\n\n' + messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n')).replaceAll('@', '@' + ZW),
    // One reader per run. Returns { text }, { done: true }, { error } or null for each line. No text passes before `init` shows
    // that nothing Claude could act with is switched on.
    reader() {
      let safe = false, wrote = false;
      return (line) => {
        let j;
        try { j = JSON.parse(line); } catch { return null; }
        if (j.type === 'system' && j.subtype === 'init') {
          safe = Array.isArray(j.tools) && [j.tools, j.mcp_servers, j.slash_commands, j.skills].every(empty);
          return safe ? null : { error: 'unsafe' };
        }
        if (j.type === 'result') {
          if (j.is_error) return { error: /not logged in|\/login/i.test(String(j.result)) ? 'not_logged_in' : 'failed' };
          if (!safe) return { error: 'unsafe' };
          return { done: true, text: wrote ? '' : String(j.result ?? '').replaceAll(ZW, '') };
        }
        const e = j.type === 'stream_event' ? j.event : null;
        if (e?.content_block?.type === 'tool_use' || j.message?.content?.some?.((c) => c.type === 'tool_use')) return { error: 'unsafe' };
        if (e?.type !== 'content_block_delta' || e.delta?.type !== 'text_delta') return null;
        if (!safe) return { error: 'unsafe' };
        wrote = true;
        return { text: e.delta.text.replaceAll(ZW, '') };
      };
    },
  },
};
