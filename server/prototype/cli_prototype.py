import json
import os
import subprocess

from rich import print
from rich.console import Console

proc = subprocess.Popen(
    [os.path.expanduser("~/.local/bin/kiro-cli"), "acp"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    text=True
)

console = Console()
spinner = console.status("Running tools...")
running = set()
titles = {}


def send(message):
    proc.stdin.write(json.dumps(message) + "\n")
    proc.stdin.flush()


def wait_for_response(request_id):
    while True:
        kiro_output = proc.stdout.readline()
        kiro_output = json.loads(kiro_output)

        method = kiro_output.get("method")
        message_id = kiro_output.get("id")

        if method == "session/update":
            update = kiro_output["params"]["update"]
            update_type = update["sessionUpdate"]

            if update_type == "agent_message_chunk":
                content = update["content"]["text"]
                print(content, end="", flush=True)

            elif update_type == "agent_thought_chunk":
                content = update["content"]["text"]
                print(f"[grey50]{content}[/grey50]", end="", flush=True)

            elif update_type == "tool_call":
                print()
                title = update["title"]
                command = update["rawInput"]["command"]
                tool_call_id = update["toolCallId"]
                titles[tool_call_id] = title

                print(f"  {title}")
                print(f"  command: {command}")

            elif update_type == "tool_call_update":
                tool_call_id = update["toolCallId"]
                status = update["status"]

                description = update.get("rawInput", {}).get("description")
                if update.get("title"):
                    titles[tool_call_id] = update["title"]

                elif description:
                    titles[tool_call_id] = description

                title = titles.get(tool_call_id)
                is_running = tool_call_id in running

                if status == "in_progress" and not is_running:
                    running.add(tool_call_id)
                    names = [
                        titles.get(tool_id, "tool")
                        for tool_id in running
                    ]
                    spinner.update(f"Running: {', '.join(names)}")
                    spinner.start()

                elif status in ("completed", "failed") and is_running:
                    running.discard(tool_call_id)

                    complete = "[green]✓[/green]"
                    failed = "[red]✗[/red]"
                    mark = complete if status == "completed" else failed
                    print(status)
                    print(mark)
                    print(update)
                    console.print(f"{mark} {title}")

                    if running:
                        names = [
                            titles.get(tool_id, "tool")
                            for tool_id in running
                        ]
                        spinner.update(f"Running: {', '.join(names)}")

                    else:
                        spinner.stop()

            elif update_type == "usage_update":
                print("usage update")
                print(update)

        elif method == "session/request_permission":
            params = kiro_output["params"]
            options = [item["optionId"] for item in params["options"]]

            print()

            prompt = "Tool call needs approval. Type your choice below:\n"
            for option in options:
                prompt += f"  {option}\n"
            prompt += "\n"

            user_choice = input(prompt).strip()
            while user_choice not in options:  # need to handle cancelled
                print("Invalid option. Try again")
                user_choice = input(prompt).strip()

            send({
                "jsonrpc": "2.0",
                "id": message_id,
                "result": {
                    "outcome": {
                        "outcome": "selected",
                        "optionId": user_choice
                    }
                }
            })

        elif method is None and message_id == request_id:
            return kiro_output


send({
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": 1,
        "clientCapabilities": {},
        "clientInfo": {
            "name": "my-client",
            "version": "0.1.0"
        }
    }
})
wait_for_response(1)

send({
    "jsonrpc": "2.0",
    "id": 2,
    "method": "session/new",
    "params": {
        "cwd": os.getcwd(),
        "mcpServers": [],  # is this needed if blank?
    }
})
session = wait_for_response(2)
session_id = session["result"]["sessionId"]

i = 3
while True:
    user_input = input("> ").strip()
    send({
        "jsonrpc": "2.0",
        "id": i,
        "method": "session/prompt",
        "params": {
            "sessionId": session_id,
            "prompt": [
                {"type": "text", "text": user_input }  # noqa - long prompt
            ]
        }
    })
    response = wait_for_response(i)
    print()
    i += 1
