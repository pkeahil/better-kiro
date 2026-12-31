# Better Kiro

A web interface for [Kiro CLI](https://kiro.dev/docs/cli/). A small Python server runs `kiro-cli acp` and talks to it over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). A SolidJS app in the browser shows the conversation and lets you answer the agent's permission requests.

Everything runs on your machine, with your own Kiro login.

## Features

**Approve tool calls from the browser.** When the agent wants to run a command, the request appears above the message box with the options Kiro offers. "Deny with reason…" declines and tells the agent why, as Kiro CLI does.

![A permission prompt asking to run a shell command](docs/images/permission-prompt.png)

**Readable shell commands.** Long commands are split over several lines at pipes, `&&`/`||` and flags, and loops, `if` and `case` are laid out with their bodies indented, without changing what they do. Commands are highlighted as shell scripts, a leading `cd <dir> &&` is dimmed, and code inside a command is highlighted in its own language: a heredoc body (`python3 - <<'EOF'`, `cat > file.ts <<'EOF'`) or a quoted script (`python3 -c '…'`, `node -e '…'`, `jq`, `awk`, SQL clients). Each tool call collapses to one line and expands to show the command and its output, each in its own window that scrolls, with a Copy button.

![A tool call expanded to show a multi-line shell command](docs/images/shell-command.png)

**Thinking, tool calls and replies look different.** The agent's reasoning sits in its own collapsible block, tool calls stay compact, and replies are rendered as markdown.

![An expanded thinking block](docs/images/thinking.png)

**File writes and edits as code.** A file the agent writes is shown highlighted for its language. A replacement is shown as a diff with line numbers and the lines around it (when the edit is seen live, or from Kiro's saved copy of the file when a session is loaded), and the permission prompt shows what a write or replace would change before you approve it.

**How full the context is, and what it costs.** The header shows how much of the context window the session uses, green below 50%, yellow up to 80% (where Kiro summarizes the conversation) and red after, next to the credits the whole session has used. Each turn ends with its own credits and time. Clicking the chip opens the breakdown.

![The chat, with the context usage and credits in the header and a turn's credits under its last message](docs/images/chat-context-and-credits.png)

![The context dialog: the window as a bar, with what fills it, and the session's credits](docs/images/context-dialog.png)

**Session details, and changing the model.** The ⓘ button opens the session's title, times, ID and folder, lists to change its model, agent and effort level, and commands to continue it or look inside it from a terminal, each with a Copy button.

![The session details dialog](docs/images/session-details-dialog.png)

**Slash commands.** Typing `/` lists Kiro's skills and agents and the app's own commands. `/model`, `/agent` and `/effort` list their choices once you type a space, filtering as you type.

![The slash command menu](docs/images/command-menu.png)

**Your plan and credits.** The Usage button at the bottom of the sidebar (or `/usage`) shows your plan, the credits used this cycle and any bonus credits.

![The usage dialog](docs/images/usage-dialog.png)

Also:

- Resume any session stored by Kiro, including ones started in Kiro CLI. Its history is replayed into the chat.
- Sessions are grouped by folder. Each folder can start a new session or open one of its older sessions, and folders and sessions can be hidden from the sidebar without deleting anything from Kiro. The view is stored in `~/.config/better-kiro/workspace.json` (or under `$XDG_CONFIG_HOME`), so every frontend shows the same folders.
- New sessions are started from a dialog with folder completion for the working directory.
- Sub-agents show as one card: its report first, then its Activity (its thinking, messages and tool calls, in order) and the Task it was given as dropdowns, with a live "now: …" line while it works. A sub-agent's permission request says which sub-agent is asking.
- Typing `/` in the message box opens a menu of commands: Kiro's skills and custom agents for the session, and the app's own commands: `/usage` shows your plan and credits, and `/model`, `/agent` and `/effort` change the session's model, agent and effort level (after `/model ` the menu lists the choices, with each model's credit rate; Tab completes a name and Enter applies it). `/effort` is greyed out for a model that has no effort levels. The same settings are in the session details dialog (the ⓘ button), and the header shows them. App commands are listed in `frontend/src/commands.ts`.
- Replies stream in as they are written. The view only follows new text if you are already at the bottom. Code blocks in replies have a Copy button.
- Light and dark themes follow your OS setting.
- The sidebar can be resized by dragging. Scrollbars appear while the pointer is over the area they scroll.

## Requirements

- [Kiro CLI](https://kiro.dev/docs/cli/) with the V3 agent engine, signed in (`kiro-cli login`)
- Python 3.13 or newer and [uv](https://docs.astral.sh/uv/)
- Node.js 20.19+ or 22.12+

## Run

Build the frontend once, then start the server. It serves the app and the API together on http://localhost:8000:

```sh
cd frontend
npm install
npm run build

cd ../server
uv sync
uv run kiro-acp
```

Open http://localhost:8000, create a session or pick one from the sidebar, and send a message. Run `npm run build` again after changing the frontend.

### Developing the frontend

For hot reload, run Vite's dev server next to the server and open http://localhost:5173 instead:

```sh
cd frontend
npm run dev
```

## Configuration

All settings are environment variables and all are optional.

| Variable                 | Used by  | Default                 | Purpose                                                              |
| ------------------------ | -------- | ----------------------- | -------------------------------------------------------------------- |
| `KIRO_CLI_PATH`          | server   | `kiro-cli` on `PATH`    | Path to the `kiro-cli` binary.                                       |
| `KIRO_ACP_HOST`          | server   | `127.0.0.1`             | Address the server listens on.                                       |
| `KIRO_ACP_PORT`          | server   | `8000`                  | Port the server listens on.                                          |
| `KIRO_ACP_CORS_ORIGINS`  | server   | `http://localhost:5173` | Comma-separated other frontend origins allowed to call the API. The server's own address is always allowed. |
| `KIRO_ACP_ALLOWED_HOSTS` | server   | `localhost,127.0.0.1`   | Comma-separated `Host` header values the server accepts.             |
| `KIRO_ACP_FRONTEND_DIR`  | server   | `frontend/dist`         | The built frontend to serve at `/`.                                  |
| `KIRO_ACP_TOKEN`         | server   | not set                 | If set, every request must send `Authorization: Bearer <token>`.    |
| `VITE_API_URL`           | frontend | see purpose             | Where the frontend finds the server. The built app uses the address it was loaded from; `npm run dev` uses `http://localhost:8000`. |

## Security

The agent can read and change your files and run commands as your user. Anyone who can send requests to the server can make it do so.

- The server only listens on `127.0.0.1` by default, so only programs on your machine can reach it.
- It refuses browser requests from pages other than the frontend (`Origin` check) and requests addressed to other host names (`Host` check, which blocks DNS rebinding).
- If you make the server reachable from other machines, set `KIRO_ACP_TOKEN` and put it behind HTTPS. The browser frontend can't send the token yet, so this is currently only useful for non-browser clients.

## How it works

```
browser (SolidJS)  ──HTTP POST──▶  server (FastAPI)  ──JSON-RPC over stdio──▶  kiro-cli acp
                   ◀──WebSocket──                     ◀──────────────────────
```

The server owns the `kiro-cli acp` process. The frontend sends commands as `POST` requests and receives everything else over one WebSocket. The server builds each session's conversation from Kiro's events (messages, tool calls, permission requests, whether the agent is busy), so a frontend never handles Kiro's raw events. A page that subscribes to a session first gets the conversation as one message, with only its newest 100 items, then small changes as they happen. Older items are fetched over HTTP, 100 at a time, as you scroll up, so a long session opens as quickly as a short one. That one connection carries every open tab, so background tabs stay up to date. After a dropped connection, the page subscribes again and gets a fresh snapshot, so nothing needs to be remembered between connections. The messages are described in `server/src/kiro_acp/gateway.py`.

| Endpoint                          | Purpose                                                          |
| --------------------------------- | ---------------------------------------------------------------- |
| `GET /sessions`                   | List the sessions Kiro has stored, newest first.                 |
| `POST /sessions`                  | Start a session, optionally in a given working directory.        |
| `POST /sessions/{id}/open`        | Resume a stored session, and put it back in the sidebar.        |
| `POST /sessions/{id}/prompt`      | Send a message.                                                  |
| `POST /sessions/{id}/cancel`      | Stop the current turn.                                           |
| `PUT /sessions/{id}/config/{option}` | Change the session's `model`, `mode` (agent) or `effortLevel`.  |
| `GET /sessions/{id}/items?before=` | Older items of a conversation, for scrolling up.                |
| `WS /ws?v=2`                      | The conversations of every session the page subscribes to.       |
| `POST /permissions/{id}`          | Answer a permission request, optionally with a reason to decline. |
| `GET /directories?path=`          | List the folders inside a folder, for picking a working directory. |
| `GET /usage`                      | Your plan and credits, as Kiro reports them.                     |
| `GET /workspace`                  | The sidebar's folders and hidden sessions.                      |
| `POST`/`DELETE /workspace/folders` | Add or remove a folder from the sidebar.                       |
| `PUT`/`DELETE /workspace/hidden-sessions/{id}` | Hide a session from the sidebar, or show it again. |

## Project layout

- `server/src/kiro_acp/acp.py`: the ACP client. Starts `kiro-cli acp` and handles JSON-RPC.
- `server/src/kiro_acp/sessions.py`: session state, the event log and pending permission requests.
- `server/src/kiro_acp/workspace.py`: the sidebar's folders and hidden sessions, stored in a JSON file.
- `server/src/kiro_acp/conversation.py`: builds a session's conversation from Kiro's events.
- `server/src/kiro_acp/gateway.py`: the WebSocket that streams conversations to the browser.
- `server/src/kiro_acp/api.py`: the HTTP API.
- `frontend/src/`: the SolidJS app. `gateway.ts` is the WebSocket connection, `streams.ts` keeps each open tab's conversation up to date, `chat.ts` applies the server's changes to a conversation, and `shellFormat.ts` lays out shell commands.
- `docs/acp-messages.md`: real ACP messages captured from Kiro CLI, as a reference.
- `server/prototype/`: the first command-line version, kept for reference.
