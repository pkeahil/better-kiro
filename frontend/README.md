# Frontend

The SolidJS app for Better Kiro. See the [main README](../README.md) for how to run the whole project.

```sh
npm install
npm run dev     # development server on http://localhost:5173
npm run build   # type-check and build into dist/
```

`npm run build` writes the app to `dist/`, which the server serves at `/`, so after building you can use http://localhost:8000 without the dev server. During `npm run dev`, the page talks to the server at `http://localhost:8000`. Set `VITE_API_URL` to point it elsewhere.

## Where things are

- `src/api.ts`: calls to the server's HTTP API and the event stream.
- `src/chat.ts`: turns server events into the state the UI renders. No Solid or DOM code.
- `src/markdown.ts`: renders the agent's markdown. Raw HTML is shown as text, not run.
- `src/shell.ts`, `src/shellFormat.ts`: parse shell commands with [sh-syntax](https://github.com/un-ts/sh-syntax) and lay them out over several lines.
- `src/components/`: one component per part of the UI.
- `src/App.css`: all styles. Colors are variables at the top, and every element has its own class.
