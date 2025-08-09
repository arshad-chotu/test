# AI Test Case Generator

Full-stack app to list GitHub repo files, suggest test case summaries with AI, generate test code, and optionally create a PR with the generated test.

## Stack
- Frontend: React (Vite)
- Backend: Node.js (Express)
- GitHub API via Octokit
- AI: Google Gemini 1.5 Flash (optional; falls back to heuristics if no key)

## Setup
1. Server env (copy and set values):
```
cp server/.env.example server/.env
# Edit server/.env to add GEMINI_API_KEY and/or GITHUB_TOKEN (optional)
```

2. Install deps:
```
# From workspace root
npm install
npm --prefix server install
npm --prefix client install
```

3. Run dev (both client and server):
```
npm run dev
```
- Client: http://localhost:5173
- Server: http://localhost:8080

## Usage
1. Enter GitHub owner, repo, optional branch and token (x-github-token header). Token is recommended for private repos and higher rate limits.
2. Click "List Files" to fetch code files.
3. Select one or more files.
4. Click "Summarize" to get test case summaries.
5. Select a summary, then click "Generate Code" to produce test code.
6. Optionally click "Create PR" to open a PR that adds the generated test file.

## Notes
- Without GEMINI_API_KEY, the app still works using a simple fallback summarizer and a basic test stub generator.
- The PR creation writes the file using GitHub Contents API on a new branch.
- Supported code files include .js, .jsx, .ts, .tsx, .py, .java, .go, .rb, .cs, .php, .kt.