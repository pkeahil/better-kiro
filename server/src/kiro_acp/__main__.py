"""Run the server: `uv run kiro-acp` or `uv run python -m kiro_acp`."""

import os

import uvicorn


def main() -> None:
    uvicorn.run(
        "kiro_acp.api:app",
        host=os.environ.get("KIRO_ACP_HOST", "127.0.0.1"),
        port=int(os.environ.get("KIRO_ACP_PORT", "8000")),
    )


if __name__ == "__main__":
    main()
